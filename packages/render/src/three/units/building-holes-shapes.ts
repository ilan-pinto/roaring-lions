/**
 * GH-1947: what a hit leaves in a wall or roof -- the SHAPE of the opening and every mark round it, written ONCE against
 * `Ops<T>` / `IntOps<T>` (the pattern of `building-cut-maths.ts`): the node twin runs it on TSL nodes, the specs run it on
 * numbers (`holeAt`, this file's TypeScript mirror), and `HOLES_PARS_GLSL` (`holed-material.ts`) is its line-for-line GLSL text,
 * pinned by `holed-material.test.ts` and held to the same fragments by the number oracle in `building-cut.node.test.ts`.
 *
 * Everything is in the hole's own plane, tiles: `x` along the wall or roof, `y` up the wall (or the roof's second axis).
 *
 * - `pitted` (a grenade, a vest): NO discard. 6-10 dark pits scattered inside the soot radius.
 * - `ragged` (an RPG, a Hellfire, a mortar, a 155): `rho < 0.85 + 0.30 e(theta)` on the ellipse `(x / hw, y / hh)`.
 * - `coursed` (a tank round): rows `HOLE_COURSE_TILES` tall; each row's half-width is the ellipse's at that height, jittered per
 *   row, snapped to `HOLE_BRICK_STEP_TILES`: a toothed, stepped outline, and stair-step cracks from its corners.
 * - `cut` (a placed charge): an axis-aligned rectangle, each side straight, the corners square.
 * - `bay` (an air strike): a superellipse (a rectangle-ish bite), mild noise.
 * - **Soot** (every shape): radial about the centre out to `soot`, dark `gunmetal.3` toward `shadow.1` at the core, faint
 *   streaks from a seeded angular noise. NOT shifted up (explosion-physics 7.6: the upward V is a fire pattern).
 * - **Spall** (where `spall` > 0): a darker, broken band from the opening's edge out to `spall x (0.7 + 0.3 n(theta))`. No discard.
 * - **Rebar** (a reinforced slab): two crossing dark lines through the centre, out to the spall radius.
 *
 * Pure and three-free. Presentation only.
 */
import type { IntOps, Ops } from '../fog-ops';
import { NUMBER_INT_OPS, NUMBER_OPS } from '../fog-ops';
import { tileHashOps } from '../../tile-hash';
import {
  HOLE_BAY_AMP,
  HOLE_BAY_BASE,
  HOLE_BRICK_STEP_TILES,
  HOLE_COURSE_JITTER,
  HOLE_COURSE_TILES,
  HOLE_CRACK_LEN_MIN,
  HOLE_CRACK_ROOT_RAD,
  HOLE_CRACKS,
  HOLE_CUT_JITTER_TILES,
  HOLE_DEPTH_TILES,
  HOLE_EDGE_AMP,
  HOLE_EDGE_BASE,
  HOLE_EDGE_CELLS,
  HOLE_EDGE_OCTAVES,
  HOLE_LIP_TILES,
  HOLE_PIT_REACH,
  HOLE_PIT_R_MIN,
  HOLE_PIT_R_SPAN,
  HOLE_PITS_MAX,
  HOLE_PITS_MIN,
  HOLE_PITS_SPAN,
  HOLE_REBAR_HALF_WIDTH,
  HOLE_SALT_COURSE,
  HOLE_SALT_CRACK_ANGLE,
  HOLE_SALT_CRACK_LEN,
  HOLE_SALT_EDGE,
  HOLE_SALT_PIT_ANGLE,
  HOLE_SALT_PIT_N,
  HOLE_SALT_PIT_RADIUS,
  HOLE_SALT_PIT_SIZE,
  HOLE_SALT_SIDE_X,
  HOLE_SALT_SIDE_Y,
  HOLE_SALT_SPALL,
  HOLE_SALT_STREAK,
  HOLE_SOOT_ALPHA,
  HOLE_SOOT_STREAK_AMP,
  HOLE_SOOT_STREAK_BASE,
  HOLE_SPALL_AMP,
  HOLE_SPALL_BASE,
  HOLE_STAIR_HALF_WIDTH,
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
}

