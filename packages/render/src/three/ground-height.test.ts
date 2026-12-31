/**
 * `groundLevelAt` / `groundWorldY` -- the query units, FX, wrecks, shadows
 * and the camera stand on.
 *
 * Read the two `describe` blocks below in order. The first pins the RAW-GRID
 * branch, which is the pre-2026-09-03 terraced answer and is still exactly
 * right for what it describes (a terrace, flat ground, and every fixture in
 * this backend that hands these functions a bare `Uint8Array`). The second
 * pins the SURFACE branch, which is what production always passes and what
 * the ground mesh actually draws.
 */
import { describe, it, expect } from 'vitest';
import { decalGroundY, groundLevelAt, groundWorldY, ringGroundY, tileGroundWorldY } from './ground-height';
import { WORLD_PER_LEVEL } from './terrain/shared';
import { terrainSurfaceFrom } from './terrain/surface';

const W = 4, H = 4;
const flat = null;
const stepped = new Uint8Array([
  0, 0, 3, 3,
  0, 0, 3, 3,
  0, 0, 3, 3,
  0, 0, 3, 3,
]);

describe('groundLevelAt: the raw-grid branch (terraced, unchanged)', () => {
  it('is zero everywhere with no elevation layer', () => {
    expect(groundLevelAt(flat, W, H, 1.5, 2.5)).toBe(0);
  });

  it('samples the containing tile, not the nearest corner', () => {
    // Terraces, not ramps -- matching Pixi's groundOffset and B2's mesh.
    // Anywhere inside tile (1, y) is level 0; anywhere inside (2, y) is 3.
    expect(groundLevelAt(stepped, W, H, 1.01, 0.5)).toBe(0);
    expect(groundLevelAt(stepped, W, H, 1.99, 0.5)).toBe(0);
    expect(groundLevelAt(stepped, W, H, 2.01, 0.5)).toBe(3);
  });

  it('does not interpolate across the terrace edge', () => {
    // The failure this exists to prevent: a unit sliding smoothly up a cliff
    // face instead of stepping onto it, its feet hanging in mid-air the whole
    // way. Sampling two points either side of x = 2 must give exactly 0 and 3.
    const lo = groundLevelAt(stepped, W, H, 1.999, 1.5);
    const hi = groundLevelAt(stepped, W, H, 2.001, 1.5);
    expect(hi - lo).toBe(3);
  });

  it('clamps off-map rather than reading out of bounds', () => {
    expect(groundLevelAt(stepped, W, H, -1, -1)).toBe(0);
    expect(groundLevelAt(stepped, W, H, 99, 99)).toBe(0);
  });
});

describe('groundWorldY', () => {
  it('converts levels to the same world height the mesh uses', () => {
    // Derived, not chosen: if these ever disagree, units float or sink.
    expect(groundWorldY(stepped, W, H, 2.5, 2.5)).toBeCloseTo(3 * WORLD_PER_LEVEL, 10);
  });
});

