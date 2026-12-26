/**
 * MOCK (GH-3187, the lead: "Yes, mock it first"): a `^` cliff drawn as jointed, bedded limestone and not as a slab.
 *
 * Today a ridge tile is one flat quad and a vertical wall (`ground.ts`), so a `^` area reads as a concrete block. With
 * `TerrainInput.cliffs` set (the sandbox switch `&cliffs`, nothing else sets it), every ridge terrace tile that stands at least one
 * level above one of its eight neighbours is re-cut into LEDGES.
 *
 * THE SHAPE (round 2; the reference photographs are listed in the issue's notes, links only). Round 1 cut a tile into the cells of
 * scattered seeds, each with its own height: a row of upright blocks. Limestone lies in level beds, so:
 *  - Beds. A ledge's top is a bedding plane (`CLIFF_COURSES`) that stands at one height all over the map, and a ledge is the band
 *    of a tile between two lines beside the wall, so it runs on from tile to tile. `CLIFF_LEDGE_KEEP` of the planes carry a
 *    ledge: thick ledges and thin ones.
 *  - Blocks. Along a wall the rock is in cells `CLIFF_CELL` long; a third of their ends are cracks. From crack to crack a ledge is
 *    one block with one straight front that lies a little across the wall, so no front is parallel to the tile grid.
 *  - Stretches. A slow field makes a stretch steep (a tall first face, one thin ledge) or broken (the least first face, two or
 *    three ledges stepping back). A corner is broken; a rock one level high is steep.
 *  - The foot. A block's first face is on the tile line at one crack and at most `CLIFF_FOOT_IN_MAX` inside it at the other. It
 *    never steps outward.
 *  - Faces stand plumb and show their beds in the two rock tones. Earth is only what shows in a crack and at the back of a ledge.
 *
 * WHAT THE PLAYER SEES STILL EQUALS WHAT THE SIM DOES. Each rule is held by `land-mock.test.ts`:
 *  - nothing is drawn outside the blocked tile, and nothing rises above the tile's own level (no spire, GH-2026);
 *  - the first rock met from a drop's line stands at least half the drop and 0.4 m over the ground, within `CLIFF_FOOT_IN_MAX`
 *    of the line, so a blocked tile never ramps down to open ground;
 *  - an open tile's own geometry does not change by a byte.
 *
 * LIGHT. Unlike today's walls, which carry the UP normal and an authored darker colour, every face here carries its own normal
 * and the plain rock tone: the scene's sun and sky shade it, so a face towards the sun is bright and an east face is in shade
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


/** A bay is the wedge of ground inside the tile line where a first face lies across it. Within this many tiles of a tile's
 *  other dropping side there is none: the face stands on the line. */
export const CLIFF_BAY_MAX = 0.3;
/** The most of a neighbouring edge a cut along one edge of a block may take. Under a half, so two cuts never meet. */
export const CLIFF_CUT_SHARE = 0.45;
/** A face leans back by at most this share of its own height (19 degrees), so a low step is not a ramp. */
export const CLIFF_BATTER_SHARE = 0.35;
/** How far a bay floor stands above the open ground it continues, in levels (1.5 cm), so the two never fight for a pixel. */
export const CLIFF_BAY_LIFT_LEVELS = 0.02;
/** Within this many tiles of plain rock of its own level, a top block's dip and tilt fade out, so no step shows on that line. */
export const CLIFF_PIN_REACH = 0.3;
/** A bay's floor is talus: it rises this much a tile towards the rock (0.2 is 11 degrees, 18 cm at the deepest bay's back). */
export const CLIFF_TALUS_SLOPE = 0.2;

/**
 * ROUND 2 (the lead: "better than the original but still needs improvement"; the manager's list of 27 Dec): limestone lies in
 * level layers. A cliff is cut as long ledges that stand at the same heights all along it, not as a row of upright blocks.
 *
 * `cliffBroken` reads a slow field on the drop line itself: 0 is a steep stretch, where the foot face takes most of the drop and
 * the ledges step back over `CLIFF_BAND_STEEP` of a tile; 1 is a broken stretch, where the foot face is the least the outline
 * allows and the ledges climb back over `CLIFF_BAND_BROKEN`, nearly the whole tile. Between them the wall's height changes.
 */
export const CLIFF_BAND_STEEP = 0.2;
export const CLIFF_BAND_BROKEN = 0.75;
/** How much of the drop above the least foot face a steep stretch's foot face also takes. */
export const CLIFF_FOOT_STEEP = 0.8;
/** The slow field: its period in tiles, octaves, gain, and the band of it that turns a steep stretch into a broken one. */
export const CLIFF_STRETCH_PERIOD = 3.2;
export const CLIFF_STRETCH_OCTAVES = 2;
export const CLIFF_STRETCH_GAIN = 2.6;
export const CLIFF_STRETCH_LO = -0.15;
export const CLIFF_STRETCH_HI = 0.45;
const CLIFF_STRETCH_SEED = 7457;
/** A ledge thinner than this under the tile's own level is not cut, in levels (6 cm): the top carries on to the next bed. */
export const CLIFF_BED_MIN_LEVELS = 0.08;
/** The share of the drop the foot face takes, and its least height in levels (0.52 level is 0.4 m). */
export const CLIFF_FOOT_SHARE = 0.5;
export const CLIFF_FOOT_MIN_LEVELS = 0.52;
/** A neighbour is a foot when it lies at least this many levels below the tile. */
export const CLIFF_MIN_DROP_LEVELS = 1;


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
/** The share of the lean a plumb bed takes, against 1 for a leaning one. */
export const CLIFF_COURSE_PLUMB = 0.15;
/** The bed lines on a face: thicknesses in levels, repeated up the whole map, so a line runs level along a cliff (17 to 50 cm). */
export const CLIFF_COURSES: readonly number[] = [0.46, 0.3, 0.66, 0.22, 0.52, 0.36];
/** A bed line nearer than this to a face's top or bottom is not cut, in world units (6 cm). */
export const CLIFF_COURSE_MARGIN = 0.02;
/** A neighbouring block this much lower, in world units (3.6 cm), makes the edge between them a drop. */
export const CLIFF_STEP_MIN = 0.012;
/** How far a face between two blocks runs below the lower block's top, in levels, so no gap opens under its bevel. */
export const CLIFF_WALL_SINK_LEVELS = 0.35;
/** How far a foot face runs below the open ground it meets, in levels (about 6 cm). */
export const CLIFF_FOOT_SINK_LEVELS = 0.08;

const EPS = 1e-6;

/** What a block's top is drawn as. */
/** What lies in a joint and at the back of a ledge: the theme's earth this far toward its rock (`ground.ts`). At a half the
 * real frame drew a red line along every ledge. */
