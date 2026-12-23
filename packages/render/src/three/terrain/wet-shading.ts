/**
 * The TS mirror of the `THEME_WET` ground GLSL (GH-871 P4 Task 4; R-4 to R-6):
 * the water and puddle surface, the rim, the ripples and the per-surface
 * roughness, as pure functions that `wet-shading.test.ts` drives with literals.
 *
 * Pure and three-free, like `decal-maths.ts` and `haze.ts`: this file may read
 * the tile hash and the rim width `wet-masks.ts` already names, and nothing
 * else (the import list is pinned by its test). `terrain/mesh.ts` builds the
 * GLSL FROM these constants, never from retyped literals, and `mesh.test.ts`
 * pins that the compiled string carries each one -- so a drifted constant
 * moves the shader with it, and a mirror that stops matching the shader fails
 * a test instead of drawing a plausible wrong ground.
 *
 * ## What the shader does, term by term
 *
 * Control C (`wet-masks.ts`) carries two SOFT masks whose 0.5 crossing is the
 * rule's edge: R the marsh water, G the puddles. The shader takes
 * `m = max(R * marshAmp, G) * wetAmp` on ground TOPS and reads:
 *
 *  - COVERAGE: `waterCoverage(m)`, a smoothstep of `WATER_COVER_LO..HI`
 *    around 0.5. The texture's bilinear filter does the rest.
 *  - SURFACE: `waterAlbedo(floor, reflect, sky)` = the tone under it x
 *    `WATER_ALBEDO` (0.55), mixed toward the sky by the REFLECTANCE. The
 *    reflectance is authored (R-5), not Fresnel (physical Fresnel here is 0.05
 *    and reads as nothing, spec 4.3): `uPuddleReflect` for roads,
 *    `uMarshReflect` for the marsh, weighted by which mask is the
 *    stronger. `sky` is `uWetSky`, `overcast.0` x the rain `hazeRadiance`.
 *  - RIM: a `WATER_RIM_TILES` (0.06) band of `mud.3` on the land side of every
 *    water edge. The shader has a mask, not a distance field, so the distance
 *    to the 0.5 crossing is read off the mask's own gradient:
 *    `edgeDistanceTiles(m, |grad m|)`. `rimWeight` is 1 at the edge and 0 at
 *    the rim's outer line.
 *  - RIPPLES: on water fragments only (`m >= 0.5`), on the SIM clock. The
 *    plane is cut into `RIPPLE_CELL_TILES` (0.5-tile) cells; each cell owns
 *    `RIPPLES_PER_CELL` (2) rings from `tileHash` streams on the fresh
 *    offsets below. A ring is born at a centre kept `RIPPLE_CENTRE_MARGIN_TILES`
 *    (its full radius plus its band) from the cell edge, so no ring crosses a
 *    cell and the field is continuous across one; it grows to `RIPPLE_RING_TILES`
 *    (0.12) over `RIPPLE_LIFE_S` (0.9 s) and fades as it grows. Each ring
 *    tilts the normal outward on its far flank and inward on its near flank
 *    (by up to `RIPPLE_TILT_DEG` per ring) and swings the reflectance by
 *    `RIPPLE_REFLECT_SWING` (+-15%). The summed tilt is CAPPED at
 *    `RIPPLE_TILT_DEG` (8 degrees): two rings can land on one point.
 *  - GLITTER (GH-1361 slice 2, technique W; the `full` tier only): sparse round points on water that catch the sun. See
 *    `glitterAt`.
 *  - ROUGHNESS: open 0.62, road mud 0.45, basalt top 0.55, water 0.08, each
 *    blended by its own weight, written into three's `roughnessFactor`.
 *
 * The one inexactness against the GLSL is `tileHash`'s last step: the shader
 * keeps the top 24 bits of the hash (`h >> 8u`, exact in a float, as
 * `decal-pool.ts`'s `rlHash` does), so it reads at most 2^-24 below the value
 * here. Nothing in this file branches on a hash within that of a threshold.
 */
