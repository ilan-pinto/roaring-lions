/**
 * Vehicle track marks: tread ruts and tyre marks left on the ground behind a
 * moving GROUND vehicle. Drawing them is the shared decal pool's job now
 * (`decal-pool.ts`, D5) -- `DecalPool`'s `'tread'`/`'tyre'` kinds generalise
 * this module's own ring-buffer/conforming-grid shape to every decal, and
 * fade on the SIM clock rather than a frame-time accumulator (`decal-pool
 * .ts`'s own "The sim-time clock (R-14)"). What is left here is the maths
 * that decides WHICH vehicles leave a mark, of what shape, and where along
 * their path -- `ThreeRenderer` calls these functions and hands the results
 * to `DecalPool.stamp` as a `'tread'`/`'tyre'` `DecalStamp`.
 *
 * ## Vehicles only, and why `isSoft` is the WRONG gate here
 *
 * `!type.isSoft` is this backend's established "is this a vehicle"
 * shorthand elsewhere (`ThreeRenderer.updateVehicleAmbientFx`'s own doc
 * comment) -- but it is armour-derived (`SOFT_ARMOR_LIMIT`, 30mm), and every
 * WHEELED unit in the current roster except `apc_eitan` carries less than
 * that: `jeep_shoded` (14mm), `technical` (15mm), `gun_truck` (12mm),
 * `rocket_battery` (10mm) and `moto_rpg` (0mm) are all `isSoft: true` --
 * identical to `inf_squad`'s own shape (a `hull`/`armor`/`crew` block with
 * no vehicle-vs-infantry field anywhere in the schema to tell them apart).
 * Reusing `!type.isSoft` here would silently exclude jeeps from tracks --
 * exactly the case the project lead named ("trail chain or wheel trail for
 * tanks AND JEEPS"). There is no schema field for "moves on wheels or
 * tracks" to fall back to either, and adding one is out of this task's
 * scope (a render-only module; extending `unit.schema.json` and every unit
 * JSON is a cross-cutting change this task was not asked to make). The
 * correct, honest answer is a SMALL, EXPLICIT, closed table below --
 * `VEHICLE_TRACK_KIND`, keyed by `UnitType.id` exactly like
 * `units/vehicle-mesh-role.ts`'s own `VEHICLE_ROLE_PALETTE` is -- built by
 * hand from every unit JSON in `data/units/` (checked directly, not
 * guessed): three tracked (`mbt_lavi`, `ifv_namer`, `dozer_d9`), five
 * 4-wheeled (`apc_eitan`, `jeep_shoded`, `technical`, `gun_truck`,
 * `rocket_battery`), and one 2-wheeled (`moto_rpg`, its own `'single'`
 * kind -- a motorcycle's front and rear wheel share one line, not a
 * left/right pair). Membership in this table IS the vehicle gate: an id
 * absent from it (every infantry squad, every crew-served weapon team)
 * leaves no marks, by construction, with no separate isSoft/isAir check
 * needed to exclude them. `type.isAir` is still checked explicitly at the
 * call site in `ThreeRenderer` (defence in depth, and the literal answer to
 * "check how isAir is exposed" -- `heli_peten` is an armoured, `isSoft:
 * false` aircraft, so `isSoft` alone would not have excluded it either) even
 * though no air unit is a member of this table today. Unlike
 * `rampForVehicleRole`'s deliberate throw for an unmapped role (a genuine
 * boot failure there -- nothing would render at all), `trackKindFor`
 * returns `null` for an unmapped id: a missing entry here is cosmetic, not
 * fatal, and a future vehicle added without a table entry should simply
 * leave no tracks rather than crash the renderer.
 *
 * ## Tracked vs wheeled vs single, and where the numbers come from
 *
 * (GH-3089, GH-3099: every vehicle that lays a PAIR of marks now carries
 * its OWN measured footprint, in `VEHICLE_TRACK_FOOTPRINT`. What follows
 * describes the per-kind table, which is left for the one-mark motorcycle,
 * for the decal showcase's two runs and for the pivot test's threshold.)
 *
 * `TRACK_FOOTPRINT`'s gauge and width numbers are AUTHORED for visual
 * distinctness, not sourced from any real vehicle's track gauge -- no unit
 * JSON declares one, the same "judgement call, not a sourced fact" honesty
 * `vehicle-mesh-role.ts`'s own top comment already uses for `mbt_lavi`'s
 * borrowed hull colour. `tracked` is widest (a tank tread is a
 * substantial ground feature); `wheeled` narrower (a tyre print); `single`
 * narrowest of all and drawn as ONE line, not a pair (a
 * motorcycle's two wheels ride the same line).
 *
 * ## Each side lays its own marks (GH-3099)
 *
 * A vehicle's two contact lines are its centre plus and minus its half
 * spacing across its facing (world-space `cos`/`sin` of `facingNorm`, the
 * convention `units/vehicle-fx.ts`'s `vehicleFxAnchor` uses). Each has its
 * own `SideTrack`: it lays a mark for every half tile ITS OWN point travels,
 * as long as that stretch of path and turned along it, and closes a mark
 * early when its path has turned 30 degrees. So a straight is two rows of
 * half-tile marks, as it always was; a turn is two arcs, the outer with more
 * marks than the inner; a tracked hull's turn on the spot is a ring (both sides travel the
 * one circle, so half a turn closes it; ten to twelve marks round), where
 * there used to be nothing because the centre does not move; and a reversal
 * ends its marks at the turning point. A mark is baked where
 * it is laid and never moves afterwards, as a real print does not.
 *
 * A wheeled vehicle cannot turn on the spot in life and can in the sim (a
 * halted hull turns onto its target). It lays nothing while its centre is
 * still: its wheels are taken to their new places (`liftSideTrack`) and the
 * ruts go on from there when it drives off. Only a tracked hull draws a ring. A tracked hull
 * also gets the pivot scuff and churn (`units/ground-churn.ts`), unchanged.
 * One line a side is kept for every vehicle: a real wheeled vehicle's rear
 * wheels cut inside its front ones in a turn, and that is left out.
 *
 * ## Determinism (invariant 4)
 *
 * Every read here is `Sim` state already exposed read-only elsewhere in
 * this backend (`curX`/`curY`, `state.facing`, `state.alive`,
 * `unitTypes[...].id`/`isAir`) -- this module writes nothing back to `Sim`,
 * and nothing it decides (which tile gets a mark, what shape it is) can
 * ever be read BACK by the sim in a way that could change a combat outcome.
 * The per-tick bookkeeping here (`stepSideTrack`) is pure distance
 * arithmetic with no clock of its own; the one clock a stamped mark's FADE
 * needs is `decal-pool.ts`'s sim-time clock (R-14), not a frame-time
 * accumulator this module used to own.
 */

