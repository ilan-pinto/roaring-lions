/**
 * GH-3187: a `^` cliff drawn as jointed, bedded limestone and not as a slab.
 *
 * A ridge tile is otherwise one flat quad and a vertical wall (`ground.ts`), so a `^` area reads as a concrete block. With
 * `TerrainInput.cliffs` set (a map whose `land` block says `cliffs: "blocks"`; nothing else sets it), every ridge terrace tile
 * that stands at least one level above one of its eight neighbours is re-cut into BLOCKS.
 *
 * THE SHAPE, and where each part comes from (the reference photographs are listed in the issue's notes, links only):
 *  - Joints. Limestone breaks along joints that run at any angle, into blocks of very different sizes. The blocks here are the
 *    Voronoi cells of seeds scattered over the cliff tiles (`cliffSeeds`): none to three seeds in each quarter of a tile side, so a
 *    few blocks are 1 to 2 m across and many are small, and no joint follows a tile axis. Cells cross the line between two cliff
 *    tiles of one level, so the tile grid does not show in the joints.
 *  - Beds. Neighbouring blocks share bedding planes: a block's level is one of a few ledges above the foot face, chosen by how
 *    far it stands from the drop. That is what keeps the blocks from reading as columns.
 *  - Set-backs. The foot face stands on the blocked tile's own line only at salients. Between them it steps INWARD: by up
 *    to `CLIFF_BAY_MAX` of a tile on a low rock, and in runs of blocks at one of `CLIFF_SETBACKS` on a wall of two levels
 *    or more, so no long wall is one plane. The floor in front of a set-back face is the open ground carried in. The face
 *    never steps outward.
 *  - Ends. Where a wall of two levels or more ends, its last tile stands at its full height (`cliffStands`): an end that
 *    stepped down read as a way up, and the sim has none there.
 *  - Wear. Every block top is tilted a few degrees; an edge above a drop is cut by a bevel wide enough to catch the sun, and the
 *    face under it leans back. A top block near the edge may sit 5 to 15 cm low, so the flat top breaks up towards its edge.
 *  - Earth. Red earth is only what shows in the joints between two blocks of one bed, and at the back of a ledge.
 *
 * WHAT THE PLAYER SEES STILL EQUALS WHAT THE SIM DOES. Each rule is held by `packages/app/src/land-cliffs.test.ts`:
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
 * on a map without the key `groundTileEmitter` never calls in here, so its frame is the same bytes.
 */
import { tileHash } from '../../tile-hash';
import { fbm2 } from './noise';
import { DECOR_RIDGE, DECOR_ROAD, WORLD_PER_LEVEL } from './shared';
import { sameBytes } from './cliff-round';
import { humpAt, isTerrace, smoothLevel, smoothLightNormal, SURFACE_SUBDIVISIONS, type TerrainSurface } from './surface';
import { cliffRoundField } from './cliff-bend';
import { roundFrom, roundShift, roundTo, type RoundField } from './cliff-round';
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
/** The same where the outline curves. A set-back there is a quarter as deep, so a bay's second seed often falls within the seed
 *  gap of the first and is dropped, and the bay runs in to `CLIFF_BAY_REACH`. Two such bays round one corner cut its block loose. */
export const CLIFF_BAY_CORNER_ROUND = 0.75;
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
/** How far behind a leaning face's line the block's side is drawn at each end of the face, in tiles: one and a half times the
 *  most any face leans, so it closes the gap to a neighbour's face however that one leans. */
export const CLIFF_CHEEK_DEPTH = 0.09;
/** How far across a tile line the rock of the tile beyond is read, in tiles. */
export const CLIFF_ACROSS = 1e-4;
/** The bedding planes: the thicknesses of the beds, in levels, from level 0 up and round again (`cliffBedPlane`). */
export const CLIFF_COURSES: readonly number[] = [0.46, 0.3, 0.66, 0.22, 0.52, 0.36];
/** A neighbouring block this much lower, in world units (3.6 cm), makes the edge between them a drop. */
export const CLIFF_STEP_MIN = 0.012;
/** The least step between two bay floors that gets a face, in world units: about a centimetre, under a pixel at any zoom. */
export const CLIFF_FLOOR_STEP_MIN = 0.004;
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
  /** A rim block set a little down (`CLIFF_NOTCH_*`). */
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
  /** The cut is a wind-worn bank (`TerrainInput.cliffsWorn`, THE WORN BANK below). */
  readonly worn: boolean;
  /** GH-3187: the field the drawn tiles are bent by (`TerrainInput.cliffsRound`); null on a map without it. */
  readonly round: RoundField | null;
  /** The set-backs' share of their own depth: less where the outline curves, so the two together stay under half a tile. */
  readonly backShare: number;
  /** 1 on every tile this module draws. */
  readonly mask: Uint8Array;
  /** 1 on every bench step the budget left plain (`CLIFF_BUDGET_TRIANGLES`); null on a map that fits it, which is most. */
  readonly spared: Uint8Array | null;
  readonly levels: Uint8Array;
  readonly surface: TerrainSurface;
  /** Each tile's seeds before the guards its neighbours' bays add (`cliffSeeds`), and after. */
  readonly raw: Map<number, readonly CliffSeed[]>;
  readonly seeds: Map<number, readonly CliffSeed[]>;
  readonly tiles: Map<number, CliffTile>;
  /** Each drop line's run of face seeds, walked once (`cliffLine`). */
  readonly lines: Map<number, CliffLine>;
  /** Whether a ledge is too thin to stand as one (`cliffThin`). */
  readonly thin: Map<CliffSeed, boolean>;
  /** Whether a thin ledge is part of the top (`cliffSliver`). */
  readonly slivers: Map<CliffSeed, boolean>;
  /** Each raw seed's level once no ledge lies in a pit (`cliffSettled`). */
  readonly settled: Map<CliffSeed, number[]>;
  /** What `cliffSettled` reads round each seed (`cliffWalk`). */
  readonly walks: Map<CliffSeed, CliffWalk | null>;
  /** A tile's seeds as rolled, guards and all (`cliffRolledSeeds`). */
  readonly rolled: Map<number, readonly CliffSeed[]>;
  /** The rolled seeds of a tile and of the cut tiles of its level round it, for `cliffSettled`'s walk. */
  readonly around: Map<number, readonly CliffSeed[]>;
}

/** One seed of a drop line's run: where it stands along the line, the gap to the next, and how far its face is set back. */
export interface CliffLineSeed {
  readonly at: number;
  readonly gap: number;
  readonly narrow: boolean;
  readonly key: number;
  readonly back: number;
}
export type CliffLine = readonly CliffLineSeed[];

/** The colours a cliff tile is drawn in, as unit RGB triples the caller resolved from palette keys. */
export interface CliffColors {
  readonly top: readonly [number, number, number];
  readonly tread: readonly [number, number, number];
  readonly treadLit: readonly [number, number, number];
  readonly earth: readonly [number, number, number];
  readonly scree: readonly [number, number, number];
  /** Every face and every bevel, one tone (the top's own), so light and shade separate the blocks and no palette step does. */
  readonly face: readonly [number, number, number];
  /** The strip along a top's north and west edge where the ground beyond is lower (`cliffFarRim`). */
  readonly rim: readonly [number, number, number];
  /** THE WORN BANK's bay floor: the open ground's own tone, so the sand runs up to the rock and no earth lies at its foot. */
  readonly floor: readonly [number, number, number];
}

/**
 * The cliff tiles of a build, or null when the map does not cut its cliffs, is flat or has no cliff. A cliff tile is a ridge
 * TERRACE (so a crown summit, which draws as a dome, is never one) with one of its eight neighbours on the map at least
 * `CLIFF_MIN_DROP_LEVELS` below it.
 */
export function cliffContext(input: TerrainInput, surface: TerrainSurface): CliffContext | null {
  if (input.cliffs !== true || surface.flat || surface.levels === null || input.decor === null) return null;
  const { width, height } = input;
  const levels = surface.levels;
  const mask = new Uint8Array(width * height);
  const worn = input.cliffsWorn === true;
  let any = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if (input.decor[t] !== DECOR_RIDGE || !isTerrace(surface, x, y)) continue;
      // THE WORN BANK stops one tile short of the map's border (GH-3390). A bank that runs off the map ended there in a
      // face towards nothing: set back, in slabs, with a dark streak down each gap (the manager, from the picture of
      // deir_amun_3's east end, 30 Dec 2026). A border tile is left the plain terrace every map without the block draws,
      // one straight cut flush with the map's own edge, and the worn shape starts on the tile inside it.
      if (worn && (x === 0 || y === 0 || x === width - 1 || y === height - 1)) continue;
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
  if (!any) return null;
  const spared = keptSpare(input, mask, levels);
  const round = cliffRoundField(input, surface);
  return { width, height, worn, round, backShare: round === null ? 1 : CLIFF_ROUND_BACK_SHARE, mask, spared, levels, surface, ...cliffCut(width, height, worn, round !== null, mask, levels) };
}

/** The last map's plain steps (THE BUDGET, below), all they were read from, and the mask with them taken out. */
let SPARE: { width: number; height: number; decor: Uint8Array; mask: Uint8Array; levels: Uint8Array; spared: Uint8Array | null; cut: Uint8Array } | null = null;

/**
 * `cliffSpare`, kept from one call to the next (GH-3348). It walks the whole map and reads its symbols, its levels and its
 * standing rock alone, which no building's fall changes; and a fall asks for it once each for the ground, the marks and the
 * plants, all in one frame. Compared by CONTENT: another map, or another relief on the same rock, is worked out afresh. A new
 * reader of anything else in `cliffSpare` must join the comparison.
 */
function keptSpare(input: TerrainInput, mask: Uint8Array, levels: Uint8Array): Uint8Array | null {
  const { width, height } = input;
  const decor = input.decor as Uint8Array;
  const had = SPARE;
  if (had !== null && had.width === width && had.height === height && sameBytes(had.decor, decor) && sameBytes(had.mask, mask) && sameBytes(had.levels, levels)) {
    mask.set(had.cut);
    return had.spared;
  }
  const whole = mask.slice();
  const spared = cliffSpare(input, mask, levels);
  SPARE = { width, height, decor: decor.slice(), mask: whole, levels: levels.slice(), spared, cut: mask.slice() };
  return spared;
}

/** The blocks a map's rock is cut into: everything in a `CliffContext` that is worked out once and kept. */
type CliffCut = Pick<CliffContext, 'raw' | 'seeds' | 'tiles' | 'lines' | 'thin' | 'slivers' | 'settled' | 'walks' | 'rolled' | 'around'>;

/** The last cut, and all it was made from. */
let CUT: { width: number; height: number; worn: boolean; round: boolean; mask: Uint8Array; levels: Uint8Array; cut: CliffCut } | null = null;

/**
 * The blocks read the rock's own tiles, the levels, and which of the looks is on, and nothing else: not the open ground, not a
 * building. So the ground, the plants and the renderer's marks share one cut, and a building that falls cuts no rock again
 * (GH-3187). A new reader of anything else in here must join the comparison below; `terrain-splice.test.ts` holds a rebuild with
 * the cut kept to a build without it, byte for byte.
 */
function cliffCut(width: number, height: number, worn: boolean, round: boolean, mask: Uint8Array, levels: Uint8Array): CliffCut {
  if (CUT === null || CUT.width !== width || CUT.height !== height || CUT.worn !== worn || CUT.round !== round || !sameBytes(CUT.mask, mask) || !sameBytes(CUT.levels, levels)) {
    CUT = { width, height, worn, round, mask: mask.slice(), levels: levels.slice(), cut: { raw: new Map(), seeds: new Map(), tiles: new Map(), lines: new Map(), thin: new Map(), slivers: new Map(), settled: new Map(), walks: new Map(), rolled: new Map(), around: new Map() } };
  }
  return CUT.cut;
}

/** Forget the kept cut and the kept plain steps: for a test that builds a map both with and without them. */
export function forgetCliffCut(): void {
  CUT = null;
  SPARE = null;
}

/**
 * THE BUDGET (GH-3389). Cutting a map's cliffs may add `CLIFF_BUDGET_TRIANGLES` to its ground and no more. A ridge that is
 * one long wall fits with room to spare (the four Tel Marum maps add 9,000 to 45,000). A ridge that is a broad stepped
 * massif does not: Qarn Hadid II has 466 cliff tiles, and 292 of them are BENCH STEPS, a tile of the rock one level over
 * rock on every side that is lower, never over open ground. Cut, they added 48,000 of that map's 67,705 triangles.
 *
 * So a map is costed before it is cut, each cliff tile at its kind's price (`CLIFF_COST_*`: what such a tile adds, measured
 * on the twelve maps that carry the block, taken high). A map that fits is cut whole, exactly as it was before this rule.
 * A map that does not fit leaves bench steps plain, a kind at a time, until it does:
 *
 *   1. the benches whose drop faces north or west, the deepest in the rock first. The camera looks from the south-east
 *      and never sees those faces; plain, such a step is the straight terrace every map without the block draws, a
 *      quarter of a level's shadow on rock of its own tone;
 *   2. then the benches with a face the camera does see, the deepest first, and never one within `CLIFF_SPARE_SEEN_DEPTH`
 *      tiles of ground that is not rock: the steps a unit stands beside stay cut.
 *
 * "Deep" is the tile's distance, counted in tiles with diagonals, to the nearest tile that is not ridge rock. A whole depth
 * is taken at a time, so no line of the massif is half cut. A tile over open ground is never left plain: a map whose
 * walls alone do not fit is over the budget and `land-hills.test.ts` says so.
 *
 * Reads the map's own symbols and levels alone, which no running mission changes, so every caller agrees on the tiles
 * (`ground.ts`, `scatter.ts`, `decor-place.ts`, the renderer's marks).
 */
export const CLIFF_BUDGET_TRIANGLES = 60000;
/** A cliff tile with a drop across its east or south side: the largest drop round it is one level, or more. */
export const CLIFF_COST_SEEN_LOW = 225;
export const CLIFF_COST_SEEN_TALL = 145;
/** A cliff tile whose drops are all across its north or west side, or across a corner. */
export const CLIFF_COST_FAR_LOW = 145;
export const CLIFF_COST_FAR_TALL = 100;
export const CLIFF_SPARE_SEEN_DEPTH = 2;

/** What `cliffSpare` reads of each cliff tile. */
interface CliffKind {
  readonly seen: boolean;
  readonly low: boolean;
  readonly bench: boolean;
}

function cliffKind(input: TerrainInput, levels: Uint8Array, x: number, y: number): CliffKind {
  const { width, height } = input;
  const decor = input.decor as Uint8Array;
  const top = levels[y * width + x] as number;
  let seen = false;
  let most = 0;
  let bench = true;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const drop = top - (levels[ny * width + nx] as number);
      if (drop < CLIFF_MIN_DROP_LEVELS) continue;
      if (drop > most) most = drop;
      if (decor[ny * width + nx] !== DECOR_RIDGE) bench = false;
      if ((dx === 1 && dy === 0) || (dx === 0 && dy === 1)) seen = true;
    }
  }
  return { seen, low: most <= 1, bench: bench && most <= 1 };
}

/** The estimate `cliffSpare` holds to the budget: every cliff tile of `mask` at its kind's price. */
export function cliffCost(input: TerrainInput, mask: Uint8Array, levels: Uint8Array): number {
  const { width, height } = input;
  let cost = 0;
  for (let t = 0; t < width * height; t++) {
    if (mask[t] === 0) continue;
    const k = cliffKind(input, levels, t % width, Math.floor(t / width));
    cost += k.seen ? (k.low ? CLIFF_COST_SEEN_LOW : CLIFF_COST_SEEN_TALL) : k.low ? CLIFF_COST_FAR_LOW : CLIFF_COST_FAR_TALL;
  }
  return cost;
}

