/** GH-3394: the wadi's gravel and the salt flat's crust lie on the map's low ground. Each spec names its one-line falsification. */
import { describe, expect, it } from 'vitest';
import { lowBankAt, lowGroundAt, lowGroundPlan, lowInside, lowPlanOf, lowTiles, openShares } from './low-ground';

const N = 48;
/** A flat plain at level 3 with a bed at level 1 in it, 24 tiles wide, running east to west (rows 12 to 35), and a bench of level 2. */
const elevation = new Uint8Array(N * N).fill(3);
for (let y = 9; y < 39; y++) elevation.fill(2, y * N, (y + 1) * N);
for (let y = 12; y < 36; y++) elevation.fill(1, y * N, (y + 1) * N);
elevation[0] = 0; // the lowest tile, so the plain is three levels up: high ground
const BED = { width: N, height: N, elevation };
const plan = lowGroundPlan(BED);
const samples = (y0: number, y1: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let z = y0; z < y1; z += 0.5) for (let x = 0.25; x < N; x += 0.5) out.push([x, z]);
  return out;
};

describe('GH-3394: low ground', () => {
  it('is every tile within a level of the lowest, and none on a level map or one with no grid', () => {
    // Falsify: `LOW_LEVELS` -> 2: the plain itself is low.
    const low = lowTiles(BED);
    expect(Array.from(low.subarray(11 * N, 12 * N))).toEqual(new Array(N).fill(0));
    expect(Array.from(low.subarray(12 * N, 13 * N))).toEqual(new Array(N).fill(1));
    expect(low.reduce((a, b) => a + b, 0)).toBe(24 * N + 1);
    expect(lowTiles({ width: 4, height: 4, elevation: new Uint8Array(16).fill(2) }).some((v) => v !== 0)).toBe(false);
    expect(lowTiles({ width: 4, height: 4, elevation: null }).some((v) => v !== 0)).toBe(false);
    expect(lowInside(lowGroundPlan({ width: 4, height: 4, elevation: null }), 4, 4, 2, 2)).toBe(-8);
  });

  it('finds which way the bed runs', () => {
    // Falsify: swap `xx` and `yy` in the turn: the axis reads north to south.
    expect(Math.abs(plan.along[0])).toBeCloseTo(1, 3);
    expect(Math.abs(plan.along[1])).toBeLessThan(0.01);
  });

  it('gravel: the bed is silt with bars in it, and nothing is painted on the plain', () => {
    // Falsify: return `[1, 1]` where `bed <= 0`: the middling plain is painted. (The high one is kept bare by `HIGH_LEVELS`.)
    const mid = lowGroundPlan({ width: N, height: N, elevation: elevation.map((e) => Math.min(e, 2)) });
    for (const [x, z] of samples(3.25, 8)) expect(lowGroundAt('gravel', mid, N, N, x, z)).toEqual([0, 0]);
    for (const [x, z] of samples(2.25, 8)) expect(lowGroundAt('gravel', plan, N, N, x, z)).toEqual([0, 0]);
    const inBed = samples(15.25, 33).map(([x, z]) => lowGroundAt('gravel', plan, N, N, x, z));
    const bars = inBed.filter(([r]) => r > 0.5).length / inBed.length;
    expect(bars).toBeGreaterThan(0.1);
    expect(bars).toBeLessThan(0.8);
    // Silt and bar share the bed and are never laid over each other.
    for (const [r, g] of inBed) {
      expect(r + g).toBeLessThanOrEqual(1 + 1e-9);
      expect(r + g).toBeGreaterThan(0.95);
    }
  });

  it('gravel bars run with the bed: they last longer along it than across it', () => {
    // Falsify: swap `BAR_ACROSS` and `BAR_ALONG`: the two counts change places.
    const bar = (x: number, z: number): boolean => lowGroundAt('gravel', plan, N, N, x, z)[0] > 0.5;
    let along = 0;
    let across = 0;
    for (let z = 16; z < 32; z += 0.25) for (let x = 1; x < 46; x += 0.25) {
      if (bar(x, z) !== bar(x + 0.25, z)) along++;
      if (bar(x, z) !== bar(x, z + 0.25)) across++;
    }
    expect(across).toBeGreaterThan(2 * along);
  });

  it('salt: a crust in the middle, a damp rim round it, and the two add up to no more than one', () => {
    // Falsify: `* (1 - crust)` -> `* 1` in the salt branch: the rim lies under the crust too.
    const mid = lowGroundAt('salt', plan, N, N, 24, 24);
    expect(mid[0]).toBe(1);
    expect(mid[1]).toBe(0);
    const all = samples(0.25, 48).map(([x, z]) => lowGroundAt('salt', plan, N, N, x, z));
    for (const [r, g] of all) expect(r + g).toBeLessThanOrEqual(1 + 1e-9);
    // Walking out of the bed, the ground is damp before it is dry.
    for (let x = 2; x < 46; x += 2) {
      const walk: number[] = [];
      for (let z = 24; z > 9.5; z -= 0.1) walk.push(lowGroundAt('salt', plan, N, N, x, z)[1]);
      expect(Math.max(...walk), `x ${x}`).toBeGreaterThan(0.4);
    }
  });

  it('the bank is a thin line at the foot of the low ground, on both sides', () => {
    // Falsify: `d <= 0.9` -> `d <= 9`: every tile of the bed is bank.
    const rows = new Set<number>();
    let n = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (lowBankAt(plan, N, N, x, y)) {
      rows.add(y);
      n++;
    }
    expect(n).toBeGreaterThan(20);
    expect(n).toBeLessThan(3 * N);
    expect([...rows].some((y) => y < 15)).toBe(true);
    expect([...rows].some((y) => y > 32)).toBe(true);
  });

  it('neither layer climbs high ground, and no shrub of the bank stands on it', () => {
    // Falsify: `HIGH_LEVELS` -> 9: the bluff's top is painted.
    const e = elevation.slice();
    for (let x = 0; x < N; x++) for (const y of [12, 13, 14]) e[y * N + x] = x % 8 < 4 ? 4 : 1; // bluffs that stand straight up out of the bed
    const bluff = lowGroundPlan({ width: N, height: N, elevation: e });
    for (const kind of ['gravel', 'salt'] as const) for (let x = 1; x < N; x += 8) for (const y of [12, 13, 14]) {
      expect(lowGroundAt(kind, bluff, N, N, x + 0.5, y + 0.5), `${kind} ${x},${y}`).toEqual([0, 0]);
      expect(lowBankAt(bluff, N, N, x, y)).toBe(false);
    }
  });

  it('cover, a building and a cliff keep their own ground', () => {
    // Falsify: drop `input.cover[t] === 0`: the second value reads 1.
    expect(Array.from(openShares({ blocked: new Uint8Array([0, 0, 1, 0]), cover: new Uint8Array([0, 2, 0, 0]) }))).toEqual([1, 0, 0, 1]);
  });

  it('one plan a grid: the plants, the flecks and the field read the same bank', () => {
    expect(lowPlanOf(BED)).toBe(lowPlanOf(BED));
  });
});