import { tileHash } from '../../tile-hash';
import { WATER_RIM_TILES } from './wet-masks';

export type Vec3 = readonly [number, number, number];

/** The wet tone under water is darkened to this share (spec 4.3: albedo x 0.55). */
export const WATER_ALBEDO = 0.55;
/** The soft mask's coverage ramp, centred on the 0.5 crossing (wet-masks.ts:
 *  "the shader thresholds at 0.5 and the texture's bilinear filter does the rest"). */
export const WATER_COVER_LO = 0.4;
export const WATER_COVER_HI = 0.6;
/** A mask's gradient is never read below this (tiles^-1): a flat mask has no edge. */
export const RIM_GRAD_FLOOR = 0.001;

/** Per-surface roughness (spec 4.3). Open ground is the baseline. */
export const ROUGHNESS_OPEN = 0.62;
export const ROUGHNESS_ROAD = 0.45;
export const ROUGHNESS_WATER = 0.08;
export const ROUGHNESS_BASALT = 0.55;

/** Ripples (spec 4.3, R-6). */
export const RIPPLE_CELL_TILES = 0.5;
export const RIPPLES_PER_CELL = 2;
/** A ring's final radius. */
export const RIPPLE_RING_TILES = 0.12;
/** Half the ring band's width, in tiles. */
export const RIPPLE_BAND_HALF_TILES = 0.025;
/** How far a ring's centre keeps from its cell's edge: the ring's final radius
 *  plus half its band, so no ring (band included) crosses into the next cell. */
export const RIPPLE_CENTRE_MARGIN_TILES = RIPPLE_RING_TILES + RIPPLE_BAND_HALF_TILES;
export const RIPPLE_LIFE_S = 0.9;
/** The normal tilt cap, in degrees, for one ring AND for the sum. */
export const RIPPLE_TILT_DEG = 8;
/** `tan(RIPPLE_TILT_DEG)`: the longest horizontal offset of a unit up normal. */
export const RIPPLE_TILT_TAN = Math.tan((RIPPLE_TILT_DEG * Math.PI) / 180);
/** The reflectance swings by up to this share (+-15%). */
export const RIPPLE_REFLECT_SWING = 0.15;

/**
 * The ripple streams: `(a, b)` pairs added to the lattice coordinates of
 * `tileHash`. FRESH: grepped unused across `terrain/`, `decal-*.ts`, `units/`
 * and the render, app, sim and data sources (30 Oct 2026). Taken so far: the
 * reed and waterside placers' streams (`decor-place.ts`, below 13,300) and
 * control C's one puddle stream (`wet-masks.ts`, below 14,200). Ring `k`
 * adds `k * RIPPLE_RING_STRIDE` to `a`.
 */
export const RIPPLE_X_STREAM: readonly [number, number] = [14621, 14731];
export const RIPPLE_Z_STREAM: readonly [number, number] = [14843, 14957];
export const RIPPLE_PHASE_STREAM: readonly [number, number] = [15061, 15173];
export const RIPPLE_RING_STRIDE = 331;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(lo: number, hi: number, v: number): number {
  const t = clamp01((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
}

/** How much of a fragment the water covers, from the soft mask `m` (0..1). */
export function waterCoverage(m: number): number {
  return smoothstep(WATER_COVER_LO, WATER_COVER_HI, m);
}

/**
 * The water surface's albedo: `(1 - reflect) * WATER_ALBEDO * floor + reflect *
 * sky`, per channel, linear. `sky` is `uWetSky` in the shader.
 */
export function waterAlbedo(floor: Vec3, reflect: number, sky: Vec3): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) out[i] = (1 - reflect) * WATER_ALBEDO * floor[i] + reflect * sky[i];
  return out;
}

/** Tiles from a fragment on the land side to the mask's 0.5 crossing, read off
 *  the mask's own gradient (`gradPerTile`, the length of its xz gradient). */
export function edgeDistanceTiles(m: number, gradPerTile: number): number {
  return Math.max(0.5 - m, 0) / Math.max(gradPerTile, RIM_GRAD_FLOOR);
}

