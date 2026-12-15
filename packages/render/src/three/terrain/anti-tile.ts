/**
 * SPIKE (terrain realism, lead-approved 22 Nov 2026): ANTI-TILING for the ground's five albedo slots, behind `&antitile`.
 *
 * The repeat of a ground image reads as a grid at play zoom: the sand repeats every 4 tiles, the rest every 2-3, so a 48x48 map
 * shows the same patch 144-576 times. This is HEX-TILING (Heitz and Neyret 2018's triangle grid, Mikkelsen 2022's hex blend): the
 * tap's own uv is laid on a triangle lattice, each lattice vertex is the centre of a hexagonal patch that samples the image at its
 * own random OFFSET, and a fragment blends the three patches whose centres surround it. A vertex opposite an edge has weight 0 on
 * that edge, so the result is continuous everywhere; the repeat never lines up with itself, so no grid survives.
 *
 * Three choices, each forced by this ground:
 *   - **Translation only, no rotation and no mirror.** `desert_sand_tile` is wind ripples with their shading baked in, all running
 *     one way; a rotated patch would turn a ripple across the wind and light it from the wrong side. (CLAUDE.md: never mirror-tile.)
 *   - **Explicit gradients.** A per-patch offset is a jump in uv at every patch edge, so an implicit-derivative tap would pick the
 *     1x1 mip along every edge (a lattice of bright lines). Every tap is `textureGrad` with the derivatives of the CONTINUOUS uv,
 *     taken once at the top of the blend, outside any branch (the road grain's rule).
 *   - **Sharpened weights, luminance-biased.** A plain barycentric mix of three unrelated patches flattens contrast at every edge
 *     (the classic stochastic-tiling blur). `antiTileWeights` raises the barycentric weights to `ANTI_TILE_SHARPNESS` and biases them
 *     by each texel's luminance ratio (`ANTI_TILE_LUMA_BIAS`), so a bright pebble wins its edge rather than greying out, then
 *     renormalises: the weights ALWAYS sum to 1, so a slot's ratio mean stays at 1 and its average on the palette tone, but for the
 *     bias's own lift: +0.03% / +0.10% / +0.20% on a mean-1 image of +-10 / 20 / 30% contrast, which keeps 94% of its contrast
 *     (`anti-tile.test.ts`).
 *
 * Written ONCE against `Ops<T>` / `IntOps<T>` (`../fog-ops.ts`), like `ground-maths.ts`: the vitest maths runs it on numbers, the
 * node twin (`mesh.node.ts`) runs it on TSL nodes, and the legacy GLSL (`mesh.ts`, `ANTI_TILE_HEADER_GLSL`) keeps its own
 * transcription, built FROM these constants. The lattice hash is `tileHashOps` (`../../tile-hash.ts`), the decal shader's `rlHash`.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type { IntOps, Ops } from '../fog-ops';
import { tileHashOps } from '../../tile-hash';

/**
 * Lattice vertices per unit of the tap's uv (one image repeat), times the triangle grid's own `2 sqrt 3`. Heitz-Neyret's 3.464:
 * a hex patch is a little under half a repeat across, so a sand repeat (4 tiles) breaks into patches about 1.7 tiles wide.
 */
export const ANTI_TILE_LATTICE_SCALE = 2 * Math.sqrt(3);
/** The triangle grid's skew: x' = x - y / sqrt 3, y' = 2y / sqrt 3. */
export const ANTI_TILE_SKEW_X = 1 / Math.sqrt(3);
export const ANTI_TILE_SKEW_Y = 2 / Math.sqrt(3);
/** The barycentric weight exponent (Mikkelsen's `g_exp`, 7): high enough that one patch owns most of its hexagon. */
export const ANTI_TILE_SHARPNESS = 7;
/** How far a texel's own luminance ratio biases its weight: `mix(1, luma, k)` (Mikkelsen's fall-off contrast, 0.6). */
export const ANTI_TILE_LUMA_BIAS = 0.6;
/**
 * A lattice index is hashed at `index + ANTI_TILE_INDEX_BIAS`, so every index the map can produce is positive (the skew sends x'
 * negative for small x and large y): `tileHash`'s double products are exact for |x| < 2^22, and GLSL `uint(int)` of a negative is a
 * bit pattern, not a value. 4096 lattice cells is 1,182 image repeats: far past any map.
 */
