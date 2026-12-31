// Buildings as first-class sim objects (GDD §5 terrain, ART_PIPELINE §6).
//
// A structure is a set of tiles that blocks movement, absorbs fire, shelters
// a garrison, and leaves passable rubble when it comes down. Masonry is not
// armour: it does not roll on the penetration curve — it soaks damage scaled
// by what the round is actually good for. A rifle bullet does essentially
// nothing to a wall; a mortar shell does a great deal.

import { fx, ONE, type Fx } from './fixed';
import { GARRISON_RANGE_BONUS, ROUT_AFTER_TICKS, SUPP_DECAY, SUPP_DECAY_LAMBDA_TICK, WOUND_MAX_RADIUS_TILES, WOUND_MAX_SECONDS } from './tuning';

export interface StructureTypeJson {
  id: string;
  name?: string;
  /** Structural integrity per tile of footprint. */
  hp_per_tile: number;
  /** How many units can fight from inside. 0 = not garrisonable. */
  garrison_slots?: number;
  /** Cover level left behind on the rubble. */
  rubble_cover?: number;
  /** Presentation only: drawn wall height in px. */
  height_px?: number;
  /** Presentation only: palette key for the walls. */
  color?: string;
  /** Presentation only: the palette step a mesh building's `wall` role draws,
   *  EXACTLY ("band.index"), instead of the lit step of the slice `color`
   *  starts. For a wall whose wanted tone is the lightest step of its band,
   *  which no `color` key can draw (the T-wall, #643). */
  wall_tone?: string;
  /** Presentation only: a self-lit term on the `wall` role, as a fraction of
   *  its albedo (0..0.25). Lifts a face the scene sun never reaches without
   *  touching the sun or the shared lights (the T-wall, #643). */
  wall_self_lit?: number;
  /** ROE cost when the player levels it (GDD §6). */
  roe_penalty?: number;
  /** Which side this structure builds units for, if any. See `producesFor`
   *  on `StructureType` below for the whole account. */
  produces_for?: number;
  /** Field works (#277): the default OWNER of a structure of this type, -1 neutral (the seven
   *  civilian types, and every shipped type today), 0 or 1 a side. Overridable per mission
   *  placement (`structures[].owner`). Distinct from `produces_for`: an owned structure is
   *  a TARGET to the other side once that side has seen it (`Sim.stKnown`), whatever it builds.
   *  A plain number, not a literal union: literal unions break JSON-module call sites. */
  owner?: number;
  /** Field works (#277): a type the player can raise in a mission (spec §4). Absent = not
   *  buildable. `cost` mirrors a unit's cost shape; `footprint` is [width, height] in tiles,
   *  default [2, 2]; `unlock` is the unit schema's gate shape, read by the runtime (Task 5),
   *  never by the sim. */
  buildable?: {
    cost: { logistics: number; intel?: number };
    build_time_s: number;
    footprint?: readonly number[];
    unlock?: unknown;
    /** GH-73 (B1): a run type, laid as a line of 1x1 tiles (see `StructureBuildable.run`). */
    run?: boolean;
    /** GH-73 (B4): only a blade unit (`demolition_method: "blade"`, the D9) may build it (see `StructureBuildable.bladeOnly`). */
    blade_only?: boolean;
  };
  /** Field works (#277, spec §3): what a COMPLETE structure owned by side 0 or 1 does to its
   *  own side's units. Absent = nothing (every shipped type today). */
  aura?: StructureAuraJson;
  /** GH-277 follow-on: a constructible production building. On completion it opens a second F4
   *  serial line (`MissionRuntime.appendLine`) where the player placed it. `roles`, when given,
   *  is the subset of unit roles that line builds (absent = the whole menu); `build_time_mult`
   *  (1.0..2.0, default 1.0) scales the build time of every item on that line. Distinct from
   *  `produces_for`: this type is NEVER the convoy rear and earns no income. Requires `buildable`
   *  and owner 0 (validate_works.mjs). */
  production?: { roles?: string[]; build_time_mult?: number };
  /** GH-707: an aid post. A carried wounded unloaded within `admit_radius` tiles is admitted
   *  and treated for `treat_s`; idle friendly medics within `dispatch_radius` tiles are sent
   *  to wounded within that radius of the post. Absent = not an aid post (every shipped type). */
  aid?: { admit_radius: number; treat_s: number; dispatch_radius: number };
  /** GH-1438 E1: a compound gate (docs/campaign/civilian-drama.md section 2). It stands blocked like any
   *  structure, opens when a living, surface, standing ground unit of side `opens_for` (0, the KDF: the only
   *  value the schema admits) comes within `open_radius_tiles` (an integer, 1..8) of its centroid, and shuts
   *  `hold_open_s` (0..30, default 3) after the last one left, never on anything standing in it. Each swing
   *  takes `swing_s` (1..10, default 2). Absent = not a gate (every shipped type). Never `per_tile`: the two
   *  leaves are one structure. */
  gate?: { open_radius_tiles: number; hold_open_s?: number; swing_s?: number; opens_for?: number };
  /** Chest-high: blocks movement and shields whoever is hugging it, but you
   *  shoot over it rather than at it. A compound built from sight-blocking
   *  masonry is a blind box -- its garrison cannot fire out, so the wall
   *  protects the besieger. Default false: everything else is a building. */
  low_profile?: boolean;
  /** Cover level 0-3 this gives to a unit fighting from immediately behind it,
   *  while it still stands. The companion to rubble_cover, which is what is
   *  left once it does not. Only consulted for a low_profile type. */
  standing_cover?: number;
  /** Cover level 0-3 a unit inside fights with, against suppression and
   *  detection. Default 3 (lead ruling 2026-10-14, GH-280). */
  garrison_cover?: number;
  /** Storeys; each above the ground lifts a garrison's eye one elevation
   *  level. Default 1. */
  floors?: number;
  /** GH-34: tiles a garrisoned unit's direct-fire range and effective range grow by inside THIS
   *  building (so an apartment block can out-reach a shed). Absent = the global
   *  `GARRISON_RANGE_BONUS` (1 tile), so a structure that does not author it is exactly as it was.
   *  A field work's `aura.garrison.range_bonus` still adds on top. */
  garrison_range_bonus?: number;
  /** A linear run of arbitrary length -- a wall, a fence -- whose tiles each
   *  stand alone: the map loader gives every tile its own structure and its own
   *  HP, and the renderer stamps a sprite per tile. Length is exactly what makes
   *  footprint-wide HP wrong here. Flood-filled, a perimeter would be one object
   *  whose entire ring unblocks the instant it dies, so breaching one panel
   *  would delete the whole compound. */
  per_tile?: boolean;
  /** GH-66 barriers (S1): this structure is a barrier. Absent = every structure shipped today, byte for byte.
   *  Requires `per_tile`, so a breach opens one tile. `blocks` names the mask a barrier writes: `"all"` (the
   *  default) is `blocked`, as every structure does; `"wheeled"` is the vehicle-only `barrierWheel` column, so
   *  foot units cross and wheels and tracks do not (a `wheeled` barrier must be `low_profile`: it never
   *  occludes). `resist` is a per-weapon-class multiplier ON TOP OF `STRUCT_DAMAGE`, classes left out keep 1. */
  barrier?: { blocks?: string; resist?: Record<string, number>; foot_cost?: number };
}