// ---------------------------------------------------------------------------
// Pure: vehicle classification and stamp-distance bookkeeping. Exercised
// directly with plain numbers in vehicle-tracks.test.ts.
// ---------------------------------------------------------------------------

/** `'single'` is the motorcycle case -- one mark per stamp, not a pair. See
 *  this file's top comment for the full roster and reasoning. */
export type VehicleTrackKind = 'tracked' | 'wheeled' | 'single';

/**
 * Closed table, keyed by `UnitType.id` -- membership IS the "does this unit
 * leave tracks at all" gate. See this file's top comment, "Vehicles only,
 * and why `isSoft` is the WRONG gate here", for how each entry was checked
 * against its own unit JSON rather than guessed.
 */
export const VEHICLE_TRACK_KIND: Readonly<Record<string, VehicleTrackKind>> = {
  mbt_lavi: 'tracked',
  mbt_lavi_camo: 'tracked',
  // GH-709: the Te'o Howitzer's six road wheels a side and tracked loop (`gear: tracks`).
  spg_long_range: 'tracked',
  // GH-709 Phase 7: the Te'o Cluster Howitzer, the Te'o's own running gear.
  spg_cluster: 'tracked',
  ifv_namer: 'tracked',
  dozer_d9: 'tracked',
  // GH-707 P2: the Pered armoured ambulance runs on tracks (no `gear`, so the schema's `tracks`).
  veh_ambulance: 'tracked',
  // GH-3089: the Shiryonan demolition carrier runs on tracks (no `gear`, so the schema's `tracks`).
  demo_tzav: 'tracked',
  apc_eitan: 'wheeled',
  jeep_shoded: 'wheeled',
  technical: 'wheeled',
  gun_truck: 'wheeled',
  rocket_battery: 'wheeled',
  // GH-3089: the Kipod (six wheels), the Shachaf scout car (four) and the Remetz laser carrier (a six-wheeled truck), all `gear: wheels`.
  apc_kipod: 'wheeled',
  scout_shachaf: 'wheeled',
  aa_remetz: 'wheeled',
  moto_rpg: 'single',
};

