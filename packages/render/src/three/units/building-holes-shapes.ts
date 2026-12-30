/**
 * GH-1947: what a hit leaves in a wall or roof -- the SHAPE of the opening and every mark round it, written ONCE against
 * `Ops<T>` / `IntOps<T>` (the pattern of `building-cut-maths.ts`): the node twin runs it on TSL nodes, the specs run it on
 * numbers (`holeAt`, this file's TypeScript mirror), and `HOLES_PARS_GLSL` (`holed-material.ts`) is its line-for-line GLSL text,
 * pinned by `holed-material.test.ts` and held to the same fragments by the number oracle in `building-cut.node.test.ts`.
 *
 * Everything is in the hole's own plane, tiles: `x` along the wall or roof, `y` up the wall (or the roof's second axis).
 *
 * - `pitted` (a grenade, a vest): NO discard. 6-10 dark pits scattered inside the soot radius.
 * GH-1947, the lead on the first crops: "no round cuts". From the photographs (explosion-physics §7.6.1), no opening is an oval;
 * `building-holes-circularity.test.ts` holds every class under Q 0.70 on every seed.
 * - `ragged` (an RPG, a Hellfire, a mortar, a 155): an angular 7-vertex polygon (`holePolyEdgeOps`), stretched along one axis;
 *   on a wall stepped by course (each course takes the polygon's span at its own middle height).
 * - `coursed` (a tank round): rows `HOLE_COURSE_TILES` tall; each row's half-width is the ellipse's at that height, jittered per
 *   row, snapped to `HOLE_BRICK_STEP_TILES`: a toothed, stepped outline, and stair-step cracks from its corners.
 * - `cut` (a placed charge): a door-shaped cut, its head and sill straight, each course's jamb chipped at its own joint.
 * - `bay` (an air strike): an angular 5-vertex polygon on its authored aspect.
 * - **Soot** (every shape): out to `soot`, dark `gunmetal.3` toward `shadow.1` at the core, faint streaks from a seeded angular
 *   noise, and a lopsided FAN (S74, S75): strongest toward a hashed direction. NOT shifted up (7.6: the upward V is a fire's).
 * - **Spall** (where `spall` > 0): the plaster flakes, a toothed 6-vertex polygon out to 0.55-1.25 x `spall`. No discard.
 * - **Rebar** (a reinforced slab): the mesh left across the opening and the spall, on the plane's two axes, one bar every
 *   0.07 t, 60% of them kept (S76). A bar inside the opening is not discarded.
 *
 * Pure and three-free. Presentation only.
 */
import type { IntOps, Ops } from '../fog-ops';
import { NUMBER_INT_OPS, NUMBER_OPS } from '../fog-ops';
import { tileHashOps } from '../../tile-hash';
import {
  HOLE_BAY_N,
  HOLE_BAY_R_MIN,
  HOLE_BAY_R_SPAN,
  HOLE_BRICK_STEP_TILES,
  HOLE_COURSE_JITTER,
  HOLE_COURSE_TILES,
  HOLE_CRACK_DASH_KEEP,
  HOLE_CRACK_DASH_TILES,
  HOLE_CRACK_LEN_MIN,
  HOLE_CRACK_ROOT_RAD,
  HOLE_CRACKS,
  HOLE_CUT_CHIP_TILES,
  HOLE_CUT_JITTER_TILES,
  HOLE_DEPTH_TILES,
  HOLE_EDGE_CELLS,
  HOLE_EDGE_OCTAVES,
  HOLE_LIP_TILES,
  HOLE_PIT_REACH,
  HOLE_PIT_R_MIN,
  HOLE_PIT_R_SPAN,
  HOLE_PITS_MAX,
  HOLE_PITS_MIN,
  HOLE_PITS_SPAN,
  HOLE_REACH_EXT,
  HOLE_REBAR_CORE,
  HOLE_REBAR_HANG,
  HOLE_REBAR_HANG_MIN,
  HOLE_REBAR_KINK,
  HOLE_REBAR_KINK_AT,
  HOLE_REBAR_NEAR_LEN,
  HOLE_REBAR_VIEW_X,
  HOLE_REBAR_VIEW_Y,
  HOLE_REBAR_HALF_WIDTH,
  HOLE_REBAR_KEEP,
  HOLE_REBAR_RIM_TILES,
  HOLE_REBAR_SPACING_TILES,
  HOLE_REBAR_STUB_FLOOR_TILES,
  HOLE_REBAR_STUB_MIN,
  HOLE_REBAR_STUB_SPAN,
  HOLE_RUBBLE_CELL_TILES,
  HOLE_RUBBLE_KEEP,
  HOLE_RUBBLE_TILES,
  HOLE_SALT_CHIP_L,
  HOLE_SALT_CHIP_R,
  HOLE_SALT_COURSE,
  HOLE_SALT_CRACK_ANGLE,
  HOLE_SALT_CRACK_LEN,
  HOLE_SALT_DASH,
  HOLE_SALT_FAN,
  HOLE_SALT_PIT_ANGLE,
  HOLE_SALT_PIT_N,
  HOLE_SALT_PIT_RADIUS,
  HOLE_SALT_PIT_SIZE,
  HOLE_SALT_POLY,
  HOLE_SALT_POLY_TURN,
  HOLE_SALT_REBAR_BEND_X,
  HOLE_SALT_ROOF_RIM,
  HOLE_SALT_REBAR_BEND_Y,
  HOLE_SALT_REBAR_HANG_X,
  HOLE_SALT_REBAR_HANG_Y,
  HOLE_SALT_REBAR_LEN_X,
  HOLE_SALT_REBAR_LEN_Y,
  HOLE_SALT_REBAR_X,
  HOLE_SALT_REBAR_Y,
  HOLE_SALT_RUBBLE,
  HOLE_SALT_RUBBLE_TONE,
  HOLE_SALT_SIDE_Y,
  HOLE_SALT_SPALL_POLY,
  HOLE_SALT_SPALL_TURN,
  HOLE_SALT_STREAK,
  HOLE_SHARD_N,
  HOLE_SHARD_R_MIN,
  HOLE_SHARD_R_SPAN,
  HOLE_SHARD_STRETCH,
  HOLE_SOOT_ALPHA,
  HOLE_SOOT_CORE_GAIN,
  HOLE_CUT_FRESH_CHIP,
  HOLE_CUT_FRESH_HEAD_CELL,
  HOLE_CUT_FRESH_HEAD_KEEP,
  HOLE_CUT_FRESH_TILES,
  HOLE_CUT_SOOT_ALPHA,
  HOLE_CUT_SOOT_BASE,
  HOLE_CUT_SOOT_CAP,
  HOLE_CUT_SOOT_CLEAN,
  HOLE_CUT_SOOT_CORNER,
  HOLE_CUT_SOOT_GAIN,
  HOLE_CUT_SOOT_HEAD,
  HOLE_CUT_SOOT_STREAK,
  HOLE_CUT_SOOT_THIN,
  HOLE_SALT_CUT_FRESH,
  HOLE_SOOT_EDGE_AMP,
  HOLE_SOOT_EDGE_BASE,
  HOLE_SOOT_EDGE_STREAK,
  HOLE_SOOT_FAN_REACH,
  HOLE_SOOT_HOLD,
  HOLE_SOOT_ROOF_REACH,
  HOLE_SOOT_ROOF_UP,
  HOLE_SOOT_UP,
  HOLE_SOOT_WALL_SPREAD,
  HOLE_SALT_TOOTH,
  HOLE_SPALL_N,
  HOLE_SPALL_ROOF_RIM_CELLS,
  HOLE_SPALL_ROOF_RIM_TILES,
  HOLE_SPALL_R_MIN,
  HOLE_SPALL_R_SPAN,
  HOLE_STAIR_HALF_WIDTH,
  HOLE_STEP_MIN_COURSES,
  HOLE_TEETH_CELLS,
  HOLE_TOOTH_DEPTH,
  holeBasis,
  type Hole,
} from './building-holes';

