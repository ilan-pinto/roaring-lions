import { describe, expect, it } from 'vitest';
import {
  addWear,
  createWear,
  wearWeight,
  WEAR_LEVEL_AT,
  WEAR_MAX_STAMPS,
  WEAR_STAND_TILES_S,
} from './ground-wear';

describe('wearWeight', () => {
  it('weighs a tracked hull over a wheeled one over a man, and a standing hull at 1 while a standing man adds nothing', () => {
    expect(wearWeight('tracked', 1)).toBe(3);
    expect(wearWeight('wheeled', 1)).toBe(2);
    expect(wearWeight('single', 1)).toBe(1);
    expect(wearWeight('foot', 1)).toBe(1);
    expect(wearWeight('tracked', 0)).toBe(1);
    expect(wearWeight('foot', 0)).toBe(0);
    expect(wearWeight('foot', WEAR_STAND_TILES_S - 0.01)).toBe(0);
  });
});

describe('addWear', () => {
  it('earns layer 1, 2, 3 at the thresholds, once each, and nothing after the third', () => {
    const w = createWear(4, 4);
    const earned: number[] = [];
    for (let t = 0; t < 3500; t++) {
      const l = addWear(w, 2, 1, 1);
      if (l > 0) earned.push(t + 1);
    }
    expect(earned).toEqual([...WEAR_LEVEL_AT]);
    expect(w.layers[1 * 4 + 2]).toBe(3);
    expect(w.stamps).toBe(3);
  });
  it('a jump over two thresholds earns one layer a call, never skipping one', () => {
    const w = createWear(2, 2);
    expect(addWear(w, 0, 0, 2000)).toBe(1);
    expect(addWear(w, 0, 0, 1)).toBe(2);
    expect(addWear(w, 0, 0, 1)).toBe(0);
  });
  it('ignores off-map tiles and non-positive amounts', () => {
    const w = createWear(2, 2);
    expect(addWear(w, -1, 0, 9999)).toBe(0);
    expect(addWear(w, 2, 0, 9999)).toBe(0);
    expect(addWear(w, 0, 0, 0)).toBe(0);
    expect(w.stamps).toBe(0);
  });
  it('stops stamping at WEAR_MAX_STAMPS but keeps the weight saturating', () => {
    const w = createWear(64, 64);
    let laid = 0;
    for (let i = 0; i < 64 * 64; i++) laid += addWear(w, i % 64, Math.floor(i / 64), 9000) > 0 ? 1 : 0;
    expect(laid).toBe(WEAR_MAX_STAMPS);
    expect(w.stamps).toBe(WEAR_MAX_STAMPS);
    for (let k = 0; k < 10; k++) addWear(w, 63, 63, 65535);
    expect(w.weight[64 * 64 - 1]).toBe(65535);
  });
});