/** `null` means "not in the table" -- no tracks, no error. See this file's
 *  top comment for why an unmapped id is cosmetic-quiet here, unlike
 *  `rampForVehicleRole`'s deliberate throw for an unmapped mesh role. */
export function trackKindFor(unitId: string): VehicleTrackKind | null {
  return VEHICLE_TRACK_KIND[unitId] ?? null;
}

export interface TrackFootprint {
  /** Half the left/right offset between a pair's two marks, tiles. Zero for
   *  `'single'`, which stamps exactly one mark centred on the vehicle. */
  readonly gaugeTiles: number;
  /** Half the mark's width across the direction of travel, tiles. */
  readonly halfWidthTiles: number;
}

/** Authored, not sourced -- see this file's top comment, "Tracked vs
 *  wheeled vs single, and where the numbers come from". A vehicle with a row
 *  in `VEHICLE_TRACK_FOOTPRINT` below does not use these. */
export const TRACK_FOOTPRINT: Readonly<Record<VehicleTrackKind, TrackFootprint>> = {
  tracked: { gaugeTiles: 0.22, halfWidthTiles: 0.06 },
  wheeled: { gaugeTiles: 0.16, halfWidthTiles: 0.035 },
  single: { gaugeTiles: 0, halfWidthTiles: 0.03 },
};

/**
 * A vehicle's OWN footprint, measured on its model (GH-3089 for four,
 * GH-3099 for the other twelve): how far its tyres or tracks stand from its
 * centre line, and how wide one of them is where it meets the ground. A
 * vehicle with a row here lays its ruts under its own running gear. Every
 * vehicle that lays a pair has one; the kind's authored footprint above is
 * narrower than any model in the roster (the Eitan's wheels stand 0.42 tile
 * out and its ruts were drawn 0.16 out), and only the motorcycle still
 * draws with it.
 *
 * The numbers are the model's, read by `tools/src/meshes/track-contact.ts`
 * (what stands within 10 cm of the ground: under a wheel every vertex,
 * whatever its mesh's role, and along a track the `rubber` ones; one GLB
 * unit is one metre, three metres to a tile) and pinned to
 * the files by `tools/src/vehicle_track_rows.test.ts`. The real vehicle each
 * is compared with is beside its row. Some are fictional, so the real figure
 * is the nearest class, and the model wins where they differ, because a rut
 * has to sit under the wheel that is drawn. A real figure is stated only
 * where a source that could be read gives it; "nominal" for a tyre is the
 * width its size designation names, not a measurement.
 *
 * A footprint has no length: a mark is as long as the stretch of path it
 * covers (`stepSideTrack`), one stamp spacing on a straight.
 *
 * Until the second half of GH-3099 these rows made turns worse: marks were
 * laid every half tile of the CENTRE's path, so the outer rut gapped on any
 * turn tighter than 6.25 times the row's spacing (1.5 to 3.4 tiles; a Lavi
 * turns in 1.58 at its full rate). Each side lays its own marks now
 * (`stepSideTrack`), and that limit is gone.
 */
