/**
 * Terrain tones by theme -- shared between the live app (`main.ts`) and
 * `terrain-parity.test.ts`'s three.js conformance suite, both of which need
 * the exact bundle every terrain builder resolves a tile's tone through.
 *
 * Until Task B3.1, each one declared its own verbatim copy: `main.ts`'s
 * module body is `main().catch(...)`, which boots the live app against
 * `document`/`window`, so `terrain-parity.test.ts` could not import it
 * directly and copied the table instead (its own doc comment said so).
 * Neither file is `packages/render` (which may not import `@lions/data`) or
 * `packages/sim` (which imports nothing) -- both copies were always
 * `packages/app`-internal, so the fix is a third, app-internal module both
 * import, not a package boundary to cross.
 *
 * Task B3.1's inventory diffed the two copies line-by-line (ignoring
 * comments/whitespace) before this extraction and found them identical
 * across all 40 tone values in both themes -- this file is a lossless
 * extraction of `main.ts`'s copy (the more heavily annotated of the two,
 * so its doctrinal comments -- why `grass.4` and not `grass.3`, why
 * `crownRatio` must be below 1 -- are kept rather than lost), not a merge
 * of two divergent tables.
 *
 * The arid bundle is byte-identical to the values that were hardcoded in
 * `renderer.ts`'s `drawTerrain` -- `drawTerrain` has no tests, so "Beit
 * Sahwan renders unchanged" is proven by these numbers not moving and by
 * looking at it. Typing this as a `Record` makes a missing theme a compile
 * error, not a test.
 */
import { paletteColor, type GroveSpecies, type ParsedMap, type TerrainTheme } from '@lions/data';
import type { GroveFamily, TerrainTones } from '@lions/render';

/**
 * VR-05 (option 1, approved by the lead off the VR-04/05 mock): every mesh
 * foliage family and the scatter tussock (`low`) draw `scrub.1`, the cedar's
 * blue-green, on the arid and highland themes. Untinted, foliage drew the
 * decor ramp's lift, `olive.1` -- the KDF uniform's own albedo, so a squad in a grove was olive
 * on olive, and a Namer's olive bake sat within ΔE2000 2.0-3.6 of arid
 * foliage. A theme `decorColors` tint is an instance tone (+0 draw calls, the
 * channel GH-322's highland already used). `leafDark/Mid/Lit` stay, as the mock left them; they
 * fed `grove.ts`, and since GH-2257 deleted it nothing reads them (removing the fields is a follow-up).
 * GREEN is left as it was (the lead's ruling): the Wadi Halam frames were
 * mixed, the Eitan reads worse on scrub, so green carries no `decorColors` and
 * its `low` stays `scrub.0`.
 * Pinned by `tools/src/foliage-figure-ground.test.ts`.
 */
const FOLIAGE = paletteColor('scrub.1');
const FOLIAGE_DECOR_COLORS: Readonly<Record<string, string>> = {
  'tree:foliage': FOLIAGE,
  'desert_tree:foliage': FOLIAGE,
  'bush:foliage': FOLIAGE,
  'grass:foliage': FOLIAGE,
  'cedar:foliage': FOLIAGE,
};

