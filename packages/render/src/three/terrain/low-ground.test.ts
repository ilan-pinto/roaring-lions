/** GH-3394: the wadi's gravel and the salt flat's crust lie on the map's low ground. Each spec names its one-line falsification. */
import { describe, expect, it } from 'vitest';
import { barShareAt, bedNear, channelEdgeAt, lowBankAt, lowGroundAt, lowGroundPlan, lowInside, lowPlanOf, lowTiles, openShares } from './low-ground';
import { BAR_STONE_R_MIN, BAR_STONE_R_SPAN, barStones, crustCracks, type LowMark } from './low-marks';
import type { TerrainInput } from './types';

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

  it('gravel: the bed is silt, full in the channels and a quarter of it on the bars, and nothing is painted on the plain', () => {
    // Falsify: return `[1, 1]` where neither the bed nor its line is: the middling plain is painted. (`HIGH_LEVELS` keeps the high
    // one bare.) `BAR_SILT` -> 1: no bar.
    const mid = lowGroundPlan({ width: N, height: N, elevation: elevation.map((e) => Math.min(e, 2)) });
    for (const [x, z] of samples(3.25, 8)) expect(lowGroundAt('gravel', mid, N, N, x, z)).toEqual([0, 0]);
    for (const [x, z] of samples(2.25, 8)) expect(lowGroundAt('gravel', plan, N, N, x, z)).toEqual([0, 0]);
    const inBed = samples(15.25, 33).map(([x, z]) => lowGroundAt('gravel', plan, N, N, x, z));
    const bars = inBed.filter(([, g]) => g < 0.3).length / inBed.length;
    const channels = inBed.filter(([, g]) => g > 0.95).length / inBed.length;
    expect(bars).toBeGreaterThan(0.25);
    expect(channels).toBeGreaterThan(0.08);
    // No darker soil out in the bed.
    for (const [r, g] of inBed) {
      expect(r).toBe(0);
      expect(g).toBeGreaterThan(0.24);
    }
  });

  it('gravel: a thin line of soil lies along both banks, and it is broken', () => {
    // Falsify: `* gap` dropped: 19 columns in 20 have the line, not 15 to 16. `BANK_OUT` -> 3: the line is a band.
    for (const [from, to] of [[8, 16], [32, 40]] as const) {
      let has = 0;
      let widest = 0;
      const columns = 188;
      for (let k = 0; k < columns; k++) {
        let wide = 0;
        for (let z = from; z < to; z += 0.05) if (lowGroundAt('gravel', plan, N, N, 0.5 + k * 0.25, z)[0] > 0.5) wide += 0.05;
        if (wide > 0.1) has++;
        widest += wide;
      }
      expect(has / columns, `${from}`).toBeGreaterThan(0.5);
      expect(has / columns, `${from}`).toBeLessThan(0.9);
      expect(widest / has, `${from}`).toBeLessThan(0.9);
    }
  });

  it('bars are lenses along the flow: they last longer along the bed than across it', () => {
    // Falsify: swap `s` and `off` in `barIn`: the two counts change places.
    const bar = (x: number, z: number): boolean => barShareAt(plan, N, N, x, z) > 0.5;
    let along = 0;
    let across = 0;
    for (let z = 16; z < 32; z += 0.25) for (let x = 1; x < 46; x += 0.25) {
      if (bar(x, z) !== bar(x + 0.25, z)) along++;
      if (bar(x, z) !== bar(x, z + 0.25)) across++;
    }
    expect(across).toBeGreaterThan(1.5 * along);
  });

  it('a channel\'s edge is inside the bed and is not all of it', () => {
    // Falsify: `share > 0.3 &&` -> `share >= 0 ||`: every tile is an edge, the plain included.
    let n = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (channelEdgeAt(plan, N, N, x, y)) {
      n++;
      expect(y >= 11 && y <= 36, `${x},${y}`).toBe(true);
    }
    expect(n).toBeGreaterThan(20);
    expect(n).toBeLessThan(400);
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

  it('one plan a grid and a ground: a wadi\'s bed is the lowest level alone, a salt floor has its bench', () => {
    // Falsify: `BED_LEVELS` -> 1: the wadi's bed takes the bench. One `WeakMap` for both: the second ground reads the first's plan.
    const e = new Uint8Array(N * N).fill(1);
    for (let y = 20; y < 28; y++) e.fill(0, y * N, (y + 1) * N);
    e[0] = 3;
    const wadi = { width: N, height: N, elevation: e, lowGround: 'gravel' as const };
    const salt = { ...wadi, lowGround: 'salt' as const };
    expect(lowPlanOf(wadi)).toBe(lowPlanOf(wadi));
    expect(lowPlanOf(salt).inside[10 * N + 24] as number).toBeGreaterThan(0);
    expect(lowPlanOf(wadi).inside[10 * N + 24] as number).toBeLessThan(0);
    expect(lowPlanOf(wadi).inside[24 * N + 24] as number).toBeGreaterThan(0);
  });
});

