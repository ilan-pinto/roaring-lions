/**
 * GH-3114: the terrain2 blend the node ground runs (`groundBlend` with a `GroundTerrain2`, and `terrain2.ts`'s helpers), on
 * numbers, against the LEGACY result at sample points.
 *
 * The oracle is `legacy()` (`terrain2-legacy-oracle.test-support.ts`): a standalone transcription of the legacy program text,
 * statement by statement, in plain scalar arithmetic with every constant a LITERAL. It imports nothing from the code under test.
 * `mesh.terrain2.test.ts` pins the legacy text to those same constants.
 *
 * The legacy program SKIPS the taps of a slot whose raw weight is 0 (its texel reads (1, 1, 1) and its height 0). The shared
 * composition has no skip: the node twin makes the same choice outside it. So each sample is evaluated three ways: the oracle;
 * the composition fed every texel; and the composition fed what the twin feeds it when it skips ((1, 1, 1), height 0). All
 * three must agree, which is also the proof that the skip changes no pixel.
 */
import { describe, expect, it } from 'vitest';
import { NUMBER_OPS } from '../fog-ops';
import { antiTileWeights } from './anti-tile';
import { groundBlend, type GroundKnobs, type GroundTaps, type GroundTerrain2 } from './ground-maths';
import { heightOfAlpha, hexHeightBlend, mottledOpen, terrain2RawWeights } from './terrain2';
import { BV, VEC, at, shared, type V } from './terrain2-number-blend.test-support';

const n = NUMBER_OPS;
import { legacy, mix, rgb, type Hex, type Knobs, type Rgb, type Rgba, type Sample } from './terrain2-legacy-oracle.test-support';

// -- The sample points ---------------------------------------------------------------------------------------------------------------

/** The shipped images' means as 0..1 (`GROUND_ALBEDOS` and `T2_ALBEDOS`, to three figures), strengths and tones of the two themes. */
const ARID: Knobs = {
  strength: [1, 1.2, 2, 1, 1.6, 1.4],
  mean: [[0.776, 0.667, 0.541], [0.513, 0.411, 0.315], [0.583, 0.453, 0.307], [0.42, 0.39, 0.3], [0.572, 0.434, 0.298], [0.517, 0.476, 0.413]],
  // The open slot's height is the mottle's; the grove image is a JPG with none.
  hasHeight: [1, 1, 1, 0, 1, 1],
  mottleStrength: 0.8,
  mottleMean: [0.622, 0.543, 0.504],
  soilBias: 0,
  soilTone: [0.31, 0.22, 0.14],
  roadOn: 1,
  grainGain: 0.5,
  roadTone: [0.52, 0.45, 0.36],
  shoulderTone: [0.7, 0.66, 0.58],
  rutTone: [0.3, 0.25, 0.2],
  macroAmp: 1,
  macroBright: [1.1, 1.02, 0.9],
  macroDark: [0.9, 0.97, 1.08],
};
/** Green: no mottle (strength 0, so the open slot has no height and reads 0.5) and the soil bias 0.12. */
const GREEN: Knobs = {
  ...ARID,
  mean: [[0.33, 0.42, 0.21], ...ARID.mean.slice(1)],
  hasHeight: [0, 1, 1, 0, 1, 1],
  mottleStrength: 0,
  mottleMean: [1, 1, 1],
  soilBias: 0.12,
  soilTone: [0.24, 0.19, 0.12],
  macroAmp: 0.7,
};

/** A small deterministic stream (a 32-bit LCG); the samples below are fixed for every run. */
function stream(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}
const byte = (r: () => number): number => Math.floor(r() * 256) / 255;
const texel = (r: () => number): Rgba => [0.2 + 0.7 * r(), 0.2 + 0.6 * r(), 0.15 + 0.5 * r(), (64 + Math.floor(r() * 192)) / 255];
function hexOf(r: () => number): Hex {
  const p = r();
  const q = r() * (1 - p);
  return { texels: [texel(r), texel(r), texel(r)], bary: [p, q, 1 - p - q] };
}
type Kind = 'open interior' | 'band' | 'wall' | 'road' | 'soil';
function sample(kind: Kind, r: () => number): Sample {
  // Control A as bytes that sum to 255, with exact zeros (what the skip keys on) on about half the channels.
  let a: number[] = [1, 0, 0, 0];
  let knoll = 0;
  if (kind === 'band' || kind === 'road') {
    const parts = [r(), r() < 0.5 ? 0 : r(), r() < 0.5 ? 0 : r(), r() < 0.5 ? 0 : r()];
    const total = parts.reduce((x, y) => x + y, 0);
    a = parts.map((x) => Math.round((x / total) * 255) / 255);
    knoll = r() < 0.5 ? 0 : byte(r) * 0.5;
  }
  const t = texel(r);
  return {
    wall: kind === 'wall' ? r() : -1,
    a: a as unknown as Rgba,
    // B: knoll weight, road distance (1: none in range), junction distance, edge bend.
    b: [knoll, kind === 'road' ? r() * 0.6 : 1, r(), r()],
    macro: kind === 'soil' ? (128 + Math.floor(r() * 127)) / 255 : byte(r),
    vertexTone: [0.3 + 0.4 * r(), 0.3 + 0.3 * r(), 0.2 + 0.3 * r()],
    sand: [t[0], t[1], t[2]],
    mottle: texel(r),
    hex: [hexOf(r), hexOf(r), hexOf(r), hexOf(r), hexOf(r)],
    grain: [0.3 + 0.5 * r(), 0.3 + 0.4 * r(), 0.2 + 0.3 * r()],
  };
}
const KINDS: readonly Kind[] = ['open interior', 'band', 'wall', 'road', 'soil'];
const samples = (seed: number): Array<{ kind: Kind; s: Sample }> => {
  const r = stream(seed);
  return Array.from({ length: 400 }, (_, i) => {
    const kind = KINDS[i % KINDS.length] as Kind;
    return { kind, s: sample(kind, r) };
  });
};