describe('the surface branch -- what production actually passes', () => {
  const open = terrainSurfaceFrom(stepped, new Uint8Array(W * H), W, H);
  const walled = terrainSurfaceFrom(
    stepped,
    // Every tile of the raised half blocked: a `^` ridge, or a building.
    Uint8Array.from([0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1]),
    W,
    H
  );

  it('stands a unit on the DRAWN ground, not on the tile it happens to be inside', () => {
    // The whole point. `ground.ts` no longer draws a terrace between two open
    // tiles, so sampling the containing tile's integer would float a unit
    // above every valley and sink it into every hill -- by up to half a level
    // at a tile boundary, which is `WORLD_PER_LEVEL / 2` of visible gap under
    // its feet. Between two open tiles three levels apart the answer must be
    // strictly between them, and must MOVE as the unit walks.
    const at = (x: number): number => groundLevelAt(open, W, H, x, 1.5);
    expect(at(1.5)).toBe(0);
    expect(at(2.5)).toBe(3);
    for (const x of [1.75, 2.0, 2.25]) {
      expect(at(x), `x=${x}`).toBeGreaterThan(0);
      expect(at(x), `x=${x}`).toBeLessThan(3);
    }
    expect(at(1.75)).toBeLessThan(at(2.0));
    expect(at(2.0)).toBeLessThan(at(2.25));
  });

  it('still steps, not ramps, onto a BLOCKED tile -- a cliff face has no geometry to walk up', () => {
    // The half of the old behaviour that survives, and the reason
    // `terrainSurfaceFrom` needs `blocked` at all. The sentence the previous
    // version of this file used to apply to every elevation change now
    // applies to exactly the ones the sim calls walls.
    const lo = groundLevelAt(walled, W, H, 1.999, 1.5);
    const hi = groundLevelAt(walled, W, H, 2.001, 1.5);
    expect(lo).toBe(0);
    expect(hi).toBe(3);
  });

  it('agrees with the raw grid EXACTLY at every tile centre, so nothing moved where the sim looks', () => {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        expect(groundLevelAt(open, W, H, x + 0.5, y + 0.5), `tile (${x},${y})`).toBe(
          groundLevelAt(stepped, W, H, x + 0.5, y + 0.5)
        );
      }
    }
  });

  it('tileGroundWorldY samples the tile CENTRE, not the corner an integer names', () => {
    // The distinction the smoothing created, and the defect it caused before
    // it existed. A fog quad, a smoke puff and a trail mark all cover a whole
    // tile and all used to pass integer tile indices to `groundWorldY`, which
    // floored into the tile and returned its flat height. Against an
    // interpolated surface the same integers name the tile's top-left CORNER.
    //
    // On this fixture, tile (2, 1)'s centre is level 3 (its own authored
    // value) while its corner sits mid-ramp between 0 and 3 -- so the two
    // answers differ by more than a level and a fog quad set from the corner
    // separates visibly from the ground under it.
    const corner = groundWorldY(open, W, H, 2, 1);
    const centre = tileGroundWorldY(open, W, H, 2, 1);
    expect(centre).not.toBeCloseTo(corner, 3);
    // And the centre is EXACTLY what the terraced code returned, which is why
    // fog/smoke/trails are unmoved by the smoothing rather than merely close.
    expect(centre).toBe(groundWorldY(stepped, W, H, 2, 1));
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        expect(tileGroundWorldY(open, W, H, x, y), `tile (${x},${y})`).toBe(
          groundWorldY(stepped, W, H, x, y)
        );
      }
    }
  });

  it('is zero off the map and on a map with no relief, exactly as the raw grid is', () => {
    const nothing = terrainSurfaceFrom(null, new Uint8Array(W * H), W, H);
    expect(groundLevelAt(nothing, W, H, 1.5, 2.5)).toBe(0);
    expect(groundWorldY(nothing, W, H, 1.5, 2.5)).toBe(0);
    expect(groundLevelAt(open, W, H, -1, -1)).toBe(0);
    expect(groundLevelAt(open, W, H, 99, 99)).toBe(0);
  });
});

describe('decalGroundY beside a hump (GH-3187): a mark on the ground follows the ground as it is drawn, up a ridge\'s flank too', () => {
  const N = 7;
  /** Flat ground at level 2, with a west-east run of humps along row 3 whose summit is level 7. */
  function world(): ReturnType<typeof terrainSurfaceFrom> {
    const levels = new Uint8Array(N * N).fill(2);
    const mask = new Uint8Array(N * N);
    const top = new Float32Array(N * N);
    for (let x = 1; x <= 5; x++) {
      mask[3 * N + x] = 1;
      top[3 * N + x] = 7;
    }
    return terrainSurfaceFrom(levels, new Uint8Array(N * N), N, N, { mask, top, rock: new Uint8Array(N * N) });
  }

  it('a mark that reaches onto the flank rises with it: the ground really rises there, and a flat scorch would be buried', () => {
    const s = world();
    // A scorch on row 4, 0.8 of a tile across: its far side lies on the flank.
    // Falsify: read the mark's height off the field without the rise (`fieldWorldY`) in `decalGroundY`.
    for (let x = 2.2; x <= 4.8; x += 0.2) {
      for (const z of [4.3, 4.15, 4.0, 3.9, 3.7, 3.5]) expect(decalGroundY(s, N, N, x, z)).toBe(groundWorldY(s, N, N, x, z));
      expect(decalGroundY(s, N, N, x, 4.0)).toBeGreaterThan(2.3 * WORLD_PER_LEVEL);
      expect(decalGroundY(s, N, N, x, 4.15)).toBeGreaterThan(2 * WORLD_PER_LEVEL);
      // Half a tile out it lies on level ground.
      expect(decalGroundY(s, N, N, x, 4.5)).toBeCloseTo(2 * WORLD_PER_LEVEL, 9);
    }
  });

  it('and beyond a flank it is the drawn ground to the bit', () => {
    const s = world();
    for (const [x, z] of [[0.4, 0.6], [3.5, 4.5], [3.5, 2.5], [6.5, 3.5], [2.75, 5.25]] as const) expect(decalGroundY(s, N, N, x, z)).toBe(groundWorldY(s, N, N, x, z));
  });
});

