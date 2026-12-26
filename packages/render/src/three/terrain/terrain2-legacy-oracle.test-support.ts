/**
 * GH-3114: the ORACLE for the terrain2 ground, shared by `ground-maths.terrain2.test.ts` (the shared maths on numbers) and
 * `mesh.node.terrain2-eval.test.ts` (the program three generates from the node twin, run on numbers).
 *
 * A standalone transcription of the legacy program text (`mesh.ts`: `rlAtHash`, `rlAntiTile4`, the terrain2 prelude and weights, the
 * road, the tones, the albedo sum and the macro), statement by statement, in plain scalar arithmetic with every constant a LITERAL.
 * It imports NOTHING: an oracle that took its constants from the code under test would agree with any change to them.
 * `mesh.terrain2.test.ts` and `mesh.anti-tile.test.ts` pin the legacy text to those same constants.
 *
 * The height-blend STAGE (GH-1226) is node-only, so legacy has no text for it. `legacy(s, u, stage)` adds it from the DESIGN's own
 * formulas (`docs/superpowers/specs/2026-11-12-gh1226-height-blend-design.md`, section 3.2), again in scalar arithmetic with
 * literals, at the place the design names: after the weights, before the road. Two rules for terrain2 are not in the design. From
 * GH-3085: soil is open ground (it counts toward the soil weight, gives rock the same fraction and is softened in a hollow like the
 * sand), and its tone lies UNDER the hollow and rock tones. From GH-3114: under a stage NO slot is skipped here (a skip must be
 * invisible, so the oracle taps everything).
 *
 * Test support only: no production module imports this file.
 */

export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];

