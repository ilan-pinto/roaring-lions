/**
 * GH-1225 slice 3 (decision L7, "one twin, one hook"): the fragment maths of a clone-drawn building that is holed (GH-1197 P4)
 * and/or cut (the roof cutaway), written ONCE against `Ops<T>` / `IntOps<T>`, for the TSL twin (`building-cut.node.ts`) to run
 * on nodes and the specs to run on numbers. The legacy GLSL (`HOLES_PARS_GLSL`, `CUT_PARS_GLSL` and their colour splices) keeps
 * its own text, unchanged; this is that text line for line, in the order the hooks compose on a clone both holed and cut:
 *
 * - **Discard** where any live volume cuts (`cutawayOps`, `building-cutaway.ts`) OR any live hole's cylinder holds the fragment.
 *   `keep` is 0 there, 1 elsewhere: the twin's `maskNode`, which r186 also applies in the shadow pass (one mask, three draws).
 * - **Colour**, after the base colour is known: the cut splice FIRST (a back face is the cut interior, a front face in the section
 *   band is the cap), then the holes splice over it (a back face is the holes' interior, a front face takes the edge tint). That
 *   is the legacy order: the cut hook wraps the holed clone and splices right after `#include <map_fragment>`, ahead of the holes'.
 *
 * The GLSL's per-volume and per-hole skips (`break` at `uRlCutN` / `uRlHoleN`, a hole's `continue` outside its depth) are a
 * `Flow<T>.when`: on numbers a plain branch (`NUMBER_FLOW`), on nodes a TSL `If` over variables (`building-cut.node.ts`), so the
 * GPU skips a dead volume or hole exactly as the GLSL does instead of evaluating all of them. Every finer branch is a select on 0/1
 * floats, and the holes' running tint is threaded through in the GLSL's order, so a later crack, lip or halo wins exactly where
 * the GLSL's `if (... > rlHoleTint.a)` lets it.
 *
 * Import-free but for the constants and the `Ops` types. Presentation only: nothing here is read by the sim.
 */
import type { IntOps, Ops } from '../fog-ops';
import { CUT_FLOATS_PER_VOLUME, CUT_VOLUME_CAP, cutawayOps } from './building-cutaway';
import {
  HOLE_CAP,
  HOLE_CRACK_ALPHA,
  HOLE_CRACK_LINE_ALPHA,
  HOLE_DEBRIS_CELL_TILES,
  HOLE_DEBRIS_KEEP,
  HOLE_DEBRIS_LIGHT,
  HOLE_DEEP_TILES,
  HOLE_DEPTH_TILES,
  HOLE_FACE_COS,
  HOLE_REBAR_IN_TOWARD_CRACK,
  HOLE_REBAR_TOWARD_CRACK,
  HOLE_SALT_DEBRIS,
  HOLE_SIDE_DEPTH_TILES,
  HOLE_SOOT_GATE,
  HOLE_SPALL_ALPHA,
} from './building-holes';
import { holeHashOps, holeLayersOps, holeReachOps } from './building-holes-shapes';

type V3<T> = readonly [T, T, T];
type V4<T> = readonly [T, T, T, T];

/** The cut's inputs: the shared volume block (`CUT_VOLUME_CAP * CUT_FLOATS_PER_VOLUME` floats, `uRlCutV` as the legacy hook lays
 *  it out: (cx, cz, r, w) then (yCut, yTop, j, 0) a volume), the live count `uRlCutN`, and the building's two colours. */
export interface CutInput<T> {
  readonly v: readonly T[];
  readonly n: T;
  readonly cap: V3<T>;
  readonly interior: V3<T>;
}

/** The holes' inputs: `HOLE_CAP` of (centre + half-width) `uRlHoleC`, (axis + seed) `uRlHoleA`, (half-height, shape id, soot, spall)
 *  `uRlHoleS` and (crack count, crack reach, rebar, 0) `uRlHoleK`, the live count `uRlHoleN`, and the edge and interior colours
 *  (`halo` is the soot's rim colour, `gunmetal.3`; its core is `crack`, `shadow.1`). */
