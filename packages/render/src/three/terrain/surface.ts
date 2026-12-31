/**
 * The interpolated ground surface: one height field, sampled by everything
 * that has to touch the ground.
 *
 * ## What changed, and what did not
 *
 * `ground.ts` used to draw a tile top as a flat quad at its own integer
 * height -- "terraces, not ramps" -- and everything that stands on the
 * ground (`ground-height.ts`, `decor-place.ts`, `scatter.ts`'s marks) read
 * the same integer. That was right when three.js owed Pixi parity and when
 * the 42-colour palette guarantee had to hold for every pixel of the frame.
 * Neither is true now (see this module's `SURFACE_SHADING_EXEMPTION`), and
 * the project lead's own reading of the result was "the hills look more like
 * stairs".
 *
 * **The sim is untouched, and that is the property that makes this safe.**
 * `flowfield.ts` prices a climb from `elevation[tile] - elevation[n]`;
 * `sim.ts` computes line of sight from `elevation[...] + EYE_HEIGHT`;
 * `raySmoke` reads it the same way. None of them know how the ground is
 * DRAWN. This is the spatial twin of interpolating a unit's position to 60
 * fps while the sim ticks at 20: the renderer shows a continuous quantity,
 * the sim decides on a discrete one, and they are required to agree only at
 * the sample points -- which they do, exactly (see `INTERPOLATION` below).
 *
 * ## The interpolation: Catmull-Rom over TILE CENTRES, not corners
 *
 * Two choices had to be made and both are load-bearing.
 *
 * **Where the samples live.** The obvious move -- average the four tiles
 * around each tile CORNER, then bilinear across the tile -- is wrong here,
 * and not subtly. Averaging is a low-pass: a lone tile at level 3 in a sea
 * of level 0 comes out with four corners at 0.75 and a centre at 0.75, so
 * the drawn ground sits at a QUARTER of the height the sim charges a climb
 * for. Treating the grid as samples at tile CENTRES and interpolating
 * between them instead makes the surface pass exactly through every
 * authored level: `surfaceLevel(s, x + 0.5, y + 0.5)` is `elevation[y * w +
 * x]` to the bit, for every tile on every map. A unit standing at a tile
 * centre stands at exactly the height it stood at before this module
 * existed, and `pnpm test:determinism` cannot notice a renderer change
 * anyway -- but the visual claim "the drawn ground agrees with the sim
 * where the sim actually looks" is worth having, and `surface.test.ts`
 * pins it.
 *
 * **Which interpolant.** Bilinear between centres is C0: continuous in
 * height, discontinuous in SLOPE across every line joining two centres. The
 * toon look here is driven off the surface normal (`mesh.ts`'s
 * `groundSurfaceMaterial`), and a normal field with a crease every tile
 * draws a diamond lattice of shading seams -- pyramids, which is a
 * different wrong answer to the same question stairs were. Catmull-Rom is
 * C1 and interpolating: smooth normals everywhere AND exact at the samples.
 * The cost is overshoot at a sharp step (~6.25% of the step), which is why
 * the terrace rule below exists at all -- every step sharp enough to
 * overshoot visibly on a shipped map is a cliff, and cliffs are excluded.
 *
 * ## The terrace rule: `blocked` is a wall, everything else is a hill
 *
 * A tile is drawn as a FLAT TERRACE at its own integer height, exactly as
 * before this module, if and only if `blocked[tile] !== 0`. That is one
 * rule covering the two cases that need it, and it is the sim's own mask
 * rather than a second opinion about the map:
 *
 *  - `^` rock ridge. Impassable and sight-blocking -- a cliff face, not a
 *    hill. Tel Marum's corridor walls and Qarn Hadid's massif are the
 *    shapes the `relief` golden scenario frames, and rounding them off
 *    would turn a wall into a slope the player can see is not a slope.
 *  - Building footprints. `mesh-building.ts` leaves a building's rotation
 *    at identity and `buildings.ts` puts its box base at
 *    `levelAt(x, y) * WORLD_PER_LEVEL`; tilting the pad underneath would
 *    float one corner of every structure on every slope. A building stands
 *    on a level pad because it was built on one.
 *
 * `b` boulder fields and `d` ditches are deliberately NOT terraces: both are
 * vehicle-only masks on ground infantry walks over, and `map.ts`'s own
 * legend gives them `blocked: 0`. Ground a man can cross is ground that
 * ramps.
 *
 * The terrace tiles are also cut OUT of the smoothing source (see
 * `buildTerrainSurface`), which is what keeps the open ground beside a
 * cliff level right up to the cliff foot instead of ramping a third of the
 * way up it.
 *
 * ## A map with no elevation grid is not touched at all
 *
 * Four of the six shipped maps have no `elevation` key. For those, `levels`
 * is null, `flat` is true, and every query here returns 0 -- and `ground.ts`
 * takes its own fast path and emits the pre-existing two-triangle flat quad
 * per tile, unchanged. That is not an optimisation: it is what makes
 * "nothing moved on a flat map" a property of the code rather than a claim
 * about floating point, and it is why the `quiet`, `open-ground` and
 * `vehicle` golden scenarios are expected to read 0 px / 0.0000 across this
 * change while `relief` moves wholesale.
 */
import { boxBlur, makeFbm2 } from './noise';
import { ridgeRoundField, roundFrom, type RoundField } from './cliff-round';
import { WORLD_PER_LEVEL } from './shared';
import type { RidgeHumps, TerrainInput } from './types';

/** Never mutated, never indexed -- `buildTerrainSurface` reads `blocked` and
 *  `elevation` only, so `terrainSurfaceFrom` fills `TerrainInput`'s other
 *  required field from one shared empty array rather than allocating per
 *  call. Same shape `ground-height.ts` has always used for the same reason. */
const EMPTY_BYTES = new Uint8Array(0);

/**
 * How many segments each smooth tile is cut into, per axis.
 *
 * The SHADING is already exact without any subdivision at all -- normals
 * are analytic (`surfaceNormal`), not face-averaged, so a single quad per
 * tile would still carry a correct normal at each of its corners. What
 * subdivision buys is the SILHOUETTE and the interior of the quad: a hill
 * drawn as one stretched quad per tile is a faceted polyhedron whose edges
 * are visible against the sky and whose interior is a flat plane the
 * interpolated normal lies about.
 *
 * 4 puts 4 segments across a tile, so the 5-to-8-tile landforms Qarn Hadid
 * is authored around (the Hollow's rim, the massif's shoulder) get 20-32
 * segments across their span. Costs 32 triangles per smooth tile against 2
 * before -- see this module's own report for the measured whole-map figure,
 * which is one draw call either way.
 */
export const SURFACE_SUBDIVISIONS = 4;

/**
 * GH-2007: the radius, in tiles, of the box filter that makes the LIGHT field (`TerrainSurface.lightField`) from the
 * smoothing field. 2 is a 5 x 5 window.
 *
 * Why the ground's lighting normals do not come from `field` itself. Catmull-Rom through tile centres draws a diagonal contour
 * (a staircase of one-level steps) as a row of bumps, one per step, and the analytic normal at the bumps' flanks alternates toward and away
 * from a low sun: at dawn a row of equal round dark spots about every 3 m (RL Old Mac, GH-2007: every vertex normal set to up made them
 * vanish). The HEIGHT is right (it passes through every authored level, which is why the sim and the surface agree); the NORMAL is
 * what over-reads the staircase. So the vertex normals are taken from the surface of a pre-smoothed copy of the field, and nothing else is:
 * heights, terraces, `ground-height.ts`, decals, wet masks and the sim keep the unsmoothed `field`.
 *
 * Why 2 (read on wadi_tarfan, milh_flats and qarn_hadid at the dawn sun, `tools/src/ground_normal_ripple.ts`): across a whole map the
 * ripple (high-pass N.L) is 2.4 to 2.9 times the real band energy (low-pass) on the unsmoothed normal (1.9 to 2.5 at dusk); a 3 x 3 window leaves
 * it at 1.0 to 1.2 times (band kept 94-100%), a 5 x 5 window at 0.58 to 0.80 times with 79-92% of the band kept, a 7 x 7 window at 0.38 to 0.62
 * with 65-83%. 5 x 5 is the smallest window that puts the ripple under the band on all three maps (`ground_normal_ripple.test.ts` holds
 * both ends: a 3 x 3 window fails the ratio, a 7 x 7 window fails the band).
 * Every tile the normal reads is within `2 + LIGHT_FIELD_RADIUS` tiles (Catmull-Rom's 4-sample support, then the window), which
 * is `SPLICE_RADIUS_TILES` (incremental.ts).
 */
