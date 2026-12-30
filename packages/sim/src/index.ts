// @lions/sim — deterministic simulation core.
// Q16.16 fixed-point, 20 Hz tick, seeded per-entity PRNG, commands in / events out.
// This package imports NOTHING (enforced by lint).

export const SIM_VERSION = 1;
export { SIM_EPOCH, SIM_EPOCH_RECORD } from './sim-epoch';

export { fx, ONE, HALF, HALF_TURN, QUARTER_TURN, FX_MAX, FX_MIN, type Fx } from './fixed';
export { Rng } from './rng';
export { FlowField } from './flowfield';
export {
  MissionRuntime,
  MISSION_EVENT_KINDS,
  FIRE_SUPPORT_KINDS,
  type SupportKind,
  zoneContains,
  type MissionJson,
  type MissionContext,
  type MissionOfficer,
  type MissionEvent,
  type ObjectiveStatus,
  type TunnelTally,
  type PlacementJson,
  type SayJson,
  type LedgerData,
  type LedgerRosterEntry,
  type LedgerMissingEntry,
  type MissionEventKindsAreExhaustive,
  type ZoneIncome,
  type ConvoyRoute,
  type DefeatCause,
  type WorksOffer,
  type WorksAt,
  type SealAnchorKind,
  type WorksRefusal,
  worksRefund,
  NOT_ON_LINE,
  startFrontDerivations,
  type StartFrontDerivations,
} from './mission';
export type { FortifyRefusal, PlacementRefusal } from './sim';
export { DOMAIN_AIR, DOMAIN_FOOT, DOMAIN_VEHICLE } from './sim';
// GH-859 P1b: what a formation member is doing for its group (`Sim.formationDutyOf`), so the app reads names, not copies.
export { FM_DUTY_NONE, FM_DUTY_WAIT, FM_DUTY_OUT, FM_DUTY_RETURN } from './sim';
export { REGEN_FRAC, CONTEST_RADIUS_SQ } from './tuning';
export {
  WOUND_NONE,
  WOUND_DOWN,
  WOUND_STABILISED,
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
} from './tuning';
export type { StructureType, StructureGate } from './structures';
// GH-707: the one reading of a down wounded's bleed clock (ring arc and card countdown both call it).
export { bleedClock, bleedFullTicks, bleedSecondsLeft, type BleedClock, type BleedClockSource, type BleedClockType } from './bleed';
// The civilian flight rule, shared by `MissionRuntime` and the `&civ` sandbox.
// Exported because a sandbox has no mission and therefore no runtime, and the
// alternative to sharing it was a second copy of a game rule in `packages/app`.
export {
  CivilianFlight,
  CIV_FLEE_AT,
  SHEPHERD_RADIUS_SQ,
  missionShepherds,
  type CivilianFlightOptions,
} from './civilians';
// Held-ground income (F2, D3): who holds a zone, from a narrow view of unit state.
export { zoneHolder, zoneState, ZONE_CONTESTED, ZONE_EMPTY, type Holder, type HoldView, type ZoneState } from './income';
// The tiles a supply convoy drives (F2, D5): the road where one joins the ends, else the wheeled field.
export {
  corridorRoute,
  corridorCut,
  makeRouteSource,
  type CutCause,
  type RouteSource,
  type TileXY,
  type VentView,
} from './corridor';
export { unlockReason, isBoughtOnly, starsEarned, conductAtLeast, resolveUpgrades, loanedPlacements, loanedReinforcements, reinforceKey, type UnlockGate } from './unlock';
export {
  starsFor,
  starRoeFloor,
  betterResult,
  STAR_ROE_MARGIN,
  STAR_ROE_DEFAULT,
  type Stars,
  type MissionResult,
  type GradedObjective,
} from './grade';
export { creditsFor, creditInputFrom, CREDIT_WEIGHTS, type CreditInput } from './credits';
// The mosque threshold. The sim keeps units from levelling a protected site on
// their own initiative; the app needs the same number to keep an ambiguous
// right-click from manufacturing the explicit order that bypasses that rule.
export { PROTECTED_ROE, GATE_CLOSED, GATE_OPENING, GATE_OPEN, GATE_CLOSING } from './structures';
export {
  routeLength,
  pointAtDistance,
  TRAIL_MAX,
  type TunnelRouteJson,
} from './tunnels';
export {
  Sim,
  TICKS_PER_SECOND,
  DT,
  WEAPON_CLASS,
  unitTypeFromJson,
  SIM_EVENT_KINDS,
  SETUP_REFUSED_KINDS,
  BRACE_NONE,
  BRACE_DROPPING,
  BRACE_KNEELING,
  BRACE_RISING,
  type SimConfig,
  type SetupSpec,
  type Command,
  type RuntimeCommand,
  type SimEvent,
  type DeathCause,
  type UnitTypeJson,
  type WeaponJson,
  type BeamJson,
  type BeamStats,
  type UnitType,
  type WeaponStats,
  type HitFactors,
  type HitProjection,
  type SimEventKindsAreExhaustive,
} from './sim';
// GH-3054: the two heights of the sight line (`losRay`), so the fog of war compares with the sim's own numbers. Read-only.
export { BLOCK_RISE, EYE_HEIGHT } from './sim';
// Halt-to-fire clip timing for the renderer (spec 2026-10-05-infantry-halt-to-fire §5).
export { KNEEL_DROP_TICKS, KNEEL_RISE_TICKS } from './tuning';
// Capture the flag v2 (GH-976): the early bell's delay, for the HUD's "bell in 5 s" line.
export { SETUP_BELL_DELAY_TICKS, SETUP_PLACEMENTS_PER_SIDE } from './tuning';
export { AMBUSH_RADIUS_DEFAULT, AMBUSH_RADIUS_MAX, MAX_PATROL_WAYPOINTS } from './tuning';
// #706: the crew field fix's length, for the HUD's repair countdown (`Sim.fieldFixRate` gives the rate).
export { FIELD_FIX_TICKS } from './tuning';
// GH-698: the air carrier's flight states and their two clocks, for the HUD's flight line and
// the renderer's landed descent. Read-only constants; the machine itself is the sim's.
export { AIR_AIRBORNE, AIR_LANDING, AIR_LANDED, AIR_LIFTING, AIR_LAND_TICKS, AIR_LIFT_TICKS } from './tuning';
// The fire-support profile table (F1 Task 6): `callStrike.profile` indexes it.
export { FIRE_SUPPORT, FS_AIR_STRIKE, FS_MORTAR_BARRAGE, FS_PRIORITY_CALL, FS_SMOKE_SCREEN, PRIORITY_CALL_COOLDOWN_TICKS, PRIORITY_FREE_CALLS, type FireSupportProfile } from './tuning';
// The production line types, the contest test and the two bounds (R-F4-4). The state machine
// (advance, enqueue, cancel, spendDown) is the runtime's own; nothing outside the sim imports it.
export { lineContested, type LineItem, type ProductionLine } from './production';
export { MAX_PRODUCTION_LINES, MAX_LINE_QUEUE } from './tuning';
export { MAX_RUN_TILES } from './tuning';
export { encodeSim, restoreSim, SNAPSHOT_FORMAT, SNAPSHOT_MATCH_DIGEST_OFFSET, SnapshotRefused, type SnapshotMeta } from './snapshot';
// Combat formations (GH-859 P1a): the pure template. The classes, the compiled shapes and the
// open-ground fill the HUD's schematic draws; the sim applies the order, nothing here is state.
export {
  FORMATION_CLASSES,
  FM_CLASS_NONE,
  FM_FACING_NONE,
  FM_ARRIVE_HOLD,
  FM_ARRIVE_AMBUSH,
  FM_CALL_SPOT,
  FM_CALL_STAY,
  FM_CALL_STRIKE,
  FM_CONTACT,
  FM_DRILL_HALT,
  FM_MARCH,
  FM_SPRUNG,
  aircraftCallOf,
  assignTemplate,
  checkpointsOf,
  compileFormation,
  eighthToward,
  fmExcludes,
  formationClassOf,
  ringTiles,
  routeWalk,
  templateOffsets,
  type CompiledElement,
  type CompiledFormation,
  type FormationClassName,
  type FormationElementJson,
  type FormationJson,
  type FormationShapeJson,
  type TemplateInput,
  type TemplateSlot,
  type TemplateUnit,
  type UnitCallJson,
  type UnitClassJson,
} from './formation-template';
export { MAX_FORMATION_GROUPS_PER_SIDE, FORMATION_WALK_CAP } from './tuning';
// GH-1360 S3a: the starting layout (pure). S3b: `MissionRuntime.start()` calls it for a mission with `start_layout`.
export { startLayout, frontToward, startFaceOf, START_FREE_SPOT_REACH, type StartBody, type StartFront, type StartLayoutInput, type StartPlacement } from './start-layout';