/** Relative tolerance: both sides are double arithmetic of the same expression; only the order of a few products differs. */
const TOL = 1e-12;
const agree = (got: V, want: Rgb, what: string): void => {
  expect(got, what).toHaveLength(3);
  for (let k = 0; k < 3; k++) expect(Math.abs((got[k] as number) - want[k]) <= TOL * Math.max(1, Math.abs(want[k])), `${what} channel ${k}: ${got[k]} against ${want[k]}`).toBe(true);
};

describe.each([
  ['arid', ARID, 20261224],
  ['green', GREEN, 31140000],
] as const)('the terrain2 blend on numbers against the legacy result, %s', (theme, knobs, seed) => {
  const points = samples(seed);
  it.each(['every texel', 'skipped slots as the twin feeds them', 'raw weights built by the blend'] as const)('400 sample points agree to 1e-12, fed %s', (feed) => {
    for (const [i, p] of points.entries()) agree(shared(p.s, knobs, feed), legacy(p.s, knobs), `${theme} sample ${i} (${p.kind})`);
  });
  it('the samples are not all one case: skips, soil, live bands, walls and road surface each occur', () => {
    const count = (pred: (s: Sample) => boolean): number => points.filter((p) => pred(p.s)).length;
    expect(count((s) => s.a[1] === 0 && s.wall < 0)).toBeGreaterThan(100);
    expect(count((s) => s.wall < 0 && (s.macro * 255 - 128) / 127 + knobs.soilBias > 0.45 && s.a[0] > 0)).toBeGreaterThan(40);
    expect(count((s) => s.wall < 0 && s.a.filter((x) => x > 0).length >= 2)).toBeGreaterThan(60);
    expect(count((s) => s.wall >= 0)).toBe(80);
    expect(count((s) => s.b[1] < 0.3)).toBeGreaterThan(20);
  });
  it('the oracle itself moves with each terrain2 part (a transcription that ignored one would agree with anything)', () => {
    const p = points.find((x) => x.kind === 'soil' && (x.s.macro * 255 - 128) / 127 > 0.3) as { s: Sample };
    const base = legacy(p.s, knobs);
    const moved = (other: Rgb): boolean => other.some((x, k) => Math.abs(x - base[k]) > 1e-4);
    expect(moved(legacy({ ...p.s, macro: 100 / 255 }, knobs)), 'soil follows the macro field').toBe(true);
    expect(moved(legacy(p.s, { ...knobs, soilTone: [0.9, 0.1, 0.1] })), 'the soil tone').toBe(true);
    expect(moved(legacy(p.s, { ...knobs, strength: [1, 1.2, 2, 1, 1.6, 0] })), 'the soil texture').toBe(true);
    // The mottle lies under the OPEN image, so it is read where open ground is left (this soil point may have none).
    const open = points.find((x) => x.kind === 'open interior' && (x.s.macro * 255 - 128) / 127 + knobs.soilBias < 0.15) as { s: Sample };
    const openBase = legacy(open.s, knobs);
    const mottleMoves = legacy(open.s, { ...knobs, mottleStrength: knobs.mottleStrength === 0 ? 0.8 : 0 }).some((x, k) => Math.abs(x - openBase[k]) > 1e-4);
    expect(mottleMoves, 'the mottle').toBe(true);
    const band = points.find((x) => x.kind === 'band' && x.s.a[0] > 0.2 && x.s.a[1] > 0.2) as { s: Sample };
    const flat = legacy(band.s, knobs);
    const tall = legacy({ ...band.s, hex: [{ ...band.s.hex[0], texels: band.s.hex[0].texels.map((t) => [t[0], t[1], t[2], 1] as Rgba) as unknown as Hex['texels'] }, ...band.s.hex.slice(1)] as unknown as Sample['hex'] }, knobs);
    expect(flat.some((x, k) => Math.abs(x - tall[k]) > 1e-4), 'a higher rock takes more of its band').toBe(true);
  });
});