/** Takes the bench steps a map cannot afford out of `mask` (see THE BUDGET) and returns them, or null when it took none. */
function cliffSpare(input: TerrainInput, mask: Uint8Array, levels: Uint8Array): Uint8Array | null {
  let cost = cliffCost(input, mask, levels);
  if (cost <= CLIFF_BUDGET_TRIANGLES) return null;
  const { width, height } = input;
  const decor = input.decor as Uint8Array;
  // Each tile's distance to the nearest tile that is not ridge rock, diagonals counting one: a walk outward from them all.
  const depth = new Int32Array(width * height).fill(-1);
  let ring: number[] = [];
  for (let t = 0; t < width * height; t++) {
    if (decor[t] !== DECOR_RIDGE) {
      depth[t] = 0;
      ring.push(t);
    }
  }
  let deepest = 0;
  while (ring.length > 0) {
    const next: number[] = [];
    for (const t of ring) {
      const x = t % width;
      const y = (t - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (depth[n] !== -1) continue;
          depth[n] = (depth[t] as number) + 1;
          deepest = depth[n] as number;
          next.push(n);
        }
      }
    }
    ring = next;
  }
  const spared = new Uint8Array(width * height);
  let any = false;
  for (const seen of [false, true]) {
    for (let d = deepest; d >= (seen ? CLIFF_SPARE_SEEN_DEPTH : 1) && cost > CLIFF_BUDGET_TRIANGLES; d--) {
      for (let t = 0; t < width * height; t++) {
        if (mask[t] === 0 || depth[t] !== d) continue;
        const k = cliffKind(input, levels, t % width, Math.floor(t / width));
        if (!k.bench || k.seen !== seen) continue;
        mask[t] = 0;
        spared[t] = 1;
        any = true;
        cost -= seen ? CLIFF_COST_SEEN_LOW : CLIFF_COST_FAR_LOW;
      }
    }
  }
  return any ? spared : null;
}

/**
 * A rock summit drawn smooth (`crown.ts`: a small `^` cluster on a mound) is not cut into blocks, so cutting the cliffs gives
 * it no edge of its own: its rock tone stopped on the tile line, a grey sheet laid over the sand (a map without the key
 * still draws that line). The marsh shoreline's cure (`shoreline.ts`), with the summit in the marsh's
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

/** Is tile `ti` a rock summit drawn smooth: a ridge tile the draw mask does not terrace? Not a hump: a hump carries its own
 *  tone, earth low down and rock toward its crest (`surface.ts` `humpRockAt`), and lays none on the ground beside it. */
function smoothRock(input: TerrainInput, surface: TerrainSurface, x: number, y: number): boolean {
  return input.decor !== null && input.decor[y * input.width + x] === DECOR_RIDGE && !isTerrace(surface, x, y) && !humpAt(surface, x, y);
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
 * HOW THE BLOCKS ARE LAID OUT ALONG A WALL. Four rules, each from a fault seen in a frame of the game.
 *  - WIDTHS. The seeds along a face are set in runs (`CLIFF_RUN_*`): a run of narrow gaps, 0.3 to 0.6 m, then a run of wide
 *    ones, 1.4 to 2.9 m, walked along the WHOLE drop line from the map's edge, so a block does not end at a tile line. Three
 *    even slots a tile gave blocks of a metre each, a row of books. Measured on Tel Marum's tall walls: 0.3 m to 2.5 m, one
 *    in twenty over 2 m.
 *  - BEDS. A ledge's height is the bedding plane nearest it (`cliffBedPlane`): the planes the beds part on, at the same
 *    heights all over the map. A stretch's foot face is one height for `CLIFF_BED_STRETCH_TILES` along the wall, and a ledge's
 *    top is level, so the tops along a stretch stand at two or three heights and the rock reads as layered.
 *  - STANDING AND COLLAPSED. Here and there a stretch of a wall has collapsed (`cliffCollapsed`: one cell of
 *    `CLIFF_COLLAPSE_TILES` with standing rock on both sides of it; never a wall's end, and never within `CLIFF_END_HOLD`
 *    of a standing one). There the
 *    foot face is the least the outline allows, the ledges climb back over `CLIFF_BAND_BROKEN` of a tile, one bed more, the
 *    top behind them is worn, and the fallen stone is heaped at the foot (`decor-place.ts`). Everywhere else the wall
 *    stands: one tall face of `CLIFF_STEEP_FACE_MIN` to `CLIFF_STEEP_FACE_MAX` of the drop, one level ledge on it at one
 *    height for `CLIFF_BED_STRETCH_TILES`, a plain top behind, and wide blocks. A drop of under two levels never collapses:
 *    a low rock must not read as a stair.
 *  - THE RIM. `CLIFF_NOTCH_SHARE` of the top blocks within `CLIFF_NOTCH_BEHIND` of the back of the ledges of a drop of two
 *    levels or more sit `CLIFF_NOTCH_MIN_LEVELS` to `CLIFF_NOTCH_MAX_LEVELS` down: a shallow notch in the rim. Never in
 *    the back row, which meets the plain rock behind.
 * (Level ledges running the length of a wall were tried instead; in the game that read as a kerb of poured concrete.)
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
/** The rim's notches. A notch's top lies this far under the tile's, in levels: 17 to 28 cm. (A bed or two down, 0.35 to
 *  0.7 m, was tried: with top blocks on three sides such a notch took neither the sun nor the sky, and from near it drew
 *  as a black hole in the rim.) One with taller rock between it and the drop is a pit, and is filled (`cliffSettled`). */
export const CLIFF_NOTCH_SHARE = 0.3;
export const CLIFF_NOTCH_BEHIND = 0.25;
export const CLIFF_NOTCH_MIN_LEVELS = 0.22;
export const CLIFF_NOTCH_MAX_LEVELS = 0.36;
/** What lies in a joint and at the back of a ledge: the theme's earth this far toward its rock (`ground.ts`). */
export const CLIFF_EARTH_ROCK = 0.5;
/**
 * TONE AND GRAIN: one tone family for the faces, a strong grain, no painted bed lines, and a slightly darker line along the
 * far rim.
 *
 * A face's rock image is laid `CLIFF_GRAIN_ALONG` times as fine along the wall as the ground's and `CLIFF_GRAIN_UP` times as
 * fine up it, so its grain shows at play zoom and runs in level streaks, as bedded stone does. No bed line is painted.
 * On a drop of `CLIFF_BAY_TALL_DROP` levels or more the face is set back in runs (`CLIFF_SETBACKS`, below) and not in single
 * bays: a bay between two near seeds was a slot down to the ground between two tall blocks, the gap between books, and a
 * wall with no step at all was one flat plane, a poured retaining wall.
 * A collapsed stretch's first face stands `CLIFF_BROKEN_FACE_MIN_LEVELS` at least (1 m), so its lowest ledge never reads as a
 * step a man could take. A cut block's top is the top's own tone or the darker rock, never a lighter slab (those read as new
 * paving): the darker rock lies in patches `CLIFF_LEDGE_DARK_PATCH` tiles across, on `CLIFF_LEDGE_DARK_SHARE` of them, so
 * neighbouring slabs share it.
 */
export const CLIFF_GRAIN_ALONG = 2;
export const CLIFF_GRAIN_UP = 5;
export const CLIFF_BAY_TALL_DROP = 2;
export const CLIFF_BROKEN_FACE_MIN_LEVELS = 1.3;
export const CLIFF_LEDGE_DARK_SHARE = 0.3;
export const CLIFF_LEDGE_DARK_PATCH = 0.8;
/** The far rim: how wide the darker strip is along a top's unseen (north or west) edge, in tiles: one width a tile side,
 *  `CLIFF_FAR_RIM_MIN`..`CLIFF_FAR_RIM_MAX`, and none on `CLIFF_FAR_RIM_GAP` of the sides, so the band is not a ruled stripe. */
export const CLIFF_FAR_RIM_MIN = 0.1;
export const CLIFF_FAR_RIM_MAX = 0.35;
export const CLIFF_FAR_RIM_GAP = 0.15;

/** The far rim's width on tile `(x, y)`'s north (`flank` 0) or west (1) side, in tiles: 0 where the band is broken. */
export function cliffFarRim(x: number, y: number, flank: number): number {
  if (tileHash(x * 2 + flank + 41011, y + 41113) < CLIFF_FAR_RIM_GAP) return 0;
  return CLIFF_FAR_RIM_MIN + (CLIFF_FAR_RIM_MAX - CLIFF_FAR_RIM_MIN) * tileHash(x * 2 + flank + 41201, y + 41299);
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
  if (cliffEnd(c, x, y)) return false;
  // Nor beside a standing end: the blocks within `CLIFF_END_MARGIN` of it stand with it (`cliffSeedAt`), and their cells
  // reach a block's width further.
  const f = dy === 0 ? pz - y : px - x;
  for (const step of [-1, 1]) {
    if (step < 0 ? f >= CLIFF_END_HOLD : f <= 1 - CLIFF_END_HOLD) continue;
    const nx = dy === 0 ? x : x + step;
    const ny = dy === 0 ? y + step : y;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
    const nt = ny * c.width + nx;
    if (c.mask[nt] !== 0 && (c.levels[nt] as number) === (c.levels[y * c.width + x] as number) && cliffStands(c, nx, ny)) return false;
  }
  return dy === 0 ? cliffCollapseAt(pz, dx > 0 ? x + 1 : x) : cliffCollapseAt(px, (dy > 0 ? y + 1 : y) + 7919);
}

/**
 * How much fallen stone lies under the face of tile `(x, y)` towards `(dx, dy)` at `(px, pz)`: 0 under a steep stretch, and
 * under a collapse `CLIFF_HEAP_ENDS` at its ends rising to 1 in its middle. A wall's end stands (`cliffStands`), so none.
 */
export function cliffCollapseHeap(c: CliffContext, x: number, y: number, dx: number, dy: number, px: number, pz: number): number {
  if (dx !== 0 && dy !== 0) return 0;
  if ((c.levels[y * c.width + x] as number) - (c.levels[(y + dy) * c.width + x + dx] as number) < 2) return 0;
  if (!cliffCollapsed(c, x, y, dx, dy, px, pz)) return 0;
  const middle = dy === 0 ? (cliffCollapseAt(pz, dx > 0 ? x + 1 : x) ? cliffCollapseMiddle(pz, dx > 0 ? x + 1 : x) : 0) : cliffCollapseAt(px, (dy > 0 ? y + 1 : y) + 7919) ? cliffCollapseMiddle(px, (dy > 0 ? y + 1 : y) + 7919) : 0;
  return CLIFF_HEAP_ENDS + (1 - CLIFF_HEAP_ENDS) * middle;
}

/** A wall's end stands at its full height where one of its two meeting drops is this many levels or more. */
export const CLIFF_END_STANDS_DROP = 2;
/** How far into the cliff tile beside a standing end its blocks stand too, in tiles. */
export const CLIFF_END_MARGIN = 0.25;
/** And how far into that tile the wall never collapses: the margin and the reach of its blocks' own cells. */
export const CLIFF_END_HOLD = 0.5;
/** The end tile's fence: seeds a side along each line it shares with a cliff tile of its level, and how far in they stand. */
export const CLIFF_END_FENCE_SEEDS = 5;
export const CLIFF_END_FENCE_MIN = 0.05;
export const CLIFF_END_FENCE_MAX = 0.1;

/** Whether cliff tile `(x, y)` is a wall's end that stands: it drops on two sides that meet, one of them by two levels or more. */
export function cliffStands(c: CliffContext, x: number, y: number): boolean {
  if (!cliffEnd(c, x, y)) return false;
  const top = c.levels[y * c.width + x] as number;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
    if (top - (c.levels[ny * c.width + nx] as number) >= CLIFF_END_STANDS_DROP) return true;
  }
  return false;
}
/** The share of a drop the first face stands at or over for the wall to read as standing: no heap lies under it. */
export const CLIFF_HELD_SHARE = 0.7;

/**
 * Whether the face of tile `(x, y)` towards `(dx, dy)` is HELD UP by lower ground round the corner. The outline rule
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

/**
 * THE WORN BANK (GH-3389, `land.cliffs: "worn"`; made for the coastal plain's sandstone, which the wind rounds and which
 * does not break into jointed blocks). The SAME cut as the blocks: the same seeds, the same cells, the same guards (nothing
 * outside the blocked tile, nothing above its level, a first face a man cannot step up), so every rule of this file holds
 * for it, and it draws fewer triangles than the blocks do. What differs, each behind `CliffContext.worn`:
 *  - No joints and no blocks. Every top block lies on its tile's level with no tilt, no notch and no worn-down neighbour,
 *    and every one is drawn sharp, so no joint is cut between two (a joint is a cut into a block's own outline, and a
 *    sharp block has none): the top is one sheet to its brow. No stretch of the face is a narrow crack.
 *  - Few bed planes. The first face is the same share of the drop everywhere (`CLIFF_WORN_BED`), where the blocks roll it
 *    anew every four tiles: the ledges under one height of wall lie on four planes at the most across a whole map (the
 *    blocks' on up to 24), so a ledge reads as a bedding line. (Which bed a block lies on, and how wide a ledge is, are
 *    the blocks' own rolls still: making them smooth changed nothing that could be measured, so it was not kept.)
 *  - A wandering face. A set-back is a smooth wander along the wall (`cliffWander`), each stretch of face at its own
 *    depth, not runs of blocks at four depths; a low rock's bay wanders the same way, from nothing.
 *  - A rounded brow, in the LIGHT. No bevel is cut and no face leans: every block is drawn sharp. (Two other brows were
 *    built and looked at in the preview. A bevel half a metre wide that fell stood as a row of teeth and holes where two
 *    cells' faces part. The same strip kept level was held by the room rule to 15 cm on most blocks, the blocks' own
 *    bevel, and read as a ruled line.) The corners of a top that lie on a drop, and the head of the face under them,
 *    carry one normal, half-way from straight up to the face's own (`browNormal`); the light turns over the edge across
 *    the block's own width, 0.3 to 1.5 m, and the edge is no line.
 *  - No vertical creases. A face's normal is turned most of the way (`CLIFF_WORN_FLOW`) to the bank's own outward
 *    direction at that point (`flow` in `pushCliffTile`), so two cells' faces that meet at an angle are lit nearly alike.
 */
export const CLIFF_WORN_FLOW = 0.7;
/** A drop line turns a face's normal within this many tiles of it; under a tile, so a line of the next tile turns nothing here. */
export const CLIFF_WORN_FLOW_REACH = 0.75;
/** The deepest set-back of a worn face, the share of the wander's range that is no set-back at all, and its period in tiles. */
export const CLIFF_WORN_BACK_MAX = 0.3;
export const CLIFF_WORN_BACK_NONE = 0.3;
export const CLIFF_WORN_BACK_PERIOD = 2.2;
/** The one first-face roll of every worn wall, where the blocks roll one every four tiles. */
export const CLIFF_WORN_BED = 0.5;
/**
 * THE WORN BANK's stones (`pushCliffStones`). Two uses, one shape, in the theme's rock (`CliffColors.tread`):
 *  - an edge a player can see where there is no drop. Where a rock tile meets open ground of its own level there is no face
 *    and no shadow, only a faint step of tone, and nothing says the tile is blocked. A broken line of low stones lies on
 *    the rock tile's side of that edge: one run to a tile's side, `RUN_MIN` to `RUN_MAX` of a tile long and `RUN_END` or
 *    more from each end of the side (so two runs are never nearer than twice that), each stone `STONE_LENGTH` long or so,
 *    `IN_MIN` to `IN_MAX` in from the edge, `RISE_MIN` to `RISE` of a level high (8 to 19 cm).
 *  - a few fallen stones at the foot, where the blocks lay a strip of earth: on one bay floor in `FOOT_SHARE`.
 * Nothing here is read by the sim: a stone is a picture of an edge the grid already has.
 */
export const CLIFF_WORN_STONE_RISE = 0.25;
export const CLIFF_WORN_STONE_RISE_MIN = 0.1;
export const CLIFF_WORN_STONE_IN_MIN = 0.15;
export const CLIFF_WORN_STONE_IN_MAX = 0.35;
/** A rock one tile thick, open at its own level on both sides: its two lines lie this far in at the most, so they read as
 *  stones strewn over a low rock and not as a ring of them round a square. */
