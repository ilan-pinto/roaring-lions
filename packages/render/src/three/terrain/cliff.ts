/**
 * MOCK (GH-3187, the lead: "Yes, mock it first"): a `^` cliff drawn as jointed, bedded limestone and not as a slab.
 *
 * Today a ridge tile is one flat quad and a vertical wall (`ground.ts`), so a `^` area reads as a concrete block. With
 * `TerrainInput.cliffs` set (the sandbox switch `&cliffs`, nothing else sets it), every ridge terrace tile that stands at least one
 * level above one of its eight neighbours is re-cut into BLOCKS.
 *
 * THE SHAPE, and where each part comes from (the reference photographs are listed in the issue's notes, links only):
 *  - Joints. Limestone breaks along joints that run at any angle, into blocks of very different sizes. The blocks here are the
 *    Voronoi cells of seeds scattered over the cliff tiles (`cliffSeeds`): none to three seeds in each quarter of a tile side, so a
 *    few blocks are 1 to 2 m across and many are small, and no joint follows a tile axis. Cells cross the line between two cliff
 *    tiles of one level, so the tile grid does not show in the joints.
 *  - Beds. Neighbouring blocks share bedding planes: a block's level is one of a few ledges above the foot face, chosen by how
 *    far it stands from the drop. That is what keeps the blocks from reading as columns.
 *  - Bays. The foot face stands on the blocked tile's own line only at salients. Between them it steps INWARD, by up to
 *    `CLIFF_BAY_MAX` of a tile, and the bay's floor is the open ground's own height. It never steps outward.
 *  - Wear. Every block top is tilted a few degrees; an edge above a drop is cut by a bevel wide enough to catch the sun, and the
 *    face under it leans back. A top block near the edge may sit 5 to 15 cm low, so the flat top breaks up towards its edge.
 *  - Earth. Red earth is only what shows in the joints between two blocks of one bed, and at the back of a ledge.
 *
 * WHAT THE PLAYER SEES STILL EQUALS WHAT THE SIM DOES. Each rule is held by `land-mock.test.ts`:
 *  - nothing is drawn outside the blocked tile, and nothing rises above the tile's own level (no spire, GH-2026);
 *  - ground-level floor is drawn only within `CLIFF_BAY_REACH` of a drop line; deeper in, the rock stands at least the foot
 *    face above the ground beside it, so a blocked tile never ramps down to open ground;
 *  - an open tile's own geometry does not change by a byte.
 *
 * LIGHT. Unlike today's walls, which carry the UP normal and an authored darker colour, every face here carries its own normal
 * and the plain rock tone: the scene's sun and sky shade it, so a bevel facing the sun is bright and an east face is in shade
 * at every time of day.
 *
 * Presentation only: this file reads the draw inputs and writes vertices. The sim's mask, elevation and sight are untouched, and
 * with the switch absent `groundTileEmitter` never calls in here, so every shipped frame is the same bytes.
 */
import { tileHash } from '../../tile-hash';
import { fbm2 } from './noise';
import { DECOR_RIDGE, DECOR_ROAD, WORLD_PER_LEVEL } from './shared';
import { isTerrace, smoothLevel, type TerrainSurface } from './surface';
import type { TerrainInput } from './types';
import type { TileSink } from './tiled-mesh';

/** Seed cells along one side of a cliff tile (1 m at 3 m a tile). */
export const CLIFF_SUB = 3;
/** A seed cell holds no seed below the first roll, one below the second, two below the third, else a CLUSTER of
 *  `CLIFF_SEED_CLUSTER` seeds within `CLIFF_SEED_CLUSTER_SPAN` of the cell. Empty cells make the few big blocks and clusters the
 *  many small ones: an even scatter makes blocks of one size, which reads as paving. */
export const CLIFF_SEED_NONE = 0.45;
export const CLIFF_SEED_ONE = 0.7;
export const CLIFF_SEED_TWO = 0.82;
export const CLIFF_SEED_CLUSTER = 4;
export const CLIFF_SEED_CLUSTER_SPAN = 0.5;
/** Beyond this many tiles from every drop a seed cell is thinned: it keeps one seed with this chance, else none. */
export const CLIFF_FAR_TILES = 0.7;
/** Within this many tiles of a drop a lattice cell seeds one block at most: the face is cut from wide beds, 1.5 m or so along
 *  the foot, and the small blocks lie behind it on the top. A cluster at the face stood as a row of upright prisms. */
export const CLIFF_FACE_BAND = 0.4;
export const CLIFF_FAR_KEEP = 0.4;
/** Two seeds of one tile are never closer than this (tiles), so no block is a sliver. */
export const CLIFF_SEED_GAP = 0.05;

/** A bay: over a stretch of the edge the foot face steps inward by `CLIFF_BAY_MIN`..`CLIFF_BAY_MAX` tiles. */
export const CLIFF_BAY_MIN = 0.05;
export const CLIFF_BAY_MAX = 0.14;
/** No bay within this share of a side's length of a corner whose other side drops too (`cliffBayAt`). */
export const CLIFF_BAY_CORNER = 0.4;
/** The share of stretches with no bay (a salient: the face on the tile line), and stretches per tile along an edge. */
export const CLIFF_BAY_NONE = 0.45;
export const CLIFF_BAY_STRETCHES_PER_TILE = 2.4;
/** A block is bay floor when its seed stands within this share of the bay's depth. */
export const CLIFF_BAY_SEED_SHARE = 0.75;
/** No ground-level floor is drawn farther than this from a drop line (tiles). Held by a GUARD: behind every bay seed stands a
 *  rock seed, its mirror in the line this deep, so the bay's cell cannot pass that line whatever the other seeds are. */
export const CLIFF_BAY_REACH = 0.45;
/** The most of a neighbouring edge a cut along one edge of a block may take. Under a half, so two cuts never meet. */
export const CLIFF_CUT_SHARE = 0.45;
/** A face leans back by at most this share of its own height (19 degrees), so a low step is not a ramp. */
export const CLIFF_BATTER_SHARE = 0.35;
/** How far a bay floor stands above the open ground it continues, in levels (1.5 cm), so the two never fight for a pixel. */
export const CLIFF_BAY_LIFT_LEVELS = 0.02;
/** Seeds set along each side of a tile that drops to a foot, in runs (`CLIFF_RUN_*`): a salient's within
 *  `CLIFF_EDGE_MIN`..`CLIFF_EDGE_MAX` tiles of the line. A bay's seed stands at `CLIFF_BAY_SEED_MIN`..`MAX` of the bay's depth
 *  and a second one mirrors it across the bay's back, so the back face stands at the bay's depth, turned off the tile axis by
 *  `CLIFF_BAY_TURN_MIN`..`MAX` degrees. */
export const CLIFF_EDGE_MIN = 0.05;
export const CLIFF_EDGE_MAX = 0.24;
export const CLIFF_BAY_SEED_MIN = 0.35;
export const CLIFF_BAY_SEED_MAX = 0.55;
export const CLIFF_BAY_TURN_MIN = 10;
export const CLIFF_BAY_TURN_MAX = 35;
/** A stretch of the foot face may stand this much of the rest of the drop higher than the least face. */
export const CLIFF_FOOT_EXTRA = 0.35;
/** Within this many tiles of plain rock of its own level, a top block's dip and tilt fade out, so no step shows on that line. */
export const CLIFF_PIN_REACH = 0.3;
/** A bay's floor is talus: it rises this much a tile towards the rock (0.2 is 11 degrees, 18 cm at the deepest bay's back). */
export const CLIFF_TALUS_SLOPE = 0.2;

/** The ledges step back over this depth beyond the bay, in tiles, drawn per stretch of the edge. */
export const CLIFF_BAND_MIN = 0.2;
export const CLIFF_BAND_MAX = 0.45;
/** Stretches per tile along an edge that share one band depth. */
export const CLIFF_BLOCKS_PER_TILE = 2.3;
/** Stretches per tile along an edge that lean one way in their choice of ledge. */
export const CLIFF_STRETCHES_PER_TILE = 4.6;
/** The share of the drop the foot face takes, and its least height in levels (0.52 level is 0.4 m). */
export const CLIFF_FOOT_SHARE = 0.5;
export const CLIFF_FOOT_MIN_LEVELS = 0.52;
/** A neighbour is a foot when it lies at least this many levels below the tile. */
export const CLIFF_MIN_DROP_LEVELS = 1;
/** Where the ledges of a two-ledge and a three-ledge face stand, as shares of the height above the foot face: unequal beds. */
export const CLIFF_BEDS_2: readonly number[] = [0, 0.42];
export const CLIFF_BEDS_3: readonly number[] = [0, 0.27, 0.6];
/** How far a block's own roll may move it off its stretch's ledge, in ledges. Small, so a ledge runs on along the face. */
export const CLIFF_BLOCK_LEAN = 0.15;

/** The worn top: a top block within `CLIFF_WEAR_REACH` tiles of a drop may sit this many levels low (5 to 15 cm). */
export const CLIFF_WEAR_MIN_LEVELS = 0.065;
export const CLIFF_WEAR_MAX_LEVELS = 0.2;
export const CLIFF_WEAR_REACH = 0.8;
export const CLIFF_WEAR_SHARE = 0.6;
/** Beyond this many tiles from every drop a top block is PLAIN: the tile's own level, no tilt, no joint. */
export const CLIFF_JOINT_REACH = 0.55;
/** The steepest a block top tilts, as a slope (4 degrees). */
export const CLIFF_TILT_MAX = 0.07;

/** Half the width of a joint between two blocks of one bed: an open one (`CLIFF_JOINT_OPEN_SHARE` of them, 7 cm across) and a
 *  tight one (2 cm, a hairline). And the earth left at the back of a ledge, in tiles (9 cm). */
export const CLIFF_JOINT_HALF = 0.008;
export const CLIFF_JOINT_TIGHT = 0.003;
export const CLIFF_JOINT_OPEN_SHARE = 0.5;
/** An open joint only between two blocks this near a drop (tiles); further in every joint is a hairline, so the cracks thin out
 *  across the top and do not read as drawn lines. */
export const CLIFF_JOINT_OPEN_REACH = 0.3;
export const CLIFF_LEDGE_BACK = 0.03;
/** How far the earth in a joint lies under the block tops, in levels (3 cm). */
export const CLIFF_UNDER_LEVELS = 0.04;
/** The worn bevel above a drop: its width in tiles (15 cm) and the share of that it falls. A low step takes a narrower one. */
export const CLIFF_BEVEL = 0.05;
export const CLIFF_BEVEL_FALL = 0.8;
/** How far a face leans back at its top, in tiles: 6 cm, and 12 cm more for each world unit it stands, to 18 cm at most. A
 *  tall face takes it bed by bed: one bed stands near plumb, the next leans, so the sun shades them apart. */
