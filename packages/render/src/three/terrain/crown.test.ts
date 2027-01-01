/**
 * `crown.ts`'s summit test on hand-built maps, and the control map's soft
 * edge for a crown (`surfaceWeightsAt`): a crown is rock the draw mask has
 * cleared, so it blends across its tile edge instead of stopping hard -- the
 * diamond edge the mock photographed on Milh Flats.
 */
import { describe, it, expect } from 'vitest';
import { crownMask, drawnRidges, liftCrowns, lowerHumps, ridgeHumps, unterraceCrowns, CROWN_LIFT_LEVELS } from './crown';
import { surfaceWeightsAt } from './control-map';
import { DECOR_RIDGE } from './shared';
import type { TerrainInput } from './types';

const W = 9;
const H = 9;

/** A 2x2 `^` crown at (3..4, 3..4) on a knoll: level 3 at the crown, 2 around it, 1 beyond. */
function tell(): { decor: Uint8Array; blocked: Uint8Array; levels: Uint8Array } {
  const decor = new Uint8Array(W * H);
  const blocked = new Uint8Array(W * H);
  const levels = new Uint8Array(W * H).fill(1);
  for (let y = 2; y <= 5; y++) for (let x = 2; x <= 5; x++) levels[y * W + x] = 2;
  for (const [x, y] of [[3, 3], [4, 3], [3, 4], [4, 4]]) {
    decor[y * W + x] = DECOR_RIDGE;
    blocked[y * W + x] = 1;
    levels[y * W + x] = 3;
  }
  return { decor, blocked, levels };
}
const at = (x: number, y: number) => y * W + x;

describe('crownMask: a summit, not just a small cluster', () => {
  it('a bare crown on a knoll is a crown', () => {
    const { decor, blocked, levels } = tell();
    const m = crownMask(decor, blocked, levels, W, H);
    expect([m[at(3, 3)], m[at(4, 4)], m[at(2, 2)]]).toEqual([1, 1, 0]);
  });
  it('touching another blocked tile (a building) it is not', () => {
    const { decor, blocked, levels } = tell();
    blocked[at(5, 5)] = 1; // a building on the diagonal
    expect(crownMask(decor, blocked, levels, W, H).some(Boolean)).toBe(false);
  });
  it('with ground around it standing higher it is not', () => {
    const { decor, blocked, levels } = tell();
    levels[at(2, 4)] = 4;
    expect(crownMask(decor, blocked, levels, W, H).some(Boolean)).toBe(false);
  });
  it('a cluster of 13 tiles is a wall, not a crown', () => {
    const decor = new Uint8Array(W * H);
    const blocked = new Uint8Array(W * H);
    const ridge = (x: number, y: number): void => {
      decor[at(x, y)] = DECOR_RIDGE;
      blocked[at(x, y)] = 1;
    };
    for (let x = 0; x < 9; x++) ridge(x, 4);
    for (let x = 0; x < 4; x++) ridge(x, 5);
    expect(crownMask(decor, blocked, null, W, H).some(Boolean)).toBe(false);
  });
  it('lifts by CROWN_LIFT_LEVELS, clamped at 9, and writes neither input', () => {
    const { decor, blocked, levels } = tell();
    const m = crownMask(decor, blocked, levels, W, H);
    const lifted = liftCrowns(levels, m);
    expect(lifted[at(3, 3)]).toBe(3 + CROWN_LIFT_LEVELS);
    expect(lifted[at(2, 2)]).toBe(2);
    expect(levels[at(3, 3)]).toBe(3);
    expect(unterraceCrowns(blocked, m)[at(3, 3)]).toBe(0);
    expect(blocked[at(3, 3)]).toBe(1);
    const high = new Uint8Array(levels).fill(8);
    expect(liftCrowns(high, m)[at(3, 3)]).toBe(9);
  });
});

