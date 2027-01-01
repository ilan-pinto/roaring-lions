/**
 * Where scattered decor goes, as plain data.
 *
 * Headless on purpose -- no three.js -- so the placement rule is unit-tested
 * directly rather than inferred from a render, exactly like `buildScatter`
 * already is.
 *
 * Derived from what a builder can actually read. NOTE: the design doc's table
 * is keyed by map SYMBOL; `TerrainInput` carries no symbols, only the decoded
 * `decor`/`cover`/`blocked`/`elevation` layers, so the rule is keyed by those.
 *
 * Randomness is `tileHash(x, y)`, the same deterministic hash the Pixi
 * backend's ground grain uses -- two hashes that merely both looked random
 * would scatter differently per backend and make every comparison noise.
 * Several independent streams come from offsetting the coordinates, which is
 * cheaper than threading a seed and just as stable.
 */
import type { GroveFamily, OpenScatter } from '../../api';
import { tileHash } from '../../tile-hash';
import { ROAD_EDGE_FALLOFF, ROAD_HALF_WIDTH, buildRoadGraph, roadDistanceAt, type RoadGraph } from './road-graph';
import {
  DECOR_DITCH,
  DECOR_GROVE,
  DECOR_KNOLL,
  DECOR_MARSH,
  DECOR_RIDGE,
  DECOR_ROAD,
  WORLD_PER_LEVEL,
  marshWaterAt,
} from './shared';
import { buildTerrainSurface, humpReachAt, isTerrace, onHumpJoin, surfaceWorldY, type TerrainSurface } from './surface';
import { fbm2 } from './noise';
import { landTopPocketAt } from './land-field';
import { PASTURE_GRASS_OFF, pastureShares } from './pasture';
import { bendPoint } from './cliff-bend';
import { barShareAt, channelEdgeAt, lowBankAt, lowInside, lowPlanOf } from './low-ground';
import { cliffCollapseHeap, cliffContext, cliffDropDistance, cliffHeightAt, cliffHeld, cliffPlainAt, cliffSeedHeight, cliffSeeds, cliffStands, CLIFF_MIN_DROP_LEVELS, type CliffContext, type CliffSeed } from './cliff';
import {
  clumpEdgeDistance,
  clumpGain,
  fanYaw,
  footStonePatch,
  FOOT_SCRUB_STRETCH_CELLS,
  FOOT_SCRUB_GROUP_SHARES,
  FOOT_SCRUB_STEP_MIN,
  FOOT_SCRUB_STEP_MAX,
  FOOT_SCRUB_CLEAR,
  FOOT_SCRUB_WIDE_SHARE,
  FOOT_SCRUB_OUT_MIN,
  FOOT_SCRUB_OUT_MAX,
  FOOT_SCRUB_MAIN_SCALE_MIN,
  FOOT_SCRUB_MAIN_SCALE_MAX,
  FOOT_SCRUB_SCALE_MIN,
  FOOT_SCRUB_SCALE_MAX,
  CLUMP_NEAR_GAIN,
  CUSHION_MAX,
  CUSHION_MIN,
  CUSHION_R_MAX,
  CUSHION_R_MIN,
  CUSHION_SCALE_MAX,
  CUSHION_SCALE_MIN,
  MAQUIS_MIN,
  MAQUIS_MAX,
  MAQUIS_WIDE_VARIANT,
  MAQUIS_ROUND_VARIANT,
  MAQUIS_MAIN_SCALE_MAX,
  MAQUIS_MAIN_SCALE_MIN,
  MAQUIS_SCALE_MIN,
  MAQUIS_SCALE_MAX,
  MAQUIS_R_MIN,
  MAQUIS_R_MAX,
  OUTCROP_MIN,
  OUTCROP_MAX,
  OUTCROP_LOW_VARIANT,
  OUTCROP_BLUNT_VARIANT,
  OUTCROP_MAIN_SCALE_MIN,
  OUTCROP_MAIN_SCALE_MAX,
  OUTCROP_LOW_SCALE_MIN,
  OUTCROP_LOW_SCALE_MAX,
  OUTCROP_BLUNT_SCALE_MIN,
  OUTCROP_BLUNT_SCALE_MAX,
  OUTCROP_R_MIN,
  OUTCROP_R_MAX,
  STONE_GROUP_CELL,
  STONE_GROUP_MAX,
  STONE_GROUP_MIN,
  STONE_GROUP_P,
  STONE_GROUP_R_MAX,
  STONE_GROUP_R_MIN,
  STONE_GROUP_SCALE_MAX,
  STONE_GROUP_SCALE_MIN,
  STONE_GROUP_TRIES,
  stoneGroupCandidate,
  TREE_GROUP_CELL,
  TREE_GROUP_EDGE_TILES,
  LONE_TREE_P,
  ORCHARD_ROWS_MAX_TILES,
  ORCHARD_ROW_EVERY,
  ORCHARD_ROW_GAP,
  ORCHARD_SCALE_MIN,
  ORCHARD_SCALE_MAX,
  ORCHARD_JITTER,
  ORCHARD_GRID_TILES,
  LONE_TREE_APART,
  TREE_GROUP_MAX,
  TREE_GROUP_MIN,
  TREE_GROUP_P,
  GROVE_SHRUB_R_MAX,
  GROVE_SHRUB_R_MIN,
  TREE_APART_TILES,
  TREE_GROUP_R_MAX,
  TREE_GROUP_R_MIN,
  TREE_GROUP_TURN_JITTER,
  TREE_GROUP_TRIES,
  TREE_GROUP_WIDE_TRIES,
  treeGroupCandidate,
} from './clumps';
import type { TerrainInput } from './types';

export type DecorFamily =
  | 'grass'
  | 'sand'
  | 'bush'
  | 'wet_grass'
  | 'shrub'
  | 'reed'
  | GroveFamily
  | 'rock'
  | 'slab'
  | 'boulder'
  | 'ditch';

export interface DecorPlacement {
  readonly family: DecorFamily;
  readonly variant: number;
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly yawTurns: number;
  readonly scale: number;
  /**
   * GH-3187: an object too small to shade the ground at play zoom (a rim tuft, a stone of a fallen heap). It is drawn in
   * the main pass as any other and kept out of the sun's shadow map and the AO pre-pass (`decor-mesh.ts`). Set by the
   * `land` rules alone, so a map without the block carries none.
   */
  readonly small?: true;
  /** GH-3187: a bush or a stone of a one-tile ridge's foot (`emitHumpFoot`). Read by the tests and the census, which must
   *  tell it from the open tile's own scatter beside it; nothing drawn reads it. */
  readonly foot?: true;
}

export const VARIANTS_PER_FAMILY = 3;

/** How often a qualifying tile actually gets an object. Cover tiles scale
 *  with their level, so a cover-3 thicket reads denser than a cover-1 verge.
 *  `boulder` is 1.0 -- deliberately unconditional, not merely "denser than
 *  rock's 0.75": `b` is a mechanic (a wall to wheels and tracks), not an
 *  aesthetic scatter, and a roll that skipped even one boulder tile would
 *  draw a gap a vehicle could see straight through. */
const DENSITY: Record<Exclude<DecorFamily, 'grass' | 'sand' | 'bush' | 'wet_grass' | 'shrub'>, number> = {
  tree: 1.0,
  // Same 1.0 as the olive, and for the same reason: a grove tile is an
  // authored `o`, so every one of them draws its tree. The species differs
  // (`GroveFamily`), the placement rule does not.
  desert_tree: 1.0,
  // The Sur highland's grove (GH-322): 0.6 a tile and NO twin (see the twin
  // rule below). A 5.4 m cedar is 1.6x an olive and spans up to 1.6 tiles;
  // at the olive's 1.0 plus its twin, the mock photographed Qarn Hadid's
  // grove as one closed canopy rather than as trees.
  cedar: 0.6,
  // GH-3187: the old olive stands where the cedar did, at the cedar's rate and with no twin. Its crown is 5.0 m across
  // against the cedar's 3.5, so a twin beside it would be one roof of leaves.
  old_olive: 0.6,
  // The wetland's grove (GH-871): the cedar's reasoning, to the letter. 0.6 a
  // tile and NO twin, so an oak reads as a tree and not as a closed canopy.
  // (Its own GLBs stand 5.0 / 4.2 / 3.4 m, GH-3059.) `wet_grass` and `shrub` are absent from this table on purpose:
  // they are remap TARGETS (`TerrainTones.familyRemap`) that stand where
  // `grass` and `bush` would, so they are never looked up.
  oak: 0.6,
  // Reachable only by a grove override (`TerrainTones.waterside`): no
  // `GroveSpecies` names `willow`, so no `o` tile draws one. Same 0.6.
  willow: 0.6,
  // 1.0 for the `boulder`/`ditch` reason: a `~` mud tile is a mechanic, not
  // an aesthetic scatter, and a roll that skipped one would draw bare
  // ground where the sim says mud.
  reed: 1.0,
  rock: 0.75,
  slab: 0.6,
  boulder: 1.0,
  // 1.0 for the same reason `boulder` is, and harder: a `d` tile is a wall to
  // anything wheeled or tracked, and a roll that skipped one would draw a
  // visible hole in a continuous earthwork -- a gap the player can see and
  // reasonably read as a way through, on ground `blockedVehicle` says is
  // impassable. That is a gameplay lie, not a cosmetic one.
  ditch: 1.0,
};

/**
 * How far a ditch segment's apron is lifted above the terrain it replaces,
 * in world units.
 *
 * The GLB grounds its APRON's top surface at exactly Z=0
 * (`tools/terrain/export_meshy_ditch.py`, "GROUNDING"), which would make it
 * exactly coplanar with the terrain plane and z-fight across the whole
 * apron -- a fifth of the segment's width, speckling. This is the epsilon
 * that separates them.
 *
 * Deliberately here rather than baked into the GLB: it is a renderer fact,
 * retunable without a re-export, and a reader of the export script should not
 * have to know about the depth buffer.
 *
 * 0.004 is ~1.6% of `WORLD_PER_LEVEL`, so it cannot read as a step at any
 * zoom, and against this camera's ortho depth range it is several hundred
 * depth-buffer steps -- far above the noise floor.
 */
export const DITCH_LIFT = 0.004;

/** Ditch segments are baked to exactly one tile of length and get no random
 *  scale at all. Every other family jitters 0.8-1.2 to break up repetition;
 *  a ditch that did would leave gaps and overlaps along its own run. */
const DITCH_SCALE = 1;

/** The one ditch GLB. `VARIANTS_PER_FAMILY` still governs every other family;
 *  a ditch has a single source, and rolling a variant it does not have would
 *  drop two thirds of its tiles through `buildDecorMesh`'s missing-key path
 *  and punch exactly the holes `DENSITY.ditch = 1.0` exists to prevent. */
const DITCH_VARIANT = 0;

// -- Clustered grass and sand (spec §3.4, G8) --------------------------
//
// Grass and sand no longer roll independently per open tile. The old code
// placed at most one object a tile, at a flat per-tile density (grass 0.34,
// sand 0.18) -- and a flat per-tile roll is, by construction, an even
// (Poisson) scatter: its Clark-Evans ratio reads ~1 (uniform) no matter how
// high or low the density constant is tuned, because density and CLUMPING
// are independent properties of a point pattern. Instead an open tile
// occasionally seeds a CLUMP -- a handful of grass or sand objects gathered
// within a tile or so of each other -- plus, independently, on its OWN
// stream (449/823, the tile's old per-tile density roll -- unaffected by
// whether the same tile also seeds a clump), a sparser scatter of lone
// singletons: "a singleton lands where an object used to". `familyFor`
// below returns the sentinel `'open'` for exactly the tiles the old code
// rolled grass/sand on; the main loop skips those (nothing is placed for
// them there), and `decorPlacements` makes a second pass over the grid to
// roll seeds and singletons.
//
// A member's candidate position is checked against `isOpenScatterAt` --
// blocked/cover/decor/boulder at its own tile, AND road clearance (R-3) --
// because a cluster's radius (up to `CLUSTER_R_MAX`, over a tile) can carry a
// member onto a neighbouring tile the seed tile itself never touches.

/** Chance an open tile seeds a clump, before the density dial.
 *
 *  Raised from 0.09 (lead, 2026-09-27, "Raise seeds to hit 0.9"): the
 *  original 0.09/0.15 pair (see `SINGLETON_P`) measured 0.75 objects an open
 *  tile on the all-open synthetic fixture and 0.585-0.735 across all 26
 *  shipped maps with >=500 open tiles -- below the approved 0.8-0.95
 *  synthetic band and, on three maps, below the 0.65 real-map floor. R-3's
 *  road/terrain clearance (`isOpenScatterAt`) drops real terrain's density
 *  well below the raw seed x mean-count + singleton sum: measured at ~22%
 *  of raw on the real 26-map population (not the ~12% a single synthetic
 *  road+cover probe suggested -- real maps carry more terrain variety).
 *  0.114 (a 1.267x raise, same ratio as `SINGLETON_P`'s raise) was found by
 *  measuring `decorPlacements` against all 26 maps and the synthetic
 *  fixture together at several scale factors: it is the LARGEST raise that
 *  keeps every real map above the 0.65 floor (min 0.731) while keeping the
 *  synthetic fixture under its own 0.95 ceiling (0.947); 1.28x already
 *  pushes the fixture to 0.9501. Real maps land 0.731-0.920, mean 0.862 --
 *  the closest to the approved 0.9 the fixture's own ceiling allows. */
export const CLUSTER_SEED_P = 0.114;
/** A clump's member count is drawn uniformly from this inclusive range. */
export const CLUSTER_MIN = 6;
export const CLUSTER_MAX = 10;
/** A member's distance from its seed tile's centre, in tiles. */
export const CLUSTER_R_MIN = 0.5;
export const CLUSTER_R_MAX = 1.2;
/** Chance an open tile places a single, unclustered object, on the same
 *  stream (and at the same roll) the old unconditional per-tile object used
 *  -- "a singleton lands where an object used to". Raised from 0.15 to 0.19
 *  in the same 1.267x, ratio-preserving move as `CLUSTER_SEED_P` -- see its
 *  doc comment for the full derivation and the lead's approval. */
export const SINGLETON_P = 0.19;
/** N-4: grass must never stand taller than the units it hides behind. Sand
 *  keeps the old 0.8-1.2 scale jitter; only grass is capped down. */
export const GRASS_SCALE_MIN = 0.7;
export const GRASS_SCALE_MAX = 0.9;
/** N-5: a bush is a thicker read of cover, not a flat rate -- the multiplier
 *  cover-1/2/3 apply to below, replacing the old flat `DENSITY.bush`. */
export const BUSH_COVER_BASE = 0.6;
/** `ROAD_HALF_WIDTH + ROAD_EDGE_FALLOFF` (road-graph.ts): 0.54 tile. Grass and
 *  sand keep this far from a road's packed surface and its soft edge --
 *  matching every other family's respect for the road, just asserted as one
 *  named constant since it now has two call sites (seed-tile placement and
 *  the density-dial real-map test). */
export const SCATTER_ROAD_CLEAR = ROAD_HALF_WIDTH + ROAD_EDGE_FALLOFF;
/** The shed dial (spec §8, N-22): scales seed and singleton probability
 *  only -- never cluster size, radius, family or scale, so thinning the
 *  scatter for a frame-cost emergency cannot also change how a clump looks
 *  when it does draw.
 *
 *  0.75 SINCE 2026-09-28, the lead's pick of the ladder's first rung
 *  ("Density 0.75"): at 1, beit_sahwan_outskirts (22,24) z0.5 read +1.18 ms
 *  gpu p95 over main (n = 5 interleaved) against a +0.74 budget. N-1's
 *  0.9-an-open-tile band is still the rule at dial 1, and the tests measure
 *  it there; what ships is three quarters of it. */
export const SCATTER_DENSITY = 0.75;
/** GH-3187 (`TerrainInput.clumps`): the largest share of `clumpGain` the grass rolls take. A map takes less where its edges
 *  are many (`clumpGrassShare`), so that no clumped map holds more grass than the same map without clumps. */
export const CLUMP_GRASS_SHARE = 0.75;

/**
 * GH-3187: the share of `clumpGain` one map's grass rolls take: `CLUMP_GRASS_SHARE`, or less on a map where so much of the
 * open ground lies near an edge that the gain's mean over it is above `1 / CLUMP_GRASS_SHARE`. Then the share is one over
 * that mean, and the map rolls as much grass as it does without clumps, moved towards its edges. The mean is taken over
 * ground with no symbol of its own and no boulder field: what a mission never changes.
 */
export function clumpGrassShare(input: TerrainInput, edgeDist: Float32Array): number {
  const { decor, boulder } = input;
  let sum = 0;
  let n = 0;
  for (let t = 0; t < edgeDist.length; t++) {
    if ((decor ? decor[t] : 0) !== 0 || (boulder ? boulder[t] !== 0 : false)) continue;
    sum += clumpGain(edgeDist[t] as number);
    n++;
  }
  return n === 0 || sum === 0 ? CLUMP_GRASS_SHARE : Math.min(CLUMP_GRASS_SHARE, n / sum);
}

const TAU = Math.PI * 2;

/** Which family a plain open tile (`familyFor` returned `'open'` for it)
 *  would draw, and the scale roll [0, 1) mapped into that family's own
 *  range: `GRASS_SCALE_MIN..MAX` for grass, the old 0.8-1.2 for sand. */