export const CLIFF_BATTER_MIN = 0.02;
export const CLIFF_BATTER_PER_UNIT = 0.12;
export const CLIFF_BATTER = 0.06;
/** The bedding planes: the thicknesses of the beds, in levels, from level 0 up and round again (`cliffBedPlane`). */
export const CLIFF_COURSES: readonly number[] = [0.46, 0.3, 0.66, 0.22, 0.52, 0.36];
/** A neighbouring block this much lower, in world units (3.6 cm), makes the edge between them a drop. */
export const CLIFF_STEP_MIN = 0.012;
/** How far a face between two blocks runs below the lower block's top, in levels, so no gap opens under its bevel. */
export const CLIFF_WALL_SINK_LEVELS = 0.35;
/** How far a foot face runs below the open ground it meets, in levels (about 6 cm). */
export const CLIFF_FOOT_SINK_LEVELS = 0.08;

const EPS = 1e-6;

/** What a block's top is drawn as. */
/** How far the plateau's top tone is lifted from the theme's blocked tone toward its lit rock (`ground.ts`). */
export const CLIFF_TOP_LIFT = 0.4;
export const CLIFF_TOP = 0;
export const CLIFF_TREAD = 1;
export const CLIFF_TREAD_LIT = 2;
export const CLIFF_SCREE = 3;

/** One block: a seed and everything that follows from where it stands. Built in its own tile's frame, read by every tile it reaches. */
export interface CliffSeed {
  readonly x: number;
  readonly z: number;
  /** The tile that owns it, and that tile's level. */
  readonly tile: number;
  readonly top: number;
  /** A bay floor, and the foot neighbour (as a step from the owner tile) whose ground it continues. */
  readonly bay: boolean;
  readonly bayDx: number;
  readonly bayDy: number;
  /** A rock block: its level at the seed, the level it never goes below, and its top's slope (world units a tile). */
  readonly level: number;
  readonly floor: number;
  readonly tx: number;
  readonly tz: number;
  readonly tone: number;
  /** A ledge: below the top by a bed, with rock standing behind it. */
  readonly ledge: boolean;
  /** The tile's own level, no tilt and no joint: what meets the plain ridge tile behind without a seam. */
  readonly plain: boolean;
  /** Tiles from the seed to the nearest drop line. */
  readonly reach: number;
  readonly key: number;
  /** A rim block set one bed down (`CLIFF_NOTCH_*`). */
  readonly notch: boolean;
  /** The nearest drop, in levels (0 with none), and whether its stretch of the wall has collapsed (`cliffCollapsed`). */
  readonly drop: number;
  readonly collapsed: boolean;
}

/** One block's share of one tile: a convex polygon in the ground's own winding, and what lies across each edge. */
export interface CliffPart {
  readonly seed: CliffSeed;
  readonly xs: readonly number[];
  readonly zs: readonly number[];
  /** Edge `i` runs from vertex `i` to `i + 1`. At or above 0: the index in `near` of the block across. Below: a tile side. */
  readonly tags: readonly number[];
}
export const CLIFF_SIDE_W = -1;
export const CLIFF_SIDE_E = -2;
export const CLIFF_SIDE_N = -3;
export const CLIFF_SIDE_S = -4;

export interface CliffTile {
  readonly near: readonly CliffSeed[];
  readonly parts: readonly CliffPart[];
}

export interface CliffContext {
  readonly width: number;
  readonly height: number;
  /** 1 on every tile this module draws. */
  readonly mask: Uint8Array;
  readonly levels: Uint8Array;
  readonly surface: TerrainSurface;
  /** Each tile's seeds before the guards its neighbours' bays add (`cliffSeeds`), and after. */
  readonly raw: Map<number, readonly CliffSeed[]>;
  readonly seeds: Map<number, readonly CliffSeed[]>;
  readonly tiles: Map<number, CliffTile>;
}

/** The colours a cliff tile is drawn in, as unit RGB triples the caller resolved from palette keys. */
export interface CliffColors {
  readonly top: readonly [number, number, number];
  readonly tread: readonly [number, number, number];
  readonly treadLit: readonly [number, number, number];
  readonly earth: readonly [number, number, number];
  readonly scree: readonly [number, number, number];
  /** Round 4: every face and every bevel, one tone (the top's own), so light and shade separate the blocks and no palette step does. */
  readonly face: readonly [number, number, number];
  /** Round 4: the strip along a top's north and west edge where the ground beyond is lower (`cliffFarRim`). */
  readonly rim: readonly [number, number, number];
}

/**
 * The cliff tiles of a build, or null when the switch is off, the map is flat or it has no cliff. A cliff tile is a ridge
 * TERRACE (so a crown summit, which draws as a dome, is never one) with one of its eight neighbours on the map at least
 * `CLIFF_MIN_DROP_LEVELS` below it.
 */
export function cliffContext(input: TerrainInput, surface: TerrainSurface): CliffContext | null {
  if (input.cliffs !== true || surface.flat || surface.levels === null || input.decor === null) return null;
  const { width, height } = input;
  const levels = surface.levels;
  const mask = new Uint8Array(width * height);
  let any = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if (input.decor[t] !== DECOR_RIDGE || !isTerrace(surface, x, y)) continue;
      const top = levels[t] as number;
      let foot = false;
      for (let dy = -1; dy <= 1 && !foot; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if ((levels[ny * width + nx] as number) <= top - CLIFF_MIN_DROP_LEVELS) {
            foot = true;
            break;
          }
        }
      }
      if (foot) {
        mask[t] = 1;
        any = true;
      }
    }
  }
  return any ? { width, height, mask, levels, surface, raw: new Map(), seeds: new Map(), tiles: new Map() } : null;
}

/**
 * A rock summit drawn smooth (`crown.ts`: a small `^` cluster on a mound) is not cut into blocks, so `&cliffs` gives it no
 * edge of its own: its rock tone stopped on the tile line, a grey sheet laid over the sand (the manager, on the second real
 * frame; today's land draws the same line). The marsh shoreline's cure (`shoreline.ts`), with the summit in the marsh's
 * place: the summit's tiles and the smooth open tiles around them are drawn as patches whose every vertex mixes the ground's
 * tone and the rock's by `crownRockWeightAt`, so sand runs into the rock and rock into the sand along a wandering line.
 * Vertex colours only: no program, texture or uniform changes, and the sim's blocked tiles are where they were.
 */
export const CROWN_EDGE_BAND_TILES = 0.5;
export const CROWN_EDGE_WANDER_TILES = 0.7;
export const CROWN_EDGE_PERIOD_TILES = 1.2;
export const CROWN_EDGE_OCTAVES = 2;
export const CROWN_EDGE_GAIN = 1.3;
/** The mixed weight is steepened between these two, so the line stays an edge and does not become a fog. */
export const CROWN_EDGE_LO = 0.18;
export const CROWN_EDGE_HI = 0.58;
const CROWN_EDGE_SEED_X = 7253;
const CROWN_EDGE_SEED_Z = 7351;

/** Is tile `ti` a rock summit drawn smooth: a ridge tile the draw mask does not terrace? */
function smoothRock(input: TerrainInput, surface: TerrainSurface, x: number, y: number): boolean {
  return input.decor !== null && input.decor[y * input.width + x] === DECOR_RIDGE && !isTerrace(surface, x, y);
}

/** Can tile `(x, y)` carry the mixed edge: a smooth tile that is the summit's rock or plain ground (never a road, never a
 *  terrace, never a building pad)? */
function takesCrownEdge(input: TerrainInput, surface: TerrainSurface, x: number, y: number): boolean {
  if (isTerrace(surface, x, y)) return false;
  if (smoothRock(input, surface, x, y)) return true;
  return input.blocked[y * input.width + x] === 0 && (input.decor === null || input.decor[y * input.width + x] !== DECOR_ROAD);
}

/**
 * Per tile, 1 where the ground is drawn as a patch of mixed tones: a smooth rock tile with a neighbour (of its eight) that is
 * not, or a tile that may carry the edge beside a smooth rock tile. `null` under no `cliffs` switch, on a flat map and on a
 * map with no such summit, so every other build runs the old path on every tile.
 */
export function crownEdgeMask(input: TerrainInput, surface: TerrainSurface): Uint8Array | null {
  if (input.cliffs !== true || surface.flat || input.decor === null) return null;
  const { width, height } = input;
  const mask = new Uint8Array(width * height);
  let any = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!takesCrownEdge(input, surface, x, y)) continue;
      const rock = smoothRock(input, surface, x, y);
      let other = false;
      for (let dy = -1; dy <= 1 && !other; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (smoothRock(input, surface, nx, ny) !== rock) {
            other = true;
            break;
          }
        }
      }
      if (other) {
        mask[y * width + x] = 1;
        any = true;
      }
    }
  }
  return any ? mask : null;
}

/** The wander noise in `[-1, 1]`: summed noise sits near its middle, so it is stretched by `CROWN_EDGE_GAIN` and clamped. The
 *  clamp is what bounds the edge's reach at `CROWN_EDGE_WANDER_TILES + CROWN_EDGE_BAND_TILES / 2`, under one tile. */
function crownWander(px: number, pz: number, seed: number): number {
  const v = fbm2(px, pz, CROWN_EDGE_PERIOD_TILES, CROWN_EDGE_OCTAVES, seed) * CROWN_EDGE_GAIN;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

function crownBandOverlap(q: number, t: number): number {
  const half = CROWN_EDGE_BAND_TILES / 2;
  return Math.max(0, Math.min(q + half, t + 1) - Math.max(q - half, t)) / CROWN_EDGE_BAND_TILES;
}

/**
 * How much of the rock tone world point `(px, pz)` carries, in `[0, 1]`: the share of a `CROWN_EDGE_BAND_TILES` window,
 * centred on the point after a noise wander of at most `CROWN_EDGE_WANDER_TILES`, that lies on smooth rock, counted over the
 * tiles that may carry the edge, then steepened. `homeRock` answers for a point whose whole window lies on tiles that may
 * not. A pure function of the point and the map, so two tiles' shared edge vertices agree to the bit.
 */
export function crownRockWeightAt(input: TerrainInput, surface: TerrainSurface, px: number, pz: number, homeRock: boolean): number {
  const qx = px + CROWN_EDGE_WANDER_TILES * crownWander(px, pz, CROWN_EDGE_SEED_X);
  const qz = pz + CROWN_EDGE_WANDER_TILES * crownWander(px, pz, CROWN_EDGE_SEED_Z);
  const baseX = Math.floor(qx);
  const baseZ = Math.floor(qz);
  let all = 0;
  let rock = 0;
  for (let dz = -1; dz <= 1; dz++) {
    const tz = baseZ + dz;
    if (tz < 0 || tz >= input.height) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const tx = baseX + dx;
      if (tx < 0 || tx >= input.width) continue;
      if (!takesCrownEdge(input, surface, tx, tz)) continue;
      const overlap = crownBandOverlap(qx, tx) * crownBandOverlap(qz, tz);
      if (overlap <= 0) continue;
      all += overlap;
      if (smoothRock(input, surface, tx, tz)) rock += overlap;
    }
  }
  if (all <= 0) return homeRock ? 1 : 0;
  const w = (rock / all - CROWN_EDGE_LO) / (CROWN_EDGE_HI - CROWN_EDGE_LO);
  const c = w < 0 ? 0 : w > 1 ? 1 : w;
  return c * c * (3 - 2 * c);
}

