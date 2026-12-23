/**
 * GH-3031: the small heap of stones at the foot of a breach's opening (the lead's decision of 23 Dec 2026). Where the
 * pieces lie, as numbers; no three.js in here (`breach-stone-batch.ts` draws them).
 *
 * The heap is PART OF THE HOLE, not of the flying pieces: it is laid at rest when the opening is cut and stays for as
 * long as the opening does. Nothing here has a clock. The debris pool's pieces fade 90 s after they are thrown and give
 * their slots up when the pool is full, so the pool cannot hold a heap that must outlast the mission; the heap takes the
 * pool's LOOK (its three shapes, masonry in the building's own colour), not its slots.
 *
 * It is a heap and not a throw, on purpose. A breach hurts nobody in the sim, and pieces flung a tile out would draw a
 * reach it does not have (the reason `drawBreach` draws no ring and no splash debris). So every piece lies wholly within
 * `BREACH_STONE_REACH_TILES` of the wall, outside it (the ground floor inside is never drawn), and within a step of the
 * opening along the wall.
 *
 * Real basis (the explosion-physics skill, section 7.6 and its photographs): a wall opened by a charge leaves its
 * stones on the sill and at its foot, block and brick sized, pale and unburnt; most of the wall goes inward, away from
 * the charge, so what lies outside is the smaller share. Six pieces is a readable stand-in for that share at play zoom,
 * not a count from a source.
 */
import { debrisHash } from './debris-flight';

/** Pieces in one heap. */
export const BREACH_STONE_COUNT = 6;
/** A piece's largest extent, tiles: 25 to 45 cm at 3 m a tile. The debris pool's largest chunk is over a metre. */
export const BREACH_STONE_SIZE_TILES: readonly [number, number] = [0.083, 0.15];
/** No part of a piece lies farther than this from the wall, tiles (0.75 m). */
export const BREACH_STONE_REACH_TILES = 0.25;
/** How far past each edge of the opening, along the wall, a piece's centre may lie, tiles. */
export const BREACH_STONE_SIDE_TILES = 0.25;
/** The debris pool's masonry shapes (`DEBRIS_SHAPES` indices: slab, block, shard). */
export const BREACH_STONE_SHAPES = 3;
/** The steps of the building's colour ramp a piece may take (its own colour and the two below it). None is charred. */
export const BREACH_STONE_TONES = 3;

export interface BreachStone {
  /** The piece's centre on the ground plane, tiles. */
  readonly x: number;
  readonly z: number;
  /** Largest extent, tiles. */
  readonly size: number;
  /** Turn about the vertical, radians. */
  readonly yaw: number;
  /** `DEBRIS_SHAPES` index. */
  readonly shape: number;
  /** Step down the building's colour ramp, 0 to `BREACH_STONE_TONES - 1`. */
  readonly tone: number;
}

/**
 * The heap for an opening of half-width `halfWidth` (tiles) cut at the wall point (`wx`, `wz`) on the face whose
 * outward normal is (`nx`, `nz`). Seeded by the building and the wall point to a sixteenth of a tile, so the same breach
 * lays the same stones on every machine and on a catch-up.
 *
 * The pieces are spread one to a cell along the wall (six cells across the opening and its two sides), so they read as
 * a line of rubble at the foot and not as one pile hiding the opening.
 */
export function planBreachStones(structure: number, wx: number, wz: number, nx: number, nz: number, halfWidth: number): BreachStone[] {
  const seed = (structure | 0) * 4099 + Math.round(wx * 16) * 131 + Math.round(wz * 16);
  // Along the wall: the normal turned a quarter.
  const tx = -nz;
  const tz = nx;
  const span = halfWidth + BREACH_STONE_SIDE_TILES;
  const cell = (2 * span) / BREACH_STONE_COUNT;
  const first = Math.floor(debrisHash(seed, 0, 7) * BREACH_STONE_SHAPES);
  const out: BreachStone[] = [];
  for (let k = 0; k < BREACH_STONE_COUNT; k++) {
    const size = BREACH_STONE_SIZE_TILES[0] + debrisHash(seed, k, 1) * (BREACH_STONE_SIZE_TILES[1] - BREACH_STONE_SIZE_TILES[0]);
    const along = -span + cell * (k + 0.15 + 0.7 * debrisHash(seed, k, 2));
    // The centre between half a piece from the wall and half a piece short of the reach: the whole piece is inside both.
    const away = size / 2 + debrisHash(seed, k, 3) * (BREACH_STONE_REACH_TILES - size);
    out.push({
      x: wx + tx * along + nx * away,
      z: wz + tz * along + nz * away,
      size,
      yaw: debrisHash(seed, k, 4) * Math.PI * 2,
      shape: (first + k) % BREACH_STONE_SHAPES,
      tone: Math.floor(debrisHash(seed, k, 5) * BREACH_STONE_TONES),
    });
  }
  return out;
}
