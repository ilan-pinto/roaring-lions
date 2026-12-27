/**
 * MOCK (GH-3187, the lead: "Yes, mock it first"): open-ground plants gathered where they grow, at the foot of a cliff, along a
 * bench and around a boulder field, and thinned on the open field so the fight stays clear.
 *
 * Today grass and bushes are rolled per tile with one probability everywhere, so nothing marks an edge. With
 * `TerrainInput.clumps` set (the sandbox switch `&clumps`, nothing else sets it), the same rolls are scaled by `clumpGain` of the
 * tile's distance to the nearest edge feature, and a bush becomes a group of low cushions (the dwarf-shrub batha of the hills:
 * rounded, under 0.7 m). Same models, same colours, and no more objects than today (`clumps.test.ts` holds the count).
 *
 * Presentation only: decor never reaches the sim.
 */
import { tileHash } from '../../tile-hash';
import { DECOR_KNOLL, DECOR_RIDGE } from './shared';
import type { TerrainInput } from './types';

/** Within this many tiles of an edge feature, plants are `CLUMP_NEAR_GAIN` times as likely. */
export const CLUMP_NEAR_TILES = 1.5;
export const CLUMP_NEAR_GAIN = 3;
/** From there to this many tiles, `CLUMP_MID_GAIN`; beyond it, `CLUMP_FAR_GAIN`. */
export const CLUMP_MID_TILES = 4;
export const CLUMP_MID_GAIN = 0.6;
export const CLUMP_FAR_GAIN = 0.15;
/** Open ground is a bench where it stands this many levels above or below an orthogonal neighbour. */
export const CLUMP_BENCH_LEVELS = 2;
/** A cushion group: this many bushes, each at this scale (the bush model is 0.9 m tall, so 0.45 to 0.7 m), this far from the roll. */
export const CUSHION_MIN = 3;
export const CUSHION_MAX = 5;
export const CUSHION_SCALE_MIN = 0.5;
export const CUSHION_SCALE_MAX = 0.77;
export const CUSHION_R_MIN = 0.2;
export const CUSHION_R_MAX = 0.85;
/**
 * Round 2. A tree roll at the foot of relief is no tree but a clump of low evergreen bush, the oak maquis of these hills: the
 * wide bush model (1.8 m across, 0.9 m tall at scale 1) with one or two of the round one against it, each under a metre. A
 * tree roll on the plain stays the single tree it was, of the species the theme names.
 */
export const MAQUIS_MIN = 3;
export const MAQUIS_MAX = 5;
export const MAQUIS_WIDE_VARIANT = 1;
export const MAQUIS_ROUND_VARIANT = 0;
/** The real frame (run 4): clumps under a metre vanished at play zoom and the plain read as empty. Oak scrub stands 1 to 3 m:
 * the wide bush in the middle is 1.26 to 1.71 m tall (2.5 to 3.4 m across), the round ones about it 1.0 to 1.5 m. */
export const MAQUIS_MAIN_SCALE_MIN = 1.4;
export const MAQUIS_MAIN_SCALE_MAX = 1.9;
export const MAQUIS_SCALE_MIN = 1.1;
export const MAQUIS_SCALE_MAX = 1.7;
export const MAQUIS_R_MIN = 0.45;
export const MAQUIS_R_MAX = 1.0;
/**
 * Round 2. An outcrop on open ground was any of the three boulder models at up to 2.6 m, and the tall pointed one read as a
 * cone. It is a group now: the low model (0.91 m tall and 2.5 m across at scale 1) under 0.86 m, with one or two smaller
 * stones beside it, the low model again or the blunt one (2.16 m at scale 1) under 0.82 m. Never the pointed model. The `b`
 * boulder FIELD is not touched: it stops a vehicle, and has to look as if it does.
 */
export const OUTCROP_MIN = 2;
export const OUTCROP_MAX = 3;
export const OUTCROP_LOW_VARIANT = 2;
export const OUTCROP_BLUNT_VARIANT = 1;
export const OUTCROP_MAIN_SCALE_MIN = 0.55;
export const OUTCROP_MAIN_SCALE_MAX = 0.94;
export const OUTCROP_LOW_SCALE_MIN = 0.3;
export const OUTCROP_LOW_SCALE_MAX = 0.5;
export const OUTCROP_BLUNT_SCALE_MIN = 0.2;
export const OUTCROP_BLUNT_SCALE_MAX = 0.38;
export const OUTCROP_R_MIN = 0.45;
export const OUTCROP_R_MAX = 0.8;

/**
 * Round 3 (the manager: "at least 12 trees in the play view, olives on the plain in loose groups of two or three"). On the
 * plain a single tree roll draws nothing; the trees stand in groups, one at most to a cell of `TREE_GROUP_CELL` tiles a
 * side, in `TREE_GROUP_P` of the cells: the cell's first candidate tile that is plain open ground at least
 * `TREE_GROUP_EDGE_TILES` from an edge feature holds a tree, and one or two more stand `TREE_GROUP_R_MIN` to
 * `TREE_GROUP_R_MAX` tiles from it (3.6 to 5.1 m: an olive's crown is about 4 m). A candidate lies in the middle
 * `TREE_GROUP_CORE` tiles of its cell, so the first trees of two groups stand 5.3 tiles apart at least and no two groups run
 * together: 1.9 tiles of open ground between them at the least. The species is the theme's own open-ground tree
 * (`OpenScatter.tree`), so a swap is one word of data.
 */