/**
 * ROUND 3 (the manager's list after the first real frame; the lead of round 1: "It looks better than the original but still
 * needs improvement"). Round 1's blocks stay; four things change in how they are laid out.
 *  - WIDTHS. The seeds along a face are set in runs (`CLIFF_RUN_*`): a run of narrow gaps, 0.3 to 0.6 m, then a run of wide
 *    ones, 1.4 to 2.9 m, walked along the WHOLE drop line from the map's edge, so a block does not end at a tile line. Three
 *    even slots a tile gave blocks of a metre each, a row of books. Measured on Tel Marum's tall walls: 0.3 m to 2.5 m, one
 *    in twenty over 2 m.
 *  - BEDS. A ledge's height is the bedding plane nearest it (`cliffBedPlane`): the planes the beds part on, at the same
 *    heights all over the map. A stretch's foot face is one height for `CLIFF_BED_STRETCH_TILES` along the wall, and a ledge's
 *    top is level, so the tops along a stretch stand at two or three heights and the rock reads as layered.
 *  - STANDING AND COLLAPSED. Here and there a stretch of a wall has collapsed (`cliffCollapsed`: one cell of
 *    `CLIFF_COLLAPSE_TILES` with standing rock on both sides of it, and every wall's end, so the end steps down). There the
 *    foot face is the least the outline allows, the ledges climb back over `CLIFF_BAND_BROKEN` of a tile, one bed more, the
 *    top behind them is worn, and the fallen stone is heaped at the foot (`decor-place.ts`). Everywhere else the wall
 *    stands: one tall face of `CLIFF_STEEP_FACE_MIN` to `CLIFF_STEEP_FACE_MAX` of the drop, one level ledge on it at one
 *    height for `CLIFF_BED_STRETCH_TILES`, a plain top behind, and wide blocks. A drop of under two levels never collapses:
 *    a low rock must not read as a stair.
 *  - THE RIM. `CLIFF_NOTCH_SHARE` of the top blocks within `CLIFF_NOTCH_BEHIND` of the back of the ledges of a drop of two
 *    levels or more sit a bed or two down: a notch in the rim. Never in the back row, which meets the plain rock behind.
 * (Round 2 cut the wall into level ledges running along it instead; in the real frame that read as a kerb of poured
 * concrete. It is in this branch's history, not in this file.)
 */
export const CLIFF_RUN_NARROW_MIN = 0.1;
export const CLIFF_RUN_NARROW_MAX = 0.2;
export const CLIFF_RUN_WIDE_MIN = 0.47;
export const CLIFF_RUN_WIDE_MAX = 0.97;
/** The chance the next gap is of the same kind as the last, and the chance a line starts narrow. */
export const CLIFF_RUN_KEEP = 0.6;
export const CLIFF_RUN_NARROW_START = 0.45;
/** The most seeds one drop line takes: a guard on the walk, never reached (a line is 48 tiles and a gap 0.1 at least). */
export const CLIFF_RUN_MAX_SEEDS = 2000;
/** A narrow block's seed stands within this share of the edge seeds' depth range, so a run of them is a row and not a heap. */
export const CLIFF_RUN_NARROW_DEPTH = 0.35;
/** Tiles along a wall that share one foot face. */
export const CLIFF_BED_STRETCH_TILES = 4;
/** A collapse is one cell of a wall, this many tiles long, with two steep cells at least on each side of it: a cell collapses
 *  when its roll is under `CLIFF_COLLAPSE_SHARE` and under its two neighbours' on each side. One cell in five, so a wall of
 *  twelve tiles has one, sometimes two, and the longest wall three or four. */
export const CLIFF_COLLAPSE_TILES = 2.5;
export const CLIFF_COLLAPSE_SHARE = 0.7;
/** The fallen stone's heap at a collapse's ends, as a share of its middle's (`cliffCollapseHeap`). */
export const CLIFF_HEAP_ENDS = 0.35;
/** How deep the ledges of a broken stretch climb back, in tiles; in tiles. */
export const CLIFF_BAND_BROKEN = 0.75;
/** No ledge stands farther than this from its drop line, in tiles: the back row (`CLIFF_BACK_*`) is behind it. */
export const CLIFF_LEDGE_REACH = 0.8;
/** A steep stretch: one tall face of this share of the drop (its height snapped to a bedding plane), one ledge on it, the
 *  top behind. Its top blocks are plain and its seeds stand wide apart, with `CLIFF_STEEP_NARROW` of the gaps narrow. */
export const CLIFF_STEEP_FACE_MIN = 0.74;
export const CLIFF_STEEP_FACE_MAX = 0.9;
export const CLIFF_STEEP_NARROW = 0.2;
/** Behind a steep face a lattice cell keeps one seed with this chance, else none. */
export const CLIFF_STEEP_KEEP = 0.3;
/** And none at all within this many tiles of the steep face's line: the face and its ledge are cut by the run's seeds alone. */
export const CLIFF_STEEP_CLEAR = 0.5;
/** Where the ledges of a four-ledge face stand (a broken stretch of a deep drop). */
export const CLIFF_BEDS_4: readonly number[] = [0, 0.2, 0.44, 0.7];
/** The back row: seeds a side along a line that meets plain rock, and how far in from that line they stand. */
export const CLIFF_BACK_SEEDS = 4;
export const CLIFF_BACK_MIN = 0.05;
export const CLIFF_BACK_MAX = 0.16;
/** The rim's notches. */
export const CLIFF_NOTCH_SHARE = 0.3;
export const CLIFF_NOTCH_BEHIND = 0.25;
export const CLIFF_NOTCH_LEVELS = 0.45;
export const CLIFF_NOTCH_MIN_LEVELS = 0.15;
/** What lies in a joint and at the back of a ledge: the theme's earth this far toward its rock (`ground.ts`). */
export const CLIFF_EARTH_ROCK = 0.5;
/**
 * Round 4 (the manager: "One tone family for the faces ... Stronger grain, bed lines that follow the shape or go ... west-end
 * slots closed, softer rim"; and for the far side "a slightly darker rim line").
 *
 * A face's rock image is laid `CLIFF_GRAIN_ALONG` times as fine along the wall as the ground's and `CLIFF_GRAIN_UP` times as
 * fine up it, so its grain shows at play zoom and runs in level streaks, as bedded stone does. The painted bed lines are gone.
 * On a drop of `CLIFF_BAY_TALL_DROP` levels or more a bay opens only between two WIDE gaps of the run (`CLIFF_RUN_WIDE_MIN`
 * tiles to the seed before and to the one after): a bay between two near seeds was a slot down to the ground between two tall
 * blocks and read as the gap between books, and so did three wide ones side by side (`CLIFF_BAY_TALL_APART`). With no bay at
 * all the wall was one flat plane (the tech-artist on the first
 * preview: "a poured retaining wall"), so the wide ones stay: a block set 0.15 to 0.42 m back, its front turned off the line.
 * A collapsed stretch's first face stands `CLIFF_BROKEN_FACE_MIN_LEVELS` at least (1 m), so its lowest ledge never reads as a
 * step a man could take. A cut block's top is the top's own tone or the darker rock, never a lighter slab (those read as new
 * paving): the darker rock lies in patches `CLIFF_LEDGE_DARK_PATCH` tiles across, on `CLIFF_LEDGE_DARK_SHARE` of them, so
 * neighbouring slabs share it.
 */
export const CLIFF_GRAIN_ALONG = 2;
export const CLIFF_GRAIN_UP = 5;
export const CLIFF_BAY_TALL_DROP = 2;
/** No two bays of a tall wall open within this many tiles of each other along its line: three in a tile and a half were three
 *  dark gaps side by side, the slots again (the tech-artist on the second preview). */
export const CLIFF_BAY_TALL_APART = 2;
export const CLIFF_BROKEN_FACE_MIN_LEVELS = 1.3;
export const CLIFF_LEDGE_DARK_SHARE = 0.3;
export const CLIFF_LEDGE_DARK_PATCH = 0.8;
/** The far rim: how wide the darker strip is along a top's unseen (north or west) edge, in tiles: one width a tile side,
 *  `CLIFF_FAR_RIM_MIN`..`CLIFF_FAR_RIM_MAX`, and none on `CLIFF_FAR_RIM_GAP` of the sides, so the band is not a ruled stripe. */
export const CLIFF_FAR_RIM_MIN = 0.1;
export const CLIFF_FAR_RIM_MAX = 0.35;
export const CLIFF_FAR_RIM_GAP = 0.15;

/** The far rim's width on tile `(x, y)`'s north (`side` 0) or west (1) side, in tiles: 0 where the band is broken. */
export function cliffFarRim(x: number, y: number, side: number): number {
  if (tileHash(x * 2 + side + 41011, y + 41113) < CLIFF_FAR_RIM_GAP) return 0;
  return CLIFF_FAR_RIM_MIN + (CLIFF_FAR_RIM_MAX - CLIFF_FAR_RIM_MIN) * tileHash(x * 2 + side + 41201, y + 41299);
}

/** Whether the wall on drop line `line` (an x line's number, or a z line's plus 7919) has collapsed at `along` on it. */
export function cliffCollapseAt(along: number, line: number): boolean {
  const cell = Math.floor(along / CLIFF_COLLAPSE_TILES + tileHash(line + 4441, 811));
  const roll = (k: number): number => tileHash(k * 131 + 7457, line * 37 + 3329);
  const mine = roll(cell);
  return mine < CLIFF_COLLAPSE_SHARE && mine < roll(cell - 1) && mine < roll(cell + 1) && mine < roll(cell - 2) && mine < roll(cell + 2);
}

/** How far through its collapse a point `along` drop line `line` is: 0 at either end of the cell, 1 in its middle. */
export function cliffCollapseMiddle(along: number, line: number): number {
  const u = along / CLIFF_COLLAPSE_TILES + tileHash(line + 4441, 811);
  return Math.sin(Math.PI * (u - Math.floor(u)));
}

/** Whether tile `(x, y)` drops on two sides that meet: a wall's end. */
export function cliffEnd(c: CliffContext, x: number, y: number): boolean {
  const top = c.levels[y * c.width + x] as number;
  const drops = (dx: number, dy: number): boolean => {
    const nx = x + dx;
    const ny = y + dy;
    return nx >= 0 && ny >= 0 && nx < c.width && ny < c.height && top - (c.levels[ny * c.width + nx] as number) >= CLIFF_MIN_DROP_LEVELS;
  };
  return (drops(1, 0) || drops(-1, 0)) && (drops(0, 1) || drops(0, -1));
}

/**
 * Whether the face of tile `(x, y)` towards its side `(dx, dy)` has collapsed at `(px, pz)`. Read on the drop's own line, so
 * the two tiles along it agree. Never a drop of under two levels (a low rock must not read as a stair), never a corner alone.
 */