export const TERRAIN_THEMES: Record<TerrainTheme, TerrainTones> = {
  arid: {
    open: paletteColor('limestone.3'),
    cover: [paletteColor('limestone.2'), paletteColor('dust.1'), paletteColor('dust.0')],
    blocked: paletteColor('limestone.4'),
    underBuilding: paletteColor('shadow.0'),
    // The approved arid road tone (ground plan Task 8, D2/F-8): the road is
    // now a procedural surface drawn from the control map's own distance
    // field, not a decorated tile tone, so it reads as packed limestone
    // rather than the loose dust `dust.3` gave it.
    road: paletteColor('limestone.4'),
    rut: paletteColor('dust.5'),
    rock: paletteColor('limestone.6'),
    rockLit: paletteColor('limestone.3'),
    earth: paletteColor('terracotta.2'),
    low: FOLIAGE,
    trunk: paletteColor('dust.5'),
    trunkLit: paletteColor('dust.3'),
    leafDark: paletteColor('olive.2'),
    leafMid: paletteColor('olive.1'),
    leafLit: paletteColor('olive.0'),
    // The stone branch never reads these; the type is total, so it needs values.
    bladeLit: paletteColor('limestone.2'),
    bladeShade: paletteColor('limestone.5'),
    // Spoil: freshly turned subsoil, redder and darker than anything the
    // limestone surface shows, so a dig line reads as a wound in the ground.
    spoil: paletteColor('terracotta.1'),
    crownRatio: 0.52,
    scatter: 'stone',
    // A desert tree, not an olive -- the lead's call, 2026-09-07. See
    // `TerrainTones.groveFamily`: the two supplied olive sources are the only
    // tree in the blend library, and this default-`arid` theme is every map
    // in the game but Wadi Halam.
    groveFamily: 'desert_tree',
    // N-18: the haze is dust, not fog -- the desert's own lightest dust.
    haze: paletteColor('dust.0'),
    // GH-1226: the node ground's height and slope blend (design 2026-11-12, section 2.2, decision 4; tuned 4 Dec 2026, the lead): grey-buff
    // limestone (karst.1 at 0.7, was karst.0: chalk) on slopes and crests, over a wider and softer slope band (8 to 26 degrees, not 10 to 22:
    // the contour bands of milh_flats), loess (limestone.4 at 0.6) in the hollows, and no joints: terra rossa is not this ground.
    // `ground_blend: false` (Rujm Sawda) drops it (`terrainTonesFor`). Pinned against the render side's table by `height-blend-tones.test.ts`.
    heightBlend: { rock: paletteColor('karst.1'), hollow: paletteColor('limestone.4'), aR: 0.7, aH: 0.6, kH: 0.5, slope: { loDeg: 8, hiDeg: 26 } },
    decorColors: FOLIAGE_DECOR_COLORS,
    // GH-1402 S1: the ground beyond the map's edge (no arid map carries a block yet: S6 and S8 bring them, after the D6
    // mock). Loess and reg (limestone.3 to .6, materials-and-palette.md section 2) with darker dust in the swales, and
    // the pasture's dust patches over it. Palette keys, resolved by the backdrop's own bake.
    backdropFloor: {
      ground: ['limestone.3', 'limestone.4', 'limestone.5', 'dust.3', 'limestone.6', 'dust.5'],
      patch: ['dust.0', 'dust.1', 'dust.2', 'dust.3', 'dust.4', 'dust.5', 'dust.6'],
      patchShare: 0.35,
    },
  },
  green: {
    open: paletteColor('grass.2'),
    // grass.3 is the blade-shade tone; a hedgerow in that same colour would not
    // separate from the ground it sits on.
    cover: [paletteColor('grass.4'), paletteColor('scrub.0'), paletteColor('scrub.1')],
    // Buildings stay limestone. Stone in a green valley is correct, not a
    // compromise, and it ties the village to the dry-stone terrace walls.
    blocked: paletteColor('limestone.4'),
    underBuilding: paletteColor('shadow.0'),
    // D2/F-8: `dust.3`, not the darker `dust.4` -- the same approved tone
    // family the arid theme takes, one ramp step lighter to sit on a green
    // basin's own wash instead of limestone.
    road: paletteColor('dust.3'),
    rut: paletteColor('dust.6'),
    // A knoll in the basin is a dry-stone terrace wall, so it stays limestone
    // in both themes rather than becoming a green rock.
    rock: paletteColor('limestone.6'),
    rockLit: paletteColor('limestone.3'),
    earth: paletteColor('dust.5'),
    low: paletteColor('scrub.0'),
    trunk: paletteColor('dust.5'),
    trunkLit: paletteColor('dust.3'),
    leafDark: paletteColor('scrub.1'),
    leafMid: paletteColor('grass.4'),
    leafLit: paletteColor('grass.2'),
    bladeLit: paletteColor('grass.0'),
    // grass.4, not grass.3. The shade blade sits on a grass.2 wash, and
    // grass.3 is only 16 luma below it -- close enough that half the marks
    // vanished and the sward read as a flat field with a few light flecks.
    // grass.4 is 37 below, which is the same order of separation the arid
    // pass gets from limestone.6 against limestone.3.
    bladeShade: paletteColor('grass.4'),
    // Spoil on sward is dark loam, not laterite: dust.5 sits well below the
    // grass.2 wash in value, which is what makes the line legible.
    spoil: paletteColor('dust.5'),
    // Taller than wide. drawCanopy computes ry = rx * crownRatio, so ANY
    // value below 1 is a squat crown -- 0.95 drew near-perfect circles and
    // the poplar gallery read as a bramble thicket. The olive's 0.52 is
    // correct for what it is; a poplar needs the ratio the other side of 1.
    crownRatio: 1.5,
    scatter: 'sward',
    // The olive stays where it belongs: the one green map is the river basin,
    // and an olive terrace there is the picture the Naharin arc is written on.
    groveFamily: 'tree',
    // N-18: a pale limestone haze over the basin rather than a desert dust.
    haze: paletteColor('limestone.1'),
    // GH-1167: the 3D grass field's keys (design 2026-11-11, section 2.1 and decision 4). Only this theme sets it, so a node boot
    // grows the field on exactly the five Wadi Halam maps; the legacy path never reads it. Never `scrub.0`: it is dE 9.8 from the
    // KDF uniform `olive.1`, against the 15.6 floor.
    grassField: {
      root: paletteColor('grass.4'),
      tip3: paletteColor('grass.3'),
      tip2: paletteColor('grass.2'),
      tip1: paletteColor('grass.1'),
      strawRoot: paletteColor('dust.3'),
      strawTip: paletteColor('limestone.3'),
    },
  },
  // GH-322: the Sur front -- "rockets range onto Kedem's north from behind a
  // mountain wall". The lead's rulings of 1 Oct, on the revision-2 mock:
  // brown terra rossa earth dominant between grey limestone (ground V2), the
  // Meshy Cedrus libani, more stones and outcrops, the mock's densities.
  // Every value below is the approved mock's (GH-322's numbers table, R2.1-
  // R2.5), and any non-highland map is pinned unmoved by
  // `terrain-defaults.test.ts`.
  highland: {
    // dust.5 over the V2 image. The ratio form keeps the image's own hue
    // per texel, so this sets the AVERAGE only: limestone.6 on the same image
    // read tan-orange, limestone.5 read as sand again.
    open: paletteColor('dust.5'),
    // Maquis is green, not dust: the scrub tile's twigs on olive.
    cover: [paletteColor('olive.1'), paletteColor('olive.2'), paletteColor('olive.3')],
    // Grey limestone, the theme-only `karst` ramp (`paletteRamps` below).
    blocked: paletteColor('karst.3'),
    underBuilding: paletteColor('shadow.0'),
    road: paletteColor('karst.3'),
    rut: paletteColor('dust.5'),
    rock: paletteColor('karst.3'),
    rockLit: paletteColor('karst.1'),
    earth: paletteColor('terracotta.2'),
    low: FOLIAGE,
    trunk: paletteColor('dust.5'),
    trunkLit: paletteColor('dust.3'),
    leafDark: paletteColor('olive.3'),
    leafMid: paletteColor('scrub.1'),
    leafLit: paletteColor('olive.1'),
    bladeLit: paletteColor('limestone.2'),
    bladeShade: paletteColor('limestone.5'),
    spoil: paletteColor('terracotta.1'),
    crownRatio: 0.52,
    scatter: 'stone',
    groveFamily: 'cedar',
    // A cool pale-stone haze instead of the desert's dust.
    haze: paletteColor('karst.0'),
    // GH-1226 (decision 3; tuned 4 Dec 2026, the lead): grey limestone (karst.1 at 0.90) on slopes and crests, terra rossa (terracotta.1) in
    // the joints at 0.6 over the rock and in the hollows at 0.25 (was 0.75 and 0.45), with the open chips softened 40%. Default 10 to 22 slope band.
    heightBlend: {
      rock: paletteColor('karst.1'),
      joint: paletteColor('terracotta.1'),
      hollow: paletteColor('terracotta.1'),
      aR: 0.9,
      aJ: 0.6,
      aH: 0.25,
      kH: 0.4,
    },
    // `karst` is `theme_only` in palette.json: only a theme that names it
    // quantises onto it, which is what keeps every other map unmoved.
    paletteRamps: ['karst'],
    decorColors: {
      // The lead's pick: cedar needles on scrub.1, a deep blue-green that
      // reads as a conifer under the sun where olive reads as an olive.
      // VR-05 then took every foliage family there (`FOLIAGE_DECOR_COLORS`);
      // the highland bush was olive.2, one step off the KDF uniform.
      ...FOLIAGE_DECOR_COLORS,
      // Left at limestone.6 the chips and outcrops read as orange crumbs on
      // the earth; grey limestone, the ridge walls' own family.
      'boulder:rock': paletteColor('karst.2'),
      'rock:rock': paletteColor('karst.2'),
      'slab:rock': paletteColor('karst.3'),
    },
    openScatter: {
      tree: 'cedar',
      // Cedars climb the slopes; the basin floor stays open for the fight.
      // Tel Marum: ~26 cedars on 1534 open tiles.
      treePlain: 0.008,
      treeFoothill: 0.035,
      boulderPlain: 0.015,
      boulderFoothill: 0.05,
      bush: 0.05,
      chipPlain: 0.12,
      chipFoothill: 0.2,
      chipCluster: 0.5,
      // No sand tufts: pale litter on this ground read as yellow patches.
      sandKeep: 0,
    },
    macroHue: [paletteColor('karst.0'), paletteColor('terracotta.2')],
    // GH-1402 S1: the ground beyond the map's edge (GH-3308: Umm Zeitoun IV first, then the other hill maps). Grey limestone and maquis (karst.1 and .2, scrub, olive) with terra rossa (terracotta.1 and .2, the dry and
    // moist soil of materials-and-palette.md section 2) in the hollows: the Upper Galilee mosaic the ground blend uses.
    backdropFloor: {
      ground: ['karst.1', 'karst.2', 'scrub.0', 'olive.1', 'olive.2', 'scrub.1'],
      patch: ['terracotta.1', 'terracotta.2'],
      patchShare: 0.45,
      // The lead's pick of 28 Dec 2026 (GH-3273): the first five tiles beyond the edge in the maps' own stony earth.
      join: { tone: 'dust.5', share: 0.85, tiles: 5 },
    },
  },
  // GH-871 P2: the wetland -- a Levantine valley in the early-spring flush,
  // rain and all (Free Play only). Spec 4.2 as revised by rev. 3: every value
  // below is a palette key resolved here, and nothing is a raw hex. The ramps
  // are the theme-only `fen`, `mud` and `overcast` (`basalt` is a TINT key
  // only, so it is deliberately absent from `paletteRamps`: naming it would
  // quantise the whole ground onto it). The wetland families (`oak`, `willow`,
  // `shrub`, `reed`, `wet_grass`) draw STAND-IN GLBs in P2 (plan R-1: cedar for
  // oak, the desert tree for willow, bush for shrub and reed, grass for
  // wet_grass), and take their own tint by key from `decorColors` below. The
  // silhouettes are wrong by design; P3 swaps the files, not these keys.
  // `tools/src/wetland-readability.test.ts` and `foliage-figure-ground.test.ts`
  // pin the tones against the KDF uniform.
  wetland: {
    open: paletteColor('fen.0'),
    cover: [paletteColor('fen.1'), paletteColor('scrub.1'), paletteColor('olive.3')],
    blocked: paletteColor('overcast.3'),
    underBuilding: paletteColor('shadow.0'),
    road: paletteColor('mud.1'),
    rut: paletteColor('mud.3'),
    rock: paletteColor('overcast.4'),
    rockLit: paletteColor('overcast.3'),
    earth: paletteColor('mud.2'),
    spoil: paletteColor('mud.3'),
    // mud.2, one ramp step up from the first cut's mud.3, whose lit mean read
    // near-black on screen; rut, spoil and trunk stay mud.3 (GH-871 P2 S-6).
    marsh: paletteColor('mud.2'),
    low: paletteColor('fen.1'),
    trunk: paletteColor('mud.3'),
    trunkLit: paletteColor('mud.2'),
    leafDark: paletteColor('olive.3'),
    leafMid: paletteColor('scrub.1'),
    leafLit: paletteColor('fen.0'),
    bladeLit: paletteColor('grass.3'),
    bladeShade: paletteColor('fen.1'),
    scatter: 'sward',
    groveFamily: 'oak',
    // Below 1, as for every crown that is wider than it is tall.
    crownRatio: 0.8,
    haze: paletteColor('overcast.1'),
    paletteRamps: ['fen', 'mud', 'overcast'],
    macroHue: [paletteColor('fen.0'), paletteColor('mud.2')],
    familyRemap: { grass: 'wet_grass', bush: 'shrub' },
    waterside: { tree: 'willow', p: 0.12, reach: 1 },
    // GH-871 P3, the art-numbers sheet 2.4: the round bale is a yard object (0.30), the culvert mouth a
    // roadside one (0.30), and the shared kinds keep their share at the sheet's lower weights. The
    // tractor wreck (0.15 roadside, 0.10 yard) joins when its Meshy model lands; its share is left out
    // of the weights below, so every other weight is the sheet's divided by 0.90 (yard) and 0.85 (roadside).
    propMix: {
      yard: [
        ['round_bale', 6],
        ['water_tank', 4],
        ['satellite_dish', 2],
        ['laundry_line', 4],
        ['tyre_pile', 2],
      ],
      roadside: [
        ['culvert_pipe', 6],
        ['jersey_barrier', 4],
        ['tyre_pile', 4],
        ['wrecked_car', 1],
        ['rebar', 2],
      ],
    },
    decorColors: {
      'oak:foliage': paletteColor('scrub.1'),
      'shrub:foliage': paletteColor('scrub.1'),
      'willow:foliage': paletteColor('fen.0'),
      'wet_grass:foliage': paletteColor('grass.3'),
      'reed:foliage': paletteColor('dust.5'),
      'oak:trunk': paletteColor('mud.2'),
      'willow:trunk': paletteColor('mud.2'),
      'shrub:trunk': paletteColor('mud.2'),
      'reed:trunk': paletteColor('scrub.1'),
      'boulder:rock': paletteColor('basalt.0'),
      'rock:rock': paletteColor('overcast.3'),
      'slab:rock': paletteColor('overcast.4'),
    },
    openScatter: {
      tree: 'oak',
      treePlain: 0.006,
      treeFoothill: 0.03,
      boulderPlain: 0.01,
      boulderFoothill: 0.03,
      bush: 0.04,
      chipPlain: 0.04,
      chipFoothill: 0.08,
      chipCluster: 0.3,
      sandKeep: 0,
    },
  },
};

