/**
 * GH-3002: the dust and the pieces of a BARRIER that is hit or broken (`structure-looks.ts`), where a building's
 * masonry burst would be wrong: no fire, no blast, a short low throw close to the foot.
 *
 * Pure and three-free. Every number is a hash of the structure and the piece's index, so a fall throws the same
 * pieces every time. Presentation only.
 */
import { tileHash } from '../../tile-hash';
import type { FlipbookLayerSpec } from '../../vfx/emitters';
import type { BarrierDust, BarrierFall } from '../structure-looks';
import { planDebris, type DebrisPlan } from './debris-flight';
import { FLIPBOOK_SMOKE_ALPHA } from './flipbook-fx';

/** The dust's alpha ceiling, the collapse's own (`COLLAPSE_DUST_ALPHA`). */
export const BARRIER_DUST_ALPHA = 0.45;
/** Pieces leave within this of the hit side's opposite, either side (no recorded hit: all round). */
export const BARRIER_FALL_SPREAD_RAD = Math.PI / 2;
/** How far either side of the tile's centre a piece may start. */
export const BARRIER_FALL_SCATTER_TILES = 0.4;

/** `billows` puffs at the foot: the game's pale dust, dark soil, or both (half each). `reach` is how far they roll. */
export function barrierDustRecipe(dust: BarrierDust, billows: number, reach: number): FlipbookLayerSpec[] {
  const layer = (type: 'smoke' | 'dirt', count: number): FlipbookLayerSpec => ({
    type,
    count,
    delay_ms: [0, 30],
    duration_ms: [1200, 2000],
    scale: { base: 0.3, rand: 0.2 },
    velocity: { radial: [reach * 0.4, reach], up: type === 'dirt' ? [0.5, 1.2] : [0.1, 0.4], ring: true, ring_jitter_rad: 0.6 },
    offset: { scatter: 0.25 },
    tint: type === 'dirt' ? 0 : 1,
    alpha: BARRIER_DUST_ALPHA / FLIPBOOK_SMOKE_ALPHA,
  });
  if (dust === 'pale') return [layer('smoke', billows)];
  if (dust === 'soil') return [layer('dirt', billows)];
  return [layer('dirt', Math.ceil(billows / 2)), layer('smoke', Math.floor(billows / 2))];
}

/** The pieces of structure `s` broken at tile centre (x, z), launched from `y0`: the clods first, then the lumps.
 *  `awayRad` is the heading away from the last hit, or null. */
export function planBarrierFall(
  s: number, x: number, y0: number, z: number, awayRad: number | null, fall: BarrierFall,
  groundAt: (x: number, z: number) => number
): DebrisPlan[] {
  const t = { clods: fall.clods, chunks: fall.lumps, throwTiles: fall.throw_tiles, apexTiles: fall.apex_tiles };
  const aim = awayRad === null ? undefined : { dirRad: awayRad, spreadRad: BARRIER_FALL_SPREAD_RAD };
  const out: DebrisPlan[] = [];
  for (let k = 0; k < fall.clods + fall.lumps; k++) {
    const px = x + (tileHash(s * 64 + 1, k) - 0.5) * 2 * BARRIER_FALL_SCATTER_TILES;
    const pz = z + (tileHash(s * 64 + 2, k) - 0.5) * 2 * BARRIER_FALL_SCATTER_TILES;
    out.push(planDebris(px, y0, pz, k, k < fall.clods, t, groundAt, aim));
  }
  return out;
}
