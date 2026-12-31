# Roaring Lions — Game Design Document

**Version:** 1.2.6 · **Status:** decisions locked; §5 synced to the calibrated M0 model; §11 (story) added 2026-09-03 as a draft, its surface list corrected the same day when `dispatch`/`aftermath`/`debrief`/`say` landed; §11's surface list gains the end of the war (2026-10-09); §2 and §11 gain Ein Qasab, the winter interlude town, and §11's stale `debrief` clause is dropped (2026-10-31); §2 and §11 gain Act IV and Jurf Nadi, the return to the Marj (2026-11-21); §2 and §11 gain Mina Sahil, and the end of the war moves to the Line (2026-11-21)
**Companion docs:** `CLAUDE.md` (working conventions), `docs/ART_PIPELINE.md`, `CONTRIBUTING.md`

---

## 1. Overview

**Roaring Lions** is a source-available, single-player real-time strategy game in the Command & Conquer tradition, played in 2:1 dimetric projection. The player commands the 401st "Ari'im" Brigade of the **Kedem Defense Forces** through a campaign of urban and rural operations across the fictional **Sahar Basin**.

The game's distinguishing claim is that its combat model **simulates real engagement odds** rather than trading hit points. Fights are resolved through a detect → hit → penetrate → component-damage chain, with suppression as the dominant battlefield force. Firepower is abundant; the scarce resources are information, initiative, and restraint.

### Design pillars

1. **Information is the real resource.** What you know beats what you own. Recon quality propagates forward into every later phase.
2. **Restraint is a mechanic, not a lecture.** Rules-of-engagement scoring gates progression. Precision under constraint is more interesting than unlimited firepower.
3. **Asymmetry is structural.** The player is few, expensive, high-tech, and visible. The enemy is cheap, numerous, and hidden. Neither side plays the same game.
4. **Everything is data.** Units, buildings, missions, and effects are JSON. The engine is code; the game is content.

---

## 2. Setting

All geography, factions, and place names are **fictional**. Enemy forces are defined exclusively by **military doctrine** — never by ethnicity, nationality, or faith. This is both a design decision (doctrine is more mechanically legible) and a practical one (real-world depictions have historically caused RTS titles to be banned in major markets).

**Player nation:** Kedem. **Player force:** Kedem Defense Forces (KDF), 401st "Ari'im" Brigade — the Roaring Lions.

**Region:** the Sahar Basin. Three borders, three doctrines:

| Region | Terrain | Faction | Doctrine |
|---|---|---|---|
| **The Marj Strip** | dense coastal urban enclave | Ashwar Front | tunnels, IEDs, ambush, human terrain |
| **Sur** | northern mountains | Sarim Brigades | rockets, ATGMs, best-trained, standoff |
| **Naharin** | eastern river basin — irrigated green highland | Rif Cells | technicals, raids, smuggling, mobility |

**Towns:** Beit Sahwan, Qasr Liwan, Khan Rafid, Deir Amun, Bir Tarsha (Marj) · Tel Marum, Qarn Hadid, Umm Zeitoun (Sur) · Wadi Halam, Ein Qasab (Naharin) · Jurf Nadi, Mina Sahil (the Marj again, Act IV).

**Layout.** Kedem sits in the centre of the basin with all three fronts on its borders,
and the geography sets the order of the war: **proximity, then standoff, then source.**

- **The Marj Strip — west, coastal.** Pressed between the sea and Kedem's most populous
  coastal plain, with no mountain, no river and no depth between them. An attack out of
  the Marj is inside Kedem's cities in minutes, which is why the war opens here and why
  it opens with a perimeter being lost rather than a push.
- **Sur — north, mountains.** Rockets range onto Kedem's north from behind a mountain
  wall. Second by sequencing rather than choice: you cannot climb into mountains with
  something at your throat on the coast.
- **Naharin — east, river basin.** Green highland: terraced pasture, cultivation and
  poplar galleries along the water, with the smuggling corridor that supplied the
  Marj's tunnels and Sur's rocket stocks running through it. Last, because cutting
  supply is only decisive once the fronts it feeds are contained.

**Voice.** KDF units speak Hebrew; units of the three enemy doctrines speak Arabic, in a standard military register with no regional dialect. Neither side speaks a religious phrase, a slogan or a real call sign. Language is the one real-world marker the game admits, and it admits it symmetrically; faith and ethnicity stay excluded.

Every region is defined by terrain and doctrine, never by a people — see `CONTRIBUTING.md`.

---

## 3. Core loop

**Minute to minute:** position for observation → acquire contacts → decide engage/bypass/mark → commit force → manage suppression and casualties → consolidate ground.

**Mission to mission:** spend the campaign ledger you earned → accept or refuse ROE risk → carry survivors and intel forward.

### Economy — two resources

**Logistics** — arrives by convoy and airdrop from a supply line the enemy can interdict. Builds units and structures. Constrained by throughput, not by a harvester loop; protecting the corridor is the gameplay.

