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
 * (GH-3089: a vehicle may now carry its OWN measured footprint, in
 * `VEHICLE_TRACK_FOOTPRINT`; what follows describes the per-kind fallback
 * every other vehicle still draws with.)
 *
 * `TRACK_FOOTPRINT`'s gauge/length/width numbers are AUTHORED for visual
 * distinctness, not sourced from any real vehicle's track gauge -- no unit
 * JSON declares one, the same "judgement call, not a sourced fact" honesty
 * `vehicle-mesh-role.ts`'s own top comment already uses for `mbt_lavi`'s
 * borrowed hull colour. `tracked` is widest and longest (a tank tread is a
 * substantial ground feature); `wheeled` narrower (a tyre print); `single`
 * narrowest of all and drawn as ONE mark per stamp, not a pair (a
 * motorcycle's two wheels ride the same line). Every mark's LENGTH axis is
 * baked in aligned with the vehicle's facing AT THE MOMENT OF THE STAMP
 * (world-space `cos`/`sin` of `facingNorm`, the identical convention
 * `units/vehicle-fx.ts`'s `vehicleFxAnchor` already uses and this module's
 * own tests check against its worked example) -- not re-evaluated later, so
 * a mark never "turns" after it is laid down, matching how a real tread
 * print does not move once the tread has passed.
 *
 * ## Determinism (invariant 4)
 *
 * Every read here is `Sim` state already exposed read-only elsewhere in
 * this backend (`curX`/`curY`, `state.facing`, `state.alive`,
 * `unitTypes[...].id`/`isAir`) -- this module writes nothing back to `Sim`,
 * and nothing it decides (which tile gets a mark, what shape it is) can
 * ever be read BACK by the sim in a way that could change a combat outcome.
 * The per-tick bookkeeping here (`stepTrackAccum`) is pure distance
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
  /** Half the mark's length along the direction of travel, tiles. */
  readonly halfLengthTiles: number;
  /** Half the mark's width across the direction of travel, tiles. */
  readonly halfWidthTiles: number;
}

/** Authored, not sourced -- see this file's top comment, "Tracked vs
 *  wheeled vs single, and where the numbers come from". A vehicle with a row
 *  in `VEHICLE_TRACK_FOOTPRINT` below does not use these. */
export const TRACK_FOOTPRINT: Readonly<Record<VehicleTrackKind, TrackFootprint>> = {
  tracked: { gaugeTiles: 0.22, halfLengthTiles: 0.28, halfWidthTiles: 0.06 },
  wheeled: { gaugeTiles: 0.16, halfLengthTiles: 0.22, halfWidthTiles: 0.035 },
  single: { gaugeTiles: 0, halfLengthTiles: 0.2, halfWidthTiles: 0.03 },
};

/**
 * A vehicle's OWN footprint, measured on its model (GH-3089): how far its
 * tyres or tracks stand from its centre line, and how wide one of them is
 * where it meets the ground. A vehicle with a row here lays its ruts under
 * its own running gear; one without draws at its kind's authored footprint
 * above, which is narrower than any model in the roster (the Eitan's wheels
 * stand 0.42 tile out and its ruts are drawn 0.16 out).
 *
 * The numbers are the model's, read by `tools/src/meshes/track-contact.ts`
 * (every `rubber` vertex within 10 cm of the ground, wheel by wheel or track
 * by track; one GLB unit is one metre, three metres to a tile) and pinned to
 * the files by `tools/src/vehicle_track_rows.test.ts`. The real vehicle each
 * is compared with is beside its row; all four are fictional, so the real
 * figure is the nearest class, and the model wins where they differ, because
 * a rut has to sit under the wheel that is drawn.
 *
 * `halfLengthTiles` is the kind's: the stamp's length follows the stamp
 * spacing (`decal-maths.ts`'s `TRACK_STAMP_HALF_LENGTH`), not the vehicle.
 *
 * Known limit, not yet seen in a picture: stamps are laid every half tile of
 * the CENTRE's path, so on an arc of radius R the outer rut's stamps are
 * `0.5 * (R + gauge) / R` apart and stop meeting when `R < 6.25 * gauge`.
 * At the kinds' gauges that was a turn tighter than 1.0 to 1.4 tiles; at
 * these rows it is 2.1 to 3.1 tiles.
 */