describe('the control map blends a crown across its edge', () => {
  function input(terraced: boolean): TerrainInput {
    const { decor, blocked } = tell();
    return {
      width: W,
      height: H,
      decor,
      elevation: null,
      blocked: terraced ? blocked : new Uint8Array(W * H),
      cover: new Uint8Array(W * H),
    };
  }
  // A point on the crown, 0.06 tile inside its west edge (x = 3), mid-tile in z.
  const inside: [number, number] = [3.06, 3.5];
  // And 0.06 tile outside it.
  const outside: [number, number] = [2.94, 3.5];

  it('a terraced ridge stops hard: full rock just inside its edge', () => {
    expect(surfaceWeightsAt(input(true), ...inside).rock).toBe(1);
  });
  it('a crown is rock just inside its edge too, and rock just outside it', () => {
    expect(surfaceWeightsAt(input(false), ...inside).rock).toBeGreaterThan(0.9);
    expect(surfaceWeightsAt(input(false), ...outside).rock).toBeGreaterThan(0.7);
  });
  it('a crown fades over a tile instead of stopping at its edge', () => {
    const w = (x: number) => surfaceWeightsAt(input(false), x, 3.5).rock;
    const t = (x: number) => surfaceWeightsAt(input(true), x, 3.5).rock;
    // Half a tile out from the west edge: a terraced ridge's 0.5-tile apron
    // is spent (to within its bend), a crown's skirt is about half rock.
    expect(t(2.5)).toBeLessThan(0.45);
    expect(w(2.5)).toBeGreaterThan(0.3);
    expect(w(2.5)).toBeLessThan(0.8);
    // More than a tile out (plus the bend): none.
    expect(w(1.6)).toBe(0);
    // And monotone down the flank.
    expect(w(2.9)).toBeGreaterThan(w(2.5));
    expect(w(2.5)).toBeGreaterThan(w(2.1));
  });
  it('the middle of a crown tile is all rock', () => {
    expect(surfaceWeightsAt(input(false), 3.5, 3.5).rock).toBeCloseTo(1, 6);
  });
});