export function cliffCollapsed(c: CliffContext, x: number, y: number, dx: number, dy: number, px: number, pz: number): boolean {
  if (dx !== 0 && dy !== 0) return false;
  if ((c.levels[y * c.width + x] as number) - (c.levels[(y + dy) * c.width + x + dx] as number) < 2) return false;
  if (cliffEnd(c, x, y)) return true;
  return dy === 0 ? cliffCollapseAt(pz, dx > 0 ? x + 1 : x) : cliffCollapseAt(px, (dy > 0 ? y + 1 : y) + 7919);
}

/**
 * How much fallen stone lies under the face of tile `(x, y)` towards `(dx, dy)` at `(px, pz)`: 0 under a steep stretch, and
 * under a collapse `CLIFF_HEAP_ENDS` at its ends rising to 1 in its middle (a wall's end is `CLIFF_HEAP_ENDS` throughout).
 */
export function cliffCollapseHeap(c: CliffContext, x: number, y: number, dx: number, dy: number, px: number, pz: number): number {
  if (!cliffCollapsed(c, x, y, dx, dy, px, pz)) return 0;
  const middle = dy === 0 ? (cliffCollapseAt(pz, dx > 0 ? x + 1 : x) ? cliffCollapseMiddle(pz, dx > 0 ? x + 1 : x) : 0) : cliffCollapseAt(px, (dy > 0 ? y + 1 : y) + 7919) ? cliffCollapseMiddle(px, (dy > 0 ? y + 1 : y) + 7919) : 0;
  return CLIFF_HEAP_ENDS + (1 - CLIFF_HEAP_ENDS) * middle;
}

/** The share of a drop the first face stands at or over for the wall to read as standing: no heap lies under it. */
export const CLIFF_HELD_SHARE = 0.7;

/**
 * Round 4: whether the face of tile `(x, y)` towards `(dx, dy)` is HELD UP by lower ground round the corner. The outline rule
 * keeps a block a foot face above every foot within a tile of it, so beside a neighbour one level down the block cannot sink,
 * collapse or not: its face reads as standing, and a pile under it would be a heap with nothing fallen above it.
 */
export function cliffHeld(c: CliffContext, x: number, y: number, dx: number, dy: number): boolean {
  const top = c.levels[y * c.width + x] as number;
  const foot = c.levels[(y + dy) * c.width + x + dx] as number;
  for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const nx = x + ox;
    const ny = y + oy;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
    const drop = top - (c.levels[ny * c.width + nx] as number);
    if (drop < CLIFF_MIN_DROP_LEVELS) continue;
    if (top - drop + drop * cliffFootShare(drop) >= foot + (top - foot) * CLIFF_HELD_SHARE) return true;
  }
  return false;
}

/** The bedding plane nearest `level`, in LEVELS: one of the planes the beds part on (`CLIFF_COURSES`, from level 0 up). */
export function cliffBedPlane(level: number): number {
  let cycle = 0;
  for (const t of CLIFF_COURSES) cycle += t;
  let at = Math.floor(level / cycle) * cycle;
  let best = at;
  for (const t of CLIFF_COURSES) {
    at += t;
    if (Math.abs(at - level) < Math.abs(best - level)) best = at;
  }
  return best;
}

/** How many ledges a drop of `drop` levels is cut into above the foot face. */
export function cliffLedges(drop: number): number {
  return drop >= 3 ? 3 : drop >= 2 ? 2 : 1;
}

/** The share of the drop the foot face takes. */
export function cliffFootShare(drop: number): number {
  return Math.min(1, Math.max(CLIFF_FOOT_SHARE, CLIFF_FOOT_MIN_LEVELS / drop));
}

/** How deep the bay is at `along` on the edge `line`, in tiles: 0 on a salient. */
export function cliffBayDepth(along: number, line: number): number {
  const r = tileHash(Math.floor(along * CLIFF_BAY_STRETCHES_PER_TILE) + 3301, line + 947);
  if (r < CLIFF_BAY_NONE) return 0;
  return CLIFF_BAY_MIN + ((CLIFF_BAY_MAX - CLIFF_BAY_MIN) * (r - CLIFF_BAY_NONE)) / (1 - CLIFF_BAY_NONE);
}

/**
 * The bay of tile `(x, y)`'s side `(dx, dy)` at `along` on its line: `cliffBayDepth`, and none within `CLIFF_BAY_CORNER` of a
 * corner whose other side drops too. A bay's floor there ran round the corner behind the other face, a low step in a blocked
 * tile. (A diagonal has no bay: `cliffSeedAt` only reads its depth to start the ledges.)
 */
export function cliffBayAt(c: CliffContext, x: number, y: number, dx: number, dy: number, along: number, line: number): number {
  if (dx !== 0 && dy !== 0) return cliffBayDepth(along, line);
  const top = c.levels[y * c.width + x] as number;
  const drops = (nx: number, ny: number): boolean => nx >= 0 && ny >= 0 && nx < c.width && ny < c.height && top - (c.levels[ny * c.width + nx] as number) >= CLIFF_MIN_DROP_LEVELS;
  const f = along - Math.floor(along);
  if (f < CLIFF_BAY_CORNER && (dy === 0 ? drops(x, y - 1) : drops(x - 1, y))) return 0;
  if (f > 1 - CLIFF_BAY_CORNER && (dy === 0 ? drops(x, y + 1) : drops(x + 1, y))) return 0;
  return cliffBayDepth(along, line);
}

/** Tiles from `(px, pz)` to the nearest drop line of tile `(x, y)`; Infinity when the tile has none. */
export function cliffDropDistance(c: CliffContext, x: number, y: number, px: number, pz: number): number {
  const { width, height, levels } = c;
  const top = levels[y * width + x] as number;
  let best = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (top - (levels[ny * width + nx] as number) < CLIFF_MIN_DROP_LEVELS) continue;
      const ddx = dx < 0 ? px - x : dx > 0 ? x + 1 - px : 0;
      const ddz = dy < 0 ? pz - y : dy > 0 ? y + 1 - pz : 0;
      const d = Math.hypot(ddx, ddz);
      if (d < best) best = d;
    }
  }
  return best;
}

/** The block seeded at `(px, pz)` of tile `(x, y)`. `key` seeds the rolls that are the block's own. */
export function cliffSeedAt(c: CliffContext, x: number, y: number, px: number, pz: number, key: number, noBay = false, bayOn: readonly [number, number] | null = null): CliffSeed {
  const { width, height, levels } = c;
  const top = levels[y * width + x] as number;
  const own = tileHash(key + 2203, 1499);
  let level = top;
  let ledge = false;
  let lit = false;
  let floor = -Infinity;
  let reach = Infinity;
  let bayD = Infinity;
  let bayDx = 0;
  let bayDy = 0;
  let bayFoot = 0;
  let highFoot = -Infinity;
  let nearDrop = 0;
  let nearBroken = false;
  let nearBand = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const foot = levels[ny * width + nx] as number;
      const drop = top - foot;
      if (drop < CLIFF_MIN_DROP_LEVELS) continue;
      const ddx = dx < 0 ? px - x : dx > 0 ? x + 1 - px : 0;
      const ddz = dy < 0 ? pz - y : dy > 0 ? y + 1 - pz : 0;
      const d = Math.hypot(ddx, ddz);
      const broken = cliffCollapsed(c, x, y, dx, dy, px, pz);
      const nearest = d < reach;
      if (nearest) {
        reach = d;
        nearDrop = drop;
        nearBroken = broken;
      }
      if (d < CLIFF_BAY_REACH && foot > highFoot) highFoot = foot;
      // Keyed on the edge's own line, so the two tiles along it agree.
      const along = dy === 0 ? pz : dx === 0 ? px : px + pz;
      const line = dy === 0 ? (dx > 0 ? x + 1 : x) : dx === 0 ? (dy > 0 ? y + 1 : y) + 7919 : nx * 31 + ny * 17 + 15401;
      const bay = cliffBayAt(c, x, y, dx, dy, along, line);
      // A bay opens on a side of the tile, never on a corner alone: its depth is then a distance from one straight line.
      // On a tall drop a seed is bay floor only where the run set it as one (`bayOn`: that side's own bay seed).
      const tallBay = drop >= CLIFF_BAY_TALL_DROP && (bayOn === null || bayOn[0] !== dx || bayOn[1] !== dy);
      if (bay > 0 && !noBay && !tallBay && (dx === 0 || dy === 0) && d < bay * CLIFF_BAY_SEED_SHARE && d < bayD) {
        bayD = d;
        bayDx = dx;
        bayDy = dy;
        bayFoot = foot;
      }
      const roll = tileHash(Math.floor(along * CLIFF_BLOCKS_PER_TILE) + 7001, line + 313);
      const steep = CLIFF_BAND_MIN + (CLIFF_BAND_MAX - CLIFF_BAND_MIN) * roll;
      // Behind a bay the ledges start at the bay's back; they still end `CLIFF_LEDGE_REACH` in from the line, in front of the
      // back row.
      const band = Math.min(CLIFF_LEDGE_REACH - bay, (broken ? CLIFF_BAND_BROKEN : steep) * Math.min(1, 0.45 + 0.2 * drop));
      const s = Math.max(0, d - bay) / band;
      if (nearest) nearBand = bay + band;
      const least = cliffFootShare(drop);
      // Round 4: over a foot two levels down the least face is `CLIFF_BROKEN_FACE_MIN_LEVELS`, on the bedding plane nearest
      // it (half the drop was one level, 0.77 m, and its ledge read as a step a man could take).
      const lowShare = Math.max(least, Math.min(1, CLIFF_BROKEN_FACE_MIN_LEVELS / drop));
      const low = drop >= 2 && lowShare > least ? Math.max(foot + drop * least, cliffBedPlane(foot + drop * lowShare)) : foot + drop * least;
      // Every foot within a tile sets the floor, in its band or not: a block that steps down to a deep drop must still stand
      // a face above the shallower ground round the corner, or that side of the tile would look open.
      if (d < 1 && low > floor) floor = low;
      if (s >= 1) continue;
      // This stretch's own foot face: the least one, or some of the rest of the drop more; the least one where the face has
      // collapsed. One height for `CLIFF_BED_STRETCH_TILES` along the wall.
      const stretch = tileHash(Math.floor(along / CLIFF_BED_STRETCH_TILES) + 5501, line + 2909);
      const tall = !broken && drop >= 2;
      const share = broken ? least : tall ? Math.max(least, CLIFF_STEEP_FACE_MIN + (CLIFF_STEEP_FACE_MAX - CLIFF_STEEP_FACE_MIN) * stretch) : least + (1 - least) * CLIFF_FOOT_EXTRA * stretch;
      const n = tall ? 1 : cliffLedges(drop) + (broken ? 1 : 0);
      const lean = (tileHash(Math.floor(along * CLIFF_STRETCHES_PER_TILE) + 2203, line + 1499) - 0.5) * 0.7 + (own - 0.5) * 2 * CLIFF_BLOCK_LEAN;
      const m = Math.max(0, Math.min(n - 1, Math.floor(s * n + lean)));
      const beds = n === 4 ? CLIFF_BEDS_4 : n === 3 ? CLIFF_BEDS_3 : n === 2 ? CLIFF_BEDS_2 : [0];
      // A ledge above the first stands on a bedding plane, never under the first one's own height.
      const first = tall ? Math.max(foot + drop * least, cliffBedPlane(foot + drop * share)) : broken ? low : foot + drop * share;
      const here = m === 0 ? first : Math.max(first, cliffBedPlane(first + drop * (1 - share) * (beds[m] as number)));
      if (here < level) {
        level = here;
        ledge = true;
        lit = m >= n - 1 && n > 1;
      }
    }
  }
  const tile = y * width + x;
  const base = { x: px, z: pz, tile, top, reach, key };
  // A bay floor lies at its foot's ground. Beside a second, higher foot it would be a pit under that one's open ground, so
  // there the rock stays.
  if (bayD < Infinity && highFoot <= bayFoot + 0.5) {
    return { ...base, bay: true, bayDx, bayDy, level: bayFoot, floor: -Infinity, tx: 0, tz: 0, tone: CLIFF_SCREE, ledge: false, plain: false, notch: false, drop: nearDrop, collapsed: nearBroken };
  }
  let tone = CLIFF_TOP;
  let notch = false;
  if (!ledge && nearDrop >= 2 && reach < Math.min(nearBand + CLIFF_NOTCH_BEHIND, CLIFF_LEDGE_REACH) && tileHash(key + 8111, 4201) < CLIFF_NOTCH_SHARE) {
    // A notch in the rim: the block sits one bed down.
    let plane = cliffBedPlane(top - CLIFF_NOTCH_LEVELS);
    if (plane > top - CLIFF_NOTCH_MIN_LEVELS) plane = cliffBedPlane(top - 2 * CLIFF_NOTCH_LEVELS);
    level = plane;
    ledge = true;
    notch = true;
  }
  if (ledge) {
    // A ledge is the same rock as the top above it; one in four is a cleaner, lighter slab.
    const slab = tileHash(Math.floor(px / CLIFF_LEDGE_DARK_PATCH) + 5003, Math.floor(pz / CLIFF_LEDGE_DARK_PATCH) + 2707);
    tone = !lit && slab < CLIFF_LEDGE_DARK_SHARE ? CLIFF_TREAD : CLIFF_TOP;
  } else if ((nearBroken || nearDrop < 2) && reach < CLIFF_WEAR_REACH && tileHash(key + 449, 823) < CLIFF_WEAR_SHARE * (1 - (0.6 * reach) / CLIFF_WEAR_REACH)) {
    level -= CLIFF_WEAR_MIN_LEVELS + (CLIFF_WEAR_MAX_LEVELS - CLIFF_WEAR_MIN_LEVELS) * tileHash(key + 977, 311);
  }
  if (level < floor) level = floor;
  if (level > top) level = top;
  // Behind a steep face the top is plain to the ledge's edge: no rank of small worn blocks under the rim.
  const plain = !ledge && level === top && (reach > CLIFF_JOINT_REACH || (nearDrop >= 2 && !nearBroken));
  // A ledge's top is a bedding plane and lies level; a worn top block is tilted a few degrees.
  const tilt = plain || ledge ? 0 : CLIFF_TILT_MAX * (0.25 + 0.75 * tileHash(key + 7103, 3511));
  const turn = 2 * Math.PI * tileHash(key + 7211, 3607);
  return { ...base, bay: false, bayDx: 0, bayDy: 0, level, floor, tx: tilt * Math.cos(turn), tz: tilt * Math.sin(turn), tone, ledge, plain, notch, drop: nearDrop, collapsed: nearBroken };
}