const TAU = 6.283185307179586;
const PI = 3.141592653589793;
/** An `out` distance no mark reaches: a `pitted` hole has no edge to be outside of. */
export const HOLE_FAR = 1000;

/** `Flow<T>` of `building-cut-maths.ts`, structurally (a value import of it would be a cycle). */
export interface HoleFlow<T> {
  when(cond: T, state: readonly T[], body: (state: readonly T[]) => readonly T[]): readonly T[];
}
const NUMBER_FLOW: HoleFlow<number> = { when: (cond, state, body) => (cond > 0.5 ? body(state) : state) };

/** a < b as 0/1. */
const lt = <T>(o: Ops<T>, a: T, b: T): T => o.selectLt(a, b, o.lit(1), o.lit(0));
const not = <T>(o: Ops<T>, a: T): T => o.sub(o.lit(1), a);
/** c (0/1) ? x : y, exact (never a blend). */
const pick = <T>(o: Ops<T>, c: T, x: T, y: T): T => o.selectLt(o.lit(0.5), c, x, y);
/** shape == id, as 0/1. */
const isShape = <T>(o: Ops<T>, shape: T, id: number): T => lt(o, o.abs(o.sub(shape, o.lit(id))), o.lit(0.5));
/** lo <= v <= hi, as 0/1. */
const between = <T>(o: Ops<T>, v: T, lo: T, hi: T): T => o.mul(not(o, lt(o, v, lo)), not(o, lt(o, hi, v)));

/** `rlHoleHash(xi, yi)`: `tileHash`'s integer body, the top 24 bits as a float in [0, 1). `xi`, `yi` integer-valued floats. */
export function holeHashOps<T>(io: IntOps<T>, xi: T, yi: T): T {
  return io.toFloat01(tileHashOps(io, xi, yi));
}

/** `rlHoleNoise(theta, seed, salt)`: a periodic value-noise fbm in [0, 1], 4 octaves from 4 cells, on rows `seed x 128 + salt + o`. */
export function holeNoiseOps<T>(o: Ops<T>, io: IntOps<T>, theta: T, seed: T, salt: number): T {
  const turn = o.fract(o.div(theta, o.lit(TAU)));
  let sum = o.lit(0);
  let norm = 0;
  let amp = 1;
  for (let k = 0; k < HOLE_EDGE_OCTAVES; k++) {
    const cells = HOLE_EDGE_CELLS << k;
    const u = o.mul(turn, o.lit(cells));
    const fl = o.floor(u);
    // `int(floor(u)) % cells`: `fract` of a tiny negative angle is exactly 1, so floor(u) can be `cells`, which wraps to cell 0 (as
    // the GLSL's `%` does); `(i0 + 1) % cells` wraps the last cell to 0.
    const i0 = o.selectLt(fl, o.lit(cells), fl, o.sub(fl, o.lit(cells)));
    const next = o.add(i0, o.lit(1));
    const i1 = o.selectLt(next, o.lit(cells), next, o.lit(0));
    const fr = o.sub(u, fl);
    const s = o.mul(o.mul(fr, fr), o.sub(o.lit(3), o.mul(o.lit(2), fr)));
    const row = o.add(o.mul(seed, o.lit(128)), o.lit(salt + k));
    const a = holeHashOps(io, i0, row);
    const b = holeHashOps(io, i1, row);
    sum = o.add(sum, o.mul(o.lit(amp), o.mix(a, b, s)));
    norm += amp;
    amp *= 0.5;
  }
  return o.div(sum, o.lit(norm));
}

