/**
 * Hill read (GH-3055, look 3): a low ridge read as a pale worn top, a darker side turned from the sun and faint pale streaks down the
 * slope. Only the COLOUR of the ground changes: no rock, bush or mesh is added, nothing blocks a path or a view, and the sim never reads
 * any of it (invariant 4). A rock line would read as cover; a tone does not.
 *
 * Why (the lead's ruling, 22 Dec 2026, `docs/art/sheets/gh3055-hill-looks.jpg`): on PR 3040's Mina Sahil I only 2.7% of the pixels moved
 * by more than 8 of 255 with the ridge in view. `relief-read.ts` tints by height against the MAP's median level, which is the wrong
 * reference for a 2 to 6 metre rise on a plain: a ridge on a map whose median is the ridge's own level does not move. This reads the
 * height against THE GROUND NEARBY.
 *
 * **What is baked** (`bakeHillField`, once per surface, on the CPU), two bytes a texel at `HILL_TEXELS_PER_TILE` texels a tile:
 *  - R, PROMINENCE: the surface's level minus its own mean over a `(2 * HILL_RADIUS_TILES + 1)` square (edges replicated), in
 *    `HILL_PROM_SPAN_LEVELS`, signed, 128 = 0. A crest reads high, a bowl low, a plateau's interior and a flat map 0.
 *  - G, STREAK: white noise convolved along the fall line (line-integral convolution through the smoothed level field's gradient), then
 *    stretched to a fixed contrast, 128 = no streak. A streak is a thin line running DOWN the slope, so it follows a curving slope
 *    instead of one world axis. Where there is no gradient the streak is plain noise, and the shader's slope gate hides it.
 * Everything else (the side away from the sun, the slope gate) is read in the fragment from the ground's own normal and the sun.
 *
 * **When it is drawn.** `hillWorthDrawing` is false for a flat map and for gentle swell (no texel above `HILL_MIN_PROMINENCE_LEVELS`), so
 * such a map never gets the texture, the uniforms or the program: its ground compiles exactly as before. That is the rule that keeps a
 * flat map's picture and shader digests where they were.
 *
 * Three-free and pure; the GLSL is generated from the constants, and `hill-read.test.ts` pins the maths.
 */
import { NUMBER_OPS, type Ops } from '../fog-ops';
import type { TerrainSurface } from './surface';

/** Texels per tile of the baked field. 6 keeps a streak about 7 px wide at zoom 1 (a tile is 45 px) and costs 330 KB on a 96 x 96 map. */
export const HILL_TEXELS_PER_TILE = 6;
/** Half-width, in tiles, of the square the "ground nearby" mean is taken over. */
export const HILL_RADIUS_TILES = 6;
/** Prominence, in levels, that reads as full (1.0). A level is 0.766 m, so 2 levels is a 1.5 m rise over its surroundings. */
export const HILL_PROM_SPAN_LEVELS = 2;
/** The smallest prominence, in levels, that makes a map worth the program at all. A 1-level swell never reaches it. */
export const HILL_MIN_PROMINENCE_LEVELS = 0.75;
/** The fall-line convolution's half-length, in texels (about 3 tiles), and its step in texels. */
export const HILL_STREAK_HALF_TEXELS = 20;
export const HILL_STREAK_STEP_TEXELS = 1;
/** Contrast of the streak field: `(v - mean) / (HILL_STREAK_SIGMAS * sigma)` lands in -1..1. */
export const HILL_STREAK_SIGMAS = 2.5;

// -- the look, in shader units. Every one is a LINEAR multiplier or a mix weight. -------------------------------------------------
/** The crest's pale: the albedo mixes this far toward the theme's lit rock tone at full prominence. */
export const HILL_TOP_MIX = 0.35;
/** The prominence (0..1 of the span) where the top starts, and where it is full. */
export const HILL_TOP_LO = 0.2;
export const HILL_TOP_HI = 0.7;
/** The side turned from the sun darkens by `1 - HILL_SHADE`, cooler in blue: linear multipliers at full. */
export const HILL_SHADE: readonly [number, number, number] = [0.8, 0.8, 0.85];
/** Slope (`1 - n.y`, a unit normal's horizontal share) where the shaded side and the streaks start and are full. */
export const HILL_SLOPE_LO = 0.02;
export const HILL_SLOPE_HI = 0.12;
/** How far toward the pale tone a streak pulls the albedo at full strength, and the streak field's stretch before that. */
export const HILL_STREAK_MIX = 0.3;
/** A streak shows only above this `0..1` share of the field (the top 40% of the contrast), so most of a slope stays plain. */
export const HILL_STREAK_FLOOR = 0.6;

