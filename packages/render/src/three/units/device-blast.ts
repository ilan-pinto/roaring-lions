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

/** The two emitters of a buried charge: from the centre in the open, from the two flanks under a hull (`data/vfx/`). */
export const BURIED_CHARGE_BLAST_EMITTER_ID = 'buried_charge_blast';
export const BURIED_CHARGE_FLANK_EMITTER_ID = 'buried_charge_flank';
/** How far outside the hull's side a flank point sits, tiles: the cloud's centre clears the deck. */
export const FLANK_CLEARANCE_TILES = 0.15;
/** A tripping unit absent from the footprint table is read as this wide (half-width, tiles). */
export const DEFAULT_HULL_HALF_WIDTH_TILES = 0.9;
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