/** One `aura.area` effect (spec §3): who it touches and what it gives them. `affects` is
 *  'foot' | 'vehicle' | 'any', typed as a plain string because literal unions break
 *  JSON-module call sites. */
export interface AreaEffectJson {
  radius: number;
  affects: string;
  heal_per_s?: number;
  heal_cap?: number;
  repair_per_s?: number;
  repair_components_s?: number;
  accuracy_mult?: number;
  /** E1 (GH-709), units only: the effect holds only while the carrier is not moving. */
  stationary?: boolean;
  /** GH-298 (officers S3), units only, an officer's: suppression recovers this many times faster (1..1.5). */
  supp_recovery_mult?: number;
  /** GH-298, an officer's: a pinned soft unit routs after this many times ROUT_AFTER_TICKS (1..2). */
  rout_delay_mult?: number;
  /** GH-298, an officer's: covered shooters spread their fire (read by `selectTarget`, S4). */
  fire_distribution?: boolean;
  /** GH-298, an officer's: demolition and tunnel-charge work, and construction, run this many times faster,
   *  authored as an integer ratio `[num, den]` (1..1.5) so the load is an exact `fx.div` (10/7 -> 93622). */
  work_rate_mult?: readonly number[];
  build_rate_mult?: readonly number[];
  /** GH-3282 (missile resupply S2): a covered unit gets one round back every this many seconds into a weapon `magazine`
   *  below its load (the clock and what stops it: `Sim.stepRestock`). On a unit the effect must be `stationary`: a
   *  carrier hands rounds out only while it stands. A structure with no owner still projects THIS field, to the side it
   *  produces for (`aidSideOf`); every other field stays an owned structure's. */
  restock_s?: number;
}

/** GH-298 (officers S3): one `aura.hostile_area` effect, an officer's: ENEMY units in `stance` within `radius` read
 *  `signature_mult` times their signature to side-0 observers. `stance` is `ambush` only. */
export interface HostileAreaJson {
  radius: number;
  stance: string;
  signature_mult: number;
}

/** The `aura` block. No `supp_cover`: #606 shipped `garrison_cover` instead (pre-flight). */
export interface StructureAuraJson {
  area?: AreaEffectJson[];
  /** Bonuses for whoever is garrisoned inside. `range_bonus` (tiles, direct fire only) is ON
   *  TOP of the building's own bonus (`garrison_range_bonus`, GARRISON_RANGE_BONUS when unauthored);
   *  `sight_bonus` (tiles) adds to sight from the window. */
  garrison?: { range_bonus?: number; sight_bonus?: number };
  /** The structure itself as an eye of its owner's side (Task 7): `sight` and `optics` as a
   *  unit's, and `tunnel_radius` (tiles, 0/absent = none) inside which any tile of a route
   *  identifies it to the owner, with NO line-of-sight test. */
  sensor?: { sight: number; optics: number; tunnel_radius?: number };
}

/** `affects` codes. Air is excluded from every area scope (nothing lands). */
export const AFFECTS_FOOT = 0;
export const AFFECTS_VEHICLE = 1;
export const AFFECTS_ANY = 2;
/** E1 (GH-709), units only: the carrier's own riders, wherever it is (air carriers too). */
export const AFFECTS_PASSENGERS = 3;

/** A parsed area effect, every value Q16.16 or ticks, fixed at load. Zero (or ONE for
 *  `accMult`) means the field is absent. */