export interface HolesInput<T> {
  readonly c: readonly V4<T>[];
  readonly a: readonly V4<T>[];
  readonly s: readonly V4<T>[];
  readonly k: readonly V4<T>[];
  readonly n: T;
  readonly lip: V3<T>;
  /** One ramp step LIGHTER than the wall: the spall crater and half the rubble (GH-1947, RL Old Mac's review). */
  readonly scar: V3<T>;
  readonly halo: V3<T>;
  readonly crack: V3<T>;
  readonly interior: V3<T>;
}

export interface BuildingFragmentInput<T> {
  /** The fragment's WORLD position (the legacy `vRlCutW` / `vRlHoleW`). */
  readonly p: V3<T>;
  /** 1 on a front face, 0 on a back face (`gl_FrontFacing`). */
  readonly front: T;
  /** The fragment's unit FACE normal in world space, from its position's derivatives (the legacy `rlFn`); its sign is free.
   *  GH-1947: a hole marks only the fragments facing along its axis (`HOLE_FACE_COS`). */
  readonly n: V3<T>;
  /** The unit direction toward the (orthographic) camera, world: `VIEW_DIRECTION`. A floor beneath a roof hole is tested at the
   *  point where its line of sight crosses the roof (GH-1947: the floor seen through the hole is not the one under it). */
  readonly view: V3<T>;
  /** The base colour after the map (`diffuseColor.rgb` at `#include <map_fragment>`). */
  readonly base: V3<T>;
  /** Null when the clone carries no `rl-cut`. */
  readonly cut: CutInput<T> | null;
  /** Null when the clone carries no `rl-holes`. */
  readonly holes: HolesInput<T> | null;
}

export interface BuildingFragment<T> {
  /** 1 kept, 0 discarded: the `maskNode`. */
  readonly keep: T;
  /** The diffuse colour after both splices. */
  readonly rgb: V3<T>;
}


/**
 * The one control-flow construct the maths needs: run `body` over `state` where `cond` is 1, else keep `state`. `state` is a
 * fixed-length list of scalars, and `body` returns a list of the same length.
 */
export interface Flow<T> {
  when(cond: T, state: readonly T[], body: (state: readonly T[]) => readonly T[]): readonly T[];
}

/** `Flow<number>`: a plain branch (the GLSL's `if`). */
export const NUMBER_FLOW: Flow<number> = {
  when: (cond, state, body) => (cond > 0.5 ? body(state) : state),
};

/** a < b as 0/1. */
const lt = <T>(o: Ops<T>, a: T, b: T): T => o.selectLt(a, b, o.lit(1), o.lit(0));
/** 1 - a. */
const not1 = <T>(o: Ops<T>, a: T): T => o.sub(o.lit(1), a);
/** c (0/1) ? x : y, exact (never a blend). */
const pick = <T>(o: Ops<T>, c: T, x: T, y: T): T => o.selectLt(o.lit(0.5), c, x, y);
const pick3 = <T>(o: Ops<T>, c: T, x: V3<T>, y: V3<T>): V3<T> => [pick(o, c, x[0], y[0]), pick(o, c, x[1], y[1]), pick(o, c, x[2], y[2])];
const dot3 = <T>(o: Ops<T>, a: V3<T>, b: V3<T>): T => o.add(o.add(o.mul(a[0], b[0]), o.mul(a[1], b[1])), o.mul(a[2], b[2]));
const cross3 = <T>(o: Ops<T>, a: V3<T>, b: V3<T>): V3<T> => [
  o.sub(o.mul(a[1], b[2]), o.mul(a[2], b[1])),
  o.sub(o.mul(a[2], b[0]), o.mul(a[0], b[2])),
  o.sub(o.mul(a[0], b[1]), o.mul(a[1], b[0])),
];

