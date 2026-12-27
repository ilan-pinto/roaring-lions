/**
 * GH-1197 P4, GH-1947: real breaches in buildings -- the bookkeeping and the constants (design section 3a; explosion-physics 7.6).
 *
 * A hole is a patch of WORLD space (a standing building is frozen in place, `freezeStatic`, so its world frame IS its
 * object frame scaled and moved once): a centre on the wall or roof, a SHAPE, a half-width and half-height in its own plane
 * (x along the wall or roof, y up the wall), an axis (the facade's outward normal for a wall hit, UP for a round that lands on
 * the roof) and a depth along it. The building's own material clone discards every fragment inside the opening
 * (`holed-material.ts`); `building-holes-shapes.ts` decides what each shape looks like, once, against `Ops<T>`.
 *
 * - **Shapes** (`HOLE_SHAPE_ID`): `pitted` (no discard: a field of 6-10 pits), `ragged` (an angular, toothed polygon, stepped by
 *   course on a wall), `coursed` (the edge quantised to brick courses, a tank round), `cut` (a door cut, its jambs chipped per
 *   course, a placed charge), `bay` (an angular 5-vertex tear). GH-1947's photographs: no opening is round (Q < 0.70).
 * - **At most 6 holes a building** (`HOLE_CAP`). A hit within `HOLE_GROW_WITHIN` (1.2) of a hole's larger half-extent from its
 *   centre grows that hole by 25% (both half-extents, and its spall and soot, by one factor), capped at 1.6x its class
 *   half-width, instead of taking a slot; a seventh distinct hit grows the nearest hole. A battered building reads as more
 *   and bigger breaches, never a sieve.
 * - **Soot, not char** (7.6): a radial halo centred on the hole, never shifted upward (the upward V is a fire pattern).
 *
 * Pure and three-free. Presentation only.
 */
import type { MunitionHoleRow } from '../munitions';
import { VIEW_DIRECTION } from '../camera';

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

/** The angular noise's octaves (the soot streaks). */
export const HOLE_EDGE_OCTAVES = 4;
/** Lattice cells around the circle at the first octave; each octave doubles them. */
export const HOLE_EDGE_CELLS = 4;
/** A `coursed` opening is rows this tall (about 0.24 m), each row's half-width snapped to this step: the half-offset of a masonry
 *  unit about 0.13 t (0.4 m) long, so 0.065 t (0.2 m), and never under one step (a row is never closed inside the opening). */
export const HOLE_COURSE_TILES = 0.08;
export const HOLE_BRICK_STEP_TILES = 0.065;
/** The per-row jitter, in steps: `(h - 0.5) x 1.5` before the snap, so a row lands a step either side of its ellipse. */
export const HOLE_COURSE_JITTER = 1.5;
/** A `cut` rectangle's head and sill each wander by up to this (straight, never ragged). */
export const HOLE_CUT_JITTER_TILES = 0.01;
/** GH-1947 photographs (explosion-physics §7.6.1, S77): a `cut`'s jambs break at the joints, so each course's end sits up to
 *  this either side of the half-width (about 12 cm, a chipped block end), hashed per course and side. */
export const HOLE_CUT_CHIP_TILES = 0.04;
/**
 * GH-1947 photographs (§7.6.1, S74, S76): an opening is an angular POLYGON, never an oval. Its vertices sit at even turns from
 * a seeded start, each at its own hashed radius `R_MIN + R_SPAN h` of the half-extents, joined by straight edges, so a short
 * vertex is a re-entrant notch.
 * - `ragged` (an RPG, a Hellfire, a mortar, a 155): 7 vertices at 0.45-1.2, stretched 1-1.6x along one axis (a wall's
 *   horizontal; a roof's x or y, hashed) at its area. On a WALL it is then stepped by course (S77): each course takes the
 *   polygon's span at its own middle height, so the sides step and the head and sill are flat.
 * - `bay` (an air strike): 5 vertices at 0.8-1.8, on its authored 0.80 x 0.55 aspect.
 * - The spall: a 6-vertex polygon at 0.55-1.25 of `spall` (the plaster flakes, larger than the hole and lopsided, S78).
 */
