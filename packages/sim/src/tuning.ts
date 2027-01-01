// Combat model tuning constants (GDD §5). Every knob the backtest harness
// calibrates against the §5.7 targets lives HERE, expressed as raw Q16.16
// integers (float literals are banned in the sim; the decimal value is in
// the comment). Change a value → rerun `pnpm balance`.

// --- detection (5.1) -------------------------------------------------------
/** Rate constant k in P(detect,dt) = 1 - exp(-k * strength * dt). */
export const K_DETECT = 1310720; // 20.0
/** Per-tick confidence decay when no observer holds LOS. e^(-0.1 * 0.05). */
export const CONTACT_DECAY = 65209; // 0.99501
export const SUSPECTED_AT = 16384; // 0.25
export const IDENTIFIED_AT = 45875; // 0.70
export const LOST_AT = 13107; // 0.20 (hysteresis below SUSPECTED_AT)
/** Targeted fire (GH-420, ruling R-4): how many CONSECUTIVE ticks an ordered
 *  focus may sit below IDENTIFIED_AT -- the confidence selectTarget itself
 *  stops shooting at -- before the order is dropped. The unit spends them
 *  walking to where its side last saw the target; re-identification resets
 *  the count. 100 ticks is 5 s, the same order as the contact decay it
 *  follows: from ONE, CONTACT_DECAY takes ln(0.70)/ln(0.99501) ~ 71 ticks
 *  (3.6 s) unobserved to fall below 0.70, so the grace from the LAST
 *  SIGHTING is ~171 ticks, about 8.6 s, not 5 s. Change this, not the decay,
 *  to move it. Integer ticks, not Q16.16. */
export const FOCUS_LOST_TICKS = 100; // 5 s
/** Targeted fire (GH-420, ruling R-22): the hysteresis band at the edge of a
 *  focused unit's reach. A unit that has STOPPED (`moving` 0) keeps its
 *  stance until the target is more than `effectiveRange + FOCUS_REACH_SLACK`
 *  away; one that is still walking stops at the plain effective range. So a
 *  target sitting on the edge cannot make a halt-to-fire man kneel, rise,
 *  kneel and rise again: it takes a clear half tile of retreat to stand him
 *  up, and he has to walk back to the plain edge to sit down again.
 *
 *  A DESIGN constant, not a measured one. The reasoning: one drop plus one
 *  rise is KNEEL_DROP_TICKS + KNEEL_RISE_TICKS = 8 ticks = 0.4 s, and 0.5
 *  tile is more than a target crosses in that time at up to 1.25 tiles/s,
 *  which covers every foot unit that walks (0.85-0.95; `charge_squad` at 1.9
 *  does not fit) and the Lavi (1.1), while staying small enough that a unit
 *  never holds visibly far beyond its weapon's effective range. It moves
 *  only the stop/close decision (`focusInReach`): what a slot may FIRE at is
 *  still `rangeSq`, via selectTarget. */
export const FOCUS_REACH_SLACK = 32768; // 0.5 tile
/** Signature multiplier while moving. */
export const MOTION_SIG = 98304; // 1.5
/** Signature multipliers by cover level 0-3 (concealment). */
export const COVER_SIG = new Int32Array([65536, 49152, 32768, 22938]); // 1, .75, .5, .35
/** Extra occlusion per cover tile crossed by the sight line. */
export const OCCL_PER_COVER = 22938; // 0.35
/** Ticks after firing during which firing_signature_mult applies. */
export const FIRING_SIG_TICKS = 60; // 3 s
/** Detection distance² floor — point blank is never division by zero. */
export const MIN_DETECT_DIST_SQ = 65536; // 1 tile²

// --- hit (5.2) -------------------------------------------------------------
/** Range-falloff sharpness by weapon class: falloff = exp(-scale*(r/r_eff)²).
 *  Guided weapons (ATGM) barely decay inside their envelope — accuracy is
 *  launch-condition-dominated, which is what makes ATGM Pk ≈ 0.7 real. */
export const FALLOFF_SCALE = new Int32Array([
  65536, // apfsds
  65536, // heat
  65536, // he
  16384, // atgm — guided, 0.25
  65536, // rpg
  65536, // small_arms
  65536, // hmg
  65536, // autocannon
  65536, // mortar
  65536, // rocket
  65536, // interceptor
  65536, // demolition
  65536, // directed_energy
]);
/** Hit-chance cover modifiers by cover level 0-3 (GDD: 0.2 … 1.0). */
/** Hit-chance cover modifiers by cover level 0-3 (GDD: 0.2 … 1.0).
 *  Retuned when attack-move learned to sweep: the old numbers passed 3:1
 *  partly because stalled attackers ran out the mission clock, so part of
 *  the defensive advantage was an artefact rather than the model. With
 *  attackers pressing properly, cover has to carry it. */
export const COVER_HIT = new Int32Array([65536, 24576, 9011, 5898]); // 1, .375, .1375, .09
/** Weapon range a unit gains from inside a building, Q16.16 tiles, on top of
 *  measuring from the window (lead ruling 2026-10-14, GH-34). Maximum and
 *  effective range both; not sight, not minimum range. +1 by the lead's ruling
 *  of 2026-10-14 (L-2), from a measured +1/+2 table
 *  (docs/superpowers/plans/2026-10-14-garrison-overhaul.md): §5.7 identical for
 *  both; +2 broke two more missions and two unlock gates. */
export const GARRISON_RANGE_BONUS = 65536; // 1 tile
/** GH-972: how far a group order may spill past the building the player named, to the nearest one with room
 *  (measured centroid to centroid from that building). 10 tiles squared, in the
 *  `distSqFx` scale (a tile is 256 units, so a tile squared is 65536), the shape of `LOAD_RANGE_SQ`. */
export const SPREAD_REACH_SQ = 6553600;
export const TARGET_MOTION_MOD = 45875; // 0.7
export const MOVING_STANCE_MOD = 36045; // 0.55
/** k in accuracy_mult = 1 / (1 + k * S). */
export const SUPP_K = 98304; // 1.5

// --- penetration (5.3) -----------------------------------------------------
/** sigma = PEN_SIGMA_MULT * penetration (dispersion of the pen curve). */
export const PEN_SIGMA_MULT = 7864; // 0.12
export const SIGMA_MIN = 65536; // 1 mm RHA
/** Max obliquity armor bonus at the edge of a facing arc. */
export const OBLIQ_MAX = 13107; // 0.2
/** ERA multiplier vs shaped charge (heat/rpg/atgm). */
export const ERA_SHAPED_MULT = 98304; // 1.5
/** Facing arcs, Q16.16 turns: front/rear are ±60° from axis. */
export const ARC_60 = 10923; // 60°
export const ARC_120 = 21845; // 120°
/** Below this frontal armor a unit is "soft": no component table, direct damage. */
export const SOFT_ARMOR_LIMIT = 1966080; // 30 mm

// --- target selection (5.3 applied to the gunner's choice) -----------------
/** An ARMOURED target counts as one a weapon can hurt only when the weapon's
 *  real P(penetration) against the face it presents to the shooter -- the
 *  same curve resolveHit rolls -- reaches this. Below it a shot is a clang on
 *  the hull: still taken as a last resort (bounce suppression), never in
 *  preference to a target the weapon can hurt. 0.05 separates a 30 mm on an
 *  Eitan's side (0.08) from the same gun on a Lavi's rear (0.02). */
export const PEN_HURTS_MIN = 3277; // 0.05
/** Anti-armour weapons (apfsds, heat, atgm, rpg) rank a soft target --
 *  infantry, a jeep -- or an armed hull with its firepower killed as if it
 *  stood further away, so a hurtable armed vehicle at similar range wins the
 *  shot. An unarmed HARD hull (the D9) is not down-ranked: the breacher is a
 *  prime target (GH-2750, the lead, 18 Dec).
 *  A plain integer multiplier on squared distance: 4 = twice the distance. */