export const LIGHT_FIELD_RADIUS = 2;

/**
 * How far, in elevation levels, the interpolated surface may run past the
 * authored range -- above the highest sample it interpolates and below the
 * lowest.
 *
 * Catmull-Rom is C1 and interpolating, and the price of both is overshoot at
 * a sharp step: it approaches its samples with a slope set by their
 * neighbours, so it swings past on the way in. There is no way to have
 * smooth normals AND exact samples AND no overshoot; a monotone spline
 * (PCHIP) would buy the third by flattening the derivative at every sample,
 * which reintroduces a shading terrace at every tile centre -- the defect
 * this whole module exists to remove.
 *
 * MEASURED, not derived: about 7.0-7.5% of the step's own height. A
 * synthetic 3-level step reaches 0.2109 levels over
 * (`ground.test.ts`); on real data `qarn_hadid` runs 0.1454 levels below
 * zero and `tel_marum` 0.2242, and the steepest step between two adjacent
 * OPEN tiles on either map is 3 levels. 0.30 is that worst case rounded up
 * to what a 4-level open step would produce, which is more relief than
 * either map authors on walkable ground.
 *
 * This is why `terrain-parity.test.ts` can no longer assert `minY >= 0` on a
 * relief map. It is a few thousandths of a world unit -- 0.077 at
 * `WORLD_PER_LEVEL` -- and it costs nothing visually: a rim wall is drawn
 * from the surface DOWN, so ground that dips below zero simply draws no rim
 * wall there rather than drawing an inverted one.
 */
export const SURFACE_OVERSHOOT_LEVELS = 0.3;

/**
 * The one thing on the drawn ground that is NOT a `data/palette.json`
 * entry, named here so it appears on the passing path of every gate that
 * asks.
 *
 * This is the fourth named exemption from the palette, and it is written to
 * the same shape as the three that came before it -- textured buildings
 * (`TEXTURED_BUILDING_TYPES`), the ditch (`TEXTURED_DECOR_FAMILIES`) and the
 * campaign board (`three/campaign/`). A named list, visible on the passing
 * path, never a silently weakened check.
 *
 * **What is exempt: the fragment, and only on the interpolated surface.**
 * ONE exemption covering TWO multiplies, both in `groundSurfaceMaterial` and
 * both on the same geometry:
 *
 *  - A smooth shade term derived from the surface normal, so a hillside's lit
 *    and shaded flanks land between palette entries. That is the entire point
 *    -- an unlit vertex-coloured heightfield under an orthographic camera is
 *    indistinguishable from flat ground, so removing the terrace edges
 *    without adding a normal-driven term would have made the map read
 *    FLATTER, not rounder.
 *  - The ground ALBEDO -- SIX images now, one per surface, each applied as a
 *    ratio to its own measured mean (`mesh.ts`'s `GROUND_ALBEDOS`):
 *
 *      * open ground: `desert_sand_tile.jpg` on an `arid` map,
 *        `green_basin_tile.jpg` on a `green` one, `highland_v2_tile.jpg` on
 *        a `highland` one (GH-322). Chosen by `map.terrain`,
 *        the same read that picks the tone bundle -- before 2026-09-03 it was
 *        the sand unconditionally, so the Naharin river basin drew as desert.
 *      * a `^` rock ridge, top and cliff face: `rock_ground_tile.jpg`.
 *      * an `r` dirt road: `knoll_scree_tile.jpg` again, as the road's own
 *        grain at a 2-tile world repeat (ground plan 1, R-7). The road is a
 *        distance field in the shader now; `road_track_tile.jpg`, the single
 *        wheel track it used to be, is still listed in `GROUND_ALBEDOS` and
 *        bound to nothing, pending its deletion.
 *      * a `1`/`2`/`3` cover tile: `rough_scrub_tile.jpg`, at a per-tier
 *        strength so a thicket reads denser than light cover.
 *      * an `o` olive grove's floor: `orchard_floor_tile.jpg`.
 *      * an `n` rocky knoll: `knoll_scree_tile.jpg`, added 2026-09-08 from a
 *        tile the project lead supplied. Knolls were the last untextured
 *        ground in the game -- 1,084 tiles across 19 maps -- and they were
 *        left out of the 2026-09-03 pass deliberately, because neither the
 *        brief nor the art named them. The art names them now.
 *
 *    The ratio form is what keeps the exemption to the VARIATION only: the
 *    AVERAGE of a stretch of any of them is still exactly the
 *    `data/palette.json` tone `tones.ts` composited for that tile, so a road,
 *    a cover tile and open ground relate to each other exactly as they always
 *    did. It also degrades to nothing -- where a mask is 0, or before an
 *    image has loaded, the ratio is exactly 1 and the fragment is the palette
 *    byte it always was.
 *
 *    The six masks are MUTUALLY EXCLUSIVE by construction (`ground.ts`'s
 *    `albedoFor` is one chain of exclusions, and `ground.test.ts` asserts no
 *    vertex carries two), so no fragment is ever multiplied by two images.
 *
 * They are one named thing and not six because they are the same decision
 * about the same pixels: this ground is material and light rather than a flat
 * fill, and neither half is legible without the other -- a texture with no
 * normal shading reads as a rug on a flat floor, and shading with no texture
 * reads as a smooth plastic dune.
 *
 * **What is NOT exempt, and is still asserted directly:**
 *
 *  1. Every vertex colour `buildGround` emits is still a palette entry.
 *     `ground.test.ts` and `terrain-parity.test.ts` both still walk them,
 *     unchanged. (A parallel `litColors` array was asserted here too until
 *     2026-09-15; nothing had read it since the ramp-shift muzzle flash
 *     became a `PointLight`, and it is deleted.) The tone
 *     pipeline (`tones.ts`) was not touched by this work at all -- and that
 *     includes cover, which `groundTone` still does not branch on. Making a
 *     cover tier read as a tier is done with texture CONTRAST, not with a
 *     tint, and `ground.ts`'s `SCRUB_TIER_STRENGTH` has the measurement that
 *     ruled the tint out.
 *  2. Terrace tops and terrace/rim walls carry the UP normal deliberately
 *     (`ground.ts`), so the shade term evaluates to exactly 1.0 there and
 *     their fragments are the same palette bytes they have always been. A
 *     ridge face is exempt from nothing.
 *  3. A WALL takes bedrock or nothing. The four surfaces added on 2026-09-03
 *     all lie ON ground, and a wall is the cut through it -- so a building's
 *     wall keeps its authored `FACE_ALPHA_EAST`/`SOUTH` composite with no
 *     albedo at all.
 *  4. A BUILDING FOOTPRINT takes no albedo either: a structure pad is not
 *     ground, and `groundTone`'s own `underBuilding` wash owns it.
 *  5. A knoll's four stone BLOBS are untouched. `scatter.ts` draws them at
 *     `tones.rock` over the tile's own base, with a `tones.rockLit`
 *     highlight, and both are quantised onto the palette exactly as before
 *     -- the scree is the bed they sit on, not a replacement for them. It is
 *     also why the tile repeats over 3 world units rather than 4: at 4 the
 *     chips reach the blobs' own size and the two compete.
 *  6. The SHADE, specifically, is exactly 1.0 on flat ground -- every tile of
 *     a map with no relief, and every level patch of a map with one --
 *     because they carry the same up normal. The shading half of this
 *     exemption is scoped to ground that is actually sloped, and that is what
 *     makes it impossible for smoothing to re-tone a map that has nothing to
 *     smooth.
 *
 *     Flat ground does take its ALBEDO, and that is a deliberate reversal. It
 *     was held out at first, which kept three golden baselines at a literal
 *     zero; the project lead overruled it, because the default sandbox map is
 *     a flat one and holding it out would have greeted a player with
 *     untextured palette ground while the two relief maps were sand. Flat
 *     sand is still sand. The albedo half of the exemption is therefore
 *     scoped by SURFACE, on any map, sloped or not.
 *  7. Scatter marks, groves, building boxes and the residual layer are drawn
 *     through the unlit `terrainMaterial` and are untouched -- including the
 *     olive trees standing on the orchard floor and the tuft marks on a
 *     cover tile, both of which are still palette-only geometry.
 *
 * ## HALF OF THIS EXEMPTION WAS RETIRED ON 2026-09-14 AND THE OTHER HALF
 * NARROWED (the lit renderer, spec `2026-09-14-lit-renderer-design.md`)
 *
 * **The SHADE is no longer an exemption from anything.** Points 2 and 6
 * above, and every sentence about a "smooth normal-driven shade on
 * INTERPOLATED open ground", were written when this ground was the only lit
 * thing in a flat-shaded frame. Since Phase 0 the ground is a
 * `MeshStandardMaterial` under the same sun, the same hemisphere bounce and
 * the same shadow map as every unit, building and boulder in the scene -- so
 * a sloped fragment is not an exception to a rule, it is the rule. There is
 * no per-pixel palette guarantee left on this backend for it to be exempt
 * FROM (`ART_PIPELINE.md` section 2, and the colour-pipeline bullet in
 * `CLAUDE.md`). The shade assertions went with the toon shader they pinned.
 *
 * **What survives is the ALBEDO, and only because it is a ratio field.** The
 * six images are still multiplied in as a ratio to their own measured mean,
 * so a stretch of any surface still AVERAGES to its `palette.json` tone.
 * That is the property this record keeps, and it is also why these textures
 * alone stay tagged `NoColorSpace` while every base-colour map in the game
 * is `SRGBColorSpace` -- a ratio is not a colour, and decoding it would bend
 * the mean the ratio is taken against. Points 1, 4 and 5 above still hold
 * exactly as written; 2, 3, 6 and 7 describe a shading model that no longer
 * exists.
 */