export const HOLE_SHARD_N = 7;
export const HOLE_SHARD_R_MIN = 0.55;
export const HOLE_SHARD_R_SPAN = 1.1;
export const HOLE_SHARD_STRETCH = 0.8;
export const HOLE_BAY_N = 5;
export const HOLE_BAY_R_MIN = 0.8;
export const HOLE_BAY_R_SPAN = 1.0;
/** S74, S76: the edge chips. The turn is cut into 20 sectors, each sector's radius taken down by up to 20% (hashed): a
 *  radial notch at every sector boundary, so the edge is toothed, never a smooth chord. */
export const HOLE_TEETH_CELLS = 24;
export const HOLE_TOOTH_DEPTH = 0.3;
/** A wall's `ragged` opening steps by course only from three courses tall: a smaller one (an RPG's) is the toothed polygon. */
export const HOLE_STEP_MIN_COURSES = 1.5;
/** The early-out's reach past the opening, in half-extents, before the cracks: the longest stretched shard vertex is
 *  1.65 x sqrt(1.8) = 2.2 half-extents out, so 2.4 never clips an opening. */
export const HOLE_REACH_EXT = 2.4;
/** A wall hole whose ray misses the wall is put on the drawn mesh's face, its opening at least this far under the mesh's top
 *  (the parapet and roof slab stay whole). */
export const HOLE_SNAP_HEAD_TILES = 0.1;
/** ...and the wall is looked for at that height and up to five 0.15 t steps lower (past a window or a door). */
export const HOLE_SNAP_TRIES = 6;
export const HOLE_SNAP_STEP_TILES = 0.15;
/** RL Old Mac's final crop of the 155 (S76): on a ROOF the light spall is only a thin, jagged rim round the opening, its width
 *  stepped per sector (32 round the turn, each `RIM (0.25 + 1.5 h)`, 0.015-0.105 t) past the edge: broken concrete, never a smooth
 *  band, so the dark through-opening is the bulk of the hole. */
export const HOLE_SPALL_ROOF_RIM_TILES = 0.06;
export const HOLE_SPALL_ROOF_RIM_CELLS = 32;
export const HOLE_SPALL_N = 6;
export const HOLE_SPALL_R_MIN = 0.55;
export const HOLE_SPALL_R_SPAN = 0.7;
/** GH-1947 photographs (§7.6.1, S76): a reinforced slab keeps SOME of its bars, on the slab's two axes, one every 0.07 t
 *  (about 20 cm): 45% survive. Inside the opening a bar is a STUB from the edge, broken off 0.15-0.75 extents in, and bent as it
 *  goes (its line moves `BEND (h - 0.5) d^2` at depth `d` into the hole: it droops). Across the spall it lies straight. */
export const HOLE_REBAR_SPACING_TILES = 0.07;
export const HOLE_REBAR_KEEP = 0.45;
/** GH-1971: 0.3-1.0 extents (it was 0.15-0.75): a bar now HANGS into the hole (S76), so its length is mostly a drop. */
export const HOLE_REBAR_STUB_MIN = 0.3;
export const HOLE_REBAR_STUB_SPAN = 0.7;
/** ...and never shorter than this (0.18 m): a mortar's small hole still shows its bars at zoom 4 (RL Old Mac's crops). */
export const HOLE_REBAR_STUB_FLOOR_TILES = 0.12;
/** A stub runs straight `KINK_AT` into the opening, then kinks off at up to `KINK` (a slope; hashed per bar, either way): it
 *  bends down into the hole (S76; RL Old Mac's last round). */
export const HOLE_REBAR_KINK = 2;
export const HOLE_REBAR_KINK_AT = 0.02;
/** Outside the opening a bar shows only this far past the broken edge (S76: the bars are in the hole and at its rim). */
export const HOLE_REBAR_RIM_TILES = 0.06;
/**
 * GH-1971 (S76, S81): a bar HANGS. Past `KINK_AT` it sags under its own weight to a depth `z = HANG x h x d^2 / len` at `d`
 * into the opening (`h` hashed per bar, `HANG_MIN`-1), and is drawn where the camera SEES it: shifted across its line by
 * `VIEW x z`, the camera's horizontal reach per unit of depth across a roof's plane (`VIEW_DIRECTION`: plane x is world z,
 * plane y world x). The camera is fixed, so painting the bar there on the slab's top face is the same pixel as a bar hanging at
 * that depth: a sloped projection, no geometry. At the tip a long bar hangs about 60 degrees down.
 */