function openObjectFamily(seedTileHash: number): 'grass' | 'sand' {
  return seedTileHash < 0.6 ? 'grass' : 'sand';
}

function openObjectScale(family: 'grass' | 'sand', roll: number): number {
  return family === 'grass'
    ? GRASS_SCALE_MIN + roll * (GRASS_SCALE_MAX - GRASS_SCALE_MIN)
    : 0.8 + roll * 0.4;
}

/**
 * The family a theme draws in place of `family` (`TerrainTones.familyRemap`,
 * GH-871 R-5). A rename, applied ONLY where a placement object is built: every
 * roll, jitter, scale and variant is computed from the ORIGINAL family, so a
 * wet map's placements equal what the same input gives without the remap,
 * family name aside. Applying it earlier (before `openObjectScale`, say) would
 * make `wet_grass` miss `GRASS_SCALE_*` and the tuft would stand taller than
 * the units it hides.
 */
/** The bush model's height at scale 1, in metres (3 m a tile), and the height under which a bush is `small`. */
export const BUSH_MODEL_M = 0.9;
export const BUSH_SMALL_UNDER_M = 1;

/**
 * GH-3187: a bush's scale, and `small` where it stands under a metre (`DecorPlacement.small`: out of the sun's map and the AO
 * pre-pass, in its role's existing second batch). Its shadow is a few pixels at its own foot, and drawing it twice more cost
 * Tel Marum II more than its frame allows. Oak scrub a metre tall and more casts as before. Only a map that draws clumps
 * (`land.plants`) places a bush through this, a cover's bush included, so a map without the land block marks none.
 */
export function bushOfScale(scale: number): { scale: number; small?: true } {
  return BUSH_MODEL_M * scale < BUSH_SMALL_UNDER_M ? { scale, small: true } : { scale };
}

function remapped(c: DecorContext, family: DecorFamily): DecorFamily {
  const remap = c.input.familyRemap;
  if (!remap) return family;
  if (family === 'grass') return remap.grass ?? family;
  if (family === 'bush') return remap.bush ?? family;
  return family;
}

/** Groves that never place a second, smaller tree on a tile. A 5.4 m cedar is
 *  1.6x an olive, and at the olive's 1.0 a tile plus its twin the Sur grove
 *  photographed as one closed canopy rather than as trees (GH-322, see
 *  `DENSITY.cedar`); the wetland's oak (5.0 m)
 *  is the same case to the letter (spec 1.3, GH-871). */
const NO_TWIN: ReadonlySet<GroveFamily> = new Set<GroveFamily>(['cedar', 'oak', 'old_olive']);

/** What `buildRoadGraph` returns for an input with no `r` tile at all: no
 *  nodes, no edges, an all-`-1` `nodeAt`, an all-zero `solid`. Building the
 *  real thing for that answer is pure waste on a map or fixture that never
 *  calls `setDecor` -- most unit tests, and every sandbox screen before a
 *  road is authored -- so `decorPlacements` reaches for this instead of
 *  `buildRoadGraph` whenever its own scan already saw no `DECOR_ROAD` tile. */
function emptyRoadGraph(width: number, height: number): RoadGraph {
  return {
    width,
    height,
    nodes: [],
    edges: [],
    degree: [],
    incident: [],
    nodeAt: new Int32Array(width * height).fill(-1),
    solid: new Uint8Array(width * height),
    branches: [],
  };
}

/**
 * Memoises `buildRoadGraph` by the identity of `input.decor` -- NOT
 * `input.blocked`, which `ThreeRenderer.rebuildTerrain`'s `composeTerrain`
 * recomputes fresh every call via `drawBlockedMask(sim)` even when nothing
 * changed, so keying on it would never hit. `decor` is `ThreeRenderer`'s
 * `retained.decor`: the same array reference survives every rebuild until
 * `setDecor` installs a new one, which is exactly "the map's roads changed"
 * -- the one thing this cache must invalidate on, and the one thing a
 * reference compare (not a content compare, which would cost as much as
 * building the graph) can answer for free. A `WeakMap` rather than a plain
 * one so a discarded decor array (a mission unload, a new map) takes its
 * cached graph with it instead of leaking it for the life of the module.
 *
 * `sawRoad` (this file's own per-tile scan, already paid for) answers
 * "does this map have a road at all" before this is ever consulted: a
 * road-free map or fixture (most unit tests, every sandbox screen before a
 * road is authored, and any input with `decor` null) skips this cache
 * entirely and gets `emptyRoadGraph` -- see the call site.
 *
 * Exported (ground plan 2, Task 4) so `prop-place.ts` shares this exact
 * cache rather than keeping a second `WeakMap` keyed on the same `input.decor`
 * identity -- two caches would mean a road-bearing map pays to build the
 * graph twice on a render where both decor and props are placed, for a
 * result that is byte-identical either way.
 */
const roadGraphCache = new WeakMap<Uint8Array, RoadGraph>();

export function cachedRoadGraph(input: TerrainInput): RoadGraph {
  const { decor } = input;
  // Guaranteed non-null by the call site's `sawRoad` check, but TypeScript
  // cannot see that correlation across two separate bindings -- an explicit
  // guard (not a non-null assertion) is what lets it narrow `decor` below.
  if (!decor) return emptyRoadGraph(input.width, input.height);
  const cached = roadGraphCache.get(decor);
  if (cached) return cached;
  const built = buildRoadGraph(input);
  roadGraphCache.set(decor, built);
  return built;
}

/**
 * Whether a grass/sand object may stand at world `(px, pz)`: inside the map,
 * on a tile with no blocking, cover, decor (road/grove/knoll/ridge/ditch) or
 * boulder, and clear of the road's packed surface and soft edge (R-3).
 *
 * Takes an already-built `RoadGraph` rather than building one itself --
 * `decorPlacements` builds it exactly once per call and reuses it for every
 * candidate; a road graph per member would run `buildRoadGraph` thousands of
 * times per map rebuild for no reason.
 */
export function isOpenScatterAt(input: TerrainInput, graph: RoadGraph, px: number, pz: number): boolean {
  const { width, height, blocked, cover, decor, boulder } = input;
  const x = Math.floor(px);
  const y = Math.floor(pz);
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  const t = y * width + x;
  if (blocked[t] !== 0) return false;
  if (cover[t] !== 0) return false;
  if (boulder && boulder[t] !== 0) return false;
  if (decor && decor[t] !== 0) return false;
  return roadDistanceAt(graph, px, pz) >= SCATTER_ROAD_CLEAR;
}

/** Which family this tile offers, `'open'` for plain ground (a grass/sand
 *  candidate, resolved by the caller's own clustering pass rather than
 *  here), or null for "nothing grows here".
 *  `boulder` is checked first and unconditionally: `map.ts`'s own legend
 *  ties the `b` symbol to blocked=0/decor=none/cover=0 always, which is
 *  exactly the shape every branch below already reads as "open ground" --
 *  so a boulder tile that fell through to those branches would draw
 *  as bare, walkable ground with a tuft on it, the T1-C bug this exists to
 *  fix. */
function familyFor(
  decor: number,
  cover: number,
  boulder: boolean,
  grove: GroveFamily
): Exclude<DecorFamily, 'grass' | 'sand' | 'wet_grass' | 'shrub'> | 'open' | null {
  // BEFORE the boulder branch, and that order is load-bearing. A `d` tile
  // sets `boulder` too -- the two symbols share one vehicle-only mask by
  // design -- so a ditch that fell through to the branch below would draw a
  // field of rocks in its trench and no ditch anywhere.
  if (decor === DECOR_DITCH) return 'ditch';
  // BEFORE the boulder branch, for the ditch's reason again: a `~` tile sets
  // the boulder mask too (the vehicle wall, `map.ts`), so a marsh that fell
  // through to the branch below would draw a field of rocks where the sim
  // says mud, and no reed anywhere.
  if (decor === DECOR_MARSH) return 'reed';
  if (boulder) return 'boulder';
  if (decor === DECOR_ROAD) return null;
  // The theme's own species -- `TerrainTones.groveFamily`. An olive on a
  // green basin, a desert tree on arid ground.
  if (decor === DECOR_GROVE) return grove;
  if (decor === DECOR_KNOLL) return 'rock';
  if (decor === DECOR_RIDGE) return 'slab';
  if (cover > 0) return 'bush';
  return 'open';
}

/**
 * Whether (x, y) is a ditch tile. Out of bounds is not.
 *
 * Reads the DECOR layer, not `boulder`: `b` sets the same mask bit, so asking
 * `boulder` here would make a boulder field next door bend a ditch's run.
 */
function isDitch(decor: Uint8Array | null, width: number, height: number, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  return decor !== null && decor[y * width + x] === DECOR_DITCH;
}

/**
 * The yaw turns for a ditch segment's run axis, one entry per segment this
 * tile draws.
 *
 * The asset is a STRAIGHT PRISMATIC SEGMENT baked to exactly one tile of
 * length: laid end to end it is continuous (measured seam mismatch 0.0019 of
 * a 0.236 model height, and decimation does not worsen it), and it cannot
 * express a bend. So a run of arbitrary shape has three cases and this
 * function is where all three are decided:
 *
 *  * STRAIGHT (neighbours on one axis only) -- one segment on that axis.
 *    Because the segment is exactly a tile long and centred, consecutive
 *    tiles abut with no gap and no overlap.
 *
 *  * JUNCTION (neighbours on BOTH axes -- a corner, a T, a crossroads) --
 *    TWO segments, one per axis. This is the honest trade and it is made
 *    deliberately: the asset has no bend, so a corner is either a hole or a
 *    crossing, and a hole is the failure that matters. One segment alone
 *    would leave the other arm's last tile ending 0.29 tiles short of the
 *    trench it is supposed to join -- a visible break in an obstacle the
 *    player is reading to decide whether armour can pass. Two segments cross
 *    at the tile centre instead: no gap ever, at the cost of a visible
 *    X where two trenches meet rather than a smooth bend. **Author ditches
 *    as straight runs**; a corner will look like a crossing, because it is
 *    one. The two segments interpenetrate rather than sharing surfaces, so
 *    this is a modelling artefact, not z-fighting.
 *
 *  * ISOLATED (no ditch neighbour at all) -- one segment, along X. Arbitrary
 *    but fixed, never random: a lone `d` tile is a one-tile obstacle and
 *    there is no run for it to agree with, so the only thing that matters is
 *    that it is deterministic. Rolling `tileHash` here would make a run's
 *    first authored tile flip axis the moment a second tile was authored
 *    beside it.
 */
function ditchYawTurns(
  decor: Uint8Array | null,
  width: number,
  height: number,
  x: number,
  y: number
): readonly number[] {
  const horizontal =
    isDitch(decor, width, height, x - 1, y) || isDitch(decor, width, height, x + 1, y);
  const vertical =
    isDitch(decor, width, height, x, y - 1) || isDitch(decor, width, height, x, y + 1);
  if (horizontal && vertical) return DITCH_YAW_BOTH;
  if (vertical) return DITCH_YAW_VERTICAL;
  return DITCH_YAW_HORIZONTAL;
}

/** The GLB's long axis is +X, so 0 turns runs the trench along the map's x
 *  axis and a quarter turn runs it along y. Module constants rather than
 *  fresh arrays per tile: `decorPlacements` runs over every tile of every
 *  map on every terrain rebuild. */
const DITCH_YAW_HORIZONTAL: readonly number[] = [0];
const DITCH_YAW_VERTICAL: readonly number[] = [0.25];
const DITCH_YAW_BOTH: readonly number[] = [0, 0.25];

/**
 * How far, in tiles, a changed tile reaches into the decor placed by its
 * neighbours -- the margin `spliceDecorPlacements` re-emits around a
 * collapse. Every placement belongs to one SOURCE tile (the tile whose loop
 * iteration pushed it), and what a source tile places is read from:
 *
 *  - its own `blocked`, `cover`, `boulder` and `decor` (the family, the gate);
 *  - for a clump member or a highland chip, the same four at the tile the
 *    member LANDS on, which is at most one tile away: a clump member sits
 *    `CLUSTER_R_MAX` (1.2) from its seed's centre, a chip at most 0.35 + 0.9
 *    = 1.25 from its own -- both inside `x + 0.5 +/- 1.25`, tiles `x - 1 ..
 *    x + 1`;
 *  - for the highland pass, `blocked` at the source's eight neighbours
 *    (`nearStructureOrRoad`), and `decor`/`elevation` two tiles out
 *    (`nearRelief`), which a collapse never changes;
 *  - the drawn ground under each placement, `surfaceWorldY`: the landing
 *    tile's terrace flag, and Catmull-Rom over tile centres with a 4-sample
 *    support, field columns `L - 2 .. L + 2` for a point in tile `L`.
 *
 * A member lands one tile out and reads the field two further: 3. The road
 * graph and the ditch neighbours read `decor` alone, and a changed `decor`
 * array is a full rebuild (`changedTerrainTiles` returns null).
 * `packages/app/src/terrain-splice.test.ts` holds a splice at this radius
 * equal to a full placement after real collapses, and one at radius 2 not.
 */
export const DECOR_SPLICE_RADIUS_TILES = 3;

/**
 * GH-3187: the decor splice margin for one input. With `clumps` a tree of a group stands up to `TREE_GROUP_R_MAX` (2.15)
 * from a trunk that is itself up to 0.35 from its tile's centre: inside `x + 0.5 +/- 2.5`, tiles `x - 2 .. x + 2`, one
 * tile further than any member above, and it reads the field two further: 4. Every other clump group (cushions, oak
 * scrub, outcrops, stone groups) stays within `x - 1 .. x + 1`. Which tile a group is anchored on is read from what a
 * collapse never changes (`groupGroundStatic`), so no group moves.
 *
 * The fourth tile is from that arithmetic alone. Swept with clumps on over every building of the twelve highland maps
 * (477 single collapses, 2026-12-27), a splice at 3 equals a full placement on all of them: a tree stands only where no
 * higher ground lies within two tiles (`nearRelief`), so the field under it rarely moves. No witness for 4 is pinned.
 */
export function decorSpliceRadiusFor(input: Pick<TerrainInput, 'clumps'>): number {
  return input.clumps === true ? DECOR_SPLICE_RADIUS_TILES + 1 : DECOR_SPLICE_RADIUS_TILES;
}

/**
 * A full placement list plus where each source tile's placements start, per
 * pass: the terrain-decor pass, the grass-and-sand pass, the highland
 * open-ground pass and the waterside tree pass, in that order, each in
 * row-major tile order -- exactly
 * the order `decorPlacements` has always returned. Tile `t`'s placements in
 * pass `p` are `placements[starts[p * (n + 1) + t] .. starts[p * (n + 1) + t
 * + 1])`, `n = width * height`.
 *
 * It also records what it was placed FROM beyond the terrain diff's own
 * inputs (the density dial, the theme's grove species and open scatter, the
 * boulder mask), so a splice against a build made from something else is
 * refused rather than trusted.
 */
export interface TiledDecorPlacements {
  readonly placements: DecorPlacement[];
  readonly width: number;
  readonly height: number;
  readonly starts: Uint32Array;
  readonly density: number;
  readonly groveFamily: GroveFamily | undefined;
  readonly openScatter: OpenScatter | undefined;
  readonly familyRemap: TerrainInput['familyRemap'];
  readonly waterside: TerrainInput['waterside'];
  /** By CONTENT, a copy, for the same reason `TerrainBuildState` copies
   *  `cover`: the sim owns the array. */
  readonly boulder: Uint8Array | null;
}

/** The four passes, in output order: terrain decor, open ground, open scatter
 *  and the waterside tree (GH-871 R-8). The fourth emits nothing on a theme
 *  without `waterside`. */
const DECOR_PASSES = 4;

/** Everything a per-tile emitter reads, resolved once per build. */
interface DecorContext {
  readonly input: TerrainInput;
  readonly grove: GroveFamily;
  readonly surface: TerrainSurface;
  readonly graph: RoadGraph;
  readonly density: number;
  readonly sandKeep: number;
  readonly extra: OpenScatter | undefined;
  /** Tiles within `CROWN_SEAT_TILES` of a crown summit, or null for none. */
  readonly crownNear: Uint8Array | null;
  /** GH-3187: tiles to the nearest edge feature (`clumps.ts`) when the input carries `clumps`, else null. Read from the
   *  map's own symbols, boulders and elevation only, so it is the same before and after any collapse. */
  readonly edgeDist: Float32Array | null;
  /** GH-3187: `clumpGrassShare` of this map; 1 without `clumps`. */
  readonly grassShare: number;
  /** GH-3187: the cut cliff tiles (`cliff.ts`) when the input carries `cliffs`, else null. */
  readonly cliff: CliffContext | null;
  /** GH-3187: whether a grove tile's tree is drawn or left out for a nearer one (`groveTreeKept`), by tile. */
  readonly groveKept: Map<number, boolean>;
  /** GH-3389: how this map's groves are planted with the old olive: in rows (`orchardRow`), on an even grid for a map
   *  with more than `ORCHARD_ROWS_MAX_TILES` grove tiles, or not at all (`clumps.ts`). */
  readonly orchard: 'rows' | 'grid' | null;
}

