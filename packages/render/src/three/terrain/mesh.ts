/**
 * The thin, non-pure half of the terrain pipeline: `MeshData`'s plain arrays
 * become the `THREE.BufferGeometry`/`THREE.Material` pair `ThreeRenderer`
 * hands to a `Mesh`.
 *
 * Deliberately not folded into `ground.ts`: this file is the one place in the
 * terrain pipeline that touches `THREE.*` construction rather than plain
 * arrays, which is exactly the line the module doc comments in `ground.ts`
 * and `types.ts` draw -- pure builders return data, and *something* has to
 * turn that data into GPU-facing objects.
 *
 * `toGeometry` did nothing a test could usefully assert beyond "three.js
 * accepted these buffers", which is why B2.4 added no test file here. That
 * stopped being true on 2026-09-03, and what `mesh.test.ts` asserts has since
 * moved with the lighting. The three materials below are `MeshStandardMaterial`
 * now, lit and shadowed by `lighting.ts`'s one sun: the slope shade the ground
 * used to compute against its own private light is the scene's job, so the
 * arithmetic identity that kept THAT exemption narrow is gone with it. What
 * `mesh.test.ts` still pins is the five-slot albedo blend, which three.js does
 * not provide and which reaches the GPU through an `onBeforeCompile` string
 * edit -- a seam where every failure is silent and draws a plausible map.
 * Since Task 5 of the ground plan that blend is WEIGHTED by the control map
 * (`control-map.ts`) rather than switched by five per-vertex masks, and sits
 * under the macro field; `controlTextures` below is the one place those two
 * pure grids become GPU data. Since Task 6 the road is not a slot at all: it
 * is drawn from control B's distance field (#226).
 * The palette guarantee on the vertex COLOURS is still proved where it
 * always was, in `ground.test.ts`, on data this consumes unchanged.
 */
import * as THREE from 'three';
import type { MeshData } from './ground';
import { hexToLinear, srgbToLinear, WORLD_PER_LEVEL } from './shared';
import {
  ANTI_TILE_INDEX_BIAS,
  ANTI_TILE_LATTICE_SCALE,
  ANTI_TILE_LUMA_BIAS,
  ANTI_TILE_SALT_U,
  ANTI_TILE_SALT_V,
  ANTI_TILE_SHARPNESS,
  ANTI_TILE_SKEW_X,
  ANTI_TILE_SKEW_Y,
  ANTI_TILE_SLOT_SALT,
} from './anti-tile';
import { LAND_EARTH_CUT_HI, LAND_EARTH_CUT_LO, LAND_EARTH_TONE, LAND_JOINT_TONE, LAND_KEY, LAND_LIME_KEY } from './land-field';
import { LIME_JOINT_HI, LIME_JOINT_LO } from './pasture';
import { T2_DEPTH, T2_HEIGHT_AMP, T2_HEIGHT_FLOOR, T2_KEY_SUFFIX, T2_NO_HEIGHT, T2_SOIL_LO, T2_SOIL_HI, T2_SOIL_SOFT_HI, T2_SOIL_SOFT_LO, T2_SOIL_SOFT_KEY, T2_SOIL_SOFT_SHARE, T2_SOIL_TONE } from './terrain2';
import {
  RELIEF_ALBEDO_GLSL,
  RELIEF_FRAGMENT_GLSL,
  RELIEF_NORMAL_GLSL,
  RELIEF_SLOPE_GAIN,
} from './relief-read';
import {
  CONTROL_TEXELS_PER_TILE,
  HEIGHT_BLEND,
  MACRO_HUE,
  MACRO_LUMINANCE,
  ROAD_DISTANCE_RANGE_TILES,
  type ControlMap,
  type MacroField,
} from './control-map';
import {
  ROAD_EDGE_BEND,
  ROAD_EDGE_FALLOFF,
  ROAD_GRAIN_TILES,
  ROAD_HALF_WIDTH,
  RUT_ALPHA,
  RUT_JUNCTION_FADE,
  RUT_OFFSET,
  RUT_WIDTH,
  SHOULDER_ALPHA,
  SHOULDER_TILES,
} from './road-graph';
import {
  RIM_GRAD_FLOOR,
  GLINT_ARC_FULL_COS,
  GLINT_ARC_NONE_COS,
  GLINT_BIRTH_STREAM,
  GLINT_BIRTH_STRIDE,
  GLINT_DARK_SHARE,
  GLINT_LINE_MAX_TILES,
  GLINT_LINE_MIN_TILES,
  GLINT_LINE_PIXELS,
  GLINT_RING,
  GLINT_RISE,
  GLITTER_SIGHT_HI,
  GLITTER_SIGHT_LO,
  RIPPLES_PER_CELL,
  RIPPLE_BAND_HALF_TILES,
  RIPPLE_CELL_TILES,
  RIPPLE_CENTRE_MARGIN_TILES,
  RIPPLE_LIFE_S,
  RIPPLE_PHASE_STREAM,
  RIPPLE_REFLECT_SWING,
  RIPPLE_RING_STRIDE,
  RIPPLE_RING_TILES,
  RIPPLE_TILT_TAN,
  RIPPLE_X_STREAM,
  RIPPLE_Z_STREAM,
  ROUGHNESS_BASALT,
  ROUGHNESS_OPEN,
  ROUGHNESS_ROAD,
  ROUGHNESS_WATER,
  WATER_ALBEDO,
  WATER_COVER_HI,
  WATER_COVER_LO,
} from './wet-shading';
import { WATER_RIM_TILES } from './wet-masks';
import { MARSH_REFLECT, PUDDLE_REFLECT } from '../weather';
import type { WetGroundTier } from '../../quality';
import {
  TILE_HASH_MIX,
  TILE_HASH_MX,
  TILE_HASH_MY,
  TILE_HASH_SHIFT_A,
  TILE_HASH_SHIFT_B,
} from '../../tile-hash';

/**
 * Uploads `data`'s positions, colours and indices as a `BufferGeometry`.
 * Non-indexed attributes are never shared between quads (see `ground.ts`'s
 * doc comment on why), so this is a direct, unmodified upload for every
 * attribute except colour: the output pass now encodes to sRGB, so a
 * builder's sRGB palette bytes (`MeshData.colors` -- still asserted as such
 * in `ground.test.ts` and `terrain-parity.test.ts`) are decoded to LINEAR
 * here, on the way to the GPU, via `shared.ts`'s `srgbToLinear`.
 */
export interface GeometryOptions {
  /** What to do when `data.normals` is absent: `'up'` (default) writes
   *  (0, 1, 0) for every vertex -- right for flat ground marks and canopy
   *  billboards, which should light like the ground they stand on;
   *  `'compute'` derives face normals -- right for the extruded structure
   *  boxes, whose walls must shade as walls. */
  normals?: 'up' | 'compute';
  /** `data.colors` is ALREADY linear (a chunk sliced straight into the linear array, GH-920 B5): the
   *  attribute wraps it, and no second colour array is allocated. Default false: `colors` are sRGB. */
  colorsLinear?: boolean;
}

/** `float32(k / 255)` for every byte `k`, and `srgbToLinear` of exactly that
 *  value -- see `srgbToLinearByte`. */
const BYTE_UNIT = new Float32Array(256);
const BYTE_LINEAR = new Float64Array(256);
for (let k = 0; k < 256; k++) {
  BYTE_UNIT[k] = k / 255;
  BYTE_LINEAR[k] = srgbToLinear(BYTE_UNIT[k]);
}

/**
 * `srgbToLinear(c)`, from a table when `c` is a byte over 255 -- which every
 * terrain vertex colour is, since each comes from a palette hex through
 * `hexToUnit`. The table entry is `srgbToLinear` of the very same float32
 * value, so the answer is the same bits; anything that is not exactly a byte
 * falls through to the function itself. A collapse used to spend ~12 ms at
 * 4x CPU in `Math.pow` here, converting the same few palette tones a quarter
 * of a million times.
 */
export function srgbToLinearByte(c: number): number {
  const k = Math.round(c * 255);
  return k >= 0 && k <= 255 && BYTE_UNIT[k] === c ? BYTE_LINEAR[k] : srgbToLinear(c);
}

export function toGeometry(data: MeshData, opts: GeometryOptions = {}): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  let linear = data.colors;
  if (opts.colorsLinear !== true) {
    linear = new Float32Array(data.colors.length);
    for (let i = 0; i < linear.length; i++) linear[i] = srgbToLinearByte(data.colors[i]);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(linear, 3));
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  // Surface normal, three.js's own reserved `normal` name (not a custom one),
  // so the standard material's lighting gets it without anything here
  // declaring `attribute vec3 normal;`. `data.normals` wins when the builder
  // computed one (`ground.ts`'s `buildGround`, whose analytic heightfield
  // normals are smoother than a face average); otherwise every mark still
  // gets a normal -- see `GeometryOptions.normals` above for the
  // up-fill/computed choice.
  if (data.normals) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  } else if ((opts.normals ?? 'up') === 'compute') {
    geometry.computeVertexNormals();
  } else {
    const up = new Float32Array(data.positions.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    geometry.setAttribute('normal', new THREE.BufferAttribute(up, 3));
  }
  // Top or which kind of wall -- the one per-vertex surface fact the shader
  // still reads now the control map carries the surfaces (R-5; `ground.ts`'s
  // `WALL_ALBEDO_*`). The seven per-vertex albedo masks this used to upload
  // alongside it (`sandMask`/`rockMask`/`roadMask`/`roadAxis`/`scrubMask`/
  // `groveMask`/`knollMask`) stopped being read by `GroundMaterial` when
  // Tasks 5 and 6 moved the decision to the control map and the road's
  // distance field; Task 7 is where `ground.ts` stops emitting them, and this
  // is where uploading them stops.
  if (data.wallAlbedo) geometry.setAttribute('wallAlbedo', new THREE.BufferAttribute(data.wallAlbedo, 1));
  // Albedo sampling coordinates. Under a custom name rather than three.js's
  // reserved `uv`, so nothing in three's own shader chunks can be surprised
  // by a `uv` on geometry that has no material expecting one.
  if (data.groundUv) geometry.setAttribute('groundUv', new THREE.BufferAttribute(data.groundUv, 2));
  return geometry;
}

/** Scatter marks, the residual layer and the structure boxes: flat palette
 *  tones from the builders, lit by the scene.
 *
 *  `roughness: 1`, not `world-materials.ts`'s `WORLD_ROUGHNESS` -- these are
 *  dirt, rubble and unfinished blockwork, and the 0.85 that gives a vehicle
 *  hull a faint sheen has no subject here. Ground is the one surface in this
 *  scene that is fully matte, and `GroundMaterial` below agrees with it. */
export function vertexColorMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
}

/**
 * Every ground albedo this renderer knows how to draw, by the BASENAME of
 * its file in `assets/textures/`.
 *
 * A table rather than a growing pile of `FOO_TEXTURE_MEAN` / `FOO_TEXTURE_
 * TILES` pairs, because the two numbers are properties of the IMAGE, not of
 * the surface it happens to be wired to: `desert_sand_tile` and
 * `green_basin_tile` occupy the same slot (open ground, chosen by
 * `map.terrain`) and must be able to carry different numbers into it. The
 * renderer therefore derives both from the URL it was handed rather than
 * from which uniform it is filling -- see `ThreeRenderer.loadGroundTexture`,
 * which refuses to bind an image this table does not name (the ground keeps
 * its flat palette tone and warns, rather than being multiplied by a mean
 * somebody guessed).
 *
 * `mean` is the image's own mean colour in 0..255 bytes, measured off the
 * shipped PNG -- `tools/src/ground-albedo.test.ts` recomputes every one of
 * them from `assets/textures/` and fails if a number here drifts from its
 * file. The texture is applied as a RATIO to it, never as a replacement,
 * which is what keeps this exemption to the VARIATION only (see
 * `GROUND_BLEND_GLSL` below, and `surface.ts`'s
 * `SURFACE_SHADING_EXEMPTION`).
 *
 * `tiles` is how many world units (= game tiles) one repeat spans. Every one
 * was picked on screen at gameplay zoom, and the reasoning per image is on
 * its own line.
 *
 * `gain` is how far the image's deviation from its own mean is AMPLIFIED --
 * the material's `uXStrength`, which is 0 until the image loads and this
 * number afterwards. **It cannot move the average**, and that is what makes
 * it safe: the fragment is `mix(1, texel/mean, g)` = `1 + g*(texel/mean - 1)`,
 * whose mean over the image is exactly 1 for ANY g, because `mean(texel/mean)`
 * is 1 by construction. So a surface still averages to the
 * `data/palette.json` tone the tone pipeline composited no matter how hard
 * its texture is driven, and the palette exemption stays scoped to the
 * variation.
 *
 * Why any image needs more than 1: a 1024 px source drawn across ONE 64 px
 * tile is minified 16x, and everything finer than that averages away. What
 * survives is measured as std/mean of the image box-filtered to its
 * on-screen size at zoom 1 (`tools/src/ground-albedo.test.ts` recomputes it
 * from the shipped PNGs and fails below 0.05):
 *
 * | image              | tiles | raw  | x gain |
 * |--------------------|-------|------|--------|
 * | desert_sand_tile   | 4     | .060 | .060   |
 * | rock_ground_tile   | 2     | .112 | .112   |
 * | green_basin_tile   | 2     | .058 | .116   |
 * | road_track_tile    | 1     | .039 | .116   |
 * | rough_scrub_tile   | 2     | .129 | .258   |
 * | orchard_floor_tile | 2     | .130 | .196   |
 * | knoll_scree_tile   | 3     | .207 | .207   |
 * | highland_v2_tile   | 3     | .337 | .337   |
 *
 * `desert_sand_tile`'s 0.060 is the reference: it is the surface that was
 * signed off on screen at gain 1, so it is what "enough" looks like. The
 * road's raw 0.039 is BELOW it, which is not a rounding difference -- it was
 * photographed at gain 1 and the road drew as a flat tan band with the sand
 * beside it fully rippled. The two vegetation surfaces sit deliberately
 * higher than open ground: a thicket and a ploughed orchard are busier than
 * the ground around them, and on a cover tile the gain is further scaled by
 * `ground.ts`'s `SCRUB_TIER_STRENGTH`, so the three tiers land at .103/.168/
 * .258 against open sand's .060 -- a monotone, well-separated ladder.
 */