export const VEHICLE_TRACK_FOOTPRINT: Readonly<Record<string, TrackFootprint>> = {
  // Model: tyre centre lines 1.505 m out, tyres 0.545 m wide (all six within 7 mm of each other).
  // Real, a heavy wheeled carrier 3.0 m wide (Boxer): wheel track 2.58 m (1.29 m out; one variant's published
  // figure), 415/80 R27 tyres (0.415 m). The model's hull is 3.70 m wide, 23% wider: its wheels stand 17% further
  // out and its tyres are 31% wider.
  apc_kipod: { gaugeTiles: 0.502, halfWidthTiles: 0.091 },
  // Model: 1.014 m out, tyres 0.471 m wide. Real, a 4x4 scout car 2.55 m wide (Fennek): 12.00 R20 tyres, about
  // 0.31 to 0.34 m; no published wheel track was found, and (2.55 - 0.34) / 2 = 1.11 m out is its upper bound.
  // The model's hull is the real width (2.48 m), but its tyres are 39 to 52% wider than the real ones; the rut
  // follows the tyre that is drawn.
  scout_shachaf: { gaugeTiles: 0.338, halfWidthTiles: 0.078 },
  // Model: 1.263 m out, tyres 0.427 m wide. Real, a 6x6 tactical truck 2.49 m wide (MTVR): wheel track 2.05 m
  // (1.03 m out), 16.00 R20 tyres (16 in, 0.41 m). The tyre agrees to 5%; the model's hull is 3.72 m wide, 49%
  // wider, and its wheels stand 23% further out.
  aa_remetz: { gaugeTiles: 0.421, halfWidthTiles: 0.071 },
  // Model: track centre lines 1.501 m out, tracks 0.687 m wide. Real, a heavy engineering vehicle on a tank hull
  // (the Puma, on the Centurion's): 3.38 m wide. No track width or track spacing was found in a source that could
  // be linked, so neither is stated here. The model's hull is 4.16 m wide, 23% wider, and its tracks are as wide
  // as the Namer's model (0.685 m).
  demo_tzav: { gaugeTiles: 0.5, halfWidthTiles: 0.114 },

  // GH-3099, the twelve that drew at their kind's footprint (tracked 0.22 out and 0.06 half-wide, wheeled 0.16 and 0.035).
  // Model: track centre lines 1.309 m out, tracks 0.643 m wide. Real, the Merkava Mk 4: 3.72 m wide without its
  // skirts. No track width or track spacing was found in a source that could be read, so neither is stated here.
  // The Ambush Tank is the same hull under its nets and reads the same to the millimetre.
  mbt_lavi: { gaugeTiles: 0.436, halfWidthTiles: 0.107 },
  mbt_lavi_camo: { gaugeTiles: 0.436, halfWidthTiles: 0.107 },
  // Model: 1.420 m out, tracks 0.512 m wide. Real, the M109: 3.15 m wide without fenders, track centre lines 2.769 m
  // apart (1.385 m out), 15 in shoes (0.381 m); all three from one source that cites the vehicle's manuals. The
  // model's tracks stand 3% further out and are 34% wider. The Cluster Howitzer is the same model.
  spg_long_range: { gaugeTiles: 0.473, halfWidthTiles: 0.085 },
  spg_cluster: { gaugeTiles: 0.473, halfWidthTiles: 0.085 },
  // Model: 1.641 m out, tracks 0.685 m wide. Real, the Namer: 3.8 m wide, on the Merkava's running gear; no track
  // width or spacing was found for either. The Pered ambulance is on the Namer's hull and reads the same.
  ifv_namer: { gaugeTiles: 0.547, halfWidthTiles: 0.114 },
  veh_ambulance: { gaugeTiles: 0.547, halfWidthTiles: 0.114 },
  // Model: 1.556 m out, shoes 0.781 m wide. Real, the D9R: track gauge 2.25 m (1.125 m out), 24 in shoes (0.61 m;
  // 22 to 30 in are offered), 3.30 m wide over the trunnions. The model's tracks stand 38% further out, the furthest
  // from a real machine's spacing in this table, and are 28% wider.
  dozer_d9: { gaugeTiles: 0.519, halfWidthTiles: 0.13 },
  // Model: tyre centre lines 1.265 m out, tyres 0.365 m wide (all eight within 13 mm). Real, the Eitan: 3.0 m wide
  // (one source says 2.8); no wheel track or tyre size is published. The nearest class with figures is the Boxer:
  // 2.99 m wide on 415/80 R27 tyres (0.415 m nominal), so its tyre centres are at most 1.29 m out. The model's
  // wheels are within 2% of that bound and its tyres 12% narrower.
  apc_eitan: { gaugeTiles: 0.422, halfWidthTiles: 0.061 },
  // Model: 0.869 m out, tyres 0.346 m wide. Real, an HMMWV (M1151): 2.31 m wide, wheel track 1.82 m (0.91 m out),
  // 37x12.5 R16.5 tyres (0.318 m nominal). The model's wheels stand 5% further in and its tyres are 9% wider.
  // Only the outer 0.21 m of each tyre is a `rubber` mesh; the inner 0.13 m is `hull`, and the texture paints both
  // as one tyre. The reader takes the whole tyre under a wheel whatever its role (`unlabelledM`), and a review found
  // it: read as rubber alone this row was 0.312 and 0.036, a mark under the outer two thirds of the tyre.
  jeep_shoded: { gaugeTiles: 0.29, halfWidthTiles: 0.058 },
  // Model: 0.708 m out, tyres 0.283 m wide. Real, a Land Cruiser 79 pickup: 1.80 m wide, wheel track 1.515 m at the
  // front and 1.420 m at the rear (0.76 and 0.71 m out), 7.50 R16 tyres (0.19 m nominal) or 225 section. The model's
  // wheels stand where the real rear ones do; its tyres are 26 to 49% wider.
  technical: { gaugeTiles: 0.236, halfWidthTiles: 0.047 },
  // Model: 1.177 m out, tyres 0.409 m wide, four wheels. A loose comparison only, a medium army truck (Ural-4320,
  // which has six wheels): 2.5 m wide, wheel track 2.0 m (1.0 m out), 14.00-20 tyres (0.37 m). The model's wheels
  // stand 18% further out and its tyres are 11% wider.
  gun_truck: { gaugeTiles: 0.392, halfWidthTiles: 0.068 },
  // Model: 0.701 m out, tyres 0.280 m wide, six wheels. No real six-wheeled launcher of this size was found. The
  // nearest class is a 107 mm launcher on a pickup or light truck: a Land Cruiser 79's rear wheels are 0.71 m out.
  // The truck that carries the Grad (Ural-375) is far bigger: wheel track 2.0 m, 14.00-20 tyres.
  rocket_battery: { gaugeTiles: 0.234, halfWidthTiles: 0.047 },
};

