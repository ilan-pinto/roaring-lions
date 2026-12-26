/**
 * SPIKE (terrain realism, `&terrain2`, 22 Nov 2026): the CC0 ground with real HEIGHT, the height-aware blend, and a sixth open-ground
 * material (dry soil) drawn in by the macro field. The maths and the constants only; the legacy GLSL is `mesh.ts`'s
 * `TERRAIN2_HEADER_GLSL` / `terrain2BlendGlsl`, built from these numbers. The node ground runs the maths itself, through
 * `groundBlend`; `terrain2-parity.test.ts` runs the two side by side.
 *
 * - **The tiles** are the five Poly Haven CC0 sets the lead approved on 22 Nov (provenance rows in `docs/ASSET_PROVENANCE.md`),
 *   re-encoded by `tools/textures/encode_cc0_tiles.py` as 1024 px RGBA PNGs: RGB the diffuse, A the height
 *   `T2_HEIGHT_FLOOR + h (255 - T2_HEIGHT_FLOOR)`. They are RATIO images like every ground tile: the palette tone sets the colour.
 *   `T2_ALBEDOS` is their table, apart from `GROUND_ALBEDOS` (which is pinned one to one with `art/textures/*.png`).
 * - **The height-aware blend** replaces the luminance bias (`rlHeightBiased`) inside the control map's 0.5-tile bands: each slot's
 *   weight is lifted by its own height, and only the slots within `T2_DEPTH` of the highest survive, renormalised to the original
 *   weight sum (`heightLerpWeights`). So a pebble or a crest of the higher surface wins its edge and the boundary follows the
 *   ground's own relief, crisp, instead of a soft cross-fade. A lone weight (every tile interior) is returned exactly.
 * - **Dry soil** takes over open ground where the macro field (the map's own 256x256 low-frequency noise) is high: `soilMask` of the
 *   decoded macro value moves open weight into the soil slot, and the height blend then cuts the soil's edge on the two surfaces'
 *   heights. Its tone is the theme's `earth` palette tone, mixed in at `T2_SOIL_TONE` x its weight (palette keys only, resolved by
 *   the app). This is what makes the ground read differently at PLAY zoom: patches a few tiles across, where the textures alone
 *   change only fine detail that the minification averages away.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type { Ops } from '../fog-ops';

/** The alpha a height of 0 is written at (`encode_cc0_tiles.py`'s `HEIGHT_FLOOR`; `terrain2.test.ts` pins the two equal). */
export const T2_HEIGHT_FLOOR = 64;
/** How far a slot's height (0..1) lifts its weight in the blend. */
export const T2_HEIGHT_AMP = 0.6;
/** The blend depth: slots within this of the highest lifted weight share the fragment. Smaller is crisper. */
export const T2_DEPTH = 0.1;
/** Soil takes open ground over `smoothstep(LO, HI, m)` of the decoded macro value m in [-1, 1]. */
export const T2_SOIL_LO = 0.15;
export const T2_SOIL_HI = 0.45;
/**
 * Round 3 (the lead, 22 Nov: "keep the ripples"): `aerial_sand` is no longer an open-ground IMAGE. Today's open image stays (the
 * wind ripples on arid maps, the sward on green ones) and the aerial tile lies under it as a MOTTLE at this strength (a ratio, so
 * it cannot move the tone) and carries the open ground's HEIGHT into the blend.
 */
export const T2_MOTTLE = 'aerial_sand';
export const T2_MOTTLE_GAIN = 0.8;
/** Round 3: the soil's macro bias on a GREEN map (set by the app, `terrain2-flag.ts`): more soil, so the change reads at play zoom. */
export const T2_GREEN_SOIL_BIAS = 0.12;
/** The soil's tone mix toward the theme's `earth` tone, times its weight. */
export const T2_SOIL_TONE = 0.55;
/** The cache key of the terrain2 ground program (dry; wet appends it to the wet key). */
export const T2_KEY_SUFFIX = '-t2';

/**
 * The five tiles: repeat in tiles (3 m a tile), gain (the ratio's strength), and the RGB mean in sRGB bytes that
 * `encode_cc0_tiles.py` printed (`terrain2.test.ts` re-measures it from the PNG). Repeats follow each set's real size where
 * that reads at play zoom, and are stretched where it would not: `aerial_sand` 15 m = 5 tiles (true; the mottle since round 3); the 4 m
 * soil and scrub at 2 tiles; the 2.7 m rock at 1.5; the 2.48 m gravel at 2 (round 3: at 1 its grain averaged away at play zoom).
 * Round 3 also raised the scrub's gain to 2 and the gravel's to 1.6, for the same reason: the green sheet read soft.
 */
export const T2_ALBEDOS = {
  aerial_sand: { tiles: 5, gain: 1, mean: [158.5, 138.4, 128.5] },
  dry_ground_rocks: { tiles: 2, gain: 2, mean: [148.7, 115.4, 78.2] },
  rock_face_03: { tiles: 1.5, gain: 1.2, mean: [130.9, 104.9, 80.4] },
  gravelly_sand: { tiles: 2, gain: 1.6, mean: [145.8, 110.6, 76.1] },
  dry_ground_01: { tiles: 2, gain: 1.4, mean: [131.8, 121.4, 105.4] },
} as const satisfies Record<string, { readonly tiles: number; readonly gain: number; readonly mean: readonly [number, number, number] }>;
export type T2AlbedoId = keyof typeof T2_ALBEDOS;

