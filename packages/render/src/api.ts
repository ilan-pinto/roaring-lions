/**
 * What `packages/app` is allowed to know about a renderer.
 *
 * Extracted so a second backend is possible. The surface is small for a
 * 5,000-line implementation -- twenty-two methods (four of them optional)
 * and thirteen properties (two optional), counted when `settleDead` was added --
 * and that smallness is the whole reason replacing the backend is tractable.
 *
 * Types only. No implementation, no import from three.
 *
 * It was extracted for a second backend, Pixi, which shipped beside three
 * until WP-A3.3 (2026-10-04). Pixi is deleted; the seam stays, because it is
 * still what keeps `app` off backend-only members (the compiler, not a grep).
 * Every "Pixi ignores it" / "`renderer.ts`" note below is history.
 */
import type { MissionEvent, SimEvent } from '@lions/sim';
import type { Camera } from './project';
import type { EmitterSpec } from './vfx';
import type { RenderQuality } from './quality';
import type { BackendInfo, GpuRequest } from './gpu';
import type { NodeDrawOptions } from './three/backend/node-draw-options';
// A type from a three-FREE module beside `lighting.ts` (it imports nothing),
// so this file still reaches neither backend's library.
import type { LightOverride, TimeOfDay } from './three/time-of-day';
import type { GradeJson } from './three/grade-maths';
import type { BackdropFloorTones, BackdropSpec } from './three/terrain/backdrop';
// Three-free too (`three/units/building-fit.ts` imports nothing).
import type { SupportAirPlan } from './three/support-air';
import type { BuildingFit } from './three/units/building-fit';
// A closed string union, no runtime (`prop-role.ts` imports only the palette).
import type { PropKind } from './three/terrain/prop-role';
// Three-free too (`three/units/kit-template-key.ts` imports nothing).
import type { KitTiers, KitTiersBySide } from './three/units/kit-template-key';

export type { LightOverride, TimeOfDay } from './three/time-of-day';
export type { BackdropFloorTones, BackdropSpec } from './three/terrain/backdrop';
export type { BuildingFit } from './three/units/building-fit';

/** How open ground is grained. Tones are data; mark shape is drawing code. */
export type TerrainScatter = 'stone' | 'sward';

/**
 * Every tone `drawTerrain` needs, already resolved to hex by the app.
 *
 * These used to be twelve `resolveColor('dust.3')` calls scattered through
 * `drawTerrain` and `drawCanopy`, which put "what does this region look like"
 * inside the engine. The app owns the palette; the renderer owns the marks.
 */