/** The program cache key's suffix when the hill read is compiled in. */
export const HILL_KEY_SUFFIX = '-hill';

export type Vec3 = readonly [number, number, number];

export interface HillField {
  /** `width * height * 2` bytes, row 0 first (north), x fastest: R prominence, G streak. */
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** The largest prominence in levels (the gate). */
  readonly maxProminence: number;
}

/** The signature of what the field reads from a surface: its size and the exact bytes of `field` and `lightField` (FNV-1a over their float bits). */
export function hillFieldKey(surface: Pick<TerrainSurface, 'width' | 'height' | 'field' | 'lightField'>): string {
  let h = 0x811c9dc5;
  for (const a of [surface.field, surface.lightField]) {
    const bits = new Uint32Array(a.buffer, a.byteOffset, a.length);
    for (let i = 0; i < bits.length; i++) h = Math.imul(h ^ bits[i], 0x01000193) >>> 0;
  }
  return `${surface.width}x${surface.height}:${h.toString(16)}`;
}

/** A small integer hash to [0, 1): the streak's white noise. Deterministic and map-independent. */
export function hillHash(ix: number, iy: number): number {
  let h = (Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return h / 4294967296;
}

const clampI = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Mean of `field` over a `(2r+1)` square, edges replicated. Separable running sum; a constant field returns itself. */
export function localMean(field: Float32Array, w: number, h: number, r: number): Float32Array {
  const norm = 1 / (2 * r + 1);
  const row = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += field[y * w + clampI(x + k, 0, w - 1)];
      row[y * w + x] = s * norm;
    }
  }
  const out = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += row[clampI(y + k, 0, h - 1) * w + x];
      out[y * w + x] = s * norm;
    }
  }
  return out;
}

/** Bilinear read of a tile-centred field at tile coordinates `(tx, ty)` (a tile centre is at integer + 0.5). */
function sampleTiles(field: Float32Array, w: number, h: number, tx: number, ty: number): number {
  const fx = tx - 0.5;
  const fy = ty - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const ax = fx - x0;
  const ay = fy - y0;
  const x1 = clampI(x0 + 1, 0, w - 1);
  const y1 = clampI(y0 + 1, 0, h - 1);
  const xa = clampI(x0, 0, w - 1);
  const ya = clampI(y0, 0, h - 1);
  const top = field[ya * w + xa] * (1 - ax) + field[ya * w + x1] * ax;
  const bot = field[y1 * w + xa] * (1 - ax) + field[y1 * w + x1] * ax;
  return top * (1 - ay) + bot * ay;
}

/**
 * The prominence of every tile, in levels: the surface's level minus its mean over the ground nearby. Empty for a flat surface.
 * Exported for the tests and the probe.
 */
export function prominenceOfTiles(surface: Pick<TerrainSurface, 'width' | 'height' | 'field' | 'flat'>): Float32Array {
  const { width: w, height: h, field } = surface;
  if (surface.flat || field.length !== w * h) return new Float32Array(0);
  const mean = localMean(field, w, h, HILL_RADIUS_TILES);
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = field[i] - mean[i];
  return out;
}

/** True when the map has a rise worth the program: at least one tile stands `HILL_MIN_PROMINENCE_LEVELS` above its own surroundings. */
export function hillWorthDrawing(prominence: Float32Array): boolean {
  for (let i = 0; i < prominence.length; i++) if (prominence[i] >= HILL_MIN_PROMINENCE_LEVELS) return true;
  return false;
}

/**
 * The baked field for a surface, or null when `hillWorthDrawing` says no (a flat map, gentle swell). The streak is the white noise
 * convolved along the fall line of the SMOOTHED level field (`lightField`: the 5 x 5 box the ground's lighting normals already read, so a
 * one-level stair does not turn the streaks), a box kernel of `HILL_STREAK_HALF_TEXELS` each way in `HILL_STREAK_STEP_TEXELS` steps.
 */