export const SURFACE_SHADING_EXEMPTION = {
  what: "the drawn ground's six sampled albedos, applied as a ratio to each image's own mean, at the fragment stage only -- open ground (desert_sand_tile on arid, green_basin_tile on green, highland_v2_tile on highland, wetland_open_tile on wetland), a ^ ridge (rock_ground_tile; basalt_rock_tile on wetland), an r road (knoll_scree_tile, basalt_scree_tile on wetland, as its grain at a 2-tile repeat since R-7; road_track_tile is still listed and bound to nothing), a 1/2/3 cover tile (rough_scrub_tile; wet_scrub_tile on wetland), an o grove floor (orchard_floor_tile; oak_litter_tile on wetland) and an n rocky knoll (knoll_scree_tile; basalt_scree_tile on wetland)",
  why: 'material and relief are legible; since 2026-09-14 the ground is lit and shadowed by the scene sun like every other object, so the shade term is no longer an exemption from anything',
  notExempt: [
    'every vertex colour emitted by buildGround (still asserted palette-only), cover tiers included -- groundTone still does not branch on cover',
    'building footprints (no albedo, so groundTone underBuilding wash still owns that ground)',
    "a knoll's four stone blobs and their highlights (scatter marks, still quantised onto the palette -- the scree tile is the bed they sit on)",
  ],
} as const;

/**
 * A map's drawn ground, precomputed once per terrain rebuild.
 *
 * Built by `buildTerrainSurface` from a `TerrainInput` (the terrain
 * builders' own view) and, in `ThreeRenderer`, from the same `elevation`
 * grid and the same `sim.blocked` -- `surface.test.ts` pins that the two
 * routes produce the same field, because a renderer whose units stand on a
 * different surface than the one it draws is the exact failure this type
 * exists to make impossible.
 */
export interface TerrainSurface {
  readonly width: number;
  readonly height: number;
  /** The sim's own integer grid, verbatim, or null for a map with no
   *  elevation at all. Carried here so the one or two callers that genuinely
   *  need the raw grid (`composeTerrain`, `buildBuildings`) can reach it
   *  without a second field travelling beside this one. */
  readonly levels: Uint8Array | null;
  /** 1 where the tile is drawn as a flat terrace -- `blocked[tile] !== 0`.
   *  Empty (length 0) when `flat`. */
  readonly terrace: Uint8Array;
  /** The smoothing source: one float LEVEL per tile, terrace tiles replaced
   *  by their open neighbours' own levels (see `buildTerrainSurface`).
   *  Empty (length 0) when `flat`. */
  readonly field: Float32Array;
  /** GH-2007: `field` through a (2 * `LIGHT_FIELD_RADIUS` + 1) square box filter, edges replicated. What the ground's LIGHTING normals
   *  (`smoothLightNormal`) are taken from; the heights never read it. Empty (length 0) when `flat`. */
  readonly lightField: Float32Array;
  /** True when there is no elevation grid at all. Every query returns 0 and
   *  `ground.ts` draws the pre-existing flat quad per tile. */
  readonly flat: boolean;
  /** GH-3187: the map's one-tile ridges drawn as humps (`humpRise`). Absent on a map with none. */
  readonly humps?: RidgeHumps;
  /** GH-3187: the field the humps are bent by (`RidgeHumps.bend`, `cliff-round.ts`). Absent where they stand on their tiles. */
  readonly humpRound?: RoundField;
}

/**
 * GH-3187: a ridge ONE TILE WIDE is drawn as a HUMP: a rise added on top of the open ground's own field.
 *
 * A crown summit (`crown.ts`) is a lifted sample of the Catmull-Rom field, so its slope runs to the CENTRES of the tiles
 * beside it and a long ridge drawn that way has open joins where it meets cut rock (run 14, "B"). A hump kept inside its
 * own tile was the other extreme: 3 to 4 m of rise on a 1.2 m run is a wall, however its foot wanders (runs 15 and 16).
 * This is B's surface with the hump's joins. The ridge's tile leaves the smoothing source as a terrace does, so the field
 * under it is the open ground's own; and the ridge is a RISE added on top of that field, from a foot that stands
 * `humpReachAt` tiles OUTSIDE the tile's line (0.9 to 1.35 m into the open tile beside it) to the middle of the tile:
 *
 *     level = field + (top - field) * ease(t) * sag,    t = (d + reach) / (HUMP_HALF_TILES + reach)
 *
 * `d` is the signed distance to the humps' outline: inside a hump tile the distance to the nearest tile that is not one
 * (capped at half a tile, so two hump tiles in a row carry one continuous crest), outside it MINUS the distance to the
 * nearest hump tile. `ease` is level at both ends, so the flank leaves the ground without a crease and the crest is round.
 * A vehicle parked against the ridge stands on the first metre of the flank and leans a little, as on any other slope.
 *
 * The rise comes down to nothing along every line of a WALL: a standing block of cut rock, a building, a smooth summit and
 * the map's rim (`t` is also no more than twice the distance to the nearest wall tile). So what is drawn at a wall's foot,
 * and how the cut cliff closes against the ground there, is what it was with no hump beside it.
 *
 * It is a function of the point alone, like the field: two tiles that share an edge read the same height there, and a
 * tile more than `HUMP_REACH_MAX` from every hump reads the field to the bit.
 */
/** A hump reaches its summit this far from the nearest tile that is not one: the middle of a ridge one tile wide. */
export const HUMP_HALF_TILES = 0.5;
/**
 * A hump tile, and an open tile beside one (`humpFlankAt`), is drawn in this many pieces a side, twice an open tile's
 * `SURFACE_SUBDIVISIONS`: at 4 a flank has two vertices between its foot and its crest and is a chamfered slab, at 8 it
 * has six and its section is a curve. Along an edge shared with a tile drawn in 4 the extra vertices lie on the straight
 * piece that tile draws (`ground.ts`).
 */
export const HUMP_SUBDIVISIONS = 8;
/**
 * The way up a flank, `ease(t)`: level at the foot (the first `HUMP_EASE_FOOT` of the way, so the flank leaves the ground
 * without a crease), a straight slope, and round over the last `HUMP_EASE_CREST`. Its steepest is 1.33 times the mean
 * slope; a smoothstep's is 1.5 times, and on a 3 to 4.4 m ridge that was pieces of 75 degrees.
 */
