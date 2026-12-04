// The unit value gate's maths (GH-2048, A1 of the commercial-readiness plan): the pure half. THREE-FREE and browser-free:
// every function takes plain arrays (8-bit RGBA frames, masks, numbers), so a test drives it with literals and the harness
// (`value-census.ts`) feeds it screenshots. The definitions are the spec's sections 2 and 4
// (docs/superpowers/specs/2026-12-04-unit-value-gate-design.md); two builders reading it cannot differ.
//
// What it answers. At the default zoom, how far does each unit stand from the ground under it in LUMINANCE, in the final
// frame (sun, shadows, tone mapper and fog all in)? Weber contrast: |Y_unit - Y_ground| / Y_ground, on linear luminance.
//
// The A/B (no segmentation). Arm A is the frame with units, arm B the same frozen frame with the `units` layer hidden. The
// UNIT MASK is where they differ by more than MASK_THRESHOLD of 255 in any channel. The sun shadow is disabled in BOTH arms
// for the body reading (the harness's job: a held toggle), so the mask is the body and nothing else; a second frame with
// the shadow on reports the shadow separately (`readShadow`).
//
// The ground reference is an ANNULUS of arm B around the unit: the mask is first dilated by MASK_JOIN_PX (so a squad's
// figures, and the gaps between a vehicle's parts, read as one body), the annulus starts ANNULUS_GUARD_PX outside that
// dilation (the edge's antialias and the contact shade are not ground) and runs to ANNULUS_REACH_PX beyond it, with every
// pixel of ANY unit's mask removed (another unit's body is not this unit's ground).
//
// Dilation is by a SQUARE (Chebyshev) structuring element, on purpose: it is separable, and two dilations compose exactly
// (D3 then D3 is D6), so "dilated by 3 px, then 3 px outside it" has one exact pixel set a literal can pin. A disc would
// make the annulus depend on how a lattice rounds a circle. Reading note for the spec's sentence "from 3 px outside the
// mask's dilation by 3 px to 12 px beyond it": both the 3 and the 12 are measured from the DILATED mask, so the annulus
// is the ring between square radius 3+3 = 6 and 3+12 = 15 around the raw mask.
//
// The labels. LOW below PROVISIONAL_LOW_BELOW (0.15) and OK from PROVISIONAL_OK_FROM (0.25) are the `rts-art-direction`
// skill's estimate of the value budget ("15 to 25% in linear luminance, on at least the top surface or the outline"), an
// inference with no sourced rule. They are a PRINT label only. No bar is a gate until the lead sets one from the first table.

import { deltaE2000 } from '../delta-e2000';

/** An 8-bit RGBA frame, row-major, `data.length === width * height * 4`. */
export interface Frame {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

/** A pixel differs between the arms when any channel moves by MORE than this (of 255). */
export const MASK_THRESHOLD = 2;
/** The mask is dilated by this much before the annulus is cut (px, square). */
export const MASK_JOIN_PX = 3;
/** The annulus starts this far outside the dilated mask (px, square). */
export const ANNULUS_GUARD_PX = 3;
/** The annulus ends this far outside the dilated mask (px, square). */
export const ANNULUS_REACH_PX = 12;
/** SRGB-decoded relative luminance weights (Rec. 709 primaries). */
export const LUMA_R = 0.2126;
export const LUMA_G = 0.7152;
export const LUMA_B = 0.0722;
/** `V_top` reads this percentile of the unit's luminance (the brightest tenth: the sun-lit top). */
export const TOP_PERCENTILE = 0.9;
/** The skill's estimate, labels only. */
export const PROVISIONAL_LOW_BELOW = 0.15;
export const PROVISIONAL_OK_FROM = 0.25;

export type ValueLabel = 'LOW' | 'MID' | 'OK';
/** Which reading a cell is labelled on: the body's mean, or the better of the body's mean and the sun-lit top. */
export type LabelBasis = 'body' | 'best';

const LINEAR: Float64Array = (() => {
  const t = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    t[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return t;
})();

/** An 8-bit sRGB channel to linear light, 0..1. */
export function srgbToLinear8(v: number): number {
  return LINEAR[Math.max(0, Math.min(255, Math.round(v)))];
}

/** Relative luminance Y (0..1) of an 8-bit sRGB pixel, decoded to linear first. */
export function luminance8(r: number, g: number, b: number): number {
  return LUMA_R * srgbToLinear8(r) + LUMA_G * srgbToLinear8(g) + LUMA_B * srgbToLinear8(b);
}

function sameSize(a: Frame, b: Frame, what: string): void {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`${what}: frames differ in size (${a.width}x${a.height} against ${b.width}x${b.height})`);
  }
  if (a.data.length !== a.width * a.height * 4 || b.data.length !== b.width * b.height * 4) {
    throw new Error(`${what}: a frame's data is not width*height*4 bytes`);
  }
}