export interface AreaEffect {
  radiusSq: Fx;
  affects: number;
  /** Fraction of max HP restored a tick: (heal_per_s ?? repair_per_s) / ticks per second. */
  healRate: Fx;
  /** HP fraction healing stops at: heal_cap, default ONE when a rate is authored, else 0. */
  healCap: Fx;
  /** Covered, undamaged ticks that clear component kills; 0 = none. */
  compTicks: number;
  accMult: Fx;
  /** E1 (GH-709), units only: applies only while the carrier is not moving. Always false
   *  on a structure (the parser refuses the field there). */
  stationary: boolean;
  /** GH-298 (officers S3), units only. Per-tick suppression decay, SUPP_DECAY when the field is absent: the
   *  recipient keeps the SMALLEST (fastest recovery) over covering effects. */
  suppDecay: Fx;
  /** GH-298: pinned ticks before a soft unit routs, ROUT_AFTER_TICKS when absent; the recipient keeps the largest. */
  routTicks: number;
  /** GH-298: covered shooters spread their fire (S4). */
  distribute: boolean;
  /** GH-298: work and build rate multipliers, ONE when absent; the recipient keeps the largest. */
  workRate: Fx;
  buildRate: Fx;
  /** GH-298: true when the effect authors any officer field above, so the loader can refuse one on a non-officer. */
  officer: boolean;
  /** GH-3282: ticks a round of restock takes under this effect, 0 when it restocks nothing. The recipient keeps the
   *  SMALLEST non-zero value over covering effects (two supply points do not add up). */
  restockTicks: number;
}

/** GH-3282: the longest `restock_s` an effect may author, in seconds. The schemas say the same. */
export const MAX_RESTOCK_S = 600;

/** GH-3282: `restock_s` to whole ticks, once at load: seconds x ticks a second, truncated, as `repair_components_s` is.
 *  Absent is 0 (the effect restocks nothing). Refused: a value that is not a number above 0, one over MAX_RESTOCK_S, one
 *  under a tick, and one on a unit effect that is not `stationary`. */
function restockTicksFromJson(owner: string, e: AreaEffectJson, ticksPerSecond: number, forUnit: boolean): number {
  const s = e.restock_s;
  if (s === undefined) return 0;
  if (!(s > 0) || s > MAX_RESTOCK_S) throw new Error(`${owner}: aura restock_s must be above 0 and at most ${MAX_RESTOCK_S}, got ${s}`);
  if (forUnit && e.stationary !== true) throw new Error(`${owner}: aura restock_s on a unit needs stationary: true (a carrier restocks only while it stands)`);
  const ticks = fx.toInt(fx.mul(fx.from(s), fx.fromInt(ticksPerSecond)));
  if (ticks < 1) throw new Error(`${owner}: aura restock_s ${s} is under one tick`);
  return ticks;
}

/** GH-298 (officers S3): a parsed `hostile_area` effect, fixed at load. */
export interface HostileAreaEffect {
  radiusSq: Fx;
  /** The signature multiplier, Q16.16; the target keeps the largest over covering effects. */
  sigMult: Fx;
}

/** A parsed `aura.sensor`, Q16.16, fixed at load. */
export interface StructureSensor {
  sight: Fx;
  sightSq: Fx;
  optics: Fx;
  /** Squared tunnel radius; 0 = the sensor reads no routes. */
  tunnelRadiusSq: Fx;
}

export interface StructureAura {
  area: AreaEffect[];
  /** GH-3282: true when an area effect restocks (`restockTicks` above 0): the one thing a structure with no owner projects. */
  supplies: boolean;
  rangeBonus: Fx;
  sightBonus: Fx;
  sensor: StructureSensor | null;
}

/** A parsed `production` block (GH-277 follow-on), fixed at load. */
export interface StructureProduction {
  /** The unit roles this type's line builds, or null = the whole menu. */
  roles: readonly string[] | null;
  /** Build-time multiplier, Q16.16, ONE by default. Items on the line take `ceil(base x mult)` ticks. */
  buildMult: Fx;
}

export interface StructureType {
  /** GH-73 (B2): the type carries a `barrier` block. Read by the app alone (a demolish order on one reads "Breach");
   *  the sim decides nothing on it. False for every shipped type. */
  barrier: boolean;
  /** GH-66 (S1): the tiles of this type stop wheels and tracks only (`barrier.blocks: "wheeled"`), written to
   *  the hashed `barrierWheel` column and not to `blocked`. False for every shipped type. */
  barrierWheeled: boolean;
  /** GH-73 B5 (GH-66 S4): `barrier.foot_cost`, the extra flow-field cost a foot unit pays to ENTER one of this type's tiles,
   *  in the field's units (`COST_ORTH` 10 is one open tile). 0 for every type without one; only a `wheeled` barrier has one. */
  footCost: number;
  /** GH-73 B5: the matched slowdown, `COST_ORTH / (COST_ORTH + footCost)` as Q16.16, made once here. A foot unit standing on
   *  one of this type's tiles walks at this fraction of its speed, so the time a crossing takes is the cost the field charged
   *  for it. ONE when `footCost` is 0. */
  footSlow: Fx;
  /** GH-66 (S1): `barrier.resist` as one Q16.16 multiplier per weapon class (`WEAPON_CLASS_NAMES` order), ONE for
   *  a class the type does not name. Null when the type has none, so a type with no resist takes no multiply at
   *  all and the damage path is the one it was. */
  resist: Int32Array | null;
  /**
   * Which side this structure builds units for, or -1 for none.
   *
   * ONLY production structures carry a production side (field works' `owner`,
   * below, is the separate question of whose building it is). The seven civilian types are
   * neutral terrain -- HP, garrison slots and an ROE penalty, but no faction --
   * because nothing needed one until the camp did, and giving all of them a
   * side would have been a much larger change for no present gain.
   *
   * While a living structure whose type matches a side stands, that side's
   * `requestBuild` deploys beside it (`MissionRuntime.productionAnchor`), and
   * destroying the last one stops that side's production outright. A mission
   * with no such structure falls back to its own `player_start`, which is what
   * keeps every mission authored before this feature working untouched.
   */
  producesFor: number;
  /** Field works (#277): the default owner, -1 neutral. See StructureTypeJson.owner. */
  owner: number;
  /** Field works (#277): how this type is raised, or null when it cannot be. `buildStep` is the
   *  Q16.16 progress one builder at rate ONE adds per tick: ONE / (build_time_s x ticks per
   *  second), integer division, so a 20 s type is 65536 / 400 = 163 (truncated from 163.84).
   *  `fw` x `fh` is the footprint, origin at the site's (x, y), the top-left tile. */
  buildable: StructureBuildable | null;
  id: string;
  /** Display name for the HUD. */
  name: string;
  hpPerTile: Fx;
  garrisonSlots: number;
  rubbleCover: number;
  heightPx: number;
  color: string;
  /** ROE cost when the player levels it. */
  roePenalty: number;
  /** Shoot over it, not through it. See StructureTypeJson.low_profile. */
  lowProfile: boolean;
  /** Cover for whoever fights from behind it while it stands. */
  standingCover: number;
  /** See StructureTypeJson.garrison_cover. */
  garrisonCover: number;
  /** See StructureTypeJson.floors. */
  floors: number;
  /** See StructureTypeJson.garrison_range_bonus: Q16.16 tiles, `GARRISON_RANGE_BONUS` when unauthored. */
  garrisonRangeBonus: Fx;
  /** Field works: the parsed `aura`, null when the type has none. */
  aura: StructureAura | null;
  /** GH-277 follow-on: the parsed `production` block, null when completing this type opens no line. */
  production: StructureProduction | null;
  /** GH-707: the parsed `aid` block, null when the type is not an aid post. */
  aid: StructureAid | null;
  /** GH-1438 E1: the parsed `gate` block, null when the type is not a gate. */
  gate: StructureGate | null;
  /** A linear run whose tiles are each their own structure -- walls, fences.
   *  See StructureTypeJson.per_tile. */
  perTile: boolean;
  /** Presentation only. See StructureTypeJson.wall_tone. */
  wallTone?: string;
  /** Presentation only. See StructureTypeJson.wall_self_lit. */
  wallSelfLit?: number;
}