export const ANTI_ARMOR_SOFT_RANK_SQ = 4; // 2x distance

// --- component table (5.4), integer percent weights ------------------------
export const COMP_CREW_SHAKEN = 45;
export const COMP_MOBILITY = 20;
export const COMP_FIREPOWER = 15;
export const COMP_BOTH = 12;
/** Mobility kills (#706, spec 2026-10-22-mobility-kills-design §3.3): a SLOWED
 *  hull (`mobilityDamaged`: the first mobility hit on `gear: wheels`, or a crew
 *  field fix) moves at this integer percent of its `stepPerTick`. 50 is the
 *  spec's number as ruled (a wheel shot out halves the pace); no measurement
 *  behind it. */
export const MOB_DAMAGED_PCT = 50;
/** Ticks of quiet (no damage taken) for a stuck ground hull's crew to fix it
 *  to slowed: 90 s at the sim's 20 Hz (TICKS_PER_SECOND in sim.ts, pinned by
 *  mobility.test.ts). 90 s is the lead's ruling of 22 Oct (spec §3.0 item 3). */
export const FIELD_FIX_TICKS = 90 * 20;
/** GH-2779: the most flow-field CELLS one tick may spend building the fields of move orders (a box-select move gives each member a
 *  slot, and each slot wants a field), split evenly between the two sides: each side's orders may build half of it a tick (the
 *  manager's ruling: keyed by side, not by the order commands apply in, so neither seat of a versus room is the one always deferred). A
 *  member past its side's half walks the order's anchor field (toward the click, or checkpoint 1 on a march) and its own field is built
 *  on a later tick, oldest order first (`Sim.drainSlotFields`). An order of one unit has no anchor: past the half
 *  the unit stands until its field is built. Only the fields of move orders (and a group's anchors) are charged and only they are deferred. 524,288 cells is 128 fields at 64x64 (64 a side), 227 at 48x48 (113), 81 at 80x80 (40) and 56 at 96x96 (28): about
 *  14 ms of builds a tick on the M5 Pro at the GH-2766 per-build cost (105-111 µs a 64x64 field).
 *  Why this much: equal shares are not equal waits, because one army is twice as large. In a KDF against Sarim versus room the KDF orders
 *  13 ground units and Sarim 26 or 27. At 262,144 a side built 14 fields a tick at 96x96, so about 12 of Sarim's started each big order a
 *  tick late and at most one of the KDF's did. At 28 neither army waits at the sizes the placed rooms field. A side that orders more than
 *  28 ground units on a 96x96 map still waits a tick or two, and the larger army still waits longer. No scripted world (the golden pins, balance,
 *  playtest's plans) comes near a side's half (the most one tick builds is 55,296 cells, in playtest), so all of them play byte for byte as
 *  before. A PLAYER's group order can: more than 113 uncached slot fields in one tick on a 48x48 map, 40 at 80x80 or 28 at 96x96. Those are
 *  spread over a few ticks; a group's members walk toward the click meanwhile. */
export const FIELD_BUILD_BUDGET_CELLS = 524_288;
/** A `repair` unit (demo_squad, dozer_d9) standing still within this many
 *  tiles of a stuck hull doubles its field-fix rate (45 s). 2 tiles is the
 *  spec's number (§3.4 item 3): close enough to read as "working on it". */
export const FIELD_FIX_ASSIST_RADIUS = 2;
/** GH-10 S2 (the repair design, D6, ruled on GH-10): an ordered repairer works a hull when the gap between them is at most this, in Q16.16
 *  tiles (0.5): from the patient's footprint capsule (GH-421) to the repairer's capsule for a vehicle (the D9), to its centre for a foot
 *  repairer. A gap, not a centre distance: nose to tail a D9 and a Lavi cannot bring their centres within 2.2 tiles. An estimate. */
export const REPAIR_GAP = 32768;
/** GH-10 S2: the clearance a repairer leaves at the patient's flank point (Q16.16 tiles, 0.25): the point is the footprint's half-width,
 *  plus the repairer's own half-width (0 on foot), plus this, out from the footprint's centre along the side normal. Below REPAIR_GAP,
 *  so a repairer that reaches its point is adjacent with 0.25 tiles to spare for where the walk stops. */
export const REPAIR_FLANK_CLEAR = 16384;
/** GH-10 S2 (D2, D3): while an ordered repairer is adjacent and still, a stuck hull's crew field-fix clock counts this many a tick, not
 *  1 (alone) or 2 (the passive assist): FIELD_FIX_TICKS (90 s) becomes 30 s, the workshop's own `repair_components_s`. */
export const REPAIR_FIELD_FIX_RATE = 3;
/** GH-10 S2: the step an ordered repair is working on a hull (`repairStep`, `repairJobOf`), in the order of the design's §2.4. NONE: no
 *  repairer is in place. STUCK: stuck to slowed, on the crew's field-fix clock. GEAR: slowed to sound. GUN: gun-out to live. HP: the
 *  components are sound and only hp is climbing to the job's ceiling. */
export const REPAIR_STEP_NONE = 0;
export const REPAIR_STEP_STUCK = 1;
export const REPAIR_STEP_GEAR = 2;
export const REPAIR_STEP_GUN = 3;
export const REPAIR_STEP_HP = 4;
/** Overmatch shift: shift = clamp((z - 1) * 10, 0, 30) percentage points moved
 *  off crew_shaken as penetration overmatch grows; the rest of the table shares them
 *  (GH-560 removed the catastrophic row, so the weights total 92 - shift). The same shift
 *  scales a penetration's hp cost (PEN_HP_OVERMATCH_DIV). */
export const OVERMATCH_SHIFT_PER_Z = 10;
export const OVERMATCH_SHIFT_MAX = 30;
/** GH-560 (lead ruling 1, 27 Oct): a penetration of a hard hull costs at least this fraction of its MAX hp,
 *  scaled by overmatch (PEN_HP_OVERMATCH_DIV). HP, not a roll, ends a vehicle: 2 hits at heavy overmatch,
 *  3 otherwise (spec 2026-10-27-vehicle-health-design 5.2). */
export const PEN_HP_FLOOR = 22282; // 0.34
/** The floor is multiplied by (DIV + shift) / DIV, shift being the 0-30 overmatch shift: x1.5 at most. */
export const PEN_HP_OVERMATCH_DIV = 60;
/** GH-868: the reference round for the floor. A penetration by a round of at least this damage pays the whole
 *  floor; a lighter round pays it in proportion to its damage (never less than its own damage). 85 is the
 *  ZU-23 / 30 mm chain gun / 30 mm cannon class, so the 12.7 / 14.5 mm rounds (DShK 40, pintle 34, coax 35,
 *  PKM 30) stop costing a third of a light hull's bar. R = 85 is the largest value that leaves every row the
 *  design table pins untouched (measured: _coord/gh868/options.md). */
export const PEN_HP_REF_DAMAGE = 5570560; // 85.0

// --- suppression (5.5) -----------------------------------------------------
/** Per-tick decay: e^(-lambda * dt), lambda = 0.15/s. */
export const SUPP_DECAY = 65046; // 0.99253
/** GH-298 (officers S3): lambda * dt per tick, Q16.16: 0.15/s x 0.05 s = 0.0075, 0.0075 x 65536 = 491.52, rounded
 *  to 492. A `supp_recovery_mult` aura decays at fx.expNeg(this x mult), computed once at load (1.5 -> 64802);
 *  fx.expNeg(492) is SUPP_DECAY within one ulp, and a mult of exactly 1 keeps SUPP_DECAY itself. */