/** The darker rim's weight at `distTiles` from the water's edge: 1 at the edge,
 *  0 at `WATER_RIM_TILES` and beyond. */
export function rimWeight(distTiles: number): number {
  return 1 - smoothstep(0, WATER_RIM_TILES, distTiles);
}

export interface SurfaceWeights {
  /** The road surface weight (0..1), `rlRoadSurf` in the shader. */
  readonly road: number;
  /** The rock weight on a top (0..1). */
  readonly rock: number;
  /** The water coverage (0..1), `waterCoverage(m)`. */
  readonly water: number;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** The roughness three's `roughnessFactor` is set to: open, then road mud, then
 *  basalt, then water, each mixed by its own weight in that order. */
export function wetRoughness(w: SurfaceWeights): number {
  let r = ROUGHNESS_OPEN;
  r = mix(r, ROUGHNESS_ROAD, w.road);
  r = mix(r, ROUGHNESS_BASALT, w.rock);
  r = mix(r, ROUGHNESS_WATER, w.water);
  return r;
}

/** The reflectance after a ripple's swing, kept in 0..1. */
export function rippleReflect(reflect: number, swing: number): number {
  return clamp01(reflect * (1 + RIPPLE_REFLECT_SWING * swing));
}

/** Scales a horizontal normal offset down to the tilt cap, if it is over it. */
export function capOffset(ox: number, oz: number): [number, number] {
  const len = Math.hypot(ox, oz);
  if (len > RIPPLE_TILT_TAN) {
    const k = RIPPLE_TILT_TAN / len;
    return [ox * k, oz * k];
  }
  return [ox, oz];
}

/** The tilt, in degrees, of an up normal given a horizontal offset. */
export function tiltDegrees(ox: number, oz: number): number {
  return (Math.atan(Math.hypot(ox, oz)) * 180) / Math.PI;
}

export interface Ripple {
  /** The horizontal offset added to an up normal (world x, z), over the cap or not. */
  readonly offsetX: number;
  readonly offsetZ: number;
  /** The summed ring signal, clamped to -1..1: the reflectance swing's input. */
  readonly swing: number;
}

/** One ring's contribution at `(px, pz)`: its centre, age and signed strength. */
function ringAt(
  px: number,
  pz: number,
  tSec: number,
  cx: number,
  cz: number,
  k: number
): { s: number; dx: number; dz: number; d: number } {
  const ka = k * RIPPLE_RING_STRIDE;
  const hx = tileHash(cx + RIPPLE_X_STREAM[0] + ka, cz + RIPPLE_X_STREAM[1]);
  const hz = tileHash(cx + RIPPLE_Z_STREAM[0] + ka, cz + RIPPLE_Z_STREAM[1]);
  const hp = tileHash(cx + RIPPLE_PHASE_STREAM[0] + ka, cz + RIPPLE_PHASE_STREAM[1]);
  const span = RIPPLE_CELL_TILES - 2 * RIPPLE_CENTRE_MARGIN_TILES;
  const centreX = cx * RIPPLE_CELL_TILES + RIPPLE_CENTRE_MARGIN_TILES + span * hx;
  const centreZ = cz * RIPPLE_CELL_TILES + RIPPLE_CENTRE_MARGIN_TILES + span * hz;
  const x = tSec / RIPPLE_LIFE_S + hp;
  const u = x - Math.floor(x);
  const radius = RIPPLE_RING_TILES * u;
  const dx = px - centreX;
  const dz = pz - centreZ;
  const d = Math.hypot(dx, dz);
  const band = clamp01(1 - Math.abs(d - radius) / RIPPLE_BAND_HALF_TILES);
  return { s: (1 - u) * band * Math.sign(d - radius), dx, dz, d };
}

/**
 * The ripples at a point on the ground, at sim time `tSec`: the summed,
 * UNCAPPED horizontal normal offset and the swing. `rippleAt` is the capped
 * one the shader uses; this exists so a test can see the cap bind.
 */
export function rippleRaw(px: number, pz: number, tSec: number): Ripple {
  const cx = Math.floor(px / RIPPLE_CELL_TILES);
  const cz = Math.floor(pz / RIPPLE_CELL_TILES);
  let ox = 0;
  let oz = 0;
  let swing = 0;
  for (let k = 0; k < RIPPLES_PER_CELL; k++) {
    const r = ringAt(px, pz, tSec, cx, cz, k);
    if (r.d > 1e-5) {
      ox += (r.dx / r.d) * r.s * RIPPLE_TILT_TAN;
      oz += (r.dz / r.d) * r.s * RIPPLE_TILT_TAN;
    }
    swing += r.s;
  }
  return { offsetX: ox, offsetZ: oz, swing: Math.max(-1, Math.min(1, swing)) };
}

/** `rippleRaw`, with the summed offset capped at `RIPPLE_TILT_DEG`. */
export function rippleAt(px: number, pz: number, tSec: number): Ripple {
  const raw = rippleRaw(px, pz, tSec);
  const [ox, oz] = capOffset(raw.offsetX, raw.offsetZ);
  return { offsetX: ox, offsetZ: oz, swing: raw.swing };
}

/**
 * WATER GLITTER (GH-1361 slice 2: technique W, the lead's rulings D3 and D5 of 16 Nov 2026).
 *
 * With this camera and this sun a flat water surface never mirrors the sun to the viewer (the half-vector is 38 degrees off
 * vertical, a ripple tilts 8), so this is a stylised term: a raindrop's crown makes a steep facet that lives for an instant, and a
 * few of them face the sun. The water plane is cut into cells that are SQUARE ON SCREEN; each cell draws once per epoch, on the SIM
 * clock, whether its facet fires (`GLITTER_DENSITY`, 2%), and a firing cell shows ONE round dot that rises and dies inside the
 * epoch. The shader adds `the sun's shadowed colour x uGlitterGain x glitterAt x glitterShore x coverage x glitterSight` to the direct specular.
 *
 * **Never through the fog of war.** The fog pass dims explored ground by 0.4 only, and an HDR dot survives that and blooms, so the
 * term is multiplied by `glitterSight` of the SAME shroud texture, BEFORE bloom: exactly 0 over every tile that is not in sight now.
 */
/** The chance a cell's facet fires in one epoch (ruling D3: 2% density). */
export const GLITTER_DENSITY = 0.02;
/** A cell's side, in tiles across the screen. */
export const GLITTER_CELL_TILES = 0.07;
/** A dot's half-brightness radius, in the same unit; it falls from its very centre to nothing at twice this. A glint is a point, so it
 *  keeps about one size on SCREEN: `GLITTER_DOT_PIXELS` pixels, never less than `GLITTER_DOT_TILES` (close up) and never more than
 *  `GLITTER_DOT_MAX_TILES` (far out: twice it is half a cell). A bigger dot close up read as a lamp, a smaller one was gone at zoom 1. */
export const GLITTER_DOT_TILES = 0.012;
export const GLITTER_DOT_MAX_TILES = 0.0175;
export const GLITTER_DOT_PIXELS = 1.6;
/** One epoch, seconds of sim time. */
export const GLITTER_LIFE_S = 0.5;
/** The rise and the fall, as shares of an epoch: a flash that dies away, with no time held at full. */
export const GLITTER_ATTACK = 0.15;
export const GLITTER_DECAY = 0.85;
/** The camera's right and forward axes on the ground, per component, and the ground's foreshortening along forward: the camera is
 *  dimetric and never turns (`camera.ts`; `wet-shading.test.ts` pins both against `VIEW_DIRECTION`). */
export const GLITTER_AXIS = Math.SQRT1_2;
export const GLITTER_FORESHORTEN = 0.5;
/**
 * The shroud value (0..1) at which a dot starts to show, and where it is full. A tile that is NOT in sight reads at most 0.876 at any
 * point of it, whatever its neighbours are (the corner of one explored tile in the middle of ground in sight, after the 3x3 blur and
 * the bilinear sample), so below 0.88 there is no glitter at all. `wet-shading.test.ts` measures that.
 */
export const GLITTER_SIGHT_LO = 0.88;
export const GLITTER_SIGHT_HI = 1;
/** The soft water mask at which a dot starts to show and where it is full, read ONCE, at the dot's own centre: a dot by the bank is
 *  dimmer as a whole, not cut in half. */
export const GLITTER_SHORE_LO = 0.65;
export const GLITTER_SHORE_HI = 0.8;
/** Fresh `tileHash` streams, as the ripples' are; the epoch steps the first coordinate by a stride. */
export const GLITTER_PHASE_STREAM: readonly [number, number] = [16033, 16141];
export const GLITTER_FIRE_STREAM: readonly [number, number] = [16253, 16361];
export const GLITTER_EPOCH_STRIDE = 797;

/** How much of a dot the fog of war lets through, from the shroud texture's value (0 never seen, 0.502 explored, 1 in sight). */
export function glitterSight(shroud: number): number {
  return smoothstep(GLITTER_SIGHT_LO, GLITTER_SIGHT_HI, shroud);
}

/** The world `(x, z)` of the middle of the glitter cell that holds `(px, pz)`: where the dot is, and where its bank test is made. */
export function glitterCentre(px: number, pz: number): [number, number] {
  const cx = Math.floor(((px - pz) * GLITTER_AXIS) / GLITTER_CELL_TILES);
  const cy = Math.floor(((px + pz) * GLITTER_AXIS * GLITTER_FORESHORTEN) / GLITTER_CELL_TILES);
  const right = (cx + 0.5) * GLITTER_CELL_TILES;
  const forward = ((cy + 0.5) * GLITTER_CELL_TILES) / GLITTER_FORESHORTEN;
  return [(right + forward) * GLITTER_AXIS, (forward - right) * GLITTER_AXIS];
}

/** How much of a dot shows this close to the bank, from the soft water mask at the dot's centre. */
export function glitterShore(m: number): number {
  return smoothstep(GLITTER_SHORE_LO, GLITTER_SHORE_HI, m);
}

/** A dot's brightness over its epoch, `u` in 0..1: 0 at both ends. */
export function glitterEnvelope(u: number): number {
  return smoothstep(0, GLITTER_ATTACK, u) * (1 - smoothstep(1 - GLITTER_DECAY, 1, u));
}

/**
 * The glitter at world `(px, pz)`, sim time `tSec`, 0..1. `pixelTiles` is one pixel's size on screen in tiles: it sets the dot's
 * size, and a dot smaller than a pixel is dimmed by its area instead of flickering in and out between pixels.
 */
export function glitterAt(px: number, pz: number, tSec: number, pixelTiles = 0): number {
  const qx = (px - pz) * GLITTER_AXIS;
  const qy = (px + pz) * GLITTER_AXIS * GLITTER_FORESHORTEN;
  const cx = Math.floor(qx / GLITTER_CELL_TILES);
  const cy = Math.floor(qy / GLITTER_CELL_TILES);
  const age = tSec / GLITTER_LIFE_S + tileHash(cx + GLITTER_PHASE_STREAM[0], cy + GLITTER_PHASE_STREAM[1]);
  const epoch = Math.floor(age);
  if (tileHash(cx + GLITTER_FIRE_STREAM[0] + epoch * GLITTER_EPOCH_STRIDE, cy + GLITTER_FIRE_STREAM[1]) >= GLITTER_DENSITY) return 0;
  const d = Math.hypot(qx - (cx + 0.5) * GLITTER_CELL_TILES, qy - (cy + 0.5) * GLITTER_CELL_TILES);
  const radius = Math.min(GLITTER_DOT_MAX_TILES, Math.max(GLITTER_DOT_TILES, GLITTER_DOT_PIXELS * pixelTiles));
  const area = Math.min(1, (2 * radius) / Math.max(pixelTiles, 1e-5));
  return (1 - smoothstep(0, 2 * radius, d)) * area * area * glitterEnvelope(age - epoch);
}