/**
 * GH-3187 (`land.cliffs`): fallen blocks at a cliff's foot. A cliff tile's own slab would float over its ledges, so it is not
 * placed; in its place the stone that fell from the wall lies on the open ground beside each VISIBLE foot (east and south, the
 * two the camera sees), at most `CLIFF_RUBBLE_REACH` of a tile out.
 *
 * It lies in FANS, not in a line: a stretch of the wall `FAN_CELL` long under a BROKEN stretch holds a fan
 * `CLIFF_FAN_P_BROKEN` of the time and one under a steep stretch `CLIFF_FAN_P_STEEP` of the time; a fan is `CLIFF_FAN_MIN` to
 * `CLIFF_FAN_MAX` stones, most against the face and the larger ones nearest it. A wall drops stone where it is broken.
 *
 * It must not read as cover: a stone here is a `rock` at most `CLIFF_RUBBLE_ROCK_SCALE_MAX` (the tallest rock model is 0.55 m,
 * so 0.33 m) or a `slab` at most `CLIFF_RUBBLE_SLAB_SCALE_MAX` (the thickest slab is 0.28 m). A man is 1.8 m.
 */
/** The length of wall one fan belongs to, in tiles (the wall's own blocks are shorter and uneven). */
export const FAN_CELL = 0.55;
export const CLIFF_FAN_P_BROKEN = 0.65;
export const CLIFF_FAN_P_STEEP = 0.08;
/** Two to four stones to a fan and five more at most under a collapse since the frame was timed (27 Dec); it was three to
 *  six and seven. */
export const CLIFF_FAN_MIN = 2;
export const CLIFF_FAN_MAX = 4;
/** A collapse's middle holds this many stones more a fan, and a steep stretch's fan lies within this share of the reach. */
export const CLIFF_FAN_HEAP_EXTRA = 5;
export const CLIFF_FAN_STEEP_REACH = 0.6;
/**
 * A real heap under each collapse. Under a collapse `CLIFF_HEAP_PILE_SHARE` of a fan's stones are
 * its PILE: within `CLIFF_HEAP_PILE_REACH` tiles of the face (0.6 m), spread the whole length of the fan's stretch so one
 * stretch's pile runs into the next, of the larger sizes, and lifted onto the stones under them by up to
 * `CLIFF_HEAP_LIFT` (0.28 m), most against the face. The tallest stone is 0.33 m, so the pile tops out at 0.61 m against the rock
 * and falls to the ground within 0.6 m of it: a heap at a wall's foot, never a wall of its own on open ground.
 *
 * A wall's END stands (`cliffStands`), so nothing is piled under it: the little stone at its foot lies flat on the open tile,
 * none of it lifted and no rock over `CLIFF_END_ROCK_SCALE_MAX` (0.275 m tall). A pile there was the first step of a stair.
 */
export const CLIFF_HEAP_PILE_SHARE = 0.6;
export const CLIFF_HEAP_PILE_REACH = 0.2;
/** In world units: a tile is 3 m, so 0.093 is 0.28 m. */
export const CLIFF_HEAP_LIFT = 0.093;
export const CLIFF_RUBBLE_REACH = 0.7;
export const CLIFF_RUBBLE_ROCK_SHARE = 0.6;
export const CLIFF_RUBBLE_ROCK_SCALE_MIN = 0.3;
export const CLIFF_RUBBLE_ROCK_SCALE_MAX = 0.6;
export const CLIFF_END_ROCK_SCALE_MAX = 0.5;
export const CLIFF_RUBBLE_SLAB_SCALE_MIN = 0.5;
export const CLIFF_RUBBLE_SLAB_SCALE_MAX = 1;
/**
 * The plateau's rim: a cut tile's top rolls at `CLIFF_RIM_PLACES` places, each one that stands on the top itself (never on a
 * ledge) within `CLIFF_RIM_REACH` of a drop. Below `CLIFF_RIM_PLANT_P` a place holds a clump of two or three dry grass tufts,
 * one in four clumps with a low cushion bush; below `CLIFF_RIM_GRAVEL_P` a patch of three or four stones no taller than
 * 0.14 m; else it stays bare rock. Every member stands within `CLIFF_RIM_SPREAD` of the place, on the top. Families the map
 * already draws: no new batch.
 * The two shares are small on purpose: with the foot's stones, the map must stay within a fifth more objects than today.
 * They were 0.035 and 0.05 until the frame was timed (RL Old Mac, 27 Dec): tel_marum_3 has 768 cut tiles and drew 997 rim
 * objects, each two to four pixels at play zoom. Every rim object is `small`: no shadow, no AO.
 */
export const CLIFF_RIM_REACH = 0.9;
export const CLIFF_RIM_PLACES = 8;
export const CLIFF_RIM_PLANT_P = 0.02;
export const CLIFF_RIM_GRAVEL_P = 0.028;
export const CLIFF_RIM_SPREAD = 0.07;
/** A rim object stands this far (tiles) from any lower block: a face leans back `CLIFF_BATTER` (0.06) at most and the top's
 *  bevel is `CLIFF_BEVEL` (0.05) wide. */
export const CLIFF_RIM_CLEAR = 0.12;
export const CLIFF_RIM_BUSH_SHARE = 0.25;
export const CLIFF_RIM_BUSH_SCALE_MIN = 0.3;
export const CLIFF_RIM_BUSH_SCALE_MAX = 0.45;
export const CLIFF_RIM_STONE_SCALE_MIN = 0.12;
export const CLIFF_RIM_STONE_SCALE_MAX = 0.25;

function emitCliffRim(c: DecorContext, cliff: CliffContext, s: CliffSeed, x: number, y: number, out: DecorPlacement[]): void {
  // The Low preset draws nothing on the rims (`TerrainInput.landDetail`).
  if (c.input.landDetail === 'low') return;
  if (s.ledge || s.reach >= CLIFF_RIM_REACH) return;
  const what = tileHash(s.key + 18013, 8009);
  if (what >= CLIFF_RIM_GRAVEL_P) return;
  const plants = what < CLIFF_RIM_PLANT_P;
  // GH-3187: where the outline curves a wall steps back less, so more of the top is free: one thing fewer in a group.
  const fewer = cliff.round === null ? 0 : 1;
  const n = (plants ? 2 + Math.floor(tileHash(s.key + 18119, 8111) * 2) : 3 + Math.floor(tileHash(s.key + 18211, 8209) * 2)) - fewer;
  const bush = plants && tileHash(s.key + 18301, 8311) < CLIFF_RIM_BUSH_SHARE;
  for (let k = 0; k < n; k++) {
    const turn = tileHash(s.key + 18401 + k * 31, 8419 + k * 37) * 2 * Math.PI;
    const far = CLIFF_RIM_SPREAD * Math.sqrt(tileHash(s.key + 18503 + k * 41, 8501 + k * 43));
    const px = Math.min(x + 0.98, Math.max(x + 0.02, s.x + Math.cos(turn) * far));
    const pz = Math.min(y + 0.98, Math.max(y + 0.02, s.z + Math.sin(turn) * far));
    // On the top itself: a place thrown past its edge would hang over a ledge, and one within `CLIFF_RIM_CLEAR` of a lower
    // block (a ledge, a notch) would hang over the edge's own cut: its face leans back and its top is bevelled.
    // And on a plain block: a tilted one's joints are cut a finger under its top.
    let onTop = cliffHeightAt(cliff, px, pz) >= s.top * WORLD_PER_LEVEL - 1e-6 && cliffPlainAt(cliff, px, pz);
    for (let a = 0; a < 8 && onTop; a++) {
      const qx = px + CLIFF_RIM_CLEAR * Math.cos((a * Math.PI) / 4);
      const qz = pz + CLIFF_RIM_CLEAR * Math.sin((a * Math.PI) / 4);
      if (cliffHeightAt(cliff, qx, qz) < s.top * WORLD_PER_LEVEL - 1e-6) onTop = false;
    }
    if (!onTop) continue;
    const roll = tileHash(s.key + 18617 + k * 47, 8609 + k * 53);
    const asBush = bush && k === 0;
    out.push({
      family: plants ? remapped(c, asBush ? 'bush' : 'grass') : 'rock',
      variant: Math.floor(tileHash(s.key + 18713 + k * 59, 8707 + k * 61) * VARIANTS_PER_FAMILY),
      x: px,
      z: pz,
      y: cliffSeedHeight(cliff, s, x, y, px, pz),
      yawTurns: tileHash(s.key + 18803 + k * 67, 8803 + k * 71),
      scale: !plants
        ? CLIFF_RIM_STONE_SCALE_MIN + roll * (CLIFF_RIM_STONE_SCALE_MAX - CLIFF_RIM_STONE_SCALE_MIN)
        : asBush
          ? CLIFF_RIM_BUSH_SCALE_MIN + roll * (CLIFF_RIM_BUSH_SCALE_MAX - CLIFF_RIM_BUSH_SCALE_MIN)
          : openObjectScale('grass', roll),
      small: true,
    });
  }
}

/**
 * GH-3187 (`land.ground` with `land.cliffs`): low shrubs in the flat top's earth. The land field (`land-field.ts`) says where
 * a rock top holds a pocket of earth; a flat top tile rolls one place, and where the pocket there is at least
 * `PLATEAU_SHRUB_POCKET` strong, one tile in `1 / PLATEAU_SHRUB_P` holds a cushion bush under half a metre, half of them
 * with a tuft of grass beside it. The same question the ground program asks, so a shrub stands in the earth it draws (and on
 * the Low preset, whose ground draws no earth, in the same place). Families the map already draws. A pure function of the
 * tile and the cliffs, so a collapse's splice places what a full build does.
 */
export const PLATEAU_SHRUB_POCKET = 0.3;
export const PLATEAU_SHRUB_P = 0.16;
export const PLATEAU_SHRUB_SCALE_MIN = 0.3;
export const PLATEAU_SHRUB_SCALE_MAX = 0.55;
export const PLATEAU_SHRUB_GRASS_P = 0.5;

function emitPlateauShrubs(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const px = x + 0.2 + tileHash(x + 24001, y + 24103) * 0.6;
  const pz = y + 0.2 + tileHash(x + 24203, y + 24301) * 0.6;
  if (landTopPocketAt(c.input, px, pz) < PLATEAU_SHRUB_POCKET) return;
  if (tileHash(x + 24407, y + 24509) >= PLATEAU_SHRUB_P) return;
  out.push({
    family: remapped(c, 'bush'),
    variant: Math.floor(tileHash(x + 24601, y + 24709) * VARIANTS_PER_FAMILY),
    x: px,
    z: pz,
    y: surfaceWorldY(c.surface, px, pz),
    yawTurns: tileHash(x + 24809, y + 24907),
    scale: PLATEAU_SHRUB_SCALE_MIN + tileHash(x + 25013, y + 25111) * (PLATEAU_SHRUB_SCALE_MAX - PLATEAU_SHRUB_SCALE_MIN),
    small: true,
  });
  if (tileHash(x + 25219, y + 25303) >= PLATEAU_SHRUB_GRASS_P) return;
  const turn = tileHash(x + 25409, y + 25523) * 2 * Math.PI;
  const gx = Math.min(x + 0.94, Math.max(x + 0.06, px + Math.cos(turn) * 0.16));
  const gz = Math.min(y + 0.94, Math.max(y + 0.06, pz + Math.sin(turn) * 0.16));
  out.push({
    family: remapped(c, 'grass'),
    variant: Math.floor(tileHash(x + 25601, y + 25703) * VARIANTS_PER_FAMILY),
    x: gx,
    z: gz,
    y: surfaceWorldY(c.surface, gx, gz),
    yawTurns: tileHash(x + 25801, y + 25903),
    scale: openObjectScale('grass', tileHash(x + 26003, y + 26111)),
    small: true,
  });
}

/**
 * The plateau's own stones. One dark slab a tile, all one size and evenly spaced, read as worms. A flat-topped ridge tile that is NOT cut into blocks holds stones only beside a cut tile -- at the foot of a
 * step (the cut tile stands higher) or just behind the rim (the cut tile is at its own level) -- and behind the rim only
 * inside a patch of the `PLATEAU_GROUP_PERIOD`-tile group field, so the groups are uneven and bare rock lies between and
 * behind them. A group is
 * one to four stones of mixed size (most small, a few large: the roll is squared) gathered towards the step or the rim.
 * About a quarter of the one-slab-in-0.6-tiles this replaces; families the map already draws, so no new batch.
 */
export const PLATEAU_GROUP_PERIOD = 2.6;
export const PLATEAU_GROUP_CUT = 0;
export const PLATEAU_FOOT_P = 0.8;
export const PLATEAU_RIM_P = 0.52;
export const PLATEAU_GROUP_MAX = 4;
export const PLATEAU_GROUP_SPREAD = 0.3;
export const PLATEAU_GROUP_PULL = 0.22;
export const PLATEAU_ROCK_SHARE = 0.6;
export const PLATEAU_STONE_SCALE_MIN = 0.3;
export const PLATEAU_STONE_SCALE_MAX = 1.15;
/** A top's stone at or under this scale is `small` (no shadow, `DecorPlacement.small`): 0.33 m for the tallest rock model,
 *  as tall as the tallest stone of a fallen heap. The few large ones keep their shadow. */
export const PLATEAU_SMALL_SCALE = 0.6;
const PLATEAU_GROUP_SEED = 7151;

function emitPlateauStones(c: DecorContext, cliff: CliffContext, x: number, y: number, out: DecorPlacement[]): void {
  const { width, height } = c.input;
  const here = cliff.levels[y * width + x] as number;
  let foot = false;
  let towardsX = 0;
  let towardsZ = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (cliff.mask[ny * width + nx] === 0) continue;
      if ((cliff.levels[ny * width + nx] as number) > here) foot = true;
      towardsX += dx;
      towardsZ += dy;
    }
  }
  const reach = Math.hypot(towardsX, towardsZ);
  // No cut tile beside it: bare rock. (A tile ringed evenly by cut tiles has no side to gather towards; it stays bare too.)
  if (reach === 0) return;
  // The foot of a step always gathers what falls from it; behind the rim only a patch of the group field holds stones.
  if (!foot && fbm2(x + 0.5, y + 0.5, PLATEAU_GROUP_PERIOD, 2, PLATEAU_GROUP_SEED) < PLATEAU_GROUP_CUT) return;
  if (tileHash(x + 19013, y + 9011) >= (foot ? PLATEAU_FOOT_P : PLATEAU_RIM_P)) return;
  const many = tileHash(x + 19121, y + 9103);
  const n = 1 + Math.floor(many * many * PLATEAU_GROUP_MAX);
  const sx = x + 0.5 + (towardsX / reach) * PLATEAU_GROUP_PULL + (tileHash(x + 19207, y + 9203) - 0.5) * 0.3;
  const sz = y + 0.5 + (towardsZ / reach) * PLATEAU_GROUP_PULL + (tileHash(x + 19301, y + 9311) - 0.5) * 0.3;
  for (let k = 0; k < n; k++) {
    const turn = tileHash(x * 7 + k + 19403, y * 5 + k + 9403) * 2 * Math.PI;
    const far = PLATEAU_GROUP_SPREAD * Math.sqrt(tileHash(x * 5 + k + 19501, y * 3 + k + 9511));
    const px = Math.min(x + 0.94, Math.max(x + 0.06, sx + Math.cos(turn) * far));
    const pz = Math.min(y + 0.94, Math.max(y + 0.06, sz + Math.sin(turn) * far));
    const roll = tileHash(x * 11 + k + 19603, y * 13 + k + 9601);
    const family = tileHash(x * 19 + k + 19709, y * 23 + k + 9719) < PLATEAU_ROCK_SHARE ? 'rock' : 'slab';
    const scale = PLATEAU_STONE_SCALE_MIN + roll * roll * (PLATEAU_STONE_SCALE_MAX - PLATEAU_STONE_SCALE_MIN);
    out.push({
      family,
      variant: Math.floor(tileHash(x * 29 + k + 19801, y * 31 + k + 9803) * VARIANTS_PER_FAMILY),
      x: px,
      z: pz,
      y: seatedY(c, family, x, y, px, pz, scale),
      yawTurns: tileHash(x * 37 + k + 19913, y * 41 + k + 9901),
      scale,
      ...(scale <= PLATEAU_SMALL_SCALE ? { small: true as const } : {}),
    });
  }
}

/**
 * GH-3187 (`land.plants: "clumps"` with `land.cliffs`): oak scrub against the seen foot of a standing wall, in groups of one
 * to four with gaps (`FOOT_SCRUB_*`). A group belongs to a STRETCH of the wall, `FOOT_SCRUB_STRETCH_CELLS` cells long; this
 * is called once for each cell, and emits the bushes of the stretch's group that stand in that cell.
 */