describe('ridgeHumps (GH-3187): a ridge one tile wide, standing on open ground, is a hump', () => {
  /** A west-east ridge of `^` along row 4, columns 1 to 7, at `own`; the ground north of it at `north`, the rest at `south`. */
  function ridge(own: number, north: number, south: number): { decor: Uint8Array; levels: Uint8Array } {
    const decor = new Uint8Array(W * H);
    const levels = new Uint8Array(W * H).fill(south);
    for (let y = 0; y < 4; y++) for (let x = 0; x < W; x++) levels[at(x, y)] = north;
    for (let x = 1; x <= 7; x++) {
      decor[at(x, 4)] = DECOR_RIDGE;
      levels[at(x, 4)] = own;
    }
    return { decor, levels };
  }

  it('marks every tile of the run, with the lower ground beside it', () => {
    const { decor, levels } = ridge(5, 3, 1);
    const found = ridgeHumps(null, decor, levels, W, H);
    expect(found?.count).toBe(7);
    for (let x = 1; x <= 7; x++) {
      expect(found?.humps.mask[at(x, 4)]).toBe(1);
      expect(found?.beside[at(x, 4)]).toBe(1);
    }
    expect(found?.humps.mask[at(0, 4)]).toBe(0);
    expect(found?.humps.mask[at(4, 3)]).toBe(0);
  });

  it('the summit is the tile\'s own level and two, or 5.3 over the higher side where that is more', () => {
    // 6 over a higher side of 2: own + 2 = 8 beats 2 + 5.3.
    expect(ridgeHumps(null, ...Object.values(ridge(6, 2, 1)) as [Uint8Array, Uint8Array], W, H)?.humps.top[at(4, 4)]).toBe(8);
    // 3 over a higher side of 2: 2 + 5.3 beats own + 2 = 5. A ridge a level over its ground still stands 3 m at its lowest.
    expect(ridgeHumps(null, ...Object.values(ridge(3, 2, 1)) as [Uint8Array, Uint8Array], W, H)?.humps.top[at(4, 4)]).toBeCloseTo(7.3, 5);
    // And it is not clamped to the grid's 9: a ridge at 9 over ground at 6 stands at 11.3.
    expect(ridgeHumps(null, ...Object.values(ridge(9, 6, 6)) as [Uint8Array, Uint8Array], W, H)?.humps.top[at(4, 4)]).toBeCloseTo(11.3, 5);
  });

  it('a ridge two tiles wide is no hump, nor one with ground as high on one side', () => {
    const wide = ridge(5, 3, 1);
    for (let x = 1; x <= 7; x++) {
      wide.decor[at(x, 5)] = DECOR_RIDGE;
      wide.levels[at(x, 5)] = 5;
    }
    expect(ridgeHumps(null, wide.decor, wide.levels, W, H)).toBeNull();
    const ledge = ridge(5, 5, 1);
    expect(ridgeHumps(null, ledge.decor, ledge.levels, W, H)).toBeNull();
  });

  it('a spine on a plateau, with lower rock on both sides, is no hump: it has no ground to come down to', () => {
    const { decor, levels } = ridge(5, 3, 3);
    for (let x = 1; x <= 7; x++) {
      decor[at(x, 3)] = DECOR_RIDGE;
      decor[at(x, 5)] = DECOR_RIDGE;
    }
    expect(ridgeHumps(null, decor, levels, W, H)).toBeNull();
    // Rock on one side alone is enough to leave it cut.
    const one = ridge(5, 3, 3);
    for (let x = 1; x <= 7; x++) one.decor[at(x, 3)] = DECOR_RIDGE;
    expect(ridgeHumps(null, one.decor, one.levels, W, H)).toBeNull();
  });

  it('a tile the crown already marks stays a crown, and a flat map has none', () => {
    const { decor, levels } = ridge(5, 3, 1);
    const crown = new Uint8Array(W * H);
    crown[at(4, 4)] = 1;
    const found = ridgeHumps(crown, decor, levels, W, H);
    expect(found?.count).toBe(6);
    expect(found?.humps.mask[at(4, 4)]).toBe(0);
    // And it is ROCK to the humps beside it (a wall their flanks come down to): rock that is not a hump. A hump is not,
    // and open ground is not. Falsify: `rock[t] = 0` in `ridgeHumps`.
    expect(found?.humps.rock[at(4, 4)]).toBe(1);
    expect(found?.humps.rock[at(3, 4)]).toBe(0);
    expect(found?.humps.rock[at(4, 3)]).toBe(0);
    expect(Array.from(ridgeHumps(null, decor, levels, W, H)?.humps.rock ?? [1])).toEqual(new Array(W * H).fill(0));
    expect(ridgeHumps(null, decor, null, W, H)).toBeNull();
  });

  it('GH-3389: a thin line goes on as humps where it turns or lies level with one side, and stays rock at the rim and where it is two wide', () => {
    // The run of row 4 turns south at column 7, and its tile at column 3 lies level with the ground north of it.
    const { decor, levels } = ridge(5, 3, 1);
    levels[at(3, 3)] = 5;
    decor[at(7, 5)] = DECOR_RIDGE;
    levels[at(7, 5)] = 5;
    // Column 0 is the rim, and its tile no rib: the ground north of it is level with it. Falsify: `x === 0` dropped from `thinRidge`.
    decor[at(0, 4)] = DECOR_RIDGE;
    levels[at(0, 4)] = 5;
    levels[at(0, 3)] = 5;
    const found = ridgeHumps(null, decor, levels, W, H)?.humps;
    expect(found?.mask[at(3, 4)]).toBe(1);
    // 5.3 over the level side, 5. Falsify: `higher` read as 0.
    expect(found?.top[at(3, 4)]).toBeCloseTo(10.3, 5);
    expect(found?.mask[at(7, 4)]).toBe(1);
    expect(found?.mask[at(0, 4)]).toBe(0);
    expect(found?.joins).toBeUndefined();
    // Two wide at its east end: the block of four is cut rock, the thin run beside it is not.
    decor[at(6, 5)] = DECOR_RIDGE;
    levels[at(6, 5)] = 5;
    const wide = ridgeHumps(null, decor, levels, W, H)?.humps.mask;
    expect([4, 5, 6, 7].map((x) => wide?.[at(x, 4)])).toEqual([1, 1, 0, 0]);
  });

  it('GH-3389: humps that touch rock at a corner alone are joined there, and to cut rock no higher than it', () => {
    const decor = new Uint8Array(W * H);
    const levels = new Uint8Array(W * H).fill(1);
    const put = (x: number, y: number, level: number): void => {
      decor[at(x, y)] = DECOR_RIDGE;
      levels[at(x, y)] = level;
    };
    // Two humps, north-east and south-west of corner (3, 3); and one hump north-east of the rim's tile at (0, 6).
    put(3, 2, 4);
    put(2, 3, 4);
    put(1, 5, 4);
    put(0, 6, 3);
    // Ground as high as the rim's tile south of it: that tile is cut rock.
    levels[at(0, 7)] = 3;
    const joins = ridgeHumps(null, decor, levels, W, H)?.humps.joins;
    const corners: number[][] = [];
    joins?.corner.forEach((v, c) => {
      if (v !== 0) corners.push([c % (W + 1), Math.floor(c / (W + 1)), v, joins.under[c] as number]);
    });
    expect(corners).toEqual([[3, 3, 2, 0], [1, 6, 2, 3]]);
    // Rock in a third tile closes the corner by itself: nothing to join.
    put(2, 2, 4);
    expect(ridgeHumps(null, decor, levels, W, H)?.humps.joins?.corner[3 * (W + 1) + 3] ?? 0).toBe(0);
  });

  it('lowerHumps puts the lower ground\'s level under each hump and writes neither input', () => {
    const { decor, levels } = ridge(5, 3, 1);
    const before = Uint8Array.from(levels);
    const found = ridgeHumps(null, decor, levels, W, H);
    const lowered = lowerHumps(levels, found as NonNullable<typeof found>);
    expect(lowered[at(4, 4)]).toBe(1);
    expect(lowered[at(4, 3)]).toBe(3);
    expect(lowered[at(0, 4)]).toBe(1);
    expect(Array.from(levels)).toEqual(Array.from(before));
  });

  it('drawnRidges asks only a map that cuts its cliffs, and answers the same arrays with the same object', () => {
    const { decor, levels } = ridge(5, 3, 1);
    expect(drawnRidges(false, decor, levels, null, W, H)).toBeNull();
    expect(drawnRidges(true, null, levels, null, W, H)).toBeNull();
    expect(drawnRidges(true, decor, null, null, W, H)).toBeNull();
    const a = drawnRidges(true, decor, levels, null, W, H);
    expect(a?.count).toBe(7);
    expect(a?.levels[at(4, 4)]).toBe(1);
    expect(drawnRidges(true, decor, levels, null, W, H)).toBe(a);
    // Another crown is another answer.
    const crown = new Uint8Array(W * H);
    crown[at(4, 4)] = 1;
    expect(drawnRidges(true, decor, levels, crown, W, H)?.count).toBe(6);
  });

  it('GH-3389: a map that stands its rock draws every rock tile a level up, but a crown and a hump, and no other tile', () => {
    const { decor, levels } = ridge(5, 3, 1);
    // A block of rock two tiles deep, level with its ground: no rib, so it stands. And one rock tile at the top of the scale.
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) decor[at(x, y)] = DECOR_RIDGE;
    levels[at(0, 0)] = 9;
    const crown = new Uint8Array(W * H);
    crown[at(1, 1)] = 1;
    const before = Uint8Array.from(levels);
    const plain = drawnRidges(true, decor, levels, crown, W, H);
    const stands = drawnRidges(true, decor, levels, crown, W, H, undefined, true);
    expect(stands).not.toBe(plain);
    const raised: number[] = [];
    stands?.levels.forEach((l, t) => {
      if (l !== plain?.levels[t]) raised.push(t, l - (plain?.levels[t] as number));
    });
    expect(raised).toEqual([at(1, 0), 1, at(0, 1), 1]);
    expect(stands?.levels[at(0, 0)]).toBe(9);
    // The ribs are the map's own, found before its rock is raised.
    expect(stands?.humps?.mask).toEqual(plain?.humps?.mask);
    expect(Array.from(levels)).toEqual(Array.from(before));
    expect(drawnRidges(true, decor, levels, crown, W, H, undefined, true)).toBe(stands);
    expect(drawnRidges(false, decor, levels, crown, W, H, undefined, true)).toBeNull();
  });
});
