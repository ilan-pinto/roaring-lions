/**
 * GH-3114: the terrain2 blend the node ground runs (`groundBlend` with a `GroundTerrain2`, and `terrain2.ts`'s helpers), on
 * numbers, against the LEGACY result at sample points.
 *
 * The oracle is `legacy()` below: a standalone transcription of the legacy program text (`mesh.ts`: `rlAntiTile4`, the terrain2
 * prelude and weights, the road, the tones, the albedo sum and the macro), statement by statement, in plain scalar arithmetic with
 * every constant a LITERAL (64, 191, 7, 0.6, 0.5, 0.15, 0.45, 0.1, 0.55, the road's 0.27 / 0.45 / 0.12 / 0.17, 0.07 and 0.04). It
 * imports nothing from the code under test. `mesh.terrain2.test.ts` pins the legacy text to those same constants.
 *
 * The legacy program SKIPS the taps of a slot whose raw weight is 0 (its texel reads (1, 1, 1) and its height 0). The shared
 * composition has no skip: the node twin makes the same choice outside it. So each sample is evaluated three ways: the oracle;
 * the composition fed every texel; and the composition fed what the twin feeds it when it skips ((1, 1, 1), height 0). All
 * three must agree, which is also the proof that the skip changes no pixel.
 */
import { describe, expect, it } from 'vitest';
import { NUMBER_OPS, type Ops } from '../fog-ops';
import { antiTileWeights } from './anti-tile';
import { groundBlend, type BlendVec, type GroundKnobs, type GroundTaps, type GroundTerrain2 } from './ground-maths';
import { heightOfAlpha, hexHeightBlend, mottledOpen, slotHeight, terrain2RawWeights } from './terrain2';

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

/** One hex-tiled slot at a fragment: the three patches' texels (rgb raw, a the height byte / 255) and barycentric weights. */
interface Hex {
  readonly texels: readonly [Rgba, Rgba, Rgba];
  readonly bary: readonly [number, number, number];
}
interface Sample {
  readonly wall: number;
  readonly a: Rgba;
  readonly b: Rgba;
  readonly macro: number;
  readonly vertexTone: Rgb;
  readonly sand: Rgb;
  readonly mottle: Rgba;
  /** rock, scrub, grove, knoll, soil. */
  readonly hex: readonly [Hex, Hex, Hex, Hex, Hex];
  readonly grain: Rgb;
}
interface Knobs {
  /** open, rock, scrub, grove, knoll, soil. */
  readonly strength: readonly number[];
  readonly mean: readonly Rgb[];
  readonly hasHeight: readonly number[];
  readonly mottleStrength: number;
  readonly mottleMean: Rgb;
  readonly soilBias: number;
  readonly soilTone: Rgb;
  readonly roadOn: number;
  readonly grainGain: number;
  readonly roadTone: Rgb;
  readonly shoulderTone: Rgb;
  readonly rutTone: Rgb;
  readonly macroAmp: number;
  readonly macroBright: Rgb;
  readonly macroDark: Rgb;
}

// -- The oracle: the legacy GLSL, transcribed ------------------------------------------------------------------------------------

const mix = (x: number, y: number, t: number): number => x * (1 - t) + y * t;
const step = (edge: number, x: number): number => (x < edge ? 0 : 1);
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};
const rgb = (f: (c: 0 | 1 | 2) => number): Rgb => [f(0), f(1), f(2)];

/** `rlAntiTile4`: (blended rgb / mean, blended height). */
function legacyHex(hex: Hex, mean: Rgb): Rgba {
  const h = hex.texels.map((t) => (t[3] * 255 - 64.0) / 191.0);
  const raw = hex.bary.map((wb, i) => Math.pow(Math.max(wb, 0), 7.0) * mix(1, 0.5 + (h[i] as number), 0.6));
  const sum = (raw[0] as number) + (raw[1] as number) + (raw[2] as number);
  const w = raw.map((x) => x / sum);
  const c = rgb((k) => ((w[0] as number) * hex.texels[0][k] + (w[1] as number) * hex.texels[1][k] + (w[2] as number) * hex.texels[2][k]) / mean[k]);
  return [c[0], c[1], c[2], (w[0] as number) * (h[0] as number) + (w[1] as number) * (h[1] as number) + (w[2] as number) * (h[2] as number)];
}

