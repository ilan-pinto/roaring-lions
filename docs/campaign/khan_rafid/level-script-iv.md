# Khan Rafid IV, *Second Floor*: Level Script

**Act I · The Marj Strip · *The Long Ground*, row 6. Town 3 of 5, the town's fourth mission. Shai Hammai is a Captain on entry and on exit (L-3).**

**Date:** 2026-11-21 · **Author:** `level-scripter` · **Status:** proposal for `mission-author`. Nothing here was written into `data/`. The Mission Design Document (`design-iv.md`) and the Narrative Trigger Sheet (`narrative-iv.md`) are both **proposals**: the lead has signed neither. This script is written against the RECOMMENDED option of every open decision (L-KR4-1 to L-KR4-8, all (a)). Each row says what it **rests on** when it would change under another option, and §6 says what changes.

**Reads, in this order:** `docs/campaign/README.md`; `docs/campaign/civilian-drama.md` (§10.2 and §11 for the E-pieces); `the_long_ground/arc-outline.md`; `data/schemas/mission.schema.json` and `packages/sim/src/mission.ts` and `civilians.ts` (every shape below was grepped, §0.2); `tools/validate_abduct.mjs`, `validate_entity_budget.mjs`, `validate_time_limit.mjs`, `validate_narrative.mjs`; `design-iv.md`; `narrative-iv.md`; precedent `bir_tarsha/level-script.md` and `qasr_liwan/level-script.md`; and the shipped `bir_tarsha_3_clearance.json` and `bir_tarsha_5_subterranean.json`.

**Downstream.**
- `mission-author`: §3 is the mission body, §3.9 the measurements it must make, §5 the fragments, §7 the order of work.
- `narrative-designer`: three text deltas (N-1 to N-3, §4).
- `sim-guard`: §3.8 (the capability gap report). Nothing in it blocks the mission.
- `playtest`: §3.9 and §3.4.

**This worktree has no `node_modules`**, so `pnpm validate:data`, `walk_placements.ts`, `walk_mission.ts`, `map_visibility.ts` and `pnpm playtest` were **not run**. What I could run (a tile Dijkstra on the design's grid, `jsonschema` against the mission schema, and four of the repository's own validator modules under bare Node) is in §8, with the constructed failures that turned each red. Everything else is listed in §3.9 as a measurement.

---

## 0. How to read this script

### 0.1 Status vocabulary

| status | means |
|---|---|
| `live` | every field named in the row exists in `mission.schema.json` and the runtime acts on it today |
| `live (idiom)` | `live`, by the one shipped workaround: a trigger whose `do` is `{"kind":"spawn"}` with no `units`, which spawns nothing and fires the `label` and the `say`. It ships in `bir_tarsha_5_subterranean` (`bt5_chamber_reached`), so it passes `validate:data` today. Its clean form is gap N-G5 |
| `schema` | the runtime would act, the schema refuses the field |
| `engine` | neither: `sim-guard` work in `stepTriggers` or the runtime |
| `HOLD` | live or not, it ships only if the lead opts in |

### 0.2 What I checked against the code, and where the brief or the sheets were stale

| # | claim | source | result |
|---|---|---|---|
| 1 | the enemy list is `enemy.garrisons` (the brief) | schema `properties.enemy.properties.garrison` | **`garrison`, singular.** Fragments use it |
| 2 | six `on.kind`, seven `do.kind` | schema `triggers`; `stepTriggers` | `first_contact casualties_pct timer_s zone_entered group_in_zone group_fired`; `commit withdraw_to spawn reinforce dismount remove abduct`. Both docs say "seven kinds, none a no-op": the seven are those, and `spawn` with no `units` **is** a no-op (F-KR4-6) |
| 3 | `group_in_zone` watches enemy groups only | `groupIn` (`mission.ts`) | it filters on alive, surface and not-down, **never on side**: a civilian group works. `declaredGroups` includes `civilians.groups` (`validate_data.mjs`) |
| 4 | a wave on an objective ignores the clock | `stepWaves` | with `trigger` set, `due` reads the objective's status alone. `at_seconds` is required by the schema and inert (Qasr Liwan V ships 180 beside `trigger`). I author 0 |
| 5 | the tick order is triggers, abductions, waves, objectives | `MissionRuntime.step` (`3377-3388`) | an objective that completes at tick T raises its `say` at T. A wave keyed on it is seen at **T+1**. The two `say`s are 50 ms apart and the later replaces the earlier in the bar. D-KR4N-2 is confirmed, and the objective's `say` stays empty |
| 6 | a pre-marked placement pays its 8 Intel on first sight | `mission.ts:3290-3294` | **no.** "A reveal or a pre-marked spawn (observer -1) settles it unpaid, for good". KR4-G6 is closed. A sweep pays nothing either |
| 7 | objective completion pays Intel | `payObjective`, `tuning.ts` `INTEL_PER_OBJECTIVE` 40 | **primaries and secondaries alike.** Neither doc counts it in the strike arithmetic. F-KR4-5 |
| 8 | a marker is a tile corner | `markerPos` | **tile + 0.5**, and a count-n placement spreads east 1.25 per body (`k mod 3`), south per row of three. `assertGroundClear` runs on **wave `from` markers at `start()`** and throws on an off-map body. F-KR4-1 |
| 9 | `civilians` | `data/units/civilians.json` | 200 hp, 0.8 tiles/s, `wounds {wound_chance 0.6, bleed_s 60, in_place}`: **a person who falls bleeds out in 60 s** unless a medic reaches him |
| 10 | a soldier within 4 tiles walks them out | `civilians.ts` `SHEPHERD_RADIUS_SQ` | any **ground** player unit, a vehicle included, and the **same loop** boards a carrier with a free seat within 4 tiles. A jeep alone at the yard gate both spooks and carries them |
| 11 | suppression above 0.3 spooks them | `CIV_FLEE_AT` | and a person who has fled is **never** held by an abduction (`hasFled`). Gunfire in the yard before 230 s defuses the abduction for whoever it spooks |
| 12 | posture overlays | `data/difficulty/postures.json`, `packages/data/src/overlays.ts` | `easier`: waves x3/4, +30 s, a relief at 90 s, limit x5/4. `harder`: waves x5/4, -15 s. Tagged units are never scaled; a grown entry's extras follow as a second entry at the same `from` |

---

## 1. Findings this pass added (F-KR4-1 to F-KR4-9)

