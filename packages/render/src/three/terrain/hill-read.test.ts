/**
 * GH-3055 (look 3): the hill read's maths (`hill-read.ts`). Every case is a literal input; each names the one-line mutation that turns it
 * red (run by hand, listed in the commit message).
 */
import { describe, expect, it } from 'vitest';
import {
  HILL_FRAGMENT_GLSL,
  HILL_ALBEDO_GLSL,
  HILL_MIN_PROMINENCE_LEVELS,
  HILL_PROM_SPAN_LEVELS,
  HILL_RADIUS_TILES,
  HILL_TEXELS_PER_TILE,
  bakeHillField,
  hillFieldKey,
  hillWeights,
  hillWorthDrawing,
  localMean,
  prominenceOfTiles,
  sunHorizontal,
  type HillField,
} from './hill-read';
import { reliefTint } from './relief-read';
import type { TerrainSurface } from './surface';

type Surf = Pick<TerrainSurface, 'width' | 'height' | 'field' | 'lightField' | 'flat'>;

/** A `w x h` surface whose level at (x, y) is `fn(x, y)`; `lightField` is the same field through the 5 x 5 box the real one uses. */
function surface(w: number, h: number, fn: (x: number, y: number) => number): Surf {
  const field = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) field[y * w + x] = fn(x, y);
  return { width: w, height: h, field, lightField: localMean(field, w, h, 2), flat: false };
}

/** A ridge 3 levels high and 4 tiles wide running along x (so it climbs and falls with y), on a plain at `base`. */
const ridge = (base: number) => (x: number, y: number): number => base + (y >= 18 && y < 22 ? 3 : 0) + 0 * x;

describe('prominence: the height against the ground nearby', () => {
  it('is measured against the ground nearby, NOT the map median: a ridge reads the same on a high plain as a low one', () => {
    const low = prominenceOfTiles(surface(40, 40, ridge(0)));
    const high = prominenceOfTiles(surface(40, 40, ridge(5)));
    // Falsify: take the mean over the whole map and add `+ median` back (or subtract a constant), and the two stop agreeing.
    for (let i = 0; i < low.length; i++) expect(high[i]).toBeCloseTo(low[i], 5);
    // The crest stands well above its surroundings (3 levels over a 13-tile mean, about 2): at least the gate.
    expect(Math.max(...low)).toBeGreaterThan(1.8);
  });

  it("relief-read's median tint is blind to the same ridge: that is the gap this closes", () => {
    // A map that is mostly the ridge's own level (a plateau at 5, the ridge on it at 8): the median IS 5 for the plateau, and a map whose
    // MEDIAN is the ridge level (here 8) tints the ridge not at all.
    expect(reliefTint(8, 8)).toEqual([1, 1, 1]);
    const onPlateau = prominenceOfTiles(surface(40, 40, ridge(5)));
    expect(Math.max(...onPlateau)).toBeGreaterThan(1.8);
  });

  it("a high plateau's own interior is not a hill: the mean is over the ground NEARBY, not the whole map", () => {
    // Left half at 0, right half a plateau at 6. Over the whole map the mean is about 3, so the plateau's interior would read +3; over the
    // ground nearby it reads 0. Falsify: `HILL_RADIUS_TILES` -> 200 in `prominenceOfTiles` and the interior reads about +3.
    const p = prominenceOfTiles(surface(60, 40, (x) => (x >= 20 ? 6 : 0)));
    expect(Math.abs(p[20 * 60 + 52])).toBeLessThan(0.01);
    expect(Math.abs(p[20 * 60 + 5])).toBeLessThan(0.01);
    // ...while the lip of the plateau, next to the drop, is the crest it should be.
    expect(p[20 * 60 + 21]).toBeGreaterThan(1.5);
  });

  it('is 0 everywhere on a flat surface (and the empty array on `flat: true`), so a flat map is never worth the program', () => {
    const level = surface(30, 30, () => 3);
    expect(Math.max(...prominenceOfTiles(level))).toBe(0);
    expect(Math.min(...prominenceOfTiles(level))).toBe(0);
    expect(prominenceOfTiles({ ...level, flat: true }).length).toBe(0);
    expect(bakeHillField({ ...level, flat: true })).toBeNull();
    expect(bakeHillField(level)).toBeNull();
  });

  it('gentle swell is below the gate: a 1-level step gives at most 0.5 and is not drawn', () => {
    // Falsify: HILL_MIN_PROMINENCE_LEVELS 0.75 -> 0.4 and this goes red.
    const swell = surface(40, 40, (x) => (x >= 20 ? 1 : 0));
    const p = prominenceOfTiles(swell);
    expect(Math.max(...p)).toBeLessThan(HILL_MIN_PROMINENCE_LEVELS);
    expect(hillWorthDrawing(p)).toBe(false);
    expect(bakeHillField(swell)).toBeNull();
  });

  it('the window is the documented one: a tile past HILL_RADIUS_TILES from a step does not see it', () => {
    const mean = localMean(surface(40, 1, (x) => (x >= 20 ? 1 : 0)).field, 40, 1, HILL_RADIUS_TILES);
    expect(mean[20 - HILL_RADIUS_TILES - 1]).toBe(0);
    expect(mean[20 - HILL_RADIUS_TILES]).toBeGreaterThan(0);
  });
});

