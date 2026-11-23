/**
 * SPIKE (`&antitile`): the hex-tiling maths (`anti-tile.ts`), on numbers. The oracles are LITERALS, never values recomputed from
 * the code under test. Each spec names its one-line falsification, run by hand and listed in the commit message.
 */
import { describe, expect, it } from 'vitest';
import { NUMBER_INT_OPS, NUMBER_OPS } from '../fog-ops';
import { tileHash } from '../../tile-hash';
import { antiTileLattice, antiTileOffset, antiTileWeights } from './anti-tile';

const o = NUMBER_OPS;
const io = NUMBER_INT_OPS;
const SCALE = 2 * Math.sqrt(3); // ANTI_TILE_LATTICE_SCALE, retyped as the oracle

/** The tap uv whose SKEWED lattice coordinate is (sx, sy): the inverse of the skew, then of the scale. */
function uvAtSkewed(sx: number, sy: number): [number, number] {
  const y = (sy * Math.sqrt(3)) / 2;
  const x = sx + y / Math.sqrt(3);
  return [x / SCALE, y / SCALE];
}

/** A smooth stand-in for "what the patch at this vertex draws": any function of the vertex alone. */
const vertexValue = (ix: number, iy: number): number => tileHash(ix + 50, iy + 70);

/** The lattice-blended value at (u, v) with PLAIN barycentric weights: continuous iff the lattice is. */
function blendAt(u: number, v: number): number {
  return antiTileLattice(o, u, v).reduce((acc, p) => acc + p.w * vertexValue(p.ix, p.iy), 0);
}

describe('antiTileLattice', () => {
  it('a lattice vertex owns its point: at uv (0, 0) the vertex (0, 0) weighs exactly 1', () => {
    // Falsify: swap `w` of the first two vertices in the return: (0,0) then weighs 0.
    const [a, b, c] = antiTileLattice(o, 0, 0);
    expect([a.ix, a.iy, a.w]).toEqual([0, 0, 1]);
    expect(b.w).toBe(0);
    expect(c.w).toBe(0);
  });

  it('literal barycentrics: skewed (0.25, 0.25) is the lower triangle at 0.5 / 0.25 / 0.25; (0.75, 0.75) the upper', () => {
    // Falsify: `fy` for `fx` in the third vertex's weight: the upper triangle's weights swap.
    const lo = antiTileLattice(o, ...uvAtSkewed(0.25, 0.25));
    expect(lo.map((p) => [p.ix, p.iy])).toEqual([[0, 0], [0, 1], [1, 0]]);
    expect(lo[0].w).toBeCloseTo(0.5, 9);
    expect(lo[1].w).toBeCloseTo(0.25, 9);
    expect(lo[2].w).toBeCloseTo(0.25, 9);
    const hi = antiTileLattice(o, ...uvAtSkewed(0.75, 0.6));
    expect(hi.map((p) => [p.ix, p.iy])).toEqual([[1, 1], [1, 0], [0, 1]]);
    expect(hi[0].w).toBeCloseTo(0.35, 9);
    expect(hi[1].w).toBeCloseTo(0.4, 9);
    expect(hi[2].w).toBeCloseTo(0.25, 9);
  });

  it('the weights sum to 1 and are never negative, over 20,000 points of a map-sized uv range', () => {
    // Falsify: `o.lit(2)` -> `o.lit(3)` in `s2`: the upper triangle's sum leaves 1.
    let worstSum = 0;
    let minW = 1;
    for (let i = 0; i < 20000; i++) {
      const u = tileHash(i, 1) * 48 - 2;
      const v = tileHash(i, 2) * 48 - 2;
      const ws = antiTileLattice(o, u, v).map((p) => p.w);
      worstSum = Math.max(worstSum, Math.abs(ws[0] + ws[1] + ws[2] - 1));
      minW = Math.min(minW, ...ws);
    }
    expect(worstSum).toBeLessThan(1e-9);
    expect(minW).toBeGreaterThan(-1e-9);
  });

  it('is CONTINUOUS: a 1e-6 step anywhere moves the blended value by at most a step-sized amount (no patch seam)', () => {
    // Falsify: drop the `s` term from the second vertex's `iy` (`o.add(by, ns)` -> `by`): the upper triangle names the wrong vertex
    // and the blend jumps across every diagonal.
    let worst = 0;
    const h = 1e-6;
    for (let i = 0; i < 20000; i++) {
      const u = tileHash(i, 3) * 20;
      const v = tileHash(i, 4) * 20;
      worst = Math.max(worst, Math.abs(blendAt(u + h, v) - blendAt(u, v)), Math.abs(blendAt(u, v + h) - blendAt(u, v)));
    }
    // The blend's slope is bounded by the lattice scale x the value range (1): 1e-6 x 3.46 x ~2.
    expect(worst).toBeLessThan(1e-4);
  });
});

