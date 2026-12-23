import { describe, expect, it } from 'vitest';
import { BREACH_STONE_COUNT, BREACH_STONE_REACH_TILES, BREACH_STONE_SHAPES, BREACH_STONE_SIDE_TILES, BREACH_STONE_SIZE_TILES, BREACH_STONE_TONES, planBreachStones } from './breach-stones';

/** Literals, not the module's: 3 m a tile, the breach's opening half-width, the lead-approved numbers in metres. */
const TILE_M = 3;
const HALF_WIDTH = 0.167;
const FACES: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

describe("the breach's heap of stones: six pieces at the foot of the opening, and no farther (GH-3031)", () => {
  // Mutations: the count; the size band's top raised to the debris pool's 0.35; its bottom lowered.
  it('six pieces, each 25 to 45 cm across', () => {
    expect(BREACH_STONE_COUNT).toBe(6);
    expect(BREACH_STONE_SIZE_TILES[0] * TILE_M).toBeCloseTo(0.25, 2);
    expect(BREACH_STONE_SIZE_TILES[1] * TILE_M).toBeCloseTo(0.45, 2);
    for (let s = 0; s < 40; s++) {
      const heap = planBreachStones(s, 22, 20.5 + s * 0.31, 1, 0, HALF_WIDTH);
      expect(heap).toHaveLength(6);
      for (const p of heap) {
        expect(p.size * TILE_M).toBeGreaterThanOrEqual(0.249);
        expect(p.size * TILE_M).toBeLessThanOrEqual(0.451);
      }
    }
  });

  // The rule that keeps the heap from stating a reach: on every face, every piece lies WHOLLY outside the wall and
  // wholly within 0.75 m of it, and its centre within a quarter tile of the opening's edge along the wall.
  // Mutations: the reach doubled; the piece's own half-size not counted (`away` from 0, a piece half inside the wall);
  // the normal's sign flipped (the heap inside the house); the side margin doubled; the tangent taken as the normal.
  it('every piece lies outside the wall, wholly within 0.75 m of it, and beside the opening', () => {
    expect(BREACH_STONE_REACH_TILES * TILE_M).toBeCloseTo(0.75, 6);
    expect(BREACH_STONE_SIDE_TILES).toBe(0.25);
    for (const [nx, nz] of FACES) {
      for (let s = 0; s < 40; s++) {
        const wx = 20 + s * 0.37;
        const wz = 31 - s * 0.19;
        for (const p of planBreachStones(s, wx, wz, nx, nz, HALF_WIDTH)) {
          const away = (p.x - wx) * nx + (p.z - wz) * nz;
          const along = (p.x - wx) * -nz + (p.z - wz) * nx;
          expect(away - p.size / 2).toBeGreaterThanOrEqual(-1e-9);
          expect(away + p.size / 2).toBeLessThanOrEqual(0.25 + 1e-9);
          expect(Math.abs(along)).toBeLessThanOrEqual(HALF_WIDTH + 0.25 + 1e-9);
        }
      }
    }
  });

  // A line of rubble, not one pile: the six centres are in six different sixths of the span along the wall.
  // Mutation: the cell index dropped from `along` (every piece in the first cell).
  it('the pieces are spread along the foot, one to a sixth of the span', () => {
    const span = HALF_WIDTH + 0.25;
    for (let s = 0; s < 40; s++) {
      const cells = planBreachStones(s, 22, 20.5, 1, 0, HALF_WIDTH).map((p) => Math.floor(((p.z - 20.5 + span) / (2 * span)) * 6));
      expect([...cells].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    }
  });

  // Mutations: the seed not reading the building; not reading the wall point; `Math.random` in place of the hash.
  it('the same breach lays the same stones; another building, or another place on the wall, lays others', () => {
    const a = planBreachStones(7, 22, 20.5, 1, 0, HALF_WIDTH);
    expect(planBreachStones(7, 22, 20.5, 1, 0, HALF_WIDTH)).toEqual(a);
    expect(planBreachStones(8, 22, 20.5, 1, 0, HALF_WIDTH).map((p) => p.size)).not.toEqual(a.map((p) => p.size));
    expect(planBreachStones(7, 22, 21.5, 1, 0, HALF_WIDTH).map((p) => p.size)).not.toEqual(a.map((p) => p.size));
  });

  // Mutations: a shape index past the pool's three; a tone past the ramp's three (the charred key is the fourth).
  it("the shapes are the debris pool's three, all of them in a heap; the tones are the wall's own three, none charred", () => {
    expect([BREACH_STONE_SHAPES, BREACH_STONE_TONES]).toEqual([3, 3]);
    for (let s = 0; s < 40; s++) {
      const heap = planBreachStones(s, 22, 20.5, 1, 0, HALF_WIDTH);
      expect([...new Set(heap.map((p) => p.shape))].sort()).toEqual([0, 1, 2]);
      for (const p of heap) expect([0, 1, 2]).toContain(p.tone);
    }
  });
});
