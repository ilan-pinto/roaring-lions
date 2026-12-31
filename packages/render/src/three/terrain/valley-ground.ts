/**
 * GH-3393: a wet valley's two layers (`land.ground: "valley"`). The two bytes of the land field (`land-field.ts`) that the coastal
 * plain gives to field soil (R) and dust (G) are given here to what rain and water leave on a valley floor:
 *
 *   R  dark wet mud: along the water (full to `VALLEY_MUD_FULL` tiles, gone by `VALLEY_MUD_REACH`), and in a few patches out on
 *      the floor at `VALLEY_PATCH_SHARE`. None on a camp's ground, where a force forms up.
 *   G  wet stone: a narrow broken strand at the water's edge, and the fallen rock at a cliff's foot. It fades out towards a cover
 *      tile's middle (`openShares`), so it never reads as cover.
 *
 * Read from the map's water (`~`) and rock (`^`) and from nothing else: no map id, no zone, no marker. A tone, never a shape.
 * Presentation only: the sim never reads it.
 */
import { fbm2 } from './noise';
import { DECOR_MARSH } from './shared';
import type { TerrainInput } from './types';

/** The mud along the water: full to here, gone by here, in tiles from a `~` tile's edge. A slow noise moves the far edge. Kept near the water: out on the floor the brown is close to the Lavi's own
 *  paint (at reach 3 and patches 0.6 it stood out from its ground at 10.1 against today's 12.7). */
export const VALLEY_MUD_FULL = 0.9;
export const VALLEY_MUD_REACH = 2.2;
export const VALLEY_MUD_TILES = 5;
/** Patches out on the floor: a noise of `VALLEY_PATCH_TILES` a cycle over `LO`, full from `HI`, at this share of the bank's. */
export const VALLEY_PATCH_TILES = 9;
export const VALLEY_PATCH_LO = 0.12;
export const VALLEY_PATCH_HI = 0.32;
export const VALLEY_PATCH_SHARE = 0.25;
/** A finer noise (tiles a cycle) thins both unevenly, never below this share. */
export const VALLEY_BREAK_TILES = 2.3;
export const VALLEY_BREAK_FLOOR = 0.7;
/** The stones: how far from a `~` tile's edge, and from a cliff's foot, in tiles. */
export const VALLEY_STRAND_REACH = 0.7;
export const VALLEY_SCREE_REACH = 1.2;

const SEED_REACH = 3391;
const SEED_PATCH = 3407;
const SEED_BREAK = 3413;
const SEED_STONE = 3433;

const smoothstep = (lo: number, hi: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/** Tiles from a world point to the nearest `~` tile's edge (0 inside one), or Infinity past `VALLEY_MUD_REACH`. */
export function waterDistance(input: Pick<TerrainInput, 'width' | 'height' | 'decor'>, px: number, pz: number): number {
  const { width, height, decor } = input;
  if (decor === null) return Infinity;
  const reach = Math.ceil(VALLEY_MUD_REACH) + 1;
  const hx = Math.floor(px);
  const hz = Math.floor(pz);
  let best = Infinity;
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const tx = hx + dx;
      const tz = hz + dz;
      if (tx < 0 || tz < 0 || tx >= width || tz >= height || decor[tz * width + tx] !== DECOR_MARSH) continue;
      const d = Math.hypot(Math.max(tx - px, 0, px - (tx + 1)), Math.max(tz - pz, 0, pz - (tz + 1)));
      if (d < best) best = d;
    }
  }
  return best;
}

/** `[mud, stone]`, 0 to 1, at a world point `cliff` tiles from the nearest cliff's foot (Infinity: none near). */
export function valleyLayersAt(input: TerrainInput, px: number, pz: number, cliff: number): [number, number] {
  const water = waterDistance(input, px, pz);
  const reach = VALLEY_MUD_REACH - 0.8 * Math.min(1, Math.max(0, 0.5 + 0.5 * fbm2(px, pz, VALLEY_MUD_TILES, 2, SEED_REACH)));
  const bank = water < reach ? 1 - smoothstep(VALLEY_MUD_FULL, reach, water) : 0;
  const patch = VALLEY_PATCH_SHARE * smoothstep(VALLEY_PATCH_LO, VALLEY_PATCH_HI, fbm2(px, pz, VALLEY_PATCH_TILES, 2, SEED_PATCH));
  const fine = Math.min(1, Math.max(0, 0.5 + 0.5 * fbm2(px, pz, VALLEY_BREAK_TILES, 2, SEED_BREAK)));
  const mud = Math.max(bank, patch) * (VALLEY_BREAK_FLOOR + (1 - VALLEY_BREAK_FLOOR) * fine);
  const strand = water < VALLEY_STRAND_REACH ? 1 - smoothstep(VALLEY_STRAND_REACH * 0.5, VALLEY_STRAND_REACH, water) : 0;
  const scree = cliff < VALLEY_SCREE_REACH ? 1 - smoothstep(VALLEY_SCREE_REACH * 0.4, VALLEY_SCREE_REACH, cliff) : 0;
  const lumps = Math.min(1, Math.max(0, 0.75 + 0.6 * fbm2(px, pz, 1.1, 2, SEED_STONE)));
  return [mud, Math.max(strand, scree) * lumps];
}