/** The seeds tile `(x, y)` scatters for itself. A tile always has one. */
function cliffRawSeeds(c: CliffContext, x: number, y: number): readonly CliffSeed[] {
  const tile = y * c.width + x;
  const cached = c.raw.get(tile);
  if (cached !== undefined) return cached;
  const out: CliffSeed[] = [];
  const add = (px: number, pz: number, key: number, bayOn: readonly [number, number] | null = null): void => {
    for (const s of out) if (Math.hypot(s.x - px, s.z - pz) < CLIFF_SEED_GAP) return;
    out.push(cliffSeedAt(c, x, y, px, pz, key, false, bayOn));
  };
  // The sides that drop to a foot first: a seed near the line in each slot, and a bay's pair where the stretch has one.
  const top = c.levels[tile] as number;
  for (let side = 0; side < 4; side++) {
    const dx = side === 0 ? 1 : side === 1 ? -1 : 0;
    const dy = side === 2 ? 1 : side === 3 ? -1 : 0;
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
    if (top - (c.levels[ny * c.width + nx] as number) < CLIFF_MIN_DROP_LEVELS) continue;
    const line = dy === 0 ? (dx > 0 ? x + 1 : x) : (dy > 0 ? y + 1 : y) + 7919;
    // A run of seeds along the side: narrow gaps, then wide ones (`CLIFF_RUN_*`). The run is walked along the WHOLE drop
    // line from the map's edge, so a block's width does not end at a tile line; a tile takes the seeds that fall in it.
    const lineKey = 100_000_003 + line * 4096;
    const lo = dy === 0 ? y : x;
    // Whether the face at `where` on the line is a steep one of two levels or more: this side of the tile it falls in.
    const steepAt = (where: number): boolean => {
      const q = Math.floor(where);
      const tx = dy === 0 ? x : q;
      const ty = dy === 0 ? q : y;
      if (tx < 0 || ty < 0 || tx >= c.width || ty >= c.height || tx + dx < 0 || ty + dy < 0 || tx + dx >= c.width || ty + dy >= c.height) return false;
      if (c.mask[ty * c.width + tx] === 0) return false;
      if ((c.levels[ty * c.width + tx] as number) - (c.levels[(ty + dy) * c.width + tx + dx] as number) < 2) return false;
      return !cliffCollapsed(c, tx, ty, dx, dy, dy === 0 ? tx + 0.5 : where, dy === 0 ? where : ty + 0.5);
    };
    const tallSide = top - (c.levels[ny * c.width + nx] as number) >= CLIFF_BAY_TALL_DROP;
    let narrow = tileHash(lineKey + 5, 6701) < CLIFF_RUN_NARROW_START;
    let at = 0.5 * tileHash(lineKey + 7, 6803);
    // The gap from the seed before this one: a tall side's bay opens only between two wide gaps.
    let before = 0;
    // Where the line's last tall bay opened: the next opens `CLIFF_BAY_TALL_APART` on at the least. Read for every seed of the
    // line, this tile's or not, so the tiles along it agree.
    let lastBay = -Infinity;
    const tallBayAt = (where: number, wide: boolean): boolean => {
      const q = Math.floor(where);
      const tx = dy === 0 ? x : q;
      const ty = dy === 0 ? q : y;
      if (tx < 0 || ty < 0 || tx >= c.width || ty >= c.height || tx + dx < 0 || ty + dy < 0 || tx + dx >= c.width || ty + dy >= c.height) return false;
      if (c.mask[ty * c.width + tx] === 0) return false;
      if ((c.levels[ty * c.width + tx] as number) - (c.levels[(ty + dy) * c.width + tx + dx] as number) < CLIFF_BAY_TALL_DROP) return false;
      if (!wide || where - lastBay < CLIFF_BAY_TALL_APART || cliffBayAt(c, tx, ty, dx, dy, where, line) <= 0) return false;
      lastBay = where;
      return true;
    };
    for (let k = 0; k < CLIFF_RUN_MAX_SEEDS && at < lo + 1; k++) {
      const key = lineKey + k * 2;
      if (tileHash(key + 61, 6907) >= CLIFF_RUN_KEEP) narrow = !narrow;
      // A steep face is cut by few cracks.
      if (steepAt(at)) narrow = tileHash(key + 63, 6911) < CLIFF_STEEP_NARROW;
      const g = tileHash(key + 67, 6421);
      const gap = narrow ? CLIFF_RUN_NARROW_MIN + (CLIFF_RUN_NARROW_MAX - CLIFF_RUN_NARROW_MIN) * g : CLIFF_RUN_WIDE_MIN + (CLIFF_RUN_WIDE_MAX - CLIFF_RUN_WIDE_MIN) * g;
      const wide = before >= CLIFF_RUN_WIDE_MIN && gap >= CLIFF_RUN_WIDE_MIN;
      before = gap;
      const tallBay = tallBayAt(at, wide);
      if (at < lo) {
        at += gap;
        continue;
      }
      const along = at;
      const bay = tallSide && !tallBay ? 0 : cliffBayAt(c, x, y, dx, dy, along, line);
      const roll = tileHash(key + 29, 6101);
      // `depth` tiles in from the line at `at` along it.
      const place = (depth: number, where: number, k2: number, asBay = false): void => {
        const a = Math.min((dy === 0 ? y : x) + 0.98, Math.max((dy === 0 ? y : x) + 0.02, where));
        const d = Math.min(0.9, depth);
        const bayOn = asBay ? ([dx, dy] as const) : null;
        if (dy === 0) add(dx > 0 ? x + 1 - d : x + d, a, k2, bayOn);
        else add(a, dy > 0 ? y + 1 - d : y + d, k2, bayOn);
      };
      if (bay <= 0) {
        place(CLIFF_EDGE_MIN + (CLIFF_EDGE_MAX - CLIFF_EDGE_MIN) * roll * (narrow ? CLIFF_RUN_NARROW_DEPTH : 1), along, key);
      } else {
        const u = CLIFF_BAY_SEED_MIN + (CLIFF_BAY_SEED_MAX - CLIFF_BAY_SEED_MIN) * roll;
        const turn = ((CLIFF_BAY_TURN_MIN + (CLIFF_BAY_TURN_MAX - CLIFF_BAY_TURN_MIN) * tileHash(key + 41, 6203)) * Math.PI) / 180;
        const way = tileHash(key + 53, 6301) < 0.5 ? -1 : 1;
        place(u * bay, along, key, true);
        place((2 - u) * bay, along + way * Math.tan(turn) * 2 * (1 - u) * bay, key + 1);
      }
      at += gap;
    }
  }
  // The back row: along each side that meets plain rock of the tile's own level, top blocks close to the line. A broken
  // stretch's ledges climb back most of the tile, and without this row a ledge's cell ran on to that line and ended there in
  // a ruled face the length of the wall.
  for (let side = 0; side < 4; side++) {
    const dx = side === 0 ? 1 : side === 1 ? -1 : 0;
    const dy = side === 2 ? 1 : side === 3 ? -1 : 0;
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
    const nt = ny * c.width + nx;
    if (c.mask[nt] !== 0 || (c.levels[nt] as number) < top) continue;
    for (let k = 0; k < CLIFF_BACK_SEEDS; k++) {
      const key = ((tile * 4 + side) * CLIFF_BACK_SEEDS + k) * 2 + 3_000_017;
      const a = (k + 0.15 + 0.7 * tileHash(key + 11, 7103)) / CLIFF_BACK_SEEDS;
      const d = CLIFF_BACK_MIN + (CLIFF_BACK_MAX - CLIFF_BACK_MIN) * tileHash(key + 13, 7207);
      if (dy === 0) add(dx > 0 ? x + 1 - d : x + d, y + a, key);
      else add(x + a, dy > 0 ? y + 1 - d : y + d, key);
    }
  }
  for (let j = 0; j < CLIFF_SUB; j++) {
    for (let i = 0; i < CLIFF_SUB; i++) {
      const gi = x * CLIFF_SUB + i;
      const gj = y * CLIFF_SUB + j;
      const r = tileHash(gi + 9011, gj + 577);
      let n = r < CLIFF_SEED_NONE ? 0 : r < CLIFF_SEED_ONE ? 1 : r < CLIFF_SEED_TWO ? 2 : CLIFF_SEED_CLUSTER;
      const span = n === CLIFF_SEED_CLUSTER ? CLIFF_SEED_CLUSTER_SPAN : 0.88;
      const ox = 0.06 + (0.88 - span) * tileHash(gi + 9521, gj + 811);
      const oz = 0.06 + (0.88 - span) * tileHash(gi + 9601, gj + 853);
      const far = cliffDropDistance(c, x, y, x + (i + 0.5) / CLIFF_SUB, y + (j + 0.5) / CLIFF_SUB);
      // Behind a steep face the top is cut into few blocks, or the step from the ledge to the top is a rank of upright panels.
      const cx = x + (i + 0.5) / CLIFF_SUB;
      const cz = y + (j + 0.5) / CLIFF_SUB;
      let steepFace = false;
      let nearest = Infinity;
      for (let side = 0; side < 4; side++) {
        const dx = side === 0 ? 1 : side === 1 ? -1 : 0;
        const dy = side === 2 ? 1 : side === 3 ? -1 : 0;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
        const drop = top - (c.levels[ny * c.width + nx] as number);
        if (drop < CLIFF_MIN_DROP_LEVELS) continue;
        const d = dx > 0 ? x + 1 - cx : dx < 0 ? cx - x : dy > 0 ? y + 1 - cz : cz - y;
        if (d >= nearest) continue;
        nearest = d;
        steepFace = drop >= 2 && !cliffCollapsed(c, x, y, dx, dy, cx, cz);
      }
      if (steepFace) n = nearest >= CLIFF_STEEP_CLEAR && tileHash(gi + 9203, gj + 619) < CLIFF_STEEP_KEEP ? 1 : 0;
      else if (far > CLIFF_FAR_TILES) n = tileHash(gi + 9203, gj + 619) < CLIFF_FAR_KEEP ? 1 : 0;
      else if (far < CLIFF_FACE_BAND && n > 1) n = 1;
      for (let k = 0; k < n; k++) {
        const px = x + (i + ox + span * tileHash(gi * 7 + k + 9311, gj + 701)) / CLIFF_SUB;
        const pz = y + (j + oz + span * tileHash(gi + 9419, gj * 7 + k + 743)) / CLIFF_SUB;
        add(px, pz, (gj * 8191 + gi) * 4 + k);
      }
    }
  }
  if (out.length === 0) add(x + 0.5, y + 0.5, tile * 4 + 3);
  // The guards: every bay seed's mirror in the line `CLIFF_BAY_REACH` in from its foot, as rock. Past the gap rule on purpose.
  const count = out.length;
  for (let i = 0; i < count; i++) {
    const s = out[i] as CliffSeed;
    if (!s.bay) continue;
    const gx = s.bayDx > 0 ? 2 * (x + 1 - CLIFF_BAY_REACH) - s.x : s.bayDx < 0 ? 2 * (x + CLIFF_BAY_REACH) - s.x : s.x;
    const gz = s.bayDy > 0 ? 2 * (y + 1 - CLIFF_BAY_REACH) - s.z : s.bayDy < 0 ? 2 * (y + CLIFF_BAY_REACH) - s.z : s.z;
    out.push(cliffSeedAt(c, x, y, gx, gz, s.key + 5_000_011, true));
  }
  c.raw.set(tile, out);
  return out;
}