export const SUPP_DECAY_LAMBDA_TICK = 492;
export const PIN_AT = 45875; // 0.70 — go to ground
export const UNPIN_AT = 29491; // 0.45 (hysteresis)
export const SUPP_CAP = 131072; // 2.0
export const NEAR_MISS_RADIUS_SQ = 94372; // 1.2 tiles squared
/** Incoming-suppression multiplier by cover level: entrenched troops keep
 *  their nerve. This is the asymmetry that makes clearing cost 3:1. */
/** Incoming-suppression multiplier by cover level: entrenched troops keep
 *  their nerve. This is the asymmetry that makes clearing cost 3:1. */
export const COVER_SUPP = new Int32Array([65536, 31130, 9011, 5898]); // 1, .475, .1375, .09
/** Suppression multiplier for fire that cannot hurt the target at all —
 *  rifle rounds cracking off an MBT. Noise, not a threat. Applies to a near
 *  miss and, since 2026-10-13, to a bounce off armour the round could never
 *  have penetrated. */
export const HARMLESS_SUPP = 6554; // 0.1
/** Hits, non-penetrating hits and blasts shake the crew this many times
 *  harder than a near miss. Q16.16 like every multiplier here: it goes through
 *  fx.mul, and as a plain 2 (the value from the first sim commit until
 *  2026-10-13) it meant 2/65536, so none of those paths suppressed at all.
 *  Its users: a hit on a soft target, a bounce off armour, a blast's splash
 *  (`splashAt`, and `splashDirect` for kamikaze and tunnel-collapse blasts),
 *  and a kamikaze's own bounce. */
export const BOUNCE_SUPP_MULT = 131072; // 2.0
export const CREW_SHAKEN_SUPP = 52429; // 0.8
/** Weapon suppression stat divided by this = suppression per near miss.
 *  Calibrated by the urban-ratio backtest: smaller means shots pin harder.
 *  Below ~600 mutual pinning stalls attackers and inverts the ratio curve.
 *  700 -> 730 on 2026-10-13 (lead ruling on #584), when hits, bounces and
 *  splash began to suppress: at 700 the max-tier smoke step read 88% (target
 *  >= 90%). Swept 700/710/720/725/730/740/750/800 -> max-tier 2:1+smoke
 *  88/85/88/88/98/95/93/98%; 730 is the smallest that passes every §5.7
 *  target at both tiers. */
export const SUPP_STAT_DIVISOR = 730;

// --- protective systems (5.6) ----------------------------------------------
/** Which weapon classes an APS can engage at all (shaped charge family). */
export const APS_INTERCEPTABLE_MASK = (1 << 1) | (1 << 3) | (1 << 4); // heat|atgm|rpg
/** P(intercept) velocity factor by weapon class index (0 where N/A). */
export const APS_VEL_F = new Int32Array([0, 49152, 0, 65536, 62259, 0, 0, 0, 0, 0, 0, 0, 0]); // heat .75, atgm 1.0, rpg .95
export const APS_SAT_WINDOW = 40; // 2 s
export const APS_SAT_PENALTY = 16384; // 0.25 per recent engagement
export const APS_SAT_CAP = 49152; // 0.75

// --- projectiles -----------------------------------------------------------
/** Flight speed by weapon class, Q16.16 tiles/s. 0 = hitscan (impact next tick). */
export const PROJ_SPEED = new Int32Array([
  0, // apfsds
  655360, // heat 10
  655360, // he 10
  393216, // atgm 6 (GH-3507: 4 before)
  524288, // rpg 8 (GH-3507: 6 before)
  0, // small_arms
  0, // hmg
  0, // autocannon
  262144, // mortar 4
  458752, // rocket 7 (GH-3507: 5 before)
  0, // interceptor
  131072, // demolition 2
  0, // directed_energy: resolves at once, no projectile (E6 GH-274)
]);
/** Miss scatter: radius = 0.5 + u tiles, u uniform in [0,1). */
export const SCATTER_BASE = 32768; // 0.5

// --- veterancy (campaign ledger carry-over) --------------------------------
/** Effective-accuracy bonus per veterancy level (0-3). */
export const VET_ACC_BONUS = 3932; // +6% per level
/** Incoming-suppression reduction per veterancy level. */
export const VET_SUPP_BONUS = 5243; // -8% per level

// --- stances / movement ----------------------------------------------------
/** Signature multiplier for an unsprung ambusher: weapons cold, heads down,
 *  minimum profile (GDD §6 behaviour vocabulary). */
export const AMBUSH_SIG = 32768; // 0.5
export const DEFAULT_TURN_DEG_S = 360;
/** How far a WALKING hull may point away from its line of march to aim at
 *  what it is shooting at, in Q16.16 turns.
 *
 *  This is an ANIMATION floor, not a combat knob, and it is the reason it may
 *  not be "simplified" away. There is exactly one movement clip and it is a
 *  forward walk, so a hull pointing further off its direction of travel than
 *  this slides its feet — the moonwalk that turning fully onto the target
 *  while moving produced. One eighth of a turn is also exactly one flow-field
 *  octant (`DIR_VX`/`DIR_VY`), so the aim may swing as far as the adjacent
 *  movement direction and no further; without a cap, a target abeam or behind
 *  puts the body up to 180° off the walk. Stationary hulls are unaffected —
 *  they have no walk cycle to contradict and turn onto the target freely.
 *
 *  `pnpm balance` cannot move it: the only hulls it applies to are
 *  `UnitType.bodyAimed` ones (soft AND isotropic), and `resolveHit` returns
 *  before it ever reads a soft target's facing. */
export const AIM_OFF_HEADING_MAX = 8192; // 0.125 turns = 45°
/** Ticks a unit that halts to fire (`UnitType.haltsToFire`: the foot units
 *  that shoot) spends getting down before its first shot: 0.2 s. The first
 *  shot is fired exactly this many ticks after the tick the unit first wanted
 *  to be down, and it does not move in between (spec
 *  `2026-10-05-infantry-halt-to-fire.md` §2).
 *
 *  Measured, not just reasoned (spec §6). In this model whoever shoots first
 *  at close range pins the other, and the attacker coming into sight is
 *  always the one getting down, so every tick here is paid by the assault.
 *  Max-tier 2:1 urban assault with smoke, shipped design: 6 (0.3 s, accepted
 *  by the lead 6 Oct) reads 88% on the gate's 60 seeds against a 90% floor
 *  (94% over 240); 4 (0.2 s) reads 97% (96% over 240). The realism-only
 *  first pick, 12 (0.6 s), read 68% under the first design. Kneeling adds no
 *  cover, accuracy or signature of its own (see `Sim.isEffectivelyMoving`). */
export const KNEEL_DROP_TICKS = 4;
/** Ticks a kneeling unit spends getting up before it moves again: 0.2 s. The
 *  unit moves again exactly this many ticks after the tick it started to
 *  rise. Same measurement and direction as the drop: a man getting up neither
 *  fires nor moves, and the rise is paid every time a target dies or a halt
 *  ends. */
export const KNEEL_RISE_TICKS = 4;
/** Attack-move with a target only in the band between effective and maximum
 *  range, and that target IN THE OPEN (cover level 0): a unit that halts to
 *  fire advances by bounds -- down and firing for BOUND_FIRE_TICKS, then up
 *  and moving for BOUND_MOVE_TICKS -- so the rear ranks of a larger force
 *  bring their rifles to bear (without it the Lanchester target failed: 16v8
 *  left 10.4 survivors against a 13.9 square law, the fight broke up into
 *  routs that lost contact). A band target IN COVER is not worth stopping
 *  short for: the squad closes to effective range instead. That half is the
 *  sight-upgrade fix -- 13 tiles of sight let a max-tier squad identify
 *  covered defenders in the band and bound against them under their fire
 *  (max-tier 2:1 + smoke 86% over 240 seeds; 96% with the split).
 *  Halting for good at maximum range was measured too: a 2:1 urban assault
 *  carried ~95%, two ratio steps. 2 s each; 60/20, 20/40 and 30/30 moved
 *  nothing outside noise. */