export const HOLE_REBAR_HANG = 0.8;
export const HOLE_REBAR_HANG_MIN = 0.5;
export const HOLE_REBAR_VIEW_X = VIEW_DIRECTION.z / VIEW_DIRECTION.y;
export const HOLE_REBAR_VIEW_Y = VIEW_DIRECTION.x / VIEW_DIRECTION.y;
/** On the camera's half of the opening a bar hangs under the near slab, out of sight: only this fraction of its length shows
 *  (its broken end past the rim, before it bends away). */
export const HOLE_REBAR_NEAR_LEN = 0.3;
/** A bar's tone (S81: rust lit from above, darker in its own shade): RUST (`terracotta.1`) at its edges, the crack's near-black
 *  over the inner `CORE` of its width, so it reads against the black void and against the light rim alike. */
export const HOLE_REBAR_CORE = 0.5;
/** A roof hole's dark inside (RL Old Mac's last rounds, S76: the hole is DARK): everything of the building more than the slab's
 *  thickness (`HOLE_SIDE_DEPTH_TILES`) under the roof plane, floors and the walls' inner faces alike, down to `DEEP` tiles,
 *  where its line of sight to the camera crosses the hole's outline, take `shadow.1` (the crack colour: it stays dark under the sun the
 *  hole lets in) with lighter debris chunks (0.04 t cells, 20% of them `shadow.1` toward the interior by `DEBRIS_LIGHT`), never
 *  discarded. */
export const HOLE_DEEP_TILES = 3;
export const HOLE_DEBRIS_CELL_TILES = 0.04;
export const HOLE_DEBRIS_KEEP = 0.2;
export const HOLE_DEBRIS_LIGHT = 0.5;
/** S77: rubble heaped on a breach's sill. A `coursed` opening keeps a band 0.06 t tall above its lowest course's foot, in
 *  0.025 t chunks, 55% of them (hashed): half the scar's tone, half the lip's. */
export const HOLE_RUBBLE_TILES = 0.06;
export const HOLE_RUBBLE_CELL_TILES = 0.025;
export const HOLE_RUBBLE_KEEP = 0.55;
/** GH-1947 photographs (§7.6.1, S74, S75): soot is a lopsided FAN, not a ring: its alpha is `BASE + (1 - BASE) c` of the
 *  radial fall, `c = max(0, cos(th - phi))`, and it reaches `soot x (1 + REACH c)`: a wide, soft fan. On a WALL `phi` points
 *  DOWN the wall, within `WALL_SPREAD` (S75: the stain runs down); on a roof it is hashed. */
export const HOLE_SOOT_WALL_SPREAD = 1.2;
/** RL Old Mac's last look round against S75: the stain is a SMEAR, near-black with a defined, irregular edge, not a gradient.
 *  It reaches `soot x (UP + REACH c)` (0.5x against its direction, 2.5x along it), its edge lobed by the angular noise to
 *  `EDGE_BASE + EDGE_AMP n` of that, its fill near-constant (`HOLD + (1 - HOLD) fall`) and its colour going to `shadow.1` as
 *  `sqrt(fall)`. It paints only where no mark is (running alpha under `GATE`), so the crater, lip, bars and rubble stay. */
export const HOLE_SOOT_UP = 0.5;
export const HOLE_SOOT_FAN_REACH = 2;
/** GH-3031: a `cut` (a placed charge's door cut) stands with its foot on the ground, so a smear DOWN the wall has no wall
 *  to run down: it showed as a dark dome beside the opening, cut off by the ground (the lead's pictures of 23 Dec). The
 *  first cure, an even near-black band round the outline, read as a drawn outline round a door. The photographs of
 *  openings made by charges (three, links in the GH-3031 notes) show a pale wall with LITTLE soot: patches at a few
 *  places on the edge, soft, and fresh broken material only where a piece broke away. So a wall cut's soot is:
 *  - WHERE: `w`, 0 to 1 round the outline. `(n(theta) - CLEAN) x GAIN` clamped leaves about two fifths of the edge clean;
 *    it is scaled `HEAD` at the head rising to 1 at the foot, and `CORNER x n` is added near each of the four corners.
 *  - HOW FAR: `soot x (THIN + (1 - THIN) w) x min(BASE + STREAK x n(4 theta)^2, CAP)` out from the opening's AUTHORED
 *    rectangle (not its chipped outline, whose course steps would band the soot): 0.03 t where it is weak, streaks to 0.42 t.
 *  - HOW DARK: `ALPHA x w x fade^2`, `fade` 1 at the outline and 0 at its reach: no hard outer edge. Its colour is the halo
 *    (`gunmetal.3`) alone, never taken toward `shadow.1`, so the wall's own texture shows through it everywhere.
 *  No texture is read: the same two noise calls as the smear's edge. */