export function bakeHillField(surface: Pick<TerrainSurface, 'width' | 'height' | 'field' | 'lightField' | 'flat'>): HillField | null {
  const prom = prominenceOfTiles(surface);
  if (prom.length === 0 || !hillWorthDrawing(prom)) return null;
  const { width: tw, height: th, lightField } = surface;
  const k = HILL_TEXELS_PER_TILE;
  const w = tw * k;
  const h = th * k;
  const n = w * h;
  let maxProm = 0;
  for (let i = 0; i < prom.length; i++) if (prom[i] > maxProm) maxProm = prom[i];

  // Per texel: prominence, and the unit fall line (downhill) from the smoothed field's gradient over +-0.5 tile.
  const promTex = new Float32Array(n);
  const dirX = new Float32Array(n);
  const dirY = new Float32Array(n);
  const slopeSrc = lightField.length === tw * th ? lightField : surface.field;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tx = (x + 0.5) / k;
      const ty = (y + 0.5) / k;
      const i = y * w + x;
      promTex[i] = sampleTiles(prom, tw, th, tx, ty);
      const gx = sampleTiles(slopeSrc, tw, th, tx + 0.5, ty) - sampleTiles(slopeSrc, tw, th, tx - 0.5, ty);
      const gy = sampleTiles(slopeSrc, tw, th, tx, ty + 0.5) - sampleTiles(slopeSrc, tw, th, tx, ty - 0.5);
      const m = Math.hypot(gx, gy);
      if (m > 1e-4) {
        dirX[i] = -gx / m;
        dirY[i] = -gy / m;
      }
    }
  }

  // White noise, then the convolution along the fall line (both ways), box kernel.
  const noise = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) noise[y * w + x] = hillHash(x, y);
  const streak = new Float32Array(n);
  const steps = Math.round(HILL_STREAK_HALF_TEXELS / HILL_STREAK_STEP_TEXELS);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let sum = noise[i];
      let count = 1;
      for (let sign = 1; sign >= -1; sign -= 2) {
        let px = x + 0.5;
        let py = y + 0.5;
        for (let s = 0; s < steps; s++) {
          const ix = clampI(Math.floor(px), 0, w - 1);
          const iy = clampI(Math.floor(py), 0, h - 1);
          const j = iy * w + ix;
          const dx = dirX[j];
          const dy = dirY[j];
          if (dx === 0 && dy === 0) break;
          px += sign * dx * HILL_STREAK_STEP_TEXELS;
          py += sign * dy * HILL_STREAK_STEP_TEXELS;
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          sum += noise[Math.floor(py) * w + Math.floor(px)];
          count++;
        }
      }
      streak[i] = sum / count;
    }
  }
  // Fixed contrast: the mean and spread of the whole field, so the streak amplitude does not depend on the map's size.
  let mean = 0;
  for (let i = 0; i < n; i++) mean += streak[i];
  mean /= n;
  let varSum = 0;
  for (let i = 0; i < n; i++) varSum += (streak[i] - mean) * (streak[i] - mean);
  const sigma = Math.sqrt(varSum / n) || 1;

  const data = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    const p = Math.max(-1, Math.min(1, promTex[i] / HILL_PROM_SPAN_LEVELS));
    const s = Math.max(-1, Math.min(1, (streak[i] - mean) / (HILL_STREAK_SIGMAS * sigma)));
    data[i * 2] = Math.round(128 + p * 127);
    data[i * 2 + 1] = Math.round(128 + s * 127);
  }
  return { data, width: w, height: h, maxProminence: maxProm };
}

// -- the shader's scalar parts, once against `Ops<T>` (the node twin hands it `Ops<Node>`, the legacy export runs it on numbers) -------

/** `smoothstep(lo, hi, x)` with literal edges. */
const ss = <T>(o: Ops<T>, lo: number, hi: number, x: T): T => o.smoothstep(o.lit(lo), o.lit(hi), x);

/**
 * The three weights of the look at one fragment, from the byte pair read from the field (`prom01`, `streak01`, both 0..1), the unit
 * ground normal's horizontal part `(nx, nz)` and `ny`, and the sun's horizontal unit direction `(sx, sz)` (toward the sun).
 *  - `top`:   the pale worn top, 0..1 (rises over `HILL_TOP_LO..HILL_TOP_HI` of the prominence span);
 *  - `shade`: the darker side, 0..1: steep enough, turned from the sun, and not already the top;
 *  - `streak`: the pale streak, 0..1: steep enough, over the contrast floor, and not the top.
 */
