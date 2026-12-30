// Mission runtime — the deterministic interpreter for declarative mission
// data (GDD §6). Missions are JSON: spawns, stances, triggers, waves, and an
// objective vocabulary. This module turns them into sim commands and mission
// events; it never reaches into sim internals (commands in, events out —
// invariant 4 applies to the runtime too).
//
// Shapes are declared structurally (the sim package imports nothing); the
// caller passes parsed mission JSON plus a context resolving unit ids and
// map markers/zones.

import { CivilianFlight, missionShepherds } from './civilians';
import { corridorCut, corridorRoute, type CutCause, type RouteSource, type VentView } from './corridor';
import { FlowField } from './flowfield';
import {
  asZoneState,
  MAX_INCOME_ZONES,
  ZONE_CONTESTED,
  ZONE_EMPTY,
  zoneStates,
  zoneTileMask,
  type Holder,
  type HoldView,
  type ZoneState,
} from './income';
import { fx, HALF, ONE, type Fx } from './fixed';
import { HASH_SEED, hashWord } from './hash';
import { starsFor, betterResult, type Stars, type MissionResult } from './grade';
import { DOMAIN_VEHICLE, TICKS_PER_SECOND, runDx, runDy, type PlacementRefusal, type Sim, type SimEvent } from './sim';
import { advance, cancel, enqueue, lineContested, spendDown, type LineItem, type ProductionLine } from './production';
import { highGroundRises } from './intel-earn';
import {
  AMBUSH_RADIUS_DEFAULT,
  CONDUCT_GAIN_CAP,
  CONDUCT_GAIN_CIVILIAN,
  CONDUCT_GAIN_ENEMY,
  CONDUCT_GAIN_PRISONER,
  CONDUCT_KILL_PRISONER,
  CONDUCT_KILL_WOUNDED_ENEMY,
  CONTEST_RADIUS_SQ,
  CORRIDOR_RECHECK_TICKS,
  FIRE_SUPPORT_KINDS,
  FS_PRIORITY_CALL,
  PRIORITY_CALL_COOLDOWN_TICKS,
  PRIORITY_FREE_CALLS,
  type SupportKind,
  FS_MORTAR_BARRAGE,
  FS_SMOKE_SCREEN,
  HIGH_GROUND_HOLD_TICKS,
  INTEL_PER_IDENTIFIED,
  INTEL_PER_OBJECTIVE,
  INTEL_PER_RISE,
  MAX_LINE_QUEUE,
  MAX_PRODUCTION_LINES,
  MAX_RUN_TILES,
  WOUND_ADMITTED,
  WOUND_DOWN,
  WOUND_GONE,
  WOUND_STABILISED,
} from './tuning';
import type { TunnelRouteJson } from './tunnels';
import type { CompiledFormation } from './formation-template';
import { frontToward, startFaceOf, startLayout, START_FREE_SPOT_REACH, type StartBody, type StartFront, type StartPlacement } from './start-layout';
import { reinforceKey, unlockReason, type UnlockGate } from './unlock';

// ---------------------------------------------------------------------------

export interface StanceJson {
  /** 'hold_position' | 'ambush' | 'patrol' | 'garrison' | 'breach' — string-typed so
   *  parsed JSON assigns structurally; the schema constrains the vocabulary. */
  kind: string;
  tiles?: number;
  waypoints?: readonly (readonly number[])[];
  /** garrison: tile coordinates of any tile of the building to occupy. */
  building?: readonly number[];
}

export interface PlacementJson {
  unit: string;
  count: number;
  at?: readonly number[];
  marker?: string;
  facing_deg?: number;
  group?: string;
  tag?: string;
  stance?: StanceJson;
  /** Draw survivors (with veterancy) from roster.surviving_units instead of
   *  spawning fresh. Sparse rosters degrade gracefully: fewer units, and a
   *  single fresh remnant when the roster has none of this type. */
  from_ledger?: boolean;
  /** The unit this placement fields INSTEAD when that unit's `unlock` is open — an
   *  upgrade only, never a downgrade, resolved by `resolveUpgrades` before the runtime
   *  is built (the spawner never consults a gate). Refused beside `from_ledger`. */
  upgrades_to?: string;
  /** Requires `upgrades_to`. While the gate is closed, `resolveUpgrades` drops this
   *  placement instead of fielding the base unit. */
  gate_only?: boolean;
  /** Route id (map `tunnels[].id`) this placement starts inside. The bodies
   *  spawn underground in that route rather than standing on their tile, and
   *  stay below until the route is dug through and vents — or die with it if
   *  it is collapsed first (authored routes start undug). An unknown id
   *  throws at load. */
  in_tunnel?: string;
  /** Route id (map `tunnels[].id`) whose digger this placement is. The
   *  spawned body is assigned to the route at mission start and the dig
   *  advances from the first tick — the declarative form of `assignDigger`,
   *  exactly as `in_tunnel` is of `putInTunnel`. One digger, one route:
   *  validate_data.mjs requires the unit to carry `dig_tunnel`, `count` to
   *  be 1, at most one placement per route, never a `pre_dug` route (nothing
   *  left to excavate), and never on a placement that is itself `in_tunnel`
   *  (the runtime would let a buried body work the dig). An unknown id
   *  throws at load. */
  digs?: string;
  /** GH-1438 E6 (D18, Option A): an ENEMY placement (garrison, wave, `spawn` trigger) whose bodies, with no target of
   *  the fighting sides in reach, fire on the nearest identified, standing civilian (`Sim.setCivFire`). Refused on any
   *  other side, at load (here) and in validate:data. The civilians fall in place (`down`, the shipped pose); a civilian
   *  downed by side 1 costs the player no Conduct, since `stepRoe` charges side 0's fire alone. */
  fires_on_civilians?: boolean;
  /**
   * Infantry authored *aboard* this carrier, seated at spawn rather than walking
   * in. The only way an AI-driven transport ever has passengers: every other
   * route into `passengers[]` is a player command.
   *
   * Nested rather than a `mounted_in` field on a separate placement, because a
   * carrier and its load are one authored fact and splitting them invites a
   * mission where one exists without the other.
   *
   * `count` on the carrier does not divide the load -- each carrier gets the
   * declared passengers, since that is what "these two technicals each bring an
   * RPG team" means. Capacity is therefore per carrier, and checked by
   * validate_data.mjs, which unlike JSON Schema can see transport_slots.
   */
  passengers?: readonly PlacementJson[];
}

/** A radio line (GDD §11): the story voice, not a game mechanic. `speaker` is
 *  string-typed so parsed JSON assigns structurally — the schema constrains
 *  the vocabulary to `shai | idit | net | enemy`. */
export interface SayJson {
  speaker: string;
  text: string;
}

/** Campaign carry-over: the ledger keys this runtime understands today.
 *  Missions may declare future keys; the runtime produces only what it can. */
export interface LedgerRosterEntry {
  type: string;
  veterancy: number;
  /** The unit's name, assigned by the app from a screened table and carried here
   *  opaquely (spec §4.7). The sim never reads or invents one. */
  name?: string;
  /** Missions this unit has come back from. */
  missions?: number;
  /** Kills across the campaign. */
  kills?: number;
  /** GH-707 P2: men of this squad who went down wounded, across the campaign. Absent = 0; written
   *  only once non-zero, so a world without wound content carries nothing new. */
  wounded_in_action?: number;
  /** GH-707 P2: men of this squad who walked back in after treatment, credited to the squad they
   *  FELL from (even if they rejoined another), and only while that squad lives. Absent = 0, likewise. */
  rescued?: number;
}
/** GH-1380 (the lead's roster ruling, 20 Nov 2026): a side-0 unit an ABDUCTION took off the field is MISSING, not dead:
 *  no memorial, and off `roster.surviving_units`. His roster entry as he was taken (every field it carried, the app's
 *  `slot` and `enlisted` included, opaquely), with `missions` NOT advanced (he did not come back), and the mission that
 *  lost him. */
export interface LedgerMissingEntry extends LedgerRosterEntry {
  missionId: string;
}
export interface LedgerData {
  'roster.surviving_units'?: LedgerRosterEntry[];
  /** GH-1380: append-only, written by `checkEnd` beside `roster.surviving_units` (that key's contract, never a key of its
   *  own) and only when this mission adds a record, so a campaign that never had a man taken carries no such key. */
  'roster.missing'?: LedgerMissingEntry[];
  'roe.cumulative_rating'?: number;
  /**
   * Best ROE rating each mission has earned, keyed by mission id.
   *
   * This replaces `roe.cumulative_rating`, which was `(previous + this mission) / 2` -- an
   * exponential moving average with three faults: replaying your best mission walked the
   * campaign rating upward without playing anything new, replaying a mission you did badly
   * could never replace the bad sample, and the number depended on the order missions were
   * played in. #22 asks for replay to have a clear effect, and none of those three allow it.
   *
   * Best-of rather than latest, so a replay can only ever help -- which is what makes going
   * back to a mission you scored badly on worth doing.
   *
   * Deliberately not averaged here. An average is division, this package bans floating
   * point, and `| 0` on a float quotient is the "just this one calculation" the invariant
   * exists to refuse. `campaignRoe` in the app averages for display; `unlockReason` gates
   * with `sum >= floor * count`, which needs no division and changes no verdict for an
   * integer floor versus a truncated mean -- the two only diverge for a fractional
   * `roeMin`, which nothing authors.
   * `roe.cumulative_rating` stays on this interface, read as a fallback for saves written
   * before this key existed, and written by nothing.
   */
  'roe.mission_ratings'?: Record<string, number>;
  /**
   * Placement tags whose units recon resolved to *identified*. This is the
   * campaign's carry-over spine (GDD §4, "carry-over is the system"): what a recon
   * mission saw, in a form a later mission can act on.
   *
   * Tags, not entity ids, because entities do not survive a mission boundary --
   * mission II spawns its own. The only durable handle is what the author wrote.
   *
   * Named for positions rather than tunnel mouths, unlike the GDD's example: there
   * are no tunnels in the sim yet, and a ledger key naming something unbuildable
   * would be a lie in the save file. Tags cost nothing to extend when tunnels land.
   */
  'intel.marked_positions'?: string[];
  /** Mission ids already cleared, for `unlock.after_mission` gates. */
  'campaign.completed_missions'?: string[];
  /** How many names of each kind the app has issued (spec §4.7). App-written; the sim
   *  never reads it. Declared here rather than left to the index signature so the one
   *  writer (`main.ts`) needs no cast, and so a reader can see that the counter --
   *  not the roster's length -- is what makes a name unique within a run. */
  'campaign.names_issued'?: Record<string, number>;
  /**
   * Each mission's best grade (spec 2026-09-10 §4.1), keyed by mission id. Best-of by
   * `betterResult` (stars, then Conduct, then a faster clock) so a replay can only help,
   * exactly the property `roe.mission_ratings` has. Every field is an integer; the app
   * sums stars for the board and the star-gated unlocks with integer addition.
   */
  'campaign.mission_results'?: Record<string, MissionResult>;
  /** People the enemy took who a mission brought back, keyed by mission id, best-of (max)
   *  so a replay never double-counts. The app sums it and subtracts from world.json's
   *  `taken` for the board's account of the taken (spec §4.4). Everyone who came in, not
   *  the target the objective asked for (GH-3023). */
  'civ.hostages_recovered'?: Record<string, number>;
  /** GH-18: enemy who gave themselves up to the player's men in a mission (on the board at its end, sent to the rear,
   *  or taken and later killed: each was taken), keyed by mission id, best-of (max) so a replay never double-counts. */
  'prisoners.taken'?: Record<string, number>;
  /** How many civilian units got out — reached the refuge zone, latched, so
   *  dying afterwards does not un-count them. Written by missions whose
   *  premise includes an evacuation (the breach), read by later missions
   *  that want to know who made it. */
  'civ.settlements_evacuated'?: number;
  [key: string]: unknown;
}

export interface ObjectiveJson {
  id: string;
  type: string;
  primary: boolean;
  /** A secondary whose result a later mission reads; the third star needs every one
   *  of these complete. Schema-enforced never on a primary. */
  carries?: boolean;
  /** This evacuation brings back people the enemy TOOK (spec §4.4). Once complete, the people of its scope who came in
   *  are written to `civ.hostages_recovered` for this mission (`hostagesRecoveredHere`, GH-3023): `count` is what winning
   *  needs, not what is written. */
  hostages?: boolean;
  /** `evacuate_before` only (E3, GH-1438, the civilian drama design §10.2 and §11.3): the civilian groups this evacuation
   *  counts, one name or several. Each is a `group` on a `civilians.groups` placement (`start()` refuses any other). The
   *  objective then counts only those people, and its zone collects only them while it is active, so a person of another
   *  group who walks in is neither counted nor taken off the map by it (N32). Absent is today's evacuation, byte for byte:
   *  every civilian, one shared tally. */
  group?: string | readonly string[];
  /** `evacuate_before` only (E12, GH-1438, the civilian drama design §10.2 and G-7): a civilian of this evacuation's
   *  people (its `group`, or every civilian when unscoped) whom the PLAYER's side rescues is counted out exactly as one
   *  who walked into the zone (latched into the same tally, once, with the same `evacuated` event) at the moment he
   *  leaves the fight ALIVE: his `woundEvacuated` with side 0, either evacuated by a carrier (on an evac point, or an
   *  air carrier lifting off) or discharged from an aid post (`carrier` -1), while this objective is active. Admission
   *  to an aid post (`woundAdmitted`) counts nothing on its own (the lead's ruling, 20 Nov 2026, PR 1651 follow-up): a
   *  patient whose post falls is lost (`woundLost`) and is never counted, and one still under treatment when the
   *  objective resolves is not counted either. Absent or false: a rescued civilian counts toward nothing but Conduct,
   *  as before. The tally is shared, as an arrival's is: with two unscoped evacuations, a rescue latched by the one that
   *  opts in also counts for the one without the flag (pending a lead ruling). */
  counts_rescued?: boolean;
  text?: string;
  target?: string;
  /** `escort` only: the destination zone, a name in the map's zones. `target` names the escorted units (a tag on a
   *  `starting_force` placement). Absent on every other type; the schema's description is the authority. */
  zone?: string;
  /** `escort` only (GH-1439): the escort fails the tick this many of its tagged units are dead or taken, a whole number from 1 to the
   *  number of tagged units. Absent is 1, the escort as it always was: the first loss fails it. */
  fail_after_losses?: number;
  /** `escort` only (GH-1439): ids of PRIMARY objectives the escort waits on. It cannot complete until every one is complete, and arrival
   *  is read each tick (no latch): it completes the first tick they are all complete and every surviving escorted unit stands in `zone`.
   *  Never another escort, a `no_collateral_above` or a `score`, and never itself. Absent is today's escort, byte for byte. */
  until?: string[];
  /** `no_collateral_above` only: the most Conduct (ROE score points) this mission may lose, a whole number 0 to 100.
   *  The objective fails the tick `100 - roeScore` is above it. The schema types it as an integer 0..100, required on this type and
   *  forbidden on every other; the constructor throws on the same faults at load. */
  threshold?: number;
  count?: number;
  /** A clock in whole seconds of sim time, read per type: how long a hold lasts, or a deadline from mission start. On an `escort`
   *  (GH-3189) it is a deadline from mission start and is legal only beside `until`: the escort fails the tick the mission clock
   *  reaches it with the escort still incomplete. Absent on an escort is today's escort, byte for byte. */
  seconds?: number;
  /** Fires as a `MissionEvent` the tick this objective completes, right
   *  after the `objective`/`complete` event it annotates. */
  say?: SayJson;
  /** Same, on the tick this objective fails. */
  say_on_fail?: SayJson;
  /** GH-976: the side this objective belongs to, 0 or 1 (a plain number in the JSON type, like
   *  `structures[].side`: the schema enum is the authority and the constructor narrows it). Absent is
   *  side 0, the player, as every mission has always read it. `capture` and `hold_for` count THIS side's
   *  units and contest against the other's; `score` credits it; `raze` names who the razing wins for
   *  (the structures fall to anyone's guns). Any other type refuses it at construction. */
  side?: number;
  /** GH-976 WP3: a `capture` that only ground units hold or contest. A unit that is an aircraft by type
   *  (`Sim.isAircraft`, landed or not), and a unit carried by one, neither holds the zone nor contests it. The TS type only:
   *  `mission.schema.json` does not know it, so no authored mission can set it; a versus room's built mission can. Absent
   *  is today's rule, byte for byte. */
  ground_only?: boolean;
  /** GH-976: a `score` objective's block (a versus win mode, `goalsOnly` rooms only). */
  score?: ScoreJson;
}

/** A points race (GH-976): the objective completes when its side's score reaches `target`. */
export interface ScoreJson {
  /** Zones this side's units hold, each paying `per_min` points a minute while the side holds it
   *  alone (the `zoneState` rule income uses). Names in the map's zones. */
  zones: readonly { zone: string; per_min: number }[];
  /** Points per 100 of unit value destroyed (the enemy units that die, priced by `ctx.unitValueOf`). 0 is none. */
  per_value_destroyed: number;
  /** Points that win it. */
  target: number;
}

export interface MissionJson {
  id: string;
  name?: string;
  /** Where the taken came back, for the board's line "N came back at <place>" (≤ 40 chars). */
  hostages_place?: string;
  /** The orders, shown on the deploying screen before the mission starts.
   *  Undeclared until 2026-08-21, which is why nothing rendered it: every
   *  mission has carried one since the format was written, and no call site
   *  could reach a field the type did not describe. */
  briefing?: string;
  /** A short cinematic for the deploy screen, as a path under assets/
   *  (`video/<id>.mp4`). The sim never reads it; carried for the app. */
  briefing_video?: string;
  /** Named sections of `briefing` and an image slot for the deploy screen
   *  (GH-119). The sim never reads either; carried for the app, like
   *  `briefing_video`. `id` is a plain string because a JSON module types it
   *  so -- the app's `briefingSections` narrows it. */
  briefing_sections?: { id: string; text: string; image?: string }[];
  briefing_image?: string | string[];
  /** Story voice (GDD §11), shown before the mission starts alongside the
   *  title. The sim never reads these three -- they are carried on the
   *  mission object purely so the app can, off the same JSON it already
   *  loads. ≤ 240 chars each, enforced by the schema and validate_data.mjs. */
  dispatch?: string;
  /** Shown on the victory banner. */
  aftermath?: string;
  /** Shown on the end screen, above the rating -- outcome-aware (G11): a win
   *  and a loss read `victory`/`defeat` respectively, and either may be
   *  absent on its own, independent of the other. A type only, like the
   *  three siblings above it -- the sim never reads any of these four, and
   *  the app is what branches on `victory` vs `defeat` off the same
   *  `missionEnd` event's `result` it already gets. */
  debrief?: { victory?: SayJson; defeat?: SayJson };
  /** #540: the mission's time limit, in seconds of SIM time. When it runs out with a primary still
   *  open, `checkEnd` ends the mission as a defeat whose cause is `'withdrawn'`. Absent means no limit
   *  (test fixtures, Free Play, the versus core); every shipped mission declares one, enforced by
   *  mission.schema.json and tools/validate_time_limit.mjs. */
  time_limit_s?: number;
  map: { file: string; player_start?: readonly number[] };
  /** GH-1360 S3b: how the starting force stands at tick zero. `assembly`: laid out by `startLayout` in the
   *  `data/layouts/assembly.json` shape (vehicles, then infantry, then support), facing `start_front`.
   *  `authored`: every `at` kept, only de-overlapped by the free spot. ABSENT: today's `SPREAD`, byte for
   *  byte (every sim fixture). `validate:data` requires it on every shipped mission. A plain string because
   *  a JSON module types it so; `start()` refuses any other value. */
  start_layout?: string;
  /** GH-1360 S3b: the axis the starting force faces, `N`, `E`, `S` or `W`. Absent: derived (the centroid of
   *  side 1's placements, else of the primary objectives' zones, else the map centre). */
  start_front?: string;
  ledger: { requires: readonly string[]; produces: readonly string[] };
  objectives: readonly ObjectiveJson[];
  starting_force?: readonly PlacementJson[];
  /** GH-298 (officers S7): how many officers the mission may be sent in with, 0 or 1. ABSENT is 0. It is the OFFER; who
   *  goes is `MissionContext.officer`, and `start()` refuses an officer a mission has no slot for. */
  officer_slots?: number;
  /** GH-298: the map marker he starts at. Absent: beside the first `starting_force` placement. */
  officer_at?: string;
  /** GH-7 S2: explosive devices the enemy (side 1) placed before the bell, by `start()`, in this order: the position in this
   *  array IS the sim's device index. `type` names a device type the world registered (`Sim.addDeviceType`), `at` is a tile and
   *  `tag`, optional and unique in the mission, is the ledger key a device is marked and revealed by (`intel.marked_positions`).
   *  The JSON Schema and its validation are slice S4. */
  devices?: readonly { type: string; at: readonly number[]; tag?: string }[];
  /** Buildings this mission raises on top of its map's own. See the schema. */
  structures?: readonly {
    type: string;
    at: readonly number[];
    size?: readonly number[];
    /** F4: overrides the type's `produces_for`, 0 or 1. */
    side?: number;
    /** Field works (#277): overrides the type's `owner`, -1 neutral, 0 or 1. Distinct from
     *  `side` (D2): reusing `side` would make every side-1 camp an owned, targetable building. */
    owner?: number;
  }[];
  /** Field works (#277): the structure types the player may raise this mission, type id -> how
   *  many may be raised in TOTAL this mission (a listed type defaults to 1 in the schema, max 2).
   *  A per-mission total, not a standing cap: a destroyed work does not return its count (a
   *  cancelled or refused request does, with its refund). Absent = none: every request is
   *  `not_listed`. */
  field_works?: Record<string, number>;
  resources?: {
    logistics_start?: number;
    intel_start?: number;
    logistics_rate_per_min?: number;
    /** D2: the base rate halves while the convoy route from `supply_entry` to the rear is
     *  cut. Without both this and `supply_entry`, nothing halves the base. */
    supply_corridor?: boolean;
    /** F2: ground that pays its holder (D3, D6), each zone a name in the map's zones. */
    income_zones?: readonly { zone: string; rate_per_min: number }[];
    /** F2 (D2): the map marker the supply convoy enters by. */
    supply_entry?: string;
    /** Side 0's population cap (GH-183). The schema refuses it on every campaign
     *  mission; `MissionContext.popCaps` overrides it. Absent = uncapped. */
    pop_cap?: number;
  };
  civilians?: {
    groups: readonly PlacementJson[];
    refuge?: string;
    /** GH-1438 E14 (D18, Option A, adopted: no child figure among people under aimed fire; proposal N8, not adopted,
     *  would extend it to people led away or carried off): which of the `civilians` type's figures the app draws.
     *  `adults` drops the child variant; absent or `all` draws every one. Type-only here --
     *  presentation alone reads it (`meshManifestFor` in packages/app); the sim never does. */
    figures?: 'all' | 'adults';
  };
  roe?: {
    enabled?: boolean;
    civilian_casualty_penalty?: number;
    flagged_structure_penalty?: number;
    disproportionate_ordnance_penalty?: number;
    structure_penalty_mult?: number;
    flagged_zones?: readonly string[];
    fail_below?: number;
  };
  enemy?: {
    faction?: string;
    /** F4 Task 7/9: the enemy's camp menu and purse. Side 1 buys from `menu` through its camp
     *  lines (`spendDown`, D8); `logistics_start` / `logistics_rate_per_min` are its purse when
     *  `ctx.economy` is absent; `rally` is a marker every built unit attack-moves to, and
     *  `group` (R-F4-7) is given to every built unit so a trigger can `commit` them. */
    production?: {
      menu: readonly string[];
      logistics_start?: number;
      logistics_rate_per_min?: number;
      rally?: string;
      group?: string;
    };
    garrison?: readonly PlacementJson[];
    waves?: readonly {
      at_seconds: number;
      trigger?: string;
      to?: string;
      /** `fires_on_civilians` (GH-1438 E6) passes through to the spawn, as `group` and `tag` do. */
      units: readonly { unit: string; count: number; from?: string; group?: string; tag?: string; fires_on_civilians?: boolean }[];
      /** Spoken when the wave spawns (G12, 2026-09-06): the same say a
       *  trigger carries, emitted right after the wave event. */
      say?: SayJson;
    }[];
  };
  triggers?: readonly {
    id?: string;
    /** What the player reads in the feed when this fires. Type-only here --
     *  the sim never reads it; `describeMissionEvent` (packages/app) looks it
     *  up off the same `MissionJson` by the trigger's id. */
    label?: string;
    /** on.kind: 'first_contact' | 'casualties_pct' | 'timer_s' | 'zone_entered' | 'group_in_zone' | 'group_fired' |
     *  'tag_killed' | 'tag_identified' | 'group_down' (GH-3015: `tag` the tag whose first identification fires it, `group` the
     *  group whose first wounded man fires it). `zone` names a map zone for `zone_entered` and `group_in_zone`; `group` the placement group, of any
     *  side, `group_in_zone` watches (GH-912), or whose first shot `group_fired` waits for (GH-1438 E7); `tag` the
     *  placement tag every unit of which `tag_killed` waits to see dead (GH-298, officers S2). */
    on: { kind: string; value?: number; zone?: string; group?: string; tag?: string };
    /** do.kind: 'commit' | 'withdraw_to' | 'spawn' | 'reinforce' | 'dismount' |
     *  'remove' — string-typed so parsed JSON assigns structurally; the schema
     *  constrains the vocabulary. spawn spawns on side 1 (enemy); reinforce on
     *  side 0 (player). remove: every living entity in `group` (restricted to
     *  `zone` when given) leaves play via `sim.removeFromPlay` — the enemy's
     *  act, not a kill; `to`/`units` are meaningless for it and the schema
     *  refuses them. Anyone riding in a removed carrier leaves with it, whether
     *  or not he is in the group or the zone. commit/withdraw_to: a `zone`
     *  orders only the members whose tile is inside it (GH-1438 E5). abduct (GH-1438 E8):
     *  `group` (the escort, side 1) walks to `to`; the civilians of `captives` follow its
     *  leader, and one standing in `zone` while the escort lives is taken (`removed`). See
     *  `stepAbductions`. */
    do: { kind: string; group?: string; to?: string; units?: readonly PlacementJson[]; zone?: string; captives?: string };
    /** Fires as a `MissionEvent` the tick this trigger fires, right after the
     *  `trigger` event it annotates. */
    say?: SayJson;
  }[];
}

/** GH-298 (officers S7): the officer sent in, chosen at deploy. A start input: a mission save carries it, because the
 *  world a save is restored onto is rebuilt from it. */
export interface MissionOfficer {
  /** His unit type id; the type must carry an `officer` block. */
  readonly unit: string;
  /** The unit id he takes a place from (N-2, D12: the command tank stands in for one `mbt_lavi`). The first
   *  `starting_force` placement of that unit fields one body fewer, so the man a `from_ledger` draw would have taken
   *  stays in the roster pool. Absent: he comes on top of the force. */
  readonly replaces?: string;
}

export interface MissionContext {
  typeIdOf: (unitId: string) => number;
  /** GH-298 (officers S7): the officer in the mission's slot. Absent or null: none, which is every harness and every
   *  mission before the deploy screen offers one, byte for byte. */
  officer?: MissionOfficer | null;
  /** GH-1360 S3b: the compiled starting layout (`compileFormation(assemblyLayout)`, `@lions/data`), which the
   *  sim cannot import. Required by a mission whose `start_layout` is `assembly`: `start()` throws without it,
   *  so no harness can play a shipped mission in a layout the game does not ship. */
  startLayout?: CompiledFormation;
  markers: Record<string, readonly number[]>;
  zones: Record<string, readonly number[]>;
  /** Authored tunnel routes, in the order they were registered with
   *  `sim.addTunnel`: the position in this array IS the sim's route index.
   *  The runtime needs the id (placements name routes by string) and the
   *  mouth — `points[0]`, for `collapse` zone membership; the sim keeps the
   *  live state. Absent when the map has no tunnels. */
  tunnels?: readonly TunnelRouteJson[];
  /** Campaign ledger read on entry (mission.ledger.requires). Absent or
   *  sparse values make the mission harder, never broken. */
  ledger?: LedgerData;
  /** Production catalogue: cost and build time per unit id, null if the
   *  unit cannot be built in the field. */
  unitInfo?: (
    unitId: string,
    /** The side asking (R-F4-5). A one-parameter lookup that answers the KDF menu only
     *  still type-checks, and then side 1 is refused "not available in the field". */
    side: 0 | 1
  ) => {
    logistics: number;
    intel?: number;
    buildTimeS: number;
    /** Progression gate from the unit schema (GDD §6): restraint is what
     *  pays for the good equipment. */
    unlock?: { roeMin?: number; starsMin?: number; afterMission?: string };
    /** What one unit takes of its side's population cap: `cost.population`,
     *  absent in the unit JSON = 1. A queued build reserves this (D2). */
    population: number;
    /** The unit's `role` (GH-277 follow-on). Read ONLY by a production building whose `production.roles`
     *  limits its line to a subset of roles; absent, such a line does not build the unit. */
    role?: string;
  } | null;
  /** Doctrine or co-op caps, by side; when given it OVERRIDES `resources.pop_cap`
   *  (null = uncapped on that side). Absent: side 0 reads the mission's own field,
   *  side 1 is uncapped. */
  popCaps?: readonly [number | null, number | null];
  /** Indices into the RESOLVED `starting_force` (the array this runtime is given, after
   *  `resolveUpgrades`) of the placements that are on loan: `loanedPlacements`' answer
   *  (unlock.ts, D5). The runtime never sees a gate, so the app and the harness compute it
   *  with the same lookup they resolve upgrades with and hand it in. Absent = nothing on loan. */
  loaned?: readonly number[];
  /** `reinforceKey`s (unlock.ts) of the `reinforce` placements that are on loan: the same
   *  judgement as `loaned`, for a unit that arrives by trigger instead of at the start
   *  (`loanedReinforcements`, GH-801). Absent = nothing a trigger brings in is on loan. */
  loanedReinforce?: ReadonlySet<string>;
  /** 1 where the map's decor is a road, row-major (`roadMaskOf`, @lions/data; C-R4). Supply
   *  convoys take the road where one joins their ends (D5). Absent = the map has no roads, and
   *  every convoy takes the wheeled flow route. */
  roadMask?: Uint8Array;
  /** Each side's start purse and base income, in WHOLE logistics (the unit of `cost.logistics`
   *  and `resources.logistics_start`); the sim scales by PURSE_UNITS (F4, R-F4-2). A
   *  construction constant, not hashed (the purse it feeds is). Absent = today's sources: side 0
   *  from `resources`, side 1 nothing. A start above `MAX_PURSE_START` throws at construction. */
  economy?: {
    logisticsStart: readonly [number, number];
    logisticsRatePerMin: readonly [number, number];
  };
  /** GH-976: a versus WIN-MODE room. The runtime runs goals only: the objectives (with their `side`) and the
   *  zone states a `score` reads, and nothing else -- no production, no income, no ROE, no triggers, no
   *  waves, and `checkEnd` never ends it (`outcome.ts` decides the match). Absent is every mission and every
   *  economy room, byte for byte. A construction constant, not hashed. */
  goalsOnly?: boolean;
  /** Versus field works (the lead's ruling, 18 Nov 2026): a KDF-v-KDF annihilation room the host opened with the `fieldWorks`
   *  option. The runtime runs FIELD WORKS AND NOTHING ELSE, for BOTH sides: each side raises from its own purse (`economy`), its
   *  own counts, its own sites and its own appended lines; no production lines are built (`start`), and no income, ROE,
   *  triggers, waves, objectives or `checkEnd` run (`step`): `outcome.ts` decides the match. Its own state (side 1's offers,
   *  charges, sites and appended lines) is folded into `economyHash` and carried by the snapshot ONLY under this flag. Absent is
   *  every mission and every other room, byte for byte. A construction constant, not hashed. */
  worksOnly?: boolean;
  /** GH-976: the value of a unit type id, whole numbers, for a `score`'s `per_value_destroyed`. Required by
   *  a `score` objective. A construction constant, not hashed. */
  unitValueOf?: (unitId: string) => number;
  /** GH-18 B2 (the lead, 20 Dec, Q2/Q6): surrender and prisoners are on. The runtime calls `sim.enableSurrender()` at
   *  construction iff this is set. Set by the campaign mission start (the tutorial included), the playtest run path and
   *  the mission harness, and by the tools that claim to copy the campaign's world (`fl_ladder`, `wh_pacing`, `walk_world`,
   *  the tutorial worlds); never by a versus room or Skirmish (`buildMatchWorld`), free play's works runtime or a perf tool
   *  (`income-cost` and the spacing census take it out of the harness's context: `withoutSurrender`).
   *  Refused with `goalsOnly` or `worksOnly`, the two versus runtimes. A construction constant, not hashed here: the sim's
   *  own fold carries it (`surrenderLive`). */
  surrender?: true;
}

/**
 * One income zone as the runtime keeps it (F2; Lane A's A2, C-R14). The runtime's own object,
 * updated in place: `incomeZones` hands these out and never copies them. Only `state` and
 * `cut` reach `economyHash`; the rest is presentation.
 */
export interface ZoneIncome {
  /** The zone's name in the map's zones. */
  readonly zone: string;
  /** x, y, width, height, in tiles. */
  readonly rect: readonly [number, number, number, number];
  readonly ratePerMin: number;
  /** Who stands in it: 0, 1, ZONE_EMPTY (-1) or ZONE_CONTESTED (-2). Every tick. */
  state: ZoneState;
  /** `state` with contested folded into nobody: who it pays. */
  holder: Holder;
  /** What cuts the line from the zone to its holder's rear (D4); null while open, and while
   *  nobody holds the zone or the holder has no rear. Rechecked, not every tick. */
  cut: CutCause;
  /** The tiles from the zone to its holder's rear (D5), indices y * width + x; null when
   *  nobody holds it, the holder has no rear, or there is no wheeled way ('unreachable').
   *  Read-only for a consumer: it is the runtime's cached array, and it is REUSED STORAGE
   *  (replaced or cleared at a recheck, never mutated by a consumer). Copy it to keep it. */
  route: ArrayLike<number> | null;
  /** First and last indices into `route` of the tiles that make the cut (A3, C-R15); null
   *  when not cut or unreachable. REUSED STORAGE: the pair is mutated in place at a recheck,
   *  so copy it if you keep it. */
  cutSpan: readonly [number, number] | null;
  /** What it pays its holder a minute, for display (A4, C-R16): the rate, half of it while
   *  cut (it may end in .5), 0 when empty or contested. Never read by the runtime. */
  readonly paysPerMin: number;
}

/** The supply convoy's line (D2): from `supply_entry` to side 0's rear. `route` is read-only
 *  for a consumer, and `route` and `cutSpan` are reused storage (see `ZoneIncome`): copy to keep. */
export interface ConvoyRoute {
  route: ArrayLike<number> | null;
  cut: CutCause;
  cutSpan: readonly [number, number] | null;
}

/** A `ZoneIncome` with its paying rule. `paysPerMin` is a getter so it is never stored. */
class ZoneIncomeState implements ZoneIncome {
  state: ZoneState = ZONE_EMPTY;
  holder: Holder = -1;
  cut: CutCause = null;
  route: Int32Array | null = null;
  cutSpan: [number, number] | null = null;
  /** The span's storage, reused at every recheck (no allocation). */
  readonly spanStore: [number, number] = [-1, -1];

  constructor(
    readonly zone: string,
    readonly rect: readonly [number, number, number, number],
    readonly ratePerMin: number,
  ) {}

  /** Purse units (1/2400) a tick this zone pays its holder: 2 * rate in full, rate cut. */
  get unitsPerTick(): number {
    if (this.holder < 0) return 0;
    return this.cut !== null ? this.ratePerMin : 2 * this.ratePerMin;
  }

  get paysPerMin(): number {
    return (this.unitsPerTick * TICKS_PER_MINUTE) / PURSE_UNITS;
  }
}

/** GH-3374: a collapse objective's routes, counted. See `MissionRuntime.objectiveList`. */
export interface TunnelTally {
  total: number;
  found: number;
  down: number;
}

export type ObjectiveStatus = 'active' | 'complete' | 'failed';

export type MissionEvent =
  | { kind: 'objective'; tick: number; id: string; status: ObjectiveStatus }
  | { kind: 'trigger'; tick: number; id: string }
  | { kind: 'wave'; tick: number; count: number }
  | { kind: 'roe'; tick: number; penalty: number; reason: string; score: number }
  /**
   * Conduct went UP (GH-707 D6, ruling 3): the player's side rescued an enemy's or a
   * civilian's wounded man -- admitted at an aid post or evacuated. `gain` is what was
   * actually added (the mission's +CONDUCT_GAIN_CAP and the 100 ceiling both bite, and a
   * rescue that would add nothing emits nothing); `score` is the score after it. The app
   * ignores it until P2's feed line.
   */
  | { kind: 'roeGain'; tick: number; gain: number; reason: string; score: number }
  | { kind: 'built'; tick: number; unit: string; side: 0 | 1 }
  /**
   * One civilian got out: reached the evacuation zone and was counted.
   *
   * Emitted for exactly the ids `CivilianFlight.collect` returns, which is the
   * same branch that latches them and clears `alive`, so it is exactly the set
   * of civilians who SURVIVED — never a casualty. It carries the entity id
   * (every other `MissionEvent` id is an AUTHORED string, hence the different
   * field name) because the one thing outside the sim that needs this cannot
   * use anything else: the renderer
   * reads `alive === 0` and cannot otherwise tell a rescue from a killing,
   * so it drew the crawl-and-fade death pose for both. Invariant 4 permits
   * exactly this shape — the runtime already knows the difference and says
   * so on the way out, rather than the renderer inferring it from positions.
   */
  | { kind: 'evacuated'; tick: number; entity: number }
  /**
   * A `remove` trigger took this entity off the board — the enemy's act
   * (an abduction, a narrative capture), never a death and never scored.
   * Mirrors `SimEvent`'s own `removed`, emitted right after
   * `sim.removeFromPlay(id)` returns, and carries what `describeMissionEvent`
   * needs to word it without reaching into sim state: `side` distinguishes a
   * civilian (2) from a player unit (0) for "taken (<n>)" versus "<unit>
   * taken", and `unit` is the type id, the same field `built` already uses.
   */
  | { kind: 'removed'; tick: number; entity: number; side: number; unit: string }
  /**
   * One of the player's own units is dead.
   *
   * Mirrors `removed`'s field shape (`entity`, `side`, `unit`) for the same
   * reason it carries them: the HUD needs to word the line without reaching
   * into sim state, and `SimEvent`'s own `destroyed` carries neither. `side`
   * is always 0 -- it is on the event anyway so the two neighbouring kinds
   * read identically at a call site, and so a future "enemy lost" is a filter
   * rather than a second kind.
   *
   * Emitted for a DEATH, never for a `remove` trigger (that is `removed`
   * above, which is not a death and is never scored) and never for a
   * civilian evacuation (`evacuated`). Unlike the veterancy branch beside it,
   * it is NOT gated on `by >= 0`: a unit killed by nothing in particular --
   * a building collapse, `debugKill` -- is still a unit the player lost.
   */
  | { kind: 'unitLost'; tick: number; entity: number; side: number; unit: string }
  /**
   * The story voice (GDD §11): a `say` on a trigger or objective, fired
   * immediately after the event it annotates so a listener can pair them by
   * position in the same tick's array. Pure translation of mission data —
   * `speaker`/`text` are copied from the JSON verbatim, string-typed for the
   * same reason every other vocabulary field here is: the schema constrains
   * `speaker` to `shai | idit | net | enemy`, this type does not need to.
   */
  | { kind: 'say'; tick: number; speaker: string; text: string }
  /**
   * An income zone's state changed (F2; A1, C-R13): who holds it now, and whether nobody does
   * because both sides stand in it. Fires on change only, empty <-> contested included; a zone
   * that starts empty says nothing. `holder` -1 (lost, or contested) silently clears that zone's
   * `cut` (C-R19): no `corridor` event follows, so a consumer that tracks cuts from events must
   * drop the zone's cut on this event itself.
   */
  | { kind: 'zoneHolder'; tick: number; zone: string; holder: Holder; contested: boolean }
  /**
   * What cuts a supply line changed (F2, D4): `zone` names the income zone whose line it is,
   * null for the convoy (D2). `cut` null means the line is open again. On change only. It is
   * not sent when a zone's cut is cleared because the zone lost its holder: that is the
   * `zoneHolder` event with holder -1 (C-R19).
   */
  | { kind: 'corridor'; tick: number; zone: string | null; cut: CutCause }
  /**
   * Why intel moved this tick, for the HUD's feed. Intel is earned by doing
   * (F1, G3 Q1): the first identification of an enemy, and an objective's
   * completion. `at` is the integer tile the feed line names (#428: a feed line
   * says where): the identified enemy's tile, the objective's zone centre (or,
   * for a zoneless objective, the tile of the first living player unit), the
   * tile the paying unit stands on for `highGround`. `ref` is the enemy entity id, the objective id
   * or the rise index.
   */
  | {
      kind: 'intelEarned';
      tick: number;
      amount: number;
      cause: 'identified' | 'objective' | 'highGround';
      ref: number | string;
      at: { x: number; y: number };
    }
  /**
   * A field work (#277) changed state, for the feed. `site` is the sim's site row (-1 for a
   * refusal, which never had one); `builder` is the lead builder of a `started`, else -1;
   * `refund` is whole logistics given back (a `refused` or `cancelled`), else 0.
   */
  | {
      kind: 'works';
      tick: number;
      phase: 'started' | 'complete' | 'destroyed' | 'cancelled' | 'refused';
      typeId: string;
      site: number;
      builder: number;
      refund: number;
      /** Why a `refused` was refused (the sim's own answer), else absent. */
      reason?: PlacementRefusal | 'no_site_slot' | 'no_builder' | 'no_structure_slot';
      /** The side the work is (versus field works, `ctx.worksOnly`): each seat hears its own. Absent everywhere else,
       *  where every work is side 0's. */
      side?: 0 | 1;
    }
  | {
      kind: 'missionEnd';
      tick: number;
      result: 'victory' | 'defeat';
      roeRating: number;
      survivors: string[];
      /** The produced carry-over, filtered to mission.ledger.produces. The
       *  app merges this into the campaign ledger on victory. */
      ledger: LedgerData;
    };

/** Every `MissionEvent` kind, as a value. See `SIM_EVENT_KINDS`. */
export const MISSION_EVENT_KINDS = [
  'objective', 'trigger', 'wave', 'roe', 'roeGain', 'built', 'evacuated', 'removed', 'unitLost', 'say',
  'missionEnd', 'intelEarned', 'zoneHolder', 'corridor', 'works',
] as const satisfies readonly MissionEvent['kind'][];

/** Compile-time proof the list above covers the whole union. See
 *  `SimEventKindsAreExhaustive`. */
type MissingMissionEventKind = Exclude<MissionEvent['kind'], (typeof MISSION_EVENT_KINDS)[number]>;
type AssertNoMissingMissionKind<T extends never> = T;
export type MissionEventKindsAreExhaustive = AssertNoMissingMissionKind<MissingMissionEventKind>;

/** Why a mission was lost, for the app's telemetry. Read-only: computed from
 *  the state `checkEnd` froze, in the order `checkEnd` tests it. */
export type DefeatCause = 'force_destroyed' | 'roe_collapse' | 'withdrawn' | { objective: string };

/** Why a field work is refused (`MissionRuntime.constructReason`), in the order it is checked. */
export type WorksRefusal =
  | 'not_listed'
  | 'none_left'
  | 'no_line_slot'
  | 'locked'
  | 'unaffordable'
  | 'needs_engineers'
  /** GH-73 (B4): blade work (the berm) and no blade unit (the D9) to give it to. */
  | 'needs_blade'
  | 'protected_zone'
  | PlacementRefusal;

/** GH-73 (B3): what a seal anchor stands for, by where the runtime registered it (`registerSealAnchors`; an appended line's
 *  exit is a `line`). The app names the ground a refused run would wall off from it; a `wave` is the enemy's own approach
 *  and is never named. */
export type SealAnchorKind = 'start' | 'wave' | 'supply' | 'objective' | 'line';

/** The reason `buildBlockedReason` returns when the unit is not on the menu of the line asked about
 *  (a production building with `production.roles`). A CODE, not a sentence: the dock words it. */
export const NOT_ON_LINE = 'not_on_line';

/** Folded into `economyHash` ahead of the appended-lines block (GH-277 follow-on): 'FWL1'. */
const APPENDED_LINES_MARK = 0x46574c31;
/** Folded into `economyHash` after every earlier word, and only in a works-only runtime (`ctx.worksOnly`): 'VFW1'. */
const VERSUS_WORKS_MARK = 0x56465731;
/** How many lines a works-only runtime's `start()` builds on either side: none (it skips `buildLines`), so side 1's appended
 *  tail (`appendedAnchors1`) is the whole of `lines[1]`. A constant, so a snapshot restore never reads it off poisoned state. */
export const WORKS_ONLY_AUTHORED_LINES = 0;

/** One row of the dock's "Field works" group (`MissionRuntime.worksOffers`). */
/** `MissionRuntime.worksAt`: what the runtime knows of a field work the player raised. `logistics` and `intel` are what the
 *  structure cost (a run tile's share, GH-73 B2), 0 once it is complete. `run` is set for an unfinished run tile: the run's
 *  tile count, the tiles finished, and whole logistics a cancel of the run gives back now. */
export interface WorksAt {
  typeId: string;
  name: string;
  site: number;
  done: boolean;
  logistics: number;
  intel: number;
  run: { tiles: number; built: number; refund: number } | null;
}

export interface WorksOffer {
  typeId: string;
  name: string;
  max: number;
  left: number;
  logistics: number;
  intel: number;
}

/** Whole units given back for the unbuilt part of a field work: `(cost x (ONE - progress)) >> 16`,
 *  truncated. The one rule the cancel refund and the cancel button's "refund N" both read. */
export function worksRefund(cost: number, progress: number): number {
  return (cost * (ONE - progress)) >> 16;
}

/** What the runtime holds for a field work: the offer, the structure type index it resolved to. */
interface WorksEntry {
  offer: WorksOffer;
  structType: number;
}

/** A request charged and not yet answered by the sim (`constructQueued` / `constructRefused`). */
interface WorksCharge {
  typeId: string;
  structType: number;
  x: number;
  y: number;
  /** The whole charge. For a run (GH-73 B1) that is `len` times the per-tile price, so a tile's share is an exact division
   *  by the run's length, which the sim's site table and its run events carry: the record keeps no shape of its own, so
   *  the runtime snapshot's table, and every shipped mission's runtime schema digest, are unchanged. */
  logistics: number;
  intel: number;
}

const SUPPORTED = new Set([
  'locate', 'eliminate_hvt', 'capture', 'hold_for', 'survive_until', 'destroy_all',
  'evacuate_before', 'raze', 'collapse', 'score', 'escort', 'no_collateral_above',
]);

/** The types that may name a `side` (GH-976): the ones whose evaluation reads it. */
const SIDED = new Set(['capture', 'hold_for', 'raze', 'score']);
/** A score is held in 1/1200ths of a point (a minute of ticks), so `per_min` is units a tick, exactly. */
const SCORE_UNITS = 60 * TICKS_PER_SECOND;
/** GH-1438 E8: a captive more than six tiles from his escort's leader is not held: 6 x 6 tiles^2 in the Q8.8 squared form
 *  the shepherd test uses (36 x 65536 = 2,359,296, inside int32). */
const ABDUCT_RELEASE_SQ = 36 * 65536;
/** GH-1438 E8: each captive is re-ordered to the leader once in this many ticks (half a second), staggered by id. */
const ABDUCT_FOLLOW_TICKS = 10;
/** GH-1438 E8 pacing: the escort halts when a held captive is more than three tiles from its leader (3 x 3 tiles^2,
 *  Q8.8 squared as `ABDUCT_RELEASE_SQ`): half the release radius, so a walking captive is never past 3 tiles plus the
 *  one tick a halt takes to land (0.05 tiles at 0.95 t/s), three tiles inside the six that would let him go. */
const ABDUCT_PACE_WAIT_SQ = 9 * 65536;
/** GH-1438 E8 pacing: ... and walks on once every held captive is within two (2 x 2 tiles^2). A tile of hysteresis:
 *  at the shipped 0.15 t/s gap rate (militia_cell 0.95 over civilians 0.8) that is about 6.7 s of walking a stop. */
const ABDUCT_PACE_GO_SQ = 4 * 65536;
/** GH-1438 E8 pacing: the longest the escort waits for one halt (10 s). A captive who has not closed to two tiles by
 *  then cannot (a shut gate, a crowd, a hobble): the escort walks on, unpaced, for `ABDUCT_PACE_WALK_ON_TICKS`. */
const ABDUCT_PACE_CAP_TICKS = 10 * TICKS_PER_SECOND;
/** GH-1438 E8 pacing: after a wait ran out the escort walks this long (10 s) before it may halt again. Long enough for
 *  the one who cannot follow to fall past six and be let go (from two tiles off, four tiles at any gap rate of 0.4 t/s
 *  or more; a captive who cannot move at all opens it at the escort's own 0.95), short enough that one who CAN follow,
 *  within two when the wait ran out, opens only 1.5 tiles more at the shipped 0.15 t/s and is still held. No deadlock:
 *  at worst the escort walks ten seconds in every twenty. */
const ABDUCT_PACE_WALK_ON_TICKS = 10 * TICKS_PER_SECOND;
/** `abductPace` codes. A positive value is a halt: the tick it was ordered, plus one. A value below `ABDUCT_PACE_OFF`
 *  is a walk-on after a wait ran out: minus (the tick it began, plus three). This one is walking, pacing armed. */
const ABDUCT_PACE_WALK = 0;
/** A later trigger ordered the escort (`commit`, `withdraw_to` or another `abduct` of its group): pacing is over. */
const ABDUCT_PACE_OFF = -2;
/** Score units a unit of destroyed value is worth per point-per-100: `SCORE_UNITS / 100`. */
const SCORE_PER_VALUE = (SCORE_UNITS / 100) | 0;

/** A works type's authored `buildable.unlock` (the unit schema's snake_case gate), as the
 *  `UnlockGate` `unlockReason` reads. Anything that is not an object is no gate. */
function worksUnlock(raw: unknown): UnlockGate | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const g = raw as { roe_rating_min?: number; stars_min?: number; after_mission?: string; price?: number };
  return { roeMin: g.roe_rating_min, starsMin: g.stars_min, afterMission: g.after_mission, price: g.price };
}

/** Purse units per whole logistics: 1/2400ths (see `MissionRuntime.purse`). */
const PURSE_UNITS = 2400;
/** The largest whole-logistics start an Int32 purse in 1/2400ths holds: floor(2^31 - 1 over 2400). */
const MAX_PURSE_START = 894784;
/** Ticks a minute, for the per-minute display reads (A4). */
const TICKS_PER_MINUTE = 60 * TICKS_PER_SECOND;

/** Byte-for-byte equality of two masks of the same map (F2 Task 11). */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** A cut cause as a hash word: open 0, unreachable 1, vent 2, interdicted 3 (C-R17). */
function cutCode(cut: CutCause): number {
  if (cut === null) return 0;
  if (cut === 'unreachable') return 1;
  if (cut === 'vent') return 2;
  return 3;
}

/** Spread for multi-unit placements: 1.25 tiles. */
const SPREAD = 81920;
/** "Danger close": civilians within this of an aimpoint make heavy ordnance
 *  disproportionate (2 tiles, squared, Q16.16). */
const DANGER_CLOSE_SQ = 262144;
/** Weapons at or above this collateral_risk count as heavy ordnance (0.5). */
const HEAVY_COLLATERAL = 32768;
/** Below this collateral_risk a stray does not damage structures (0.3):
 *  rifle fire does not level clinics; shells and bombs do. */
const STRUCTURAL_COLLATERAL = 19661;
/** One structure deduction per zone per this many ticks (10 s): damage to a
 *  protected site is assessed per incident, not per round. */
const ZONE_DEDUCT_COOLDOWN = 200;
/** Is entity `i`'s tile inside the zone rectangle `[x, y, w, h]`? */
function tileInZone(st: Sim['state'], i: number, zone: readonly number[]): boolean {
  const tx = st.posX[i] >> 16;
  const ty = st.posY[i] >> 16;
  return tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3];
}
/** Intel prices, GDD §3. */
const SWEEP_COST = 150;
const STRIKE_COST = 250;

/** The fire-support menu (F1, GH-183) lives in `tuning.ts` since N2 (R-4), so
 *  `sim.ts` can name it; re-exported here so every import site stays as it was. */
export { FIRE_SUPPORT_KINDS, type SupportKind } from './tuning';
/** The one price table, keyed by kind. The sweep and the strike are today's two
 *  constants by reference; the smoke screen (100) and the barrage (120) are the
 *  approved row, smoke at 100 by the lead's ruling of 15 Oct (8/40/30; smoke 100;
 *  docs/campaign/economy/fire-support-numbers.md). */
const SUPPORT_COST: Readonly<Record<SupportKind, number>> = {
  smoke_screen: 100,
  mortar_barrage: 120,
  drone_sweep: SWEEP_COST,
  air_strike: STRIKE_COST,
};
/** `callStrike.profile` for the two new rounds that fire. */
const SUPPORT_PROFILE: Readonly<Record<'smoke_screen' | 'mortar_barrage', number>> = {
  smoke_screen: FS_SMOKE_SCREEN,
  mortar_barrage: FS_MORTAR_BARRAGE,
};

interface ObjectiveState {
  def: ObjectiveJson;
  status: ObjectiveStatus;
  /** Ticks held, for a timed hold; for a `score` (GH-976) the points banked, in 1/1200ths of a point. */
  holdTicks: number;
  /** Why a timed hold is not counting down, if it is not. */
  paused: 'contested' | 'unheld' | null;
  /** GH-976 P2: the sim tick this objective became `complete` on, or -1 while it has not. `outcome.ts` reads it to
   *  decide which side finished a goal FIRST when both finish inside one 20-tick hash window. A snapshot row;
   *  folded into `digest()` only in a goals-only room, so no mission and no annihilation room moves a byte. */
  completeTick: number;
}

interface PatrolState {
  id: number;
  waypoints: [Fx, Fx][];
  idx: number;
}

/** Is a tile inside an `[x, y, w, h]` zone rectangle? Upper bound exclusive.
 *
 *  Exported because three callers must agree: stepRoe's fire branch, its
 *  strike branch, and the app's cursor, which tells the player whether firing
 *  here will cost them. A private copy in any of the three is a chance for the
 *  warning and the penalty to disagree by a tile. */
export function zoneContains(
  zone: readonly number[] | undefined,
  tx: number,
  ty: number
): boolean {
  if (!zone) return false;
  return tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3];
}

/** GH-1360 S3b: the three derived fronts, each from the starting force's authored centroid (design section 3.2). */
export interface StartFrontDerivations {
  /** Toward the centroid of side 1's start placements, buried bodies excluded; null with no such body. */
  enemy: StartFront | null;
  /** Toward the centroid of the primary objectives' zone centres; null with no zoned primary. */
  objectives: StartFront | null;
  /** Toward the map centre. */
  centre: StartFront;
  /** The first of the three that exists: the runtime's fallback for a mission with no `start_front`. */
  chosen: StartFront;
}

/** Floored mean of Fx values, summed in Fx and floored once (the P1c lesson). */
function fxMean(sum: number, n: number): number {
  return (sum - (sum % n)) / n;
}

/**
 * GH-1360 S3b: the fronts a mission's starting force would face if it declared no `start_front`. `force` is the force's
 * bodies at their authored positions. Pure: integer and Q16.16 only. Exported so `tools/src/start_layout.test.ts` can
 * list the missions whose three derivations disagree (the ones a `mission-author` reviews).
 */
export function startFrontDerivations(
  mission: MissionJson,
  ctx: Pick<MissionContext, 'markers' | 'zones'>,
  width: number,
  height: number,
  force: readonly (readonly [Fx, Fx])[],
): StartFrontDerivations {
  let fsx = 0;
  let fsy = 0;
  for (const [x, y] of force) {
    fsx += x;
    fsy += y;
  }
  const n = force.length;
  const cx = n > 0 ? fxMean(fsx, n) : fx.fromInt(width) / 2;
  const cy = n > 0 ? fxMean(fsy, n) : fx.fromInt(height) / 2;
  // Side 1's bodies where `spawnPlacement` puts them: the base, then SPREAD east and south per body.
  let esx = 0;
  let esy = 0;
  let en = 0;
  for (const p of mission.enemy?.garrison ?? []) {
    if (p.in_tunnel !== undefined) continue;
    let bx: Fx;
    let by: Fx;
    if (p.marker !== undefined) {
      const m = ctx.markers[p.marker];
      if (m === undefined) continue;
      bx = fx.add(fx.fromInt(m[0]), HALF);
      by = fx.add(fx.fromInt(m[1]), HALF);
    } else if (p.at !== undefined) {
      bx = fx.from(p.at[0]);
      by = fx.from(p.at[1]);
    } else continue;
    for (let k = 0; k < p.count; k++) {
      esx += fx.add(bx, (k % 3) * SPREAD);
      esy += fx.add(by, ((k - (k % 3)) / 3) * SPREAD);
      en++;
    }
  }
  const enemy = en > 0 ? frontToward(cx, cy, fxMean(esx, en), fxMean(esy, en)) : null;
  let zsx = 0;
  let zsy = 0;
  let zn = 0;
  for (const o of mission.objectives) {
    if (!o.primary) continue;
    const name = o.type === 'escort' ? o.zone : o.type === 'capture' || o.type === 'hold_for' || o.type === 'raze' || o.type === 'collapse' || o.type === 'evacuate_before' ? o.target : undefined;
    const z = name !== undefined ? ctx.zones[name] : undefined;
    if (z === undefined) continue;
    zsx += fx.fromInt(z[0]) + z[2] * HALF;
    zsy += fx.fromInt(z[1]) + z[3] * HALF;
    zn++;
  }
  const objectives = zn > 0 ? frontToward(cx, cy, fxMean(zsx, zn), fxMean(zsy, zn)) : null;
  const centre = frontToward(cx, cy, width * HALF, height * HALF);
  return { enemy, objectives, centre, chosen: enemy ?? objectives ?? centre };
}

/** Which of `stepObjectives`' three passes an objective runs in (GH-1439): 1 for an escort that waits on other objectives, 2 for a
 *  `no_collateral_above`, 0 for everything else. A function of the definition alone. */
function objectivePass(d: ObjectiveJson): 0 | 1 | 2 {
  if (d.type === 'no_collateral_above') return 2;
  return d.type === 'escort' && d.until !== undefined ? 1 : 0;
}

export class MissionRuntime {
  private readonly sim: Sim;
  private readonly mission: MissionJson;
  private readonly ctx: MissionContext;

  private readonly objectives: ObjectiveState[] = [];
  private readonly groups = new Map<string, number[]>();
  private readonly tags = new Map<string, number[]>();
  private readonly patrols: PatrolState[] = [];
  private readonly playerIds: number[] = [];
  /** Snapshot of `playerIds` taken at the end of `start()`, once every
   *  `starting_force` placement has spawned and before any reinforcement,
   *  production, or trigger-spawned unit can join `playerIds`. Credits'
   *  "brought home" term (ruling R4) prices only the force the player deployed
   *  with -- a unit built from logistics mid-mission must not be a second lever
   *  on the same payout, so it is deliberately excluded from both `startingCount`
   *  and `startingHome`. */
  private startingIds: readonly number[] = [];
  private readonly enemyIds: number[] = [];
  /**
   * The enemy force that was on the ground when the player arrived.
   *
   * `casualties_pct` needs this and `enemyIds` will not do, because `enemyIds`
   * grows with every wave and trigger spawn: a trigger authored against a
   * starting garrison of five silently re-based itself on eight the moment
   * reinforcements landed, so the percentage the author wrote was not the
   * percentage that fired. Both halves of the fraction are scoped to this list,
   * so the reading is "n% of the force that was here when you arrived is down"
   * — a number an author can count off the mission file, and one reinforcements
   * cannot move in either direction.
   *
   * `enemyIds` keeps growing, and `destroy_all` still reads it: "destroy all
   * enemies" genuinely should include everyone who turns up later.
   */
  private readonly enemyAtStart: number[] = [];
  private readonly civIds: number[] = [];
  /** The flight-and-count rule, shared with the sandbox (`./civilians`).
   *  Owns both latches: who has broken for the refuge, and who reached it.
   *  Built in the constructor: whether it shepherds depends on the mission. */
  private readonly civFlight: CivilianFlight;
  private readonly zoneDeductedAt = new Map<string, number>();
  /** Objective id -> the structure indices its zone held at mission start.
   *
   *  Snapshotted, not rescanned. `structureAt` returns -1 once a structure is
   *  dead and `destroyStructure` clears `blocked` on its tiles, so a per-tick
   *  rescan would find fewer structures each time one fell and would report
   *  "all zero are destroyed" the moment the last one dropped -- the right
   *  answer for the wrong reason, and a silent completion at t=0 for a zone
   *  that never held anything. Sorted, because an insertion-ordered array whose
   *  order depends on a scan is a latent determinism question. */
  private readonly razeTargets = new Map<string, readonly number[]>();
  /** Every structure index any `raze` objective names (the union of
   *  razeTargets). Levelling one is the order, not collateral, so `stepRoe`
   *  charges nothing for it -- before 2026-10-07 Wadi Halam V billed its own
   *  primary at 19 Conduct. Keyed on the objective's DEFINITION, not its
   *  status: the last target falls while the objective is still `active`
   *  (stepRoe runs before stepObjectives), and a raze whose deadline has
   *  passed still names a military target, not a civilian one. */
  private readonly razeExempt = new Set<number>();
  /** Entity ids of the bodies the starting force fielded from a placement that is on loan
   *  (`ctx.loaned`, D5), then the bodies a `reinforce` trigger fields from a loaned placement
   *  (`ctx.loanedReinforce`, GH-801). Filled in `start()` and as such a trigger fires; read by
   *  `isOnLoan` and the L-1 skip; nothing per tick. */
  private readonly onLoan = new Set<number>();
  /** Objective id -> the route indices whose mouths its zone held at mission
   *  start. Mirrors razeTargets, though for a different reason: ctx.tunnels
   *  is static so a rescan could not shrink, but snapshotting at start() is
   *  what makes a mis-wired route set throw at load rather than read as
   *  "already down" on the first evaluation, and it keeps the per-tick work
   *  an index walk instead of a zone test. */
  private readonly collapseTargets = new Map<string, readonly number[]>();
  private roeScoreValue = 100;
  private roeFailed = false;
  /** GH-707 ruling 3: Conduct actually added this mission by rescuing enemy and civilian
   *  wounded, at most CONDUCT_GAIN_CAP. Folded into `digest()` only when non-zero, so a
   *  mission without wound content keeps RUNTIME_DIGEST_PIN. */
  private roeGainTotal = 0;
  /** Wounded entity ids a rescue has already been judged for: one man pays at most once
   *  (an admission and the later discharge-as-evacuated are the same rescue). Grows only
   *  with wound content; derived from the same events the gain total is, so not hashed. */
  private readonly roeGainJudged = new Set<number>();
  /** GH-707 (the lead, 22 Oct): enemy wounded a player round was aimed at while down. Only
   *  their death by player fire costs Conduct; a splash kill beside a legitimate target does
   *  not. Grows only with wound content; derived from sim events, so not hashed. */
  private readonly aimedAtWounded = new Set<number>();
  /** GH-18 (the lead, 20 Dec, Q3): prisoners a player round was AIMED at after they gave up. Only their death by player
   *  fire costs Conduct (`CONDUCT_KILL_PRISONER`); splash beside a legitimate target does not, and a round fired in the
   *  tick he surrendered was aimed at a combatant. Grows only with surrender on; derived from sim events, so not hashed. */
  private readonly aimedAtPrisoner = new Set<number>();
  /** Survivors that came back a stripe more veteran this mission; set in checkEnd. */
  private promotedValue = 0;
  /** The logistics purse, per side, in 1/2400ths of a logistics. Integer on purpose:
   *  income from a base rate plus (F2) several zones, each possibly halved, is a sum
   *  whose float rounding depends on the order of addition, and that is a desync the
   *  day the economy is locked in step. At 20 Hz a full source adds 2 * rate units a
   *  tick and a halved one adds rate, both exact for every integer per-minute rate
   *  (rate / 1200 logistics a tick = 2 * rate / 2400). Side 0 earns and spends;
   *  side 1's slot exists and stays 0 until a later task gives it a source. */
  private readonly purse = new Int32Array(2);
  /** Per side, whole logistics earned so far (base and zones), and the zones' share of it
   *  (C-R8, for Task 9's banking report). Kept in purse units; read floored. Derived from
   *  the hashed purse effects, so not hashed itself. */
  private readonly earnedUnits = new Int32Array(2);
  private readonly zoneEarnedUnits = new Int32Array(2);
  // --- held ground (F2 Task 7) -------------------------------------------------
  /** The mission's income zones, in authored order (A2). Built in the constructor. */
  private readonly incomeZoneList: ZoneIncomeState[] = [];
  /** The convoy (D2): live only with `supply_corridor: true` AND a `supply_entry`. */
  private readonly convoy: ConvoyRoute | null;
  private readonly convoySpanStore: [number, number] = [-1, -1];
  private readonly convoyEntry: { x: number; y: number } | null;
  /** True until the first step, which computes every route. Later rechecks are decided per
   *  step in `stepIncome` (the cadence, a structure's death, a change of holder). */
  private corridorsDirty = true;
  /** The runtime's own vehicle-domain flow fields, one per goal tile, created once and
   *  recomputed in place only when the terrain they were computed over changed (`stamp`
   *  against `terrainVersion`; F2 Task 11). Never `Sim.fieldFor`: that is private, pooled,
   *  and writes sim state. */
  private readonly corridorFields = new Map<number, { field: FlowField; stamp: number }>();
  // --- what a route is a function of (F2 Task 11) ------------------------------------
  // A route is a pure function of the vehicle mask, the elevation, the road mask (static), and
  // its two ends; a rear is a function of the production anchor and the foot mask its exit is
  // read from. So the runtime keeps a copy of all three masks, compares them byte for byte at
  // every recheck, and bumps `terrainVersion` only when one differs. Fields, starts, rears and
  // routes are keyed on that version and their ends: the same inputs give the same answer,
  // so a recheck with nothing changed reuses them. `corridorCut` still runs at every recheck.
  /** 0 until the first recheck; bumped whenever a copied mask differs from the sim's. */
  private terrainVersion = 0;
  private readonly seenVehicle: Uint8Array;
  private readonly seenBlocked: Uint8Array;
  private readonly seenElevation: Uint8Array;
  /** Per side: the rear tile, whether it has one, and the anchor and version it was read at. */
  private readonly rearX = new Int32Array(2);
  private readonly rearY = new Int32Array(2);
  private readonly rearOk = new Uint8Array(2);
  private readonly rearAnchor = new Int32Array(2).fill(-2);
  private readonly rearVersion = new Int32Array(2).fill(-1);
  /** Per zone: its start tile index (-1 none open) and the version it was read at. */
  private readonly zoneFrom: Int32Array;
  private readonly zoneFromVersion: Int32Array;
  /** Per zone and holder side (index 2 * zone + side): the route, and its key
   *  (version, from, rear x, rear y) at 4 * that index. */
  private readonly zoneRoutes: (Int32Array | null)[];
  private readonly zoneRouteKey: Int32Array;
  /** The convoy's route and its key (version, rear x, rear y). */
  private convoyRouteCache: Int32Array | null = null;
  private readonly convoyRouteKey = new Int32Array(3).fill(-1);
  /** Tunnel vents, Q16.16 (x, y) pairs, read once per route: they are fixed by `addTunnel`.
   *  `ventAt` hands out `ventOut`, refilled per call, so a recheck allocates no tuple. */
  private ventXY = new Int32Array(0);
  private ventsKnown = 0;
  private readonly ventOut: [number, number] = [0, 0];
  /** Per tile, a bit for every income zone covering it (`zoneTileMask`), the rects in authored
   *  order, and the per-zone states `zoneStates` fills each tick: zone state in one pass. */
  private readonly zoneTiles: Uint32Array;
  private readonly zoneRects: (readonly [number, number, number, number])[] = [];
  private readonly zoneStateOut: Int32Array;
  /** The read-only slice of the sim that `zoneStates` and `corridorCut` read. Built once. */
  private readonly holdView: HoldView & VentView;
  private readonly routeSource: RouteSource;
  private readonly cutSpan = new Int32Array(2);
  /** Scratch for routes: reused tile objects (no allocation at a recheck beyond the route). */
  private readonly fromTile = { x: 0, y: 0 };
  private readonly rearTile = { x: 0, y: 0 };
  /** Side 0's per-minute income, for the HUD (A4): refilled by its getter, never allocated. */
  private readonly incomeRead: { base: number; zones: number; halvedBy: CutCause } = {
    base: 0,
    zones: 0,
    halvedBy: null,
  };
  private intelValue = 0;
  // --- field works (#277) -------------------------------------------------------
  // Runtime-only and NOT in economyHash/digest (D1): a mission with no `field_works`
  // never touches any of it, and the purse it moves is hashed through `logisticsOf`.
  /** The offers, resolved once against the sim's structure types; null until first read. */
  private worksList: WorksEntry[] | null = null;
  /** The `offer` of each entry, in the same order: what `worksOffers` hands out. */
  private worksOfferList: WorksOffer[] = [];
  /** Requests charged and awaiting the sim's answer, oldest first. */
  private readonly worksPending: WorksCharge[] = [];
  /** Site row -> what was paid for it, for the cancel refund. Gone once the site is. */
  private readonly worksSites = new Map<number, WorksCharge>();
  /** Structure index -> its works type and site, from the stake; `done` once complete. */
  private readonly worksStructures = new Map<number, { typeId: string; site: number; done: boolean }>();
  // Side 1's half of the works path (versus field works, `ctx.worksOnly`). Side 0's is the fields above, untouched, so a
  // mission's bytes cannot move; these stay empty unless the flag is on, and the snapshot carries them only then.
  /** Side 1's offers, index for index with `worksList` (its own `left`); built with it. [] unless `ctx.worksOnly`. */
  private readonly worksOfferList1: WorksOffer[] = [];
  /** Side 1's requests charged and awaiting the sim's answer, oldest first. */
  private readonly worksPending1: WorksCharge[] = [];
  /** Side 1's site row -> what was paid for it. */
  private readonly worksSites1 = new Map<number, WorksCharge>();
  /** GH-277 follow-on: the structure index of each line `appendLine` added to side 0 when a production
   *  work completed, in the order added. Those lines are the TAIL of `lines[0]`, so no index a command
   *  carries ever shifts. State: the snapshot carries it and `economyHash` folds it, only when non-empty. */
  private readonly appendedAnchors: number[] = [];
  /** `appendedAnchors` for side 1 (versus field works, `ctx.worksOnly`): the tail of `lines[1]`. Empty unless the flag is on. */
  private readonly appendedAnchors1: number[] = [];
  /** How many side-0 lines `start()` built (`buildLines`): where the appended tail begins. Config: set once,
   *  never written after. The snapshot restore reads it, not `appendedAnchors.length`, to find the tail. */
  private authoredLines0 = 0;
  /** The production lines, one per camp per side, in structure index order (D6, LD6 ask 6).
   *  A dead camp's line keeps its index for the mission: indices commands carry never shift.
   *  Built in `start()`; side 0 with no camp gets one `player_start` line (D2). */
  private readonly lines: [ProductionLine[], ProductionLine[]] = [[], []];
  /** F4 Task 9 (D8): side 1's menu as priced line items (built once at `start()`), and per side-1
   *  line the menu index it bought last. `enemyLast` is state nothing else records (a finished
   *  item leaves no trace of which index was bought, and a refused ask moves it too), so
   *  `economyHash` folds it, only when the menu is non-empty. Empty when the mission has no
   *  `enemy.production`. */
  private enemyMenu: LineItem[] = [];
  private readonly enemyLast: number[] = [];
  /** The cheapest menu item's logistics: below it `stepEnemyBuy` has nothing to ask. */
  private enemyMinCost = 0;
  /** Scratch for `firstRefusal`: did the population check speak? Not state; never hashed. */
  private refusedByPopulation = false;
  private readonly identified = new Set<number>();
  /** Tags marked by a previous mission, read from the incoming ledger. */
  private readonly marked: Set<string>;
  /** Tags whose units were identified *this* mission, for the outgoing ledger. */
  private readonly markedThisMission = new Set<string>();
  private readonly kills = new Map<number, number>();
  /** GH-707 P2: per squad entity, men who fell wounded / who rejoined after treatment this mission.
   *  Service-record counts only: not hashed, read by `checkEnd` alone. */
  private readonly woundedIn = new Map<number, number>();
  private readonly rescuedBack = new Map<number, number>();
  private readonly woundParentOf = new Map<number, number>();
  /** Player entities that contributed to a completed objective this mission (spec §4.8):
   *  kill credit, held a zone at a hold/capture completion, alive at a survive completion,
   *  identified a unit a locate needed, or found a route a collapse brought down. The
   *  stripe reads this, not the kill map alone. */
  private readonly contributed = new Set<number>();
  /** Every enemy whose FIRST side-0 identification has been settled (D3). An enemy
   *  first revealed with no observer (`observer: -1`: a sweep's reveal, a pre-marked
   *  carry-over spawn) is settled UNPAID and never pays later, even when a real
   *  observer sees it afterwards (C-R5). Runtime-only; folded into `economyHash`. */
  private readonly paidIdentified = new Set<number>();
  /** `intelEarned` events owed to the HUD from outside `step` (a forced
   *  `completeObjective`), drained into the next step's output. */
  private readonly pendingIntelEvents: MissionEvent[] = [];
  // --- high ground (F1 Task 5, D4) -------------------------------------------
  // Runtime-only, all folded into `economyHash` (F-R2). The rise tables are
  // built once, at the end of the structure raising in `start()` rather than in
  // the constructor: a mission's own buildings block tiles, and the median and
  // the 4-connected components must be read from the map as it will be played.
  // Every array below is allocated there (or here, for the per-entity one), never
  // per tick.
  /** Tile -> rise id, -1 where the tile is not on a rise. Empty until `start()`. */
  private riseOf: Int16Array = new Int16Array(0);
  /** Number of rises; 0 on a flat map, where the whole pass is skipped. */
  private riseCount = 0;
  /** Consecutive ticks a qualifying uncontested unit has stood on each rise. */
  private riseHold: Int32Array = new Int32Array(0);
  /** 1 once a rise has paid: once per rise per mission. */
  private risePaid: Uint8Array = new Uint8Array(0);
  /** Scratch, per rise per tick: the first qualifying unit's id + 1, 0 for none. */
  private riseHolder: Int32Array = new Int32Array(0);
  /** Per player entity: the rise it stood on when first seen (-1 = none, -2 =
   *  not seen yet). Cleared to -1 the first time a qualifying unit is seen
   *  anywhere else, which is when a rise starts to pay it (D4, ruled 6 Oct). */
  private readonly spawnRise: Int16Array;
  /** Which player entity identified each enemy entity, from `contact.observer`. */
  private readonly identifiedBy = new Map<number, number>();
  /** Which player entity found each route, from the route event's observer. */
  private readonly routeFoundBy = new Map<number, number>();
  private readonly rosterPool: LedgerRosterEntry[];
  /** Which pool entry each fielded entity was drawn from, so its name and record can
   *  travel through this mission and back out. Fresh spawns have no entry. */
  private readonly entityRoster = new Map<number, LedgerRosterEntry>();
  private readonly firedTriggers: boolean[] = [];
  private readonly spawnedWaves: boolean[] = [];
  private firstContact = false;
  private ended = false;
  /** Objectives completed from outside since the last step(), so their
   *  events are emitted on the tick the completion takes effect. */
  private readonly externallyCompleted: string[] = [];
  private resultValue: 'ongoing' | 'victory' | 'defeat' = 'ongoing';
  /** #540: set by `checkEnd` when the time limit was the ONLY reason the mission was lost. */
  private withdrawnValue = false;
  /** GH-1438 E8 pacing: per trigger, an `abduct`'s escort state (`ABDUCT_PACE_WALK`, `ABDUCT_PACE_OFF`, a halt or a
   *  walk-on, each with its tick). 0 for every other trigger, and never written for one. `stepAbductPace`. */
  private readonly abductPace: number[] = [];
  /** GH-298 (officers S7): the officer's entity id, or empty. Set once, in `start()`. He is in `playerIds` like any unit
   *  of the player's; this list is what keeps him out of the score, the wipe and the roster. */
  private readonly officerIds: number[] = [];
  /** GH-298 (officers S6): priority calls made this mission. The first `PRIORITY_FREE_CALLS` cost nothing. */
  private priorityCalls = 0;
  /** GH-298 (officers S6): the sim tick the next priority call may be made on. */
  private priorityReadyTick = 0;
  /** GH-3374: the counted collapse routes side 0 has identified at least once. Written by `step` alone and read by the
   *  `objectiveList` count alone: no rule reads it, and neither `digest()` nor the sim hash folds it. A mid-mission
   *  save carries it as an ordinary `state` row. */
  private readonly tunnelsSeen = new Set<number>();

  constructor(sim: Sim, mission: MissionJson, ctx: MissionContext) {
    this.sim = sim;
    this.mission = mission;
    this.ctx = ctx;
    // A mission with no `evacuate_before` has nothing for shepherding to
    // satisfy, so its families move only under fire (GH-279 ruling b).
    this.civFlight = new CivilianFlight({ shepherd: missionShepherds(mission.objectives) });
    if (ctx.worksOnly === true && ctx.goalsOnly === true) throw new Error(`mission ${mission.id}: a runtime is works-only or goals-only, not both`);
    if (ctx.surrender === true) {
      if (ctx.worksOnly === true || ctx.goalsOnly === true) {
        throw new Error(`mission ${mission.id}: surrender is never on in a versus runtime (goals-only or works-only)`);
      }
      sim.enableSurrender();
    }
    for (const def of mission.objectives) {
      if (!SUPPORTED.has(def.type)) {
        throw new Error(
          `mission ${mission.id}: objective type "${def.type}" is not supported by the runtime yet`
        );
      }
      // E3: `group` belongs to evacuate_before alone, like `hostages`; an empty scope would count nobody and never complete.
      if (def.group !== undefined) {
        if (def.type !== 'evacuate_before') {
          throw new Error(`mission ${mission.id}: objective "${def.id}" is a ${def.type}, which takes no group (only evacuate_before does)`);
        }
        const names = typeof def.group === 'string' ? [def.group] : def.group;
        if (names.length === 0 || names.some((n) => typeof n !== 'string' || n.length === 0)) {
          throw new Error(`mission ${mission.id}: evacuate_before "${def.id}" needs a group of one or more non-empty names`);
        }
      }
      if (def.counts_rescued !== undefined && def.type !== 'evacuate_before') {
        throw new Error(`mission ${mission.id}: objective "${def.id}" is a ${def.type}, which takes no counts_rescued (only evacuate_before does)`);
      }
      if (def.threshold !== undefined && def.type !== 'no_collateral_above') {
        throw new Error(`mission ${mission.id}: objective "${def.id}" is a ${def.type}, which takes no threshold (only no_collateral_above does)`);
      }
      if (def.type === 'no_collateral_above') {
        // A ceiling on the SAME score the HUD shows (`roeScoreValue`), so it needs that score to move, a ceiling that
        // can be crossed, and something else to win: it completes with the primaries, and with none it would complete
        // on the first tick.
        if (def.threshold === undefined || !Number.isInteger(def.threshold) || def.threshold < 0 || def.threshold > 100) {
          throw new Error(`mission ${mission.id}: no_collateral_above "${def.id}" needs a whole threshold from 0 to 100, not ${String(def.threshold)}`);
        }
        if (mission.roe?.enabled === false) {
          throw new Error(`mission ${mission.id}: no_collateral_above "${def.id}" reads the ROE score, which this mission switches off`);
        }
        // Another CEILING does not count: ceilings complete on the other primaries, so two of them would wait on each other.
        if (!mission.objectives.some((x) => x.primary && x.type !== 'no_collateral_above')) {
          throw new Error(`mission ${mission.id}: no_collateral_above "${def.id}" needs another primary objective (not a ceiling) to complete alongside`);
        }
      }
      if (def.zone !== undefined && def.type !== 'escort') {
        throw new Error(`mission ${mission.id}: objective "${def.id}" is a ${def.type}, which takes no zone (only escort does)`);
      }
      // GH-1439: `fail_after_losses` and `until` belong to escort alone, like `zone`. The tagged-unit total (R3) and the
      // protect-in-place rule (R7) need the bodies and are checked in `start()`.
      if (def.fail_after_losses !== undefined && def.type !== 'escort') {
        throw new Error(`mission ${mission.id}: objective "${def.id}" is a ${def.type}, which takes no fail_after_losses (only escort does)`);
      }
      if (def.until !== undefined && def.type !== 'escort') {
        throw new Error(`mission ${mission.id}: objective "${def.id}" is a ${def.type}, which takes no until (only escort does)`);
      }
      if (def.fail_after_losses !== undefined && (!Number.isInteger(def.fail_after_losses) || def.fail_after_losses < 1)) {
        throw new Error(`mission ${mission.id}: escort "${def.id}" needs a whole fail_after_losses of at least 1, not ${String(def.fail_after_losses)}`);
      }
      if (def.until !== undefined) {
        if (!Array.isArray(def.until) || def.until.length === 0 || new Set(def.until).size !== def.until.length) {
          throw new Error(`mission ${mission.id}: escort "${def.id}" needs an until of one or more distinct objective ids`);
        }
        for (const u of def.until) {
          if (u === def.id) throw new Error(`mission ${mission.id}: escort "${def.id}" until names itself`);
          const waits = mission.objectives.find((x) => x.id === u);
          if (waits === undefined) throw new Error(`mission ${mission.id}: escort "${def.id}" until names unknown objective "${String(u)}"`);
          if (!waits.primary) throw new Error(`mission ${mission.id}: escort "${def.id}" until waits on a secondary ("${u}"), which could fail and leave the escort active for ever`);
          if (waits.type === 'escort' || waits.type === 'no_collateral_above' || waits.type === 'score') {
            throw new Error(`mission ${mission.id}: escort "${def.id}" until waits on a type that waits on it ("${u}" is ${waits.type === 'escort' ? 'an' : 'a'} ${waits.type})`);
          }
        }
      }
      // GH-3189: an escort's `seconds` is a deadline on the work it waits through. With no `until` there is no such work (the
      // escort completes on arrival and never waits), so it is refused, as validate_objectives.mjs refuses it.
      if (def.type === 'escort' && def.seconds !== undefined) {
        if (def.until === undefined) throw new Error(`mission ${mission.id}: escort "${def.id}" takes seconds only with an until`);
        if (!Number.isInteger(def.seconds) || def.seconds < 1) {
          throw new Error(`mission ${mission.id}: escort "${def.id}" needs a whole seconds of at least 1, not ${String(def.seconds)}`);
        }
      }
      if (def.side !== undefined) {
        if (!SIDED.has(def.type)) {
          throw new Error(`mission ${mission.id}: objective "${def.id}" is a ${def.type}, which takes no side`);
        }
        if (def.side !== 0 && def.side !== 1) {
          throw new Error(`mission ${mission.id}: objective "${def.id}" has side ${def.side}, expected 0 or 1`);
        }
      }
      if (def.type === 'score') {
        // A score has nowhere to be read but a goals-only room: elsewhere the income pass would pay purses for
        // its zones and `checkEnd` would end the mission on it. Refuse it rather than half-run it.
        if (ctx.goalsOnly !== true) throw new Error(`mission ${mission.id}: score "${def.id}" needs a goalsOnly context`);
        const sc = def.score;
        if (sc === undefined || def.side === undefined || ctx.unitValueOf === undefined) {
          throw new Error(`mission ${mission.id}: score "${def.id}" needs a side, a score block and ctx.unitValueOf`);
        }
        const whole = (n: number): boolean => Number.isInteger(n) && n >= 0;
        if (!whole(sc.per_value_destroyed) || !Number.isInteger(sc.target) || sc.target < 1 || sc.zones.some((z) => !whole(z.per_min))) {
          throw new Error(`mission ${mission.id}: score "${def.id}" wants whole numbers: per_min and per_value_destroyed at least 0, target at least 1`);
        }
      }
      this.objectives.push({ def, status: 'active', holdTicks: 0, paused: null, completeTick: -1 });
    }
    this.firedTriggers = new Array(mission.triggers?.length ?? 0).fill(false);
    this.abductPace = new Array(mission.triggers?.length ?? 0).fill(ABDUCT_PACE_WALK);
    this.spawnedWaves = new Array(mission.enemy?.waves?.length ?? 0).fill(false);
    this.rosterPool = [...(ctx.ledger?.['roster.surviving_units'] ?? [])];
    // What recon marked last mission. A tag in here spawns pre-revealed and gives up
    // its ambush; everything else spawns exactly as authored.
    this.marked = new Set(ctx.ledger?.['intel.marked_positions'] ?? []);
    const eco = ctx.economy;
    for (const side of [0, 1] as const) {
      const start =
        eco !== undefined
          ? eco.logisticsStart[side]
          : side === 0
            ? (mission.resources?.logistics_start ?? 0)
            : (mission.enemy?.production?.logistics_start ?? 0);
      if (start > MAX_PURSE_START) {
        throw new Error(
          `mission ${mission.id}: economy.logisticsStart[${side}] ${start} is above ${MAX_PURSE_START}, the largest start an Int32 purse in 1/2400ths holds`,
        );
      }
      this.purse[side] = start * PURSE_UNITS;
    }
    this.intelValue = mission.resources?.intel_start ?? 0;
    this.spawnRise = new Int16Array(sim.capacity).fill(-2);

    // Held ground (F2). Unknown names are load-time wiring faults, like an unknown marker.
    if (ctx.roadMask !== undefined && ctx.roadMask.length !== sim.width * sim.height) {
      throw new Error(
        `mission ${mission.id}: roadMask has ${ctx.roadMask.length} cells, the map has ${sim.width * sim.height} (${sim.width} x ${sim.height})`,
      );
    }
    for (const z of mission.resources?.income_zones ?? []) {
      const r = ctx.zones[z.zone];
      if (r === undefined || r.length !== 4) {
        throw new Error(`mission ${mission.id}: unknown income zone "${z.zone}"`);
      }
      this.incomeZoneList.push(new ZoneIncomeState(z.zone, [r[0], r[1], r[2], r[3]], z.rate_per_min));
    }
    // GH-976: a score's zones are read through the same zone states income uses, so they join the list
    // (a zone already there is shared). Rate 0: they pay no purse, which `goalsOnly` never accrues anyway.
    for (const def of mission.objectives) {
      for (const z of def.score?.zones ?? []) {
        if (this.incomeZoneList.some((e) => e.zone === z.zone)) continue;
        const r = ctx.zones[z.zone];
        if (r === undefined || r.length !== 4) {
          throw new Error(`mission ${mission.id}: score "${def.id}" names unknown zone "${z.zone}"`);
        }
        this.incomeZoneList.push(new ZoneIncomeState(z.zone, [r[0], r[1], r[2], r[3]], 0));
      }
    }
    const zoneCount = this.incomeZoneList.length;
    if (zoneCount > MAX_INCOME_ZONES) {
      throw new Error(`mission ${mission.id}: ${zoneCount} income zones, at most ${MAX_INCOME_ZONES} are supported`);
    }
    for (const z of this.incomeZoneList) this.zoneRects.push(z.rect);
    this.zoneTiles = zoneCount > 0 ? zoneTileMask(sim.width, sim.height, this.zoneRects) : new Uint32Array(0);
    this.zoneStateOut = new Int32Array(zoneCount);
    this.zoneFrom = new Int32Array(zoneCount).fill(-1);
    this.zoneFromVersion = new Int32Array(zoneCount).fill(-1);
    this.zoneRoutes = new Array<Int32Array | null>(2 * zoneCount).fill(null);
    this.zoneRouteKey = new Int32Array(8 * zoneCount).fill(-1);
    const entryName = mission.resources?.supply_entry;
    let entry: { x: number; y: number } | null = null;
    if (entryName !== undefined) {
      const m = ctx.markers[entryName];
      if (m === undefined) throw new Error(`mission ${mission.id}: unknown supply_entry "${entryName}"`);
      entry = { x: m[0] | 0, y: m[1] | 0 };
    }
    const live = mission.resources?.supply_corridor === true && entry !== null;
    this.convoyEntry = live ? entry : null;
    this.convoy = live ? { route: null, cut: null, cutSpan: null } : null;
    const cells = zoneCount > 0 || live ? sim.width * sim.height : 0;
    this.seenVehicle = new Uint8Array(cells);
    this.seenBlocked = new Uint8Array(cells);
    this.seenElevation = new Uint8Array(cells);

    const st = sim.state;
    this.holdView = {
      get entityCount() {
        return sim.entityCount;
      },
      alive: st.alive,
      side: st.side,
      posX: st.posX,
      posY: st.posY,
      tunnelIn: st.tunnelIn,
      isAir: (i: number) => sim.unitTypes[st.typeIdx[i]].isAir,
      // GH-18: a prisoner contests no income zone and no production line either (`outOfFight` = down or a prisoner).
      isDown: (i: number) => sim.outOfFight(i),
      width: sim.width,
      get tunnelCount() {
        return sim.tunnelCount;
      },
      tnAlive: sim.tnAlive,
      tnVentOpen: sim.tnVentOpen,
      tnDigger: sim.tnDigger,
      // Read at a recheck only, and only for a vent that is open and stocked by the enemy. From
      // the runtime's copy (`syncVents`), into one reused pair: no tuple a call.
      ventAt: (r: number): readonly [number, number] => {
        this.ventOut[0] = this.ventXY[2 * r];
        this.ventOut[1] = this.ventXY[2 * r + 1];
        return this.ventOut;
      },
    };
    const fields = this.corridorFields;
    // The masks are read through the sim at every call: `blockedVehicle` stops aliasing
    // `blocked` at the first boulder, and terrain is laid after this constructor runs.
    this.routeSource = {
      width: sim.width,
      height: sim.height,
      get vehicleMask() {
        return sim.blockedVehicle;
      },
      roadMask: ctx.roadMask ?? null,
      fieldFor: (gx: number, gy: number): FlowField => {
        const key = gy * sim.width + gx;
        let e = fields.get(key);
        if (e === undefined) {
          e = { field: new FlowField(sim.width, sim.height), stamp: -1 };
          fields.set(key, e);
        }
        if (e.stamp !== this.terrainVersion) {
          e.field.compute(sim.blockedVehicle, sim.elevation, gx, gy);
          e.stamp = this.terrainVersion;
        }
        return e.field;
      },
    };
  }

  /** Spendable logistics, floored for display. */
  get logistics(): number {
    return this.logisticsOf(0);
  }

  /** One side's spendable logistics, floored to whole logistics. */
  logisticsOf(side: 0 | 1): number {
    return (this.purse[side] / PURSE_UNITS) | 0;
  }

  /** Whole logistics one side has earned this mission, base and zones (C-R8). Read-only. */
  logisticsEarned(side: 0 | 1): number {
    return (this.earnedUnits[side] / PURSE_UNITS) | 0;
  }

  /** The zones' share of `logisticsEarned`, whole logistics (C-R8). Read-only. */
  zoneLogisticsEarned(side: 0 | 1): number {
    return (this.zoneEarnedUnits[side] / PURSE_UNITS) | 0;
  }

  /** The mission's income zones in authored order (A2, C-R14): the runtime's own objects.
   *  `route` and `cutSpan` are reused storage, mutated in place at a recheck: copy to keep.
   *  A zone losing its holder clears its `cut` with a `zoneHolder` event (holder -1) and no
   *  `corridor` event (C-R19). */
  get incomeZones(): readonly Readonly<ZoneIncome>[] {
    return this.incomeZoneList;
  }

  /** The supply convoy's line (A2, C-R14), or null when the mission has none (no
   *  `supply_corridor: true` with a `supply_entry`). The runtime's own object: `route` and
   *  `cutSpan` are reused storage, mutated in place at a recheck (copy to keep). */
  get convoyRoute(): Readonly<ConvoyRoute> | null {
    return this.convoy;
  }

  /**
   * Side 0's income a minute, for the HUD (A4, C-R16): the base (halved while the convoy is
   * cut), the zones side 0 holds, and what halves the base, if anything. Computed for display
   * from the integer per-tick units; the numbers may end in .5 and are never read back. One
   * object, refilled per read.
   */
  get incomePerMin(): Readonly<{ base: number; zones: number; halvedBy: CutCause }> {
    const read = this.incomeRead;
    read.base = (this.baseUnitsPerTick(0) * TICKS_PER_MINUTE) / PURSE_UNITS;
    let zones = 0;
    const list = this.incomeZoneList;
    for (let k = 0; k < list.length; k++) if (list[k].holder === 0) zones += list[k].unitsPerTick;
    read.zones = (zones * TICKS_PER_MINUTE) / PURSE_UNITS;
    read.halvedBy = this.convoy !== null ? this.convoy.cut : null;
    return read;
  }

  /** Purse units a tick the base rate pays `side`: 2 * rate, rate while side 0's live convoy is
   *  cut (C-R17: the halving is side 0's only). Rate source: `ctx.economy`, else side 0's
   *  `resources` and 0 for side 1. */
  private baseUnitsPerTick(side: 0 | 1): number {
    const eco = this.ctx.economy;
    const rate =
      eco !== undefined
        ? eco.logisticsRatePerMin[side]
        : side === 0
          ? (this.mission.resources?.logistics_rate_per_min ?? 0)
          : (this.mission.enemy?.production?.logistics_rate_per_min ?? 0);
    if (rate <= 0) return 0;
    return side === 0 && this.convoy !== null && this.convoy.cut !== null ? rate : 2 * rate;
  }

  get intel(): number {
    return this.intelValue - (this.intelValue % 1);
  }

  /** A 32-bit hash over every piece of runtime economy state: the floored purse
   *  (logistics, intel), the production lines, and, from F2/F4 on, the zone owners and
   *  production lines. Uses the sim's own hashWord, so the two hashes compose.
   *
   *  Read-only, and integer-only on purpose: the purse is an exact integer
   *  accumulator (1/2400ths), and only side 0's floored whole logistics is hashed,
   *  so every word folded in is an int32.
   *  The production lines (F4 Task 6) follow the intel, in line order, side 0's then side 1's:
   *  see `foldLines`.
   *  Then (F1 Task 3, F-R3) the settled first identifications: their count, then
   *  their entity ids ascending. Last (F3 Task 4): both sides' population and
   *  both caps, null as -1. */
  economyHash(): number {
    let h = HASH_SEED;
    h = hashWord(h, this.logisticsOf(0));
    h = hashWord(h, this.intelValue | 0);
    // F4 Task 6 (GH-183, G3 Q3): the production lines replace the interim R-F4-8 fold, in place.
    h = this.foldLines(h);
    // F1 Task 3 (F-R3): the settled first identifications, size then ids ascending.
    h = hashWord(h, this.paidIdentified.size);
    const settled = [...this.paidIdentified].sort((a, b) => a - b);
    for (const id of settled) h = hashWord(h, id);
    // F1 Task 5 (F-R2): the high-ground state. A loop over `count` with NO length
    // word, so a flat map (count 0, and no unit ever records a rise) adds nothing
    // and ECONOMY_PIN does not move. Per rise: the hold counter and the paid flag;
    // then, per player entity that has a spawn rise recorded, its id and that rise.
    for (let r = 0; r < this.riseCount; r++) {
      h = hashWord(h, this.riseHold[r]);
      h = hashWord(h, this.risePaid[r]);
    }
    for (let i = 0; i < this.playerIds.length; i++) {
      const id = this.playerIds[i];
      if (this.spawnRise[id] < 0) continue;
      h = hashWord(h, id);
      h = hashWord(h, this.spawnRise[id]);
    }
    // F3 Task 4 (GH-183, G3 Q4): population is economy state. Appended LAST, after
    // every earlier fold, so F1's order is untouched and the new words sit at the
    // tail. Both sides' population (integers: sums of `UnitType.population`, queued
    // builds included for side 0), then both caps as int32 with null (uncapped) as
    // -1, a value no real cap can equal (caps are integers >= 1).
    h = hashWord(h, this.population(0));
    h = hashWord(h, this.population(1));
    const cap0 = this.popCap(0);
    const cap1 = this.popCap(1);
    h = hashWord(h, cap0 === null ? -1 : cap0 | 0);
    h = hashWord(h, cap1 === null ? -1 : cap1 | 0);
    // F2 Task 7 (GH-183, G3 Q2, C-R17): held ground. Appended after every earlier word.
    // Side 1's floored purse (zones pay it, D6); per income zone in authored order its state
    // (ZoneState, contested -2 apart from empty -1) and its cut code; then the convoy's cut
    // code, -1 when the mission has no convoy. Routes and spans are presentation: not hashed.
    h = hashWord(h, this.logisticsOf(1));
    for (const z of this.incomeZoneList) {
      h = hashWord(h, z.state);
      h = hashWord(h, cutCode(z.cut));
    }
    h = hashWord(h, this.convoy === null ? -1 : cutCode(this.convoy.cut));
    // F4 Task 9 fix (review): the side-1 buyer's round-robin index per line. Only with a menu, so
    // every mission without `enemy.production` (and every pinned fixture) adds nothing.
    if (this.enemyMenu.length > 0) for (let k = 0; k < this.enemyLast.length; k++) h = hashWord(h, this.enemyLast[k]);
    // GH-277 follow-on: the lines a completed production work opened. Appended after EVERY earlier word and
    // folded only when there is one, so a world that never completed such a work hashes as it always did.
    // Marker, count, then each appended line's structure type index (the line's anchor, queue and rally are
    // already folded by `foldLines`).
    if (this.appendedAnchors.length > 0) {
      h = hashWord(h, APPENDED_LINES_MARK);
      h = hashWord(h, this.appendedAnchors.length);
      for (let k = 0; k < this.appendedAnchors.length; k++) h = hashWord(h, this.sim.structures.typeIdx[this.appendedAnchors[k]]);
    }
    // Versus field works (`ctx.worksOnly`): appended after EVERY earlier word, and only under the flag, so no mission and no
    // other room moves. Marker; each side's count left of every offer, side 0's then side 1's (side 1's purse is already
    // folded above); then side 1's appended lines as side 0's are (count, each anchor's structure type).
    if (this.worksBothSides) {
      h = hashWord(h, VERSUS_WORKS_MARK);
      // Built in `start()` under the flag, so this read builds nothing.
      const list = this.worksList ?? [];
      for (let i = 0; i < list.length; i++) h = hashWord(h, list[i].offer.left);
      for (let i = 0; i < this.worksOfferList1.length; i++) h = hashWord(h, this.worksOfferList1[i].left);
      h = hashWord(h, this.appendedAnchors1.length);
      for (let k = 0; k < this.appendedAnchors1.length; k++) h = hashWord(h, this.sim.structures.typeIdx[this.appendedAnchors1[k]]);
    }
    return h >>> 0;
  }

  /** The network hash of everything the runtime decides that the sim does not
   *  hold (spec §7.1): `economyHash()` first -- the purse, the production lines and rally
   *  points, the side-1 buyer's index, the
   *  settled identifications, high ground, population and caps, F2's zones and
   *  corridors -- then, in this order: each objective in authored order (status
   *  code, holdTicks -- a `score`'s points in 1/1200ths, GH-976 -- paused code); each trigger's fired latch; each wave's
   *  spawned latch; the ROE score (floored) and its failed latch; the civilian
   *  latches (fled, evacuated: size then ids ascending). Integer-only, composed
   *  with the sim's own `hashWord`. Read-only.
   *
   *  Status codes: active 0, complete 1, failed 2. Paused codes: null 0,
   *  unheld 1, contested 2. Every fold has a twin in `runtime-digest.test.ts`
   *  that isolates it (R-5).
   *
   *  Not folded (R-5), each a choice:
   *  - `ended`, `resultValue` and `withdrawnValue` are derived from folded state
   *    and the tick;
   *  - `firstContact`, `kills`, `contributed`, `identifiedBy`, `routeFoundBy`,
   *    `markedThisMission`, `entityRoster` and `promotedValue` feed only the
   *    outgoing ledger and veterancy at the end, or show up later in folded
   *    state (a `first_contact` trigger fires);
   *  - `tunnelsSeen` (GH-3374) feeds only the objective line's count;
   *  - `woundedIn`, `rescuedBack` and `woundParentOf` (GH-707 P2) feed only the outgoing roster
   *    entry's service-record counts;
   *  - `zoneDeductedAt` is a cooldown whose effect is the ROE score;
   *  - `patrols[].idx` acts only through the orders it queues into the sim,
   *    which `sim.hash()` covers;
   *  - `identified` acts only through a `locate` objective's status and
   *    `paidIdentified`, both folded;
   *  - `earnedUnits` and `zoneEarnedUnits` are debrief/ledger reads; the purse
   *    they feed is folded through `economyHash()`;
   *  - the per-step buffers `externallyCompleted` and `pendingIntelEvents` are
   *    drained within the step;
   *  - `onLoan` is a pure function of `ctx`, `firedTriggers` (folded) and spawn ids (sim-hashed),
   *    read only by presentation and the end ledger; `razeExempt` is fixed at `start()`;
   *  - the rear, zone-route, convoy-route and vent caches are derived from map
   *    data;
   *  - `enemyMenu` and `enemyMinCost` are fixed at `start()`, `ctx.economy` is a
   *    construction constant, and `refusedByPopulation` is scratch.
   *
   *  Folded for ONE kind of runtime only: an abduct's pacing word (GH-1438) and the fielded officer's id (GH-298).
   *  N3 adds folds for whatever its versus rules read. */
  digest(): number {
    let h = hashWord(HASH_SEED, this.economyHash() | 0);
    for (let i = 0; i < this.objectives.length; i++) {
      const o = this.objectives[i];
      h = hashWord(h, o.status === 'active' ? 0 : o.status === 'complete' ? 1 : 2);
      h = hashWord(h, o.holdTicks | 0);
      h = hashWord(h, o.paused === null ? 0 : o.paused === 'unheld' ? 1 : 2);
      // GH-976 P2: the completion tick decides a points race, so it is folded -- in a mode room ONLY, which keeps
      // every mission and every annihilation room's digest, and so its hash, byte-identical.
      if (this.ctx.goalsOnly === true) h = hashWord(h, o.completeTick | 0);
    }
    for (let i = 0; i < this.firedTriggers.length; i++) h = hashWord(h, this.firedTriggers[i] ? 1 : 0);
    // GH-1438 E8: an abduct's pacing state decides when its escort halts and walks on. Folded for an abduct trigger
    // only, so a mission without one (every shipped mission) folds nothing and its digest is byte-identical.
    const trig = this.mission.triggers ?? [];
    for (let i = 0; i < this.abductPace.length; i++) if (trig[i].do.kind === 'abduct') h = hashWord(h, this.abductPace[i] | 0);
    for (let i = 0; i < this.spawnedWaves.length; i++) h = hashWord(h, this.spawnedWaves[i] ? 1 : 0);
    // Floored: every deduction is an integer today, and `| 0` floors the
    // non-negative score (it is clamped at 0) without Math.
    h = hashWord(h, this.roeScoreValue | 0);
    h = hashWord(h, this.roeFailed ? 1 : 0);
    // GH-707: only when a rescue has paid, so a mission with no wound content folds nothing.
    if (this.roeGainTotal !== 0) h = hashWord(h, this.roeGainTotal);
    h = this.civFlight.digestInto(h);
    // GH-298 (officers S7): only with an officer in the slot, so every mission without one keeps its digest.
    if (this.hasOfficer()) {
      h = hashWord(h, this.officerIds.length);
      for (const id of this.officerIds) h = hashWord(h, id);
      // S6: only once a call was made, so an officer who never made one folds what S7 folded.
      if (this.priorityCalls !== 0) h = hashWord(hashWord(h, this.priorityCalls), this.priorityReadyTick);
    }
    return h >>> 0;
  }

  /** Field production: spend logistics/intel, deploy at player_start after
   *  the build time. Returns false when unaffordable or unknown. */
  /**
   * Why this unit cannot be built, or null when it can. Campaign gates only:
   * affordability changes tick to tick and is shown as a price, but a locked
   * unit needs to say what would unlock it (GDD §6).
   */
  /**
   * The living structure this side produces from, or -1. A camp is the only
   * structure type that declares `produces_for`; everything else in the
   * catalogue is neutral terrain, so this scan finds at most a handful.
   *
   * First one wins. With several camps the player keeps producing until the
   * last falls, which is the behaviour "losing the camp loses production"
   * asks for — losing *a* camp must not.
   */
  private productionAnchor(side: number): number {
    for (let s = 0; s < this.sim.structureCount; s++) {
      if (this.sim.structures.alive[s] === 0) continue;
      if (this.sim.structureProducesFor(s) === side) return s;
    }
    return -1;
  }

  /** True while a line's camp stands (a `player_start` line, anchor -1, never falls). A line is also
   *  never alive over a structure still under construction (progress below ONE): `appendLine` opens a
   *  line only on completion, and this holds the same rule at the read. */
  private lineAlive(line: ProductionLine): boolean {
    return line.anchor < 0 || (this.sim.structures.alive[line.anchor] === 1 && this.sim.structures.progress[line.anchor] === ONE);
  }

  /** GH-277 follow-on: does `line` build a unit of `role`? Only a production work's line can say no
   *  (its type's `production.roles`); a camp's and `player_start`'s lines build the whole menu. */
  private lineTakes(line: ProductionLine, role: string | undefined): boolean {
    if (line.anchor < 0) return true;
    const roles = this.sim.structureTypes[this.sim.structures.typeIdx[line.anchor]].production?.roles ?? null;
    return roles === null || (role !== undefined && roles.includes(role));
  }

  /** The build ticks of an item of `base` ticks on `line`: unchanged unless the line's work scales its
   *  build time (`production.build_time_mult`), then `ceil(base x mult)`, whole ticks. */
  private lineBuildTicks(line: ProductionLine, base: number): number {
    if (line.anchor < 0) return base;
    const mult = this.sim.structureTypes[this.sim.structures.typeIdx[line.anchor]].production?.buildMult ?? ONE;
    return mult === ONE ? base : (base * mult + (ONE - 1)) >> 16;
  }

  /** GH-277 follow-on: open a production line at the tail of side 0's lines, anchored to the completed
   *  structure `s`. Idempotent per structure. Returns whether a line was added. Throws at the cap: `worksReason` counts the
   *  slot of every work in flight (`no_line_slot`), so a completing work always has one, and silence here would hide a wiring fault. */
  private appendLine(s: number, side: 0 | 1 = 0): boolean {
    const anchors = side === 0 ? this.appendedAnchors : this.appendedAnchors1;
    if (anchors.includes(s)) return false;
    if (this.lines[side].length >= MAX_PRODUCTION_LINES) {
      throw new Error(`mission ${this.mission.id}: a production work completed with side ${side} already at ${MAX_PRODUCTION_LINES} lines`);
    }
    this.lines[side].push({ side, anchor: s, queue: [], current: null, ticksLeft: 0, rally: null });
    anchors.push(s);
    // GH-73 (B1): the new line's exit is a seal anchor from now on (design §2.3). The sim keeps the anchor table as state,
    // so a snapshot restore carries it and `restoreAppendedLines` need not register it again.
    const [ex, ey] = this.sim.structureExit(s);
    this.sim.addSealAnchor(ex >> 16, ey >> 16);
    return true;
  }

  /** Snapshot restore (`runtime-snapshot.ts`): make side 0's tail lines exactly those of `anchors`, empty, and (versus field
   *  works, `ctx.worksOnly`) side 1's those of `anchors1`. Called by the restore's apply step, before the line records are
   *  merged in place. */
  restoreAppendedLines(anchors: readonly number[], anchors1: readonly number[] = []): void {
    this.lines[0].length = this.authoredLines0;
    this.appendedAnchors.length = 0;
    for (const a of anchors) {
      this.lines[0].push({ side: 0, anchor: a, queue: [], current: null, ticksLeft: 0, rally: null });
      this.appendedAnchors.push(a);
    }
    if (!this.worksBothSides) return;
    this.lines[1].length = WORKS_ONLY_AUTHORED_LINES;
    this.appendedAnchors1.length = 0;
    for (const a of anchors1) {
      this.lines[1].push({ side: 1, anchor: a, queue: [], current: null, ticksLeft: 0, rally: null });
      this.appendedAnchors1.push(a);
    }
  }


  /** D1: a side `1 - line.side` ground unit on the surface within the contest radius of the exit. */
  private lineIsContested(line: ProductionLine): boolean {
    let ex: Fx;
    let ey: Fx;
    if (line.anchor >= 0) {
      const e = this.sim.structureExit(line.anchor);
      ex = e[0];
      ey = e[1];
    } else {
      const ps = this.mission.map.player_start;
      if (ps === undefined || ps.length < 2) return false;
      ex = fx.from(ps[0]);
      ey = fx.from(ps[1]);
    }
    return lineContested(this.holdView, ex, ey, line.side);
  }

  /** The living line `line` of `side`, or null: out of range, not an integer, or its camp is dead. */
  private livingLine(side: 0 | 1, line: number | undefined): ProductionLine | null {
    if (line === undefined || !Number.isInteger(line) || line < 0) return null;
    const l = this.lines[side][line];
    return l !== undefined && this.lineAlive(l) ? l : null;
  }

  /** The living line of `side` holding the fewest items (current counts), ties to the lowest index (D6).
   *  With `byRole`, only lines that build a unit of `role` (GH-277 follow-on); without, every living line. */
  private shortestLine(side: 0 | 1, byRole = false, role?: string): ProductionLine | null {
    let best: ProductionLine | null = null;
    let bestN = 0;
    for (const l of this.lines[side]) {
      if (!this.lineAlive(l)) continue;
      if (byRole && !this.lineTakes(l, role)) continue;
      const n = l.queue.length + (l.current === null ? 0 : 1);
      if (best === null || n < bestN) {
        best = l;
        bestN = n;
      }
    }
    return best;
  }

  /**
   * Why a build is refused, or null. The ONE walk of the checks, in their order:
   * no catalogue entry, the unlock gate, intel (side 1 has none), the camp, the population
   * cap, and last the queue bound (R-F4-4). `buildBlockedReason` and `popCapped` both read it,
   * so the order they report cannot drift. `refusedByPopulation` is set to whether the cap was
   * the check that spoke; a field rather than a returned pair so a per-frame dock query
   * allocates nothing.
   */
  private firstRefusal(unitId: string, side: 0 | 1, line?: number): string | null {
    this.refusedByPopulation = false;
    const info = this.ctx.unitInfo?.(unitId, side);
    if (!info) return 'not available in the field';
    const unlock = unlockReason(info.unlock as UnlockGate | undefined, this.ctx.ledger);
    if (unlock !== null) return unlock;
    // LD6 ask 2: intel is side 0's, so a side-1 item that costs any is not on its menu.
    if (side === 1 && (info.intel ?? 0) > 0) return 'not available in the field';
    // Where would it deploy? A line of the side's own: a camp (mission structure or map-grid
    // `c` tile) or, for side 0 with no camp at all, `player_start`. The clause reads the LINES,
    // not the mission JSON, so it agrees with `requestBuild` (which needs a living line):
    // a side with no living line is refused, "destroyed" if it ever had a camp line, else
    // "no field camp". Side 1 never falls back to `player_start` (LD6 ask 3), and keeps ONE
    // string whether it never had a camp or its camp died (task-3 brief).
    if (this.shortestLine(side) === null) {
      const lines = this.lines[side];
      for (let i = 0; side === 0 && i < lines.length; i++) {
        if (lines[i].anchor >= 0) return 'field camp destroyed — no production';
      }
      return 'no field camp — production needs one standing';
    }
    // GH-277 follow-on: the menu of a production work's line. After the camp (a side with no line at all is
    // refused above) and BEFORE the cap, so a tile pinned to a line that cannot build the unit reads "not on
    // this line" and not "population full". Named: that line; unnamed: some living line must take it.
    if (line !== undefined) {
      const named = this.livingLine(side, line);
      if (named !== null && !this.lineTakes(named, info.role)) return NOT_ON_LINE;
    } else if (this.shortestLine(side, true, info.role) === null) {
      return NOT_ON_LINE;
    }
    // So the gate and the camp speak first. A unit that takes no population (a drone) is never
    // refused here, even by a side already over its cap (D3).
    const cap = this.popCap(side);
    if (cap !== null && info.population > 0) {
      const used = this.population(side);
      if (used + info.population > cap) {
        this.refusedByPopulation = true;
        return `population cap reached (${used}/${cap})`;
      }
    }
    // The sim has a fixed number of lifetime entity ids (wounded men use them too, GH-761). A
    // build queued with none left would be refused at deploy anyway; refuse it up front, with a reason.
    if (this.sim.entityCount >= this.sim.capacity) return 'no room on the field (entity limit reached)';
    // Last (R-F4-4): a line holds one in progress and MAX_LINE_QUEUE waiting. Named: that line;
    // unnamed: every living line of the side.
    const named = this.livingLine(side, line);
    if (line !== undefined) {
      if (named !== null && named.queue.length >= MAX_LINE_QUEUE) return `production queue full (${MAX_LINE_QUEUE})`;
    } else {
      let any = false;
      let room = false;
      for (const l of this.lines[side]) {
        if (!this.lineAlive(l) || !this.lineTakes(l, info.role)) continue;
        any = true;
        if (l.queue.length < MAX_LINE_QUEUE) room = true;
      }
      if (any && !room) return `production queue full (${MAX_LINE_QUEUE})`;
    }
    return null;
  }

  buildBlockedReason(unitId: string, side: 0 | 1 = 0): string | null {
    return this.firstRefusal(unitId, side);
  }

  /** GH-277 follow-on: the same walk with a line NAMED, for a dock tile pinned to that line. A unit the line
   *  does not build reads `NOT_ON_LINE`. A separate method, not a third parameter of `buildBlockedReason`:
   *  that one's second parameter is the side, and a line index passed there would read as one. */
  buildBlockedReasonOn(unitId: string, line: number, side: 0 | 1 = 0): string | null {
    return this.firstRefusal(unitId, side, line);
  }

  /**
   * True only when the population cap is the FIRST thing refusing this build, in
   * `buildBlockedReason`'s own order: a locked unit or a fallen camp reads false
   * (that reason speaks first), so a dock can tell "full" from "locked". No observable state change
   * (writes only an unhashed scratch flag).
   */
  popCapped(unitId: string, side: 0 | 1 = 0): boolean {
    return this.firstRefusal(unitId, side) !== null && this.refusedByPopulation;
  }

  /** What a side's population cap is, or null when uncapped. `ctx.popCaps` overrides
   *  the mission's `resources.pop_cap`, which only side 0 has. */
  popCap(side: 0 | 1): number | null {
    const caps = this.ctx.popCaps;
    if (caps !== undefined) return caps[side];
    return side === 0 ? this.mission.resources?.pop_cap ?? null : null;
  }

  /** True when `id` is a body the starting force fielded from a placement that is on loan
   *  (`MissionContext.loaned`, D5), or a body a `reinforce` trigger fielded from one
   *  (`MissionContext.loanedReinforce`, GH-801). Recorded as the body spawns; a wave or
   *  `spawn` unit, a `from_ledger` draw and an enemy are never on loan. A loaned carrier's authored `passengers` are not
   *  on loan either: they are separate placements, judged by their own types. */
  isOnLoan(id: number): boolean {
    return this.onLoan.has(id);
  }

  /**
   * What a side takes of its cap: every living unit whose sim side is `side`, however it
   * got there and whatever it is doing (D1: garrisoned, carried and buried all count; a
   * civilian is side 2 and counts for nobody), plus the items on that side's living lines,
   * in progress or waiting (D2, one reservation pool per side). An item leaves its line in
   * the same `step` that spawns its unit, so it is counted once on every tick: as a
   * reservation, then as a body. One pass over the ids; no allocation.
   */
  population(side: 0 | 1): number {
    let used = 0;
    const st = this.sim.state;
    for (let i = 0; i < this.sim.entityCount; i++) {
      if (st.alive[i] !== 1 || st.side[i] !== side) continue;
      used += this.sim.unitTypes[st.typeIdx[i]].population;
    }
    const lines = this.lines[side];
    for (let li = 0; li < lines.length; li++) {
      const l = lines[li];
      if (!this.lineAlive(l)) continue;
      if (l.current !== null) used += l.current.population;
      for (let k = 0; k < l.queue.length; k++) used += l.queue[k].population;
    }
    return used;
  }

  /** A side's population for the HUD; null when uncapped (the HUD hides). */
  populationView(side: 0 | 1 = 0): { used: number; cap: number } | null {
    const cap = this.popCap(side);
    return cap === null ? null : { used: this.population(side), cap };
  }

  /** What a satellite sweep and a precision strike cost, for the HUD. */
  get sweepCost(): number {
    return SUPPORT_COST.drone_sweep;
  }
  get strikeCost(): number {
    return SUPPORT_COST.air_strike;
  }

  /** What one fire-support call costs, in intel. A method, unlike the two
   *  getters above, which the app reads as properties (F-R10). */
  supportCost(kind: SupportKind): number {
    // An unknown kind (an untyped caller) must not read as free or as undefined:
    // positive infinity is unaffordable by construction, and the sim does not throw.
    if (!FIRE_SUPPORT_KINDS.includes(kind)) return Number.POSITIVE_INFINITY;
    return SUPPORT_COST[kind];
  }

  /**
   * True when `requestSupport(kind, ...)` would accept now (N2, D3). No state
   * change: the click-time pre-check the dock and the armed support click read
   * before they dispatch a `support` command, which the runtime re-checks when it
   * runs (`applyQueued`). The point plays no part in the decision.
   */
  canSupport(kind: SupportKind): boolean {
    // A kind outside the menu (a JS or untyped caller) has no price: refuse before
    // the affordability test, where `intel < undefined` is false and would pass.
    if (!FIRE_SUPPORT_KINDS.includes(kind)) return false;
    if (this.ended || this.intelValue < SUPPORT_COST[kind]) return false;
    // The sweep names no caller; the three that fire need a living surface one.
    return kind === 'drone_sweep' || this.surfaceCaller() !== -1;
  }

  /** The first living player unit above ground, or -1: who owns a fire-support
   *  call's ROE bill (see `requestSupport`). */
  private surfaceCaller(): number {
    const caller = this.playerIds.find(
      (id) => this.sim.state.alive[id] === 1 && this.sim.state.tunnelIn[id] < 0,
    );
    return caller === undefined ? -1 : caller;
  }

  /**
   * The fire-support menu's one entry (F1, GH-183). Not ended, affordable, and
   * for the three that fire, a living SURFACE caller who owns the ROE bill: a
   * buried unit can neither observe the round nor own its bill, and drawing
   * scatter from its RNG stream would consume a stream the containment rule
   * says is idle down there. The drone sweep names no caller (today's sweep).
   * Refusal charges nothing. None of these commands names a unit, so no
   * player focus is touched (F-R6).
   */
  requestSupport(kind: SupportKind, x: Fx, y: Fx): boolean {
    // The one decision, shared with `canSupport` (N2, D3), so the pre-check and
    // the outcome cannot drift.
    if (!this.canSupport(kind)) return false;
    const cost = SUPPORT_COST[kind];
    if (kind === 'drone_sweep') {
      this.intelValue -= cost;
      this.sim.queueCommand({ kind: 'reveal', side: 0, x, y });
      return true;
    }
    const caller = this.surfaceCaller();
    // Belt and braces: the predicate already refused a callerless strike, but
    // the executor never queues one from -1 even if the two ever drift.
    if (caller === -1) return false;
    this.intelValue -= cost;
    if (kind === 'air_strike') {
      // No `profile`: absent is the air strike, and the command stays as it was.
      this.sim.queueCommand({ kind: 'callStrike', caller, x, y });
    } else {
      this.sim.queueCommand({ kind: 'callStrike', caller, x, y, profile: SUPPORT_PROFILE[kind] });
    }
    return true;
  }

  /** GH-298 (officers S6): the officer in the slot whose type carries the priority call, or -1. Dead or alive: whether he can
   *  call is `Sim.canObserve`'s to say. */
  private priorityCaller(): number {
    const id = this.officerIds.find((o) => this.sim.unitTypes[this.sim.state.typeIdx[o]].priorityCaller);
    return id === undefined ? -1 : id;
  }

  /** GH-298 (officers S6): what the next priority call costs, in intel: nothing for the first, an air strike's price after. */
  get priorityCallCost(): number {
    return this.priorityCalls < PRIORITY_FREE_CALLS ? 0 : SUPPORT_COST.air_strike;
  }

  /** GH-298 (officers S6): ticks until the next priority call may be made, 0 when it may. */
  get priorityCallCooldown(): number {
    const left = this.priorityReadyTick - this.sim.tickCount;
    return left > 0 ? left : 0;
  }

  /**
   * GH-298 (officers S6): true when `requestPriorityCall(x, y)` would accept now. No state change. Unlike `canSupport`, the
   * point decides: he calls only onto ground he can see (`Sim.canObserve`, which a dead, buried or pinned man fails).
   */
  canPriorityCall(x: Fx, y: Fx): boolean {
    // The sim would drop the strike in a set-up (`SETUP_REFUSED_KINDS`), so the call is refused before it is paid for.
    if (this.ended || this.sim.setupActive || this.priorityCallCooldown > 0 || this.intelValue < this.priorityCallCost) return false;
    const caller = this.priorityCaller();
    return caller !== -1 && this.sim.canObserve(caller, x, y);
  }

  /**
   * GH-298 (officers S6): the fires officer calls a strike on a point he can see, at half an air strike's scatter. He is the
   * caller, so he owns its ROE bill and his stream draws its scatter. A refusal charges nothing and starts no cooldown. A
   * call is spent once it is accepted, even if he dies before the sim applies it, as an air strike's intel is.
   */
  requestPriorityCall(x: Fx, y: Fx): boolean {
    if (!this.canPriorityCall(x, y)) return false;
    this.intelValue -= this.priorityCallCost;
    this.priorityCalls++;
    this.priorityReadyTick = this.sim.tickCount + PRIORITY_CALL_COOLDOWN_TICKS;
    this.sim.queueCommand({ kind: 'callStrike', caller: this.priorityCaller(), x, y, profile: FS_PRIORITY_CALL });
    return true;
  }

  /**
   * Buy certainty: everything hostile around a point becomes identified.
   * Intel is the scarce resource, so this is the recon you did not have time
   * to do yourself (GDD §3).
   */
  requestSweep(x: Fx, y: Fx): boolean {
    return this.requestSupport('drone_sweep', x, y);
  }

  /**
   * Call a precision strike. Attributed to a living caller so ROE charges
   * the consequences to the player who ordered it — a strike beside a
   * civilian block is meant to be a decision, not a reflex.
   */
  requestStrike(x: Fx, y: Fx): boolean {
    return this.requestSupport('air_strike', x, y);
  }

  /**
   * True when `requestBuild(unitId, line, side)` would accept now (N2, D3). No state change
   * beyond `buildBlockedReason`'s own unhashed scratch flag. `requestBuild` asks this same
   * predicate first, so the click-time pre-check and the outcome cannot drift.
   */
  canBuild(unitId: string, line?: number, side: 0 | 1 = 0): boolean {
    if (this.ended) return false;
    const info = this.ctx.unitInfo?.(unitId, side);
    if (!info) return false;
    // A line the caller names must exist and have its camp standing.
    if (line !== undefined && this.livingLine(side, line) === null) return false;
    if (this.firstRefusal(unitId, side, line) !== null) return false;
    return (
      this.purse[side] >= info.logistics * PURSE_UNITS &&
      (side === 1 || this.intelValue >= (info.intel ?? 0))
    );
  }

  /**
   * Run the commands the sim set aside (N2, F4: build, support, priorityCall, cancelBuild,
   * setRally, clearRally; field works: raiseWorks, cancelWorks), in queue order, through
   * `requestBuild`, `requestSupport`, `requestPriorityCall`, `requestConstruct`, `requestCancelWorks` and the line
   * methods exactly as a direct call would. Call BEFORE `sim.tick()`: anything still set aside when the tick
   * starts is discarded (R-3). A command for a side no human holds is refused
   * (`Sim.isHumanHeld`: side 0 always; side 1 in a room both seats hold, N3 Task 4),
   * and so is any side outside 0 and 1. The four production kinds run on the
   * command's own side; `support` and `priorityCall` have no side parameter (they act for side 0), so each
   * refuses any other side outright (LD5: fire support stays off in versus).
   * `raiseWorks` and `cancelWorks` act for side 0, and for side 1 only in a
   * works-only runtime (versus field works, `ctx.worksOnly`). Returns how many
   * were accepted.
   */
  applyQueued(): number {
    let accepted = 0;
    for (const c of this.sim.takeRuntimeCommands()) {
      if (!this.sim.isHumanHeld(c.side)) continue;
      // Narrowed by comparison, never asserted: a side outside 0 and 1 is refused.
      const side = c.side === 0 ? 0 : c.side === 1 ? 1 : null;
      if (side === null) continue;
      let ok: boolean;
      switch (c.kind) {
        case 'build': ok = this.requestBuild(c.unit, c.line, side); break;
        case 'cancelBuild': ok = this.cancelBuild(c.line, c.index, side); break;
        case 'setRally': ok = this.setRally(c.line, c.x, c.y, side); break;
        case 'clearRally': ok = this.clearRally(c.line, side); break;
        // No side parameter on these two: each acts for side 0, so side 0 alone may send them.
        case 'support': ok = side === 0 && this.requestSupport(c.support, c.x, c.y); break;
        case 'priorityCall': ok = side === 0 && this.requestPriorityCall(c.x, c.y); break;
        // Field works run for side 0, and for side 1 only in a works-only runtime (versus field works, `ctx.worksOnly`).
        case 'raiseWorks': ok = (side === 0 || this.worksBothSides) && this.requestConstruct(c.works, c.x, c.y, c.ids.length > 0 ? c.ids : undefined, side, c.dir, c.len); break;
        case 'cancelWorks': ok = (side === 0 || this.worksBothSides) && this.requestCancelWorks(c.site, side); break;
        default: { const unreachable: never = c; return unreachable; }
      }
      if (ok) accepted++;
    }
    return accepted;
  }

  /** D6 / LD6 ask 1. `line` indexes `productionLines(side)`; omitted = that side's shortest queue. */
  requestBuild(unitId: string, line?: number, side: 0 | 1 = 0): boolean {
    if (!this.canBuild(unitId, line, side)) return false;
    const info = this.ctx.unitInfo?.(unitId, side);
    if (!info) return false; // canBuild refused this already; narrows the type without an assertion
    const target = line === undefined ? this.shortestLine(side, true, info.role) : this.livingLine(side, line);
    if (target === null) return false; // likewise: canBuild saw a living line
    const item: LineItem = {
      unit: unitId,
      logistics: info.logistics,
      intel: info.intel ?? 0,
      population: info.population,
      buildTicks: this.lineBuildTicks(target, info.buildTimeS * TICKS_PER_SECOND),
    };
    if (!enqueue(target, item)) return false; // the queue bound was checked by firstRefusal
    this.spend(side, item);
    return true;
  }

  /** D5, LD6 ask 5. True when `setRally` would accept now: a living line of `side`, an on-map open tile. */
  canSetRally(line: number, x: Fx, y: Fx, side: 0 | 1 = 0): boolean {
    if (this.ended || this.livingLine(side, line) === null) return false;
    const tx = x >> 16;
    const ty = y >> 16;
    if (tx < 0 || ty < 0 || tx >= this.sim.width || ty >= this.sim.height) return false;
    return this.sim.blocked[ty * this.sim.width + tx] === 0;
  }

  /** D5. A blocked or off-map point is refused (never snapped) and the previous point is kept. */
  setRally(line: number, x: Fx, y: Fx, side: 0 | 1 = 0): boolean {
    if (!this.canSetRally(line, x, y, side)) return false;
    const l = this.livingLine(side, line);
    if (l === null) return false;
    l.rally = { x, y };
    return true;
  }

  /** True for a living line (whether or not it had a point); false for an unknown or dead line. */
  clearRally(line: number, side: 0 | 1 = 0): boolean {
    if (this.ended) return false;
    const l = this.livingLine(side, line);
    if (l === null) return false;
    l.rally = null;
    return true;
  }

  /** D3, LD6 ask 4. index -1 = the item in progress. Refunds `purse[side]` (and intel, side 0). */
  cancelBuild(line: number, index: number, side: 0 | 1 = 0): boolean {
    if (this.ended) return false;
    const l = this.livingLine(side, line);
    if (l === null) return false;
    const item = cancel(l, index);
    if (item === null) return false;
    this.refund(side, item);
    return true;
  }

  private spend(side: 0 | 1, item: LineItem): void {
    this.purse[side] -= item.logistics * PURSE_UNITS;
    if (side === 0) this.intelValue -= item.intel;
  }

  /** The exact inverse of `spend`. */
  private refund(side: 0 | 1, item: LineItem): void {
    this.purse[side] += item.logistics * PURSE_UNITS;
    if (side === 0) this.intelValue += item.intel;
  }

  // --- field works (#277) --------------------------------------------------------

  /** The offers the mission lists, resolved against the sim's structure types. A listed id the
   *  sim has no buildable type for is dropped (the validator names it at authoring time). The
   *  same objects are returned every call, `left` kept current, so a per-frame dock read
   *  allocates nothing. [] when `field_works` is absent. `side` 1 is a works-only runtime's second side (`ctx.worksOnly`):
   *  its own rows, the same types in the same order, with its own `left`; [] in every other runtime. */
  worksOffers(side: 0 | 1 = 0): readonly WorksOffer[] {
    this.works();
    return side === 0 ? this.worksOfferList : this.worksOfferList1;
  }

  private works(): WorksEntry[] {
    if (this.worksList !== null) return this.worksList;
    const built = this.buildWorks();
    for (const offer of built.offers) this.worksOfferList.push(offer);
    for (const offer of built.offers1) this.worksOfferList1.push(offer);
    this.worksList = built.list;
    return built.list;
  }

  /** Versus field works: is the works path open to side 1 (`ctx.worksOnly`)? */
  private get worksBothSides(): boolean {
    return this.ctx.worksOnly === true;
  }

  /** `side`'s offer for entry `i` of `worksList`. */
  private offerOf(i: number, side: 0 | 1): WorksOffer {
    return side === 0 ? this.works()[i].offer : this.worksOfferList1[i];
  }

  private pendingOf(side: 0 | 1): WorksCharge[] {
    return side === 0 ? this.worksPending : this.worksPending1;
  }

  private sitesOf(side: 0 | 1): Map<number, WorksCharge> {
    return side === 0 ? this.worksSites : this.worksSites1;
  }

  /** The side whose site table holds `site` (side 0's first), or -1. */
  private siteOwner(site: number): -1 | 0 | 1 {
    if (this.worksSites.has(site)) return 0;
    if (this.worksBothSides && this.worksSites1.has(site)) return 1;
    return -1;
  }

  /**
   * The listed offers resolved against the sim's structure types, built FRESH and stored nowhere: a pure
   * function of the mission and the sim's structure types. `works()` stores its answer; the snapshot codec
   * reads it (via a cast) to encode an unbuilt list as the freshly built default without building it on the
   * source (net sim snapshot S2: peers must agree on the bytes whether or not the dock has read the list).
   */
  private buildWorks(): { list: WorksEntry[]; offers: WorksOffer[]; offers1: WorksOffer[] } {
    const list: WorksEntry[] = [];
    const offers: WorksOffer[] = [];
    // Side 1's rows (versus field works): a second, independent copy of each offer, built only under the flag.
    const offers1: WorksOffer[] = [];
    const fw = this.mission.field_works;
    if (fw !== undefined) {
      for (const typeId of Object.keys(fw)) {
        const structType = this.sim.structureTypes.findIndex((t) => t.id === typeId);
        const b = structType < 0 ? null : this.sim.structureTypes[structType].buildable;
        if (b === null) continue;
        const offer: WorksOffer = {
          typeId,
          name: this.sim.structureTypes[structType].name,
          max: fw[typeId],
          left: fw[typeId],
          logistics: b.costLogistics,
          intel: b.costIntel,
        };
        list.push({ offer, structType });
        offers.push(offer);
        if (this.worksBothSides) offers1.push({ ...offer });
      }
    }
    return { list, offers, offers1 };
  }

  private worksEntry(typeId: string): WorksEntry | null {
    const i = this.worksIndex(typeId);
    return i < 0 ? null : this.works()[i];
  }

  /** The index of `typeId` in `worksList`, or -1. */
  private worksIndex(typeId: string): number {
    const list = this.works();
    for (let i = 0; i < list.length; i++) if (list[i].offer.typeId === typeId) return i;
    return -1;
  }

  /** The live site of `side` raising this type at exactly this origin, or -1: a request naming it
   *  JOINS that site (the sim's rule), so it is neither charged nor counted. */
  private liveSiteAt(structType: number, tx: number, ty: number, side: 0 | 1 = 0, dir = 0, len = 1): number {
    const w = this.sim.works;
    // GH-73 (B1): a run joins only a run of the same direction and length, as the sim's join does.
    const run = this.sim.structureTypes[structType].buildable?.run === true;
    for (let k = 0; k < w.alive.length; k++) {
      if (w.alive[k] === 1 && w.side[k] === side && w.type[k] === structType && w.x[k] === tx && w.y[k] === ty &&
          (!run || (w.dir[k] === dir && w.len[k] === len))) return k;
    }
    return -1;
  }

  /** Versus field works: a request of the OTHER side for this very type and origin, charged and not yet answered. Two
   *  sides never hold the same key pending at once (`worksReason` refuses the second as an `overlap`, which is what the sim
   *  would answer it), so a `constructRefused` event, which names no side, belongs to exactly one side's charges. */
  private otherSidePending(structType: number, tx: number, ty: number, side: 0 | 1): boolean {
    const other = this.pendingOf(side === 0 ? 1 : 0);
    for (let i = 0; i < other.length; i++) {
      const c = other[i];
      if (c.structType === structType && c.x === tx && c.y === ty) return true;
    }
    return false;
  }

  /** A unit the sim would take a `construct` order for `structType` from: alive, of `side`, a `construct` type,
   *  on the surface, not routed and not riding, and a blade unit when the type is blade work (GH-73 B4, the berm). */
  private canBuildWith(id: number, side: 0 | 1, structType: number): boolean {
    const st = this.sim.state;
    if (id < 0 || id >= this.sim.entityCount) return false;
    if (st.alive[id] === 0 || st.side[id] !== side || st.routed[id] === 1) return false;
    if (st.carriedBy[id] >= 0 || st.tunnelIn[id] >= 0) return false;
    const unit = this.sim.unitTypes[st.typeIdx[id]];
    if (!unit.canConstruct) return false;
    return this.sim.structureTypes[structType].buildable?.bladeOnly !== true || unit.bladeDemolition;
  }

  /**
   * Who builds: the passed ids that can; failing that the nearest IDLE carrier (a living
   * `construct` unit not moving and not already on a site) to the footprint centre, ties by
   * lowest id; failing that nobody. With no tile, any carrier at all answers the dock tile.
   */
  private chooseBuilders(entry: WorksEntry, tx: number | undefined, ty: number | undefined, passed?: readonly number[], side: 0 | 1 = 0): number[] {
    const picked: number[] = [];
    if (passed !== undefined) {
      for (const id of passed) if (this.canBuildWith(id, side, entry.structType)) picked.push(id);
      if (picked.length > 0) return picked;
    }
    const b = this.sim.structureTypes[entry.structType].buildable;
    const st = this.sim.state;
    const cx = tx === undefined || b === null ? 0 : fx.fromInt(tx) + ((b.fw * ONE) >> 1);
    const cy = ty === undefined || b === null ? 0 : fx.fromInt(ty) + ((b.fh * ONE) >> 1);
    let best = -1;
    let bestD = 0;
    // A mission's carriers are the units it spawned (`playerIds`). A versus room spawns its forces itself (`versusSpawns`),
    // so a works-only runtime holds none of them: it walks the sim's entities of the side, in id order, instead.
    const n = this.worksBothSides ? this.sim.entityCount : this.playerIds.length;
    for (let k = 0; k < n; k++) {
      const id = this.worksBothSides ? k : this.playerIds[k];
      if (!this.canBuildWith(id, side, entry.structType) || st.moving[id] === 1 || st.buildSite[id] >= 0) continue;
      if (tx === undefined) return [id];
      const dx = (st.posX[id] - cx) >> 8;
      const dy = (st.posY[id] - cy) >> 8;
      const d = dx * dx + dy * dy;
      if (best < 0 || d < bestD || (d === bestD && id < best)) {
        best = id;
        bestD = d;
      }
    }
    return best < 0 ? [] : [best];
  }

  /**
   * Why `typeId` cannot be raised now, or null; pure. Checked in `WorksRefusal`'s order.
   * With no tile it is the dock tile's state (placement is not asked). A request that names
   * the type and origin of a live site of its own joins it: no count, no price, no placement
   * (that site's own footprint would read `overlap`).
   */
  constructReason(typeId: string, tx?: number, ty?: number, builders?: readonly number[], side: 0 | 1 = 0, dir?: number, len?: number): WorksRefusal | null {
    return this.worksReason(typeId, tx, ty, builders, side, dir, len);
  }

  /** GH-73 (B1): the shape a request asks for, normalised: a run type's `dir` and `len` (absent: 0 and 1), or null when the
   *  request names a shape its type cannot take (a footprint work with either, or a run out of range). */
  private runShape(structType: number, dir: number | undefined, len: number | undefined): { dir: number; len: number } | null {
    const b = this.sim.structureTypes[structType].buildable;
    if (b === null || !b.run) return dir === undefined && len === undefined ? { dir: 0, len: 1 } : null;
    const d = dir ?? 0;
    const n = len ?? 1;
    if (!Number.isInteger(d) || d < 0 || d > 3 || !Number.isInteger(n) || n < 1 || n > MAX_RUN_TILES) return null;
    return { dir: d, len: n };
  }

  /** GH-73 (B3): whether a work of `structType` at (tx, ty) (a run: `dir`, `len`) has a tile inside one of the mission's
   *  flagged ROE zones. Pure. A footprint work is its `fw` x `fh` from (tx, ty); a run is its `len` tiles along `dir`. */
  private worksInProtectedZone(structType: number, tx: number, ty: number, dir: number, len: number): boolean {
    // ROE switched off protects nothing, as in `stepRoe`.
    if (this.mission.roe?.enabled === false) return false;
    const names = this.mission.roe?.flagged_zones;
    if (names === undefined || names.length === 0) return false;
    const b = this.sim.structureTypes[structType].buildable;
    if (b === null) return false;
    const tiles = b.run ? len : b.fw * b.fh;
    for (const name of names) {
      const zone = this.ctx.zones[name];
      if (zone === undefined) continue;
      for (let k = 0; k < tiles; k++) {
        const x = b.run ? tx + runDx(dir) * k : tx + (k % b.fw);
        const y = b.run ? ty + runDy(dir) * k : ty + ((k - (k % b.fw)) / b.fw);
        if (zoneContains(zone, x, y)) return true;
      }
    }
    return false;
  }

  /**
   * GH-73 (B3): the kind of ground a placement refused as `seals_passage` would wall off, for the app's refusal line: of the
   * anchor pairs it cuts apart (`Sim.sealCutPairs`, every one), the first with no wave in it names its later anchor's kind; a
   * cut between the player's ground and a wave is the enemy's approach, never named. Null when it cuts no anchor, only cuts
   * waves off, or the anchor table does not line up with the registration (an anchor dropped for having no open tile on
   * either mask): the refusal then keeps its plain line. Pure.
   */
  sealCutKind(typeId: string, tx: number, ty: number, dir?: number, len?: number): SealAnchorKind | null {
    const i = this.worksIndex(typeId);
    if (i < 0) return null;
    const pairs = this.sim.sealCutPairs(this.works()[i].structType, tx, ty, dir, len);
    if (pairs === null) return null;
    // A pair with a wave in it is the enemy's approach being cut, which is never named: the first pair of the player's own
    // ground names its later anchor (the earlier is nearly always the start, which registers first). None: the plain line.
    for (const [earlier, later] of pairs) {
      const ke = this.sealAnchorKind(earlier);
      const kl = this.sealAnchorKind(later);
      if (ke === null || kl === null) return null;
      if (ke !== 'wave' && kl !== 'wave') return kl;
    }
    return null;
  }

  /** The kind of seal anchor `k`, derived again from the mission (nothing is stored, so the snapshot carries nothing new):
   *  the start, wave, supply and objective anchors are `sealAnchorTiles`' and come first, and every later one is a line's
   *  exit (registered at start or appended by `appendLine`). Null when the sim skipped an anchor (a tile closed on a mask),
   *  since the indices may then not line up: the refusal keeps its plain line. */
  private sealAnchorKind(k: number): SealAnchorKind | null {
    if (this.sim.sealAnchors.skipped !== 0) return null;
    const { kinds } = this.sealAnchorTiles();
    return k < kinds.length ? kinds[k] : 'line';
  }

  private worksReason(
    typeId: string,
    tx: number | undefined,
    ty: number | undefined,
    passed: readonly number[] | undefined,
    side: 0 | 1 = 0,
    dir?: number,
    len?: number
  ): WorksRefusal | null {
    // Side 1 raises only in a works-only runtime (versus field works): everywhere else it has no list at all.
    if (side === 1 && !this.worksBothSides) return 'not_listed';
    const i = this.worksIndex(typeId);
    if (i < 0) return 'not_listed';
    const entry = this.works()[i];
    // GH-73 (B1): a shape the type cannot be laid in is not on the list in that shape.
    const shape = this.runShape(entry.structType, dir, len);
    if (shape === null) return 'not_listed';
    const run = this.sim.structureTypes[entry.structType].buildable?.run === true;
    const offer = this.offerOf(i, side);
    const placed = tx !== undefined && ty !== undefined;
    const join = placed && this.liveSiteAt(entry.structType, tx, ty, side, shape.dir, shape.len) >= 0;
    if (!join) {
      // A run of `len` tiles takes `len` of the offer's tiles and costs `len` times its price (design §4).
      if (offer.left < shape.len) return 'none_left';
      if (this.sim.structureTypes[entry.structType].production !== null && this.lineSlotsLeft(side) < 1) return 'no_line_slot';
      const b = this.sim.structureTypes[entry.structType].buildable;
      const gate = b === null ? undefined : worksUnlock(b.unlock);
      const locked = unlockReason(gate, this.ctx.ledger);
      if (locked !== null) return 'locked';
      // Intel is side 0's alone (`spend`): side 1 has none, so a work that asks for any is out of its reach.
      const intelShort = side === 0 ? this.intelValue < offer.intel * shape.len : offer.intel > 0;
      if (this.purse[side] < offer.logistics * shape.len * PURSE_UNITS || intelShort) return 'unaffordable';
    }
    if (this.chooseBuilders(entry, tx, ty, passed, side).length === 0) {
      return this.sim.structureTypes[entry.structType].buildable?.bladeOnly === true ? 'needs_blade' : 'needs_engineers';
    }
    if (placed && !join && this.worksBothSides && this.otherSidePending(entry.structType, tx, ty, side)) return 'overlap';
    // GH-73 (B3): no player work, of either side, on a tile of a flagged ROE zone (a protected site's ground).
    if (placed && !join && this.worksInProtectedZone(entry.structType, tx, ty, shape.dir, shape.len)) return 'protected_zone';
    if (placed && !join) {
      return run
        ? this.sim.placementReason(entry.structType, tx, ty, side, shape.dir, shape.len)
        : this.sim.placementReason(entry.structType, tx, ty, side);
    }
    return null;
  }

  /** GH-277 follow-on: production lines `side` could still open: the cap, minus the lines it has (a destroyed
   *  work's line keeps its index, so it still counts) and minus the production works charged or under
   *  construction, each of which will take one on completion. */
  private lineSlotsLeft(side: 0 | 1 = 0): number {
    let taken = this.lines[side].length;
    const pending = this.pendingOf(side);
    for (let i = 0; i < pending.length; i++) {
      if (this.sim.structureTypes[pending[i].structType].production !== null) taken++;
    }
    for (const c of this.sitesOf(side).values()) {
      if (this.sim.structureTypes[c.structType].production !== null) taken++;
    }
    return MAX_PRODUCTION_LINES - taken;
  }

  /**
   * Raise a listed field work with its top-left tile at (tx, ty). On success the price and one
   * count are taken NOW and a `construct` command is queued for the next tick; the sim's answer
   * (`constructQueued` / `constructRefused`) settles it in `step`. A join of a live site
   * charges nothing. Refusal changes nothing.
   */
  requestConstruct(typeId: string, tx: number, ty: number, builders?: readonly number[], side: 0 | 1 = 0, dir?: number, len?: number): boolean {
    if (this.ended) return false;
    if (this.worksReason(typeId, tx, ty, builders, side, dir, len) !== null) return false;
    const i = this.worksIndex(typeId);
    if (i < 0) return false;
    const entry = this.works()[i];
    const shape = this.runShape(entry.structType, dir, len);
    if (shape === null) return false;
    const run = this.sim.structureTypes[entry.structType].buildable?.run === true;
    const offer = this.offerOf(i, side);
    const ids = this.chooseBuilders(entry, tx, ty, builders, side);
    if (ids.length === 0) return false;
    if (this.liveSiteAt(entry.structType, tx, ty, side, shape.dir, shape.len) < 0) {
      // GH-73 (B1): a run is charged at request for every tile (design §4), and takes as many of the offer's tiles.
      const logistics = offer.logistics * shape.len;
      const intel = side === 0 ? offer.intel * shape.len : 0;
      this.purse[side] -= logistics * PURSE_UNITS;
      if (side === 0) this.intelValue -= intel;
      offer.left -= shape.len;
      this.pendingOf(side).push({ typeId, structType: entry.structType, x: tx, y: ty, logistics, intel });
    }
    this.sim.queueCommand(
      run
        ? { kind: 'construct', ids, structType: entry.structType, x: tx, y: ty, dir: shape.dir, len: shape.len }
        : { kind: 'construct', ids, structType: entry.structType, x: tx, y: ty }
    );
    return true;
  }

  /** The player's live site that has NOT been staked yet (no structure row) and whose footprint
   *  covers tile (tx, ty): its site row, type name and what it cost. Null if none. Read-only; the
   *  app uses it so an unstaked site can be selected and cancelled. */
  unstakedWorksAt(tx: number, ty: number, side: 0 | 1 = 0): { site: number; name: string; logistics: number } | null {
    const w = this.sim.works;
    for (const [site, c] of this.sitesOf(side)) {
      const b = this.sim.structureTypes[c.structType].buildable;
      if (b === null) continue;
      if (b.run) {
        // GH-73 (B1): a run's unstaked tiles, from the cursor on (past it once the cursor tile is staked).
        const dir = w.dir[site];
        const dx = dir === 0 ? 1 : dir === 2 ? -1 : 0;
        const dy = dir === 1 ? 1 : dir === 3 ? -1 : 0;
        const k = dx !== 0 ? (ty === c.y ? (tx - c.x) * dx : -1) : tx === c.x ? (ty - c.y) * dy : -1;
        const first = w.cursor[site] + (w.structure[site] >= 0 ? 1 : 0);
        if (k < first || k >= w.len[site]) continue;
      } else if (tx < c.x || ty < c.y || tx >= c.x + b.fw || ty >= c.y + b.fh) {
        continue;
      }
      const u = this.unstakedWorksAtSite(site, side);
      if (u !== null) return u;
    }
    return null;
  }

  /** The same record by site row; null once the site is staked, gone, or not `side`'s. A run (GH-73 B1) answers while it has
   *  an unstaked tile, with `logistics` what a cancel now gives back (`runCancelRefund`): its unstaked tiles in full and,
   *  once the cursor tile is staked, that tile's unbuilt fraction (GH-73 B2, the sim-guard's L5). */
  unstakedWorksAtSite(site: number, side: 0 | 1 = 0): { site: number; name: string; logistics: number } | null {
    const w = this.sim.works;
    const c = this.sitesOf(side).get(site);
    if (c === undefined || w.alive[site] === 0 || w.side[site] !== side) return null;
    const len = w.len[site];
    const unstaked = len - w.cursor[site] - (w.structure[site] >= 0 ? 1 : 0);
    if (unstaked < 1) return null;
    const entry = this.worksEntry(c.typeId);
    return { site, name: entry === null ? c.typeId : entry.offer.name, logistics: this.runCancelRefund(site, c.logistics) };
  }

  /** GH-73 (B2): whole logistics a cancel of run site `site` (charged `cost` for all its tiles) gives back now, as the
   *  `runEnded cancelled` settlement computes it: every unstaked tile in full, and the staked cursor tile's unbuilt
   *  fraction, truncated. A read for the works card; the settlement itself stays in `step`. */
  private runCancelRefund(site: number, cost: number): number {
    const w = this.sim.works;
    const len = w.len[site];
    const per = cost / len;
    const st = w.structure[site];
    const unstaked = len - w.cursor[site] - (st >= 0 ? 1 : 0);
    return per * unstaked + (st >= 0 ? worksRefund(per, this.sim.structures.progress[st]) : 0);
  }

  /** What the runtime knows of a field work the player raised, by its structure row: its type,
   *  its site row (what `requestCancelWorks` takes), whether it is complete, and what it cost
   *  (0 once complete: nothing is refundable then). Null for any other structure. Read-only. In a works-only runtime
   *  (`ctx.worksOnly`) it answers only for a work `side` owns: the other seat's works are not its to cancel. */
  worksAt(structure: number, side: 0 | 1 = 0): WorksAt | null {
    const w = this.worksStructures.get(structure);
    if (w === undefined) return null;
    if (this.worksBothSides && this.sim.structures.owner[structure] !== side) return null;
    const charge = w.done ? undefined : this.sitesOf(side).get(w.site);
    const entry = this.worksEntry(w.typeId);
    const name = entry === null ? w.typeId : entry.offer.name;
    // GH-73 (B2, the sim-guard's L5): a run tile's price is ITS share of the run's charge, never the run's whole cost, and
    // the run block says how far the run has got and what a cancel of it gives back now.
    const runTile = this.sim.structureTypes[this.sim.structures.typeIdx[structure]].buildable?.run === true;
    if (runTile && charge !== undefined) {
      const ws = this.sim.works;
      const len = ws.len[w.site];
      return {
        typeId: w.typeId, name, site: w.site, done: false,
        logistics: charge.logistics / len,
        intel: charge.intel / len,
        run: { tiles: len, built: ws.cursor[w.site], refund: this.runCancelRefund(w.site, charge.logistics) },
      };
    }
    return {
      typeId: w.typeId, name, site: w.site, done: w.done,
      logistics: charge === undefined ? 0 : charge.logistics,
      intel: charge === undefined ? 0 : charge.intel,
      run: null,
    };
  }

  /** Take one of the player's own sites down; the refund and the count come back when the sim
   *  answers (`constructCancelled`). False for a site that is not a live side-0 site. */
  requestCancelWorks(site: number, side: 0 | 1 = 0): boolean {
    if (!this.canCancelWorks(site, side)) return false;
    this.sim.queueCommand({ kind: 'cancelConstruct', site });
    return true;
  }

  /** Would `requestCancelWorks(site, side)` accept now? Read-only: the app's click-time check before
   *  it sends a `cancelWorks` command down the order sink. A site of the other side is never `side`'s to cancel. */
  canCancelWorks(site: number, side: 0 | 1 = 0): boolean {
    if (this.ended) return false;
    if (side === 1 && !this.worksBothSides) return false;
    const w = this.sim.works;
    return site >= 0 && site < w.alive.length && w.alive[site] !== 0 && w.side[site] === side;
  }

  /** Give a charge back to `side`: whole logistics `refundLogistics` to its purse, `intel` to intel (side 0's alone), and
   *  `count` of the offer's count (a run's tiles, GH-73 B1; 1 or 0 for a footprint work), never past its maximum. */
  private returnWorks(c: WorksCharge, refundLogistics: number, refundIntel: number, count: number, side: 0 | 1 = 0): void {
    this.purse[side] += refundLogistics * PURSE_UNITS;
    if (side === 0) this.intelValue += refundIntel;
    if (count < 1) return;
    const i = this.worksIndex(c.typeId);
    if (i < 0) return;
    const offer = this.offerOf(i, side);
    offer.left = offer.left + count > offer.max ? offer.max : offer.left + count;
  }

  /** The oldest pending charge of `side` for this request's type and origin, removed from the list. Oldest first is exact for
   *  two runs from one origin too (GH-73 B1): the sim answers its commands in the order they were queued. */
  private takePending(structType: number, x: number, y: number, side: 0 | 1 = 0): WorksCharge | null {
    const pending = this.pendingOf(side);
    for (let i = 0; i < pending.length; i++) {
      const c = pending[i];
      if (c.structType === structType && c.x === x && c.y === y) {
        pending.splice(i, 1);
        return c;
      }
    }
    return null;
  }

  /** Settle the sim's field-works answers into charges, counts and `works` events. Does nothing
   *  (and costs one pass over the tick's events) when no work was ever requested. */
  private stepWorks(simEvents: SimEvent[], tick: number, out: MissionEvent[]): void {
    // Versus field works (`ctx.worksOnly`): both sides' charges and sites are settled here, each into its own side's tables,
    // and every `works` event names its side. Elsewhere side 0's path is the only one, byte for byte as before.
    const both = this.worksBothSides;
    for (const e of simEvents) {
      if (e.kind === 'constructQueued') {
        const typeId = this.sim.structureTypes[e.structType].id;
        // The site was opened (or joined) this tick, so its side is the request's.
        const side: 0 | 1 = both && this.sim.works.side[e.site] === 1 ? 1 : 0;
        const charge = this.takePending(e.structType, e.x, e.y, side);
        if (e.joined) {
          // Two requests for one new site in one tick: the second was charged before the
          // first had opened it. It joined, so it pays nothing (a run gives back each of its tiles' counts).
          if (charge !== null) this.returnWorks(charge, charge.logistics, charge.intel, e.len ?? 1, side);
          continue;
        }
        if (this.sim.works.side[e.site] !== side) continue;
        this.sitesOf(side).set(e.site, charge ?? { typeId, structType: e.structType, x: e.x, y: e.y, logistics: 0, intel: 0 });
        out.push({ kind: 'works', tick, phase: 'started', typeId, site: e.site, builder: e.builder, refund: 0, ...(both ? { side } : {}) });
      } else if (e.kind === 'constructRefused') {
        const typeId = this.sim.structureTypes[e.structType].id;
        // The event names no side. Side 0's charge first; side 1's only in a works-only runtime, where no key is ever
        // pending on both sides at once (`otherSidePending`), so the charge it finds is the refused request's own.
        let side: 0 | 1 = 0;
        let charge = this.takePending(e.structType, e.x, e.y, 0);
        if (charge === null && both) {
          charge = this.takePending(e.structType, e.x, e.y, 1);
          if (charge !== null) side = 1;
        }
        if (charge !== null) this.returnWorks(charge, charge.logistics, charge.intel, e.len ?? 1, side);
        out.push({ kind: 'works', tick, phase: 'refused', typeId, site: -1, builder: -1, refund: charge === null ? 0 : charge.logistics, reason: e.reason, ...(both ? { side } : {}) });
      } else if (e.kind === 'constructStaked') {
        const c = this.worksSites.get(e.site) ?? (both ? this.worksSites1.get(e.site) : undefined);
        if (c !== undefined) this.worksStructures.set(e.structure, { typeId: c.typeId, site: e.site, done: false });
      } else if (e.kind === 'structureComplete') {
        const side = this.siteOwner(e.site);
        if (side === -1) continue;
        const sites = this.sitesOf(side);
        const c = sites.get(e.site);
        if (c === undefined) continue;
        sites.delete(e.site);
        const known = this.worksStructures.get(e.structure);
        if (known !== undefined) known.done = true;
        // GH-277 follow-on: a production work opens its line the tick it completes, at the tail of its side's
        // lines; the first item can advance from the next tick.
        if (this.sim.structureTypes[c.structType].production !== null) this.appendLine(e.structure, side);
        out.push({ kind: 'works', tick, phase: 'complete', typeId: c.typeId, site: e.site, builder: -1, refund: 0, ...(both ? { side } : {}) });
      } else if (e.kind === 'constructCancelled') {
        const side = this.siteOwner(e.site);
        if (side === -1) continue;
        const sites = this.sitesOf(side);
        const c = sites.get(e.site);
        if (c === undefined) continue;
        sites.delete(e.site);
        if (e.structure >= 0) this.worksStructures.delete(e.structure);
        // Whole units back for what is left unbuilt, truncated: (cost x (ONE - progress)) >> 16.
        const logistics = worksRefund(c.logistics, e.progress);
        const intel = worksRefund(c.intel, e.progress);
        this.returnWorks(c, logistics, intel, 1, side);
        out.push({ kind: 'works', tick, phase: 'cancelled', typeId: c.typeId, site: e.site, builder: -1, refund: logistics, ...(both ? { side } : {}) });
      } else if (e.kind === 'constructTileComplete') {
        // GH-73 (B1): one tile of a run is done; the run's charge stays until `runEnded`.
        const known = this.worksStructures.get(e.structure);
        if (known !== undefined) known.done = true;
      } else if (e.kind === 'runEnded') {
        // GH-73 (B1), design §4: settle a run. Its unstaked tiles come back in full; a staked cursor tile the sim took
        // down (a cancel, or GH-2957 nobody left who can reach it) comes back for its unbuilt fraction, and its count with it. A wrecked tile and every finished one are spent.
        const side = this.siteOwner(e.site);
        if (side === -1) continue;
        const sites = this.sitesOf(side);
        const c = sites.get(e.site);
        if (c === undefined) continue;
        sites.delete(e.site);
        const perL = c.logistics / e.len;
        const perI = c.intel / e.len;
        const removed = e.structure >= 0;
        if (removed) this.worksStructures.delete(e.structure);
        const logistics = perL * e.unstaked + (removed ? worksRefund(perL, e.progress) : 0);
        const intel = perI * e.unstaked + (removed ? worksRefund(perI, e.progress) : 0);
        this.returnWorks(c, logistics, intel, e.unstaked + (removed ? 1 : 0), side);
        const sideTag = both ? { side } : {};
        if (e.reason === 'complete') {
          out.push({ kind: 'works', tick, phase: 'complete', typeId: c.typeId, site: e.site, builder: -1, refund: 0, ...sideTag });
        } else if (e.reason === 'cancelled') {
          out.push({ kind: 'works', tick, phase: 'cancelled', typeId: c.typeId, site: e.site, builder: -1, refund: logistics, ...sideTag });
        } else if (e.reason === 'sealed') {
          out.push({ kind: 'works', tick, phase: 'refused', typeId: c.typeId, site: e.site, builder: -1, refund: logistics, reason: 'seals_passage', ...sideTag });
        }
        // 'wrecked': the tile's `structureDestroyed` has already said `destroyed`; the refund is silent.
      } else if (e.kind === 'structureDestroyed') {
        const w = this.worksStructures.get(e.structure);
        if (w === undefined) continue;
        this.worksStructures.delete(e.structure);
        const side = both && this.sim.structures.owner[e.structure] === 1 ? 1 : 0;
        // A wreck mid-build frees the row in the sim; the runtime forgets its payment with it. A run's charge is kept for its
        // `runEnded` (GH-73 B1), which refunds the tiles never staked: deleting it here would lose them.
        const wasRun = this.sim.structureTypes[this.sim.structures.typeIdx[e.structure]].buildable?.run === true;
        if (!w.done && !wasRun) this.sitesOf(side).delete(w.site);
        out.push({ kind: 'works', tick, phase: 'destroyed', typeId: w.typeId, site: w.site, builder: -1, refund: 0, ...(both ? { side } : {}) });
      }
    }
  }

  /**
   * Complete a declared objective from outside the runtime. The tutorial's
   * "every lesson cleared" is a fact about player input, which the runtime
   * deliberately cannot observe (see tutorial.schema.json) — this is the
   * same app→runtime channel as requestStrike. The completion event and
   * any mission end come out of the next step(), through the normal path.
   */
  completeObjective(id: string): boolean {
    if (this.ended) return false;
    const o = this.objectives.find((x) => x.def.id === id);
    // A ceiling is satisfied only by winning without crossing it (the objective pass completes it): completing one from
    // outside would stop a later deduction from failing it.
    if (!o || o.status !== 'active' || o.def.type === 'no_collateral_above') return false;
    // Same earn rule as an internally-detected completion (spec §4.8) -- the
    // tutorial's step-driven objectives share the same nine types, so a
    // hold_for/capture/survive_until/locate/collapse forced complete from
    // outside credits contribution off current world state exactly as
    // stepObjectives does; this is the only other place status becomes 'complete'.
    this.creditContribution(o.def);
    this.payObjective(o.def, this.sim.tickCount, this.pendingIntelEvents);
    o.status = 'complete';
    o.completeTick = this.sim.tickCount;
    this.externallyCompleted.push(id);
    return true;
  }

  get result(): 'ongoing' | 'victory' | 'defeat' {
    return this.resultValue;
  }

  /** #540: ticks until the time limit withdraws the force; undefined when the mission declares none.
   *  Sim ticks, so a paused game (no ticks) does not spend it. Never negative. */
  get timeLimitTicksLeft(): number | undefined {
    const limit = this.mission.time_limit_s;
    if (limit === undefined) return undefined;
    const left = limit * TICKS_PER_SECOND - this.sim.tickCount;
    return left > 0 ? left : 0;
  }

  /** Live ROE score 0-100 — must be visible in the HUD at all times. */
  get roeScore(): number {
    return this.roeScoreValue;
  }

  /** The live grade (spec §4.1). 0 until the mission is won. */
  get stars(): Stars {
    return starsFor(
      this.result,
      this.roeScoreValue,
      this.mission.roe?.fail_below,
      this.objectives.map((o) => ({ primary: o.def.primary, carries: o.def.carries, status: o.status }))
    );
  }

  /** Why this mission was lost; undefined unless `result` is 'defeat'.
   *  A pure read -- writes nothing, so it cannot move the golden hash. */
  get defeatCause(): DefeatCause | undefined {
    if (this.resultValue !== 'defeat') return undefined;
    // Latched, not re-derived: nothing in the world records that the clock ran out.
    if (this.withdrawnValue) return 'withdrawn';
    if (this.forceWiped()) return 'force_destroyed';
    if (this.roeFailed) return 'roe_collapse';
    const failed = this.objectives.find((o) => o.def.primary && o.status === 'failed');
    return failed ? { objective: failed.def.id } : undefined;
  }

  /** Every player unit that ever took the field, dead or alive. Losses in a mission that
   *  builds units cannot be read from the survivor count alone; this can. An officer is not
   *  among them, as he is not in `lostByType` (GH-298, officers S7). */
  get fieldedCount(): number {
    return this.playerIds.length - this.officerIds.length;
  }

  /** How many player units the STARTING force fielded -- the `startingIds` snapshot
   *  taken at the end of `start()`. Unlike `fieldedCount`, this never grows: a unit
   *  built from logistics mid-mission is not counted, by design (ruling R4). */
  get startingCount(): number {
    return this.startingIds.length;
  }

  /** How many of the starting-force snapshot are alive right now. Paired with
   *  `startingCount` for credits' "brought home" term (ruling R4): production
   *  units are mastery practice and neither help nor hurt this count. */
  get startingHome(): number {
    let home = 0;
    for (const id of this.startingIds) if (!this.isLost(id)) home++;
    return home;
  }

  /**
   * Is unit `id` lost to the player? Only a death is a loss: `alive` 0 with `removed` 0.
   *
   * The lead's ruling of 20 Nov 2026 (GH-1380): a side-0 unit removed from play by a script is NOT
   * lost anywhere, so the score agrees with the debrief, whose `unitLost` feed is raised for
   * `destroyed` alone and whose `casualties_pct` already skips `removed`. `removed` 1 is set by
   * `removeFromPlay` and by the GH-707 rescue paths (a wounded man admitted at an aid post, ADMITTED,
   * or evacuated, GONE, which were already not lost); none of them is a loss. The one side-0 caller
   * of `removeFromPlay` is a `remove` trigger (its riders go with a carrier); an abduction takes
   * side-2 civilians only (`stepAbductions`), so it never reaches a side-0 count. A patient whose
   * post fell (`woundLost`: GONE with `removed` put back to 0) is lost. This is the SCORING
   * predicate: `lostByType` (the debrief count, the challenge's `lost`, telemetry), `startingHome`
   * (credits' "brought home") and the ledger's `campaign.mission_results.lost` all read it. The
   * all-lost WIPE does not: see `outOfTheFight`.
   *
   * GH-298 (officers S7): an officer is never lost. He is wounded, and what that costs is a mission of his, written
   * from `officerOutcome()`, not a unit off the score.
   */
  private isLost(id: number): boolean {
    if (this.officerIds.includes(id)) return false;
    const st = this.sim.state;
    return st.alive[id] === 0 && st.removed[id] !== 1;
  }

  /**
   * Does unit `id` no longer count toward keeping the force on the field, for the all-lost wipe
   * (`checkEnd`, `defeatCause`'s `force_destroyed`)? Kept apart from `isLost` on purpose (GH-1380,
   * the lead's ruling of 20 Nov 2026): a body a script removed is gone for the wipe (it cannot fight
   * again) but not lost for the score. A wounded man taken out alive by a rescue (ADMITTED at a post
   * that can discharge him, or GONE) holds the wipe off exactly as before the ruling. This is the
   * pre-ruling `isLost` byte for byte, so no mission's defeat moves: dead, or removed by anything but
   * a rescue. Without wound content every woundState is NONE, so this is `alive === 0`.
   */
  private outOfTheFight(id: number): boolean {
    const st = this.sim.state;
    if (st.alive[id] !== 0) return false;
    if (st.removed[id] !== 1) return true;
    const w = st.woundState[id];
    return w !== WOUND_ADMITTED && w !== WOUND_GONE;
  }

  /**
   * The all-lost wipe: the player fielded a force and none of it is in the fight. An officer does not count, either way
   * (GH-298, officers S7): an officer alone has lost.
   */
  private forceWiped(): boolean {
    let fielded = false;
    for (const id of this.playerIds) {
      if (this.officerIds.includes(id)) continue;
      if (!this.outOfTheFight(id)) return false;
      fielded = true;
    }
    return fielded;
  }

  /** GH-298 (officers S7): is there an officer in this runtime's slot? Asked of the context, never of the mission's
   *  `officer_slots`: a slot nobody fills changes nothing. */
  private hasOfficer(): boolean {
    return this.ctx.officer !== undefined && this.ctx.officer !== null;
  }

  /** GH-298 (officers S7): was an officer fielded, and is he still standing? The app writes his record from it after a
   *  win. `alive` is false with none fielded. */
  officerOutcome(): { fielded: boolean; alive: boolean } {
    const fielded = this.officerIds.length > 0;
    return { fielded, alive: fielded && this.officerIds.every((id) => this.sim.state.alive[id] === 1) };
  }

  /**
   * Was unit `id` TAKEN by an abduction (GH-1380, the lead's roster ruling of 20 Nov 2026: MISSING, not dead), as
   * against removed by a `remove` trigger or taken out alive by a rescue (both come back onto the roster)? A pure read,
   * no state of its own: off the board (`alive` 0, `removed` 1), not a rescued wounded man (ADMITTED/GONE), and a member
   * of the `captives` of an `abduct` trigger that has fired. Today `start()` refuses any `captives` but a civilian group
   * and `stepAbductions` takes side 2 alone, so no side-0 unit can answer true; the read is here so the roster rule holds
   * the day one can. A man in both a fired abduction's captives and a fired `remove` group reads as taken.
   */
  private isTaken(id: number): boolean {
    const st = this.sim.state;
    if (st.alive[id] !== 0 || st.removed[id] !== 1) return false;
    const w = st.woundState[id];
    if (w === WOUND_ADMITTED || w === WOUND_GONE) return false;
    const triggers = this.mission.triggers ?? [];
    for (let i = 0; i < triggers.length; i++) {
      const t = triggers[i];
      if (t.do.kind !== 'abduct' || !this.firedTriggers[i]) continue;
      if ((this.groups.get(t.do.captives ?? '') ?? []).includes(id)) return true;
    }
    return false;
  }

  /** Player units lost, by type id. Empty when nobody died. */
  lostByType(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const id of this.playerIds) {
      if (!this.isLost(id)) continue;
      const typeId = this.sim.unitTypes[this.sim.state.typeIdx[id]].id;
      out[typeId] = (out[typeId] ?? 0) + 1;
    }
    return out;
  }

  /** Placement tags this mission's recon identified. */
  get markedCount(): number {
    return this.markedThisMission.size;
  }

  /** Survivors that gained a stripe at the end. 0 until the mission ends. */
  get promotedCount(): number {
    return this.promotedValue;
  }

  /** Player entities that contributed to a completed objective this mission (§4.8's
   *  earn rule), for the debrief. Grows through the mission, not just at the end. */
  get contributedCount(): number {
    return this.contributed.size;
  }

  /** In-flight production for the HUD, in whole ticks -- side 0's items (`productionOf(0)`). */
  get production(): { unit: string; doneTicks: number; totalTicks: number; ticksLeft: number }[] {
    return this.productionOf(0);
  }

  /**
   * R-F4-3. A side's items flattened per line in line order (current, then queued), dead camps'
   * lines skipped. A queued item reads doneTicks 0, totalTicks = its buildTicks and ticksLeft =
   * the ticks ahead of it plus its own. Whole ticks; the presentation layer makes the bar.
   */
  productionOf(side: 0 | 1): { unit: string; doneTicks: number; totalTicks: number; ticksLeft: number }[] {
    const out: { unit: string; doneTicks: number; totalTicks: number; ticksLeft: number }[] = [];
    for (const l of this.lines[side]) {
      if (!this.lineAlive(l) || l.current === null) continue;
      let ahead = l.ticksLeft;
      out.push({
        unit: l.current.unit,
        doneTicks: l.current.buildTicks - l.ticksLeft,
        totalTicks: l.current.buildTicks,
        ticksLeft: ahead,
      });
      for (const q of l.queue) {
        ahead += q.buildTicks;
        out.push({ unit: q.unit, doneTicks: 0, totalTicks: q.buildTicks, ticksLeft: ahead });
      }
    }
    return out;
  }

  /**
   * LD6 ask 6: index order is structure index order, stable for the mission, and is the `line`
   * every command carries. A dead camp's line keeps its index and reads `current: null,
   * queued: 0`. `contested` is true while a line's item is frozen (D1).
   *
   * F4 shell (Lane C ask, read-only, NOT hashed -- `foldLines` reads the lines
   * themselves, never this view): `alive` is whether the line's camp stands,
   * `items` the queued unit ids in order (the item in progress excluded; it
   * is `current`), and `ticksLeft` the in-progress item's remaining ticks (0
   * with none). The dock draws each camp's row from these rather than
   * recovering them from `productionOf`'s flattening order.
   */
  productionLines(side: 0 | 1): {
    anchor: number;
    exit: [Fx, Fx];
    queued: number;
    current: string | null;
    progress: number;
    contested: boolean;
    rally: [Fx, Fx] | null;
    alive: boolean;
    items: string[];
    ticksLeft: number;
    /** GH-277 follow-on: this line was opened by a completed production work (a forward camp), not authored. */
    appended: boolean;
  }[] {
    return this.lines[side].map((l) => {
      const alive = this.lineAlive(l);
      let exit: [Fx, Fx];
      if (l.anchor >= 0) {
        exit = this.sim.structureExit(l.anchor);
      } else {
        const ps = this.mission.map.player_start;
        exit = ps !== undefined && ps.length >= 2 ? [fx.from(ps[0]), fx.from(ps[1])] : [0, 0];
      }
      const cur = alive ? l.current : null;
      const bt = cur === null ? 0 : cur.buildTicks;
      return {
        anchor: l.anchor,
        exit,
        queued: alive ? l.queue.length : 0,
        current: cur === null ? null : cur.unit,
        progress: cur === null || bt <= 0 ? 0 : (((bt - l.ticksLeft) * 1000) / bt) | 0,
        contested: alive && l.current !== null && this.lineIsContested(l),
        rally: alive && l.rally !== null ? [l.rally.x, l.rally.y] : null,
        alive,
        items: alive ? l.queue.map((q) => q.unit) : [],
        ticksLeft: cur === null ? 0 : l.ticksLeft,
        appended: l.anchor >= 0 && (side === 0 ? this.appendedAnchors : this.appendedAnchors1).includes(l.anchor),
      };
    });
  }

  /** F4 Task 6: every production line, side 0's then side 1's, in line order. Per line: its side,
   *  its anchor (-1 = `player_start`), the item in progress (its unit's characters, or one 0
   *  word), `ticksLeft`, the queue (count, then per item its unit's characters and its logistics
   *  price) and the rally point (`x`, `y`, or -1, -1). A dead camp's line is folded too: the
   *  items it still holds are state. No allocation: indexed loops only. */
  private foldLines(h0: number): number {
    let h = h0;
    for (let side = 0; side < 2; side++) {
      const lines = this.lines[side];
      for (let li = 0; li < lines.length; li++) {
        const l = lines[li];
        h = hashWord(h, l.side);
        h = hashWord(h, l.anchor);
        if (l.current === null) h = hashWord(h, 0);
        else for (let i = 0; i < l.current.unit.length; i++) h = hashWord(h, l.current.unit.charCodeAt(i));
        h = hashWord(h, l.ticksLeft);
        h = hashWord(h, l.queue.length);
        for (let qi = 0; qi < l.queue.length; qi++) {
          const q = l.queue[qi];
          for (let i = 0; i < q.unit.length; i++) h = hashWord(h, q.unit.charCodeAt(i));
          h = hashWord(h, q.logistics);
        }
        h = hashWord(h, l.rally === null ? -1 : l.rally.x);
        h = hashWord(h, l.rally === null ? -1 : l.rally.y);
      }
    }
    return h;
  }

  objectiveStatus(id: string): ObjectiveStatus {
    const o = this.objectives.find((x) => x.def.id === id);
    if (!o) throw new Error(`no objective ${id}`);
    return o.status;
  }

  /** The ledger entry a fielded entity was drawn from, if any. The HUD's single-unit
   *  card reads the name and record off it; a fresh spawn returns undefined.
   *
   *  `Readonly` because this hands out the runtime's OWN entry, not a copy, and
   *  invariant 4 is the reason: a caller that wrote to it would be mutating sim
   *  state from outside the sim, and the write would reach `checkEnd`'s roster
   *  through `entityRoster`. Freezing the type is what makes that a compile
   *  error instead of a save file the player cannot account for. */
  rosterEntryOf(id: number): Readonly<LedgerRosterEntry> | undefined {
    return this.entityRoster.get(id);
  }

  /** Objective list for UI: id, type, text, primary, status. */
  get objectiveList(): {
    id: string;
    type: string;
    text: string;
    primary: boolean;
    carries: boolean;
    status: ObjectiveStatus;
    /** Ticks still to run on a timed objective — undefined when it is not
     *  timed. 'Hold for five minutes' is not an order you can follow without
     *  a clock (GDD §5.8). The UI formats it; the sim stays float-free. */
    ticksLeft?: number;
    /** Why the clock is paused: nobody on the objective, or a fight for it. */
    paused?: 'contested' | 'unheld';
    /** Zone this objective is fought over, so the map can show it. */
    zone?: string;
    /** `no_collateral_above` only: Conduct lost so far (100 minus the ROE score) against the ceiling. */
    collateral?: { lost: number; limit: number };
    /** `collapse` over more than one route only (GH-3374): how many routes the objective covers, how many of them
     *  side 0 has found (down, or identified at least once) and how many are down. Counts, never a place. */
    tunnels?: TunnelTally;
  }[] {
    return this.objectives.map((o) => {
      let ticksLeft: number | undefined;
      if (o.status === 'active') {
        const secs = o.def.seconds;
        if (secs !== undefined) {
          if (
            o.def.type === 'survive_until' ||
            o.def.type === 'evacuate_before' ||
            o.def.type === 'raze' ||
            o.def.type === 'collapse' ||
            o.def.type === 'escort' // GH-3189: its deadline loses the escort, so it is a clock the player must see
          ) {
            // A deadline from mission start. `raze` and `collapse` were left
            // out until 2026-09-06: Tel Marum II's cache had a 300 s clock the
            // player could not see anywhere, and the mission was lost with the
            // hold complete on the strip. A deadline that loses the mission is
            // the clock most worth showing.
            const left = secs * TICKS_PER_SECOND - this.sim.tickCount;
            ticksLeft = left > 0 ? left : 0;
          } else if (o.def.type === 'hold_for' || o.def.type === 'capture') {
            // Capture resets its clock when the ground is contested, so this
            // reads as 'how much longer, from where you stand now'.
            const left = secs * TICKS_PER_SECOND - o.holdTicks;
            ticksLeft = left > 0 ? left : 0;
          }
        }
      }
      return {
        id: o.def.id,
        type: o.def.type,
        text: o.def.text ?? o.def.id,
        primary: o.def.primary,
        carries: o.def.carries === true,
        status: o.status,
        ticksLeft,
        paused: o.status === 'active' && o.paused !== null ? o.paused : undefined,
        zone:
          o.def.type === 'hold_for' ||
          o.def.type === 'capture' ||
          o.def.type === 'raze' ||
          o.def.type === 'collapse'
            ? o.def.target
            : o.def.type === 'escort'
              ? o.def.zone
              : undefined,
        collateral:
          o.def.type === 'no_collateral_above'
            ? { lost: 100 - this.roeScoreValue, limit: o.def.threshold ?? 0 }
            : undefined,
        tunnels: o.def.type === 'collapse' ? this.tunnelTally(o.def.id) : undefined,
      };
    });
  }

  /** GH-3374: remembers each counted route side 0 has identified, from the sim's own contact level, so a count does not
   *  fall when the contact fades. The map mark still fades. */
  private noteTunnelsSeen(): void {
    for (const routes of this.collapseTargets.values()) {
      if (routes.length < 2) continue;
      for (const r of routes) if (this.sim.tunnelContactLevel(0, r) === 2) this.tunnelsSeen.add(r);
    }
  }

  /** GH-3374: the `objectiveList` count for one collapse objective, over the route set snapshotted at start. A read
   *  only. A single route needs no count. */
  private tunnelTally(id: string): TunnelTally | undefined {
    const routes = this.collapseTargets.get(id);
    if (routes === undefined || routes.length < 2) return undefined;
    let found = 0;
    let down = 0;
    for (const r of routes) {
      if (this.sim.tnAlive[r] === 0) {
        down++;
        found++;
      } else if (this.tunnelsSeen.has(r) || this.sim.tunnelContactLevel(0, r) === 2) found++;
    }
    return { total: routes.length, found, down };
  }

  /** Spawn everything the mission declares. Call once before the first tick.
   *  `onLayout` (GH-1360 S3b, tests and tools): told where the starting layout stood each body and how (`slot`,
   *  `free` or `authored`), in spawn order. Not called for a mission with no `start_layout`. */
  start(onLayout?: (placements: readonly StartPlacement[]) => void): void {
    // GH-1438 E6: `fires_on_civilians` is an enemy placement's. On a player or a civilian placement, refuse it here, at
    // load: a `reinforce` carrying it would otherwise throw from `spawnPlacement` in the middle of the mission. A
    // carrier's `passengers` spawn on the carrier's side (`embarkPassengers`), so they are walked too, at any depth.
    const friendly: { where: string; list: readonly PlacementJson[] }[] = [
      { where: 'starting_force', list: this.mission.starting_force ?? [] },
      { where: 'civilians.groups', list: this.mission.civilians?.groups ?? [] },
      ...(this.mission.triggers ?? []).flatMap((t, i) =>
        t.do.kind === 'reinforce' ? [{ where: `trigger "${t.id ?? `trigger_${i}`}" reinforce`, list: t.do.units ?? [] }] : []
      ),
    ];
    const refuseCivFire = (where: string, list: readonly PlacementJson[]): void => {
      for (const p of list) {
        if (p.fires_on_civilians === true) {
          throw new Error(`mission ${this.mission.id}: ${where} ${p.unit} carries fires_on_civilians, which only an enemy placement takes`);
        }
        if (p.passengers !== undefined) refuseCivFire(`${where} ${p.unit} passenger`, p.passengers);
      }
    };
    for (const { where, list } of friendly) refuseCivFire(where, list);
    // Mission-placed buildings go up BEFORE any force spawns, so a placement
    // can never land inside one.
    this.raiseMissionStructures();
    // GH-7 S2: the enemy's devices, after the mission's buildings (a device is refused on a blocked tile) and before any force,
    // in authored order, so a device's index is its place in `mission.devices`. A device whose tag last mission's recon marked
    // starts identified for side 0 (the ledger's reveal, §4.4): the `marked` set a pre-marked placement reads.
    const devices = this.mission.devices ?? [];
    for (let i = 0; i < devices.length; i++) {
      const dv = devices[i];
      const d = this.sim.addDevice(dv.type, dv.at[0], dv.at[1], 1);
      if (d !== i) throw new Error(`mission ${this.mission.id}: device ${i} landed at sim index ${d}; the sim's table must be empty at start`);
      if (dv.tag !== undefined && this.marked.has(dv.tag)) this.sim.revealDevice(d, 0);
    }
    // GH-976: a goals-only room has no production at all: no line to queue on, no menu to buy from. Nor has a works-only
    // room (versus field works): its only lines are the ones a completed production work appends.
    if (this.ctx.goalsOnly !== true && this.ctx.worksOnly !== true) {
      this.buildLines();
      this.buildEnemyMenu();
    }
    // A works-only room's list is built at start, not on the dock's first read: `economyHash` folds both sides' counts.
    if (this.ctx.worksOnly === true) this.works();
    this.registerSealAnchors();
    // High ground (D4): read once, from the map with the mission's own buildings
    // standing. A flat map has no rise and the per-tick pass never runs. The
    // table is built ONCE, here: a structure that collapses later is deliberately
    // ignored (its rubble tiles are not rises, and the median open level the
    // rises are measured against does not shift), so a rise never appears or
    // disappears mid-mission and the hash words below stay a fixed length.
    const rises = highGroundRises(this.sim.elevation, this.sim.blocked, this.sim.width, this.sim.height);
    this.riseOf = rises.riseOf;
    this.riseCount = rises.count;
    this.riseHold = new Int32Array(rises.count);
    this.risePaid = new Uint8Array(rises.count);
    this.riseHolder = new Int32Array(rises.count);
    // GH-707 D4: a map marker named `wounded_evac` is side 0's evacuation point. Any shipped
    // map that carries one is a drop-off for a carrying medic (46 shipped maps do), and the evac table is folded only once wounds are live.
    if (this.ctx.markers['wounded_evac'] !== undefined) {
      const [ex, ey] = this.markerPos('wounded_evac');
      this.sim.addEvacPoint(0, ex, ey);
    }
    const loaned = new Set(this.ctx.loaned ?? []);
    const force = this.mission.starting_force ?? [];
    const replaced = this.officerReplaces(force);
    // GH-1360 S3b: the bodies the starting layout may move, in spawn order. A rider goes with its carrier, a
    // buried body is under the route and a garrisoning one is walking into its building: none of them stands.
    const laid: number[] = [];
    const stoodDown: LedgerRosterEntry[] = [];
    for (let i = 0; i < force.length; i++) {
      // The officer stands in for one body of the replaced placement: of what it would FIELD, which a thin roster cuts
      // below `count`, so he never comes on top of a force that lost its tanks.
      const count = i === replaced ? this.fieldedBy(force[i]) - 1 : force[i].count;
      const ids = count === 0 ? [] : this.spawnPlacement(i === replaced ? { ...force[i], count } : force[i], 0);
      if (i === replaced && force[i].from_ledger === true) {
        // The crew he displaced sits this one out, so a later placement of the same unit does not draw it.
        const k = this.rosterPool.findIndex((r) => r.type === force[i].unit);
        if (k >= 0) stoodDown.push(...this.rosterPool.splice(k, 1));
      }
      if (loaned.has(i)) for (const id of ids) this.onLoan.add(id);
      if (force[i].in_tunnel === undefined && force[i].stance?.kind !== 'garrison') laid.push(...ids);
    }
    // An officer is not in the wipe (`forceWiped`), so in the place of the last body there would be nothing left to lose.
    if (replaced >= 0 && this.playerIds.length === 0) {
      throw new Error(`mission ${this.mission.id}: officer ${this.ctx.officer?.unit} replaces the only body of the starting force, and an officer alone has lost`);
    }
    this.rosterPool.push(...stoodDown); // and goes home on the roster with everyone else who was not drawn
    // After the ledger draw (inside spawnPlacement) and after `resolveUpgrades` (the caller's): both change
    // counts and classes. Before the enemy spawns, so a later appearance sees where the force stands.
    if (this.mission.start_layout !== undefined) {
      const placements = this.layStartingForce(laid);
      onLayout?.(placements);
    }
    for (const p of this.mission.enemy?.garrison ?? []) this.spawnPlacement(p, 1);
    for (const p of this.mission.civilians?.groups ?? []) this.spawnPlacement(p, 2);
    // Snapshot the garrison before any wave or trigger can add to it. See
    // `enemyAtStart`.
    this.enemyAtStart.push(...this.enemyIds);
    for (const [tag, ids] of this.tags) {
      if (ids.length === 0) throw new Error(`mission ${this.mission.id}: tag "${tag}" has no units`);
    }
    // Waves spawn minutes in, so a wave aimed into a wall would throw in the
    // middle of a firefight. Their markers are known now, so check them now:
    // a broken wave should fail at mission load, not at t=180s.
    for (const w of this.mission.enemy?.waves ?? []) {
      for (const u of w.units) {
        if (!u.from) continue; // spawnPlacement reports the missing marker itself
        const [wx, wy] = this.markerPos(u.from);
        this.assertGroundClear(u.unit, wx, wy, u.count);
      }
    }
    // GH-1438 E5: a trigger's `do.zone` filters who it acts on (`remove`, `commit`, `withdraw_to`). A name the map
    // lacks resolved to no zone, and no zone means the WHOLE group: a typo would take or move everyone. Refuse it.
    for (const [i, t] of (this.mission.triggers ?? []).entries()) {
      if (t.do.zone !== undefined && !this.zone(t.do.zone)) {
        throw new Error(`mission ${this.mission.id}: trigger "${t.id ?? `trigger_${i}`}" do.zone names unknown zone "${t.do.zone}"`);
      }
      // GH-1438 E8: an abduct needs its exit zone, its destination and a CIVILIAN group to take (civilians spawn at start
      // alone, so the groups are final here). Without any of them it could never take anyone, or would lead soldiers away.
      if (t.do.kind === 'abduct') {
        const name = t.id ?? `trigger_${i}`;
        if (t.do.zone === undefined || t.do.to === undefined || t.do.group === undefined) {
          throw new Error(`mission ${this.mission.id}: abduct "${name}" needs group, to and zone`);
        }
        const caps = this.groups.get(t.do.captives ?? '') ?? [];
        if (caps.length === 0 || caps.some((id) => this.sim.state.side[id] !== 2)) {
          throw new Error(`mission ${this.mission.id}: abduct "${name}" captives "${t.do.captives}" is not a civilian group`);
        }
        // The escort is an ENEMY group: only a side-1 member leads (`stepAbductions`), so one that names a player or
        // civilian placement would fire, latch and hold nobody. Every member standing now must be side 1; an escort that
        // a later `spawn` or wave raises is empty here and passes (validate:data checks the placements by side).
        const escort = this.groups.get(t.do.group) ?? [];
        if (escort.some((id) => this.sim.state.side[id] !== 1)) {
          throw new Error(`mission ${this.mission.id}: abduct "${name}" escort group "${t.do.group}" is not an enemy group`);
        }
        // Mirrors the refuge rule (evacuate_before, below): the escort stops at `to`, so a `to` outside the exit zone
        // parks the column beside the zone with the captives held round it, and nobody is ever taken.
        const exit = this.zone(t.do.zone);
        const [ax, ay] = this.markerPos(t.do.to);
        const tx = ax >> 16;
        const ty = ay >> 16;
        if (exit && !(tx >= exit[0] && tx < exit[0] + exit[2] && ty >= exit[1] && ty < exit[1] + exit[3])) {
          throw new Error(`mission ${this.mission.id}: abduct "${name}" marker "${t.do.to}" is outside zone "${t.do.zone}"`);
        }
      }
    }
    for (const o of this.objectives) {
      if (o.def.type === 'eliminate_hvt') {
        const tag = o.def.target;
        if (!tag || !this.tags.has(tag)) {
          throw new Error(`mission ${this.mission.id}: eliminate_hvt "${o.def.id}" needs a garrisoned tag`);
        }
      }
      if (o.def.type === 'escort') {
        // The escorted units are named by a tag on the player's own placements; the destination is a zone. Both are
        // load-time wiring faults, like an eliminate_hvt with no tag: an escort that can never be evaluated would
        // hang a primary until the clock ran out.
        const ids = this.tags.get(o.def.target ?? '');
        if (ids === undefined) {
          throw new Error(`mission ${this.mission.id}: escort "${o.def.id}" needs a tag on a starting_force placement`);
        }
        if (ids.some((id) => this.sim.state.side[id] !== 0)) {
          throw new Error(`mission ${this.mission.id}: escort "${o.def.id}" tag "${o.def.target}" names units that are not the player's`);
        }
        const dest = this.zone(o.def.zone);
        if (!dest) {
          throw new Error(`mission ${this.mission.id}: escort "${o.def.id}" needs a valid zone`);
        }
        // GH-1439 R3: a loss tolerance past the units tagged could never be reached, so the escort could never fail.
        if (o.def.fail_after_losses !== undefined && o.def.fail_after_losses > ids.length) {
          throw new Error(`mission ${this.mission.id}: escort "${o.def.id}" fail_after_losses ${o.def.fail_after_losses} cannot exceed the ${ids.length} units tagged "${o.def.target}"`);
        }
        // Already there at tick zero would complete on the first tick, the same authoring error as a raze zone with
        // nothing in it. With an `until` it would not (the work is still to do), so a protect-in-place escort is legal (GH-1439 R7).
        if (o.def.until === undefined && ids.every((id) => this.standsIn(id, dest))) {
          throw new Error(`mission ${this.mission.id}: escort "${o.def.id}" starts inside zone "${o.def.zone}", so it would complete on the first tick`);
        }
      }
      if (
        (o.def.type === 'capture' || o.def.type === 'hold_for' || o.def.type === 'evacuate_before') &&
        !this.zone(o.def.target)
      ) {
        throw new Error(`mission ${this.mission.id}: objective "${o.def.id}" needs a valid zone`);
      }
      if (o.def.type === 'evacuate_before') {
        const refuge = this.mission.civilians?.refuge;
        // Nobody to walk to: an evacuation with no declared refuge marker can never
        // complete, the same class of broken mission as a hold_for with no zone or
        // an eliminate_hvt with no garrisoned tag.
        if (!refuge) {
          throw new Error(`mission ${this.mission.id}: evacuate_before "${o.def.id}" needs civilians.refuge`);
        }
        const z = this.zone(o.def.target);
        const [mx, my] = this.markerPos(refuge);
        const tx = mx >> 16;
        const ty = my >> 16;
        if (z && !(tx >= z[0] && tx < z[0] + z[2] && ty >= z[1] && ty < z[1] + z[3])) {
          throw new Error(
            `mission ${this.mission.id}: evacuate_before "${o.def.id}" refuge marker "${refuge}" ` +
              `is outside zone "${o.def.target}"`
          );
        }
        // E3: a scope names civilians. A name no civilian placement carries would count nobody, so the objective could
        // never complete (a soldier sharing the name is never collected: `CivilianFlight.collect` takes side 2 only).
        // Civilians spawn here alone (`civIds` is config), so the groups are final by now.
        const g = o.def.group;
        for (const name of g === undefined ? [] : typeof g === 'string' ? [g] : g) {
          if (!(this.groups.get(name) ?? []).some((id) => this.sim.state.side[id] === 2)) {
            throw new Error(`mission ${this.mission.id}: evacuate_before "${o.def.id}" names group "${name}", which no civilian placement declares`);
          }
        }
      }
      if (o.def.type === 'raze') {
        const z = this.zone(o.def.target);
        if (!z) {
          throw new Error(`mission ${this.mission.id}: objective "${o.def.id}" needs a valid zone`);
        }
        const found = new Set<number>();
        for (let y = z[1]; y < z[1] + z[3]; y++) {
          for (let x = z[0]; x < z[0] + z[2]; x++) {
            const s = this.sim.structureAt(x, y);
            if (s >= 0) found.add(s);
          }
        }
        if (found.size === 0) {
          throw new Error(
            `mission ${this.mission.id}: raze "${o.def.id}" zone "${o.def.target}" contains ` +
              `no structures, so it would complete on the first tick`
          );
        }
        this.razeTargets.set(o.def.id, [...found].sort((a, b) => a - b));
        for (const s of found) this.razeExempt.add(s);
      }
      if (o.def.type === 'collapse') {
        const z = this.zone(o.def.target);
        if (!z) {
          throw new Error(`mission ${this.mission.id}: objective "${o.def.id}" needs a valid zone`);
        }
        // A route belongs to the objective when its MOUTH — points[0] as
        // authored in the map — lies inside the zone. The rest of the line
        // does not count: a route that merely passes under the district is
        // someone else's problem; one that opens into it is this mission's.
        const routes = this.ctx.tunnels ?? [];
        const found: number[] = [];
        for (let r = 0; r < routes.length; r++) {
          const [mx, my] = routes[r].points[0];
          if (mx >= z[0] && mx < z[0] + z[2] && my >= z[1] && my < z[1] + z[3]) {
            // ctx.tunnels claims to mirror sim registration order. A route
            // the sim never registered would read tnAlive 0 — "already
            // down" — and hand out the win, so refuse the mismatch at load.
            if (r >= this.sim.tunnelCount) {
              throw new Error(
                `mission ${this.mission.id}: collapse "${o.def.id}" targets tunnel ` +
                  `"${routes[r].id}", which was never registered with the sim`
              );
            }
            found.push(r);
          }
        }
        // Unlike raze, an empty set does not throw here. validate_data.mjs
        // rejects a collapse zone containing no tunnel mouths at authoring
        // time (membership by mouth, matching this loop), and for content
        // that skipped the validator the evaluation's length guard keeps
        // this from reading as an instant win — the objective sits active
        // until its `seconds` deadline fails it.
        this.collapseTargets.set(o.def.id, found);
      }
    }
    // Every starting_force placement has spawned and nothing above this line
    // touches playerIds again -- reinforcements, production, and trigger
    // spawns all land through step(), which runs after start() returns. See
    // startingIds above.
    this.startingIds = [...this.playerIds];
    // GH-298: AFTER the snapshot, so credits never price him, and before the rises are noted, so the rise he starts on
    // earns nothing, as for any unit that starts there.
    this.spawnOfficer(force);
    // Where the starting force stood at tick zero: a unit on a rise from the
    // start earns nothing there until it has stood elsewhere (D4, ruled 6 Oct).
    this.noteSpawnRises();
  }

  /** The `starting_force` index the officer takes a body from (`MissionOfficer.replaces`), or -1. Refuses, before anyone
   *  has spawned, an officer this mission cannot take: no slot, a type that is no officer, a unit it does not field.
   *  A tagged or grouped placement is never the one replaced, as `remove_starting` never cuts one (overlays rule A3): an
   *  escort would lose a unit it counts, or its whole tag. */
  private officerReplaces(force: readonly PlacementJson[]): number {
    const o = this.ctx.officer;
    if (o === undefined || o === null) return -1;
    if ((this.mission.officer_slots ?? 0) < 1) {
      throw new Error(`mission ${this.mission.id}: officer ${o.unit} sent in, but the mission has no officer slot`);
    }
    if (!this.sim.unitTypes[this.ctx.typeIdOf(o.unit)].isOfficer) {
      throw new Error(`mission ${this.mission.id}: ${o.unit} is in the officer slot, but its type carries no officer block`);
    }
    if (o.replaces === undefined) return -1;
    const i = force.findIndex((p) => p.unit === o.replaces && p.tag === undefined && p.group === undefined);
    if (i < 0) throw new Error(`mission ${this.mission.id}: officer ${o.unit} replaces ${o.replaces}, and the starting force fields none that is free of a tag and a group`);
    return i;
  }

  /** How many bodies a starting placement fields: `spawnPlacement`'s ledger draw, counted without drawing. */
  private fieldedBy(p: PlacementJson): number {
    if (p.from_ledger !== true || this.ctx.ledger?.['roster.surviving_units'] === undefined) return p.count;
    const pool = this.rosterPool.filter((r) => r.type === p.unit).length;
    return pool === 0 ? 1 : pool < p.count ? pool : p.count;
  }

  /**
   * GH-298 (officers S7): the officer goes in, at `officer_at`, else at the first `starting_force` placement, or on the
   * nearest clear ground (`clearSpotFor`): the force is already standing there. He is in `playerIds`, so the player commands him and he is seen,
   * and in `officerIds`, which keeps him out of the score.
   */
  private spawnOfficer(force: readonly PlacementJson[]): void {
    const o = this.ctx.officer;
    if (o === undefined || o === null) return;
    const at = this.mission.officer_at;
    const first = at === undefined ? force[0] : undefined;
    const [id] = this.spawnPlacement({ unit: o.unit, count: 1, marker: at ?? first?.marker, at: first?.at, facing_deg: first?.facing_deg }, 0);
    this.officerIds.push(id);
    const [x, y] = this.clearSpotFor(id);
    this.sim.placeAtStart(id, x, y, this.sim.state.facing[id]);
  }

  /**
   * Where a body that has just spawned stands clear of every other body on the ground: its own position, else the centre of
   * the first such tile, walking out from it over ground its type can cross (four ways, so nothing is reached through a
   * wall). `Sim.freeSpotNear` is not enough here: to it a type with no authored footprint is no body at all, and no foot
   * unit has one, so it would stand an officer on top of a squad. Here such a body is a disc of half a tile, and a hull
   * the disc its length sweeps. With nothing clear he stays where he is.
   */
  private clearSpotFor(id: number): readonly [Fx, Fx] {
    const sim = this.sim;
    const st = sim.state;
    const type = sim.unitTypes[st.typeIdx[id]];
    const radius = (t: { sepBound: Fx }): Fx => (t.sepBound > HALF ? t.sepBound : HALF);
    const clear = (x: Fx, y: Fx): boolean => {
      for (let j = 0; j < sim.entityCount; j++) {
        if (j === id || st.alive[j] === 0 || st.carriedBy[j] >= 0 || st.garrisonedIn[j] >= 0 || st.tunnelIn[j] >= 0) continue;
        const tj = sim.unitTypes[st.typeIdx[j]];
        if (tj.isAir) continue;
        const need = fx.add(radius(type), radius(tj));
        const dx = fx.abs(fx.sub(st.posX[j], x));
        const dy = fx.abs(fx.sub(st.posY[j], y));
        if (dx < need && dy < need && fx.add(fx.mul(dx, dx), fx.mul(dy, dy)) < fx.mul(need, need)) return false;
      }
      return true;
    };
    const at: readonly [Fx, Fx] = [st.posX[id], st.posY[id]];
    if (type.isAir || clear(at[0], at[1])) return at;
    const mask = type.moveDomain === DOMAIN_VEHICLE ? sim.blockedVehicle : sim.blocked;
    const queue = [fx.toInt(at[1]) * sim.width + fx.toInt(at[0])];
    const seen = new Uint8Array(sim.width * sim.height);
    seen[queue[0]] = 1;
    for (let q = 0; q < queue.length; q++) {
      const tx = queue[q] % sim.width;
      const ty = (queue[q] - tx) / sim.width;
      const x = fx.add(fx.fromInt(tx), HALF);
      const y = fx.add(fx.fromInt(ty), HALF);
      if (clear(x, y)) return [x, y];
      for (const [nx, ny] of [[tx, ty - 1], [tx + 1, ty], [tx, ty + 1], [tx - 1, ty]]) {
        if (nx < 0 || ny < 0 || nx >= sim.width || ny >= sim.height) continue;
        const n = ny * sim.width + nx;
        if (seen[n] !== 0 || mask[n] !== 0) continue;
        seen[n] = 1;
        queue.push(n);
      }
    }
    return at;
  }

  /** Advance the mission one tick. Call immediately after sim.tick(). */
  step(simEvents: SimEvent[]): MissionEvent[] {
    if (this.ended) return [];
    const out: MissionEvent[] = [];
    const tick = this.sim.tickCount;
    // GH-3015: the enemy ids this step's contact events newly identified (a pre-marked placement is added to `identified` at
    // spawn, so it is never in here). A local, not a field: it lives and dies inside this call, so there is nothing to hash,
    // snapshot or clear. Allocated only when an identification happens.
    let fresh: number[] | null = null;
    // GH-976: a win-mode room runs the goals and nothing else (see `stepGoals`).
    if (this.ctx.goalsOnly === true) {
      this.stepGoals(simEvents, tick, out);
      return out;
    }
    // Versus field works: a works-only room settles both sides' works and nothing else (`ctx.worksOnly`).
    if (this.ctx.worksOnly === true) {
      this.stepWorks(simEvents, tick, out);
      return out;
    }
    this.noteTunnelsSeen();

    // Digest sim events: contacts feed locate + first_contact; kills feed
    // veterancy progression.
    for (const e of simEvents) {
      if (e.kind === 'fire' && this.isEnemyFire(e)) this.firstContact = true;
      if (e.kind === 'contact' && e.level === 'identified') {
        if (this.isEnemyContact(e)) this.firstContact = true;
        // GH-707 (the lead, 22 Oct): a wounded man is the same man already spotted, so seeing
        // him pays no intel and counts toward no `locate`.
        if (e.side === 0 && this.sim.state.side[e.target] === 1 && !this.sim.isDown(e.target)) {
          if (!this.identified.has(e.target)) (fresh ??= []).push(e.target);
          this.identified.add(e.target);
          if (e.observer >= 0) this.identifiedBy.set(e.target, e.observer);
          // Intel by doing (D3): the FIRST identification of each enemy settles
          // once, paid only when a real observer made it. A reveal or a
          // pre-marked spawn (observer -1) settles it unpaid, for good (C-R5).
          if (!this.paidIdentified.has(e.target)) {
            this.paidIdentified.add(e.target);
            if (e.observer >= 0) {
              this.intelValue += INTEL_PER_IDENTIFIED;
              out.push({
                kind: 'intelEarned',
                tick,
                amount: INTEL_PER_IDENTIFIED,
                cause: 'identified',
                ref: e.target,
                at: { x: this.sim.state.posX[e.target] >> 16, y: this.sim.state.posY[e.target] >> 16 },
              });
            }
          }
        }
        // Carry-over, produced. The tag joins the ledger the moment any unit of that
        // placement is identified -- no separate mark verb, and no objective needed:
        // intel is what recon *saw*. Partial credit falls out, because sweeping half
        // the ground marks half the tags and the list length is the grade.
        for (const [tag, ids] of this.tags) {
          if (!this.markedThisMission.has(tag) && ids.includes(e.target)) {
            this.markedThisMission.add(tag);
          }
        }
      }
      // GH-7 S2: the ledger, produced (§4.4). A device side 0 identifies marks its tag, as an identified placement does: recon
      // marks a device by finding it, with no objective needed. `mission.devices` is the device table in order (`start()`).
      if (e.kind === 'deviceContact' && e.level === 'identified' && e.side === 0) {
        const tag = this.mission.devices?.[e.device]?.tag;
        if (tag !== undefined) this.markedThisMission.add(tag);
      }
      if (e.kind === 'tunnelContact' && e.level === 'identified' && e.side === 0 && e.observer >= 0) {
        this.routeFoundBy.set(e.tunnel, e.observer);
      }
      if (e.kind === 'woundedDown' && e.parent >= 0 && this.sim.state.side[e.parent] === 0) {
        this.woundedIn.set(e.parent, (this.woundedIn.get(e.parent) ?? 0) + 1);
        this.woundParentOf.set(e.entity, e.parent);
      } else if (e.kind === 'woundRejoined') {
        // The man's ORIGINAL squad earns the rescue, wherever he walked back in; if it is gone, nobody does.
        const parent = this.woundParentOf.get(e.entity);
        if (parent !== undefined && this.sim.state.alive[parent] === 1) this.rescuedBack.set(parent, (this.rescuedBack.get(parent) ?? 0) + 1);
      }
      // E12: a civilian the player rescued, for an active evacuation that counts rescues, is counted out like an arrival,
      // and only once he is OUT alive (carrier evacuation or aid-post discharge): never at admission (lead, 20 Nov).
      if (
        e.kind === 'woundEvacuated' &&
        e.side === 0 &&
        this.sim.state.side[e.entity] === 2 &&
        this.rescueCounts(e.entity) &&
        this.civFlight.countRescued(e.entity)
      ) {
        out.push({ kind: 'evacuated', tick, entity: e.entity });
      }
      if (e.kind === 'destroyed' && e.by >= 0) {
        this.kills.set(e.by, (this.kills.get(e.by) ?? 0) + 1);
        if (this.sim.state.side[e.by] === 0) this.contributed.add(e.by);
      }
      // Deliberately a SECOND branch rather than an `else`/extension of the
      // one above: that one answers "who gets the kill" and is rightly gated
      // on there being a killer; this one answers "what did the player lose"
      // and must fire for a death with no killer at all. `destroy()` clears
      // `alive` but leaves `side` and `typeIdx` untouched (sim.ts:4833-4847),
      // so both are still readable here, one tick's-worth of statements later.
      // N3 Task 3: a human-held side 1 (a versus room's second seat) loses units too. The
      // default table holds side 1 by the machine, so single-player emits side 0 alone.
      if (e.kind === 'destroyed' && this.isPlayerLoss(e.entity)) {
        out.push({
          kind: 'unitLost',
          tick,
          entity: e.entity,
          side: this.sim.state.side[e.entity],
          unit: this.sim.unitTypes[this.sim.state.typeIdx[e.entity]].id,
        });
      }
    }

    // Income (F2): the base rate to side 0, halved while a live convoy is cut (D2), and every
    // held zone to its holder, halved while its own line is cut (D1, D3, D6). Exact integer
    // accrual: a full source adds 2 * rate units of 1/2400 a tick (rate per minute / 1200
    // ticks a minute), a halved one adds rate.
    this.stepIncome(simEvents, tick, out);
    // Intel is NOT accrued here. There is no per-minute trickle (G3 Q1, lead 4 Oct):
    // it is earned by doing, at the two places that pay it -- the first identification
    // of an enemy (the contact digest above) and an objective's completion
    // (`payObjective`).
    this.stepProduction(tick, out);

    this.stepRoe(simEvents, tick, out);
    this.stepWorks(simEvents, tick, out);
    this.stepCivilians();
    this.stepPatrols();
    this.stepTriggers(tick, out, simEvents, fresh);
    this.stepAbductions(tick, out);
    this.stepWaves(tick, out);
    this.stepHighGround(tick, out);
    // Guarded: `splice(0)` allocates an array every call, and this runs every tick.
    if (this.pendingIntelEvents.length > 0) {
      for (const ev of this.pendingIntelEvents.splice(0)) out.push(ev);
    }
    for (const id of this.externallyCompleted.splice(0)) {
      out.push({ kind: 'objective', tick, id, status: 'complete' });
    }
    this.stepObjectives(tick, out);
    this.checkEnd(tick, out);
    return out;
  }

  // ------------------------------------------------------------- win modes (GH-976)

  /**
   * One tick of a goals-only room (`ctx.goalsOnly`, a versus WIN MODE): the objectives and nothing else.
   * No income, production, ROE, triggers, waves, patrols or high ground, and no `checkEnd`: `outcome.ts`
   * reads `sideWon` and decides the match, as it does for an economy room. What runs is
   *   1. the zone states, in the one pass income uses (`zoneStates`), with their `zoneHolder` events on
   *      change -- the holder rule a `score` is built on, and no recheck of corridors (a score zone has no
   *      line to cut);
   *   2. the value of every unit that died, credited to the OTHER side's `score` (integer: value x
   *      per_value_destroyed x SCORE_PER_VALUE);
   *   3. the held-zone points, `per_min` score units a tick to the holder, never to a contested zone;
   *   4. `stepObjectives`, which completes a `raze`, `capture`, `hold_for` or `score`.
   * Every word it writes is an `ObjectiveState` field the snapshot schema and `digest()` already carry; the one added
   * for modes is `completeTick` (the tick an objective completed on), a snapshot row folded into `digest()` here only.
   */
  private stepGoals(simEvents: SimEvent[], tick: number, out: MissionEvent[]): void {
    const zones = this.incomeZoneList;
    if (zones.length > 0) {
      zoneStates(this.holdView, this.sim.width, this.sim.height, this.zoneTiles, this.zoneRects, this.zoneStateOut);
      for (let k = 0; k < zones.length; k++) {
        const z = zones[k];
        const s = asZoneState(this.zoneStateOut[k]);
        if (s === z.state) continue;
        z.state = s;
        const holder: Holder = s === ZONE_CONTESTED ? -1 : s;
        z.holder = holder;
        out.push({ kind: 'zoneHolder', tick, zone: z.zone, holder, contested: s === ZONE_CONTESTED });
      }
    }
    for (let i = 0; i < this.objectives.length; i++) {
      const o = this.objectives[i];
      const sc = o.def.score;
      if (sc === undefined || o.status !== 'active') continue;
      const side = o.def.side === 1 ? 1 : 0;
      for (let j = 0; j < sc.zones.length; j++) {
        for (let k = 0; k < zones.length; k++) {
          if (zones[k].zone === sc.zones[j].zone) {
            if (zones[k].holder === side) o.holdTicks += sc.zones[j].per_min;
            break;
          }
        }
      }
      if (sc.per_value_destroyed === 0) continue;
      for (let e = 0; e < simEvents.length; e++) {
        const ev = simEvents[e];
        if (ev.kind !== 'destroyed') continue;
        // The OTHER side's loss is this side's gain; a civilian (side 2) or a stray is nobody's.
        const victim = this.sim.state.side[ev.entity];
        if ((victim !== 0 && victim !== 1) || victim === side) continue;
        const unitValueOf = this.ctx.unitValueOf;
        if (unitValueOf === undefined) continue;
        const value = unitValueOf(this.sim.unitTypes[this.sim.state.typeIdx[ev.entity]].id);
        o.holdTicks += value * sc.per_value_destroyed * SCORE_PER_VALUE;
      }
    }
    // GH-976 R0.7: the flag objectives wait for the bell. Nothing in a flag room scores before it (steps 1-3 write no points
    // there), so this one early return is the whole rule; the hold clock starts at the bell, not at tick 0.
    if (this.sim.setupActive) return;
    this.stepObjectives(tick, out);
  }

  /** Whether `side` has completed a PRIMARY objective of its own (GH-976): the room's win test. */
  sideWon(side: 0 | 1): boolean {
    for (let i = 0; i < this.objectives.length; i++) {
      const o = this.objectives[i];
      if (o.def.primary && (o.def.side ?? 0) === side && o.status === 'complete') return true;
    }
    return false;
  }

  /** The tick at which `side` completed its first primary objective, or -1 while it has completed none (GH-976 P2).
   *  The first side to finish wins a mode room, so two sides that finish inside one hash window are told apart here. */
  completeTickOf(side: 0 | 1): number {
    let best = -1;
    for (let i = 0; i < this.objectives.length; i++) {
      const o = this.objectives[i];
      if (!o.def.primary || (o.def.side ?? 0) !== side || o.status !== 'complete') continue;
      if (best < 0 || o.completeTick < best) best = o.completeTick;
    }
    return best;
  }

  /** `side`'s points in a points race, whole (the integer part of the 1/1200ths), or 0 with no `score`. */
  scoreOf(side: 0 | 1): number {
    return (this.scoreUnitsOf(side) / SCORE_UNITS) | 0;
  }

  /** `side`'s points in 1/1200ths, summed over its `score` objectives: the exact integer the race runs on. */
  scoreUnitsOf(side: 0 | 1): number {
    let n = 0;
    for (let i = 0; i < this.objectives.length; i++) {
      const o = this.objectives[i];
      if (o.def.score !== undefined && (o.def.side ?? 0) === side) n += o.holdTicks;
    }
    return n;
  }

  // ------------------------------------------------------------- held ground

  /**
   * F4: per line, side 0's lines then side 1's. A dead camp loses its line first (D4: the item
   * in progress is lost, not refunded, queued items refunded, the rally goes with it), read
   * before the advance so a camp that dies on its item's finishing tick delivers nothing. Then
   * one tick of the line (Task 4 supplies the contest flag) and a finished item spawns at the
   * line's exit, beside the camp that built it, with `built` carrying the line's side.
   */
  private stepProduction(tick: number, out: MissionEvent[]): void {
    for (let side = 0; side < 2; side++) {
      const lines = this.lines[side as 0 | 1];
      for (let k = 0; k < lines.length; k++) {
        const line = lines[k];
        if (!this.lineAlive(line)) {
          if (line.current !== null) {
            cancel(line, -1); // D4: the item in progress is lost, not refunded
            for (let it = cancel(line, -1); it !== null; it = cancel(line, -1)) this.refund(line.side, it);
          }
          line.rally = null;
          continue;
        }
        const done = advance(line, line.current !== null && this.lineIsContested(line));
        if (done === null) continue;
        // `origin` is the same channel a carrier's passengers use. With no camp (side 0's
        // `player_start` line) it is undefined and the placement falls through, unchanged.
        const group = line.side === 1 ? this.mission.enemy?.production?.group : undefined;
        const ids = this.spawnPlacement(
          group === undefined ? { unit: done.unit, count: 1 } : { unit: done.unit, count: 1, group },
          line.side,
          line.anchor >= 0 ? this.sim.structureExit(line.anchor) : undefined,
          true
        );
        if (ids.length === 0) {
          // No entity ids left (capacity). Nothing deployed, so nothing was built: the price
          // goes back and no `built` event is raised.
          this.refund(line.side, done);
          continue;
        }
        // GH-1007 R1: an air carrier built at a camp stands on the pad (LANDED) when the footprint
        // is clear, and the rally below lifts it; otherwise it spawns airborne as before.
        // GH-3261: and an aircraft that flies sorties comes home to this camp.
        if (line.anchor >= 0) this.sim.setSortieHome(ids[0], line.anchor);
        this.sim.settleOnGround(ids[0]);
        // D5: a rally point is a no-sweep attack-move, queued on the deploy tick. `sweep` is left
        // off on purpose: an arrived attack-mover holds (sweepOrder 0, #537).
        if (line.rally !== null && ids.length > 0) {
          this.sim.queueCommand({ kind: 'attackMove', ids, x: line.rally.x, y: line.rally.y });
        }
        out.push({ kind: 'built', tick, unit: done.unit, side: line.side });
      }
    }
    this.stepEnemyBuy();
  }

  /**
   * F2 Task 7. Zone states every tick, in one pass over the units (`zoneStates`, F2 Task 11);
   * routes and cuts at a recheck: every CORRIDOR_RECHECK_TICKS, the step that digests a
   * `structureDestroyed` (the blocked mask changed, so rubble may open a route), and the tick a
   * zone's holder changes (its rear changed). Events on change only. Then pay. No allocation
   * on any of these paths beyond the events themselves and a route whose inputs changed.
   */
  private stepIncome(simEvents: SimEvent[], tick: number, out: MissionEvent[]): void {
    const zones = this.incomeZoneList;
    let recheck = this.corridorsDirty || tick % CORRIDOR_RECHECK_TICKS === 0;
    for (let i = 0; i < simEvents.length; i++) {
      if (simEvents[i].kind === 'structureDestroyed') recheck = true;
    }
    if (zones.length > 0) {
      zoneStates(this.holdView, this.sim.width, this.sim.height, this.zoneTiles, this.zoneRects, this.zoneStateOut);
    }
    for (let k = 0; k < zones.length; k++) {
      const z = zones[k];
      const s = asZoneState(this.zoneStateOut[k]);
      if (s === z.state) continue;
      z.state = s;
      const holder: Holder = s === ZONE_CONTESTED ? -1 : s;
      if (holder !== z.holder) {
        z.holder = holder;
        recheck = true;
      }
      out.push({ kind: 'zoneHolder', tick, zone: z.zone, holder, contested: s === ZONE_CONTESTED });
    }
    if (recheck && (zones.length > 0 || this.convoy !== null)) this.recheckCorridors(tick, out);
    this.corridorsDirty = false;

    const base0 = this.baseUnitsPerTick(0);
    this.purse[0] += base0;
    this.earnedUnits[0] += base0;
    const base1 = this.baseUnitsPerTick(1);
    this.purse[1] += base1;
    this.earnedUnits[1] += base1;
    for (let k = 0; k < zones.length; k++) {
      const z = zones[k];
      if (z.holder < 0) continue;
      const units = z.unitsPerTick;
      this.purse[z.holder] += units;
      this.earnedUnits[z.holder] += units;
      this.zoneEarnedUnits[z.holder] += units;
    }
  }

  /** Every route and what cuts it; a `corridor` event per changed cause. A route is recomputed
   *  only when the terrain or one of its ends changed (F2 Task 11); the cut always is. */
  private recheckCorridors(tick: number, out: MissionEvent[]): void {
    this.syncTerrain();
    this.syncVents();
    this.syncRear(0);
    this.syncRear(1);
    const zones = this.incomeZoneList;
    for (let k = 0; k < zones.length; k++) {
      const z = zones[k];
      let route: Int32Array | null = null;
      let cut: CutCause = null;
      let span: [number, number] | null = null;
      const holder = z.holder;
      if (holder === -1) {
        // C-R19: nobody holds the zone (empty or contested), so it has no line. Its cut resets
        // to null SILENTLY: a `corridor` event saying `cut: null` here would read as "line
        // restored" at the moment the zone is lost. The next held recheck speaks only if its
        // cause differs from null.
        z.route = null;
        z.cutSpan = null;
        z.cut = null;
        continue;
      }
      if (this.rearOk[holder] === 1) {
        route = this.zoneRoute(k, holder);
        cut = corridorCut(this.holdView, route, holder, this.cutSpan);
        span = this.spanOf(z.spanStore);
      }
      z.route = route;
      z.cutSpan = span;
      if (cut !== z.cut) {
        z.cut = cut;
        out.push({ kind: 'corridor', tick, zone: z.zone, cut });
      }
    }
    const convoy = this.convoy;
    const entry = this.convoyEntry;
    if (convoy !== null && entry !== null) {
      let route: Int32Array | null = null;
      let cut: CutCause = null;
      let span: [number, number] | null = null;
      if (this.rearOk[0] === 1) {
        const key = this.convoyRouteKey;
        if (key[0] !== this.terrainVersion || key[1] !== this.rearX[0] || key[2] !== this.rearY[0]) {
          this.rearTile.x = this.rearX[0];
          this.rearTile.y = this.rearY[0];
          this.convoyRouteCache = corridorRoute(this.routeSource, entry, this.rearTile);
          key[0] = this.terrainVersion;
          key[1] = this.rearX[0];
          key[2] = this.rearY[0];
        }
        route = this.convoyRouteCache;
        cut = corridorCut(this.holdView, route, 0, this.cutSpan);
        span = this.spanOf(this.convoySpanStore);
      }
      convoy.route = route;
      convoy.cutSpan = span;
      if (cut !== convoy.cut) {
        convoy.cut = cut;
        out.push({ kind: 'corridor', tick, zone: null, cut });
      }
    }
  }

  /** Zone `k`'s route to `side`'s rear: the cached one while the terrain, the zone's start tile
   *  and the rear are what it was computed from, else computed now and cached. */
  private zoneRoute(k: number, side: 0 | 1): Int32Array | null {
    const ver = this.terrainVersion;
    const w = this.sim.width;
    if (this.zoneFromVersion[k] !== ver) {
      this.zoneFrom[k] = this.zoneStart(this.zoneRects[k]) ? this.fromTile.y * w + this.fromTile.x : -1;
      this.zoneFromVersion[k] = ver;
    }
    const from = this.zoneFrom[k];
    const c = 2 * k + side;
    const key = this.zoneRouteKey;
    const o = 4 * c;
    const rx = this.rearX[side];
    const ry = this.rearY[side];
    if (key[o] !== ver || key[o + 1] !== from || key[o + 2] !== rx || key[o + 3] !== ry) {
      let route: Int32Array | null = null;
      if (from >= 0) {
        this.fromTile.x = from % w;
        this.fromTile.y = (from - this.fromTile.x) / w;
        this.rearTile.x = rx;
        this.rearTile.y = ry;
        route = corridorRoute(this.routeSource, this.fromTile, this.rearTile);
      }
      this.zoneRoutes[c] = route;
      key[o] = ver;
      key[o + 1] = from;
      key[o + 2] = rx;
      key[o + 3] = ry;
    }
    return this.zoneRoutes[c];
  }

  /** Compare the sim's vehicle mask, foot mask and elevation with the runtime's copies, byte
   *  for byte; on any difference copy all three and bump `terrainVersion`, which stales every
   *  field, start, rear and route keyed on it. */
  private syncTerrain(): void {
    const sim = this.sim;
    if (
      this.terrainVersion > 0 &&
      sameBytes(this.seenVehicle, sim.blockedVehicle) &&
      sameBytes(this.seenBlocked, sim.blocked) &&
      sameBytes(this.seenElevation, sim.elevation)
    ) {
      return;
    }
    this.seenVehicle.set(sim.blockedVehicle);
    this.seenBlocked.set(sim.blocked);
    this.seenElevation.set(sim.elevation);
    this.terrainVersion++;
  }

  /** Copy every vent the runtime has not read yet (a vent is fixed by `addTunnel`). Grows the
   *  copy only when a route was added since: never in steady state. */
  private syncVents(): void {
    const n = this.sim.tunnelCount;
    if (n <= this.ventsKnown) return;
    if (this.ventXY.length < 2 * n) {
      const grown = new Int32Array(2 * n);
      grown.set(this.ventXY);
      this.ventXY = grown;
    }
    for (let r = this.ventsKnown; r < n; r++) {
      const v = this.sim.tunnelVent(r);
      this.ventXY[2 * r] = v[0];
      this.ventXY[2 * r + 1] = v[1];
    }
    this.ventsKnown = n;
  }

  /**
   * A side's rear (C-R17) into `rearX`/`rearY`/`rearOk`: the exit tile of its production anchor
   * when it has one, else for side 0 `map.player_start`; side 1 with no anchor has none (its
   * zones are never cut), and so has side 0 with neither (no line to cut). A convoy drives to
   * it, so it must be open on the VEHICLE mask: `structureExit` reads the foot mask, and a
   * boulder or ditch there would make every line 'unreachable' (`openRear`). Re-read only when
   * the anchor or the terrain changed: `structureExit` allocates its answer.
   */
  private syncRear(side: 0 | 1): void {
    const anchor = this.productionAnchor(side);
    if (anchor === this.rearAnchor[side] && this.rearVersion[side] === this.terrainVersion) return;
    this.rearAnchor[side] = anchor;
    this.rearVersion[side] = this.terrainVersion;
    this.rearOk[side] = 0;
    if (anchor >= 0) {
      const e = this.sim.structureExit(anchor);
      this.openRear(side, e[0] >> 16, e[1] >> 16);
      this.rearOk[side] = 1;
      return;
    }
    const ps = this.mission.map.player_start;
    if (side === 0 && ps !== undefined && ps.length >= 2) {
      this.openRear(side, ps[0] | 0, ps[1] | 0);
      this.rearOk[side] = 1;
    }
  }

  /**
   * Side `side`'s rear at the tile nearest (x, y) open on the vehicle mask (F2 Task 11): (x, y)
   * itself when it is open; else the open tile with the smallest squared distance to it, ties to
   * the lowest tile index. The scan walks square rings (Chebyshev radius 1, 2, ...) and keeps
   * going while a ring can still hold something as near as the best so far: every tile on ring
   * `r` is at least `r * r` away, so it stops at the first ring with `r * r` above the best
   * (a corner of ring 3, at 18, does not beat the middle of ring 4's edge, at 16). (x, y) off
   * the map, or no open tile anywhere: (x, y) unchanged, and the line reads 'unreachable'
   * exactly as it did. Every shipped rear is open today (tools/src/income_rear.test.ts), so
   * this moves no shipped answer.
   */
  private openRear(side: 0 | 1, x: number, y: number): void {
    this.rearX[side] = x;
    this.rearY[side] = y;
    const w = this.sim.width;
    const h = this.sim.height;
    const mask = this.sim.blockedVehicle;
    if (x < 0 || y < 0 || x >= w || y >= h || mask[y * w + x] === 0) return;
    const best = this.nearestOpenTile(mask, x, y);
    if (best >= 0) {
      this.rearX[side] = best % w;
      this.rearY[side] = (best - (best % w)) / w;
    }
  }

  /** 1 on the largest stretch of ground open in `mask`, joined edge to edge (a flow field never cuts a corner, so that is
   *  what a unit can drive); the first in tile order among equals. */
  private mainGround(mask: Uint8Array): Uint8Array {
    const w = this.sim.width;
    const n = mask.length;
    const region = new Int32Array(n).fill(-1);
    const queue = new Int32Array(n);
    let best = -1;
    let bestSize = 0;
    for (let start = 0; start < n; start++) {
      if (mask[start] !== 0 || region[start] >= 0) continue;
      region[start] = start;
      queue[0] = start;
      let tail = 1;
      for (let head = 0; head < tail; head++) {
        const t = queue[head];
        const x = t % w;
        for (const u of [x > 0 ? t - 1 : -1, x < w - 1 ? t + 1 : -1, t - w, t + w]) {
          if (u < 0 || u >= n || mask[u] !== 0 || region[u] >= 0) continue;
          region[u] = start;
          queue[tail++] = u;
        }
      }
      if (tail > bestSize) {
        bestSize = tail;
        best = start;
      }
    }
    const out = new Uint8Array(n);
    for (let t = 0; t < n; t++) if (region[t] === best && best >= 0) out[t] = 1;
    return out;
  }

  /** The tile open in `mask` nearest (x, y) by straight-line distance, the lowest tile index among equals; -1 when the
   *  map has none. `openRear`'s rule, shared with a finished unit whose tile is closed to it (GH-3309), which also
   *  passes `only`: the tiles it may take. */
  private nearestOpenTile(mask: Uint8Array, x: number, y: number, only?: Uint8Array): number {
    const w = this.sim.width;
    const h = this.sim.height;
    const maxR = w > h ? w : h;
    let best = -1;
    let bestD = 0;
    for (let r = 1; r <= maxR; r++) {
      if (best >= 0 && r * r > bestD) break;
      for (let ty = y - r; ty <= y + r; ty++) {
        if (ty < 0 || ty >= h) continue;
        const edgeRow = ty === y - r || ty === y + r;
        for (let tx = x - r; tx <= x + r; tx += edgeRow ? 1 : 2 * r) {
          if (tx < 0 || tx >= w || mask[ty * w + tx] !== 0) continue;
          const d = (tx - x) * (tx - x) + (ty - y) * (ty - y);
          const t = ty * w + tx;
          if (only !== undefined && only[t] === 0) continue;
          // Rings are not in index order, so a tie compares the index itself.
          if (best < 0 || d < bestD || (d === bestD && t < best)) {
            best = t;
            bestD = d;
          }
        }
      }
    }
    return best;
  }

  /** Copy the last `corridorCut` span into `store`, or null when it found none. */
  private spanOf(store: [number, number]): [number, number] | null {
    if (this.cutSpan[0] < 0) return null;
    store[0] = this.cutSpan[0];
    store[1] = this.cutSpan[1];
    return store;
  }

  /** The zone tile a route starts from, into `fromTile` (C-R17): the tile open on the vehicle
   *  mask nearest `(x + (w >> 1), y + (h >> 1))`, squared distance, ties to the lowest index.
   *  False when no tile of the zone is open (the route is then 'unreachable'). */
  private zoneStart(rect: readonly [number, number, number, number]): boolean {
    const w = this.sim.width;
    const h = this.sim.height;
    const mask = this.sim.blockedVehicle;
    const cx = rect[0] + (rect[2] >> 1);
    const cy = rect[1] + (rect[3] >> 1);
    let best = -1;
    let bestD = 0;
    for (let y = rect[1] < 0 ? 0 : rect[1]; y < rect[1] + rect[3] && y < h; y++) {
      for (let x = rect[0] < 0 ? 0 : rect[0]; x < rect[0] + rect[2] && x < w; x++) {
        if (mask[y * w + x] !== 0) continue;
        const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        // Row-major scan: a later tile at the same distance has a higher index, so `<` keeps
        // the lowest.
        if (best < 0 || d < bestD) {
          best = y * w + x;
          bestD = d;
        }
      }
    }
    if (best < 0) return false;
    this.fromTile.x = best % w;
    this.fromTile.y = (best - this.fromTile.x) / w;
    return true;
  }

  // ------------------------------------------------------------------ spawns

  /**
   * Refuse to spawn anyone inside a building.
   *
   * A placement's `count` does not stack bodies on one tile: `spawnPlacement`
   * spreads them `SPREAD` apart, so a `count: 3` group occupies its declared
   * tile *plus* two more to the east, and a fourth body starts a second row to
   * the south. That is why checking the declared coordinate proves nothing —
   * a civilian group whose `at` was open street put its middle body inside a
   * mosque, where it could never path out: a family scored against the player
   * that was impossible to rescue. It survived a hand audit and a code review,
   * because both looked only at `at`, and only playing the mission found it.
   *
   * So the engine checks every body, and says which one.
   *
   * Garrison stances are the one exemption, and the caller applies it: a unit
   * ordered into a building is entering it, not trapped in it, and posting a
   * squad at the doorway so it walks in is normal authoring — the spread of a
   * `count: 2` at the door legitimately puts the second body on the building's
   * own tile. Residual risk accepted: an overflowing garrison waits outside,
   * and nothing checks that the tile it waits on is passable.
   */
  private assertGroundClear(unitId: string, bx: Fx, by: Fx, count: number, shift?: Map<number, number>): void {
    // GH-1360 S1: a wheeled or tracked body is also refused a boulder tile (`blocked | boulder`), the wall it
    // would otherwise be born inside. Air flies over a boulder, so only the vehicle move domain reads that mask.
    const own = this.sim.unitTypes[this.ctx.typeIdOf(unitId)];
    const mask = own !== undefined && own.moveDomain === DOMAIN_VEHICLE ? this.sim.blockedVehicle : this.sim.blocked;
    const w = this.sim.width;
    const tileX = (k: number): number => fx.add(bx, (k % 3) * SPREAD) >> 16;
    const tileY = (k: number): number => fx.add(by, ((k - (k % 3)) / 3) * SPREAD) >> 16;
    const closed: number[] = [];
    const clear: number[] = [];
    for (let k = 0; k < count; k++) {
      const tx = tileX(k);
      const ty = tileY(k);
      if (tx < 0 || ty < 0 || tx >= this.sim.width || ty >= this.sim.height) {
        throw new Error(
          `mission ${this.mission.id}: ${unitId} body ${k + 1} of ${count} spawns at ` +
            `(${tx},${ty}), off the ${this.sim.width}x${this.sim.height} map`
        );
      }
      if (mask[ty * w + tx] === 0) clear.push(ty * w + tx);
      else if (shift === undefined) throw this.blockedSpawn(unitId, k, count, tx, ty);
      else closed.push(k);
    }
    if (closed.length === 0) return;
    // GH-3309, GH-3310: play can close an arrival tile (a work over a marker or `player_start`, a camp exit on a
    // boulder), and that must not stop the mission. Each such body takes the nearest tile it can stand on and drive away
    // from, not one another body of this placement stands on; authored placements stay strict.
    const free = this.mainGround(mask);
    for (const t of clear) free[t] = 0;
    for (const k of closed) {
      const near = this.nearestOpenTile(mask, tileX(k), tileY(k), free);
      if (near < 0) throw this.blockedSpawn(unitId, k, count, tileX(k), tileY(k));
      shift?.set(k, near);
      free[near] = 0;
    }
  }

  private blockedSpawn(unitId: string, k: number, count: number, tx: number, ty: number): Error {
    return new Error(
      `mission ${this.mission.id}: ${unitId} body ${k + 1} of ${count} spawns at ` +
        `(${tx},${ty}), which is blocked. A placement spreads its bodies 1.25 tiles ` +
        `apart, so a clear declared position does not mean clear ground`
    );
  }

  /**
   * GH-1360 S3b: stand the starting force in its layout (design 2026-11-15-unit-spacing-design.md, section 3.2). The
   * bodies are already spawned at their authored positions; this moves them (`placeAtStart`) and nothing else, so
   * spawn order, ids and every per-entity RNG stream are unchanged.
   *
   * `assembly`: `startLayout` over the compiled template. `authored`: every body keeps its `at` unless it overlaps a
   * body before it, when it takes the free spot from there. Either way the free spot is `Sim.freeSpotNear` at the
   * start reach, with every body this call has not placed yet skipped (it still stands where the author put it, and
   * must not block the spots handed out), and an answer equal to the request read as "no spot".
   */
  private layStartingForce(ids: readonly number[]): readonly StartPlacement[] {
    const mode = this.mission.start_layout;
    if (mode !== 'assembly' && mode !== 'authored') {
      throw new Error(`mission ${this.mission.id}: start_layout "${String(mode)}" is not "assembly" or "authored"`);
    }
    const sim = this.sim;
    const st = sim.state;
    const skip = new Uint8Array(sim.capacity);
    for (const id of ids) skip[id] = 1;
    const placed = (o: StartPlacement): void => {
      if (skip[o.id] === 0) return;
      sim.placeAtStart(o.id, o.x, o.y, o.face);
      skip[o.id] = 0;
    };
    const freeSpot = (id: number, x: Fx, y: Fx, others: readonly StartPlacement[], face: number): readonly [Fx, Fx] | null => {
      for (const o of others) placed(o);
      const spot = sim.freeSpotNear(x, y, st.typeIdx[id], 0, START_FREE_SPOT_REACH, face, skip);
      // `freeSpotNear` echoes the request when nothing passes: that is "no spot", never a spot.
      return spot[0] === x && spot[1] === y ? null : spot;
    };
    if (mode === 'authored') {
      const report: StartPlacement[] = [];
      for (const id of ids) {
        const x = st.posX[id];
        const y = st.posY[id];
        const face = st.facing[id];
        // Only the bodies before this one stand where they will stay; it and every later one are skipped.
        const spot = freeSpot(id, x, y, [], face);
        skip[id] = 0;
        if (spot !== null) sim.placeAtStart(id, spot[0], spot[1], face);
        report.push({ id, x: st.posX[id], y: st.posY[id], face, how: spot === null ? 'authored' : 'free' });
      }
      return report;
    }
    const tpl = this.ctx.startLayout;
    if (tpl === undefined) {
      throw new Error(`mission ${this.mission.id}: start_layout "assembly" needs ctx.startLayout (the compiled data/layouts/assembly.json)`);
    }
    const bodies: StartBody[] = ids.map((id) => {
      const t = sim.unitTypes[st.typeIdx[id]];
      const vehicle = !t.isAir && t.moveDomain === DOMAIN_VEHICLE;
      return { id, domain: vehicle ? 1 : 0, cls: t.fmClass, vehicle, air: t.isAir, x: st.posX[id], y: st.posY[id] };
    });
    const front = this.startFront(ids);
    // A free spot is placed facing the front, as `startLayout` faces it.
    const faceFront = startFaceOf(front);
    const out = startLayout(
      {
        width: sim.width,
        height: sim.height,
        masks: [sim.blocked, sim.blockedVehicle],
        cover: sim.cover,
        front,
        bodies,
        freeSpot: (id, x, y, others) => freeSpot(id, x, y, others, faceFront),
      },
      tpl,
    );
    for (const o of out) sim.placeAtStart(o.id, o.x, o.y, o.face);
    return out;
  }

  /** The axis the starting force faces: the authored `start_front`, else derived (`startFrontDerivations`). */
  private startFront(ids: readonly number[]): StartFront {
    const f = this.mission.start_front;
    if (f !== undefined) {
      if (f !== 'N' && f !== 'E' && f !== 'S' && f !== 'W') {
        throw new Error(`mission ${this.mission.id}: start_front "${f}" is not N, E, S or W`);
      }
      return f;
    }
    const st = this.sim.state;
    const pts: [Fx, Fx][] = ids.map((id) => [st.posX[id], st.posY[id]]);
    return startFrontDerivations(this.mission, this.ctx, this.sim.width, this.sim.height, pts).chosen;
  }

  /**
   * GH-73 (B1), design §2.3: hand the sim the tiles a player run may not cut apart, once, at start: `player_start`, every
   * wave entry's marker, `supply_entry`, each objective zone's centre tile and each production line's exit, in that order.
   * A line a forward camp appends later adds its own (`appendLine`). The sim snaps each to open ground and folds the table
   * into hash() only once a run is accepted, so registering it moves nothing in a world without one. A marker this
   * mission names but the map lacks is reported where it is used, not here: it is skipped.
   */
  private registerSealAnchors(): void {
    const { tiles, add } = this.sealAnchorTiles();
    for (const side of [0, 1] as const) {
      for (const line of this.lines[side]) {
        if (line.anchor < 0) continue;
        const [ex, ey] = this.sim.structureExit(line.anchor);
        add(ex >> 16, ey >> 16);
      }
    }
    this.sim.setSealAnchors(tiles);
  }

  /** The seal anchors that come from the mission itself, in registration order (player_start, wave `from` markers, the supply
   *  entry, objective zone centres), one a tile, each with its kind (GH-73 B3); `add` appends more with the same de-duplication.
   *  Pure: it reads the mission and the context, never the sim's table. */
  private sealAnchorTiles(): { tiles: [number, number][]; kinds: SealAnchorKind[]; add: (x: number, y: number) => void } {
    const tiles: [number, number][] = [];
    const w = this.sim.width;
    const h = this.sim.height;
    // One anchor a tile: every unit entry of every wave names its `from` marker, so the same tile comes up many times.
    const seen = new Set<number>();
    const kinds: SealAnchorKind[] = [];
    let kind: SealAnchorKind = 'start';
    const add = (x: number, y: number): void => {
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= w || y >= h || seen.has(y * w + x)) return;
      seen.add(y * w + x);
      tiles.push([x, y]);
      kinds.push(kind);
    };
    const marker = (name: string | undefined): void => {
      const m = name === undefined ? undefined : this.ctx.markers[name];
      if (m !== undefined) add(m[0], m[1]);
    };
    const ps = this.mission.map.player_start;
    if (ps !== undefined && ps.length >= 2) add(ps[0] | 0, ps[1] | 0);
    kind = 'wave';
    for (const wave of this.mission.enemy?.waves ?? []) for (const u of wave.units) marker(u.from);
    kind = 'supply';
    marker(this.mission.resources?.supply_entry);
    kind = 'objective';
    for (const o of this.mission.objectives) {
      const name = o.type === 'escort' ? o.zone : o.type === 'capture' || o.type === 'hold_for' || o.type === 'raze' || o.type === 'collapse' || o.type === 'evacuate_before' ? o.target : undefined;
      const z = name === undefined ? undefined : this.ctx.zones[name];
      if (z !== undefined) add(z[0] + ((z[2] - (z[2] % 2)) / 2), z[1] + ((z[3] - (z[3] % 2)) / 2));
    }
    kind = 'line';
    return { tiles, kinds: [...kinds], add };
  }

  private markerPos(name: string): [Fx, Fx] {
    const m = this.ctx.markers[name];
    if (!m) throw new Error(`mission ${this.mission.id}: unknown marker "${name}"`);
    return [fx.add(fx.fromInt(m[0]), HALF), fx.add(fx.fromInt(m[1]), HALF)];
  }

  private zone(name: string | undefined): readonly number[] | undefined {
    return name ? this.ctx.zones[name] : undefined;
  }

  /** Sim route index for an authored tunnel id. `ctx.tunnels` is positional:
   *  entry r describes the route `addTunnel` registered as index r. Throws
   *  on an unknown id, and on an id the sim never registered — both are
   *  load-time wiring faults that must not spawn half a placement. */
  private tunnelIndex(id: string): number {
    const routes = this.ctx.tunnels ?? [];
    for (let r = 0; r < routes.length; r++) {
      if (routes[r].id === id) {
        if (r >= this.sim.tunnelCount) {
          throw new Error(
            `mission ${this.mission.id}: tunnel "${id}" is in the map data but was ` +
              `never registered with the sim`
          );
        }
        return r;
      }
    }
    throw new Error(`mission ${this.mission.id}: unknown tunnel "${id}"`);
  }

  /**
   * Spawn a carrier's authored passengers and seat them.
   *
   * A refusal is a mission authoring error -- over capacity, or a type that cannot
   * ride -- and throws rather than leaving a half-loaded truck, because a mission
   * that quietly delivers two of three squads is a bug that only shows up in
   * playtesting. `pnpm validate:data` is meant to catch all of these first; this
   * is the backstop that makes sure it did.
   */
  private embarkPassengers(
    carrier: number,
    passengers: readonly PlacementJson[],
    side: number,
    soft: boolean,
  ): void {
    const at: readonly [Fx, Fx] = [this.sim.state.posX[carrier], this.sim.state.posY[carrier]];
    for (const q of passengers) {
      if (q.passengers) {
        throw new Error(
          `mission ${this.mission.id}: ${q.unit} is a passenger and cannot carry passengers itself`,
        );
      }
      // A runtime carrier's riders (`soft`) skip the ground check: each is seated the moment he exists, so his spread
      // tile, which may be closed or off the map beside a carrier that was moved, is never stood on (GH-3310).
      for (const pid of this.spawnPlacement(q, side, at, false, soft)) {
        if (!this.sim.embarkAtSpawn(carrier, pid)) {
          throw new Error(
            `mission ${this.mission.id}: cannot seat ${q.unit} in ${this.mission.id}'s carrier ` +
              `-- out of seats, or the type cannot ride`,
          );
        }
      }
    }
  }

  /**
   * F4 Task 9. Price `enemy.production.menu` once through `ctx.unitInfo(unit, 1)` and point every
   * side-1 line at the authored `rally` marker. A menu entry the catalogue does not know, or one
   * that costs intel (side 1 has none), is a wiring fault and throws. No `enemy.production`: no
   * menu, so side 1 never buys, whatever its purse (D7).
   */
  private buildEnemyMenu(): void {
    const prod = this.mission.enemy?.production;
    if (prod === undefined) return;
    for (const unit of prod.menu) {
      const info = this.ctx.unitInfo?.(unit, 1);
      if (info === undefined || info === null) {
        throw new Error(`mission ${this.mission.id}: enemy.production.menu names "${unit}", which side 1 cannot build`);
      }
      if ((info.intel ?? 0) > 0) {
        throw new Error(`mission ${this.mission.id}: enemy.production.menu names "${unit}", which costs intel (side 1 has none)`);
      }
      this.enemyMenu.push({
        unit,
        logistics: info.logistics,
        intel: 0,
        population: info.population,
        buildTicks: info.buildTimeS * TICKS_PER_SECOND,
      });
    }
    let minCost = this.enemyMenu.length > 0 ? this.enemyMenu[0].logistics : 0;
    for (const it of this.enemyMenu) if (it.logistics < minCost) minCost = it.logistics;
    this.enemyMinCost = minCost;
    for (let k = 0; k < this.lines[1].length; k++) {
      this.enemyLast.push(-1);
      if (prod.rally !== undefined) {
        const [rx, ry] = this.markerPos(prod.rally);
        if (!this.setRally(k, rx, ry, 1)) {
          throw new Error(`mission ${this.mission.id}: enemy.production.rally "${prod.rally}" is not an open tile`);
        }
      }
    }
  }

  /**
   * D8. Once a tick, after the lines advance: each idle, living side-1 line asks `spendDown` and
   * buys through the same `requestBuild(unit, line, 1)` a player's click takes (LD6 ask 10): no
   * second spend path. `last` moves on the ask, not on success, so a unit the gate or the cap
   * refuses is passed over rather than retried every tick.
   */
  private stepEnemyBuy(): void {
    const menu = this.enemyMenu;
    if (menu.length === 0) return;
    if (this.logisticsOf(1) < this.enemyMinCost) return;
    const lines = this.lines[1];
    const cap = this.popCap(1);
    for (let k = 0; k < lines.length; k++) {
      const line = lines[k];
      if (!this.lineAlive(line) || line.current !== null) continue;
      const room = cap === null ? null : cap - this.population(1);
      const i = spendDown(menu, this.enemyLast[k], this.logisticsOf(1), room, true);
      if (i === null) continue;
      this.enemyLast[k] = i;
      this.requestBuild(menu[i].unit, k, 1);
    }
  }

  /**
   * One production line per standing production structure of each side, in structure index
   * order (map and mission structures alike); a side-0 mission with none gets one `player_start`
   * line (D2). A side with more than MAX_PRODUCTION_LINES is a wiring fault and throws.
   */
  private buildLines(): void {
    for (let s = 0; s < this.sim.structureCount; s++) {
      const side = this.sim.structureProducesFor(s);
      if (side !== 0 && side !== 1) continue;
      this.lines[side].push({ side, anchor: s, queue: [], current: null, ticksLeft: 0, rally: null });
    }
    for (const side of [0, 1] as const) {
      if (this.lines[side].length > MAX_PRODUCTION_LINES) {
        throw new Error(
          `mission ${this.mission.id}: ${this.lines[side].length} production structures for side ${side}, at most ${MAX_PRODUCTION_LINES}`
        );
      }
    }
    if (this.lines[0].length === 0 && this.mission.map.player_start !== undefined) {
      this.lines[0].push({ side: 0, anchor: -1, queue: [], current: null, ticksLeft: 0, rally: null });
    }
    this.authoredLines0 = this.lines[0].length;
  }

  /**
   * Raise this mission's own buildings. The map grid cannot express these: it
   * is shared by every mission that names the file, and a camp belongs to one
   * mission. Everything else about them is identical to a map-parsed
   * structure -- same catalogue, same `addStructure`, same HP and rubble.
   */
  private raiseMissionStructures(): void {
    for (const spec of this.mission.structures ?? []) {
      const ti = this.sim.structureTypes.findIndex((t) => t.id === spec.type);
      if (ti < 0) {
        throw new Error(`mission ${this.mission.id}: unknown structure type "${spec.type}"`);
      }
      const [w, h] = spec.size ?? [2, 2];
      const [ox, oy] = spec.at;  // length pinned to 2 by mission.schema.json
      // `side` is a plain number in the JSON type (a literal union breaks JSON-module call
      // sites); the schema enum is the authority, narrowed here to the only two sides.
      if (spec.side !== undefined && spec.side !== 0 && spec.side !== 1) {
        throw new Error(`mission ${this.mission.id}: ${spec.type} has side ${spec.side}, expected 0 or 1`);
      }
      const side: 0 | 1 | undefined = spec.side;
      // Field works (#277, D2): the owner, the placement's over the type's. Same narrowing as
      // `side`; absent, addStructure takes the type's own default.
      if (spec.owner !== undefined && spec.owner !== -1 && spec.owner !== 0 && spec.owner !== 1) {
        throw new Error(`mission ${this.mission.id}: ${spec.type} has owner ${spec.owner}, expected -1, 0 or 1`);
      }
      const opts = spec.owner !== undefined ? { owner: spec.owner } : undefined;
      const tiles: number[] = [];
      for (let y = oy; y < oy + h; y++) {
        for (let x = ox; x < ox + w; x++) {
          if (x < 0 || y < 0 || x >= this.sim.width || y >= this.sim.height) {
            throw new Error(
              `mission ${this.mission.id}: ${spec.type} tile (${x},${y}) is off the map`
            );
          }
          // Silent corruption otherwise: addStructure overwrites structureOfTile,
          // so a camp dropped on a house would orphan the house's own tiles.
          if (this.sim.structureAt(x, y) >= 0) {
            throw new Error(
              `mission ${this.mission.id}: ${spec.type} at (${ox},${oy}) overlaps an existing building at (${x},${y})`
            );
          }
          tiles.push(y * this.sim.width + x);
        }
      }
      // A per_tile type is a RUN of single-tile structures, exactly as the
      // map loader raises it from a row of symbols (`@lions/data` parseMap):
      // one body per tile, each with its own hit points, so a fence can be
      // breached in one place and drawn one segment per tile. Until
      // 2026-09-06 this path raised one footprint-sized structure whatever the
      // type, and a 6x1 fence came up as a single panel on a six-tile pad.
      if (this.sim.structureTypes[ti].perTile) {
        for (const t of tiles) {
          const id = this.sim.addStructure(ti, [t], opts);
          if (side !== undefined) this.sim.setStructureProducesFor(id, side);
        }
      } else {
        const id = this.sim.addStructure(ti, tiles, opts);
        if (side !== undefined) this.sim.setStructureProducesFor(id, side);
      }
    }
  }

  private spawnPlacement(
    p: PlacementJson,
    side: number,
    origin?: readonly [Fx, Fx],
    soft = false,
    /** A rider of a runtime carrier, never checked against the ground it is seated from. */
    seated = false
  ): number[] {
    // A runtime spawn (wave, spawn/reinforce trigger, production deploy) at the sim's entity
    // capacity is skipped per PLACEMENT (whole, never half-placed), rather than thrown. A wave with no body
    // spawned raises no wave event and no say; a spawn/reinforce trigger still shows its own label.
    // It reads only integers the sim already hashes, so both peers refuse on the same tick.
    // Start-time placements stay strict: a force that does not fit is an authoring error.
    if (soft) {
      let bodies = p.count;
      for (const q of p.passengers ?? []) bodies += p.count * q.count;
      if (this.sim.capacity - this.sim.entityCount < bodies) return [];
    }
    let bx: Fx;
    let by: Fx;
    if (origin !== undefined) {
      // A passenger spawns on its carrier. Position hardly matters -- embarkAtSpawn
      // snaps it onto the hull -- but taking it from the carrier keeps a passenger
      // placement from needing an `at` or a `marker` of its own.
      [bx, by] = origin;
    } else if (p.marker !== undefined) {
      [bx, by] = this.markerPos(p.marker);
    } else if (p.at !== undefined) {
      bx = fx.from(p.at[0]);
      by = fx.from(p.at[1]);
    } else {
      const ps = this.mission.map.player_start;
      if (!ps) throw new Error(`mission ${this.mission.id}: placement of ${p.unit} has no position`);
      bx = fx.from(ps[0]);
      by = fx.from(ps[1]);
    }
    const facing = p.facing_deg !== undefined ? fx.div(fx.from(p.facing_deg), fx.fromInt(360)) & 0xffff : 0;
    const typeIdx = this.ctx.typeIdOf(p.unit);

    // Ledger draw (GDD §6): survivors come back with their veterancy. A
    // sparse roster fields fewer units; a gutted one fields a single fresh
    // remnant — harder mission, never a broken one. A campaign that has not
    // produced a roster yet (key absent) is a fresh start, not a degraded one.
    const hasRoster = this.ctx.ledger?.['roster.surviving_units'] !== undefined;
    let drawn: (LedgerRosterEntry | null)[];
    if (side === 0 && p.from_ledger === true && hasRoster) {
      drawn = [];
      for (let k = 0; k < p.count; k++) {
        const idx = this.rosterPool.findIndex((r) => r.type === p.unit);
        if (idx < 0) break;
        drawn.push(this.rosterPool[idx]);
        this.rosterPool.splice(idx, 1);
      }
      if (drawn.length === 0) drawn = [null];
    } else {
      drawn = new Array<LedgerRosterEntry | null>(p.count).fill(null);
    }

    // Resolved before any body spawns: a bad route id is an authoring error
    // and must not leave half a placement standing.
    const tunnelIdx = p.in_tunnel !== undefined ? this.tunnelIndex(p.in_tunnel) : -1;
    // Same rule, same reason, for the route this placement digs.
    const digsIdx = p.digs !== undefined ? this.tunnelIndex(p.digs) : -1;

    // Buried and loaded cannot coexist: the hull fits the shaft, the riders
    // do not, and every containment guard keys on the rider's own tunnelIn —
    // which would stay -1 while stepTransport pinned it to a buried hull.
    // Refused rather than silently unloaded, because the unload would put
    // the squad on a cosmetic tile that was never ground-checked.
    if (tunnelIdx >= 0 && p.passengers) {
      throw new Error(
        `mission ${this.mission.id}: ${p.unit} cannot carry passengers into a tunnel -- ` +
          `a placement is either in_tunnel or loaded, never both`,
      );
    }

    // A garrisoning placement is exempt: it is ordered into a building and walks
    // in on the first ticks, so standing on its tile at spawn is the job, not a
    // trap. A buried placement is exempt too: its bodies occupy the route, not
    // the declared tile, and they come back up at the vent — surface clearance
    // where they were authored proves nothing. Everything else must land on
    // ground it can move off.
    // A runtime spawn moves a body off ground play has closed (GH-3309, GH-3310); a placement at start never does.
    const shifted = soft ? new Map<number, number>() : undefined;
    if (p.stance?.kind !== 'garrison' && tunnelIdx < 0 && !seated) {
      this.assertGroundClear(p.unit, bx, by, drawn.length, shifted);
    }

    // GH-1438 E6: only an enemy placement fires on civilians. `start()` refuses the flag on every player and civilian
    // placement it can see (the starting force, the crowd, every `reinforce`, and every passenger of any of them), so this
    // guard is never reached mid-mission.
    if (p.fires_on_civilians === true && side !== 1) {
      throw new Error(`mission ${this.mission.id}: ${p.unit} is a side-${side} placement; only an enemy placement takes fires_on_civilians`);
    }

    const ids: number[] = [];
    for (let k = 0; k < drawn.length; k++) {
      const ox = (k % 3) * SPREAD;
      const oy = ((k - (k % 3)) / 3) * SPREAD;
      const origin = drawn[k];
      let x = fx.add(bx, ox);
      let y = fx.add(by, oy);
      const moved = shifted?.get(k);
      if (moved !== undefined) {
        const col = moved % this.sim.width;
        x = fx.add(fx.fromInt(col), HALF);
        y = fx.add(fx.fromInt((moved - col) / this.sim.width), HALF);
      }
      const id = this.sim.spawn(typeIdx, side, x, y, facing, origin?.veterancy ?? 0);
      ids.push(id);
      if (origin !== null) this.entityRoster.set(id, origin);
      // Each carrier gets the declared load, not a share of it.
      if (p.passengers) this.embarkPassengers(id, p.passengers, side, soft);
      (side === 0 ? this.playerIds : side === 1 ? this.enemyIds : this.civIds).push(id);
      if (p.group) {
        const g = this.groups.get(p.group) ?? [];
        g.push(id);
        this.groups.set(p.group, g);
      }
      if (p.tag) {
        const t = this.tags.get(p.tag) ?? [];
        t.push(id);
        this.tags.set(p.tag, t);
      }
      // Below ground from tick zero. putInTunnel owns the tunnelIn/occupant
      // invariant; the spawn position above is cosmetic for a buried body.
      if (tunnelIdx >= 0) this.sim.putInTunnel(id, tunnelIdx);
      // The route's digger from tick zero. assignDigger keeps one digger per
      // route, so on an unvalidated count > 1 the last body silently wins —
      // validate_data.mjs refuses such a placement before it ships.
      if (digsIdx >= 0) this.sim.assignDigger(digsIdx, id);
      // GH-1438 E6: the enemy's fire on the crowd, by placement (side checked above, before any body spawned).
      if (p.fires_on_civilians === true) this.sim.setCivFire(id);
      // Carry-over, consumed. A placement recon marked last mission is already known:
      // it spawns visible, and it does not get to spring an ambush. This is what makes
      // a thorough recon worth doing -- and why one mission file plays differently by
      // ledger, with no per-outcome variants to author.
      const preMarked = p.tag !== undefined && this.marked.has(p.tag);
      // A buried placement is exempt from BOTH books: last mission's recon
      // saw where the route ran, not who is inside it today, and identifying
      // a body through three metres of earth would complete a `locate` at
      // t=0 against a unit nobody can see or reach. The tunnel contact
      // ladder is the only channel for knowing about a tunnel.
      if (preMarked && side === 1 && tunnelIdx < 0) {
        // Two different books. `identified` is this runtime's own, which is what
        // `locate` objectives read; the sim's contact state is what the renderer draws
        // and what the combat model may shoot at. Writing only the first is how a
        // pre-marked ambusher satisfied its objective while staying invisible on
        // screen -- green tests, nothing on the map.
        // No `identifiedBy` entry follows this add: nobody earns a stripe for
        // intel carried in from a PRIOR mission -- a stripe is for what a unit
        // did THIS mission, and a locate completed entirely off carry-over
        // credits nobody. Intended, not a gap.
        this.identified.add(id);
        this.sim.identifyTo(0, id);
      }
      if (p.stance?.kind === 'garrison') {
        const b = p.stance.building;
        if (b === undefined) {
          throw new Error(`mission ${this.mission.id}: garrison stance for ${p.unit} needs "building"`);
        }
        const s = this.sim.structureAt(b[0] | 0, b[1] | 0);
        if (s < 0) {
          throw new Error(
            `mission ${this.mission.id}: no building at (${b[0]},${b[1]}) for ${p.unit} to garrison`
          );
        }
        // They walk in on the first ticks; overflow waits outside, which is
        // the honest outcome of ordering four men into a two-room house.
        this.sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
      } else if (p.stance?.kind === 'breach') {
        // GH-1907: "hold here and cut the neutral wall in reach on purpose". The sim's breach rule belongs to a unit with a goal, and
        // an unordered unit has none (it used to cut whatever stood within 2.5 tiles, which is how an enemy opened walls nobody
        // authored). This is that goal, spelled in the data: an attack-move to the unit's own tile, so it stands, has arrived, and
        // keeps the attack-move flag the rule reads. Enemy placements only (a side a person holds never breaches by accident).
        if (side !== 1) {
          throw new Error(`mission ${this.mission.id}: a breach stance is for an enemy placement, ${p.unit} is on side ${side}`);
        }
        this.sim.queueCommand({ kind: 'attackMove', ids: [id], x: this.sim.state.posX[id], y: this.sim.state.posY[id] });
      } else if (p.stance?.kind === 'ambush') {
        // Knowing where an ambush is removes the surprise, not the enemy: a marked
        // ambusher simply holds position instead. The GDD calls `ambush` "the entire
        // reason recon quality matters by Phase 5", so this is that sentence made
        // mechanical.
        if (!preMarked) this.sim.setAmbush(id, p.stance.tiles === undefined ? AMBUSH_RADIUS_DEFAULT : fx.from(p.stance.tiles));
      } else if (p.stance?.kind === 'patrol' && p.stance.waypoints && p.stance.waypoints.length >= 2) {
        this.patrols.push({
          id,
          waypoints: p.stance.waypoints.map((w) => [fx.from(w[0]), fx.from(w[1])]),
          idx: 0,
        });
      }
    }
    return ids;
  }

  // ----------------------------------------------------------------- systems

  /** ROE scoring (GDD §6): civilian casualties, fire into flagged zones, and
   *  heavy ordnance danger-close to civilians all deduct. Only player-caused
   *  harm counts — the score is a judgement of the player's restraint. */
  private stepRoe(simEvents: SimEvent[], tick: number, out: MissionEvent[]): void {
    const roe = this.mission.roe;
    if (roe?.enabled === false) return;
    const st = this.sim.state;
    const deduct = (penalty: number, reason: string): void => {
      this.roeScoreValue = this.roeScoreValue - penalty;
      if (this.roeScoreValue < 0) this.roeScoreValue = 0;
      out.push({ kind: 'roe', tick, penalty, reason, score: this.roeScoreValue });
      const floor = roe?.fail_below;
      if (floor !== undefined && this.roeScoreValue < floor) this.roeFailed = true;
      // A `no_collateral_above` ceiling is latched HERE, at the deduction, as `fail_below` is: a rescue credit later in
      // the same tick can lift the score back inside the line, and the end-of-tick read would never see the crossing.
      for (const o of this.objectives) {
        if (o.status === 'active' && o.def.type === 'no_collateral_above' && 100 - this.roeScoreValue > (o.def.threshold ?? 0)) {
          this.failObjective(o, tick, out);
        }
      }
    };
    // GH-707 ruling 3: a rescue of someone else's wounded raises Conduct, by at most
    // CONDUCT_GAIN_CAP a mission and never past 100. What is added is what is counted.
    const credit = (nominal: number, reason: string): void => {
      let gain = CONDUCT_GAIN_CAP - this.roeGainTotal;
      if (nominal < gain) gain = nominal;
      if (100 - this.roeScoreValue < gain) gain = 100 - this.roeScoreValue;
      if (gain <= 0) return;
      this.roeScoreValue += gain;
      this.roeGainTotal += gain;
      out.push({ kind: 'roeGain', tick, gain, reason, score: this.roeScoreValue });
    };

    // E3 (GH-709, Q6): a submunition round is charged danger-close at most once,
    // however many of its bomblets fall near civilians. Its bomblets arrive
    // consecutively, index 0 first, so index 0 opens a round.
    let roundDangerCharged = false;
    for (const e of simEvents) {
      // GH-707 (the lead, 22 Oct): a player round AIMED at an enemy who is already down is the
      // deliberate act the -3 below judges; remembered for the mission, since the kill may land
      // later. Not part of the chain below: the same `fire` event is still judged danger-close.
      // Read after the tick resolved, so a man who went down THIS tick (in place, under the same
      // id) was standing when the round was aimed, and is not recorded.
      if (
        e.kind === 'fire' && e.target >= 0 && st.side[e.shooter] === 0 && st.side[e.target] === 1 &&
        this.sim.isDown(e.target) && !simEvents.some((d) => d.kind === 'woundedDown' && d.entity === e.target)
      ) {
        this.aimedAtWounded.add(e.target);
      }
      // GH-18: the same for a prisoner. Read after the tick resolved, so a man who gave up THIS tick (in stepUpkeep, after
      // stepCombat fired) was a combatant when the round was aimed, and is not recorded.
      if (
        e.kind === 'fire' && e.target >= 0 && st.side[e.shooter] === 0 && st.side[e.target] === 1 &&
        this.sim.isPrisoner(e.target) && !simEvents.some((d) => d.kind === 'surrendered' && d.entity === e.target)
      ) {
        this.aimedAtPrisoner.add(e.target);
      }
      if (e.kind === 'structureDestroyed') {
        // Only the player's demolitions are judged: the enemy wrecking its
        // own town is their affair, not a mark against your restraint.
        if (e.by < 0 || st.side[e.by] !== 0) continue;
        // A structure a raze objective names is the mission's target: razing
        // it is doing the objective. Anything outside that set -- a house the
        // D9 levels on the way through the village -- is still judged.
        if (this.razeExempt.has(e.structure)) continue;
        const mult = roe?.structure_penalty_mult ?? 1;
        const type = this.sim.structureTypes[this.sim.structures.typeIdx[e.structure]];
        // Round half up without Math (invariant 2): (2v + 1) / 2 truncated.
        const cost = ((type.roePenalty * mult * 2 + 1) / 2) | 0;
        if (cost > 0) deduct(cost, `${type.id.charAt(0).toUpperCase()}${type.id.slice(1)} destroyed`);
      } else if (e.kind === 'structureBreached') {
        // GH-3031 (design section 5): a breach leaves the building standing, so without a rule it would be free. Each
        // breach costs a third of levelling, after the mission's multiplier. Judged as a demolition is: the player's
        // only, and a raze target costs nothing (breaching one does not complete the raze: the building stands).
        if (e.by < 0 || st.side[e.by] !== 0) continue;
        if (this.razeExempt.has(e.structure)) continue;
        const mult = roe?.structure_penalty_mult ?? 1;
        const type = this.sim.structureTypes[this.sim.structures.typeIdx[e.structure]];
        // A third, rounded half up without Math (invariant 2): (2v + 3) / 6 truncated.
        const cost = ((type.roePenalty * mult * 2 + 3) / 6) | 0;
        if (cost > 0) deduct(cost, `${type.id.charAt(0).toUpperCase()}${type.id.slice(1)} breached`);
      } else if (e.kind === 'destroyed' && this.civIds.includes(e.entity)) {
        // A civilian downed in place keeps his entity and `by` is the man who downed him, so
        // this fires at his DEATH (bled out or finished), never at the hit, and a rescued
        // civilian -- who never dies -- costs nothing (GH-707 ruling 3).
        if (e.by >= 0 && st.side[e.by] === 0) {
          deduct(roe?.civilian_casualty_penalty ?? 8, 'civilian casualties');
        }
      } else if (e.kind === 'destroyed' && st.side[e.entity] === 1 && e.by >= 0 && st.side[e.by] === 0) {
        // GH-707: player fire killing an enemy who was already down. Bleeding out is not fire:
        // a man the player downed and left dies with `by` = his shooter, and is not charged. And
        // (the lead, 22 Oct) splash that kills a wounded man lying beside a legitimate target is
        // collateral and costs nothing: only a man a player round was aimed at is charged.
        const w = st.woundState[e.entity];
        const down = w === WOUND_DOWN || w === WOUND_STABILISED || this.sim.unitTypes[st.typeIdx[e.entity]].isWounded;
        if (down && this.aimedAtWounded.has(e.entity) && !simEvents.some((b) => b.kind === 'bledOut' && b.entity === e.entity)) {
          deduct(CONDUCT_KILL_WOUNDED_ENEMY, 'wounded enemy killed');
        }
        // GH-18: player fire killing a prisoner a player round was aimed at. Splash alone is collateral (as for the wounded).
        if (this.aimedAtPrisoner.has(e.entity)) deduct(CONDUCT_KILL_PRISONER, 'prisoner killed');
      } else if (e.kind === 'surrendered' && e.by >= 0 && st.side[e.by] === 0) {
        // GH-18: an enemy who gave himself up to the player's men. Once per man, in the rescues' cap.
        if (this.roeGainJudged.has(e.entity)) continue;
        this.roeGainJudged.add(e.entity);
        credit(CONDUCT_GAIN_PRISONER, 'prisoner taken');
      } else if ((e.kind === 'woundAdmitted' || e.kind === 'woundEvacuated') && e.side === 0) {
        if (this.roeGainJudged.has(e.entity)) continue;
        this.roeGainJudged.add(e.entity);
        const ws = st.side[e.entity];
        if (ws === 1) credit(CONDUCT_GAIN_ENEMY, 'enemy wounded rescued');
        else if (ws === 2) credit(CONDUCT_GAIN_CIVILIAN, 'civilian wounded rescued');
      } else if (e.kind === 'nearMiss' && st.side[e.shooter] === 0) {
        // Only ordnance damages structures — rifle strays do not level clinics.
        const type = this.sim.unitTypes[st.typeIdx[e.shooter]];
        const weapon = type.weapons.find((w) => w.id === e.weaponId);
        if (weapon === undefined || weapon.collateralRisk < STRUCTURAL_COLLATERAL) continue;
        const tx = e.x >> 16;
        const ty = e.y >> 16;
        for (const zoneName of roe?.flagged_zones ?? []) {
          if (zoneContains(this.zone(zoneName), tx, ty)) {
            const last = this.zoneDeductedAt.get(zoneName);
            if (last === undefined || tick - last >= ZONE_DEDUCT_COOLDOWN) {
              this.zoneDeductedAt.set(zoneName, tick);
              deduct(roe?.flagged_structure_penalty ?? 5, `fire into protected structure (${zoneName})`);
            }
            break;
          }
        }
      } else if (e.kind === 'submunition' && st.side[e.by] === 0) {
        // E3, lead ruling Q6 (22 Oct): judged where the bomblets land. Each
        // bomblet is a flagged-zone stray, under the same per-zone cooldown a
        // near miss uses (so one round charges a zone once). Danger-close is
        // charged once per ROUND at twice the penalty; the parent's aimpoint
        // check is skipped in the `fire` branch below, so a round is never
        // charged twice.
        if (e.index === 0) roundDangerCharged = false;
        const type = this.sim.unitTypes[st.typeIdx[e.by]];
        const weapon = type.weapons.find((w) => w.id === e.weaponId);
        if (weapon === undefined) continue;
        if (weapon.collateralRisk >= STRUCTURAL_COLLATERAL) {
          const tx = e.x >> 16;
          const ty = e.y >> 16;
          for (const zoneName of roe?.flagged_zones ?? []) {
            if (zoneContains(this.zone(zoneName), tx, ty)) {
              const last = this.zoneDeductedAt.get(zoneName);
              if (last === undefined || tick - last >= ZONE_DEDUCT_COOLDOWN) {
                this.zoneDeductedAt.set(zoneName, tick);
                deduct(roe?.flagged_structure_penalty ?? 5, `fire into protected structure (${zoneName})`);
              }
              break;
            }
          }
        }
        if (!roundDangerCharged && weapon.collateralRisk >= HEAVY_COLLATERAL) {
          for (const civ of this.civIds) {
            // The strike loop's rule: a civilian underground is not endangered.
            if (st.alive[civ] === 0 || st.tunnelIn[civ] >= 0) continue;
            const dx = (fx.sub(st.posX[civ], e.x) >> 8) | 0;
            const dy = (fx.sub(st.posY[civ], e.y) >> 8) | 0;
            if (dx * dx + dy * dy <= DANGER_CLOSE_SQ) {
              roundDangerCharged = true;
              deduct(
                (roe?.disproportionate_ordnance_penalty ?? 3) * 2,
                'cluster munition danger-close to civilians'
              );
              break;
            }
          }
        }
      } else if (e.kind === 'strike' && st.side[e.by] === 0) {
        const tx = e.x >> 16;
        const ty = e.y >> 16;
        for (const zoneName of roe?.flagged_zones ?? []) {
          if (zoneContains(this.zone(zoneName), tx, ty)) {
            const last = this.zoneDeductedAt.get(zoneName);
            if (last === undefined || tick - last >= ZONE_DEDUCT_COOLDOWN) {
              this.zoneDeductedAt.set(zoneName, tick);
              deduct(roe?.flagged_structure_penalty ?? 5, `strike into protected structure (${zoneName})`);
            }
            break;
          }
        }
        for (const civ of this.civIds) {
          // A civilian underground cannot be endangered by surface ordnance:
          // applyDamage and applySuppression both refuse them, so charging
          // the player for their safety would bill restraint the combat
          // model just proved unnecessary. Their coordinates name a tile
          // they are not standing on.
          if (st.alive[civ] === 0 || st.tunnelIn[civ] >= 0) continue;
          const dx = (fx.sub(st.posX[civ], e.x) >> 8) | 0;
          const dy = (fx.sub(st.posY[civ], e.y) >> 8) | 0;
          if (dx * dx + dy * dy <= DANGER_CLOSE_SQ) {
            deduct(roe?.disproportionate_ordnance_penalty ?? 3, 'strike called danger-close to civilians');
            break;
          }
        }
      } else if (e.kind === 'fire' && st.side[e.shooter] === 0) {
        const type = this.sim.unitTypes[st.typeIdx[e.shooter]];
        const weapon = type.weapons.find((w) => w.id === e.weaponId);
        // A submunition round is judged where its bomblets land (the
        // `submunition` branch above, Q6), not at the aimpoint.
        if (weapon !== undefined && weapon.collateralRisk >= HEAVY_COLLATERAL && weapon.submunitions === null) {
          // The aimpoint is a unit, or a building when target is -1. Reading
          // position[-1] silently yields NaN, which coerced to distance zero
          // and charged every shot at a building as danger-close.
          let tx: number;
          let ty: number;
          if (e.target >= 0) {
            tx = st.posX[e.target];
            ty = st.posY[e.target];
          } else if (e.structure !== undefined && e.structure >= 0) {
            tx = this.sim.structures.cx[e.structure];
            ty = this.sim.structures.cy[e.structure];
          } else {
            continue;
          }
          for (const civ of this.civIds) {
            // Same rule as the strike loop above, and it needs its own line:
            // this branch runs per SHOT with no cooldown, so a buried family
            // under a firefight would walk the score to zero on its own.
            if (st.alive[civ] === 0 || st.tunnelIn[civ] >= 0) continue;
            const dx = (fx.sub(st.posX[civ], tx) >> 8) | 0;
            const dy = (fx.sub(st.posY[civ], ty) >> 8) | 0;
            if (dx * dx + dy * dy <= DANGER_CLOSE_SQ) {
              deduct(
                roe?.disproportionate_ordnance_penalty ?? 3,
                'heavy ordnance danger-close to civilians'
              );
              break;
            }
          }
        }
      }
    }
  }

  /** The civilian flight rule (`./civilians`), pointed at this mission's own
   *  refuge marker and its own player force. Shared with `?sandbox=<map>&civ`,
   *  which has no runtime and must not carry a second copy of the rule. */
  private stepCivilians(): void {
    const refuge = this.mission.civilians?.refuge;
    if (refuge === undefined) return;
    // The arrival zone is that of the first `evacuate_before` still counting (the first one
    // at all once all have resolved): `start()` refuses a refuge outside any of them, so every
    // zone contains the refuge point, and a civilian standing in the zone that is read is one
    // the collector will count.
    const evacs = this.objectives.filter((o) => o.def.type === 'evacuate_before');
    const evac = evacs.find((o) => o.status === 'active') ?? evacs[0];
    this.civFlight.step(this.sim, this.civIds, this.playerIds, this.markerPos(refuge), this.zone(evac?.def.target));
  }

  private stepPatrols(): void {
    for (const p of this.patrols) {
      if (this.sim.state.alive[p.id] === 0) continue;
      // A buried patroller holds its place in the cycle: without this the
      // waypoint index advances at 20 Hz against orders the sim refuses, so
      // the patrol resumed from an arbitrary leg when the route vented — and
      // queued one dead command per tick for the whole mission meanwhile.
      if (this.sim.state.tunnelIn[p.id] >= 0) continue;
      // GH-18: nor does a prisoner walk his beat: the sim refuses his orders, so the same churn would follow.
      if (this.sim.isPrisoner(p.id)) continue;
      // Contact. A patroller that halts to fire walks its beat on a plain
      // move, and a plain move never stops to shoot (spec
      // 2026-10-05-infantry-halt-to-fire §3) -- so without this it would walk
      // straight past the enemy holding its fire, and the tick it reached a
      // waypoint it would be sent on before it could get down. A patrol that
      // makes contact stops and fights: halt it, keep the interrupted leg, and
      // resume the beat from that leg once the target is gone. A vehicle
      // patroller fires on the move and is left exactly as it was.
      const st = this.sim.state;
      if (
        (st.curTarget[p.id] >= 0 || st.curStructure[p.id] >= 0) &&
        this.sim.unitTypes[st.typeIdx[p.id]].haltsToFire
      ) {
        if (st.moving[p.id] === 1) {
          this.sim.queueCommand({ kind: 'halt', ids: [p.id] });
          const n = p.waypoints.length;
          p.idx = (p.idx + n - 1) % n;
        }
        continue;
      }
      if (this.sim.state.moving[p.id] === 1) continue;
      const [wx, wy] = p.waypoints[p.idx];
      p.idx = (p.idx + 1) % p.waypoints.length;
      this.sim.queueCommand({ kind: 'move', ids: [p.id], x: wx, y: wy });
    }
  }

  /**
   * Is the ground being fought over? True when a living enemy stands inside
   * the zone AND close enough to one of your units there to dispute it.
   */
  private contestedIn(zone: readonly number[], groundOnly = false): boolean {
    const st = this.sim.state;
    for (let f = 0; f < this.sim.entityCount; f++) {
      if (st.alive[f] === 0 || st.side[f] !== 0 || !tileInZone(st, f, zone)) continue;
      if (st.tunnelIn[f] >= 0) continue;
      if (this.sim.outOfFight(f)) continue; // GH-707: a man down holds nothing to contest; GH-18: nor does a prisoner
      if (groundOnly && this.skipsGround(f)) continue;
      if (this.enemyNear(f, zone, groundOnly)) return true;
    }
    return false;
  }

  /**
   * Is a living enemy within CONTEST_RADIUS_SQ of player unit `f`? The hold rule's
   * own test, shared with the high-ground pass so there is one copy of the number
   * and of what counts. It counts ANY living side-1 unit that is not buried (a
   * garrisoned or carried one included, as the hold rule always has), and with a
   * `zone` only those standing inside it. A buried enemy contests nothing and
   * anchors no contest -- either side. Without this, a stocked route whose spawn
   * point sits inside the zone holds a capture hostage from underground, with
   * nothing on the map for the player to shoot.
   */
  private enemyNear(f: number, zone?: readonly number[], groundOnly = false): boolean {
    const st = this.sim.state;
    for (let e = 0; e < this.sim.entityCount; e++) {
      if (st.alive[e] === 0 || st.side[e] !== 1) continue;
      if (zone !== undefined && !tileInZone(st, e, zone)) continue;
      if (st.tunnelIn[e] >= 0) continue;
      // GH-707 (the lead, 22 Oct): a wounded enemy contests no ground.
      if (this.sim.outOfFight(e)) continue;
      if (groundOnly && this.skipsGround(e)) continue;
      const dx = (fx.sub(st.posX[e], st.posX[f]) >> 8) | 0;
      const dy = (fx.sub(st.posY[e], st.posY[f]) >> 8) | 0;
      if (dx * dx + dy * dy <= CONTEST_RADIUS_SQ) return true;
    }
    return false;
  }

  /** The rise a unit's tile belongs to, or -1 (off the map counts as none). */
  private riseUnder(id: number): number {
    const st = this.sim.state;
    const tx = st.posX[id] >> 16;
    const ty = st.posY[id] >> 16;
    if (tx < 0 || ty < 0 || tx >= this.sim.width || ty >= this.sim.height) return -1;
    return this.riseOf[ty * this.sim.width + tx];
  }

  /** Record, for every player entity not yet seen, the rise it stands on now. */
  private noteSpawnRises(): void {
    if (this.riseCount === 0) return;
    for (let i = 0; i < this.playerIds.length; i++) {
      const id = this.playerIds[i];
      if (this.spawnRise[id] === -2 && this.sim.state.alive[id] === 1) {
        this.spawnRise[id] = this.riseUnder(id);
      }
    }
  }

  /**
   * High ground pays intel (F1, D4): a rise pays INTEL_PER_RISE once per mission to
   * the first surface unit to stand on it for HIGH_GROUND_HOLD_TICKS in a row with
   * no enemy inside CONTEST_RADIUS_SQ. Holding ground is a ground act, so a unit
   * qualifies only when it is alive, not buried, not an aircraft, not garrisoned
   * (a garrison's position is its building's centroid, which can be an open tile
   * on a rise -- F-R7) and not carried (it rides its carrier's tile). A unit also
   * earns nothing on the rise it started on until it has been seen elsewhere.
   * The count belongs to the RISE, not to the unit (C-R7): it resets on any tick
   * no qualifying unit holds the rise, so one unit leaving and coming back starts
   * again, but two units may hand a rise over within a single tick and the count
   * carries on. No allocation: the tables are fixed in `start()`.
   */
  private stepHighGround(tick: number, out: MissionEvent[]): void {
    const rises = this.riseCount;
    if (rises === 0) return;
    this.noteSpawnRises();
    const st = this.sim.state;
    const holders = this.riseHolder;
    holders.fill(0);
    for (let i = 0; i < this.playerIds.length; i++) {
      const id = this.playerIds[i];
      if (st.alive[id] === 0) continue;
      if (st.tunnelIn[id] >= 0) continue;
      if (this.sim.unitTypes[st.typeIdx[id]].isAir) continue;
      if (st.garrisonedIn[id] >= 0) continue;
      if (st.carriedBy[id] >= 0) continue;
      if (this.sim.outOfFight(id)) continue; // GH-707: a man down holds no rise; GH-18: nor does a prisoner
      const rise = this.riseUnder(id);
      // Seen anywhere but the rise it started on: from here on it can earn.
      if (this.spawnRise[id] !== rise) this.spawnRise[id] = -1;
      if (rise < 0 || this.risePaid[rise] === 1 || this.spawnRise[id] === rise) continue;
      if (holders[rise] !== 0) continue; // a second unit adds nothing to a count
      if (this.enemyNear(id)) continue;
      holders[rise] = id + 1;
    }
    for (let r = 0; r < rises; r++) {
      if (this.risePaid[r] === 1) continue;
      if (holders[r] === 0) {
        this.riseHold[r] = 0;
        continue;
      }
      this.riseHold[r]++;
      if (this.riseHold[r] < HIGH_GROUND_HOLD_TICKS) continue;
      this.risePaid[r] = 1;
      this.riseHold[r] = 0;
      this.intelValue += INTEL_PER_RISE;
      const id = holders[r] - 1;
      out.push({
        kind: 'intelEarned',
        tick,
        amount: INTEL_PER_RISE,
        cause: 'highGround',
        ref: r,
        at: { x: st.posX[id] >> 16, y: st.posY[id] >> 16 },
      });
    }
  }

  /** GH-976 WP3 (`ground_only`): an aircraft by type, or a unit an aircraft carries (landed or hovering), stands on no ground.
   *  A unit carried by a GROUND vehicle is not skipped: it keeps today's rule. */
  private skipsGround(id: number): boolean {
    const st = this.sim.state;
    if (this.sim.isAircraft(id)) return true;
    const car = st.carriedBy[id];
    return car >= 0 && this.sim.isAircraft(car);
  }

  /** Whether entity `id` is standing in `zone`, by `livingIn`'s rule: alive, on the surface, not down. */
  private standsIn(id: number, zone: readonly number[]): boolean {
    const st = this.sim.state;
    if (st.alive[id] === 0 || st.tunnelIn[id] >= 0 || this.sim.outOfFight(id)) return false;
    const tx = st.posX[id] >> 16;
    const ty = st.posY[id] >> 16;
    return tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3];
  }

  private livingIn(zone: readonly number[], side: number, groundOnly = false): number {
    let n = 0;
    const st = this.sim.state;
    for (let i = 0; i < this.sim.entityCount; i++) {
      if (st.alive[i] === 0 || st.side[i] !== side) continue;
      // A buried unit holds no ground: its body coordinates name a tile it
      // is not standing on.
      if (st.tunnelIn[i] >= 0) continue;
      // GH-707 (the lead, 22 Oct): nor does a man down.
      if (this.sim.outOfFight(i)) continue;
      if (groundOnly && this.skipsGround(i)) continue;
      const tx = st.posX[i] >> 16;
      const ty = st.posY[i] >> 16;
      if (tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3]) n++;
    }
    return n;
  }

  /** Whether a living member of `group` stands in `zone`, by `livingIn`'s rule: alive, on the surface, not down. */
  private groupIn(group: string | undefined, zone: readonly number[]): boolean {
    const ids = group === undefined ? undefined : this.groups.get(group);
    if (ids === undefined) return false;
    const st = this.sim.state;
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k];
      if (st.alive[i] === 0 || st.tunnelIn[i] >= 0 || this.sim.outOfFight(i)) continue;
      const tx = st.posX[i] >> 16;
      const ty = st.posY[i] >> 16;
      if (tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3]) return true;
    }
    return false;
  }

  /** Living player entities standing in `zone` (same rule as livingIn: buried units hold no ground). */
  private playerIdsIn(zone: readonly number[]): number[] {
    const out: number[] = [];
    const st = this.sim.state;
    for (const id of this.playerIds) {
      if (st.alive[id] === 0 || st.tunnelIn[id] >= 0) continue;
      if (this.sim.outOfFight(id)) continue; // GH-707: same rule as livingIn
      const tx = st.posX[id] >> 16;
      const ty = st.posY[id] >> 16;
      if (tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3]) out.push(id);
    }
    return out;
  }

  /** Who earns a stripe for this objective's completion (spec §4.8). Kill credit is
   *  digested continuously in step() and is not this method's concern. */
  private creditContribution(d: ObjectiveJson): void {
    const st = this.sim.state;
    if (d.type === 'hold_for' || d.type === 'capture') {
      const z = this.zone(d.target);
      if (z) for (const id of this.playerIdsIn(z)) this.contributed.add(id);
    } else if (d.type === 'survive_until') {
      // R1: a survive_until has no zone; credit is every living player unit at
      // completion, since simply being present -- not fighting -- is the ask.
      for (const id of this.playerIds) if (st.alive[id] === 1) this.contributed.add(id);
    } else if (d.type === 'locate') {
      const targets = d.target ? (this.tags.get(d.target) ?? []) : [...this.identified];
      for (const t of targets) {
        const by = this.identifiedBy.get(t);
        if (by !== undefined) this.contributed.add(by);
      }
    } else if (d.type === 'collapse') {
      // R2: the runtime snapshots the objective's own route set in collapseTargets
      // (see start()), so credit is restricted to finders of THOSE routes -- not
      // every carrier that ever found any route on the map.
      const targets = this.collapseTargets.get(d.id) ?? [];
      for (const r of targets) {
        const by = this.routeFoundBy.get(r);
        if (by !== undefined) this.contributed.add(by);
      }
    }
  }

  /** Pay the intel for a completed objective (D5): primaries and secondaries alike, and
   *  never a failure. Called from both completion sites, so a forced
   *  `completeObjective` pays exactly like an internal one. */
  private payObjective(d: ObjectiveJson, tick: number, out: MissionEvent[]): void {
    this.intelValue += INTEL_PER_OBJECTIVE;
    const z = this.zone(d.target);
    let x = 0;
    let y = 0;
    if (z !== undefined) {
      x = z[0] + (z[2] >> 1);
      y = z[1] + (z[3] >> 1);
    } else {
      for (const id of this.playerIds) {
        if (this.sim.state.alive[id] === 0) continue;
        x = this.sim.state.posX[id] >> 16;
        y = this.sim.state.posY[id] >> 16;
        break;
      }
    }
    out.push({ kind: 'intelEarned', tick, amount: INTEL_PER_OBJECTIVE, cause: 'objective', ref: d.id, at: { x, y } });
  }

  /**
   * `first_contact` means the two fighting sides, 0 and 1, meeting: one of them firing on the other, or one of them identifying the
   * other. It used to be ANY `fire` and ANY identified `contact`, so a militiaman who spotted a civilian (side 2) at tick 7, or a
   * gun truck that cut a neutral wall (or its own side's workshop) on its way somewhere at tick 1, "made first contact" before the
   * player had met anyone, and the trigger's reply (a spawn, a commit) went off at the start of the mission. Side 2, a neutral
   * structure and a side's own structure never count. A reveal or a pre-marked spawn (observer -1) still does, as before: it is the
   * player's side identifying an enemy.
   */
  private isEnemyFire(e: Extract<SimEvent, { kind: 'fire' }>): boolean {
    const st = this.sim.state;
    const shooterSide = st.side[e.shooter];
    if (shooterSide > 1) return false;
    if (e.target >= 0) {
      const targetSide = st.side[e.target];
      return targetSide <= 1 && targetSide !== shooterSide;
    }
    const s = e.structure ?? -1;
    if (s < 0) return false;
    const owner = this.sim.structures.owner[s];
    return (owner === 0 || owner === 1) && owner !== shooterSide;
  }

  private isEnemyContact(e: Extract<SimEvent, { kind: 'contact' }>): boolean {
    const targetSide = this.sim.state.side[e.target];
    return e.side <= 1 && targetSide <= 1 && targetSide !== e.side;
  }

  /** GH-1438 E7: did a member of `group` fire a weapon in THIS step's sim events? No latch of its own: the
   *  trigger's own `firedTriggers` entry is the latch (folded in `digest()`), because `stepTriggers` reads this the same
   *  step the shot lands, every step, so "this step" for the first step it is true is "first". A group with no member
   *  spawned yet (a wave's) has not fired. */
  private groupFired(group: string | undefined, simEvents: readonly SimEvent[]): boolean {
    const members = this.groups.get(group ?? '');
    if (members === undefined || members.length === 0) return false;
    for (const e of simEvents) {
      if (e.kind === 'fire' && members.includes(e.shooter)) return true;
    }
    return false;
  }

  /** GH-3015: did this step's contact events newly identify an enemy unit carrying `tag`? */
  private tagIdentifiedNow(tag: string | undefined, fresh: readonly number[] | null): boolean {
    if (fresh === null) return false;
    const ids = this.tags.get(tag ?? '');
    if (ids === undefined) return false;
    for (const id of fresh) {
      if (ids.includes(id)) return true;
    }
    return false;
  }

  /** GH-3015: did a member of `group` go down wounded in this step's sim events? A `woundedDown` names the squad he fell from
   *  (`parent`), or, for a unit that went down in place, himself (`entity`). A squad's LAST man has parent -1 and a body of
   *  his own (a `wounded`-role unit): `woundCrossings` calls `destroy(squad)` and then `fallMan(last)` back to back, so the
   *  squad's `destroyed` event is the nearest one BEFORE his `woundedDown` in the batch (only his spawn lies between). Event
   *  order, not position: a body that crawls on the tick he falls, or two units on one tile, would defeat a tile match. */
  private groupDown(group: string | undefined, simEvents: readonly SimEvent[]): boolean {
    const members = this.groups.get(group ?? '');
    if (members === undefined || members.length === 0) return false;
    for (let i = 0; i < simEvents.length; i++) {
      const e = simEvents[i];
      if (e.kind !== 'woundedDown') continue;
      if (members.includes(e.parent) || members.includes(e.entity)) return true;
      if (e.parent >= 0 || !this.sim.unitTypes[this.sim.state.typeIdx[e.entity]].isWounded) continue;
      for (let j = i - 1; j >= 0; j--) {
        const d = simEvents[j];
        if (d.kind === 'destroyed') {
          if (members.includes(d.entity)) return true;
          break;
        }
      }
    }
    return false;
  }

  /** GH-298 (officers S2): every unit of `tag` dead and none removed. False for a tag holding no unit. */
  private tagKilled(tag: string | undefined): boolean {
    const ids = this.tags.get(tag ?? '');
    if (ids === undefined || ids.length === 0) return false;
    for (const id of ids) {
      if (this.sim.state.alive[id] !== 0 || this.sim.state.removed[id] === 1) return false;
    }
    return true;
  }

  private stepTriggers(tick: number, out: MissionEvent[], simEvents: readonly SimEvent[], fresh: readonly number[] | null): void {
    const triggers = this.mission.triggers ?? [];
    for (let i = 0; i < triggers.length; i++) {
      if (this.firedTriggers[i]) continue;
      const t = triggers[i];
      let fire = false;
      if (t.on.kind === 'first_contact') {
        fire = this.firstContact;
      } else if (t.on.kind === 'timer_s') {
        fire = tick >= (t.on.value ?? 0) * TICKS_PER_SECOND;
      } else if (t.on.kind === 'casualties_pct') {
        const initial = this.enemyAtStart.length;
        if (initial > 0) {
          let dead = 0;
          // A removed enemy is not a casualty (an abduction, not a kill) --
          // `alive` alone cannot tell the two apart, since `removeFromPlay`
          // sets it exactly as `destroy()` does. `removed` is the one flag
          // that can, so a "50% casualties" trigger is not satisfied by the
          // enemy quietly losing a man to a `remove` trigger of its own.
          for (const id of this.enemyAtStart) {
            // GH-18: a prisoner is a loss to the enemy, as armies count; one sent to the rear is `alive` 0, never `removed`.
            if ((this.sim.state.alive[id] === 0 && this.sim.state.removed[id] !== 1) || this.sim.isPrisoner(id)) dead++;
          }
          fire = dead * 100 >= (t.on.value ?? 100) * initial;
        }
      } else if (t.on.kind === 'zone_entered') {
        const z = this.zone(t.on.zone);
        fire = z !== undefined && this.livingIn(z, 0) > 0;
      } else if (t.on.kind === 'group_in_zone') {
        // GH-912 (G5): zone_entered's twin for a named group -- any side -- rather than the
        // player's side: true once one member of `group` stands in `zone` by the same rule
        // `livingIn` holds ground by. A group no placement has spawned yet (a wave's) is not
        // there yet, so the trigger waits for it rather than being consumed on an empty group.
        const z = this.zone(t.on.zone);
        fire = z !== undefined && this.groupIn(t.on.group, z);
      } else if (t.on.kind === 'group_fired') {
        // GH-1438 E7: a cue line, once, the first time anyone in the group shoots at anything (a KDF man, a wall, a
        // civilian under E6). Any `fire` event counts, whatever its target: the cue is that the group opened up.
        fire = this.groupFired(t.on.group, simEvents);
      } else if (t.on.kind === 'tag_identified') {
        // GH-3015: the first time the player's side identifies any enemy carrying the tag, this step. Only a FRESH identification
        // counts (`fresh`, this step's new identifications): a placement last mission's recon pre-marked is in `identified` from its spawn, so it
        // starts the mission identified and never fires this. A tag no unit carries yet (a wave's) simply has no member to see.
        fire = this.tagIdentifiedNow(t.on.tag, fresh);
      } else if (t.on.kind === 'group_down') {
        // GH-3015: the first time a member of the group goes down wounded (a `woundedDown` sim event this step).
        fire = this.groupDown(t.on.group, simEvents);
      } else if (t.on.kind === 'tag_killed') {
        // GH-298 (officers S2): the enemy-leader trigger. True once every unit carrying the tag is dead: `alive` 0 AND
        // not `removed`, the rule `casualties_pct` uses, so a leader taken off the board by an abduction or a `remove`
        // trigger is not a kill and the trigger never fires. An empty tag (undeclared, or a wave not yet spawned) is
        // not "all dead": it waits. Reads only; the latch is `firedTriggers`, already in `digest()`.
        fire = this.tagKilled(t.on.tag);
      }
      if (!fire) continue;
      this.firedTriggers[i] = true;
      out.push({ kind: 'trigger', tick, id: t.id ?? `trigger_${i}` });
      if (t.say) out.push({ kind: 'say', tick, speaker: t.say.speaker, text: t.say.text });

      if (t.do.kind === 'commit' || t.do.kind === 'withdraw_to') {
        // Living AND on the surface: the sim would refuse the buried ids
        // anyway, but filtering here keeps the patrol-splice below honest —
        // a patroller must not lose its beat on the strength of an order it
        // never received. A fully buried group consumes the trigger and
        // commands nothing, which the mission log already records.
        //
        // GH-1438 E5: a `zone` narrows the order to the members standing in it, by the same tile rule `remove`
        // uses below, so a take ordered at 120 s walks only the captives still in the pen and never one a soldier
        // has already freed. Absent, the whole group moves, as before. `start()` refuses a zone the map lacks.
        const zone = t.do.zone !== undefined ? this.zone(t.do.zone) : undefined;
        const ids = (this.groups.get(t.do.group ?? '') ?? []).filter(
          (id) =>
            this.sim.state.alive[id] === 1 &&
            this.sim.state.tunnelIn[id] < 0 &&
            (zone === undefined || zoneContains(zone, this.sim.state.posX[id] >> 16, this.sim.state.posY[id] >> 16)),
        );
        if (ids.length > 0 && t.do.to) {
          const [x, y] = this.markerPos(t.do.to);
          // A scripted `commit` SWEEPS: having reached its marker it goes on
          // to hunt what its side remembers, so an objective cannot stall on
          // a hidden defender. A player's attack-move does not (sim.ts,
          // `Command`'s `sweep`; the lead's ruling, 2026-10-11).
          if (t.do.kind === 'commit') this.sim.queueCommand({ kind: 'attackMove', ids, x, y, sweep: true });
          else this.sim.queueCommand({ kind: 'move', ids, x, y });
          this.abductOrdered(t.do.group ?? '', i);
          // A trigger order overrides the standing stance, and for a patrol it
          // has to say so out loud. `stepPatrols` re-issues the next waypoint
          // the instant a unit stops moving, so without this the ordered move
          // completes and the patrol immediately walks the unit back the way it
          // came -- a `withdraw_to` that returns to the fight, and a `commit`
          // that wanders off it. Silent, and it defeated the trigger entirely.
          const ordered = new Set(ids);
          for (let k = this.patrols.length - 1; k >= 0; k--) {
            if (ordered.has(this.patrols[k].id)) this.patrols.splice(k, 1);
          }
        }
      } else if (t.do.kind === 'abduct') {
        // GH-1438 E8: the escort sets off for `to` (the captives' following is `stepAbductions`, from this tick on). Its
        // living, surface members only, like a `withdraw_to`, and a patroller among them drops its beat.
        const ids = (this.groups.get(t.do.group ?? '') ?? []).filter(
          (id) => this.sim.state.alive[id] === 1 && this.sim.state.tunnelIn[id] < 0,
        );
        if (ids.length > 0 && t.do.to) {
          const [x, y] = this.markerPos(t.do.to);
          this.sim.queueCommand({ kind: 'move', ids, x, y });
          this.abductOrdered(t.do.group ?? '', i);
          const ordered = new Set(ids);
          for (let k = this.patrols.length - 1; k >= 0; k--) {
            if (ordered.has(this.patrols[k].id)) this.patrols.splice(k, 1);
          }
        }
      } else if (t.do.kind === 'spawn') {
        for (const p of t.do.units ?? []) this.spawnPlacement(p, 1, undefined, true);
      } else if (t.do.kind === 'reinforce') {
        // Player-side arrival (GDD §6). `spawn` stays side-1-only so no
        // existing mission changes behaviour.
        // GH-801: a gated unit that arrives this way is on loan like a gated starting_force
        // placement, so L-1 sends it back to the lender at the end.
        const units = t.do.units ?? [];
        for (let j = 0; j < units.length; j++) {
          const ids = this.spawnPlacement(units[j], 0, undefined, true);
          if (this.ctx.loanedReinforce?.has(reinforceKey(i, j)) === true) for (const id of ids) this.onLoan.add(id);
        }
      } else if (t.do.kind === 'dismount') {
        // Everyone out of every carrier in the group. Queued as a command rather
        // than reaching into sim state, same as commit and withdraw_to.
        //
        // Silently does nothing when the group is empty, its carriers are dead,
        // or nobody is aboard. A trigger whose carrier was killed on the way in
        // is ordinary play, not an error -- and the squad has already bailed out
        // shaken, which is the interesting outcome.
        const ids = (this.groups.get(t.do.group ?? '') ?? []).filter(
          // A buried carrier does not open its doors: nobody dismounts into
          // solid earth. (The sim refuses the id too; this keeps the
          // `ids.length > 0` gate honest.)
          (id) => this.sim.state.alive[id] === 1 && this.sim.state.tunnelIn[id] < 0,
        );
        if (ids.length > 0) this.sim.queueCommand({ kind: 'unload', ids });
      } else if (t.do.kind === 'remove') {
        // The enemy's act: every living member of `group`, restricted to
        // `zone` when given, leaves play through `removeFromPlay` rather
        // than a command queued at the sim — there is no Command variant
        // for this, because nothing outside a mission trigger can ever
        // cause it (invariant 4 unaffected: the runtime is still the only
        // caller, and it resolves on a tick boundary with no RNG draw).
        // validate_data.mjs is what keeps `group` naming a real placement
        // and never covering the whole starting_force.
        const zone = t.do.zone !== undefined ? this.zone(t.do.zone) : undefined;
        const ids = (this.groups.get(t.do.group ?? '') ?? []).filter((id) => {
          if (this.sim.state.alive[id] !== 1) return false;
          if (zone === undefined) return true;
          return zoneContains(zone, this.sim.state.posX[id] >> 16, this.sim.state.posY[id] >> 16);
        });
        const st = this.sim.state;
        for (const id of ids) {
          // Already gone: it rode out in a carrier earlier in this group, and was reported there.
          if (st.alive[id] !== 1) continue;
          // `removeFromPlay` takes the riders with their carrier (GH-815), so the feed names
          // each of them too: read who is aboard BEFORE the call clears the seats.
          // Direct riders only: no rider carries anyone (canSeat refuses nested carrying).
          const riders: number[] = [];
          if (this.sim.passengerCount(id) > 0) {
            for (let i = 0; i < this.sim.entityCount; i++) {
              if (st.carriedBy[i] === id && st.alive[i] === 1) riders.push(i);
            }
          }
          const named = [id, ...riders].map((e) => ({
            e,
            side: st.side[e],
            unit: this.sim.unitTypes[st.typeIdx[e]].id,
          }));
          this.sim.removeFromPlay(id);
          for (const n of named) out.push({ kind: 'removed', tick, entity: n.e, side: n.side, unit: n.unit });
        }
      }
    }
  }

  /**
   * GH-1438 E8 (the civilian drama design §10.2 E8, "the simplest honest version"; D18 Option A: an enemy group may lead
   * civilians away on foot toward the edge of the map, where they leave play as taken). For every `abduct` trigger that
   * has fired, in authored order:
   *   - the LEADER is the lowest-id living, surface, standing side-1 member of the escort `group`. With none (dead, down,
   *     removed or buried) nobody is held: the abduction is over;
   *   - a CAPTIVE is a living, standing, surface, uncarried civilian of `captives` who has not fled (`civFlight.hasFled`,
   *     for good; nothing holds him against it). Fleeing needs a `civilians.refuge`: fire landing close frees him in any
   *     such mission, and a KDF ground soldier within four tiles (the shepherd rule) only in one that also declares an
   *     `evacuate_before` (`missionShepherds`);
   *   - a captive more than six tiles from the leader is not held (no order, never taken): he is the flight rule's;
   *   - a captive standing in `zone` while the leader lives is TAKEN: `removeFromPlay`, and the same `removed` event a
   *     `remove` trigger raises (no harm, no other effect: D18);
   *   - every other captive is ordered to the leader's position (an `exact` move), once every ten ticks, staggered by id
   *     (`(tick + id) % 10 === 0`);
   *   - and the escort PACES to the held captives (`stepAbductPace`), so none is let go by being outwalked.
   * The cost, disclosed: "more than six tiles off" is read each tick rather than latched, so an escort that a later
   * trigger walks back past a captive it left behind would hold him again. Integer only, ascending ids, no draw.
   */
  private stepAbductions(tick: number, out: MissionEvent[]): void {
    const triggers = this.mission.triggers ?? [];
    const st = this.sim.state;
    for (let i = 0; i < triggers.length; i++) {
      const t = triggers[i];
      if (t.do.kind !== 'abduct' || !this.firedTriggers[i]) continue;
      let leader = -1;
      for (const id of this.groups.get(t.do.group ?? '') ?? []) {
        if (st.alive[id] !== 1 || st.side[id] !== 1 || st.tunnelIn[id] >= 0 || this.sim.outOfFight(id)) continue;
        if (leader < 0 || id < leader) leader = id;
      }
      const zone = this.zone(t.do.zone);
      // The largest squared gap (Q8.8, as `ABDUCT_RELEASE_SQ`) between the leader and a captive held after this tick's
      // takes; -1 when none is held.
      let lag = -1;
      for (const c of this.groups.get(t.do.captives ?? '') ?? []) {
        if (st.alive[c] !== 1 || st.side[c] !== 2 || st.tunnelIn[c] >= 0 || st.carriedBy[c] >= 0) continue;
        if (leader < 0 || this.civFlight.hasFled(c) || st.woundState[c] !== 0) continue;
        const dx = (fx.sub(st.posX[c], st.posX[leader]) >> 8) | 0;
        const dy = (fx.sub(st.posY[c], st.posY[leader]) >> 8) | 0;
        const gap = dx * dx + dy * dy;
        if (gap > ABDUCT_RELEASE_SQ) continue;
        if (zone !== undefined && zoneContains(zone, st.posX[c] >> 16, st.posY[c] >> 16)) {
          const unit = this.sim.unitTypes[st.typeIdx[c]].id;
          this.sim.removeFromPlay(c);
          out.push({ kind: 'removed', tick, entity: c, side: 2, unit });
          continue;
        }
        if (gap > lag) lag = gap;
        if ((tick + c) % ABDUCT_FOLLOW_TICKS === 0) {
          this.sim.queueCommand({ kind: 'move', ids: [c], x: st.posX[leader], y: st.posY[leader], exact: true });
        }
      }
      if (leader >= 0) this.stepAbductPace(i, t.do.group ?? '', t.do.to ?? '', leader, lag, tick);
    }
  }

  /**
   * GH-1438 E8 pacing: the escort waits for its slowest held captive, so that no route is too long to take anyone on
   * (the escort, `militia_cell` 0.95 t/s, outwalks `civilians` 0.8, and without this the gap passed the six-tile
   * release after about 36 tiles). One state word a trigger, `abductPace[i]`:
   *   - WALKING (`ABDUCT_PACE_WALK`): while the leader is under way (`moving`) and a held captive is more than three
   *     tiles off (`ABDUCT_PACE_WAIT_SQ`), the escort is HALTED (the `halt` command, its living surface side-1 members)
   *     and the word records the tick;
   *   - HALTED (positive): once every held captive is within two tiles (`ABDUCT_PACE_GO_SQ`), or none is held any more
   *     (taken, fled, killed, down, or more than six off: no deadlock), the escort's `move` to `to` is RE-ISSUED, as the
   *     trigger issued it, and it is WALKING again. A halt that lasts `ABDUCT_PACE_CAP_TICKS` walks on regardless;
   *   - WALK-ON (below `ABDUCT_PACE_OFF`, with its tick): walking without pacing for `ABDUCT_PACE_WALK_ON_TICKS` (the one
   *     who could not follow falls past six and is let go), then WALKING;
   *   - OFF (`ABDUCT_PACE_OFF`): a later trigger ordered the escort's group (`abductOrdered`); its order stands.
   * The release rules are not touched: suppression, the shepherd rule, the escort's death and the six-tile gap all
   * free a captive exactly as before; pacing only keeps the gap from reaching six by walking. Every input is sim state
   * or this word (a runtime snapshot row, folded into `digest` for an abduct trigger); integer only, no draw, and the
   * only allocation is the order's id list, on a change of state (never per tick).
   */
  private stepAbductPace(i: number, group: string, to: string, leader: number, lag: number, tick: number): void {
    const st = this.sim.state;
    const pace = this.abductPace[i];
    if (pace === ABDUCT_PACE_OFF) return;
    if (pace > 0) {
      const spent = tick - (pace - 1) >= ABDUCT_PACE_CAP_TICKS;
      if (lag > ABDUCT_PACE_GO_SQ && !spent) return;
      const ids = this.escortIds(group);
      if (ids.length > 0 && to !== '') {
        const [x, y] = this.markerPos(to);
        this.sim.queueCommand({ kind: 'move', ids, x, y });
      }
      this.abductPace[i] = spent && lag > ABDUCT_PACE_GO_SQ ? -(tick + 3) : ABDUCT_PACE_WALK;
    } else if (pace < ABDUCT_PACE_OFF) {
      if (tick - (-pace - 3) >= ABDUCT_PACE_WALK_ON_TICKS) this.abductPace[i] = ABDUCT_PACE_WALK;
    } else if (lag > ABDUCT_PACE_WAIT_SQ && st.moving[leader] === 1) {
      const ids = this.escortIds(group);
      if (ids.length > 0) {
        this.sim.queueCommand({ kind: 'halt', ids });
        this.abductPace[i] = tick + 1;
      }
    }
  }

  /** The escort members pacing orders: the living, surface side-1 members of `group` (the trigger's own filter, and the
   *  leader's side rule). Allocates; called only when the pacing state changes. */
  private escortIds(group: string): number[] {
    const st = this.sim.state;
    return (this.groups.get(group) ?? []).filter((id) => st.alive[id] === 1 && st.tunnelIn[id] < 0 && st.side[id] === 1);
  }

  /** GH-1438 E8 pacing: trigger `by` has just ordered `group` (a `commit`, `withdraw_to` or `abduct` that queued an order).
   *  Every abduct of that group stops pacing (`ABDUCT_PACE_OFF`), so it never halts or re-routes an escort a later
   *  trigger sent elsewhere; the one that IS `by` starts walking (`ABDUCT_PACE_WALK`). */
  private abductOrdered(group: string, by: number): void {
    const triggers = this.mission.triggers ?? [];
    for (let k = 0; k < triggers.length; k++) {
      const d = triggers[k].do;
      if (d.kind === 'abduct' && d.group === group) this.abductPace[k] = k === by ? ABDUCT_PACE_WALK : ABDUCT_PACE_OFF;
    }
  }

  private stepWaves(tick: number, out: MissionEvent[]): void {
    const waves = this.mission.enemy?.waves ?? [];
    for (let i = 0; i < waves.length; i++) {
      if (this.spawnedWaves[i]) continue;
      const w = waves[i];
      let due: boolean;
      if (w.trigger !== undefined) {
        due = this.objectives.some((o) => o.def.id === w.trigger && o.status === 'complete');
      } else {
        due = tick >= w.at_seconds * TICKS_PER_SECOND;
      }
      if (!due) continue;
      this.spawnedWaves[i] = true;
      const spawned: number[] = [];
      for (const u of w.units) {
        if (!u.from) throw new Error(`mission ${this.mission.id}: wave unit ${u.unit} has no "from"`);
        // `group`/`tag` pass through, so a wave can be addressed by the same
        // triggers a garrison can. Dropping them here is why `withdraw_to`,
        // `commit` and `eliminate_hvt` could not name a wave at all, and why
        // `wadi_halam_2_laager` works around it by spawning its four waves
        // through `timer_s` triggers instead (#88).
        spawned.push(
          ...this.spawnPlacement(
            { unit: u.unit, count: u.count, marker: u.from, group: u.group, tag: u.tag, fires_on_civilians: u.fires_on_civilians },
            1,
            undefined,
            true
          )
        );
      }
      // A wave the sim had no entity ids for spawned nothing: it stays silent (no event, no line).
      if (spawned.length === 0 && w.units.length > 0) continue;
      out.push({ kind: 'wave', tick, count: spawned.length });
      // The story voice on the wave, after the event it annotates -- the same
      // ordering a trigger's say keeps relative to its trigger event.
      if (w.say) out.push({ kind: 'say', tick, speaker: w.say.speaker, text: w.say.text });
      if (w.to && spawned.length > 0) {
        const [x, y] = this.markerPos(w.to);
        // A wave sweeps on from its marker, like a scripted commit above.
        this.sim.queueCommand({ kind: 'attackMove', ids: spawned, x, y, sweep: true });
      }
    }
  }

  private stepObjectives(tick: number, out: MissionEvent[]): void {
    // Three passes, no stored order (the runtime snapshot has a row for every field; the pass of an objective is a function of its
    // definition): every objective but the two kinds below in authored order, then each `escort` with an `until` (GH-1439), then each
    // `no_collateral_above`. An escort that waits on work must see that work complete on the tick it completes, whatever order the
    // mission authored them in; and a ceiling completes when every primary is, the escort included, so it runs last. A mission with
    // neither kind has an empty second and third pass, and its events and digest are what they always were.
    this.stepObjectivePass(tick, out, 0);
    this.stepObjectivePass(tick, out, 1);
    this.stepObjectivePass(tick, out, 2);
  }

  /** `evacuate_before`'s arrivals from `ids` (E3: the whole civilian list, or one group's), announced. */
  private collectEvacuees(ids: readonly number[] | undefined, z: readonly number[], tick: number, out: MissionEvent[]): void {
    if (ids === undefined) return;
    for (const civ of this.civFlight.collect(this.sim, ids, z)) {
      out.push({ kind: 'evacuated', tick, entity: civ });
    }
  }

  /** E12: whether an ACTIVE `evacuate_before` with `counts_rescued` counts civilian `id` (unscoped: every civilian; scoped:
   *  its groups). Active only, as `collect` runs only for an active evacuation (E3): a rescue that ends after the clock
   *  ran out (a late evacuation, or a discharge from a post he was admitted to in time) is Conduct, not a late save.
   *  Read on a `woundEvacuated` alone, so the scan over a handful of objectives costs nothing. */
  private rescueCounts(id: number): boolean {
    for (const o of this.objectives) {
      const d = o.def;
      if (o.status !== 'active' || d.type !== 'evacuate_before' || d.counts_rescued !== true) continue;
      const g = d.group;
      if (g === undefined) return true;
      if (typeof g === 'string' ? (this.groups.get(g) ?? []).includes(id) : g.some((n) => (this.groups.get(n) ?? []).includes(id))) return true;
    }
    return false;
  }

  /** How many an evacuation has to its name (E3): the one shared tally when it is unscoped, else the people of its groups
   *  who got out. Groups do not overlap (a placement carries one name), so the per-group counts add. No allocation. */
  private evacuatedFor(group: string | readonly string[] | undefined): number {
    if (group === undefined) return this.civFlight.evacuatedCount;
    if (typeof group === 'string') return this.civFlight.evacuatedCountIn(this.groups.get(group) ?? []);
    let n = 0;
    for (const name of group) n += this.civFlight.evacuatedCountIn(this.groups.get(name) ?? []);
    return n;
  }

  /** `civ.settlements_evacuated` (E3, the design §11.3): the people of the PRIMARY evacuations' groups who got out, when
   *  the mission has a primary evacuation and every one is scoped; otherwise (no primary evacuation, or an unscoped one)
   *  the whole tally, as every shipped mission writes it. Read once, at the end. */
  private settlementsEvacuated(): number {
    const primaries = this.objectives.filter((o) => o.def.primary && o.def.type === 'evacuate_before');
    if (primaries.length === 0 || primaries.some((o) => o.def.group === undefined)) return this.civFlight.evacuatedCount;
    const names = new Set<string>();
    for (const o of primaries) {
      const g = o.def.group;
      if (typeof g === 'string') names.add(g);
      else if (g !== undefined) for (const name of g) names.add(name);
    }
    let n = 0;
    for (const name of names) n += this.civFlight.evacuatedCountIn(this.groups.get(name) ?? []);
    return n;
  }

  /** `civ.hostages_recovered` for this mission (GH-3023, the lead, 22 Dec 2026: "Count everyone"): the people the enemy took
   *  who CAME IN, over the completed `hostages` evacuations, and not their `count`, which is only what winning needs.
   *  Someone came in when he was counted out (latched, so dying afterwards does not un-count him) or when he stands alive in
   *  the evacuation's zone at the end, by the rule `collect` counts an arrival by (a downed or buried one has not arrived): a scoped evacuation stops collecting once it is complete (N32), so the last of a
   *  group that walks in after "six of the eight" has been met stands there uncollected, and is still a person who came in.
   *  Nobody is counted twice, however many evacuations name him. A mission with no completed one writes 0. Read once, at
   *  the end; it reads the sim and writes nothing. */
  private hostagesRecoveredHere(): number {
    const done = this.objectives.filter((o) => o.def.hostages === true && o.status === 'complete');
    if (done.length === 0) return 0;
    const st = this.sim.state;
    const came = new Set<number>();
    for (const o of done) {
      const z = this.zone(o.def.target);
      const g = o.def.group;
      const people: readonly number[][] = g === undefined ? [this.civIds] : typeof g === 'string' ? [this.groups.get(g) ?? []] : g.map((name) => this.groups.get(name) ?? []);
      for (const ids of people) {
        for (const id of ids) {
          if (came.has(id)) continue;
          if (this.civFlight.hasEvacuated(id)) came.add(id);
          else if (z !== undefined && st.alive[id] === 1 && this.civFlight.standsIn(this.sim, id, z)) came.add(id);
        }
      }
    }
    return came.size;
  }

  private stepObjectivePass(tick: number, out: MissionEvent[], pass: 0 | 1 | 2): void {
    for (const o of this.objectives) {
      if (o.status !== 'active') continue;
      if (objectivePass(o.def) !== pass) continue;
      const d = o.def;
      let complete = false;
      let failed = false;
      if (d.type === 'destroy_all') {
        // GH-18: a prisoner is out of the fight for good, so he counts as done (one sent to the rear is `alive` 0 already).
        complete = this.enemyIds.length > 0 && this.enemyIds.every((id) => this.sim.state.alive[id] === 0 || this.sim.isPrisoner(id));
      } else if (d.type === 'raze') {
        const targets = this.razeTargets.get(d.id) ?? [];
        complete =
          targets.length > 0 && targets.every((s) => this.sim.structures.alive[s] === 0);
        // A deadline, for the same reason `evacuate_before` has one, and it is
        // load-bearing rather than flavour. The only way a player levels an
        // unoccupied building is the `demolish` order: no command aims gunfire
        // at a structure, the automatic structure-fire path needs a hostile
        // inside it, breaching is refused for side 0 on purpose, and a called
        // strike costs intel a mission need not grant. So losing every unit
        // with the ability makes a raze primary permanently impossible — and
        // without a way to fail it, `checkEnd` has no end condition to reach
        // and the mission becomes unwinnable and unlosable at once. That is the
        // exact trap the comment in `checkEnd` describes.
        //
        // `validate_data.mjs` requires `seconds` on any PRIMARY raze objective,
        // because a primary is what creates the trap; a secondary that quietly
        // never completes costs the player nothing.
        failed = !complete && d.seconds !== undefined && tick >= d.seconds * TICKS_PER_SECOND;
      } else if (d.type === 'collapse') {
        const targets = this.collapseTargets.get(d.id) ?? [];
        // `targets.length > 0` for the same reason raze has it: an empty zone
        // must not read as an instant win. validate_data.mjs refuses a zone
        // containing no tunnel mouths at authoring time; this guard is the
        // runtime backstop for content that skipped the validator.
        complete = targets.length > 0 && targets.every((r) => this.sim.tnAlive[r] === 0);
        // And the same deadline, for the same trap: the only way a route
        // comes down is a charge worked by a unit with the ability, so losing
        // every such unit makes a collapse primary permanently impossible.
        failed = !complete && d.seconds !== undefined && tick >= d.seconds * TICKS_PER_SECOND;
      } else if (d.type === 'no_collateral_above') {
        // The ROE score is the one counter (`stepRoe` writes it, the HUD and the grade read it): collateral is what it
        // has lost from 100. Lost the tick it passes the ceiling, and it stays lost. It completes with the other
        // primaries (`stepObjectives` runs it in the second pass), so it is satisfied exactly when the mission is won without crossing it.
        failed = 100 - this.roeScoreValue > (d.threshold ?? 0);
        // Another primary ceiling does not gate this one, but a FAILED one does: that mission is lost, and this must not
        // be reported complete on the way out.
        complete =
          !failed &&
          this.objectives.every((x) =>
            !x.def.primary || (x.def.type === 'no_collateral_above' ? x.status !== 'failed' : x.status === 'complete'),
          );
      } else if (d.type === 'escort') {
        // Lost: `fail_after_losses` of the escorted units (default 1) are dead or taken (`remove` clears `alive` too). Arrived: EVERY
        // SURVIVING escorted unit stands in the zone at once (`standsIn` needs it alive), and every objective in `until` is complete.
        // Read each tick, never latched, and the dead cannot block the arrival once the tolerance lets the escort outlive them; with the
        // default limit of 1 a death has already failed it, so "surviving" and "all" are the same set. A loss is permanent (`alive`
        // never returns to 1), so the count needs no history. Failure wins a tie: the escort cannot be reported complete on the tick it
        // crosses its limit. `start()` guarantees the tag is non-empty and the zone exists. Stateless on purpose: the verdict is a
        // function of this tick's bodies and objective statuses, and of the mission clock where the escort carries a deadline
        // (GH-3189), so it adds no column and no hash word.
        const ids = this.tags.get(d.target ?? '') ?? [];
        const dest = this.zone(d.zone);
        let lost = 0;
        let present = 0;
        let arrived = 0;
        for (const id of ids) {
          if (this.sim.state.alive[id] === 0) lost++;
          else {
            present++;
            if (dest !== undefined && this.standsIn(id, dest)) arrived++;
          }
        }
        failed = lost >= (d.fail_after_losses ?? 1);
        complete =
          !failed &&
          dest !== undefined &&
          present > 0 &&
          arrived === present &&
          (d.until === undefined || d.until.every((u) => this.objectives.some((x) => x.def.id === u && x.status === 'complete')));
        // GH-3189: a deadline (`seconds`, legal only beside `until`). Still incomplete on the tick the mission clock reaches it, the
        // escort fails; one that completes on that very tick completes, as a raze does on its own. Read off this tick's clock, the
        // same clock a save restores (`sim.tickCount`), so it stores nothing: no column, no hash word, no snapshot row. A loss on
        // the deadline tick has already failed it above, for the loss's reason and with the same single event.
        if (!failed && !complete && d.seconds !== undefined && tick >= d.seconds * TICKS_PER_SECOND) failed = true;
      } else if (d.type === 'eliminate_hvt') {
        const ids = this.tags.get(d.target ?? '') ?? [];
        // Eliminated means KILLED. A `remove` trigger (the enemy's act: an escape, an
        // abduction) sets `alive` to 0 exactly as a death does and also sets `removed`,
        // the one flag that tells the two apart (`casualties_pct` reads it the same way).
        // GH-815: reading `alive` alone ticked the objective for a target who got away.
        // GH-18 (the lead, 20 Dec, Q4): a captured target completes it too, "captured or killed" (the narrative contract):
        // a prisoner on the board, or one sent to the rear (`alive` 0, never `removed`, so the killed test takes him).
        complete =
          ids.length > 0 &&
          ids.every((id) => (this.sim.state.alive[id] === 0 && this.sim.state.removed[id] !== 1) || this.sim.isPrisoner(id));
        // And a target who got away cannot be killed afterwards, so the objective is
        // permanently impossible: fail it now, as `evacuate_before` fails at its deadline.
        // Left active, a primary would hang until the time limit and end as "withdrawn",
        // blaming the player's clock for the enemy's escape. A failed primary ends the
        // mission in defeat with `defeatCause: { objective }`.
        failed = !complete && ids.some((id) => this.sim.state.removed[id] === 1);
      } else if (d.type === 'locate') {
        if (d.target) {
          const ids = this.tags.get(d.target) ?? [];
          complete = ids.length > 0 && ids.every((id) => this.identified.has(id));
        } else {
          complete = this.identified.size >= (d.count ?? 1);
        }
      } else if (d.type === 'survive_until') {
        complete = tick >= (d.seconds ?? 60) * TICKS_PER_SECOND;
      } else if (d.type === 'capture') {
        const z = this.zone(d.target);
        // GH-976: `contestedIn` is NOT told the side. Whether a living unit of one side and a living unit of
        // the other both stand in the zone, within the contest radius, is the same fact from either seat
        // (the filters on each -- alive, on the surface, not down -- are the same), so the side-0 form answers
        // for a side-1 objective too. (Passing the side was written and deleted: a mutation of it was green,
        // because it cannot change an answer.)
        const side = d.side === 1 ? 1 : 0;
        const groundOnly = d.ground_only === true;
        const present = z !== undefined && this.livingIn(z, side, groundOnly) > 0;
        const held = present && z !== undefined && !this.contestedIn(z, groundOnly);
        o.paused = held ? null : present ? 'contested' : 'unheld';
        if (held) o.holdTicks++;
        else o.holdTicks = 0; // taking ground has to be done in one go
        complete = o.holdTicks >= (d.seconds ?? 10) * TICKS_PER_SECOND;
      } else if (d.type === 'hold_for') {
        const z = this.zone(d.target);
        const side = d.side === 1 ? 1 : 0;
        const present = z !== undefined && this.livingIn(z, side) > 0;
        const held = present && z !== undefined && !this.contestedIn(z);
        o.paused = held ? null : present ? 'contested' : 'unheld';
        if (held) o.holdTicks++;
        complete = o.holdTicks >= (d.seconds ?? 60) * TICKS_PER_SECOND;
      } else if (d.type === 'score') {
        // GH-976: `stepGoals` has already added this tick's points to `holdTicks`.
        complete = o.holdTicks >= (d.score?.target ?? 0) * SCORE_UNITS;
      } else if (d.type === 'evacuate_before') {
        const z = this.zone(d.target);
        // Say so on the way out. `collect` clears `alive`, which is the ONLY
        // record that this civilian left the map and the identical record a
        // casualty leaves -- so without this the renderer has no way to tell a
        // rescue from a killing, and drew the death pose for both. The ids
        // come back from the same branch that latched them, so the two cannot
        // disagree: exactly once per civilian, never for one who died.
        //
        // E3: a scoped evacuation collects its own groups and nobody else, and only while it is active (this pass skips
        // every other objective), so once it is complete a late arrival of its group stands in the zone uncounted (N32).
        if (z !== undefined) {
          const g = d.group;
          if (g === undefined) this.collectEvacuees(this.civIds, z, tick, out);
          else if (typeof g === 'string') this.collectEvacuees(this.groups.get(g), z, tick, out);
          else for (const name of g) this.collectEvacuees(this.groups.get(name), z, tick, out);
        }
        complete = this.evacuatedFor(d.group) >= (d.count ?? 1);
        // The deadline is the whole point: a clock the player cannot see expire
        // is a hidden model (GDD §5.8), which is why this latches a status the
        // HUD already draws rather than failing silently.
        failed = !complete && tick >= (d.seconds ?? 300) * TICKS_PER_SECOND;
      }
      if (complete) {
        // A goals-only room has no stripes to earn and no intel to pay (GH-976).
        if (this.ctx.goalsOnly !== true) {
          this.creditContribution(o.def);
          this.payObjective(d, tick, out);
        }
        o.status = 'complete';
        o.completeTick = tick;
        out.push({ kind: 'objective', tick, id: d.id, status: 'complete' });
        if (d.say) out.push({ kind: 'say', tick, speaker: d.say.speaker, text: d.say.text });
      } else if (failed) {
        this.failObjective(o, tick, out);
      }
    }
  }

  /** An objective fails: status, the event, and its authored line. One place, for the objective pass and for a ceiling
   *  that a Conduct deduction crosses (`stepRoe`). */
  private failObjective(o: ObjectiveState, tick: number, out: MissionEvent[]): void {
    o.status = 'failed';
    out.push({ kind: 'objective', tick, id: o.def.id, status: 'failed' });
    if (o.def.say_on_fail) {
      out.push({ kind: 'say', tick, speaker: o.def.say_on_fail.speaker, text: o.def.say_on_fail.text });
    }
  }

  /** Whether a dead entity was a human's (`unitLost`): side 0's, or side 1's when a human holds it. */
  private isPlayerLoss(id: number): boolean {
    const side = this.sim.state.side[id];
    return side === 0 || (side === 1 && this.sim.isHumanHeld(1));
  }

  private checkEnd(tick: number, out: MissionEvent[]): void {
    // N3 Task 3 (P-9): a mission with no objectives has nothing to win, so it never ends by
    // itself; whoever runs it decides (a versus room: `outcome.ts`). Without this, a versus
    // runtime ended as a wipe the tick its last BUILT side-0 unit died (production spawns into
    // `playerIds`; the placed force does not), and income and production stopped for good.
    // The return skips EVERY end check, the ROE floor and `time_limit_s` too, not only the wipe:
    // a versus mission authors neither. Every shipped mission has at least one objective
    // (`minItems: 1`), so none reaches this.
    if (this.objectives.length === 0) return;
    const primaries = this.objectives.filter((o) => o.def.primary);
    const won = primaries.length > 0 && primaries.every((o) => o.status === 'complete');
    const wiped = this.forceWiped();
    // An ROE collapse loses the mission even with objectives in hand — and so
    // does a failed primary. `evacuate_before` is the first objective type
    // that can become 'failed'; without this, a mission that marks one
    // primary and misses its deadline can never end: victory needs every
    // primary complete, defeat was wipe-or-ROE only, and the player is left
    // in a mission that is unwinnable and unlosable at once.
    const failedPrimary = primaries.some((o) => o.status === 'failed');
    // #540: the time limit. With every timed primary resolved, a mission whose open primaries
    // cannot fail (`locate`, `capture`, `hold_for`; `eliminate_hvt` fails only when its target is removed) ends only in a win, a wipe or
    // an ROE collapse, and a player who cannot finish waits forever. A win on the same tick wins;
    // any other loss on the same tick keeps its own cause.
    const limit = this.mission.time_limit_s;
    const timedOut = !won && limit !== undefined && tick >= limit * TICKS_PER_SECOND;
    const lost = wiped || this.roeFailed || failedPrimary || timedOut;
    if (!lost && !won) return;

    this.ended = true;
    this.withdrawnValue = timedOut && !wiped && !this.roeFailed && !failedPrimary;
    this.resultValue = lost ? 'defeat' : 'victory';
    const roeRating = this.roeScoreValue;

    // Produce the carry-over, filtered to the declared contract. Units that
    // killed something come back a level more veteran (cap 3).
    const survivors: string[] = [];
    const roster: LedgerRosterEntry[] = [];
    const missing: LedgerMissingEntry[] = [];
    for (const id of this.playerIds) {
      // GH-298 (officers S7): a person, not a hull. His record is `roster.officers`, the app's (`officerOutcome`).
      if (this.officerIds.includes(id)) continue;
      // GH-1380 (the lead's roster ruling, 20 Nov 2026): a body off the board comes home unless he is LOST (dead) or
      // TAKEN. A `remove` trigger's body and a rescued wounded man (ADMITTED or GONE) return to the brigade alive, as a
      // survivor; an abducted one is MISSING (below). Neither ever gets a memorial: `roster.lost` is fed by `unitLost`.
      if (this.sim.state.alive[id] !== 1) {
        if (this.isLost(id)) continue;
        if (this.isTaken(id)) {
          // L-1: a loaned body is the lender's, missing or not.
          if (this.onLoan.has(id)) continue;
          const origin = this.entityRoster.get(id);
          missing.push({
            ...origin,
            type: this.sim.unitTypes[this.sim.state.typeIdx[id]].id,
            veterancy: this.sim.state.veterancy[id],
            missions: origin?.missions ?? 0,
            kills: (origin?.kills ?? 0) + (this.kills.get(id) ?? 0),
            missionId: this.mission.id,
          });
          continue;
        }
      }
      const typeId = this.sim.unitTypes[this.sim.state.typeIdx[id]].id;
      survivors.push(typeId);
      let vet = this.sim.state.veterancy[id];
      if (this.contributed.has(id) && vet < 3) {
        vet++;
        this.promotedValue++;
      }
      const origin = this.entityRoster.get(id);
      const entry: LedgerRosterEntry = {
        type: typeId,
        veterancy: vet,
        missions: (origin?.missions ?? 0) + 1,
        kills: (origin?.kills ?? 0) + (this.kills.get(id) ?? 0),
      };
      if (origin?.name !== undefined) entry.name = origin.name;
      // GH-707 P2: the service-record wound counts, written only once non-zero.
      const hurt = (origin?.wounded_in_action ?? 0) + (this.woundedIn.get(id) ?? 0);
      if (hurt > 0) entry.wounded_in_action = hurt;
      const saved = (origin?.rescued ?? 0) + (this.rescuedBack.get(id) ?? 0);
      if (saved > 0) entry.rescued = saved;
      // L-1 (GH-183): a loaned body goes back to the lender. It stays in `survivors` (the
      // debrief count) and, for a starting-force body, in `startingHome` (credits; a reinforced
      // body was never in `startingIds`), but never joins the brigade's roster.
      if (this.onLoan.has(id)) continue;
      roster.push(entry);
    }
    // Survivors first, then whoever was never fielded: a unit that stayed in the pool
    // neither served nor changed, and dropping it because this mission's placements did
    // not call for its type was the silent deletion spec §4.7 names.
    for (const left of this.rosterPool) roster.push({ ...left });
    // Best-of per mission. Storage only -- no averaging here, because an average is
    // division and this package bans floating point. See LedgerData['roe.mission_ratings'].
    const prevRatings = this.ctx.ledger?.['roe.mission_ratings'];
    const merged: Record<string, number> = {};
    if (prevRatings !== null && typeof prevRatings === 'object') {
      const prior = prevRatings as Record<string, number>;
      for (const k of Object.keys(prior)) merged[k] = prior[k];
    }
    const best = merged[this.mission.id];
    if (typeof best !== 'number' || roeRating > best) merged[this.mission.id] = roeRating;
    // Rebuilt in sorted key order -- after this mission's entry is merged in, not
    // before -- so the saved object is stable rather than insertion-ordered regardless
    // of which mission was just played. Matches how intel.marked_positions is sorted
    // below. (Sorting only the incoming prior keys and appending the current mission's
    // key afterward leaves *that* key out of order, which is the bug this guards.)
    const ratings: Record<string, number> = {};
    for (const k of Object.keys(merged).sort()) ratings[k] = merged[k];

    // The grade, best-of per mission, sorted keys -- the same shape and the same
    // reasoning as `ratings` above. `this.stars` reads `resultValue`, set above.
    let lostCount = 0;
    for (const id of this.playerIds) if (this.isLost(id)) lostCount++;
    const thisResult: MissionResult = { stars: this.stars, roe: roeRating, ticks: tick, lost: lostCount };
    const prevResults = this.ctx.ledger?.['campaign.mission_results'];
    const mergedResults: Record<string, MissionResult> = {};
    if (prevResults !== null && typeof prevResults === 'object') {
      const prior = prevResults as Record<string, MissionResult>;
      for (const k of Object.keys(prior)) mergedResults[k] = prior[k];
    }
    const priorResult = mergedResults[this.mission.id];
    if (priorResult === undefined || betterResult(thisResult, priorResult)) {
      mergedResults[this.mission.id] = thisResult;
    }
    const results: Record<string, MissionResult> = {};
    for (const k of Object.keys(mergedResults).sort()) results[k] = mergedResults[k];

    // Best-of per mission, sorted keys -- the same shape as `ratings` and `results`
    // above. Counted from completed `hostages` evacuations only, so a mission with
    // none writes 0 rather than leaving the key absent. The people who came in, not
    // the objective's `count` (GH-3023).
    const recoveredHere = this.hostagesRecoveredHere();
    const prevRecovered = this.ctx.ledger?.['civ.hostages_recovered'];
    const mergedRecovered: Record<string, number> = {};
    if (prevRecovered !== null && typeof prevRecovered === 'object') {
      const prior = prevRecovered as Record<string, number>;
      for (const k of Object.keys(prior)) mergedRecovered[k] = prior[k];
    }
    const priorRecovered = mergedRecovered[this.mission.id];
    if (typeof priorRecovered !== 'number' || recoveredHere > priorRecovered) {
      mergedRecovered[this.mission.id] = recoveredHere;
    }
    const recovered: Record<string, number> = {};
    for (const k of Object.keys(mergedRecovered).sort()) recovered[k] = mergedRecovered[k];

    // GH-18: prisoners taken here, best-of per mission, sorted keys -- `civ.hostages_recovered`'s shape and reasoning. Read
    // from the sim's own columns (carried by its snapshot), so a resumed mission counts the men taken before the save.
    let takenHere = 0;
    for (const id of this.enemyIds) if (this.sim.isPrisoner(id) || this.sim.wasSentToRear(id)) takenHere++;
    const prevTaken = this.ctx.ledger?.['prisoners.taken'];
    const mergedTaken: Record<string, number> = {};
    if (prevTaken !== null && typeof prevTaken === 'object') {
      const prior = prevTaken as Record<string, number>;
      for (const k of Object.keys(prior)) mergedTaken[k] = prior[k];
    }
    const priorTaken = mergedTaken[this.mission.id];
    if (typeof priorTaken !== 'number' || takenHere > priorTaken) mergedTaken[this.mission.id] = takenHere;
    const taken: Record<string, number> = {};
    for (const k of Object.keys(mergedTaken).sort()) taken[k] = mergedTaken[k];

    const produced: LedgerData = {};
    for (const key of this.mission.ledger.produces) {
      if (key === 'roster.surviving_units') {
        produced[key] = roster;
        // GH-1380: the missing ride this key's contract, appended to what came in, and only when there is one to add.
        if (missing.length > 0) {
          const prior = this.ctx.ledger?.['roster.missing'];
          produced['roster.missing'] = [...(Array.isArray(prior) ? prior : []), ...missing];
        }
      }
      else if (key === 'roe.mission_ratings') produced[key] = ratings;
      else if (key === 'campaign.mission_results') produced[key] = results;
      else if (key === 'civ.hostages_recovered') produced[key] = recovered;
      else if (key === 'prisoners.taken') produced[key] = taken;
      else if (key === 'campaign.completed_missions') {
        const prevDone = this.ctx.ledger?.['campaign.completed_missions'];
        const done = Array.isArray(prevDone) ? [...prevDone] : [];
        if (this.resultValue === 'victory' && !done.includes(this.mission.id)) done.push(this.mission.id);
        produced[key] = done;
      }
      else if (key === 'civ.settlements_evacuated') produced[key] = this.settlementsEvacuated();
      else if (key === 'intel.marked_positions') {
        // Union with what came in: intel accumulates across a campaign rather than
        // being replaced, so a later mission cannot un-know what an earlier one saw.
        // Sorted so the ledger is stable rather than insertion-ordered.
        const merged = new Set([...this.marked, ...this.markedThisMission]);
        produced[key] = [...merged].sort();
      }
      // Unknown keys: declared for the future, produced by nothing yet.
    }

    out.push({
      kind: 'missionEnd',
      tick,
      result: this.resultValue,
      roeRating,
      survivors,
      ledger: produced,
    });
  }
}