export const HOLE_CUT_SOOT_ALPHA = 0.75;
export const HOLE_CUT_SOOT_CLEAN = 0.42;
export const HOLE_CUT_SOOT_GAIN = 6;
export const HOLE_CUT_SOOT_HEAD = 0.35;
export const HOLE_CUT_SOOT_CORNER = 1;
export const HOLE_CUT_SOOT_BASE = 0.25;
/** The reach of the weakest soot, as a share of the strongest's. */
export const HOLE_CUT_SOOT_THIN = 0.4;
export const HOLE_CUT_SOOT_STREAK = 2.2;
/** No streak past this many `soot_tiles` from the outline: inside the hole's early-out reach from its centre. */
export const HOLE_CUT_SOOT_CAP = 1.4;
/** GH-3031: a wall cut has no lip all the way round (it read as a second drawn line). Fresh stone shows only where a
 *  stone broke: on a jamb, the courses whose chip hash is above `FRESH_CHIP` (the courses the opening is widest at,
 *  a fifth of them); on the head, `FRESH_HEAD_KEEP` of its `FRESH_HEAD_CELL`-wide cells (one cell of five on average:
 *  wider cells or more of them lit the whole head on one seed in six). Each is `FRESH_TILES` deep and
 *  drawn as the spall is (the scar, one ramp step lighter than the wall). */
export const HOLE_CUT_FRESH_TILES = 0.045;
export const HOLE_CUT_FRESH_CHIP = 0.8;
export const HOLE_CUT_FRESH_HEAD_KEEP = 0.2;
export const HOLE_CUT_FRESH_HEAD_CELL = 0.065;
/** A roof's smear is a modest lopsided patch, 0.7-1.3x its radius: nothing runs downhill on a flat slab. */
export const HOLE_SOOT_ROOF_UP = 0.7;
export const HOLE_SOOT_ROOF_REACH = 0.6;
/** The edge: `BASE + AMP n(th) + STREAK n(4 th)` of the reach, the second noise four times finer (the streaks and fingers). */
export const HOLE_SOOT_EDGE_BASE = 0.45;
export const HOLE_SOOT_EDGE_AMP = 0.35;
export const HOLE_SOOT_EDGE_STREAK = 0.2;
export const HOLE_SOOT_HOLD = 0.75;
/** The colour reaches `shadow.1` by half way in: `min(CORE_GAIN fall, 1)` (a near-black core, luma under 20 on a lit wall). */
export const HOLE_SOOT_CORE_GAIN = 2;
export const HOLE_SOOT_GATE = 0.5;
/** The most cracks a hole carries (the shader's loop bound). */
export const HOLE_CRACKS = 6;
export const HOLE_CRACK_ROOT_RAD = (2.6 * Math.PI) / 180;
export const HOLE_CRACK_ALPHA = 0.9;
/** RL Old Mac's crops against the photographs (S74, S77): a crack line is lighter than the pits and bars (alpha 0.5), and
 *  BROKEN: cut into 0.025 t cells along its length, 60% of them drawn (hashed per crack and cell). */
export const HOLE_CRACK_LINE_ALPHA = 0.5;
export const HOLE_CRACK_DASH_TILES = 0.025;
export const HOLE_CRACK_DASH_KEEP = 0.6;
/** A crack's length is `reach x extent x (0.5 + 0.5 h)`. */
export const HOLE_CRACK_LEN_MIN = 0.5;
/** A stair-step crack (a `coursed` hole's): its half-width, tiles. */
export const HOLE_STAIR_HALF_WIDTH = 0.012;
/** The broken wall's thickness: a band one ramp key darker, just outside the cut (mock v2). */
export const HOLE_LIP_TILES = 0.03;
/** Soot: `gunmetal.3` at the rim toward `shadow.1` at the core, alpha 0.8 at the centre falling to 0 at `soot_tiles`, with
 *  faint radial streaks `0.75 + 0.25 n(theta)`. */
