/**
 * GH-1197 P4, GH-1947: real breaches in buildings -- the bookkeeping and the constants (design section 3a; explosion-physics 7.6).
 *
 * A hole is a patch of WORLD space (a standing building is frozen in place, `freezeStatic`, so its world frame IS its
 * object frame scaled and moved once): a centre on the wall or roof, a SHAPE, a half-width and half-height in its own plane
 * (x along the wall or roof, y up the wall), an axis (the facade's outward normal for a wall hit, UP for a round that lands on
 * the roof) and a depth along it. The building's own material clone discards every fragment inside the opening
 * (`holed-material.ts`); `building-holes-shapes.ts` decides what each shape looks like, once, against `Ops<T>`.
 *
 * - **Shapes** (`HOLE_SHAPE_ID`): `pitted` (no discard: a field of 6-10 pits), `ragged` (a noisy ellipse), `coursed` (the edge
 *   quantised to brick courses, a tank round), `cut` (an axis-aligned rectangle, a placed charge), `bay` (a rectangle-ish bite).
 * - **At most 6 holes a building** (`HOLE_CAP`). A hit within `HOLE_GROW_WITHIN` (1.2) of a hole's larger half-extent from its
 *   centre grows that hole by 25% (both half-extents, and its spall and soot, by one factor), capped at 1.6x its class
 *   half-width, instead of taking a slot; a seventh distinct hit grows the nearest hole. A battered building reads as more
 *   and bigger breaches, never a sieve.
 * - **Soot, not char** (7.6): a radial halo centred on the hole, never shifted upward (the upward V is a fire pattern).
 *
 * Pure and three-free. Presentation only.
 */
import type { MunitionHoleRow } from '../munitions';

export const HOLE_CAP = 6;
export const HOLE_GROW_WITHIN = 1.2;
export const HOLE_GROW_FACTOR = 1.25;
export const HOLE_MAX_GROWTH = 1.6;
/** How far along its axis a hole cuts, either side of its centre: the near wall, never the far one. */
export const HOLE_DEPTH_TILES = 0.6;
/** GH-1947: a hole's MARKS (cracks, rebar, pits, lip, spall, soot) sit on its own face only. A fragment whose face turns more than
 *  60 deg from the hole's axis (the roof behind a wall breach, a wall beside a roof bite) still loses what is inside the opening,
 *  but takes none of its marks: tested on the wall's plane, a stair-step crack's upright stroke drew a band across the roof. */
export const HOLE_FACE_COS = 0.5;
/** GH-1947: how deep a hole's opening cuts a face turned past `HOLE_FACE_COS` from its axis: a masonry wall's thickness (0.3 m), so
 *  the reveal through the wall goes and the roof slab or a floor behind a breach near the top of the wall stays. A face along the
 *  axis is still cut through the whole `HOLE_DEPTH_TILES`. */
export const HOLE_SIDE_DEPTH_TILES = 0.1;

export type HoleShape = 'pitted' | 'ragged' | 'coursed' | 'cut' | 'bay';
/** The shape ids the shader reads (`uRlHoleS.y`). */
export const HOLE_SHAPE_ID: Readonly<Record<HoleShape, number>> = { pitted: 0, ragged: 1, coursed: 2, cut: 3, bay: 4 };

/** A `ragged` edge's swing: `0.85 + 0.30 e`, so +-15% of the half-extent. */
export const HOLE_EDGE_BASE = 0.85;
export const HOLE_EDGE_AMP = 0.3;
export const HOLE_EDGE_OCTAVES = 4;
/** Lattice cells around the circle at the first octave; each octave doubles them. */
export const HOLE_EDGE_CELLS = 4;
/** A `bay`'s edge is a superellipse with milder noise: `0.93 + 0.14 e`. */
export const HOLE_BAY_BASE = 0.93;
export const HOLE_BAY_AMP = 0.14;
/** A `coursed` opening is rows this tall (about 0.24 m), each row's half-width snapped to this step: the half-offset of a masonry
 *  unit about 0.13 t (0.4 m) long, so 0.065 t (0.2 m), and never under one step (a row is never closed inside the opening). */