export interface TerrainTones {
  open: string;
  cover: [string, string, string];
  blocked: string;
  underBuilding: string;
  road: string;
  rut: string;
  rock: string;
  rockLit: string;
  earth: string;
  /** The sparse low plant on open ground: dry bush, or tussock. */
  low: string;
  trunk: string;
  trunkLit: string;
  leafDark: string;
  leafMid: string;
  leafLit: string;
  /** The blade tick used by the `sward` scatter — distinct from canopy tones. */
  bladeLit: string;
  bladeShade: string;
  /** Freshly turned earth: the tunnel dig's surface spoil trail. */
  spoil: string;
  /** Crown aspect: olive is wide and squat (0.52), poplar is tall (0.95). */
  crownRatio: number;
  scatter: TerrainScatter;
  /**
   * Which mesh family a GROVE tile draws on the three.js backend -- the mesh
   * counterpart of `crownRatio` above, which says the same thing about the
   * canopy Pixi paints.
   *
   * Added 2026-09-07 on the project lead's judgement: *"using olive tree does
   * not fit the desert terrain."* He was right, and the reason is that
   * `map.schema.json` defaults `terrain` to `arid`, so the two supplied olive
   * sources -- the only tree in `art/blend/`, censused that day -- stood on
   * every desert map in the game (Beit Sahwan 83 grove tiles, Qarn Hadid 96,
   * Tel Marum I 60, Umm Zeitoun 31-67, the orchard showcase 440) and only
   * Wadi Halam, the one `green` map, was ever the basin they belong in.
   * `desert_tree` is the same `Meshy_AI_shrub_desert_var{1,3}` source the
   * `bush` family already ships, exported at tree height instead of 0.90 m:
   * an open, thin-stemmed crown that reads as acacia or tamarisk.
   *
   * Read only by `three/terrain/decor-place.ts`. Pixi paints its canopy from
   * `leaf*`/`crownRatio` and has no mesh path to switch.
   */
  groveFamily: GroveFamily;
  /**
   * The theme's haze tone (N-18): the dust the air carries at distance --
   * `dust.0` arid, `limestone.1` green. Read by the three.js backend's haze
   * when a preset names no haze key of its own (`time-of-day.ts`'s
   * `hazeKey: null`). Pixi ignores it.
   */
  haze: string;
  // -- GH-322, the Sur highland. Every field below is OPTIONAL and its
  // absence is exactly the behaviour before it existed, so `arid` and
  // `green` declare none of them and draw byte-for-byte as they did
  // (`packages/app/src/terrain-defaults.test.ts` pins that on every
  // non-highland map). All four are read by the three.js backend only.
  /**
   * Theme-only palette ramps this theme's terrain quantises onto, on top of
   * the shared palette (`terrain/tones.ts` `quantisePalette`). A ramp marked
   * `theme_only` in `data/palette.json` is invisible to every theme that
   * does not name it here -- which is what lets a biome add colours without
   * moving a tile on any other map. Absent: the shared palette alone.
   */
  paletteRamps?: readonly string[];
  /**
   * Per-family decor tints, keyed `<family>:<role>` (e.g. `cedar:foliage`),
   * each an already-resolved hex. A keyed family's instances in that role's
   * batch draw this tone instead of the role's ramp tone, through
   * `BatchedMesh.setColorAt` -- +0 draw calls. Absent or empty: every
   * family draws its role's ramp tone and no instance colour is set at all.
   */
  decorColors?: Readonly<Record<string, string>>;
  /**
   * Extra decor scattered over plain open ground: trees, outcrop boulders,
   * bushes and stone chips, denser near relief. Absent: open ground carries
   * only the clustered grass and sand tufts.
   */
  openScatter?: OpenScatter;
  /**
   * GH-3187: plants in clumps (a map's `land.plants: "clumps"`), handed to the terrain builders as `TerrainInput.clumps`.
   * Absent on every map without that key. `treeClear` is the map's keep-clear mask for the clumps' tree groups, one byte a
   * tile (`TerrainInput.treeClear`); the app makes it from the map's markers, zones, authored positions and lanes.
   */
  clumps?: true;
  treeClear?: Uint8Array;
  /**
   * GH-3187: cliffs cut into blocks (a map's `land.cliffs: "blocks"`), handed to the terrain builders as
   * `TerrainInput.cliffs`. Absent on every map without that key.
   */
  cliffs?: true;
  /**
   * GH-3389: the cut cliffs are a wind-worn sandstone bank and not jointed limestone (a map's `land.cliffs: "worn"`, which
   * sets `cliffs` too): `TerrainInput.cliffsWorn`. Absent on every other map.
   */
  cliffsWorn?: true;
  /**
   * GH-3187: how much the cut cliffs' outline curves (a map's `land.outline`), handed to the terrain builders as
   * `TerrainInput.cliffsRound`. Absent: it follows the tiles.
   */
  cliffsRound?: 'gentle' | 'strong' | 'swept';
  /**
   * GH-3389: every cliff tile is drawn one level over its own ground (a map's `land.level_rock: "stands"`), so rock lying level
   * with the ground beside it is cut as well (`terrain/crown.ts` `drawnRidges`). Absent: it is a slab flush with the ground.
   */
  levelRockStands?: true;
  /**
   * GH-3187: how much of a land block's small growth is drawn, by the player's preset (the app's `landTonesFor`). Absent on
   * High and on every map without a block: everything. `medium`: one bush of each group of scrub at a wall's foot. `low`:
   * no scrub at a wall's foot and nothing on the rims of the cut rock. Handed on as `TerrainInput.landDetail`.
   */
  landDetail?: 'medium' | 'low';
  /**
   * GH-3187: how hard the OPEN ground's image is driven, as a share of that image's own gain (`GROUND_ALBEDOS`): 1 is the
   * image as made, 0 is the flat tone. Absent is 1. It multiplies the one strength the ground program already has for the
   * slot (`uSandStrength`), so it adds no program and no per-frame cost, and it cannot move the ground's average colour.
   * The app sets it where a land block's calm colours are drawn on today's ground program (the Low preset): today's
   * highland image at full strength under those colours read as cobbled paving. No other slot is touched.
   */
  openGrain?: number;
  /**
   * GH-3187: the same share for the ROCK image (`uRockStrength`), which a rock top and a cliff's face both draw. Absent is
   * 1. The app sets it with `openGrain`, for the same reason: on today's ground program a cut cliff's flat top showed the
   * highland rock image at full strength, and its stones read as laid flagstones.
   */
  rockGrain?: number;
  /**
   * GH-3187: calm ground (a map's `land.ground: "calm"`); only the app's `land-ground.ts` sets these three.
   * `landform`: the land field (`terrain/land-field.ts`) lays the ground out. Loose stone lies in gravel only (a cliff's
   * foot, a few patches) and the plain between is bare, a rock top holds low shrubs where the field puts earth in its joints,
   * and a terrain2 ground with `soilSoft` reads the field: the theme's `earth` at the foot of a cliff and in a pass, and in
   * the joints near a rock top's edge. Handed to the builders as `TerrainInput.landform`.
   * `calmScatter`: the open ground's stone flecks at half their number, in these two tones only (`[darker, lighter]`, each
   * one palette step from the ground), cut as irregular chips, with no highlight and no bush mark.
   * `soilSoft`: a terrain2 ground fades the soil patch's TONE over the macro field's own band and not on the height-cut edge.
   */
  landform?: true;
  /**
   * GH-3389 (the olive basin): the land field lays tilled earth under a grove and a little past its edge, and the ground
   * draws a grove tile as open ground under it (`TerrainInput.landOrchard`). Only the app's `land-ground.ts` sets it, on a
   * map with the land ground whose own `grove` key is the olive, and only where the land program is drawn.
   */
  landOrchard?: true;
  /**
   * GH-3389: the map's groves are worked orchards, so no wild shrub grows on their tilled floor: a grove tile whose tree
   * is left out draws its low shrub only beside a road or a building, and an open tile beside a grove draws no bush
   * (`TerrainInput.landTilled`). Only the app's `landTonesFor` sets it, with `clumps`, on a map whose own `grove` key is
   * the olive, and on every preset: it is what holds such a map to a fifth more objects than it draws without the block.
   */
  landTilled?: true;
  /**
   * GH-3325 (the coastal plain's ground, `land.ground: "coast"`); only the app's `land-ground.ts` sets these four.
   * `landFields`: the land field lays out field soil in patches and dust near buildings (`TerrainInput.landFields`), today's
   * trees stay where they stand, and the map's own edge takes the open ground's tone. `earthStrength`: how much of the
   * `earth` tone the land program mixes over open ground at the field's strongest (default `LAND_EARTH_TONE`). `landDust` and
   * `landDustStrength`: the dust's tone (a resolved colour) and its share at a wall.
   */
  landFields?: true;
  /** GH-3394 (`land.ground: "gravel"` or `"salt"`): the two layers above lie on the map's low ground (`TerrainInput.lowGround`):
   *  `earth` is the soil line along the banks or the crust, `calmScatter` the bars' stones or (its second) the crust's cracks, `landDust` the bed or the damp rim. */
  lowGround?: 'gravel' | 'salt';
  /**
   * GH-3392 (`land.ground: "pasture"`): limestone shows through the grass. The land field's fourth byte says where
   * (`terrain/pasture.ts`), and its second is the damp hollows, drawn in `landDust`. `landRock` and `landRockStrength`: the
   * stone's tone and its share; `landJoint` and `landJointStrength`: the earth in the stone's own cracks. Only the app's
   * `land-ground.ts` sets these.
   */
  pasture?: true;
  landRock?: string;
  landRockStrength?: number;
  landJoint?: string;
  landJointStrength?: number;
  earthStrength?: number;
  landDust?: string;
  landDustStrength?: number;
  /** GH-3325: the ground program in use does not read the land field (Low, `&terrain2=0`), so the ground build lays its soil
   *  and dust into the vertex colours (`TerrainInput.landBake`). Only `land-ground.ts` sets it, and never beside a land
   *  program, which would draw both twice. */
  landBake?: true;
  calmScatter?: readonly [string, string];
  /** GH-3389: the worn paths' tone (a resolved colour) on this ground, in place of the decal table's own (`DECAL_PALETTE_KEYS.wear`,
   *  or the wet table's in rain). Only `land-ground.ts` sets it, on calm ground; without it a path is drawn as ever. */
  wear?: string;
  soilSoft?: true;
  /**
   * The ground macro field's two hue targets, `[bright, dark]`, as resolved
   * hexes. Absent: `limestone.2` / `dust.1`, the desert's pair, which every
   * theme used before this field existed.
   */
  macroHue?: readonly [string, string];
  // -- GH-871, the wetland. The three fields below are OPTIONAL and their
  // absence is exactly the behaviour before they existed (G-3), so no
  // shipped theme declares them yet. Read by the three.js backend only.
  /**
   * Which family a theme draws in place of the shared grass tuft and the
   * shared bush: `grass` -> `wet_grass`, `bush` -> `shrub`. Applied where
   * decor is placed, so a remapped tile is a tile of the target family and
   * no other. Absent, or a key absent from it: that family draws as itself.
   */
  familyRemap?: { readonly grass?: 'wet_grass'; readonly bush?: 'shrub' };
  /**
   * A tree that stands at the water's edge: on a plain open tile within
   * `reach` tiles of water, a roll of `p` places `tree`. Absent: no
   * waterside tree, and open ground carries only what `openScatter` names.
   */
  waterside?: { readonly tree: GroveFamily; readonly p: number; readonly reach: number };
  /**
   * The theme's own weighted prop mixes, `[kind, weight]` each (GH-871 P3): what a yard tile and a
   * roadside tile place. Absent: `prop-place.ts`'s shared `YARD_MIX` / `ROADSIDE_MIX`, exactly as
   * before the field existed, so no shipped theme declares it. The wetland names the round bale
   * (a yard object) and the culvert mouth (a roadside one) beside the shared kinds.
   */
  propMix?: {
    readonly yard: readonly (readonly [PropKind, number])[];
    readonly roadside: readonly (readonly [PropKind, number])[];
  };
  /**
   * The resolved hex of the theme's marsh tone, the colour a `~` mud tile
   * draws on the ground. Absent: the shared ground tone, unchanged.
   */
  marsh?: string;
  /**
   * GH-1167: the 3D grass field's colour keys, resolved to hex by the app (`paletteColor`, as `decorColors`). Its presence is what
   * a NODE boot keys the field on (design 2026-11-11, section 3.1): only the `green` theme sets it, never a map id. The legacy
   * path never reads it (pin P4, `tools/src/grass_legacy_scene.test.ts`). Absent: no field.
   */
  grassField?: GrassFieldTones;
  /**
   * GH-1226: the height and slope ground blend a NODE boot keys on (design 2026-11-12, section 3.3): only `highland` and `arid` set
   * it, and a map with `ground_blend: false` is handed the theme without it. The legacy path never reads it (pin L3). Absent: today's ground.
   */
  heightBlend?: HeightBlendTones;
  /**
   * GH-1402 S1: the colour of the ground beyond the map's edge on a map with a `backdrop` block -- palette keys
   * (`three/terrain/backdrop.ts`'s `BackdropFloorTones`), chosen per theme, never per map id. Absent: the pasture the lead
   * approved on Wadi Halam IV (`PASTURE_FLOOR`), byte for byte. Presentation only; read by the three.js backdrop alone.
   */
  backdropFloor?: BackdropFloorTones;
}

/** `TerrainTones.heightBlend`: resolved hexes and the amplitudes (design 2026-11-12, section 2.2). `joint` and `aJ` are absent together: arid has no joints. */
export interface HeightBlendTones {
  readonly rock: string;
  readonly joint?: string;
  readonly hollow: string;
  readonly aR: number;
  readonly aJ?: number;
  readonly aH: number;
  readonly kH: number;
  /** The slope exposure band in degrees (`smoothstep(loDeg, hiDeg, slope)`); absent is the default 10 to 22. Arid carries 8 to 26 (GH-1226 tuning). */
  readonly slope?: { readonly loDeg: number; readonly hiDeg: number };
}