export const HOLE_SOOT_ALPHA = 1;
export const HOLE_SOOT_STREAK_BASE = 0.75;
export const HOLE_SOOT_STREAK_AMP = 0.25;
/** The spall (its outline is `HOLE_SPALL_N` below): alpha. Its colour is the SCAR, one ramp step LIGHTER than the wall
 *  (fresh stone and concrete under the plaster, S74, S78): a light crater round the entry. */
export const HOLE_SPALL_ALPHA = 0.85;
/** A bar's half-width, tiles (about 7 cm drawn, 4 px at zoom 4: a thin line, S76; much wider, the kept stubs filled half the hole).
 *  GH-1971: 0.012 (was 0.01), so its rust edges and dark core each hold a pixel or two at zoom 4. */
export const HOLE_REBAR_HALF_WIDTH = 0.012;
/** A `pitted` hole's pits: 6 + floor(5 h) of them (6-10), centred inside 0.75 of the soot radius, each `soot x (0.12 + 0.13 h)` in radius, so wholly inside it. */
export const HOLE_PITS_MIN = 6;
export const HOLE_PITS_SPAN = 5;
export const HOLE_PITS_MAX = HOLE_PITS_MIN + HOLE_PITS_SPAN - 1;
export const HOLE_PIT_REACH = 0.75;
export const HOLE_PIT_R_MIN = 0.12;
export const HOLE_PIT_R_SPAN = 0.13;
/** The interior through a hole: the darkest key of the wall's ramp, this far toward `shadow.1` (a dark room, S76): all the way, since a
 *  floor seen through a roof hole is often a BACK face (the house's floors face down) lit by the sun the hole lets in. */
export const HOLE_INTERIOR_TOWARD_CHAR = 1;
/** A hole's seed stays under this, so `seed x 128 + row` stays under 2^22, where `tileHash`'s double products are exact
 *  and match the GLSL's `uint` arithmetic bit for bit (`../../tile-hash.ts`). */
export const HOLE_SEED_LIMIT = 4096;
/** Hash rows (`seed x 128 + row`; a noise takes four, one a octave): the soot streaks 8-11, then single rows. (0-3 and 16-19
 *  were the retired noisy-ellipse edge and spall ring, before GH-1947's photographs.) */
export const HOLE_SALT_STREAK = 8;
/** The roof spall rim's width noise (rows 16-19). */
export const HOLE_SALT_ROOF_RIM = 16;
export const HOLE_SALT_CRACK_ANGLE = 64;
export const HOLE_SALT_CRACK_LEN = 80;
export const HOLE_SALT_COURSE = 96;
export const HOLE_SALT_SIDE_Y = 101;
export const HOLE_SALT_PIT_N = 102;
export const HOLE_SALT_PIT_ANGLE = 104;
export const HOLE_SALT_PIT_RADIUS = 105;
export const HOLE_SALT_PIT_SIZE = 106;
/** GH-1947 (the photographs): the shard and bay polygon's vertex radii (row), its start turn, stretch and stretch axis (row,
 *  columns 0-2); the spall polygon's radii and its start turn; the soot fan's direction; the rebar survivors along x and y;
 *  a `cut`'s chipped jambs, left and right. */
export const HOLE_SALT_POLY = 32;
export const HOLE_SALT_POLY_TURN = 33;
export const HOLE_SALT_SPALL_POLY = 34;
export const HOLE_SALT_SPALL_TURN = 35;
export const HOLE_SALT_FAN = 36;
export const HOLE_SALT_TOOTH = 37;
export const HOLE_SALT_DASH = 38;
export const HOLE_SALT_RUBBLE = 42;
export const HOLE_SALT_RUBBLE_TONE = 43;
export const HOLE_SALT_REBAR_LEN_X = 44;
export const HOLE_SALT_REBAR_LEN_Y = 45;
export const HOLE_SALT_REBAR_BEND_X = 46;
export const HOLE_SALT_REBAR_BEND_Y = 47;
/** GH-1971: each bar's own hang (`HOLE_REBAR_HANG`). */
export const HOLE_SALT_REBAR_HANG_X = 49;
export const HOLE_SALT_REBAR_HANG_Y = 50;
export const HOLE_SALT_DEBRIS = 48;
export const HOLE_SALT_REBAR_X = 40;
export const HOLE_SALT_REBAR_Y = 41;
export const HOLE_SALT_CHIP_L = 108;
export const HOLE_SALT_CHIP_R = 109;
/** GH-3031: which cells of a wall cut's head show fresh stone. */
export const HOLE_SALT_CUT_FRESH = 110;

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