/** GH-707: a parsed `aid` block, Q16.16 squared radii and whole ticks, fixed at load. */
export interface StructureAid {
  admitRadiusSq: Fx;
  treatTicks: number;
  dispatchRadiusSq: Fx;
}

/** GH-1438 E1: a parsed `gate` block. Integers only: no fixed-point multiply anywhere in it. */
export interface StructureGate {
  /** The side whose units open it (0). */
  opensFor: number;
  /** `open_radius_tiles` squared, in Q8.8 squared units (tile^2 x 65536): the form the near test
   *  compares `((dx >> 8)^2 + (dy >> 8)^2)` against, as `SHEPHERD_RADIUS_SQ` does. At most 8 x 8 x 65536. */
  radiusSq: number;
  /** `open_radius_tiles` in Q8.8 (tile x 256): the per-axis early reject. */
  radiusQ8: number;
  /** `hold_open_s` x ticks per second. */
  holdTicks: number;
  /** `swing_s` x ticks per second. */
  swingTicks: number;
}

/** GH-1438 E1: the four states of a gate (`Sim.structures.gate`). OPENING always completes; CLOSING reverses
 *  to OPEN the tick an opening unit is near again, and holds (its timer does not run) while anything stands
 *  in the gate. The tiles are blocked in CLOSED and OPENING only. */
export const GATE_CLOSED = 0;
export const GATE_OPENING = 1;
export const GATE_OPEN = 2;
export const GATE_CLOSING = 3;

/** Most tiles a gate's radius may reach (the schema's maximum). */
export const GATE_MAX_RADIUS_TILES = 8;

/** Parse a `gate` block (GH-1438 E1). Every field is an authored integer, refused here if it is not one
 *  inside the schema's range, so the sim never sees a fractional radius or a seconds value that does not
 *  land on a whole tick. */
function gateFromJson(json: StructureTypeJson, ticksPerSecond: number): StructureGate | null {
  const g = json.gate;
  if (g === undefined) return null;
  if (json.per_tile === true) throw new Error(`structure type ${json.id}: a gate is one structure, not per_tile`);
  const intIn = (v: number, lo: number, hi: number, what: string): number => {
    if (!Number.isInteger(v) || v < lo || v > hi) throw new Error(`structure type ${json.id}: gate ${what} must be an integer ${lo}..${hi}, got ${v}`);
    return v;
  };
  const r = intIn(g.open_radius_tiles, 1, GATE_MAX_RADIUS_TILES, 'open_radius_tiles');
  const hold = intIn(g.hold_open_s ?? 3, 0, 30, 'hold_open_s');
  const swing = intIn(g.swing_s ?? 2, 1, 10, 'swing_s');
  const opensFor = intIn(g.opens_for ?? 0, 0, 0, 'opens_for');
  return { opensFor, radiusSq: r * r * 65536, radiusQ8: r * 256, holdTicks: hold * ticksPerSecond, swingTicks: swing * ticksPerSecond };
}