function legacy(s: Sample, u: Knobs): Rgb {
  // TERRAIN2_PRELUDE.
  const atTop = step(s.wall, -0.5);
  const atSoil = smoothstep(0.15, 0.45, (s.macro * 255.0 - 128.0) / 127.0 + u.soilBias) * atTop;
  const atW = [
    atTop * s.a[0] * (1.0 - atSoil),
    atTop * s.a[1] + (1.0 - atTop) * Math.max(s.wall, 0.0),
    atTop * s.a[2],
    atTop * s.a[3],
    atTop * s.b[0],
    atTop * s.a[0] * atSoil,
  ];
  // The open slot: the image whole, the mottle under it, its height from the mottle.
  const sandH: Rgba = [
    (s.sand[0] / (u.mean[0] as Rgb)[0]) * mix(1, s.mottle[0] / u.mottleMean[0], u.mottleStrength),
    (s.sand[1] / (u.mean[0] as Rgb)[1]) * mix(1, s.mottle[1] / u.mottleMean[1], u.mottleStrength),
    (s.sand[2] / (u.mean[0] as Rgb)[2]) * mix(1, s.mottle[2] / u.mottleMean[2], u.mottleStrength),
    (s.mottle[3] * 255.0 - 64.0) / 191.0,
  ];
  // The five hex-tiled slots, each skipped on a 0 raw weight.
  const skipped: Rgba = [1, 1, 1, 0];
  const slotH: Rgba[] = [sandH];
  for (let i = 1; i <= 5; i++) slotH.push((atW[i] as number) > 0.0 ? legacyHex(s.hex[i - 1] as Hex, u.mean[i] as Rgb) : skipped);
  // GROUND_BLEND_GLSL's weights and factors.
  const top = step(s.wall, -0.5);
  let w0 = top * s.a[0];
  const w = [0, top * s.a[1] + (1.0 - top) * Math.max(s.wall, 0.0), top * s.a[2], top * s.a[3], top * s.b[0], 0];
  const f = slotH.map((t, i) => rgb((k) => mix(1.0, t[k], u.strength[i] as number)));
  // TERRAIN2_WEIGHTS.
  const soilM = smoothstep(0.15, 0.45, (s.macro * 255.0 - 128.0) / 127.0 + u.soilBias) * top;
  w[5] = w0 * soilM;
  w0 = w0 * (1.0 - soilM);
  w[0] = w0;
  const t2h = slotH.map((t, i) => mix(0.5, t[3], u.hasHeight[i] as number));
  const lift: number[] = [];
  let t2Top = -100.0;
  let t2S = 0.0;
  for (let i = 0; i < 6; i++) {
    const live = step(1e-6, w[i] as number);
    lift[i] = (w[i] as number) + 0.6 * (t2h[i] as number) - (1.0 - live) * 10.0;
    t2Top = Math.max(t2Top, lift[i] as number);
    t2S += w[i] as number;
  }
  const bb: number[] = [];
  let bSum = 0.0;
  for (let i = 0; i < 6; i++) {
    bb[i] = Math.max((lift[i] as number) - (t2Top - 0.1), 0.0) * step(1e-6, w[i] as number);
    bSum += bb[i] as number;
  }
  if (bSum > 0.0) {
    const k = t2S / bSum;
    for (let i = 0; i < 6; i++) w[i] = (bb[i] as number) * k;
  }
  // The road.
  let roadSurf = 0.0;
  let shoulder = 0.0;
  let rut = 0.0;
  let grainTerm: Rgb = [0, 0, 0];
  if (s.b[1] < 1.0) {
    const roadD = s.b[1] * 1.0;
    const juncD = s.b[2] * 1.0;
    const roadE = roadD + 0.08 * (s.b[3] * 2.0 - 1.0);
    const h0 = 0.36 - 0.5 * 0.18;
    const h1 = 0.36 + 0.5 * 0.18;
    const edge = smoothstep(h0, h1, roadE);
    roadSurf = u.roadOn * top * (1.0 - edge);
    shoulder = u.roadOn * top * 0.4 * edge * (1.0 - smoothstep(h1, h1 + 0.12, roadE));
    const grain = rgb((k) => s.grain[k] / (u.mean[4] as Rgb)[k]);
    const grainLum = grain[0] * 0.2126 + grain[1] * 0.7152 + grain[2] * 0.0722;
    rut =
      0.35 *
      (1.0 - smoothstep(0.5 * 0.06 - 0.01, 0.5 * 0.06 + 0.01, Math.abs(roadD - 0.17))) *
      smoothstep(0.0, 0.4, juncD) *
      roadSurf *
      smoothstep(0.85, 1.05, grainLum);
    grainTerm = rgb((k) => roadSurf * (mix(1.0, grain[k], u.grainGain) - 1.0));
  }
  for (let i = 0; i < 6; i++) w[i] = (w[i] as number) * (1.0 - roadSurf);
  let diffuse: Rgb = s.vertexTone;
  diffuse = rgb((k) => mix(diffuse[k], u.soilTone[k], 0.55 * (w[5] as number)));
  diffuse = rgb((k) => mix(diffuse[k], u.roadTone[k], roadSurf));
  diffuse = rgb((k) => mix(diffuse[k], u.shoulderTone[k], shoulder));
  diffuse = rgb((k) => mix(diffuse[k], u.rutTone[k], rut));
  const albedo = rgb((k) => {
    let acc = 1.0;
    for (let i = 0; i < 6; i++) acc += (w[i] as number) * ((f[i] as Rgb)[k] - 1.0);
    return acc + grainTerm[k];
  });
  const m = ((s.macro * 255.0 - 128.0) / 127.0) * u.macroAmp;
  const macro = rgb((k) => (1.0 + 0.07 * m) * mix(1.0, (m >= 0.0 ? u.macroBright : u.macroDark)[k], 0.04 * Math.abs(m)));
  return rgb((k) => diffuse[k] * albedo[k] * macro[k]);
}