/** `TerrainTones.grassField`: design 2026-11-11, section 2.1, Colour keys (the shape of `terrain/grass-blade.ts`'s `GrassColours`). */
export interface GrassFieldTones {
  /** Root and lower blade, `grass.4`. */
  readonly root: string;
  /** The three tips: `grass.3`, `grass.2`, `grass.1`. */
  readonly tip3: string;
  readonly tip2: string;
  readonly tip1: string;
  /** Last year's straw: root `dust.3`, tip `limestone.3`. */
  readonly strawRoot: string;
  readonly strawTip: string;
}

/**
 * Open-ground decor beyond the grass and sand tufts (GH-322). Each tile of
 * plain open ground rolls once on its own hash stream; the first band the
 * roll falls in places that family -- tree, then boulder, then bush, then
 * chip -- so the probabilities add rather than compete. "Foothill" is a tile
 * within two tiles of a ridge, a knoll or any higher ground: cedars climb
 * the slopes and scree gathers below them while the basin floor stays open.
 * No object lands within a tile of a road or a building.
 */
export interface OpenScatter {
  /** The species a tree roll places -- independent of the grove-tile species,
   *  so a map can keep its olive groves and still grow cedars on the hill. */
  readonly tree: GroveFamily;
  readonly treePlain: number;
  readonly treeFoothill: number;
  readonly boulderPlain: number;
  readonly boulderFoothill: number;
  readonly bush: number;
  readonly chipPlain: number;
  readonly chipFoothill: number;
  /** Chance a foothill chip also gathers 2-4 more stones within 0.9 tile. */
  readonly chipCluster: number;
  /** Fraction of the clustered sand tufts kept: 1 keeps every one, 0 none. */
  readonly sandKeep: number;
}

/**
 * The grove species a theme or a map can choose between, and the whole of
 * the `DecorFamily` union that is about trees. Authored here rather than in
 * `three/terrain/decor-place.ts` so `TerrainTones` -- which every backend
 * reads -- does not depend on a three-only module; `DecorFamily` imports it
 * back, so the two cannot drift. `cedar` is the Sur highland's Cedrus libani
 * (GH-322). `old_olive` is the old olive of those hills (GH-3187): a map's
 * `land.trees: "olive"` draws it in the cedar's place, 5 m tall
 * under a crown 5 m across. It is not `tree`, the small grove olive a map's
 * `grove: "olive"` plants on its `o` tiles.
 */
export type GroveFamily = 'tree' | 'desert_tree' | 'cedar' | 'oak' | 'willow' | 'old_olive';

/**
 * The ring(s) under an armed fire-support cursor (GH-113, S-F Task 1). `x`/`y`
 * the ground point the click would land on, `radius` the outer footprint in
 * tiles. `kind` picks the ring style and defaults to `strike` (one `vfx.fire`
 * ring, the original); `barrage` adds an inner `vfx.ember` ring at `scatter`
 * tiles (where its rounds land, inside the splash that `radius` reaches);
 * `smoke` is one `limestone.0` ring. `scatter` is read only for `barrage`.
 */
export interface AimFootprint {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly kind?: 'strike' | 'barrage' | 'smoke';
  readonly scatter?: number;
}

/**
 * Field works (#277): the footprint pad under an armed works key, in tiles,
 * top-left anchored. `valid` false tints it `team.hostile` at hover strength.
 */
export interface PlacementPreview {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly valid: boolean;
  /** GH-73 (B2): a barrier run, drawn tile by tile, each tile tinted by its own `valid` (the pad's `valid` then says
   *  whether any of it would be laid). Absent for a footprint work, which draws as one `w` x `h` pad. */
  readonly tiles?: readonly { readonly x: number; readonly y: number; readonly valid: boolean }[];
}

/** Field works (#277): one aura ring, centre and radius in tiles. `dotted` is
 *  the intel centre's tunnel ring. */
export interface AuraRingView {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly style: 'dashed' | 'dotted';
}

/**
 * One of side 0's supply routes for the world (S-F F2 C3): the convoy's, or a
 * held income zone's. `tiles` are tile indices `y * width + x` in order, from
 * the zone (or the entry) to the rear; `cutSpan` is the cut stretch as an
 * inclusive `[first, last]` pair of indices INTO `tiles`, or null when the
 * line is open. The app copies both out of the runtime's reused storage
 * (`ui/income-view.ts`), so a backend may keep the arrays it is handed.
 */
export interface SupplyRouteView {
  readonly tiles: ArrayLike<number>;
  readonly cutSpan: readonly [number, number] | null;
}

/**
 * One camp's rally point for the world (F4, the lead's R3 ruling, 18 Oct): a
 * solid line from the camp exit (`from`) to the point (`to`), in tiles, with
 * the order marker standing at the point -- the move order's own look, held
 * rather than timed. The app writes these only on demand (a row pinned,
 * hovered or focused, Set rally armed, or a few seconds after a rally is set).
 */
export interface RallyMarkView {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
}

