/**
 * GH-1892 (the lead's rulings, 29 Nov 2026): one crater's SHAPE, from the impact's own data.
 *
 * Option A, a painted crater with no terrain dent. Each impact is drawn as two ground decals, both
 * through `stampGroundDecal`: the `crater` (its bowl and raised lip) and, under it, an `ejecta` blanket
 * of thrown earth out to `EJECTA_RADII` crater radii. Every number below is presentation only: the sim
 * never reads a crater (invariant 4), and nothing here touches the sim's RNG streams or `Math.random`.
 *
 * - **Size** is the munition class's own (`munitionCraterTiles`, `data/vfx/munitions.json`'s `crater_c`
 *   at the class's `reference_splash_tiles`), varied per impact by the class's `crater_spread` (a uniform
 *   factor in `1 +- spread`, so the class mean is the table's number exactly).
 * - **Shape** is never a perfect circle: the crater shader's outline carries four seeded harmonics
 *   (`decal-maths.ts`, `craterRadiusOps`), and this module stretches the decal along the line of fire as
 *   the round's arrival elevation falls (`craterAspect`): a steep high-angle hit stays near round, a
 *   shallow fast one is long, with its ejecta thrown downrange as a fan (`ejectaFan`), not a ring.
 * - **The arrival** is the round's own: its bearing from where it was fired to where it lands, and an
 *   elevation from `ARRIVAL_ELEVATION_DEG`, keyed on how the round flies (`SHELL_PROFILES[kind].indirect`
 *   and the missile variant), never on a map or unit id.
 * - **The seed** is the impact's own data: its position at 1/64 tile, its munition class and a salt
 *   the caller supplies from the event (the sim tick for a sim-clock event, the fire point for a round
 *   that lands on the frame clock, so frame pacing can never change a crater). A replay draws the same
 *   crater.
 *
 * Physics and the stated exaggeration: `.claude/skills/explosion-physics/references/physics.md` §5.5.
 */
import { tileHash } from '../tile-hash';
import type { MunitionClassId, MunitionClassRow } from './munitions';
import { munitionCraterTiles } from './munitions';

/** The ejecta blanket reaches this many crater radii (physics §5.3: the continuous blanket is about 2). */
export const EJECTA_RADII = 2;

/** Aspect (length over width) a grazing hit is drawn at; 1 at a steep one. A stylisation (physics §5.5). */
export const CRATER_ASPECT_MAX = 1.75;
/** The elevations, degrees, between which the stretch falls from `CRATER_ASPECT_MAX` to 1. */
export const CRATER_ASPECT_FULL_DEG = 15;
export const CRATER_ASPECT_ROUND_DEG = 55;
/** The elevations, degrees, between which the ejecta goes from a full downrange fan (1) to a ring (0). */
export const EJECTA_FAN_FULL_DEG = 20;
export const EJECTA_FAN_RING_DEG = 50;
/** How far downrange a full fan moves the crater (and its blanket, which shares its centre so the
 *  blanket's hole is the crater), in crater radii. The fan itself is the blanket shader's reach. */
export const CRATER_DOWNRANGE_SHIFT = 0.15;
/** Per-impact jitter: elevation (degrees, +-), bearing (radians, +-) and aspect (+-, on top of the law). */
export const ELEVATION_JITTER_DEG = 6;
export const BEARING_JITTER_RAD = 0.08;
export const ASPECT_JITTER = 0.06;

/**
 * How steeply each way a round flies ARRIVES, degrees above the horizontal [estimate; physics §5.5's
 * table of angles of fall]. Keyed on the flight, never on a map or unit id.
 */
export const ARRIVAL_ELEVATION_DEG = {
  /** A mortar bomb: high-angle fire only. */
  mortar: 65,
  /** Rocket artillery at its usual ranges. */
  rocket: 45,
  /** A lobbed 40 mm grenade. */
  grenade: 40,
  /** An aircraft's bomb, level or dive release. */
  bomb: 65,
  /** A ribbon-stabilised bomblet: nearly vertical. */
  bomblet: 80,
  /** A top-attack missile's dive. */
  topAttack: 60,
  /** A direct-fire round or an RPG: a few degrees. */
  direct: 6,
} as const;
export type ArrivalKind = keyof typeof ARRIVAL_ELEVATION_DEG;

/** One impact, as the renderer knows it. `bearingRad` is the direction of TRAVEL in the decal grid's
 *  `facingRad` convention (`atan2(dy, dx)` over tile x/y), or null when the round has none (a bomb, a
 *  bomblet): the seed then turns the mark, which a near-round crater hardly shows. */
export interface CraterImpact {
  readonly cls: MunitionClassId;
  readonly x: number;
  readonly y: number;
  readonly bearingRad: number | null;
  readonly elevationDeg: number;
  /** An integer from the event (see the top comment). */
  readonly salt: number;
}

/** One decal's placement, in `DecalStamp`'s terms. */
export interface CraterDecal {
  readonly x: number;
  readonly z: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly facingRad: number;
  readonly seed: number;
}