export const TREE_GROUP_CELL = 7;
export const TREE_GROUP_CORE = 2;
export const TREE_GROUP_P = 0.9;
export const TREE_GROUP_TRIES = 3;
export const TREE_GROUP_MIN = 2;
export const TREE_GROUP_MAX = 3;
export const TREE_GROUP_R_MIN = 1.2;
export const TREE_GROUP_R_MAX = 1.7;
export const TREE_GROUP_EDGE_TILES = 3;

/** The candidate tile `k` of the tree-group cell `(cx, cy)`. */
export function treeGroupCandidate(cx: number, cy: number, k: number): readonly [number, number] {
  return [
    cx * TREE_GROUP_CELL + Math.floor((TREE_GROUP_CELL - TREE_GROUP_CORE) / 2) + Math.floor(tileHash(cx * 3 + k + 26209, cy + 26309) * TREE_GROUP_CORE),
    cy * TREE_GROUP_CELL + Math.floor((TREE_GROUP_CELL - TREE_GROUP_CORE) / 2) + Math.floor(tileHash(cx + 26407, cy * 3 + k + 26501) * TREE_GROUP_CORE),
  ];
}

/**
 * Round 3 (the manager: "Stones: gathered in a few groups, the open plain nearly bare"). On the plain no single stone and no
 * outcrop is rolled. Loose stone lies in groups, one at most to a cell of `STONE_GROUP_CELL` tiles a side, in
 * `STONE_GROUP_P` of the cells, laid out like the tree groups on streams of their own: one low boulder (the outcrop's main
 * stone, under 0.86 m) with `STONE_GROUP_MIN` to `STONE_GROUP_MAX` small stones within `STONE_GROUP_R_MAX` tiles of it, most
 * of them close in. The foot of relief keeps its own stones.
 */
export const STONE_GROUP_CELL = 8;
export const STONE_GROUP_P = 0.45;
export const STONE_GROUP_TRIES = 3;
export const STONE_GROUP_MIN = 4;
export const STONE_GROUP_MAX = 7;
export const STONE_GROUP_R_MIN = 0.3;
export const STONE_GROUP_R_MAX = 1.1;
export const STONE_GROUP_SCALE_MIN = 0.5;
export const STONE_GROUP_SCALE_MAX = 1.1;

/** The candidate tile `k` of the stone-group cell `(cx, cy)`. */
export function stoneGroupCandidate(cx: number, cy: number, k: number): readonly [number, number] {
  return [
    cx * STONE_GROUP_CELL + Math.floor(tileHash(cx * 3 + k + 28001, cy + 28109) * STONE_GROUP_CELL),
    cy * STONE_GROUP_CELL + Math.floor(tileHash(cx + 28201, cy * 3 + k + 28307) * STONE_GROUP_CELL),
  ];
}

/** How much more (or less) likely a plant is at `dist` tiles from the nearest edge feature. */
export function clumpGain(dist: number): number {
  return dist <= CLUMP_NEAR_TILES ? CLUMP_NEAR_GAIN : dist <= CLUMP_MID_TILES ? CLUMP_MID_GAIN : CLUMP_FAR_GAIN;
}

/** True where a tile is an edge feature: a `^` ridge, a knoll, a boulder field, a cover tile, or a bench. */
export function isClumpFeature(input: TerrainInput, x: number, y: number): boolean {
  const { width, height, decor, boulder, cover, elevation } = input;
  const t = y * width + x;
  const d = decor ? decor[t] : 0;
  if (d === DECOR_RIDGE || d === DECOR_KNOLL) return true;
  if (boulder && boulder[t] !== 0) return true;
  if (cover[t] !== 0) return true;
  if (!elevation) return false;
  const h = elevation[t] as number;
  const steps: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dy] of steps) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    if (Math.abs((elevation[ny * width + nx] as number) - h) >= CLUMP_BENCH_LEVELS) return true;
  }
  return false;
}

/** Tiles from each tile's centre to the nearest edge feature (0 on one), by a two-pass 1 / sqrt 2 chamfer. Infinity on a map with none. */
export function clumpEdgeDistance(input: TerrainInput): Float32Array {
  const { width, height } = input;
  const dist = new Float32Array(width * height).fill(Infinity);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (isClumpFeature(input, x, y)) dist[y * width + x] = 0;
  const D = Math.SQRT2;
  const relax = (t: number, x: number, y: number, dx: number, dy: number, w: number): void => {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
    const v = (dist[ny * width + nx] as number) + w;
    if (v < (dist[t] as number)) dist[t] = v;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      relax(t, x, y, -1, 0, 1);
      relax(t, x, y, 0, -1, 1);
      relax(t, x, y, -1, -1, D);
      relax(t, x, y, 1, -1, D);
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const t = y * width + x;
      relax(t, x, y, 1, 0, 1);
      relax(t, x, y, 0, 1, 1);
      relax(t, x, y, 1, 1, D);
      relax(t, x, y, -1, 1, D);
    }
  }
  return dist;
}