export const CLIFF_WORN_STONE_IN_THIN = 0.5;
export const CLIFF_WORN_STONE_RUN_MIN = 0.3;
export const CLIFF_WORN_STONE_RUN_MAX = 0.8;
export const CLIFF_WORN_STONE_RUN_END = 0.1;
export const CLIFF_WORN_STONE_LENGTH = 0.2;
/** A stone's half-width across its line, in tiles, at the most; and how far its foot is sunk under what it lies on. */
export const CLIFF_WORN_STONE_ACROSS = 0.11;
export const CLIFF_WORN_STONE_SUNK = 0.01;
export const CLIFF_WORN_FOOT_SHARE = 0.3;
/** A fallen stone's half-length at the most and the least worth drawing, in tiles. */
export const CLIFF_WORN_FOOT_MAX = 0.1;
export const CLIFF_WORN_FOOT_MIN = 0.04;

/** A smooth roll in 0..1 along a line `b`: the tile hash at whole steps of `v`, eased between them. */
export function cliffWander(v: number, b: number): number {
  const i = Math.floor(v);
  const f = v - i;
  const u = f * f * (3 - 2 * f);
  return tileHash(i, b) * (1 - u) + tileHash(i + 1, b) * u;
}

/** How deep the bay is at `along` on the edge `line`, in tiles: 0 on a salient. `worn`: a smooth wander, from nothing. */
export function cliffBayDepth(along: number, line: number, worn = false): number {
  if (worn) {
    const w = cliffWander(along / CLIFF_WORN_BACK_PERIOD + 3301, line + 947);
    return w < CLIFF_BAY_NONE ? 0 : (CLIFF_BAY_MAX * (w - CLIFF_BAY_NONE)) / (1 - CLIFF_BAY_NONE);
  }
  const r = tileHash(Math.floor(along * CLIFF_BAY_STRETCHES_PER_TILE) + 3301, line + 947);
  if (r < CLIFF_BAY_NONE) return 0;
  return CLIFF_BAY_MIN + ((CLIFF_BAY_MAX - CLIFF_BAY_MIN) * (r - CLIFF_BAY_NONE)) / (1 - CLIFF_BAY_NONE);
}

/**
 * The bay of tile `(x, y)`'s side `(dx, dy)` at `along` on its line: `cliffBayDepth`, and none within `CLIFF_BAY_CORNER` (`CLIFF_BAY_CORNER_ROUND`) of a
 * corner whose other side drops too. A bay's floor there ran round the corner behind the other face, a low step in a blocked
 * tile. (A diagonal has no bay: `cliffSeedAt` only reads its depth to start the ledges.)
 */
export function cliffBayAt(c: CliffContext, x: number, y: number, dx: number, dy: number, along: number, line: number): number {
  if (dx !== 0 && dy !== 0) return cliffBayDepth(along, line);
  const top = c.levels[y * c.width + x] as number;
  const drops = (nx: number, ny: number): boolean => nx >= 0 && ny >= 0 && nx < c.width && ny < c.height && top - (c.levels[ny * c.width + nx] as number) >= CLIFF_MIN_DROP_LEVELS;
  const f = along - Math.floor(along);
  const corner = c.round === null ? CLIFF_BAY_CORNER : CLIFF_BAY_CORNER_ROUND;
  if (f < corner && (dy === 0 ? drops(x, y - 1) : drops(x - 1, y))) return 0;
  if (f > 1 - corner && (dy === 0 ? drops(x, y + 1) : drops(x + 1, y))) return 0;
  // A wall of two levels or more: its face is set back in runs (`cliffLine`).
  if (top - (c.levels[(y + dy) * c.width + x + dx] as number) >= CLIFF_BAY_TALL_DROP) return cliffSetBackAt(c, dy === 0 ? x : y, dx, dy, along);
  return cliffBayDepth(along, line, c.worn) * c.backShare;
}

/**
 * THE SET-BACK (GH-3187, the long straight stretch). With every tall face on its tile's own line, and a bay only every two
 * tiles, a long wall read as one ruled plane. So the face of a wall of two levels or
 * more is set back INTO the blocked tile in runs: `CLIFF_SETBACK_RUN_MIN` to `CLIFF_SETBACK_RUN_MAX` blocks share one depth
 * of `CLIFF_SETBACKS`, a run is never longer than `CLIFF_SETBACK_RUN_TILES`, and two runs side by side never share a depth
 * (the least step between two of them is 0.11 of a tile, 0.33 m). A run on the line itself is a salient of one or two
 * blocks. Nothing is ever set OUT over the open tile, and the floor in front of a set-back face is the bay's: ground, within
 * `CLIFF_BAY_REACH` of the line.
 */
export const CLIFF_SETBACKS: readonly number[] = [0, 0.13, 0.24, 0.35];
/** GH-3187: where the outline curves (`cliff-round.ts`), a set-back is this share of its depth. */
export const CLIFF_ROUND_BACK_SHARE = 0.25;
/** The same for a worn bank's wandering face: it is all the shape that bank has, so it keeps half. */
export const CLIFF_ROUND_WORN_SHARE = 0.5;
export const CLIFF_SETBACK_RUN_MIN = 2;
export const CLIFF_SETBACK_RUN_MAX = 5;
export const CLIFF_SETBACK_SALIENT_MAX = 2;
export const CLIFF_SETBACK_RUN_TILES = 1.8;
/** A run shorter than this goes on past its count: a set-back between two salients is never a slot. */
export const CLIFF_SETBACK_RUN_LEAST = 0.5;

/**
 * The run of face seeds along one drop line, walked ONCE from the map's edge: narrow gaps, then wide ones (`CLIFF_RUN_*`), so
 * a block's width does not end at a tile line, and each seed's set-back. `fixed` is the column (a west or east face) or the
 * row (a north or south face) of the rock's own tiles; the line is that tile row's side towards `(dx, dy)`.
 */
export function cliffLine(c: CliffContext, fixed: number, dx: number, dy: number): CliffLine {
  const id = fixed * 4 + (dy === 0 ? 0 : 2) + (dx + dy > 0 ? 0 : 1);
  const cached = c.lines.get(id);
  if (cached !== undefined) return cached;
  const line = dy === 0 ? (dx > 0 ? fixed + 1 : fixed) : (dy > 0 ? fixed + 1 : fixed) + 7919;
  const lineKey = 100_000_003 + line * 4096;
  const length = dy === 0 ? c.height : c.width;
  /** The drop of the rock tile at `where` on the line towards the foot, in levels: 0 where there is no cliff tile. */
  const dropAt = (where: number): number => {
    const q = Math.floor(where);
    const tx = dy === 0 ? fixed : q;
    const ty = dy === 0 ? q : fixed;
    if (tx < 0 || ty < 0 || tx >= c.width || ty >= c.height || tx + dx < 0 || ty + dy < 0 || tx + dx >= c.width || ty + dy >= c.height) return 0;
    if (c.mask[ty * c.width + tx] === 0) return 0;
    return (c.levels[ty * c.width + tx] as number) - (c.levels[(ty + dy) * c.width + tx + dx] as number);
  };
  // Whether the face at `where` is a steep one of two levels or more.
  const steepAt = (where: number): boolean => {
    if (dropAt(where) < 2) return false;
    const q = Math.floor(where);
    const tx = dy === 0 ? fixed : q;
    const ty = dy === 0 ? q : fixed;
    return !cliffCollapsed(c, tx, ty, dx, dy, dy === 0 ? tx + 0.5 : where, dy === 0 ? where : ty + 0.5);
  };
  const out: CliffLineSeed[] = [];
  let narrow = tileHash(lineKey + 5, 6701) < CLIFF_RUN_NARROW_START;
  let at = 0.5 * tileHash(lineKey + 7, 6803);
  // The set-back run in hand: which depth, how many blocks it still takes, and how long it has grown.
  let depth = -1;
  let left = 0;
  let grown = 0;
  for (let k = 0; k < CLIFF_RUN_MAX_SEEDS && at < length; k++) {
    const key = lineKey + k * 2;
    if (tileHash(key + 61, 6907) >= CLIFF_RUN_KEEP) narrow = !narrow;
    // A steep face is cut by few cracks.
    if (steepAt(at)) narrow = tileHash(key + 63, 6911) < CLIFF_STEEP_NARROW;
    // A worn bank has no cracks: every stretch of its face is a wide one.
    if (c.worn) narrow = false;
    const g = tileHash(key + 67, 6421);
    const gap = narrow ? CLIFF_RUN_NARROW_MIN + (CLIFF_RUN_NARROW_MAX - CLIFF_RUN_NARROW_MIN) * g : CLIFF_RUN_WIDE_MIN + (CLIFF_RUN_WIDE_MAX - CLIFF_RUN_WIDE_MIN) * g;
    let back = 0;
    if (dropAt(at) < CLIFF_BAY_TALL_DROP) {
      // Off the tall wall the run ends: the next tall stretch starts one of its own, set back (a short wall whose one
      // run stood on the line was a plain box).
      left = 0;
      grown = CLIFF_SETBACK_RUN_TILES;
      depth = 0;
    } else {
      if ((left <= 0 && grown >= CLIFF_SETBACK_RUN_LEAST) || (grown > 0 && grown + gap > CLIFF_SETBACK_RUN_TILES) || depth < 0) {
        // Any depth but the last run's.
        const n = CLIFF_SETBACKS.length;
        depth = depth < 0 ? 1 + Math.floor(tileHash(key + 71, 6521) * (n - 1)) : (depth + 1 + Math.floor(tileHash(key + 71, 6521) * (n - 1))) % n;
        const most = depth === 0 ? CLIFF_SETBACK_SALIENT_MAX : CLIFF_SETBACK_RUN_MAX;
        const least = depth === 0 ? 1 : CLIFF_SETBACK_RUN_MIN;
        left = least + Math.floor(tileHash(key + 73, 6619) * (most - least + 1));
        grown = 0;
      }
      back = (CLIFF_SETBACKS[depth] as number) * c.backShare;
      if (c.worn) {
        // A worn face wanders: no run of blocks at one depth, no step of a third of a metre between two.
        const w = cliffWander(at / CLIFF_WORN_BACK_PERIOD + 6521, line + 947);
        back = w < CLIFF_WORN_BACK_NONE ? 0 : ((c.round === null ? 1 : CLIFF_ROUND_WORN_SHARE) * CLIFF_WORN_BACK_MAX * (w - CLIFF_WORN_BACK_NONE)) / (1 - CLIFF_WORN_BACK_NONE);
      }
      left--;
      grown += gap;
    }
    out.push({ at, gap, narrow, key, back });
    at += gap;
  }
  c.lines.set(id, out);
  return out;
}