/**
 * Every seed tile `(x, y)` owns: its own, and a SIDE GUARD for each bay of the cliff tile beside it along the face, where this
 * tile does not drop to the same side. The guard is the bay seed's mirror in the line between the two tiles, as rock, so the
 * bay's floor stops on that line and never runs in behind rock that has no drop of its own.
 */
export function cliffSeeds(c: CliffContext, x: number, y: number): readonly CliffSeed[] {
  const tile = y * c.width + x;
  const cached = c.seeds.get(tile);
  if (cached !== undefined) return cached;
  const top = c.levels[tile] as number;
  const out = cliffRawSeeds(c, x, y).slice();
  for (let side = 0; side < 4; side++) {
    const dx = side === 0 ? 1 : side === 1 ? -1 : 0;
    const dy = side === 2 ? 1 : side === 3 ? -1 : 0;
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
    const nt = ny * c.width + nx;
    if (c.mask[nt] === 0 || (c.levels[nt] as number) !== top) continue;
    for (const s of cliffRawSeeds(c, nx, ny)) {
      // A bay that opens along the line between the two tiles, not across it.
      if (!s.bay || s.bayDx * dx + s.bayDy * dy !== 0) continue;
      const fx = x + s.bayDx;
      const fy = y + s.bayDy;
      const shares = fx >= 0 && fy >= 0 && fx < c.width && fy < c.height && top - (c.levels[fy * c.width + fx] as number) >= CLIFF_MIN_DROP_LEVELS;
      if (shares) continue;
      const gx = dx > 0 ? 2 * (x + 1) - s.x : dx < 0 ? 2 * x - s.x : s.x;
      const gz = dy > 0 ? 2 * (y + 1) - s.z : dy < 0 ? 2 * y - s.z : s.z;
      out.push(cliffSeedAt(c, x, y, gx, gz, s.key + 7_000_003, true));
    }
  }
  c.seeds.set(tile, out);
  return out;
}

/** The open ground a bay floor continues, in LEVELS, at `(px, pz)`. */
function bayGround(c: CliffContext, s: CliffSeed, px: number, pz: number): number {
  const x = s.tile % c.width;
  const y = (s.tile - x) / c.width;
  const nx = x + s.bayDx;
  const ny = y + s.bayDy;
  const lx = s.bayDx > 0 ? x + 1 : s.bayDx < 0 ? x : px;
  const lz = s.bayDy > 0 ? y + 1 : s.bayDy < 0 ? y : pz;
  const talus = (CLIFF_TALUS_SLOPE * Math.hypot(px - lx, pz - lz)) / WORLD_PER_LEVEL;
  if (isTerrace(c.surface, nx, ny)) return (c.levels[ny * c.width + nx] as number) + talus;
  return smoothLevel(c.surface, lx, lz) + talus;
}

/**
 * Tiles from `(px, pz)` to the nearest PLAIN rock of level `top` or more around tile `(x, y)`: a tile this module does not
 * draw. A point on the line between two tiles reads the same from either, since any square nearer than a tile touches both.
 */
export function cliffBackDistance(c: CliffContext, x: number, y: number, top: number, px: number, pz: number): number {
  let best = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
      const nt = ny * c.width + nx;
      if (c.mask[nt] !== 0 || (c.levels[nt] as number) < top) continue;
      const d = Math.hypot(Math.max(nx - px, 0, px - nx - 1), Math.max(ny - pz, 0, pz - ny - 1));
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * The height of block `s` at `(px, pz)` of tile `(x, y)`, in WORLD units. A rock block is its tilted top, never above its
 * tile's level; a top block rises to that level where it meets plain rock, so the line between them shows no step.
 */
export function cliffSeedHeight(c: CliffContext, s: CliffSeed, x: number, y: number, px: number, pz: number): number {
  if (s.bay) return (bayGround(c, s, px, pz) + CLIFF_BAY_LIFT_LEVELS) * WORLD_PER_LEVEL;
  const topY = s.top * WORLD_PER_LEVEL;
  let h = Math.min(topY, Math.max(s.floor * WORLD_PER_LEVEL, s.level * WORLD_PER_LEVEL + s.tx * (px - s.x) + s.tz * (pz - s.z)));
  if (!s.ledge && h < topY) {
    const back = cliffBackDistance(c, x, y, s.top, px, pz);
    if (back < CLIFF_PIN_REACH) h = topY - (topY - h) * (back / CLIFF_PIN_REACH);
  }
  return h;
}

/** Keeps the side `a * x + b * z <= k` of a convex polygon; the cut edge takes `tag`. Null when nothing is left. */
function clip(xs: number[], zs: number[], tags: number[], a: number, b: number, k: number, tag: number): [number[], number[], number[]] | null {
  const n = xs.length;
  const ox: number[] = [];
  const oz: number[] = [];
  const ot: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    const xi = xs[i] as number;
    const zi = zs[i] as number;
    const di = a * xi + b * zi - k;
    const dj = a * (xs[j] as number) + b * (zs[j] as number) - k;
    if (di <= 0) {
      ox.push(xi);
      oz.push(zi);
      ot.push(tags[i] as number);
    }
    if (di <= 0 !== dj <= 0) {
      const t = di / (di - dj);
      ox.push(xi + ((xs[j] as number) - xi) * t);
      oz.push(zi + ((zs[j] as number) - zi) * t);
      ot.push(di <= 0 ? tag : (tags[i] as number));
    }
  }
  return ox.length < 3 ? null : [ox, oz, ot];
}

function area(xs: readonly number[], zs: readonly number[]): number {
  let a = 0;
  for (let i = 0; i < xs.length; i++) {
    const j = i + 1 === xs.length ? 0 : i + 1;
    a += (xs[i] as number) * (zs[j] as number) - (xs[j] as number) * (zs[i] as number);
  }
  return Math.abs(a) / 2;
}

/**
 * Tile `(x, y)` cut into blocks: the Voronoi cells of its own seeds and of the seeds of the cliff tiles of its level around it,
 * each clipped to the tile's square. The parts cover the square exactly once, whatever the seeds.
 */