export const HOLE_COURSE_TILES = 0.08;
export const HOLE_BRICK_STEP_TILES = 0.065;
/** The per-row jitter, in steps: `(h - 0.5) x 1.5` before the snap, so a row lands a step either side of its ellipse. */
export const HOLE_COURSE_JITTER = 1.5;
/** A `cut` rectangle's sides each wander by up to this (straight, never ragged). */
export const HOLE_CUT_JITTER_TILES = 0.01;
/** The most cracks a hole carries (the shader's loop bound). */
export const HOLE_CRACKS = 6;
export const HOLE_CRACK_ROOT_RAD = (2.6 * Math.PI) / 180;
export const HOLE_CRACK_ALPHA = 0.9;
/** A crack's length is `reach x extent x (0.5 + 0.5 h)`. */
export const HOLE_CRACK_LEN_MIN = 0.5;
/** A stair-step crack (a `coursed` hole's): its half-width, tiles. */
export const HOLE_STAIR_HALF_WIDTH = 0.012;
/** The broken wall's thickness: a band one ramp key darker, just outside the cut (mock v2). */
export const HOLE_LIP_TILES = 0.03;
/** Soot: `gunmetal.3` at the rim toward `shadow.1` at the core, alpha 0.8 at the centre falling to 0 at `soot_tiles`, with
 *  faint radial streaks `0.75 + 0.25 n(theta)`. */
export const HOLE_SOOT_ALPHA = 0.8;
export const HOLE_SOOT_STREAK_BASE = 0.75;
export const HOLE_SOOT_STREAK_AMP = 0.25;
/** The spall ring: alpha, and its outer edge `spall x (0.7 + 0.3 n(theta))`; its colour is the lip toward the crack, this far. */
export const HOLE_SPALL_ALPHA = 0.85;
export const HOLE_SPALL_BASE = 0.7;
export const HOLE_SPALL_AMP = 0.3;
export const HOLE_SPALL_TOWARD_CRACK = 0.55;
/** The rebar cross: each line's half-width, tiles. */
export const HOLE_REBAR_HALF_WIDTH = 0.012;
/** A `pitted` hole's pits: 6 + floor(5 h) of them (6-10), centred inside 0.75 of the soot radius, each `soot x (0.12 + 0.13 h)` in radius, so wholly inside it. */
export const HOLE_PITS_MIN = 6;
export const HOLE_PITS_SPAN = 5;
export const HOLE_PITS_MAX = HOLE_PITS_MIN + HOLE_PITS_SPAN - 1;
export const HOLE_PIT_REACH = 0.75;
export const HOLE_PIT_R_MIN = 0.12;
export const HOLE_PIT_R_SPAN = 0.13;
/** The interior through a hole: the darkest key of the wall's ramp, this far toward `gunmetal.2`. */
export const HOLE_INTERIOR_TOWARD_CHAR = 0.6;
/** A hole's seed stays under this, so `seed x 128 + row` stays under 2^22, where `tileHash`'s double products are exact
 *  and match the GLSL's `uint` arithmetic bit for bit (`../../tile-hash.ts`). */
export const HOLE_SEED_LIMIT = 4096;
/** Hash rows (`seed x 128 + row`; a noise takes four, one a octave): the edge 0-3, the soot streaks 8-11, the spall edge 16-19,
 *  then single rows. */
export const HOLE_SALT_EDGE = 0;
export const HOLE_SALT_STREAK = 8;
export const HOLE_SALT_SPALL = 16;
export const HOLE_SALT_CRACK_ANGLE = 64;
export const HOLE_SALT_CRACK_LEN = 80;
export const HOLE_SALT_COURSE = 96;
export const HOLE_SALT_SIDE_X = 100;
export const HOLE_SALT_SIDE_Y = 101;
export const HOLE_SALT_PIT_N = 102;
export const HOLE_SALT_PIT_ANGLE = 104;
export const HOLE_SALT_PIT_RADIUS = 105;
export const HOLE_SALT_PIT_SIZE = 106;

/** A class's hole in tiles, as `munitions.json` authors it. */
export interface HoleSpec {
  readonly shape: HoleShape;
  readonly hw: number;
  readonly hh: number;
  readonly spall: number;
  readonly soot: number;
  readonly crackCount: number;
  readonly crackReach: number;
  readonly rebar: boolean;
}