export const HUMP_EASE_FOOT = 0.2;
export const HUMP_EASE_CREST = 0.3;

function humpEase(t: number): number {
  const peak = 1 / (1 - (HUMP_EASE_FOOT + HUMP_EASE_CREST) / 2);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (t < HUMP_EASE_FOOT) return (peak * t * t) / (2 * HUMP_EASE_FOOT);
  if (t < 1 - HUMP_EASE_CREST) return peak * (t - HUMP_EASE_FOOT / 2);
  return 1 - (peak * (1 - t) * (1 - t)) / (2 * HUMP_EASE_CREST);
}

/** No two stretches of a flank are one surface: the way up is `t ^ (2 ^ (HUMP_SHAPE_SWING * noise))` before the ease (`humpEase`), on a
 *  `HUMP_SHAPE_PERIOD`-tile noise, which stands the flank's middle at 0.44 to 0.63 of the summit. */
export const HUMP_SHAPE_SWING = 0.3;
export const HUMP_SHAPE_PERIOD = 0.8;
/** A crest is not level: its height falls by up to this share of the full rise, on the sum of a long swell
 *  (`HUMP_SAG_PERIOD` tiles) and short notches (`HUMP_NOTCH_PERIOD`, `HUMP_NOTCH_SHARE` of the sum). */
export const HUMP_SAG = 0.26;
export const HUMP_SAG_PERIOD = 2.3;
export const HUMP_NOTCH_PERIOD = 0.7;
export const HUMP_NOTCH_SHARE = 0.35;
const HUMP_SAG_SEED = 318701;
const HUMP_SHAPE_SEED = 318733;
const HUMP_NOTCH_SEED = 318751;
const HUMP_REACH_SEED = 318767;
const HUMP_ROCK_SEED = 318793;
/**
 * How far a hump's flank runs into the open tile beside it, in tiles: `HUMP_REACH_MIN` to `HUMP_REACH_MAX` (0.9 to 1.35 m,
 * 1.1 m on the mean; the manager's limit is 1.5 m) on a `HUMP_REACH_PERIOD`-tile noise, so the foot wanders and is never a
 * line ruled along the tile grid (run 15). Under half a tile: a one-tile corridor between two ridges keeps a floor.
 */
export const HUMP_REACH_MIN = 0.3;
export const HUMP_REACH_MAX = 0.45;
export const HUMP_REACH_PERIOD = 1.1;
/** Where the three rows of vertices between a hump's line and the middle of the open tile beside it stand, as shares of
 *  the reach there: the last ON the foot, so the foot is drawn where it is and not on the nearest eighth of a tile. */
export const HUMP_FLANK_ROW_SHARES: readonly number[] = [0.36, 0.7, 1];
/**
 * A hump is earth low down and rock toward its crest: the rock's share of a vertex's tone runs from 0 at
 * `HUMP_ROCK_LO` of the way up to 1 at `HUMP_ROCK_HI`, the way up shifted by up to `HUMP_ROCK_WANDER` on a
 * `HUMP_ROCK_PERIOD`-tile noise so the line between the two is not level and rock shows in patches lower down. The flank
 * outside the ridge's own tile stands under `HUMP_ROCK_LO` almost everywhere: it is earth.
 */
export const HUMP_ROCK_LO = 0.28;
export const HUMP_ROCK_HI = 0.6;
export const HUMP_ROCK_WANDER = 0.2;
export const HUMP_ROCK_PERIOD = 0.9;
/** `fbm2` of two octaves stays within about 0.6 of 0: scaled to fill -1..1, and clamped there. */
const HUMP_NOISE_GAIN = 1.6;

function humpNoise(period: number, seed: number): (x: number, z: number) => number {
  const noise = makeFbm2(period, 2, seed);
  return (x, z) => {
    const v = noise(x, z) * HUMP_NOISE_GAIN;
    return v < -1 ? -1 : v > 1 ? 1 : v;
  };
}
const reachNoise = humpNoise(HUMP_REACH_PERIOD, HUMP_REACH_SEED);
const shapeNoise = humpNoise(HUMP_SHAPE_PERIOD, HUMP_SHAPE_SEED);
const sagNoise = humpNoise(HUMP_SAG_PERIOD, HUMP_SAG_SEED);
const notchNoise = humpNoise(HUMP_NOTCH_PERIOD, HUMP_NOTCH_SEED);
const rockNoise = humpNoise(HUMP_ROCK_PERIOD, HUMP_ROCK_SEED);

/** How far outside its tile's line a hump's flank reaches near `(x, z)`, in tiles. A function of the point alone. */
export function humpReachAt(x: number, z: number): number {
  return HUMP_REACH_MIN + (HUMP_REACH_MAX - HUMP_REACH_MIN) * (0.5 + 0.5 * reachNoise(x, z));
}

/** True where tile `(tx, ty)` is drawn as a hump. */
export function humpAt(s: TerrainSurface, tx: number, ty: number): boolean {
  const h = s.humps;
  if (h === undefined || tx < 0 || ty < 0 || tx >= s.width || ty >= s.height) return false;
  return h.mask[ty * s.width + tx] !== 0;
}

/** The summit level at `(x, z)`: the hump tiles' own tops, interpolated between their centres. A tile that is not a hump
 *  has no say, so a crest holds its height to its last tile. `-Infinity` where no hump tile is in reach. */
function humpTopAt(s: TerrainSurface, h: RidgeHumps, x: number, z: number): number {
  const u = x - 0.5;
  const v = z - 0.5;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = u - i;
  const fv = v - j;
  let sum = 0;
  let weight = 0;
  for (let b = 0; b < 2; b++) {
    const ty = j + b;
    if (ty < 0 || ty >= s.height) continue;
    for (let a = 0; a < 2; a++) {
      const tx = i + a;
      if (tx < 0 || tx >= s.width) continue;
      const t = ty * s.width + tx;
      if (h.mask[t] === 0) continue;
      const w = (a === 0 ? 1 - fu : fu) * (b === 0 ? 1 - fv : fv);
      sum += w * (h.top[t] as number);
      weight += w;
    }
  }
  return weight > 1e-9 ? sum / weight : -Infinity;
}

/** True where tile `(tx, ty)` is a WALL to a hump: its flank never runs into one and is level along its line. Off the map,
 *  a tile drawn flat at its own height (cut rock, a building), and rock that is not a hump (a smooth summit). */
function humpWallAt(s: TerrainSurface, h: RidgeHumps, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= s.width || ty >= s.height) return true;
  const t = ty * s.width + tx;
  return h.mask[t] === 0 && (s.terrace[t] !== 0 || h.rock[t] !== 0);
}

/** True where tile `(tx, ty)` is open ground a hump's flank runs into: not a hump, not a wall, and beside a hump (by a side
 *  or by a corner). Drawn as finely as a hump (`HUMP_SUBDIVISIONS`). */
export function humpFlankAt(s: TerrainSurface, tx: number, ty: number): boolean {
  const h = s.humps;
  if (h === undefined || tx < 0 || ty < 0 || tx >= s.width || ty >= s.height) return false;
  if (h.mask[ty * s.width + tx] !== 0 || humpWallAt(s, h, tx, ty)) return false;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx !== 0 || dy !== 0) && humpAt(s, tx + dx, ty + dy)) return true;
  return false;
}

/** The share of its full rise a hump stands at `(x, z)`, in `[0, 1]`: the eased way up from the flank's foot
 *  (`humpReachAt` outside the hump's tile) to the tile's middle, times the crest's sag; 0 on a wall and along its lines. */