export const GROUND_ALBEDOS = {
  /**
   * Open ground, `arid`.
   *
   * The 1024 px source carries wind ripples at roughly a 60-100 px pitch; at
   * 4 tiles per repeat those ripples land at about 16-25 screen pixels at
   * zoom 1 (a tile is 64 px wide), which reads as sand grain from the default
   * camera and as ripples when zoomed in. At 8 the ripples became dunes the
   * size of a squad and started competing with the relief itself; at 2 the
   * whole thing turned to noise and the tile's repeat became legible as a
   * grid.
   */
  desert_sand_tile: { tiles: 4, gain: 1, mean: [203.5, 166.6, 110.7] },
  /**
   * Open ground, `green` -- today `wadi_halam_basin` alone, the whole
   * Naharin arc, which until now drew desert sand.
   *
   * HALF the sand's repeat, and the reason is a measured difference between
   * the two images rather than a preference. The sand tile has large-scale
   * structure (wind ripples, a 60-100 px pitch) and its repeat is chosen to
   * size THOSE. This one has none worth speaking of -- its column and row
   * means both vary by a std of 2.38 grey levels, against a per-pixel std of
   * 28.4 -- so the repeat sizes the BLADES instead, and at the sand's 4 they
   * fall to about 2.5 screen pixels at zoom 1 and mip down to a flat wash.
   * At 2 they read as dry grass.
   *
   * The image is straw-coloured (mean rgb 156, 128, 85) and the ground it
   * draws is not: the ratio form retints it to whatever `tones.open`
   * composited, which for `green` is `grass.2`. Only the blade structure
   * comes from the image, which is the entire point of the ratio and is why
   * a second, greener source was not asked for.
   */
  green_basin_tile: { tiles: 2, gain: 2, mean: [156.3, 128.0, 84.9] },
  /**
   * Open ground, `highland` -- the eight Sur maps (GH-322, the lead's "V2").
   *
   * Terra rossa earth dominant between grey limestone chips, authored from
   * the supplied `Meshy_AI_image_rock.png` by `tools/textures/
   * author_highland_tile.py`. The image carries both materials itself: the
   * ratio form keeps a texel's hue relative to this mean, so the chips stay
   * grey and the earth red-brown while `tones.open` (`dust.5`) sets only the
   * average.
   *
   * 3 tiles a repeat, the knoll's, for the knoll's reason: a chip lands at
   * about 5 screen pixels at zoom 1 and reads as broken stone, and as stones
   * at 2.5, without competing with the slab and chip decor standing on it.
   * Gain 1: its raw contrast is .337, the highest in the table and 5.6x the
   * sand's -- terra rossa against pale chips is a strong value step.
   */
  highland_v2_tile: { tiles: 3, gain: 1, mean: [162.3, 135.1, 116.8] },
  /**
   * A `^` rock ridge, its flat top and the cliff faces below it alike.
   *
   * Half the sand's, picked against a different subject: `tel_marum`'s ridge
   * walls are one to two levels tall -- 0.26 to 0.51 world units -- so at the
   * sand's 4 a whole cliff face would show about a tenth of the image's
   * height and read as a smear of one stratum. At 2 the crack network and the
   * horizontal strata are both legible on a two-level face, and the ridge TOP
   * still reads as bedrock rather than as gravel.
   *
   * It is also what makes the measured seam safe. The source's edges differ
   * by 20.9/20.2 against an adjacent-column baseline of 13.6 -- a ratio of
   * 1.54, a faint seam on paper where the sand's was 1.05 -- and a smaller
   * repeat puts more junctions on screen. The crack network hides them:
   * photographed on `tel_marum`'s longest wall at zoom 2.5, no junction is
   * findable. If one ever is, the fix is an edge cross-fade in the SOURCE,
   * not a mirrored wrap (mirroring a tile this busy draws an obvious
   * kaleidoscope diamond).
   */
  rock_ground_tile: { tiles: 2, gain: 1, mean: [152.9, 141.2, 125.2] },
  /**
   * An `r` dirt road.
   *
   * **Not drawn since ground plan Task 6 (#226).** The road is procedural
   * now -- a distance field in control B, three palette tones and the KNOLL
   * image as grain -- and no slot binds this image. The row stays until the
   * asset itself is deleted (the plan's R-7, out of scope), because
   * `tools/src/ground-albedo.test.ts` still measures the shipped file against
   * it; what follows is the record of why it was drawn the way it was.
   *
   * **1, and this one is not a matter of taste -- it is the only value that
   * works.** The source is not a field of road; it is ONE wheel track,
   * centred, with gravel shoulders either side (the smooth low-variance lane
   * is centred at 0.492 of the image width, measured). At any repeat but 1
   * the track stops being tile-anchored and a road tile shows whatever
   * fraction of a track its world position happens to land on. At 1, world
   * tile boundaries are integers and the repeat is one world unit, so every
   * road tile shows the full cross-section with the lane down its own centre.
   *
   * The price is that the image repeats every tile ALONG the road too, and
   * that is affordable for the same reason it is measurable: the source's
   * row means vary by a std of 1.70 grey levels against the columns' 4.74,
   * so there is almost nothing along the axis to see repeating. What DOES
   * repeat is the shoulder gravel, at about 1.2 screen pixels a pebble at
   * zoom 1.
   */
  road_track_tile: { tiles: 1, gain: 3, mean: [156.4, 139.0, 115.6] },
  /**
   * A `1`/`2`/`3` cover tile.
   *
   * 2, sizing the twig-and-pebble clutter to about 3 screen pixels at zoom 1
   * and 8 at zoom 2.5 -- fine enough to read as ground at the default camera
   * and as scrub when the player leans in, which is the zoom at which they
   * are deciding whether to move into it.
   */
  rough_scrub_tile: { tiles: 2, gain: 2, mean: [109.1, 93.8, 75.2] },
  /**
   * An `o` olive grove's floor, under the grove trees the decor layer places (`decor-place.ts`).
   *
   * 2, sizing the source's plough furrows (a ~128 px pitch in 1024) to about
   * 16 screen pixels at zoom 1. The furrows are strongly directional -- row
   * means vary by a std of 7.77 against the columns' 2.27 -- and unlike the
   * road they take NO per-tile rotation, deliberately: an orchard is planted
   * in rows, so every grove tile on a map running its furrows the same way
   * is the correct picture rather than a missing feature.
   */
  orchard_floor_tile: { tiles: 2, gain: 1.5, mean: [132.0, 77.3, 42.8] },
  /**
   * An `n` rocky knoll -- 1,084 tiles across 19 of the 25 shipped maps, and
   * until 2026-09-08 the only ground in the game with no albedo at all.
   *
   * 3, and the two neighbours it was picked against are what fixes it. At 2
   * the chips fall to about 2.5 screen pixels at zoom 1 and the surface
   * reads as fine noise with the tile's own repeat legible as a grid across
   * it -- the same failure the sand tile's doc comment records at that
   * repeat, for the same reason. At 4 the chips reach 8-15 px, which is the
   * size of the four stone blobs `scatter.ts` ALREADY draws on every knoll
   * tile (radius 3-8 px, `DECOR_KNOLL`), so the texture stops being the bed
   * those blobs sit on and starts competing with them. 3 puts a chip at
   * about 5 px: broken stone at the default camera, individual chips when
   * the player leans in, and subordinate to the marks either way.
   *
   * Its raw 0.207 is the highest of the seven and it takes gain 1, which is
   * deliberate rather than a shortfall of ambition. A knoll carries the same
   * `tones.open` wash as the sand beside it -- `groundTone` does not branch
   * on cover, and this work did not change that -- so CONTRAST is the whole
   * of what separates a knoll from open ground, exactly as it is for the
   * three cover tiers. Driving it further only makes the chips louder than
   * the blobs.
   */
  knoll_scree_tile: { tiles: 3, gain: 1, mean: [162.8, 149.5, 135.0] },
  // -- The wetland's five (GH-871 P3). Procedural, by `tools/textures/author_wetland_tiles.py`
  // (numpy, periodic hand-rolled noise, deterministic); each is a RATIO image, so its mean is a
  // hair of grey-green and the theme tone sets the average. Repeats are the art-numbers sheet's.
  /**
   * Open ground, `wetland`: spring sward only, 18 m a side (the lead's R1b-R1d rulings: first
   * 9 m with mud patches, then no mud at all, because he did not like brown dots). The variation
   * is lighter yellow-green and darker blue-green grass regions at 0.3-1.2 m, blade grain and a
   * hint of yellow-green straw. Repeat 6 tiles (18 m), gain 1: contrast 0.057 at the zoom-1 mip
   * (floor 0.05) and 0.3% of its composed texels within CIEDE2000 12 of the KDF uniform's olive.1.
   */
  wetland_open_tile: { tiles: 6, gain: 1, mean: [87.7, 126.0, 52.0] },
  /** A `^` ridge on a wetland map: wet vesicular basalt in 0.6 m columns, 6 m a side, repeat 2. */
  basalt_rock_tile: { tiles: 2, gain: 1, mean: [65.2, 68.0, 70.7] },
  /** Cover 1-3 and the `~` marsh floor on a wetland map: rush and bramble litter, 6 m, repeat 2, gain 2. */
  wet_scrub_tile: { tiles: 2, gain: 2, mean: [109.2, 88.5, 57.9] },
  /** An `o` oak grove's floor on a wetland map: leaf litter, acorn cups, moss, 6 m, repeat 2. */
  oak_litter_tile: { tiles: 2, gain: 1.5, mean: [82.3, 63.2, 36.5] },
  /** An `n` knoll and the road's grain on a wetland map: basalt cobbles in mud, 9 m, repeat 3. */
  basalt_scree_tile: { tiles: 3, gain: 1, mean: [83.9, 71.8, 58.5] },
} as const satisfies Record<
  string,
  { readonly tiles: number; readonly gain: number; readonly mean: readonly [number, number, number] }
>;

/** A key of `GROUND_ALBEDOS` -- the basename of a file in
 *  `assets/textures/`, which is how `ThreeRenderer` resolves a URL back to
 *  its mean and repeat. */
export type GroundAlbedoId = keyof typeof GROUND_ALBEDOS;

/**
 * The strength the open ground's image is drawn at (GH-3187): its own `gain` times the tones' `openGrain`, a share from 0
 * (the flat tone) to 1 (the image as made). Absent, or anything that is not a number, is 1, so a map that says nothing
 * draws the bit it always drew. Above 1 is refused as 1: the gain is the image's own ceiling, set against its minification.
 */
export function openImageStrength(gain: number, openGrain: number | undefined): number {
  if (typeof openGrain !== 'number' || !Number.isFinite(openGrain)) return gain;
  return gain * Math.min(1, Math.max(0, openGrain));
}

/** `GROUND_ALBEDOS[id].mean` as the 0..1 `THREE.Vector3` the uniform wants.
 *  A fresh vector per call: uniforms are mutable, and handing two materials
 *  the same object would make one's write the other's. */
export function albedoMean(id: GroundAlbedoId): THREE.Vector3 {
  const [r, g, b] = GROUND_ALBEDOS[id].mean;
  return new THREE.Vector3(r / 255, g / 255, b / 255);
}

/**
 * The five albedo SLOTS `GroundMaterial` declares, in the order the fragment
 * shader multiplies them, and the uniform-name stem each one uses
 * (`sand` -> `uSand`, `uSandStrength`, `uSandMean`, `uSandTiles`).
 *
 * A slot is a SURFACE, not an image. `sand` is the open-ground slot and takes
 * `desert_sand_tile` or `green_basin_tile` depending on `map.terrain` -- the
 * name is historical and kept because renaming it would churn the shader, the
 * uniforms, the attribute, three tests and the exemption text for nothing.
 * Every other slot happens to have exactly one image today.
 *
 * Exported so `ThreeRenderer` can loop rather than repeating four uniform
 * names five times, and so `mesh.test.ts` can assert that every stem here
 * really has all four uniforms in the shader source -- a slot added to one
 * and not the other is otherwise silent (the uniform is simply never written,
 * and the ground draws its flat tone). Which surface a fragment is ON comes
 * from the control map now, not from a per-slot mask attribute.
 *
 * The road left this list in Task 6 (#226): it is not an image any more but a
 * distance field in control B, painted in palette tones, whose grain borrows
 * the `knoll` slot's sampler -- see `GROUND_BLEND_GLSL`.
 */
export const GROUND_SLOTS = ['sand', 'rock', 'scrub', 'grove', 'knoll'] as const;
export type GroundSlot = (typeof GROUND_SLOTS)[number];

/**
 * The image each slot's `mean` and `tiles` uniforms start at, before any
 * fetch has landed.
 *
 * These are DEFAULTS, not bindings: `ThreeRenderer.loadGroundTexture`
 * overwrites both from `GROUND_ALBEDOS` keyed by the URL it was handed, which
 * is the whole reason that table exists (the open-ground slot takes
 * `desert_sand_tile` on an arid map and `green_basin_tile` on a green one,
 * with different numbers). They still have to be the right image's numbers:
 * until a fetch lands -- or forever, on a map whose tile 404s -- this is what
 * the shader would divide by, and every slot's `strength` is 0 until then
 * precisely so nothing is divided by anything at all.
 */
const DEFAULT_ALBEDO_FOR_SLOT: Record<GroundSlot, GroundAlbedoId> = {
  sand: 'desert_sand_tile',
  rock: 'rock_ground_tile',
  scrub: 'rough_scrub_tile',
  grove: 'orchard_floor_tile',
  knoll: 'knoll_scree_tile',
};

/** `sand` -> `uSand`. The one place the stem-to-uniform spelling lives. */
export function slotUniforms(slot: GroundSlot): {
  map: string;
  strength: string;
  mean: string;
  tiles: string;
} {
  const stem = `u${slot.charAt(0).toUpperCase()}${slot.slice(1)}`;
  return { map: stem, strength: `${stem}Strength`, mean: `${stem}Mean`, tiles: `${stem}Tiles` };
}

/** A 1x1 opaque white texture, bound as `uSand` until (or instead of) the
 *  real one. Sampling an unbound sampler is undefined behaviour and
 *  `NaN * 0` is still `NaN`, so the strength uniform alone is not enough to
 *  make a missing asset safe -- the sampler has to be valid too.
 *
 *  LINEAR filtered, not `DataTexture`'s default Nearest (GH-943 P2 T3): the
 *  node ground's WGSL is generated from the texture bound at its FIRST build,
 *  and three's WGSL builder treats a Nearest/Nearest texture as unfilterable,
 *  declares no sampler for it and reads it with `textureLoad` -- so the road
 *  grain's `textureSampleGrad` failed validation (no `_sampler`), and every
 *  slot kept an unfiltered, clamped load after its image landed. On a 1x1
 *  texture at strength 0 the filter changes no legacy pixel. */