describe('raw weights handed in (the node twin builds them before its taps)', () => {
  it('the blend follows the weights it is handed, not the controls: open controls with rock weights is the rock result', () => {
    const points = samples(99).filter((x) => x.kind === 'open interior');
    expect(points.length).toBeGreaterThan(50);
    let moved = 0;
    for (const p of points) {
      // The same fragment twice: once with its controls saying rock, once saying open but HANDED the rock fragment's raw weights.
      const asRock: Sample = { ...p.s, a: [0, 1, 0, 0] };
      const want = legacy(asRock, ARID);
      const got = shared(p.s, ARID, 'every texel', [[0], [1], [0], [0], [0], [0]]);
      agree(got, want, 'handed rock weights');
      const open = legacy(p.s, ARID);
      if (open.some((x, k) => Math.abs(x - want[k]) > 1e-3)) moved++;
    }
    // The two results differ on nearly every sample, so "follows the controls" would not pass by accident.
    expect(moved).toBeGreaterThan(points.length - 5);
  });
});

describe('the terrain2 helpers, on literals', () => {
  it('heightOfAlpha: byte 64 is 0, byte 255 is 1, byte 159.5 is 0.5', () => {
    expect(heightOfAlpha(n, 64 / 255)).toBeCloseTo(0, 12);
    expect(heightOfAlpha(n, 1)).toBeCloseTo(1, 12);
    expect(heightOfAlpha(n, 159.5 / 255)).toBeCloseTo(0.5, 12);
  });
  it('mottledOpen: strength 0 is the open texel; at 0.8 a mottle 25% over its mean lifts the open texel by 20%', () => {
    expect(mottledOpen(VEC, [1, 1, 1], [0.6, 0.5, 0.4], [0.9, 0.1, 0.5], [0.5, 0.5, 0.5], [0])).toEqual([0.6, 0.5, 0.4]);
    const got = mottledOpen(VEC, [1, 1, 1], [0.6, 0.5, 0.4], [0.625, 0.5, 0.375], [0.5, 0.5, 0.5], [0.8]);
    [0.72, 0.5, 0.32].forEach((x, k) => expect(got[k]).toBeCloseTo(x, 12));
  });
  it('hexHeightBlend: equal patches share by their barycentric weights to the 7th power; a higher patch wins more', () => {
    const even = hexHeightBlend(n, antiTileWeights, [0.5, 0.5, 0], [0.4, 0.4, 0.4]);
    expect(even.w[0]).toBeCloseTo(0.5, 12);
    expect(even.w[2]).toBe(0);
    expect(even.height).toBeCloseTo(0.4, 12);
    // Heights 1 and 0 at an even edge: weights 1.3 against 0.7 (mix(1, 0.5 + h, 0.6)), so 0.65 / 0.35, and the height 0.65.
    const edge = hexHeightBlend(n, antiTileWeights, [0.5, 0.5, 0], [1, 0, 0]);
    expect(edge.w[0]).toBeCloseTo(0.65, 12);
    expect(edge.w[1]).toBeCloseTo(0.35, 12);
    expect(edge.height).toBeCloseTo(0.65, 12);
  });
  it('terrain2RawWeights: open splits by the soil mask on a top (0.5 at m 0.3), never on a wall, and the sum is kept', () => {
    const near = (got: readonly number[], want: readonly number[]): void => {
      expect(got).toHaveLength(want.length);
      got.forEach((x, i) => expect(x, `weight ${i}`).toBeCloseTo(want[i] as number, 12));
    };
    near(terrain2RawWeights(n, [0.8, 0.2, 0, 0, 0], 1, 0.3, 0), [0.4, 0.2, 0, 0, 0, 0.4]);
    near(terrain2RawWeights(n, [0.8, 0.2, 0, 0, 0], 1, 0.3 - 0.12, 0.12), [0.4, 0.2, 0, 0, 0, 0.4]);
    // Exact zeros stay exact zeros: the skip keys on them.
    expect(terrain2RawWeights(n, [0.8, 0.2, 0, 0, 0], 1, 0.3, 0).slice(2, 5)).toEqual([0, 0, 0]);
    expect(terrain2RawWeights(n, [0, 0.7, 0, 0, 0], 0, 1, 0)).toEqual([0, 0.7, 0, 0, 0, 0]);
    expect(terrain2RawWeights(n, [1, 0, 0, 0, 0], 1, 0.1, 0)).toEqual([1, 0, 0, 0, 0, 0]);
    expect(() => terrain2RawWeights(n, [1, 0, 0], 1, 0, 0)).toThrow(/five control weights/);
  });
});

