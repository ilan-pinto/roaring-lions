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
 * the charge, so what lies outside is the smaller share. Twelve pieces is a readable stand-in for that share, not a
 * count from a source.
 *
 * The first build (six pieces, one to a sixth of the span, in the wall's three darker tones) read in the pictures of
 * 23 Dec as a few dark chips in a line and not at all at play zoom. So it is a HEAP now, by the manager's numbers of
 * the same day: twelve pieces, ten of them inside the opening's own width and touching, three of those lying on the
 * others, the largest half a metre, in the wall's own colour and the paler tone of its fresh break.
 */
import { DEBRIS_REST_HEIGHT_FRACTION, debrisHash } from './debris-flight';

/** Pieces in one heap: `AT_WALL` against the wall, `IN_FRONT` before them, `ON_TOP` lying on the first row, `BESIDE` one to each side. */
export const BREACH_STONE_AT_WALL = 4;
export const BREACH_STONE_IN_FRONT = 3;
export const BREACH_STONE_ON_TOP = 3;
export const BREACH_STONE_BESIDE = 2;
export const BREACH_STONE_COUNT = BREACH_STONE_AT_WALL + BREACH_STONE_IN_FRONT + BREACH_STONE_ON_TOP + BREACH_STONE_BESIDE;
/** A piece's largest extent, tiles: 25 to 50 cm at 3 m a tile. The debris pool's largest chunk is over a metre. */
export const BREACH_STONE_SIZE_TILES: readonly [number, number] = [0.083, 0.167];
/** The row against the wall is the heap's base: none of its pieces is smaller than this, tiles (33 cm). */
export const BREACH_STONE_BASE_MIN_TILES = 0.11;
/** No piece off the base row is larger than this, tiles (37.5 cm): the big stones are underneath. */
export const BREACH_STONE_LOOSE_MAX_TILES = 0.125;
/** No part of a piece lies farther than this from the wall, tiles (0.75 m). */
export const BREACH_STONE_REACH_TILES = 0.25;
/** How far past each edge of the opening, along the wall, a piece's centre may lie, tiles. */
export const BREACH_STONE_SIDE_TILES = 0.25;
/** A piece before the base row overlaps the base piece behind it by this, tiles (6 cm). */
export const BREACH_STONE_OVERLAP_TILES = 0.02;
/** A piece on top rests this high, tiles: the height of the lowest base piece, so it never floats over a gap. */
export const BREACH_STONE_LIFT_TILES = BREACH_STONE_BASE_MIN_TILES * DEBRIS_REST_HEIGHT_FRACTION;
/** A piece on top leans by 0.2 rad to this, radians: it lies on two stones of unequal height. */
export const BREACH_STONE_TILT_MAX = 0.45;
/** The debris pool's masonry shapes (`DEBRIS_SHAPES` indices: slab, block, shard). */
export const BREACH_STONE_SHAPES = 3;
/** Tones: 0 the wall's own colour, 1 one step PALER (the fresh break; the hole's own `scar` tone). None darker, none charred. */
export const BREACH_STONE_TONES = 2;

export interface BreachStone {
  /** The piece's centre on the ground plane, tiles. */
  readonly x: number;
  readonly z: number;
  /** Largest extent, tiles. */
  readonly size: number;
  /** Turn about the vertical, radians. */
  readonly yaw: number;
  /** Height of the piece's underside above the ground, tiles: 0, or `BREACH_STONE_LIFT_TILES` for a piece on top. */
  readonly lift: number;
  /** Lean about a level axis, radians: 0 for a piece on the ground. */
  readonly tilt: number;
  /** `DEBRIS_SHAPES` index. */
  readonly shape: number;
  /** 0 the wall's own colour, 1 one step paler. */
  readonly tone: number;
}

/**
 * The heap for an opening of half-width `halfWidth` (tiles) cut at the wall point (`wx`, `wz`) on the face whose
 * outward normal is (`nx`, `nz`). Seeded by the building and the wall point to a sixteenth of a tile, so the same breach
 * lays the same stones on every machine and on a catch-up.
 *
 * Four big pieces stand against the wall across the opening's width, closer together than they are wide, so they
 * touch. Three smaller ones lie before them, each against the base piece behind it. Three lie ON the first row, each over the joint of two base pieces, and
 * lean. One lies to each side of the opening. Every piece, wherever it is, lies wholly outside the wall and wholly
 * within `BREACH_STONE_REACH_TILES` of it (a leaning piece is bounded as if it lay flat, which is the larger bound).
 */
export function planBreachStones(structure: number, wx: number, wz: number, nx: number, nz: number, halfWidth: number): BreachStone[] {
  const seed = (structure | 0) * 4099 + Math.round(wx * 16) * 131 + Math.round(wz * 16);
  // Along the wall: the normal turned a quarter.
  const tx = -nz;
  const tz = nx;
  const [small, large] = BREACH_STONE_SIZE_TILES;
  const first = Math.floor(debrisHash(seed, 0, 7) * BREACH_STONE_SHAPES);
  const out: BreachStone[] = [];
  const put = (along: number, away: number, size: number, lift: number, tilt: number): void => {
    const k = out.length;
    out.push({
      x: wx + tx * along + nx * away,
      z: wz + tz * along + nz * away,
      size,
      yaw: debrisHash(seed, k, 4) * Math.PI * 2,
      lift,
      tilt,
      shape: (first + k) % BREACH_STONE_SHAPES,
      tone: debrisHash(seed, k, 5) < 1 / 3 ? 1 : 0,
    });
  };
  const loose = (k: number): number => small + debrisHash(seed, k, 1) * (BREACH_STONE_LOOSE_MAX_TILES - small);
  // The base row: against the wall, one to a quarter of the opening's width.
  const cell = (2 * halfWidth) / BREACH_STONE_AT_WALL;
  for (let j = 0; j < BREACH_STONE_AT_WALL; j++) {
    const size = BREACH_STONE_BASE_MIN_TILES + debrisHash(seed, out.length, 1) * (large - BREACH_STONE_BASE_MIN_TILES);
    put(-halfWidth + cell * (j + 0.5), size / 2 + debrisHash(seed, out.length, 3) * 0.015, size, 0, 0);
  }
  // Before them: each pushed up against the base piece behind it (overlapping it by `BREACH_STONE_OVERLAP_TILES`, so
  // the two read as one pile), or as far out as the reach allows when that piece is a big one.
  for (let j = 0; j < BREACH_STONE_IN_FRONT; j++) {
    const size = loose(out.length);
    const along = -halfWidth + ((2 * halfWidth) / BREACH_STONE_IN_FRONT) * (j + 0.3 + 0.4 * debrisHash(seed, out.length, 2));
    const behind = out[Math.min(BREACH_STONE_AT_WALL - 1, Math.max(0, Math.floor((along + halfWidth) / cell)))];
    const depth = (behind.x - wx) * nx + (behind.z - wz) * nz + behind.size / 2;
    put(along, Math.min(depth + size / 2 - BREACH_STONE_OVERLAP_TILES, BREACH_STONE_REACH_TILES - size / 2), size, 0, 0);
  }
  // On top: over the joint of two base pieces, leaning.
  for (let j = 0; j < BREACH_STONE_ON_TOP; j++) {
    const size = loose(out.length);
    const tilt = 0.2 + debrisHash(seed, out.length, 6) * (BREACH_STONE_TILT_MAX - 0.2);
    put(-halfWidth + cell * (j + 1), size / 2 + 0.005 + debrisHash(seed, out.length, 3) * 0.015, size, BREACH_STONE_LIFT_TILES, tilt);
  }
  // Beside: one to each side of the opening, clear of its edge.
  for (let j = 0; j < BREACH_STONE_BESIDE; j++) {
    const size = loose(out.length);
    const along = halfWidth + size / 2 + debrisHash(seed, out.length, 2) * (BREACH_STONE_SIDE_TILES - size);
    put(j === 0 ? -along : along, size / 2 + debrisHash(seed, out.length, 3) * (BREACH_STONE_REACH_TILES - size), size, 0, 0);
  }
  return out;
}
