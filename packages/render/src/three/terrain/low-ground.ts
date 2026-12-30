/**
 * GH-3394: where a wadi's gravel and a salt flat's crust lie. The two bytes of the land field (`land-field.ts`, `uLand`) that the
 * coastal plain gives to field soil (R) and dust (G) are given to the map's own LOW GROUND here, so the ground program does not
 * change: only the layout and the tones the app hands over do.
 *
 *   'gravel'  G the pale silt of the stream bed, over all the low ground; R grey gravel bars in it, long streaks that run with
 *             the bed (Nahal Paran: a pale bed, grey bars along the flow, brown banks).
 *   'salt'    R the pale crust, in the middle of the low ground and in a few pans on the plain; G the damp rim round each
 *             (Sebkha Rharra: a pale crust inside a dark ring).
 *
 * LOW GROUND is a tile at most `LOW_LEVELS` above the map's lowest. It is read from the elevation grid and from nothing else: no
 * map id, no zone, no marker. A map with no grid, or a level one, has none.
 *
 * NOTHING HERE MAY READ AS COVER, and cover must go on reading as itself. The ground program draws R on open ground only. It draws
 * G wherever the byte is, so G fades out towards a cover tile's middle (`openShares`). Neither has a hard edge, neither adds a
 * shape, and the loose stone groups of a land map are left out (`decor-place.ts`). Presentation only: the sim never reads it.
 */
import { boxBlur, fbm2 } from './noise';
import type { TerrainInput } from './types';

export type LowGround = 'gravel' | 'salt';

/** Tiles this many levels above the map's lowest are still low ground: the bed and its first bench. */
export const LOW_LEVELS = 1;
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
/** How wide the bed's edge is, in tiles. */
export const LOW_EDGE_TILES = 1.6;
/** Gravel bars: a noise `BAR_ACROSS` tiles a cycle across the bed and `BAR_ALONG` along it, over `BAR_LO`, full at `BAR_HI`. */
export const BAR_ACROSS = 2.6;
export const BAR_ALONG = 15;
export const BAR_LO = -0.06;
export const BAR_HI = 0.14;
/** No bar within this many tiles of the bank: the silt shows between, where the shrubs stand. */
export const BAR_BANK_TILES = 0.6;
/** Crust: from this far inside the low ground, full `CRUST_EDGE` further in. The rim between is damp. */
export const CRUST_IN = 0.9;
export const CRUST_EDGE = 1.1;
/** Pans on the plain: a noise of `PAN_TILES` a cycle over `PAN_LO`, counted as tiles inside at `PAN_SLOPE` a unit. */
export const PAN_TILES = 15;
export const PAN_LO = 0.19;
export const PAN_SLOPE = 11;

const SEED_WANDER = 3301;
const SEED_BAR = 3307;
const SEED_BEND = 3313;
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
  readonly any: boolean;
}

/** 1 on every low tile. All 0 where the map has no elevation grid or is level. */
export function lowTiles(input: Pick<TerrainInput, 'width' | 'height' | 'elevation'>): Uint8Array {
  const out = new Uint8Array(input.width * input.height);
  const e = input.elevation;
  if (e === null) return out;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of e) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (hi - lo <= LOW_LEVELS) return out;
  for (let t = 0; t < out.length; t++) out[t] = (e[t] as number) <= lo + LOW_LEVELS ? 1 : 0;
  return out;
}

export function lowGroundPlan(input: Pick<TerrainInput, 'width' | 'height' | 'elevation'>): LowGroundPlan {
  const { width, height } = input;
  const low = lowTiles(input);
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
  return { inside, high, near: boxBlur(high, width, height, HIGH_BLUR), along: [Math.cos(turn), Math.sin(turn)], any: n > 0 };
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

/** The two shares, `[R, G]`, each 0 to 1, at a world point of open ground. */
export function lowGroundAt(kind: LowGround, plan: LowGroundPlan, width: number, height: number, px: number, pz: number): readonly [number, number] {
  const ground = 1 - smoothstep(0.1, 0.6, bilinear(plan.high, width, height, px, pz));
  if (ground <= 0) return [0, 0];
  const inside = lowInside(plan, width, height, px, pz);
  if (kind === 'gravel') {
    const bed = smoothstep(-LOW_EDGE_TILES / 2, LOW_EDGE_TILES / 2, inside);
    if (bed <= 0) return [0, 0];
    const [ax, az] = plan.along;
    const bend = 3 * fbm2(px, pz, 12, 2, SEED_BEND);
    const along = px * ax + pz * az;
    const across = pz * ax - px * az + bend;
    const bar = smoothstep(BAR_LO, BAR_HI, fbm2(across / BAR_ACROSS, along / BAR_ALONG, 1, 2, SEED_BAR));
    const share = bar * smoothstep(BAR_BANK_TILES, BAR_BANK_TILES + 1, inside);
    // The program lays G over R, so the silt gives way under a bar.
    return [share * ground, bed * (1 - share) * ground];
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

/** The plan of an input's elevation grid, kept by the grid itself: the plants, the flecks and the field all ask for it. */
const PLANS = new WeakMap<object, LowGroundPlan>();
export function lowPlanOf(input: Pick<TerrainInput, 'width' | 'height' | 'elevation'>): LowGroundPlan {
  if (input.elevation === null) return lowGroundPlan(input);
  const kept = PLANS.get(input.elevation);
  if (kept !== undefined) return kept;
  const plan = lowGroundPlan(input);
  PLANS.set(input.elevation, plan);
  return plan;
}