export const CLIFF_EARTH_ROCK = 0.75;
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
  /** A block of the banded cut: its faces stand plumb on its own outline, and every joint it has is a crack. */
  readonly strata?: boolean;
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
  /** Round 1's seed tables; the banded cut keeps its own (`fields`, `tiles`). */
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

/** 0 on a steep stretch of the drop line through `(px, pz)`, 1 on a broken one; the same from either tile along the line. */
export function cliffBroken(px: number, pz: number): number {
  const v = fbm2(px, pz, CLIFF_STRETCH_PERIOD, CLIFF_STRETCH_OCTAVES, CLIFF_STRETCH_SEED) * CLIFF_STRETCH_GAIN;
  const t = Math.min(1, Math.max(0, (v - CLIFF_STRETCH_LO) / (CLIFF_STRETCH_HI - CLIFF_STRETCH_LO)));
  return t * t * (3 - 2 * t);
}

/**
 * The bedding plane at or under `level`, in LEVELS, and its number. The planes are the lines `coursed` draws on every face
 * (`CLIFF_COURSES`), at the same heights all over the map: a ledge's top is a line of the face beside it.
 */
export function cliffBedBelow(level: number): { level: number; bed: number } {
  let period = 0;
  for (const t of CLIFF_COURSES) period += t;
  const turns = Math.floor(level / period);
  let at = turns * period;
  let bed = turns * CLIFF_COURSES.length;
  for (let k = 0; k < CLIFF_COURSES.length; k++) {
    const next = at + (CLIFF_COURSES[k] as number);
    if (next > level + 1e-9) break;
    at = next;
    bed++;
  }
  return { level: at, bed };
}