describe('ringGroundY beside a hump (GH-3187): a unit\'s ring stays within a tenth of a tile of the ground under the unit, and goes under the ridge', () => {
  const N = 9;
  /** A tenth of a tile in world units, restated: 0.3 m at 3 m a tile. */
  const LIMIT = 0.1;
  /** Ground at level 2, or (`slope`) rising a level a tile going east, with a west-east run of humps along row 3 whose
   *  summit stands 5 levels over the highest ground. */
  function world(slope = false): ReturnType<typeof terrainSurfaceFrom> {
    const levels = new Uint8Array(N * N);
    for (let t = 0; t < N * N; t++) levels[t] = slope ? t % N : 2;
    const mask = new Uint8Array(N * N);
    const top = new Float32Array(N * N);
    for (let x = 1; x <= N - 2; x++) {
      mask[3 * N + x] = 1;
      top[3 * N + x] = 13;
    }
    return terrainSurfaceFrom(levels, new Uint8Array(N * N), N, N, { mask, top, rock: new Uint8Array(N * N) });
  }
  const ZS = [4.5, 4.3, 4.15, 4.05, 4.0, 3.9, 3.8, 3.7, 3.6, 3.5, 3.4, 3.2, 3.0, 2.8];

  it('a vehicle parked against the ridge: no point of its ring stands more than 0.3 m over the ground under it, where a mark climbs a metre and more', () => {
    const s = world();
    const centre = decalGroundY(s, N, N, 4.5, 4.5);
    expect(centre).toBeCloseTo(2 * WORLD_PER_LEVEL, 9);
    let held = 0;
    let highestMark = 0;
    // Falsify: return `drawn` whatever the rise (today's ring, which followed the ground up the flank).
    for (let x = 2.2; x <= 6.8; x += 0.2) {
      for (const z of ZS) {
        const ring = ringGroundY(s, N, N, x, z, centre);
        const mark = decalGroundY(s, N, N, x, z);
        expect(ring).toBeLessThanOrEqual(centre + LIMIT + 1e-9);
        // Never lifted over the ground it lies on, and the ground itself wherever that is within the limit.
        expect(ring).toBeLessThanOrEqual(mark);
        if (mark <= centre + LIMIT) expect(ring).toBe(mark);
        else {
          held++;
          expect(ring).toBeCloseTo(centre + LIMIT, 9);
        }
        highestMark = Math.max(highestMark, mark - centre);
      }
    }
    expect(held).toBeGreaterThan(150);
    expect(highestMark).toBeGreaterThan(1);
  });

  it('only a ridge\'s rise is held: on a plain hillside the ring follows the slope, as on every map', () => {
    const s = world(true);
    // A unit at (2.5, 6.5), three tiles clear of the ridge, on ground that climbs a level a tile going east.
    const centre = decalGroundY(s, N, N, 2.5, 6.5);
    let over = 0;
    // Falsify: return `top` for everything over the limit (drop the `drawn - rise` arm), so a hillside is held too.
    for (let x = 1.5; x <= 4.5; x += 0.25) {
      for (const z of [5.6, 6.0, 6.5, 7.0, 7.4]) {
        const mark = decalGroundY(s, N, N, x, z);
        expect(ringGroundY(s, N, N, x, z, centre)).toBe(mark);
        if (mark > centre + LIMIT) over++;
      }
    }
    expect(over).toBeGreaterThan(15);
  });

  it('where the hillside under a ridge is itself over the limit the ring lies on that hillside: under the ridge, with no step at the flank\'s foot', () => {
    const s = world(true);
    // The same slope, the unit low on it at (2.5, 4.7): the ridge's foot two tiles east is half a metre over the unit.
    const centre = decalGroundY(s, N, N, 2.5, 4.7);
    // Falsify: the same mutation: the ring then drops by the hillside's own height as it crosses the foot.
    let hillside = 0;
    for (let x = 4.5; x <= 6.5; x += 0.25) {
      let last = ringGroundY(s, N, N, x, 4.6, centre);
      for (let z = 4.6; z >= 3.5; z -= 0.01) {
        const ring = ringGroundY(s, N, N, x, z, centre);
        expect(Math.abs(ring - last)).toBeLessThan(0.02);
        expect(ring).toBeLessThanOrEqual(decalGroundY(s, N, N, x, z));
        if (ring > centre + LIMIT + 0.05) hillside++;
        last = ring;
      }
    }
    expect(hillside).toBeGreaterThan(300);
  });

  it('a surface with no one-tile ridge, and a raw grid, give the mark\'s own height', () => {
    // (No mutation of the rule reaches these: they are the early return, and a ridge's rise is 0 on both.)
    const plain = terrainSurfaceFrom(new Uint8Array(N * N).map((_, t) => t % N), new Uint8Array(N * N), N, N);
    const raw = new Uint8Array(N * N).map((_, t) => t % N);
    for (const [x, z] of [[1.2, 1.2], [4.5, 4.5], [7.9, 3.1], [6.5, 6.5]] as const) {
      expect(ringGroundY(plain, N, N, x, z, 0)).toBe(decalGroundY(plain, N, N, x, z));
      expect(ringGroundY(raw, N, N, x, z, 0)).toBe(decalGroundY(raw, N, N, x, z));
    }
  });
});