/** The footprint a vehicle's marks are laid with: its own measured row if it
 *  has one, else its kind's (the motorcycle, and a vehicle added to the table
 *  before it is measured). `null` for an id outside `VEHICLE_TRACK_KIND`. */
export function trackFootprintFor(unitId: string): TrackFootprint | null {
  const kind = trackKindFor(unitId);
  if (kind === null) return null;
  return VEHICLE_TRACK_FOOTPRINT[unitId] ?? TRACK_FOOTPRINT[kind];
}

/**
 * Distance between successive stamps along a vehicle's path, tiles --
 * deliberately a fixed DISTANCE, not a fixed TIME. A time-based interval
 * would leave gaps at high speed and redundant clumps at low speed; a
 * distance-based one keeps mark DENSITY along the path constant regardless
 * of how fast the vehicle is moving, which is the physically correct
 * behaviour for a continuous tread/tyre print. Stamp RATE (marks per
 * second) still scales with speed as a consequence -- a fast vehicle
 * crosses 0.5 tile sooner and so stamps more often in wall-clock time --
 * but that is a side effect of the distance rule, not a second, independent
 * speed scaling. 0.5 tiles is also `decal-pool.ts`'s own
 * `TRACK_STAMP_HALF_LENGTH` derivation input, so the two files' geometry
 * agrees by construction rather than by two authored numbers happening to
 * match.
 */
export const STAMP_SPACING_TILES = 0.5;

/**
 * A single-tick displacement above this (tiles) is treated as a teleport
 * (reinforcement spawn, garrison disembark, or any future repositioning),
 * not real driving -- seeds the side afresh instead of drawing a phantom
 * straight-line track across the map from wherever the entity used to be.
 * The fastest roster ground vehicle in `VEHICLE_TRACK_KIND` is `moto_rpg`
 * at 3.4 tiles/s, 0.17 tile at the sim's 20 Hz tick -- 1.0 tile is
 * comfortably (~6x) above that, so this only ever trips on a genuine jump,
 * never on ordinary acceleration.
 */
export const MAX_PLAUSIBLE_TRACK_STEP_TILES = 1.0;

