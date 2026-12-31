// Map format: a character grid plus named markers, zones and tunnel routes.
// Maps are content (data/maps/*.json, validated against map.schema.json),
// authorable in a text editor — one character per tile:
//
//   .  open ground          1 2 3  cover levels (light / heavy / garrison)
//   r  dirt road            o  olive grove (cover 1)   n  rocky knoll (cover 2)
//   ^  rock ridge: impassable and blocks sight, the only non-building blocked tile
//   b  boulder field: open ground on foot, a wall to anything wheeled or tracked
//   d  anti-tank ditch: the same, dug rather than natural
//   ~  marsh: the same vehicle wall, with cover 1 -- legal on `wetland` only
//   building symbols come from data/structures.json, NOT from this file
//
// `b`, `d` and `~` are the symbols whose passability depends on WHO is asking, which
// is why `blocked` alone cannot carry them: the sim keeps a second mask, and
// this file supplies the extra tiles that go into it. They are ONLY that -- no
// sight-blocking, no HP, not destructible -- and `b` and `d` carry no cover
// either (`~` carries cover 1).
//
// `b` and `d` are mechanically IDENTICAL and differ only in what is drawn. That is
// deliberate: `d` reuses `b`'s mask rather than inventing a second one, so it
// costs the sim nothing at all -- no new field, no new code path, no
// determinism exposure. What separates them is the decor layer, which is
// presentation-only, and a renderer that could not tell them apart would draw
// boulders in a trench.
//
// Any building symbol makes a blocked tile; a contiguous run of the SAME
// symbol becomes one structure with its own HP, garrison and rubble — unless
// its type is `per_tile`, in which case every tile is its own structure. A
// fence is not one object forty tiles long: it is forty objects, so a breach
// is a one-tile hole rather than a vanished perimeter.
//
// Markers are named points missions reference (spawns, tunnel mouths, HVTs);
// zones are named rects (objective areas, trigger regions). Tunnel routes are
// underground polylines — mouth, optional waypoints, vent — that never mark
// the grid: the surface above a tunnel is whatever the characters say it is.
//
// `o` and `n` deliberately reuse cover levels 1 and 2 rather than inventing
// mechanics: the sim sees exactly what it always saw, and the only new thing is
// that a cover tile can now say what KIND of cover it is. That "kind" is the
// decor layer, which is presentation-only and never reaches the sim -- see DECOR.

import structureCatalogue from '../../../data/structures.json';

/**
 * Which palette and ground texture a map is drawn with.
 *
 * Presentation only, exactly like `decor`: the sim never sees it, because
 * whether a tile is grass or gravel changes no outcome. What it changes is the
 * tone bundle `main.ts` hands the renderer and the shape of the open-ground
 * scatter. Adding a theme is a renderer change; adding a MAP is not.
 */
export type TerrainTheme = 'arid' | 'green' | 'highland' | 'wetland';

const TERRAIN_THEMES: ReadonlySet<string> = new Set<TerrainTheme>(['arid', 'green', 'highland', 'wetland']);

/**
 * Which species a map's `o` grove tiles draw, overriding its theme's own
 * (GH-322). Presentation only, like `terrain`. Absent means the theme's
 * species; the one map family that sets it is Umm Zeitoun, whose groves are
 * its olive terraces by name while the rest of the Sur highland grows cedar.
 */
export type GroveSpecies = 'olive' | 'desert' | 'cedar';

const GROVE_SPECIES: ReadonlySet<string> = new Set<GroveSpecies>(['olive', 'desert', 'cedar']);

export interface TunnelJson {
  id: string;
  mouth: readonly number[];
  waypoints?: readonly (readonly number[])[];
  vent: readonly number[];
  dig_tiles_per_s?: number;
  /** The route starts fully excavated: dig progress at full length, vent
   *  open. One of the two ways authored data opens a route -- the other is a
   *  mission placement whose `digs` names it, excavating live. */
  pre_dug?: boolean;
}

export interface MapJson {
  id: string;
  name: string;
  width: number;
  height: number;
  rows: string[];
  // JSON imports infer plain number[]; parseMap checks lengths and returns
  // strict tuples.
  markers?: Record<string, readonly number[]>;
  zones?: Record<string, readonly number[]>;
  /** Terrain theme. Absent means 'arid', which is every map authored before Naharin. */
  terrain?: string;
  /** Grove species override (GH-322). Absent means the theme's own species. */
  grove?: string;
  /** GH-1226: false opts the map out of the node renderer's ground blend. Presentation only. Absent means true. */
  ground_blend?: boolean;
  /** PROTOTYPE: valley walls beyond the edge. Presentation only. */
  backdrop?: MapBackdropJson;
  /** GH-3187: how the land is drawn (cliffs, plants, ground). Presentation only. Absent means as it has always been. */
  land?: MapLandJson;
  /** GH-2031: the front each versus end deploys facing. Absent means the derived front. */
  start_fronts?: { friendly: string; hostile: string };
  /** The wind this map blows (GH-984 N1). Presentation only; every field is optional and an absent one
   *  takes the theme's default (`TERRAIN_WIND`, app). */
  wind?: MapWindJson;
  /** Per-tile elevation, one digit 0-9 per tile, same dimensions as `rows`.
   *  Absent means every tile is height 0, which is every map authored before
   *  the elevation milestone. Orthogonal to the terrain symbol on purpose:
   *  deriving height from the symbol would give ridges and no valleys. */
  elevation?: string[];
  tunnels?: readonly TunnelJson[];
}