function emitFootScrub(c: DecorContext, cliff: CliffContext, flank: number, x: number, y: number, cell: number, line: number, out: DecorPlacement[]): void {
  const { input, surface, graph } = c;
  // The Low preset draws no scrub at a wall's foot, and Medium the first bush of each group, the wide one: a group to every
  // stretch still, so the foot of a cliff does not look cut off (`TerrainInput.landDetail`).
  if (input.landDetail === 'low') return;
  const stretch = Math.floor(cell / FOOT_SCRUB_STRETCH_CELLS);
  const key = stretch * 4 + flank;
  const length = FOOT_SCRUB_STRETCH_CELLS * FAN_CELL;
  const roll = tileHash(key + 32003, line + 32117);
  let n = 1;
  for (let share = FOOT_SCRUB_GROUP_SHARES[0] as number; n < FOOT_SCRUB_GROUP_SHARES.length && roll >= share; n++) share += FOOT_SCRUB_GROUP_SHARES[n] as number;
  const step = FOOT_SCRUB_STEP_MIN + tileHash(key + 32203, line + 32309) * (FOOT_SCRUB_STEP_MAX - FOOT_SCRUB_STEP_MIN);
  const span = (n - 1) * step;
  // Anywhere in the stretch that leaves the clear ends: the gaps between groups are uneven, and two groups never touch.
  const centre = stretch * length + FOOT_SCRUB_CLEAR + span / 2 + tileHash(key + 33203, line + 33311) * (length - span - 2 * FOOT_SCRUB_CLEAR);
  // Where bush `k` of the group stands, or null where it cannot: off the map, off open ground, past the wall's end, or on an
  // inner corner's tile, which is the other wall's (the two walls' groups would meet there as one of up to six).
  const spot = (k: number): { along: number; px: number; pz: number } | null => {
    const along = centre + (k - (n - 1) / 2) * step + (tileHash(key * 7 + k + 32603, line * 5 + k + 32707) - 0.5) * 0.08;
    const outBy = FOOT_SCRUB_OUT_MIN + tileHash(key * 5 + k + 32401, line * 3 + k + 32503) * (FOOT_SCRUB_OUT_MAX - FOOT_SCRUB_OUT_MIN);
    const px = flank === 0 ? x + 1 + outBy : along;
    const pz = flank === 0 ? along : y + 1 + outBy;
    if (px < 0 || pz < 0 || px >= input.width || pz >= input.height || !isOpenScatterAt(input, graph, px, pz)) return null;
    // Against the wall, never past its end: the tile behind the bush is cut rock two levels or more over the bush's ground.
    const bx = flank === 0 ? x : Math.floor(along);
    const by = flank === 0 ? Math.floor(along) : y;
    const behind = by * input.width + bx;
    const own = Math.floor(pz) * input.width + Math.floor(px);
    if (cliff.mask[behind] === 0 || (cliff.levels[behind] as number) - (cliff.levels[own] as number) < 2) return null;
    if (flank === 1 && Math.floor(px) > 0 && cliff.mask[own - 1] !== 0 && (cliff.levels[own - 1] as number) - (cliff.levels[own] as number) >= 2) return null;
    return { along, px, pz };
  };
  // Medium keeps one bush of the group: the first that can stand.
  let only = -1;
  if (input.landDetail === 'medium') for (let k = 0; k < n && only === -1; k++) if (spot(k) !== null) only = k;
  for (let k = 0; k < n; k++) {
    if (input.landDetail === 'medium' && k !== only) continue;
    const at = spot(k);
    if (at === null || Math.floor(at.along / FAN_CELL) !== cell) continue;
    const size = tileHash(key * 37 + k + 32801, line * 41 + k + 32909);
    // The first is the wide bush; each other is one too half the time, else a round one.
    const wide = k === 0 || tileHash(key * 43 + k + 33401, line * 47 + k + 33503) < FOOT_SCRUB_WIDE_SHARE;
    out.push({
      family: remapped(c, 'bush'),
      variant: wide ? MAQUIS_WIDE_VARIANT : MAQUIS_ROUND_VARIANT,
      x: at.px,
      z: at.pz,
      y: surfaceWorldY(surface, at.px, at.pz),
      yawTurns: fanYaw(tileHash(key * 29 + k + 33013, line * 31 + k + 33107)),
      ...bushOfScale(wide ? FOOT_SCRUB_MAIN_SCALE_MIN + size * (FOOT_SCRUB_MAIN_SCALE_MAX - FOOT_SCRUB_MAIN_SCALE_MIN) : FOOT_SCRUB_SCALE_MIN + size * (FOOT_SCRUB_SCALE_MAX - FOOT_SCRUB_SCALE_MIN)),
    });
  }
}

/**
 * GH-3187: what stands at the foot of a HUMP (a ridge one tile wide, `surface.ts`): oak scrub and small stones along the two
 * feet the camera sees (east and south), as at a cut wall's foot. A hump's flank runs a metre or so into the open tile
 * beside it (`humpReachAt`), and everything here stands low on that flank or just beyond its foot, `HUMP_FOOT_SHARE_MIN` to
 * `HUMP_FOOT_SHARE_MAX` of the reach out from the tile's line, at the height of the ground as it is drawn there. Placed
 * inside the ridge's own tile they stood on the face, up to 1.8 m up it (run 15).
 *
 * A foot is dressed only where open ground lies beyond it: none against a standing block, a building, a road or the rim.
 *
 * The scrub stands in GROUPS with gaps, never in a row (run 8's hedge): a group belongs to a STRETCH of the foot
 * `HUMP_FOOT_STRETCH_TILES` long, `HUMP_FOOT_SCRUB_P` of the stretches hold one, of one to `HUMP_FOOT_SCRUB_MAX` bushes (the
 * wide one first, as at a wall) a wall's own step apart, and it keeps `FOOT_SCRUB_CLEAR` from the stretch's ends, so two
 * groups are 0.72 of a tile apart or more. Each tile emits the bushes of its stretch's group that stand in it.
 * `HUMP_FOOT_STONE_P` of the feet hold one to `HUMP_FOOT_STONE_MAX` stones no taller than a cut wall's end's. The Low
 * preset draws no scrub and Medium the first bush of each group, as at a wall's foot (`TerrainInput.landDetail`).
 */
export const HUMP_FOOT_SHARE_MIN = 0.75;
export const HUMP_FOOT_SHARE_MAX = 1.15;
export const HUMP_FOOT_STRETCH_TILES = 2;
export const HUMP_FOOT_SCRUB_P = 0.8;
export const HUMP_FOOT_SCRUB_MAX = 3;
/** Smaller than a wall's (`FOOT_SCRUB_MAIN_SCALE_*`): the bush stands low on the flank, a metre into the open tile. */
export const HUMP_FOOT_SCRUB_SCALE_MIN = 0.9;
export const HUMP_FOOT_SCRUB_SCALE_MAX = 1.4;
export const HUMP_FOOT_STONE_P = 0.55;
export const HUMP_FOOT_STONE_MAX = 3;

function emitHumpFoot(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const { input, surface, graph } = c;
  const { width, height } = input;
  const humps = input.humps;
  if (!humps) return;
  for (let flank = 0; flank < 2; flank++) {
    const nx = flank === 0 ? x + 1 : x;
    const ny = flank === 0 ? y : y + 1;
    if (nx >= width || ny >= height) continue;
    // The ridge runs on that way, or what lies there is not open ground: no foot to dress.
    if (humps.mask[ny * width + nx] !== 0 || !isOpenScatterAt(input, graph, nx + 0.5, ny + 0.5)) continue;
    const key = (y * width + x) * 2 + flank;
    // Where a thing `along` the foot stands: `HUMP_FOOT_SHARE_MIN` to `_MAX` of the flank's reach out from the tile's line
    // (`humpReachAt`), on the ground as it is drawn there (`surfaceWorldY`): low on the flank's earth, never on the rock.
    const at = (along: number, roll: number): { px: number; pz: number; py: number } => {
      const lx = flank === 0 ? x + 1 : x + along;
      const lz = flank === 0 ? y + along : y + 1;
      const outBy = humpReachAt(lx, lz) * (HUMP_FOOT_SHARE_MIN + roll * (HUMP_FOOT_SHARE_MAX - HUMP_FOOT_SHARE_MIN));
      const px = flank === 0 ? lx + outBy : lx;
      const pz = flank === 0 ? lz : lz + outBy;
      return { px, pz, py: surfaceWorldY(surface, px, pz) };
    };
    // The stretch of this foot the tile lies in, and the line the foot runs on: one group to a stretch.
    const from = flank === 0 ? y : x;
    const line = flank === 0 ? x : y;
    const stretch = Math.floor(from / HUMP_FOOT_STRETCH_TILES);
    const group = stretch * 2 + flank;
    if (c.edgeDist !== null && input.landDetail !== 'low' && tileHash(group + 34003, line + 34109) < HUMP_FOOT_SCRUB_P) {
      const n = 1 + Math.floor(tileHash(group + 34201, line + 34301) * HUMP_FOOT_SCRUB_MAX);
      const step = FOOT_SCRUB_STEP_MIN + tileHash(group + 34403, line + 34501) * (FOOT_SCRUB_STEP_MAX - FOOT_SCRUB_STEP_MIN);
      const span = (n - 1) * step;
      const centre = stretch * HUMP_FOOT_STRETCH_TILES + FOOT_SCRUB_CLEAR + span / 2 + tileHash(group + 34603, line + 34703) * (HUMP_FOOT_STRETCH_TILES - span - 2 * FOOT_SCRUB_CLEAR);
      for (let k = 0; k < n; k++) {
        // Medium keeps the group's first bush, the wide one.
        if (input.landDetail === 'medium' && k !== 0) continue;
        const along = centre + (k - (n - 1) / 2) * step;
        if (Math.floor(along) !== from) continue;
        const p = at(along - from, tileHash(group * 5 + k + 34801, line * 3 + k + 34903));
        const wide = k === 0 || tileHash(group * 7 + k + 35003, line * 5 + k + 35101) < FOOT_SCRUB_WIDE_SHARE;
        out.push({
          family: remapped(c, 'bush'),
          variant: wide ? MAQUIS_WIDE_VARIANT : MAQUIS_ROUND_VARIANT,
          x: p.px,
          z: p.pz,
          y: p.py,
          yawTurns: fanYaw(tileHash(group * 11 + k + 35201, line * 7 + k + 35303)),
          ...bushOfScale(HUMP_FOOT_SCRUB_SCALE_MIN + tileHash(group * 13 + k + 35401, line * 11 + k + 35507) * (HUMP_FOOT_SCRUB_SCALE_MAX - HUMP_FOOT_SCRUB_SCALE_MIN)),
          foot: true,
        });
      }
    }
    if (tileHash(key + 36007, 36101) >= HUMP_FOOT_STONE_P) continue;
    const stones = 1 + Math.floor(tileHash(key + 36209, 36307) * HUMP_FOOT_STONE_MAX);
    for (let k = 0; k < stones; k++) {
      const p = at(0.05 + 0.9 * tileHash(key * 3 + k + 36401, 36503 + k), tileHash(key * 17 + k + 36607, 36709 + k));
      const rock = tileHash(key * 19 + k + 36803, 36901 + k) < CLIFF_RUBBLE_ROCK_SHARE;
      const roll = tileHash(key * 23 + k + 37003, 37103 + k);
      out.push({
        family: rock ? 'rock' : 'slab',
        variant: Math.floor(tileHash(key * 29 + k + 37201, 37307 + k) * VARIANTS_PER_FAMILY),
        x: p.px,
        z: p.pz,
        y: p.py,
        yawTurns: tileHash(key * 31 + k + 37409, 37501 + k),
        scale: rock
          ? CLIFF_RUBBLE_ROCK_SCALE_MIN + roll * (CLIFF_END_ROCK_SCALE_MAX - CLIFF_RUBBLE_ROCK_SCALE_MIN)
          : CLIFF_RUBBLE_SLAB_SCALE_MIN + roll * (CLIFF_RUBBLE_SLAB_SCALE_MAX - CLIFF_RUBBLE_SLAB_SCALE_MIN),
        small: true,
        foot: true,
      });
    }
  }
}

function emitCliffRubble(c: DecorContext, cliff: CliffContext, x: number, y: number, out: DecorPlacement[]): void {
  const { input, surface, graph } = c;
  const { width, height } = input;
  const top = cliff.levels[y * width + x] as number;
  const end = cliffStands(cliff, x, y);
  // The tile's own level is one block now: the rim rolls at `CLIFF_RIM_PLACES` places of the tile, each that stands on it. A
  // bay is a wedge at most 0.4 m deep: nothing stands in one.
  for (const s of [...cliffSeeds(cliff, x, y)]) {
    if (!s.plain) continue;
    for (let k = 0; k < CLIFF_RIM_PLACES; k++) {
      const px = x + 0.04 + 0.92 * tileHash(x * 13 + k + 20011, y * 17 + 9011);
      const pz = y + 0.04 + 0.92 * tileHash(x * 19 + 20101, y * 23 + k + 9103);
      if (cliffHeightAt(cliff, px, pz) < top * WORLD_PER_LEVEL - 1e-6) continue;
      emitCliffRim(c, cliff, { ...s, x: px, z: pz, key: s.key * 8 + k, reach: cliffDropDistance(cliff, x, y, px, pz) }, x, y, out);
    }
  }
  for (let flank = 0; flank < 2; flank++) {
    const nx = flank === 0 ? x + 1 : x;
    const ny = flank === 0 ? y : y + 1;
    if (nx >= width || ny >= height) continue;
    if ((cliff.levels[ny * width + nx] as number) > top - CLIFF_MIN_DROP_LEVELS) continue;
    // Fallen stone lies in FANS: under a broken stretch of the wall most cells have one, under a steep stretch few do. A fan is
    // `CLIFF_FAN_MIN`..`CLIFF_FAN_MAX` stones of one cell of the wall, most of them against the face and the larger ones nearest it.
    const from = flank === 0 ? y : x;
    for (let cell = Math.floor(from / FAN_CELL); cell * FAN_CELL < from + 1; cell++) {
      const mid = (cell + 0.5) * FAN_CELL;
      // A cell belongs to the tile its middle stands in, so it is rolled once.
      if (mid < from || mid >= from + 1) continue;
      // Under a collapse the stone is heaped, most in its middle: more cells hold a fan, of more stones, lying further out.
      // None where lower ground round the corner holds the face up (`cliffHeld`): nothing has fallen there.
      const heap = cliffHeld(cliff, x, y, flank === 0 ? 1 : 0, flank === 0 ? 0 : 1) ? 0 : cliffCollapseHeap(cliff, x, y, flank === 0 ? 1 : 0, flank === 0 ? 0 : 1, flank === 0 ? x + 0.5 : mid, flank === 0 ? mid : y + 0.5);
      const key = cell * 4 + flank;
      const line = flank === 0 ? x + 1 : y + 1;
      if (c.edgeDist !== null && heap === 0 && top - (cliff.levels[ny * width + nx] as number) >= 2) emitFootScrub(c, cliff, flank, x, y, cell, line, out);
      if (tileHash(key + 15013, line + 15107) >= (heap > 0 ? CLIFF_FAN_P_BROKEN + (1 - CLIFF_FAN_P_BROKEN) * heap : CLIFF_FAN_P_STEEP)) continue;
      const n = CLIFF_FAN_MIN + Math.floor(tileHash(key + 15217, line + 15331) * (CLIFF_FAN_MAX - CLIFF_FAN_MIN + 1)) + Math.round(heap * CLIFF_FAN_HEAP_EXTRA);
      for (let k = 0; k < n; k++) {
        const reach = tileHash(key * 7 + k + 15601, line * 3 + k + 15727);
        const piled = heap > 0 && !end && tileHash(key * 13 + k + 16603, line * 17 + k + 16703) < CLIFF_HEAP_PILE_SHARE;
        const off = piled
          ? 0.03 + reach * (CLIFF_HEAP_PILE_REACH - 0.03)
          : 0.05 + reach * reach * (CLIFF_RUBBLE_REACH - 0.05) * (CLIFF_FAN_STEEP_REACH + (1 - CLIFF_FAN_STEEP_REACH) * heap);
        // Wider towards its edge, and never past its own tile's ends: a stone lies at a foot, not round a corner from one.
        const along = Math.min(from + 0.98, Math.max(from + 0.02, mid + (tileHash(key * 5 + k + 15401, line * 5 + k + 15511) - 0.5) * FAN_CELL * (piled ? 1 : 0.5 + off)));
        const px = flank === 0 ? x + 1 + off : along;
        const pz = flank === 0 ? along : y + 1 + off;
        if (px < 0 || pz < 0 || px >= width || pz >= height || !isOpenScatterAt(input, graph, px, pz)) continue;
        // At the foot of a standing end, this tile's own or the one round an inside corner, a stone lies flat and small.
        const fx = Math.floor(px);
        const fz = Math.floor(pz);
        const atEnd =
          end ||
          (fx > 0 && px - fx <= CLIFF_RUBBLE_REACH && cliff.mask[fz * width + fx - 1] !== 0 && cliffStands(cliff, fx - 1, fz)) ||
          (fz > 0 && pz - fz <= CLIFF_RUBBLE_REACH && cliff.mask[(fz - 1) * width + fx] !== 0 && cliffStands(cliff, fx, fz - 1));
        const pile = piled && !atEnd;
        // A pile lies under its collapse: a stone thrown past the collapse's end, under the standing wall beside it, is not laid.
        if (pile && (along < from || along >= from + 1 || cliffCollapseHeap(cliff, x, y, flank === 0 ? 1 : 0, flank === 0 ? 0 : 1, flank === 0 ? x + 0.5 : along, flank === 0 ? along : y + 0.5) === 0)) continue;
        const rock = tileHash(key * 19 + k + 15803, line * 23 + k + 15907) < CLIFF_RUBBLE_ROCK_SHARE;
        // Nearest the face the full range of sizes; at the fan's edge only the small ones.
        const roll = pile ? 0.55 + 0.45 * tileHash(key * 37 + k + 16001, line * 41 + k + 16103) : tileHash(key * 37 + k + 16001, line * 41 + k + 16103) * (1 - 0.7 * reach);
        // A pile stone lies on the ones under it: lifted most against the face.
        const lift = pile ? CLIFF_HEAP_LIFT * (1 - reach) * tileHash(key * 43 + k + 16811, line * 47 + k + 16903) : 0;
        out.push({
          family: rock ? 'rock' : 'slab',
          variant: Math.floor(tileHash(key * 29 + k + 16217, line * 31 + k + 16301) * VARIANTS_PER_FAMILY),
          x: px,
          z: pz,
          y: surfaceWorldY(surface, px, pz) + lift,
          yawTurns: tileHash(key * 11 + k + 16411, line * 13 + k + 16519),
          scale: rock
            ? CLIFF_RUBBLE_ROCK_SCALE_MIN + roll * ((atEnd ? CLIFF_END_ROCK_SCALE_MAX : CLIFF_RUBBLE_ROCK_SCALE_MAX) - CLIFF_RUBBLE_ROCK_SCALE_MIN)
            : CLIFF_RUBBLE_SLAB_SCALE_MIN + roll * (CLIFF_RUBBLE_SLAB_SCALE_MAX - CLIFF_RUBBLE_SLAB_SCALE_MIN),
          small: true,
        });
      }
    }
  }
}