/**
 * The cut over every live volume (`rlCutApply`): `cut` 1 where any volume with index under `n` takes the fragment away,
 * `section` 1 where any such volume puts it in the light cap band. Each volume is `cutawayOps`, the one body.
 */
export function cutVolumesOps<T>(o: Ops<T>, io: IntOps<T>, flow: Flow<T>, p: V3<T>, v: readonly T[], n: T): { readonly cut: T; readonly section: T } {
  if (v.length !== CUT_VOLUME_CAP * CUT_FLOATS_PER_VOLUME) throw new Error(`cutVolumesOps: the block holds ${v.length} floats, not ${CUT_VOLUME_CAP * CUT_FLOATS_PER_VOLUME}`);
  let state: readonly T[] = [o.lit(0), o.lit(0)];
  for (let i = 0; i < CUT_VOLUME_CAP; i++) {
    const b = i * CUT_FLOATS_PER_VOLUME;
    // `if (i >= uRlCutN) break;`
    state = flow.when(lt(o, o.lit(i), n), state, ([cut, section]) => {
      const r = cutawayOps(o, io, p[0], p[1], p[2], { cx: v[b], cz: v[b + 1], r: v[b + 2], w: v[b + 3], yCut: v[b + 4], yTop: v[b + 5], j: v[b + 6] });
      return [o.max(cut as T, r.cut), o.max(section as T, r.section)];
    });
  }
  return { cut: state[0] as T, section: state[1] as T };
}

/**
 * Every live hole (`rlHoleApply`): `cut` 1 where any hole with index under `n` holds the fragment inside its opening, and the
 * running tint `(rgb, a)` over the holes in order, as the GLSL's `rlHoleTint`. Within a hole the layers write in the GLSL's
 * order: crack, rebar and pit (alpha 0.9, where it beats the running alpha), the lip (alpha 1, always), the spall (0.85, where it
 * beats), the soot (its own alpha, where it beats). A fragment past the hole's reach, or off its plane, is skipped; one whose face
 * `n` turns past `HOLE_FACE_COS` from the axis takes none of the marks, and is cut only within `HOLE_SIDE_DEPTH_TILES` of the plane
 * (GH-1947: the roof behind a breach near the top of the wall).
 */