function humpShare(s: TerrainSurface, h: RidgeHumps, x: number, z: number): number {
  const tx = Math.floor(x);
  const ty = Math.floor(z);
  if (tx < 0 || ty < 0 || tx >= s.width || ty >= s.height) return 0;
  const here = h.mask[ty * s.width + tx] !== 0;
  if (!here && humpWallAt(s, h, tx, ty)) return 0;
  // Inside a hump, the distance to the nearest tile that is not one; outside, to the nearest hump; and to the nearest wall.
  let inside = HUMP_HALF_TILES;
  let outside = Infinity;
  let wall = HUMP_HALF_TILES;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = tx + dx;
      const ny = ty + dy;
      const ox = dx < 0 ? x - tx : dx > 0 ? tx + 1 - x : 0;
      const oz = dy < 0 ? z - ty : dy > 0 ? ty + 1 - z : 0;
      const near = ox > oz ? ox : oz;
      // Too far for any of the three below.
      if (near >= wall && near >= (here ? inside : outside)) continue;
      const dist = ox === 0 || oz === 0 ? near : Math.hypot(ox, oz);
      const hump = nx >= 0 && ny >= 0 && nx < s.width && ny < s.height && h.mask[ny * s.width + nx] !== 0;
      if (here ? !hump && dist < inside : hump && dist < outside) {
        if (here) inside = dist;
        else outside = dist;
      }
      // Off the map is a wall too: a ridge that runs to the rim comes down to it.
      if (dist < wall && humpWallAt(s, h, nx, ny)) wall = dist;
    }
  }
  // Past the longest reach the flank has ended, wherever its foot wanders.
  if (wall <= 0 || (!here && outside > HUMP_REACH_MAX + 1e-9)) return 0;
  const reach = humpReachAt(x, z);
  const d = here ? inside : -outside;
  if (d <= -reach) return 0;
  const way = Math.min((d + reach) / (HUMP_HALF_TILES + reach), wall / HUMP_HALF_TILES);
  const t = Math.pow(way, Math.pow(2, HUMP_SHAPE_SWING * shapeNoise(x, z)));
  return humpEase(t) * humpSagAt(x, z);
}

/** What the crest's sag leaves of a hump's rise at `(x, z)`. */
function humpSagAt(x: number, z: number): number {
  const swell = (1 - HUMP_NOTCH_SHARE) * sagNoise(x, z) + HUMP_NOTCH_SHARE * notchNoise(x, z);
  return 1 - HUMP_SAG * (0.5 + 0.5 * swell);
}

/** Half the width of a join's level top, in tiles, and how far its crest sags at the corner. */
export const HUMP_JOIN_TOP = 0.12;
export const HUMP_JOIN_SAG = 0.12;
/** A small stone or a tuft lies on a join's side no higher than this share of its way up. */
export const HUMP_JOIN_BARE = 0.02;

/**
 * GH-3389: how far a hump's JOIN stands over the field at `(x, z)`, in levels, and the share of the way up that is.
 *
 * Two humps that touch at a corner came down to a pass between them that no unit can use, and a run of them read as a row of
 * cones. A join is a crest from the middle of one tile, through the corner, to the middle of the next, with a level top. Its
 * foot stands across the corner where the two flanks' feet already meet (`humpReachAt` out from both tiles' lines), so it
 * covers no ground the humps did not. Where one of the two is cut rock it ends at the corner, no higher than that rock.
 *
 * A function of the point alone, like `humpShare`: a join is asked for at every corner of the tile the point stands in.
 */
function humpJoin(s: TerrainSurface, h: RidgeHumps, x: number, z: number, base: number): readonly [number, number] {
  const j = h.joins;
  if (j === undefined) return NO_JOIN;
  const tx = Math.floor(x);
  const ty = Math.floor(z);
  // Inside cut rock or a building, not on its lines, nothing is joined.
  if (x > tx && z > ty && humpWallAt(s, h, tx, ty)) return NO_JOIN;
  let best = NO_JOIN;
  for (let cz = ty; cz <= Math.ceil(z); cz++) {
    for (let cx = tx; cx <= Math.ceil(x); cx++) {
      if (cx <= 0 || cz <= 0 || cx >= s.width || cz >= s.height) continue;
      const c = cz * (s.width + 1) + cx;
      const way = j.corner[c] as number;
      if (way === 0) continue;
      // Along the line of the two rocks (east positive), and off it, in tiles.
      const side = way === 1 ? 1 : -1;
      let along = (x - cx + side * (z - cz)) * Math.SQRT1_2;
      const off = Math.abs(x - cx - side * (z - cz)) * Math.SQRT1_2;
      const west = h.mask[(cz - (way === 1 ? 1 : 0)) * s.width + cx - 1] !== 0;
      const east = h.mask[(cz - (way === 1 ? 0 : 1)) * s.width + cx] !== 0;
      if (!west) along = -along;
      const both = west && east;
      // How far past the crest's end: a hump's middle, or the corner itself at cut rock.
      const past = both ? Math.abs(along) - Math.SQRT1_2 : along > 0 ? along : -along - Math.SQRT1_2;
      const widen = both ? Math.SQRT2 : 1;
      const away = Math.hypot(off, Math.max(past, 0));
      // Past the longest foot there is, wherever this one wanders.
      if (away > (HUMP_REACH_MAX + 1e-9) * widen) continue;
      const foot = humpReachAt(x, z) * widen;
      const t = (foot - away) / (foot - HUMP_JOIN_TOP);
      if (t <= 0) continue;
      const share = humpEase(Math.min(t, 1)) * humpSagAt(x, z);
      const near = 1 - Math.min(Math.abs(along) * Math.SQRT2, 1);
      let rise = (humpTopAt(s, h, x, z) - base) * (1 - HUMP_JOIN_SAG * near);
      if (!both) rise += near * (Math.min(rise, Math.max((j.under[c] as number) - base, 0)) - rise);
      if (rise * share > best[0]) best = [rise * share, share];
    }
  }
  return best;
}
const NO_JOIN: readonly [number, number] = [0, 0];

/** Is `(x, z)`, on the humps as they stand on their tiles, on the steep side or the crest of a join? Nothing lies there. */
export function onHumpJoin(s: TerrainSurface, x: number, z: number): boolean {
  return s.humps?.joins !== undefined && humpJoin(s, s.humps, x, z, fieldLevel(s, x, z))[1] > HUMP_JOIN_BARE;
}

/** The place on the humps as they stand on their tiles that is drawn at `(x, z)`: itself, where their outline does not curve. */
function humpCutAt(s: TerrainSurface, x: number, z: number): [number, number] {
  return s.humpRound === undefined ? [x, z] : roundFrom(s.humpRound, x, z);
}

/**
 * 1 on every tile a hump or a join may rise over: a hump stands within two tiles of it. A flank and a join end inside the
 * eight tiles round a hump (`humpShare`, `humpJoin`), and the outline's field moves a point by less than a tile (`humpCutAt`).
 * Kept with the humps it was read from.
 */
const NEAR_HUMPS = new WeakMap<RidgeHumps, Uint8Array>();
function nearHumps(s: TerrainSurface, h: RidgeHumps): Uint8Array {
  const had = NEAR_HUMPS.get(h);
  if (had !== undefined) return had;
  const { width, height } = s;
  const near = new Uint8Array(width * height);
  for (let t = 0; t < near.length; t++) {
    if (h.mask[t] === 0) continue;
    const x = t % width;
    const y = (t - x) / width;
    for (let ny = Math.max(0, y - 2); ny <= Math.min(height - 1, y + 2); ny++) for (let nx = Math.max(0, x - 2); nx <= Math.min(width - 1, x + 2); nx++) near[ny * width + nx] = 1;
  }
  NEAR_HUMPS.set(h, near);
  return near;
}

/** How far a hump stands over the field at `(x, z)`, in levels, where the field there is `base`. 0 beyond its flank's foot. */
function humpRise(s: TerrainSurface, h: RidgeHumps, x: number, z: number, base: number): number {
  // Most of a map has no hump in reach, and a fallen building's rock asks here thousands of times (GH-3389).
  const tx = Math.min(s.width - 1, Math.max(0, Math.floor(x)));
  const ty = Math.min(s.height - 1, Math.max(0, Math.floor(z)));
  if (nearHumps(s, h)[ty * s.width + tx] === 0) return 0;
  const [qx, qz] = humpCutAt(s, x, z);
  const joined = humpJoin(s, h, qx, qz, base)[0];
  const share = humpShare(s, h, qx, qz);
  if (share <= 0) return joined;
  const rise = humpTopAt(s, h, qx, qz) - base;
  return rise > 0 ? Math.max(rise * share, joined) : joined;
}

/**
 * The rock's share of the tone at `(x, z)` of a hump, in `[0, 1]`: 0 where the hump has not risen, then earth low down and
 * rock toward the crest (`HUMP_ROCK_LO`).
 */