/** The set-back of the face of the rock tiles in column or row `fixed` towards `(dx, dy)` at `along`: its nearest seed's. */
export function cliffSetBackAt(c: CliffContext, fixed: number, dx: number, dy: number, along: number): number {
  const run = cliffLine(c, fixed, dx, dy);
  let lo = 0;
  let hi = run.length - 1;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((run[mid] as CliffLineSeed).at < along) lo = mid + 1;
    else hi = mid;
  }
  // `lo` is the first seed at or past `along`; the one before it may be nearer.
  const b = run[lo] as CliffLineSeed;
  if (lo === 0) return b.back;
  const a = run[lo - 1] as CliffLineSeed;
  return along - a.at <= b.at - along ? a.back : b.back;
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
export function cliffSeedAt(c: CliffContext, x: number, y: number, px: number, pz: number, key: number, noBay = false): CliffSeed {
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
  let deepest = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const foot = levels[ny * width + nx] as number;
      const drop = top - foot;
      if (drop < CLIFF_MIN_DROP_LEVELS) continue;
      if ((dx === 0 || dy === 0) && drop > deepest) deepest = drop;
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
      // Every seed in front of a set-back face is floor, a tall wall's too: one left as rock stood there as a post.
      if (bay > 0 && !noBay && (dx === 0 || dy === 0) && d < bay * CLIFF_BAY_SEED_SHARE && d < bayD) {
        bayD = d;
        bayDx = dx;
        bayDy = dy;
        bayFoot = foot;
      }
      const roll = tileHash(Math.floor(along * CLIFF_BLOCKS_PER_TILE) + 7001, line + 313);
      const steep = CLIFF_BAND_MIN + (CLIFF_BAND_MAX - CLIFF_BAND_MIN) * roll;
      // Behind a bay the ledges start at the bay's back; they still end `CLIFF_LEDGE_REACH` in from the line, in front of the
      // back row.
      // A set-back face's own row of blocks is seeded up to twice the set-back in (`cliffRawSeeds`), and it is the FIRST face
      // whatever its seed's depth: the ledges climb from behind it. Counted from the face itself, a deep set-back's first row
      // took the third ledge's height and a collapsed stretch stood as tall as a standing one.
      // The ledges still end where they did, `band` behind the face.
      const band = Math.min(CLIFF_LEDGE_REACH - bay, (broken ? CLIFF_BAND_BROKEN : steep) * Math.min(1, 0.45 + 0.2 * drop));
      const from = Math.min(2 * bay, bay + band);
      const s = d >= bay + band ? 1 : d <= from ? 0 : (d - from) / (bay + band - from);
      if (nearest) nearBand = bay + band;
      const least = cliffFootShare(drop);
      // Over a foot two levels down the least face is `CLIFF_BROKEN_FACE_MIN_LEVELS`, on the bedding plane nearest
      // it (half the drop was one level, 0.77 m, and its ledge read as a step a man could take).
      const lowShare = Math.max(least, Math.min(1, CLIFF_BROKEN_FACE_MIN_LEVELS / drop));
      const low = drop >= 2 && lowShare > least ? Math.max(foot + drop * least, cliffBedPlane(foot + drop * lowShare)) : foot + drop * least;
      // Every foot within a tile sets the floor, in its band or not: a block that steps down to a deep drop must still stand
      // a face above the shallower ground round the corner, or that side of the tile would look open.
      if (d < 1 && low > floor) floor = low;
      if (s >= 1) continue;
      // This stretch's own foot face: the least one, or some of the rest of the drop more; the least one where the face has
      // collapsed. One height for `CLIFF_BED_STRETCH_TILES` along the wall.
      const stretch = c.worn ? CLIFF_WORN_BED : tileHash(Math.floor(along / CLIFF_BED_STRETCH_TILES) + 5501, line + 2909);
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
  // A WALL'S END STANDS (GH-3187, the pass's low corner). Where a wall of two levels or more ends beside open ground its
  // ledges stepped down to a first face of 0.4 to 1 m, and the corner read as a way up. The sim blocks the tile at two
  // levels, 1.53 m, so there every block is the tile's own top: no ledge, no worn block and no notch. Its face may still
  // be set back, away from the corner (`cliffBayAt`): the floor in front of it is the ground's.
  let stands = deepest >= CLIFF_END_STANDS_DROP && cliffEnd(c, x, y);
  // And so does a block of the cliff tile beside it that stands within `CLIFF_END_MARGIN` of the end tile, so no low block's
  // cell reaches across the line between them (the end tile's own fence row keeps the rest out, `cliffRawSeeds`).
  for (let dy = -1; dy <= 1 && !stands; dy++) {
    for (let dx = -1; dx <= 1 && !stands; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (c.mask[ny * width + nx] === 0 || (levels[ny * width + nx] as number) !== top || !cliffStands(c, nx, ny)) continue;
      if (Math.hypot(Math.max(nx - px, 0, px - nx - 1), Math.max(ny - pz, 0, pz - ny - 1)) < CLIFF_END_MARGIN) stands = true;
    }
  }
  if (stands) {
    level = top;
    ledge = false;
    lit = false;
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
  if (!c.worn && !stands && !ledge && nearDrop >= 2 && reach < Math.min(nearBand + CLIFF_NOTCH_BEHIND, CLIFF_LEDGE_REACH) && tileHash(key + 8111, 4201) < CLIFF_NOTCH_SHARE) {
    // A notch in the rim: the block's top lies a hand's breadth or two under the tile's, level like a ledge's.
    level = top - (CLIFF_NOTCH_MIN_LEVELS + (CLIFF_NOTCH_MAX_LEVELS - CLIFF_NOTCH_MIN_LEVELS) * tileHash(key + 8219, 4219));
    ledge = true;
    notch = true;
  }
  if (ledge) {
    // A ledge is the same rock as the top above it; one in four is a cleaner, lighter slab.
    const slab = tileHash(Math.floor(px / CLIFF_LEDGE_DARK_PATCH) + 5003, Math.floor(pz / CLIFF_LEDGE_DARK_PATCH) + 2707);
    tone = !c.worn && !lit && slab < CLIFF_LEDGE_DARK_SHARE ? CLIFF_TREAD : CLIFF_TOP;
  } else if (!c.worn && !stands && (nearBroken || nearDrop < 2) && reach < CLIFF_WEAR_REACH && tileHash(key + 449, 823) < CLIFF_WEAR_SHARE * (1 - (0.6 * reach) / CLIFF_WEAR_REACH)) {
    level -= CLIFF_WEAR_MIN_LEVELS + (CLIFF_WEAR_MAX_LEVELS - CLIFF_WEAR_MIN_LEVELS) * tileHash(key + 977, 311);
  }
  if (level < floor) level = floor;
  if (level > top) level = top;
  // Behind a steep face the top is plain to the ledge's edge: no rank of small worn blocks under the rim.
  // A worn bank's top is plain everywhere: one sheet to its brow.
  const plain = !ledge && level === top && (c.worn || reach > CLIFF_JOINT_REACH || (nearDrop >= 2 && !nearBroken));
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
  const add = (px: number, pz: number, key: number): void => {
    for (const s of out) if (Math.hypot(s.x - px, s.z - pz) < CLIFF_SEED_GAP) return;
    out.push(cliffSeedAt(c, x, y, px, pz, key));
  };
  // The sides that drop to a foot first: a seed near the line in each slot, and a bay's pair where the stretch has one.
  const top = c.levels[tile] as number;
  for (let flank = 0; flank < 4; flank++) {
    const dx = flank === 0 ? 1 : flank === 1 ? -1 : 0;
    const dy = flank === 2 ? 1 : flank === 3 ? -1 : 0;
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
    if (top - (c.levels[ny * c.width + nx] as number) < CLIFF_MIN_DROP_LEVELS) continue;
    const line = dy === 0 ? (dx > 0 ? x + 1 : x) : (dy > 0 ? y + 1 : y) + 7919;
    // The side's run of seeds (`cliffLine`); a tile takes the seeds that fall in it.
    const lo = dy === 0 ? y : x;
    for (const seed of cliffLine(c, dy === 0 ? x : y, dx, dy)) {
      if (seed.at < lo) continue;
      if (seed.at >= lo + 1) break;
      const { at, key, narrow } = seed;
      const along = at;
      const bay = cliffBayAt(c, x, y, dx, dy, along, line);
      const roll = tileHash(key + 29, 6101);
      // `depth` tiles in from the line at `at` along it.
      const place = (depth: number, where: number, k2: number): void => {
        const a = Math.min((dy === 0 ? y : x) + 0.98, Math.max((dy === 0 ? y : x) + 0.02, where));
        const d = Math.min(0.9, depth);
        if (dy === 0) add(dx > 0 ? x + 1 - d : x + d, a, k2);
        else add(a, dy > 0 ? y + 1 - d : y + d, k2);
      };
      if (bay <= 0) {
        place(CLIFF_EDGE_MIN + (CLIFF_EDGE_MAX - CLIFF_EDGE_MIN) * roll * (narrow ? CLIFF_RUN_NARROW_DEPTH : 1), along, key);
      } else {
        const u = CLIFF_BAY_SEED_MIN + (CLIFF_BAY_SEED_MAX - CLIFF_BAY_SEED_MIN) * roll;
        const turn = ((CLIFF_BAY_TURN_MIN + (CLIFF_BAY_TURN_MAX - CLIFF_BAY_TURN_MIN) * tileHash(key + 41, 6203)) * Math.PI) / 180;
        const way = tileHash(key + 53, 6301) < 0.5 ? -1 : 1;
        place(u * bay, along, key);
        // The block behind stands off to one side, so its front is turned off the line. The step is a low wall's bay's own
        // at the most: behind a deep set-back a longer one left the block beside the floor and a sliver of it behind.
        place((2 - u) * bay, along + way * Math.tan(turn) * 2 * (1 - u) * Math.min(bay, CLIFF_BAY_MAX), key + 1);
      }
    }
  }
  // The back row: along each side that meets plain rock of the tile's own level, top blocks close to the line. A broken
  // stretch's ledges climb back most of the tile, and without this row a ledge's cell ran on to that line and ended there in
  // a ruled face the length of the wall.
  for (let flank = 0; flank < 4; flank++) {
    const dx = flank === 0 ? 1 : flank === 1 ? -1 : 0;
    const dy = flank === 2 ? 1 : flank === 3 ? -1 : 0;
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
    const nt = ny * c.width + nx;
    if (c.mask[nt] !== 0 || (c.levels[nt] as number) < top) continue;
    for (let k = 0; k < CLIFF_BACK_SEEDS; k++) {
      const key = ((tile * 4 + flank) * CLIFF_BACK_SEEDS + k) * 2 + 3_000_017;
      const a = (k + 0.15 + 0.7 * tileHash(key + 11, 7103)) / CLIFF_BACK_SEEDS;
      const d = CLIFF_BACK_MIN + (CLIFF_BACK_MAX - CLIFF_BACK_MIN) * tileHash(key + 13, 7207);
      if (dy === 0) add(dx > 0 ? x + 1 - d : x + d, y + a, key);
      else add(x + a, dy > 0 ? y + 1 - d : y + d, key);
    }
  }
  // A standing end's fence: a row of its own blocks close to each line it shares with a cliff tile of its level. A low
  // block of that tile stands at least `CLIFF_END_MARGIN` back from the line, so its cell stops short of it.
  if (cliffStands(c, x, y)) {
    for (let flank = 0; flank < 4; flank++) {
      const dx = flank === 0 ? 1 : flank === 1 ? -1 : 0;
      const dy = flank === 2 ? 1 : flank === 3 ? -1 : 0;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
      const nt = ny * c.width + nx;
      if (c.mask[nt] === 0 || (c.levels[nt] as number) !== top) continue;
      for (let k = 0; k < CLIFF_END_FENCE_SEEDS; k++) {
        const key = ((tile * 4 + flank) * CLIFF_END_FENCE_SEEDS + k) * 2 + 9_000_011;
        const a = (k + 0.2 + 0.6 * tileHash(key + 11, 7309)) / CLIFF_END_FENCE_SEEDS;
        const d = CLIFF_END_FENCE_MIN + (CLIFF_END_FENCE_MAX - CLIFF_END_FENCE_MIN) * tileHash(key + 13, 7411);
        if (dy === 0) add(dx > 0 ? x + 1 - d : x + d, y + a, key);
        else add(x + a, dy > 0 ? y + 1 - d : y + d, key);
      }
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
      let setBack = 0;
      for (let flank = 0; flank < 4; flank++) {
        const dx = flank === 0 ? 1 : flank === 1 ? -1 : 0;
        const dy = flank === 2 ? 1 : flank === 3 ? -1 : 0;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
        const drop = top - (c.levels[ny * c.width + nx] as number);
        if (drop < CLIFF_MIN_DROP_LEVELS) continue;
        const d = dx > 0 ? x + 1 - cx : dx < 0 ? cx - x : dy > 0 ? y + 1 - cz : cz - y;
        if (d >= nearest) continue;
        nearest = d;
        steepFace = drop >= 2 && !cliffCollapsed(c, x, y, dx, dy, cx, cz);
        // Where the face is set back, so is the cleared strip behind it: a seed just behind the face's own block cut its
        // ledge to a line a hand wide.
        setBack = steepFace ? cliffBayAt(c, x, y, dx, dy, dy === 0 ? cz : cx, dy === 0 ? (dx > 0 ? x + 1 : x) : (dy > 0 ? y + 1 : y) + 7919) : 0;
      }
      if (steepFace) n = nearest >= CLIFF_STEEP_CLEAR + setBack && tileHash(gi + 9203, gj + 619) < CLIFF_STEEP_KEEP ? 1 : 0;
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
 * NO LEDGE IN A PIT (GH-3187, run 9). A ledge's level is rolled for its own place in the band, and the band's depth changes
 * along the wall, so here and there a ledge came out with taller rock between it and its drop: a pit a third of a metre to
 * a metre deep that takes neither the sun nor the sky, and from near draws as a black hole in the top. So walk from the
 * seed straight to its nearest drop line, `CLIFF_PIT_STEP` at a time: where a block on the way stands `CLIFF_PIT_LEVELS`
 * or more over the ledge, the ledge is that rock (it takes the tallest such block's level, the tile's top at most). A
 * bay's floor ends the walk: beyond it is the open ground. Guards are blocks like any other (`cliffRolledSeeds`).
 */
export const CLIFF_PIT_LEVELS = 0.25;
export const CLIFF_PIT_STEP = 0.04;
/** AND NO ALCOVE UNDER THE RIM. A ledge within `CLIFF_ALCOVE_UNDER` levels of the tile's top with taller rock within
 *  `CLIFF_ALCOVE_FLANK` tiles of it on BOTH sides along the wall is a box open to the front alone: three walls shade it,
 *  and it too drew black. It is filled to the lower of its two flanks. Read off the levels as rolled, both ways, so the
 *  answer does not depend on which ledge is asked first. A step that runs on along the wall has one wall and stays. */
export const CLIFF_ALCOVE_UNDER = 1;
export const CLIFF_ALCOVE_FLANK = 0.25;
/** A block that is filled can close in the one behind or beside it, so the filling goes in rounds, each reading the levels
 *  of the round before: the answer is then the same whichever tile is built first, as a splice needs. Three rounds leave
 *  no pit and no box on the four Tel Marum maps (two leave one of each); the fourth is a margin. */
export const CLIFF_SETTLE_ROUNDS = 4;
/** What `cliffSettled` reads round one seed, which no level changes: the blocks on its straight way to the drop, the blocks
 *  within `CLIFF_ALCOVE_FLANK` on either side along the wall, and the plain rock that ends a side (its level, or -Infinity). */
interface CliffWalk {
  readonly way: readonly CliffSeed[];
  readonly sides: readonly [readonly CliffSeed[], readonly CliffSeed[]];
  readonly ends: readonly [number, number];
}
function cliffWalk(c: CliffContext, s: CliffSeed): CliffWalk | null {
  const known = c.walks.get(s);
  if (known !== undefined) return known;
  const { width, height, levels } = c;
  const x = s.tile % width;
  const y = (s.tile - x) / width;
  // The way to the nearest drop line, as `cliffSeedAt` measured the reach.
  let best = Infinity;
  let wx = 0;
  let wz = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (s.top - (levels[ny * width + nx] as number) < CLIFF_MIN_DROP_LEVELS) continue;
      const ddx = dx < 0 ? s.x - x : dx > 0 ? x + 1 - s.x : 0;
      const ddz = dy < 0 ? s.z - y : dy > 0 ? y + 1 - s.z : 0;
      const d = Math.hypot(ddx, ddz);
      if (d < best) {
        best = d;
        wx = dx * ddx;
        wz = dy * ddz;
      }
    }
  }
  if (!(best < Infinity) || best < 1e-9) {
    c.walks.set(s, null);
    return null;
  }
  let around = c.around.get(s.tile);
  if (around === undefined) {
    const all: CliffSeed[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const nt = ny * width + nx;
        if (c.mask[nt] === 0 || (levels[nt] as number) !== s.top) continue;
        for (const q of cliffRolledSeeds(c, nx, ny)) all.push(q);
      }
    }
    around = all;
    c.around.set(s.tile, all);
  }
  const near = (px: number, pz: number): CliffSeed => {
    let q: CliffSeed = s;
    let qd = Infinity;
    for (const o of around) {
      const d = (o.x - px) * (o.x - px) + (o.z - pz) * (o.z - pz);
      if (d < qd) {
        qd = d;
        q = o;
      }
    }
    return q;
  };
  const way: CliffSeed[] = [];
  for (let at = CLIFF_PIT_STEP; at < best; at += CLIFF_PIT_STEP) {
    const q = near(s.x + (wx / best) * at, s.z + (wz / best) * at);
    if (q === s) continue;
    if (q.bay) break;
    if (way[way.length - 1] !== q) way.push(q);
  }
  const sides: [CliffSeed[], CliffSeed[]] = [[], []];
  const ends: [number, number] = [-Infinity, -Infinity];
  for (let k = 0; k < 2; k++) {
    const side = k === 0 ? 1 : -1;
    const list = sides[k] as CliffSeed[];
    for (let at = CLIFF_PIT_STEP; at <= CLIFF_ALCOVE_FLANK; at += CLIFF_PIT_STEP) {
      const px = s.x - (side * wz * at) / best;
      const pz = s.z + (side * wx * at) / best;
      if (Math.floor(px) !== x || Math.floor(pz) !== y) {
        if (px < 0 || pz < 0 || px >= width || pz >= height) break;
        // Past the tile's own side: plain rock of this level, or any rock above it, is a wall; lower ground is open.
        const nt = Math.floor(pz) * width + Math.floor(px);
        const there = levels[nt] as number;
        if (c.mask[nt] === 0 || there !== s.top) {
          if (there >= s.top && (c.mask[nt] === 0 || there > s.top)) ends[k] = there;
          break;
        }
      }
      const q = near(px, pz);
      if (q === s) continue;
      if (q.bay) break;
      if (list[list.length - 1] !== q) list.push(q);
    }
  }
  const walk: CliffWalk = { way, sides, ends };
  c.walks.set(s, walk);
  return walk;
}

/** `s`'s level after `round` rounds of filling (`CLIFF_SETTLE_ROUNDS`); round 0 is the level as rolled. */
function cliffSettledAt(c: CliffContext, s: CliffSeed, round: number): number {
  if (round === 0 || s.bay || s.level >= s.top) return s.level;
  let rounds = c.settled.get(s);
  if (rounds === undefined) {
    rounds = [];
    c.settled.set(s, rounds);
  }
  const known = rounds[round - 1];
  if (known !== undefined) return known;
  let level = cliffSettledAt(c, s, round - 1);
  const walk = level < s.top ? cliffWalk(c, s) : null;
  if (walk !== null) {
    let tallest = -Infinity;
    for (const q of walk.way) tallest = Math.max(tallest, cliffSettledAt(c, q, round - 1));
    if (tallest >= level + CLIFF_PIT_LEVELS) level = Math.min(s.top, tallest);
    if (level < s.top && level > s.top - CLIFF_ALCOVE_UNDER) {
      let lower = Infinity;
      for (let k = 0; k < 2; k++) {
        let wall = -Infinity;
        for (const q of walk.sides[k] as readonly CliffSeed[]) {
          const stands = cliffSettledAt(c, q, round - 1);
          if (stands >= level + CLIFF_PIT_LEVELS) {
            wall = stands;
            break;
          }
        }
        if (wall === -Infinity) wall = walk.ends[k] as number;
        lower = Math.min(lower, wall);
      }
      if (lower > level) level = Math.min(s.top, lower);
    }
  }
  rounds[round - 1] = level;
  return level;
}
function cliffSettled(c: CliffContext, s: CliffSeed): number {
  return cliffSettledAt(c, s, CLIFF_SETTLE_ROUNDS);
}

/** `s` at its settled level (`cliffSettled`): itself where that is its own. Rock raised to the tile's top is a top block. */
function cliffSettle(c: CliffContext, s: CliffSeed): CliffSeed {
  const level = cliffSettled(c, s);
  if (level === s.level) return s;
  if (level < s.top) return { ...s, level, notch: false };
  return { ...s, level, ledge: false, notch: false, tone: CLIFF_TOP, plain: c.worn || s.reach > CLIFF_JOINT_REACH || (s.drop >= 2 && !s.collapsed) };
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
  const out = cliffRolledSeeds(c, x, y).map((s) => cliffSettle(c, s));
  c.seeds.set(tile, out);
  return out;
}

/** `cliffSeeds` as rolled, before any is filled (`cliffSettled`). */
function cliffRolledSeeds(c: CliffContext, x: number, y: number): readonly CliffSeed[] {
  const tile = y * c.width + x;
  const cached = c.rolled.get(tile);
  if (cached !== undefined) return cached;
  const top = c.levels[tile] as number;
  const out = cliffRawSeeds(c, x, y).slice();
  for (let flank = 0; flank < 4; flank++) {
    const dx = flank === 0 ? 1 : flank === 1 ? -1 : 0;
    const dy = flank === 2 ? 1 : flank === 3 ? -1 : 0;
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
  c.rolled.set(tile, out);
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

/** A ledge whose whole block is narrower than this across, in tiles (0.4 m), is drawn as top. */
export const CLIFF_LEDGE_LEAST = 0.4 / 3;

/**
 * Whether ledge `s` is a sliver: its whole block, over every tile it reaches, is under `CLIFF_LEDGE_LEAST` across at its
 * narrowest. Such a ledge was a line a hand wide under the rim. Read off the cut alone, never off a height, so every tile the
 * block reaches agrees.
 */
export function cliffThin(c: CliffContext, s: CliffSeed): boolean {
  const cached = c.thin.get(s);
  if (cached !== undefined) return cached;
  const x0 = s.tile % c.width;
  const y0 = (s.tile - x0) / c.width;
  const px: number[] = [];
  const pz: number[] = [];
  const ex: number[] = [];
  const ez: number[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x0 + dx;
      const ny = y0 + dy;
      if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
      const nt = ny * c.width + nx;
      if (c.mask[nt] === 0 || (c.levels[nt] as number) !== s.top) continue;
      for (const part of cliffTile(c, nx, ny).parts) {
        if (part.seed !== s) continue;
        for (let i = 0; i < part.xs.length; i++) {
          const j = i + 1 === part.xs.length ? 0 : i + 1;
          px.push(part.xs[i] as number);
          pz.push(part.zs[i] as number);
          const ux = (part.xs[j] as number) - (part.xs[i] as number);
          const uz = (part.zs[j] as number) - (part.zs[i] as number);
          const ul = Math.hypot(ux, uz);
          if (ul < 1e-6) continue;
          ex.push(uz / ul);
          ez.push(-ux / ul);
        }
      }
    }
  }
  let least = Infinity;
  for (let e = 0; e < ex.length; e++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < px.length; i++) {
      const d = (ex[e] as number) * (px[i] as number) + (ez[e] as number) * (pz[i] as number);
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    if (hi - lo < least) least = hi - lo;
  }
  const thin = least < CLIFF_LEDGE_LEAST;
  c.thin.set(s, thin);
  return thin;
}

/**
 * Whether ledge `s` is a sliver that is part of the top: a thin one that lies against a block of the top, or reaches one over
 * other slivers. A thin ledge with only wider, lower ledges round it has no top to be part of: drawn as top it stood alone as
 * a needle, so it keeps its own height.
 */
export function cliffSliver(c: CliffContext, s: CliffSeed): boolean {
  if (!s.ledge || !cliffThin(c, s)) return false;
  const cached = c.slivers.get(s);
  if (cached !== undefined) return cached;
  const seen = new Set<CliffSeed>([s]);
  let joined = false;
  // A Set walks what is added to it while it is walked. All that is seen hangs together, so one answer holds for all of it.
  for (const a of seen) {
    const x0 = a.tile % c.width;
    const y0 = (a.tile - x0) / c.width;
    for (let y = Math.max(0, y0 - 1); y <= Math.min(c.height - 1, y0 + 1); y++) {
      for (let x = Math.max(0, x0 - 1); x <= Math.min(c.width - 1, x0 + 1); x++) {
        const t = y * c.width + x;
        if (c.mask[t] === 0 || (c.levels[t] as number) !== a.top) continue;
        const cut = cliffTile(c, x, y);
        for (const part of cut.parts) {
          if (part.seed !== a) continue;
          for (const tag of part.tags) {
            if (tag >= 0) {
              const q = cut.near[tag] as CliffSeed;
              if (q.bay) continue;
              if (!q.ledge) joined = true;
              else if (cliffThin(c, q)) seen.add(q);
              continue;
            }
            const nx = x + (tag === CLIFF_SIDE_W ? -1 : tag === CLIFF_SIDE_E ? 1 : 0);
            const ny = y + (tag === CLIFF_SIDE_N ? -1 : tag === CLIFF_SIDE_S ? 1 : 0);
            if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) continue;
            const nt = ny * c.width + nx;
            // Rock as high beside it that is not cut is top too.
            if (c.mask[nt] === 0 && (c.levels[nt] as number) >= a.top) joined = true;
          }
        }
      }
    }
    if (joined) break;
  }
  for (const a of seen) c.slivers.set(a, joined);
  return joined;
}

/** Whether block `s` is drawn as the tile's own plain top: a plain block, or a ledge too thin to stand as one. */
export function cliffAsTop(c: CliffContext, s: CliffSeed): boolean {
  return s.plain || cliffSliver(c, s);
}

/**
 * The height of block `s` at `(px, pz)` of tile `(x, y)`, in WORLD units. A rock block is its tilted top, never above its
 * tile's level; a top block rises to that level where it meets plain rock, so the line between them shows no step.
 */
export function cliffSeedHeight(c: CliffContext, s: CliffSeed, x: number, y: number, px: number, pz: number): number {
  if (s.bay) return (bayGround(c, s, px, pz) + CLIFF_BAY_LIFT_LEVELS) * WORLD_PER_LEVEL;
  const topY = s.top * WORLD_PER_LEVEL;
  // A ledge too thin to stand on is part of the top behind it.
  if (cliffSliver(c, s)) return topY;
  let h = Math.min(topY, Math.max(s.floor * WORLD_PER_LEVEL, s.level * WORLD_PER_LEVEL + s.tx * (px - s.x) + s.tz * (pz - s.z)));
  if (!s.ledge && h < topY) {
    const back = cliffBackDistance(c, x, y, s.top, px, pz);
    if (back < CLIFF_PIN_REACH) h = topY - (topY - h) * (back / CLIFF_PIN_REACH);
  }
  return h;
}

/** Keeps the side `a * x + b * z <= k` of a convex polygon; the cut edge takes `tag`. Null when nothing is left, and the lists
 *  handed in themselves where the line misses the polygon, which most do. */
function clip(xs: number[], zs: number[], tags: number[], a: number, b: number, k: number, tag: number): [number[], number[], number[]] | null {
  const n = xs.length;
  let first = 0;
  while (first < n && a * (xs[first] as number) + b * (zs[first] as number) - k <= 0) first++;
  if (first === n) return n < 3 ? null : [xs, zs, tags];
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

/** The square of the distance from `s` to the farthest corner of a polygon. */
function farthest(xs: readonly number[], zs: readonly number[], s: { readonly x: number; readonly z: number }): number {
  let far = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = (xs[i] as number) - s.x;
    const dz = (zs[i] as number) - s.z;
    const d = dx * dx + dz * dz;
    if (d > far) far = d;
  }
  return far;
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
    // A seed more than twice as far off as the block's farthest corner cannot take a piece of it: most of them, once the first
    // few have cut. (A hair over twice, so rounding never decides.)
    let reach = 4.001 * farthest(poly[0], poly[1], s);
    for (let b = 0; b < near.length && poly !== null; b++) {
      if (b === a) continue;
      const q = near[b] as CliffSeed;
      const ax = q.x - s.x;
      const az = q.z - s.z;
      if (ax * ax + az * az > reach) continue;
      const before: number[] = poly[0];
      poly = clip(poly[0], poly[1], poly[2], ax, az, (q.x * q.x + q.z * q.z - s.x * s.x - s.z * s.z) / 2, b);
      if (poly !== null && poly[0] !== before) reach = 4.001 * farthest(poly[0], poly[1], s);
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

/**
 * The height of the FLOOR at `(px, pz)`, in WORLD units, where the point lies on a cut tile in front of a set-back face; null
 * anywhere else (off the map, a tile that is not cut, or rock). The floor AS DRAWN: `pushCliffTile` lays it as a fan of flat
 * triangles from its part's first corner, and beside a tall terrace the ground it carries in is curved, so the fan lies up to
 * a hand over or under the field it was read from. A mark must lie on the triangles.
 */
export function cliffFloorY(c: CliffContext, px: number, pz: number): number | null {
  const x = Math.floor(px);
  const y = Math.floor(pz);
  if (x < 0 || y < 0 || x >= c.width || y >= c.height || c.mask[y * c.width + x] === 0) return null;
  for (const part of cliffTile(c, x, y).parts) {
    const s = part.seed;
    if (!s.bay) continue;
    const ax = part.xs[0] as number;
    const az = part.zs[0] as number;
    for (let i = 1; i + 1 < part.xs.length; i++) {
      const bx = part.xs[i] as number;
      const bz = part.zs[i] as number;
      const cx = part.xs[i + 1] as number;
      const cz = part.zs[i + 1] as number;
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-14) continue;
      const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
      const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      return w0 * cliffSeedHeight(c, s, x, y, ax, az) + w1 * cliffSeedHeight(c, s, x, y, bx, bz) + w2 * cliffSeedHeight(c, s, x, y, cx, cz);
    }
  }
  return null;
}

/** How far under the rock a ground mark's vertex is kept, in WORLD units: more than a mark's lift, its own hair's breadth
 *  and the depth of a joint cut into the rock together (`DECAL_LIFT_CAP` 0.08, `MARK_EPSILON` 0.01, a joint 0.01). */
export const CLIFF_MARK_SINK = 0.12;
/** Where the outline curves, a mark on a floor in front of a face lies no more than this over the ground, in WORLD units. */
export const CLIFF_MARK_OVER = 0.05;

/**
 * The height a ground mark's vertex takes at `(px, pz)` of a cut tile, in WORLD units; null on any other tile. Over the
 * floor in front of a set-back face it is the floor, so a crater that reaches the wall runs on to the rock. Over rock it is
 * `under` (the smooth field a mark takes under any blocked tile), and never nearer the rock's top than `CLIFF_MARK_SINK`: a
 * ledge can stand lower than the open ground on the tile's other side, and a mark from that side must not hang over it.
 */
export function cliffMarkY(c: CliffContext, px: number, pz: number, under: number): number | null {
  if (c.round !== null) {
    // GH-3187: where the outline curves the rock over this point was cut somewhere else, and its foot stands on the ground
    // here and not there. Ground the rock has left is plain ground.
    const [qx, qz] = roundFrom(c.round, px, pz);
    if (qx !== px || qz !== pz) {
      const there = smoothLevel(c.surface, qx, qz) * WORLD_PER_LEVEL;
      const y = cutMarkY(c, qx, qz, there);
      return y === null ? null : Math.min(y - there + under, under + CLIFF_MARK_OVER);
    }
  }
  return cutMarkY(c, px, pz, under);
}

function cutMarkY(c: CliffContext, px: number, pz: number, under: number): number | null {
  const x = Math.floor(px);
  const y = Math.floor(pz);
  if (x < 0 || y < 0 || x >= c.width || y >= c.height || c.mask[y * c.width + x] === 0) return null;
  const floor = cliffFloorY(c, px, pz);
  if (floor !== null) return floor;
  return Math.min(under, cliffHeightAt(c, px, pz) - CLIFF_MARK_SINK);
}

/** Whether the block at `(px, pz)` of a cliff tile is drawn as the tile's own plain top (`cliffAsTop`): no tilt, no joint. */
export function cliffPlainAt(c: CliffContext, px: number, pz: number): boolean {
  const x = Math.min(c.width - 1, Math.max(0, Math.floor(px)));
  const y = Math.min(c.height - 1, Math.max(0, Math.floor(pz)));
  let best: CliffSeed | null = null;
  let bestD = Infinity;
  for (const s of cliffTile(c, x, y).near) {
    const d = (s.x - px) * (s.x - px) + (s.z - pz) * (s.z - pz);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best === null || cliffAsTop(c, best);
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
/**
 * Where the open ground beside a tile line has its knots strictly between two points of that line, as shares of the way from
 * the first to the second, ascending. That ground is drawn in `SURFACE_SUBDIVISIONS` straight pieces a tile, so a straight
 * run beside it differs from it the most at one of these.
 */
/**
 * How far the open ground beside a tile line stands, as DRAWN, over the field at a point of that line: the ground is drawn
 * on the straight piece between the two knots round the point, which lies off the curved field by the piece's sagitta. 0 at
 * a knot. `alongX`: the line runs west-east.
 */
function drawnOverField(surface: TerrainSurface, x: number, z: number, alongX: boolean): number {
  const v = alongX ? x : z;
  const k = Math.floor(v * SURFACE_SUBDIVISIONS + 1e-9);
  const f = v * SURFACE_SUBDIVISIONS - k;
  if (f < 1e-9) return 0;
  const v0 = k / SURFACE_SUBDIVISIONS;
  const v1 = (k + 1) / SURFACE_SUBDIVISIONS;
  const g0 = alongX ? smoothLevel(surface, v0, z) : smoothLevel(surface, x, v0);
  const g1 = alongX ? smoothLevel(surface, v1, z) : smoothLevel(surface, x, v1);
  return (g0 + (g1 - g0) * f - smoothLevel(surface, x, z)) * WORLD_PER_LEVEL;
}

/**
 * BESIDE A HUMP (a one-tile ridge, `surface.ts`), an end of a floor's edge on a far line is closed against the ground as
 * DRAWN there, where that stands over the field by more than this (world units: 0.03 mm, the least gap
 * `land-cliffs.test.ts` calls a hole). Such an end lies between two of the ground's knots on ground that bends sharply
 * along the line: the ground round the end of a ridge, where the standing block that ends a hump's run is cut with a floor
 * whose corner lay 2 mm under the ground drawn beyond it (tel_marum_2, tile 9,41).
 *
 * Only beside a hump, so a map with none is cut exactly as before (its mesh is byte-equal). The same reading at every far
 * edge moves risers on the other Tel Marum maps by under a millimetre: a change for those maps' own review, not this one.
 */
const CLIFF_CHORD_MIN = 1e-4;

/** True where one of tile `(x, y)`'s eight neighbours is drawn as a hump. */
function humpBeside(surface: TerrainSurface, x: number, y: number): boolean {
  if (surface.humps === undefined) return false;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx !== 0 || dy !== 0) && humpAt(surface, x + dx, y + dy)) return true;
  return false;
}

export function cliffKnotsBetween(ax: number, az: number, bx: number, bz: number): number[] {
  const alongX = Math.abs(bx - ax) > Math.abs(bz - az);
  const a = alongX ? ax : az;
  const b = alongX ? bx : bz;
  const out: number[] = [];
  if (Math.abs(b - a) < 1e-9) return out;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (let k = Math.ceil(lo * SURFACE_SUBDIVISIONS - 1e-9); k <= hi * SURFACE_SUBDIVISIONS + 1e-9; k++) {
    const v = k / SURFACE_SUBDIVISIONS;
    if (v > lo + 1e-9 && v < hi - 1e-9) out.push((v - a) / (b - a));
  }
  if (b < a) out.reverse();
  return out;
}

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
  /** Whether the camera may see a face on the edge `a -> b`: as cut, or as the outline's curve turns it. */
  const edgeSeen = (ax: number, az: number, bx: number, bz: number): boolean => {
    if ((bz - az - (bx - ax)) / (Math.hypot(bx - ax, bz - az) || 1) > -0.1) return true;
    if (c.round === null) return false;
    const [cx, cz] = roundTo(c.round, ax, az);
    const [dx, dz] = roundTo(c.round, bx, bz);
    return (dz - cz - (dx - cx)) / (Math.hypot(dx - cx, dz - cz) || 1) > -0.1;
  };
  /** How far the level direction `(nx, nz)` at `(px, pz)` faces the camera once the outline's curve has turned it. */
  const turned = (nx: number, nz: number, px: number, pz: number): number => {
    if (c.round === null) return nx + nz;
    // A direction out of an edge turns as the edge does: bend a short piece of it.
    const [ax, az] = roundTo(c.round, px + nz * 0.05, pz - nx * 0.05);
    const [bx, bz] = roundTo(c.round, px - nz * 0.05, pz + nx * 0.05);
    return (bz - az - (bx - ax)) / (Math.hypot(bx - ax, bz - az) || 1);
  };
  const byTone = [colors.top, colors.tread, colors.treadLit, colors.scree] as const;
  const worn = c.worn;
  // THE WORN BANK: which of the tile's eight neighbours lie a drop below it. A corner counts only where neither side
  // beside it drops, as a corner's own drop.
  const falls: (readonly [number, number])[] = [];
  if (worn) {
    const lower = (dx: number, dy: number): boolean => {
      const nx = x + dx;
      const ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < width && ny < height && top - (levels[ny * width + nx] as number) >= CLIFF_MIN_DROP_LEVELS;
    };
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dy === 0) || !lower(dx, dy)) continue;
        if (dx !== 0 && dy !== 0 && (lower(dx, 0) || lower(0, dy))) continue;
        falls.push([dx, dy]);
      }
    }
  }
  /** A face's level outward direction `(nx, nz)` at `(px, pz)`, turned towards the bank's own outward direction there. */
  const flow = (px: number, pz: number, nx: number, nz: number): [number, number] => {
    if (!worn) return [nx, nz];
    let sx = 0;
    let sz = 0;
    for (const [dx, dy] of falls) {
      const ddx = dx < 0 ? px - x : dx > 0 ? x + 1 - px : 0;
      const ddz = dy < 0 ? pz - y : dy > 0 ? y + 1 - pz : 0;
      const near = Math.max(0, 1 - Math.hypot(ddx, ddz) / CLIFF_WORN_FLOW_REACH);
      const l = Math.hypot(dx, dy);
      sx += (near * dx) / l;
      sz += (near * dy) / l;
    }
    const sl = Math.hypot(sx, sz);
    if (sl < 1e-6) return [nx, nz];
    // Far from every drop line the pull fades to nothing, so the turn has no edge of its own.
    const k = CLIFF_WORN_FLOW * Math.min(1, sl * 3);
    const bx = nx * (1 - k) + (sx / sl) * k;
    const bz = nz * (1 - k) + (sz / sl) * k;
    const bl = Math.hypot(bx, bz);
    return bl < 1e-6 ? [nx, nz] : [bx / bl, bz / bl];
  };
  /** The brow: half-way from straight up to a face's normal, which a bevel's lower edge and its face's head both carry. */
  const browNormal = (nx: number, ny: number, nz: number): [number, number, number] => {
    const l = Math.hypot(nx, ny + 1, nz);
    return l < 1e-6 ? [0, 1, 0] : [nx / l, (ny + 1) / l, nz / l];
  };

  const vertex = (px: number, py: number, pz: number, u: number, v: number, col: readonly [number, number, number], wall: number, nx: number, ny: number, nz: number): void => {
    positions.push(px, py, pz);
    cols.push(col[0], col[1], col[2]);
    normals.push(nx, ny, nz);
    wallAlbedo.push(wall);
    groundUv.push(u, v);
  };

  /** A flat-shaded fan over a convex polygon in the ground's winding, facing up. */
  const fan = (px: readonly number[], py: readonly number[], pz: readonly number[], col: readonly [number, number, number], lit?: readonly (readonly [number, number, number])[]): void => {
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
    for (let i = 0; i < n; i++) {
      // THE WORN BANK: a bevel is lit as a curve, each corner with the normal it was handed.
      const own = lit?.[i];
      if (own !== undefined) vertex(px[i] as number, py[i] as number, pz[i] as number, px[i] as number, pz[i] as number, col, -1, own[0], own[1], own[2]);
      else vertex(px[i] as number, py[i] as number, pz[i] as number, px[i] as number, pz[i] as number, col, -1, nx / len, ny / len, nz / len);
    }
    for (let i = 1; i + 1 < n; i++) indices.push(base, base + i + 1, base + i);
  };

  /** A face from the edge `(ax, az) -> (bx, bz)` at heights `ta`, `tb` down to `(cx, cz)`, `(dx, dz)` at `ba`, `bb`. */
  const face = (
    ax: number, az: number, ta: number, bx: number, bz: number, tb: number,
    ex: number, ez: number, ba: number, fx: number, fz: number, bb: number,
    col: readonly [number, number, number],
    brow = false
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
    if (worn) {
      // Each end's own normal, turned to the bank's outward direction there; under a bevel the head carries the brow's.
      const [hax, haz] = flow(ax, az, uz / ul, -ux / ul);
      const [hbx, hbz] = flow(bx, bz, uz / ul, -ux / ul);
      const na: [number, number, number] = [hax / nl, ny, haz / nl];
      const nb: [number, number, number] = [hbx / nl, ny, hbz / nl];
      const ha = brow ? browNormal(na[0], na[1], na[2]) : na;
      const hb = brow ? browNormal(nb[0], nb[1], nb[2]) : nb;
      vertex(ax, ta, az, ua, ta * CLIFF_GRAIN_UP, col, 1, ha[0], ha[1], ha[2]);
      vertex(bx, tb, bz, ub, tb * CLIFF_GRAIN_UP, col, 1, hb[0], hb[1], hb[2]);
      vertex(fx, lowB, fz, ub, lowB * CLIFF_GRAIN_UP, col, 1, nb[0], nb[1], nb[2]);
      vertex(ex, lowA, ez, ua, lowA * CLIFF_GRAIN_UP, col, 1, na[0], na[1], na[2]);
    } else {
      vertex(ax, ta, az, ua, ta * CLIFF_GRAIN_UP, col, 1, nx, ny, nz);
      vertex(bx, tb, bz, ub, tb * CLIFF_GRAIN_UP, col, 1, nx, ny, nz);
      vertex(fx, lowB, fz, ub, lowB * CLIFF_GRAIN_UP, col, 1, nx, ny, nz);
      vertex(ex, lowA, ez, ua, lowA * CLIFF_GRAIN_UP, col, 1, nx, ny, nz);
    }
    if (tb - lowB > EPS) indices.push(base, base + 1, base + 2);
    if (ta - lowA > EPS) indices.push(base, base + 2, base + 3);
  };

  /**
   * THE WORN BANK: the edge of a bay's floor, `CLIFF_BAY_LIFT_LEVELS` over the sand it runs out to, or a little under it where
   * that sand rises. It is sand as well, lit and grained as the ground is: in the rock's tone the step was a line thinner than
   * a pixel, a row of dark dots on open sand. No more than 0.019 world units of one shows on the maps that have them; the rest
   * of its height runs on under the ground.
   */
  const sill = (ax: number, az: number, ta: number, bx: number, bz: number, tb: number, ba: number, bb: number): void => {
    const lowA = Math.min(ba, ta);
    const lowB = Math.min(bb, tb);
    const base = positions.length / 3;
    for (const [px, py, pz] of [[ax, ta, az], [bx, tb, bz], [bx, lowB, bz], [ax, lowA, az]] as const) {
      const n = smoothLightNormal(surface, px, pz);
      vertex(px, py, pz, px, pz, colors.floor, -1, n[0], n[1], n[2]);
    }
    if (tb - lowB > EPS) indices.push(base, base + 1, base + 2);
    if (ta - lowA > EPS) indices.push(base, base + 2, base + 3);
  };

  /**
   * A piece of wall that is no whole face: the side of a block where a leaning face left it bare. Four vertices in a
   * face's own order (the top's two ends, then the foot under each, back the other way) with a face's own grain, so that
   * whatever reads a face reads this; two of the four that share a place make the piece one triangle.
   */
  const patch = (
    ax: number, ah: number, az: number,
    bx: number, bh: number, bz: number,
    fx: number, fl: number, fz: number,
    ex: number, el: number, ez: number,
    nx: number, nz: number,
    col: readonly [number, number, number]
  ): void => {
    const ux = bx - ax;
    const uz = bz - az;
    const ul = Math.hypot(ux, uz);
    if (ul < 1e-9) return;
    const base = positions.length / 3;
    const ua = ((ax * ux + az * uz) / ul) * CLIFF_GRAIN_ALONG;
    const ub = ((bx * ux + bz * uz) / ul) * CLIFF_GRAIN_ALONG;
    vertex(ax, ah, az, ua, ah * CLIFF_GRAIN_UP, col, 1, nx, 0, nz);
    vertex(bx, bh, bz, ub, bh * CLIFF_GRAIN_UP, col, 1, nx, 0, nz);
    vertex(fx, fl, fz, ub, fl * CLIFF_GRAIN_UP, col, 1, nx, 0, nz);
    vertex(ex, el, ez, ua, el * CLIFF_GRAIN_UP, col, 1, nx, 0, nz);
    if (fx !== bx || fz !== bz || fl !== bh) indices.push(base, base + 1, base + 2);
    if (ex !== fx || ez !== fz || el !== fl) indices.push(base, base + 2, base + 3);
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
    /** On a tile line with open ground across: that ground curves between the edge's ends. */
    const curved = new Uint8Array(n);
    // How high what lies across each edge stands at the edge's two ends, in world units.
    const acrossA = new Float64Array(n).fill(-Infinity);
    const acrossB = new Float64Array(n).fill(-Infinity);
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
      const faces = edgeSeen(ax, az, bx, bz);
      if (tag >= 0) {
        const q = near[tag] as CliffSeed;
        const qa = cliffSeedHeight(c, q, x, y, ax, az);
        const qb = cliffSeedHeight(c, q, x, y, bx, bz);
        acrossA[i] = qa;
        acrossB[i] = qb;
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
        } else if (s.bay && faces && Math.max(ha - qa, hb - qb) > CLIFF_FLOOR_STEP_MIN) {
          // Two floors that slope each their own way stand level at one end of the edge and a step apart at the other:
          // the face that closes the step, from nothing at the level end. A lower step than a block's counts here: a
          // floor has no joint to hide it in.
          kind[i] = EDGE_SKIRT;
          botA[i] = qa - CLIFF_WALL_SINK_LEVELS * WORLD_PER_LEVEL;
          botB[i] = qb - CLIFF_WALL_SINK_LEVELS * WORLD_PER_LEVEL;
        } else if (s.bay) {
          kind[i] = EDGE_NONE;
        } else if (up > CLIFF_STEP_MIN) {
          kind[i] = EDGE_BACK;
          inset[i] = CLIFF_LEDGE_BACK;
          joints = true;
        } else if (!(cliffAsTop(c, s) && cliffAsTop(c, q))) {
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
      const seen = tag === CLIFF_SIDE_E || tag === CLIFF_SIDE_S || (c.round !== null && faces);
      const off = nx < 0 || ny < 0 || nx >= width || ny >= height;
      const nt = ny * width + nx;
      // A cliff tile of this level: as a rule the block carries on across the line. But the tile across cuts its own
      // bays and ledges, and one of those may end on the line under this block: then this block's side stands bare over
      // it, on the side the camera sees. Read just across the line, near both ends and in the middle.
      if (!off && mask[nt] !== 0 && (levels[nt] as number) === top) {
        const over = (f: number): number => cliffHeightAt(c, ax + (bx - ax) * f + (nx - x) * CLIFF_ACROSS, az + (bz - az) * f + (ny - y) * CLIFF_ACROSS);
        const qa = over(0.02);
        const qm = over(0.5);
        const qb = over(0.98);
        acrossA[i] = qa;
        acrossB[i] = qb;
        const least = Math.min(qa, qm, qb);
        const down = Math.min(ha, hb) - least;
        if (seen && !s.bay && down > CLIFF_STEP_MIN) {
          botA[i] = least - CLIFF_WALL_SINK_LEVELS * WORLD_PER_LEVEL;
          botB[i] = botA[i] as number;
          if (Math.min(ha, hb) - Math.max(qa, qm, qb) > CLIFF_STEP_MIN) {
            kind[i] = EDGE_DROP;
            const w = Math.min(CLIFF_BEVEL, Math.max(CLIFF_JOINT_HALF, down * 1.2));
            inset[i] = w;
            fall[i] = Math.min(w * CLIFF_BEVEL_FALL, down * 0.6);
            batter[i] = Math.min(CLIFF_BATTER, CLIFF_BATTER_MIN + CLIFF_BATTER_PER_UNIT * down, CLIFF_BATTER_SHARE * down);
          } else {
            // Lower along a part of the edge only: a plumb face on the line, and the top is left whole.
            kind[i] = EDGE_SKIRT;
          }
        }
        continue;
      }
      // What stands across the line, and how far down a face against it must run.
      let ra: number;
      let rb: number;
      let la: number;
      let lb: number;
      // How far the edge stands over the ground across at the most, and under it: at its ends, and beside open ground at
      // that ground's knots between them.
      let proud = -Infinity;
      let sunk = -Infinity;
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
        // This edge is one straight run; the open ground across is drawn in `SURFACE_SUBDIVISIONS` pieces a tile and
        // curves. Where it dips under the run between the run's ends, a face's foot goes down by as much, or a gap shows
        // under the face. The foot is under the ground beyond either way.
        let dip = 0;
        for (const f of cliffKnotsBetween(ax, az, bx, bz)) {
          const g = smoothLevel(surface, ax + (bx - ax) * f, az + (bz - az) * f) * WORLD_PER_LEVEL;
          dip = Math.max(dip, ra + (rb - ra) * f - g);
          proud = Math.max(proud, ha + (hb - ha) * f - g);
          sunk = Math.max(sunk, Math.min(topY, g) - (ha + (hb - ha) * f));
        }
        la = ra - CLIFF_FOOT_SINK_LEVELS * WORLD_PER_LEVEL - dip;
        lb = rb - CLIFF_FOOT_SINK_LEVELS * WORLD_PER_LEVEL - dip;
        curved[i] = 1;
        // Beside a hump, a rise on a far line closes the edge against the ground as it is drawn, at its ends too
        // (`CLIFF_CHORD_MIN`).
        if (!seen && humpBeside(surface, x, y)) {
          const alongX = Math.abs(bx - ax) > Math.abs(bz - az);
          const overA = drawnOverField(surface, ax, az, alongX);
          const overB = drawnOverField(surface, bx, bz, alongX);
          if (overA > CLIFF_CHORD_MIN) ra += overA;
          if (overB > CLIFF_CHORD_MIN) rb += overB;
        }
      }
      acrossA[i] = ra;
      acrossB[i] = rb;
      proud = Math.max(proud, ha - ra, hb - rb);
      sunk = Math.max(sunk, Math.min(topY, ra) - ha, Math.min(topY, rb) - hb);
      const down = Math.min(ha - ra, hb - rb);
      if (down > CLIFF_STEP_MIN && !s.bay && seen) {
        kind[i] = EDGE_DROP;
        botA[i] = la;
        botB[i] = lb;
        const w = Math.min(CLIFF_BEVEL, Math.max(CLIFF_JOINT_HALF, down * 1.2));
        inset[i] = w;
        fall[i] = Math.min(w * CLIFF_BEVEL_FALL, down * 0.6);
        batter[i] = Math.min(CLIFF_BATTER, CLIFF_BATTER_MIN + CLIFF_BATTER_PER_UNIT * Math.max(ha - ra, hb - rb), CLIFF_BATTER_SHARE * down);
        // The map's own edge is a slice through the rock and no cliff: on a map whose outline curves it stands plumb. Leaning, each
        // block showed a lit side beside the plain wall of the next, a pale upright line down the front of the map.
        if (off && c.round !== null) batter[i] = 0;
      } else if (seen && proud > -CLIFF_STEP_MIN && (ha - la > EPS || hb - lb > EPS)) {
        // Level with the ground across, or a hair above it: the face that closes the step, and nothing else.
        kind[i] = EDGE_SKIRT;
        botA[i] = la;
        botB[i] = lb;
      } else if (!seen && sunk > EPS && (off || mask[nt] === 0)) {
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
    // The earth under the top reaches out under the bevels as far as a bevel stands over it: a bevel and a joint leave a
    // corner between them. A bevel that falls further than the earth lies under the top goes under the earth's own plane
    // part of the way out, and past that line the earth would lie OVER the bevel, a flat shelf of earth along the block's
    // edge: the earth stops on the line.
    const lies = CLIFF_UNDER_LEVELS * WORLD_PER_LEVEL;
    const earthOut = (i: number): number =>
      (batter[i] as number) + ((fall[i] as number) > lies ? (inset[i] as number) * (1 - lies / (fall[i] as number)) : 0);
    // (A block too narrow for that keeps its earth out to the batter line, as the faces stand.)
    let q3 = drops ? (cut((i) => (kind[i] === EDGE_DROP ? earthOut(i) : 0)) ?? q1) : null;
    // A block too small for its own bevels is drawn sharp: its polygon as it is.
    const edgeOf = (poly: readonly [readonly number[], readonly number[], readonly number[]] | null, i: number): number =>
      poly === null ? -1 : poly[2].indexOf(i);
    // THE WORN BANK cuts no bevel and leans no face: every block is drawn sharp, and its brow is in its normals (`browsOf`).
    let sharp = worn || (drops && (q1 === null || q2 === null)) || (joints && q2 === null);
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
    // THE WORN BANK: a bay's floor is the open ground's own tone. No earth lies at the foot.
    const tone = worn && s.bay ? colors.floor : (byTone[cliffAsTop(c, s) ? CLIFF_TOP : s.tone] as readonly [number, number, number]);
    /**
     * THE WORN BANK's brow, on the top: a corner of the top that lies on one of the block's drops carries the brow's normal
     * (half-way to that face's, which the face's head carries too), every other corner straight up. The light then turns
     * over the edge across the block's width, and the edge itself is no line. Null on a block with no drop.
     */
    const browsOf = (poly: readonly [readonly number[], readonly number[], readonly number[]]): [number, number, number][] | undefined => {
      if (!worn || !drops) return undefined;
      let any = false;
      const out: [number, number, number][] = poly[0].map((px, v) => {
        const pz = poly[1][v] as number;
        let sx = 0;
        let sz = 0;
        for (let i = 0; i < n; i++) {
          if (kind[i] !== EDGE_DROP) continue;
          const j = i + 1 === n ? 0 : i + 1;
          const ex = (part.xs[j] as number) - (part.xs[i] as number);
          const ez = (part.zs[j] as number) - (part.zs[i] as number);
          const el = Math.hypot(ex, ez);
          if (el < 1e-9) continue;
          const along = ((px - (part.xs[i] as number)) * ex + (pz - (part.zs[i] as number)) * ez) / el;
          const off = Math.abs((px - (part.xs[i] as number)) * ez - (pz - (part.zs[i] as number)) * ex) / el;
          if (off > 1e-6 || along < -1e-6 || along > el + 1e-6) continue;
          sx += ez / el;
          sz += -ex / el;
        }
        const sl = Math.hypot(sx, sz);
        if (sl < 1e-9) return [0, 1, 0];
        any = true;
        const [hx, hz] = flow(px, pz, sx / sl, sz / sl);
        return browNormal(hx, 0, hz);
      });
      return any ? out : undefined;
    };

    // Where the ground beyond a north or west side is lower no face shows, and the top would meet the ground past it at
    // nearly its own brightness. The top's last `cliffFarRim` tiles there are the darker rock.
    let body: readonly [readonly number[], readonly number[], readonly number[]] | null = topPoly;
    const cuts: [number, number, number][] = [];
    if (!s.bay) {
      for (let flank = 0; flank < 2 && body !== null; flank++) {
        const fx = flank === 0 ? x : x - 1;
        const fy = flank === 0 ? y - 1 : y;
        if (fx < 0 || fy < 0) continue;
        if (top - (levels[fy * width + fx] as number) < CLIFF_MIN_DROP_LEVELS) continue;
        // Where the wall is set back the top's edge is too, and the strip with it: it lies behind the floor, on whichever
        // block stands there. On the line itself only a block that touches the line has an edge.
        const back = cliffBayAt(c, x, y, flank === 0 ? 0 : -1, flank === 0 ? -1 : 0, flank === 0 ? s.x : s.z, flank === 0 ? y + 7919 : x);
        if (back <= 0 && !part.tags.includes(flank === 0 ? CLIFF_SIDE_N : CLIFF_SIDE_W)) continue;
        const a = flank === 0 ? 0 : 1;
        const b = flank === 0 ? 1 : 0;
        const rim = cliffFarRim(x, y, flank);
        if (rim <= 0) continue;
        const k = (flank === 0 ? y : x) + back + rim;
        const strip = clip(body[0].slice(), body[1].slice(), body[2].slice(), a, b, k, -9);
        if (strip === null || area(strip[0], strip[1]) <= 1e-7) continue;
        fan(strip[0], heightsOf(strip, 0), strip[1], colors.rim, browsOf(strip));
        cuts.push([a, b, k]);
        const rest = clip(body[0].slice(), body[1].slice(), body[2].slice(), -a, -b, -k, -9);
        body = rest !== null && area(rest[0], rest[1]) > 1e-7 ? rest : null;
      }
    }
    if (body !== null) fan(body[0], heightsOf(body, 0), body[1], tone, browsOf(body));
    // A cut puts a point on two of the top's edges that the bevel or the face under them does not have. On a straight wall it
    // lies on their line. Bent (`land.outline`) it leaves that line by up to 4 cm and the camera saw through: the sliver
    // between the edge's ends and the point is filled, in the tone of the face.
    if (c.round !== null && cuts.length > 0) {
      for (let i = 0; i < topPoly[0].length; i++) {
        const j = i + 1 === topPoly[0].length ? 0 : i + 1;
        const [ax, az, bx, bz] = [topPoly[0][i] as number, topPoly[1][i] as number, topPoly[0][j] as number, topPoly[1][j] as number];
        const at = cuts.map(([a, b, k]) => (k - a * ax - b * az) / (a * (bx - ax) + b * (bz - az))).filter((f) => f > 1e-3 && f < 1 - 1e-3).sort((f, g) => f - g);
        const line = [0, ...at, 1].map((f): [number, number] => [ax + (bx - ax) * f, az + (bz - az) * f]);
        if (at.length === 0 || line.every(([px, pz]) => roundShift(c.round as RoundField, px, pz).every((d) => d === 0))) continue;
        const base = positions.length / 3;
        for (const [px, pz] of line) vertex(px, cliffSeedHeight(c, s, x, y, px, pz), pz, px, pz, colors.face, -1, 0, 1, 0);
        for (let v = 1; v + 1 < line.length; v++) indices.push(base, base + v + 1, base + v);
      }
    }
    // The earth in the joints, under the top: the block's whole outline a finger down. Drawn AFTER the top, which lies
    // over all of it but the joints: the top has then written its depth, and the earth's pixels under it fail the depth
    // test before they are shaded. Drawn first, every pixel of a jointed block was shaded twice by the ground program.
    if (!sharp && joints) {
      const under = q3 ?? whole;
      fan(under[0], heightsOf(under, CLIFF_UNDER_LEVELS * WORLD_PER_LEVEL), under[1], colors.earth);
    }

    const rock = colors.face;
    /**
     * The side of the block at one end of the leaning face on edge `i`: a triangle on the edge beside it (`adj`, which runs
     * to or from corner `other`), from the face's foot at `(vx, vz)` up to the face's top corner `(tx, tz)` and back along
     * that edge to `CLIFF_CHEEK_DEPTH` behind the face's line. The block beside this one leans its own face by its own
     * amount, down to none, and where it leans more the camera looked through the gap into this block: a black wedge, wide
     * at the top. Drawn only on a side the camera can see, and not where that edge is a drop of this block's own, whose
     * face meets this one at a shared corner.
     */
    const cheek = (i: number, adj: number, other: number, vx: number, vz: number, tx: number, tz: number, th: number, bottom: number, before: boolean, ix: number, iz: number, ih: number): void => {
      const low = Math.min(bottom, th);
      if (th - low <= EPS) return;
      const ox = part.xs[other] as number;
      const oz = part.zs[other] as number;
      const wl = Math.hypot(ox - vx, oz - vz);
      if (wl < 1e-9) return;
      const wx = (ox - vx) / wl;
      const wz = (oz - vz) / wl;
      // Outward of the edge beside, in this winding: it runs `other -> corner` before the face and `corner -> other` after.
      const nx = before ? -wz : wz;
      const nz = before ? wx : -wx;
      const away = (): void => {
        // The edge beside looks away from the camera, so what the camera sees there is the side of whatever stands ACROSS
        // it: the rock beside this block, bare where this face leans back from the corner. From the foot up the face's
        // end to as high as that rock stands, and back to the corner. The inner corner of two walls is this, twice.
        if (kind[adj] === EDGE_DROP || kind[adj] === EDGE_SKIRT) return;
        const beside = Math.min(ih, before ? (acrossB[adj] as number) : (acrossA[adj] as number));
        const stands = Math.min(th, beside);
        const lean = Math.hypot(tx - vx, tz - vz);
        if (stands - low <= EPS || lean < 1e-9) return;
        // Open ground across climbs or falls along the line, and the rock's side is seen up to it all the way: to where
        // the face's end, rising from the foot, meets it.
        const far = before ? (acrossA[adj] as number) : (acrossB[adj] as number);
        const climb = beside < th && Number.isFinite(far) ? (far - beside) / wl : 0;
        const steep = (th - low) / lean;
        const reach = steep > climb ? Math.min(lean, (stands - low) / (steep - climb)) : lean;
        const cx = vx + ((tx - vx) * reach) / lean;
        const cz = vz + ((tz - vz) * reach) / lean;
        patch(cx, low + steep * reach, cz, vx, stands, vz, vx, low, vz, vx, low, vz, -nx, -nz, rock);
        if (beside - th <= EPS || ih - th <= EPS) return;
        // Above the face's top the block's edge is worn back along its bevel, and the rock beside shows over that too.
        const g = (beside - th) / (ih - th);
        patch(tx + (ix - tx) * g, beside, tz + (iz - tz) * g, vx, beside, vz, vx, th, vz, tx, th, tz, -nx, -nz, rock);
      };
      const flat = nx + nz;
      const bent = turned(nx, nz, vx, vz);
      if (flat <= -0.1 || bent <= -0.1) away();
      if (flat <= -0.1 && bent <= -0.1) return;
      if (kind[adj] === EDGE_DROP || kind[adj] === EDGE_SKIRT) {
        // The face beside stands on this corner too, down to its own foot: a block lower or higher than the one this face
        // stands over. Between the two feet the two leaning faces part: the gap is this face's corner and the two feet.
        const foot = before ? (botB[adj] as number) : (botA[adj] as number);
        const lean = Math.hypot(tx - vx, tz - vz);
        if (foot - low <= EPS || lean < 1e-9) return;
        const high = Math.min(foot, th);
        // Level, across the line from the corner to the face's top, on the camera's side.
        let gx = -(tz - vz) / lean;
        let gz = (tx - vx) / lean;
        if (gx + gz < 0) {
          gx = -gx;
          gz = -gz;
        }
        patch(tx, th, tz, vx, high, vz, vx, low, vz, vx, low, vz, gx, gz, rock);
        return;
      }
      const j2 = i + 1 === n ? 0 : i + 1;
      const ux = (part.xs[j2] as number) - (part.xs[i] as number);
      const uz = (part.zs[j2] as number) - (part.zs[i] as number);
      const ul = Math.hypot(ux, uz);
      if (ul < 1e-9) return;
      // How fast the edge beside runs in behind the face's line.
      const inward = (-uz * wx + ux * wz) / ul;
      if (inward <= 1e-6) return;
      const reach = Math.min(wl, CLIFF_CHEEK_DEPTH / inward);
      if (reach <= Math.hypot(tx - vx, tz - vz) + 1e-9) return;
      const rx = vx + wx * reach;
      const rz = vz + wz * reach;
      const rh = Math.max(th, cliffSeedHeight(c, s, x, y, rx, rz));
      patch(rx, rh, rz, tx, th, tz, vx, low, vz, vx, low, vz, nx, nz, rock);
    };
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ax = part.xs[i] as number;
      const az = part.zs[i] as number;
      const bx = part.xs[j] as number;
      const bz = part.zs[j] as number;
      if (rise[i] === 1) {
        // Faces into the tile, towards the camera: the winding of an east or a south face.
        // The riser's foot goes down to the earth at the back of the block, which lies a little under the block's top.
        const deep = sharp ? 0 : CLIFF_UNDER_LEVELS * WORLD_PER_LEVEL;
        if (curved[i] !== 1) {
          face(bx, bz, botB[i] as number, ax, az, botA[i] as number, bx, bz, (hs[j] as number) - deep, ax, az, (hs[i] as number) - deep, rock);
          continue;
        }
        // Against open ground the face's head follows that ground piece by piece, or the ground would stand over a
        // straight head between its ends and the camera would look under it.
        const ha = hs[i] as number;
        const hb = hs[j] as number;
        let f0 = 0;
        let t0 = Math.max(ha, botA[i] as number);
        for (const f1 of [...cliffKnotsBetween(ax, az, bx, bz), 1]) {
          const x1 = ax + (bx - ax) * f1;
          const z1 = az + (bz - az) * f1;
          const low1 = ha + (hb - ha) * f1;
          const t1 = f1 === 1 ? Math.max(hb, botB[i] as number) : Math.max(low1, Math.min(topY, smoothLevel(surface, x1, z1) * WORLD_PER_LEVEL));
          const x0 = ax + (bx - ax) * f0;
          const z0 = az + (bz - az) * f0;
          if (worn && s.bay) sill(x1, z1, t1, x0, z0, t0, low1 - deep, ha + (hb - ha) * f0 - deep);
          else face(x1, z1, t1, x0, z0, t0, x1, z1, low1 - deep, x0, z0, ha + (hb - ha) * f0 - deep, rock);
          f0 = f1;
          t0 = t1;
        }
        continue;
      }
      const ux = bx - ax;
      const uz = bz - az;
      const seen = edgeSeen(ax, az, bx, bz);
      if (kind[i] === EDGE_JOINT && seen && ((hs[i] as number) - (acrossA[i] as number) > EPS || (hs[j] as number) - (acrossB[i] as number) > EPS)) {
        // A joint is cut between two blocks of one height, but a tilted or worn top may stand a few centimetres under its
        // neighbour at one end of it, under the step that makes a drop. The joint's own small wall, from the earth in it
        // down past the lower block's top; between two level blocks none is drawn.
        const under = sharp ? 0 : CLIFF_UNDER_LEVELS * WORLD_PER_LEVEL;
        const sink = CLIFF_WALL_SINK_LEVELS * WORLD_PER_LEVEL;
        face(ax, az, (hs[i] as number) - under, bx, bz, (hs[j] as number) - under, ax, az, (acrossA[i] as number) - sink, bx, bz, (acrossB[i] as number) - sink, rock);
      }
      if (kind[i] !== EDGE_DROP && kind[i] !== EDGE_SKIRT) continue;
      // Where the face's top stands: on the batter line under a bevel, else on the edge itself.
      let tax = ax;
      let taz = az;
      let tbx = bx;
      let tbz = bz;
      let ta = hs[i] as number;
      let tb = hs[j] as number;
      const e1 = kind[i] === EDGE_DROP ? edgeOf(q1, i) : -1;
      const e2 = kind[i] === EDGE_DROP ? edgeOf(q2, i) : -1;
      // Where the bevel begins at each end, on the block's top: the face's own top where there is no bevel.
      let wax = ax;
      let waz = az;
      let wa = ta;
      let wbx = bx;
      let wbz = bz;
      let wb = tb;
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
        wax = iax;
        waz = iaz;
        wa = cliffSeedHeight(c, s, x, y, iax, iaz);
        wbx = ibx;
        wbz = ibz;
        wb = cliffSeedHeight(c, s, x, y, ibx, ibz);
        // The bevel: from the top's edge out and down to the batter line. The lighter rock: a worn edge is a clean one.
        fan(
          [ibx, iax, tax, tbx],
          [cliffSeedHeight(c, s, x, y, ibx, ibz), cliffSeedHeight(c, s, x, y, iax, iaz), ta, tb],
          [ibz, iaz, taz, tbz],
          colors.face
        );
      }
      if (!seen) continue;
      if (worn && s.bay) {
        sill(ax, az, ta, bx, bz, tb, botA[i] as number, botB[i] as number);
        continue;
      }
      face(tax, taz, ta, tbx, tbz, tb, ax, az, botA[i] as number, bx, bz, botB[i] as number, rock, worn && kind[i] === EDGE_DROP);
      if (uz - ux < 0 || turned(uz, -ux, (ax + bx) / 2, (az + bz) / 2) < 0) {
        // The face's foot stands sunk under what lies across the edge, so at that height the face is a little way in
        // from the edge, and a camera behind the face looked down between the two: the floor from the edge to the face.
        const fa = Math.min(ta, acrossA[i] as number);
        const fb = Math.min(tb, acrossB[i] as number);
        const ga = fa - (botA[i] as number) > EPS ? (fa - (botA[i] as number)) / (ta - (botA[i] as number)) : 0;
        const gb = fb - (botB[i] as number) > EPS ? (fb - (botB[i] as number)) / (tb - (botB[i] as number)) : 0;
        if (ga > 0 || gb > 0) {
          const under = CLIFF_UNDER_LEVELS * WORLD_PER_LEVEL;
          fan([ax, bx, bx + (tbx - bx) * gb, ax + (tax - ax) * ga], [fa - under, fb - under, Math.max(fb, botB[i] as number), Math.max(fa, botA[i] as number)], [az, bz, bz + (tbz - bz) * gb, az + (taz - az) * ga], rock);
        }
      }
      // A face that leans back leaves the block's own side open at each end, between the face and the edge it stood on.
      if (kind[i] === EDGE_DROP && e1 >= 0) {
        const prev = i === 0 ? n - 1 : i - 1;
        cheek(i, prev, prev, ax, az, tax, taz, ta, botA[i] as number, true, wax, waz, wa);
        cheek(i, j, j + 1 === n ? 0 : j + 1, bx, bz, tbx, tbz, tb, botB[i] as number, false, wbx, wbz, wb);
        // The bevel's own end. Beside an edge with no bevel the earth under the top runs on to the corner, above where
        // this bevel comes down to; beside a drop whose bevel falls less, that bevel does. From the face's top up to it.
        const earth = sharp ? 0 : CLIFF_UNDER_LEVELS * WORLD_PER_LEVEL;
        // Where the earth's own edge along this drop ends, at each end of it: the earth's corner there.
        const e3 = edgeOf(q3, i);
        const f3 = q3 === null || e3 < 0 ? -1 : e3 + 1 === q3[0].length ? 0 : e3 + 1;
        for (const [e, tx, tz, th, ix, iz, ih, vx, vz, low, k3] of [
          [prev, tax, taz, ta, wax, waz, wa, ax, az, Math.min(ta, botA[i] as number), e3],
          [j, tbx, tbz, tb, wbx, wbz, wb, bx, bz, Math.min(tb, botB[i] as number), f3],
        ] as const) {
          const up = Math.min(ih, kind[e] === EDGE_DROP ? cliffSeedHeight(c, s, x, y, tx, tz) - (fall[e] as number) : ih - earth);
          if (up - th <= EPS) continue;
          const g = (up - th) / (ih - th);
          // Beside an edge with no bevel the bevel carries on to that edge, up to the earth's corner on it.
          const own = kind[e] !== EDGE_DROP && q3 !== null && k3 >= 0;
          const cx = own ? (q3 as [number[], number[], number[]])[0][k3] as number : tx;
          const cz = own ? (q3 as [number[], number[], number[]])[1][k3] as number : tz;
          fan([tx, cx, tx + (ix - tx) * g], [th, up, up], [tz, cz, tz + (iz - tz) * g], rock);
          // And between two drops the two faces part on the way from the corner to their two tops: up from the higher of
          // their two feet (below it the gap is the lower face's own to close).
          const lean = Math.hypot(tx - vx, tz - vz);
          if (kind[e] !== EDGE_DROP || lean < 1e-9) continue;
          const side = -(tz - vz) + (tx - vx) < 0 ? -1 : 1;
          const from = Math.max(low, Math.min(th, e === j ? (botA[e] as number) : (botB[e] as number)));
          patch(tx, up, tz, vx, from, vz, vx, from, vz, tx, th, tz, (-(tz - vz) / lean) * side, ((tx - vx) / lean) * side, rock);
        }
      }
    }
  }
}