export interface ParsedStructure {
  /** Structure type id from data/structures.json. */
  type: string;
  /** Tile indices (row-major) making up the footprint. */
  tiles: number[];
}

/**
 * An authored underground route, flattened to a single polyline.
 *
 * Mouth and vent are separate fields in JSON because that is how an author
 * thinks about a tunnel — it starts somewhere and comes up somewhere — but
 * every consumer walks the whole line, so keeping three fields would mean
 * every consumer re-concatenating them.
 */
export interface ParsedTunnel {
  id: string;
  /** Mouth first, waypoints in order, vent last. Always at least 2 points. */
  points: [number, number][];
  digTilesPerS: number;
  /** Fully excavated at mission start: progress at length, vent open. */
  preDug: boolean;
  /** The side that owns the route (GH-681). Absent on every map-file route; a versus room's
   *  `buildMatchWorld` appends its rules file's routes with it set (never in `parseMap`). */
  side?: 0 | 1;
  /** `enterTunnel` capacity (GH-681); absent = the sim's default. Same provenance as `side`. */
  capacity?: number;
}

/**
 * What a tile draws on top of its terrain. Presentation only.
 *
 * This never enters the sim. Whether a tile shows a tree or a rock changes no
 * outcome, so a `Sim` field would widen the state the determinism hash covers and
 * invite exactly the coupling invariant 4 exists to prevent. `main.ts` hands the
 * array to the renderer directly; the mechanical half of the same tile travels
 * the normal route, through `sim.setCover`.
 */
export const DECOR = { none: 0, road: 1, grove: 2, knoll: 3, ridge: 4, ditch: 5, marsh: 6 } as const;
export type DecorKind = (typeof DECOR)[keyof typeof DECOR];

/** One kit piece of a backdrop block, as a JSON module types it (`rot` and `at` are plain `number`/`number[]`
 *  there; `parseMap` narrows them). */
export interface MapBackdropPieceJson {
  id: string;
  at: number[];
  rot: number;
  mirror?: boolean;
  ys?: number;
  lift?: number;
}

/** The block as a JSON module types it: `valley` is a plain string there (a
 *  literal union in a JSON-module type breaks every call site that passes a
 *  map file straight to `parseMap`); `parseMap` narrows it. */
export interface MapBackdropJson {
  valley: string;
  crest: number;
  seed: number;
  kit: string;
  fog_edge?: number;
  pieces: MapBackdropPieceJson[];
  edge?: { tone: string; tiles: number };
}

/** One placed kit piece (`packages/render/src/three/terrain/backdrop-kit.ts` places it): `at` in map tiles,
 *  `rot` a quarter turn, `ys` the Y scale (0.75-1.35), `lift` tiles above the floor. */
export interface MapBackdropPiece {
  id: string;
  at: [number, number];
  rot: 0 | 90 | 180 | 270;
  mirror?: boolean;
  ys?: number;
  lift?: number;
}

/** `map.schema.json`'s `backdrop` block: the explicit piece list of a valley backdrop (GH-161), written
 *  by `pnpm backdrop:layout` and then hand-edited. Presentation only. */
export interface MapBackdrop {
  valley: 'ns' | 'ew';
  crest: number;
  seed: number;
  /** The kit GLB's id, `art/meshes/backdrop/<kit>.glb`. */
  kit: string;
  /** GH-3308: tiles past the edge over which the fog runs into the backdrop (0.5-16); absent, the one-tile fade. */
  fog_edge?: number;
  pieces: MapBackdropPiece[];
  /** GH-3272: the outside grass meets the map in this palette key, and is the kit's own again `tiles` out. */
  edge?: { tone: string; tiles: number };
}

/** `map.schema.json`'s `wind` block, as a JSON module types it. */
export interface MapWindJson {
  strength?: number;
  side?: string;
  skew_deg?: number;
}

/** A map's wind block, checked: any field it leaves out stays undefined and takes the theme's default. */
export interface MapWind {
  /** 0..2, a multiplier on every lean. */
  strength?: number;
  /** The screen side the wind blows toward. */
  side?: 'east' | 'west';
  /** Degrees, clockwise on screen, at most `WIND_SKEW_MAX_DEG` either side of the screen side. */
  skewDeg?: number;
}