export const BOUND_FIRE_TICKS = 40;
export const BOUND_MOVE_TICKS = 40;
/** Speed right-shift while pinned. Calibrated to 6 (÷64 — effectively
 *  halted): together with pinned-units-hold-fire this is what makes fire
 *  superiority decisive and the urban 3:1 ratio emerge in the backtest.
 *  GDD 5.5's "movement halved" (shift 1) let assaults creep through
 *  defensive fire and flattened the ratio curve. */
export const PIN_SPEED_SHIFT = 6;
/** Soft units pinned continuously this long rout (GDD 5.5a): 10 s. */
export const ROUT_AFTER_TICKS = 200;
/** Routed units flee at half speed, this far from the nearest known threat. */
export const ROUT_SPEED_SHIFT = 1;
export const ROUT_DISTANCE = 393216; // 6 tiles

/** Surrender (GH-18, design GH-2794 §2-§3; the lead's rulings Q1-Q7 of 20 Dec 2026). Read only once a world has
 *  called `Sim.enableSurrender()`. A routed side-1 foot unit that no hostile fire has landed on for
 *  SURRENDER_QUIET_TICKS gives himself up to the nearest side-0 foot unit that holds him identified: within
 *  SURRENDER_REACH at once, or within SURRENDER_RALLY_REACH on the tick he would otherwise rally. Squared Q16.16
 *  distances, the `distSqFx` form: 2 tiles is 2^2 x ONE, 4 tiles 4^2 x ONE. */
export const SURRENDER_REACH_SQ = 262144; // (2 tiles)^2
export const SURRENDER_RALLY_REACH_SQ = 1048576; // (4 tiles)^2
/** 2 s with no hostile fire landing on him: the "approached rather than fired on" half of the rule. */
export const SURRENDER_QUIET_TICKS = 40;
/** A prisoner with a side-0 guard within this reach counts toward being sent to the rear. (2 tiles)^2. */
export const PRISONER_GUARD_REACH_SQ = 262144;
/** Guarded ticks (cumulative: a guard who steps away loses nothing) before a prisoner is sent to the rear, 10 s. */
export const PRISONER_PROCESS_TICKS = 200;

/** Vehicle separation (GH-421): the valve. A hull's `sepWait` rises by 2 for each tick it stands blocked
 *  and by 1 for each tick it steers round, and falls by 1 for each free tick that follows a free tick;
 *  from this count (40: twenty ticks of standing, 1 s) the hull takes its step anyway ("ghosts") until
 *  the count has fallen below it again, so a jam never becomes a deadlock. */
export const SEP_VALVE_TICKS = 40;
/** GH-2962: how long a hull goes on trying to drive round a parked one that covers its goal, in the valve's count
 *  (2 a tick standing, 1 a tick steering), before it ends the leg where it stands. It never ghosts while trying. */
export const SEP_PASS_TICKS = 80;
/** The pass-through rule (GH-2990): a hull is "inside" a standing hull when their bodies overlap by more than
 *  this (0.1 tile x 65536 = 6553.6, rounded). Under it two bodies graze, and no stop is refused for a graze. */
export const SEP_INSIDE_MIN = 6554;
/** The longest the end of a leg is refused (120 ticks, 6 s): after it the vehicle stops where it is, as it did
 *  before the rule. It is also the top of the range of `sepThru` a refused halt counts in; a halt's own limit is
 *  SEP_THRU_HALT_TICKS. */
export const SEP_THRU_TICKS = 120;
/** The allowance of a refused halt to fire (the manager's ruling of 23 Dec): 40 ticks (2 s) and 1.5 tiles in a
 *  straight line from where the halt was refused (squared, in the units `distSqFx` returns: 1.5 x 1.5 x 65536),
 *  whichever comes first; then the vehicle halts where it is, as it did before the rule. A halt to fire is the
 *  one stop the rule refuses that carries a hull towards what it is shooting at, so it has the short limits: with
 *  the limits it had first (120 ticks, 5 tiles) a refused gun truck on `long_crest` ended 0.9 tile nearer its enemy, and
 *  KDF won 78.5% of 192 fresh KDF-friendly games against 46.4% without the rule; with these, 54.2%. The price is
 *  overlap: time two standing hulls spend over 0.3 tile inside each other, versus and missions on 20 seeds, is
 *  18.2 pair-hours without the rule, 6.5 with the first limits and 10.8 with these. */
export const SEP_THRU_HALT_TICKS = 40;
export const SEP_THRU_HALT_TILES_SQ = 147456;
/** How near "the same place" is (5 tiles; squared, in the units `distSqFx` returns: 5 x 5 x 65536). A stop is
 *  refused once in a place: when a refusal is over, no stop of that hull (a halt, the end of a leg, an attack
 *  order's hold) is refused again until it is this far, in a straight line, from where one last was
 *  (`sepMayRefuse`). It limits no refusal while it runs: a halt has SEP_THRU_HALT_TILES_SQ, and the clearing at
 *  the end of a leg needs no distance limit. (It was first the halt's own limit too: the manager's number, 22 Dec.) */
export const SEP_THRU_TILES_SQ = 1638400;
/** `sepThru` values, for a hull (a team on foot has its own, below). 0: nothing owed. 1..SEP_THRU_TICKS: PASSING, the count of ticks since a halt to fire was
 *  refused (it is accepted at SEP_THRU_HALT_TICKS, so nothing writes above that). SEP_THRU_CLEAR+1..SEP_THRU_CLEAR+SEP_THRU_TICKS: CLEARING, the count since the end of a leg was refused.
 *  SEP_THRU_HELD: the stop was accepted, and is not tested again until the vehicle has really driven off: a step,
 *  not a pinned crawl, that leaves it clear of every standing hull. SEP_THRU_HOLD: stepFocus stopped the vehicle
 *  this tick to hold an attack order, and stepMovement has yet to say whether it may (never outlives the tick).
 *  Nothing writes 41..126, 128 or 249..254 for a hull. A team on foot (a circle, GH-3293) counts its pass through a
 *  crossing team in the same column: 1..SEP_THRU_TICKS, the ticks since the pass began plus one, and SEP_THRU_HELD once it
 *  has run out. So 41..120 are taken, and only 121..126, 128 and 249..254 are free. */
export const SEP_THRU_HOLD = 127;
export const SEP_THRU_CLEAR = 128;
export const SEP_THRU_HELD = 255;
/** cos 45 = sin 45 in Q16.16 (0.70711 x 65536 = 46340.95, rounded): the steering turn. */
export const SEP_COS_45 = 46341;
/** Halvings of a follow step: a hull behind a same-way mover closes up to within 1/32 of its step of contact. */
export const SEP_FOLLOW_HALVINGS = 5;

/** Extra flow-field cost per elevation level CLIMBED, in the same tenths-of-a-
 *  tile units the field already uses (COST_ORTH 10, COST_DIAG 14). One level of
 *  climb therefore costs what one extra tile of flat ground costs.
 *
 *  Descending is FREE, and the asymmetry is the design rather than an omission:
 *  high ground is expensive to attack and cheap to withdraw from. A symmetric
 *  cost would price a retreat downhill exactly like the assault that took the
 *  hill, and the withdraw-downhill option would stop existing.
 *
 *  A plain integer, added straight to an Int32Array of costs -- no Q16.16
 *  anywhere near the flow field, which is what keeps invariant 2 intact on the
 *  one code path every unit runs every tick.
 *
 *  `pnpm balance` cannot move it. All five GDD 5.7 scenarios are built directly
 *  by the harness on flat ground and never call `setElevation`, so every climb
 *  in them is 0. What this number is calibrated against is the ladder: only Tel
 *  Marum has relief, and only its three missions re-time when it changes. */