/** The share of the drop the foot face takes. */
export function cliffFootShare(drop: number): number {
  return Math.min(1, Math.max(CLIFF_FOOT_SHARE, CLIFF_FOOT_MIN_LEVELS / drop));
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

/** The seeds tile `(x, y)` scatters for itself. A tile always has one. */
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
 * ROUND 2, the second cut (the tech artist's read of the first: every block had its own height and outline, so no ledge line
 * carried along the wall). A tile is no longer cut into the cells of scattered seeds. Along a wall the rock is cut into CELLS,
 * `CLIFF_CELL` of a tile long and standing at the same places all over the map, and inside one cell everything is constant: how
 * far the foot steps in, how steep the stretch is, how deep each ledge starts. So a ledge's front is a straight line beside the
 * wall that jogs at a cell's end, its top is a bedding plane that stands at one height all over the map, and it runs on into the
 * next tile.
 */
export const CLIFF_CELL = 0.4;
/**
 * ROUND 2, the third cut (the manager's read of the second: "smooth, clean sheets, like a paper contour model"; the weathering
 * is the main thing). The beds stay level; what is broken is everything across them:
 *  - a cell's end stands up to `CLIFF_CELL_JITTER` of a cell off its even place, so the upright joints are 0.5 to 1.9 m apart;
 *  - `CLIFF_JOG_SHARE` of the cells of a ledge are set 20 to 40 cm forward or back of the block's own front (the tech
 *    artist's second read: at 10 to 30 the lowest face lost its depth), and
 *    `CLIFF_NOTCH_SHARE` of them much further back: a corner gone, a notch in the rim;
 *  - the first face of `CLIFF_FOOT_JOG_SHARE` of the cells stands 20 to 30 cm inside its block's line;
 *  - a bed with no ledge of its own shows, in `CLIFF_SHELF_SHARE` of the cells, as a narrow shelf under the ledge above it;
 *  - at a wall's end (the tile's other dropping side) the band is `CLIFF_END_BAND` at most, so the end steps down in two or
 *    three ledges and is not one low square slab.
 * And no break is a plumb square slot (the tech artist's read of that cut: "old block masonry"):
 *  - `CLIFF_SKEW_SHARE` of the cells have a front that lies 15 to 31 degrees across the wall;
 *  - a cell between two others may BRIDGE them (`CLIFF_BRIDGE_SHARE`): its front runs from the one's to the other's, so two
 *    square jogs become one oblique face, a corner knocked off in plan;
 *  - in `CLIFF_THROUGH_SHARE` of the cells the set-back is the same on every ledge: a crack that runs up through the beds;
 *  - on a side the camera sees from behind (north, west) nothing is notched and the set-backs are halved: a pit in the far
 *    rim read as a hole in the top.
 */
export const CLIFF_CELL_JITTER = 0.6;
/** A cell's end nearer a tile line than this is not cut: the tile line is the end there. */
export const CLIFF_CELL_SNAP = 0.03;
export const CLIFF_JOG_SHARE = 0.6;
export const CLIFF_JOG_MIN = 0.067;
export const CLIFF_JOG_MAX = 0.133;
/** The first face's own set-back, 20 to 30 cm: with its block's wedge it stays within `CLIFF_FOOT_IN_MAX` of the line. */
export const CLIFF_FOOT_JOG_MIN = 0.067;
export const CLIFF_FOOT_JOG_MAX = 0.1;
export const CLIFF_NOTCH_SHARE = 0.1;
export const CLIFF_NOTCH_MIN = 0.17;
export const CLIFF_NOTCH_MAX = 0.26;
export const CLIFF_FOOT_JOG_SHARE = 0.45;
export const CLIFF_SHELF_SHARE = 0.35;
export const CLIFF_SHELF_MIN = 0.025;
export const CLIFF_SHELF_MAX = 0.08;
/**
 * At a wall's end (within `CLIFF_CORNER_BROKEN_REACH` of the tile's other dropping side) the ledges of the two walls meet, and
 * what is left of the tile's own level is the square the two top fronts leave. So the band there is no deeper than this: the
 * end steps down in two or three ledges and the top keeps a third of the tile, where a full band left one low square slab.
 */
export const CLIFF_END_BAND = 0.42;

export const CLIFF_SKEW_SHARE = 0.5;
export const CLIFF_SKEW_MIN = 0.27;
export const CLIFF_SKEW_MAX = 0.6;
/** The most a skewed front moves from one end of its cell to the other, in tiles. */
export const CLIFF_SKEW_RUN = 0.12;
export const CLIFF_BRIDGE_SHARE = 0.3;
export const CLIFF_THROUGH_SHARE = 0.35;
/** The share of a set-back a far side keeps. */
export const CLIFF_FAR_SHARE = 0.5;

/** Where cell `k` starts along a wall, in tiles: the same line all over the map. */
export function cliffCellLine(k: number): number {
  return (k + CLIFF_CELL_JITTER * (tileHash(k + 9341, 5501) - 0.5)) * CLIFF_CELL;
}

/** The cell a point along a wall stands in. */
export function cliffCellOf(at: number): number {
  let k = Math.floor(at / CLIFF_CELL);
  while (cliffCellLine(k) > at) k--;
  while (cliffCellLine(k + 1) <= at) k++;
  return k;
}

/** How far cell `cell` of the ledge at `level` stands back of its block's front, in tiles; negative is forward. */
export function cliffJog(cell: number, level: number, lineKey: number): number {
  // A crack that runs up through the beds: the cell's roll is the same on every ledge.
  const through = tileHash(cell * 67 + 18013, lineKey * 37 + 3) < CLIFF_THROUGH_SHARE;
  const key = cell * 53 + (through ? 0 : Math.round(level * 64) * 131) + 15013;
  const roll = tileHash(key, lineKey * 23 + 1);
  if (roll >= CLIFF_JOG_SHARE) return 0;
  const size = tileHash(key + 97, lineKey * 23 + 5);
  if (roll < CLIFF_JOG_SHARE * CLIFF_NOTCH_SHARE) return CLIFF_NOTCH_MIN + (CLIFF_NOTCH_MAX - CLIFF_NOTCH_MIN) * size;
  return (tileHash(key + 193, lineKey * 23 + 9) < 0.5 ? -1 : 1) * (CLIFF_JOG_MIN + (CLIFF_JOG_MAX - CLIFF_JOG_MIN) * size);
}

/** The slope of cell `cell`'s front across the wall, for a cell `width` tiles long; 0 for a front that runs with its block's. */
export function cliffSkew(cell: number, level: number, lineKey: number, width: number): number {
  const key = cell * 73 + Math.round(level * 64) * 139 + 19001;
  const roll = tileHash(key, lineKey * 41 + 3);
  if (roll >= CLIFF_SKEW_SHARE) return 0;
  const want = CLIFF_SKEW_MIN + (CLIFF_SKEW_MAX - CLIFF_SKEW_MIN) * tileHash(key + 79, lineKey * 41 + 7);
  return (roll < CLIFF_SKEW_SHARE / 2 ? -1 : 1) * Math.min(want, CLIFF_SKEW_RUN / Math.max(width, 1e-6));
}

/** Whether cell `cell` of the ledge at `level` bridges its two neighbours. Never two in a row. */
export function cliffBridge(cell: number, level: number, lineKey: number): boolean {
  const roll = (k: number): number => tileHash(k * 71 + Math.round(level * 64) * 149 + 20011, lineKey * 43 + 3);
  const mine = roll(cell);
  return mine < CLIFF_BRIDGE_SHARE && mine < roll(cell - 1) && mine < roll(cell + 1);
}

/** How far the first face of cell `cell` stands inside its block's line, in tiles. */
export function cliffFootJog(cell: number, lineKey: number): number {
  const key = cell * 59 + 16007;
  if (tileHash(key, lineKey * 29 + 3) >= CLIFF_FOOT_JOG_SHARE) return 0;
  return CLIFF_FOOT_JOG_MIN + (CLIFF_FOOT_JOG_MAX - CLIFF_FOOT_JOG_MIN) * tileHash(key + 89, lineKey * 29 + 7);
}

/** The width of the shelf a ledgeless bed at `level` shows in cell `cell`, in tiles; 0 in most cells. */
export function cliffShelf(cell: number, level: number, lineKey: number): number {
  const key = cell * 61 + Math.round(level * 64) * 137 + 17011;
  if (tileHash(key, lineKey * 31 + 3) >= CLIFF_SHELF_SHARE) return 0;
  return CLIFF_SHELF_MIN + (CLIFF_SHELF_MAX - CLIFF_SHELF_MIN) * tileHash(key + 83, lineKey * 31 + 7);
}
/** The share of bedding planes that carry a ledge: the others are only lines on a face, so ledges are thick and thin. */
export const CLIFF_LEDGE_KEEP = 0.6;
/** How far one cell's ledge starts before or after its neighbours', as a share of the ledge's depth. */
export const CLIFF_LEDGE_WANDER = 0.4;
/**
 * A block's front does not run beside the wall: it lies across it at up to this slope (about 12 degrees), one way or the other,
 * and never by more than `CLIFF_LEDGE_SKEW_SHARE` of the ledge's own depth from end to end, so a front never reaches the foot.
 */
export const CLIFF_LEDGE_SKEW_MIN = 0.08;
export const CLIFF_LEDGE_SKEW_MAX = 0.17;
export const CLIFF_LEDGE_SKEW_SHARE = 0.55;
/** A drop of this many levels or fewer is always a steep stretch: a low rock must not read as a step a vehicle could climb. */
export const CLIFF_LOW_DROP_LEVELS = 1;
/** No ledge starts deeper in than this, in tiles: the tile behind is plain rock. */
export const CLIFF_DEPTH_MAX = 0.94;
/** On a tile that drops on two opposite sides, no deeper than this: its own level keeps the middle, so it is not a low pad. */
export const CLIFF_DEPTH_MAX_NARROW = 0.3;
/**
 * The foot (the tech artist's second read: a bay's floor read as a strip of open earth inside the outline, and the long front as
 * a ruled line). A bay is no longer a floor: the first face of a block lies a little across the tile line, on the line at one
 * crack and at most `CLIFF_FOOT_IN_MAX` of a tile inside it at the other, so what shows of the ground is a thin wedge. This
 * share of blocks stand on the line from end to end.
 */
export const CLIFF_FOOT_IN_MAX = 0.14;
export const CLIFF_FOOT_IN_SLOPE_MIN = 0.05;
export const CLIFF_FOOT_IN_SLOPE_MAX = 0.13;
export const CLIFF_FOOT_ON_LINE = 0.35;
/** Within this many tiles of the tile's other dropping side a stretch is a broken one: a corner steps back, it is not a tower. */
export const CLIFF_CORNER_BROKEN_REACH = 0.5;
export const CLIFF_CORNER_BROKEN = 0.85;
/** The share of cell ends along a ledge that show as an upright crack. */
export const CLIFF_CRACK_SHARE = 0.25;

interface CliffRect {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
  /** `f[v * n + k]`: the four corners (north-west, north-east, south-east, south-west) of "at `steps[v]` or more by lower tile `k`". */
  readonly f: readonly (readonly [number, number, number, number])[];
}

interface CliffField {
  readonly top: number;
  /** The lower tiles around, as steps from this one, and each one's level. */
  readonly ndx: readonly number[];
  readonly ndy: readonly number[];
  readonly foot: readonly number[];
  /** The levels a point of this tile can stand at, rising: the least first rock, the ledges' planes, the tile's own level. */
  readonly steps: readonly number[];
  readonly xs: readonly number[];
  readonly zs: readonly number[];
  readonly rects: readonly CliffRect[];
}

/** Whether bedding plane `bed` carries a ledge. */
export function cliffLedgePlane(bed: number): boolean {
  return tileHash(bed + 6007, 3301) < CLIFF_LEDGE_KEEP;
}

/** How far the first face stands inside the tile line at `at` along a wall, in tiles: 0 at one crack of its block, rising to the other. */
export function cliffFootIn(dir: number, lineKey: number, at: number, cell: number = cliffCellOf(at)): number {
  // The foot's own blocks: the cracks of a "ledge" no height has.
  const level = -9;
  const block = cliffBlock(level, dir, cell);
  let end = block + 1;
  while (end < block + 14 && !cliffCrack(end, level, dir)) end++;
  const key = block * 37 + 12007;
  if (tileHash(key, lineKey * 19 + 3) < CLIFF_FOOT_ON_LINE) return 0;
  const slope = CLIFF_FOOT_IN_SLOPE_MIN + (CLIFF_FOOT_IN_SLOPE_MAX - CLIFF_FOOT_IN_SLOPE_MIN) * tileHash(key + 101, lineKey * 19 + 7);
  const from = tileHash(key + 211, lineKey * 19 + 11) < 0.5 ? at - cliffCellLine(block) : cliffCellLine(end) - at;
  return Math.min(CLIFF_FOOT_IN_MAX, Math.max(0, slope * from));
}

const fields = new WeakMap<CliffContext, Map<number, CliffField>>();

function cliffField(c: CliffContext, x: number, y: number): CliffField {
  let byTile = fields.get(c);
  if (byTile === undefined) {
    byTile = new Map();
    fields.set(c, byTile);
  }
  const tile = y * c.width + x;
  const cached = byTile.get(tile);
  if (cached !== undefined) return cached;
  const top = c.levels[tile] as number;
  const ndx: number[] = [];
  const ndy: number[] = [];
  const foot: number[] = [];
  let floor = -Infinity;
  const lower = (dx: number, dy: number): boolean => {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) return false;
    return top - (c.levels[ny * c.width + nx] as number) >= CLIFF_MIN_DROP_LEVELS;
  };
  let alongX = false;
  let alongZ = false;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if ((dx === 0 && dy === 0) || !lower(dx, dy)) continue;
      // A corner's lower tile beside a side's lower tile is never the nearer of the two.
      if (dx !== 0 && dy !== 0 && (lower(dx, 0) || lower(0, dy))) continue;
      const level = c.levels[(y + dy) * c.width + x + dx] as number;
      ndx.push(dx);
      ndy.push(dy);
      foot.push(level);
      if (dx !== 0 && dy !== 0) continue;
      if (dx !== 0) alongZ = true;
      else alongX = true;
    }
  }
  // Every lower tile round the tile sets the floor: the first rock stands a face above the highest ground beside it.
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if ((dx === 0 && dy === 0) || !lower(dx, dy)) continue;
      const level = c.levels[(y + dy) * c.width + x + dx] as number;
      floor = Math.max(floor, level + (top - level) * cliffFootShare(top - level));
    }
  }
  const n = ndx.length;
  const steps: number[] = [floor];
  // Whether a step carries a ledge of its own. Every plane is a step, because a steep stretch's first face rises to the
  // highest plane under its `base` whether that plane carries a ledge or not: a face has to end on a bed.
  const kept: boolean[] = [true];
  for (let at = cliffBedBelow(floor), guard = 0; guard < 48; guard++) {
    const count = CLIFF_COURSES.length;
    const next = at.level + (CLIFF_COURSES[((at.bed % count) + count) % count] as number);
    if (next >= top - CLIFF_BED_MIN_LEVELS) break;
    at = { level: next, bed: at.bed + 1 };
    if (next > floor + CLIFF_BED_MIN_LEVELS) {
      steps.push(next);
      kept.push(cliffLedgePlane(at.bed));
    }
  }
  steps.push(top);
  kept.push(true);
  // The tile's own lines: a cell's end across each wall. Where the rock turns a corner the tile is one rectangle, so the fronts
  // cross the corner as straight cuts, not arcs.
  const lines = (from: number, cells: boolean): number[] => {
    const out = [from];
    if (cells) {
      for (let k = cliffCellOf(from) + 1; cliffCellLine(k) < from + 1 - CLIFF_CELL_SNAP; k++) if (cliffCellLine(k) > from + CLIFF_CELL_SNAP) out.push(cliffCellLine(k));
    }
    out.push(from + 1);
    return out;
  };
  const xs = lines(x, alongX);
  const zs = lines(y, alongZ);
  const rects: CliffRect[] = [];
  for (let zi = 0; zi + 1 < zs.length; zi++) {
    for (let xi = 0; xi + 1 < xs.length; xi++) {
      const x0 = xs[xi] as number;
      const x1 = xs[xi + 1] as number;
      const z0 = zs[zi] as number;
      const z1 = zs[zi + 1] as number;
      const cx = cliffCellOf((x0 + x1) / 2);
      const cz = cliffCellOf((z0 + z1) / 2);
      const f: [number, number, number, number][] = [];
      for (let k = 0; k < steps.length * n; k++) f.push([0, 0, 0, 0]);
      for (let k = 0; k < n; k++) {
        const dx = ndx[k] as number;
        const dy = ndy[k] as number;
        const nx = x + dx;
        const ny = y + dy;
        const orth = dx === 0 || dy === 0;
        // The cell's own point on the drop line, and what the cell holds constant.
        const lx = dx > 0 ? x + 1 : dx < 0 ? x : (cliffCellLine(cx) + cliffCellLine(cx + 1)) / 2;
        const lz = dy > 0 ? y + 1 : dy < 0 ? y : (cliffCellLine(cz) + cliffCellLine(cz + 1)) / 2;
        const cell = !orth ? 0 : dx !== 0 ? cz : cx;
        const lineKey = !orth ? 0 : dx !== 0 ? lx * 2 + 1 : lz * 2;
        // A bay opens on a side, never at a corner: within a bay's depth of the tile's other dropping side the foot stands on
        // the line, so the ground a bay continues is always the ground of the one foot nearest it.
        const atCorner =
          orth &&
          (dx !== 0
            ? (lower(0, -1) && z0 < y + CLIFF_BAY_MAX) || (lower(0, 1) && z1 > y + 1 - CLIFF_BAY_MAX)
            : (lower(-1, 0) && x0 < x + CLIFF_BAY_MAX) || (lower(1, 0) && x1 > x + 1 - CLIFF_BAY_MAX));
        const dir = dx !== 0 ? 1 : 0;
        const deepest = orth && lower(-dx, -dy) ? CLIFF_DEPTH_MAX_NARROW : CLIFF_DEPTH_MAX;
        // A side the camera sees from behind, and the outward corner of the rock.
        const far = dx < 0 || dy < 0;
        const ownInset = (cc: number, a: number): number => Math.min(CLIFF_FOOT_IN_MAX, cliffFootIn(dir, lineKey, a, cc) + cliffFootJog(cc, lineKey));
        // (At a corner the first face stands on the line: the ground a bay continues is the ground of one foot only.)
        const insetAt = (a: number): number => {
          if (!orth || atCorner) return 0;
          if (!cliffBridge(cell, -9, lineKey)) return ownInset(cell, a);
          const a0 = cliffCellLine(cell);
          const a1 = cliffCellLine(cell + 1);
          const from = ownInset(cell - 1, a0);
          return from + (ownInset(cell + 1, a1) - from) * Math.min(1, Math.max(0, (a - a0) / (a1 - a0)));
        };
        // One cell's own front on the ledge at `level`: its block's straight line, set forward or back, and skewed.
        const ownFront = (cc: number, a: number, level: number, depth: number): number => {
          const block = cliffBlock(level, dir, cc);
          let end = block + 1;
          while (end < block + 14 && !cliffCrack(end, level, dir)) end++;
          const key = block * 31 + Math.round(level * 64) + 8111;
          const start = depth * (1 + CLIFF_LEDGE_WANDER * (2 * tileHash(key, lineKey * 17 + 5) - 1));
          const roll = tileHash(key + 211, lineKey * 17 + 9);
          const want = (roll < 0.5 ? -1 : 1) * (CLIFF_LEDGE_SKEW_MIN + (CLIFF_LEDGE_SKEW_MAX - CLIFF_LEDGE_SKEW_MIN) * tileHash(key + 307, lineKey * 17 + 13));
          const length = cliffCellLine(end) - cliffCellLine(block);
          const slope = Math.sign(want) * Math.min(Math.abs(want), (CLIFF_LEDGE_SKEW_SHARE * Math.max(0, start) * 2) / length);
          const line = start + slope * (a - (cliffCellLine(block) + cliffCellLine(end)) / 2);
          // A plane under the first face has no front of its own to break.
          if (depth <= 0) return line;
          const c0 = cliffCellLine(cc);
          const c1 = cliffCellLine(cc + 1);
          const jog = cliffJog(cc, level, lineKey);
          // A rock one level high keeps its block's plain front: its own level has to be reached within 0.45 of a tile, or it
          // reads as a stair. A far side: no notch, and half the set-back.
          if (top - (foot[k] as number) <= CLIFF_LOW_DROP_LEVELS) return line;
          const quiet = far;
          const moved = (quiet ? CLIFF_FAR_SHARE * Math.max(-CLIFF_JOG_MAX, Math.min(CLIFF_JOG_MAX, jog)) : jog) + (quiet ? CLIFF_FAR_SHARE : 1) * cliffSkew(cc, level, lineKey, c1 - c0) * (a - (c0 + c1) / 2);
          return line + moved;
        };

        const nearCorner =
          orth &&
          dx >= 0 &&
          dy >= 0 &&
          (dx !== 0
            ? (lower(0, -1) && z0 < y + CLIFF_CORNER_BROKEN_REACH) || (lower(0, 1) && z1 > y + 1 - CLIFF_CORNER_BROKEN_REACH)
            : (lower(-1, 0) && x0 < x + CLIFF_CORNER_BROKEN_REACH) || (lower(1, 0) && x1 > x + 1 - CLIFF_CORNER_BROKEN_REACH));
        const drop = top - (foot[k] as number);
        const broken = Math.max(cliffBroken(lx, lz), nearCorner ? CLIFF_CORNER_BROKEN : 0) * Math.min(1, Math.max(0, drop - CLIFF_LOW_DROP_LEVELS));
        const band = Math.min(nearCorner ? CLIFF_END_BAND : Infinity, CLIFF_BAND_STEEP + (CLIFF_BAND_BROKEN - CLIFF_BAND_STEEP) * broken);
        const least = cliffFootShare(drop);
        const base = (foot[k] as number) + drop * (least + (1 - least) * CLIFF_FOOT_STEEP * (1 - broken));
        for (let q = 0; q < 4; q++) {
          const px = q === 0 || q === 3 ? x0 : x1;
          const pz = q < 2 ? z0 : z1;
          const inset = insetAt(dir === 1 ? pz : px);
          const e = Math.hypot(Math.max(nx - px, 0, px - nx - 1), Math.max(ny - pz, 0, pz - ny - 1)) - inset;
          (f[k] as number[])[q] = e;
          for (let v = 1; v < steps.length; v++) {
            // A plane above the first face that carries no ledge has no width: it starts where the next one that does starts.
            let w = v;
            while (w + 1 < steps.length && (steps[w] as number) > base && !(kept[w] as boolean)) w++;
            const level = steps[w] as number;
            const depth = level >= top ? band : (band * (level - base)) / (top - base);
            if (!orth) {
              (f[v * n + k] as number[])[q] = e - Math.min(depth, deepest);
              continue;
            }
            // One block of a ledge, from crack to crack, has one front: a straight line that lies a little across the wall. Each
            // cell breaks it its own way, and a bridging cell runs from the one neighbour's front to the other's.
            const a = dir === 1 ? pz : px;
            let front: number;
            if (depth > 0 && cliffBridge(cell, level, lineKey)) {
              const a0 = cliffCellLine(cell);
              const a1 = cliffCellLine(cell + 1);
              const from = ownFront(cell - 1, a0, level, depth);
              front = from + (ownFront(cell + 1, a1, level, depth) - from) * Math.min(1, Math.max(0, (a - a0) / (a1 - a0)));
            } else {
              front = ownFront(cell, a, level, depth);
            }
            // A ledgeless bed under the ledge shows as a narrow shelf in some cells.
            const shelf = w === v || far ? 0 : cliffShelf(cell, steps[v] as number, lineKey);
            (f[v * n + k] as number[])[q] = e - (Math.min(front, deepest - inset) - (depth > 0 ? shelf : 0));
          }
        }
      }
      rects.push({ x0, z0, x1, z1, f });
    }
  }
  const built: CliffField = { top, ndx, ndy, foot, steps, xs, zs, rects };
  byTile.set(tile, built);
  return built;
}

