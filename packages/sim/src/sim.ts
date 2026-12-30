// The deterministic core. Commands in → 20 Hz tick → state + events out
// (invariant 4). Struct-of-arrays over typed arrays: no per-entity object
// allocation inside the hot loops — GC pauses are visible at 400 units.
// Event payloads (a handful per tick) are the one sanctioned allocation.
//
// Tick order is part of the contract (replays depend on it):
//   commands → digging → detection → surfacing → combat (target/face/fire) →
//   projectiles → strikes → kamikaze → sweep → movement → transport →
//   fields → garrison → placed-charge fuses → demolition → upkeep (suppression decay, pins,
//   cooldowns, APS reload) → tunnel charge (last, so the pin latched in
//   upkeep aborts a charge on the tick it lands).

import { fx, ONE, HALF, FX_MAX, type Fx } from './fixed';
import { Rng, seedStreams, streamNextU32 } from './rng';
import { DEVICE_HASH_MARK, DEVICE_RNG_SALT, MAX_DEVICES, deviceTypeFromJson, type DeviceType, type DeviceTypeJson } from './devices';
import { HASH_SEED, hashArray, hashWord } from './hash';
import { FlowField, DIR_NONE, DIR_DX, DIR_DY, DIR_VX, DIR_VY, COST_ORTH, COST_DIAG, FLOW_UNREACHABLE } from './flowfield';
import { assignFormation, type FormationUnit } from './formation';
import {
  FM_ARRIVE_AMBUSH,
  FM_CALL_CASUALTY,
  FM_CALL_CONTACT,
  FM_CALL_STAY,
  FM_CALL_STRIKE,
  FM_CLASS_NONE,
  FM_CONTACT,
  FM_DRILL_HALT,
  FM_DRILL_NONE,
  FM_DRILL_PRESS,
  FM_DRILL_SPRING,
  FM_FACE_TRAVEL,
  FM_FACING_NONE,
  FM_MARCH,
  FM_PACE_NONE,
  FM_SHAPE_RING,
  FM_SPRUNG,
  FM_VERB_ATTACK,
  FM_VERB_EITHER,
  FM_VERB_MOVE,
  aircraftCallOf,
  assignTemplate,
  checkpointsOf,
  compileFormation,
  eighthToward,
  fmExcludes,
  formationClassOf,
  routeWalk,
  type CompiledFormation,
  type FormationJson,
  type TemplateSlot,
  type TemplateUnit,
} from './formation-template';
import { hullCapsule, capsuleOverlap, closestSegmentPoints, bodyGapSq, pointBody } from './separation';
import { overmatchShift, penetrationHpCost } from './vehicle-health';
import {
  structureTypeFromJson,
  footSlowFor,
  STRUCT_DAMAGE,
  DEMO_SECONDS,
  DEMO_RANGE_SQ,
  GARRISON_ENTER_RANGE_SQ,
  COLLAPSE_SHOCK_SQ,
  COLLAPSE_SHOCK,
  STRUCT_BASE_ACCURACY,
  PROTECTED_ROE,
  BREACH_RANGE_SQ,
  BREACH_TILES,
  BREACH_DETOUR_SLACK,
  AFFECTS_FOOT,
  AFFECTS_VEHICLE,
  AFFECTS_PASSENGERS,
  areaEffectsFromJson,
  GATE_CLOSED,
  GATE_OPENING,
  GATE_OPEN,
  GATE_CLOSING,
  type AreaEffect,
  type AreaEffectJson,
  hostileAreaFromJson,
  type HostileAreaEffect,
  type HostileAreaJson,
  type StructureAid,
  type StructureAura,
  type StructureGate,
  type StructureType,
  type StructureTypeJson,
} from './structures';
import {
  pointAtDistance,
  routeLength,
  CHARGE_RANGE_SQ,
  CHARGE_SECONDS,
  SURFACE_SECONDS,
  SURFACE_VOLLEY,
  TRAIL_DECAY,
  TRAIL_DECAY_EVERY,
  TRAIL_MAX,
  TRAIL_SIGNATURE,
  TUNNEL_COLLAPSE_RADIUS,
  TUNNEL_COLLAPSE_SHOCK,
  TUNNEL_CAPACITY_DEFAULT,
  TUNNEL_ENTER_RANGE_SQ,
  type TunnelRouteJson,
} from './tunnels';
import { CELL_SHIFT, DetectionGrid, reachTiles } from './detection-grid';
import {
  K_DETECT,
  CONTACT_DECAY,
  SUSPECTED_AT,
  IDENTIFIED_AT,
  LOST_AT,
  FOCUS_LOST_TICKS,
  FOCUS_REACH_SLACK,
  GARRISON_RANGE_BONUS,
  MOTION_SIG,
  COVER_SIG,
  OCCL_PER_COVER,
  FIRING_SIG_TICKS,
  MIN_DETECT_DIST_SQ,
  COVER_HIT,
  FALLOFF_SCALE,
  TARGET_MOTION_MOD,
  MOVING_STANCE_MOD,
  SUPP_K,
  PEN_SIGMA_MULT,
  SIGMA_MIN,
  OBLIQ_MAX,
  ERA_SHAPED_MULT,
  ARC_60,
  ARC_120,
  SOFT_ARMOR_LIMIT,
  PEN_HURTS_MIN,
  ANTI_ARMOR_SOFT_RANK_SQ,
  COMP_CREW_SHAKEN,
  COMP_MOBILITY,
  COMP_FIREPOWER,
  COMP_BOTH,
  MOB_DAMAGED_PCT,
  FIELD_FIX_TICKS,
  FIELD_FIX_ASSIST_RADIUS,
  REPAIR_GAP,
  REPAIR_FLANK_CLEAR,
  REPAIR_FIELD_FIX_RATE,
  REPAIR_STEP_NONE,
  REPAIR_STEP_STUCK,
  REPAIR_STEP_GEAR,
  REPAIR_STEP_GUN,
  REPAIR_STEP_HP,
  SUPP_DECAY,
  PIN_AT,
  UNPIN_AT,
  SUPP_CAP,
  NEAR_MISS_RADIUS_SQ,
  COVER_SUPP,
  HARMLESS_SUPP,
  BOUNCE_SUPP_MULT,
  CREW_SHAKEN_SUPP,
  SUPP_STAT_DIVISOR,
  APS_INTERCEPTABLE_MASK,
  APS_VEL_F,
  APS_SAT_WINDOW,
  APS_SAT_PENALTY,
  APS_SAT_CAP,
  PROJ_SPEED,
  SCATTER_BASE,
  AMBUSH_SIG,
  VET_ACC_BONUS,
  VET_SUPP_BONUS,
  DEFAULT_TURN_DEG_S,
  AIM_OFF_HEADING_MAX,
  KNEEL_DROP_TICKS,
  KNEEL_RISE_TICKS,
  BOUND_FIRE_TICKS,
  BOUND_MOVE_TICKS,
  PIN_SPEED_SHIFT,
  ROUT_AFTER_TICKS,
  ROUT_SPEED_SHIFT,
  SURRENDER_REACH_SQ,
  SURRENDER_RALLY_REACH_SQ,
  SURRENDER_QUIET_TICKS,
  PRISONER_GUARD_REACH_SQ,
  PRISONER_PROCESS_TICKS,
  SEP_INSIDE_MIN,
  SEP_THRU_CLEAR,
  SEP_THRU_HELD,
  SEP_THRU_HOLD,
  SEP_THRU_HALT_TICKS,
  SEP_THRU_HALT_TILES_SQ,
  SEP_THRU_TICKS,
  SEP_THRU_TILES_SQ,
  SEP_VALVE_TICKS,
  SEP_PASS_TICKS,
  SEP_COS_45,
  SEP_FOLLOW_HALVINGS,
  ROUT_DISTANCE,
  SWEEP_ARRIVE_SQ,
  LOAD_RANGE_SQ,
  BAILOUT_DAMAGE_FRAC,
  BAILOUT_SHOCK,
  KAMIKAZE_STRIKE_SQ,
  SMOKE_MAX,
  SMOKE_DECAY,
  SMOKE_RADIUS,
  SMOKE_BLOCKS_AT,
  SMOKE_HIT_MULT,
  SMOKE_HIT_FLOOR,
  SMOKE_COOLDOWN,
  SMOKE_RANGE_SQ,
  FIRE_SUPPORT,
  FS_PRIORITY_CALL,
  PRIORITY_CALL_COOLDOWN_TICKS,
  PRIORITY_FREE_CALLS,
  STRIKE_SCATTER,
  FS_AIR_STRIKE,
  SWEEP_RADIUS_SQ,
  REGEN_DELAY_TICKS,
  REGEN_FRAC,
  REGEN_CAP,
  AURA_CADENCE_TICKS,
  AMBUSH_RADIUS_DEFAULT,
  MAX_PATROL_WAYPOINTS,
  MAX_SITES,
  MAX_RUN_TILES,
  MAX_SEAL_ANCHORS,
  BUILD_RANGE_SQ,
  MAX_BUILDERS,
  STAKE_HP_FRAC,
  BUILD_HP_FRAC,
  AIR_AIRBORNE,
  AIR_LANDING,
  AIR_LANDED,
  AIR_LIFTING,
  AIR_LAND_TICKS,
  AIR_LIFT_TICKS,
  AIR_GROUND_MIN_TICKS,
  LZ_SEARCH_TILES,
  AIR_WANT_NONE,
  AIR_WANT_LOAD,
  AIR_WANT_UNLOAD,
  AIR_WANT_DEPART,
  AIR_WANT_UNLOAD_AT,
  MAX_EVAC_POINTS,
  EVAC_REJOIN_TICKS,
  ADMITTED_AT_FIELD,
  WOUND_MAX_RADIUS_TILES,
  WOUND_MAX_SECONDS,
  WOUND_NONE,
  WOUND_DOWN,
  WOUND_STABILISED,
  WOUND_ADMITTED,
  WOUND_GONE,
  MAX_WOUNDED_PER_SIDE,
  WOUND_CRAWL_PERIOD_TICKS,
  WOUND_COVER_STOP,
  MEDIC_TREAT_REACH_SQ,
  MED_IDLE,
  MED_TO_WOUNDED,
  MED_TREATING,
  MED_CARRYING,
  MED_DELIVERING,
  MED_TENDING,
  MED_TENDING_ORDERED,
  MED_DRAGGING,
  MED_TO_WOUNDED_ORDERED,
  DRAG_RADIUS_TILES,
  DRAG_COVER_MIN,
  DRAG_HOLD_REACH_SQ,
  DRAG_FIRE_REACH_SQ,
  DRAG_KNEEL_TICKS,
  DRAG_MAX_TICKS,
  DRAG_WALK_UP_TICKS,
  MEDIC_FAR_PICK_EVERY,
  MEDIC_FAR_SQ,
  MEDIC_TAKEOVER_COST,
  TEND_QUIET_TICKS,
  TEND_PICK_EVERY,
  TEND_STAND_SQ,
  TEND_WALK_GIVE_UP_TICKS,
  WOUND_DEFAULT_BLEED_TICKS,
  TUNNEL_TILES_PER_S,
  FORMATION_ROWS,
  MAX_FORMATION_TYPES,
  MAX_FORMATION_GROUPS_PER_SIDE,
  type SupportKind,
  SPREAD_REACH_SQ,
  SETUP_BELL_DELAY_TICKS,
  SETUP_PLACEMENTS_PER_SIDE,
  K_DEVICE,
  DEVICE_EYE_RANGE,
  DEVICE_EYE_RANGE_SQ,
  DEVICE_SEARCH_RANGE_SQ,
  DEVICE_HALT_RANGE_SQ,
  BREACH_SECONDS,
  DEFUSE_SECONDS,
  DEFUSE_RANGE_SQ,
} from './tuning';
import { bestCoverTile, figuresStanding, rescuePriority, scaleDown, scarredShare } from './wounds';

/** GH-698: unloadAir's spread, the LZ and its 8 neighbours in (distance, tile
 *  index) order: the centre, the four edge neighbours, the four corners. */
const AIR_SPREAD_DX = [0, 0, -1, 1, 0, -1, 1, -1, 1] as const;
const AIR_SPREAD_DY = [0, -1, 0, 0, 1, -1, -1, 1, 1] as const;

/** #706: FIELD_FIX_ASSIST_RADIUS squared, Q16.16 square tiles (distSqFx's unit). */
const FIELD_FIX_ASSIST_RADIUS_SQ = fx.fromInt(FIELD_FIX_ASSIST_RADIUS * FIELD_FIX_ASSIST_RADIUS);
/** GH-10 S2: centres further apart than this on an axis (Q16.16 tiles, 8) are never repair-adjacent; `repairAdjacent`'s broad phase. */
const REPAIR_NEAR = fx.fromInt(8);

export const TICKS_PER_SECOND = 20;
/** Tick length in Q16.16 seconds (65536 / 20, rounded). Time IS the tick
 *  counter; DT exists only for rate integration, never for wall clocks. */
export const DT = 3277;

// ---------------------------------------------------------------------------
// Schema-shaped input (structural: the sim declares the shape, imports nothing)
// ---------------------------------------------------------------------------

export interface WeaponJson {
  id: string;
  type: string;
  range_tiles: number;
  effective_range_tiles?: number;
  accuracy: number;
  penetration?: number;
  damage?: number;
  splash_tiles?: number;
  suppression?: number;
  rof_per_min?: number;
  /** GH-3016: rounds this weapon holds. Absent is the unlimited stock. */
  magazine?: number;
  /** Read only to refuse it beside `magazine`: nothing reloads a weapon in the field yet (GH-3016). */
  reload_s?: number;
  min_range_tiles?: number;
  can_target?: string[];
  collateral_risk?: number;
  /** Fires while its unit is garrisoned; default true. False for indirect fire (G4). */
  fires_from_building?: boolean;
  /** E2 (GH-709): fires on a side-identified target with no sight line of its
   *  own, whatever its class. Absent is false; mortar and rocket are indirect
   *  by class either way. */
  indirect?: boolean;
  /** E3 (GH-709): the round bursts into `count` bomblets where it lands. */
  submunitions?: SubmunitionJson;
  /** GH-709 unit 9: the fraction of the tile-cover bonus (hit chance and
   *  suppression) this weapon ignores, 0-1. Absent is 0, every weapon's old rule. */
  cover_ignore?: number;
  /** E6 (GH-274 item 3): the timing of a `directed_energy` weapon. Required by the schema
   *  on that type and refused on any other. */
  beam?: BeamJson;
}

/** A `directed_energy` weapon's `beam` block, as authored (unit.schema.json `beam`). */
export interface BeamJson {
  dwell_s: number;
  heat_s: number;
  cooldown_s: number;
}

/** A beam's timing in whole ticks (E6 GH-274 item 3). Integers: no Fx needed. */
export interface BeamStats {
  dwellTicks: number;
  heatTicks: number;
  coolTicks: number;
}

/** E3's bomblet block, as authored (unit.schema.json `submunitions`). */
export interface SubmunitionJson {
  count: number;
  scatter_tiles: number;
  damage: number;
  splash_tiles: number;
  suppression?: number;
}

export interface UnitTypeJson {
  id: string;
  name?: string;
  role?: string;
  /** Read only by `formationClassOf` (the civilian faction has no formation class). */
  faction?: string;
  /** GH-859 P1a: an authored override of the derived formation class (a string, checked by
   *  `formationClassOf`, which throws naming the unit). */
  formation_class?: string;
  abilities?: readonly string[];
  /** Seconds of held station to bring a building down. Absent = DEMO_SECONDS. */
  demolition_time_s?: number;
  /** GH-3031: seconds of held station to blow a breach (the `breach` mode of `demolish`). Absent = BREACH_SECONDS. */
  breach_time_s?: number;
  /** How this unit takes a building apart. Absent means `charges`.
   *  Schema-constrained to charges|blade; typed loosely because JSON module
   *  imports widen string literals — same reason as `mobility.domain`. */
  demolition_method?: string;
  /** E6 (GH-274, item 2): a swarm is ONE entity standing for `count` members of `member_hp`
   *  each. The schema requires `hull.hp === count * member_hp`; the sim throws at registration
   *  if it is not. Absent for every other unit. */
  swarm?: { count: number; member_hp: number; spread_tiles: number; hit_mult?: number };
  /** E6 (GH-274, G1): the numbers of a `demolition_method: "placed"` charge. Required by the
   *  schema when the method is `placed`; the sim throws at registration if it is missing. */
  placed_charge?: {
    fuse_s: number;
    blast_tiles: number;
    damage: number;
    suppression: number;
    withdraw_tiles: number;
  };
  /** Seconds of held station to set a tunnel collapse charge. Absent = CHARGE_SECONDS. */
  tunnel_charge_time_s?: number;
  /** GH-7 S3: seconds of held work beside an identified device to clear it. Absent = DEFUSE_SECONDS (the lead's D3). */
  defuse_time_s?: number;
  /** Field works (#277): construction speed for a `construct` unit, a multiple of the
   *  type's build time. Absent = 1 (the D9 authors 1.5). */
  construct_rate?: number;
  /** GH-10 S2: the ordered repair job's numbers (`unit.schema.json`'s `repair` block, S1): each component step's quiet
   *  seconds, the hp fraction a second it restores alongside, and the fraction of max hp it stops at. Read only for a type
   *  that also has the `repair` ability (`validate:data` refuses one without the other). */
  repair?: { component_s: number; hp_per_s: number; hp_cap: number };
  /** Authored cost, mirroring data/schemas/unit.schema.json. Only `population` is
   *  read by the sim (UnitType.population); the rest are the app's and the balance
   *  tool's. The other keys are declared, not just `population`, because TypeScript's
   *  weak-type rule rejects a JSON module import whose `cost` (civilians.json:
   *  `{ logistics: 0 }`) shares no property with a type whose keys are all optional. */
  cost?: { logistics?: number; intel?: number; build_time_s?: number; population?: number };
  hull: {
    hp: number;
    armor: { front: number; side: number; rear: number; top?: number };
    era?: boolean;
    crew?: number;
    suppression_resistance?: number;
    /** Seats for infantry. 0 = carries nobody. */
    transport_slots?: number;
    /** Can ride inside a transport. Defaults from role — see FOOT_ROLES. */
    can_embark?: boolean;
    /** GH-707: men in the team, mirroring the GLB's figure count. Absent = 1. */
    figures?: number;
    /** GH-707: a lost man may fall wounded instead of dead. Absent = never. */
    wounds?: { wound_chance: number; bleed_s: number; type: string; in_place?: boolean };
    /** GH-707: when present, this carrier seats ONLY these roles. */
    can_carry?: readonly string[];
    /** GH-707: tiles around this unit inside which a friendly wounded does not bleed. */
    stabilise_radius?: number;
    aps?: {
      base_pk?: number;
      magazine?: number;
      reload_s?: number;
      /** GH-884: rounds held beyond the ready magazine. Absent = the unlimited stock (today's behaviour, byte for byte). */
      reserve?: number;
      /** GH-884: one round comes back per this many seconds of quiet. Absent = none comes back. */
      rearm_s?: number;
      ineffective_vs?: string[];
    };
  };
  mobility: {
    speed_tiles_s: number;
    turn_rate_deg_s?: number;
    domain?: string;
    /** Rides on wheels or tracks, so a boulder field stops it. Absent means
     *  `!FOOT_ROLES.has(role)` — see UnitType.wheeled for why role alone is
     *  not enough and this field has to exist. */
    wheeled?: boolean;
    /** Vehicle spacing (GH-421, V-R1): the hull as a capsule, in tiles. Present on exactly the
     *  vehicles that separate; absent, the unit is neither pushed nor pushes. */
    footprint?: { half_length_tiles: number; half_width_tiles: number; centre_along_tiles?: number };
    /** Fires only from a halt: gets down before its first shot and up again
     *  before it moves on. Absent means derived -- every armed foot unit that
     *  is not a kamikaze. See UnitType.haltsToFire. */
    halts_to_fire?: boolean;
    /** #706: running gear, `tracks` (absent) or `wheels`. Schema-constrained;
     *  typed loosely for the same JSON-widening reason as `domain`. */
    gear?: string;
  };
  sensors: {
    optics: number;
    sight_tiles: number;
    signature?: number;
    thermal?: boolean;
    firing_signature_mult?: number;
  };
  weapons?: WeaponJson[];
  /** GH-707: a medic (ability `rescue`): how far it looks, how long it treats, how fast it
   *  moves dragging (one man) or carrying (a stretcher team). */
  rescue?: { radius_tiles: number; treat_s: number; drag_speed_mult: number; carry_speed_mult: number; tend_radius_tiles?: number };
  /** E1 (GH-709): the field-works `aura.area` shape carried by a unit, plus the unit-only
   *  `affects: "passengers"` and `stationary`. Absent = none (every shipped unit). */
  aura?: {
    area?: AreaEffectJson[];
    /** GH-298 (officers S3), an officer's: ENEMY units in ambush near him read a larger signature to side 0. */
    hostile_area?: HostileAreaJson[];
    /** GH-298 (officers S6), the fires officer's fire-control eye: a side-0 indirect miss he can see lands closer. */
    observer?: { indirect_scatter_mult: number };
  };
  /** GH-298 (officers S1/S3): the block that makes this type an officer. Absent on every shipped unit. */
  officer?: { branch: string };
  /** GH-298 (officers S5): each order's parameters, keyed by ability (`unit.schema.json`). The sim parses the three
   *  orders it runs (`rally`, `assault_order`, `dig_in`); `call_strike` is run by the mission runtime (S6), and
   *  `smoke_and_bound` is the app's. */
  orders?: {
    rally?: { charges: number; cooldown_s: number; radius: number; self_signature_mult: number; self_signature_s: number };
    assault_order?: {
      charges: number;
      radius: number;
      duration_s: number;
      pin_at: number;
      supp_taken_mult: number;
      after_s: number;
      after_recovery_mult: number;
    };
    dig_in?: { charges: number; radius: number; settle_s: number; cover_step: number; cover_cap: number };
    call_strike?: { cooldown_s: number; free_calls: number; scatter_mult: number };
    smoke_and_bound?: Record<string, number>;
  };
}

/**
 * Roles that dismount and can ride inside a transport.
 *
 * A carrier is not a flatbed. The rule used to be "anything that is not itself
 * a carrier can be a passenger", which is true of a tank — so a box-select over
 * an armoured force filled an APC's seats with Merkavas and left the infantry
 * in the road. Thin armour is not the right test either: it would admit
 * technicals and drones.
 *
 * A unit may override this with `hull.can_embark`.
 */
const FOOT_ROLES = new Set(['infantry', 'at_team', 'artillery', 'engineer', 'sniper', 'support']);

/**
 * Movement domains — which blocked mask a unit paths on.
 *
 * Passability is per-domain because of one terrain symbol: `b`, a boulder
 * field, is open ground on foot and a wall to anything wheeled or tracked.
 * `FlowField.compute` already takes the mask as a parameter, so this is a
 * second mask and a second cache key, not a second pathfinder.
 */
export const DOMAIN_FOOT = 0;
export const DOMAIN_VEHICLE = 1;
/**
 * The domain an aircraft PATHS in (fix/air-pathing, lead ruling 21 Oct 2026):
 * an all-open mask over flat ground, so a flow field toward any tile runs
 * straight over ridges, buildings, boulders and ditches. It is a path domain
 * only. Where an aircraft STANDS -- a formation slot, a snapped goal, an LZ --
 * is still decided on the foot mask (`maskFor(DOMAIN_AIR)` is `blocked`), and
 * `UnitType.moveDomain` stays DOMAIN_FOOT for air, so every reader of "what
 * ground can this unit be put down on" is unchanged.
 */
export const DOMAIN_AIR = 2;

/** GH-859 P1b: `fmDuty` of a formation member (Ruling 18). NONE: marching with its group. WAIT: at the
 *  checkpoint it was told to wait at, leg still live. OUT: on a call (an aircraft sortie, a medic's
 *  rescue). RETURN: flying or walking home from one. */
export const FM_DUTY_NONE = 0;
export const FM_DUTY_WAIT = 1;
export const FM_DUTY_OUT = 2;
export const FM_DUTY_RETURN = 3;
/** GH-859 P1b: `fgPending` bits. DRILL is P1a's single value (a spring or a first contact: the drill runs);
 *  CALL asks the group's aircraft and medics to answer. Both may be set. */
export const FM_PEND_DRILL = 1;
export const FM_PEND_CALL = 2;
const DOMAIN_COUNT = 3;
/** GH-2978: the one value at which a ground-label set counts as fresh (`reachFootOk`, `reachVehicleOk`). */
const REACH_FRESH = 1;

/**
 * Brace states for a unit that halts to fire (`UnitType.haltsToFire`), as
 * stored in `Sim.state.brace` -- the renderer's contract, spec
 * `2026-10-05-infantry-halt-to-fire.md` §5. Set only by the sim.
 *
 *  - NONE: standing or moving. A bracer does not fire in this state.
 *  - DROPPING: getting down, KNEEL_DROP_TICKS. Neither moves nor fires.
 *  - KNEELING: down. Fires; does not move.
 *  - RISING: getting up, KNEEL_RISE_TICKS. Neither moves nor fires.
 *
 * Always NONE for a unit that does not halt to fire, and for a bracer that is
 * garrisoned, carried or buried. Frozen at death, so a body can be drawn
 * falling from the pose it held.
 */
export const BRACE_NONE = 0;
export const BRACE_DROPPING = 1;
export const BRACE_KNEELING = 2;
export const BRACE_RISING = 3;

/** `braceWant` bits, written by stepCombat and read by stepBrace. */
const BRACE_WANT_TARGET = 1;
const BRACE_WANT_CLOSE = 2;
const BRACE_WANT_BREACH = 4;
const BRACE_WANT_EXPOSED = 8;

/** Weapon classes as ints — string compares stay out of the hot loop. */
export const WEAPON_CLASS: Record<string, number> = {
  apfsds: 0,
  heat: 1,
  he: 2,
  atgm: 3,
  rpg: 4,
  small_arms: 5,
  hmg: 6,
  autocannon: 7,
  mortar: 8,
  rocket: 9,
  interceptor: 10,
  demolition: 11,
  directed_energy: 12,
};

/** Classes that fire indirect — no line of sight needed, only a side contact. */
const INDIRECT_MASK = (1 << WEAPON_CLASS.mortar) | (1 << WEAPON_CLASS.rocket);
/** Shaped-charge family for ERA purposes. */
const SHAPED_MASK = (1 << WEAPON_CLASS.heat) | (1 << WEAPON_CLASS.atgm) | (1 << WEAPON_CLASS.rpg);

/** The arc names `presentedArmor` resolves to, by `presentedArc` index. */
const FACING_ARCS: readonly FacingArc[] = ['front', 'side', 'rear'];

/** Weapons built to kill armour: the kinetic gun plus the shaped-charge
 *  family. They spend their shots on a hurtable armed vehicle before a soft
 *  target, or a firepower-killed armed hull, at similar range
 *  (ANTI_ARMOR_SOFT_RANK_SQ). An unarmed hard hull is not down-ranked (GH-2750). */
const ANTI_ARMOR_MASK = (1 << WEAPON_CLASS.apfsds) | SHAPED_MASK;

/** GH-298 (officers S4): `firstEngager`'s unset value, above any entity id, so `firstEngager[t] < shooter` is false for a
 *  target nobody flagged holds. */
const FIRST_ENGAGER_UNSET = 0x7fffffff;

/**
 * The penetration curve's argument (GDD 5.3): how many sigmas `pen` stands
 * over `armor`. P(penetration) is `fx.normCdf` of it. The ONE place the
 * curve is written: resolveHit rolls against it, the kamikaze strike rolls
 * against it, and target selection asks it whether a shot is worth taking.
 */
function penZ(pen: Fx, armor: Fx): Fx {
  const sigma = fx.max(fx.mul(PEN_SIGMA_MULT, pen), SIGMA_MIN);
  return fx.div(fx.sub(pen, armor), sigma);
}

export interface WeaponStats {
  id: string;
  cls: number;
  range: Fx;
  rangeSq: Fx;
  effectiveRange: Fx;
  effectiveRangeSq: Fx;
  minRangeSq: Fx;
  accuracy: Fx;
  penetration: Fx;
  damage: Fx;
  splash: Fx;
  suppPerMiss: Fx;
  ticksBetweenShots: number;
  collateralRisk: Fx;
  /**
   * What this weapon may engage, from `can_target`.
   *
   * **Absent means ground only.** Every weapon in the game predates the field,
   * so defaulting to "everything" would hand every rifle an anti-air
   * capability the moment flight landed. Defaulting to ground keeps the
   * roster's behaviour exactly as authored and makes reaching air an explicit
   * declaration.
   */
  canTargetGround: boolean;
  canTargetAir: boolean;
  /** Fires while its unit is garrisoned. From `fires_from_building`, default
   *  true; false for indirect fire (G4, ruling 2026-10-14). */
  firesFromBuilding: boolean;
  /** Range, effective range and its square from inside a building:
   *  GARRISON_RANGE_BONUS longer (ruling 4, 2026-10-14). */
  garrisonRangeSq: Fx;
  garrisonEffRange: Fx;
  garrisonEffRangeSq: Fx;
  /**
   * E2 (GH-709): needs no line of sight of its own, only its side's
   * identification. `INDIRECT_MASK` membership OR the authored `indirect`
   * flag, so it is the class rule exactly for every weapon that does not
   * carry the flag. Only the sight rule moves with it: structure damage,
   * anti-armour ranking, projectile speed and falloff stay with the class.
   */
  isIndirect: boolean;
  /** E3 (GH-709): the bomblets this round bursts into, or null for a plain round. */
  submunitions: SubmunitionStats | null;
  /**
   * GH-709 unit 9 (the grenadier, lead ruling 22 Oct): the fraction of the
   * tile-cover bonus this weapon ignores, from `cover_ignore`. 0 (absent) is
   * the old rule exactly; 1 makes a man behind cover as easy to hit and to pin
   * as one in the open. It reads the hit chance (COVER_HIT, parapet included)
   * and the suppression of this weapon's hits, near misses and splash on a
   * TILE (COVER_SUPP). Not garrison cover (Q7), not detection, not the clang
   * of a round bouncing off armour, and not bomblets (refused at load).
   */
  coverIgnore: Fx;
  /** E6 (GH-274 item 3): the dwell/heat/cooldown of a `directed_energy` weapon, or null for
   *  every other weapon (all of them today). */
  beam: BeamStats | null;
  /** GH-3016: rounds a unit spawns with in this slot, or -1 for the unlimited stock (every weapon without `magazine`).
   *  The rounds LEFT are `storesLeft`. */
  magazine: number;
}

/** E3's bomblet block, loaded. `supp` is already per-stat-divided, like
 *  `WeaponStats.suppPerMiss`, so it goes straight into `splashDirect`. */
export interface SubmunitionStats {
  count: number;
  scatter: Fx;
  damage: Fx;
  splash: Fx;
  supp: Fx;
}

/** GH-3016: the most rounds a weapon's `magazine` may hold. The schema says the same. */
export const MAX_MAGAZINE = 10000;

/** Bomblets a round may carry. The schema says the same; the loader holds it
 *  because a count is a loop bound per landing. */
export const MAX_SUBMUNITIONS = 32;

function submunitionsFromJson(weaponId: string, j: SubmunitionJson | undefined): SubmunitionStats | null {
  if (j === undefined) return null;
  if (!Number.isInteger(j.count) || j.count < 1 || j.count > MAX_SUBMUNITIONS) {
    throw new Error(`weapon ${weaponId}: submunitions.count must be an integer 1..${MAX_SUBMUNITIONS}, got ${j.count}`);
  }
  if (!(j.splash_tiles > 0)) {
    throw new Error(`weapon ${weaponId}: submunitions.splash_tiles must be above 0, got ${j.splash_tiles}`);
  }
  return {
    count: j.count,
    scatter: fx.from(j.scatter_tiles),
    damage: fx.from(j.damage),
    splash: fx.from(j.splash_tiles),
    supp: fx.div(fx.from(j.suppression ?? 0), fx.fromInt(SUPP_STAT_DIVISOR)),
  };
}

/** Every multiplier behind one shot's hit probability, and their product.
 *  GDD 5.2. Pure: computing these touches no state and no RNG. */
export interface HitFactors {
  p: Fx;
  accuracy: Fx;
  rangeFalloff: Fx;
  coverMod: Fx;
  motionMod: Fx;
  stanceMod: Fx;
  suppressionMod: Fx;
  /** E6 N2: the target-side size factor, `swarm.hit_mult` against a swarm and exactly ONE
   *  against anything else (the multiply is skipped then, so every other shot's `p` is bit-identical). */
  sizeMod: Fx;
}

/**
 * What the overlay can say about a hovered target. Four outcomes rather than
 * a nullable shot, because "you have not identified that", "you cannot reach
 * that", and "this unit has gone to ground / is lying in ambush" are
 * different facts and the player needs to know which.
 */
export type HitProjection =
  | { kind: 'shot'; weaponId: string; pHit: Fx; hurts: boolean; factors: HitFactors }
  | { kind: 'unidentified' }
  | { kind: 'noSolution' }
  | { kind: 'holdingFire' };

/** A swarm's numbers (E6, GH-274 item 2). Live members are DERIVED from hp, never stored:
 *  `ceil(hp / memberHp)`. Type data, not hashed. */
export interface SwarmStats {
  /** Q16.16 factor in (0, 1] on every aimed shot's hit chance against this swarm (E6 N2,
   *  `sizeMod`): a half-metre drone is a poor rifle target. ONE when the type authors none. */
  hitMult: Fx;
  count: number;
  /** Q16.16 hp of one member. */
  memberHp: Fx;
  /** Q16.16 tiles: the cloud's spread, the denominator of a splash's reach. */
  spread: Fx;
}

/** A placed charge's numbers, fixed-point (E6 G1). Ticks are integers; the rest are Q16.16. */
export interface PlacedCharge {
  fuseTicks: number;
  /** Blast radius, tiles. */
  blast: Fx;
  damage: Fx;
  suppression: Fx;
  /** How far the carrier backs off after setting, tiles. */
  withdraw: Fx;
}

export interface UnitType {
  id: string;
  /** Display name for the HUD; falls back to the id. */
  name: string;
  /** Schema role (mbt/infantry/drone/…) — presentation uses it for silhouettes. */
  role: string;
  /** Can fight from inside a building. */
  canGarrison: boolean;
  /** Can bring a building down by holding position beside it. */
  canDemolish: boolean;
  /** Ticks of held station to bring a building down. Per unit since the D9. */
  demolitionTicks: number;
  /** GH-3031: takes the `breach` mode of a `demolish` order (the ability `breach`). Never read on an automatic demolition. */
  canBreach: boolean;
  /** GH-3031: ticks of held station to blow a breach. */
  breachTicks: number;
  /**
   * Grinds rather than setting charges: drains the building's structural HP
   * every tick it works, so the building crumbles as it goes and damage it has
   * already taken counts toward bringing it down. A satchel charge does not
   * work that way, which is why this is a property of the unit and not of the
   * ability.
   */
  bladeDemolition: boolean;
  /** E6 (GH-274): one entity standing for a cloud of members; null for every other unit. */
  swarm: SwarmStats | null;
  /**
   * E6 (GH-274, G1): a `placed` demolisher sets a fused charge on an explicit `demolish` order
   * (never on halting), withdraws, and the building falls with a blast when the fuse runs out,
   * whether or not the carrier is still alive. Null for every other unit.
   */
  placed: PlacedCharge | null;
  /** Can sink a shaft and dig a tunnel route from it. */
  canDig: boolean;
  /** Can set a collapse charge over a revealed tunnel. */
  canTunnelCharge: boolean;
  /** Ticks of held station to set a tunnel collapse charge. */
  tunnelChargeTicks: number;
  /** Flies into its target and is spent doing it. */
  isKamikaze: boolean;
  /**
   * Airborne: ignores terrain blocking, and is only engageable by weapons
   * whose `can_target` includes "air".
   *
   * There is deliberately **no altitude value**. Height is presentation — the
   * renderer lifts the sprite and draws a shadow under it. A z axis in the sim
   * would add a third term to every distance check in the hot loop and change
   * no outcome, because the two rules above are the whole of what flight
   * means mechanically.
   */
  isAir: boolean;
  /**
   * Rides on wheels or tracks: a boulder field (`b`) is a wall to it, and
   * open ground to everything else.
   *
   * This is an authored field rather than a role test, and the reason is
   * `rocket_battery`. FOOT_ROLES already splits foot from vehicle for
   * `canEmbark`, and it contains `artillery` — but the Grad is a launcher on
   * a 6x6 truck and declares `role: "artillery"` exactly as `mortar_team`,
   * which is four men and a tube, does. Deriving this from the role would
   * drive a rocket truck through terrain that stops a jeep. The default is
   * `!FOOT_ROLES.has(role)`, and only a unit the default gets wrong says so
   * in JSON. Three do: `rocket_battery` (`wheeled: true`); `dozer_d9`
   * (`wheeled: true`, GH-598) -- a tracked bulldozer whose role `engineer` is
   * shared with three foot teams; and `manpad_team` (`wheeled: false`,
   * GH-247) -- two men and a launcher, whose role `aa` cannot join FOOT_ROLES
   * because `gun_truck` declares it too.
   */
  wheeled: boolean;
  /** GH-859 P1a: the combat-formation class, FM_CLASS_* (`formation-template.ts`), 255 = none.
   *  `formationClassOf(json, wheeled)`, read once here and never again. */
  fmClass: number;
  /** GH-859 P1b: what an aircraft does when its group calls it, FM_CALL_STAY / STRIKE / SPOT
   *  (`aircraftCallOf`, read once here). Every non-air type is FM_CALL_STAY: a ground unit has no call. */
  fmCall: number;
  /**
   * Vehicle spacing (GH-421, V-R1): the hull as a capsule, Q16.16 tiles, all 0 when the type
   * declares no `mobility.footprint`. A unit separates if and only if `sepHalfWid > 0` and it is
   * not air. `sepBound = sepHalfLen + |sepCentre|` is the broad-phase radius.
   */
  sepHalfLen: Fx;
  sepHalfWid: Fx;
  sepCentre: Fx;
  sepBound: Fx;
  /**
   * Fires only from a halt, kneeling (spec 2026-10-05-infantry-halt-to-fire).
   *
   * A unit with this set never fires while its feet move: it stops, spends
   * KNEEL_DROP_TICKS getting down, fires while `BRACE_KNEELING`, and spends
   * KNEEL_RISE_TICKS getting up before it moves on. Vehicles, aircraft and the
   * charge squad keep firing on the move.
   *
   * Authored as `mobility.halts_to_fire`, defaulting to "armed, on foot, not
   * a kamikaze" -- foot meaning `!wheeled` and not air, the same derivation
   * that already decides who a boulder field stops, so `rocket_battery` (a
   * Grad on a truck, role `artillery`) lands on the vehicle side by the same
   * authored `wheeled: true` that put it there for boulders.
   */
  haltsToFire: boolean;
  /**
   * Which blocked mask this type paths on: DOMAIN_FOOT or DOMAIN_VEHICLE.
   *
   * Air is DOMAIN_FOOT deliberately. It ignores terrain blocking outright, so
   * a vehicle field would be a second field computed for nothing.
   */
  moveDomain: number;
  /**
   * The domain this type's flow fields are computed in: DOMAIN_AIR for an
   * aircraft, `moveDomain` for everything else. `fieldFor` reads it, through
   * `domainOf`; nothing that snaps a goal or a slot does.
   */
  pathDomain: number;
  /**
   * What this unit takes of its side's population while it lives: a non-negative
   * integer, `cost.population` in the unit JSON, absent = 1 (the schema default).
   *
   * Parsed and carried, and read by no sim system yet (F3 plan, Task 1). Not in
   * `hash()`: it is a property of the unit TYPE, and type tables are not hashed.
   */
  population: number;
  /** Seats for infantry. */
  transportSlots: number;
  /** GH-698: an air type with seats (`isAir && transportSlots > 0`). The first one
   *  registered turns on the air block's hash fold (`airLive`, see hash()). */
  isAirCarrier: boolean;
  /** Dismounted element: can ride inside a transport. */
  canEmbark: boolean;
  /** Trained observer (the `mark_target` ability). Since F1 nothing in the sim
   *  pays intel for holding position, and nothing here reads this flag: intel is
   *  earned by doing (identifications, high ground, objectives; MissionRuntime).
   *  The HUD unit card lists it as a capability. */
  canMarkTarget: boolean;
  /** Reads the ground for what runs under it: a clear sight line to any tile
   *  of a tunnel route identifies the route outright, and HOLDS it
   *  identified for as long as the look lasts (stepDetection) — a detector,
   *  not a cartographer. The only authorable identification that works on a
   *  `pre_dug` route, which never had spoil to find. */
  canMarkTunnel: boolean;
  /** GH-7 S2 (`abilities` 'defuse'): searches for devices. With a clear line inside `DEVICE_SEARCH_RANGE_SQ` it identifies
   *  one at once (the device ladder, stepDetection), and takes the `defuse` order (GH-7 S3). */
  canDefuse: boolean;
  /** GH-7 S3: ticks of held work beside an identified device to clear it. */
  defuseTicks: number;
  /** Carries smoke: the counterplay to prepared fire. */
  canSmoke: boolean;
  /** Field works (#277): can raise a field work (`abilities` 'construct'). */
  canConstruct: boolean;
  /** #706: the `repair` ability (demo_squad, dozer_d9). Standing still within
   *  FIELD_FIX_ASSIST_RADIUS of a stuck friendly ground hull, it doubles that
   *  hull's crew field-fix rate. A passive: no command, no button. */
  canRepair: boolean;
  /** #706: `mobility.gear === 'wheels'`. A wheeled hull's first mobility hit
   *  only slows it (`mobilityDamaged`); tracks (the default) go stuck at once.
   *  Not `wheeled` (vehicle-vs-foot). Read only for a ground hull. */
  partialMobility: boolean;
  /** Field works: progress multiplier, Q16.16 (`construct_rate`, default ONE). */
  constructRate: Fx;
  /** GH-10 S2: the ordered repair job (`repairJobFromJson`), null for every type that cannot take a `repair` order: a type
   *  needs the `repair` ability AND the `repair` block. `componentTicks` is one component step's clock; `hpRate` the
   *  fraction of max hp a tick (the aura's `healRate` rounding); `hpCap` the fraction it stops at. */
  repair: { componentTicks: number; hpRate: Fx; hpCap: Fx } | null;
  hp: Fx;
  armorFront: Fx;
  armorSide: Fx;
  armorRear: Fx;
  isSoft: boolean;
  /** No turret: the body IS the aim, so the hull may swing onto its target
   *  while moving instead of pointing down the line of march.
   *
   *  Derived from the armour numbers, never from a roster of ids, so a new
   *  unit lands on the safe side by construction. Two conditions, both
   *  required, because `facing` is mechanical — `resolveHit` reads it to pick
   *  the armour arc (GDD §5.3):
   *   - isotropic: front, side and rear plate are equal, so no arc choice can
   *     change what a round has to defeat. Structurally this is also what
   *     "has no turret" looks like in data — everything with a distinct front
   *     is a vehicle whose gun traverses independently of its hull.
   *   - soft: `resolveHit` returns before the arc block entirely, so facing is
   *     never read. Isotropy ALONE is not enough, and that is not a belt-and-
   *     braces flourish: the obliquity bonus scales armour by up to OBLIQ_MAX
   *     *inside* the front arc, so an isotropic-but-armoured hull would still
   *     trade damage for where it points.
   *  Fail either and the unit keeps hull-follows-movement, unchanged. */
  bodyAimed: boolean;
  era: boolean;
  suppResFactor: Fx; // incoming suppression multiplier, 1 - res/2
  hasAps: boolean;
  apsPk: Fx;
  apsMagazine: number;
  apsReloadTicks: number;
  /** GH-884: rounds held beyond the magazine, -1 when the type has no `reserve` (the unlimited stock). */
  apsReserve: number;
  /** GH-884: quiet ticks per returned round, 0 when the type never rearms. */
  apsRearmTicks: number;
  apsIneffectiveMask: number;
  speed: Fx;
  stepPerTick: Fx;
  turnPerTick: Fx; // turns/tick
  optics: Fx;
  sight: Fx;
  sightSq: Fx;
  signature: Fx;
  firingSigMult: Fx;
  thermal: boolean;
  weapons: WeaponStats[];
  /** GH-707: men in the team (`hull.figures`, default 1). */
  figures: number;
  /** GH-707: `hull.wounds`, parsed; null when a lost man always dies. */
  wounds: { chance: Fx; bleedTicks: number; typeId: string; inPlace: boolean } | null;
  /** GH-707: unit-type index of `wounds.typeId`, -1 until resolved (lazily, at the first fall). */
  woundedTypeIdx: number;
  /** GH-707: role `wounded` -- a shed man. */
  isWounded: boolean;
  /** GH-707: `hull.can_carry`; null = the ordinary `canEmbark` seating rule. */
  canCarry: readonly string[] | null;
  /** GH-707: squared `hull.stabilise_radius`, Q16.16; 0 = no aura. */
  stabiliseRadiusSq: Fx;
  /** GH-707: the medic block, null for every non-medic. */
  rescue: { radiusSq: Fx; treatTicks: number; dragMult: Fx; carryMult: Fx; tendRadiusSq: Fx } | null;
  /** E1 (GH-709): the unit's own `aura.area`, parsed; null for every type without one. */
  aura: AreaEffect[] | null;
  /** GH-298 (officers S3): the type carries an `officer` block. Spawning one sets `officerLive`. */
  isOfficer: boolean;
  /** GH-298: the officer's `aura.hostile_area`, parsed; null for every other type. */
  hostileArea: HostileAreaEffect[] | null;
  /** GH-298 (officers S5): the officer's orders the sim runs, parsed; null for every other type. */
  orders: OfficerOrders | null;
  /** GH-298 (officers S6): what an indirect miss's scatter is multiplied by when this unit sees the target; null = no such eye. */
  observerScatter: Fx | null;
  /** GH-298 (officers S6): the type makes the priority call (`MissionRuntime.requestPriorityCall`). */
  priorityCaller: boolean;
}

/** GH-298 (officers S5): an officer order's place in `ordCharges` / `ordCooldown` (`[id * 2 + slot]`). Slots are
 *  given in the fixed order rally, assault_order, dig_in, so a type's slots never depend on its JSON key order; S6's
 *  call_strike takes the next one. No officer carries more than two. */
export interface OfficerOrders {
  rally: {
    slot: number;
    charges: number;
    cooldownTicks: number;
    radiusSq: Fx;
    selfSigMult: Fx;
    selfSigTicks: number;
  } | null;
  assault: {
    slot: number;
    charges: number;
    radiusSq: Fx;
    durationTicks: number;
    pinAt: Fx;
    suppTakenMult: Fx;
    afterTicks: number;
    afterRecoveryMult: Fx;
  } | null;
  digIn: { slot: number; charges: number; radiusSq: Fx; settleTicks: number; coverStep: number; coverCap: number } | null;
}

/** GH-298 (officers S6): `aura.observer.indirect_scatter_mult`, what an indirect miss's scatter is multiplied by when
 *  this type sees the target; null for a type with no such eye. Above 0 (a miss stays a miss) and at most 1. */
function observerScatterFromJson(json: UnitTypeJson): Fx | null {
  const o = json.aura?.observer;
  if (o === undefined) return null;
  const m = o.indirect_scatter_mult;
  const q = fx.from(m);
  // Asked of the Q16.16 value: a fraction that rounds to 0 would put every miss on the target.
  if (!(q > 0 && q <= ONE)) throw new Error(`unit ${json.id}: aura.observer.indirect_scatter_mult must be above 0 and at most 1, got ${m}`);
  return q;
}

/** GH-298 (officers S6): does this type make the priority call? Its numbers are `tuning.ts`'s (`FIRE_SUPPORT`'s
 *  `FS_PRIORITY_CALL` row, `PRIORITY_CALL_COOLDOWN_TICKS`, `PRIORITY_FREE_CALLS`), so an authored value that says
 *  something else is refused, as `dig_in.cover_step` is: a number nothing reads must not look like one that is read. */
function priorityCallerFromJson(json: UnitTypeJson): boolean {
  const c = json.orders?.call_strike;
  if (c === undefined) return false;
  const where = `unit ${json.id}: orders.call_strike`;
  if (!(json.abilities ?? []).includes('call_strike')) throw new Error(`${where} needs the call_strike ability`);
  if (c.cooldown_s * TICKS_PER_SECOND !== PRIORITY_CALL_COOLDOWN_TICKS) {
    throw new Error(`${where}.cooldown_s must be ${PRIORITY_CALL_COOLDOWN_TICKS / TICKS_PER_SECOND}, got ${c.cooldown_s}`);
  }
  if (c.free_calls !== PRIORITY_FREE_CALLS) throw new Error(`${where}.free_calls must be ${PRIORITY_FREE_CALLS}, got ${c.free_calls}`);
  if (fx.mul(STRIKE_SCATTER, fx.from(c.scatter_mult)) !== FIRE_SUPPORT[FS_PRIORITY_CALL].scatter) {
    throw new Error(`${where}.scatter_mult must be 0.5, got ${c.scatter_mult}`);
  }
  return true;
}

/** GH-298 (officers S5): the three order abilities the sim runs, by the name `orderRefused` reports. */
export type OfficerOrderAbility = 'rally' | 'assault_order' | 'dig_in';

/** E1 (GH-709): a unit's `aura`, parsed through the structures' own area parser. An aircraft
 *  may carry only `passengers` effects: an area scope from a carrier in the air would heal
 *  the ground beneath it, which nothing in the design asks for (the medevac heals its riders). */
function unitAuraFromJson(json: UnitTypeJson): AreaEffect[] | null {
  // GH-298 (officers S3): an observer aura is an officer's (the fires officer); refused here as hostile_area is.
  if (json.aura?.observer !== undefined && json.officer === undefined) {
    throw new Error(`unit ${json.id}: aura observer needs an officer block`);
  }
  if (json.aura === undefined || json.aura.area === undefined) return null;
  const area = areaEffectsFromJson(`unit ${json.id}`, json.aura.area, TICKS_PER_SECOND, true);
  if (area.length === 0) throw new Error(`unit ${json.id}: aura.area is empty`);
  // GH-298 (officers S3): the officer fields are an officer's. validate:data refuses them on any other type
  // (tools/validate_officers.mjs); the loader refuses them too, so a test type or a hand-built JSON cannot slip one past.
  if (json.officer === undefined && area.some((e) => e.officer)) {
    throw new Error(`unit ${json.id}: aura officer fields need an officer block`);
  }
  if (json.mobility.domain === 'air') {
    for (const e of area) {
      if (e.affects !== AFFECTS_PASSENGERS) throw new Error(`unit ${json.id}: an aircraft's aura may only affect passengers`);
    }
  }
  return area;
}

/** GH-298 (officers S3): a job of `ticks` at work rate `rate` (Q16.16, ONE = none): ticks / rate, truncated, at least
 *  one tick. 100 ticks at 10/7 (93622) take 70. */
function workTicks(ticks: number, rate: Fx): number {
  if (rate === ONE) return ticks;
  const t = fx.toInt(fx.div(fx.fromInt(ticks), rate));
  return t < 1 ? 1 : t;
}

/** GH-298 (officers S3): an officer's `aura.hostile_area`, parsed; null when absent. Refused on any non-officer. */
function unitHostileAreaFromJson(json: UnitTypeJson): HostileAreaEffect[] | null {
  const h = json.aura?.hostile_area;
  if (h === undefined) return null;
  if (json.officer === undefined) throw new Error(`unit ${json.id}: aura hostile_area needs an officer block`);
  const out = hostileAreaFromJson(`unit ${json.id}`, h);
  return out.length === 0 ? null : out;
}

/** Seconds of authored data to whole ticks, crossing into fixed point once (invariant 2). */
function secondsToTicks(s: number): number {
  return fx.toInt(fx.mul(fx.from(s), fx.fromInt(TICKS_PER_SECOND)));
}

/** GH-298 (officers S5): the longest authored order time. 1600 s is 32,000 ticks, inside `digSettle`'s Int16. */
const ORDER_MAX_SECONDS = 1600;

/** GH-298 (officers S5): an officer's `orders`, parsed and re-checked against the schema's bounds, so a test type or a
 *  hand-built JSON cannot slip a value past the loader. Null for a type with none of the three sim-run orders. */
function officerOrdersFromJson(json: UnitTypeJson): OfficerOrders | null {
  const o = json.orders;
  if (o === undefined) return null;
  const where = `unit ${json.id}`;
  if (json.officer === undefined) throw new Error(`${where}: orders need an officer block`);
  const abilities = json.abilities ?? [];
  const has = (k: string): void => {
    if (!abilities.includes(k)) throw new Error(`${where}: orders.${k} needs the ${k} ability`);
  };
  const charges = (k: string, n: number): number => {
    if (!(Number.isInteger(n) && n >= 1 && n <= 5)) throw new Error(`${where}: orders.${k}.charges must be 1..5, got ${n}`);
    return n;
  };
  const radiusSq = (k: string, r: number): Fx => {
    if (!(r > 0 && r <= 12)) throw new Error(`${where}: orders.${k}.radius must be above 0 and at most 12, got ${r}`);
    const f = fx.from(r);
    return fx.mul(f, f);
  };
  const ticks = (k: string, s: number): number => {
    if (!(s >= 0 && s <= ORDER_MAX_SECONDS)) throw new Error(`${where}: orders.${k} must be 0..${ORDER_MAX_SECONDS} s, got ${s}`);
    return secondsToTicks(s);
  };
  const ratio = (k: string, v: number, lo: number, hi: number): Fx => {
    if (!(v > lo && v <= hi)) throw new Error(`${where}: orders.${k} must be above ${lo} and at most ${hi}, got ${v}`);
    return fx.from(v);
  };
  let slot = 0;
  let rally: OfficerOrders['rally'] = null;
  let assault: OfficerOrders['assault'] = null;
  let digIn: OfficerOrders['digIn'] = null;
  if (o.rally !== undefined) {
    has('rally');
    const r = o.rally;
    if (!(r.cooldown_s > 0)) throw new Error(`${where}: orders.rally.cooldown_s must be above 0, got ${r.cooldown_s}`);
    if (!(r.self_signature_mult >= 1 && r.self_signature_mult <= 4)) {
      throw new Error(`${where}: orders.rally.self_signature_mult must be 1..4, got ${r.self_signature_mult}`);
    }
    rally = {
      slot: slot++,
      charges: charges('rally', r.charges),
      cooldownTicks: ticks('rally.cooldown_s', r.cooldown_s),
      radiusSq: radiusSq('rally', r.radius),
      selfSigMult: fx.from(r.self_signature_mult),
      selfSigTicks: ticks('rally.self_signature_s', r.self_signature_s),
    };
  }
  if (o.assault_order !== undefined) {
    has('assault_order');
    const a = o.assault_order;
    if (!(a.duration_s > 0)) throw new Error(`${where}: orders.assault_order.duration_s must be above 0, got ${a.duration_s}`);
    assault = {
      slot: slot++,
      charges: charges('assault_order', a.charges),
      radiusSq: radiusSq('assault_order', a.radius),
      durationTicks: ticks('assault_order.duration_s', a.duration_s),
      pinAt: ratio('assault_order.pin_at', a.pin_at, 0, 1),
      suppTakenMult: ratio('assault_order.supp_taken_mult', a.supp_taken_mult, 0, 1),
      afterTicks: ticks('assault_order.after_s', a.after_s),
      afterRecoveryMult: ratio('assault_order.after_recovery_mult', a.after_recovery_mult, 0, 1),
    };
  }
  if (o.dig_in !== undefined) {
    has('dig_in');
    const d = o.dig_in;
    if (d.cover_step !== 1) throw new Error(`${where}: orders.dig_in.cover_step must be 1, got ${d.cover_step}`);
    if (!(Number.isInteger(d.cover_cap) && d.cover_cap >= 1 && d.cover_cap <= 3)) {
      throw new Error(`${where}: orders.dig_in.cover_cap must be 1..3, got ${d.cover_cap}`);
    }
    digIn = {
      slot: slot++,
      charges: charges('dig_in', d.charges),
      radiusSq: radiusSq('dig_in', d.radius),
      settleTicks: ticks('dig_in.settle_s', d.settle_s),
      coverStep: d.cover_step,
      coverCap: d.cover_cap,
    };
  }
  // S6's call_strike takes a slot of its own after these; two is the column's width.
  if (slot + (o.call_strike !== undefined ? 1 : 0) > 2) throw new Error(`${where}: an officer carries at most two charged orders`);
  return slot === 0 ? null : { rally, assault, digIn };
}

/** GH-707: `hull.wounds`, validated: the schema's bounds, re-checked so a test type or a
 *  hand-built JSON cannot slip a chance above one or a bleed under a tick past the loader. */
/** GH-707: an authored duration, refused above WOUND_MAX_SECONDS rather than wrapped in Fx. */
function woundSeconds(id: string, field: string, s: number): number {
  if (!(s <= WOUND_MAX_SECONDS)) throw new Error(`unit ${id}: ${field} must be <= ${WOUND_MAX_SECONDS} s, got ${s}`);
  return secondsToTicks(s);
}

/** GH-707: an authored radius in tiles, squared in Q16.16; refused outside 0..WOUND_MAX_RADIUS_TILES. */
function woundRadiusSq(id: string, field: string, r: number): Fx {
  if (!(r >= 0 && r <= WOUND_MAX_RADIUS_TILES)) {
    throw new Error(`unit ${id}: ${field} must be 0..${WOUND_MAX_RADIUS_TILES} tiles, got ${r}`);
  }
  const f = fx.from(r);
  return fx.mul(f, f);
}

function woundsFromJson(json: UnitTypeJson): UnitType['wounds'] {
  const w = json.hull.wounds;
  if (w === undefined) return null;
  const chance = fx.from(w.wound_chance);
  if (chance < 0 || chance > ONE) throw new Error(`unit ${json.id}: hull.wounds.wound_chance must be 0..1`);
  const bleedTicks = woundSeconds(json.id, 'hull.wounds.bleed_s', w.bleed_s);
  if (bleedTicks < 1) throw new Error(`unit ${json.id}: hull.wounds.bleed_s is under one tick`);
  const inPlace = w.in_place ?? false;
  // In place means the unit ITSELF goes down (GH-707 Task 2): one man, nothing to shed.
  if (inPlace && (json.hull.figures ?? 1) !== 1) throw new Error(`unit ${json.id}: hull.wounds.in_place needs hull.figures 1`);
  return { chance, bleedTicks, typeId: w.type, inPlace };
}

function weaponFromJson(w: WeaponJson): WeaponStats {
  const rof = w.rof_per_min ?? 0;
  const tbs = rof > 0 ? fx.toInt(fx.div(fx.fromInt(60 * TICKS_PER_SECOND), fx.from(rof))) : 0;
  const cls = WEAPON_CLASS[w.type];
  if (cls === undefined) throw new Error(`unknown weapon type ${w.type}`);
  const range = fx.from(w.range_tiles);
  const minRange = fx.from(w.min_range_tiles ?? 0);
  const effRange = fx.from(w.effective_range_tiles ?? w.range_tiles);
  const gRange = fx.add(range, GARRISON_RANGE_BONUS);
  const gEff = fx.add(effRange, GARRISON_RANGE_BONUS);
  return {
    id: w.id,
    cls,
    range,
    rangeSq: fx.mul(range, range),
    effectiveRange: effRange,
    effectiveRangeSq: fx.mul(effRange, effRange),
    minRangeSq: fx.mul(minRange, minRange),
    accuracy: fx.from(w.accuracy),
    penetration: fx.from(w.penetration ?? 0),
    damage: fx.from(w.damage ?? 0),
    splash: fx.from(w.splash_tiles ?? 0),
    suppPerMiss: fx.div(fx.from(w.suppression ?? 0), fx.fromInt(SUPP_STAT_DIVISOR)),
    ticksBetweenShots: tbs > 0 ? tbs : 1,
    collateralRisk: fx.from(w.collateral_risk ?? 0),
    // Absent -> ground only. See the field comment on WeaponStats.
    canTargetGround: w.can_target === undefined || w.can_target.includes('ground'),
    canTargetAir: w.can_target?.includes('air') ?? false,
    firesFromBuilding: w.fires_from_building ?? true,
    garrisonRangeSq: fx.mul(gRange, gRange),
    garrisonEffRange: gEff,
    garrisonEffRangeSq: fx.mul(gEff, gEff),
    isIndirect: (INDIRECT_MASK & (1 << cls)) !== 0 || w.indirect === true,
    submunitions: submunitionsFromJson(w.id, w.submunitions),
    coverIgnore: coverIgnoreFromJson(w.id, w.cover_ignore, w.submunitions),
    beam: beamFromJson(w, cls),
    magazine: magazineFromJson(w, cls),
  };
}

/** GH-3016: `magazine`, loaded: a whole number of rounds, 1 to MAX_MAGAZINE, or -1 when absent (unlimited). Two pairs are
 *  refused rather than ignored: a beam fires no rounds, so its count would never fall; and `reload_s`, because no rule
 *  refills a weapon in the field yet, so an authored reload would silently never come. */
function magazineFromJson(w: WeaponJson, cls: number): number {
  const m = w.magazine;
  if (m === undefined) return -1;
  if (!Number.isInteger(m) || m < 1 || m > MAX_MAGAZINE) throw new Error(`weapon ${w.id}: magazine must be a whole number in 1-${MAX_MAGAZINE}, got ${m}`);
  if (cls === WEAPON_CLASS.directed_energy) throw new Error(`weapon ${w.id}: a beam fires no rounds, so it takes no magazine`);
  if (w.reload_s !== undefined) throw new Error(`weapon ${w.id}: reload_s beside a magazine is not supported yet (nothing reloads a weapon in the field)`);
  return m;
}

/** E6 (GH-274 item 3): `beam`, loaded. A directed-energy weapon must carry one, no other may,
 *  and it is refused beside `indirect` or submunitions (the sight rule and the burst both
 *  assume a round). Seconds cross to ticks once; a value under one tick, or a heat budget
 *  shorter than one dwell (the beam could never deliver), throws naming the weapon. */
function beamFromJson(w: WeaponJson, cls: number): BeamStats | null {
  if (cls !== WEAPON_CLASS.directed_energy) {
    if (w.beam !== undefined) throw new Error(`weapon ${w.id}: beam is only for directed_energy`);
    return null;
  }
  if (w.beam === undefined) throw new Error(`weapon ${w.id}: directed_energy needs a beam block`);
  if (w.indirect === true) throw new Error(`weapon ${w.id}: a beam needs its own line of sight, so it cannot be indirect`);
  if (w.submunitions !== undefined) throw new Error(`weapon ${w.id}: a beam has no submunitions`);
  const b = w.beam;
  if (!(b.dwell_s <= 30 && b.heat_s <= 120 && b.cooldown_s <= 120)) {
    throw new Error(`weapon ${w.id}: beam times are capped at dwell 30 s, heat 120 s, cooldown 120 s`);
  }
  const dwellTicks = secondsToTicks(b.dwell_s);
  const heatTicks = secondsToTicks(b.heat_s);
  const coolTicks = secondsToTicks(b.cooldown_s);
  if (dwellTicks < 1 || coolTicks < 1) throw new Error(`weapon ${w.id}: beam dwell_s and cooldown_s are under one tick`);
  if (heatTicks < dwellTicks) throw new Error(`weapon ${w.id}: beam heat_s is shorter than dwell_s`);
  return { dwellTicks, heatTicks, coolTicks };
}

/** `cover_ignore`, loaded: 0-1, absent 0. A bad value throws naming the
 *  weapon, because out of range it would push a hit chance past the open-ground
 *  one or below the covered one, and nothing downstream would say why. */
function coverIgnoreFromJson(weaponId: string, raw: number | undefined, sub: SubmunitionJson | undefined): Fx {
  if (raw === undefined) return 0;
  // Bomblets detonate through splashDirect, which reads no weapon: the field
  // would silently do nothing there, so the pair is refused rather than ignored.
  if (sub !== undefined) throw new Error(`weapon ${weaponId}: cover_ignore is not applied to submunitions`);
  if (!(raw >= 0 && raw <= 1)) throw new Error(`weapon ${weaponId}: cover_ignore must be in 0-1, got ${raw}`);
  return fx.from(raw);
}

/**
 * `cost.population`, validated: an integer, zero or more. Absent is 1, the
 * schema default. A bad value throws naming the unit and the field, because a
 * fractional or negative population would make every later sum over the side
 * non-integer or wrong, and nothing downstream would say why.
 */
function populationFromJson(id: string, raw: number | undefined): number {
  if (raw === undefined) return 1;
  if (!Number.isInteger(raw) || raw < 0) {
    throw new Error(`unit ${id}: cost.population must be a non-negative integer, got ${raw}`);
  }
  return raw;
}

/** `swarm` -> fixed point. A swarm whose hp is not `count x member_hp` would make the live
 *  count disagree with its own pool at full health, so it is a data error. */
function swarmFromJson(json: UnitTypeJson): SwarmStats | null {
  const sw = json.swarm;
  if (sw === undefined) return null;
  if (!Number.isInteger(sw.count) || sw.count < 1) throw new Error(`unit ${json.id}: swarm.count must be a whole number >= 1`);
  const memberHp = fx.from(sw.member_hp);
  const spread = fx.from(sw.spread_tiles);
  if (memberHp <= 0) throw new Error(`unit ${json.id}: swarm.member_hp must be > 0`);
  if (spread <= 0) throw new Error(`unit ${json.id}: swarm.spread_tiles must be > 0`);
  if (fx.from(json.hull.armor.front) >= SOFT_ARMOR_LIMIT) {
    throw new Error(`unit ${json.id}: a swarm must be soft (a component roll would take the whole cloud)`);
  }
  if ((json.abilities ?? []).includes('kamikaze')) throw new Error(`unit ${json.id}: a swarm dives member by member, not as a kamikaze`);
  if (fx.from(json.hull.hp) !== fx.from(sw.count * sw.member_hp)) {
    throw new Error(`unit ${json.id}: swarm needs hull.hp === count x member_hp`);
  }
  const hm = sw.hit_mult;
  if (hm !== undefined && !(hm > 0 && hm <= 1 && fx.from(hm) > 0)) throw new Error(`unit ${json.id}: swarm.hit_mult must be in (0, 1] and not round to zero`);
  return { count: sw.count, memberHp, spread, hitMult: hm === undefined ? ONE : fx.from(hm) };
}

/** `placed_charge` -> fixed point. A `placed` method without its block is a data error, and so
 *  is a block on a method that never reads it: either way the numbers would silently not apply. */
function placedChargeFromJson(json: UnitTypeJson): PlacedCharge | null {
  const placed = json.demolition_method === 'placed';
  const pc = json.placed_charge;
  if (placed && pc === undefined) throw new Error(`unit ${json.id}: demolition_method "placed" needs placed_charge`);
  if (!placed && pc !== undefined) throw new Error(`unit ${json.id}: placed_charge needs demolition_method "placed"`);
  if (pc === undefined) return null;
  const fuseTicks = fx.toInt(fx.mul(fx.from(pc.fuse_s), fx.fromInt(TICKS_PER_SECOND)));
  if (fuseTicks < 1) throw new Error(`unit ${json.id}: placed_charge.fuse_s is under one tick`);
  return {
    fuseTicks,
    blast: fx.from(pc.blast_tiles),
    damage: fx.from(pc.damage),
    suppression: fx.from(pc.suppression),
    withdraw: fx.from(pc.withdraw_tiles),
  };
}

export function unitTypeFromJson(json: UnitTypeJson): UnitType {
  const aps = json.hull.aps;
  const population = populationFromJson(json.id, json.cost?.population);
  let apsMask = 0;
  for (const t of aps?.ineffective_vs ?? []) {
    if (t === 'apfsds' || t === 'kinetic') {
      apsMask |= (1 << WEAPON_CLASS.apfsds) | (1 << WEAPON_CLASS.autocannon);
    }
    if (t === 'gun_he') apsMask |= 1 << WEAPON_CLASS.he;
    if (t === 'small_arms') apsMask |= (1 << WEAPON_CLASS.small_arms) | (1 << WEAPON_CLASS.hmg);
  }
  const speed = fx.from(json.mobility.speed_tiles_s);
  const sight = fx.from(json.sensors.sight_tiles);
  const armorFront = fx.from(json.hull.armor.front);
  const armorSide = fx.from(json.hull.armor.side);
  const armorRear = fx.from(json.hull.armor.rear);
  const isSoft = armorFront < SOFT_ARMOR_LIMIT;
  const suppRes = fx.from(json.hull.suppression_resistance ?? 1 / 2);
  const turnDeg = json.mobility.turn_rate_deg_s ?? DEFAULT_TURN_DEG_S;
  // deg/s → turns/tick: deg/360 * DT
  const turnPerTick = fx.mul(fx.div(fx.from(turnDeg), fx.fromInt(360)), DT);
  const abilities = json.abilities ?? [];
  const isAir = json.mobility.domain === 'air';
  const foot = json.mobility.footprint;
  const sepHalfLen = foot ? fx.from(foot.half_length_tiles) : 0;
  const sepHalfWid = foot ? fx.from(foot.half_width_tiles) : 0;
  const sepCentre = foot ? fx.from(foot.centre_along_tiles ?? 0) : 0;
  const wheeled = json.mobility.wheeled ?? !FOOT_ROLES.has(json.role ?? '');
  const isKamikaze = abilities.includes('kamikaze');
  const armed = (json.weapons ?? []).length > 0;
  // GH-3016: only the first two weapons fire, so a count on a later one would never fall.
  if ((json.weapons ?? []).some((w, s) => s >= 2 && w.magazine !== undefined)) {
    throw new Error(`unit ${json.id}: only a unit's first two weapons fire, so a later one takes no magazine`);
  }
  // GH-3016: a munition that is its own warhead never fires a round (stepKamikaze), so its count would never fall.
  if (isKamikaze && (json.weapons ?? []).some((w) => w.magazine !== undefined)) {
    throw new Error(`unit ${json.id}: a kamikaze fires no rounds, so its weapon takes no magazine`);
  }
  const stabiliseSq = woundRadiusSq(json.id, 'hull.stabilise_radius', json.hull.stabilise_radius ?? 0);
  const type: UnitType = {
    id: json.id,
    name: json.name ?? json.id,
    role: json.role ?? '',
    canGarrison: abilities.includes('garrison'),
    canDemolish: abilities.includes('demolish'),
    demolitionTicks: fx.toInt(
      fx.mul(fx.from(json.demolition_time_s ?? DEMO_SECONDS), fx.fromInt(TICKS_PER_SECOND)),
    ),
    canBreach: abilities.includes('breach'),
    breachTicks: fx.toInt(fx.mul(fx.from(json.breach_time_s ?? BREACH_SECONDS), fx.fromInt(TICKS_PER_SECOND))),
    bladeDemolition: json.demolition_method === 'blade',
    swarm: swarmFromJson(json),
    placed: placedChargeFromJson(json),
    canDig: abilities.includes('dig_tunnel'),
    canTunnelCharge: abilities.includes('tunnel_charge'),
    tunnelChargeTicks: fx.toInt(
      fx.mul(fx.from(json.tunnel_charge_time_s ?? CHARGE_SECONDS), fx.fromInt(TICKS_PER_SECOND)),
    ),
    isKamikaze,
    isAir,
    wheeled,
    fmClass: formationClassOf(json, wheeled),
    fmCall: isAir ? aircraftCallOf(json) : FM_CALL_STAY,
    sepHalfLen,
    sepHalfWid,
    sepCentre,
    sepBound: fx.add(sepHalfLen, sepCentre < 0 ? -sepCentre : sepCentre),
    // A kamikaze is excluded because its sprint IS the attack (charge_squad,
    // the drones): there is no aimed shot to kneel for. Unarmed is excluded
    // because there is nothing to fire.
    haltsToFire: json.mobility.halts_to_fire ?? (!wheeled && !isAir && !isKamikaze && armed),
    // Air never pays for a vehicle field: it flies over the boulders the
    // vehicle mask exists to describe.
    moveDomain: !isAir && wheeled ? DOMAIN_VEHICLE : DOMAIN_FOOT,
    pathDomain: isAir ? DOMAIN_AIR : wheeled ? DOMAIN_VEHICLE : DOMAIN_FOOT,
    population,
    transportSlots: json.hull.transport_slots ?? 0,
    isAirCarrier: isAir && (json.hull.transport_slots ?? 0) > 0,
    // GH-581: on foot AND a foot role. A vehicle never embarks, so the default is decided by the
    // same `wheeled` answer that picks the movement domain -- a launcher on a 6x6 (role
    // `artillery`) or a bulldozer (role `engineer`) that omits `can_embark` is still refused.
    canEmbark: json.hull.can_embark ?? (FOOT_ROLES.has(json.role ?? '') && !wheeled),
    canMarkTarget: abilities.includes('mark_target'),
    canMarkTunnel: abilities.includes('mark_tunnel'),
    canDefuse: abilities.includes('defuse'),
    defuseTicks: fx.toInt(fx.mul(fx.from(json.defuse_time_s ?? DEFUSE_SECONDS), fx.fromInt(TICKS_PER_SECOND))),
    canSmoke: abilities.includes('smoke'),
    canConstruct: abilities.includes('construct'),
    canRepair: abilities.includes('repair'),
    partialMobility: json.mobility.gear === 'wheels',
    constructRate: fx.from(json.construct_rate ?? 1),
    repair: repairJobFromJson(json, abilities.includes('repair')),
    hp: fx.from(json.hull.hp),
    armorFront,
    armorSide,
    armorRear,
    isSoft,
    // Computed once here rather than per-tick in stepCombat: it is a property
    // of the type, and the combat loop runs for every unit every tick.
    bodyAimed: isSoft && armorFront === armorSide && armorSide === armorRear,
    era: json.hull.era ?? false,
    suppResFactor: fx.sub(ONE, suppRes >> 1),
    hasAps: aps !== undefined,
    apsPk: fx.from(aps?.base_pk ?? 0),
    apsMagazine: aps?.magazine ?? 0,
    apsReloadTicks: fx.toInt(fx.mul(fx.from(aps?.reload_s ?? 0), fx.fromInt(TICKS_PER_SECOND))),
    apsReserve: aps !== undefined && aps.reserve !== undefined ? aps.reserve : -1,
    apsRearmTicks: fx.toInt(fx.mul(fx.from(aps?.rearm_s ?? 0), fx.fromInt(TICKS_PER_SECOND))),
    apsIneffectiveMask: apsMask,
    speed,
    stepPerTick: fx.mul(speed, DT),
    turnPerTick: turnPerTick > 0 ? turnPerTick : ONE,
    optics: fx.from(json.sensors.optics),
    sight,
    sightSq: fx.mul(sight, sight),
    signature: fx.from(json.sensors.signature ?? 1),
    firingSigMult: fx.from(json.sensors.firing_signature_mult ?? 4),
    thermal: json.sensors.thermal ?? false,
    weapons: (json.weapons ?? []).map(weaponFromJson),
    figures: figuresFromJson(json),
    wounds: woundsFromJson(json),
    woundedTypeIdx: -1,
    isWounded: json.role === 'wounded',
    canCarry: json.hull.can_carry ?? null,
    stabiliseRadiusSq: stabiliseSq,
    rescue:
      json.rescue === undefined
        ? null
        : {
            radiusSq: woundRadiusSq(json.id, 'rescue.radius_tiles', json.rescue.radius_tiles),
            treatTicks: woundSeconds(json.id, 'rescue.treat_s', json.rescue.treat_s),
            dragMult: fx.from(json.rescue.drag_speed_mult),
            carryMult: fx.from(json.rescue.carry_speed_mult),
            // GH-1946: 0 = this medic never tends (every shipped medic until the data switch-on).
            tendRadiusSq: json.rescue.tend_radius_tiles === undefined ? 0 : woundRadiusSq(json.id, 'rescue.tend_radius_tiles', json.rescue.tend_radius_tiles),
          },
    aura: unitAuraFromJson(json),
    isOfficer: json.officer !== undefined,
    hostileArea: unitHostileAreaFromJson(json),
    orders: officerOrdersFromJson(json),
    observerScatter: observerScatterFromJson(json),
    priorityCaller: priorityCallerFromJson(json),
  };
  // GH-1946: the tend job only walks a medic to a patient and stands it there; the HEAL is its aura. A medic that tends with no aura that heals a foot
  // squad to full (heal_cap 1.0) would stand beside its patient forever (regen stops at the cap), so the loader refuses that data.
  if (type.rescue !== null && type.rescue.tendRadiusSq > 0) {
    const heals = (type.aura ?? []).some((e) => e.affects === AFFECTS_FOOT && e.healRate > REGEN_FRAC && e.healCap >= ONE);
    if (!heals) throw new Error(`unit ${json.id}: rescue.tend_radius_tiles needs an aura that heals foot units to full (heal_per_s above field regen, heal_cap 1.0)`);
  }
  return type;
}

/**
 * GH-10 S2: a type's ordered-repair numbers, converted once at load (invariant 1: authored in seconds, counted in ticks). The
 * component clock is the aura's `repair_components_s` conversion, the hp rate the aura's `healRate` rounding, so 30 s and 1%/s
 * mean exactly what they mean on the workshop. Null without the ability or without the block. A block outside the schema's
 * bounds (`unit.schema.json`) throws, so a hand-built type cannot give a job a zero clock or a ceiling above max hp.
 */
function repairJobFromJson(json: UnitTypeJson, hasAbility: boolean): { componentTicks: number; hpRate: Fx; hpCap: Fx } | null {
  const r = json.repair;
  if (r === undefined || !hasAbility) return null;
  // The bounds are compared in Q16.16, after `fx.from` (the one float boundary), rounded as it rounds the schema's own: 0.05 is 3277, 0.7 is 45875.
  const seconds = fx.from(r.component_s);
  const rate = fx.from(r.hp_per_s);
  const cap = fx.from(r.hp_cap);
  if (!(seconds >= ONE && seconds <= fx.fromInt(600))) throw new Error(`unit ${json.id}: repair.component_s must be 1..600 s, got ${r.component_s}`);
  if (!(rate > 0 && rate <= (((ONE * 5 + 50) / 100) | 0))) throw new Error(`unit ${json.id}: repair.hp_per_s must be above 0 and at most 0.05, got ${r.hp_per_s}`);
  if (!(cap >= (((ONE * 7 + 5) / 10) | 0) && cap <= ONE)) throw new Error(`unit ${json.id}: repair.hp_cap must be 0.7..1, got ${r.hp_cap}`);
  return {
    componentTicks: fx.toInt(fx.mul(seconds, fx.fromInt(TICKS_PER_SECOND))),
    hpRate: ((rate + (TICKS_PER_SECOND >> 1)) / TICKS_PER_SECOND) | 0,
    hpCap: cap,
  };
}

/** GH-707: `hull.figures`, an integer 1-8, absent 1. */
function figuresFromJson(json: UnitTypeJson): number {
  const f = json.hull.figures ?? 1;
  if (!Number.isInteger(f) || f < 1 || f > 8) throw new Error(`unit ${json.id}: hull.figures must be an integer 1..8, got ${f}`);
  return f;
}

// ---------------------------------------------------------------------------
// Commands and events
// ---------------------------------------------------------------------------

export type Command =
  /** `exact`: keep the point as given and assign no slot — for orders the sim
   *  issues ITSELF to shepherd a unit to a point a rule has already chosen (a
   *  civilian's refuge), never for a player order. A group formation exists to
   *  answer "where should these units stand"; an exact order already has the
   *  answer, and spreading it around would move a unit off ground a rule
   *  picked. Such an order still RESERVES its goal tile against everyone
   *  else's slots — it opts out of being placed, not out of being avoided.
   *  `CivilianFlight` (`./civilians`) is the sole intended caller. A patrol
   *  leg (`mission.ts`'s `stepPatrols`) is deliberately NOT exact: it is an
   *  ordinary order, because a patroller whose waypoint tile is held by an
   *  idle friend should stop beside it rather than displace it — spec
   *  `2026-09-15-group-formation-design.md` §4.3. */
  /** `formation` (GH-859 P1a): the id of a registered combat formation (`addFormationType`).
   *  Absent, or an id the world does not hold, is today's order exactly. */
  | { kind: 'move'; ids: number[]; x: Fx; y: Fx; append?: boolean; exact?: boolean; formation?: string }
  /** `sweep`: having arrived, go on to hunt what the side remembers
   *  (`stepSweep`). Without it an attack-move STOPS WHERE IT WAS SENT and
   *  fights whatever comes inside its own engagement range from there — the
   *  lead's ruling of 2026-10-11, because a player who clicks a tile means
   *  that tile. The sweep exists so an AI wave or a scripted `commit` does
   *  not park in a staring contest with a hidden defender, so those callers
   *  ask for it (`mission.ts`). It is data on the order, never a guess at
   *  who sent it: the sim does not know which side is "the player". */
  | { kind: 'attackMove'; ids: number[]; x: Fx; y: Fx; append?: boolean; exact?: boolean; sweep?: boolean; formation?: string }
  | { kind: 'halt'; ids: number[] }
  /** N2 (L3, D2). `hold`: halt's own writes on a free unit -- the walk ends, an
   *  ambush is dropped, the unit stands and fires on what comes; a garrisoned or
   *  carried unit is left as it is (the building or the vehicle is its hold).
   *  `ambush`: the same halt, then `setAmbush(id, radius ?? AMBUSH_RADIUS_DEFAULT)`.
   *  Both skip a dead, routed, garrisoned or carried id; a buried one never gets
   *  here (the containment filter).
   *  `patrol` (N3 Task 9, Q6): the same halt, then walk `waypoints` (2 to
   *  `MAX_PATROL_WAYPOINTS`, Q16.16 points) in order and round again, halting to
   *  fight on contact as the mission runtime's `stepPatrols` does (`stepPatrolStance`).
   *  Any later order naming the unit drops it (`dropPatrol`); a refused `attack` or
   *  `rescue` changes nothing, as ever (GH-420). A count out of bounds refuses the
   *  whole command. */
  | { kind: 'setStance'; ids: number[]; stance: 'hold' | 'ambush'; radius?: Fx }
  | { kind: 'setStance'; ids: number[]; stance: 'patrol'; waypoints: [Fx, Fx][] }
  /** `spread` (GH-972): a player's group order. The `ids` are shared out across `structure` and the nearest
   *  open buildings in reach (`planGarrisonSpread`), and a unit that finds its building full (while walking
   *  or at the door) goes to the nearest one with room (`redirectSpread`). Absent = today's order: every
   *  unit walks to `structure`, and the overflow waits at its door. Scripted garrisons never set it. */
  | { kind: 'garrison'; ids: number[]; structure: number; spread?: boolean }
  /** Climb aboard a vehicle with seats.
   *  `carriers` (GH-972): the other carriers the player had selected. With two or more ground carriers in
   *  all (this one included) the riders are shared out across them by free seats (`planLoadSpread`), each
   *  walking to its own. Absent = today's order: everyone boards `carrier`. */
  | { kind: 'load'; ids: number[]; carrier: number; carriers?: number[] }
  /** Put the passengers down beside the vehicle.
   *  `x`/`y` (GH-698, unload-at-point; both or neither): an AIR carrier flies to the landing footprint
   *  nearest that point (`lzFor`, the R2 rules), lands, unloads there and stays landed. Landed or landing
   *  elsewhere, it lifts first. No footprint within reach: refused with a `landRefused` event and nothing
   *  changed. A ground carrier ignores the point (today's everyone-out beside the hull). Absent = today's
   *  order. Q16.16, as every order's point. */
  | { kind: 'unload'; ids: number[]; x?: Fx; y?: Fx }
  /** Bought with intel: reveal everything hostile around a point. */
  | { kind: 'reveal'; side: number; x: Fx; y: Fx }
  /** Bought with intel: a precision strike, attributed to the caller so
   *  ROE charges it to the player who ordered it. */
  | { kind: 'callStrike'; caller: number; x: Fx; y: Fx; profile?: number } // absent = FS_AIR_STRIKE
  /** Lay a screen: the counterplay to prepared fire. */
  | { kind: 'smoke'; ids: number[]; x: Fx; y: Fx }
  /** GH-298 (officers S5): an officer's three orders. Each names its officer in `officer`, never in `ids`, so the
   *  shared prelude of `applyCommands` (the containment filter, the builder, medic, tunnel, formation and focus
   *  blocks) never runs for them: a refused order changes nothing (GH-420), and an accepted one changes only what the
   *  order itself writes. `rally`: own soft foot near her that are pinned or routed rally now. `assaultOrder`:
   *  `squads` (own foot near her) take a higher pin line and less suppression for a window, then pay an after-cost.
   *  `digIn`: own foot near her dig in after standing still. Refused with `orderRefused` when she has no charge, is
   *  cooling, is pinned, is below ground, or when the order would reach nobody. Never in a versus room (`validateCommand`). */
  | { kind: 'rally'; officer: number }
  | { kind: 'assaultOrder'; officer: number; squads: number[] }
  | { kind: 'digIn'; officer: number }
  /**
   * Bring a named building down. Charges otherwise go in automatically
   * wherever a demolisher happens to halt, which is fine for a shed and not
   * fine for a mosque: designating the structure is how the player takes
   * responsibility for a protected site, and the ROE bill that follows.
   */
  | { kind: 'demolish'; ids: number[]; structure: number; mode?: 'breach' }
  /**
   * Set a collapse charge on a tunnel route. The team walks to the nearest
   * spoil still showing on the surface and works there; the route must be
   * identified by the team's own side before the clock runs (suspected is a
   * blip, not a firing solution), and the collapse kills everyone below.
   */
  | { kind: 'chargeTunnel'; ids: number[]; tunnel: number }
  /**
   * GH-7 S3: work device `device` until it is safe. Only a `defuse` unit takes it (the rest of the selection keeps its
   * orders); it walks beside the device, and stepDefuse holds the clock at zero until the team's side has identified it and
   * resets it whenever the team is moved, pinned, garrisoned, below ground, carried or out of reach (the lead's D7). Refused
   * before the bell; dropped in versus rooms (`ownership.ts`), which have no devices.
   */
  | { kind: 'defuse'; ids: number[]; device: number }
  /**
   * Versus tunnels (GH-681): walk to the nearer end of route `tunnel` -- the
   * mouth or the vent -- and go below there. Only foot units of the route's
   * owning side (`TunnelRouteJson.side`) take it; a route with no owner admits
   * nobody. Entered at the mouth, the unit crawls to the vent at
   * `TUNNEL_TILES_PER_S`; entered at the vent, it is there at once. Any later
   * order naming the unit cancels the walk.
   */
  | { kind: 'enterTunnel'; ids: number[]; tunnel: number }
  /**
   * Versus tunnels (GH-681): bring buried units that have reached the vent up,
   * target or not. `raid` is the scripted pop-up (the exposure window and the
   * volley, then back down); `exit` comes up for good. The one command the
   * containment rule lets reach a buried unit.
   */
  | { kind: 'vent'; ids: number[]; mode: 'raid' | 'exit' }
  /**
   * Fire on THIS enemy (Stage 4 targeted fire, GH-420). Sets the unit's
   * `focusTarget`; any other order that names the unit releases it. The sim
   * accepts the order on geometry-free grounds only (`canFocus`): whether a
   * given weapon can hurt the target from where it stands flips with the
   * target's facing, so that judgement is the app's to show and the combat
   * step's to apply. A refused id is a no-op.
   */
  | { kind: 'attack'; ids: number[]; target: number }
  /**
   * GH-707 Task 5: treat and carry THIS wounded. Taken by medics only (a type with a `rescue`
   * block), for a target that is DOWN or STABILISED, not aboard anything, and of the medic's
   * own side or identified by it -- an enemy or civilian the side cannot see is refused. The
   * one way to rescue an enemy wounded (D2). A refused id changes nothing.
   */
  | { kind: 'rescue'; ids: number[]; target: number }
  /**
   * GH-1946 (the medic heal design, D3): go to THIS damaged friendly foot squad and stand beside it, so the medic's aura heals it, until it is
   * at its ceiling or another order replaces this one. Taken by a medic with `rescue.tend_radius_tiles` that carries nobody, for a target of
   * its own side that is damaged. A refused id changes nothing.
   */
  | { kind: 'tend'; ids: number[]; target: number }
  /**
   * GH-10 S2 (the repair design, ruled on GH-10): go to THIS damaged friendly ground vehicle, stand at its nearer flank and repair it
   * step by step (running gear, then the gun, with hp alongside) until it is sound and at the job's ceiling, or another order
   * replaces this one. Taken by a type with a `repair` block that is not routed, carried, garrisoned or underground, for a living
   * ground vehicle of its own side on the surface that is not itself and is damaged (`canRepairHull`). A refused id changes nothing.
   */
  | { kind: 'repair'; ids: number[]; target: number }
  /** N2: buy a unit. The MissionRuntime prices and queues it; the sim never
   *  executes it (R-3). Any human-held side (N3 Task 4; `MissionRuntime.applyQueued`). */
  | { kind: 'build'; side: number; unit: string; line?: number }
  /** F4: cancel `index` on production line `line` (-1 = the item in progress). Runtime-priced. */
  | { kind: 'cancelBuild'; side: number; line: number; index: number }
  /** F4: set a line's rally point. Runtime-resolved (blocked tiles are the runtime's refusal). */
  | { kind: 'setRally'; side: number; line: number; x: Fx; y: Fx }
  /** F4: clear a line's rally point. */
  | { kind: 'clearRally'; side: number; line: number }
  /** N2: one call from F1's fire-support menu, priced as `build` is. */
  | { kind: 'support'; side: number; support: SupportKind; x: Fx; y: Fx }
  /** GH-298 (officers S6): the fires officer's priority call on a point he can see. Priced and run by the runtime
   *  (`requestPriorityCall`), as `support` is; it names no unit, because the runtime knows its officer. */
  | { kind: 'priorityCall'; side: number; x: Fx; y: Fx }
  /**
   * Field works (#277): raise a `buildable` structure type with its footprint's top-left tile at
   * integer tile (x, y). The site belongs to the builders' side (the first qualifying id's; ids
   * of another side are ignored). The sim re-checks `placementReason` here and answers with
   * `constructQueued` or `constructRefused`. Naming the type and origin of a live site of the
   * same side JOINS it instead (a second engineer resuming a staked site), with no new row.
   * GH-73 (B1): a RUN type (`buildable.run`) may also name `dir` (0 east, 1 south, 2 west, 3 north) and `len` (1 to
   * MAX_RUN_TILES): a straight line of 1x1 tiles from (x, y), one site row, staked and built a tile at a time. Both are absent
   * on every other type (a command that names them there, or out of range, is malformed and dropped). A join must also name
   * the same `dir` and `len`.
   */
  | { kind: 'construct'; ids: number[]; structType: number; x: number; y: number; dir?: number; len?: number }
  /** Field works: take a site down. Unstaked, the row is freed; staked, the structure is
   *  removed (`removeStructure`); a completed site is no longer a site, so it is ignored. */
  | { kind: 'cancelConstruct'; site: number }
  /**
   * Field works through the order sink (GH-277 follow-up): the player's request to raise listed
   * works type `works` (its JSON id) with its footprint's top-left tile at integer tile (x, y),
   * with `ids` as the builders (empty: the runtime's nearest idle carrier). Runtime-priced, like
   * `build`: the sim sets it aside and `MissionRuntime.applyQueued` runs it through
   * `requestConstruct`, which takes the price and queues the sim's own `construct`.
   */
  | { kind: 'raiseWorks'; side: number; works: string; x: number; y: number; ids: number[]; dir?: number; len?: number }
  /** The player's request to take down one of his own field-works sites (`site` is the works
   *  row). Runtime-run (`requestCancelWorks`), which queues the sim's `cancelConstruct`. */
  | { kind: 'cancelWorks'; side: number; site: number }
  /** Capture the flag v2 (GH-976): this side presses Ready. Both sides ready brings the bell forward to
   *  `SETUP_BELL_DELAY_TICKS` later (`Sim.beginSetup`). A repeat, a bad side, or one after the bell is a no-op. */
  | { kind: 'setupReady'; side: number }
  /** Capture the flag v2 (GH-976): during the set-up, place one piece of `side`'s kit (`kit` is the slot of
   *  `Sim.setSetupKit`) on integer tile (x, y). The sim answers `fortified` or `fortifyRefused` (`Sim.fortifyReason`). */
  | { kind: 'fortify'; side: number; kit: number; x: number; y: number }
  /** Capture the flag v2 (GH-976): during the set-up, take down the kit piece `side` placed on tile (x, y) and refund its
   *  allowance (not the placement). The sim answers `unfortified` or `unfortifyRefused`. */
  | { kind: 'unfortify'; side: number; x: number; y: number };

/** The commands the sim drops while a set-up is active (R0.5): each could damage, or take a unit off the board, before
 *  the bell. `support` is also dropped at the net layer; it is listed because the sim holds the invariant. The first
 *  statement of `applyCommands`' per-command loop tests it, before any side effect. */
export const SETUP_REFUSED_KINDS: ReadonlySet<Command['kind']> = new Set<Command['kind']>([
  'smoke', 'demolish', 'chargeTunnel', 'defuse', 'attack', 'enterTunnel', 'vent', 'reveal', 'callStrike', 'support', 'priorityCall', 'construct', 'cancelConstruct',
]);

/** The set-up phase a world is built with (`Sim.beginSetup`). */
export interface SetupSpec {
  /** The tick the bell rings unless both sides Ready earlier: seconds x 20. > 0. */
  readonly untilTick: number;
  /** Per tile: 0 / 1 the side that may stand there before the bell, -1 the band. Length width*height. */
  readonly region: Int8Array;
}

/** Why a field-works footprint is refused (`Sim.placementReason`), the first failing rule. */
export type PlacementRefusal = 'off_map' | 'blocked' | 'no_footing' | 'not_level' | 'overlap' | 'seals_passage';

/** Why a set-up kit piece is refused (`Sim.fortifyReason`), the first failing rule: the set-up's own checks, then the
 *  footprint rules a field-works site obeys. */
export type FortifyRefusal = PlacementRefusal | 'not_setup' | 'no_kit' | 'placements_spent' | 'outside_region' | 'banned' | 'occupied' | 'no_structure_slot';

/** The eight commands the sim sets aside for the MissionRuntime to price and run (N2, F4, and
 *  field works' `raiseWorks`/`cancelWorks`, and the officers' `priorityCall`): `queueCommand` never hands them to `applyCommands`. */
export type RuntimeCommand = Extract<Command, { kind: 'build' | 'support' | 'cancelBuild' | 'setRally' | 'clearRally' | 'raiseWorks' | 'cancelWorks' | 'priorityCall' }>;
/** `takeRuntimeCommands`' answer when nothing is set aside: shared, frozen, no allocation. */
const NO_RUNTIME_COMMANDS: readonly RuntimeCommand[] = Object.freeze([]);
// applyMove's march bookkeeping for a plain order: shared, empty, never pushed to (GH-859 P1b).
const NO_LEG_SLOTS: readonly Map<number, [number, number]>[] = Object.freeze([]);
const NO_CHECKPOINT_TILES: readonly number[] = Object.freeze([]);

/** The same command aimed at fewer units. A generic copy rather than an
 *  in-place splice, because the queued object belongs to the sender. */
function withIds<T extends { ids: number[] }>(cmd: T, ids: number[]): T {
  return { ...cmd, ids };
}

export type ContactLevel = 'suspected' | 'identified' | 'lost';
export type FacingArc = 'front' | 'side' | 'rear';
/**
 * GH-1380: how a unit died, on its `destroyed` event. Read by the app's kill-cause line; nothing in the sim reads it back, and no event is
 * folded into `hash()`, so it moves no byte of state.
 *  - `direct`: the round, beam or kamikaze strike that named it (`weaponId` set);
 *  - `splash`: inside a blast radius (`weaponId` set when a weapon made the blast; a placed charge has none);
 *  - `strike`: a called fire-support strike (`by` is the caller; no weapon);
 *  - `bleed`: a down wounded's bleed ran out (`by` is who downed him);
 *  - `collapse`: a building or a tunnel came down with it inside;
 *  - `carrier`: it went down with its carrier (an air carrier shot down, or a rider's bail-out injuries);
 *  - `spent`: a munition spent itself on its target (a kamikaze's strike, a swarm's last dive);
 *  - `other`: a dev or test kill (`debugKill`).
 */
export type DeathCause = 'direct' | 'splash' | 'strike' | 'bleed' | 'collapse' | 'carrier' | 'spent' | 'other';
export type ComponentResult =
  | 'crew_shaken'
  | 'mobility_kill'
  /** #706: a mobility hit on a `gear: wheels` hull that was sound -- it is now
   *  SLOWED (`mobilityDamaged`), not stuck, and keeps driving. */
  | 'mobility_damaged'
  | 'firepower_kill'
  | 'combat_ineffective';

/** Every roll the model makes is on an event, in full, for the debug overlay.
 *  All numeric payloads are raw Q16.16 — the render side converts. */
export type SimEvent =
  | { kind: 'setupReady'; tick: number; side: 0 | 1 }
  | { kind: 'setupBell'; tick: number }
  | { kind: 'fortified'; tick: number; side: 0 | 1; kit: number; structure: number; x: number; y: number }
  | { kind: 'fortifyRefused'; tick: number; side: number; kit: number; x: number; y: number; reason: FortifyRefusal }
  | { kind: 'unfortified'; tick: number; side: 0 | 1; kit: number; structure: number; x: number; y: number }
  | { kind: 'unfortifyRefused'; tick: number; side: number; x: number; y: number; reason: 'not_setup' | 'no_piece' | 'occupied' }
  | { kind: 'spawn'; tick: number; entity: number; typeId: string; side: number }
  | {
      kind: 'contact';
      tick: number;
      side: number;
      target: number;
      level: ContactLevel;
      confidence: Fx;
      observer: number;
      /** Field works (#277 Task 7): the sensor structure that saw it, present only when the
       *  observation was structure-sourced, in which case `observer` is -1. */
      observerStructure?: number;
    }
  | {
      kind: 'fire';
      tick: number;
      shooter: number;
      /** Target unit, or -1 when the round is aimed at a building. */
      target: number;
      /** Target structure when `target` is -1. */
      structure?: number;
      weaponId: string;
      pHit: Fx;
      roll: Fx;
      willHit: boolean;
      breakdown: {
        accuracy: Fx;
        rangeFalloff: Fx;
        coverMod: Fx;
        motionMod: Fx;
        stanceMod: Fx;
        suppressionMod: Fx;
        /** E6 N2: present only when the target is a swarm that authors `hit_mult` (< 1). */
        sizeMod?: Fx;
      };
    }
  | { kind: 'aps'; tick: number; target: number; shooter: number; pIntercept: Fx; roll: Fx; intercepted: boolean }
  | {
      kind: 'impact';
      tick: number;
      shooter: number;
      target: number;
      weaponId: string;
      arc: FacingArc;
      effectiveArmor: Fx;
      penetration: Fx;
      pPen: Fx;
      roll: Fx;
      penetrated: boolean;
    }
  | { kind: 'component'; tick: number; target: number; result: ComponentResult; overmatch: Fx }
  | { kind: 'nearMiss'; tick: number; shooter: number; weaponId: string; x: Fx; y: Fx }
  /** E3 (GH-709): one bomblet of a submunition round landed at (x, y). A round's
   *  bomblets are pushed consecutively, `index` 0 to `count - 1`, in the tick the
   *  parent lands; `weaponId` is the parent's. The ROE judge groups a round by
   *  them. A submunition round raises no `nearMiss` and no `impact` of its own. */
  | { kind: 'submunition'; tick: number; by: number; weaponId: string; x: Fx; y: Fx; index: number; count: number }
  | { kind: 'ambushSprung'; tick: number; entity: number }
  /** GH-859 P1a: an ambush formation's ring was discovered (a member sprang, or was fired on) and the
   *  whole group springs: `entity` is the first member to be fired on or to spring, `group` its row.
   *  Pushed once per group, when the springing is set in motion (during the tick of the hit or the
   *  spring); `stepFormationContact` clears the rest of the ring's stances at the start of the NEXT tick,
   *  before combat, so the ring fires from that next tick. */
  | { kind: 'formationSprung'; tick: number; side: number; group: number; entity: number }
  /** GH-859 P1b: a marching `halt` or `press` group made contact: `entity` is the first member to be fired on or to
   *  fire, `x`/`y` the contact point (the source of the fire that hit it, or the target it fired at) and `drill` the
   *  formation's `FM_DRILL_*`. Pushed once per group, on the tick of the contact; `stepFormationContact` runs the drill at
   *  the start of the NEXT tick (a `spring` group raises `formationSprung` instead). */
  | { kind: 'formationContact'; tick: number; side: number; group: number; entity: number; x: Fx; y: Fx; drill: number }
  /** GH-859 P1b: a marching group's checkpoint was released: every member waiting at it goes on. `leg` is the
   *  checkpoint released (1-based, the highest released so far) and `legs` the group's checkpoint count. Pushed
   *  by `stepFormationMarch`, on the tick after the last arrival or `dress_s` after the first one. */
  | { kind: 'formationReleased'; tick: number; side: number; group: number; leg: number; legs: number }
  /** GH-859 P1b: a group member answered a call, or came home from one: `entity` is the aircraft (`strike`: an
   *  attack-move to the contact tile, `spot`: a move there) or the foot medic (`casualty`: a rescue of a man who
   *  went down), and `return` is either one sent back to where it left the march. One per answerer. */
  | { kind: 'formationCall'; tick: number; side: number; group: number; entity: number; call: 'strike' | 'spot' | 'casualty' | 'return' }
  | { kind: 'strike'; tick: number; by: number; x: Fx; y: Fx; profile: number }
  | { kind: 'smokeLaid'; tick: number; by: number; x: Fx; y: Fx }
  | { kind: 'revealed'; tick: number; side: number; count: number }
  | { kind: 'structureHit'; tick: number; structure: number; by: number; damage: Fx; hpLeft: Fx }
  | { kind: 'structureDestroyed'; tick: number; structure: number; by: number }
  /** GH-3031: a breach charge fired on `structure`, set by unit `by`. The building stands. */
  | { kind: 'structureBreached'; tick: number; structure: number; by: number }
  /** GH-1438 E1: gate `structure` finished swinging open: its tiles are passable from this tick. */
  | { kind: 'gateOpened'; tick: number; structure: number }
  /** GH-1438 E1: gate `structure` finished swinging shut: its tiles are blocked from this tick. */
  | { kind: 'gateClosed'; tick: number; structure: number }
  | { kind: 'garrison'; tick: number; entity: number; structure: number; entered: boolean }
  /** GH-3405: a `garrison` order named a building that is no longer standing. One per order, for `side`. */
  | { kind: 'garrisonRefused'; tick: number; side: number; structure: number; reason: 'gone' }
  | { kind: 'transport'; tick: number; entity: number; carrier: number; loaded: boolean }
  | { kind: 'ventOpened'; tick: number; tunnel: number }
  | {
      kind: 'tunnelContact';
      tick: number;
      side: number;
      tunnel: number;
      level: ContactLevel;
      observer: number;
      /** Field works (#277 Task 7): the sensor structure, when structure-sourced (`observer` -1). */
      observerStructure?: number;
    }
  | { kind: 'surfaced'; tick: number; entity: number; tunnel: number }
  | { kind: 'submerged'; tick: number; entity: number; tunnel: number }
  | { kind: 'tunnelCollapsed'; tick: number; tunnel: number; by: number }
  /** E6 (GH-274, G1): a `placed` demolisher armed a fused charge on `structure`. `by` is the
   *  carrier; it stays the attribution when the fuse runs out, alive or not. */
  | { kind: 'chargeSet'; tick: number; structure: number; by: number; fuseTicks: number }
  /** E6 (GH-274, G1): the fuse ran out. The structure fell and the blast has been dealt. */
  | { kind: 'chargeDetonated'; tick: number; structure: number; by: number }
  /** GH-7 S1: device `device` (of type `typeId`) went off at (x, y), set off by unit `trigger`. `hull` is the penetration roll in full
   *  when the trigger was a hard hull (every roll is on an event); absent for a soft trigger, which takes the damage whole. Nobody is
   *  credited: every death it causes has `by` -1. Never an `impact`: readers of `impact` index `shooter`, and a device has none. */
  | {
      kind: 'deviceDetonated';
      tick: number;
      device: number;
      typeId: string;
      x: Fx;
      y: Fx;
      trigger: number;
      hull?: { effectiveArmor: Fx; penetration: Fx; pPen: Fx; roll: Fx; penetrated: boolean };
    }
  /** GH-7 S2: side `side`'s contact on device `device` moved to `level` (the device ladder, stepDetection). `observer` is the
   *  `defuse` carrier whose search found it, or -1 when eyes did (or the contact was lost). The runtime marks the device's
   *  tag on side 0's `identified` (the ledger, §4.4). */
  | { kind: 'deviceContact'; tick: number; side: number; device: number; level: 'suspected' | 'identified' | 'lost'; observer: number }
  /** GH-7 S3: unit `by` cleared device `device` at (x, y) with no blast (stepDefuse). */
  | { kind: 'deviceDefused'; tick: number; device: number; x: Fx; y: Fx; by: number }
  | { kind: 'routed'; tick: number; entity: number }
  /** #706: a stuck ground hull's crew fixed it in the field (FIELD_FIX_TICKS of
   *  quiet, halved by a `repair` unit standing by). It is SLOWED now, not sound. */
  | { kind: 'fieldFixed'; tick: number; entity: number }
  /** GH-10 S2: an ordered repair finished a step on hull `entity`: `gear` (slowed to sound), `gun` (gun-out to live) or `done` (the
   *  hull is sound and at the job's ceiling, and the job ended). `by` is the repairer that worked it. Stuck to slowed is the
   *  crew's own `fieldFixed`, counted faster while the job is in place. */
  | { kind: 'repaired'; tick: number; entity: number; by: number; step: 'gear' | 'gun' | 'done' }
  | { kind: 'rallied'; tick: number; entity: number }
  /** GH-18 (surrender, design GH-2794 §2.3): routed `entity` gave himself up to side-0 foot unit `by`, who held him
   *  identified within reach while no hostile fire had landed on him. Only in a world that called `enableSurrender()`. */
  | { kind: 'surrendered'; tick: number; entity: number; by: number }
  /** GH-18 (§3.3): prisoner `entity` was sent to the rear after PRISONER_PROCESS_TICKS under guard; `by` is the guard
   *  of the last counted tick. He leaves the board alive (`alive` 0, `rearSent` 1), neither dead nor `removed`. */
  | { kind: 'prisonerTaken'; tick: number; entity: number; by: number }
  | { kind: 'pinned'; tick: number; entity: number }
  | { kind: 'unpinned'; tick: number; entity: number }
  /** `cause` and `weaponId` (GH-1380) say how: the sim always sets `cause`, and `weaponId` whenever a weapon dealt the killing damage.
   *  Optional in the type only so a hand-built event stays legal. Never read by the sim, never hashed. */
  | { kind: 'destroyed'; tick: number; entity: number; by: number; cause?: DeathCause; weaponId?: string }
  /** GH-707: a man fell wounded. `entity` is the wounded (a new `wounded`-role unit, or the
   *  unit itself when it went down in place); `parent` the squad he fell from, -1 in place or
   *  for the squad's last man (ruling 5); `by` who downed him, -1 for nobody. */
  | { kind: 'woundedDown'; tick: number; entity: number; parent: number; by: number }
  /** GH-707: a man of squad `entity` was killed outright at a share crossing (the roll failed,
   *  the side's wounded cap or the sim's capacity was reached, or no wounded type resolves).
   *  The squad's LAST man is its `destroyed`, never this. */
  | { kind: 'manKilled'; tick: number; entity: number; by: number }
  /** GH-707: a DOWN wounded's bleed ran out. Followed in the same tick by his `destroyed`,
   *  whose `by` is the man who downed him (`woundBy`), so kill credit and Conduct stay
   *  with the shooter. */
  | { kind: 'bledOut'; tick: number; entity: number }
  /** GH-707 Task 4: a wounded aboard `carrier` left the fight alive -- a ground carrier on its
   *  side's evac point, or an air carrier lifting off. `side` is the RESCUING side (the
   *  carrier's), which Conduct reads. He is `alive` 0 with no `destroyed`. */
  | { kind: 'woundEvacuated'; tick: number; entity: number; carrier: number; side: number }
  /** GH-707 Task 5: `medic` finished treating DOWN wounded `entity`: he is STABILISED and
   *  bleeds no more. */
  | { kind: 'woundStabilised'; tick: number; entity: number; medic: number }
  /** GH-707 Task 6: wounded `entity` was carried within `admit_radius` of aid structure
   *  `structure` working for the carrier's side `side` (owned by it, or a neutral camp that produces for it) (the ADMITTING side, which Conduct reads)
   *  and is under treatment there: `alive` 0, `removed` 1, no `destroyed`. */
  | { kind: 'woundAdmitted'; tick: number; entity: number; structure: number; side: number }
  /** GH-707 Task 6: admitted wounded `entity` walked back into squad `squad` (his own, or the
   *  nearest same-type squad below full when his own is gone): one man more, a scarred share
   *  of hp. A treatment that ends any other way is a `woundEvacuated` with `carrier` -1. */
  | { kind: 'woundRejoined'; tick: number; entity: number; squad: number }
  /** GH-707 Task 6: aid structure `structure` fell while admitted wounded `entity` was under
   *  treatment there: he is lost (woundState GONE). */
  | { kind: 'woundLost'; tick: number; entity: number; structure: number }
  /** GH-1007: an air carrier's landing was refused because no footprint within LZ_SEARCH_TILES is
   *  clear. Raised from command handling AND mid-tick, from the end of a LIFTING phase with a
   *  queued unload (there the riders stay aboard, AIRBORNE, with no retry). Nothing else changed. The app words it; the sim shows no text. */
  | { kind: 'landRefused'; tick: number; carrier: number; reason: 'no_clear_ground' }
  /** GH-298 (officers S5): an officer's order that changed nothing, and why, so the HUD can say so (GDD 5.8). An order
   *  naming a dead unit, a non-officer or an order its type does not carry is dropped with no event. */
  | {
      kind: 'orderRefused';
      tick: number;
      entity: number;
      ability: OfficerOrderAbility;
      reason: 'no_charges' | 'cooling' | 'pinned' | 'buried' | 'carried' | 'garrisoned' | 'no_one';
    }
  /** Field works (#277): a `construct` was accepted. `builder` is the lowest qualifying id the
   *  command named. `joined`: it named a live site's type and origin and joined that site rather
   *  than opening one (nothing new to pay for). */
  | { kind: 'constructQueued'; tick: number; site: number; structType: number; x: number; y: number; builder: number; joined: boolean; dir?: number; len?: number }
  /** Field works: a `construct` the sim would not take. `no_builder`: no id named was a living,
   *  surface `construct` unit that could take the order. `no_structure_slot` (GH-1798): every structure
   *  id is built or held by an unstaked site, so the site could never stake. The runtime refunds on this. */
  | { kind: 'constructRefused'; tick: number; structType: number; x: number; y: number; reason: PlacementRefusal | 'no_site_slot' | 'no_builder' | 'no_structure_slot'; dir?: number; len?: number }
  /** Field works: the first builder arrived and the footprint is now a structure, at progress 0. */
  | { kind: 'constructStaked'; tick: number; site: number; structure: number }
  /** Field works: progress reached ONE; the site row is free again. */
  | { kind: 'structureComplete'; tick: number; site: number; structure: number }
  /** Field works: a site was cancelled. `structure` -1 when it was never staked; `progress` is
   *  what had been built (0 unstaked), for the runtime's refund. */
  | { kind: 'constructCancelled'; tick: number; site: number; structure: number; progress: Fx }
  /** GH-73 (B1): a run's tile under work reached ONE (it replaces `structureComplete` for a run). `cursor` is the index of the
   *  tile just completed; the next tile, if any, is the site's work from now on. */
  | { kind: 'constructTileComplete'; tick: number; site: number; structure: number; cursor: number }
  /** GH-73 (B1): a run is over and its row is free; what the runtime settles a run's charge on. `cursor` and `len` are the
   *  run's at the end; `unstaked` is how many of its tiles were never staked (refunded in full); `structure` is the cursor
   *  tile's structure when a cancel removed it (else -1), with `progress` what it had reached (0 otherwise). */
  | { kind: 'runEnded'; tick: number; site: number; cursor: number; len: number; reason: RunEndReason; structure: number; progress: Fx; unstaked: number }
  /**
   * A mission `remove` trigger took this entity off the board — the enemy's
   * act, never the player's, and never a death. Emitted by `removeFromPlay`,
   * which does not call `destroy()`: no `by`, because nothing did this to
   * it in combat terms, and `stepRoe` (which only reads `destroyed`) is
   * built to see nothing here on purpose.
   */
  | { kind: 'removed'; tick: number; entity: number; side: number }
  /** E6 (GH-274 item 3): a beam delivered its damage (`struck`, the dwell completed) or its heat
   *  reached the limit (`lockout`, silent until `until`). `target` is -1 on a lockout. No
   *  projectile exists; a presentation draws the line from this. */
  | { kind: 'beam'; tick: number; shooter: number; target: number; weaponId: string; phase: 'struck' | 'lockout'; until: number };

/** Every `SimEvent` kind, as a value.
 *
 *  A `type` cannot be iterated at runtime, and the tutorial validates step JSON
 *  against this list. `satisfies` ties it to the union: adding an event kind
 *  without adding it here fails typecheck.
 */
export const SIM_EVENT_KINDS = [
  'spawn', 'contact', 'fire', 'aps', 'impact', 'component', 'nearMiss', 'submunition', 'ambushSprung', 'formationSprung', 'formationContact', 'formationReleased', 'formationCall',
  'strike', 'smokeLaid', 'revealed', 'structureHit', 'structureDestroyed', 'structureBreached', 'gateOpened', 'gateClosed', 'garrison', 'garrisonRefused',
  'transport', 'ventOpened', 'tunnelContact', 'surfaced', 'submerged', 'tunnelCollapsed', 'chargeSet', 'chargeDetonated', 'deviceDetonated', 'deviceContact', 'deviceDefused', 'routed', 'rallied', 'surrendered', 'prisonerTaken', 'pinned', 'unpinned', 'destroyed',
  'fieldFixed', 'repaired', 'beam',
  'removed', 'woundedDown', 'manKilled', 'bledOut', 'woundEvacuated', 'woundStabilised',
  'woundAdmitted', 'woundRejoined', 'woundLost',
  'setupReady', 'setupBell', 'fortified', 'fortifyRefused', 'unfortified', 'unfortifyRefused',
  'landRefused', 'constructQueued', 'constructRefused', 'constructStaked', 'structureComplete', 'constructCancelled',
  'orderRefused', // GH-298 (officers S5)
  'constructTileComplete', 'runEnded',
] as const satisfies readonly SimEvent['kind'][];

/** Compile-time proof the list above covers the whole union.
 *
 *  `satisfies` catches a name that is not a kind. This catches a kind that is
 *  not in the list: add an event to `SimEvent` and forget this array, and
 *  `MissingSimEventKind` stops being `never`, so the alias below fails to
 *  compile naming the kind you forgot.
 */
type MissingSimEventKind = Exclude<SimEvent['kind'], (typeof SIM_EVENT_KINDS)[number]>;
type AssertNoMissingKind<T extends never> = T;
export type SimEventKindsAreExhaustive = AssertNoMissingKind<MissingSimEventKind>;

/** A called-for strike still in the air (`Sim.pendingStrikes`). */
export type PendingStrike = { x: Fx; y: Fx; by: number; readyTick: number; profile: number };

/** Every key of a `PendingStrike`, as a value, for the snapshot decoder. `satisfies` catches a name that is
 *  not a key; the pair of aliases below catches a key missing from the list, so a new field on the strike
 *  fails typecheck here instead of making every in-flight strike refuse at restore. */
export const STRIKE_SNAPSHOT_KEYS = ['x', 'y', 'by', 'readyTick', 'profile'] as const satisfies readonly (keyof PendingStrike)[];
type MissingStrikeKey = Exclude<keyof PendingStrike, (typeof STRIKE_SNAPSHOT_KEYS)[number]>;
type AssertNoMissingStrikeKey<T extends never> = T;
export type StrikeKeysAreExhaustive = AssertNoMissingStrikeKey<MissingStrikeKey>;

/** The flow-field pool's keys (`Sim.fieldPoolKeys`): enough to rebuild every keyed field and to
 *  reproduce `fieldFor`'s later choices, without the field bytes. `slots[i].goal` is -1 for a slot
 *  the pool no longer keys; `order[d]` is domain d's slot list in `fieldByGoal[d]` insertion order. */
export interface FieldPoolKeys {
  watermark: number;
  slots: { goal: number; domain: number; lastIssued: number }[];
  order: number[][];
}

export interface SimConfig {
  seed: number;
  width: number;
  height: number;
  capacity: number;
  /** N2 (L1): which combatant side a person holds, by side index 0 and 1.
   *  From `seatRules(config).humanHeld` (`@lions/net`); the sim never reads a
   *  config. Absent: `[true, false]`, single-player's rule. Side 2 (civilians)
   *  is never human-held. Not hashed (R-2). */
  humanHeld?: readonly [boolean, boolean];
  /** GH-3031: whether this world takes the `breach` mode of `demolish`. Absent: false, and such an order is refused
   *  whole. Fixed for the world's life. Not hashed. */
  breach?: boolean;
}

/** Read-only detection factors for one observer→target pair (debug overlay). */
export interface DetectionDebug {
  visible: boolean;
  p: Fx;
  strength: Fx;
  signature: Fx;
  occlusion: Fx;
  distSq: Fx;
  confidence: Fx;
}

const PROJ_CAP = 1024;
const MAX_STRUCTURES = 256;
/**
 * The tile that holds the mean of `n` raw Q16.16 positions whose sum is `sum` (GH-1807), on a map `extent` tiles across,
 * with a tie rule that survives the half-turn. A versus map is point-symmetric: the world turned through its centre maps
 * a position x to extent - x, and a tile i to extent - 1 - i. The tile holding a mean position m is floor(m), which
 * turns into the tile holding the turned mean EXCEPT when m is exactly a whole number, where the mean sits on the edge
 * between two tiles and floor takes the higher one in both worlds (one tile off in the turned world). Such a mean is
 * common (two units on adjacent tile centres). There the tile nearer the map centre wins, which is the same tile in both
 * worlds' terms; a mean exactly at the map centre has no symmetric answer (a half-turn maps the group onto itself) and
 * takes the higher tile. A position is never negative in play (a unit stands on the map), so `sum % d` is the plain
 * remainder; nothing here clamps, and off the map the tile would round toward zero, as the old divide did. Integer
 * arithmetic only (invariant 2), the idiom of `fixed.ts:119`.
 */
function tileOfMean(sum: number, n: number, extent: number): number {
  const d = n * ONE;
  const rem = sum % d;
  const q = (sum - rem) / d;
  if (rem !== 0) return q;
  return 2 * q > extent ? q - 1 : q;
}

/** Queued path points per unit. Enough for a route around a block; a cap
 *  keeps the storage flat and the hash cheap. */
const MAX_WAYPOINTS = 8;
/** freeSpotNear's fill: the eight neighbours, orthogonals first (a diagonal needs both companions open). */
const FS_DX = [1, -1, 0, 0, 1, 1, -1, -1];
const FS_DY = [0, 0, 1, -1, 1, -1, 1, -1];
/** `stance` values: 0 none, 1 ambush, 2 a `setStance{patrol}` beat (N3 Task 9). */
const STANCE_PATROL = 2;
/**
 * The tiles a structure op flipped, per mask, for `recomputeFields`' incremental repair (GH-913 L2). Module
 * scratch rather than `Sim` properties, like the flow-field queue: an op writes it and `recomputeFields` reads
 * it inside one synchronous call, nothing carries it between ops, and a property would change what a snapshot
 * has to describe. `flipDepth` > 1 means one op began inside another, so neither list can be trusted.
 */
let flipFoot = new Int32Array(0);
let flipFootN = 0;
let flipVeh = new Int32Array(0);
let flipVehN = 0;
/** GH-73 B5: the tiles whose FOOT COST a structure op moved (a costed barrier staked, fallen or removed). Read by foot
 *  fields only; `blocked` did not flip under them. */
let flipCost = new Int32Array(0);
let flipCostN = 0;
/** GH-73 B5: the speed a foot unit keeps on a tile of each foot cost the column can hold, `COST_ORTH / (COST_ORTH + c)` as
 *  Q16.16 (`footSlowFor`), made once at module load from integers. A barrier type's own `footSlow` is the same entry. */
const FOOT_SLOW = new Int32Array(256);
for (let c = 0; c < 256; c++) FOOT_SLOW[c] = footSlowFor(c);
let flipDepth = 0;
let flipClash = false;

/** Flow fields kept alive at once. Slots give every unit in an order its own
 *  goal tile (formation.ts), so a twelve-unit order can want twelve fields
 *  where it used to want one. Beyond this many, `fieldFor` reuses the
 *  least-recently-issued field that no living unit still follows; it only
 *  grows past this when every field is live, which takes more distinct
 *  goals than there are units, or when the only unreferenced fields were
 *  issued this tick. 128 × ~11.5 KB on a 48×48 map is 1.5 MB. */
export const MAX_FLOW_FIELDS = 128;
/** What `restoreFieldPool` will allocate for a pool, in bytes (snapshot codec). The pool's real size is NOT
 *  bounded by `capacity + MAX_FLOW_FIELDS`: every group order issues one field per unit, `evictableField`
 *  never reuses a field issued this tick, and `fields` never shrinks, so several orders to the same units
 *  within ONE tick grow it by about one field per unit per extra order (five orders to 60 units: 293 on a
 *  capacity-128 world). Its growth is bounded by command volume. This bound therefore only has to stop a
 *  hostile watermark from allocating without limit: `watermark * cells * 5` (a u8 dir plus an i32 cost per
 *  cell) must fit, which is 5,825 fields on a 48x48 map. */
export const POOL_RESTORE_BUDGET_BYTES = 64 * 1024 * 1024;
/** Routes per mission. Small on purpose: a mission with more than a handful of
 *  tunnels is a mission whose player cannot reason about any of them. */
const MAX_TUNNELS = 16;

/** How far a blocked tile — rock or building — stands above its own ground,
 *  in elevation levels.
 *
 *  2 is what the renderer already draws: a building at H = 18 px against E1's
 *  ELEV_STEP of 10, and rock scatter that sits proud of its own tile. Sight
 *  and drawing agreeing is the whole point of the elevation milestone.
 *
 *  It also has to be non-zero for a reason found while designing: with rock's
 *  sight height being its bare elevation, two units on a plateau at elevation
 *  3 would see through rock also at elevation 3, because `3 > 3` is false. A
 *  solid, impassable ridge would go transparent. */
export const BLOCK_RISE = 2;

/** How far above its own tile a unit's eyes sit, in elevation levels.
 *
 *  Without this a unit is a point on the dirt, and a one-level rise is an
 *  absolute sight wall even for someone standing at that same height -- the
 *  line descends from 1 to 0 and clips the rise's far shoulder. Measured on a
 *  terraced map, a unit saw nothing off its own terrace until adjacent to the
 *  drop.
 *
 *  MUST STAY STRICTLY BELOW BLOCK_RISE. At 2 a flat-ground building becomes
 *  `(0 + 2) * total > 2 * total` -- false -- and buildings stop blocking sight
 *  on every shipped map at once. The two constants are coupled and the coupling
 *  is invisible here, so elevation.test.ts asserts it. */
export const EYE_HEIGHT = 1;

/** How far a laid smoke screen rises above the ground it sits on, in elevation
 *  levels. A plume is a column `elevation + SMOKE_RISE` tall on each tile it
 *  covers, and a sight line passing above that column is not obscured by it.
 *
 *  MUST STAY STRICTLY ABOVE EYE_HEIGHT, and that is the load-bearing half. On
 *  flat ground the sight line sits at exactly EYE_HEIGHT above every tile it
 *  crosses, so a plume of height EYE_HEIGHT or less never reaches it and smoke
 *  stops working on every shipped map at once -- the mirror of the
 *  EYE_HEIGHT < BLOCK_RISE coupling above, and asserted by the same test file.
 *
 *  2 is BLOCK_RISE, deliberately. A screen laid to mask a street crossing has
 *  to mask what the buildings either side of that street mask, or it is not a
 *  screen; and making it TALLER than a building would make smoke a better wall
 *  than a wall -- a plume dropped in a valley would blind an observer on ground
 *  that already sees over the ridges around it, which is half of the bug this
 *  constant exists to remove, reintroduced one level smaller. So the authoring
 *  rule is the same sentence as the terrain one: smoke obscures what a building
 *  obscures, from the same places. High ground that sees over the rooftops sees
 *  over the smoke too. */
export const SMOKE_RISE = 2;

// ---------------------------------------------------------------------------

/** distance² in Q16.16 tile² without overflow: (d>>8)² == d²>>16 exactly
 *  enough for ranges; safe out to ±176 tiles. */
/** GH-707 Task 5: `deliveryTarget`'s answer; Task 6 added the aid post. */
const DELIVER_NONE = 0;
const DELIVER_CARRIER = 1;
const DELIVER_EVAC = 2;
const DELIVER_AID = 3;

/** Separation bucket cells: 4 tiles a side (shift 2), so a 3 x 3 visit covers every pair inside the
 *  widest broad-phase reach (two hull bounds plus HALF, checked at type registration). A 2-tile cell
 *  with a 5 x 5 visit (SEP_VISIT 2) measured the same stepMovement cost, 0.71 ms, on the 300-unit
 *  scene, so the pair test and not the cell walk is what costs. */
const SEP_CELL_TILES = 4;
const SEP_CELL_SHIFT_TILES = 2;
const SEP_VISIT = 1;
/** The shortest hull segment (halfLen - halfWid) that is not a point: 1/64 tile. */
const SEP_MIN_SEGMENT = 1024;
const SEP_CELL_SHIFT_RAW = 16 + SEP_CELL_SHIFT_TILES;
/** GH-1360 §4, the foot grid: participants whose body is a circle (half length not above half width) are bucketed
 *  apart, in 2-tile cells, so a crowd of teams at one a tile does not put 16 candidates in every cell of the hull
 *  grid. A circle mover visits it 3 x 3 (reach 2 tiles, which covers two circles' bounds plus HALF, checked at
 *  registration); a hull mover visits it 5 x 5 (reach 4, which covers a hull's bound plus a circle's plus HALF). Both
 *  visit the hull grid 3 x 3 as before. With no circle participant the foot grid is empty and never walked. */
const SEP_FOOT_CELL_TILES = 2;
const SEP_FOOT_CELL_SHIFT_TILES = 1;
const SEP_FOOT_VISIT_CIRCLE = 1;
const SEP_FOOT_VISIT_HULL = 2;
const SEP_FOOT_CELL_SHIFT_RAW = 16 + SEP_FOOT_CELL_SHIFT_TILES;

/** GH-73 (B1): a run's shape is legal: dir 0..3, len 1..MAX_RUN_TILES, both whole. */
function validRun(dir: number, len: number): boolean {
  return Number.isInteger(dir) && dir >= 0 && dir <= 3 && Number.isInteger(len) && len >= 1 && len <= MAX_RUN_TILES;
}

/** GH-73 (B1): a run's step along x for its direction (0 east, 1 south, 2 west, 3 north). */
export function runDx(dir: number): number {
  return dir === 0 ? 1 : dir === 2 ? -1 : 0;
}

/** GH-73 (B1): a run's step along y for its direction. */
export function runDy(dir: number): number {
  return dir === 1 ? 1 : dir === 3 ? -1 : 0;
}

/** Why a run ended (`runEnded`), GH-73 B1: laid to its last tile, taken down by `cancelConstruct`, its tile under work
 *  destroyed, or a stake refused by the anchor seal (design §2.2, §2.3). */
export type RunEndReason = 'complete' | 'cancelled' | 'wrecked' | 'sealed';

function distSqFx(dx: Fx, dy: Fx): Fx {
  const x = dx >> 8;
  const y = dy >> 8;
  return (x * x + y * y) | 0;
}

/** Vehicle-separation diagnostics for tools (GH-421): see `Sim.sepDiag`. */
export interface SepDiag {
  on: boolean;
  count: number;
  valve: number;
  arrive: number;
  log: Int32Array;
}
const SEP_DIAG = new WeakMap<object, SepDiag>();
/** GH-24: each Sim's detection bucket grid and its tests-only full-scan switch. Kept OFF the instance, as `SEP_DIAG`
 *  is, so the snapshot census never sees it and the snapshot schema digest (which every save carries) does not move:
 *  the grid's contents are rebuilt at the top of every stepDetection and the switch changes no outcome, so neither is
 *  match state. A restored Sim gets a fresh grid on its first tick. */
interface DetectionScan {
  grid: DetectionGrid;
  all: boolean;
}
const DET_SCAN = new WeakMap<object, DetectionScan>();

/** GH-3031: `demoMode`, one byte a unit. Written on every accepted `demolish`, so an old mode never sticks. */
const DEMO_MODE_NONE = 0;
/** On a breach order (the `breach` mode of `demolish`). */
const DEMO_MODE_BREACH = 1;
/** A demolisher that has breached, or whose breach ended: no automatic demolition until an order sends it somewhere. `halt`, a
 *  held stance and a fire order keep the hold (design section 8, trap 2; `breachOrderEnds` and `breachStops`). */
const DEMO_MODE_BREACHED = 2;

export class Sim {
  readonly width: number;
  readonly height: number;
  readonly capacity: number;
  tickCount = 0;

  readonly unitTypes: UnitType[] = [];
  readonly rng: Rng;

  readonly blocked: Uint8Array;
  /** Boulder tiles: passable on foot, closed to wheels and tracks. Authored
   *  as `b` and set once at map load; the sim never changes it. Public like
   *  `blocked`/`cover` (not merely via `blockedVehicle`'s derived mask) so a
   *  renderer's decor layer can draw the field itself -- open ground on foot
   *  is exactly what read as a bare, walkable tile before T1-C drew one. */
  readonly boulder: Uint8Array;
  /** `blocked | boulder | barrierWheel`. While a map has no boulders and no wheeled barrier this is the SAME
   *  ARRAY as `blocked`, not a copy — which is what makes a boulder-free map cost
   *  nothing at all, in memory or in fields. It stops being an alias the
   *  first time `setBoulder` is called, or a wheeled barrier is raised (`splitVehicleMask`). */
  private blockedVehicleMask: Uint8Array;
  /** False until a boulder or a wheeled barrier actually arrives, and then true for good: "the vehicle mask is its own
   *  array". Decided at map load, except for a wheeled barrier staked mid-mission (GH-66, S3), which flips it once. The
   *  snapshot header carries it, and a target that was not set up to the same answer refuses the snapshot. */
  private hasBoulders = false;
  /** GH-66 (S1): 1 on a tile where a live `barrier.blocks: "wheeled"` structure stands: passable on foot, a wall to wheels
   *  and tracks. Set by `addStructure`, cleared when that structure collapses or is removed, and NEVER written into
   *  `blocked`, so the foot mask and every foot field are untouched. It is state (a collapse flips it), unlike `boulder`,
   *  which is authored and left out of the hash. Hashed behind `barrierLive`. */
  private readonly barrierWheel: Uint8Array;
  /** GH-66 (S1): true once a structure of a wheeled barrier type is raised (not when the type is registered: every world
   *  registers the whole catalogue). hash() folds `barrierWheel` only while set (the deferred fold, field works' D1 shape),
   *  so a world with no wheeled barrier hashes exactly as it did. Never cleared. */
  private barrierLive = false;
  /** GH-73 B5 (GH-66 S4): the per-tile foot cost, `barrier.foot_cost` of the live costed barrier standing on the tile, else 0.
   *  Foot fields add it to the step INTO the tile; vehicle and air fields never read it; a foot unit standing on the tile
   *  walks at `FOOT_SLOW[cost]` of its speed (`stepMovement`). State (a stake and a collapse flip it), hashed behind
   *  `footCostLive`. Only a wheeled barrier carries a cost (`structures.ts`), so a costed tile is never in `blocked`. */
  private readonly footCost: Uint8Array;
  /** GH-73 B5: true once a structure whose type has a foot cost is raised. hash() folds `footCost` only while set, and the
   *  fields and `stepMovement` read the column only while set, so a world with no costed barrier hashes, paths and walks
   *  exactly as it did. Its own flag, not `barrierLive`: a world of Jersey barriers (wheeled, no cost) folds no new word.
   *  Never cleared. */
  private footCostLive = false;
  readonly cover: Uint8Array;
  /** Elevation level 0-9 per tile, row-major. Stored and hashed; line of sight
   *  reads it (E2) and, since T1-A, so does the flow field -- a climb costs
   *  UPHILL_PER_LEVEL a level and a descent is free. Sight RANGE still does not
   *  and deliberately never will: elevation changes what you can see over,
   *  never how far. */
  readonly elevation: Uint8Array;
  /** Smoke density per tile, 0-255. Presentation reads it; LOS respects it. */
  readonly smoke: Uint8Array;

  // --- entity SoA ---
  private count = 0;
  private readonly alive: Uint8Array;
  /**
   * A mission trigger's `remove` took this body off the board — an
   * abduction, not a kill. `alive` still flips to 0 (see `removeFromPlay`),
   * so every existing alive-gated loop already treats it as gone; this flag
   * exists only for the two callers that must tell the difference:
   * `casualties_pct` (a removed enemy is not a casualty) and the renderer
   * (no death clip, no wreck). Deliberately absent from `hash()` — four
   * shipped missions author a `remove` trigger (qarn_hadid_1_recon,
   * umm_zeitoun_1_recon, beit_sahwan_breach, khan_rafid_1_recon), but nothing
   * in the golden replay or the pinned replays ever calls `removeFromPlay`;
   * `alive` is hashed and already carries the effect, and appending even an
   * all-zero array to a multiplicative hash still moves the final value, so
   * hashing it would move the pinned number for no behavioural reason.
   */
  private readonly removed: Uint8Array;
  private readonly side: Uint8Array;
  private readonly typeIdx: Uint16Array;
  private readonly posX: Int32Array;
  private readonly posY: Int32Array;
  private readonly facing: Int32Array;
  private readonly hp: Int32Array;
  private readonly suppression: Int32Array;
  /** Where the last HOSTILE suppression on this unit came from (Q16.16), and
   *  1 in `suppFromSet` once any has landed. Same-side and sourceless shocks
   *  (a crew shaken, a bail-out) leave it alone. `startRout` reads it to run
   *  away from fire the unit's side cannot see (GH-291). Never cleared but
   *  by spawn: a stale source still points away from the last fire there was. */
  private readonly suppFromX: Int32Array;
  private readonly suppFromY: Int32Array;
  private readonly suppFromSet: Uint8Array;
  private readonly moving: Uint8Array;
  private readonly attackMove: Uint8Array;
  /** 1 while the current attack-move leg was ordered with `sweep` — the
   *  only kind `stepSweep` will walk on from its goal. Meaningless unless
   *  `attackMove` is 1. */
  private readonly sweepOrder: Uint8Array;
  private readonly goalX: Int32Array;
  private readonly goalY: Int32Array;
  private readonly fieldRef: Int32Array;
  // combat state
  private readonly cooldown: Int32Array; // 2 slots per entity
  // E6 (GH-274 item 3): beam state, 2 slots per entity like `cooldown`. Hashed only once
  // `beamLive` is set (the deferred fold), so a world with no beam moves no pin.
  /** The target the beam is dwelling on, or -1. */
  private readonly beamTgt: Int32Array;
  /** Ticks of uninterrupted dwell so far. */
  private readonly beamDwell: Int32Array;
  /** Heat in ticks of time on target, as of `beamAt`; drains one per idle tick (lazily). */
  private readonly beamHeat: Int32Array;
  /** The last tick the beam was on a target, or -1. A dwell continues only from the tick before. */
  private readonly beamAt: Int32Array;
  /** The tick the lockout ends (exclusive), 0 when none has run. */
  private readonly beamLock: Int32Array;
  /** True once any beam weapon has been on a target; hash() folds the beam block only while set. */
  private beamLive = false;
  private readonly lastFired: Int32Array;
  private readonly engaging: Uint8Array;
  private readonly curTarget: Int32Array;
  /** The entity this unit was ORDERED to fire on (`attack`), -1 when none.
   *  Hashed: it will decide whom the unit shoots and where it walks. Set by
   *  the `attack` command, cleared by any other order that names the unit and
   *  by a rout; ids are never recycled, so a stale value cannot alias a new
   *  unit. */
  private readonly focusTarget: Int32Array;
  /** Ticks the issuer's side has gone without a firing solution on
   *  `focusTarget` (the T-D3 lost counter). Zero whenever there is no focus or
   *  the focus is held. Hashed, and added with the column above so the focus
   *  behaviour that follows is hash-neutral. */
  private readonly focusLost: Uint16Array;
  /** GH-2978: connected ground, one label per tile (0 = blocked), for the foot mask and for the vehicle mask.
   *  Two tiles share a label exactly when a flow field leads from one to the other. A pure function of the mask,
   *  rebuilt lazily (`reachLabelsFor`) after any change to it. Scratch: never hashed, never in a snapshot. */
  private readonly reachFoot: Int32Array;
  private readonly reachVehicle: Int32Array;
  // Each flag says its label set is fresh, and is fresh at ONE number only (`REACH_FRESH`), not as a boolean: both
  // are read before they are written, so any other value, the fresh world's 0 or the rubbish a poisoned fork
  // witness leaves in a scratch row, has to read as stale and cost a rebuild, never pass rubbish labels as good.
  private reachFootOk = 0;
  private reachVehicleOk = 0;
  /** GH-698: air flight state, AIR_AIRBORNE..AIR_LIFTING (tuning.ts). 0 (AIRBORNE)
   *  for every ground unit, and for every non-carrier aircraft until a mobility kill
   *  brings it down (#706 §3.5, the forced landing). Folded into hash() only once
   *  `airLive` is set. */
  private readonly airState: Uint8Array;
  /** GH-698: ticks left in AIR_LANDING / AIR_LIFTING. Hashed with `airState`. */
  private readonly airTimer: Uint16Array;
  /** GH-698: what an air carrier lands for, AIR_WANT_* (tuning.ts). Hashed with `airState`. */
  private readonly airWant: Uint8Array;
  /** GH-698, Q-A (deferred fold, lead 21 Oct): true once `addUnitType` registers an air
   *  carrier type, or (#706 §3.5) once any aircraft is mobility-killed -- the one way a
   *  non-carrier aircraft leaves AIRBORNE. hash() folds the air block only while set,
   *  so no world without either moves any pin. Same shape as field works' `fwLive` (D1). */
  private airLive = false;
  // GH-707 (wounded and rescue, P1 engine). Every column below is folded into hash() only
  // once `woundLive` is set -- the `airLive`/`fwLive` deferred fold -- so a world with no
  // wound-related type moves no pin. Defaults are written in `spawn`.
  /** Men still standing in the team, `type.figures` at spawn. */
  private readonly figuresUp: Uint8Array;
  /** Times this team has taken a man back from an aid post (`scarredShare`). */
  private readonly scars: Uint8Array;
  /** The squad a wounded man fell from, -1 when none (in place, or the last man). */
  private readonly woundParent: Int32Array;
  /** Who downed him, -1 for nobody: the `by` of his bleed-out `destroyed`. */
  private readonly woundBy: Int32Array;
  /** WOUND_NONE..WOUND_GONE (tuning.ts). */
  private readonly woundState: Uint8Array;
  /** Ticks a DOWN man has left before he bleeds out. */
  private readonly bleedTicks: Int32Array;
  /** Ticks of treatment left at an aid post (ADMITTED). */
  private readonly woundTimer: Int32Array;
  /** MED_IDLE..MED_TO_WOUNDED_ORDERED (tuning.ts), a medic's behaviour. */
  private readonly medState: Uint8Array;
  /** The wounded a medic is working on, -1 when none. */
  private readonly medTarget: Int32Array;
  /** Ticks of treatment a medic has left on `medTarget`. */
  private readonly medTimer: Int32Array;
  /** Movement multiplier, Q16.16, ONE unless the unit drags or carries a wounded. */
  private readonly speedMul: Int32Array;
  /** The aid structure treating an ADMITTED man, -1 otherwise. */
  private readonly admittedAt: Int32Array;
  /** Wounded alive per side (0, 1, 2): the MAX_WOUNDED_PER_SIDE count. */
  private readonly woundedAlive = new Int32Array(3);
  /** Evacuation points (D4), MAX_EVAC_POINTS rows; `evacCount` are in use. */
  private readonly evacX = new Int32Array(MAX_EVAC_POINTS);
  private readonly evacY = new Int32Array(MAX_EVAC_POINTS);
  private readonly evacSide = new Int32Array(MAX_EVAC_POINTS);
  private evacCount = 0;
  /** GH-707 Task 6: structures with an `aid` block ever added (never decremented): the
   *  aid-post steps' early-out. Derived from the structure table, so not hashed. */
  private aidPosts = 0;
  /** GH-707 Task 5: `deliveryTarget`'s answer -- a carrier id or an evac point index, and the
   *  point to walk to. Scratch, read straight after the call that wrote it; never hashed. */
  private deliverId = -1;
  private deliverX: Fx = 0;
  private deliverY: Fx = 0;
  /** GH-707: true once `addUnitType` registers a type with `wounds`, `rescue`, `can_carry` or
   *  role `wounded`, or `addStructure` places (or stakes) a structure with `aid`. hash() folds the wound block only
   *  while set, so no world without wound content moves any pin. */
  private woundLive = false;
  // GH-18 (surrender and prisoners, design GH-2794 §3.1). Every column below is folded into hash() only once
  // `surrenderLive` is set, the `woundLive`/`fmLive` deferred fold, and only `enableSurrender()` sets it, so a world
  // that never calls it moves no pin. Each column leaves its default only while the flag is set.
  /** 1 for a prisoner on the board: out of the fight, never fires, never picked by a scan. It stays 1 if he is then
   *  killed (`alive` 0), so a reader of his `destroyed` event can tell a prisoner died; `sendToRear` clears it. */
  private readonly prisoner: Uint8Array;
  /** 1 once a prisoner has been sent to the rear: `alive` 0, distinct from `removed` and from a death. */
  private readonly rearSent: Uint8Array;
  /** The side-0 unit he surrendered to, -1 none: the `surrendered` event's `by`. */
  private readonly prisonerBy: Int32Array;
  /** Ticks a guard has stood within PRISONER_GUARD_REACH of this prisoner, cumulative. */
  private readonly prisonerGuard: Int32Array;
  /** The tick hostile fire last LANDED on this unit (suppression or damage from the other side): the quiet clock.
   *  Written only while `surrenderLive`; `enableSurrender()` fills every slot with -SURRENDER_QUIET_TICKS. */
  private readonly lastHostileTick: Int32Array;
  /** 1 for a unit that never surrenders (`exemptFromSurrender`). */
  private readonly surrenderExempt: Uint8Array;
  /** GH-18: true once `enableSurrender()` has run. Never set by a plain `Sim`. */
  private surrenderLive = false;
  /** Structure this unit is currently engaging, -1 when none. */
  private readonly curStructure: Int32Array;
  private readonly mobilityKilled: Uint8Array;
  /** #706: SLOWED -- moves at MOB_DAMAGED_PCT of its step. Set by a first
   *  mobility hit on a `gear: wheels` hull, or by a crew field fix; cleared by
   *  the workshop aura. Hashed behind `mobLive`. */
  private readonly mobilityDamaged: Uint8Array;
  /** #706: a stuck ground hull's crew repair clock, ticks of quiet so far (2 a
   *  tick with a `repair` unit by). Hashed behind `mobLive`. */
  private readonly fieldFixTicks: Int32Array;
  /** #706: true once any mobility result (stuck or slowed) has been applied.
   *  hash() folds `mobilityDamaged` and `fieldFixTicks` only while it is set,
   *  so a world that never sees one keeps its digest. Never cleared. Same shape
   *  as `fwLive` (D1). */
  private mobLive = false;
  private readonly firepowerKilled: Uint8Array;
  private readonly pinned: Uint8Array;
  /** 0 = normal, 1 = ambush (hold fire + minimum signature until sprung). */
  private readonly stance: Uint8Array;
  private readonly ambushRadiusSq: Int32Array;
  /** Structure this unit is fighting from, -1 when in the open. */
  private readonly garrisonedIn: Int32Array;
  /** Structure this unit has been ordered into but has not reached yet. */
  private readonly garrisonGoal: Int32Array;
  /** GH-972: 1 while this unit's `garrisonGoal` came from a `spread` order, which lets `stepGarrison` send
   *  it on to the nearest building with room when its own is full. Written by both garrison branches of
   *  `applyCommands` (so a stale 1 can never leak onto a scripted order) and read only with a goal set.
   *  Hashed behind `spreadLive`, the `airLive` shape: no world without a spread order moves a pin. */
  private readonly spreadGoal: Uint8Array;
  private spreadLive = false;
  /** GH-972 scratch: what the buildings owe, rebuilt by `garrisonLedger` before every read (never carried
   *  between calls), grown only when the structure count outgrows them. Units walking to each building, and
   *  which side holds it (-1 empty, a side, or 3 when mixed). */
  private ledReserved = new Int32Array(0);
  private ledHeld = new Int8Array(0);
  /** 1 when the unit actually changed position this tick. */
  private readonly displaced: Uint8Array;
  /** GH-421: the valve count of a separating hull -- +2 a tick standing blocked, +1 a tick steering
   *  round, -1 a free tick after a free tick (saturates at 255). At SEP_VALVE_TICKS it ghosts through
   *  until the count falls below it again. Hashed, after the columns it was added to. */
  private readonly sepWait: Uint8Array;
  /** 1 when the hull's last separation test was blocked (a ghosted step included): the valve count
   *  falls only on a free tick that follows a free tick. 2 or more (`sepPassMark`, from the goal's tile) while the
   *  hull is going round a parked one (GH-2962): the count is then never paid off. Hashed, after `sepWait`. */
  private readonly sepLast: Uint8Array;
  /** GH-2990, the pass-through rule: what a hull owes before it may stop (`SEP_THRU_*` in tuning.ts). A stop of the
   *  sim's own making is refused while the hull is inside a standing hull, and is never revoked once accepted.
   *  Hashed, after `sepLast`, once `sepThruLive`. */
  private readonly sepThru: Uint8Array;
  /** GH-2990: the hash latch for `sepThru`, set by the first stop the rule refuses and never cleared. A world in
   *  which no stop was ever refused hashes as it did before the rule (accepted stops, 255, are written there too,
   *  and join the hash with the first refusal). */
  private sepThruLive = false;
  /** GH-2990: where a stop of this hull was last refused (0, 0 is "nowhere"; no order writes it). A stop is
   *  refused once in a place: not again until the hull is SEP_THRU_TILES from here (`sepMayRefuse`). While `sepThru`
   *  is 1..SEP_THRU_TICKS it is also the origin of that halt's own, shorter distance limit (`sepHaltFar`). Hashed
   *  with `sepThru`. */
  private readonly sepThruX: Int32Array;
  private readonly sepThruY: Int32Array;
  /** Bucket grid of this tick's separation participants (4-tile cells; `sepHead` per cell, `sepNext`
   *  per unit, -1 ends a chain). Rebuilt at the top of stepMovement; scratch, never hashed. */
  private readonly sepHead: Int32Array;
  private readonly sepNext: Int32Array;
  private readonly sepCols: number;
  /** GH-1360 §4: the foot grid, the same chain (`sepNext`) over this tick's CIRCLE participants, in 2-tile cells
   *  (`sepFootCols` across). Rebuilt with `sepHead`; scratch, never hashed. */
  private readonly sepFootHead: Int32Array;
  private readonly sepFootCols: number;
  /** Circle participants in the foot grid this tick (0: no visit walks it). Scratch, written by `buildSepGrid`
   *  before any read. */
  private sepFootN = 0;
  /** GH-1360 §3.3 item 3: 1 for a rider that came out of a carrier THIS tick, exempt from separation against every
   *  body for that tick (it is put down beside, or on, the hull). Zeroed at the top of every tick, set by
   *  `disembark`, read by `stepMovement`: scratch, never hashed, never encoded. */
  private readonly sepOff: Uint8Array;
  private readonly sepCap = new Int32Array(15);
  /** GH-2962: the goal point and a parked hull, apart from `sepCap`, whose 0 and 5 hold the mover's own step. */
  private readonly sepGoalCap = new Int32Array(10);
  private readonly sepOut = new Int32Array(4);
  /** True once any separating type is registered; with none, stepMovement pays nothing. */
  private sepLive = false;
  /** Set by sepBlockedBy: whether the blocker it returned was a stationary hull. */
  private sepHitStationary = false;
  // GH-859 P1a (combat formations, state only until the order lands). Every column below folds
  // into hash() only once `fmLive` is set -- the `airLive`/`woundLive` deferred fold -- so a world
  // that never orders a formation keeps every pin. Per-unit columns are indexed by entity id.
  /** Formation group row this unit belongs to, -1 when none. */
  private readonly fmGroup: Int16Array;
  /** The facing a unit settles to once stopped (a u16 angle), FM_FACING_NONE when none. */
  private readonly restFacing: Uint16Array;
  /** Arrival stance code: 0 none, FM_ARRIVE_HOLD, or FM_ARRIVE_AMBUSH + radius. */
  private readonly fmArrive: Uint8Array;
  // Per-row columns (FORMATION_ROWS rows; side s owns the rows from s * MAX_FORMATION_GROUPS_PER_SIDE).
  /** 1 while the row holds a group. */
  private readonly fgLive: Uint8Array;
  private readonly fgSide: Uint8Array;
  /** Index into `formationTypes`. */
  private readonly fgType: Uint8Array;
  /** FM_MARCH 1, FM_CONTACT 3 or FM_SPRUNG 4; 2 (ARRIVED) stays reserved and unused ("arrived" is read per member). */
  private readonly fgState: Uint8Array;
  /** A member was fired on or sprang: the group acts at the next stepFormations. */
  private readonly fgPending: Uint8Array;
  /** Members still in the group. */
  private readonly fgMembers: Uint16Array;
  // GH-859 P1b (the march, the drills and the calls): fourteen more columns, in this order, folded under
  // the same `fmLive` latch after a second marker word. State only until Tasks 3-5 write them.
  /** Checkpoints in the group's route (the last is the click). */
  private readonly fgLegs: Uint8Array;
  /** The highest checkpoint released to march on. */
  private readonly fgRelease: Uint8Array;
  /** Ticks since the first member arrived at the checkpoint being dressed (counts while fgAtCp > 0). */
  private readonly fgDress: Uint16Array;
  /** Ticks since the group last made contact; counts only while sorties are out. */
  private readonly fgQuiet: Uint16Array;
  /** Members waiting at the checkpoint (FM_DUTY_WAIT). */
  private readonly fgAtCp: Uint16Array;
  /** Members away on a call (FM_DUTY_OUT or FM_DUTY_RETURN). */
  private readonly fgAway: Uint16Array;
  /** 1 while the group's sorties are out. */
  private readonly fgCalled: Uint8Array;
  /** The group's pace cap, Fx per tick; 0 means no cap. */
  private readonly fgPace: Int32Array;
  /** The contact point the group's call names, Fx tiles. */
  private readonly fgCallX: Int32Array;
  private readonly fgCallY: Int32Array;
  /** Per unit: the checkpoint it is heading to. */
  private readonly fmLeg: Uint8Array;
  /** Per unit: FM_DUTY_*. */
  private readonly fmDuty: Uint8Array;
  /** Per unit: where it goes home to after a call, Fx tiles. */
  private readonly fmHomeX: Int32Array;
  private readonly fmHomeY: Int32Array;
  /** True once a formation has been ordered (never by registering one). hash() folds the block
   *  above only while set. */
  private fmLive = false;
  // GH-976 capture-the-flag v2 set-up. `setupLive` is latched by `beginSetup` and gates the hash block, so a world
  // that never begins one keeps every pin. `setupUntil` is the bell tick (lowered by both sides' Ready), `readyMask` bit s
  // is side s's Ready. All three are state; the region is config (a room rebuilds it) and is folded into the hash anyway
  // (R0.21), so a mask skew between two clients desyncs on the first hash tick.
  private setupLive = false;
  private setupUntil = 0;
  private readyMask = 0;
  /** Per tile: 0 / 1 the side that may stand there before the bell, -1 the band. Zeros until `beginSetup`. */
  private readonly setupRegion: Int8Array;
  /** GH-976 WP3, the set-up kit. `kitLeft[side * 3 + slot]` is the allowance still to place (state; `unfortify` refunds it),
   *  `kitPlaced[side]` the lifetime accepted `fortify` count (state; capped by `SETUP_PLACEMENTS_PER_SIDE`, never refunded),
   *  `stKit[s]` the kit slot structure `s` was placed from, -1 for any other structure (state). The slot's structure type
   *  (-1 until `setSetupKit`) and the ban rects (flat x, y, w, h) are config, built by `setSetupKit`; all of it is folded
   *  into the hash behind `setupLive`. */
  private readonly kitLeft: Int16Array;
  private readonly kitPlaced: Int16Array;
  private readonly stKit: Int8Array;
  private readonly kitStructType: Int16Array;
  private kitBans: number[] = [];
  /** Registered formations, compiled (`addFormationType`). Config: rebuilt with the match. */
  private readonly formationTypes: CompiledFormation[] = [];
  /** Diagnostics for tools (never hashed, off unless a tool turns it on): a ring of
   *  (tick, unit, kind, blocker) quads, kind 1 = the valve opened, 2 = a leg ended at contact. */
  get sepDiag(): SepDiag {
    // Kept OFF the instance (a module WeakMap behind a prototype getter), so the snapshot
    // census never sees it: the sim never reads it, so it is not match state.
    let d = SEP_DIAG.get(this);
    if (d === undefined) {
      d = { on: false, count: 0, valve: 0, arrive: 0, log: new Int32Array(0) };
      SEP_DIAG.set(this, d);
    }
    return d;
  }
  /** Set for the tick when stepCombat turned a body-aimed hull onto what it is
   *  shooting at, so stepMovement does not simply steer it back. Scratch,
   *  cleared at the top of every stepCombat.
   *
   *  This flag is the whole reason aiming on the move works at all.
   *  stepMovement runs AFTER stepCombat and turns every mover toward its
   *  heading at the same capped rate — so without it, the combat turn is
   *  undone within the same tick and a moving unit's facing never leaves the
   *  line of march no matter what stepCombat asks for. Not hashed: it carries
   *  nothing that `facing` (which is hashed) does not already show, and
   *  hashing it would give the golden hash a second reason to move. */
  private readonly aimTurned: Uint8Array;
  /** The heading stepCombat asked for, and the facing it started from, for a
   *  hull that aimed on the move this tick. Scratch, meaningful only while
   *  `aimTurned` is 1, and unhashed for the same reason it is.
   *
   *  stepCombat turns the hull immediately, because that is correct for every
   *  unit that is flagged `moving` but does not actually travel this tick — an
   *  attack-mover halted on a contact, a hull pressed into a wall. Only
   *  stepMovement knows both of those things: whether the unit really walked,
   *  and the heading it walked along. So the combat turn is PROVISIONAL, and
   *  stepMovement rewinds and redoes it against `AIM_OFF_HEADING_MAX` for the
   *  units that moved. Rewinding rather than turning a second time keeps the
   *  hull's turn rate honest — two capped turns in one tick would spin an
   *  aiming unit at double `turnPerTick`. */
  private readonly aimDesired: Int32Array;
  private readonly aimFrom: Int32Array;
  /** BRACE_* per entity: whether a unit that halts to fire is standing,
   *  getting down, down, or getting up. Hashed -- it gates both firing and
   *  movement. See the BRACE_ constants and `stepBrace`. */
  private readonly brace: Uint8Array;
  /** Ticks left in a DROPPING or RISING transition; 0 otherwise. Hashed. An
   *  interrupted transition starts shorter than the full constant (stepBrace),
   *  so this, not "ticks since the state changed", is what a clip follows. */
  private readonly braceTicks: Int32Array;
  /** Scratch, written by stepCombat and read by stepBrace in the same tick:
   *  1 when this unit wants to be down this tick. Cleared at the top of every
   *  stepCombat and never hashed -- it is derived from target selection, which
   *  the hash already covers through curTarget/engaging and the outcome
   *  through `brace`. */
  private readonly braceWant: Uint8Array;
  /** Ticks spent in the current brace state, reset on every transition.
   *  Read for the attack-move bound (stepBrace): how long a man has been up
   *  and moving, or down and firing, in the band between effective and
   *  maximum range. Hashed: it decides when he next halts. */
  private readonly braceClock: Int32Array;
  private readonly demoTicks: Int32Array;
  private readonly demoTarget: Int32Array;
  /** GH-3031: 0 = no breach, 1 = this unit's `demolishOrder` is a breach, 2 = a demolisher held off the automatic
   *  demolition since a breach of its ended (`endBreachHeld`). Written on every accepted `demolish`. */
  private readonly demoMode: Uint8Array;
  /**
   * Structure the player explicitly designated for demolition, -1 when none.
   *
   * Distinct from `demoTarget`, which is whatever the sapper drifted next to.
   * The difference is the whole point: charges go in automatically, so a
   * protected site can only be levelled on an order somebody actually gave.
   */
  private readonly demolishOrder: Int32Array;
  /** Route the player designated for a collapse charge, -1 when none. Same
   *  contract as demolishOrder: an explicit order, never a team's initiative
   *  — there is no automatic-search arm, because a collapse only happens on
   *  a designation somebody gave. */
  private readonly chargeOrder: Int32Array;
  /** Ticks of held station beside revealed spoil. Public like tnProgress:
   *  the HUD's charge bar reads it. */
  readonly chargeTicks: Int32Array;
  /** GH-7 S3: the device a `defuse` order names, -1 when none. Like chargeOrder, an explicit order, never a team's initiative. */
  private readonly defuseOrder: Int32Array;
  /** GH-7 S3: ticks of held work beside the device (stepDefuse). Public like chargeTicks, for the HUD's bar (slice S5). */
  readonly defuseTicks: Int32Array;
  private readonly smokeCooldown: Int32Array;
  /** Queued path: points a unit walks after its current goal. */
  private readonly wpX: Int32Array;
  private readonly wpY: Int32Array;
  private readonly wpAttack: Uint8Array;
  /** Per queued leg, `sweepOrder`'s value once that leg becomes current. */
  private readonly wpSweep: Uint8Array;
  private readonly wpCount: Uint8Array;
  /** Vehicle this unit is riding in, -1 when on its own feet. */
  private readonly carriedBy: Int32Array;
  /** Vehicle this unit has been ordered to board but has not reached. */
  private readonly boardGoal: Int32Array;
  private readonly passengers: Uint8Array;
  /** Route this unit is inside, or -1 on the surface. The third containment
   *  index, after garrisonedIn and carriedBy. */
  private readonly tunnelIn: Int32Array;
  /** Ticks of guaranteed exposure left after surfacing; 0 when not up. */
  private readonly surfaceTicks: Int32Array;
  /** Shots left in the burst a surfacing committed to; meaningful while
   *  `homeTunnel` is set. */
  private readonly volleyLeft: Int32Array;
  /** Route a surfaced unit goes back down into, -1 when it has none. Kept
   *  distinct from `tunnelIn` on purpose: `tunnelIn` is where I am,
   *  `homeTunnel` is where I go back to — a unit that is up has `tunnelIn`
   *  -1 and `homeTunnel` set, and is hit by the ordinary surface rules. */
  private readonly homeTunnel: Int32Array;
  /** GH-681: the route end an `enterTunnel` order is walking this unit to, -1
   *  for none: `r` for route r's mouth, `-(r + 2)` for its vent. Hashed only
   *  behind `tnOrderLive`. */
  private readonly tunnelGoal: Int32Array;
  /** GH-681: ticks until a unit that went below at a mouth reaches the vent;
   *  0 at the vent (or never ordered). Hashed only behind `tnOrderLive`. */
  private readonly tunnelEta: Int32Array;
  /** GH-681: true once any `enterTunnel` or `vent` order has been accepted.
   *  hash() folds `tunnelGoal` and `tunnelEta` only while it is set, so a world
   *  that never sees one keeps its digest (the `mobLive` / `fwLive` shape).
   *  Never cleared. */
  private tnOrderLive = false;
  /** N3 Task 9 (Q6): a `setStance{patrol}` unit's beat, `MAX_PATROL_WAYPOINTS` slots
   *  per unit (Q16.16), read only while `stance` is 2. Hashed only behind `patrolLive`. */
  private readonly patrolX: Int32Array;
  private readonly patrolY: Int32Array;
  /** How many of the unit's slots its beat uses (2..MAX_PATROL_WAYPOINTS). */
  private readonly patrolCount: Uint8Array;
  /** The waypoint the unit's next leg goes to: the runtime `stepPatrols`' `idx`. */
  private readonly patrolIdx: Uint8Array;
  /** True once any `setStance{patrol}` has been accepted for a unit. hash() folds
   *  the four patrol columns only while it is set, so a world that never patrols
   *  keeps its digest (the `mobLive` / `tnOrderLive` shape); it also gates
   *  `stepPatrolStance` and `dropPatrol`. Never cleared. */
  private patrolLive = false;
  /** One-element scratch `ids` for a patrol leg, reused rather than allocated per leg. */
  private readonly patrolLegIds: number[] = [0];
  /** Called-for strikes still in the air. */
  private pendingStrikes: PendingStrike[] = [];

  // --- structure SoA ---
  private structureCount_ = 0;
  readonly structureTypes: StructureType[] = [];
  private readonly stAlive: Uint8Array;
  private readonly stHp: Int32Array;
  private readonly stMaxHp: Int32Array;
  private readonly stTypeIdx: Uint16Array;
  /** Per-placement `produces_for` (F4 Task 7). Setup-only; NOT in hash(), but
   *  snapshot STATE all the same (snapshot-schema.ts): the runtime's income-zone
   *  route and rear caches read it, and poisoning it kept every hash equal for
   *  1,200 ticks while those caches diverged. */
  private readonly stProducesFor: Int8Array;
  /** Authored exit tile override per structure (x, y), -1 = none. Static setup data like stProducesFor: NOT in hash(). */
  private readonly stExitX: Int16Array;
  private readonly stExitY: Int16Array;
  private readonly stOccupants: Uint8Array;
  /** E6 (GH-274, G1): ticks left on a placed charge against this structure, 0 when none.
   *  Hashed behind `placedLive`. */
  private readonly stChargeTicks: Int32Array;
  /** E6 G1: the carrier that set the charge, -1 when none. Kept as an id because ids are never
   *  reused: the attribution (blast source, ROE side) outlives the carrier. Hashed behind
   *  `placedLive`. */
  private readonly stChargeBy: Int32Array;
  /** E6 G1: true once the first placed charge is SET (not when a type is registered, so a world
   *  that registers the whole roster but never fires one moves no pin). hash() folds the charge
   *  columns only while set (the deferred fold, field works' D1 shape), so no world without a
   *  placed-charge type moves any pin. */
  private placedLive = false;
  /** GH-1438 E1: the gate's state, one of GATE_CLOSED, GATE_OPENING, GATE_OPEN, GATE_CLOSING (0 for every
   *  structure that is not a gate, which is CLOSED and never read). Hashed behind `gateLive`. */
  private readonly stGateState: Uint8Array;
  /** GH-1438 E1: ticks left on the swing under way (OPENING or CLOSING), 0 otherwise. Hashed behind `gateLive`. */
  private readonly stGateTimer: Int32Array;
  /** GH-1438 E1: hold-open ticks left since the last opening unit was near. Hashed behind `gateLive`. */
  private readonly stGateHold: Int32Array;
  /** GH-1438 E1: true once a structure of a type with a `gate` block is raised (not when the type is
   *  registered: every world registers the whole catalogue). hash() folds the three gate columns only while
   *  set (the deferred fold, field works' D1 shape), and `stepGates` returns at once while it is false, so a
   *  world with no gate runs exactly the code it ran before and moves no pin. Never cleared. */
  private gateLive = false;
  /** GH-1438 E6: 1 for an entity whose placement is marked `fires_on_civilians` (`setCivFire`, from the mission
   *  runtime's `spawnPlacement` only). Such a shooter, with no target of the fighting sides in reach, takes the nearest
   *  identified, standing civilian (side 2) instead (`selectTarget`'s second scan). 0 for everyone else. Hashed behind
   *  `civFireLive`. Never cleared: the flag is the placement's, for the entity's life. */
  private readonly civFire: Uint8Array;
  /** GH-1438 E6: true once one entity is flagged (`setCivFire`). hash() folds `civFire` only while set (the deferred
   *  fold), and the second scan never runs while it is false, so a world with no flagged placement runs exactly the
   *  code it ran before and moves no pin. Never cleared. */
  private civFireLive = false;
  /** GH-1896 (the lead's ruling of 30 Nov 2026): the aircraft-only end rule's grace, in ticks; 0 is OFF, which every world is until a
   *  versus annihilation room switches it on (`setAirOnlyRule`). A side whose every living unit is an aircraft (`UnitType.isAir`, the
   *  authored `mobility.domain`) for this long has lost (`airOnlyLost`); a ground unit anywhere in the window resets it. Config, set once. */
  private airOnlyGrace = 0;
  /** GH-1896: per side, the tick its living units first were all aircraft (at least one alive), -1 while it holds a ground unit or has
   *  none. Written by `stepAirOnly` only while the rule is on; hashed and snapshotted only then (the deferred fold), so no other world moves. */
  private readonly airOnlySince = new Int32Array(2).fill(-1);
  // --- GH-7 S1: mission-declared explosive devices (`devices.ts`). A table of its own, never units, every column
  // folded into hash() only behind `devLive`, so a world that places no device keeps its digest.
  /** Registered device types (config, like `unitTypes`). */
  private readonly deviceTypes: DeviceType[] = [];
  /** 1 while device `d` is armed; 0 once it has gone off (or been cleared, slice S3). */
  private readonly dvAlive = new Uint8Array(MAX_DEVICES);
  /** The device's tile centre, Q16.16. */
  private readonly dvX = new Int32Array(MAX_DEVICES);
  private readonly dvY = new Int32Array(MAX_DEVICES);
  /** Index into `deviceTypes`. */
  private readonly dvType = new Int16Array(MAX_DEVICES);
  /** The side that placed it (0 or 1): its own units never set it off. */
  private readonly dvOwner = new Uint8Array(MAX_DEVICES);
  /** Devices placed so far (slots 0..dvCount-1 are in use; a spent one keeps its slot). */
  private dvCount = 0;
  /** One mulberry32 word per device: the device's own random stream, seeded from the world seed XOR `DEVICE_RNG_SALT`
   *  in the constructor. A device draws only from here (`streamNextU32`), and nothing else does (invariant 3). */
  private readonly dvRng = new Uint32Array(MAX_DEVICES);
  /** True once a device has been placed (`addDevice`). Gates `stepDevices` and the hash fold. Never cleared. */
  private devLive = false;
  /** GH-7 S2: each side's confidence on each device, Q16.16 in [0, ONE], at `side * MAX_DEVICES + d`. */
  private readonly dvContact = new Int32Array(2 * MAX_DEVICES);
  /** GH-7 S2: each side's contact state on each device: 0 unseen, 1 suspected, 2 identified. Identified latches (D4); the
   *  owner holds 2 on its own from placement. */
  private readonly dvContactState = new Uint8Array(2 * MAX_DEVICES);
  // --- GH-298 officers (build plan GH-2796, slice S3). EVERY sim property of the officer work, S3 to S7, is declared
  // here once, so the snapshot schema digest (which folds every row, scratch included) and the save epoch move once
  // (the lead's D1). Each is folded into hash() only behind `officerLive`, so a world with no officer hashes as before.
  /** Per unit, refreshed by stepUnitAuras every AURA_CADENCE_TICKS while `officerLive`. Suppression decay per tick
   *  (SUPP_DECAY = none; the smallest covering value wins), pinned ticks before a rout (ROUT_AFTER_TICKS = none; the
   *  largest wins), fire distribution (S4 reads it), the work and build rates (ONE = none; the largest wins), and the
   *  signature multiplier an ENEMY officer's `hostile_area` puts on this unit for side-0 observers (ONE = none). */
  private readonly auraSuppDecay: Int32Array;
  private readonly auraRoutTicks: Int16Array;
  private readonly auraDistribute: Uint8Array;
  private readonly auraWorkRate: Int32Array;
  private readonly auraBuildRate: Int32Array;
  private readonly auraSigMult: Int32Array;
  /** S5 and S6: an officer's order charges and cooldown end ticks, two order slots per unit (`[id * 2 + slot]`). */
  private readonly ordCharges: Uint8Array;
  private readonly ordCooldown: Int32Array;
  /** S5: the tick a rally's doubled signature ends, an assault order's window ends, and its after-cost ends. 0 = none. */
  private readonly sigBoostUntil: Int32Array;
  private readonly assaultUntil: Int32Array;
  private readonly recoverUntil: Int32Array;
  /** S5: dig-in's stationary countdown, and the scrape's cover cap from the order on (0 = none). A unit is dug in
   *  when `dugIn` is set and `digSettle` has reached 0 (`dugCover`, `isDugIn`). */
  private readonly digSettle: Int16Array;
  private readonly dugIn: Uint8Array;
  /** S7 and D2: a fallen man's officer, set in `fallMan` while `officerLive` when his squad is an officer's; -1 otherwise. */
  private readonly bornOfOfficer: Int32Array;
  /** S4: per target, the lowest flagged shooter id on it last tick. Scratch: refilled at the head of stepCombat before
   *  any read, never hashed. */
  private readonly firstEngager: Int32Array;
  /** GH-298: true once a unit of an officer type has spawned. Gates every officer read and the hash fold. Never
   *  cleared; not hashed itself (a function of the spawned types, the `unitAuraLive` reasoning). */
  private officerLive = false;
  // --- ordered repair (GH-10 S2, the design ruled on GH-10). Every column folds into hash() only behind `repairLive`.
  /** GH-10 S2: per REPAIRER, the hull it is ordered onto, -1 for none. Set by an accepted `repair` order; cleared by any later order
   *  naming the repairer, and by `stepRepairers` when the job ends (done, the hull gone, the repairer dead, routed or aboard). */
  private readonly repairTarget: Int32Array;
  /** GH-10 S2: per PATIENT, the repairer working it this tick (the lowest id in place: ordered onto it, still and adjacent), -1 for
   *  none. Rewritten for every unit at the top of every `stepUpkeep` (`assignRepairers`) before any read. */
  private readonly repairBy: Int32Array;
  /** GH-10 S2: per PATIENT, the step under way (REPAIR_STEP_*), NONE while nobody is in place. */
  private readonly repairStep: Uint8Array;
  /** GH-10 S2: per PATIENT, the GEAR or GUN step's clock in ticks, 0..the worker's `componentTicks`. The clock belongs to the hull, so a
   *  stand-by repairer that takes over keeps it. STUCK counts on `fieldFixTicks`, and HP has no clock. */
  private readonly repairTicks: Int32Array;
  /** GH-10 S2 (D13): true once one `repair` order has been accepted. hash() folds the four columns only while set (the deferred fold, as
   *  `fmLive`), and every repair pass returns at once while it is false, so a world that never orders a repair runs exactly the code it
   *  ran before and moves no pin. Never cleared. */
  private repairLive = false;
  // --- field works (#277) state block. Every array is declared and hashed
  // here (Task 2) even where a later task is its only writer; see hash() for
  // why the block folds only once `fwLive` is set (D1).
  /** Owner of each structure, -1 neutral. The placement's `owner`, else the
   *  type's. Hashed (FW block). */
  private readonly stOwner: Int8Array;
  /** Per-side identification latch, `[side * MAX_STRUCTURES + s]`: set the
   *  first tick a unit of `side` has a sight line to a footprint tile of an
   *  OWNED structure of the other side, inside its sight, and never cleared --
   *  buildings do not move, so a latch, not a ladder. Hashed (FW block). */
  private readonly stKnown: Uint8Array;
  /** Construction progress, Q16.16: ONE for every raised (complete) structure,
   *  below ONE only for a field-works site under construction (Task 4).
   *  Hashed (FW block). */
  private readonly stProgress: Int32Array;
  /** The construction-site table (Task 4 writes it). Hashed (FW block). */
  private readonly siteAlive: Uint8Array;
  private readonly siteType: Int16Array;
  private readonly siteX: Int32Array;
  private readonly siteY: Int32Array;
  private readonly siteSide: Int8Array;
  private readonly siteStructure: Int32Array;
  /** Per unit: the site this unit is building, -1 none (Task 4). Hashed. */
  private readonly buildSite: Int8Array;
  /** Per unit aura modifiers, refreshed every AURA_CADENCE_TICKS (Task 6).
   *  Hashed. `auraAccMult` is a Q16.16 multiplier, ONE = no effect. */
  private readonly auraHealRate: Int32Array;
  private readonly auraHealCap: Int32Array;
  private readonly auraCompAt: Int32Array;
  private readonly auraRepairTicks: Int32Array;
  private readonly auraAccMult: Int32Array;
  /** D1: true once anything field works has state (an owned structure, a
   *  structure below full progress, a site). hash() folds the FW block only
   *  while it is set. Never cleared: once live, always folded. Not itself
   *  hashed -- it is a function of what the block holds. */
  private fwLive = false;
  /** E1 (GH-709): set when a unit whose type carries an `aura` is spawned (which also sets
   *  `fwLive`, so the aura columns it writes are hashed). Gates stepAuras' unit pass, so a
   *  world with no aura unit pays nothing for it. Never cleared. Not hashed: it is a
   *  function of the spawned types, and the hp it moves is hashed anyway. */
  private unitAuraLive = false;
  /** Field works (#277 Task 7): per sensor structure, bit `r` set when any tile of route `r`
   *  lies within the type's `tunnel_radius` of the centroid. Geometry only (footprints and
   *  route tiles never change), so it is filled when the structure is raised and when a route
   *  is registered, and the route loop checks completion and owner each tick. Derived from
   *  immutable state; NOT hashed. */
  private readonly stRouteMask: Uint16Array;
  /** Field works: the tick each unit last added construction progress, -1 never. Scratch for
   *  `isConstructing` (the render's `work` clip); never read by the sim, never hashed. */
  private readonly constructedAt: Int32Array;
  /** Field works: `placementReason`'s seal flood. A BFS queue and a per-cell visit stamp
   *  (`clearSeal` zeroes it as each question starts, and each flood stamps its own number), preallocated so the flood allocates
   *  nothing. Scratch, never hashed. */
  private readonly sealQueue: Int32Array;
  private readonly sealStamp: Int32Array;
  private sealGen = 0;
  /** GH-73 (B1): the run columns of the site table. `siteDir` 0 east, 1 south, 2 west, 3 north; `siteLen` the tiles in the
   *  run, 1 for every footprint work; `siteCursor` the tile under work, 0 to `siteLen` - 1. For a run, `siteStructure` is the
   *  CURSOR tile's structure, -1 while that tile is unstaked. Zero on a free row. Hashed behind `runLive` (inside the FW block). */
  private readonly siteDir: Int8Array;
  private readonly siteLen: Uint8Array;
  private readonly siteCursor: Uint8Array;
  /** GH-73 (B1): true once a `construct` of a run type is accepted, at any length (twelve one-tile runs must turn it on as
   *  surely as one twelve-tile run). hash() folds the run columns and the anchor digest only while it is set, and a footprint
   *  work takes the vehicle anchor check only then, so a world with field works and no run hashes and plays as it did. Never cleared. */
  private runLive = false;
  /** GH-73 (B1): the seal anchors (`setSealAnchors` at load, `addSealAnchor` when a line is appended), each snapped once at
   *  registration to the nearest open tile of the foot mask and of the vehicle mask (-1 where that mask has none):
   *  `sealAnchorTile[2k]` on foot, `[2k + 1]` on wheels. The first `sealAnchorCount` pairs are live; `sealAnchorSkipped` counts
   *  the registrations with no open tile on a mask. State, and folded as one digest word behind `runLive`. */
  private readonly sealAnchorTile: Int32Array;
  private sealAnchorCount = 0;
  private sealAnchorSkipped = 0;
  /** GH-73 (B1): the anchor seal's scratch. `sealBar` is 1 on a tile counted blocked for the labelling in hand (the candidate,
   *  live runs' unstaked tiles), cleared as each check starts; `anchorBefore`/`anchorAfter` are each anchor's
   *  component in the two labellings. Never hashed, never read across ticks. */
  private readonly sealBar: Uint8Array;
  private readonly anchorBefore: Int32Array;
  private readonly anchorAfter: Int32Array;
  private readonly stCx: Int32Array;
  private readonly stCy: Int32Array;
  private readonly stMinX: Int32Array;
  private readonly stMinY: Int32Array;
  private readonly stMaxX: Int32Array;
  private readonly stMaxY: Int32Array;
  /** Tile index lists, one per structure. Cold data — never touched in the
   *  hot loops, only on damage, collapse and targeting. */
  private readonly stTiles: number[][] = [];
  /** tile → structure index, -1 for open ground. */
  private readonly structureOfTile: Int32Array;
  private readonly pinnedTicks: Int32Array;
  private readonly routed: Uint8Array;
  private readonly lastDamagedTick: Int32Array;
  /** Veterancy 0-3, from the campaign ledger. Better aim, steadier nerve. */
  private readonly veterancy: Uint8Array;
  private readonly apsAmmo: Int32Array;
  private readonly apsReloadLeft: Int32Array;
  private readonly apsRecent: Int32Array;
  private readonly apsLastTick: Int32Array;
  /** GH-884: rounds left in the reserve behind the magazine. Written only for a type with `hull.aps.reserve`;
   *  hashed behind `apsStockLive`. */
  private readonly apsReserveLeft: Int32Array;
  /** GH-884: quiet ticks counted toward the next returned round. Hashed behind `apsStockLive`. */
  private readonly apsRearmClock: Int32Array;
  /** GH-884: true once a type carrying `hull.aps.reserve` is registered (the deferred fold, `airLive`'s shape).
   *  It must never key on `hasAps`: the golden d_tank has APS and no reserve, and its pin stays flat. */
  private apsStockLive = false;
  /** GH-3016: rounds left in each weapon slot (`[id * 2 + slot]`), written at spawn and by each shot of a weapon with a
   *  `magazine`; 0 and never read for any other weapon (`dry`). Hashed behind `storesLive`. */
  private readonly storesLeft: Int32Array;
  /** GH-3016: true once a type with a weapon `magazine` is registered (the deferred fold, `apsStockLive`'s shape). */
  private storesLive = false;
  /** contact confidence and state per (side, target): index side*capacity+target */
  private readonly contact: Int32Array;
  private readonly contactState: Uint8Array;
  private readonly seenThisTick: Uint8Array;
  /** Per (side, target) this tick: the observer whose detection probability was highest,
   *  so an `identified` transition can say who saw it. Scratch, rebuilt every tick,
   *  never hashed -- it is a label on an event, not state. -1 = nobody this tick. */
  private readonly bestObserver: Int32Array;
  private readonly bestObserverP: Int32Array;
  /** Field works (#277 Task 7): per (side, target) this tick, the sensor structure that won
   *  `bestObserver` (which is then -1), else -1. Scratch, reset only while `fwLive`, never
   *  hashed -- an event label like `bestObserver`. */
  private readonly bestObserverStructure: Int16Array;
  /** `detectionFrom`'s outputs, so the sensor loop allocates nothing. Scratch, read straight
   *  after the call that wrote them; never hashed, never read across ticks. */
  private detP: Fx = 0;
  private detStrength: Fx = 0;
  private detSig: Fx = 0;
  private detOccl: Fx = ONE;
  private detDistSq: Fx = 0;
  /** Per (side, target): where that enemy was last actually observed, and
   *  whether that memory is still worth walking to. Troops do not forget a
   *  position the moment they lose sight of it. */
  private readonly lastSeenX: Int32Array;
  private readonly lastSeenY: Int32Array;
  private readonly lastSeenValid: Uint8Array;

  // --- tunnel SoA ---
  readonly tnAlive = new Uint8Array(MAX_TUNNELS);
  /** Tiles dug along the route, Q16.16. */
  readonly tnProgress = new Int32Array(MAX_TUNNELS);
  readonly tnLength = new Int32Array(MAX_TUNNELS);
  readonly tnVentOpen = new Uint8Array(MAX_TUNNELS);
  readonly tnOccupants = new Int32Array(MAX_TUNNELS);
  /** GH-681: the side that may `enterTunnel` each route, -1 for none (every
   *  map-file route). Load-time, immutable after addTunnel: NOT in hash(). */
  private readonly tnOwner = new Int8Array(MAX_TUNNELS).fill(-1);
  /** GH-681: how many units an `enterTunnel` may put below. Load-time: NOT in hash(). */
  private readonly tnCapacity = new Int32Array(MAX_TUNNELS);
  /** GH-681: ticks from mouth to vent at `TUNNEL_TILES_PER_S`. Load-time: NOT in hash(). */
  private readonly tnTravelTicks = new Int32Array(MAX_TUNNELS);
  /** Per-tick dig advance, Q16.16 tiles: dig_tiles_per_s * DT, precomputed so
   *  the step function does no conversion. */
  readonly tnDigRate = new Int32Array(MAX_TUNNELS);
  /** Unit currently digging this route, -1 when none. One digger per route. */
  readonly tnDigger = new Int32Array(MAX_TUNNELS).fill(-1);
  /** Route polylines, indexed by route. Read-only after addTunnel. */
  private readonly tnPoints: (readonly (readonly [number, number])[])[] = [];
  /** Tile centre of each route's vent, precomputed. */
  private readonly tnVentX = new Int32Array(MAX_TUNNELS);
  private readonly tnVentY = new Int32Array(MAX_TUNNELS);
  /** Tiles each route passes under. Built once in addTunnel — a Set here is a
   *  load-time allocation, not a per-tick one, so the hot-loop rule holds. */
  private readonly tnTiles: Set<number>[] = [];
  /** Contact confidence and state per (side, route): index side*MAX_TUNNELS+r.
   *  Same Q16.16 confidence and the same latched ladder as the unit pair. */
  private readonly tnContact = new Int32Array(2 * MAX_TUNNELS);
  private readonly tnContactState = new Uint8Array(2 * MAX_TUNNELS);
  private tunnelCount_ = 0;
  /** Surface spoil density per tile, 0-255. Presentation reads it; detection
   *  uses it to place the tunnel's signature. Same shape as the smoke grid.
   *  Snapshot STATE, not derived (snapshot-schema.ts): see the note in hash(). */
  readonly trail: Uint8Array;

  // --- projectile SoA (ring) ---
  private readonly prActive: Uint8Array;
  private readonly prShooter: Int32Array;
  private readonly prTarget: Int32Array;
  /** Structure this round is aimed at, -1 when it is aimed at a unit. */
  private readonly prStructure: Int32Array;
  private readonly prCls: Uint8Array;
  private readonly prWillHit: Uint8Array;
  private readonly prTicksLeft: Int32Array;
  private readonly prOriginX: Int32Array;
  private readonly prOriginY: Int32Array;
  private readonly prAimX: Int32Array;
  private readonly prAimY: Int32Array;
  private readonly prPen: Int32Array;
  private readonly prDamage: Int32Array;
  private readonly prSupp: Int32Array;
  private readonly prSplash: Int32Array;
  private readonly prWeaponIdx: Uint16Array; // typeIdx<<1 | slot, for event weapon ids

  /** Read-only view for the renderer/debug side. Never write through this —
   *  nothing outside the sim may mutate sim state (invariant 4). */
  readonly state: {
    readonly alive: Uint8Array;
    /** See the private field's own comment: set by `removeFromPlay`, never
     *  by `destroy()`. */
    readonly removed: Uint8Array;
    readonly side: Uint8Array;
    readonly typeIdx: Uint16Array;
    readonly posX: Int32Array;
    readonly posY: Int32Array;
    readonly facing: Int32Array;
    readonly hp: Int32Array;
    readonly suppression: Int32Array;
    readonly suppFromX: Int32Array;
    readonly suppFromY: Int32Array;
    readonly suppFromSet: Uint8Array;
    readonly moving: Uint8Array;
    readonly pinned: Uint8Array;
    readonly mobilityKilled: Uint8Array;
    readonly sepWait: Uint8Array;
    readonly sepLast: Uint8Array;
    readonly sepThru: Uint8Array;
    /** #706: slowed (half step). */
    readonly mobilityDamaged: Uint8Array;
    /** #706: a stuck ground hull's field-fix clock, 0..FIELD_FIX_TICKS. */
    readonly fieldFixTicks: Int32Array;
    readonly firepowerKilled: Uint8Array;
    readonly apsAmmo: Int32Array;
    /** GH-884: reserve rounds behind the magazine (0 for a type with no `reserve`). */
    readonly apsReserveLeft: Int32Array;
    /** GH-3016: rounds left per weapon slot (`[id * 2 + slot]`); meaningful only where the weapon's `magazine` is not -1. */
    readonly storesLeft: Int32Array;
    readonly veterancy: Uint8Array;
    /** Current primary engagement target per unit, -1 when none. */
    readonly curTarget: Int32Array;
    readonly routed: Uint8Array;
    /** GH-18: 1 for a prisoner on the board (render's pose reads it). */
    readonly prisoner: Uint8Array;
    /** GH-18: 1 once sent to the rear (`alive` 0, not a death). */
    readonly rearSent: Uint8Array;
    /** Structure the unit is fighting from, -1 when in the open. */
    readonly garrisonedIn: Int32Array;
    /** Structure a unit has been ordered into but has not reached; -1 none. */
    readonly garrisonGoal: Int32Array;
    /** Structure the unit is currently shooting at, -1 when none. */
    readonly curStructure: Int32Array;
    /** Structure the unit is currently demolishing, -1 when none. */
    readonly demoTarget: Int32Array;
    /** Vehicle this unit is riding in, -1 when on foot. */
    readonly carriedBy: Int32Array;
    /** Route this unit is inside, or -1 on the surface. */
    readonly tunnelIn: Int32Array;
    /** GH-681: ticks until a buried unit reaches its route's vent; 0 there. */
    readonly tunnelEta: Int32Array;
    /** BRACE_* per entity (spec 2026-10-05-infantry-halt-to-fire §5): a unit
     *  that halts to fire is standing (NONE), getting down (DROPPING), down
     *  and firing (KNEELING), or getting up (RISING). Always NONE for every
     *  other unit. */
    readonly brace: Uint8Array;
    /** Ticks left in a DROPPING or RISING transition, 0 otherwise. */
    readonly braceTicks: Int32Array;
    /** The entity this unit was ordered to fire on, -1 when none. */
    readonly focusTarget: Int32Array;
    /** Ticks without a firing solution on the focus. */
    readonly focusLost: Uint16Array;
    /** GH-698: air carrier flight state, AIR_* (tuning.ts). Render and app read this. */
    readonly airState: Uint8Array;
    /** GH-698: ticks left in a land or lift. */
    readonly airTimer: Uint16Array;
    /** GH-698: AIR_WANT_* intent. */
    readonly airWant: Uint8Array;
    /** GH-707: the wound columns (see their declarations). Render, app and tests read them. */
    readonly figuresUp: Uint8Array;
    readonly scars: Uint8Array;
    readonly woundParent: Int32Array;
    readonly woundBy: Int32Array;
    readonly woundState: Uint8Array;
    readonly bleedTicks: Int32Array;
    readonly woundTimer: Int32Array;
    readonly medState: Uint8Array;
    readonly medTarget: Int32Array;
    readonly medTimer: Int32Array;
    readonly speedMul: Int32Array;
    readonly admittedAt: Int32Array;
    /** GH-707: wounded alive per side (0, 1, 2) -- not per unit; indexed by side. */
    readonly woundedAlive: Int32Array;
    /** Field works (#277): the site this unit builds, -1 none. */
    readonly buildSite: Int8Array;
    /** Field works: aura modifiers (Task 6). `auraAccMult` ONE = none. */
    readonly auraHealRate: Int32Array;
    readonly auraHealCap: Int32Array;
    readonly auraCompAt: Int32Array;
    readonly auraRepairTicks: Int32Array;
    readonly auraAccMult: Int32Array;
    /** GH-298 (officers S3): the officer aura columns, read-only. */
    readonly auraSuppDecay: Int32Array;
    readonly auraRoutTicks: Int16Array;
    readonly auraDistribute: Uint8Array;
    readonly auraWorkRate: Int32Array;
    readonly auraBuildRate: Int32Array;
    readonly auraSigMult: Int32Array;
    readonly bornOfOfficer: Int32Array;
  };

  /** Read-only structure view for the renderer and HUD. */
  readonly structures: {
    readonly alive: Uint8Array;
    readonly hp: Int32Array;
    readonly maxHp: Int32Array;
    readonly typeIdx: Uint16Array;
    readonly occupants: Uint8Array;
    readonly cx: Int32Array;
    readonly cy: Int32Array;
    readonly minX: Int32Array;
    readonly minY: Int32Array;
    readonly maxX: Int32Array;
    readonly maxY: Int32Array;
    /** Field works (#277): owner, -1 neutral. */
    readonly owner: Int8Array;
    /** Field works: the per-side identification latch, `[side * 256 + s]`. */
    readonly known: Uint8Array;
    /** Field works: construction progress, ONE when complete. */
    readonly progress: Int32Array;
    /** GH-1438 E1: a gate's state (GATE_CLOSED 0, GATE_OPENING 1, GATE_OPEN 2, GATE_CLOSING 3); 0 for
     *  anything that is not a gate. The renderer animates the swing from this and `gateTimer`. */
    readonly gate: Uint8Array;
    /** GH-1438 E1: ticks left on a gate's swing under way, 0 when it is not swinging. */
    readonly gateTimer: Int32Array;
  };

  /** Read-only view of the field-works construction-site table (#277). */
  readonly works: {
    readonly alive: Uint8Array;
    readonly type: Int16Array;
    readonly x: Int32Array;
    readonly y: Int32Array;
    readonly side: Int8Array;
    readonly structure: Int32Array;
    /** GH-73 (B1): a run's direction, length and the tile under work (0, 1 and 0 for a footprint work). `structure` is the
     *  cursor tile's for a run, -1 while that tile is unstaked. */
    readonly dir: Int8Array;
    readonly len: Uint8Array;
    readonly cursor: Uint8Array;
  };

  private readonly seed: number;
  /** What `applyCommands` executes. Typed without the two runtime kinds, so its
   *  branch chain's exhaustive `never` end stays sound without a branch for
   *  them: they cannot reach it (`queueCommand` sets them aside). */
  private commandQueue: Exclude<Command, RuntimeCommand>[] = [];
  /** `build`/`support`, set aside for the MissionRuntime (`takeRuntimeCommands`).
   *  Never executed by the sim, never hashed, and emptied at the start of every
   *  `applyCommands` (R-3). */
  private runtimeQueue: RuntimeCommand[] = [];
  private pendingEvents: SimEvent[] = [];
  private readonly fields: FlowField[] = [];
  /**
   * Cached fields, keyed by (domain, goal tile) — one map per domain rather
   * than a bit stuffed into the tile index, so the key stays readable and the
   * tile index stays a tile index.
   *
   * The pool grows up to MAX_FLOW_FIELDS, then `fieldFor` reuses the
   * least-recently-issued field no living unit still follows rather than
   * growing further; it only exceeds the cap when every field is live, which
   * takes more distinct goals than there are units, or when the only
   * unreferenced fields were issued this tick. Per-domain passability is
   * what could have doubled it. It does not, on any map without boulders:
   * `fieldFor` collapses the domain there, because the two masks are the
   * same array.
   */
  private readonly fieldByGoal: Map<number, number>[] = [new Map(), new Map(), new Map()];
  /** DOMAIN_AIR's field inputs: an all-zero grid, used as both the blocked
   *  mask (nothing blocks flight) and the elevation (a rotor pays no climb).
   *  Allocated once with the map and never written. */
  private readonly openGrid: Uint8Array;
  /** Tick each field was last handed out by `fieldFor`; the eviction key. */
  private readonly fieldLastIssued: number[] = [];
  /** Goal key of each field, so eviction can drop it from `fieldByGoal`. */
  private readonly fieldGoalKey: number[] = [];
  private readonly fieldDomain: number[] = [];
  /** recomputeFields scratch: which fields a living unit follows. Unhashed. */
  private fieldLive = new Uint8Array(0);

  /** 1 = a person holds that side; index 2 (civilians) stays 0. */
  private readonly humanHeldBySide = new Uint8Array(3);
  /** GH-3031: this world takes breach orders (`SimConfig.breach`). */
  private readonly breachOpen: boolean;
  /** GH-3031: set by the first accepted breach order; every breach read and the hash fold sit behind it. */
  private breachLive = false;

  constructor(config: SimConfig) {
    const held = config.humanHeld ?? [true, false];
    if (held.length !== 2 || typeof held[0] !== 'boolean' || typeof held[1] !== 'boolean') {
      throw new Error('Sim: humanHeld must be two booleans, one per combatant side');
    }
    this.humanHeldBySide[0] = held[0] ? 1 : 0;
    this.humanHeldBySide[1] = held[1] ? 1 : 0;
    this.breachOpen = config.breach === true;
    this.width = config.width;
    this.height = config.height;
    this.capacity = config.capacity;
    this.seed = config.seed | 0;
    this.rng = new Rng(config.seed, config.capacity);
    seedStreams(this.dvRng, config.seed ^ DEVICE_RNG_SALT); // GH-7: the device streams, salted apart from the units'
    const n = config.capacity;
    const tiles = config.width * config.height;
    this.blocked = new Uint8Array(tiles);
    this.boulder = new Uint8Array(tiles);
    this.blockedVehicleMask = this.blocked;
    this.barrierWheel = new Uint8Array(tiles);
    this.footCost = new Uint8Array(tiles);
    this.cover = new Uint8Array(tiles);
    this.elevation = new Uint8Array(tiles);
    this.openGrid = new Uint8Array(tiles);
    this.setupRegion = new Int8Array(tiles);
    this.kitLeft = new Int16Array(6);
    this.kitPlaced = new Int16Array(2);
    this.stKit = new Int8Array(MAX_STRUCTURES).fill(-1);
    this.kitStructType = new Int16Array(3).fill(-1);
    this.smoke = new Uint8Array(tiles);
    this.trail = new Uint8Array(tiles);
    this.alive = new Uint8Array(n);
    this.removed = new Uint8Array(n);
    this.side = new Uint8Array(n);
    this.typeIdx = new Uint16Array(n);
    this.posX = new Int32Array(n);
    this.posY = new Int32Array(n);
    this.facing = new Int32Array(n);
    this.hp = new Int32Array(n);
    this.suppression = new Int32Array(n);
    this.suppFromX = new Int32Array(n);
    this.suppFromY = new Int32Array(n);
    this.suppFromSet = new Uint8Array(n);
    this.moving = new Uint8Array(n);
    this.attackMove = new Uint8Array(n);
    this.sweepOrder = new Uint8Array(n);
    this.goalX = new Int32Array(n);
    this.goalY = new Int32Array(n);
    this.fieldRef = new Int32Array(n).fill(-1);
    this.cooldown = new Int32Array(n * 2);
    this.beamTgt = new Int32Array(n * 2).fill(-1);
    this.beamDwell = new Int32Array(n * 2);
    this.beamHeat = new Int32Array(n * 2);
    this.beamAt = new Int32Array(n * 2).fill(-1);
    this.beamLock = new Int32Array(n * 2);
    this.lastFired = new Int32Array(n).fill(-100000);
    this.engaging = new Uint8Array(n);
    this.curTarget = new Int32Array(n).fill(-1);
    this.focusTarget = new Int32Array(n).fill(-1);
    this.focusLost = new Uint16Array(n);
    this.airState = new Uint8Array(n);
    this.airTimer = new Uint16Array(n);
    this.airWant = new Uint8Array(n);
    this.figuresUp = new Uint8Array(n);
    this.scars = new Uint8Array(n);
    this.woundParent = new Int32Array(n).fill(-1);
    this.woundBy = new Int32Array(n).fill(-1);
    this.woundState = new Uint8Array(n);
    this.civFire = new Uint8Array(n);
    this.bleedTicks = new Int32Array(n);
    this.woundTimer = new Int32Array(n);
    this.medState = new Uint8Array(n);
    this.medTarget = new Int32Array(n).fill(-1);
    this.medTimer = new Int32Array(n);
    this.speedMul = new Int32Array(n).fill(ONE);
    this.admittedAt = new Int32Array(n).fill(-1);
    this.curStructure = new Int32Array(n).fill(-1);
    this.mobilityKilled = new Uint8Array(n);
    this.mobilityDamaged = new Uint8Array(n);
    this.fieldFixTicks = new Int32Array(n);
    this.firepowerKilled = new Uint8Array(n);
    this.pinned = new Uint8Array(n);
    this.stance = new Uint8Array(n);
    this.ambushRadiusSq = new Int32Array(n);
    this.garrisonedIn = new Int32Array(n).fill(-1);
    this.garrisonGoal = new Int32Array(n).fill(-1);
    this.spreadGoal = new Uint8Array(n);
    this.displaced = new Uint8Array(n);
    this.sepWait = new Uint8Array(n);
    this.sepLast = new Uint8Array(n);
    this.sepThru = new Uint8Array(n);
    this.sepThruX = new Int32Array(n);
    this.sepThruY = new Int32Array(n);
    this.fmGroup = new Int16Array(n).fill(-1);
    this.restFacing = new Uint16Array(n).fill(FM_FACING_NONE);
    this.fmArrive = new Uint8Array(n);
    this.fgLive = new Uint8Array(FORMATION_ROWS);
    this.fgSide = new Uint8Array(FORMATION_ROWS);
    this.fgType = new Uint8Array(FORMATION_ROWS);
    this.fgState = new Uint8Array(FORMATION_ROWS);
    this.fgPending = new Uint8Array(FORMATION_ROWS);
    this.fgMembers = new Uint16Array(FORMATION_ROWS);
    this.fgLegs = new Uint8Array(FORMATION_ROWS);
    this.fgRelease = new Uint8Array(FORMATION_ROWS);
    this.fgDress = new Uint16Array(FORMATION_ROWS);
    this.fgQuiet = new Uint16Array(FORMATION_ROWS);
    this.fgAtCp = new Uint16Array(FORMATION_ROWS);
    this.fgAway = new Uint16Array(FORMATION_ROWS);
    this.fgCalled = new Uint8Array(FORMATION_ROWS);
    this.fgPace = new Int32Array(FORMATION_ROWS);
    this.fgCallX = new Int32Array(FORMATION_ROWS);
    this.fgCallY = new Int32Array(FORMATION_ROWS);
    this.fmLeg = new Uint8Array(n);
    this.fmDuty = new Uint8Array(n);
    this.fmHomeX = new Int32Array(n);
    this.fmHomeY = new Int32Array(n);
    this.sepCols = (config.width + SEP_CELL_TILES - 1) >> SEP_CELL_SHIFT_TILES;
    this.sepHead = new Int32Array(this.sepCols * ((config.height + SEP_CELL_TILES - 1) >> SEP_CELL_SHIFT_TILES));
    this.sepNext = new Int32Array(n);
    this.sepFootCols = (config.width + SEP_FOOT_CELL_TILES - 1) >> SEP_FOOT_CELL_SHIFT_TILES;
    this.sepFootHead = new Int32Array(
      this.sepFootCols * ((config.height + SEP_FOOT_CELL_TILES - 1) >> SEP_FOOT_CELL_SHIFT_TILES)
    ).fill(-1);
    this.sepOff = new Uint8Array(n);
    this.aimTurned = new Uint8Array(n);
    this.aimDesired = new Int32Array(n);
    this.aimFrom = new Int32Array(n);
    this.brace = new Uint8Array(n);
    this.braceTicks = new Int32Array(n);
    this.braceWant = new Uint8Array(n);
    this.braceClock = new Int32Array(n);
    this.demoTicks = new Int32Array(n);
    this.demoTarget = new Int32Array(n).fill(-1);
    this.demoMode = new Uint8Array(n);
    this.demolishOrder = new Int32Array(n).fill(-1);
    this.chargeOrder = new Int32Array(n).fill(-1);
    this.chargeTicks = new Int32Array(n);
    this.defuseOrder = new Int32Array(n).fill(-1);
    this.defuseTicks = new Int32Array(n);
    this.smokeCooldown = new Int32Array(n);
    this.wpX = new Int32Array(n * MAX_WAYPOINTS);
    this.wpY = new Int32Array(n * MAX_WAYPOINTS);
    this.wpAttack = new Uint8Array(n * MAX_WAYPOINTS);
    this.wpSweep = new Uint8Array(n * MAX_WAYPOINTS);
    this.wpCount = new Uint8Array(n);
    this.carriedBy = new Int32Array(n).fill(-1);
    this.boardGoal = new Int32Array(n).fill(-1);
    this.passengers = new Uint8Array(n);
    this.tunnelIn = new Int32Array(n).fill(-1);
    this.surfaceTicks = new Int32Array(n);
    this.volleyLeft = new Int32Array(n);
    this.homeTunnel = new Int32Array(n).fill(-1);
    this.tunnelGoal = new Int32Array(n).fill(-1);
    this.tunnelEta = new Int32Array(n);
    this.patrolX = new Int32Array(n * MAX_PATROL_WAYPOINTS);
    this.patrolY = new Int32Array(n * MAX_PATROL_WAYPOINTS);
    this.patrolCount = new Uint8Array(n);
    this.patrolIdx = new Uint8Array(n);
    const sc = MAX_STRUCTURES;
    this.stAlive = new Uint8Array(sc);
    this.stHp = new Int32Array(sc);
    this.stMaxHp = new Int32Array(sc);
    this.stTypeIdx = new Uint16Array(sc);
    this.stProducesFor = new Int8Array(sc).fill(-1);
    this.stExitX = new Int16Array(sc).fill(-1);
    this.stExitY = new Int16Array(sc).fill(-1);
    this.stOccupants = new Uint8Array(sc);
    this.stChargeTicks = new Int32Array(sc);
    this.stChargeBy = new Int32Array(sc).fill(-1);
    this.stGateState = new Uint8Array(sc);
    this.stGateTimer = new Int32Array(sc);
    this.stGateHold = new Int32Array(sc);
    this.stOwner = new Int8Array(sc).fill(-1);
    this.stKnown = new Uint8Array(2 * sc);
    this.stProgress = new Int32Array(sc);
    this.stRouteMask = new Uint16Array(sc);
    this.siteAlive = new Uint8Array(MAX_SITES);
    this.siteType = new Int16Array(MAX_SITES);
    this.siteX = new Int32Array(MAX_SITES);
    this.siteY = new Int32Array(MAX_SITES);
    this.siteSide = new Int8Array(MAX_SITES);
    this.siteStructure = new Int32Array(MAX_SITES).fill(-1);
    this.siteDir = new Int8Array(MAX_SITES);
    this.siteLen = new Uint8Array(MAX_SITES);
    this.siteCursor = new Uint8Array(MAX_SITES);
    this.sealAnchorTile = new Int32Array(2 * MAX_SEAL_ANCHORS).fill(-1);
    this.anchorBefore = new Int32Array(MAX_SEAL_ANCHORS);
    this.anchorAfter = new Int32Array(MAX_SEAL_ANCHORS);
    this.buildSite = new Int8Array(n).fill(-1);
    this.auraHealRate = new Int32Array(n);
    this.auraHealCap = new Int32Array(n);
    this.auraCompAt = new Int32Array(n);
    this.auraRepairTicks = new Int32Array(n);
    this.auraAccMult = new Int32Array(n).fill(ONE);
    this.auraSuppDecay = new Int32Array(n).fill(SUPP_DECAY);
    this.auraRoutTicks = new Int16Array(n).fill(ROUT_AFTER_TICKS);
    this.auraDistribute = new Uint8Array(n);
    this.auraWorkRate = new Int32Array(n).fill(ONE);
    this.auraBuildRate = new Int32Array(n).fill(ONE);
    this.auraSigMult = new Int32Array(n).fill(ONE);
    this.ordCharges = new Uint8Array(n * 2);
    this.ordCooldown = new Int32Array(n * 2);
    this.sigBoostUntil = new Int32Array(n);
    this.assaultUntil = new Int32Array(n);
    this.recoverUntil = new Int32Array(n);
    this.digSettle = new Int16Array(n);
    this.dugIn = new Uint8Array(n);
    this.bornOfOfficer = new Int32Array(n).fill(-1);
    this.firstEngager = new Int32Array(n).fill(FIRST_ENGAGER_UNSET);
    this.constructedAt = new Int32Array(n).fill(-1);
    this.sealQueue = new Int32Array(tiles);
    this.reachFoot = new Int32Array(tiles);
    this.reachVehicle = new Int32Array(tiles);
    this.sealStamp = new Int32Array(tiles);
    this.sealBar = new Uint8Array(tiles);
    this.stCx = new Int32Array(sc);
    this.stCy = new Int32Array(sc);
    this.stMinX = new Int32Array(sc);
    this.stMinY = new Int32Array(sc);
    this.stMaxX = new Int32Array(sc);
    this.stMaxY = new Int32Array(sc);
    this.structureOfTile = new Int32Array(tiles).fill(-1);
    this.pinnedTicks = new Int32Array(n);
    this.routed = new Uint8Array(n);
    this.prisoner = new Uint8Array(n);
    this.rearSent = new Uint8Array(n);
    this.prisonerBy = new Int32Array(n).fill(-1);
    this.prisonerGuard = new Int32Array(n);
    this.lastHostileTick = new Int32Array(n);
    this.surrenderExempt = new Uint8Array(n);
    this.lastDamagedTick = new Int32Array(n).fill(-100000);
    this.veterancy = new Uint8Array(n);
    this.apsAmmo = new Int32Array(n);
    this.apsReloadLeft = new Int32Array(n);
    this.apsRecent = new Int32Array(n);
    this.apsLastTick = new Int32Array(n).fill(-100000);
    this.apsReserveLeft = new Int32Array(n);
    this.storesLeft = new Int32Array(n * 2);
    this.apsRearmClock = new Int32Array(n);
    this.repairTarget = new Int32Array(n).fill(-1);
    this.repairBy = new Int32Array(n).fill(-1);
    this.repairStep = new Uint8Array(n);
    this.repairTicks = new Int32Array(n);
    this.contact = new Int32Array(2 * n);
    this.contactState = new Uint8Array(2 * n);
    this.seenThisTick = new Uint8Array(2 * n);
    this.bestObserver = new Int32Array(2 * n);
    this.bestObserverP = new Int32Array(2 * n);
    this.bestObserverStructure = new Int16Array(2 * n).fill(-1);
    this.lastSeenX = new Int32Array(2 * n);
    this.lastSeenY = new Int32Array(2 * n);
    this.lastSeenValid = new Uint8Array(2 * n);

    this.prActive = new Uint8Array(PROJ_CAP);
    this.prShooter = new Int32Array(PROJ_CAP);
    this.prTarget = new Int32Array(PROJ_CAP);
    this.prStructure = new Int32Array(PROJ_CAP).fill(-1);
    this.prCls = new Uint8Array(PROJ_CAP);
    this.prWillHit = new Uint8Array(PROJ_CAP);
    this.prTicksLeft = new Int32Array(PROJ_CAP);
    this.prOriginX = new Int32Array(PROJ_CAP);
    this.prOriginY = new Int32Array(PROJ_CAP);
    this.prAimX = new Int32Array(PROJ_CAP);
    this.prAimY = new Int32Array(PROJ_CAP);
    this.prPen = new Int32Array(PROJ_CAP);
    this.prDamage = new Int32Array(PROJ_CAP);
    this.prSupp = new Int32Array(PROJ_CAP);
    this.prSplash = new Int32Array(PROJ_CAP);
    this.prWeaponIdx = new Uint16Array(PROJ_CAP);

    this.state = {
      alive: this.alive,
      removed: this.removed,
      side: this.side,
      typeIdx: this.typeIdx,
      posX: this.posX,
      posY: this.posY,
      facing: this.facing,
      hp: this.hp,
      suppression: this.suppression,
      suppFromX: this.suppFromX,
      suppFromY: this.suppFromY,
      suppFromSet: this.suppFromSet,
      moving: this.moving,
      pinned: this.pinned,
      mobilityKilled: this.mobilityKilled,
      sepWait: this.sepWait,
      sepLast: this.sepLast,
      sepThru: this.sepThru,
      mobilityDamaged: this.mobilityDamaged,
      fieldFixTicks: this.fieldFixTicks,
      firepowerKilled: this.firepowerKilled,
      apsAmmo: this.apsAmmo,
      apsReserveLeft: this.apsReserveLeft,
      storesLeft: this.storesLeft,
      veterancy: this.veterancy,
      curTarget: this.curTarget,
      routed: this.routed,
      prisoner: this.prisoner,
      rearSent: this.rearSent,
      garrisonedIn: this.garrisonedIn,
      garrisonGoal: this.garrisonGoal,
      curStructure: this.curStructure,
      demoTarget: this.demoTarget,
      carriedBy: this.carriedBy,
      tunnelIn: this.tunnelIn,
      tunnelEta: this.tunnelEta,
      brace: this.brace,
      braceTicks: this.braceTicks,
      focusTarget: this.focusTarget,
      focusLost: this.focusLost,
      airState: this.airState,
      airTimer: this.airTimer,
      airWant: this.airWant,
      figuresUp: this.figuresUp,
      scars: this.scars,
      woundParent: this.woundParent,
      woundBy: this.woundBy,
      woundState: this.woundState,
      bleedTicks: this.bleedTicks,
      woundTimer: this.woundTimer,
      medState: this.medState,
      medTarget: this.medTarget,
      medTimer: this.medTimer,
      speedMul: this.speedMul,
      admittedAt: this.admittedAt,
      woundedAlive: this.woundedAlive,
      buildSite: this.buildSite,
      auraHealRate: this.auraHealRate,
      auraHealCap: this.auraHealCap,
      auraCompAt: this.auraCompAt,
      auraRepairTicks: this.auraRepairTicks,
      auraAccMult: this.auraAccMult,
      auraSuppDecay: this.auraSuppDecay,
      auraRoutTicks: this.auraRoutTicks,
      auraDistribute: this.auraDistribute,
      auraWorkRate: this.auraWorkRate,
      auraBuildRate: this.auraBuildRate,
      auraSigMult: this.auraSigMult,
      bornOfOfficer: this.bornOfOfficer,
    };
    this.structures = {
      alive: this.stAlive,
      hp: this.stHp,
      maxHp: this.stMaxHp,
      typeIdx: this.stTypeIdx,
      occupants: this.stOccupants,
      cx: this.stCx,
      cy: this.stCy,
      minX: this.stMinX,
      minY: this.stMinY,
      maxX: this.stMaxX,
      maxY: this.stMaxY,
      owner: this.stOwner,
      known: this.stKnown,
      progress: this.stProgress,
      gate: this.stGateState,
      gateTimer: this.stGateTimer,
    };
    this.works = {
      alive: this.siteAlive,
      type: this.siteType,
      x: this.siteX,
      y: this.siteY,
      side: this.siteSide,
      structure: this.siteStructure,
      dir: this.siteDir,
      len: this.siteLen,
      cursor: this.siteCursor,
    };
  }

  get entityCount(): number {
    return this.count;
  }

  addUnitType(json: UnitTypeJson): number {
    const type = unitTypeFromJson(json);
    // GH-698, Q-A: the first air carrier type turns the air block's hash fold on.
    if (type.isAirCarrier) this.airLive = true;
    // GH-884: the first type with an APS reserve turns the stock fold on. Never `hasAps`.
    if (type.apsReserve >= 0) this.apsStockLive = true;
    // GH-3016: the first type with a weapon magazine turns the stores fold on.
    if (type.weapons.some((w) => w.magazine >= 0)) this.storesLive = true;
    // GH-707: the first wound-related type turns the wound block's hash fold on.
    if (type.wounds !== null || type.rescue !== null || type.canCarry !== null || type.isWounded) {
      this.woundLive = true;
    }
    if (type.sepHalfWid > 0 && !type.isAir) {
      // The bucket grid's (2 x SEP_VISIT + 1)-square visit reaches SEP_CELL_TILES x SEP_VISIT tiles; a pair's broad-phase reach must fit inside.
      if (fx.add(fx.add(type.sepBound, type.sepBound), HALF) > SEP_CELL_TILES * SEP_VISIT * ONE) {
        throw new Error(`unit type ${type.id}: footprint too long for the separation grid`);
      }
      // A segment shorter than 1/64 tile but not a point would wrap fx.div by its squared length in the closest-point maths.
      const seg = fx.sub(type.sepHalfLen, type.sepHalfWid);
      if (seg > 0 && seg < SEP_MIN_SEGMENT) {
        throw new Error(`unit type ${type.id}: footprint is a segment shorter than 1/64 tile`);
      }
      // GH-1360: a body is a circle when its half length equals its half width. A half length BELOW the half width
      // would make the narrow phase read the radius as the half width while `sepBound` (the broad phase and the
      // bounds below) reads the half length, an understated reach: refused.
      if (type.sepHalfLen < type.sepHalfWid) {
        throw new Error(`unit type ${type.id}: footprint half length below its half width (a circle declares them equal)`);
      }
      // GH-1360 §4: a circle is bucketed in the foot grid, whose circle-to-circle visit reaches
      // SEP_FOOT_CELL_TILES x SEP_FOOT_VISIT_CIRCLE tiles; two circles' broad-phase reach must fit inside.
      if (
        type.sepHalfLen <= type.sepHalfWid &&
        fx.add(fx.add(type.sepBound, type.sepBound), HALF) > SEP_FOOT_CELL_TILES * SEP_FOOT_VISIT_CIRCLE * ONE
      ) {
        throw new Error(`unit type ${type.id}: circle footprint too wide for the foot separation grid`);
      }
      this.sepLive = true;
    }
    // GH-298 (officers S5): an assaulted unit keeps only its window's end ticks (`assaultUntil`, `recoverUntil`), not who
    // ordered it, so the window's numbers are read from THE world's one assault order (`assaultOrder`). Two types
    // carrying one could not be told apart, so the second is refused here rather than read wrongly.
    if ((type.orders?.assault ?? null) !== null && this.assaultOrder() !== null) {
      throw new Error(`unit type ${type.id}: a world holds one type with an assault order`);
    }
    this.unitTypes.push(type);
    return this.unitTypes.length - 1;
  }

  /** GH-298 (officers S5): the assault order of the one registered type that carries one (`addUnitType` refuses a
   *  second), or null. A scan over the registered types, run only while a unit is inside an assault window or its
   *  after-cost: no column records who gave the order, and S3 declared every officer row once (D1). */
  private assaultOrder(): NonNullable<OfficerOrders['assault']> | null {
    const types = this.unitTypes;
    for (let k = 0; k < types.length; k++) {
      const a = types[k].orders?.assault ?? null;
      if (a !== null) return a;
    }
    return null;
  }

  /** GH-859 P1a: register a combat formation (config, like a unit type). Compiles it
   *  (`compileFormation` throws, naming the id, on a bad file), refuses a duplicate id, and returns
   *  its index. Registering changes no behaviour and no hash until a formation is ordered. */
  addFormationType(json: FormationJson): number {
    for (const f of this.formationTypes) {
      if (f.id === json.id) throw new Error(`formation ${json.id}: already registered`);
    }
    if (this.formationTypes.length >= MAX_FORMATION_TYPES) {
      throw new Error(`formation ${json.id}: at most ${MAX_FORMATION_TYPES} formations (fgType is one byte)`);
    }
    this.formationTypes.push(compileFormation(json));
    return this.formationTypes.length - 1;
  }

  formationTypeCount(): number {
    return this.formationTypes.length;
  }

  /** The id of formation type `type`, '' when there is none. */
  formationIdOf(type: number): string {
    const f = this.formationTypes[type];
    return f === undefined ? '' : f.id;
  }

  setBlocked(x: number, y: number, b: boolean): void {
    const t = y * this.width + x;
    this.blocked[t] = b ? 1 : 0;
    this.syncVehicleTile(t);
    this.recomputeFields();
  }

  /**
   * A tile wheels and tracks cannot cross but boots can — the `b` symbol.
   *
   * The first one on a map is where `blockedVehicleMask` stops being an alias
   * of `blocked` and becomes a real array. Everything downstream keys off
   * `hasBoulders`, so a map with none pays nothing: no array, no second field,
   * and the identical arithmetic it ran before this existed.
   */
  setBoulder(x: number, y: number, b: boolean): void {
    const t = y * this.width + x;
    if (b) this.splitVehicleMask();
    this.boulder[t] = b ? 1 : 0;
    this.syncVehicleTile(t);
    this.recomputeFields();
  }

  /** The vehicle mask a domain paths on. Identical to `blocked` — the same
   *  object — until a map declares its first boulder. */
  get blockedVehicle(): Uint8Array {
    return this.blockedVehicleMask;
  }

  /** How many flow fields have been allocated. Diagnostic: the pool grows up
   *  to MAX_FLOW_FIELDS and then reuses the least-recently-issued field no
   *  living unit follows, so this stays at or below the cap unless every
   *  field in the pool is currently live, or the only unreferenced fields
   *  were issued this tick. Per-domain passability is the other thing that
   *  could double it. */
  get flowFieldCount(): number {
    return this.fields.length;
  }

  /** Re-derive one tile of the vehicle mask after `blocked`, `boulder` or `barrierWheel` moved under it.
   *  A no-op while the mask is still an alias, which is the common case. */
  private syncVehicleTile(t: number): void {
    if (this.hasBoulders) this.blockedVehicleMask[t] = this.blocked[t] | this.boulder[t] | this.barrierWheel[t];
  }

  /**
   * The vehicle mask stops being an alias of `blocked` and becomes an array of its own (a boulder, or a wheeled barrier,
   * is about to be written). Idempotent: the first call does the work.
   *
   * Done at map load this costs nothing, since no unit follows a field yet. Mid-mission (the first wheeled berm a player
   * stakes, GH-66 S3) a vehicle that is following a field is following a FOOT field, because `fieldFor` collapses the vehicle
   * domain onto the foot domain while the masks are one array. Each such unit is moved onto the vehicle field for the same
   * goal, in ascending entity id, before the mask changes, so the exact incremental repair that follows brings that field
   * to the new mask: one field per goal, paid once, here. Foot fields are untouched.
   */
  private splitVehicleMask(): void {
    if (this.hasBoulders) return;
    this.hasBoulders = true;
    this.blockedVehicleMask = new Uint8Array(this.blocked);
    if (this.fields.length === 0) return;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.fieldRef[i] < 0 || this.domainOf(i) !== DOMAIN_VEHICLE) continue;
      const key = this.fieldGoalKey[this.fieldRef[i]];
      if (key < 0) continue;
      const gx = key % this.width;
      this.fieldRef[i] = this.fieldFor(gx, (key - gx) / this.width, DOMAIN_VEHICLE);
    }
  }

  /** Terrain changed (building raised, removed or levelled): every cached flow
   *  field is stale. Flow fields are shared per destination, so this is cheap
   *  compared to the per-unit repathing it replaces.
   *
   *  LAZY (#277 Task 3). With the pool full on a 48x48 map this loop was
   *  measured at 24 ms a call (`pnpm perf:recompute`, docs/PERFORMANCE.md),
   *  against a 50 ms tick, and a stake or a cancel pays it. So only the fields
   *  a LIVING unit still follows are recomputed now. The rest are dropped from
   *  `fieldByGoal`, so the next `fieldFor` for that goal computes a fresh one,
   *  and their slots stay in the pool, unreferenced, for eviction to reuse. Nothing reads a
   *  field through any path but `fieldRef` or `fieldFor`, so a dropped field is
   *  unobservable: the same bytes a full recompute would have left, computed
   *  later or never. */
  private recomputeFields(change: 'all' | 'closed' | 'opened' = 'all'): void {
    // A structure op that flipped tiles has recorded WHICH (`beginFlips`/`noteFlip`) and says which way.
    // Every other caller (a wall set by hand, a boulder, a height) says 'all'. Two ops open at once means
    // the lists describe neither, so that case recomputes in full too.
    let repairable = change !== 'all';
    if (repairable) {
      if (flipClash) repairable = false;
      flipDepth--;
      if (flipDepth === 0) flipClash = false;
    }
    // GH-2978: every caller is here because a mask or a height moved, so the ground labels are stale.
    this.reachFootOk = 0;
    this.reachVehicleOk = 0;
    const n = this.fields.length;
    if (n === 0) return;
    if (this.fieldLive.length < n) this.fieldLive = new Uint8Array(n);
    const live = this.fieldLive;
    live.fill(0, 0, n);
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      const f = this.fieldRef[i];
      if (f >= 0) live[f] = 1;
    }
    for (let d = 0; d < DOMAIN_COUNT; d++) {
      const mask = this.pathMaskFor(d);
      const elev = d === DOMAIN_AIR ? this.openGrid : this.elevation;
      const byGoal = this.fieldByGoal[d];
      for (const [goal, idx] of byGoal) {
        if (live[idx] === 1) {
          // An air field reads nothing terrain can change; it stays as it is.
          if (d === DOMAIN_AIR) continue;
          const foot = this.fieldFootCost(d);
          if (repairable) {
            // Exact incremental repair (GH-913 L2): the same bytes `compute` would leave, for a cost
            // proportional to what the change touches. A field whose mask did not flip is already right.
            const veh = d === DOMAIN_VEHICLE && this.hasBoulders;
            const flips = veh ? flipVeh : flipFoot;
            const flipN = veh ? flipVehN : flipFootN;
            // GH-73 B5: a foot field also takes the foot-cost flips. One op flips a mask or a cost, never both (a costed
            // barrier is wheeled, so it never writes `blocked`); were both ever non-empty, the field is recomputed whole.
            const costN = d === DOMAIN_FOOT ? flipCostN : 0;
            if (flipN > 0 && costN > 0) {
              const gx = goal % this.width;
              this.fields[idx].compute(mask, elev, gx, (goal - gx) / this.width, foot);
            } else if (flipN > 0) this.fields[idx].repair(mask, elev, flips, flipN, change === 'opened', foot);
            else if (costN > 0) this.fields[idx].repair(mask, elev, flipCost, costN, change === 'opened', foot, true);
            continue;
          }
          const gx = goal % this.width;
          this.fields[idx].compute(mask, elev, gx, (goal - gx) / this.width, foot);
        } else {
          // Deleting the entry being visited is defined for a Map.
          byGoal.delete(goal);
          this.fieldGoalKey[idx] = -1;
        }
      }
    }
  }

  private beginFlips(tiles: number): void {
    flipDepth++;
    if (flipDepth > 1) {
      flipClash = true;
      return;
    }
    if (flipFoot.length < tiles) {
      flipFoot = new Int32Array(tiles);
      flipVeh = new Int32Array(tiles);
      flipCost = new Int32Array(tiles);
    }
    flipFootN = 0;
    flipVehN = 0;
    flipCostN = 0;
  }

  /**
   * A structure op threw between `beginFlips` and `recomputeFields`. `flipDepth` is module state shared by
   * every Sim in the process, so it is unwound here (a leak would make every later op look nested and fall
   * back to a full recompute for good). Some tiles may already have flipped, and a half-written flip list
   * describes nothing, so the fields are recomputed in full, as for any change that names no tiles.
   */
  private abortFlips(): void {
    flipDepth--;
    if (flipDepth === 0) flipClash = false;
    this.recomputeFields();
  }

  /** Record tile `t` if the write that just happened changed what either mask, or the foot cost (GH-73 B5), says about it. */
  private noteFlip(t: number, footWas: number, vehWas: number, costWas: number): void {
    if (flipDepth !== 1) return;
    if ((footWas !== 0) !== (this.blocked[t] !== 0)) flipFoot[flipFootN++] = t;
    if (this.hasBoulders && (vehWas !== 0) !== (this.blockedVehicleMask[t] !== 0)) flipVeh[flipVehN++] = t;
    if (costWas !== this.footCost[t]) flipCost[flipCostN++] = t;
  }

  /** GH-73 B5: the foot-cost column a field of domain `d` is computed with: the column for a foot field once a costed barrier
   *  has stood, else null (a vehicle or air field, or a world with no cost), which adds nothing. */
  private fieldFootCost(d: number): Uint8Array | null {
    return d === DOMAIN_FOOT && this.footCostLive ? this.footCost : null;
  }

  /** The mask a unit of this domain STANDS on: what goals, slots and spreads
   *  are snapped against. DOMAIN_AIR stands on the foot mask -- an aircraft
   *  hovers over, and lands on, ground a rifleman could walk to. */
  private maskFor(domain: number): Uint8Array {
    return domain === DOMAIN_VEHICLE ? this.blockedVehicleMask : this.blocked;
  }

  /** The mask a domain's flow fields are computed on: `maskFor`, except that
   *  DOMAIN_AIR flies over everything. */
  private pathMaskFor(domain: number): Uint8Array {
    return domain === DOMAIN_AIR ? this.openGrid : this.maskFor(domain);
  }

  setCover(x: number, y: number, c: number): void {
    this.cover[y * this.width + x] = c;
  }

  /**
   * Raise or lower one tile.
   *
   * Recomputes the cached fields for the same reason `setBlocked` does: since
   * T1-A the flow field prices a climb, so terrain height is pathing input and
   * a field computed before the ground moved is stale. At map load that loop
   * is empty and costs nothing — `applyTerrain` runs before any unit has asked
   * for a field — but the invalidation belongs with the write, not with the
   * one caller that happens to be safe today.
   */
  setElevation(x: number, y: number, h: number): void {
    this.elevation[y * this.width + x] = h;
    this.recomputeFields();
  }

  // ------------------------------------------------------------- structures

  get structureCount(): number {
    return this.structureCount_;
  }

  addStructureType(json: StructureTypeJson): number {
    const type = structureTypeFromJson(json, TICKS_PER_SECOND);
    // GH-707: an aid post turns the wound block's hash fold on when one is placed or staked
    // (`addStructure`), not here: every world registers the whole structure catalogue (`standMapStructures`), so
    // a registration trigger would fold the block into every versus world (a mission registers the
    // wounded types and folds from tick 0 anyway).
    this.structureTypes.push(type);
    return this.structureTypes.length - 1;
  }

  /** Raise a building over `tiles` (tile indices). Blocks until it falls.
   *  `opts.owner` overrides the type's owner (-1 neutral, 0, 1); `opts.progress`
   *  is construction progress, ONE (complete) by default. Either one that
   *  makes the structure field-works state (an owner, or progress below ONE)
   *  sets `fwLive` (D1, see hash()). */
  addStructure(typeIdx: number, tiles: readonly number[], opts?: { owner?: number; progress?: Fx }): number {
    if (this.structureCount_ >= MAX_STRUCTURES) throw new Error('too many structures');
    const type = this.structureTypes[typeIdx];
    if (type === undefined) throw new Error(`no structure type ${typeIdx}`);
    if (tiles.length === 0) throw new Error('structure has no tiles');
    // Validated before anything is written: a throw after the tiles are blocked would leave the cached flow
    // fields describing a map that no longer exists (GH-913 L2 repairs them, so they must stay exact).
    const owner = opts?.owner ?? type.owner;
    if (owner !== -1 && owner !== 0 && owner !== 1) throw new Error(`structure owner ${owner}, expected -1, 0 or 1`);
    // GH-66 (S1): a wheeled barrier writes `barrierWheel`, never `blocked`. The vehicle mask must be its own array before
    // the first tile is written, so every vehicle-mask flip below is recorded against the array that holds it.
    const wheeled = type.barrierWheeled;
    if (wheeled) this.splitVehicleMask();
    // GH-73 B5: a costed barrier turns the foot-cost column on BEFORE its first tile is written. Every foot field computed
    // until now read null, which is the all-zero column this is: the repair below starts from fields that agree with it.
    const footCost = type.footCost;
    if (footCost > 0) this.footCostLive = true;
    const id = this.structureCount_++;
    const w = this.width;
    let minX = w;
    let minY = this.height;
    let maxX = 0;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;
    this.beginFlips(tiles.length);
    let flipped = false;
    try {
      for (const t of tiles) {
        const tx = t % w;
        const ty = (t - tx) / w;
        this.structureOfTile[t] = id;
        const footWas = this.blocked[t];
        const vehWas = this.blockedVehicleMask[t];
        const costWas = this.footCost[t];
        if (wheeled) this.barrierWheel[t] = 1;
        else this.blocked[t] = 1;
        if (footCost > 0) this.footCost[t] = footCost;
        this.syncVehicleTile(t);
        this.noteFlip(t, footWas, vehWas, costWas);
        if (tx < minX) minX = tx;
        if (ty < minY) minY = ty;
        if (tx > maxX) maxX = tx;
        if (ty > maxY) maxY = ty;
        sumX += tx;
        sumY += ty;
      }
      this.stTiles[id] = [...tiles];
      this.stAlive[id] = 1;
      this.stTypeIdx[id] = typeIdx;
      this.stProducesFor[id] = type.producesFor;
      const progress = opts?.progress ?? ONE;
      this.stOwner[id] = owner;
      this.stProgress[id] = progress;
      if (owner !== -1 || progress !== ONE) this.fwLive = true;
      if (type.aid !== null) {
        this.aidPosts++;
        this.woundLive = true;
      }
      this.stMaxHp[id] = fx.mul(type.hpPerTile, fx.fromInt(tiles.length));
      this.stHp[id] = this.stMaxHp[id];
      this.stOccupants[id] = 0;
      // GH-1438 E1: a gate is raised shut, its tiles blocked above like any structure's.
      this.stGateState[id] = GATE_CLOSED;
      this.stGateTimer[id] = 0;
      this.stGateHold[id] = 0;
      if (type.gate !== null) this.gateLive = true;
      if (wheeled) this.barrierLive = true;
      // Centroid of the footprint, tile centres.
      this.stCx[id] = fx.add(fx.div(fx.fromInt(sumX), fx.fromInt(tiles.length)), HALF);
      this.stCy[id] = fx.add(fx.div(fx.fromInt(sumY), fx.fromInt(tiles.length)), HALF);
      this.stMinX[id] = minX;
      this.stMinY[id] = minY;
      this.stMaxX[id] = maxX;
      this.stMaxY[id] = maxY;
      const sensor = type.aura === null ? null : type.aura.sensor;
      if (sensor !== null && sensor.tunnelRadiusSq > 0) {
        let mask = 0;
        for (let r = 0; r < this.tunnelCount_; r++) {
          if (this.routeWithin(id, r, sensor.tunnelRadiusSq)) mask |= 1 << r;
        }
        this.stRouteMask[id] = mask;
      }
      flipped = true;
    } finally {
      // A throw inside the window must not leave `flipDepth` raised for the rest of the process.
      if (!flipped) this.abortFlips();
    }
    this.recomputeFields('closed');
    return id;
  }

  /** Field works: does any tile of route `r` lie within `radiusSq` of structure `s`'s
   *  centroid (tile centres, as route spotting measures)? No LOS: a sensor, not an eye.
   *  Load-time only (addStructure, addTunnel). */
  private routeWithin(s: number, r: number, radiusSq: Fx): boolean {
    const w = this.width;
    for (const t of this.tnTiles[r]) {
      const tx = t % w;
      const ty = (t - tx) / w;
      const dSq = distSqFx(fx.sub(fx.add(fx.fromInt(tx), HALF), this.stCx[s]), fx.sub(fx.add(fx.fromInt(ty), HALF), this.stCy[s]));
      if (dSq <= radiusSq) return true;
    }
    return false;
  }

  /**
   * Take a structure away as if it had never been raised (a cancelled stake,
   * #277 Task 3). Unlike `destroyStructure` it leaves no rubble (`cover` is
   * untouched), throws no collapse shock, pushes no `structureDestroyed`
   * event and kills no garrison: nobody can be inside an unfinished building,
   * so it throws if `stOccupants[s] > 0` rather than killing anyone.
   *
   * Writes only what hash() already folds (`stAlive`, `stHp`, `blocked`), so it
   * adds no unhashed state. `stProgress` and `stOwner` are left as written: a
   * dead row is skipped by every reader, and the hash keeps the row's history.
   * A unit still heading for it as a garrison goal is released, as in collapse.
   * One `recomputeFields`, after every tile is open.
   */
  removeStructure(s: number): void {
    if (s < 0 || s >= this.structureCount_) throw new Error(`no structure ${s}`);
    if (this.stAlive[s] === 0) return;
    if (this.stOccupants[s] > 0) throw new Error(`structure ${s} has occupants`);
    this.stAlive[s] = 0;
    this.stHp[s] = 0;
    this.stChargeTicks[s] = 0; // a cancelled site takes any charge on it along (E6 G1)
    this.stChargeBy[s] = -1;
    const wheeledGone = this.structureTypes[this.stTypeIdx[s]].barrierWheeled;
    const costGone = this.structureTypes[this.stTypeIdx[s]].footCost > 0;
    this.beginFlips(this.stTiles[s].length);
    let flipped = false;
    try {
      for (const t of this.stTiles[s]) {
        const footWas = this.blocked[t];
        const vehWas = this.blockedVehicleMask[t];
        const costWas = this.footCost[t];
        // A wheeled barrier never wrote `blocked`: it takes only its own column away (GH-66 S1).
        if (wheeledGone) this.barrierWheel[t] = 0;
        else this.blocked[t] = 0;
        // GH-73 B5: and its foot cost with it.
        if (costGone) this.footCost[t] = 0;
        // A boulder under the same tile does not stop being a boulder.
        this.syncVehicleTile(t);
        this.noteFlip(t, footWas, vehWas, costWas);
        this.structureOfTile[t] = -1;
      }
      for (let i = 0; i < this.count; i++) {
        if (this.garrisonGoal[i] === s) this.garrisonGoal[i] = -1;
      }
      flipped = true;
    } finally {
      // A throw inside the window must not leave `flipDepth` raised for the rest of the process.
      if (!flipped) this.abortFlips();
    }
    this.recomputeFields('opened');
  }

  /**
   * GH-1438 E1: the compound gates, once a tick, directly after the commands (docs/campaign/civilian-drama.md
   * section 2.3). Nothing while no gate has been raised (`gateLive`). Gates are visited in ascending structure
   * id and units in ascending entity id; there is no draw. For each living gate:
   *   1. near: a unit of side `opensFor` within the radius (`gateNear`);
   *   2. hold: reset to `holdTicks` while near, else counted down; it wants to be open while near or held;
   *   3. the swing: CLOSED goes OPENING when it wants to be open. OPENING counts its timer down and at 0 opens
   *      (the tiles unblock, the fields are repaired, `gateOpened`); it always completes. OPEN goes CLOSING when
   *      it no longer wants to be open and nothing stands in it (`gateOccupied`). CLOSING goes back to OPEN when
   *      it wants to be open again, holds while anything stands in it, and otherwise counts down and at 0 shuts
   *      (the tiles block, the fields are repaired, `gateClosed`). The tiles stay passable all the way through
   *      CLOSING, so nothing can be shut inside one.
   * A destroyed gate is `stAlive` 0 and skipped: `destroyStructure` has already unblocked it for good.
   */
  private stepGates(): void {
    if (!this.gateLive) return;
    for (let g = 0; g < this.structureCount_; g++) {
      if (this.stAlive[g] === 0) continue;
      const gate = this.structureTypes[this.stTypeIdx[g]].gate;
      if (gate === null) continue;
      const near = this.gateNear(g, gate);
      let hold = this.stGateHold[g];
      if (near) hold = gate.holdTicks;
      else if (hold > 0) hold--;
      this.stGateHold[g] = hold;
      const wantOpen = near || hold > 0;
      const state = this.stGateState[g];
      if (state === GATE_CLOSED) {
        if (wantOpen) {
          this.stGateState[g] = GATE_OPENING;
          this.stGateTimer[g] = gate.swingTicks;
        }
      } else if (state === GATE_OPENING) {
        const left = this.stGateTimer[g] - 1;
        this.stGateTimer[g] = left > 0 ? left : 0;
        if (left <= 0) {
          this.stGateState[g] = GATE_OPEN;
          this.flipGate(g, 0);
          this.pendingEvents.push({ kind: 'gateOpened', tick: this.tickCount, structure: g });
        }
      } else if (state === GATE_OPEN) {
        if (!wantOpen && !this.gateOccupied(g)) {
          this.stGateState[g] = GATE_CLOSING;
          this.stGateTimer[g] = gate.swingTicks;
        }
      } else if (wantOpen) {
        // CLOSING, and wanted again: back to OPEN at once (the tiles never shut). The renderer reverses the swing.
        this.stGateState[g] = GATE_OPEN;
        this.stGateTimer[g] = 0;
      } else if (!this.gateOccupied(g)) {
        const left = this.stGateTimer[g] - 1;
        this.stGateTimer[g] = left > 0 ? left : 0;
        if (left <= 0) {
          this.stGateState[g] = GATE_CLOSED;
          this.flipGate(g, 1);
          this.pendingEvents.push({ kind: 'gateClosed', tick: this.tickCount, structure: g });
        }
      }
    }
  }

  /**
   * GH-1438 E1: is a unit that opens gate `g` near it? A living unit of side `opensFor` that is on the surface
   * (`tunnelIn` < 0), not carried (the carrier itself counts), not garrisoned (a man at a window is not at the
   * gate), not an aircraft by type (one overhead opens nothing, as with GH-279 ruling a; a landed one neither),
   * and not down (`isDown`, the rule `livingIn` uses), within the radius of the gate's centroid:
   * `((dx >> 8)^2 + (dy >> 8)^2) <= radiusSq`, the Q8.8 squared form of `civilians.ts`'s shepherd test. Integer
   * throughout; the per-axis reject keeps every product below 2^31 on any map size.
   */
  private gateNear(g: number, gate: StructureGate): boolean {
    const cx = this.stCx[g];
    const cy = this.stCy[g];
    const r = gate.radiusQ8;
    const side = gate.opensFor;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.side[i] !== side) continue;
      if (this.tunnelIn[i] >= 0 || this.carriedBy[i] >= 0 || this.garrisonedIn[i] >= 0) continue;
      if (this.unitTypes[this.typeIdx[i]].isAir) continue;
      if (this.woundLive && this.horsDeCombat(i)) continue;
      if (this.prisoner[i] === 1) continue; // GH-18: a prisoner opens nothing for his side
      const dx = fx.sub(this.posX[i], cx) >> 8;
      if (dx > r || dx < -r) continue;
      const dy = fx.sub(this.posY[i], cy) >> 8;
      if (dy > r || dy < -r) continue;
      if (dx * dx + dy * dy <= gate.radiusSq) return true;
    }
    return false;
  }

  /**
   * GH-1438 E1: does anything stand in gate `g`? Any living entity of ANY side -- a soldier, an enemy, a
   * civilian, a man down -- whose position tile is one of the gate's tiles, unless it is not on that ground:
   * buried, carried, garrisoned, or an aircraft in the air (one settling onto the tile is not airborne, and does
   * stand there). The position tile only: a hull overlapping the gate from the next tile does not hold it (the
   * sim has no vehicle footprint). Not `stOccupants`, which is a garrison count.
   */
  private gateOccupied(g: number): boolean {
    const w = this.width;
    const minX = this.stMinX[g];
    const minY = this.stMinY[g];
    const maxX = this.stMaxX[g];
    const maxY = this.stMaxY[g];
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      const tx = this.posX[i] >> 16;
      const ty = this.posY[i] >> 16;
      if (tx < minX || tx > maxX || ty < minY || ty > maxY) continue;
      if (this.structureOfTile[ty * w + tx] !== g) continue;
      if (this.tunnelIn[i] >= 0 || this.carriedBy[i] >= 0 || this.garrisonedIn[i] >= 0 || this.isAirborne(i)) continue;
      return true;
    }
    return false;
  }

  /**
   * GH-1438 E1: block (`to` 1) or unblock (`to` 0) every tile of gate `g`, in one flip window, and repair the
   * cached fields: the path `addStructure` (`closed`) and `removeStructure` (`opened`) take. `structureOfTile`
   * keeps naming the gate either way: an open gate is still a structure that can be shot and brought down.
   */
  private flipGate(g: number, to: 0 | 1): void {
    const tiles = this.stTiles[g];
    this.beginFlips(tiles.length);
    let flipped = false;
    try {
      for (let k = 0; k < tiles.length; k++) {
        const t = tiles[k];
        const footWas = this.blocked[t];
        const vehWas = this.blockedVehicleMask[t];
        this.blocked[t] = to;
        // A boulder under the same tile does not stop being a boulder.
        this.syncVehicleTile(t);
        this.noteFlip(t, footWas, vehWas, this.footCost[t]);
      }
      flipped = true;
    } finally {
      // A throw inside the window must not leave `flipDepth` raised for the rest of the process.
      if (!flipped) this.abortFlips();
    }
    this.recomputeFields(to === 0 ? 'opened' : 'closed');
  }

  /**
   * Override which side structure `s` produces for (a mission placement's `side`, F4 Task 7).
   * Setup-only: written when the mission raises its structures, before the first tick, and
   * left out of hash(); Task 6's economyHash folds every line's side, so a client built with
   * a different override diverges there.
   */
  setStructureProducesFor(s: number, side: 0 | 1): void {
    if (s < 0 || s >= this.structureCount_) throw new Error(`no structure ${s}`);
    if (this.tickCount > 0) throw new Error('setStructureProducesFor is setup-only (before the first tick)');
    this.stProducesFor[s] = side;
  }

  /** The side structure `s` produces for: the placement's override, else its type's `producesFor` (-1 = none). */
  structureProducesFor(s: number): number {
    return this.stProducesFor[s];
  }

  /**
   * Field works (#277): set who owns structure `s` (-1 neutral, 0, 1). Setup-only, like
   * `setStructureProducesFor`. Unlike that column, the owner IS hashed (FW block): it decides
   * what the other side may shoot. An owner other than -1 sets `fwLive` (D1).
   */
  setStructureOwner(s: number, owner: number): void {
    if (s < 0 || s >= this.structureCount_) throw new Error(`no structure ${s}`);
    if (this.tickCount > 0) throw new Error('setStructureOwner is setup-only (before the first tick)');
    if (owner !== -1 && owner !== 0 && owner !== 1) throw new Error(`structure owner ${owner}, expected -1, 0 or 1`);
    this.stOwner[s] = owner;
    if (owner !== -1) this.fwLive = true;
  }

  /** Field works: true once `side` has seen owned structure `s` (the latch). */
  structureKnownTo(side: number, s: number): boolean {
    return this.stKnown[side * MAX_STRUCTURES + s] === 1;
  }

  // ---- GH-976: the set-up phase (clock, early bell, region clamp, weapons tight) ----

  /**
   * Begin a set-up phase, once, before tick 0 (GH-976). Until `untilTick` (or the early bell, both sides Ready plus
   * `SETUP_BELL_DELAY_TICKS`) a unit of side 0 or 1 may stand only on tiles whose region cell is its side, and every
   * weapon is held. Throws when `tickCount !== 0`, when called twice, on a region of the wrong length or a cell that is
   * not -1, 0 or 1, and when `untilTick` is not a positive integer. The region is copied.
   */
  beginSetup(spec: SetupSpec): void {
    if (this.tickCount !== 0) throw new Error('beginSetup is setup-only (before the first tick)');
    if (this.setupLive) throw new Error('beginSetup called twice');
    if (!Number.isInteger(spec.untilTick) || spec.untilTick <= 0) throw new Error(`beginSetup: untilTick ${String(spec.untilTick)} must be a positive integer`);
    if (spec.region.length !== this.width * this.height) {
      throw new Error(`beginSetup: region has ${spec.region.length} cells, the map has ${this.width * this.height}`);
    }
    for (let t = 0; t < spec.region.length; t++) {
      const c = spec.region[t];
      if (c !== -1 && c !== 0 && c !== 1) throw new Error(`beginSetup: region cell ${t} is ${c}, expected -1, 0 or 1`);
    }
    this.setupRegion.set(spec.region);
    this.setupUntil = spec.untilTick;
    this.readyMask = 0;
    this.setupLive = true;
  }

  /** True from `beginSetup` until the bell tick: weapons are held and the region clamp stands. */
  get setupActive(): boolean {
    return this.setupLive && this.tickCount < this.setupUntil;
  }

  /** The tick the bell rings (it moves earlier when both sides are Ready); -1 in a world with no set-up. */
  get setupBellTick(): number {
    return this.setupLive ? this.setupUntil : -1;
  }

  /** Whether `side` has pressed Ready (false in a world with no set-up, and for a side above 1). */
  setupReady(side: 0 | 1): boolean {
    return this.setupLive && (side === 0 || side === 1) && (this.readyMask & (1 << side)) !== 0;
  }

  /** The region cell of tile (tx, ty): 0 / 1 a side's, -1 the band, -2 when this world has no set-up (or off the map). */
  setupRegionAt(tx: number, ty: number): -2 | -1 | 0 | 1 {
    if (!this.setupLive || tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return -2;
    return this.setupRegion[ty * this.width + tx] as -1 | 0 | 1;
  }

  /** Pure read for the HUD chip: the set-up is on, the unit is walking, and its order's goal tile lies outside its
   *  region, so the clamp is what is holding it. False for a unit above side 1 (never clamped). */
  setupHeldAtLine(id: number): boolean {
    if (!this.setupActive || id < 0 || id >= this.count || this.alive[id] === 0 || this.moving[id] === 0) return false;
    const sd = this.side[id];
    if (sd > 1) return false;
    return !this.setupOwnTile(sd, this.goalX[id] >> 16, this.goalY[id] >> 16);
  }

  /** Whether tile (tx, ty) is on the map and in `side`'s region. A side above 1 is never clamped: always true. Read
   *  only inside a set-up. */
  private setupOwnTile(side: number, tx: number, ty: number): boolean {
    if (side > 1) return true;
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    return this.setupRegion[ty * this.width + tx] === side;
  }

  /**
   * GH-298 (officers S5): an officer's order. The officer is not in an `ids` array, so the prelude never sees him and
   * its containment rule is applied here by hand, as `callStrike` does: a dead or wounded officer, a type without the
   * order, or an id out of range changes nothing and says nothing; a buried, carried, garrisoned, pinned, spent or
   * cooling one changes nothing and emits `orderRefused` (command has to stand where it can be shot: the aura's own
   * rule, Q4, `stepUnitAuras`). So does one that reaches nobody it would change (`no_one`, the lead's ruling of
   * 22 Dec): no charge, no cooldown, no raised signature. An accepted order spends one charge and writes only its own
   * columns. The
   * targets are measured from the officer's centroid; each is the officer's side, on foot, up, not wounded and not in
   * a carrier.
   */
  private applyOfficerOrder(cmd: Extract<Command, { kind: 'rally' | 'assaultOrder' | 'digIn' }>): void {
    const o = cmd.officer;
    if (!(o >= 0 && o < this.count) || this.alive[o] === 0 || this.woundState[o] !== WOUND_NONE) return;
    const orders = this.unitTypes[this.typeIdx[o]].orders;
    if (orders === null) return;
    const ability: OfficerOrderAbility = cmd.kind === 'rally' ? 'rally' : cmd.kind === 'assaultOrder' ? 'assault_order' : 'dig_in';
    const order = cmd.kind === 'rally' ? orders.rally : cmd.kind === 'assaultOrder' ? orders.assault : orders.digIn;
    if (order === null) return;
    const slot = o * 2 + order.slot;
    const reason =
      this.tunnelIn[o] >= 0
        ? 'buried'
        : this.carriedBy[o] >= 0
          ? 'carried'
          : this.garrisonedIn[o] >= 0
            ? 'garrisoned'
            : this.pinned[o] === 1
              ? 'pinned'
              : this.ordCharges[slot] === 0
                ? 'no_charges'
                : this.tickCount < this.ordCooldown[slot]
                  ? 'cooling'
                  : null;
    if (reason !== null) {
      this.pendingEvents.push({ kind: 'orderRefused', tick: this.tickCount, entity: o, ability, reason });
      return;
    }
    if (!this.writeOfficerOrder(cmd, orders, o)) {
      this.pendingEvents.push({ kind: 'orderRefused', tick: this.tickCount, entity: o, ability, reason: 'no_one' });
      return;
    }
    this.ordCharges[slot]--;
    if (cmd.kind === 'rally' && orders.rally !== null) {
      this.ordCooldown[slot] = this.tickCount + orders.rally.cooldownTicks;
      // She stood up: her own signature is raised for a while (`sigMultFor`, `sigBoostOf`).
      if (orders.rally.selfSigTicks > 0) this.sigBoostUntil[o] = this.tickCount + orders.rally.selfSigTicks;
    }
  }

  /** GH-298 (officers S5): write an officer's order on the units it reaches. False when there is none, and then nothing
   *  was written; the officer's own price (charge, cooldown, signature) is the caller's. The officer is on foot himself, so
   *  an order may reach him: Dalia alone digs herself in. */
  private writeOfficerOrder(
    cmd: Extract<Command, { kind: 'rally' | 'assaultOrder' | 'digIn' }>,
    orders: NonNullable<UnitType['orders']>,
    o: number,
  ): boolean {
    const side = this.side[o];
    const ox = this.posX[o];
    const oy = this.posY[o];
    let reached = false;
    if (cmd.kind === 'assaultOrder') {
      const a = orders.assault;
      if (a === null) return false;
      for (const t of cmd.squads) {
        if (!(t >= 0 && t < this.count) || !this.orderReaches(t, side, ox, oy, a.radiusSq)) continue;
        reached = true;
        this.assaultUntil[t] = this.tickCount + a.durationTicks;
        this.recoverUntil[t] = this.tickCount + a.durationTicks + a.afterTicks;
      }
      return reached;
    }
    if (cmd.kind === 'rally') {
      const r = orders.rally;
      if (r === null) return false;
      for (let t = 0; t < this.count; t++) {
        if (this.pinned[t] === 0 && this.routed[t] === 0) continue;
        if (!this.unitTypes[this.typeIdx[t]].isSoft || !this.orderReaches(t, side, ox, oy, r.radiusSq)) continue;
        // One under UNPIN_AT: this tick's stepUpkeep decays it under the line, firing `unpinned` and, for a routed unit,
        // `rallied`. Fire landing this tick (stepCombat runs first) can pin it again: the rally is timing, not a shield.
        this.suppression[t] = fx.min(this.suppression[t], UNPIN_AT - 1);
        reached = true;
      }
      return reached;
    }
    const d = orders.digIn;
    if (d === null) return false;
    for (let t = 0; t < this.count; t++) {
      // A man on the move is not reached: this tick's stepUpkeep would wipe his scrape, so the order would change nothing.
      if (this.dugIn[t] !== 0 || this.garrisonedIn[t] >= 0 || this.moving[t] !== 0 || !this.orderReaches(t, side, ox, oy, d.radiusSq)) continue;
      // `dugIn` holds the scrape's cover cap from the order on, and `digSettle` the ticks still to stand: the unit is
      // dug in once the count reaches 0 (`dugCover`). Keeping the cap on the unit means no read has to find Dalia.
      this.dugIn[t] = d.coverCap;
      this.digSettle[t] = d.settleTicks;
      reached = true;
    }
    return reached;
  }

  /** GH-298 (officers S5): whether an officer's order on `side` from (ox, oy) reaches unit `t`: alive, the same side,
   *  on foot, up, not wounded or shed, in no carrier, and within the order's radius. */
  private orderReaches(t: number, side: number, ox: Fx, oy: Fx, radiusSq: Fx): boolean {
    if (this.alive[t] === 0 || this.side[t] !== side || this.tunnelIn[t] >= 0 || this.carriedBy[t] >= 0) return false;
    if (this.woundState[t] !== WOUND_NONE) return false;
    const type = this.unitTypes[this.typeIdx[t]];
    if (type.moveDomain !== DOMAIN_FOOT || type.isAir || type.isWounded) return false;
    return distSqFx(fx.sub(this.posX[t], ox), fx.sub(this.posY[t], oy)) <= radiusSq;
  }

  /** GH-298 (officers S5): tile cover `c` as unit `t` reads it: one level more once dug in, up to the scrape's cap. */
  private dugCover(t: number, c: number): number {
    const cap = this.dugIn[t];
    return cap !== 0 && this.digSettle[t] === 0 && c < cap ? c + 1 : c;
  }

  /** `setupReady`: set the side's bit, and with both set, ring no later than `SETUP_BELL_DELAY_TICKS` from now. */
  private applySetupReady(side: number): void {
    if (!this.setupActive || (side !== 0 && side !== 1)) return;
    const bit = 1 << side;
    if ((this.readyMask & bit) !== 0) return;
    this.readyMask |= bit;
    this.pendingEvents.push({ kind: 'setupReady', tick: this.tickCount, side });
    if (this.readyMask === 3) {
      const early = this.tickCount + SETUP_BELL_DELAY_TICKS;
      this.setupUntil = this.setupUntil < early ? this.setupUntil : early;
    }
  }

  /**
   * Give the set-up its kit (GH-976 WP3), once, after `beginSetup` and before tick 0. `kit[i]` is slot i of
   * `SETUP_KIT_PIECES` (up to three): the registered structure type it raises and how many a side may have standing.
   * `bans` are `[x, y, w, h]` tile rects no piece may touch (the flags' ground). The same allowance goes to both sides.
   * Throws when there is no set-up, after the first tick, on a second call, on an unknown structure type, an allowance
   * outside 0..255, or a malformed rect.
   */
  setSetupKit(kit: readonly { readonly structType: number; readonly allowance: number }[], bans: readonly (readonly [number, number, number, number])[]): void {
    if (!this.setupLive) throw new Error('setSetupKit needs beginSetup first');
    if (this.tickCount !== 0) throw new Error('setSetupKit is setup-only (before the first tick)');
    if (this.kitStructType[0] !== -1 || this.kitStructType[1] !== -1 || this.kitStructType[2] !== -1) throw new Error('setSetupKit called twice');
    if (kit.length > 3) throw new Error(`setSetupKit: ${kit.length} pieces, at most 3`);
    for (let i = 0; i < kit.length; i++) {
      const k = kit[i];
      if (!Number.isInteger(k.structType) || this.structureTypes[k.structType] === undefined) throw new Error(`setSetupKit: no structure type ${String(k.structType)}`);
      if (!Number.isInteger(k.allowance) || k.allowance < 0 || k.allowance > 255) throw new Error(`setSetupKit: allowance ${String(k.allowance)} outside 0..255`);
    }
    const flat: number[] = [];
    for (const r of bans) {
      for (let i = 0; i < 4; i++) {
        if (!Number.isInteger(r[i])) throw new Error('setSetupKit: a ban rect needs four integers');
      }
      if (r[2] < 0 || r[3] < 0) throw new Error('setSetupKit: a ban rect has a negative size');
      flat.push(r[0], r[1], r[2], r[3]);
    }
    for (let i = 0; i < kit.length; i++) {
      this.kitStructType[i] = kit[i].structType;
      this.kitLeft[i] = kit[i].allowance;
      this.kitLeft[3 + i] = kit[i].allowance;
    }
    this.kitBans = flat;
  }

  /** How many of kit slot `kit` side `side` may still place (0 for a bad side or slot, and in a world with no kit). */
  setupKitLeft(side: 0 | 1, kit: number): number {
    if ((side !== 0 && side !== 1) || !Number.isInteger(kit) || kit < 0 || kit >= 3) return 0;
    return this.kitLeft[side * 3 + kit];
  }

  /** The kit slot structure `s` was placed from, or -1 for a structure the kit did not place (or no such structure). */
  setupKitOf(s: number): number {
    if (!Number.isInteger(s) || s < 0 || s >= MAX_STRUCTURES) return -1;
    return this.stKit[s];
  }

  /** Pure (GH-976 WP3): why `side` may not place kit slot `kit` on integer tile (x, y) now, or null. The first failing rule:
   *  `not_setup`, `no_kit`, `placements_spent`, `outside_region`, `banned`, `occupied`, then the footprint rules of
   *  `placementReason` (`footprintRefusal`, 1 x 1), then `no_structure_slot`. A tile off the map has no region cell, so it
   *  reads `outside_region`. `occupied` is a body standing on the tile (any side), or an own moving ground unit whose goal
   *  or a queued waypoint is on it (GH-1079). */
  fortifyReason(side: 0 | 1, kit: number, x: number, y: number): FortifyRefusal | null {
    if (!this.setupActive) return 'not_setup';
    if ((side !== 0 && side !== 1) || !Number.isInteger(kit) || kit < 0 || kit >= 3 || this.kitStructType[kit] < 0 || this.kitLeft[side * 3 + kit] === 0) return 'no_kit';
    if (this.kitPlaced[side] >= SETUP_PLACEMENTS_PER_SIDE) return 'placements_spent';
    if (!Number.isInteger(x) || !Number.isInteger(y) || this.setupRegionAt(x, y) !== side) return 'outside_region';
    const bans = this.kitBans;
    for (let i = 0; i < bans.length; i += 4) {
      if (x >= bans[i] && x < bans[i] + bans[i + 2] && y >= bans[i + 1] && y < bans[i + 1] + bans[i + 3]) return 'banned';
    }
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.tunnelIn[i] >= 0 || this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.isAirborne(i)) continue;
      if (this.posX[i] >> 16 === x && this.posY[i] >> 16 === y) return 'occupied';
      // GH-1079: a tile an OWN ground unit is walking to is taken too: its goal and every queued waypoint. A goal is
      // snapped to open ground once, when the order is issued (`applyMove`), and nothing re-snaps it (`advanceLeg` copies
      // a waypoint as stored), so a piece on one parks the unit flush against the piece's face with `moving` 1 for the
      // rest of the match, its queue behind it. Own side only: on an enemy unit the refusal would tell the player where
      // that side's orders point. An aircraft in the air was skipped above (it flies over a piece); one settling onto
      // an LZ is not airborne, and its goal is where it will stand. The `moving` gate also skips a formation member away
      // on a call (`fmDuty` OUT): `finishLeg` stops it with `moving` 0 and its queue kept, so its waypoints are not read
      // here until it is sent home (`fmReturnHome` sets `moving` 1 again).
      if (this.side[i] !== side || this.moving[i] === 0) continue;
      if (this.goalX[i] >> 16 === x && this.goalY[i] >> 16 === y) return 'occupied';
      const base = i * MAX_WAYPOINTS;
      for (let k = 0; k < this.wpCount[i]; k++) {
        if (this.wpX[base + k] >> 16 === x && this.wpY[base + k] >> 16 === y) return 'occupied';
      }
    }
    const why = this.footprintRefusal(x, y, 1, 1);
    if (why !== null) return why;
    // Ids held by unstaked field-works sites need no counting here: `construct` is refused during set-up
    // (SETUP_REFUSED_KINDS) and a piece is placed only during it, so no site is ever pending (GH-1798).
    if (this.structureCount_ >= MAX_STRUCTURES) return 'no_structure_slot';
    return null;
  }

  /** Structure ids still free for a NEW structure (GH-1798): the table's room less one id held by every tile of a live
   *  field-works site not yet staked, since `tryStake` will spend one on each. A footprint work holds one until it stakes; a run
   *  (GH-73 B1) holds one for every unstaked tile, `siteLen - siteCursor`, less the cursor tile once it is staked. Ids are never
   *  reused (R0.10), so a stake-and-cancel cycle burns one for good, and without this the 257th `addStructure` threw out of the
   *  tick. Bounded by MAX_SITES; no allocation. */
  private structureSlotsFree(): number {
    let held = 0;
    for (let k = 0; k < MAX_SITES; k++) {
      if (this.siteAlive[k] === 1) held += this.siteLen[k] - this.siteCursor[k] - (this.siteStructure[k] >= 0 ? 1 : 0);
    }
    return MAX_STRUCTURES - this.structureCount_ - held;
  }

  /** `fortify`: place the piece if `fortifyReason` allows, and say which in an event. */
  private applyFortify(side: number, kit: number, x: number, y: number): void {
    const reason = side === 0 || side === 1 ? this.fortifyReason(side, kit, x, y) : 'no_kit';
    if (reason !== null) {
      this.pendingEvents.push({ kind: 'fortifyRefused', tick: this.tickCount, side, kit, x, y, reason });
      return;
    }
    const s = this.addStructure(this.kitStructType[kit], [y * this.width + x], { owner: side });
    this.kitLeft[side * 3 + kit]--;
    this.kitPlaced[side]++;
    this.stKit[s] = kit;
    this.pendingEvents.push({ kind: 'fortified', tick: this.tickCount, side: side as 0 | 1, kit, structure: s, x, y });
  }

  /** `unfortify`: take down the kit piece `side` placed on (x, y), if nobody is inside it, and refund its allowance. The
   *  placement count is not refunded (structure ids are never reused, R0.10). */
  private applyUnfortify(side: number, x: number, y: number): void {
    const refuse = (reason: 'not_setup' | 'no_piece' | 'occupied'): void => {
      this.pendingEvents.push({ kind: 'unfortifyRefused', tick: this.tickCount, side, x, y, reason });
    };
    if (!this.setupActive) return refuse('not_setup');
    const onMap = Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.width && y < this.height;
    const s = onMap ? this.structureOfTile[y * this.width + x] : -1;
    if (s < 0 || this.stAlive[s] === 0 || this.stKit[s] < 0 || this.stOwner[s] !== side) return refuse('no_piece');
    if (this.stOccupants[s] > 0) return refuse('occupied');
    const kit = this.stKit[s];
    this.removeStructure(s);
    this.kitLeft[side * 3 + kit]++;
    this.pendingEvents.push({ kind: 'unfortified', tick: this.tickCount, side: side as 0 | 1, kit, structure: s, x, y });
  }

  /** Whether unit `id` is an aircraft by TYPE (a helicopter or a drone), landed or not. `isAirborne` is the stricter, moment-
   *  to-moment question. False for an id that is not a unit. Read-only. */
  isAircraft(id: number): boolean {
    if (!Number.isInteger(id) || id < 0 || id >= this.count) return false;
    return this.unitTypes[this.typeIdx[id]].isAir;
  }

  /** GH-698: true once an air carrier type is registered, or (#706) an aircraft has
   *  been mobility-killed, and the air block is folded into hash() (Q-A). Read-only. */
  get airCarrierLive(): boolean {
    return this.airLive;
  }

  /**
   * GH-698, Q-C (lead 21 Oct): is unit `t` an AIR target right now? An air type is,
   * except while LANDING or LANDED -- a carrier settling onto an LZ is a ground target.
   * LIFTING stays air. A ground type never is, whatever its (unused) air column holds.
   * The one place the rule lives; the five targeting readers (engageable, stepKamikaze, focusInReach, focusHurts, couldEngage) ask it.
   */
  isAirborne(t: number): boolean {
    if (!this.unitTypes[this.typeIdx[t]].isAir) return false;
    const s = this.airState[t];
    return s !== AIR_LANDING && s !== AIR_LANDED;
  }

  /** GH-707: true once a wound-related unit or structure type is registered and the wound
   *  block is folded into hash(). Read-only. */
  get woundsLive(): boolean {
    return this.woundLive;
  }

  /** GH-707: is `id` a man down -- a `wounded`-role body, or a unit downed in place (the
   *  civilians)? Always false in a world with no wound content (`woundLive`), so a caller's
   *  skip costs that world nothing. The lead's rules of 22 Oct read it: a man down holds and
   *  contests no ground, and spotting him is not a new identification. Read-only. */
  isDown(id: number): boolean {
    return this.woundLive && this.horsDeCombat(id);
  }

  /** GH-18 (design GH-2794 §3): turn surrender on for this world. From here a routed side-1 foot unit can give
   *  himself up, and the surrender columns fold into hash() whether or not anyone ever does, so a world that calls
   *  this changes its hash from the next `hash()`. Every unit starts quiet: the fill covers every slot up to
   *  capacity, so a unit spawned later starts quiet too (ids are never reused). Idempotent: a second call changes
   *  nothing (it must not restart the quiet clocks). */
  enableSurrender(): void {
    if (this.surrenderLive) return;
    this.surrenderLive = true;
    this.lastHostileTick.fill(-SURRENDER_QUIET_TICKS);
  }

  /** GH-18: true once `enableSurrender()` has run. Read-only. */
  get surrenderEnabled(): boolean {
    return this.surrenderLive;
  }

  /** GH-18 (Q4): `id` never surrenders, whatever happens to him. Callable before or after `enableSurrender()`. */
  exemptFromSurrender(id: number): void {
    if (id >= 0 && id < this.count) this.surrenderExempt[id] = 1;
  }

  /** GH-18: is `id` a prisoner? True on the board, and still true if he was then killed (`alive` 0), so a reader of his
   *  `destroyed` event can tell; false once he has been sent to the rear (`wasSentToRear`). Read-only. */
  isPrisoner(id: number): boolean {
    return id >= 0 && id < this.count && this.prisoner[id] === 1;
  }

  /** GH-18: was `id` sent to the rear as a prisoner? Read-only. */
  wasSentToRear(id: number): boolean {
    return id >= 0 && id < this.count && this.rearSent[id] === 1;
  }

  /** GH-18 (§3.2): is `id` out of the fight -- a man down (`isDown`) or a prisoner? The question every reader asks
   *  that wants to know whether a man holds or contests anything. `isDown` keeps its own meaning. Read-only. */
  outOfFight(id: number): boolean {
    return this.isDown(id) || (id >= 0 && id < this.count && this.prisoner[id] === 1);
  }

  /** Field works: true once the FW state block is folded into hash() (D1). Read-only. */
  get fieldWorksLive(): boolean {
    return this.fwLive;
  }

  /** GH-298 (officers S3): true once an officer has spawned and the officer block is folded into hash(). Read-only. */
  get officersLive(): boolean {
    return this.officerLive;
  }

  /** GH-298 (officers S5): an officer's order as the HUD reads it: charges left and the tick it is ready again (0 for
   *  an order with no cooldown), or null when the unit's type does not carry `ability`. Read only. */
  officerOrderOf(id: number, ability: OfficerOrderAbility): { charges: number; readyTick: number } | null {
    if (!(id >= 0 && id < this.count)) return null;
    const orders = this.unitTypes[this.typeIdx[id]].orders;
    const order = orders === null ? null : ability === 'rally' ? orders.rally : ability === 'assault_order' ? orders.assault : orders.digIn;
    if (order === null) return null;
    const slot = id * 2 + order.slot;
    return { charges: this.ordCharges[slot], readyTick: this.ordCooldown[slot] };
  }

  /** GH-298 (officers S5): unit `t` is dug in (the order's settle is done and it has not moved since). Read only. */
  isDugIn(t: number): boolean {
    return this.dugIn[t] !== 0 && this.digSettle[t] === 0;
  }

  /** GH-298 (officers S5): ticks of dig-in settle left on unit `t` (0 when not digging). Read only. */
  digSettleOf(t: number): number {
    return this.digSettle[t];
  }

  /** GH-298 (officers S5): the tick unit `t`'s assault window ends, and the tick its after-cost ends (0 = never
   *  ordered). Read only. */
  assaultWindowOf(t: number): { until: number; recoverUntil: number } {
    return { until: this.assaultUntil[t], recoverUntil: this.recoverUntil[t] };
  }

  /** GH-298 (officers S4's scratch, declared in S3): the lowest flagged shooter on `t` last tick, 0x7fffffff for none.
   *  Debug and test read only. Filled by fillFirstEngager at the head of stepCombat while `officerLive`; between ticks
   *  it holds what the last tick's selectTarget read. */
  firstEngagerOf(t: number): number {
    return this.firstEngager[t];
  }

  // ------------------------------------------------------------- field works
  // Construction (#277 Task 4, spec §1). A `construct` command writes a site
  // row; the first builder to arrive STAKES it (Q4: the footprint blocks only
  // then, as a structure at progress 0); up to MAX_BUILDERS builders, lowest id
  // first, add progress each tick; at ONE it is complete and the row is free.
  // No random numbers anywhere in it: every choice goes by lowest id or by a
  // fixed scan order (invariant 3).

  /**
   * Why a `structType` footprint with its top-left tile at (tx, ty) cannot be
   * raised, or null when it can. Pure: it writes nothing but its own scratch.
   * The first failing rule, in the spec's order:
   * 1. inside the map ('off_map'); no tile blocked -- building, ridge, wall
   *    ('blocked'); no tile a boulder field or ditch ('no_footing');
   * 2. every tile on one elevation level ('not_level', Q6);
   * 3. no tile under a live structure or a PENDING site ('overlap');
   * 4. no seal: the footprint must not split the open ground ('seals_passage', Q5). A run is asked the anchor seal in its
   *    place, and whether it would shut one of `side`'s own ground units in (`shutsIn`, GH-2957).
   * Roads, groves and knolls are open ground and allowed; a tunnel is not a
   * rule (refusing over an unidentified route would leak it), and neither is a
   * unit of another side, for the same reason. `side` is read by `shutsIn`
   * alone: a site blocks the ground for everyone whoever owns it.
   */
  placementReason(structType: number, tx: number, ty: number, side: number, dir?: number, len?: number): PlacementRefusal | null {
    const type = this.structureTypes[structType];
    if (type === undefined || type.buildable === null) throw new Error(`structure type ${structType} is not buildable`);
    const b = type.buildable;
    if (!b.run) {
      if (dir !== undefined || len !== undefined) throw new Error(`structure type ${type.id} is not a run type: no dir or len`);
      const why = this.footprintRefusal(tx, ty, b.fw, b.fh);
      if (why !== null) return why;
      // GH-73 (B1): once a run is live, a footprint work may not close the VEHICLE map between two anchors either (GH-66 Q8),
      // so a 2x2 dropped into the last gap of a berm line is refused. Before any run, the local rule above is the whole test.
      // GH-2957: nor may it close a line's last gap on an own vehicle.
      if (this.runLive && (this.anchorsSeal(tx, ty, b.fw, b.fh, false) || this.shutsIn(side, tx, ty, b.fw, b.fh, false, true))) return 'seals_passage';
      return null;
    }
    // GH-73 (B1), a run (design §2.1): every tile, in run order, passes the footprint rules at 1x1 but the local seal, which
    // is wrong for a line; then the run as a whole passes the anchor seal on the vehicle mask, and on the foot mask too for a
    // type that stops men (`blocks: all`).
    const d = dir ?? 0;
    const n = len ?? 1;
    if (!validRun(d, n)) throw new Error(`run of ${type.id}: dir ${d} len ${n}, expected dir 0..3 and len 1..${MAX_RUN_TILES}`);
    const dx = runDx(d);
    const dy = runDy(d);
    for (let k = 0; k < n; k++) {
      const why = this.footprintRefusal(tx + dx * k, ty + dy * k, 1, 1, false);
      if (why !== null) return why;
    }
    const x0 = dx < 0 ? tx - (n - 1) : tx;
    const y0 = dy < 0 ? ty - (n - 1) : ty;
    const rw = dx !== 0 ? n : 1;
    const rh = dy !== 0 ? n : 1;
    if (this.anchorsSeal(x0, y0, rw, rh, !type.barrierWheeled)) return 'seals_passage';
    if (this.shutsIn(side, x0, y0, rw, rh, !type.barrierWheeled, true)) return 'seals_passage';
    return null;
  }

  /**
   * The footprint rules of `placementReason` for any footprint (GH-976: `fortify` asks it with 1 x 1, a kit piece having no
   * `buildable` block). Pure, and the same rules in the same order as above: 'off_map', 'blocked', 'no_footing',
   * 'not_level', 'overlap', 'seals_passage'.
   */
  private footprintRefusal(tx: number, ty: number, fw: number, fh: number, localSeal = true): PlacementRefusal | null {
    const w = this.width;
    if (tx < 0 || ty < 0 || tx + fw > w || ty + fh > this.height) return 'off_map';
    for (let y = ty; y < ty + fh; y++) {
      for (let x = tx; x < tx + fw; x++) if (this.blocked[y * w + x] !== 0) return 'blocked';
    }
    for (let y = ty; y < ty + fh; y++) {
      for (let x = tx; x < tx + fw; x++) if (this.boulder[y * w + x] !== 0) return 'no_footing';
    }
    const level = this.elevation[ty * w + tx];
    for (let y = ty; y < ty + fh; y++) {
      for (let x = tx; x < tx + fw; x++) if (this.elevation[y * w + x] !== level) return 'not_level';
    }
    for (let y = ty; y < ty + fh; y++) {
      for (let x = tx; x < tx + fw; x++) {
        const s = this.structureOfTile[y * w + x];
        if (s >= 0 && this.stAlive[s] === 1) return 'overlap';
        if (this.pendingSiteAt(x, y) >= 0) return 'overlap';
      }
    }
    if (localSeal && this.footprintSeals(tx, ty, fw, fh)) return 'seals_passage';
    return null;
  }

  /** True when `id` added construction progress on the last tick: the
   *  render's `work` clip. A read of unhashed scratch (invariant 4). */
  isConstructing(id: number): boolean {
    const t = this.constructedAt[id];
    return t >= 0 && t === this.tickCount - 1;
  }

  /** The live site holding tile (x, y) NOT yet staked, or -1. A staked tile is a structure, already in `blocked` and
   *  `structureOfTile`. A run (GH-73 B1) holds its unstaked tiles from the cursor on (past it, once the cursor tile is
   *  staked) for its whole life: skipping a run once its first tile stakes would drop the rest from the overlap check and
   *  the seal. */
  private pendingSiteAt(x: number, y: number): number {
    for (let k = 0; k < MAX_SITES; k++) {
      if (this.siteAlive[k] === 0) continue;
      const b = this.structureTypes[this.siteType[k]].buildable;
      if (b === null) continue;
      if (b.run) {
        const dx = runDx(this.siteDir[k]);
        const dy = runDy(this.siteDir[k]);
        let i: number;
        if (dx !== 0) {
          if (y !== this.siteY[k]) continue;
          i = (x - this.siteX[k]) * dx;
        } else {
          if (x !== this.siteX[k]) continue;
          i = (y - this.siteY[k]) * dy;
        }
        const first = this.siteCursor[k] + (this.siteStructure[k] >= 0 ? 1 : 0);
        if (i >= first && i < this.siteLen[k]) return k;
        continue;
      }
      if (this.siteStructure[k] >= 0) continue;
      const sx = this.siteX[k];
      const sy = this.siteY[k];
      if (x >= sx && x < sx + b.fw && y >= sy && y < sy + b.fh) return k;
    }
    return -1;
  }

  /**
   * Rule 4, the seal (Q5). The foot mask's open ground, with every pending
   * site counted as blocked, and the candidate footprint added: flood from one
   * open 4-neighbour of the footprint and refuse if any other open 4-neighbour
   * goes unreached. That is the plan's two-labelling test in one flood: the
   * footprint is open ground and 4-connected in itself, so before it is added
   * every open 4-neighbour of it is in ONE component, and the footprint splits
   * that component exactly when the flood cannot reach them all around it.
   * Allocates nothing: `sealQueue` and `sealStamp` are preallocated scratch,
   * never hashed.
   */
  private footprintSeals(tx: number, ty: number, fw: number, fh: number): boolean {
    const w = this.width;
    const h = this.height;
    this.clearSeal();
    const gen = ++this.sealGen;
    const stamp = this.sealStamp;
    const queue = this.sealQueue;
    // Count the open 4-neighbours (no corners: a footprint cannot be passed
    // diagonally through its corner on a 4-connected flood).
    let need = 0;
    let start = -1;
    for (let y = ty - 1; y <= ty + fh; y++) {
      if (y < 0 || y >= h) continue;
      for (let x = tx - 1; x <= tx + fw; x++) {
        if (x < 0 || x >= w) continue;
        if (!this.isFootprintNeighbour(x, y, tx, ty, fw, fh)) continue;
        if (!this.sealOpen(x, y, tx, ty, fw, fh)) continue;
        need++;
        if (start < 0) start = y * w + x;
      }
    }
    if (need <= 1) return false;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    stamp[start] = gen;
    let reached = 0;
    while (head < tail) {
      const c = queue[head++];
      const cx = c % w;
      const cy = (c - cx) / w;
      if (this.isFootprintNeighbour(cx, cy, tx, ty, fw, fh)) {
        reached++;
        if (reached === need) return false;
      }
      for (let dir = 0; dir < 4; dir++) {
        const nx = dir === 0 ? cx + 1 : dir === 1 ? cx - 1 : cx;
        const ny = dir === 2 ? cy + 1 : dir === 3 ? cy - 1 : cy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nc = ny * w + nx;
        if (stamp[nc] === gen) continue;
        if (!this.sealOpen(nx, ny, tx, ty, fw, fh)) continue;
        stamp[nc] = gen;
        queue[tail++] = nc;
      }
    }
    return true;
  }

  /**
   * GH-73 (B1): register the mission's seal anchors (design §2.3), once, before the first tick: the runtime's start passes
   * `player_start`, every wave's `from` marker, `supply_entry`, each objective zone's centre tile and each production line's
   * exit. Each is snapped to the nearest open tile of each mask (`snapOpenTile`); a mask with none holds -1 for it and the
   * registration is counted in `sealAnchorSkipped`. Replaces any held. Throws on a tile off the map, past MAX_SEAL_ANCHORS, or
   * after the first tick (a mid-mission anchor is `addSealAnchor`'s).
   */
  setSealAnchors(tiles: readonly (readonly number[])[]): void {
    if (this.tickCount > 0) throw new Error('setSealAnchors is setup-only (before the first tick)');
    this.sealAnchorCount = 0;
    this.sealAnchorSkipped = 0;
    this.sealAnchorTile.fill(-1);
    for (const t of tiles) this.addSealAnchor(t[0], t[1]);
  }

  /** GH-73 (B1): one more seal anchor, at any tick (a production work's line exit, `MissionRuntime.appendLine`). Snapped as
   *  `setSealAnchors` snaps. An anchor open on neither mask is counted and not kept. */
  addSealAnchor(x: number, y: number): void {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= this.width || y >= this.height) {
      throw new Error(`seal anchor (${x},${y}) is not a tile of this map`);
    }
    if (this.sealAnchorCount >= MAX_SEAL_ANCHORS) throw new Error(`more than ${MAX_SEAL_ANCHORS} seal anchors`);
    const foot = this.snapAnchor(x, y, this.blocked);
    const veh = this.snapAnchor(x, y, this.blockedVehicleMask);
    if (foot < 0 || veh < 0) this.sealAnchorSkipped++;
    if (foot < 0 && veh < 0) return;
    const k = this.sealAnchorCount++;
    this.sealAnchorTile[2 * k] = foot;
    this.sealAnchorTile[2 * k + 1] = veh;
  }

  /** GH-73 (B1): the seal anchors as the sim holds them, snapped (tile indices, -1 where a mask had no open tile), and how
   *  many registrations had no open tile on a mask. Read-only copies, for tests and tools. */
  get sealAnchors(): { foot: number[]; vehicle: number[]; skipped: number } {
    const n = this.sealAnchorCount;
    const foot: number[] = [];
    const vehicle: number[] = [];
    for (let k = 0; k < n; k++) {
      foot.push(this.sealAnchorTile[2 * k]);
      vehicle.push(this.sealAnchorTile[2 * k + 1]);
    }
    return { foot, vehicle, skipped: this.sealAnchorSkipped };
  }

  /** The tile `snapOpenTile` finds for (x, y) on `mask`, or -1 when the whole mask is closed. */
  private snapAnchor(x: number, y: number, mask: Uint8Array): number {
    this.snapOpenTile(x, y, mask);
    const t = this.snapY * this.width + this.snapX;
    return mask[t] === 0 ? t : -1;
  }

  /** One word for the anchor table: its count, its skip count and every snapped tile, in order. Folded behind `runLive`. */
  private sealAnchorDigest(): number {
    let d = hashWord(HASH_SEED, this.sealAnchorCount);
    d = hashWord(d, this.sealAnchorSkipped);
    for (let k = 0; k < this.sealAnchorCount; k++) {
      d = hashWord(d, this.sealAnchorTile[2 * k]);
      d = hashWord(d, this.sealAnchorTile[2 * k + 1]);
    }
    return d;
  }

  /**
   * GH-73 (B1), the anchor seal (design §2.3): would the rectangle (rx, ry, rw x rh), with every live run's unstaked tiles,
   * cut two seal anchors apart that are joined now? Asked on the vehicle mask always (every barrier stops wheels), and on the
   * foot mask too when `foot` (a candidate that stops men). An empty rectangle (rw 0) asks it of the live runs alone: the
   * re-check a run makes at each stake, since a second run may close the last road after the first was accepted. A world with
   * fewer than two anchors never seals. Scratch only (`sealBar`, `sealStamp`, `anchorBefore`/`anchorAfter`); no allocation.
   */
  private anchorsSeal(rx: number, ry: number, rw: number, rh: number, foot: boolean): boolean {
    if (this.sealAnchorCount < 2) return false;
    if (foot && this.anchorsSealOn(this.blocked, 0, rx, ry, rw, rh, true)) return true;
    return this.anchorsSealOn(this.blockedVehicleMask, 1, rx, ry, rw, rh, false);
  }

  /**
   * GH-73 (B3): EVERY pair of seal anchors a works placement of `structType` at (tx, ty) (a run: `dir` and `len`) would cut
   * apart, as `[earlier, later]` indices in registration order, ascending by `later` then `earlier`, on the first mask that
   * seals (the foot mask first, as `anchorsSeal` asks), or null when it cuts none: what `placementReason`'s anchor rule asked,
   * put so the app can say which kind of ground it would wall off. Every pair, not the first, because the first is nearly
   * always the start's (it registers first) and may be only the enemy's approach. The local seal of a footprint work names no
   * anchor, so it answers null. Pure: it writes nothing but the seal's own scratch, as `placementReason` does; it allocates
   * its answer, so it is for the app's hover, never the tick.
   */
  sealCutPairs(structType: number, tx: number, ty: number, dir?: number, len?: number): readonly (readonly [number, number])[] | null {
    const type = this.structureTypes[structType];
    if (type === undefined || type.buildable === null || this.sealAnchorCount < 2) return null;
    const b = type.buildable;
    let rx = tx;
    let ry = ty;
    let rw = b.fw;
    let rh = b.fh;
    let foot = false;
    if (!b.run) {
      if (!this.runLive) return null;
    } else {
      const d = dir ?? 0;
      const n = len ?? 1;
      if (!validRun(d, n)) return null;
      const dx = runDx(d);
      const dy = runDy(d);
      rx = dx < 0 ? tx - (n - 1) : tx;
      ry = dy < 0 ? ty - (n - 1) : ty;
      rw = dx !== 0 ? n : 1;
      rh = dy !== 0 ? n : 1;
      foot = !type.barrierWheeled;
    }
    if (foot && this.anchorsSealOn(this.blocked, 0, rx, ry, rw, rh, true)) return this.brokenPairs();
    if (this.anchorsSealOn(this.blockedVehicleMask, 1, rx, ry, rw, rh, false)) return this.brokenPairs();
    return null;
  }

  /** Every anchor pair `anchorBefore` joins and `anchorAfter` does not, as the last `anchorsSealOn` left them. */
  private brokenPairs(): [number, number][] {
    const out: [number, number][] = [];
    for (let a = 1; a < this.sealAnchorCount; a++) {
      const la = this.anchorBefore[a];
      if (la < 0) continue;
      for (let b = 0; b < a; b++) {
        if (this.anchorBefore[b] !== la) continue;
        if (this.anchorAfter[a] < 0 || this.anchorAfter[a] !== this.anchorAfter[b]) out.push([b, a]);
      }
    }
    return out;
  }

  /** One mask of `anchorsSeal`: label the anchors' components as the map stands, then again with the candidate and the live
   *  runs' unstaked tiles barred (on the foot mask, only runs whose type stops men), and say whether two anchors that shared
   *  a component no longer do. Comparing each anchor with the FIRST anchor of its old component is enough: all of them must
   *  still share one. */
  private anchorsSealOn(mask: Uint8Array, slot: 0 | 1, rx: number, ry: number, rw: number, rh: number, foot: boolean): boolean {
    this.clearSeal();
    this.labelAnchors(mask, slot, this.anchorBefore);
    this.markSealBar(rx, ry, rw, rh, foot);
    this.labelAnchors(mask, slot, this.anchorAfter);
    const n = this.sealAnchorCount;
    for (let a = 1; a < n; a++) {
      const la = this.anchorBefore[a];
      if (la < 0) continue;
      for (let b = 0; b < a; b++) {
        if (this.anchorBefore[b] !== la) continue;
        if (this.anchorAfter[a] < 0 || this.anchorAfter[a] !== this.anchorAfter[b]) return true;
        break;
      }
    }
    return false;
  }

  /**
   * GH-2957: would the rectangle (rx, ry, rw x rh) shut one of `side`'s own ground units in? `fortify` refuses any piece that
   * splits the open ground; a run is laid across open ground on purpose, so it is asked only of the units standing there, each
   * on the mask it moves on: men when the candidate stops them (`foot`), vehicles always. `pending` counts the live sites'
   * unstaked tiles as blocked too (the question at placement); at a stake only the tile going up is asked, so a line is laid
   * up to the tile that would close it. A unit ON the rectangle is not shut in: it is put out beside it (`siteApproachTile`).
   * No unit of another side is read, so a refusal tells nobody of one. Scratch only; no allocation.
   */
  private shutsIn(side: number, rx: number, ry: number, rw: number, rh: number, foot: boolean, pending: boolean): boolean {
    if (foot && this.shutsInOn(side, DOMAIN_FOOT, rx, ry, rw, rh, pending)) return true;
    return this.shutsInOn(side, DOMAIN_VEHICLE, rx, ry, rw, rh, pending);
  }

  private shutsInOn(side: number, domain: number, rx: number, ry: number, rw: number, rh: number, pending: boolean): boolean {
    let any = false;
    for (let i = 0; i < this.count && !any; i++) any = this.shutInCounts(i, side, domain);
    if (!any) return false; // no flood for a side with no such unit
    const foot = domain === DOMAIN_FOOT;
    this.clearSeal();
    if (pending) this.markSealBar(rx, ry, rw, rh, foot);
    else this.markSealRect(rx, ry, rw, rh);
    const cut = this.cutPieces(domain, rx, ry, rw, rh);
    let shut = false;
    for (let i = 0; i < this.count && cut && !shut; i++) {
      if (!this.shutInCounts(i, side, domain)) continue;
      const h = this.garrisonedIn[i];
      const t = h >= 0 ? this.exitTileIndex(h, true) : (this.posY[i] >> 16) * this.width + (this.posX[i] >> 16);
      shut = t >= 0 && this.cutVerdict(t) === 1;
    }
    return shut;
  }

  /** `shutsIn` asks of unit `i`: alive, of this side and domain, on the ground or in a house (it comes out on the house's exit
   *  tile). Not of men aboard a carrier, which is asked for itself, nor below ground, where the route has two ends. */
  private shutInCounts(i: number, side: number, domain: number): boolean {
    return this.side[i] === side && this.alive[i] === 1 && this.carriedBy[i] < 0 && this.tunnelIn[i] < 0 && this.domainOf(i) === domain;
  }

  /**
   * GH-2957: the pieces the open ground around the rectangle falls into once it is closed (it, and whatever else counts, is
   * barred in `sealBar` or blocked already), each flooded once and so stamped 1, 2 and on, the caller having cleared the
   * scratch. True when one is shut in. Shut in: where two or more seal anchors stood on that ground, a
   * piece left with none (the anchor seal has already refused a line that parts them); with fewer (a versus room has none),
   * a piece smaller than half of it, the rectangle's own tiles counted, unless it is the only one: it was parted from nothing.
   * `anchorBefore` and `anchorAfter` are the scratch: a piece's size, then its verdict.
   */
  private cutPieces(domain: number, rx: number, ry: number, rw: number, rh: number): boolean {
    const w = this.width;
    const mask = this.maskFor(domain);
    const slot = domain === DOMAIN_VEHICLE ? 1 : 0;
    const size = this.anchorBefore;
    const held = this.anchorAfter;
    const stamp = this.sealStamp;
    let count = 0;
    let total = rw * rh;
    let anchors = 0;
    for (let y = ry - 1; y <= ry + rh; y++) {
      if (y < 0 || y >= this.height) continue;
      for (let x = rx - 1; x <= rx + rw; x++) {
        if (x < 0 || x >= w || !this.isFootprintNeighbour(x, y, rx, ry, rw, rh)) continue;
        const t = y * w + x;
        if (mask[t] !== 0 || this.sealBar[t] !== 0 || stamp[t] !== 0) continue;
        const n = this.floodSeal(mask, t);
        let on = 0;
        for (let a = 0; a < this.sealAnchorCount; a++) {
          const u = this.sealAnchorTile[2 * a + slot];
          if (u >= 0 && stamp[u] === this.sealGen) on++;
        }
        size[count] = n;
        held[count] = on;
        total += n;
        anchors += on;
        count++;
      }
    }
    let shut = false;
    for (let p = 0; p < count; p++) {
      held[p] = (anchors >= 2 ? held[p] === 0 : count > 1 && 2 * size[p] < total) ? 1 : 0;
      if (held[p] === 1) shut = true;
    }
    return shut;
  }

  /** Tile `t` in the last `cutPieces`: 1 in a piece shut in, 0 in one that is not, -1 in none. */
  private cutVerdict(t: number): number {
    const p = this.sealStamp[t];
    return p > 0 ? this.anchorAfter[p - 1] : -1;
  }

  /** Bar a rectangle in `sealBar`, clipped to the map. */
  private markSealRect(rx: number, ry: number, rw: number, rh: number): void {
    const w = this.width;
    for (let y = ry; y < ry + rh; y++) {
      if (y < 0 || y >= this.height) continue;
      for (let x = rx; x < rx + rw; x++) if (x >= 0 && x < w) this.sealBar[y * w + x] = 1;
    }
  }

  /** Bar in `sealBar` the candidate rectangle (clipped to the map), every live run's unstaked tiles (when
   *  `foot`, only a run whose type stops men) and every unstaked footprint work's tiles: a pending 2x2 will block both masks
   *  when it stakes, and it never asks the seal again then. */
  private markSealBar(rx: number, ry: number, rw: number, rh: number, foot: boolean): void {
    const w = this.width;
    this.markSealRect(rx, ry, rw, rh);
    for (let k = 0; k < MAX_SITES; k++) {
      if (this.siteAlive[k] === 0) continue;
      const type = this.structureTypes[this.siteType[k]];
      if (type.buildable === null) continue;
      if (!type.buildable.run) {
        if (this.siteStructure[k] >= 0) continue;
        const fb = type.buildable;
        for (let y = this.siteY[k]; y < this.siteY[k] + fb.fh; y++) for (let x = this.siteX[k]; x < this.siteX[k] + fb.fw; x++) this.sealBar[y * w + x] = 1;
        continue;
      }
      if (foot && type.barrierWheeled) continue;
      const dx = runDx(this.siteDir[k]);
      const dy = runDy(this.siteDir[k]);
      for (let i = this.siteCursor[k] + (this.siteStructure[k] >= 0 ? 1 : 0); i < this.siteLen[k]; i++) {
        this.sealBar[(this.siteY[k] + dy * i) * w + this.siteX[k] + dx * i] = 1;
      }
    }
  }

  /** Into `out`: each live anchor's component on `mask` (its `slot`: 0 the foot tile, 1 the vehicle tile) less the `sealBar`
   *  tiles, as the generation of the flood that reached it, or -1 for an anchor on a closed tile. One flood per component
   *  holding an anchor. */
  private labelAnchors(mask: Uint8Array, slot: 0 | 1, out: Int32Array): void {
    const n = this.sealAnchorCount;
    const anchors = this.sealAnchorTile;
    for (let a = 0; a < n; a++) out[a] = -1;
    const stamp = this.sealStamp;
    for (let a = 0; a < n; a++) {
      if (out[a] >= 0) continue;
      const t = anchors[2 * a + slot];
      if (t < 0 || mask[t] !== 0 || this.sealBar[t] !== 0) continue;
      this.floodSeal(mask, t);
      const gen = this.sealGen;
      for (let b = a; b < n; b++) {
        const u = anchors[2 * b + slot];
        if (out[b] < 0 && u >= 0 && stamp[u] === gen) out[b] = gen;
      }
    }
  }

  /** The seal's scratch cleared: each question that floods starts here, so it reads nothing an earlier one, or a restore, left. */
  private clearSeal(): void {
    this.sealBar.fill(0);
    this.sealStamp.fill(0);
    this.sealGen = 0;
  }

  /** Flood the 4-connected open ground (`mask` 0, `sealBar` 0) from tile `start`, stamping it with a fresh `sealGen`. Returns how many tiles it reached. */
  private floodSeal(mask: Uint8Array, start: number): number {
    const gen = ++this.sealGen;
    const w = this.width;
    const h = this.height;
    const stamp = this.sealStamp;
    const queue = this.sealQueue;
    const bar = this.sealBar;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    stamp[start] = gen;
    while (head < tail) {
      const c = queue[head++];
      const cx = c % w;
      const cy = (c - cx) / w;
      for (let dir = 0; dir < 4; dir++) {
        const nx = dir === 0 ? cx + 1 : dir === 1 ? cx - 1 : cx;
        const ny = dir === 2 ? cy + 1 : dir === 3 ? cy - 1 : cy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nc = ny * w + nx;
        if (stamp[nc] === gen || mask[nc] !== 0 || bar[nc] !== 0) continue;
        stamp[nc] = gen;
        queue[tail++] = nc;
      }
    }
    return tail;
  }

  /** Tile (x, y) shares an edge with the footprint and is not in it. */
  private isFootprintNeighbour(x: number, y: number, tx: number, ty: number, fw: number, fh: number): boolean {
    const inX = x >= tx && x < tx + fw;
    const inY = y >= ty && y < ty + fh;
    return (inX && (y === ty - 1 || y === ty + fh)) || (inY && (x === tx - 1 || x === tx + fw));
  }

  /** Open for the seal flood: foot-passable, not in the candidate footprint,
   *  not under a pending site. */
  private sealOpen(x: number, y: number, tx: number, ty: number, fw: number, fh: number): boolean {
    if (this.blocked[y * this.width + x] !== 0) return false;
    if (x >= tx && x < tx + fw && y >= ty && y < ty + fh) return false;
    return this.pendingSiteAt(x, y) < 0;
  }

  /** A `construct` command (see the Command doc). */
  private applyConstruct(ids: readonly number[], structType: number, x: number, y: number, dir?: number, len?: number): void {
    const type = this.structureTypes[structType];
    // A malformed command (no such type, or one that cannot be built) is not
    // a placement refusal and has nothing to refund: the runtime never sends it.
    if (type === undefined || type.buildable === null) return;
    // GH-73 (B1): `dir` and `len` are a run type's alone, in range; anything else is malformed in the same way.
    const run = type.buildable.run;
    if (!run && (dir !== undefined || len !== undefined)) return;
    const d = dir ?? 0;
    const n = len ?? 1;
    if (run && !validRun(d, n)) return;
    // A run's events carry its shape, so the runtime can tell two runs from one origin apart; a footprint work's never do.
    const shape = run ? { dir: d, len: n } : {};
    // The site is the side of the LOWEST qualifying id; ids of another side
    // are ignored (an order is single-side by construction anyway).
    let lead = -1;
    for (const id of ids) {
      if (!this.canTakeConstruct(id, structType)) continue;
      if (lead < 0 || id < lead) lead = id;
    }
    if (lead < 0) {
      this.pendingEvents.push({ kind: 'constructRefused', tick: this.tickCount, structType, x, y, reason: 'no_builder', ...shape });
      return;
    }
    const side = this.side[lead];
    // The same type at the same origin for the same side is that site: join it. A run must also name the same direction
    // and length, or a second run from one origin would join the first, uncharged (GH-73 B1).
    let site = -1;
    let joined = true;
    for (let k = 0; k < MAX_SITES; k++) {
      if (this.siteAlive[k] === 1 && this.siteType[k] === structType && this.siteX[k] === x && this.siteY[k] === y && this.siteSide[k] === side &&
          (!run || (this.siteDir[k] === d && this.siteLen[k] === n))) {
        site = k;
        break;
      }
    }
    if (site < 0) {
      joined = false;
      const reason = run ? this.placementReason(structType, x, y, side, d, n) : this.placementReason(structType, x, y, side);
      if (reason !== null) {
        this.pendingEvents.push({ kind: 'constructRefused', tick: this.tickCount, structType, x, y, reason, ...shape });
        return;
      }
      // GH-1798: every structure id is spoken for (built, or held by an unstaked site), so this site could never stake.
      // Refused here, where the app refunds the charge, as `fortifyReason` refuses a set-up piece. A run needs an id for
      // each of its tiles (GH-73 B1): one that cannot have them all is refused whole, never left with a tail that waits.
      if (this.structureSlotsFree() < n) {
        this.pendingEvents.push({ kind: 'constructRefused', tick: this.tickCount, structType, x, y, reason: 'no_structure_slot', ...shape });
        return;
      }
      for (let k = 0; k < MAX_SITES; k++) {
        if (this.siteAlive[k] === 0) {
          site = k;
          break;
        }
      }
      if (site < 0) {
        this.pendingEvents.push({ kind: 'constructRefused', tick: this.tickCount, structType, x, y, reason: 'no_site_slot', ...shape });
        return;
      }
      this.siteAlive[site] = 1;
      this.siteType[site] = structType;
      this.siteX[site] = x;
      this.siteY[site] = y;
      this.siteSide[site] = side;
      this.siteStructure[site] = -1;
      this.siteDir[site] = d;
      this.siteLen[site] = n;
      this.siteCursor[site] = 0;
      // D1: the site table holds state now, so the FW block folds from here on.
      this.fwLive = true;
      // GH-73 (B1): the first accepted run turns the run fold and the footprint works' vehicle anchor check on, for good.
      if (run) this.runLive = true;
    }
    this.pendingEvents.push({ kind: 'constructQueued', tick: this.tickCount, site, structType, x, y, builder: lead, joined, ...shape });
    for (const id of ids) {
      if (this.side[id] === side && this.canTakeConstruct(id, structType)) this.assignBuilder(id, site);
    }
  }

  /** A unit that can be handed a `construct` order for `structType`: alive,
   *  listening, a `construct` unit of a combatant side, not riding (buried ids
   *  never get here: applyCommands' containment filter), and a blade unit when
   *  the type is blade work (GH-73 B4, `buildable.blade_only`: the berm). */
  private canTakeConstruct(id: number, structType: number): boolean {
    if (id < 0 || id >= this.count) return false;
    if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1 || this.carriedBy[id] >= 0) return false;
    if (this.side[id] > 1) return false;
    const unit = this.unitTypes[this.typeIdx[id]];
    if (!unit.canConstruct) return false;
    return this.structureTypes[structType].buildable?.bladeOnly !== true || unit.bladeDemolition;
  }

  /** Put `id` on `site` and walk it to the nearest open tile 4-adjacent to the
   *  footprint. What every order clears, as `demolish` does. */
  private assignBuilder(id: number, site: number): void {
    if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
    this.buildSite[id] = site;
    this.sepEndPass(id); // GH-2962: a building job is a new leg
    this.wpCount[id] = 0;
    this.boardGoal[id] = -1;
    this.garrisonGoal[id] = -1;
    this.demolishOrder[id] = -1;
    this.breachOrderEnds(id); // GH-3031
    this.chargeOrder[id] = -1;
    this.chargeTicks[id] = 0;
    this.defuseOrder[id] = -1;
    this.defuseTicks[id] = 0;
    // GH-2990: a building job is a new leg, and ends a clearing. Said here because its goal can be the tile the
    // builder stands on, which is how a clearing knows itself (`sepClearStep`): it would clear on out of reach of
    // the site. Only a clearing: a refused halt's count is not an order's to restart.
    if (this.sepClearing(id)) this.sepThru[id] = 0;
    this.walkToSite(id, site, true);
    this.attackMove[id] = 0;
    this.sweepOrder[id] = 0;
    this.engaging[id] = 0;
    this.stance[id] = 0;
  }

  /** Send `id` to the open tile beside the site's tile(s) under work (`siteApproachTile`, or `runSpot` for a run), on its own
   *  domain's mask. False when it can work a run's tile from nowhere it can reach: it stops, but an ORDER walks all the same, as
   *  every order to somewhere unreachable does. */
  private walkToSite(id: number, site: number, order: boolean): boolean {
    const d = this.domainOf(id);
    const mask = this.maskFor(d);
    if (!this.isRun(site) || !this.runSpot(site, id, mask)) {
      if (this.isRun(site) && !order) {
        this.moving[id] = 0;
        this.fieldRef[id] = -1;
        return false;
      }
      this.siteApproachTile(site, id, mask);
    }
    const ax = this.snapX;
    const ay = this.snapY;
    this.goalX[id] = fx.add(fx.fromInt(ax), HALF);
    this.goalY[id] = fx.add(fx.fromInt(ay), HALF);
    this.fieldRef[id] = this.fieldFor(ax, ay, d);
    this.moving[id] = 1;
    return true;
  }

  /** GH-73 (B1): the tile of a site under work. A footprint work's origin; a run's cursor tile (cursor 0 and dir 0 make the
   *  two the same expression). With `buildable`'s fw x fh (1 x 1 for a run), the rectangle every site helper reads. */
  private siteCurX(site: number): number {
    return this.siteX[site] + runDx(this.siteDir[site]) * this.siteCursor[site];
  }

  private siteCurY(site: number): number {
    return this.siteY[site] + runDy(this.siteDir[site]) * this.siteCursor[site];
  }

  /** Into `snapX`/`snapY`: the open (in `mask`) tile sharing an edge with the
   *  site's footprint nearest to `id`, ties by row-major scan order; failing
   *  that, the nearest open tile to the footprint's origin. */
  private siteApproachTile(site: number, id: number, mask: Uint8Array): void {
    const b = this.structureTypes[this.siteType[site]].buildable;
    const tx = this.siteCurX(site);
    const ty = this.siteCurY(site);
    if (b === null) {
      this.snapOpenTile(tx, ty, mask);
      return;
    }
    const w = this.width;
    let best = -1;
    let bestD = 0;
    for (let y = ty - 1; y <= ty + b.fh; y++) {
      if (y < 0 || y >= this.height) continue;
      for (let x = tx - 1; x <= tx + b.fw; x++) {
        if (x < 0 || x >= w) continue;
        if (!this.isFootprintNeighbour(x, y, tx, ty, b.fw, b.fh)) continue;
        if (mask[y * w + x] !== 0) continue;
        const d = distSqFx(fx.sub(fx.add(fx.fromInt(x), HALF), this.posX[id]), fx.sub(fx.add(fx.fromInt(y), HALF), this.posY[id]));
        if (best < 0 || d < bestD) {
          best = y * w + x;
          bestD = d;
        }
      }
    }
    if (best < 0) {
      this.snapOpenTile(tx, ty, mask);
      return;
    }
    this.snapX = best % w;
    this.snapY = (best - this.snapX) / w;
  }

  /** GH-73 (B1): `site` is a run. */
  private isRun(site: number): boolean {
    return this.structureTypes[this.siteType[site]].buildable?.run === true;
  }

  /**
   * GH-2957: into `snapX`/`snapY`, where `id` works a run's cursor tile from: `runSide`'s tile when it can walk there now, else
   * the nearest tile in build range that it can walk to, where it stands included. False when there is none.
   */
  private runSpot(site: number, id: number, mask: Uint8Array): boolean {
    const w = this.width;
    const best = this.runSide(site, id, mask);
    this.clearSeal();
    this.floodSeal(mask, (this.posY[id] >> 16) * w + (this.posX[id] >> 16));
    let t = best >= 0 && this.sealStamp[best] !== 0 ? best : -1;
    let bestD = 0;
    const tx = this.siteCurX(site);
    const ty = this.siteCurY(site);
    for (let y = ty - 2; y <= ty + 2 && !(t >= 0 && t === best); y++) {
      if (y < 0 || y >= this.height) continue;
      for (let x = tx - 2; x <= tx + 2; x++) {
        if (x < 0 || x >= w || this.sealStamp[y * w + x] === 0 || (x === tx && y === ty)) continue;
        if (this.siteDistSq(site, 1, 1, fx.add(fx.fromInt(x), HALF), fx.add(fx.fromInt(y), HALF)) > BUILD_RANGE_SQ) continue;
        const d = this.tileDistSq(id, x, y);
        if (t < 0 || d < bestD) {
          t = y * w + x;
          bestD = d;
        }
      }
    }
    if (t < 0) return false;
    this.snapX = t % w;
    this.snapY = (t - this.snapX) / w;
    return true;
  }

  /**
   * GH-2957: the tile beside a run's cursor tile that a unit belongs on, whether it can reach it or not; also where one standing
   * on the cursor tile is put out. The nearest tile sharing an edge, on ground the line does not shut off, and not one it has
   * still to lay, except its next tile when there is no other. A line that does not stop the unit asks `siteApproachTile`, as
   * every other work. -1 for none.
   */
  private runSide(site: number, id: number, mask: Uint8Array): number {
    const w = this.width;
    const domain = this.domainOf(id);
    if (domain !== DOMAIN_VEHICLE && (domain !== DOMAIN_FOOT || this.structureTypes[this.siteType[site]].barrierWheeled)) {
      this.siteApproachTile(site, id, mask);
      const t = this.snapY * w + this.snapX;
      return mask[t] === 0 ? t : -1;
    }
    this.runCut(site, domain);
    let best = -1;
    let bestD = 0;
    const tx = this.siteCurX(site);
    const ty = this.siteCurY(site);
    for (let y = ty - 1; y <= ty + 1; y++) {
      if (y < 0 || y >= this.height) continue;
      for (let x = tx - 1; x <= tx + 1; x++) {
        if (x < 0 || x >= w || (x !== tx && y !== ty) || this.cutVerdict(y * w + x) !== 0) continue;
        const d = this.tileDistSq(id, x, y);
        if (best < 0 || d < bestD) {
          best = y * w + x;
          bestD = d;
        }
      }
    }
    if (best >= 0 || this.siteCursor[site] + 1 >= this.siteLen[site]) return best;
    const next = (ty + runDy(this.siteDir[site])) * w + tx + runDx(this.siteDir[site]);
    return mask[next] === 0 ? next : -1;
  }

  /** Squared distance, Q16.16 tiles, from `id` to the centre of tile (x, y). */
  private tileDistSq(id: number, x: number, y: number): Fx {
    return distSqFx(fx.sub(fx.add(fx.fromInt(x), HALF), this.posX[id]), fx.sub(fx.add(fx.fromInt(y), HALF), this.posY[id]));
  }

  /** `cutPieces` for the ground around a run's tiles still to go up, the cursor tile on, for a unit of `domain`. */
  private runCut(site: number, domain: number): void {
    const dx = runDx(this.siteDir[site]);
    const dy = runDy(this.siteDir[site]);
    const n = this.siteLen[site] - this.siteCursor[site];
    const x = this.siteCurX(site) - (dx < 0 ? n - 1 : 0);
    const y = this.siteCurY(site) - (dy < 0 ? n - 1 : 0);
    const rw = dx !== 0 ? n : 1;
    const rh = dy !== 0 ? n : 1;
    this.clearSeal();
    this.markSealRect(x, y, rw, rh);
    this.cutPieces(domain, x, y, rw, rh);
  }

  /**
   * GH-2957: a run's tile staked this tick, and that closes ground: it may put a builder out of range, or close his way while he
   * walks up. Every run builder of a side in `sides` (one bit each) who is neither in place nor on a way still open is sent
   * again. Of those sides only: an enemy's stake would otherwise end a line, and tell of a work nobody has seen. Once a tick,
   * after the sites, and one flood serves every builder on the same ground, so the cost does not grow with the stakes.
   */
  private resendRunBuilders(sides: number): void {
    const w = this.width;
    for (let d = DOMAIN_FOOT; d <= DOMAIN_VEHICLE; d++) {
      const mask = this.maskFor(d);
      let flooded = false;
      for (let i = 0; i < this.count; i++) {
        const site = this.buildSite[i];
        if (site < 0 || this.alive[i] === 0 || this.routed[i] === 1 || !this.onSurface(i) || this.domainOf(i) !== d) continue;
        if (!this.isRun(site) || (sides & (1 << this.siteSide[site])) === 0) continue;
        if (this.moving[i] === 1) {
          const own = (this.posY[i] >> 16) * w + (this.posX[i] >> 16);
          if (!flooded || this.sealStamp[own] === 0) {
            this.clearSeal();
            this.floodSeal(mask, own);
            flooded = true;
          }
          if (this.sealStamp[(this.goalY[i] >> 16) * w + (this.goalX[i] >> 16)] !== 0) continue;
        } else if (this.inBuildRange(i, site)) continue;
        this.walkToSite(i, site, false);
        flooded = false; // it used the scratch
      }
    }
    for (let k = 0; k < MAX_SITES; k++) {
      if (this.siteAlive[k] === 1 && this.isRun(k) && (sides & (1 << this.siteSide[k])) !== 0) this.endStuckRun(k);
    }
  }

  /**
   * GH-2957: end a run `sealed` when it has builders and none can go on: each has stopped out of range, with nowhere to work its
   * cursor tile from. A broken or a carried one may yet go on. A tile already staked is taken down, as on a cancel.
   */
  private endStuckRun(site: number): void {
    let stuck = false;
    for (let i = 0; i < this.count; i++) {
      if (this.buildSite[i] !== site || this.alive[i] === 0) continue;
      if (this.moving[i] === 1 || this.routed[i] === 1 || !this.onSurface(i) || this.inBuildRange(i, site)) return;
      stuck = true;
    }
    if (!stuck) return;
    const s = this.siteStructure[site];
    const progress = s < 0 ? 0 : this.stProgress[s];
    if (s >= 0) this.removeStructure(s);
    this.endRun(site, 'sealed', s, progress);
  }

  /** `i` stands within build range of a run's cursor tile. */
  private inBuildRange(i: number, site: number): boolean {
    return this.siteDistSq(site, 1, 1, this.posX[i], this.posY[i]) <= BUILD_RANGE_SQ;
  }

  /** A `cancelConstruct` command. */
  private applyCancelConstruct(site: number): void {
    if (site < 0 || site >= MAX_SITES || this.siteAlive[site] === 0) return;
    // GH-73 (B1): a run ends in a `runEnded`, never in a `constructCancelled`: its finished tiles stand (no sell, 24 Aug),
    // the staked cursor tile is taken down and its unbuilt fraction refunded, and the unstaked tiles are refunded in full.
    const run = this.structureTypes[this.siteType[site]].buildable?.run === true;
    const s = this.siteStructure[site];
    if (s < 0) {
      if (run) {
        this.endRun(site, 'cancelled', -1, 0);
        return;
      }
      this.freeSite(site);
      this.pendingEvents.push({ kind: 'constructCancelled', tick: this.tickCount, site, structure: -1, progress: 0 });
      return;
    }
    // Fell this tick before stepConstruction freed it: a wreck, not a cancel.
    if (this.stAlive[s] === 0) {
      if (run) this.endRun(site, 'wrecked', -1, 0);
      else this.freeSite(site);
      return;
    }
    // Complete: no longer a site (completion frees the row, so this is a guard).
    if (this.stProgress[s] >= ONE) return;
    const progress = this.stProgress[s];
    this.removeStructure(s);
    if (run) {
      this.endRun(site, 'cancelled', s, progress);
      return;
    }
    this.freeSite(site);
    this.pendingEvents.push({ kind: 'constructCancelled', tick: this.tickCount, site, structure: s, progress });
  }

  /** GH-73 (B1): a run is over. Say so (`runEnded`, with how many of its tiles were never staked, which the runtime refunds)
   *  and free its row. Read before the free: the cursor tile counts as staked while `siteStructure` names it. */
  private endRun(site: number, reason: RunEndReason, structure: number, progress: Fx): void {
    const len = this.siteLen[site];
    const cursor = this.siteCursor[site];
    const unstaked = len - cursor - (this.siteStructure[site] >= 0 ? 1 : 0);
    this.pendingEvents.push({ kind: 'runEnded', tick: this.tickCount, site, cursor, len, reason, structure, progress, unstaked });
    this.freeSite(site);
  }

  /** Free a site row and take every builder off it, so a later site in the
   *  same row inherits nobody. */
  private freeSite(site: number): void {
    this.siteAlive[site] = 0;
    this.siteStructure[site] = -1;
    this.siteDir[site] = 0;
    this.siteLen[site] = 0;
    this.siteCursor[site] = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.buildSite[i] === site) this.buildSite[i] = -1;
    }
  }

  /** Squared distance, Q16.16 tiles, from a point to the nearest footprint
   *  tile centre of a site (staked or not). */
  private siteDistSq(site: number, fw: number, fh: number, px: Fx, py: Fx): Fx {
    let best = 0x7fffffff;
    const tx = this.siteCurX(site);
    const ty = this.siteCurY(site);
    for (let y = ty; y < ty + fh; y++) {
      for (let x = tx; x < tx + fw; x++) {
        const d = distSqFx(fx.sub(fx.add(fx.fromInt(x), HALF), px), fx.sub(fx.add(fx.fromInt(y), HALF), py));
        if (d < best) best = d;
      }
    }
    return best;
  }

  /** On the surface: not inside a building, a vehicle or the ground. */
  private onSurface(i: number): boolean {
    return this.garrisonedIn[i] < 0 && this.carriedBy[i] < 0 && this.tunnelIn[i] < 0;
  }

  /** A living surface ground unit standing on the site's footprint. */
  private onPad(i: number, site: number, fw: number, fh: number): boolean {
    if (this.alive[i] === 0 || !this.onSurface(i)) return false;
    if (this.unitTypes[this.typeIdx[i]].isAir) return false; // flies over it
    const x = this.posX[i] >> 16;
    const y = this.posY[i] >> 16;
    const sx = this.siteCurX(site);
    const sy = this.siteCurY(site);
    return x >= sx && x < sx + fw && y >= sy && y < sy + fh;
  }

  /**
   * Stake `site` if its first builder has arrived: a builder on it, alive, on
   * the surface and within BUILD_RANGE_SQ of a footprint tile centre (moving
   * or not). It waits while any enemy or civilian stands on the footprint;
   * every friendly there, builders included, is put out beside it, on ground
   * its own domain can stand on, once it stands. Returns the structure, or -1 not staked yet.
   */
  private tryStake(site: number, fw: number, fh: number): number {
    let arrived = false;
    for (let i = 0; i < this.count && !arrived; i++) {
      if (this.buildSite[i] !== site || this.alive[i] === 0 || !this.onSurface(i)) continue;
      if (this.siteDistSq(site, fw, fh, this.posX[i], this.posY[i]) <= BUILD_RANGE_SQ) arrived = true;
    }
    if (!arrived) return -1;
    // GH-1798 backstop: applyConstruct holds an id for every unstaked site, so no run-time caller can fill the table
    // under one; if anything ever does, the site waits unstaked (it can still be cancelled) rather than throw out of the tick.
    if (this.structureCount_ >= MAX_STRUCTURES) return -1;
    const side = this.siteSide[site];
    for (let i = 0; i < this.count; i++) {
      if (this.onPad(i, site, fw, fh) && this.side[i] !== side) return -1;
    }
    // GH-73 (B1): a run's stake asks the anchor seal again, of every live run's unstaked tiles: a second run may have
    // closed the last road after this one was accepted. Refused, the run ends here and its unstaked tiles are refunded.
    const type = this.structureTypes[this.siteType[site]];
    // GH-2957: and an own unit may have driven into the ground this tile closes. Asked of this tile alone, so a line is laid
    // up to the one that would shut it in, and no further.
    if (type.buildable !== null && type.buildable.run &&
        (this.anchorsSeal(0, 0, 0, 0, !type.barrierWheeled) || this.shutsIn(side, this.siteCurX(site), this.siteCurY(site), 1, 1, !type.barrierWheeled, false))) {
      this.endRun(site, 'sealed', -1, 0);
      return -1;
    }
    // An event, not a tick: the footprint list is allocated once per stake. A run stakes its cursor tile alone.
    const tiles: number[] = [];
    const w = this.width;
    const sx = this.siteCurX(site);
    const sy = this.siteCurY(site);
    for (let y = sy; y < sy + fh; y++) {
      for (let x = sx; x < sx + fw; x++) tiles.push(y * w + x);
    }
    // Friendlies on the pad are put out AFTER addStructure, so the footprint
    // is already blocked in the masks they are placed against.
    const s = this.addStructure(this.siteType[site], tiles, { owner: side, progress: 0 });
    this.stHp[s] = fx.mul(this.stMaxHp[s], STAKE_HP_FRAC);
    this.siteStructure[site] = s;
    // Each in ITS OWN domain's mask: exitTile reads the foot mask alone, and
    // would put a vehicle down on a boulder or ditch tile it can never leave.
    // The approach rule (nearest open edge tile, else the nearest open tile)
    // and never back inside the footprint: an enclosed pocket passes the seal
    // check, and a unit there must still come out.
    for (let i = 0; i < this.count; i++) {
      if (!this.onPad(i, site, fw, fh)) continue;
      const mask = this.maskFor(this.domainOf(i));
      const out = this.isRun(site) ? this.runSide(site, i, mask) : -1; // GH-2957: not into ground the line shuts off
      if (out >= 0) {
        this.snapX = out % w;
        this.snapY = (out - this.snapX) / w;
      } else this.siteApproachTile(site, i, mask);
      if (mask[this.snapY * w + this.snapX] !== 0) continue; // no open tile on the whole map
      this.posX[i] = fx.add(fx.fromInt(this.snapX), HALF);
      this.posY[i] = fx.add(fx.fromInt(this.snapY), HALF);
    }
    this.pendingEvents.push({ kind: 'constructStaked', tick: this.tickCount, site, structure: s });
    return s;
  }

  /**
   * Field works, once per tick, last (after stepTunnelCharge). For each live
   * site: free it if its structure fell (a wreck: destroyStructure has already
   * done the rubble, the shock and the event); stake it if unstaked; then up to
   * MAX_BUILDERS of its builders, lowest id first -- alive, on the surface, in
   * range, not moving, not pinned -- each add `buildStep x constructRate`. HP
   * rises by `maxHp x BUILD_HP_FRAC x` the progress added, capped at max. At
   * ONE: clamp, `structureComplete`, free the row. A world with no field works
   * returns at once (and allocates nothing either way).
   */
  private stepConstruction(): void {
    if (!this.fwLive) return;
    let staked = 0; // GH-2957: a bit for each side whose run staked a tile this tick
    for (let k = 0; k < MAX_SITES; k++) {
      if (this.siteAlive[k] === 0) continue;
      let s = this.siteStructure[k];
      const b = this.structureTypes[this.siteType[k]].buildable;
      if (s >= 0 && this.stAlive[s] === 0) {
        // GH-73 (B1): a run's tile under work fell, so the run ends there (Q4) and its unstaked tiles are refunded.
        if (b !== null && b.run) this.endRun(k, 'wrecked', -1, 0);
        else this.freeSite(k);
        continue;
      }
      if (b === null) continue;
      if (s < 0) {
        s = this.tryStake(k, b.fw, b.fh);
        if (s < 0) continue;
        if (b.run) staked |= 1 << this.siteSide[k];
      }
      let delta = 0;
      let builders = 0;
      for (let i = 0; i < this.count && builders < MAX_BUILDERS; i++) {
        if (this.buildSite[i] !== k || this.alive[i] === 0) continue;
        if (this.moving[i] === 1 || this.pinned[i] === 1 || !this.onSurface(i)) continue;
        if (this.siteDistSq(k, b.fw, b.fh, this.posX[i], this.posY[i]) > BUILD_RANGE_SQ) continue;
        const step = fx.mul(b.buildStep, this.unitTypes[this.typeIdx[i]].constructRate);
        // GH-298 (officers S3): an engineer officer's work site raises it faster (build_rate_mult).
        delta += this.officerLive && this.auraBuildRate[i] !== ONE ? fx.mul(step, this.auraBuildRate[i]) : step;
        this.constructedAt[i] = this.tickCount;
        builders++;
      }
      if (delta === 0) continue;
      const before = this.stProgress[s];
      const after = before + delta >= ONE ? ONE : before + delta;
      this.stProgress[s] = after;
      const maxHp = this.stMaxHp[s];
      const hp = this.stHp[s] + fx.mul(fx.mul(maxHp, BUILD_HP_FRAC), after - before);
      this.stHp[s] = hp > maxHp ? maxHp : hp;
      if (after === ONE) {
        if (b.run) {
          // GH-73 (B1): the tile is done; the cursor moves on, and the builders with it, or the run is laid.
          const done = this.siteCursor[k];
          this.pendingEvents.push({ kind: 'constructTileComplete', tick: this.tickCount, site: k, structure: s, cursor: done });
          this.siteCursor[k] = done + 1;
          this.siteStructure[k] = -1;
          if (done + 1 >= this.siteLen[k]) {
            this.endRun(k, 'complete', -1, 0);
          } else {
            for (let i = 0; i < this.count; i++) {
              // Not a broken one: he is fleeing, and no order reaches him until he rallies.
              if (this.buildSite[i] === k && this.alive[i] === 1 && this.routed[i] === 0 && this.onSurface(i)) this.walkToSite(i, k, false);
            }
            this.endStuckRun(k);
          }
          continue;
        }
        this.pendingEvents.push({ kind: 'structureComplete', tick: this.tickCount, site: k, structure: s });
        this.freeSite(k);
      }
    }
    if (staked !== 0) this.resendRunBuilders(staked);
  }

  get tunnelCount(): number {
    return this.tunnelCount_;
  }

  /** GH-681: the side that may `enterTunnel` route `r`, or -1 (none, or no
   *  such route). Load-time data, so both seats of a room agree on it. */
  tunnelOwner(r: number): number {
    return r >= 0 && r < this.tunnelCount_ ? this.tnOwner[r] : -1;
  }

  /** GH-681: how many units an `enterTunnel` may put below on route `r`. */
  tunnelCapacity(r: number): number {
    return r >= 0 && r < this.tunnelCount_ ? this.tnCapacity[r] : 0;
  }

  /** GH-681: ticks a crawl from route `r`'s mouth to its vent takes. */
  tunnelTravelTicks(r: number): number {
    return r >= 0 && r < this.tunnelCount_ ? this.tnTravelTicks[r] : 0;
  }

  /** Register an authored route. Returns its index. */
  addTunnel(route: TunnelRouteJson): number {
    if (this.tunnelCount_ >= MAX_TUNNELS) throw new Error('too many tunnels');
    if (route.points.length < 2) {
      throw new Error(`tunnel ${route.id}: a route needs at least two points`);
    }
    const id = this.tunnelCount_++;
    this.tnPoints.push(route.points);
    this.tnAlive[id] = 1;
    this.tnLength[id] = routeLength(route.points);
    // pre_dug: the route was finished before the mission began, so it loads
    // complete with its vent open — stepDigging skips it and an in_tunnel
    // garrison can surface with no digger ever assigned. The trail is NOT
    // stamped: spoil is what digging leaves behind, and at TRAIL_DECAY's
    // rate anything dug before tick zero weathered away long ago. Revealing
    // a pre_dug route is the author's job (`mark_tunnel`, or the ledger).
    // No ventOpened event either — load-time state precedes any subscriber,
    // and an event claiming it happened "now" would be a lie in the log.
    this.tnProgress[id] = route.pre_dug === true ? this.tnLength[id] : 0;
    this.tnVentOpen[id] = route.pre_dug === true ? 1 : 0;
    this.tnOccupants[id] = 0;
    // GH-681. An owner is a combatant side or none; a capacity is a positive
    // whole number. Both are load-time data and refused loudly when malformed,
    // because a wrong owner would hand a route to the wrong seat silently.
    const owner = route.side ?? -1;
    if (owner !== -1 && owner !== 0 && owner !== 1) throw new Error(`tunnel ${route.id}: side must be 0 or 1`);
    this.tnOwner[id] = owner;
    const cap = route.capacity ?? TUNNEL_CAPACITY_DEFAULT;
    if (!Number.isInteger(cap) || cap < 1) throw new Error(`tunnel ${route.id}: capacity must be a positive integer`);
    this.tnCapacity[id] = cap;
    // Ticks from mouth to vent: seconds at the crawl speed, times the tick
    // rate, rounded up so a nonzero route never takes 0. Through seconds, not
    // a per-tick step: 0.5 * DT is not exact in Q16.16 and would add a tick.
    const crawlS = fx.div(this.tnLength[id], TUNNEL_TILES_PER_S);
    this.tnTravelTicks[id] = (fx.mul(crawlS, fx.fromInt(TICKS_PER_SECOND)) + 65535) >> 16;
    this.tnDigRate[id] = fx.mul(fx.from(route.dig_tiles_per_s), DT);
    this.tnDigger[id] = -1;
    const vent = route.points[route.points.length - 1];
    this.tnVentX[id] = fx.add(fx.from(vent[0]), HALF);
    this.tnVentY[id] = fx.add(fx.from(vent[1]), HALF);
    // Tile set for the route, walked at the same half-tile step stampTrail
    // uses. Allocated once at load, never in the tick loop.
    const tiles = new Set<number>();
    for (let d = 0; d <= this.tnLength[id]; d = fx.add(d, HALF)) {
      const [px, py] = pointAtDistance(route.points, d);
      const tx = px >> 16;
      const ty = py >> 16;
      if (tx >= 0 && ty >= 0 && tx < this.width && ty < this.height) {
        tiles.add(ty * this.width + tx);
      }
    }
    this.tnTiles.push(tiles);
    // A sensor structure raised before this route: add the route's bit to its mask.
    for (let st = 0; st < this.structureCount_; st++) {
      const a = this.structureTypes[this.stTypeIdx[st]].aura;
      if (a === null || a.sensor === null || a.sensor.tunnelRadiusSq <= 0) continue;
      if (this.routeWithin(st, id, a.sensor.tunnelRadiusSq)) this.stRouteMask[st] |= 1 << id;
    }
    return id;
  }

  /** Place a unit inside a route. Used by mission placements that start a
   *  garrison underground, and by `submerge` when a fighter goes back down. */
  putInTunnel(unitId: number, routeIdx: number): void {
    if (routeIdx < 0 || routeIdx >= this.tunnelCount_) {
      throw new Error(`no tunnel ${routeIdx}`);
    }
    if (this.tunnelIn[unitId] === routeIdx) return;
    // Already below on another route: give that slot up, or it is counted twice.
    this.releaseTunnel(unitId);
    // A carrier goes below alone: the hull fits the shaft, the riders do
    // not. They are set down where it went under — at the vent, on the
    // runtime path, since submerge is the only way a loaded carrier reaches
    // here (a placement authored both buried and loaded is refused at
    // spawn). Without this, collapseTunnel's "everyone below dies" misses
    // them, `unload` teleports them out of the earth, and every containment
    // guard keyed on tunnelIn skips them while stepTransport pins them to a
    // buried hull.
    if (this.passengers[unitId] > 0) this.unloadAll(unitId);
    if (this.fmLive) this.fmForget(unitId); // GH-859 P1a exit: going below ground
    this.tunnelIn[unitId] = routeIdx;
    this.braceClear(unitId);
    this.tnOccupants[routeIdx]++;
    // The earth cancels the WHOLE order bundle, not just kinematics.
    // applyCommands refuses new surface orders while buried; this covers
    // every order the unit already held when it went down — which a refusal
    // cannot, because stepSweep (attackMove), stepTransport (boardGoal),
    // stepGarrison (garrisonGoal), stepDemolition (demolishOrder) and
    // stepTunnelCharge (chargeOrder) all re-set `moving` from a latched
    // order with no command in sight. Clearing four of these and not the
    // fifth is the exact hole that reopened after Task 11.
    this.moving[unitId] = 0;
    this.wpCount[unitId] = 0;
    this.goalX[unitId] = this.posX[unitId];
    this.goalY[unitId] = this.posY[unitId];
    this.fieldRef[unitId] = -1;
    this.attackMove[unitId] = 0;
    this.sweepOrder[unitId] = 0;
    this.engaging[unitId] = 0;
    this.boardGoal[unitId] = -1;
    this.garrisonGoal[unitId] = -1;
    this.demolishOrder[unitId] = -1;
    this.breachOrderEnds(unitId); // GH-3031
    this.demoTicks[unitId] = 0;
    this.demoTarget[unitId] = -1;
    this.chargeOrder[unitId] = -1;
    this.chargeTicks[unitId] = 0;
    this.defuseOrder[unitId] = -1;
    this.defuseTicks[unitId] = 0;
    this.tunnelGoal[unitId] = -1;
  }

  /** Tile centre of a route's mouth (its first point), Q16.16. */
  private mouthPos(r: number): [Fx, Fx] {
    const m = this.tnPoints[r][0];
    return [fx.add(fx.from(m[0]), HALF), fx.add(fx.from(m[1]), HALF)];
  }

  /** Tile centre of a route's vent — where a surfacing unit stands up. */
  private ventPos(r: number): [Fx, Fx] {
    return [this.tnVentX[r], this.tnVentY[r]];
  }

  /** Tile centre of a route's vent, Q16.16 — the point `collapseTunnel`
   *  centres its surface splash on. A pure read (invariant 4). The collapse
   *  VFX used to be placed here alone; it now samples the whole line via
   *  tunnelPointAt below, whose final sample is this same spot, so this
   *  remains the canonical "where is the exit" read for tools and the
   *  sandbox. */
  tunnelVent(r: number): readonly [Fx, Fx] {
    return this.ventPos(r);
  }

  /** The surface point `d` Q16.16 tiles along route `r` from its mouth,
   *  clamped to both ends — raw polyline coordinates, not tile centres.
   *  Presentation read, tunnelVent's sibling: the collapse effect samples
   *  the route's full length with it, so the ground visibly goes down from
   *  mouth to vent rather than only at the exit. Pure read over load-time
   *  geometry (invariant 4). */
  tunnelPointAt(r: number, d: Fx): readonly [Fx, Fx] {
    return pointAtDistance(this.tnPoints[r], d);
  }

  /** Put a digger on a route. One digger per route; assigning replaces. */
  assignDigger(routeIdx: number, unitId: number): void {
    this.tnDigger[routeIdx] = unitId;
  }

  /** Clamp a point to somewhere a unit can actually stand: inside the map,
   *  a half tile off the edge. Orders past the border are common (a drag
   *  that overshoots) and must not walk anyone off the world. */
  private clampX(x: Fx): Fx {
    const lo = HALF;
    const hi = fx.sub(fx.fromInt(this.width), HALF);
    return x < lo ? lo : x > hi ? hi : x;
  }
  private clampY(y: Fx): Fx {
    const lo = HALF;
    const hi = fx.sub(fx.fromInt(this.height), HALF);
    return y < lo ? lo : y > hi ? hi : y;
  }

  /** Where a unit is currently headed, for drawing its route. */
  goalOf(id: number): [Fx, Fx] {
    return [this.goalX[id], this.goalY[id]];
  }

  /** How many infantry are riding in this vehicle. */
  passengerCount(id: number): number {
    return this.passengers[id];
  }

  /** The carrier a unit is walking to board, or -1. Read-only (GH-698 Task 5). */
  boardGoalOf(id: number): number {
    return this.boardGoal[id];
  }

  /** How many path points a unit still has queued. */
  waypointCount(id: number): number {
    return this.wpCount[id];
  }

  /** Queued path point `i` (0 = next), for the renderer. */
  waypointAt(id: number, i: number): [Fx, Fx] {
    const k = id * MAX_WAYPOINTS + i;
    return [this.wpX[k], this.wpY[k]];
  }

  /** Structure occupying a tile, or -1. */
  structureAt(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return -1;
    const s = this.structureOfTile[y * this.width + x];
    return s >= 0 && this.stAlive[s] === 1 ? s : -1;
  }

  /** GH-3405: the first building ever raised over a tile, standing or not, or -1. A field work can later stand on its
   *  rubble, or be taken off again, and both rewrite the tile's own record; each building keeps its footprint. Scans
   *  them all, so it is for a late order and not for every tick. Integer tile coordinates, as `structureAt` takes. */
  firstStructureOn(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return -1;
    const t = y * this.width + x;
    for (let s = 0; s < this.structureCount_; s++) if (this.stTiles[s].includes(t)) return s;
    return -1;
  }

  /** Living, player-identified tunnel route under a tile, or -1.
   *
   *  The identification gate lives here on purpose. The app used to test
   *  alive + contact level + tile membership as three separate conditions at
   *  the call site, which is three chances to forget one. Contact level 2 is
   *  the same gate stepTunnelCharge enforces, so the player is never offered
   *  an order the sim would refuse.
   *
   *  Takes integer tile coordinates, same convention as structureAt: Math is
   *  banned in packages/sim/src (invariant 2, lint-enforced), so flooring a
   *  fractional world position happens at the call site, not in here.
   *
   *  Bounds-checked like structureAt, unlike tunnelUnderTile: tnTiles keys a
   *  Set by flat index `ty * width + tx`, so an out-of-range tx can alias a
   *  negative coordinate onto a real in-bounds tile (e.g. on a 24-wide map,
   *  tx=-19, ty=6 produces the same flat index as a legitimate tile). The
   *  caller here is screenToWorld off a mouse position, which goes off-map
   *  the instant the cursor passes the map edge — routine, not theoretical —
   *  so this guard must reject that before the route loop ever runs. */
  tunnelAt(tx: number, ty: number): number {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return -1;
    for (let r = 0; r < this.tunnelCount_; r++) {
      if (this.tnAlive[r] === 1 && this.tunnelContactLevel(0, r) === 2 && this.tunnelUnderTile(r, tx, ty)) {
        return r;
      }
    }
    return -1;
  }

  /** ROE cost of levelling this structure. Exposed as a number, not just a
   *  boolean, because the cursor needs three tiers: protected, costly, free. */
  structureRoePenalty(structIdx: number): number {
    return this.structureTypes[this.stTypeIdx[structIdx]].roePenalty;
  }

  /** A protected site — the mosque case. Kept as its own query so the app
   *  does not import PROTECTED_ROE to ask a sim question. */
  isProtected(structIdx: number): boolean {
    return this.structureRoePenalty(structIdx) >= PROTECTED_ROE;
  }

  /** Free garrison slots, 0 for anything that cannot be garrisoned. */
  garrisonFree(structIdx: number): number {
    const slots = this.structureTypes[this.stTypeIdx[structIdx]].garrisonSlots;
    const used = this.stOccupants[structIdx];
    return slots > used ? slots - used : 0;
  }

  /** Demolition progress 0..1 for the HUD — a charges unit's timer, a blade's
   *  damage to its target. */
  demolitionProgress(id: number): number {
    const type = this.unitTypes[this.typeIdx[id]];
    if (type.bladeDemolition) {
      // A blade's bar predicts collapse, and what causes collapse is the
      // building running out of HP — not this unit's timer, which knows
      // nothing about damage the building took before the dozer arrived.
      const s = this.demoTarget[id];
      if (s < 0 || this.stAlive[s] === 0) return 0;
      const max = this.stMaxHp[s];
      if (max <= 0) return 0;
      return 1 - this.stHp[s] / max;
    }
    // GH-298 (officers S3): against the ticks this job takes now, an engineer officer's work rate included.
    // GH-3031: a breach is measured against its own time, not the demolition's.
    const need = this.breachLive && this.demoMode[id] === DEMO_MODE_BREACH ? type.breachTicks : type.demolitionTicks;
    return this.demoTicks[id] / (this.officerLive ? workTicks(need, this.auraWorkRate[id]) : need);
  }

  /** Fraction of a tunnel charge set, 0..1 — ticks worked over ticks needed,
   *  0 while no charge is being worked (walking to the route, pinned,
   *  displaced and interrupted all read 0, because chargeTicks itself
   *  resets). demolitionProgress's twin, and like it a presentation read:
   *  eight seconds standing still in the open is exactly when the player
   *  wants to know how long is LEFT, so the renderer draws progress, not
   *  presence. */
  tunnelChargeProgress(id: number): number {
    if (this.chargeOrder[id] < 0) return 0;
    const type = this.unitTypes[this.typeIdx[id]];
    if (!type.canTunnelCharge || type.tunnelChargeTicks <= 0) return 0;
    return this.chargeTicks[id] / (this.officerLive ? workTicks(type.tunnelChargeTicks, this.auraWorkRate[id]) : type.tunnelChargeTicks);
  }

  /** GH-7 S3: the device unit `id` is ordered to defuse, -1 when none. Its clock is `defuseTicks[id]`, out of its type's
   *  `defuseTicks`. For the HUD (slice S5) and tests. */
  defuseTarget(id: number): number {
    return id >= 0 && id < this.count ? this.defuseOrder[id] : -1;
  }

  /** Dev/test hook: level a building instantly. */
  debugDestroyStructure(id: number): void {
    if (this.stAlive[id] === 1) this.destroyStructure(id, -1);
  }

  /** Dev/test hook: grind a living building DOWN to `eighths`/8 of its max
   *  HP (0..8, integer -- the renderer's own `structureHpBand`) through the
   *  same path a hit takes, so a `structureHit` event reaches the renderer
   *  and `damageStructure`'s own zero check levels it at 0. Never heals: a
   *  building already below the band is left alone. Exists for the
   *  damage-state capture sheet (GH-31, A3.2 remainder); nothing in a
   *  mission calls it, so no replay can see it. */
  debugDamageStructure(id: number, eighths: number): void {
    if (this.stAlive[id] !== 1) return;
    const band = eighths < 0 ? 0 : eighths > 8 ? 8 : eighths | 0;
    const target = fx.mul(this.stMaxHp[id], fx.div(fx.fromInt(band), fx.fromInt(8)));
    const damage = fx.sub(this.stHp[id], target);
    if (damage > 0) this.damageStructure(id, damage, -1);
  }

  /** Bring a route down without a charge. Tests and the sandbox only.
   *  destroy(i, -1) is the killed-by-nobody convention, and splashDirect
   *  takes -1 for an unattributed source. */
  debugCollapseTunnel(r: number): void {
    if (this.tnAlive[r] === 1) this.collapseTunnel(r, -1);
  }

  /** facing: initial hull heading in Q16.16 turns (deployment orientation —
   *  defenders face the expected threat axis). veterancy: 0-3 from the
   *  campaign ledger. */
  spawn(typeIdx: number, side: number, x: Fx, y: Fx, facing: Fx = 0, veterancy = 0): number {
    if (this.count >= this.capacity) throw new Error('sim at capacity');
    const type = this.unitTypes[typeIdx];
    if (type === undefined) throw new Error(`no unit type ${typeIdx}`);
    const id = this.count++;
    this.veterancy[id] = veterancy > 3 ? 3 : veterancy < 0 ? 0 : veterancy;
    this.alive[id] = 1;
    this.side[id] = side;
    this.typeIdx[id] = typeIdx;
    this.posX[id] = x;
    this.posY[id] = y;
    this.facing[id] = facing & 0xffff;
    this.hp[id] = type.hp;
    this.suppression[id] = 0;
    this.suppFromX[id] = 0;
    this.suppFromY[id] = 0;
    this.suppFromSet[id] = 0;
    this.moving[id] = 0;
    this.sepWait[id] = 0;
    this.sepLast[id] = 0;
    this.sepThru[id] = 0;
    this.fmGroup[id] = -1;
    this.restFacing[id] = FM_FACING_NONE;
    this.fmArrive[id] = 0;
    this.attackMove[id] = 0;
    this.sweepOrder[id] = 0;
    this.fieldRef[id] = -1;
    this.brace[id] = BRACE_NONE;
    this.braceTicks[id] = 0;
    this.braceClock[id] = 0;
    this.buildSite[id] = -1;
    this.constructedAt[id] = -1;
    this.auraHealRate[id] = 0;
    this.auraHealCap[id] = 0;
    this.auraCompAt[id] = 0;
    this.auraRepairTicks[id] = 0;
    this.auraAccMult[id] = ONE;
    this.auraSuppDecay[id] = SUPP_DECAY;
    this.auraRoutTicks[id] = ROUT_AFTER_TICKS;
    this.auraDistribute[id] = 0;
    this.auraWorkRate[id] = ONE;
    this.auraBuildRate[id] = ONE;
    this.auraSigMult[id] = ONE;
    this.ordCharges[id * 2] = 0;
    this.ordCharges[id * 2 + 1] = 0;
    this.ordCooldown[id * 2] = 0;
    this.ordCooldown[id * 2 + 1] = 0;
    this.sigBoostUntil[id] = 0;
    this.assaultUntil[id] = 0;
    this.recoverUntil[id] = 0;
    this.digSettle[id] = 0;
    this.dugIn[id] = 0;
    // GH-298 (officers S5): an officer starts with each order's full charges (the type is already service-patched).
    const orders = type.orders;
    if (orders !== null) {
      if (orders.rally !== null) this.ordCharges[id * 2 + orders.rally.slot] = orders.rally.charges;
      if (orders.assault !== null) this.ordCharges[id * 2 + orders.assault.slot] = orders.assault.charges;
      if (orders.digIn !== null) this.ordCharges[id * 2 + orders.digIn.slot] = orders.digIn.charges;
    }
    this.bornOfOfficer[id] = -1;
    this.mobilityDamaged[id] = 0;
    this.fieldFixTicks[id] = 0;
    this.airState[id] = 0; // AIR_AIRBORNE
    this.airTimer[id] = 0;
    this.airWant[id] = 0; // AIR_WANT_NONE
    this.figuresUp[id] = type.figures;
    this.scars[id] = 0;
    this.woundParent[id] = -1;
    this.woundBy[id] = -1;
    this.woundState[id] = WOUND_NONE;
    this.bleedTicks[id] = 0;
    this.woundTimer[id] = 0;
    this.medState[id] = MED_IDLE;
    this.medTarget[id] = -1;
    this.medTimer[id] = 0;
    this.speedMul[id] = ONE;
    this.admittedAt[id] = -1;
    // GH-707 Task 5 (c): a `wounded`-role body is DOWN from the moment it exists, whoever
    // spawned it -- a fall (`fallMan` then sets the parent's own bleed over this default) or a
    // mission placing one directly, which has no parent `hull.wounds` to read and bleeds
    // WOUND_DEFAULT_BLEED_TICKS. Counted on his side here, the one place every body passes.
    // Registering such a type sets `woundLive`, so no shipped world takes this branch.
    if (this.woundLive && type.isWounded) {
      this.woundState[id] = WOUND_DOWN;
      this.bleedTicks[id] = WOUND_DEFAULT_BLEED_TICKS;
      this.woundedAlive[side]++;
    }
    this.apsAmmo[id] = type.apsMagazine;
    if (type.apsReserve >= 0) this.apsReserveLeft[id] = type.apsReserve;
    if (this.storesLive) {
      // GH-3016: full stores at spawn, in the two slots that fire.
      for (let slot = 0; slot < type.weapons.length && slot < 2; slot++) {
        if (type.weapons[slot].magazine >= 0) this.storesLeft[id * 2 + slot] = type.weapons[slot].magazine;
      }
    }
    // E1 (GH-709): the first aura-carrying unit turns the field-works fold on, so the aura
    // columns its heal writes are hashed (spec §2 E1). At SPAWN, not at type registration:
    // only a mission that fields one pays for it, and no shipped unit carries an aura.
    if (type.aura !== null || type.hostileArea !== null) {
      this.fwLive = true;
      this.unitAuraLive = true;
    }
    // GH-298 (officers S3): the first officer turns the officer fold and every officer read on. At SPAWN, as above.
    if (type.isOfficer) this.officerLive = true;
    this.pendingEvents.push({ kind: 'spawn', tick: this.tickCount, entity: id, typeId: type.id, side });
    return id;
  }

  /**
   * Take a unit off the board on a mission's own say-so — an abduction, not
   * a kill (invariant 4: this is the sim executing a command, not the app
   * reaching into state). `alive` flips to 0, same as `destroy()`, so every
   * existing alive-gated system already treats it as gone; `removed` is set
   * alongside it so `casualties_pct` and the renderer can tell the
   * difference. Deliberately does not call `destroy()`: no hp/moving reset,
   * no `destroyed` event — none of combat's bookkeeping applies, because
   * nothing here was combat. A no-op if the unit is not currently alive
   * (already dead, or already removed). A unit taken out of a building frees
   * its garrison slot (`releaseSlot`), so an overflow unit waiting at the
   * door can take it.
   *
   * Riders leave WITH their carrier (GH-815 follow-up). The carrier is driven
   * off the board, so everyone aboard goes too: each living passenger is
   * removed in the same call (`removed` set, a `removed` event of its own), not
   * left for `stepTransport`'s dead-carrier branch to put down shaken a tick
   * later. That branch is combat's (`destroy` -> bail out); a removal is not
   * combat, and an HVT riding out must read as removed, which `eliminate_hvt`
   * fails on, not as a live man standing where the truck vanished. A rider
   * removed on its own vacates its seat, so the carrier does not keep a ghost.
   */
  removeFromPlay(id: number): void {
    if (this.alive[id] !== 1) return;
    const side = this.side[id];
    this.leaveBoard(id);
    this.removed[id] = 1;
    this.releaseSlot(id);
    this.releaseTunnel(id);
    this.pendingEvents.push({ kind: 'removed', tick: this.tickCount, entity: id, side });
    if (this.passengers[id] > 0) {
      for (let i = 0; i < this.count; i++) {
        if (this.carriedBy[i] !== id || this.alive[i] !== 1) continue;
        this.carriedBy[i] = -1;
        this.passengers[id]--;
        this.removeFromPlay(i);
      }
      // The empty hull is no longer dragging or carrying anyone.
      if (this.woundLive) this.refreshSpeedMul(id);
    }
  }

  /** The bookkeeping every living unit that leaves the board WITHOUT dying shares: a mission removal
   *  (`removeFromPlay`) and a prisoner sent to the rear (GH-18, `sendToRear`). Its wounded count and its formation
   *  go, a rider gives up its seat, and `alive` flips to 0. The caller then sets its own flag (`removed` or
   *  `rearSent`) and releases the garrison slot and the route, in that order. */
  private leaveBoard(id: number): void {
    if (this.woundLive) this.forgetWounded(id);
    if (this.fmLive) this.fmForget(id); // GH-859 P1a exit: taken out of play
    // A rider taken alone gives up its seat: left set, the carrier would count a ghost aboard and
    // a later `unload` would put the missing man down on the ground.
    this.releaseSeat(id);
    this.alive[id] = 0;
  }

  /** GH-707: a living wounded (DOWN or STABILISED) is leaving play -- dead or removed -- so
   *  his side's MAX_WOUNDED_PER_SIDE count drops. Only for a unit still alive, so a second
   *  call on the same death cannot count him twice. */
  private forgetWounded(id: number): void {
    if (this.alive[id] !== 1) return;
    const st = this.woundState[id];
    if (st === WOUND_DOWN || st === WOUND_STABILISED) this.woundedAlive[this.side[id]]--;
  }

  /**
   * GH-707 Task 4 (D4): an evacuation point for `side` at (x, y). A ground carrier with
   * wounded aboard that comes within 1 tile of one of its own side's points evacuates them
   * (`stepEvacuation`). At most MAX_EVAC_POINTS; one more throws -- the mission runtime is
   * the only caller, at start, and a ninth point is an authoring error, not a fight event.
   */
  addEvacPoint(side: number, x: Fx, y: Fx): void {
    if (this.evacCount >= MAX_EVAC_POINTS) throw new Error(`addEvacPoint: at most ${MAX_EVAC_POINTS} evacuation points`);
    if (side !== 0 && side !== 1 && side !== 2) throw new Error(`addEvacPoint: side must be 0, 1 or 2, got ${side}`);
    const k = this.evacCount;
    this.evacSide[k] = side;
    this.evacX[k] = x;
    this.evacY[k] = y;
    this.evacCount = k + 1;
  }

  queueCommand(cmd: Command): void {
    // N2/F4: the eight runtime-run kinds (build, support, cancelBuild, setRally, clearRally,
    // raiseWorks, cancelWorks, priorityCall) go to their own list; the sim never runs them.
    switch (cmd.kind) {
      case 'build': case 'support': case 'cancelBuild': case 'setRally': case 'clearRally':
      case 'raiseWorks': case 'cancelWorks': case 'priorityCall':
        this.runtimeQueue.push(cmd);
        return;
      default:
        this.commandQueue.push(cmd);
    }
  }

  /** The runtime-priced commands queued since the last take, in queue order;
   *  empties the list. Shared empty array when none (no allocation). */
  takeRuntimeCommands(): readonly RuntimeCommand[] {
    if (this.runtimeQueue.length === 0) return NO_RUNTIME_COMMANDS;
    const out = this.runtimeQueue;
    this.runtimeQueue = [];
    return out;
  }

  /** The ambush radius squared when the unit is in ambush, else 0. Read-only
   *  and unhashed (N2). */
  ambushRadiusSqOf(id: number): Fx {
    return this.stance[id] === 1 ? this.ambushRadiusSq[id] : 0;
  }

  /** Put a unit in ambush: hold fire and minimum signature until a target
   *  closes to `tiles` (Q16.16). Cleared when sprung or when re-ordered. */
  setAmbush(id: number, tiles: Fx): void {
    this.stance[id] = 1;
    this.ambushRadiusSq[id] = fx.mul(tiles, tiles);
    // An ambusher is already in its firing position: when the trap springs it
    // shoots that tick, as GDD 5.7's Ashwar target requires, rather than
    // spending KNEEL_DROP_TICKS getting down in front of the column.
    this.braceDown(id);
  }

  /** N3 Task 9 (Q6): put a unit on a patrol of `wps` (2..MAX_PATROL_WAYPOINTS,
   *  checked by the caller), its next leg to the first. `stance` 2; the beat is
   *  walked by `stepPatrolStance`. Sets `patrolLive`. */
  private setPatrol(id: number, wps: readonly (readonly [Fx, Fx])[]): void {
    this.patrolLive = true;
    this.stance[id] = STANCE_PATROL;
    const base = id * MAX_PATROL_WAYPOINTS;
    for (let k = 0; k < MAX_PATROL_WAYPOINTS; k++) {
      this.patrolX[base + k] = k < wps.length ? wps[k][0] : 0;
      this.patrolY[base + k] = k < wps.length ? wps[k][1] : 0;
    }
    this.patrolCount[id] = wps.length;
    this.patrolIdx[id] = 0;
  }

  /** N3 Task 9: end a unit's patrol, if it has one, for an order branch that
   *  does not reset `stance` itself (smoke, unload, an appended move). Touches
   *  nothing else: the unit finishes whatever leg it is on. A hold or an ambush
   *  is left alone, exactly as before. Nothing without `patrolLive`. */
  private dropPatrol(id: number): void {
    if (this.patrolLive && id >= 0 && id < this.count && this.stance[id] === STANCE_PATROL) this.stance[id] = 0;
  }

  /** Is this unit on a `setStance{patrol}` beat? Read-only, for tests and the app. */
  isPatrolling(id: number): boolean {
    return this.stance[id] === STANCE_PATROL;
  }

  /** The waypoint a patroller's next leg goes to (0-based), -1 when it is not patrolling. */
  patrolIndexOf(id: number): number {
    return this.stance[id] === STANCE_PATROL ? this.patrolIdx[id] : -1;
  }

  /** How many points a patroller's beat has (2..MAX_PATROL_WAYPOINTS), 0 when it is not
   *  patrolling. Read-only, for the unit card's "on patrol -- N points" (Lane A mock, Q13). */
  patrolCountOf(id: number): number {
    return this.stance[id] === STANCE_PATROL ? this.patrolCount[id] : 0;
  }

  /**
   * N3 Task 9 (Q6): walk every `setStance{patrol}` beat -- the mission runtime's
   * `stepPatrols` rule, sim-native. A dead, routed, garrisoned, carried or buried
   * patroller holds its index. Contact: a patroller that halts to fire walks on a
   * plain move, which never stops to shoot, so one with a target (unit or
   * structure) that is still moving is halted here, keeping its patrol and its
   * interrupted leg (the index steps back one), and resumes the beat once the
   * target is gone; a vehicle fires on the move and is left as it is. Otherwise an
   * arrived patroller is sent on to its next waypoint by `applyMove(.., true)`,
   * the one move that keeps `stance`. After combat and stepSweep and before
   * movement, so a halt here is what stepBrace kneels on next tick and a new leg
   * walks this tick. A wounded (down) patroller and a LANDING aircraft hold their
   * index too. A patrolling medic stays PARKED (`setStance` parks him, GH-707): these
   * legs never pass through applyCommands, so they do not un-park him, and he walks
   * his beat without rescuing on his own. Nothing at all before `patrolLive`.
   */
  private stepPatrolStance(): void {
    if (!this.patrolLive) return;
    for (let i = 0; i < this.count; i++) {
      if (this.stance[i] !== STANCE_PATROL || this.alive[i] === 0) continue;
      if (this.routed[i] === 1 || this.prisoner[i] === 1 || this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.tunnelIn[i] >= 0) continue;
      // A downed man takes no order (applyCommands' wounded filter), and a leg issued here
      // never passes that filter, so the patrol holds for him as it does for a buried one.
      if (this.woundState[i] !== WOUND_NONE) continue;
      // A LANDING aircraft ignores a move (applyMove), so a leg would leave `moving` 0 and
      // advance the index -- with a formation pass -- every tick of the descent. Hold instead.
      if (this.airState[i] === AIR_LANDING && this.unitTypes[this.typeIdx[i]].isAir) continue;
      const n = this.patrolCount[i];
      if ((this.curTarget[i] >= 0 || this.curStructure[i] >= 0) && this.unitTypes[this.typeIdx[i]].haltsToFire) {
        if (this.moving[i] === 1) {
          this.haltUnit(i);
          this.haltAir(i);
          this.stance[i] = STANCE_PATROL; // haltUnit clears it; this halt is the patrol's own
          this.patrolIdx[i] = (this.patrolIdx[i] + n - 1) % n;
        }
        continue;
      }
      if (this.moving[i] === 1) continue;
      const k = i * MAX_PATROL_WAYPOINTS + this.patrolIdx[i];
      this.patrolIdx[i] = (this.patrolIdx[i] + 1) % n;
      this.patrolLegIds[0] = i;
      this.applyMove({ kind: 'move', ids: this.patrolLegIds, x: this.patrolX[k], y: this.patrolY[k] }, true);
    }
  }

  /** Put a unit that halts to fire straight into BRACE_KNEELING, no drop.
   *  For the two cases that start a fight already low: an ambusher, and a
   *  fighter coming up out of a tunnel shaft. A no-op for any other unit,
   *  which keeps "brace is NONE for a non-bracer" true by construction. */
  private braceDown(id: number): void {
    if (!this.unitTypes[this.typeIdx[id]].haltsToFire) return;
    this.brace[id] = BRACE_KNEELING;
    this.braceTicks[id] = 0;
    this.braceClock[id] = 0;
  }

  /** Back to BRACE_NONE, no rise: containment (a building, a vehicle, a
   *  tunnel) takes the man out of the open, and his pose with him. */
  private braceClear(id: number): void {
    this.brace[id] = BRACE_NONE;
    this.braceTicks[id] = 0;
    this.braceClock[id] = 0;
  }

  /**
   * GH-1360 S3b: stand a spawned body where the starting layout put it, facing `facing`, before the
   * first tick. Its riders move with it (`embarkAtSpawn` snapped them onto the hull). Spawn order, ids
   * and every per-entity RNG stream are untouched: this writes a position and a facing, nothing else.
   * Refused once the sim has ticked, because a mid-mission move is an order, never a placement.
   */
  placeAtStart(id: number, x: Fx, y: Fx, facing: Fx): void {
    if (this.tickCount !== 0) throw new Error('placeAtStart: only before the first tick');
    if (id < 0 || id >= this.count) throw new Error(`placeAtStart: no entity ${id}`);
    this.posX[id] = x;
    this.posY[id] = y;
    this.facing[id] = facing & 0xffff;
    if (this.passengers[id] > 0) {
      for (let i = 0; i < this.count; i++) {
        if (this.carriedBy[i] !== id) continue;
        this.posX[i] = x;
        this.posY[i] = y;
      }
    }
  }

  /** Dev/test hook: place a unit somewhere directly (sandbox tooling). */
  teleport(id: number, x: Fx, y: Fx): void {
    this.posX[id] = x;
    this.posY[id] = y;
  }

  /**
   * GH-1896: switches the aircraft-only end rule on for this world. `graceTicks` of 1,200 is the lead's 60 s. It is a room's config,
   * set once before the first tick by `buildMatchWorld` for an annihilation versus room and never by a mission, so a campaign world
   * keeps `airOnlyGrace` at 0 and runs exactly the code it ran before. Refuses a second call with another value and a call mid-match.
   */
  setAirOnlyRule(graceTicks: number): void {
    if (!Number.isInteger(graceTicks) || graceTicks < 1) throw new Error(`setAirOnlyRule: grace ${graceTicks} is not a positive whole number of ticks`);
    if (this.tickCount !== 0) throw new Error('setAirOnlyRule: the rule is a room\'s config, set before the first tick');
    if (this.airOnlyGrace !== 0 && this.airOnlyGrace !== graceTicks) throw new Error('setAirOnlyRule: already set to another grace');
    this.airOnlyGrace = graceTicks;
  }

  /** GH-1896: the grace in force, 0 while the rule is off. */
  get airOnlyRule(): number {
    return this.airOnlyGrace;
  }

  /**
   * GH-1896: whether `side` has had only aircraft alive for the whole grace and so has lost by the aircraft-only rule. False with the rule
   * off, for a side that holds (or has just fielded) a ground unit, and for a side with no unit at all (that is a wipe, and the existing
   * rule reads it). Read-only, from hashed state.
   */
  airOnlyLost(side: 0 | 1): boolean {
    if (this.airOnlyGrace === 0) return false;
    const since = this.airOnlySince[side];
    return since >= 0 && this.tickCount - since >= this.airOnlyGrace;
  }

  /** GH-1896: the aircraft-only clocks, run once a tick on the state the tick leaves. Two O(N) passes' worth in one loop, only while the rule is on. */
  private stepAirOnly(): void {
    let air0 = false;
    let air1 = false;
    let ground0 = false;
    let ground1 = false;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      const s = this.side[i];
      if (s !== 0 && s !== 1) continue;
      // A casualty is not a force: a stabilised man never bleeds out, so counting him as a ground unit would hold an aircraft-only side's clock off for ever.
      if (this.woundState[i] !== WOUND_NONE || this.unitTypes[this.typeIdx[i]].isWounded) continue;
      if (this.unitTypes[this.typeIdx[i]].isAir) {
        if (s === 0) air0 = true; else air1 = true;
      } else if (s === 0) ground0 = true; else ground1 = true;
    }
    this.airOnlySince[0] = air0 && !ground0 ? (this.airOnlySince[0] >= 0 ? this.airOnlySince[0] : this.tickCount) : -1;
    this.airOnlySince[1] = air1 && !ground1 ? (this.airOnlySince[1] >= 0 ? this.airOnlySince[1] : this.tickCount) : -1;
  }

  /**
   * GH-1438 E6 (the lead's ruling D18, Option A, 18 Nov 2026): mark `id` as a shooter that fires on civilians when it has
   * no target of the fighting sides in reach. Called by `MissionRuntime.spawnPlacement` for a side-1 placement marked
   * `fires_on_civilians`, and by nothing else: it is authored content, never a command, so no `Command` carries it and
   * no versus room can send it. Refuses a dead or a non-enemy entity (the schema and validate:data refuse the field on a
   * player or civilian placement; this is the same rule where the column is written).
   */
  setCivFire(id: number): void {
    if (id < 0 || id >= this.count || this.alive[id] === 0) throw new Error(`setCivFire: ${id} is not a living entity`);
    if (this.side[id] !== 1) throw new Error(`setCivFire: ${id} is side ${this.side[id]}; only side 1 fires on civilians`);
    this.civFire[id] = 1;
    this.civFireLive = true;
  }

  /** GH-1438 E6: whether `id` is flagged to fire on civilians (`setCivFire`). Read-only. */
  firesOnCivilians(id: number): boolean {
    return this.civFire[id] === 1;
  }

  /** GH-24, tests only: `'all'` makes stepDetection scan every target for every observer (the pre-grid loop),
   *  `'grid'` (the default) reads targets from the bucket grid, with cells of 2^`cellShift` tiles. Every choice
   *  gives the same world bit for bit; the equivalence test (`detection-grid.test.ts`) runs them against each other. */
  debugDetectionScan(mode: 'grid' | 'all', cellShift = CELL_SHIFT): void {
    DET_SCAN.set(this, { grid: new DetectionGrid(this.width, this.height, this.capacity, cellShift), all: mode === 'all' });
  }

  /** GH-24: this Sim's detection grid and switch (DET_SCAN), made on first use: once per Sim, never per tick. */
  private detectionScan(): DetectionScan {
    let d = DET_SCAN.get(this);
    if (d === undefined) {
      d = { grid: new DetectionGrid(this.width, this.height, this.capacity), all: false };
      DET_SCAN.set(this, d);
    }
    return d;
  }

  /** Dev/test hook: remove a unit as if destroyed (sandbox tooling). */
  debugKill(id: number): void {
    if (this.alive[id] === 1) this.destroy(id, -1, 'other', '');
  }

  /** Dev/test hook: disable a unit's firepower as if its weapons were
   *  knocked out (sandbox tooling). */
  debugDisableFirepower(id: number): void {
    this.firepowerKilled[id] = 1;
  }

  /** Suppress a unit directly. Tests and the sandbox only. */
  debugSuppress(id: number, amount: Fx): void {
    this.applySuppression(id, amount, false);
  }

  /** Detonate a bare splash at a point. Tests and the sandbox only. */
  debugSplash(x: Fx, y: Fx, radius: Fx, dmg: Fx, supp: Fx, by: number, exclude: number): void {
    this.splashDirect(x, y, radius, dmg, supp, by, exclude, '');
  }

  /** Advance exactly one 20 Hz tick. Returns the events it produced. */
  tick(): SimEvent[] {
    // GH-1360: only a rider put down during THIS tick is exempt; one put down between ticks (an outside call), or
    // after last tick's movement, is not.
    if (this.sepLive) this.sepOff.fill(0); // read only by sepBlockedBy, which runs only when sepLive
    // GH-976: the bell rings on the tick whose count IS the set-up clock, before this tick's commands, so an order given
    // on the bell tick is already unclamped (setupActive is false from here).
    if (this.setupLive && this.tickCount === this.setupUntil) {
      this.pendingEvents.push({ kind: 'setupBell', tick: this.tickCount });
      this.resnapBlockedGoals();
    }
    // GH-1946: men a medic delivered to the field (an evac point, a medevac) count their delay down and rejoin. FIRST in the tick, before
    // every path that hands a man off (a ground carrier's `stepEvacuation`, an air carrier's lift in `stepAirCarriers` or an unload order in
    // `applyCommands`), so the tick he is handed off counts nothing on any path and he rejoins EVAC_REJOIN_TICKS ticks later exactly.
    this.stepRecovery();
    this.applyCommands();
    // GH-1438 E1: directly after the commands and before anything reads `blocked` (digging, detection, movement,
    // the fields), so passability is fixed for the whole tick.
    this.stepGates();
    this.stepDigging();
    this.stepDetection();
    this.stepSurfacing();
    // GH-859 P1a: a ring found out on the tick before (by fire, or by a member's own spring) springs
    // BEFORE combat reads a stance, so every member fires this tick: one tick after the hit.
    if (this.fmLive) this.stepFormationContact();
    this.stepCombat();
    // GH-859 P1a: right after combat, before anything else this tick reads a facing.
    if (this.fmLive) this.stepFormationFacing();
    this.stepBrace();
    this.stepProjectiles();
    this.stepStrikes();
    this.stepKamikaze();
    // After combat and brace, like stepSweep: a `moving = 0` written here is
    // what stepBrace kneels on next tick. Before stepSweep, so an order that
    // ends here hands the unit back before the sweep looks at it.
    this.stepFocus();
    this.stepSweep();
    // N3 Task 9: after combat (its contact read) and the sweep, before movement.
    this.stepPatrolStance();
    // GH-698: immediately before movement, so a `moving = 0` written for a
    // landing, landed or lifting carrier holds against every setter above
    // (orders, stepFocus, stepSweep) for this tick's step.
    this.stepAirCarriers();
    // GH-707: bleed and crawl, before movement (a wounded takes no movement step of its
    // own: stepMovement skips him, and his crawl is a direct position write here).
    this.stepWounded();
    // GH-707 Task 5: medics after the bleed (a man who bled out this tick is not walked to)
    // and before movement, so the leg a medic is given walks this same tick.
    this.stepMedics();
    // GH-10 S2: ordered repairers, beside the medics and for the same reason: a walk given here runs this tick. Nothing before the first
    // accepted `repair` order.
    this.stepRepairers();
    // GH-859 P1b: after combat and before movement, so a checkpoint released here sends its members on this very
    // tick, and last tick's arrivals are the ones it counts (a one-tick delay, the same for every member).
    if (this.fmLive) this.stepFormationMarch();
    this.stepMovement();
    // GH-7 S1: devices answer where units moved to this tick. Nothing runs until one is placed.
    if (this.devLive) this.stepDevices();
    this.stepTransport();
    // GH-707 Task 6: aid posts count their patients down, then admit what carriers brought
    // within reach this tick -- after movement, like evacuation, and before it, so a carrier
    // standing on both a post and an evac point delivers to the post.
    this.stepAidPosts();
    // GH-707 Task 4: a ground carrier on its side's evac point, after it moved and its riders
    // with it. Nothing without wound content.
    this.stepEvacuation();
    this.stepFields();
    this.stepGarrison();
    this.stepTunnelEntry();
    // Field works: before upkeep, which reads the aura arrays every tick.
    this.stepAuras();
    // E6 G1: fuses burn BEFORE stepDemolition, so a charge set on tick T first loses a tick on
    // T+1 and falls on T + fuse_s * 20 exactly (8 s = 160 ticks).
    this.stepCharges();
    this.stepDemolition();
    this.stepUpkeep();
    // GH-18: after upkeep, which is where a man surrenders, so the guard over him counts from the surrender tick itself.
    if (this.surrenderLive) this.stepPrisoners();
    // After upkeep rather than beside stepDemolition: the pin flag latches
    // in stepUpkeep, and a charge must abort on the very tick the team is
    // pinned — one slot earlier in the order and the interruption lands a
    // tick late, which is the difference the pinned test measures.
    this.stepTunnelCharge();
    // GH-7 S3: beside it and for its reasons (a pin latched in stepUpkeep resets the clock the same tick). Nothing without devices.
    if (this.devLive) this.stepDefuse();
    // Last, so a site's builder reads this tick's `moving` and `pinned`, and a
    // site whose structure fell anywhere in this tick is freed before the next
    // tick's commands can name it.
    this.stepConstruction();
    // GH-1896: last, on the state this tick leaves. Nothing while the rule is off.
    if (this.airOnlyGrace > 0) this.stepAirOnly();
    this.tickCount++;
    const out = this.pendingEvents;
    this.pendingEvents = [];
    return out;
  }

  // ----------------------------------------------------------------- commands

  /**
   * The cached field toward (gx, gy) for one movement domain, computing it
   * on first ask.
   *
   * The domain collapses to DOMAIN_FOOT on a map with no boulders. That is
   * not an optimisation bolted on afterwards: the two masks are the same
   * array there, so a vehicle field would be a byte-identical duplicate of
   * one already in the pool.
   */
  private fieldFor(gx: number, gy: number, domain: number): number {
    const d = domain === DOMAIN_VEHICLE && !this.hasBoulders ? DOMAIN_FOOT : domain;
    const byGoal = this.fieldByGoal[d];
    const key = gy * this.width + gx;
    const existing = byGoal.get(key);
    if (existing !== undefined) {
      this.fieldLastIssued[existing] = this.tickCount;
      return existing;
    }
    let idx = this.fields.length >= MAX_FLOW_FIELDS ? this.evictableField() : -1;
    if (idx < 0) {
      idx = this.fields.length;
      this.fields.push(new FlowField(this.width, this.height));
    } else {
      // A slot dropped by recomputeFields holds key -1: nothing in the map to remove.
      this.fieldByGoal[this.fieldDomain[idx]].delete(this.fieldGoalKey[idx]);
    }
    this.fields[idx].compute(this.pathMaskFor(d), d === DOMAIN_AIR ? this.openGrid : this.elevation, gx, gy, this.fieldFootCost(d));
    this.fieldLastIssued[idx] = this.tickCount;
    this.fieldGoalKey[idx] = key;
    this.fieldDomain[idx] = d;
    byGoal.set(key, idx);
    return idx;
  }

  /**
   * The flow-field pool's KEYS, for the snapshot codec (net sim snapshot S1).
   * @internal Snapshot codec only; nothing else may call it.
   * The field bytes are not here: a keyed field is `compute(path mask, elevation,
   * goal)` of the current terrain, so `restoreFieldPool` rebuilds it.
   *
   * `slots` has one entry per pool slot, `watermark` of them. `goal` is the goal
   * tile index, or -1 for a slot `recomputeFields` unkeyed (its bytes are
   * unobservable). `lastIssued` is carried for EVERY slot, keyed or not:
   * `evictableField` picks the least-recently-issued slot and an unkeyed one
   * competes on its stale value, so which slot a later order lands in (and so
   * `fieldRef`) depends on it. `order[d]` lists domain d's slots in
   * `fieldByGoal[d]` insertion order, which is the Map's iteration order.
   */
  fieldPoolKeys(): FieldPoolKeys {
    const slots: FieldPoolKeys['slots'] = [];
    for (let i = 0; i < this.fields.length; i++) {
      slots.push({ goal: this.fieldGoalKey[i], domain: this.fieldDomain[i], lastIssued: this.fieldLastIssued[i] });
    }
    const order: number[][] = [];
    for (let d = 0; d < DOMAIN_COUNT; d++) order.push(Array.from(this.fieldByGoal[d].values()));
    return { watermark: this.fields.length, slots, order };
  }

  /**
   * @internal Snapshot codec only; nothing else may call it.
   *
   * Replaces the whole pool with the one `keys` describes, recomputing every
   * keyed field against the CURRENT masks (so call it after the terrain columns
   * are restored). Validates everything before the first write and throws on a
   * bad input; the pool is the encoding's, whatever the target already held.
   */
  restoreFieldPool(keys: FieldPoolKeys): void {
    // GH-2978: the terrain columns were just written under this sim, so its ground labels describe another map.
    this.reachFootOk = 0;
    this.reachVehicleOk = 0;
    const cells = this.width * this.height;
    const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
    const { watermark, slots, order } = keys;
    // Bounded by restore memory, not by capacity: see POOL_RESTORE_BUDGET_BYTES.
    if (!isInt(watermark) || watermark < 0 || watermark * cells * 5 > POOL_RESTORE_BUDGET_BYTES) {
      throw new Error(`field pool: watermark ${String(watermark)} is past the ${POOL_RESTORE_BUDGET_BYTES}-byte restore budget`);
    }
    if (!Array.isArray(slots) || slots.length !== watermark) throw new Error('field pool: slots do not match the watermark');
    if (!Array.isArray(order) || order.length !== DOMAIN_COUNT) throw new Error('field pool: need one order list per domain');
    let keyed = 0;
    for (let i = 0; i < watermark; i++) {
      const s = slots[i];
      if (s === null || typeof s !== 'object') throw new Error(`field pool: slot ${i} is not an object`);
      if (!isInt(s.domain) || s.domain < 0 || s.domain >= DOMAIN_COUNT) throw new Error(`field pool: slot ${i} domain ${String(s.domain)}`);
      if (!isInt(s.lastIssued) || s.lastIssued < 0 || s.lastIssued > this.tickCount) throw new Error(`field pool: slot ${i} lastIssued ${String(s.lastIssued)}`);
      if (s.goal === -1) continue;
      if (!isInt(s.goal) || s.goal < 0 || s.goal >= cells) throw new Error(`field pool: slot ${i} goal ${String(s.goal)} is off the map`);
      // `fieldFor` collapses vehicle onto foot on a map with no boulders, so no keyed slot can hold it.
      if (s.domain === DOMAIN_VEHICLE && !this.hasBoulders) throw new Error(`field pool: slot ${i} is a vehicle field on a map with no boulders`);
      keyed++;
    }
    const listed = new Uint8Array(watermark);
    let listedCount = 0;
    for (let d = 0; d < DOMAIN_COUNT; d++) {
      const list = order[d];
      if (!Array.isArray(list)) throw new Error(`field pool: order ${d} is not a list`);
      const goals = new Set<number>();
      for (const idx of list) {
        if (!isInt(idx) || idx < 0 || idx >= watermark) throw new Error(`field pool: order ${d} names slot ${String(idx)}`);
        const s = slots[idx];
        if (listed[idx] === 1) throw new Error(`field pool: slot ${idx} is listed twice`);
        if (s.goal === -1 || s.domain !== d) throw new Error(`field pool: slot ${idx} is listed in domain ${d} but is not keyed there`);
        if (goals.has(s.goal)) throw new Error(`field pool: domain ${d} has two slots for goal ${s.goal}`);
        goals.add(s.goal);
        listed[idx] = 1;
        listedCount++;
      }
    }
    if (listedCount !== keyed) throw new Error('field pool: a keyed slot is missing from the order lists');
    for (let i = 0; i < this.capacity; i++) {
      if (this.fieldRef[i] < -1 || this.fieldRef[i] >= watermark) throw new Error(`field pool: unit ${i} follows slot ${this.fieldRef[i]}, outside the pool`);
    }

    // ---- validated. Replace the pool.
    if (this.fields.length > watermark) this.fields.length = watermark;
    while (this.fields.length < watermark) this.fields.push(new FlowField(this.width, this.height));
    this.fieldGoalKey.length = watermark;
    this.fieldDomain.length = watermark;
    this.fieldLastIssued.length = watermark;
    for (const m of this.fieldByGoal) m.clear();
    for (let i = 0; i < watermark; i++) {
      this.fieldGoalKey[i] = slots[i].goal;
      this.fieldDomain[i] = slots[i].domain;
      this.fieldLastIssued[i] = slots[i].lastIssued;
    }
    for (let d = 0; d < DOMAIN_COUNT; d++) {
      const mask = this.pathMaskFor(d);
      const elev = d === DOMAIN_AIR ? this.openGrid : this.elevation;
      const foot = this.fieldFootCost(d);
      for (const idx of order[d]) {
        const goal = slots[idx].goal;
        const gx = goal % this.width;
        this.fields[idx].compute(mask, elev, gx, (goal - gx) / this.width, foot);
        this.fieldByGoal[d].set(goal, idx);
      }
    }
  }

  /** The least-recently-issued field no living unit follows and that was not
   *  itself issued THIS tick, or -1 when no such field exists.
   *
   *  The same-tick exclusion is load-bearing, not a tie-break nicety. In the
   *  move/attackMove handler, a ground field is resolved once before the
   *  per-id loop and only lands in a unit's `fieldRef` when the loop reaches
   *  a plain ground id; a mixed-type order can call `fieldFor` again for
   *  `airField`/`vField` on an EARLIER id first. At that moment the ground
   *  field is not yet referenced by anyone, so without this guard it reads
   *  as free and can be evicted out from under the order that just created
   *  it -- every field issued this tick shares `this.tickCount`, so a plain
   *  `<` comparison only protects it while an older unreferenced field still
   *  exists in the pool. Excluding same-tick fields outright means the pool
   *  can grow past MAX_FLOW_FIELDS within a single tick, on the rare occasion
   *  every idle field was issued that same tick. `fields` never shrinks --
   *  that growth is a permanent watermark, not a spike -- so what a later
   *  miss buys back is only room for eviction to work again, not a smaller
   *  array.
   *
   *  O(units + fields) per call, called once per cache miss, which is at
   *  most a few times per order. */
  private evictableField(): number {
    const live = new Uint8Array(this.fields.length);
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      const f = this.fieldRef[i];
      if (f >= 0) live[f] = 1;
    }
    let best = -1;
    for (let f = 0; f < this.fields.length; f++) {
      if (live[f] === 1) continue;
      if (this.fieldLastIssued[f] === this.tickCount) continue;
      if (best < 0 || this.fieldLastIssued[f] < this.fieldLastIssued[best]) best = f;
    }
    return best;
  }

  /** The movement domain a living unit paths in: DOMAIN_AIR for an aircraft.
   *  `maskFor` of it is still the ground the unit stands on. */
  private domainOf(id: number): number {
    return this.unitTypes[this.typeIdx[id]].pathDomain;
  }

  /** Field toward a tile for one unit's domain, snapped to ground that domain
   *  can actually stand on. The snap is what `demolish` and `garrison` need:
   *  their goal is a structure centroid, always inside its own footprint. */
  private fieldToward(id: number, tx: number, ty: number): number {
    const d = this.domainOf(id);
    const mask = this.maskFor(d);
    if (!this.snapReachableTile(id, tx, ty, mask)) this.snapOpenTile(tx, ty, mask);
    return this.fieldFor(this.snapX, this.snapY, d);
  }

  /** Scratch field for `snapReachableTile`: cost from every tile to ONE unit.
   *  Never a pooled field, never hashed, recomputed per call. */
  private approachField: FlowField | null = null;

  /**
   * `snapOpenTile`, but the open tile is picked by what it costs THIS unit to
   * walk there, not by scan order. The nearest ring that holds any tile the
   * unit can reach wins, and within it the cheapest; ties keep row-major
   * order. Without it a structure that plugs a cutting (Qarn Hadid II's
   * revetment) is approached from whichever face the scan meets first -- the
   * far one -- and the engineers walk the whole map round to reach it.
   * Returns false when the unit can reach no open tile at all (or either end
   * is off the map); the caller then falls back to the plain snap.
   */
  private snapReachableTile(id: number, gx: number, gy: number, mask: Uint8Array): boolean {
    const w = this.width;
    const h = this.height;
    if (gx < 0 || gy < 0 || gx >= w || gy >= h) return false;
    this.snapOpenTile(fx.toInt(this.posX[id]), fx.toInt(this.posY[id]), mask);
    const ux = this.snapX;
    const uy = this.snapY;
    if (ux < 0 || uy < 0 || ux >= w || uy >= h || mask[uy * w + ux] !== 0) return false;
    if (this.approachField === null) this.approachField = new FlowField(w, h);
    const field = this.approachField;
    // GH-73 B5: on the foot mask the approach is priced with the foot cost, so a face behind wire reads as the dearer one. It
    // is priced from the unit outward (tile to unit), as the climb already is: it pays the unit's own tile, not the candidate's.
    field.compute(mask, this.elevation, ux, uy, mask === this.blocked ? this.fieldFootCost(DOMAIN_FOOT) : null);
    const maxR = w > h ? w : h;
    for (let r = 0; r <= maxR; r++) {
      let best = -1;
      let bestCost = 0x7fffffff;
      const x0 = gx - r < 0 ? 0 : gx - r;
      const x1 = gx + r >= w ? w - 1 : gx + r;
      const y0 = gy - r < 0 ? 0 : gy - r;
      const y1 = gy + r >= h ? h - 1 : gy + r;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const ddx = x - gx < 0 ? gx - x : x - gx;
          const ddy = y - gy < 0 ? gy - y : y - gy;
          if ((ddx > ddy ? ddx : ddy) !== r) continue;
          const tile = y * w + x;
          if (mask[tile] !== 0) continue;
          const c = field.costAt(tile);
          if (c < bestCost) {
            bestCost = c;
            best = tile;
          }
        }
      }
      if (best >= 0) {
        this.snapX = best % w;
        this.snapY = (best - this.snapX) / w;
        return true;
      }
    }
    return false;
  }

  /**
   * The nearest open tile to (gx, gy), or (gx, gy) itself if it is already
   * open. `FlowField.compute` bails to an all-`DIR_NONE` field the instant
   * its goal tile is blocked -- and a structure's centroid, which `demolish`
   * and `garrison` both aim at, always is. Left unfixed, `stepMovement`'s
   * final-leg fallback (used whenever the field has nothing to say) walks a
   * unit in a straight line at that unreachable point and the wall-slide
   * clamp pins it against whichever face it meets first, forever, if that
   * face is nowhere near the compound's one working entrance.
   *
   * Searched by expanding Chebyshev rings so the result is the *actual*
   * nearest tile, not merely a nearby one, and scanned in a fixed row-major
   * order within each ring so two runs from the same seed pick the same tile
   * -- required by invariant 3, and unrelated to any RNG stream.
   */
  private nearestOpenTile(
    gx: number,
    gy: number,
    mask: Uint8Array = this.blocked
  ): [number, number] {
    this.snapOpenTile(gx, gy, mask);
    return [this.snapX, this.snapY];
  }

  /** GH-7 S3: where a defuse team walks for a device on tile (gx, gy): that tile when open under `mask`, else its first open
   *  4-neighbour (north, west, east, south: one tile from the device's centre, inside DEFUSE_RANGE_SQ), else the nearest open
   *  tile (out of reach: the order then holds, unworked, until the team is given another). */
  private defuseGoalTile(gx: number, gy: number, mask: Uint8Array): [number, number] {
    const w = this.width;
    if (mask[gy * w + gx] === 0) return [gx, gy];
    if (gy > 0 && mask[(gy - 1) * w + gx] === 0) return [gx, gy - 1];
    if (gx > 0 && mask[gy * w + gx - 1] === 0) return [gx - 1, gy];
    if (gx < w - 1 && mask[gy * w + gx + 1] === 0) return [gx + 1, gy];
    if (gy < this.height - 1 && mask[(gy + 1) * w + gx] === 0) return [gx, gy + 1];
    return this.nearestOpenTile(gx, gy, mask);
  }

  /**
   * GH-1112: the bell-tick re-snap. During the set-up a unit ordered across the line is held at it with `moving` 1, and the
   * other side may fortify on its goal tile (`fortify` raises a blocked structure). `applyMove` snapped that goal to open
   * ground when the order was given, so nothing re-checks it: after the bell the unit parks against the piece for good, and a
   * bot may not re-order a unit that still reads `moving` 1.
   *
   * One deterministic pass, on the bell tick only (before that tick's commands), in id order. For each walking ground unit
   * whose goal tile, or whose queued waypoint tile, is blocked for ITS domain, the point moves to the centre of the nearest
   * open tile of that domain: `applyMove`'s own rule (`snapOpenTile`, then `fromInt + HALF`), and the goal's flow field is
   * asked for again, as an order does. Integer maths only, no random draw.
   *
   * It writes only where a point is blocked, so a world with no such goal keeps its hash byte for byte. A unit whose goal is
   * a structure by design (garrison, board, demolish, charge: their goal is a footprint and their field is snapped separately)
   * and an aircraft (it flies over everything) are left alone, as are passengers and units underground.
   */
  private resnapBlockedGoals(): void {
    const w = this.width;
    const h = this.height;
    for (let id = 0; id < this.count; id++) {
      if (this.alive[id] === 0 || this.moving[id] === 0 || this.carriedBy[id] >= 0 || this.tunnelIn[id] >= 0) continue;
      // Garrison is the live skip; board, demolish and charge are belts (demolish and chargeTunnel are refused during set-up, a board goal is a carrier position, a charge goal is snapped when the order is given).
      if (this.garrisonGoal[id] >= 0 || this.boardGoal[id] >= 0 || this.demolishOrder[id] >= 0 || this.chargeOrder[id] >= 0) continue;
      const domain = this.domainOf(id);
      if (domain === DOMAIN_AIR) continue;
      const mask = this.maskFor(domain);
      const gtx = fx.toInt(this.goalX[id]);
      const gty = fx.toInt(this.goalY[id]);
      if (gtx >= 0 && gty >= 0 && gtx < w && gty < h && mask[gty * w + gtx] !== 0) {
        this.snapOpenTile(gtx, gty, mask);
        this.goalX[id] = fx.add(fx.fromInt(this.snapX), HALF);
        this.goalY[id] = fx.add(fx.fromInt(this.snapY), HALF);
        this.fieldRef[id] = this.fieldFor(this.snapX, this.snapY, domain);
      }
      const n = this.wpCount[id];
      for (let k = 0; k < n; k++) {
        const wi = id * MAX_WAYPOINTS + k;
        const wtx = fx.toInt(this.wpX[wi]);
        const wty = fx.toInt(this.wpY[wi]);
        if (wtx < 0 || wty < 0 || wtx >= w || wty >= h || mask[wty * w + wtx] === 0) continue;
        this.snapOpenTile(wtx, wty, mask);
        this.wpX[wi] = fx.add(fx.fromInt(this.snapX), HALF);
        this.wpY[wi] = fx.add(fx.fromInt(this.snapY), HALF);
      }
    }
  }

  /**
   * GH-1360 S2, the free spot (design 2026-11-15-unit-spacing-design.md, section 3.4). Where a unit of
   * `typeIdx` and `side` that APPEARS at (x, y) should stand so that its body clears every living
   * body within `reach` tiles. A pure read: it writes no sim state and draws no RNG, so calling it
   * (or not) moves no hash byte. Nothing in the sim calls it yet.
   *
   * Candidates are tried in a fixed order, the first that passes wins: the requested point, then
   * rings k = 1, 2, ... on a 0.5-tile lattice around it (Chebyshev ring k holds 8k points), each
   * ring walked clockwise from north (screen up, -y). A candidate passes when:
   *  - its tile is on the map and open on the unit's OWN mask (`maskFor(pathDomain)`: `blocked |
   *    boulder` for a wheeled type), and, inside a set-up, in `side`'s region;
   *  - it is reachable: 8-connected over that mask with no corner cutting (a flow field's rule),
   *    from the requested point's tile (or, when that tile is shut, from the first open candidate
   *    tile), inside the (reach + 1)-tile window round the request. One bounded fill per call;
   *  - its body clears every participant by the PAIR distance: the closest points of the two
   *    capsules are at least r_a + r_b apart (sum of radii, not either alone). The unit's capsule
   *    is placed at `facing`. A type with no footprint is a point.
   * Participants: alive, on the surface (not carried, garrisoned or underground), not air, with a
   * footprint. An aircraft has no body and no ground: it gets the requested point back.
   *
   * With no passing candidate, the requested point comes back: never a refusal, never a throw.
   * Integer / Q16.16 throughout. Cost: O(participants in reach + candidates x those), per call.
   *
   * `skip` (GH-1360 S3b), per entity: a body with `skip[j] !== 0` is not a participant. The starting
   * layout runs on a force that is already spawned at its authored positions, so the bodies it has
   * not laid out yet (and the asking body itself) must not block the spots it hands out.
   */
  freeSpotNear(x: Fx, y: Fx, typeIdx: number, side: number, reach: number, facing: Fx = 0, skip?: Uint8Array): [Fx, Fx] {
    const type = this.unitTypes[typeIdx];
    if (type === undefined) throw new Error(`no unit type ${typeIdx}`);
    if (type.isAir) return [x, y];
    const w = this.width;
    const h = this.height;
    const mask = this.maskFor(type.pathDomain);
    const reachFx = fx.fromInt(reach < 0 ? 0 : reach);
    // Two capsules (10) and the closest points (4): local, because an own property would need a snapshot-schema row.
    const cap = new Int32Array(10);
    const out = new Int32Array(4);
    // Participants within reach of the request, in id order.
    const part: number[] = [];
    for (let j = 0; j < this.count; j++) {
      if (this.alive[j] === 0 || this.carriedBy[j] >= 0 || this.garrisonedIn[j] >= 0 || this.tunnelIn[j] >= 0) continue;
      if (skip !== undefined && skip[j] !== 0) continue;
      const tj = this.unitTypes[this.typeIdx[j]];
      if (tj.isAir || tj.sepHalfWid <= 0) continue;
      const lim = fx.add(fx.add(reachFx, type.sepBound), tj.sepBound);
      const dx = fx.sub(this.posX[j], x);
      const dy = fx.sub(this.posY[j], y);
      if (dx > lim || dx < -lim || dy > lim || dy < -lim) continue;
      part.push(j);
    }
    const win = reach < 0 ? 1 : reach + 1;
    const cx = fx.toInt(x);
    const cy = fx.toInt(y);
    const x0 = cx - win < 0 ? 0 : cx - win;
    const x1 = cx + win >= w ? w - 1 : cx + win;
    const y0 = cy - win < 0 ? 0 : cy - win;
    const y1 = cy + win >= h ? h - 1 : cy + win;
    const ww = x1 - x0 + 1;
    let seen: Uint8Array | null = null; // the fill, made on the first open candidate
    const maxK = reach < 0 ? 0 : 2 * reach; // rings of HALF: 2 per tile
    for (let k = 0; k <= maxK; k++) {
      const n = k === 0 ? 1 : 8 * k;
      for (let i = 0; i < n; i++) {
        let ox = 0;
        let oy = 0;
        if (k > 0) {
          const m = (i + k) % n; // m = 0 is the north-west corner; i = 0 is due north
          const pos = m % (2 * k);
          const sd = (m - pos) / (2 * k);
          if (sd === 0) { ox = -k + pos; oy = -k; }
          else if (sd === 1) { ox = k; oy = -k + pos; }
          else if (sd === 2) { ox = k - pos; oy = k; }
          else { ox = -k; oy = k - pos; }
        }
        const px = fx.add(x, ox * HALF);
        const py = fx.add(y, oy * HALF);
        if (px < 0 || py < 0) continue;
        const tx = fx.toInt(px);
        const ty = fx.toInt(py);
        if (tx >= w || ty >= h || mask[ty * w + tx] !== 0) continue;
        if (this.setupActive && !this.setupOwnTile(side, tx, ty)) continue;
        if (tx < x0 || tx > x1 || ty < y0 || ty > y1) continue;
        if (seen === null) {
          // The component the request lies in: seeded at its own tile if open, else at this first open tile.
          seen = new Uint8Array(ww * (y1 - y0 + 1));
          const reqOpen = cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1 && mask[cy * w + cx] === 0;
          const sx = reqOpen ? cx : tx;
          const sy = reqOpen ? cy : ty;
          const queue = new Int32Array(seen.length);
          let qh = 0;
          let qt = 0;
          seen[(sy - y0) * ww + (sx - x0)] = 1;
          queue[qt++] = sy * w + sx;
          while (qh < qt) {
            const t = queue[qh++];
            const vx = t % w;
            const vy = (t - vx) / w;
            for (let d = 0; d < 8; d++) {
              const ddx = FS_DX[d];
              const ddy = FS_DY[d];
              const nx = vx + ddx;
              const ny = vy + ddy;
              if (nx < x0 || nx > x1 || ny < y0 || ny > y1 || mask[ny * w + nx] !== 0) continue;
              if (ddx !== 0 && ddy !== 0 && (mask[vy * w + nx] !== 0 || mask[ny * w + vx] !== 0)) continue;
              const si = (ny - y0) * ww + (nx - x0);
              if (seen[si] !== 0) continue;
              seen[si] = 1;
              queue[qt++] = ny * w + nx;
            }
          }
        }
        if (seen[(ty - y0) * ww + (tx - x0)] === 0) continue;
        // Clearance by pair distance: |closest points| >= r_a + r_b, against every participant.
        hullCapsule(px, py, facing, type.sepHalfLen, type.sepHalfWid, type.sepCentre, cap, 0);
        let clear = true;
        for (let q = 0; q < part.length && clear; q++) {
          const j = part[q];
          const tj = this.unitTypes[this.typeIdx[j]];
          hullCapsule(this.posX[j], this.posY[j], this.facing[j], tj.sepHalfLen, tj.sepHalfWid, tj.sepCentre, cap, 5);
          closestSegmentPoints(cap, 0, 5, out);
          const ex = fx.sub(out[0], out[2]);
          const ey = fx.sub(out[1], out[3]);
          const pair = fx.add(cap[4], cap[9]);
          if (fx.add(fx.mul(ex, ex), fx.mul(ey, ey)) < fx.mul(pair, pair)) clear = false;
        }
        if (clear) return [px, py];
      }
    }
    return [x, y];
  }

  /** nearestOpenTile's answer, from the last `snapOpenTile` call. Scratch,
   *  read straight after the call that wrote it, so a per-tick caller
   *  (stepFocus) allocates nothing. Never hashed. */
  private snapX = 0;
  private snapY = 0;

  /** nearestOpenTile without the tuple: writes `snapX`/`snapY`. The one
   *  search; nearestOpenTile is a wrapper over it. */
  private snapOpenTile(gx: number, gy: number, mask: Uint8Array): void {
    this.snapX = gx;
    this.snapY = gy;
    const w = this.width;
    const h = this.height;
    if (gx < 0 || gy < 0 || gx >= w || gy >= h) return;
    if (mask[gy * w + gx] === 0) return;
    const maxR = w > h ? w : h;
    for (let r = 1; r <= maxR; r++) {
      const x0 = gx - r < 0 ? 0 : gx - r;
      const x1 = gx + r >= w ? w - 1 : gx + r;
      const y0 = gy - r < 0 ? 0 : gy - r;
      const y1 = gy + r >= h ? h - 1 : gy + r;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          // Only the boundary of this ring -- the interior was already
          // checked at a smaller r.
          const ddx = x - gx < 0 ? gx - x : x - gx;
          const ddy = y - gy < 0 ? gy - y : y - gy;
          const cheb = ddx > ddy ? ddx : ddy;
          if (cheb !== r) continue;
          if (mask[y * w + x] === 0) {
            this.snapX = x;
            this.snapY = y;
            return;
          }
        }
      }
    }
    // No open tile anywhere on the map -- cannot happen on any map that has
    // a player on it, but a caller still needs a value: (gx, gy), as set.
  }

  /**
   * Tiles a new order may not put a slot on: every living same-side unit
   * outside the order that is on the surface, at its goal tile while moving
   * and at its own tile otherwise (spawn never sets a goal, so "otherwise"
   * is where it stands). Derived per order rather than kept as state: a scan
   * is O(units), orders are rare, and it needs no bookkeeping at any of the
   * sites that set `goalX` — spec §4.3's "reservation map", Deviation 1.
   */
  private reservedTilesFor(side: number, ids: readonly number[]): Uint8Array {
    const reserved = new Uint8Array(this.width * this.height);
    const inOrder = new Set(ids);
    for (let j = 0; j < this.count; j++) {
      if (this.alive[j] === 0 || this.side[j] !== side || inOrder.has(j)) continue;
      if (this.garrisonedIn[j] >= 0 || this.carriedBy[j] >= 0 || this.tunnelIn[j] >= 0) continue;
      let x = fx.toInt(this.moving[j] === 1 ? this.goalX[j] : this.posX[j]);
      let y = fx.toInt(this.moving[j] === 1 ? this.goalY[j] : this.posY[j]);
      // GH-859 P1b (Ruling 5, spec §4.4): a formation member on a march is bound for its LAST queued tile, so
      // that is what it reserves. One array read per member; closes Deviation 1 for formation orders only.
      if (this.fmLive && this.fmGroup[j] >= 0 && this.wpCount[j] > 0) {
        const k = j * MAX_WAYPOINTS + this.wpCount[j] - 1;
        x = fx.toInt(this.wpX[k]);
        y = fx.toInt(this.wpY[k]);
      }
      if (x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
      reserved[y * this.width + x] = 1;
    }
    return reserved;
  }

  /** What `halt` writes for one unit, after it has left any building. */
  private haltUnit(id: number): void {
    this.garrisonGoal[id] = -1;
    // And a boarding order: stepTransport re-sets `moving` every tick
    // to chase the carrier while `boardGoal` is latched, so a rider
    // halted on its way to a vehicle walked on to it -- measured 15.9
    // tiles in 10 s (orders-obeyed.test.ts). `demolishOrder` and
    // `chargeOrder` are left alone on purpose: their steps only ever
    // STOP a unit in range, never start one, so a halt already holds
    // them (pinned beside the boarding test).
    this.boardGoal[id] = -1;
    this.wpCount[id] = 0;
    this.moving[id] = 0;
    this.fieldRef[id] = -1;
    // A halted unit stays halted (the lead's ruling, 2026-10-11). The
    // attack-move latch has to go with `moving`: left set, stepSweep
    // read an idle attack-mover with a remembered contact and walked it
    // off again on the very next tick -- measured 9 / 11 / 28 tiles
    // away 10 s after a halt for inf_squad / mbt_lavi / jeep_shoded.
    this.attackMove[id] = 0;
    this.sweepOrder[id] = 0;
    this.engaging[id] = 0;
    this.stance[id] = 0;
  }

  /** The `move` / `attackMove` order (moved here whole from `applyCommands` for
   *  N3 Task 9). `patrolLeg` is true only for a leg `stepPatrolStance` issues
   *  itself, the one move that does not reset `stance`: every other caller is a
   *  command off the queue, and "any order overrides a held stance". */
  private applyMove(cmd: Extract<Command, { kind: 'move' | 'attackMove' }>, patrolLeg: boolean): void {
    const gx = this.clampX(cmd.x);
    const gy = this.clampY(cmd.y);
    // A goal no GROUND unit can stand on has to become one that it can.
    // `demolish`, `garrison` and `chargeTunnel` all snap through
    // nearestOpenTile already; `move` was the one goal-setter that did
    // not, and it is the one that could least afford to skip it, because
    // move is the only order whose *completion* is a position test.
    // stepMovement clears `moving` and shifts the waypoint queue on
    // `nx === goalX && ny === goalY` alone, so a goal inside a wall is
    // never reached: the all-DIR_NONE field drops the unit onto the
    // straight-line fallback, the wall-slide clamp parks it flush against
    // the first face on that line, and it stands there with `moving === 1`
    // for the rest of the mission — taking every waypoint queued behind it
    // with it.
    //
    // The GOAL moves here, not just the field. Routing the field alone is
    // enough for demolish and garrison, whose arrival tests are range
    // checks against the true centroid; for move it would only relocate
    // the freeze to the open tile next door, since dirs[fieldGoal] is
    // DIR_NONE too and the last leg beelines into the wall regardless.
    const tx = fx.toInt(gx);
    const ty = fx.toInt(gy);
    const [fgx, fgy] = this.nearestOpenTile(tx, ty);
    // A vehicle snaps against its OWN mask, because a boulder is open
    // ground to a rifleman and a wall to a tank: the same right-click
    // resolves to different tiles for the two, and each domain's tile is
    // where that domain's rank of the formation is anchored. `move` is
    // the one order whose completion is a position test, so a vehicle
    // goal left on a tile it can never stand on is the freeze described
    // above, arriving by a different door. Resolved once per order, and
    // deliberately with no `hasBoulders` shortcut of its own: on a
    // boulder-free map the two masks are the same array, so this arrives
    // at the same tile the foot snap did. One collapse, in one place, is
    // the only kind a test can pin.
    const [vgx, vgy] = this.nearestOpenTile(tx, ty, this.blockedVehicleMask);
    // An EXACT order opts out of the formation: it keeps the point it was
    // given and every unit in it gets that same goal. It is how the sim
    // shepherds a unit to a point one of its own rules has already chosen
    // — `CivilianFlight` sending a family to the refuge — where spreading
    // the order would move a unit off ground the rule picked, and off the
    // evacuation zone drawn around it. Never set on a player order. Note
    // it opts out of being PLACED, not out of being avoided:
    // `reservedTilesFor` is untouched, so an exact goal still holds its
    // tile against everybody else's slots.
    //
    // The three lines below are the goal resolution this branch had
    // before formations (75461bc), kept whole rather than re-derived: the
    // exact point when the click tile is open for that domain, the
    // centre of that domain's snapped tile when it is not, and the raw
    // point for air, which hovers over rock as happily as over road.
    const exact = cmd.exact === true;
    const snapped = fgx !== tx || fgy !== ty;
    const vSnapped = vgx !== tx || vgy !== ty;
    const sgx = snapped ? fx.add(fx.fromInt(fgx), HALF) : gx;
    const sgy = snapped ? fx.add(fx.fromInt(fgy), HALF) : gy;
    const xgx = vSnapped ? fx.add(fx.fromInt(vgx), HALF) : gx;
    const xgy = vSnapped ? fx.add(fx.fromInt(vgy), HALF) : gy;
    // One slot per unit (formation.ts): a group order lands as a
    // formation around the click — vehicles and aircraft on the clicked
    // row, infantry in the ranks behind — instead of every unit
    // converging on the one point.
    //
    // AIR is not exempt on this path, deliberately. A drone ordered onto a
    // blocked tile used to keep the raw point and the raw (all-DIR_NONE)
    // field, which flew it to the rock it was told to hover over; that is
    // a coherent order and it is simply not expressible as a slot. It now
    // takes the foot-snapped click tile and the foot mask like everything
    // else, with `front` set so it leads the ranks rather than queueing up
    // behind the infantry. (The exemption survives on the exact path
    // above, which is not placing anything.)
    // GH-859 P1a: -1 is today's order, exactly (absent, unknown, exact, verb mismatch). Nothing below
    // reads `formation` except through this index.
    const tplIdx = this.templateFor(cmd);
    const members: FormationUnit[] = [];
    // GH-1807: the plain order's origin is the mean of the members' RAW positions, summed in Fx and read once as a tile
    // (`tileOfMean`), not the mean of each member's floored tile. Flooring each member first, then dividing with
    // truncation, rounded the origin toward low x and y in BOTH ends of a point-symmetric map, so the half-turned world
    // framed its group a tile off the exact image and the two ends sat at different slots.
    let sumX = 0;
    let sumY = 0;
    // The same centroid over the members a template places (class not none), for the template branch. Summed in
    // raw Fx and floored ONCE, after the divide (GH-859 P1c): flooring each member's tile first rounds both ends
    // of a point-symmetric map toward low x and y, so the frame was not end-symmetric. (GH-1807 gave the plain order and
    // the loose units the same treatment, with a tie rule that is also end-symmetric: `tileOfMean`.)
    let tSumX = 0;
    let tSumY = 0;
    let tCount = 0;
    // GH-859 P1b (M6): an id named twice is one placeable member. Allocated by a template order only.
    const tSeen = tplIdx >= 0 ? new Set<number>() : null;
    // GH-859: the classes this formation leaves out. A unit of one is no member of the template order: it is
    // seated by the plain grid beside it, as a separate plain order to the same click would seat it (the lead's
    // Q2-ALT, 1 Nov). `loose` and its centroid sums exist only for an order that names a formation with an `exclude`.
    const leaves = tplIdx >= 0 && this.formationTypes[tplIdx].excludeMask !== 0 ? this.formationTypes[tplIdx] : null;
    const loose: FormationUnit[] | null = leaves !== null ? [] : null;
    let lSumX = 0;
    let lSumY = 0;
    for (const id of exact ? [] : cmd.ids) {
      // A passenger is inside a vehicle and does not walk anywhere: the
      // carrier decides where it goes, and `unload` is how it gets out.
      // This used to disembark instead, which made the ordinary workflow
      // fail — a box-select still holds the infantry after they board, so
      // the next right-click dumped them in the road while the APC drove
      // off. They are already untargetable while aboard; being immune to
      // movement orders is the same idea. Refused HERE, where the members
      // are gathered, so a passenger is not handed a slot on the ground
      // either — the loop below then skips it for having none.
      if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1 || this.carriedBy[id] >= 0) continue;
      const utype = this.unitTypes[this.typeIdx[id]];
      // GH-698: a LANDING aircraft ignores a move outright -- no slot here,
      // nothing written below. #706: any air type, since a forced landing
      // brings a gunship down too.
      if (utype.isAir && this.airState[id] === AIR_LANDING) continue;
      const front = utype.isAir || utype.moveDomain === DOMAIN_VEHICLE;
      const member: FormationUnit = { id, domain: utype.isAir ? DOMAIN_FOOT : utype.moveDomain, front };
      members.push(member);
      // Where this unit will be coming FROM: its last queued point when
      // the order appends to a route, otherwise where it stands. Their
      // centroid is the only thing that fixes which way the ranks face,
      // so an appended leg has to be measured from the end of the leg
      // before it and not from a unit still standing on the start line.
      const queued = cmd.append === true && this.moving[id] === 1;
      const n = this.wpCount[id];
      const fromX = queued
        ? n > 0
          ? this.wpX[id * MAX_WAYPOINTS + n - 1]
          : this.goalX[id]
        : this.posX[id];
      const fromY = queued
        ? n > 0
          ? this.wpY[id * MAX_WAYPOINTS + n - 1]
          : this.goalY[id]
        : this.posY[id];
      sumX += fromX;
      sumY += fromY;
      // Side 2 (civilians, neutrals) is never placed; class none ignores the order.
      if (tSeen !== null && utype.fmClass !== FM_CLASS_NONE && this.side[id] <= 1 && !tSeen.has(id)) {
        tSeen.add(id);
        if (leaves !== null && loose !== null && fmExcludes(leaves, utype.fmClass)) {
          // Left out: not counted toward `min_members`, not in the template's centroid; the plain grid's own
          // origin (`tileOfMean`), over these units alone (a separate plain order's), is what frames its rows.
          loose.push(member);
          lSumX += fromX;
          lSumY += fromY;
        } else {
          tSumX += fromX;
          tSumY += fromY;
          tCount++;
        }
      }
    }
    const slots = new Map<number, [number, number]>();
    // The template branch (GH-859 P1a): fewer placeable members than the formation's minimum falls
    // through to the plain order below, and nothing here has been written yet.
    let placed: Map<number, TemplateSlot> | null = null;
    let ringRadius = 0;
    // GH-859 P1b: the march. Slots of checkpoints 1..n-1 (the intermediate ones) in `legSlots`, checkpoint k's tile
    // in `cpX/cpY`; `slots` and `placed` stay the FINAL checkpoint's, which is P1a's whole answer when n is 1.
    // A plain order (tplIdx -1) allocates none of the three: they point at shared empty arrays, which nothing pushes to.
    let legSlots: readonly Map<number, [number, number]>[] = NO_LEG_SLOTS;
    let cpX: readonly number[] = NO_CHECKPOINT_TILES;
    let cpY: readonly number[] = NO_CHECKPOINT_TILES;
    let travelFace = FM_FACING_NONE;
    if (tplIdx >= 0 && tCount >= this.formationTypes[tplIdx].minMembers) {
      this.fmLive = true;
      const tpl = this.formationTypes[tplIdx];
      const units: TemplateUnit[] = [];
      const uSeen = new Set<number>();
      for (const m of members) {
        const ut = this.unitTypes[this.typeIdx[m.id]];
        if (ut.fmClass === FM_CLASS_NONE || fmExcludes(tpl, ut.fmClass) || this.side[m.id] > 1 || uSeen.has(m.id)) continue;
        uSeen.add(m.id);
        units.push({ id: m.id, domain: m.domain, cls: ut.fmClass, vehicle: !ut.isAir && ut.moveDomain === DOMAIN_VEHICLE, air: ut.isAir });
      }
      const cenX = fx.toInt((tSumX - (tSumX % tCount)) / tCount);
      const cenY = fx.toInt((tSumY - (tSumY % tCount)) / tCount);
      // Rulings 1 and 2: walk the lead domain's route field from the centroid to the click, and cut it into
      // checkpoints. An appended order, a missing route or a short one is one checkpoint (P1a, whole).
      let startX = cenX;
      let startY = cenY;
      const cuts: number[] = [];
      if (cmd.append !== true) {
        const vehicleLead = units.some((u) => u.vehicle);
        const lead = vehicleLead ? DOMAIN_VEHICLE : DOMAIN_FOOT;
        const [sx, sy] = this.nearestOpenTile(cenX, cenY, vehicleLead ? this.blockedVehicleMask : this.blocked);
        const goalTx = vehicleLead ? vgx : fgx;
        const goalTy = vehicleLead ? vgy : fgy;
        // Read now and not kept: the next fieldFor may recycle the slot.
        const route = routeWalk(this.fields[this.fieldFor(goalTx, goalTy, lead)].dirs, this.width, this.height, sx, sy, goalTx, goalTy);
        if (route !== null && route.length > 0) {
          startX = sx;
          startY = sy;
          for (const at of checkpointsOf(route.length, tpl.legTiles, MAX_WAYPOINTS + 1)) cuts.push(route[at]);
        }
      }
      const nLegs = cuts.length > 0 ? cuts.length : 1;
      const legSlotsW: Map<number, [number, number]>[] = [];
      const cpXW: number[] = [];
      const cpYW: number[] = [];
      legSlots = legSlotsW;
      cpX = cpXW;
      cpY = cpYW;
      const w = this.width;
      let none: Uint8Array | null = null; // an intermediate checkpoint reserves nothing: one all-zero mask per order
      let prevX = startX;
      let prevY = startY;
      for (let k = 0; k < nLegs - 1; k++) {
        if (none === null) none = new Uint8Array(w * this.height);
        const tile = cuts[k];
        const tx2 = tile % w;
        const ty2 = (tile - tx2) / w;
        const [ofx, ofy] = this.nearestOpenTile(tx2, ty2);
        const [ovx, ovy] = this.nearestOpenTile(tx2, ty2, this.blockedVehicleMask);
        const mid = assignTemplate(
          {
            width: w,
            height: this.height,
            masks: [this.blocked, this.blockedVehicleMask],
            origins: [
              [ofx, ofy],
              [ovx, ovy],
            ],
            clickX: ofx,
            clickY: ofy,
            fromX: prevX,
            fromY: prevY,
            units,
            reserved: none,
            cover: this.cover,
          },
          tpl,
        );
        const m = new Map<number, [number, number]>();
        for (const sl of mid.slots) m.set(sl.id, [sl.x, sl.y]);
        legSlotsW.push(m);
        cpXW.push(tx2);
        cpYW.push(ty2);
        prevX = tx2;
        prevY = ty2;
      }
      const reservedOut = this.reservedTilesFor(this.side[units[0].id], cmd.ids);
      const res = assignTemplate(
        {
          width: this.width,
          height: this.height,
          masks: [this.blocked, this.blockedVehicleMask],
          origins: [
            [fgx, fgy],
            [vgx, vgy],
          ],
          clickX: fgx,
          clickY: fgy,
          fromX: prevX,
          fromY: prevY,
          units,
          reserved: reservedOut,
          cover: this.cover,
        },
        tpl,
      );
      placed = new Map<number, TemplateSlot>();
      for (const sl of res.slots) {
        slots.set(sl.id, [sl.x, sl.y]);
        placed.set(sl.id, sl);
      }
      // The units the formation leaves out take the plain grid to the same click, after the template has its
      // tiles (the order a separate plain order issued second would see): the tiles of everyone outside this order
      // and every final slot just given are reserved. `reservedOut` is this order's own array, read by nothing after.
      if (loose !== null && loose.length > 0) {
        for (const sl of res.slots) reservedOut[sl.y * this.width + sl.x] = 1;
        const ln = loose.length;
        const seated = assignFormation({
          width: this.width,
          height: this.height,
          masks: [this.blocked, this.blockedVehicleMask],
          origins: [
            [fgx, fgy],
            [vgx, vgy],
          ],
          clickX: fgx,
          clickY: fgy,
          fromX: tileOfMean(lSumX, ln, this.width),
          fromY: tileOfMean(lSumY, ln, this.height),
          units: loose,
          reserved: reservedOut,
        });
        for (const s of seated) slots.set(s.id, [s.x, s.y]);
      }
      legSlotsW.push(slots);
      cpXW.push(fgx);
      cpYW.push(fgy);
      ringRadius = res.ringRadius;
      // Ruling 9: `travel` is the direction of the last leg, eight-way (the slot frame is axis-quantised).
      if (tpl.face === FM_FACE_TRAVEL) travelFace = eighthToward(fgx - prevX, fgy - prevY);
    }
    const marching = legSlots.length > 1;
    if (placed === null && members.length > 0) {
      const n = members.length;
      const assigned = assignFormation({
        width: this.width,
        height: this.height,
        masks: [this.blocked, this.blockedVehicleMask],
        origins: [
          [fgx, fgy],
          [vgx, vgy],
        ],
        clickX: fgx,
        clickY: fgy,
        // GH-1807: the tile that holds the members' mean position, with an end-symmetric tie (`tileOfMean`): the
        // half-turned group gets the half-turned origin, so the approach axis and the slot grid are the same frame
        // turned through the map centre.
        fromX: tileOfMean(sumX, n, this.width),
        fromY: tileOfMean(sumY, n, this.height),
        units: members,
        // An order's ids are single-side by construction (a player or a
        // script never mixes sides in one command), so the first member
        // stands in for all of them here.
        reserved: this.reservedTilesFor(this.side[members[0].id], cmd.ids),
      });
      for (const s of assigned) slots.set(s.id, [s.x, s.y]);
    }
    const attack = cmd.kind === 'attackMove' ? 1 : 0;
    const sweep = cmd.kind === 'attackMove' && cmd.sweep === true ? 1 : 0;
    // Ids the template order actually wrote (an order-time list, template branch only).
    const written: number[] = [];
    for (const id of cmd.ids) {
      if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1) continue; // broken troops aren't listening
      const utype = this.unitTypes[this.typeIdx[id]];
      // GH-698: a move cancels an air carrier's land plan -- except while
      // LANDING, which ignores it before any write (a goal, field or
      // attack-move latch left behind would let stepSweep/stepFocus lift
      // it once landed). Before the append fast-path: an appended leg
      // behind a land order would otherwise land the carrier on the
      // waypoint, wherever that is. #706: any air type (a non-carrier's want
      // is always NONE, so only the LANDING rule bites).
      if (utype.isAir) {
        if (this.airState[id] === AIR_LANDING) continue;
        const want = this.airWant[id];
        if (want === AIR_WANT_LOAD || want === AIR_WANT_UNLOAD || want === AIR_WANT_UNLOAD_AT) this.airWant[id] = AIR_WANT_NONE;
      }
      const slot = exact ? undefined : slots.get(id);
      // GH-859: a unit the formation leaves out has its plain slot and nothing of the march: it goes straight to it,
      // joins no group and queues no checkpoint, whatever the rest of the order does.
      const looseId = placed !== null && leaves !== null && fmExcludes(leaves, utype.fmClass);
      const marches = marching && !looseId;
      // A passenger is not going anywhere on its own feet either way: on
      // the formation path it claimed no slot, and on the exact path it
      // is refused here.
      if (exact ? this.carriedBy[id] >= 0 : slot === undefined) continue;
      let ux: Fx;
      let uy: Fx;
      // The point is resolved here; the FIELD toward it is not. Only the
      // goal tile and the domain to path it on are carried down, because
      // an appended order stores `ux/uy` as a waypoint and returns — the
      // field is recomputed when that waypoint activates on arrival. A
      // `fieldFor` call up here would therefore sweep 2304 cells per
      // appended unit for a result nothing ever reads, and leave it in
      // the pool for eviction to clear.
      //
      // `slot === undefined` here means the EXACT path: on the formation
      // path a member always has a slot by construction (it would not be
      // in `members` otherwise), and the guard above already `continue`d
      // away anyone the formation path left without one.
      let ufx: number;
      let ufy: number;
      let ufd: number;
      // On a march the goal is checkpoint 1's slot; a member with no slot there takes the checkpoint's tile.
      const first = marches && slot !== undefined ? legSlots[0].get(id) ?? [cpX[0], cpY[0]] : slot;
      if (slot === undefined || first === undefined) {
        if (snapped && utype.isAir) {
          ux = gx;
          uy = gy;
          ufx = tx;
          ufy = ty;
          ufd = DOMAIN_AIR;
        } else if (utype.moveDomain === DOMAIN_VEHICLE) {
          ux = xgx;
          uy = xgy;
          ufx = vgx;
          ufy = vgy;
          ufd = DOMAIN_VEHICLE;
        } else {
          ux = sgx;
          uy = sgy;
          ufx = fgx;
          ufy = fgy;
          ufd = utype.pathDomain; // DOMAIN_FOOT, or DOMAIN_AIR for an aircraft
        }
      } else {
        // A unit whose slot IS the tile under the cursor keeps the exact
        // point clicked, fraction and all — snapping that to a tile centre
        // would be a different order from the one issued, and it is the one
        // case where nothing is bought by moving it: the tile is this
        // unit's alone either way. Everyone the formation displaced takes
        // its slot's centre, because a displaced unit has no clicked point
        // of its own to keep.
        const onClick = !marches && first[0] === tx && first[1] === ty;
        ux = onClick ? gx : fx.add(fx.fromInt(first[0]), HALF);
        uy = onClick ? gy : fx.add(fx.fromInt(first[1]), HALF);
        ufx = first[0];
        ufy = first[1];
        ufd = utype.pathDomain;
      }
      // Appending to a unit already under way queues the point instead of
      // overriding it: that is how a player draws a route round a block.
      if (cmd.append === true && this.moving[id] === 1) {
        const n = this.wpCount[id];
        if (n < MAX_WAYPOINTS) {
          const k = id * MAX_WAYPOINTS + n;
          this.wpX[k] = ux;
          this.wpY[k] = uy;
          this.wpAttack[k] = attack;
          this.wpSweep[k] = sweep;
          this.wpCount[id] = n + 1;
          // Only a leg that was stored makes the unit a member: a full queue drops the waypoint, and
          // a member whose slot was never kept would spring-stance at its old final waypoint.
          if (placed !== null && !looseId) written.push(id);
        }
        // N3 Task 9: an appended leg is a new order too -- the patrol ends, and the
        // unit walks its current leg and then the appended route. (This fast-path
        // never reached the stance reset below, so a hold or ambush, which never
        // has `moving` 1, could not notice; a patroller nearly always does.)
        this.dropPatrol(id);
        continue;
      }
      // (A passenger never reached here: the guard above turned it away —
      // no slot on the formation path, refused outright on the exact one.)
      // (Buried units were already dropped where the ids expanded, above
      // the append fast-path — the earth's refusal is not per-branch.)
      this.wpCount[id] = 0; // a fresh order replaces the whole path
      this.sepWait[id] = 0; // GH-421: a fresh order starts with a closed valve
      this.sepLast[id] = 0;
      if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
      this.boardGoal[id] = -1;
      this.garrisonGoal[id] = -1;
      // Sending the unit somewhere cancels a demolition it was told to do:
      // otherwise the designation survives the player changing their mind
      // and fires again the moment the unit next halts near that building.
      this.demolishOrder[id] = -1;
      this.breachOrderEnds(id); // GH-3031
      // A charge designation dies with the same change of mind, or the
      // team quietly resumes the countdown the next time it halts within
      // reach of that route's spoil.
      this.chargeOrder[id] = -1;
      this.chargeTicks[id] = 0;
      this.defuseOrder[id] = -1;
      this.defuseTicks[id] = 0;
      this.goalX[id] = ux;
      this.goalY[id] = uy;
      // Asked for and stamped into `fieldRef` in one statement, so no
      // other `fieldFor` can run between the two: the pool reuses any
      // field no living unit references, and a field issued but not yet
      // stamped is exactly that. (`evictableField`'s same-tick exclusion
      // is the other half of that guarantee.)
      this.fieldRef[id] = this.fieldFor(ufx, ufy, ufd);
      this.moving[id] = 1;
      this.attackMove[id] = attack;
      this.sweepOrder[id] = sweep;
      this.engaging[id] = 0;
      // Any order overrides a held stance -- a patrol included. A leg the patrol
      // issues itself (`stepPatrolStance`, `patrolLeg`) is the one move that keeps it.
      if (!patrolLeg) this.stance[id] = 0;
      if (marches) {
        // Checkpoints 2..n queue behind the goal as ordinary waypoints; the last is the click (the exact
        // point when the member's slot is the clicked tile, as a single-checkpoint order keeps it).
        const base = id * MAX_WAYPOINTS;
        for (let k = 1; k < legSlots.length; k++) {
          const sl = legSlots[k].get(id) ?? [cpX[k], cpY[k]];
          const onClick = k === legSlots.length - 1 && sl[0] === tx && sl[1] === ty;
          this.wpX[base + k - 1] = onClick ? gx : fx.add(fx.fromInt(sl[0]), HALF);
          this.wpY[base + k - 1] = onClick ? gy : fx.add(fx.fromInt(sl[1]), HALF);
          this.wpAttack[base + k - 1] = attack;
          this.wpSweep[base + k - 1] = sweep;
        }
        this.wpCount[id] = legSlots.length - 1;
      }
      if (placed !== null && !looseId) written.push(id);
    }
    if (placed !== null && written.length > 0) this.fmJoin(tplIdx, written, placed, ringRadius, legSlots.length, travelFace);
  }

  /** The formation id named by `cmd` as an index into `formationTypes`, or -1 when the order is today's
   *  plain one: no `formation`, an id this world does not hold, an `exact` order, or a verb the
   *  formation is not for (an `attackMove` naming a `move` formation, or the reverse). */
  private templateFor(cmd: Extract<Command, { kind: 'move' | 'attackMove' }>): number {
    const id = cmd.formation;
    if (id === undefined || cmd.exact === true) return -1;
    for (let k = 0; k < this.formationTypes.length; k++) {
      const f = this.formationTypes[k];
      if (f.id !== id) continue;
      const verb = cmd.kind === 'move' ? FM_VERB_MOVE : FM_VERB_ATTACK;
      return f.verb === FM_VERB_EITHER || f.verb === verb ? k : -1;
    }
    return -1;
  }

  /** After a template order has written its goals: each written member takes its rest facing and
   *  arrival stance, and the group takes the lowest free row of the side (none free: a degraded order,
   *  with shape, facing and stance but no group, so no shared spring). Order-time only. */
  private fmJoin(
    tplIdx: number,
    written: readonly number[],
    placed: ReadonlyMap<number, TemplateSlot>,
    ringRadius: number,
    legs: number,
    travelFace: number,
  ): void {
    const tpl = this.formationTypes[tplIdx];
    // The group takes the side of its first written id: an order is single-side by construction, as the
    // plain path assumes with `reservedTilesFor` (versus checks ownership; a mixed order is the caller's).
    const side = this.side[written[0]];
    const base = side * MAX_FORMATION_GROUPS_PER_SIDE;
    let g = -1;
    for (let k = 0; k < MAX_FORMATION_GROUPS_PER_SIDE; k++) {
      if (this.fgLive[base + k] === 0) {
        g = base + k;
        break;
      }
    }
    let joined = 0;
    for (const id of written) {
      const sl = placed.get(id);
      const ut = this.unitTypes[this.typeIdx[id]];
      // `travel` is the last leg's eight-way direction (Ruling 9); an aircraft's slot has no facing at all.
      this.restFacing[id] = sl === undefined ? FM_FACING_NONE : tpl.face === FM_FACE_TRAVEL && sl.face !== FM_FACING_NONE && travelFace !== FM_FACING_NONE ? travelFace : sl.face;
      // The stance belongs to the ring (an ambush) or to ground members (a hold); an aircraft takes none.
      let arrive = 0;
      if (!ut.isAir) {
        if (tpl.arriveStance === FM_ARRIVE_AMBUSH) {
          if (tpl.elements[tpl.elementOfClass[ut.fmClass]].kind === FM_SHAPE_RING) arrive = FM_ARRIVE_AMBUSH + ringRadius;
        } else arrive = tpl.arriveStance;
      }
      this.fmArrive[id] = arrive;
      // An id named twice in one order is written twice but is one member: count it once.
      if (g >= 0 && this.fmGroup[id] !== g) {
        this.fmGroup[id] = g;
        joined++;
      }
      // Heading to checkpoint 1, on no duty (a P1b column; fmForget cleared them on the way out of any old group).
      this.fmLeg[id] = 1;
      this.fmDuty[id] = FM_DUTY_NONE;
    }
    if (g >= 0) {
      this.fgLive[g] = 1;
      this.fgSide[g] = side;
      this.fgType[g] = tplIdx;
      this.fgState[g] = FM_MARCH;
      this.fgPending[g] = 0;
      this.fgMembers[g] = joined;
      this.fgLegs[g] = legs;
      this.fgRelease[g] = 0;
      this.fgDress[g] = 0;
      this.fgAtCp[g] = 0;
      this.fgPace[g] = tpl.pace === FM_PACE_NONE ? 0 : this.groupPace(g);
    }
  }

  /** The effective step of a living ground unit, `stepMovement`'s first two lines (GH-707 `speedMul`, #706 slowed
   *  running gear) and nothing after them. Byte-identical to what `stepMovement` computed inline. */
  private baseStep(i: number): Fx {
    // GH-707 Task 4: a medic carrying a wounded drags or stretchers him (`speedMul`). The
    // column is ONE for every unit without wound content, and fx.mul(x, ONE) === x exactly
    // (bh 1, bl 0: (ah << 16) + al), so this is the identity there.
    let step = fx.mul(this.unitTypes[this.typeIdx[i]].stepPerTick, this.speedMul[i]);
    // #706: slowed running gear, an integer percent of the Q16.16 step, by the
    // tree's integer-divide idiom (`fixed.ts:119`): no float is produced. The
    // product stays far inside int32 (a step is under 0.2 tile, ~13000 raw).
    if (this.mobilityDamaged[i] === 1) {
      const p = step * MOB_DAMAGED_PCT;
      step = (p - (p % 100)) / 100;
    }
    return step;
  }

  /** The group's pace (Ruling 8): the minimum `baseStep` over its living ground members that are not on a call,
   *  0 when it has none. One O(count) scan, at order time and at each release. */
  private groupPace(g: number): Fx {
    let pace = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.fmGroup[i] !== g || this.alive[i] === 0 || this.fmDuty[i] >= FM_DUTY_OUT || this.unitTypes[this.typeIdx[i]].isAir) continue;
      const step = this.baseStep(i);
      if (pace === 0 || step < pace) pace = step;
    }
    return pace;
  }

  /** The one exit from a formation (GH-859 P1a): membership, rest facing and arrival stance go, and a
   *  row whose last member leaves is freed (every column back to zero). Callers guard on `fmLive`. */
  private fmForget(id: number): void {
    this.restFacing[id] = FM_FACING_NONE;
    this.fmArrive[id] = 0;
    const g = this.fmGroup[id];
    const duty = this.fmDuty[id];
    this.fmDuty[id] = FM_DUTY_NONE;
    this.fmLeg[id] = 0;
    this.fmHomeX[id] = 0;
    this.fmHomeY[id] = 0;
    if (g < 0) return;
    // A member leaving a dress is no longer waited for; one leaving a sortie or a rescue no longer away.
    if (duty === FM_DUTY_WAIT) {
      if (this.fgAtCp[g] > 0) this.fgAtCp[g]--;
      // The dress clock counts while someone waits: with nobody left waiting it starts again from the next arrival.
      if (this.fgAtCp[g] === 0) this.fgDress[g] = 0;
    } else if (duty >= FM_DUTY_OUT) {
      if (this.fgAway[g] > 0) this.fgAway[g]--;
    }
    this.fmGroup[id] = -1;
    if (this.fgMembers[g] > 0) this.fgMembers[g]--;
    if (this.fgMembers[g] === 0) {
      this.fgLive[g] = 0;
      this.fgSide[g] = 0;
      this.fgType[g] = 0;
      this.fgState[g] = 0;
      this.fgPending[g] = 0;
      this.fgLegs[g] = 0;
      this.fgRelease[g] = 0;
      this.fgDress[g] = 0;
      this.fgQuiet[g] = 0;
      this.fgAtCp[g] = 0;
      this.fgAway[g] = 0;
      this.fgCalled[g] = 0;
      this.fgPace[g] = 0;
      this.fgCallX[g] = 0;
      this.fgCallY[g] = 0;
    }
  }

  /** `id` has stopped on its final goal (`finishLeg`): the formation's arrival stance, once. An ambush
   *  arrives only while its group has not sprung: a trap found out is not set again. */
  private fmArrived(id: number): void {
    const code = this.fmArrive[id];
    this.fmArrive[id] = 0;
    if (code >= FM_ARRIVE_AMBUSH) {
      const g = this.fmGroup[id];
      if (g >= 0 && this.fgState[g] === FM_SPRUNG) return;
      this.setAmbush(id, fx.fromInt(code - FM_ARRIVE_AMBUSH));
    } else if (code !== 0) {
      this.haltUnit(id);
    }
  }

  /** A group member made contact (GH-859 P1b, Ruling 10): it was fired on by the enemy (`applySuppression`'s hostile
   *  branch, the source point), it sprang (`stepCombat`, its own position), or it fired (`fireAt`, `fireAtStructure`
   *  and `stepBeam`, the target's position). `(x, y)` is the contact point. Every call restarts the group's quiet clock.
   *  A group still marching with a drill is marked once, first writer wins (writers run in shooter-id order); the event
   *  names the first member: `formationSprung` for a ring, `formationContact` for `halt` and `press`. A group already in
   *  contact, or sprung, with no sortie out (`fgCalled` 0; 2 means it has nobody to call) asks for a call instead. The call bit is set only when the group has a
   *  contact-call element and the point is within `call_radius_tiles` of the MEMBER that reported it (not of the
   *  aircraft: Attack's stand 13 tiles back, behind a 12-tile radius). The mark is consumed at the start of the next
   *  tick (`stepFormationContact`). If every member is ordered away in between (or dies), the row is freed with the
   *  mark still unconsumed: the event was pushed, no drill follows. Accepted: the event names a contact, which did
   *  happen. O(1) a call: the element scan is at most a handful and runs only on a first mark. */
  private fmPend(id: number, x: Fx, y: Fx): void {
    const g = this.fmGroup[id];
    if (g < 0) return;
    this.fgQuiet[g] = 0;
    if (this.fgPending[g] !== 0) return;
    const tpl = this.formationTypes[this.fgType[g]];
    const state = this.fgState[g];
    if (state === FM_MARCH) {
      if (tpl.drill === FM_DRILL_NONE) return;
      this.fgPending[g] = this.fmCallReaches(tpl, id, x, y) ? FM_PEND_DRILL | FM_PEND_CALL : FM_PEND_DRILL;
      this.fgCallX[g] = x;
      this.fgCallY[g] = y;
      if (tpl.drill === FM_DRILL_SPRING) {
        this.pendingEvents.push({ kind: 'formationSprung', tick: this.tickCount, side: this.fgSide[g], group: g, entity: id });
      } else {
        this.pendingEvents.push({ kind: 'formationContact', tick: this.tickCount, side: this.fgSide[g], group: g, entity: id, x, y, drill: tpl.drill });
      }
    } else if ((state === FM_CONTACT || state === FM_SPRUNG) && this.fgCalled[g] === 0 && this.fmCallReaches(tpl, id, x, y)) {
      this.fgPending[g] = FM_PEND_CALL;
      this.fgCallX[g] = x;
      this.fgCallY[g] = y;
    }
  }

  /** Whether a contact at (x, y) reported by member `id` can raise a call: the formation has a `contact` call
   *  element, and the point is no further than `call_radius_tiles` from `id` itself. */
  private fmCallReaches(tpl: CompiledFormation, id: number, x: Fx, y: Fx): boolean {
    const r = fx.fromInt(tpl.callRadius);
    if (distSqFx(fx.sub(x, this.posX[id]), fx.sub(y, this.posY[id])) > fx.mul(r, r)) return false;
    for (let e = 0; e < tpl.elements.length; e++) if (tpl.elements[e].onCall === FM_CALL_CONTACT) return true;
    return false;
  }

  /** The dress ends (a ring found while marching, a press): the last checkpoint is released and every waiting member
   *  goes on to its next leg, as a release does but for the event. One O(count) scan, once in a group's life. */
  private fmEndDress(g: number): void {
    if (this.fgLegs[g] > 0) this.fgRelease[g] = this.fgLegs[g] - 1;
    this.fgDress[g] = 0;
    this.fgAtCp[g] = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.fmGroup[i] !== g || this.fmDuty[i] !== FM_DUTY_WAIT) continue;
      this.fmDuty[i] = FM_DUTY_NONE;
      this.fmLeg[i]++;
      if (this.wpCount[i] > 0) this.advanceLeg(i);
    }
  }

  /** Before `stepCombat` (behind `fmLive`): a marked group runs its drill (Ruling 11). A mark is set by a hit (every
   *  `applySuppression` caller runs later in the tick), by a member's own spring or by a member firing inside
   *  `stepCombat`, so by the time this runs it is the tick after, and `stepCombat` then finds every stance clear:
   *  the ring opens fire one tick after it was found.
   *  - `spring`: the ring's stances clear, state `SPRUNG`, dressing ends.
   *  - `halt`: every ground member stops and drops its queue (nobody waits any more), every vehicle turns its front
   *    toward the contact point, state `CONTACT`. An aircraft the call will not answer (`stay`, or no call raised)
   *    halts too. The march does not resume by itself.
   *  - `press`: state `CONTACT`, dressing ends, pace and queues stay: attack-move does the fighting.
   *  Then, when the mark carries the call bit, the call (Ruling 12, `fmCallAircraft`): a mark with the call bit alone is a
   *  group already in contact whose sorties have come home. A member on its way home when a `halt` runs is stopped and
   *  freed of its duty (Ruling 13).
   *  O(rows); the drill's one O(count) scan runs once in a group's life, the call's once per call. */
  private stepFormationContact(): void {
    for (let g = 0; g < FORMATION_ROWS; g++) {
      if (this.fgLive[g] === 0 || this.fgPending[g] === 0) continue;
      const pend = this.fgPending[g];
      this.fgPending[g] = 0;
      const tpl = this.formationTypes[this.fgType[g]];
      const drill = (pend & FM_PEND_DRILL) === 0 ? FM_DRILL_NONE : tpl.drill;
      if (drill === FM_DRILL_SPRING) {
        this.fgState[g] = FM_SPRUNG;
        for (let i = 0; i < this.count; i++) {
          if (this.fmGroup[i] === g && this.stance[i] === 1) this.stance[i] = 0;
        }
        this.fmEndDress(g);
      } else if (drill === FM_DRILL_HALT) {
        this.fgState[g] = FM_CONTACT;
        const cx = this.fgCallX[g];
        const cy = this.fgCallY[g];
        for (let i = 0; i < this.count; i++) {
          if (this.fmGroup[i] !== g) continue;
          const ut = this.unitTypes[this.typeIdx[i]];
          // Nobody waits in a group in contact, the aircraft that will answer the call included: clear the duty BEFORE
          // the skip (`fgAtCp` is zeroed below). `fmLeg` stays: a cleared aircraft is still heading to the checkpoint it
          // waited at, and its next arrival (`finishLeg`, which re-arrives each tick while held) advances it, because
          // `fmMarchHold` holds only a MARCH row.
          if (this.fmDuty[i] === FM_DUTY_WAIT) this.fmDuty[i] = FM_DUTY_NONE;
          // A member on its way home from a call is halted where it stands and is no longer away: a halted group has
          // no march for it to rejoin. One that is OUT keeps its job (a medic's rescue is its own, `stepMedics` walks
          // it on) and loses its queue like every ground member.
          if (this.fmDuty[i] === FM_DUTY_RETURN) {
            this.fmDuty[i] = FM_DUTY_NONE;
            if (this.fgAway[g] > 0) this.fgAway[g]--;
          }
          // M-3 (GH-2323): a member out on a call comes home to where the halt stopped the row, the spot it stood on
          // now, as every halted member stays where it stands; the march slot it was bound for is gone with the march.
          if (this.fmDuty[i] === FM_DUTY_OUT) {
            this.fmHomeX[i] = this.posX[i];
            this.fmHomeY[i] = this.posY[i];
          }
          if ((pend & FM_PEND_CALL) !== 0 && this.fmAnswersCall(tpl, i)) {
            // It answers the call, so it is not halted; but a halted group has no march to rejoin (Ruling 13): its queue goes
            // with everyone's, and it flies to the call, comes home to `fmHome` and stops there.
            this.wpCount[i] = 0;
            continue;
          }
          this.haltUnit(i);
          if (!ut.isAir && ut.moveDomain === DOMAIN_VEHICLE) {
            const face = eighthToward(cx - this.posX[i], cy - this.posY[i]);
            if (face !== FM_FACING_NONE) this.restFacing[i] = face;
          }
        }
        this.fgAtCp[g] = 0;
        this.fgDress[g] = 0;
      } else if (drill === FM_DRILL_PRESS) {
        this.fgState[g] = FM_CONTACT;
        this.fmEndDress(g);
      }
      // The call (Ruling 12), after the drill: a bit set on a first mark, or alone on a group already in contact.
      if ((pend & FM_PEND_CALL) !== 0) this.fmCallAircraft(g, tpl, drill === FM_DRILL_HALT);
    }
  }

  /** Whether group member `i` is an aircraft the formation's contact call sends out (Ruling 12): `strike` or `spot`
   *  by its type, in an element that is on call for contact, and free to take an order (not coming down). The halt
   *  drill leaves exactly these flying, because the call is about to give them somewhere to go. A `strike` with every
   *  weapon dry (GH-3016) has nothing to strike with and stays with the group. */
  private fmAnswersCall(tpl: CompiledFormation, i: number): boolean {
    if (this.unitTypes[this.typeIdx[i]].fmCall === FM_CALL_STRIKE && this.allDry(i)) return false;
    return this.fmCanBeCalled(tpl, i) && this.airState[i] !== AIR_LANDING;
  }

  /** Whether member `i` is, by type and element, an aircraft the contact call can ever send (a `strike` or `spot` in an
   *  element on call for contact), whatever it is doing now. Membership only shrinks, so a group with none never will have.
   *  A mobility-killed aircraft is not one (M-5, GH-2297): it has come down or is coming down (`forcedLanding`) and nothing
   *  ever mends it (the crew field fix and every aura skip air), so it can never fly a sortie, and counting it kept the row
   *  sending it on one it could not fly, or rescanning on every exchange of fire, instead of latching `fgCalled` 2. */
  private fmCanBeCalled(tpl: CompiledFormation, i: number): boolean {
    const ut = this.unitTypes[this.typeIdx[i]];
    if (!ut.isAir || ut.fmCall === FM_CALL_STAY || this.mobilityKilled[i] === 1) return false;
    return tpl.elements[tpl.elementOfClass[ut.fmClass]].onCall === FM_CALL_CONTACT;
  }

  /** The contact call (Ruling 12): every answering aircraft of row `g` not already away flies to the call point's
   *  tile centre, whatever its distance (it is the group's own), a `strike` as an attack-move and a `spot` as a move,
   *  never sweeping. It remembers where it was going (`fmHome`) and keeps its queue: `finishLeg` stops an `OUT`
   *  member at the point. `fgCalled` 1 says sorties are out, so a contact while they are asks for nothing twice; the quiet
   *  return clears it. `fgCalled` 2 says the group has no member that could ever be called (no `strike` or `spot` aircraft
   *  in an element on call for contact, alive or on any duty): the latch is permanent (membership only shrinks), so a
   *  ground-only group in a long fight is scanned once and not on every exchange of fire (G-3). The quiet return reads
   *  only the value 1. `halted` (the halt drill ran this tick, M-3, GH-2323): home is where it stands, not the march slot
   *  it was bound for, which the halt has taken away. */
  private fmCallAircraft(g: number, tpl: CompiledFormation, halted = false): void {
    let could = false;
    const tx = fx.toInt(this.fgCallX[g]);
    const ty = fx.toInt(this.fgCallY[g]);
    const gx = fx.add(fx.fromInt(tx), HALF);
    const gy = fx.add(fx.fromInt(ty), HALF);
    for (let i = 0; i < this.count; i++) {
      if (this.fmGroup[i] !== g || this.alive[i] === 0) continue;
      if (this.fmCanBeCalled(tpl, i)) could = true;
      if (this.fmDuty[i] >= FM_DUTY_OUT || !this.fmAnswersCall(tpl, i)) continue;
      const strike = this.unitTypes[this.typeIdx[i]].fmCall === FM_CALL_STRIKE;
      if (this.fmDuty[i] === FM_DUTY_WAIT) this.fmUnwait(i, g);
      this.fmHomeX[i] = this.moving[i] === 1 && !halted ? this.goalX[i] : this.posX[i];
      this.fmHomeY[i] = this.moving[i] === 1 && !halted ? this.goalY[i] : this.posY[i];
      this.goalX[i] = gx;
      this.goalY[i] = gy;
      this.fieldRef[i] = this.fieldFor(tx, ty, this.domainOf(i));
      this.moving[i] = 1;
      this.attackMove[i] = strike ? 1 : 0;
      this.sweepOrder[i] = 0;
      this.engaging[i] = 0;
      this.fmDuty[i] = FM_DUTY_OUT;
      this.fgAway[g]++;
      this.fgCalled[g] = 1;
      this.pendingEvents.push({ kind: 'formationCall', tick: this.tickCount, side: this.fgSide[g], group: g, entity: i, call: strike ? 'strike' : 'spot' });
    }
    if (!could) this.fgCalled[g] = 2;
  }

  /** Member `i` of row `g` stops waiting at a checkpoint to go on a call: it is no longer counted in `fgAtCp`, and
   *  with nobody left waiting the dress clock starts again from the next arrival. */
  private fmUnwait(i: number, g: number): void {
    this.fmDuty[i] = FM_DUTY_NONE;
    if (this.fgAtCp[g] > 0) this.fgAtCp[g]--;
    if (this.fgAtCp[g] === 0) this.fgDress[g] = 0;
  }

  /** Member `i` goes home from a call (Ruling 13): its goal is `fmHome`, it is no attack-mover (a gunship flying home
   *  as one would stop at every target and never arrive), and its queue is as it left it. `finishLeg` takes it back
   *  into the march on arrival. */
  private fmReturnHome(i: number): void {
    const tx = fx.toInt(this.fmHomeX[i]);
    const ty = fx.toInt(this.fmHomeY[i]);
    this.goalX[i] = this.fmHomeX[i];
    this.goalY[i] = this.fmHomeY[i];
    this.fieldRef[i] = this.fieldFor(tx, ty, this.domainOf(i));
    this.moving[i] = 1;
    this.attackMove[i] = 0;
    this.sweepOrder[i] = 0;
    this.engaging[i] = 0;
    this.fmDuty[i] = FM_DUTY_RETURN;
    const g = this.fmGroup[i];
    this.pendingEvents.push({ kind: 'formationCall', tick: this.tickCount, side: this.fgSide[g], group: g, entity: i, call: 'return' });
  }

  /** The casualty call (Ruling 14): man `w` went down in row `g` (his parent was a member, or was its last man, so
   *  the row is read from before the parent died). The nearest free group medic answers, within `call_radius_tiles`
   *  of him, by squared distance with ties to the lowest id (a strict `<` in id order): a living foot unit with a
   *  `rescue` block in an element on call for casualties, doing nothing (`MED_IDLE`, no passenger) and not on a call,
   *  routed, carried, garrisoned or below ground. The ambulance and the medevac have no `rescue` block and never
   *  answer: they are where the medics bring him. It takes the rescue with its queue and its place in the march
   *  kept (`beginRescue`, `fmHome`), `OUT`. */
  private fmCasualty(g: number, w: number): void {
    if (g < 0 || this.fgLive[g] === 0) return;
    const tpl = this.formationTypes[this.fgType[g]];
    const r = fx.fromInt(tpl.callRadius);
    const reachSq = fx.mul(r, r);
    let best = -1;
    let bestD = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.fmGroup[i] !== g || this.alive[i] === 0 || this.fmDuty[i] >= FM_DUTY_OUT) continue;
      const ut = this.unitTypes[this.typeIdx[i]];
      if (ut.rescue === null || ut.isAir || ut.moveDomain !== DOMAIN_FOOT) continue;
      if (tpl.elements[tpl.elementOfClass[ut.fmClass]].onCall !== FM_CALL_CASUALTY) continue;
      if (this.medState[i] !== MED_IDLE || this.passengers[i] > 0 || this.garrisonedIn[i] >= 0 || this.woundState[i] !== WOUND_NONE) continue;
      if (!this.rescueGate(i, w)) continue;
      const d = distSqFx(fx.sub(this.posX[w], this.posX[i]), fx.sub(this.posY[w], this.posY[i]));
      if (d > reachSq || (best >= 0 && d >= bestD)) continue;
      best = i;
      bestD = d;
    }
    if (best < 0) return;
    const m = best;
    if (this.fmDuty[m] === FM_DUTY_WAIT) this.fmUnwait(m, g);
    this.fmHomeX[m] = this.moving[m] === 1 ? this.goalX[m] : this.posX[m];
    this.fmHomeY[m] = this.moving[m] === 1 ? this.goalY[m] : this.posY[m];
    this.beginRescue(m, w, true);
    this.fmDuty[m] = FM_DUTY_OUT;
    this.fgAway[g]++;
    this.pendingEvents.push({ kind: 'formationCall', tick: this.tickCount, side: this.fgSide[g], group: g, entity: m, call: 'casualty' });
  }

  /** Right after `stepCombat` (behind `fmLive`): a unit standing at rest in a formation turns to the
   *  facing its slot gave it. One compare per unit. */
  private stepFormationFacing(): void {
    for (let i = 0; i < this.count; i++) {
      const want = this.restFacing[i];
      if (want === FM_FACING_NONE) continue;
      // Stopped, alone with its orders: a target always wins, and so does anything that holds the hull.
      if (this.alive[i] === 0 || this.moving[i] === 1) continue;
      if (this.curTarget[i] >= 0 || this.curStructure[i] >= 0 || this.mobilityKilled[i] === 1) continue;
      if (this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.tunnelIn[i] >= 0) continue;
      // GH-859 P1b (Ruling 9): the rest facing waits for the final checkpoint (or for contact). A hull stopped at
      // an intermediate one keeps the way it marched.
      const g = this.fmGroup[i];
      if (g >= 0 && this.fmLeg[i] < this.fgLegs[g] && this.fgState[g] !== FM_CONTACT) continue;
      if (this.fmDuty[i] >= FM_DUTY_OUT) continue; // a member on a call faces what it is doing, not its slot
      if (this.facing[i] !== want) this.turnToward(i, want);
    }
  }

  /** Before `stepMovement` (behind `fmLive`): the dress (Ruling 7). A `MARCH` row with members waiting at its
   *  next checkpoint counts a tick of dress, and releases the checkpoint when every member present is waiting
   *  (or away on a call) or `dress_s` has passed since the first arrival: `fgRelease` goes up, every waiting
   *  member goes on to its next leg, the pace is read again, one event. A row in contact or sprung counts the quiet
   *  clock instead. O(rows) a tick; the one O(count) scan runs once per released checkpoint. */
  private stepFormationMarch(): void {
    for (let g = 0; g < FORMATION_ROWS; g++) {
      if (this.fgLive[g] === 0) continue;
      const state = this.fgState[g];
      if (state !== FM_MARCH) {
        // The quiet clock (Ruling 13): ticks since the last contact, counted for a group in contact or sprung; every
        // `fmPend` call restarts it. A group that has called and stays quiet for `quiet_s` brings its aircraft home.
        if (state === FM_CONTACT || state === FM_SPRUNG) {
          if (this.fgQuiet[g] < 0xffff) this.fgQuiet[g]++;
          if (this.fgCalled[g] === 1 && this.fgQuiet[g] >= this.formationTypes[this.fgType[g]].quietTicks) this.fmRecall(g);
        }
        continue;
      }
      if (this.fgAtCp[g] === 0) continue;
      if (this.fgDress[g] < 0xffff) this.fgDress[g]++;
      if (this.fgAtCp[g] + this.fgAway[g] < this.fgMembers[g] && this.fgDress[g] < this.formationTypes[this.fgType[g]].dressTicks) continue;
      this.fgRelease[g]++;
      this.fgDress[g] = 0;
      this.fgAtCp[g] = 0;
      for (let i = 0; i < this.count; i++) {
        if (this.fmGroup[i] !== g || this.fmDuty[i] !== FM_DUTY_WAIT) continue;
        this.fmDuty[i] = FM_DUTY_NONE;
        this.fmLeg[i]++;
        if (this.wpCount[i] > 0) this.advanceLeg(i);
      }
      if (this.formationTypes[this.fgType[g]].pace !== FM_PACE_NONE) this.fgPace[g] = this.groupPace(g);
      this.pendingEvents.push({ kind: 'formationReleased', tick: this.tickCount, side: this.fgSide[g], group: g, leg: this.fgRelease[g], legs: this.fgLegs[g] });
    }
  }

  /** The quiet return (Ruling 13): the row has been quiet for `quiet_s` since its call, so every aircraft still out on
   *  it flies home, and the call is over (a contact after this calls again). A medic is not sent: it comes home by
   *  itself when its rescue is done. One O(count) scan per call. */
  private fmRecall(g: number): void {
    this.fgCalled[g] = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.fmGroup[i] !== g || this.fmDuty[i] !== FM_DUTY_OUT || this.alive[i] === 0 || !this.unitTypes[this.typeIdx[i]].isAir) continue;
      this.fmReturnHome(i);
    }
  }

  /** GH-859 P1b: what formation member `id` is doing for its group, FM_DUTY_*: 0 marching (or in no group), 1 waiting
   *  at a checkpoint, 2 away on a call, 3 coming home from one. */
  formationDutyOf(id: number): number {
    return id >= 0 && id < this.count ? this.fmDuty[id] : 0;
  }

  /** GH-859 P1b: whether `id` took a formation's shape, facing and stance in a template order but has no group row
   *  (the table was full): a ground member of a degraded order, read from the rest facing the order wrote and `fmForget`
   *  clears. An aircraft takes no rest facing, so it reads false. Read-only and unhashed. */
  formationDegradedOf(id: number): boolean {
    return id >= 0 && id < this.count && this.fmGroup[id] < 0 && this.restFacing[id] !== FM_FACING_NONE;
  }

  /** Formation group read APIs for the HUD. Scalar, allocation-free. */
  formationGroupOf(id: number): number {
    return this.fmGroup[id];
  }
  /** The formation type index of group row `g`, -1 when the row is free. */
  formationTypeOfGroup(g: number): number {
    return g >= 0 && g < FORMATION_ROWS && this.fgLive[g] === 1 ? this.fgType[g] : -1;
  }
  /** FM_MARCH or FM_SPRUNG for a live row, 0 for a free one. */
  formationStateOfGroup(g: number): number {
    return g >= 0 && g < FORMATION_ROWS && this.fgLive[g] === 1 ? this.fgState[g] : 0;
  }
  /** Members still in group row `g`, 0 for a free row. */
  formationMembersOfGroup(g: number): number {
    return g >= 0 && g < FORMATION_ROWS && this.fgLive[g] === 1 ? this.fgMembers[g] : 0;
  }
  /** GH-859 P1b: the checkpoint row `g` is now dressing (`fgRelease + 1`, at most `fgLegs`), 0 for a free row. */
  formationLegOfGroup(g: number): number {
    if (g < 0 || g >= FORMATION_ROWS || this.fgLive[g] === 0) return 0;
    const leg = this.fgRelease[g] + 1;
    return leg > this.fgLegs[g] ? this.fgLegs[g] : leg;
  }
  /** GH-859 P1b: the checkpoints in row `g`'s route (the last is the click), 0 for a free row. */
  formationLegsOfGroup(g: number): number {
    return g >= 0 && g < FORMATION_ROWS && this.fgLive[g] === 1 ? this.fgLegs[g] : 0;
  }
  /** GH-859 P1b: row `g`'s pace cap in `Fx` tiles a tick, 0 for no cap (or a free row). */
  formationPaceOfGroup(g: number): Fx {
    return g >= 0 && g < FORMATION_ROWS && this.fgLive[g] === 1 ? this.fgPace[g] : 0;
  }
  /** GH-859 P1b: the unit that sets row `g`'s pace, recomputed on demand: the lowest id among its living ground
   *  members not on a call whose `baseStep` is least. -1 when the row is free, has no pace or no such member. */
  formationPaceSetterOf(g: number): number {
    if (g < 0 || g >= FORMATION_ROWS || this.fgLive[g] === 0 || this.fgPace[g] === 0) return -1;
    let best = -1;
    let bestStep = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.fmGroup[i] !== g || this.alive[i] === 0 || this.fmDuty[i] >= FM_DUTY_OUT || this.unitTypes[this.typeIdx[i]].isAir) continue;
      const step = this.baseStep(i);
      if (best < 0 || step < bestStep) {
        best = i;
        bestStep = step;
      }
    }
    return best;
  }

  private applyCommands(): void {
    if (this.runtimeQueue.length !== 0) this.runtimeQueue = []; // R-3: no runtime took them
    const q = this.commandQueue;
    for (let c = 0; c < q.length; c++) {
      let cmd = q[c];
      // GH-976 (R0.5): the first statement. A command that could damage, or take a unit off the board, is dropped
      // while a set-up is active, before any side effect (the containment filter below writes columns).
      if (this.setupLive && this.setupActive && SETUP_REFUSED_KINDS.has(cmd.kind)) continue;
      // GH-3031: a breach in a world that does not take one is refused WHOLE, before any side effect (never run as a
      // plain demolition, which would level the building).
      if (cmd.kind === 'demolish' && cmd.mode !== undefined && (cmd.mode !== 'breach' || !this.breachOpen)) continue;
      if (cmd.kind === 'setupReady') {
        this.applySetupReady(cmd.side);
        continue;
      }
      if (cmd.kind === 'fortify') {
        this.applyFortify(cmd.side, cmd.kit, cmd.x, cmd.y);
        continue;
      }
      if (cmd.kind === 'unfortify') {
        this.applyUnfortify(cmd.side, cmd.x, cmd.y);
        continue;
      }
      // Containment is a rule, not a list of places that remembered it: every
      // surface command refuses a buried unit HERE, at the single point where
      // its ids expand, before any branch sees them. The earth decides where
      // a buried unit goes, exactly as a vehicle does for its passenger — it
      // comes back up at the vent (stepSurfacing) or dies with the route
      // (collapseTunnel), never by taking an order below ground. Sitting
      // above the branches also covers move's append fast-path, which
      // `continue`d before the old per-branch guard could run. A SURFACED
      // unit (homeTunnel >= 0, tunnelIn === -1) is ordinary and passes.
      // One scan first: the common case — nobody buried — allocates nothing.
      // GH-681: `vent` is the one command addressed TO buried units -- it is how
      // a human seat brings them up -- so it is the named exception to the
      // containment rule below. Every other kind stays contained.
      if ('ids' in cmd && cmd.kind !== 'vent') {
        // GH-707: a wounded (DOWN, STABILISED -- any woundState but NONE) takes no order
        // either, by the same filter: he is hors de combat and goes where a medic takes him.
        // Without wound content every woundState is NONE, so this adds nothing.
        // GH-18: nor does a prisoner, by the same filter, whoever sends it (a trigger, a wave, a rally). Without
        // `enableSurrender()` nobody is a prisoner, so this adds nothing either.
        let anyBuried = false;
        for (const id of cmd.ids) {
          if (this.tunnelIn[id] >= 0 || this.woundState[id] !== WOUND_NONE || this.prisoner[id] === 1) {
            anyBuried = true;
            break;
          }
        }
        if (anyBuried) {
          const kept: number[] = [];
          for (const id of cmd.ids) {
            if (this.tunnelIn[id] < 0 && this.woundState[id] === WOUND_NONE && this.prisoner[id] === 0) kept.push(id);
          }
          if (kept.length === 0) continue;
          // A copy, not a splice: the queued object belongs to whoever sent
          // the command (invariant 4 — commands flow IN), and mutating it is
          // observable outside the sim.
          cmd = withIds(cmd, kept);
        }
        // Any order that names a unit takes its fire order away: a focus is
        // what the unit was last told to shoot, and "go there" or "stop" is
        // a newer word. `attack` itself is the one that sets it (below). Done
        // for every id the order names, refused or not, so a routed or
        // carried unit cannot keep an old focus past a command that reached
        // it. (`reveal` and `callStrike` carry no ids and name no unit.)
        //
        // The leg goes with it. While a focus stands, `moving` can only be
        // stepFocus's chase (`attack` stopped the unit, and every other order
        // releases the focus here), so a released focus must not leave that
        // leg running: an order that does not move the unit itself (smoke,
        // unload, any refusal) would otherwise walk it onto the enemy with its
        // fire held, and an APPENDED move would queue behind the chase.
        // Field works: any order that names a builder takes it off its site --
        // `construct` included: its branch below puts back on a site only the
        // ids it accepts, so a refused construct leaves its ids on no site.
        // Same rule as the focus: every id named, refused or not. The flag
        // guard keeps a world with no field works from touching the column at
        // all (D1).
        if (this.fwLive) {
          for (const id of cmd.ids) this.buildSite[id] = -1;
        }
        // GH-707 Task 5: any order but `rescue` takes a medic off his automatic job (he keeps
        // whoever he carries), and `halt`, `setStance` and `unload` PARK him -- `medTimer` -1
        // in MED_IDLE, no automatic rescue until his next order -- because a halted unit stays
        // halted (the lead's ruling of 2026-10-11) and a man put down on an order must not be
        // picked straight back up. `rescue` and `attack` touch only the ids they accept (their
        // branches): a refused order changes nothing (GH-420). Nothing here without wound
        // content.
        if (this.woundLive && cmd.kind !== 'rescue' && cmd.kind !== 'tend' && cmd.kind !== 'repair' && cmd.kind !== 'attack') {
          const park = cmd.kind === 'halt' || cmd.kind === 'setStance' || cmd.kind === 'unload';
          for (const id of cmd.ids) {
            if (id < 0 || id >= this.count || this.unitTypes[this.typeIdx[id]].rescue === null) continue;
            this.medState[id] = MED_IDLE;
            this.medTarget[id] = -1;
            this.medTimer[id] = park ? -1 : 0;
          }
        }
        // GH-681: any surface order naming a unit cancels its walk to a route
        // end (`enterTunnel` sets a fresh one below), and on a human-held side
        // it ends a raid: the unit stays up for good rather than being taken
        // back below from wherever the order walked it. Behind `tnOrderLive`,
        // so a world that never saw a tunnel order touches neither column.
        if (this.tnOrderLive) {
          for (const id of cmd.ids) {
            this.tunnelGoal[id] = -1;
            if (this.homeTunnel[id] >= 0 && this.isHumanHeld(this.side[id])) this.endRaid(id);
          }
        }
        // GH-859 P1a: any later order takes a unit out of its formation, through the one exit. Not
        // `attack` and `rescue`: a refused order changes nothing (GH-420), so their branches call it
        // for the ids they accept. Behind `fmLive`, so a world with no formation order reads nothing.
        if (this.fmLive && cmd.kind !== 'attack' && cmd.kind !== 'rescue' && cmd.kind !== 'tend' && cmd.kind !== 'repair') {
          for (const id of cmd.ids) {
            // A member leaving the ring by any order (smoke, a refused order) leaves its trap too: an
            // ambush stance it holds was the formation's (a stance of its own goes through `setStance`,
            // which sets it again below), so it must not stay armed to spring alone.
            if (this.fmGroup[id] >= 0 && this.stance[id] === 1) this.stance[id] = 0;
            this.fmForget(id);
          }
        }
        if (cmd.kind !== 'attack' && cmd.kind !== 'rescue' && cmd.kind !== 'tend' && cmd.kind !== 'repair') {
          // GH-10 S2: any order but the four that touch only the ids they accept takes a repairer off its job. Behind `repairLive`, so a
          // world that never ordered a repair touches nothing.
          if (this.repairLive) for (const id of cmd.ids) this.repairTarget[id] = -1;
          for (const id of cmd.ids) {
            if (this.focusTarget[id] >= 0) {
              this.moving[id] = 0;
              this.fieldRef[id] = -1;
            }
            this.focusTarget[id] = -1;
            this.focusLost[id] = 0;
          }
        }
      }
      if (cmd.kind === 'move' || cmd.kind === 'attackMove') {
        this.applyMove(cmd, false);
      } else if (cmd.kind === 'smoke') {
        for (const id of cmd.ids) {
          // N3 Task 9: this branch never touched `stance` (a smoke order left a
          // hold or an ambush standing, and still does); a patrol is dropped by it.
          this.dropPatrol(id);
          if (this.alive[id] === 0 || !this.unitTypes[this.typeIdx[id]].canSmoke) continue;
          if (this.smokeCooldown[id] > 0) continue;
          if (distSqFx(fx.sub(cmd.x, this.posX[id]), fx.sub(cmd.y, this.posY[id])) > SMOKE_RANGE_SQ) continue;
          this.smokeCooldown[id] = SMOKE_COOLDOWN;
          this.layScreen(cmd.x, cmd.y, id);
        }
      } else if (cmd.kind === 'reveal') {
        // Certainty, purchased: contacts inside the footprint go straight to
        // identified, and are remembered so the sweep behaviour can use them.
        let count = 0;
        for (let t = 0; t < this.count; t++) {
          if (this.alive[t] === 0 || this.side[t] === cmd.side || this.side[t] > 1) continue;
          // Purchased certainty does not see through earth: this is the
          // target-side twin of stepDetection's guard. The trail contact
          // ladder (tnContact) is the ONLY channel for knowing about a
          // tunnel, and a sweep reveals the trail's route, not its occupants.
          if (this.tunnelIn[t] >= 0) continue;
          const d = distSqFx(fx.sub(this.posX[t], cmd.x), fx.sub(this.posY[t], cmd.y));
          if (d > SWEEP_RADIUS_SQ) continue;
          this.identifyTo(cmd.side, t);
          count++;
        }
        this.pendingEvents.push({ kind: 'revealed', tick: this.tickCount, side: cmd.side, count });
      } else if (cmd.kind === 'rally' || cmd.kind === 'assaultOrder' || cmd.kind === 'digIn') {
        this.applyOfficerOrder(cmd);
      } else if (cmd.kind === 'callStrike') {
        // `caller` is not in an ids array, so the expansion filter above
        // cannot see it — the same rule is applied by hand: a unit that
        // cannot observe the surface does not direct fires onto it, and its
        // RNG stream is not consumed from below ground.
        if (this.alive[cmd.caller] === 1 && this.tunnelIn[cmd.caller] < 0) {
          // Guided, but not perfect: scatter is drawn from the caller's own
          // stream so replays stay identical (invariant 3). Two draws a round,
          // whatever the profile; the rounds are all queued now, so a caller
          // who dies afterwards still has every one land.
          const profile = cmd.profile ?? FS_AIR_STRIKE;
          const p = FIRE_SUPPORT[profile];
          if (p !== undefined) {
            for (let r = 0; r < p.rounds; r++) {
              const ang = this.rng.nextU32(cmd.caller) & 0xffff;
              const draw = this.rng.nextU32(cmd.caller);
              const rad = (p.wideScatter ? draw : draw >>> 16) % (p.scatter + 1);
              this.pendingStrikes.push({
                x: fx.add(cmd.x, fx.mul(fx.cos(ang), rad)),
                y: fx.add(cmd.y, fx.mul(fx.sin(ang), rad)),
                by: cmd.caller,
                readyTick: this.tickCount + p.delayTicks + r * p.spacingTicks,
                profile,
              });
            }
          }
        }
      } else if (cmd.kind === 'load') {
        const car = cmd.carrier;
        if (car < 0 || car >= this.count || this.alive[car] === 0) continue;
        if (this.unitTypes[this.typeIdx[car]].transportSlots === 0) continue;
        // The ids filter above covers the riders; the carrier arrives by a
        // different field and gets the same rule — nobody walks to a hull
        // that is under three metres of earth. (canSeat refuses it too, but
        // the walk order must die here, not at the kerb.)
        if (this.tunnelIn[car] >= 0) continue;
        // Walk to the vehicle; stepTransport puts them aboard on arrival.
        let gx = this.posX[car];
        let gy = this.posY[car];
        // GH-698 R3: an air carrier lands to load. Riders walk to the LZ, not
        // to the hull, and board once it is LANDED (canSeat).
        // Refused (no rider, or no vehicle-open tile anywhere): the whole
        // `load` is dropped and nobody walks. In flight the LZ is the goal
        // orderLand just wrote; LANDING or LANDED, the hull is on its LZ.
        if (this.unitTypes[this.typeIdx[car]].isAirCarrier) {
          if (!this.airLoadOrder(car, cmd.ids)) continue;
          const st = this.airState[car];
          if (st === AIR_AIRBORNE || st === AIR_LIFTING) {
            gx = this.goalX[car];
            gy = this.goalY[car];
          }
        }
        // GH-972: a player's group order names every carrier it selected; the riders are shared out
        // across the ground ones. Anything else (one carrier, an air carrier, no list) is today's order.
        if (cmd.carriers !== undefined && !this.unitTypes[this.typeIdx[car]].isAirCarrier) {
          const set = this.loadSpreadSet(car, cmd.carriers);
          if (set.length >= 2) {
            this.loadSpread(cmd.ids, car, set);
            continue;
          }
        }
        for (const id of cmd.ids) {
          if (!this.canBoardOrder(id, car)) continue;
          this.sendToCarrier(id, car, gx, gy);
        }
      } else if (cmd.kind === 'unload') {
        for (const id of cmd.ids) {
          this.dropPatrol(id); // N3 Task 9: as `smoke`, the one other branch that never resets `stance`
          // GH-698 R4: an air carrier lands, then unloads. A ground carrier
          // keeps unloadAll, the immediate everyone-out.
          // GH-698: with a point, it lands there instead (both coordinates, or the order is the plain one).
          if (id >= 0 && id < this.count && this.unitTypes[this.typeIdx[id]].isAirCarrier) {
            if (cmd.x !== undefined && cmd.y !== undefined) this.airUnloadAtOrder(id, cmd.x, cmd.y);
            else this.airUnloadOrder(id);
          } else this.unloadAll(id);
        }
      } else if (cmd.kind === 'demolish') {
        const s = cmd.structure;
        if (s < 0 || s >= this.structureCount_ || this.stAlive[s] === 0) continue;
        // Walk to the building; stepDemolition sets the charges on arrival.
        // Same shape as `garrison` — the player picks the structure, the unit
        // makes its own way there.
        const [gx, gy] = [this.stCx[s], this.stCy[s]];
        // The centroid is inside the structure's own footprint and so is
        // always blocked -- routing the field at it directly leaves every
        // tile DIR_NONE (see nearestOpenTile), which reads as "just walk
        // straight there" and pins the unit against whichever wall face it
        // meets first. The field routes to the nearest open tile instead;
        // `goalX`/`goalY` stay the true centroid so the final approach (and
        // demolition/garrison range checks, both comfortably inside one tile
        // of an adjacent-open-tile arrival) still aim at the real target.
        const dtx = fx.toInt(gx);
        const dty = fx.toInt(gy);
        const breach = cmd.mode === 'breach';
        if (breach) {
          // GH-3031 (design section 2.1): refused whole on a gate, an unfinished work, and a building with no seats.
          // `demolish` still handles those.
          const st = this.structureTypes[this.stTypeIdx[s]];
          if (st.gate !== null || this.stProgress[s] < ONE || (!st.perTile && st.garrisonSlots === 0)) continue;
        }
        for (const id of cmd.ids) {
          if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1) continue; // GH-18: a prisoner is no demolisher
          // Nor the side's own structure (a work it owns, or its camp): per id, by the id's side.
          if (breach && (this.stOwner[s] === this.side[id] || this.stProducesFor[s] === this.side[id])) continue;
          // GH-3031: a breach is filtered on `canBreach`, never on `canDemolish` (a breacher that is no demolisher must not
          // gain the automatic demolition by taking this order).
          if (breach ? !this.unitTypes[this.typeIdx[id]].canBreach : !this.unitTypes[this.typeIdx[id]].canDemolish) continue;
          if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
          this.demolishOrder[id] = s;
          // Written on EVERY accepted demolish, so an old mode never sticks to the next order.
          this.demoMode[id] = breach ? DEMO_MODE_BREACH : DEMO_MODE_NONE;
          if (breach) this.breachLive = true;
          // A fresh designation restarts the clock: charges laid against the
          // last building do not carry over to this one.
          this.demoTicks[id] = 0;
          this.demoTarget[id] = -1;
          this.defuseOrder[id] = -1; // GH-7 S3: one designation at a time
          this.defuseTicks[id] = 0;
          this.wpCount[id] = 0;
          this.boardGoal[id] = -1;
          this.garrisonGoal[id] = -1;
          this.goalX[id] = gx;
          this.goalY[id] = gy;
          this.fieldRef[id] = this.fieldToward(id, dtx, dty);
          this.moving[id] = 1;
          this.attackMove[id] = 0;
          this.sweepOrder[id] = 0;
          this.engaging[id] = 0;
          this.stance[id] = 0;
        }
      } else if (cmd.kind === 'garrison') {
        const s = cmd.structure;
        if (s < 0 || s >= this.structureCount_) continue;
        if (this.stAlive[s] === 0) {
          this.refuseGarrison(cmd.ids, s);
          continue;
        }
        // Field works: nobody moves into a building that is still going up
        // (and `removeStructure` relies on it: an unfinished one is empty).
        if (this.stProgress[s] < ONE) continue;
        // GH-976 (R0.4): in set-up, a building whose centroid tile or exit tile lies outside the issuing unit's
        // region is not enterable: a man inside would come out, or fire from, past the line. Per unit, so a
        // mixed selection keeps the ids that may go. `spread` is dropped to the plain order (the nearest-building
        // share would pick buildings this test never saw).
        if (this.setupActive) {
          const [ex, ey] = this.exitTile(s);
          const cxT = this.stCx[s] >> 16;
          const cyT = this.stCy[s] >> 16;
          const exT = ex >> 16;
          const eyT = ey >> 16;
          const own: number[] = [];
          for (const id of cmd.ids) {
            const sd = this.side[id];
            if (this.setupOwnTile(sd, cxT, cyT) && this.setupOwnTile(sd, exT, eyT)) own.push(id);
          }
          for (const id of own) {
            if (!this.canGarrisonOrder(id)) continue;
            this.sendToGarrison(id, s, false);
          }
          continue;
        }
        // Walk to the doorway; stepGarrison lets them in when they arrive
        // and there is room. Overflow simply waits outside (unless `spread`,
        // GH-972, which shares the group out and sends the overflow on).
        // `sendToGarrison` carries the `demolish` fix, for the same reason:
        // the centroid is always blocked, so the field routes to the nearest
        // open tile and goalX/goalY keep the true centroid for the final approach.
        if (cmd.spread === true) {
          this.garrisonSpread(cmd.ids, s);
          continue;
        }
        for (const id of cmd.ids) {
          if (!this.canGarrisonOrder(id)) continue;
          this.sendToGarrison(id, s, false);
        }
      } else if (cmd.kind === 'chargeTunnel') {
        const r = cmd.tunnel;
        if (r < 0 || r >= this.tunnelCount_ || this.tnAlive[r] === 0) continue;
        for (const id of cmd.ids) {
          if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1) continue;
          // Only a charge-capable team takes the order. A rifle squad handed
          // it is authoring noise, filtered the way demolish filters on
          // canDemolish — the rest of the selection keeps its current orders.
          if (!this.unitTypes[this.typeIdx[id]].canTunnelCharge) continue;
          if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
          this.chargeOrder[id] = r;
          // A fresh designation restarts the clock, demolish's rule.
          this.chargeTicks[id] = 0;
          this.demolishOrder[id] = -1;
          this.breachOrderEnds(id); // GH-3031
          this.defuseOrder[id] = -1; // GH-7 S3
          this.defuseTicks[id] = 0;
          // Walk to the nearest tile of the route itself. A route has no
          // centroid to aim at the way a building does, so each team heads
          // for the closest tile of the line. Geometry, not spoil: an
          // identified route stays workable after its trail weathers, and a
          // pre_dug route — which never had spoil — is workable the moment
          // something identifies it. Finding the route is the gate
          // (stepTunnelCharge holds the clock at zero below contact level
          // 2); standing at it must not require the dirt to still show.
          const t = this.nearestRouteTile(r, this.posX[id], this.posY[id]);
          if (t < 0) continue;
          const tx = t % this.width;
          const ty = (t - tx) / this.width;
          // stampTrail marks tiles under buildings too, and a blocked goal
          // bails the flow field to all-DIR_NONE (see nearestOpenTile) — so
          // the GOAL moves to the open tile along with the field, on its own
          // merits: spoil is a surface sign, not a footprint, and any
          // reachable open ground beside it is a place to stand and work.
          // The retarget is not compensating for a missing stop: since the
          // hoist, stepTunnelCharge's in-range stop precedes its displaced
          // gate exactly as demolish's does, and rescues the one case this
          // retarget cannot — a goal that is open but sealed off (a route
          // venting inside a walled compound), where the beeline grinds the
          // team along the wall inside charge range.
          const cd = this.domainOf(id);
          const [fgx, fgy] = this.nearestOpenTile(tx, ty, this.maskFor(cd));
          this.wpCount[id] = 0;
          this.boardGoal[id] = -1;
          this.garrisonGoal[id] = -1;
          this.goalX[id] = fx.add(fx.fromInt(fgx), HALF);
          this.goalY[id] = fx.add(fx.fromInt(fgy), HALF);
          this.fieldRef[id] = this.fieldFor(fgx, fgy, cd);
          this.moving[id] = 1;
          this.attackMove[id] = 0;
          this.sweepOrder[id] = 0;
          this.engaging[id] = 0;
          this.stance[id] = 0;
        }
      } else if (cmd.kind === 'defuse') {
        // GH-7 S3 (the design's §6.1): `chargeTunnel`'s shape. A device that is not there (never placed, spent or already
        // cleared) refuses the whole order. Whether the side has identified it is NOT a refusal: stepDefuse holds the clock at
        // zero until it has, as stepTunnelCharge does for a route (and a carrier's own search finds it on the way in).
        const d = cmd.device;
        if (d < 0 || d >= this.dvCount || this.dvAlive[d] === 0) continue;
        const dtx = fx.toInt(this.dvX[d]);
        const dty = fx.toInt(this.dvY[d]);
        for (const id of cmd.ids) {
          if (this.alive[id] === 0 || this.routed[id] === 1) continue;
          // Only a `defuse` team takes it, filtered as `chargeTunnel` filters on canTunnelCharge; civilians hold no contact.
          if (!this.unitTypes[this.typeIdx[id]].canDefuse || this.side[id] > 1) continue;
          // Nobody works a device from the air (stepDevices never triggers on an airborne unit, so it would be free).
          if (this.unitTypes[this.typeIdx[id]].isAir) continue;
          // Aboard a hull or below ground, a team is refused, as a move refuses it: the order is worked on the surface.
          if (this.carriedBy[id] >= 0 || this.tunnelIn[id] >= 0) continue;
          if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
          this.defuseOrder[id] = d;
          this.defuseTicks[id] = 0; // a fresh designation restarts the clock
          this.chargeOrder[id] = -1;
          this.chargeTicks[id] = 0;
          this.demolishOrder[id] = -1;
          this.breachOrderEnds(id); // GH-3031
          this.wpCount[id] = 0;
          this.boardGoal[id] = -1;
          this.garrisonGoal[id] = -1;
          if (distSqFx(fx.sub(this.dvX[d], this.posX[id]), fx.sub(this.dvY[d], this.posY[id])) <= DEFUSE_RANGE_SQ) {
            // Already within reach: no step at all. stepDefuse runs after stepMovement and stepDevices, so a walked team
            // would take one step toward the device before anything could stop it, and from inside 0.75 + one step it would
            // set the device off under itself (the sim-guard review's B1).
            this.goalX[id] = this.posX[id];
            this.goalY[id] = this.posY[id];
            this.fieldRef[id] = -1;
            this.moving[id] = 0;
          } else {
            // The field routes to the device's own tile on open ground, or else the first open 4-neighbour, which is exactly
            // one tile from the device's centre (snapOpenTile's ring scan would pick a diagonal, 1.41 tiles out, out of
            // reach). stepDefuse stops the team on the first tick it is within reach, which from outside it is before it
            // is within a trigger radius below it.
            const cd = this.domainOf(id);
            const [fgx, fgy] = this.defuseGoalTile(dtx, dty, this.maskFor(cd));
            this.goalX[id] = fx.add(fx.fromInt(fgx), HALF);
            this.goalY[id] = fx.add(fx.fromInt(fgy), HALF);
            this.fieldRef[id] = this.fieldFor(fgx, fgy, cd);
            this.moving[id] = 1;
          }
          this.attackMove[id] = 0;
          this.sweepOrder[id] = 0;
          this.engaging[id] = 0;
          this.stance[id] = 0;
        }
      } else if (cmd.kind === 'attack') {
        // BEFORE the bare `else` below, which is the halt branch: it touches
        // only `cmd.ids`, so an `attack` placed after it compiles and halts.
        for (const id of cmd.ids) {
          if (!this.canFocus(id, cmd.target)) continue; // a refused id changes nothing
          // GH-698: the move order's air prelude. A LANDING carrier ignores the
          // order before any write; otherwise it cancels a land plan, so
          // stepFocus's chase goal (the target's last-seen tile, never checked
          // as an LZ) can never become a landing, and stepTransport releases the
          // riders. LANDED, the chase lifts it as a move would. #706: any air type.
          if (this.unitTypes[this.typeIdx[id]].isAir) {
            if (this.airState[id] === AIR_LANDING) continue;
            const want = this.airWant[id];
            if (want === AIR_WANT_LOAD || want === AIR_WANT_UNLOAD || want === AIR_WANT_UNLOAD_AT) this.airWant[id] = AIR_WANT_NONE;
          }
          // GH-2990, site C: whether it is under way. Going somewhere, as the hull grid reads every other body,
          // AND either it really moved on the last tick or a stop of its is being refused: `moving` alone is also
          // what a move order given earlier this tick leaves on a hull that has not taken a step. Read here,
          // before the order forgets what says so (a formation member's checkpoint wait, a halt on a target).
          const underWay = this.sepMoves(id) && (this.displaced[id] === 1 || this.sepOwes(id));
          this.focusTarget[id] = cmd.target;
          this.focusLost[id] = 0;
          this.sepWait[id] = 0; // GH-421: a fresh order starts with a closed valve
          this.sepLast[id] = 0;
          if (this.fmLive) this.fmForget(id); // GH-859 P1a: an accepted order leaves its formation
          if (this.repairLive) this.repairTarget[id] = -1; // GH-10 S2: and a repairer off its job
          // GH-707: an accepted fire order takes a medic off his automatic job (the generic
          // reset above skips `attack`, so a refused id keeps his).
          if (this.woundLive && this.unitTypes[this.typeIdx[id]].rescue !== null) {
            this.medState[id] = MED_IDLE;
            this.medTarget[id] = -1;
            this.medTimer[id] = 0;
          }
          // What every order clears. NOT `leaveStructure`: a garrisoned
          // shooter fires on its focus from the window and is never walked
          // out by it (#577's direction -- an order must not empty a building
          // by accident).
          this.wpCount[id] = 0;
          this.boardGoal[id] = -1;
          this.garrisonGoal[id] = -1;
          this.demolishOrder[id] = -1;
          this.breachStops(id); // GH-3031: a fire order HOLDS a demolisher, as `halt` does (the lead, 23 Dec); see `breachStops`
          this.chargeOrder[id] = -1;
          this.chargeTicks[id] = 0;
          this.defuseOrder[id] = -1;
          this.defuseTicks[id] = 0;
          // The unit stops being an attack-mover and stops walking the leg it
          // was on, as `halt` does: nothing reads the focus yet, so leaving
          // `moving` set would keep an old leg running under an order that
          // supersedes it. Whatever movement the focus needs is stepFocus's.
          // GH-2990, site C: but a hull clearing the hull it stands in goes on clearing under its new order (stepFocus
          // takes it up when it is clear), and a hull stopped here while under way is only PROPOSED to stop, as one
          // stepFocus stops is: with the prey already in reach this is the stop that would leave it where it is.
          // Under way (above) is not `moving` 1: a hull halted on its target, or held at a formation checkpoint,
          // has `moving` 1 and stands, and has no stop to refuse. Nor is it only "moved on the last tick": a hull
          // whose step was refused for a tick in the middle of a refused halt is under way still. A standing
          // hull's accepted stop is never re-opened; one that has since driven off it is under way like any other.
          if (!this.sepClearing(id)) {
            if (underWay && this.sepIsHull(id) && this.sepMayRefuse(id)) {
              this.sepThru[id] = SEP_THRU_HOLD;
            }
            this.moving[id] = 0;
            this.fieldRef[id] = -1;
          }
          this.attackMove[id] = 0;
          this.sweepOrder[id] = 0;
          this.engaging[id] = 0;
          this.stance[id] = 0; // any order overrides a held stance
        }
      } else if (cmd.kind === 'rescue') {
        // GH-707 Task 5. Like `attack`: BEFORE the bare halt `else`, and a refused id changes
        // nothing (the generic focus release above skips this kind).
        for (const id of cmd.ids) {
          if (!this.rescueGate(id, cmd.target)) continue;
          if (this.fmLive) this.fmForget(id); // GH-859 P1a: an accepted order leaves its formation
          if (this.repairLive) this.repairTarget[id] = -1; // GH-10 S2
          this.beginRescue(id, cmd.target, false);
        }
      } else if (cmd.kind === 'tend') {
        // GH-1946: like `rescue`: before the bare halt `else`, a refused id changes nothing.
        for (const id of cmd.ids) {
          if (!this.tendGate(id, cmd.target)) continue;
          if (this.fmLive) this.fmForget(id);
          if (this.repairLive) this.repairTarget[id] = -1; // GH-10 S2
          this.beginRescue(id, cmd.target, false); // the same clean-up of every other job ...
          this.medState[id] = MED_TENDING_ORDERED; // ... then a tend, not a rescue
        }
      } else if (cmd.kind === 'repair') {
        // GH-10 S2: like `tend`, before the bare halt `else`, and a refused id changes nothing (the generic releases above skip it).
        for (const id of cmd.ids) {
          if (!this.repairGate(id, cmd.target)) continue;
          if (this.fmLive) this.fmForget(id);
          this.beginRepair(id, cmd.target);
        }
      } else if (cmd.kind === 'enterTunnel') {
        this.applyEnterTunnel(cmd.ids, cmd.tunnel);
      } else if (cmd.kind === 'vent') {
        this.applyVent(cmd.ids, cmd.mode);
      } else if (cmd.kind === 'construct') {
        this.applyConstruct(cmd.ids, cmd.structType, cmd.x, cmd.y, cmd.dir, cmd.len);
      } else if (cmd.kind === 'cancelConstruct') {
        this.applyCancelConstruct(cmd.site);
      } else if (cmd.kind === 'setStance') {
        // N3 Task 9: a patrol of the wrong length is no order at all -- refused
        // whole, before any id is halted, so it changes nothing.
        if (cmd.stance === 'patrol' && (cmd.waypoints.length < 2 || cmd.waypoints.length > MAX_PATROL_WAYPOINTS)) continue;
        // Not a plain halt: it must skip garrisoned and carried ids, which halt would pull out of their post.
        for (const id of cmd.ids) {
          if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1) continue;
          if (this.garrisonedIn[id] >= 0 || this.carriedBy[id] >= 0) continue; // the building or the vehicle is the hold (D2)
          this.defuseOrder[id] = -1; // GH-7 S3: a held stance is not a defuse
          this.defuseTicks[id] = 0;
          this.breachStops(id); // GH-3031: nor a breach
          this.haltUnit(id);
          this.haltAir(id);
          if (cmd.stance === 'ambush') this.setAmbush(id, cmd.radius ?? AMBUSH_RADIUS_DEFAULT);
          else if (cmd.stance === 'patrol') this.setPatrol(id, cmd.waypoints);
        }
      } else if (cmd.kind === 'halt') {
        for (const id of cmd.ids) {
          if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
          // GH-7 S3: a halt ORDER ends a defuse. Not in haltUnit, which stop on find also calls: a find stops a team, it does
          // not take its designation away (and the team working that device is exempt from it anyway).
          this.defuseOrder[id] = -1;
          this.defuseTicks[id] = 0;
          // GH-3031: and a breach, or a halted team still blows the charge and is billed for it. Not in haltUnit, for the
          // defuse's reason; a plain demolition is left standing on purpose (haltUnit).
          if (id >= 0 && id < this.count) this.breachStops(id);
          this.haltUnit(id);
          this.haltAir(id);
        }
      } else {
        // Exhaustive over what `commandQueue` can hold: the seven RuntimeCommand kinds
        // are excluded from its type (`queueCommand` sets them aside for the
        // runtime, N2/F4), so they need no branch here and a new sim kind still
        // fails to compile until it gets one.
        const unhandled: never = cmd;
        void unhandled;
      }
    }
    this.commandQueue = [];
  }

  // ---------------------------------------------------------------- detection

  /** Actually displacing this tick — not merely under a move order. An
   *  attack-mover halted to fight counts as stationary for stance, target
   *  motion, and signature purposes. */
  private isEffectivelyMoving(i: number): boolean {
    // Deliberately NOT changed by halt to fire, and that was measured rather
    // than assumed. A man on one knee at a SHORT halt -- an attack-move bound,
    // nothing yet inside effective range -- keeps the values of a unit on the
    // move: GDD 5.2 names three shooter stances (stationary / short-halt /
    // moving) and the sim has always priced short-halt with the moving ones.
    // A man halted for good -- idle, or an attack-mover with a target inside
    // effective range (`engaging`) -- is stationary, as he always was. Making
    // every kneeling man stationary instead took the urban 2:1+smoke assault
    // from 67% to 18% (spec 2026-10-05-infantry-halt-to-fire §6): a bound
    // would then cost the attacker his moving-target protection and buy him
    // nothing, so halt to fire changes WHEN a man shoots and moves, never
    // how hard he is to hit.
    // GH-2990: a hull whose stop was refused is on the move, whatever `engaging` says: it fires, is fired on and is
    // seen as a mover until its stop is accepted.
    return this.moving[i] === 1 && (this.sepOwes(i) || !(this.attackMove[i] === 1 && this.engaging[i] === 1));
  }

  /** Smoke density crossed by a sight line (endpoints included).
   *  `lift0`/`lift1` raise an end's eye by whole elevation levels, as in
   *  `losRay`: a garrison's floors above the ground (`eyeLift`); 0 for
   *  everyone else, which is every existing caller, so this is bit-identical
   *  where nobody is garrisoned.
   *
   *  Elevation-aware, and it has to be: a screen is a column SMOKE_RISE levels
   *  tall standing on its OWN tile's ground, not an infinitely high curtain.
   *  Height-blind, this counted a plume pooled on a valley floor against a line
   *  passing six levels above it -- one of the three things the elevation
   *  milestone left inert while every shipped map was flat, and reachable the
   *  day Tel Marum authored relief.
   *
   *  The geometry is `losRay`'s, deliberately: same endpoints, same eye height
   *  at both ends, same cross-multiplied comparison so it stays in plain
   *  integers with no division and no fixed point (elevations are 0-9, maps are
   *  at most 128 across, so every term stays under about 1,400). The line's
   *  height at step k is `lineH / total`; the plume's top is
   *  `elevation + SMOKE_RISE`; smoke counts only where the second is above the
   *  first.
   *
   *  There is no lower bound to test. A line that passes BELOW a tile's ground
   *  has already been stopped by that tile in `losRay`, so anything that
   *  reaches this comparison is at or above the plume's base by construction.
   *
   *  On flat ground every elevation is 0 and the comparison reduces to
   *  `SMOKE_RISE > EYE_HEIGHT` at every step -- always true -- so this is
   *  bit-identical to the height-blind version on every map without relief.
   *  That equivalence is what SMOKE_RISE > EYE_HEIGHT buys, and why the
   *  constant carries the warning it does. */
  private raySmoke(x0: number, y0: number, x1: number, y1: number, lift0 = 0, lift1 = 0): number {
    const w = this.width;
    let dx = x1 - x0;
    let dy = y1 - y0;
    const sx = dx < 0 ? -1 : 1;
    const sy = dy < 0 ? -1 : 1;
    dx = dx < 0 ? -dx : dx;
    dy = dy < 0 ? -dy : dy;
    const total = dx > dy ? dx : dy;
    // Both endpoints on one tile: there is no line to pass over anything, and
    // the cross-multiply below would degenerate to `0 > 0`. A man standing in
    // his own screen is in it.
    if (total === 0) return this.smoke[y0 * w + x0];
    const h0 = this.elevation[y0 * w + x0] + EYE_HEIGHT + lift0;
    const h1 = this.elevation[y1 * w + x1] + EYE_HEIGHT + lift1;
    let err = dx - dy;
    let x = x0;
    let y = y0;
    let k = 0;
    let acc = 0;
    for (;;) {
      const t = y * w + x;
      const s = this.smoke[t];
      if (s !== 0 && (this.elevation[t] + SMOKE_RISE) * total > h0 * total + (h1 - h0) * k) {
        acc += s;
      }
      if (x === x1 && y === y1) return acc;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
      k++;
    }
  }

  /** Elevation levels a unit's eye stands above its window tile's ground:
   *  its building's floors above the ground, 0 in the open (G3). */
  private eyeLift(i: number): number {
    const s = this.garrisonedIn[i];
    return s < 0 ? 0 : this.structureTypes[this.stTypeIdx[s]].floors - 1;
  }

  /** Field works: the live `aura` of the structure unit `i` is garrisoned in, or null. Live
   *  means complete (`stProgress === ONE`; a garrisoned unit's structure is alive) and owned
   *  by the occupant's own side, the area scope's owner rule: an enemy who walks into a
   *  captured outpost gets the building's window, not its owner's fittings. */
  private garrisonAura(i: number): StructureAura | null {
    const s = this.garrisonedIn[i];
    if (s < 0) return null;
    const a = this.structureTypes[this.stTypeIdx[s]].aura;
    if (a === null || this.stProgress[s] !== ONE) return null;
    const owner = this.stOwner[s];
    if ((owner !== 0 && owner !== 1) || owner !== this.side[i]) return null;
    return a;
  }

  /** Field works: the `aura.garrison.range_bonus` unit `i`'s weapon `w` adds ON TOP of its
   *  building's own bonus (`garrisonBonus`, GH-34). Direct fire only: an indirect weapon (`isIndirect`) gets none (spec §3). */
  private auraRangeBonus(i: number, w: WeaponStats): Fx {
    if (w.isIndirect) return 0;
    const a = this.garrisonAura(i);
    return a === null ? 0 : a.rangeBonus;
  }

  /** GH-34: how many tiles the building unit `i` is garrisoned in adds to its direct-fire reach: the
   *  structure type's own `garrison_range_bonus`, `GARRISON_RANGE_BONUS` for a type that does not author it
   *  (so those units take the precomputed `WeaponStats.garrison*` fields and every number is as it was). 0 in the open. */
  private garrisonBonus(i: number): Fx {
    const s = this.garrisonedIn[i];
    return s < 0 ? 0 : this.structureTypes[this.stTypeIdx[s]].garrisonRangeBonus;
  }

  /** `w`'s maximum range squared for unit `i`: longer from inside (ruling 4) by its building's bonus,
   *  longer again by a field work's range bonus. */
  private reachSq(i: number, w: WeaponStats): Fx {
    if (this.garrisonedIn[i] < 0) return w.rangeSq;
    const b = this.auraRangeBonus(i, w);
    const g = this.garrisonBonus(i);
    if (b === 0 && g === GARRISON_RANGE_BONUS) return w.garrisonRangeSq;
    const r = fx.add(fx.add(w.range, g), b);
    return fx.mul(r, r);
  }

  /** `w`'s effective range squared for unit `i`. */
  private effSq(i: number, w: WeaponStats): Fx {
    if (this.garrisonedIn[i] < 0) return w.effectiveRangeSq;
    const b = this.auraRangeBonus(i, w);
    const g = this.garrisonBonus(i);
    if (b === 0 && g === GARRISON_RANGE_BONUS) return w.garrisonEffRangeSq;
    const r = fx.add(fx.add(w.effectiveRange, g), b);
    return fx.mul(r, r);
  }

  /** `w`'s effective range for unit `i`, the hit-falloff scale. */
  private effRange(i: number, w: WeaponStats): Fx {
    if (this.garrisonedIn[i] < 0) return w.effectiveRange;
    return fx.add(fx.add(w.effectiveRange, this.garrisonBonus(i)), this.auraRangeBonus(i, w));
  }

  /** Unit `i`'s sight squared: its type's, plus a field work's `sight_bonus` from inside. */
  private sightSqOf(i: number): Fx {
    const t = this.unitTypes[this.typeIdx[i]];
    const a = this.garrisonAura(i);
    if (a === null || a.sightBonus === 0) return t.sightSq;
    const r = fx.add(t.sight, a.sightBonus);
    return fx.mul(r, r);
  }

  /** A beam slot's state as the NEXT tick will see it, for tests and presentation. The tick
   *  keeps a dwell lazily (it continues only from the tick before), so a beam that was off
   *  target last tick reads target -1, dwell 0 here, and its heat net of the drain. `locked` is
   *  true while the next tick falls inside the lockout. Allocates; never called from the tick. */
  beamState(entity: number, slot = 0): { target: number; dwell: number; heat: number; locked: boolean; lockUntil: number } {
    const k = entity * 2 + slot;
    const at = this.beamAt[k];
    const on = at >= 0 && at === this.tickCount - 1;
    const drained = at >= 0 ? this.beamHeat[k] - (this.tickCount - 1 - at) : 0;
    return {
      target: on ? this.beamTgt[k] : -1,
      dwell: on ? this.beamDwell[k] : 0,
      heat: drained > 0 ? drained : 0,
      locked: this.tickCount < this.beamLock[k],
      lockUntil: this.beamLock[k],
    };
  }

  /** Smoke density on a tile, for tests and presentation. */
  smokeAt(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    return this.smoke[y * this.width + x];
  }

  /** Bresenham over tiles: -1 if a blocked tile interrupts the ray, else the
   *  number of cover tiles crossed (endpoints excluded, capped at 8).
   *  `lift0`/`lift1` raise an end's eye by whole elevation levels: a garrison's
   *  floors above the ground (`eyeLift`); 0 for everyone else, which is every
   *  existing caller, so this is bit-identical where nobody is garrisoned. */
  private losRay(x0: number, y0: number, x1: number, y1: number, lift0 = 0, lift1 = 0): number {
    const w = this.width;
    // A building never blocks sight into or out of itself: men at the windows
    // can see and be seen. Only the structures at the ends of the ray are
    // transparent to it — everything between still blocks.
    const sFrom = this.structureOfTile[y0 * w + x0];
    const sTo = this.structureOfTile[y1 * w + x1];
    // A screen thick enough simply stops the sight line; thinner smoke
    // counts as obscuration below.
    const smoke = this.raySmoke(x0, y0, x1, y1, lift0, lift1);
    if (smoke >= SMOKE_BLOCKS_AT) return -1;
    const smokeCover = smoke > 0 ? 1 + ((smoke / SMOKE_MAX) | 0) : 0;
    let dx = x1 - x0;
    let dy = y1 - y0;
    const sx = dx < 0 ? -1 : 1;
    const sy = dy < 0 ? -1 : 1;
    dx = dx < 0 ? -dx : dx;
    dy = dy < 0 ? -dy : dy;
    // Endpoint sight heights, and the ray's step count.
    //
    // `total` is the iteration count: this is classical two-branch Bresenham,
    // so the major axis advances exactly once per iteration. It is zero only
    // when both endpoints are the same tile, and such a ray returns from the
    // equality check at the top of the loop before reaching the comparison
    // below. The cross-multiply assumes `total > 0` and is protected by that
    // early return rather than by a guard of its own -- a refactor that moved
    // the early return would divide this assumption out from under it.
    // Both ends, symmetrically: you see a body, and a body has height.
    const h0 = this.elevation[y0 * w + x0] + EYE_HEIGHT + lift0;
    const h1 = this.elevation[y1 * w + x1] + EYE_HEIGHT + lift1;
    const total = dx > dy ? dx : dy;
    let k = 0;
    let err = dx - dy;
    let x = x0;
    let y = y0;
    let coverCount = smokeCover;
    for (;;) {
      if (x === x1 && y === y1) return coverCount;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
      if (x === x1 && y === y1) return coverCount;
      const t = y * w + x;
      k++;
      // Terrain against the sight line, cross-multiplied so this stays in
      // plain integers -- no division, no fixed point. Elevations are 0-9,
      // BLOCK_RISE adds 2, and maps are at most 128 wide, so every term here
      // is under about 1,400.
      //
      // On flat ground h0 = h1 = EYE_HEIGHT, so the (h1 - h0) * k term below
      // vanishes and lineH = EYE_HEIGHT * total at every step -- the
      // comparison below reduces to `rise > EYE_HEIGHT`. Open ground and
      // transparent tiles have rise 0, so they can never block; a blocked
      // tile has rise BLOCK_RISE, and EYE_HEIGHT < BLOCK_RISE (asserted by
      // test) keeps it blocking exactly as it did before elevation existed.
      const lineH = h0 * total + (h1 - h0) * k;
      // `rise` is what the obstacle itself adds on top of bare ground -- zero
      // for open ground and for anything the ray sees straight through (a
      // fence, or the structure at either end of the ray), BLOCK_RISE for
      // everything else. The comparison below then runs once for every tile,
      // so a transparent obstacle can never make the ground it stands on
      // transparent too: a wall on a rise still has the rise beneath it.
      let rise = 0;
      if (this.blocked[t] !== 0) {
        const st = this.structureOfTile[t];
        // A fence costs you concealment on the way past, not the sight line:
        // you shoot over it. Everything taller than chest height still stops
        // the ray dead unless it is one of the two structures at its ends.
        if (st >= 0 && this.structureTypes[this.stTypeIdx[st]].lowProfile) {
          if (coverCount < 8) coverCount++;
        } else if (st < 0 || (st !== sFrom && st !== sTo)) {
          rise = BLOCK_RISE;
        }
      } else if (this.barrierLive && this.barrierWheel[t] !== 0) {
        // GH-66 (S1): a wheeled barrier is not in `blocked`, so it never occludes (it is `low_profile` by construction,
        // `barrierFromJson`), but a sight line across it costs the same step of concealment a fence does.
        if (coverCount < 8) coverCount++;
      }
      if ((this.elevation[t] + rise) * total > lineH) return -1;
      if (this.cover[t] !== 0 && coverCount < 8) coverCount++;
    }
  }

  /** Signature × strength × p for one observer→target pair. Shared by the
   *  detection system and the debug overlay (which is why it exists). */
  /**
   * Does minimum range forbid this shot?
   *
   * Minimum range models arming distance and flight time against a target
   * that is manoeuvring and shooting back. A firepower-killed vehicle is
   * doing neither -- it is a stationary hulk -- and refusing the shot there
   * is what let one sit permanently unengageable at point-blank while the
   * only weapon present that could penetrate it stood 0.7 tiles away (#105).
   * Both sides then stood still until the tick budget ran out, with no error
   * and a mission objective hanging on a unit nothing could kill.
   *
   * Deliberately narrow: it changes nothing about engaging a HEALTHY target
   * inside minimum range, which stays forbidden. `firepowerKilled` is never
   * cleared anywhere in this file, so this is the one state that can make the
   * exclusion permanent rather than momentary.
   *
   * Structures never reach here -- they cannot be firepower-killed -- so the
   * two structure-targeting sites keep the bare comparison.
   */
  private minRangeBlocks(w: WeaponStats, dSq: Fx, target: number): boolean {
    return dSq < w.minRangeSq && this.firepowerKilled[target] === 0;
  }

  /** GH-298 (officers S3): the signature multiplier a side-`oSide` unit observer reads on `tgt`: the target's
   *  `auraSigMult` for side 0 while `officerLive`, ONE otherwise. The scan and the debug oracle both ask here, so the
   *  detection grid's equivalence test still compares like with like. */
  private sigMultFor(oSide: number, tgt: number): Fx {
    const base = this.officerLive && oSide === 0 ? this.auraSigMult[tgt] : ONE;
    const boost = this.sigBoostOf(tgt);
    return boost === ONE ? base : fx.mul(base, boost);
  }

  /** GH-298 (officers S5): an officer who rallied stood up: her type's `self_signature_mult` until `sigBoostUntil`, to
   *  every observer (structure sensors included); ONE otherwise, and always ONE in a world with no officer. */
  private sigBoostOf(tgt: number): Fx {
    if (!this.officerLive || this.tickCount >= this.sigBoostUntil[tgt]) return ONE;
    const r = this.unitTypes[this.typeIdx[tgt]].orders?.rally ?? null;
    return r === null ? ONE : r.selfSigMult;
  }

  private detectionPair(obs: number, tgt: number): DetectionDebug {
    const oType = this.unitTypes[this.typeIdx[obs]];
    const oSide = this.side[obs];
    // The observer at its window (G1, B6): a garrisoned observer looks out of
    // the tile nearest the target. detectionFrom puts the target at ITS window.
    this.eyePoint(obs, this.posX[tgt], this.posY[tgt]);
    const visible = this.detectionFrom(this.eyeX, this.eyeY, this.sightSqOf(obs), oType.optics, this.eyeLift(obs), tgt, this.sigMultFor(oSide, tgt));
    const confidence = this.contact[oSide * this.capacity + tgt];
    if (!visible) {
      return { visible: false, p: 0, strength: 0, signature: 0, occlusion: ONE, distSq: this.detDistSq, confidence };
    }
    return {
      visible: true,
      p: this.detP,
      strength: this.detStrength,
      signature: this.detSig,
      occlusion: this.detOccl,
      distSq: this.detDistSq,
      confidence,
    };
  }

  /**
   * One observation from an eye at (ox, oy) -- a unit's window, or a sensor structure's
   * centroid (field works, Task 7) -- of `tgt`. Returns whether the target
   * is visible; the roll's numbers land in the `det*` scratch fields (`detDistSq` always), so
   * the call allocates nothing. `lift` raises the observer's eye by whole elevation levels
   * (`eyeLift` for a unit; 0 for a structure, whose eye stands at ground level as route
   * spotting's does). Signature x strength x p, shared by unit detection, sensor structures
   * and the debug overlay.
   */
  private detectionFrom(ox: Fx, oy: Fx, sightSq: Fx, optics: Fx, lift: number, tgt: number, sigMult: Fx): boolean {
    const tType = this.unitTypes[this.typeIdx[tgt]];
    // A garrisoned target is seen at the tile nearest the observer's own eye.
    this.eyePoint(tgt, ox, oy);
    const tx = this.eyeX;
    const ty = this.eyeY;
    const dSq = distSqFx(fx.sub(tx, ox), fx.sub(ty, oy));
    this.detDistSq = dSq;
    if (dSq > sightSq) return false;
    const cov = this.losRay(ox >> 16, oy >> 16, tx >> 16, ty >> 16, lift, this.eyeLift(tgt));
    if (cov < 0) return false;

    let sig = tType.signature;
    if (this.stance[tgt] === 1) sig = fx.mul(sig, AMBUSH_SIG);
    if (this.isEffectivelyMoving(tgt)) sig = fx.mul(sig, MOTION_SIG);
    if (this.tickCount - this.lastFired[tgt] < FIRING_SIG_TICKS) {
      sig = fx.mul(sig, tType.firingSigMult);
    }
    // A man at a window is as hard to pick out as a man in heavy cover: the
    // building's garrison cover, as for suppression (G2, ruling 2026-10-14).
    const gIn = this.garrisonedIn[tgt];
    const tCover =
      gIn >= 0
        ? this.structureTypes[this.stTypeIdx[gIn]].garrisonCover
        : this.cover[(this.posY[tgt] >> 16) * this.width + (this.posX[tgt] >> 16)];
    sig = fx.mul(sig, COVER_SIG[tCover]);
    // GH-298 (officers S3): an enemy officer's prove-the-route, ONE everywhere else (and skipped, so no world
    // without an officer takes the multiply).
    if (sigMult !== ONE) sig = fx.mul(sig, sigMult);

    const occl = fx.add(ONE, cov * OCCL_PER_COVER);
    const denom = fx.mul(fx.max(dSq, MIN_DETECT_DIST_SQ), occl);
    const strength = fx.div(fx.mul(optics, sig), denom);
    this.detP = fx.sub(ONE, fx.expNeg(fx.mul(K_DETECT, fx.mul(strength, DT))));
    this.detStrength = strength;
    this.detSig = sig;
    this.detOccl = occl;
    return true;
  }

  /** Contact state of `target` as known to `side`: 0 unknown, 1 suspected,
   *  2 identified. Read-only accessor for the renderer/overlay. */
  contactLevel(side: number, target: number): number {
    return this.contactState[side * this.capacity + target];
  }

  /**
   * Put `target` at full identified contact for `side`, as if it had been seen this
   * tick. Used by the `reveal` command and by mission start, where campaign intel
   * hands the player emplacements a previous mission's recon marked.
   *
   * Not exempt from decay: an unobserved contact fades from here like any other, so
   * intel tells you where they were, not where they are. That is the honest behaviour
   * and it needs no special case.
   */
  identifyTo(side: number, target: number): void {
    // An authority primitive: it writes whatever it is told, including
    // contact on a buried unit — which is legitimate state (a contact formed
    // before a submerge decays through the normal ladder). Containment is
    // the CALLER's job: the `reveal` handler and the mission's pre-marked
    // spawn both refuse buried targets before calling here.
    const k = side * this.capacity + target;
    this.contact[k] = ONE;
    this.lastSeenX[k] = this.posX[target];
    this.lastSeenY[k] = this.posY[target];
    this.lastSeenValid[k] = 1;
    if (this.contactState[k] === 2) return;
    this.contactState[k] = 2;
    this.pendingEvents.push({
      kind: 'contact',
      tick: this.tickCount,
      side,
      target,
      level: 'identified',
      confidence: ONE,
      observer: -1,
    });
  }

  /** Contact confidence 0..ONE of `target` as known to `side`. */
  contactConfidence(side: number, target: number): Fx {
    return this.contact[side * this.capacity + target];
  }

  /**
   * What would happen if `shooter` engaged `target` right now — the sim's own
   * hit calculation, without taking the shot. GDD 5.8: the player should know
   * what a shot will cost before paying for it.
   *
   * Eligibility deliberately mirrors bestTargetFor rather than inventing its
   * own rules, so the panel can never offer a shot the unit would refuse.
   *
   * bestTargetFor is not the whole gate, though: stepCombat holds fire
   * entirely — before target selection ever runs — for a pinned unit (gone
   * to ground, GDD 5.5) or an ambushing one that has not yet sprung (GDD
   * 5.5a). Mirror both checks exactly, in the same order stepCombat applies
   * them, so a suppressed or lying-in-wait unit never gets offered a shot it
   * would refuse to take.
   *
   * Note the identification test is on contact CONFIDENCE, not contactState.
   * contactState latches at 2 once confidence passes IDENTIFIED_AT and only
   * falls back below the much lower LOST_AT, so there is a wide band where the
   * level claims "identified" while bestTargetFor would skip the target.
   */
  projectHit(shooter: number, target: number): HitProjection {
    const cap = this.capacity;
    if (this.alive[shooter] === 0 || this.alive[target] === 0) return { kind: 'noSolution' };
    if (this.firepowerKilled[shooter] === 1) return { kind: 'noSolution' };
    // Gone to ground: no aimed return fire at all this tick (stepCombat).
    if (this.pinned[shooter] === 1) return { kind: 'holdingFire' };
    // Ambush: weapons stay cold until a target closes inside the trap radius
    // with LOS (stepCombat, via checkAmbushSpring) — regardless of which
    // enemy is being hovered.
    if (this.stance[shooter] === 1 && !this.checkAmbushSpring(shooter)) {
      return { kind: 'holdingFire' };
    }
    const sSide = this.side[shooter];
    // Civilians are never aimpoints; collateral comes from ordnance.
    if (this.side[target] === sSide || this.side[target] > 1) return { kind: 'noSolution' };
    // Men inside a building, aboard a vehicle, or under the earth cannot be
    // shot at — the same containment skip selectTarget makes.
    if (this.garrisonedIn[target] >= 0 || this.carriedBy[target] >= 0 || this.tunnelIn[target] >= 0) {
      return { kind: 'noSolution' };
    }
    // GH-3031, dead ground: the skip `engageable` makes, so the panel never offers the shot.
    if (this.breachLive && this.garrisonedIn[shooter] >= 0 && this.demoMode[target] === DEMO_MODE_BREACH && this.demoTarget[target] === this.garrisonedIn[shooter]) {
      return { kind: 'noSolution' };
    }
    if (this.contact[sSide * cap + target] < IDENTIFIED_AT) return { kind: 'unidentified' };

    const tx = this.posX[target];
    const ty = this.posY[target];
    this.eyePoint(shooter, tx, ty);
    const px = this.eyeX;
    const py = this.eyeY;
    const dSq = distSqFx(fx.sub(tx, px), fx.sub(ty, py));
    const type = this.unitTypes[this.typeIdx[shooter]];

    let best: HitProjection = { kind: 'noSolution' };
    let bestP = -1;
    for (let s = 0; s < type.weapons.length; s++) {
      const w = type.weapons[s];
      if (this.garrisonedIn[shooter] >= 0 && !w.firesFromBuilding) continue;
      if (this.dry(shooter, s, w)) continue; // GH-3016: no round, no shot to price
      if (dSq > this.reachSq(shooter, w) || this.minRangeBlocks(w, dSq, target)) continue;
      if (!w.isIndirect) {
        if (this.losRay(px >> 16, py >> 16, tx >> 16, ty >> 16, this.eyeLift(shooter), 0) < 0) continue;
      }
      const factors = this.hitFactors(shooter, w, target);
      if (factors.p <= bestP) continue;
      bestP = factors.p;
      best = {
        kind: 'shot',
        weaponId: w.id,
        pHit: factors.p,
        // selectTarget's own rule, through the same function: the real
        // penetration chance against the face the target shows this shooter.
        hurts: this.weaponHurts(w, target, px, py),
        factors,
      };
    }
    return best;
  }

  /** Public read-only inspection for the debug overlay. */
  debugDetection(obs: number, tgt: number): DetectionDebug | null {
    if (this.alive[obs] === 0 || this.alive[tgt] === 0) return null;
    if (this.side[obs] === this.side[tgt]) return null;
    return this.detectionPair(obs, tgt);
  }

  private stepDigging(): void {
    for (let r = 0; r < this.tunnelCount_; r++) {
      if (this.tnAlive[r] === 0 || this.tnVentOpen[r] === 1) continue;
      const digger = this.tnDigger[r];
      // GH-18: a digger who has given himself up digs no further (his route keeps its progress, as a dead digger's does).
      if (digger < 0 || this.alive[digger] === 0 || this.prisoner[digger] === 1) continue;
      const before = this.tnProgress[r];
      const after = fx.min(fx.add(before, this.tnDigRate[r]), this.tnLength[r]);
      this.tnProgress[r] = after;
      this.stampTrail(r, before, after);
      if (after >= this.tnLength[r]) {
        this.tnVentOpen[r] = 1;
        this.pendingEvents.push({ kind: 'ventOpened', tick: this.tickCount, tunnel: r });
      }
    }
  }

  /** Mark every tile the head passed under between two progress values.
   *  Sampled at half-tile steps: coarser skips tiles on a diagonal leg and
   *  leaves a dotted trail the player reads as two tunnels. */
  private stampTrail(r: number, from: Fx, to: Fx): void {
    const points = this.tnPoints[r];
    for (let d = fx.add(from, HALF); d < to; d = fx.add(d, HALF)) {
      const [x, y] = pointAtDistance(points, d);
      const tx = x >> 16;
      const ty = y >> 16;
      if (tx >= 0 && ty >= 0 && tx < this.width && ty < this.height) {
        this.trail[ty * this.width + tx] = TRAIL_MAX;
      }
    }
    const [ex, ey] = pointAtDistance(points, to);
    const etx = ex >> 16;
    const ety = ey >> 16;
    if (etx >= 0 && ety >= 0 && etx < this.width && ety < this.height) {
      this.trail[ety * this.width + etx] = TRAIL_MAX;
    }
  }

  private stepSurfacing(): void {
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;

      // Already up: run the exposure clock down, then go back under. The
      // volley AND the window both have to be spent — suppression does not
      // shorten it. A unit caught in the open is caught in the open, and that
      // guaranteed window is the player's whole answer to this mechanic.
      if (this.surfaceTicks[i] > 0) {
        this.surfaceTicks[i]--;
        if (this.surfaceTicks[i] === 0 && this.volleyLeft[i] <= 0) {
          this.submerge(i);
        } else if (this.surfaceTicks[i] === 0 && this.raidHasNoTarget(i)) {
          // GH-681: a seat's raid with nothing to shoot ends with its window.
          this.submerge(i);
        }
        continue;
      }
      if (this.homeTunnel[i] >= 0) {
        // Window elapsed but the burst is unfinished: hold until it is, and
        // go back down the tick it finishes. Level-triggered on purpose — the
        // window-end check above fires on one tick only, and a burst that
        // outlives the window (a slow weapon, a pin across the window's end)
        // finishes later, in ordinary combat. An edge check alone strands the
        // unit on the surface forever, homeTunnel latched, silently.
        if (this.volleyLeft[i] > 0 && !this.raidHasNoTarget(i)) continue;
        this.submerge(i);
        continue;
      }

      const r = this.tunnelIn[i];
      if (r < 0) continue;
      // GH-681: a unit crawling from the mouth is not at the vent yet. It
      // neither surfaces by itself nor can be vented until it arrives.
      if (this.tunnelEta[i] > 0) {
        this.tunnelEta[i]--;
        continue;
      }
      if (this.tnAlive[r] === 0 || this.tnVentOpen[r] === 0) continue;
      // GH-681 (T-R2): nothing on a human-held side comes up by itself; its
      // seat brings it up with `vent`. The authored enemy of a single-player
      // mission is not human-held and surfaces exactly as it always has.
      if (this.isHumanHeld(this.side[i])) continue;
      const type = this.unitTypes[this.typeIdx[i]];
      if (type.weapons.length === 0) continue;
      const [vx, vy] = this.surfacePoint(r);
      if (!this.hasTargetFrom(i, vx, vy)) continue;
      this.surfaceAt(i, r, vx, vy, true);
    }
  }

  /** Where a unit coming up route `r` stands: the vent's tile centre, or --
   *  Field works (Q7) -- beside a standing structure raised over the vent (a
   *  work raised over an unidentified route; refusing that footprint would
   *  leak the route), at its exitTile, never inside it. */
  private surfacePoint(r: number): [Fx, Fx] {
    const [vx, vy] = this.ventPos(r);
    const vs = this.structureOfTile[(vy >> 16) * this.width + (vx >> 16)];
    if (vs >= 0 && this.stAlive[vs] === 1) return this.exitTile(vs);
    return [vx, vy];
  }

  /** Bring buried unit `i` up route `r` at (vx, vy). `raid` arms the exposure
   *  window and the volley and keeps `homeTunnel`, so `stepSurfacing` takes it
   *  back down; otherwise (GH-681's `exit`) it is an ordinary surface unit. */
  private surfaceAt(i: number, r: number, vx: Fx, vy: Fx, raid: boolean): void {
    this.releaseTunnel(i);
    this.posX[i] = vx;
    this.posY[i] = vy;
    if (raid) {
      this.homeTunnel[i] = r;
      this.surfaceTicks[i] = SURFACE_SECONDS * TICKS_PER_SECOND;
      this.volleyLeft[i] = SURFACE_VOLLEY;
    }
    // Out of the shaft low and ready: the guaranteed window is the
    // player's answer to this mechanic, and a drop would spend it.
    this.braceDown(i);
    this.pendingEvents.push({ kind: 'surfaced', tick: this.tickCount, entity: i, tunnel: r });
  }

  /** GH-681: true for a raid on a HUMAN-HELD side that has nothing left to
   *  shoot at from where it stands (`hasTargetFrom`'s geometry: effective
   *  range and a sight line, no detection). A seat vents on order, target or
   *  not, so its raid can come up to an empty field, or see its target leave;
   *  the scripted hold (window AND volley) would then keep it up for good. A
   *  target still there keeps the hold: detection takes time, and the volley
   *  is the exposure the KDF is owed. Always false for a scripted side, whose
   *  surfacing is exactly what it was, but for a raider whose every weapon is dry
   *  (GH-3016), on either side: its volley can never finish, so holding for it would
   *  keep it up for good. It still stays up for its whole window. */
  private raidHasNoTarget(i: number): boolean {
    if (this.allDry(i)) return true;
    if (!this.isHumanHeld(this.side[i])) return false;
    if (this.unitTypes[this.typeIdx[i]].weapons.length === 0) return true;
    return !this.hasTargetFrom(i, this.posX[i], this.posY[i]);
  }

  /** GH-681: a raiding unit stays up for good -- the `exit` state. */
  private endRaid(i: number): void {
    this.homeTunnel[i] = -1;
    this.surfaceTicks[i] = 0;
    this.volleyLeft[i] = 0;
  }

  /** GH-681: `enterTunnel`. Each id that qualifies walks to the nearer end of
   *  route `r`; `stepTunnelEntry` takes it below on arrival. */
  private applyEnterTunnel(ids: readonly number[], r: number): void {
    if (r < 0 || r >= this.tunnelCount_ || this.tnAlive[r] === 0 || this.tnVentOpen[r] === 0) return;
    const owner = this.tnOwner[r];
    if (owner < 0) return;
    const [mx, my] = this.mouthPos(r);
    const [vx, vy] = this.ventPos(r);
    for (const id of ids) {
      if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1) continue;
      if (this.side[id] !== owner) continue;
      if (this.carriedBy[id] >= 0) continue;
      const type = this.unitTypes[this.typeIdx[id]];
      // Foot only: the vehicle predicate the boulder rule already uses.
      if (type.isAir || type.wheeled) continue;
      this.tnOrderLive = true;
      if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
      const mdx = fx.sub(mx, this.posX[id]);
      const mdy = fx.sub(my, this.posY[id]);
      const vdx = fx.sub(vx, this.posX[id]);
      const vdy = fx.sub(vy, this.posY[id]);
      const toMouth = fx.add(fx.mul(mdx, mdx), fx.mul(mdy, mdy));
      const toVent = fx.add(fx.mul(vdx, vdx), fx.mul(vdy, vdy));
      // Ties go to the mouth: the end a route is entered by.
      const atVent = toVent < toMouth;
      this.tunnelGoal[id] = atVent ? -(r + 2) : r;
      const ex = atVent ? vx : mx;
      const ey = atVent ? vy : my;
      const d = this.domainOf(id);
      const [gtx, gty] = this.nearestOpenTile(fx.toInt(ex), fx.toInt(ey), this.maskFor(d));
      this.wpCount[id] = 0;
      this.boardGoal[id] = -1;
      this.garrisonGoal[id] = -1;
      this.demolishOrder[id] = -1;
      this.breachOrderEnds(id); // GH-3031
      this.demoTicks[id] = 0;
      this.demoTarget[id] = -1;
      this.chargeOrder[id] = -1;
      this.chargeTicks[id] = 0;
      this.defuseOrder[id] = -1;
      this.defuseTicks[id] = 0;
      this.goalX[id] = fx.add(fx.fromInt(gtx), HALF);
      this.goalY[id] = fx.add(fx.fromInt(gty), HALF);
      this.fieldRef[id] = this.fieldFor(gtx, gty, d);
      this.moving[id] = 1;
      this.attackMove[id] = 0;
      this.sweepOrder[id] = 0;
      this.engaging[id] = 0;
      this.stance[id] = 0;
    }
  }

  /** GH-681: `vent`. Each buried id that has reached an open vent comes up,
   *  target or not; one still crawling is refused (Q6). */
  private applyVent(ids: readonly number[], mode: 'raid' | 'exit'): void {
    for (const id of ids) {
      if (this.alive[id] === 0) continue;
      // A seat's order: a side nobody holds (the scripted enemy) surfaces by
      // its own rule only, whatever reaches the queue.
      if (!this.isHumanHeld(this.side[id])) continue;
      // GH-707: `vent` skips the containment filter, so it must also refuse a
      // wounded man itself -- he takes no order (a raider shot down stays down).
      if (this.woundState[id] !== WOUND_NONE) continue;
      const r = this.tunnelIn[id];
      // `exit` to a raider already up keeps it up for good, as any other order does.
      if (r < 0 && mode === 'exit' && this.homeTunnel[id] >= 0) {
        this.endRaid(id);
        continue;
      }
      if (r < 0 || this.tunnelEta[id] > 0) continue;
      if (this.tnAlive[r] === 0 || this.tnVentOpen[r] === 0) continue;
      this.tnOrderLive = true;
      const [px, py] = this.surfacePoint(r);
      this.surfaceAt(id, r, px, py, mode === 'raid');
    }
  }

  /** GH-681: take a unit walking under `enterTunnel` below once it reaches its
   *  route end. Skipped outright until the first tunnel order. */
  private stepTunnelEntry(): void {
    if (!this.tnOrderLive) return;
    for (let i = 0; i < this.count; i++) {
      const g = this.tunnelGoal[i];
      if (g === -1) continue;
      const atVent = g < -1;
      const r = atVent ? -g - 2 : g;
      if (
        this.alive[i] === 0 ||
        this.routed[i] === 1 ||
        this.prisoner[i] === 1 ||
        this.tunnelIn[i] >= 0 ||
        this.carriedBy[i] >= 0 ||
        this.garrisonedIn[i] >= 0 ||
        this.tnAlive[r] === 0 ||
        this.tnVentOpen[r] === 0
      ) {
        this.tunnelGoal[i] = -1;
        continue;
      }
      const [ex, ey] = atVent ? this.ventPos(r) : this.mouthPos(r);
      const dx = fx.sub(ex, this.posX[i]);
      const dy = fx.sub(ey, this.posY[i]);
      const nearEnd = fx.add(fx.mul(dx, dx), fx.mul(dy, dy)) <= TUNNEL_ENTER_RANGE_SQ;
      // An end on blocked ground was snapped to the nearest open tile: having
      // stopped there counts as arrival, the way a door does for garrison.
      const gx = fx.sub(this.goalX[i], this.posX[i]);
      const gy = fx.sub(this.goalY[i], this.posY[i]);
      const atGoal = this.moving[i] === 0 && fx.add(fx.mul(gx, gx), fx.mul(gy, gy)) <= TUNNEL_ENTER_RANGE_SQ;
      if (!nearEnd && !atGoal) continue;
      this.tunnelGoal[i] = -1;
      if (this.tnOccupants[r] >= this.tnCapacity[r]) {
        // Full (Q4): the order is refused at the end; the unit stops there.
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        continue;
      }
      this.putInTunnel(i, r);
      this.tunnelEta[i] = atVent ? 0 : this.tnTravelTicks[r];
    }
  }

  private submerge(i: number): void {
    const r = this.homeTunnel[i];
    if (r < 0 || this.tnAlive[r] === 0) {
      // The route died while they were up. They are simply on the surface now.
      this.homeTunnel[i] = -1;
      return;
    }
    // Through putInTunnel rather than writing tunnelIn/tnOccupants here: it
    // already owns that invariant, and two code paths mutating the same
    // occupant count is how counts drift.
    this.putInTunnel(i, r);
    this.homeTunnel[i] = -1;
    this.suppression[i] = 0; // out of the fire
    this.pendingEvents.push({ kind: 'submerged', tick: this.tickCount, entity: i, tunnel: r });
  }

  /** Is there a hostile this unit could engage FROM the vent tile? Evaluated
   *  from the vent rather than the unit's current position, because that is
   *  where it will be standing. Without the sight-line half, a unit surfaces
   *  facing a wall and burns its whole window achieving nothing. */
  private hasTargetFrom(i: number, vx: Fx, vy: Fx): boolean {
    const type = this.unitTypes[this.typeIdx[i]];
    const lead = this.leadSlot(i, type);
    const w = type.weapons[lead];
    if (this.dry(i, lead, w)) return false; // GH-3016: nothing to fire, so nothing it could engage
    const sSide = this.side[i];
    const gx = vx >> 16;
    const gy = vy >> 16;
    for (let t = 0; t < this.count; t++) {
      if (this.alive[t] === 0 || this.side[t] === sSide || this.side[t] > 1) continue;
      if (this.garrisonedIn[t] >= 0 || this.carriedBy[t] >= 0 || this.tunnelIn[t] >= 0) continue;
      const dSq = distSqFx(fx.sub(this.posX[t], vx), fx.sub(this.posY[t], vy));
      if (dSq > w.effectiveRangeSq) continue;
      if (this.losRay(gx, gy, this.posX[t] >> 16, this.posY[t] >> 16) < 0) continue;
      return true;
    }
    return false;
  }

  /**
   * One observation of `tgt` by `obs` for stepDetection: detectionPair's sight test with the observer's per-call
   * terms (`sightSq`, `optics`, `lift`) hoisted, and no result object. Writes only (oSide, tgt)'s slots, so the
   * order of targets inside one observer changes nothing (GH-24).
   */
  private observeTarget(obs: number, oSide: number, tgt: number, sightSq: Fx, optics: Fx, lift: number, cap: number): void {
    // The observer at its window (G1, B6): a garrisoned observer looks out of
    // the tile nearest the target. detectionFrom puts the target at ITS window.
    this.eyePoint(obs, this.posX[tgt], this.posY[tgt]);
    if (!this.detectionFrom(this.eyeX, this.eyeY, sightSq, optics, lift, tgt, this.sigMultFor(oSide, tgt))) return;
    const p = this.detP;
    const k = oSide * cap + tgt;
    this.seenThisTick[k] = 1;
    if (p > this.bestObserverP[k]) {
      this.bestObserverP[k] = p;
      this.bestObserver[k] = obs;
    }
    this.lastSeenX[k] = this.posX[tgt];
    this.lastSeenY[k] = this.posY[tgt];
    this.lastSeenValid[k] = 1;
    const c = this.contact[k];
    this.contact[k] = fx.add(c, fx.mul(fx.sub(ONE, c), p));
  }

  /** Unit `i`'s sight radius (Fx tiles): the radius `sightSqOf` squares. */
  private sightOf(i: number): Fx {
    const t = this.unitTypes[this.typeIdx[i]];
    const a = this.garrisonAura(i);
    if (a === null || a.sightBonus === 0) return t.sight;
    return fx.add(t.sight, a.sightBonus);
  }

  private stepDetection(): void {
    const cap = this.capacity;
    this.seenThisTick.fill(0);
    this.bestObserver.fill(-1);
    this.bestObserverP.fill(0);
    // GH-24: targets come from a bucket grid, so an observer reads only the cells its sight can reach. The outer
    // loop stays the observer loop in ascending id, which is the only order the result depends on (accrual rounds
    // per step, and bestObserver keeps the first highest p); each target writes only its own (side, target) slot.
    // The exactness argument is in detection-grid.ts's header.
    const scan = this.detectionScan();
    const grid = scan.grid;
    const gridOn = grid.on && !scan.all;
    if (gridOn) grid.build(this.count, this.alive, this.tunnelIn, this.garrisonedIn, this.posX, this.posY);
    const wFx = this.width << 16;
    const hFx = this.height << 16;
    for (let obs = 0; obs < this.count; obs++) {
      if (this.alive[obs] === 0) continue;
      const oSide = this.side[obs];
      if (oSide > 1) continue; // civilians (side 2) observe nothing
      if (this.prisoner[obs] === 1) continue; // GH-18: a prisoner spots nothing for his side
      // Underground observes nothing: the earth blocks sight outbound as well
      // as inbound, so a contained unit must not feed its side's contact
      // array. Surfacing is unaffected — hasTargetFrom deliberately reads
      // ground truth for the spring decision, not contacts, so the ambush
      // still springs; only the first aimed shot waits on a real observation.
      if (this.tunnelIn[obs] >= 0) continue;
      // Per observer, independent of the target: what detectionPair computes on every call.
      const sightSq = this.sightSqOf(obs);
      const optics = this.unitTypes[this.typeIdx[obs]].optics;
      const lift = this.eyeLift(obs);
      const ox = this.posX[obs];
      const oy = this.posY[obs];
      const gIn = this.garrisonedIn[obs];
      if (!gridOn || (gIn < 0 && (ox < 0 || oy < 0 || ox >= wFx || oy >= hFx))) {
        for (let tgt = 0; tgt < this.count; tgt++) {
          if (this.alive[tgt] === 0 || this.side[tgt] === oSide) continue;
          // Underground is unseen: not observed this tick, so an existing
          // contact decays through the normal ladder to `lost`. This
          // deliberately DIVERGES from the garrison precedent — a garrisoned
          // unit stays detectable, which is how selectStructureTarget finds an
          // occupied building — because earth blocks sight and the trail
          // contact ladder (tnContact) is meant to be the ONLY channel for
          // knowing about a tunnel. Do not "fix" the asymmetry.
          if (this.tunnelIn[tgt] >= 0) continue;
          this.observeTarget(obs, oSide, tgt, sightSq, optics, lift, cap);
        }
        continue;
      }
      // The tiles this observer's eye can stand on: its own, or any of its building's (eyePoint).
      let tx0 = ox >> 16;
      let ty0 = oy >> 16;
      let tx1 = tx0;
      let ty1 = ty0;
      if (gIn >= 0) {
        const tiles = this.stTiles[gIn];
        const w = this.width;
        tx0 = w;
        ty0 = this.height;
        tx1 = -1;
        ty1 = -1;
        for (let j = 0; j < tiles.length; j++) {
          const t = tiles[j];
          const x = t % w;
          const y = (t - x) / w;
          if (x < tx0) tx0 = x;
          if (x > tx1) tx1 = x;
          if (y < ty0) ty0 = y;
          if (y > ty1) ty1 = y;
        }
      }
      grid.box(tx0, ty0, tx1, ty1, reachTiles(this.sightOf(obs)));
      for (let cy = grid.cy0; cy <= grid.cy1; cy++) {
        for (let cx = grid.cx0; cx <= grid.cx1; cx++) {
          const c = grid.cell(cx, cy);
          const end = grid.start[c + 1];
          for (let j = grid.start[c]; j < end; j++) {
            const tgt = grid.items[j];
            if (this.side[tgt] === oSide) continue;
            this.observeTarget(obs, oSide, tgt, sightSq, optics, lift, cap);
          }
        }
      }
      // Garrisoned or off-map targets: seen from wherever they are, so every observer reads them.
      for (let j = 0; j < grid.overflowN; j++) {
        const tgt = grid.overflow[j];
        if (this.side[tgt] === oSide) continue;
        this.observeTarget(obs, oSide, tgt, sightSq, optics, lift, cap);
      }
    }
    if (this.fwLive) this.sensorObservations();
    // Decay unobserved contacts; emit state transitions.
    for (let s = 0; s < 2; s++) {
      for (let tgt = 0; tgt < this.count; tgt++) {
        const k = s * cap + tgt;
        if (this.seenThisTick[k] === 0) {
          this.contact[k] = fx.mul(this.contact[k], CONTACT_DECAY);
        }
        const c = this.contact[k];
        const st = this.contactState[k];
        if (st < 2 && c >= IDENTIFIED_AT) {
          this.contactState[k] = 2;
          this.pushContact(s, tgt, 'identified', c, k);
        } else if (st < 1 && c >= SUSPECTED_AT) {
          this.contactState[k] = 1;
          this.pushContact(s, tgt, 'suspected', c, k);
        } else if (st > 0 && c < LOST_AT) {
          this.contactState[k] = 0;
          this.pushContact(s, tgt, 'lost', c, k);
        }
      }
    }
    // Field works: the routes each side's complete sensor structures hold this
    // tick, one OR per structure (stRouteMask is cached geometry). 0 unless fwLive.
    let sensed0 = 0;
    let sensed1 = 0;
    if (this.fwLive && this.tunnelCount_ > 0) {
      for (let st = 0; st < this.structureCount_; st++) {
        const owner = this.sensorOwner(st);
        if (owner === 0) sensed0 |= this.stRouteMask[st];
        else if (owner === 1) sensed1 |= this.stRouteMask[st];
      }
    }
    // A route is found through the spoil it leaves, not by seeing the tunnel.
    // Confidence accrues against the ROUTE rather than per trail tile: a second
    // per-tile contact array would cost width*height*2 for a fact the player
    // reads as one binary ("do I know where this tunnel is").
    for (let r = 0; r < this.tunnelCount_; r++) {
      if (this.tnAlive[r] === 0) continue;
      for (let s = 0; s < 2; s++) {
        const k = s * MAX_TUNNELS + r;
        // A sensor structure holds the route identified while it stands --
        // held, not latched: once it falls the bit is gone and the contact
        // decays down the ladder below, as a departed mark_tunnel carrier's does.
        if ((((s === 0 ? sensed0 : sensed1) >> r) & 1) !== 0) {
          this.identifyTunnelTo(s, r, -1, this.tnContactState[k] !== 2 ? this.sensorHoldingRoute(s, r) : -1);
          continue;
        }
        // `mark_tunnel` senses the ROUTE, not its spoil: a trained eye with a
        // clear sight line to any tile the route runs under hands its side
        // the route identified outright — no dwell, no spoil, no tuning
        // constant. This is the only authorable identification that reaches
        // a pre_dug route, which never stamps trail; without it, spoil is
        // the sole channel and no authored mission could ever identify
        // exactly the routes missions are most likely to author. Run every
        // tick, identified or not: the carrier standing in range is what
        // HOLDS the contact at identified. mark_tunnel is a detector, not a
        // cartographer — the moment nobody who can sense the route is near
        // it, the knowledge starts to fade (the decay branch below).
        const marker = this.markerSeeingRoute(s, r);
        if (marker >= 0) {
          this.identifyTunnelTo(s, r, marker);
          continue;
        }
        const strength = this.trailStrengthFor(s, r);
        if (strength > 0) {
          const p = fx.sub(ONE, fx.expNeg(fx.mul(K_DETECT, fx.mul(strength, DT))));
          const c = this.tnContact[k];
          this.tnContact[k] = fx.add(c, fx.mul(fx.sub(ONE, c), p));
        } else {
          // Unwatched contact decays — IDENTIFIED included. This deliberately
          // REVERSES an earlier rule that froze identified contact forever
          // ("a tunnel is fixed geography"): playtest overruled it. Tunnel
          // visibility is live, detector-shaped — a side knows a route is
          // there only while a living `mark_tunnel` carrier holds a sight
          // line to it (the branch above) or someone is watching its spoil
          // (the accrual branch) — so an identified route nobody senses any
          // more fades down the same ladder every unit contact uses: c drops
          // below LOST_AT (~322 ticks from full confidence), the ladder
          // emits `lost`, and the route is unknown again.
          //
          // The failure the frozen rule was added for — a mark_tunnel
          // handover expiring mid-CHARGE, watched killing a charge at 117 of
          // 160 ticks — cannot recur WHILE the charging team holds a clear
          // sight line to some route tile within its sight: the normal
          // case, since it stands within CHARGE_RANGE (2 tiles) in the open
          // and yahalom_squad carries mark_tunnel with sight 8
          // (stepDetection runs before stepTunnelCharge inside a tick, and
          // tunnels.test.ts's "live visibility" suite pins the lone-team
          // charge). A carrier with EVERY line to its route blocked holds
          // nothing and works on the handover alone, and the hysteresis
          // decides it: the state stays identified until the contact falls
          // below LOST_AT (~322 ticks from the handover), not IDENTIFIED_AT
          // (~71). Its charge completes if the walk plus the 160 charge
          // ticks fits inside those ~322; otherwise the clock is zeroed
          // part-way when the route is lost, with no player cue yet. An
          // order given after the loss (scripted only: tunnelAt offers the
          // route to the player at identified alone) never runs, its clock
          // held at 0. The same suite pins both ends ("a carrier blind to
          // its route", GH-2452). A handover CAN also lapse mid-walk —
          // accepted: the team re-finds the route itself as it closes to
          // within its own sight of it.
          this.tnContact[k] = fx.mul(this.tnContact[k], CONTACT_DECAY);
        }
        const c = this.tnContact[k];
        const st = this.tnContactState[k];
        if (st < 2 && c >= IDENTIFIED_AT) {
          this.tnContactState[k] = 2;
          this.pendingEvents.push({ kind: 'tunnelContact', tick: this.tickCount, side: s, tunnel: r, level: 'identified', observer: -1 });
        } else if (st < 1 && c >= SUSPECTED_AT) {
          this.tnContactState[k] = 1;
          this.pendingEvents.push({ kind: 'tunnelContact', tick: this.tickCount, side: s, tunnel: r, level: 'suspected', observer: -1 });
        } else if (st > 0 && c < LOST_AT) {
          this.tnContactState[k] = 0;
          this.pendingEvents.push({ kind: 'tunnelContact', tick: this.tickCount, side: s, tunnel: r, level: 'lost', observer: -1 });
        }
      }
    }
    if (this.devLive) this.stepDeviceContact(); // GH-7 S2: the device ladder, after the tunnel ladder (§4.2)
    if (this.fwLive) this.latchOwnedStructures();
  }

  /**
   * Field works (#277): the owned-structure identification latch. For every
   * living OWNED structure (owner 0 or 1) the other side has not yet seen, set
   * `stKnown[other * MAX_STRUCTURES + s]` the first tick a living unit of that
   * side has a sight line to one of its footprint tiles inside its own sight.
   * Neutral structures (-1) never latch, and a set latch is never cleared.
   *
   * The sight test is detectionPair's: the observer at its window (`eyePoint`,
   * lifted by its floors, `eyeLift`), squared distance to the tile centre
   * against `sightSq`, and `losRay` with the structure at the ray's END, which
   * losRay treats as transparent, so the building's own tiles never hide it.
   * No probability roll: a building is not a man in cover -- seen is seen.
   * Observers are filtered as stepDetection's are (alive, side 0/1, not
   * underground). Runs only while `fwLive` (an owned structure implies it), so
   * a world with no owned structure pays nothing; allocates nothing.
   */
  private latchOwnedStructures(): void {
    const w = this.width;
    for (let s = 0; s < this.structureCount_; s++) {
      if (this.stAlive[s] === 0) continue;
      const owner = this.stOwner[s];
      if (owner !== 0 && owner !== 1) continue;
      const other = 1 - owner;
      const k = other * MAX_STRUCTURES + s;
      if (this.stKnown[k] !== 0) continue;
      const tiles = this.stTiles[s];
      let seen = false;
      for (let obs = 0; obs < this.count && !seen; obs++) {
        if (this.alive[obs] === 0 || this.side[obs] !== other) continue;
        if (this.tunnelIn[obs] >= 0) continue;
        const sightSq = this.sightSqOf(obs);
        this.eyePoint(obs, this.stCx[s], this.stCy[s]);
        const ox = this.eyeX;
        const oy = this.eyeY;
        const lift = this.eyeLift(obs);
        for (let j = 0; j < tiles.length; j++) {
          const t = tiles[j];
          const tx = t % w;
          const ty = (t - tx) / w;
          const dSq = distSqFx(fx.sub(fx.add(fx.fromInt(tx), HALF), ox), fx.sub(fx.add(fx.fromInt(ty), HALF), oy));
          if (dSq > sightSq) continue;
          if (this.losRay(ox >> 16, oy >> 16, tx, ty, lift, 0) < 0) continue;
          seen = true;
          break;
        }
      }
      if (seen) this.stKnown[k] = 1;
    }
  }

  /** Best observation any unit of `side` has on route `r` this tick: the
   *  strongest single trail tile it can see. Zero when nobody sees any spoil. */
  private trailStrengthFor(side: number, r: number): Fx {
    let best = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.side[i] !== side || this.tunnelIn[i] >= 0) continue;
      const type = this.unitTypes[this.typeIdx[i]];
      const px = this.posX[i] >> 16;
      const py = this.posY[i] >> 16;
      // `sight` is Fx tiles on UnitType (there is no integer form); the scan
      // window wants whole tiles, so round up to avoid clipping the last ring.
      const reach = fx.toInt(fx.ceil(type.sight));
      for (let ty = py - reach; ty <= py + reach; ty++) {
        for (let tx = px - reach; tx <= px + reach; tx++) {
          if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) continue;
          const density = this.trail[ty * this.width + tx];
          if (density === 0) continue;
          if (this.tunnelOfTile(r, tx, ty) === 0) continue;
          const dSq = distSqFx(
            fx.sub(fx.add(fx.fromInt(tx), HALF), this.posX[i]),
            fx.sub(fx.add(fx.fromInt(ty), HALF), this.posY[i])
          );
          if (dSq < MIN_DETECT_DIST_SQ) continue;
          if (this.losRay(px, py, tx, ty) < 0) continue;
          const sig = fx.mul(TRAIL_SIGNATURE, fx.div(fx.fromInt(density), fx.fromInt(TRAIL_MAX)));
          const strength = fx.div(fx.mul(type.optics, sig), dSq);
          if (strength > best) best = strength;
        }
      }
    }
    return best;
  }

  /** Can any living `mark_tunnel` unit of `side` see route `r` ITSELF — a
   *  clear sight line to any tile the route passes under, inside the unit's
   *  own sight radius? Trail density plays no part: this is the channel that
   *  finds a pre_dug route, which never had any. First hit wins. Same scan
   *  shape as trailStrengthFor above, and like it allocates nothing. Returns
   *  the carrier's entity id, or -1 when none sees it — callers that only
   *  need the boolean fact use `>= 0`. */
  private markerSeeingRoute(side: number, r: number): number {
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.side[i] !== side || this.tunnelIn[i] >= 0) continue;
      const type = this.unitTypes[this.typeIdx[i]];
      if (!type.canMarkTunnel) continue;
      const px = this.posX[i] >> 16;
      const py = this.posY[i] >> 16;
      // Whole-tile scan window, rounded up so the last ring is not clipped —
      // trailStrengthFor's rule.
      const reach = fx.toInt(fx.ceil(type.sight));
      for (let ty = py - reach; ty <= py + reach; ty++) {
        for (let tx = px - reach; tx <= px + reach; tx++) {
          if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) continue;
          if (this.tunnelOfTile(r, tx, ty) === 0) continue;
          const dSq = distSqFx(
            fx.sub(fx.add(fx.fromInt(tx), HALF), this.posX[i]),
            fx.sub(fx.add(fx.fromInt(ty), HALF), this.posY[i])
          );
          // The window is square; sight is round. No MIN_DETECT floor here:
          // that guard exists to cap the 1/dSq division trailStrengthFor
          // performs, this predicate divides by nothing, and standing over
          // the route is the best look at it there is.
          if (dSq > type.sightSq) continue;
          if (this.losRay(px, py, tx, ty) < 0) continue;
          return i;
        }
      }
    }
    return -1;
  }

  /** Does route `r` pass under this tile? */
  private tunnelOfTile(r: number, tx: number, ty: number): number {
    return this.tnTiles[r].has(ty * this.width + tx) ? 1 : 0;
  }

  /** Which of the three contact states `side` holds on route `r`. */
  tunnelContactLevel(side: number, r: number): 0 | 1 | 2 {
    return this.tnContactState[side * MAX_TUNNELS + r] as 0 | 1 | 2;
  }

  /** Does route `r` pass under tile (tx, ty)? Presentation read: the renderer
   *  uses it to decide which spoil tiles a suspected-route tint may claim.
   *  Read-only over load-time data — nothing here can influence an outcome. */
  tunnelUnderTile(r: number, tx: number, ty: number): boolean {
    if (r < 0 || r >= this.tunnelCount_) return false;
    return this.tnTiles[r].has(ty * this.width + tx);
  }

  /** Can any living surface unit of `side` currently see tile (tx, ty) —
   *  inside its own sight radius, with a clear line of sight? The observer
   *  set is trailStrengthFor's — alive, of the side, above ground, ANY
   *  unit type — because this is the read the renderer draws the SPOIL
   *  rung with, and the dirt is driven up the contact ladder by exactly
   *  these eyes: anyone can see disturbed earth. Presentation read,
   *  tunnelUnderTile's sibling; pure over current state (invariant 4). */
  sideSeesTile(side: number, tx: number, ty: number): boolean {
    return this.seesTile(side, tx, ty, false);
  }

  /** sideSeesTile restricted to `mark_tunnel` carriers — the eyes that
   *  read the ROUTE, not just its dirt (markerSeeingRoute's per-unit
   *  filters). The renderer draws the identified line with it, so the line
   *  lights up around a sweeping drone or Yahalom and fades behind them —
   *  only a detector tells you what the dirt means. Pure read
   *  (invariant 4). */
  markerSeesTile(side: number, tx: number, ty: number): boolean {
    return this.seesTile(side, tx, ty, true);
  }

  /** Shared body of the two tile-sight reads above. Round sight rather
   *  than trailStrengthFor's square scan window, and no MIN_DETECT floor,
   *  both per markerSeeingRoute's own reasoning: the floor exists to cap a
   *  1/dSq division no predicate here performs — a unit standing on the
   *  dirt sees the dirt, even though its accrual skips that tile. */
  private seesTile(side: number, tx: number, ty: number, carriersOnly: boolean): boolean {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.side[i] !== side || this.tunnelIn[i] >= 0) continue;
      const type = this.unitTypes[this.typeIdx[i]];
      if (carriersOnly && !type.canMarkTunnel) continue;
      const dSq = distSqFx(
        fx.sub(fx.add(fx.fromInt(tx), HALF), this.posX[i]),
        fx.sub(fx.add(fx.fromInt(ty), HALF), this.posY[i])
      );
      if (dSq > type.sightSq) continue;
      if (this.losRay(this.posX[i] >> 16, this.posY[i] >> 16, tx, ty) < 0) continue;
      return true;
    }
    return false;
  }

  /** `mark_tunnel`: recon hands a route over identified, no dwell required.
   *  Held, not latched: stepDetection re-calls this every tick some carrier
   *  keeps the route in sight, and once nothing does, the contact decays
   *  back down the ladder like any other — visibility is live. */
  identifyTunnelTo(side: number, r: number, observer = -1, observerStructure = -1): void {
    const k = side * MAX_TUNNELS + r;
    this.tnContact[k] = ONE;
    if (this.tnContactState[k] !== 2) {
      this.tnContactState[k] = 2;
      if (observerStructure >= 0) {
        this.pendingEvents.push({ kind: 'tunnelContact', tick: this.tickCount, side, tunnel: r, level: 'identified', observer, observerStructure });
      } else {
        this.pendingEvents.push({ kind: 'tunnelContact', tick: this.tickCount, side, tunnel: r, level: 'identified', observer });
      }
    }
  }

  /** Field works: the side a structure observes for as a sensor this tick -- its owner (0/1)
   *  when it is alive, complete and has an `aura.sensor` -- else -1. */
  private sensorOwner(st: number): number {
    if (this.stAlive[st] === 0 || this.stProgress[st] !== ONE) return -1;
    const owner = this.stOwner[st];
    if (owner !== 0 && owner !== 1) return -1;
    const a = this.structureTypes[this.stTypeIdx[st]].aura;
    return a === null || a.sensor === null ? -1 : owner;
  }

  /** The lowest-id live sensor structure of `side` holding route `r`, -1 none. Only asked on
   *  the tick a route turns identified, for the event's label. */
  private sensorHoldingRoute(side: number, r: number): number {
    for (let st = 0; st < this.structureCount_; st++) {
      if (this.sensorOwner(st) === side && ((this.stRouteMask[st] >> r) & 1) !== 0) return st;
    }
    return -1;
  }

  /** Push a unit-contact transition. The structure label rides only on a structure-sourced
   *  observation (`bestObserver` -1 with a winning sensor), so every unit-sourced event keeps
   *  its exact shape. */
  private pushContact(side: number, target: number, level: ContactLevel, c: Fx, k: number): void {
    const observer = this.bestObserver[k];
    const st = observer === -1 && this.fwLive ? this.bestObserverStructure[k] : -1;
    if (st >= 0) {
      this.pendingEvents.push({ kind: 'contact', tick: this.tickCount, side, target, level, confidence: c, observer, observerStructure: st });
    } else {
      this.pendingEvents.push({ kind: 'contact', tick: this.tickCount, side, target, level, confidence: c, observer });
    }
  }

  /**
   * Field works (#277 Task 7): every complete, owned sensor structure observes as an eye of
   * its owner's side, feeding the same contact arrays the unit loop does (spec §3, "Intel
   * centre"). The eye is the centroid at ground level -- route spotting's rule -- with the
   * type's sight and optics, through `detectionFrom`, the unit path's own roll. A structure
   * that wins a (side, target) pair sets `bestObserver` to -1 and labels the pair in
   * `bestObserverStructure`. Targets are filtered exactly as the unit loop's (alive, other
   * side, not underground). Called only while `fwLive`; allocates nothing.
   */
  private sensorObservations(): void {
    const cap = this.capacity;
    this.bestObserverStructure.fill(-1);
    for (let st = 0; st < this.structureCount_; st++) {
      const owner = this.sensorOwner(st);
      if (owner < 0) continue;
      const a = this.structureTypes[this.stTypeIdx[st]].aura;
      const sensor = a === null ? null : a.sensor;
      if (sensor === null) continue;
      const ox = this.stCx[st];
      const oy = this.stCy[st];
      for (let tgt = 0; tgt < this.count; tgt++) {
        if (this.alive[tgt] === 0 || this.side[tgt] === owner) continue;
        if (this.tunnelIn[tgt] >= 0) continue;
        // GH-298: prove-the-route is a unit observer's reading; a structure sensor takes none. A rallied officer's own
        // raised signature (S5) it does see: she stood up, whoever is looking.
        if (!this.detectionFrom(ox, oy, sensor.sightSq, sensor.optics, 0, tgt, this.sigBoostOf(tgt))) continue;
        const k = owner * cap + tgt;
        this.seenThisTick[k] = 1;
        const p = this.detP;
        if (p > this.bestObserverP[k]) {
          this.bestObserverP[k] = p;
          this.bestObserver[k] = -1;
          this.bestObserverStructure[k] = st;
        }
        this.lastSeenX[k] = this.posX[tgt];
        this.lastSeenY[k] = this.posY[tgt];
        this.lastSeenValid[k] = 1;
        const c = this.contact[k];
        this.contact[k] = fx.add(c, fx.mul(fx.sub(ONE, c), p));
      }
    }
  }

  // ------------------------------------------------------------------- combat

  /** Which arc the last `presentedArmor` call resolved: an index into
   *  FACING_ARCS (0 front, 1 side, 2 rear). Scratch, read straight after the
   *  call that wrote it — a number rather than a returned pair, so the hot
   *  path allocates nothing. Never hashed, never read across ticks. */
  private presentedArc = 0;

  /**
   * The plate `target` presents to a round arriving from (ox, oy) — GDD 5.3:
   * the facing arc the incoming bearing falls in relative to the hull, the
   * obliquity bonus inside the front arc, and ERA against the shaped-charge
   * family. resolveHit reads it with the round's ORIGIN; target selection
   * and projectHit read it with the shooter's position now, so what a gunner
   * picks and what the round then meets are the same arithmetic.
   */
  private presentedArmor(target: number, ox: Fx, oy: Fx, cls: number): Fx {
    const tType = this.unitTypes[this.typeIdx[target]];
    const inc = fx.atan2(fx.sub(oy, this.posY[target]), fx.sub(ox, this.posX[target]));
    const rel = fx.abs(fx.angleDiff(inc, this.facing[target]));
    let armor: Fx;
    if (rel <= ARC_60) {
      this.presentedArc = 0;
      // Obliquity: rounds arriving off-axis inside the arc see thicker plate.
      armor = fx.mul(tType.armorFront, fx.add(ONE, fx.mul(OBLIQ_MAX, fx.div(rel, ARC_60))));
    } else if (rel >= ARC_120) {
      this.presentedArc = 2;
      armor = tType.armorRear;
    } else {
      this.presentedArc = 1;
      armor = tType.armorSide;
    }
    if (tType.era && (SHAPED_MASK & (1 << cls)) !== 0) {
      armor = fx.mul(armor, ERA_SHAPED_MULT);
    }
    return armor;
  }

  /**
   * Can weapon `w`, fired from (px, py), hurt entity `t`? The ONE rule both
   * selectTarget and projectHit use. A soft target: always. An armoured one:
   * only when the real P(penetration) — penZ over the plate presentedArmor
   * says it shows that bearing, the curve resolveHit rolls — reaches
   * PEN_HURTS_MIN. It used to be "pen >= a quarter of side armour, whatever
   * the facing", which let a 30 mm (pen 120) count a Lavi (side 300) as
   * hurtable at a real chance of 0 front and side, 0.02 rear.
   */
  private weaponHurts(w: WeaponStats, t: number, px: Fx, py: Fx): boolean {
    if (this.unitTypes[this.typeIdx[t]].isSoft) return true;
    return fx.normCdf(penZ(w.penetration, this.presentedArmor(t, px, py, w.cls))) >= PEN_HURTS_MIN;
  }

  /** The squared distance the last `engageable` call measured, valid only
   *  when it returned true. Scratch, read straight after the call that wrote
   *  it -- a field rather than a returned pair, so the hot scan allocates
   *  nothing (the `presentedArc` idiom). Never hashed, never read across
   *  ticks. */
  private engageDSq = 0;
  /** Where the last `engageable` call measured from (the shooter, or its
   *  window), valid only when it returned true. Scratch like engageDSq. */
  private engageOX: Fx = 0;
  private engageOY: Fx = 0;

  /**
   * May weapon `w` of `shooter` take `t` as its target THIS tick, measured
   * from `eyePoint`? selectTarget's whole per-candidate filter,
   * in its own order, and the ONE copy of it: the scan, the ordered-focus
   * preference (GH-420, R-2) and stepFocus's reach test (R-3) all ask here,
   * so what a slot may shoot and what an order may prefer cannot drift.
   * Writes `engageDSq`, `engageOX` and `engageOY` when it returns true.
   * Penetration is NOT part of it:
   * the scan ranks an unhurtable target as a last resort rather than
   * excluding it, and the focus paths add `weaponHurts` themselves.
   */
  private engageable(shooter: number, w: WeaponStats, t: number, civilians = false): boolean {
    const sSide = this.side[shooter];
    // Civilians (side 2) are never targets — collateral comes from
    // ordnance, not aimpoints. That asymmetry is what ROE scores. The one
    // exception (GH-1438 E6) is `selectTarget`'s second scan for a shooter
    // flagged `fires_on_civilians`, which passes `civilians` and asks about
    // side 2 alone; every other caller asks about the fighting sides only.
    if (this.alive[t] === 0 || this.side[t] === sSide) return false;
    if (civilians ? this.side[t] !== 2 : this.side[t] > 1) return false;
    // GH-707: a wounded man is hors de combat -- nobody picks him (splash still finds him).
    if (this.woundLive && this.horsDeCombat(t)) return false;
    // Men inside a building cannot be shot at: the building is in the way,
    // and taking it down is the only way to reach them. A tunnel is the same
    // idea a third time — the earth is in the way, and Yahalom is the way in.
    if (this.garrisonedIn[t] >= 0 || this.carriedBy[t] >= 0 || this.tunnelIn[t] >= 0) return false;
    // GH-3031, dead ground: the men inside a building cannot fire at a team while its breach clock runs on THAT building
    // (`demoTarget` is set only while the team is stopped in reach, not pinned). Every other enemy can.
    if (this.breachLive && this.garrisonedIn[shooter] >= 0 && this.demoMode[t] === DEMO_MODE_BREACH && this.demoTarget[t] === this.garrisonedIn[shooter]) return false;
    if (this.contact[sSide * this.capacity + t] < IDENTIFIED_AT) return false;
    // A weapon that cannot elevate does not get to pick a target it could
    // never hit. Filtered here rather than at the hit roll so the shooter
    // keeps looking and engages something it *can* hurt, instead of locking
    // on to an aircraft and firing into the sky for the rest of the fight.
    if (this.isAirborne(t) ? !w.canTargetAir : !w.canTargetGround) return false;
    // From the window, for a man inside (G1).
    this.eyePoint(shooter, this.posX[t], this.posY[t]);
    const px = this.eyeX;
    const py = this.eyeY;
    const dSq = distSqFx(fx.sub(this.posX[t], px), fx.sub(this.posY[t], py));
    if (dSq > this.reachSq(shooter, w) || this.minRangeBlocks(w, dSq, t)) return false;
    if (!w.isIndirect) {
      if (this.losRay(px >> 16, py >> 16, this.posX[t] >> 16, this.posY[t] >> 16, this.eyeLift(shooter), 0) < 0) return false;
    }
    // A beam needs its OWN clear line (E6 GH-274 item 3): any smoke on it blocks, thin or
    // thick, however well another unit's identification has the target. losRay only refuses a
    // screen thick enough to stop sight; this refuses the thinnest wisp. Here, in the one copy
    // of the filter, so the scan, an ordered focus and stepFocus's reach all agree.
    if (
      w.beam !== null &&
      this.raySmoke(px >> 16, py >> 16, this.posX[t] >> 16, this.posY[t] >> 16, this.eyeLift(shooter), 0) > 0
    ) {
      return false;
    }
    this.engageDSq = dSq;
    this.engageOX = px;
    this.engageOY = py;
    return true;
  }

  /**
   * GH-298 (officers S4, Ronen's fire distribution; spec §2.3, build plan GH-2796 S4): one O(n) pass at the head of
   * stepCombat, before the shooter loop overwrites `curTarget`. For every living, armed shooter flagged by an officer's
   * `fire_distribution` aura, its LAST tick's primary target `t`, if still alive, records the lowest such shooter id:
   * `firstEngager[t] = min(firstEngager[t], s)`. Reading only last tick's hashed `curTarget` makes it order-free, and
   * the lowest id keeping its target while higher ids move off is what stops two tanks swapping every tick. A
   * firepower-killed hull is skipped: stepCombat never re-selects for it, so its `curTarget` is stale. Called only
   * while `officerLive`; allocates nothing.
   * - The claim is slot 0's (`curTarget`), while selectTarget reads `taken` for both slots: distribution is per
   *   vehicle, so B's coax also leaves what A's main gun holds (hurts still outranks taken, so no slot gives up the
   *   only target it can hurt).
   * - A shooter that went pinned, to ground, into ambush or weapons-tight since last tick still holds its claim for
   *   this one tick (its `curTarget` is cleared later in the loop); the higher id comes back a tick later.
   * - A claimed target that is no longer engageable pushes nobody off anything: `engageable` filters it first.
   * - A kamikaze writes `curTarget` in stepKamikaze and would claim its dive target, but no flagged unit can be one
   *   today: the aura skips air, and the shipped kamikazes are air or foot (`affects: vehicle`).
   */
  private fillFirstEngager(): void {
    const n = this.count;
    const fe = this.firstEngager;
    fe.fill(FIRST_ENGAGER_UNSET, 0, n);
    for (let s = 0; s < n; s++) {
      if (this.auraDistribute[s] === 0 || this.alive[s] === 0 || this.firepowerKilled[s] === 1) continue;
      const t = this.curTarget[s];
      if (t < 0 || this.alive[t] === 0) continue;
      if (s < fe[t]) fe[t] = s;
    }
  }

  private selectTarget(shooter: number, w: WeaponStats): number {
    // An ORDERED target first (GH-420, ruling R-2): the focus wins this slot
    // only if the slot could have picked it anyway AND can hurt it from here.
    // A slot that cannot -- a rifle at a tank's front, a gun that cannot
    // elevate at a helicopter, a target out of this slot's reach -- scans as
    // it always has, so the order never turns a weapon into a waste of
    // ammunition; the focus stays set and wins again the moment it can.
    const focus = this.focusTarget[shooter];
    if (focus >= 0 && this.engageable(shooter, w, focus) && this.weaponHurts(w, focus, this.engageOX, this.engageOY)) {
      return focus;
    }
    const antiArmor = (ANTI_ARMOR_MASK & (1 << w.cls)) !== 0;
    // GH-298 (officers S4): a shooter under Ronen's fire distribution counts a target as TAKEN when a lower-id flagged
    // shooter held it last tick (fillFirstEngager). The key is (hurts, armourPreferred, !taken, rank), after the ordered
    // focus above, so an order always wins and a taken target is still shot when it is all there is. `armourPreferred`
    // (the lead's ruling, 22 Dec) is an anti-armour weapon's own preference: any hard hull it can hurt, an APC or an unarmed
    // D9 too, over a soft target or a firepower-killed armed hull (the targets GH-976 and GH-2750 rank further off).
    // Distribution never turns a sabot off a taken tank onto a free squad. Unflagged, both are never true and the key is
    // today's (hurts, rank) to the bit.
    const distribute = this.officerLive && this.auraDistribute[shooter] === 1;
    let best = -1;
    let bestHurts = false;
    let bestArmour = false;
    let bestTaken = false;
    // Ranked squared distance (see `rank` below), not always the raw one.
    let bestDistSq = 0x7fffffff;
    // GH-976: 0 = not asked yet, 1 = a known hostile structure is in reach of
    // this weapon, 2 = none. Asked lazily, once, and only if a firepower-killed
    // hull turns up, so a scan with neither pays nothing.
    let structInReach = 0;
    for (let t = 0; t < this.count; t++) {
      // GH-18: a prisoner is never picked on a gunner's initiative. HERE, in the scan only, not in `engageable`: an
      // ordered `attack` on him (the focus path above, `canFocus`) stays possible, and the mission prices it.
      if (this.prisoner[t] === 1) continue;
      if (!this.engageable(shooter, w, t)) continue;
      const dSq = this.engageDSq;
      // "Can this weapon hurt that?" — the real penetration chance against the
      // face the target shows this shooter (weaponHurts). Suppressive fire at
      // armour it cannot defeat is a fallback, not a preference.
      const hurts = this.weaponHurts(w, t, this.engageOX, this.engageOY);
      // GH-976: a hull with its firepower killed is not worth a shot when a
      // known hostile structure is in reach: it stays the target forever (its
      // regen outpaces a mortar round), and structure targeting only runs when
      // no unit is. A LIVE hull the weapon cannot hurt is deliberately kept as
      // the last resort: suppressing an armed tank is not waste, and it still
      // shoots back. The structure query overwrites engageDSq/OX/OY (eyePoint),
      // but dSq and hurts are already in locals. GH-2783: an unarmed hard hull
      // (the D9) never had firepower to lose, so a firepower_kill component
      // leaves it a target for a weapon that CAN hurt it (as GH-2750 ranks it
      // below). A weapon that cannot is still sent to the structure: an
      // unarmed hull does not shoot back, so pinning on it is pure waste.
      if (
        this.firepowerKilled[t] === 1 &&
        STRUCT_DAMAGE[w.cls] !== 0 &&
        !this.unitTypes[this.typeIdx[t]].isSoft &&
        (this.unitTypes[this.typeIdx[t]].weapons.length > 0 || !hurts)
      ) {
        if (structInReach === 0) {
          structInReach = this.selectStructureTarget(shooter, w, true) >= 0 ? 1 : 2;
        }
        if (structInReach === 1) continue;
      }
      // Nearest first — except that an anti-armour weapon counts a soft
      // target, or an armed hull whose firepower is killed, as further off
      // than it is, so a Spike spends its missile on the tank and not the
      // rifle squad beside it. GH-2750 (the lead, option A, 18 Dec): an
      // unarmed HARD hull (the D9) is ranked at its plain distance. It never
      // had firepower to lose, so a firepower_kill component does not re-rank
      // it either.
      let rank = dSq;
      let armour = false;
      if (antiArmor && hurts) {
        const tType = this.unitTypes[this.typeIdx[t]];
        if (tType.isSoft || (this.firepowerKilled[t] === 1 && tType.weapons.length > 0)) {
          rank = dSq * ANTI_ARMOR_SOFT_RANK_SQ;
        } else {
          armour = distribute;
        }
      }
      const taken = distribute && this.firstEngager[t] < shooter;
      if (
        best === -1 ||
        (hurts && !bestHurts) ||
        (hurts === bestHurts && armour && !bestArmour) ||
        (hurts === bestHurts && armour === bestArmour && !taken && bestTaken) ||
        (hurts === bestHurts && armour === bestArmour && taken === bestTaken && rank < bestDistSq)
      ) {
        best = t;
        bestHurts = hurts;
        bestArmour = armour;
        bestTaken = taken;
        bestDistSq = rank;
      }
    }
    // GH-1438 E6: nothing of the fighting sides in reach, and this shooter's placement fires on civilians: the nearest
    // identified, standing civilian this weapon may engage (`engageable`'s whole filter, side 2 instead of the enemy: a
    // man down is hors de combat and never picked, so the fallen lie still). Ascending ids, nearest first, ties to the
    // lower id. No draw: the shot resolves through the same per-entity stream as any other.
    if (best === -1 && this.civFireLive && this.civFire[shooter] === 1) {
      for (let t = 0; t < this.count; t++) {
        if (!this.engageable(shooter, w, t, true)) continue;
        if (best === -1 || this.engageDSq < bestDistSq) {
          best = t;
          bestDistSq = this.engageDSq;
        }
      }
    }
    return best;
  }

  /**
   * The nearest building holding identified enemies that this weapon can
   * reach and hurt. Buildings are only shot at when someone hostile is
   * inside — armies do not level a town for the sake of it, and ROE scores
   * the difference.
   */
  private selectStructureTarget(shooter: number, w: WeaponStats, ownedOnly = false): number {
    const cap = this.capacity;
    const sSide = this.side[shooter];
    let best = -1;
    let bestDistSq = 0x7fffffff;
    for (let s = 0; s < this.structureCount_; s++) {
      if (this.stAlive[s] === 0) continue;
      // Field works (#277): a structure the ENEMY owns is a target in its own
      // right, empty or not -- but only once this side has seen it (the
      // `stKnown` latch), so an unseen outpost stays hidden through recon.
      // Neutral (-1) structures never qualify: an empty house is still never
      // shot. An unowned or unlatched building falls through to the old rule.
      const owner = this.stOwner[s];
      const ownedHostile =
        (owner === 0 || owner === 1) && owner !== sSide && sSide <= 1 &&
        this.stKnown[sSide * MAX_STRUCTURES + s] !== 0;
      if (!ownedHostile && (ownedOnly || this.stOccupants[s] === 0)) continue;
      // Protected sites are never engaged on a gunner's initiative.
      if (this.structureTypes[this.stTypeIdx[s]].roePenalty >= PROTECTED_ROE) continue;
      let hostileInside = ownedHostile;
      for (let t = 0; t < this.count && !hostileInside; t++) {
        if (this.alive[t] === 0 || this.garrisonedIn[t] !== s) continue;
        if (this.side[t] === sSide || this.side[t] > 1) continue;
        if (this.contact[sSide * cap + t] >= IDENTIFIED_AT) {
          hostileInside = true;
          break;
        }
      }
      if (!hostileInside) continue;
      // GH-66 S1 gap 2 (GH-73 B1): a structure this weapon's rounds do nothing to (its type's `resist` zeroes the class) is no
      // target for it: firing at it would be zero-damage rounds for ever.
      if (!this.hurtsStructure(w.cls, s)) continue;
      // From the window toward that building, for a man inside (G1).
      this.eyePoint(shooter, this.stCx[s], this.stCy[s]);
      const px = this.eyeX;
      const py = this.eyeY;
      const dSq = this.structDistSq(s, px, py);
      if (dSq > this.reachSq(shooter, w) || dSq < w.minRangeSq || dSq >= bestDistSq) continue;
      if (!w.isIndirect) {
        const [tx, ty] = this.nearestStructTile(s, px, py);
        if (this.losRay(px >> 16, py >> 16, tx >> 16, ty >> 16, this.eyeLift(shooter), 0) < 0) continue;
      }
      best = s;
      bestDistSq = dSq;
    }
    return best;
  }

  /** GH-66 S1 gap 2 (GH-73 B1): does a round of weapon class `cls` do any damage to structure `s`? The product of the class
   *  table and the type's own `resist`, as the impact computes it (`fx.mul(STRUCT_DAMAGE, resist)`); a type with no `resist`
   *  is the table alone, so a world with none answers as `STRUCT_DAMAGE[cls] !== 0` did. */
  private hurtsStructure(cls: number, s: number): boolean {
    const base = STRUCT_DAMAGE[cls];
    if (base === 0) return false;
    const resist = this.structureTypes[this.stTypeIdx[s]].resist;
    return resist === null || fx.mul(base, resist[cls]) !== 0;
  }

  /** GH-73 (B1): does either of unit `i`'s two weapon slots (the ones the breach loop fires) hurt structure `s`? */
  private canCut(i: number, s: number): boolean {
    const weapons = this.unitTypes[this.typeIdx[i]].weapons;
    for (let slot = 0; slot < weapons.length && slot < 2; slot++) if (this.hurtsStructure(weapons[slot].cls, s)) return true;
    return false;
  }

  /** True when a person holds `side` (the seat table). Side 2, and any number
   *  outside 0..2, is false. */
  isHumanHeld(side: number): boolean {
    return side >= 0 && side <= 2 && this.humanHeldBySide[side] === 1;
  }

  /**
   * The wall in the way, or -1.
   *
   * A unit with somewhere to be, pressed against something it can neither
   * garrison nor walk around, cuts through it. Four conditions, and each one is
   * carrying weight:
   *
   * - it is going somewhere (`moving` with a live field), or it is an attack-mover
   *   that has arrived where it was sent (see "standing still" below). A defender
   *   holding his own compound has no goal and so never fires on his own fence —
   *   there is no notion of who owns a structure for him to appeal to, and this is
   *   what stands in for it. GH-1907: until 30 Nov 2026 the code did not do this.
   *   `moving` and the detour test spared only a unit that HAD a flow field, and
   *   every other unit fell through to the scan, so a unit nobody ever ordered
   *   (Free play's opposition, any placement with no stance) cut the neutral wall
   *   within 2.5 tiles of it at tick 1. It now returns at once for a unit that is
   *   neither moving nor holding an attack-move.
   * - it is not an aircraft. A helicopter or a drone does not walk, so no wall is
   *   in its way; it hovering a tile from a fence cut that fence with its chain gun.
   * - going through would actually help. The flow field already knows the true
   *   cost of walking to the goal around every wall on the map; compare it to
   *   the straight line and the surplus is the detour the terrain imposes.
   *   Under the slack there is an opening worth using, so use it.
   * - and the thing is within arm's reach, ungarrisonable, and not a protected
   *   site — the same carve-out selectStructureTarget makes for a mosque.
   *
   * Note what is deliberately NOT required: that the unit be stuck. Gating on
   * "tried to walk and did not move" sounds safer and quietly guts the feature,
   * because a man who can walk three-quarters of the way round a compound to
   * reach its gate is never stuck — he just takes ninety seconds and arrives
   * somewhere the defence is already looking. The detour test is the honest
   * form of the same question, and it is the one that makes a blind wall get
   * cut while a gate twenty feet away still gets used.
   */
  private selectBreachTarget(i: number): number {
    // A side a person holds never cuts a wall by accident (single-player holds
    // side 0 only, today's rule; a versus room holds both, N2 spec §2.2). The
    // conditions below already spare a garrison holding its own compound, but a
    // unit ordered out through a gate on the far side satisfies every one of
    // them against its own wire, and there is no notion of who owns a structure
    // to appeal to. Breaching on our side is a decision, and there is a
    // `demolish` order to make it with.
    if (this.humanHeldBySide[this.side[i]] === 1) return -1;
    // GH-1907: an aircraft never breaches (it flies over what a walker must cut through), and a unit that is neither on the move nor
    // holding an attack-move has no goal and cuts nothing. `attackMove` stays set after an attack-move arrives (stepSweep reads it
    // for exactly that), which is how an attacker "sent to a blind face" is told from a unit nobody ever ordered; a plain `move`
    // that has arrived has done what it was sent to do and is idle.
    if (this.unitTypes[this.typeIdx[i]].isAir) return -1;
    if (this.moving[i] === 0 && this.attackMove[i] === 0) return -1;
    const w = this.width;
    const ux = this.posX[i] >> 16;
    const uy = this.posY[i] >> 16;
    const gx = this.goalX[i] >> 16;
    const gy = this.goalY[i] >> 16;

    if (this.moving[i] === 1) {
      const fRef = this.fieldRef[i];
      if (fRef < 0) return -1; // routed: broken men do not demolish masonry
      const field = this.fields[fRef];
      const myTile = uy * w + ux;
      if (field.dirs[myTile] !== DIR_NONE) {
        let dx = gx - ux;
        if (dx < 0) dx = -dx;
        let dy = gy - uy;
        if (dy < 0) dy = -dy;
        const lo = dx < dy ? dx : dy;
        const hi = dx < dy ? dy : dx;
        const straight = COST_DIAG * lo + COST_ORTH * (hi - lo);
        if (field.costAt(myTile) <= straight + BREACH_DETOUR_SLACK) return -1;
      } else if (this.attackMove[i] === 0 && ux === gx && uy === gy) {
        // GH-1907: no direction out of the tile because it IS the goal tile. A plain move standing on its goal has arrived (its
        // `moving` flag can outlive the arrival by a tick or more, and a unit halted here to fire keeps it): it is idle, and cuts
        // nothing. An attack-move on its goal tile is the attacker "sent to a blind face" below. A tile with no direction out that
        // is NOT the goal is a goal the field cannot reach, which is the case the breach exists for.
        return -1;
      }
    }
    // Standing still is not a reason to stop, for a unit that HAS a goal. An
    // attack-mover that has arrived where it was sent has no field left to
    // consult, and an attacker sent to a blind face is standing in front of it
    // precisely because somebody wants it opened. (GH-1907: this half is for an
    // attack-move only; a unit that was never ordered, or whose plain move is
    // done, returned above.) This is the half that makes the wall a battle rather than a
    // boundary: routed to a goal, the field always finds the long way round, so
    // an assault that only ever reacts to being stuck never cuts anything.

    // GH-73 B6 (sim-and-orders.md "Barriers (GH-66 S1)" known gap 1; the design's §2.6 gap 3): a wheeled barrier is in `barrierWheel`, not `blocked`. It is in the way of a unit that paths
    // on the vehicle mask, so the scan sees it for that unit alone; a man on foot climbs it and never cuts it. False until the
    // first wheeled barrier stands (`barrierLive`), so a world without one scans exactly as it did.
    const wheelsToo = this.barrierLive && this.unitTypes[this.typeIdx[i]].moveDomain === DOMAIN_VEHICLE;
    let best = -1;
    let bestKey = 0x7fffffff;
    for (let y = uy - BREACH_TILES; y <= uy + BREACH_TILES; y++) {
      if (y < 0 || y >= this.height) continue;
      for (let x = ux - BREACH_TILES; x <= ux + BREACH_TILES; x++) {
        if (x < 0 || x >= w) continue;
        const t = y * w + x;
        if (this.blocked[t] === 0 && !(wheelsToo && this.barrierWheel[t] !== 0)) continue;
        const s = this.structureOfTile[t];
        if (s < 0 || this.stAlive[s] === 0) continue;
        const type = this.structureTypes[this.stTypeIdx[s]];
        if (type.garrisonSlots !== 0 || type.roePenalty >= PROTECTED_ROE) continue;
        if (this.stOccupants[s] !== 0) continue;
        // Never a structure this unit's own side owns: an authored work (a militia workshop, a clinic) is the side's, and a
        // gun truck parked beside it razed it in six seconds of a passive run. A neutral wall (-1) and one the other side
        // owns are still the breach rule's business.
        if (this.stOwner[s] === this.side[i]) continue;
        // GH-66 S1 gap 2 (GH-73 B1): a panel none of this unit's weapons can hurt (its `resist` zeroes them all) is not one it
        // can cut; it looks on for one it can. With no `resist` anywhere, every panel answers alike, so the choice is as before.
        if (!this.canCut(i, s)) continue;
        if (this.structDistSq(s, this.posX[i], this.posY[i]) > BREACH_RANGE_SQ) continue;
        // Cut the panel nearest the goal, ties by tile index so the choice does
        // not depend on scan order drifting.
        let ddx = gx - x;
        if (ddx < 0) ddx = -ddx;
        let ddy = gy - y;
        if (ddy < 0) ddy = -ddy;
        const key = (ddx < ddy ? ddy : ddx) * 4096 + (t & 4095);
        if (key < bestKey) {
          bestKey = key;
          best = s;
        }
      }
    }
    return best;
  }

  /**
   * True when a low wall stands between these two tiles.
   *
   * Needed because letting a garrison shoot over its own wall hands the
   * attackers a target through it, and a unit with a target does not breach —
   * so the siege would settle into a firefight across a fence that neither side
   * ever crosses, and the wall would make the compound stronger than before it
   * could be shot over at all. A man on the far side of the wire is not the
   * objective; the hole is.
   *
   * `wheelsToo` (GH-73 B6): also count a wheeled barrier's tile, which is in `barrierWheel` and not `blocked`. True for a unit
   * on the vehicle mask once a wheeled barrier has stood; a man on foot climbs one, so for him a target beyond it is in reach.
   */
  private rayCrossesLowStructure(x0: number, y0: number, x1: number, y1: number, wheelsToo: boolean): boolean {
    const w = this.width;
    let dx = x1 - x0;
    let dy = y1 - y0;
    const sx = dx < 0 ? -1 : 1;
    const sy = dy < 0 ? -1 : 1;
    dx = dx < 0 ? -dx : dx;
    dy = dy < 0 ? -dy : dy;
    let err = dx - dy;
    let x = x0;
    let y = y0;
    for (;;) {
      if (x === x1 && y === y1) return false;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
      if (x === x1 && y === y1) return false;
      const t = y * w + x;
      // GH-73 B6: for a unit on the vehicle mask a wheeled barrier is a low wall like any other (it is `low_profile` by
      // construction); a man on foot crosses it, so for him a target beyond it is still in reach.
      if (this.blocked[t] !== 0 || (wheelsToo && this.barrierWheel[t] !== 0)) {
        const s = this.structureOfTile[t];
        if (s >= 0 && this.structureTypes[this.stTypeIdx[s]].lowProfile) return true;
      }
    }
  }

  /** True when any living enemy is inside the ambush radius with LOS. */
  private checkAmbushSpring(i: number): boolean {
    const mySide = this.side[i];
    const px = this.posX[i];
    const py = this.posY[i];
    const rSq = this.ambushRadiusSq[i];
    for (let t = 0; t < this.count; t++) {
      if (this.alive[t] === 0 || this.side[t] === mySide || this.side[t] > 1) continue;
      // The third sight test, and the one that reads ground truth rather
      // than the contact array — so no contact guard protects it. A buried
      // enemy's coordinates name a tile it is not standing on; springing on
      // one spends the trap on nothing, because selectTarget then correctly
      // refuses the shot. A SURFACED enemy (tunnelIn === -1) still springs it.
      if (this.tunnelIn[t] >= 0) continue;
      // GH-18: a prisoner lying inside the radius is no target either (selectTarget refuses him), so he springs nothing.
      if (this.prisoner[t] === 1) continue;
      const dSq = distSqFx(fx.sub(this.posX[t], px), fx.sub(this.posY[t], py));
      if (dSq > rSq) continue;
      if (this.losRay(px >> 16, py >> 16, this.posX[t] >> 16, this.posY[t] >> 16) >= 0) return true;
    }
    return false;
  }

  /** GH-3031: unit `i`'s breach order is over, and nothing holds the unit. */
  private endBreach(i: number): void {
    this.demolishOrder[i] = -1;
    this.demoMode[i] = DEMO_MODE_NONE;
    this.demoTicks[i] = 0;
    this.demoTarget[i] = -1;
  }

  /**
   * GH-3031: unit `i`'s breach is over and it STAYS where the breach was: the charge fired, there was nothing to breach,
   * the building fell to someone else, the unit broke, or the player stopped it (`halt`, a held stance). A demolisher
   * is then held off the automatic demolition (`DEMO_MODE_BREACHED`) until an order sends it somewhere: without the hold a
   * demo squad whose breach ended would level, one demolition time later and at the full price, the very house the
   * player ordered left standing (design section 8, trap 2). A unit that is no demolisher has no automatic demolition to
   * be held off, and keeps mode 0.
   */
  private endBreachHeld(i: number): void {
    this.endBreach(i);
    if (this.unitTypes[this.typeIdx[i]].canDemolish) this.demoMode[i] = DEMO_MODE_BREACHED;
  }

  /**
   * GH-3031: an order that sends unit `id` elsewhere reached it. A breach it was on is over, and a squad held off the
   * automatic demolition (`DEMO_MODE_BREACHED`) is released: where it goes next, today's rule applies. Called by every
   * order that clears `demolishOrder` but the fire order (`attack`, which holds: `breachStops`), and by `garrison` and
   * `load`, which leave a plain demolition standing. Reads nothing in a world that never took a breach.
   */
  private breachOrderEnds(id: number): void {
    if (!this.breachLive) return;
    const m = this.demoMode[id];
    if (m === DEMO_MODE_BREACH) this.endBreach(id);
    else if (m !== DEMO_MODE_NONE) this.demoMode[id] = DEMO_MODE_NONE;
  }

  /**
   * GH-3031: `halt`, a held stance or a fire order (`attack`) reached unit `id`: none of them sends it anywhere. A breach
   * it was on is over (a halted team must not blow the charge), and a demolisher is HELD, not released: the player who
   * stops a breach, or a squad standing at a house it breached, has not asked for the house to come down. Only an order
   * that moves the unit releases the hold.
   *
   * The fire order is here by the lead's ruling of 23 Dec. It used to release the squad, and a squad whose target was
   * already in range did not walk: it levelled the house it was breaching, or had breached, one demolition time later
   * and at the full price, on a click the player meant for a passing enemy. A squad that does walk to its target keeps
   * the hold on the way: it levels nothing until an order sends it somewhere.
   */
  private breachStops(id: number): void {
    if (this.breachLive && this.demoMode[id] === DEMO_MODE_BREACH) this.endBreachHeld(id);
  }

  /** GH-3031: is a living man of another fighting side inside structure `s`? */
  private enemyInside(s: number, side: number): boolean {
    if (this.stOccupants[s] === 0) return false;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 1 && this.garrisonedIn[i] === s && this.side[i] !== side && this.side[i] <= 1) return true;
    }
    return false;
  }

  /**
   * GH-3031 (design section 4): where the men inside come out when `s` is breached by a team at (px, py). The open foot
   * tile touching the footprint, corners included, FARTHEST from the team; a tie goes to the lower tile index (the scan
   * is in ascending index and takes a strictly greater distance). -1 when no such tile exists. Not `exitTile`: ordinary
   * exits do not move. The scan is the bounding box grown by one, and each tile is then tested against the footprint
   * itself: on an L-shaped house the box alone offers a corner tiles away from any wall.
   */
  private breachExitTile(s: number, px: Fx, py: Fx): number {
    const w = this.width;
    let best = -1;
    let bestSq = -1;
    for (let y = this.stMinY[s] - 1; y <= this.stMaxY[s] + 1; y++) {
      for (let x = this.stMinX[s] - 1; x <= this.stMaxX[s] + 1; x++) {
        if (x < 0 || y < 0 || x >= w || y >= this.height) continue;
        if (this.blocked[y * w + x] !== 0) continue;
        if (!this.touchesStructure(s, x, y)) continue;
        const d = distSqFx(fx.sub(fx.add(fx.fromInt(x), HALF), px), fx.sub(fx.add(fx.fromInt(y), HALF), py));
        if (d > bestSq) {
          bestSq = d;
          best = y * w + x;
        }
      }
    }
    return best;
  }

  /** GH-3031: is tile (x, y) one of the eight around a tile of structure `s`? */
  private touchesStructure(s: number, x: number, y: number): boolean {
    const w = this.width;
    for (let ny = y - 1; ny <= y + 1; ny++) {
      if (ny < 0 || ny >= this.height) continue;
      for (let nx = x - 1; nx <= x + 1; nx++) {
        if (nx < 0 || nx >= w) continue;
        if (this.structureOfTile[ny * w + nx] === s) return true;
      }
    }
    return false;
  }

  /**
   * GH-3031 (design sections 2.1, 3 and 4): team `i`'s charge fires on `s`, a building with seats. The building stands.
   * Every living man of another fighting side inside is put out on the far side, broken (suppression to the cap with the
   * team as its source, pinned, routed), and takes no damage; with no open tile beside the building he stays inside,
   * pinned. Men of those sides walking to it, or waiting at its door, lose that order. Every breach order of the team's
   * side on this building ends, and each of those teams is given today's `garrison` order when the men came out.
   * One `structureBreached` event, whatever the number of teams.
   */
  private fireBreach(i: number, s: number): void {
    const mySide = this.side[i];
    const px = this.posX[i];
    const py = this.posY[i];
    const out = this.breachExitTile(s, px, py);
    for (let j = 0; j < this.count; j++) {
      if (this.alive[j] === 0 || this.side[j] === mySide || this.side[j] > 1) continue;
      if (this.garrisonGoal[j] === s && this.garrisonedIn[j] < 0) {
        // On his way in, or waiting at the door: he would step in on the next tick. He stops where he is, unless he had
        // already broken on the way (a rout keeps its garrison goal): a fleeing man is left to flee.
        this.garrisonGoal[j] = -1;
        if (this.routed[j] === 0) {
          this.moving[j] = 0;
          this.fieldRef[j] = -1;
        }
        continue;
      }
      if (this.garrisonedIn[j] !== s) continue;
      this.suppression[j] = SUPP_CAP;
      this.suppFromX[j] = px;
      this.suppFromY[j] = py;
      this.suppFromSet[j] = 1;
      if (this.pinned[j] === 0) {
        this.pinned[j] = 1;
        this.pendingEvents.push({ kind: 'pinned', tick: this.tickCount, entity: j });
      }
      if (out < 0) continue;
      this.garrisonedIn[j] = -1;
      if (this.stOccupants[s] > 0) this.stOccupants[s]--;
      const ox = out % this.width;
      this.posX[j] = fx.add(fx.fromInt(ox), HALF);
      this.posY[j] = fx.add(fx.fromInt((out - ox) / this.width), HALF);
      this.pendingEvents.push({ kind: 'garrison', tick: this.tickCount, entity: j, structure: s, entered: false });
      // He is sent running from where he now stands, whether or not he had already broken inside: a man who broke in
      // there never left (a rout moves nobody out of a building), and the flight he was given then was measured from the
      // middle of the house, so it can point through the team. Only the flag and its event are one-shot.
      const broke = this.routed[j] === 0;
      if (broke) {
        this.routed[j] = 1;
        if (this.fmLive) this.fmForget(j);
      }
      this.startRout(j);
      if (broke) this.pendingEvents.push({ kind: 'routed', tick: this.tickCount, entity: j });
    }
    for (let j = 0; j < this.count; j++) {
      if (this.alive[j] === 0 || this.side[j] !== mySide) continue;
      if (this.demoMode[j] !== DEMO_MODE_BREACH || this.demolishOrder[j] !== s) continue;
      this.endBreach(j);
      if (out >= 0 && this.canGarrisonOrder(j)) {
        this.sendToGarrison(j, s, false);
      } else {
        // No walk-in (nobody came out, or a team that takes no garrison order). One still on its way stops where it is:
        // its goal is the middle of a standing house, which it would walk at for ever.
        this.moving[j] = 0;
        this.fieldRef[j] = -1;
      }
      // After the walk-in order, which releases a hold: a demolisher at a breached house levels neither it nor its
      // neighbour until an order sends it elsewhere (design section 8, trap 2).
      if (this.unitTypes[this.typeIdx[j]].canDemolish) this.demoMode[j] = DEMO_MODE_BREACHED;
    }
    this.pendingEvents.push({ kind: 'structureBreached', tick: this.tickCount, structure: s, by: i });
  }

  /**
   * Break and run (GDD 5.5a, "away from fire"). The direction, in order:
   *
   *  1. A side-0/1 unit: away from the nearest enemy its side holds at
   *     SUSPECTED_AT or better.
   *  2. A civilian (side 2): away from the nearest living side-0/1 unit, by
   *     ground truth. Civilians have no contact row; before GH-291 this same
   *     result came from reading `contact[2 * capacity + t]`, past the end of
   *     the array (`undefined < SUSPECTED_AT` is false), and it is kept byte
   *     for byte -- bar a map with no combatant alive, which now holds.
   *  3. A side-0/1 unit with no known threat: away from where the last
   *     HOSTILE suppression came from (`suppFrom*`).
   *  4. Otherwise, hold. The unit stays routed, standing, until it rallies.
   *
   * There is no default direction. Until GH-291 there was one, -x, and every
   * backtest puts side 1 in the east: a unit pinned by fire it could not see
   * ran west into the shooter's sight.
   */
  private startRout(i: number): void {
    this.sepEndPass(i); // GH-2962: flight is a new leg
    // Broken troops drop their fire order, on either exit below (flee or
    // hold). Rally restores no order, so the focus is not coming back.
    this.focusTarget[i] = -1;
    this.focusLost[i] = 0;
    // GH-7 S3: nor a defuse (else a rallied team within reach would restart its clock unordered).
    this.defuseOrder[i] = -1;
    this.defuseTicks[i] = 0;
    // GH-3031: nor a breach, for the same reason, and a demolisher is held (a squad that rallies beside the house must not
    // level it). A plain demolition keeps today's behaviour.
    if (this.breachLive && this.demoMode[i] === DEMO_MODE_BREACH) this.endBreachHeld(i);
    const mySide = this.side[i];
    let nx = 0;
    let ny = 0;
    let found = false;
    let bestSq = 0x7fffffff;
    for (let t = 0; t < this.count; t++) {
      if (this.alive[t] === 0 || this.side[t] === mySide || this.side[t] > 1) continue;
      // GH-18: nobody breaks and runs from an unarmed prisoner.
      if (this.prisoner[t] === 1) continue;
      if (mySide <= 1 && this.contact[mySide * this.capacity + t] < SUSPECTED_AT) continue;
      const dx = fx.sub(this.posX[i], this.posX[t]);
      const dy = fx.sub(this.posY[i], this.posY[t]);
      const dSq = distSqFx(dx, dy);
      if (dSq < bestSq) {
        bestSq = dSq;
        const d = fx.sqrt(fx.max(dSq, 1));
        nx = fx.div(dx, d);
        ny = fx.div(dy, d);
        found = true;
      }
    }
    if (!found && mySide <= 1 && this.suppFromSet[i] === 1) {
      const dx = fx.sub(this.posX[i], this.suppFromX[i]);
      const dy = fx.sub(this.posY[i], this.suppFromY[i]);
      const d = fx.sqrt(fx.max(distSqFx(dx, dy), 1));
      nx = fx.div(dx, d);
      ny = fx.div(dy, d);
      found = true;
    }
    if (!found) {
      // Nowhere to run from: hold. No goal is written; `moving` 0 is what
      // keeps it still. sweepOrder goes with attackMove, as in the flight
      // branch, so a wave unit that rallies here does not resume a sweep.
      this.moving[i] = 0;
      this.fieldRef[i] = -1;
      this.attackMove[i] = 0;
      this.sweepOrder[i] = 0;
      this.engaging[i] = 0;
      // N3 Task 9: a broken patroller keeps its beat and resumes it when it rallies.
      if (this.stance[i] !== STANCE_PATROL) this.stance[i] = 0;
      return;
    }
    const gx = fx.clamp(fx.add(this.posX[i], fx.mul(nx, ROUT_DISTANCE)), ONE, (this.width - 2) * ONE);
    const gy = fx.clamp(fx.add(this.posY[i], fx.mul(ny, ROUT_DISTANCE)), ONE, (this.height - 2) * ONE);
    this.goalX[i] = gx;
    this.goalY[i] = gy;
    this.fieldRef[i] = -1; // straight-line flight; the wall guard slides them
    this.moving[i] = 1;
    this.attackMove[i] = 0;
    this.sweepOrder[i] = 0;
    this.engaging[i] = 0;
    if (this.stance[i] !== STANCE_PATROL) this.stance[i] = 0; // N3 Task 9: as above
  }

  /**
   * Point `id` at what it is shooting at, if it is allowed to.
   *
   * Stationary, everything turns, all the way onto the target: a halted hull
   * has nothing better to point at and no walk cycle to contradict.
   *
   * Under a move order, only a body-aimed unit turns (see `UnitType.bodyAimed`)
   * — a turreted vehicle keeps its hull on the line of march and lets the gun
   * traverse, because its front plate is where its survival lives. And the turn
   * taken here is PROVISIONAL: `aimTurned` both stops stepMovement steering the
   * hull straight back down its heading, and tells it to redo this turn inside
   * `AIM_OFF_HEADING_MAX` of the direction actually travelled. The turn is
   * still taken here and now, because `moving` is 1 for plenty of units that do
   * not travel — an attack-mover halted on a contact, a hull against a wall —
   * and those want the full stationary turn, which is what they keep by
   * stepMovement never reaching them. stepCombat proposes; stepMovement, the
   * only place that knows whether a hull actually walked and where, disposes.
   *
   * The gate stays `moving`, deliberately NOT `isEffectivelyMoving`: that
   * would let a halted attack-moving TANK swing its hull onto its target, and
   * a tank's facing is read by `resolveHit` for the armour arc. Bounding an
   * animation must not move a penetration roll.
   */
  private aimHullAt(i: number, desired: Fx): void {
    if (this.moving[i] === 1) {
      if (!this.unitTypes[this.typeIdx[i]].bodyAimed) return;
      // First aim of the tick owns the rewind point. At most one of the three
      // call sites fires per tick today; this does not depend on that.
      if (this.aimTurned[i] === 0) this.aimFrom[i] = this.facing[i];
      this.aimTurned[i] = 1;
      this.aimDesired[i] = desired;
    }
    this.turnToward(i, desired);
  }

  /** Rotate `id` toward `desired` at its turn rate. */
  private turnToward(id: number, desired: Fx): void {
    const type = this.unitTypes[this.typeIdx[id]];
    const da = fx.angleDiff(desired, this.facing[id]);
    const cap = type.turnPerTick;
    const step = fx.clamp(da, -cap, cap);
    this.facing[id] = (this.facing[id] + step) & 0xffff;
  }

  /** GH-3016: is weapon `w`, in `slot` of unit `id`, out of rounds? Never true for a weapon with no `magazine`, and the
   *  loader gives one to the two slots that fire alone, so `slot` is always one with stores of its own. */
  private dry(id: number, slot: number, w: WeaponStats): boolean {
    return w.magazine >= 0 && this.storesLeft[id * 2 + slot] <= 0;
  }

  /** GH-3016: does unit `id` carry weapons and have every one that can fire run dry? False for an unarmed unit, and for
   *  any unit with one unlimited weapon. */
  private allDry(id: number): boolean {
    if (!this.storesLive) return false;
    const weapons = this.unitTypes[this.typeIdx[id]].weapons;
    if (weapons.length === 0) return false;
    for (let s = 0; s < weapons.length && s < 2; s++) if (!this.dry(id, s, weapons[s])) return false;
    return true;
  }

  /** GH-3016: has unit `id` run out of rounds in what it would need against `t`? A weapon of it is dry and none it has left
   *  could ever be aimed at `t` (`couldEngage`: an empty missile beside a gun that cannot elevate, under an aircraft). False
   *  for a unit with nothing dry, whatever else the world holds, so such a unit keeps the old rule. */
  private outOfRoundsFor(id: number, t: number): boolean {
    if (!this.storesLive) return false;
    const weapons = this.unitTypes[this.typeIdx[id]].weapons;
    for (let s = 0; s < weapons.length && s < 2; s++) if (this.dry(id, s, weapons[s])) return !this.couldEngage(id, t);
    return false;
  }

  /** GH-3016: the slot that leads unit `id`: its target is the unit's (`curTarget`), the hull turns to it and a wall in the
   *  way is judged by it. Slot 0, unless slot 0 is dry and there is a second weapon: a tank whose main gun is empty faces
   *  what its coax shoots, and is not taken for a unit with nothing in the open to fire at. */
  private leadSlot(id: number, type: UnitType): number {
    return this.storesLive && type.weapons.length > 1 && this.dry(id, 0, type.weapons[0]) ? 1 : 0;
  }

  /** GH-3016: one round leaves `slot`. Called by every path that fires a round (`fireAt`, `fireAtStructure`). */
  private spendRound(id: number, slot: number, w: WeaponStats): void {
    if (w.magazine >= 0) this.storesLeft[id * 2 + slot]--;
  }

  private stepCombat(): void {
    this.aimTurned.fill(0);
    this.braceWant.fill(0);
    if (this.officerLive) this.fillFirstEngager();
    const tight = this.setupActive;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.firepowerKilled[i] === 1) continue;
      // GH-976 (R0.5): weapons tight during a set-up. The pinned branch's writes: nothing is engaged, so no beam, no
      // structure fire, and an attack-mover does not halt to engage. Detection still runs.
      if (tight) {
        this.engaging[i] = 0;
        this.curTarget[i] = -1;
        this.curStructure[i] = -1;
        continue;
      }
      // The outbound half of containment — the inbound half is Task 7's
      // selectTarget/splash/suppression guards. The earth stops fire in both
      // directions: without this, a unit below ground with a live contact
      // shoots untargetable rounds out of bare dirt. Surfacing (stepSurfacing)
      // is how a tunnel fighter gets to shoot at all.
      if (this.tunnelIn[i] >= 0) {
        this.engaging[i] = 0;
        this.curTarget[i] = -1;
        this.curStructure[i] = -1;
        continue;
      }
      // GH-18: a prisoner never fires. Explicit, not left to the pinned branch below: his suppression decays and he
      // unpins, and nothing pins him again (`applySuppression` returns early for him).
      if (this.prisoner[i] === 1) {
        this.engaging[i] = 0;
        this.curTarget[i] = -1;
        this.curStructure[i] = -1;
        continue;
      }
      // Gone to ground (GDD 5.5): heads down, no aimed return fire. This is
      // the threshold that makes fire superiority — and the 3:1 rule — real:
      // enough volume silences a defense, not-enough leaves it lethal.
      if (this.pinned[i] === 1) {
        this.engaging[i] = 0;
        this.curTarget[i] = -1;
        this.curStructure[i] = -1;
        continue;
      }
      // Ambush: weapons cold until a target closes to the trap range with a
      // clear line of sight — then spring and fight normally this same tick.
      if (this.stance[i] === 1) {
        // GH-3016: a unit with nothing left to fire does not spring: it would give itself away for no shot.
        if (this.allDry(i) || !this.checkAmbushSpring(i)) {
          this.engaging[i] = 0;
          this.curTarget[i] = -1;
          this.curStructure[i] = -1;
          continue;
        }
        this.stance[i] = 0;
        this.pendingEvents.push({ kind: 'ambushSprung', tick: this.tickCount, entity: i });
        if (this.fmLive) this.fmPend(i, this.posX[i], this.posY[i]); // GH-859 P1a: the rest of its ring springs with it
      }
      const type = this.unitTypes[this.typeIdx[i]];
      if (type.weapons.length === 0) continue;
      // GH-867: a loitering munition's warhead is delivered by stepKamikaze's terminal strike and by
      // nothing else. Let it through here and it fires the warhead as an ordinary round inside its
      // weapon range (or at a building, indefinitely), the strike destroys it, and the round lands
      // from a dead shooter: two penetrations from one munition. stepKamikaze owns its target and
      // its steering, so it never latches `engaging` or holds a structure target either.
      if (type.isKamikaze) {
        this.engaging[i] = 0;
        this.curStructure[i] = -1;
        continue;
      }

      // Halt to fire (spec 2026-10-05-infantry-halt-to-fire): a unit that
      // fires only from a halt does not fire at all unless it is down. Targets
      // are still SELECTED below exactly as before -- that is what decides
      // whether it wants to get down (`braceWant`, read by stepBrace) -- only
      // the trigger is withheld. Garrisoned and carried units are exempt: they
      // fight from a window or a firing port, not from the open.
      const holdFire =
        type.haltsToFire &&
        this.brace[i] !== BRACE_KNEELING &&
        this.garrisonedIn[i] < 0 &&
        this.carriedBy[i] < 0;
      let anyTarget = false;
      let breaching = false;

      // `engaging` (which halts an attack-mover) only latches once the primary
      // target is inside EFFECTIVE range — advancing units keep closing instead
      // of stalling at maximum range to plink. (Vehicles close under marching
      // fire; a unit that halts to fire closes with its weapon held.)
      let engagedClose = false;
      this.curStructure[i] = -1;
      const inside = this.garrisonedIn[i] >= 0;
      const lead = this.leadSlot(i, type); // GH-3016: 0 for every unit whose first weapon is not dry
      for (let slot = 0; slot < type.weapons.length && slot < 2; slot++) {
        const w = type.weapons[slot];
        // Indirect fire does not go out of a window (G4), and a dry weapon picks nothing (GH-3016).
        if ((inside && !w.firesFromBuilding) || this.dry(i, slot, w)) {
          if (slot === lead) this.curTarget[i] = -1;
          continue;
        }
        const target = this.selectTarget(i, w);
        if (slot === lead) this.curTarget[i] = target;
        if (target < 0) continue;
        anyTarget = true;
        // From the window, for a man inside (G1).
        this.eyePoint(i, this.posX[target], this.posY[target]);
        const ox = this.eyeX;
        const oy = this.eyeY;
        const dSq = distSqFx(fx.sub(this.posX[target], ox), fx.sub(this.posY[target], oy));
        if (dSq <= this.effSq(i, w)) engagedClose = true;

        // Hull turns toward the primary threat. Stationary, always; on the
        // move, only where facing cannot cost anything — see aimHullAt.
        if (slot === lead) {
          this.aimHullAt(i, fx.atan2(fx.sub(this.posY[target], oy), fx.sub(this.posX[target], ox)));
        }

        if (w.beam !== null) {
          // A beam keeps no rate of fire: dwell, heat and lockout are its clock.
          if (!holdFire) this.stepBeam(i, slot, w, w.beam, target);
          continue;
        }
        if (this.cooldown[i * 2 + slot] > 0 || holdFire) continue;
        this.fireAt(i, slot, w, target);
        if (this.alive[i] === 0) break; // E6: a swarm's last dive ends it; nothing further fires or is written
      }
      if (this.alive[i] === 0) continue;

      // Nothing in the open to shoot? Then the enemy is inside a building,
      // and the building becomes the target — if this weapon can hurt it.
      if (this.curTarget[i] < 0) {
        for (let slot = 0; slot < type.weapons.length && slot < 2; slot++) {
          const w = type.weapons[slot];
          if (STRUCT_DAMAGE[w.cls] === 0) continue;
          if ((inside && !w.firesFromBuilding) || this.dry(i, slot, w)) continue;
          const s = this.selectStructureTarget(i, w);
          if (s < 0) continue;
          anyTarget = true;
          // Same test the unit path makes above, for the same reason: selection
          // reaches to MAXIMUM range, and latching `engaging` on selection stalls
          // an attack-mover the moment a garrisoned building comes into range at
          // all, to shell it from outside its own effective range. Measured to
          // the nearest footprint tile, which is what selectStructureTarget
          // ranged against.
          this.eyePoint(i, this.stCx[s], this.stCy[s]);
          const sox = this.eyeX;
          const soy = this.eyeY;
          if (this.structDistSq(s, sox, soy) <= this.effSq(i, w)) {
            engagedClose = true;
          }
          if (slot === lead) this.curStructure[i] = s;
          const [tx, ty] = this.nearestStructTile(s, sox, soy);
          if (slot === lead) {
            this.aimHullAt(i, fx.atan2(fx.sub(ty, soy), fx.sub(tx, sox)));
          }
          if (this.cooldown[i * 2 + slot] > 0 || holdFire) continue;
          this.fireAtStructure(i, slot, w, s, tx, ty);
          if (this.alive[i] === 0) break;
        }
      }
      if (this.alive[i] === 0) continue;

      // Still nothing worth shooting, and stopped dead against a wall on the
      // way somewhere? Then the wall is the enemy. A target on the far side of
      // a fence does not count as something worth shooting — it is unreachable,
      // and stopping to trade fire with it is how a siege turns into two lines
      // staring at each other over the wire forever.
      if (this.curStructure[i] < 0) {
        const tgt = this.curTarget[i];
        const distracted =
          tgt >= 0 &&
          !this.rayCrossesLowStructure(
            this.posX[i] >> 16,
            this.posY[i] >> 16,
            this.posX[tgt] >> 16,
            this.posY[tgt] >> 16,
            this.barrierLive && type.moveDomain === DOMAIN_VEHICLE
          );
        if (!distracted) {
          const s = this.selectBreachTarget(i);
          if (s >= 0) {
            const [tx, ty] = this.nearestStructTile(s, this.posX[i], this.posY[i]);
            for (let slot = 0; slot < type.weapons.length && slot < 2; slot++) {
              const w = type.weapons[slot];
              if (!this.hurtsStructure(w.cls, s)) continue;
              if ((inside && !w.firesFromBuilding) || this.dry(i, slot, w)) continue;
              const dSq = this.structDistSq(s, this.posX[i], this.posY[i]);
              if (dSq > this.reachSq(i, w) || dSq < w.minRangeSq) continue;
              engagedClose = true;
              breaching = true;
              if (slot === lead) this.curStructure[i] = s;
              if (slot === lead) {
                this.aimHullAt(i, fx.atan2(fx.sub(ty, this.posY[i]), fx.sub(tx, this.posX[i])));
              }
              if (this.cooldown[i * 2 + slot] > 0 || holdFire) continue;
              this.fireAtStructure(i, slot, w, s, tx, ty);
              if (this.alive[i] === 0) break;
            }
          }
        }
      }
      if (this.alive[i] === 0) continue;
      this.engaging[i] = engagedClose ? 1 : 0;

      // What stepBrace needs from this tick's target selection (spec §2):
      // bit 0 any target at all, bit 1 one inside effective range (the latch
      // that already halted attack-movers), bit 2 a wall in the way that this
      // unit is about to shoot (selectBreachTarget). Written for every unit
      // that halts to fire; stepBrace decides what it means for the order the
      // unit is under.
      if (type.haltsToFire) {
        this.braceWant[i] =
          (anyTarget ? BRACE_WANT_TARGET : 0) |
          (engagedClose ? BRACE_WANT_CLOSE : 0) |
          (breaching ? BRACE_WANT_BREACH : 0) |
          (this.curTarget[i] >= 0 && this.coverLevelOf(this.curTarget[i], i) === 0 ? BRACE_WANT_EXPOSED : 0);
      }
    }
  }

  /**
   * Halt to fire: move every unit that halts to fire one step through
   * NONE -> DROPPING -> KNEELING -> RISING -> NONE (spec
   * 2026-10-05-infantry-halt-to-fire §2). Runs right after stepCombat, which
   * wrote `braceWant` from this tick's target selection, and before
   * stepMovement, which refuses to move any unit not at BRACE_NONE.
   *
   * The two counters are asymmetric in code so that they are symmetric in
   * time. Firing happens in stepCombat, BEFORE this, so a drop that is to
   * allow its first shot KNEEL_DROP_TICKS ticks after the acquisition tick
   * must reach KNEELING at the end of tick T + KNEEL_DROP_TICKS - 1: it counts
   * the acquisition tick itself. Movement happens AFTER this, so a rise that
   * starts at T' must reach NONE in this step on tick T' + KNEEL_RISE_TICKS:
   * it does not count its first tick. Both are pinned by brace.test.ts.
   *
   * No RNG, no allocation, integers only.
   */
  private stepBrace(): void {
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue; // frozen at death
      const type = this.unitTypes[this.typeIdx[i]];
      if (!type.haltsToFire) continue;
      // Contained: no pose in the open. Held at NONE (braceClear already ran
      // at the moment of containment; this keeps it there).
      if (this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.tunnelIn[i] >= 0) {
        if (this.brace[i] !== BRACE_NONE) this.braceClear(i);
        continue;
      }
      // Gone to ground (GDD 5.5) is flatter than kneeling: the machine
      // freezes, clock and all, neither dropping nor rising. A routed unit is
      // the exception, because routing is running: it gets up and goes.
      if (this.pinned[i] === 1 && this.routed[i] === 0) continue;

      const b = this.brace[i];
      const flags = this.braceWant[i];
      const close = (flags & (BRACE_WANT_CLOSE | BRACE_WANT_BREACH)) !== 0;
      // Should this man be down (or getting down) this tick?
      let down: boolean;
      if (this.routed[i] === 1) {
        down = false; // running for it
      } else if (this.moving[i] === 0) {
        // Not going anywhere -- halted, holding, arrived, working, watching:
        // a man who has stopped takes a knee, target or no target. This is
        // also what keeps a defender "set": he is already down when the
        // attacker comes into sight, and the attacker is the one who pays
        // the drop (measured, spec §6 -- without it a smoke screen lets a 1:1
        // assault carry, because the defender loses his first-shot edge).
        down = true;
      } else if ((flags & BRACE_WANT_BREACH) !== 0) {
        down = true; // stuck against a wall that is in the way: shoot it
      } else if (this.attackMove[i] === 0) {
        down = false; // a plain move runs through, holding its fire
      } else if ((flags & BRACE_WANT_CLOSE) !== 0) {
        down = true; // attack-move, a target inside effective range: stop and fight
      } else if ((flags & BRACE_WANT_TARGET) !== 0 && (flags & BRACE_WANT_EXPOSED) !== 0) {
        // Attack-move with a target only in the band between effective and
        // maximum range: advance by bounds. Halt and fire for
        // BOUND_FIRE_TICKS, then get up and move for BOUND_MOVE_TICKS, so the
        // approach still carries suppressive fire -- every round of it from a
        // knee -- without stalling at maximum range to plink.
        down =
          b === BRACE_NONE
            ? this.braceClock[i] >= BOUND_MOVE_TICKS
            : b === BRACE_DROPPING
              ? true
              : b === BRACE_KNEELING
                ? this.braceClock[i] < BOUND_FIRE_TICKS
                : false;
      } else {
        down = false; // nothing to shoot and somewhere to be
      }

      if (b === BRACE_NONE) {
        if (!down) {
          this.braceClock[i]++;
          continue;
        }
        this.brace[i] = BRACE_DROPPING;
        this.braceTicks[i] = KNEEL_DROP_TICKS;
        this.braceClock[i] = 0;
        this.countDownDrop(i);
      } else if (b === BRACE_DROPPING) {
        if (down) {
          this.countDownDrop(i);
        } else {
          // Half-way down and no longer wanted there: getting up takes as
          // long as getting down had, never more than a full rise.
          const done = KNEEL_DROP_TICKS - this.braceTicks[i];
          this.brace[i] = BRACE_RISING;
          this.braceTicks[i] = done < KNEEL_RISE_TICKS ? done : KNEEL_RISE_TICKS;
          this.braceClock[i] = 0;
          if (this.braceTicks[i] <= 0) this.braceClear(i);
        }
      } else if (b === BRACE_KNEELING) {
        // A man who fired this tick is still on his knee at the end of it:
        // the rise starts on the next. That keeps the renderer's contract
        // exact -- a bracer's `fire` event always comes with BRACE_KNEELING --
        // and costs the rise one tick only when it follows a shot.
        if (down || this.lastFired[i] === this.tickCount) {
          this.braceClock[i]++;
          continue;
        }
        this.brace[i] = BRACE_RISING;
        this.braceTicks[i] = KNEEL_RISE_TICKS;
        this.braceClock[i] = 0;
      } else {
        // RISING. Only a reason that does not depend on the bound pulls a
        // man back down mid-rise: a close target, a wall, or a halt.
        if (down && (close || this.moving[i] === 0)) {
          // Back down for as long as he had been rising, never more than a
          // full drop.
          const done = KNEEL_RISE_TICKS - this.braceTicks[i];
          this.brace[i] = BRACE_DROPPING;
          this.braceTicks[i] = done < 1 ? 1 : done < KNEEL_DROP_TICKS ? done : KNEEL_DROP_TICKS;
          this.braceClock[i] = 0;
          this.countDownDrop(i);
        } else if (--this.braceTicks[i] <= 0) {
          this.braceClear(i);
          // Up: he moves on this very tick (stepMovement runs next), so this
          // tick is the first of his bound.
          this.braceClock[i] = 1;
        }
      }
    }
  }

  /** One tick of a drop, counting the tick it is called on; KNEELING when it
   *  runs out. See stepBrace for why the drop counts its first tick. */
  private countDownDrop(i: number): void {
    if (--this.braceTicks[i] <= 0) {
      this.brace[i] = BRACE_KNEELING;
      this.braceTicks[i] = 0;
      this.braceClock[i] = 0;
    }
  }

  /**
   * The hit probability for one shot, and every factor behind it.
   *
   * Pure by construction: it reads state and returns numbers. In particular it
   * does NOT roll — the RNG is a seeded per-entity stream (invariant 3), and
   * advancing it from anywhere but an actual shot would desync replays. `fireAt`
   * rolls; `projectHit` does not.
   */
  private hitFactors(shooter: number, w: WeaponStats, target: number): HitFactors {
    const tx = this.posX[target];
    const ty = this.posY[target];
    this.eyePoint(shooter, tx, ty);
    const px = this.eyeX;
    const py = this.eyeY;
    const dSq = distSqFx(fx.sub(tx, px), fx.sub(ty, py));
    const dist = fx.sqrt(dSq);

    // GDD 5.2 — every factor is on the event for the overlay. Veterans shoot
    // straighter: the ledger's carry-over must be worth protecting.
    // A field work's accuracy_mult (spec §3) joins veterancy: 1.06 is one level up.
    let acc = fx.mul(w.accuracy, fx.add(ONE, this.veterancy[shooter] * VET_ACC_BONUS));
    const auraAcc = this.auraAccMult[shooter];
    if (auraAcc !== ONE) acc = fx.mul(acc, auraAcc);
    const accuracy = fx.min(acc, ONE);
    const ratio = fx.div(dist, this.effRange(shooter, w));
    const rangeFalloff = fx.expNeg(fx.mul(FALLOFF_SCALE[w.cls], fx.mul(ratio, ratio)));
    // Cover is the target's own tile, or the parapet he is fighting from
    // behind, whichever is better. Taking the max rather than stacking them
    // keeps the level inside 0-3, which is all three cover tables are indexed
    // for, and makes a wall irrelevant to a man already in heavy cover.
    const groundCover = this.cover[(ty >> 16) * this.width + (tx >> 16)];
    // GH-298 (officers S5): a dug-in man's scrape raises his own tile's cover, then the parapet's max as ever.
    const tileCover = this.officerLive ? this.dugCover(target, groundCover) : groundCover;
    const parapet = this.parapetCover(tx, ty, px, py);
    let coverMod = COVER_HIT[parapet > tileCover ? parapet : tileCover];
    // A weapon that ignores part of the cover bonus (the grenadier's lobbed
    // round over a wall) closes that fraction of the gap to the open-ground 1.
    // Zero for every weapon that does not author it, so the line is exact.
    if (w.coverIgnore > 0) coverMod = fx.add(coverMod, fx.mul(fx.sub(ONE, coverMod), w.coverIgnore));
    // Shooting through a screen: every tile of it degrades the shot, with a
    // floor because blind fire still occasionally connects.
    const smokeOnLine = this.raySmoke(px >> 16, py >> 16, tx >> 16, ty >> 16, this.eyeLift(shooter), 0);
    if (smokeOnLine > 0) {
      const tiles = 1 + ((smokeOnLine / SMOKE_MAX) | 0);
      let mult = ONE;
      for (let k = 0; k < tiles && mult > SMOKE_HIT_FLOOR; k++) mult = fx.mul(mult, SMOKE_HIT_MULT);
      coverMod = fx.mul(coverMod, mult < SMOKE_HIT_FLOOR ? SMOKE_HIT_FLOOR : mult);
    }
    const motionMod = this.isEffectivelyMoving(target) ? TARGET_MOTION_MOD : ONE;
    const stanceMod = this.isEffectivelyMoving(shooter) ? MOVING_STANCE_MOD : ONE;
    const suppressionMod = fx.div(ONE, fx.add(ONE, fx.mul(SUPP_K, this.suppression[shooter])));
    let p = fx.mul(accuracy, rangeFalloff);
    p = fx.mul(p, coverMod);
    p = fx.mul(p, motionMod);
    p = fx.mul(p, stanceMod);
    p = fx.mul(p, suppressionMod);
    // E6 N2: a swarm is a small target. Skipped (not multiplied by ONE) for every other
    // target, so no existing shot's p moves by a bit and no stream moves.
    let sizeMod = ONE;
    const tSwarm = this.unitTypes[this.typeIdx[target]].swarm;
    if (tSwarm !== null && tSwarm.hitMult !== ONE) {
      sizeMod = tSwarm.hitMult;
      p = fx.mul(p, sizeMod);
    }
    return { p, accuracy, rangeFalloff, coverMod, motionMod, stanceMod, suppressionMod, sizeMod };
  }

  /** GH-298 (officers S6): the scatter multiplier on an indirect miss at (x, y): the best (smallest) of the side-0 fire
   *  observers who can see the point now, ONE with none. No draw, no write to hashed state. */
  private observedScatter(x: Fx, y: Fx): Fx {
    let best: Fx = ONE;
    for (let i = 0; i < this.count; i++) {
      const m = this.unitTypes[this.typeIdx[i]].observerScatter;
      if (m === null || m >= best || this.side[i] !== 0) continue;
      if (this.canObserve(i, x, y)) best = m;
    }
    return best;
  }

  /**
   * GH-298 (officers S6): can unit `id` see the point (x, y) now, well enough to correct fire onto it? Alive, up (not
   * wounded), above ground and not pinned, with the point inside its sight and an open line of sight to it, smoke
   * included (`losRay`). The eye is detection's: a garrisoned unit looks out of its window, from its floor, and a rider
   * sees from his carrier. A point off the map is seen by nobody. READ-ONLY: no random draw and no hashed state written, so the runtime may ask it freely.
   */
  canObserve(id: number, x: Fx, y: Fx): boolean {
    if (!(id >= 0 && id < this.count) || this.alive[id] === 0) return false;
    if (this.tunnelIn[id] >= 0 || this.pinned[id] === 1 || this.woundState[id] !== WOUND_NONE) return false;
    const gx = x >> 16;
    const gy = y >> 16;
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return false;
    this.eyePoint(id, x, y);
    const ex = this.eyeX;
    const ey = this.eyeY;
    if (distSqFx(fx.sub(x, ex), fx.sub(y, ey)) > this.sightSqOf(id)) return false;
    return this.losRay(ex >> 16, ey >> 16, gx, gy, this.eyeLift(id), 0) >= 0;
  }

  /**
   * GH-3064: how unit `id` looks out of the building it garrisons, for the fog of war: the building, the levels its floor lifts the
   * eye above the window's ground (`eyeLift`) and its sight radius from inside, a field work's bonus included (`sightOf`). Null in
   * the open and for an id that is no unit. The numbers are the ones `canObserve` uses. READ-ONLY: no random draw, no state written.
   */
  lookoutOf(id: number): { structure: number; lift: number; sight: Fx } | null {
    if (!(id >= 0 && id < this.count)) return null;
    const structure = this.garrisonedIn[id];
    return structure < 0 ? null : { structure, lift: this.eyeLift(id), sight: this.sightOf(id) };
  }

  /** GH-3064: the tile unit `id` looks from toward the point (x, y): its own, or the window its building offers that way
   *  (`eyePoint`). `id` must be a unit. No random draw and no hashed state written; it leaves the `eyeX`/`eyeY` scratch changed, which
   *  every reader in the sim writes again first (the argument at `focusHurts`). */
  lookoutTile(id: number, x: Fx, y: Fx): number {
    this.eyePoint(id, x, y);
    return (this.eyeY >> 16) * this.width + (this.eyeX >> 16);
  }

  private fireAt(shooter: number, slot: number, w: WeaponStats, target: number): void {
    const tx = this.posX[target];
    const ty = this.posY[target];
    this.eyePoint(shooter, tx, ty);
    const px = this.eyeX;
    const py = this.eyeY;
    const dSq = distSqFx(fx.sub(tx, px), fx.sub(ty, py));
    const dist = fx.sqrt(dSq);
    const { p, accuracy, rangeFalloff, coverMod, motionMod, stanceMod, suppressionMod, sizeMod } =
      this.hitFactors(shooter, w, target);

    const roll = this.rng.nextU32(shooter) >>> 16;
    const willHit = roll < p;

    this.cooldown[shooter * 2 + slot] = w.ticksBetweenShots;
    this.spendRound(shooter, slot, w);
    this.lastFired[shooter] = this.tickCount;
    // GH-859 P1b: a member that opens fire reports contact at its target. selectTarget is hostile-only but for one case,
    // GH-1438 E6's flagged shooter firing on a civilian (side 2): that is no contact, so it is kept out by the side test.
    if (this.fmLive && this.side[target] <= 1) this.fmPend(shooter, tx, ty);
    // A shot is definitely being taken. Meter the surfacing burst — only a
    // unit up from a route has one; an ordinary surface unit never carries
    // volley bookkeeping.
    if (this.homeTunnel[shooter] >= 0) this.volleyLeft[shooter]--;

    // Aim point: the target now, or a scatter point nearby on a miss.
    let aimX = tx;
    let aimY = ty;
    if (!willHit) {
      const ang = this.rng.nextU32(shooter) & 0xffff;
      let rad = fx.add(SCATTER_BASE, this.rng.nextU32(shooter) >>> 16);
      // GH-298 (officers S6): a KDF mortar or rocket round that misses lands closer when the fires officer can see the target.
      // The same two draws, and the hit roll above is untouched: he tightens the miss, never makes it a hit.
      if (this.officerLive && this.side[shooter] === 0 && (INDIRECT_MASK & (1 << w.cls)) !== 0) {
        const mult = this.observedScatter(tx, ty);
        if (mult !== ONE) rad = fx.mul(rad, mult);
      }
      aimX = fx.add(tx, fx.mul(fx.cos(ang), rad));
      aimY = fx.add(ty, fx.mul(fx.sin(ang), rad));
    }

    // Flight time from class speed; hitscan classes land next tick.
    const speed = PROJ_SPEED[w.cls];
    let ticks = 1;
    if (speed > 0) {
      const perTick = fx.mul(speed, DT);
      ticks = fx.toInt(fx.ceil(fx.div(dist, perTick)));
      if (ticks < 1) ticks = 1;
    }

    // Find a free projectile slot (deterministic linear scan).
    let pr = -1;
    for (let k = 0; k < PROJ_CAP; k++) {
      if (this.prActive[k] === 0) {
        pr = k;
        break;
      }
    }
    if (pr >= 0) {
      this.prActive[pr] = 1;
      this.prShooter[pr] = shooter;
      this.prTarget[pr] = target;
      this.prStructure[pr] = -1;
      this.prCls[pr] = w.cls;
      this.prWillHit[pr] = willHit ? 1 : 0;
      this.prTicksLeft[pr] = ticks;
      this.prOriginX[pr] = px;
      this.prOriginY[pr] = py;
      this.prAimX[pr] = aimX;
      this.prAimY[pr] = aimY;
      this.prPen[pr] = w.penetration;
      this.prDamage[pr] = w.damage;
      this.prSupp[pr] = w.suppPerMiss;
      this.prSplash[pr] = w.splash;
      this.prWeaponIdx[pr] = ((this.typeIdx[shooter] << 1) | slot) & 0xffff;
    }

    this.pendingEvents.push({
      kind: 'fire',
      tick: this.tickCount,
      shooter,
      target,
      weaponId: w.id,
      pHit: p,
      roll,
      willHit,
      breakdown:
        sizeMod === ONE
          ? { accuracy, rangeFalloff, coverMod, motionMod, stanceMod, suppressionMod }
          : { accuracy, rangeFalloff, coverMod, motionMod, stanceMod, suppressionMod, sizeMod },
    });
    this.swarmDive(shooter, slot, w); // E6: the diver is spent (no-op for every other unit)
  }

  /**
   * One tick of a beam on `target` (E6, GH-274 item 3). Called only while the slot has a
   * target its own sight line can reach, smoke-free (`engageable`); a tick on which it is not
   * called (no target, a switch, a lockout, pinned, down a tunnel) breaks the dwell, because the
   * dwell continues only from `beamAt === tickCount - 1` onto the same target.
   *
   * Heat is ticks of time on target, drained one per tick the beam was off, applied lazily from
   * the gap since `beamAt` so an idle unit costs nothing. `dwellTicks` of dwell deliver one hit
   * and the dwell starts over; `heatTicks` of heat lock the weapon out for `coolTicks`, then it
   * starts cool. All integers: no float, no division, no RNG except an armoured target's
   * penetration roll (the shooter's own stream, as any round).
   */
  private stepBeam(shooter: number, slot: number, w: WeaponStats, b: BeamStats, target: number): void {
    const k = shooter * 2 + slot;
    const now = this.tickCount;
    if (now < this.beamLock[k]) return; // locked out; the dwell is already zero
    this.beamLive = true;
    const last = this.beamAt[k];
    if (last >= 0 && now - 1 > last) {
      const heat = this.beamHeat[k] - (now - 1 - last);
      this.beamHeat[k] = heat > 0 ? heat : 0;
    }
    if (last !== now - 1 || this.beamTgt[k] !== target) this.beamDwell[k] = 0;
    this.beamTgt[k] = target;
    this.beamAt[k] = now;
    this.lastFired[shooter] = now; // a beam is a firing signature like any shot
    // GH-859 P1b: a beam never reaches fireAt, so it reports its own contact. Its target comes from selectTarget, which is
    // hostile-only but for GH-1438 E6's flagged side-1 shooter, who may pick a civilian (side 2). Unlike fireAt's, this
    // call has no side test: a flagged shooter's beam on a civilian would report contact. No shipped beam is flagged.
    if (this.fmLive) this.fmPend(shooter, this.posX[target], this.posY[target]);
    this.beamHeat[k]++;
    if (++this.beamDwell[k] >= b.dwellTicks) {
      this.beamDwell[k] = 0;
      this.beamStrike(shooter, w, target);
    }
    if (this.beamHeat[k] >= b.heatTicks) {
      this.beamHeat[k] = 0;
      this.beamDwell[k] = 0;
      this.beamTgt[k] = -1;
      this.beamLock[k] = now + 1 + b.coolTicks;
      this.pendingEvents.push({
        kind: 'beam', tick: now, shooter, target: -1, weaponId: w.id, phase: 'lockout', until: this.beamLock[k],
      });
    }
  }

  /** The beam's damage landing: at once, no projectile, accuracy ignored (it cannot miss a
   *  target it has dwelt on). A soft target takes the damage; an armoured one is rolled against
   *  its plate like any round, so pen 5 does nothing. */
  private beamStrike(shooter: number, w: WeaponStats, target: number): void {
    this.eyePoint(shooter, this.posX[target], this.posY[target]);
    const ox = this.eyeX;
    const oy = this.eyeY;
    this.pendingEvents.push({
      kind: 'beam', tick: this.tickCount, shooter, target, weaponId: w.id, phase: 'struck', until: 0,
    });
    if (this.unitTypes[this.typeIdx[target]].isSoft) {
      this.applyDamage(target, w.damage, shooter, 'direct', w.id);
      return;
    }
    const armor = this.presentedArmor(target, ox, oy, w.cls);
    const z = penZ(w.penetration, armor);
    const roll = this.rng.nextU32(shooter) >>> 16;
    if (roll >= fx.normCdf(z)) {
      // GH-560 (S-1): a bounce that could have come through restarts the regen delay, as on the gun path.
      if (w.splash > 0 || w.penetration >= this.unitTypes[this.typeIdx[target]].armorSide) {
        this.lastDamagedTick[target] = this.tickCount;
      }
      return;
    }
    // GH-560 (S-1): a beam penetration costs what a gun penetration costs (penetrationHpCost).
    this.applyDamage(target, penetrationHpCost(this.unitTypes[this.typeIdx[target]].hp, w.damage, overmatchShift(z)), shooter, 'direct', w.id);
    if (this.alive[target] === 1) this.rollComponent(target, z, this.rng.nextU32(shooter));
  }

  /**
   * Put a round into a building. A house does not dodge, so there is no
   * facing, no penetration curve and almost no miss — only the question of
   * whether the round is the sort that hurts masonry.
   */
  private fireAtStructure(shooter: number, slot: number, w: WeaponStats, s: number, tx: Fx, ty: Fx): void {
    this.eyePoint(shooter, tx, ty);
    const px = this.eyeX;
    const py = this.eyeY;
    const dist = fx.sqrt(distSqFx(fx.sub(tx, px), fx.sub(ty, py)));
    const ratio = fx.div(dist, this.effRange(shooter, w));
    const rangeFalloff = fx.expNeg(fx.mul(FALLOFF_SCALE[w.cls], fx.mul(ratio, ratio)));
    const suppressionMod = fx.div(ONE, fx.add(ONE, fx.mul(SUPP_K, this.suppression[shooter])));
    let p = fx.mul(STRUCT_BASE_ACCURACY, rangeFalloff);
    p = fx.mul(p, suppressionMod);
    const roll = this.rng.nextU32(shooter) >>> 16;
    const willHit = roll < p;

    this.cooldown[shooter * 2 + slot] = w.ticksBetweenShots;
    this.spendRound(shooter, slot, w);
    this.lastFired[shooter] = this.tickCount;
    if (this.fmLive) this.fmPend(shooter, tx, ty); // GH-859 P1b: and one that fires on a building (selectStructureTarget picks hostile structures only; selectBreachTarget can pick a neutral wall, but returns -1 for a side a person holds, which every formation order comes from in play, so a breach reports no contact there. A bot seat that a probe or a test orders a formation for is not person-held, so there a breach on a neutral wall does report contact)

    const speed = PROJ_SPEED[w.cls];
    let ticks = 1;
    if (speed > 0) {
      const perTick = fx.mul(speed, DT);
      ticks = fx.toInt(fx.ceil(fx.div(dist, perTick)));
      if (ticks < 1) ticks = 1;
    }
    let pr = -1;
    for (let k = 0; k < PROJ_CAP; k++) {
      if (this.prActive[k] === 0) {
        pr = k;
        break;
      }
    }
    if (pr >= 0) {
      this.prActive[pr] = 1;
      this.prShooter[pr] = shooter;
      this.prTarget[pr] = -1;
      this.prStructure[pr] = s;
      this.prCls[pr] = w.cls;
      this.prWillHit[pr] = willHit ? 1 : 0;
      this.prTicksLeft[pr] = ticks;
      this.prOriginX[pr] = px;
      this.prOriginY[pr] = py;
      this.prAimX[pr] = tx;
      this.prAimY[pr] = ty;
      this.prPen[pr] = w.penetration;
      this.prDamage[pr] = w.damage;
      this.prSupp[pr] = w.suppPerMiss;
      this.prSplash[pr] = w.splash;
      this.prWeaponIdx[pr] = ((this.typeIdx[shooter] << 1) | slot) & 0xffff;
    }

    this.pendingEvents.push({
      kind: 'fire',
      tick: this.tickCount,
      shooter,
      target: -1,
      structure: s,
      weaponId: w.id,
      pHit: p,
      roll,
      willHit,
      breakdown: {
        accuracy: STRUCT_BASE_ACCURACY,
        rangeFalloff,
        coverMod: ONE,
        motionMod: ONE,
        stanceMod: ONE,
        suppressionMod,
      },
    });
    this.swarmDive(shooter, slot, w); // E6: the diver is spent (no-op for every other unit)
  }

  // -------------------------------------------------------------- projectiles

  private weaponOf(pr: number): WeaponStats {
    const packed = this.prWeaponIdx[pr];
    const type = this.unitTypes[packed >> 1];
    return type.weapons[packed & 1];
  }

  /** The one smoke stamp: a SMOKE_RADIUS disc of SMOKE_MAX centred on the tile
   *  containing (`px`, `py`), and the `smokeLaid` event for it. The carrier's
   *  `smoke` command and a smoke-screen support round both land here, so a laid
   *  screen and a called one are the same grid by construction. Gating (the
   *  carrier's cooldown and range) stays with the caller. */
  private layScreen(px: Fx, py: Fx, by: number): void {
    const cx = px >> 16;
    const cy = py >> 16;
    for (let y = cy - SMOKE_RADIUS; y <= cy + SMOKE_RADIUS; y++) {
      for (let x = cx - SMOKE_RADIUS; x <= cx + SMOKE_RADIUS; x++) {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
        const ddx = x - cx;
        const ddy = y - cy;
        if (ddx * ddx + ddy * ddy > SMOKE_RADIUS * SMOKE_RADIUS) continue;
        this.smoke[y * this.width + x] = SMOKE_MAX;
      }
    }
    this.pendingEvents.push({ kind: 'smokeLaid', tick: this.tickCount, by, x: px, y: py });
  }

  /** Ordnance called in from off the map. Damage falls off with distance,
   *  buildings take structural damage, and everyone nearby is shaken —
   *  including civilians, which is what ROE will charge for. */
  private stepStrikes(): void {
    if (this.pendingStrikes.length === 0) return;
    const still: { x: Fx; y: Fx; by: number; readyTick: number; profile: number }[] = [];
    for (const s of this.pendingStrikes) {
      if (this.tickCount < s.readyTick) {
        still.push(s);
        continue;
      }
      const p = FIRE_SUPPORT[s.profile];
      // A profile outside the table cannot be queued (callStrike refuses it),
      // so this is a type-narrowing guard, not a path.
      if (p === undefined) continue;
      // A smoke round is not a strike: no `strike` event (the renderer draws an
      // air-strike burst for every one and the overlay logs PRECISION STRIKE),
      // no damage, no suppression. It lays the same disc a carrier's `smoke`
      // command does, and raises that command's `smokeLaid` (`by` the caller).
      if (p.payload === 'smoke') {
        this.layScreen(s.x, s.y, s.by);
        continue;
      }
      this.pendingEvents.push({ kind: 'strike', tick: this.tickCount, by: s.by, x: s.x, y: s.y, profile: s.profile });
      const splashSq = fx.mul(p.splash, p.splash);
      // `count` read once: a man this blast wounds (GH-707) is not hit by it again.
      const n = this.count;
      // GH-2975: a carrier the strike destroys sets its riders down, a civilian among them IN PLACE under his own id, and the loop below
      // may not have reached him yet: a man downed since the strike began is not hit again by it.
      const evFrom = this.pendingEvents.length;
      for (let i = 0; i < n; i++) {
        if (this.alive[i] === 0) continue;
        const dSq = distSqFx(fx.sub(this.posX[i], s.x), fx.sub(this.posY[i], s.y));
        if (dSq > splashSq) continue;
        if (this.downedSince(i, evFrom)) continue;
        const falloff = fx.sub(ONE, fx.div(fx.sqrt(dSq), p.splash));
        const stSwarm = this.unitTypes[this.typeIdx[i]].swarm;
        if (stSwarm !== null) this.swarmSplash(i, stSwarm, p.splash, p.damage, s.by, 'strike', ''); // E6: a called strike is a splash
        else this.applyDamage(i, fx.mul(p.damage, falloff), s.by, 'strike', '');
        this.applySuppression(
          i,
          fx.mul(p.suppression, falloff),
          p.coverProtects,
          s.by >= 0 ? this.side[s.by] : -1,
          s.x,
          s.y,
        );
      }
      for (let st = 0; st < this.structureCount_; st++) {
        if (this.stAlive[st] === 0) continue;
        if (this.structDistSq(st, s.x, s.y) > splashSq) continue;
        this.damageStructure(st, fx.mul(p.damage, ONE + ONE), s.by);
      }
    }
    this.pendingStrikes = still;
  }

  private stepProjectiles(): void {
    for (let pr = 0; pr < PROJ_CAP; pr++) {
      if (this.prActive[pr] === 0) continue;
      if (--this.prTicksLeft[pr] > 0) continue;
      this.prActive[pr] = 0;
      this.resolveProjectile(pr);
    }
  }

  private resolveProjectile(pr: number): void {
    // E3: a submunition round does not strike; it bursts where it lands. Before
    // the APS block on purpose -- a carrier shell opens above the hull, and no
    // shipped interceptor class carries one -- and before the structure branch,
    // because bomblets do not bring a building down (they reach soft units only).
    const sub = this.weaponOf(pr).submunitions;
    if (sub !== null) {
      this.burstSubmunitions(pr, sub);
      return;
    }
    const struct = this.prStructure[pr];
    if (struct >= 0) {
      this.prStructure[pr] = -1;
      if (this.stAlive[struct] === 1 && this.prWillHit[pr] === 1) {
        // Masonry has no facing and no penetration roll: how much a round
        // hurts a building is a property of the round (STRUCT_DAMAGE).
        let dmg = fx.mul(this.prDamage[pr], STRUCT_DAMAGE[this.prCls[pr]]);
        // GH-66 (S1): a barrier type's own multiplier, on top. Null for every type that names none, so the damage path
        // of a world with no `resist` is the line above and nothing else.
        const resist = this.structureTypes[this.stTypeIdx[struct]].resist;
        if (resist !== null) dmg = fx.mul(dmg, resist[this.prCls[pr]]);
        this.damageStructure(struct, dmg, this.prShooter[pr]);
      } else {
        this.groundImpact(pr, this.prAimX[pr], this.prAimY[pr]);
      }
      return;
    }
    const target = this.prTarget[pr];
    const cls = this.prCls[pr];
    const targetAlive = this.alive[target] === 1;

    // Trophy-class APS engages any inbound shaped charge, hit or miss —
    // the defender cannot know which is which (GDD 5.6). Unless the carrier
    // went below while the round was in flight: the earth is the interceptor
    // then, and the block must not run — it draws from the target's
    // per-entity RNG stream, so an intercept happening down there would tie
    // the replay hash to an action the rule says cannot happen at all.
    if (targetAlive && this.tunnelIn[target] < 0 && (APS_INTERCEPTABLE_MASK & (1 << cls)) !== 0) {
      const tType = this.unitTypes[this.typeIdx[target]];
      if (tType.hasAps && (tType.apsIneffectiveMask & (1 << cls)) === 0 && this.apsAmmo[target] > 0) {
        let pI = fx.mul(tType.apsPk, APS_VEL_F[cls]);
        if (this.tickCount - this.apsLastTick[target] < APS_SAT_WINDOW) {
          const pen = fx.min(this.apsRecent[target] * APS_SAT_PENALTY, APS_SAT_CAP);
          pI = fx.mul(pI, fx.sub(ONE, pen));
        } else {
          this.apsRecent[target] = 0;
        }
        const roll = this.rng.nextU32(target) >>> 16;
        const intercepted = roll < pI;
        this.apsAmmo[target]--;
        this.apsRecent[target]++;
        this.apsLastTick[target] = this.tickCount;
        if (this.apsAmmo[target] === 0) {
          // GH-884: a stock type always runs the clock (a zero reload would never fire the refill below).
          this.apsReloadLeft[target] = tType.apsReserve >= 0 ? fx.max(tType.apsReloadTicks, 1) : tType.apsReloadTicks;
        }
        this.pendingEvents.push({
          kind: 'aps',
          tick: this.tickCount,
          target,
          shooter: this.prShooter[pr],
          pIntercept: pI,
          roll,
          intercepted,
        });
        if (intercepted) return;
      }
    }

    if (this.prWillHit[pr] === 1 && targetAlive) {
      // The target went below while the round was in flight: nothing is at
      // the aim point but dirt, so the round lands on it where the target
      // stood. The ground impact's splash and suppression are already
      // contained by the tunnelIn guards, so the earth stays honest all the
      // way down.
      if (this.tunnelIn[target] >= 0) {
        this.groundImpact(pr, this.posX[target], this.posY[target]);
        return;
      }
      this.resolveHit(pr, target);
    } else {
      // Miss (or the target died in flight): ordnance lands at the aim point.
      // No exclusions — a scattered round can still splash its intended target.
      this.groundImpact(pr, this.prAimX[pr], this.prAimY[pr]);
    }
  }

  private resolveHit(pr: number, target: number): void {
    const tType = this.unitTypes[this.typeIdx[target]];
    const shooter = this.prShooter[pr];
    const w = this.weaponOf(pr);

    if (tType.isSoft) {
      // Soft targets: no armor plate to defeat. Damage applies on the hit;
      // getting shot at is suppressive whether or not it kills.
      // GH-2946 (the lead, 22 Dec): men this round wounds survive this same round. The direct damage below can drop the
      // target's men as wounded bodies (`fallMan`, GH-707), spawned at its feet with ids from here up; the splash is bounded
      // to the ids that existed before it. A later round, or later fire, still hurts them.
      // GH-2975: a man this direct damage puts down IN PLACE (a civilian, or the rider of a soft carrier it destroys: the bail-out
      // downs him) keeps his id, below `before`; `evFrom` is where this round began in the tick's events, so the splash can skip him.
      const before = this.count;
      const evFrom = this.pendingEvents.length;
      this.applySuppression(
        target,
        fx.mul(this.prSupp[pr], BOUNCE_SUPP_MULT),
        true,
        this.side[shooter],
        this.prOriginX[pr],
        this.prOriginY[pr],
        w.coverIgnore,
      );
      this.applyDamage(target, this.prDamage[pr], shooter, 'direct', w.id);
      if (this.prSplash[pr] > 0) this.splashAt(pr, this.posX[target], this.posY[target], target, before, evFrom);
      return;
    }

    // Facing (GDD 5.3): the plate the round meets, from where it was fired.
    const armor = this.presentedArmor(target, this.prOriginX[pr], this.prOriginY[pr], this.prCls[pr]);
    const arc = FACING_ARCS[this.presentedArc];

    const pen = this.prPen[pr];
    const z = penZ(pen, armor);
    const pPen = fx.normCdf(z);
    const roll = this.rng.nextU32(shooter) >>> 16;
    const penetrated = roll < pPen;

    this.pendingEvents.push({
      kind: 'impact',
      tick: this.tickCount,
      shooter,
      target,
      weaponId: w.id,
      arc,
      effectiveArmor: armor,
      penetration: pen,
      pPen,
      roll,
      penetrated,
    });

    if (!penetrated) {
      // A clang on the hull is loud inside -- if it could have come through.
      // A round that never could (a rifle on an MBT) is noise, and takes the
      // HARMLESS_SUPP discount its near misses take in groundImpact, by the
      // same test: blast, or penetration up to the side armour (lead ruling,
      // 2026-10-13). Otherwise a rifle squad pins a tank by ringing its hull.
      const threatens = this.prSplash[pr] > 0 || pen >= tType.armorSide;
      // GH-560 (lead ruling 3, 27 Oct): a bounce that could have come through restarts the regen
      // delay, as a penetration does. A rifle on an MBT (not `threatens`) leaves it running.
      // Two other readers of lastDamagedTick see the restart: stepFieldFix (a stuck hull's crew
      // fix) and the workshop's component repair in stepUpkeep.
      if (threatens) this.lastDamagedTick[target] = this.tickCount;
      // No cover_ignore here, deliberately: a bounce is armour shock, not a hit
      // on a man in cover.
      const bounce = fx.mul(this.prSupp[pr], BOUNCE_SUPP_MULT);
      this.applySuppression(
        target,
        threatens ? bounce : fx.mul(bounce, HARMLESS_SUPP),
        true,
        this.side[shooter],
        this.prOriginX[pr],
        this.prOriginY[pr],
      );
      return;
    }

    // GH-560 (lead ruling 1, 27 Oct): HP alone ends a vehicle, so a penetration of a hard hull costs
    // at least a third of its bar (penetrationHpCost). The weapon's own damage still counts when it is more.
    this.applyDamage(target, penetrationHpCost(tType.hp, this.prDamage[pr], overmatchShift(z)), shooter, 'direct', w.id);
    if (this.alive[target] === 1) this.rollComponent(target, z, this.rng.nextU32(shooter));
  }

  /** `u32` is the roll's one draw, taken by the CALLER from the stream that owns the shot: the shooter's for a gun or a
   *  loitering munition (`this.rng.nextU32(shooter)`, drawn at the call, exactly where it was drawn inside before), the
   *  device's own for a device (GH-7, `streamNextU32(this.dvRng, d)`), so no device ever indexes the unit streams. */
  private rollComponent(target: number, z: Fx, u32: number): void {
    // Weights shift with overmatch: points move off crew_shaken and the rest of the table shares them
    // (GDD 5.4; GH-560 removed the catastrophic row: only HP destroys a hull). One draw, as ever.
    const shift = overmatchShift(z);
    const wCrew = COMP_CREW_SHAKEN - shift;
    const total = wCrew + COMP_MOBILITY + COMP_FIREPOWER + COMP_BOTH;
    const draw = ((u32 >>> 16) * total) >>> 16;

    let result: ComponentResult;
    if (draw < wCrew) result = 'crew_shaken';
    else if (draw < wCrew + COMP_MOBILITY) result = 'mobility_kill';
    else if (draw < wCrew + COMP_MOBILITY + COMP_FIREPOWER) result = 'firepower_kill';
    else result = 'combat_ineffective';

    // #706 §3.3: a sound GROUND hull on wheels only loses a wheel to its first
    // mobility hit -- slowed, still driving. A second one (or tracks, or a
    // combat_ineffective) leaves it stuck. Air keeps the stuck rule (Task 2).
    const tType = this.unitTypes[this.typeIdx[target]];
    if (
      result === 'mobility_kill' &&
      tType.partialMobility &&
      !tType.isAir &&
      this.mobilityDamaged[target] === 0 &&
      this.mobilityKilled[target] === 0
    ) {
      result = 'mobility_damaged';
    }

    this.pendingEvents.push({ kind: 'component', tick: this.tickCount, target, result, overmatch: z });

    switch (result) {
      case 'crew_shaken':
        this.applySuppression(target, CREW_SHAKEN_SUPP, false);
        break;
      case 'mobility_damaged':
        this.mobLive = true;
        this.mobilityDamaged[target] = 1;
        break;
      case 'mobility_kill':
        this.mobLive = true;
        // #706 §3.5: an aircraft brought down turns the air machine (and its
        // hash fold) on, so a world that never mobility-kills one is untouched.
        if (tType.isAir) this.airLive = true;
        this.mobilityKilled[target] = 1;
        this.fieldFixTicks[target] = 0;
        this.moving[target] = 0;
        this.fieldRef[target] = -1;
        break;
      case 'firepower_kill':
        this.firepowerKilled[target] = 1;
        break;
      case 'combat_ineffective':
        this.mobLive = true;
        if (tType.isAir) this.airLive = true; // #706 §3.5, as mobility_kill
        this.mobilityKilled[target] = 1;
        this.fieldFixTicks[target] = 0;
        this.moving[target] = 0;
        this.fieldRef[target] = -1;
        this.firepowerKilled[target] = 1;
        this.applySuppression(target, CREW_SHAKEN_SUPP, false);
        break;
    }
  }

  private groundImpact(pr: number, x: Fx, y: Fx): void {
    this.pendingEvents.push({
      kind: 'nearMiss',
      tick: this.tickCount,
      shooter: this.prShooter[pr],
      weaponId: this.weaponOf(pr).id,
      x,
      y,
    });
    // Near misses suppress everyone close to the impact, both sides — but
    // only in proportion to the threat. Rifle rounds cracking off a hull do
    // not button up a tank crew; a shell landing beside it does.
    const supp = this.prSupp[pr];
    if (supp > 0) {
      const srcSide = this.side[this.prShooter[pr]];
      const pen = this.prPen[pr];
      const splash = this.prSplash[pr];
      const coverIgnore = this.weaponOf(pr).coverIgnore;
      for (let i = 0; i < this.count; i++) {
        if (this.alive[i] === 0) continue;
        const dSq = distSqFx(fx.sub(this.posX[i], x), fx.sub(this.posY[i], y));
        if (dSq > NEAR_MISS_RADIUS_SQ) continue;
        const iType = this.unitTypes[this.typeIdx[i]];
        // Soft targets, blast weapons, and anything that could actually
        // punch the armour suppress fully; harmless small arms barely.
        const threatens = iType.isSoft || splash > 0 || pen >= iType.armorSide;
        this.applySuppression(
          i,
          threatens ? supp : fx.mul(supp, HARMLESS_SUPP),
          true,
          srcSide,
          this.prOriginX[pr],
          this.prOriginY[pr],
          coverIgnore,
        );
      }
    }
    if (this.prSplash[pr] > 0) this.splashAt(pr, x, y, -1);
  }

  /**
   * E3 (GH-709): the parent round opens over where it lands -- the target, if
   * it was a hit on a unit still alive, otherwise the aim point (a miss's
   * scatter point, or the building it was fired at) -- into `sub.count`
   * bomblets. Each is placed by two draws from the SHOOTER's own stream
   * (invariant 3), as a called strike places its rounds, and resolved in this
   * tick through `splashDirect`: soft units only, nobody underground, nobody
   * garrisoned or carried (applyDamage), no structure. Not the fire-support
   * resolver: that one damages armour and buildings alike.
   *
   * The parent round itself does nothing else: no hit or penetration roll, no
   * splash, no `nearMiss`. Its weapon's `damage` and `splash_tiles` are unread.
   */
  private burstSubmunitions(pr: number, sub: SubmunitionStats): void {
    this.prStructure[pr] = -1;
    const shooter = this.prShooter[pr];
    const target = this.prTarget[pr];
    let cx = this.prAimX[pr];
    let cy = this.prAimY[pr];
    if (target >= 0 && this.prWillHit[pr] === 1 && this.alive[target] === 1) {
      cx = this.posX[target];
      cy = this.posY[target];
    }
    const weaponId = this.weaponOf(pr).id;
    // GH-2946: one salvo is ONE round (one shell, one `fire`; the bomblets are its payload landing on the same tick), so the
    // count is read once, before the first bomblet: a man bomblet k wounds is not killed by bomblet k + 1. A LATER salvo still can.
    const before = this.count;
    // A man who goes down IN PLACE (an `in_place` type: the civilian) keeps his id, which is below `before`: the next bomblet would
    // reach him and `applyDamage` destroys a man who is down. `downedSince` reads him back from the `woundedDown` events the salvo
    // itself has pushed (GH-2975: the one mechanism for every splash path), so the rest of the salvo skips him.
    const evFrom = this.pendingEvents.length;
    for (let k = 0; k < sub.count; k++) {
      const ang = this.rng.nextU32(shooter) & 0xffff;
      const rad = fx.mul(this.rng.nextU32(shooter) >>> 16, sub.scatter);
      const x = fx.add(cx, fx.mul(fx.cos(ang), rad));
      const y = fx.add(cy, fx.mul(fx.sin(ang), rad));
      this.pendingEvents.push({ kind: 'submunition', tick: this.tickCount, by: shooter, weaponId, x, y, index: k, count: sub.count });
      this.splashDirect(x, y, sub.splash, sub.damage, sub.supp, shooter, -1, weaponId, before, evFrom);
    }
  }

  /** `upTo`, when given, bounds the ids it reaches to those below it: a direct hit passes the count from before its damage, so
   *  the men that damage wounded are spared (GH-2946). A ground impact leaves it out and reaches every id that exists when it starts.
   *  `evFrom` (GH-2975) is where the round began in this tick's events; left out it is where THIS pass begins, so a ground impact that
   *  destroys a soft carrier at a lower id than its rider cannot then kill the rider its own bail-out put down. */
  private splashAt(pr: number, x: Fx, y: Fx, excludeId: number, upTo = -1, evFromIn = -1): void {
    const evFrom = evFromIn >= 0 ? evFromIn : this.pendingEvents.length;
    const splash = this.prSplash[pr];
    const splashSq = fx.mul(splash, splash);
    const dmg = this.prDamage[pr];
    const shooter = this.prShooter[pr];
    const coverIgnore = this.weaponOf(pr).coverIgnore;
    const weaponId = this.weaponOf(pr).id;
    // `count` read once: a man this blast wounds (GH-707) is not hit by it again.
    const n = upTo >= 0 ? upTo : this.count;
    for (let i = 0; i < n; i++) {
      if (this.alive[i] === 0 || i === excludeId) continue;
      if (this.tunnelIn[i] >= 0) continue; // three metres of earth
      const dSq = distSqFx(fx.sub(this.posX[i], x), fx.sub(this.posY[i], y));
      if (dSq > splashSq) continue;
      const falloff = fx.sub(ONE, fx.div(fx.sqrt(dSq), splash));
      const scaled = fx.mul(dmg, falloff);
      const iType = this.unitTypes[this.typeIdx[i]];
      if (iType.swarm !== null) {
        // E6: a diver is not hurt by its own bomblet (it has already paid with the member).
        if (i !== shooter) this.swarmSplash(i, iType.swarm, splash, dmg, shooter, 'splash', weaponId);
      } else if (iType.isSoft) {
        if (this.downedSince(i, evFrom)) continue;
        this.applyDamage(i, scaled, shooter, 'splash', weaponId);
      }
      this.applySuppression(
        i,
        fx.mul(this.prSupp[pr], BOUNCE_SUPP_MULT),
        true,
        this.side[shooter],
        this.prOriginX[pr],
        this.prOriginY[pr],
        coverIgnore,
      );
    }
  }

  /** Splash from something that detonated in place rather than in flight. `weaponId` is the weapon that made the blast, '' for none
   *  (a placed charge, a tunnel coming down); it reaches only a `destroyed` event (GH-1380). `upTo`, when given, bounds the ids it
   *  reaches to those below it: a device (GH-2935), a kamikaze's strike and a bomblet salvo (GH-2946) pass the count from before their
   *  direct effect (or first bomblet), so the men that wounded are spared. `evFrom`, given by the same three (GH-2975), is where the
   *  round began in this tick's events: a man put DOWN IN PLACE since then (a civilian, or a rider the bail-out of the carrier this round
   *  destroyed put down) keeps his id, which `upTo` cannot see, so he is skipped. A caller that leaves them out (a placed charge,
   *  `debugSplash`) reaches every id that exists when the splash starts, and `evFrom` is where this pass begins: it still spares a rider
   *  its own pass puts down (a soft carrier it destroys at a lower id). */
  private splashDirect(x: Fx, y: Fx, splash: Fx, dmg: Fx, supp: Fx, by: number, exclude: number, weaponId: string, upTo = -1, evFromIn = -1): void {
    const evFrom = evFromIn >= 0 ? evFromIn : this.pendingEvents.length;
    const splashSq = fx.mul(splash, splash);
    // The source: whoever set it off, where they stand -- or, with nobody to
    // credit, the blast point itself.
    const srcSide = by >= 0 ? this.side[by] : -1;
    const srcX = by >= 0 ? this.posX[by] : x;
    const srcY = by >= 0 ? this.posY[by] : y;
    // `count` read once: a man this blast wounds (GH-707) is not hit by it again.
    const n = upTo >= 0 ? upTo : this.count;
    for (let i = 0; i < n; i++) {
      if (this.alive[i] === 0 || i === exclude || i === by) continue;
      if (this.tunnelIn[i] >= 0) continue; // three metres of earth
      const dSq = distSqFx(fx.sub(this.posX[i], x), fx.sub(this.posY[i], y));
      if (dSq > splashSq) continue;
      const falloff = fx.sub(ONE, fx.div(fx.sqrt(dSq), splash));
      const iType = this.unitTypes[this.typeIdx[i]];
      if (iType.swarm !== null) this.swarmSplash(i, iType.swarm, splash, dmg, by, 'splash', weaponId);
      else if (iType.isSoft) {
        if (this.downedSince(i, evFrom)) continue;
        this.applyDamage(i, fx.mul(dmg, falloff), by, 'splash', weaponId);
      }
      this.applySuppression(i, fx.mul(supp, BOUNCE_SUPP_MULT), true, srcSide, srcX, srcY);
    }
  }

  /** GH-2975: whether `id` was put DOWN IN PLACE (a `woundedDown` event naming it) since index `from` of this tick's events, which is
   *  where the round in progress began. A man downed in place keeps his id, so the count bound of GH-2946 cannot spare him; the events
   *  can, and they need no state of their own (`pendingEvents` is reset at the end of every tick). A round reads `from` once, before its
   *  direct effect (or first bomblet, or first strike victim), and every later splash pass of that round asks. An earlier round of the
   *  same tick is before `from`, so a later round still kills him, as the rule says. */
  private downedSince(id: number, from: number): boolean {
    const ev = this.pendingEvents;
    for (let k = from; k < ev.length; k++) {
      const e = ev[k];
      if (e.kind === 'woundedDown' && e.entity === id) return true;
    }
    return false;
  }

  /** E6 (GH-274): live members of a swarm, `ceil(hp / member_hp)`; -1 for a unit that is not one.
   *  A read for tests and the later instanced drawing: nothing in the sim reads it back. */
  swarmMembers(id: number): number {
    const sw = this.unitTypes[this.typeIdx[id]].swarm;
    return sw === null ? -1 : this.swarmLive(id, sw);
  }

  /** E6: live members of a swarm, `ceil(hp / memberHp)` in raw Q16.16 integers (both are
   *  multiples of 1/65536, so the ratio is exact). 0 when hp <= 0. */
  private swarmLive(i: number, sw: SwarmStats): number {
    const hp = this.hp[i];
    return hp <= 0 ? 0 : ((hp + sw.memberHp - 1) / sw.memberHp) | 0;
  }

  /**
   * E6: a splash that reaches a swarm removes up to `ceil(live x min(1, splash / spread))`
   * members, wherever in the radius it lands (falloff scales damage, not a cloud's headcount).
   * A blast that deals no damage removes none. Hp drops to the new member boundary; none left
   * and the swarm is gone.
   */
  private swarmSplash(target: number, sw: SwarmStats, splash: Fx, dmg: Fx, by: number, how: DeathCause, weaponId: string): void {
    if (dmg <= 0 || this.alive[target] === 0) return;
    if (this.garrisonedIn[target] >= 0 || this.carriedBy[target] >= 0 || this.tunnelIn[target] >= 0) return;
    const live = this.swarmLive(target, sw);
    const reach = fx.div(splash, sw.spread);
    const frac = reach > ONE ? ONE : reach;
    const gone = (live * frac + 65535) >> 16; // ceil, raw Q16.16
    const left = live - gone;
    this.lastDamagedTick[target] = this.tickCount;
    if (left <= 0) {
      this.hp[target] = 0;
      this.destroy(target, by, how, weaponId);
      return;
    }
    const cap = left * sw.memberHp;
    if (this.hp[target] > cap) this.hp[target] = cap;
  }

  /**
   * E6: a swarm's shot is a dive, and the diver is spent. Called from the end of `fireAt` and
   * `fireAtStructure`, so the round is already in the air. The cooldown is the weapon's, scaled
   * by count / live members as the dive began (integer ceil), so full strength is the authored rate: a thinned cloud dives more slowly. The last
   * member's dive ends the swarm, credited to nobody.
   */
  private swarmDive(shooter: number, slot: number, w: WeaponStats): void {
    const sw = this.unitTypes[this.typeIdx[shooter]].swarm;
    if (sw === null) return;
    const live = this.swarmLive(shooter, sw);
    const left = live - 1;
    if (left <= 0) {
      this.hp[shooter] = 0;
      this.destroy(shooter, -1, 'spent', w.id);
      return;
    }
    const cap = left * sw.memberHp;
    if (this.hp[shooter] > cap) this.hp[shooter] = cap;
    this.cooldown[shooter * 2 + slot] = ((w.ticksBetweenShots * sw.count + live - 1) / live) | 0; // x count / live: 1 at full strength
  }

  /** `how` and `weaponId` say what dealt it; they reach only the `destroyed` event if this kills (GH-1380). */
  private applyDamage(target: number, dmg: Fx, by: number, how: DeathCause, weaponId: string): void {
    if (dmg <= 0 || this.alive[target] === 0) return;
    // Inside a building or a vehicle, the hull takes it. Kill that first.
    // Underground there is no hull to kill: the earth itself is the armour,
    // and a tunnel collapse — which kills via destroy(), never through here —
    // is the only way ordnance gets to the occupants.
    if (this.garrisonedIn[target] >= 0 || this.carriedBy[target] >= 0 || this.tunnelIn[target] >= 0) return;
    // GH-18: damage from the other side is hostile fire landing too (the suppression write covers most rounds; this
    // covers a hit that carries none). Only while surrender is live.
    if (this.surrenderLive && by >= 0 && this.side[by] !== this.side[target]) this.lastHostileTick[target] = this.tickCount;
    const swarm = this.unitTypes[this.typeIdx[target]].swarm;
    if (swarm !== null) {
      // E6 swarm: a single-target hit removes AT MOST one member. Damage still wears down the
      // member it lands on (hp falls by dmg), but never past the next member down.
      const floor = (this.swarmLive(target, swarm) - 1) * swarm.memberHp;
      const left = fx.sub(this.hp[target], dmg);
      this.hp[target] = left < floor ? floor : left;
      this.lastDamagedTick[target] = this.tickCount;
      if (this.hp[target] <= 0) this.destroy(target, by, how, weaponId);
      return;
    }
    this.hp[target] = fx.sub(this.hp[target], dmg);
    this.lastDamagedTick[target] = this.tickCount;
    // GH-707: a team that can lose men wounded sheds one at each share crossing. Only while
    // `woundLive` and only for a type with `hull.wounds` that is not already down itself, so
    // a world without wound content takes none of this (no rng draw, no state written).
    if (this.woundLive) {
      const w = this.unitTypes[this.typeIdx[target]].wounds;
      if (w !== null && this.woundState[target] === WOUND_NONE) {
        this.woundCrossings(target, by, w.inPlace, how, weaponId);
        return;
      }
    }
    if (this.hp[target] <= 0) this.destroy(target, by, how, weaponId);
  }

  /**
   * GH-707 Task 2, falling. `target` (a type with `hull.wounds`, not down) has just lost hp.
   * Every man above `figuresStanding` falls, one roll each (`fallMan`), down to ONE man: a
   * single hit from full to nothing (an ATGM on a 4-man squad) crosses every share in this one
   * call and rolls for each intermediate man. If the hit was fatal, the last man is the
   * squad's own death as today (`destroy`, the memorial) and may still leave a body whose
   * parent is -1 (ruling 5) -- unless the type goes down IN PLACE (`in_place`, figures 1: the
   * civilians), where the fatal hit instead downs the unit itself, same id, on a won roll.
   *
   * A spawned wounded takes the id `count` had. Every loop that can reach `applyDamage`
   * while iterating ids is harmless to that: the splash loops (`stepStrikes`, `splashAt`,
   * `splashDirect`) bound on `count` read BEFORE the loop, so the blast that downed him does
   * not also hit the man it just made. A splash that follows DIRECT damage (a hit, a kamikaze,
   * a device: GH-2935, GH-2946) is bounded to the count read before that damage, and a bomblet
   * salvo to the count before its first bomblet, so the round that downed him spares him too.
   * A man downed IN PLACE has no new id: a shell, a salvo, a kamikaze, a device and a strike skip him through `downedSince` (GH-2975), and so does
   * any other splash pass for the men its own pass puts down (a placed charge, `debugSplash`: a soft carrier it destroys, then its rider);
   * the per-tick system loops that still read `count` live meet a fresh `wounded` (no weapon, nothing queued, default columns) and do nothing with
   * it; `destroy`'s passenger loop matches `carriedBy`, which a fresh id never has. Ids are
   * never reused, so every per-id table (`contact`, rng streams) is already at its default.
   *
   * Only a hit through `applyDamage` rolls: a kill that bypasses it -- `debugKill`, or an
   * airborne carrier taking its passengers with it (`destroy`'s `takesAll`) -- rolls no falls
   * by design, and every man in that team dies with it.
   */
  private woundCrossings(target: number, by: number, inPlace: boolean, how: DeathCause, weaponId: string): void {
    const type = this.unitTypes[this.typeIdx[target]];
    const standing = figuresStanding(this.hp[target], type.hp, type.figures);
    const floor = standing > 1 ? standing : 1;
    // GH-859 P1b (Ruling 14): the squad's group, read before `destroy` forgets it, so its last man is called for too.
    const group = this.fmLive ? this.fmGroup[target] : -1;
    while (this.figuresUp[target] > floor) this.fallMan(target, by, false, group);
    if (this.hp[target] > 0) return;
    if (inPlace && this.downInPlace(target, by)) return;
    this.destroy(target, by, how, weaponId);
    if (!inPlace) this.fallMan(target, by, true, group);
  }

  /**
   * One man of `squad` falls. ONE roll on the squad's own stream (invariant 3; chance 0 or
   * ONE draws nothing), then he lives as a new `wounded` entity at the squad's position, or
   * dies. He dies regardless of the roll when his side already has MAX_WOUNDED_PER_SIDE
   * wounded alive, when the sim is at capacity, or when `wounds.type` names no registered
   * `wounded`-role type -- killed, never thrown, so content can never crash a fight.
   * `figuresUp` drops either way. `last`: the squad's final man, already `destroy`ed -- his
   * body (if any) has parent -1, and a failed roll emits nothing beyond that `destroyed`.
   */
  private fallMan(squad: number, by: number, last: boolean, group: number): void {
    const type = this.unitTypes[this.typeIdx[squad]];
    const w = type.wounds;
    if (w === null) return;
    if (this.figuresUp[squad] > 0) this.figuresUp[squad]--;
    const side = this.side[squad];
    const lives = this.rng.chance(squad, w.chance);
    const wt = lives ? this.woundedTypeOf(type) : -1;
    if (wt < 0 || this.woundedAlive[side] >= MAX_WOUNDED_PER_SIDE || this.count >= this.capacity) {
      if (!last) this.pendingEvents.push({ kind: 'manKilled', tick: this.tickCount, entity: squad, by });
      return;
    }
    const id = this.spawn(wt, side, this.posX[squad], this.posY[squad], this.facing[squad]);
    // `spawn` already made him DOWN and counted him on his side (a `wounded`-role body).
    this.woundParent[id] = last ? -1 : squad;
    this.woundBy[id] = by;
    // GH-298 (officers S3, D2): an officer's fallen man is not the officer, and the last man's woundParent is -1, so
    // his origin is kept here for the mission outcome (S7).
    if (this.officerLive && type.isOfficer) this.bornOfOfficer[id] = squad;
    this.bleedTicks[id] = w.bleedTicks;
    this.scars[id] = this.scars[squad];
    this.pendingEvents.push({ kind: 'woundedDown', tick: this.tickCount, entity: id, parent: last ? -1 : squad, by });
    // GH-859 P1b (Ruling 14): the casualty call. `group` is the squad's row (-1 without a formation).
    if (group >= 0) this.fmCasualty(group, id);
  }

  /** The fatal hit on an `in_place` type: on a won roll (and under the side's cap) the unit
   *  itself goes DOWN at 1 hp -- same id, so `civIds` and refuge latches keep it -- and its one
   *  man is no longer standing (`figuresUp` 0, which also zeroes its regen ceiling). False
   *  when it dies instead, and the caller destroys it as today. */
  private downInPlace(id: number, by: number): boolean {
    const type = this.unitTypes[this.typeIdx[id]];
    const w = type.wounds;
    if (w === null) return false;
    const side = this.side[id];
    if (!this.rng.chance(id, w.chance) || this.woundedAlive[side] >= MAX_WOUNDED_PER_SIDE) return false;
    // GH-859 P1a exit: downed in place (behind woundLive, via the type). DEFENSIVE: the only `in_place`
    // type shipped is the civilian, class none, which never joins a group; reachable only by future content.
    if (this.fmLive) this.fmForget(id);
    this.hp[id] = ONE;
    this.figuresUp[id] = 0;
    this.moving[id] = 0;
    this.woundParent[id] = -1;
    this.woundBy[id] = by;
    this.woundState[id] = WOUND_DOWN;
    this.bleedTicks[id] = w.bleedTicks;
    this.woundedAlive[side]++;
    this.pendingEvents.push({ kind: 'woundedDown', tick: this.tickCount, entity: id, parent: -1, by });
    return true;
  }

  /** GH-707: out of the fight -- a unit that is down (any woundState but NONE) or is a
   *  `wounded`-role body. Read only while `woundLive`. */
  private horsDeCombat(t: number): boolean {
    return this.woundState[t] !== WOUND_NONE || this.unitTypes[this.typeIdx[t]].isWounded;
  }

  /**
   * GH-707 Task 4 (D4): every living ground carrier within 1 tile (Euclidean, 1 tile^2) of an
   * evac point of its own side evacuates the wounded it carries. Once a tick, after
   * stepTransport. Nothing without wound content, with no point declared, or with no wounded
   * alive on any side. An air carrier evacuates on lifting instead (stepAirCarriers).
   */
  private stepEvacuation(): void {
    if (!this.woundLive || this.evacCount === 0) return;
    const wa = this.woundedAlive;
    if (wa[0] === 0 && wa[1] === 0 && wa[2] === 0) return;
    for (let c = 0; c < this.count; c++) {
      if (this.alive[c] === 0 || this.passengers[c] === 0) continue;
      if (this.unitTypes[this.typeIdx[c]].isAirCarrier) continue;
      const side = this.side[c];
      for (let k = 0; k < this.evacCount; k++) {
        if (this.evacSide[k] !== side) continue;
        const dSq = distSqFx(fx.sub(this.posX[c], this.evacX[k]), fx.sub(this.posY[c], this.evacY[k]));
        if (dSq > ONE) continue;
        this.evacuateAboard(c);
        break;
      }
    }
  }

  /** GH-707 Task 4: every wounded aboard `car` leaves the fight alive -- `woundEvacuated`
   *  (`side` the rescuing side, `car`'s), `alive` 0 with no `destroyed`, woundState GONE, his
   *  side's wounded count down once. Healthy riders stay aboard. */
  private evacuateAboard(car: number): void {
    for (let i = 0; i < this.count; i++) {
      if (this.carriedBy[i] !== car || this.alive[i] === 0 || !this.horsDeCombat(i)) continue;
      // GH-1946: one of the carrier's own side's squad men (`woundParent` >= 0: never a last man, an enemy or a civilian)
      // is HELD at the field and then rejoins; everyone else leaves alive at once, as ever. Read BEFORE `forgetWounded`.
      const rejoins = EVAC_REJOIN_TICKS > 0 && this.woundParent[i] >= 0 && this.side[i] === this.side[car] && this.side[i] !== 2;
      this.forgetWounded(i);
      // GH-859 P1a exit, DEFENSIVE (cannot fire): `seat` is the only writer of `carriedBy` and it already
      // forgets, and `applyMove` skips a carried unit, so a carried unit is never in a group.
      if (this.fmLive) this.fmForget(i);
      this.carriedBy[i] = -1;
      if (this.passengers[car] > 0) this.passengers[car]--;
      this.alive[i] = 0;
      // Out of the fight ALIVE: `removed` is the flag `alive` alone cannot carry, the one
      // `casualties_pct` and the renderer already read to tell a body taken off the board from
      // a death (removeFromPlay's). Not hashed (see the field), so this moves no pin.
      this.removed[i] = 1;
      this.moving[i] = 0;
      this.fieldRef[i] = -1;
      if (rejoins) {
        // Where he stands (the carrier's tile when he was delivered) is where the squad choice measures from.
        this.woundState[i] = WOUND_ADMITTED;
        this.admittedAt[i] = ADMITTED_AT_FIELD;
        this.woundTimer[i] = EVAC_REJOIN_TICKS;
        continue;
      }
      this.woundState[i] = WOUND_GONE;
      this.pendingEvents.push({ kind: 'woundEvacuated', tick: this.tickCount, entity: i, carrier: car, side: this.side[car] });
    }
    this.refreshSpeedMul(car);
  }

  /** GH-707 Task 6: structure `s`'s parsed `aid` block. Only called on a structure
   *  `aidPostOf` (or the admission that wrote `admittedAt`) already found to have one. */
  private aidOf(s: number): StructureAid {
    const a = this.structureTypes[this.stTypeIdx[s]].aid;
    if (a === null) throw new Error(`structure ${s} is not an aid post`);
    return a;
  }

  /** GH-707 Task 6: is structure `s` an aid post working for `side` -- standing, finished
   *  (field works: a site under construction admits nobody), with an `aid` block, and working
   *  for `side` (`aidSideOf`: owned by it, or a neutral camp that produces for it)? A neutral
   *  structure that produces for nobody is nobody's post. */
  private aidPostOf(s: number, side: number): boolean {
    if (this.stAlive[s] === 0 || this.stProgress[s] !== ONE || this.aidSideOf(s) !== side) return false;
    return this.structureTypes[this.stTypeIdx[s]].aid !== null;
  }

  /** GH-707: the side aid structure `s` works for -- its owner (field works), else, for a NEUTRAL
   *  structure, the side it produces for (a versus room's KDF camp, given an `aid` block by `standMapStructures`: not owned, so not a
   *  target and no field-works fold, yet a drop-off for its own side's wounded). -1 when neither. */
  private aidSideOf(s: number): number {
    const owner = this.stOwner[s];
    return owner !== -1 ? owner : this.stProducesFor[s];
  }

  /** GH-707 Task 6, dispatch: the friendly aid post whose `dispatch_radius` holds medic `m`
   *  (measured to its nearest footprint tile centre), the nearest when several do, ties to the
   *  lowest index; -1 when none. */
  private dispatchPostOf(m: number): number {
    const side = this.side[m];
    let best = -1;
    let bestD = 0;
    for (let s = 0; s < this.structureCount_; s++) {
      if (!this.aidPostOf(s, side)) continue;
      const d = this.structDistSq(s, this.posX[m], this.posY[m]);
      if (d > this.aidOf(s).dispatchRadiusSq) continue;
      if (best >= 0 && d >= bestD) continue;
      best = s;
      bestD = d;
    }
    return best;
  }

  /** `nearestStructTile` into `deliverX`/`deliverY` (scratch) rather than a fresh tuple:
   *  called every tick a medic carries toward a post, so it must not allocate. */
  private nearestStructTileScratch(s: number, px: Fx, py: Fx): void {
    let best = 0x7fffffff;
    let bx = this.stCx[s];
    let by = this.stCy[s];
    const w = this.width;
    for (const t of this.stTiles[s]) {
      const tx = t % w;
      const ty = (t - tx) / w;
      const cx = fx.add(fx.fromInt(tx), HALF);
      const cy = fx.add(fx.fromInt(ty), HALF);
      const d = distSqFx(fx.sub(cx, px), fx.sub(cy, py));
      if (d < best) {
        best = d;
        bx = cx;
        by = cy;
      }
    }
    this.deliverX = bx;
    this.deliverY = by;
  }

  /**
   * GH-707 Task 6, the aid post: once a tick, after stepTransport. Nothing without wound
   * content, and nothing while no structure with an `aid` block was ever added.
   *
   * Treatment first: every ADMITTED patient's `woundTimer` counts down (the crawl's period
   * counter while he was DOWN: he is off the board now, so nothing crawls him, and admission
   * overwrote it). His post fallen, he is lost (`woundLost`, GONE). At 0 he is discharged
   * (`dischargePatient`).
   *
   * Then admission: every living carrier that can carry a wounded (`can_carry` -- an APC never
   * seats one), on the ground (an air carrier only while LANDED), with riders aboard, within
   * `admit_radius` of a friendly aid post (`aidPostOf`; distance to the nearest footprint tile
   * centre), hands every wounded it carries to the nearest such post (`admitAboard`).
   */
  private stepAidPosts(): void {
    if (!this.woundLive || this.aidPosts === 0) return;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      if (this.woundState[i] !== WOUND_ADMITTED) continue;
      const s = this.admittedAt[i];
      if (s < 0) continue; // GH-1946: held at the field, `stepRecovery`'s
      if (this.stAlive[s] === 0) {
        this.woundState[i] = WOUND_GONE;
        this.admittedAt[i] = -1;
        this.woundTimer[i] = 0;
        // Lost, not taken out alive: a casualty again for casualties_pct.
        this.removed[i] = 0;
        this.pendingEvents.push({ kind: 'woundLost', tick: this.tickCount, entity: i, structure: s });
        continue;
      }
      const t = this.woundTimer[i] - 1;
      this.woundTimer[i] = t;
      if (t <= 0) this.dischargePatient(i, s);
    }
    const wa = this.woundedAlive;
    if (wa[0] === 0 && wa[1] === 0 && wa[2] === 0) return;
    for (let c = 0; c < n; c++) {
      if (this.alive[c] === 0 || this.passengers[c] === 0) continue;
      const ct = this.unitTypes[this.typeIdx[c]];
      if (ct.canCarry === null) continue;
      if (ct.isAirCarrier && this.airState[c] !== AIR_LANDED) continue;
      if (this.carriedBy[c] >= 0 || this.tunnelIn[c] >= 0) continue;
      const side = this.side[c];
      let post = -1;
      let postD = 0;
      for (let s = 0; s < this.structureCount_; s++) {
        if (!this.aidPostOf(s, side)) continue;
        const d = this.structDistSq(s, this.posX[c], this.posY[c]);
        if (d > this.aidOf(s).admitRadiusSq) continue;
        if (post >= 0 && d >= postD) continue;
        post = s;
        postD = d;
      }
      if (post >= 0) this.admitAboard(c, post);
    }
  }

  /** GH-707 Task 6: every wounded aboard `car` is admitted at post `s` -- off the board alive
   *  (`alive` 0, `removed` 1, no `destroyed`; his side's wounded count down once, here),
   *  ADMITTED, `admittedAt` s, `woundTimer` the post's `treat_s` (halved, at least one tick,
   *  when a medic had STABILISED him), `woundAdmitted` with the carrier's side. His seat frees.
   *  Healthy riders stay aboard. */
  private admitAboard(car: number, s: number): void {
    const aid = this.aidOf(s);
    const side = this.side[car];
    for (let i = 0; i < this.count; i++) {
      if (this.carriedBy[i] !== car || this.alive[i] === 0 || !this.horsDeCombat(i)) continue;
      let t = aid.treatTicks;
      if (this.woundState[i] === WOUND_STABILISED) {
        t >>= 1;
        if (t < 1) t = 1;
      }
      this.forgetWounded(i);
      // GH-859 P1a exit, DEFENSIVE (cannot fire): `seat` is the only writer of `carriedBy` and it already
      // forgets, and `applyMove` skips a carried unit, so a carried unit is never in a group.
      if (this.fmLive) this.fmForget(i);
      this.carriedBy[i] = -1;
      if (this.passengers[car] > 0) this.passengers[car]--;
      this.alive[i] = 0;
      this.removed[i] = 1;
      this.moving[i] = 0;
      this.fieldRef[i] = -1;
      this.woundState[i] = WOUND_ADMITTED;
      this.admittedAt[i] = s;
      this.woundTimer[i] = t;
      this.pendingEvents.push({ kind: 'woundAdmitted', tick: this.tickCount, entity: i, structure: s, side });
    }
    this.refreshSpeedMul(car);
  }

  /**
   * GH-707 Task 6: patient `i`'s treatment at post `s` is over. A man of the post's own side
   * who fell from a squad (`woundParent` >= 0) rejoins it while it stands below full, else the
   * nearest same-type squad of his side below full (measured from the post; ties to the lowest
   * id), and nobody else's: `rejoinSquad`. Otherwise -- an enemy's or a civilian's man (D5), a
   * squad's last man or a man downed in place (parent -1, ruling 5), or no squad to take him
   * -- he leaves the fight alive: `woundEvacuated`, `carrier` -1, `side` the post's side (`aidSideOf`).
   * GONE either way; he never comes back on the board as an entity.
   */
  private dischargePatient(i: number, s: number): void {
    this.settleWounded(i, this.aidSideOf(s), this.stCx[s], this.stCy[s]);
  }

  /**
   * GH-1946: the field's counterpart of `stepAidPosts`' countdown. Once a tick, after `stepEvacuation`: every man HELD at the
   * field (ADMITTED with `admittedAt` ADMITTED_AT_FIELD) counts `woundTimer` down and at 0 is settled by the post's own rule
   * (`settleWounded`), measured from where he was delivered (his position: nothing moves a man who is off the board).
   * Nothing without wound content, and nothing while the rule is off (`EVAC_REJOIN_TICKS` 0 holds nobody).
   */
  private stepRecovery(): void {
    if (!this.woundLive || EVAC_REJOIN_TICKS <= 0) return;
    for (let i = 0; i < this.count; i++) {
      if (this.woundState[i] !== WOUND_ADMITTED || this.admittedAt[i] !== ADMITTED_AT_FIELD) continue;
      const t = this.woundTimer[i] - 1;
      this.woundTimer[i] = t;
      if (t <= 0) this.settleWounded(i, this.side[i], this.posX[i], this.posY[i]);
    }
  }

  /** The end of a patient's treatment, wherever it was (`dischargePatient`'s body): `side` the side whose post (or whose
   *  field delivery) it was, (x, y) where the squad choice measures from. */
  private settleWounded(i: number, postSide: number, x: Fx, y: Fx): void {
    const side = this.side[i];
    this.woundState[i] = WOUND_GONE;
    this.admittedAt[i] = -1;
    this.woundTimer[i] = 0;
    let squad = -1;
    const p = this.woundParent[i];
    if (side === postSide && side !== 2 && p >= 0) {
      const ti = this.typeIdx[p];
      if (this.canRejoin(p, side, ti)) squad = p;
      else {
        let bestD = 0;
        for (let q = 0; q < this.count; q++) {
          if (!this.canRejoin(q, side, ti)) continue;
          const d = distSqFx(fx.sub(this.posX[q], x), fx.sub(this.posY[q], y));
          if (squad >= 0 && d >= bestD) continue;
          squad = q;
          bestD = d;
        }
      }
    }
    if (squad < 0) {
      this.pendingEvents.push({ kind: 'woundEvacuated', tick: this.tickCount, entity: i, carrier: -1, side: postSide });
      return;
    }
    this.rejoinSquad(squad);
    this.pendingEvents.push({ kind: 'woundRejoined', tick: this.tickCount, entity: i, squad });
  }

  /** GH-707 Task 6: can squad `q` take a man back -- alive, of `side` and type `ti`, not itself
   *  down, and short of men. */
  private canRejoin(q: number, side: number, ti: number): boolean {
    if (this.alive[q] === 0 || this.side[q] !== side || this.typeIdx[q] !== ti) return false;
    if (this.woundState[q] !== WOUND_NONE) return false;
    return this.figuresUp[q] < this.unitTypes[ti].figures;
  }

  /** GH-707 Task 6, "weaker each time": squad `q` stands one man more and gains his
   *  `scarredShare` of hp for the team's `scars` so far, then `scars` + 1. The hp is capped at
   *  the standing men's full shares (`type.hp x figuresUp / figures`), the ceiling a team of
   *  that many men can hold. */
  private rejoinSquad(q: number): void {
    const type = this.unitTypes[this.typeIdx[q]];
    const up = this.figuresUp[q] + 1;
    this.figuresUp[q] = up;
    const gain = scarredShare(scaleDown(type.hp, 1, type.figures), this.scars[q]);
    const cap = scaleDown(type.hp, up, type.figures);
    const hp = fx.add(this.hp[q], gain);
    this.hp[q] = hp > cap ? cap : hp;
    if (this.scars[q] < 255) this.scars[q]++;
  }

  /**
   * GH-707 Task 3, the wounded man: once a tick, before movement. Nothing at all without
   * wound content (`woundLive`), and nothing while no side has a wounded alive.
   *
   * Bleed: a DOWN wounded loses one tick of `bleedTicks` a tick, two while pinned; none while
   * carried or tended (`woundTended`: a friendly medic within MEDIC_TREAT_REACH_SQ, or a
   * friendly carrier inside its own `stabiliseRadiusSq`). STABILISED never bleeds. At zero he
   * dies: `bledOut`, then `destroy` with `by` = the man who downed him (`woundBy`).
   *
   * Crawl: a DOWN wounded, not carried, not tended, lying on cover under WOUND_COVER_STOP,
   * crawls toward `bestCoverTile` -- re-picked every WOUND_CRAWL_PERIOD_TICKS (the first time
   * on his first tick down) into `goalX`/`goalY`, which no order of his can use -- one
   * `stepPerTick` of his OWN type a tick, a straight position step: no flow field, no
   * `moving`. A unit downed in place keeps its own type (a civilian), so it crawls at that
   * type's speed -- acceptable for P1; P2 tunes the content.
   */
  private stepWounded(): void {
    if (!this.woundLive) return;
    const wa = this.woundedAlive;
    if (wa[0] === 0 && wa[1] === 0 && wa[2] === 0) return;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      if (this.alive[i] === 0 || this.woundState[i] !== WOUND_DOWN) continue;
      if (this.carriedBy[i] >= 0 || this.woundTended(i)) continue;
      this.bleedTicks[i] -= this.pinned[i] === 1 ? 2 : 1;
      if (this.bleedTicks[i] <= 0) {
        this.bleedTicks[i] = 0;
        this.pendingEvents.push({ kind: 'bledOut', tick: this.tickCount, entity: i });
        this.destroy(i, this.woundBy[i], 'bleed', '');
        continue;
      }
      this.crawlWounded(i);
    }
  }

  /** GH-707: is DOWN wounded `i` being tended -- a living, free (not carried, not buried, not
   *  down) unit that would rescue him of its own accord (`rescuePriority` >= 0: his own side,
   *  or anyone's when he is a civilian) and is a medic within MEDIC_TREAT_REACH_SQ, or a
   *  carrier within its own `stabiliseRadiusSq`? An enemy medic beside him stops his bleed only
   *  while actually treating him (on a `rescue` order); merely standing there, he does not. */
  private woundTended(i: number): boolean {
    const side = this.side[i];
    const px = this.posX[i];
    const py = this.posY[i];
    for (let t = 0; t < this.count; t++) {
      if (t === i || this.alive[t] === 0) continue;
      const type = this.unitTypes[this.typeIdx[t]];
      if (type.rescue === null && type.stabiliseRadiusSq === 0) continue;
      if (this.carriedBy[t] >= 0 || this.tunnelIn[t] >= 0 || this.woundState[t] !== WOUND_NONE) continue;
      // A medic treating him on an order (an enemy's medic, Task 5) is tending him too.
      if (rescuePriority(this.side[t], side) < 0 && !(this.medState[t] === MED_TREATING && this.medTarget[t] === i)) continue;
      const dSq = distSqFx(fx.sub(this.posX[t], px), fx.sub(this.posY[t], py));
      if (type.rescue !== null && dSq <= MEDIC_TREAT_REACH_SQ) return true;
      if (type.stabiliseRadiusSq > 0 && dSq <= type.stabiliseRadiusSq) return true;
    }
    return false;
  }

  /**
   * GH-707 Task 5, the medic: once a tick, after stepWounded and before movement, for every
   * living free unit with a `rescue` block. Nothing at all without wound content.
   *
   * MED_IDLE: a medic standing still with no fire order, no boarding walk and not parked (a
   * halt, stance or unload parks him: `medTimer` -1) goes to work by himself. Carrying someone
   * (a player order took him off a delivery), he delivers (MED_CARRYING). Otherwise he picks
   * the best wounded within `rescue.radiusSq` (`pickWounded`, D2: friendly, then civilian,
   * never an enemy; nearest, then lowest id) and walks to him (MED_TO_WOUNDED).
   * MED_TO_WOUNDED / MED_TREATING (`medicTend`): within MEDIC_TREAT_REACH_SQ he stops and
   * treats a DOWN man for `rescue.treatTicks` ticks, the last of them stabilising him
   * (`woundStabilised`); a STABILISED man he takes into his own seat when he has one free
   * (MED_CARRYING), else his job is done (MED_IDLE).
   * MED_CARRYING / MED_DELIVERING (`medicDeliver`): to the nearest place that takes a wounded
   * (`deliveryTarget`); none, he holds where he is, still carrying.
   *
   * GH-3158: a DOWN man he has just reached and who lies in view of the enemy he first walks right up to, takes aboard and pulls
   * (MED_DRAGGING, `medicDrag`) to `dragTile`, at the team's drag speed, then put down and treated. Under fire and more than
   * a tile off (`DRAG_FIRE_REACH_SQ`) he does neither: he treats from where he is. A man aboard does
   * not bleed. A pinned medic does not drag, and lets go of a drag.
   *
   * He moves only by the ordinary move machinery (`medicGoTo`: a goal and a pooled flow
   * field), never by a position write; the wounded is never given a goal (his crawl reads his
   * own goalX/goalY). A routed medic drops his job (keeping his passenger) and runs.
   */
  private stepMedics(): void {
    if (!this.woundLive) return;
    for (let m = 0; m < this.count; m++) {
      if (this.alive[m] === 0) continue;
      const r = this.unitTypes[this.typeIdx[m]].rescue;
      if (r === null) continue;
      // GH-3158: a drag is slower than a carry, and any order, rout or delivery can end one by writing `medState`; so a
      // loaded medic's speed is read off his state again here, before anything moves.
      if (this.passengers[m] > 0) this.refreshSpeedMul(m);
      if (this.carriedBy[m] >= 0 || this.tunnelIn[m] >= 0 || this.garrisonedIn[m] >= 0) continue;
      if (this.woundState[m] !== WOUND_NONE) continue;
      let st = this.medState[m];
      if (this.routed[m] === 1 || this.prisoner[m] === 1) {
        if (st !== MED_IDLE) this.medicIdle(m);
        continue;
      }
      if (st === MED_IDLE) {
        if (this.medTimer[m] < 0) continue; // parked by an order
        if (this.moving[m] !== 0 || this.focusTarget[m] >= 0 || this.boardGoal[m] >= 0) continue;
        if (this.passengers[m] > 0) {
          st = MED_CARRYING;
        } else {
          const w = this.pickWounded(m, r.radiusSq);
          if (w < 0) {
            // A medic still out on a call with nothing to do (it was routed when the job ended) goes home. DEFENSIVE: a rout
            // forgets the group first, so only a poked test reaches it today.
            if (this.fmLive && this.fmDuty[m] === FM_DUTY_OUT) this.fmReturnHome(m);
            // GH-1946 (D3): nobody to rescue, so a damaged squad of his side within `tend_radius_tiles` gets him. Never a group member (D8),
            // and only every TEND_PICK_EVERY ticks, staggered by id.
            if (r.tendRadiusSq <= 0 || (this.fmLive && this.fmGroup[m] >= 0) || (this.tickCount + m) % TEND_PICK_EVERY !== 0) continue;
            // A squad this medic gave up walking to is remembered (in his idle `medTarget`) and not picked again until it stops being tendable
            // (healed, gone): an unreachable patient would otherwise be re-picked every 10 ticks, a 600-tick walk each time, for ever.
            if (this.medTarget[m] >= 0 && !this.tendable(m, this.medTarget[m])) this.medTarget[m] = -1;
            const p = this.pickTend(m, r.tendRadiusSq);
            if (p < 0) continue;
            this.medTarget[m] = p;
            this.medTimer[m] = 0;
            st = MED_TENDING;
          } else {
            this.takeWounded(m, w);
            st = MED_TO_WOUNDED;
          }
        }
        this.medState[m] = st;
      }
      if (st === MED_TO_WOUNDED || st === MED_TO_WOUNDED_ORDERED || st === MED_TREATING) this.medicTend(m, r.treatTicks);
      else if (st === MED_DRAGGING) this.medicDrag(m, r.treatTicks);
      else if (st === MED_TENDING || st === MED_TENDING_ORDERED) this.medicTendSquad(m, r.radiusSq);
      else this.medicDeliver(m);
    }
  }

  /** GH-707 Task 5: medic `m` back to MED_IDLE with no target, his walk stopped. Whoever he
   *  carries stays aboard. */
  private medicIdle(m: number): void {
    this.medState[m] = MED_IDLE;
    this.medTarget[m] = -1;
    this.medTimer[m] = 0;
    this.moving[m] = 0;
    this.fieldRef[m] = -1;
    // GH-859 P1b (Ruling 14): a group medic that answered a call and has nothing left to carry goes home. DEFENSIVE: the
    // `routed === 0` clause and the idle-pick fallback in `stepMedics` cannot be met today, because a rout calls `fmForget`
    // first (the medic is no longer OUT by then); they keep a routed medic from walking home should that ever change.
    if (this.fmLive && this.fmDuty[m] === FM_DUTY_OUT && this.routed[m] === 0 && this.passengers[m] === 0) this.fmReturnHome(m);
  }

  /** The writes of an accepted `rescue` (GH-707 Task 5), after the order's exit from any formation: medic `id` leaves a
   *  building, drops every other job and is sent to `w` (stepMedics, later this tick, walks him there: it owns his
   *  movement from now on). GH-859 P1b: a formation's casualty call takes the same rescue with `keepQueue`, which
   *  leaves the waypoints he was marching on (the order itself still drops them). */
  private beginRescue(id: number, w: number, keepQueue: boolean): void {
    if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
    this.focusTarget[id] = -1;
    this.focusLost[id] = 0;
    if (!keepQueue) this.wpCount[id] = 0;
    this.boardGoal[id] = -1;
    this.garrisonGoal[id] = -1;
    this.demolishOrder[id] = -1;
    this.breachOrderEnds(id); // GH-3031
    this.chargeOrder[id] = -1;
    this.chargeTicks[id] = 0;
    this.defuseOrder[id] = -1;
    this.defuseTicks[id] = 0;
    this.moving[id] = 0;
    this.fieldRef[id] = -1;
    this.attackMove[id] = 0;
    this.sweepOrder[id] = 0;
    this.engaging[id] = 0;
    this.stance[id] = 0;
    // `keepQueue` is a formation's casualty call: the sim's own choice, so it may be taken over like any pick.
    this.medState[id] = keepQueue ? MED_TO_WOUNDED : MED_TO_WOUNDED_ORDERED;
    this.medTarget[id] = w;
    this.medTimer[id] = 0;
  }

  /** GH-707 Task 5: may `w` be treated or picked up now -- alive, DOWN or STABILISED, not
   *  aboard anything, on the surface. */
  private rescuable(w: number): boolean {
    if (w < 0 || w >= this.count || this.alive[w] === 0) return false;
    const st = this.woundState[w];
    if (st !== WOUND_DOWN && st !== WOUND_STABILISED) return false;
    return this.carriedBy[w] < 0 && this.tunnelIn[w] < 0;
  }

  /** GH-707 Task 5: does medic `m`'s side know wounded `w` -- its own man always; anyone
   *  else only at IDENTIFIED_AT or better (a civilian side, holding no contacts, knows only
   *  its own). */
  private medicKnows(m: number, w: number): boolean {
    const side = this.side[m];
    if (this.side[w] === side) return true;
    return side <= 1 && this.contact[side * this.capacity + w] >= IDENTIFIED_AT;
  }

  /** GH-707 Task 5: the `rescue` order's gate for one id. */
  private rescueGate(id: number, w: number): boolean {
    if (id < 0 || id >= this.count || this.alive[id] === 0) return false;
    if (this.unitTypes[this.typeIdx[id]].rescue === null) return false;
    if (this.routed[id] === 1 || this.prisoner[id] === 1 || this.carriedBy[id] >= 0 || this.tunnelIn[id] >= 0) return false;
    return this.rescuable(w) && this.medicKnows(id, w);
  }

  /**
   * GH-707 Task 5 (D2): the wounded idle medic `m` goes to of his own accord, or -1. Within
   * `radiusSq` of him, rescuable, known to his side, `rescuePriority` >= 0 (friendly 0, then
   * civilian 1; never an enemy), not already some other medic's job; a STABILISED man only
   * when `m` has a free seat (he has nothing left to do for him otherwise). Best priority,
   * then nearest, then lowest id (the scan order and a strict `<`).
   */
  private pickWounded(m: number, radiusSq: Fx): number {
    const side = this.side[m];
    // Cost guard: nobody he would go to of his own accord is down -- his own side's wounded
    // and civilians (D2: never an enemy's without an order). For a civilian medic both are
    // `woundedAlive[2]`.
    const wa = this.woundedAlive;
    if (wa[side] === 0 && wa[2] === 0) return -1;
    const type = this.unitTypes[this.typeIdx[m]];
    const seat = this.passengers[m] < type.transportSlots;
    const mx = this.posX[m];
    const my = this.posY[m];
    // GH-707 Task 6, dispatch: standing within a friendly aid post's `dispatch_radius`, he also
    // answers for every wounded within that radius of the POST.
    const post = this.aidPosts > 0 ? this.dispatchPostOf(m) : -1;
    const postRSq = post >= 0 ? this.aidOf(post).dispatchRadiusSq : 0;
    let best = -1;
    let bestP = 0;
    let bestD = 0;
    // GH-3158: the best priority among far men skipped only because this is not their tick.
    let deferredP = 3;
    for (let w = 0; w < this.count; w++) {
      if (w === m || !this.rescuable(w)) continue;
      const p = rescuePriority(side, this.side[w]);
      if (p < 0) continue;
      if (this.woundState[w] === WOUND_STABILISED && !seat) continue;
      const d = distSqFx(fx.sub(this.posX[w], mx), fx.sub(this.posY[w], my));
      if (d > radiusSq && (post < 0 || this.structDistSq(post, this.posX[w], this.posY[w]) > postRSq)) continue;
      if (best >= 0 && (p > bestP || (p === bestP && d >= bestD))) continue;
      // GH-3158: a far man is looked at once a second, not every tick, and fetched only where no identified enemy can
      // see him (`tileWatched`, the test a drag's safe tile passes), so a medic does not walk a long way into fire.
      if (d > MEDIC_FAR_SQ && (this.tickCount + m) % MEDIC_FAR_PICK_EVERY !== 0) {
        if (p < deferredP && this.medicKnows(m, w) && !this.claimedByOther(w, m)) deferredP = p;
        continue;
      }
      if (!this.medicKnows(m, w) || this.claimedByOther(w, m)) continue;
      // Nor one with no route to him: the medic would stand at the wall until the man bled out.
      if (d > MEDIC_FAR_SQ && (this.tileWatched(side, this.posX[w] >> 16, this.posY[w] >> 16) || this.walkCostTo(m, w) === FLOW_UNREACHABLE)) continue;
      best = w;
      bestP = p;
      bestD = d;
    }
    // A man who comes first (D2) is never passed over for one who does not just because he is looked at once a second:
    // wait for his tick, at most a second.
    return best >= 0 && deferredP < bestP ? -1 : best;
  }

  /** GH-707 Task 5: is wounded `w` some living medic's job that `m` may not have? GH-3158: `m` may have it when every
   *  holder is a medic of his own side still on his way there of his own accord, `m` is not pinned, and `m`'s walk is
   *  shorter than the holder's by MEDIC_TAKEOVER_COST. A medic who is treating him, and one the player sent, keep him. */
  private claimedByOther(w: number, m: number): boolean {
    let mine = -1;
    for (let o = 0; o < this.count; o++) {
      if (o === m || this.alive[o] === 0 || this.medTarget[o] !== w) continue;
      const st = this.medState[o];
      if (st === MED_TREATING) return true;
      if (st === MED_TO_WOUNDED_ORDERED) return true;
      if (st !== MED_TO_WOUNDED) continue;
      if (this.side[o] !== this.side[m] || this.pinned[m] === 1) return true;
      if (mine < 0) mine = this.walkCostTo(m, w) + MEDIC_TAKEOVER_COST;
      if (mine >= this.walkCostTo(o, w)) return true;
    }
    return false;
  }

  /** What it costs `m` to walk to wounded `w` from where he stands, walls and climbs counted (`FlowField.costAt`), on the
   *  field `medicGoTo` would walk. No route at all reads as a cost no route can reach. */
  private walkCostTo(m: number, w: number): number {
    const domain = this.domainOf(m);
    this.snapOpenTile(this.posX[w] >> 16, this.posY[w] >> 16, this.maskFor(domain));
    const field = this.fields[this.fieldFor(this.snapX, this.snapY, domain)];
    return field.costAt((this.posY[m] >> 16) * this.width + (this.posX[m] >> 16));
  }

  /** GH-3158: wounded `w` becomes medic `m`'s own pick, taken from whoever was still walking to him. The caller sets
   *  `medState`. */
  private takeWounded(m: number, w: number): void {
    this.releaseClaim(w, m);
    this.medTarget[m] = w;
    this.medTimer[m] = 0;
  }

  /** GH-3158: `m` has taken wounded `w` (`claimedByOther` let him): whoever was still walking to him stops. */
  private releaseClaim(w: number, m: number): void {
    for (let o = 0; o < this.count; o++) {
      if (o !== m && this.alive[o] === 1 && this.medTarget[o] === w && this.medState[o] === MED_TO_WOUNDED) this.medicIdle(o);
    }
  }

  /** GH-707 Task 5: one tick of medic `m` going to, then treating, his `medTarget`. */
  private medicTend(m: number, treatTicks: number): void {
    const w = this.medTarget[m];
    // Every tick, not only when the job was taken: a man not his own side's whom his side has
    // lost sight of (below IDENTIFIED_AT) is no longer walked to -- the medic does not track
    // a position nobody can see. His own side's men are always known.
    if (!this.rescuable(w) || !this.medicKnows(m, w)) {
      this.medicIdle(m);
      return;
    }
    const d = distSqFx(fx.sub(this.posX[w], this.posX[m]), fx.sub(this.posY[w], this.posY[m]));
    if (d > MEDIC_TREAT_REACH_SQ) {
      if (this.medState[m] !== MED_TO_WOUNDED_ORDERED) this.medState[m] = MED_TO_WOUNDED;
      this.medTimer[m] = 0;
      this.medicGoTo(m, this.posX[w], this.posY[w]);
      return;
    }
    // GH-3158: out of the fire first. Asked only on the way in (MED_TO_WOUNDED, ordered or not), so a drag that has ended, which leaves
    // him MED_TREATING, does not ask again. A medic who means to drag walks right up before he takes hold.
    // Not under fire from more than a tile off: there he treats from where he is (the lead, 25 Dec 2026). A man he is
    // already treating is not asked again.
    let pull = -1;
    const heldByFire = this.suppression[m] > 0 && d > DRAG_FIRE_REACH_SQ;
    if (!heldByFire && this.woundState[w] === WOUND_DOWN && (this.medState[m] === MED_TO_WOUNDED || this.medState[m] === MED_TO_WOUNDED_ORDERED) && this.pinned[m] === 0 && this.canSeat(m, w)) {
      // The tiles are judged from where he will take hold: beside the man when he is there or can walk there.
      const walk = d > DRAG_HOLD_REACH_SQ && this.canWalkUp(m, w);
      pull = this.dragTile(m, w, walk || d <= DRAG_HOLD_REACH_SQ ? w : m);
      if (pull >= 0 && walk) {
        this.medTimer[m]++;
        this.walkStraightTo(m, this.posX[w], this.posY[w]);
        return;
      }
    }
    // In reach: he stops where he is and works.
    this.moving[m] = 0;
    this.fieldRef[m] = -1;
    if (!this.fmOnCall(m)) this.wpCount[m] = 0;
    // Whatever order brought him here is over, or `stepSweep` would take him, standing, for an arrived sweeper and walk
    // him at the enemy, dragging or carrying the man.
    this.attackMove[m] = 0;
    this.sweepOrder[m] = 0;
    this.engaging[m] = 0;
    if (this.woundState[w] === WOUND_DOWN) {
      if (pull >= 0) {
        this.startDrag(m, w, pull);
        return;
      }
      if (this.medState[m] !== MED_TREATING) {
        this.medState[m] = MED_TREATING;
        this.medTimer[m] = treatTicks;
      }
      const t = this.medTimer[m] - 1;
      this.medTimer[m] = t;
      if (t > 0) return;
      this.woundState[w] = WOUND_STABILISED;
      this.pendingEvents.push({ kind: 'woundStabilised', tick: this.tickCount, entity: w, medic: m });
    }
    this.medTimer[m] = 0;
    if (this.canSeat(m, w)) {
      this.seat(m, w);
      this.posX[w] = this.posX[m];
      this.posY[w] = this.posY[m];
      this.facing[w] = this.facing[m];
      this.medState[m] = MED_CARRYING;
      return;
    }
    this.medicIdle(m); // treat-only (no seat), or his seats are full: done with him
  }

  /** GH-3158: may medic `m` go nearer than the treat reach to wounded `w`? Only in a straight line, so only when every
   *  tile of the rectangle the two stand in is open to him (at most 3x3, as he is within the reach), and not for longer
   *  than DRAG_WALK_UP_TICKS. A route round a wall would take him back out of the reach, and the man would bleed. */
  private canWalkUp(m: number, w: number): boolean {
    if (this.medTimer[m] >= DRAG_WALK_UP_TICKS) return false;
    return this.openRect(this.maskFor(this.domainOf(m)), this.posX[m] >> 16, this.posY[m] >> 16, this.posX[w] >> 16, this.posY[w] >> 16);
  }

  /** GH-3158: is every tile of the rectangle with corners (ax, ay) and (bx, by) open in `mask`? If so the straight line
   *  between any two of its tiles is walkable. */
  private openRect(mask: Uint8Array, ax: number, ay: number, bx: number, by: number): boolean {
    for (let y = ay < by ? ay : by; y <= (ay > by ? ay : by); y++) {
      for (let x = ax < bx ? ax : bx; x <= (ax > bx ? ax : bx); x++) {
        if (mask[y * this.width + x] !== 0) return false;
      }
    }
    return true;
  }

  /** GH-3158: the walk up's step: straight at (x, y) with no flow field (`canWalkUp` has checked the ground). */
  private walkStraightTo(m: number, x: Fx, y: Fx): void {
    if (!this.fmOnCall(m)) this.wpCount[m] = 0;
    this.goalX[m] = x;
    this.goalY[m] = y;
    this.fieldRef[m] = -1;
    this.moving[m] = 1;
    this.attackMove[m] = 0;
    this.sweepOrder[m] = 0;
    this.engaging[m] = 0;
  }

  /** GH-3158: where medic `m` should pull wounded `w` before treating him: the tile index of the nearest open tile within
   *  DRAG_RADIUS_TILES that no identified enemy can see, else of the nearest with DRAG_COVER_MIN cover; -1 to treat him
   *  where he lies (his own tile already passes, or nothing does). The pull is a short straight walk: a tile counts only
   *  when it is also within DRAG_RADIUS_TILES of the tile `from` stands on (the man's, where the medic will take hold
   *  beside him; else the medic's own) with open ground between (`openRect`), so a tile behind a wall is never reached by
   *  the long way round. Nearest first by squared tile distance, ties in scan order.
   *  Asked each tick of the walk up (at most DRAG_WALK_UP_TICKS of them). */
  private dragTile(m: number, w: number, from: number): number {
    const side = this.side[m];
    const mask = this.maskFor(this.domainOf(m));
    const ox = this.posX[w] >> 16;
    const oy = this.posY[w] >> 16;
    const own = oy * this.width + ox;
    const fromX = this.posX[from] >> 16;
    const fromY = this.posY[from] >> 16;
    let covered = -1;
    for (let d = 0; d <= DRAG_RADIUS_TILES * DRAG_RADIUS_TILES; d++) {
      for (let dy = -DRAG_RADIUS_TILES; dy <= DRAG_RADIUS_TILES; dy++) {
        for (let dx = -DRAG_RADIUS_TILES; dx <= DRAG_RADIUS_TILES; dx++) {
          if (dx * dx + dy * dy !== d) continue;
          const x = ox + dx;
          const y = oy + dy;
          if (x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
          const t = y * this.width + x;
          if (t !== own && ((x - fromX) * (x - fromX) + (y - fromY) * (y - fromY) > DRAG_RADIUS_TILES * DRAG_RADIUS_TILES || !this.openRect(mask, fromX, fromY, x, y))) continue;
          if (!this.tileWatched(side, x, y)) return t === own ? -1 : t;
          if (covered < 0 && this.cover[t] >= DRAG_COVER_MIN) covered = t;
        }
      }
    }
    return covered === own ? -1 : covered;
  }

  /** GH-3158: can an enemy that `side` has IDENTIFIED see and shoot into tile (tx, ty)? Living, not down, not aboard or
   *  underground, able to fire, with a direct-fire ground weapon in reach and a clear line from where it fires (the
   *  window, for a garrison). Indirect weapons need no sight and are not counted. */
  private tileWatched(side: number, tx: number, ty: number): boolean {
    if (side > 1) return false; // `contact` has two rows: a civilian side has identified nobody (as `medicKnows`)
    const cx = fx.add(fx.fromInt(tx), HALF);
    const cy = fx.add(fx.fromInt(ty), HALF);
    for (let e = 0; e < this.count; e++) {
      if (this.alive[e] === 0 || this.side[e] === side || this.side[e] > 1) continue;
      if (this.contact[side * this.capacity + e] < IDENTIFIED_AT) continue;
      if (this.carriedBy[e] >= 0 || this.tunnelIn[e] >= 0 || this.woundState[e] !== WOUND_NONE || this.firepowerKilled[e] === 1) continue;
      if (this.prisoner[e] === 1) continue; // GH-18 x GH-3158 (save epoch 11): a prisoner does not fire, so he watches nothing
      const weapons = this.unitTypes[this.typeIdx[e]].weapons;
      for (let k = 0; k < weapons.length; k++) {
        const w = weapons[k];
        if (w.isIndirect || !w.canTargetGround) continue;
        if (this.garrisonedIn[e] >= 0 && !w.firesFromBuilding) continue;
        this.eyePoint(e, cx, cy);
        const px = this.eyeX;
        const py = this.eyeY;
        if (distSqFx(fx.sub(cx, px), fx.sub(cy, py)) > this.reachSq(e, w)) continue;
        if (this.losRay(px >> 16, py >> 16, tx, ty, this.eyeLift(e), 0) >= 0) return true;
      }
    }
    return false;
  }

  /** GH-3158: medic `m` takes wounded `w` by the shoulders where he lies (up to the 2 tiles he works at), to set off
   *  for tile `t` once he has knelt. The man is aboard as a carried man is, so he does not bleed and cannot be picked up twice. */
  private startDrag(m: number, w: number, t: number): void {
    this.medState[m] = MED_DRAGGING; // before `seat`, which reads it for his speed
    this.medTimer[m] = 0;
    this.seat(m, w);
    this.posX[w] = this.posX[m];
    this.posY[w] = this.posY[m];
    this.facing[w] = this.facing[m];
    const x = t % this.width;
    const y = (t - x) / this.width;
    // Where he will drag to. He does not set off until he has knelt (`medicDrag`); `medicTend` has already stopped him.
    this.goalX[m] = fx.add(fx.fromInt(x), HALF);
    this.goalY[m] = fx.add(fx.fromInt(y), HALF);
  }

  /** GH-3158: one tick of a drag. He first stands DRAG_KNEEL_TICKS where he took hold. It ends on arrival, on a pin (he lets go and treats there) or after DRAG_MAX_TICKS:
   *  the man is put down at the medic's feet and treated. A man no longer aboard (delivered on the way past an aid post
   *  or an evacuation point) ends the job. */
  private medicDrag(m: number, treatTicks: number): void {
    const w = this.medTarget[m];
    if (w < 0 || this.alive[w] === 0 || this.carriedBy[w] !== m) {
      this.medicIdle(m);
      return;
    }
    const t = this.medTimer[m] + 1;
    this.medTimer[m] = t;
    if (t < DRAG_KNEEL_TICKS && this.pinned[m] === 0) return;
    // At the tile's centre, the point `tileWatched` judged: its near edge can still be in a weapon's reach. `stepMovement`
    // puts him exactly on the goal when he arrives.
    const arrived = this.posX[m] === this.goalX[m] && this.posY[m] === this.goalY[m];
    if (!arrived && this.pinned[m] === 0 && t < DRAG_MAX_TICKS) {
      this.medicGoTo(m, this.goalX[m], this.goalY[m]);
      return;
    }
    this.moving[m] = 0;
    this.fieldRef[m] = -1;
    this.medState[m] = MED_TREATING;
    this.medTimer[m] = treatTicks;
    this.disembark(w, false);
    this.posX[w] = this.posX[m];
    this.posY[w] = this.posY[m];
  }

  /** GH-1946: the hp a squad can be healed up to: its type's hp, less the share of every man it has lost (the ceiling `stepUpkeep`'s regen and
   *  a medic's aura both stop at, `heal_cap` 1.0). */
  private tendCeiling(p: number): Fx {
    const type = this.unitTypes[this.typeIdx[p]];
    const up = this.figuresUp[p];
    return this.woundLive && up < type.figures ? scaleDown(type.hp, up, type.figures) : type.hp;
  }

  /** GH-1946: may medic `m` tend squad `p` now -- a living friendly FOOT unit that is not a wounded or down, not carried, garrisoned or underground, and
   *  below its ceiling. (Not a quiet-ness test: an ordered tend ignores a recent hit.) */
  private tendable(m: number, p: number): boolean {
    if (p < 0 || p >= this.count || p === m || this.alive[p] === 0 || this.side[p] !== this.side[m]) return false;
    if (this.woundState[p] !== WOUND_NONE || this.carriedBy[p] >= 0 || this.garrisonedIn[p] >= 0 || this.tunnelIn[p] >= 0) return false;
    const t = this.unitTypes[this.typeIdx[p]];
    if (t.isWounded || t.isAir || t.moveDomain !== DOMAIN_FOOT || t.swarm !== null) return false;
    return this.hp[p] < this.tendCeiling(p);
  }

  /** GH-1946: the `tend` order's gate for one id: a medic with the job in its data, free of passengers, not routed, aboard nothing. */
  private tendGate(id: number, p: number): boolean {
    if (id < 0 || id >= this.count || this.alive[id] === 0) return false;
    const r = this.unitTypes[this.typeIdx[id]].rescue;
    if (r === null || r.tendRadiusSq <= 0) return false;
    if (this.routed[id] === 1 || this.prisoner[id] === 1 || this.carriedBy[id] >= 0 || this.tunnelIn[id] >= 0 || this.passengers[id] > 0) return false;
    return this.tendable(id, p);
  }

  /** GH-1946: the app's read of the `tend` gate, so the click and the sim's refusal cannot drift (as `canRescue`). Read-only. */
  canTend(id: number, target: number): boolean {
    return this.tendGate(id, target);
  }

  /** GH-1946: is squad `p` some other living medic's tend job? */
  private tendClaimedByOther(p: number, m: number): boolean {
    for (let o = 0; o < this.count; o++) {
      if (o === m || this.alive[o] === 0 || this.medTarget[o] !== p) continue;
      const st = this.medState[o];
      if (st === MED_TENDING || st === MED_TENDING_ORDERED) return true;
    }
    return false;
  }

  /**
   * GH-1946 (D3): the damaged squad an idle medic walks to of his own accord, or -1. Within `radiusSq` of him, `tendable`, quiet for TEND_QUIET_TICKS
   * (D7: nobody walks into fire for a headache), not another medic's job. Lowest `hp / ceiling` first (Q16.16 `fx.div`, never a float), then nearest,
   * then lowest id (the scan order and a strict `<`). No RNG.
   */
  private pickTend(m: number, radiusSq: Fx): number {
    const mx = this.posX[m];
    const my = this.posY[m];
    let best = -1;
    let bestR = 0;
    let bestD = 0;
    for (let p = 0; p < this.count; p++) {
      if (!this.tendable(m, p)) continue;
      if (this.tickCount - this.lastDamagedTick[p] < TEND_QUIET_TICKS) continue;
      const d = distSqFx(fx.sub(this.posX[p], mx), fx.sub(this.posY[p], my));
      if (d > radiusSq) continue;
      if (p === this.medTarget[m]) continue; // the one he gave up on
      const ratio = fx.div(this.hp[p], this.tendCeiling(p));
      if (best >= 0 && (ratio > bestR || (ratio === bestR && d >= bestD))) continue;
      if (this.tendClaimedByOther(p, m)) continue;
      best = p;
      bestR = ratio;
      bestD = d;
    }
    return best;
  }

  /**
   * GH-1946: one tick of medic `m` going to, then standing beside, his `medTarget` squad. Rescue wins: an AUTOMATIC tend is dropped the moment a
   * wounded man is pickable; an ORDERED one is not. A patient that is healed, gone, down or taken aboard ends it. On the way an automatic tend gives
   * up after TEND_WALK_GIVE_UP_TICKS and when the patient is hit (D7). In reach (TEND_STAND_SQ) he stops and stays: stationary, so his aura heals.
   * He moves only by `medicGoTo`, never a position write.
   */
  private medicTendSquad(m: number, radiusSq: Fx): void {
    const p = this.medTarget[m];
    const ordered = this.medState[m] === MED_TENDING_ORDERED;
    if (!this.tendable(m, p) || this.passengers[m] > 0) {
      this.medicIdle(m);
      return;
    }
    if (!ordered) {
      const w = this.pickWounded(m, radiusSq);
      if (w >= 0) {
        this.medicIdle(m);
        // GH-3158: take him now. A far man is looked at once a second, so the next tick's idle pick would miss him, or
        // defer a near one to him, and he would tend again for as long as the squad mends.
        this.takeWounded(m, w);
        this.medState[m] = MED_TO_WOUNDED;
        return;
      }
    }
    const d = distSqFx(fx.sub(this.posX[p], this.posX[m]), fx.sub(this.posY[p], this.posY[m]));
    if (d > TEND_STAND_SQ) {
      if (!ordered) {
        if (this.tickCount - this.lastDamagedTick[p] < TEND_QUIET_TICKS || ++this.medTimer[m] > TEND_WALK_GIVE_UP_TICKS) {
          const gaveUp = this.tickCount - this.lastDamagedTick[p] >= TEND_QUIET_TICKS; // a walk that ran out, not a hit
          this.medicIdle(m);
          if (gaveUp) this.medTarget[m] = p; // remembered: see stepMedics' idle branch
          return;
        }
      }
      this.medicGoTo(m, this.posX[p], this.posY[p]);
      return;
    }
    // In reach: he stops where he is and stays, so the aura applies.
    this.moving[m] = 0;
    this.fieldRef[m] = -1;
    if (!this.fmOnCall(m)) this.wpCount[m] = 0;
    this.medTimer[m] = 0;
  }

  /** GH-707 Task 5: one tick of medic `m` carrying -- to `deliveryTarget`, or holding. */
  private medicDeliver(m: number): void {
    if (this.passengers[m] === 0) {
      // Delivered (handed over, evacuated) or put down: the job is over.
      this.medicIdle(m);
      return;
    }
    const kind = this.deliveryTarget(m);
    if (kind === DELIVER_NONE) {
      if (this.medState[m] === MED_DELIVERING) {
        this.moving[m] = 0;
        this.fieldRef[m] = -1;
      }
      this.medState[m] = MED_CARRYING;
      this.treatAboard(m);
      return;
    }
    this.medState[m] = MED_DELIVERING;
    if (kind === DELIVER_CARRIER) {
      const c = this.deliverId;
      const d = distSqFx(fx.sub(this.posX[c], this.posX[m]), fx.sub(this.posY[c], this.posY[m]));
      if (d <= LOAD_RANGE_SQ) {
        for (let i = 0; i < this.count; i++) {
          if (this.carriedBy[i] === m && this.alive[i] === 1) this.transferSeat(m, c, i);
        }
        if (this.passengers[m] === 0) {
          this.medicIdle(m);
          return;
        }
      }
    }
    // DELIVER_EVAC: stepEvacuation takes his wounded once he stands within a tile of the point;
    // DELIVER_AID: stepAidPosts admits them once he stands within the post's admit_radius.
    this.medicGoTo(m, this.deliverX, this.deliverY);
  }

  /** GH-3158: a drag cut short by an order or a rout leaves a DOWN man aboard. With nowhere to take him the medic treats
   *  him where he holds, still aboard, over the usual treatment time; nothing else ever would. */
  private treatAboard(m: number): void {
    const treatTicks = this.unitTypes[this.typeIdx[m]].rescue?.treatTicks ?? 0;
    for (let w = 0; w < this.count; w++) {
      if (this.carriedBy[w] !== m || this.alive[w] === 0 || this.woundState[w] !== WOUND_DOWN) continue;
      const t = this.medTimer[m] + 1;
      this.medTimer[m] = t;
      if (t < treatTicks) return;
      this.medTimer[m] = 0;
      this.woundState[w] = WOUND_STABILISED;
      this.pendingEvents.push({ kind: 'woundStabilised', tick: this.tickCount, entity: w, medic: m });
      return;
    }
  }

  /**
   * GH-707 Task 5: where carrying medic `m` takes his wounded -- the nearest (strict `<`, so
   * ties go to the earlier candidate in scan order) of: a living friendly carrier, not itself a
   * medic, that would seat a wounded now (`canSeat`'s own rule: `can_carry` listing
   * `wounded`, a free seat, and an air carrier only while LANDED), handed over within
   * LOAD_RANGE_SQ; or one of his side's evac points. Writes `deliverId`/`deliverX`/`deliverY`
   * (scratch, never hashed) and returns the kind, DELIVER_NONE when there is nowhere.
   *
   * Task 6: a friendly, complete aid structure (`aidPostOf`) is one more candidate kind,
   * scanned FIRST, so a tie goes to the post; stepAidPosts admits on arrival.
   */
  private deliveryTarget(m: number): number {
    const side = this.side[m];
    const mx = this.posX[m];
    const my = this.posY[m];
    let rider = -1;
    for (let i = 0; i < this.count; i++) {
      if (this.carriedBy[i] === m && this.alive[i] === 1) {
        rider = i;
        break;
      }
    }
    let kind = DELIVER_NONE;
    let bestD = 0;
    // GH-707 Task 6: a friendly aid post, first in scan order (a tie goes to it), measured to
    // its nearest footprint tile centre (structDistSq, as every structure distance is); he
    // walks to that tile and medicGoTo snaps the goal onto open ground beside it.
    if (rider >= 0 && this.aidPosts > 0) {
      for (let s = 0; s < this.structureCount_; s++) {
        if (!this.aidPostOf(s, side)) continue;
        const d = this.structDistSq(s, mx, my);
        if (kind !== DELIVER_NONE && d >= bestD) continue;
        kind = DELIVER_AID;
        bestD = d;
        this.deliverId = s;
        this.nearestStructTileScratch(s, mx, my);
      }
    }
    if (rider >= 0) {
      for (let c = 0; c < this.count; c++) {
        if (c === m || this.alive[c] === 0 || this.side[c] !== side) continue;
        const ct = this.unitTypes[this.typeIdx[c]];
        if (ct.canCarry === null || ct.rescue !== null || ct.transportSlots === 0) continue;
        const d = distSqFx(fx.sub(this.posX[c], mx), fx.sub(this.posY[c], my));
        if (kind !== DELIVER_NONE && d >= bestD) continue;
        // canSeat refuses a rider already aboard something; ask as transferSeat does.
        this.carriedBy[rider] = -1;
        const ok = this.canSeat(c, rider);
        this.carriedBy[rider] = m;
        if (!ok) continue;
        kind = DELIVER_CARRIER;
        bestD = d;
        this.deliverId = c;
        this.deliverX = this.posX[c];
        this.deliverY = this.posY[c];
      }
    }
    for (let k = 0; k < this.evacCount; k++) {
      if (this.evacSide[k] !== side) continue;
      const d = distSqFx(fx.sub(this.evacX[k], mx), fx.sub(this.evacY[k], my));
      if (kind !== DELIVER_NONE && d >= bestD) continue;
      kind = DELIVER_EVAC;
      bestD = d;
      this.deliverId = k;
      this.deliverX = this.evacX[k];
      this.deliverY = this.evacY[k];
    }
    return kind;
  }

  /**
   * GH-707 Task 5: walk medic `m` toward (x, y) by the ordinary machinery -- a goal and a
   * pooled flow field on his own domain, the goal snapped to ground he can stand on (the
   * exact point when its tile is open, the open tile's centre otherwise: stepFocus's rule).
   * A no-op while he is already walking to that tile, so a chase costs one field per tile the
   * goal crosses, not one per tick. Allocation-free.
   */
  private medicGoTo(m: number, x: Fx, y: Fx): void {
    const domain = this.domainOf(m);
    let gx = x;
    let gy = y;
    let gtx = x >> 16;
    let gty = y >> 16;
    if (!this.unitTypes[this.typeIdx[m]].isAir) {
      this.snapOpenTile(gtx, gty, this.maskFor(domain));
      if (this.snapX !== gtx || this.snapY !== gty) {
        gtx = this.snapX;
        gty = this.snapY;
        gx = fx.add(fx.fromInt(gtx), HALF);
        gy = fx.add(fx.fromInt(gty), HALF);
      }
    }
    if (this.moving[m] === 1 && this.fieldRef[m] >= 0 && this.goalX[m] >> 16 === gtx && this.goalY[m] >> 16 === gty) return;
    if (!this.fmOnCall(m)) this.wpCount[m] = 0;
    this.goalX[m] = gx;
    this.goalY[m] = gy;
    this.fieldRef[m] = this.fieldFor(gtx, gty, domain);
    this.moving[m] = 1;
    this.attackMove[m] = 0;
    this.sweepOrder[m] = 0;
    this.engaging[m] = 0;
  }

  /** GH-859 P1b: whether `m` is a formation member away on a call. Its queue is the march it will rejoin, which the
   *  medic's own walking (`medicGoTo`, `medicTend`) must not drop. Always false without a formation. */
  private fmOnCall(m: number): boolean {
    return this.fmLive && this.fmDuty[m] === FM_DUTY_OUT;
  }

  /** GH-707: one tick of DOWN wounded `i`'s crawl to cover (see stepWounded). */
  private crawlWounded(i: number): void {
    const w = this.width;
    const px = this.posX[i];
    const py = this.posY[i];
    const tx = px >> 16;
    const ty = py >> 16;
    if (this.cover[ty * w + tx] >= WOUND_COVER_STOP) return;
    if (this.woundTimer[i] > 0) {
      this.woundTimer[i]--;
    } else {
      this.woundTimer[i] = WOUND_CRAWL_PERIOD_TICKS - 1;
      const best = bestCoverTile(this.cover, this.blocked, w, this.height, tx, ty);
      if (best === ty * w + tx) {
        this.goalX[i] = px;
        this.goalY[i] = py;
      } else {
        this.goalX[i] = fx.add(fx.fromInt(best % w), HALF);
        this.goalY[i] = fx.add(fx.fromInt((best - (best % w)) / w), HALF);
      }
    }
    const dx = fx.sub(this.goalX[i], px);
    const dy = fx.sub(this.goalY[i], py);
    if (dx === 0 && dy === 0) return;
    const step = this.unitTypes[this.typeIdx[i]].stepPerTick;
    if (step <= 0) return;
    // The goal is at most WOUND_CRAWL_SCAN tiles off, so dx^2 + dy^2 stays far inside Fx.
    const dist = fx.sqrt(fx.add(fx.mul(dx, dx), fx.mul(dy, dy)));
    let nx: Fx;
    let ny: Fx;
    if (dist <= step) {
      nx = this.goalX[i];
      ny = this.goalY[i];
    } else {
      nx = fx.add(px, fx.div(fx.mul(dx, step), dist));
      ny = fx.add(py, fx.div(fx.mul(dy, step), dist));
    }
    // bestCoverTile never picks a blocked tile, nor one whose straight line from the START
    // tile's centre crosses a blocked tile. But he is rarely on that centre (he lies where his
    // squad stood, and he re-picks mid-crawl), and from off-centre a line to a diagonal
    // neighbour can cut the corner tile beside it: that step is refused here rather than slid
    // along, and he lies still (wounded.test.ts, "an off-centre diagonal crawl").
    if (this.blocked[(ny >> 16) * w + (nx >> 16)] !== 0) return;
    this.posX[i] = nx;
    this.posY[i] = ny;
  }

  /** `type.wounds.type` as a unit-type index, resolved at the first fall and cached on the
   *  type (each Sim builds its own UnitType objects). -1, uncached, while no registered type
   *  of role `wounded` carries that id -- the man then dies (`fallMan`). */
  private woundedTypeOf(type: UnitType): number {
    if (type.woundedTypeIdx >= 0) return type.woundedTypeIdx;
    const w = type.wounds;
    if (w === null) return -1;
    for (let t = 0; t < this.unitTypes.length; t++) {
      const u = this.unitTypes[t];
      if (u.id === w.typeId && u.isWounded) {
        type.woundedTypeIdx = t;
        return t;
      }
    }
    return -1;
  }

  /** coverProtects: fire arriving from outside is muffled by entrenchment;
   *  a penetration's crew shock (crew_shaken) is not.
   *  srcSide/srcX/srcY: who it came from and where, for `startRout`. -1 means
   *  no source (a shock from inside: crew shaken, a bail-out, a test hook),
   *  and leaves the last recorded source in place. */
  private applySuppression(
    target: number,
    amount: Fx,
    coverProtects = true,
    srcSide = -1,
    srcX: Fx = 0,
    srcY: Fx = 0,
    coverIgnore: Fx = 0,
  ): void {
    // You cannot pin someone who is underground. Without this, a mortar
    // barrage over a trail routs the occupants and the counter-unit is
    // decorative.
    if (this.tunnelIn[target] >= 0) return;
    // GH-18: a prisoner cannot be pinned or routed again. His suppression only decays; every reader asks `prisoner`.
    if (this.prisoner[target] === 1) return;
    // E6 (GH-274, spec 3.2): a swarm cannot be pinned or routed. Nothing accumulates, so the
    // pin test in stepUpkeep never fires and the rout clause behind it never runs; a dive is
    // an ordinary fire and stays open to it however hard it is shot at. (`suppression_resistance`
    // alone only halves the amount.) Early, before the source is recorded: nothing to run from.
    const type = this.unitTypes[this.typeIdx[target]];
    if (type.swarm !== null) return;
    // Only HOSTILE fire is a direction to run from. A unit shaken by its own
    // side's splash would otherwise flee toward the enemy: the GH-291
    // emulation found a playtest gun_truck whose "source" was its own flank.
    if (srcSide >= 0 && srcSide !== this.side[target]) {
      // GH-18: hostile fire landed (a near miss counts): the quiet clock restarts. Only while surrender is live.
      if (this.surrenderLive) this.lastHostileTick[target] = this.tickCount;
      this.suppFromX[target] = srcX;
      this.suppFromY[target] = srcY;
      this.suppFromSet[target] = 1;
      // GH-859 P1a: a ring that is fired on springs, found out. Hostile fire only: a friendly splash
      // is not the enemy.
      if (this.fmLive) this.fmPend(target, srcX, srcY);
    }
    let a = fx.mul(amount, type.suppResFactor);
    const vet = this.veterancy[target];
    if (vet > 0) a = fx.mul(a, fx.sub(ONE, vet * VET_SUPP_BONUS));
    // GH-298 (officers S5): an assault order's window takes less, after veterancy and before cover.
    if (this.officerLive && this.assaultUntil[target] > this.tickCount) {
      const order = this.assaultOrder();
      if (order !== null) a = fx.mul(a, order.suppTakenMult);
    }
    if (coverProtects) {
      // A man inside a building fights with the building's cover, not the
      // cover of the tile under its centroid -- which is a building tile, 0
      // (B1, GH-280: every near miss on a 2x2 house pinned its garrison).
      const gIn = this.garrisonedIn[target];
      const tileCov = this.cover[(this.posY[target] >> 16) * this.width + (this.posX[target] >> 16)];
      // GH-298 (officers S5): a dug-in man reads his scrape (`dugCover`); a garrison never digs.
      const cov =
        gIn >= 0
          ? this.structureTypes[this.stTypeIdx[gIn]].garrisonCover
          : this.officerLive
            ? this.dugCover(target, tileCov)
            : tileCov;
      let mod = COVER_SUPP[cov];
      // A round that ignores part of the cover bonus (GH-709 unit 9) closes
      // that fraction of the gap to the open ground -- on a TILE only: a
      // building's own cover is the building, and the grenadier does not
      // reach into a house (lead ruling Q7).
      if (coverIgnore > 0 && gIn < 0) mod = fx.add(mod, fx.mul(fx.sub(ONE, mod), coverIgnore));
      a = fx.mul(a, mod);
    }
    const s = fx.add(this.suppression[target], a);
    this.suppression[target] = fx.min(s, SUPP_CAP);
  }

  // ------------------------------------------------- structures: the systems

  /** Squared distance from a point to the nearest tile centre of a structure. */
  /**
   * Cover from a low wall the target is fighting from behind, or 0.
   *
   * Anchored on the target and on the shooter's side of him, which is what
   * "behind a wall" means and what makes it symmetric: the defender hugging the
   * inside of his compound and the attacker hugging the outside both benefit,
   * and neither gets anything from a fence sitting halfway down a long shot.
   * Counting any low structure on the ray instead would protect both parties in
   * an exchange forty tiles apart across a fence in the middle of it.
   *
   * Three tile lookups at worst: the two orthogonal neighbours toward the
   * shooter, and the diagonal between them.
   */
  private parapetCover(tx: Fx, ty: Fx, px: Fx, py: Fx): number {
    const ux = tx >> 16;
    const uy = ty >> 16;
    const sx = px > tx ? 1 : px < tx ? -1 : 0;
    const sy = py > ty ? 1 : py < ty ? -1 : 0;
    let best = 0;
    for (let k = 0; k < 3; k++) {
      // (sx,0), (0,sy), (sx,sy) — skipping the degenerate ones when the shooter
      // is square on an axis, where sx or sy is 0 and the tile is the target's.
      const dx = k === 1 ? 0 : sx;
      const dy = k === 0 ? 0 : sy;
      if (dx === 0 && dy === 0) continue;
      const nx = ux + dx;
      const ny = uy + dy;
      if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) continue;
      const t = ny * this.width + nx;
      // GH-66 (S1): a wheeled barrier's tile is not in `blocked`, but it gives the same directional cover a sandbag wall does.
      if (this.blocked[t] === 0 && !(this.barrierLive && this.barrierWheel[t] !== 0)) continue;
      const s = this.structureOfTile[t];
      if (s < 0 || this.stAlive[s] === 0) continue;
      const type = this.structureTypes[this.stTypeIdx[s]];
      if (!type.lowProfile) continue;
      if (type.standingCover > best) best = type.standingCover;
    }
    return best;
  }

  /** Scratch written by `eyePoint` and read straight after it: the hot loops
   *  allocate nothing (the `presentedArc` idiom). Never hashed. */
  private eyeX: Fx = 0;
  private eyeY: Fx = 0;

  /**
   * Where unit `i` looks and shoots from toward (tx, ty) (G1, B6; lead
   * ruling 2026-10-14). In the open: where it stands. Garrisoned: the centre
   * of its building's footprint tile nearest (tx, ty) -- the window on that
   * side. Its POSITION stays the centroid (where it is drawn, and where a
   * near miss is measured to); only range, sight and the line of fire start
   * at the window. Ties go to the first tile in footprint order. A footprint
   * tile is always inside the building, so a centroid that falls on open
   * ground (two khan_rafid_3 shanties) no longer blinds the men inside.
   */
  private eyePoint(i: number, tx: Fx, ty: Fx): void {
    const s = this.garrisonedIn[i];
    if (s < 0) {
      this.eyeX = this.posX[i];
      this.eyeY = this.posY[i];
      return;
    }
    let best = 0x7fffffff;
    let bx = this.stCx[s];
    let by = this.stCy[s];
    const w = this.width;
    for (const t of this.stTiles[s]) {
      const x = t % w;
      const y = (t - x) / w;
      const cx = fx.add(fx.fromInt(x), HALF);
      const cy = fx.add(fx.fromInt(y), HALF);
      const d = distSqFx(fx.sub(cx, tx), fx.sub(cy, ty));
      if (d < best) {
        best = d;
        bx = cx;
        by = cy;
      }
    }
    this.eyeX = bx;
    this.eyeY = by;
  }

  private structDistSq(s: number, px: Fx, py: Fx): number {
    let best = 0x7fffffff;
    const w = this.width;
    for (const t of this.stTiles[s]) {
      const tx = t % w;
      const ty = (t - tx) / w;
      const d = distSqFx(
        fx.sub(fx.add(fx.fromInt(tx), HALF), px),
        fx.sub(fx.add(fx.fromInt(ty), HALF), py)
      );
      if (d < best) best = d;
    }
    return best;
  }

  /** Tile of `s` nearest to a point, as Q16.16 centre coordinates. */
  private nearestStructTile(s: number, px: Fx, py: Fx): [Fx, Fx] {
    let best = 0x7fffffff;
    let bx = this.stCx[s];
    let by = this.stCy[s];
    const w = this.width;
    for (const t of this.stTiles[s]) {
      const tx = t % w;
      const ty = (t - tx) / w;
      const cx = fx.add(fx.fromInt(tx), HALF);
      const cy = fx.add(fx.fromInt(ty), HALF);
      const d = distSqFx(fx.sub(cx, px), fx.sub(cy, py));
      if (d < best) {
        best = d;
        bx = cx;
        by = cy;
      }
    }
    return [bx, by];
  }

  /**
   * Where a unit leaving a structure appears. Public because mission
   * production anchors to a camp and needs the same answer a garrison spill
   * gets — one spill rule, not a second one that drifts from it.
   */
  structureExit(s: number): [Fx, Fx] {
    const ox = this.stExitX[s];
    if (ox >= 0) return [fx.add(fx.fromInt(ox), HALF), fx.add(fx.fromInt(this.stExitY[s]), HALF)];
    return this.exitTile(s);
  }

  /**
   * Override the tile `structureExit(s)` answers (GH-976: a versus camp mode authors a point-symmetric
   * exit, because the row-major NW scan of `exitTile` is not). Setup-only, written once before the first
   * tick, and left out of hash() like stProducesFor: it is static authored data, never changed by play.
   * `exitTile` and garrison spill are unchanged. The tile must be open on the foot mask.
   */
  setStructureExit(s: number, tx: number, ty: number): void {
    if (s < 0 || s >= this.structureCount_) throw new Error(`no structure ${s}`);
    if (this.tickCount > 0) throw new Error('setStructureExit is setup-only (before the first tick)');
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height || this.blocked[ty * this.width + tx] !== 0) {
      throw new Error(`setStructureExit: tile (${tx},${ty}) is not open ground`);
    }
    this.stExitX[s] = tx;
    this.stExitY[s] = ty;
  }

  /** First open tile beside a structure — where a garrison spills out. */
  private exitTile(s: number): [Fx, Fx] {
    const t = this.exitTileIndex(s, false);
    if (t < 0) return [this.stCx[s], this.stCy[s]];
    const x = t % this.width;
    return [fx.add(fx.fromInt(x), HALF), fx.add(fx.fromInt((t - x) / this.width), HALF)];
  }

  /** The tile `exitTile` stands a unit on, -1 for none. `barred`: as if the tiles marked in `sealBar` were closed (GH-2957). */
  private exitTileIndex(s: number, barred: boolean): number {
    const w = this.width;
    // GH-66 S1 gap 4 (GH-73 B1): once a wheeled barrier has stood (`barrierLive`), the first tile open to wheels as well,
    // so a vehicle put out of a camp ringed by berms is never set down on a barrier tile it cannot leave. Gated, so a world
    // that never raised one takes the first foot-open tile as before; boulders stay a separate decision (design §3).
    for (let pass = this.barrierLive ? 0 : 1; pass < 2; pass++) {
      for (let y = this.stMinY[s] - 1; y <= this.stMaxY[s] + 1; y++) {
        for (let x = this.stMinX[s] - 1; x <= this.stMaxX[s] + 1; x++) {
          if (x < 0 || y < 0 || x >= w || y >= this.height) continue;
          const t = y * w + x;
          if (this.blocked[t] !== 0 || (pass === 0 && this.barrierWheel[t] !== 0) || (barred && this.sealBar[t] !== 0)) continue;
          return t;
        }
      }
    }
    return -1;
  }

  private enterStructure(id: number, s: number): void {
    if (this.fmLive) this.fmForget(id); // GH-859 P1a exit: garrisoning
    this.garrisonedIn[id] = s;
    this.braceClear(id);
    this.garrisonGoal[id] = -1;
    this.stOccupants[s]++;
    this.moving[id] = 0;
    this.fieldRef[id] = -1;
    this.posX[id] = this.stCx[s];
    this.posY[id] = this.stCy[s];
    this.pendingEvents.push({
      kind: 'garrison',
      tick: this.tickCount,
      entity: id,
      structure: s,
      entered: true,
    });
  }

  /**
   * Free the slot of a unit that dies or is removed inside a building (B5,
   * ruling 2026-10-14). `stOccupants` is the count of LIVING units with
   * `garrisonedIn === s`; before this a body kept its slot until the
   * building fell, so the man waiting at the door never got in. No exit move
   * and no `garrison` event: nobody walked out. Clearing `garrisonedIn` is
   * what destroyStructure already does for the men it kills.
   */
  private releaseSlot(id: number): void {
    const s = this.garrisonedIn[id];
    if (s < 0) return;
    this.garrisonedIn[id] = -1;
    if (this.stOccupants[s] > 0) this.stOccupants[s]--;
  }

  /**
   * The tunnel twin of `releaseSlot`: free the route slot of a unit that is
   * leaving play below ground, or that surfaces or changes route. `tnOccupants[r]`
   * counts the LIVING units with `tunnelIn === r`, and this is the one place
   * a unit stops being counted: `surfaceAt`, `putInTunnel` (moving to another
   * route), `destroy` and `removeFromPlay` all go through it. Without it a
   * body that died or was taken off the board underground held its slot for
   * the rest of the match, and the route's capacity (a balance lever in
   * versus) shrank by one for every such death. `collapseTunnel` clears
   * `tunnelIn` itself before it destroys and zeroes the count after, so it
   * never reaches here for those bodies. No event: nobody came up.
   */
  private releaseTunnel(id: number): void {
    const r = this.tunnelIn[id];
    if (r < 0) return;
    this.tunnelIn[id] = -1;
    if (this.tnOccupants[r] > 0) this.tnOccupants[r]--;
  }

  /**
   * The carrier twin of `releaseSlot`: a rider that leaves play without
   * walking out (killed, or removed on its own) gives up its seat, so the
   * carrier does not count a ghost aboard. `disembark` is the living way out
   * and does the same bookkeeping before it moves the man.
   */
  private releaseSeat(id: number): void {
    const car = this.carriedBy[id];
    if (car < 0) return;
    this.carriedBy[id] = -1;
    if (this.passengers[car] > 0) this.passengers[car]--;
    if (this.woundLive) this.refreshSpeedMul(car);
  }

  private leaveStructure(id: number): void {
    const s = this.garrisonedIn[id];
    if (s < 0) return;
    this.garrisonedIn[id] = -1;
    if (this.stOccupants[s] > 0) this.stOccupants[s]--;
    if (this.stAlive[s] === 1) {
      const [ex, ey] = this.exitTile(s);
      this.posX[id] = ex;
      this.posY[id] = ey;
    }
    this.pendingEvents.push({
      kind: 'garrison',
      tick: this.tickCount,
      entity: id,
      structure: s,
      entered: false,
    });
  }

  /**
   * Put a passenger down beside its vehicle. True when it came out. In a set-up (GH-976, R0.4) a rider of side 0 or 1
   * is put down only on a tile of its own region: the `+HALF` spot, else the hull's own spot, else the unload is
   * REFUSED (false, the rider stays aboard). A dead carrier never refuses: the rider is put at the wreck.
   */
  private disembark(id: number, shaken: boolean): boolean {
    const car = this.carriedBy[id];
    if (car < 0) return true;
    // Step clear of the hull so they do not stack on it.
    let px = this.clampX(fx.add(this.posX[car], HALF));
    let py = this.clampY(fx.add(this.posY[car], HALF));
    // GH-698 item 7: that spot can be a wall. Only then stand on the nearest
    // open tile centre of the RIDER's own domain (foot: a boulder is fine;
    // a wheeled rider needs a vehicle-passable tile); an open landing is
    // bit-identical to before.
    const mask = this.maskFor(this.domainOf(id));
    const tx = fx.toInt(px);
    const ty = fx.toInt(py);
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height || mask[ty * this.width + tx] !== 0) {
      this.snapOpenTile(tx, ty, mask);
      px = fx.add(fx.fromInt(this.snapX), HALF);
      py = fx.add(fx.fromInt(this.snapY), HALF);
    }
    if (this.setupActive && !this.setupOwnTile(this.side[id], px >> 16, py >> 16)) {
      // Not that spot: the hull's own (it stands in its region, the clamp holds it there), else stay aboard.
      if (this.setupOwnTile(this.side[id], this.posX[car] >> 16, this.posY[car] >> 16) || this.alive[car] === 0) {
        px = this.posX[car];
        py = this.posY[car];
      } else {
        return false;
      }
    }
    this.carriedBy[id] = -1;
    if (this.passengers[car] > 0) this.passengers[car]--;
    if (this.woundLive) this.refreshSpeedMul(car);
    this.posX[id] = px;
    this.posY[id] = py;
    this.sepOff[id] = 1; // GH-1360 §3.3 item 3: exempt from separation for the tick it came out
    this.moving[id] = 0;
    this.fieldRef[id] = -1;
    // GH-707 Task 4: a wounded rider is put down where the hull died, alive and in the state
    // he was carried in -- not hurt and shaken. The bail-out's 40% would be lethal to a man
    // downed in place (he lies at 1 hp) and is meaningless to one already out of the fight;
    // the stretcher, not the man, came off the hull.
    if (shaken && !(this.woundLive && this.horsDeCombat(id))) {
      const type = this.unitTypes[this.typeIdx[id]];
      this.applyDamage(id, fx.mul(type.hp, BAILOUT_DAMAGE_FRAC), -1, 'carrier', '');
      this.applySuppression(id, BAILOUT_SHOCK, false);
    }
    this.pendingEvents.push({
      kind: 'transport',
      tick: this.tickCount,
      entity: id,
      carrier: car,
      loaded: false,
    });
    return true;
  }

  /** Everyone out. */
  private unloadAll(car: number): void {
    if (this.passengers[car] === 0) return;
    for (let i = 0; i < this.count; i++) {
      if (this.carriedBy[i] === car) this.disembark(i, false);
    }
  }

  /**
   * Riding: infantry that reach their vehicle climb in, travel at its speed,
   * and are untouchable while aboard — the trade is that losing the vehicle
   * costs the squad too.
   */
  private stepTransport(): void {
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      // Passengers ride with the hull.
      const car = this.carriedBy[i];
      if (car >= 0) {
        if (this.alive[car] === 0) {
          this.disembark(i, true);
          continue;
        }
        this.posX[i] = this.posX[car];
        this.posY[i] = this.posY[car];
        this.facing[i] = this.facing[car];
        continue;
      }
      // Boarding: close enough, and there is a seat.
      const goal = this.boardGoal[i];
      if (goal < 0) continue;
      if (this.alive[goal] === 0) {
        this.boardGoal[i] = -1;
        continue;
      }
      // GH-698: a rider bound for an air carrier whose load plan is gone (a
      // move lifted it, an unload or halt replaced the want) is released, so it
      // neither waits at a stale LZ nor boards uninvited at the next landing.
      // A carrier still landing or landed to load keeps its riders.
      if (this.unitTypes[this.typeIdx[goal]].isAirCarrier && this.airWant[goal] !== AIR_WANT_LOAD) {
        this.boardGoal[i] = -1;
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        continue;
      }
      if (!this.canSeat(goal, i)) continue; // no seat yet, or not eligible
      const d = distSqFx(fx.sub(this.posX[goal], this.posX[i]), fx.sub(this.posY[goal], this.posY[i]));
      if (d > LOAD_RANGE_SQ) {
        // Keep chasing a vehicle that has moved on. GH-581: the flow field follows the goal, so
        // when the hull crosses into a new tile the rider is re-pointed at it. Left on the tile
        // the order was given for, he walked there, arrived, and halted short of a moving hull.
        // `fieldFor` is cached by (tile, domain), so riders of one carrier share the field, and
        // it recomputes only on a tile change. An air carrier keeps its LZ field (GH-698).
        const gtx = fx.toInt(this.posX[goal]);
        const gty = fx.toInt(this.posY[goal]);
        const moved = this.fieldRef[i] < 0 || gtx !== fx.toInt(this.goalX[i]) || gty !== fx.toInt(this.goalY[i]);
        this.goalX[i] = this.posX[goal];
        this.goalY[i] = this.posY[goal];
        if (moved && !this.unitTypes[this.typeIdx[goal]].isAirCarrier) {
          this.fieldRef[i] = this.fieldFor(gtx, gty, this.domainOf(i));
        }
        this.moving[i] = 1;
        continue;
      }
      this.seat(goal, i);
    }
  }

  /**
   * May `id` take a seat in `car` right now? Seats, types and states only —
   * distance is the caller's business, because boarding checks it and a mission
   * that authored a passenger aboard has no distance to check.
   */
  private canSeat(car: number, id: number, atSpawn = false): boolean {
    if (car < 0 || car >= this.count || this.alive[car] === 0) return false;
    const slots = this.unitTypes[this.typeIdx[car]].transportSlots;
    if (slots === 0 || this.passengers[car] >= slots) return false;
    return this.seatEligible(car, id, atSpawn);
  }

  /**
   * The role half of `seatEligible`, and the one place it is written (GH-2201): a carrier with `can_carry`
   * seats only the roles it lists, a wounded rider only by one listing `wounded`; a carrier without it seats
   * a healthy rider that `canEmbark`. An air carrier's `load` asks it too (`airLoadOrder`), so a medevac does
   * not land for riders it will never seat. `canBoardOrder` does not ask it yet (see there).
   */
  private carryRoleOk(car: number, id: number): boolean {
    const carType = this.unitTypes[this.typeIdx[car]];
    const riderType = this.unitTypes[this.typeIdx[id]];
    const woundedRider = this.woundState[id] !== WOUND_NONE || riderType.isWounded;
    if (carType.canCarry !== null) {
      if (woundedRider) return carType.canCarry.includes('wounded');
      return riderType.canEmbark && carType.canCarry.includes(riderType.role);
    }
    return !woundedRider && riderType.canEmbark;
  }

  /**
   * GH-2206: would `car` seat `id` if it had room? `seatEligible` itself, for a caller that CHOOSES a carrier
   * (`CivilianFlight`), so the choice asks the seating rule and never sends a rider to a seat that refuses him (a medic
   * team's stretcher, `can_carry: ["wounded"]`, for a fleeing resident). A pure read: it changes nothing.
   */
  wouldSeat(car: number, id: number): boolean {
    return this.seatEligible(car, id, false);
  }

  /** `canSeat` without the count of free seats: may `id` ride in `car` if there were room? Also the
   *  question a group `load` asks (GH-972), which does its own count of seats. */
  private seatEligible(car: number, id: number, atSpawn: boolean): boolean {
    if (car < 0 || car >= this.count || this.alive[car] === 0) return false;
    if (this.unitTypes[this.typeIdx[car]].transportSlots === 0) return false;
    if (id === car || id < 0 || id >= this.count || this.alive[id] === 0) return false;
    // Only dismounted elements ride. This also covers vehicle stacking, since no
    // carrier is a foot role.
    // GH-707 Task 4, the role filter. A carrier with `can_carry` seats ONLY the roles it
    // lists; a wounded rider (down, or a `wounded`-role body) is seated by one listing
    // `wounded` whatever his `canEmbark`, and by NO carrier without `can_carry` (an APC is not
    // an ambulance). No shipped type has `can_carry` and every woundState is NONE without
    // wound content, so the shipped answer is exactly the `canEmbark` line, as before.
    if (!this.carryRoleOk(car, id)) return false;
    const riderType = this.unitTypes[this.typeIdx[id]];
    // GH-707 D3: a medic carrying a wounded does not board anything himself -- no nested
    // carrying; he hands the man over instead (`transferSeat`). Only a `rescue` type can be
    // refused here, and only content gives a type one.
    if (riderType.rescue !== null && this.passengers[id] > 0) return false;
    // Neither party may be underground: a buried rider cannot reach a seat,
    // and a buried hull is not a place a surface unit can climb into. The
    // deepest gate — embarkAtSpawn and boarding both pass through here.
    if (this.tunnelIn[id] >= 0 || this.tunnelIn[car] >= 0) return false;
    if (this.carriedBy[id] >= 0) return false;
    // GH-698 R3: an air carrier seats nobody until it is LANDED. Tested last,
    // so a ground carrier answers exactly as before. A mission's authored
    // passengers (embarkAtSpawn) are the one exception: R8, the carrier
    // spawns airborne and loaded.
    if (atSpawn || !this.unitTypes[this.typeIdx[car]].isAirCarrier) return true;
    return this.airState[car] === AIR_LANDED;
  }

  /** Put `id` in a seat. Extracted so boarding and authored-aboard share it. */
  private seat(car: number, id: number): void {
    if (this.fmLive) this.fmForget(id); // GH-859 P1a exit: boarding
    this.carriedBy[id] = car;
    this.braceClear(id);
    this.boardGoal[id] = -1;
    this.passengers[car]++;
    if (this.woundLive) this.refreshSpeedMul(car);
    this.moving[id] = 0;
    this.fieldRef[id] = -1;
    this.pendingEvents.push({
      kind: 'transport',
      tick: this.tickCount,
      entity: id,
      carrier: car,
      loaded: true,
    });
  }

  /**
   * GH-707 Task 4: `car`'s movement multiplier from what it carries. A medic (`rescue`)
   * carrying anyone moves at `dragMult`, or `carryMult` when the team has two men or more
   * (a stretcher) and is not dragging him out of the fire (GH-3158); empty, or not a medic, ONE. Called from `seat` and `disembark` only while
   * `woundLive`, so a world without wound content never writes the column.
   */
  private refreshSpeedMul(car: number): void {
    const r = this.unitTypes[this.typeIdx[car]].rescue;
    if (r === null) return;
    if (this.passengers[car] === 0) this.speedMul[car] = ONE;
    else this.speedMul[car] = this.medState[car] !== MED_DRAGGING && this.unitTypes[this.typeIdx[car]].figures >= 2 ? r.carryMult : r.dragMult;
  }

  /**
   * GH-707 Task 4: hand rider `id` from `fromCar` to `toCar` in one step -- a medic passing a
   * wounded into an ambulance (D3: no nested carrying). Seats, types and states only, by
   * `canSeat`'s own rule as if he were already down; distance is the caller's business, as
   * for `canSeat`. False, and nothing written, when he is not aboard `fromCar` or `toCar`
   * cannot take him. Otherwise one `transport` unload then one load, and he is on `toCar`'s
   * hull the same tick: no frame beside either vehicle.
   */
  private transferSeat(fromCar: number, toCar: number, id: number): boolean {
    if (fromCar === toCar || id < 0 || id >= this.count || this.carriedBy[id] !== fromCar) return false;
    this.carriedBy[id] = -1; // canSeat refuses a rider already aboard something
    const ok = this.canSeat(toCar, id);
    this.carriedBy[id] = fromCar;
    if (!ok) return false;
    if (!this.disembark(id, false)) return false;
    this.seat(toCar, id);
    this.posX[id] = this.posX[toCar];
    this.posY[id] = this.posY[toCar];
    this.facing[id] = this.facing[toCar];
    return true;
  }

  /**
   * Seat a passenger immediately, for a mission that authored them aboard.
   *
   * Returns false when refused, which is a mission authoring error rather than
   * something to route around: the caller reports it and the data gate is meant
   * to have caught it first. Deliberately goes through `canSeat`, the same
   * predicate boarding uses — a second, laxer path is how a tank ends up inside a
   * pickup, which `carriers.test.ts` already asserts cannot happen by command.
   */
  embarkAtSpawn(car: number, id: number): boolean {
    if (!this.canSeat(car, id, true)) return false;
    if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
    this.seat(car, id);
    // Snap onto the hull, so a passenger never renders beside a vehicle it is
    // inside for the tick before stepTransport runs.
    this.posX[id] = this.posX[car];
    this.posY[id] = this.posY[car];
    this.facing[id] = this.facing[car];
    return true;
  }

  // ------------------------------------------------------------ air carriers
  // GH-698 R1-R4. An air carrier (isAir with seats) lands to load and lands to
  // unload: AIRBORNE -> LANDING (AIR_LAND_TICKS) -> LANDED -> LIFTING
  // (AIR_LIFT_TICKS) -> AIRBORNE, and it does not move outside AIRBORNE.
  // `airWant` is what it was last asked to land for. No rng anywhere: every
  // choice is a fixed scan order (invariant 3). Nothing here runs, and nothing
  // here is reachable, in a world with no air carrier type and no
  // mobility-killed aircraft (`airLive`).
  //
  // #706 §3.5: the machine runs for EVERY air type. A non-carrier's `airWant`
  // is always NONE (only load/unload, carrier-only, set it), so for a gunship
  // or a drone only the forced landing and the LANDED hold ever apply; a
  // healthy one stays AIRBORNE and is skipped on the `want` check.

  /**
   * One tick of the machine, for every aircraft. Called immediately before
   * stepMovement, so the `moving = 0` it writes outside AIRBORNE wins over every
   * setter earlier in the tick (orders, stepFocus, stepSweep).
   */
  private stepAirCarriers(): void {
    if (!this.airLive) return;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || !this.unitTypes[this.typeIdx[i]].isAir) continue;
      let st = this.airState[i];
      if (st === AIR_AIRBORNE) {
        // A hull that cannot move never reaches an LZ, so it would hover for
        // good with its riders shut in (4 of 160 probe runs): it comes down.
        if (this.mobilityKilled[i] === 1) {
          this.forcedLanding(i);
          continue;
        }
        const want = this.airWant[i];
        if (want !== AIR_WANT_LOAD && want !== AIR_WANT_UNLOAD) continue;
        if (this.moving[i] !== 0) continue; // still flying to the LZ
        const dx = fx.sub(this.posX[i], this.goalX[i]);
        const dy = fx.sub(this.posY[i], this.goalY[i]);
        if (dx > HALF || dx < -HALF || dy > HALF || dy < -HALF) continue; // stopped short: hovers
        // GH-976 (R0.4): the snap below would carry the hull onto the LZ tile centre. In a set-up an LZ outside the
        // carrier's region is never set down on: it holds its hover.
        if (this.setupActive && !this.setupOwnTile(this.side[i], this.goalX[i] >> 16, this.goalY[i] >> 16)) continue;
        // GH-698 (PR 1275 review, finding 2): `lzTaken` is read at order time only, so re-check the
        // footprint physically now. Taken by a carrier of either side on the ground there: re-snap to the
        // nearest footprint clear of every grounded carrier and keep flying; none within reach: hover,
        // the want dropped, with a `landRefused`. Ids ascend, so same-tick arrivals resolve in id order.
        if (this.unitTypes[this.typeIdx[i]].isAirCarrier && this.lzGroundHeld(fx.toInt(this.goalX[i]), fx.toInt(this.goalY[i]), i)) {
          if (this.lzFor(this.goalX[i], this.goalY[i], i, true)) {
            this.goalX[i] = fx.add(fx.fromInt(this.snapX), HALF);
            this.goalY[i] = fx.add(fx.fromInt(this.snapY), HALF);
            this.fieldRef[i] = this.fieldFor(this.snapX, this.snapY, DOMAIN_AIR);
            this.wpCount[i] = 0;
            this.moving[i] = 1;
            // Riders bound for this carrier were sent to the old pad's field (`sendToCarrier`): point
            // them at the new one, in id order, or they walk to a pad it no longer uses.
            for (let r = 0; r < this.count; r++) {
              if (this.alive[r] === 0 || this.boardGoal[r] !== i || this.carriedBy[r] >= 0) continue;
              if (this.garrisonGoal[r] >= 0 || this.garrisonedIn[r] >= 0) continue;
              this.goalX[r] = this.goalX[i];
              this.goalY[r] = this.goalY[i];
              this.wpCount[r] = 0;
              this.fieldRef[r] = this.fieldFor(this.snapX, this.snapY, this.domainOf(r));
              this.moving[r] = 1;
            }
          } else {
            this.pendingEvents.push({ kind: 'landRefused', tick: this.tickCount, carrier: i, reason: 'no_clear_ground' });
            this.airWant[i] = AIR_WANT_NONE;
          }
          continue;
        }
        this.airState[i] = AIR_LANDING;
        this.airTimer[i] = AIR_LAND_TICKS;
        // Onto the LZ tile centre exactly (it is within HALF already), so the
        // pin and unloadAir's spread are about the LZ itself.
        this.posX[i] = this.goalX[i];
        this.posY[i] = this.goalY[i];
        this.wpCount[i] = 0;
        this.fieldRef[i] = -1;
        continue;
      }
      if (st === AIR_LANDING) {
        this.moving[i] = 0; // a move while landing is ignored
        const t = this.airTimer[i] - 1;
        this.airTimer[i] = t;
        if (t > 0) continue;
        this.airState[i] = AIR_LANDED;
        st = AIR_LANDED; // and the LANDED rules, this same tick
      }
      if (st === AIR_LANDED) {
        if (this.airTimer[i] > 0) this.airTimer[i]--; // R3: ground time after an unload
        if (this.airWant[i] === AIR_WANT_UNLOAD) {
          this.unloadAir(i);
          this.airTimer[i] = AIR_GROUND_MIN_TICKS;
          this.airWant[i] = AIR_WANT_NONE; // it stays landed
        }
        if (this.moving[i] === 1) {
          if (this.airWant[i] === AIR_WANT_LOAD || this.mobilityKilled[i] === 1 || this.airTimer[i] > 0) {
            // A mobility-killed hull stays down until the kill is repaired.
            // Landed to load: only an order (which clears the want) lifts it,
            // never an autonomous chase.
            this.moving[i] = 0;
          } else {
            this.airState[i] = AIR_LIFTING;
            this.airTimer[i] = AIR_LIFT_TICKS;
            this.airWant[i] = AIR_WANT_DEPART;
            // GH-707 Task 4 (D4): a medevac lifting off takes its wounded out of the fight.
            if (this.woundLive && this.passengers[i] > 0) this.evacuateAboard(i);
            this.moving[i] = 0; // goal and waypoints are kept for the lift's end
          }
        }
        continue;
      }
      // AIR_LIFTING
      this.moving[i] = 0;
      const t = this.airTimer[i] - 1;
      this.airTimer[i] = t;
      if (t > 0) continue;
      this.airState[i] = AIR_AIRBORNE;
      const want = this.airWant[i];
      if (want === AIR_WANT_UNLOAD) {
        // An `unload` while lifting: taken up now, at the LZ nearest where it is.
        if (this.passengers[i] > 0 && this.orderLand(i, AIR_WANT_UNLOAD, this.posX[i], this.posY[i])) continue;
        this.airWant[i] = AIR_WANT_NONE;
      } else if (want === AIR_WANT_UNLOAD_AT) {
        // GH-698: an unload-at-point while landed, landing or lifting: now to the LZ it chose (the
        // goal), re-checked by `orderLand` in case another carrier took it during the lift.
        if (this.passengers[i] > 0 && this.orderLand(i, AIR_WANT_UNLOAD, this.goalX[i], this.goalY[i])) continue;
        this.airWant[i] = AIR_WANT_NONE;
      } else if (want !== AIR_WANT_LOAD) {
        this.airWant[i] = AIR_WANT_NONE;
      }
      // A `load` while lifting keeps its plan: orderLand already set the LZ goal.
      this.moving[i] = 1;
    }
  }

  /**
   * Forced landing (fix/air-pathing, lead ruling 21 Oct 2026; every air type
   * since #706 §3.5): an AIRBORNE aircraft whose mobility is knocked out (`mobilityKilled`, from the
   * component roll's `mobility_kill` or `combat_ineffective`) starts LANDING
   * at once -- where it is when its tile is foot-open, else on the centre of
   * the nearest foot-open tile (a rifleman's ground, not the vehicle LZ rule:
   * it is coming down, not choosing where; a boulder field will do). Its want
   * is kept (an AIRBORNE carrier never holds DEPART), so a queued
   * `unload` empties it on landing like any other; otherwise the riders stay
   * aboard and an `unload` order lets them out (LANDED unloads at once). On a
   * map with no foot-open tile at all it keeps hovering. No rng, no allocation.
   */
  private forcedLanding(car: number): void {
    const w = this.width;
    const h = this.height;
    let tx = fx.toInt(this.posX[car]);
    let ty = fx.toInt(this.posY[car]);
    tx = tx < 0 ? 0 : tx >= w ? w - 1 : tx;
    ty = ty < 0 ? 0 : ty >= h ? h - 1 : ty;
    const mask = this.blocked;
    if (mask[ty * w + tx] !== 0) {
      this.snapOpenTile(tx, ty, mask);
      if (mask[this.snapY * w + this.snapX] !== 0) return; // nowhere to come down
      this.posX[car] = fx.add(fx.fromInt(this.snapX), HALF);
      this.posY[car] = fx.add(fx.fromInt(this.snapY), HALF);
    }
    this.airState[car] = AIR_LANDING;
    this.airTimer[car] = AIR_LAND_TICKS;
    this.goalX[car] = this.posX[car];
    this.goalY[car] = this.posY[car];
    this.moving[car] = 0;
    this.wpCount[car] = 0;
    this.fieldRef[car] = -1;
  }

  /**
   * R2 (GH-1007): into `snapX`/`snapY`, the centre of the nearest landing footprint to (x, y):
   * a ring search by Chebyshev distance 0..LZ_SEARCH_TILES, then tile index (row-major). A tile
   * passes when it and its 8 neighbours are in the map and open on the VEHICLE mask (a rotor does
   * not set down on a building, a ridge, a boulder field or a ditch), and no OTHER living air
   * carrier holds a footprint within Chebyshev 2 of it (`lzTaken`). False, with no state touched
   * but `snapX`/`snapY`, when nothing within reach is clear. `self` is the asking carrier (-1: none).
   * Per order, and once per held arrival (the GH-698 re-check in `stepAirCarriers`, bounded: one
   * search per arrival event, never per tick of flight); no allocation. `lzTaken` scans the units per candidate tile; it is
   * left unhoisted (orders are rare, and the scan order is the contract).
   */
  private lzFor(x: Fx, y: Fx, self: number, physical = false): boolean {
    const w = this.width;
    const h = this.height;
    let tx = fx.toInt(x);
    let ty = fx.toInt(y);
    tx = tx < 0 ? 0 : tx >= w ? w - 1 : tx;
    ty = ty < 0 ? 0 : ty >= h ? h - 1 : ty;
    for (let d = 0; d <= LZ_SEARCH_TILES; d++) {
      for (let cy = ty - d; cy <= ty + d; cy++) {
        const edge = cy === ty - d || cy === ty + d;
        const step = edge || d === 0 ? 1 : 2 * d;
        for (let cx = tx - d; cx <= tx + d; cx += step) {
          if (!this.footprintClear(cx, cy, self, physical)) continue;
          this.snapX = cx;
          this.snapY = cy;
          return true;
        }
      }
    }
    return false;
  }

  /** R2: the 3x3 around (cx, cy) is in the map and vehicle-open, and no other carrier holds it. */
  private footprintClear(cx: number, cy: number, self: number, physical: boolean): boolean {
    const w = this.width;
    if (cx < 1 || cy < 1 || cx >= w - 1 || cy >= this.height - 1) return false;
    const mask = this.maskFor(DOMAIN_VEHICLE);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (mask[(cy + dy) * w + cx + dx] !== 0) return false;
      }
    }
    if (physical && this.lzGroundHeld(cx, cy, self)) return false;
    return !this.lzTaken(cx, cy, self);
  }

  /** GH-698 arrival re-check: another living air carrier of EITHER side is physically on the ground
   *  (LANDING, LANDED or LIFTING, read at its position) within Chebyshev 2 of (cx, cy). Plans are never
   *  read. Id order; no allocation. */
  private lzGroundHeld(cx: number, cy: number, self: number): boolean {
    for (let j = 0; j < this.count; j++) {
      if (j === self || this.alive[j] === 0 || !this.unitTypes[this.typeIdx[j]].isAirCarrier) continue;
      const st = this.airState[j];
      if (st !== AIR_LANDING && st !== AIR_LANDED && st !== AIR_LIFTING) continue;
      const px = fx.toInt(this.posX[j]) - cx;
      const py = fx.toInt(this.posY[j]) - cy;
      if (px >= -2 && px <= 2 && py >= -2 && py <= 2) return true;
    }
    return false;
  }

  /** R2: another living air carrier (id order) holds a footprint within Chebyshev 2 of (cx, cy).
   *  Same side: LANDING or LANDED there, flying to land for a load or an unload, or lifting to land at a
   *  chosen point (GH-698 UNLOAD_AT: its goal is that LZ). Other side (GH-698, by side): only a carrier
   *  physically on the ground there (LANDING, LANDED, LIFTING, at its position); never its reservation.
   *  The two rules differ on LIFTING. A LIFTING enemy denies the ground it is leaving, read at its
   *  position. A LIFTING carrier of one's own side denies only by its goal, and only while it is bound to
   *  land (an UNLOAD_AT lift, or a load or unload taken up after the lift); one lifting with want NONE or
   *  DEPART does not deny at all. Read at ORDER time; the arrival re-check (stepAirCarriers, AIRBORNE to
   *  LANDING) is physical, `lzGroundHeld`. */
  private lzTaken(cx: number, cy: number, self: number): boolean {
    const mySide = self >= 0 ? this.side[self] : -1;
    for (let j = 0; j < this.count; j++) {
      if (j === self || this.alive[j] === 0 || !this.unitTypes[this.typeIdx[j]].isAirCarrier) continue;
      const st = this.airState[j];
      if (mySide >= 0 && this.side[j] !== mySide) {
        // GH-698: the other side's carrier occupies a footprint only PHYSICALLY: it is on the ground
        // there (LANDING, LANDED or LIFTING, measured at where it sits). Its reservation (flying to
        // land, a lift bound for a chosen point) is its own plan, and must neither deny my landing nor
        // tell me where it is going (versus: a plan is hidden information).
        if (st !== AIR_LANDING && st !== AIR_LANDED && st !== AIR_LIFTING) continue;
        const px = fx.toInt(this.posX[j]) - cx;
        const py = fx.toInt(this.posY[j]) - cy;
        if (px >= -2 && px <= 2 && py >= -2 && py <= 2) return true;
        continue;
      }
      const want = this.airWant[j];
      if (st !== AIR_LANDING && st !== AIR_LANDED && want !== AIR_WANT_LOAD && want !== AIR_WANT_UNLOAD && want !== AIR_WANT_UNLOAD_AT) continue;
      const gx = fx.toInt(this.goalX[j]) - cx;
      const gy = fx.toInt(this.goalY[j]) - cy;
      if (gx >= -2 && gx <= 2 && gy >= -2 && gy <= 2) return true;
    }
    return false;
  }

  /**
   * R1 (GH-1007): a production-built air carrier is delivered on the ground. If a footprint
   * within reach of its spawn tile is clear (R2, nearest first) it is LANDED there, want NONE, goal its own position; else
   * it stays AIRBORNE as everything else spawns. The rally attack-move that follows then lifts it
   * for AIR_LIFT_TICKS. Called by the production delivery only: mission placements, embarkAtSpawn,
   * probes and tests spawn AIRBORNE. True when it settled. No rng, no allocation.
   */
  settleOnGround(id: number): boolean {
    if (id < 0 || id >= this.count || this.alive[id] === 0) return false;
    if (!this.unitTypes[this.typeIdx[id]].isAirCarrier || this.airState[id] !== AIR_AIRBORNE) return false;
    // The camp's exit tile is the corner beside the building, so its own 3x3 always holds a
    // building tile and can never pass: the pad is the nearest clear footprint to the spawn
    // (ring 0 is the spawn tile itself), and the carrier is set down on its centre.
    if (!this.lzFor(this.posX[id], this.posY[id], id)) return false;
    this.posX[id] = fx.add(fx.fromInt(this.snapX), HALF);
    this.posY[id] = fx.add(fx.fromInt(this.snapY), HALF);
    this.airState[id] = AIR_LANDED;
    this.airTimer[id] = 0;
    this.airWant[id] = AIR_WANT_NONE;
    this.goalX[id] = this.posX[id];
    this.goalY[id] = this.posY[id];
    this.moving[id] = 0;
    this.wpCount[id] = 0;
    this.fieldRef[id] = -1;
    return true;
  }

  /**
   * Send air carrier `car` to land at the LZ nearest (x, y), for `want`. The
   * flight is the move order's own air leg: goal, air-domain field, `moving`.
   * False, with no state touched, when there is no LZ.
   */
  private orderLand(car: number, want: number, x: Fx, y: Fx): boolean {
    if (!this.lzFor(x, y, car)) {
      this.pendingEvents.push({ kind: 'landRefused', tick: this.tickCount, carrier: car, reason: 'no_clear_ground' });
      return false;
    }
    const lx = this.snapX;
    const ly = this.snapY;
    this.goalX[car] = fx.add(fx.fromInt(lx), HALF);
    this.goalY[car] = fx.add(fx.fromInt(ly), HALF);
    this.wpCount[car] = 0;
    this.fieldRef[car] = this.fieldFor(lx, ly, DOMAIN_AIR);
    this.moving[car] = 1;
    this.attackMove[car] = 0;
    this.sweepOrder[car] = 0;
    this.engaging[car] = 0;
    this.stance[car] = 0;
    this.focusTarget[car] = -1;
    this.focusLost[car] = 0;
    this.airWant[car] = want;
    return true;
  }

  /**
   * R3, the carrier's half of a `load`. In flight (or lifting) it is ordered to
   * the LZ nearest the eligible riders' centroid (tile ints, id order, the
   * formation's integer mean). LANDING or LANDED it stays on the LZ it has and
   * waits to load there. False -- the whole `load` refused -- with no eligible
   * rider, no LZ, or a landing to unload under way.
   */
  private airLoadOrder(car: number, ids: readonly number[]): boolean {
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k];
      if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1 || id === car) continue;
      if (!this.unitTypes[this.typeIdx[id]].canEmbark || this.carriedBy[id] >= 0) continue;
      if (!this.carryRoleOk(car, id)) continue; // GH-2201: no landing for a rider its can_carry refuses
      sx += fx.toInt(this.posX[id]);
      sy += fx.toInt(this.posY[id]);
      n++;
    }
    if (n === 0) return false;
    const st = this.airState[car];
    if (st === AIR_LANDING || st === AIR_LANDED) {
      // Landing to unload: the load is refused (its riders would be released
      // the moment the unload clears the want).
      if (this.airWant[car] === AIR_WANT_UNLOAD) return false;
      this.airWant[car] = AIR_WANT_LOAD;
      return true;
    }
    const cx = (sx - (sx % n)) / n;
    const cy = (sy - (sy % n)) / n;
    return this.orderLand(car, AIR_WANT_LOAD, fx.add(fx.fromInt(cx), HALF), fx.add(fx.fromInt(cy), HALF));
  }

  /** R4, `unload` on an air carrier: land, then everyone out. Empty: a no-op. */
  private airUnloadOrder(car: number): void {
    if (this.alive[car] === 0 || this.passengers[car] === 0) return;
    const st = this.airState[car];
    if (st === AIR_LANDED) this.unloadAir(car);
    else if (st === AIR_AIRBORNE) this.orderLand(car, AIR_WANT_UNLOAD, this.posX[car], this.posY[car]);
    else this.airWant[car] = AIR_WANT_UNLOAD; // LANDING: on landing; LIFTING: after the lift
  }

  /**
   * GH-698, unload-at-point: `unload` with a point on an air carrier. Land at the footprint nearest
   * (x, y) by the R2 rules (`lzFor`: vehicle-open 3x3, in the map, not another carrier's), unload
   * there, stay landed. Empty: a no-op, as the plain `unload`. No footprint within LZ_SEARCH_TILES of
   * the point: refused, a `landRefused` event and no state touched. Otherwise, by state:
   * - AIRBORNE: `orderLand` at the point (a second order in flight replaces the first).
   * - LANDED or LANDING with the chosen LZ inside its own footprint (Chebyshev 1 of its tile): it
   *   unloads where it is (LANDED at once, LANDING on landing). So does a hull that cannot lift
   *   (mobility-killed, or still owed ground time): its riders get out rather than stay shut in.
   * - LANDED or LANDING elsewhere: it lifts (LANDING waves off), AIR_LIFT_TICKS, and the lift's end
   *   lands it at the LZ (the LIFTING rule in stepAirCarriers re-runs `orderLand` from the goal).
   * - LIFTING: the goal becomes the LZ and the want UNLOAD_AT, taken up at the lift's end.
   * UNLOAD_AT is its own want so that a plain `unload` (lands where it lifted) writes exactly what it
   * wrote before this order existed: a world that never sends a point hashes byte-identical.
   * The choice does not consult fog. The ground is known to both sides, and the other side's PLAN
   * (its reservation) is never read (`lzTaken`). But an other-side carrier physically on the ground
   * (LANDING, LANDED or LIFTING) is read where it sits, whether this side can see it or not: an
   * occupied pad is a physical fact. So a diverted LZ, or a `landRefused`, can tell a player that a
   * hidden enemy carrier is down nearby. Whether that stands in versus is a lead call before the
   * Yanshuf opens there (it is held today, VERSUS_HELD_UNITS). No rng, no allocation.
   */
  private airUnloadAtOrder(car: number, x: Fx, y: Fx): void {
    if (this.alive[car] === 0 || this.passengers[car] === 0) return;
    const st = this.airState[car];
    if (st === AIR_AIRBORNE) {
      this.orderLand(car, AIR_WANT_UNLOAD, x, y);
      return;
    }
    if (!this.lzFor(x, y, car)) {
      this.pendingEvents.push({ kind: 'landRefused', tick: this.tickCount, carrier: car, reason: 'no_clear_ground' });
      return;
    }
    const lx = this.snapX;
    const ly = this.snapY;
    if (st === AIR_LANDED || st === AIR_LANDING) {
      const dx = lx - fx.toInt(this.posX[car]);
      const dy = ly - fx.toInt(this.posY[car]);
      const here = dx >= -1 && dx <= 1 && dy >= -1 && dy <= 1;
      if (here || this.mobilityKilled[car] === 1 || (st === AIR_LANDED && this.airTimer[car] > 0)) {
        if (st === AIR_LANDED) this.unloadAir(car);
        else this.airWant[car] = AIR_WANT_UNLOAD;
        return;
      }
      // GH-707 Task 4 (D4), as the LANDED lift in stepAirCarriers: a hull leaving the ground takes
      // its wounded out of the fight. A wave-off never touched the ground, so it has none to take.
      if (st === AIR_LANDED && this.woundLive) this.evacuateAboard(car);
      this.airState[car] = AIR_LIFTING;
      this.airTimer[car] = AIR_LIFT_TICKS;
      this.moving[car] = 0;
    }
    // LIFTING (or just made so): the LZ is the goal, read back at the lift's end. Nothing may chase
    // in the meantime, so the pursuit columns go as `orderLand` clears them.
    this.goalX[car] = fx.add(fx.fromInt(lx), HALF);
    this.goalY[car] = fx.add(fx.fromInt(ly), HALF);
    this.wpCount[car] = 0;
    this.fieldRef[car] = -1;
    this.attackMove[car] = 0;
    this.sweepOrder[car] = 0;
    this.engaging[car] = 0;
    this.stance[car] = 0;
    this.focusTarget[car] = -1;
    this.focusLost[car] = 0;
    this.airWant[car] = AIR_WANT_UNLOAD_AT;
  }

  /** `halt` (and a stance, which halts) on an air carrier, after haltUnit.
   *  Airborne, the land plan is cancelled and it hovers. Lifting, it hovers
   *  where it lifted. Landing completes; landed stays. */
  private haltAir(id: number): void {
    // #706: any air type -- a non-carrier lifting after a workshop cleared its
    // forced landing hovers on a halt like a carrier does.
    if (!this.unitTypes[this.typeIdx[id]].isAir) return;
    const st = this.airState[id];
    if (st === AIR_AIRBORNE) {
      this.airWant[id] = AIR_WANT_NONE;
    } else if (st === AIR_LIFTING) {
      this.goalX[id] = this.posX[id];
      this.goalY[id] = this.posY[id];
      this.airWant[id] = AIR_WANT_DEPART;
    }
  }

  /**
   * Landed unload: everyone out at once. Passenger k (id order) stands on the
   * k-th foot-open tile of the LZ and its 8 neighbours, taken by (distance,
   * tile index) -- AIR_SPREAD_DX/DY's order -- wrapping when there are more
   * passengers than tiles. Scratch `spreadTiles`, no allocation.
   */
  private unloadAir(car: number): void {
    if (this.passengers[car] === 0) return;
    const w = this.width;
    const h = this.height;
    const lx = fx.toInt(this.posX[car]);
    const ly = fx.toInt(this.posY[car]);
    let n = 0;
    let spreadMask: Uint8Array | null = null;
    let k = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.carriedBy[i] !== car) continue;
      // The spread is per rider domain: a wheeled rider skips boulder tiles.
      const mask = this.maskFor(this.domainOf(i));
      if (mask !== spreadMask) {
        spreadMask = mask;
        n = 0;
        for (let j = 0; j < 9; j++) {
          const x = lx + AIR_SPREAD_DX[j];
          const y = ly + AIR_SPREAD_DY[j];
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const t = y * w + x;
          if (mask[t] !== 0) continue;
          // GH-976 (R0.4): in a set-up the spread holds own-region tiles only.
          if (this.setupActive && !this.setupOwnTile(this.side[i], x, y)) continue;
          this.spreadTiles[n++] = t;
        }
      }
      if (!this.disembark(i, false)) continue; // GH-976: refused at the line, the rider stays aboard
      if (n > 0) {
        const t = this.spreadTiles[k % n];
        const tx = t % w;
        this.posX[i] = fx.add(fx.fromInt(tx), HALF);
        this.posY[i] = fx.add(fx.fromInt((t - tx) / w), HALF);
      }
      k++;
    }
  }

  /** unloadAir's scratch: the open spread tiles. Never hashed. */
  private readonly spreadTiles = new Int32Array(9);

  /**
   * A loitering munition has one shot and is the shot: it closes on whatever
   * it has identified and detonates on arrival. No hit roll — it is flying
   * into the target, not shooting at it.
   */
  private stepKamikaze(): void {
    // GH-976 (R0.5): weapons tight. A munition does not dive before the bell.
    if (this.setupActive) return;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      // A munition steers itself off its side's contacts, with no order to
      // clear and no command to refuse — the outbound guard has to live in
      // the step system itself, the way stepCombat's does.
      if (this.tunnelIn[i] >= 0) continue;
      // GH-18: a prisoner from a foot kamikaze team (`charge_squad`) does not dive either. A prisoner never fires, and
      // this is the one weapon that steers its own carrier, outside stepCombat (sim-guard's finding on B1).
      if (this.prisoner[i] === 1) {
        this.curTarget[i] = -1;
        continue;
      }
      const type = this.unitTypes[this.typeIdx[i]];
      if (!type.isKamikaze || type.weapons.length === 0) continue;
      const w = type.weapons[0];
      // It picks its own target by sight: a warhead's "range" is the blast,
      // not how far it can look, so normal weapon-range selection finds
      // nothing until it is already on top of someone.
      // Anything its SIDE has identified is fair game, not just what the
      // munition can see itself: these are cued by recon, which is what makes
      // the drone-and-strike loop worth paying intel for.
      const cap = this.capacity;
      const side = this.side[i];
      let target = -1;
      let bestD = 0x7fffffff;
      for (let t = 0; t < this.count; t++) {
        if (this.alive[t] === 0 || this.side[t] === side || this.side[t] > 1) continue;
        // Same containment skip as selectTarget: a one-shot munition must not
        // spend itself diving at three metres of dirt.
        if (this.garrisonedIn[t] >= 0 || this.carriedBy[t] >= 0 || this.tunnelIn[t] >= 0) continue;
        if (this.woundLive && this.horsDeCombat(t)) continue; // GH-707: nor at a wounded man
        if (this.prisoner[t] === 1) continue; // GH-18: nor at a prisoner
        if (this.contact[side * cap + t] < IDENTIFIED_AT) continue;
        // A munition picks its own target, so the can_target rule has to be
        // applied here too -- selectTarget is never consulted on this path. A
        // ground-attack warhead chasing an aircraft would fly at it forever.
        if (this.isAirborne(t) ? !w.canTargetAir : !w.canTargetGround) continue;
        const d = distSqFx(fx.sub(this.posX[t], this.posX[i]), fx.sub(this.posY[t], this.posY[i]));
        if (d <= bestD) {
          bestD = d;
          target = t;
        }
      }
      this.curTarget[i] = target;
      if (target < 0) continue;

      const dSq = distSqFx(
        fx.sub(this.posX[target], this.posX[i]),
        fx.sub(this.posY[target], this.posY[i])
      );
      if (dSq > KAMIKAZE_STRIKE_SQ) {
        // Run in: it steers itself, no order needed.
        this.goalX[i] = this.posX[target];
        this.goalY[i] = this.posY[target];
        this.fieldRef[i] = this.fieldFor(
          fx.toInt(this.posX[target]),
          fx.toInt(this.posY[target]),
          this.domainOf(i)
        );
        this.moving[i] = 1;
        this.attackMove[i] = 1;
        continue;
      }

      // Terminal. Hit the target directly, splash the rest, and be gone.
      // GH-2946: men this strike wounds (or a carrier's bail-out it causes drops) survive this same strike: the splash below
      // is bounded to the ids that existed before the direct effect. A later round, or later fire, still hurts them.
      const before = this.count;
      const evFrom = this.pendingEvents.length;
      const tType = this.unitTypes[this.typeIdx[target]];
      if (tType.isSoft) {
        this.applyDamage(target, w.damage, i, 'direct', w.id);
      } else {
        const z = penZ(w.penetration, tType.armorSide);
        const pPen = fx.normCdf(z);
        const roll = this.rng.nextU32(i) >>> 16;
        const penetrated = roll < pPen;
        this.pendingEvents.push({
          kind: 'impact',
          tick: this.tickCount,
          shooter: i,
          target,
          weaponId: w.id,
          arc: 'side',
          effectiveArmor: tType.armorSide,
          penetration: w.penetration,
          pPen,
          roll,
          penetrated,
        });
        if (penetrated) {
          // GH-560 (S-1): a loitering munition's penetration costs what a gun penetration costs.
          this.applyDamage(target, penetrationHpCost(tType.hp, w.damage, overmatchShift(z)), i, 'direct', w.id);
          if (this.alive[target] === 1) this.rollComponent(target, z, this.rng.nextU32(i));
        } else {
          // GH-560 (S-1): a bounce that could have come through restarts the regen delay (gun-path test).
          if (w.splash > 0 || w.penetration >= tType.armorSide) this.lastDamagedTick[target] = this.tickCount;
          this.applySuppression(
            target,
            fx.mul(w.suppPerMiss, BOUNCE_SUPP_MULT),
            true,
            this.side[i],
            this.posX[i],
            this.posY[i],
          );
        }
      }
      if (w.splash > 0) {
        this.splashDirect(this.posX[target], this.posY[target], w.splash, w.damage, w.suppPerMiss, i, target, w.id, before, evFrom);
      }
      this.destroy(i, target, 'spent', w.id);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // GH-7 S1: mission-declared explosive devices (`devices.ts`; design: the EOD and IED spec, GH-2791). A device is a row
  // of its own table, never a unit. Everything below is reached only once `addDevice` has run (`devLive`).
  // ---------------------------------------------------------------------------------------------

  /** Register a device type (config, like a unit type) and return its index. Registering sets no flag, so a world that
   *  registers the catalogue and places nothing hashes and steps exactly as before. */
  addDeviceType(json: DeviceTypeJson): number {
    for (const t of this.deviceTypes) if (t.id === json.id) throw new Error(`addDeviceType: ${json.id} is already registered`);
    this.deviceTypes.push(deviceTypeFromJson(json));
    return this.deviceTypes.length - 1;
  }

  /** The index of registered device type `id`, or -1. */
  deviceTypeIndex(id: string): number {
    for (let k = 0; k < this.deviceTypes.length; k++) if (this.deviceTypes[k].id === id) return k;
    return -1;
  }

  /** Devices placed so far, spent ones included (a spent device keeps its slot). */
  get deviceCount(): number {
    return this.dvCount;
  }

  /** True while device `d` is armed. */
  deviceAlive(d: number): boolean {
    return d >= 0 && d < this.dvCount && this.dvAlive[d] === 1;
  }

  /** Device `d`'s placement, for the runtime and the renderer: tile centre (Q16.16), type id and owning side. */
  deviceInfo(d: number): { x: Fx; y: Fx; typeId: string; owner: number } {
    if (d < 0 || d >= this.dvCount) throw new Error(`deviceInfo: no device ${d}`);
    return { x: this.dvX[d], y: this.dvY[d], typeId: this.deviceTypes[this.dvType[d]].id, owner: this.dvOwner[d] };
  }

  /**
   * Place an armed device of registered type `typeId` at the centre of tile (`tx`, `ty`), owned by `owner` (0 or 1).
   * Load-time only, like a tunnel route: it refuses once the first tick has run, so nothing outside the sim can plant one
   * mid-match (invariant 4). Refuses a blocked or off-map tile, an unknown type and a full table. Sets `devLive`.
   * Returns the device's index.
   */
  addDevice(typeId: string, tx: number, ty: number, owner: number): number {
    if (this.tickCount !== 0) throw new Error('addDevice: devices are placed before the first tick');
    const type = this.deviceTypeIndex(typeId);
    if (type < 0) throw new Error(`addDevice: unknown device type ${typeId}`);
    if (owner !== 0 && owner !== 1) throw new Error('addDevice: owner must be side 0 or 1');
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) {
      throw new Error(`addDevice: tile (${tx}, ${ty}) is off the map`);
    }
    if (this.blocked[ty * this.width + tx] !== 0) throw new Error(`addDevice: tile (${tx}, ${ty}) is blocked`);
    if (this.dvCount >= MAX_DEVICES) throw new Error(`addDevice: at most ${MAX_DEVICES} devices`);
    const d = this.dvCount++;
    this.dvAlive[d] = 1;
    this.dvX[d] = fx.add(fx.fromInt(tx), HALF);
    this.dvY[d] = fx.add(fx.fromInt(ty), HALF);
    this.dvType[d] = type;
    this.dvOwner[d] = owner;
    // The owner knows where it put it (§4.1).
    this.dvContact[owner * MAX_DEVICES + d] = ONE;
    this.dvContactState[owner * MAX_DEVICES + d] = 2;
    this.devLive = true;
    return d;
  }

  /** GH-7 S2: side `side`'s contact state on device `d`: 0 unseen, 1 suspected, 2 identified. */
  deviceContactLevel(side: number, d: number): 0 | 1 | 2 {
    if (d < 0 || d >= this.dvCount || (side !== 0 && side !== 1)) return 0;
    return this.dvContactState[side * MAX_DEVICES + d] as 0 | 1 | 2;
  }

  /** GH-7 S2: side `side`'s confidence on device `d`, Q16.16. */
  deviceContact(side: number, d: number): Fx {
    if (d < 0 || d >= this.dvCount || (side !== 0 && side !== 1)) return 0;
    return this.dvContact[side * MAX_DEVICES + d];
  }

  /**
   * GH-7 S2: start device `d` identified for `side`, the ledger's reveal (§4.4: a device whose tag last mission's recon
   * marked). Load-time only, like `addDevice`, so nothing outside the sim can reveal one mid-match (invariant 4). No event and
   * no halt: it is what the side knew before the bell, not a find.
   */
  revealDevice(d: number, side: number): void {
    if (this.tickCount !== 0) throw new Error('revealDevice: devices are revealed before the first tick');
    if (d < 0 || d >= this.dvCount) throw new Error(`revealDevice: no device ${d}`);
    if (side !== 0 && side !== 1) throw new Error('revealDevice: side must be 0 or 1');
    this.dvContact[side * MAX_DEVICES + d] = ONE;
    this.dvContactState[side * MAX_DEVICES + d] = 2;
  }

  /**
   * GH-7 S2: the device contact ladder (§4.2), at the end of stepDetection, after the tunnel ladder. For each armed device and
   * each side that has not identified it (the owner has, from placement): a `defuse` carrier's search identifies it at once; otherwise the side's
   * eyes accrue on it, or the contact decays. Identified latches (D4). Arithmetic over positions only: no random draw.
   */
  private stepDeviceContact(): void {
    for (let d = 0; d < this.dvCount; d++) {
      if (this.dvAlive[d] === 0) continue;
      const x = this.dvX[d];
      const y = this.dvY[d];
      const tx = x >> 16;
      const ty = y >> 16;
      const signature = this.deviceTypes[this.dvType[d]].signature;
      for (let s = 0; s < 2; s++) {
        const k = s * MAX_DEVICES + d;
        // Identified latches (D4), and the owner holds identified from placement, so its own side never looks.
        if (this.dvContactState[k] === 2) continue;
        // 1. Search: the lowest-id carrier that qualifies is the finder.
        let finder = -1;
        let strength = 0;
        for (let i = 0; i < this.count; i++) {
          if (!this.deviceEye(i, s)) continue;
          const dSq = distSqFx(fx.sub(x, this.posX[i]), fx.sub(y, this.posY[i]));
          const type = this.unitTypes[this.typeIdx[i]];
          const searches = type.canDefuse && this.pinned[i] === 0 && dSq <= DEVICE_SEARCH_RANGE_SQ;
          if (!searches && dSq > DEVICE_EYE_RANGE_SQ) continue;
          if (this.losRay(this.posX[i] >> 16, this.posY[i] >> 16, tx, ty) < 0) continue;
          if (searches) {
            finder = i;
            break;
          }
          // 2. Eyes: optics x signature x a linear falloff to zero at the eyes' range (the cut-off above keeps it >= 0).
          const falloff = fx.sub(ONE, fx.div(fx.sqrt(dSq), DEVICE_EYE_RANGE));
          strength = fx.add(strength, fx.mul(fx.mul(type.optics, signature), falloff));
        }
        if (finder >= 0) {
          this.identifyDevice(s, d, finder);
          continue;
        }
        if (strength > 0) {
          const p = fx.sub(ONE, fx.expNeg(fx.mul(K_DEVICE, fx.mul(strength, DT))));
          const c = this.dvContact[k];
          this.dvContact[k] = fx.add(c, fx.mul(fx.sub(ONE, c), p));
        } else {
          this.dvContact[k] = fx.mul(this.dvContact[k], CONTACT_DECAY);
        }
        const c = this.dvContact[k];
        const st = this.dvContactState[k];
        if (c >= IDENTIFIED_AT) {
          this.identifyDevice(s, d, -1);
        } else if (st < 1 && c >= SUSPECTED_AT) {
          this.dvContactState[k] = 1;
          this.pendingEvents.push({ kind: 'deviceContact', tick: this.tickCount, side: s, device: d, level: 'suspected', observer: -1 });
        } else if (st === 1 && c < LOST_AT) {
          this.dvContactState[k] = 0;
          this.pendingEvents.push({ kind: 'deviceContact', tick: this.tickCount, side: s, device: d, level: 'lost', observer: -1 });
        }
      }
    }
  }

  /** GH-7 S2: may unit `i` look for a device on behalf of side `s`? A living ground unit of that side standing on the
   *  surface and not down wounded: the trigger's own test, so whoever can set a device off can also find it. */
  private deviceEye(i: number, s: number): boolean {
    return (
      this.alive[i] === 1 &&
      this.side[i] === s &&
      this.onSurface(i) &&
      !this.isAirborne(i) &&
      this.woundState[i] === WOUND_NONE
    );
  }

  /**
   * GH-7 S2: side `s` identifies device `d` (found by `observer`, or -1 for eyes): the state latches at identified, the event is
   * pushed, and then stop on find (decision D14): every unit of `s` that is moving on the surface within DEVICE_HALT_RANGE_SQ of
   * the device halts, as a `halt` order halts it, before stepMovement can carry it a step nearer. Runs once per side and device,
   * since identified latches, so a later order is never halted again by the same device.
   */
  private identifyDevice(s: number, d: number, observer: number): void {
    const k = s * MAX_DEVICES + d;
    this.dvContact[k] = ONE;
    this.dvContactState[k] = 2;
    this.pendingEvents.push({ kind: 'deviceContact', tick: this.tickCount, side: s, device: d, level: 'identified', observer });
    const x = this.dvX[d];
    const y = this.dvY[d];
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.side[i] !== s || this.moving[i] === 0) continue;
      if (!this.onSurface(i) || this.isAirborne(i)) continue;
      // GH-7 S3: a team under a `defuse` order on this device is walking to it on purpose.
      if (this.defuseOrder[i] === d) continue;
      if (distSqFx(fx.sub(x, this.posX[i]), fx.sub(y, this.posY[i])) > DEVICE_HALT_RANGE_SQ) continue;
      // The halt order's own steps for one unit: out of its formation, its ordered target dropped (a chase is a walk), a medic
      // PARKED as a halt parks him (else stepMedics, before stepMovement, walks him on to his casualty this very tick), halted.
      if (this.fmLive) this.fmForget(i);
      this.focusTarget[i] = -1;
      this.focusLost[i] = 0;
      if (this.woundLive && this.unitTypes[this.typeIdx[i]].rescue !== null) {
        this.medState[i] = MED_IDLE;
        this.medTarget[i] = -1;
        this.medTimer[i] = -1;
      }
      this.defuseOrder[i] = -1; // GH-7 S3: halted on the way to ANOTHER device, as the halt order would end it
      this.defuseTicks[i] = 0;
      if (this.repairLive) this.repairTarget[i] = -1; // GH-10 x GH-7 (save epoch 11): a repairer off its job, as the halt order takes it (else stepRepairers walks him on this tick)
      this.haltUnit(i);
    }
  }

  /** GH-7 S1: once a tick, directly after `stepMovement`, so a device answers where units stand this tick. Devices in
   *  index order; for each, the lowest-id eligible unit inside its trigger radius sets it off. */
  private stepDevices(): void {
    const n = this.count;
    for (let d = 0; d < this.dvCount; d++) {
      if (this.dvAlive[d] === 0) continue;
      const triggerSq = this.deviceTypes[this.dvType[d]].triggerSq;
      const x = this.dvX[d];
      const y = this.dvY[d];
      const owner = this.dvOwner[d];
      for (let i = 0; i < n; i++) {
        if (this.alive[i] === 0) continue;
        const s = this.side[i];
        // The owner's own never set it off, nor do civilians (side 2; the lead's D5).
        if (s === owner || s > 1) continue;
        // Below ground, inside a building or aboard a carrier: not on the ground (the carrier itself is checked as a unit).
        if (this.tunnelIn[i] >= 0 || this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0) continue;
        if (this.isAirborne(i)) continue;
        // A wounded man lying on the spot (GH-707) does not set anything off.
        if (this.woundState[i] !== WOUND_NONE) continue;
        if (distSqFx(fx.sub(this.posX[i], x), fx.sub(this.posY[i], y)) > triggerSq) continue;
        this.detonateDevice(d, i);
        break;
      }
    }
  }

  /** Device `d` goes off under unit `trigger`: the direct effect, the splash, the event. Credits nobody (`by` -1). Every
   *  draw is on the device's own stream (`dvRng`); a soft trigger draws nothing. */
  private detonateDevice(d: number, trigger: number): void {
    const t = this.deviceTypes[this.dvType[d]];
    const x = this.dvX[d];
    const y = this.dvY[d];
    this.dvAlive[d] = 0;
    // GH-2935 (the lead, 22 Dec): men this blast wounds survive this same blast. The direct effect below can drop the
    // trigger's men as wounded bodies (`fallMan`), spawned at the trigger's feet with ids from here up; the splash is
    // bounded to the ids that existed before it, so it never reaches them. A later blast, or later fire, still can. A man put
    // down IN PLACE keeps his old id (a civilian; a rider the trigger's bail-out downs, GH-2975), which that bound cannot see:
    // `evFrom` is where this blast began in the tick's events, and the splash skips whoever went down since.
    const before = this.count;
    const evFrom = this.pendingEvents.length;
    // GH-2935: the trigger reports the contact to its formation FIRST. The direct effect below can kill it, and a dead unit has
    // already left its group (`fmForget` in `destroy`), so a contact raised after would reach nobody: the Column behind a lead
    // squad killed on a device would walk on.
    if (this.fmLive) this.fmPend(trigger, x, y);
    const tType = this.unitTypes[this.typeIdx[trigger]];
    if (tType.isSoft) {
      this.pendingEvents.push({ kind: 'deviceDetonated', tick: this.tickCount, device: d, typeId: t.id, x, y, trigger });
      this.applyDamage(trigger, t.damage, -1, 'splash', '');
    } else {
      // The lead's D6: the lowest of the three arcs, the stand-in for a belly the game has no arc for.
      let armor = tType.armorFront;
      if (tType.armorSide < armor) armor = tType.armorSide;
      if (tType.armorRear < armor) armor = tType.armorRear;
      const z = penZ(t.penetration, armor);
      const pPen = fx.normCdf(z);
      const roll = streamNextU32(this.dvRng, d) >>> 16;
      const penetrated = roll < pPen;
      this.pendingEvents.push({
        kind: 'deviceDetonated',
        tick: this.tickCount,
        device: d,
        typeId: t.id,
        x,
        y,
        trigger,
        hull: { effectiveArmor: armor, penetration: t.penetration, pPen, roll, penetrated },
      });
      if (penetrated) {
        this.applyDamage(trigger, penetrationHpCost(tType.hp, t.damage, overmatchShift(z)), -1, 'direct', '');
        if (this.alive[trigger] === 1) this.rollComponent(trigger, z, streamNextU32(this.dvRng, d));
      } else {
        // As the kamikaze's bounce: a blast that could have come through restarts the regen delay, and shakes the crew.
        this.lastDamagedTick[trigger] = this.tickCount;
        this.applySuppression(trigger, fx.mul(t.suppression, BOUNCE_SUPP_MULT), true, -1, x, y);
      }
    }
    // No side filter: the owner's own soft units in the radius are hurt too, and every hull in it is shaken.
    this.splashDirect(x, y, t.splash, t.damage, t.suppression, -1, trigger, '', before, evFrom);
  }

  // ---------------------------------------------------------------------------------------------
  // GH-972: group orders that spread. Everything below is reached only from a `garrison` command with
  // `spread`, a `load` command with `carriers`, or a unit whose `spreadGoal` is set. Integer distance
  // (`distSqFx`), ties by entity or structure id, scans in index order: no float, no RNG, nothing a second
  // machine could resolve differently. See docs/agent-notes/sim-and-orders.md.
  // ---------------------------------------------------------------------------------------------

  /** The filters a `garrison` order applies to each id (alive, standing, able to garrison). */
  private canGarrisonOrder(id: number): boolean {
    if (id < 0 || id >= this.count) return false;
    if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1) return false;
    return this.unitTypes[this.typeIdx[id]].canGarrison;
  }

  /** GH-3405: `s` fell (or was taken down) between the order being given and being applied, or a mission gave its stance
   *  late. Nothing changes for anyone: the refusal is reported once, if a unit named could have gone in. */
  private refuseGarrison(ids: readonly number[], s: number): void {
    for (const id of ids) {
      if (!this.canGarrisonOrder(id)) continue;
      this.pendingEvents.push({ kind: 'garrisonRefused', tick: this.tickCount, side: this.side[id], structure: s, reason: 'gone' });
      return;
    }
  }

  /** Send one unit to walk into structure `s`; the body `garrison` always had. */
  private sendToGarrison(id: number, s: number, spread: boolean): void {
    if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
    this.boardGoal[id] = -1; // a garrison order replaces a pending `load`, as move, halt and attack do
    this.defuseOrder[id] = -1; // GH-7 S3: and a defuse (a team inside cannot work a device outside)
    this.defuseTicks[id] = 0;
    this.breachOrderEnds(id); // GH-3031: and a breach (a plain demolition keeps today's behaviour)
    const gx = this.stCx[s];
    const gy = this.stCy[s];
    this.garrisonGoal[id] = s;
    this.spreadGoal[id] = spread ? 1 : 0;
    this.goalX[id] = gx;
    this.goalY[id] = gy;
    this.fieldRef[id] = this.fieldToward(id, fx.toInt(gx), fx.toInt(gy));
    this.moving[id] = 1;
    this.attackMove[id] = 0;
    this.sweepOrder[id] = 0;
    this.engaging[id] = 0;
    this.stance[id] = 0;
  }

  /**
   * What the buildings already owe: per structure, the units walking to it that are not inside yet
   * (`reserved`), and which side holds it (`held`: -1 empty, a side, or 3 when mixed). `skip` names ids
   * whose goals the caller is about to rewrite, so they do not count against themselves.
   */
  private garrisonLedger(skip: Uint8Array | null): void {
    const n = this.structureCount_;
    if (this.ledReserved.length < n) {
      this.ledReserved = new Int32Array(n);
      this.ledHeld = new Int8Array(n);
    }
    this.ledReserved.fill(0, 0, n);
    this.ledHeld.fill(-1, 0, n);
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      const inside = this.garrisonedIn[i];
      if (inside >= 0) {
        const h = this.ledHeld[inside];
        this.ledHeld[inside] = h === -1 || h === this.side[i] ? this.side[i] : 3;
        continue;
      }
      const g = this.garrisonGoal[i];
      if (g >= 0 && (skip === null || skip[i] === 0)) this.ledReserved[g]++;
    }
  }

  /**
   * Seats `side` could still take in structure `c` right now: 0 for anything standing but not open to it
   * (dead, unfinished, no slots, owned by the other side, held by anyone else's men, or a protected site
   * that the player did not name themselves). Free slots minus the units already on their way.
   */
  private spreadRoom(c: number, side: number, named: boolean): number {
    if (c < 0 || c >= this.structureCount_ || this.stAlive[c] === 0) return 0;
    if (this.stProgress[c] < ONE) return 0;
    const slots = this.structureTypes[this.stTypeIdx[c]].garrisonSlots;
    if (slots === 0) return 0;
    const owner = this.stOwner[c];
    if ((owner === 0 || owner === 1) && owner !== side) return 0;
    if (this.ledHeld[c] !== -1 && this.ledHeld[c] !== side) return 0;
    if (!named && this.isProtected(c)) return 0;
    const free = slots - this.stOccupants[c] - this.ledReserved[c];
    return free > 0 ? free : 0;
  }

  /**
   * A group `garrison` (GH-972). The eligible units are shared out across the named structure `s0` and the
   * nearest open ones in reach, ROUND-ROBIN: each building in turn (the named one first, then by distance
   * from it, ties by structure id) takes the unit nearest to it (ties by entity id), until the seats or the
   * units run out. The buildings used are the fewest that hold the group, so a group that fits the named
   * building all goes there, exactly as before. A unit with no seat anywhere in reach is left with today's
   * order: walk to `s0` and wait at its door (and, flagged, move on if a seat opens nearby).
   */
  private garrisonSpread(ids: number[], s0: number): void {
    const units: number[] = [];
    const seen = new Uint8Array(this.count);
    for (const id of ids) {
      if (!this.canGarrisonOrder(id) || seen[id] === 1) continue;
      seen[id] = 1;
      units.push(id);
    }
    if (units.length === 0) return;
    // Out of any building first, as the plain order does, so the seats counted below are real.
    for (const id of units) if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
    this.spreadLive = true;
    const side = this.side[units[0]];
    this.garrisonLedger(seen);
    // The named building, then the rest of the buildings in reach, nearest first.
    const order: number[] = [];
    const room: number[] = [];
    const named = this.spreadRoom(s0, side, true);
    let total = named;
    if (named > 0) {
      order.push(s0);
      room.push(named);
    }
    if (total < units.length) {
      const near: number[] = [];
      for (let c = 0; c < this.structureCount_; c++) {
        if (c === s0 || this.spreadRoom(c, side, false) === 0) continue;
        const d = distSqFx(fx.sub(this.stCx[c], this.stCx[s0]), fx.sub(this.stCy[c], this.stCy[s0]));
        if (d > SPREAD_REACH_SQ) continue;
        // Insertion sort on (distance, id); `c` ascends, so equal distances keep id order.
        let k = near.length;
        near.push(c);
        while (k > 0) {
          const o = near[k - 1];
          const od = distSqFx(fx.sub(this.stCx[o], this.stCx[s0]), fx.sub(this.stCy[o], this.stCy[s0]));
          if (od <= d) break;
          near[k] = o;
          k--;
        }
        near[k] = c;
      }
      for (const c of near) {
        if (total >= units.length) break;
        const r = this.spreadRoom(c, side, false);
        order.push(c);
        room.push(r);
        total += r;
      }
    }
    const where = new Int32Array(units.length).fill(-1);
    let left = units.length;
    let progressed = true;
    while (left > 0 && progressed) {
      progressed = false;
      for (let k = 0; k < order.length && left > 0; k++) {
        if (room[k] === 0) continue;
        const c = order[k];
        let best = -1;
        let bestD = 0;
        for (let u = 0; u < units.length; u++) {
          if (where[u] !== -1) continue;
          const id = units[u];
          const d = distSqFx(fx.sub(this.posX[id], this.stCx[c]), fx.sub(this.posY[id], this.stCy[c]));
          if (best === -1 || d < bestD || (d === bestD && id < units[best])) {
            best = u;
            bestD = d;
          }
        }
        where[best] = c;
        room[k]--;
        left--;
        progressed = true;
      }
    }
    for (let u = 0; u < units.length; u++) {
      this.sendToGarrison(units[u], where[u] === -1 ? s0 : where[u], true);
    }
  }

  /**
   * A flagged unit whose building is full looks for the open one nearest to it within reach of that building
   * (ties by structure id), counting the units already walking to each, and walks there instead. False, and
   * nothing written, when there is none: it then keeps today's behaviour (wait at the door, order kept).
   */
  private redirectSpread(i: number, s: number): boolean {
    const side = this.side[i];
    let best = -1;
    let bestD = 0;
    for (let c = 0; c < this.structureCount_; c++) {
      if (c === s || this.spreadRoom(c, side, false) === 0) continue;
      // In reach of the building it was bound for; nearest to where the unit is now.
      if (distSqFx(fx.sub(this.stCx[c], this.stCx[s]), fx.sub(this.stCy[c], this.stCy[s])) > SPREAD_REACH_SQ) continue;
      const d = distSqFx(fx.sub(this.posX[i], this.stCx[c]), fx.sub(this.posY[i], this.stCy[c]));
      if (best === -1 || d < bestD) {
        best = c;
        bestD = d;
      }
    }
    if (best === -1) return false;
    if (this.ledReserved[s] > 0) this.ledReserved[s]--;
    this.ledReserved[best]++;
    this.sendToGarrison(i, best, true);
    return true;
  }

  /** The filters a `load` order applies to each rider id. */
  private canBoardOrder(id: number, car: number): boolean {
    if (id < 0 || id >= this.count) return false;
    if (this.alive[id] === 0 || this.routed[id] === 1 || this.prisoner[id] === 1 || id === car) return false;
    // Only dismounted elements ride. This also covers vehicle stacking,
    // since no carrier is a foot role.
    if (!this.unitTypes[this.typeIdx[id]].canEmbark) return false;
    // GH-2201: deliberately NOT `carryRoleOk` here. A ground carrier whose `can_carry` refuses the rider
    // (a medic team's stretcher seat, an ambulance) still draws the walk a player orders. A fleeing resident is no
    // longer sent to one (GH-2206: CivilianFlight asks `wouldSeat` first), but the ground order is its own change
    // with its own playtest read; only the air path is gated (`airLoadOrder`).
    if (this.carriedBy[id] >= 0) return false;
    // GH-707 D3: a carrying medic boards nothing (canSeat refuses him too); refused here
    // so he is not walked to a hull that will never take him.
    if (this.unitTypes[this.typeIdx[id]].rescue !== null && this.passengers[id] > 0) return false;
    return true;
  }

  /** Send one rider to walk to carrier `car` (whose position, or LZ, is `gx, gy`); the body `load` always had. */
  private sendToCarrier(id: number, car: number, gx: Fx, gy: Fx): void {
    if (this.garrisonedIn[id] >= 0) this.leaveStructure(id);
    this.defuseOrder[id] = -1; // GH-7 S3: boarding ends a defuse (nobody works a device from inside a hull)
    this.defuseTicks[id] = 0;
    this.breachOrderEnds(id); // GH-3031: and a breach
    this.boardGoal[id] = car;
    this.wpCount[id] = 0;
    this.goalX[id] = gx;
    this.goalY[id] = gy;
    this.fieldRef[id] = this.fieldFor(fx.toInt(gx), fx.toInt(gy), this.domainOf(id));
    this.moving[id] = 1;
    this.attackMove[id] = 0;
    this.sweepOrder[id] = 0;
    this.stance[id] = 0;
  }

  /** The ground carriers a group `load` may share riders across: the named one first, then the others in
   *  the order the player's list gave them, each once, alive, with seats, on the surface. */
  private loadSpreadSet(car: number, others: number[]): number[] {
    const set: number[] = [];
    const take = (c: number): void => {
      if (c < 0 || c >= this.count || this.alive[c] === 0 || set.includes(c)) return;
      const t = this.unitTypes[this.typeIdx[c]];
      if (t.transportSlots === 0 || t.isAirCarrier || this.tunnelIn[c] >= 0) return;
      set.push(c);
    };
    take(car);
    for (const c of others) take(c);
    return set;
  }

  /**
   * A group `load` (GH-972). Riders are shared out across `set` by free seats (seats minus passengers
   * minus riders already walking there), ROUND-ROBIN: the carrier nearest to any rider goes first (ties by
   * id), and each carrier in turn takes the rider nearest to it that it can seat (ties by id). Each rider
   * then walks to its OWN carrier, so the squads gather around their own hull instead of one. A rider no
   * carrier has a seat for keeps today's order: walk to the named carrier `car`.
   */
  private loadSpread(ids: number[], car: number, set: number[]): void {
    const riders: number[] = [];
    const seen = new Uint8Array(this.count);
    for (const id of ids) {
      if (!this.canBoardOrder(id, car) || seen[id] === 1) continue;
      seen[id] = 1;
      riders.push(id);
    }
    if (riders.length === 0) return;
    const reserved = new Int32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const g = this.boardGoal[i];
      if (g >= 0 && this.alive[i] === 1 && this.carriedBy[i] < 0 && seen[i] === 0) reserved[g]++;
    }
    const room = new Int32Array(set.length);
    const near = new Int32Array(set.length);
    for (let k = 0; k < set.length; k++) {
      const c = set[k];
      const free = this.unitTypes[this.typeIdx[c]].transportSlots - this.passengers[c] - reserved[c];
      room[k] = free > 0 ? free : 0;
      let best = 0x7fffffff;
      for (const id of riders) {
        const d = distSqFx(fx.sub(this.posX[c], this.posX[id]), fx.sub(this.posY[c], this.posY[id]));
        if (d < best) best = d;
      }
      near[k] = best;
    }
    // Nearest carrier first; set order (named first) breaks ties, and `set` never repeats a carrier.
    const rota: number[] = [];
    for (let k = 0; k < set.length; k++) {
      let j = rota.length;
      rota.push(k);
      while (j > 0 && (near[rota[j - 1]] > near[k] || (near[rota[j - 1]] === near[k] && set[rota[j - 1]] > set[k]))) {
        rota[j] = rota[j - 1];
        j--;
      }
      rota[j] = k;
    }
    const where = new Int32Array(riders.length).fill(-1);
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const k of rota) {
        if (room[k] === 0) continue;
        const c = set[k];
        let best = -1;
        let bestD = 0;
        for (let u = 0; u < riders.length; u++) {
          const id = riders[u];
          if (where[u] !== -1 || !this.seatEligible(c, id, false)) continue;
          const d = distSqFx(fx.sub(this.posX[c], this.posX[id]), fx.sub(this.posY[c], this.posY[id]));
          if (best === -1 || d < bestD || (d === bestD && id < riders[best])) {
            best = u;
            bestD = d;
          }
        }
        if (best === -1) continue;
        where[best] = c;
        room[k]--;
        progressed = true;
      }
    }
    for (let u = 0; u < riders.length; u++) {
      const c = where[u] === -1 ? car : where[u];
      this.sendToCarrier(riders[u], c, this.posX[c], this.posY[c]);
    }
  }

  /** GH-3057: whether a living man of any side but `side` is seated in structure `s`. */
  private enemySeatedIn(s: number, side: number): boolean {
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 1 && this.garrisonedIn[i] === s && this.side[i] !== side) return true;
    }
    return false;
  }

  private stepGarrison(): void {
    // GH-972: what the buildings owe, built the first tick a flagged unit needs it and kept for the rest of
    // the pass (a redirect updates it, so two units do not pick the same last seat).
    let ledBuilt = false;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      const s = this.garrisonGoal[i];
      if (s < 0 || this.garrisonedIn[i] >= 0) continue;
      if (this.stAlive[s] === 0) {
        this.garrisonGoal[i] = -1;
        continue;
      }
      const type = this.structureTypes[this.stTypeIdx[s]];
      const atDoor = this.structDistSq(s, this.posX[i], this.posY[i]) <= GARRISON_ENTER_RANGE_SQ;
      // GH-3057 (the lead's ruling, 22 Dec 2026; design GH-3032 rule A): a man is refused at the door of a house in
      // which a living man of the other side is seated. A LIVE scan, not the cached ledger (`enterStructure` never
      // updates it): this loop runs by ascending id and a man who gets in is seated at once, so when two enemies reach
      // one empty door in the same tick the lower id enters and the higher is refused. Checked BEFORE the full test, so
      // a man at a full enemy house does not queue. Nothing is written for a man who has not reached the door, so the
      // order itself is never refused and gives nothing away.
      if (atDoor && this.stOccupants[s] > 0 && this.enemySeatedIn(s, this.side[i])) {
        // A spread order goes to the nearest open house in reach, as it does at a full one; with none, he stands.
        if (this.spreadGoal[i] === 1) {
          // Rebuilt, not reused: a man who entered a house earlier in this pass counts once in `stOccupants` and
          // again in the cached `ledReserved`, which would make a free seat look taken and drop this man's goal.
          this.garrisonLedger(null);
          ledBuilt = true;
          if (this.redirectSpread(i, s)) continue;
        }
        this.garrisonGoal[i] = -1;
        this.spreadGoal[i] = 0;
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        this.wpCount[i] = 0; // he stands: a shift-queued leg would otherwise sit unwalked
        continue;
      }
      if (this.stOccupants[s] >= type.garrisonSlots) {
        // GH-972: a unit from a group order does not wait on a building that is full, walking or at the
        // door: it goes to the nearest one with room in reach. Staggered by id (one look in eight ticks)
        // so a crowd with nowhere to go costs a scan per unit per 0.4 s, not per tick; a unit with nowhere
        // to go falls through to today's behaviour below.
        if (this.spreadGoal[i] === 1 && ((this.tickCount + i) & 7) === 0) {
          if (!ledBuilt) {
            this.garrisonLedger(null);
            ledBuilt = true;
          }
          if (this.redirectSpread(i, s)) continue;
        }
        // Full: wait at the door, stopped, with the order kept (B3, ruling
        // 2026-10-14). A unit left `moving` pressed on the wall for good --
        // a halt-to-fire man never knelt, so never fired. Stopped, stepBrace
        // kneels him and stepCombat lets him shoot; this loop still runs
        // every tick, so he walks in the tick a slot frees.
        if (atDoor && this.moving[i] === 1) {
          this.moving[i] = 0;
          this.fieldRef[i] = -1;
        }
        continue;
      }
      if (atDoor) this.enterStructure(i, s);
    }
  }

  /**
   * Demolition: a sapper team that holds position beside a building sets
   * charges. Moving loses the work — the tension is that the safest place to
   * stand is exactly where the defenders are shooting.
   */
  private stepDemolition(): void {
    const tight = this.setupActive;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      // The automatic branch below sets charges wherever a demolisher merely
      // holds station — no order, so neither the command filter nor
      // putInTunnel's bundle clear can reach it. A buried team is stationary
      // by definition and would quietly raze the shed above its route.
      if (this.tunnelIn[i] >= 0) continue;
      const type = this.unitTypes[this.typeIdx[i]];
      // GH-3031: a unit on a breach order is admitted whether or not it is a demolisher.
      const breaching = this.breachLive && this.demoMode[i] === DEMO_MODE_BREACH;
      if (!type.canDemolish && !breaching) continue;
      // GH-976 (R0.5): weapons tight. No charge is set before the bell, wherever the team halts.
      if (tight) {
        this.demoTicks[i] = 0;
        this.demoTarget[i] = -1;
        continue;
      }
      // Arrival, for a unit under orders. A `demolish` order aims the unit at
      // the building's centre, which is inside its own footprint and so can
      // never be stood on: `moving` never clears on its own. The wall-slide
      // then freezes the blocked axis while still stepping the free one by a
      // share that decays toward zero without reaching it, so the unit counts
      // as displaced for hundreds of ticks and the charges below are thrown
      // away every one of them. Left alone it does start eventually — once the
      // residual step underflows the fixed-point grid — which read as a dozer
      // parked against a wall doing nothing for the better part of a minute.
      //
      // Being in range IS arrival for this purpose, so stop. Garrison has the
      // same unreachable goal and answers it the same way: stepGarrison acts on
      // distance, and entering halts the unit.
      if (
        this.moving[i] === 1 &&
        this.demolishOrder[i] >= 0 &&
        this.stAlive[this.demolishOrder[i]] === 1 &&
        this.structDistSq(this.demolishOrder[i], this.posX[i], this.posY[i]) <= DEMO_RANGE_SQ
      ) {
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
      }
      // Charges go in while the team is stationary — being ordered *at* a
      // building counts, since they stop against its wall.
      if (this.displaced[i] === 1 || this.pinned[i] === 1 || this.garrisonedIn[i] >= 0) {
        this.demoTicks[i] = 0;
        this.demoTarget[i] = -1;
        continue;
      }
      // A designation outlives arrival but not the building: once it is rubble
      // the order has been carried out and must not latch onto a neighbour.
      const ordered = this.demolishOrder[i];
      if (ordered >= 0 && this.stAlive[ordered] === 0) this.demolishOrder[i] = -1;
      // GH-3031: a breach whose building is gone, or whose order was cleared elsewhere, is over. It never falls through
      // to the automatic search below, on this tick or (a demolisher is held) on a later one: that search would level
      // whatever stands beside the team.
      if (breaching && this.demolishOrder[i] < 0) {
        this.endBreachHeld(i);
        continue;
      }

      let best = -1;
      if (this.demolishOrder[i] >= 0) {
        // Explicitly designated: the protected-site rule below does not apply,
        // because somebody gave the order and the ROE bill lands on them. Note
        // there is no fallback to the automatic search — a unit under orders
        // for one building must not quietly demolish another on the way past,
        // so if it is still walking, `best` simply stays -1.
        const s = this.demolishOrder[i];
        const blocked = this.stOccupants[s] > 0 && this.friendlyInside(s, this.side[i]);
        const inReach = this.structDistSq(s, this.posX[i], this.posY[i]) <= DEMO_RANGE_SQ;
        // GH-3031: a building with no enemy inside has nothing to breach. The order ends with no charge and no cost, at
        // the wall (never on the walk, where the team cannot know) and on any tick of the clock.
        if (breaching && inReach && !this.structureTypes[this.stTypeIdx[s]].perTile && !this.enemyInside(s, this.side[i])) {
          this.endBreachHeld(i);
          continue;
        }
        if (!blocked && inReach) {
          best = s;
        }
      } else if (this.breachLive && this.demoMode[i] === DEMO_MODE_BREACHED) {
        // GH-3031: since its last breach this squad sets no charge on its own initiative; `best` stays -1 until an order
        // that sends it somewhere releases it (`breachOrderEnds`). `halt`, a held stance and a fire order do not (`breachStops`).
      } else if (type.placed === null) {
        // A `placed` demolisher has no initiative (E6 G1): it sets a charge only on an explicit
        // `demolish` order, never because it halted beside a house. `best` stays -1.
        let bestD = DEMO_RANGE_SQ;
        for (let s = 0; s < this.structureCount_; s++) {
          if (this.stAlive[s] === 0) continue;
          // Protected sites are never levelled on a sapper's initiative, for
          // the same reason selectStructureTarget will not fire on one: charges
          // go in whenever a demolisher merely holds station, so without this a
          // dozer halted beside a mosque to let its escort catch up brings the
          // mosque down two seconds later and costs the player 30 ROE they
          // never spent. A `demolish` order is how you level one on purpose.
          if (this.structureTypes[this.stTypeIdx[s]].roePenalty >= PROTECTED_ROE) continue;
          // Nor a fence, for a plainer reason: a sapper or a dozer halted inside
          // its own compound would quietly eat the perimeter it is defending,
          // one panel every few seconds, and the player would never see why the
          // wall was falling down. Cutting your own wire is an order.
          if (this.structureTypes[this.stTypeIdx[s]].lowProfile) continue;
          // Nor the side's own field camp. Production deploys there and is
          // lost with it, and a demolisher that merely spawns or halts within
          // two tiles of it would level it on its own initiative before the
          // first order: Umm Zeitoun II's demo_squad, placed one tile off the
          // camp's footprint, brought the camp down at tick 100 and every
          // build card read 'field camp destroyed' for the rest of the mission
          // (2026-09-06). The scripted plan never saw it because it orders
          // the squad away at tick 20. Levelling your own camp is an order,
          // like cutting your own wire.
          if (this.stProducesFor[s] === this.side[i]) continue;
          // Nor a field work the side owns (#277): a `demo_squad` is both the engineer who
          // raises one and a demolisher, and standing beside its own site to build it would
          // otherwise bring the site down 100 ticks after staking. Razing your own works is an
          // order. An enemy's works (owner 1 against side 0) is fair game, as any building is.
          if (this.stOwner[s] === this.side[i]) continue;
          if (this.stOccupants[s] > 0 && this.friendlyInside(s, this.side[i])) continue;
          const d = this.structDistSq(s, this.posX[i], this.posY[i]);
          if (d <= bestD) {
            bestD = d;
            best = s;
          }
        }
      }
      if (best < 0) {
        this.demoTicks[i] = 0;
        this.demoTarget[i] = -1;
        continue;
      }
      if (this.demoTarget[i] !== best) {
        this.demoTarget[i] = best;
        this.demoTicks[i] = 0;
      }
      // GH-298 (officers S3): under an engineer officer's work site the job takes fewer ticks; the blade's per-tick
      // bite below divides by the same count, so the total is unchanged. E6's placed charge is set in this branch, so it
      // inherits the rate with no code of its own.
      const baseNeed = breaching ? type.breachTicks : type.demolitionTicks;
      const demoNeed = this.officerLive ? workTicks(baseNeed, this.auraWorkRate[i]) : baseNeed;
      if (++this.demoTicks[i] >= demoNeed) {
        this.demoTicks[i] = 0;
        this.demoTarget[i] = -1;
        if (breaching && !this.structureTypes[this.stTypeIdx[best]].perTile) {
          // GH-3031: the charge fires and the building stands. Every breach order on it is done.
          this.fireBreach(i, best);
        } else if (breaching) {
          // A wall, fence or barrier: the tile falls, as a demolition's does (design section 3.2). The order is done, and a
          // demolisher is held off the automatic search as after any breach (the fence beside the gap is not next).
          this.endBreachHeld(i);
          this.destroyStructure(best, i);
        } else if (type.placed !== null) {
          // The charge is SET, not the building taken: it falls when the fuse runs out
          // (stepCharges). The order is done, and the carrier backs away on its own.
          this.setPlacedCharge(best, i, type.placed);
          this.demolishOrder[i] = -1;
          this.withdrawFromStructure(i, best, type.placed.withdraw);
        } else {
          this.destroyStructure(best, i);
        }
      } else if (type.bladeDemolition && !breaching) {
        // A blade takes a bite of the building every tick it works, so the
        // thing visibly comes apart and damage it has already taken counts.
        // Scaled to maxHp rather than remaining HP: a fresh building still
        // falls in exactly demolition_time_s, and one already shot to 40%
        // falls at tick 16 of 40 through damageStructure's own zero check.
        //
        // The bite deliberately does NOT run on the final tick. fx.div
        // truncates, so 39 bites always sum to less than maxHp and the
        // building always survives to the timer — which is what pins the
        // tick count exactly rather than letting rounding drift it.
        this.damageStructure(
          best,
          fx.div(this.stMaxHp[best], fx.fromInt(demoNeed)),
          i,
        );
      }
    }
  }

  /**
   * E6 G1: arm a placed charge on `s`, credited to `by`. A structure carries one charge: a
   * second carrier finishing its three seconds against an already-armed wall changes nothing
   * (the first fuse keeps burning, with the first carrier's name on it).
   */
  private setPlacedCharge(s: number, by: number, pc: PlacedCharge): void {
    if (this.stChargeTicks[s] > 0) return;
    this.placedLive = true;
    this.stChargeTicks[s] = pc.fuseTicks;
    this.stChargeBy[s] = by;
    this.pendingEvents.push({ kind: 'chargeSet', tick: this.tickCount, structure: s, by, fuseTicks: pc.fuseTicks });
  }

  /**
   * E6 G1: walk unit `i` `tiles` away from structure `s`'s centre, along the line from the
   * centre through the unit (due +x when it stands exactly on the centre), to the nearest open
   * tile of its own domain. Integer maths and the one open-tile search, so the retreat is the
   * same on every machine. Allocation-free (snapOpenTile).
   */
  private withdrawFromStructure(i: number, s: number, tiles: Fx): void {
    const dx = fx.sub(this.posX[i], this.stCx[s]);
    const dy = fx.sub(this.posY[i], this.stCy[s]);
    const len = fx.sqrt(distSqFx(dx, dy));
    let ux: Fx = ONE;
    let uy: Fx = 0;
    if (len > 0) {
      ux = fx.div(dx, len);
      uy = fx.div(dy, len);
    }
    const wx = this.clampX(fx.add(this.posX[i], fx.mul(ux, tiles)));
    const wy = this.clampY(fx.add(this.posY[i], fx.mul(uy, tiles)));
    const domain = this.domainOf(i);
    const tx = fx.toInt(wx);
    const ty = fx.toInt(wy);
    let gx = wx;
    let gy = wy;
    let gtx = tx;
    let gty = ty;
    if (!this.unitTypes[this.typeIdx[i]].isAir) {
      this.snapOpenTile(tx, ty, this.maskFor(domain));
      if (this.snapX !== tx || this.snapY !== ty) {
        gtx = this.snapX;
        gty = this.snapY;
        gx = fx.add(fx.fromInt(gtx), HALF);
        gy = fx.add(fx.fromInt(gty), HALF);
      }
    }
    this.wpCount[i] = 0;
    this.boardGoal[i] = -1;
    this.garrisonGoal[i] = -1;
    this.goalX[i] = gx;
    this.goalY[i] = gy;
    this.fieldRef[i] = this.fieldFor(gtx, gty, domain);
    this.moving[i] = 1;
    this.attackMove[i] = 0;
    this.sweepOrder[i] = 0;
    this.engaging[i] = 0;
    this.stance[i] = 0;
  }

  /**
   * E6 G1: burn every armed fuse one tick. At zero the structure falls (`destroyStructure`,
   * which also kills the garrison and shakes the neighbours) and THEN the blast goes off at its
   * centre (`splashDirect`): every soft unit within the radius takes damage and suppression, own
   * troops and civilians included. The carrier is the attribution whether or not it is still
   * alive, so ROE and veterancy read it the way they read any demolition: ids are never reused
   * and `side`/`typeIdx` outlive death. A structure that fell some other way first takes its
   * charge with it (`destroyStructure` clears it), with no blast and no event.
   */
  private stepCharges(): void {
    if (!this.placedLive) return;
    for (let s = 0; s < this.structureCount_; s++) {
      if (this.stChargeTicks[s] <= 0) continue;
      if (this.stAlive[s] === 0) {
        this.stChargeTicks[s] = 0;
        this.stChargeBy[s] = -1;
        continue;
      }
      if (--this.stChargeTicks[s] > 0) continue;
      const by = this.stChargeBy[s];
      this.stChargeBy[s] = -1;
      const pc = by >= 0 ? this.unitTypes[this.typeIdx[by]].placed : null;
      if (pc === null) continue;
      const cx = this.stCx[s];
      const cy = this.stCy[s];
      this.destroyStructure(s, by);
      this.pendingEvents.push({ kind: 'chargeDetonated', tick: this.tickCount, structure: s, by });
      this.splashDirect(cx, cy, pc.blast, pc.damage, pc.suppression, by, -1, '');
    }
  }

  /**
   * The tunnel counter: a charge team ordered onto an identified route holds
   * station beside its revealed spoil, and after tunnelChargeTicks of
   * uninterrupted work brings the whole route down. Modelled on
   * stepDemolition — same stationary/unshaken/ungarrisoned conditions, same
   * being-in-range-is-arrival stop — with two additions: the identified
   * gate, because you cannot dig a charge down to a void you have not found,
   * and a not-underground clause, because a team below ground cannot work a
   * charge on the surface.
   */
  private stepTunnelCharge(): void {
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      const type = this.unitTypes[this.typeIdx[i]];
      if (!type.canTunnelCharge) continue;
      const r = this.chargeOrder[i];
      if (r < 0 || this.tnAlive[r] === 0) {
        this.chargeOrder[i] = -1;
        this.chargeTicks[i] = 0;
        continue;
      }
      // A route nobody has found cannot be charged: they would be digging at
      // random ground. Suspected is a blip, not a firing solution.
      if (this.tunnelContactLevel(this.side[i], r) !== 2) {
        this.chargeTicks[i] = 0;
        continue;
      }
      // Arrival is being in range, for the reason stepDemolition documents: an
      // order aimed at a route has no single tile to stand on, so `moving`
      // would never clear on its own. Evaluated BEFORE the displaced gate, and
      // that ordering is load-bearing, not tidiness: a team beelining at an
      // unreachable goal — a route venting inside a sealed compound, where
      // nearestOpenTile hands the courtyard back verbatim — wall-slides with
      // `displaced` at 1 for hundreds of ticks while the slide's free-axis
      // share decays toward zero, and a stop sequenced after that gate can
      // never fire for it. stepDemolition runs its stop before its displaced
      // gate for exactly this pathology; the grinding-team test in
      // tunnels.test.ts fails if this is ever "tidied" back down.
      if (this.moving[i] === 1 && this.nearestRouteTileDistSq(r, i) <= CHARGE_RANGE_SQ) {
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
      }
      // Same conditions as a demolition charge — stationary, unshaken, not
      // garrisoned — plus one this system adds: not underground. The
      // garrison clause is load-bearing, not hygiene: yahalom_squad can
      // garrison, and a team working the charge from inside a building would
      // be immune to fire (applyDamage kills the hull first), deleting the
      // escort loop the unit exists for. Yahalom stands in the open, beside
      // a tunnel that can vent shooters at it. The tunnel clause is the
      // plainer one: a team below ground cannot work a charge on the surface.
      if (
        this.displaced[i] === 1 ||
        this.pinned[i] === 1 ||
        this.garrisonedIn[i] >= 0 ||
        this.tunnelIn[i] >= 0
      ) {
        this.chargeTicks[i] = 0;
        continue;
      }
      if (this.nearestRouteTileDistSq(r, i) > CHARGE_RANGE_SQ) {
        this.chargeTicks[i] = 0;
        continue;
      }
      // GH-298 (officers S3): an engineer officer's work site shortens the charge too.
      if (++this.chargeTicks[i] >= (this.officerLive ? workTicks(type.tunnelChargeTicks, this.auraWorkRate[i]) : type.tunnelChargeTicks)) {
        this.collapseTunnel(r, i);
        this.chargeOrder[i] = -1;
        this.chargeTicks[i] = 0;
      }
    }
  }

  /**
   * GH-7 S3 (the design's §6.2): a `defuse` team works the device it was ordered onto, and after `defuseTicks` of uninterrupted
   * work the device is cleared with no blast and no roll (the lead's D8). stepTunnelCharge's shape, with its stop before its
   * displaced gate (a team grinding along a wall beside the device still arrives), and one change of order: the stop comes
   * before the identified gate too, so a team never walks onto a device it has not found yet, which would set it off. Any
   * interruption resets the clock (the lead's D7): moved, pinned, or out of reach. The team is on the surface by construction:
   * the order refuses a team aboard or below, leaves a building, and every way off the surface (`garrison`, `load`, going
   * below) ENDS the order rather than pausing it, so stepTunnelCharge's garrison and tunnel clauses have no case here.
   */
  private stepDefuse(): void {
    for (let i = 0; i < this.count; i++) {
      const d = this.defuseOrder[i];
      if (d < 0) continue;
      // The order ends with the team, or with the device (set off, or cleared by another team).
      if (this.alive[i] === 0 || this.dvAlive[d] === 0) {
        this.defuseOrder[i] = -1;
        this.defuseTicks[i] = 0;
        continue;
      }
      const dSq = distSqFx(fx.sub(this.dvX[d], this.posX[i]), fx.sub(this.dvY[d], this.posY[i]));
      if (this.moving[i] === 1 && dSq <= DEFUSE_RANGE_SQ) {
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
      }
      // Nobody works a device their side has not found.
      if (this.dvContactState[this.side[i] * MAX_DEVICES + d] !== 2) {
        this.defuseTicks[i] = 0;
        continue;
      }
      if (this.displaced[i] === 1 || this.pinned[i] === 1 || dSq > DEFUSE_RANGE_SQ) {
        this.defuseTicks[i] = 0;
        continue;
      }
      if (++this.defuseTicks[i] >= this.unitTypes[this.typeIdx[i]].defuseTicks) {
        this.dvAlive[d] = 0;
        this.pendingEvents.push({ kind: 'deviceDefused', tick: this.tickCount, device: d, x: this.dvX[d], y: this.dvY[d], by: i });
        this.defuseOrder[i] = -1;
        this.defuseTicks[i] = 0;
      }
    }
  }

  private collapseTunnel(r: number, by: number): void {
    this.tnAlive[r] = 0;
    this.tnVentOpen[r] = 0;
    // Everyone below dies. A bailing crew has somewhere to bail to; this does
    // not. Attributed to `by` so kill credit and ROE resolve the normal way.
    // Killed via destroy(), never applyDamage — the earth-is-the-armour guard
    // there would refuse the very ordnance that is the earth coming down.
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 1 && this.tunnelIn[i] === r) {
        this.tunnelIn[i] = -1;
        this.destroy(i, by, 'collapse', '');
      }
      // Anyone currently up from this route simply loses their hole.
      if (this.homeTunnel[i] === r) this.homeTunnel[i] = -1;
    }
    this.tnOccupants[r] = 0;
    const [cx, cy] = this.ventPos(r);
    this.splashDirect(cx, cy, TUNNEL_COLLAPSE_RADIUS, 0, TUNNEL_COLLAPSE_SHOCK, by, -1, '');
    this.pendingEvents.push({ kind: 'tunnelCollapsed', tick: this.tickCount, tunnel: r, by });
  }

  /** Squared distance from unit `i` to the closest tile of route `r`.
   *
   *  The route's own geometry, NOT current spoil density: this check used to
   *  skip tiles whose trail had weathered, which made an identified route
   *  unworkable once its spoil faded — and a pre_dug route, which never has
   *  spoil, indestructible outright. Identification is the "you found it"
   *  gate and stepTunnelCharge already enforces it; this is only "you are
   *  standing at it", and the earth does not move when the dirt blows away. */
  private nearestRouteTileDistSq(r: number, i: number): Fx {
    let best = FX_MAX;
    for (const t of this.tnTiles[r]) {
      const tx = t % this.width;
      const ty = (t - tx) / this.width;
      const d = distSqFx(
        fx.sub(fx.add(fx.from(tx), HALF), this.posX[i]),
        fx.sub(fx.add(fx.from(ty), HALF), this.posY[i])
      );
      if (d < best) best = d;
    }
    return best;
  }

  /** Tile index of route `r`'s tile closest to a point. Command-time only —
   *  the per-tick range check is nearestRouteTileDistSq, which needs the
   *  distance, not the tile. Route geometry, not spoil, for the same reason
   *  as the range check: the walk goal must not evaporate with the trail. */
  private nearestRouteTile(r: number, x: Fx, y: Fx): number {
    let best = -1;
    let bestD = FX_MAX;
    for (const t of this.tnTiles[r]) {
      const tx = t % this.width;
      const ty = (t - tx) / this.width;
      const d = distSqFx(
        fx.sub(fx.add(fx.fromInt(tx), HALF), x),
        fx.sub(fx.add(fx.fromInt(ty), HALF), y)
      );
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    return best;
  }

  /** True when anyone from `side` is garrisoned in this building. */
  private friendlyInside(s: number, side: number): boolean {
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 1 && this.garrisonedIn[i] === s && this.side[i] === side) return true;
    }
    return false;
  }

  private damageStructure(s: number, amount: Fx, by: number): void {
    if (this.stAlive[s] === 0 || amount <= 0) return;
    this.stHp[s] = fx.sub(this.stHp[s], amount);
    this.pendingEvents.push({
      kind: 'structureHit',
      tick: this.tickCount,
      structure: s,
      by,
      damage: amount,
      hpLeft: this.stHp[s] > 0 ? this.stHp[s] : 0,
    });
    if (this.stHp[s] <= 0) this.destroyStructure(s, by);
  }

  /**
   * Collapse. The garrison goes with it — which is the whole point of
   * garrisoning: the building is the health bar, and taking it down is how
   * you kill what is inside.
   */
  private destroyStructure(s: number, by: number): void {
    if (this.stAlive[s] === 0) return;
    this.stAlive[s] = 0;
    this.stHp[s] = 0;
    // A charge against a wall that fell some other way goes with it (E6 G1).
    this.stChargeTicks[s] = 0;
    this.stChargeBy[s] = -1;
    const fallen = this.structureTypes[this.stTypeIdx[s]];
    const rubble = fallen.rubbleCover;
    this.beginFlips(this.stTiles[s].length);
    let flipped = false;
    try {
      for (const t of this.stTiles[s]) {
        const footWas = this.blocked[t];
        const vehWas = this.blockedVehicleMask[t];
        const costWas = this.footCost[t];
        // A wheeled barrier never wrote `blocked` (GH-66 S1); its collapse takes only its own column away.
        if (fallen.barrierWheeled) this.barrierWheel[t] = 0;
        else this.blocked[t] = 0;
        // GH-73 B5: a cut run of wire stops costing anything to cross.
        if (fallen.footCost > 0) this.footCost[t] = 0;
        // A collapsed building leaves rubble a vehicle can cross; a boulder
        // under the same tile does not stop being a boulder.
        this.syncVehicleTile(t);
        this.noteFlip(t, footWas, vehWas, costWas);
        this.cover[t] = rubble;
      }
      this.pendingEvents.push({ kind: 'structureDestroyed', tick: this.tickCount, structure: s, by });
      for (let i = 0; i < this.count; i++) {
        if (this.alive[i] === 0) continue;
        if (this.garrisonedIn[i] === s) {
          this.garrisonedIn[i] = -1;
          this.destroy(i, by, 'collapse', '');
          continue;
        }
        if (this.garrisonGoal[i] === s) this.garrisonGoal[i] = -1;
        // Everyone nearby eats the shock of a building coming down.
        const d = distSqFx(fx.sub(this.posX[i], this.stCx[s]), fx.sub(this.posY[i], this.stCy[s]));
        if (d <= COLLAPSE_SHOCK_SQ) {
          this.applySuppression(i, COLLAPSE_SHOCK, false, by >= 0 ? this.side[by] : -1, this.stCx[s], this.stCy[s]);
        }
      }
      this.stOccupants[s] = 0;
      flipped = true;
    } finally {
      // A throw inside the window must not leave `flipDepth` raised for the rest of the process.
      if (!flipped) this.abortFlips();
    }
    this.recomputeFields('opened');
  }

  /** `how` and `weaponId` (GH-1380) ride on the `destroyed` event only: the sim never reads them back. `weaponId` '' is "no weapon". */
  private destroy(target: number, by: number, how: DeathCause, weaponId: string): void {
    // Anyone riding in it comes out now, hurt and shaken -- unless it is an
    // air carrier shot down in the air (GH-698 R5): AIRBORNE or LIFTING, which
    // is exactly `isAirborne` for an air type (Q-C). Then everyone aboard dies
    // with it, each through this same path, so the kill, ROE and veterancy
    // credit go to `by` as for any other death. LANDING and LANDED (a ground
    // target) and every ground carrier bail out as before.
    if (this.passengers[target] > 0) {
      const takesAll = this.unitTypes[this.typeIdx[target]].isAirCarrier && this.isAirborne(target);
      for (let i = 0; i < this.count; i++) {
        if (this.carriedBy[i] !== target || this.alive[i] !== 1) continue;
        if (takesAll) {
          this.carriedBy[i] = -1;
          this.passengers[target]--;
          this.destroy(i, by, 'carrier', weaponId);
        } else {
          this.disembark(i, true);
        }
      }
    }
    if (this.woundLive) this.forgetWounded(target);
    if (this.fmLive) this.fmForget(target); // GH-859 P1a exit: death
    this.alive[target] = 0;
    this.releaseSlot(target);
    this.releaseTunnel(target);
    this.releaseSeat(target);
    for (let s = 0; s < 2; s++) this.lastSeenValid[s * this.capacity + target] = 0;
    this.hp[target] = 0;
    this.moving[target] = 0;
    this.engaging[target] = 0;
    this.fieldRef[target] = -1;
    this.pendingEvents.push(
      weaponId === ''
        ? { kind: 'destroyed', tick: this.tickCount, entity: target, by, cause: how }
        : { kind: 'destroyed', tick: this.tickCount, entity: target, by, cause: how, weaponId },
    );
  }

  /**
   * Targeted fire (GH-420, Task 2): what a unit under an `attack` order does
   * between shots. selectTarget is what makes it SHOOT the focus; this is
   * whether the order still stands and where the unit stands.
   *
   * The order ENDS (T-D3, T-D4) when the target dies, boards, garrisons,
   * goes under or stops being an enemy (`focusStillTargetable`, canFocus's
   * own rule), or when it is lost (R-4): `focusLost` counts consecutive
   * ticks with the side's confidence below IDENTIFIED_AT and resets on
   * re-identification; the order ends when it reaches FOCUS_LOST_TICKS, or at
   * once if the side holds no last-seen position to walk to. An ended order
   * hands the unit back as an ARRIVED attack-mover where it stands: it holds
   * and fights what comes inside its reach, and it does not sweep (#537), so
   * a far contact does not pull it off its ground.
   *
   * A standing order MOVES the unit only if it can move: never a garrisoned
   * (R-5), carried, buried, pinned, routed, mobility-killed or immobile unit.
   * Those keep the order and are not touched -- a garrisoned one still fires
   * on its focus from the window once it is in reach; a pinned one finishes
   * crawling whatever leg it was on, as under any order. A firepower-killed
   * one keeps the order too, and is STOPPED: there is nothing to walk into
   * range with.
   *
   * Otherwise: in reach (`focusInReach`, R-3/R-3b; a stopped unit stays in
   * reach half a tile past the plain edge, R-22), it stops (`moving = 0`;
   * stepBrace kneels it next tick). Out of reach, or lost, it walks to the
   * side's last-seen position (R-14) -- the target itself while someone sees
   * it, the memory when nobody does -- and waits on that tile. The field is
   * asked for only when that goal TILE changes or the unit has none (T-D6):
   * a chase costs one field per tile the target crosses, not one per tick.
   *
   * A chaser runs with `attackMove = 0`, which is the plain-move posture
   * everywhere else: stepBrace keeps it on its feet (a halt-to-fire unit
   * holds its fire until stopped), stepMovement's attack-move halt does not
   * apply (this step is what stops it), and isEffectivelyMoving counts it as
   * moving until it stops.
   */
  private stepFocus(): void {
    const cap = this.capacity;
    for (let i = 0; i < this.count; i++) {
      const t = this.focusTarget[i];
      if (t < 0) continue;
      if (this.alive[i] === 0) {
        // A dead unit's order dies with it. Nothing else in the tick reads
        // it, but the state view would still show it.
        this.focusTarget[i] = -1;
        this.focusLost[i] = 0;
        continue;
      }
      const sSide = this.side[i];
      const k = sSide * cap + t;
      let lost = false;
      let ended = !this.focusStillTargetable(sSide, t);
      if (!ended) {
        if (this.contact[k] < IDENTIFIED_AT) {
          lost = true;
          const n = this.focusLost[i] + 1;
          if (this.lastSeenValid[k] === 0 || n >= FOCUS_LOST_TICKS) ended = true;
          else this.focusLost[i] = n;
        } else {
          this.focusLost[i] = 0;
        }
      }
      // GH-2990: a hull clearing the hull it stands in finishes first (the skip below); its order ends when it is clear.
      if (ended && !this.sepClearing(i)) {
        this.focusTarget[i] = -1;
        this.focusLost[i] = 0;
        this.attackMove[i] = 1;
        this.sweepOrder[i] = 0;
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        continue;
      }
      if (
        this.garrisonedIn[i] >= 0 ||
        this.carriedBy[i] >= 0 ||
        this.tunnelIn[i] >= 0 ||
        this.pinned[i] === 1 ||
        this.routed[i] === 1 ||
        this.prisoner[i] === 1 ||
        this.mobilityKilled[i] === 1 ||
        this.unitTypes[this.typeIdx[i]].stepPerTick === 0
      ) {
        continue;
      }
      // GH-2990, site C: a hull clearing the hull it stands in is left to finish, in reach or out of it. Steered
      // from here it would step out of reach, chase back in and start its count again, with no end. At most
      // SEP_THRU_TICKS; then it is at rest and the code below takes it up as it always has.
      if (this.sepClearing(i)) continue;
      if (this.firepowerKilled[i] === 1 || this.outOfRoundsFor(i, t)) {
        // Its guns are gone, or empty (GH-3016): the order stands (the target may still die, or
        // be lost, and hand it back), but it is not walked a step closer to
        // an enemy it can no longer shoot. A chase this step started stops
        // here -- left alone, the leg would carry it onto the target's last
        // tile.
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        continue;
      }
      // Not lost and in reach: stop, and stepBrace kneels it next tick.
      if (!lost && this.focusInReach(i, t)) {
        // GH-2990, site C: a hull stopped here while under way is only PROPOSED to stop. stepMovement, which has
        // this tick's grid, decides.
        if (this.moving[i] === 1 && this.sepIsHull(i) && this.sepMayRefuse(i)) this.sepThru[i] = SEP_THRU_HOLD;
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        continue;
      }
      // Otherwise walk to where the side last saw it (R-14). While the target
      // is observed that IS its position, updated every tick in
      // stepDetection; in the ~3.6 s an identified contact takes to decay
      // unobserved, and while lost, it is the memory -- the chase never
      // follows a position nobody on the side can see. Identified with no
      // valid memory (a sweeper searched the spot): nothing to walk to this
      // tick; the unit waits, and still shoots if combat can.
      if (this.lastSeenValid[k] === 0) {
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        continue;
      }
      const rawX = this.lastSeenX[k];
      const rawY = this.lastSeenY[k];
      const rtx = rawX >> 16;
      const rty = rawY >> 16;
      // The goal snapped to ground this unit's domain can stand on: a vehicle
      // chasing a man into a boulder field drives to the edge of it, where a
      // raw goal gives it a straight-line final leg into the wall. Kept to
      // the exact point when its own tile is open, as `move` keeps the point
      // clicked; the tile centre otherwise. Air flies over everything and is
      // never snapped. Allocation-free (snapOpenTile), since it runs per tick.
      const domain = this.domainOf(i);
      let gx = rawX;
      let gy = rawY;
      // GH-2978: the goal below is a stand-in, the tile of this unit's own ground nearest a target it has no route to.
      let standIn = false;
      let gtx = rtx;
      let gty = rty;
      if (!this.unitTypes[this.typeIdx[i]].isAir) {
        this.snapOpenTile(rtx, rty, this.maskFor(domain));
        if (this.snapX !== rtx || this.snapY !== rty) {
          gtx = this.snapX;
          gty = this.snapY;
          gx = fx.add(fx.fromInt(gtx), HALF);
          gy = fx.add(fx.fromInt(gty), HALF);
        }
        // GH-2978: an OPEN tile is not a REACHABLE one. A target behind a wall this unit cannot pass (a T-wall
        // to a vehicle, a ring of boulders) gave an all-DIR_NONE field, and stepMovement's last-leg fallback drove
        // the unit straight at it, to grind on the wall with its leg live. The lead's ruling (22 Dec 2026): it
        // drives to the nearest spot it can reach, holds there, and fires if the target comes in range. So the
        // goal becomes the tile of this unit's OWN ground nearest the target. Recomputed every tick from state
        // that is already hashed (its tile, its goal, the masks): no memory of its own, nothing new in a snapshot.
        // Nothing else about the chase changes (the lead's second ruling, 22 Dec 2026): it is still a leg that ends
        // in a range test, so a GROUP sent at one target shares the stand-in and closes up on it exactly as a group
        // attack on a reachable target does. Spreading a group out is GH-2990's question, not this one's.
        // A unit standing on a blocked tile (label 0) is left to the fallback, as before.
        // Nearest the TARGET's tile, not the snapped one: for a target standing on a tile this unit's mask blocks,
        // `snapOpenTile` answers the first open tile in its scan order, which can be on the far side of the wall.
        if (this.focusNoRoute(i, domain, gtx, gty)) {
          const labels = this.reachLabelsFor(domain);
          const mine = labels[(this.posY[i] >> 16) * this.width + (this.posX[i] >> 16)];
          const r = this.nearestOwnGround(labels, mine, rtx, rty, i);
          gtx = r % this.width;
          gty = (r - gtx) / this.width;
          gx = fx.add(fx.fromInt(gtx), HALF);
          gy = fx.add(fx.fromInt(gty), HALF);
          standIn = true;
        }
      }
      // Already standing on the goal tile: wait there (for the lost counter,
      // or for the side to see the target again). Walking "to" the tile it
      // is on would re-issue the leg every tick and stepMovement would end it
      // every tick -- a halt-to-fire man dropping and rising on the spot.
      // GH-2978: a stand-in is held at the tile's CENTRE, not at the edge it was entered by. The tile was chosen
      // as the nearest to the target, and stopping on its far edge gave away up to a tile of that: enough to leave
      // a short gun out of range of a target the centre has in range. An arrival puts the unit on the goal point
      // exactly, so this stop is as final as the other.
      if (
        this.posX[i] >> 16 === gtx &&
        this.posY[i] >> 16 === gty &&
        (!standIn || (this.posX[i] === gx && this.posY[i] === gy))
      ) {
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        continue;
      }
      const newTile = this.goalX[i] >> 16 !== gtx || this.goalY[i] >> 16 !== gty;
      this.goalX[i] = gx;
      this.goalY[i] = gy;
      // T-D6: a field per goal TILE, not per tick.
      if (newTile || this.fieldRef[i] < 0) this.fieldRef[i] = this.fieldFor(gtx, gty, domain);
      this.moving[i] = 1;
    }
  }

  /** GH-2978: whether the tile (tx, ty), open to `domain`, is on ground with no route from where unit i stands.
   *  False for a unit standing on a tile its own mask blocks (label 0): "its own ground" means nothing there. */
  private focusNoRoute(i: number, domain: number, tx: number, ty: number): boolean {
    const labels = this.reachLabelsFor(domain);
    const mine = labels[(this.posY[i] >> 16) * this.width + (this.posX[i] >> 16)];
    return mine !== 0 && labels[ty * this.width + tx] !== mine;
  }

  /**
   * GH-2978. The ground labels for `domain`'s mask, rebuilt if a mask has changed since they were last read. One
   * pass over the map: every open tile not yet labelled starts a flood that steps as the flow field does (eight
   * ways, a diagonal only between two open companions, `stepCost`), so a shared label is a route and a different
   * one is none. Heights are not read: a climb costs, it never closes a way. Allocates nothing.
   */
  private reachLabelsFor(domain: number): Int32Array {
    const vehicle = domain === DOMAIN_VEHICLE && this.hasBoulders;
    const labels = vehicle ? this.reachVehicle : this.reachFoot;
    if ((vehicle ? this.reachVehicleOk : this.reachFootOk) === REACH_FRESH) return labels;
    const mask = vehicle ? this.blockedVehicleMask : this.blocked;
    const w = this.width;
    const h = this.height;
    const queue = this.sealQueue;
    labels.fill(0);
    let next = 0;
    for (let seed = 0; seed < labels.length; seed++) {
      if (mask[seed] !== 0 || labels[seed] !== 0) continue;
      next++;
      let head = 0;
      let tail = 0;
      queue[tail++] = seed;
      labels[seed] = next;
      while (head < tail) {
        const c = queue[head++];
        const cx = c % w;
        const cy = (c - cx) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= w) continue;
            const nc = ny * w + nx;
            if (mask[nc] !== 0 || labels[nc] !== 0) continue;
            if (dx !== 0 && dy !== 0 && (mask[cy * w + nx] !== 0 || mask[ny * w + cx] !== 0)) continue;
            labels[nc] = next;
            queue[tail++] = nc;
          }
        }
      }
    }
    if (vehicle) this.reachVehicleOk = REACH_FRESH;
    else this.reachFootOk = REACH_FRESH;
    return labels;
  }

  /**
   * GH-2978. The tile labelled `mine` nearest (gx, gy) by straight-line tile distance: where unit `i` waits for
   * a target it cannot reach. Rings outward from the target, each walked once along its edge, until no farther
   * ring can hold a nearer tile; the unit's own tile carries the label, so the search always ends. Among tiles
   * equally near: the goal the unit already holds (so the answer does not wander while it drives), then the
   * one nearest the unit, then the first found. Returns the unit's own tile if it finds nothing.
   */
  private nearestOwnGround(labels: Int32Array, mine: number, gx: number, gy: number, i: number): number {
    const w = this.width;
    const h = this.height;
    const ux = this.posX[i] >> 16;
    const uy = this.posY[i] >> 16;
    const held = (this.goalY[i] >> 16) * w + (this.goalX[i] >> 16);
    let best = -1;
    let bestD = 0x7fffffff;
    let bestU = 0x7fffffff;
    const maxR = w > h ? w : h;
    for (let r = 1; r <= maxR; r++) {
      if (best >= 0 && r * r > bestD) break;
      const y0 = gy - r;
      const y1 = gy + r;
      for (let y = y0; y <= y1; y++) {
        if (y < 0 || y >= h) continue;
        // The top and bottom edges whole; between them only the two ends of the row.
        const step = y === y0 || y === y1 ? 1 : 2 * r;
        for (let x = gx - r; x <= gx + r; x += step) {
          if (x < 0 || x >= w) continue;
          const c = y * w + x;
          if (labels[c] !== mine) continue;
          const d = (x - gx) * (x - gx) + (y - gy) * (y - gy);
          if (d > bestD) continue;
          const u = c === held ? -1 : (x - ux) * (x - ux) + (y - uy) * (y - uy);
          if (d < bestD || u < bestU) {
            best = c;
            bestD = d;
            bestU = u;
          }
        }
      }
    }
    return best < 0 ? uy * w + ux : best;
  }

  /**
   * Is focus `t` inside the reach `i` should stop at? Ruling R-3, as amended
   * by R-3b. Inside the EFFECTIVE range of any slot that can fire on it now
   * -- engageable (domain, maximum and minimum range, sight or an indirect
   * class) and weaponHurts -- the same OR over slots the `engaging` latch
   * takes: a gunship whose Hellfire already hurts a tank stops at Hellfire
   * range, not chain-gun range. Selection still reaches to `rangeSq`; this is
   * only where the unit stops walking.
   *
   * When NO slot can fire on it, the unit holds only if closing could not
   * fix that: some slot able to aim at the target's domain is inside its
   * effective (and maximum) range with a sight line, or is indirect, and so
   * fails on penetration or minimum range alone -- a rifle at a tank's front,
   * a mortar with the enemy on top of it. Any other blocker (out of every
   * slot's range, no sight line, a domain only an out-of-range slot can
   * reach) is fixed by walking, so it keeps closing. Nothing parks an
   * ordered unit for good behind a wall.
   *
   * Hysteresis (R-22): a unit that has already stopped (`moving` 0) is judged
   * against `effectiveRange + FOCUS_REACH_SLACK` in both places above, a unit
   * still walking against the plain effective range. A target on the edge
   * therefore cannot make a halted man kneel and rise by turns: he stops at
   * the plain edge, and it takes the target a clear half tile further to
   * stand him up. Stateless -- it reads `moving`, which stepFocus itself
   * writes. Only this decision moves: maximum range (`rangeSq`), and with it
   * what a slot may fire at, is untouched.
   *
   * A garrisoned unit never reaches this: stepFocus `continue`s on
   * `garrisonedIn >= 0` before calling it. So the centroid `dSq` and the
   * lift-0 `losRay` below are not a garrison path (the window and the floor
   * lift live in `eyePoint` / `eyeLift`). The garrison-aware `effSq` /
   * `effRange` / `reachSq` reads are kept so the range rule is written once.
   */
  private focusInReach(i: number, t: number): boolean {
    const weapons = this.unitTypes[this.typeIdx[i]].weapons;
    if (weapons.length === 0) return true; // nothing to close with (canFocus refuses these)
    const px = this.posX[i];
    const py = this.posY[i];
    const air = this.isAirborne(t);
    const dSq = distSqFx(fx.sub(this.posX[t], px), fx.sub(this.posY[t], py));
    const stopped = this.moving[i] === 0;
    let anyCan = false;
    let hold = false;
    let los = 0; // 0 not yet traced, 1 clear, -1 blocked
    for (let s = 0; s < weapons.length && s < 2; s++) {
      const w = weapons[s];
      if (this.dry(i, s, w)) continue; // GH-3016: an empty weapon neither reaches it nor holds the unit for it
      if (air ? !w.canTargetAir : !w.canTargetGround) continue;
      // The squared range this unit stops at, from where it stands (R-22).
      let reachSq = this.effSq(i, w);
      if (stopped) {
        const r = fx.add(this.effRange(i, w), FOCUS_REACH_SLACK);
        reachSq = fx.mul(r, r);
      }
      if (this.engageable(i, w, t) && this.weaponHurts(w, t, this.engageOX, this.engageOY)) {
        anyCan = true;
        if (dSq <= reachSq) return true;
        continue;
      }
      if (hold || dSq > reachSq || dSq > this.reachSq(i, w)) continue;
      if (!w.isIndirect) {
        if (los === 0) los = this.losRay(px >> 16, py >> 16, this.posX[t] >> 16, this.posY[t] >> 16) < 0 ? -1 : 1;
        if (los < 0) continue;
      }
      // Domain, range, sight (or indirect) all pass, and the target is
      // identified and in the open (stepFocus got here): what refused it is
      // weaponHurts or the minimum range. Walking will not change either.
      hold = true;
    }
    return !anyCan && hold;
  }

  /**
   * Attack-move without a contact: advance on the last place an enemy was
   * seen rather than standing still. Without this a single hidden defender
   * ends the fight in a staring contest that runs out the mission clock —
   * both sides alive, neither able to find the other.
   *
   * A position that has been reached and searched is forgotten, so a unit
   * works through what it knows and then stops, instead of pacing between
   * stale memories forever.
   */
  private stepSweep(): void {
    const cap = this.capacity;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.attackMove[i] === 0) continue;
      if (this.moving[i] === 1) continue; // already going somewhere
      // Only an order that ASKED to sweep goes on from where it was sent. A
      // plain attack-move has arrived: it holds there and fights what comes
      // inside its own reach, as a halted unit does. Before 2026-10-11 every
      // attack-move swept, and since every player right-click is one, 18 of
      // 19 KDF types stood 8-28 tiles from the clicked tile ten seconds after
      // reaching it, walking at whatever contact the side remembered.
      if (this.sweepOrder[i] === 0) continue;
      if (this.garrisonedIn[i] >= 0 || this.routed[i] === 1 || this.prisoner[i] === 1 || this.pinned[i] === 1) continue;
      // Busy shooting something -- but only inside EFFECTIVE range counts.
      // An attack-mover that has arrived with its target out in the band
      // between effective and maximum range closes on it, exactly as a moving
      // one does (stepCombat's `engaging` latch), instead of kneeling where it
      // stopped and plinking at long range for the rest of the mission. With
      // more sight than reach -- `inf_squad`'s sensor upgrade puts 13 tiles of
      // sight on an 8-tile rifle -- that was the common case, and it is one
      // half of the sight-range stall; the identified-but-out-of-reach skip
      // below is the other half. Spec 2026-10-05-infantry-halt-to-fire §3.
      if (this.engaging[i] === 1) continue;
      const tgt = this.curTarget[i];
      // A target in the band and in the OPEN is worth firing on from here --
      // the same rule that bounds a moving attack-mover against it (stepBrace)
      // -- so it stays where it was sent and shoots. Only one in cover is
      // walked on toward.
      if (tgt >= 0 && this.coverLevelOf(tgt, i) === 0) continue;
      if (tgt >= 0) {
        this.goalX[i] = this.posX[tgt];
        this.goalY[i] = this.posY[tgt];
        this.fieldRef[i] = this.fieldFor(fx.toInt(this.goalX[i]), fx.toInt(this.goalY[i]), this.domainOf(i));
        this.moving[i] = 1;
        continue;
      }
      const side = this.side[i];

      // Anything we are standing on has been searched.
      for (let t = 0; t < this.count; t++) {
        const k = side * cap + t;
        if (this.lastSeenValid[k] === 0) continue;
        const d = distSqFx(
          fx.sub(this.lastSeenX[k], this.posX[i]),
          fx.sub(this.lastSeenY[k], this.posY[i])
        );
        if (d <= SWEEP_ARRIVE_SQ) this.lastSeenValid[k] = 0;
      }

      // Then walk to the nearest position still worth checking.
      let best = -1;
      let bestD = 0x7fffffff;
      for (let t = 0; t < this.count; t++) {
        const k = side * cap + t;
        if (this.lastSeenValid[k] === 0) continue;
        if (this.alive[t] === 0 || this.side[t] === side || this.side[t] > 1) {
          this.lastSeenValid[k] = 0;
          continue;
        }
        // Currently identified enemies are the combat step's problem -- but
        // only while combat can shoot them. This loop runs only for a unit
        // with no target at all (the curTarget guard above), so an enemy it
        // has identified and is not shooting is out of its range or out of
        // its sight line. Skipping that one too was a stall: an attack-mover
        // with more sight than reach (the `inf_squad` sensor upgrade buys 13
        // tiles of sight for an 8-tile rifle) knelt and watched it for the
        // rest of the mission. Walk to it instead -- unless no weapon this
        // unit carries could engage it (a rifle squad does not chase a
        // helicopter), or it is inside something selectTarget refuses.
        if (this.contactState[k] === 2 && !this.couldEngage(i, t)) continue;
        // GH-18: nor a prisoner, whom the automatic scan refuses: once there the sweeper would stand over a man it cannot
        // shoot, the stall above. The memory is kept (`lastSeenValid` is the side's, and a focus chase may still read it).
        if (this.prisoner[t] === 1) continue;
        const d = distSqFx(
          fx.sub(this.lastSeenX[k], this.posX[i]),
          fx.sub(this.lastSeenY[k], this.posY[i])
        );
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
      if (best < 0) continue;

      const gx = this.lastSeenX[best];
      const gy = this.lastSeenY[best];
      this.goalX[i] = gx;
      this.goalY[i] = gy;
      // Raw, not snapped — as it has always been. A goal that is closed to
      // this domain gives an all-DIR_NONE field and the straight-line
      // fallback, which for a hunt is a unit walking at its contact until
      // something stops it. That is the existing behaviour for a target
      // inside a building, and a boulder is no different.
      this.fieldRef[i] = this.fieldFor(fx.toInt(gx), fx.toInt(gy), this.domainOf(i));
      this.moving[i] = 1;
    }
  }

  /** The cover level, 0-3, that `t` has against fire from `shooter`: its own
   *  tile (one level better once dug in, `dugCover`) or the parapet it fights
   *  behind, whichever is better -- hitFactors' own rule, read without rolling
   *  anything. */
  private coverLevelOf(t: number, shooter: number): number {
    const tx = this.posX[t];
    const ty = this.posY[t];
    const groundCover = this.cover[(ty >> 16) * this.width + (tx >> 16)];
    const tileCover = this.officerLive ? this.dugCover(t, groundCover) : groundCover;
    const parapet = this.parapetCover(tx, ty, this.posX[shooter], this.posY[shooter]);
    return parapet > tileCover ? parapet : tileCover;
  }

  /**
   * GH-707 P2: would a `rescue` order naming this medic and this wounded be accepted now?
   * The command's own gate, read-only (no state, no rng) -- the app's cursor and click ask it
   * so they cannot disagree with the sim.
   */
  canRescue(medic: number, wounded: number): boolean {
    return this.rescueGate(medic, wounded);
  }

  /**
   * GH-707 P2: how fast `id` is bleeding now, in ticks of bleed per tick: 0 when he is not a DOWN
   * wounded (a STABILISED man included), is carried or is tended, 2 while pinned, else 1.
   * Read-only; `stepWounded` applies the same rule, but on next tick's positions, so a medic
   * stepping into reach can make this read one tick early. For display, not for arithmetic.
   */
  woundBleedRate(id: number): number {
    if (id < 0 || id >= this.count || this.alive[id] === 0 || this.woundState[id] !== WOUND_DOWN) return 0;
    if (this.carriedBy[id] >= 0 || this.woundTended(id)) return 0;
    return this.pinned[id] === 1 ? 2 : 1;
  }

  /**
   * May `shooter` be ordered to fire on `target`? The single filter the
   * `attack` command uses, public so the app can ask the same question before
   * it sends one (no second copy to drift). Geometry-free on purpose: no
   * range, no sight, no penetration -- `weaponHurts` flips with the target's
   * facing, so the sim does not refuse on it.
   *
   * False when the shooter is dead, routed, carried, unarmed or a kamikaze
   * (R-25: `stepKamikaze` steers a loitering munition itself, rewriting its
   * goal and `attackMove` every tick, so a focus could only fight it; the app
   * sends it the attack-move it had before); when the
   * target is dead, on the shooter's side, a civilian, or inside a building,
   * a vehicle or the earth; when the shooter's side holds less than
   * IDENTIFIED_AT confidence on it (the test `selectTarget` applies -- the
   * latched contact STATE is a wider band and is not what refuses a shot);
   * or when no weapon of the shooter's could ever be aimed at it.
   */
  canFocus(shooter: number, target: number): boolean {
    if (shooter < 0 || shooter >= this.count || target < 0 || target >= this.count) return false;
    if (this.alive[shooter] === 0 || this.routed[shooter] === 1 || this.prisoner[shooter] === 1 || this.carriedBy[shooter] >= 0) return false;
    const sType = this.unitTypes[this.typeIdx[shooter]];
    if (sType.weapons.length === 0 || sType.isKamikaze) return false;
    const sSide = this.side[shooter];
    if (sSide > 1) return false; // contact is kept for sides 0 and 1 only
    if (!this.focusStillTargetable(sSide, target)) return false;
    if (this.contact[sSide * this.capacity + target] < IDENTIFIED_AT) return false;
    return this.couldEngage(shooter, target);
  }

  /**
   * The target half of canFocus, without the identification clause: is
   * `target` still something side `sSide` may hold a fire order on? False
   * once it is dead, on that side or a civilian, or inside a building, a
   * vehicle or the earth. canFocus asks it at order time and stepFocus every
   * tick after (T-D3, T-D4), so the rule is written once; identification is
   * left out because losing sight of a focus is not the end of it -- R-4's
   * lost counter decides that. `target` must be a spawned id.
   */
  private focusStillTargetable(sSide: number, target: number): boolean {
    if (this.alive[target] === 0 || this.side[target] === sSide || this.side[target] > 1) return false;
    if (this.woundLive && this.horsDeCombat(target)) return false; // GH-707
    return this.garrisonedIn[target] < 0 && this.carriedBy[target] < 0 && this.tunnelIn[target] < 0;
  }

  /**
   * Could any of `shooter`'s weapon slots (0..1) that can aim at `target`'s
   * domain hurt it from where both stand now? Public and read-only (ruling
   * R-8): the app asks it before sending `attack`, to refuse an order that
   * nothing selected can penetrate. Range, sight and identification aside --
   * it is `weaponHurts`, the rule selectTarget ranks by and the focus
   * preference gates on, over the slots, and nothing else. False for an id
   * out of range or an unarmed shooter. It changes as facings change. It
   * does NOT check `alive` on either side: a dead id answers from where its
   * body lies; ask canFocus for whether the order may be given at all.
   *
   * Safe to call between ticks: the only things it writes are the scratch
   * `presentedArc` and, through `eyePoint`, `eyeX`/`eyeY`. `presentedArc` has
   * one reader (resolveHit), which reads it on the line straight after its
   * own `presentedArmor` call; every presentedArmor call assigns it on every
   * path, so no value written here can reach that read. Every `eyePoint`
   * reader copies `eyeX`/`eyeY` into locals on the line straight after its
   * call, before the next `eyePoint` call, so a value left here is
   * overwritten before anything reads it.
   */
  focusHurts(shooter: number, target: number): boolean {
    if (shooter < 0 || shooter >= this.count || target < 0 || target >= this.count) return false;
    const air = this.isAirborne(target);
    const weapons = this.unitTypes[this.typeIdx[shooter]].weapons;
    this.eyePoint(shooter, this.posX[target], this.posY[target]);
    const px = this.eyeX;
    const py = this.eyeY;
    for (let s = 0; s < weapons.length && s < 2; s++) {
      const w = weapons[s];
      if (this.garrisonedIn[shooter] >= 0 && !w.firesFromBuilding) continue;
      if (this.dry(shooter, s, w)) continue; // GH-3016
      if (air ? !w.canTargetAir : !w.canTargetGround) continue;
      if (this.weaponHurts(w, target, px, py)) return true;
    }
    return false;
  }

  /**
   * GH-560 follow-up: how many PENETRATING hits of `shooter`'s weapon would end `target`'s hull from
   * where both stand now -- `ceil(hp / penetrationHpCost(maxHp, damage, overmatchShift(z)))`, with `z`
   * over the plate `presentedArmor` shows this shooter. The HUD card's "~3 hits" and nothing else: a
   * public, read-only estimate (no rng, no write beyond the scratch `focusHurts` documents), so the app
   * never re-derives the cost. `weaponId` picks that weapon (the one `projectHit` priced); absent, the
   * best of the shooter's first two slots that could hurt.
   *
   * Null when there is no honest number: either id out of range or dead, a shooter with no weapon, a
   * target that is not a hard hull (soft men take their damage hit by hit, and a swarm loses a member
   * per hit, so neither has this cost), a weapon that cannot hurt that face (`weaponHurts`' own test, the
   * rule `canFocus` and `focusHurts` use), or one whose penetration costs nothing. Counts penetrations,
   * not shots: P(pen) and P(hit) are the panel's other numbers.
   */
  penetrationsToKill(shooter: number, target: number, weaponId?: string): number | null {
    if (shooter < 0 || shooter >= this.count || target < 0 || target >= this.count) return null;
    if (this.alive[shooter] === 0 || this.alive[target] === 0) return null;
    const tType = this.unitTypes[this.typeIdx[target]];
    if (tType.isSoft || tType.swarm !== null) return null;
    const air = this.isAirborne(target);
    const weapons = this.unitTypes[this.typeIdx[shooter]].weapons;
    this.eyePoint(shooter, this.posX[target], this.posY[target]);
    const px = this.eyeX;
    const py = this.eyeY;
    let best = 0;
    for (let s = 0; s < weapons.length && s < 2; s++) {
      const w = weapons[s];
      if (weaponId !== undefined && w.id !== weaponId) continue;
      if (this.garrisonedIn[shooter] >= 0 && !w.firesFromBuilding) continue;
      if (this.dry(shooter, s, w)) continue; // GH-3016
      if (air ? !w.canTargetAir : !w.canTargetGround) continue;
      const z = penZ(w.penetration, this.presentedArmor(target, px, py, w.cls));
      if (fx.normCdf(z) < PEN_HURTS_MIN) continue;
      const cost = penetrationHpCost(tType.hp, w.damage, overmatchShift(z));
      if (cost <= 0) continue;
      // ceil(hp / cost) in integers: the sim has no Math. hp + cost stays below 2^32, exact in a double.
      const hits = ((this.hp[target] + cost - 1) / cost) | 0;
      if (hits < 1) continue;
      if (best === 0 || hits < best) best = hits;
    }
    return best === 0 ? null : best;
  }

  /** Could any of `i`'s weapons ever be aimed at `t`, range and sight aside?
   *  The domain and containment half of selectTarget's filter, for stepSweep:
   *  worth walking toward only if, once there, combat could take the shot.
   *  A weapon that does not fire from a building does not count for a
   *  garrisoned unit. */
  private couldEngage(i: number, t: number): boolean {
    if (this.garrisonedIn[t] >= 0 || this.carriedBy[t] >= 0 || this.tunnelIn[t] >= 0) return false;
    const air = this.isAirborne(t);
    const weapons = this.unitTypes[this.typeIdx[i]].weapons;
    for (let s = 0; s < weapons.length && s < 2; s++) {
      if (this.garrisonedIn[i] >= 0 && !weapons[s].firesFromBuilding) continue;
      if (this.dry(i, s, weapons[s])) continue; // GH-3016: so a dry unit takes no fire order and does not sweep
      if (air ? weapons[s].canTargetAir : weapons[s].canTargetGround) return true;
    }
    return false;
  }

  // ----------------------------------------------------------------- movement

  private stepMovement(): void {
    const w = this.width;
    this.displaced.fill(0);
    if (this.sepLive) this.buildSepGrid();
    // GH-976 (R0.4): while a set-up is active a unit of side 0 or 1 may not step onto a tile outside its region.
    const tight = this.setupActive;
    const region = this.setupRegion;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.moving[i] === 0 || this.mobilityKilled[i] === 1) {
        // GH-2990, site C: stepFocus stopped this hull a moment ago to hold its attack order. Inside a standing
        // hull the stop is refused: it is under way again, with its order, and clears that hull first (from the
        // next tick: this one it stands, as a leg that ends inside a hull does on the tick it ends).
        if (this.sepThru[i] === SEP_THRU_HOLD && this.sepHoldRefused(i)) {
          this.moving[i] = 1;
          this.sepThru[i] = SEP_THRU_CLEAR + 1;
          this.sepThruLive = true;
          this.sepThruX[i] = this.posX[i];
          this.sepThruY[i] = this.posY[i];
          this.goalX[i] = this.posX[i];
          this.goalY[i] = this.posY[i];
          continue;
        }
        // GH-2990: a body that is not under way owes nothing. Written here, once, and not at each of the forty
        // places that stop a unit: a count that outlived its leg would steer the next one.
        if (this.sepThru[i] !== 0) this.sepThru[i] = 0;
        continue;
      }
      // The belt, not a duplicate. Every autonomous setter of `moving` is
      // individually guarded (stepSweep, stepTransport, stepKamikaze,
      // startRout via suppression refusal) and applyCommands refuses buried
      // ids — those are the braces. This line is what makes movement
      // containment structural rather than an enumeration of setters: the
      // next system that sets `moving = 1` gets it for free instead of by
      // remembering. Safe by construction — no system legitimately moves a
      // buried body: stepDigging never touches posX, and surfacing writes
      // the vent position directly rather than walking there.
      if (this.tunnelIn[i] >= 0) continue;
      // GH-707, the same belt for a wounded: no order reaches him (applyCommands), but an
      // autonomous setter could -- a rout from long pinning is one -- and he crawls only by
      // stepWounded's own step.
      if (this.woundLive && this.woundState[i] !== WOUND_NONE) continue;
      // GH-2990: a hull whose leg would have ended inside a standing hull clears it first. Ahead of the halt to
      // fire below, so a clearing attack-mover that holds a target is not frozen where it stands.
      let pass = this.sepThru[i];
      if (pass === SEP_THRU_HOLD) {
        // The belt: a hold proposed for a body something has since put under way again is no proposal.
        pass = 0;
        this.sepThru[i] = 0;
      }
      if (pass !== 0 && pass <= SEP_THRU_TICKS && this.pinned[i] === 1) {
        // Gone to ground while passing: the stop is accepted where it is. (A pin drops `engaging`, so this is read
        // before the target is.)
        pass = SEP_THRU_HELD;
        this.sepThru[i] = SEP_THRU_HELD;
      }
      if (this.sepClearing(i)) {
        if (this.sepClearStep(i, tight, region)) continue;
        pass = 0; // it has been given somewhere to go: an ordinary mover from this tick
      }
      // Attack-movers halt to fight while they hold a target (stationary
      // stance emerges from this — no scripted bonus needed). GH-2990: unless the halt would begin inside a
      // standing hull, when it drives on as any mover does until it is clear.
      if (this.attackMove[i] === 1 && this.engaging[i] === 1) {
        if (!this.sepHaltRefused(i)) continue;
      } else if (pass !== 0 && pass <= SEP_THRU_TICKS) {
        // A refused halt whose target has gone for now: the count runs on until the hull is clear, so a target
        // that flickers at the edge of range cannot start it again and again.
        if (!this.sepInside(i)) this.sepThru[i] = 0;
        else this.sepThru[i] = pass >= SEP_THRU_HALT_TICKS || this.sepHaltFar(i) ? SEP_THRU_HELD : pass + 1;
      }
      // Getting down, down, or getting up: a man on one knee does not walk.
      // Only a unit that halts to fire ever leaves BRACE_NONE.
      if (this.brace[i] !== BRACE_NONE) continue;
      const type = this.unitTypes[this.typeIdx[i]];
      const px = this.posX[i];
      const py = this.posY[i];
      const tileX = px >> 16;
      const tileY = py >> 16;
      const goalTileX = this.goalX[i] >> 16;
      const goalTileY = this.goalY[i] >> 16;

      let step = this.baseStep(i);
      // GH-859 P1b (Ruling 8): a marching group walks at its slowest ground member's pace. Aircraft and a unit on
      // a call (a sortie, a rescue) are exempt. One compare per moving member, and nothing at all outside a
      // formation world.
      if (this.fmLive) {
        const g = this.fmGroup[i];
        if (g >= 0 && this.fgPace[g] > 0 && !type.isAir && this.fmDuty[i] < FM_DUTY_OUT && step > this.fgPace[g]) step = this.fgPace[g];
      }
      if (this.routed[i] === 1) {
        step = step >> ROUT_SPEED_SHIFT; // fleeing at a crouch-run
      } else if (this.pinned[i] === 1) {
        step = step >> PIN_SPEED_SHIFT; // gone to ground
      }
      // GH-73 B5 (GH-66 S4): the matched slowdown. A foot unit inside a costed tile (wire, a berm) keeps
      // `COST_ORTH / (COST_ORTH + cost)` of its step, read from the tile it stands in, so the one tile it walks there takes
      // `cost` field units longer: the time the field charged for entering it. Nothing at all before a costed barrier stands.
      if (this.footCostLive && type.pathDomain === DOMAIN_FOOT) {
        const fc = this.footCost[tileY * w + tileX];
        if (fc !== 0) step = fx.mul(step, FOOT_SLOW[fc]);
      }

      let nx: Fx;
      let ny: Fx;
      let arrived = false;
      let onFinalLeg = true;
      if (tileX !== goalTileX || tileY !== goalTileY) {
        const fRef = this.fieldRef[i];
        if (fRef >= 0) {
          const d = this.fields[fRef].dirs[tileY * w + tileX];
          if (d !== DIR_NONE) onFinalLeg = false;
        }
      }

      if (onFinalLeg) {
        let dx = fx.sub(this.goalX[i], px);
        let dy = fx.sub(this.goalY[i], py);
        const LIM = 3 * ONE;
        dx = fx.clamp(dx, -LIM, LIM);
        dy = fx.clamp(dy, -LIM, LIM);
        const dist = fx.sqrt(fx.add(fx.mul(dx, dx), fx.mul(dy, dy)));
        if (dist <= step) {
          nx = this.goalX[i];
          ny = this.goalY[i];
          arrived = true;
        } else {
          nx = fx.add(px, fx.div(fx.mul(dx, step), dist));
          ny = fx.add(py, fx.div(fx.mul(dy, step), dist));
        }
      } else {
        const fRef = this.fieldRef[i];
        const d = this.fields[fRef].dirs[tileY * w + tileX];
        nx = fx.add(px, fx.mul(DIR_VX[d], step));
        ny = fx.add(py, fx.mul(DIR_VY[d], step));
      }

      nx = this.clampX(nx);
      ny = this.clampY(ny);
      const ntx = nx >> 16;
      const nty = ny >> 16;
      // Air flies over everything: walls, buildings, rubble. The map edge
      // still holds, because clampX/clampY ran above -- an aircraft leaving
      // the play area is a bug, not a feature.
      // The mask a vehicle collides against includes boulders: without this
      // the FIELD would route round them and the straight-line final leg
      // would drive straight over one.
      const clip = type.moveDomain === DOMAIN_VEHICLE ? this.blockedVehicleMask : this.blocked;
      if (!type.isAir && clip[nty * w + ntx] !== 0) {
        if (clip[tileY * w + ntx] === 0) {
          ny = py;
        } else if (clip[nty * w + tileX] === 0) {
          nx = px;
        } else {
          nx = px;
          ny = py;
        }
      }
      // GH-976 (R0.4): the same three-branch slide against the region. Outside the `!isAir` guard above, so an aircraft
      // is held at the line too. A unit slides along the line and its order stands (`moving` stays 1); a unit above
      // side 1 (a civilian, a neutral) is never clamped. A separate `if` on a per-tick local, so a world with no
      // set-up runs the code above untouched.
      const sd = this.side[i];
      if (tight && sd <= 1 && region[(ny >> 16) * w + (nx >> 16)] !== sd) {
        const rx = nx >> 16;
        const ry = ny >> 16;
        if (region[tileY * w + rx] === sd && (type.isAir || clip[tileY * w + rx] === 0)) {
          ny = py;
        } else if (region[ry * w + tileX] === sd && (type.isAir || clip[ry * w + tileX] === 0)) {
          nx = px;
        } else {
          nx = px;
          ny = py;
        }
      }

      // GH-421: a hull never pushes another; it steers round, waits or, at its goal, stops.
      let finishHere = false;
      if (this.sepLive && (nx !== px || ny !== py) && this.sepParticipates(i)) {
        const bj = this.sepBlockedBy(i, px, py, nx, ny);
        let wait = this.sepWait[i];
        let last = this.sepLast[i];
        // A leg that ends in a range test (demolish, focus, garrison, board, charge) is not finished
        // by the goal being taken: the hull keeps trying, and the valve frees it in the end.
        const rangeGoal =
          this.demolishOrder[i] >= 0 ||
          this.focusTarget[i] >= 0 ||
          this.garrisonGoal[i] >= 0 ||
          this.boardGoal[i] >= 0 ||
          this.chargeOrder[i] >= 0;
        // GH-2962: a pass belongs to the goal it was made for (`sepPassMark`). Any new goal, whoever wrote it, and any
        // range order drops it with its count.
        const mark = this.sepPassMark(i);
        if (last >= 2 && (rangeGoal || last !== mark)) {
          wait = 0;
          last = 0;
          this.sepWait[i] = 0;
          this.sepLast[i] = 0;
        }
        if (bj < 0) {
          // The valve decays one a tick, so a hull that was jammed does not re-arm from zero -- but only
          // after a free tick that follows a free tick: a hull that steps clear, is pulled back and is
          // blocked again is going nowhere, and each free tick of that cycle must not pay off the last
          // blocked one.
          if (wait > 0 && last === 0) this.sepWait[i] = wait - 1;
          this.sepLast[i] = last >= 2 ? last : 0;
        } else {
          const jStill = this.sepHitStationary;
          // GH-1360 S5a-2 (§3.3 item 4): B+ runs BEFORE the valve when this is the final leg (nothing queued), so a
          // unit whose valve opened while it queued ends at contact with the goal another holds, and does not ghost
          // into it and rest inside. On a leg with more to come the valve still goes first.
          // GH-2962 (design: docs/superpowers/specs/2026-12-22-gh2962-drive-round-design.md): `held` is a parked hull
          // this step would go deeper into and which the valve may not open onto. A vehicle beside a parked hull that
          // covers its goal is held off; if the goal is past that hull it goes round, and `sepLast` holds the pass
          // mark. From then to the leg's end it is held off EVERY parked vehicle, and the count, never paid off (only
          // `last` 0 pays), runs out at `SEP_PASS_TICKS`. A range order is never held.
          const passing = last >= 2;
          let held = rangeGoal ? -1 : passing ? this.sepParked(i, nx, ny) : this.sepHeld(i, nx, ny);
          let round = passing || (held >= 0 && this.sepGoesRound(i, held));
          // A build leg ends at its work, beside the site, and the hold must not end it anywhere else: held 1.5 tiles
          // short, the builder stood with its order kept and the work was never raised. It still goes round where it
          // can. Where it cannot (the parked hull is not passed on the way, or the pass's count is full) the hold
          // gives way to what there was before it: the contact stop, or the valve.
          if (held >= 0 && this.buildSite[i] >= 0 && (!round || wait >= SEP_PASS_TICKS)) {
            held = -1;
            round = false;
          }
          // Once a hull is inside on a full count (the fallback, below) the parked hull no longer counts as holding it
          // (`sepParked` skips a hull it overlaps), so B+ must not end the leg there, halfway through: it goes on to
          // its goal, where the pass-through rule refuses the end until it is clear. A count that full is a pass's, or
          // a builder's whose pass has just given way (below): off a pass any other hull never passes 41, a step over
          // the valve's 40. A builder inside on a full count is not ended halfway through either: stopped there it is
          // out of reach of its site and deep in the hull, and its end is never refused, so it goes on to its tile.
          // Asked last, so `sepAtContact` reads the bodies `sepBlockedBy` placed; whoever reads them after `sepInside`
          // places them again.
          const bplus =
            !rangeGoal &&
            (wait < SEP_VALVE_TICKS || this.wpCount[i] === 0) &&
            this.sepAtContact(i, bj, jStill) &&
            !(wait >= SEP_PASS_TICKS && (this.sepEndGuarded(i) || this.buildSite[i] >= 0) && this.sepInside(i));
          // GH-2962, the fallback: going round has failed when a pass's count is full. The hull may then drive through,
          // as it did before the drive-round -- but only where the pass-through rule (GH-2990) can still put the end
          // of this leg off until the hull is clear: the last leg (a queued one ends at contact and takes the next),
          // of a kind the rule guards, with no stop refused in this place before (`sepMayRefuse`: a second end here
          // is accepted as it falls). On any other leg it stops where it is, as before.
          const spent =
            round && held >= 0 && wait >= SEP_PASS_TICKS && this.wpCount[i] === 0 && this.sepEndGuarded(i) && this.sepMayRefuse(i);
          const atContact = spent
            ? bplus
            : round && held >= 0
              ? wait >= SEP_PASS_TICKS
              : bplus || (held >= 0 && wait >= SEP_VALVE_TICKS);
          if (wait >= SEP_VALVE_TICKS && !atContact && (held < 0 || spent)) {
            // Ghost: today's step, while the valve is open (it closes once the count decays).
            this.sepLast[i] = round ? mark : 1;
          } else {
            this.sepLast[i] = round ? mark : 1;
            if (atContact) {
              nx = px;
              ny = py;
              finishHere = true;
              this.sepWait[i] = 0;
              if (this.sepDiag.on) this.sepNote(i, 2, bj);
            } else {
              const mx = fx.sub(nx, px);
              const my = fx.sub(ny, py);
              const headOn = !jStill && fx.cos(fx.sub(this.facing[i], this.facing[bj]) & 0xffff) < 0;
              // A same-way mover AHEAD is waited for (follow). Beside or behind, or ahead but also
              // regarding i as ahead (two hulls converging on one lane), the pair must not both wait:
              // i steers unless it is the higher id, which yields (the lower id has right of way).
              let notAhead = false;
              if (!jStill && !headOn) {
                const ahead = fx.add(fx.mul(mx, fx.sub(this.posX[bj], px)), fx.mul(my, fx.sub(this.posY[bj], py))) > 0;
                if (!ahead) {
                  notAhead = true;
                } else if (i < bj) {
                  const jAhead =
                    fx.add(
                      fx.mul(fx.cos(this.facing[bj]), fx.sub(px, this.posX[bj])),
                      fx.mul(fx.sin(this.facing[bj]), fx.sub(py, this.posY[bj]))
                    ) > 0;
                  notAhead = jAhead;
                }
              }
              let steered = false;
              let followed = false;
              if (!jStill && !headOn && !notAhead) {
                // Following a same-way mover ahead: close up to contact with it, no further. The largest
                // fraction of the step (to 1/32, five halvings) that is not blocked; a tick that gains
                // ground is following, not standing, and costs the valve nothing.
                let lo = 0;
                let hi = ONE;
                for (let k = 0; k < SEP_FOLLOW_HALVINGS; k++) {
                  const mid = (lo + hi) >> 1;
                  if (this.sepBlockedBy(i, px, py, fx.add(px, fx.mul(mx, mid)), fx.add(py, fx.mul(my, mid))) < 0) lo = mid;
                  else hi = mid;
                }
                const fxn = fx.add(px, fx.mul(mx, lo));
                const fyn = fx.add(py, fx.mul(my, lo));
                if (lo > 0 && (fxn !== px || fyn !== py)) {
                  nx = fxn;
                  ny = fyn;
                  followed = true;
                }
              }
              if (jStill || headOn || notAhead) {
                // Turn the step toward the normal that leads away from j's hull (from j's closest point to i's),
                // not away from j's centre: a step aimed past j's bearing would otherwise flip the side every
                // tick and the hull would creep along j's flank instead of going round it.
                const ti = this.unitTypes[this.typeIdx[i]];
                const tj = this.unitTypes[this.typeIdx[bj]];
                const cap = this.sepCap;
                let nX: Fx;
                let nY: Fx;
                if (ti.sepHalfLen <= ti.sepHalfWid || tj.sepHalfLen <= tj.sepHalfWid) {
                  // GH-1360 §3.3 item 1: with a circle in the pair only the SIGN of the cross product is read, so the
                  // un-normalised vector between the closest points will do: no fx.sqrt, no fx.div for the normal.
                  this.sepPlace(px, py, this.facing[i], ti, 0);
                  this.sepPlace(this.posX[bj], this.posY[bj], this.facing[bj], tj, 10);
                  closestSegmentPoints(cap, 0, 10, this.sepOut);
                  nX = fx.sub(this.sepOut[0], this.sepOut[2]);
                  nY = fx.sub(this.sepOut[1], this.sepOut[3]);
                } else {
                  hullCapsule(px, py, this.facing[i], ti.sepHalfLen, ti.sepHalfWid, ti.sepCentre, cap, 0);
                  hullCapsule(this.posX[bj], this.posY[bj], this.facing[bj], tj.sepHalfLen, tj.sepHalfWid, tj.sepCentre, cap, 10);
                  capsuleOverlap(cap, 0, 10, this.sepOut);
                  nX = this.sepOut[0];
                  nY = this.sepOut[1];
                }
                let cross = fx.sub(fx.mul(mx, nY), fx.mul(my, nX));
                if (cross === 0) cross = fx.sub(fx.mul(my, fx.sub(this.posX[bj], px)), fx.mul(mx, fx.sub(this.posY[bj], py)));
                const away = cross > 0 ? 1 : -1;
                for (let k = 0; k < 2 && !steered; k++) {
                  const c = k === 0 ? SEP_COS_45 : 0;
                  const sn = (k === 0 ? SEP_COS_45 : ONE) * away;
                  const cx = this.clampX(fx.add(px, fx.sub(fx.mul(mx, c), fx.mul(my, sn))));
                  const cy = this.clampY(fx.add(py, fx.add(fx.mul(mx, sn), fx.mul(my, c))));
                  const ctx = cx >> 16;
                  const cty = cy >> 16;
                  if (clip[cty * w + ctx] !== 0 || clip[tileY * w + ctx] !== 0 || clip[cty * w + tileX] !== 0) continue;
                  if (this.sepBlockedBy(i, px, py, cx, cy) >= 0) continue;
                  nx = cx;
                  ny = cy;
                  steered = true;
                  // Going round is progress, not waiting: a tick spent standing costs two, a tick spent
                  // steering one (a pass of a parked hull takes thirty-odd blocked ticks at full speed).
                  this.sepWait[i] = wait >= 255 ? 255 : wait + 1;
                }
              }
              if (followed) {
                // Closing up on its leader: a free tick for the valve (it decays after a free tick, as above).
                if (wait > 0 && last === 0) this.sepWait[i] = wait - 1;
                this.sepLast[i] = round ? mark : 0;
              } else {
                if (!steered) {
                  nx = px;
                  ny = py;
                  this.sepWait[i] = wait + 2 > 255 ? 255 : wait + 2;
                  if (wait < SEP_VALVE_TICKS && this.sepWait[i] >= SEP_VALVE_TICKS && this.sepDiag.on) this.sepNote(i, 1, bj);
                }
              }
            }
          }
        }
      }
      // GH-976 (R0.4): separation steers sideways and tests only the terrain, so a final pass puts back any step that
      // ended outside the unit's region. The unit holds where it stood.
      if (tight && sd <= 1 && (nx !== px || ny !== py) && region[(ny >> 16) * w + (nx >> 16)] !== sd) {
        nx = px;
        ny = py;
      }
      const mvx = fx.sub(nx, px);
      const mvy = fx.sub(ny, py);
      if (mvx !== 0 || mvy !== 0) {
        this.displaced[i] = 1;
        const heading = fx.atan2(mvy, mvx);
        if (this.aimTurned[i] === 1) {
          // stepCombat put this hull on its target, provisionally. Redo that
          // turn from where it started, bounded to AIM_OFF_HEADING_MAX either
          // side of the direction actually travelled: the unit advances facing
          // its march and covers the threat, instead of walking sideways with
          // its feet sliding — there is one movement clip and it is a forward
          // walk. Merely skipping this branch (leaving the combat turn alone)
          // is what moonwalked; turning toward the heading again is what
          // cancels the aim to the bit, since both turns share `turnPerTick`.
          const off = fx.clamp(
            fx.angleDiff(this.aimDesired[i], heading),
            -AIM_OFF_HEADING_MAX,
            AIM_OFF_HEADING_MAX
          );
          this.facing[i] = this.aimFrom[i];
          this.turnToward(i, (heading + off) & 0xffff);
        } else {
          // The hull follows the line of march.
          this.turnToward(i, heading);
        }
      }
      this.posX[i] = nx;
      this.posY[i] = ny;
      if (finishHere || (arrived && nx === this.goalX[i] && ny === this.goalY[i])) {
        // GH-2990: the leg does not end inside a standing hull. Tested at the pose just written.
        if (this.sepEndRefused(i)) {
          this.sepThru[i] = SEP_THRU_CLEAR + 1;
          this.sepThruLive = true;
          this.sepThruX[i] = nx;
          this.sepThruY[i] = ny;
          // Its leg is over but for getting clear: the goal is where it stands, kept so by every clearing step. A
          // goal anywhere else is therefore one somebody has since given it, and the clearing gives way to it. It
          // follows no field any more (as a hull whose hold is refused does not).
          this.goalX[i] = nx;
          this.goalY[i] = ny;
          this.fieldRef[i] = -1;
        } else {
          this.finishLeg(i);
        }
      } else if ((mvx !== 0 || mvy !== 0) && this.sepThru[i] === SEP_THRU_HELD && !this.sepInside(i)) {
        // GH-2990: an accepted stop is forgotten once the hull has really driven off: a step that leaves it clear
        // of every standing hull. Until then a new halt is accepted untested, so a target lost for a step (or a
        // pinned crawl) never re-opens the question with a friend parked in it.
        this.sepThru[i] = 0;
      }
    }
  }

  /** GH-421: a participant is a living, surface, un-boarded, un-garrisoned, ground unit with a footprint. */
  private sepParticipates(i: number): boolean {
    const t = this.unitTypes[this.typeIdx[i]];
    return (
      t.sepHalfWid > 0 &&
      !t.isAir &&
      this.alive[i] === 1 &&
      this.carriedBy[i] < 0 &&
      this.garrisonedIn[i] < 0 &&
      this.tunnelIn[i] < 0
    );
  }

  /** Rebuild the bucket grids from this tick's participants, ascending id: hulls in `sepHead`, circles in
   *  `sepFootHead` (GH-1360 §4), one pass. Both grids and the circle count are written before any read. */
  private buildSepGrid(): void {
    this.sepHead.fill(-1);
    this.sepFootHead.fill(-1);
    this.sepFootN = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || !this.sepParticipates(i)) continue;
      const t = this.unitTypes[this.typeIdx[i]];
      if (t.sepHalfLen <= t.sepHalfWid) {
        const cell = (this.posY[i] >> SEP_FOOT_CELL_SHIFT_RAW) * this.sepFootCols + (this.posX[i] >> SEP_FOOT_CELL_SHIFT_RAW);
        this.sepNext[i] = this.sepFootHead[cell];
        this.sepFootHead[cell] = i;
        this.sepFootN++;
        continue;
      }
      const cell = (this.posY[i] >> SEP_CELL_SHIFT_RAW) * this.sepCols + (this.posX[i] >> SEP_CELL_SHIFT_RAW);
      this.sepNext[i] = this.sepHead[cell];
      this.sepHead[cell] = i;
    }
  }

  /** A participant's body into the capsule scratch at o: a centred circle as a point (`pointBody`, no sine or
   *  cosine), anything else as `hullCapsule` writes it. The two are the same numbers for a centred circle. */
  private sepPlace(x: Fx, y: Fx, facing: Fx, t: UnitType, o: number): void {
    this.sepPlaceIn(this.sepCap, x, y, facing, t, o);
  }

  private sepPlaceIn(cap: Int32Array, x: Fx, y: Fx, facing: Fx, t: UnitType, o: number): void {
    if (t.sepHalfLen <= t.sepHalfWid && t.sepCentre === 0) pointBody(x, y, t.sepHalfWid, cap, o);
    else hullCapsule(x, y, facing, t.sepHalfLen, t.sepHalfWid, t.sepCentre, cap, o);
  }

  /**
   * GH-1360 §3.3 item 3, the pair exemptions, checked at the top of the narrow phase: a boarder and the carrier it
   * is boarding (either way round), a medic and the casualty it is working on (either way round), and a rider for
   * the tick it came out of a carrier (against every body). None of these can be a pair of participants until a
   * foot type declares a footprint: no shipped type with one can embark, none is a medic, and none is a casualty.
   */
  /** GH-1946: is `m` a medic WORKING on `t` (any job but idle)? An idle medic's `medTarget` holds the squad it gave up on (the tend give-up memory),
   *  which must not keep the pair exempt from separation: a squad he abandoned is an ordinary body again. */
  private medWorksOn(m: number, t: number): boolean {
    return this.medTarget[m] === t && this.medState[m] !== MED_IDLE;
  }

  private sepExempt(i: number, j: number): boolean {
    return (
      this.boardGoal[i] === j ||
      this.boardGoal[j] === i ||
      this.medWorksOn(i, j) ||
      this.medWorksOn(j, i) ||
      this.sepOff[i] === 1 ||
      this.sepOff[j] === 1
    );
  }


  /** Whether j is going somewhere this tick (the stepMovement skip list, as a predicate). */
  private sepMoves(j: number): boolean {
    return (
      this.moving[j] === 1 &&
      // GH-1360 S5a-2 (§3.3 item 2): a member held at a formation checkpoint keeps `moving` 1 but goes nowhere.
      this.fmDuty[j] !== FM_DUTY_WAIT &&
      this.mobilityKilled[j] === 0 &&
      this.brace[j] === BRACE_NONE &&
      // GH-2990: a hull whose stop was refused goes on, so nobody counts it as standing.
      (this.sepOwes(j) || !(this.attackMove[j] === 1 && this.engaging[j] === 1)) &&
      this.pinned[j] === 0 &&
      this.routed[j] === 0 &&
      this.prisoner[j] === 0
    );
  }

  /** GH-2990: whether i's stop has been refused and not yet accepted (passing or clearing). */
  private sepOwes(i: number): boolean {
    const p = this.sepThru[i];
    return p !== 0 && p < SEP_THRU_HELD;
  }

  /** GH-2990: whether the end of i's leg was refused and it is clearing the hull it stands in. */
  private sepClearing(i: number): boolean {
    const p = this.sepThru[i];
    return p > SEP_THRU_CLEAR && p < SEP_THRU_HELD;
  }

  /** GH-2990: a hull (not a circle) that takes part in separation: the only bodies the pass-through rule reads. */
  private sepIsHull(i: number): boolean {
    const t = this.unitTypes[this.typeIdx[i]];
    return this.sepLive && t.sepHalfLen > t.sepHalfWid && this.sepParticipates(i);
  }

  /**
   * GH-2990: whether hull i's body, where it now stands, is more than SEP_INSIDE_MIN inside the body of a hull that
   * goes nowhere this tick. Its own walk of the hull grid (`sepBlockedBy` asks
   * about a step and returns early). Called only from stepMovement, after `buildSepGrid`, and only when no caller
   * holds bodies in the capsule scratch. Reads only; allocates nothing.
   */
  private sepInside(i: number): boolean {
    const ti = this.unitTypes[this.typeIdx[i]];
    const cap = this.sepCap;
    const px = this.posX[i];
    const py = this.posY[i];
    hullCapsule(px, py, this.facing[i], ti.sepHalfLen, ti.sepHalfWid, ti.sepCentre, cap, 0);
    const cx = px >> SEP_CELL_SHIFT_RAW;
    const cy = py >> SEP_CELL_SHIFT_RAW;
    const rows = this.sepHead.length / this.sepCols;
    for (let gy = cy - SEP_VISIT; gy <= cy + SEP_VISIT; gy++) {
      if (gy < 0 || gy >= rows) continue;
      for (let gx = cx - SEP_VISIT; gx <= cx + SEP_VISIT; gx++) {
        if (gx < 0 || gx >= this.sepCols) continue;
        for (let j = this.sepHead[gy * this.sepCols + gx]; j >= 0; j = this.sepNext[j]) {
          if (j === i || this.alive[j] === 0 || this.sepMoves(j)) continue;
          if (this.carriedBy[j] >= 0 || this.garrisonedIn[j] >= 0 || this.tunnelIn[j] >= 0) continue;
          const tj = this.unitTypes[this.typeIdx[j]];
          const reach = fx.add(ti.sepBound, tj.sepBound);
          const dx = this.posX[j] - px;
          const dy = this.posY[j] - py;
          if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
          if (this.sepExempt(i, j)) continue;
          hullCapsule(this.posX[j], this.posY[j], this.facing[j], tj.sepHalfLen, tj.sepHalfWid, tj.sepCentre, cap, 10);
          if (capsuleOverlap(cap, 0, 10, this.sepOut) > SEP_INSIDE_MIN) return true;
        }
      }
    }
    return false;
  }

  /** GH-2990: whether i is 1.5 tiles (SEP_THRU_HALT_TILES_SQ) or more, in a straight line, from where its halt to
   *  fire was refused: the short allowance of a refused halt, which is the stop that carries a hull towards its target. */
  private sepHaltFar(i: number): boolean {
    return distSqFx(fx.sub(this.posX[i], this.sepThruX[i]), fx.sub(this.posY[i], this.sepThruY[i])) >= SEP_THRU_HALT_TILES_SQ;
  }

  /** GH-2990: whether i is 5 tiles (SEP_THRU_TILES_SQ) or more, in a straight line, from where a stop of its was last refused. */
  private sepThruFar(i: number): boolean {
    return distSqFx(fx.sub(this.posX[i], this.sepThruX[i]), fx.sub(this.posY[i], this.sepThruY[i])) >= SEP_THRU_TILES_SQ;
  }

  /**
   * GH-2990: whether a stop of i's may be refused where it stands. Once in a place: a refusal is one stop put off
   * until the hull is clear, and when it is over (clear, out of time, given somewhere else to go) no stop of that
   * hull is refused again until it is SEP_THRU_TILES from where one last was. Without this an order given again and
   * again started a fresh refusal each time: a hull sent every half second to a goal inside a parked hull, with a
   * target in reach, drove for ever where before the rule it stood and fired. Nothing forgets the place but distance.
   *
   * One refusal may run on from a halt into the end of that leg, or into a hold: a hull whose halt is being refused
   * now (1..SEP_THRU_TICKS) is asked no place.
   */
  private sepMayRefuse(i: number): boolean {
    const p = this.sepThru[i];
    if (p !== 0 && p <= SEP_THRU_TICKS) return true;
    return (this.sepThruX[i] | this.sepThruY[i]) === 0 || this.sepThruFar(i);
  }

  /** GH-2990: whether tile (tx, ty) is a one-tile passage in `clip`: open, with a wall (or the map's edge) on both
   *  sides of it, west and east or north and south. */
  private sepPassage(clip: Uint8Array, tx: number, ty: number): boolean {
    const w = this.width;
    const t = ty * w + tx;
    if (clip[t] !== 0) return false;
    if ((tx === 0 || clip[t - 1] !== 0) && (tx === w - 1 || clip[t + 1] !== 0)) return true;
    return (ty === 0 || clip[t - w] !== 0) && (ty === this.height - 1 || clip[t + w] !== 0);
  }

  /**
   * GH-2990: whether hull i, were it at (x, y) heading along the unit vector (ux, uy), has a one-tile passage ahead
   * of its centre, as far as a tile beyond its nose, and its centre is not in one. A stop the rule puts off is taken
   * up again on the first clear ground, and beyond a hull parked before a gate that ground is the gate: the vehicle
   * then fights, or parks, across the only way through (qasr_liwan_4_clearance: the forecourt's people shut in
   * behind an IFV, and on another seed behind an APC whose nose was in the gate when it wanted to halt). So with a
   * passage ahead the rule stands aside and the stop is where it was before the rule. A hull whose centre is in a
   * passage is not held back: on is its way out.
   * Reads the terrain mask only (a wall to this hull's kind), a quarter tile at a time.
   */
  private sepPassageAhead(i: number, x: Fx, y: Fx, ux: Fx, uy: Fx): boolean {
    const type = this.unitTypes[this.typeIdx[i]];
    const clip = type.moveDomain === DOMAIN_VEHICLE ? this.blockedVehicleMask : this.blocked;
    if (this.sepPassage(clip, x >> 16, y >> 16)) return false;
    const reach = fx.add(type.sepBound, ONE);
    for (let d = ONE >> 2; d <= reach; d += ONE >> 2) {
      const sx = fx.add(x, fx.mul(ux, d));
      const sy = fx.add(y, fx.mul(uy, d));
      if (sx < 0 || sy < 0) break;
      const tx = sx >> 16;
      const ty = sy >> 16;
      if (tx >= this.width || ty >= this.height) break;
      if (this.sepPassage(clip, tx, ty)) return true;
    }
    return false;
  }

  /**
   * Whether hull i, where it stands, has a one-tile passage ahead ON ITS WAY: the tiles its next steps lead to, as
   * `stepMovement` will take them. Not along its facing: a hull follows its flow field at once and turns at its
   * turn rate, so one that has just come round onto a gate's row can point most of a right angle off the way it
   * is going, and a look along the facing lands on the wall beside the gate (the sixth sim-guard read: such a hull
   * was still driven into the gate). The way is the field's own next tiles from the tile the hull stands on, as
   * many as `sepPassageAhead` looks; with no direction of the field's on its tile it makes straight for its goal
   * (movement's final leg), and the look goes along that line; on its goal's tile it is not leaving the tile. A
   * hull whose centre is in a passage is not held back. Reads only.
   */
  private sepGateAhead(i: number): boolean {
    const px = this.posX[i];
    const py = this.posY[i];
    const type = this.unitTypes[this.typeIdx[i]];
    const clip = type.moveDomain === DOMAIN_VEHICLE ? this.blockedVehicleMask : this.blocked;
    const w = this.width;
    let tx = px >> 16;
    let ty = py >> 16;
    if (this.sepPassage(clip, tx, ty)) return false;
    const f = this.fieldRef[i];
    if (f >= 0 && this.fields[f].dirs[ty * w + tx] !== DIR_NONE) {
      const dirs = this.fields[f].dirs;
      for (let k = (fx.add(type.sepBound, ONE) + 0xffff) >> 16; k > 0; k--) {
        const d = dirs[ty * w + tx];
        if (d === DIR_NONE) return false;
        tx += DIR_DX[d];
        ty += DIR_DY[d];
        if (tx < 0 || ty < 0 || tx >= w || ty >= this.height) return false;
        if (this.sepPassage(clip, tx, ty)) return true;
      }
      return false;
    }
    if (tx === this.goalX[i] >> 16 && ty === this.goalY[i] >> 16) return false;
    const dx = fx.clamp(fx.sub(this.goalX[i], px), -3 * ONE, 3 * ONE);
    const dy = fx.clamp(fx.sub(this.goalY[i], py), -3 * ONE, 3 * ONE);
    const dist = fx.sqrt(fx.add(fx.mul(dx, dx), fx.mul(dy, dy)));
    if (dist === 0) return false;
    return this.sepPassageAhead(i, px, py, fx.div(dx, dist), fx.div(dy, dist));
  }

  /**
   * GH-2990, site B: whether the halt to fire that attack-mover i would begin or keep this tick is refused. A halt
   * already accepted is kept (never revoked). A halt that would begin inside a standing hull is refused, and counted,
   * until the hull is clear, SEP_THRU_HALT_TICKS have gone (2 s), it is 1.5 tiles (SEP_THRU_HALT_TILES_SQ) from
   * where it was first refused or a one-tile passage lies ahead of it (`sepGateAhead`), whichever comes first; then
   * it is accepted where the hull stands. The halt has shorter limits than the end of a leg because it is the stop
   * that carries a hull on towards its target. (A pinned unit holds no target, so none reaches here.)
   */
  private sepHaltRefused(i: number): boolean {
    if (!this.sepIsHull(i)) return false;
    const p = this.sepThru[i];
    // A stop is not carried into a one-tile passage: with one ahead the halt is accepted where the hull stands, as
    // before the rule (`sepGateAhead`, asked last: only of a hull that would otherwise be refused).
    if (p === 0) {
      if (!this.sepMayRefuse(i) || !this.sepInside(i) || this.sepGateAhead(i)) {
        this.sepThru[i] = SEP_THRU_HELD;
        return false;
      }
      this.sepThruX[i] = this.posX[i];
      this.sepThruY[i] = this.posY[i];
      this.sepThruLive = true;
    } else if (p >= SEP_THRU_HALT_TICKS || this.sepHaltFar(i) || !this.sepInside(i) || this.sepGateAhead(i)) {
      this.sepThru[i] = SEP_THRU_HELD;
      return false;
    }
    this.sepThru[i] = p + 1;
    return true;
  }

  /** GH-2990, site C: whether the hold proposed for i this tick (by stepFocus, or by the attack order itself) is
   *  refused: a living hull, not pinned, with its tracks, standing inside a standing hull. Whoever proposed it asked
   *  the place (`sepMayRefuse`), which is what stops a hull whose only ground in reach is inside another from
   *  clearing out, chasing back in and clearing out again: the second hold is accepted. */
  private sepHoldRefused(i: number): boolean {
    if (this.alive[i] === 0 || this.mobilityKilled[i] === 1 || this.pinned[i] === 1) return false;
    // The hold is its attack order's. A later order in the same tick (a halt, a stance, smoke) took the focus, and
    // the proposal goes with it: a player's halt is always obeyed.
    if (this.focusTarget[i] < 0) return false;
    return this.sepInside(i);
  }

  /**
   * GH-2990, site A: whether the end of i's leg, decided this tick at the pose just written, is refused: a final leg
   * of a hull that is not at its work, not in a formation, not pinned, and that stands inside a standing hull. It
   * then clears that hull before the leg ends (`sepClearStep`). Once in a place (`sepMayRefuse`): a refused halt may
   * run on into this, and a halt accepted without a refusal does not excuse it, but a second stop refused in the
   * same place is none.
   */
  private sepEndRefused(i: number): boolean {
    if (this.wpCount[i] > 0 || this.pinned[i] === 1 || !this.sepEndGuarded(i)) return false;
    return this.sepMayRefuse(i) && this.sepInside(i);
  }

  /** GH-2990: whether i is a hull whose final leg the pass-through rule guards. GH-2962's fallback drives through a
   *  parked vehicle only for one of these. */
  private sepEndGuarded(i: number): boolean {
    if (!this.sepIsHull(i)) return false;
    if (this.fmLive && this.fmGroup[i] >= 0) return false;
    // A leg that ends at another body, a building or a work site is where it means to be; so is a kamikaze's, and
    // a sweeper's: it searches what it stands on only at rest, within a tile and a half, and is given its next leg
    // from there. Cleared out of that reach it was sent straight back, and never searched.
    return !(
      this.sweepOrder[i] === 1 ||
      this.demolishOrder[i] >= 0 ||
      this.focusTarget[i] >= 0 ||
      this.garrisonGoal[i] >= 0 ||
      this.boardGoal[i] >= 0 ||
      this.chargeOrder[i] >= 0 ||
      this.defuseOrder[i] >= 0 ||
      this.buildSite[i] >= 0 ||
      this.unitTypes[this.typeIdx[i]].isKamikaze
    );
  }

  /**
   * GH-2990, site A: one tick of a hull clearing the standing hull its leg would have ended in. It takes the first
   * step that the ground allows and that `sepBlockedBy` does not refuse (so it goes no deeper into anything): straight
   * on along its facing, then 45 and 90 degrees to one side, then to the other. Clear, out of steps or out of time,
   * the leg ends where the hull stands. It needs no distance limit: no step goes deeper into a hull or into one it
   * does not already overlap, so it only ever slides out of the hulls it began in, a hull length or so.
   *
   * While it clears, its goal is where it stands (the gate and every step here write it). Thirty-odd places give a
   * unit a new goal, and none of them need know about this: a goal that is not its own position is a new one, the
   * count is dropped, and false is returned so the caller moves it as any mover.
   *
   * A clearing hull does not aim its body: stepCombat's provisional turn onto a target is taken back, or "straight
   * on" would bend a little further toward the target every tick.
   */
  private sepClearStep(i: number, tight: boolean, region: Int8Array): boolean {
    const p = this.sepThru[i];
    const px = this.posX[i];
    const py = this.posY[i];
    if (this.goalX[i] !== px || this.goalY[i] !== py) {
      this.sepThru[i] = 0;
      return false;
    }
    if (p >= SEP_THRU_CLEAR + SEP_THRU_TICKS || this.pinned[i] === 1 || !this.sepInside(i)) {
      this.sepThru[i] = 0;
      this.finishLeg(i);
      return true;
    }
    if (this.aimTurned[i] === 1) {
      this.facing[i] = this.aimFrom[i];
      this.aimTurned[i] = 0;
    }
    const type = this.unitTypes[this.typeIdx[i]];
    const w = this.width;
    const tileX = px >> 16;
    const tileY = py >> 16;
    const step = this.baseStep(i);
    const ux = fx.cos(this.facing[i]);
    const uy = fx.sin(this.facing[i]);
    const mx = fx.mul(ux, step);
    const my = fx.mul(uy, step);
    const clip = type.moveDomain === DOMAIN_VEHICLE ? this.blockedVehicleMask : this.blocked;
    const sd = this.side[i];
    for (let k = 0; k < 5; k++) {
      const c = k === 0 ? ONE : k === 1 || k === 3 ? SEP_COS_45 : 0;
      const sn = k === 0 ? 0 : k === 1 ? SEP_COS_45 : k === 2 ? ONE : k === 3 ? -SEP_COS_45 : -ONE;
      const cx = this.clampX(fx.add(px, fx.sub(fx.mul(mx, c), fx.mul(my, sn))));
      const cy = this.clampY(fx.add(py, fx.add(fx.mul(mx, sn), fx.mul(my, c))));
      if (cx === px && cy === py) continue;
      const ctx = cx >> 16;
      const cty = cy >> 16;
      if (clip[cty * w + ctx] !== 0 || clip[tileY * w + ctx] !== 0 || clip[cty * w + tileX] !== 0) continue;
      if (tight && sd <= 1 && region[cty * w + ctx] !== sd) continue;
      // Not into a one-tile passage: clear to one side of it, or end where it stands. The step's own tile is asked
      // as well as the look ahead, whose first sample is a quarter tile out: a shorter step can cut the gate's corner.
      if (!this.sepPassage(clip, tileX, tileY) && this.sepPassage(clip, ctx, cty)) continue;
      if (this.sepPassageAhead(i, px, py, fx.sub(fx.mul(ux, c), fx.mul(uy, sn)), fx.add(fx.mul(ux, sn), fx.mul(uy, c)))) continue;
      if (this.sepBlockedBy(i, px, py, cx, cy) >= 0) continue;
      this.displaced[i] = 1;
      this.turnToward(i, fx.atan2(fx.sub(cy, py), fx.sub(cx, px)));
      this.posX[i] = cx;
      this.posY[i] = cy;
      this.goalX[i] = cx;
      this.goalY[i] = cy;
      this.sepThru[i] = p + 1;
      return true;
    }
    // No way out that goes no deeper: the leg ends where it stands, as it did before the rule.
    this.sepThru[i] = 0;
    this.finishLeg(i);
    return true;
  }

  /** The facing i will have after stepping (mx, my): `turnToward` on the heading, as stepMovement does it
   *  (a hull put on its target by stepCombat keeps the facing it has). Reads only. */
  private sepFacingAfter(i: number, mx: Fx, my: Fx): Fx {
    if (this.aimTurned[i] === 1) return this.facing[i];
    const cap = this.unitTypes[this.typeIdx[i]].turnPerTick;
    const da = fx.angleDiff(fx.atan2(my, mx), this.facing[i]);
    return (this.facing[i] + fx.clamp(da, -cap, cap)) & 0xffff;
  }

  /**
   * The participant that blocks i's step p -> n, or -1. A step is blocked by j when it overlaps j
   * and deepens the overlap i already had, so hulls spawned inside each other can still part.
   * j < i is read where it now stands; a moving j > i one nominal step ahead along its facing.
   * A stationary blocker wins over a moving one; sepHitStationary says which was returned.
   * The hull grid is walked first, exactly as GH-421 walks it, then the foot grid (GH-1360 §4) when it holds
   * anyone. Reads only; allocates nothing.
   */
  private sepBlockedBy(i: number, px: Fx, py: Fx, nx: Fx, ny: Fx): number {
    const ti = this.unitTypes[this.typeIdx[i]];
    const circI = ti.sepHalfLen <= ti.sepHalfWid;
    if (circI && ti.sepCentre === 0) {
      // A centred circle has no facing to turn: two points, no sine, cosine or atan2.
      pointBody(px, py, ti.sepHalfWid, this.sepCap, 0);
      pointBody(nx, ny, ti.sepHalfWid, this.sepCap, 5);
    } else {
      const cap = this.sepCap;
      hullCapsule(px, py, this.facing[i], ti.sepHalfLen, ti.sepHalfWid, ti.sepCentre, cap, 0);
      // The hull turns toward its heading as it steps, so the candidate is tested at the facing it
      // will have, not the one it leaves with (a hull rotating past a neighbour is a step too).
      hullCapsule(nx, ny, this.sepFacingAfter(i, fx.sub(nx, px), fx.sub(ny, py)), ti.sepHalfLen, ti.sepHalfWid, ti.sepCentre, cap, 5);
    }
    const cx = nx >> SEP_CELL_SHIFT_RAW;
    const cy = ny >> SEP_CELL_SHIFT_RAW;
    const rows = this.sepHead.length / this.sepCols;
    let found = -1;
    this.sepHitStationary = false;
    for (let gy = cy - SEP_VISIT; gy <= cy + SEP_VISIT; gy++) {
      if (gy < 0 || gy >= rows) continue;
      for (let gx = cx - SEP_VISIT; gx <= cx + SEP_VISIT; gx++) {
        if (gx < 0 || gx >= this.sepCols) continue;
        for (let j = this.sepHead[gy * this.sepCols + gx]; j >= 0; j = this.sepNext[j]) {
          const v = this.sepPairBlocks(i, ti, circI, j, nx, ny);
          if (v === 0) continue;
          if (v === 2) {
            this.sepHitStationary = true;
            return j;
          }
          if (found < 0) found = j;
        }
      }
    }
    if (this.sepFootN > 0) {
      const visit = circI ? SEP_FOOT_VISIT_CIRCLE : SEP_FOOT_VISIT_HULL;
      const fcx = nx >> SEP_FOOT_CELL_SHIFT_RAW;
      const fcy = ny >> SEP_FOOT_CELL_SHIFT_RAW;
      const cols = this.sepFootCols;
      const frows = this.sepFootHead.length / cols;
      for (let gy = fcy - visit; gy <= fcy + visit; gy++) {
        if (gy < 0 || gy >= frows) continue;
        for (let gx = fcx - visit; gx <= fcx + visit; gx++) {
          if (gx < 0 || gx >= cols) continue;
          for (let j = this.sepFootHead[gy * cols + gx]; j >= 0; j = this.sepNext[j]) {
            const v = this.sepPairBlocks(i, ti, circI, j, nx, ny);
            if (v === 0) continue;
            if (v === 2) {
              this.sepHitStationary = true;
              return j;
            }
            if (found < 0) found = j;
          }
        }
      }
    }
    return found;
  }

  /**
   * One candidate j of `sepBlockedBy`, i's bodies already in the scratch at 0 (before) and 5 (after): 0 when j
   * does not block the step, 1 when it does and is moving, 2 when it does and is stationary. Hull against hull
   * is GH-421's capsule overlap, unchanged. A pair with a circle in it takes the fast path (GH-1360 §3.3 item 1):
   * squared distances, so no `fx.sqrt` and, between two circles, no `fx.div` either.
   */
  private sepPairBlocks(i: number, ti: UnitType, circI: boolean, j: number, nx: Fx, ny: Fx): number {
    if (j === i || this.alive[j] === 0) return 0;
    if (this.carriedBy[j] >= 0 || this.garrisonedIn[j] >= 0 || this.tunnelIn[j] >= 0) return 0;
    const tj = this.unitTypes[this.typeIdx[j]];
    let jx = this.posX[j];
    let jy = this.posY[j];
    const reach = fx.add(fx.add(ti.sepBound, tj.sepBound), HALF);
    const dx = jx - nx;
    const dy = jy - ny;
    if (dx > reach || dx < -reach || dy > reach || dy < -reach) return 0;
    if (this.sepExempt(i, j)) return 0;
    const mover = this.sepMoves(j);
    if (j > i && mover) {
      jx = fx.add(jx, fx.mul(fx.cos(this.facing[j]), tj.stepPerTick));
      jy = fx.add(jy, fx.mul(fx.sin(this.facing[j]), tj.stepPerTick));
    }
    const cap = this.sepCap;
    if (circI || tj.sepHalfLen <= tj.sepHalfWid) {
      this.sepPlace(jx, jy, this.facing[j], tj, 10);
      // Blocked when the step ends strictly inside contact AND nearer than it began: touching is apart, and a
      // step that is no deeper is never refused, so bodies that start inside each other can part.
      const rs = fx.add(cap[9], cap[14]);
      const newSq = bodyGapSq(cap, 5, 10, this.sepOut);
      if (newSq < fx.mul(rs, rs) && newSq < bodyGapSq(cap, 0, 10, this.sepOut)) return mover ? 1 : 2;
      return 0;
    }
    hullCapsule(jx, jy, this.facing[j], tj.sepHalfLen, tj.sepHalfWid, tj.sepCentre, cap, 10);
    const ovNew = capsuleOverlap(cap, 5, 10, this.sepOut);
    if (ovNew <= 0) return 0;
    if (ovNew <= capsuleOverlap(cap, 0, 10, this.sepOut)) return 0;
    return mover ? 1 : 2;
  }

  /**
   * GH-2962: the parked vehicle that covers i's goal and that i is beside, when this step (in `sepCap` at 0 and 5, as
   * `sepBlockedBy` left it) would go deeper into a parked vehicle, that one or any other; else -1.
   */
  private sepHeld(i: number, nx: Fx, ny: Fx): number {
    const hull = this.sepGoalHull(i);
    return hull >= 0 && this.sepParked(i, nx, ny) >= 0 ? hull : -1;
  }

  /** The first parked vehicle i's step would go deeper into, else -1: every one is asked, not only the blocker
   *  `sepBlockedBy` returned first. One i already overlaps does not count: held off the vehicle it is inside, a hull
   *  whose every way out goes deeper first could never leave it. */
  private sepParked(i: number, nx: Fx, ny: Fx): number {
    const ti = this.unitTypes[this.typeIdx[i]];
    const circI = ti.sepHalfLen <= ti.sepHalfWid;
    const cx = nx >> SEP_CELL_SHIFT_RAW;
    const cy = ny >> SEP_CELL_SHIFT_RAW;
    const rows = this.sepHead.length / this.sepCols;
    for (let gy = cy - SEP_VISIT; gy <= cy + SEP_VISIT; gy++) {
      if (gy < 0 || gy >= rows) continue;
      for (let gx = cx - SEP_VISIT; gx <= cx + SEP_VISIT; gx++) {
        if (gx < 0 || gx >= this.sepCols) continue;
        for (let j = this.sepHead[gy * this.sepCols + gx]; j >= 0; j = this.sepNext[j]) {
          if (this.sepPairBlocks(i, ti, circI, j, nx, ny) !== 2) continue;
          // `sepPairBlocks` left j at 10 beside i's present pose at 0.
          const tj = this.unitTypes[this.typeIdx[j]];
          if (!this.sepCapOverlaps(circI || tj.sepHalfLen <= tj.sepHalfWid)) return j;
        }
      }
    }
    return -1;
  }

  /** The first parked vehicle that covers i's goal and that i is within reach of, else -1; -1 too when the goal is
   *  inside any parked vehicle (a taken spot, which B+ and the valve go on handling as before, GH-1360). */
  private sepGoalHull(i: number): number {
    const cx = this.goalX[i] >> SEP_CELL_SHIFT_RAW;
    const cy = this.goalY[i] >> SEP_CELL_SHIFT_RAW;
    const rows = this.sepHead.length / this.sepCols;
    const bound = this.unitTypes[this.typeIdx[i]].sepBound;
    let hull = -1;
    for (let gy = cy - SEP_VISIT; gy <= cy + SEP_VISIT; gy++) {
      if (gy < 0 || gy >= rows) continue;
      for (let gx = cx - SEP_VISIT; gx <= cx + SEP_VISIT; gx++) {
        if (gx < 0 || gx >= this.sepCols) continue;
        for (let j = this.sepHead[gy * this.sepCols + gx]; j >= 0; j = this.sepNext[j]) {
          if (j === i || this.alive[j] === 0) continue;
          if (this.carriedBy[j] >= 0 || this.garrisonedIn[j] >= 0 || this.tunnelIn[j] >= 0) continue;
          if (this.sepExempt(i, j) || this.sepMoves(j)) continue;
          const cover = this.sepGoalCover(i, j);
          if (cover === 2) return -1;
          if (cover !== 1 || hull >= 0) continue;
          const reach = fx.add(fx.add(bound, this.unitTypes[this.typeIdx[j]].sepBound), HALF);
          if (fx.abs(fx.sub(this.posX[j], this.posX[i])) <= reach && fx.abs(fx.sub(this.posY[j], this.posY[i])) <= reach) hull = j;
        }
      }
    }
    return hull;
  }

  /** How i's goal sits to j: 2 inside j's body; 1 outside it but near enough that i's hull, there at some facing, could
   *  touch it (nearer to j's axis than j's half width plus i's bounding radius); 0 clear. */
  private sepGoalCover(i: number, j: number): number {
    const cap = this.sepGoalCap;
    pointBody(this.goalX[i], this.goalY[i], this.unitTypes[this.typeIdx[i]].sepBound, cap, 0);
    this.sepPlaceIn(cap, this.posX[j], this.posY[j], this.facing[j], this.unitTypes[this.typeIdx[j]], 5);
    const gap = bodyGapSq(cap, 0, 5, this.sepOut);
    if (gap < fx.mul(cap[9], cap[9])) return 2;
    const r = fx.add(cap[4], cap[9]);
    return gap < fx.mul(r, r) ? 1 : 0;
  }

  /** Whether i drives round the parked j it is held off: the goal lies past j, and i is not merely queued behind it
   *  for the same goal tile. */
  private sepGoesRound(i: number, j: number): boolean {
    const beyond =
      fx.add(
        fx.mul(fx.sub(this.goalX[i], this.posX[j]), fx.sub(this.posX[j], this.posX[i])),
        fx.mul(fx.sub(this.goalY[i], this.posY[j]), fx.sub(this.posY[j], this.posY[i]))
      ) > 0;
    if (!beyond) return false;
    if (this.goalX[j] >> 16 === this.goalX[i] >> 16 && this.goalY[j] >> 16 === this.goalY[i] >> 16) {
      const dI = distSqFx(fx.sub(this.goalX[i], this.posX[i]), fx.sub(this.goalY[i], this.posY[i]));
      const dJ = distSqFx(fx.sub(this.goalX[j], this.posX[j]), fx.sub(this.goalY[j], this.posY[j]));
      if (dJ < dI) return false;
    }
    return true;
  }

  /** Whether the bodies in the capsule scratch at 0 and 10 overlap (> 0 inside contact): GH-421's capsule overlap
   *  for two hulls, the squared compare when either is a circle (GH-1360 §3.3 item 1). */
  private sepCapOverlaps(circle: boolean): boolean {
    const cap = this.sepCap;
    if (circle) {
      const rs = fx.add(cap[4], cap[14]);
      return bodyGapSq(cap, 0, 10, this.sepOut) < fx.mul(rs, rs);
    }
    return capsuleOverlap(cap, 0, 10, this.sepOut) > 0;
  }

  /**
   * B+: a blocked leg ends where it stands when the goal is already taken -- a stationary j whose
   * hull would cover i's hull placed at i's goal, or a mover bound for the same goal tile and
   * nearer to it.
   */
  private sepAtContact(i: number, j: number, jStill: boolean): boolean {
    // GH-2990: a hull clearing out of another is leaving its goal, not making for it.
    const sameGoal =
      !this.sepClearing(j) && this.goalX[j] >> 16 === this.goalX[i] >> 16 && this.goalY[j] >> 16 === this.goalY[i] >> 16;
    const dI = distSqFx(fx.sub(this.goalX[i], this.posX[i]), fx.sub(this.goalY[i], this.posY[i]));
    const dJ = distSqFx(fx.sub(this.goalX[j], this.posX[j]), fx.sub(this.goalY[j], this.posY[j]));
    if (jStill && this.moving[j] === 0) {
      // j has stopped: its hull covers i's goal, or it queued up for the same goal tile nearer to it.
      if (sameGoal && dJ < dI) return true;
      const ti = this.unitTypes[this.typeIdx[i]];
      const tj = this.unitTypes[this.typeIdx[j]];
      this.sepPlace(this.goalX[i], this.goalY[i], this.facing[i], ti, 0);
      this.sepPlace(this.posX[j], this.posY[j], this.facing[j], tj, 10);
      return this.sepCapOverlaps(ti.sepHalfLen <= ti.sepHalfWid || tj.sepHalfLen <= tj.sepHalfWid);
    }
    if (this.moving[j] === 0 || !sameGoal) return false;
    // A mover bound for the same goal tile and nearer to it -- but only AT the goal: a hull blocked
    // in passing, tiles short of it, drives on once j has moved.
    const reach = fx.add(fx.add(this.unitTypes[this.typeIdx[i]].sepBound, this.unitTypes[this.typeIdx[j]].sepBound), HALF);
    return dI <= distSqFx(reach, 0) && dJ < dI;
  }

  private sepNote(i: number, kind: number, j: number): void {
    const d = this.sepDiag;
    if (d.log.length === 0) d.log = new Int32Array(4 * 4096); // lazily: a diagnostics run only
    if (kind === 1) d.valve++;
    else d.arrive++;
    const o = (d.count++ & 4095) * 4;
    d.log[o] = this.tickCount;
    d.log[o + 1] = i;
    d.log[o + 2] = kind;
    d.log[o + 3] = j;
  }

  /** GH-2962: drop a pass and its count, for a writer of a new goal that does not finish the old leg. A new goal the
   *  other writers give drops it too, unless the two goals share a mark. */
  private sepEndPass(i: number): void {
    if (this.sepLast[i] >= 2) {
      this.sepLast[i] = 0;
      this.sepWait[i] = 0;
    }
  }

  /** GH-2962: what `sepLast` holds while i goes round a parked hull, 2..255 from the goal's tile. */
  private sepPassMark(i: number): number {
    return (((this.goalX[i] >> 16) * 97 + (this.goalY[i] >> 16)) % 254) + 2;
  }

  /** The unit has reached its goal: carry straight on to the next queued leg, or stop. */
  private finishLeg(i: number): void {
    // GH-2962: a pass ends with its leg. First, so a member held at a checkpoint is cleared too.
    this.sepEndPass(i);
    if (this.fmLive && this.fmGroup[i] >= 0) {
      // GH-859 P1b (Ruling 12): a member away on a call stops where it was sent and never takes its queue.
      const duty = this.fmDuty[i];
      if (duty === FM_DUTY_OUT) {
        this.moving[i] = 0;
        this.fieldRef[i] = -1;
        return;
      }
      // (Ruling 13): home again. It is on the march once more, as an attack-mover if the formation's verb is one, and
      // the ordinary logic below takes it on to the checkpoint it was heading to.
      if (duty === FM_DUTY_RETURN) {
        const g = this.fmGroup[i];
        this.fmDuty[i] = FM_DUTY_NONE;
        if (this.fgAway[g] > 0) this.fgAway[g]--;
        this.attackMove[i] = this.formationTypes[this.fgType[g]].verb === FM_VERB_ATTACK ? 1 : 0;
      }
      // Ruling 6: a formation member at an intermediate checkpoint may be held for the dress.
      if (this.fmMarchHold(i)) return;
    }
    if (this.wpCount[i] > 0) {
      this.advanceLeg(i);
    } else {
      this.moving[i] = 0;
      this.fieldRef[i] = -1;
      // GH-859 P1a: the formation's arrival stance, once, on the final goal only.
      if (this.fmLive && this.fmArrive[i] !== 0) this.fmArrived(i);
    }
  }

  /** Next leg: shift the queue down and carry straight on. The caller has checked `wpCount[i] > 0`. */
  private advanceLeg(i: number): void {
    this.sepEndPass(i); // GH-2962: a released checkpoint comes here without finishing its leg
    const queued = this.wpCount[i];
    const base = i * MAX_WAYPOINTS;
    this.goalX[i] = this.wpX[base];
    this.goalY[i] = this.wpY[base];
    this.attackMove[i] = this.wpAttack[base];
    this.sweepOrder[i] = this.wpSweep[base];
    for (let k = 0; k < queued - 1; k++) {
      this.wpX[base + k] = this.wpX[base + k + 1];
      this.wpY[base + k] = this.wpY[base + k + 1];
      this.wpAttack[base + k] = this.wpAttack[base + k + 1];
      this.wpSweep[base + k] = this.wpSweep[base + k + 1];
    }
    this.wpCount[i] = queued - 1;
    this.fieldRef[i] = this.fieldFor(
      fx.toInt(this.goalX[i]),
      fx.toInt(this.goalY[i]),
      this.domainOf(i)
    );
    this.engaging[i] = 0;
  }

  /** GH-859 P1b, Ruling 6: whether a formation member that has reached a goal waits for the group's dress
   *  instead of going on. `fmLeg[i]` is the checkpoint it is heading to, and none gets past `fgRelease + 1`.
   *  Arriving at that checkpoint with checkpoints still to come, it WAITS: duty WAIT, counted once in `fgAtCp`,
   *  `moving` still 1 and the goal unchanged, so it re-arrives each tick and returns here at one compare (every
   *  system that acts on an idle unit leaves it alone). At a released checkpoint it goes straight on, and
   *  `fmLeg` moves with it. A final arrival (nothing queued) is not held. */
  private fmMarchHold(i: number): boolean {
    if (this.wpCount[i] === 0) return false;
    const g = this.fmGroup[i];
    const leg = this.fmLeg[i];
    // Only a row still marching dresses: a group in contact or sprung has nobody to wait for (a member that arrives at
    // a checkpoint after the drill ran passes straight through).
    if (this.fgState[g] === FM_MARCH && leg > this.fgRelease[g] && leg < this.fgLegs[g]) {
      if (this.fmDuty[i] !== FM_DUTY_WAIT) {
        this.fmDuty[i] = FM_DUTY_WAIT;
        this.fgAtCp[g]++;
      }
      return true;
    }
    this.fmLeg[i] = leg + 1;
    return false;
  }

  // ------------------------------------------------------------------- upkeep

  /** Field grids weather: screens thin out and lift, surface spoil erodes. */
  private stepFields(): void {
    const smoke = this.smoke;
    for (let i = 0; i < smoke.length; i++) {
      const v = smoke[i];
      if (v !== 0) smoke[i] = v > SMOKE_DECAY ? v - SMOKE_DECAY : 0;
    }
    for (let i = 0; i < this.count; i++) {
      if (this.smokeCooldown[i] > 0) this.smokeCooldown[i]--;
    }
    // Spoil weathers more slowly than smoke lifts, so it is only touched every
    // TRAIL_DECAY_EVERY ticks. Integer, like smoke — a fractional decay here
    // would be the "just this one calculation" the fixed-point invariant exists
    // to refuse.
    if (this.tickCount % TRAIL_DECAY_EVERY === 0) {
      const trail = this.trail;
      for (let i = 0; i < trail.length; i++) {
        const v = trail[i];
        if (v !== 0) trail[i] = v > TRAIL_DECAY ? v - TRAIL_DECAY : 0;
      }
    }
  }

  /**
   * Field works (#277, spec §3): refresh every unit's aura modifiers every
   * AURA_CADENCE_TICKS. Clears rate, cap, component threshold and accuracy, then for each
   * COMPLETE structure owned by side 0 or 1 with area effects, gives every unit of the
   * OWNER's side within an effect's radius of the centroid -- alive, on the surface, not
   * garrisoned, not carried, not air, in the effect's domain -- the MAX of rate, cap and
   * accuracy over covering effects and the MIN non-zero component threshold: overlapping
   * stations do not stack, and the answer is order-free. `auraRepairTicks` is stepUpkeep's
   * counter and is not touched here. Returns at once unless `fwLive` (D1); allocates nothing.
   */
  private stepAuras(): void {
    if (!this.fwLive) return;
    if (this.tickCount % AURA_CADENCE_TICKS !== 0) return;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      this.auraHealRate[i] = 0;
      this.auraHealCap[i] = 0;
      this.auraCompAt[i] = 0;
      this.auraAccMult[i] = ONE;
    }
    if (this.officerLive) {
      for (let i = 0; i < n; i++) {
        this.auraSuppDecay[i] = SUPP_DECAY;
        this.auraRoutTicks[i] = ROUT_AFTER_TICKS;
        this.auraDistribute[i] = 0;
        this.auraWorkRate[i] = ONE;
        this.auraBuildRate[i] = ONE;
        this.auraSigMult[i] = ONE;
      }
    }
    for (let s = 0; s < this.structureCount_; s++) {
      if (this.stAlive[s] === 0 || this.stProgress[s] !== ONE) continue;
      const owner = this.stOwner[s];
      if (owner !== 0 && owner !== 1) continue;
      const aura = this.structureTypes[this.stTypeIdx[s]].aura;
      if (aura === null) continue;
      const area = aura.area;
      const cx = this.stCx[s];
      const cy = this.stCy[s];
      for (let k = 0; k < area.length; k++) {
        const e = area[k];
        for (let i = 0; i < n; i++) {
          if (this.alive[i] === 0 || this.side[i] !== owner) continue;
          if (this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.tunnelIn[i] >= 0) continue;
          const t = this.unitTypes[this.typeIdx[i]];
          if (t.isAir) continue;
          if (e.affects === AFFECTS_FOOT && t.moveDomain !== DOMAIN_FOOT) continue;
          if (e.affects === AFFECTS_VEHICLE && t.moveDomain !== DOMAIN_VEHICLE) continue;
          if (distSqFx(fx.sub(this.posX[i], cx), fx.sub(this.posY[i], cy)) > e.radiusSq) continue;
          if (e.healRate > this.auraHealRate[i]) this.auraHealRate[i] = e.healRate;
          if (e.healCap > this.auraHealCap[i]) this.auraHealCap[i] = e.healCap;
          if (e.accMult > this.auraAccMult[i]) this.auraAccMult[i] = e.accMult;
          const c = e.compTicks;
          if (c > 0 && (this.auraCompAt[i] === 0 || c < this.auraCompAt[i])) this.auraCompAt[i] = c;
        }
      }
    }
    if (this.unitAuraLive) this.stepUnitAuras();
  }

  /**
   * E1 (GH-709): the unit half of stepAuras, the same max-over-effects rule into the same
   * columns, so a unit aura and a station never stack with each other or themselves. A
   * carrier counts while alive, not down, not garrisoned, not carried and not underground
   * (and, for a `stationary` effect, with no movement order: `moving[c] === 0`, the field-fix
   * assist's own "stands still"). An area effect covers what a station's does -- same
   * side, alive, surface, not garrisoned, not carried, not air, in the effect's domain --
   * within `radius` of the carrier, never the carrier itself. `passengers` covers the
   * carrier's own living riders (`carriedBy === c`) wherever it is, in the air included.
   * GH-707 wounded (`horsDeCombat`) are never covered by a UNIT aura (a station's coverage
   * is GH-707's and unchanged here), at cadence granularity: a unit aura heals pooled squad hp and
   * leaves bleeding to the medic's treat and the carrier's `stabilise_radius` (the E1 x
   * GH-707 ruling, in the PR). Called only while `unitAuraLive`; allocates nothing.
   */
  private stepUnitAuras(): void {
    const n = this.count;
    for (let c = 0; c < n; c++) {
      if (this.alive[c] === 0) continue;
      const cType = this.unitTypes[this.typeIdx[c]];
      const area = cType.aura;
      const hostile = cType.hostileArea;
      if (area === null && hostile === null) continue;
      if (this.garrisonedIn[c] >= 0 || this.carriedBy[c] >= 0 || this.tunnelIn[c] >= 0) continue;
      // A carrier that is itself down (GH-707) projects nothing.
      if (this.woundLive && this.horsDeCombat(c)) continue;
      // GH-298 (officers S3): a PINNED officer commands nobody (spec §1.2), so his whole aura is off until he unpins.
      // Officer sources only: a pinned medic still heals (unit-aura.test.ts pins that).
      if (cType.isOfficer && this.pinned[c] === 1) continue;
      const side = this.side[c];
      const cx = this.posX[c];
      const cy = this.posY[c];
      const still = this.moving[c] === 0;
      if (hostile !== null) this.stepHostileArea(hostile, side, cx, cy);
      if (area === null) continue;
      for (let k = 0; k < area.length; k++) {
        const e = area[k];
        if (e.stationary && !still) continue;
        const passengers = e.affects === AFFECTS_PASSENGERS;
        for (let i = 0; i < n; i++) {
          if (i === c || this.alive[i] === 0 || this.side[i] !== side) continue;
          if (passengers) {
            if (this.carriedBy[i] !== c) continue;
          } else {
            if (this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.tunnelIn[i] >= 0) continue;
            const t = this.unitTypes[this.typeIdx[i]];
            if (t.isAir) continue;
            if (e.affects === AFFECTS_FOOT && t.moveDomain !== DOMAIN_FOOT) continue;
            if (e.affects === AFFECTS_VEHICLE && t.moveDomain !== DOMAIN_VEHICLE) continue;
            if (distSqFx(fx.sub(this.posX[i], cx), fx.sub(this.posY[i], cy)) > e.radiusSq) continue;
          }
          if (this.woundLive && this.horsDeCombat(i)) continue;
          if (e.healRate > this.auraHealRate[i]) this.auraHealRate[i] = e.healRate;
          if (e.healCap > this.auraHealCap[i]) this.auraHealCap[i] = e.healCap;
          if (e.accMult > this.auraAccMult[i]) this.auraAccMult[i] = e.accMult;
          // GH-298 (officers S3): the officer fields, the same no-stacking rule: each recipient keeps the best value over
          // every covering effect, so two officers over one unit give the better of the two, in any spawn order.
          if (e.officer) {
            if (e.suppDecay < this.auraSuppDecay[i]) this.auraSuppDecay[i] = e.suppDecay;
            if (e.routTicks > this.auraRoutTicks[i]) this.auraRoutTicks[i] = e.routTicks;
            if (e.distribute) this.auraDistribute[i] = 1;
            if (e.workRate > this.auraWorkRate[i]) this.auraWorkRate[i] = e.workRate;
            if (e.buildRate > this.auraBuildRate[i]) this.auraBuildRate[i] = e.buildRate;
          }
        }
      }
    }
  }

  /** GH-298 (officers S3): one officer's `hostile_area` (Dalia's prove-the-route): every living ENEMY unit of the
   *  other fighting side, on the surface, in the ambush stance and within the radius, keeps the largest signature
   *  multiplier over covering effects. Read by detectionFrom for side-0 observers. Allocates nothing. */
  private stepHostileArea(hostile: readonly HostileAreaEffect[], side: number, cx: Fx, cy: Fx): void {
    const enemy = side === 0 ? 1 : side === 1 ? 0 : -1;
    if (enemy < 0) return;
    const n = this.count;
    for (let k = 0; k < hostile.length; k++) {
      const e = hostile[k];
      for (let i = 0; i < n; i++) {
        if (this.alive[i] === 0 || this.side[i] !== enemy || this.stance[i] !== 1) continue;
        if (this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.tunnelIn[i] >= 0) continue;
        if (distSqFx(fx.sub(this.posX[i], cx), fx.sub(this.posY[i], cy)) > e.radiusSq) continue;
        if (e.sigMult > this.auraSigMult[i]) this.auraSigMult[i] = e.sigMult;
      }
    }
  }

  // ------------------------------------------------------------------ ordered repair (GH-10 S2)
  //
  // The repair design ruled on GH-10 (docs/superpowers/specs/2026-12-20-repair-resupply-design.md §2): a `repair` order sends a repairer
  // (a type with a `repair` block) to a damaged friendly ground vehicle's flank, and while it stands there, still and unhit, the hull is
  // worked one step at a time -- stuck to slowed on the crew's own field-fix clock at REPAIR_FIELD_FIX_RATE, then slowed to sound, then
  // gun-out to live, `componentTicks` each -- with hp climbing alongside at the job's rate to its ceiling. No RNG, no float, no allocation.

  /** GH-10 S2: may `r` hold a repair job at all -- alive, a type with a `repair` block, not routed, carried, garrisoned or underground. */
  private repairerFit(r: number): boolean {
    if (r < 0 || r >= this.count || this.alive[r] === 0 || this.unitTypes[this.typeIdx[r]].repair === null) return false;
    return this.routed[r] === 0 && this.carriedBy[r] < 0 && this.garrisonedIn[r] < 0 && this.tunnelIn[r] < 0;
  }

  /** GH-10 S2: is `p` a hull repairer `r` may work -- a living ground vehicle of `r`'s side, not `r`, on the surface (not carried,
   *  garrisoned or underground). `moveDomain` is DOMAIN_FOOT for every aircraft, so the vehicle test refuses air too (D8). Says nothing
   *  about damage (`repairDamaged`). */
  private repairHull(r: number, p: number): boolean {
    if (p < 0 || p >= this.count || p === r || this.alive[p] === 0 || this.side[p] !== this.side[r]) return false;
    if (this.unitTypes[this.typeIdx[p]].moveDomain !== DOMAIN_VEHICLE) return false;
    return this.carriedBy[p] < 0 && this.garrisonedIn[p] < 0 && this.tunnelIn[p] < 0;
  }

  /** GH-10 S2: has hull `p` anything left for repairer `r`'s job -- stuck, slowed, gun-out, or hp below `r`'s ceiling. */
  private repairDamaged(r: number, p: number): boolean {
    if (this.mobilityKilled[p] !== 0 || this.mobilityDamaged[p] !== 0 || this.firepowerKilled[p] !== 0) return true;
    const job = this.unitTypes[this.typeIdx[r]].repair;
    return job !== null && this.hp[p] < fx.mul(this.unitTypes[this.typeIdx[p]].hp, job.hpCap);
  }

  /** GH-10 S2: the `repair` order's gate for one id. A stuck repairer (a D9 with its running gear out) cannot walk, so it takes only a
   *  hull it is already adjacent to. GH-2939: one that can walk needs a point to walk to (`repairPoint`): a hull with both flanks and both
   *  ends closed to it is refused, as the walk would end the job at once. */
  private repairGate(id: number, p: number): boolean {
    if (!this.repairerFit(id) || !this.repairHull(id, p) || !this.repairDamaged(id, p)) return false;
    if (this.repairAdjacent(id, p)) return true;
    return this.mobilityKilled[id] === 0 && this.repairPoint(id, p, false);
  }

  /** GH-10 S2: the app's read of the `repair` gate, so the click and the sim's refusal cannot drift (as `canTend`). Read-only. */
  canRepairHull(id: number, target: number): boolean {
    return this.repairGate(id, target);
  }

  /** GH-2951: the reason the app shows for a refused repair: a repairer that could take this hull (fit, an own damaged ground vehicle,
   *  able to walk) but has no spot beside it to work from -- not adjacent with a clear line, and no flank or end point open to it with
   *  one. False for any other refusal (those have no reason line) and for an accepted order. Read-only but for the capsule scratch. */
  repairNoClearSpot(id: number, target: number): boolean {
    if (id < 0 || id >= this.count || !this.repairerFit(id) || !this.repairHull(id, target) || !this.repairDamaged(id, target)) return false;
    if (this.mobilityKilled[id] !== 0) return false;
    return !this.repairAdjacent(id, target) && !this.repairPoint(id, target, false);
  }

  /** GH-10 S2: the hull repairer `r` is ordered onto, -1 for none (or an id out of range). Read-only, for the repairer's card. */
  repairTargetOf(r: number): number {
    return r >= 0 && r < this.count ? this.repairTarget[r] : -1;
  }

  /** The writes of an accepted `repair` (GH-10 S2), after the order's exit from any formation: the repairer drops every other job and
   *  stops; `stepRepairers`, later this tick, walks it to the hull's flank (it owns its movement from now on). The first one sets the
   *  latch. */
  private beginRepair(id: number, p: number): void {
    this.repairLive = true;
    this.repairTarget[id] = p;
    // GH-2951 (sim-guard): the goal is where it stands. The walk's stall stop reads "stopped, at contact with the hull, with this exact
    // point as its goal" as a walk that ended short; a goal left by the last order (the same repair given again while it walks round a
    // wall in gap reach of the hull, or after a halt) would read the same, and cancel the order the tick it was given.
    this.goalX[id] = this.posX[id];
    this.goalY[id] = this.posY[id];
    this.focusTarget[id] = -1;
    this.focusLost[id] = 0;
    this.wpCount[id] = 0;
    this.boardGoal[id] = -1;
    this.garrisonGoal[id] = -1;
    this.demolishOrder[id] = -1;
    this.breachOrderEnds(id); // GH-3031 x GH-10 (rehearsal): the repair order takes a breach team off its breach, as every other clear does
    this.chargeOrder[id] = -1;
    this.chargeTicks[id] = 0;
    this.moving[id] = 0;
    this.fieldRef[id] = -1;
    this.attackMove[id] = 0;
    this.sweepOrder[id] = 0;
    this.engaging[id] = 0;
    this.stance[id] = 0;
    // A type that is a medic as well (none ships) leaves its medic job, as an accepted attack does.
    if (this.woundLive && this.unitTypes[this.typeIdx[id]].rescue !== null) {
      this.medState[id] = MED_IDLE;
      this.medTarget[id] = -1;
      this.medTimer[id] = 0;
    }
  }

  /** GH-10 S2: unit `i`'s body into the capsule scratch at `o` for the repair reach, and its radius: a ground vehicle's GH-421 footprint
   *  capsule (`sepPlace`; a vehicle with no footprint is a point of radius 0), anything else (foot, and air, whose `moveDomain` is foot)
   *  a point of radius 0. */
  private repairBody(i: number, o: number): Fx {
    const t = this.unitTypes[this.typeIdx[i]];
    if (t.moveDomain === DOMAIN_VEHICLE) this.sepPlace(this.posX[i], this.posY[i], this.facing[i], t, o);
    else pointBody(this.posX[i], this.posY[i], 0, this.sepCap, o);
    return this.sepCap[o + 4];
  }

  /**
   * GH-10 S2 (D6): is repairer `r` adjacent to hull `p` -- the gap between `p`'s footprint capsule and `r`'s body (its capsule for a
   * vehicle, its centre on foot) at most REPAIR_GAP. Compared as squares (`bodyGapSq`, no root). Centres more than 8 tiles apart on an axis
   * are never adjacent (the widest footprint pair is under 4 tiles), which also keeps the squares inside Q16.16.
   */
  private repairAdjacent(r: number, p: number): boolean {
    // GH-2951 (the lead's ruling of 22 Dec): the gap, and a clear line, no wall or building between them.
    return this.repairGapReach(r, p) && this.repairLineClear(this.posX[r], this.posY[r], p);
  }

  /** GH-10 S2 (D6), the gap half of `repairAdjacent`: `r`'s body within REPAIR_GAP of `p`'s footprint, whatever stands between. */
  private repairGapReach(r: number, p: number): boolean {
    const dx = this.posX[r] - this.posX[p];
    const dy = this.posY[r] - this.posY[p];
    if (dx > REPAIR_NEAR || dx < -REPAIR_NEAR || dy > REPAIR_NEAR || dy < -REPAIR_NEAR) return false;
    const reach = REPAIR_GAP + this.repairBody(p, 0) + this.repairBody(r, 10);
    return bodyGapSq(this.sepCap, 10, 0, this.sepOut) <= fx.mul(reach, reach);
  }

  /**
   * GH-2951 (the lead's ruling of 22 Dec: a repair needs a clear line): is the tile line from (x, y) (a repairer's centre, or a point it
   * would walk to) to the nearest point of hull `p`'s footprint axis free of anything that stands between them? Blocking is `blocked` (a
   * building or any structure that walls a tile, and the `^` rock ridge) and `barrierWheel` (a barrier that stops wheels: a man cannot
   * work a hull through it either). Boulders, ditches and marsh are not: they are ground a man works across, and a D9 that cannot drive
   * them never stands in them. The start tile is the repairer's own and is not read (it stands there). A step that moves diagonally
   * passes only if one of the two tiles it cuts between is clear: a wall's corner pair is a wall. Integer Bresenham over tiles, at most a
   * few steps (the reach is under 4 tiles); a pure read but for the capsule scratch (slots 0 and 10, `sepOut`).
   */
  private repairLineClear(x: Fx, y: Fx, p: number): boolean {
    this.repairBody(p, 0);
    pointBody(x, y, 0, this.sepCap, 10);
    closestSegmentPoints(this.sepCap, 10, 0, this.sepOut);
    let x1 = this.sepOut[2] >> 16;
    let y1 = this.sepOut[3] >> 16;
    // A hull whose capsule overhangs a wall tile has its nearest axis point IN that wall; nothing stands between the bodies there, so the
    // line ends on the hull's own centre tile instead (sim-guard, GH-2951: else every line from that side read "a wall", and the D9 parked).
    if (this.repairWall(x1, y1)) {
      x1 = this.posX[p] >> 16;
      y1 = this.posY[p] >> 16;
    }
    let tx = x >> 16;
    let ty = y >> 16;
    let dx = x1 - tx;
    let dy = y1 - ty;
    const sx = dx < 0 ? -1 : 1;
    const sy = dy < 0 ? -1 : 1;
    dx = dx < 0 ? -dx : dx;
    dy = dy < 0 ? -dy : dy;
    let err = dx - dy;
    while (tx !== x1 || ty !== y1) {
      const e2 = 2 * err;
      const stepX = e2 > -dy;
      const stepY = e2 < dx;
      if (stepX && stepY && this.repairWall(tx + sx, ty) && this.repairWall(tx, ty + sy)) return false;
      if (stepX) {
        err -= dy;
        tx += sx;
      }
      if (stepY) {
        err += dx;
        ty += sy;
      }
      if (this.repairWall(tx, ty)) return false;
    }
    return true;
  }

  /** GH-2951: does tile (tx, ty) stand between a repairer and its hull: off the map, `blocked`, or a wheeled barrier. */
  private repairWall(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return true;
    const t = ty * this.width + tx;
    return this.blocked[t] !== 0 || this.barrierWheel[t] !== 0;
  }

  /** GH-10 S2: is repairer `r` in place on hull `p` this tick -- ordered onto it, fit, still, and adjacent. The one rule behind
   *  `repairBy`, `fieldFixRate`'s third case and the hit set of §2.5. The hull's own state is its callers': `stepUpkeep` reads only the
   *  living, `fieldFixRate` and `repairJobOf` check theirs, and `stepRepairers` ends a job on a hull that is gone. A pure read but for
   *  the capsule scratch. */
  private repairInPlace(r: number, p: number): boolean {
    if (this.repairTarget[r] !== p || this.moving[r] !== 0 || !this.repairerFit(r)) return false;
    return this.repairAdjacent(r, p);
  }

  /** GH-10 S2 (D5, §2.5): has any repairer ordered onto hull `p` and adjacent to it this tick (fit; moving or not) been hit within the last
   *  `within` ticks (1: this tick). The repairer half of "a hit on either": the patient's own hit is read beside it. Adjacent, not in
   *  place: a stand-by that came into reach during this tick's movement is still `moving`, and a hit on it counts all the same. */
  private repairCrewHit(p: number, within: number): boolean {
    return this.repairCrewSince(p) < within;
  }

  /** GH-2939: ticks since the latest hit on any repairer ordered onto hull `p` and adjacent to it now (fit; moving or not): the set
   *  `repairCrewHit` reads, as a number. 0x7fffffff with none. */
  private repairCrewSince(p: number): number {
    let since = 0x7fffffff;
    for (let r = 0; r < this.count; r++) {
      if (this.repairTarget[r] !== p) continue;
      const t = this.tickCount - this.lastDamagedTick[r];
      if (t < since && this.repairerFit(r) && this.repairAdjacent(r, p)) since = t;
    }
    return since;
  }

  /**
   * GH-2939: the HUD's read of a hit on hull `p`'s repair crew -- ticks since any repairer ordered onto it and adjacent to it (the worker or
   * a stand-by) was last hit, as `ticksSinceDamaged` reads one unit; a huge number with no crew or for an id out of range. The set whose
   * hit zeroes the job's clock (§2.5), so the card's reset cue answers a hit on a stand-by too without re-deriving adjacency. A read but
   * for the capsule scratch.
   */
  repairCrewTicksSinceHit(p: number): number {
    if (!this.repairLive || p < 0 || p >= this.count) return 0x7fffffff;
    return this.repairCrewSince(p);
  }

  /**
   * GH-10 S2: one tick of every ordered repairer, after the medics and before movement (as `stepMedics`), so a walk set here runs this
   * tick. A repairer that is no longer fit loses its job and nothing else (a rout or a carrier owns its movement now). A job whose hull is
   * gone or ineligible ends, and one whose hull is sound and at the ceiling ends with a `repaired` `done`; either way the repairer holds
   * where it stands (D7: no automatic pick). Otherwise an adjacent repairer stops and works, and one that is not walks to the hull's
   * nearer flank point, which follows the hull when it moves.
   */
  private stepRepairers(): void {
    if (!this.repairLive) return;
    for (let r = 0; r < this.count; r++) {
      const p = this.repairTarget[r];
      if (p < 0) continue;
      if (!this.repairerFit(r)) {
        this.repairTarget[r] = -1;
        continue;
      }
      if (!this.repairHull(r, p) || !this.repairDamaged(r, p)) {
        // One `done` a hull, from the repairer that worked it last tick (`repairBy`, written in the last `stepUpkeep`): not from a
        // stand-by, and not for a hull a workshop or the field regen finished while nobody was in place.
        if (this.repairHull(r, p) && this.repairBy[p] === r) this.pendingEvents.push({ kind: 'repaired', tick: this.tickCount, entity: p, by: r, step: 'done' });
        this.repairStop(r);
        continue;
      }
      if (this.repairAdjacent(r, p)) {
        this.moving[r] = 0;
        this.fieldRef[r] = -1;
        this.wpCount[r] = 0;
        // GH-2951 (sim-guard): in place, its goal is where it stands. A goal left on the point it was walking to would read, to a second
        // repairer bound for the same point, as a body holding that goal, ending its leg at contact (`sepAtContact`) -- and, were that
        // second one in gap reach behind a wall, as a walk that ended short.
        this.goalX[r] = this.posX[r];
        this.goalY[r] = this.posY[r];
        continue;
      }
      // A repairer stuck out of reach can never arrive (stepMovement moves no stuck unit): the job ends, as an unfit repairer's does.
      if (this.mobilityKilled[r] !== 0) {
        this.repairStop(r);
        continue;
      }
      this.repairWalk(r, p);
    }
  }

  /** GH-10 S2: repairer `r`'s job ends; it holds where it stands (D7: no automatic pick). */
  private repairStop(r: number): void {
    this.repairTarget[r] = -1;
    this.moving[r] = 0;
    this.fieldRef[r] = -1;
    this.wpCount[r] = 0;
  }

  /**
   * GH-10 S2 (D6): walk repairer `r` to hull `p`'s nearer flank point (`repairPoint`). GH-2939: with no point open to it the job ends
   * (`repairStop`) rather than walking to a tile that cannot reach the hull and standing there for good.
   */
  private repairWalk(r: number, p: number): void {
    if (!this.repairPoint(r, p, true)) this.repairStop(r);
  }

  /**
   * GH-10 S2 (D6): repairer `r`'s point on hull `p`, walked to (`medicGoTo`) when `go`. The flanks first: the footprint's centre (the
   * hull's position moved `sepCentre` along its facing) offset along the side normal by the hull's half-width, plus `r`'s own (0 on foot),
   * plus REPAIR_FLANK_CLEAR. A flank whose tile `r` cannot stand on yields to the other. A VEHICLE repairer (a D9) is a separation body,
   * so a flank another ground vehicle stands on would hold it short of reach for good: an open flank with no other vehicle on it beats an
   * open one with one (`repairFlankTaken`). A foot repairer is a point and is never held off.
   *
   * GH-2939: with both flanks closed (a hull in a one-tile alley) the two ends of the footprint on its axis, at the same clearance past
   * `sepHalfLen` (the capsule's tip), ranked the same way. Before, the nearer closed flank went to `medicGoTo`, whose snap to open ground
   * can land on the far side of a wall (the scan takes the lowest row first): the repairer stood there out of reach with its order set,
   * for good. Every point is within REPAIR_GAP of the footprint by construction, so a repairer that stands on one is in reach: no point
   * is ever snapped. False, and no walk, when all four are closed. A pure read when `go` is false, but for the capsule scratch.
   */
  private repairPoint(r: number, p: number, go: boolean): boolean {
    const tp = this.unitTypes[this.typeIdx[p]];
    const tr = this.unitTypes[this.typeIdx[r]];
    const c = fx.cos(this.facing[p]);
    const s = fx.sin(this.facing[p]);
    const cx = fx.add(this.posX[p], fx.mul(c, tp.sepCentre));
    const cy = fx.add(this.posY[p], fx.mul(s, tp.sepCentre));
    const own = tr.moveDomain === DOMAIN_VEHICLE ? tr.sepHalfWid : 0;
    const off = tp.sepHalfWid + own + REPAIR_FLANK_CLEAR;
    if (this.repairPick(r, p, fx.sub(cx, fx.mul(s, off)), fx.add(cy, fx.mul(c, off)), fx.add(cx, fx.mul(s, off)), fx.sub(cy, fx.mul(c, off)), own, go)) {
      return true;
    }
    const end = tp.sepHalfLen + own + REPAIR_FLANK_CLEAR;
    return this.repairPick(r, p, fx.add(cx, fx.mul(c, end)), fx.add(cy, fx.mul(s, end)), fx.sub(cx, fx.mul(c, end)), fx.sub(cy, fx.mul(s, end)), own, go);
  }

  /** GH-10 S2 (D6): of two points A and B on hull `p`, the one repairer `r` takes, walked to when `go`; false when neither tile is open to
   *  it. Rank each: 2 open and free, 1 open (a vehicle on it, read only for a vehicle repairer), 0 closed. The higher rank wins; a tie goes
   *  to the nearer, and an exact tie to A. */
  private repairPick(r: number, p: number, ax: Fx, ay: Fx, bx: Fx, by: Fx, own: Fx, go: boolean): boolean {
    const tr = this.unitTypes[this.typeIdx[r]];
    const mask = this.maskFor(tr.moveDomain);
    // GH-2951: a point counts only where the repairer could work from: its tile open to it AND a clear line from it to the hull.
    const aOpen = this.repairTileOpen(ax, ay, mask) && this.repairLineClear(ax, ay, p);
    const bOpen = this.repairTileOpen(bx, by, mask) && this.repairLineClear(bx, by, p);
    if (!aOpen && !bOpen) return false;
    if (!go) return true;
    const dA = distSqFx(fx.sub(ax, this.posX[r]), fx.sub(ay, this.posY[r]));
    const dB = distSqFx(fx.sub(bx, this.posX[r]), fx.sub(by, this.posY[r]));
    const veh = tr.moveDomain === DOMAIN_VEHICLE;
    const rankA = aOpen ? (veh && this.repairFlankTaken(r, p, ax, ay, own) ? 1 : 2) : 0;
    const rankB = bOpen ? (veh && this.repairFlankTaken(r, p, bx, by, own) ? 1 : 2) : 0;
    const takeB = rankA === rankB ? dB < dA : rankB > rankA;
    const gx = takeB ? bx : ax;
    const gy = takeB ? by : ay;
    // GH-2951 (sim-guard): a point whose tile is open can still be out of the repairer's reach on the ground -- a D9 whose body cannot
    // pass the gaps to it, whose leg movement ends short of it every tick, against the hull itself (`sepAtContact`). Already walked
    // there (the goal IS this point: an order and coming into place both reset the goal to where it stands, so no other goal reads so)
    // and stopped, with no other ground vehicle at its body: the walk has ended short at the hull, and walking again would end short
    // again, for good. The job ends, as it does with no point at all; never a repairer parked with its order held. One stopped against
    // another vehicle as well (a stand-by held off by the worker's body: sim-guard's walled two-D9 case) walks again: it waits, as a
    // stand-by does, until the job ends or the way clears.
    if (this.moving[r] === 0 && this.goalX[r] === gx && this.goalY[r] === gy && !this.repairHeldByOther(r, p)) {
      this.repairStop(r);
      return true;
    }
    this.medicGoTo(r, gx, gy);
    return true;
  }

  /** GH-10 S2: would a body of radius `rad` at (x, y) overlap a living ground vehicle on the surface other than repairer `r` and hull `p`.
   *  Read only for a vehicle repairer, and only while it walks. */
  private repairFlankTaken(r: number, p: number, x: Fx, y: Fx, rad: Fx): boolean {
    pointBody(x, y, rad, this.sepCap, 10);
    for (let j = 0; j < this.count; j++) {
      if (j === r || j === p || this.alive[j] === 0 || this.carriedBy[j] >= 0 || this.garrisonedIn[j] >= 0 || this.tunnelIn[j] >= 0) continue;
      const t = this.unitTypes[this.typeIdx[j]];
      if (t.moveDomain !== DOMAIN_VEHICLE) continue;
      const dx = this.posX[j] - x;
      const dy = this.posY[j] - y;
      if (dx > REPAIR_NEAR || dx < -REPAIR_NEAR || dy > REPAIR_NEAR || dy < -REPAIR_NEAR) continue;
      this.sepPlace(this.posX[j], this.posY[j], this.facing[j], t, 0);
      const reach = rad + this.sepCap[4];
      if (bodyGapSq(this.sepCap, 10, 0, this.sepOut) < fx.mul(reach, reach)) return true;
    }
    return false;
  }

  /** GH-2951 (sim-guard): is repairer `r`'s body within REPAIR_FLANK_CLEAR of a living ground vehicle on the surface other than `r` and
   *  hull `p` -- held off by another body, not by the hull alone. Read only by the walk's stall stop. */
  private repairHeldByOther(r: number, p: number): boolean {
    const own = this.repairBody(r, 10);
    const x = this.posX[r];
    const y = this.posY[r];
    for (let j = 0; j < this.count; j++) {
      if (j === r || j === p || this.alive[j] === 0 || this.carriedBy[j] >= 0 || this.garrisonedIn[j] >= 0 || this.tunnelIn[j] >= 0) continue;
      const t = this.unitTypes[this.typeIdx[j]];
      if (t.moveDomain !== DOMAIN_VEHICLE) continue;
      const dx = this.posX[j] - x;
      const dy = this.posY[j] - y;
      if (dx > REPAIR_NEAR || dx < -REPAIR_NEAR || dy > REPAIR_NEAR || dy < -REPAIR_NEAR) continue;
      this.sepPlace(this.posX[j], this.posY[j], this.facing[j], t, 0);
      const reach = own + this.sepCap[4] + REPAIR_FLANK_CLEAR;
      if (bodyGapSq(this.sepCap, 10, 0, this.sepOut) <= fx.mul(reach, reach)) return true;
    }
    return false;
  }

  /** GH-10 S2: is the tile under (x, y) on the map and open on `mask`. */
  private repairTileOpen(x: Fx, y: Fx, mask: Uint8Array): boolean {
    const tx = x >> 16;
    const ty = y >> 16;
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height && mask[ty * this.width + tx] === 0;
  }

  /** GH-10 S2: who works each hull this tick, at the top of `stepUpkeep` (after movement, so on the positions the clocks are judged on):
   *  `repairBy` is the lowest-id repairer in place on it, -1 for none. Rates never add: one worker, one job's numbers. */
  private assignRepairers(): void {
    for (let i = 0; i < this.count; i++) this.repairBy[i] = -1;
    for (let r = 0; r < this.count; r++) {
      const p = this.repairTarget[r];
      if (p >= 0 && this.repairBy[p] < 0 && this.repairInPlace(r, p)) this.repairBy[p] = r;
    }
  }

  /** GH-10 S2 (D4, D5): does the job's hp rate run on hull `i` this tick -- a repairer in place, the hull still (a stuck hull counts as
   *  still), and no repairer in place hit within REGEN_DELAY_TICKS. The hull's own delay is `stepUpkeep`'s regen gate, read around it. */
  private repairHpRuns(i: number): boolean {
    if (this.repairBy[i] < 0) return false;
    if (this.moving[i] !== 0 && this.mobilityKilled[i] === 0) return false;
    return !this.repairCrewHit(i, REGEN_DELAY_TICKS);
  }

  /**
   * GH-10 S2: one tick of the job's component clock on hull `i`, from `stepUpkeep` after the crew's field fix. The step is read off the
   * hull (stuck, then slowed, then the gun, then hp only), and a new step starts its clock at 0. STUCK counts on `fieldFixTicks` in
   * `stepFieldFix` and HP has no clock, so only GEAR and GUN count here: one a tick while the hull is still and neither it nor any
   * repairer in place was hit this tick (D5: a hit or a move zeroes the clock; a step already finished stays finished). At the worker's
   * `componentTicks` the step is done and a `repaired` event says which.
   */
  private stepRepairJob(i: number): void {
    const r = this.repairBy[i];
    if (r < 0) {
      this.repairStep[i] = REPAIR_STEP_NONE;
      this.repairTicks[i] = 0;
      return;
    }
    const step =
      this.mobilityKilled[i] !== 0
        ? REPAIR_STEP_STUCK
        : this.mobilityDamaged[i] !== 0
          ? REPAIR_STEP_GEAR
          : this.firepowerKilled[i] !== 0
            ? REPAIR_STEP_GUN
            : REPAIR_STEP_HP;
    if (step !== this.repairStep[i]) {
      this.repairStep[i] = step;
      this.repairTicks[i] = 0;
    }
    if (step !== REPAIR_STEP_GEAR && step !== REPAIR_STEP_GUN) return;
    const job = this.unitTypes[this.typeIdx[r]].repair;
    if (job === null) return;
    if (this.moving[i] !== 0 || this.lastDamagedTick[i] === this.tickCount || this.repairCrewHit(i, 1)) {
      this.repairTicks[i] = 0;
      return;
    }
    if (++this.repairTicks[i] < job.componentTicks) return;
    this.repairTicks[i] = 0;
    if (step === REPAIR_STEP_GEAR) this.mobilityDamaged[i] = 0;
    else this.firepowerKilled[i] = 0;
    this.pendingEvents.push({ kind: 'repaired', tick: this.tickCount, entity: i, by: r, step: step === REPAIR_STEP_GEAR ? 'gear' : 'gun' });
  }

  /**
   * GH-10 S2: the HUD's read of an ordered repair on hull `i` (design §3: one pure read, as `fieldFixRate` serves the countdown), or null
   * while no repairer is in place on it. `step` is REPAIR_STEP_*; `ticks` the step's clock and `need` where it completes (STUCK: the
   * crew's `fieldFixTicks` against FIELD_FIX_TICKS; GEAR and GUN: `repairTicks` against the worker's `componentTicks`; HP: both 0);
   * `rate` how much the clock counts a tick (`fieldFixRate` for STUCK, 1 for GEAR and GUN, 0 while the hull moves; for HP, which has no
   * clock, 1 while the job's hp rate runs and 0 while it is held, GH-2939); `by` the repairer. As of the last
   * tick: `repairBy` is written in `stepUpkeep`. The app turns it into time left; it never re-derives the rule.
   */
  repairJobOf(i: number): { step: number; ticks: number; need: number; rate: number; by: number } | null {
    if (!this.repairLive || i < 0 || i >= this.count || this.alive[i] === 0) return null;
    const by = this.repairBy[i];
    if (by < 0) return null;
    const step = this.repairStep[i];
    if (step === REPAIR_STEP_STUCK) return { step, ticks: this.fieldFixTicks[i], need: FIELD_FIX_TICKS, rate: this.fieldFixRate(i), by };
    if (step === REPAIR_STEP_GEAR || step === REPAIR_STEP_GUN) {
      const job = this.unitTypes[this.typeIdx[by]].repair;
      // 0 while the hull moves: the clock is held at 0 (`stepRepairJob`), so the card can say why it waits without re-deriving the rule.
      return { step, ticks: this.repairTicks[i], need: job === null ? 0 : job.componentTicks, rate: this.moving[i] !== 0 ? 0 : 1, by };
    }
    // GH-2939: HP has no clock, so `rate` says only whether the job's hp rate runs on the next tick (1) or is held (0): the hull's own
    // regen delay (`stepUpkeep`'s gate) and `repairHpRuns` (still, and no crew hit within REGEN_DELAY_TICKS), the two halves of the rule
    // `stepUpkeep` applies. `tickCount` is already the next tick's here, as it is in `stepUpkeep` then.
    const runs = this.tickCount - this.lastDamagedTick[i] >= REGEN_DELAY_TICKS && this.repairHpRuns(i);
    return { step, ticks: 0, need: 0, rate: runs ? 1 : 0, by };
  }

  /**
   * #706 §3.4 items 2-3: one tick of a stuck hull's crew field fix. Called from
   * stepUpkeep for a living unit with `mobilityKilled === 1`. Only a ground hull
   * on the surface and not carried or garrisoned counts; an aircraft never does
   * (a crew cannot re-rig a rotor in a field). A hit this tick (`lastDamagedTick
   * === tickCount`) restarts the clock. Otherwise it counts 1, or 2 while any
   * living same-side `repair` unit stands still on the surface within
   * FIELD_FIX_ASSIST_RADIUS (assists do not stack). At FIELD_FIX_TICKS the hull
   * is SLOWED, not stuck, and a `fieldFixed` event is pushed. No rng, no
   * allocation.
   */
  private stepFieldFix(i: number): void {
    const rate = this.fieldFixRate(i);
    if (rate === 0) return;
    // GH-10 S2 (D5): with an ordered repairer in place (rate 3), a hit on it this tick zeroes the clock as a hit on the hull does. At any
    // other rate no repairer is in place, so there is nothing more to read.
    if (this.lastDamagedTick[i] === this.tickCount || (rate === REPAIR_FIELD_FIX_RATE && this.repairCrewHit(i, 1))) {
      this.fieldFixTicks[i] = 0;
      return;
    }
    this.fieldFixTicks[i] += rate;
    if (this.fieldFixTicks[i] >= FIELD_FIX_TICKS) {
      this.mobilityKilled[i] = 0;
      this.mobilityDamaged[i] = 1;
      this.fieldFixTicks[i] = 0;
      this.pendingEvents.push({ kind: 'fieldFixed', tick: this.tickCount, entity: i });
    }
  }

  /**
   * GH-560 final review N-4: ticks since `i` was last damaged -- the hit that zeroes a stuck hull's
   * field-fix clock in `stepFieldFix` (it compares `lastDamagedTick` with this tick). A bounce that
   * `threatens` counts as damage (lead ruling 3). A huge number for a unit never hit. Public and
   * read-only: the HUD card's "repair reset" cue asks it, and the clock itself stays the sim's.
   */
  ticksSinceDamaged(i: number): number {
    if (i < 0 || i >= this.count) return 0x7fffffff;
    return this.tickCount - this.lastDamagedTick[i];
  }

  /**
   * #706: how fast unit `i`'s crew field fix counts -- 0 when it cannot count
   * at all (dead, not stuck, an aircraft, carried, garrisoned or underground),
   * REPAIR_FIELD_FIX_RATE (3) while a repairer ordered onto it is in place
   * (GH-10 S2: still and adjacent, `repairInPlace`), else 2 while a living
   * same-side `repair` unit stands still on the surface within
   * FIELD_FIX_ASSIST_RADIUS with a clear line to it (GH-2951), else 1. It does NOT read this tick's hit
   * (that reset is `stepFieldFix`'s). The one source of the rule: the sim's
   * own field fix and the HUD's repair countdown both call it. No allocation;
   * a read but for the capsule scratch (`sepCap`, `sepOut`) that
   * `repairInPlace` writes once the repair latch is on, and that the assist's
   * clear-line test (GH-2951, `repairLineClear`) writes for an engineer in
   * the radius in any world; every reader of that scratch writes its slots
   * before it reads them.
   */
  fieldFixRate(i: number): number {
    if (
      i < 0 ||
      i >= this.count ||
      this.alive[i] === 0 ||
      this.mobilityKilled[i] !== 1 ||
      this.unitTypes[this.typeIdx[i]].isAir ||
      this.carriedBy[i] >= 0 ||
      this.garrisonedIn[i] >= 0 ||
      this.tunnelIn[i] >= 0
    ) {
      return 0;
    }
    const side = this.side[i];
    const px = this.posX[i];
    const py = this.posY[i];
    let rate = 1;
    for (let j = 0; j < this.count; j++) {
      if (j === i || this.alive[j] === 0 || this.side[j] !== side) continue;
      // GH-10 S2 (§2.6): a repairer ordered onto this hull, in place (still and adjacent), beats the assist. No world reaches it before the
      // first accepted `repair` order, so without one the scan returns exactly what it did.
      if (this.repairLive && this.repairTarget[j] === i && this.repairInPlace(j, i)) return REPAIR_FIELD_FIX_RATE;
      if (
        rate === 2 ||
        this.moving[j] !== 0 ||
        this.carriedBy[j] >= 0 ||
        this.garrisonedIn[j] >= 0 ||
        this.tunnelIn[j] >= 0 ||
        !this.unitTypes[this.typeIdx[j]].canRepair
      ) {
        continue;
      }
      // GH-2951 (the lead, 22 Dec): the clear-line rule covers the assist too -- no wall or building between the engineer and the hull.
      if (distSqFx(fx.sub(this.posX[j], px), fx.sub(this.posY[j], py)) <= FIELD_FIX_ASSIST_RADIUS_SQ && this.repairLineClear(this.posX[j], this.posY[j], i)) {
        if (!this.repairLive) return 2;
        rate = 2; // an ordered repairer later in the scan would still beat it
      }
    }
    return rate;
  }

  /** GH-18 (§2.1): may routed `i` surrender at all? Side 1, a foot unit (not wheeled, not air), not a swarm, not a
   *  `wounded` body or a man down, carrying nobody, on the surface and in the open, not already a prisoner, not exempt. */
  private canSurrender(i: number): boolean {
    if (this.alive[i] === 0 || this.side[i] !== 1 || this.routed[i] !== 1) return false;
    if (this.prisoner[i] === 1 || this.surrenderExempt[i] === 1) return false;
    if (this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.tunnelIn[i] >= 0) return false;
    // A man down (a wounded body, or downed in place) is hors de combat already; a team carrying someone (a stretcher)
    // keeps its rider. Neither is reachable on side 1 today: defensive.
    if (this.woundState[i] !== WOUND_NONE || this.passengers[i] > 0) return false;
    const type = this.unitTypes[this.typeIdx[i]];
    return !type.wheeled && !type.isAir && type.swarm === null && !type.isWounded;
  }

  /** GH-18 (§2.2): may side-0 unit `j` take or guard a prisoner? A man on foot (not wheeled, not air), standing,
   *  listening and out in the open: alive, not routed, not pinned, not a prisoner, not down, not carried, garrisoned
   *  or underground. A tank cannot take a prisoner. */
  private canTakePrisoners(j: number): boolean {
    if (this.alive[j] === 0 || this.side[j] !== 0) return false;
    if (this.routed[j] === 1 || this.pinned[j] === 1 || this.prisoner[j] === 1) return false;
    if (this.carriedBy[j] >= 0 || this.garrisonedIn[j] >= 0 || this.tunnelIn[j] >= 0) return false;
    if (this.woundLive && this.horsDeCombat(j)) return false;
    const type = this.unitTypes[this.typeIdx[j]];
    return !type.wheeled && !type.isAir;
  }

  /** The nearest unit that can take prisoners within `reachSq` of `i`, ties to the lower id, or -1. With `identified`,
   *  only while side 0 holds `i` IDENTIFIED. Both scans pass true: a guard is eligible as a captor is (design 3.3). */
  private nearestCaptor(i: number, reachSq: number, identified: boolean): number {
    if (identified && this.contact[i] < IDENTIFIED_AT) return -1; // side 0's row: contact[0 * capacity + i]
    const px = this.posX[i];
    const py = this.posY[i];
    let best = -1;
    let bestSq = reachSq;
    for (let j = 0; j < this.count; j++) {
      if (!this.canTakePrisoners(j)) continue;
      const d = distSqFx(fx.sub(this.posX[j], px), fx.sub(this.posY[j], py));
      if (d < bestSq || (d === bestSq && best < 0)) {
        best = j;
        bestSq = d;
      }
    }
    return best;
  }

  /** GH-18 (§2.2-§2.3): routed `i` surrenders if no hostile fire has landed on him for SURRENDER_QUIET_TICKS and a
   *  captor holding him identified is within SURRENDER_REACH, or within SURRENDER_RALLY_REACH on the tick he would
   *  rally (the rally branch's own test). No draw: the same cause always gives the same result. */
  private trySurrender(i: number): void {
    if (!this.canSurrender(i)) return;
    if (this.tickCount - this.lastHostileTick[i] < SURRENDER_QUIET_TICKS) return;
    const rallying = this.pinned[i] === 1 && this.suppression[i] < UNPIN_AT;
    const by = this.nearestCaptor(i, rallying ? SURRENDER_RALLY_REACH_SQ : SURRENDER_REACH_SQ, true);
    if (by < 0) return;
    this.prisoner[i] = 1;
    this.prisonerBy[i] = by;
    this.prisonerGuard[i] = 0;
    this.routed[i] = 0;
    this.pinnedTicks[i] = 0;
    // Every order goes, as a halt takes it (`haltUnit`: goals, waypoints, the leg, attack-move, sweep, stance), and
    // with it the fire order and the jobs a halt leaves alone. `pinned` and `suppression` decay as they would.
    this.haltUnit(i);
    this.focusTarget[i] = -1;
    this.focusLost[i] = 0;
    this.demolishOrder[i] = -1;
    this.breachOrderEnds(i); // GH-3031 x GH-18 (rehearsal): a prisoner's cleared demolition order ends a breach, as every clear does
    this.chargeOrder[i] = -1;
    this.chargeTicks[i] = 0;
    if (this.tnOrderLive) this.tunnelGoal[i] = -1;
    if (this.fwLive) this.buildSite[i] = -1;
    if (this.homeTunnel[i] >= 0) this.endRaid(i); // a raider who gives up stays up: no seat takes him below again
    if (this.woundLive && this.unitTypes[this.typeIdx[i]].rescue !== null) this.medicIdle(i);
    if (this.fmLive) this.fmForget(i);
    // An `attack` order given on him BEFORE he gave up ends here, with the hand-back `stepFocus` gives an ended order:
    // a slow gun (an ATGM, a sniper, a tank) would otherwise go on firing on a prisoner on an order nobody gave after
    // the surrender. An attack issued from now on may still name him (`canFocus`); that one is a choice (fresh review).
    for (let j = 0; j < this.count; j++) {
      if (this.focusTarget[j] !== i) continue;
      this.focusTarget[j] = -1;
      this.focusLost[j] = 0;
      this.attackMove[j] = 1;
      this.sweepOrder[j] = 0;
      // GH-18 x GH-2990 (save epoch 11): a hull clearing the hull it stands in finishes first, as `stepFocus` lets it;
      // its order is over either way, and the clearing stops it when it is clear.
      if (!this.sepClearing(j)) {
        this.moving[j] = 0;
        this.fieldRef[j] = -1;
      }
    }
    this.pendingEvents.push({ kind: 'surrendered', tick: this.tickCount, entity: i, by });
  }

  /** GH-18 (§3.3): a prisoner with a guard within PRISONER_GUARD_REACH counts a tick; with none in reach the count
   *  holds. At PRISONER_PROCESS_TICKS he is sent to the rear. */
  private stepPrisoners(): void {
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0 || this.prisoner[i] === 0) continue;
      const guard = this.nearestCaptor(i, PRISONER_GUARD_REACH_SQ, true);
      if (guard < 0) continue;
      this.prisonerGuard[i]++;
      if (this.prisonerGuard[i] >= PRISONER_PROCESS_TICKS) this.sendToRear(i, guard);
    }
  }

  /** GH-18 (§3.3): the prisoner leaves the board alive, through the cleanup a mission removal runs (`leaveBoard`),
   *  flagged `rearSent` rather than `removed`. No escort and no path: he walks back abstractly. */
  private sendToRear(i: number, guard: number): void {
    this.leaveBoard(i);
    this.rearSent[i] = 1;
    this.prisoner[i] = 0;
    this.releaseSlot(i);
    this.releaseTunnel(i);
    this.pendingEvents.push({ kind: 'prisonerTaken', tick: this.tickCount, entity: i, by: guard });
  }

  private stepUpkeep(): void {
    // GH-10 S2: who works each hull this tick, before the loop reads it (the regen branch and the job clock).
    if (this.repairLive) this.assignRepairers();
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i] === 0) continue;
      // Suppression decays exponentially (GDD 5.5).
      // GH-298 (officers S3): under an officer's presence (or a command tank's crew drill) it decays faster.
      let decay = this.officerLive ? this.auraSuppDecay[i] : SUPP_DECAY;
      let pinAt = PIN_AT;
      // GH-298 (officers S5): inside an assault window the pin line is the order's; after it, recovery is slowed by the
      // after-cost, on top of whatever presence gives (the after-cost always applies: it scales the decay's gap to ONE).
      if (this.officerLive && this.recoverUntil[i] > this.tickCount) {
        const a = this.assaultOrder();
        if (a !== null) {
          if (this.assaultUntil[i] > this.tickCount) pinAt = a.pinAt;
          else decay = fx.sub(ONE, fx.mul(fx.sub(ONE, decay), a.afterRecoveryMult));
        }
      }
      this.suppression[i] = fx.mul(this.suppression[i], decay);
      // GH-18 (design GH-2794 §2.2): a routed man nobody is firing on gives himself up to the KDF infantry that
      // walked up to him. AHEAD of the rally branch below, so on the tick he would rally a captor within the wider
      // reach takes him instead (the pre-empt); afterwards `routed` is 0 and the branch cannot rally him.
      if (this.surrenderLive && this.routed[i] === 1) this.trySurrender(i);
      if (this.pinned[i] === 0 && this.suppression[i] > pinAt) {
        this.pinned[i] = 1;
        this.pendingEvents.push({ kind: 'pinned', tick: this.tickCount, entity: i });
      } else if (this.pinned[i] === 1 && this.suppression[i] < UNPIN_AT) {
        this.pinned[i] = 0;
        this.pendingEvents.push({ kind: 'unpinned', tick: this.tickCount, entity: i });
        if (this.routed[i] === 1) {
          // The fire lifted: rally where they stand and await orders.
          this.routed[i] = 0;
          this.moving[i] = 0;
          this.fieldRef[i] = -1;
          this.pendingEvents.push({ kind: 'rallied', tick: this.tickCount, entity: i });
        }
      }
      // Breaking (GDD 5.5a): soft units pinned too long rout — abandon
      // orders and flee the kill zone instead of dying in place.
      if (this.pinned[i] === 1) {
        this.pinnedTicks[i]++;
        // GH-298 (officers S3, the lead's D3): ONE world-wide switch. With an officer in the world the threshold is
        // per unit and can fall mid-pin (an aura lapses), so the test is `>=`; the `routed` guard keeps it one-shot.
        // Every world without one keeps `=== ROUT_AFTER_TICKS` to the bit (a crew-fixed soft hull pinned past 200
        // would rout under `>=`, which is why the switch is not per unit).
        if (
          (this.officerLive ? this.pinnedTicks[i] >= this.auraRoutTicks[i] : this.pinnedTicks[i] === ROUT_AFTER_TICKS) &&
          this.routed[i] === 0 &&
          // GH-18: a prisoner who is still pinned never routs again. DEFENSIVE at today's tuning: SUPP_CAP decays
          // below UNPIN_AT in 199 ticks, one short of ROUT_AFTER_TICKS, and nothing pins a prisoner again; with
          // SUPP_CAP 3.0 surrender.test.ts's "never routs again" goes red without this clause (watched).
          this.prisoner[i] === 0 &&
          this.unitTypes[this.typeIdx[i]].isSoft &&
          this.mobilityKilled[i] === 0
        ) {
          this.routed[i] = 1;
          if (this.fmLive) this.fmForget(i); // GH-859 P1a exit: rout
          this.startRout(i);
          this.pendingEvents.push({ kind: 'routed', tick: this.tickCount, entity: i });
        }
      } else {
        this.pinnedTicks[i] = 0;
      }
      // GH-298 (officers S5): dig-in. Moving, boarding, garrisoning or going below ends the scrape (dug or still being
      // dug); standing unpinned counts the settle down. `dugIn` alone (the cap) with `digSettle` 0 is dug in.
      if (this.officerLive && this.dugIn[i] !== 0) {
        if (this.moving[i] !== 0 || this.garrisonedIn[i] >= 0 || this.carriedBy[i] >= 0 || this.tunnelIn[i] >= 0) {
          this.dugIn[i] = 0;
          this.digSettle[i] = 0;
        } else if (this.digSettle[i] > 0 && this.pinned[i] === 0) {
          this.digSettle[i]--;
        }
      }
      // Field recovery: left alone for a while, crews patch up and wounded
      // walk again — but only to a ceiling. Serious damage needs M2 repair.
      // A field work's heal or repair (stepAuras) raises the rate and the ceiling, each the
      // larger of the two, after the same delay: one rule for "under fire".
      // E6: a lost swarm member does not grow back (and no aura or workshop mends one): the
      // cloud only ever shrinks, so the regen below skips it.
      if (this.tickCount - this.lastDamagedTick[i] >= REGEN_DELAY_TICKS && this.unitTypes[this.typeIdx[i]].swarm === null) {
        const type = this.unitTypes[this.typeIdx[i]];
        let auraCap = this.auraHealCap[i];
        let auraRate = this.auraHealRate[i];
        // GH-10 S2 (D4): an ordered repair in place raises the rate and the ceiling as an aura does, each the larger, never a sum. Here,
        // not in stepAuras: that pass runs only with field works and on its cadence, and a world with neither must still heal.
        if (this.repairLive && this.repairHpRuns(i)) {
          const job = this.unitTypes[this.typeIdx[this.repairBy[i]]].repair;
          if (job !== null) {
            if (job.hpCap > auraCap) auraCap = job.hpCap;
            if (job.hpRate > auraRate) auraRate = job.hpRate;
          }
        }
        let cap = fx.mul(type.hp, auraCap > REGEN_CAP ? auraCap : REGEN_CAP);
        // GH-707: a team that has lost men heals only its standing men's shares.
        const up = this.figuresUp[i];
        if (this.woundLive && up < type.figures) cap = scaleDown(cap, up, type.figures);
        if (this.hp[i] < cap) {
          this.hp[i] = fx.min(fx.add(this.hp[i], fx.mul(type.hp, auraRate > REGEN_FRAC ? auraRate : REGEN_FRAC)), cap);
        }
      }
      // Component repair: continuous covered, undamaged ticks; a hit or leaving cover restarts it.
      const compAt = this.auraCompAt[i];
      if (compAt > 0 && this.lastDamagedTick[i] !== this.tickCount) {
        if (++this.auraRepairTicks[i] >= compAt) {
          this.mobilityKilled[i] = 0;
          this.firepowerKilled[i] = 0;
          // #706: a workshop puts the running gear right too, slowed included.
          this.mobilityDamaged[i] = 0;
          this.fieldFixTicks[i] = 0;
          // GH-10 S2: an ordered repair's clock needs no write here. `stepRepairJob`, below in this same pass, reads the step off the
          // hull, finds it sound and zeroes the clock (a new step starts at 0); the job goes on with the hp to its ceiling.
          // GH-884: the same moment the components are mended, the interceptor stock refills fully.
          const rt = this.unitTypes[this.typeIdx[i]];
          if (rt.apsReserve >= 0) {
            this.apsAmmo[i] = rt.apsMagazine;
            this.apsReserveLeft[i] = rt.apsReserve;
            this.apsReloadLeft[i] = 0;
            this.apsRearmClock[i] = 0;
          }
        }
      } else if (this.auraRepairTicks[i] !== 0) {
        this.auraRepairTicks[i] = 0;
      }
      // #706 §3.4: the crew field fix. A stuck, living, surface ground hull
      // counts quiet ticks (2 with a `repair` unit standing by); a hit this
      // tick restarts it, the aura's own "under fire" rule. At FIELD_FIX_TICKS
      // it steps down to SLOWED, never to sound; a lost gun stays lost.
      if (this.mobilityKilled[i] === 1) this.stepFieldFix(i);
      // GH-10 S2: an ordered repair's component clock, after the field fix (which may have just made the hull slowed).
      if (this.repairLive) this.stepRepairJob(i);
      // Weapon cooldowns.
      if (this.cooldown[i * 2] > 0) this.cooldown[i * 2]--;
      if (this.cooldown[i * 2 + 1] > 0) this.cooldown[i * 2 + 1]--;
      // APS magazine reload.
      if (this.apsAmmo[i] === 0 && this.apsReloadLeft[i] > 0) {
        if (--this.apsReloadLeft[i] === 0) {
          const at = this.unitTypes[this.typeIdx[i]];
          if (at.apsReserve < 0) {
            this.apsAmmo[i] = at.apsMagazine;
          } else {
            // GH-884: the reload draws from the reserve; an empty reserve leaves the magazine empty.
            const take = fx.min(at.apsMagazine, this.apsReserveLeft[i]);
            this.apsAmmo[i] = take;
            this.apsReserveLeft[i] -= take;
          }
        }
      }
      if (this.apsStockLive) this.stepApsRearm(i);
    }
  }

  /**
   * GH-884: one round comes back per `rearm_s` of quiet. Quiet is the existing regen delay since the last
   * threatening hit (`lastDamagedTick`) AND since the last APS engagement (`apsLastTick`: an intercepted
   * round never writes `lastDamagedTick`). Either one zeroes the clock. The round goes to the reserve,
   * else tops up a part-spent magazine; a unit sitting empty with nothing in flight starts a reload.
   */
  private stepApsRearm(i: number): void {
    const t = this.unitTypes[this.typeIdx[i]];
    if (t.apsReserve < 0 || t.apsRearmTicks <= 0) return;
    const full = this.apsAmmo[i] + this.apsReserveLeft[i] >= t.apsMagazine + t.apsReserve;
    const quiet =
      this.tickCount - this.lastDamagedTick[i] >= REGEN_DELAY_TICKS &&
      this.tickCount - this.apsLastTick[i] >= REGEN_DELAY_TICKS;
    if (full || !quiet) {
      this.apsRearmClock[i] = 0;
      return;
    }
    if (++this.apsRearmClock[i] < t.apsRearmTicks) return;
    this.apsRearmClock[i] = 0;
    if (this.apsReserveLeft[i] < t.apsReserve) {
      this.apsReserveLeft[i]++;
      if (this.apsAmmo[i] === 0 && this.apsReloadLeft[i] === 0) this.apsReloadLeft[i] = fx.max(t.apsReloadTicks, 1);
    } else if (this.apsAmmo[i] > 0) {
      // The reserve is full, so the magazine is the part-spent one (an empty magazine reloads to full from it).
      this.apsAmmo[i]++;
    }
  }

  // --------------------------------------------------------------------- hash

  /** Stable digest of all mutable state — the determinism canary. */
  hash(): number {
    let h = HASH_SEED;
    h = hashWord(h, this.seed);
    h = hashWord(h, this.tickCount);
    h = hashWord(h, this.count);
    h = hashArray(h, this.rng.state);
    h = hashArray(h, this.blocked);
    // `boulder` and the vehicle mask are deliberately absent. `boulder` is
    // authored map data the sim never writes after load, and the vehicle mask
    // is `blocked | boulder` — derived, not state. Hashing either would move
    // the golden hash for every existing map while adding nothing: a replay
    // that failed to apply a map's boulders would still diverge in the unit
    // positions this already covers.
    h = hashArray(h, this.cover);
    h = hashArray(h, this.elevation);
    h = hashArray(h, this.smoke);
    h = hashArray(h, this.smokeCooldown);
    h = hashArray(h, this.wpX);
    h = hashArray(h, this.wpY);
    h = hashArray(h, this.wpAttack);
    h = hashArray(h, this.wpSweep);
    h = hashArray(h, this.wpCount);
    h = hashArray(h, this.carriedBy);
    h = hashArray(h, this.boardGoal);
    h = hashArray(h, this.passengers);
    h = hashArray(h, this.alive);
    // `removed` is deliberately absent too. Four shipped missions author a
    // `remove` trigger (qarn_hadid_1_recon, umm_zeitoun_1_recon,
    // beit_sahwan_breach, khan_rafid_1_recon), but none of the replays this
    // hash guards reaches `removeFromPlay`, so the array is all zero on every
    // one of them -- and hashArray folds by XOR-then-multiply, not by sum, so
    // even an all-zero array is not a no-op to fold in: it would still move
    // the pinned number. `alive` (hashed) already carries a removal's effect.
    // Fold `removed` in, in its own commit, the day a pinned replay removes
    // a body.
    h = hashArray(h, this.side);
    h = hashArray(h, this.typeIdx);
    h = hashArray(h, this.posX);
    h = hashArray(h, this.posY);
    h = hashArray(h, this.facing);
    h = hashArray(h, this.hp);
    h = hashArray(h, this.suppression);
    h = hashArray(h, this.suppFromX);
    h = hashArray(h, this.suppFromY);
    h = hashArray(h, this.suppFromSet);
    h = hashArray(h, this.moving);
    h = hashArray(h, this.attackMove);
    h = hashArray(h, this.sweepOrder);
    h = hashArray(h, this.goalX);
    h = hashArray(h, this.goalY);
    h = hashArray(h, this.cooldown);
    h = hashArray(h, this.lastFired);
    h = hashArray(h, this.engaging);
    h = hashArray(h, this.curTarget);
    h = hashArray(h, this.curStructure);
    h = hashArray(h, this.mobilityKilled);
    h = hashArray(h, this.firepowerKilled);
    h = hashArray(h, this.pinned);
    h = hashArray(h, this.stance);
    h = hashArray(h, this.ambushRadiusSq);
    h = hashArray(h, this.pinnedTicks);
    h = hashArray(h, this.routed);
    h = hashArray(h, this.lastDamagedTick);
    h = hashArray(h, this.veterancy);
    h = hashArray(h, this.apsAmmo);
    h = hashArray(h, this.apsReloadLeft);
    h = hashArray(h, this.apsRecent);
    h = hashArray(h, this.apsLastTick);
    h = hashArray(h, this.contact);
    h = hashArray(h, this.contactState);
    h = hashArray(h, this.lastSeenX);
    h = hashArray(h, this.lastSeenY);
    h = hashArray(h, this.lastSeenValid);
    h = hashWord(h, this.pendingStrikes.length);
    for (const s of this.pendingStrikes) {
      h = hashWord(h, s.x);
      h = hashWord(h, s.y);
      h = hashWord(h, s.readyTick);
      // The fire-support profile picks the round pattern a queued entry lands
      // with (F1 Task 6), so two worlds differing only in it diverge. No pin
      // moved: pendingStrikes is empty at every hash in the golden replays and in
      // the versus runs (no replay calls fire support), so this word is never
      // folded in there.
      h = hashWord(h, s.profile);
    }
    h = hashArray(h, this.prActive);
    h = hashArray(h, this.prShooter);
    h = hashArray(h, this.prTarget);
    h = hashArray(h, this.prCls);
    h = hashArray(h, this.prWillHit);
    h = hashArray(h, this.prTicksLeft);
    h = hashArray(h, this.prOriginX);
    h = hashArray(h, this.prOriginY);
    h = hashArray(h, this.prAimX);
    h = hashArray(h, this.prAimY);
    h = hashArray(h, this.prPen);
    h = hashArray(h, this.prDamage);
    h = hashArray(h, this.prSupp);
    h = hashArray(h, this.prSplash);
    h = hashArray(h, this.prWeaponIdx);
    h = hashArray(h, this.prStructure);
    h = hashArray(h, this.garrisonedIn);
    h = hashArray(h, this.garrisonGoal);
    // GH-972: the spread flag, folded only once a spread order has been given (the deferred fold: an
    // all-zero array would still move every digest). The marker keeps "folded" distinct from the words after.
    if (this.spreadLive) {
      h = hashWord(h, 0x53500972); // 'SP' GH-972
      h = hashArray(h, this.spreadGoal);
    }
    h = hashArray(h, this.displaced);
    h = hashArray(h, this.demoTicks);
    h = hashArray(h, this.demoTarget);
    h = hashArray(h, this.demolishOrder);
    if (this.breachLive) h = hashArray(h, this.demoMode); // GH-3031: a world with no breach order keeps its hash
    h = hashWord(h, this.structureCount_);
    h = hashArray(h, this.stAlive);
    h = hashArray(h, this.stHp);
    h = hashArray(h, this.stOccupants);
    // GH-1438 E1: the gate block, the deferred fold (`placedLive`'s shape). Nothing, no marker and no length word,
    // is folded before a gate is raised, so no golden, versus, net or economy pin moves. `blocked` is hashed above
    // already; these are the words that say where each swing is.
    if (this.gateLive) {
      h = hashWord(h, 0x47540438); // 'GT' GH-1438
      h = hashArray(h, this.stGateState);
      h = hashArray(h, this.stGateTimer);
      h = hashArray(h, this.stGateHold);
    }
    // GH-66 (S1): the wheeled-barrier column, the deferred fold (`gateLive`'s shape). Nothing, no marker and no length
    // word, is folded before a wheeled barrier is raised, so no golden, versus, net or economy pin moves. The vehicle mask
    // itself is derived (`blocked | boulder | barrierWheel`) and stays out of the hash, as it always has.
    if (this.barrierLive) {
      h = hashWord(h, 0x42520066); // 'BR' GH-66
      h = hashArray(h, this.barrierWheel);
    }
    // GH-73 B5 (GH-66 S4): the foot-cost column, the deferred fold, on its own flag. Nothing, no marker and no length word,
    // is folded before a costed barrier is raised, so no golden, versus, net or economy pin moves for a world without one
    // (a world of Jersey barriers alone sets `barrierLive` and still folds nothing here).
    if (this.footCostLive) {
      h = hashWord(h, 0x46430066); // 'FC' GH-66
      h = hashArray(h, this.footCost);
    }
    // GH-1438 E6: the civilian-fire flags, the deferred fold. Nothing before the first flag is set, so no golden,
    // versus, net or economy pin moves.
    if (this.civFireLive) {
      h = hashWord(h, 0x43460438); // 'CF' GH-1438
      h = hashArray(h, this.civFire);
    }
    // GH-1896: the aircraft-only clocks, the deferred fold: nothing (no marker, no length word) while the rule is off, so no golden,
    // single-player, mission or witness pin moves; a versus annihilation room folds the grace and both clocks.
    if (this.airOnlyGrace > 0) {
      h = hashWord(h, 0x414f4c31); // 'AOL1' GH-1896
      h = hashWord(h, this.airOnlyGrace);
      h = hashArray(h, this.airOnlySince);
    }
    // Field works (#277), D1: the FW state block is folded only once `fwLive`
    // is set, and NOTHING at all is folded before that -- no marker, no length
    // word. hashArray folds by XOR-then-multiply, so even an all-default array
    // moves the digest; folding the block unconditionally would move every
    // golden, versus and net pin for worlds that use no field works. House
    // precedent: `economyHash`'s rise loop, a loop with no length word so a
    // flat map adds nothing. Every FW writer sets `fwLive` (an owned or
    // under-construction `addStructure`, `setStructureOwner`, and site creation
    // from Task 4), so a world whose block holds anything other than its
    // defaults always folds it: the canary still sees every FW divergence.
    // The marker word keeps "block folded" distinct from any accident of the
    // arrays' contents lining up with what follows.
    if (this.fwLive) {
      h = hashWord(h, 0x46570277); // 'FW' #277
      h = hashArray(h, this.stOwner);
      h = hashArray(h, this.stKnown);
      h = hashArray(h, this.stProgress);
      h = hashArray(h, this.siteAlive);
      h = hashArray(h, this.siteType);
      h = hashArray(h, this.siteX);
      h = hashArray(h, this.siteY);
      h = hashArray(h, this.siteSide);
      h = hashArray(h, this.siteStructure);
      h = hashArray(h, this.buildSite);
      h = hashArray(h, this.auraHealRate);
      h = hashArray(h, this.auraHealCap);
      h = hashArray(h, this.auraCompAt);
      h = hashArray(h, this.auraRepairTicks);
      h = hashArray(h, this.auraAccMult);
      // GH-73 (B1): the run columns and the seal anchors, folded only once a run type was accepted (`runLive`), so a world
      // with field works and no run hashes exactly as it did (`FORWARD_LINE_PIN` in determinism.test.ts is the witness).
      if (this.runLive) {
        h = hashWord(h, 0x52554e73); // 'RUNs' GH-73
        h = hashArray(h, this.siteDir);
        h = hashArray(h, this.siteLen);
        h = hashArray(h, this.siteCursor);
        h = hashWord(h, this.sealAnchorDigest());
      }
    }
    // Placed charges (E6, GH-274 G1): the deferred fold. Nothing (no marker, no length word) is
    // folded before a `placed` demolisher type is registered, so no golden, versus, net or
    // economy pin moved. Both columns can leave their defaults only through such a type, so
    // the canary still sees every charge divergence once the block is on.
    if (this.placedLive) {
      h = hashWord(h, 0x43480274); // 'CH' GH-274
      h = hashArray(h, this.stChargeTicks);
      h = hashArray(h, this.stChargeBy);
    }
    // APS stock (GH-884): the deferred fold, `airLive`'s shape. Nothing (no marker, no length word) is folded
    // until a type carrying `hull.aps.reserve` is registered, so no golden, versus, net, economy or runtime-
    // digest pin moves before the Lavi's JSON does. Both columns leave their defaults only through such a type.
    if (this.apsStockLive) {
      h = hashWord(h, 0x41500884); // 'AP' GH-884
      h = hashArray(h, this.apsReserveLeft);
      h = hashArray(h, this.apsRearmClock);
    }
    // Weapon stores (GH-3016): the deferred fold, `apsStockLive`'s shape. Nothing (no marker, no length word) is folded until
    // a type with a weapon `magazine` is registered, so no pin moves before one is. The column leaves its default only
    // through such a type.
    if (this.storesLive) {
      h = hashWord(h, 0x53543016); // 'ST' GH-3016
      h = hashArray(h, this.storesLeft);
    }
    // Mobility kills (#706): the deferred fold, field works' D1 shape. The two
    // columns are folded only once a mobility result (stuck or slowed) has been
    // applied, and nothing at all before that, so a world that never sees one
    // keeps its digest. Both stay at their spawn defaults until then.
    if (this.mobLive) {
      h = hashWord(h, 0x4d4b0706); // 'MK' #706
      h = hashArray(h, this.mobilityDamaged);
      h = hashArray(h, this.fieldFixTicks);
    }
    // Air carriers (GH-698), Q-A (lead 21 Oct): the deferred fold, field works' D1
    // shape. The block is folded only once `addUnitType` has registered an air
    // carrier type, and nothing at all (no marker, no length word) before that, so
    // no golden, versus, net, economy or runtime-digest pin moved. Only an air
    // carrier, or (#706 §3.5) a mobility-killed aircraft, ever leaves these
    // columns at their spawn defaults; the first needs its type and the second
    // sets the latch in rollComponent, so the canary still sees every air
    // divergence.
    if (this.airLive) {
      h = hashWord(h, 0x41490698); // 'AI' GH-698
      h = hashArray(h, this.airState);
      h = hashArray(h, this.airTimer);
      h = hashArray(h, this.airWant);
    }
    // Beams (E6, GH-274 item 3): the deferred fold. Nothing (no marker, no length word) until a
    // beam weapon has first been on a target, so registering the type moves no pin. Every
    // column leaves its default only through such a weapon, so the canary still sees every
    // beam divergence once the block is on.
    if (this.beamLive) {
      h = hashWord(h, 0x42450274); // 'BE' GH-274
      h = hashArray(h, this.beamTgt);
      h = hashArray(h, this.beamDwell);
      h = hashArray(h, this.beamHeat);
      h = hashArray(h, this.beamAt);
      h = hashArray(h, this.beamLock);
    }
    // Wounded and rescue (GH-707): the same deferred fold. Nothing (no marker, no length word)
    // before a wound-related type is registered, so P1 and P2 move no pin; every column here
    // can leave its spawn default only through a wound-related type, so the canary still sees
    // every wound divergence once the block is on.
    if (this.woundLive) {
      h = hashWord(h, 0x57440707); // 'WD' #707
      h = hashArray(h, this.figuresUp);
      h = hashArray(h, this.scars);
      h = hashArray(h, this.woundParent);
      h = hashArray(h, this.woundBy);
      h = hashArray(h, this.woundState);
      h = hashArray(h, this.bleedTicks);
      h = hashArray(h, this.woundTimer);
      h = hashArray(h, this.medState);
      h = hashArray(h, this.medTarget);
      h = hashArray(h, this.medTimer);
      h = hashArray(h, this.speedMul);
      h = hashArray(h, this.admittedAt);
      h = hashArray(h, this.woundedAlive);
      h = hashArray(h, this.evacX);
      h = hashArray(h, this.evacY);
      h = hashArray(h, this.evacSide);
      h = hashWord(h, this.evacCount);
      // `removed` is written by evacuation and admission once wounds are live (a rescued man
      // leaves the board alive), so it is state the replay must see -- folded HERE, never
      // unconditionally: outside this block only a `remove` trigger writes it, and no pinned
      // replay calls one (see the field's own comment).
      h = hashArray(h, this.removed);
    }
    // Surrender and prisoners (GH-18): the same deferred fold. Nothing (no marker, no length word) until
    // `enableSurrender()`; from then on, unconditionally, whether or not anyone surrenders. Every column here leaves
    // its default only while the flag is set (`lastHostileTick` is written only then), except `surrenderExempt`, which a
    // runtime may write first and which changes nothing until then, so the canary still sees every surrender
    // divergence once the block is on.
    if (this.surrenderLive) {
      h = hashWord(h, 0x53520018); // 'SR' GH-18
      h = hashArray(h, this.prisoner);
      h = hashArray(h, this.rearSent);
      h = hashArray(h, this.prisonerBy);
      h = hashArray(h, this.prisonerGuard);
      h = hashArray(h, this.lastHostileTick);
      h = hashArray(h, this.surrenderExempt);
    }
    // Tunnel columns — every mutable one, matching how the demolition and
    // contact state above is folded in. The contact pair matters most: it
    // gates the charge clock, and under live-gated visibility it moves every
    // tick a route is being watched or forgotten — a sub-threshold
    // divergence there would otherwise sit dormant until an order happened
    // to be issued. NOT hashed, deliberately: the trail grid
    // (width*height bytes -- hashing it would turn every trail-decay tuning
    // change into a hash change for no added coverage). It is NOT derived
    // state, though: it follows the HISTORY of tnProgress, not its value at a
    // tick, and trailStrengthFor reads it, so a snapshot must carry it
    // (snapshot-schema.ts classes it `state`; poisoning it diverged the hash
    // within 20 ticks). Also unhashed: tnLength/tnDigRate/
    // tnVentX/tnVentY/tnPoints/tnTiles (immutable after addTunnel), and
    // tnDigger (set once by assignDigger; stepDigging re-checks `alive`).
    h = hashArray(h, this.tunnelIn);
    h = hashArray(h, this.homeTunnel);
    h = hashArray(h, this.surfaceTicks);
    h = hashArray(h, this.volleyLeft);
    // GH-681: folded only once a tunnel order has been accepted, so every
    // world that never sees one keeps its digest.
    if (this.tnOrderLive) {
      h = hashArray(h, this.tunnelGoal);
      h = hashArray(h, this.tunnelEta);
    }
    // N3 Task 9 (Q6): the patrol beat, folded only once a patrol has been accepted,
    // so every world that never patrols keeps its digest. (`stance` itself is
    // folded above, unconditionally, and reads 2 on a patroller.)
    if (this.patrolLive) {
      h = hashWord(h, 0x50540009); // 'PT' N3 Task 9
      h = hashArray(h, this.patrolX);
      h = hashArray(h, this.patrolY);
      h = hashArray(h, this.patrolCount);
      h = hashArray(h, this.patrolIdx);
    }
    h = hashArray(h, this.chargeOrder);
    h = hashArray(h, this.chargeTicks);
    h = hashArray(h, this.tnAlive);
    h = hashArray(h, this.tnProgress);
    h = hashArray(h, this.tnVentOpen);
    h = hashArray(h, this.tnOccupants);
    h = hashArray(h, this.tnContact);
    h = hashArray(h, this.tnContactState);
    h = hashArray(h, this.brace);
    h = hashArray(h, this.braceTicks);
    h = hashArray(h, this.braceClock);
    h = hashArray(h, this.focusTarget);
    h = hashArray(h, this.focusLost);
    // GH-421: last, so the separation column is the only thing a pre-separation pin lacks.
    h = hashArray(h, this.sepWait);
    h = hashArray(h, this.sepLast);
    // GH-2990: nothing (no marker, no length word) until the rule has refused a stop.
    if (this.sepThruLive) {
      h = hashArray(h, this.sepThru);
      h = hashArray(h, this.sepThruX);
      h = hashArray(h, this.sepThruY);
    }
    // GH-859 P1a: the formation block, deferred like the air and wound blocks. `fmLive` is set by
    // the first formation ORDER, never by registering one, so a world that only registers the
    // shipped files hashes as before. Nothing (no marker, no length word) until then.
    if (this.fmLive) {
      h = hashWord(h, 0x464d0001); // 'FM' GH-859 P1a
      h = hashArray(h, this.fmGroup);
      h = hashArray(h, this.restFacing);
      h = hashArray(h, this.fmArrive);
      h = hashArray(h, this.fgLive);
      h = hashArray(h, this.fgSide);
      h = hashArray(h, this.fgType);
      h = hashArray(h, this.fgState);
      h = hashArray(h, this.fgPending);
      h = hashArray(h, this.fgMembers);
      h = hashWord(h, 0x464d0002); // 'FM' GH-859 P1b
      h = hashArray(h, this.fgLegs);
      h = hashArray(h, this.fgRelease);
      h = hashArray(h, this.fgDress);
      h = hashArray(h, this.fgQuiet);
      h = hashArray(h, this.fgAtCp);
      h = hashArray(h, this.fgAway);
      h = hashArray(h, this.fgCalled);
      h = hashArray(h, this.fgPace);
      h = hashArray(h, this.fgCallX);
      h = hashArray(h, this.fgCallY);
      h = hashArray(h, this.fmLeg);
      h = hashArray(h, this.fmDuty);
      h = hashArray(h, this.fmHomeX);
      h = hashArray(h, this.fmHomeY);
    }
    // GH-976: the set-up block, deferred like the formation block. `setupLive` is latched by `beginSetup`, so a world that
    // never begins one hashes as before. The region is config but is folded (R0.21): two clients that disagree on the
    // mask differ at the first hash tick.
    if (this.setupLive) {
      h = hashWord(h, 0x53550976); // 'SU' GH-976
      h = hashWord(h, this.setupUntil);
      h = hashWord(h, this.readyMask);
      h = hashArray(h, this.setupRegion);
      // WP3: the kit. The second marker word keeps a world with a set-up and no kit apart from one whose kit is all zeros.
      h = hashWord(h, 0x53550977);
      h = hashArray(h, this.kitLeft);
      h = hashArray(h, this.kitPlaced);
      h = hashArray(h, this.stKit);
      h = hashArray(h, this.kitStructType);
      h = hashWord(h, this.kitBans.length);
      for (let i = 0; i < this.kitBans.length; i++) h = hashWord(h, this.kitBans[i]);
    }
    // GH-7 S1: the device block, deferred like the set-up block. `devLive` is latched by `addDevice`, so a world that
    // places no device hashes as before (registering a type sets nothing).
    if (this.devLive) {
      h = hashWord(h, DEVICE_HASH_MARK);
      h = hashWord(h, this.dvCount);
      h = hashArray(h, this.dvAlive);
      h = hashArray(h, this.dvX);
      h = hashArray(h, this.dvY);
      h = hashArray(h, this.dvType);
      h = hashArray(h, this.dvOwner);
      h = hashArray(h, this.dvRng);
      h = hashArray(h, this.dvContact);
      h = hashArray(h, this.dvContactState);
      h = hashArray(h, this.defuseOrder);
      h = hashArray(h, this.defuseTicks);
    }
    // GH-298 (officers S3): the officer block, deferred like the set-up block. `officerLive` is latched by the first
    // officer's spawn, so a world without one hashes as before. `firstEngager` is scratch and is not folded.
    if (this.officerLive) {
      h = hashWord(h, 0x4f460298); // 'OF' GH-298
      h = hashArray(h, this.auraSuppDecay);
      h = hashArray(h, this.auraRoutTicks);
      h = hashArray(h, this.auraDistribute);
      h = hashArray(h, this.auraWorkRate);
      h = hashArray(h, this.auraBuildRate);
      h = hashArray(h, this.auraSigMult);
      h = hashArray(h, this.ordCharges);
      h = hashArray(h, this.ordCooldown);
      h = hashArray(h, this.sigBoostUntil);
      h = hashArray(h, this.assaultUntil);
      h = hashArray(h, this.recoverUntil);
      h = hashArray(h, this.digSettle);
      h = hashArray(h, this.dugIn);
      h = hashArray(h, this.bornOfOfficer);
    }
    // GH-10 S2 (D13): the ordered-repair block, deferred like the formation block. `repairLive` is set by the first accepted `repair`
    // order, never by registering a type with a `repair` block, so every world that never orders one hashes as before. Nothing (no
    // marker, no length word) until then.
    if (this.repairLive) {
      h = hashWord(h, 0x52500010); // 'RP' GH-10
      h = hashArray(h, this.repairTarget);
      h = hashArray(h, this.repairBy);
      h = hashArray(h, this.repairStep);
      h = hashArray(h, this.repairTicks);
    }
    return h >>> 0;
  }
}