| # | finding | evidence | what I did |
|---|---|---|---|
| **F-KR4-1** | **`east_edge` (47,38) would throw at `start()`.** The 150 s wave is two `moto_rpg` from it. Body 2 stands at x 47.5 + 1.25 = 48.75, tile 48, on a 48-wide map | §0.2 row 8; checker in §8 | **moved to (45,38)** (road, row 38). Bodies at 45.5 and 46.75. A `harder` posture grows the entry by a second entry at the same `from`, so the room matters. The motos reach `corner_point` in 21.8 tiles, 6.4 s |
| **F-KR4-2** | **The `block` guards spawn on top of the people.** Design §6.2 spawns them at (23.5,11.5), the captives' own tile | design §6.2, §6.4 | **spawn north of the block at (23.5,7.5)** (row 7, open, outside `houses_n`), then garrison [22,8]. Bodies at 23.5 and 24.75. A garrison placement is exempt from the clearance check. The yard then holds only the people and the minder |
| **F-KR4-3** | **The design's walks are step counts, not lengths.** "8-connected BFS" counts a diagonal as 1. Lengths are octile (diagonal 1.414), and speeds are tiles per second of length | §8 item 2 | every time in this script is length / speed. Pinned in §8 item 2 |
| **F-KR4-4** | **The `behind` technical does not run down row 2.** The flow field prices no road (`flowfield.ts` has no road term). From (47,2) to `yard_gate` the shortest paths cross x=35 at y 7 to 12 and x=32 at y 10 to 12: **south of the east block, through the flagged strip of `houses_e`** | §3.7 (T-KR4f); checker in §8 | the cost statements stay true (a strike at (32,2) costs 0). The claim "a strike on the north road catches it" holds only before x 35. T-KR4f's two-for-one is real but narrow (§3.7) |
| **F-KR4-5** | **Intel is not the strike's binding constraint.** Seven enemy units are always unmarked (two guards, the minder, the three-body street party, the east cell) and a real first sight pays 8 each: 56, which is already past the 40 the design says the strike needs. Add 40 for the corner capture or 40 for the guards | §0.2 rows 6, 7; arithmetic in §3.3 | no change to any number. Measured by `playtest` (§3.9 M12); L-KR4-7 may want a second look |
| **F-KR4-6** | **KR4-G7 is not a blocker.** The no-op `spawn` idiom ships. Six of the sheet's seven say-only lines are `live (idiom)` today | `bir_tarsha_5_subterranean.json` | §3.8.1 |
| **F-KR4-7** | **Wall tiles are 36, not 26.** The design's census line says 26. Houses 15, apartments 2, warehouses 6, sheds 21 all match | checker in §8 | none; walls cost 0 ROE |
| **F-KR4-8** | **A stray shot in the yard will spook the people early.** The guards and the minder shoot at the gate approach, and a round that passes within suppression range of a civilian sends him for the refuge, down the lane, past the windows | §0.2 row 11 | not a defect: it is the design's own "bolt" risk (design §8.4). It is also the one thing that makes the first `evacuated` come before any shepherd arrives. M7 measures how early on each plan |
| **F-KR4-9** | **The `medic only` control is not a walking medic, and it does not apply here.** Design §6.6 reads it as a medic who might wander within 4 tiles of the yard. `passive-plans.ts` `medicOnly` orders, at 1 s, a `kdf_medic_station` built by the `demo_squad` on the nearest pad, and throws if it is refused. It is registered only on foothold missions with field works (Beit Sahwan II, Khan Rafid II, Wadi Halam II, Deir Amun II, Tel Marum II). KR IV fields no `demo_squad` and declares no `field_works` | `tools/src/backtest/passive-plans.ts`, `playtest.ts:249, 431, 966, 1335, 1670` | the KR IV control is `passiveAcrossSeeds(..., 'defeat')`, no orders, as Khan Rafid III has it. Two further constructed controls are proposed in M13. The design's risk row ("the medic-only control starts the walk") is struck |

---

## 2. Where the narrative sheet and the design disagree, and which wins

Precedent (`bir_tarsha/level-script.md` §9.0): where design and sheet disagree, this script says which text goes into the JSON.

| # | design says | sheet says | goes into the JSON |
|---|---|---|---|
| D-1 | trigger label *"The street is coming up the lane"* | *"The second floor has opened fire"* | the sheet's. The draft is false after a corner-first raid (D-KR4N-3) |
| D-2 | label *"They fall back on the corner"* | *"What is left of the street falls back"* | the sheet's. `casualties_pct` counts all 10 starting enemies, not the street party (D-KR4N-4) |
| D-3 | label *"The taken are being moved"* | *"The stair door has its order to move"* | the sheet's. True whether or not the man on the door is alive |
| D-4 | `debrief.defeat` "says only that they were moved" | *"Not tonight. The board does not move, and the upper souk is awake now."* | the sheet's (D-KR4N-1). A defeat can leave the two in the yard unmoved, or follow a ceiling crossed after both were out |
| D-5 | `kr4_house_team_seen` is "not a trigger"; fallback is the 150 s wave's `say` | row 28 is `engine` (needs a say-only trigger) | **neither.** It is `live (idiom)`: `kr4_lane_entered` (§3.2, E03) |
| D-6 | KR4-G7: "needs E-n"; 7 of the sheet's 14 `engine` lines wait on it | the same | six are live today; one needs a new zone (§3.8.1) |
| D-7 | the `behind` wave: "A strike on the north road as it arrives costs 0" | row 14 and beat 6 repeat the cost claim | the **cost** is true. The **catch** is not (F-KR4-4). No text changes; the claim a text must not make is "the technical is on that road" |
| D-8 | `block` guards spawn at (23.5,11.5) | silent | (23.5,7.5), F-KR4-2 |
| D-9 | `east_edge` (47,38) | row 7 and D-KR4N-6 say "the east end of the south road" | (45,38), F-KR4-1. The row 7 line stays true |
| D-10 | "the strike is in reach after five identifications (210 + 40)" | beat 5 repeats it | stays true and incomplete (F-KR4-5). No text changes |
| D-11 | walk times 33 / 39 / 28 s, technical 9 s | row 23 says "Thirty-one tiles" | lengths and times in §8 item 2. Row 23 becomes "About thirty tiles" (N-3), because the cue now fires two tiles past the gate |
| D-12 | 26 wall tiles | silent | 36 (F-KR4-7) |
| D-13 | KR4-G6 "pre-identified may or may not pay" | silent | closed: it does not pay (§0.2 row 6) |
| D-14 | §6.6: `'medic only'` must read `defeat`; "its walk was not read" | silent | struck (F-KR4-9). The control builds a medic station and does not apply to this mission |

---

## 3. KR IV: `khan_rafid_4_clearance` · Second Floor

`clearance` · night (presentation only, G-11) · **Captain** · requires **R I** · produces **R M C X H I** · `target_minutes` 6 · `time_limit_s` 720 · map `khan_rafid_4` (48 x 48, flat, **MISSING**) · economy: a camp, 250 + 80/min, `souk_corner` 32/min, `intel_start` 210 · primaries `eliminate_hvt kr4_guard`, `evacuate_before kr4_extract` (2, 300 s), `no_collateral_above` 12 · secondary `capture souk_corner` 15 s. **Where the covering fire goes, if anywhere; whether the corner or the block comes first; whether the two walk before the guards fall or after.**

### 3.1 Flags

| flag | kind | meaning in the fiction |
|---|---|---|
| `take_out_the_guards` | objective, primary | both cells in the second-floor windows are dead. **Gates the `behind` wave.** Fails only if a guard is removed; nothing removes one |
| `bring_both_out` | objective, primary, **failable** | both of `kr4_taken` have reached `kr4_extract` by any road: walking, riding, or carried out alive. Fails at 300 s |
| `keep_the_neighbours` | objective, primary, **failable** | Conduct lost has stayed at 12 or under. Fails the tick it passes |
| `take_the_corner` | objective, secondary | 15 s held uncontested in `souk_corner`, in one go. Pays +40 Intel. No `carries`: the mission caps at two stars |
| `kr4_street_wakes` | trigger, fired | the first shot from the second floor: the street party is sent up the lane |
| `kr4_they_are_moved` | trigger, fired | 230 s: the man at the stair door has his order |
| `kr4_corner_holds` | trigger, fired | 4 of the 10 starting enemies are dead: the street party goes back to the corner |
| `kr4_lane_entered` | trigger, fired | the first player unit is in the lane (cue only) |
| `kr4_taken_walking` | trigger, fired | a person of `kr4_taken` has crossed `lane_head` (cue only) |
| wave 1 `motos`, wave 2 `behind` | waves | the souk wakes at 150 s; the street behind the extraction, on the guards falling |
| tags `kr4_guard` (read by the objective), `kr_watch`, `kr_lane_east`, `kr_lane_west` (written to the ledger when identified) | ledger | `kr4_guard` joins `intel.marked_positions` too |
| groups `block`, `minders`, `street`, `east_block` (addressed), `lane_house`, `mortar`, `watch`, `motos`, `behind` (declared for the harness and for the twists) | | |

### 3.2 ECA rows

"Cue" is the row number in `narrative-iv.md` §2. "Rests on" names the open decision, all at the recommended option.