**Held ground (F2, GH-183; the lead's G3 Q2, 4 Oct).** Logistics has two sources, and the second is the ground itself. The engine is built and reviewed, and **four missions pay their zones since 15 Oct** (the lead approved the table in `docs/campaign/economy/income-numbers.md`): `umm_zeitoun_2_buildup` (`crest_line` 50, `post_stone` 30), `umm_zeitoun_4_clearance` (`stockpile` 16, `crest_top` 8, `hamlet` 8), `deir_amun_2_foothold` (`pump_yard` 28, `the_wadi` 20) and `wadi_halam_2_laager` (`pasture` 32, `ford_watch` 16). No other mission names a zone; below is what the runtime does when a mission names them.

- **The base rate** is the mission's `logistics_rate_per_min`, paid to the player every tick. It halves only on a mission that says `supply_corridor: true` *and* names a `supply_entry` marker, and only while the convoy's line from that marker to the player's rear is cut. Today `umm_zeitoun_2_buildup` and `umm_zeitoun_4_clearance` say `supply_corridor: true` and name their `supply_entry`, so their base rate can halve: on UZ II the convoy enters by the west rim (3,31) and a passive player's line is cut (measured 30/30), on UZ IV it enters at (24,47) two tiles behind the start and is never cut.
- **Zones pay on top.** A mission may list `income_zones` (a map zone and a `rate_per_min` each). A zone pays its rate to whoever *holds* it: at least one living, surface, ground unit of that side inside it and none of the other side. Both sides inside is **contested**, and a contested zone pays nobody; an empty zone pays nobody. Aircraft, civilians and units underground count for nobody. A garrisoned unit counts at its building's tile, a carried unit at its carrier's, exactly as the `hold_for` objective counts them. The holder is either side: the enemy's income is tallied and hashed, and nobody spends it until production reaches that side.
- **The cut.** Every zone has its own supply line, a wheeled route from the zone to its holder's rear (the exit of the side's production camp, else the player's start), and a **cut line pays half**. A line is cut by exactly three causes: (1) there is no wheeled route at all; (2) a living surface ground enemy stands within 2 tiles of a route tile with none of the holder's units within 6 tiles of that enemy (an enemy the holder's own unit stands near is a fight, not a cut); (3) an enemy-stocked tunnel has an open vent within 3 tiles of a route tile. When several apply the reason shown is the first of unreachable, vent, interdicted. A side with no rear is never cut. The route follows roads where the map has them and a road joins the two ends, and the wheeled flow-field path otherwise, so a road is where the convoy is and so where the enemy sits. The line is re-checked once a second, the moment a structure falls (rubble can open a way) and the moment a zone's holder changes.
- **Halves are exact.** The purse is an integer in 1/2400ths of a logistics: a full source adds twice its per-minute rate a tick, a halved one adds the rate, so a halved odd rate (15 a minute, cut, is 7.5) loses nothing to rounding. A skirmish is zones only (a base rate of 0).
- **Chosen for ground both sides want.** A zone is worth authoring only where the enemy also goes: a zone that holds the starting force pays a passive player by construction (measured in memory: letting the starting `staging` zones pay earns the four no-orders controls 112 logistics from zones, against 0 for the proposed set; `pnpm playtest` holds side 0's zone income in those controls at 0 as `ZONE_PASSIVE_INCOME`).

**Intel** — earned by doing, never by waiting. There is no per-minute income: a unit standing still earns nothing. Three things pay, in whole points:

- **Finding the enemy:** 8 for each enemy first identified by a real observer (a living unit, or a drone, that sees it). Once per enemy per mission; an enemy lost and re-identified pays nothing a second time. An enemy first identified with no observer (a bought drone sweep, a carry-over mark from the last mission) never pays, even if a unit sees it later.
- **Completing an objective:** 40, for a primary or a secondary, and never for one that failed.
- **Holding high ground:** 30 for a rise (a connected stretch of open ground at least two levels above the map's lower-median open level) once a ground unit has stood on it for 10 seconds with no enemy near. Once per rise per mission; a unit that spawned on a rise earns nothing until it has stood elsewhere and come back.

A mission may also grant a starting amount (`intel_start`). Intel is **fire-support currency only**: in shipped content it buys the four calls below and nothing else (the engine still allows a unit to declare a `cost.intel`, and no shipped unit does). It is not an information currency, and it does not buy knowledge of the map. The calls are player-side only.

| Call | Intel | What it does |
|---|---|---|
| Smoke screen | 100 | Three smoke rounds, up to 1.5 tiles off the aim point, that blind sight lines; no damage |
| Mortar barrage | 120 | Six rounds, 1.5 tiles of scatter, 6 s after the call; hurts, suppresses, and the ROE bill follows the caller |
| Drone sweep | 150 | Everything hostile around a point becomes identified at once; pays no intel itself |
| Air strike | 250 | One heavy round on a point; the ROE bill follows the caller |

The earn row (8 / 40 / 30) and the smoke screen at 100 were **ruled by the lead on 15 Oct**; the barrage 120, sweep 150 and air strike 250 stand as adopted (`docs/campaign/economy/fire-support-numbers.md` holds the measurements). The design target they were measured against: a player who wins plainly can afford a drone sweep over a mission, and one who sits still cannot.

The split is the point. Logistics buys mass; Intel buys certainty. Most missions cannot afford both.

**Population cap.** A side may have a cap on how many units it fields: each unit type declares a population cost (most teams 1, APCs 2, the main battle tank 3, drones 0), the living units of the side count against the cap, and a queued build reserves its share the moment it is queued. The cap refuses builds only. It never removes anything: a starting force, a trigger spawn or a wave above the cap stands, and a unit costing 0 is never refused. **It is off in the campaign**, where the mission's authored force and its clock set the scale (`validate:data` refuses `resources.pop_cap` on every mission that declares a town, which is every campaign mission), and **on in skirmish and co-op, set through the doctrine** (lead, G3 Q4, 4 Oct). The cap is never equal across doctrines: the Sarim field at 1.6x the budget (G3 Q7), so an equal cap would undo it. The HUD shows used/cap only when a cap is on; that chrome lands with WP-S-F #184.

**Production (F4, GH-183, GH-136; the lead's G3 Q3, 4 Oct).** Each camp is one serial line: a unit takes its `build_time_s` (12 s for a drone to 50 s for the gunship) and the next in the queue starts when it deploys, so build time is the pace. The price is paid when a unit is queued and refunded in full if the player cancels it. **A line pauses while an enemy ground unit stands within 6 tiles of the camp's exit** (aircraft do not count), so a camp under attack stops delivering. A built unit walks to the line's **rally point** if one is set (a no-sweep attack-move; a blocked tile is refused), and stays at the exit otherwise. A mission with no camp builds from the player's start; a destroyed camp loses its queue. The enemy buys the same way, from the same lines and purse rules, where a mission authors an `enemy.production` block (none do yet, and `validate:data` refuses one on a shipped mission while D7 stands: the shipped unitInfo answers KDF only, so side 1 cannot build until N3's loader or an enemy-roster lookup). **Officers are never built from a line**: they stay a deploy slot. GH-115 and GH-109's limits stand: no construction yard, no power, no sell, no mirrored tech trees (an enemy menu names enemy-roster units only), and the only camp a player builds is the **forward camp** (GH-277, the lead's ruling of 4 Nov 2026): a field work the engineers raise, which on completion opens a second line at the tail of the player's lines, builds the whole camp menu at the camp's speed, heals infantry and repairs vehicles nearby, is a target the enemy shoots once it has seen it, never earns income or becomes the supply rear, is never built by the enemy and is off in versus. Numbers: `docs/campaign/economy/production-numbers.md`.

### Economy anchors

The cost curve prices units against each other; these anchors tie it to time. All provisional until mission playtests.

- Logistics income: Foothold ~120/min with the corridor intact, Build-up ~200/min, Clearance ~80/min trickle. Interdiction halves it. The zone rates (`docs/campaign/economy/income-numbers.md`, approved and shipped 15 Oct) price a full hold of every paying zone at 40% of the phase's anchor, paid on top of the mission's own base rate.
- A Clearance mission's total spend (starting force included) ≈ one combined-arms company: 2 MBT, 2 IFV, 4–6 squads, support — ~4,500–5,500 logistics.
- Intel: 8 per enemy identified, 40 per objective, 30 per high-ground rise held (no per-minute term; the lead's ruling of 15 Oct: 8/40/30, smoke 100). Smoke screen 100 · mortar barrage 120 · drone sweep 150 · air strike 250. A bought call is a decision, not a drip: a plain win earns about one sweep's worth.
- Sanity rule: banking >30% unspent at a win means income is too high or objectives too cheap.

---

## 4. Phase system

Six phases. Each is normally the spine of its own **short mission** (see §6), and each writes to the campaign ledger that later phases read.

1. **Breach** — the enemy attacks and the player is the one holding. Outnumbered and converged on from every approach, holding a walled perimeter with the road still open behind it: survive, get the families inside the wire, and still hold the ground when relief arrives. The corridor is what separates a player who spends from one who does nothing — logistics accrues, and banking it is the losing move. Losing ground is the design, not a failure state. Any doctrine can open on the back foot.
2. **Recon** — drones, scout teams, snipers. Mark tunnel mouths, weapon caches, civilian-occupied structures. Low force, high stealth; finding the enemy is what pays Intel.
3. **Foothold** — establish the FOB under harassment. Engineering, supply corridor, Iron Dome battery. Defensive, time-pressured.
4. **Build-up** — production and force composition. The one phase where the player has breathing room; Intel is spent here on the coming assault.
5. **Clearance** — block-by-block combined arms. The main combat phase. ROE pressure peaks.
6. **Subterranean** — escort the EOD squad to shafts and the command bunker while the enemy commits everything remaining.

### Carry-over is the system

Phases are not independent set-pieces. Recon quality propagates:

- Thorough recon → tunnel mouths pre-marked, civilian zones flagged, ambush sites known before Phase 6
- Rushed recon → shafts found under fire, ROE penalties stacking, casualties from unmarked IEDs

This is one system expressed six ways, not six minigames.

---

## 5. Combat model

The heart of the project. All values are Q16.16 fixed-point; all randomness draws from a seeded per-entity PRNG.

The formulas in this section are reference implementations. The §5.7 targets are the authority: where calibration forces a deviation, the deviation is correct, lives in `packages/sim/src/tuning.ts` with its reasoning, and this document follows it. Arguing formula text against a passing backtest is backwards.

### 5.1 Detection

Evaluated per observer-target pair per tick.

```
signature       = base_sig × motion_mult × firing_mult × cover_mult
strength        = optics × signature / (range² × occlusion)
P(detect, dt)   = 1 − exp(−k · strength · dt)
```

Contact confidence accumulates 0→1 across three states: **unknown → suspected (blip, no ID) → identified**. Firing multiplies signature sharply — shooting reveals you, which is what makes the asymmetry real rather than cosmetic.

### 5.2 Hit

```
P(hit) = base_accuracy
       × range_falloff(r)              // exp(−k_class·(r / r_eff)²)
       × cover_mod                     // 0.2 … 1.0
       × target_motion_mod
       × shooter_stance_mod            // stationary / short-halt / moving
       × suppression_mod(shooter)      // 1 / (1 + k·S)
```

`range_falloff` is per weapon class: guided weapons (ATGM) use k ≈ 0.25 — inside the envelope, accuracy is launch-condition-dominated, not range-dominated. This is what makes ATGM Pk ≈ 0.7 real rather than aspirational.

**Foot units halt to fire** (2026-10-05, spec `docs/superpowers/specs/2026-10-05-infantry-halt-to-fire.md`). Vehicles fire on the move; infantry, AT and mortar teams never do. They stop, take a knee (0.2 s) before the first shot, fire kneeling, and get up (0.2 s) before moving on. An attack-mover closes to its weapons' effective range and stops for good inside it: against a target in the open between effective and maximum range it advances by bounds (2 s down and firing, 2 s up and moving), against one in cover it closes weapon held, and on arriving it walks on toward anything in the band or identified out of reach; a plain move runs through holding fire; a man who has stopped takes a knee. Kneeling changes *when* a man shoots and moves, never how hard he is to hit.

### 5.3 Penetration

A probability curve, not a threshold. This single change is most of what separates a simulation from a hit-point exchange.

```
effective_armor = armor[facing] × obliquity_factor × ERA_state × APS_state
P(pen)          = Φ((penetration − effective_armor) / σ)
σ               ≈ 0.12 × penetration        // dispersion
```

Facing is derived from the angle between shot vector and hull forward: **front ±60°, rear ±60°, side otherwise**. Flanking is therefore an emergent tactic rather than a scripted bonus.

### 5.4 Component damage

**Hit points alone end a vehicle (GH-560, lead ruling 27 Oct).** A penetration costs a hard hull at least 34% of its maximum hit points, scaled by overmatch and, for a light round, by damage: `max(weapon damage, 0.34 x max HP x (1 + overmatch/60) x min(damage, 85) / 85)`, the overmatch term being the 0-30 shift below (GH-868: the damage factor is 1 for a round of 85 damage or more, the ZU-23 / 30 mm class, and `damage / 85` below it, so a 12.7 mm machine gun pays 40/85 of the floor, not all of it). The overmatch term runs from x1 to x1.5, so a hull hit by a round of 85 damage or more dies to the third penetration, or to the second at shift 29 or 30 (z of 3.9 or more); a lighter round takes proportionally more. A technical's DShK needs about 7 penetrations to down a Peten or a Remetz. Examples: a Lavi (3,000 HP) takes 1,496 HP (50%) from a 120 mm round at shift 28 and 1,156 HP (39%) from a Kornet through its front at shift 8; a Peten (640 HP) takes 218 HP (34%) from a ZU-23 at shift 0. There is no roll that ends a hull early: the bar is the truth, and it is what the player reads.

On penetration, also roll a weighted component table (weights shift with penetration overmatch). The table has four results, and none of them destroys the vehicle:

| Result | Base weight | Effect |
|---|---|---|
| Crew shaken | 45% | large suppression spike, no material damage |
| Mobility kill | 20% | immobilised, weapons live |
| Firepower kill | 15% | mobile, cannot engage |
| Mobility + firepower | 12% | combat-ineffective, crew alive |

A mobility kill depends on the running gear (`mobility.gear`, GH-706): a **wheeled** hull is first *slowed* (half speed, weapons live) and only stuck on a second mobility hit; a **tracked** hull is stuck at once, and still pivots. A stuck ground hull's crew field-fixes it to *slowed* after 90 s without taking a hit (45 s with an engineer or D9 within 2 tiles, standing still); an engineer or D9 ordered onto the hull repairs it step by step (stuck to slowed, then the running gear, then the gun, 30 s each, and its HP to 85%, while both stand still beside each other and nobody is hit); a field-works workshop clears every state. An **aircraft** mobility-killed in the air makes a forced landing, is a ground target while down, and gets no field fix.

A hull whose HP reaches 0 is destroyed and its crew lost (the brew-up); that row has no weight, because it is not a roll. The table's one draw per penetration is kept, over weights that total 92 minus the shift (overmatch moves up to 30 points off crew shaken, and the other three results share them).

**Field recovery.** A damaged hull recovers 0.49% of its maximum HP per second, up to 70%, once 10 s have passed since the last damaging or threatening hit. A bounce that could have come through (blast splash, or penetration up to the side armour) is a threatening hit and restarts the 10 s: it also postpones a stuck hull's crew field fix and a field-works workshop's repair. A round that could never hurt the hull (a rifle bullet on an MBT) does not. The cannot-penetrate fallback is unchanged.

Note that most penetrations do **not** destroy the vehicle. That is now true by construction: it takes two or three of them, and recoverable losses make the battlefield legible and make casualty-averse play meaningful.

### 5.5 Suppression — the highest-value mechanic in the game

Real firefights are overwhelmingly suppressive fire. Modelling this does more for how combat *feels* than any other single system.

```
S += near_miss_weight × caliber_factor      // accumulates from near misses
S *= exp(−λ·dt)                             // λ ≈ 0.15 / s
accuracy_mult = 1 / (1 + k·S)               // k ≈ 1.5
S > 0.7  → unit goes to ground: halts and holds fire (see 5.5a)
```

Suppression makes machine guns and mortars valuable without them killing anything, which is exactly correct and almost never modelled.

An earlier draft had going to ground merely halve movement — calibration showed that lets assaults creep through defensive fire and flattens the 3:1 curve. Fire superiority only means something if it silences a side.

### 5.5a Breaking — rout and surrender

Soft units pinned continuously for ~10 s **rout**: they abandon orders and flee toward cover away from fire. Routed units approached rather than shot **surrender** and become prisoners. Prisoners score ROE credit where kills score nothing — restraint must be the mechanically superior play, not the sentimental one. Vehicles have the component table; this is the infantry equivalent, and it is why firefights end in collapses instead of mutual extermination. (Rout lands in M1; surrender and prisoner handling in M2.)

### 5.6 Protective systems

**Trophy APS** (vehicle): ablative interception, `P(intercept) = base_pk × f(threat_velocity) × (1 − saturation_penalty)`. Effective against ATGM/RPG (0.6–0.9), near-useless against APFSDS. Finite magazine with reload delay — **saturation attacks are the counter**, which gives the enemy a real doctrine.

**Iron Dome** (structure): intercepts ballistic rocket fire in an arc. Pk ≈ 0.85 per interceptor. Interceptors cost Logistics, so the player chooses what to protect.

### 5.6a Missile stock and resupply

**A ground missile team can run out (GH-3190).** The Spike AT Team (`at_team`), the Zaron Missile Team (`at_nlos_team`) and the enemy's ATGM Cell (`atgm_cell`) each carry **4** missiles and start every mission full. Guns, mortars, rockets and the shoulder-launched anti-air team have no stock.

- **It saves its last 2 for vehicles and aircraft.** On its own a team will not spend them on men on foot or on buildings. The player's attack order on an enemy in the open overrides that; there is no such order on men inside a building, as for every unit.
- **It restocks beside a supply point: one missile every 15 s, after 10 quiet seconds.** For the player that is a parked Namer, Eitan or Kipod (within 2 tiles, or riding inside), the camp, the forward camp or the workshop (within 4 tiles). Moving, firing or being hit loses the missile in hand, never one already handed over. It costs nothing and does not run out: the price is time and standing still.
- **Empty, it goes quiet and stays put.** On an attack-move it stops where it would have stopped to fire, and stays while that enemy is in range. It is not lost.
- **The enemy plays by the same count.** An ATGM Cell restocks only beside a militia weapons workshop, within 4 tiles.
- **Closed in every room and in the offline match against the computer**, where missiles stay without limit, until a fairness reading.

Three is the floor for the stock: the standoff case below scores three missiles a cell. The cost curve does not read a stock, so these teams are priced as if they never ran out; the check prints a line that says so.

### 5.7 Validation targets

**§5.7 measures the model without smoke.** No scenario behind these targets lays a screen. Smoke is a combined-arms skill on top of the model, and `pnpm balance` pins what it may buy as a separate case: an urban assault at 2:1 that screens the defender's position (one screen per assault group, one use each) must land in the 3:1 band (≥90% over 60 seeds; measured 60/60 base, 58/60 max tier), and 1:1 with the same smoke must still fail (≤25%; measured 0/60). Smoke buys exactly one ratio step (lead ruling D1, 2026-09-29).

The model is wrong unless the backtest harness reproduces these:

- Urban assault requires roughly **3:1** attacker:defender for reliable success. Measured since group formations landed (2026-09-15): 1:1 0%, 2:1 ~65% (0.65 over 200 seeds; the gate's own 60 read 63%), 3:1 100% — and the earlier 2:1 = 15% was a stacking artifact of every unit in a group sharing one tile inside the near-miss suppression radius, not a property of the town.
- ATGM Pk vs unprotected armour ≈ **0.7**
- APS intercept rate **0.6–0.9** vs shaped charge
- **Lanchester's square law emerges naturally** — concentration of force wins superlinearly. If it doesn't, the model is broken regardless of how good the numbers look individually.
- **Air defence (E6, GH-274): a drone swarm is poor against rifles and MGs, the beam is worth its cost, and smoke is its counter.** One `drone_swarm` attack-moves onto a halted `inf_squad` + `apc_eitan` (60 seeds; members spent = dives before it dies, 12 unopposed). (a) the Eitan MG alone leaves ≥ 3.5 spent (measured 4.17 base, 3.83 max tier); (b) the MG still kills it before half is spent in ≥ 75% of seeds (93%, 98%); (c) adding an `aa_remetz` two tiles behind cuts the mean to ≤ 0.6 × the MG arm (0.49, 0.52); (d) a screen kept on the beam's line costs it ≥ 1.43 × the members (1.49, 1.50). Claim (d) lays smoke, the second case after the urban smoke step. Bands sit between the shipped `hit_mult` 0.08 and the nearest rejected values (0.3, 0.15, 0.05).

All four pass as of M0 (`pnpm balance`). Extended targets, landing as the mechanics arrive (M1–M2), so the harness validates the enemy doctrines and not only the player's toolkit:

- **Ambush (Ashwar):** an unspotted RPG team in `ambush(3)` gets its first volley off before being identified in ≥80% of engagements against a non-reconnoitred column.
- **Standoff (Sarim), section form — gated (GH-865, ruling 2):** three ATGM cells firing together from a prepared position (cover 2) at ≥8 tiles win the cost exchange against an APS-equipped MBT over a 3-missile engagement each: exchange above zero **and** the MBT destroyed or disabled in ≥60% of engagements, both tiers, 200 seeds. Measured: base +271 / 74.5%, max tier +137 / 68.5%. It goes red with the cover removed, with two cells, with cover 1 at max tier, and with the Trophy at the top of its band (pk 0.9) at max tier, so the Trophy's `base_pk` is now bounded from both sides (this gate and the APS target above). **The single-cell wording is retired:** under the vehicle-health HP model a Kornet through the front costs 39% of the bar, so a Lavi dies only if all three missiles penetrate and the Trophy stops each one alone (one cell destroys the Lavi in 0.1% of 1,000 engagements, 3.5% with the Trophy off). A single cell is not measured as a target; `pnpm vehicle-health:probe -- --only=s3` keeps the one-, two- and three-cell open-ground rows as report-only context. Note `docs/superpowers/specs/2026-10-29-standoff-doctrine.md`.
- **Raid (Rif):** technicals that engage and disengage against a slower force escape with ≥60% survival; technicals that get caught die fast. Mobility must actually be their armour.

### 5.8 Legibility — the model is shown, not hidden

A probabilistic model the player cannot read is indistinguishable from bad RNG. The ROE rule — you always know what a shot will cost before taking it — applies to the whole combat model:

- Hovering a target shows projected P(hit) with its dominant factors (range, cover, motion, suppression).
- Selected units show effective-range rings; suppression and pinned states are always visible on the unit plate.
- The debug overlay is the developer form of this principle, not a substitute for it.

If a fight feels broken, the UI has failed before the model has.

---

## 6. Missions

**Unit of content: one short mission, 5–7 minutes.** Three to five missions per town. Each mission is led by one phase.

This is deliberate. A 45-minute five-phase mission makes balance iteration prohibitive — nobody re-plays 40 minutes to verify a tuning change, least of all a volunteer. Short missions are testable in isolation and authorable by a contributor who does not understand the whole campaign.

### The campaign ledger

Carry-over persists between missions rather than within one. Missions declare a **contract**: what ledger keys they require on entry, what they produce on exit.

```json
{
  "intel.tunnel_mouths_marked": ["tm_04", "tm_07"],
  "intel.civilian_zones_flagged": ["cz_01", "cz_02", "cz_09"],
  "roster.surviving_units": [{ "id": "u_112", "type": "mbt_lavi", "veterancy": 2 }],
  "roe.cumulative_rating": 78
}
```

Beit Sahwan III reads `tunnel_mouths_marked`. If Mission I went badly the list is short and the player finds shafts under fire. This also creates free replay value: replay Mission I for a better ledger.

**The issued force is the brigade's to lend.** A placement may field a unit whose gate is closed; it is on loan for that mission and returns afterwards (its mark on the unit card, selection chip and Field order card lands with WP-S-F #184). Gates govern what you build and what you upgrade to. Restraint shapes the issued force through `upgrades_to` and `gate_only` (lead, G3 Q5, 4 Oct). A loaned survivor does not join `roster.surviving_units`: the brigade does not keep what it was lent. (Open question for the lead, F3 final review: a gated unit that arrives by a `reinforce` trigger is judged by nobody -- the loan covers `starting_force` only -- and is kept; today only `wadi_halam_5_depot`'s second `demo_squad`, 75 s in, behind the same Conduct 77 gate as the loaned starting one.)

### Objective vocabulary

Missions are declarative trigger/objective JSON, never scripted code. Available objective types: `locate`, `mark`, `collapse`, `escort`, `hold_for`, `evacuate_before`, `eliminate_hvt`, `capture`, `survive_until`, `no_collateral_above`, `raze`.

"Destroy all enemies" is available and should be used rarely.

### Behavior vocabulary

Missions stay declarative, so behaviour must be declarative too. A mission's garrison entries may declare:

- **stance** — `hold_position` (default) · `ambush(tiles)`: no fire and minimum signature until a target closes to N tiles · `patrol(waypoints)` · `garrison(structure)`
- **triggers** — `on: first_contact | casualties_pct(n) | timer_s(n) | zone_entered(id)` → `do: commit(group) | withdraw_to(point) | reinforce(group)`

One stance per unit and a handful of triggers per mission is the budget. If a mission needs behaviour this vocabulary cannot express, extend the vocabulary — never script the mission.

`ambush` is Ashwar doctrine made mechanical: an unspotted RPG team holding fire until 3 tiles is the entire reason recon quality matters by Phase 5.

### ROE scoring

Every mission scores 0–100 on rules of engagement. Civilian casualties, damage to flagged structures, and ordnance disproportionate to target all deduct. The rating gates unit unlocks and feeds `roe.cumulative_rating`.

This is the mechanic that makes the game a strategy title rather than a shooting gallery. It must be legible in the UI at all times — the player should always know what a shot will cost them before taking it. Its player-facing name is **Conduct** (2026-09-10); the acronym never reaches the screen.

---

## 7. Technical architecture

**Stack:** TypeScript + PixiJS. pnpm workspaces monorepo.

| Package | Responsibility | May import |
|---|---|---|
| `@lions/sim` | deterministic simulation | nothing |
| `@lions/render` | Pixi rendering, VFX | `@lions/sim` (read-only types) |
| `@lions/data` | content JSON + schemas | nothing |
| `@lions/app` | shell, input, UI, campaign | all |
| `tools/` | render rig, validators, balance sim | — |

### Non-negotiable invariants

1. **20 Hz fixed sim tick.** Renderer interpolates to 60 fps.
2. **Q16.16 fixed-point in the sim. No floats.** IEEE-754 basic ops are bit-identical across platforms but `Math.sin/cos/pow/exp` are *not* — implementations differ between JS engines. The sim uses fixed-point arithmetic and lookup-table trigonometry, enforced by a lint rule banning `Math.*` and `Date.*` inside `@lions/sim`.
3. **All randomness from a seeded per-entity PRNG.** Never a global stream — per-entity streams keep determinism stable when entity counts change.
4. **Sim takes commands in, emits state + events out. One direction only.** VFX subscribe to events and never write back. This preserves replays and keeps future multiplayer nearly free.

### Pathfinding

Flow fields, not per-unit A*. Per-unit A* collapses above roughly 50 units and this game routinely exceeds that. One field per destination group, shared by all members, recomputed on terrain change (D9 bulldozer, structure collapse). Since 2026-09-15 a group order gives every unit its own slot tile (spec `2026-09-15-group-formation-design.md`), so a group holds one field per slot; the pool is bounded and reuses unreferenced fields.

### Performance budget

Target 300–600 simultaneous units at 60 fps. This is a design target, not a measured result: the shipped roster at 300 units does not hold 60 fps on the reference Mac today (`docs/PERFORMANCE.md`, "The 300-unit figure, reconciled"), and no claim of it may be made until a measured figure supports it. Struct-of-arrays layout over typed arrays in the sim; no per-entity object allocation in the hot loop. If the ceiling is hit, the flow-field pass moves to WASM — the sim's isolation makes that a contained change.

---

## 8. Milestones

**M0 — Sandbox.** No missions, no campaign. Two forces on terrain, full combat resolution, and a debug overlay exposing every detect/hit/penetration/suppression roll. This is where the combat model is proven and it is the most important build in the project. Do not proceed until the §5.7 validation targets pass.

**M1 — Beit Sahwan.** Three short missions, campaign ledger, ROE scoring. First public playable. Open source has a hard rule: nobody contributes to a repo they cannot play. M1 exists to put a link in the README.

**M2 — v1.0.** Three towns, one per doctrine — roughly 10–14 missions. Three doctrines are required because tuning against tunnels alone overfits the model; ATGM standoff and technical raids surface failures in systems that looked settled. It also gives contributors three templates to pattern-match instead of one.

---

## 9. Governance

**Licensing:** code PolyForm Noncommercial 1.0.0 (source-available; commercial and closed licensing is the project owner's alone) · art and data all rights reserved · every contribution under `CLA.md` with a DCO sign-off · source `.blend` files required alongside rendered sprites. Code was MIT and art CC BY-SA 4.0 before 2026-09-18 and 2026-08-30 respectively; copies obtained under those grants keep them.

**Balance protection** — the real risk in an open contribution model is a well-meaning overpowered unit:

- **Cost-curve validator.** Every unit's stats produce a power score; CI rejects submissions whose cost falls outside the tolerance band. Effectively an arbitrage bound on unit pricing.
- **Headless balance sim.** New units run 10,000 battles against a benchmark roster; win rates post as a PR comment. Reviewers see evidence, not opinion.

**AI-generated art policy:** permitted, including for shipped assets. **Disclosure is required in the PR description** wherever generative tools were used. Everything still passes the same gates as any other art — palette, binary alpha, silhouette, and the redistribution-rights requirement in ART_PIPELINE §7 — so the standard is the output, not the tool. The reasoning lives in `CONTRIBUTING.md` alongside the rule, because stated reasoning survives contributor turnover in a way a bare policy line does not.

**Premium ruling (the lead, 4 Dec 2026, recorded in `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md`):
the game is sold once. There are no paid coin packs and no store, and the cosmetics shelf (GH-1416) is retired, so the
client carries no paid item. What follows is the earlier design: where it speaks of Steam Wallet coins, paid coins or a
cosmetics shelf it is superseded, and what happens to EARNED Roar coins is the lead's open ruling (GH-2046).**

**Monetisation: two currencies, and coins buy units, PvP included.** G7's rule (#199,
approved 2026-09-29), as amended by the lead's rulings of 2026-10-01 and 2026-10-11 (written up
in WP-ST8 revision 2, `docs/superpowers/specs/2026-10-11-monetisation-content-plan.md`) and by
two rulings of 2026-11-18. The first: "I want users to be able to use coins to buy new units.
That's the leading rule." It reverses the first half of the 16 Nov ruling (GH-1378 item 6),
"paid coins buy cosmetics only at launch". The second answers where such units may be used:
"coin-bought units work EVERYWHERE, PvP included; the 29 Sep 'no pay-to-win' (G7) rule is
RETIRED," scoped by a third ruling: standard-kit rooms stay equal, and coin-bought units reach PvP
only through "bring your brigade" rooms. The other halves of G7 stand: two currencies, and credits are earned and never sold.

- **Brigade credits** are earned only, by play, and are never sold, granted for money or
  converted from anything bought. They buy units, including the bought-only special forces,
  and upgrade tiers.
- **A second currency, Roar coins,** is the only thing Steam Wallet sells. Coins never become
  credits.
- **Roar coins buy units and upgrade tiers**, as credits do, in place of the credit price;
  that includes the bought-only special forces and the Conduct-gated units (ruled 2026-10-11),
  so Conduct gating is skippable with coins. Every coin is free (the paid balance is clamped
  to 0 and nothing is sold for money, per the premium ruling above). Every unit and tier coins buy can also be bought with earned credits:
  the ownership target is about 12 full campaigns to own every unit and tier with earned
  credits (GH-1378 item 6, which stands).
- Roar coins are also planned to buy **cosmetics** (brigade liveries, unit badges, command-post
  dressing) and **operation passes**, the cosmetic track of an operation whose missions stay
  free. No cosmetic is on sale yet.
- **Never sold:** Conduct points, floors, forgiveness, the rating and the grade. Stars, the
  grade, Conduct and `creditsFor` compute for a bought unit exactly as for any fielded unit
  (coin spec G4).
- **Network play.** There is no pay-to-win restriction on owned kit: a unit bought with coins,
  paid coins included once they are sold, is allowed against a person, but only in a friends'
  room whose host turns on "bring your brigade", which fields every unit and upgrade each KDF
  player owns, earned with credits or bought with coins alike (ruled 2026-10-11). The lead
  ruled on 2026-11-18: "standard-kit rooms stay EQUAL (no owned kit, coins or credits);
  coin-bought units reach PvP only through 'Bring your brigade' rooms. No code change." A room
  on matched (standard) kit therefore fields nobody's owned kit, coins or credits alike. Coins
  are never earned or spent in a versus match.

Every mission is free, nothing sold is random, and a store item is listed only if it passes
the written test in that spec (§2) and its guards (§7).

---

## 10. Deferred

Explicitly out of scope for v1.0, listed so they are not accidentally designed for: multiplayer, map editor UI, naval units, an air-superiority layer (air-to-air combat, interception, fighter patrols and airspace control), dynamic campaign, mod loader beyond JSON content, localisation beyond English and Hebrew. Strike aircraft that attack ground and structure targets are in scope: the F-35 (GH-57, the lead's ruling of 27 Nov 2026) is one, carries no air-to-air weapon, and no unit may be designed to win the air.

The sim's determinism and command-based input mean multiplayer remains cheap to add later. That is the only deferred item the architecture actively protects.

### Refused, not deferred (the Command & Conquer tradition, GH-115)

§1 claims the Command & Conquer tradition. These are the parts of it the game refuses, recorded here so they stop being re-litigated. None is on a roadmap.

- **The harvester loop is refused, permanently.** Logistics is throughput (§3); protecting the corridor is the gameplay.
- **Base building is adopted as field works and field fortification, and nothing more** (GH-277, GH-73, GH-66). Engineers raise a small catalogue of support positions (medic station, outpost, intel centre, workshop) and barriers anywhere on open ground, paid from mission logistics, built under fire, one mission at a time. Each is a tactical position with a radius, not an economy. **Refused:** a construction yard, a power grid, selling, a build radius, tech prerequisites, and any structure that produces units or income. Repair by building exists in one form, the workshop's area repair. The reasoning is §4: the Build-up phase is *production and force composition*, so placeable structures would change the phase system rather than add a screen, and base management pulls against the principle that the combat model is the product. The one camp a player builds is the forward camp (§3, GH-277).
- **Mirrored tech trees and a two-sided faction campaign are refused.** Pillar 3 (§1): asymmetry is structural, and neither side plays the same game. A mirror is anti-structural here by construction, not merely unscheduled. The enemy never builds from a menu that names units of the player's roster.

---

## 11. Story

**Status:** draft — decided facts only. The working storyline, its plot options
and its asset manifest live in `docs/campaign/storyline.md`; `narrative-designer`
keeps this section in step with it. §2's rule stands over everything here:
every person is fictional and every enemy is defined by doctrine, never by a
people.

**The protagonist** is **Shai Hammai**, a KDF officer of the 401st "Ari'im".
He opens the war as a Captain commanding the company inside the compound at
First Light, and is promoted across the campaign to Colonel — the KDF's own
five-star insignia, fictional like the rest of the army. Promotions are
act-level beats. The dead of First Light are his motive; rules of engagement are
his discipline, and the game scores the second, not the first.

**Idit Zohar**, an intelligence officer who was in the same compound at First Light,
grows beside him and provides the intelligence in every mission. The two of
them are the voices of the HUD: every briefing is a two-hander, Idit's picture
and Shai's plan, and mid-mission transmissions come from them, from the brigade net, or — rarely, and only through something he has just done — from the enemy.

**Not every town opens a front or closes one.** Qarn Hadid falls between Tel Marum
and Umm Zeitoun, and Ein Qasab falls in the winter between Wadi Halam's third and
fourth missions, when the rain shuts the fords and the corridor's traffic goes onto
the marsh causeways. In such a town the front's adversary is present only through
what he leaves (a tube in a bowl, crates in a barn, a manifest), and he does not speak.

**Act IV is the return.** After Naharin the brigade is Shai's, and on the net he is Ari
Actual. It is sent back to the Marj. Jurf Nadi, the camp quarter north of Beit Sahwan that
it took in the first month, has filled again with the same doctrine. The front's villain
was taken at Beit Sahwan IV, so the adversaries here are job titles, a charge chief and a
complex commander, and neither speaks. The town opens with a cell leading residents away
on foot, which the player can stop, and closes on a ceasefire that is told and not played.
Mina Sahil, Qasr Liwan's harbour district, is the last town: the brigade takes and
holds its approach, goes into the city a second time, and on the last day brings
its forward force back behind a marked line, the Line. Its adversaries are job
titles too, an observer and the last cell, and nobody is captured at the end.

**One villain per front.** Each campaign — the Marj, Sur, Naharin — introduces
an arch-terrorist through an atrocity in its opening mission, keeps him present
through what he does, and ends with him captured or killed. He is characterised
by his doctrine (the digger, the observer, the smuggler) and named in the
fictional register the towns use.

**The level carries story twists.** Missions may turn the plot inside the level
— a kidnapped civilian killed, a soldier abducted — where the declarative
vocabulary can express it, and the vocabulary is extended where it cannot; no
mission is ever scripted in code.

**The story reaches the player** through the mission name, the briefing
delivered in beats, `dispatch` on the title card, `aftermath` on the victory
banner, `debrief` on the end screen, objective labels, and mid-mission `say`
lines carried by triggers and objectives into the notice feed and onto the
commander bar. The end of the war is said once, at the Line: Mina Sahil IV, the
campaign's last mission, brings the forward force back behind a marked line
while the last of the taken the terms name walk across it, and its `aftermath`
says the firing stopped and calls it nothing more. On the report of that victory
Idit and Shai exchange four lines, and the campaign board's resting line says every
front is closed. **Approved and not yet built:** voice audio
for briefings, transmissions and announcements, and a radio overlay frame for the `say`
lines. See
`docs/campaign/README.md` for the surface contract.
