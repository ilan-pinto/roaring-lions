import { describe, expect, it } from 'vitest';
import { bakeSoil, soilCrack, soilHeight, soilMiddle, soilNoise, SOIL_HALF, SOIL_RUN } from './tunnel-soil';

const L = 10;
const along = (): readonly [number, number] => [1, 0];
const PER = 16;
const day = bakeSoil(0, L, along, 1.65, PER);
/** The baked light at arc length `s`, `u` off the route. */
const at = (b: typeof day, s: number, u: number): number =>
  b.light[Math.round(((u + SOIL_HALF) / (2 * SOIL_HALF)) * b.height - 0.5) * b.width + Math.round(((s + SOIL_RUN) / (L + 2 * SOIL_RUN)) * b.width - 0.5)];
const median = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const steps = (n: number): number[] => Array.from({ length: n }, (_, i) => 1 + ((L - 2) * i) / (n - 1));

describe('the soil over a tunnel (GH-3098)', () => {
  it('the noise is its own, the same every time, and pinned: 0 to 1, continuous over a lattice line', () => {
    expect(soilNoise(3.7, 1.2)).toBe(soilNoise(3.7, 1.2));
    for (let i = 0; i < 200; i++) {
      const v = soilNoise(i * 0.37 - 20, i * 0.21 - 9);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(soilNoise(2 - 1e-6, 0.4) - soilNoise(2 + 1e-6, 0.4))).toBeLessThan(1e-4);
    const seen = new Set(Array.from({ length: 50 }, (_, i) => soilNoise(i, 0).toFixed(3)));
    expect(seen.size).toBeGreaterThan(40);
  });

  it('the ground dips along the middle all the way, unevenly, and lies flat at the sides and past the ends', () => {
    const mid = steps(40).map((s) => soilHeight(0, s, soilMiddle(0, s), L));
    for (const h of mid) expect(h).toBeLessThan(-0.08);
    expect(Math.max(...mid) - Math.min(...mid)).toBeGreaterThan(0.1);
    for (const s of steps(20)) for (const u of [-SOIL_HALF, SOIL_HALF]) expect(Math.abs(soilHeight(0, s, u, L))).toBeLessThan(0.06);
    expect(Math.abs(soilHeight(0, -SOIL_RUN, 0, L))).toBe(0);
    expect(Math.abs(soilHeight(0, L + SOIL_RUN, 0, L))).toBe(0);
  });

  it('both sides crack, in broken lines: some of each side is whole', () => {
    for (const side of [-1, 1]) {
      const worst = steps(120).map((s) => Math.max(...Array.from({ length: 60 }, (_, j) => soilCrack(0, s, side * (0.1 + j / 60), L))));
      const cracked = worst.filter((v) => v > 0.5).length / worst.length;
      expect(cracked, `side ${side}`).toBeGreaterThan(0.6);
      expect(cracked, `side ${side}`).toBeLessThan(0.98);
    }
  });

  it('bakes no edge: every texel on the border of the strip is exactly the ground\'s own light, uncracked', () => {
    for (let r = 0; r < 6; r++) {
      const { width: w, height: h, light, crack } = bakeSoil(r, L, along, 2.6, PER);
      for (let j = 0; j < h; j++) for (const i of [0, w - 1]) expect([light[j * w + i], crack[j * w + i]]).toEqual([1, 0]);
      for (let i = 0; i < w; i++) for (const j of [0, h - 1]) expect([light[j * w + i], crack[j * w + i]]).toEqual([1, 0]);
    }
  });

  it('the line reads: along the route the darkest point across it is at least 0.4 under flat ground in the median, the value gate\'s bar with room', () => {
    const dark = steps(60).map((s) => Math.min(...Array.from({ length: 40 }, (_, j) => at(day, s, -0.8 + j / 25))));
    expect(median(dark)).toBeLessThan(0.6);
    // And it is a dip, not a stain: the lip that faces the light is brighter than flat ground.
    const bright = steps(60).map((s) => Math.max(...Array.from({ length: 40 }, (_, j) => at(day, s, -0.8 + j / 25))));
    expect(median(bright)).toBeGreaterThan(1.05);
  });

  it('the shade is on the side toward the light, whichever way the route was dug', () => {
    // The light stands toward -x and +z. `u` runs toward (-tz, tx): each way of digging, and the side of it the light is on.
    for (const [tx, tz, sign] of [[1, 0, 1], [-1, 0, -1], [0, 1, 1], [0, -1, -1]] as const) {
      const b = bakeSoil(0, L, () => [tx, tz], 1.65, PER);
      let sum = 0;
      for (const s of steps(60)) sum += at(b, s, soilMiddle(0, s) + 0.25 * sign) - at(b, s, soilMiddle(0, s) - 0.25 * sign);
      expect(sum, `dug along ${tx},${tz}`).toBeLessThan(-1);
    }
  });

  it('more relief darkens it, two routes differ, and the light stays inside what the texture can hold', () => {
    const dusk = bakeSoil(0, L, along, 2.6, PER);
    const mean = (b: typeof day): number => b.light.reduce((a, v) => a + v, 0) / b.light.length;
    expect(mean(dusk)).toBeLessThan(mean(day));
    expect(Array.from(bakeSoil(1, L, along, 1.65, PER).light)).not.toEqual(Array.from(day.light));
    for (const v of [...day.light, ...dusk.light]) {
      expect(v).toBeGreaterThanOrEqual(0.2);
      expect(v).toBeLessThan(1.46);
    }
  });
});