describe('a stage on a terrain2 ground (the node path only; legacy has none)', () => {
  // Open ground all through (control A open = 1), the macro field at m = 0.3, where the soil mask is exactly 0.5: open and soil are
  // equal weights at equal heights, so the height-aware weights return them as they are and the rest is worked by hand.
  const any = (samples(7)[0] as { s: Sample }).s;
  const p = { s: { ...any, a: [1, 0, 0, 0] as Rgba, macro: (128 + 0.3 * 127) / 255 } };
  const run = (stage?: Parameters<typeof groundBlend<V>>[5]): V => {
    // The same wiring as `shared`, with a stage.
    const top = VEC.step([p.s.wall], [-0.5]);
    const m = VEC.div(VEC.sub(VEC.mul([p.s.macro], [255]), [128]), [127]);
    const raw = terrain2RawWeights(VEC, [VEC.mul(top, [p.s.a[0]]), [0], [0], [0], [0]], top, m, [0]);
    const taps: GroundTaps<V> = {
      vertexTone: p.s.vertexTone,
      wall: [-1],
      slotTexels: [p.s.sand, ARID.mean[1] as Rgb, ARID.mean[2] as Rgb, ARID.mean[3] as Rgb, ARID.mean[4] as Rgb],
      controlA: [[p.s.a[0]], [0], [0], [0]],
      controlB: [[0], [1], [1], [0.5]],
      grainTexel: p.s.grain,
      macroTexel: [p.s.macro],
    };
    const knobs: GroundKnobs<V> = {
      strengths: [[1], [1], [1], [1], [1]],
      means: ARID.mean.slice(0, 5),
      grainMean: ARID.mean[4] as Rgb,
      roadOn: [1],
      grainGain: [0],
      roadTone: ARID.roadTone,
      shoulderTone: ARID.shoulderTone,
      rutTone: ARID.rutTone,
      macroAmp: [0],
      macroBright: [1, 1, 1],
      macroDark: [1, 1, 1],
    };
    const t2: GroundTerrain2<V> = { soilTexel: [0.6, 0.5, 0.4], soilMean: ARID.mean[5] as Rgb, soilStrength: [1], soilTone: ARID.soilTone, soilBias: [0], heights: [[0.5], [0.5], [0.5], [0.5], [0.5], [0.5]], raw };
    return groundBlend(VEC, BV, 1, taps, knobs, stage, t2).colour;
  };
  it('a stage that changes nothing but lay the soil tone changes no channel', () => {
    const none = run();
    const same = run((inp) => ({ ...inp, vertexTone: inp.underTone!(inp.vertexTone, inp.weights[5] as V) }));
    none.forEach((x, k) => expect(same[k]).toBeCloseTo(x, 12));
  });
  it('is handed six weights, dry soil last, and lays the soil tone by the soil weight it leaves', () => {
    let seen: readonly V[] = [];
    const none = run();
    const moved = run((inp) => {
      seen = inp.weights;
      // Half of the open weight and of the soil to rock, whose factor here is 1: both textures and the soil tone halve.
      const half = VEC.mul(inp.weights[0] as V, [0.5]);
      const halfSoil = VEC.mul(inp.weights[5] as V, [0.5]);
      return {
        ...inp,
        weights: [half, VEC.add(inp.weights[1] as V, VEC.add(half, halfSoil)), ...inp.weights.slice(2, 5), halfSoil],
        vertexTone: inp.underTone!(inp.vertexTone, halfSoil),
      };
    });
    expect(seen).toHaveLength(6);
    expect(at(seen[0] as V, 0) + at(seen[5] as V, 0)).toBeCloseTo(p.s.a[0], 12);
    // By hand: colour = mix(tone, soilTone, 0.55 w5) x (1 + w0 (f0 - 1) + w5 (f5 - 1)); halving w0 and w5 gives exactly this.
    // The mask at m 0.3 is 0.5, so open and soil are 0.5 each; the stage halves both: 0.25 and 0.25.
    const w5 = 0.25;
    const w0 = 0.25;
    const want = rgb((k) => {
      const f0 = p.s.sand[k] / (ARID.mean[0] as Rgb)[k];
      const f5 = [0.6, 0.5, 0.4][k]! / (ARID.mean[5] as Rgb)[k];
      return mix(p.s.vertexTone[k], ARID.soilTone[k], 0.55 * w5) * (1 + w0 * (f0 - 1) + w5 * (f5 - 1));
    });
    moved.forEach((x, k) => expect(x).toBeCloseTo(want[k], 10));
    expect(moved.some((x, k) => Math.abs(x - (none[k] as number)) > 1e-4)).toBe(true);
  });
});
