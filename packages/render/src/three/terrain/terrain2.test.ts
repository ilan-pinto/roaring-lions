/**
 * SPIKE (`&terrain2`): the height-aware blend and the soil mask (`terrain2.ts`), on numbers, against literal oracles. Each spec names
 * its one-line falsification, run by hand and listed in the commit message.
 */
import { describe, expect, it } from 'vitest';
import { NUMBER_OPS as o } from '../fog-ops';
import { decodeHeight, heightLerpWeights, slotHeight, soilMask } from './terrain2';

describe('heightLerpWeights', () => {
  it('a lone weight (every tile interior) comes back exactly, whatever its height', () => {
    // Falsify: return `b_i / bSum` without the `S` factor: the 0.4 cover-1 scrub reads 1.
    for (const h of [0, 0.37, 1]) {
      expect(heightLerpWeights(o, [0, 0, 0.4, 0, 0, 0], [0.9, 0.1, h, 0.5, 0.5, 0.5])).toEqual([0, 0, 0.4, 0, 0, 0]);
      expect(heightLerpWeights(o, [1, 0, 0, 0, 0, 0], [h, 0, 0, 0, 0, 0])).toEqual([1, 0, 0, 0, 0, 0]);
    }
  });

  it('literal: at an even band (0.5 / 0.5) the higher surface takes the fragment outright when the heights differ by more than the depth', () => {
    // lifts 0.5 + 0.6 x 0.8 = 0.98 and 0.5 + 0.6 x 0.2 = 0.62; floor 0.88: only the first survives.
    // Falsify: `T2_HEIGHT_AMP` 0.6 -> 0.1 (lifts 0.58 / 0.52, both inside the 0.1 depth): the share splits.
    const w = heightLerpWeights(o, [0.5, 0, 0, 0, 0, 0.5], [0.8, 0, 0, 0, 0, 0.2]);
    expect(w[0]).toBeCloseTo(1, 12);
    expect(w[5]).toBe(0);
  });

  it('literal: within the depth the two share, linearly in their lift over the floor', () => {
    // lifts 0.5 + 0.6 x 0.55 = 0.83 and 0.5 + 0.6 x 0.5 = 0.80; floor 0.73; b 0.10 and 0.07; S 1.
    // Falsify: `T2_DEPTH` 0.1 -> 0.2.
    const w = heightLerpWeights(o, [0.5, 0.5, 0, 0, 0, 0], [0.55, 0.5, 0, 0, 0, 0]);
    expect(w[0]).toBeCloseTo(0.1 / 0.17, 9);
    expect(w[1]).toBeCloseTo(0.07 / 0.17, 9);
  });

  it('keeps the weight sum, and a dead slot stays 0 however high it is', () => {
    // Falsify: drop the dead slots' -10 push from `lift`: a dead slot at height 1 sets the max and the live ones lose their share.
    // (The `live` factor on `b` is a second guard behind that push, an equivalent mutant on its own: disclosed, not tested.)
    for (let i = 0; i < 2000; i++) {
      const r = (k: number): number => ((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1 + 1) % 1;
      const w = [r(1) * 0.6, 0, r(2) * 0.3, 0, r(3) * 0.1, r(4) * 0.2];
      const h = [r(5), 1, r(6), 1, r(7), r(8)];
      const out = heightLerpWeights(o, w, h);
      expect(out.reduce((a, b) => a + b, 0)).toBeCloseTo(w.reduce((a, b) => a + b, 0), 9);
      expect(out[1]).toBe(0);
      expect(out[3]).toBe(0);
    }
  });
});

describe('slotHeight (a slot with no height channel)', () => {
  it('literal: a JPG slot reads 0.5, not its alpha of 1, so it does not take every band', () => {
    // Falsify: `T2_NO_HEIGHT` 0.5 -> 1 (the JPG alpha): the soil share below falls to 0.
    expect(slotHeight(o, 0, 1)).toBe(0.5);
    expect(slotHeight(o, 1, 0.6)).toBe(0.6);
    // Even band, open ground a JPG (0.5) against soil at 0.6: lifts 0.80 and 0.86, floor 0.76, b 0.04 and 0.10.
    const w = heightLerpWeights(o, [0.5, 0, 0, 0, 0, 0.5], [slotHeight(o, 0, 1), 0, 0, 0, 0, slotHeight(o, 1, 0.6)]);
    expect(w[5]).toBeCloseTo(0.1 / 0.14, 9);
    expect(w[0]).toBeCloseTo(0.04 / 0.14, 9);
  });
});

describe('soilMask and decodeHeight', () => {
  it('literal: soil is 0 below m 0.15, 1 above 0.45, and 0.5 at 0.3', () => {
    // Falsify: `T2_SOIL_HI` 0.45 -> 0.6.
    expect(soilMask(o, 0.1, 0)).toBe(0);
    expect(soilMask(o, 0.5, 0)).toBe(1);
    expect(soilMask(o, 0.3, 0)).toBeCloseTo(0.5, 12);
    // Round 3: a green map's bias of 0.12 moves the half-way point from m 0.30 to 0.18.
    // Falsify: drop the `bias` add in `soilMask`.
    expect(soilMask(o, 0.18, 0.12)).toBeCloseTo(0.5, 12);
  });
  it('literal: alpha 64 is height 0, 255 is 1', () => {
    expect(decodeHeight(64)).toBe(0);
    expect(decodeHeight(255)).toBe(1);
  });
});