/** Parse an `aid` block (GH-707). Authored floats cross into fixed point once, here. */
function aidFromJson(json: StructureTypeJson, ticksPerSecond: number): StructureAid | null {
  const a = json.aid;
  if (a === undefined) return null;
  for (const r of [a.admit_radius, a.dispatch_radius]) {
    if (!(r >= 0 && r <= WOUND_MAX_RADIUS_TILES)) {
      throw new Error(`structure type ${json.id}: aid radii must be 0..${WOUND_MAX_RADIUS_TILES} tiles, got ${r}`);
    }
  }
  if (!(a.treat_s <= WOUND_MAX_SECONDS)) {
    throw new Error(`structure type ${json.id}: aid treat_s must be <= ${WOUND_MAX_SECONDS} s, got ${a.treat_s}`);
  }
  const admit = fx.from(a.admit_radius);
  const dispatch = fx.from(a.dispatch_radius);
  const treatTicks = fx.toInt(fx.mul(fx.from(a.treat_s), fx.fromInt(ticksPerSecond)));
  if (treatTicks < 1) throw new Error(`structure type ${json.id}: aid treat_s ${a.treat_s} is under one tick`);
  return { admitRadiusSq: fx.mul(admit, admit), treatTicks, dispatchRadiusSq: fx.mul(dispatch, dispatch) };
}

/** Parse a `production` block (GH-277 follow-on). The multiplier crosses into fixed point once, here. */
function productionFromJson(json: StructureTypeJson): StructureProduction | null {
  const p = json.production;
  if (p === undefined) return null;
  if (json.buildable === undefined) throw new Error(`structure type ${json.id}: production needs a buildable block`);
  const mult = fx.from(p.build_time_mult ?? 1);
  if (mult < ONE || mult > 2 * ONE) throw new Error(`structure type ${json.id}: production build_time_mult ${p.build_time_mult}, expected 1.0..2.0`);
  if (p.roles !== undefined && p.roles.length === 0) throw new Error(`structure type ${json.id}: production roles is empty (omit it for the whole menu)`);
  return { roles: p.roles === undefined ? null : [...p.roles], buildMult: mult };
}

/** See StructureType.buildable. */
export interface StructureBuildable {
  costLogistics: number;
  costIntel: number;
  buildStep: Fx;
  /** The authored `unlock` gate, opaque: only the runtime reads it (Task 5). */
  unlock: unknown;
  fw: number;
  fh: number;
  /** GH-73 (B1): a run type. `construct` may name a direction and a length of 1..MAX_RUN_TILES, and the site stakes
   *  and builds one tile at a time. Only a `per_tile` type with a [1, 1] footprint may be one. */
  run: boolean;
  /** GH-73 (B4): blade work. Only a unit whose `demolition_method` is `"blade"` (the D9) takes a `construct` order for it,
   *  opens its site or joins it; any other builder in the order is passed over, as a non-builder is. The berm. */
  bladeOnly: boolean;
}

/** Parse a `buildable` block. `ticksPerSecond` is passed in by the Sim (its
 *  TICKS_PER_SECOND) so the clock has one source and this module imports nothing. */
function buildableFromJson(json: StructureTypeJson, ticksPerSecond: number): StructureBuildable | null {
  const b = json.buildable;
  if (b === undefined) return null;
  // Seconds cross into fixed point once, here (invariant 2), exactly as a
  // unit's demolition_time_s does; everything after is integer.
  const ticks = fx.toInt(fx.mul(fx.from(b.build_time_s), fx.fromInt(ticksPerSecond)));
  if (ticks < 1) throw new Error(`structure type ${json.id}: build_time_s ${b.build_time_s} is under one tick`);
  const fp = b.footprint ?? [2, 2];
  const fw = fp[0] ?? 2;
  const fh = fp[1] ?? 2;
  if (fp.length !== 2 || fw < 1 || fh < 1) throw new Error(`structure type ${json.id}: footprint must be [w, h], each >= 1`);
  const run = b.run === true;
  if (run && json.per_tile !== true) throw new Error(`structure type ${json.id}: a run type must be per_tile`);
  if (run && (fw !== 1 || fh !== 1)) throw new Error(`structure type ${json.id}: a run type's footprint must be [1, 1]`);
  return {
    costLogistics: b.cost.logistics,
    costIntel: b.cost.intel ?? 0,
    unlock: b.unlock,
    // The tree's integer-divide idiom: the dividend is made exactly divisible
    // first, so no fraction is ever produced (`fixed.ts`).
    buildStep: (ONE - (ONE % ticks)) / ticks,
    fw,
    fh,
    run,
    bladeOnly: b.blade_only === true,
  };
}

/**
 * Parse an `aura.area` list -- a structure's (#277) or, since E1 (GH-709), a unit's. Every
 * authored float crosses into fixed point once, here, through `fx.from` (invariant 2). A
 * per-second rate becomes a per-tick one by ROUNDED integer division of the fixed value, so
 * no float arithmetic is done on the data: 0.010/s is fx.from 655, (655 + 10) / 20 = 33 raw;
 * 0.0075/s is 492, (492 + 10) / 20 = 25 raw. (Truncating, `fx.div`, would give 32 for the
 * medic.) `forUnit` admits the two unit-only parts, `affects: "passengers"` and
 * `stationary`; a structure refuses both, naming the field. `owner` prefixes every error.
 */
