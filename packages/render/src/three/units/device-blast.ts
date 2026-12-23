/**
 * GH-2887: a buried charge going off under a VEHICLE (the lead, 22 Dec 2026: "the blast comes from under the hull: soil and dust at its
 * sides, nothing bright on the deck, and the roof panel stays readable").
 *
 * Real underbody tests (the references on the issue) funnel the soil and the gas out from under the hull, through the gap at its
 * sides and ends; the deck is hit by the plate pushed up, not by a fireball. So a device whose tripping unit is a vehicle throws its
 * look from TWO FLANK POINTS, one at each side of the hull, instead of from the centre: no flame core, a dimmer dust-tinted light, and
 * only the jets that leave AWAY from the hull from each flank. Presentation only: the sim already did the damage, and nothing here
 * is read back (invariant 4). Pure functions of the hull's position, facing and half-width.
 */
import type { EjectaJet } from '../ejecta-jets';
import { FLIP_SMOKE, FLIPBOOK_SMOKE_ALPHA, type FlipbookSpawn } from './flipbook-fx';

/** The two emitters of a buried charge: from the centre in the open, from the two flanks under a hull (`data/vfx/`). */
export const BURIED_CHARGE_BLAST_EMITTER_ID = 'buried_charge_blast';
export const BURIED_CHARGE_FLANK_EMITTER_ID = 'buried_charge_flank';
/**
 * How far outside the hull's side a flank point sits, tiles: the cloud's centre clears the deck. GH-2887 (the roof): 0.40, from 0.15, so the late
 * dust, which drifts in and widens as it ages, stays off the roof panel at 2 s and 4 s (`buried-charge-emitters.test.ts`, "the roof").
 */
export const FLANK_CLEARANCE_TILES = 0.4;
/** The skirt's own clearance outside the hull's ellipse: what the flank's was before the roof change, so the ring does not move. */
export const SKIRT_OWN_CLEARANCE_TILES = 0.15;
/** A tripping unit absent from the footprint table is read as this wide (half-width, tiles). */
export const DEFAULT_HULL_HALF_WIDTH_TILES = 0.9;
/** ...and this long (half-length, tiles). */
export const DEFAULT_HULL_HALF_LENGTH_TILES = 1.5;
/** The light of a blast under a hull, as a share of the open-ground blast's: the deck stays dark. */
export const UNDER_HULL_LIGHT_SHARE = 0.25;

export interface FlankPoint {
  readonly x: number;
  readonly y: number;
  /** The outward unit normal of this side, tile axes. */
  readonly nx: number;
  readonly ny: number;
}

/** The two flank points of a hull at `(x, y)` facing `facingTurns` (1 = a full circle; forward is `(cos, sin)` in tile axes). */
export function hullFlankPoints(x: number, y: number, facingTurns: number, halfWidthTiles: number): [FlankPoint, FlankPoint] {
  const a = facingTurns * Math.PI * 2;
  const sx = -Math.sin(a);
  const sy = Math.cos(a);
  const d = halfWidthTiles + FLANK_CLEARANCE_TILES;
  return [
    { x: x + sx * d, y: y + sy * d, nx: sx, ny: sy },
    { x: x - sx * d, y: y - sy * d, nx: -sx, ny: -sy },
  ];
}

/** The jets of a burst that leave a flank: those whose heading points to its side of the hull (positive along its outward normal). */
export function jetsLeavingFlank(jets: readonly EjectaJet[], flank: FlankPoint): EjectaJet[] {
  return jets.filter((j) => Math.cos(j.headingRad) * flank.nx + Math.sin(j.headingRad) * flank.ny > 0);
}

/** GH-2887: how many billows ring the hull. Few and wide: a low skirt, not a wall (it joins the two flank bursts round the ends). */
export const SKIRT_BILLOWS = 14;
/** The skirt's drawn density, absolute, held under the thinner of the two dust clouds' (rule 6: dust is not cover, and the roof stays readable). */
export const SKIRT_DENSITY = 0.28;
/** How far outside the hull's ellipse the skirt's centres sit, tiles (the same clearance as the flanks'). */
export const SKIRT_CLEARANCE_TILES = SKIRT_OWN_CLEARANCE_TILES;
const SKIRT_LIFE_MS: readonly [number, number] = [3600, 5000];
const SKIRT_SCALE_TILES = 0.55;
/** Drift outward after the burst, tiles/s; a smoke billow stops at `v / 1.2`, so this puts the skirt about a quarter tile further out. */
const SKIRT_DRIFT = 0.3;
const SKIRT_TINT = 0.45;

export interface HullFootprint {
  readonly x: number;
  readonly y: number;
  /** Turns (1 = a full circle). */
  readonly facing: number;
  /** Semi-axes of the hull's ellipse, tiles, and where its centre sits along the heading from `(x, y)`. */
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly offsetAlong: number;
}

/**
 * The low skirt of dust round a hull a buried charge went off under: `SKIRT_BILLOWS` flipbook billows spaced round the hull's ellipse, a
 * clearance outside it, so the two flank bursts read as ONE cloud that wraps the hull's ends instead of two puffs at its sides. Presentation
 * only, a pure function of the hull and the seed (invariant 4); `(x, groundY, z)` are the flipbook's world axes (z is the tile y).
 */
export function hullSkirtSpawns(hull: HullFootprint, groundY: number, seed: number): FlipbookSpawn[] {
  const a = hull.facing * Math.PI * 2;
  const fx = Math.cos(a);
  const fy = Math.sin(a);
  const sx = -Math.sin(a);
  const sy = Math.cos(a);
  const cx = hull.x + fx * hull.offsetAlong;
  const cy = hull.y + fy * hull.offsetAlong;
  const A = hull.halfLength + SKIRT_CLEARANCE_TILES;
  const B = hull.halfWidth + SKIRT_CLEARANCE_TILES;
  const out: FlipbookSpawn[] = [];
  for (let k = 0; k < SKIRT_BILLOWS; k++) {
    // An even slot round the ellipse, nudged by the seed so two charges never ring a hull identically.
    const th = (2 * Math.PI * (k + 0.6 * (hash01(seed, k) - 0.5))) / SKIRT_BILLOWS;
    const ct = Math.cos(th);
    const st = Math.sin(th);
    const px = cx + fx * A * ct + sx * B * st;
    const py = cy + fy * A * ct + sy * B * st;
    // Outward along the ellipse's normal.
    const nx = fx * (ct / A) + sx * (st / B);
    const ny = fy * (ct / A) + sy * (st / B);
    const nl = Math.hypot(nx, ny) || 1;
    out.push({
      x: px, y: groundY, z: py,
      vx: (nx / nl) * SKIRT_DRIFT, vy: 0.04, vz: (ny / nl) * SKIRT_DRIFT,
      delayMs: 30 + 90 * hash01(seed ^ 0x51, k),
      durationMs: SKIRT_LIFE_MS[0] + (SKIRT_LIFE_MS[1] - SKIRT_LIFE_MS[0]) * hash01(seed ^ 0x77, k),
      scale: SKIRT_SCALE_TILES,
      type: FLIP_SMOKE,
      tint: SKIRT_TINT,
      alpha: SKIRT_DENSITY / FLIPBOOK_SMOKE_ALPHA,
    });
  }
  return out;
}

/** A deterministic number in [0, 1) from a seed and an index (presentation only: no stream shared with anything). */
function hash01(seed: number, k: number): number {
  let t = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b)) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