| # | event | IF | THEN | cue | rests on | status |
|---|---|---|---|---|---|---|
| E01 | `mission_start` | tick 0 | title, briefing; 2 civilians, 10 enemy bodies; purse 250, Intel 210 | 1, 3 (2 HOLD) | L-KR4-1..3 | live |
| E02 | `kr4_street_wakes` | `group_fired` group `block` (the first shot of either cell, at anything) | `commit` group `street` -> marker `yard_gate`. The commit **sweeps** on arrival | 4, 5 | L-KR4-1 | live |
| E03 | `kr4_lane_entered` | `zone_entered` zone `the_lane` (any living player unit, a bought jeep included) | `spawn` with no units; label and `say` only | 28 | L-KR4-1 | **live (idiom)** |
| E04 | `kr4_taken_walking` | `group_in_zone` group `kr4_taken`, zone `lane_head` (one living, standing member) | `spawn` with no units; label and `say` only. Fires on a walk, a ride, or a bolt; **does not fire on the abduction** (§3.5) | 23 | L-KR4-1 | **live (idiom)** |
| E05 | wave 1 | `at_seconds` 150 | 2 `moto_rpg` at `east_edge` (45,38), attack-move -> `corner_point`, group `motos`. Alert layer: `enemy reinforcements`. `say` Idit | 6, 7 | L-KR4-3 | live |
| E06 | `kr4_they_are_moved` | `timer_s` 230 | `abduct`: escort `minders`, captives `kr4_taken`, `to` `away_point`, `zone` `kr4_away`. Issues a `move` to the escort. The captives follow it while within 6 tiles and not fled | 8, 9 | L-KR4-4 | live |
| E07 | `kr4_corner_holds` | `casualties_pct` 40 (4 of the 10 starting enemies dead, never removed) | `withdraw_to` group `street` -> `corner_point` | 10, 11 | L-KR4-1 | live |
| E08 | `take_out_the_guards` complete | both `kr4_guard` cells dead | objective event, toast, **+40 Intel**; no `say` (D-KR4N-2) | 12 | L-KR4-1 | live |
| E09 | wave 2 `behind` | `take_out_the_guards` complete (seen at the next tick) | `technical` + `militia_cell` at `north_road_e` (47,2), attack-move -> `yard_gate`, group `behind`. Alert layer. `say` Shai | 13, 14 | L-KR4-3 | live |
| E10 | `take_the_corner` complete | 15 s uncontested | objective event, **+40 Intel**, `say` net | 15 | L-KR4-3 | live |
| E11 | `evacuated` | a person of `kr4_taken` stands in `kr4_extract` (or is rescued, `counts_rescued`) | `clear (1)`; `bring_both_out` counts | 16 | L-KR4-2 | live |
| E12 | `taken` | a captive in `kr4_away` with a living escort | `removeFromPlay`, `removed` event, chrome `taken (1)`. Counts nothing; the people are gone | 20 | L-KR4-4 | live |
| E13 | `bring_both_out` complete | both counted | objective event, +40 Intel, `say` Idit | 17 | L-KR4-2 | live |
| E14 | `bring_both_out` failed | tick >= 300 s, fewer than 2 | `failObjective`; **a failed primary ends the mission in defeat**, `defeatCause {objective: bring_both_out}`. `say_on_fail` Idit | 18 | L-KR4-2 | live |
| E15 | `keep_the_neighbours` failed | 100 minus Conduct > 12, latched at the deduction | `failObjective`; defeat. `say_on_fail` Shai | 19 | L-KR4-6 | live |
| E16 | `keep_the_neighbours` complete | the other primaries complete and the ceiling held | objective event | hard-coded toast | L-KR4-6 | live |
| E17 | Conduct deductions | strike or barrage in a flagged zone (5, once a zone per 10 s); within 2 tiles of a civilian (3); a house falls (6); a shed (2); the block (14); a civilian killed by the player (8) | `roe` events, HUD | none | L-KR4-6 | live |
| E18 | `missionEnd` victory | all three primaries complete | `MISSION ACCOMPLISHED`, `debrief.victory` Idit; `aftermath` HOLD | 29, 30, 32 | L-KR4-2 | live (32 HOLD) |
| E19 | `missionEnd` defeat | `bring_both_out` at 300 s, or the ceiling, or the force wiped. **Not** the 720 s limit: it is never reached, §3.4 | `debrief.defeat` Shai | 31 | -- | live |
| E20 | the rocket team or the mortar identified | `SimEvent contact` with a tag | -- | 21, 22 | -- | engine, HOLD (§3.8.1) |
| E21 | a person boards a bought jeep | `SimEvent transport`, `loaded` | -- | 24 | L-KR4-3 | engine, HOLD |
| E22 | one of the two falls | `SimEvent woundedDown`, a side-2 entity | -- | 25 | L-KR4-2 | engine, HOLD |
| E23 | the abduction lets them go | no event exists | -- | 26 | L-KR4-4 | engine, HOLD |
| E24 | the two leave play as taken | `MissionEvent removed`, side 2 | -- | 27 | L-KR4-4 | engine, HOLD |

Notes:
- **E02 versus E07.** `casualties_pct` is global (N-G4). Four deaths is the two guards, the minder and any one more. A raid that clears the block (guards, minder, the east cell) therefore also recalls the street party to the corner. That reads as the fiction says it does ("what is left of it").
- **E03 and E04 are cue-only**, so their labels print in the feed and carry the line. Both labels are new (N-1, N-2).
- **E06 never fails.** If the minder is dead the order finds no id and is skipped; the trigger is consumed. A captive who has fled is never led.
- **E11 fires for a fallen person carried out alive** (`counts_rescued`), once, in the same tally as an arrival.
- **The hostages ledger.** `civ.hostages_recovered` writes the objective's `count` (2) on a win. Because `bring_both_out` is group-scoped, `civ.settlements_evacuated` counts only `kr4_taken`.

### 3.3 AI director

#### Cadence

| t (s) | what | size | from | to | group | stance / order |
|---|---|---|---|---|---|---|
| 0 | the garrison, 10 bodies | see the table below | | | | |
| ~35 at the earliest | first shot from the second floor: `kr4_street_wakes` | `street` 3 | `souk_corner` | `yard_gate` | `street` | `commit`, sweeps. 12.5 to 14.9 tiles: **13 to 17 s** to arrive |
| 150 | wave 1 | 2 `moto_rpg` | `east_edge` (45,38) | `corner_point` | `motos` | attack-move, sweeps. 21.8 tiles, 6.4 s: they are at the corner at about 156 s |
| 230 | `kr4_they_are_moved` | 1 `militia_cell` (`minders`) | the yard | `away_point` (6,1) | `minders` | `move`, paced to the slowest captive. 26.6 tiles |
| when the guards fall (+1 tick) | wave 2 | `technical` + `militia_cell` | `north_road_e` (47,2) | `yard_gate` | `behind` | attack-move, sweeps. 29.6 tiles: **11.4 s** for the technical, 31 s for the cell |
| 4 of 10 dead | `kr4_corner_holds` | whatever is left of `street` | | `corner_point` | `street` | `move` |

Total authored enemy bodies: 10 at start, 2 + 2 in waves.

#### Every placement and its stance

| tag | group | unit x count | at (tile centre) | stance | why there |
|---|---|---|---|---|---|
| `kr4_guard` | `block` | `militia_cell` x2 | (23.5,7.5) | `garrison` [22,8] | the second floor. Fire from the window, 7 + 2 (`garrison_range_bonus`) = **9 tiles**. Cover 3 |
| -- | `minders` | `militia_cell` x1 | (24.5,12.5) | `hold_position` | the man at the stair door, in the yard, within 6 tiles of both captives. **Ungarrisoned on purpose** (KR4-G4): `abduct` issues a `move` |
| -- | `street` | `militia_cell` x2 | (28.5,24.5) | `hold_position` | holds the income zone. Bodies (28.5,24.5) and (29.75,24.5) |
| -- | `street` | `rpg_team` x1 | (31.5,25.5) | `hold_position` | inside `souk_corner`, on cover |
| `kr_lane_west` | `lane_house` | `rpg_team` x1 | (21.5,18.5) | `garrison` [19,17] | the temptation: a rocket team in a lived-in house, 3.5 tiles off the lane's centre. Range 5 + 1 |
| `kr_lane_east` | `mortar` | `mortar_crew` x1 | (34.5,5.5) | `hold_position` | `mortar_82`, range 16: the yard (12.5) and `yard_gate` (14.2) are in reach, `lane_mid` (17.8) is not |
| `kr_watch` | `watch` | `atgm_cell` x1 | (40.5,30.5) | `hold_position` | `kornet`, range 14: the corner (12.5) and the south lane (13.3). The threat to a bought ride. Always pre-identified, so **no `ambush` is authored**: a marked placement does not spring one |
| -- | `east_block` | `militia_cell` x1 | (27.5,11.5) | `garrison` [28,8] | covers the gap between the blocks, from a flagged apartment |

