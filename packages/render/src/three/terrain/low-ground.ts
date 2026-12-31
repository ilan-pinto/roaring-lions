/**
 * GH-3394: where a wadi's gravel and a salt flat's crust lie. The two bytes of the land field (`land-field.ts`, `uLand`) that the
 * coastal plain gives to field soil (R) and dust (G) are given to the map's own LOW GROUND here, so the ground program does not
 * change: only the layout and the tones the app hands over do.
 *
 *   'gravel'  the stream bed is the LOWEST level alone. G is its pale silt: full in three channels that wind and cross, a quarter of
 *             it on the gravel bars they leave between them (long lenses along the flow, Nahal Paran), which are drawn by their
 *             stones (`low-marks.ts`) and not by a paint. R is a thin, broken line of darker soil along the drop of both banks.
 *   'basalt'  the salt flat's layout on the LOWEST level alone (GH-3395): R a basalt desert's pale mudflat (qa'), G the ring
 *             round it. The flat is smooth, with no crack lines; the black stones are marks (`low-marks.ts`).
 *   'salt'    R the pale crust, in the middle of the low ground and in a few pans on the plain; G the damp rim round each
 *             (Sebkha Rharra: a pale crust inside a dark ring).
 *
 * LOW GROUND is a tile at most `LOW_LEVELS` above the map's lowest (a wadi's bed and a basalt desert's mudflat: `BED_LEVELS`). It is read from the elevation grid and from nothing else: no
 * map id, no zone, no marker. A map with no grid, or a level one, has none.
 *
 * NOTHING HERE MAY READ AS COVER, and cover must go on reading as itself. The ground program draws R on open ground only. It draws
 * G wherever the byte is, so G fades out towards a cover tile's middle (`openShares`). Neither adds a
 * shape, and the loose stone groups of a land map are left out (`decor-place.ts`). Presentation only: the sim never reads it.
 */
import { boxBlur, fbm2 } from './noise';
import type { TerrainInput } from './types';

export type LowGround = 'gravel' | 'salt' | 'basalt';

/** Tiles this many levels above the map's lowest are still low ground: a salt flat's floor and its first bench. */
export const LOW_LEVELS = 1;
/** A wadi's bed is the lowest level alone: with its first bench it is wider than the play view and reads as no shape at all. */
export const BED_LEVELS = 0;
/** A tile this many levels above the lowest is HIGH: a bluff's top or a tell. Neither layer climbs one, and no bank shrub stands on
 *  one, wherever the wandering edge runs or a pan lies. */
export const HIGH_LEVELS = 3;
/** High ground pushes the shore back this many tiles where it is highest, fading over `HIGH_BLUR` tiles round it, so a tell in the
 *  crust gets its own damp rim and not a cut edge. */
export const HIGH_PUSH = 7;
export const HIGH_BLUR = 2;
/** How far, in tiles, the distance to the bank is counted. */
export const LOW_REACH = 8;
/** The bank's drawn line wanders this far, in tiles, on a noise of `LOW_WANDER_TILES` a cycle: the grid's edge is a staircase. */
export const LOW_WANDER = 0.9;
export const LOW_WANDER_TILES = 5;
/** How wide the damp ground's edge is on a salt flat, in tiles. */
export const LOW_EDGE_TILES = 1.6;
/** The bed's own edge is cut, not faded: the silt is full this far inside it. */
export const BED_EDGE_TILES = 0.3;
/** The soil line along the bank's drop: from `BANK_OUT` tiles outside the bed's edge up to it. It breaks where a noise of
 *  `BANK_GAP_TILES` a cycle falls under `BANK_GAP`. */
export const BANK_OUT = 0.5;
export const BANK_GAP_TILES = 4;
export const BANK_GAP = -0.18;
/** Three channels. Each winds across the bed on a noise of `CHANNEL_TILES` a cycle along it, `CHANNEL_SWING` half widths of the bed
 *  about its own line (`CHANNEL_LINES`, in half widths), so they part and meet; a channel is `CHANNEL_HALF` tiles from its middle. */