/** A rectangle's corner values read inside it: two triangles, cut from its north-west corner to its south-east. */
function fieldAt(f: readonly [number, number, number, number], u: number, w: number): number {
  return u >= w ? f[0] + (f[1] - f[0]) * u + (f[2] - f[1]) * w : f[0] + (f[2] - f[3]) * u + (f[3] - f[0]) * w;
}

/** What stands at `(px, pz)` of the tile: -1 a bay floor, else the index in `steps`; and the lower tile it stands nearest. */
function cliffStepAt(fd: CliffField, px: number, pz: number): { step: number; by: number } {
  let xi = 0;
  while (xi + 2 < fd.xs.length && px >= (fd.xs[xi + 1] as number)) xi++;
  let zi = 0;
  while (zi + 2 < fd.zs.length && pz >= (fd.zs[zi + 1] as number)) zi++;
  const r = fd.rects[zi * (fd.xs.length - 1) + xi] as CliffRect;
  const u = Math.min(1, Math.max(0, (px - r.x0) / (r.x1 - r.x0)));
  const w = Math.min(1, Math.max(0, (pz - r.z0) / (r.z1 - r.z0)));
  const n = fd.ndx.length;
  let by = 0;
  let nearest = Infinity;
  for (let k = 0; k < n; k++) {
    const e = fieldAt(r.f[k] as [number, number, number, number], u, w);
    if (e < 0) return { step: -1, by: k };
    if (e < nearest) {
      nearest = e;
      by = k;
    }
  }
  for (let v = 1; v < fd.steps.length; v++) {
    for (let k = 0; k < n; k++) if (fieldAt(r.f[v * n + k] as [number, number, number, number], u, w) < 0) return { step: v - 1, by };
  }
  return { step: fd.steps.length - 1, by };
}