/** What a fragment is, against one hole: every layer's coverage, 0 or 1 (`soot` an alpha, `core` 0..1). */
export interface HoleLayers<T> {
  /** Inside the opening: discarded. */
  readonly cut: T;
  /** The 0.03 t band just outside the opening. */
  readonly lip: T;
  /** A crack (a wedge, or a stair-step line on a `coursed` hole). */
  readonly crack: T;
  /** The rebar cross. */
  readonly rebar: T;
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
  return o.max(o.max(o.mul(soot, o.lit(1.1)), spall), o.mul(ext, o.add(o.lit(1.6), crackReach)));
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
  const u = o.div(x, hw);
  const v = o.div(y, hh);
  const rho = o.length2(u, v);
  // The opening's radius in this direction: `hypot(x, y) / hypot(x / hw, y / hh)`, so `(rho - n) x rdir` is a distance in tiles.
  const rdir = o.div(rhoT, o.max(rho, o.lit(1e-6)));
  const edge = holeNoiseOps(o, io, th, seed, HOLE_SALT_EDGE);

  // The opening: the state is [cut, out]; each shape's body replaces it.
  let st: readonly T[] = [zero, o.lit(HOLE_FAR)];
  // ragged: rho < 0.85 + 0.30 e
  st = flow.when(isShape(o, shape, 1), st, () => {
    const n = o.add(o.lit(HOLE_EDGE_BASE), o.mul(o.lit(HOLE_EDGE_AMP), edge));
    return [lt(o, rho, n), o.mul(o.sub(rho, n), rdir)];
  });
  // bay: the superellipse (u^4 + v^4)^(1/4) < 0.93 + 0.14 e
  st = flow.when(isShape(o, shape, 4), st, () => {
    const u2 = o.mul(u, u);
    const v2 = o.mul(v, v);
    const r4 = o.sqrt(o.sqrt(o.add(o.mul(u2, u2), o.mul(v2, v2))));
    const n = o.add(o.lit(HOLE_BAY_BASE), o.mul(o.lit(HOLE_BAY_AMP), edge));
    return [lt(o, r4, n), o.mul(o.sub(r4, n), rdir)];
  });
  // cut: a rectangle, each side straight (one jitter a side, never along it), square corners
  st = flow.when(isShape(o, shape, 3), st, () => {
    const sx = o.step(zero, x);
    const sy = o.step(zero, y);
    const hx = o.add(hw, o.mul(o.lit(HOLE_CUT_JITTER_TILES), hash(sx, HOLE_SALT_SIDE_X)));
    const hy = o.add(hh, o.mul(o.lit(HOLE_CUT_JITTER_TILES), hash(sy, HOLE_SALT_SIDE_Y)));
    const dx = o.sub(o.abs(x), hx);
    const dy = o.sub(o.abs(y), hy);
    return [o.mul(lt(o, dx, zero), lt(o, dy, zero)), o.length2(o.max(dx, zero), o.max(dy, zero))];
  });
  // coursed: rows of HOLE_COURSE_TILES, each row's half-width the ellipse's, jittered and snapped to the brick step
  st = flow.when(isShape(o, shape, 2), st, () => {
    const course = o.lit(HOLE_COURSE_TILES);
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

  // The lip: the broken wall's thickness, just outside the opening.
  const lip = o.mul(open, lt(o, out, o.lit(HOLE_LIP_TILES)));

  // Cracks: radial wedges, or on a coursed hole stair-step lines out of its corners.
  let crack: readonly T[] = [zero];
  for (let k = 0; k < HOLE_CRACKS; k++) {
    const active = lt(o, o.lit(k), q.crackCount);
    const lenH = hash(o.lit(k), HOLE_SALT_CRACK_LEN);
    const reachLen = o.mul(q.crackReach, ext);
    crack = flow.when(o.mul(active, not(o, isCoursed)), crack, ([c]) => {
      const ang = o.mul(hash(o.lit(k), HOLE_SALT_CRACK_ANGLE), o.lit(TAU));
      const len = o.max(o.mul(reachLen, o.add(o.lit(HOLE_CRACK_LEN_MIN), o.mul(o.lit(1 - HOLE_CRACK_LEN_MIN), lenH))), o.lit(1e-4));
      const s = o.div(out, len);
      // GLSL `mod(abs(th - ang), TAU)`: x - TAU * floor(x / TAU); then folded to [0, PI].
      const raw = o.abs(o.sub(th, ang));
      const m = o.sub(raw, o.mul(o.lit(TAU), o.floor(o.div(raw, o.lit(TAU)))));
      const dth = o.selectLt(o.lit(PI), m, o.sub(o.lit(TAU), m), m);
      const hit = o.mul(not(o, lt(o, one, s)), lt(o, dth, o.mul(o.lit(HOLE_CRACK_ROOT_RAD), o.sub(one, s))));
      return [o.max(c as T, o.mul(hit, open))];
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
      return [o.max(c as T, o.mul(o.max(o.max(h0, v0), o.max(h1, v1)), open))];
    });
  }

  // The rebar cross: two lines through the centre out to the spall radius.
  const wr = o.lit(HOLE_REBAR_HALF_WIDTH);
  const along = o.max(o.mul(lt(o, o.abs(y), wr), lt(o, o.abs(x), spall)), o.mul(lt(o, o.abs(x), wr), lt(o, o.abs(y), spall)));
  const rebar = o.mul(o.mul(lt(o, o.lit(0.5), q.rebar), open), along);

  // The spall ring: out to `spall x (0.7 + 0.3 n(theta))`, never over the opening.
  const spallEdge = o.mul(spall, o.add(o.lit(HOLE_SPALL_BASE), o.mul(o.lit(HOLE_SPALL_AMP), holeNoiseOps(o, io, th, seed, HOLE_SALT_SPALL))));
  const spallF = o.mul(o.mul(hasOpening, open), o.mul(lt(o, zero, spall), lt(o, rhoT, spallEdge)));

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

  // Soot: radial about the centre, alpha 0.8 falling to 0 at the soot radius, faint streaks; core darker.
  const s = o.min(o.div(rhoT, o.max(soot, o.lit(1e-6))), one);
  const streak = o.add(o.lit(HOLE_SOOT_STREAK_BASE), o.mul(o.lit(HOLE_SOOT_STREAK_AMP), holeNoiseOps(o, io, th, seed, HOLE_SALT_STREAK)));
  const fall = o.sub(one, s);
  return {
    cut: gone,
    lip,
    crack: crack[0] as T,
    rebar,
    pit: pit[0] as T,
    spall: spallF,
    soot: o.mul(o.mul(o.lit(HOLE_SOOT_ALPHA), fall), streak),
    core: o.mul(fall, fall),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The TypeScript mirror: the same function on numbers.
// ---------------------------------------------------------------------------------------------------------------------------------

/** What a fragment at world `p` is against one hole: `inDepth` false when it is past `HOLE_DEPTH_TILES` of the plane (nothing
 *  is cut or drawn), else the layers. The GLSL's `rlHoleApply` for one hole, on numbers. */
export function holeAt(h: Hole, p: readonly [number, number, number]): HoleLayers<number> & { readonly inDepth: boolean } {
  const none: HoleLayers<number> = { cut: 0, lip: 0, crack: 0, rebar: 0, pit: 0, spall: 0, soot: 0, core: 0 };
  const d = [p[0] - h.c[0], p[1] - h.c[1], p[2] - h.c[2]];
  const ax = d[0] * h.axis[0] + d[1] * h.axis[1] + d[2] * h.axis[2];
  if (Math.abs(ax) >= HOLE_DEPTH_TILES) return { ...none, inDepth: false };
  const { t, b } = holeBasis(h.axis);
  const x = d[0] * t[0] + d[1] * t[1] + d[2] * t[2];
  const y = d[0] * b[0] + d[1] * b[1] + d[2] * b[2];
  const layers = holeLayersOps(NUMBER_OPS, NUMBER_INT_OPS, NUMBER_FLOW, {
    x, y, hw: h.hw, hh: h.hh, shape: h.shape, soot: h.soot, spall: h.spall, crackCount: h.crackCount, crackReach: h.crackReach, rebar: h.rebar, seed: h.seed,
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