/** How far from a crown summit (`crown.ts`) a rock, slab or boulder is SEATED
 *  on the slope: the tell the crown stands on. 4 tiles takes in Milh Flats'
 *  boulder rings (2-4 tiles out) and the dome's own reach onto the ground
 *  around it (Catmull-Rom's support, 2). Further out nothing moves. */
export const CROWN_SEAT_TILES = 4;
/** A seated object never sinks by more than this fraction of its own height.
 *  Measured, not chosen: the first cut sank to the lowest ground under the
 *  whole footprint with a half-height cap, and on Milh Flats the ring boulders
 *  read a size smaller and the knoll's small rocks vanished into the tell. */
export const CROWN_SEAT_MAX_SINK = 0.2;
/** CONTACT radius and height in tiles at scale 1, per seated family. The
 *  height is the family's GLB height (`art/meshes/decor/<family>_<n>.glb`,
 *  largest variant, POSITION bounds); the contact radius is half its
 *  horizontal half-extent, because these meshes are rounded and stand on the
 *  middle of their base -- a slab, a long thin plate, on a quarter of its
 *  1.5-tile length. */
export const CROWN_SEAT_FOOTPRINT: Readonly<Record<'boulder' | 'rock' | 'slab', { radius: number; height: number }>> = {
  boulder: { radius: 0.6, height: 2.3 },
  rock: { radius: 0.19, height: 0.32 },
  slab: { radius: 0.37, height: 0.27 },
};

function crownNearMask(input: TerrainInput): Uint8Array | null {
  const crown = input.crown;
  if (!crown) return null;
  const { width, height } = input;
  const near = new Uint8Array(width * height);
  let any = false;
  for (let t = 0; t < crown.length; t++) {
    if (!crown[t]) continue;
    any = true;
    const cx = t % width;
    const cy = (t - cx) / width;
    for (let dy = -CROWN_SEAT_TILES; dy <= CROWN_SEAT_TILES; dy++) {
      for (let dx = -CROWN_SEAT_TILES; dx <= CROWN_SEAT_TILES; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && y >= 0 && x < width && y < height) near[y * width + x] = 1;
      }
    }
  }
  return any ? near : null;
}

/**
 * The height a rock, slab or boulder is placed at. Everywhere but the tell of
 * a crown summit, the drawn ground under its centre -- unchanged. On that
 * tell, seated on the slope: sunk to the LOWEST ground under its footprint
 * (centre plus eight points on its radius), so the downhill side does not
 * hang clear of the ground, but never by more than `CROWN_SEAT_MAX_SINK` of
 * its own height.
 */
function seatedY(c: DecorContext, family: DecorFamily, tx: number, ty: number, px: number, pz: number, scale: number): number {
  const centre = surfaceWorldY(c.surface, px, pz);
  if (!c.crownNear || !c.crownNear[ty * c.input.width + tx]) return centre;
  if (family !== 'boulder' && family !== 'rock' && family !== 'slab') return centre;
  const { radius, height } = CROWN_SEAT_FOOTPRINT[family];
  const r = radius * scale;
  let low = centre;
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    low = Math.min(low, surfaceWorldY(c.surface, px + Math.cos(a) * r, pz + Math.sin(a) * r));
  }
  return Math.max(low, centre - CROWN_SEAT_MAX_SINK * height * scale);
}

function decorContext(input: TerrainInput, density: number, surface: TerrainSurface): DecorContext {
  const extra = input.openScatter;
  const edgeDist = input.clumps === true ? clumpEdgeDistance(input) : null;
  return {
    input,
    // Absent means arid means a desert tree -- see `TerrainInput.groveFamily`
    // for why that is the safe default rather than the olive.
    grove: input.groveFamily ?? 'desert_tree',
    surface,
    // The clustering pass and the highland pass are the only things in this
    // file that need a road distance at all. Resolved once here rather than
    // per candidate -- `buildRoadGraph` walks the whole grid -- and skipped
    // entirely when the map carries no road tile (`emptyRoadGraph`);
    // `cachedRoadGraph` memoises the REAL graph by `input.decor`'s identity,
    // so a `composeTerrain` rebuild that changes nothing
    // (`ThreeRenderer.ground-control.test.ts`'s I-1 case) never pays to
    // rebuild it a second time, road-bearing maps included.
    graph: cachedRoadGraphOrEmpty(input),
    density,
    // 1 when the theme declares no open scatter: `keepSand` then never drops a
    // tuft, so every theme before GH-322 places exactly what it placed.
    sandKeep: extra ? extra.sandKeep : 1,
    extra,
    crownNear: crownNearMask(input),
    edgeDist,
    grassShare: edgeDist !== null ? clumpGrassShare(input, edgeDist) : 1,
    groveKept: new Map(),
    orchard: input.landTilled !== true || extra?.tree !== 'old_olive' ? null : groveTiles(input) <= ORCHARD_ROWS_MAX_TILES ? 'rows' : 'grid',
    cliff: cliffContext(input, surface),
  };
}

const LIES_LOOSE: ReadonlySet<string> = new Set(['grass', 'sand', 'rock', 'slab']);

/**
 * GH-3187: tile `(x, y)`'s objects of one pass, and where the rock's outline curves (`cliff-round.ts`) each is moved as the
 * rock beside it is: what lay at a wall's foot lies at its foot, and nothing ends up inside it.
 */
function emitTile(c: DecorContext, pass: number, x: number, y: number, out: DecorPlacement[]): void {
  const from = out.length;
  emitTilePass(c, pass, x, y, out);
  // GH-3389: nothing small lies on the steep side of two humps' join. A tree, a bush, a boulder and a ditch tell the player
  // what their tile does, and stay.
  if (c.surface.humps?.joins !== undefined) {
    let kept = from;
    for (let i = from; i < out.length; i++) {
      const p = out[i] as DecorPlacement;
      if ((p.foot === true || LIES_LOOSE.has(p.family)) && onHumpJoin(c.surface, p.x, p.z)) continue;
      out[kept++] = p;
    }
    out.length = kept;
  }
  // One field for cut rock and mounds: a map without cut rock may still have mounds.
  const f = c.cliff?.round ?? c.surface.humpRound ?? null;
  if (f === null) return;
  for (let i = from; i < out.length; i++) {
    const p = out[i] as DecorPlacement;
    const [ax, ay, az] = f.swept ? offRock(c, p) : [p.x, p.y, p.z];
    const [px, py, pz] = bendPoint(f, c.surface, ax, ay, az);
    if (px !== p.x || pz !== p.z) out[i] = { ...p, x: px, y: py, z: pz };
  }
}

/** GH-3389: how far from a cut tile's line an object on open ground keeps under a `swept` outline, in tiles. */
export const SWEPT_FOOT = 0.08;

/** Where an object stands before the bend: off the line a block's straight side stands on, so the bend does not carry it into the block. */
function offRock(c: DecorContext, p: DecorPlacement): [number, number, number] {
  const mask = c.cliff?.mask;
  const { width, height } = c.input;
  const cut = (x: number, y: number): boolean => mask !== undefined && x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] !== 0;
  const tx = Math.floor(p.x);
  const ty = Math.floor(p.z);
  if (cut(tx, ty)) return [p.x, p.y, p.z];
  let { x, z } = p;
  if (cut(tx + 1, ty)) x = Math.min(x, tx + 1 - SWEPT_FOOT);
  if (cut(tx - 1, ty)) x = Math.max(x, tx + SWEPT_FOOT);
  if (cut(tx, ty + 1)) z = Math.min(z, ty + 1 - SWEPT_FOOT);
  if (cut(tx, ty - 1)) z = Math.max(z, ty + SWEPT_FOOT);
  if (x === p.x && z === p.z) return [p.x, p.y, p.z];
  return [x, p.y + surfaceWorldY(c.surface, x, z) - surfaceWorldY(c.surface, p.x, p.z), z];
}

function emitTilePass(c: DecorContext, pass: number, x: number, y: number, out: DecorPlacement[]): void {
  if (pass === 0) emitTerrainDecor(c, x, y, out);
  else if (pass === 1) emitOpenGround(c, x, y, out);
  else if (pass === 2) {
    if (c.extra) emitOpenScatter(c, c.extra, x, y, out);
    if (c.input.lowGround === 'gravel') emitBarRocks(c, x, y, out);
  } else if (c.input.waterside) emitWaterside(c, c.input.waterside, x, y, out);
}

/** Every decor object on the map, in a stable order (see
 *  `TiledDecorPlacements`). `surface` is `buildTerrainSurface(input)`; a
 *  caller that already holds it passes it rather than paying for a second. */
export function decorPlacements(
  input: TerrainInput,
  density: number = SCATTER_DENSITY,
  surface?: TerrainSurface
): DecorPlacement[] {
  return buildDecorPlacements(input, density, surface).placements;
}

/** `decorPlacements`, with the per-tile starts a later splice needs. */
export function buildDecorPlacements(
  input: TerrainInput,
  density: number = SCATTER_DENSITY,
  surface?: TerrainSurface
): TiledDecorPlacements {
  // Every object below sits on the DRAWN ground, sampled at its own
  // jittered position -- not on `elevation[tile] * WORLD_PER_LEVEL`, which
  // was right when a tile top was a flat quad at its own integer height and
  // is wrong now that open ground ramps (`terrain/surface.ts`). A boulder
  // placed at the tile's integer level on a hillside floats on the downhill
  // side of its own tile and buries itself on the uphill side, by up to half
  // a level either way. `surfaceWorldY` still returns exactly that integer
  // on a terrace and on flat ground, so a ridge slab and every object on
  // every one of the four maps with no elevation grid are unmoved.
  const c = decorContext(input, density, surface ?? buildTerrainSurface(input));
  const { width, height } = input;
  const n = width * height;
  const out: DecorPlacement[] = [];
  const starts = new Uint32Array(DECOR_PASSES * (n + 1));
  for (let pass = 0; pass < DECOR_PASSES; pass++) {
    const base = pass * (n + 1);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        starts[base + y * width + x] = out.length;
        emitTile(c, pass, x, y, out);
      }
    }
    starts[base + n] = out.length;
  }
  return tiledResult(input, density, out, starts);
}

function tiledResult(
  input: TerrainInput,
  density: number,
  placements: DecorPlacement[],
  starts: Uint32Array
): TiledDecorPlacements {
  return {
    placements,
    width: input.width,
    height: input.height,
    starts,
    density,
    groveFamily: input.groveFamily,
    openScatter: input.openScatter,
    familyRemap: input.familyRemap,
    waterside: input.waterside,
    boulder: input.boulder ? input.boulder.slice() : null,
  };
}

/**
 * The tiles `prev` was placed from that differ from `input` in what a
 * splice cannot see through `changedTerrainTiles`: the boulder mask, which
 * only decor reads. `null` when `prev` cannot be spliced at all -- another
 * size, density, grove species or open-scatter theme -- which means a full
 * placement.
 */
export function changedDecorTiles(prev: TiledDecorPlacements, input: TerrainInput, density: number): Uint8Array | null {
  if (prev.width !== input.width || prev.height !== input.height) return null;
  if (prev.density !== density) return null;
  if (prev.groveFamily !== input.groveFamily || prev.openScatter !== input.openScatter) return null;
  if (prev.familyRemap !== input.familyRemap || prev.waterside !== input.waterside) return null;
  if ((prev.boulder === null) !== (input.boulder === null)) return null;
  const changed = new Uint8Array(input.width * input.height);
  if (prev.boulder && input.boulder) {
    for (let t = 0; t < changed.length; t++) if (prev.boulder[t] !== input.boulder[t]) changed[t] = 1;
  }
  return changed;
}

/**
 * `buildDecorPlacements(input, density, surface)`, re-emitting only the
 * source tiles `dirty` marks and copying every other tile's placements from
 * `prev` -- the same objects, in the same order. `dirty` must cover every
 * tile within `DECOR_SPLICE_RADIUS_TILES` of anything that changed; the
 * caller derives it, as it does for the ground (`spliceMask`). Exact, not
 * approximate: a copied tile is what the same emitter made from the same
 * inputs, and a re-emitted one runs that emitter again.
 */
export function spliceDecorPlacements(
  prev: TiledDecorPlacements,
  dirty: Uint8Array,
  input: TerrainInput,
  surface: TerrainSurface,
  density: number = SCATTER_DENSITY
): TiledDecorPlacements {
  const c = decorContext(input, density, surface);
  const { width } = input;
  const n = width * input.height;
  const from = prev.placements;
  const out: DecorPlacement[] = [];
  const starts = new Uint32Array(DECOR_PASSES * (n + 1));
  for (let pass = 0; pass < DECOR_PASSES; pass++) {
    const base = pass * (n + 1);
    for (let t = 0; t < n; t++) {
      starts[base + t] = out.length;
      if (dirty[t] !== 0) {
        emitTile(c, pass, t % width, Math.floor(t / width), out);
      } else {
        const end = prev.starts[base + t + 1];
        for (let i = prev.starts[base + t]; i < end; i++) out.push(from[i]);
      }
    }
    starts[base + n] = out.length;
  }
  return tiledResult(input, density, out, starts);
}

/** Pass 1, one tile: everything but plain open ground -- trees, bushes,
 *  rocks, slabs, boulders and ditch segments. */