export function humpRockAt(s: TerrainSurface, x: number, z: number): number {
  if (s.flat || s.humps === undefined) return 0;
  const [qx, qz] = humpCutAt(s, x, z);
  const share = Math.max(humpShare(s, s.humps, qx, qz), humpJoin(s, s.humps, qx, qz, fieldLevel(s, x, z))[1]);
  if (share <= 0) return 0;
  const w = (share + HUMP_ROCK_WANDER * rockNoise(qx, qz) - HUMP_ROCK_LO) / (HUMP_ROCK_HI - HUMP_ROCK_LO);
  const c = w < 0 ? 0 : w > 1 ? 1 : w;
  return c * c * (3 - 2 * c);
}

/** How far the drawn ground at `(x, z)` stands over the field as part of a hump, in levels: 0 beyond a flank's foot. */
export function humpRiseAt(s: TerrainSurface, x: number, z: number): number {
  if (s.flat || s.humps === undefined) return 0;
  return humpRise(s, s.humps, x, z, fieldLevel(s, x, z));
}

function isAllZero(a: Uint8Array): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== 0) return false;
  return true;
}

/** Catmull-Rom through `p1`/`p2` at `t` in [0, 1], with `p0`/`p3` as the
 *  slope-setting neighbours. At `t = 0` this returns `p1` EXACTLY -- `0.5 *
 *  (2 * p1)` is exact in binary floating point -- which is the whole reason
 *  a tile centre reads back its own authored level to the bit. */
function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const a = -p0 + p2;
  const b = 2 * p0 - 5 * p1 + 4 * p2 - p3;
  const c = -p0 + 3 * p1 - 3 * p2 + p3;
  return 0.5 * (2 * p1 + a * t + b * t * t + c * t * t * t);
}

/** d/dt of `catmull`, same arguments. Used for the analytic surface normal
 *  -- face-averaged normals would need shared vertices across tile
 *  boundaries, which would smear each tile's own flat colour into its
 *  neighbour's and take the road tones with it. */
function catmullSlope(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const a = -p0 + p2;
  const b = 2 * p0 - 5 * p1 + 4 * p2 - p3;
  const c = -p0 + 3 * p1 - 3 * p2 + p3;
  return 0.5 * (a + 2 * b * t + 3 * c * t * t);
}

/** `field` at tile `(x, y)`, clamped to the map rather than falling to 0 off
 *  it. Replication, not zero-fill: a rim tile's own top must stay at its
 *  authored level and drop to 0 down a rim WALL, which is what
 *  `buildGround` has always drawn there. Zero-filling instead would ramp the
 *  whole border of every relief map down to sea level. */
function fieldAt(s: TerrainSurface, x: number, y: number): number {
  const cx = x < 0 ? 0 : x >= s.width ? s.width - 1 : x;
  const cy = y < 0 ? 0 : y >= s.height ? s.height - 1 : y;
  return s.field[cy * s.width + cx];
}

/**
 * The smooth field alone, in LEVEL units, with no terrace dispatch: the
 * Catmull-Rom surface evaluated at world point `(x, z)`.
 *
 * This is what `ground.ts` builds a smooth tile's own vertices from, and it
 * is deliberately NOT `surfaceLevel` below. A smooth tile's edge vertices
 * sit exactly ON the boundary with its neighbour; asking the
 * tile-dispatching query there would floor into the neighbour and, if that
 * neighbour is a cliff, snap the hillside's edge up to the cliff top. Two
 * adjacent smooth tiles evaluate this same pure function at the same points
 * and therefore agree to the bit along their shared edge -- which is why
 * sharing no vertices between tiles still leaves no crack.
 */
export function smoothLevel(s: TerrainSurface, x: number, z: number): number {
  if (s.flat) return 0;
  const base = fieldLevel(s, x, z);
  // GH-3187: a one-tile ridge stands on the field as a hump (`humpRise`); 0 beyond its flank's foot.
  return s.humps === undefined ? base : base + humpRise(s, s.humps, x, z, base);
}

/** `smoothLevel` and `humpRiseAt` of one place, worked out once. */
export function smoothLevelAndRise(s: TerrainSurface, x: number, z: number): [number, number] {
  if (s.flat) return [0, 0];
  const base = fieldLevel(s, x, z);
  if (s.humps === undefined) return [base, 0];
  const rise = humpRise(s, s.humps, x, z, base);
  return [base + rise, rise];
}

/** The Catmull-Rom field alone at `(x, z)`, in levels: `smoothLevel` without a hump's rise. */
function fieldLevel(s: TerrainSurface, x: number, z: number): number {
  // Samples live at tile CENTRES, so tile index i sits at world x = i + 0.5.
  const u = x - 0.5;
  const v = z - 0.5;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const tu = u - i;
  const tv = v - j;
  let r0 = 0;
  let r1 = 0;
  let r2 = 0;
  let r3 = 0;
  for (let k = 0; k < 4; k++) {
    const row = catmull(
      fieldAt(s, i - 1, j - 1 + k),
      fieldAt(s, i, j - 1 + k),
      fieldAt(s, i + 1, j - 1 + k),
      fieldAt(s, i + 2, j - 1 + k),
      tu
    );
    if (k === 0) r0 = row;
    else if (k === 1) r1 = row;
    else if (k === 2) r2 = row;
    else r3 = row;
  }
  return catmull(r0, r1, r2, r3, tv);
}

/**
 * The drawn ground's LEVEL at world point `(x, z)` -- terrace dispatch
 * included, and therefore the query every consumer outside `ground.ts`
 * wants.
 *
 * Off the map returns 0, matching `levelAt`'s own long-standing rule (and
 * therefore `groundLevelAt`'s, which used to be a thin adapter over it).
 * Inside a terrace tile returns that tile's integer level exactly, so a
 * slab of ridge decor and a structure's own box base still agree with the
 * flat top `buildGround` draws there. Everywhere else, the smooth field.
 */
export function surfaceLevel(s: TerrainSurface, x: number, z: number): number {
  if (s.flat) return 0;
  const tx = Math.floor(x);
  const ty = Math.floor(z);
  if (tx < 0 || tx >= s.width || ty < 0 || ty >= s.height) return 0;
  const t = ty * s.width + tx;
  if (s.terrace[t] !== 0) return s.levels ? s.levels[t] : 0;
  return smoothLevel(s, x, z);
}

/** `surfaceLevel` in three.js world Y, through `WORLD_PER_LEVEL` -- never an
 *  independently-tuned conversion, the same reason `groundWorldY` has always
 *  gone through it. */
export function surfaceWorldY(s: TerrainSurface, x: number, z: number): number {
  return surfaceLevel(s, x, z) * WORLD_PER_LEVEL;
}

/** The smooth field in world Y WITHOUT a hump's rise: the ground a hump stands on, carried on under it. Off a hump and its
 *  flank it is `smoothWorldY` to the bit. Tests and tools only: everything drawn stands on the drawn surface. */
export function fieldWorldY(s: TerrainSurface, x: number, z: number): number {
  return (s.flat ? 0 : fieldLevel(s, x, z)) * WORLD_PER_LEVEL;
}

/** `smoothLevel` in world Y. `ground.ts`'s smooth vertices only. */
export function smoothWorldY(s: TerrainSurface, x: number, z: number): number {
  return smoothLevel(s, x, z) * WORLD_PER_LEVEL;
}

/**
 * The unit normal of the smooth surface at `(x, z)`, in three.js world
 * space -- analytic, from Catmull-Rom's own derivative, never from
 * averaging face normals.
 *
 * Analytic because the geometry deliberately shares no vertices between
 * tiles (each tile keeps its own flat, on-palette colour; a shared vertex
 * would interpolate a road tone into the open ground beside it). Two
 * adjacent tiles' boundary vertices therefore sit at the same position with
 * the same normal, so shading crosses a tile boundary with no seam even
 * though colour does not.
 */
export function smoothNormal(s: TerrainSurface, x: number, z: number): [number, number, number] {
  return normalOfField(s, s.field, x, z);
}