// -- The composition under test, on number vectors (`ground-maths.test.ts`'s harness) -----------------------------------------------

type V = readonly number[];
const n = NUMBER_OPS;
const at = (x: V, i: number): number => x[x.length === 1 ? 0 : i] as number;
const lift2 = (fn: (a: number, b: number) => number) => (a: V, b: V): V =>
  Array.from({ length: Math.max(a.length, b.length) }, (_, i) => fn(at(a, i), at(b, i)));
const lift1 = (fn: (a: number) => number) => (a: V): V => a.map(fn);
const lift3 = (fn: (a: number, b: number, c: number) => number) => (a: V, b: V, c: V): V =>
  Array.from({ length: Math.max(a.length, b.length, c.length) }, (_, i) => fn(at(a, i), at(b, i), at(c, i)));
const VEC: Ops<V> = {
  ...(Object.fromEntries(
    Object.entries(n).map(([k]) => [
      k,
      () => {
        throw new Error(`VEC.${k} is not lifted in this harness`);
      },
    ])
  ) as unknown as Ops<V>),
  lit: (x) => [x],
  add: lift2(n.add),
  sub: lift2(n.sub),
  mul: lift2(n.mul),
  div: lift2(n.div),
  abs: lift1(n.abs),
  min: lift2(n.min),
  max: lift2(n.max),
  step: lift2(n.step),
  pow: lift2(n.pow),
  mix: lift3(n.mix),
  smoothstep: lift3(n.smoothstep),
  selectLt: (a, b, x, y) => Array.from({ length: Math.max(a.length, b.length, x.length, y.length) }, (_, i) => (at(a, i) < at(b, i) ? at(x, i) : at(y, i))),
};
const BV: BlendVec<V> = { luma: (c) => [0.2126 * at(c, 0) + 0.7152 * at(c, 1) + 0.0722 * at(c, 2)], one3: [1, 1, 1] };

/** What the node twin feeds a slot it does not tap: (1, 1, 1) and height 0, as legacy. */
type Feed = 'every texel' | 'skipped slots as the twin feeds them' | 'raw weights built by the blend';