export interface RendererOptions {
  background: string;
  /** Team marker colours by side index (0 player, 1 hostile, 2 civilian). */
  teamColors: [string, string, string];
  /** The sim side the person at this screen commands (network design §5.1).
   *  Absent means 0, which is single-player and every campaign mission. */
  viewerSide?: 0 | 1;
  /** True in a versus room (network design §5.1), where fog is private to
   *  this seat: a click cannot pick a unit the fog hides, a selected hostile
   *  draws no route or range envelope, and hostile fire with neither end in
   *  sight draws no tracer, round, flash or smoke. Absent is single-player,
   *  which keeps every one of those exactly as before -- deliberately not
   *  inferred from `viewerSide`, which the app sets to 0 in single-player
   *  too, and whose 0 must stay byte-identical to a build without it. */
  versus?: boolean;
  /** Vehicle hull colours by side index. */
  hullColors: [string, string, string];
  /** Infantry/soft-unit colours by side index — a lighter tone of the same
   *  faction ramp, so foot troops read apart from armour at gameplay zoom. */
  infantryColors: [string, string, string];
  /** Control-group colours, indexed by slot 1-9 minus one. Colours the group
   *  badge and the selection ring, so a group reads as a group on the field
   *  and not merely as "something is selected". */
  groupColors: string[];
  /** Terrain tones and grain for this map's theme. */
  terrainTones: TerrainTones;
  tracerColors: [string, string];
  /**
   * The ARCING round's own pair, by side -- a mortar bomb or a Grad rocket
   * in flight (GH-149).
   *
   * Separate from `tracerColors` because a bomb is not a bullet and the
   * project lead asked for it explicitly: the round used to be drawn from
   * `tracerColors` and so came out `vfx.tracer` green for the player, which
   * reads as a very slow tracer rather than as ordnance. `vfx.fire` /
   * `vfx.ember` is the pair. Note the HOSTILE entry is `vfx.ember` in both
   * pairs, so only the player's own indirect fire changes colour; the two
   * pairs are still distinguishable per side, which is the property that
   * matters on screen.
   *
   * Read only by the three.js backend's `ShellBatch`. `renderer.ts` (Pixi)
   * ignores it, like every other three-only VFX field -- VFX owe Pixi no
   * parity since 2026-08-30.
   */
  shellColors: [string, string];
  flashColor: string;
  nearMissColor: string;
  interceptColor: string;
  /** Resolve a palette key from structure data (e.g. "limestone.4") to hex. */
  resolveColor?: (paletteKey: string) => string;
  /**
   * URL of the OPEN-GROUND albedo tile.
   *
   * Chosen by the map's own `terrain` theme, exactly the way `terrainTones`
   * above is: `assets/textures/desert_sand_tile.jpg` for `arid` (a JPEG since
   * 2026-09-07; the tracked PNG source is `art/textures/`, see
   * `tools/textures/encode_ground_tiles.py`),
   * `green_basin_tile.jpg` for `green`. Before 2026-09-03 it was the sand
   * unconditionally, so `wadi_halam_basin` -- the only green map, the whole
   * Naharin arc, the only map with a mosque -- drew a river basin as desert.
   *
   * Read only by the three.js backend, and only by the open ground
   * (`terrain/mesh.ts`'s `GroundMaterial`). `renderer.ts` (Pixi)
   * ignores it, like every other three-only field here -- see `shellColors`
   * above for the same shape and the same reason. Optional and fail-soft: if
   * it is absent, or the fetch fails, the ground draws as the flat palette
   * tone it always did and warns by name. A missing texture must not cost the
   * player a map.
   *
   * The file's BASENAME is significant: the renderer looks the image's mean
   * colour and repeat scale up in `GROUND_ALBEDOS` by it, and refuses to bind
   * one the table does not name rather than dividing by a number nobody
   * measured. Same for all four fields below.
   */
  groundTextureUrl?: string;
  /**
   * URL of the `^` rock-ridge albedo tile --
   * `assets/textures/rock_ground_tile.jpg`. Same contract as
   * `groundTextureUrl` above in every respect: three-only, read only by
   * `GroundMaterial`, optional, and fail-soft.
   */
  rockTextureUrl?: string;
  /**
   * URL of the cover-tile albedo -- `assets/textures/rough_scrub_tile.jpg`.
   * Same contract. One image for all three tiers; how strongly each tier
   * takes it is the renderer's own `SCRUB_TIER_STRENGTH`.
   */
  scrubTextureUrl?: string;
  /**
   * URL of the `o` olive-grove floor albedo --
   * `assets/textures/orchard_floor_tile.jpg`. Same contract. The trees
   * themselves are unaffected: they are palette-only geometry and stay so.
   */
  groveTextureUrl?: string;
  /**
   * URL of the `n` rocky-knoll albedo -- `assets/textures/knoll_scree_tile.jpg`.
   * Same contract. The four stone blobs the renderer already scatters on a
   * knoll tile are unaffected: they are palette-only geometry and stay so,
   * and this is the broken-stone bed they sit on.
   */
  knollTextureUrl?: string;
  /**
   * URLs of the two flipbook atlases (Defilade T4, `three/units/flipbook-fx.ts`)
   * -- `assets/textures/vfx/flipbook_fire.png` and `flipbook_smoke.png`.
   * Three-only, fetched once in `init()`, optional and fail-soft: without
   * both, fireballs and billowing smoke simply draw nothing.
   */
  flipbookFireUrl?: string;
  flipbookSmokeUrl?: string;
  /**
   * GH-1096 S1: URL of the Roaring Lion insignia's distance field -- `assets/textures/insignia/roaring_lion_sdf.png` (data, loaded
   * `NoColorSpace`). Three-only, fetched once in `init()`, optional and fail-soft: without it (or if it fails, with a
   * `console.error` naming the file) a KDF hull draws exactly as it did, with no insignia.
   */
  insigniaSdfUrl?: string;
  /**
   * Directory the Draco decoder is fetched from -- `${BASE}draco/`, ending in
   * a slash. Three-only, read once at construction and handed to
   * `three/units/gltf-loader.ts`.
   *
   * NOT optional in practice even though the type says so: every shipped mesh
   * carries `KHR_draco_mesh_compression` since 2026-09-08, and a `GLTFLoader`
   * with no decoder throws on the first one rather than degrading. It is
   * typed optional for the same reason every other URL here is -- Pixi
   * ignores it, and a test constructing a renderer that loads no mesh needs
   * no decoder. `packages/render` cannot compute it: `BASE` is `/` locally
   * and `/roaring-lions/` on Pages, and that is an app fact.
   */
  dracoDecoderPath?: string;
  /**
   * The player's video-quality preset (`./quality.ts`), translated from
   * `packages/app/src/settings.ts`'s `Quality` by `QUALITY_PRESETS`.
   *
   * Three-only, like `shellColors` and the texture URLs above: `PixiRenderer`
   * has no AO pass, no SMAA pass and no shadow map to size, so it ignores
   * this field entirely. Optional so a test that constructs a renderer with
   * no opinion on quality -- most of the nine `ThreeRenderer*.test.ts` fakes
   * -- keeps building today's frame; `ThreeRenderer` itself falls back to
   * `QUALITY_PRESETS.high` when this is absent, which is the same frame the
   * renderer built before the preset existed.
   */
  quality?: RenderQuality;
  /**
   * GH-871: the weather a mission draws under. P4's `rainLight` reads it; in
   * P2 nothing does. Absent means `clear`. Three-only.
   */
  weather?: 'clear' | 'rain';
  /**
   * SPIKE (terrain realism, lead-approved 22 Nov 2026): hex-tile the ground's five albedo slots so their repeat stops reading as a
   * grid (`three/terrain/anti-tile.ts`). Set ONLY by the app's sandbox flag `&antitile` (`antitile-flag.ts`); a mission never
   * sets it. Absent or false is today's ground program, byte for byte. Presentation only. Three-only.
   */
  antiTile?: boolean;
  /**
   * SPIKE (`&terrain2`, 22 Nov 2026): the CC0 ground with real height, the height-aware blend and the dry-soil open material
   * (`three/terrain/terrain2.ts`), plus the hex tiling. Set ONLY by the app's sandbox flag; absent is today's ground program,
   * byte for byte. Presentation only. Three-only.
   */
  terrain2?: boolean;
  /** SPIKE (`&terrain2`): the soil slot's image (a `T2_ALBEDOS` basename); read only on a terrain2 ground. */
  soilTextureUrl?: string;
  /** SPIKE round 3: the open ground's mottle and height image (a `T2_ALBEDOS` basename, `T2_MOTTLE`); terrain2 only. */
  mottleTextureUrl?: string;
  /** SPIKE round 3: added to the macro value before the soil mask (more soil when positive); terrain2 only. Absent is 0. */
  terrain2SoilBias?: number;
  /**
   * GH-984 N1: the wind a mission draws under -- the map's `wind` block, else its theme's
   * `TERRAIN_WIND`. `strength` 0..2 scales every lean; `side` is the screen side it blows toward and
   * `skewDeg` (clamped to +-30) turns that heading. Presentation only: the sim never reads it.
   * Absent is strength 1 toward the screen's east, which is the sway the game always had.
   * Reduced motion ignores all of it and plays today's sway. Three-only.
   */
  wind?: { readonly strength: number; readonly side: 'east' | 'west'; readonly skewDeg: number };
  /**
   * GH-469: the drawing buffer's pixel ratio is `min(devicePixelRatio, this)`
   * -- `PIXEL_RATIO_CAP` (2) when absent. Three-only. The menu's backdrop
   * passes a lower one: every full-screen target scales with its square.
   */
  maxPixelRatio?: number;
  /**
   * GH-469: GLB textures are decoded no larger than this per edge
   * (`three/units/texture-cap.ts`); absent leaves them as shipped. Three-only;
   * the menu's backdrop sets it, a mission never does.
   */
  maxTextureSize?: number;
  /**
   * Stamp the ground-mark showcase (`three/decal-showcase.ts`, D4) around
   * this tile once the terrain has been built: craters, scorch, oil, rubble,
   * tread and tyre, three sizes each, on a flat, a sloped and a road site
   * where the map has them.
   *
   * Three-only and sandbox-only (R-16). `PixiRenderer` ignores it, like
   * `shellColors`; the app sets it from the sandbox's friendly anchor under
   * `&decals` and never on a mission, whose ground must remember only its
   * own battle. An option rather than a `Renderer` method, so `app` gains no
   * reach into a backend-only member. The marks go through the same entry a
   * real kill or impact uses and are dated sim time 0, so a capture pinned to
   * a tick sees them identically every run.
   */
  decalShowcase?: { readonly x: number; readonly y: number };
  /**
   * GH-1197 P5: stamp the settled-rubble showcase around this tile once the terrain is built: two finished collapses
   * (a 3x3 limestone house and a 2x2 dust shed), each its rubble decal and its chunks AT REST, on the decal showcase's
   * own road and flat sites (anchored clear of the force the same way). Dated sim time 0, so a capture before the 90 s
   * fade sees them identically every run. Three-only and sandbox-only, under `&rubble`, never on a mission: the
   * witness of the gated `rubble` scenario.
   */
  rubbleShowcase?: { readonly x: number; readonly y: number };
  /**
   * GH-1223 slice 1: the ragdoll showcase around this tile, the witness of the gated `ragdoll` scenario. Two
   * `inf_squad` teams on the decal showcase's flat site (anchored clear of the force the same way), killed by no sim
   * event at all -- renderer-only figures dying at sim time 0 (settled by tick 300) and at 14.6 s (mid-fall at tick
   * 300, 15 s). Every input is hashed or dated on the sim clock, so a capture at a tick sees them identically every
   * run. Three-only and sandbox-only, under `&ragdoll` (which also raises the ragdoll cap to
   * `RAGDOLL_SHOWCASE_CAP`), never on a mission.
   */
  ragdollShowcase?: { readonly x: number; readonly y: number };
  /**
   * Pass C2/C4 (P5): the player's reduced-motion preference, asked live (a
   * settings change mid-mission takes effect at once). Absent reads as
   * "full motion". On, there is no camera shake and no hit-stop (GH-3312), no
   * rain and no ripples, no wind beyond the old sway (bent grass leans but
   * does not spring back), no clods from a vehicle, no puffs or fire from a
   * knocked-out gun, no pulse on the wound ring, and no flinch of a suppressed
   * or pinned infantryman at a round landing near him.
   */
  reducedMotion?: () => boolean;
  /**
   * The light this map is lit by (`three/time-of-day.ts`, N-20): `dawn`,
   * `day` or `dusk`, and `night` resolves to `dusk` (D10). Absent is `day`,
   * which is today's frame to the bit.
   *
   * Three-only: `PixiRenderer` has no lights and ignores it, like
   * `shellColors`.
   */
  timeOfDay?: TimeOfDay;
  /**
   * PROTOTYPE (Wadi Halam look): the map's `backdrop` block -- valley walls
   * beyond the map edge (`three/terrain/backdrop.ts`), drawn instead of the
   * flat skirt. Absent is today's skirt, to the bit. Never read by the sim.
   */
  backdrop?: BackdropSpec;
  /**
   * PA-24: a mission's own lift on top of its `timeOfDay` preset (the
   * mission JSON's optional `map.light`). `fill` replaces the hemisphere
   * intensity, `shadow` is the sun's `shadow.intensity` (1 = full). Absent
   * is the preset unchanged, to the bit. First Light is the only author.
   */
  lightOverride?: LightOverride;
  /**
   * Look uplift L1 (GH-943): the scene's sky environment (a PMREM built from the
   * time-of-day palette keys), handed per material class
   * (`three/environment-classes.ts`), with the hemisphere set per preset to match
   * and the unit metal cap lifted from 0.45 to 0.7. **ON by default**; only an
   * explicit `false` draws the pre-L1 frame (the app's `&envlight=0` debug
   * switch, an A/B tool). Three-only. Presentation only: nothing here is read by
   * the sim.
   */
  environmentLight?: boolean;
  /**
   * GH-1403: the DUSK FIGURE READ (`three/dusk-read.ts`): at dusk, every infantry figure's albedo is lifted before lighting
   * so a pinned squad's huddle and a side's uniform read at gameplay zoom. Applies only when `timeOfDay` resolves to dusk
   * and it is not raining (rain has its own read). **OFF by default**: absent or false is today's frame, to the bit (the
   * surface table is the shipped object). The app sets it from `&duskread` (`dusk-read-flag.ts`). Three-only.
   * Presentation only: nothing here is read by the sim.
   */
  duskRead?: boolean;
  /**
   * GH-1403 (the lead's ruling of 20 Nov 2026, option B): the faint TEAM ring under every unselected unit is brighter at
   * dusk, its team colour x `HDR_GAINS.duskTeamRing` (`three/units/hdr-gains.ts`); size, width, alpha and zoom scaling are
   * untouched. **ON by default at dusk**; only an explicit `false` draws today's ring (the app's `&duskring=0`, an A/B
   * switch). On any other light the gain is exactly 1 and the ring's colour path is today's, to the bit. Three-only.
   * Presentation only: nothing here is read by the sim.
   */
  duskTeamRing?: boolean;
  /**
   * GH-943 WebGPU-primary migration, P0: which renderer draws. `legacy` (and absent) is today's WebGLRenderer plus
   * EffectComposer, to the bit. `webgpu` / `webgl2` / `auto` draw through three's WebGPURenderer on its WebGPU or its own WebGL2
   * backend (`three/backend/node-backend.ts`, a second dynamic import); P0 draws the bare scene pass there, and the rest of the
   * look arrives P1-P5. The app reads it from `&gpu=` (sandbox only until P7). `backendInfo()` says what actually draws.
   * Three-only. Presentation only: nothing here is read by the sim.
   */
  gpu?: GpuRequest;
  /**
   * GH-943 P3 (T13, GH-1152): build the node renderer with timestamp queries, so the probe page can read the frame's GPU time. Read
   * ONLY on a node boot (`initNodeBackend`); a legacy boot never reads it. Default off: the queries cost CPU per pass. Tools only.
   */
  timestamps?: boolean;
  /**
   * GH-943 P3 (T14b, GH-1152): the node renderer's draw-submission switches (`three/backend/node-draw.ts`), each one on its own so a
   * single Metal hold can read it on and off. Absent fields take the shipped defaults (`NODE_DRAW_DEFAULTS`): `refreshPolicy:
   * 'parked'` (F2, lead ruling D3), `matrixWalk: 'once'` (F8), `uploads: 'versioned'` (PR 1205). Read ONLY on a node boot
   * (`initNodeBackend`); a legacy boot never reads it. Tools only: the measurement pages pass a non-default value on a named arm.
   */
  nodeDraw?: NodeDrawOptions;
  /**
   * Look uplift L2 (GH-943): a colour grade, folded into the output pass between the tone map and the
   * vignette (`three/output-grade.ts`, maths in `three/grade-maths.ts`). `json` is a `data/grades/<id>.json`
   * file; `strength` scales every deviation from identity (1 = as authored, 0 = identity, default 1).
   * Absent, or an identity grade, builds NO pass: the frame is today's, bit for bit. Day ships no grade.
   * The app reads it (`gradeOf`, beside `timeOfDayOf`); it is ON by default for dawn and dusk
   * (`&grade=0` is the A/B switch). Three-only. Presentation only: nothing here is read by the sim.
   */
  grade?: { readonly json: GradeJson; readonly strength?: number };
  /**
   * How each building mesh is scaled to its footprint (lead ruling 7 Oct,
   * "fit buildings to their plots"; `three/units/building-fit.ts` holds the
   * rule and its reasons). Absent is `DEFAULT_BUILDING_FIT`, `stretch`, with
   * a 1.2-world-unit height floor; `off` is the shipped size, kept for
   * comparison. Presentation only: the sim's footprint and `blocked` tiles
   * are untouched. The app sets it only from `&fitbuildings=<rule>`.
   */
  buildingFit?: BuildingFit;
  /**
   * GH-1704: a structure type's authored `garrison_floor_share` (`data/structures.json`), keyed by type id: where the garrison roof cut
   * stands the top floor of a multi-floor mesh that models none, as a share of its roof deck. Absent, or a type absent from it:
   * `(floors - 1) / floors`. Presentation only. The app builds it from the data (`garrisonFloorSharesOf`), because `@lions/render` does not
   * import `@lions/data` and `@lions/sim` does not carry the field.
   */
  garrisonFloorShares?: Readonly<Record<string, number>>;
  /**
   * Each unit type's bought kit tiers by track (`armour`, `sensors`,
   * `firepower`), keyed by type id -- GH-238, kitted vehicles. A mesh
   * vehicle's template keeps the `kit_*` parts its tiers own and merges them
   * into the host geometry at load (`three/units/vehicle-kit.ts`, +0 draw
   * calls); a type absent here, or at every tier 0, draws exactly as
   * shipped.
   *
   * Type-wide and fixed for the mission (brigade D3): read once, when a
   * template is built, so a garage visit mid-mission cannot change what is
   * on the field. The app fills it from `upgradePrepass`, the same per-type
   * tiers the sim's unit types were patched with. Three-only:
   * `PixiRenderer` has no mesh path and ignores it, like `shellColors`.
   *
   * Side 0's table. With no `unitKitTiersBySide` (single-player, a mission,
   * the sandbox) every side reads it and every type has ONE template, as it
   * always has.
   */
  unitKitTiers?: KitTiers;
  /**
   * A versus room's two seats' tiers, side 0's then side 1's, from the room's
   * world (per-seat kit plan, Task 6; `app/net/room-kit.ts`). Given, it wins
   * over `unitKitTiers` for both sides, and a type whose side-1 tiers differ
   * from side 0's gets a second template, keyed `${id}#s1`
   * (`three/units/kit-template-key.ts`'s `templateKey`), so each side's hull
   * wears the kit its own sim type runs. A type whose two tiers agree --
   * every type in a matched room -- shares one template and loads nothing
   * new.
   */
  unitKitTiersBySide?: KitTiersBySide;
}

