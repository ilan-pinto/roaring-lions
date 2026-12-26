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