/** The skew bound (design GH-984 §3: a heading further off the screen's horizontal reads as nothing). The
 *  renderer clamps to the same number (`terrain/wind.ts`); `map.schema.json` and `parseMap` both refuse more. */
export const WIND_SKEW_MAX_DEG = 30;
export const WIND_STRENGTH_MAX = 2;

/** A map's `land` block as a JSON module types it: plain strings, checked by `parseMap`. */
export interface MapLandJson {
  cliffs?: string;
  outline?: string;
  plants?: string;
  ground?: string;
  trees?: string;
  soil?: number;
  dust?: number;
  rock_step?: number;
}

/**
 * `map.schema.json`'s `land` block, checked (GH-3187): which parts of the land this map draws the new way. A key it leaves out
 * stays undefined, and that part is drawn as it has always been. Presentation only: the drawn cliff keeps the blocked tiles'
 * outline, so nothing here can make an open tile look blocked or a blocked tile look open.
 */
export interface MapLand {
  /** `^` cliff edges cut, with fallen stone at the foot: `blocks` into stepped, jointed limestone; `worn` into a wind-worn
   *  sandstone bank, the same cut with a rounded brow, level beds and no joints (GH-3389, for the coastal plain). */
  cliffs?: 'blocks' | 'worn';
  /** How much the cut cliffs' outline curves, seen from above. Without it the outline follows the tiles. Never by as much as
   *  half a tile, and the blocked tiles stay what they are. */
  outline?: 'gentle' | 'strong';
  /** Grass, scrub and trees gathered at cliff feet, benches and field edges, thinned on open ground. */
  plants?: 'clumps';
  /** Quieter open ground: `calm` is the highland's, with earth at the cliffs' feet; `coast` is the sandy coastal plain's, with
   *  field soil in patches and dust near buildings (GH-3325). */
  ground?: 'calm' | 'coast' | 'gravel' | 'salt';
  /** The tree this map grows where its theme grows its own (the highland: the cedar), on open ground and on grove tiles. */
  trees?: 'olive';
  /** GH-3390, the coast ground's own mix, so each town of the plain can have its own. `soil`: how strongly the field soil is
   *  mixed over the sand where a field lies, 0 to 1. `dust`: the same for the dust at a building's wall. `rockStep`: how many
   *  steps down its palette ramp the plain's rock is drawn (the file's `rock_step`). Each is absent unless the file names it,
   *  and the app then draws the Beit Sahwan ground's own number. On `gravel` and `salt` (GH-3394) `soil` is
   *  the bank's soil line's or the crust's strength and `dust` the pale bed's or the damp rim's. The data gate refuses all three on `calm`. */
  soil?: number;
  dust?: number;
  rockStep?: number;
}

/** Each `land` key and the values it takes today. `map.schema.json` holds the same table (`tools/src/land_block.test.ts`). */
export const LAND_VALUES = { cliffs: ['blocks', 'worn'], outline: ['gentle', 'strong'], plants: ['clumps'], ground: ['calm', 'coast', 'gravel', 'salt'], trees: ['olive'] } as const;
/** Each `land` key that takes a number (GH-3390), as the file spells it: its least (`over`: more than it) and greatest value, whether it is a whole
 *  number, and its name in `MapLand`. `map.schema.json` holds the same bounds (`tools/src/land_block.test.ts`). */
export const LAND_NUMBERS = {
  // Over 0: a block that names a soil has one (GH-3325).
  soil: { min: 0, over: true, max: 1, whole: false, as: 'soil' },
  dust: { min: 0, over: false, max: 1, whole: false, as: 'dust' },
  rock_step: { min: 0, over: false, max: 2, whole: true, as: 'rockStep' },
} as const;

/** The themes a `land` block is legal on, each with the `ground`s its maps may name: the look was made for the Sur
 *  highland's limestone (`calm`) and then for the sandy coastal plain, which is arid (`coast`, GH-3325), as are a wadi's gravel and a
 *  salt flat (`gravel`, `salt`, GH-3394); every other theme needs its own tones first. On a theme that is not the highland, a block must name its ground (the cut cliffs
 *  and the clumps are drawn in its tones) and may not name `trees` (the theme keeps its own tree). The data gate enforces
 *  all of it (`tools/validate_land.mjs` keeps a twin, held equal by `tools/src/land_block.test.ts`); `parseMap` does not
 *  read it, as it does not read `THEME_SYMBOLS`. */
export const LAND_GROUND_BY_THEME: Readonly<Partial<Record<TerrainTheme, readonly NonNullable<MapLand['ground']>[]>>> = {
  highland: ['calm'],
  arid: ['coast', 'gravel', 'salt'],
};
export const LAND_THEMES: readonly TerrainTheme[] = Object.keys(LAND_GROUND_BY_THEME) as TerrainTheme[];