function emitTerrainDecor(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const { input, grove, surface } = c;
  const { width, height, blocked, cover, decor, boulder } = input;
  const t = y * width + x;
  const d = decor ? decor[t] : 0;
  // A ridge is the one blocked tile that is not a building --
  // `buildings.ts`'s own doc comment says so explicitly, and skips
  // exactly it before ever asking whether a structure stands there.
  // Every OTHER blocked tile is a building or fence: `buildBuildings`'s
  // box already owns that ground entirely, so it gets no decor at all.
  // Mirrors `scatter.ts`'s own `if (blocked) { if (decorHere ===
  // DECOR_RIDGE) { ... } }` shape for its ridge grain.
  if (blocked[t] !== 0 && d !== DECOR_RIDGE) return;
  // GH-3187: a one-tile ridge drawn as a hump keeps no slab (it would lie on a slope a few metres tall): scrub and small
  // stones stand along its seen foot, low on its flank.
  if (input.humps && input.humps.mask[t] !== 0) {
    emitHumpFoot(c, x, y, out);
    return;
  }
  const cv = cover[t];
  const isBoulder = boulder ? boulder[t] !== 0 : false;
  const family = familyFor(d, cv, isBoulder, grove);
  if (family === null) return;
  // Grass and sand ('open') are handled entirely by the clustering pass
  // below -- nothing is placed for them here.
  if (family === 'open') return;
  // GH-3187 (`land.cliffs`): a cut cliff tile throws its stones to the foot and keeps no slab on its ledges.
  if (c.cliff !== null && c.cliff.mask[t] !== 0 && family === 'slab') {
    emitCliffRubble(c, c.cliff, x, y, out);
    return;
  }
  // And the flat top behind the cut blocks is bare rock but for a few uneven groups of stones.
  if (c.cliff !== null && family === 'slab' && isTerrace(surface, x, y)) {
    emitPlateauStones(c, c.cliff, x, y, out);
    // With the ground laid out by the land field, low shrubs stand where it puts earth in the top's joints.
    if (c.input.landform === true) emitPlateauShrubs(c, x, y, out);
    return;
  }

  // Cover level thickens a bush tile; every other family keeps its base
  // density. Clamped so a cover-3 tile cannot exceed 1.
  const tileDensity =
    family === 'bush' ? Math.min(1, BUSH_COVER_BASE * (0.5 + 0.5 * cv)) : DENSITY[family];
  // Own offset stream, like every other roll in this file -- NOT the
  // bare `tileHash(x, y)` scatter.ts's ground grain uses for its own
  // pebble/fleck gate (`rnd > 0.9`, `rnd > 0.84`). A dedicated stream
  // keeps this module's placement gate independent of the ground's own
  // grain roll -- two different rolls reading the same tile, so
  // whether a tile is "pebbled" tells nothing about whether it also
  // gets a rock, a bush or a tree, whatever that family's density is.
  if (tileHash(x + 449, y + 823) >= tileDensity) return;

  // GH-3389: a worked orchard is planted with the old olive, in rows where it is small and on an even grid where it is
  // big, with no thinning. A tile between them, or on a camp's ground, draws no tree; by a road or a building it keeps
  // the verge shrub.
  if (c.orchard !== null && family === grove) {
    const planted = c.orchard === 'rows' ? orchardRow(x, y) : x % ORCHARD_GRID_TILES === 0 && y % ORCHARD_GRID_TILES === 0;
    if (!onCamp(input, t) && !inMiddle(input, t) && planted) emitOrchardTree(c, x, y, out);
    else if (nearStructureOrRoad(input, x, y)) emitGroveShrub(c, x, y, out);
    return;
  }

  // GH-3187 (clumps): old trees stand apart. A grove tile whose tree would stand under `TREE_APART_TILES` from a nearer
  // grove tile's draws a low shrub in its place: the tile is still cover, and still reads as growth.
  // And a grove tile on a camp's ground (`TerrainInput.treeClear`, its second bit) draws the shrub too: no crown over a
  // force where it forms up.
  if (input.clumps === true && input.landFields !== true && family === grove && (onCamp(input, t) || !groveTreeKept(c, x, y))) {
    // GH-3389: a worked orchard's floor is tilled earth, and the shrub stands only on a road's verge or against a building.
    if (input.landTilled !== true || nearStructureOrRoad(input, x, y)) emitGroveShrub(c, x, y, out);
    return;
  }

  // A ditch is placed, not scattered. Every other family below jitters
  // its position, rolls a variant, rolls a yaw and rolls a scale, which
  // is exactly right for a bush and exactly wrong for a segment of a
  // continuous earthwork: any one of those four would open a gap or an
  // overlap along the run. So this branch shares nothing with the code
  // after it but the tile loop itself.
  //
  // It sits BELOW the density gate rather than above it, and that is not
  // cosmetic: above it, `DENSITY.ditch` would be a constant with a
  // comment and no reader, and a later edit to 0.5 would punch holes in
  // every ditch on every map with nothing to catch it. Below it, 1.0 is
  // load-bearing -- `tileHash` returns strictly under 1, so the roll can
  // never skip a ditch tile, and lowering it fails a test.
  if (family === 'ditch') {
    for (const yawTurns of ditchYawTurns(decor, width, height, x, y)) {
      out.push({
        family: 'ditch',
        variant: DITCH_VARIANT,
        // The tile's exact centre. The segment is one tile long, so this
        // makes it span [x, x+1] precisely and abut its neighbours.
        x: x + 0.5,
        z: y + 0.5,
        y: surfaceWorldY(surface, x + 0.5, y + 0.5) + DITCH_LIFT,
        yawTurns,
        scale: DITCH_SCALE,
      });
    }
    return;
  }

  // A reed mat is laid by clump and kept off the open water, so it shares
  // nothing with the single jittered object below either. Same placement as
  // the ditch's: BELOW the density gate, where `DENSITY.reed = 1` is read.
  if (family === 'reed') {
    emitReedMat(c, x, y, out);
    return;
  }

  const jx = tileHash(x + 101, y + 7) - 0.5;
  const jy = tileHash(x + 13, y + 401) - 0.5;
  const scale = 0.8 + tileHash(x + 71, y + 137) * 0.4;
  out.push({
    family: remapped(c, family),
    variant: Math.floor(tileHash(x + 53, y + 991) * VARIANTS_PER_FAMILY),
    // WORLD space, not screen. `MeshData`'s own doc: "game tile (x, y) ->
    // (x, height, y)". `isoX`/`isoY` are the projection the CAMERA
    // applies -- baking them in here would project twice. Jitter is
    // therefore in tile units (+/-0.3 of a tile).
    x: x + 0.5 + jx * 0.6,
    z: y + 0.5 + jy * 0.6,
    // The drawn ground under this object's OWN jittered position, not
    // its tile's integer level -- see the `surface` note in
    // `buildDecorPlacements`. Elevation is authored independently of the `^`
    // symbol (`map.ts`: "orthogonal to the terrain symbol on purpose"),
    // and a real ridge's elevation IS already raised above its
    // surroundings -- Tel Marum's authored grid reads elevation 3 at its
    // ridge tiles against 1 on the open ground beside them, the
    // two-level rise CLAUDE.md's map section describes for every
    // blocking tile. A ridge is a TERRACE (`surface.ts`), so a slab
    // still lands on the ridge's own flat drawn top, to the bit.
    y: seatedY(c, family, x, y, x + 0.5 + jx * 0.6, y + 0.5 + jy * 0.6, scale),
    yawTurns: tileHash(x + 617, y + 29),
    // A cover's bush on a map that draws clumps follows the clumps' rule: under a metre it is small.
    ...(family === 'bush' && c.edgeDist !== null ? bushOfScale(scale) : { scale }),
  });

  // A second, smaller tree on the same grove tile -- retiring the
  // procedural canopy (`grove.ts`, Task 7) means this is now the ONLY
  // place a grove tile's tree count is decided, so it reproduces
  // grove.ts's own twin rule exactly (`tileHash(x * 3, y * 7) > 0.62`,
  // second tree at 0.68 scale) rather than silently thinning every
  // grove to one tree per tile. Own hash stream (601/491, an offset
  // pair unused by any other roll in this file) so the second tree's
  // position/variant/yaw are independent draws, not a duplicate
  // stacked exactly on the first.
  // `family === grove`, not `=== 'tree'`: the twin rule is about a GROVE
  // TILE carrying two canopies, and since 2026-09-07 the species on that
  // tile is the theme's (`GroveFamily`). Keyed on the literal olive it
  // stopped firing on every arid map at once and thinned every desert
  // grove to one tree -- caught by this file's own twin tests.
  // A cedar or an oak grove never twins (`NO_TWIN`).
  if (family === grove && !NO_TWIN.has(grove) && tileHash(x * 3, y * 7) > 0.62) {
    const jx2 = tileHash(x + 601, y + 491) - 0.5;
    const jy2 = tileHash(x + 491, y + 601) - 0.5;
    out.push({
      family: grove,
      variant: Math.floor(tileHash(x + 601, y + 991) * VARIANTS_PER_FAMILY),
      x: x + 0.5 + jx2 * 0.6,
      z: y + 0.5 + jy2 * 0.6,
      y: surfaceWorldY(surface, x + 0.5 + jx2 * 0.6, y + 0.5 + jy2 * 0.6),
      yawTurns: tileHash(x + 601, y + 29),
      scale: scale * 0.68,
    });
  }
}

/** Clumps a `~` tile lays (GH-871 P3, the lead's ruling of 30 Oct): three, where P2 laid one plus a
 *  50% second (mean 1.5). The measured reed share of the marsh at zoom 1 was 29% at 1.5 and the sheet's
 *  target is 65-75% of the dry part; the model is capped at 400 triangles, so the count is the lever. */
const REED_CLUMPS = 3;
/** A reed clump's centre is jittered over this much of its tile (+/- half). */
const REED_JITTER = 0.9;
/**
 * The (x, z) stream offsets of a reed clump's four candidate centres, clump 0
 * then clump 1. Each pair feeds `tileHash(x + a, y + b)` for the x jitter and
 * the swapped pair for the z jitter. None appears in `decor-place.ts`,
 * `prop-place.ts`, `scatter.ts` or `grove.ts` (grepped, GH-871 R-7).
 */
const REED_CENTRE_STREAMS: readonly (readonly [number, number])[] = [
  [10453, 10567], [10687, 10799], [10909, 11027], [11131, 11261],
  [11383, 11489], [11593, 11701], [11813, 11923], [12041, 12157],
  // Clump 2 (P3), fresh pairs grepped unused in packages/render and packages/app.
  [13337, 13441], [13567, 13691], [13799, 13913], [14029, 14143],
];
/** Clump 2's variant and yaw streams (clumps 0 and 1 read the single object's and the grove twin's). */
const REED_THIRD_VARIANT_STREAM: readonly [number, number] = [14251, 14363];
const REED_THIRD_YAW_STREAM: readonly [number, number] = [14479, 14591];

/**
 * The waterside pass's streams (R-8), each an `(a, b)` pair feeding
 * `tileHash(x + a, y + b)`; the jitter pair is also read swapped for z. None
 * appears in `decor-place.ts`'s other passes, `prop-place.ts`, `scatter.ts` or
 * `grove.ts` (grepped, GH-871 P2 T6c), and none is a reed stream above.
 */
const WATERSIDE_ROLL_STREAM: readonly [number, number] = [12301, 12413];
const WATERSIDE_JITTER_STREAM: readonly [number, number] = [12541, 12653];
const WATERSIDE_VARIANT_STREAM: readonly [number, number] = [12739, 12823];
const WATERSIDE_YAW_STREAM: readonly [number, number] = [12911, 13007];
const WATERSIDE_SCALE_STREAM: readonly [number, number] = [13121, 13229];

/**
 * A `~` tile's reed mat (R-7, three clumps since P3): a clump tries up to four jittered
 * centres and takes the first that is not water (`marshWaterAt < 0.5`); if all
 * four are water the clump is dropped, and the water shows through. Scale is
 * the per-tile 0.8-1.2 roll. The mat's real footprint (about 0.8 tile) is
 * P3's, tuned with the real mesh.
 */
function emitReedMat(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const { input, surface } = c;
  const scale = 0.8 + tileHash(x + 71, y + 137) * 0.4;
  for (let k = 0; k < REED_CLUMPS; k++) {
    for (let a = 0; a < 4; a++) {
      const [ox, oy] = REED_CENTRE_STREAMS[k * 4 + a];
      const px = x + 0.5 + (tileHash(x + ox, y + oy) - 0.5) * REED_JITTER;
      const pz = y + 0.5 + (tileHash(x + oy, y + ox) - 0.5) * REED_JITTER;
      if (marshWaterAt(input.decor, input.width, input.height, px, pz) >= 0.5) continue;
      out.push({
        family: 'reed',
        // Clump 0 reads the single object's own variant and yaw streams, clump 1
        // the grove twin's (a `~` tile is never a grove tile), clump 2 its own.
        variant:
          k === 2
            ? Math.floor(tileHash(x + REED_THIRD_VARIANT_STREAM[0], y + REED_THIRD_VARIANT_STREAM[1]) * VARIANTS_PER_FAMILY)
            : Math.floor(tileHash(x + (k === 0 ? 53 : 601), y + 991) * VARIANTS_PER_FAMILY),
        x: px,
        z: pz,
        y: surfaceWorldY(surface, px, pz),
        yawTurns:
          k === 2
            ? tileHash(x + REED_THIRD_YAW_STREAM[0], y + REED_THIRD_YAW_STREAM[1])
            : tileHash(x + (k === 0 ? 617 : 601), y + 29),
        scale,
      });
      break;
    }
  }
}

/** Pass 2, one tile: clustered grass and sand (G8, spec §3.4) seeded by an
 *  open tile, then its singleton. A member may land on a neighbouring tile,
 *  which is why a splice's margin is wider than the tile that changed. */
function emitOpenGround(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const { input, grove, surface, graph, density, sandKeep } = c;
  const { width, blocked, cover, decor, boulder } = input;
  const t = y * width + x;
  if (blocked[t] !== 0) return;
  const d = decor ? decor[t] : 0;
  const cv = cover[t];
  const isBoulder = boulder ? boulder[t] !== 0 : false;
  if (familyFor(d, cv, isBoulder, grove) !== 'open') return;
  // GH-3187: 1 everywhere unless the input carries `clumps`, and `p * 1` is `p` to the bit.
  const gain = c.edgeDist !== null ? clumpGain(c.edgeDist[t] as number) * c.grassShare : 1;
  // GH-3392: no tuft stands on limestone. Every other tuft is where it was.
  const stone = input.pasture === true ? pastureShares(input) : null;
  const onStone = (px: number, pz: number): boolean => stone !== null && stone.rockAt(px, pz) > PASTURE_GRASS_OFF;

  if (tileHash(x + 2203, y + 1499) < CLUSTER_SEED_P * density * gain) {
    const clusterFamily = openObjectFamily(tileHash(x + 977, y + 311));
    const count =
      CLUSTER_MIN + Math.floor(tileHash(x + 3301, y + 709) * (CLUSTER_MAX - CLUSTER_MIN + 1));
    for (let k = 0; k < count; k++) {
      const angle = tileHash(x * 7 + k + 3001, y * 5 + k + 1709) * TAU;
      const radius =
        CLUSTER_R_MIN + tileHash(x * 5 + k + 1201, y * 3 + k + 4409) * (CLUSTER_R_MAX - CLUSTER_R_MIN);
      const mx = x + 0.5 + Math.cos(angle) * radius;
      const mz = y + 0.5 + Math.sin(angle) * radius;
      if (!isOpenScatterAt(input, graph, mx, mz) || onStone(mx, mz)) continue;
      if (clusterFamily === 'sand' && !keepSand(sandKeep, mx, mz)) continue;
      out.push({
        family: remapped(c, clusterFamily),
        variant: Math.floor(tileHash(x * 19 + k + 8101, y * 23 + k + 5407) * VARIANTS_PER_FAMILY),
        x: mx,
        z: mz,
        y: surfaceWorldY(surface, mx, mz),
        yawTurns: tileHash(x * 29 + k + 9203, y * 31 + k + 6301),
        scale: openObjectScale(clusterFamily, tileHash(x * 37 + k + 4801, y * 41 + k + 2003)),
      });
    }
  }

  // The old unconditional per-tile object, still gated on its own old
  // stream (449/823) -- reused here as the singleton roll rather than a
  // fresh offset, and every other roll below (position, variant, yaw,
  // scale) is the exact formula that tile's one object used to get.
  if (tileHash(x + 449, y + 823) < SINGLETON_P * density * gain) {
    const singletonFamily = openObjectFamily(tileHash(x + 977, y + 311));
    const jx = tileHash(x + 101, y + 7) - 0.5;
    const jy = tileHash(x + 13, y + 401) - 0.5;
    const sx = x + 0.5 + jx * 0.6;
    const sz = y + 0.5 + jy * 0.6;
    if (isOpenScatterAt(input, graph, sx, sz) && !onStone(sx, sz) && (singletonFamily !== 'sand' || keepSand(sandKeep, sx, sz))) {
      out.push({
        family: remapped(c, singletonFamily),
        variant: Math.floor(tileHash(x + 53, y + 991) * VARIANTS_PER_FAMILY),
        x: sx,
        z: sz,
        y: surfaceWorldY(surface, sx, sz),
        yawTurns: tileHash(x + 617, y + 29),
        scale: openObjectScale(singletonFamily, tileHash(x + 71, y + 137)),
      });
    }
  }
}

/** Whether a sand tuft at `(px, pz)` survives a theme's `sandKeep`. Keyed on
 *  the tuft's own tile through a dedicated stream (5551/7717), so the kept
 *  fraction is spatially even rather than all-or-nothing per clump. `keep`
 *  of 1 keeps every tuft (`tileHash` is strictly below 1). */
function keepSand(keep: number, px: number, pz: number): boolean {
  return keep >= 1 || tileHash(Math.floor(px) + 5551, Math.floor(pz) + 7717) < keep;
}

/**
 * GH-322's open-ground pass, one tile: trees, outcrop boulders, bushes and
 * stone chips over plain open ground, denser on the "foothill" (within two
 * tiles of a ridge, a knoll or higher ground). One roll a tile on its own
 * stream (4441/6673) -- tree, boulder, bush and chip take consecutive bands
 * of it, so the four probabilities add. A foothill chip also gathers a
 * cluster of 2-4 more stones on `chipCluster` of its tiles: scree collects
 * below slopes.
 *
 * Never within a tile of a road or a building: a cedar in a doorway or on a
 * verge reads as authored content nobody authored. Every stream offset here
 * is unused by the passes above, so turning this on moves none of their
 * placements -- what a highland map loses relative to arid is only what
 * `sandKeep` drops.
 *
 * Decor never reaches the sim (`applyTerrain` passes blocked/cover/elevation/
 * boulder only): a cedar here is no cover, blocks no sight line and stops
 * no vehicle. The band-6 occlusion outline keeps a unit behind one legible.
 */
/** GH-3394: off the bank, this share of the tiles that would hold a wadi shrub keep it. */
const LOW_SHRUB_SHARE = 0.25;

/** GH-3394: a wadi's shrubs gather along the bank, and some along the channels' edges; on the bars and in the channels there are
 *  none. Out on the plain the clump rules thin them as they do on any land map. A salt flat has none of its own. */
function lowShrubAt(input: TerrainInput, x: number, y: number): boolean {
  const plan = lowPlanOf(input);
  if (lowBankAt(plan, input.width, input.height, x, y)) return true;
  if (tileHash(x + 37003, y + 37111) >= LOW_SHRUB_SHARE) return false;
  if (lowInside(plan, input.width, input.height, x + 0.5, y + 0.5) < 0) return input.lowGround === 'gravel' && (plan.high[y * input.width + x] as number) === 0;
  return input.lowGround === 'gravel' && channelEdgeAt(plan, input.width, input.height, x, y);
}