export function hillWeightsOps<T>(
  o: Ops<T>,
  prom01: T,
  streak01: T,
  nx: T,
  ny: T,
  nz: T,
  sx: T,
  sz: T
): { readonly top: T; readonly shade: T; readonly streak: T } {
  const promS = o.sub(o.mul(prom01, o.lit(2)), o.lit(1));
  const top = ss(o, HILL_TOP_LO, HILL_TOP_HI, promS);
  const slope = o.sub(o.lit(1), ny);
  const steep = ss(o, HILL_SLOPE_LO, HILL_SLOPE_HI, slope);
  const hLen = o.max(o.sqrt(o.add(o.mul(nx, nx), o.mul(nz, nz))), o.lit(1e-4));
  // +1 on the side facing away from the sun, -1 on the side facing it.
  const away = o.clamp(o.sub(o.lit(0), o.div(o.add(o.mul(nx, sx), o.mul(nz, sz)), hLen)), 0, 1);
  const notTop = o.sub(o.lit(1), top);
  const shade = o.mul(o.mul(steep, away), notTop);
  const streakS = o.sub(o.mul(streak01, o.lit(2)), o.lit(1));
  const streak = o.mul(o.mul(steep, notTop), ss(o, HILL_STREAK_FLOOR * 2 - 1, 1, streakS));
  return { top, shade, streak };
}

/** `hillWeightsOps` on numbers (the tests' and the probe's reading of what the GLSL computes). */
export function hillWeights(
  prom01: number,
  streak01: number,
  n: Vec3,
  sunXZ: readonly [number, number]
): { top: number; shade: number; streak: number } {
  return hillWeightsOps(NUMBER_OPS, prom01, streak01, n[0], n[1], n[2], sunXZ[0], sunXZ[1]);
}

/** The horizontal unit direction toward the sun for the uniform (`[0, 0]` for a sun straight overhead). */
export function sunHorizontal(direction: Vec3): [number, number] {
  const h = Math.hypot(direction[0], direction[2]);
  return h < 1e-6 ? [0, 0] : [direction[0] / h, direction[2] / h];
}

const f = (v: number): string => v.toFixed(5);
const v3 = (v: Vec3): string => `vec3(${f(v[0])}, ${f(v[1])}, ${f(v[2])})`;

/** The fragment uniforms. Spliced only into a program built with the hill read on. */
export const HILL_FRAGMENT_GLSL = /* glsl */ `
uniform sampler2D uHillField;
uniform vec3 uHillTone;
uniform vec2 uHillSunXZ;
uniform float uHillAmp;
`;

/**
 * Multiplies the albedo on ground TOPS (`rlTop`), after the relief read's own tint. `uHillMapSize` is the ground's `uMapSize`
 * (world units across the map), so `vRlWorldXZ / uMapSize` is the same 0..1 the control map reads.
 */
export const HILL_ALBEDO_GLSL = /* glsl */ `
{ vec2 hlF = texture2D(uHillField, vRlWorldXZ / uMapSize).rg;
  vec3 hlN = normalize(vRlWorldN);
  float hlProm = hlF.r * 2.0 - 1.0;
  float hlTop = smoothstep(${f(HILL_TOP_LO)}, ${f(HILL_TOP_HI)}, hlProm);
  float hlSteep = smoothstep(${f(HILL_SLOPE_LO)}, ${f(HILL_SLOPE_HI)}, 1.0 - hlN.y);
  float hlAway = clamp(-dot(hlN.xz, uHillSunXZ) / max(length(hlN.xz), 1e-4), 0.0, 1.0);
  float hlNotTop = 1.0 - hlTop;
  float hlShade = hlSteep * hlAway * hlNotTop;
  float hlStreak = hlSteep * hlNotTop * smoothstep(${f(HILL_STREAK_FLOOR * 2 - 1)}, 1.0, hlF.g * 2.0 - 1.0);
  vec3 hlCol = diffuseColor.rgb;
  hlCol = mix(hlCol, uHillTone, hlTop * ${f(HILL_TOP_MIX)} * uHillAmp);
  hlCol = mix(hlCol, hlCol * ${v3(HILL_SHADE)}, hlShade * uHillAmp);
  hlCol = mix(hlCol, uHillTone, hlStreak * ${f(HILL_STREAK_MIX)} * uHillAmp);
  diffuseColor.rgb = mix(diffuseColor.rgb, hlCol, rlTop); }
`;