export interface ParsedMap {
  /** How the land is drawn, or null (as it has always been). Presentation only -- read by the app and the renderer, never
   *  given to Sim. */
  land?: MapLand | null;
  /** The map's valley backdrop, or null. Presentation only -- read by the
   *  app and the renderer, never given to Sim. */
  backdrop?: MapBackdrop | null;
  /** GH-2031: the authored versus fronts, present only when the map declares them. Never given to Sim. */
  startFronts?: { friendly: 'N' | 'E' | 'S' | 'W'; hostile: 'N' | 'E' | 'S' | 'W' };
  /** The map's own wind, or null (the theme's default). Presentation only -- never given to Sim. */
  wind?: MapWind | null;
  id: string;
  width: number;
  height: number;
  /** Terrain theme. Presentation only -- never given to Sim. */
  terrain: TerrainTheme;
  /** The `o` tiles' species when the map overrides its theme's; null when it
   *  does not. Presentation only -- never given to Sim. */
  grove: GroveSpecies | null;
  /** GH-1226: false when the map opts out of the node renderer's ground blend (`ground_blend: false`). Presentation only -- never given to Sim. */
  groundBlend: boolean;
  /** 1 = impassable to everything on the ground, row-major width*height.
   *  Buildings and `^` ridges. This is the mask infantry path on. */
  blocked: Uint8Array;
  /** 1 = passable on foot, impassable to wheels and tracks. The vehicle mask
   *  is `blocked | boulder`; this array is the difference, and is deliberately
   *  NOT folded into `blocked`.
   *
   *  Named for `b`, which was its only author until `d` (the anti-tank ditch)
   *  joined it. Both symbols set exactly this bit and nothing else, so the
   *  sim cannot tell them apart and does not need to -- what a vehicle cannot
   *  cross is one question, and which of two things is in the way is a
   *  drawing question the `decor` layer answers. Renaming it would touch
   *  `Sim.setBoulder` and every caller for no behavioural gain. */
  boulder: Uint8Array;
  /** How many tiles `boulder` marks, from either symbol. Zero means the two
   *  masks are identical, which is what lets the sim skip allocating a second
   *  flow field at all. */
  boulderCount: number;
  /** Cover level 0-3, row-major width*height. */
  cover: Uint8Array;
  /** DECOR value per tile, row-major. Presentation only -- never given to Sim. */
  decor: Uint8Array;
  /** Elevation level 0-9 per tile, row-major. E1 stores and draws it; nothing
   *  reads it for line of sight, sight range or pathing yet. */
  elevation: Uint8Array;
  markers: Record<string, [number, number]>;
  zones: Record<string, [number, number, number, number]>;
  /** Buildings: one per contiguous run of identical building symbols, or one
   *  per tile for a `per_tile` type. */
  structures: ParsedStructure[];
  tunnels: ParsedTunnel[];
}

/**
 * Map symbol → structure type id, derived from the catalogue.
 *
 * This used to be a hardcoded duplicate of the `symbol` field every entry in
 * data/structures.json already declares -- a field nothing read. Adding a
 * structure type therefore meant editing engine code, which CLAUDE.md forbids:
 * "adding a unit means adding JSON, never engine code". Deriving it makes a new
 * building type pure data.
 *
 * The JSON is imported directly rather than through this package's index, which
 * re-exports `parseMap` and would make the import circular.
 */
export const STRUCTURE_SYMBOLS: Record<string, string> = Object.fromEntries(
  Object.entries(structureCatalogue.types).map(([id, spec]) => [spec.symbol, id])
);

/**
 * Symbols whose type is `per_tile`: every tile stands alone as its own structure.
 *
 * A `per_tile` type is one the author draws as a linear run of arbitrary length —
 * a wall, a fence — and length is exactly what makes footprint-wide HP wrong for
 * it. Flood-filled, a perimeter is a single object whose whole ring unblocks the
 * instant it dies, so an attacker who "breaches" it deletes the compound. Split,
 * each tile carries its own HP and a breach is the one-tile hole it should be.
 *
 * Derived from the catalogue for the same reason STRUCTURE_SYMBOLS is: a new
 * building type stays pure data. The cast is needed because `Object.values`
 * collapses the entries into a union and only some of them declare the field.
 */
export const PER_TILE_SYMBOLS: ReadonlySet<string> = new Set(
  Object.values(structureCatalogue.types)
    .filter((spec) => (spec as { per_tile?: boolean }).per_tile === true)
    .map((spec) => spec.symbol)
);

/** One terrain symbol's mechanical and decorative meaning.
 *  `blocked` closes the tile to every ground unit; `boulder` closes it only to
 *  wheels and tracks. A symbol sets one or the other, never both. */
export interface TerrainCell {
  blocked: number;
  boulder: number;
  cover: number;
  decor: DecorKind;
}