/** Whether cell end `k` (the line `cliffCellLine(k)`) shows as a crack across the ledge at `level`. */
function cliffCrack(k: number, level: number, dir: number): boolean {
  return tileHash(k + 9107, Math.round(level * 64) * 7 + dir + 77) < CLIFF_CRACK_SHARE;
}

/** The block of a ledge a cell belongs to: the last crack at or before it along the wall. */
function cliffBlock(level: number, dir: number, from: number): number {
  for (let k = from; k > from - 14; k--) if (cliffCrack(k, level, dir)) return k;
  return from - 14;
}

interface CliffTileBuild extends CliffTile {
  readonly near: CliffSeed[];
  readonly index: Map<string, number>;
}

/** The block that stands at a point, as an index in the tile's `near`; made the first time a point asks for it. */
function cliffBlockSeed(c: CliffContext, fd: CliffField, t: CliffTileBuild, x: number, y: number, px: number, pz: number): number {
  const { step, by } = cliffStepAt(fd, px, pz);
  const tile = y * c.width + x;
  const last = fd.steps.length - 1;
  const orth = fd.ndx[by] === 0 || fd.ndy[by] === 0;
  // A wall that runs along z is cracked across at lines of z; a corner's own rock is not cracked.
  const dir = !orth ? 2 : fd.ndx[by] !== 0 ? 1 : 0;
  const level = step < 0 ? (fd.foot[by] as number) : (fd.steps[step] as number);
  const block = step < 0 || step === last || dir === 2 ? 0 : cliffBlock(level, dir, cliffCellOf(dir === 1 ? pz : px));
  const id = step < 0 ? `b${by}` : step === last ? 't' : `l${step}:${dir}:${block}`;
  const found = t.index.get(id);
  if (found !== undefined) return found;
  const key = step < 0 ? tile * 16 + by + 1 : step === last ? tile * 16 : (Math.round(level * 64) * 8191 + block * 4 + dir) | 0;
  const r = tileHash(Math.round(level * 64) + 5003, 2707);
  t.near.push({
    x: px,
    z: pz,
    tile,
    top: fd.top,
    bay: step < 0,
    bayDx: step < 0 ? (fd.ndx[by] as number) : 0,
    bayDy: step < 0 ? (fd.ndy[by] as number) : 0,
    level,
    floor: step < 0 ? level : (fd.steps[0] as number),
    tx: 0,
    tz: 0,
    tone: step < 0 ? CLIFF_SCREE : step === last ? CLIFF_TOP : r < 0.3 ? CLIFF_TREAD_LIT : r < 0.65 ? CLIFF_TOP : CLIFF_TREAD,
    ledge: step >= 0 && step < last,
    plain: step === last,
    reach: step === last ? cliffDropDistance(c, x, y, px, pz) : 0,
    key,
    strata: true,
  });
  t.index.set(id, t.near.length - 1);
  return t.near.length - 1;
}

