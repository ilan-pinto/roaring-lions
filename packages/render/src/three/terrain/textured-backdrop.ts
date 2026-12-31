/**
 * The named exemption that lets a backdrop kit GLB ship its own baked atlas,
 * and the closed list of pieces its nodes may name.
 *
 * ## Why a fifth exemption exists
 *
 * `TEXTURED_BUILDING_TYPES`, `TEXTURED_DECOR_FAMILIES`,
 * `TEXTURED_CAMPAIGN_MAPS` and the infantry list each cover one kind of asset,
 * and none can be stretched over a landform without making it mean something
 * vaguer than it says. This is the backdrop counterpart, with the same two
 * locks and the same Python twin.
 *
 * It is not a close call either. The palette path colours an asset by ROLE and
 * SLOPE through one flat albedo per role; a valley wall's subject is colour
 * that varies at a constant normal: pale scree streaks running down one
 * scrub-green face, strata banding a single cliff, olive rows on a flat tread.
 * That is the same structural reason `ditch` and `sahar_basin` were granted
 * theirs (GH-161, lead ruling of 26 Oct 2026: one 2048 baked atlas, base colour
 * and ambient occlusion only, every colour a `data/palette.json` key, no
 * directional light in the bake).
 *
 * ## Two locks, the same pair the others carry
 *
 *  1. The GLB says what it is: every mesh node carries `extras.rl_textured =
 *     true` and `extras.rl_piece`, a name from `BACKDROP_KIT_PIECES`.
 *  2. The list says who is ALLOWED to: a GLB in `art/meshes/backdrop/` whose
 *     basename is not in `TEXTURED_BACKDROP_KITS` that ships a texture fails
 *     `pnpm validate:meshes`, and a listed kit that lost its texture fails too.
 *
 * The other half of both is the kit registry, `tools/backdrop/kits.json`
 * (GH-1402 S2): `pnpm validate:meshes` reads each built kit's piece list, caps,
 * LOD1 rule and atlas edge from it, and `textured-backdrop.test.ts` and
 * `tools/src/backdrop_kits.test.ts` fail if this file drifts from it.
 *
 * ## Colour space
 *
 * The atlas is an ordinary base-colour map: `GLTFLoader` stamps
 * `SRGBColorSpace` on it and `prepareTexturedMap` confirms it, exactly like
 * every textured building. Move one half without the other and the valley
 * renders too dark or too pale and still looks like a plausible valley.
 */

/**
 * The closed list of piece names each kit's nodes may carry in `extras.rl_piece`, and the triangle cap of each. Keyed by the kit
 * id, which is the GLB's basename and joins with a map's `backdrop.kit`. Must stay in step with the registry's built kits
 * (`tools/backdrop/kits.json`), kit by kit: a piece of one kit is not a piece of another.
 */
export const BACKDROP_KIT_PIECES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  wadi_halam_kit: {
    bd_wall_far_a: 8000,
    bd_wall_far_b: 8000,
    bd_wall_far_c: 8000,
    bd_wall_corner: 10000,
    bd_head_wall: 12000,
    bd_taper: 6000,
    bd_outer_corner: 6000,
    bd_crest_a: 2500,
    bd_crest_b: 2500,
    bd_slope_near_a: 5000,
    bd_slope_near_b: 5000,
    bd_slope_corner: 6000,
    bd_terrace_a: 2500,
    bd_terrace_b: 2500,
    bd_terrace_end: 1500,
    bd_scree_a: 1000,
    bd_scree_b: 1000,
    bd_scree_c: 1000,
    bd_olive: 64,
    bd_house: 16,
  },
  // GH-3308: the low land pieces in limestone and terra rossa, with their own olive and a flat-roofed house beside the hip one.
  limestone_hills_kit: {
    bd_slope_near_a: 5000,
    bd_slope_near_b: 5000,
    bd_slope_corner: 6000,
    bd_terrace_a: 2500,
    bd_terrace_b: 2500,
    bd_olive_tree: 300,
    bd_house: 16,
    bd_house_flat: 16,
  },
};

/** The kits whose GLBs may ship their own baked atlas: every kit above does. */
export const TEXTURED_BACKDROP_KITS: ReadonlySet<string> = new Set(Object.keys(BACKDROP_KIT_PIECES));

/** The olive every terrace instances: a kit carries one of these. */
export const OLIVE_PIECES: ReadonlySet<string> = new Set(['bd_olive', 'bd_olive_tree']);
/** The placeholder hamlet house, baked into the merged kit mesh at each `anchor_house_*`. */
export const HOUSE_PIECE = 'bd_house';
/** The same house under a flat roof. A kit that carries it roofs `FLAT_ROOF_SHARE` of its houses so (`backdrop-kit.ts`). */
export const FLAT_HOUSE_PIECE = 'bd_house_flat';
/** Pieces a map's list cannot name and that ship no LOD1 twin: they are planted by the runtime, not placed. */
export const UNPLACED_PIECES: ReadonlySet<string> = new Set([...OLIVE_PIECES, HOUSE_PIECE, FLAT_HOUSE_PIECE]);

/** Whether a kit id is allowed to ship its own baked atlas. */
export function isTexturedBackdropKit(kit: string): boolean {
  return TEXTURED_BACKDROP_KITS.has(kit);
}

/** Whether a piece name is in THIS kit's closed list. */
export function isKitPiece(kit: string, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(BACKDROP_KIT_PIECES, kit) && Object.prototype.hasOwnProperty.call(BACKDROP_KIT_PIECES[kit], name);
}