No placement sets `fires_on_civilians` (D18). No placement uses `ambush` (nothing here could be sprung on a player who knows the map: the two threats that would carry one are the marked ones).

#### The strike arithmetic, with the objective payouts the docs left out

Intel by doing: 210 at the start; +8 for each enemy first identified by a **real observer** (a pre-marked spawn and a sweep pay 0); +40 for **each** objective completed, secondaries included.
- Always-unmarked units on screen in a normal raid: two guards, the minder, three street, the east cell = **7**, so +56 from sight alone.
- `take_the_corner` (+40) puts the purse at 250 with **no sighting at all**. `take_out_the_guards` (+40) does the same, **at the moment the `behind` wave spawns**.
- The sweep costs 150 and identifies for nothing. After a sweep, 60 plus whatever the plan earns: the strike (250) needs two objectives and several sightings more. The sweep and the strike stay near-exclusive in a six-minute mission, but the strike is cheaper to reach than the sheet's "five identifications" suggests.

#### Pressure curve

The first half-minute is quiet and the whole map is asleep: the foot squads need 40 s to reach the yard gate (36.2 tiles at 0.9), the sniper 80 s, and nothing walks toward them. The windows reach 9 tiles from a 3-storey block, so the first shot comes as the squads close the lane, and it wakes the street party, which is 13 to 17 s from the gate with an rpg team in it. At 150 s two fast riders arrive at the income ground the player may be holding, and the rest of the wave's weight lands on a player who has chosen the corner. At 230 s a clock the briefing named turns into a man walking two people away from the yard; he has 33 s of road and a house team at his elbow. The guards falling is the last push and it arrives behind the walk: a technical in 11 s that crosses the flagged east strip, and a cell 20 s behind it. The curve peaks twice, at about 60 s (the street at the gate) and at the guards' fall (the technical), and the walk out sits between them. A passive player sees none of it: nothing is sent at the start, so the only clock that runs is the abduction.

### 3.4 The passive-loss clock

| t (s) | what | note |
|---|---|---|
| 0 | the start (8,44) is 36.2 tiles from `yard_gate`, out of every enemy's sight | nothing moves toward it |
| 150 | the motos spawn; at the corner by about 156 | the player is not there; no income to either side that matters |
| 230 | `kr4_they_are_moved` | the minder gets a `move` to `away_point` |
| ~263 to ~275 | both taken in `kr4_away` | 26.6 tiles at the paced 0.8 t/s is 33 s, plus halts |
| 300 | `bring_both_out` fails; the mission is **lost** (`defeatCause {objective}`) | the 720 s limit is never reached: 300 + 60 <= 720 |
| 720 | `time_limit_s` | `withdrawn` only for a mission that is neither won nor lost, which a primary deadline prevents |

The window between known-lost and lost is **25 to 37 s** (KR4-G2). It is a legibility cost, not a mission defect.

**Counterplay after 230 s.** Any ground soldier within 4 tiles of a captive frees him for good (he flees to the refuge); so does the escort dying, falling, or standing more than 6 tiles off. The escort's shortest route runs yard gate (23,13) -> (20,14) -> (17,12) -> (13,7) -> (9,4) -> (6,1): it reaches (13,7) at about 251 s and (9,4) at about 258 s. A squad needs 43 to 46 s from the start to get there, so it must leave by about **200 s**. A squad still in the lower souk at 230 s (about 25 to 30 tiles out) reaches either point a few seconds after the escort has passed it. The route passes the house team's house at 3.5 tiles.

**The passive control reads `defeat` with 0 `evacuated` events:** `passiveAcrossSeeds('khan_rafid_4_clearance', ..., 'defeat')`, no orders, 30 seeds, zone income to side 0 at 0. The `medic only` control does not apply (F-KR4-9). Two constructed controls are worth adding in the harness (M13): **parked**, one `inf_squad` sent to `corner_point` at t=0 and nothing after, which earns the zone's 32 a minute and must still lose at 300 s; and **one-click**, every ground unit attack-moved to `yard_gate` at t=0 and nothing after, which is not a passive control but the measure of how close the primary is to a single order (L-5 in the civilian-drama sheet). A one-click win is a finding, not a failure of this script.

### 3.5 Why `kr4_taken_walking` does not fire on the abduction

The escort and the captives leave the yard by the one gate (23,13) and turn **west** at row 14. The shortest routes to `away_point` never touch y >= 15 (checker, §8). The people's walk to the refuge crosses y 15 at x 22 to 23. `lane_head` is [21,15,5,2]: x 21 to 25, y 15 to 16. A captive being led along row 14 stands outside it. If a tie-break puts one there, the cue says "walking" and is a little early, not false.

### 3.6 Map requirements (`khan_rafid_4`)

The map is **MISSING**. Its grid is design §3.1, taken as drawn; I re-parsed it (§8). The structure census by the loader's rule is 15 houses, 2 apartments, 6 warehouses, 21 sheds, **36** wall tiles.

| name | kind | at | purpose | read by | status |
|---|---|---|---|---|---|
| `kr4_start` | marker | (8,44) | the start; also `map.player_start` | dressing | new |
| `extract_point` | marker | (18,42) | `civilians.refuge`; inside `kr4_extract` | civilians | new |
| `wounded_evac` | marker | (20,43) | side 0's evacuation point (a marker of exactly this name, `mission.ts:3057`): the `counts_rescued` path | the sim | new |
| `yard_gate` | marker | (23,14) | `commit` and wave `to` | triggers, waves | new |
| `corner_point` | marker | (29,24) | wave 1 `to`; the street's `withdraw_to` | wave, trigger | new |
| `away_point` | marker | (6,1) | the abduction's `to`, inside `kr4_away` | trigger | new |
| `north_road_e` | marker | (47,2) | wave 2 `from` | wave | new |
| `east_edge` | marker | **(45,38)**, not (47,38) | wave 1 `from` (F-KR4-1) | wave | new, **moved** |
| `lane_mid` | marker | (23,19) | the playtest's aim point | dressing | new |
| `street_behind` | marker | (32,2) | the free strike point the briefing names (*the north road*) | dressing, the plan's strike | new |
| `mortar_lot` | marker | (34,5) | the mortar crew's post; the briefing's second free point | dressing | new |
| `kr4_extract` | zone | [14,40,10,5] | `evacuate_before` target. 50 open, nothing built | objective | new |
| `souk_corner` | zone | [26,22,8,6] | `capture` target and income zone. 42 open of 48 | objective, income | new |
| `houses_n` | zone | [16,3,12,4] | flagged. 36 open | roe | new |
| `houses_w` | zone | [12,7,9,13] | flagged. 96 open. Holds the house team's house | roe | new |
| `houses_e` | zone | [27,7,7,12] | flagged. 67 open. Holds the east block **and the technical's route** | roe | new |
| `kr4_away` | zone | [3,0,8,2] | the abduction's exit. 16 open | trigger | new |
| `the_lane` | zone | [22,14,4,9] | cue trigger (E03). 36 open. **Not flagged** | trigger | new |
| `lane_head` | zone | [21,15,5,2] | cue trigger (E04). 10 open | trigger | **new in this script** |
| `block_yard` | zone | [21,11,5,3] | T-KR4b only. 7 open of 15 | twist | new |

**The block is in no flagged zone** (all nine tiles checked against the three rects); the east block **is** in `houses_e`, so its fall is 14 and its stray is 5.