/**
 * Tile `(x, y)` cut into its bands: each grid triangle is split by every line a ledge starts at, and a ledge's pieces by the
 * cracks across it. The parts cover the square exactly once. Pieces of one block share one seed, and draw no edge between them.
 */
export function cliffTile(c: CliffContext, x: number, y: number): CliffTile {
  const tile = y * c.width + x;
  const cached = c.tiles.get(tile);
  if (cached !== undefined) return cached;
  const fd = cliffField(c, x, y);
  const n = fd.ndx.length;
  const built: CliffTileBuild = { near: [], parts: [], index: new Map() };
  const parts = built.parts as CliffPart[];
  const pieces: [number[], number[]][] = [];
  for (const r of fd.rects) {
    for (let half = 0; half < 2; half++) {
      // Corner indices of this half: north-west, north-east, south-east; or north-west, south-east, south-west.
      const tri = half === 0 ? [0, 1, 2] : [0, 2, 3];
      const px = tri.map((q) => (q === 0 || q === 3 ? r.x0 : r.x1));
      const pz = tri.map((q) => (q < 2 ? r.z0 : r.z1));
      const det = ((px[1] as number) - (px[0] as number)) * ((pz[2] as number) - (pz[0] as number)) - ((px[2] as number) - (px[0] as number)) * ((pz[1] as number) - (pz[0] as number));
      let alive: [number[], number[]][] = [[px.slice(), pz.slice()]];
      for (let v = 0; v < fd.steps.length && alive.length > 0; v++) {
        const next: [number[], number[]][] = [];
        for (const poly of alive) {
          let cur: [number[], number[]] | null = poly;
          for (let k = 0; k < n && cur !== null; k++) {
            const a = r.f[v * n + k] as [number, number, number, number];
            const f0 = a[tri[0] as number] as number;
            const f1 = a[tri[1] as number] as number;
            const f2 = a[tri[2] as number] as number;
            if (f0 >= 0 && f1 >= 0 && f2 >= 0) continue;
            if (f0 < 0 && f1 < 0 && f2 < 0) {
              pieces.push(cur);
              cur = null;
              break;
            }
            // The field's own plane over the triangle, and the polygon's two sides of its zero line.
            const ga = ((f1 - f0) * ((pz[2] as number) - (pz[0] as number)) - (f2 - f0) * ((pz[1] as number) - (pz[0] as number))) / det;
            const gb = (((px[1] as number) - (px[0] as number)) * (f2 - f0) - ((px[2] as number) - (px[0] as number)) * (f1 - f0)) / det;
            const gc = f0 - ga * (px[0] as number) - gb * (pz[0] as number);
            const tags: number[] = cur[0].map(() => 0);
            const out = clip(cur[0], cur[1], tags, ga, gb, -gc, 0);
            const kept = clip(cur[0], cur[1], tags, -ga, -gb, gc, 0);
            if (out !== null && area(out[0], out[1]) > 1e-10) pieces.push([out[0], out[1]]);
            cur = kept !== null && area(kept[0], kept[1]) > 1e-10 ? [kept[0], kept[1]] : null;
          }
          if (cur !== null) next.push(cur);
        }
        alive = next;
      }
      for (const poly of alive) pieces.push(poly);
    }
  }
  const centre = (poly: [number[], number[]]): [number, number] => {
    let sx = 0;
    let sz = 0;
    for (let i = 0; i < poly[0].length; i++) {
      sx += poly[0][i] as number;
      sz += poly[1][i] as number;
    }
    return [sx / poly[0].length, sz / poly[0].length];
  };
  // A piece's edge is split wherever another piece's corner stands on it, so each edge has one block across it.
  const cut: [number[], number[]][] = [];
  for (const poly of pieces) {
    const ox: number[] = [];
    const oz: number[] = [];
    const m = poly[0].length;
    for (let i = 0; i < m; i++) {
      const j = i + 1 === m ? 0 : i + 1;
      const ax = poly[0][i] as number;
      const az = poly[1][i] as number;
      const ux = (poly[0][j] as number) - ax;
      const uz = (poly[1][j] as number) - az;
      const len2 = ux * ux + uz * uz;
      ox.push(ax);
      oz.push(az);
      if (len2 < 1e-14) continue;
      const on: number[] = [];
      for (const other of pieces) {
        if (other === poly) continue;
        for (let q = 0; q < other[0].length; q++) {
          const wx = (other[0][q] as number) - ax;
          const wz = (other[1][q] as number) - az;
          if (Math.abs(wx * uz - wz * ux) > 1e-9 * Math.sqrt(len2)) continue;
          const t = (wx * ux + wz * uz) / len2;
          if (t > 1e-6 && t < 1 - 1e-6) on.push(t);
        }
      }
      on.sort((a, b) => a - b);
      let before = 0;
      for (const t of on) {
        if (t - before < 1e-6) continue;
        ox.push(ax + ux * t);
        oz.push(az + uz * t);
        before = t;
      }
    }
    cut.push([ox, oz]);
  }
  for (const poly of cut) {
    const [mx, mz] = centre(poly);
    const seed = built.near[cliffBlockSeed(c, fd, built, x, y, mx, mz)] as CliffSeed;
    const m = poly[0].length;
    const tags: number[] = [];
    for (let i = 0; i < m; i++) {
      const j = i + 1 === m ? 0 : i + 1;
      const ax = poly[0][i] as number;
      const az = poly[1][i] as number;
      const bx = poly[0][j] as number;
      const bz = poly[1][j] as number;
      if (Math.abs(az - y) < 1e-9 && Math.abs(bz - y) < 1e-9) tags.push(CLIFF_SIDE_N);
      else if (Math.abs(ax - x - 1) < 1e-9 && Math.abs(bx - x - 1) < 1e-9) tags.push(CLIFF_SIDE_E);
      else if (Math.abs(az - y - 1) < 1e-9 && Math.abs(bz - y - 1) < 1e-9) tags.push(CLIFF_SIDE_S);
      else if (Math.abs(ax - x) < 1e-9 && Math.abs(bx - x) < 1e-9) tags.push(CLIFF_SIDE_W);
      else {
        // What stands just across the edge: outward of `i -> j` in this winding is `(uz, -ux)`.
        const ul = Math.hypot(bx - ax, bz - az) || 1;
        const qx = Math.min(x + 1 - 1e-7, Math.max(x + 1e-7, (ax + bx) / 2 + ((bz - az) / ul) * 1e-4));
        const qz = Math.min(y + 1 - 1e-7, Math.max(y + 1e-7, (az + bz) / 2 - ((bx - ax) / ul) * 1e-4));
        tags.push(cliffBlockSeed(c, fd, built, x, y, qx, qz));
      }
    }
    parts.push({ seed, xs: poly[0], zs: poly[1], tags });
  }
  c.tiles.set(tile, built);
  return built;
}