/**
 * GH-2007: the normal the ground's own vertices LIGHT with: the same analytic Catmull-Rom normal as `smoothNormal`, taken from the
 * pre-smoothed `lightField` (see `LIGHT_FIELD_RADIUS`) so a diagonal staircase contour does not light as a row of dimples.
 *
 * LIGHTING ONLY. The height at the same point is still `smoothLevel` of the unsmoothed field, so the surface the player's units stand on, the
 * decals drape on and the sim prices is the one drawn; only the shade differs from what the geometry's own tilt would give, and only
 * by the filter. A function of position alone, like `smoothNormal`: two tiles (and two chunks) sharing an edge vertex agree on it to the bit.
 * Callers that want the SURFACE's tilt (wet masks, height blend, decals, scatter drape) keep `smoothNormal` and `surfaceNormal`.
 */
export function smoothLightNormal(s: TerrainSurface, x: number, z: number): [number, number, number] {
  return normalOfField(s, s.lightField, x, z);
}

/**
 * GH-3187: the normal a vertex of a hump, or of the open tile its flank runs into, lights with: the field's light normal
 * (`smoothLightNormal`, which knows nothing of the rise) tilted by the rise's own slope at `(x, z)`, read off `humpRiseAt`
 * by central differences. Where the hump has not risen the slope is 0 and this is `smoothLightNormal` to the bit, so a
 * vertex shared with a tile beyond the flank lights the same from both.
 */
export function humpNormal(s: TerrainSurface, x: number, z: number): [number, number, number] {
  const base = smoothLightNormal(s, x, z);
  const e = 1 / 64;
  const gx = (humpRiseAt(s, x + e, z) - humpRiseAt(s, x - e, z)) / (2 * e);
  const gz = (humpRiseAt(s, x, z + e) - humpRiseAt(s, x, z - e)) / (2 * e);
  if (gx === 0 && gz === 0) return base;
  const nx = base[0] / base[1] - gx * WORLD_PER_LEVEL;
  const nz = base[2] / base[1] - gz * WORLD_PER_LEVEL;
  const len = Math.hypot(nx, 1, nz);
  return [nx / len, 1 / len, nz / len];
}

function sampleOf(s: TerrainSurface, field: Float32Array, x: number, y: number): number {
  const cx = x < 0 ? 0 : x >= s.width ? s.width - 1 : x;
  const cy = y < 0 ? 0 : y >= s.height ? s.height - 1 : y;
  return field[cy * s.width + cx];
}

/** The analytic Catmull-Rom normal of `field` (`s.field` or `s.lightField`) at `(x, z)`: one body for both, so `smoothNormal`'s bytes are
 *  exactly what they were before GH-2007. */
function normalOfField(s: TerrainSurface, field: Float32Array, x: number, z: number): [number, number, number] {
  if (s.flat) return [0, 1, 0];
  const u = x - 0.5;
  const v = z - 0.5;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const tu = u - i;
  const tv = v - j;
  const rows: number[] = [0, 0, 0, 0];
  const rowSlopes: number[] = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) {
    const p0 = sampleOf(s, field, i - 1, j - 1 + k);
    const p1 = sampleOf(s, field, i, j - 1 + k);
    const p2 = sampleOf(s, field, i + 1, j - 1 + k);
    const p3 = sampleOf(s, field, i + 2, j - 1 + k);
    rows[k] = catmull(p0, p1, p2, p3, tu);
    rowSlopes[k] = catmullSlope(p0, p1, p2, p3, tu);
  }
  // dLevel/dx: interpolate the four rows' own u-derivatives across v.
  // dLevel/dz: differentiate the v-interpolation of the four row values.
  const dLdx = catmull(rowSlopes[0], rowSlopes[1], rowSlopes[2], rowSlopes[3], tv);
  const dLdz = catmullSlope(rows[0], rows[1], rows[2], rows[3], tv);
  const nx = -dLdx * WORLD_PER_LEVEL;
  const nz = -dLdz * WORLD_PER_LEVEL;
  const len = Math.hypot(nx, 1, nz);
  return [nx / len, 1 / len, nz / len];
}

/** A wall shorter than this many levels is not drawn: below it the strip is
 *  a sub-pixel sliver at every zoom this camera clamps to (0.35-2.5), and
 *  emitting one for every float wobble along a smooth/terrace seam would
 *  add two triangles per subdivision segment for nothing. 1/64 of a level is
 *  0.004 world units, the same order as `DITCH_LIFT`. */
export const WALL_EPSILON_LEVELS = 1 / 64;

/** Highest (`wantMax`) or lowest smooth level along tile `(x, y)`'s east
 *  (`axis` 0) or south (`axis` 1) edge, sampled at the same
 *  `SURFACE_SUBDIVISIONS + 1` points the wall strip itself uses. Both tiles
 *  sharing the edge sample the same points, which is the point. */
function edgeExtreme(s: TerrainSurface, x: number, y: number, axis: 0 | 1, wantMax: boolean): number {
  let best = wantMax ? -Infinity : Infinity;
  for (let k = 0; k <= SURFACE_SUBDIVISIONS; k++) {
    const f = k / SURFACE_SUBDIVISIONS;
    const px = axis === 0 ? x + 1 : x + f;
    const pz = axis === 0 ? y + f : y + 1;
    const l = smoothLevel(s, px, pz);
    if (wantMax ? l > best : l < best) best = l;
  }
  return best;
}

/**
 * The DRAWN surface's normal at `(x, z)` -- terrace dispatch included, and
 * therefore the query every consumer outside `ground.ts` wants, the same way
 * `surfaceLevel` is for height.
 *
 * Exactly `(0, 1, 0)` on a terrace, off the map and on a flat map, which is
 * what lets a caller that leans on the up normal (`scatter.ts` drapes a
 * ground mark on the tangent plane this returns) reproduce its
 * pre-2026-09-03 output bit for bit on all four flat maps and on every ridge
 * top.
 */
export function surfaceNormal(s: TerrainSurface, x: number, z: number): [number, number, number] {
  if (s.flat) return UP;
  const tx = Math.floor(x);
  const ty = Math.floor(z);
  if (tx < 0 || tx >= s.width || ty < 0 || ty >= s.height) return UP;
  if (s.terrace[ty * s.width + tx] !== 0) return UP;
  return smoothNormal(s, x, z);
}

const UP: [number, number, number] = [0, 1, 0];

/**
 * The steepest gradient, in world Y per world unit, a flat ground DECAL is
 * allowed to be tilted to.
 *
 * A decal (a scatter mark, a road rut, a scree fleck) is draped on the
 * ground's own tangent plane so it lies ON a hillside rather than cutting
 * through it. Left unbounded that can tip the quad past the point where it
 * faces the camera at all: this camera's pitch is 30 degrees
 * (`ELEVATION = asin(TILE_H / TILE_W)`), so a plane whose gradient sums to
 * more than `cos(30)/sqrt(2) / sin(30)` -- 0.8165 -- turns its back, and
 * `terrainMaterial` is `FrontSide`, so the decal would simply vanish. The
 * ground under it does not, because `groundSurfaceMaterial` is `DoubleSide`,
 * so the failure reads as bald patches on the steepest slopes.
 *
 * 0.65 keeps a comfortable margin under 0.8165 and is well above anything a
 * shipped map reaches: measured, `qarn_hadid`'s steepest open ground is 3.75
 * levels per tile and `tel_marum`'s 4.01, which at `WORLD_PER_LEVEL` are
 * gradients of 0.96 and 1.02 -- so the clamp DOES engage on the steepest
 * handful of tiles on both maps, and a mark there lies slightly flatter than
 * the ground beneath it rather than disappearing.
 */
export const MARK_SLOPE_LIMIT = 0.65;

/**
 * The tangent plane a ground decal centred at `(x, z)` should lie on:
 * `y = centreY + gx * dx + gz * dz` for a corner offset `(dx, dz)` from that
 * centre, with the gradient clamped to `MARK_SLOPE_LIMIT`.
 *
 * Planar rather than per-corner-sampled, deliberately. Sampling each corner
 * independently conforms marginally better to a curved surface and gives up
 * the one property that matters more: a plane's orientation is decided by
 * one gradient, so clamping that gradient makes "this decal always faces the
 * camera" true by construction rather than true on the maps measured so far.
 * A per-corner drape was measured producing a back-facing mark on a 4-level
 * synthetic stair, which is steeper than either shipped map but not by much.
 */