/**
 * A mark may turn this far before it is closed and the next one begun, radians (30 degrees). A mark is a straight
 * quad laid along a curved path, so this is how far a rut's outline may stand off the curve.
 *
 * On a turn on the spot both sides travel ONE circle, of the vehicle's half spacing (0.23 to 0.55 tile), from
 * opposite points of it: half a turn draws the whole ring, and the sim never turns a hull further than that in one
 * go. A mark closes on a whole tick, so it spans 30 degrees or the hull's next tick past it: 30 to 32 for a Lavi
 * (2 a tick), 30 to 36 for the technical (6 a tick). That is ten to twelve marks round the ring, each 3.4 to 4.9%
 * of the radius inside the circle (0.7 px for a Lavi at zoom 1).
 *
 * The joints show, softly: where two marks meet, the outer edge opens by `2 * halfWidth * tan(15 degrees)` (3 px
 * at zoom 1 for the Lavi) and the feathered ends half fill it, so a ring reads as a ring with a dozen soft notches
 * on its outer edge (the tech-artist's reading, computed from the shader and not yet seen in a picture). At 20
 * degrees a Lavi's half ring would take 8 or 9 marks for 6, and the shortest marks would fall under
 * `TRACK_CHORD_MIN_TILES`; the two numbers move together.
 */
export const TRACK_CHORD_MAX_TURN_RAD = Math.PI / 6;

/**
 * A mark shorter than this is not laid, tiles (4.5 px at zoom 1), and a turn does not close a mark that has not
 * come this far: the mark runs on through the corner, cutting it by less than this, so a rut has no notch there.
 *
 * It is what keeps a hull's small corrections off the ground. Counted over four room games under both rules
 * (headless, 23 Dec 2026; 14 to 22 vehicles, 172 to 520 tiles driven, 7 to 20 full turns of hull turning a game):
 * at 0.05 and no run-on the per-side rule laid 12 to 44% more marks than one counter did, and 6 to 17% of its
 * marks were scraps under a tenth of a tile, laid over and over on one spot by a hull hunting for its heading; at
 * 0.1 with the run-on, 9 to 26% more; and with `closeChord`'s refusal of a mark laid back over the last one, 8 to
 * 16% more. What is left is turning: a side on a tight turn closes a mark every 30 degrees, sooner than every half
 * tile. Marks laid with the centre still were 4 to 52 a game.
 *
 * No ring loses a mark to it: a mark of a turn on the spot spans more than 30 degrees, so on the tightest circle
 * (the Rocket Battery's, 0.234 tile) it is longer than `2 * 0.234 * sin(15 degrees)`, 0.121 tile. The margin is
 * thin the other way: a Namer's side moves 0.0955 tile when its hull swings 10 degrees, so a wider swing than that
 * does lay a mark. `closeChord`'s refusal of a mark laid back over the last one is what bounds that.
 */
export const TRACK_CHORD_MIN_TILES = 0.1;

/**
 * One side of one vehicle: the path its contact point (a wheel line, or a track) has travelled since its last mark.
 * GH-3099: a vehicle has one of these a side, where it used to have one distance counter for its centre. Mutated in
 * place by `stepSideTrack`; made once per side and kept, so a tick allocates nothing.
 */
export interface SideTrack {
  /** False until the first position is seen, and again after a jump. */
  seeded: boolean;
  /** The first mark after a seed is the half-spacing lead-in and is not laid: it keeps a straight run's marks centred
   *  on the half tiles of the path, where the one-counter rule put them. */
  lead: boolean;
  /** The contact point at the last step. */
  px: number;
  py: number;
  /** Where the open mark starts. */
  sx: number;
  sy: number;
  /** Path travelled since the open mark started, tiles. */
  len: number;
  /** The direction of travel when the open mark started, radians; NaN while it has none. */
  heading: number;
  /** The last mark this side closed at a layable length, laid or not: its midpoint and direction. `lastAngle` is NaN
   *  while there is none. What `closeChord` reads to refuse a mark laid straight back over it. */
  lastX: number;
  lastY: number;
  lastAngle: number;
}

/** One mark: the straight chord between where a side's last mark ended and where this one does. */
export interface TrackChord {
  /** The chord's midpoint, world tiles. */
  readonly x: number;
  readonly y: number;
  /** The chord's own direction, radians (world +x is 0, +y a quarter turn): the side's direction of travel, not the hull's facing. */
  readonly angleRad: number;
  /** Half the chord, tiles. The caller adds half a feather, so two marks that share an end overlap by one feather. */
  readonly halfChordTiles: number;
}