export const UPHILL_PER_LEVEL = 10;

// --- smoke (GDD ability vocabulary) -----------------------------------------
/** Density a fresh screen puts on each covered tile, and the per-tick burn
 *  that lifts it. 255 at 1 per tick ≈ 13 s of concealment, thinning at the
 *  edges sooner — long enough to cross a street, not a whole assault. */
export const SMOKE_MAX = 255;
export const SMOKE_DECAY = 1;
/** Radius of a laid screen, in tiles. */
export const SMOKE_RADIUS = 3;
/** Total density along a sight line that stops it entirely. */
export const SMOKE_BLOCKS_AT = 320;
/** Each smoky tile crossed multiplies hit chance by this (0.55). */
export const SMOKE_HIT_MULT = 36045;
/** Floor on the smoke hit penalty: firing blind still occasionally connects. */
export const SMOKE_HIT_FLOOR = 6554; // 0.1
/** Ticks before a unit can lay smoke again: 45 s. */
export const SMOKE_COOLDOWN = 900;
/** How far from itself a unit can place a screen, squared tiles. */
export const SMOKE_RANGE_SQ = 5242880; // 80 tile^2 ≈ 9 tiles

// --- sweeping (attack-move without a contact) -------------------------------
/** A swept position counts as searched inside this radius: squared tiles. */
export const SWEEP_ARRIVE_SQ = 147456; // 2.25 tile^2 = 1.5 tiles

// --- fire support bought with intel (GDD §3) --------------------------------
/** Precision strike: accurate, and heavy enough that using it near people
 *  is a decision rather than a reflex. */
export const STRIKE_DAMAGE = 39321600; // 600
export const STRIKE_SPLASH = 131072; // 2.0 tiles
export const STRIKE_SUPPRESSION = 78643; // 1.2
export const STRIKE_DELAY_TICKS = 60; // 3 s from call to impact
/** Miss scatter for a guided munition: tight, but not zero. */
export const STRIKE_SCATTER = 19661; // 0.3 tiles
/** Satellite sweep: everything hostile inside this radius is identified. */
export const SWEEP_RADIUS_SQ = 3932160; // 60 tile^2 ≈ 7.7 tiles

// --- the fire-support profile table (F1 Task 6; GH-183) ------------------------
/** One fire-support round pattern. `callStrike` queues `rounds` entries, the
 *  i-th at `tickCount + delayTicks + i * spacingTicks`, each with its own
 *  scatter pair from the CALLER's rng stream (invariant 3). `damage`, `splash`
 *  and `suppression` are read per entry at impact. */
export interface FireSupportProfile {
  readonly rounds: number;
  readonly spacingTicks: number;
  readonly delayTicks: number;
  readonly scatter: number; // Q16.16, tiles
  readonly damage: number; // Q16.16
  readonly splash: number; // Q16.16, tiles
  readonly suppression: number; // Q16.16
  /** `'smoke'` rounds lay a screen instead of exploding (Task 7 stamps it). */
  readonly payload: 'he' | 'smoke';
  /** Scatter draw width. `false` is today's air strike, byte for byte: the top
   *  16 bits of one draw, so it tops out at 65535 (1 tile). `true` uses the full
   *  32-bit draw, which is the only way a 1.5-tile scatter is reachable. Both
   *  take exactly two caller-stream draws a round. */
  readonly wideScatter: boolean;
  /** Does `garrison_cover`/tile cover muffle this round's suppression? F-Q13
   *  (lead, 14 Oct): false for the air strike (byte for byte as before), true
   *  for the barrage, so it pins a garrison like a mortar team's own round. */
  readonly coverProtects: boolean;
}
export const FS_AIR_STRIKE = 0;
export const FS_MORTAR_BARRAGE = 1;
export const FS_SMOKE_SCREEN = 2;
/** GH-298 (officers S6): the fires officer's priority call. Not on the player's fire-support menu
 *  (`FIRE_SUPPORT_KINDS`): `MissionRuntime.requestPriorityCall` is the one thing that names it. */
export const FS_PRIORITY_CALL = 3;
/** Indexed by `callStrike.profile` (absent = FS_AIR_STRIKE). Rows 1 and 2 are
 *  `docs/campaign/economy/fire-support-numbers.md` §Profiles, PROVISIONAL until
 *  the lead confirms the G-NUM table. */
export const FIRE_SUPPORT: readonly FireSupportProfile[] = [
  {
    // air_strike: today's constants, by reference (F-R4).
    rounds: 1,
    spacingTicks: 0,
    delayTicks: STRIKE_DELAY_TICKS,
    scatter: STRIKE_SCATTER,
    damage: STRIKE_DAMAGE,
    splash: STRIKE_SPLASH,
    suppression: STRIKE_SUPPRESSION,
    payload: 'he',
    wideScatter: false,
    coverProtects: false,
  },
  {
    // mortar_barrage: 6 rounds 1.8 s apart, first lands 6 s after the call.
    rounds: 6,
    spacingTicks: 36, // 1.8 s
    delayTicks: 120, // 6 s
    scatter: 98304, // 1.5 tiles
    damage: 7864320, // 120
    splash: 65536, // 1.0 tile
    suppression: 39322, // 0.6
    payload: 'he',
    wideScatter: true,
    coverProtects: true, // F-Q13
  },
  {
    // smoke_screen: 3 rounds 2 s apart, first lands 4 s after the call. No
    // damage and no suppression; Task 7 stamps a SMOKE_RADIUS disc per round.
    rounds: 3,
    spacingTicks: 40, // 2 s
    delayTicks: 80, // 4 s
    scatter: 98304, // 1.5 tiles (the barrage's own; the doc's flagged choice)
    damage: 0,
    splash: 0,
    suppression: 0,
    payload: 'smoke',
    wideScatter: true,
    coverProtects: true, // moot: a smoke round suppresses nothing
  },
  {
    // priority_call (GH-298, officers S6; D9): the air strike, called by a man who can see the point. Only the scatter
    // differs: half of STRIKE_SCATTER, 0.15 tiles. Appended, so no earlier index moves.
    rounds: 1,
    spacingTicks: 0,
    delayTicks: STRIKE_DELAY_TICKS,
    scatter: 9830, // 0.15 tiles (19661 / 2, truncated)
    damage: STRIKE_DAMAGE,
    splash: STRIKE_SPLASH,
    suppression: STRIKE_SUPPRESSION,
    payload: 'he',
    wideScatter: false,
    coverProtects: false,
  },
];

/** GH-298 (officers S6): ticks between two priority calls, 60 s. Its own export because a `FireSupportProfile` has no
 *  cooldown: nothing else on the table has one. The runtime keeps the ready tick. */
export const PRIORITY_CALL_COOLDOWN_TICKS = 1200;
/** GH-298 (officers S6): the priority calls a mission gives before one costs what an air strike costs. */
export const PRIORITY_FREE_CALLS = 1;

/** The fire-support menu (F1, GH-183): four calls, one entry point. Here rather
 *  than in `mission.ts` (N2, R-4) so `sim.ts` can name the kinds on its
 *  `support` command without importing the runtime; `mission.ts` re-exports both.
 *  Declared AFTER `FIRE_SUPPORT`: `ui/support-kinds.test.ts` finds that table
 *  as the first `export const FIRE_SUPPORT` in this file's text. */