/** The corners of a stone's outline. */
const STONE_CORNERS = 5;

/**
 * One low stone: a five-cornered outline `half` long on its axis `(ax, az)` and `across` wide, a shoulder ring at 0.6 of
 * its height and 0.7 of its outline, and a crown. Its normals run from straight up at the crown to level at the foot, so
 * it is lit as a rounded thing. A side that faces away from the camera (which looks from +X and +Z) is not drawn.
 */
function pushWornStone(
  sink: TileSink,
  cx: number, cz: number, base: number,
  ax: number, az: number, half: number, across: number, rise: number,
  key: number,
  col: readonly [number, number, number]
): void {
  const positions = sink.positions;
  const cols = sink.colors;
  const indices = sink.indices;
  const normals = sink.normals as number[];
  const wallAlbedo = sink.wallAlbedo as number[];
  const groundUv = sink.groundUv as number[];
  const vertex = (px: number, py: number, pz: number, wall: number, nx: number, ny: number, nz: number): void => {
    positions.push(px, py, pz);
    cols.push(col[0], col[1], col[2]);
    normals.push(nx, ny, nz);
    wallAlbedo.push(wall);
    groundUv.push(px, pz);
  };
  const ox: number[] = [];
  const oz: number[] = [];
  for (let i = 0; i < STONE_CORNERS; i++) {
    const turn = ((i + (tileHash(key + i * 31, 6143) - 0.5) * 0.5) / STONE_CORNERS) * Math.PI * 2;
    const reach = 0.8 + 0.2 * tileHash(key + i * 17, 2713);
    const along = Math.cos(turn) * half * reach;
    const side = Math.sin(turn) * across * reach;
    // The axis and its left: with a turn that grows, the outline runs in the ground's own winding.
    ox.push(ax * along - az * side);
    oz.push(az * along + ax * side);
  }
  const foot = base - CLIFF_WORN_STONE_SUNK * WORLD_PER_LEVEL;
  const shoulder = base + rise * 0.6;
  const out = (i: number): [number, number] => {
    const l = Math.hypot(ox[i] as number, oz[i] as number);
    return l < 1e-9 ? [0, 0] : [(ox[i] as number) / l, (oz[i] as number) / l];
  };
  // The crown: a fan from the middle to the shoulder ring.
  const crown = positions.length / 3;
  vertex(cx, base + rise, cz, -1, 0, 1, 0);
  for (let i = 0; i < STONE_CORNERS; i++) {
    const [hx, hz] = out(i);
    vertex(cx + (ox[i] as number) * 0.7, shoulder, cz + (oz[i] as number) * 0.7, -1, hx * Math.SQRT1_2, Math.SQRT1_2, hz * Math.SQRT1_2);
  }
  for (let i = 0; i < STONE_CORNERS; i++) indices.push(crown, crown + 1 + ((i + 1) % STONE_CORNERS), crown + 1 + i);
  // The sides, shoulder to foot.
  for (let i = 0; i < STONE_CORNERS; i++) {
    const j = (i + 1) % STONE_CORNERS;
    const ux = (ox[j] as number) - (ox[i] as number);
    const uz = (oz[j] as number) - (oz[i] as number);
    const ul = Math.hypot(ux, uz);
    if (ul < 1e-9) continue;
    // Outward of the edge `i -> j` in this winding is `(uz, -ux)`. Away from the camera: not drawn.
    if (uz / ul - ux / ul < -0.6) continue;
    const [ix, iz] = out(i);
    const [jx, jz] = out(j);
    const at = positions.length / 3;
    vertex(cx + (ox[i] as number) * 0.7, shoulder, cz + (oz[i] as number) * 0.7, 1, ix * Math.SQRT1_2, Math.SQRT1_2, iz * Math.SQRT1_2);
    vertex(cx + (ox[j] as number) * 0.7, shoulder, cz + (oz[j] as number) * 0.7, 1, jx * Math.SQRT1_2, Math.SQRT1_2, jz * Math.SQRT1_2);
    vertex(cx + (ox[j] as number), foot, cz + (oz[j] as number), 1, jx, 0, jz);
    vertex(cx + (ox[i] as number), foot, cz + (oz[i] as number), 1, ix, 0, iz);
    indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }
}