/** Terrain symbols, and what each one means. */
export const TERRAIN_LEGEND: Record<string, TerrainCell> = {
  '.': { blocked: 0, boulder: 0, cover: 0, decor: DECOR.none },
  '1': { blocked: 0, boulder: 0, cover: 1, decor: DECOR.none },
  '2': { blocked: 0, boulder: 0, cover: 2, decor: DECOR.none },
  '3': { blocked: 0, boulder: 0, cover: 3, decor: DECOR.none },
  r: { blocked: 0, boulder: 0, cover: 0, decor: DECOR.road },
  o: { blocked: 0, boulder: 0, cover: 1, decor: DECOR.grove },
  n: { blocked: 0, boulder: 0, cover: 2, decor: DECOR.knoll },
  '^': { blocked: 1, boulder: 0, cover: 0, decor: DECOR.ridge },
  // No cover and no sight-blocking, deliberately: a boulder that hides a tank
  // is a different object from one that merely stops it, and CLAUDE.md's own
  // rule is that a low-profile obstacle should not block sight.
  //
  // No decor kind of its own either, YET. A `b` tile draws as open ground
  // until the decor-mesh work (T1-C) gives it a boulder to draw, and adding
  // the enum value early would mean editing `renderer.ts`, which is frozen
  // byte-identical to `main`. The renderer does not need the decor array for
  // this anyway: `ParsedMap.boulder` says exactly which tiles they are.
  b: { blocked: 0, boulder: 1, cover: 0, decor: DECOR.none },
  // An anti-tank ditch. Mechanically `b` to the byte -- the same vehicle-only
  // mask, no cover, no sight-blocking, no HP, not destructible -- because the
  // mechanic `b` already shipped (T1-B) is exactly what a ditch does, and
  // reusing it means no sim code and no determinism exposure.
  //
  // Giving it cover was considered and deliberately NOT done. A prepared
  // trench arguably should shelter infantry standing in it, and that is a
  // real design idea -- but it is a change to the combat model, it would have
  // to clear `pnpm balance`, and it is the project lead's call rather than a
  // side effect of adding an art asset.
  //
  // Unlike `b` it DOES carry a decor kind, because unlike `b` there is
  // something to draw that is not a rock. `ParsedMap.boulder` says a vehicle
  // is stopped; `decor` says by what.
  d: { blocked: 0, boulder: 1, cover: 0, decor: DECOR.ditch },
  // Marsh (GH-871 P2). Cover 1, like `o`: reeds hide a man, not a tank. It uses
  // the vehicle wall `b` and `d` already use (`boulder: 1`), so a vehicle never
  // enters it and infantry wade it, with no sim code and no new mask. Legal on
  // `wetland` maps only; that is a data-gate rule (tools/validate_data.mjs,
  // THEME_SYMBOLS' twin), because `parseMap` stays theme-agnostic as it is for
  // `b` and `d`, so unit fixtures can use `~` freely. The decor kind is
  // presentation only and, like `ditch`, is paired with a MECHANIC.
  '~': { blocked: 0, boulder: 1, cover: 1, decor: DECOR.marsh },
};

/** Terrain symbols that are legal on one theme only. The data gate
 *  (tools/validate_data.mjs) refuses the symbol on any other theme and keeps a
 *  twin literal of this table, held equal by tools/src/terrain_symbols.test.ts.
 *  `parseMap` does not read it. */
export const THEME_SYMBOLS: Readonly<Record<string, TerrainTheme>> = { '~': 'wetland' };

const LEGEND: Record<string, TerrainCell> = {
  ...TERRAIN_LEGEND,
};
/**
 * The legend cell of every structure symbol of `types` (the catalogue's `types`, or a test's own). A structure tile is blocked,
 * except a wheeled barrier's (GH-66 S1, `barrier.blocks: "wheeled"`): that is a vehicle wall, not a foot wall. `applyTerrain` only
 * ever sets `blocked` true and never takes it back, so a `blocked: 1` here would be a permanent foot wall under a Jersey barrier,
 * one that outlived its collapse. The sim writes the vehicle-only `barrierWheel` column when the structure is raised.
 */
export function structureLegend(types: Readonly<Record<string, { symbol: string; barrier?: { blocks?: string } }>>): Record<string, TerrainCell> {
  const out: Record<string, TerrainCell> = {};
  for (const spec of Object.values(types)) {
    out[spec.symbol] = { blocked: spec.barrier?.blocks === 'wheeled' ? 0 : 1, boulder: 0, cover: 0, decor: DECOR.none };
  }
  return out;
}
Object.assign(LEGEND, structureLegend(structureCatalogue.types as Record<string, { symbol: string; barrier?: { blocks?: string } }>));