export const ANTI_TILE_INDEX_BIAS = 4096;
/** The two hash streams of a vertex's offset (u, v), salted per slot by `slot x ANTI_TILE_SLOT_SALT` so slots never share offsets. */
export const ANTI_TILE_SALT_U = 15937;
export const ANTI_TILE_SALT_V = 16139;
export const ANTI_TILE_SLOT_SALT = 1013;

/** One lattice vertex: its index (pre-bias) and the barycentric weight of the fragment against it. */
export interface LatticeVertex<T> {
  readonly ix: T;
  readonly iy: T;
  readonly w: T;
}

/**
 * The three lattice vertices around `(u, v)` (the tap's uv) and their barycentric weights, which sum to exactly 1.
 * The lower triangle of a skewed cell (`s = 0`) has vertices base, base+(0,1), base+(1,0); the upper (`s = 1`) base+(1,1),
 * base+(1,0), base+(0,1). Branch-free (`step`), so the twin emits no `select` around it.
 */
export function antiTileLattice<T>(o: Ops<T>, u: T, v: T): readonly [LatticeVertex<T>, LatticeVertex<T>, LatticeVertex<T>] {
  const x = o.mul(u, o.lit(ANTI_TILE_LATTICE_SCALE));
  const y = o.mul(v, o.lit(ANTI_TILE_LATTICE_SCALE));
  const sx = o.sub(x, o.mul(y, o.lit(ANTI_TILE_SKEW_X)));
  const sy = o.mul(y, o.lit(ANTI_TILE_SKEW_Y));
  const bx = o.floor(sx);
  const by = o.floor(sy);
  const fx = o.sub(sx, bx);
  const fy = o.sub(sy, by);
  const z = o.sub(o.sub(o.lit(1), fx), fy);
  const s = o.step(o.lit(0), o.sub(o.lit(0), z)); // 1 where z < 0 (and where z is exactly 0: either triangle is right there)
  const s2 = o.sub(o.mul(o.lit(2), s), o.lit(1));
  const ns = o.sub(o.lit(1), s);
  return [
    { ix: o.add(bx, s), iy: o.add(by, s), w: o.mul(o.sub(o.lit(0), z), s2) },
    { ix: o.add(bx, s), iy: o.add(by, ns), w: o.sub(s, o.mul(fy, s2)) },
    { ix: o.add(bx, ns), iy: o.add(by, s), w: o.sub(s, o.mul(fx, s2)) },
  ];
}

/**
 * A lattice vertex's offset in the image, in repeats, each component in [0, 1): `tileHash` at the biased index, on two salted
 * streams. `slot` is the slot's index in `GROUND_SLOTS` (a literal per call site, so it folds).
 */
export function antiTileOffset<T>(o: Ops<T>, io: IntOps<T>, ix: T, iy: T, slot: number): { readonly u: T; readonly v: T } {
  const x = o.add(ix, o.lit(ANTI_TILE_INDEX_BIAS));
  const y = o.add(iy, o.lit(ANTI_TILE_INDEX_BIAS));
  const salt = slot * ANTI_TILE_SLOT_SALT;
  return {
    u: io.toFloat01(tileHashOps(io, o.add(x, o.lit(ANTI_TILE_SALT_U + salt)), y)),
    v: io.toFloat01(tileHashOps(io, x, o.add(y, o.lit(ANTI_TILE_SALT_V + salt)))),
  };
}

/**
 * The blend weights of the three patches, from their barycentric weights `w` and their texels' LUMINANCE RATIOS `luma` (a ratio
 * texel's Rec. 709 luminance: 1 is the image's mean). `w^SHARPNESS x mix(1, luma, LUMA_BIAS)`, renormalised to sum to 1. The sum is
 * never 0: one barycentric weight is always at least 1/3, and a ratio texel is positive.
 */
export function antiTileWeights<T>(o: Ops<T>, w: readonly [T, T, T], luma: readonly [T, T, T]): readonly [T, T, T] {
  const k = o.lit(ANTI_TILE_SHARPNESS);
  const bias = o.lit(ANTI_TILE_LUMA_BIAS);
  const one = o.lit(1);
  const raw = [0, 1, 2].map((i) => o.mul(o.pow(o.max(w[i] as T, o.lit(0)), k), o.mix(one, luma[i] as T, bias))) as [T, T, T];
  const sum = o.add(o.add(raw[0], raw[1]), raw[2]);
  return [o.div(raw[0], sum), o.div(raw[1], sum), o.div(raw[2], sum)];
}