/** The blocks of tile `(x, y)`: its top, its ledges' blocks and its bay floors, each at a point that stands on it. */
export function cliffSeeds(c: CliffContext, x: number, y: number): readonly CliffSeed[] {
  return cliffTile(c, x, y).near;
}

/** The drawn height at `(px, pz)` of a cliff tile, in WORLD units: what a stone standing in a bay stands on. */
export function cliffHeightAt(c: CliffContext, px: number, pz: number): number {
  const x = Math.min(c.width - 1, Math.max(0, Math.floor(px)));
  const y = Math.min(c.height - 1, Math.max(0, Math.floor(pz)));
  const t = cliffTile(c, x, y) as CliffTileBuild;
  const s = t.near[cliffBlockSeed(c, cliffField(c, x, y), t, x, y, px, pz)] as CliffSeed;
  return cliffSeedHeight(c, s, x, y, px, pz);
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
    const ua = (ax * ux + az * uz) / ul;
    const ub = (bx * ux + bz * uz) / ul;
    vertex(ax, ta, az, ua, ta, col, 1, nx, ny, nz);
    vertex(bx, tb, bz, ub, tb, col, 1, nx, ny, nz);
    vertex(fx, lowB, fz, ub, lowB, col, 1, nx, ny, nz);
    vertex(ex, lowA, ez, ua, lowA, col, 1, nx, ny, nz);
    if (tb - lowB > EPS) indices.push(base, base + 1, base + 2);
    if (ta - lowA > EPS) indices.push(base, base + 2, base + 3);
  };

  /**
   * A face cut into beds. The bed lines stand at the same heights all over the map (`CLIFF_COURSES`), so a line runs level from
   * block to block along a cliff. The face's lean, from its top `(a, b)` out to its foot `(e, f)`, is shared out bed by bed.
   */
  const coursed = (
    ax: number, az: number, ta: number, bx: number, bz: number, tb: number,
    ex: number, ez: number, ba: number, fx: number, fz: number, bb: number,
    va: number, vb: number, col: readonly [number, number, number], banded = false
  ): void => {
    const lowA = Math.min(ba, ta);
    const lowB = Math.min(bb, tb);
    const hi = Math.min(ta, tb) - CLIFF_COURSE_MARGIN;
    const lo = Math.max(va, vb, lowA, lowB) + CLIFF_COURSE_MARGIN;
    // The lines inside the face, from the top down, and each bed's share of the lean.
    const ys: number[] = [];
    const ws: number[] = [];
    if (hi > lo) {
      const count = CLIFF_COURSES.length;
      let period = 0;
      for (const t of CLIFF_COURSES) period += t * WORLD_PER_LEVEL;
      const turns = Math.floor(lo / period);
      let yLine = turns * period;
      const found: number[] = [];
      const which: number[] = [];
      for (let k = 0; k < count * 4 && yLine < hi; k++) {
        if (yLine > lo) {
          found.push(yLine);
          which.push(turns * count + k);
        }
        yLine += (CLIFF_COURSES[k % count] as number) * WORLD_PER_LEVEL;
      }
      for (let k = found.length - 1; k >= 0 && ys.length < 5; k--) {
        ys.push(found[k] as number);
        ws.push(tileHash((which[k] as number) + 4001, 977) < 0.5 ? CLIFF_COURSE_PLUMB : 1);
      }
    }
    if (ys.length === 0) {
      face(ax, az, ta, bx, bz, tb, ex, ez, ba, fx, fz, bb, col);
      return;
    }
    // The bed above the first line takes the roll of the line over it.
    const first = tileHash(Math.round(ta * 64) + 4001, 977) < 0.5 ? CLIFF_COURSE_PLUMB : 1;
    let total = first;
    for (const w of ws) total += w;
    let g = 0;
    let pax = ax;
    let paz = az;
    let pya = ta;
    let pbx = bx;
    let pbz = bz;
    let pyb = tb;
    for (let k = 0; k <= ys.length; k++) {
      g += (k === 0 ? first : (ws[k - 1] as number)) / total;
      const last = k === ys.length;
      const nya = last ? lowA : Math.min(ta, Math.max(lowA, ys[k] as number));
      const nyb = last ? lowB : Math.min(tb, Math.max(lowB, ys[k] as number));
      const nax = last ? ex : ax + (ex - ax) * g;
      const naz = last ? ez : az + (ez - az) * g;
      const nbx = last ? fx : bx + (fx - bx) * g;
      const nbz = last ? fz : bz + (fz - bz) * g;
      // A bed is one rock all along the wall: its own roll picks the darker or the lighter of the two.
      const bed = k === 0 ? Math.round(ta * 64) : (ws[k - 1] as number) * 1000 + Math.round((ys[k - 1] as number) * 640);
      face(pax, paz, pya, pbx, pbz, pyb, nax, naz, nya, nbx, nbz, nyb, banded ? (tileHash(bed + 4513, 1009) < 0.5 ? colors.tread : colors.treadLit) : col);
      pax = nax;
      paz = naz;
      pya = nya;
      pbx = nbx;
      pbz = nbz;
      pyb = nyb;
    }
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
    // Where a face stops being seen: the top of what stands across.
    const visA = new Float64Array(n);
    const visB = new Float64Array(n);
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
        // Another piece of the same block: nothing stands between them.
        if (q === s) continue;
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
          visA[i] = qa;
          visB[i] = qb;
          const w = s.strata === true ? 0 : Math.min(CLIFF_BEVEL, Math.max(CLIFF_JOINT_HALF, down * 1.2));
          inset[i] = w;
          fall[i] = Math.min(w * CLIFF_BEVEL_FALL, down * 0.6);
          batter[i] = s.strata === true ? 0 : Math.min(CLIFF_BATTER, CLIFF_BATTER_MIN + CLIFF_BATTER_PER_UNIT * Math.max(ha - qa, hb - qb), CLIFF_BATTER_SHARE * down);
        } else if (s.bay) {
          kind[i] = EDGE_NONE;
        } else if (up > CLIFF_STEP_MIN) {
          kind[i] = EDGE_BACK;
          inset[i] = CLIFF_LEDGE_BACK;
          joints = true;
        } else if (!(s.plain && q.plain)) {
          kind[i] = EDGE_JOINT;
          // The pair's own roll, so both blocks cut the same joint.
          const open = s.strata === true || (Math.max(s.reach, q.reach) < CLIFF_JOINT_OPEN_REACH && tileHash(Math.min(s.key, q.key) + 811, Math.max(s.key, q.key) + 1213) < CLIFF_JOINT_OPEN_SHARE);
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
      // A cliff tile of this level: the block carries on across the line. Where its own cut left it lower there (a corner's
      // arcs against a wall's straight fronts, or another floor), the step between them gets its face.
      if (!off && mask[nt] !== 0 && (levels[nt] as number) === top) {
        if (!seen || s.bay) continue;
        const stops: number[] = [0, 1];
        for (const other of cliffTile(c, nx, ny).parts) {
          for (let q = 0; q < other.xs.length; q++) {
            const wx = (other.xs[q] as number) - ax;
            const wz = (other.zs[q] as number) - az;
            if (Math.abs(wx * (bz - az) - wz * (bx - ax)) > 1e-9) continue;
            const t = (wx * (bx - ax) + wz * (bz - az)) / (el * el);
            if (t > 1e-6 && t < 1 - 1e-6) stops.push(t);
          }
        }
        stops.sort((p, q) => p - q);
        for (let q = 0; q + 1 < stops.length; q++) {
          const t0 = stops[q] as number;
          const t1 = stops[q + 1] as number;
          if (t1 - t0 < 1e-6) continue;
          const mx = ax + (bx - ax) * ((t0 + t1) / 2) + (tag === CLIFF_SIDE_E ? 1e-4 : 0);
          const mz = az + (bz - az) * ((t0 + t1) / 2) + (tag === CLIFF_SIDE_S ? 1e-4 : 0);
          const across = cliffHeightAt(c, mx, mz);
          if (Math.min(ha, hb) - across <= CLIFF_STEP_MIN) continue;
          const sx = ax + (bx - ax) * t0;
          const sz = az + (bz - az) * t0;
          const ex = ax + (bx - ax) * t1;
          const ez = az + (bz - az) * t1;
          const low = across - CLIFF_WALL_SINK_LEVELS * WORLD_PER_LEVEL;
          coursed(sx, sz, ha, ex, ez, hb, sx, sz, low, ex, ez, low, across, across, s.tone === CLIFF_TREAD ? colors.tread : colors.treadLit, true);
        }
        continue;
      }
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
        visA[i] = ra;
        visB[i] = rb;
        const w = s.strata === true ? 0 : Math.min(CLIFF_BEVEL, Math.max(CLIFF_JOINT_HALF, down * 1.2));
        inset[i] = w;
        fall[i] = Math.min(w * CLIFF_BEVEL_FALL, down * 0.6);
        batter[i] = s.strata === true ? 0 : Math.min(CLIFF_BATTER, CLIFF_BATTER_MIN + CLIFF_BATTER_PER_UNIT * Math.max(ha - ra, hb - rb), CLIFF_BATTER_SHARE * down);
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
    fan(topPoly[0], heightsOf(topPoly, 0), topPoly[1], tone);

    const rock = s.tone === CLIFF_TREAD ? colors.tread : colors.treadLit;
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
          colors.treadLit
        );
      }
      if (!seen) continue;
      if (kind[i] === EDGE_DROP) coursed(tax, taz, ta, tbx, tbz, tb, ax, az, botA[i] as number, bx, bz, botB[i] as number, visA[i] as number, visB[i] as number, rock, s.strata === true);
      else face(tax, taz, ta, tbx, tbz, tb, ax, az, botA[i] as number, bx, bz, botB[i] as number, rock);
    }
  }
}