function parseBackdrop(json: MapJson): MapBackdrop | null {
  const b = json.backdrop;
  if (!b) return null;
  const bad = (what: string): never => {
    throw new Error(`map ${json.id}: backdrop ${what}`);
  };
  if (b.valley !== 'ns' && b.valley !== 'ew') bad(`valley must be 'ns' or 'ew', got '${b.valley}'`);
  if (typeof b.kit !== 'string' || b.kit.length === 0) bad('kit must name a kit');
  if (b.fog_edge !== undefined && !(b.fog_edge >= 0.5 && b.fog_edge <= 16)) bad(`fog_edge must be 0.5-16 tiles, got ${b.fog_edge}`);
  if (!Array.isArray(b.pieces) || b.pieces.length === 0) bad('pieces must be a non-empty list');
  const pieces = b.pieces.map((p, i): MapBackdropPiece => {
    if (typeof p.id !== 'string') bad(`pieces[${i}] has no id`);
    if (!Array.isArray(p.at) || p.at.length !== 2 || !p.at.every(Number.isFinite)) bad(`pieces[${i}] (${p.id}) needs at: [x, z] in tiles`);
    if (p.rot !== 0 && p.rot !== 90 && p.rot !== 180 && p.rot !== 270) bad(`pieces[${i}] (${p.id}) rot must be 0, 90, 180 or 270, got ${p.rot}`);
    if (p.ys !== undefined && !(p.ys >= 0.75 && p.ys <= 1.35)) bad(`pieces[${i}] (${p.id}) ys must be 0.75-1.35, got ${p.ys}`);
    if (p.lift !== undefined && !(Number.isFinite(p.lift) && p.lift >= 0 && p.lift <= 30)) bad(`pieces[${i}] (${p.id}) lift must be 0-30 tiles, got ${p.lift}`);
    const out: MapBackdropPiece = { id: p.id, at: [p.at[0], p.at[1]], rot: p.rot as 0 | 90 | 180 | 270 };
    if (p.mirror) out.mirror = true;
    if (p.ys !== undefined) out.ys = p.ys;
    if (p.lift !== undefined) out.lift = p.lift;
    return out;
  });
  const e = b.edge;
  if (e !== undefined) {
    if (typeof e.tone !== 'string' || !/^[a-z_]+\.\d+$/.test(e.tone)) bad(`edge.tone must be a palette key, got '${String(e.tone)}'`);
    if (!(Number.isFinite(e.tiles) && e.tiles >= 4 && e.tiles <= 24)) bad(`edge.tiles must be 4-24, got ${String(e.tiles)}`);
  }
  return { valley: b.valley as 'ns' | 'ew', crest: b.crest, seed: b.seed, kit: b.kit, ...(b.fog_edge === undefined ? {} : { fog_edge: b.fog_edge }), pieces, ...(e !== undefined ? { edge: { tone: e.tone, tiles: e.tiles } } : {}) };
}

function parseLand(json: MapJson): MapLand | null {
  const l = json.land;
  if (l === undefined) return null;
  const bad = (what: string): never => {
    throw new Error(`map ${json.id}: land ${what}`);
  };
  if (typeof l !== 'object' || l === null || Array.isArray(l)) bad('must be an object');
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(l)) {
    const num: { min: number; max: number; over: boolean; whole: boolean; as: string } | undefined = (LAND_NUMBERS as Readonly<Record<string, { min: number; max: number; over: boolean; whole: boolean; as: string }>>)[key];
    if (num !== undefined) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < num.min || (num.over && value === num.min) || value > num.max || (num.whole && !Number.isInteger(value))) {
        bad(`${key} must be a ${num.whole ? 'whole ' : ''}number ${num.over ? `over ${num.min} and at most` : `from ${num.min} to`} ${num.max}, got '${String(value)}'`);
      }
      out[num.as] = value as number;
      continue;
    }
    const legal: readonly string[] | undefined = (LAND_VALUES as Readonly<Record<string, readonly string[]>>)[key];
    if (legal === undefined) bad(`has no part '${key}' (parts: ${[...Object.keys(LAND_VALUES), ...Object.keys(LAND_NUMBERS)].join(', ')})`);
    else if (typeof value !== 'string' || !legal.includes(value)) bad(`${key} must be ${legal.map((v) => `'${v}'`).join(' or ')}, got '${String(value)}'`);
    else out[key] = value;
  }
  if (Object.keys(out).length === 0) bad('names no part: leave the block out to draw the land as it has always been');
  return out as MapLand;
}

const TWIN_FRONT: Readonly<Record<string, string>> = { N: 'S', S: 'N', E: 'W', W: 'E' };
function parseStartFronts(json: MapJson): ParsedMap['startFronts'] {
  const f = json.start_fronts;
  if (f === undefined) return undefined;
  if (TWIN_FRONT[f.friendly] === undefined || TWIN_FRONT[f.hostile] === undefined || TWIN_FRONT[f.friendly] !== f.hostile) {
    throw new Error(`map ${json.id}: start_fronts must be a half-turn twin pair (N with S, E with W), got ${f.friendly} and ${f.hostile}`);
  }
  return { friendly: f.friendly as 'N', hostile: f.hostile as 'S' };
}