/**
 * The `GroveFamily` a map's grove override names (`map.schema.json`'s
 * `grove`). Total, so a species added to the schema without a mesh family is
 * a compile error.
 */
/** GH-3389: the `grove` key of a map whose groves are worked orchards. With the land block, the calm ground lays tilled
 *  earth under them (`land-ground.ts`) and the clumped plants leave their floor bare (`renderer-options.ts`). */
export const ORCHARD_GROVE: GroveSpecies = 'olive';

export const GROVE_SPECIES_FAMILY: Record<GroveSpecies, GroveFamily> = {
  olive: 'tree',
  desert: 'desert_tree',
  cedar: 'cedar',
};

/**
 * The tones a map draws with: its theme's bundle, with the grove species
 * swapped when the map overrides it (GH-322 -- Umm Zeitoun keeps its olive
 * terraces inside the cedar highland). A map with no override gets the
 * theme's bundle BY IDENTITY, so every map before the override existed is
 * handed exactly the object it always was.
 */
export function terrainTonesFor(map: Pick<ParsedMap, 'terrain' | 'grove'> & Partial<Pick<ParsedMap, 'groundBlend' | 'land'>>): TerrainTones {
  const base = TERRAIN_THEMES[map.terrain];
  // GH-1226: a map that opts out of the ground blend is handed its theme without it (presentation only; the sim never sees it).
  const blended: TerrainTones = map.groundBlend === false && base.heightBlend !== undefined ? withoutHeightBlend(base) : base;
  // GH-3187: a map whose land block names a tree grows it where its theme grows its own.
  const theme = map.land?.trees === undefined ? blended : withLandTrees(blended, LAND_TREE_FAMILY[map.land.trees]);
  if (map.grove === null) return theme;
  const groveFamily = GROVE_SPECIES_FAMILY[map.grove];
  return groveFamily === theme.groveFamily ? theme : { ...theme, groveFamily };
}