**Visibility (README rule 10) was not measured.** The block is three storeys and hides ground up-screen (north-west); the shadow falls on `houses_n`'s lanes (x 18 to 24, y 4 to 8) and the east block's on the gap's north approach. The `behind` route runs south of the east block, on the camera's side of it; I did not measure that. Run `npx tsx tools/src/map_visibility.ts --draw=khan_rafid_4`; the design's own fallback is to move `houses_n` up a row before asking for an exemption. The test's map count moves from 39 to 40.

**Distinctness.** The design read 15.3% at most (gate 35%). I did not re-run it. No marker or zone affects it; only a symbol change would.

### 3.7 Twists

The design's six candidates are classified here, then two of mine. The recommendation is the smallest set that turns the plot without hiding a rule. Difficulty a twist adds is measured by `playtest`, never estimated.

| id | proposal | class | recommendation |
|---|---|---|---|
| **T-KR4e** *The lane is watched* | `kr4_lane_entered`: the first soldier in the lane hears Idit name the west house | **expressible today** (idiom). The design called it a gap; it is not | **adopt.** It costs no difficulty and makes the house team legible |
| **T-KR4b** *Upstairs heard* | `zone_entered block_yard` -> `commit east_block` -> `yard_gate` (fragment `kr4.twist_b`). One cell leaves a flagged apartment and meets the player in the gap | expressible today. The shipped precedent is a `withdraw_to` on a garrisoned group (Qasr Liwan IV row 4.03); a `commit` is an attack-move, so `walk_mission` confirms the cell leaves its apartment | **adopt.** Shepherding from the gate avoids it; walking into the yard pays for it; the label says so |
| **T-KR4f** *One strike, two jobs* | the technical's line crosses x=35 at y 7 to 12 (5.4 s at y 7); the mortar stands at (34.5,5.5). A strike centred near (35.0,6.5), called about 2.4 s after the wave spawns, catches both. No structure within 2.3 tiles, no flagged zone | expressible today, **timing only**. Narrow: the flow field's tie-break decides whether the technical passes (35,7) | adopt as a **plan**, not a rule. `playtest` M11 measures how often it works |
| T-KR4a *The door was relieved* | `minders` count 2 at (22.5,12.5): bodies (22.5,12.5) and (23.75,12.5). Killing the first leaves the lowest-id living one as leader | expressible today. The yard then holds 4 bodies in 6 tiles | HOLD: it makes the sniper's first kill not the last. Its sheet line (single death) is `engine` |
| T-KR4c *Moved at the first shot* | `group_fired minders` replaces the 230 s timer | expressible today; rests on **L-KR4-4(b)** | not recommended: brittle (design Option C) |
| T-KR4d *The street closes behind* | a wave on `take_out_the_guards`: `charge_squad` at `corner_point` | expressible today | **not recommended.** A vest (range 1.1, collateral 0.85) running 12 tiles into the lane lands among the walkers. It collides with E09's `say` on the same step |
| **T-KR4g** *The tube displaces* | `timer_s` 150 -> `commit mortar` -> a new marker `mortar_south` (31,13). The crew walks about 9 tiles at 0.6 (15 s) and then covers the lane and the corner (10 to 11 tiles) instead of the yard (fragment `kr4.twist_g`) | expressible today (the crew needs `group: "mortar"`, already declared) | HOLD: adopt only if `playtest` finds the walk too easy under the adopted set. It stacks on the 150 s wave |
| **T-KR4h** *Split clocks* | two civilian groups of one, two escorts, two abductions (190 s and 250 s); `bring_both_out` takes `group` as an array | expressible today | HOLD: the briefing says "a little before four minutes", so it needs a narrative delta and re-reads as a different mission |
| *A soldier is taken* | no mechanic lets the enemy load or lead a player unit (`start()` refuses a non-civilian captive) | **engine** | not proposed (D18) |

### 3.8 Capability gaps

Everything the mission needs is `live` or `live (idiom)`. Nothing below blocks it.

#### 3.8.1 The sheet's 14 `engine` lines, resolved

The sheet counts them: eight rows of its §2 (21 to 28), five ambient lines (A1 to A5) and one twist line (T-KR4a). Seven need a say-only trigger, seven a `SimEvent`.

| # | sheet line | needs | resolution | status |
|---|---|---|---|---|
| 1 | row 21, rocket team identified | `SimEvent contact`, level identified, by tag | **HOLD.** Beat 5 and row 28 already say where it is. If built: `on.kind: tag_identified` with a `tag` -- the same ask as Qasr Liwan IV's G-LS1. A pre-marked spawn may raise the event at tick 0 (observer -1): `world-walk` confirms before any line is bound | engine |
| 2 | row 22, mortar identified | the same | **HOLD**, the same ask | engine |
| 3 | row 23, the two are walking | a say-only trigger | **ADOPT**: E04, `group_in_zone kr4_taken lane_head`, `do: spawn` no units. One new zone, one new label (N-2), one text delta (N-3) | live (idiom) |
| 4 | row 24, boards the jeep | `SimEvent transport` with `loaded` and a side-2 entity | **HOLD.** A courtesy: the camp menu shows the jeep. If built: a `group`-scoped `group_loaded` | engine |
| 5 | row 25, one of the two falls | `SimEvent woundedDown`, side 2 | **HOLD, but the one worth building.** It is the only line that teaches `counts_rescued` ("the medic can still carry that one out, and it still counts"). A fallen person bleeds out in 60 s. If built: `on.kind: group_down` with a `group` | engine |
| 6 | row 26, they are loose | **no event exists** (release is state in `stepAbductions`) | **HOLD.** Row 9 already states the rule at 230 s | engine |
| 7 | row 27, the two are taken | the `removed` MissionEvent, side 2 | **HOLD.** The live chrome toast `taken (1)` (E12) is the same fact; the 300 s `say_on_fail` closes it | engine |
| 8 | row 28, first soldier in the lane | a say-only trigger | **ADOPT**: E03, `zone_entered the_lane` | live (idiom) |
| 9 | A1 souk corner | a say-only trigger | live (idiom). **HOLD:** a label per cue prints in a 4-line feed, and the budget is "a handful" (§3.2 already has five) | HOLD |
| 10 | A2 the yard | a say-only trigger | live (idiom). **HOLD**; T-KR4b's trigger can carry it if adopted | HOLD |
| 11 | A3 the east block | a say-only trigger | live (idiom). **HOLD** | HOLD |
| 12 | A4 the walled compound | a say-only trigger **and a new zone** | live (idiom) only with a zone the map lacks. **HOLD** | HOLD |
| 13 | A5 the north houses | a say-only trigger | live (idiom). **HOLD** | HOLD |
| 14 | T-KR4a door line | a single member's death | **HOLD** with T-KR4a (`SimEvent destroyed` over a group member) | engine |

Count: two adopted, five live and held, seven engine. The sheet's own count (7 say-only, 7 event) holds.

**What I would ask `sim-guard` for, in order, if anything:** (1) `do.kind: "none"` or an optional `do` when `say` is present -- retires the idiom (N-G5); (2) `on.kind: group_down` -- row 25; (3) `on.kind: tag_identified` -- rows 21 and 22, and Qasr Liwan IV's row 4.13. None blocks the mission.

#### 3.8.2 The full gap list

