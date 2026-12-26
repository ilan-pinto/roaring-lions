/**
 * MOCK (GH-3187, `&calmground`, round 2): the land field. One map-sized RGBA field that lays the open ground out in broad,
 * quiet areas and roughens a plateau's top, read by the mock ground program alone (`mesh.ts`, `terrain2BlendGlsl`'s `land`).
 *
 * The four channels, one byte each:
 *
 *   R  the soil value, coded as the macro field is (128 neutral, `m = (byte - 128) / 127`). The mock program reads its red
 *      earth from here and not from the macro field: a broad noise (`LAND_BROAD_TILES` a cycle, where the macro's is 12) with
 *      the ground's own form added, so earth lies where water would leave it, at the low side of a step.
 *   G  stone, 0 to 1: grey rock coming through the open ground beside a cliff, strongest at its foot and gone within
 *      `LAND_STONE_REACH_MIN` to `LAND_STONE_REACH_MAX` tiles, in uneven tongues.
 *   B  pockets, 0 to 1, on a rock top only: where the top's rock hands weight to earth. The height blend then cuts the two on
 *      the rock image's own height, so the rock stands proud and the earth lies in its joints.
 *   A  pale, 0 to 1: worn ground on the rises, the soil value's other side.
 *
 * Everything here is a pure function of the map's grids and of a world position, so a decor rule can ask the same question
 * the ground does (`landPocketAt`). Presentation only: nothing here is read by the sim.
 */
import { DECOR_RIDGE } from './shared';
import { fbm2 } from './noise';
import type { TerrainInput } from './types';

/** Texels a side, stretched over the map like the macro field (5.3 a tile on a 48-tile map). */
export const LAND_SIZE = 256;
/** One cycle of the broad noise, in tiles, and its octaves. */
export const LAND_BROAD_TILES = 18;
export const LAND_BROAD_OCTAVES = 2;
/** The broad noise's share of the soil value, after it is stretched to fill -1 to 1. */
export const LAND_BROAD_GAIN = 0.75;
/** A tile's hollow: the mean level of the open tiles within this many tiles of it, less its own. Positive in a hollow. */
export const LAND_HOLLOW_RADIUS = 3;
/** The soil value a hollow one level deep adds (and a rise one level high takes away). */
export const LAND_HOLLOW_GAIN = 0.9;
/** Pale ground is `smoothstep(LO, HI, -m)` of the soil value m. */
export const LAND_PALE_LO = 0.1;
export const LAND_PALE_HI = 0.5;
/** Stone reaches this far from a cliff's foot, in tiles, by a slow noise of `LAND_STONE_REACH_TILES` a cycle. */
export const LAND_STONE_REACH_MIN = 0.9;
export const LAND_STONE_REACH_MAX = 2.4;
export const LAND_STONE_REACH_TILES = 7;
/** Its strength at the foot, its fall-off's power, and the finer noise (tiles a cycle) that breaks it into tongues. */
export const LAND_STONE_MAX = 0.85;
export const LAND_STONE_POWER = 1.4;
export const LAND_STONE_BREAK_TILES = 2.2;
export const LAND_STONE_BREAK_FLOOR = 0.25;
/** Pockets: `smoothstep(LO, HI, noise)` of a noise of `LAND_POCKET_TILES` a cycle, times `LAND_POCKET_MAX`. */
export const LAND_POCKET_TILES = 1.4;
export const LAND_POCKET_OCTAVES = 2;
export const LAND_POCKET_LO = 0.1;
export const LAND_POCKET_HI = 0.45;
export const LAND_POCKET_MAX = 0.5;
/**
 * A pocket fades out towards a top's edge: none within `LAND_POCKET_EDGE_LO` of a tile that is not cliff, full strength from
 * `LAND_POCKET_EDGE_HI` (tiles). Earth at the rim and on the ledges matched the open ground beside it in the real frame,
 * and a blocked edge read as walkable.
 */
export const LAND_POCKET_EDGE_LO = 0.35;
export const LAND_POCKET_EDGE_HI = 0.85;
/**
 * The mock program's own numbers (`mesh.ts`, `terrain2BlendGlsl`'s `land`). The earth's tone is mixed in at
 * `LAND_HOLLOW_TONE` of its weight on open ground, where it covers areas many tiles across and has to stay quiet, and at
 * `LAND_JOINT_TONE` in a rock top's joints, which are small. Stone through open ground takes the rock's tone at
 * `LAND_STONE_TONE` of its weight, and pale ground the pale tone at `LAND_PALE_TONE`. The program has its own key suffix.
 */