/** 1 where `a` and `b` differ by MORE than `threshold` in any of R, G, B (alpha is not read). */
export function unitMask(a: Frame, b: Frame, threshold: number = MASK_THRESHOLD): Uint8Array {
  sameSize(a, b, 'unitMask');
  const n = a.width * a.height;
  const out = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (
      Math.abs(a.data[i] - b.data[i]) > threshold ||
      Math.abs(a.data[i + 1] - b.data[i + 1]) > threshold ||
      Math.abs(a.data[i + 2] - b.data[i + 2]) > threshold
    ) {
      out[p] = 1;
    }
  }
  return out;
}

/** Square (Chebyshev) dilation of a 0/1 mask by `radius` px: a pixel is set when any mask pixel is within `radius` in both axes. */
export function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (mask.length !== width * height) throw new Error('dilate: mask length is not width*height');
  if (!Number.isInteger(radius) || radius < 0) throw new Error(`dilate: radius ${radius} is not a non-negative integer`);
  if (radius === 0) return Uint8Array.from(mask);
  const rows = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] === 0) continue;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let k = x0; k <= x1; k++) rows[y * width + k] = 1;
    }
  }
  const out = new Uint8Array(mask.length);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (rows[y * width + x] === 0) continue;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      for (let k = y0; k <= y1; k++) out[k * width + x] = 1;
    }
  }
  return out;
}

export interface AnnulusSpec {
  /** The mask's own dilation before the ring is cut. */
  join: number;
  /** Where the ring starts, outside that dilation. */
  guard: number;
  /** Where the ring ends, outside that dilation. */
  reach: number;
}
export const DEFAULT_ANNULUS: AnnulusSpec = { join: MASK_JOIN_PX, guard: ANNULUS_GUARD_PX, reach: ANNULUS_REACH_PX };

/**
 * The ground reference for ONE unit: the ring around `own` (that unit's mask pixels), cut from the dilation of the mask, and
 * with every pixel of `allMasks` (the union of EVERY unit's mask, this one's included) removed.
 */
export function annulusOf(own: Uint8Array, allMasks: Uint8Array, width: number, height: number, spec: AnnulusSpec = DEFAULT_ANNULUS): Uint8Array {
  if (allMasks.length !== own.length) throw new Error('annulusOf: the two masks differ in length');
  const joined = dilate(own, width, height, spec.join);
  const inner = dilate(joined, width, height, spec.guard);
  const outer = dilate(joined, width, height, spec.reach);
  const out = new Uint8Array(own.length);
  for (let p = 0; p < out.length; p++) {
    if (outer[p] === 1 && inner[p] === 0 && allMasks[p] === 0) out[p] = 1;
  }
  return out;
}

export interface Anchor {
  readonly x: number;
  readonly y: number;
}

/**
 * Which unit each mask pixel belongs to: the NEAREST anchor (a unit's projected body point), when it is within that anchor's
 * reach (`reachPx` is one radius for all, or one per anchor: a tank reaches further than a rifleman); -1 for a mask pixel no
 * anchor claims. Units are placed several tiles apart, so the nearest anchor is never ambiguous.
 */