/** The `GroveFamily` a map's `land.trees` names. Total, so a tree added to the land block without a mesh family is a
 *  compile error. */
export const LAND_TREE_FAMILY: Record<NonNullable<NonNullable<ParsedMap['land']>['trees']>, GroveFamily> = {
  olive: 'old_olive',
};

/**
 * What a land tree is drawn in, keyed `<family>:<role>` like a theme's own `decorColors`.
 *
 * The old olive: leaves on `olive.0`, the pale grey-green an olive's leaf shows the sun (its silver underside), and not
 * the highland's dark `scrub.1`: it is what tells an olive from every other tree at play zoom. Bark on `karst.2`, a
 * pale grey for the fluted trunk of an old tree: the theme's own trunk ramp is the orange-brown `dust`, and `karst` is
 * a ramp the highland already names (`paletteRamps`).
 */
export const LAND_TREE_COLORS: Record<GroveFamily, Readonly<Record<string, string>> | undefined> = {
  tree: undefined,
  desert_tree: undefined,
  cedar: undefined,
  oak: undefined,
  willow: undefined,
  old_olive: { 'old_olive:foliage': paletteColor('olive.0'), 'old_olive:trunk': paletteColor('karst.2') },
};

/**
 * `t` with `family` standing wherever the theme stands its own tree: on grove tiles (a map's own `grove` override still
 * wins, in `terrainTonesFor`) and on open ground. A new object: a map without `land.trees` never reaches this.
 */
