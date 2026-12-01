/**
 * GH-1918: the flipbook's streak (`flipbookStreakOps`, the legacy VERT's `world` and the node twin's), on numbers. Literal readings:
 * a view whose right is +x and up +y, so a billow's screen vector is its world x and y.
 */
import { describe, expect, it } from 'vitest';
import { NUMBER_OPS as numOps } from '../fog-ops';
import { FLIPBOOK_VERTEX_BUFFERS, FlipbookFx, flipbookStreakOps, STREAK_MAX } from './flipbook-fx';
import { vfxBillboardOps } from './vfx-noise';

const right = { x: 1, y: 0, z: 0 };
const up = { x: 0, y: 1, z: 0 };
const corner = (cx: number, cy: number, o: { stretch: number; type?: number; age?: number; vel?: { x: number; y: number; z: number }; origin?: { x: number; y: number; z: number }; centre?: { x: number; y: number; z: number } }) =>
  flipbookStreakOps(numOps, {
    type: o.type ?? 2,
    age: o.age ?? 0,
    vel: o.vel ?? { x: 0, y: 0, z: 0 },
    origin: o.origin ?? { x: 0, y: 0, z: 0 },
    stretch: o.stretch,
    centre: o.centre ?? { x: 10, y: 2, z: 5 },
    size: 0.5,
    quad: 1,
    right,
    up,
    c: { x: cx, y: cy },
    lift: 0.32,
  });

describe('the streak (GH-1918)', () => {
  it('stretch 0 is the billboard, exactly, whatever the velocity', () => {
    for (const [cx, cy] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) {
      const got = corner(cx, cy, { stretch: 0, vel: { x: 7, y: 3, z: -2 }, age: 0.4 });
      const want = vfxBillboardOps(numOps, { x: 10, y: 2, z: 5 }, right, up, { x: cx, y: cy }, 0.5, 1, 0.32);
      expect(got).toEqual(want);
    }
  });

  it('a dirt billow flying +x at 5 t/s, streaked 0.1 s, is 2x its size long along x, its head on the billow', () => {
    // length 0.1 * 5 = 0.5 t = 1 size: k = 2. Along x the quad spans (c.x k - (k-1)/2) * size, c.x in +-0.5: the head edge stays
    // where the billow's own front edge was (+0.25), the tail reaches back to -0.75: a quad 1.0 t = k sizes long.
    const head = corner(0.5, 0, { stretch: 0.1, vel: { x: 5, y: 0, z: 0 } });
    const tail = corner(-0.5, 0, { stretch: 0.1, vel: { x: 5, y: 0, z: 0 } });
    expect(head.x).toBeCloseTo(10.25, 12);
    expect(tail.x).toBeCloseTo(9.25, 12);
    // Across the streak (screen y) it keeps its width: +-0.5 size, lifted 0.32 size.
    expect(corner(0, 0.5, { stretch: 0.1, vel: { x: 5, y: 0, z: 0 } }).y).toBeCloseTo(2 + 0.25 + 0.16, 12);
  });

  it('dirt falls: at 1 s a billow thrown 9.8 t/s up is at its apex and draws round', () => {
    const a = corner(0.5, 0.5, { stretch: 0.2, vel: { x: 0, y: 9.8, z: 0 }, age: 1 });
    const b = vfxBillboardOps(numOps, { x: 10, y: 2, z: 5 }, right, up, { x: 0.5, y: 0.5 }, 0.5, 1, 0.32);
    expect(a.x).toBeCloseTo(b.x, 9);
    expect(a.y).toBeCloseTo(b.y, 9);
  });

  it('a trail (stretch < 0) reaches that share of the way back to its launch point, and is capped at STREAK_MAX sizes', () => {
    // Launched at (8, 2): 2 t away along x; a -0.5 trail is 1 t long = 2 sizes, k = 3: the tail corner at 10 + (0.5 - 3) * 0.5.
    const tail = corner(-0.5, 0, { stretch: -0.5, origin: { x: 8, y: 2, z: 5 } });
    expect(tail.x).toBeCloseTo(8.75, 12);
    // From 100 t away a full trail would be 200 sizes; it stops at k = 1 + STREAK_MAX = 7: 10 + (0.5 - 7) * 0.5.
    expect(STREAK_MAX).toBe(6);
    const far = corner(-0.5, 0, { stretch: -1, origin: { x: -90, y: 2, z: 5 } });
    expect(far.x).toBeCloseTo(6.75, 12);
  });
});

describe('the flipbook fits a WebGPU pipeline (GH-1918)', () => {
  it('its geometry carries at most FLIPBOOK_VERTEX_BUFFERS (8) vertex attributes, the streak packed beside the alpha', () => {
    // A 9th attribute (aStretch on its own) made every node-path flipbook pipeline fail: "Vertex buffer count (9) exceeds the
    // maximum number of vertex buffers (8)" (the webgpu backend arm on CI).
    const fx = new FlipbookFx(4);
    const names = Object.keys(fx.mesh.geometry.attributes);
    expect(names.length, names.join(',')).toBeLessThanOrEqual(8);
    expect(FLIPBOOK_VERTEX_BUFFERS).toBe(8);
    expect(names).toContain('aAlphaStretch');
    fx.dispose();
  });
});