export type SupportKind = 'smoke_screen' | 'mortar_barrage' | 'drone_sweep' | 'air_strike';
export const FIRE_SUPPORT_KINDS: readonly SupportKind[] = [
  'smoke_screen',
  'mortar_barrage',
  'drone_sweep',
  'air_strike',
];

// --- intel earned by doing (F1; GDD §3) --------------------------------------
/** Intel for the first identification of an enemy by a real observer (once per
 *  enemy per mission, D3). Whole intel points, not Q16.16. The 8/40/30 row is the
 *  lead's ruling of 15 Oct (8/40/30; smoke 100): see
 *  docs/campaign/economy/fire-support-numbers.md. */
export const INTEL_PER_IDENTIFIED = 8;
/** High ground (F1, D4): how many levels above the map's median open-tile level a
 *  tile must stand to belong to a rise. Two, because a one-level rise sits exactly
 *  at eye level (`EYE_HEIGHT`, 1) and grants no sight. Whole levels, not Q16.16. */
export const HIGH_GROUND_LEVELS = 2;
/** High ground (F1, D4): how long one surface unit must stand on a rise, with no
 *  enemy inside the hold rule's contest radius, before the rise pays. 200 ticks
 *  = 10 s at 20 Hz. */
export const HIGH_GROUND_HOLD_TICKS = 200;
/** Intel for holding a high-ground rise, once per rise per mission (D4). Whole
 *  intel points. The same 8/40/30 row as above (lead ruling 15 Oct; unchanged at 30):
 *  see docs/campaign/economy/fire-support-numbers.md. */
export const INTEL_PER_RISE = 30;
/** Intel for completing an objective, primary or secondary (never for a failure, D5).
 *  Same ruled row as above (lead ruling 15 Oct: 40 here, up from the provisional 30
 *  and the plan's first-draft 25). */
export const INTEL_PER_OBJECTIVE = 40;

// --- carriers and munitions -------------------------------------------------
/** How close a passenger must be to climb aboard: squared tiles, Q16.16. */
export const LOAD_RANGE_SQ = 147456; // 2.25 tile^2 = 1.5 tiles
/** A bailing squad loses this share of its strength when the vehicle brews
 *  up: riding is fast, and being caught in the open inside it is the price. */
export const BAILOUT_DAMAGE_FRAC = 26214; // 0.4
/** And comes out shaken. */
export const BAILOUT_SHOCK = 58982; // 0.9
/** A loitering munition detonates inside this radius: squared tiles. */
export const KAMIKAZE_STRIKE_SQ = 98304; // 1.5 tile^2 = 1.22 tiles

// --- field recovery ---------------------------------------------------------
/** Ticks without taking damage before a unit starts patching up (10 s). */
export const REGEN_DELAY_TICKS = 200;
/** Recovery per tick as a fraction of max hp (~0.5%/s). */
export const REGEN_FRAC = 16; // 0.00024
/** Field recovery ceiling: walking wounded mend, serious damage does not. */
export const REGEN_CAP = 45875; // 0.7

// --- held ground and supply corridors (F2, GH-183) ---------------------------
// Squared distances, in the mission.ts convention: per axis d = (fx.sub(a, b) >> 8) | 0
// (1/256 tile), compared as dx*dx + dy*dy <= SQ.
/** How close an enemy must be to your troops to be contesting the ground
 *  rather than merely standing somewhere inside a large rectangle: 6 tiles,
 *  squared, in Q16.16. Objective zones are big — 'no enemy anywhere in the
 *  zone' let one routed survivor in a far corner freeze a hold forever.
 *  Also the corridor's contest radius: a friendly this near an interdictor
 *  makes the line contested, not cut (moved here from mission.ts, value unchanged). */
export const CONTEST_RADIUS_SQ = 2359296; // 36 tile^2 = 6 tiles
/** A surface ground enemy this near a supply-route tile interdicts the corridor (D4 b). */
export const CORRIDOR_INTERDICT_SQ = 262144; // 4 tile^2 = 2 tiles
/** An open vent of a hostile-stocked tunnel this near a supply-route tile cuts the corridor (D4 c). */
export const CORRIDOR_VENT_SQ = 589824; // 9 tile^2 = 3 tiles
/** How often the mission runtime recomputes every supply route and what cuts it (F2, D4/D5),
 *  in ticks: once a second. A structure's death and a zone's change of holder recheck at once. */
export const CORRIDOR_RECHECK_TICKS = 20; // 1 s at 20 Hz

/** N2 (R-1): the ambush radius `setStance{ambush}` uses when it names none --
 *  3 tiles, mission JSON's own default (Q16.16) -- and the most the wire accepts,
 *  10 tiles, the largest `tiles` any shipped mission authors. */
export const AMBUSH_RADIUS_DEFAULT = 196608;
export const AMBUSH_RADIUS_MAX = 655360;

/** N3 Task 9 (Q6): the most waypoints a `setStance{patrol}` carries (the least is 2).
 *  The sim refuses a count outside 2..4, and so does the wire (`cleanCommand`). */
export const MAX_PATROL_WAYPOINTS = 4;

/** Production lines one side may stand (F4, R-F4-4): `validate:data` and `start()` refuse more. */
export const MAX_PRODUCTION_LINES = 4;
/** Items waiting on one production line, not counting the one in progress (F4, R-F4-4). */
export const MAX_LINE_QUEUE = 16;

/** Field works (#277): construction sites one sim holds at once (Task 4 writes the table). */
export const MAX_SITES = 8;

/** GH-73 (B1): the longest run a single `construct` may lay, in tiles (the lead's Q2, 20 Dec: straight, orthogonal, up to
 *  12). One site row holds the whole run however long it is (GH-66 Q7). */
export const MAX_RUN_TILES = 12;

/** GH-73 (B1): the most seal anchors (`Sim.setSealAnchors` plus `addSealAnchor`) a world holds. A mission's start, wave
 *  entries, supply entry, objective zones and line exits come to well under this; a registration past it throws. */
export const MAX_SEAL_ANCHORS = 64;
/** Field works (#277, N13): auras refresh every this many ticks, `tickCount % AURA_CADENCE_TICKS`
 *  -- twice a second at 20 Hz. Read by Task 6's `stepAuras`. */
export const AURA_CADENCE_TICKS = 10; // 0.5 s
/** Field works (#277, Task 4): how close a builder must stand to a footprint tile centre to
 *  stake the site and to add progress. Squared tiles, Q16.16 -- the demolition reach
 *  (`DEMO_RANGE_SQ`, structures.ts), written out because this module imports nothing. */
export const BUILD_RANGE_SQ = 262144; // 4.0 tile^2 = 2 tiles
/** Field works: builders that add progress to one site in one tick, lowest id first. */
export const MAX_BUILDERS = 2;
/** Field works: a staked site's HP, as a fraction of its maximum. */
export const STAKE_HP_FRAC = 6554; // 0.1
/** Field works: the HP a site gains over the whole build, as a fraction of its maximum,
 *  `ONE - STAKE_HP_FRAC`: added in proportion to progress, so a site never damaged ends at
 *  (very nearly) full. */
export const BUILD_HP_FRAC = 58982; // 0.9

/** Air carriers (GH-698): ticks an air carrier spends settling onto an LZ, AIRBORNE -> LANDED
 *  through AIR_LANDING. Integer ticks at 20 Hz. Proposal (Q4), provisional until the probe reads. */
export const AIR_LAND_TICKS = 40; // 2 s
/** Air carriers: ticks from LANDED back to AIRBORNE through AIR_LIFTING. */
export const AIR_LIFT_TICKS = 20; // 1 s
/** GH-1007 R3: ticks a carrier stays on the ground after unloading before a move may lift it. 0 is
 *  byte-identical to before; revisit at 20/40 after the air-assault probe. */