export function areaEffectsFromJson(
  owner: string,
  effects: readonly AreaEffectJson[],
  ticksPerSecond: number,
  forUnit: boolean,
): AreaEffect[] {
  const area: AreaEffect[] = [];
  for (const e of effects) {
    const affects =
      e.affects === 'foot'
        ? AFFECTS_FOOT
        : e.affects === 'vehicle'
          ? AFFECTS_VEHICLE
          : e.affects === 'any'
            ? AFFECTS_ANY
            : forUnit && e.affects === 'passengers'
              ? AFFECTS_PASSENGERS
              : -1;
    if (affects < 0) {
      const expected = forUnit ? 'foot, vehicle, any or passengers' : 'foot, vehicle or any';
      throw new Error(`${owner}: aura affects "${e.affects}", expected ${expected}`);
    }
    if (!forUnit && e.stationary !== undefined) throw new Error(`${owner}: aura stationary is for units only`);
    if (forUnit && e.repair_components_s !== undefined) {
      throw new Error(`${owner}: aura repair_components_s is for structures only`);
    }
    const r = fx.from(e.radius);
    if (r <= 0) throw new Error(`${owner}: aura radius must be > 0`);
    const perS = e.heal_per_s ?? e.repair_per_s;
    const healRate = perS === undefined ? 0 : ((fx.from(perS) + (ticksPerSecond >> 1)) / ticksPerSecond) | 0;
    const healCap = perS === undefined ? 0 : e.heal_cap === undefined ? ONE : fx.from(e.heal_cap);
    const compTicks =
      e.repair_components_s === undefined
        ? 0
        : fx.toInt(fx.mul(fx.from(e.repair_components_s), fx.fromInt(ticksPerSecond)));
    const officer =
      e.supp_recovery_mult !== undefined ||
      e.rout_delay_mult !== undefined ||
      e.fire_distribution !== undefined ||
      e.work_rate_mult !== undefined ||
      e.build_rate_mult !== undefined;
    if (!forUnit && officer) throw new Error(`${owner}: aura officer fields are for units only`);
    area.push({
      radiusSq: fx.mul(r, r),
      affects,
      healRate,
      healCap,
      compTicks,
      accMult: e.accuracy_mult === undefined ? ONE : fx.from(e.accuracy_mult),
      stationary: e.stationary === true,
      suppDecay: suppDecayFromMult(owner, e.supp_recovery_mult),
      routTicks: routTicksFromMult(owner, e.rout_delay_mult),
      distribute: e.fire_distribution === true,
      workRate: rateFromRatio(owner, 'work_rate_mult', e.work_rate_mult),
      buildRate: rateFromRatio(owner, 'build_rate_mult', e.build_rate_mult),
      officer,
      restockTicks: restockTicksFromJson(owner, e, ticksPerSecond, forUnit),
    });
  }
  return area;
}

/** GH-298 (officers S3): the top of the officer multiplier band, 1.5 in Q16.16 (ONE + HALF, an integer expression). */
const ONE_AND_A_HALF = ONE + (ONE >> 1);

/** GH-298 (officers S3): `supp_recovery_mult` (1..1.5) to a per-tick decay, once at load: fx.expNeg(lambda x mult).
 *  Absent, or exactly 1, keeps SUPP_DECAY itself, so a mult of 1 is the unaura'd decay to the bit. */
function suppDecayFromMult(owner: string, mult: number | undefined): Fx {
  if (mult === undefined) return SUPP_DECAY;
  const m = fx.from(mult);
  if (m < ONE || m > ONE_AND_A_HALF) throw new Error(`${owner}: aura supp_recovery_mult must be 1..1.5, got ${mult}`);
  if (m === ONE) return SUPP_DECAY;
  return fx.expNeg(fx.mul(SUPP_DECAY_LAMBDA_TICK, m));
}

/** GH-298: `rout_delay_mult` (1..2) to whole pinned ticks: ROUT_AFTER_TICKS x mult, truncated (1.5 -> 300). */
function routTicksFromMult(owner: string, mult: number | undefined): number {
  if (mult === undefined) return ROUT_AFTER_TICKS;
  const m = fx.from(mult);
  if (m < ONE || m > fx.fromInt(2)) throw new Error(`${owner}: aura rout_delay_mult must be 1..2, got ${mult}`);
  return fx.toInt(fx.mul(fx.fromInt(ROUT_AFTER_TICKS), m));
}

/** GH-298: an integer ratio `[num, den]` (1..1.5) to Q16.16 by `fx.div`, which truncates: [10, 7] -> 93622, [4, 3]
 *  -> 87381. `fx.from(10 / 7)` would round to 93623, and 100 ticks would land on 69, not 70 (G-NUM N-12). */
function rateFromRatio(owner: string, field: string, ratio: readonly number[] | undefined): Fx {
  if (ratio === undefined) return ONE;
  const [num, den] = ratio;
  if (ratio.length !== 2 || !Number.isInteger(num) || !Number.isInteger(den) || num < 1 || den < 1) {
    throw new Error(`${owner}: aura ${field} must be [num, den], two integers >= 1`);
  }
  const r = fx.div(fx.fromInt(num), fx.fromInt(den));
  if (r < ONE || r > ONE_AND_A_HALF) throw new Error(`${owner}: aura ${field} must be 1..1.5, got ${num}/${den}`);
  return r;
}

/** GH-298 (officers S3): an officer's `aura.hostile_area`, parsed. `stance` must be `ambush` (the only one the design
 *  reads), `signature_mult` 1..2. */
export function hostileAreaFromJson(owner: string, effects: readonly HostileAreaJson[]): HostileAreaEffect[] {
  const out: HostileAreaEffect[] = [];
  for (const e of effects) {
    if (e.stance !== 'ambush') throw new Error(`${owner}: aura hostile_area stance "${e.stance}", expected ambush`);
    const r = fx.from(e.radius);
    if (r <= 0) throw new Error(`${owner}: aura hostile_area radius must be > 0`);
    const m = fx.from(e.signature_mult);
    if (m < ONE || m > fx.fromInt(2)) throw new Error(`${owner}: aura hostile_area signature_mult must be 1..2, got ${e.signature_mult}`);
    out.push({ radiusSq: fx.mul(r, r), sigMult: m });
  }
  return out;
}