function withLandTrees(t: TerrainTones, family: GroveFamily): TerrainTones {
  const colors = LAND_TREE_COLORS[family];
  return {
    ...t,
    groveFamily: family,
    ...(t.openScatter === undefined ? {} : { openScatter: { ...t.openScatter, tree: family } }),
    ...(colors === undefined ? {} : { decorColors: { ...t.decorColors, ...colors } }),
  };
}

function withoutHeightBlend(t: TerrainTones): TerrainTones {
  const rest: TerrainTones = { ...t };
  delete rest.heightBlend;
  return rest;
}

/**
 * The OPEN-GROUND albedo each theme draws, as the basename of a file in
 * `assets/textures/` -- a `.jpg` since 2026-09-07, encoded from the tracked
 * PNG source in `art/textures/` by `tools/textures/encode_ground_tiles.py`
 * (level load time, step 2) -- (and a key of `terrain/mesh.ts`'s `GROUND_ALBEDOS`,
 * which is where its mean colour and repeat scale live).
 *
 * A second table beside `TERRAIN_THEMES` rather than a field inside
 * `TerrainTones`, for the reason `TerrainTones` is what it is: that bundle is
 * COLOUR, resolved through `paletteColor` and consumed by pure builders in
 * `packages/render` that have no idea what a URL is. `main.ts` is what turns
 * this basename into a URL, because `BASE` and the `assets/` publicDir are
 * app facts.
 *
 * `Record<TerrainTheme, ...>` and not a partial one: a theme added to
 * `map.schema.json` and to `TERRAIN_THEMES` but not here is a compile error,
 * where a lookup with a fallback would have been a map that silently drew the
 * desert. Which is the defect this table exists to fix -- `wadi_halam_basin`
 * has been the only `green` map since Naharin was authored, and until
 * 2026-09-03 every renderer drew its river basin with `desert_sand_tile`.
 */