/** One hex-tiled slot at a fragment: the three patches' texels (rgb raw, a the height byte / 255) and barycentric weights. */
export interface Hex {
  readonly texels: readonly [Rgba, Rgba, Rgba];
  readonly bary: readonly [number, number, number];
}
export interface Sample {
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
export interface Knobs {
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

export const mix = (x: number, y: number, t: number): number => x * (1 - t) + y * t;
const step = (edge: number, x: number): number => (x < edge ? 0 : 1);
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};
export const rgb = (f: (c: 0 | 1 | 2) => number): Rgb => [f(0), f(1), f(2)];

/** `rlAtHash(int xi, int yi)`: a uint hash of a lattice vertex, as a float in [0, 1). */
function atHash(xi: number, yi: number): number {
  let h = (Math.imul(xi >>> 0, 374761393) + Math.imul(yi >>> 0, 668265263)) >>> 0;
  h = Math.imul((h ^ (h >>> 13)) >>> 0, 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h >>> 8) / 16777216.0;
}

/**
 * The first half of `rlAntiTile4(tex, uv, dx, dy, mean, salt)`: the three patches' sample positions and their barycentric weights at
 * `uv` (the tap's own uv, already divided by the image's tiles), for the slot salted `salt`.
 */
export function legacyHexTaps(u: number, v: number, salt: number): { readonly uv: readonly [number, number][]; readonly bary: readonly [number, number, number] } {
  const px = u * 3.4641016151377544;
  const py = v * 3.4641016151377544;
  const sx = px - py * 0.5773502691896258;
  const sy = py * 1.1547005383792517;
  const bx = Math.floor(sx);
  const by = Math.floor(sy);
  const fx = sx - bx;
  const fy = sy - by;
  const z = 1.0 - fx - fy;
  const st = step(0.0, -z);
  const s2 = 2.0 * st - 1.0;
  const bary: [number, number, number] = [-z * s2, st - fy * s2, st - fx * s2];
  const verts: Array<[number, number]> = [
    [Math.trunc(bx + st) + 4096, Math.trunc(by + st) + 4096],
    [Math.trunc(bx + st) + 4096, Math.trunc(by + (1.0 - st)) + 4096],
    [Math.trunc(bx + (1.0 - st)) + 4096, Math.trunc(by + st) + 4096],
  ];
  const su = 15937 + salt * 1013;
  const sv = 16139 + salt * 1013;
  return { uv: verts.map(([x, y]) => [u + atHash(x + su, y), v + atHash(x, y + sv)] as [number, number]), bary };
}

/** The second half of `rlAntiTile4`: (blended rgb / mean, blended height). */
function legacyHex(hex: Hex, mean: Rgb): Rgba {
  const h = hex.texels.map((t) => (t[3] * 255 - 64.0) / 191.0);
  const raw = hex.bary.map((wb, i) => Math.pow(Math.max(wb, 0), 7.0) * mix(1, 0.5 + (h[i] as number), 0.6));
  const sum = (raw[0] as number) + (raw[1] as number) + (raw[2] as number);
  const w = raw.map((x) => x / sum);
  const c = rgb((k) => ((w[0] as number) * hex.texels[0][k] + (w[1] as number) * hex.texels[1][k] + (w[2] as number) * hex.texels[2][k]) / mean[k]);
  return [c[0], c[1], c[2], (w[0] as number) * (h[0] as number) + (w[1] as number) * (h[1] as number) + (w[2] as number) * (h[2] as number)];
}

/** The height-blend stage at one fragment: the field's texel (slope byte, tpi byte, patch byte, each / 255) and the theme's numbers. */
export interface Stage {
  readonly field: Rgb;
  /** LINEAR rgb. */
  readonly rockTone: Rgb;
  readonly hollowTone: Rgb;
  /** `aR`, `aH`, `kH`, `amp`. */
  readonly rockAmp: number;
  readonly hollowAmp: number;
  readonly soften: number;
  readonly amp: number;
  /** The slope exposure ramp's edges, degrees. */
  readonly slopeLo: number;
  readonly slopeHi: number;
}

/** The road's surface weight at one fragment, as `legacy` computes it below (needed earlier under a stage, for the soil's tone). */
function roadCover(s: Sample, u: Knobs, top: number): number {
  if (s.b[1] >= 1.0) return 0.0;
  return u.roadOn * top * (1.0 - smoothstep(0.27, 0.45, s.b[1] + 0.08 * (s.b[3] * 2.0 - 1.0)));
}

/**
 * `terrain2BlendGlsl()` from its prelude to `diffuseColor.rgb *= rlAlbedo * macro`, for one fragment. With `stage`, the node
 * path's height blend between the weights and the road (texture edge on, no joints: arid).
 */
export function legacy(s: Sample, u: Knobs, stage?: Stage): Rgb {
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
  for (let i = 1; i <= 5; i++) {
    slotH.push(stage !== undefined || (atW[i] as number) > 0.0 ? legacyHex(s.hex[i - 1] as Hex, u.mean[i] as Rgb) : skipped);
  }
  // GROUND_BLEND_GLSL's weights and factors.
  const top = step(s.wall, -0.5);
  let w0 = top * s.a[0];
  const w = [0, top * s.a[1] + (1.0 - top) * Math.max(s.wall, 0.0), top * s.a[2], top * s.a[3], top * s.b[0], 0];
  let f = slotH.map((t, i) => rgb((k) => mix(1.0, t[k], u.strength[i] as number)));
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
  // The height blend (design 3.2), on the weights and factors above and the vertex tone.
  let vertexTone: Rgb = s.vertexTone;
  if (stage !== undefined) {
    const clamp01 = (x: number): number => Math.min(Math.max(x, 0.0), 1.0);
    const deg = stage.field[0] * 64.0;
    const t = (stage.field[1] * 255.0 - 128.0) / 127.0;
    const n = stage.field[2];
    const eRaw = clamp01(smoothstep(stage.slopeLo, stage.slopeHi, deg) + 0.6 * smoothstep(0.15, 0.45, t));
    const eP = clamp01(eRaw * (1.0 + 0.5 * (2.0 * n - 1.0)));
    const fRock = f[1] as Rgb;
    const lr = fRock[0] * 0.2126 + fRock[1] * 0.7152 + fRock[2] * 0.0722;
    const e = clamp01(eP + 0.6 * (lr - 1.0) * 4.0 * eP * (1.0 - eP));
    const h = smoothstep(0.12, 0.4, -t) * (1.0 - smoothstep(8.0, 16.0, deg)) * (1.0 - e);
    // Soil is open ground: it is in the soil weight, and it gives rock the same fraction the open weight does.
    const open = (w[0] as number) + (w[5] as number);
    const soil = open + (w[4] as number) + 0.5 * (w[2] as number);
    const mE = stage.amp * e * soil;
    const mH = stage.amp * h * soil;
    const give = stage.amp * e;
    w[1] = (w[1] as number) + give * (open + (w[4] as number) + 0.5 * (w[2] as number));
    w[0] = (w[0] as number) * (1.0 - give);
    w[5] = (w[5] as number) * (1.0 - give);
    w[4] = (w[4] as number) * (1.0 - give);
    w[2] = (w[2] as number) * (1.0 - 0.5 * give);
    // The hollow softens the open slot's texture and the soil's, and no other's.
    f = f.map((x, i) => (i === 0 || i === 5 ? rgb((k) => mix(1.0, x[k], 1.0 - stage.soften * mH)) : x));
    // The soil's tone first, by the soil weight the rock left, less the road; then the hollow over it, then the rock.
    const patched = rgb((k) => mix(s.vertexTone[k], u.soilTone[k], 0.55 * (w[5] as number) * (1.0 - roadCover(s, u, top))));
    const hollowed = rgb((k) => mix(patched[k], stage.hollowTone[k], stage.hollowAmp * mH));
    vertexTone = rgb((k) => mix(hollowed[k], stage.rockTone[k], stage.rockAmp * mE));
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
  let diffuse: Rgb = vertexTone;
  // Under a stage the soil's tone is already in, below the stage's own.
  if (stage === undefined) diffuse = rgb((k) => mix(diffuse[k], u.soilTone[k], 0.55 * (w[5] as number)));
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