export const CHANNEL_LINES: readonly number[] = [-0.6, 0.05, 0.6];
export const CHANNEL_TILES = 11;
export const CHANNEL_SWING = 1.5;
/** On a bed wider than this many tiles to a side the channels swing no further, so a bar stays longer than it is wide. */
export const CHANNEL_SWING_MAX = 4;
export const CHANNEL_HALF = 0.62;
/** What a bar keeps of the bed's silt. */
export const BAR_SILT = 0.25;
/** Crust: from this far inside the low ground, full `CRUST_EDGE` further in. The rim between is damp. */
export const CRUST_IN = 0.9;
export const CRUST_EDGE = 1.1;
/** Pans on the plain: a noise of `PAN_TILES` a cycle over `PAN_LO`, counted as tiles inside at `PAN_SLOPE` a unit. */
export const PAN_TILES = 15;
export const PAN_LO = 0.19;
export const PAN_SLOPE = 11;

const SEED_WANDER = 3301;
const SEED_CHANNEL = 3307;
const SEED_GAP = 3313;
const SEED_FRAY = 3323;
const SEED_PAN = 3319;

const smoothstep = (lo: number, hi: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/** What the layout needs of a map, worked out once. `inside` is each tile's distance to the bank, over 0 in the low ground. */
export interface LowGroundPlan {
  readonly inside: Float32Array;
  /** 1 on a high tile (`HIGH_LEVELS`), else 0, and the same blurred by `HIGH_BLUR`. */
  readonly high: Float32Array;
  readonly near: Float32Array;
  /** The bed's own direction, a unit vector: the axis its tiles lie along. */
  readonly along: readonly [number, number];
  /** The bed's middle line and half width, one value to a tile along the axis from `from`: `[tiles across, tiles]`. */
  readonly flow: { readonly from: number; readonly middle: Float32Array; readonly half: Float32Array };
  readonly any: boolean;
}

/** 1 on every low tile. All 0 where the map has no elevation grid or is level. */
export function lowTiles(input: Pick<TerrainInput, 'width' | 'height' | 'elevation'>, levels: number = LOW_LEVELS): Uint8Array {
  const out = new Uint8Array(input.width * input.height);
  const e = input.elevation;
  if (e === null) return out;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of e) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (hi - lo <= levels) return out;
  for (let t = 0; t < out.length; t++) out[t] = (e[t] as number) <= lo + levels ? 1 : 0;
  return out;
}

export function lowGroundPlan(input: Pick<TerrainInput, 'width' | 'height' | 'elevation'>, levels: number = LOW_LEVELS): LowGroundPlan {
  const { width, height } = input;
  const low = lowTiles(input, levels);
  const raw = new Float32Array(width * height);
  let n = 0;
  let mx = 0;
  let my = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      const own = low[t] as number;
      if (own === 1) {
        n++;
        mx += x;
        my += y;
      }
      let best = LOW_REACH;
      for (let dy = -LOW_REACH; dy <= LOW_REACH; dy++) {
        for (let dx = -LOW_REACH; dx <= LOW_REACH; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || low[ny * width + nx] === own) continue;
          best = Math.min(best, Math.hypot(dx, dy) - 0.5);
        }
      }
      raw[t] = own === 1 ? best : -best;
    }
  }
  mx /= Math.max(1, n);
  my /= Math.max(1, n);
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let t = 0; t < low.length; t++) {
    if (low[t] === 0) continue;
    const dx = (t % width) - mx;
    const dy = Math.floor(t / width) - my;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const turn = 0.5 * Math.atan2(2 * xy, xx - yy);
  // A 3 x 3 mean takes the staircase out of the bank.
  const inside = new Float32Array(raw.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          sum += raw[ny * width + nx] as number;
          k++;
        }
      }
      inside[y * width + x] = sum / k;
    }
  }
  const high = new Float32Array(raw.length);
  if (n > 0 && input.elevation !== null) {
    const lowest = input.elevation.reduce((a, b) => Math.min(a, b));
    for (let t = 0; t < high.length; t++) high[t] = (input.elevation[t] as number) >= lowest + HIGH_LEVELS ? 1 : 0;
  }
  const along = [Math.cos(turn), Math.sin(turn)] as const;
  return { inside, high, near: boxBlur(high, width, height, HIGH_BLUR), along, flow: flowLine(low, width, height, along), any: n > 0 };
}