export interface CraterShape {
  /** The radius this impact draws at (before the stretch), tiles: the class mean times its spread. */
  readonly radius: number;
  /** Length over width, >= 1. */
  readonly aspect: number;
  /** 0 = a ring of ejecta, 1 = a full downrange fan. */
  readonly fan: number;
  readonly crater: CraterDecal;
  /** The blanket: the crater's own frame scaled by `EJECTA_RADII`, its fan in `fan`. */
  readonly ejecta: CraterDecal;
}

const CLASS_INDEX: Readonly<Record<MunitionClassId, number>> = {
  grenade: 1,
  mortar: 2,
  direct_he: 3,
  heavy_artillery: 4,
  air_strike: 5,
  demolition: 6,
  blade: 7,
  tank_gun: 8,
  // GH-1947: the Hellfire and the kamikaze warhead leave `direct_he`'s row for their own; the vest leaves `demolition`'s.
  missile_he: 9,
  vest: 10,
  // GH-2887: a buried or ground charge (the roadside device).
  buried_charge: 11,
};

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Five decorrelated values in [0, 1) from the impact's own data (never the sim's streams). */
export function craterHashes(impact: Pick<CraterImpact, 'cls' | 'x' | 'y' | 'salt'>): readonly number[] {
  const h0 = tileHash(Math.round(impact.x * 64), Math.round(impact.y * 64));
  const k = Math.floor(h0 * 16777216);
  const out: number[] = [];
  for (let i = 0; i < 5; i++) out.push(tileHash(k + 7919 * CLASS_INDEX[impact.cls] + 104729 * i, impact.salt | 0));
  return out;
}

/** The stretch for an arrival `elevationDeg`: `CRATER_ASPECT_MAX` at a grazing hit, 1 when steep. */
export function craterAspect(elevationDeg: number): number {
  return 1 + (CRATER_ASPECT_MAX - 1) * (1 - smoothstep(CRATER_ASPECT_FULL_DEG, CRATER_ASPECT_ROUND_DEG, elevationDeg));
}

/** How much of the ejecta is thrown downrange: 1 at a shallow hit, 0 (a ring) when steep. */
export function ejectaFan(elevationDeg: number): number {
  return 1 - smoothstep(EJECTA_FAN_FULL_DEG, EJECTA_FAN_RING_DEG, elevationDeg);
}

/** The class's spread, as a fraction (0 when the class declares none). */
export function craterSpread(row: MunitionClassRow): number {
  return row.crater_spread ?? 0;
}

/** The smallest and largest radius a class can draw (before the stretch), tiles. */
export function craterRadiusBounds(row: MunitionClassRow): { readonly min: number; readonly max: number } {
  const mean = munitionCraterTiles(row);
  const s = craterSpread(row);
  return { min: mean * (1 - s), max: mean * (1 + s) };
}

/**
 * One impact's crater and blanket. Pure: the same impact gives the same shape, bit for bit.
 * The area of the stretched crater equals the unstretched one (`r sqrt(a)` by `r / sqrt(a)`), so the
 * stretch changes the outline and not how big the hit reads.
 */
export function craterShape(impact: CraterImpact, row: MunitionClassRow): CraterShape {
  const [hSize, hElev, hBear, hAspect, hSeed] = craterHashes(impact);
  const mean = munitionCraterTiles(row);
  const radius = mean * (1 + craterSpread(row) * (2 * hSize - 1));
  const elev = impact.elevationDeg + ELEVATION_JITTER_DEG * (2 * hElev - 1);
  const aspect = Math.max(1, craterAspect(elev) + ASPECT_JITTER * (2 * hAspect - 1));
  const fan = ejectaFan(elev);
  const facingRad =
    impact.bearingRad === null ? 2 * Math.PI * hBear : impact.bearingRad + BEARING_JITTER_RAD * (2 * hBear - 1);
  const ux = Math.cos(facingRad);
  const uz = Math.sin(facingRad);
  const halfLength = radius * Math.sqrt(aspect);
  const halfWidth = radius / Math.sqrt(aspect);
  const cShift = CRATER_DOWNRANGE_SHIFT * radius * fan;
  return {
    radius,
    aspect,
    fan,
    crater: { x: impact.x + ux * cShift, z: impact.y + uz * cShift, halfLength, halfWidth, facingRad, seed: hSeed },
    ejecta: {
      x: impact.x + ux * cShift,
      z: impact.y + uz * cShift,
      halfLength: EJECTA_RADII * halfLength,
      halfWidth: EJECTA_RADII * halfWidth,
      facingRad,
      seed: hSeed,
    },
  };
}

/** The direction of travel from a fire point to an impact, in the decal grid's `facingRad` convention;
 *  null for a round with no length of flight. */
export function travelBearing(sx: number, sy: number, tx: number, ty: number): number | null {
  const dx = tx - sx;
  const dy = ty - sy;
  return dx === 0 && dy === 0 ? null : Math.atan2(dy, dx);
}

/** A salt for a round that lands on the frame clock: its fire point at 1/64 tile, never a tick. */
export function firePointSalt(sx: number, sy: number): number {
  return Math.floor(tileHash(Math.round(sx * 64), Math.round(sy * 64)) * 16777216);
}