export function ownersOf(mask: Uint8Array, width: number, height: number, anchors: readonly Anchor[], reachPx: number | readonly number[]): Int32Array {
  if (mask.length !== width * height) throw new Error('ownersOf: mask length is not width*height');
  if (typeof reachPx !== 'number' && reachPx.length !== anchors.length) throw new Error('ownersOf: one reach per anchor, or one for all');
  const out = new Int32Array(mask.length).fill(-1);
  for (let p = 0; p < mask.length; p++) {
    if (mask[p] === 0) continue;
    const x = p % width;
    const y = (p - x) / width;
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < anchors.length; k++) {
      const dx = x - anchors[k].x;
      const dy = y - anchors[k].y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best < 0) continue;
    const r = typeof reachPx === 'number' ? reachPx : reachPx[best];
    if (bestD <= r * r) out[p] = best;
  }
  return out;
}

/** The pixels of `owners` that belong to unit `k`, as a 0/1 mask. */
export function ownMask(owners: Int32Array, k: number): Uint8Array {
  const out = new Uint8Array(owners.length);
  for (let p = 0; p < owners.length; p++) if (owners[p] === k) out[p] = 1;
  return out;
}

/** The p-th percentile by the nearest-rank rule: the value at rank ceil(p*n) of the ascending sort. NaN for no values. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  if (!(p > 0 && p <= 1)) throw new Error(`percentile: p ${p} is not in (0, 1]`);
  const sorted = Float64Array.from(values).sort();
  const rank = Math.max(1, Math.ceil(p * sorted.length - 1e-9));
  return sorted[Math.min(sorted.length, rank) - 1];
}

/** Two luminances closer than this are the same one (a mean of four equal pixels and a mean of four hundred differ in the last bits). */
export const LUMA_EPS = 1e-9;

/** Weber contrast of a luminance against a ground luminance. A black ground reads 0 against black and Infinity against anything else. */
export function weber(y: number, yGround: number): number {
  if (Math.abs(y - yGround) <= LUMA_EPS) return 0;
  if (yGround <= 0) return Number.POSITIVE_INFINITY;
  return Math.abs(y - yGround) / yGround;
}

function signOf(y: number, yGround: number): -1 | 0 | 1 {
  return Math.abs(y - yGround) <= LUMA_EPS ? 0 : y > yGround ? 1 : -1;
}

export type Rgb = readonly [number, number, number];

export interface UnitReading {
  /** Unit pixels read, and annulus pixels read. */
  unitPx: number;
  groundPx: number;
  /** Mean luminance of the unit, its p90, and the annulus's mean (all linear Y, 0..1). */
  yUnit: number;
  yTop: number;
  yGround: number;
  vBody: number;
  vTop: number;
  /** +1 the unit is lighter than the ground (by its mean), -1 darker, 0 equal. */
  sign: -1 | 0 | 1;
  /** Mean LINEAR RGB of the unit and of its ground. */
  unitRgb: Rgb;
  groundRgb: Rgb;
  /** CIEDE2000 between the two means. */
  deltaE: number;
}

function meanRgbOf(frame: Frame, mask: Uint8Array): { rgb: Rgb; ys: number[] } {
  let r = 0;
  let g = 0;
  let b = 0;
  const ys: number[] = [];
  for (let p = 0; p < mask.length; p++) {
    if (mask[p] === 0) continue;
    const i = p * 4;
    const lr = srgbToLinear8(frame.data[i]);
    const lg = srgbToLinear8(frame.data[i + 1]);
    const lb = srgbToLinear8(frame.data[i + 2]);
    r += lr;
    g += lg;
    b += lb;
    ys.push(LUMA_R * lr + LUMA_G * lg + LUMA_B * lb);
  }
  const n = ys.length;
  return { rgb: n === 0 ? [0, 0, 0] : [r / n, g / n, b / n], ys };
}

/**
 * One unit's reading. `body` is the frame the unit's pixels are read from (units drawn, shadow OFF), `ground` the frame its
 * annulus is read from (units hidden), `own` the unit's mask pixels, `allMasks` every unit's. Null when the unit has no
 * pixels or the annulus is empty (the caller reports a missing read, never a number).
 */