| id | gap | class | smallest proposal | owner | blocks |
|---|---|---|---|---|---|
| KR4-G1 | a civilian cannot be held inside a building | engine | a `shelter` building on a civilian placement. The fiction says second floor; the sim says yard, and the briefing already says so | `sim-guard` | no (fallback: the walled yard) |
| KR4-G2 | `evacuate_before` fails only at its deadline, even after the count is out of reach | engine | fail a group-scoped evacuation the tick `alive + evacuated < count` (a taken person has `alive` 0) | `sim-guard` | no (25 to 37 s of known-lost play) |
| KR4-G3 | the support dock needs a `resources` block | design rule | none. Observation, read in data: `qasr_liwan_1_recon.json` and `bir_tarsha_3_clearance.json` ship **no** `resources`, so their Conduct temptation (fire support) is unreachable in play | `mission-author`, the lead | no |
| KR4-G4 | does `abduct`'s `move` lift a garrisoned escort out | closed | the escort is ungarrisoned | -- | no |
| KR4-G5 | is a civilian aboard a moving carrier collected on entering the zone | measure | `collect` has no `carriedBy` test (read); whether a rider's position follows the carrier each tick is not. A fixture, M8 | `level-scripter` / `playtest` | the jeep's value only |
| KR4-G6 | does a pre-identified placement pay 8 | **closed: no** (`mission.ts:3290-3294`) | -- | -- | no |
| KR4-G7 | no say-only trigger | **closed as a blocker**: the idiom ships | `do.kind: "none"` (N-G5) | `sim-guard` | no |
| KR4-G8 | the distinctness gate refuses a variant | rule | new ground | the lead | no |
| N-G4 / G-LS3 | `casualties_pct` is global | schema + engine | a group-scoped form | `sim-guard` | no (E07 reads "what is left") |
| G-LS1 | no `tag_identified` | engine | as 3.8.1 (1) | `sim-guard` | no |

### 3.9 Measurements for `mission-author` and `playtest`

None of these was run. Each says what to run, what to read, and what makes it red.

| # | measure | how | pass | falsify by |
|---|---|---|---|---|
| **M1** | **visibility, 84%** | `npx tsx tools/src/map_visibility.ts --draw=khan_rafid_4`, then `tools/src/map_visibility.test.ts` (count 39 to 40) | >= 84% of fight tiles | move `houses_n` down a row and watch the number fall |
| **M2** | distinctness | `tools/src/map_distinctness.test.ts` | <= 35% (design: 15.3%) | copy `khan_rafid_3`'s rows into the map |
| **M3** | **E13 4.5-tile clearance** | `validate:data` (`authoredForceToGateFailures`) and `tools/src/validate_force_to_gate.test.ts` (the laid-out reading) | nearest start body to a captive: **35.5 tiles** (squad at (10.5,44.5) to (23.5,11.5)). No muster, no gate | place a `sniper_team` at (21.5,12.5) and expect red |
| **M4** | **E10 entity budget** | `validate:data` | **21** authored (starting_force 5, civilians 2, garrison 10, waves 4, triggers 0), limit 160. The test overlays every posture: `harder` makes the wave bodies 5; `easier` adds a 90 s relief of 2 | add 140 `militia_cell` and expect red at 161 |
| **M5** | spawn clearance | `walk_placements.ts` | 0 would throw. The wave `from` markers are checked at `start()` | put `east_edge` back at (47,38) and expect red (F-KR4-1) |
| **M6** | the pinned routes (§3.4, §3.3) | `walk_mission.ts khan_rafid_4_clearance 0 60 180` | within 1 tile of §3.4 | |
| **M7** | how early the two bolt | the 30-seed ladder: tick of the first `evacuated` per plan, and ticks of the first suppression > 0.3 on a captive | recorded | |
| **M8** | the jeep | a fixture: two civilians board a `jeep_shoded`, it drives into `kr4_extract`, `collect` counts 2 | 2 | |
| **M9** | the mortar trap | buy a `mortar_team` at t=0, attack-move it into the lower souk | crosses the ceiling. If not, ship narrative variant V-M4 (sheet §9) | |
| **M10** | the house strike | one strike at (20,18) | Conduct lost exactly **11** (5 + 6), mission not failed. The shed at (20,21) stays outside the 2.0-tile splash | move the shed to (20,19), 1.6 tiles from the house centre, and expect 13 |
| **M11** | the technical's route and T-KR4f | read the unit's tile at +3, +5.4 and +6 s after wave 2 | at x 35 within y 7 to 12 | |
| **M12** | Intel at the first `behind` spawn, on each plan | `playtest` plan printout | recorded; the sheet's beat 5 needs no change | |
| **M13** | **passive controls: defeat at 300 s, 0 `evacuated` events** | `passiveAcrossSeeds` no-orders on the 30 seeds, then the `parked` control, with the event-callback form (E11); read the one-click plan beside them | all `defeat`, `defeatCause {objective: bring_both_out}`; the zone income to side 0 is 0 for the no-orders control (`ZONE_PASSIVE_INCOME`); the taken at 263 to 275 s | start a squad within 4 tiles of (23.5,11.5) and expect the control to win |
| **M14** | **the 30-seed ladder** | `pnpm playtest` | plan wins with both out and Conduct lost <= 12; slowest win W <= **600 s** (`W + max(120, 0.2 W) <= 720`); design estimate 180 to 260 s | |
| M15 | `eliminate_hvt` is reachable | the plan kills both cells in cover 3 at 9 tiles inside 600 s | design §8.4 names the fix: a second `inf_squad`, never `tuning.ts` | |
| M16 | income | `income_census.test.ts`: `souk_corner` on a wheeled route at t=0 | pass | |
| M17 | `abduct` | `validate:data` reports 0 failures and 0 warnings; `walk_mission` shows the minder leaving the yard | | captives 7 tiles off, expect red |
| M18 | postures | run the plan under `easier` and `harder`; a count-1 row is not thinned to 0 | | |

---

## 4. Narrative cues I changed or added (`narrative-designer`)

| # | where | change | why |
|---|---|---|---|
| **N-1** | `kr4_lane_entered` | new label `The first of ours is in the lane` (32). It is always true | a cue-only trigger needs a label to print (`triggerLabelFailures`). The sheet had no label for row 28 |
| **N-2** | `kr4_taken_walking` | new label `The two are out of the yard` (27) | the same, for row 23 |
| **N-3** | row 23 text | "Thirty-one tiles" becomes "About thirty tiles"; the rest unchanged | the cue fires at the lane head, two tiles past the gate: 29.1 to the extract point |

---

## 5. Copy-ready fragments

Field names are the schema's. `at` values are tile centres. `name`, `briefing`, `briefing_sections`, `debrief`, `hostages_place`, `dispatch` (HOLD) and `aftermath` (HOLD) are the narrative sheet's, pasted whole, and are **not** reproduced here. Every block was assembled into one mission and schema-checked (§8).

**Top-level**

```json kr4.header
{
  "id": "khan_rafid_4_clearance",
  "town": "khan_rafid",
  "phase": "clearance",
  "target_minutes": 6,
  "time_limit_s": 720,
  "start_layout": "assembly",
  "start_front": "N",
  "hostages_place": "the upper souk",
  "map": {"file": "khan_rafid_4", "time_of_day": "night", "player_start": [8, 44]},
  "ledger": {
    "requires": ["roster.surviving_units", "intel.marked_positions"],
    "produces": ["roster.surviving_units", "roe.mission_ratings", "campaign.completed_missions", "campaign.mission_results", "civ.hostages_recovered", "intel.marked_positions"]
  }
}
```

**`starting_force`** (the breach team and the sniper team are on loan; no vehicle, no drone, no cannon; nothing at or above collateral 0.3)

```json kr4.starting_force
[
  {"unit": "inf_squad", "count": 2, "at": [8.5, 45.5], "from_ledger": true},
  {"unit": "breach_team", "count": 1, "at": [10.5, 44.5]},
  {"unit": "sniper_team", "count": 1, "at": [6.5, 44.5]},
  {"unit": "inf_medic_squad", "count": 1, "at": [8.5, 43.5]}
]
```

**`roe`** (no `fail_below`: the ceiling binds at a score of 88, so a floor beneath it could never fire first)

```json kr4.roe
{
  "enabled": true,
  "flagged_zones": ["houses_n", "houses_w", "houses_e"],
  "structure_penalty_mult": 1
}
```

**`resources`** and **`structures`**

```json kr4.resources
{
  "logistics_start": 250,
  "logistics_rate_per_min": 80,
  "intel_start": 210,
  "income_zones": [{"zone": "souk_corner", "rate_per_min": 32}]
}
```

```json kr4.structures
[
  {"type": "camp", "at": [4, 40], "size": [2, 2]}
]
```