// R3 caveat: a move ordered while LANDED with airTimer > 0 is DROPPED (moving cleared), not queued.
// Decide that before raising this above 0.
export const AIR_GROUND_MIN_TICKS = 0;
/** GH-1007 R2: the landing search reaches this many tiles (Chebyshev) from the asked-for point. */
export const LZ_SEARCH_TILES = 6;
/** Air carrier flight state (`airState`). AIRBORNE is the spawn default; only LANDING and LANDED
 *  are ground targets (Q-C, 21 Oct). */
export const AIR_AIRBORNE = 0;
export const AIR_LANDING = 1;
export const AIR_LANDED = 2;
export const AIR_LIFTING = 3;
/** Air carrier intent (`airWant`): why it is landing or what it does once landed. */
export const AIR_WANT_NONE = 0;
export const AIR_WANT_LOAD = 1;
export const AIR_WANT_UNLOAD = 2;
export const AIR_WANT_DEPART = 3;
/** GH-698 unload-at-point: LIFTING to land at its goal (the LZ an `unload` with a point chose) and
 *  unload there. Lives only while LIFTING; the lift's end turns it into UNLOAD at that LZ. */
export const AIR_WANT_UNLOAD_AT = 4;
/** GH-3261: what an aircraft with a `sortie` block is doing about going home. EGRESS: its pass is over and it flies straight on, clear of the target.
 *  REARM: bound for its pad, coming down on it, or standing there while its stores are filled. REARM_ORDERED: the last of those, with an order
 *  waiting that it takes off for when they are full. */
export const AIR_WANT_EGRESS = 5;
export const AIR_WANT_REARM = 6;
export const AIR_WANT_REARM_ORDERED = 7;

// --- wounded and rescue (GH-707, P1 engine) ---------------------------------
// Engine only until P3 (lead rulings, 22 Oct): nothing shipped carries `hull.wounds`, so none
// of these is reached by any replay. Every reader is gated by `Sim.woundLive`.
/** Wounded men one side may have alive at once; the next one to fall dies instead. */
export const MAX_WOUNDED_PER_SIDE = 24;
/** A DOWN wounded crawls toward better cover every this many ticks. */
export const WOUND_CRAWL_PERIOD_TICKS = 40; // 2 s
/** Half-width of the crawl scan, tiles: a 5x5 window. */
export const WOUND_CRAWL_SCAN = 2;
/** A crawler on cover at or above this level stops. */
export const WOUND_COVER_STOP = 2;
/** A medic this near a wounded treats him, and his bleed pauses. Squared tiles, Q16.16. */
export const MEDIC_TREAT_REACH_SQ = 262144; // 4 tile^2 = 2 tiles
/** Each rejoin returns this much less of a man's hp share (`scarredShare`). */
export const WOUND_SCAR_STEP = 13107; // 0.2
/** ...but never less than this fraction of it. */
export const WOUND_SCAR_FLOOR = 26214; // 0.4
/** Conduct points for rescuing an enemy wounded (admitted or evacuated), ruling 3. */
export const CONDUCT_GAIN_ENEMY = 2;
/** Conduct points for rescuing a civilian wounded, ruling 3. */
export const CONDUCT_GAIN_CIVILIAN = 3;
/** Most Conduct one mission's rescues can earn, ruling 3. */
export const CONDUCT_GAIN_CAP = 10;
/** Conduct deducted when the player kills an enemy wounded. */
export const CONDUCT_KILL_WOUNDED_ENEMY = 3;
/** GH-18 (the lead, 20 Dec, Q3): Conduct for an enemy who gives himself up to the player's men, inside the same
 *  CONDUCT_GAIN_CAP a mission as the rescues (one restraint budget, so Conduct stays a threshold). */
export const CONDUCT_GAIN_PRISONER = 2;
/** GH-18 (the lead, 20 Dec, Q3): Conduct deducted when aimed player fire kills a prisoner. Above the wounded (3): he
 *  was taken by the player's own men and stood unarmed in front of them; below a civilian casualty (8). */
export const CONDUCT_KILL_PRISONER = 5;
/** Longest authored wound/rescue/aid duration, seconds: secondsToTicks' fx.mul wraps at
 *  1638.4 s (32768 ticks x 65536 = 2^31), so the schema and the loader stop at 1600. */
export const WOUND_MAX_SECONDS = 1600;
/** Largest authored wound/rescue/aid radius, tiles: squared in Q16.16 it stays far from 2^31. */
export const WOUND_MAX_RADIUS_TILES = 64;
/** Evacuation points one sim holds (D4, `addEvacPoint`). */
export const MAX_EVAC_POINTS = 8;
/** `woundState`: NONE for every unit that is not down. */
export const WOUND_NONE = 0;
export const WOUND_DOWN = 1;
export const WOUND_STABILISED = 2;
export const WOUND_ADMITTED = 3;
export const WOUND_GONE = 4;
/** GH-1946 (the lead, 1 Dec 2026: a rescued man rejoins his squad without an aid post): ticks a friendly squad man waits
 *  after a medic delivers him to an evacuation point (or an air medevac lifts him) before `dischargePatient`'s rule sends him
 *  back to a squad -- the aid post's full `treat_s` (20 s), twice the stabilised man's 10 s at a post. 0 is today's
 *  behaviour exactly: he leaves the fight alive (`woundEvacuated`) and nobody gets him back. */
export const EVAC_REJOIN_TICKS = 200;
/** `admittedAt` of a man held at the field (GH-1946), not at a structure: an index below any structure's. */
export const ADMITTED_AT_FIELD = -2;
/** `medState`: what a medic is doing. */
export const MED_IDLE = 0;
export const MED_TO_WOUNDED = 1;
export const MED_TREATING = 2;
export const MED_CARRYING = 3;
export const MED_DELIVERING = 4;
/** GH-1946 (the medic heal design, D3): walking to, then standing beside, a damaged friendly squad of its own accord ... */
export const MED_TENDING = 5;
/** ... or by a player's `tend` order (no give-up, and it ignores a patient's recent hit). */
export const MED_TENDING_ORDERED = 6;
/** GH-3158 (the lead, 24 Dec 2026): pulling a fallen man out of the fire before treating him, at the team's `drag_speed_mult`. */
export const MED_DRAGGING = 7;
/** GH-3158: MED_TO_WOUNDED for a job the player ordered (`rescue`): a nearer medic never takes it over. A state, not a
 *  column of its own, so a save from an earlier build keeps its state table and still loads. */
export const MED_TO_WOUNDED_ORDERED = 8;
/** ... to the nearest open tile within this many tiles of where he lies (Euclidean: 12 tiles besides his own) that no
 *  identified enemy in weapon range can see, ... Was 4: a shorter pull is less time slow and in the open. */
export const DRAG_RADIUS_TILES = 2;
/** ... failing that the nearest with at least this much cover, failing both he is treated where he lies. */
export const DRAG_COVER_MIN = 2;
/** A drag that has not arrived after this many ticks (20 s) ends where it is. The radius is 4.2 s at 0.475 tiles/s; this
 *  allows a long way round, and an unreachable tile cannot hold the medic for ever. */
export const DRAG_MAX_TICKS = 400;
/** GH-3158 (the lead, 24 Dec 2026, "Yes, walk up"): a medic who means to drag takes hold only this close to the man,
 *  not at the 2-tile treat reach. Squared tiles, Q16.16: 0.35 tile, about 1 m. */