function whitePixel(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Makes the ground albedo tile safe for this renderer's colour pipeline, and
 * returns it.
 *
 * `NoColorSpace` -- and this is now the OPPOSITE of what every other map in
 * this renderer gets (`world-materials.ts`'s `prepareTexturedMap` forces
 * `SRGBColorSpace`, because a photographic bake IS a colour and the output
 * pass encodes one). This image is not used as a colour. The blend below
 * divides each texel by the image's own mean, `GROUND_ALBEDOS` measured that
 * mean in raw file BYTES, and the ratio is 1-on-average only while both sides
 * live in the same space. Tag it sRGB and the GPU decodes the texel on every
 * sample while the divisor stays a byte -- which drags the whole ground off
 * the tone `tones.ts` composited and still looks exactly like sand.
 *
 * `RepeatWrapping` on both axes and NOT mirrored: the source was measured
 * seamless (left/right edge delta 14.6, top/bottom 15.9, against an
 * adjacent-column baseline of 14.2 -- the edges differ no more than
 * neighbouring columns do), and mirroring a seamless tile draws a visible
 * kaleidoscope diamond at every junction.
 *
 * Anisotropy is left at the renderer's default. This ground is viewed at a
 * fixed 30-degree pitch, so every fragment is at the same grazing angle and
 * there is no varying case for anisotropy to rescue.
 */
export function prepareGroundTexture(map: THREE.Texture): THREE.Texture {
  // One function for both tiles: the colour-space and wrapping rules are
  // properties of this renderer's pipeline, not of the subject.

  map.colorSpace = THREE.NoColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}
/**
 * The sampler state every ground DATA texture takes -- control A, control B
 * and the macro field alike (the plan's Global Constraints).
 *
 * `NoColorSpace` for the same reason `prepareGroundTexture` gives the albedo
 * tiles: these bytes are weights and a signed scalar, not colours, and an sRGB
 * tag would have the GPU "decode" a 0.5 blend weight to 0.21. `ClampToEdge`,
 * not repeat: the map does not tile, and a repeat would bleed the far edge's
 * surfaces into the near edge's first half-texel. Mipmapped, because at zoom
 * 0.35 a ground fragment spans several control texels and an unfiltered
 * minification would shimmer the splat edges as the camera pans. `flipY`
 * false: row 0 of every grid is world z = 0, and `vRlWorldXZ / uMapSize`
 * samples v = z / height, so the rows must land in the texture top-first.
 */
function asGroundData(tex: THREE.DataTexture): THREE.DataTexture {
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  // One byte a texel on the macro field: rows are not 4-byte aligned on a
  // 1x1 default, and a wrong alignment skews every row after the first.
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/** `data` as a view three's `DataTexture` accepts. The pure grids are typed
 *  over `ArrayBufferLike`, which admits a `SharedArrayBuffer` a texture upload
 *  does not; every one of them is in fact a plain `ArrayBuffer`, so this is a
 *  second VIEW of the same bytes -- no copy -- and copies only in the case
 *  that never happens. */
function uploadable(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const buffer = data.buffer;
  return buffer instanceof ArrayBuffer ? new Uint8Array(buffer, data.byteOffset, data.length) : new Uint8Array(data);
}

/** An RGBA8 control texture over `data`, `width x height` texels. */
function controlTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
  return asGroundData(
    new THREE.DataTexture(uploadable(data), width, height, THREE.RGBAFormat, THREE.UnsignedByteType)
  );
}

/** The macro field as an R8 texture -- one byte a texel, 128 neutral. */
export function macroTexture(macro: MacroField): THREE.DataTexture {
  return asGroundData(
    new THREE.DataTexture(uploadable(macro.data), macro.size, macro.size, THREE.RedFormat, THREE.UnsignedByteType)
  );
}

/** Control A and control B as textures, without the macro field -- what
 *  `ThreeRenderer.rebuildTerrain` rebinds when a destroyed structure changes
 *  the ground, since the macro field depends on the map's size alone and is
 *  built once. */
export function controlTexturePair(cm: ControlMap): { a: THREE.DataTexture; b: THREE.DataTexture } {
  return { a: controlTexture(cm.a, cm.width, cm.height), b: controlTexture(cm.b, cm.width, cm.height) };
}

/**
 * Every ground data texture `GroundMaterial` samples, built from the two pure
 * grids `control-map.ts` makes: control A (open, rock, scrub, grove), control
 * B (knoll, road distance, junction distance, road-edge bend) and the macro
 * field, each with `asGroundData`'s sampler state.
 */
export function controlTextures(
  cm: ControlMap,
  macro: MacroField
): { a: THREE.DataTexture; b: THREE.DataTexture; macro: THREE.DataTexture } {
  return { ...controlTexturePair(cm), macro: macroTexture(macro) };
}

/**
 * The 1x1 textures bound before any map lands -- and forever, if building one
 * fails -- each meaning "nothing here": control A `(0,0,0,0)` is no surface
 * weight at all, control B `(0,255,255,128)` is no knoll, no road within
 * range, no junction, neutral bend, and macro `128` is `m = 0`. Every weight
 * zero makes the albedo sum exactly `vec3(1.0)` and a neutral macro is exactly
 * 1, so the ground draws its flat palette tone: the same fail-soft the albedo
 * slots' strength-0 white pixel already gives (`whitePixel`).
 */
function defaultControlA(): THREE.DataTexture {
  return controlTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
}
export function defaultControlB(): THREE.DataTexture {
  return controlTexture(new Uint8Array([0, 255, 255, 128]), 1, 1);
}
function defaultMacro(): THREE.DataTexture {
  return macroTexture({ size: 1, data: new Uint8Array([128]) });
}

/** Control C as a texture, or null when the map has none (it is built only
 *  under rain: `buildControlMap` allocates `c` only for a wet input). */
export function controlTextureC(cm: ControlMap): THREE.DataTexture | null {
  return cm.c === null ? null : controlTexture(cm.c, cm.width, cm.height);
}

/** The 1x1 control C bound before a wet map's own lands: `(0,0,0,0)` is no
 *  marsh water and no puddle, so a wet ground with no mask draws dry. */
function defaultControlC(): THREE.DataTexture {
  return controlTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
}

/**
 * The vertex attributes the ground geometry carries that three.js's own
 * standard shader knows nothing about, and the varyings that hand them to the
 * fragment stage.
 *
 * Declared here rather than in the fragment half below because the two halves
 * must agree exactly: a varying declared in one stage and not the other is a
 * link error, and one declared with a different type is worse -- it links and
 * draws nonsense.
 *
 * The five surface masks are gone from the shader: the control map carries
 * them now, per TEXEL rather than per vertex, which is what lets a surface
 * change fade across a noise-bent band instead of stepping at the tile line
 * (G3). The road's `roadMask` and `roadAxis` went the same way in Task 6: the
 * road is drawn from the distance field control B carries (#226).
 * `wallAlbedo` is the one surface fact a wall still needs per vertex
 * (`ground.ts`'s `WALL_ALBEDO_*`), and `vRlWorldXZ` is where a fragment sits
 * on the map, which is what the control map and the macro field are indexed
 * by.
 */
const GROUND_ATTRIBUTES_GLSL = /* glsl */ `
attribute float wallAlbedo;
attribute vec2 groundUv;
varying float vWallAlbedo;
varying vec2 vGroundUv;
varying vec2 vRlWorldXZ;
varying float vRlWorldY;
varying vec3 vRlWorldN;
`;

/** The fragment half: one quartet of uniforms per `GROUND_SLOTS` entry, the
 *  control map, the macro field and the road, and the receiving end of every
 *  varying above. */
const GROUND_VARYINGS_GLSL = /* glsl */ `
uniform sampler2D uSand; uniform float uSandStrength; uniform vec3 uSandMean; uniform float uSandTiles;
uniform sampler2D uRock; uniform float uRockStrength; uniform vec3 uRockMean; uniform float uRockTiles;
uniform sampler2D uScrub; uniform float uScrubStrength; uniform vec3 uScrubMean; uniform float uScrubTiles;
uniform sampler2D uGrove; uniform float uGroveStrength; uniform vec3 uGroveMean; uniform float uGroveTiles;
uniform sampler2D uKnoll; uniform float uKnollStrength; uniform vec3 uKnollMean; uniform float uKnollTiles;
uniform sampler2D uControlA;
uniform sampler2D uControlB;
uniform sampler2D uMacro;
uniform vec2 uMapSize;
uniform float uMacroAmp;
uniform vec3 uMacroBright;
uniform vec3 uMacroDark;
uniform float uRoadOn;
uniform vec3 uRoadTone;
uniform vec3 uShoulderTone;
uniform vec3 uRutTone;
uniform float uRoadGrainTiles;
uniform float uRoadGrainGain;
varying float vWallAlbedo;
varying vec2 vGroundUv;
varying vec2 vRlWorldXZ;
// One weight's height bias (control-map.ts's heightBiased, before its
// rescale): w + HEIGHT_BLEND * h * 4w(1 - w), h being the Rec. 709 luminance
// deviation of this surface's own strength-scaled texel ratio. A function at
// global scope, so the constant is written once rather than five times.
float rlHeightBiased(float w, vec3 ratio) {
  float h = dot(ratio, vec3(0.2126, 0.7152, 0.0722)) - 1.0;
  return max(0.0, w + ${HEIGHT_BLEND.toFixed(3)} * h * 4.0 * w * (1.0 - w));
}
`;

/**
 * The five-slot albedo blend, WEIGHTED by the control map and multiplied by the
 * macro field, with the road drawn over it from its distance field.
 *
 * Each texel is still a RATIO to its image's own mean, so no surface can move
 * its average off the palette tone the vertex colour carries. What changed is
 * how a fragment picks its surface. It used to be five per-vertex masks, one
 * per surface, mutually exclusive and constant across a tile -- so every
 * surface change was a hard edge at the tile line (G3). Now it is five weights
 * read from control A and B at the fragment's own map position, and the
 * albedo is their weighted sum of ratios:
 *
 *   `1 + sum_i w_i * (mix(1, texel_i/mean_i, strength_i) - 1)`
 *
 * **On every tile interior that is the old chain of mixes, exactly.** There
 * one weight is the tile's own strength and the rest are 0: an open tile's
 * `w = 1` gives `mix(1, sand, s)`, and a cover-1 tile's scrub `w = 0.4` gives
 * `1 + 0.4 * (mix(1, scrub, s) - 1)` = `mix(1, scrub, 0.4 s)` -- today's
 * `strength x mask`. The weights only differ from the masks inside the
 * 0.5-tile edge band, which is the point, and the only interior change is the
 * macro factor below.
 *
 * **Height blend.** Inside a band, each weight is biased by its OWN texel's
 * luminance deviation (`control-map.ts`'s `heightBiased`, transcribed with its
 * `HEIGHT_BLEND`): a bright pebble on the scree beats the dark sand beside it
 * and the edge follows the texture rather than a smooth ramp. The bias reads
 * the strength-scaled ratio, so an image that has not landed has deviation 0
 * and biases nothing. A single non-zero weight is left exactly as it was, by
 * the rescale -- which is what keeps the interior claim above true.
 *
 * **Walls** ignore the map (R-5): a vertical face sits on a texel boundary.
 * `vWallAlbedo` is -1 on a top and is otherwise the wall's rock weight
 * directly -- 1 on a ridge's cliff, 0 on a building's wall.
 *
 * **Macro.** A map-sized scalar `m` in [-1, 1] (`buildMacroField`), applied as
 * `macroFactor` is: a luminance ratio `1 + MACRO_LUMINANCE m` times a small
 * hue pull toward `uMacroBright` or `uMacroDark`, which are `neutralTint`s and
 * so cannot move luminance themselves. The byte decode is the EXACT inverse of
 * the field's `round(128 + 127 v)` encoding, so the 1x1 default of 128 is
 * `m = 0` exactly rather than `r * 2 - 1`'s 0.004. `uMacroAmp` is 1 shipped;
 * 0 removes the field.
 *
 * **The road (#226, spec 3.2)** is not a slot. It is `road-graph.ts`'s
 * `roadProfile` transcribed -- `road-graph.test.ts` is its test -- over the
 * three road channels of control B: distance to the centreline (G), distance
 * to the nearest junction (B) and a signed edge-bend sample (A). Three bands
 * come out of it: the packed SURFACE (1 inside `ROAD_HALF_WIDTH`, softening
 * across `ROAD_EDGE_FALLOFF`, its edge bent by `ROAD_EDGE_BEND`), a bleached
 * SHOULDER just past that edge, and two wheel RUTS at `RUT_OFFSET` either side
 * of the centreline -- one expression, since both read the same unsigned
 * distance -- faded out within `RUT_JUNCTION_FADE` of a junction so a
 * crossroads draws no rings. Because the distance is to a graph whose
 * diagonals are EDGES, a diagonal chain of road tiles draws as one continuous
 * track rather than a string of diamonds (G2), and no tile boundary appears
 * anywhere in the result (G1).
 *   Each band is a palette tone MIXED into `diffuseColor` -- before the ratio
 * multiply below, because the albedo is a ratio to whatever tone is there,
 * and the road's tone has to be that tone. The surface also takes the surface
 * weights beneath it down by `(1 - surface)`, and in their place adds a GRAIN
 * term of its own, in the same mix-from-1.0 ratio form as every slot, so it
 * cannot move the road's average off `uRoadTone`. The grain is the KNOLL
 * image (R-7: one shared image, no road asset), sampled at the road's own
 * repeat in world space; its luminance also breaks the ruts up, which is the
 * spec's "world noise". `uRoadGrainGain` is 0 until that image lands (F-12):
 * before then `uKnoll` is the white pixel, which reads as `1 / uKnollMean`,
 * about 1.6x, and a live gain would brighten every road by that much.
 *   The derived band edges are written as EXPRESSIONS of the tested
 * constants, never as their folded values (the plan's F-3), so a drifted
 * constant in `road-graph.ts` moves the shader with it; the compiler folds
 * the arithmetic. `rlTop` keeps the road off every wall. `uRoadOn` is 1; the
 * `roads` debug layer writes 0 (`GroundMaterial.setRoadsVisible`).
 *
 * The five slot fetches are unconditional rather than branched: a dynamic
 * branch around a texture fetch leaves its implicit gradient undefined, so
 * those taps happen on every ground fragment even where their weight is zero.
 * The ROAD block is the one exception (fix wave, the lead's perf item 2): it
 * sits inside `if (rlB.g < 1.0)`, because where control B's road distance
 * saturates the bent edge is at least `1 - ROAD_EDGE_BEND` = 0.92, past the
 * shoulder's outer edge at 0.57, so surface, shoulder and rut are all exactly
 * 0 and skipping them changes no pixel (golden A/B: 0 px on every scenario).
 * Its grain tap is a `textureGrad` whose derivatives are taken BEFORE the
 * branch. Off road that is one tap and about 20 ALU saved; on road it is six
 * albedo taps plus three data taps, as before, on a single draw call with an
 * overdraw of one.
 *
 * `vGroundUv`, not a projection taken from the world position, for the
 * ALBEDO: the builder emits the right planar projection per piece of geometry,
 * because projecting straight down is only correct for a horizontal surface
 * and a cliff face is not one (`MeshData.groundUv`). The control map and the
 * macro field are the opposite case -- they describe the map in plan, so they
 * are indexed by world `xz`.
 *
 * Every local is `rl`-prefixed: this code is spliced into three.js's own
 * `main()`, where a bare `sand` or `road` would be one chunk away from
 * colliding with a name three.js owns. (No backticks anywhere in this shader
 * source: it is a JS template literal and one would close it mid-string.)
 * The three constants are interpolated from the TypeScript exports their
 * mirrors are tested against, never retyped, and `mesh.test.ts` pins that the
 * source contains them -- once each, so a line retyped by hand cannot hide
 * behind a sibling that was not. The luminance weights are Rec. 709, the same
 * three `neutralTint` uses; the height bias lives in `rlHeightBiased`, at
 * global scope in the fragment header, for exactly that once-each reason.
 */
const GROUND_BLEND_GLSL = /* glsl */ `
vec3 rlSand = texture2D(uSand, vGroundUv / uSandTiles).rgb / uSandMean;
vec3 rlRock = texture2D(uRock, vGroundUv / uRockTiles).rgb / uRockMean;
vec3 rlScrub = texture2D(uScrub, vGroundUv / uScrubTiles).rgb / uScrubMean;
vec3 rlGrove = texture2D(uGrove, vGroundUv / uGroveTiles).rgb / uGroveMean;
vec3 rlKnoll = texture2D(uKnoll, vGroundUv / uKnollTiles).rgb / uKnollMean;
vec2 rlCtlUv = vRlWorldXZ / uMapSize;
vec4 rlA = texture2D(uControlA, rlCtlUv);
vec4 rlB = texture2D(uControlB, rlCtlUv);
float rlTop = step(vWallAlbedo, -0.5);
// Five surface weights: open, rock, scrub, grove, knoll. A wall ignores the map.
float rlW0 = rlTop * rlA.r;
float rlW1 = rlTop * rlA.g + (1.0 - rlTop) * max(vWallAlbedo, 0.0);
float rlW2 = rlTop * rlA.b;
float rlW3 = rlTop * rlA.a;
float rlW4 = rlTop * rlB.r;
vec3 rlF0 = mix(vec3(1.0), rlSand, uSandStrength);
vec3 rlF1 = mix(vec3(1.0), rlRock, uRockStrength);
vec3 rlF2 = mix(vec3(1.0), rlScrub, uScrubStrength);
vec3 rlF3 = mix(vec3(1.0), rlGrove, uGroveStrength);
vec3 rlF4 = mix(vec3(1.0), rlKnoll, uKnollStrength);
// Height blend: each weight biased by its own texel's luminance deviation, then rescaled (heightBiased).
float rlB0 = rlHeightBiased(rlW0, rlF0);
float rlB1 = rlHeightBiased(rlW1, rlF1);
float rlB2 = rlHeightBiased(rlW2, rlF2);
float rlB3 = rlHeightBiased(rlW3, rlF3);
float rlB4 = rlHeightBiased(rlW4, rlF4);
float rlBSum = rlB0 + rlB1 + rlB2 + rlB3 + rlB4;
if (rlBSum > 0.0) {
  float rlRescale = (rlW0 + rlW1 + rlW2 + rlW3 + rlW4) / rlBSum;
  rlW0 = rlB0 * rlRescale;
  rlW1 = rlB1 * rlRescale;
  rlW2 = rlB2 * rlRescale;
  rlW3 = rlB3 * rlRescale;
  rlW4 = rlB4 * rlRescale;
}
// The road: roadProfile transcribed (road-graph.test.ts is its test), over control B's G, B and A.
// Skipped where B.g saturates (no road within ROAD_DISTANCE_RANGE_TILES): there every band below
// is exactly 0, so the skip is pixel-identical. The grain tap inside the branch takes its gradient
// from outside it, since implicit derivatives are undefined in non-uniform control flow.
float rlRoadSurf = 0.0;
float rlShoulder = 0.0;
float rlRut = 0.0;
vec3 rlRoadGrainTerm = vec3(0.0);
vec2 rlGrainUv = vRlWorldXZ / uRoadGrainTiles;
vec2 rlGrainDx = dFdx(rlGrainUv);
vec2 rlGrainDy = dFdy(rlGrainUv);
if (rlB.g < 1.0) {
  float rlRoadD = rlB.g * ${ROAD_DISTANCE_RANGE_TILES.toFixed(3)};
  float rlJuncD = rlB.b * ${ROAD_DISTANCE_RANGE_TILES.toFixed(3)};
  float rlRoadE = rlRoadD + ${ROAD_EDGE_BEND.toFixed(3)} * (rlB.a * 2.0 - 1.0);
  float rlRoadH0 = (${ROAD_HALF_WIDTH.toFixed(3)} - 0.5 * ${ROAD_EDGE_FALLOFF.toFixed(3)});
  float rlRoadH1 = (${ROAD_HALF_WIDTH.toFixed(3)} + 0.5 * ${ROAD_EDGE_FALLOFF.toFixed(3)});
  float rlRoadEdge = smoothstep(rlRoadH0, rlRoadH1, rlRoadE);
  rlRoadSurf = uRoadOn * rlTop * (1.0 - rlRoadEdge);
  rlShoulder = uRoadOn * rlTop * ${SHOULDER_ALPHA.toFixed(3)} * rlRoadEdge
    * (1.0 - smoothstep(rlRoadH1, rlRoadH1 + ${SHOULDER_TILES.toFixed(3)}, rlRoadE));
  vec3 rlGrain = textureGrad(uKnoll, rlGrainUv, rlGrainDx, rlGrainDy).rgb / uKnollMean;
  float rlGrainLum = dot(rlGrain, vec3(0.2126, 0.7152, 0.0722));
  rlRut = ${RUT_ALPHA.toFixed(3)}
    * (1.0 - smoothstep((0.5 * ${RUT_WIDTH.toFixed(3)} - 0.010), (0.5 * ${RUT_WIDTH.toFixed(3)} + 0.010), abs(rlRoadD - ${RUT_OFFSET.toFixed(3)})))
    * smoothstep(0.0, ${RUT_JUNCTION_FADE.toFixed(3)}, rlJuncD) * rlRoadSurf
    * smoothstep(0.85, 1.05, rlGrainLum); // broken by the grain: the spec's "world noise"
  rlRoadGrainTerm = rlRoadSurf * (mix(vec3(1.0), rlGrain, uRoadGrainGain) - 1.0);
}
rlW0 *= (1.0 - rlRoadSurf);
rlW1 *= (1.0 - rlRoadSurf);
rlW2 *= (1.0 - rlRoadSurf);
rlW3 *= (1.0 - rlRoadSurf);
rlW4 *= (1.0 - rlRoadSurf);
diffuseColor.rgb = mix(diffuseColor.rgb, uRoadTone, rlRoadSurf);
diffuseColor.rgb = mix(diffuseColor.rgb, uShoulderTone, rlShoulder);
diffuseColor.rgb = mix(diffuseColor.rgb, uRutTone, rlRut);
vec3 rlAlbedo = vec3(1.0)
  + rlW0 * (rlF0 - 1.0)
  + rlW1 * (rlF1 - 1.0)
  + rlW2 * (rlF2 - 1.0)
  + rlW3 * (rlF3 - 1.0)
  + rlW4 * (rlF4 - 1.0)
  + rlRoadGrainTerm;
float rlM = (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 * uMacroAmp;
vec3 rlMacro = (1.0 + ${MACRO_LUMINANCE.toFixed(3)} * rlM)
  * mix(vec3(1.0), rlM >= 0.0 ? uMacroBright : uMacroDark, ${MACRO_HUE.toFixed(3)} * abs(rlM));
diffuseColor.rgb *= rlAlbedo * rlMacro;
`;

/**
 * SPIKE (`&antitile`, lead-approved 22 Nov 2026): the HEX-TILED slot taps (`anti-tile.ts`, its maths, constants and reasoning).
 * Compiled ONLY into a `GroundMaterial({ antiTile: true })`, by string splice at build time (`antiTileBlendGlsl`), never by a
 * define: `new GroundMaterial()` compiles `GROUND_BLEND_GLSL` and `GROUND_VARYINGS_GLSL` exactly as they were, which
 * `mesh.anti-tile.test.ts` pins against a digest frozen before this code existed.
 *
 * The header is a transcription of `antiTileLattice`, `antiTileOffset` and `antiTileWeights`; every constant is interpolated from
 * `anti-tile.ts` and `tile-hash.ts`, never retyped (`rlAtHash` is the decal shader's `rlHash`, the same five numbers). A sampler
 * is a legal function parameter in GLSL ES 3.00. No backticks and no dollar signs: this is a JS template literal.
 */
const f6 = (n: number): string => n.toFixed(6);
/** The cache-key suffix of a hex-tiled ground (`rl-ground-antitile`, `rl-ground-wet-antitile`). */
export const ANTI_TILE_KEY_SUFFIX = '-antitile';
export const ANTI_TILE_HEADER_GLSL = /* glsl */ `
// SPIKE anti-tile (anti-tile.ts): tileHash in uint, the decal shader's rlHash.
float rlAtHash(int xi, int yi) {
  uint h = uint(xi) * ${TILE_HASH_MX}u + uint(yi) * ${TILE_HASH_MY}u;
  h = (h ^ (h >> ${TILE_HASH_SHIFT_A}u)) * ${TILE_HASH_MIX}u;
  h = h ^ (h >> ${TILE_HASH_SHIFT_B}u);
  return float(h >> 8u) / 16777216.0;
}
// One slot's hex-tiled RATIO texel: three patches on a triangle lattice in the tap's own uv, each at its vertex's hashed offset,
// blended by sharpened, luminance-biased weights that sum to 1. Every tap takes the continuous uv's gradients (dx, dy).
vec3 rlAntiTile(sampler2D tex, vec2 uv, vec2 dx, vec2 dy, vec3 mean, int salt) {
  vec2 rlP = uv * ${f6(ANTI_TILE_LATTICE_SCALE)};
  vec2 rlS = vec2(rlP.x - rlP.y * ${f6(ANTI_TILE_SKEW_X)}, rlP.y * ${f6(ANTI_TILE_SKEW_Y)});
  vec2 rlBase = floor(rlS);
  vec2 rlF = rlS - rlBase;
  float rlZ = 1.0 - rlF.x - rlF.y;
  float rlSt = step(0.0, -rlZ);
  float rlS2 = 2.0 * rlSt - 1.0;
  vec3 rlWb = vec3(-rlZ * rlS2, rlSt - rlF.y * rlS2, rlSt - rlF.x * rlS2);
  ivec2 rlV1 = ivec2(rlBase + vec2(rlSt, rlSt)) + ${ANTI_TILE_INDEX_BIAS};
  ivec2 rlV2 = ivec2(rlBase + vec2(rlSt, 1.0 - rlSt)) + ${ANTI_TILE_INDEX_BIAS};
  ivec2 rlV3 = ivec2(rlBase + vec2(1.0 - rlSt, rlSt)) + ${ANTI_TILE_INDEX_BIAS};
  int rlSu = ${ANTI_TILE_SALT_U} + salt * ${ANTI_TILE_SLOT_SALT};
  int rlSv = ${ANTI_TILE_SALT_V} + salt * ${ANTI_TILE_SLOT_SALT};
  vec3 rlT1 = textureGrad(tex, uv + vec2(rlAtHash(rlV1.x + rlSu, rlV1.y), rlAtHash(rlV1.x, rlV1.y + rlSv)), dx, dy).rgb / mean;
  vec3 rlT2 = textureGrad(tex, uv + vec2(rlAtHash(rlV2.x + rlSu, rlV2.y), rlAtHash(rlV2.x, rlV2.y + rlSv)), dx, dy).rgb / mean;
  vec3 rlT3 = textureGrad(tex, uv + vec2(rlAtHash(rlV3.x + rlSu, rlV3.y), rlAtHash(rlV3.x, rlV3.y + rlSv)), dx, dy).rgb / mean;
  vec3 rlLw = vec3(0.2126, 0.7152, 0.0722);
  vec3 rlL = vec3(dot(rlT1, rlLw), dot(rlT2, rlLw), dot(rlT3, rlLw));
  vec3 rlW = pow(max(rlWb, vec3(0.0)), vec3(${ANTI_TILE_SHARPNESS.toFixed(1)})) * mix(vec3(1.0), rlL, ${ANTI_TILE_LUMA_BIAS.toFixed(3)});
  rlW /= (rlW.x + rlW.y + rlW.z);
  return rlW.x * rlT1 + rlW.y * rlT2 + rlW.z * rlT3;
}
`;

/** The five plain slot taps of `GROUND_BLEND_GLSL`, in `GROUND_SLOTS` order, and the uniform stem each reads. */
const PLAIN_TAPS: readonly (readonly [string, string])[] = [
  ['rlSand', 'Sand'],
  ['rlRock', 'Rock'],
  ['rlScrub', 'Scrub'],
  ['rlGrove', 'Grove'],
  ['rlKnoll', 'Knoll'],
];

/**
 * The anti-tile prelude: the ground uv's two derivatives, taken ONCE before any branch (uniform control flow: the road grain's
 * rule), and, for the SKIPPING form, each slot's raw control weight read early so a slot whose weight is exactly 0 skips its
 * three taps. The skip is EXACT: a raw weight of 0 stays 0 through `rlHeightBiased` (`4w(1 - w)` is 0) and the rescale, so the
 * skipped slot's texel is multiplied by 0 whatever it holds (1.0 here). The controls are re-read at the same uv as the blend's
 * own `rlA` / `rlB` (an implicit-gradient tap, in uniform control flow); every tap inside a skip is explicit-gradient, so the
 * branch is legal. Weight order is the blend's: open (A.r), rock (A.g, or a ridge wall's own weight), scrub (A.b), grove (A.a),
 * knoll (B.r).
 */
function antiTilePrelude(skip: boolean): string {
  const d = 'vec2 rlGuvDx = dFdx(vGroundUv);\nvec2 rlGuvDy = dFdy(vGroundUv);\n';
  if (!skip) return d;
  return (
    d +
    'vec4 rlAtA = texture2D(uControlA, vRlWorldXZ / uMapSize);\n' +
    'vec4 rlAtB = texture2D(uControlB, vRlWorldXZ / uMapSize);\n' +
    'float rlAtTop = step(vWallAlbedo, -0.5);\n' +
    'float rlAtW[5] = float[5](rlAtTop * rlAtA.r, rlAtTop * rlAtA.g + (1.0 - rlAtTop) * max(vWallAlbedo, 0.0), ' +
    'rlAtTop * rlAtA.b, rlAtTop * rlAtA.a, rlAtTop * rlAtB.r);\n'
  );
}

/**
 * `GROUND_BLEND_GLSL` with its five plain taps replaced by `rlAntiTile` taps after `antiTilePrelude`. `skip` (the default, and the
 * shipped form of the spike) skips a slot whose raw weight is 0, exactly; `skip: false` taps all fifteen, the cost run's other arm.
 * Throws when a plain tap is not found exactly once, so a reworded blend cannot silently compile the plain taps under the anti-tile
 * key.
 */
export function antiTileBlendGlsl(blend: string = GROUND_BLEND_GLSL, skip = true): string {
  let out = blend;
  PLAIN_TAPS.forEach(([local, stem], slot) => {
    const plain = `vec3 ${local} = texture2D(u${stem}, vGroundUv / u${stem}Tiles).rgb / u${stem}Mean;`;
    const n = out.split(plain).length - 1;
    if (n !== 1) throw new Error(`antiTileBlendGlsl: the plain ${stem} tap is in the blend ${n} times, not once`);
    const call =
      `rlAntiTile(u${stem}, vGroundUv / u${stem}Tiles, rlGuvDx / u${stem}Tiles, rlGuvDy / u${stem}Tiles, ` + `u${stem}Mean, ${slot});`;
    const tiled = skip ? `vec3 ${local} = vec3(1.0);\nif (rlAtW[${slot}] > 0.0) ${local} = ${call}` : `vec3 ${local} = ${call}`;
    out = out.replace(plain, slot === 0 ? `${antiTilePrelude(skip)}${tiled}` : tiled);
  });
  return out;
}

/**
 * SPIKE (`&terrain2`, 22 Nov 2026): the CC0 ground with real height (`terrain2.ts` has the maths, the constants and the reasoning).
 * Compiled ONLY into a `GroundMaterial({ terrain2: true })`, by string splice at build time like the anti-tile taps; `new
 * GroundMaterial()` is untouched (the frozen digests in `mesh.anti-tile.test.ts` still hold).
 *
 * The header adds the soil slot's uniforms, its palette tone, and `rlAntiTile4`: `rlAntiTile` returning the blended HEIGHT in
 * alpha as well (decoded from `T2_HEIGHT_FLOOR`), its patch weights biased by height instead of luminance. It relies on
 * `ANTI_TILE_HEADER_GLSL`'s `rlAtHash`, which the terrain2 program also carries.
 */
export const TERRAIN2_HEADER_GLSL = /* glsl */ `
uniform sampler2D uSoil; uniform float uSoilStrength; uniform vec3 uSoilMean; uniform float uSoilTiles;
uniform vec3 uSoilTone;
uniform float uT2HasHeight[6];
uniform float uSoilBias;
uniform sampler2D uMottle; uniform float uMottleStrength; uniform vec3 uMottleMean; uniform float uMottleTiles;
vec4 rlAntiTile4(sampler2D tex, vec2 uv, vec2 dx, vec2 dy, vec3 mean, int salt) {
  vec2 rlP = uv * ${f6(ANTI_TILE_LATTICE_SCALE)};
  vec2 rlS = vec2(rlP.x - rlP.y * ${f6(ANTI_TILE_SKEW_X)}, rlP.y * ${f6(ANTI_TILE_SKEW_Y)});
  vec2 rlBase = floor(rlS);
  vec2 rlF = rlS - rlBase;
  float rlZ = 1.0 - rlF.x - rlF.y;
  float rlSt = step(0.0, -rlZ);
  float rlS2 = 2.0 * rlSt - 1.0;
  vec3 rlWb = vec3(-rlZ * rlS2, rlSt - rlF.y * rlS2, rlSt - rlF.x * rlS2);
  ivec2 rlV1 = ivec2(rlBase + vec2(rlSt, rlSt)) + ${ANTI_TILE_INDEX_BIAS};
  ivec2 rlV2 = ivec2(rlBase + vec2(rlSt, 1.0 - rlSt)) + ${ANTI_TILE_INDEX_BIAS};
  ivec2 rlV3 = ivec2(rlBase + vec2(1.0 - rlSt, rlSt)) + ${ANTI_TILE_INDEX_BIAS};
  int rlSu = ${ANTI_TILE_SALT_U} + salt * ${ANTI_TILE_SLOT_SALT};
  int rlSv = ${ANTI_TILE_SALT_V} + salt * ${ANTI_TILE_SLOT_SALT};
  vec4 rlT1 = textureGrad(tex, uv + vec2(rlAtHash(rlV1.x + rlSu, rlV1.y), rlAtHash(rlV1.x, rlV1.y + rlSv)), dx, dy);
  vec4 rlT2 = textureGrad(tex, uv + vec2(rlAtHash(rlV2.x + rlSu, rlV2.y), rlAtHash(rlV2.x, rlV2.y + rlSv)), dx, dy);
  vec4 rlT3 = textureGrad(tex, uv + vec2(rlAtHash(rlV3.x + rlSu, rlV3.y), rlAtHash(rlV3.x, rlV3.y + rlSv)), dx, dy);
  vec3 rlH = (vec3(rlT1.a, rlT2.a, rlT3.a) * 255.0 - ${T2_HEIGHT_FLOOR.toFixed(1)}) / ${(255 - T2_HEIGHT_FLOOR).toFixed(1)};
  vec3 rlW = pow(max(rlWb, vec3(0.0)), vec3(${ANTI_TILE_SHARPNESS.toFixed(1)})) * mix(vec3(1.0), vec3(0.5) + rlH, ${ANTI_TILE_LUMA_BIAS.toFixed(3)});
  rlW /= (rlW.x + rlW.y + rlW.z);
  return vec4((rlW.x * rlT1.rgb + rlW.y * rlT2.rgb + rlW.z * rlT3.rgb) / mean, dot(rlW, rlH));
}
`;

/**
 * GH-3187 (`land.ground`): the land field's sampler (`land-field.ts`). Compiled only into a
 * `GroundMaterial({ terrain2: true, soilSoft: true, land: true })`, after `TERRAIN2_HEADER_GLSL`.
 */
export const LAND_HEADER_GLSL = 'uniform sampler2D uLand;\nuniform float uLandEarthTone; uniform vec3 uLandDustTone; uniform float uLandDust;\n';

/** GH-3392 (`land.ground: "pasture"`): the stone's tone and its joints' (each `rgb` linear, `a` the strength). */
export const LIME_HEADER_GLSL = 'uniform vec4 uLandRock; uniform vec4 uLandJoint;\n';

/** The three places a soft terrain2 blend reads its soil mask from the macro field, whole, as the land program replaces them. */
const SOIL_READ_SKIP = `float rlAtSoil = smoothstep(${T2_SOIL_LO.toFixed(3)}, ${T2_SOIL_HI.toFixed(3)}, (texture2D(uMacro, vRlWorldXZ / uMapSize).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlAtTop;\n`;
const SOIL_READ_CUT = `float rlSoilM = smoothstep(${T2_SOIL_LO.toFixed(3)}, ${T2_SOIL_HI.toFixed(3)}, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;\n`;
const SOIL_READ_WIDE = `float rlSoilWide = rlW0 * smoothstep(${T2_SOIL_SOFT_LO.toFixed(3)}, ${T2_SOIL_SOFT_HI.toFixed(3)}, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;\n`;
/** The open slot's two taps (today's image and the mottle), as `terrain2BlendGlsl` writes them: unconditional. */
const OPEN_TAPS =
  'vec4 rlSandH = vec4(textureGrad(uSand, vGroundUv / uSandTiles, rlGuvDx / uSandTiles, rlGuvDy / uSandTiles).rgb / uSandMean, 0.0);\n' +
  'vec4 rlMot = textureGrad(uMottle, vGroundUv / uMottleTiles, rlGuvDx / uMottleTiles, rlGuvDy / uMottleTiles);\n' +
  'rlSandH.rgb *= mix(vec3(1.0), rlMot.rgb / uMottleMean, uMottleStrength);\n' +
  `rlSandH.a = (rlMot.a * 255.0 - ${T2_HEIGHT_FLOOR.toFixed(1)}) / ${(255 - T2_HEIGHT_FLOOR).toFixed(1)};\n`;

/** The soil slot's tap, as `terrain2BlendGlsl` writes it: hex-tiled, skipped on a 0 raw weight. */
const SOIL_TAP =
  'vec4 rlSoilH = vec4(1.0, 1.0, 1.0, 0.0);\n' +
  'if (rlAtW[5] > 0.0) rlSoilH = rlAntiTile4(uSoil, vGroundUv / uSoilTiles, rlGuvDx / uSoilTiles, rlGuvDy / uSoilTiles, uSoilMean, 5);';
/** The soil slot's texture factor, as `TERRAIN2_WEIGHTS` writes it. */
const SOIL_FACTOR = 'vec3 rlF5 = mix(vec3(1.0), rlSoil, uSoilStrength);\n';

/** GH-3187: the slots a land ground draws with the open ground's grain and no image of their own (`terrain2BlendGlsl`, splice 7). */
export const LAND_GRAIN_SLOTS: readonly (readonly [string, number])[] = [
  ['Scrub', 2],
  ['Grove', 3],
  ['Knoll', 4],
];
/** Where a land ground reads the open ground's two images: on a top where open ground or one of `LAND_GRAIN_SLOTS` is drawn. */
const LAND_OPEN_GRAIN_DRAWN = 'rlAtTop * (rlAtA.r + rlAtA.b + rlAtA.a + rlAtB.r)';

/** The terrain2 prelude: the uv derivatives, the controls and the macro read early, and the six raw weights the taps skip on. */
const TERRAIN2_PRELUDE =
  'vec2 rlGuvDx = dFdx(vGroundUv);\nvec2 rlGuvDy = dFdy(vGroundUv);\n' +
  'vec4 rlAtA = texture2D(uControlA, vRlWorldXZ / uMapSize);\n' +
  'vec4 rlAtB = texture2D(uControlB, vRlWorldXZ / uMapSize);\n' +
  'float rlAtTop = step(vWallAlbedo, -0.5);\n' +
  SOIL_READ_SKIP +
  'float rlAtW[6] = float[6](rlAtTop * rlAtA.r * (1.0 - rlAtSoil), rlAtTop * rlAtA.g + (1.0 - rlAtTop) * max(vWallAlbedo, 0.0), ' +
  'rlAtTop * rlAtA.b, rlAtTop * rlAtA.a, rlAtTop * rlAtB.r, rlAtTop * rlAtA.r * rlAtSoil);\n';

/** The height-aware weights (`heightLerpWeights`), transcribed, after the soil split; replaces the luminance bias. */
const TERRAIN2_WEIGHTS = `// SPIKE terrain2: dry soil takes open ground where the macro field is high, then the height-aware blend (terrain2.ts).
float rlSoilM = smoothstep(${T2_SOIL_LO.toFixed(3)}, ${T2_SOIL_HI.toFixed(3)}, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;
float rlW5 = rlW0 * rlSoilM;
rlW0 = rlW0 * (1.0 - rlSoilM);
vec3 rlSoil = rlSoilH.rgb;
vec3 rlF5 = mix(vec3(1.0), rlSoil, uSoilStrength);
float rlT2W[6] = float[6](rlW0, rlW1, rlW2, rlW3, rlW4, rlW5);
// A slot whose image has no height channel (a JPG: alpha 1) reads the neutral height, not the maximum (slotHeight).
float rlT2H[6] = float[6](
  mix(${T2_NO_HEIGHT.toFixed(3)}, rlSandH.a, uT2HasHeight[0]), mix(${T2_NO_HEIGHT.toFixed(3)}, rlRockH.a, uT2HasHeight[1]),
  mix(${T2_NO_HEIGHT.toFixed(3)}, rlScrubH.a, uT2HasHeight[2]), mix(${T2_NO_HEIGHT.toFixed(3)}, rlGroveH.a, uT2HasHeight[3]),
  mix(${T2_NO_HEIGHT.toFixed(3)}, rlKnollH.a, uT2HasHeight[4]), mix(${T2_NO_HEIGHT.toFixed(3)}, rlSoilH.a, uT2HasHeight[5]));
float rlT2L[6];
float rlT2B[6];
float rlT2Top = -100.0;
float rlT2S = 0.0;
for (int i = 0; i < 6; i++) {
  float rlLive = step(1e-6, rlT2W[i]);
  rlT2L[i] = rlT2W[i] + ${T2_HEIGHT_AMP.toFixed(3)} * rlT2H[i] - (1.0 - rlLive) * 10.0;
  rlT2Top = max(rlT2Top, rlT2L[i]);
  rlT2S += rlT2W[i];
}
float rlT2BSum = 0.0;
for (int i = 0; i < 6; i++) {
  rlT2B[i] = max(rlT2L[i] - (rlT2Top - ${T2_DEPTH.toFixed(3)}), 0.0) * step(1e-6, rlT2W[i]);
  rlT2BSum += rlT2B[i];
}
if (rlT2BSum > 0.0) {
  float rlT2K = rlT2S / rlT2BSum;
  rlW0 = rlT2B[0] * rlT2K;
  rlW1 = rlT2B[1] * rlT2K;
  rlW2 = rlT2B[2] * rlT2K;
  rlW3 = rlT2B[3] * rlT2K;
  rlW4 = rlT2B[4] * rlT2K;
  rlW5 = rlT2B[5] * rlT2K;
}
`;

/** Replaces exactly one occurrence of `from` in `src`, or throws (an anchor that drifted must not compile a half-spliced blend). */
function spliceOnce(src: string, from: string, to: string, what: string): string {
  const n = src.split(from).length - 1;
  if (n !== 1) throw new Error(`terrain2BlendGlsl: the ${what} anchor is in the blend ${n} times, not once`);
  return src.replace(from, () => to);
}

/**
 * `GROUND_BLEND_GLSL` for the terrain2 program: the five slot taps become height-carrying `rlAntiTile4` taps (skipped on a 0 raw
 * weight, exactly, as `antiTileBlendGlsl` does), a sixth soil tap joins them, the luminance bias and its rescale are replaced by
 * `TERRAIN2_WEIGHTS`, the road takes the soil weight down like the others, the soil's tone is mixed in, and its texture term joins
 * the albedo sum. Every anchor must be found exactly once.
 */
export function terrain2BlendGlsl(blend: string = GROUND_BLEND_GLSL, soilSoft = false, land = false, lime = false): string {
  let out = blend;
  PLAIN_TAPS.forEach(([local, stem], slot) => {
    const plain = `vec3 ${local} = texture2D(u${stem}, vGroundUv / u${stem}Tiles).rgb / u${stem}Mean;`;
    const call = `rlAntiTile4(u${stem}, vGroundUv / u${stem}Tiles, rlGuvDx / u${stem}Tiles, rlGuvDy / u${stem}Tiles, u${stem}Mean, ${slot});`;
    // Round 3 (the lead: keep the ripples): the OPEN slot is not hex-tiled, so today's wind-ripple image reads whole; the CC0
    // aerial image lies under it as a low-gain MOTTLE at its own 5-tile repeat (which breaks the 4-tile grid) and gives the open
    // ground its height. Two explicit-gradient taps, unconditional.
    let tiled =
      slot === 0
        ? `vec4 ${local}H = vec4(textureGrad(uSand, vGroundUv / uSandTiles, rlGuvDx / uSandTiles, rlGuvDy / uSandTiles).rgb / uSandMean, 0.0);\n` +
          'vec4 rlMot = textureGrad(uMottle, vGroundUv / uMottleTiles, rlGuvDx / uMottleTiles, rlGuvDy / uMottleTiles);\n' +
          `${local}H.rgb *= mix(vec3(1.0), rlMot.rgb / uMottleMean, uMottleStrength);\n` +
          `${local}H.a = (rlMot.a * 255.0 - ${T2_HEIGHT_FLOOR.toFixed(1)}) / ${(255 - T2_HEIGHT_FLOOR).toFixed(1)};\n` +
          `vec3 ${local} = ${local}H.rgb;`
        : `vec4 ${local}H = vec4(1.0, 1.0, 1.0, 0.0);\nif (rlAtW[${slot}] > 0.0) ${local}H = ${call}\nvec3 ${local} = ${local}H.rgb;`;
    if (slot === 0) tiled = TERRAIN2_PRELUDE + tiled;
    if (slot === 4) tiled += `\n${SOIL_TAP}`;
    out = spliceOnce(out, plain, tiled, `plain ${stem} tap`);
  });
  const biasFrom = out.indexOf('// Height blend: each weight biased');
  const biasTo = out.indexOf('// The road: roadProfile transcribed');
  if (biasFrom < 0 || biasTo < biasFrom) throw new Error('terrain2BlendGlsl: the height-blend section anchors were not found in order');
  out = out.slice(0, biasFrom) + TERRAIN2_WEIGHTS + out.slice(biasTo);
  out = spliceOnce(out, 'rlW4 *= (1.0 - rlRoadSurf);\n', 'rlW4 *= (1.0 - rlRoadSurf);\nrlW5 *= (1.0 - rlRoadSurf);\n', 'road take-down');
  out = spliceOnce(
    out,
    'diffuseColor.rgb = mix(diffuseColor.rgb, uRoadTone, rlRoadSurf);',
    `diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, ${T2_SOIL_TONE.toFixed(3)} * rlW5);\ndiffuseColor.rgb = mix(diffuseColor.rgb, uRoadTone, rlRoadSurf);`,
    'road tone'
  );
  out = spliceOnce(out, '  + rlW4 * (rlF4 - 1.0)\n', '  + rlW4 * (rlF4 - 1.0)\n  + rlW5 * (rlF5 - 1.0)\n', 'albedo sum');
  if (soilSoft) {
    // GH-3187 (`land.ground`): the soil's TONE follows a smooth mask of the same macro value, taken before the height
    // blend cuts the patch's edge, so the colour fades in over about two tiles while the two images still meet on a broken
    // line. `T2_SOIL_SOFT_SHARE` of the tone rides the smooth mask; the rest stays on the cut edge.
    out = spliceOnce(
      out,
      'float rlW5 = rlW0 * rlSoilM;\n',
      `float rlSoilWide = rlW0 * smoothstep(${T2_SOIL_SOFT_LO.toFixed(3)}, ${T2_SOIL_SOFT_HI.toFixed(3)}, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;\nfloat rlW5 = rlW0 * rlSoilM;\n`,
      'soil split'
    );
    out = spliceOnce(
      out,
      `${T2_SOIL_TONE.toFixed(3)} * rlW5);`,
      `${T2_SOIL_TONE.toFixed(3)} * mix(rlW5, rlSoilWide * (1.0 - rlRoadSurf), ${T2_SOIL_SOFT_SHARE.toFixed(3)}));`,
      'soil tone weight'
    );
  }
  if (land) {
    if (!soilSoft) throw new Error('terrain2BlendGlsl: the land field needs the soft soil tone');
    // GH-3187 (`land.ground`): the land field (`land-field.ts`), read ONCE a pixel. Five changes.
    //  1. The read, early, beside the controls': it feeds the taps' skip weights and everything below.
    out = spliceOnce(out, 'float rlAtTop = step(vWallAlbedo, -0.5);\n', 'float rlAtTop = step(vWallAlbedo, -0.5);\nvec4 rlAtLand = texture2D(uLand, vRlWorldXZ / uMapSize);\n', 'land read');
    //  2. The three soil masks are the field's earth value and no smoothstep of the macro field (three texture reads fewer).
    //     The smooth mask is the value itself (a tone, no image). The cut mask is its upper part, where the earth IMAGE takes
    //     the ground over: it is 0 up to `LAND_EARTH_CUT_LO`. So the skip weight is a step at that value, and the earth image
    //     is tapped only where it has weight: not on the plain, and not on the faded outer half of the earth at a cliff's
    //     foot, which is the tone alone. (The skip weight was the value itself, and the image was read for nothing there.)
    out = spliceOnce(out, SOIL_READ_SKIP, `float rlAtSoil = step(${LAND_EARTH_CUT_LO.toFixed(3)}, rlAtLand.r) * rlAtTop;\n`, 'skip mask');
    out = spliceOnce(out, SOIL_READ_CUT, `float rlSoilM = smoothstep(${LAND_EARTH_CUT_LO.toFixed(3)}, ${LAND_EARTH_CUT_HI.toFixed(3)}, rlAtLand.r) * rlTop;\n`, 'cut mask');
    out = spliceOnce(out, SOIL_READ_WIDE, 'float rlSoilWide = rlW0 * rlAtLand.r * rlTop;\n', 'smooth mask');
    //  3. A rock top's pockets: the earth image is tapped there, and before the height blend the rock hands the pocket's
    //     share of its weight to earth (`landMoves`). The blend then cuts the two on the rock image's own height, so the
    //     earth lies in the rock's joints.
    out = spliceOnce(
      out,
      'rlAtTop * rlAtB.r, rlAtTop * rlAtA.r * rlAtSoil);\n',
      'rlAtTop * rlAtB.r, rlAtTop * rlAtA.r * rlAtSoil);\nrlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;\n',
      'skip weights'
    );
    out = spliceOnce(
      out,
      'rlW0 = rlW0 * (1.0 - rlSoilM);\n',
      'rlW0 = rlW0 * (1.0 - rlSoilM);\nfloat rlPocket = rlW1 * rlAtLand.b * rlTop;\nrlW1 -= rlPocket;\nrlW5 += rlPocket;\n',
      'land moves'
    );
    //  4. The earth's tone: weak on open ground, most of it on the field's own soft value, and fuller in a rock top's
    //     joints, which are small (`rlA.g` is 1 on a rock top).
    out = spliceOnce(
      out,
      `diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, ${T2_SOIL_TONE.toFixed(3)} * mix(rlW5, rlSoilWide * (1.0 - rlRoadSurf), ${T2_SOIL_SOFT_SHARE.toFixed(3)}));`,
      `diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, mix(uLandEarthTone * mix(rlW5, rlSoilWide * (1.0 - rlRoadSurf), ${T2_SOIL_SOFT_SHARE.toFixed(3)}), ${LAND_JOINT_TONE.toFixed(3)} * rlW5, rlTop * rlA.g));\n` +
        // GH-3325: dust near buildings, the field's G; 0 on every map but a coastal-plain one, where nothing is mixed.
        'diffuseColor.rgb = mix(diffuseColor.rgb, uLandDustTone, uLandDust * rlAtLand.g * rlTop * (1.0 - rlRoadSurf));',
      'land tones'
    );
    //  5. A saving: the open slot's two taps are skipped where no open ground is drawn (a rock top, a wall). Both carry
    //     explicit gradients, so the branch is legal; skipped, the slot reads as the others do when they are.
    out = spliceOnce(out, OPEN_TAPS, `vec4 rlSandH = vec4(1.0, 1.0, 1.0, 0.0);\nif (${LAND_OPEN_GRAIN_DRAWN} > 0.0) {\nvec4 rlMot = textureGrad(uMottle, vGroundUv / uMottleTiles, rlGuvDx / uMottleTiles, rlGuvDy / uMottleTiles);\n` +
      'rlSandH = vec4(textureGrad(uSand, vGroundUv / uSandTiles, rlGuvDx / uSandTiles, rlGuvDy / uSandTiles).rgb / uSandMean * mix(vec3(1.0), rlMot.rgb / uMottleMean, uMottleStrength), ' +
      `(rlMot.a * 255.0 - ${T2_HEIGHT_FLOOR.toFixed(1)}) / ${(255 - T2_HEIGHT_FLOOR).toFixed(1)});\n}\n`, 'open taps');
    //  6. A saving (28 Dec 2026): the earth has no image of its own. It is drawn with the grain of the ground it lies on,
    //     the open ground's on the plain and the rock's in a top's joints (`rlA.g` is 1 on a rock top), under its own tone,
    //     and it stands at the neutral height, so the height blend still cuts its edge on that ground's own relief. The
    //     earth image was three reads a pixel over a fifth to a quarter of a land map, the costliest single part of this
    //     program (`tools/src/perf/land-ground-split.ts`: 0.53 and 0.36 ms of a 3.9 and 4.5 ms ground draw). The skip
    //     weight `rlAtW[5]` is still written and no tap reads it. The app hands a land ground no earth image to fetch
    //     (`withLandGround`), so `uSoil` stays the white pixel it was made with.
    out = spliceOnce(out, SOIL_TAP, `vec4 rlSoilH = vec4(1.0, 1.0, 1.0, ${T2_NO_HEIGHT.toFixed(3)});`, 'earth tap');
    out = spliceOnce(out, SOIL_FACTOR, 'vec3 rlF5 = mix(rlF0, rlF1, rlTop * rlA.g);\n', 'earth grain');
    //  7. A saving (28 Dec 2026, the grain route): cover scrub, a grove's floor and a knoll have no image of their own
    //     either. Each is drawn with the open ground's grain (`rlF0`: the open image over its under-image, at the open
    //     ground's strength) under its own tone, which is a vertex colour and is untouched, and stands at the neutral
    //     height, so the height blend cuts its edge on the open ground's relief as it does the earth's. The three were
    //     hex-tiled, nine reads a pixel where a cover is drawn: 0.43 and 0.41 ms of a 3.9 and 4.5 ms ground draw on
    //     tel_marum_2 and tel_marum_3 (`land-ground-split.ts`, part `no-small`), measured with the images left out. So
    //     the open ground's two taps (splice 5) run wherever open ground OR one of the three is drawn
    //     (`LAND_OPEN_GRAIN_DRAWN`). The knoll's image is still the ROAD's grain (`uKnoll` in the road block), so the app
    //     still hands it over; the scrub's and the grove's it does not (`withLandGround`).
    for (const [stem, slot] of LAND_GRAIN_SLOTS) {
      out = spliceOnce(
        out,
        `vec4 rl${stem}H = vec4(1.0, 1.0, 1.0, 0.0);\nif (rlAtW[${slot}] > 0.0) rl${stem}H = rlAntiTile4(u${stem}, vGroundUv / u${stem}Tiles, rlGuvDx / u${stem}Tiles, rlGuvDy / u${stem}Tiles, u${stem}Mean, ${slot});`,
        `vec4 rl${stem}H = vec4(1.0, 1.0, 1.0, ${T2_NO_HEIGHT.toFixed(3)});`,
        `${stem} tap`
      );
      out = spliceOnce(out, `vec3 rlF${slot} = mix(vec3(1.0), rl${stem}, u${stem}Strength);\n`, `vec3 rlF${slot} = rlF0;\n`, `${stem} grain`);
    }
  }
  if (lime) {
    if (!land) throw new Error('terrain2BlendGlsl: the limestone needs the land field');
    // GH-3392: limestone through the grass. The field's fourth byte hands open ground's weight to the ROCK slot before the
    // height blend, so the grass closes over the stone's low places and leaves its high ones bare: the edge is the stone's own
    // relief and no painted line. The stone takes its tone after the hollows', with earth in its lowest places.
    out = spliceOnce(out, 'rlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;\n', 'rlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;\nrlAtW[1] += rlAtTop * rlAtA.r * rlAtLand.a;\n', 'limestone skip');
    out = spliceOnce(
      out,
      'rlW1 -= rlPocket;\nrlW5 += rlPocket;\n',
      'rlW1 -= rlPocket;\nrlW5 += rlPocket;\nfloat rlLime = rlW0 * rlAtLand.a * rlTop;\nrlW0 -= rlLime;\nrlW1 += rlLime;\nrlLime /= max(rlW1, 1e-4);\n',
      'limestone move'
    );
    const dust = 'diffuseColor.rgb = mix(diffuseColor.rgb, uLandDustTone, uLandDust * rlAtLand.g * rlTop * (1.0 - rlRoadSurf));';
    out = spliceOnce(
      out,
      dust,
      `${dust}\nfloat rlJoint = uLandJoint.a * (1.0 - smoothstep(${LIME_JOINT_LO.toFixed(3)}, ${LIME_JOINT_HI.toFixed(3)}, rlRockH.a));\n` +
        'diffuseColor.rgb = mix(diffuseColor.rgb, mix(uLandRock.rgb, uLandJoint.rgb, rlJoint), uLandRock.a * rlLime * rlW1);',
      'limestone tone'
    );
  }
  return out;
}

/**
 * THE WET GROUND (GH-871 P4 Task 4). Every line below sits inside an
 * `#ifdef THEME_WET` block (`wetBlock`), and `GroundMaterial` splices these
 * blocks in only when it was built `{ wet: true }` -- which sets the define --
 * so `new GroundMaterial()` compiles today's source, byte for byte, and
 * `tools/src/theme-identity.test.ts` proves it on output: stripping every
 * `THEME_WET` block from the wetland program reproduces arid's.
 *
 * NO NESTED PREPROCESSOR conditionals inside a block (the strip is a lazy match
 * to the first `#endif`), no backticks and no dollar signs (this is a JS
 * template literal, and `String.replace` reads `$&` in a replacement).
 *
 * Every term has a TS mirror in `wet-shading.ts`, the constants are
 * interpolated from it, and `mesh.test.ts` pins that the compiled string
 * carries them. What the terms are, and why, is that file's header.
 *
 * Four blocks, and a fifth where the program has the ring glint, in the order three.js runs the chunks they follow:
 *  - HEADER (after `<common>`): the wet uniforms, `rlRipHash` and `rlRipple`.
 *  - COLOR (after `<color_fragment>`, behind the blend and the relief albedo):
 *    the water and puddle surface, the rim, and the ripple's swing. Its locals
 *    are `rlWet`-prefixed and live at `main()` scope: the roughness block reads
 *    `rlWetCov`.
 *  - ROUGHNESS (after `<roughnessmap_fragment>`): the per-surface roughness,
 *    written into three's own `roughnessFactor`.
 *  - NORMAL (after the relief normal): the ripple's tilt.
 *  - LIGHT (after `<lights_fragment_begin>`, `glitter` only): the ring glint, on the overcast sky's radiance.
 *
 * `uWetSky` is `overcast.0` linear x the rain `hazeRadiance` (the
 * constructor's `applyWetUniforms`). It is mixed into the ALBEDO, as the plan's
 * R-5 says; the light then scales the albedo once more, so the sky term reads
 * at about `hazeRadiance` squared. T4's report states the number.
 */
const f5 = (v: number): string => v.toFixed(5);

const WET_UNIFORMS_GLSL = /* glsl */ `
uniform sampler2D uControlC;
uniform float uPuddleReflect;
uniform float uMarshReflect;
uniform float uWetAmp;
uniform float uMarshAmp;
uniform float uRippleAmp;
uniform float uRippleTimeSec;
uniform vec3 uWetSky;
uniform vec3 uWetRim;
`;

const WET_HASH_FN_GLSL = /* glsl */ `
// tileHash in uint arithmetic (decal-pool.ts's rlHash, the same constants).
float rlRipHash(int xi, int yi) {
  uint h = uint(xi) * ${TILE_HASH_MX}u + uint(yi) * ${TILE_HASH_MY}u;
  h = (h ^ (h >> ${TILE_HASH_SHIFT_A}u)) * ${TILE_HASH_MIX}u;
  h = h ^ (h >> ${TILE_HASH_SHIFT_B}u);
  return float(h >> 8u) / 16777216.0;
}
`;

const WET_RIPPLE_FN_GLSL = /* glsl */ `
// Ripples at world xz p, sim time t: vec3(normal offset x, offset z, swing).
vec3 rlRipple(vec2 p, float t) {
  vec2 rlCell = floor(p / ${f5(RIPPLE_CELL_TILES)});
  int rlCx = int(rlCell.x);
  int rlCz = int(rlCell.y);
  vec2 rlOff = vec2(0.0);
  float rlSwing = 0.0;
  for (int k = 0; k < ${RIPPLES_PER_CELL}; k++) {
    int rlKa = k * ${RIPPLE_RING_STRIDE};
    float rlHx = rlRipHash(rlCx + ${RIPPLE_X_STREAM[0]} + rlKa, rlCz + ${RIPPLE_X_STREAM[1]});
    float rlHz = rlRipHash(rlCx + ${RIPPLE_Z_STREAM[0]} + rlKa, rlCz + ${RIPPLE_Z_STREAM[1]});
    float rlHp = rlRipHash(rlCx + ${RIPPLE_PHASE_STREAM[0]} + rlKa, rlCz + ${RIPPLE_PHASE_STREAM[1]});
    vec2 rlCentre = rlCell * ${f5(RIPPLE_CELL_TILES)} + vec2(${f5(RIPPLE_CENTRE_MARGIN_TILES)})
      + ${f5(RIPPLE_CELL_TILES - 2 * RIPPLE_CENTRE_MARGIN_TILES)} * vec2(rlHx, rlHz);
    float rlX = t / ${f5(RIPPLE_LIFE_S)} + rlHp;
    float rlU = rlX - floor(rlX);
    float rlRadius = ${f5(RIPPLE_RING_TILES)} * rlU;
    vec2 rlDv = p - rlCentre;
    float rlD = length(rlDv);
    float rlBand = clamp(1.0 - abs(rlD - rlRadius) / ${f5(RIPPLE_BAND_HALF_TILES)}, 0.0, 1.0);
    float rlS = (1.0 - rlU) * rlBand * sign(rlD - rlRadius);
    if (rlD > 0.00001) rlOff += rlDv / rlD * (rlS * ${f5(RIPPLE_TILT_TAN)});
    rlSwing += rlS;
  }
  float rlLen = length(rlOff);
  if (rlLen > ${f5(RIPPLE_TILT_TAN)}) rlOff *= ${f5(RIPPLE_TILT_TAN)} / rlLen;
  return vec3(rlOff, clamp(rlSwing, -1.0, 1.0));
}
`;

/** GH-1361 slice 2: the ring glint's uniforms, and what the ripple function hands back through them: `rlRipGlint`, the light on the rings
 *  at this fragment, from the pixel size in `rlRipPx` (`wet-shading.ts`'s `glintAt` is the maths and says what each number is). */
const WET_GLINT_HEAD_GLSL = /* glsl */ `
uniform float uGlitterGain;
uniform vec2 uGlitterDir;
uniform sampler2D uGlitterShroud;
float rlRipGlint = 0.0;
float rlRipPx = 0.0;
`;

/** The ring glint, inside the ripple function's own ring loop, so it costs no second walk over the rings. */
const WET_GLINT_RING_GLSL = /* glsl */ `
    float rlGh = clamp(${f5(GLINT_LINE_PIXELS)} * rlRipPx, ${f5(GLINT_LINE_MIN_TILES)}, ${f5(GLINT_LINE_MAX_TILES)});
    float rlGl = 1.0 - smoothstep(0.0, rlGh, abs(rlD - rlRadius));
    if (rlGl > 0.0) {
      float rlGb = clamp((rlRipHash(rlCx + ${GLINT_BIRTH_STREAM[0]} + rlKa + int(floor(rlX)) * ${GLINT_BIRTH_STRIDE}, rlCz + ${GLINT_BIRTH_STREAM[1]}) - ${f5(GLINT_DARK_SHARE)}) / ${f5(1 - GLINT_DARK_SHARE)}, 0.0, 1.0);
      float rlGa = mix(${f5(GLINT_RING)}, 1.0, smoothstep(${f5(GLINT_ARC_NONE_COS)}, ${f5(GLINT_ARC_FULL_COS)}, dot(rlDv, uGlitterDir) / max(rlD, 0.00001)));
      rlRipGlint += rlGb * rlGb * rlGa * rlGl * smoothstep(0.0, ${f5(GLINT_RISE)}, rlU) * (1.0 - rlU * rlU) * min(1.0, 2.0 * rlGh / max(rlRipPx, 0.00001));
    }
`;

/** The ripple function with the ring glint in its loop. */
const WET_RIPPLE_GLINT_FN_GLSL = WET_RIPPLE_FN_GLSL.replace('    rlSwing += rlS;\n', (line) => `${line}${WET_GLINT_RING_GLSL.slice(1)}`);

const WET_COLOR_HEAD_GLSL = /* glsl */ `
vec4 rlWetC = texture2D(uControlC, rlCtlUv);
float rlWetMarsh = rlWetC.r * uMarshAmp * uWetAmp * rlTop;
float rlWetPud = rlWetC.g * uWetAmp * rlTop;
float rlWetM = max(rlWetMarsh, rlWetPud);
float rlWetRefl = (rlWetMarsh * uMarshReflect + rlWetPud * uPuddleReflect) / max(rlWetMarsh + rlWetPud, 0.0001);
float rlWetCov = smoothstep(${f5(WATER_COVER_LO)}, ${f5(WATER_COVER_HI)}, rlWetM);
`;

const WET_COLOR_PIXEL_GLSL = /* glsl */ `
// One pixel's size on screen, in tiles, for the ring glint's line (the camera's right axis is not foreshortened).
rlRipPx = length(dFdx(vRlWorldXZ));
`;

const WET_COLOR_RIPPLE_GLSL = /* glsl */ `
// Ripples: water fragments only (the mask's 0.5 crossing), on the sim clock.
vec2 rlWetOff = vec2(0.0);
float rlWetSwing = 0.0;
if (uRippleAmp > 0.0 && rlWetM >= 0.5) {
  vec3 rlWetRp = rlRipple(vRlWorldXZ, uRippleTimeSec);
  rlWetOff = rlWetRp.xy * uRippleAmp;
  rlWetSwing = rlWetRp.z * uRippleAmp;
}
rlWetRefl = clamp(rlWetRefl * (1.0 + ${f5(RIPPLE_REFLECT_SWING)} * rlWetSwing), 0.0, 1.0);
`;

const WET_COLOR_RIM_GRADIENT_GLSL = /* glsl */ `
// The rim: tiles to the mask's 0.5 crossing, from the mask's own gradient in world xz.
vec2 rlWetDx = dFdx(vRlWorldXZ);
vec2 rlWetDy = dFdy(vRlWorldXZ);
float rlWetDet = rlWetDx.x * rlWetDy.y - rlWetDx.y * rlWetDy.x;
rlWetDet = abs(rlWetDet) < 0.000000000001 ? 0.000000000001 : rlWetDet;
float rlWetGx = (dFdx(rlWetM) * rlWetDy.y - dFdy(rlWetM) * rlWetDx.y) / rlWetDet;
float rlWetGz = (dFdy(rlWetM) * rlWetDx.x - dFdx(rlWetM) * rlWetDy.x) / rlWetDet;
float rlWetDist = max(0.5 - rlWetM, 0.0) / max(length(vec2(rlWetGx, rlWetGz)), ${f5(RIM_GRAD_FLOOR)});
float rlWetRim = (1.0 - smoothstep(0.0, ${f5(WATER_RIM_TILES)}, rlWetDist)) * (1.0 - rlWetCov);
`;

const WET_COLOR_RIM_MASK_GLSL = /* glsl */ `
// The rim, cheap: ASSUMES the mask's gradient is one texel over CONTROL_TEXELS_PER_TILE (no derivatives); an approximation.
float rlWetRim = (1.0 - smoothstep(0.0, ${f5(WATER_RIM_TILES * CONTROL_TEXELS_PER_TILE)}, max(0.5 - rlWetM, 0.0))) * (1.0 - rlWetCov);
`;

const WET_COLOR_SURFACE_GLSL = /* glsl */ `
// The surface: the tone under it x WATER_ALBEDO, mixed toward the sky by the reflectance.
vec3 rlWetWater = mix(vec3(${f5(WATER_ALBEDO)}) * diffuseColor.rgb, uWetSky, rlWetRefl);
`;

/** Water in sight only: the shroud gate is a factor of the term itself, so no glint shows from under the fog of war. */
const WET_COLOR_GLITTER_GLSL = /* glsl */ `
// The rings' light, where the player sees the water. rlWetGlit is read behind the lights.
float rlWetGlit = 0.0;
if (uGlitterGain > 0.0 && rlRipGlint > 0.0) {
  rlWetGlit = uGlitterGain * min(rlRipGlint, 1.0) * rlWetCov * smoothstep(${f5(GLITTER_SIGHT_LO)}, ${f5(GLITTER_SIGHT_HI)}, textureLod(uGlitterShroud, rlCtlUv, 0.0).r);
}
`;

/** Behind three's lights, so nothing scales it: the overcast sky's own radiance, mirrored. It is not the sun's, so it takes no sun shadow. */
const WET_GLITTER_LIGHT_GLSL = /* glsl */ `
reflectedLight.directSpecular += uWetSky * rlWetGlit;
`;

const WET_COLOR_COMPOSE_RIM_GLSL = /* glsl */ `
diffuseColor.rgb = mix(mix(diffuseColor.rgb, uWetRim, rlWetRim), rlWetWater, rlWetCov);
`;

const WET_COLOR_COMPOSE_PLAIN_GLSL = /* glsl */ `
diffuseColor.rgb = mix(diffuseColor.rgb, rlWetWater, rlWetCov);
`;

const WET_ROUGHNESS_GLSL = /* glsl */ `
{ float rlWetRough = mix(${f5(ROUGHNESS_OPEN)}, ${f5(ROUGHNESS_ROAD)}, rlRoadSurf);
  rlWetRough = mix(rlWetRough, ${f5(ROUGHNESS_BASALT)}, rlW1 * rlTop);
  rlWetRough = mix(rlWetRough, ${f5(ROUGHNESS_WATER)}, rlWetCov);
  roughnessFactor = rlWetRough; }
`;

const WET_ROUGHNESS_WATER_GLSL = /* glsl */ `
roughnessFactor = mix(${f5(ROUGHNESS_OPEN)}, ${f5(ROUGHNESS_WATER)}, rlWetCov);
`;

const WET_NORMAL_GLSL = /* glsl */ `
normal = normalize(normal + (viewMatrix * vec4(rlWetOff.x, 0.0, rlWetOff.y, 0.0)).xyz);
`;

/** The define that switches the wet blocks on. */
export const THEME_WET_DEFINE = 'THEME_WET';

/**
 * Which wet terms a wet ground program compiles (GH-871 cheap-wet follow-up).
 * `FULL_WET_PROGRAM` is the P4 program plus the ring glint (GH-1361), and is what `high` draws;
 * the cheaper tiers drop terms at COMPILE time, never with a runtime branch.
 *
 *  - `rim`: `'gradient'` reads the mask's gradient off `dFdx`/`dFdy` (the derivative
 *    pair and a 2x2 solve); `'mask'` ASSUMES the gradient is a constant one texel over
 *    `CONTROL_TEXELS_PER_TILE` and uses no derivatives. It is an approximation, not the same
 *    band: it agrees with the gradient form only on a hard texel edge that runs along an axis
 *    and with `uWetAmp`, `uMarshAmp` and `rlTop` at 1. The stored masks are SOFT, so where the real
 *    gradient is shallower the `'mask'` bank is wider, and on a diagonal edge it differs by up to
 *    sqrt 2. `'off'` draws no bank.
 *  - `ripples`: the ring lookup, its reflectance swing and its normal tilt. Off, the
 *    header function, the colour lines and the normal block are all absent.
 *  - `roughness`: `'full'` is the per-surface block (open, road mud, basalt, water);
 *    `'water'` mixes the open-ground roughness toward the water's by the coverage and
 *    nothing else.
 */
export interface WetProgram {
  readonly rim: 'gradient' | 'mask' | 'off';
  readonly ripples: boolean;
  readonly roughness: 'full' | 'water';
  /** GH-1361 slice 2 (ruling D3: `high` only): the glint on the ripple rings, so it needs `ripples`. Off, not one line or uniform of it is
   *  compiled. */
  readonly glitter: boolean;
}

export const FULL_WET_PROGRAM: WetProgram = { rim: 'gradient', ripples: true, roughness: 'full', glitter: true };

/**
 * What each quality tier (`RenderQuality.rain.ground`) compiles. `lite` (medium) takes the rim off the
 * derivatives and the roughness to the water's alone; `minimal` (low, which draws no ripples) also drops the bank
 * and the ripple code. What each term costs, measured, is in `docs/PERFORMANCE.md` ("Wetland cheap wet").
 */
export const WET_PROGRAM_TIERS: Readonly<Record<WetGroundTier, WetProgram>> = {
  full: FULL_WET_PROGRAM,
  lite: { rim: 'mask', ripples: true, roughness: 'water', glitter: false },
  minimal: { rim: 'off', ripples: false, roughness: 'water', glitter: false },
};

function joinGlsl(parts: readonly string[]): string {
  return parts.map((p) => p.trim()).join('\n');
}

export function sameWetProgram(a: WetProgram, b: WetProgram): boolean {
  return a.rim === b.rim && a.ripples === b.ripples && a.roughness === b.roughness && a.glitter === b.glitter;
}

/** A program's name in a cache key: `rim-<r>-rip<0|1>-rough-<full|water>`, and `-glit` when it draws the ring glint. */
export function wetProgramId(w: WetProgram): string {
  return `rim-${w.rim}-rip${w.ripples ? 1 : 0}-rough-${w.roughness}${w.glitter ? '-glit' : ''}`;
}

/** The header block (uniforms, and the functions of the ripples and the glitter when the program has them). */
export function wetHeaderGlsl(w: WetProgram): string {
  return joinGlsl([
    WET_UNIFORMS_GLSL,
    ...(w.ripples ? [WET_HASH_FN_GLSL] : []),
    ...(w.glitter ? [WET_GLINT_HEAD_GLSL] : []),
    ...(w.ripples ? [w.glitter ? WET_RIPPLE_GLINT_FN_GLSL : WET_RIPPLE_FN_GLSL] : []),
  ]);
}

/** The colour block (after `<color_fragment>`). */
export function wetColorGlsl(w: WetProgram): string {
  return joinGlsl([
    WET_COLOR_HEAD_GLSL,
    ...(w.glitter ? [WET_COLOR_PIXEL_GLSL] : []),
    ...(w.ripples ? [WET_COLOR_RIPPLE_GLSL] : []),
    ...(w.rim === 'gradient' ? [WET_COLOR_RIM_GRADIENT_GLSL] : w.rim === 'mask' ? [WET_COLOR_RIM_MASK_GLSL] : []),
    WET_COLOR_SURFACE_GLSL,
    ...(w.glitter ? [WET_COLOR_GLITTER_GLSL] : []),
    w.rim === 'off' ? WET_COLOR_COMPOSE_PLAIN_GLSL : WET_COLOR_COMPOSE_RIM_GLSL,
  ]);
}

/** One wet block: a leading newline, so removing exactly this text leaves the
 *  dry source (`\n#ifdef THEME_WET` ... `\n#endif`, no trailing newline). */
function wetBlock(glsl: string): string {
  return `\n#ifdef ${THEME_WET_DEFINE}\n${glsl.trim()}\n#endif`;
}

/** One quartet of uniforms per slot, each starting at its own image's numbers
 *  (`DEFAULT_ALBEDO_FOR_SLOT`) with a valid 1x1 sampler bound and a strength
 *  of 0 -- so a map with no texture, or one whose fetch failed, draws the flat
 *  palette tone it always did rather than a white or undefined one. Plus the
 *  control map and the macro field at their "nothing here" defaults
 *  (`defaultControlA` and its siblings), which fail soft the same way, and a
 *  neutral `(1, 1, 1)` hue pull until `ThreeRenderer` resolves the palette's.
 *  The road is on, with white tones until `ThreeRenderer` binds the palette's
 *  -- unseen, since the default control B says no road is within range -- and
 *  its grain gain 0 until the knoll image lands (F-12). */
function groundUniforms(): Record<string, THREE.IUniform> {
  const u: Record<string, THREE.IUniform> = {};
  for (const slot of GROUND_SLOTS) {
    const names = slotUniforms(slot);
    const id = DEFAULT_ALBEDO_FOR_SLOT[slot];
    u[names.map] = { value: whitePixel() };
    u[names.strength] = { value: 0 };
    u[names.mean] = { value: albedoMean(id) };
    u[names.tiles] = { value: GROUND_ALBEDOS[id].tiles };
  }
  u.uControlA = { value: defaultControlA() };
  u.uControlB = { value: defaultControlB() };
  u.uMacro = { value: defaultMacro() };
  u.uMapSize = { value: new THREE.Vector2(1, 1) };
  u.uMacroAmp = { value: 1 };
  u.uMacroBright = { value: new THREE.Vector3(1, 1, 1) };
  u.uMacroDark = { value: new THREE.Vector3(1, 1, 1) };
  u.uRoadOn = { value: 1 };
  u.uRoadTone = { value: new THREE.Vector3(1, 1, 1) };
  u.uShoulderTone = { value: new THREE.Vector3(1, 1, 1) };
  u.uRutTone = { value: new THREE.Vector3(1, 1, 1) };
  u.uRoadGrainTiles = { value: ROAD_GRAIN_TILES };
  u.uRoadGrainGain = { value: 0 };
  // Relief read (`relief-read.ts`): the slope light's gain (1 is off), the
  // contour and tint amplitudes (0 is off), the map's median open-ground
  // height and one level's height, both in world Y.
  u.uReliefSlopeGain = { value: RELIEF_SLOPE_GAIN };
  u.uReliefContour = { value: 1 };
  u.uReliefTint = { value: 1 };
  u.uReliefMedianY = { value: 0 };
  u.uReliefLevelY = { value: WORLD_PER_LEVEL };
  return u;
}

/** SPIKE (`&terrain2`): the soil slot's four uniforms (strength 0 until its image lands, the `sand` slot's fail-soft rule) and its
 *  palette tone (white until `ThreeRenderer` binds the theme's `earth`). Added to the record only on a terrain2 ground. */
function terrain2Uniforms(): Record<string, THREE.IUniform> {
  return {
    uSoil: { value: whitePixel() },
    uSoilStrength: { value: 0 },
    uSoilMean: { value: new THREE.Vector3(1, 1, 1) },
    uSoilTiles: { value: 1 },
    uSoilTone: { value: new THREE.Vector3(1, 1, 1) },
    // Which slots' images carry height, in GROUND_SLOTS order then soil: 0 until the loader binds a `T2_ALBEDOS` image.
    uT2HasHeight: { value: [0, 0, 0, 0, 0, 0] },
    // Round 3: the soil's macro-field bias (a green map's soil is set a little higher by the app) and the open ground's mottle
    // (the CC0 aerial sand under today's image; strength 0 until it lands).
    uSoilBias: { value: 0 },
    uMottle: { value: whitePixel() },
    uMottleStrength: { value: 0 },
    uMottleMean: { value: new THREE.Vector3(1, 1, 1) },
    uMottleTiles: { value: 1 },
  };
}

/**
 * The uniforms only a wet ground program declares (GH-871 P4 T4). Added to the
 * record ONLY for `{ wet: true }`, so a dry `GroundMaterial` has exactly the
 * uniform names it always had (the `scene` digest sorts and hashes them). The
 * reflectances start at `weather.ts`'s constants; amplitudes start at 1 (the
 * debug layers write 0); `uWetSky` and `uWetRim` are white until
 * `ThreeRenderer.applyWetUniforms` binds the palette's.
 */
function wetUniforms(): Record<string, THREE.IUniform> {
  return {
    uControlC: { value: defaultControlC() },
    uPuddleReflect: { value: PUDDLE_REFLECT },
    uMarshReflect: { value: MARSH_REFLECT },
    uWetAmp: { value: 1 },
    uMarshAmp: { value: 1 },
    uRippleAmp: { value: 1 },
    uRippleTimeSec: { value: 0 },
    uWetSky: { value: new THREE.Vector3(1, 1, 1) },
    uWetRim: { value: new THREE.Vector3(1, 1, 1) },
  };
}

/** GH-1361 slice 2: the ring glint's three, added only for a program that draws it (`high`'s), so `medium` and `low` keep the record they
 *  had. Off, and under a shroud that says "never seen", until `ThreeRenderer` binds its own and writes the gain. */
function glitterUniforms(): Record<string, THREE.IUniform> {
  return { uGlitterGain: { value: 0 }, uGlitterDir: { value: new THREE.Vector2(0, 0) }, uGlitterShroud: { value: defaultControlC() } };
}

/**
 * The drawn ground: `MeshStandardMaterial` with the vertex palette tone
 * multiplied by the five-slot albedo blend, lit and shadowed by the scene.
 *
 * The retired `groundSurfaceMaterial` shaded slopes itself against a private
 * light; the sun does that now, so `GROUND_RELIEF_STRENGTH` and its floor and
 * ceiling are gone with it -- and with them the arithmetic identity
 * (`1 + R * (N.L - up.L)`, exactly 1.0 at an up normal) that used to keep flat
 * ground byte-identical to the unlit path. Nothing is byte-identical to that
 * path any more: the whole scene is lit.
 *
 * The blend is injected AFTER `<color_fragment>`, which is where three.js
 * multiplies the vertex colour into `diffuseColor`. That order is the
 * contract, not a convenience: the albedo has to scale the palette tone rather
 * than stand in for it, because the ratio form is what keeps the surface's
 * average on-palette (`GROUND_ALBEDOS`). Injected before it, the albedo would
 * scale the material's own flat white `color` and the vertex tone would then
 * overwrite the result.
 *
 * `uniforms` is a field on this subclass so `ThreeRenderer.loadGroundTexture`
 * and the `ground-albedo` debug layer keep writing
 * `uniforms.uSandStrength.value` exactly as before; `onBeforeCompile` hands the
 * SAME uniform objects to the program, so a write here is a write the GPU sees.
 *
 * `customProgramCacheKey` replaces three.js's default, which is the callback's
 * own `toString()` -- correct, but a long string rebuilt and compared every
 * time this material is initialised. A constant is cheaper and reads better in
 * a cache key; what it must be is stable per class and DIFFERENT from every
 * other injected material's (`decor-mesh.ts`'s `rl-foliage-sway` is the other
 * one in the terrain). (three.js appends this to the full parameter hash rather than
 * replacing it, so a constant cannot collapse two genuinely different
 * programs -- a shadow-casting variant, a different light count -- into one.)
 */
/** GH-3187 (`land.ground`): the land field (an empty pixel until `ThreeRenderer` binds the map's). Added to the record
 *  only on a land ground. */
function limeUniforms(): Record<string, THREE.IUniform> {
  return { uLandRock: { value: new THREE.Vector4(1, 1, 1, 0) }, uLandJoint: { value: new THREE.Vector4(1, 1, 1, 0) } };
}

function landUniforms(): Record<string, THREE.IUniform> {
  return {
    uLand: { value: neutralLand() },
    uLandEarthTone: { value: LAND_EARTH_TONE },
    uLandDustTone: { value: new THREE.Vector3(1, 1, 1) },
    uLandDust: { value: 0 },
  };
}

/**
 * GH-3325: a land ground's own earth strength and its dust near buildings (`TerrainTones.earthStrength`, `landDust`,
 * `landDustStrength`, the coastal plain's), written to a land program's uniforms. Absent, the defaults: the highland's earth
 * strength and no dust at all. The renderer calls it once, where it writes the ground's other tones.
 */
export function setLandTones(
  uniforms: Record<string, THREE.IUniform>,
  tones: { earthStrength?: number; landDust?: string; landDustStrength?: number; landRock?: string; landRockStrength?: number; landJoint?: string; landJointStrength?: number }
): void {
  // GH-3392: a program without the limestone has neither uniform.
  for (const [name, tone, strength] of [['uLandRock', tones.landRock, tones.landRockStrength], ['uLandJoint', tones.landJoint, tones.landJointStrength]] as const) {
    if (uniforms[name] !== undefined && tone !== undefined) (uniforms[name].value as THREE.Vector4).set(...(hexToLinear(tone) as [number, number, number]), strength ?? 0);
  }
  (uniforms.uLandEarthTone as THREE.IUniform).value = tones.earthStrength ?? LAND_EARTH_TONE;
  if (tones.landDust !== undefined) ((uniforms.uLandDustTone as THREE.IUniform).value as THREE.Vector3).fromArray(hexToLinear(tones.landDust));
  (uniforms.uLandDust as THREE.IUniform).value = tones.landDust === undefined ? 0 : (tones.landDustStrength ?? 0);
}

/** One texel of a land field that asks for nothing: no earth and no pocket. */
function neutralLand(): THREE.DataTexture {
  return asGroundData(new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType));
}