export function readUnit(body: Frame, ground: Frame, own: Uint8Array, allMasks: Uint8Array, spec: AnnulusSpec = DEFAULT_ANNULUS): UnitReading | null {
  sameSize(body, ground, 'readUnit');
  const ring = annulusOf(own, allMasks, body.width, body.height, spec);
  const u = meanRgbOf(body, own);
  const g = meanRgbOf(ground, ring);
  if (u.ys.length === 0 || g.ys.length === 0) return null;
  const yUnit = u.ys.reduce((s, v) => s + v, 0) / u.ys.length;
  const yGround = g.ys.reduce((s, v) => s + v, 0) / g.ys.length;
  const yTop = percentile(u.ys, TOP_PERCENTILE);
  return {
    unitPx: u.ys.length,
    groundPx: g.ys.length,
    yUnit,
    yTop,
    yGround,
    vBody: weber(yUnit, yGround),
    vTop: weber(yTop, yGround),
    sign: signOf(yUnit, yGround),
    unitRgb: u.rgb,
    groundRgb: g.rgb,
    deltaE: deltaE2000(u.rgb, g.rgb),
  };
}

export interface ShadowReading {
  shadowPx: number;
  /** Mean luminance of the unit's shadow pixels (read from the shadow-ON frame) against the annulus's. */
  yShadow: number;
  /** Weber contrast of the shadow against the ground. */
  vShadow: number;
  /** -1 the shadow is darker than the ground (the usual case), +1 lighter. */
  sign: -1 | 0 | 1;
}

/**
 * The shadow's own contrast. Shadow pixels are where the shadow-ON frame differs from the shadow-OFF frame (same units, same
 * frozen frame), minus every unit's body mask, and within `ownReach` px of the unit (a square dilation of its own mask).
 * Null when it casts none the harness can read (the caller prints a dash, not 0).
 */
export function readShadow(
  shadowOn: Frame,
  shadowOff: Frame,
  own: Uint8Array,
  allMasks: Uint8Array,
  yGround: number,
  ownReach: number,
  threshold: number = MASK_THRESHOLD
): ShadowReading | null {
  sameSize(shadowOn, shadowOff, 'readShadow');
  const diff = unitMask(shadowOn, shadowOff, threshold);
  const near = dilate(own, shadowOn.width, shadowOn.height, ownReach);
  const px = new Uint8Array(diff.length);
  for (let p = 0; p < px.length; p++) if (diff[p] === 1 && near[p] === 1 && allMasks[p] === 0) px[p] = 1;
  const s = meanRgbOf(shadowOn, px);
  if (s.ys.length === 0) return null;
  const yShadow = s.ys.reduce((a, v) => a + v, 0) / s.ys.length;
  return { shadowPx: s.ys.length, yShadow, vShadow: weber(yShadow, yGround), sign: signOf(yShadow, yGround) };
}

export interface CellInput {
  /** Units drawn, sun shadow OFF. */
  body: Frame;
  /** Units hidden (the same frozen frame, shadow off): the ground. */
  ground: Frame;
  /** Units drawn, sun shadow ON. */
  shadowOn: Frame;
  /**
   * The frame the unit MASK is cut from, against `ground`; absent, `body`. Only the constructed failing input sets it: a unit
   * tinted to its ground's value differs from the ground by under the threshold almost everywhere, so cut from its own frame the
   * mask vanishes and the unit reads as "no pixels" instead of as no contrast. The harness cuts the mask from the UNTINTED body.
   */
  maskFrom?: Frame;
  /** Each unit's projected body point, in the frames' pixels, and the radius within which a mask pixel is its. */
  anchors: readonly Anchor[];
  reachPx: number | readonly number[];
  /** How far from a unit's own mask a shadow pixel is still its shadow. */
  shadowReachPx: number;
  spec?: AnnulusSpec;
}

export interface CellReading {
  body: UnitReading | null;
  shadow: ShadowReading | null;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function cropFrame(f: Frame, b: Box): Frame {
  const w = b.x1 - b.x0 + 1;
  const h = b.y1 - b.y0 + 1;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const src = ((b.y0 + y) * f.width + b.x0) * 4;
    for (let i = 0; i < w * 4; i++) data[y * w * 4 + i] = f.data[src + i];
  }
  return { width: w, height: h, data };
}

function cropMask(m: Uint8Array, width: number, b: Box): Uint8Array {
  const w = b.x1 - b.x0 + 1;
  const h = b.y1 - b.y0 + 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = m[(b.y0 + y) * width + b.x0 + x];
  return out;
}