/** The bed's middle and half width along its axis. A bin with no low tile takes the last one's; both are then smoothed. */
function flowLine(low: Uint8Array, width: number, height: number, [ax, az]: readonly [number, number]): LowGroundPlan['flow'] {
  const corners = [0, width * ax, height * az, width * ax + height * az];
  const from = Math.floor(Math.min(...corners));
  const bins = Math.ceil(Math.max(...corners)) - from + 1;
  const sum = new Float32Array(bins);
  const sq = new Float32Array(bins);
  const count = new Float32Array(bins);
  for (let t = 0; t < low.length; t++) {
    if (low[t] === 0) continue;
    const px = (t % width) + 0.5;
    const pz = Math.floor(t / width) + 0.5;
    const b = Math.floor(px * ax + pz * az) - from;
    const across = pz * ax - px * az;
    sum[b] = (sum[b] as number) + across;
    sq[b] = (sq[b] as number) + across * across;
    count[b] = (count[b] as number) + 1;
  }
  const middle = new Float32Array(bins);
  const half = new Float32Array(bins).fill(1);
  let last = -1;
  for (let b = 0; b < bins; b++) {
    const k = count[b] as number;
    if (k === 0) {
      if (last >= 0) {
        middle[b] = middle[last] as number;
        half[b] = half[last] as number;
      }
      continue;
    }
    const mean = (sum[b] as number) / k;
    // The spread of an even strip is its half width over the root of three.
    middle[b] = mean;
    half[b] = Math.max(1, Math.sqrt(Math.max(0, 3 * ((sq[b] as number) / k - mean * mean))));
    if (last < 0) {
      middle.fill(mean, 0, b);
      half.fill(half[b] as number, 0, b);
    }
    last = b;
  }
  return { from, middle: boxBlur(middle, bins, 1, 2), half: boxBlur(half, bins, 1, 2) };
}

/** Tiles inside the drawn bank at a world point (negative outside it): the plan's distance between tile centres, wandering. */
export function lowInside(plan: LowGroundPlan, width: number, height: number, px: number, pz: number): number {
  if (!plan.any) return -LOW_REACH;
  return bilinear(plan.inside, width, height, px, pz) - HIGH_PUSH * bilinear(plan.near, width, height, px, pz) + 2 * LOW_WANDER * fbm2(px, pz, LOW_WANDER_TILES, 2, SEED_WANDER);
}

/** One value a tile, read between tile centres. */
function bilinear(grid: Float32Array, width: number, height: number, px: number, pz: number): number {
  const at = (x: number, y: number): number => grid[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))] as number;
  const fx = px - 0.5;
  const fz = pz - 0.5;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const u = fx - x0;
  const v = fz - z0;
  return (at(x0, z0) * (1 - u) + at(x0 + 1, z0) * u) * (1 - v) + (at(x0, z0 + 1) * (1 - u) + at(x0 + 1, z0 + 1) * u) * v;
}

/** `lowInside` for a wadi's bed, its line frayed at under a tile: a cut bank is ragged. */
function bedInside(plan: LowGroundPlan, width: number, height: number, px: number, pz: number): number {
  return lowInside(plan, width, height, px, pz) + 0.7 * fbm2(px, pz, 1.4, 2, SEED_FRAY);
}

/** 1 on a bar, 0 in a channel, anywhere along the bed's flow (the bed's own edge is not asked). */
function barIn(plan: LowGroundPlan, px: number, pz: number): number {
  const [ax, az] = plan.along;
  const s = px * ax + pz * az;
  const { from, middle, half } = plan.flow;
  const at = Math.min(middle.length - 1.001, Math.max(0, s - from - 0.5));
  const b = Math.floor(at);
  const mix = (row: Float32Array): number => (row[b] as number) * (1 - at + b) + (row[b + 1] as number) * (at - b);
  const h = mix(half);
  const off = pz * ax - px * az - mix(middle);
  let near = Infinity;
  for (let k = 0; k < CHANNEL_LINES.length; k++) {
    const line = h * (CHANNEL_LINES[k] as number) + CHANNEL_SWING * Math.min(h, CHANNEL_SWING_MAX) * fbm2(s, 40 * k, CHANNEL_TILES, 2, SEED_CHANNEL);
    near = Math.min(near, Math.abs(off - line));
  }
  // A channel's own side is ragged too, and its width comes and goes.
  return smoothstep(CHANNEL_HALF - 0.15, CHANNEL_HALF + 0.15, near + 0.8 * fbm2(s / 5, off / 1.6, 1, 2, SEED_FRAY + 1));
}

/** How much of a gravel bar a world point is, 0 to 1: where the stones lie. */
export function barShareAt(plan: LowGroundPlan, width: number, height: number, px: number, pz: number): number {
  if (!plan.any || bilinear(plan.high, width, height, px, pz) > 0.1) return 0;
  const bed = smoothstep(0.1, 0.4, bedInside(plan, width, height, px, pz));
  return bed <= 0 ? 0 : bed * barIn(plan, px, pz);
}