/** A land field (`land-field.ts`) as a texture: RGBA bytes, filtered like the macro field. */
export function landTexture(field: { readonly size: number; readonly data: Uint8Array }): THREE.DataTexture {
  return asGroundData(new THREE.DataTexture(uploadable(field.data), field.size, field.size, THREE.RGBAFormat, THREE.UnsignedByteType));
}

export class GroundMaterial extends THREE.MeshStandardMaterial {
  /** GH-3437: the AO G-buffer draws a two-sided mesh from both sides, for the textured hulls. Not the ground: drawn so, it smeared
   *  black down the rock walls (Tel Marum). Both post chains read this; the node twin copies it. */
  readonly rlAoOneSided = true;
  readonly uniforms: Record<string, THREE.IUniform>;
  /** True for a wet ground (GH-871 P4): `THEME_WET` is defined, the wet
   *  uniforms exist and the program is `rl-ground-wet`. */
  readonly wet: boolean;
  /** Which wet terms the program compiles (`WetProgram`); `FULL_WET_PROGRAM` is P4's. A wet
   *  ground only. Read at every compile, so `debugSetWetProgram` can swap it for the cost run. */
  private wetProgram: WetProgram = FULL_WET_PROGRAM;

  /**
   * `new GroundMaterial()` is today's ground, byte for byte. `{ wet: true }` is
   * built only under `RendererOptions.weather === 'rain'` (R-1) and adds the
   * `THEME_WET` define, the wet uniforms, the four wet GLSL blocks and its own
   * cache key.
   */
  /** SPIKE (`&antitile`): true when the five slot taps are hex-tiled (`ANTI_TILE_HEADER_GLSL`). Read at every compile, so the
   *  cost run's door (`setAntiTile`) can swap it on a live page. False is today's program, byte for byte. */
  private antiTileOn = false;
  /** SPIKE: whether an anti-tiled program skips zero-weight slots (`antiTileBlendGlsl`'s `skip`; true is the spike's form). */
  private antiTileSkip = true;