export function cliffTile(c: CliffContext, x: number, y: number): CliffTile {
  const tile = y * c.width + x;
  const cached = c.tiles.get(tile);
  if (cached !== undefined) return cached;
  const top = c.levels[tile] as number;
  const near: CliffSeed[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
      const nt = ny * c.width + nx;
      if (c.mask[nt] === 0 || (c.levels[nt] as number) !== top) continue;
      for (const s of cliffSeeds(c, nx, ny)) near.push(s);
    }
  }
  const parts: CliffPart[] = [];
  for (let a = 0; a < near.length; a++) {
    const s = near[a] as CliffSeed;
    // The tile's square in the ground's own winding: north side, east, south, west.
    let poly: [number[], number[], number[]] | null = [
      [x, x + 1, x + 1, x],
      [y, y, y + 1, y + 1],
      [CLIFF_SIDE_N, CLIFF_SIDE_E, CLIFF_SIDE_S, CLIFF_SIDE_W],
    ];
    for (let b = 0; b < near.length && poly !== null; b++) {
      if (b === a) continue;
      const q = near[b] as CliffSeed;
      const ax = q.x - s.x;
      const az = q.z - s.z;
      poly = clip(poly[0], poly[1], poly[2], ax, az, (q.x * q.x + q.z * q.z - s.x * s.x - s.z * s.z) / 2, b);
    }
    if (poly === null || area(poly[0], poly[1]) < 1e-12) continue;
    parts.push({ seed: s, xs: poly[0], zs: poly[1], tags: poly[2] });
  }
  const built: CliffTile = { near, parts };
  c.tiles.set(tile, built);
  return built;
}