/** GH-34: a structure's own garrison range bonus, Q16.16 tiles. Unauthored = `GARRISON_RANGE_BONUS`, so only a type that names the field changes. */
function garrisonRangeBonusFromJson(json: StructureTypeJson): Fx {
  const b = json.garrison_range_bonus;
  if (b === undefined) return GARRISON_RANGE_BONUS;
  const bonus = fx.from(b);
  if (bonus < 0) throw new Error(`structure type ${json.id}: garrison_range_bonus must be >= 0`);
  return bonus;
}

/** Parse a structure's `aura` block; the area list through `areaEffectsFromJson`. */
function auraFromJson(json: StructureTypeJson, ticksPerSecond: number): StructureAura | null {
  const a = json.aura;
  if (a === undefined) return null;
  const area = areaEffectsFromJson(`structure type ${json.id}`, a.area ?? [], ticksPerSecond, false);
  let sensor: StructureSensor | null = null;
  if (a.sensor !== undefined) {
    const sight = fx.from(a.sensor.sight);
    if (sight <= 0) throw new Error(`structure type ${json.id}: aura sensor sight must be > 0`);
    const optics = fx.from(a.sensor.optics);
    if (optics <= 0) throw new Error(`structure type ${json.id}: aura sensor optics must be > 0`);
    const tr = fx.from(a.sensor.tunnel_radius ?? 0);
    if (tr < 0) throw new Error(`structure type ${json.id}: aura sensor tunnel_radius must be >= 0`);
    sensor = { sight, sightSq: fx.mul(sight, sight), optics, tunnelRadiusSq: fx.mul(tr, tr) };
  }
  return {
    area,
    supplies: area.some((e) => e.restockTicks > 0),
    rangeBonus: fx.from(a.garrison?.range_bonus ?? 0),
    sightBonus: fx.from(a.garrison?.sight_bonus ?? 0),
    sensor,
  };
}

/**
 * The weapon classes, in the order `STRUCT_DAMAGE` is indexed (the same order as `WEAPON_CLASS` in sim.ts; a test pins
 * the two together). `barrier.resist` names its classes from this list.
 */
export const WEAPON_CLASS_NAMES: readonly string[] = [
  'apfsds', 'heat', 'he', 'atgm', 'rpg', 'small_arms', 'hmg', 'autocannon', 'mortar', 'rocket', 'interceptor', 'demolition', 'directed_energy',
];

/** Largest `barrier.resist` multiplier: a barrier may shrug a class off (0) or take it a little harder (up to 2), not 100x. */
const MAX_RESIST = 2;

/**
 * Parse a `barrier` block (GH-66 S1). Everything the sim reads is an integer or Q16.16 made once, here (invariant 2).
 * Refused, by name: a barrier that is not `per_tile` (a breach would delete the whole run), one that is a gate, a `blocks`
 * other than `all` or `wheeled`, a `wheeled` barrier that is not `low_profile` (its tiles are not in `blocked`, so nothing
 * would draw it as an occluder: it would be a wall the sight line walks through only by accident), a `resist` naming a
 * class that is not a weapon class, and a multiplier outside 0..2.
 */
function barrierFromJson(json: StructureTypeJson): { wheeled: boolean; resist: Int32Array | null; footCost: number } {
  const b = json.barrier;
  if (b === undefined) return { wheeled: false, resist: null, footCost: 0 };
  const id = `structure type ${json.id}`;
  if (json.per_tile !== true) throw new Error(`${id}: a barrier must be per_tile, so a breach opens one tile`);
  if (json.gate !== undefined) throw new Error(`${id}: a gate is not a barrier`);
  const blocks = b.blocks ?? 'all';
  if (blocks !== 'all' && blocks !== 'wheeled') throw new Error(`${id}: barrier.blocks "${blocks}", expected "all" or "wheeled"`);
  if (blocks === 'wheeled' && json.low_profile !== true) {
    throw new Error(`${id}: a wheeled barrier must be low_profile (it never occludes: its tiles are not in the foot mask)`);
  }
  let resist: Int32Array | null = null;
  if (b.resist !== undefined) {
    const named = Object.keys(b.resist);
    if (named.length > 0) {
      resist = new Int32Array(WEAPON_CLASS_NAMES.length).fill(ONE);
      for (const cls of named) {
        const k = WEAPON_CLASS_NAMES.indexOf(cls);
        if (k < 0) throw new Error(`${id}: barrier.resist names "${cls}", which is not a weapon class`);
        const m = b.resist[cls];
        if (typeof m !== 'number' || !(m >= 0 && m <= MAX_RESIST)) throw new Error(`${id}: barrier.resist.${cls} ${String(m)}, expected 0..${MAX_RESIST}`);
        resist[k] = fx.from(m);
      }
    }
  }
  // GH-73 B5 (GH-66 S4): an integer 0..MAX_BARRIER_FOOT_COST, on a wheeled barrier only. A wall (`blocks: "all"`) is in the
  // foot mask: no foot unit ever enters its tile, so a cost there would be a number nothing pays.
  const footCost = b.foot_cost ?? 0;
  if (!Number.isInteger(footCost) || footCost < 0 || footCost > MAX_BARRIER_FOOT_COST) {
    throw new Error(`${id}: barrier.foot_cost ${String(footCost)}, expected an integer 0..${MAX_BARRIER_FOOT_COST}`);
  }
  if (footCost > 0 && blocks !== 'wheeled') throw new Error(`${id}: barrier.foot_cost needs blocks "wheeled" (a wall's tile is never entered on foot)`);
  return { wheeled: blocks === 'wheeled', resist, footCost };
}

/** GH-73 B5: the largest `barrier.foot_cost`, six open tiles' worth: wire at 30 is a quarter of walking speed, and a cost of
 *  60 a seventh. The flow field's column takes up to 255 (`MAX_FOOT_COST`); the data is held well inside it. */