/** An alpha byte's height: 0 at `T2_HEIGHT_FLOOR`, 1 at 255. (A JPG slot reads alpha 1, so height 1 everywhere.) */
export function decodeHeight(alphaByte: number): number {
  return (alphaByte - T2_HEIGHT_FLOOR) / (255 - T2_HEIGHT_FLOOR);
}

/**
 * The height-aware weights: `w` the control weights (after the soil split), `h` each slot's height 0..1. A slot with weight 0 stays
 * 0. Lifted `l_i = w_i + AMP h_i`; `b_i = max(l_i - (max l - DEPTH), 0)`; returned `S b_i / sum b` with `S = sum w`, so the
 * weights keep their sum (the strength a tile's control map gave it) and a lone weight comes back exactly.
 */
export function heightLerpWeights<T>(o: Ops<T>, w: readonly T[], h: readonly T[]): T[] {
  const live = w.map((wi) => o.step(o.lit(1e-6), wi));
  // A dead slot's lift is pushed far below every live one, so it never sets the max and its b is 0.
  const lift = w.map((wi, i) => o.sub(o.add(wi, o.mul(o.lit(T2_HEIGHT_AMP), h[i] as T)), o.mul(o.sub(o.lit(1), live[i] as T), o.lit(10))));
  let top = lift[0] as T;
  for (const l of lift.slice(1)) top = o.max(top, l);
  const floor = o.sub(top, o.lit(T2_DEPTH));
  const b = lift.map((l, i) => o.mul(o.max(o.sub(l, floor), o.lit(0)), live[i] as T));
  const bSum = b.reduce((a, x) => o.add(a, x));
  const s = w.reduce((a, x) => o.add(a, x));
  return b.map((bi) => o.selectLt(o.lit(0), bSum, o.div(o.mul(s, bi), o.max(bSum, o.lit(1e-9))), o.lit(0)));
}

/** The height a slot WITHOUT a height channel reads in the blend (a JPG decodes alpha 1, which would be the maximum). */
export const T2_NO_HEIGHT = 0.5;

/** A slot's blend height: its decoded height when its image carries one (`hasHeight` 1), else `T2_NO_HEIGHT`. */
export function slotHeight<T>(o: Ops<T>, hasHeight: T, decoded: T): T {
  return o.mix(o.lit(T2_NO_HEIGHT), decoded, hasHeight);
}

/** The soil share of open ground at decoded macro value `m`, raised by the map's soil `bias` (0 on arid, `T2_GREEN_SOIL_BIAS` on green). */
export function soilMask<T>(o: Ops<T>, m: T, bias: T): T {
  return o.smoothstep(o.lit(T2_SOIL_LO), o.lit(T2_SOIL_HI), o.add(m, bias));
}

// -- The node twin's share (GH-3114): the parts of `mesh.ts`'s terrain2 GLSL that had no `Ops<T>` body ---------------------------------

/** A height texel's sampled alpha (0..1) as a height: the GLSL's `(a * 255 - FLOOR) / (255 - FLOOR)`, `decodeHeight` on a sampled value. */
export function heightOfAlpha<T>(o: Ops<T>, a: T): T {
  return o.div(o.sub(o.mul(a, o.lit(255)), o.lit(T2_HEIGHT_FLOOR)), o.lit(255 - T2_HEIGHT_FLOOR));
}

/**
 * The open slot's texel (round 3): the open image, whole, times the mottle's ratio to its own mean mixed from 1 by the mottle's
 * strength. `one3` is the rgb constant 1. A strength of 0 (a green map, or an image not landed) returns the open texel exactly.
 */
export function mottledOpen<T>(o: Ops<T>, one3: T, open: T, mottle: T, mottleMean: T, strength: T): T {
  return o.mul(open, o.mix(one3, o.div(mottle, mottleMean), strength));
}

/**
 * `rlAntiTile4`'s blend of three hex patches: their weights and the blended height. `weights` is `anti-tile.ts`'s `antiTileWeights`
 * (handed in: this file imports nothing but a type), run on `0.5 + h` where the plain hex tap runs it on the luminance ratio, so a
 * high patch wins its edge. The caller sums the texels by `w`; the height is `sum w_i h_i`.
 */
export function hexHeightBlend<T>(
  o: Ops<T>,
  weights: (o: Ops<T>, w: readonly [T, T, T], bias: readonly [T, T, T]) => readonly [T, T, T],
  bary: readonly [T, T, T],
  h: readonly [T, T, T]
): { readonly w: readonly [T, T, T]; readonly height: T } {
  const half = o.lit(0.5);
  const w = weights(o, bary, [o.add(half, h[0]), o.add(half, h[1]), o.add(half, h[2])]);
  return { w, height: o.add(o.add(o.mul(w[0], h[0]), o.mul(w[1], h[1])), o.mul(w[2], h[2])) };
}

/**
 * The six RAW terrain2 weights (the GLSL's `rlAtW`, which is also what its blend feeds the height-aware weights): the five control
 * weights `w` in `GROUND_SLOTS` order, with the open one split by the soil mask at decoded macro value `m` on a top (`top` 1), and
 * the soil share last. A slot whose raw weight is exactly 0 is never tapped (the skip), and adds nothing to the blend.
 */
export function terrain2RawWeights<T>(o: Ops<T>, w: readonly T[], top: T, m: T, bias: T): T[] {
  if (w.length !== 5) throw new Error(`terrain2RawWeights: five control weights expected, got ${w.length}`);
  const soil = o.mul(soilMask(o, m, bias), top);
  const open = w[0] as T;
  return [o.mul(open, o.sub(o.lit(1), soil)), w[1] as T, w[2] as T, w[3] as T, w[4] as T, o.mul(open, soil)];
}