describe('GH-3394: the flat marks', () => {
  // The bed at the lowest level, so the wadi's own plan finds it.
  const e = new Uint8Array(N * N).fill(2);
  for (let y = 16; y < 32; y++) e.fill(0, y * N, (y + 1) * N);
  const input = (lowGround: 'gravel' | 'salt'): TerrainInput => ({ width: N, height: N, elevation: e, lowGround }) as unknown as TerrainInput;
  const each = (f: (x: number, y: number) => readonly LowMark[]): { x: number; z: number; m: LowMark }[] => {
    const out: { x: number; z: number; m: LowMark }[] = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (const m of f(x, y)) out.push({ x: x + 0.5 + m.dx, z: y + 0.5 + m.dz, m });
    return out;
  };
  /** Twice the signed area of a mark, positive in the winding of the ground's other marks (top, right, bottom, left on screen). */
  const area = (m: LowMark): number => m.corners.reduce((sum, [x, z], k) => { const [u, v] = m.corners[(k + 1) % 4] as readonly [number, number]; return sum + x * v - z * u; }, 0);

  it('stones lie on bars and nowhere else, many to a tile, and none is large', () => {
    // Falsify: drop the `barShareAt` line: stones cover the plain. `BAR_STONES` -> 4: too few. `turn +` -> `turn -`: they face down.
    const wadi = input('gravel');
    const plan2 = lowPlanOf(wadi);
    const stones = each((x, y) => barStones(wadi, x, y));
    expect(stones.length).toBeGreaterThan(4000);
    for (const { x, z, m } of stones) {
      expect(barShareAt(plan2, N, N, x, z)).toBeGreaterThan(0.25);
      expect(area(m)).toBeGreaterThan(0);
      for (const [u, v] of m.corners) expect(Math.hypot(u, v)).toBeLessThanOrEqual(BAR_STONE_R_MIN + BAR_STONE_R_SPAN + 1e-9);
    }
    // 3 m to a tile: no stone is wider than half a metre.
    expect(2 * (BAR_STONE_R_MIN + BAR_STONE_R_SPAN) * 3).toBeLessThan(0.5);
  });

  it('a tile is passed over only where no part of it is bar', () => {
    // Falsify: `most + 2 * LOW_WANDER + 0.7 > 0.1` -> `most > 2`: tiles at the bank are passed over.
    const p = lowPlanOf(input('gravel'));
    let passed = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (bedNear(p, N, N, x, y)) continue;
      passed++;
      for (let v = 0.05; v < 1; v += 0.1) for (let u = 0.05; u < 1; u += 0.1) expect(barShareAt(p, N, N, x + u, y + v), `${x},${y}`).toBe(0);
    }
    expect(passed).toBeGreaterThan(400);
  });

  it('a map\'s cracks are cut once: a rebuild after a building falls reads the same marks', () => {
    // Falsify: drop `CRACKS.set`: the second read is another list (and a fallen building costs a frame on a salt map).
    const first = input('salt');
    let some = 0;
    for (let y = 16; y < 32; y++) for (let x = 0; x < N; x++) {
      const marks = crustCracks(first, x, y);
      if (marks.length === 0) continue;
      some++;
      expect(crustCracks({ ...first }, x, y)).toBe(marks);
    }
    expect(some).toBeGreaterThan(100);
  });

  it('cracks lie on the crust alone, each once, and cut it into plates of 2 to 4 m', () => {
    // Falsify: drop the `CRACK_CRUST` line: cracks run into the damp rim. Start `u` at -2 on every row: each is drawn twice.
    // `PLATE_TILES` -> 0.4: the plates are 1.2 m.
    const salt = input('salt');
    const cracks = each((x, y) => crustCracks(salt, x, y));
    expect(new Set(cracks.map(({ x, z }) => `${x.toFixed(4)},${z.toFixed(4)}`)).size).toBe(cracks.length);
    let crust = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (lowGroundAt('salt', lowPlanOf(salt), N, N, x + 0.5, y + 0.5)[0] > 0.95) crust++;
    expect(crust).toBeGreaterThan(300);
    // A Voronoi pattern has three edges to a plate.
    const plate = 3 * Math.sqrt(crust / (cracks.length / 3));
    expect(plate).toBeGreaterThan(2);
    expect(plate).toBeLessThan(4);
    for (const { x, z, m } of cracks) {
      expect(area(m)).toBeGreaterThan(0);
      for (const [u, v] of m.corners) expect(lowGroundAt('salt', lowPlanOf(salt), N, N, x + u, z + v)[0]).toBeGreaterThan(0.6);
    }
  });
});