/** One outlined objective zone: its rect in tiles and how it is going. */
export interface ObjectiveZoneView {
  id: string;
  rect: readonly number[];
  state: 'held' | 'unheld' | 'contested' | 'target';
}

/** One beam as the renderer drew it (`Renderer.beamDrawn`). Widths are screen pixels unless they say tiles. */
export interface BeamReadback {
  /** World-space ends of the ribbon: x and z are tiles, y is the world height. */
  readonly origin: readonly [number, number, number];
  readonly end: readonly [number, number, number];
  /** The ribbons and the target glow were drawn (false: only the lens glow, fading after a break). */
  readonly ribbon: boolean;
  readonly corePx: number;
  readonly coreAlpha: number;
  readonly sheathPx: number;
  readonly sheathAlpha: number;
  readonly targetGlowTiles: number;
  readonly lensGlowAlpha: number;
  /** The heat shimmer's amplitude fed to the fog pass, 0..1. */
  readonly shimmerAmp: number;
  /** The 0..1 dwell focus, and the 0..1 strike pulse. */
  readonly focus: number;
  readonly pulse: number;
}

export interface Renderer {
  // --- lifecycle
  init(host: HTMLElement): Promise<void>;
  /**
   * Draw one frame and present it.
   *
   * `alpha` is the 0..1 interpolation between sim ticks. `dtMs` is wall-clock
   * milliseconds since the previous frame, driving presentation-only animation
   * -- recoil decay, particles, death fades. The caller owns the clock and
   * passes it in: a backend that reads its own would make a frame depend on
   * when it happened to be drawn, which the Phase B golden-image diff cannot
   * work with.
   *
   * `live` (GH-3168): true ONLY from a running frame loop, which will call again about a frame later. Work a backend
   * spreads over frames to keep each one short (a building picture sent to the graphics card in parts) is spread on live
   * frames alone. Every other paint (a capture tool's, the console's `step` and `paint`, a boot frame) draws complete, so
   * a photograph never catches a half-way state. Absent: not live.
   */
  frame(alpha: number, dtMs: number, live?: boolean): void;
  /** Latch current sim positions as the previous frame's, before the next tick. */
  snapshot(): void;
  /**
   * Re-derive everything `init` derived from the sim, from the sim as it is
   * NOW -- for a caller that changed the sim after `init` without ticking it.
   *
   * The contract: when this returns, every piece of renderer state that
   * `init` seeds from the sim reflects the sim's current state, exactly as if
   * `init` had run now. The next `frame()` draws every unit where it stands
   * (interpolation's previous and current copies are equal, so nothing lerps
   * in from world (0, 0) and no speed is read off the jump), with fog
   * computed from the units that exist now rather than on the next 5 Hz
   * refresh, and with room to draw every structure the sim holds. It reads
   * the sim and never writes it (invariant 4), and it is not a tick: it
   * advances no sim time and fires no presentation event.
   *
   * The caller that needs it is the mission path. The mission runtime is
   * built after the deploy screen, which is after `init`, so `init` seeds
   * from a sim with no units in it and `runtime.start()` then spawns the
   * starting force and the mission's own structures (`mission-start.ts`).
   * One call, and the backend owns what it means -- how many snapshots,
   * which fog phase -- so the app is coupled to none of it.
   */
  reseed(): void;
  /**
   * Snapshot S4 (D4): after a rejoin restored the sim from a snapshot, draw every entity that was
   * already dead before this renderer's first frame as a settled wreck or body. It reads the sim and
   * writes nothing. The battlefield calls it only on a snapshot rejoin, never on a normal boot.
   * Settled means the wreck or body in its final pose: no death animation, blast, effect, sound or
   * decal is replayed. What cannot be redrawn from state (a unit killed underground, a kamikaze, a
   * swarm's members) is left out; `ThreeRenderer.settleDead` names each gap where it skips it.
   * Optional so a backend with nothing to settle need not declare it.
   */
  settleDead?(): void;
  onEvents(events: SimEvent[]): void;
  /**
   * Presentation only: while on, `onEvents` throws no one-shot burst -- no
   * flash, round, puff, light, shake, freeze or shroud -- for the events it is
   * handed, and still keeps every piece of state they carry (a death, a
   * building's damage or fall, a route found). The app turns it on around a
   * tick that is far behind the live edge (a rejoin running the room's log), so
   * minutes of old combat do not all fire in a few frames. Off by default;
   * OPTIONAL like `onMissionEvents`, for any implementation that draws no
   * bursts. Reads nothing from the sim and writes nothing to it.
   */
  setQuiet?(quiet: boolean): void;
  /**
   * The other half of "events out": what the MISSION runtime concluded this
   * tick, as opposed to what the sim did.
   *
   * Needed because some sim state is ambiguous on its own and only the
   * runtime holds the disambiguation. The case that forced it:
   * `MissionRuntime` clears `alive` for a civilian who reaches the evacuation
   * zone, using the identical write a casualty gets -- so a renderer reading
   * only `alive` drew the crawl-and-fade death pose for a woman the player
   * had just walked to safety. The runtime's `evacuated` event is the fact
   * that distinguishes them, and invariant 4 permits exactly this shape:
   * events out, never the renderer inferring a sim conclusion from geometry.
   *
   * OPTIONAL, unlike `onEvents`: it was made optional for the Pixi backend,
   * which drew no civilians and was under a freeze. Pixi is retired (WP-A3.3)
   * and `ThreeRenderer` implements it; making it required is a free tidy-up
   * nobody has needed yet. `main.ts` calls it as `?.()`.
   */
  onMissionEvents?(events: readonly MissionEvent[]): void;