export const VEHICLE_TRACK_FOOTPRINT: Readonly<Record<string, TrackFootprint>> = {
  // Model: tyre centre lines 1.505 m out, tyres 0.545 m wide (all six within 7 mm of each other).
  // Real, a heavy wheeled carrier 3.0 m wide (Boxer): wheel track 2.58 m (1.29 m out; one variant's published
  // figure), 415/80 R27 tyres (0.415 m). The model's hull is 3.70 m wide, 23% wider: its wheels stand 17% further
  // out and its tyres are 31% wider.
  apc_kipod: { gaugeTiles: 0.502, halfLengthTiles: 0.22, halfWidthTiles: 0.091 },
  // Model: 1.014 m out, tyres 0.471 m wide. Real, a 4x4 scout car 2.55 m wide (Fennek): 12.00 R20 tyres, about
  // 0.31 to 0.34 m; no published wheel track was found, and (2.55 - 0.34) / 2 = 1.11 m out is its upper bound.
  // The model's hull is the real width (2.48 m), but its tyres are 39 to 52% wider than the real ones; the rut
  // follows the tyre that is drawn.
  scout_shachaf: { gaugeTiles: 0.338, halfLengthTiles: 0.22, halfWidthTiles: 0.078 },
  // Model: 1.263 m out, tyres 0.427 m wide. Real, a 6x6 tactical truck 2.49 m wide (MTVR): wheel track 2.05 m
  // (1.03 m out), 16.00 R20 tyres (16 in, 0.41 m). The tyre agrees to 5%; the model's hull is 3.72 m wide, 49%
  // wider, and its wheels stand 23% further out.
  aa_remetz: { gaugeTiles: 0.421, halfLengthTiles: 0.22, halfWidthTiles: 0.071 },
  // Model: track centre lines 1.501 m out, tracks 0.687 m wide. Real, a heavy engineering vehicle on a tank hull
  // (the Puma, on the Centurion's): 3.38 m wide. No track width or track spacing was found in a source that could
  // be linked, so neither is stated here. The model's hull is 4.16 m wide, 23% wider, and its tracks are as wide
  // as the Namer's model (0.685 m).
  demo_tzav: { gaugeTiles: 0.5, halfLengthTiles: 0.28, halfWidthTiles: 0.114 },
};

/** The footprint a vehicle's marks are laid with: its own measured row if it
 *  has one, else its kind's. `null` for an id outside `VEHICLE_TRACK_KIND`. */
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
 * not real driving -- resets the accumulator instead of drawing a phantom
 * straight-line track across the map from wherever the entity used to be.
 * The fastest roster ground vehicle in `VEHICLE_TRACK_KIND` is `moto_rpg`
 * at 3.4 tiles/s, 0.17 tile at the sim's 20 Hz tick -- 1.0 tile is
 * comfortably (~6x) above that, so this only ever trips on a genuine jump,
 * never on ordinary acceleration.
 */
export const MAX_PLAUSIBLE_TRACK_STEP_TILES = 1.0;

export interface TrackAccumResult {
  /** Carried remainder below `STAMP_SPACING_TILES`, tiles. */
  readonly accumTiles: number;
  /** How many stamps this tick's movement crossed -- 0 or 1 for every
   *  roster vehicle today; the caller loops this many times rather than
   *  assuming at most one, since a future faster vehicle could cross more
   *  than one spacing in a single tick. */
  readonly stamps: number;
}

/**
 * One sim tick's worth of accumulator bookkeeping -- pure, so it is testable
 * with plain numbers. `dx`/`dy` are this tick's position delta in tiles
 * (`ThreeRenderer.snapshot`'s own `curX[i] - prevX[i]`/`curY[i] - prevY[i]`,
 * already computed there for `entitySpeed`).
 */
export function stepTrackAccum(accumTiles: number, dx: number, dy: number): TrackAccumResult {
  const dist = Math.hypot(dx, dy);
  if (dist > MAX_PLAUSIBLE_TRACK_STEP_TILES) {
    return { accumTiles: 0, stamps: 0 };
  }
  let acc = accumTiles + dist;
  let stamps = 0;
  while (acc >= STAMP_SPACING_TILES) {
    acc -= STAMP_SPACING_TILES;
    stamps++;
  }
  return { accumTiles: acc, stamps };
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
