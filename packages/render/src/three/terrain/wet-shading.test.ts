/**
 * The TS mirror of the `THEME_WET` ground GLSL (GH-871 P4 Task 4), driven with
 * LITERALS: every expected number below was worked by hand or by an
 * independent script (a Python port of `tileHash` and the ring maths), never
 * read back from the code under test. `mesh.test.ts` pins the other half --
 * that the compiled GLSL carries these constants.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tileHash } from '../../tile-hash';
import { VIEW_DIRECTION } from '../camera';
import { buildShroudData } from '../shroud-texture';
import {
  GLITTER_AXIS,
  GLITTER_CELL_TILES,
  GLITTER_DOT_MAX_TILES,
  GLITTER_FORESHORTEN,
  glitterAt,
  glitterCentre,
  glitterEnvelope,
  glitterShore,
  glitterSight,
  capOffset,
  edgeDistanceTiles,
  rimWeight,
  rippleAt,
  rippleRaw,
  rippleReflect,
  tiltDegrees,
  waterAlbedo,
  waterCoverage,
  wetRoughness,
  RIPPLE_PHASE_STREAM,
  RIPPLE_TILT_DEG,
  RIPPLE_TILT_TAN,
  RIPPLE_X_STREAM,
  RIPPLE_Z_STREAM,
} from './wet-shading';

describe('wet-shading.ts stays pure', () => {
  it('imports the tile hash and the rim width, and nothing else', () => {
    const path = fileURLToPath(new URL('./wet-shading.ts', import.meta.url));
    const lines = readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => /^\s*import\b/.test(l));
    expect(lines).toEqual(["import { tileHash } from '../../tile-hash';", "import { WATER_RIM_TILES } from './wet-masks';"]);
  });
});

describe('the water surface', () => {
  it('mixes 0.55 x the floor toward the sky by the reflectance, per channel', () => {
    // (1 - 0.25) * 0.55 * floor + 0.25 * sky, by hand.
    const got = waterAlbedo([0.2, 0.1, 0.05], 0.25, [0.4, 0.5, 0.6]);
    expect(got[0]).toBeCloseTo(0.1825, 12);
    expect(got[1]).toBeCloseTo(0.16625, 12);
    expect(got[2]).toBeCloseTo(0.170625, 12);
  });
  it('is the dark floor at reflectance 0 and the sky at reflectance 1', () => {
    expect(waterAlbedo([0.2, 0.1, 0.05], 0, [0.4, 0.5, 0.6])).toEqual([0.2 * 0.55, 0.1 * 0.55, 0.05 * 0.55]);
    expect(waterAlbedo([0.2, 0.1, 0.05], 1, [0.4, 0.5, 0.6])).toEqual([0.4, 0.5, 0.6]);
  });
  it('covers by a smoothstep of the soft mask around its 0.5 crossing', () => {
    expect(waterCoverage(0.4)).toBe(0);
    expect(waterCoverage(0.3)).toBe(0);
    expect(waterCoverage(0.5)).toBe(0.5);
    expect(waterCoverage(0.6)).toBe(1);
    expect(waterCoverage(0.9)).toBe(1);
    // t = 0.25: 3 t^2 - 2 t^3 = 0.15625.
    expect(waterCoverage(0.45)).toBeCloseTo(0.15625, 12);
  });
  it('swings the reflectance by up to 15%, and keeps it a reflectance', () => {
    expect(rippleReflect(0.25, 0)).toBe(0.25);
    expect(rippleReflect(0.25, 1)).toBeCloseTo(0.2875, 12);
    expect(rippleReflect(0.25, -1)).toBeCloseTo(0.2125, 12);
    expect(rippleReflect(0.95, 1)).toBe(1);
    expect(rippleReflect(0, 1)).toBe(0);
  });
});

describe('the rim', () => {
  it('reads the distance to the 0.5 crossing off the mask gradient, land side only', () => {
    expect(edgeDistanceTiles(0.3, 4)).toBeCloseTo(0.05, 12);
    expect(edgeDistanceTiles(0.1, 8)).toBeCloseTo(0.05, 12);
    // Inside the water there is no land-side distance.
    expect(edgeDistanceTiles(0.6, 4)).toBe(0);
    // A flat mask has no edge: the gradient is floored at 0.001, so m = 0 is 500 tiles away.
    expect(edgeDistanceTiles(0, 0)).toBeCloseTo(500, 9);
  });
  it('is 1 at the edge, 0.5 at 0.03 tile, and 0 at and beyond 0.06 tile', () => {
    expect(rimWeight(0)).toBe(1);
    expect(rimWeight(0.03)).toBeCloseTo(0.5, 12);
    // t = 0.25 -> smoothstep 0.15625.
    expect(rimWeight(0.015)).toBeCloseTo(0.84375, 12);
    expect(rimWeight(0.06)).toBe(0);
    expect(rimWeight(0.5)).toBe(0);
  });
});

describe('the roughness', () => {
  it('is open 0.62, road mud 0.45, basalt 0.55, water 0.08 at full weight', () => {
    expect(wetRoughness({ road: 0, rock: 0, water: 0 })).toBe(0.62);
    expect(wetRoughness({ road: 1, rock: 0, water: 0 })).toBeCloseTo(0.45, 12);
    expect(wetRoughness({ road: 0, rock: 1, water: 0 })).toBeCloseTo(0.55, 12);
    expect(wetRoughness({ road: 0, rock: 0, water: 1 })).toBeCloseTo(0.08, 12);
  });
  it('blends each surface by its own weight, in the order road, basalt, water', () => {
    expect(wetRoughness({ road: 0.5, rock: 0, water: 0 })).toBeCloseTo(0.535, 12);
    // road 1 -> 0.45; half water -> halfway to 0.08.
    expect(wetRoughness({ road: 1, rock: 0, water: 0.5 })).toBeCloseTo(0.265, 12);
    // water covers whatever is under it.
    expect(wetRoughness({ road: 1, rock: 1, water: 1 })).toBeCloseTo(0.08, 12);
  });
});

describe('the ripples', () => {
  it('pins the constants the shader is built from', () => {
    expect(RIPPLE_TILT_DEG).toBe(8);
    // tan(8 degrees), worked independently.
    expect(RIPPLE_TILT_TAN).toBeCloseTo(0.14054083470239145, 12);
    expect(RIPPLE_X_STREAM).toEqual([14621, 14731]);
    expect(RIPPLE_Z_STREAM).toEqual([14843, 14957]);
    expect(RIPPLE_PHASE_STREAM).toEqual([15061, 15173]);
  });

  it('hashes with tileHash: two literals worked in an independent port', () => {
    expect(tileHash(1 + 14621, 2 + 14731)).toBeCloseTo(0.1808835871051997, 14);
    expect(tileHash(5, 7)).toBeCloseTo(0.9253859769087285, 14);
  });

  it('draws two rings a cell: literal samples (Python port of the same maths)', () => {
    const a = rippleAt(1.6, 2.27, 0.3);
    expect(a.offsetX).toBeCloseTo(0.03131604, 8);
    expect(a.offsetZ).toBeCloseTo(0.005774613, 8);
    expect(a.swing).toBeCloseTo(-0.217017493, 8);
    const b = rippleAt(1.6, 2.33, 0.3);
    expect(b.offsetX).toBeCloseTo(-0.085050002, 8);
    expect(b.offsetZ).toBeCloseTo(0.056199895, 8);
    expect(b.swing).toBeCloseTo(0.729615032, 8);
  });

  it('is flat where no ring is: a cell corner, and the origin at time 0', () => {
    expect(rippleAt(1.5, 2.0, 0.3)).toEqual({ offsetX: 0, offsetZ: 0, swing: 0 });
    expect(rippleAt(0, 0, 0)).toEqual({ offsetX: 0, offsetZ: 0, swing: 0 });
  });

  it('runs on the clock it is given: the same time reads the same, a life later reads the same, a tick later does not', () => {
    const t = 0.08;
    const a = rippleAt(1.64, 2.32, t);
    expect(rippleAt(1.64, 2.32, t)).toEqual(a);
    const later = rippleAt(1.64, 2.32, t + 0.9);
    expect(later.offsetX).toBeCloseTo(a.offsetX, 9);
    expect(later.offsetZ).toBeCloseTo(a.offsetZ, 9);
    const tick = rippleAt(1.64, 2.32, t + 0.05);
    expect(Math.abs(tick.offsetX - a.offsetX) + Math.abs(tick.offsetZ - a.offsetZ)).toBeGreaterThan(0.01);
  });

  it('caps the summed tilt at 8 degrees: a literal point where two rings add past it', () => {
    const raw = rippleRaw(1.64, 2.32, 0.08);
    // Uncapped, the two rings tilt this point to atan(0.2013) = 11.38 degrees.
    expect(raw.offsetX).toBeCloseTo(-0.084032387, 8);
    expect(raw.offsetZ).toBeCloseTo(0.182908095, 8);
    expect(tiltDegrees(raw.offsetX, raw.offsetZ)).toBeGreaterThan(11.3);
    const capped = rippleAt(1.64, 2.32, 0.08);
    expect(capped.offsetX).toBeCloseTo(-0.058672094, 8);
    expect(capped.offsetZ).toBeCloseTo(0.127707915, 8);
    expect(tiltDegrees(capped.offsetX, capped.offsetZ)).toBeCloseTo(8, 9);
    expect(capped.swing).toBe(1);
  });

  it('capOffset scales an over-long offset down to tan 8 degrees and leaves a short one alone', () => {
    // (0.3, 0.4) has length 0.5; 0.140541 / 0.5 = 0.281082.
    const [x, z] = capOffset(0.3, 0.4);
    expect(x).toBeCloseTo(0.0843245, 6);
    expect(z).toBeCloseTo(0.1124327, 6);
    expect(capOffset(0.05, -0.02)).toEqual([0.05, -0.02]);
  });

  it('never tilts past 8 degrees anywhere, and the cap is binding somewhere (not vacuous)', () => {
    let over = 0;
    let maxDeg = 0;
    let rings = 0;
    let disagree = 0;
    let maxSwing = 0;
    for (let cx = 1; cx < 5; cx++) {
      for (let cz = 3; cz < 6; cz++) {
        for (let ti = 0; ti < 45; ti++) {
          for (let ix = 0; ix < 20; ix++) {
            for (let iz = 0; iz < 20; iz++) {
              const px = cx * 0.5 + (ix * 0.5) / 20;
              const pz = cz * 0.5 + (iz * 0.5) / 20;
              const t = ti * 0.02;
              const raw = rippleRaw(px, pz, t);
              const [ox, oz] = capOffset(raw.offsetX, raw.offsetZ);
              // `rippleAt` is `rippleRaw` capped: it must agree with the cap applied here.
              const cap = rippleAt(px, pz, t);
              disagree = Math.max(disagree, Math.abs(cap.offsetX - ox), Math.abs(cap.offsetZ - oz));
              const deg = tiltDegrees(cap.offsetX, cap.offsetZ);
              maxDeg = Math.max(maxDeg, deg);
              if (deg > 1e-9) rings++;
              if (tiltDegrees(raw.offsetX, raw.offsetZ) > RIPPLE_TILT_DEG + 1e-6) over++;
              maxSwing = Math.max(maxSwing, Math.abs(cap.swing));
            }
          }
        }
      }
    }
    // The ring pixels exist, the cap bound on some of them (18 of 216,000 here;
    // 64 of 810,000 in the wider scan of the independent port), nothing is past
    // the cap and the maximum is the cap. Asserted once, after the loop: an
    // `expect` per sample costs more than the maths does.
    expect(rings).toBeGreaterThan(2000);
    expect(over).toBeGreaterThanOrEqual(10);
    expect(maxDeg).toBeLessThanOrEqual(RIPPLE_TILT_DEG + 1e-9);
    expect(maxDeg).toBeCloseTo(8, 6);
    expect(maxSwing).toBeLessThanOrEqual(1);
    expect(disagree).toBeLessThan(1e-12);
  });

  it('is continuous across a cell edge: a ring never crosses into the next cell, band included', () => {
    // `rippleRaw` reads ONE cell, so a ring that reached past its cell's edge
    // would step there. The centre margin (radius + half the band) is what
    // keeps every ring whole; this walks every edge of a 4x4 block at 45 times.
    let worst = 0;
    for (let k = 1; k < 4; k++) {
      for (let ti = 0; ti < 45; ti++) {
        for (let i = 0; i < 40; i++) {
          const along = 0.5 + (i * 3) / 40 + 0.0123;
          const t = ti * 0.02;
          const e = k * 0.5;
          for (const [a, b] of [
            [rippleRaw(e - 1e-9, along, t), rippleRaw(e + 1e-9, along, t)],
            [rippleRaw(along, e - 1e-9, t), rippleRaw(along, e + 1e-9, t)],
          ]) {
            worst = Math.max(worst, Math.abs(a.offsetX - b.offsetX) + Math.abs(a.offsetZ - b.offsetZ) + Math.abs(a.swing - b.swing));
          }
        }
      }
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it('uses stream offsets no other source uses (fresh), six distinct numbers', () => {
    const nums = [14621, 14731, 14843, 14957, 15061, 15173];
    expect(new Set(nums).size).toBe(6);
    const here = fileURLToPath(new URL('./wet-shading.ts', import.meta.url));
    const root = fileURLToPath(new URL('../../../../', import.meta.url)); // packages/
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'dist') continue;
        const p = join(dir, name);
        const st = statSync(p);
        if (st.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name) && p !== here) {
          const text = readFileSync(p, 'utf8');
          for (const n of nums) if (new RegExp(`\\b${n}\\b`).test(text)) hits.push(`${p}: ${n}`);
        }
      }
    };
    for (const pkg of ['render', 'app', 'sim', 'data']) walk(join(root, pkg, 'src'));
    // `mesh.ts` interpolates them from this file; none retypes one.
    expect(hits).toEqual([]);
  });
});

describe('the sun glitter on water (GH-1361 slice 2)', () => {
  /** The world point at the middle of a glitter cell: the foreshortening undone, by hand. */
  const centre = (cx: number, cy: number): [number, number] => {
    const right = (cx + 0.5) * 0.07;
    const fwd = ((cy + 0.5) * 0.07) / 0.5;
    return [(right + fwd) * Math.SQRT1_2, (fwd - right) * Math.SQRT1_2];
  };
  it('fires about 2% of the cells an epoch, and other cells in the next one (D3)', () => {
    for (const t of [3, 40, 700]) {
      let lit = 0;
      let both = 0;
      for (let cx = 0; cx < 200; cx++) {
        for (let cy = 200; cy < 400; cy++) {
          const [x, z] = centre(cx, cy);
          const now = glitterAt(x, z, t) > 0;
          if (now) lit++;
          if (now && glitterAt(x, z, t + 0.5) > 0) both++;
        }
      }
      expect(lit / 40000, `t ${t}`).toBeGreaterThan(0.017);
      expect(lit / 40000, `t ${t}`).toBeLessThan(0.023);
      expect(both, `t ${t}: a dot does not sit still`).toBeLessThan(lit * 0.06);
    }
  });
  it('reads what an independent port reads, and is ROUND ON SCREEN: the same radius across and, foreshortened, along the view', () => {
    // A Python port written from the doc comment; the point is the middle of cell (-40, 381) at t = 5 s.
    const [x, z] = [35.8114229331927, 39.72172343315431];
    const k = Math.SQRT1_2;
    expect(glitterAt(x, z, 5)).toBeCloseTo(0.07494130864163573, 9);
    // 0.012 tiles across the screen is half its brightness...
    expect(glitterAt(x + 0.012 * k, z - 0.012 * k, 5)).toBeCloseTo(0.03747065432079701, 9);
    // ...and so is 0.024 tiles along the view, which the camera draws half as long.
    expect(glitterAt(x + 0.024 * k, z + 0.024 * k, 5)).toBeCloseTo(0.037470654320815734, 9);
    expect(glitterAt(x + 0.012 * k, z + 0.012 * k, 5)).toBeCloseTo(0.06323172916636687, 9);
    // At zoom 1 (a pixel is 0.011 tiles at DPR 2) the same dot is drawn wider on the ground, so it keeps its size on screen...
    expect(glitterAt(x + 0.0175 * k, z - 0.0175 * k, 5, 0.011)).toBeCloseTo(0.0374706543208262, 9);
    expect(glitterAt(x + 0.0175 * k, z - 0.0175 * k, 5)).toBeCloseTo(0.013513451035631525, 9);
    // ...and far out (a pixel as big as the cell) it is dimmed by its area, not left to flicker.
    expect(glitterAt(x, z, 5, 0.07)).toBeCloseTo(0.018735327160408932, 9);
    // The two axes are the camera's.
    expect(Math.abs(VIEW_DIRECTION.x)).toBeCloseTo(Math.abs(VIEW_DIRECTION.z), 12);
    expect(VIEW_DIRECTION.y).toBeCloseTo(GLITTER_FORESHORTEN, 12);
    expect(GLITTER_AXIS).toBeCloseTo(VIEW_DIRECTION.x / Math.hypot(VIEW_DIRECTION.x, VIEW_DIRECTION.z), 12);
  });
  it('a dot stays inside its cell, and is dark at both ends of its epoch', () => {
    expect(2 * GLITTER_DOT_MAX_TILES).toBeLessThanOrEqual(GLITTER_CELL_TILES / 2);
    expect(glitterEnvelope(0)).toBe(0);
    expect(glitterEnvelope(1)).toBe(0);
    expect(glitterEnvelope(0.15)).toBe(1);
    expect(glitterEnvelope(0.575)).toBeCloseTo(0.5, 12);
    // And it is gone before the water's own edge (the mask's 0.5), full a little way in.
    expect(glitterShore(0.5)).toBe(0);
    expect(glitterShore(0.65)).toBe(0);
    // The bank test is made at the dot: every point of a cell answers with one centre, the middle worked out by hand above.
    const [cx, cz] = centre(12, 340);
    for (const [dr, df] of [[0, 0], [0.03, 0], [-0.03, 0.06], [0.02, -0.06]]) {
      const got = glitterCentre(cx + (dr + df) * Math.SQRT1_2, cz + (df - dr) * Math.SQRT1_2);
      expect(got[0]).toBeCloseTo(cx, 9);
      expect(got[1]).toBeCloseTo(cz, 9);
    }
    expect(glitterShore(0.8)).toBe(1);
  });
  it('NEVER through the fog of war: over every tile not in sight, whatever its neighbours, the sight factor is exactly 0', () => {
    const N = 12;
    const at = (d: Uint8Array, u: number, v: number): number => {
      // The GPU's bilinear, clamped fetch of the 2-texels-a-tile shroud at tile position (u, v), 0..1.
      const [x, y] = [u * 2 - 0.5, v * 2 - 0.5];
      const [x0, y0] = [Math.floor(x), Math.floor(y)];
      const px = (i: number, j: number): number => d[Math.min(2 * N - 1, Math.max(0, j)) * 2 * N + Math.min(2 * N - 1, Math.max(0, i))] / 255;
      const [fx, fy] = [x - x0, y - y0];
      return (px(x0, y0) * (1 - fx) + px(x0 + 1, y0) * fx) * (1 - fy) + (px(x0, y0 + 1) * (1 - fx) + px(x0 + 1, y0 + 1) * fx) * fy;
    };
    let worst = 0;
    let seen = 0;
    // Eleven fogs: one lone explored tile in ground in sight (the worst case), then random fields of all three levels.
    for (let f = 0; f < 11; f++) {
      const fog = new Uint8Array(N * N).map((_, i) => (f === 0 ? (i === 6 * N + 6 ? 1 : 2) : tileHash(i, 900 + f) < 0.75 ? 2 : tileHash(i, 950 + f) < 0.7 ? 1 : 0));
      const d = buildShroudData(fog, N, N);
      for (let ty = 0; ty < N; ty++) {
        for (let tx = 0; tx < N; tx++) {
          for (let k = 0; k <= 8; k++) {
            for (let l = 0; l <= 8; l++) {
              const v = at(d, tx + k / 8, ty + l / 8);
              if (fog[ty * N + tx] === 2) {
                if (glitterSight(v) > 0) seen++;
              } else {
                worst = Math.max(worst, v);
                expect(glitterSight(v), `fog ${f}, tile ${tx},${ty}`).toBe(0);
              }
            }
          }
        }
      }
    }
    // Non-vacuous both ways: the worst dark tile comes close to the threshold, and ground in sight does glitter.
    expect(worst).toBeCloseTo(0.8765, 3);
    expect(seen).toBeGreaterThan(1000);
    expect(glitterSight(1)).toBe(1);
    expect(glitterSight(128 / 255)).toBe(0);
  });
});