  /**
   * Release everything this backend holds: the GPU context, the geometries and
   * materials it allocated, and any observer it registered on the canvas.
   *
   * Called by `bootBattlefield`'s disposer when a mission is LEFT rather than
   * when the document goes away -- which is a thing the shell can do since the
   * router landed, and could not before. Without it, walking in and out of
   * three missions strands three WebGL contexts, and a browser hands out a
   * bounded number of them.
   *
   * OPTIONAL for the same historical reason as `onMissionEvents`: the frozen
   * Pixi backend implemented nothing, and leaked its context on a soft leave
   * (G0 #4, D-25). That backend is deleted (WP-A3.3), so the leak is closed by
   * deletion; `ThreeRenderer` implements this and `main.ts` calls it as
   * `?.()`.
   */
  dispose?(): void;

  // --- the surface itself
  /** The element to attach input listeners to. Callers must not ask which
   *  graphics library made it. */
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;

  // --- projection. Both directions belong to the renderer because in a 3D
  //     backend the projection IS the camera, and a caller that recomputes it
  //     becomes a second source of truth that drifts.
  //
  //     Deliberately no `lift` parameter. "Unscaled screen pixels of terrain
  //     raise" is a 2D-sprite idea; in three.js elevation is world-space, and
  //     honouring it would force every backend to reproduce Pixi's
  //     PX_PER_LEVEL convention. A backend may keep its own `lift` argument
  //     for internal use -- PixiRenderer does -- but the seam does not name it.
  worldToScreen(wx: number, wy: number): { x: number; y: number };
  screenToWorld(px: number, py: number): { x: number; y: number };
  /** The standing structure whose drawn wall or roof this pixel shows, or -1.
   *  `screenToWorld` answers where the pixel's ray meets the GROUND, which
   *  for a building's upper wall is the hidden ground behind it (WP-P4,
   *  PA-14); an order asks this first. Projection, so the renderer's. */
  structureAtScreen(px: number, py: number): number;