export const TERRAIN_GROUND_TEXTURE: Record<TerrainTheme, string> = {
  arid: 'desert_sand_tile',
  green: 'green_basin_tile',
  // GH-322's "V2": terra rossa between grey limestone chips.
  highland: 'highland_v2_tile',
  // GH-871 P3: the wetland's own sward image (no mud, 18 m), recoloured to
  // `fen.0` by the ratio form; its `GROUND_ALBEDOS` row is in `terrain/mesh.ts`.
  wetland: 'wetland_open_tile',
};

/** The four SLOT images every map's tiles sample -- rock ridge, scrub cover,
 *  grove floor, knoll scree -- as basenames in `assets/textures/`. Total, like
 *  `TERRAIN_GROUND_TEXTURE`, so a theme cannot fall back to another's. The
 *  three shipped themes name the same four files; the wetland has its own
 *  (GH-871 P3, with `wetland_open_tile` above: its five). */
export const TERRAIN_SLOT_TEXTURES: Record<
  TerrainTheme,
  { readonly rock: string; readonly scrub: string; readonly grove: string; readonly knoll: string }
> = {
  arid: { rock: 'rock_ground_tile', scrub: 'rough_scrub_tile', grove: 'orchard_floor_tile', knoll: 'knoll_scree_tile' },
  green: { rock: 'rock_ground_tile', scrub: 'rough_scrub_tile', grove: 'orchard_floor_tile', knoll: 'knoll_scree_tile' },
  highland: { rock: 'rock_ground_tile', scrub: 'rough_scrub_tile', grove: 'orchard_floor_tile', knoll: 'knoll_scree_tile' },
  wetland: { rock: 'basalt_rock_tile', scrub: 'wet_scrub_tile', grove: 'oak_litter_tile', knoll: 'basalt_scree_tile' },
};