export const LAND_HOLLOW_TONE = 0.55;
export const LAND_JOINT_TONE = 0.5;
export const LAND_STONE_TONE = 0.7;
export const LAND_PALE_TONE = 0.3;
export const LAND_KEY = '-land';
/**
 * The stone flecks (`scatter.ts`'s calm chips) lie in gravel: on a tile within `LAND_GRAVEL_CLIFF_TILES` of a cliff's foot,
 * and in patches of a noise of `LAND_GRAVEL_TILES` a cycle where it is over `LAND_GRAVEL_CUT`. The worn ground between is bare.
 */
export const LAND_GRAVEL_TILES = 9;
export const LAND_GRAVEL_CUT = 0.18;
export const LAND_GRAVEL_CLIFF_TILES = 2;
const SEED_GRAVEL = 3217;
const SEED_BROAD = 3187;
const SEED_REACH = 3191;
const SEED_BREAK = 3203;
const SEED_POCKET = 3209;

export interface LandField {
  readonly size: number;
  /** `size * size * 4` bytes, row-major, RGBA. */
  readonly data: Uint8Array;
}

function smoothstep(lo: number, hi: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/** True on a `^` cliff tile the ground draws as a block (a crown's smooth summit is rock too, but it has no foot). */
function isCliff(input: TerrainInput, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= input.width || y >= input.height) return false;
  const t = y * input.width + x;
  return input.blocked[t] !== 0 && input.decor !== undefined && input.decor !== null && input.decor[t] === DECOR_RIDGE;
}

/** Each open tile's hollow, in levels (0 on a blocked tile and on a map with no elevation). */
export function landHollows(input: TerrainInput): Float32Array {
  const { width, height, elevation, blocked } = input;
  const out = new Float32Array(width * height);
  if (!elevation) return out;
  const R = LAND_HOLLOW_RADIUS;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if (blocked[t] !== 0) continue;
      let sum = 0;
      let n = 0;
      for (let dy = -R; dy <= R; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -R; dx <= R; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const nt = ny * width + nx;
          if (blocked[nt] !== 0) continue;
          sum += elevation[nt] as number;
          n++;
        }
      }
      out[t] = n > 0 ? sum / n - (elevation[t] as number) : 0;
    }
  }
  return out;
}

/** `grid` (one value a tile, at tile centres) read at a world point, bilinear, clamped at the map's edge. */
function tileBilinear(grid: Float32Array, width: number, height: number, px: number, pz: number): number {
  const gx = Math.min(width - 1, Math.max(0, px - 0.5));
  const gz = Math.min(height - 1, Math.max(0, pz - 0.5));
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  const x1 = Math.min(width - 1, x0 + 1);
  const z1 = Math.min(height - 1, z0 + 1);
  const fx = gx - x0;
  const fz = gz - z0;
  const a = (grid[z0 * width + x0] as number) * (1 - fx) + (grid[z0 * width + x1] as number) * fx;
  const b = (grid[z1 * width + x0] as number) * (1 - fx) + (grid[z1 * width + x1] as number) * fx;
  return a * (1 - fz) + b * fz;
}

/** Tiles from a world point to the nearest cliff tile's edge (0 inside one), or Infinity when none is within reach. */
export function landCliffDistance(input: TerrainInput, px: number, pz: number): number {
  const reach = Math.ceil(LAND_STONE_REACH_MAX);
  const hx = Math.floor(px);
  const hz = Math.floor(pz);
  let best = Infinity;
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const tx = hx + dx;
      const tz = hz + dz;
      if (!isCliff(input, tx, tz)) continue;
      const ex = Math.max(tx - px, 0, px - (tx + 1));
      const ez = Math.max(tz - pz, 0, pz - (tz + 1));
      const d = Math.hypot(ex, ez);
      if (d < best) best = d;
    }
  }
  return best;
}

/** The stone share at a world point `dist` tiles from a cliff's foot. */
export function landStoneAt(px: number, pz: number, dist: number): number {
  if (!(dist < LAND_STONE_REACH_MAX)) return 0;
  const slow = 0.5 + 0.5 * fbm2(px, pz, LAND_STONE_REACH_TILES, 2, SEED_REACH);
  const reach = LAND_STONE_REACH_MIN + (LAND_STONE_REACH_MAX - LAND_STONE_REACH_MIN) * Math.min(1, Math.max(0, slow));
  if (dist >= reach) return 0;
  const fine = 0.5 + 0.5 * fbm2(px, pz, LAND_STONE_BREAK_TILES, 2, SEED_BREAK);
  const broken = LAND_STONE_BREAK_FLOOR + (1 - LAND_STONE_BREAK_FLOOR) * Math.min(1, Math.max(0, fine * 1.6 - 0.3));
  return LAND_STONE_MAX * Math.pow(1 - dist / reach, LAND_STONE_POWER) * broken;
}

