/**
 * Ground wear and grime (GH-2056, Visual A8): the worn path a well-used route becomes and the grime a parking
 * place gathers. Pure and three-free; `ThreeRenderer.snapshot()` calls `stepGroundWear` once per sim TICK for every
 * living ground entity and acts on the answer by laying a `wear` decal through `stampGroundDecal` (the PERSISTENT pool,
 * +0 draw calls, dated at the tick, never fading). Presentation only: nothing here is read back by the sim.
 *
 * What grows. Each tile carries a traffic WEIGHT (a Uint16, saturating): a tick a tracked hull spends moving over it
 * adds 3, a wheeled hull 2, a motorbike or a man on foot 1; a vehicle STANDING in it adds 1 (the grime where hulls
 * park and idle, which a man standing does not). A tile crossing `WEAR_LEVEL_AT[k]` earns its (k+1)th layer: one more
 * `wear` stamp, each adding `WEAR_ALPHA` of the `wear` tone (`limestone.4`, or the ground's own `TerrainTones.wear`; paler than the ground), so the ground lightens in three steps. At the tile pace of a
 * tank (1.1 t/s: ~18 ticks to cross) level 1 is ~8 passes, level 3 ~55; a hull parked in a tile earns level 1 in 20 s
 * and level 3 in 150 s. A frozen frame never grows (the weight moves on ticks, not frames).
 *
 * The bounds. At most `WEAR_MAX_STAMPS` stamps ever go down in a mission (a tile's layers count one each), so the
 * persistent pool (1,024) keeps at least 640 slots for the battle's craters, scorch, oil and rubble. Past the cap the
 * weights still saturate and nothing more is stamped: the ground stops growing, never the cost.
 */
export const WEAR_LEVEL_AT: readonly [number, number, number] = [400, 1200, 3000];
export const WEAR_MAX_STAMPS = 384;
/** Below this ground speed, tiles/s, a hull is STANDING (the launch detector's own tenth of cruise is too coarse for a 1 t/s hull). */
export const WEAR_STAND_TILES_S = 0.1;
export const WEAR_WEIGHT_TRACKED = 3;
export const WEAR_WEIGHT_WHEELED = 2;
export const WEAR_WEIGHT_FOOT = 1;
export const WEAR_WEIGHT_STANDING_HULL = 1;

export type WearClass = 'tracked' | 'wheeled' | 'single' | 'foot';

/** The weight a living ground entity adds to the tile under it this tick. */
export function wearWeight(cls: WearClass, speedTilesS: number): number {
  const moving = speedTilesS >= WEAR_STAND_TILES_S;
  if (cls === 'foot') return moving ? WEAR_WEIGHT_FOOT : 0;
  if (!moving) return WEAR_WEIGHT_STANDING_HULL;
  return cls === 'tracked' ? WEAR_WEIGHT_TRACKED : cls === 'wheeled' ? WEAR_WEIGHT_WHEELED : WEAR_WEIGHT_FOOT;
}

export interface WearState {
  readonly width: number;
  readonly height: number;
  readonly weight: Uint16Array;
  /** Layers laid on each tile, 0 to 3. */
  readonly layers: Uint8Array;
  stamps: number;
}

export function createWear(width: number, height: number): WearState {
  return { width, height, weight: new Uint16Array(width * height), layers: new Uint8Array(width * height), stamps: 0 };
}

/**
 * Adds `amount` to tile (`tx`, `ty`) and returns the layer number (1..3) it just earned, or 0. A jump over two
 * thresholds earns one layer a call; the next call earns the next, so layers are never skipped, only delayed.
 */
export function addWear(w: WearState, tx: number, ty: number, amount: number): number {
  if (amount <= 0 || tx < 0 || ty < 0 || tx >= w.width || ty >= w.height) return 0;
  const i = ty * w.width + tx;
  w.weight[i] = Math.min(65535, w.weight[i] + amount);
  const have = w.layers[i];
  if (have >= WEAR_LEVEL_AT.length || w.weight[i] < WEAR_LEVEL_AT[have] || w.stamps >= WEAR_MAX_STAMPS) return 0;
  w.layers[i] = have + 1;
  w.stamps++;
  return have + 1;
}

/** Half extents of one wear layer, tiles: a patch a little longer than a tile along the heading, so a path joins up. */
export const WEAR_HALF_LENGTH_TILES = 0.75;
export const WEAR_HALF_WIDTH_TILES = 0.55;
