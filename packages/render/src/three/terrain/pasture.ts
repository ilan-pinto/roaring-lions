/**
 * GH-3392, a map's `land.ground: "pasture"`: where limestone shows through the grass of a green hill, and where the ground lies
 * low and damp. The land field carries both (`land-field.ts`: A the stone, G the hollows), the grass asks for the stone's share
 * so that it does not grow on it, and the ground program draws the rest (`mesh.ts`, `LAND_LIME_KEY`).
 *
 * WHERE THE GROUND IS THIN is GH-1226's own rule (`height-blend.ts`), run on the CPU: on a slope of `PASTURE_SLOPE` degrees and on a
 * crest; a hollow is ground under its surroundings and near level. Drawn as it is, that rule rings every bund and draws every
 * terrace as one unbroken stripe, for these maps' slopes are all one level high. So an OUTCROP noise decides where the stone comes
 * out: thin ground only makes it likelier (`OUTCROP_THIN`), and the noise's own peaks are small pavements out on the level
 * pasture.
 *
 * It reads the elevation grid alone: no map id, no marker, no building, so a fallen building moves none of it. A map with no
 * relief has the pavements and no hollow. Presentation only: the sim never reads it, no tile changes, and nothing here stands up from the ground.
 */
import { NUMBER_OPS } from '../fog-ops';
import { bakeHeightBlendField } from './height-blend-field';
import { heightBlendMasks, SLOPE_BYTE_RANGE_DEG } from './height-blend';
import { fbm2 } from './noise';
import { buildTerrainSurface } from './surface';
import type { TerrainInput } from './types';

/** The slope band the stone comes in over, in degrees (GH-3194: these maps are terraced, and a narrower band draws each terrace as
 *  one solid stripe). */
export const PASTURE_SLOPE = { loDeg: 8, hiDeg: 26 } as const;
/** The stone image's height (0 to 1) under which its cracks hold earth, and over which they hold none. */
export const LIME_JOINT_LO = 0.35;
export const LIME_JOINT_HI = 0.55;
/** No grass stands on ground that is more stone than this. */
export const PASTURE_GRASS_OFF = 0.35;

/** Outcrops: a noise of this many tiles a cycle. Stone where it, plus `OUTCROP_THIN` of the thin ground's share, passes
 *  `OUTCROP_LO`, whole from `OUTCROP_HI`. */
export const OUTCROP_TILES = 5;
export const OUTCROP_THIN = 0.5;
export const OUTCROP_LO = 0.16;
export const OUTCROP_HI = 0.5;
/** An outcrop is stones lying in the grass and not one slab (the Yarmouk photograph on GH-3392): a second noise of this many tiles a
 *  cycle cuts it up, and only where the outcrop is strongest do the stones close. */
export const STONE_TILES = 0.65;
export const STONE_CUT = 0.55;
export const STONE_CLOSE = 1.15;
/** Half the width a stone's share runs over at its rim. The stone image's own height cuts the drawn edge inside it (`mesh.ts`). */
export const STONE_SOFT = 0.22;
/** The hollows' damp comes and goes on a slower noise, so none is drawn as a ditch along a bund's whole foot. */
export const HOLLOW_TILES = 8;
const SEED_OUTCROP = 3392;
const SEED_HOLLOW = 3397;
const SEED_STONE = 3401;

export interface PastureShares {
  /** Limestone at a world point, 0 to 1. */
  readonly rockAt: (px: number, pz: number) => number;
  /** Damp low ground, 0 to 1. */
  readonly hollowAt: (px: number, pz: number) => number;
}

const smoothstep = (lo: number, hi: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

const KEPT = new WeakMap<object, PastureShares>();
const NONE: PastureShares = { rockAt: () => 0, hollowAt: () => 0 };

export function pastureShares(input: Pick<TerrainInput, 'width' | 'height' | 'elevation'>): PastureShares {
  if (input.elevation === null) return NONE;
  const kept = KEPT.get(input.elevation);
  if (kept !== undefined) return kept;
  const made = makeShares(input as TerrainInput);
  KEPT.set(input.elevation, made);
  return made;
}

function makeShares(input: TerrainInput): PastureShares {
  const { width, height } = input;
  const n = width * height;
  const surface = buildTerrainSurface({ width, height, elevation: input.elevation, blocked: new Uint8Array(n), cover: new Uint8Array(n) } as unknown as TerrainInput);
  const f = bakeHeightBlendField(surface, width, height);
  const texels = f.width * f.height;
  const outcrop = new Float32Array(texels);
  const hollow = new Float32Array(texels);
  for (let k = 0; k < texels; k++) {
    const slope = ((f.data[k * 4] as number) / 255) * SLOPE_BYTE_RANGE_DEG;
    const over = ((f.data[k * 4 + 1] as number) - 128) / 127;
    const noise = (f.data[k * 4 + 2] as number) / 255;
    const m = heightBlendMasks(NUMBER_OPS, slope, over, noise, 1, { textureEdge: false, joints: false, slope: PASTURE_SLOPE });
    const px = (((k % f.width) + 0.5) / f.width) * width;
    const pz = ((Math.floor(k / f.width) + 0.5) / f.height) * height;
    outcrop[k] = smoothstep(OUTCROP_LO, OUTCROP_HI, fbm2(px, pz, OUTCROP_TILES, 3, SEED_OUTCROP) + OUTCROP_THIN * m.exposure);
    hollow[k] = m.hollow * smoothstep(-0.25, 0.15, fbm2(px, pz, HOLLOW_TILES, 2, SEED_HOLLOW));
  }
  const at = (grid: Float32Array) => (px: number, pz: number): number => bilinear(grid, f.width, f.height, (px / width) * f.width, (pz / height) * f.height);
  const outcropAt = at(outcrop);
  // A stone is where its own noise passes a bar that falls as the outcrop grows. Asked at the point and not baked: it is finer
  // than the grid.
  const rockAt = (px: number, pz: number): number => {
    const o = outcropAt(px, pz);
    if (o <= 0) return 0;
    const bar = STONE_CUT * (1 - STONE_CLOSE * o);
    return smoothstep(bar - STONE_SOFT, bar + STONE_SOFT, fbm2(px, pz, STONE_TILES, 2, SEED_STONE));
  };
  return { rockAt, hollowAt: at(hollow) };
}

/** One value a texel, read between texel centres, held at the edge. */
function bilinear(grid: Float32Array, w: number, h: number, u: number, v: number): number {
  const x = Math.min(w - 1, Math.max(0, u - 0.5));
  const y = Math.min(h - 1, Math.max(0, v - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const a = (grid[y0 * w + x0] as number) * (1 - x + x0) + (grid[y0 * w + x1] as number) * (x - x0);
  const b = (grid[y1 * w + x0] as number) * (1 - x + x0) + (grid[y1 * w + x1] as number) * (x - x0);
  return a * (1 - y + y0) + b * (y - y0);
}