describe('the baked field', () => {
  const s = surface(40, 40, ridge(2));
  const f = bakeHillField(s) as HillField;
  const k = HILL_TEXELS_PER_TILE;
  const texel = (tx: number, ty: number, ch: 0 | 1): number => f.data[(Math.floor(ty * k) * f.width + Math.floor(tx * k)) * 2 + ch];

  it('is `HILL_TEXELS_PER_TILE` texels a tile and two bytes a texel', () => {
    expect(f.width).toBe(40 * k);
    expect(f.height).toBe(40 * k);
    expect(f.data.length).toBe(f.width * f.height * 2);
    expect(f.maxProminence).toBeGreaterThan(1.8);
  });

  it('R reads the crest high, the plain at 128 (zero) and the foot of the ridge below it', () => {
    // Falsify: write `128 - p * 127` (a sign flip) and the crest reads low.
    expect(texel(20, 20, 0)).toBeGreaterThan(128 + 0.6 * 127 * (1.8 / HILL_PROM_SPAN_LEVELS) - 1);
    expect(texel(3, 3, 0)).toBeGreaterThanOrEqual(124);
    expect(texel(3, 3, 0)).toBeLessThanOrEqual(128);
    expect(texel(20, 14, 0)).toBeLessThan(128);
  });

  it('G streaks run DOWN the slope: correlated along the fall line, not across it', () => {
    // The ridge climbs with y, so the fall line is along y. Take the ridge's up-slope face (y 17..18) and read the streak along y (six
    // texels apart) and along x (six texels apart): the same noise value survives down the slope and does not across it.
    // Falsify: step the convolution along (dy, dx) instead of (dx, dy) and the two correlations swap.
    const corr = (dx: number, dy: number): number => {
      let sxy = 0;
      let sxx = 0;
      let syy = 0;
      let n = 0;
      for (let y = 15 * k; y < 18 * k; y++) {
        for (let x = 4 * k; x < 36 * k - 6; x++) {
          const a = f.data[(y * f.width + x) * 2 + 1] - 128;
          const b = f.data[((y + dy) * f.width + (x + dx)) * 2 + 1] - 128;
          sxy += a * b;
          sxx += a * a;
          syy += b * b;
          n++;
        }
      }
      return n === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
    };
    const along = corr(0, 2);
    const across = corr(2, 0);
    expect(along).toBeGreaterThan(0.5);
    expect(across).toBeLessThan(0.3);
    expect(along).toBeGreaterThan(across + 0.3);
  });

  it('is the same bytes on every bake (no clock, no Math.random: a replay and a rebuild agree)', () => {
    // Falsify: replace `hillHash` with Math.random().
    const again = bakeHillField(s) as HillField;
    expect(Buffer.from(again.data).equals(Buffer.from(f.data))).toBe(true);
  });
});