**`civilians`** (two adults; no residents, L-KR4-5(a); bodies at (23.5,11.5) and (24.75,11.5), both in the yard)

```json kr4.civilians
{
  "refuge": "extract_point",
  "figures": "adults",
  "groups": [
    {"unit": "civilians", "count": 2, "at": [23.5, 11.5], "group": "kr4_taken"}
  ]
}
```

**`objectives`**

```json kr4.objectives
[
  {"id": "take_out_the_guards", "type": "eliminate_hvt", "primary": true, "target": "kr4_guard", "text": "Take out the guards on the second floor"},
  {"id": "bring_both_out", "type": "evacuate_before", "primary": true, "target": "kr4_extract", "count": 2, "seconds": 300, "hostages": true, "group": "kr4_taken", "counts_rescued": true, "text": "Bring the two taken out to the vehicles inside five minutes", "say": {"speaker": "idit", "text": "Two at the vehicles. The count from First Light moves by two tonight, and I write it down when the road is behind you."}, "say_on_fail": {"speaker": "idit", "text": "Five minutes, and the two are not at the vehicles. Wherever they are tonight, it is not with us."}},
  {"id": "keep_the_neighbours", "type": "no_collateral_above", "primary": true, "threshold": 12, "text": "Lose no more than 12 Conduct", "say_on_fail": {"speaker": "shai", "text": "That is past twelve. The second floor was never worth the street round it."}},
  {"id": "take_the_corner", "type": "capture", "primary": false, "target": "souk_corner", "seconds": 15, "text": "Take the souk corner and hold it for 15 seconds", "say": {"speaker": "net", "text": "Souk corner is ours. The stalls pay the brigade for as long as nobody else stands in it."}}
]
```

**`enemy.garrison`**

```json kr4.garrison
[
  {"unit": "militia_cell", "count": 2, "at": [23.5, 7.5], "stance": {"kind": "garrison", "building": [22, 8]}, "tag": "kr4_guard", "group": "block"},
  {"unit": "militia_cell", "count": 1, "at": [24.5, 12.5], "stance": {"kind": "hold_position"}, "group": "minders"},
  {"unit": "militia_cell", "count": 2, "at": [28.5, 24.5], "stance": {"kind": "hold_position"}, "group": "street"},
  {"unit": "rpg_team", "count": 1, "at": [31.5, 25.5], "stance": {"kind": "hold_position"}, "group": "street"},
  {"unit": "rpg_team", "count": 1, "at": [21.5, 18.5], "stance": {"kind": "garrison", "building": [19, 17]}, "tag": "kr_lane_west", "group": "lane_house"},
  {"unit": "mortar_crew", "count": 1, "at": [34.5, 5.5], "stance": {"kind": "hold_position"}, "tag": "kr_lane_east", "group": "mortar"},
  {"unit": "atgm_cell", "count": 1, "at": [40.5, 30.5], "stance": {"kind": "hold_position"}, "tag": "kr_watch", "group": "watch"},
  {"unit": "militia_cell", "count": 1, "at": [27.5, 11.5], "stance": {"kind": "garrison", "building": [28, 8]}, "group": "east_block"}
]
```

**`triggers`** (five; three act, two are cue-only through the idiom)

```json kr4.triggers
[
  {"id": "kr4_street_wakes", "label": "The second floor has opened fire", "on": {"kind": "group_fired", "group": "block"}, "do": {"kind": "commit", "group": "street", "to": "yard_gate"}, "say": {"speaker": "idit", "text": "The second floor is firing, and the street party heard it at the souk corner. Whatever is left of it is coming up the lane to the yard gate."}},
  {"id": "kr4_they_are_moved", "label": "The stair door has its order to move", "on": {"kind": "timer_s", "value": 230}, "do": {"kind": "abduct", "group": "minders", "captives": "kr4_taken", "to": "away_point", "zone": "kr4_away"}, "say": {"speaker": "idit", "text": "That is the hour he was given. If the two are still at the stair door and he is standing, he walks them north, and they break for any one of ours inside four tiles."}},
  {"id": "kr4_corner_holds", "label": "What is left of the street falls back", "on": {"kind": "casualties_pct", "value": 40}, "do": {"kind": "withdraw_to", "group": "street", "to": "corner_point"}, "say": {"speaker": "net", "text": "The street party is going back to the souk corner, what is left of it. The stalls pay whoever stands there."}},
  {"id": "kr4_lane_entered", "label": "The first of ours is in the lane", "on": {"kind": "zone_entered", "zone": "the_lane"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "You are in the lane. The house on its west side is the one I would not turn my back on."}},
  {"id": "kr4_taken_walking", "label": "The two are out of the yard", "on": {"kind": "group_in_zone", "group": "kr4_taken", "zone": "lane_head"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "They are out of the yard and walking. About thirty tiles to the vehicles, and the lane is the first nine of them."}}
]
```

**`enemy.waves`**

```json kr4.waves
[
  {"at_seconds": 150, "to": "corner_point", "units": [{"unit": "moto_rpg", "count": 2, "from": "east_edge", "group": "motos"}], "say": {"speaker": "idit", "text": "Two riders in from the east end of the south road, making for the souk corner. It pays whoever stands on it, and they have worked that out too."}},
  {"at_seconds": 0, "trigger": "take_out_the_guards", "to": "yard_gate", "units": [{"unit": "technical", "count": 1, "from": "north_road_e", "group": "behind"}, {"unit": "militia_cell", "count": 1, "from": "north_road_e", "group": "behind"}], "say": {"speaker": "shai", "text": "The second floor is quiet, and a technical with a cell is coming down the north road for the yard gate. A strike on that road costs nothing but the Intel."}}
]
```

**The map's `markers` and `zones`** (for `data/maps/khan_rafid_4.json`; the grid is design §3.1)

```json kr4.map_markers_zones
{
  "markers": {
    "kr4_start": [8, 44],
    "extract_point": [18, 42],
    "wounded_evac": [20, 43],
    "yard_gate": [23, 14],
    "lane_mid": [23, 19],
    "corner_point": [29, 24],
    "away_point": [6, 1],
    "north_road_e": [47, 2],
    "east_edge": [45, 38],
    "street_behind": [32, 2],
    "mortar_lot": [34, 5]
  },
  "zones": {
    "kr4_extract": [14, 40, 10, 5],
    "souk_corner": [26, 22, 8, 6],
    "houses_n": [16, 3, 12, 4],
    "houses_w": [12, 7, 9, 13],
    "houses_e": [27, 7, 7, 12],
    "block_yard": [21, 11, 5, 3],
    "the_lane": [22, 14, 4, 9],
    "lane_head": [21, 15, 5, 2],
    "kr4_away": [3, 0, 8, 2]
  }
}
```

**Candidate twist fragments** (not in the assembled mission; each is schema-valid)

```json kr4.twist_b
{"id": "kr4_upstairs_heard", "label": "The east block heard the yard", "on": {"kind": "zone_entered", "zone": "block_yard"}, "do": {"kind": "commit", "group": "east_block", "to": "yard_gate"}, "say": {"speaker": "idit", "text": "The east block heard you in the yard. One cell is coming down into the gap between the two blocks."}}
```

```json kr4.twist_g
{"id": "kr4_tube_displaces", "label": "The mortar is changing position", "on": {"kind": "timer_s", "value": 150}, "do": {"kind": "commit", "group": "mortar", "to": "mortar_south"}, "say": {"speaker": "idit", "text": "The tube on the north lot is displacing south. Its new line covers the lane and the souk corner."}}
```

`kr4.twist_g` needs one more marker, `mortar_south` (31,13), which the map block above does not carry.

---

## 6. If the lead takes another option