export function holesOps<T>(o: Ops<T>, io: IntOps<T>, flow: Flow<T>, p: V3<T>, n: V3<T>, view: V3<T>, h: HolesInput<T>): { readonly cut: T; readonly tint: V4<T> } {
  if (h.c.length !== HOLE_CAP || h.a.length !== HOLE_CAP || h.s.length !== HOLE_CAP || h.k.length !== HOLE_CAP) {
    throw new Error(`holesOps: ${h.c.length}/${h.a.length}/${h.s.length}/${h.k.length} hole rows, not ${HOLE_CAP}`);
  }
  const zero = o.lit(0);
  const one = o.lit(1);
  // The running state: [cut, tint.r, tint.g, tint.b, tint.a].
  let state: readonly T[] = [zero, zero, zero, zero, zero];
  for (let i = 0; i < HOLE_CAP; i++) {
    const cv = h.c[i];
    const av = h.a[i];
    const sv = h.s[i];
    const kv = h.k[i];
    const axis: V3<T> = [av[0], av[1], av[2]];
    const d: V3<T> = [o.sub(p[0], cv[0]), o.sub(p[1], cv[1]), o.sub(p[2], cv[2])];
    const ax = dot3(o, d, axis);
    // `bool deep = roof && ax <= -HOLE_SIDE_DEPTH_TILES && ax > -HOLE_DEEP_TILES;`: anything under a roof hole's slab (its dark inside).
    const upO = lt(o, o.lit(0.9), o.abs(axis[1]));
    const deep = o.mul(o.mul(upO, not1(o, lt(o, o.lit(-HOLE_SIDE_DEPTH_TILES), ax))), lt(o, o.lit(-HOLE_DEEP_TILES), ax));
    // `if (i >= uRlHoleN) break;` and `if (abs(ax) >= HOLE_DEPTH_TILES && !deep) continue;`
    const live = o.mul(lt(o, o.lit(i), h.n), o.max(lt(o, o.abs(ax), o.lit(HOLE_DEPTH_TILES)), deep));
    // `vec3 dd = deep ? d - VIEW * (ax / max(dot(VIEW, a), 0.001)) : d;`: a floor beneath is measured where its line of sight
    // to the camera crosses the hole's plane.
    const slide = o.mul(deep, o.div(ax, o.max(dot3(o, view, axis), o.lit(0.001))));
    const dd: V3<T> = [o.sub(d[0], o.mul(view[0], slide)), o.sub(d[1], o.mul(view[1], slide)), o.sub(d[2], o.mul(view[2], slide))];
    state = flow.when(live, state, (outer) => {
      const up = upO;
      const hlp: V3<T> = [pick(o, up, one, zero), pick(o, up, zero, one), zero];
      const tRaw = cross3(o, hlp, axis);
      const tl = o.sqrt(dot3(o, tRaw, tRaw));
      const t: V3<T> = [o.div(tRaw[0], tl), o.div(tRaw[1], tl), o.div(tRaw[2], tl)];
      const b = cross3(o, axis, t);
      const x = dot3(o, dd, t);
      const y = dot3(o, dd, b);
      const hw = cv[3];
      const hh = sv[0];
      const reach = holeReachOps(o, hw, hh, sv[2], sv[3], kv[1]);
      // `if (length(vec2(x, y)) > reach) continue;`
      const near = lt(o, o.length2(x, y), reach);
      return flow.when(near, outer, (st) => {
        let tint: V4<T> = [st[1] as T, st[2] as T, st[3] as T, st[4] as T];
        const set = (c: T, rgb: V3<T>, a: T): void => {
          const next = pick3(o, c, rgb, [tint[0], tint[1], tint[2]]);
          tint = [next[0], next[1], next[2], pick(o, c, a, tint[3])];
        };
        const seed = o.floor(o.add(av[3], o.lit(0.5)));
        const L = holeLayersOps(o, io, flow, { x, y, hw, hh, shape: sv[1], soot: sv[2], spall: sv[3], crackCount: kv[0], crackReach: kv[1], rebar: kv[2], seed, roof: up });
        // `bool onFace = abs(dot(rlFn, a)) >= HOLE_FACE_COS;`
        const face = o.sub(one, lt(o, o.abs(dot3(o, n, axis)), o.lit(HOLE_FACE_COS)));
        // `if (gone && (onFace || abs(ax) < HOLE_SIDE_DEPTH_TILES)) discard;`
        const cut = o.max(st[0] as T, o.mul(o.mul(L.cut, o.max(face, lt(o, o.abs(ax), o.lit(HOLE_SIDE_DEPTH_TILES)))), not1(o, deep)));
        // Anything under a roof hole's slab, seen through its outline: the dark inside (shadow.1, with lighter debris chunks), on any
        // face, and no other mark.
        const cellOf = (c: T): T => o.add(o.clamp(o.floor(o.div(c, o.lit(HOLE_DEBRIS_CELL_TILES))), -31, 31), o.lit(32));
        const debrisH = holeHashOps(io, o.add(cellOf(x), o.mul(cellOf(y), o.lit(64))), o.add(o.mul(seed, o.lit(128)), o.lit(HOLE_SALT_DEBRIS)));
        const light = lt(o, debrisH, o.lit(HOLE_DEBRIS_KEEP));
        const debrisRgb: V3<T> = pick3(o, light, [o.mix(h.crack[0], h.interior[0], o.lit(HOLE_DEBRIS_LIGHT)), o.mix(h.crack[1], h.interior[1], o.lit(HOLE_DEBRIS_LIGHT)), o.mix(h.crack[2], h.interior[2], o.lit(HOLE_DEBRIS_LIGHT))], h.crack);
        set(o.mul(deep, o.max(L.cut, L.rebarIn)), debrisRgb, one);
        // `if (!onFace || deep) continue;`: every mark below is gated by the face, and none is drawn on a floor beneath.
        const mk = o.mul(face, not1(o, deep));
        // The crack lines: the crack colour at 0.5 (lighter than a pit), where it beats the running alpha.
        set(o.mul(mk, o.mul(L.crack, lt(o, tint[3], o.lit(HOLE_CRACK_LINE_ALPHA)))), h.crack, o.lit(HOLE_CRACK_LINE_ALPHA));
        // The pits: the crack colour at 0.9, where it beats.
        set(o.mul(mk, o.mul(L.pit, lt(o, tint[3], o.lit(HOLE_CRACK_ALPHA)))), h.crack, o.lit(HOLE_CRACK_ALPHA));
        // The lip, always.
        set(o.mul(mk, L.lip), h.lip, one);
        // The spall crater: the LIGHT scar, 0.85, where it beats.
        set(o.mul(mk, o.mul(L.spall, lt(o, tint[3], o.lit(HOLE_SPALL_ALPHA)))), h.scar, o.lit(HOLE_SPALL_ALPHA));
        // The bars: dark steel at the rim, rust inside the (dark) opening, always.
        const tone = (k: number): V3<T> => [o.mix(h.lip[0], h.crack[0], o.lit(k)), o.mix(h.lip[1], h.crack[1], o.lit(k)), o.mix(h.lip[2], h.crack[2], o.lit(k))];
        const barRgb: V3<T> = pick3(o, L.rebarIn, tone(HOLE_REBAR_IN_TOWARD_CRACK), tone(HOLE_REBAR_TOWARD_CRACK));
        set(o.mul(mk, L.rebar), barRgb, one);
        // The rubble on the sill: the lip's tone or the scar's, always.
        set(o.mul(mk, L.rubble), pick3(o, L.rubbleDark, h.lip, h.scar), one);
        // The soot smear: `gunmetal.3` toward `shadow.1` at the core, only where no mark is (running alpha under 0.5).
        const sootRgb: V3<T> = [o.mix(h.halo[0], h.crack[0], L.core), o.mix(h.halo[1], h.crack[1], L.core), o.mix(h.halo[2], h.crack[2], L.core)];
        set(o.mul(mk, o.mul(lt(o, tint[3], o.lit(HOLE_SOOT_GATE)), lt(o, o.lit(0), L.soot))), sootRgb, L.soot);
        return [cut, tint[0], tint[1], tint[2], tint[3]];
      });
    });
  }
  return { cut: state[0] as T, tint: [state[1] as T, state[2] as T, state[3] as T, state[4] as T] };
}