/** Whether the open tile `(x, y)` lies in gravel: beside a cliff's foot, or in a gravel patch. */
export function landGravelAt(input: TerrainInput, x: number, y: number): boolean {
  const px = x + 0.5;
  const pz = y + 0.5;
  // The tile's centre is half a tile from its own edge, so "within N tiles of the foot" is N - 0.5 from the centre.
  if (landCliffDistance(input, px, pz) <= LAND_GRAVEL_CLIFF_TILES - 0.5) return true;
  return fbm2(px, pz, LAND_GRAVEL_TILES, 2, SEED_GRAVEL) > LAND_GRAVEL_CUT;
}

/** The pocket share at a world point (meaningful on a rock top; the field writes 0 elsewhere). */
export function landPocketAt(px: number, pz: number): number {
  return LAND_POCKET_MAX * smoothstep(LAND_POCKET_LO, LAND_POCKET_HI, fbm2(px, pz, LAND_POCKET_TILES, LAND_POCKET_OCTAVES, SEED_POCKET));
}

/** Tiles from a point on a cliff tile to the nearest tile that is not one (the map's own edge is not an edge). */
export function landTopEdgeDistance(input: TerrainInput, px: number, pz: number): number {
  const hx = Math.floor(px);
  const hz = Math.floor(pz);
  let best = Infinity;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = hx + dx;
      const tz = hz + dz;
      if (tx < 0 || tz < 0 || tx >= input.width || tz >= input.height || isCliff(input, tx, tz)) continue;
      const d = Math.hypot(Math.max(tx - px, 0, px - (tx + 1)), Math.max(tz - pz, 0, pz - (tz + 1)));
      if (d < best) best = d;
    }
  }
  return best;
}

/** The pocket share at a point of a rock top: `landPocketAt`, faded out towards the top's edge. */
export function landTopPocketAt(input: TerrainInput, px: number, pz: number): number {
  return landPocketAt(px, pz) * smoothstep(LAND_POCKET_EDGE_LO, LAND_POCKET_EDGE_HI, landTopEdgeDistance(input, px, pz));
}

/**
 * The two moves the mock program makes on a ground top before the height blend, as plain arithmetic (the GLSL in `mesh.ts`
 * is its transcription): beside a cliff the open ground and its soil hand `stone` of their weight to rock, and on a rock top
 * the rock hands `pocket` of its weight to soil. The three weights keep their sum.
 */
export function landMoves(open: number, rock: number, soil: number, stone: number, pocket: number): { open: number; rock: number; soil: number } {
  const toSoil = rock * pocket;
  return { open: open * (1 - stone), rock: rock - toSoil + (open + soil) * stone, soil: soil * (1 - stone) + toSoil };
}

/**
 * Builds the land field for a map. The broad noise is stretched by its own largest magnitude over the map, as the macro
 * field is, so the soil's share does not depend on the luck of one map's noise.
 */
export function buildLandField(input: TerrainInput): LandField {
  const { width, height } = input;
  const size = LAND_SIZE;
  const hollows = landHollows(input);
  const broad = new Float32Array(size * size);
  let maxAbs = 0;
  for (let j = 0; j < size; j++) {
    const pz = ((j + 0.5) / size) * height;
    for (let i = 0; i < size; i++) {
      const px = ((i + 0.5) / size) * width;
      const v = fbm2(px, pz, LAND_BROAD_TILES, LAND_BROAD_OCTAVES, SEED_BROAD);
      broad[j * size + i] = v;
      maxAbs = Math.max(maxAbs, Math.abs(v));
    }
  }
  const norm = maxAbs > 0 ? 1 / maxAbs : 0;
  const data = new Uint8Array(size * size * 4);
  const byte = (v: number): number => Math.min(255, Math.max(0, Math.round(v * 255)));
  for (let j = 0; j < size; j++) {
    const pz = ((j + 0.5) / size) * height;
    for (let i = 0; i < size; i++) {
      const px = ((i + 0.5) / size) * width;
      const o = (j * size + i) * 4;
      const m = Math.min(1, Math.max(-1, LAND_BROAD_GAIN * (broad[j * size + i] as number) * norm + LAND_HOLLOW_GAIN * tileBilinear(hollows, width, height, px, pz)));
      const tx = Math.min(width - 1, Math.floor(px));
      const tz = Math.min(height - 1, Math.floor(pz));
      const top = isCliff(input, tx, tz);
      data[o] = Math.min(255, Math.max(0, Math.round(128 + 127 * m)));
      data[o + 1] = top ? 0 : byte(landStoneAt(px, pz, landCliffDistance(input, px, pz)));
      data[o + 2] = top ? byte(landTopPocketAt(input, px, pz)) : 0;
      data[o + 3] = byte(smoothstep(LAND_PALE_LO, LAND_PALE_HI, -m));
    }
  }
  return { size, data };
}