export function markPlane(
  s: TerrainSurface,
  x: number,
  z: number
): { centerY: number; gx: number; gz: number } {
  const centerY = surfaceWorldY(s, x, z);
  const n = surfaceNormal(s, x, z);
  // `0 - x` rather than `-x`: on flat ground `n[0]` is +0, and unary minus
  // would hand back NEGATIVE zero. Harmless in the arithmetic that follows
  // and confusing in anything that prints or compares the plane.
  let gx = 0 - n[0] / n[1];
  let gz = 0 - n[2] / n[1];
  const reach = Math.abs(gx) + Math.abs(gz);
  if (reach > MARK_SLOPE_LIMIT) {
    const k = MARK_SLOPE_LIMIT / reach;
    gx *= k;
    gz *= k;
  }
  return { centerY, gx, gz };
}

/** True where `buildGround` draws a flat terrace rather than a hillside. Off
 *  the map is false -- there is no tile there to be flat. */
export function isTerrace(s: TerrainSurface, x: number, y: number): boolean {
  if (s.flat) return false;
  if (x < 0 || x >= s.width || y < 0 || y >= s.height) return false;
  return s.terrace[y * s.width + x] !== 0;
}

/**
 * Whether the shared edge between tile `(x, y)` and its east (`axis` 0) or
 * south (`axis` 1) neighbour carries a wall.
 *
 * The single predicate `ground.ts` emits wall geometry from and
 * `scatter.ts` dresses a slope face from, so the two cannot disagree: a
 * strata band or a lit top edge floating in mid-air over a hillside with no
 * wall under it is exactly what a second copy of this rule would have
 * produced.
 *
 * A wall exists only where at least one side is a terrace, or where the
 * edge leaves the map. Two SMOOTH tiles evaluate the same `smoothLevel`
 * along their shared edge and are continuous across it by construction, so
 * there is nothing to close.
 */
export function hasWall(s: TerrainSurface, x: number, y: number, axis: 0 | 1): boolean {
  if (s.flat) return false;
  const nx = axis === 0 ? x + 1 : x;
  const ny = axis === 0 ? y : y + 1;
  const offMap = nx < 0 || nx >= s.width || ny < 0 || ny >= s.height;
  const here = isTerrace(s, x, y);
  const there = !offMap && isTerrace(s, nx, ny);
  if (!here && !there && !offMap) return false;
  // A wall is only VISIBLE (and only ever drawn, since Phase B2) where this
  // tile stands above its neighbour: the camera looks from +X/+Y/+Z, so a
  // west- or north-facing wall is hidden behind the block that owns it.
  const topHere = here
    ? (s.levels ? s.levels[y * s.width + x] : 0)
    : edgeExtreme(s, x, y, axis, true);
  const bottomThere = offMap
    ? 0
    : there
      ? (s.levels ? s.levels[ny * s.width + nx] : 0)
      : edgeExtreme(s, x, y, axis, false);
  return topHere > bottomThere + WALL_EPSILON_LEVELS;
}

/**
 * Builds the surface from a terrain builder's own view of the map.
 *
 * The smoothing source `field` is the elevation grid with every TERRACE
 * tile replaced by the mean of its open 4-neighbours' own field values,
 * spread outward until no terrace tile is left unfilled (a terrace tile
 * deep inside a massif takes several passes to reach). A map that is
 * terrace end to end has no open tile to spread from at all, and those
 * tiles keep their own level.
 *
 * Replacing rather than keeping the terrace's own height is what makes the
 * rule mean anything: Catmull-Rom has a two-tile support, so leaving a
 * ridge at level 7 in the field would tip the open ground two tiles either
 * side of it a third of the way up the cliff, and the hillside would meet
 * the wall part-way rather than at its foot. Filled from the open ground,
 * the field is locally flat across the cliff and the open ground stays at
 * its own authored level right up to the base of the wall.
 */
export function buildTerrainSurface(input: TerrainInput): TerrainSurface {
  const { width, height, elevation, blocked } = input;
  // "No relief" is an all-zero GRID as often as it is a missing one, and
  // getting that wrong would have silently smoothed four maps that have
  // nothing to smooth. `parseMap` ALWAYS returns a `Uint8Array` -- zero-
  // filled when the map JSON carries no `elevation` key, which is the case
  // for `beit_sahwan_outskirts`, `marj_perimeter`, `tutorial_ground` and
  // `wadi_halam_basin`, four of the six shipped maps. A null check alone
  // would therefore have fired for exactly nothing in production while
  // reading, in a test fixture, as though it fired for most of the game.
  //
  // All-zero rather than all-EQUAL, deliberately: `levelAt` reads off-map as
  // 0, so a uniformly-zero map is the one case where the pre-existing mesh
  // is identical with no rim faces either. A hypothetical uniformly-raised
  // map would need its rim walls and is correctly handled by the general
  // path below.
  if (!elevation || isAllZero(elevation)) {
    return {
      width,
      height,
      levels: elevation ?? null,
      terrace: new Uint8Array(0),
      field: new Float32Array(0),
      lightField: new Float32Array(0),
      flat: true,
    };
  }
  const n = width * height;
  const terrace = new Uint8Array(n);
  const field = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    terrace[i] = blocked[i] !== 0 ? 1 : 0;
    field[i] = elevation[i];
  }

  // Spread open ground into the terraces. `filled` starts as "not a
  // terrace"; each pass fills every unfilled terrace tile that touches a
  // filled one, from the mean of those filled neighbours. Bounded by the
  // map's own diameter, and it exits as soon as a pass fills nothing --
  // an all-terrace map leaves every tile at its own authored level.
  // GH-3187: a hump's tile is filled the same way (`humpRise` stands on what the open ground beside it gives the field).
  const humps = input.humps ?? null;
  const filled = new Uint8Array(n);
  for (let i = 0; i < n; i++) filled[i] = terrace[i] === 0 && !(humps !== null && humps.mask[i] !== 0) ? 1 : 0;
  for (let pass = 0; pass < width + height; pass++) {
    let changed = 0;
    const next = new Float32Array(field);
    const nextFilled = new Uint8Array(filled);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = y * width + x;
        if (filled[t] !== 0) continue;
        let sum = 0;
        let count = 0;
        if (x > 0 && filled[t - 1] !== 0) {
          sum += field[t - 1];
          count++;
        }
        if (x + 1 < width && filled[t + 1] !== 0) {
          sum += field[t + 1];
          count++;
        }
        if (y > 0 && filled[t - width] !== 0) {
          sum += field[t - width];
          count++;
        }
        if (y + 1 < height && filled[t + width] !== 0) {
          sum += field[t + width];
          count++;
        }
        if (count === 0) continue;
        next[t] = sum / count;
        nextFilled[t] = 1;
        changed++;
      }
    }
    if (changed === 0) break;
    field.set(next);
    filled.set(nextFilled);
  }

  const humpRound = humps === null || humps.bend === undefined || input.decor === null || elevation === null ? null : ridgeRoundField({ decor: input.decor, terrace, levels: elevation, mounds: humps.mask, width, height }, humps.bend);
  return { width, height, levels: elevation, terrace, field, lightField: boxBlur(field, width, height, LIGHT_FIELD_RADIUS), flat: false, ...(humps !== null ? { humps } : {}), ...(humpRound !== null ? { humpRound } : {}) };
}

/**
 * `buildTerrainSurface` from the two arrays `ThreeRenderer` actually holds.
 *
 * Deliberately a thin adapter over the same function rather than a second
 * implementation: `levelAt` is imported here purely so this module's own
 * `TerrainInput` shape stays honest about what a builder reads, and
 * `surface.test.ts` pins that both routes produce the identical field on
 * every shipped map. A renderer that drew one surface and stood its units
 * on another would look right in a screenshot and be wrong in play.
 */
export function terrainSurfaceFrom(
  elevation: Uint8Array | null,
  blocked: Uint8Array,
  width: number,
  height: number,
  /** GH-3187: the map's one-tile ridges as humps (`TerrainInput.humps`), or null for none. */
  humps: RidgeHumps | null = null
): TerrainSurface {
  return buildTerrainSurface({
    width,
    height,
    decor: null,
    elevation,
    blocked,
    cover: EMPTY_BYTES,
    ...(humps !== null ? { humps } : {}),
  });
}