  // --- queries
  pickUnit(wx: number, wy: number, radiusTiles?: number): number;
  /** The unit a left-click at this canvas pixel picks, or -1: `pickUnit`
   *  measured against the ground each unit's drawn BODY hides, not its feet
   *  alone, so a click on a figure in a group picks that figure rather than
   *  the one standing behind it. Projection, so the renderer's.
   *  `radiusTiles` is how far from that body a click may land: absent, the
   *  left-click's 1.2 tiles; an order asks a tighter one of the same pick
   *  (GH-420, R-23: `ORDER_PICK_RADIUS_TILES` in the app's input/pointer.ts). */
  unitAtScreen(px: number, py: number, radiusTiles?: number): number;
  /**
   * E6 (GH-274): how many members of swarm entity `id` the renderer's instanced draw was handed
   * last frame - read off the batch itself, never recomputed from the sim, so a witness comparing
   * it with `Sim.swarmMembers(id)` can tell a draw that follows the live count from one that does
   * not. 0 for an entity that is not a swarm, is hidden by fog, or is not drawn. `cursorKey`'s
   * shape: a read of what is actually applied.
   */
  swarmDrawn(id: number): number;
  /**
   * GH-1741: resolves once the Roaring Lion insignia's distance field has replaced its placeholder, to `true`; to `false` when
   * the load failed (the hulls then draw without the roundels). Resolves `true` at once when the roster holds no framed vehicle,
   * since nothing is owed. A read of the load's own state, never a recomputation. The load itself stays unawaited in the
   * renderer, so no boot waits on it; only the golden-baseline capture awaits this, before it freezes and settles.
   */
  insigniaReady(): Promise<boolean>;
  /**
   * GH-2190: a building type's wreck template loads at the first hit on the type, not at level load, so whether one has landed
   * depends on play. This starts every wreck still deferred and resolves once none is in flight: `true` when each has its
   * template, `false` when a load failed. Only a capture awaits it, before it settles, so a photographed frame never depends on
   * when a load lands; nothing at boot does. GH-3146: it also empties the queue of ruin textures going to the graphics card in
   * tiles (a started one is finished in the call, an unstarted one is uploaded whole at its first draw, as before), so a run
   * that awaits this before a building falls does not measure the tiled upload.
   */
  wrecksReady(): Promise<boolean>;
  /**
   * E6 (GH-274) chunk C: what the renderer's beam batch was handed for laser carrier `id`'s weapon
   * `slot` last frame, or null when it drew no beam for it (no target, locked out, fogged, not a
   * carrier). The look numbers are the ones written to the batch - never recomputed from the sim - so
   * a witness comparing them with `Sim.beamState` can tell a beam that follows the dwell from one
   * that does not. `cursorKey`'s shape: a read of what is actually applied.
   */
  beamDrawn(id: number, slot?: number): BeamReadback | null;
  /** E6 chunk C: how many heat-shimmer sites the fog pass was handed last frame (0 with no beam). */
  beamShimmerSites(): number;
  isVisible(wx: number, wy: number): boolean;
  /**
   * GH-954 W1, a spectator's choice of eyes: `0` or `1` draws exactly what that side's seat draws (its fog, the
   * units it may see, the fire it may see), and `'all'` draws both sides with no veil and no draw gate, so
   * `isVisible` answers true for every tile on the map. Presentation only: nothing the sim owns is read or
   * written, and team colours do not follow it. A player's screen never calls it.
   */
  setViewer(v: 0 | 1 | 'all'): void;
  /** Living units whose screen position falls inside a screen-space rect.
   *  Box-select is a projection question, so only the renderer can answer it. */
  unitsInScreenRect(x0: number, y0: number, x1: number, y1: number): number[];

  /**
   * A top-down photograph of THIS map's ground, rendered once, for the
   * minimap. `sizePx` is the square the caller wants; the backend fits the
   * map's own tile extent into it, matching `minimapProjection`'s letterbox.
   *
   * Precisely: the returned square holds the map's tile extent and nothing
   * else -- the frustum is exactly `[0, mapWidth] x [0, mapHeight]`, so a
   * non-square map arrives STRETCHED to fill the square and the caller's own
   * `minimapProjection` un-stretches it by blitting into `w * scale` by
   * `h * scale` at `(ox, oy)`. Letterboxing here as well would apply it
   * twice. On every shipped map (48x48) the distinction is a no-op; it is
   * written down because the one thing a minimap must never do is draw a
   * non-square map stretched in one axis.
   *
   * `ImageData` rather than a texture or a canvas: it is the one shape that
   * crosses this seam without either side learning about the other's
   * rendering stack, and it is exactly what a 2D `putImageData` takes. Its
   * rows arrive in the GL convention -- bottom row first -- and the app
   * flips them (`minimap.ts`'s `flipRows`), because a pure function over a
   * byte array is testable and a GL readback is not.
   *
   * **The answer is IDENTITY-STABLE, and callers are expected to lean on
   * it.** Two asks with nothing in between return the SAME object; the
   * backend returns a different one only when something has actually changed
   * what a photograph of this ground would look like (the terrain rebuilt, a
   * ground texture arriving after the last capture). So the caller asks as
   * often as it redraws and does its expensive work -- a blit, an upload --
   * only on a reference change. That is deliberately a PULL: the alternative
   * is the renderer calling into the HUD, which inverts the dependency
   * direction for a decoration. A backend that cannot promise identity must
   * say so here rather than let a caller poll it into a readback per frame.
   *
   * Returns null before the terrain exists, and on a backend that has no
   * ground mesh to photograph. Optional on the interface: `renderer.ts` is
   * frozen and implements nothing, so `?renderer=pixi` keeps the painted
   * terrain, which is not a degradation -- it is what shipped.
   *
   * NOTE for anyone reading the `preserveDrawingBuffer` rule (CLAUDE.md, "the
   * three.js backend"): that rule is about the DRAWING BUFFER and stays off.
   * This reads a `WebGLRenderTarget` with `readRenderTargetPixels`, which is a
   * different buffer, is always readable, and is unaffected by it.
   */
  captureGroundAlbedo?(sizePx: number): ImageData | null;
  /**
   * GH-1962 follow-up: how much of the view the blast dust covers, read from the dust layers' own alpha (a render target holding only the
   * flipbook, whose transmittance alpha is the dust's coverage), never inferred from a shown and a hidden picture. `fire` adds the fireball
   * layer (the default is the smoke and dirt alone); `threshold` is the alpha a pixel must exceed to count (the GH-1197 caps' 0.3). Legacy
   * WebGL only: null on a node boot, before `init`, or when the readback fails. A MEASUREMENT for tools (`pnpm dust:coverage`): nothing in
   * the game calls it, and nothing it reads goes back to the sim.
   */
  photographDustCoverage?(opts?: { fire?: boolean; threshold?: number }): import('./three/dust-alpha').DustCoverage | null;
  /**
   * GH-943 P1 (T8): `captureGroundAlbedo`, awaited -- the briefing's call. The node backends' photograph is ASYNC (a WebGPU
   * readback is), so the synchronous method answers null there until the memo has filled; this resolves with the photograph.
   * Same pixel layout (rows BOTTOM-UP), same null on anything it cannot do. Resolves null if the ground changed while it flew.
   */
  captureGroundAlbedoAsync?(sizePx: number): Promise<ImageData | null>;
  /** GH-943 P1 (T8): resolves when no ground photograph is in flight (the visual gate awaits it before redrawing the minimap). */
  groundPhotoSettled?(): Promise<void>;
  /**
   * GH-1780: drops the memoised ground photograph, so the NEXT `captureGroundAlbedo` photographs the scene as it stands now. The
   * visual gate's HUD settle calls it at the frozen tick, before the minimap's last redraw: the memo is otherwise whichever
   * photograph an earlier invalidation (a late ground texture, a rebuild) happened to retake, and two captures of one commit kept
   * two different ones. Nothing in the game calls it.
   */
  retakeGroundPhoto?(): void;