/**
 * `rlHolePolyEdge(theta, seed, saltR, saltTurn, n, rMin, rSpan)`: the edge radius, at angle `theta` (radians, in the polygon's
 * own frame), of an `n`-vertex polygon whose vertices sit at even turns from a hashed start (`saltTurn` row, column 0), vertex
 * `k` at radius `rMin + rSpan h(k)` (`saltR` row), joined by straight chords: `r0 r1 sin(d) / (r0 sin(phi) + r1 sin(d - phi))`.
 */
export function holePolyEdgeOps<T>(o: Ops<T>, io: IntOps<T>, theta: T, seed: T, saltR: number, saltTurn: number, n: number, rMin: number, rSpan: number): T {
  const row = o.mul(seed, o.lit(128));
  const start = holeHashOps(io, o.lit(0), o.add(row, o.lit(saltTurn)));
  const f = o.mul(o.fract(o.sub(o.div(theta, o.lit(TAU)), start)), o.lit(n));
  const fl = o.floor(f);
  // `fract` of a value a hair under 0 is exactly 1, so floor(f) can be n: vertex n is vertex 0.
  const k0 = o.selectLt(fl, o.lit(n), fl, o.sub(fl, o.lit(n)));
  const nx = o.add(k0, o.lit(1));
  const k1 = o.selectLt(nx, o.lit(n), nx, o.lit(0));
  const rowR = o.add(row, o.lit(saltR));
  const r0 = o.add(o.lit(rMin), o.mul(o.lit(rSpan), holeHashOps(io, k0, rowR)));
  const r1 = o.add(o.lit(rMin), o.mul(o.lit(rSpan), holeHashOps(io, k1, rowR)));
  const d = TAU / n;
  const phi = o.mul(o.sub(f, fl), o.lit(d));
  const den = o.add(o.mul(r0, o.sin(phi)), o.mul(r1, o.sin(o.sub(o.lit(d), phi))));
  return o.div(o.mul(o.mul(r0, r1), o.lit(Math.sin(d))), den);
}

/** `rlHoleTeeth(theta, seed)`: the edge chips, `1 - DEPTH h(sector)` over `HOLE_TEETH_CELLS` sectors of the turn. */
export function holeTeethOps<T>(o: Ops<T>, io: IntOps<T>, theta: T, seed: T): T {
  const u = o.mul(o.fract(o.div(theta, o.lit(TAU))), o.lit(HOLE_TEETH_CELLS));
  const fl = o.floor(u);
  const cell = o.selectLt(fl, o.lit(HOLE_TEETH_CELLS), fl, o.lit(0));
  const h = holeHashOps(io, cell, o.add(o.mul(seed, o.lit(128)), o.lit(HOLE_SALT_TOOTH)));
  return o.sub(o.lit(1), o.mul(o.lit(HOLE_TOOTH_DEPTH), h));
}

/** One hole's inputs: the fragment in the hole's plane and the hole's own numbers (`uRlHoleC.w`, `uRlHoleS`, `uRlHoleK`, the seed). */
export interface HoleParams<T> {
  readonly x: T;
  readonly y: T;
  readonly hw: T;
  readonly hh: T;
  readonly shape: T;
  readonly soot: T;
  readonly spall: T;
  readonly crackCount: T;
  readonly crackReach: T;
  readonly rebar: T;
  readonly seed: T;
  /** 1 for a roof hole (the axis up), 0 for a wall's: a wall's `ragged` opening steps by course. */
  readonly roof: T;
}

/** What a fragment is, against one hole: every layer's coverage, 0 or 1 (`soot` an alpha, `core` 0..1). */
export interface HoleLayers<T> {
  /** Inside the opening and not on a kept bar: discarded. */
  readonly cut: T;
  /** The 0.03 t band just outside the opening. */
  readonly lip: T;
  /** A crack (a wedge, or a stair-step line on a `coursed` hole). */
  readonly crack: T;
  /** A kept bar: a bent stub inside the opening, or a straight bar across the spall. */
  readonly rebar: T;
  /** 1 where that bar is a stub inside the opening, 0 at the rim. */
  readonly rebarIn: T;
  /** GH-1971 (S81): 1 on a drawn bar's dark core (its inner `HOLE_REBAR_CORE` of width), 0 on its rust edges. */
  readonly rebarCore: T;
  /** A chunk of rubble heaped on a `coursed` breach's sill (kept, not discarded). */
  readonly rubble: T;
  /** 1 where that chunk takes the lip's tone, 0 the scar's. */
  readonly rubbleDark: T;
  /** A pit of a `pitted` hole. */
  readonly pit: T;
  /** The broken spall ring. */
  readonly spall: T;
  /** The soot alpha. */
  readonly soot: T;
  /** 0 at the soot's rim, 1 at its core: how far the colour has gone from `gunmetal.3` toward `shadow.1`. */
  readonly core: T;
}