/** One fragment of a holed and/or cut building: the mask and the colour after both splices (see the header for the order). */
export function buildingFragmentOps<T>(o: Ops<T>, io: IntOps<T>, flow: Flow<T>, f: BuildingFragmentInput<T>): BuildingFragment<T> {
  const one = o.lit(1);
  let gone = o.lit(0);
  let rgb: V3<T> = f.base;
  if (f.cut !== null) {
    const c = cutVolumesOps(o, io, flow, f.p, f.cut.v, f.cut.n);
    gone = o.max(gone, c.cut);
    // `if (!gl_FrontFacing) interior; else if (rlCutSection > 0.5) cap;`
    rgb = pick3(o, f.front, pick3(o, c.section, f.cut.cap, rgb), f.cut.interior);
  }
  if (f.holes !== null) {
    const h = holesOps(o, io, flow, f.p, f.n, f.view, f.holes);
    gone = o.max(gone, h.cut);
    // `if (!gl_FrontFacing) interior; else mix(diffuse, tint.rgb, tint.a);`
    const edged: V3<T> = [o.mix(rgb[0], h.tint[0], h.tint[3]), o.mix(rgb[1], h.tint[1], h.tint[3]), o.mix(rgb[2], h.tint[2], h.tint[3])];
    rgb = pick3(o, f.front, edged, f.holes.interior);
  }
  return { keep: o.sub(one, gone), rgb };
}