/** Whether `(px, pz)` lies in the convex polygon, in the ground's winding. */
function inPart(part: CliffPart, px: number, pz: number): boolean {
  const n = part.xs.length;
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    const ux = (part.xs[j] as number) - (part.xs[i] as number);
    const uz = (part.zs[j] as number) - (part.zs[i] as number);
    // Outward is `(uz, -ux)`: a point outside has a positive reach along it.
    if ((px - (part.xs[i] as number)) * uz - (pz - (part.zs[i] as number)) * ux > 1e-9) return false;
  }
  return true;
}

/**
 * THE WORN BANK's stones on the rock tile `(x, y)` (see `CLIFF_WORN_STONE_RISE`): the broken line along each side that meets
 * open ground of the tile's own level, and on a cut tile the fallen stones on its bay floors. Called for every rock tile
 * that is a terrace, cut or not, after its top is drawn; draws nothing unless the cut is worn.
 */
export function pushCliffStones(sink: TileSink, c: CliffContext, input: TerrainInput, x: number, y: number, colors: CliffColors): void {
  if (!c.worn) return;
  const { width, height, levels } = c;
  const tile = y * width + x;
  // Rock only: a building is blocked too, and marks its own edge.
  if (input.decor === null || input.decor[tile] !== DECOR_RIDGE) return;
  // And only rock with a flat top: a cut tile, or a terrace. A smooth summit (a hump, a lifted crown) has a wandering edge
  // of its own and no level top for a stone to lie on.
  if (c.mask[tile] === 0 && (humpAt(c.surface, x, y) || !(c.surface.flat || isTerrace(c.surface, x, y)))) return;
  const top = levels[tile] as number;
  const topY = top * WORLD_PER_LEVEL;
  const cut = c.mask[tile] !== 0 ? cliffTile(c, x, y) : null;
  /** On a cut tile a stone lies only where the top under it is the tile's own level: not over a ledge or a bay. */
  const onTop = (px: number, pz: number): boolean => {
    if (cut === null) return true;
    for (const part of cut.parts) {
      if (!inPart(part, px, pz)) continue;
      return !part.seed.bay && Math.abs(cliffSeedHeight(c, part.seed, x, y, px, pz) - topY) < 1e-6;
    }
    return false;
  };
  // North, south, west, east: the step to the neighbour, and whether the side runs along x.
  const sides = [[0, -1, 1], [0, 1, 1], [-1, 0, 0], [1, 0, 0]] as const;
  for (let k = 0; k < sides.length; k++) {
    const [dx, dy, alongX] = sides[k] as (typeof sides)[number];
    const qx = x + dx;
    const qy = y + dy;
    if (qx < 0 || qy < 0 || qx >= width || qy >= height) continue;
    const q = qy * width + qx;
    if (input.blocked[q] !== 0 || (levels[q] as number) !== top) continue;
    // The side across the tile: open at this level too, and the rock is one tile thick here.
    const ox = x - dx;
    const oy = y - dy;
    const thin = ox >= 0 && oy >= 0 && ox < width && oy < height && input.blocked[oy * width + ox] === 0 && (levels[oy * width + ox] as number) === top;
    const inMost = thin ? CLIFF_WORN_STONE_IN_THIN : CLIFF_WORN_STONE_IN_MAX;
    const from = alongX === 1 ? x : y;
    const line = (alongX === 1 ? y + (dy > 0 ? 1 : 0) : x + (dx > 0 ? 1 : 0)) * 4 + k;
    const run = CLIFF_WORN_STONE_RUN_MIN + (CLIFF_WORN_STONE_RUN_MAX - CLIFF_WORN_STONE_RUN_MIN) * tileHash(from + 9001, line + 77);
    const start = CLIFF_WORN_STONE_RUN_END + (1 - run - 2 * CLIFF_WORN_STONE_RUN_END) * tileHash(from + 4409, line + 1213);
    const count = Math.max(1, Math.round(run / CLIFF_WORN_STONE_LENGTH));
    const each = run / count;
    for (let i = 0; i < count; i++) {
      const key = (from * 131 + line) * 16 + i;
      const along = from + start + (i + 0.5) * each;
      const half = (each / 2) * (0.7 + 0.25 * tileHash(key + 5, 331));
      const across = Math.min(CLIFF_WORN_STONE_ACROSS, half) * (0.6 + 0.4 * tileHash(key + 9, 733));
      const inward = Math.max(CLIFF_WORN_STONE_IN_MIN + (inMost - CLIFF_WORN_STONE_IN_MIN) * tileHash(key + 3, 1877), across + 0.05);
      const cx = alongX === 1 ? along : dx < 0 ? x + inward : x + 1 - inward;
      const cz = alongX === 1 ? (dy < 0 ? y + inward : y + 1 - inward) : along;
      const ax = alongX === 1 ? 1 : 0;
      const az = alongX === 1 ? 0 : 1;
      if (!onTop(cx, cz) || !onTop(cx + ax * half, cz + az * half) || !onTop(cx - ax * half, cz - az * half) || !onTop(cx - az * across, cz + ax * across) || !onTop(cx + az * across, cz - ax * across)) continue;
      const rise = (CLIFF_WORN_STONE_RISE_MIN + (CLIFF_WORN_STONE_RISE - CLIFF_WORN_STONE_RISE_MIN) * tileHash(key + 7, 2969)) * WORLD_PER_LEVEL;
      pushWornStone(sink, cx, cz, topY, ax, az, half, across, rise, key, colors.tread);
    }
  }
  if (cut === null) return;
  // The fallen stones: one bay floor in `CLIFF_WORN_FOOT_SHARE`, a stone at its middle as large as the floor has room for.
  for (const part of cut.parts) {
    const s = part.seed;
    if (!s.bay) continue;
    const n = part.xs.length;
    if (n < 3) continue;
    const key = Math.round(s.x * 1000) * 7 + Math.round(s.z * 1000) * 13;
    if (tileHash(key + 5003, 811) >= CLIFF_WORN_FOOT_SHARE) continue;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < n; i++) {
      cx += part.xs[i] as number;
      cz += part.zs[i] as number;
    }
    cx /= n;
    cz /= n;
    let room = Infinity;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ux = (part.xs[j] as number) - (part.xs[i] as number);
      const uz = (part.zs[j] as number) - (part.zs[i] as number);
      const ul = Math.hypot(ux, uz);
      if (ul < 1e-9) continue;
      room = Math.min(room, -((cx - (part.xs[i] as number)) * uz - (cz - (part.zs[i] as number)) * ux) / ul);
    }
    const half = Math.min(CLIFF_WORN_FOOT_MAX, room * 0.8);
    if (!(half >= CLIFF_WORN_FOOT_MIN)) continue;
    const turn = tileHash(key + 61, 4099) * Math.PI;
    const rise = (CLIFF_WORN_STONE_RISE_MIN + (CLIFF_WORN_STONE_RISE - CLIFF_WORN_STONE_RISE_MIN) * tileHash(key + 7, 2969)) * WORLD_PER_LEVEL;
    pushWornStone(sink, cx, cz, cliffSeedHeight(c, s, x, y, cx, cz), Math.cos(turn), Math.sin(turn), half, half * (0.6 + 0.3 * tileHash(key + 9, 733)), rise, key, colors.tread);
  }
}