describe('antiTileOffset', () => {
  it('is tileHash at the biased, salted index: literal indices for vertex (3, 5) of slot 0 and slot 2', () => {
    // Falsify: drop `ANTI_TILE_INDEX_BIAS` from `y`: both literals miss.
    const a = antiTileOffset(o, io, 3, 5, 0);
    expect(a.u).toBe(Math.floor(tileHash(3 + 4096 + 15937, 5 + 4096) * 16777216) / 16777216);
    expect(a.v).toBe(Math.floor(tileHash(3 + 4096, 5 + 4096 + 16139) * 16777216) / 16777216);
    const c = antiTileOffset(o, io, 3, 5, 2);
    expect(c.u).toBe(Math.floor(tileHash(3 + 4096 + 15937 + 2026, 5 + 4096) * 16777216) / 16777216);
  });

  it('stays in [0, 1) and is defined for the negative indices the skew produces', () => {
    for (let ix = -40; ix < 40; ix += 3) {
      for (let iy = -40; iy < 40; iy += 3) {
        const p = antiTileOffset(o, io, ix, iy, 4);
        for (const c of [p.u, p.v]) {
          expect(c).toBeGreaterThanOrEqual(0);
          expect(c).toBeLessThan(1);
        }
      }
    }
  });
});

describe('antiTileWeights', () => {
  it('literal: equal barycentrics, lumas (2, 1, 1) give 1.6 / 3.6, 1 / 3.6, 1 / 3.6', () => {
    // Falsify: `ANTI_TILE_LUMA_BIAS` 0.6 -> 0.5: the first weight reads 1.5 / 3.5.
    const w = antiTileWeights(o, [1 / 3, 1 / 3, 1 / 3], [2, 1, 1]);
    expect(w[0]).toBeCloseTo(1.6 / 3.6, 12);
    expect(w[1]).toBeCloseTo(1 / 3.6, 12);
    expect(w[2]).toBeCloseTo(1 / 3.6, 12);
  });

  it('literal: the sharpening is the 7th power (barycentrics 0.6 / 0.4 / 0, equal lumas)', () => {
    // Falsify: `ANTI_TILE_SHARPNESS` 7 -> 5.
    const w = antiTileWeights(o, [0.6, 0.4, 0], [1, 1, 1]);
    const a = 0.6 ** 7;
    const b = 0.4 ** 7;
    expect(w[0]).toBeCloseTo(a / (a + b), 12);
    expect(w[2]).toBe(0);
  });

  it('always sums to 1 (the ratio mean, and so the palette tone, cannot move), for any lumas and lattice point', () => {
    // Falsify: drop the divide by `sum` on the third weight.
    let worst = 0;
    for (let i = 0; i < 5000; i++) {
      const lat = antiTileLattice(o, tileHash(i, 5) * 30, tileHash(i, 6) * 30);
      const w = antiTileWeights(o, [lat[0].w, lat[1].w, lat[2].w], [0.2 + 1.6 * tileHash(i, 7), 0.2 + 1.6 * tileHash(i, 8), 0.2 + 1.6 * tileHash(i, 9)]);
      worst = Math.max(worst, Math.abs(w[0] + w[1] + w[2] - 1));
    }
    expect(worst).toBeLessThan(1e-12);
  });

  it('keeps a texture\'s mean: a hex-tiled sweep of a mean-1 periodic image reads 1 within 1%', () => {
    // A synthetic ratio image: 1 + 0.3 sin(2 pi u) cos(2 pi v) (mean exactly 1 over a repeat), sampled at each patch's offset.
    const image = (u: number, v: number): number => 1 + 0.3 * Math.sin(2 * Math.PI * u) * Math.cos(2 * Math.PI * v);
    let sum = 0;
    const n = 40000;
    for (let i = 0; i < n; i++) {
      const u = tileHash(i, 11) * 24;
      const v = tileHash(i, 12) * 24;
      const lat = antiTileLattice(o, u, v);
      const t = lat.map((p) => {
        const off = antiTileOffset(o, io, p.ix, p.iy, 0);
        return image(u + off.u, v + off.v);
      });
      const w = antiTileWeights(o, [lat[0].w, lat[1].w, lat[2].w], [t[0] as number, t[1] as number, t[2] as number]);
      sum += w[0] * (t[0] as number) + w[1] * (t[1] as number) + w[2] * (t[2] as number);
    }
    // The luminance bias favours bright texels, so the mean rises a little: +0.03% / +0.10% / +0.20% at +-10 / 20 / 30% contrast
    // (200,000 samples, measured 22 Nov); the bound is 0.5%.
    expect(Math.abs(sum / n - 1)).toBeLessThan(0.005);
  });
});