/**
 * Every unit of one frame. The BODY reading is taken from `body` and `ground` alone; `shadowOn` is read only for the shadow.
 * (The shadow-not-disabled failure is feeding the shadow-ON frame in as `body`: the shadow joins the mask, darkens the unit's
 * mean, and the body reads too high.) Each unit is read on a crop of the frames around its own mask, padded past everything
 * the reading reaches, so a 2880x1800 frame costs one full-frame pass for the mask and small passes after.
 */
export function measureFrame(input: CellInput): CellReading[] {
  const { body, ground, shadowOn, anchors, reachPx, shadowReachPx } = input;
  const spec = input.spec ?? DEFAULT_ANNULUS;
  const mask = unitMask(input.maskFrom ?? body, ground);
  const owners = ownersOf(mask, body.width, body.height, anchors, reachPx);
  const boxes: (Box | null)[] = anchors.map(() => null);
  for (let p = 0; p < owners.length; p++) {
    const k = owners[p];
    if (k < 0) continue;
    const x = p % body.width;
    const y = (p - x) / body.width;
    const b = boxes[k];
    if (b === null) boxes[k] = { x0: x, y0: y, x1: x, y1: y };
    else {
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
    }
  }
  const pad = Math.max(spec.join + spec.reach, shadowReachPx) + 1;
  const out: CellReading[] = [];
  for (let k = 0; k < anchors.length; k++) {
    const raw = boxes[k];
    if (raw === null) {
      out.push({ body: null, shadow: null });
      continue;
    }
    const box: Box = {
      x0: Math.max(0, raw.x0 - pad),
      y0: Math.max(0, raw.y0 - pad),
      x1: Math.min(body.width - 1, raw.x1 + pad),
      y1: Math.min(body.height - 1, raw.y1 + pad),
    };
    const cBody = cropFrame(body, box);
    const cGround = cropFrame(ground, box);
    const cMask = cropMask(mask, body.width, box);
    const cOwn = cropMask(ownMask(owners, k), body.width, box);
    const reading = readUnit(cBody, cGround, cOwn, cMask, spec);
    const shadow = reading === null ? null : readShadow(cropFrame(shadowOn, box), cBody, cOwn, cMask, reading.yGround, shadowReachPx);
    out.push({ body: reading, shadow });
  }
  return out;
}

/** The value a cell is labelled on: the body's mean, or (`best`) the larger of it and the sun-lit top. */
export function cellValue(r: Pick<UnitReading, 'vBody' | 'vTop'>, basis: LabelBasis): number {
  return basis === 'best' ? Math.max(r.vBody, r.vTop) : r.vBody;
}

export interface Bars {
  lowBelow: number;
  okFrom: number;
}
export const PROVISIONAL_BARS: Bars = { lowBelow: PROVISIONAL_LOW_BELOW, okFrom: PROVISIONAL_OK_FROM };

/** A print label. A non-finite value is LOW: nothing here lets a reading that is not a number pass. */
export function classify(v: number, bars: Bars = PROVISIONAL_BARS): ValueLabel {
  if (!Number.isFinite(v)) return 'LOW';
  if (v < bars.lowBelow) return 'LOW';
  if (v >= bars.okFrom) return 'OK';
  return 'MID';
}

/** The bars for a run: `--bar` replaces the LOW edge, and OK never starts below it. */
export function barsFor(bar: number | null): Bars {
  if (bar === null) return PROVISIONAL_BARS;
  return { lowBelow: bar, okFrom: Math.max(PROVISIONAL_OK_FROM, bar) };
}

/**
 * The next tint level for the constructed failing input (`ThreeRenderer.debugTintUnits`): scale the level by how far the
 * unit's rendered luminance is from its ground's. The tone mapper compresses (rendered Y rises more slowly than the level),
 * so one step under-corrects and the loop converges geometrically. Clamped to a factor of 4 a step so a black read cannot
 * throw the level to infinity.
 */
export function nextTintLevel(level: number, yUnit: number, yGround: number): number {
  if (!(yUnit > 0)) return Math.min(1, Math.max(level * 4, 1e-4));
  return Math.min(1, Math.max(1e-6, level * Math.min(4, Math.max(0.25, yGround / yUnit))));
}