/** GH-3394: small loose stones (the `rock` models at under 0.6) among the boulders of a field that lies on a wadi's bars. Only on a
 *  boulder tile, which stops a vehicle already: on open ground a stone that stands up could read as something to hide behind. */
function emitBarRocks(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const { input, surface } = c;
  if (input.boulder?.[y * input.width + x] !== 1) return;
  const plan = lowPlanOf(input);
  for (let k = 0; k < 3; k++) {
    const px = x + 0.1 + 0.8 * tileHash(x * 7 + k + 36011, y * 5 + k + 36107);
    const pz = y + 0.1 + 0.8 * tileHash(x * 5 + k + 36209, y * 7 + k + 36313);
    if (barShareAt(plan, input.width, input.height, px, pz) < 0.5) continue;
    out.push({
      family: 'rock',
      variant: Math.floor(tileHash(x * 19 + k + 36407, y * 23 + k + 36503) * VARIANTS_PER_FAMILY),
      x: px,
      z: pz,
      y: surfaceWorldY(surface, px, pz),
      yawTurns: tileHash(x * 29 + k + 36607, y * 31 + k + 36709),
      scale: 0.3 + 0.28 * tileHash(x * 37 + k + 36809, y * 41 + k + 36901),
    });
  }
}

function emitOpenScatter(c: DecorContext, s: OpenScatter, x: number, y: number, out: DecorPlacement[]): void {
  const { input, grove, surface, graph } = c;
  const { width, blocked, cover, decor, boulder } = input;
  const t = y * width + x;
  if (blocked[t] !== 0) return;
  const isBoulder = boulder ? boulder[t] !== 0 : false;
  if (familyFor(decor ? decor[t] : 0, cover[t], isBoulder, grove) !== 'open') return;
  if (nearStructureOrRoad(input, x, y)) return;
  const band = openTreeBand(input, s, x, y);
  const { foot, treeP, roll } = band;
  // GH-3187 (clumps): the plain's trees and loose stones stand in groups, on streams no other pass reads.
  // GH-3325 (the coastal plain): today's tree stays where it stands (the ruling on GH-3248, 28 Dec 2026), so no tree is grouped,
  // dropped or turned into scrub there; the scrub and the stones still gather.
  const treesStay = input.landFields === true;
  // GH-3389: the strip of tilled earth round a worked grove grows no bush (trees and stones are not touched).
  const tilled = tilledFloor(input, x, y);
  if (c.edgeDist !== null && !treesStay && treeGroupAnchor(c, x, y)) emitTreeGroup(c, s, x, y, out);
  // GH-3394: no loose stone group on a wadi or a salt flat, where a heap on open ground would read as something to hide behind.
  if (c.edgeDist !== null && input.lowGround === undefined && stoneGroupAnchor(c, x, y)) emitStoneGroup(c, x, y, out);
  const boulderP = foot ? s.boulderFoothill : s.boulderPlain;
  const chipP = foot ? s.chipFoothill : s.chipPlain;
  const scaleRoll = tileHash(x + 303, y + 7001);
  const px = x + 0.5 + (tileHash(x + 8101, y + 2207) - 0.5) * 0.7;
  const pz = y + 0.5 + (tileHash(x + 2207, y + 8101) - 0.5) * 0.7;
  let family: DecorFamily;
  let scale: number;
  if (band.tree) {
    // GH-3389: an olive basin's lone olive stands where today's tree does, at the foot of relief or on the plain (`loneTree`).
    const lone = c.edgeDist !== null && !treesStay && !tilled && loneTree(c, x, y);
    // GH-3187 (clumps): at the foot of relief the roll is a clump of low evergreen bush and no tree.
    if (c.edgeDist !== null && !treesStay && foot && !lone) {
      if (tilled) return;
      const n = MAQUIS_MIN + Math.floor(tileHash(x + 21001, y + 21101) * (MAQUIS_MAX - MAQUIS_MIN + 1));
      for (let k = 0; k < n; k++) {
        const a = tileHash(x * 7 + k + 21211, y * 5 + k + 21313) * TAU;
        const r = k === 0 ? 0 : MAQUIS_R_MIN + tileHash(x * 5 + k + 21401, y * 3 + k + 21503) * (MAQUIS_R_MAX - MAQUIS_R_MIN);
        const cx = px + Math.cos(a) * r;
        const cz = pz + Math.sin(a) * r;
        if (k > 0 && !isOpenScatterAt(input, graph, cx, cz)) continue;
        out.push({
          family: remapped(c, 'bush'),
          variant: k === 0 ? MAQUIS_WIDE_VARIANT : MAQUIS_ROUND_VARIANT,
          x: cx,
          z: cz,
          y: surfaceWorldY(surface, cx, cz),
          yawTurns: fanYaw(tileHash(x * 29 + k + 21601, y * 31 + k + 21701)),
          ...bushOfScale(
            k === 0
              ? MAQUIS_MAIN_SCALE_MIN + tileHash(x * 37 + k + 21803, y * 41 + k + 21911) * (MAQUIS_MAIN_SCALE_MAX - MAQUIS_MAIN_SCALE_MIN)
              : MAQUIS_SCALE_MIN + tileHash(x * 37 + k + 21803, y * 41 + k + 21911) * (MAQUIS_SCALE_MAX - MAQUIS_SCALE_MIN)
          ),
        });
      }
      return;
    }
    // GH-3187 (clumps): no single tree on the plain; the groups above are its trees.
    if (c.edgeDist !== null && !treesStay && !lone) return;
    family = s.tree;
    scale = 0.85 + scaleRoll * 0.3;
  } else if (roll < treeP + boulderP) {
    // GH-3187 (clumps): a group of low rounded stones, never the tall pointed model, and at the foot of relief only; the
    // plain's stones are its stone groups.
    if (c.edgeDist !== null) {
      if (!foot || !footStones(input, x, y)) return;
      const n = OUTCROP_MIN + Math.floor(tileHash(x + 22003, y + 22109) * (OUTCROP_MAX - OUTCROP_MIN + 1));
      for (let k = 0; k < n; k++) {
        const a = tileHash(x * 7 + k + 22201, y * 5 + k + 22303) * TAU;
        const r = k === 0 ? 0 : OUTCROP_R_MIN + tileHash(x * 5 + k + 22409, y * 3 + k + 22501) * (OUTCROP_R_MAX - OUTCROP_R_MIN);
        const cx = px + Math.cos(a) * r;
        const cz = pz + Math.sin(a) * r;
        if (k > 0 && !isOpenScatterAt(input, graph, cx, cz)) continue;
        const blunt = k > 0 && tileHash(x * 19 + k + 22601, y * 23 + k + 22703) < 0.5;
        const size = tileHash(x * 37 + k + 22807, y * 41 + k + 22901);
        out.push({
          family: 'boulder',
          variant: blunt ? OUTCROP_BLUNT_VARIANT : OUTCROP_LOW_VARIANT,
          x: cx,
          z: cz,
          y: surfaceWorldY(surface, cx, cz),
          yawTurns: tileHash(x * 29 + k + 23003, y * 31 + k + 23101),
          scale:
            k === 0
              ? OUTCROP_MAIN_SCALE_MIN + size * (OUTCROP_MAIN_SCALE_MAX - OUTCROP_MAIN_SCALE_MIN)
              : blunt
                ? OUTCROP_BLUNT_SCALE_MIN + size * (OUTCROP_BLUNT_SCALE_MAX - OUTCROP_BLUNT_SCALE_MIN)
                : OUTCROP_LOW_SCALE_MIN + size * (OUTCROP_LOW_SCALE_MAX - OUTCROP_LOW_SCALE_MIN),
        });
      }
      return;
    }
    // An outcrop: the `b` field's own 2.1-2.5 m boulders at half to full size.
    family = 'boulder';
    scale = 0.45 + scaleRoll * 0.6;
  } else if (roll < treeP + boulderP + s.bush) {
    if (input.lowGround !== undefined && !lowShrubAt(input, x, y)) return;
    // GH-3187 (clumps): the bush band keeps its width, so no other family's tile moves; a second roll on its own stream
    // keeps the bush near an edge and drops it on the open field, and a kept one is a group of low cushions.
    if (c.edgeDist !== null) {
      if (tilled) return;
      const g = clumpGain(c.edgeDist[t] as number);
      if (tileHash(x + 16631, y + 16741) >= g / CLUMP_NEAR_GAIN) return;
      const n = g < CLUMP_NEAR_GAIN ? 2 : CUSHION_MIN + Math.floor(tileHash(x + 16843, y + 16927) * (CUSHION_MAX - CUSHION_MIN + 1));
      for (let k = 0; k < n; k++) {
        const a = tileHash(x * 7 + k + 17011, y * 5 + k + 17107) * TAU;
        const r = CUSHION_R_MIN + tileHash(x * 5 + k + 17203, y * 3 + k + 17317) * (CUSHION_R_MAX - CUSHION_R_MIN);
        const cx = px + Math.cos(a) * r;
        const cz = pz + Math.sin(a) * r;
        if (!isOpenScatterAt(input, graph, cx, cz)) continue;
        out.push({
          family: remapped(c, 'bush'),
          variant: Math.floor(tileHash(x * 19 + k + 17401, y * 23 + k + 17509) * VARIANTS_PER_FAMILY),
          x: cx,
          z: cz,
          y: surfaceWorldY(surface, cx, cz),
          yawTurns: fanYaw(tileHash(x * 29 + k + 17609, y * 31 + k + 17707)),
          ...bushOfScale(CUSHION_SCALE_MIN + tileHash(x * 37 + k + 17807, y * 41 + k + 17903) * (CUSHION_SCALE_MAX - CUSHION_SCALE_MIN)),
        });
      }
      return;
    }
    family = 'bush';
    scale = 0.9 + scaleRoll * 0.5;
  } else if (roll < treeP + boulderP + s.bush + chipP) {
    // GH-3187 (clumps): no single stone on the plain (small stones spread evenly read as noise); its stones are the stone
    // groups above.
    if (c.edgeDist !== null && (!foot || !footStones(input, x, y))) return;
    family = 'rock';
    scale = 0.6 + scaleRoll * 0.7;
    // Cluster members are re-checked against the same rule the grass and
    // sand members are -- a radius of up to 0.9 tile can carry one off its
    // tile.
    if (foot && tileHash(x + 1777, y + 919) < s.chipCluster) {
      const n = 2 + Math.floor(tileHash(x + 8887, y + 227) * 3);
      for (let k = 0; k < n; k++) {
        const a = tileHash(x * 7 + k + 5003, y * 5 + k + 2707) * TAU;
        const r = 0.35 + tileHash(x * 5 + k + 1301, y * 3 + k + 4409) * 0.55;
        const cx = px + Math.cos(a) * r;
        const cz = pz + Math.sin(a) * r;
        if (!isOpenScatterAt(input, graph, cx, cz)) continue;
        out.push({
          family: 'rock',
          variant: Math.floor(tileHash(x * 19 + k + 8101, y * 23 + k + 5407) * VARIANTS_PER_FAMILY),
          x: cx,
          z: cz,
          y: surfaceWorldY(surface, cx, cz),
          yawTurns: tileHash(x * 29 + k + 9203, y * 31 + k + 6301),
          scale: 0.5 + tileHash(x * 37 + k + 4801, y * 41 + k + 2003) * 0.6,
        });
      }
    }
  } else {
    return;
  }
  out.push({
    family: remapped(c, family),
    variant: Math.floor(tileHash(x + 9901, y + 1301) * VARIANTS_PER_FAMILY),
    x: px,
    z: pz,
    y: surfaceWorldY(surface, px, pz),
    yawTurns: tileHash(x + 7001, y + 303),
    ...(family === 'bush' && c.edgeDist !== null ? bushOfScale(scale) : { scale }),
  });
}

/** Whether a cliff lies within two tiles of `(x, y)` (`nearRelief`'s reach): a `^` ridge tile that is not a crown summit
 *  (`TerrainInput.crown`, the small rock top drawn as a dome). */
function nearCliff(input: TerrainInput, x: number, y: number): boolean {
  const { width, height, decor, crown } = input;
  if (!decor) return false;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const nt = ny * width + nx;
      if (decor[nt] === DECOR_RIDGE && !(crown && crown[nt] !== 0)) return true;
    }
  }
  return false;
}

/**
 * GH-3187 (clumps): whether the foot tile `(x, y)` keeps the stones it rolls. Along a cliff's foot they lie in patches
 * (`footStonePatch`), so no dotted row runs down the foot line. The foot of a small rock summit, of a knoll and of a bench
 * keeps every stone: each is a few tiles round, and under the patch rule it was left bare.
 */
export function footStones(input: TerrainInput, x: number, y: number): boolean {
  return !nearCliff(input, x, y) || footStonePatch(x, y);
}

/**
 * GH-3187 (clumps): whether tile `(x, y)` is ground a tree group or a stone group may be anchored on, read ONLY from what
 * a mission never changes: the map's own symbols, its boulder tiles, its elevation (through `edgeDist` and `nearRelief`)
 * and its protected tiles. Plain ground with no symbol of its own, off the foot of relief, `TREE_GROUP_EDGE_TILES` from the
 * nearest edge feature, and not a tile the map keeps clear of trees (`TerrainInput.treeClear`).
 *
 * Static on purpose. A cell's anchor is its FIRST candidate that passes: were this to read `blocked` or `cover`, a
 * building falling on one candidate would move the group to another, and a collapse would have to re-place decor as far
 * off as two candidates of a cell can lie. Read this way a group is drawn or not drawn where it is, and never moves, so the
 * splice margin (`decorSpliceRadiusFor`) does not depend on the size of a cell or the number of tries.
 */
function groupGroundStatic(c: DecorContext, x: number, y: number, trees = true): boolean {
  const { input, edgeDist } = c;
  const { width, height, decor, boulder, treeClear } = input;
  if (edgeDist === null || x < 0 || y < 0 || x >= width || y >= height) return false;
  const t = y * width + x;
  if ((edgeDist[t] as number) < TREE_GROUP_EDGE_TILES) return false;
  if ((decor ? decor[t] : 0) !== 0 || (boulder ? boulder[t] !== 0 : false)) return false;
  if (trees && treeClear && treeClear[t] !== 0) return false;
  return !nearRelief(input, x, y);
}

/** GH-3187 (clumps): whether tile `(x, y)` may hold a tree or a stone of a group NOW: static group ground that is open, not
 *  a cover tile, and clear of every building and road. The live half; it decides only whether the object is drawn. */
function groupGroundLive(c: DecorContext, x: number, y: number): boolean {
  if (!groupGroundStatic(c, x, y)) return false;
  const { input, grove } = c;
  const t = y * input.width + x;
  if (input.blocked[t] !== 0) return false;
  if (familyFor(input.decor ? input.decor[t] : 0, input.cover[t], false, grove) !== 'open') return false;
  return !nearStructureOrRoad(input, x, y);
}

/** Whether tile `(x, y)` is where its cell's tree group stands: the cell rolled one, and this is its first candidate on
 *  static group ground. `emitOpenScatter` calls it past its own live checks, so a group whose anchor a building stands
 *  beside is not drawn; it is never moved. */
export function treeGroupAnchor(c: DecorContext, x: number, y: number): boolean {
  const a = treeGroupAnchorOf(c, Math.floor(x / TREE_GROUP_CELL), Math.floor(y / TREE_GROUP_CELL));
  return a !== null && a[0] === x && a[1] === y;
}

/** The tile cell `(cx, cy)`'s tree group is anchored on, or null for a cell with none. */
function treeGroupAnchorOf(c: DecorContext, cx: number, cy: number): readonly [number, number] | null {
  if (tileHash(cx + 26003, cy + 26111) >= TREE_GROUP_P) return null;
  for (let k = 0; k < TREE_GROUP_TRIES + TREE_GROUP_WIDE_TRIES; k++) {
    const [tx, ty] = treeGroupCandidate(cx, cy, k);
    if (groupGroundStatic(c, tx, ty)) return [tx, ty];
  }
  return null;
}

/**
 * GH-3389: whether a tile of an olive basin that rolls today's tree keeps it as a lone olive (`LONE_TREE_P`,
 * `LONE_TREE_APART` in `clumps.ts`). Read from the map's own grids and the group anchors, which no collapse moves.
 */
export function loneTree(c: DecorContext, x: number, y: number): boolean {
  const { input } = c;
  if (input.landTilled !== true) return false;
  const t = y * input.width + x;
  if (input.treeClear !== undefined && input.treeClear !== null && (input.treeClear[t] as number) !== 0) return false;
  if (tileHash(x + 36607, y + 36709) >= LONE_TREE_P) return false;
  const cx = Math.floor(x / TREE_GROUP_CELL);
  const cy = Math.floor(y / TREE_GROUP_CELL);
  const reach = Math.ceil(LONE_TREE_APART / TREE_GROUP_CELL);
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const a = treeGroupAnchorOf(c, cx + dx, cy + dy);
      if (a !== null && Math.hypot(a[0] - x, a[1] - y) < LONE_TREE_APART) return false;
    }
  }
  return true;
}

/** How many trees the group anchored on `(x, y)` rolls. */
function treeGroupCount(x: number, y: number): number {
  return TREE_GROUP_MIN + Math.floor(tileHash(x + 26603, y + 26701) * (TREE_GROUP_MAX - TREE_GROUP_MIN + 1));
}

/** Where tree `k` of the group anchored on `(x, y)` is rolled to stand. The others stand about a third of a turn apart
 *  round the first, so three never make a row. */