export const DRAG_HOLD_REACH_SQ = 8028;
/** GH-3158 (the lead, 25 Dec 2026): a medic under fire (any suppression left on him, which takes 24 to 50 s to fade) and
 *  further than this from the man does not walk up or pull: he treats from where he is. Squared tiles, Q16.16: 1 tile. */
export const DRAG_FIRE_REACH_SQ = 65536;
/** ... walking straight at him, over open ground only (`canWalkUp`), for no longer than this (5 s; the 2 tiles take
 *  about 2 s). Otherwise he takes hold from where he is, so a man he cannot get beside is never left. */
export const DRAG_WALK_UP_TICKS = 100;
/** GH-3158: a free medic takes over a fallen man from one still walking to him when his own walk is shorter by this much
 *  (flow-field cost units, COST_ORTH a tile: 3 open tiles, about 3 s), so two medics at about the same distance never
 *  trade him back and forth, and one behind a wall is not counted as near. */
export const MEDIC_TAKEOVER_COST = 30;
/** GH-3158: a fallen man past this (squared tiles, Q16.16: 8 tiles) is fetched only when no identified enemy can see the
 *  tile he lies on ... */
export const MEDIC_FAR_SQ = 4194304;
/** ... and a medic looks for one only every this many ticks (1 s), staggered by id: the look is a sight test. */
export const MEDIC_FAR_PICK_EVERY = 20;
/** GH-3158: having taken hold, the medic kneels at the man's shoulders this long (0.4 s) before he rises and drags.
 *  The man is aboard from the first tick, so he does not bleed. */
export const DRAG_KNEEL_TICKS = 8;
/** A squad must have taken no damage for this long before an idle medic walks to it (D7: no walking into fire). 3 s. */
export const TEND_QUIET_TICKS = 60;
/** An idle medic looks for a patient every this many ticks (staggered by its id), not every tick. */
export const TEND_PICK_EVERY = 10;
/** A tending medic stops this close to its patient: 1.5 tiles squared, Q16.16. Inside the aura's 2.5. */
export const TEND_STAND_SQ = 147456;
/** A medic that has walked this long toward a patient without arriving gives the job up. 30 s. */
export const TEND_WALK_GIVE_UP_TICKS = 600;
/** Bleed, ticks, of a `wounded`-role unit spawned directly rather than shed by a fall: it has
 *  no parent `hull.wounds` to read `bleed_s` from. 60 s x 20 Hz. */
export const WOUND_DEFAULT_BLEED_TICKS = 1200;

/** Versus tunnels (GH-681, Q11): the one crawl speed below ground, tiles per second, Q16.16. A
 *  unit that enters at a route's mouth reaches the vent after `ceil(length / this * TICKS_PER_SECOND)`
 *  ticks, whatever its surface speed. Proposal, open to the probe. */
export const TUNNEL_TILES_PER_S = 32768; // 0.5

/** Combat formations (GH-859 P1a). Live formation groups one side may hold; a 17th order still
 *  gets its shape, facing and arrival stance, just no group (the degraded path). */
export const MAX_FORMATION_GROUPS_PER_SIDE = 16;
/** Rows of the formation group table, both sides: side s owns rows s * MAX_FORMATION_GROUPS_PER_SIDE up
 *  to the next side's first. `snapshot-schema.ts` sizes the per-row columns by it. */
export const FORMATION_ROWS = 2 * MAX_FORMATION_GROUPS_PER_SIDE;
/** How many formation files one world may register: a group row keeps its type in one byte
 *  (`fgType`), so a 256th would wrap onto the first. `tools/validate_formations.mjs` refuses more. */
export const MAX_FORMATION_TYPES = 255;
/** The deepest a formation's reachability walk goes, in steps, whatever its shapes could ask
 *  for: 24 steps reach every tile of a 48 x 48 map from a CENTRE click only (an edge or corner click
 *  leaves the far side out of the walk, and a `files` element too long for it spills past it on a
 *  full-map walk). It is an order-time cost, never a per-tick one (`formation-template.ts`'
 *  `compileFormation` computes each file's own extent under it). */
export const FORMATION_WALK_CAP = 24;

/** Capture the flag v2 set-up (GH-976). Ticks from the moment BOTH sides have pressed Ready to the bell: 100 ticks
 *  = 5 s at 20 Hz. A plain tick count, not Q16.16. The bell is never later than the set-up clock's `untilTick`. */
export const SETUP_BELL_DELAY_TICKS = 100;

/** Capture the flag v2 set-up kit (GH-976): the most `fortify` placements one side may have accepted over a set-up, twice
 *  the kit (12 + 4 + 2 = 18). `unfortify` refunds the allowance but not the placement, because structure ids are never
 *  reused (`MAX_STRUCTURES` 256) and unlimited churn would exhaust the table (R0.10). A plain count, not Q16.16. */
export const SETUP_PLACEMENTS_PER_SIDE = 36;

// --- GH-7 S2: the device contact ladder (the EOD and IED design, §4) ------------------------------
/** Rate constant of the eyes' accrual on a device: c += (1 - c)(1 - exp(-K_DEVICE * strength * dt)), where strength sums
 *  optics x signature x falloff over the side's eyes in range. Fixed by the timings `devices-spotting.test.ts` pins as
 *  literals (an optics-1 squad at 2 tiles from a signature-0.15 device: suspected in 40-80 ticks, identified in 160-260),
 *  never read back from a formula. */
export const K_DEVICE = 147456; // 2.25
/** How far eyes reach for a device, in tiles (Q16.16): the falloff is ONE - dist / DEVICE_EYE_RANGE, zero at the edge. */
export const DEVICE_EYE_RANGE = 196608; // 3.0
/** DEVICE_EYE_RANGE squared, in tile² (Q16.16): the eyes' cut-off. */
export const DEVICE_EYE_RANGE_SQ = 589824; // 9.0
/** A `defuse` carrier with a clear line identifies a device at once inside this, in tile² (Q16.16): 4 tiles. */
export const DEVICE_SEARCH_RANGE_SQ = 1048576; // 16.0
/** Stop on find (decision D14): the tick a side identifies a device, its moving surface units inside this halt, in tile²
 *  (Q16.16): 5 tiles, wider than the search on purpose, so the finder itself is inside it. */
export const DEVICE_HALT_RANGE_SQ = 1638400; // 25.0

// --- GH-7 S3: the defuse order (the EOD and IED design, §6) -------------------------------------------------------------------
/** Seconds of held work to clear a device when a `defuse` unit's type authors no `defuse_time_s` (the lead's D3: 15, against a
 *  demolition's 5 and a tunnel charge's 8). A plain number of seconds, as CHARGE_SECONDS: converted to ticks at load. */
export const DEFUSE_SECONDS = 15;
/** A `defuse` team works a device from within this, in tile² (Q16.16): 1 tile. Wider than the 0.75-tile trigger radius of the
 *  first device type, so a team stopped on the first tick it is within reach is never on top of it. */
export const DEFUSE_RANGE_SQ = 65536; // 1.0

// --- GH-3031: the player's breach (the `breach` mode of `demolish`) ----------------------------------------------------------
/** Seconds of held station to blow a breach when a `breach` unit's type authors no `breach_time_s`. The lead's ruling of
 *  22 Dec 2026: 5, not the design's 3 for the Breach Team. Measured over 20 seeds an arm: at 3 s a house watched by a second
 *  squad still fell to the team in 20 of 20 in five of six placements; at 5 s in 0 to 2 of 20 in four of them. An unwatched
 *  house behind smoke is 20 of 20 at either. A plain number of seconds, as DEFUSE_SECONDS: converted to ticks at load.
 *  The demo squad authors 7 in its own file (the lead's ruling of 23 Dec 2026); the Breach Team authors none and takes this. */
export const BREACH_SECONDS = 5;
