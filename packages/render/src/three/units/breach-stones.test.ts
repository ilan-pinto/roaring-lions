import { describe, expect, it } from 'vitest';
import { planBreachStones, type BreachStone } from './breach-stones';

/** Literals, not the module's: 3 m a tile, the breach's opening half-width, the numbers of 23 Dec in metres. */
const TILE_M = 3;
const HALF_WIDTH = 0.167;
const FACES: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
/** Forty heaps on the east face of forty buildings. */
const HEAPS: readonly BreachStone[][] = Array.from({ length: 40 }, (_, s) => planBreachStones(s, 22, 20.5 + s * 0.31, 1, 0, HALF_WIDTH));
const alongOf = (p: BreachStone, s: number): number => p.z - (20.5 + s * 0.31);
const planDist = (a: BreachStone, b: BreachStone): number => Math.hypot(a.x - b.x, a.z - b.z);

describe("the breach's heap of stones: twelve pieces piled at the foot of the opening, and no farther (GH-3031)", () => {
  // Mutations: a row's count; the size band's top raised to the debris pool's 0.35; the base row's floor dropped.
  it('twelve pieces, each 25 to 50 cm across, and one of half a metre can occur', () => {
    let largest = 0;
    for (const heap of HEAPS) {
      expect(heap).toHaveLength(12);
      for (const p of heap) {
        expect(p.size * TILE_M).toBeGreaterThanOrEqual(0.249);
        expect(p.size * TILE_M).toBeLessThanOrEqual(0.501);
        largest = Math.max(largest, p.size * TILE_M);
      }
    }
    // The band's top is used, not only allowed: over forty heaps the largest stone is within 2 cm of half a metre.
    expect(largest).toBeGreaterThan(0.48);
  });

  // The rule that keeps the heap from stating a reach: on every face, every piece lies WHOLLY outside the wall and
  // wholly within 0.75 m of it, and its centre within a quarter tile of the opening's edge along the wall.
  // Mutations: the reach doubled; a piece's own half-size not counted (a piece half inside the wall); the normal's sign
  // flipped (the heap inside the house); the side margin doubled; the tangent taken as the normal.
  it('every piece lies outside the wall, wholly within 0.75 m of it, and at or beside the opening', () => {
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

  // A heap, not a line: ten of the twelve have their centre inside the opening's own width, and each of those ten
  // touches another piece (their centres are closer than their half-sizes summed). The other two lie one to each side.
  // Mutations: the base row spread over the whole span; the pieces before it pushed out to the sides; both side
  // pieces on one side.
  it("ten of the twelve are inside the opening's width and touch another piece; one lies to each side", () => {
    for (const [s, heap] of HEAPS.entries()) {
      const inside = heap.filter((p) => Math.abs(alongOf(p, s)) <= HALF_WIDTH);
      expect(inside).toHaveLength(10);
      for (const p of inside) {
        expect(heap.some((q) => q !== p && planDist(p, q) < (p.size + q.size) / 2), `piece at along ${alongOf(p, s).toFixed(3)} touches another`).toBe(true);
      }
      const beside = heap.filter((p) => Math.abs(alongOf(p, s)) > HALF_WIDTH);
      expect(beside.map((p) => Math.sign(alongOf(p, s))).sort()).toEqual([-1, 1]);
    }
  });

  // Three lie on the others. Each is over a ground piece (its centre within that piece's half-size), rests no higher
  // than that piece is tall (it never floats), leans, and is no bigger than what it lies on. The rest lie flat on the
  // ground.
  // Mutations: no piece lifted; the lift doubled (a piece hanging in the air); a piece on top with no lean; a piece on
  // the ground leaning (its edge under the ground); the pieces on top moved off the base row.
  it('three pieces lie on the others, leaning, and none of them floats; the other nine lie flat on the ground', () => {
    for (const heap of HEAPS) {
      const top = heap.filter((p) => p.lift > 0);
      const ground = heap.filter((p) => p.lift === 0);
      expect([top.length, ground.length]).toEqual([3, 9]);
      for (const p of ground) expect(p.tilt).toBe(0);
      for (const p of top) {
        expect(p.tilt).toBeGreaterThanOrEqual(0.2);
        expect(p.tilt).toBeLessThanOrEqual(0.45);
        const under = ground.filter((g) => planDist(p, g) < g.size / 2);
        expect(under.length, 'a ground piece under it').toBeGreaterThanOrEqual(1);
        // A piece is 0.34 of its size tall.
        for (const g of under) {
          expect(p.lift).toBeLessThanOrEqual(g.size * 0.34 + 1e-9);
          expect(p.size).toBeLessThanOrEqual(g.size + 0.016);
        }
      }
    }
  });

  // Mutations: the seed not reading the building; not reading the wall point; `Math.random` in place of the hash.
  it('the same breach lays the same stones; another building, or another place on the wall, lays others', () => {
    const a = planBreachStones(7, 22, 20.5, 1, 0, HALF_WIDTH);
    expect(planBreachStones(7, 22, 20.5, 1, 0, HALF_WIDTH)).toEqual(a);
    expect(planBreachStones(8, 22, 20.5, 1, 0, HALF_WIDTH).map((p) => p.size)).not.toEqual(a.map((p) => p.size));
    expect(planBreachStones(7, 22, 21.5, 1, 0, HALF_WIDTH).map((p) => p.size)).not.toEqual(a.map((p) => p.size));
  });

  // Mutations: one shape only; a tone index past the two (a darker step of the ramp, or the charred key).
  it("the shapes are the debris pool's three, all of them in a heap; the tones are the wall's own and one paler, most of them the wall's own", () => {
    let own = 0;
    let paler = 0;
    for (const heap of HEAPS) {
      expect([...new Set(heap.map((p) => p.shape))].sort()).toEqual([0, 1, 2]);
      for (const p of heap) {
        expect([0, 1]).toContain(p.tone);
        if (p.tone === 0) own++;
        else paler++;
      }
    }
    expect(paler).toBeGreaterThan(0);
    expect(own).toBeGreaterThan(paler);
  });
});