function shared(s: Sample, u: Knobs, feed: Feed, handed?: readonly V[]): V {
  const top = VEC.step([s.wall], [-0.5]);
  const m = VEC.div(VEC.sub(VEC.mul([s.macro], [255]), [128]), [127]);
  const five = [VEC.mul(top, [s.a[0]]), VEC.add(VEC.mul(top, [s.a[1]]), VEC.mul(VEC.sub([1], top), VEC.max([s.wall], [0]))), VEC.mul(top, [s.a[2]]), VEC.mul(top, [s.a[3]]), VEC.mul(top, [s.b[0]])];
  const raw = terrain2RawWeights(VEC, five, top, m, [u.soilBias]);
  const texels: V[] = [mottledOpen(VEC, BV.one3, s.sand, s.mottle.slice(0, 3), u.mottleMean, [u.mottleStrength])];
  const heights: V[] = [slotHeight(VEC, [u.hasHeight[0] as number], heightOfAlpha(VEC, [s.mottle[3]]))];
  s.hex.forEach((hex, j) => {
    const slot = j + 1;
    const skip = feed === 'skipped slots as the twin feeds them' && !(at(raw[slot] as V, 0) > 0);
    let texel: V = [1, 1, 1];
    let height: V = [0];
    if (!skip) {
      const h = hex.texels.map((t) => heightOfAlpha(VEC, [t[3]])) as [V, V, V];
      const blend = hexHeightBlend(VEC, antiTileWeights, [[hex.bary[0]], [hex.bary[1]], [hex.bary[2]]], h);
      texel = hex.texels.map((t, i) => VEC.mul(t.slice(0, 3), blend.w[i] as V)).reduce((acc, x) => VEC.add(acc, x));
      height = blend.height;
    }
    texels.push(texel);
    heights.push(slotHeight(VEC, [u.hasHeight[slot] as number], height));
  });
  const taps: GroundTaps<V> = {
    vertexTone: s.vertexTone,
    wall: [s.wall],
    slotTexels: texels.slice(0, 5),
    controlA: [[s.a[0]], [s.a[1]], [s.a[2]], [s.a[3]]],
    controlB: [[s.b[0]], [s.b[1]], [s.b[2]], [s.b[3]]],
    grainTexel: s.grain,
    macroTexel: [s.macro],
  };
  const knobs: GroundKnobs<V> = {
    strengths: u.strength.slice(0, 5).map((x) => [x]),
    means: u.mean.slice(0, 5),
    grainMean: u.mean[4] as Rgb,
    roadOn: [u.roadOn],
    grainGain: [u.grainGain],
    roadTone: u.roadTone,
    shoulderTone: u.shoulderTone,
    rutTone: u.rutTone,
    macroAmp: [u.macroAmp],
    macroBright: u.macroBright,
    macroDark: u.macroDark,
  };
  const t2: GroundTerrain2<V> = {
    soilTexel: texels[5] as V,
    soilMean: u.mean[5] as Rgb,
    soilStrength: [u.strength[5] as number],
    soilTone: u.soilTone,
    soilBias: [u.soilBias],
    heights,
    ...(feed === 'raw weights built by the blend' ? {} : { raw: handed ?? raw }),
  };
  return groundBlend(VEC, BV, 1, taps, knobs, undefined, t2).colour;
}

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
  it('a stage that changes nothing changes no channel (the soil is split back out as it went in)', () => {
    const none = run();
    const same = run((inp) => inp);
    none.forEach((x, k) => expect(same[k]).toBeCloseTo(x, 12));
  });
  it('is handed five weights whose open one is open plus soil, and what it moves to rock leaves open and soil in proportion', () => {
    let seen: readonly V[] = [];
    const none = run();
    const moved = run((inp) => {
      seen = inp.weights;
      // Half of the open weight to rock, whose factor here is 1: the open and the soil textures and the soil tone all halve.
      const open = inp.weights[0] as V;
      return { ...inp, weights: [VEC.mul(open, [0.5]), VEC.add(inp.weights[1] as V, VEC.mul(open, [0.5])), ...inp.weights.slice(2)] };
    });
    expect(seen).toHaveLength(5);
    expect(at(seen[0] as V, 0)).toBeCloseTo(p.s.a[0], 12);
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