export function newSideTrack(): SideTrack {
  return { seeded: false, lead: true, px: 0, py: 0, sx: 0, sy: 0, len: 0, heading: Number.NaN, lastX: 0, lastY: 0, lastAngle: Number.NaN };
}

function seedSideTrack(t: SideTrack, x: number, y: number): void {
  t.seeded = true;
  t.lead = true;
  t.px = x;
  t.py = y;
  t.sx = x;
  t.sy = y;
  t.len = STAMP_SPACING_TILES / 2;
  t.heading = Number.NaN;
  t.lastAngle = Number.NaN;
}

function closeChord(t: SideTrack, ex: number, ey: number, out: TrackChord[]): void {
  const cx = ex - t.sx;
  const cy = ey - t.sy;
  const chord = Math.hypot(cx, cy);
  if (!t.lead && chord >= TRACK_CHORD_MIN_TILES) {
    const mx = (t.sx + ex) / 2;
    const my = (t.sy + ey) / 2;
    const angle = Math.atan2(cy, cx);
    // A mark that lies on the side's own last one and runs the other way is that mark again: a hull swinging to
    // and fro over one arc. It is not laid, and it becomes the one the next is compared with, so the swinging lays
    // one mark however long it goes on. (A swing wider than one mark is not caught: its marks do not share a middle.)
    const back =
      !Number.isNaN(t.lastAngle) &&
      Math.hypot(mx - t.lastX, my - t.lastY) < TRACK_CHORD_MIN_TILES &&
      Math.cos(angle - t.lastAngle) < 0;
    if (!back) out.push({ x: mx, y: my, angleRad: angle, halfChordTiles: chord / 2 });
    t.lastX = mx;
    t.lastY = my;
    t.lastAngle = angle;
  }
  t.lead = false;
  t.sx = ex;
  t.sy = ey;
  t.len = 0;
  t.heading = Number.NaN;
}

/**
 * One sim tick for one side of a WHEELED vehicle whose centre has not moved: the hull has turned on the spot, which
 * a wheeled vehicle cannot do in life (the sim turns any halted hull onto its target). The wheel is taken to its new
 * place without touching the ground between: the mark it was laying when it halted is closed there and laid, the
 * turn itself lays nothing, and the next mark begins where the wheel now stands, with no lead-in.
 */
export function liftSideTrack(t: SideTrack, x: number, y: number, out: TrackChord[]): void {
  if (!t.seeded) {
    seedSideTrack(t, x, y);
    return;
  }
  if (x === t.px && y === t.py) return;
  if (t.px !== t.sx || t.py !== t.sy) closeChord(t, t.px, t.py, out);
  t.px = x;
  t.py = y;
  t.sx = x;
  t.sy = y;
  t.len = 0;
  t.heading = Number.NaN;
}

/**
 * One sim tick for one side: its contact point is now at `(x, y)`. Marks that this tick's travel completed are
 * pushed onto `out` (none on most ticks). Pure arithmetic on the caller's numbers, with no clock.
 *
 * A mark is closed, and the next begun where it ended, in two cases:
 *   - the side has travelled `STAMP_SPACING_TILES` since the mark began. The end is placed back along this tick's
 *     travel to where the distance was crossed (F-11), so marks on a straight are exactly one spacing long and one
 *     spacing apart whatever the speed;
 *   - the side's direction of travel has turned more than `TRACK_CHORD_MAX_TURN_RAD` from the direction the mark
 *     began with. The mark ends where the side stood before this tick. That is what bends a rut round a turn, closes
 *     a ring round a turn on the spot, and ends a mark at a reversal and not past it. A mark that has not yet come
 *     `TRACK_CHORD_MIN_TILES` from its start is not closed: it runs on in the new direction.
 *
 * So each side lays its own marks, turned to its own path: the outer side of a turn lays more than the inner, and
 * two marks that follow one another share an end. A step longer than `MAX_PLAUSIBLE_TRACK_STEP_TILES` is a jump, not
 * driving: the side is seeded afresh there and nothing is laid across it.
 */