export function holeSpecOf(row: MunitionHoleRow): HoleSpec {
  return {
    shape: row.shape,
    hw: row.half_width_tiles,
    hh: row.half_height_tiles,
    spall: row.spall_tiles ?? 0,
    soot: row.soot_tiles,
    crackCount: row.cracks.count,
    crackReach: row.cracks.reach,
    rebar: row.rebar === true,
  };
}

export interface Hole {
  /** Centre, world. */
  readonly c: readonly [number, number, number];
  /** Unit axis, world: the wall's outward normal, or up. */
  readonly axis: readonly [number, number, number];
  /** Seeds the edge, the cracks and the pits; a non-negative integer under `HOLE_SEED_LIMIT`. */
  readonly seed: number;
  /** `HOLE_SHAPE_ID`. */
  readonly shape: number;
  /** The opening's half-extents, tiles (grown by hits). */
  readonly hw: number;
  readonly hh: number;
  /** The broken ring's and the soot's radii, tiles (0 spall: none); they grow with the opening. */
  readonly spall: number;
  readonly soot: number;
  readonly crackCount: number;
  readonly crackReach: number;
  /** 1 for the rebar cross. */
  readonly rebar: number;
  /** The class half-width it was cut at: growth caps at `HOLE_MAX_GROWTH` of this. */
  readonly classHw: number;
}

/** A new hit: where, which way, its seed and what its class leaves. */
export interface HoleHit {
  readonly c: readonly [number, number, number];
  readonly axis: readonly [number, number, number];
  readonly seed: number;
  readonly spec: HoleSpec;
}

/** The hole's larger half-extent: what a crack's reach and the grow-within test are measured in. */
export function holeExtent(h: { readonly hw: number; readonly hh: number }): number {
  return Math.max(h.hw, h.hh);
}

function dist(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function grown(h: Hole): Hole {
  const k = Math.min(HOLE_GROW_FACTOR, (h.classHw * HOLE_MAX_GROWTH) / h.hw);
  return { ...h, hw: h.hw * k, hh: h.hh * k, spall: h.spall * k, soot: h.soot * k };
}

function fresh(hit: HoleHit): Hole {
  const s = hit.spec;
  return {
    c: hit.c, axis: hit.axis, seed: hit.seed, shape: HOLE_SHAPE_ID[s.shape], hw: s.hw, hh: s.hh, spall: s.spall, soot: s.soot,
    crackCount: s.crackCount, crackReach: s.crackReach, rebar: s.rebar ? 1 : 0, classHw: s.hw,
  };
}

/**
 * The holes after `hit`: the nearest hole within `HOLE_GROW_WITHIN` of its own extent grows; otherwise a new hole while
 * there is a slot; otherwise the nearest grows. Pure: a new array, the old one untouched.
 */
export function addHole(holes: readonly Hole[], hit: HoleHit): Hole[] {
  let nearest = -1;
  let nearestD = Infinity;
  for (let i = 0; i < holes.length; i++) {
    const d = dist(holes[i].c, hit.c);
    if (d < nearestD) {
      nearestD = d;
      nearest = i;
    }
  }
  const out = holes.slice();
  if (nearest >= 0 && nearestD < HOLE_GROW_WITHIN * holeExtent(holes[nearest])) {
    out[nearest] = grown(holes[nearest]);
    return out;
  }
  if (holes.length < HOLE_CAP) {
    out.push(fresh(hit));
    return out;
  }
  out[nearest] = grown(holes[nearest]);
  return out;
}

/** The tangent basis a hole measures theta in (the GLSL's `rlHoleBasis`): any unit `t` perpendicular to the axis, and
 *  `b = axis x t`. The helper is world up, or world x for an up axis. */
export function holeBasis(axis: readonly [number, number, number]): { t: [number, number, number]; b: [number, number, number] } {
  const h: [number, number, number] = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  // t = normalize(h x axis)
  let t: [number, number, number] = [h[1] * axis[2] - h[2] * axis[1], h[2] * axis[0] - h[0] * axis[2], h[0] * axis[1] - h[1] * axis[0]];
  const tl = Math.hypot(t[0], t[1], t[2]);
  t = [t[0] / tl, t[1] / tl, t[2] / tl];
  const b: [number, number, number] = [axis[1] * t[2] - axis[2] * t[1], axis[2] * t[0] - axis[0] * t[2], axis[0] * t[1] - axis[1] * t[0]];
  return { t, b };
}