/** The weather a theme draws under (GH-871 R-3). A seam, not a feature: P4's
 *  `rainLight` is its first reader. Total, `rain` for the wetland only. */
export const TERRAIN_WEATHER: Record<TerrainTheme, 'clear' | 'rain'> = {
  arid: 'clear',
  green: 'clear',
  highland: 'clear',
  wetland: 'rain',
};

/**
 * The wind a theme blows when its map does not say (GH-984 N1): `strength` multiplies every lean
 * (grass, reeds, shrubs, crowns, trunks, banners; `terrain/wind.ts`), `side` is the screen side it
 * blows toward and `skewDeg` turns that heading (at most 30 either way). Total over the themes, like
 * `TERRAIN_WEATHER` beside it. Every theme blows toward the screen's east with no skew, which is the
 * axis the crowns and the rain have always leaned along, so a map with no `wind` block of its own
 * changes by strength alone. Wetland is 1.0 because the rain's own wet variant (x2.2, gust 3.0) already
 * stacks on top of it. Presentation only: the sim never reads this.
 */
export const TERRAIN_WIND: Record<
  TerrainTheme,
  { readonly strength: number; readonly side: 'east' | 'west'; readonly skewDeg: number }
> = {
  arid: { strength: 1.0, side: 'east', skewDeg: 0 },
  green: { strength: 0.8, side: 'east', skewDeg: 0 },
  highland: { strength: 1.3, side: 'east', skewDeg: 0 },
  wetland: { strength: 1.0, side: 'east', skewDeg: 0 },
};