describe('the weights at one fragment', () => {
  const SUN: readonly [number, number] = sunHorizontal([-0.406, 0.819, 0.406]);
  const flat: readonly [number, number, number] = [0, 1, 0];
  /** A 40 degree slope whose normal leans toward `(x, z)` (a unit horizontal direction). */
  const slope = (x: number, z: number): [number, number, number] => [x * Math.sin(0.7), Math.cos(0.7), z * Math.sin(0.7)];
  const mid = 128 / 255;

  it('the sun direction is the horizontal unit direction toward the sun', () => {
    expect(Math.hypot(...SUN)).toBeCloseTo(1, 6);
    expect(SUN[0]).toBeLessThan(0);
    expect(SUN[1]).toBeGreaterThan(0);
    expect(sunHorizontal([0, 1, 0])).toEqual([0, 0]);
  });

  it('a crest is pale and neither shaded nor streaked, even on its slope', () => {
    // Falsify: drop the `* notTop` factor from `shade` or `streak` and the second pair goes red.
    const top = hillWeights(1, 1, flat, SUN);
    expect(top.top).toBe(1);
    expect(top.shade).toBe(0);
    expect(top.streak).toBe(0);
    const edge = hillWeights(1, 1, slope(-SUN[0], -SUN[1]), SUN);
    expect(edge.shade).toBe(0);
    expect(edge.streak).toBe(0);
  });

  it('the side turned from the sun is shaded and the side facing it is not', () => {
    // Falsify: flip the sign of `away` and the two swap.
    const away = hillWeights(mid, mid, slope(-SUN[0], -SUN[1]), SUN);
    const toward = hillWeights(mid, mid, slope(SUN[0], SUN[1]), SUN);
    const across = hillWeights(mid, mid, slope(-SUN[1], SUN[0]), SUN);
    expect(away.shade).toBeCloseTo(1, 6);
    expect(toward.shade).toBe(0);
    expect(across.shade).toBeCloseTo(0, 6);
  });

  it('flat ground draws neither shade nor streak, whatever the field says (a map without a slope is untouched by them)', () => {
    // Falsify: drop `steep` from either product.
    const w = hillWeights(mid, 1, flat, SUN);
    expect(w.shade).toBe(0);
    expect(w.streak).toBe(0);
  });

  it('a gentle slope below the steepness floor draws neither shade nor streak, turned from the sun or not', () => {
    // Falsify: drop `steep` from `shade` (or from `streak`). 0.1 rad is `1 - cos` 0.005, under HILL_SLOPE_LO.
    const gentle: [number, number, number] = [-SUN[0] * Math.sin(0.1), Math.cos(0.1), -SUN[1] * Math.sin(0.1)];
    const w = hillWeights(mid, 1, gentle, SUN);
    expect(w.shade).toBe(0);
    expect(w.streak).toBe(0);
  });

  it('a streak needs the top of the contrast: the middle of the field draws none, the top draws one', () => {
    const n = slope(-SUN[0], -SUN[1]);
    expect(hillWeights(mid, 0.5, n, SUN).streak).toBe(0);
    expect(hillWeights(mid, 0.9, n, SUN).streak).toBeGreaterThan(0.5);
    expect(hillWeights(mid, 0.1, n, SUN).streak).toBe(0);
  });

  it('a sun straight overhead shades nothing (no horizontal direction to turn from)', () => {
    expect(hillWeights(mid, mid, slope(1, 0), [0, 0]).shade).toBe(0);
  });
});

describe('the cache signature', () => {
  it('moves with one tile of the field and with one tile of the light field, and not with anything else', () => {
    const s = surface(20, 20, ridge(1));
    const a = hillFieldKey(s);
    expect(hillFieldKey({ ...s })).toBe(a);
    const f2 = Float32Array.from(s.field);
    f2[210] += 1;
    expect(hillFieldKey({ ...s, field: f2 })).not.toBe(a);
    const l2 = Float32Array.from(s.lightField);
    l2[7] += 0.5;
    expect(hillFieldKey({ ...s, lightField: l2 })).not.toBe(a);
  });
});

describe('the GLSL', () => {
  it('declares exactly the four uniforms the material adds, and gates the albedo on ground tops', () => {
    for (const u of ['uHillField', 'uHillTone', 'uHillSunXZ', 'uHillAmp']) expect(HILL_FRAGMENT_GLSL).toContain(u);
    // The result reaches the albedo only through `rlTop` (a wall is never pale, shaded or streaked).
    expect(HILL_ALBEDO_GLSL).toContain('mix(diffuseColor.rgb, hlCol, rlTop)');
    expect(HILL_ALBEDO_GLSL).toContain('uMapSize');
  });
});