/** The pit count of a seed: 6 + floor(5 h), so 6 to 10. */
export function holePitCountOps<T>(o: Ops<T>, io: IntOps<T>, seed: T): T {
  return o.add(o.lit(HOLE_PITS_MIN), o.floor(o.mul(holeHashOps(io, o.lit(0), o.add(o.mul(seed, o.lit(128)), o.lit(HOLE_SALT_PIT_N))), o.lit(HOLE_PITS_SPAN))));
}

/** The reach beyond which a hole marks nothing (the shader's early-out): soot and pits, the spall, the opening and its cracks. */
export function holeReachOps<T>(o: Ops<T>, hw: T, hh: T, soot: T, spall: T, crackReach: T): T {
  const ext = o.max(hw, hh);
  return o.max(o.max(o.mul(soot, o.lit(1.1 * (HOLE_SOOT_UP + HOLE_SOOT_FAN_REACH))), spall), o.mul(ext, o.add(o.lit(HOLE_REACH_EXT), crackReach)));
}

export function holeLayersOps<T>(o: Ops<T>, io: IntOps<T>, flow: HoleFlow<T>, q: HoleParams<T>): HoleLayers<T> {
  const zero = o.lit(0);
  const one = o.lit(1);
  const { x, y, hw, hh, shape, soot, spall, seed } = q;
  const row = o.mul(seed, o.lit(128));
  const rowOf = (salt: number): T => o.add(row, o.lit(salt));
  const hash = (i: T, salt: number): T => holeHashOps(io, i, rowOf(salt));
  const rhoT = o.length2(x, y);
  const th = o.atan2(y, x);
  const course = o.lit(HOLE_COURSE_TILES);

  // A polygon opening at (x, yy) on the half-extents `ax`, `ay` with frame multipliers `mu`, `mv`: [inside, out (tiles)].
  const polyAt = (xx: T, yy: T, mu: T, mv: T, n: number, rMin: number, rSpan: number): readonly [T, T] => {
    const u = o.mul(o.div(xx, hw), mu);
    const v = o.mul(o.div(yy, hh), mv);
    const rho = o.length2(u, v);
    const tv = o.atan2(v, u);
    const r = o.mul(holePolyEdgeOps(o, io, tv, seed, HOLE_SALT_POLY, HOLE_SALT_POLY_TURN, n, rMin, rSpan), holeTeethOps(o, io, tv, seed));
    // `(rho - r)` in the frame, times tiles per frame unit along this ray.
    return [lt(o, rho, r), o.mul(o.sub(rho, r), o.div(o.length2(xx, yy), o.max(rho, o.lit(1e-6))))];
  };

  // The door cut's own frame, outside its branch because its marks read it too (GH-3031): this course's jamb chip hash
  // (left or right), the half extents it gives, and how far past the jamb and past the head or sill a fragment is.
  const cutJc = o.add(o.clamp(o.floor(o.div(y, course)), -15, 15), o.lit(16));
  const cutChipH = pick(o, lt(o, x, zero), hash(cutJc, HOLE_SALT_CHIP_L), hash(cutJc, HOLE_SALT_CHIP_R));
  const cutHx = o.add(hw, o.mul(o.sub(cutChipH, o.lit(0.5)), o.lit(2 * HOLE_CUT_CHIP_TILES)));
  const cutHy = o.add(hh, o.mul(o.lit(HOLE_CUT_JITTER_TILES), hash(o.step(zero, y), HOLE_SALT_SIDE_Y)));
  const cutDx = o.sub(o.abs(x), cutHx);
  const cutDy = o.sub(o.abs(y), cutHy);
  const wallCut = o.mul(isShape(o, shape, 3), not(o, q.roof));

  // The opening: the state is [cut, out]; each shape's body replaces it.
  let st: readonly T[] = [zero, o.lit(HOLE_FAR)];
  // ragged: the shard, stretched 1-1.6x at its area along a wall's horizontal or a roof's hashed axis, stepped by course on a wall
  st = flow.when(isShape(o, shape, 1), st, () => {
    const se = o.sqrt(o.add(one, o.mul(o.lit(HOLE_SHARD_STRETCH), hash(one, HOLE_SALT_POLY_TURN))));
    const alongY = o.mul(q.roof, lt(o, hash(o.lit(2), HOLE_SALT_POLY_TURN), o.lit(0.5)));
    const mu = pick(o, alongY, se, o.div(one, se));
    const mv = pick(o, alongY, o.div(one, se), se);
    // Stepped on a wall at least three courses tall; a roof, or a smaller wall hole, is the toothed polygon itself.
    const stepped0 = o.mul(not(o, q.roof), lt(o, o.lit(HOLE_STEP_MIN_COURSES * HOLE_COURSE_TILES), hh));
    const j = o.floor(o.div(y, course));
    const yq = pick(o, stepped0, o.mul(o.add(j, o.lit(0.5)), course), y);
    // Each course ends at its own block (S77): a stepped course slides by up to half a block, hashed per course.
    const jc = o.add(o.clamp(j, -15, 15), o.lit(16));
    const slide = o.mul(stepped0, o.mul(o.sub(hash(jc, HOLE_SALT_CHIP_L), o.lit(0.5)), o.lit(2 * HOLE_BRICK_STEP_TILES)));
    const stepped = polyAt(o.add(x, slide), yq, mu, mv, HOLE_SHARD_N, HOLE_SHARD_R_MIN, HOLE_SHARD_R_SPAN);
    const smooth = polyAt(x, y, mu, mv, HOLE_SHARD_N, HOLE_SHARD_R_MIN, HOLE_SHARD_R_SPAN);
    return [stepped[0], smooth[1]];
  });
  // bay: a 6-vertex polygon on the authored aspect
  st = flow.when(isShape(o, shape, 4), st, () => {
    const b = polyAt(x, y, one, one, HOLE_BAY_N, HOLE_BAY_R_MIN, HOLE_BAY_R_SPAN);
    return [b[0], b[1]];
  });
  // cut: the head and sill straight (one jitter each), each course's jamb chipped at its joint, left and right
  st = flow.when(isShape(o, shape, 3), st, () => {
    return [o.mul(lt(o, cutDx, zero), lt(o, cutDy, zero)), o.length2(o.max(cutDx, zero), o.max(cutDy, zero))];
  });
  // coursed: rows of HOLE_COURSE_TILES, each row's half-width the ellipse's, jittered and snapped to the brick step
  st = flow.when(isShape(o, shape, 2), st, () => {
    const step = o.lit(HOLE_BRICK_STEP_TILES);
    const j = o.floor(o.div(y, course));
    const yc = o.mul(o.add(j, o.lit(0.5)), course);
    const inRange = lt(o, o.abs(yc), hh);
    const yn = o.div(yc, hh);
    const ell = o.mul(hw, o.sqrt(o.max(o.sub(one, o.mul(yn, yn)), zero)));
    // The row index is clamped (a fragment far above the hole is out of range whatever its hash) and shifted non-negative.
    const jc = o.add(o.clamp(j, -15, 15), o.lit(16));
    const jit = o.mul(o.sub(hash(jc, HOLE_SALT_COURSE), o.lit(0.5)), o.lit(HOLE_COURSE_JITTER));
    // Never under one step: a row inside the opening is open, so the outline is a stack of stepped rows, not a pillar.
    const wq = o.max(o.mul(step, o.floor(o.add(o.add(o.div(ell, step), o.lit(0.5)), jit))), step);
    const cutR = o.mul(inRange, lt(o, o.abs(x), wq));
    const dxe = pick(o, inRange, o.sub(o.abs(x), wq), o.lit(-1));
    const dy = o.sub(o.abs(y), hh);
    return [cutR, o.length2(o.max(dxe, zero), o.max(dy, zero))];
  });
  const gone = st[0] as T;
  const out = o.max(st[1] as T, zero);
  const open = not(o, gone);
  const hasOpening = not(o, isShape(o, shape, 0));
  const isCoursed = isShape(o, shape, 2);
  const ext = o.max(hw, hh);
  // How far inside the opening (0 outside it): what a bar stub is measured in.
  const inDist = o.max(o.sub(zero, st[1] as T), zero);

  // The rubble on a coursed breach's sill (S77): from its lowest course's foot, 0.06 t of 0.025 t chunks, 55% kept.
  const sill = o.mul(o.add(o.floor(o.sub(o.sub(zero, o.div(hh, course)), o.lit(0.5))), one), course);
  const ry = o.sub(y, sill);
  const rcx = o.add(o.clamp(o.floor(o.div(x, o.lit(HOLE_RUBBLE_CELL_TILES))), -31, 31), o.lit(32));
  const rcy = o.clamp(o.floor(o.div(ry, o.lit(HOLE_RUBBLE_CELL_TILES))), 0, 7);
  const rcell = o.add(rcx, o.mul(rcy, o.lit(64)));
  const rubble = o.mul(o.mul(isCoursed, gone), o.mul(lt(o, ry, o.lit(HOLE_RUBBLE_TILES)), lt(o, hash(rcell, HOLE_SALT_RUBBLE), o.lit(HOLE_RUBBLE_KEEP))));
  const rubbleDark = lt(o, hash(rcell, HOLE_SALT_RUBBLE_TONE), o.lit(0.5));

  // The lip: the broken wall's thickness, just outside the opening. A wall cut has none (GH-3031: it read as a drawn line).
  const lip = o.mul(o.mul(open, lt(o, out, o.lit(HOLE_LIP_TILES))), not(o, wallCut));

  // Cracks: radial wedges, or on a coursed hole stair-step lines out of its corners.
  let crack: readonly T[] = [zero];
  for (let k = 0; k < HOLE_CRACKS; k++) {
    const active = lt(o, o.lit(k), q.crackCount);
    const lenH = hash(o.lit(k), HOLE_SALT_CRACK_LEN);
    const reachLen = o.mul(q.crackReach, ext);
    // Broken (S74, S77): the crack is drawn in 60% of its 0.025 t cells along its length.
    const dash = lt(o, hash(o.add(o.clamp(o.floor(o.div(out, o.lit(HOLE_CRACK_DASH_TILES))), 0, 63), o.lit(64 * k)), HOLE_SALT_DASH), o.lit(HOLE_CRACK_DASH_KEEP));
    crack = flow.when(o.mul(active, not(o, isCoursed)), crack, ([c]) => {
      const ang = o.mul(hash(o.lit(k), HOLE_SALT_CRACK_ANGLE), o.lit(TAU));
      const len = o.max(o.mul(reachLen, o.add(o.lit(HOLE_CRACK_LEN_MIN), o.mul(o.lit(1 - HOLE_CRACK_LEN_MIN), lenH))), o.lit(1e-4));
      const s = o.div(out, len);
      // GLSL `mod(abs(th - ang), TAU)`: x - TAU * floor(x / TAU); then folded to [0, PI].
      const raw = o.abs(o.sub(th, ang));
      const m = o.sub(raw, o.mul(o.lit(TAU), o.floor(o.div(raw, o.lit(TAU)))));
      const dth = o.selectLt(o.lit(PI), m, o.sub(o.lit(TAU), m), m);
      const hit = o.mul(not(o, lt(o, one, s)), lt(o, dth, o.mul(o.lit(HOLE_CRACK_ROOT_RAD), o.sub(one, s))));
      return [o.max(c as T, o.mul(o.mul(hit, open), dash))];
    });
    crack = flow.when(o.mul(active, isCoursed), crack, ([c]) => {
      // Corner k % 4 of the opening; the last two start vertical (axes swapped). Out of the corner `q` runs along the stair:
      // along x for `ls`, up y for `ls`, along x, up y.
      const sx = k % 2 === 0 ? 1 : -1;
      const sy = Math.floor((k % 4) / 2) === 0 ? 1 : -1;
      const qx0 = o.mul(o.sub(x, o.mul(hw, o.lit(sx))), o.lit(sx));
      const qy0 = o.mul(o.sub(y, o.mul(hh, o.lit(sy))), o.lit(sy));
      const qx = k >= 4 ? qy0 : qx0;
      const qy = k >= 4 ? qx0 : qy0;
      const ls = o.max(o.mul(o.mul(reachLen, o.lit(0.25)), o.add(o.lit(0.7), o.mul(o.lit(0.3), lenH))), o.lit(1e-4));
      const w = o.lit(HOLE_STAIR_HALF_WIDTH);
      const ls2 = o.mul(ls, o.lit(2));
      const h0 = o.mul(lt(o, o.abs(qy), w), between(o, qx, zero, ls));
      const v0 = o.mul(lt(o, o.abs(o.sub(qx, ls)), w), between(o, qy, zero, ls));
      const h1 = o.mul(lt(o, o.abs(o.sub(qy, ls)), w), between(o, qx, ls, ls2));
      const v1 = o.mul(lt(o, o.abs(o.sub(qx, ls2)), w), between(o, qy, ls, ls2));
      return [o.max(c as T, o.mul(o.mul(o.max(o.max(h0, v0), o.max(h1, v1)), open), dash))];
    });
  }

  // The spall: the plaster flakes, a 6-vertex polygon out to 0.55-1.25 x `spall` (S78), never over the opening.
  const spallEdge = o.mul(o.mul(spall, holePolyEdgeOps(o, io, th, seed, HOLE_SALT_SPALL_POLY, HOLE_SALT_SPALL_TURN, HOLE_SPALL_N, HOLE_SPALL_R_MIN, HOLE_SPALL_R_SPAN)), holeTeethOps(o, io, th, seed));
  // On a roof only a thin jagged rim past the opening's edge (the dark through-opening is the bulk of the hole).
  const rimU = o.floor(o.mul(o.fract(o.div(th, o.lit(TAU))), o.lit(HOLE_SPALL_ROOF_RIM_CELLS)));
  const rimCell = o.selectLt(rimU, o.lit(HOLE_SPALL_ROOF_RIM_CELLS), rimU, zero);
  const roofRim = o.mul(o.lit(HOLE_SPALL_ROOF_RIM_TILES), o.add(o.lit(0.25), o.mul(o.lit(1.5), hash(rimCell, HOLE_SALT_ROOF_RIM))));
  const inSpall = o.mul(lt(o, zero, spall), pick(o, q.roof, lt(o, out, roofRim), lt(o, rhoT, spallEdge)));
  // A wall cut's fresh stone (GH-3031), only where a stone broke: beside a jamb on the courses the opening is widest at,
  // and over the head on some of its cells. Drawn as the spall is.
  const headCell = o.add(o.clamp(o.floor(o.div(x, o.lit(HOLE_CUT_FRESH_HEAD_CELL))), -15, 15), o.lit(16));
  const jambFresh = o.mul(lt(o, cutDy, zero), lt(o, o.lit(HOLE_CUT_FRESH_CHIP), cutChipH));
  const headFresh = o.mul(o.mul(lt(o, zero, y), lt(o, cutDx, zero)), lt(o, hash(headCell, HOLE_SALT_CUT_FRESH), o.lit(HOLE_CUT_FRESH_HEAD_KEEP)));
  const cutFresh = o.mul(o.mul(wallCut, open), o.mul(lt(o, out, o.lit(HOLE_CUT_FRESH_TILES)), o.max(jambFresh, headFresh)));
  const spallF = o.max(o.mul(o.mul(hasOpening, open), inSpall), cutFresh);

  // The bars (S76): one every 0.07 t on the plane's two axes, 45% kept. Inside the opening a bar is a stub from the edge,
  // broken 0.3-1.0 extents in, kinked, and HANGING (GH-1971): drawn where the camera sees it sag; outside, only its end at the
  // broken rim shows. On the camera's half it hangs under the near slab and only its end shows.
  const wr = o.lit(HOLE_REBAR_HALF_WIDTH);
  const spacing = o.lit(HOLE_REBAR_SPACING_TILES);
  const nearF = pick(o, lt(o, zero, o.add(o.mul(x, o.lit(HOLE_REBAR_VIEW_X)), o.mul(y, o.lit(HOLE_REBAR_VIEW_Y)))), o.lit(HOLE_REBAR_NEAR_LEN), one);
  const sag = o.max(o.sub(inDist, o.lit(HOLE_REBAR_KINK_AT)), zero);
  const bar = (c: T, saltKeep: number, saltLen: number, saltBend: number, saltHang: number, view: number): readonly [T, T, T] => {
    const i = o.floor(o.add(o.div(c, spacing), o.lit(0.5)));
    const ic = o.add(o.clamp(i, -30, 30), o.lit(32));
    // Straight for KINK_AT, then kinked off at up to KINK either way.
    const bend = o.mul(o.mul(o.lit(2 * HOLE_REBAR_KINK), o.sub(hash(ic, saltBend), o.lit(0.5))), sag);
    const len = o.mul(o.max(o.mul(ext, o.add(o.lit(HOLE_REBAR_STUB_MIN), o.mul(o.lit(HOLE_REBAR_STUB_SPAN), hash(ic, saltLen)))), o.lit(HOLE_REBAR_STUB_FLOOR_TILES)), nearF);
    // The hang: depth HANG h sag^2 / len, seen VIEW x depth across the bar's line.
    const hangH = o.add(o.lit(HOLE_REBAR_HANG_MIN), o.mul(o.lit(1 - HOLE_REBAR_HANG_MIN), hash(ic, saltHang)));
    const hang = o.mul(o.mul(o.lit(view * HOLE_REBAR_HANG), hangH), o.div(o.mul(sag, sag), len));
    const dl = o.abs(o.sub(o.sub(o.sub(c, bend), hang), o.mul(i, spacing)));
    const kept = lt(o, hash(ic, saltKeep), o.lit(HOLE_REBAR_KEEP));
    const on = o.mul(lt(o, dl, wr), kept);
    return [on, o.mul(on, lt(o, inDist, len)), o.mul(lt(o, dl, o.mul(wr, o.lit(HOLE_REBAR_CORE))), kept)];
  };
  const bx = bar(x, HOLE_SALT_REBAR_X, HOLE_SALT_REBAR_LEN_X, HOLE_SALT_REBAR_BEND_X, HOLE_SALT_REBAR_HANG_X, HOLE_REBAR_VIEW_X);
  const by = bar(y, HOLE_SALT_REBAR_Y, HOLE_SALT_REBAR_LEN_Y, HOLE_SALT_REBAR_BEND_Y, HOLE_SALT_REBAR_HANG_Y, HOLE_REBAR_VIEW_Y);
  const rebarOn = lt(o, o.lit(0.5), q.rebar);
  const stub = o.mul(o.mul(rebarOn, gone), o.max(bx[1], by[1]));
  // Outside the opening only at its rim (S76), never across the whole spall.
  const rebar = o.max(stub, o.mul(o.mul(rebarOn, o.mul(lt(o, out, o.lit(HOLE_REBAR_RIM_TILES)), open)), o.max(bx[0], by[0])));
  // GH-1971 (S81): the bar's dark core, inside a drawn bar.
  const rebarCore = o.mul(rebar, o.max(bx[2], by[2]));

  // The pits of a `pitted` hole: 6-10, each a small disc, scattered inside the soot radius.
  const pitN = holePitCountOps(o, io, seed);
  let pit: readonly T[] = [zero];
  for (let k = 0; k < HOLE_PITS_MAX; k++) {
    pit = flow.when(o.mul(not(o, hasOpening), lt(o, o.lit(k), pitN)), pit, ([p]) => {
      const a = o.mul(hash(o.lit(k), HOLE_SALT_PIT_ANGLE), o.lit(TAU));
      const r = o.mul(o.mul(soot, o.lit(HOLE_PIT_REACH)), o.sqrt(hash(o.lit(k), HOLE_SALT_PIT_RADIUS)));
      const size = o.mul(soot, o.add(o.lit(HOLE_PIT_R_MIN), o.mul(o.lit(HOLE_PIT_R_SPAN), hash(o.lit(k), HOLE_SALT_PIT_SIZE))));
      const d = o.length2(o.sub(x, o.mul(r, o.cos(a))), o.sub(y, o.mul(r, o.sin(a))));
      return [o.max(p as T, lt(o, d, size))];
    });
  }

  // Soot (S74, S75; RL Old Mac's last round): a near-black SMEAR with a defined, lobed edge, 0.5x its radius against its way and
  // 2.5x along it: down a wall (within +-0.6 rad), toward a hashed direction on a roof. A near-constant fill, its colour going to
  // `shadow.1` toward the hole.
  const fanH = hash(zero, HOLE_SALT_FAN);
  const fanAt = pick(o, q.roof, o.mul(fanH, o.lit(TAU)), o.add(o.lit(-PI / 2), o.mul(o.sub(fanH, o.lit(0.5)), o.lit(HOLE_SOOT_WALL_SPREAD))));
  const fc = o.max(o.cos(o.sub(th, fanAt)), zero);
  const n1 = holeNoiseOps(o, io, th, seed, HOLE_SALT_STREAK);
  const n4 = holeNoiseOps(o, io, o.mul(th, o.lit(4)), seed, HOLE_SALT_STREAK);
  const reachS = o.mul(soot, o.add(pick(o, q.roof, o.lit(HOLE_SOOT_ROOF_UP), o.lit(HOLE_SOOT_UP)), o.mul(pick(o, q.roof, o.lit(HOLE_SOOT_ROOF_REACH), o.lit(HOLE_SOOT_FAN_REACH)), fc)));
  const edgeS = o.mul(reachS, o.add(o.add(o.lit(HOLE_SOOT_EDGE_BASE), o.mul(o.lit(HOLE_SOOT_EDGE_AMP), n1)), o.mul(o.lit(HOLE_SOOT_EDGE_STREAK), n4)));
  const s = o.min(o.div(rhoT, o.max(edgeS, o.lit(1e-6))), one);
  const fall = o.sub(one, s);
  const inSmear = lt(o, rhoT, edgeS);
  // GH-3031: a wall cut's soot is not that smear. Patches at a few places on its outline, mostly low and at the corners,
  // fading softly outward in streaks; the same two noise values, no texture (the numbers: `HOLE_CUT_SOOT_*`).
  const cutLow = o.clamp(o.sub(o.lit(0.5), o.div(y, o.mul(hh, o.lit(2)))), 0, 1);
  // Measured from the authored rectangle, not the chipped outline: `out` steps by course, and the soot would band with it.
  const rectX = o.sub(o.abs(x), hw);
  const rectY = o.sub(o.abs(y), hh);
  const rectOut = o.length2(o.max(rectX, zero), o.max(rectY, zero));
  const cutCorner = o.mul(o.max(o.sub(one, o.div(o.abs(rectX), hw)), zero), o.max(o.sub(one, o.div(o.abs(rectY), hw)), zero));
  const cutPatch = o.clamp(o.mul(o.sub(n1, o.lit(HOLE_CUT_SOOT_CLEAN)), o.lit(HOLE_CUT_SOOT_GAIN)), 0, 1);
  const cutW = o.min(o.add(o.mul(cutPatch, o.add(o.lit(HOLE_CUT_SOOT_HEAD), o.mul(o.lit(1 - HOLE_CUT_SOOT_HEAD), cutLow))), o.mul(o.mul(o.lit(HOLE_CUT_SOOT_CORNER), cutCorner), n1)), one);
  const cutReach = o.mul(o.mul(soot, o.add(o.lit(HOLE_CUT_SOOT_THIN), o.mul(o.lit(1 - HOLE_CUT_SOOT_THIN), cutW))), o.min(o.add(o.lit(HOLE_CUT_SOOT_BASE), o.mul(o.lit(HOLE_CUT_SOOT_STREAK), o.mul(n4, n4))), o.lit(HOLE_CUT_SOOT_CAP)));
  const cutFade = o.sub(one, o.min(o.div(rectOut, o.max(cutReach, o.lit(1e-6))), one));
  const cutSootA = o.mul(o.mul(o.lit(HOLE_CUT_SOOT_ALPHA), cutW), o.mul(cutFade, o.sqrt(cutFade)));
  return {
    cut: o.mul(o.mul(gone, not(o, stub)), not(o, rubble)),
    lip,
    crack: crack[0] as T,
    rebar,
    rebarIn: stub,
    rebarCore,
    rubble,
    rubbleDark,
    pit: pit[0] as T,
    spall: spallF,
    soot: pick(o, wallCut, cutSootA, o.mul(inSmear, o.mul(o.lit(HOLE_SOOT_ALPHA), o.add(o.lit(HOLE_SOOT_HOLD), o.mul(o.lit(1 - HOLE_SOOT_HOLD), fall))))),
    core: pick(o, wallCut, zero, o.min(o.mul(fall, o.lit(HOLE_SOOT_CORE_GAIN)), one)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The TypeScript mirror: the same function on numbers.
// ---------------------------------------------------------------------------------------------------------------------------------

/** What a fragment at world `p` is against one hole: `inDepth` false when it is past `HOLE_DEPTH_TILES` of the plane (nothing
 *  is cut or drawn), else the layers. The GLSL's `rlHoleApply` for one hole, on numbers. */
export function holeAt(h: Hole, p: readonly [number, number, number]): HoleLayers<number> & { readonly inDepth: boolean } {
  const none: HoleLayers<number> = { cut: 0, lip: 0, crack: 0, rebar: 0, rebarIn: 0, rebarCore: 0, rubble: 0, rubbleDark: 0, pit: 0, spall: 0, soot: 0, core: 0 };
  const d = [p[0] - h.c[0], p[1] - h.c[1], p[2] - h.c[2]];
  const ax = d[0] * h.axis[0] + d[1] * h.axis[1] + d[2] * h.axis[2];
  if (Math.abs(ax) >= HOLE_DEPTH_TILES) return { ...none, inDepth: false };
  const { t, b } = holeBasis(h.axis);
  const x = d[0] * t[0] + d[1] * t[1] + d[2] * t[2];
  const y = d[0] * b[0] + d[1] * b[1] + d[2] * b[2];
  const layers = holeLayersOps(NUMBER_OPS, NUMBER_INT_OPS, NUMBER_FLOW, {
    x, y, hw: h.hw, hh: h.hh, shape: h.shape, soot: h.soot, spall: h.spall, crackCount: h.crackCount, crackReach: h.crackReach, rebar: h.rebar, seed: h.seed,
    roof: Math.abs(h.axis[1]) > 0.9 ? 1 : 0,
  });
  return { ...layers, inDepth: true };
}

/** The pit count of a seed (6-10), on numbers. */
export function holePitCount(seed: number): number {
  return holePitCountOps(NUMBER_OPS, NUMBER_INT_OPS, seed);
}

/** The early-out reach, tiles, on numbers. */
export function holeReach(h: Pick<Hole, 'hw' | 'hh' | 'soot' | 'spall' | 'crackReach'>): number {
  return holeReachOps(NUMBER_OPS, h.hw, h.hh, h.soot, h.spall, h.crackReach);
}