function parseWind(json: MapJson): MapWind | null {
  const w = json.wind;
  if (!w) return null;
  const bad = (what: string): never => {
    throw new Error(`map ${json.id}: wind ${what}`);
  };
  const out: MapWind = {};
  if (w.strength !== undefined) {
    if (!(Number.isFinite(w.strength) && w.strength >= 0 && w.strength <= WIND_STRENGTH_MAX)) bad(`strength must be 0-${WIND_STRENGTH_MAX}, got ${w.strength}`);
    out.strength = w.strength;
  }
  if (w.side !== undefined) {
    if (w.side !== 'east' && w.side !== 'west') bad(`side must be 'east' or 'west', got '${w.side}'`);
    out.side = w.side as 'east' | 'west';
  }
  if (w.skew_deg !== undefined) {
    if (!(Number.isFinite(w.skew_deg) && Math.abs(w.skew_deg) <= WIND_SKEW_MAX_DEG)) bad(`skew_deg must be within ${WIND_SKEW_MAX_DEG} of the screen side, got ${w.skew_deg}`);
    out.skewDeg = w.skew_deg;
  }
  return out;
}

export function parseMap(json: MapJson): ParsedMap {
  const { width, height, rows } = json;
  const terrain = json.terrain ?? 'arid';
  if (!TERRAIN_THEMES.has(terrain)) {
    throw new Error(
      `map ${json.id}: unknown terrain theme "${terrain}" (known: ${[...TERRAIN_THEMES].join(', ')})`
    );
  }
  const grove = json.grove ?? null;
  if (grove !== null && !GROVE_SPECIES.has(grove)) {
    throw new Error(`map ${json.id}: unknown grove species "${grove}" (known: ${[...GROVE_SPECIES].join(', ')})`);
  }
  if (rows.length !== height) {
    throw new Error(`map ${json.id}: ${rows.length} rows, declared height ${height}`);
  }
  const blocked = new Uint8Array(width * height);
  const boulder = new Uint8Array(width * height);
  let boulderCount = 0;
  const cover = new Uint8Array(width * height);
  const decor = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = rows[y];
    if (row.length !== width) {
      throw new Error(`map ${json.id}: row ${y} has ${row.length} tiles, declared width ${width}`);
    }
    for (let x = 0; x < width; x++) {
      const cell = LEGEND[row[x]];
      if (cell === undefined) {
        throw new Error(`map ${json.id}: unknown symbol "${row[x]}" at (${x},${y})`);
      }
      blocked[y * width + x] = cell.blocked;
      boulder[y * width + x] = cell.boulder;
      if (cell.boulder !== 0) boulderCount++;
      cover[y * width + x] = cell.cover;
      decor[y * width + x] = cell.decor;
    }
  }
  const elevation = new Uint8Array(width * height);
  if (json.elevation !== undefined) {
    if (json.elevation.length !== height) {
      throw new Error(
        `map ${json.id}: elevation has ${json.elevation.length} rows, declared height ${height}`
      );
    }
    for (let y = 0; y < height; y++) {
      const row = json.elevation[y];
      if (row.length !== width) {
        throw new Error(
          `map ${json.id}: elevation row ${y} has ${row.length} tiles, declared width ${width}`
        );
      }
      for (let x = 0; x < width; x++) {
        const ch = row[x];
        if (ch < '0' || ch > '9') {
          throw new Error(`map ${json.id}: unknown elevation "${ch}" at (${x},${y})`);
        }
        elevation[y * width + x] = ch.charCodeAt(0) - 48;
      }
    }
  }
  const markers: Record<string, [number, number]> = {};
  for (const [name, pt] of Object.entries(json.markers ?? {})) {
    const [x, y] = pt;
    if (pt.length !== 2 || x < 0 || y < 0 || x >= width || y >= height) {
      throw new Error(`map ${json.id}: marker "${name}" (${pt.join(',')}) is out of bounds`);
    }
    markers[name] = [x, y];
  }
  const zones: Record<string, [number, number, number, number]> = {};
  for (const [name, z] of Object.entries(json.zones ?? {})) {
    const [x, y, w, h] = z;
    if (z.length !== 4 || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) {
      throw new Error(`map ${json.id}: zone "${name}" [${z.join(',')}] is out of bounds`);
    }
    zones[name] = [x, y, w, h];
  }
  const tunnels: ParsedTunnel[] = [];
  const tunnelIds = new Set<string>();
  for (const t of json.tunnels ?? []) {
    if (tunnelIds.has(t.id)) {
      throw new Error(`map ${json.id}: duplicate tunnel id "${t.id}"`);
    }
    tunnelIds.add(t.id);
    const raw = [t.mouth, ...(t.waypoints ?? []), t.vent];
    const points: [number, number][] = [];
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i];
      const [x, y] = p;
      if (p.length !== 2 || x < 0 || y < 0 || x >= width || y >= height) {
        throw new Error(
          `map ${json.id}: tunnel "${t.id}" point ${i} (${p.join(',')}) is out of bounds`
        );
      }
      points.push([x, y]);
    }
    // GH-2622: the schema's exclusiveMinimum 0. The sim turns the rate into a per-tick advance, so 0 never digs the route and a
    // negative rate digs it backwards. Absent reads the schema's default.
    const rate = t.dig_tiles_per_s;
    if (rate !== undefined && !(Number.isFinite(rate) && rate > 0)) {
      throw new Error(`map ${json.id}: tunnel "${t.id}" dig_tiles_per_s must be a number above 0, got ${rate}`);
    }
    tunnels.push({ id: t.id, points, digTilesPerS: rate ?? 0.15, preDug: t.pre_dug ?? false });
  }
  // Flood-fill contiguous same-symbol building tiles into structures, so an
  // author draws a town in ASCII and gets buildings with HP for free.
  const structures: ParsedStructure[] = [];
  const seen = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      const sym = rows[y][x];
      const typeId = STRUCTURE_SYMBOLS[sym];
      if (typeId === undefined || seen[t] === 1) continue;
      if (PER_TILE_SYMBOLS.has(sym)) {
        // No fill: this tile is the whole structure. The scan is row-major, so
        // these come out in ascending tile order without needing the sort below.
        seen[t] = 1;
        structures.push({ type: typeId, tiles: [t] });
        continue;
      }
      const tiles: number[] = [];
      const stack = [t];
      seen[t] = 1;
      while (stack.length > 0) {
        const cur = stack.pop() as number;
        tiles.push(cur);
        const cx = cur % width;
        const cy = (cur - cx) / width;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (seen[n] === 1 || rows[ny][nx] !== sym) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
      tiles.sort((a, b) => a - b); // deterministic order
      structures.push({ type: typeId, tiles });
    }
  }
  return { id: json.id, width, height, terrain: terrain as TerrainTheme, grove: grove as GroveSpecies | null, groundBlend: json.ground_blend !== false, backdrop: parseBackdrop(json), land: parseLand(json), wind: parseWind(json), ...(json.start_fronts === undefined ? {} : { startFronts: parseStartFronts(json) }), blocked, boulder, boulderCount, cover, decor, elevation, markers, zones, structures, tunnels };
}