| option | what changes in this script |
|---|---|
| L-KR4-1(b)/(c), the ground is KR III's | every coordinate, zone and marker is void; the yard walls cannot be drawn on (c). Rewrite §3.6 and re-walk |
| L-KR4-2(b), three taken, count 2 | `civilians` count 3. Three bodies at x 23.5 + 1.25 each reach x 26.0, a tile past the east wall: two placements are needed (count 2 at (22.5,11.5), count 1 at (22.5,12.5)). `abduct` unchanged |
| L-KR4-2(c), count 3 unscoped, residents | drop `group` and `counts_rescued` from `bring_both_out`: **a resident then completes a hostage rescue** (design §0). Against |
| L-KR4-3(b), Intel only | `logistics_start` 0, no rate, no `income_zones`, no `structures`. Sheet beat 4 is false |
| L-KR4-3(c), no `resources` | drop `resources`, `structures`, the income zone. The dock is dead (KR4-G3). Sheet rows 7, 11, 14, 15 and 24 and beats 4 to 6 become false |
| L-KR4-4(b) | `kr4_they_are_moved` becomes `on: {kind: "group_fired", group: "minders"}` |
| L-KR4-4(c) | drop the trigger. The passive player still loses at 300 s |
| L-KR4-5(b), residents | one more civilian group and a scoped secondary `evacuate_before`; `bring_both_out` already takes an array |
| L-KR4-6(b)/(c) | `threshold` 11 / 10; sheet beat 6 and the `say_on_fail` change |
| L-KR4-7(b)/(c) | `intel_start` 250 / 100 |
| L-KR4-8(b) | drop `intel.marked_positions` from `produces` |

---

## 7. Order of work for `mission-author`

1. Author `data/maps/khan_rafid_4.json` from design §3.1 and the block in §5. Run M1, M2.
2. Assemble the fragments into `data/missions/khan_rafid_4_clearance.json`; paste the narrative sheet's `name`, `briefing`, `briefing_sections`, `debrief`, `hostages_place`; add the three labels' deltas (§4).
3. Append `khan_rafid_4_clearance` to the `khan_rafid` town in `data/campaign/world.json` (currently three). Bump `map_visibility.test.ts`'s count to 40.
4. `pnpm validate:data`; `walk_placements.ts`; `walk_mission.ts`. Then M3 to M6.
5. `playtest`: M7 to M18, in that order. A plan file `tools/src/backtest/plans/khan_rafid_4.ts` and the four passive controls.

---

## 8. Verification record

Run in this session; the worktree has no `node_modules`, so nothing here is `pnpm`.

**1. The grid.** Re-parsed from design §3.1 (48 rows of 48). Structure census by the loader's rule: houses 15, apartments 2, warehouses 6, sheds 21, walls 36. Zone open counts: `kr4_extract` 50/50, `souk_corner` 42/48, `houses_n` 36/48, `houses_w` 96/117, `houses_e` 67/84, `block_yard` 7/15, `the_lane` 36/36, `kr4_away` 16/16. Matches the design except the wall count.

**2. Routes and times** (Dijkstra, 8-connected, no corner cutting, diagonal 1.414; speeds from `data/units/`). start to `yard_gate` 36.2 tiles (40 s at 0.9; 80 s for the sniper at 0.45); start to `corner_point` 29.9; start to the extract point 10.8; a captive (23,11) to the extract point 33.1 (41 s on foot at 0.8, 11 s at 2.9); gate tile (23,13) to the extract point 31.1; `north_road_e` to `yard_gate` 29.6 (11.4 s at 2.6); the minder (24,12) to `away_point` 26.6 (33 s at 0.8); `east_edge` (45,38) to `corner_point` 21.8 (6.4 s at 3.4); street party to `yard_gate` 12.5 to 14.9 (13 to 17 s); camp exit to `yard_gate` 34.6 (11.9 s at 2.9). The design's 30, 31, 22, 24, 18 and 10 are step counts.

**3. Ranges and the strike table.** mortar to `yard_gate` 14.2, to the captives 12.5, to `lane_mid` 17.8; house team to the lane's centre 3.8 and to the gate 4.9; the Kornet to the corner 12.5. Structures within 2.5 tiles of a strike point: the house at 0.71 for (20,18); a shed at 2.24 for the corner's centre; **none** for (23.5,16.5), (23.5,18.5), (32.5,2.5) and the mortar lot. Matches design §3.6.

**4. Assembled and checked.** The blocks in §5 were extracted from this file and assembled into one mission (plus the narrative sheet's `name`, `briefing`, `briefing_sections` and `debrief`, and the markers and zones block as a map object over the design's grid), then run through:
- `jsonschema` (Draft 2020-12) against `data/schemas/mission.schema.json`;
- the repository's own `tools/validate_abduct.mjs`, `validate_entity_budget.mjs`, `validate_time_limit.mjs`, `validate_narrative.mjs` (`triggerLabelFailures`, `narrativeTextFailures`) and `validate_force_to_gate.mjs` (`authoredForceToGateFailures`), imported under bare Node 22 with the shipped `data/structures.json` and `data/units/`;
- a spawn-clearance and reference check written for this pass: bodies spread 1.25 tiles east per `k mod 3` and south per row of three; a garrison exempt; every unit id resolves under `data/units/`; every `to`, `from`, `zone` and `group` resolves to a marker, zone or placement; the refuge is inside its zone; `abduct`'s `to` is inside its exit zone; every garrison `building` is a structure and its unit can garrison; every flagged and income zone exists; a word screen over every player-facing string (the sheet's §0.3 list); and the 240, 72, 48 and 40 character ceilings; plus the briefing join.

**Result: every check green on the assembled mission** (0 schema errors; abduct 0 failures and 0 warnings; entity budget 21 of 160, split starting_force 5, civilians 2, garrison 10, waves 4, triggers 0; time limit 0; labels 0; text 0; force-to-gate 0). `kr4.twist_b` and `kr4.twist_g` are schema-valid and resolve against the map once `mortar_south` is added.

**Falsification, run, each turned red and was put back:**

| constructed fault | check | read |
|---|---|---|
| `east_edge` moved back to (47,38) | spawn clearance | `moto_rpg body 2 off map (48,38)` |
| invented key `delay_s` on a trigger | schema | `Additional properties are not allowed` |
| a label of 49 characters | schema | `is too long` |
| the word "hostages" in a `say` | word screen | `The hostages are in the lane.` |
| `abduct` `to` marker moved outside `kr4_away` | `validate_abduct` | `marker "away_point" is outside zone "kr4_away"` |
| the captives placed 7.1 tiles from the minder | `validate_abduct` | `past the 6-tile release: none would ever be held` |
| 140 more `militia_cell` | `validate_entity_budget` | `authors 161 entities, over the budget of 160` |
| `time_limit_s` 600 with target 6 | `validate_time_limit` | `under twice its target_minutes (720 s)` |
| `time_limit_s` 340 | `validate_time_limit` | `does not clear primary "bring_both_out"'s 300 s clock by 60 s` |
| a cue trigger with no label | `triggerLabelFailures` | `has no label` |
| a label ending in a full stop | `triggerLabelFailures` | `label ends in a full stop` |
| a `say` of 241 characters | `narrativeTextFailures` | `over the 240 limit` |
| a squad at (21.5,12.5), 2.24 tiles from a captive | `authoredForceToGateFailures` | `inside 4.5 (GH-1438 E13 b)` |
| an unknown marker, an undeclared group, a captive on the wall tile (25,11), a garrison stance on `moto_rpg`, a capture on an absent zone, a refuge outside its zone, a garrison `building` on open ground | reference check | each named |

**5. Not run, and why.** `pnpm validate:data` (it needs `node_modules`; four of its modules were run directly), `walk_placements.ts`, `walk_mission.ts`, `map_visibility.ts` and `map_distinctness.ts` (the map does not exist), `pnpm playtest` (the mission does not exist). The pressure curve, the Intel timeline and the interception window are arithmetic on lengths and speeds, **not simulation**.

**6. What the checks cannot see.** Whether detection identifies a unit in the second-floor window by its fire; whether a rider's position follows a moving carrier (M8); the flow field's actual tie-break for the technical's line (M11); how early suppression sends the people down the lane (M7); and whether the guards in cover 3 at 9 tiles can be cleared inside 600 s by the issued force (M15).