export const MAX_BARRIER_FOOT_COST = 60;

/** GH-73 B5: `COST_ORTH / (COST_ORTH + cost)` as Q16.16, the speed a foot unit keeps on a tile of foot cost `cost`. Integer
 *  throughout (`fx.div` of two integers), so it is made the same on every machine. `COST_ORTH` is 10 (`flowfield.ts`),
 *  written here as a literal so `structures.ts` imports no pathing; `foot-cost.test.ts` pins the two together. */
export function footSlowFor(cost: number): Fx {
  return cost === 0 ? ONE : fx.div(fx.fromInt(10), fx.fromInt(10 + cost));
}

export function structureTypeFromJson(json: StructureTypeJson, ticksPerSecond: number): StructureType {
  if (json.owner !== undefined && json.owner !== -1 && json.owner !== 0 && json.owner !== 1) {
    throw new Error(`structure type ${json.id}: owner ${json.owner}, expected -1, 0 or 1`);
  }
  const barrier = barrierFromJson(json);
  return {
    barrier: json.barrier !== undefined,
    barrierWheeled: barrier.wheeled,
    footCost: barrier.footCost,
    footSlow: footSlowFor(barrier.footCost),
    resist: barrier.resist,
    id: json.id,
    name: json.name ?? json.id,
    hpPerTile: fx.from(json.hp_per_tile),
    garrisonSlots: json.garrison_slots ?? 0,
    rubbleCover: json.rubble_cover ?? 2,
    heightPx: json.height_px ?? 18,
    color: json.color ?? 'limestone.4',
    roePenalty: json.roe_penalty ?? 0,
    producesFor: json.produces_for ?? -1,
    owner: json.owner ?? -1,
    buildable: buildableFromJson(json, ticksPerSecond),
    perTile: json.per_tile ?? false,
    lowProfile: json.low_profile ?? false,
    standingCover: json.standing_cover ?? 2,
    garrisonCover: json.garrison_cover ?? 3,
    floors: json.floors ?? 1,
    garrisonRangeBonus: garrisonRangeBonusFromJson(json),
    aura: auraFromJson(json, ticksPerSecond),
    production: productionFromJson(json),
    aid: aidFromJson(json, ticksPerSecond),
    gate: gateFromJson(json, ticksPerSecond),
    ...(json.wall_tone !== undefined ? { wallTone: json.wall_tone } : {}),
    ...(json.wall_self_lit !== undefined ? { wallSelfLit: json.wall_self_lit } : {}),
  };
}

/**
 * Damage multiplier against masonry by weapon class, Q16.16. Indexed by the
 * WEAPON_CLASS table. Zero means the weapon cannot meaningfully hurt a
 * building, which is why clearing a town needs the right tools rather than
 * more rifles.
 */
export const STRUCT_DAMAGE = new Int32Array([
  16384, // apfsds 0.25 — a dart punches through and out again
  32768, // heat 0.5
  98304, // he 1.5
  39322, // atgm 0.6
  45875, // rpg 0.7
  655, // small_arms 0.01
  1966, // hmg 0.03
  7864, // autocannon 0.12
  91750, // mortar 1.4
  98304, // rocket 1.5
  0, // interceptor
  524288, // demolition 8.0
  0, // directed_energy: a beam cannot meaningfully hurt masonry
]);

/** Default seconds a demolition team holds station beside a building before
 *  it collapses, used when a unit's data omits `demolition_time_s`. Data is
 *  authored in real units and must not know the tick rate. */
export const DEMO_SECONDS = 5;
/** How close the team must be to a structure tile: squared tiles, Q16.16. */
export const DEMO_RANGE_SQ = 262144; // 4.0 tile^2 = 2 tiles
/** GH-3435: how far a team held after a breach must be from every building it could level before the hold ends. Wider
 *  than `DEMO_RANGE_SQ` on purpose: a team that stopped at the edge of reach walks just past it on its way round a
 *  corner (2.14 tiles seen) and comes back. Squared tiles, Q16.16. */
export const DEMO_CLEAR_RANGE_SQ = 409600; // 6.25 tile^2 = 2.5 tiles
/** How close a unit must be to walk in the door: squared tiles, Q16.16. */
export const GARRISON_ENTER_RANGE_SQ = 147456; // 2.25 tile^2 = 1.5 tiles
/** Suppression radius squared when a building comes down, Q16.16 tile². */
export const COLLAPSE_SHOCK_SQ = 589824; // 3 tiles
/** Suppression dealt to everyone near a collapse. */
export const COLLAPSE_SHOCK = 45875; // 0.7
/** Buildings at or above this ROE weight are protected sites: units will not
 *  autonomously fire on them, because levelling a mosque to kill two men in
 *  it is a decision a commander makes, not one a gunner drifts into. */
export const PROTECTED_ROE = 20;
/** Aimed fire at a building barely misses — it is a house, not a man. */
export const STRUCT_BASE_ACCURACY = 62259; // 0.95

/** How close a unit must be pressed against an obstacle before it starts
 *  cutting: squared tiles, Q16.16. Deliberately short — the decision can only
 *  be reached after walking right up to the thing. */
export const BREACH_RANGE_SQ = 409600; // 6.25 tile² = 2.5 tiles
/** Tile-window radius for the local obstacle scan, matching BREACH_RANGE_SQ. */
export const BREACH_TILES = 3;
/** How much extra walking a standing gate is worth, in COST_ORTH units — ten
 *  tiles. Under this, going round is cheap and the unit goes round; over it,
 *  the wall is genuinely in the way and gets cut. This is the knob that keeps
 *  gates the main event and breaches the pressure valve. */
export const BREACH_DETOUR_SLACK = 100;