/** The drawn height at `(px, pz)` of a cliff tile, in WORLD units: what a stone standing in a bay stands on. */
export function cliffHeightAt(c: CliffContext, px: number, pz: number): number {
  const x = Math.min(c.width - 1, Math.max(0, Math.floor(px)));
  const y = Math.min(c.height - 1, Math.max(0, Math.floor(pz)));
  const { near } = cliffTile(c, x, y);
  let best: CliffSeed | null = null;
  let bestD = Infinity;
  for (const s of near) {
    const d = (s.x - px) * (s.x - px) + (s.z - pz) * (s.z - pz);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best === null ? (c.levels[y * c.width + x] as number) * WORLD_PER_LEVEL : cliffSeedHeight(c, best, x, y, px, pz);
}

/** What an edge of a part is drawn as. */
const EDGE_NONE = 0;
/** The block across is lower: a bevel, and a face where the camera can see one. */
const EDGE_DROP = 1;
/** A face and no bevel: a bay floor's own low step. */
const EDGE_SKIRT = 2;
/** The block across is higher: earth at the back of the ledge. */
const EDGE_BACK = 3;
/** A joint between two blocks of one bed. */
const EDGE_JOINT = 4;

/**
 * One cliff tile into `sink`: each block's top, the earth in its joints, its bevels, and every face the camera can see. The
 * camera looks from +X and +Z, so a face whose outward side points away from both is never drawn, as on every other tile.
 */
export function pushCliffTile(sink: TileSink, c: CliffContext, x: number, y: number, colors: CliffColors): void {
  const { width, height, mask, levels, surface } = c;
  const positions = sink.positions;
  const cols = sink.colors;
  const indices = sink.indices;
  const normals = sink.normals as number[];
  const wallAlbedo = sink.wallAlbedo as number[];
  const groundUv = sink.groundUv as number[];
  const tile = y * width + x;
  const top = levels[tile] as number;
  const topY = top * WORLD_PER_LEVEL;
  const { near, parts } = cliffTile(c, x, y);
  const byTone = [colors.top, colors.tread, colors.treadLit, colors.scree] as const;

  const vertex = (px: number, py: number, pz: number, u: number, v: number, col: readonly [number, number, number], wall: number, nx: number, ny: number, nz: number): void => {
    positions.push(px, py, pz);
    cols.push(col[0], col[1], col[2]);
    normals.push(nx, ny, nz);
    wallAlbedo.push(wall);
    groundUv.push(u, v);
  };

  /** A flat-shaded fan over a convex polygon in the ground's winding, facing up. */
  const fan = (px: readonly number[], py: readonly number[], pz: readonly number[], col: readonly [number, number, number]): void => {
    const n = px.length;
    if (n < 3) return;
    // Newell's normal, turned up.
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      nx += ((py[i] as number) - (py[j] as number)) * ((pz[i] as number) + (pz[j] as number));
      ny += ((pz[i] as number) - (pz[j] as number)) * ((px[i] as number) + (px[j] as number));
      nz += ((px[i] as number) - (px[j] as number)) * ((py[i] as number) + (py[j] as number));
    }
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const len = Math.hypot(nx, ny, nz);
    // Nothing to draw: a bevel whose block had no room for it.
    if (len < 1e-12) return;
    const base = positions.length / 3;
    for (let i = 0; i < n; i++) vertex(px[i] as number, py[i] as number, pz[i] as number, px[i] as number, pz[i] as number, col, -1, nx / len, ny / len, nz / len);
    for (let i = 1; i + 1 < n; i++) indices.push(base, base + i + 1, base + i);
  };

  /** A face from the edge `(ax, az) -> (bx, bz)` at heights `ta`, `tb` down to `(cx, cz)`, `(dx, dz)` at `ba`, `bb`. */
  const face = (
    ax: number, az: number, ta: number, bx: number, bz: number, tb: number,
    ex: number, ez: number, ba: number, fx: number, fz: number, bb: number,
    col: readonly [number, number, number]
  ): void => {
    const lowA = Math.min(ba, ta);
    const lowB = Math.min(bb, tb);
    if (ta - lowA <= EPS && tb - lowB <= EPS) return;
    // Outward and a little up: the face's own plane.
    const ux = bx - ax;
    const uz = bz - az;
    const ul = Math.hypot(ux, uz);
    // An edge of no length has no face.
    if (ul < 1e-9) return;
    const h = Math.max(ta - lowA, tb - lowB, EPS);
    const lean = Math.hypot((ex + fx - ax - bx) / 2, (ez + fz - az - bz) / 2) / h;
    let nx = uz / ul;
    let nz = -ux / ul;
    const nl = Math.hypot(1, lean);
    const ny = lean / nl;
    nx /= nl;
    nz /= nl;
    const base = positions.length / 3;
    const ua = ((ax * ux + az * uz) / ul) * CLIFF_GRAIN_ALONG;
    const ub = ((bx * ux + bz * uz) / ul) * CLIFF_GRAIN_ALONG;
    vertex(ax, ta, az, ua, ta * CLIFF_GRAIN_UP, col, 1, nx, ny, nz);
    vertex(bx, tb, bz, ub, tb * CLIFF_GRAIN_UP, col, 1, nx, ny, nz);
    vertex(fx, lowB, fz, ub, lowB * CLIFF_GRAIN_UP, col, 1, nx, ny, nz);
    vertex(ex, lowA, ez, ua, lowA * CLIFF_GRAIN_UP, col, 1, nx, ny, nz);
    if (tb - lowB > EPS) indices.push(base, base + 1, base + 2);
    if (ta - lowA > EPS) indices.push(base, base + 2, base + 3);
  };

  /** The lowest level a cliff tile's blocks can reach: the floor of a face that stands against it. */
  const lowest = (nx: number, ny: number): number => {
    let low = levels[ny * width + nx] as number;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const mx = nx + dx;
        const my = ny + dy;
        if (mx < 0 || my < 0 || mx >= width || my >= height) continue;
        low = Math.min(low, levels[my * width + mx] as number);
      }
    }
    return low - CLIFF_FOOT_SINK_LEVELS;
  };

  for (const part of parts) {
    const s = part.seed;
    const n = part.xs.length;
    const hs: number[] = [];
    for (let i = 0; i < n; i++) hs.push(cliffSeedHeight(c, s, x, y, part.xs[i] as number, part.zs[i] as number));
    const kind = new Uint8Array(n);
    const inset = new Float64Array(n);
    const fall = new Float64Array(n);
    const botA = new Float64Array(n);
    const botB = new Float64Array(n);
    const batter = new Float64Array(n);
    // A riser: a face standing on a north or west side from the tile's own level down to a block that sits below it, where
    // the tile across draws none.
    const rise = new Uint8Array(n);
    let joints = false;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ax = part.xs[i] as number;
      const az = part.zs[i] as number;
      const bx = part.xs[j] as number;
      const bz = part.zs[j] as number;
      const ha = hs[i] as number;
      const hb = hs[j] as number;
      const tag = part.tags[i] as number;
      // The camera looks from +X and +Z: an edge whose outward side points away from both shows no face and no bevel.
      const el = Math.hypot(bx - ax, bz - az) || 1;
      const faces = (bz - az - (bx - ax)) / el > -0.1;
      if (tag >= 0) {
        const q = near[tag] as CliffSeed;
        const qa = cliffSeedHeight(c, q, x, y, ax, az);
        const qb = cliffSeedHeight(c, q, x, y, bx, bz);
        const down = Math.min(ha - qa, hb - qb);
        const up = Math.min(qa - ha, qb - hb);
        if (down > CLIFF_STEP_MIN && !faces) {
          kind[i] = EDGE_NONE;
        } else if (down > CLIFF_STEP_MIN) {
          kind[i] = s.bay ? EDGE_SKIRT : EDGE_DROP;
          botA[i] = qa - CLIFF_WALL_SINK_LEVELS * WORLD_PER_LEVEL;
          botB[i] = qb - CLIFF_WALL_SINK_LEVELS * WORLD_PER_LEVEL;
          const w = Math.min(CLIFF_BEVEL, Math.max(CLIFF_JOINT_HALF, down * 1.2));
          inset[i] = w;
          fall[i] = Math.min(w * CLIFF_BEVEL_FALL, down * 0.6);
          batter[i] = Math.min(CLIFF_BATTER, CLIFF_BATTER_MIN + CLIFF_BATTER_PER_UNIT * Math.max(ha - qa, hb - qb), CLIFF_BATTER_SHARE * down);
        } else if (s.bay) {
          kind[i] = EDGE_NONE;
        } else if (up > CLIFF_STEP_MIN) {
          kind[i] = EDGE_BACK;
          inset[i] = CLIFF_LEDGE_BACK;
          joints = true;
        } else if (!(s.plain && q.plain)) {
          kind[i] = EDGE_JOINT;
          // The pair's own roll, so both blocks cut the same joint.
          const open = Math.max(s.reach, q.reach) < CLIFF_JOINT_OPEN_REACH && tileHash(Math.min(s.key, q.key) + 811, Math.max(s.key, q.key) + 1213) < CLIFF_JOINT_OPEN_SHARE;
          inset[i] = open ? CLIFF_JOINT_HALF : CLIFF_JOINT_TIGHT;
          joints = true;
        }
        continue;
      }
      const nx = tag === CLIFF_SIDE_E ? x + 1 : tag === CLIFF_SIDE_W ? x - 1 : x;
      const ny = tag === CLIFF_SIDE_S ? y + 1 : tag === CLIFF_SIDE_N ? y - 1 : y;
      const seen = tag === CLIFF_SIDE_E || tag === CLIFF_SIDE_S;
      const off = nx < 0 || ny < 0 || nx >= width || ny >= height;
      const nt = ny * width + nx;
      // A cliff tile of this level: the block carries on across the line.
      if (!off && mask[nt] !== 0 && (levels[nt] as number) === top) continue;
      // What stands across the line, and how far down a face against it must run.
      let ra: number;
      let rb: number;
      let la: number;
      let lb: number;
      if (off) {
        ra = rb = la = lb = 0;
      } else if (mask[nt] !== 0) {
        ra = rb = (levels[nt] as number) * WORLD_PER_LEVEL;
        la = lb = lowest(nx, ny) * WORLD_PER_LEVEL;
      } else if (isTerrace(surface, nx, ny)) {
        ra = rb = la = lb = (levels[nt] as number) * WORLD_PER_LEVEL;
      } else {
        ra = smoothLevel(surface, ax, az) * WORLD_PER_LEVEL;
        rb = smoothLevel(surface, bx, bz) * WORLD_PER_LEVEL;
        la = ra - CLIFF_FOOT_SINK_LEVELS * WORLD_PER_LEVEL;
        lb = rb - CLIFF_FOOT_SINK_LEVELS * WORLD_PER_LEVEL;
      }
      const down = Math.min(ha - ra, hb - rb);
      if (down > CLIFF_STEP_MIN && !s.bay && seen) {
        kind[i] = EDGE_DROP;
        botA[i] = la;
        botB[i] = lb;
        const w = Math.min(CLIFF_BEVEL, Math.max(CLIFF_JOINT_HALF, down * 1.2));
        inset[i] = w;
        fall[i] = Math.min(w * CLIFF_BEVEL_FALL, down * 0.6);
        batter[i] = Math.min(CLIFF_BATTER, CLIFF_BATTER_MIN + CLIFF_BATTER_PER_UNIT * Math.max(ha - ra, hb - rb), CLIFF_BATTER_SHARE * down);
      } else if (seen && (ha - ra > -CLIFF_STEP_MIN || hb - rb > -CLIFF_STEP_MIN) && (ha - la > EPS || hb - lb > EPS)) {
        // Level with the ground across, or a hair above it: the face that closes the step, and nothing else.
        kind[i] = EDGE_SKIRT;
        botA[i] = la;
        botB[i] = lb;
      } else if (!seen && (Math.min(topY, ra) - ha > EPS || Math.min(topY, rb) - hb > EPS) && (off || mask[nt] === 0)) {
        // A bay's floor too: the plain rock to its west or north draws no face of its own towards it.
        rise[i] = 1;
        botA[i] = Math.min(topY, ra);
        botB[i] = Math.min(topY, rb);
        if (!s.bay && Math.min((botA[i] as number) - ha, (botB[i] as number) - hb) > CLIFF_STEP_MIN) {
          kind[i] = EDGE_BACK;
          inset[i] = CLIFF_LEDGE_BACK;
          joints = true;
        }
      }
    }

    // No cut takes more than `CLIFF_CUT_SHARE` of either edge beside it. Then every cut meets those two edges and no other, two
    // cuts never cross, and the block less its faces' lean is covered exactly: no sliver of a hole between a face and a joint.
    for (let i = 0; i < n; i++) {
      if ((batter[i] as number) <= 0 && (inset[i] as number) <= 0) continue;
      const j = i + 1 === n ? 0 : i + 1;
      const ux = (part.xs[j] as number) - (part.xs[i] as number);
      const uz = (part.zs[j] as number) - (part.zs[i] as number);
      const ul = Math.hypot(ux, uz);
      const before = i === 0 ? n - 1 : i - 1;
      const after = j + 1 === n ? 0 : j + 1;
      let room = 0;
      if (ul > 1e-9) {
        // How far inside the edge's line a corner stands: `(-uz, ux)` points in, in this winding.
        const inside = (v: number): number => (-uz * ((part.xs[v] as number) - (part.xs[i] as number)) + ux * ((part.zs[v] as number) - (part.zs[i] as number))) / ul;
        room = Math.max(0, CLIFF_CUT_SHARE * Math.min(inside(before), inside(after)));
      }
      batter[i] = Math.min(batter[i] as number, room);
      inset[i] = Math.min(inset[i] as number, room - (batter[i] as number));
      fall[i] = Math.min(fall[i] as number, (inset[i] as number) * CLIFF_BEVEL_FALL);
    }

    // Three outlines of the block, each the part's polygon cut back by its edges' own depths: where the faces stand
    // (`q1`: the batter), the top (`q2`: bevels, joints and ledge backs), and the earth under it (`q3`: bevels alone).
    const cut = (depth: (i: number) => number): [number[], number[], number[]] | null => {
      let poly: [number[], number[], number[]] | null = [part.xs.slice(), part.zs.slice(), part.xs.map((_, i) => i)];
      for (let i = 0; i < n && poly !== null; i++) {
        const d = depth(i);
        if (d <= 0) continue;
        const j = i + 1 === n ? 0 : i + 1;
        const ux = (part.xs[j] as number) - (part.xs[i] as number);
        const uz = (part.zs[j] as number) - (part.zs[i] as number);
        const ul = Math.hypot(ux, uz);
        if (ul < 1e-9) continue;
        // Outward of the edge `i -> j` in this winding is `(uz, -ux)`.
        const ox = uz / ul;
        const oz = -ux / ul;
        poly = clip(poly[0], poly[1], poly[2], ox, oz, ox * (part.xs[i] as number) + oz * (part.zs[i] as number) - d, i);
      }
      return poly !== null && area(poly[0], poly[1]) > 1e-7 ? poly : null;
    };
    const drops = kind.includes(EDGE_DROP);
    let q1 = drops ? cut((i) => (kind[i] === EDGE_DROP ? (batter[i] as number) : 0)) : null;
    let q2 = drops || joints ? cut((i) => (kind[i] === EDGE_DROP ? (batter[i] as number) + (inset[i] as number) : (inset[i] as number))) : null;
    // The earth under the top reaches out under the bevels, to the batter line: a bevel and a joint leave a corner between them.
    let q3 = q1;
    // A block too small for its own bevels is drawn sharp: its polygon as it is.
    const edgeOf = (poly: readonly [readonly number[], readonly number[], readonly number[]] | null, i: number): number =>
      poly === null ? -1 : poly[2].indexOf(i);
    let sharp = (drops && (q1 === null || q2 === null)) || (joints && q2 === null);
    for (let i = 0; i < n && !sharp; i++) if (kind[i] === EDGE_DROP && (edgeOf(q1, i) < 0 || edgeOf(q2, i) < 0)) sharp = true;
    if (sharp) {
      q1 = null;
      q2 = null;
      q3 = null;
    }
    const whole: [readonly number[], readonly number[], readonly number[]] = [part.xs, part.zs, part.xs.map((_, i) => i)];
    const topPoly = q2 ?? whole;
    const heightsOf = (poly: readonly [readonly number[], readonly number[], readonly number[]], lower: number): number[] =>
      poly[0].map((px, i) => cliffSeedHeight(c, s, x, y, px, poly[1][i] as number) - lower);
    const tone = byTone[s.tone] as readonly [number, number, number];

    // The earth in the joints, under the top.
    if (!sharp && joints) {
      const under = q3 ?? whole;
      fan(under[0], heightsOf(under, CLIFF_UNDER_LEVELS * WORLD_PER_LEVEL), under[1], colors.earth);
    }
    // Round 4: where the ground beyond a north or west side is lower no face shows, and the top met the ground past it at
    // nearly its own brightness. The top's last `cliffFarRim` tiles there are the darker rock.
    let body: readonly [readonly number[], readonly number[], readonly number[]] | null = topPoly;
    if (!s.bay) {
      for (let side = 0; side < 2 && body !== null; side++) {
        const fx = side === 0 ? x : x - 1;
        const fy = side === 0 ? y - 1 : y;
        if (fx < 0 || fy < 0 || !part.tags.includes(side === 0 ? CLIFF_SIDE_N : CLIFF_SIDE_W)) continue;
        if (top - (levels[fy * width + fx] as number) < CLIFF_MIN_DROP_LEVELS) continue;
        const a = side === 0 ? 0 : 1;
        const b = side === 0 ? 1 : 0;
        const rim = cliffFarRim(x, y, side);
        if (rim <= 0) continue;
        const k = (side === 0 ? y : x) + rim;
        const strip = clip(body[0].slice(), body[1].slice(), body[2].slice(), a, b, k, -9);
        if (strip === null || area(strip[0], strip[1]) <= 1e-7) continue;
        fan(strip[0], heightsOf(strip, 0), strip[1], colors.rim);
        const rest = clip(body[0].slice(), body[1].slice(), body[2].slice(), -a, -b, -k, -9);
        body = rest !== null && area(rest[0], rest[1]) > 1e-7 ? rest : null;
      }
    }
    if (body !== null) fan(body[0], heightsOf(body, 0), body[1], tone);

    const rock = colors.face;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ax = part.xs[i] as number;
      const az = part.zs[i] as number;
      const bx = part.xs[j] as number;
      const bz = part.zs[j] as number;
      if (rise[i] === 1) {
        // Faces into the tile, towards the camera: the winding of an east or a south face.
        face(bx, bz, botB[i] as number, ax, az, botA[i] as number, bx, bz, hs[j] as number, ax, az, hs[i] as number, rock);
        continue;
      }
      if (kind[i] !== EDGE_DROP && kind[i] !== EDGE_SKIRT) continue;
      const ux = bx - ax;
      const uz = bz - az;
      const ul = Math.hypot(ux, uz) || 1;
      const seen = uz / ul - ux / ul > -0.1;
      // Where the face's top stands: on the batter line under a bevel, else on the edge itself.
      let tax = ax;
      let taz = az;
      let tbx = bx;
      let tbz = bz;
      let ta = hs[i] as number;
      let tb = hs[j] as number;
      const e1 = kind[i] === EDGE_DROP ? edgeOf(q1, i) : -1;
      const e2 = kind[i] === EDGE_DROP ? edgeOf(q2, i) : -1;
      if (q1 !== null && q2 !== null && e1 >= 0 && e2 >= 0) {
        const f1 = e1 + 1 === q1[0].length ? 0 : e1 + 1;
        const f2 = e2 + 1 === q2[0].length ? 0 : e2 + 1;
        tax = q1[0][e1] as number;
        taz = q1[1][e1] as number;
        tbx = q1[0][f1] as number;
        tbz = q1[1][f1] as number;
        ta = cliffSeedHeight(c, s, x, y, tax, taz) - (fall[i] as number);
        tb = cliffSeedHeight(c, s, x, y, tbx, tbz) - (fall[i] as number);
        const iax = q2[0][e2] as number;
        const iaz = q2[1][e2] as number;
        const ibx = q2[0][f2] as number;
        const ibz = q2[1][f2] as number;
        // The bevel: from the top's edge out and down to the batter line. The lighter rock: a worn edge is a clean one.
        fan(
          [ibx, iax, tax, tbx],
          [cliffSeedHeight(c, s, x, y, ibx, ibz), cliffSeedHeight(c, s, x, y, iax, iaz), ta, tb],
          [ibz, iaz, taz, tbz],
          colors.face
        );
      }
      if (!seen) continue;
      face(tax, taz, ta, tbx, tbz, tb, ax, az, botA[i] as number, bx, bz, botB[i] as number, rock);
    }
  }
}