export function stepSideTrack(t: SideTrack, x: number, y: number, out: TrackChord[]): void {
  if (!t.seeded) {
    seedSideTrack(t, x, y);
    return;
  }
  const dx = x - t.px;
  const dy = y - t.py;
  const d = Math.hypot(dx, dy);
  if (d === 0) return;
  if (d > MAX_PLAUSIBLE_TRACK_STEP_TILES) {
    seedSideTrack(t, x, y);
    return;
  }
  const h = Math.atan2(dy, dx);
  if (!Number.isNaN(t.heading)) {
    let turn = Math.abs(h - t.heading);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    if (turn > TRACK_CHORD_MAX_TURN_RAD) {
      // Too short to lay: the open mark runs on through the corner and takes the new direction as its own.
      if (!t.lead && Math.hypot(t.px - t.sx, t.py - t.sy) < TRACK_CHORD_MIN_TILES) t.heading = h;
      else closeChord(t, t.px, t.py, out);
    }
  }
  if (Number.isNaN(t.heading)) t.heading = h;
  const ux = dx / d;
  const uy = dy / d;
  let cx = t.px;
  let cy = t.py;
  let left = d;
  while (t.len + left >= STAMP_SPACING_TILES) {
    const step = STAMP_SPACING_TILES - t.len;
    cx += ux * step;
    cy += uy * step;
    left -= step;
    closeChord(t, cx, cy, out);
    t.heading = h;
  }
  t.len += left;
  t.px = x;
  t.py = y;
}

export interface TrackMarkCenter {
  readonly x: number;
  readonly y: number;
}

/**
 * World (x, y) centre(s) for one stamp event -- one for `'single'`, two
 * (left, right) straddling the vehicle's own position for `'tracked'`/
 * `'wheeled'`. `facingNorm` is 0..1 turns, the same convention
 * `vehicleFxAnchor` (`units/vehicle-fx.ts`) uses -- `facingNorm = 0` points
 * along world +x, `0.25` along world +y (that module's own test names this
 * "facing south"), and this function's own perpendicular is a 90-degree
 * rotation of that forward vector, so the two centres are always mirror
 * images either side of the vehicle's line of travel. `footprint` is the
 * vehicle's own (`trackFootprintFor`); left out, it is the kind's.
 */
export function trackStampCenters(
  cx: number,
  cy: number,
  facingNorm: number,
  kind: VehicleTrackKind,
  footprint: TrackFootprint = TRACK_FOOTPRINT[kind]
): readonly TrackMarkCenter[] {
  if (footprint.gaugeTiles === 0) return [{ x: cx, y: cy }];
  const facingRad = facingNorm * Math.PI * 2;
  const fwdX = Math.cos(facingRad);
  const fwdY = Math.sin(facingRad);
  const perpX = -fwdY;
  const perpY = fwdX;
  const g = footprint.gaugeTiles;
  return [
    { x: cx + perpX * g, y: cy + perpY * g },
    { x: cx - perpX * g, y: cy - perpY * g },
  ];
}

/**
 * Four world-space (x, z) corners of one mark's quad, long axis aligned with
 * `facingNorm` -- the length half-extent runs along the forward vector, the
 * width half-extent along its perpendicular, so at `facingNorm = 0` (forward
 * = world +x) the quad spans `x in [-halfLength, halfLength]`, `z in
 * [-halfWidth, halfWidth]` around `center`, exactly the "elongated along the
 * direction of travel" shape a real tread/tyre print has.
 */
export function trackMarkCorners(
  center: TrackMarkCenter,
  facingNorm: number,
  halfLength: number,
  halfWidth: number
): readonly [number, number][] {
  const facingRad = facingNorm * Math.PI * 2;
  const fwdX = Math.cos(facingRad) * halfLength;
  const fwdY = Math.sin(facingRad) * halfLength;
  const perpX = -Math.sin(facingRad) * halfWidth;
  const perpY = Math.cos(facingRad) * halfWidth;
  return [
    [center.x + fwdX + perpX, center.y + fwdY + perpY],
    [center.x + fwdX - perpX, center.y + fwdY - perpY],
    [center.x - fwdX - perpX, center.y - fwdY - perpY],
    [center.x - fwdX + perpX, center.y - fwdY + perpY],
  ];
}