  /** SPIKE (`&terrain2`): the CC0 ground with height (`terrain2.ts`); it carries the soil slot's uniforms and implies the hex
   *  tiling. Fixed at construction (its uniforms exist only then). False is today's program, byte for byte. */
  readonly terrain2: boolean;
  /** GH-3187 (`land.ground`): the soil's tone on the smooth mask (`terrain2BlendGlsl`'s `soilSoft`). A terrain2 ground only;
   *  false is the terrain2 program byte for byte. */
  readonly soilSoft: boolean;
  /** GH-3187 (`land.ground`): the land field (`land-field.ts`). A soft terrain2 ground only; false is the soft
   *  program byte for byte. */
  readonly land: boolean;
  /** GH-3392: the land ground whose field also carries limestone (`land.ground: "pasture"`). */
  readonly limestone: boolean;

  constructor(options: { wet?: boolean; wetProgram?: WetProgram; antiTile?: boolean; terrain2?: boolean; soilSoft?: boolean; land?: boolean; limestone?: boolean } = {}) {
    // DoubleSide: a heightfield patch turns its back on this camera past
    // ~3.2 levels per tile of slope; measured 0 back faces on every shipped
    // map, but qarn_hadid clears the threshold by a dot product of 0.00001.
    // Culling it would read as a hole, not a lighting bug.
    //
    // The back face's normal IS flipped now, by three.js's own
    // `normal_fragment_begin` (`gl_FrontFacing`), where the retired shader
    // deliberately did not flip it. That reverses on one count: a heightfield
    // normal always points up by construction, so the un-flipped normal is the
    // truthful one. It costs nothing to leave alone -- the triangles in
    // question are edge-on to this camera by definition, which is why they are
    // back-facing at all.
    super({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide });
    this.wet = options.wet === true;
    if (this.wet && options.wetProgram !== undefined) this.wetProgram = options.wetProgram;
    this.antiTileOn = options.antiTile === true;
    this.terrain2 = options.terrain2 === true;
    this.soilSoft = this.terrain2 && options.soilSoft === true;
    this.land = this.soilSoft && options.land === true;
    this.limestone = this.land && options.limestone === true;
    this.uniforms = this.wet ? { ...groundUniforms(), ...wetUniforms(), ...(this.wetProgram.glitter ? glitterUniforms() : {}) } : groundUniforms();
    if (this.terrain2) Object.assign(this.uniforms, terrain2Uniforms());
    if (this.land) Object.assign(this.uniforms, landUniforms());
    if (this.limestone) Object.assign(this.uniforms, limeUniforms());
    if (this.wet) this.defines = { ...(this.defines ?? {}), [THEME_WET_DEFINE]: '' };
    this.onBeforeCompile = (shader) => {
      for (const [name, uniform] of Object.entries(this.uniforms)) shader.uniforms[name] = uniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${GROUND_ATTRIBUTES_GLSL}`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vWallAlbedo = wallAlbedo; vGroundUv = groundUv;
vRlWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;
vRlWorldY = (modelMatrix * vec4(transformed, 1.0)).y;
vRlWorldN = normalize(mat3(modelMatrix) * objectNormal);`
        );
      // Relief read (`relief-read.ts`): the lighting normal is replaced after
      // three's own normal stage, and the contours and tint multiply the
      // albedo after every blend, on ground tops only.
      //
      // The wet blocks (`wetBlock`) are appended to the END of each of these
      // injections and to one more anchor, and only when `wet`: a dry ground
      // makes exactly the replacements it always did.
      const wet = this.wet;
      const prog = this.wetProgram;
      const anti = this.antiTileOn;
      const t2 = this.terrain2;
      const soft = this.soilSoft;
      const land = this.land;
      const lime = this.limestone;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\n${GROUND_VARYINGS_GLSL}${anti || t2 ? ANTI_TILE_HEADER_GLSL : ''}${t2 ? TERRAIN2_HEADER_GLSL : ''}${land ? LAND_HEADER_GLSL : ''}${lime ? LIME_HEADER_GLSL : ''}\n${RELIEF_FRAGMENT_GLSL}${wet ? wetBlock(wetHeaderGlsl(prog)) : ''}`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>\n${RELIEF_NORMAL_GLSL}${wet && prog.ripples ? wetBlock(WET_NORMAL_GLSL) : ''}`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>\n${t2 ? terrain2BlendGlsl(GROUND_BLEND_GLSL, soft, land, lime) : anti ? antiTileBlendGlsl(GROUND_BLEND_GLSL, this.antiTileSkip) : GROUND_BLEND_GLSL}\n${RELIEF_ALBEDO_GLSL}${wet ? wetBlock(wetColorGlsl(prog)) : ''}`
        );
      if (wet) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>${wetBlock(prog.roughness === 'full' ? WET_ROUGHNESS_GLSL : WET_ROUGHNESS_WATER_GLSL)}`
        );
        if (prog.glitter) {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <lights_fragment_begin>',
            `#include <lights_fragment_begin>${wetBlock(WET_GLITTER_LIGHT_GLSL)}`
          );
        }
      }
    };
  }

  /** Non-null only while the `ground-albedo` debug layer is hidden: the
   *  per-slot strengths `setAlbedoVisible(true)` puts back, in `GROUND_SLOTS`
   *  order, and the road's grain gain after them. */
  private albedoStash: number[] | null = null;
  /** Non-null only while the `macro` debug layer is hidden: the amplitude
   *  `setMacroVisible(true)` puts back. */
  private macroStash: number | null = null;

  /**
   * Backs `setDebugLayerVisible('ground-albedo', ...)`: hidden, every slot's
   * strength goes to 0 -- the material's own fail-soft path, exactly what a
   * 404 leaves behind -- and so does the road's grain gain, which is the
   * KNOLL image's texture term on the road and is what a knoll 404 leaves at
   * 0 (F-12). NOTHING ELSE. The road's palette tones stay: they are the
   * vertex-tone half of the picture, not a texture. The macro field stays
   * on, because a texture that never arrives leaves it on: this layer's check
   * measures "the texture never arrived", and a hide that also removed the
   * macro would credit the macro's contribution to the tiles and keep that
   * check passing on a real 404. A backdrop that needs the ground truly flat
   * (the `scatter` tone check) hides `macro` as well -- see `setMacroVisible`.
   *
   * Idempotent in both directions: hiding twice must not stash a set of
   * zeroes as the value to restore, which would leave the ground permanently
   * flat and make every later toggle read a delta of nothing. Returns how
   * many SLOTS it drove -- the gate prints it as a diagnostic. The grain gain
   * is not counted separately: it is the knoll slot's own image, drawn on
   * the road.
   */
  setAlbedoVisible(visible: boolean): number {
    if (!visible) {
      if (this.albedoStash === null) {
        this.albedoStash = [
          ...GROUND_SLOTS.map((slot) => this.uniforms[slotUniforms(slot).strength].value as number),
          this.uniforms.uRoadGrainGain.value as number,
          // SPIKE (`&terrain2`): the soil slot's strength, last, only on a terrain2 ground.
          ...(this.terrain2 ? [this.uniforms.uSoilStrength.value as number] : []),
        ];
      }
      for (const slot of GROUND_SLOTS) this.uniforms[slotUniforms(slot).strength].value = 0;
      this.uniforms.uRoadGrainGain.value = 0;
      if (this.terrain2) this.uniforms.uSoilStrength.value = 0;
      return GROUND_SLOTS.length;
    }
    const stash = this.albedoStash;
    if (stash === null) return 0;
    GROUND_SLOTS.forEach((slot, i) => {
      this.uniforms[slotUniforms(slot).strength].value = stash[i];
    });
    this.uniforms.uRoadGrainGain.value = stash[GROUND_SLOTS.length];
    if (this.terrain2) this.uniforms.uSoilStrength.value = stash[GROUND_SLOTS.length + 1];
    this.albedoStash = null;
    return GROUND_SLOTS.length;
  }

  /**
   * Backs `setDebugLayerVisible('macro', ...)`: `uMacroAmp` to 0 and back,
   * idempotently, the same stash shape as `setAlbedoVisible`. Hidden, the
   * macro factor is exactly `vec3(1.0)` (`macroFactor` at amplitude 0).
   *
   * Its own layer rather than part of `ground-albedo`, because the two
   * answer different questions: `ground-albedo` alone is "the texture never
   * arrived" (the macro survives a 404), and `ground-albedo` + `macro`
   * together are the FLAT vertex palette tone the `scatter` tone check
   * flattens to -- scatter marks carry no macro, so over macro-shaded ground a
   * mark whose colour has collapsed into its tile's tone still differs by the
   * macro factor and the check stops seeing the defect it exists for.
   */
  /** Non-null only while `slope-light` is hidden: the gain to put back. */
  private slopeStash: number | null = null;
  /** Non-null only while `height-contours` is hidden: [contour, tint] to put back. */
  private contourStash: [number, number] | null = null;

  /**
   * Backs `setDebugLayerVisible('slope-light', ...)`: the slope light's gain
   * to 1 (the identity: the lighting normal is the geometric one) and back.
   * The `macro` contract: a second hide is a no-op and reports 0, so the
   * stash is never overwritten with the identity it just wrote. Nothing
   * per-frame writes the uniform, so the write holds across a repaint.
   */
  setSlopeLightVisible(visible: boolean): number {
    if (!visible) {
      if (this.slopeStash !== null) return 0;
      this.slopeStash = this.uniforms.uReliefSlopeGain.value as number;
      this.uniforms.uReliefSlopeGain.value = 1;
      return 1;
    }
    const stash = this.slopeStash;
    if (stash === null) return 0;
    this.uniforms.uReliefSlopeGain.value = stash;
    this.slopeStash = null;
    return 1;
  }

  /** Backs `setDebugLayerVisible('height-contours', ...)`: the contour AND tint amplitudes to 0 and back, one layer for option B. */
  setHeightContoursVisible(visible: boolean): number {
    if (!visible) {
      if (this.contourStash !== null) return 0;
      this.contourStash = [this.uniforms.uReliefContour.value as number, this.uniforms.uReliefTint.value as number];
      this.uniforms.uReliefContour.value = 0;
      this.uniforms.uReliefTint.value = 0;
      return 1;
    }
    const stash = this.contourStash;
    if (stash === null) return 0;
    this.uniforms.uReliefContour.value = stash[0];
    this.uniforms.uReliefTint.value = stash[1];
    this.contourStash = null;
    return 1;
  }

  /** The tint's reference: the map's median open-ground level, in levels. */
  setReliefMedianLevel(level: number): void {
    this.uniforms.uReliefMedianY.value = level * WORLD_PER_LEVEL;
  }

  setMacroVisible(visible: boolean): number {
    if (!visible) {
      // A second hide is a no-op and reports it (`was === want ? 0 : 1`,
      // the `vignette`/`fog` contract): the stash is already the amplitude
      // to restore, and overwriting it with the 0 just written would leave
      // the macro off for the rest of the run.
      if (this.macroStash !== null) return 0;
      this.macroStash = this.uniforms.uMacroAmp.value as number;
      this.uniforms.uMacroAmp.value = 0;
      return 1;
    }
    const stash = this.macroStash;
    if (stash === null) return 0;
    this.uniforms.uMacroAmp.value = stash;
    this.macroStash = null;
    return 1;
  }

  /**
   * Backs `setDebugLayerVisible('roads', ...)`: `uRoadOn` to 0 and back.
   * Returns 1 when it changed the value and 0 when it was already there
   * (`was === want ? 0 : 1`), so a second hide reports that nothing moved.
   *
   * WHAT HIDING IT REMOVES, which is the whole road and nothing else: every
   * road band in `GROUND_BLEND_GLSL` is multiplied by `uRoadOn` through
   * `rlRoadSurf` or `rlShoulder` -- the packed surface's palette tone
   * (`uRoadTone`), the bleached shoulder (`uShoulderTone`), both wheel ruts
   * (`uRutTone`, gated by `rlRoadSurf`) and the knoll-image grain term
   * (`rlRoadSurf * (mix(1, rlGrain, uRoadGrainGain) - 1)`) -- and the five
   * surface weights stop being taken down under the road, so whatever the
   * road was painted over -- the tile's own vertex tone and its control-map
   * surface weights -- shows through. The macro field and the slot strengths are
   * untouched. That is why this check measures the road ITSELF rather than
   * its texture: the ruts' breakup reads the knoll image's luminance even at
   * `uRoadGrainGain = 0` (Task 6 review, advisory C), so `ground-albedo`
   * hidden still leaves broken ruts on screen -- but `uRoadOn = 0` leaves no
   * rut at all, since the rut is multiplied by `rlRoadSurf`.
   *
   * No stash: the shipped value is always 1, and nothing else writes it.
   */
  setRoadsVisible(visible: boolean): number {
    const u = this.uniforms.uRoadOn;
    const want = visible ? 1 : 0;
    const was = u.value as number;
    u.value = want;
    return was === want ? 0 : 1;
  }

  /** Non-null only while the `wet` debug layer is hidden: the amplitude to put back. */
  private wetStash: number | null = null;
  /** Non-null only while the `marsh` debug layer is hidden: the amplitude to put back. */
  private marshStash: number | null = null;

  /**
   * Backs `setDebugLayerVisible('wet', ...)`: `uWetAmp` (the puddle AND marsh
   * water amplitude) to 0 and back. The wet TONES stay by design: the ground's
   * palette is already the wet theme's, and the per-surface roughness stays
   * too; what leaves is the water, the rim and the ripples (all gated by the
   * water mask). The `macro` contract: a second hide is a no-op reporting 0, so
   * the stash is never overwritten with the 0 just written. A dry ground has
   * no such uniform and reports 0.
   */
  setWetVisible(visible: boolean): number {
    if (!this.wet) return 0;
    if (!visible) {
      if (this.wetStash !== null) return 0;
      this.wetStash = this.uniforms.uWetAmp.value as number;
      this.uniforms.uWetAmp.value = 0;
      return 1;
    }
    const stash = this.wetStash;
    if (stash === null) return 0;
    this.uniforms.uWetAmp.value = stash;
    this.wetStash = null;
    return 1;
  }

  /** Backs `setDebugLayerVisible('marsh', ...)`: `uMarshAmp`, the C.R weight, to 0 and back. */
  setMarshVisible(visible: boolean): number {
    if (!this.wet) return 0;
    if (!visible) {
      if (this.marshStash !== null) return 0;
      this.marshStash = this.uniforms.uMarshAmp.value as number;
      this.uniforms.uMarshAmp.value = 0;
      return 1;
    }
    const stash = this.marshStash;
    if (stash === null) return 0;
    this.uniforms.uMarshAmp.value = stash;
    this.marshStash = null;
    return 1;
  }

  override customProgramCacheKey(): string {
    // SPIKE (`&antitile`): its own suffix, so a hex-tiled program never shares a cache entry with today's; off, the key is unchanged.
    const anti = this.terrain2 ? T2_KEY_SUFFIX + (this.soilSoft ? T2_SOIL_SOFT_KEY : '') + (this.land ? LAND_KEY : '') + (this.limestone ? LAND_LIME_KEY : '') : this.antiTileOn ? ANTI_TILE_KEY_SUFFIX + (this.antiTileSkip ? '' : '-full') : '';
    if (!this.wet) return `rl-ground${anti}`;
    return (sameWetProgram(this.wetProgram, FULL_WET_PROGRAM) ? 'rl-ground-wet' : `rl-ground-wet-${wetProgramId(this.wetProgram)}`) + anti;
  }

  /** SPIKE (`&antitile`): whether the slot taps are hex-tiled. */
  get antiTile(): boolean {
    return this.antiTileOn;
  }

  /** SPIKE: the cost run's door (`ThreeRenderer.debugSetAntiTile`): recompiles the ground with or without the hex-tiled taps. */
  setAntiTile(on: boolean, skip = true): void {
    if (this.antiTileOn === on && this.antiTileSkip === skip) return;
    this.antiTileOn = on;
    this.antiTileSkip = skip;
    this.needsUpdate = true;
  }

  /** The wet program now compiled (a wet ground only). */
  get wetProgramNow(): WetProgram {
    return this.wetProgram;
  }

  /** The cost run's door: recompiles the ground with another wet program (its own cache key). */
  setWetProgram(p: WetProgram): void {
    if (!this.wet) throw new Error('GroundMaterial.setWetProgram: a dry ground has no wet program');
    this.wetProgram = p;
    if (p.glitter && this.uniforms.uGlitterGain === undefined) Object.assign(this.uniforms, glitterUniforms());
    this.needsUpdate = true;
  }
}