/**
 * What `applyTerrain` writes into. Structural on purpose.
 *
 * `@lions/data` is a leaf and imports nothing, so it cannot name `Sim` — and it
 * does not need to. `Sim` satisfies this shape already, which is the entire
 * mechanism: the dependency direction holds and the duplication still dies.
 */
export interface TerrainSink {
  setBlocked(x: number, y: number, b: boolean): void;
  /** A tile wheels and tracks cannot cross but boots can. Separate from
   *  `setBlocked` because the two are different questions, not two strengths
   *  of the same one -- routing `b` through setBlocked would close it to
   *  infantry, which is the whole thing the symbol exists to avoid. */
  setBoulder(x: number, y: number, b: boolean): void;
  setCover(x: number, y: number, c: number): void;
  setElevation(x: number, y: number, h: number): void;
}

/**
 * The road mask the mission runtime routes supply convoys along (F2, D5): 1 where the parsed
 * map's decor is `DECOR.road`, 0 elsewhere, row-major, a fresh array. It reaches the sim as
 * `MissionContext.roadMask` (the sim imports nothing, so it cannot read `decor` itself), and
 * every caller that builds a mission runtime fills it from here, so the game and the harnesses
 * route the same convoys (C-R4).
 */
export function roadMaskOf(map: ParsedMap): Uint8Array {
  const mask = new Uint8Array(map.width * map.height);
  for (let t = 0; t < mask.length; t++) if (map.decor[t] === DECOR.road) mask[t] = 1;
  return mask;
}

/**
 * Hand a parsed map's mechanical layer to a sim.
 *
 * This existed three times before it existed once: main.ts, walk_world.ts and
 * backtest/playtest.ts each wrote their own cover loop, and none of them
 * consumed `blocked` at all -- so `parseMap` filled an array nobody read, and
 * rock terrain had nowhere to arrive.
 *
 * Three copies of one idea is how tunnel registration went missing from
 * playtest.ts: the harness died at Beit Sahwan II for two days with every test
 * green, because a tool had drifted from the app and nothing compared them.
 * One function is the fix, and the next terrain concept edits one file.
 *
 * Only ever sets blocked TRUE. Structure tiles are blocked in `map.blocked`
 * too, so this marks them as well -- harmless and idempotent, since
 * `addStructure` sets the same bit in the same array and `demolish` clears it.
 * Never unblocking means calling this after the structure loop cannot undo it.
 */
export function applyTerrain(map: ParsedMap, sink: TerrainSink): void {
  const { width, height, blocked, boulder, cover, elevation } = map;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if (blocked[t] !== 0) sink.setBlocked(x, y, true);
      if (boulder[t] !== 0) sink.setBoulder(x, y, true);
      if (cover[t] !== 0) sink.setCover(x, y, cover[t]);
      if (elevation[t] !== 0) sink.setElevation(x, y, elevation[t]);
    }
  }
}