  /**
   * The world as the player sees it, for a feedback note's picture (GH-464):
   * the live camera through the whole post chain -- fog, GTAO, tone map,
   * SMAA, units and world overlays -- and none of the DOM HUD, which is not
   * part of the scene. At most `maxWidth` pixels wide, keeping the view's
   * aspect; rows BOTTOM-UP, as `captureGroundAlbedo`'s are (the app flips
   * them with `flipRows`).
   *
   * Read from a render target, never the canvas: `preserveDrawingBuffer`
   * stays off, so the drawing buffer reads back black (`three/capture-view.ts`).
   * Null before the composer exists, after `dispose()`, or on a failed
   * capture -- the note then goes without a picture. Optional: a backend
   * with no post chain has nothing to offer here.
   */
  captureView?(maxWidth: number): ImageData | null;
  /** GH-943 P1 (T8): `captureView`, awaited -- the feedback picture's call; the node backends cannot read synchronously. */
  captureViewAsync?(maxWidth: number): Promise<ImageData | null>;
  /**
   * GH-943 P0: which backend ACTUALLY draws (`legacy-gl`, `node-webgpu`, `node-webgl2`), the adapter, and the reason when it is
   * not what `RendererOptions.gpu` asked for. Read by the harness (never from the URL), the log line, feedback and settings.
   */
  backendInfo(): BackendInfo;
  /**
   * GH-943 P0: the node backend's census of GLSL-only hooks it could not draw (`kind`, a greppable `key`, an object count).
   * Always empty on `legacy-gl`. The zero-unported gate reads it; each of P1-P5 shrinks it.
   */
  unportedHooks(): readonly { readonly kind: string; readonly key: string; readonly objects: number }[];
  /** GH-943 P0: resolves when the GPU has finished every submitted command (node), or at once (legacy). */
  whenGpuIdle(): Promise<void>;

  /**
   * Re-resolve every team colour mid-mission (VR-01, lead 8 Oct): the
   * colour-vision setting changes the HUD at once through `theme.css`'s
   * `data-cvd` blocks, and this is how the world follows it in the same
   * instant. The two arguments are exactly the two `RendererOptions` fields a
   * colour-vision variant decides -- `teamColors` and `resolveColor`, which
   * the app builds from `paletteTeamColors(variant)` and
   * `variantAwareResolver(variant)` -- so the app keeps owning the palette
   * and the backend never learns what a variant is. A backend must update
   * every material, uniform and instance colour that baked a team colour at
   * construction; everything it draws per frame follows on the next frame.
   */
  setTeamColors(teamColors: [string, string, string], resolveColor: (paletteKey: string) => string): void;

  // --- world data pushed in
  setElevation(elevation: Uint8Array): void;
  setDecor(decor: Uint8Array): void;
  useEmitters(list: EmitterSpec[], resolve: (key: string) => string): void;

  // --- art. The sprite loaders (`loadSprites`, `loadStructureSprite`) were
  //     here until WP-A3.3 retired the billboard path; every unit and
  //     structure draws a mesh, loaded through the backend's own mesh
  //     loaders, which `main.ts` reaches through the concrete class.

  // --- presentation state the app drives
  readonly camera: Camera;
  selection: number[];
  readonly unitGroup: Uint8Array;
  /** The HOSTILE hover: the nearest living side-1 entity under the cursor,
   *  or -1. The cursor hinting and the projected-fire panel both read it, so
   *  a friendly id must never be written here -- the friendly range-ring
   *  preview has its own field below. */
  hoverEntity: number;
  hoverStructure: number;
  hoverCanGarrison: boolean;
  /** The FRIENDLY hover, for the range-ring preview (shell Phase 2 Task 16):
   *  a living side-0 entity under the cursor that is not already selected, or
   *  -1. A backend draws that unit's range envelope at reduced strength, so a
   *  player can read a weapon's reach without committing a selection.
   *
   *  Optional on the seam because `renderer.ts` is frozen: the Pixi backend
   *  has no range-envelope redesign and ignores this, exactly as it ignores
   *  `objectiveZones` above. `main.ts` writes it unconditionally. */
  rangeRingPreview?: number;
  /** GH-113 / S-F: the armed fire-support call's footprint under the cursor, in
   *  tiles -- `x`/`y` the ground point the click would land on, `radius` the
   *  outer footprint (the strike's splash, the barrage's reach, the smoke
   *  screen's cloud). An ORDER PREVIEW, never a status mark: the app writes it
   *  every frame while a call is armed and `null` the moment it is not (spent,
   *  cancelled, or the screen torn down). Optional on the seam like
   *  `rangeRingPreview`; absent or `null` draws nothing.
   *
   *  S-F Task 1: the rings are per kind -- see `AimFootprint`. */
  aimFootprint?: AimFootprint | null;
  /** Field works (#277 Task 9): the footprint pad under an armed works key. An
   *  ORDER PREVIEW like `aimFootprint`: written while armed, `null` otherwise.
   *  Optional on the seam; absent or `null` draws nothing. */
  placementPreview?: PlacementPreview | null;
  /** Field works: the aura rings to draw (armed, or a hovered / selected own
   *  works structure). Dashed, no fill. Absent or empty draws nothing. */
  auraRingPreview?: readonly AuraRingView[];
  /** S-F F2 C3: side 0's supply routes, drawn in the world as a thin
   *  ground-draped `--info` ribbon whose cut stretch alone is dashed
   *  `--warn`. ON DEMAND, never a standing mark: the app writes the routes
   *  only while the strip's logistics figure is hovered or keyboard-focused,
   *  or for a moment after a Space jump lands on a supply alert, and `null`
   *  the rest of the time (and on teardown). The minimap draws every route
   *  always; this is the world's look at them. A backend keeps the array it
   *  is handed until the next write, and a new array replaces the drawn
   *  geometry whole. Optional on the seam like `aimFootprint`; absent or
   *  `null` draws nothing. */
  supplyRoutes?: readonly SupplyRouteView[] | null;
  /** F4 (R3): the camps' rally points to draw this frame, in the overlay
   *  tier's route-and-marker pass -- no band of its own, no new art. ON
   *  DEMAND, like `supplyRoutes`: the app writes the marks only while a camp's
   *  row is pinned, hovered or focused, while Set rally is armed, and for a
   *  few seconds after a rally is set; `null` the rest of the time and on
   *  teardown. Optional on the seam; absent or `null` draws nothing, so no
   *  golden capture can photograph one. */
  rallyMarks?: readonly RallyMarkView[] | null;
  objectiveZone: readonly number[] | null;
  objectiveZoneState: 'held' | 'unheld' | 'contested';
  /** Every active objective that is about a piece of ground, not only the
   *  first (2026-09-06: Tel Marum II outlined the approach and never the
   *  cache's draw the mission is lost on). `target` is a raze/collapse zone --
   *  something to bring down rather than to hold. Optional because
   *  `renderer.ts` is frozen: the Pixi backend keeps the single zone above and
   *  ignores this; `main.ts` writes both. */
  objectiveZones?: readonly ObjectiveZoneView[];

  addOrderMarker(x: number, y: number): void;
  /**
   * GH-748: a fire-support call (`call`, the `SupportKind`) was ACCEPTED at
   * (x, y), tiles, on sim tick `tick`. The backend flies the call's aircraft
   * -- the Peten gunship over a mortar barrage, the strike jet over an air
   * strike -- timed from the sim's own `FIRE_SUPPORT` table; other calls fly
   * nothing. Presentation only: the explosions stay on the sim's `strike`
   * events, and nothing here reaches the sim.
   *
   * GH-782: RETURNS the plan it built (`null` for a call that flies nothing, a
   * smoke screen or a drone sweep). The app hands that object to
   * `BattleAudio.supportPlan`; the backend's re-anchor (the first real `strike`
   * moves it by at most a tick) mutates the same object, so the jet, the rotor
   * and the whistles you hear read the clock the aircraft you see fly on.
   */
  supportCalled(call: string, x: number, y: number, tick: number): SupportAirPlan | null;
  /**
   * GH-279: mark the refuge at `(x, y)`, in tiles, for a few seconds -- the
   * backend owns the look and the envelope (on three: a dashed ring that
   * holds a second and fades out by three, restarted by a second call). A
   * one-shot, never a standing mark; there is nothing to clear.
   *
   * OPTIONAL for `onMissionEvents`'s reason: VFX owe Pixi no parity and
   * `renderer.ts` is frozen, so Pixi draws nothing here. `main.ts` calls it
   * as `?.()`.
   */
  pingRefuge?(x: number, y: number): void;
  setTutorialFocus(x: number, y: number, radius: number): void;
  clearTutorialFocus(): void;
}