function treeGroupSpot(x: number, y: number, k: number): readonly [number, number] {
  const turn = tileHash(x + 26801, y + 26903);
  const a = (turn + k / 3 + (tileHash(x * 7 + k + 27011, y * 5 + k + 27103) - 0.5) * TREE_GROUP_TURN_JITTER) * TAU;
  const r = k === 0 ? 0 : TREE_GROUP_R_MIN + tileHash(x * 5 + k + 27211, y * 3 + k + 27329) * (TREE_GROUP_R_MAX - TREE_GROUP_R_MIN);
  return [x + 0.5 + (tileHash(x + 8101, y + 2207) - 0.5) * 0.7 + Math.cos(a) * r, y + 0.5 + (tileHash(x + 2207, y + 8101) - 0.5) * 0.7 + Math.sin(a) * r];
}

/** How many grove tiles the map has. */
function groveTiles(input: TerrainInput): number {
  const { decor } = input;
  if (!decor) return 0;
  let n = 0;
  for (let t = 0; t < decor.length; t++) if (decor[t] === DECOR_GROVE) n++;
  return n;
}

/** Whether tile `t` is in the open middle round a marker: the third bit of the map's keep-clear mask (the app's
 *  `TREE_CLEAR_MIDDLE`, 4). Only a planted orchard reads it. */
function inMiddle(input: TerrainInput, t: number): boolean {
  return input.treeClear !== undefined && input.treeClear !== null && ((input.treeClear[t] as number) & 4) !== 0;
}

/** Whether tile `(x, y)` lies on an orchard row: every diagonal of tiles but one in `ORCHARD_ROW_EVERY`. */
export function orchardRow(x: number, y: number): boolean {
  return (x + y) % ORCHARD_ROW_EVERY !== ORCHARD_ROW_GAP;
}

/** The old olive of a planted tile: near the tile's centre, so a row stays a row, at the orchard's own size. */
function emitOrchardTree(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const px = x + 0.5 + (tileHash(x + 38011, y + 38113) - 0.5) * ORCHARD_JITTER;
  const pz = y + 0.5 + (tileHash(x + 38201, y + 38303) - 0.5) * ORCHARD_JITTER;
  out.push({
    family: 'old_olive',
    variant: Math.floor(tileHash(x + 38431, y + 38501) * VARIANTS_PER_FAMILY),
    x: px,
    z: pz,
    y: surfaceWorldY(c.surface, px, pz),
    yawTurns: tileHash(x + 38603, y + 38707),
    scale: ORCHARD_SCALE_MIN + tileHash(x + 38803, y + 38917) * (ORCHARD_SCALE_MAX - ORCHARD_SCALE_MIN),
  });
}

/** Whether tile `t` is a camp's ground: the second bit of the map's keep-clear mask (the app's `TREE_CLEAR_CAMP`, 2). */
function onCamp(input: TerrainInput, t: number): boolean {
  return input.treeClear !== undefined && input.treeClear !== null && ((input.treeClear[t] as number) & 2) !== 0;
}

/** Where grove tile `(x, y)` rolls its tree (`emitTerrainDecor`'s own gate and jitter), or null for a tile that rolls none
 *  or lies on a camp's ground, where no tree is drawn. */
function groveTreeSpot(c: DecorContext, x: number, y: number): readonly [number, number] | null {
  const { input, grove } = c;
  const { width, height, blocked, cover, decor, boulder } = input;
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  const t = y * width + x;
  if (blocked[t] !== 0 || onCamp(input, t)) return null;
  if (familyFor(decor ? decor[t] : 0, cover[t], boulder ? boulder[t] !== 0 : false, grove) !== grove) return null;
  if (tileHash(x + 449, y + 823) >= DENSITY[grove]) return null;
  return [x + 0.5 + (tileHash(x + 101, y + 7) - 0.5) * 0.6, y + 0.5 + (tileHash(x + 13, y + 401) - 0.5) * 0.6];
}

/**
 * GH-3187 (clumps): whether grove tile `(x, y)`'s tree is drawn: it rolls one, and no grove tree that goes before it and
 * is itself drawn stands under `TREE_APART_TILES` from it. "Before" is a roll of the tile's own, so which trees of a grove
 * stay has no grain. Read from the map's symbols alone: no collapse changes it.
 */
function groveTreeKept(c: DecorContext, x: number, y: number): boolean {
  const t = y * c.input.width + x;
  const known = c.groveKept.get(t);
  if (known !== undefined) return known;
  const spot = groveTreeSpot(c, x, y);
  let kept = spot !== null;
  if (spot !== null) {
    const rank = tileHash(x + 33013, y + 33113);
    for (let ny = y - 3; ny <= y + 3 && kept; ny++) {
      for (let nx = x - 3; nx <= x + 3 && kept; nx++) {
        if (nx === x && ny === y) continue;
        const o = groveTreeSpot(c, nx, ny);
        if (o === null || Math.hypot(o[0] - spot[0], o[1] - spot[1]) >= TREE_APART_TILES) continue;
        const before = tileHash(nx + 33013, ny + 33113);
        if ((before < rank || (before === rank && ny * c.input.width + nx < t)) && groveTreeKept(c, nx, ny)) kept = false;
      }
    }
  }
  c.groveKept.set(t, kept);
  return kept;
}

/** The low shrub of a grove tile whose tree is left out: the foot of relief's evergreen bush, a wide one and a round one
 *  beside it, where the tree was rolled. Under a metre, so it hides no unit. */
function emitGroveShrub(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const { surface } = c;
  const px = x + 0.5 + (tileHash(x + 101, y + 7) - 0.5) * 0.6;
  const pz = y + 0.5 + (tileHash(x + 13, y + 401) - 0.5) * 0.6;
  for (let k = 0; k < 2; k++) {
    const a = tileHash(x * 7 + k + 33211, y * 5 + k + 33311) * TAU;
    // Close in: the pair stays on its own tile's ground.
    const r = k === 0 ? 0 : GROVE_SHRUB_R_MIN + tileHash(x * 5 + k + 33413, y * 3 + k + 33503) * (GROVE_SHRUB_R_MAX - GROVE_SHRUB_R_MIN);
    const cx = px + Math.cos(a) * r;
    const cz = pz + Math.sin(a) * r;
    const size = tileHash(x * 37 + k + 33613, y * 41 + k + 33703);
    out.push({
      family: remapped(c, 'bush'),
      variant: k === 0 ? MAQUIS_WIDE_VARIANT : MAQUIS_ROUND_VARIANT,
      x: cx,
      z: cz,
      y: surfaceWorldY(surface, cx, cz),
      yawTurns: fanYaw(tileHash(x * 29 + k + 33809, y * 31 + k + 33911)),
      ...bushOfScale(k === 0 ? MAQUIS_MAIN_SCALE_MIN + size * (MAQUIS_MAIN_SCALE_MAX - MAQUIS_MAIN_SCALE_MIN) : MAQUIS_SCALE_MIN + size * (MAQUIS_SCALE_MAX - MAQUIS_SCALE_MIN)),
    });
  }
}

/** Whether tile `(x, y)` is where its cell's stone group lies: as `treeGroupAnchor`, on the stone groups' own cells and
 *  streams. Stones may lie on a tile kept clear of trees: the tallest is under a metre. */
export function stoneGroupAnchor(c: DecorContext, x: number, y: number): boolean {
  const cx = Math.floor(x / STONE_GROUP_CELL);
  const cy = Math.floor(y / STONE_GROUP_CELL);
  if (tileHash(cx + 28411, cy + 28513) >= STONE_GROUP_P) return false;
  for (let k = 0; k < STONE_GROUP_TRIES; k++) {
    const [tx, ty] = stoneGroupCandidate(cx, cy, k);
    if (groupGroundStatic(c, tx, ty, false)) return tx === x && ty === y;
  }
  return false;
}

function emitStoneGroup(c: DecorContext, x: number, y: number, out: DecorPlacement[]): void {
  const { input, surface, graph } = c;
  const n = 1 + STONE_GROUP_MIN + Math.floor(tileHash(x + 28603, y + 28711) * (STONE_GROUP_MAX - STONE_GROUP_MIN + 1));
  const mx = x + 0.5 + (tileHash(x + 28807, y + 28901) - 0.5) * 0.6;
  const mz = y + 0.5 + (tileHash(x + 29009, y + 29101) - 0.5) * 0.6;
  for (let k = 0; k < n; k++) {
    const a = tileHash(x * 7 + k + 29207, y * 5 + k + 29303) * TAU;
    // Most of the small stones lie close in: the group is a heap with a few strays, not a ring.
    const far = tileHash(x * 5 + k + 29401, y * 3 + k + 29501);
    const r = k === 0 ? 0 : STONE_GROUP_R_MIN + far * far * (STONE_GROUP_R_MAX - STONE_GROUP_R_MIN);
    const px = mx + Math.cos(a) * r;
    const pz = mz + Math.sin(a) * r;
    if (k > 0 && !isOpenScatterAt(input, graph, px, pz)) continue;
    const size = tileHash(x * 37 + k + 29611, y * 41 + k + 29717);
    out.push({
      family: k === 0 ? 'boulder' : 'rock',
      variant: k === 0 ? OUTCROP_LOW_VARIANT : Math.floor(tileHash(x * 19 + k + 29803, y * 23 + k + 29917) * VARIANTS_PER_FAMILY),
      x: px,
      z: pz,
      y: surfaceWorldY(surface, px, pz),
      yawTurns: tileHash(x * 29 + k + 30011, y * 31 + k + 30103),
      // The further out, the smaller.
      scale: k === 0 ? OUTCROP_MAIN_SCALE_MIN + size * (OUTCROP_MAIN_SCALE_MAX - OUTCROP_MAIN_SCALE_MIN) : STONE_GROUP_SCALE_MIN + size * (1 - 0.6 * far) * (STONE_GROUP_SCALE_MAX - STONE_GROUP_SCALE_MIN),
    });
  }
}

function emitTreeGroup(c: DecorContext, s: OpenScatter, x: number, y: number, out: DecorPlacement[]): void {
  const { input, surface, graph } = c;
  const n = treeGroupCount(x, y);
  for (let k = 0; k < n; k++) {
    const [px, pz] = treeGroupSpot(x, y, k);
    if (k > 0 && (!groupGroundLive(c, Math.floor(px), Math.floor(pz)) || !isOpenScatterAt(input, graph, px, pz))) continue;
    out.push({
      family: remapped(c, s.tree),
      variant: Math.floor(tileHash(x * 19 + k + 27407, y * 23 + k + 27509) * VARIANTS_PER_FAMILY),
      x: px,
      z: pz,
      y: surfaceWorldY(surface, px, pz),
      yawTurns: fanYaw(tileHash(x * 29 + k + 27611, y * 31 + k + 27701)),
      // The size a single tree of this species has always had on open ground.
      scale: 0.85 + tileHash(x * 37 + k + 27803, y * 41 + k + 27901) * 0.3,
    });
  }
}

/**
 * Pass 2's tree-band test for one tile, pure: the foothill flag, the tree
 * probability it selects, the tile's one roll (stream 4441/6673), and whether
 * the roll falls in the tree band. Pass 2 reads it to place a tree and the
 * waterside pass (pass 3) reads it to keep off that tile, so the two can never
 * disagree about which tiles hold a tree -- one trunk on a tile, never two.
 */
function openTreeBand(
  input: TerrainInput,
  s: OpenScatter,
  x: number,
  y: number
): { readonly foot: boolean; readonly treeP: number; readonly roll: number; readonly tree: boolean } {
  const foot = nearRelief(input, x, y);
  const treeP = foot ? s.treeFoothill : s.treePlain;
  const roll = tileHash(x + 4441, y + 6673);
  return { foot, treeP, roll, tree: roll < treeP };
}

/** Whether pass 2 places a tree on tile `(x, y)` of `c`'s input: it runs, the
 *  tile is plain open ground clear of every building and road, and the roll
 *  lands in the tree band. */
function openScatterRollsTree(c: DecorContext, x: number, y: number): boolean {
  const s = c.extra;
  if (!s) return false;
  const { input, grove } = c;
  const t = y * input.width + x;
  if (input.blocked[t] !== 0) return false;
  const isBoulder = input.boulder ? input.boulder[t] !== 0 : false;
  if (familyFor(input.decor ? input.decor[t] : 0, input.cover[t], isBoulder, grove) !== 'open') return false;
  if (nearStructureOrRoad(input, x, y)) return false;
  return openTreeBand(input, s, x, y).tree;
}

/**
 * Pass 3, one tile (GH-871 R-8): a tree on plain open ground within
 * `water.reach` tiles (Chebyshev) of a `~` tile, rolled at `water.p` on its
 * own streams, none of which another pass reads. Plain means what pass 1
 * means by it -- `familyFor` gives `open` -- and the jittered spot clears the
 * road and every blocked, cover, decor or boulder tile (`isOpenScatterAt`).
 * A tile where pass 2 rolled a tree is skipped (`openScatterRollsTree`).
 * The scale is the open tree's 0.85-1.15.
 *
 * It reads `decor` within `reach` and `blocked` at the tile and its eight
 * neighbours, so a collapse's splice margin (`DECOR_SPLICE_RADIUS_TILES`)
 * covers it; a changed `decor` array is a full rebuild.
 */
function emitWaterside(
  c: DecorContext,
  water: NonNullable<TerrainInput['waterside']>,
  x: number,
  y: number,
  out: DecorPlacement[]
): void {
  const { input, grove, surface, graph } = c;
  const { width, height, blocked, cover, decor, boulder } = input;
  if (!decor) return;
  const t = y * width + x;
  if (blocked[t] !== 0) return;
  const isBoulder = boulder ? boulder[t] !== 0 : false;
  if (familyFor(decor[t], cover[t], isBoulder, grove) !== 'open') return;
  if (tileHash(x + WATERSIDE_ROLL_STREAM[0], y + WATERSIDE_ROLL_STREAM[1]) >= water.p) return;
  let wet = false;
  for (let dy = -water.reach; dy <= water.reach && !wet; dy++) {
    for (let dx = -water.reach; dx <= water.reach; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (decor[ny * width + nx] === DECOR_MARSH) {
        wet = true;
        break;
      }
    }
  }
  if (!wet) return;
  if (openScatterRollsTree(c, x, y)) return;
  const [jx, jz] = WATERSIDE_JITTER_STREAM;
  const px = x + 0.5 + (tileHash(x + jx, y + jz) - 0.5) * 0.7;
  const pz = y + 0.5 + (tileHash(x + jz, y + jx) - 0.5) * 0.7;
  if (!isOpenScatterAt(input, graph, px, pz)) return;
  out.push({
    family: water.tree,
    variant: Math.floor(tileHash(x + WATERSIDE_VARIANT_STREAM[0], y + WATERSIDE_VARIANT_STREAM[1]) * VARIANTS_PER_FAMILY),
    x: px,
    z: pz,
    y: surfaceWorldY(surface, px, pz),
    yawTurns: tileHash(x + WATERSIDE_YAW_STREAM[0], y + WATERSIDE_YAW_STREAM[1]),
    scale: 0.85 + tileHash(x + WATERSIDE_SCALE_STREAM[0], y + WATERSIDE_SCALE_STREAM[1]) * 0.3,
  });
}

/** Within two tiles of a ridge, a knoll or higher ground: the highland
 *  pass's "foothill". Reads `decor` and `elevation` alone, which a collapse
 *  never changes. */
function nearRelief(input: TerrainInput, x: number, y: number): boolean {
  const { width, height, decor, elevation } = input;
  const h0 = elevation ? elevation[y * width + x] : 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const nt = ny * width + nx;
      const nd = decor ? decor[nt] : 0;
      if (nd === DECOR_RIDGE || nd === DECOR_KNOLL) return true;
      if (elevation && elevation[nt] > h0) return true;
    }
  }
  return false;
}

/**
 * GH-3389: whether open tile `(x, y)` is on a worked orchard's tilled floor (`TerrainInput.landTilled`): a grove tile among
 * its eight neighbours. The land field's earth reaches 0.9 of a tile past a grove (`LAND_ORCHARD_REACH`), so this is the
 * ground the player sees tilled. Reads the map's own symbols alone.
 */
function tilledFloor(input: TerrainInput, x: number, y: number): boolean {
  if (input.landTilled !== true || input.decor === null) return false;
  const { width, height, decor } = input;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (decor[ny * width + nx] === DECOR_GROVE) return true;
    }
  }
  return false;
}

/** A building (any blocked tile but a ridge) or a road among the eight
 *  neighbours or the tile itself. */
function nearStructureOrRoad(input: TerrainInput, x: number, y: number): boolean {
  const { width, height, blocked, decor } = input;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const nt = ny * width + nx;
      const nd = decor ? decor[nt] : 0;
      if (blocked[nt] !== 0 && nd !== DECOR_RIDGE) return true;
      if (nd === DECOR_ROAD) return true;
    }
  }
  return false;
}

/** `cachedRoadGraph` when the map has a road tile at all, the empty graph
 *  otherwise. */
function cachedRoadGraphOrEmpty(input: TerrainInput): RoadGraph {
  const { decor, width, height } = input;
  if (decor && decor.includes(DECOR_ROAD)) return cachedRoadGraph(input);
  return emptyRoadGraph(width, height);
}