/** False on a tile no part of which can be bed, whatever the noise says: nearly every tile of the plain. */
export function bedNear(plan: LowGroundPlan, width: number, height: number, x: number, y: number): boolean {
  if (!plan.any) return false;
  let most = -Infinity;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    most = Math.max(most, plan.inside[Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx))] as number);
  }
  return most + 2 * LOW_WANDER + 0.7 > 0.1;
}

/** Whether a channel's edge crosses a tile of the bed: where a few of the bed's shrubs stand. */
export function channelEdgeAt(plan: LowGroundPlan, width: number, height: number, x: number, y: number): boolean {
  if (lowInside(plan, width, height, x + 0.5, y + 0.5) < 0.9) return false;
  const share = barShareAt(plan, width, height, x + 0.5, y + 0.5);
  return share > 0.3 && share < 1 - 1e-6;
}

/** The two shares, `[R, G]`, each 0 to 1, at a world point of open ground. */
export function lowGroundAt(kind: LowGround, plan: LowGroundPlan, width: number, height: number, px: number, pz: number): readonly [number, number] {
  const ground = 1 - smoothstep(0.1, 0.6, bilinear(plan.high, width, height, px, pz));
  if (ground <= 0) return [0, 0];
  const inside = lowInside(plan, width, height, px, pz);
  if (kind === 'gravel') {
    const edge = bedInside(plan, width, height, px, pz);
    const bed = smoothstep(0, BED_EDGE_TILES, edge);
    let line = smoothstep(-BANK_OUT, -BANK_OUT / 2, edge) * (1 - smoothstep(-0.1, 0.05, edge));
    if (line > 0) line *= smoothstep(BANK_GAP, BANK_GAP + 0.06, fbm2(px, pz, BANK_GAP_TILES, 2, SEED_GAP));
    if (bed <= 0 && line <= 0) return [0, 0];
    return [line * ground, bed * (1 - (1 - BAR_SILT) * barIn(plan, px, pz)) * ground];
  }
  const pan = PAN_SLOPE * (fbm2(px, pz, PAN_TILES, 2, SEED_PAN) - PAN_LO) - HIGH_PUSH * bilinear(plan.near, width, height, px, pz);
  const deep = Math.max(inside, pan);
  const crust = smoothstep(CRUST_IN, CRUST_IN + CRUST_EDGE, deep);
  return [crust * ground, smoothstep(-LOW_EDGE_TILES / 2, LOW_EDGE_TILES / 2, deep) * (1 - crust) * ground];
}

/** 1 on every tile that is neither cover, nor a building, nor a cliff; 0 on the others. Read between tile centres, so G fades. */
export function openShares(input: Pick<TerrainInput, 'cover' | 'blocked'>): Float32Array {
  const out = new Float32Array(input.blocked.length);
  for (let t = 0; t < out.length; t++) out[t] = input.blocked[t] === 0 && input.cover[t] === 0 ? 1 : 0;
  return out;
}

/** Whether a tile is the foot of the bank, where the bed's shrubs stand in a line. Reads the elevation alone, so no collapse moves it. */
export function lowBankAt(plan: LowGroundPlan, width: number, height: number, x: number, y: number): boolean {
  if ((plan.high[y * width + x] as number) > 0) return false;
  const d = lowInside(plan, width, height, x + 0.5, y + 0.5);
  return d >= -0.2 && d <= 0.9;
}

/** The plan of an input's elevation grid, kept by the grid itself: the plants, the marks and the field all ask for it. */
const PLANS: Record<LowGround, WeakMap<object, LowGroundPlan>> = { gravel: new WeakMap(), salt: new WeakMap(), basalt: new WeakMap() };
export function lowPlanOf(input: Pick<TerrainInput, 'width' | 'height' | 'elevation' | 'lowGround'>): LowGroundPlan {
  const kind = input.lowGround ?? 'salt';
  const levels = kind === 'salt' ? LOW_LEVELS : BED_LEVELS;
  if (input.elevation === null) return lowGroundPlan(input, levels);
  const kept = PLANS[kind].get(input.elevation);
  if (kept !== undefined) return kept;
  const plan = lowGroundPlan(input, levels);
  PLANS[kind].set(input.elevation, plan);
  return plan;
}
