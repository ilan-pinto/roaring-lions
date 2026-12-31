/**
 * GH-3395: a basalt desert's black stones. The grid is literal: 24 x 8, the west half one level down (the mudflat's side),
 * one boulder tile out on the east plain.
 */
import { describe, expect, it } from 'vitest';
import { lowGroundAt, lowPlanOf } from './low-ground';
import { basaltStones } from './low-marks';
import type { TerrainInput } from './types';

const W = 24;
const H = 8;

function grid(): TerrainInput {
  const elevation = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 12; x < W; x++) elevation[y * W + x] = 3;
  const boulder = new Uint8Array(W * H);
  boulder[4 * W + 20] = 1;
  return { width: W, height: H, decor: new Uint8Array(W * H), elevation, blocked: new Uint8Array(W * H), cover: new Uint8Array(W * H), boulder, landFields: true, lowGround: 'basalt' };
}

describe('GH-3395: black stones on a basalt desert', () => {
  it('lies no stone on the pale flat, and some on the plain', () => {
    // Falsify: `BASALT_FLAT_CLEAR` -> 1.
    const input = grid();
    const plan = lowPlanOf(input);
    let flatTiles = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        for (const m of basaltStones(input, x, y)) expect(lowGroundAt('basalt', plan, W, H, x + 0.5 + m.dx, y + 0.5 + m.dz)[0]).toBeLessThanOrEqual(0.15);
        if (lowGroundAt('basalt', plan, W, H, x + 0.5, y + 0.5)[0] > 0.9) {
          flatTiles++;
          expect(basaltStones(input, x, y).length, `flat ${x},${y}`).toBeLessThanOrEqual(2);
        }
      }
    }
    expect(flatTiles).toBeGreaterThan(8);
    expect(basaltStones(input, 18, 4).length).toBeGreaterThan(8);
  });

  it('lies them thicker on a boulder field than on the plain beside it', () => {
    // Falsify: `BASALT_FIELD_STONES` -> 14.
    const input = grid();
    expect(basaltStones(input, 20, 4).length).toBeGreaterThan(basaltStones(input, 18, 4).length * 1.8);
  });

  it('keeps every stone a flat quad under 0.2 tile across a half', () => {
    // Falsify: `BASALT_STONE_R_SPAN` -> 0.4.
    const input = grid();
    let n = 0;
    for (let x = 12; x < W; x++) {
      for (const m of basaltStones(input, x, 2)) {
        n++;
        expect(m.corners).toHaveLength(4);
        for (const [u, v] of m.corners) expect(Math.hypot(u, v)).toBeLessThan(0.1);
      }
    }
    expect(n).toBeGreaterThan(50);
  });
});
