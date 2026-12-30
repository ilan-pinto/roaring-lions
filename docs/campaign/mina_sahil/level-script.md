# Mina Sahil: Level Script

**Act IV · the return · the Marj Strip · Ashwar Front · *The Long Ground*, town 4 of 4 new, the campaign's last town. Four missions: I Held Ground, II The City Edge, III The Harbour, IV The Line (the escort until the hour, and the last mission of the campaign).**

**Date:** 2026-11-21 · **Author:** `level-scripter` · **Status:** proposal for `mission-author`. Nothing here was written into `data/`. The arc is approved (L-1 to L-16, 15 Nov 2026); the Mission Design Document (`design.md`) and the Narrative Trigger Sheet (`narrative.md`) are both **unsigned proposals**, so this script is written against the **recommended option of every open lead decision LD-1 to LD-12** (Option A *Give It Back*, `fail_after_losses` 1 on four, 6 of 8 hostages-flagged, the economy on II, the carrying locates, the quay families, no named villain, `until` before G-MS1, one base map and four variants, the D9 on loan, the hour at 330 s). A row that rests on a decision says so in its `cue` or `status` cell.

**Written against** the worktree on branch `claude/long-ground-designs` (`origin/dev` at `d82c073e1`). **Format model:** `bir_tarsha/level-script.md` and `qasr_liwan/level-script.md`.

**Read, in this order:** `CLAUDE.md`; `docs/campaign/README.md`; `docs/campaign/civilian-drama.md` (§1, §10.2 E1 to E15); `docs/campaign/the_long_ground/arc-outline.md`; `mina_sahil/design.md`; `mina_sahil/narrative.md`; `data/schemas/mission.schema.json`; `packages/sim/src/mission.ts`, `civilians.ts`, `corridor.ts`, `sim.ts` (the paths named in §0.2); the validators under `tools/validate_*.mjs`; `data/difficulty/postures.json` and `packages/data/src/overlays.ts`.

**Downstream.**
- `mission-author`: §3 to §6 are the mission bodies and the map requirements; §9 is the hand-off (including the narrative deltas it must not paste blind); §8 is what only a machine with the pnpm tools can measure.
- `narrative-designer`: §9.3, ten deltas. Five of them correct a line that the code makes false (the mortar beside the crowd, the observer's effect on the mortar, the D9 bait in III, the charge squad in IV's second probe, a ledger-dependent cue).
- `sim-guard`: §7, the gap report: six small `on.kind`s for cue lines, G-MS1/G-MS3 for IV, and `ground_only` in the schema. None blocks authoring.
- `playtest`: the asks at the end of each mission and §8.
- `content-validator`: one new refusal (two `hostages` objectives) and the breach-range audit (§1.2 F-MS-3).

---

## 0. How to read this script

### 0.1 Status vocabulary

| status | means |
|---|---|
| `live` | every field named in the row exists in `mission.schema.json` and the runtime acts on it today |
| `schema` | the runtime would act, the schema refuses the field |
| `engine` | neither: `sim-guard` work in `stepTriggers`, the runtime, or the schema **and** the runtime |

A row marked **optional** is a twist or an ambient line: it is in the copy-ready fragments under its own block so `mission-author` can leave it out without touching the core. `HOLD` means the row is live but waits on a decision that is not this script's (a twist `playtest` has not read, a label `narrative-designer` has not approved).

### 0.2 What I checked against the code (not recalled)

Line numbers are `packages/sim/src` unless a path is given; all read this session.

| # | claim | what the code says | consequence here |
|---|---|---|---|
| 1 | the brief says `enemy.garrisons` | the schema key is **`enemy.garrison`**, singular (`mission.schema.json:632`) | fragments use `garrison` |
| 2 | six conditions, six actions | six `on.kind` (`first_contact casualties_pct timer_s zone_entered group_in_zone group_fired`) and seven `do.kind`, the extra one `abduct` (GH-1438 E8) (`mission.schema.json:731-808`) | this town uses `timer_s zone_entered group_in_zone group_fired casualties_pct` and `commit withdraw_to spawn remove`; it uses no `abduct` and no `fires_on_civilians` |
| 3 | "a trigger needs a `do`; no say-only trigger" (narrative §0.1 and §6) | **a say-only trigger ships**: `bir_tarsha_5_subterranean` `bt5_chamber_reached` is `{zone_entered, do: {kind: "spawn"}}` with no `units`; the runtime does `for (const p of t.do.units ?? [])` (`mission.ts:4983`) | every "say-only" row below is **live** with `SAYONLY = {"kind": "spawn"}`. A cosmetic `do.kind: "none"` is nice-to-have, not needed |
| 4 | order inside a step | `stepRoe`, `stepWorks`, `stepCivilians`, `stepPatrols`, **`stepTriggers`**, `stepAbductions`, **`stepWaves`**, **`stepObjectives`** (three passes), **`checkEnd`** (`mission.ts:3373-3389`) | on a tick a mission is won, the triggers on that tick fire first and the objectives complete after, so every `timer_s` trigger due at 330 s fires on the win tick and no later one does (§2.1) |
| 5 | `commit` and `withdraw_to` | `commit` is an attack-move with **`sweep: true`** (it goes on to hunt what its side remembers); `withdraw_to` is a plain `move`; both skip the dead and the buried, drop a patrol, and take an optional `do.zone` (`mission.ts:4930-4966`) | a probe sent to a marker does not stop there: it follows what it has seen (§6) |
| 6 | `remove` | takes the living members of a group, optionally only those standing in `do.zone`; **a player unit is removable too**, and the escort counts `alive === 0` as lost (`mission.ts:5009-5045`, `5335`) | the strict-hour variant in IV (§6.5) is expressible today |
| 7 | waves | `from` is a marker and is required; each unit row spawns `count` bodies spread 1.25 tiles east and south of the marker; the wave is skipped whole when the sim is out of capacity; `assertGroundClear` throws at spawn on a blocked tile (`mission.ts:3857-3879`, `4183-4187`, `5165-5207`) | every wave marker is checked on its grid (§10) |
| 8 | `locate` | completes only when **every** body of the tag has been identified (`mission.ts:5363-5367`); the tag enters `marked_positions` on the **first** identified member (`3311-3315`); a pre-marked side-1 spawn is identified at tick 0, **forfeits its `ambush`** and otherwise stands as a plain unit (`4293-4335`) | I's edge watch needs both houses inside one sweep (F-MS-7); IV's last cell wakes when III marked it (F-MS-8) |
| 9 | garrisoned units | stay detectable (`sim.ts:7770-7776`, the comment); a drone sweep reveals within **7.7 tiles** (`tuning.ts:364`, `SWEEP_RADIUS_SQ` 60) | resolves F-12 of the Bir Tarsha script for this town: measured in §10 |
| 10 | who the mortar fires on | an indirect weapon (`isIndirect`, `sim.ts:551-560`) needs **only its side's identification** of the target: `contact[side * capacity + target] >= IDENTIFIED_AT` (`sim.ts:8260`) and no line of sight | G-MS6 resolved: the observer is *an* eye of the mortar, never the only one (F-MS-9) |
| 11 | smoke | a smoke round **is not a strike**: no `strike` event, no damage, `layScreen` only (`sim.ts:9393-9398`); the ROE bill reads `strike` and `nearMiss`, never `smokeLaid` (`mission.ts:4434-4519`) | G-MS7 resolved: smoke costs Intel (100) and no Conduct |
| 12 | a structure's sensor | `sensorObservations` feeds the same contact arrays as a unit, with the observer recorded as **-1** (`sim.ts:8139-8169`); an identification with `observer -1` pays no Intel (`mission.ts:3294`) | G-MS5 resolved: it identifies for `locate` and marks; sight 10 tiles, line of sight at ground level |
| 13 | a carried civilian | `stepTransport` pins a passenger to the carrier's tile every tick (`sim.ts:11125-11126`); `CivilianFlight.collect` has **no `carriedBy` test** (`civilians.ts:276-303`); a civilian boards the **first** player unit in id order with a free seat inside 4 tiles (`civilians.ts:239-256`) | G-MS4 resolved: a carried resident is counted when the carrier stands in the zone |
| 14 | the shepherd and fear | a living player ground unit within 4 tiles walks a civilian out; suppression above 0.3 does too; a civilian who has been ordered and stopped outside the zone is re-ordered (`civilians.ts:27-33`, `157-261`); the zone read is the first *active* `evacuate_before`'s (`mission.ts:4569-4571`) | every `evacuate_before` in one mission shares one zone here (II: `cut_refuge`; IV: `line_refuge`) |
| 15 | the Conduct bill | only side 0's **ordnance** (`collateralRisk >= 0.3`) that lands as a `nearMiss` inside a flagged zone bills `flagged_structure_penalty`, **once per zone per 200 ticks (10 s)**; a structure destroyed outside a raze set bills its `roe_penalty`; a hit on its target raises no `nearMiss` (`mission.ts:4398-4449`, `886`; `sim.ts:9664-9676`) | billed: `mbt_lavi` gun 0.55, `ifv_namer` cannon 0.35, `mortar_team` 0.7, `at_team` 0.3, `demo_squad` charges 0.6. **Not billed:** rifles 0.1, the sniper 0.05, the Lavi coax 0.2 |
| 16 | the breach rule | a side-1 unit that **stands still with no target** cuts any structure within 2.5 tiles that is not its own side's, not garrisonable and not protected: garden wall, hesco, sandbag, T-wall (`sim.ts:8450-8510`, `structures.ts:523-525`) | F-MS-3: it opened II's garden wall in a passive run; placements are kept 3 tiles clear |
| 17 | the dozer's automatic branch | a *stationary* `dozer_d9` or `demo_squad` with `placed === null` levels the nearest structure within **2 tiles** that is not `low_profile`, not protected (`roe_penalty` < 20) and not its own side's, in `demolition_time_s` 2.0 (`sim.ts:12316-12342`) | I's bait is real; III's is elsewhere (F-MS-6) |
| 18 | the supply line | the convoy follows the road from `supply_entry`; an uncontested enemy ground unit within **2 tiles** of the route cuts it; uncontested means no side-0 ground unit within **6 tiles** (`corridor.ts:92-150`, `282-325`; `tuning.ts:504-511`) | I's `east_rally` moved (F-MS-1) |
| 19 | `hold_for` and `capture` | both count aircraft; `ground_only` exists in the runtime for `capture` only and is **not in the schema** (`mission.ts:290`, `5380`, `5387-5394`) | I fields no `recon_drone` (F-MS-2) |
| 20 | start layouts | `assembly` re-lays each cluster of bodies within 6 tiles of each other; `authored` keeps every `at` (`start-layout.ts:20`; `mission.ts:3891-3910`) | I to III are `assembly` facing W; **IV must be `authored`** |
| 21 | postures | Easier: waves x 3/4 and +30 s, a relief `inf_squad` + `inf_medic_squad` **at `map.player_start`** at 90 s, limit x 5/4, carries dropped; Harder: waves x 5/4 and -15 s (`data/difficulty/postures.json`; `overlays.ts:166-174`) | `player_start` is pinned per mission (§2.2) |
| 22 | the hostages ledger | the key is written as the **sum of the `count` of every completed `hostages` objective** (`mission.ts:5583-5585`); `world.taken` is 24 (`data/campaign/world.json`) and the board reads `taken - recovered` (`campaign.ts:608-615`) | G-MS3 / D-MS-N2 (§1.1) |
| 23 | the escort | evaluated each tick, never latched; failure wins a tie; `until` may name primaries only (never a ceiling, an escort or a secondary) (`mission.ts:5321-5347`; `tools/validate_objectives.mjs`) | IV's objective list stands as the design has it |
| 24 | time and Intel | `survive_until` completes at tick >= seconds x 20 (`mission.ts:5370`); a smoke call costs 100 and a sweep 150, and needs a living surface caller (`mission.ts:904-909`, `2051-2055`) | III's Intel: 100 + 40 = 140 is 10 short of a sweep (F-MS-17) |

### 0.3 What I ran, and what that proves

`pnpm` cannot run here (no `node_modules` in the worktree). I did **not** use it. Everything below ran from the scratchpad, read the worktree's own files by absolute path, and wrote nothing under `data/` or the repository.

1. **The four maps** were extracted from `design.md` §3 by script (base grid and the variant rows), so the grids are the design's bytes; the one reading call is IV's `(25,39)`, which stays `=` as the design says (34 `T`, not 35).
2. **Four scratch missions** (and their maps) were assembled from the fragments in §3 to §6 and validated: against `mission.schema.json` and `map.schema.json` with a JSON-Schema 2020-12 validator, and with the repository's own pure validators imported by path (`validate_narrative`, `validate_entity_budget`, `validate_time_limit`, `validate_income`, `validate_trigger_zone`, `validate_muster`, `validate_force_to_gate`, `validate_objectives`, `validate_civ_fire`) plus a marker/zone/group/tag cross-check of my own. **Result:** the only schema failure is `town: "mina_sahil"` not being in the enum (G-10, one per mission); every validator returns 0 failures.
3. **The real `MissionRuntime` started all four** (16 loads: base and with-twists, with and without a ledger), through a script that mirrors `tools/src/walk_world.ts` and `mission-harness.ts` (it cannot import them: they import `@lions/data`, which is not linked in this worktree). That one start proves every unit id, marker, zone, garrison building, civilian group, escort tag and `until` resolves, and that every spawn is on clear ground.
4. **Passive controls, 30 seeds each, no orders:** I loses on `raze_line` at 390 s (30/30), II on `residents_south` at 330 s (30/30), III on `clear_quay` at 360 s (30/30), IV on `the_terms` (21/30) or `back_behind` (9/30) between 161 s and 274 s. **Zero `evacuated` events and zero civilians removed in all 120 runs.**
5. **Two crude scripted plans** (not the `playtest` ladder): II (a-move to the junction, three shepherds), 8 to 11 of 12 seeds won, 16 to 19 of 30 residents across, Conduct down to 49; IV (heavy units parked east of x = 44, rifles and the sniper on the wall, one squad at the north crossing), 11 to 13 of 20 won. They prove the missions are neither unwinnable nor trivially won. They prove **nothing** about the 30-seed bar; I and III have only the load and passive evidence.
6. **Every check was made to go red** (§10): 13 validator faults, 8 runtime faults, 2 faults against my own clearance checker, and the passive control itself, which went red on a real fault in my first draft (II's barricade crew ate the garden wall and four residents counted themselves in per run).

**What I could not run:** `pnpm validate:data` (it needs the town in the enum and in `world.json`), `walk_placements.ts`, `walk_mission.ts`, `map_visibility.test.ts` (it reads GLBs through `@gltf-transform`, absent here), the doctrine test, and `pnpm playtest`. They are `mission-author`'s and `playtest`'s, and §8 lists each with what I measured in their place.


---

## 1. Resolutions

### 1.1 The designer's gaps G-MS1 to G-MS8, resolved

| id | the question | verdict | evidence | the fallback that runs today | owner |
|---|---|---|---|---|---|
| **G-MS1** | `escort` has no deadline: it cannot fail a unit still forward at a given second | **needs schema + engine** for the clean form (`seconds` on `escort`, fail the tick it passes with the escort incomplete; stateless, like the rest of the type) | `mission.ts:5321-5347`: the verdict is `lost >= limit` or `complete`; nothing reads a clock | **A** (the design's, shipped in the fragments): `until: [the_hour, bring_them_in]` plus `time_limit_s` 720; a unit still forward after 330 s is not lost, only late, and the cells have fallen back. **B** (expressible today, a tone decision for the lead, §6.5): a silent `remove` of `forward_force` with `do.zone: west_of_line` at 330 s makes "behind the Line by the hour" strict; the feed prints "<unit> taken" for each | `sim-guard` |
| **G-MS2** | no objective that fails on *leaving* a zone (the dual of an escort), for the posts that must stand until the second group crosses | **needs engine** | no objective type reads "left the zone"; `hold_for` only accrues | none. The design's T1 for IV is **not scripted**; the briefing must not promise it | `sim-guard` |
| **G-MS3** | a completed `hostages` objective writes its `count`, not the number who came; every such objective's count is summed | **needs engine** (small) | `mission.ts:5583-5585`: `recoveredHere += o.def.count`; the board reads `world.taken - recovered`, `world.taken` is 24 today and this town adds 8 | one flagged primary, count 6, `every_one` unflagged: the board says "Six" and "2 still out" even when all eight walked in (D-MS-N2). Proposal: write `evacuatedFor(group)` at the end instead of `count`, and take the **max** over flagged objectives, so both may carry the flag; `content-validator` meanwhile refuses two flagged objectives. A today-honest alternative that changes the design: four pair-groups of two, three flagged primaries and one flagged secondary, each count 2 (ledger 6 or 8); not recommended, it makes four objectives out of two | `sim-guard`, `content-validator` |
| **G-MS4** | UNREAD: is a carried civilian counted when the carrier stands in the refuge zone? | **expressible today: yes** | a passenger's position is the carrier's every tick (`sim.ts:11125-11126`); `collect` has no `carriedBy` test (`civilians.ts:276-303`) | the `apc_eitan` (2 seats) is a legitimate plan in II; a civilian boards the first player unit in id order with a seat inside 4 tiles, not the nearest | measure: `walk_mission` |
| **G-MS5** | UNREAD: does a structure's sensor identify for `locate`? | **expressible today: yes, with limits** | `sim.ts:8139-8169` feeds the contact arrays, `bestObserver` -1; `mission.ts:3294` pays no Intel for it. Sight 10 tiles, ground level, line of sight | the intel centre identifies for `locate` and marks, but **cannot see the harbour mouth from anywhere on the square or the north quay** (nearest 12.5 tiles from (10,12), through warehouses). The drone at (14,3) found the last cell 6/6 in 32 s and the sniper at (12,4) 6/6 in 78 s; a drone at (9,6) and no search found it 0/6 (§10). The centre's value is the north quay | none |
| **G-MS6** | UNREAD: does the mortar fire on what only another unit saw? | **expressible today: yes** | `sim.ts:8260`, `551-560`: indirect fire needs the side's identification only | the lines stand. **But "his eyes" is a part, not the whole**: every enemy body that sees a KDF unit identifies it for the mortar, so killing the observer does not silence the mortar (F-MS-9). Two II lines need the sheet's own §9.1 fallback | `narrative-designer` |
| **G-MS7** | UNREAD: does a smoke call count as ordnance in a flagged zone? | **expressible today: no, it is free** | `sim.ts:9393-9398`: a smoke round raises `smokeLaid`, never `strike` or `nearMiss`; `SUPPORT_COST.smoke_screen` 100; three rounds, 4 s delay, 2 s apart, radius 3, scatter 1.5 | IV's briefing may say smoke costs Intel and nothing else. Whether a disc blocks a probe's sight across a crossing is a `playtest` measurement (one disc is 255 against a blocking 320; a ray through two overlapping tiles blocks) | `playtest` |
| **G-MS8** | no trigger reads an objective's progress or the supply corridor | **needs engine** (small, cue lines only) | `MissionEvent` already carries `corridor` and `objective` events; `stepTriggers` reads neither | I's T2/T3 and the supply-cut line stay `engine`; the closest live cue is `group_in_zone` on W1 beside the road, which is true only if the line is hedged (§1.3 row 1) | `sim-guard` |

### 1.2 What I found by reading and running (F-MS-1 to F-MS-19)

Each finding names the design or sheet statement it corrects, what I did in the fragments, and what is left. Where the design and this script disagree, **this script is what `mission-author` builds from** (§9.0).

| # | finding | evidence | what I did |
|---|---|---|---|
| **F-MS-1** | **I's convoy is not cut by W1 at `east_rally` (40,9).** The route is the road: row 3 west to x = 33, down x = 33, along row 29 (52 tiles from `supply_entry` (47,3)). (40,9) is **6.0** tiles from it; the cut needs 2 | `corridor.ts:92-150`, 308-324; computed on the grid | `east_rally` moved to **(34,8)**, inside `held_east`, 1.0 tile from the road. W1 now cuts the line whenever no KDF ground unit is within 6 tiles of it, which is the design's sentence "while it stands beside that road" |
| **F-MS-2** | **`recon_drone` cannot be in I's force.** `hold_for` counts aircraft and `contestedIn` ignores `ground_only`; a drone parked in a corner of a quarter holds it for 240 s | `mission.ts:5387-5394`; schema has no `ground_only` (G-LS1) | none fielded in I (the Bir Tarsha II precedent). The sweep is the **call** (150 Intel), not the unit. II and III keep the drone: their zones are `capture`s the garrison contests |
| **F-MS-3** | **A side-1 unit that stands idle within 2.5 tiles of a neutral wall cuts it.** My first draft's two barricade cells at (17.5,37.5) ate the garden wall in 263 s and 269 s; four residents per run then fled to the refuge by fear and counted themselves in (120 `evacuated` in 30 passive runs). III's `atgm_cell` at (8.5,37.5) shot through the hesco and three garden-wall tiles in 101 s | the `selectBreachTarget` rule, `sim.ts:8450-8510`; the passive harness went red, then green | every idle enemy placement and every arrival marker is now >= 3 tiles from `=`, `H`, `g`, `T`, `f` (audit in §10). Remaining: garrisoned cells in I's F positions sit 2.0 to 2.5 from berms and did not breach in 390 s; `playtest` re-reads IV's wall under the escort plan |
| **F-MS-4** | **The barricade is a detour, not a stall.** The flow field routes round a blocked gap: with it standing, muster_mid, muster_ring and muster_west walk 24.5, 31.1 and 30.1 tiles to the refuge; with it down 16.2, 8.8 and 12.4. Row 39 is open from x = 33 east | BFS on the II grid | the design's "stalls behind it" and the sheet's T4 pair 1 ("stopped at the barricade") are false and **struck**; pair 2 ("the road is open") is live as `ms2_ring_through` on the barricade's own footprint. The barricade lengthens **all three** walks by 8 to 22 tiles (10 to 28 s at 0.8) |
| **F-MS-5** | **II's primary does not need the barricade down.** res_mid 12 + res_west 9 = 21 residents reach the refuge without touching it; 16 is the primary, 24 the secondary (needs the ring group, 29 to 31 tiles, 39 s) | F-MS-4 | no change; `playtest` asks whether the barricade is ever worth the time |
| **F-MS-6** | **III's D9 bait is not where the sheet puts it.** The dozer's shortest wheeled road from `ms_start` to the works to the works marker (9,35) is **25.6** tiles and never touches the square or the fish-market sheds (4-5,18-19); through the square's centre it is 33.7 and by the coast road 39.6, +14.0 not "four". The short road passes the house block at x 20-24, rows 24-25 and 31-32 (roe 6 each, **not flagged** in III) and the customs house (roe 3) | `path.py` on the III grid | the ROE flag stays as the design has it. The briefing's beats 5 and 6 need new text (§9.3 N-MS-5) |
| **F-MS-7** | **One sweep cannot find both of I's edge-watch cells.** The houses (20,9) and (23,24) are 15 tiles apart, the sweep reaches 7.7, and `locate` needs both identified (a single identification still marks the tag). 4/4 sweeps on (20,9) or on (23,24) left the secondary open | `mission.ts:5363-5367`; run | the watch is in the houses **(20,21) and (23,24)**, 4.2 apart; a sweep at (22.5,23.5) completes `edge_watch` 4/4 |
| **F-MS-8** | **IV's last cell, as the design places it, makes the carry perverse.** At (22.5,20.5) with `hold_position` in III and `ambush` in IV: marking it in III turned IV from 15 of 16 won to **3 of 16**, because the awake Kornet covers the Lavi's start (8.5 tiles). A marked cell at (23.5,26.5) breached the T-wall from tick 4 and fired the `group_fired` cue at 0.2 s. `group_fired` counts a shot at a structure | scan (§10, 20 seeds, one crude plan); `mission.ts:4877-4884` | the cell is `ambush` 5 in III **and** IV (a `hold_position` Kornet fires on anything inside 14 tiles that its side has seen), at **(22.0,26.5) and (21.0,27.5)** in IV: 3.0 and 4.0 tiles from the T-wall, 17.3 from the sniper's start. Marked 13/20, unmarked 11/20 under the same plan. The sign is `playtest`'s to re-read on its ladder (README: never flag a carry on hope) |
| **F-MS-9** | **The observer is not the mortar's only eye** (G-MS6): the barricade cells at 3 tiles, the ring cells and the ambushers all identify KDF units for it | `sim.ts:8260` | II's two `the_observer` lines take the sheet's §9.1 fallback (§9.3 N-MS-4); I's "its eyes" stays as "two of its eyes" |
| **F-MS-10** | **The design's A-IV-3 contradicts its own P2.** A-IV-3: no enemy weapon with splash in IV; P2 was `charge_squad` (`vest`, splash 1.6, a kamikaze) | `data/units/enemy/charge_squad.json` | P2 is **four `militia_cell`**. The IV roster is rifles, `rpg7` and Kornet: none has splash, and none can target a civilian (`engageable` refuses side 2 without `fires_on_civilians`, which IV does not set). The line "a charge squad with them" goes (N-MS-6) |
| **F-MS-11** | **No player can silence a heavy unit.** There is no hold-fire order; the Lavi, the Namer, the `mortar_team` and the `at_team` fire at anything identified, and a miss in `beyond_line` bills 3 per 10 s. The passive control loses on `the_terms` in 21 of 30 seeds (161 to 274 s); a plan that parks every ordnance carrier east of x = 44 and holds the wall with rifles and the sniper has Conduct 97 | passive and plan runs | no data change. The briefing's beat 6 ("answer nothing into the houses") is right; it should add **where** the heavy units go. This is IV's real puzzle and `playtest`'s main ask |
| **F-MS-12** | **The forward four are home in 10 to 21 s** if sent at once (Lavi 10.8 tiles, squads 16.1 and 18.7, Namer 17.2 to the south crossing). The difficulty of the withdrawal is not distance but what follows: the probes sweep after the units they have seen | BFS | no change; `playtest` reads whether an immediate retreat trivialises the first minute (§6.6) |
| **F-MS-13** | **The clean win ends on the hour tick.** At tick 6600 the `timer_s` 330 trigger fires, then `the_hour`, `bring_them_in`, `back_behind` and `the_terms` complete, then the mission ends. A trigger at 331 s never fires on a win; the line "Hold your fire on everything west of the Line" is overwritten on the bar by `back_behind`'s own `say` the same tick | `mission.ts:3373-3389`; strict-hour run | stagger the other three withdrawals 331/332/333 (D-MS-N1 resolved at no cost: they only matter to a late run) and move the order to a **300 s countdown** (N-MS-8) |
| **F-MS-14** | **`take_ring` cannot complete while the observer lives.** He stands inside the ring-road zone (the customs house tile (16,31) is in it) and a garrisoned body contests ground within 6 tiles of any KDF unit there | `mission.ts:4613-4649`; the contest radius is `tuning.ts:504` | no change; the "observer first or the junction first" choice is really "kill him, or drive him off at 4 deaths" |
| **F-MS-15** | **II's mortar at (8.5,24.5) reaches the west crowd and the junction only.** muster_ring is 18.4 and muster_mid 23.3 away (range 16); the crossing's nearest corner 15.4 | distances | moved to **(11.5,25.5)**: muster_west 12.0, muster_ring 15.6, the crossing's west corner 13.3 (far corner 18.7), junction 8.1, res_west start 5.8 (minimum range 4); muster_mid 20.2 stays out |
| **F-MS-16** | **III's Intel falls 10 short of a sweep:** `intel_start` 100 + 40 for the square = 140 against 150 | `mission.ts:904-909`, `tuning.ts` 458/474 | none; two identifications (8 each) close it, or the drone unit flies. Said in the director notes so `playtest` does not read it as a defect |
| **F-MS-17** | **II/III `capture` can be held by a drone** (F-MS-2), but the garrison contests the zone until it is cleared, so it is not a shortcut | `mission.ts:4613-4649` | measured by a drone-camp probe (§8) |
| **F-MS-18** | **Duplicate clocks.** IV has three 330 s countdowns (`the_hour`, `bring_them_in`, `every_one`); II two | `clock` is app-read | `clock: false` on `bring_them_in`, `every_one` and II's `most_of_them`, so the strip shows the hour |
| **F-MS-19** | **Easier's relief spawns at `map.player_start`**, which must be clear of every muster and body by 4.5 tiles and of the Line | `overlays.ts:166-174` | `player_start` pinned: I (44,22), II (44,22), III (28,22), IV (31,19) |

### 1.3 The narrative sheet's 21 `engine` lines, resolved

The sheet marks 21 lines `engine`: I 4, II 3, III 3, IV 5, §6 six. **Twelve are live today**, nine need one of six small `on.kind`s. None of the nine blocks a mission: each is a cue line, and where the HUD already prints the fact (a `works` notice, a `roe` deduction notice, a `corridor` event) the line is optional.

| # | where | the sheet's row | verdict | how, or the smallest proposal |
|---|---|---|---|---|
| 1 | I | supply corridor cut | **engine**: `on.kind: "corridor_cut"` | the app already prints the `corridor` event. A live approximation, hedged: `group_in_zone` on group `w1` with a zone round the road at (34,8), line "The first push is on the convoy's road. If nothing of ours stands near it, the camp is on half pay." Not in the fragments |
| 2 | I | `identified` on the mortar | **live, rebound** | `group_fired` on `mortar` (it speaks when it first fires, which is when the player learns of it); `ms1_mortar_opens`. The true "identified" form is `group_identified` (engine, below) |
| 3 | I | an outpost completes | **engine**: `on.kind: "work_complete"` | the `works` MissionEvent has `phase: "complete"` and the HUD prints it; drop the line unless the trigger lands |
| 4 | I | the D9 levels a house with no order | **engine**: `on.kind: "structure_destroyed"` (with a `zone`) | the `roe` notice already prints "House destroyed -6"; optional line |
| 5 | II | the mortar fires beside a crowd | **live, hedged** | `group_fired` on `mortar`: "That is their mortar. Fewer of ours beside the crowd, fewer rounds." (N-MS-3) |
| 6 | II | a resident is down | **engine**: `on.kind: "civilian_down"` | the `woundedDown` SimEvent with side 2; the `down` pose is the player's cue today |
| 7 | II | the barricade falls | **live, rebound; exact form engine** | `group_in_zone` of `res_ring` on `ring_gap` (the barricade's own four tiles) fires when the crowd walks *through* the breach: `ms2_ring_through`. The destruction itself needs `structure_destroyed` |
| 8 | III | the intel centre completes | **engine**: `work_complete` | as 3; and G-MS5: the centre does not reach the harbour mouth |
| 9 | III | the D9 levels a fish-market shed | **engine**: `structure_destroyed` | and the premise is false (F-MS-6): the sheds are not on the dozer's road; the line goes unless the lane houses replace it |
| 10 | III | `identified` on the square's mortar | **live, rebound** | `group_fired` on `mortar`: `ms3_mortar_opens` |
| 11, 12 | IV | `group_fired(last_cell)`: label and line | **live** | `group_fired` + `SAYONLY`: `ms4_cell_opens`. The sheet's objection ("every `do` on `last_cell` changes its stance") is answered by the say-only idiom (§0.2 row 3). Second sentence struck (N-MS-7) |
| 13 | IV | a unit stands over the north crossing | **live** | `zone_entered north_crossing` + `SAYONLY`: `ms4_north_cue` (fired at 19 s in the plan run) |
| 14 | IV | a smoke screen is called | **engine**: `on.kind: "support_called"` | the line is true (G-MS7); the app prints the `smokeLaid` effect |
| 15 | IV | a heavy round lands in `beyond_line` | **engine**: `on.kind: "conduct_lost"` | the `roe` event is the data; the ceiling's `say_on_fail` covers the failure |
| 16 to 21 | §6 | the six ambient lines | **live** | `zone_entered` + `SAYONLY` each: `ms1_lore_tower`, `ms2_lore_cut`, `ms2_lore_customs`, `ms3_lore_fish`, `ms3_lore_quay`, `ms4_lore_crossing`. **Labels are proposals** (`validate:data` requires one; the sheet gave none) |

The six `on.kind`s, one ticket for `sim-guard`, each a `stepTriggers` branch over a `MissionEvent` or `SimEvent` that already exists: `corridor_cut`, `work_complete`, `structure_destroyed` (`zone`), `civilian_down` (`group`), `support_called`, `conduct_lost` (`value`); plus `group_identified` if the lead wants the exact "identified" reading. **Smallest and local; none reads state that is not already there.**

### 1.4 Where the three documents and the code disagree (the short list)

1. Design A-IV-3 forbids splash, design P2 fields a kamikaze (F-MS-10).
2. Design/sheet III: the D9's short road crosses the square past the fish market. It does not (F-MS-6).
3. Design II: the ring crowd "stalls" at the barricade; the sheet binds two lines to it. The crowd walks round (F-MS-4).
4. Design I: one drone sweep finds the watch. Not with the houses (20,9) and (23,24) (F-MS-7).
5. Design I: W1 at `east_rally` (40,9) cuts the convoy. It does not (F-MS-1).
6. Design II: the mortar covers the crossing. At (8.5,24.5) it covers a corner (F-MS-15).
7. Design III/IV: the last cell is `hold_position` in III. It fires on everything within 14 tiles; and its IV position makes the carry perverse (F-MS-8).
8. Sheet II: "their mortar fires on what its own crew can see now". It fires on what the side sees (F-MS-9).
9. Sheet IV: the hour line, said at 330 s, is never heard on a win (F-MS-13).
10. Sheet §0.1 and §6 mark every say-only row `engine`. They are `live` (§0.2 row 3).
11. Design I: `recon_drone` in the force. It lets one drone hold a quarter (F-MS-2).
12. Sheet IV beat 6 hedges smoke on G-MS7. Smoke is free (G-MS7).


---

## 2. What all four share

### 2.1 The feed, and D-MS-N1 (the 330 s pile-up) resolved

The feed holds four lines for 9 s and merges identical neighbours. What can land together:

| mission | when | lines | verdict |
|---|---|---|---|
| I | 2 to 60 s | `ms1_east_vent`, `ms1_south_vent` (one each, on first entry), `ms1_line_wakes`, `ms1_mortar_opens` | at most three in one window in the plan: fine |
| I | 120, 210, 300 s | the alert-layer line + the wave's `say`; at 300 s two waves on one tick (the south one has no `say`) | one `say` reaches the bar, as the sheet intends |
| II | 2, 3, 4 s | three muster labels | **staggered 1 s apart** (they filled three of four lines on one tick). All three are still visible together for 9 s: the three groups are the picture, and a label cannot be silenced (`remove` is the only exemption) |
| II | 332 s | three `remove`s, one `say` | silent but the first; the feed's own "taken (n)" coalescing (E4) folds the people |
| III | 2, 3 s | two muster labels | staggered |
| IV | 2 s | `ms4_first_walk` | alone |
| IV | **330 s** | `ms4_the_hour` (label + `say`), then on a win: `the_hour`, `bring_them_in`, `back_behind`, `the_terms` complete and the mission ends | **one trigger on the win tick.** The other three withdrawals are at 331, 332 and 333 s and never fire on a win (§0.2 row 4); on a run that is not done at 330 s they fire one second apart and the feed reads the cells leaving in order. This costs the late run up to three seconds of fire from three groups |

The sheet's alternative (four triggers at 330 s with one `say`) is replaced; its labels hold.

### 2.2 Postures and `player_start`

- Easier shifts every wave +30 s and cuts them to 3/4; Harder shifts -15 s and raises them to 5/4; **neither moves a `timer_s` trigger**, so the 330 s hour, the 332 s takings and the 300 s twists keep their clock while the waves move. Under Easier IV's P3 lands at 270 s (still before the hour); under Harder P1 lands at 45 s.
- Easier's relief spawns at `map.player_start` (F-MS-19). Pinned in every fragment set: I (44,22), II (44,22), III (28,22), IV (31,19). The IV relief is 17.3 tiles from the handover.
- `uncarry` (Easier) drops the `carries` flags: I and III lose their third star there, by design.
- `time_limit_s` is the authored floor, twice `target_minutes`: 840 / 840 / 840 / 720. Easier's x 5/4 only raises it.

### 2.3 Director rules this town follows

1. **No enemy idles within 2.5 tiles of a neutral wall** (F-MS-3). `breach_audit.py` (§10) lists every placement and arrival marker within 3.0 of `= H g T f`; after the changes only garrisoned or ambushing bodies remain.
2. **Every arrival marker is clear ground for the whole spread** (4 bodies = 3 east, 1.25 south).
3. **Every group a trigger names is declared** on a placement; every wave that a trigger or twist addresses carries a `group`.
4. **No `fires_on_civilians`, no `abduct`, no `dismount`, no tunnel `from`, no `threshold`, no `unlocks_phase`, no `supply_corridor` on IV, no `mark`/`score`/`collapse`.** A wave never comes `from` a tunnel (G-12): the "shafts" are surface `spawn`s at a vent marker, the shipped `bt4_vent_opens` shape.
5. **A trigger fires once and never twice**; no wave depends on a trigger; nothing depends on a clock the posture shifts.
6. **IV's enemy has no splash weapon and sends nobody north of row 14** (F-MS-10); the taken have no `fires_on_civilians` threat in any mission here, and are never under a weapon that can harm them.

### 2.4 Doctrine pins for `tools/src/mina_sahil_doctrine.test.ts`

Every literal is from the scripts in §10, never imported from the code under test; each carries the one-line mutation that turns it red.

| # | pin | literal | falsify by |
|---|---|---|---|
| **MS-A1** | I: zone open tiles `held_east`, `held_south`, `firing_line`, `water_tower`, `city_edge` | 121, 95, 95, 24, 146 | add an `h` at (36,6) |
| **MS-A2** | I: `firing_line` holds 4 F, 3 P, 1 X (8 non-low-profile) and 4 H, 3 g tiles (7 by order); no `h s a w k #` within 2 tiles (Chebyshev) of it | 8 / 4 / 3; none | add a `g` tile; add an `h` at (25,22) |
| **MS-A3** | I: the mortar at (16.5,24.5) is 10.5 from `firing_line`, 19.9 from `held_east`, 18.7 from `held_south` (range 16); (32.5,24.5) is exactly 16.0 | 10.5 / 19.9 / 18.7 / 16.0 | move the mortar to (20.5,24.5) |
| **MS-A4** | I: the convoy route is 52 tiles along the road; `east_rally` (34,8) is 1.0 from it, the design's (40,9) is 6.0 | 52; 1.0; 6.0 | move `east_rally` to (40,9) |
| **MS-A5** | I: the two watch houses are 4.2 apart (a 7.7 sweep covers both) | 4.2 | move one to (20,9) |
| **MS-B1** | II: crowd walks to `refuge_point`, barricade standing / down (octile tiles): mid, ring, west | 24.5 / 16.2; 31.1 / 8.8; 30.1 / 12.4 | delete the four `g` |
| **MS-B2** | II: no musters inside `cut_refuge`; no ground player body within 4.5 tiles of a body or a muster (nearest 17.1) | 0; > 4.5 | move `muster_ring` to (18,44) |
| **MS-B3** | II: the mortar (11.5,25.5) reaches muster_west 12.0, muster_ring 15.6, the crossing 13.3 to 18.7, the junction 8.1; not muster_mid (20.2) or the refuge (20.2) | as listed | move it to (8.5,24.5) |
| **MS-B4** | II: `casualties_pct` denominator is 10 garrison bodies; 40% is 4 deaths | 10; 4 | add one placement |
| **MS-B5** | II: no idle enemy within 2.5 tiles of `=` or `g` | min 3.0 (barricade cells) | move a cell to (17.5,37.5) |
| **MS-C1** | III: zone open tiles `harbour_square`, `harbour_works`, `ring_junction`, `north_quay`, `fish_market`, `quay_refuge`, `last_cell_ground` | 84, 42, 28, 94, 12, 21, 32 | add a `w` |
| **MS-C2** | III: the square's mortar (9.5,21.5) reaches quay_muster 12.0, quay_a 13.9, quay_b 14.1; not the refuge (23.0) | as listed | move it to (20.5,21.5) |
| **MS-C3** | III: the D9's road, `ms_start` to (9,35): 25.6 tiles (33.7 via the square's centre, 39.6 by the coast road); it passes within 2 tiles of `h` (20-24,24-25 and 20-21,31-32) and `#` (15-16,31-32) and not of the fish-market sheds | 25.6; houses, customs; no sheds | n/a (a reading) |
| **MS-C4** | III: no `h s a w k #` within 2 tiles of `harbour_works` (nearest, Chebyshev, 4) | none; 4 | add an `h` at (13,32) |
| **MS-D1** | IV: 34 `T` on x = 25; open at rows 3, 4, 16, 17, 29, 30 and 41 to 47; sealing all three crossings leaves only the Cut; sealing the Cut too leaves nothing (foot and wheeled) | 34; the list; true; false | open (25,10) |
| **MS-D2** | IV: nearest player unit to a body or the handover is the Lavi at 11.2, the sniper 9.2 (rule > 4.5); the relief at `player_start` 17.3 | 11.2, 9.2, 17.3 | move the sniper to (23.5,5.5) |
| **MS-D3** | IV: the enemy roster is `militia_cell`, `rpg_team`, `atgm_cell`; none carries `splash_tiles`; the nearest probe destination to the taken's route is `line_mid` at 11.0 (rifle 7), the last cell 21.0 | 0 splash; 11.0; 21.0 | add a `charge_squad` |
| **MS-D4** | IV: walk times (tiles / s): taken_first to the handover 16.7 / 21, taken_second 11.7 / 15, handover to refuge 9.4 / 12; a shepherd at (24,4) is 3.0 from the handover, at (26,4) 5.0 | as listed | move the handover to (21,12) |
| **MS-D5** | IV: probes arrive at 79, 169 and 267 s (P3's Kornet team 276 s) | as listed | move `probe_s` to (8,40) |
| **MS-D6** | IV: the escort tag names 4 bodies, `fail_after_losses` 1, none `from_ledger` | 4; 1; 0 | tag a 5th |
| **MS-D7** | all: `time_limit_s` = 2 x `target_minutes`; clears the longest primary clock by >= 60 s | 840/840/840/720; 450/510/480/390 | set 700 |


---

## 3. MS I: `mina_sahil_1_buildup` · Held Ground

Phase `buildup`, day, **Colonel**, requires **R I**, produces **R M C X I**, `target_minutes` 7, `time_limit_s` 840, `start_layout` `assembly` facing W, `player_start` [44,22]. Economy: a camp at (42,24), 500 + 150/min, supply corridor from `supply_entry`, income `held_east` 40 and `held_south` 40, `intel_start` 150, field works 2 outposts and 1 medic station. **Who holds what, and whether the purse buys outposts or men while the D9 and the demo squad work the band the mortar watches.**

### 3.1 Flags

| flag | meaning in the fiction |
|---|---|
| `hold_east`, `hold_south` | seconds a quarter has been held uncontested; **cumulative** (a contest pauses, never resets); 240 each |
| `raze_line` | all 15 structures of the firing line are down (8 by the dozer on its own initiative, 7 berm tiles by order); fails at 390 s |
| `keep_quarters` | Conduct lost has not passed 12 (two houses of slack; a heavy round in `city_edge` is 3 per 10 s) |
| `water_tower` | 15 s held at (38,23); pays 40 Intel |
| `edge_watch` | both watch bodies identified (one sweep at (22.5,23.5) does it); the tag enters the ledger on the first. **Carries** into II |
| `ms1_east_vent`, `ms1_south_vent` | a KDF unit has entered a quarter; the shaft cells are up |
| `ms1_line_wakes` | a KDF unit has entered `firing_line`; the missile and rocket teams are coming off it |
| `ms1_mortar_opens` | the mortar has fired once |
| W1, W2, W3 | the pushes at 120, 210 and 300 s; no flag reads them |

### 3.2 ECA rows

| event | IF | THEN | cue bound (narrative §1.6) | status |
|---|---|---|---|---|
| Start | mission start | title, dispatch, briefing | `title`, `dispatch`, `brief` | live |
| East shaft | `zone_entered held_east` | `spawn` 2 `militia_cell` hold at (38.5,13.5), group `vent_east` | toast + Idit | live |
| South shaft | `zone_entered held_south` | `spawn` 2 `militia_cell` hold at (40.5,38.5), group `vent_south` | toast + Idit | live |
| The line wakes | `zone_entered firing_line` | `commit` group `line_guns` (the Kornet and the RPG) to `band_mid` (30,19) | toast + Idit | live |
| Mortar speaks | `group_fired mortar` | say-only | Idit; the sheet's "identified" row rebound (§1.3 row 2) | live |
| Push 1 | wave 120 s | 2 `militia_cell` + `rpg_team` from `west_n`, attack-move to `east_rally` (34,8) | Idit (`waves[].say`) | live |
| Push 2 | wave 210 s | 2 `militia_cell` + `charge_squad` from `city_sw` to `south_rally` | Idit | live |
| Push 3, east | wave 300 s | 2 `militia_cell` + `moto_rpg` from `west_n` to `east_rally` | Idit | live |
| Push 3, south | wave 300 s | 2 `militia_cell` from `city_sw` to `south_rally` | none (one line reaches the bar) | live |
| Each hold | `hold_east` / `hold_south` complete | objective `say` | Shai | live |
| Line down / not | `raze_line` complete / fails 390 s | objective `say` / `say_on_fail` (the mission is lost) | Shai / Idit | live |
| Ceiling | `keep_quarters` fails | the mission is lost | Shai (`say_on_fail`) | live |
| Tower | `water_tower` complete | 40 Intel; `say` | Idit | live |
| Watch marked | `edge_watch` complete | `say`; tag into the ledger | Idit | live |
| Convoy cut | the supply line is cut | `say` | Idit | engine (`corridor_cut`, G-MS8) |
| Outpost up | a field work completes | `say` | Shai | engine (`work_complete`) |
| A house levelled unordered | `structureDestroyed` in `city_edge`, not in the raze set | `say` | Shai | engine (`structure_destroyed`) |
| *twist* Watch moves | `timer_s 300` | `commit` group `edge_watch` to `band_mid` | toast + Idit | live, optional |
| *twist* Mortar limbers | `timer_s 270` | `withdraw_to` group `mortar` to `mortar_fwd` (22,27) | toast + Idit (proposed text) | live, optional |
| *lore* Tower | `zone_entered water_tower` | say-only | Idit | live, optional |
| End | `missionEnd` | `debrief` | Idit / Shai | live |

### 3.3 AI director

| t | group | what | where | stance |
|---|---|---|---|---|
| 0 | `line_garrison` | 4 `militia_cell`, one per F | F tiles (27,14), (30,21), (27,27), (29,34) | `garrison` |
| 0 | `line_guns` | `atgm_cell` (31.5,18.5); `rpg_team` (30.5,26.5) | the band | `hold_position`; `ambush` 4 |
| 0 | `mortar` | `mortar_crew` (16.5,24.5) | the harbour square, out of the player's sight | `hold_position` |
| 0 | `edge_watch`, tag `ms_edge_watch` | 2 `militia_cell` | houses (20,21) and (23,24) | `garrison` |
| first KDF unit in `held_east` / `held_south` | `vent_east` / `vent_south` | 2 `militia_cell` each | (38.5,13.5) / (40.5,38.5), inside the zone | `hold_position` (they contest the hold) |
| first KDF unit in `firing_line` | `line_guns` | commit | to (30,19) | sweep |
| 120 s | `w1` | 2 `militia_cell`, `rpg_team` | `west_n` (20,0) to `east_rally` (34,8) | attack-move, sweep; 19 s, so about 140 s |
| 210 s | `w2` | 2 `militia_cell`, `charge_squad` | `city_sw` (10,38) to `south_rally` (40,34) | 33 s (the charge squad 17 s), about 243 s |
| 300 s | `w3e` | 2 `militia_cell`, `moto_rpg` | `west_n` to `east_rally` | about 319 s (the bike 305 s) |
| 300 s | `w3s` | 2 `militia_cell` | `city_sw` to `south_rally` | about 333 s |
| 270 s *(twist)* | `mortar` | withdraw | to `mortar_fwd` (22,27): 12.0 from `held_south`, 17.0 from `held_east` | move |
| 300 s *(twist)* | `edge_watch` | commit | to (30,19) | sweep |

**Pressure curve.** The first thirty seconds are travel and the first contact: the quarters are 11.5 and 17.7 tiles from the start, and the shaft cells appear on the first KDF unit that enters. From 30 s the band: the Kornet and the RPG team come off the line when it is entered, and the mortar (10.5 from the line, 19.9 and 18.7 from the quarters) punishes a halted blade and nothing else; its reach ends at x = 32.5. W1 lands in the east quarter at about 140 s and, standing 1 tile from the convoy's road, halves the base rate (150 to 75 a minute) while no KDF unit is within 6 tiles of it. W2 reaches the south quarter at about 243 s. W3 arrives together at about 320 to 333 s, when both holds should be near 240 s: the cumulative clock is what keeps a late contest from costing the whole hold. A passive player never starts either hold, the convoy is cut from about 140 s, the dozer is 12 tiles from the nearest work, and **`raze_line` fails at 390 s: 30 of 30 seeds, measured.** The unopposed raze is the design's estimate (about 100 s); the clock is spent on the four garrisons and the Kornet, and `playtest` decides it.

### 3.4 Map requirements (`mina_sahil`)

Grid: `design.md` §3.1 verbatim, flat, `arid`, 48 x 48 (no `elevation` key). All markers and zones are new to the map: it does not exist.

| marker | tile | purpose |
|---|---|---|
| `ms_start` | (44,22) | start, `player_start` |
| `camp_exit` | (44,25) | the camp's exit (camp at (42,24), 2 x 2) |
| `supply_entry` | (47,3) | the convoy enters on a road tile (row 3); the route is 52 tiles |
| `west_n` | (20,0) | W1 and W3 east spawn (3 bodies clear) |
| `city_sw` | (10,38) | W2 and W3 south spawn (2 bodies per row; a 4th would land on the garden wall at (10,39)) |
| `east_rally` | **(34,8)** | W1 and W3 destination, in `held_east`, 1.0 from the road (design: (40,9), 6.0) |
| `south_rally` | (40,34) | W2 and W3 destination, in `held_south` |
| `vent_east`, `vent_south` | (38,13), (40,38) | documentation of the shaft spawns (the placements use `at`) |
| `mortar_lot` | (16,24) | documentation (the placement uses `at` (16.5,24.5)) |
| `band_mid` | (30,19) | `line_guns` and `edge_watch` commit target, 4.0 from the hesco row |
| `mortar_fwd` | (22,27) | the limbering mortar (twist) |

| zone | rect [x,y,w,h] | open | used by |
|---|---|---|---|
| `held_east` | [34,4,13,11] | 121 | `hold_east`, income 40, trigger |
| `held_south` | [34,31,13,9] | 95 | `hold_south`, income 40, trigger |
| `firing_line` | [27,13,5,25] | 95 | `raze_line`, trigger (15 structures) |
| `water_tower` | [36,21,5,5] | 24 | `water_tower`, lore trigger |
| `city_edge` | [19,4,6,35] | 146 | flagged |
| `staging` | [41,17,7,10] | 66 | dressing: where the start stands (no objective, no income) |

### 3.5 Twists

| id | proposal | class |
|---|---|---|
| T-I-1 | The edge watch comes out of the houses into the band at 300 s, to see the blade for the mortar. They are targetable and identified in the open, which gives a late second chance at the carry | expressible today (`timer_s` 300, `commit`). Optional |
| T-I-2 | The mortar crew limbers forward at 270 s to (22,27): from there it reaches the south quarter's west edge (12.0), not the east (17.0). The counter is the player's own `mortar_team` (range 18) | expressible today (`withdraw_to`). Optional, proposed text |
| T-I-3 | The south shaft opens only after the east hold passes 120 s | **engine**: needs a trigger on an objective's progress (G-MS8). Not scripted; `timer_s` would be a lie |
| T-I-4 | A late `reinforce` arrives if the convoy is cut for a minute | **engine** (`corridor_cut`). Not scripted |

### 3.6 Gap report and playtest asks

| gap | smallest proposal | owner |
|---|---|---|
| the supply cut, an outpost completing and a house levelled unordered have no trigger | `corridor_cut`, `work_complete`, `structure_destroyed` (§1.3) | `sim-guard` |
| `hold_for` counts aircraft; `ground_only` is in the runtime for `capture` only and not in the schema | add `ground_only` to the schema and read it in `hold_for` | `sim-guard` |

**Playtest asks.**
- A passive plan loses to the 390 s raze clock, not a stall (done: 30/30). Side 0's zone income in the control is 0 (the start is in `staging`, outside both zones).
- A **drone-camp probe**: a `recon_drone` added to the plan and parked in a quarter must not complete a hold (it cannot be fielded in I; this proves F-MS-2's premise).
- The unopposed raze time (design: about 100 s) and the 30% unspent rule (GDD §3) on the 500 + 150/min purse.
- Does W1 at (34,8) cut the convoy on the passive control and not on the plan (the road route is cut for how many seconds)?
- Is the dozer's west-edge bait taken by a sensible plan, and what does it cost against the ceiling of 12?
- Third star: `edge_watch` is reachable by one sweep and by the sniper; read that II is not harder for a marked watch (the Beit Sahwan III lesson).

### 3.7 Copy-ready fragments

Field names are the schema's. `at` values are tile centres. The `town`, the map and the text fields are `mission-author`'s (below).

**`starting_force`**

```json ms1.starting_force
[
  {"unit": "inf_squad", "count": 3, "at": [44.5, 21.5], "from_ledger": true},
  {"unit": "inf_squad", "count": 1, "at": [44.5, 19.5]},
  {"unit": "at_team", "count": 1, "at": [44.5, 23.5], "from_ledger": true},
  {"unit": "mortar_team", "count": 1, "at": [46.5, 23.5]},
  {"unit": "sniper_team", "count": 1, "at": [43.5, 20.5]},
  {"unit": "mbt_lavi", "count": 1, "at": [41.5, 22.5]},
  {"unit": "ifv_namer", "count": 1, "at": [41.5, 19.5]},
  {"unit": "dozer_d9", "count": 1, "at": [41.5, 26.5]},
  {"unit": "demo_squad", "count": 1, "at": [45.5, 25.5]},
  {"unit": "inf_medic_squad", "count": 1, "at": [46.5, 21.5]}
]
```

**`resources`, `field_works`, `structures`**

```json ms1.resources
{
  "logistics_start": 500,
  "logistics_rate_per_min": 150,
  "supply_corridor": true,
  "supply_entry": "supply_entry",
  "income_zones": [
    {
      "zone": "held_east",
      "rate_per_min": 40
    },
    {
      "zone": "held_south",
      "rate_per_min": 40
    }
  ],
  "intel_start": 150
}
```

```json ms1.field_works
{
  "kdf_outpost": 2,
  "kdf_medic_station": 1
}
```

```json ms1.structures
[
  {"type": "camp", "at": [42, 24], "size": [2, 2]}
]
```

**`roe`**

```json ms1.roe
{
  "enabled": true,
  "flagged_zones": [
    "city_edge"
  ],
  "flagged_structure_penalty": 3,
  "fail_below": 55
}
```

**`objectives`**

```json ms1.objectives
[
  {"id": "hold_east", "type": "hold_for", "primary": true, "target": "held_east", "seconds": 240, "text": "Hold the east quarter for four minutes", "say": {"speaker": "shai", "text": "The east quarter is held. The convoy's road runs through it, so leave enough there to keep it that way."}},
  {"id": "hold_south", "type": "hold_for", "primary": true, "target": "held_south", "seconds": 240, "text": "Hold the south quarter for four minutes", "say": {"speaker": "shai", "text": "The south quarter is held. What is standing in it now is what keeps it."}},
  {"id": "raze_line", "type": "raze", "primary": true, "target": "firing_line", "seconds": 390, "by_order": true, "text": "Level the firing line in six and a half minutes", "say": {"speaker": "shai", "text": "The band is level. Nothing between the quarters and the city edge faces east any more."}, "say_on_fail": {"speaker": "idit", "text": "Six and a half minutes, and the firing line is still facing the quarters. Nothing we hold in front of it stays held."}},
  {"id": "keep_quarters", "type": "no_collateral_above", "primary": true, "threshold": 12, "text": "Lose no more than 12 Conduct", "say_on_fail": {"speaker": "shai", "text": "That is past twelve. The houses on the city edge are in the count, and they were never the work."}},
  {"id": "water_tower", "type": "capture", "primary": false, "target": "water_tower", "seconds": 15, "text": "Hold the water tower for fifteen seconds", "say": {"speaker": "idit", "text": "The tower is ours. That is forty Intel toward the next thing I can buy you."}},
  {"id": "edge_watch", "type": "locate", "primary": false, "target": "ms_edge_watch", "carries": true, "text": "Identify the watch in the city edge houses", "say": {"speaker": "idit", "text": "Marked: two cells in the city edge houses, the mortar's eyes. When we go over the ring road they will be on my board, and they will not get the first shot."}}
]
```

**`enemy.garrison`**

```json ms1.garrison
[
  {"unit": "militia_cell", "count": 1, "at": [27.5, 14.5], "stance": {"kind": "garrison", "building": [27, 14]}, "group": "line_garrison"},
  {"unit": "militia_cell", "count": 1, "at": [30.5, 21.5], "stance": {"kind": "garrison", "building": [30, 21]}, "group": "line_garrison"},
  {"unit": "militia_cell", "count": 1, "at": [27.5, 27.5], "stance": {"kind": "garrison", "building": [27, 27]}, "group": "line_garrison"},
  {"unit": "militia_cell", "count": 1, "at": [29.5, 34.5], "stance": {"kind": "garrison", "building": [29, 34]}, "group": "line_garrison"},
  {"unit": "atgm_cell", "count": 1, "at": [31.5, 18.5], "stance": {"kind": "hold_position"}, "group": "line_guns"},
  {"unit": "rpg_team", "count": 1, "at": [30.5, 26.5], "stance": {"kind": "ambush", "tiles": 4}, "group": "line_guns"},
  {"unit": "mortar_crew", "count": 1, "at": [16.5, 24.5], "stance": {"kind": "hold_position"}, "group": "mortar"},
  {"unit": "militia_cell", "count": 1, "at": [20.5, 21.5], "stance": {"kind": "garrison", "building": [20, 21]}, "tag": "ms_edge_watch", "group": "edge_watch"},
  {"unit": "militia_cell", "count": 1, "at": [23.5, 24.5], "stance": {"kind": "garrison", "building": [23, 24]}, "tag": "ms_edge_watch", "group": "edge_watch"}
]
```

**`enemy.waves`**

```json ms1.waves
[
  {"at_seconds": 120, "to": "east_rally", "units": [{"unit": "militia_cell", "count": 2, "from": "west_n", "group": "w1"}, {"unit": "rpg_team", "count": 1, "from": "west_n", "group": "w1"}], "say": {"speaker": "idit", "text": "Three coming down from the north end of the ring road for the east quarter, and the convoy's road is in their way."}},
  {"at_seconds": 210, "to": "south_rally", "units": [{"unit": "militia_cell", "count": 2, "from": "city_sw", "group": "w2"}, {"unit": "charge_squad", "count": 1, "from": "city_sw", "group": "w2"}], "say": {"speaker": "idit", "text": "Three out of the city's south-west corner for the south quarter. One of them is a charge squad."}},
  {"at_seconds": 300, "to": "east_rally", "units": [{"unit": "militia_cell", "count": 2, "from": "west_n", "group": "w3e"}, {"unit": "moto_rpg", "count": 1, "from": "west_n", "group": "w3e"}], "say": {"speaker": "idit", "text": "Both quarters at once: three for the east, one of them on a bike, and two for the south. This is the push an outpost is for."}},
  {"at_seconds": 300, "to": "south_rally", "units": [{"unit": "militia_cell", "count": 2, "from": "city_sw", "group": "w3s"}]}
]
```

**`triggers`** (core)

```json ms1.triggers
[
  {"id": "ms1_east_vent", "label": "A shaft has opened in the east quarter", "on": {"kind": "zone_entered", "zone": "held_east"}, "do": {"kind": "spawn", "units": [{"unit": "militia_cell", "count": 2, "at": [38.5, 13.5], "stance": {"kind": "hold_position"}, "group": "vent_east"}]}, "say": {"speaker": "idit", "text": "A shaft has opened inside the east quarter, behind whoever is holding it. Two cells, and the hold stops counting while they stand in it."}},
  {"id": "ms1_south_vent", "label": "A shaft has opened in the south quarter", "on": {"kind": "zone_entered", "zone": "held_south"}, "do": {"kind": "spawn", "units": [{"unit": "militia_cell", "count": 2, "at": [40.5, 38.5], "stance": {"kind": "hold_position"}, "group": "vent_south"}]}, "say": {"speaker": "idit", "text": "The south quarter too: a shaft under the houses, and two more cells. They were dug in long before we came back."}},
  {"id": "ms1_line_wakes", "label": "The firing line is turning onto the band", "on": {"kind": "zone_entered", "zone": "firing_line"}, "do": {"kind": "commit", "group": "line_guns", "to": "band_mid"}, "say": {"speaker": "idit", "text": "The missile team and the rocket team are coming off the firing line into the band. They are walking at whatever of ours is in it."}},
  {"id": "ms1_mortar_opens", "label": "Their mortar has opened on the band", "on": {"kind": "group_fired", "group": "mortar"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "That is their mortar, in the harbour square, laid on the band. It cannot reach the quarters, and it does not need to."}}
]
```

**`triggers`** (twists, optional: each is its own `HOLD` until `playtest` has read it)

```json ms1.triggers.twist
[
  {"id": "ms1_edge_moves", "label": "The city edge watch is moving into the band", "on": {"kind": "timer_s", "value": 300}, "do": {"kind": "commit", "group": "edge_watch", "to": "band_mid"}, "say": {"speaker": "idit", "text": "The two in the city edge houses have come out into the band. They want to see the blade for the mortar."}},
  {"id": "ms1_mortar_forward", "label": "Their mortar crew is limbering forward", "on": {"kind": "timer_s", "value": 270}, "do": {"kind": "withdraw_to", "group": "mortar", "to": "mortar_fwd"}, "say": {"speaker": "idit", "text": "The mortar is on the move out of the harbour square. Wherever it stops, the quarters may be inside its reach."}}
]
```

**`triggers`** (ambient lore, optional: labels are proposals for `narrative-designer`)

```json ms1.triggers.lore
[
  {"id": "ms1_lore_tower", "label": "From the tower, both quarters and the band", "on": {"kind": "zone_entered", "zone": "water_tower"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "From the tower you can see both quarters and the band between. You cannot see the harbour square, which is where the mortar is."}}
]
```

Not in the fragments, from the sheets: `name`, `dispatch`, `briefing`, `briefing_sections`, `debrief`, `aftermath`; `town` `mina_sahil` (G-10); `phase` `buildup`; `target_minutes` 7; `time_limit_s` 840; `start_layout` `assembly`; `start_front` `W`; `map` `{"file": "mina_sahil", "time_of_day": "day", "player_start": [44, 22]}`; `enemy.faction` `ashwar`; `ledger` `requires` ['roster.surviving_units', 'intel.marked_positions'] / `produces` ['roster.surviving_units', 'roe.mission_ratings', 'campaign.completed_missions', 'campaign.mission_results', 'intel.marked_positions'].


---

## 4. MS II: `mina_sahil_2_clearance` · The City Edge

Phase `clearance`, day, **Colonel**, requires **R I**, produces **R M C X E**, `target_minutes` 7, `time_limit_s` 840, `assembly` facing W, `player_start` [44,22]. Economy: a camp at (42,24), 400 + 100/min, income `ring_road` 20 and `cut_crossing` 12, `intel_start` 100, no field works, no supply corridor. Thirty residents in three groups, adults only. **Cut the barricade by hand or by gun, the observer first or the junction first, a medic or a squad from the camp.**

### 4.1 Flags

| flag | meaning in the fiction |
|---|---|
| `take_ring` | 20 s held at the ring-road junction with no enemy body within 6 tiles of a KDF unit in it; the observer lives inside that radius until he is dead or gone (F-MS-14) |
| `residents_south` | 16 of the 30 are in `cut_refuge`; fails at 330 s |
| `most_of_them` | 24 of the 30 (secondary, same tally, same clock) |
| `the_observer` | the tagged observer is killed; **fails the tick he is removed** at `observer_out` |
| `ms2_*_gathers` | a crowd has been sent to its muster (2, 3 and 4 s) |
| `ms2_ring_reacts` | a KDF unit has entered the junction; the ring's cells commit to it |
| `ms2_observer_moves` | four of the ten starting enemy bodies are dead; the observer walks for the harbour |
| `ms2_observer_gone` | the observer stands in `observer_out`; he leaves play (silent) |
| `ms2_taken_*` | at 332 s whoever is still north of the Cut leaves play (silent; only on a run that got 16 across) |
| `ms2_ring_through` | the ring group has walked through the barricade's footprint |

### 4.2 ECA rows

| event | IF | THEN | cue bound (narrative §2.6) | status |
|---|---|---|---|---|
| Start | mission start | title, briefing (no dispatch) | `title`, `brief` | live |
| Crowds gather | `timer_s` 2 / 3 / 4 | `withdraw_to` `res_mid` / `res_ring` / `res_west` to `muster_mid` / `muster_ring` / `muster_west` | three labels | live |
| The ring closes | `zone_entered ring_road` | `commit` `ring` to `junction` (18,29) | toast + Idit | live |
| Mortar opens | `group_fired mortar` | say-only | Idit, hedged (N-MS-3); the sheet's `SimEvent` row rebound | live |
| Observer walks | `casualties_pct` 40 | `withdraw_to` `observer` to `harbour_w` (3,20) | toast + Idit | live |
| Observer gone | `group_in_zone observer observer_out` | `remove` `observer` (silent); `the_observer` fails | the objective's `say_on_fail` | live |
| Wave 1 | wave 150 s | 3 `militia_cell` + `charge_squad` from `harbour_w` to `junction` | Idit | live |
| Wave 2 | wave 270 s | 2 `militia_cell` + `rpg_team` from `coast_north` to `junction` | Idit | live |
| The road opens | `group_in_zone res_ring ring_gap` | say-only | Shai (the sheet's T4 pair 2) | live |
| The ring stalls | the sheet's T4 pair 1 | **struck** (F-MS-4: the crowd walks round) | none | n/a |
| A resident arrives | `evacuated` event | `residents_south` / `most_of_them` count | toast `clear (n)` | live |
| Junction taken | `take_ring` complete | `say` | Shai | live |
| Sixteen across | `residents_south` complete / fails 330 s | `say` / `say_on_fail` (the mission is lost) | Idit / Shai | live |
| Twenty-four | `most_of_them` complete / fails | `say` / `say_on_fail` | Idit / Idit | live |
| Observer killed | `the_observer` complete | `say` | Idit (N-MS-4) | live |
| Deadline taking | `timer_s` 332 | `remove` `res_mid`, `res_ring`, `res_west`, each with `do.zone north_of_cut` | Idit on the first | live |
| A resident down | `woundedDown` side 2 | `say` | Idit | engine (`civilian_down`) |
| The barricade falls | `structureDestroyed` in `ring_gap` | `say` | Shai | engine (`structure_destroyed`); `ring_through` is the live form |
| *lore* The Cut; the customs yard | `zone_entered cut_crossing` / `customs_yard` | say-only | Shai / Idit | live, optional |
| End | `missionEnd` | `debrief` | Shai / Idit | live |

### 4.3 AI director

| t | group | what | where | stance |
|---|---|---|---|---|
| 0 | `ring` | 2 `militia_cell` | F tiles (12,27) and (23,27) | `garrison` |
| 0 | `ring` | `atgm_cell` (16.5,25.5); `rpg_team` (24.5,33.5) | by the post at (16,26); the south lane | `hold_position`; `ambush` 4 |
| 0 | `barricade` | 2 `militia_cell` | (17.5,36.0) and (18.75,36.0): 3.0 tiles north of the wall, so they do not cut it | `hold_position` |
| 0 | `observer`, tag `ms_observer` | 1 `militia_cell` | the customs house (15,31), centroid (16,32) | `garrison` |
| 0 | `mortar` | `mortar_crew` (11.5,25.5) | west of the junction, range 16 | `hold_position` |
| 0 | `edge_watch`, tag `ms_edge_watch` | 2 `militia_cell` | lane (22.5,22.5) and lane (22.5,34.5) | `ambush` 5 (a garrisoned body cannot ambush: one stance per placement). **Marked in I, they spawn identified and as plain units** |
| 150 s | `w1` | 3 `militia_cell`, `charge_squad` | `harbour_w` (3,20) to `junction` (18,29): 18.7 tiles, about 170 s (the charge squad 160 s) | attack-move, sweep |
| 270 s | `w2` | 2 `militia_cell`, `rpg_team` | `coast_north` (2,0) to `junction`: 36.2 tiles, about 308 s | attack-move, sweep |
| 4 of 10 dead | `observer` | withdraw | to `harbour_w`: 16.7 tiles, 18 s | move (leaves the building) |

The ten starting bodies are the denominator: two F cells, `atgm_cell`, `rpg_team`, two barricade cells, the observer, the mortar crew and two watch bodies; 40% is 4 deaths. A wave is not in it.

**Pressure curve.** Quiet for the first minute while the crowds settle at their musters (res_mid 6.4 tiles, res_ring 12.8, res_west 8.7) and the force crosses 29 tiles to the junction. The mortar covers the west crowd, the junction and the west half of the crossing; the observer sees the junction (3.5 tiles) and muster_west (6.5); the barricade cells stand 4 tiles from muster_ring. Everything within 6 tiles of the junction must die or leave before `take_ring` can hold (the F cell at (23,27) is 1.5 tiles from the zone), so the **observer is a pre-requisite of the primary**, and the first four deaths send him walking: an 18 s window in the open for the sniper (range 15). Wave 1 lands at about 170 s from the harbour side with a kamikaze; wave 2 at about 308 s from the north, late enough that a clean run is already done. Every walk is 31 to 39 s with the barricade standing (res_ring), 11 to 20 s with it down; 21 residents (res_mid and res_west) can cross without touching it. **A passive player stands still, no KDF unit comes within 4 tiles of a muster, the crowds wait, and `residents_south` fails at 330 s: 30 of 30 seeds, zero `evacuated` events, measured.** The first draft leaked four residents per run into the refuge (F-MS-3); that is why the barricade crew stands where it does.

### 4.4 Map requirements (`mina_sahil_2`)

Grid: `design.md` §3.1 with the band razed and §3.2's `mina_sahil_2` rows (the barricade is four `g` tiles at (18,39), (19,39), (18,40), (19,40), in the grid, not in `structures[]`).

| marker | tile | purpose |
|---|---|---|
| `ms_start`, `camp_exit` | (44,22), (44,25) | start; camp at (42,24) |
| `refuge_point` | (18,44) | `civilians.refuge`, inside `cut_refuge` |
| `muster_mid`, `muster_ring`, `muster_west` | (28,36), (21,37), (12,37) | the three musters, each outside `cut_refuge` (E13 a) and 3.5 to 6 tiles from the garden wall |
| `harbour_w`, `coast_north` | (3,20), (2,0) | wave spawns; `harbour_w` is also the observer's exit |
| `junction` | (18,29) | the waves' and the ring's destination (new; the design said "(18,29)" without a marker) |

| zone | rect [x,y,w,h] | open | used by |
|---|---|---|---|
| `ring_road` | [16,27,6,5] | 27 | `take_ring`, income 20, trigger |
| `cut_crossing` | [16,38,6,3] | 10 | income 12, lore |
| `cut_refuge` | [14,43,10,4] | 40 | both evacuations |
| `city_south` | [10,30,23,9] | 187 | flagged |
| `north_of_cut` | **[0,0,48,41]** | n/a | the 332 s `remove` (design: [3,30,30,10], which left the east-road walkers untaken) |
| `observer_out` | [0,17,4,6] | 24 | the observer's exit |
| `ring_gap` | [18,39,2,2] | 0 (4 `g`) | `ms2_ring_through`: the barricade's own footprint |
| `customs_yard` | [10,33,8,3] | 24 | lore |

### 4.5 Twists

| id | proposal | class |
|---|---|---|
| T-II-1 | The observer walks at 4 deaths and is removed at the harbour: a race, killed only if the sniper or the Lavi reaches him in 18 s | expressible today (shipped in Bir Tarsha V). **Core** |
| T-II-2 | One cell of the 270 s wave carries `fires_on_civilians` and fires on the residents' ground when no KDF unit is in reach | expressible today, **first shipped use** of E6 (D18 allows; no Conduct cost). HOLD: it must not leak the passive control (a cell that reaches a muster downs residents with no one to rescue); `playtest` P-II-3 |
| T-II-3 | The barricade cells walk when the observer falls | **approximate only**: `casualties_pct` is global and the observer's walk already uses it; not scripted |

### 4.6 Gap report and playtest asks

| gap | smallest proposal | owner |
|---|---|---|
| a resident down, the barricade destroyed | `civilian_down`, `structure_destroyed` (§1.3) | `sim-guard` |
| `capture` can be held by a drone | `ground_only` in the schema | `sim-guard` |

**Playtest asks.**
- **P-II-1 (the leak):** across 30 seeds the passive control has **zero** `evacuated` events (done: 0 of 120). Re-run it after any move of the barricade crew, a muster or the mortar.
- **P-II-2:** the plan wins 30/30 with the slowest win clearing 840 s by 120 s and 20%; 16 and 24 are reached on what fraction of seeds (crude plan: 16 to 19 across); Conduct never under 50.
- **P-II-3:** T-II-2 on and off; the ladder's monotone check.
- The Eitan carries residents (G-MS4): a plan that parks it at a muster must be counted correctly at the refuge.
- Is the barricade ever worth four demolish orders, given F-MS-5?
- The marked watch (I's carry) against an unmarked: is II easier, not harder.

### 4.7 Copy-ready fragments

**`starting_force`**

```json ms2.starting_force
[
  {"unit": "inf_squad", "count": 3, "at": [44.5, 21.5], "from_ledger": true},
  {"unit": "at_team", "count": 1, "at": [44.5, 23.5], "from_ledger": true},
  {"unit": "mortar_team", "count": 1, "at": [46.5, 23.5]},
  {"unit": "sniper_team", "count": 1, "at": [43.5, 20.5]},
  {"unit": "mbt_lavi", "count": 1, "at": [41.5, 22.5]},
  {"unit": "apc_eitan", "count": 1, "at": [41.5, 19.5]},
  {"unit": "demo_squad", "count": 1, "at": [45.5, 25.5]},
  {"unit": "inf_medic_squad", "count": 1, "at": [46.5, 19.5]},
  {"unit": "recon_drone", "count": 1, "at": [44.5, 18.5]}
]
```

**`resources`, `field_works`, `structures`**

```json ms2.resources
{
  "logistics_start": 400,
  "logistics_rate_per_min": 100,
  "income_zones": [
    {
      "zone": "ring_road",
      "rate_per_min": 20
    },
    {
      "zone": "cut_crossing",
      "rate_per_min": 12
    }
  ],
  "intel_start": 100
}
```

```json ms2.structures
[
  {"type": "camp", "at": [42, 24], "size": [2, 2]}
]
```

**`roe`**

```json ms2.roe
{
  "enabled": true,
  "flagged_zones": [
    "city_south"
  ],
  "fail_below": 50
}
```

**`civilians`**

```json ms2.civilians
{
  "refuge": "refuge_point",
  "figures": "adults",
  "groups": [
    {
      "unit": "civilians",
      "count": 12,
      "at": [
        27.5,
        30.5
      ],
      "group": "res_mid"
    },
    {
      "unit": "civilians",
      "count": 9,
      "at": [
        20.0,
        26.0
      ],
      "group": "res_ring"
    },
    {
      "unit": "civilians",
      "count": 9,
      "at": [
        8.5,
        30.5
      ],
      "group": "res_west"
    }
  ]
}
```

**`objectives`**

```json ms2.objectives
[
  {"id": "take_ring", "type": "capture", "primary": true, "target": "ring_road", "seconds": 20, "text": "Take the ring road junction", "say": {"speaker": "shai", "text": "The junction is ours. Everything that goes round this city now goes past us."}},
  {"id": "residents_south", "type": "evacuate_before", "primary": true, "target": "cut_refuge", "count": 16, "seconds": 330, "group": ["res_mid", "res_ring", "res_west"], "text": "Get sixteen residents south of the Cut in five and a half minutes", "say": {"speaker": "idit", "text": "Sixteen south of the Cut. The rest are still north of it, and the clock has not stopped."}, "say_on_fail": {"speaker": "shai", "text": "Five and a half minutes, and fewer than sixteen crossed. Whoever is still north of the Cut is not ours to walk now."}},
  {"id": "most_of_them", "type": "evacuate_before", "primary": false, "target": "cut_refuge", "count": 24, "seconds": 330, "group": ["res_mid", "res_ring", "res_west"], "clock": false, "text": "Get twenty-four residents south of the Cut", "say": {"speaker": "idit", "text": "Twenty-four across. That is most of the city's south edge, and I will give brigade the number myself."}, "say_on_fail": {"speaker": "idit", "text": "Fewer than twenty-four crossed. I have the number, and it goes in the book with the rest."}},
  {"id": "the_observer", "type": "eliminate_hvt", "primary": false, "target": "ms_observer", "text": "Kill the observer in the customs house", "say": {"speaker": "idit", "text": "The customs house is quiet. Their mortar fires on what its own crew can see now, and that is not much."}, "say_on_fail": {"speaker": "idit", "text": "He is out by the harbour. Their mortar keeps its eyes, and I do not get him back."}}
]
```

**`enemy.garrison`**

```json ms2.garrison
[
  {"unit": "militia_cell", "count": 1, "at": [12.5, 27.5], "stance": {"kind": "garrison", "building": [12, 27]}, "group": "ring"},
  {"unit": "militia_cell", "count": 1, "at": [23.5, 27.5], "stance": {"kind": "garrison", "building": [23, 27]}, "group": "ring"},
  {"unit": "atgm_cell", "count": 1, "at": [16.5, 25.5], "stance": {"kind": "hold_position"}, "group": "ring"},
  {"unit": "rpg_team", "count": 1, "at": [24.5, 33.5], "stance": {"kind": "ambush", "tiles": 4}, "group": "ring"},
  {"unit": "militia_cell", "count": 2, "at": [17.5, 36.0], "stance": {"kind": "hold_position"}, "group": "barricade"},
  {"unit": "militia_cell", "count": 1, "at": [15.5, 30.5], "stance": {"kind": "garrison", "building": [15, 31]}, "tag": "ms_observer", "group": "observer"},
  {"unit": "mortar_crew", "count": 1, "at": [11.5, 25.5], "stance": {"kind": "hold_position"}, "group": "mortar"},
  {"unit": "militia_cell", "count": 1, "at": [22.5, 22.5], "stance": {"kind": "ambush", "tiles": 5}, "tag": "ms_edge_watch", "group": "edge_watch"},
  {"unit": "militia_cell", "count": 1, "at": [22.5, 34.5], "stance": {"kind": "ambush", "tiles": 5}, "tag": "ms_edge_watch", "group": "edge_watch"}
]
```

**`enemy.waves`**

```json ms2.waves
[
  {"at_seconds": 150, "to": "junction", "units": [{"unit": "militia_cell", "count": 3, "from": "harbour_w", "group": "w1"}, {"unit": "charge_squad", "count": 1, "from": "harbour_w", "group": "w1"}], "say": {"speaker": "idit", "text": "Four from the harbour side for the junction, one of them a charge squad."}},
  {"at_seconds": 270, "to": "junction", "units": [{"unit": "militia_cell", "count": 2, "from": "coast_north", "group": "w2"}, {"unit": "rpg_team", "count": 1, "from": "coast_north", "group": "w2"}], "say": {"speaker": "idit", "text": "Three more down from the north end of the coast road, for the junction. That is the last I can see coming."}}
]
```

**`triggers`** (core)

```json ms2.triggers
[
  {"id": "ms2_mid_gathers", "label": "Residents gather by the east road gap", "on": {"kind": "timer_s", "value": 2}, "do": {"kind": "withdraw_to", "group": "res_mid", "to": "muster_mid"}},
  {"id": "ms2_ring_gathers", "label": "Residents gather behind the barricade", "on": {"kind": "timer_s", "value": 3}, "do": {"kind": "withdraw_to", "group": "res_ring", "to": "muster_ring"}},
  {"id": "ms2_west_gathers", "label": "Residents gather by the coast road", "on": {"kind": "timer_s", "value": 4}, "do": {"kind": "withdraw_to", "group": "res_west", "to": "muster_west"}},
  {"id": "ms2_ring_reacts", "label": "The ring is closing on the junction", "on": {"kind": "zone_entered", "zone": "ring_road"}, "do": {"kind": "commit", "group": "ring", "to": "junction"}, "say": {"speaker": "idit", "text": "The ring's cells are coming off their posts for the junction. They know what it is worth."}},
  {"id": "ms2_observer_moves", "label": "The observer is leaving the customs house", "on": {"kind": "casualties_pct", "value": 40}, "do": {"kind": "withdraw_to", "group": "observer", "to": "harbour_w"}, "say": {"speaker": "idit", "text": "The observer is out of the customs house and walking west for the harbour. If he gets there he is gone."}},
  {"id": "ms2_observer_gone", "on": {"kind": "group_in_zone", "group": "observer", "zone": "observer_out"}, "do": {"kind": "remove", "group": "observer"}},
  {"id": "ms2_taken_mid", "on": {"kind": "timer_s", "value": 332}, "do": {"kind": "remove", "group": "res_mid", "zone": "north_of_cut"}, "say": {"speaker": "idit", "text": "Five and a half minutes. Whoever was still north of the Cut has been taken, and I have the number."}},
  {"id": "ms2_taken_ring", "on": {"kind": "timer_s", "value": 332}, "do": {"kind": "remove", "group": "res_ring", "zone": "north_of_cut"}},
  {"id": "ms2_taken_west", "on": {"kind": "timer_s", "value": 332}, "do": {"kind": "remove", "group": "res_west", "zone": "north_of_cut"}},
  {"id": "ms2_ring_through", "label": "The road at the ring road gap is open", "on": {"kind": "group_in_zone", "group": "res_ring", "zone": "ring_gap"}, "do": {"kind": "spawn"}, "say": {"speaker": "shai", "text": "The road is open. Walk them through before anything else closes it."}},
  {"id": "ms2_mortar_opens", "label": "Their mortar has opened up", "on": {"kind": "group_fired", "group": "mortar"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "That is their mortar. Fewer of ours beside the crowd, fewer rounds."}}
]
```

**`triggers`** (ambient lore, optional: labels are proposals for `narrative-designer`)

```json ms2.triggers.lore
[
  {"id": "ms2_lore_cut", "label": "The Cut, the road south that everyone knows", "on": {"kind": "zone_entered", "zone": "cut_crossing"}, "do": {"kind": "spawn"}, "say": {"speaker": "shai", "text": "The Cut again. It was a checkpoint in the first winter, and it is still the only road south that everybody knows."}},
  {"id": "ms2_lore_customs", "label": "The customs house stands over the south quay", "on": {"kind": "zone_entered", "zone": "customs_yard"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "The customs house is the tallest thing on the south quay. Whoever stands in it sees the crossing, and that is why it is lived in."}}
]
```

Not in the fragments, from the sheets: `name`, `briefing`, `briefing_sections`, `debrief`, `aftermath`; `town`; `phase` `clearance`; `target_minutes` 7; `time_limit_s` 840; `start_layout` `assembly`; `start_front` `W`; `map` `{"file": "mina_sahil_2", "time_of_day": "day", "player_start": [44, 22]}`; `enemy.faction`; `ledger` `requires` ['roster.surviving_units', 'intel.marked_positions'] / `produces` ['roster.surviving_units', 'roe.mission_ratings', 'campaign.completed_missions', 'campaign.mission_results', 'civ.settlements_evacuated'].


---

## 5. MS III: `mina_sahil_3_clearance` · The Harbour

Phase `clearance`, day, **Colonel**, requires **R**, produces **R M C X I E**, `target_minutes` 7, `time_limit_s` 840, `assembly` facing W, `player_start` [28,22]. Economy: a camp at (31,24), 500 + 100/min, income `harbour_square` 20 and `ring_junction` 12, `intel_start` 100, field works 1 intel centre and 1 outpost. Twelve quay residents, adults only, a secondary. **The D9's road to the quay, who cuts the berms, and whether anyone looks into the harbour mouth.**

### 5.1 Flags

| flag | meaning in the fiction |
|---|---|
| `take_square` | 20 s held at the square, no enemy body within 6 tiles of a KDF unit in it |
| `clear_quay` | the 12 structures of the works are down (5 by the blade, 7 berm tiles by order); fails at 360 s |
| `keep_the_harbour` | Conduct lost has not passed 10 |
| `last_cell` | both bodies of the cell in the harbour mouth identified; **carries** into IV; the tag enters the ledger on the first |
| `quay_families` | 8 of the 12 in `quay_refuge`; fails nothing |
| `ms3_cellar_opens`, `ms3_square_reacts`, `ms3_mortar_opens` | the cellar cells are up; the square's garrison is out; the mortar has fired |

### 5.2 ECA rows

| event | IF | THEN | cue bound (narrative §3.6) | status |
|---|---|---|---|---|
| Start | mission start | title, briefing | `title`, `brief` | live |
| Families gather | `timer_s` 2 / 3 | `withdraw_to` `quay_a` / `quay_b` to `quay_muster` (8,9) | two labels | live |
| The cellar | `zone_entered harbour_works` | `spawn` 2 `militia_cell` hold at (12.5,35.5), group `cellar` | toast + Idit | live |
| The square reacts | `zone_entered harbour_square` | `commit` `square` to `square_point` (10,22) | toast + Idit | live |
| Mortar speaks | `group_fired mortar` | say-only | Idit; rebinds the sheet's `identified` row | live |
| Wave 1 | wave 180 s | 3 `militia_cell` + `charge_squad` from `south_w`, to `square_point` | Idit | live |
| Wave 2 | wave 300 s | 2 `militia_cell` + `rpg_team` from `south_w`, to `works_point` (9,35) | Idit | live |
| Square / quay | `take_square` / `clear_quay` complete | `say`; `clear_quay` fails at 360 s (lost) | Shai; Idit | live |
| Ceiling | `keep_the_harbour` fails | lost | Shai | live |
| Cell marked | `last_cell` complete | `say`; tag into the ledger | Idit | live |
| Eight off the quay | `quay_families` complete / fails | `say` / `say_on_fail` (fails nothing) | Idit | live |
| Intel centre up | a field work completes | `say` | Idit | engine (`work_complete`); and G-MS5: it cannot see the corner |
| A shed levelled | `structureDestroyed` | `say` | Shai | engine, **and the premise is false** (F-MS-6): struck unless re-aimed at the lane houses |
| *twist* The corner empties | `timer_s` 300 | `withdraw_to` `last_cell` to `cell_move` (21,21) (never a `remove`) | toast + Idit | live, optional |
| *lore* Fish market, north quay | `zone_entered fish_market` / `north_quay` | say-only | Shai / Idit | live, optional |
| End | `missionEnd` | `debrief` | Shai / Idit | live |

### 5.3 AI director

| t | group | what | where | stance |
|---|---|---|---|---|
| 0 | `quay` | 2 `militia_cell` | F tiles (4,32) and (9,33) | `garrison` |
| 0 | `quay` | `atgm_cell` (11.5,35.0); `digger_crew` (12.5,35.5) | the works' east end, 3.0 tiles from the berms and the garden wall | `hold_position` (the design's (8.5,37.5) shot through hesco and three wall tiles in 101 s) |
| 0 | `square` | `militia_cell` | F tile (13,20) | `garrison` |
| 0 | `square` | `rpg_team` (6.5,23.5) | the square's south-west | `ambush` 4 |
| 0 | `mortar` | `mortar_crew` (9.5,21.5) | behind the square's firing position | `hold_position` |
| 0 | `last_cell`, tag `ms_last_cell` | `militia_cell` (2.5,1.5); `atgm_cell` (4.5,1.5) | the harbour mouth, in dead ground | **`ambush` 5** (not the design's `hold_position`: a `hold_position` Kornet fires at anything inside 14 tiles that its side has seen) |
| first KDF unit in `harbour_works` | `cellar` | 2 `militia_cell` | (12.5,35.5) | `hold_position` |
| first KDF unit in `harbour_square` | `square` | commit | to (10,22) | sweep |
| 180 s | `w1` | 3 `militia_cell`, `charge_squad` | `south_w` (2,46) to `square_point`: 27.3 tiles, about 209 s (charge squad 194 s) | attack-move, sweep |
| 300 s | `w2` | 2 `militia_cell`, `rpg_team` | `south_w` to `works_point`: 16.8 tiles, about 318 s | attack-move, sweep |
| 300 s *(twist)* | `last_cell` | withdraw | to (21,21): 33 tiles, about 335 s for the militia, 347 s for the Kornet team | move |

**Pressure curve.** The square is 18.8 tiles from the start and the works 25.6: the dozer's road is 43 s. The square's mortar (9.5,21.5) reaches the north-quay zone's near edge (7.5), `quay_muster` (12.0) and both families' start (13.9 and 14.1), and not the refuge (23.0): it fires on any KDF unit its side has identified near the families, which is the T1-B crossfire and a reason to send few. The cellar opens behind the works on the first entry; the first push (3 + a kamikaze) arrives at the square at about 209 s, the second at the works at about 318 s, when a competent run is cutting the last berms. The cell in the harbour mouth is the quiet part: 8.9 tiles from the families' muster, 16.5 from the square, and out of every shipped sensor's reach (§1.1 G-MS5). **A passive player never raises the berms, the cellar never opens, the families wait more than 4 tiles from any soldier, and `clear_quay` fails at 360 s: 30 of 30, zero `evacuated`, measured.** Intel is 100 + 40 for the square: 10 short of a sweep (F-MS-16).

### 5.4 Map requirements (`mina_sahil_3`)

Grid: `design.md` §3.1 with the band razed and §3.2's `mina_sahil_3` rows (the works on the south quay).

| marker | tile | purpose |
|---|---|---|
| `ms_start`, `camp_exit` | (28,22), (30,24) | start; camp at (31,24) |
| `quay_muster` | (8,9) | the families' muster, outside `quay_refuge` |
| `refuge_point` | (28,8) | `civilians.refuge`, inside `quay_refuge` |
| `last_cell` | (1,1) | documentation of the corner (the placements use `at`) |
| `south_w` | (2,46) | wave spawn on the coast road (4 bodies clear) |
| `cellar` | **(12,35)** | the cellar spawn (design (5,38) sat 0.5 tile from the hesco and the wall) |
| `square_point`, `works_point` | (10,22), **(9,35)** | wave destinations (the design's (8,34) was 2.55 from the sandbags and 2.1 from the hesco) |
| `cell_move` | (21,21) | the twist's destination, the lane in the city edge |

| zone | rect [x,y,w,h] | open | used by |
|---|---|---|---|
| `harbour_square` | [5,18,10,9] | 84 | `take_square`, income 20, trigger |
| `harbour_works` | [3,31,9,7] | 42 | `clear_quay`, trigger (12 structures) |
| `ring_junction` | [16,14,6,5] | 28 | income 12 |
| `north_quay` | [3,4,14,10] | 94 | flagged, lore |
| `fish_market` | [3,17,4,4] | 12 | flagged, lore |
| `quay_refuge` | [26,6,5,5] | 21 | `quay_families` |
| `last_cell_ground` | [0,0,8,4] | 32 | dressing: where the cell sits |

### 5.5 Twists

| id | proposal | class |
|---|---|---|
| T-III-1 | At 300 s the cell in the harbour mouth walks east to the lane in the city edge, where IV will find it (never a `remove`: the carry would die). A late look finds an empty corner; a cell crossing the square is identified in the open anyway | expressible today. Optional, HOLD for `playtest` |
| T-III-2 | The digger crew `digs` a route under the quay and the works gain a mouth | schema + data (`map.tunnels[]`, a `digs` placement, a `collapse` objective) and it adds a primary: **not scripted** |
| T-III-3 | The 180 s wave lands among the families' route | **placement only and false on this map**: `south_w` to the square never nears the north quay; not scripted |

### 5.6 Gap report and playtest asks

| gap | smallest proposal | owner |
|---|---|---|
| the intel centre completing, a shed falling | `work_complete`, `structure_destroyed` | `sim-guard` |
| the D9's bait line is wrong (F-MS-6) | rewrite beats 5 and 6 (N-MS-5) | `narrative-designer` |

**Playtest asks.**
- Passive loses on the 360 s raze and nothing stalls (done: 30/30, no `evacuated`).
- **`last_cell` is findable and not free** (done once: drone at (14,3) 6/6 in 32 s, sniper at (12,4) 6/6 in 78 s, drone at (9,6) 0/6, no search 0/6); read the ladder's time to the locate.
- The dozer's real hazard: the house blocks (20-24, 24-25) and (20-21, 31-32) at 6 each against a ceiling of 10, and the customs house at 3 beside the works' east side.
- Mark the cell in III and read IV (the carry's sign, F-MS-8).
- The families: does the mortar leak them in a passive run (done: no) and a one-shepherd plan lose any (the ladder)?

### 5.7 Copy-ready fragments

**`starting_force`**

```json ms3.starting_force
[
  {"unit": "inf_squad", "count": 3, "at": [30.5, 20.5], "from_ledger": true},
  {"unit": "inf_squad", "count": 1, "at": [30.5, 22.5]},
  {"unit": "at_team", "count": 1, "at": [30.5, 24.5], "from_ledger": true},
  {"unit": "mortar_team", "count": 1, "at": [33.5, 22.5]},
  {"unit": "sniper_team", "count": 1, "at": [33.5, 20.5]},
  {"unit": "mbt_lavi", "count": 1, "at": [28.5, 18.5]},
  {"unit": "ifv_namer", "count": 1, "at": [28.5, 27.5]},
  {"unit": "dozer_d9", "count": 1, "at": [28.5, 22.5]},
  {"unit": "demo_squad", "count": 1, "at": [33.5, 25.5]},
  {"unit": "inf_medic_squad", "count": 1, "at": [34.5, 23.5]},
  {"unit": "recon_drone", "count": 1, "at": [31.5, 19.5]}
]
```

**`resources`, `field_works`, `structures`**

```json ms3.resources
{
  "logistics_start": 500,
  "logistics_rate_per_min": 100,
  "income_zones": [
    {
      "zone": "harbour_square",
      "rate_per_min": 20
    },
    {
      "zone": "ring_junction",
      "rate_per_min": 12
    }
  ],
  "intel_start": 100
}
```

```json ms3.field_works
{
  "kdf_intel_centre": 1,
  "kdf_outpost": 1
}
```

```json ms3.structures
[
  {"type": "camp", "at": [31, 24], "size": [2, 2]}
]
```

**`roe`**

```json ms3.roe
{
  "enabled": true,
  "flagged_zones": [
    "north_quay",
    "fish_market"
  ],
  "flagged_structure_penalty": 3,
  "fail_below": 55
}
```

**`civilians`**

```json ms3.civilians
{
  "refuge": "refuge_point",
  "figures": "adults",
  "groups": [
    {
      "unit": "civilians",
      "count": 6,
      "at": [
        4.5,
        8.5
      ],
      "group": "quay_a"
    },
    {
      "unit": "civilians",
      "count": 6,
      "at": [
        13.5,
        8.0
      ],
      "group": "quay_b"
    }
  ]
}
```

**`objectives`**

```json ms3.objectives
[
  {"id": "take_square", "type": "capture", "primary": true, "target": "harbour_square", "seconds": 20, "text": "Take the harbour square", "say": {"speaker": "shai", "text": "The square is ours. Everything on the quays can be reached from it now, and everything on them can see it."}},
  {"id": "clear_quay", "type": "raze", "primary": true, "target": "harbour_works", "seconds": 360, "by_order": true, "text": "Level the works on the south quay in six minutes", "say": {"speaker": "shai", "text": "The south quay is level. That was the blade's last job in this harbour."}, "say_on_fail": {"speaker": "idit", "text": "Six minutes, and the works on the south quay are still standing. The harbour stays theirs for as long as they do."}},
  {"id": "keep_the_harbour", "type": "no_collateral_above", "primary": true, "threshold": 10, "text": "Lose no more than 10 Conduct", "say_on_fail": {"speaker": "shai", "text": "That is past ten. Something in the harbour came down that was not the order."}},
  {"id": "last_cell", "type": "locate", "primary": false, "target": "ms_last_cell", "carries": true, "text": "Identify whoever holds the harbour mouth", "say": {"speaker": "idit", "text": "Two in the harbour mouth, a rifle cell and a missile team, sitting where nobody looks. They are on the board now, wherever they go next."}},
  {"id": "quay_families", "type": "evacuate_before", "primary": false, "target": "quay_refuge", "count": 8, "seconds": 330, "group": ["quay_a", "quay_b"], "text": "Get eight residents off the north quay to the refuge", "say": {"speaker": "idit", "text": "Eight from the north quay are at the refuge. They had been on that quay through the whole of it."}, "say_on_fail": {"speaker": "idit", "text": "Five and a half minutes. Whoever is still on the north quay is where they have always been, and I have the count."}}
]
```

**`enemy.garrison`**

```json ms3.garrison
[
  {"unit": "militia_cell", "count": 1, "at": [4.5, 32.5], "stance": {"kind": "garrison", "building": [4, 32]}, "group": "quay"},
  {"unit": "militia_cell", "count": 1, "at": [9.5, 33.5], "stance": {"kind": "garrison", "building": [9, 33]}, "group": "quay"},
  {"unit": "atgm_cell", "count": 1, "at": [11.5, 35.0], "stance": {"kind": "hold_position"}, "group": "quay"},
  {"unit": "digger_crew", "count": 1, "at": [12.5, 35.5], "stance": {"kind": "hold_position"}, "group": "quay"},
  {"unit": "militia_cell", "count": 1, "at": [13.5, 20.5], "stance": {"kind": "garrison", "building": [13, 20]}, "group": "square"},
  {"unit": "mortar_crew", "count": 1, "at": [9.5, 21.5], "stance": {"kind": "hold_position"}, "group": "mortar"},
  {"unit": "rpg_team", "count": 1, "at": [6.5, 23.5], "stance": {"kind": "ambush", "tiles": 4}, "group": "square"},
  {"unit": "militia_cell", "count": 1, "at": [2.5, 1.5], "stance": {"kind": "ambush", "tiles": 5}, "tag": "ms_last_cell", "group": "last_cell"},
  {"unit": "atgm_cell", "count": 1, "at": [4.5, 1.5], "stance": {"kind": "ambush", "tiles": 5}, "tag": "ms_last_cell", "group": "last_cell"}
]
```

**`enemy.waves`**

```json ms3.waves
[
  {"at_seconds": 180, "to": "square_point", "units": [{"unit": "militia_cell", "count": 3, "from": "south_w", "group": "w1"}, {"unit": "charge_squad", "count": 1, "from": "south_w", "group": "w1"}], "say": {"speaker": "idit", "text": "Four up the coast road from the south, for the square. One of them is a charge squad."}},
  {"at_seconds": 300, "to": "works_point", "units": [{"unit": "militia_cell", "count": 2, "from": "south_w", "group": "w2"}, {"unit": "rpg_team", "count": 1, "from": "south_w", "group": "w2"}], "say": {"speaker": "idit", "text": "Three more up the coast road, for the south quay this time. The blade is what they are walking at."}}
]
```

**`triggers`** (core)

```json ms3.triggers
[
  {"id": "ms3_quay_a_gathers", "label": "Quay residents gather by the harbour office", "on": {"kind": "timer_s", "value": 2}, "do": {"kind": "withdraw_to", "group": "quay_a", "to": "quay_muster"}},
  {"id": "ms3_quay_b_gathers", "label": "Quay residents come down from the warehouses", "on": {"kind": "timer_s", "value": 3}, "do": {"kind": "withdraw_to", "group": "quay_b", "to": "quay_muster"}},
  {"id": "ms3_cellar_opens", "label": "A cellar under the quay has opened", "on": {"kind": "zone_entered", "zone": "harbour_works"}, "do": {"kind": "spawn", "units": [{"unit": "militia_cell", "count": 2, "at": [12.5, 35.5], "stance": {"kind": "hold_position"}, "group": "cellar"}]}, "say": {"speaker": "idit", "text": "The quay was hollow: a cellar at its south end, and two cells coming up behind the works."}},
  {"id": "ms3_square_reacts", "label": "The square's garrison is coming out", "on": {"kind": "zone_entered", "zone": "harbour_square"}, "do": {"kind": "commit", "group": "square", "to": "square_point"}, "say": {"speaker": "idit", "text": "The square's garrison is out of its firing position, and the mortar behind it has the square laid."}},
  {"id": "ms3_mortar_opens", "label": "Their mortar has opened on the square", "on": {"kind": "group_fired", "group": "mortar"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "That is the square's mortar, behind the firing position. Anything of ours near the quay families gives it a reason to fire there."}}
]
```

**`triggers`** (twists, optional: each is its own `HOLD` until `playtest` has read it)

```json ms3.triggers.twist
[
  {"id": "ms3_cell_moves", "label": "Movement at the harbour mouth", "on": {"kind": "timer_s", "value": 300}, "do": {"kind": "withdraw_to", "group": "last_cell", "to": "cell_move"}, "say": {"speaker": "idit", "text": "The harbour mouth is emptying. Whatever was in it is moving, and if I had not seen it there I will not see it now."}}
]
```

**`triggers`** (ambient lore, optional: labels are proposals for `narrative-designer`)

```json ms3.triggers.lore
[
  {"id": "ms3_lore_fish", "label": "The fish market, flagged", "on": {"kind": "zone_entered", "zone": "fish_market"}, "do": {"kind": "spawn"}, "say": {"speaker": "shai", "text": "The fish market. The sheds are flagged, and nothing in them is the target."}},
  {"id": "ms3_lore_quay", "label": "The north quay, lived on", "on": {"kind": "zone_entered", "zone": "north_quay"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "The harbour office has been shut since the first winter. Nobody has used the north quay for anything but living on it since."}}
]
```

Not in the fragments, from the sheets: `name`, `briefing`, `briefing_sections`, `debrief`, `aftermath`; `town`; `phase` `clearance`; `target_minutes` 7; `time_limit_s` 840; `start_layout` `assembly`; `start_front` `W`; `map` `{"file": "mina_sahil_3", "time_of_day": "day", "player_start": [28, 22]}`; `enemy.faction`; `ledger` `requires` ['roster.surviving_units'] / `produces` ['roster.surviving_units', 'roe.mission_ratings', 'campaign.completed_missions', 'campaign.mission_results', 'intel.marked_positions', 'civ.settlements_evacuated'].


---

## 6. MS IV: `mina_sahil_4_clearance` · The Line

Phase `clearance`, day, **Colonel**, requires **R I**, produces **R M C X H**, `target_minutes` 6, `time_limit_s` 720, **`start_layout` `authored`** (an `assembly` would re-lay each cluster in place and is wrong for four forward posts; every starting placement carries `facing_deg` 180, toward the west the probes come from, GH-3126), `player_start` [31,19]. **No economy**: no camp, no Logistics, `intel_start` 200 (two smoke screens; smoke is free of Conduct, G-MS7). Eight taken, adults only. **Who stands at the north crossing and when, the order and the road by which four forward posts come back past the last cell, and whether to answer fire out of a flagged city.** The last mission of the campaign.

### 6.1 Flags

| flag | meaning in the fiction |
|---|---|
| `back_behind` | the escort: every surviving tagged forward unit stands in `behind_line` (x >= 26) **and** `the_hour` and `bring_them_in` are complete; read each tick, never latched; fails the tick one of the four is dead |
| `the_hour` | 330 s; completes whatever happens; the clock the strip shows |
| `bring_them_in` | six of the eight in `line_refuge` by 330 s; **`hostages`**: the count (6) is what the ledger and the board get |
| `every_one` | all eight (secondary, no flag: a second flagged objective would add its count) |
| `the_terms` | Conduct lost has not passed 10 |
| `ms4_first_walk`, `ms4_second_walk` | the first and second four are walking to the handover (2 s and 180 s) |
| `ms4_the_hour` ... `_road` | the cells fall back, one group a second from 330 s (only the first fires on a win) |
| `ms4_cell_opens` | the last cell has fired at anything, a structure included |
| `ms4_north_cue` | a KDF unit stands in `north_crossing` |

### 6.2 ECA rows

| event | IF | THEN | cue bound (narrative §4.6) | status |
|---|---|---|---|---|
| Start | mission start | title, `dispatch`, briefing | `title`, `dispatch`, `brief` | live |
| First four walk | `timer_s` 2 | `withdraw_to` `taken_first` to `handover` (21,4): 16.7 tiles, 21 s | toast + Idit | live |
| A unit over the crossing | `zone_entered north_crossing` | say-only | Shai | live (the sheet: `engine`) |
| Probe 1 | wave 60 s | 2 `militia_cell` + `rpg_team` from `probe_sw` (2,46) to `quay_post` (10,33): about 79 s | Idit | live |
| Probe 2 | wave 150 s | **4 `militia_cell`** from `probe_w` (3,16) to `line_mid` (21,16): about 169 s | Idit (N-MS-6) | live |
| Second four walk | `timer_s` 180 | `withdraw_to` `taken_second` to `handover`: 11.7 tiles, 15 s | toast + Idit | live |
| Probe 3 | wave 240 s | 3 `militia_cell` + `atgm_cell` from `probe_s` (8,46) to `line_s` (21,29): about 267 s (the Kornet team 276 s) | Idit | live |
| The cell fires | `group_fired last_cell` | say-only | Idit (N-MS-7) | live |
| Countdown *(recommended)* | `timer_s` 300 | say-only | Shai (N-MS-8) | live, optional |
| **The hour** | `timer_s` 330 | `withdraw_to` `p1` to `probe_sw` | toast + Shai | live |
| The cells leave | `timer_s` 331 / 332 / 333 | `withdraw_to` `p2` to `probe_w`, `p3` to `probe_s`, `last_cell` to `cell_fall` (4,24) | three labels | live (never fire on a win) |
| Six in | `bring_them_in` complete / fails 330 s | `say` / `say_on_fail` (lost) | Idit / Shai | live |
| All eight | `every_one` complete | `say` | Idit | live |
| The Line held | `back_behind` complete / a forward unit lost | `say` (the last line on the bar) / `say_on_fail` (lost) | Shai / Idit | live |
| Ceiling | `the_terms` fails | lost | Shai | live |
| A resident arrives | `evacuated` | the tallies count | `clear (n)` | live |
| Smoke called | the support call | `say` | Shai | engine (`support_called`) |
| A heavy round into the city | the `roe` deduction | `say` | Shai | engine (`conduct_lost`) |
| *strict hour* | `timer_s` 330 | silent `remove` of `forward_force` with `do.zone west_of_line` | the escort's `say_on_fail` | live, **a tone decision** (§6.5) |
| *lore* The middle crossing | `zone_entered crossing_mid` | say-only | Shai | live, optional |
| End | `missionEnd` | `debrief`, `aftermath`, the closing exchange (`app`) | Idit; narrator; Idit/Shai | live; the closing exchange HOLD (`app`) |

### 6.3 AI director

| t | group | what | where | stance |
|---|---|---|---|---|
| 0 | `last_cell`, tag `ms_last_cell` | `militia_cell` (22.0,26.5); `atgm_cell` (21.0,27.5) | the corridor between the square and the south crossing; 3.0 and 4.0 tiles from the T-wall | `ambush` 5. **Marked in III they spawn identified and as plain units** |
| 60 s | `p1` | 2 `militia_cell`, `rpg_team` | `probe_sw` to `quay_post`: 18.1 tiles | attack-move, sweep: follows what it has seen |
| 150 s | `p2` | 4 `militia_cell` | `probe_w` to `line_mid`: 18.0 tiles | as above |
| 240 s | `p3` | 3 `militia_cell`, `atgm_cell` | `probe_s` to `line_s`: 25.3 tiles | as above |
| 330 / 331 / 332 / 333 s | `p1` / `p2` / `p3` / `last_cell` | withdraw | to `probe_sw`, `probe_w`, `probe_s`, `cell_fall` | move |

Every placement, wave and marker is **west and south of row 14** and at least 11.0 tiles from the taken's route (the nearest is `line_mid`, rifles 7); no weapon in the roster has splash, none can target a civilian (A-IV-3). `p2` was `charge_squad` in the design (F-MS-10).

**Pressure curve.** The forward four are 10 to 21 s from a crossing if they go at once (F-MS-12), so the mission is not about distance. The taken walk themselves to the handover (21 s and, from 180 s, 15 s) and wait there more than 4 tiles from every soldier; the nearest shepherd is the sniper (22 s) or a ledger squad (23 s), and a shepherd within 4 tiles walks a person out on a 12 s walk to the refuge, so the six are in by about 45 s and the second four by about 210 s if someone is there at 195 s. The probes arrive at 79, 169 and 267 s and **follow the units they have seen through the crossings**: a retreat sits the force behind a 34-tile wall with three two-tile gaps and a seven-tile Cut, and the fight is at the gaps. The last cell is the one thing on the road back: a squad passes within 3 to 5 tiles of it, so unmarked it springs on the first unit that does, marked it is a plain unit that the sniper (17.3 from its start, in range after one move) can pick off at no Conduct. **A passive player stands still: the heavy units fire into the flagged city and `the_terms` fails at 161 to 274 s (21 of 30), or a forward unit dies first (9 of 30); the taken wait at the handover and `bring_them_in` is the backstop at 330 s: zero `evacuated` in 30 seeds, measured.**

### 6.4 Map requirements (`mina_sahil_4`)

Grid: `design.md` §3.1 with the band razed, and the Line: `T` on x = 25 on every row 0 to 40 except the crossings (rows 3, 4, 16, 17, 29, 30), **the garden wall keeping its `=` at (25,39)**: 34 `T`. South of row 40 the Cut runs under the Line's end (x = 25, rows 41 to 47 open) and is the fourth way back. `t_wall` is `per_tile`, 900 hp: IV fields no dozer.

| marker | tile | purpose |
|---|---|---|
| `release_n` | (7,1) | documentation of the first four's start (the placements use `at`) |
| `handover` | (21,4) | the muster: outside `line_refuge` (E13 a) |
| `refuge_point` | (30,3) | `civilians.refuge`, inside `line_refuge` |
| `probe_sw`, `probe_w`, `probe_s` | (2,46), (3,16), (8,46) | wave spawns (4 bodies clear) and the cells' fall-back |
| `quay_post` | (10,33) | P1's destination, also the Namer's start tile |
| `line_mid`, `line_s` | **(21,16), (21,29)** | P2 and P3 destinations, 3.5 tiles from the wall (the design's (24,16) and (24,29) sat 0.7 from it, so an idle cell cuts the Line) |
| `cell_fall` | (4,24) | where the last cell goes at 333 s: 18.8 tiles, 20 s (new; the design said "its entry marker") |

| zone | rect [x,y,w,h] | open | used by |
|---|---|---|---|
| `behind_line` | [26,0,22,48] | 996 | the escort's destination |
| `beyond_line` | [3,4,22,35] | 652 | flagged (a heavy miss bills 3 per 10 s) |
| `line_refuge` | [28,1,5,5] | 23 | both evacuations |
| `north_crossing` | [20,1,8,6] | 32 | the cue |
| `crossing_mid` | [23,15,4,4] | 12 | lore |
| `west_of_line` | [0,0,26,48] | n/a | the strict-hour `remove` only (includes the crossing column) |

### 6.5 Twists, and the strict hour

| id | proposal | class |
|---|---|---|
| T-IV-1 | **The strict hour.** At 330 s a silent `remove` of `forward_force` with `do.zone west_of_line` takes any forward unit still west of x = 26, and `back_behind` fails the same tick ("We have lost one of the forward four"). It makes "behind the Line by the hour" true, closes R-7, and costs a competent player nothing (the four are home in 10 to 21 s) | **expressible today**; trigger `ms4_hour_strict`. The feed prints "<unit> taken" for each, which is a KDF unit taken: a tone decision for the lead, **default off**. Measured: units that stay forward die before 330 s anyway (320 s, `back_behind`) |
| T-IV-2 | One probe does not fall back at the hour (omit `ms4_the_hour_south`) | expressible today and **near-invisible**: a win ends on the hour tick. Not recommended |
| T-IV-3 | A third release of the taken at 270 s | expressible today (`timer_s`, a third group); it changes "eight" in the briefing, two objectives, the debrief and the board: LD-4's sibling, not scripted |
| T-IV-4 | Option B, *Hold the Line*: the forward four start behind the Line | legal today (`until` with units inside the zone, GH-1439 R7). The fallback if the withdrawal cannot be made 30/30 |
| T-IV-5 | The posts must stand until the second group has crossed (the design's T1) | **engine** (G-MS2) |

### 6.6 Gap report and playtest asks

| gap | smallest proposal | owner |
|---|---|---|
| G-MS1 the strict hour | `seconds` on `escort` (or T-IV-1 as it stands) | `sim-guard` / the lead |
| G-MS3 the board writes 6 | write `evacuatedFor(group)` at the end; max over flagged | `sim-guard`, `content-validator` |
| G-MS2 posts that must stand | an objective that fails on leaving a zone | `sim-guard` |
| smoke, heavy round, `world.taken` | `support_called`, `conduct_lost`; `world.taken` 24 to 32 with this town | `sim-guard`, `mission-author` |

**Playtest asks (the town's hardest).**
- **The restraint puzzle (F-MS-11):** the winning plan parks the Lavi, the Namer, the `mortar_team` and the `at_team` beyond reach and holds the wall with rifles and the sniper. Is it found by the ladder's plans, and is the naive attack-move lost on `the_terms` or a forward loss?
- **Zero of the eight downed or removed by any side, across 30 seeds of every plan and control** (done for passive: 0; no enemy can reach them).
- **Does an immediate retreat trivialise the first minute?** If it does, the levers are placements (the cell's position, the Namer's start further south), never tuning.
- **The carry's sign:** mark the cell in III and read IV's win rate (crude plan: unmarked 11/20, marked 13/20 at the shipped position; 3/16 marked at the design's).
- **Does a probe cut the Line?** A cell idle within 2.5 tiles of a `T` tile cuts it with a Kornet in about 60 to 90 s; the shipped markers are 3.5 tiles clear, the last cell 3.0.
- **Does a smoke disc at a crossing stop a probe's sight?** (G-MS7: free of Conduct; the effect is unmeasured.)
- Time: the slowest win is 330 s by construction; `time_limit_s` 720 clears it by 390 s.

### 6.7 Copy-ready fragments

**`starting_force`**

```json ms4.starting_force
[
  {"unit": "inf_squad", "count": 1, "at": [9.5, 21.5], "tag": "forward_force", "group": "forward_force"},
  {"unit": "inf_squad", "count": 1, "at": [12.5, 24.5], "tag": "forward_force", "group": "forward_force"},
  {"unit": "mbt_lavi", "count": 1, "at": [16.5, 14.5], "tag": "forward_force", "group": "forward_force"},
  {"unit": "ifv_namer", "count": 1, "at": [10.5, 33.5], "tag": "forward_force", "group": "forward_force"},
  {"unit": "inf_squad", "count": 2, "at": [30.5, 20.5], "from_ledger": true},
  {"unit": "at_team", "count": 1, "at": [30.5, 28.5], "from_ledger": true},
  {"unit": "sniper_team", "count": 1, "at": [28.5, 10.5]},
  {"unit": "mortar_team", "count": 1, "at": [31.5, 24.5]},
  {"unit": "inf_medic_squad", "count": 1, "at": [30.5, 16.5]}
]
```

**`resources`, `field_works`, `structures`**

```json ms4.resources
{
  "intel_start": 200
}
```

**`roe`**

```json ms4.roe
{
  "enabled": true,
  "flagged_zones": [
    "beyond_line"
  ],
  "flagged_structure_penalty": 3
}
```

**`civilians`**

```json ms4.civilians
{
  "refuge": "refuge_point",
  "figures": "adults",
  "groups": [
    {
      "unit": "civilians",
      "count": 4,
      "at": [
        6.5,
        0.5
      ],
      "group": "taken_first"
    },
    {
      "unit": "civilians",
      "count": 4,
      "at": [
        11.5,
        0.5
      ],
      "group": "taken_second"
    }
  ]
}
```

**`objectives`**

```json ms4.objectives
[
  {"id": "back_behind", "type": "escort", "primary": true, "target": "forward_force", "zone": "behind_line", "fail_after_losses": 1, "until": ["the_hour", "bring_them_in"], "text": "Bring the forward force back behind the Line", "say": {"speaker": "shai", "text": "Everyone is behind the Line. Nothing of ours stands west of it."}, "say_on_fail": {"speaker": "idit", "text": "We have lost one of the forward four. The terms were for everything of ours, and that one is not coming back across."}},
  {"id": "the_hour", "type": "survive_until", "primary": true, "seconds": 330, "text": "Hold until the hour"},
  {"id": "bring_them_in", "type": "evacuate_before", "primary": true, "target": "line_refuge", "count": 6, "seconds": 330, "group": ["taken_first", "taken_second"], "hostages": true, "clock": false, "text": "Bring six of the eight to the refuge behind the Line", "say": {"speaker": "idit", "text": "Six in from the north crossing. Whoever is still at the handover has until the hour, and it is the same walk."}, "say_on_fail": {"speaker": "shai", "text": "The hour, and fewer than six came in. The rest are still at the crossing, on the far side of the Line."}},
  {"id": "the_terms", "type": "no_collateral_above", "primary": true, "threshold": 10, "text": "Lose no more than 10 Conduct", "say_on_fail": {"speaker": "shai", "text": "That is past ten. A round went into the houses on the far side of the Line, and the terms counted it."}},
  {"id": "every_one", "type": "evacuate_before", "primary": false, "target": "line_refuge", "count": 8, "seconds": 330, "group": ["taken_first", "taken_second"], "clock": false, "text": "Bring all eight to the refuge", "say": {"speaker": "idit", "text": "All eight are in. That is every one the terms named."}}
]
```

**`enemy.garrison`**

```json ms4.garrison
[
  {"unit": "militia_cell", "count": 1, "at": [22.0, 26.5], "stance": {"kind": "ambush", "tiles": 5}, "tag": "ms_last_cell", "group": "last_cell"},
  {"unit": "atgm_cell", "count": 1, "at": [21.0, 27.5], "stance": {"kind": "ambush", "tiles": 5}, "tag": "ms_last_cell", "group": "last_cell"}
]
```

**`enemy.waves`**

```json ms4.waves
[
  {"at_seconds": 60, "to": "quay_post", "units": [{"unit": "militia_cell", "count": 2, "from": "probe_sw", "group": "p1"}, {"unit": "rpg_team", "count": 1, "from": "probe_sw", "group": "p1"}], "say": {"speaker": "idit", "text": "Three out of the south end of the coast road, for the Namer on the south quay. It is the nearest of ours to them."}},
  {"at_seconds": 150, "to": "line_mid", "units": [{"unit": "militia_cell", "count": 4, "from": "probe_w", "group": "p2"}], "say": {"speaker": "idit", "text": "Four from the harbour side for the middle crossing. They want the crossing, not the square."}},
  {"at_seconds": 240, "to": "line_s", "units": [{"unit": "militia_cell", "count": 3, "from": "probe_s", "group": "p3"}, {"unit": "atgm_cell", "count": 1, "from": "probe_s", "group": "p3"}], "say": {"speaker": "idit", "text": "Four up from the south for the south crossing, and a missile team with them. That is the last probe I expect before the hour."}}
]
```

**`triggers`** (core)

```json ms4.triggers
[
  {"id": "ms4_first_walk", "label": "The first group is walking to the crossing", "on": {"kind": "timer_s", "value": 2}, "do": {"kind": "withdraw_to", "group": "taken_first", "to": "handover"}, "say": {"speaker": "idit", "text": "The first four are walking to the north crossing from the harbour mouth. Nobody is walking with them."}},
  {"id": "ms4_second_walk", "label": "The second group is walking to the crossing", "on": {"kind": "timer_s", "value": 180}, "do": {"kind": "withdraw_to", "group": "taken_second", "to": "handover"}, "say": {"speaker": "idit", "text": "Four more, walking to the north crossing. They come in the same way the first four did."}},
  {"id": "ms4_the_hour", "label": "The hour: the cells are falling back", "on": {"kind": "timer_s", "value": 330}, "do": {"kind": "withdraw_to", "group": "p1", "to": "probe_sw"}, "say": {"speaker": "shai", "text": "That is the hour. Hold your fire on everything west of the Line."}},
  {"id": "ms4_the_hour_mid", "label": "The cells leave the middle crossing", "on": {"kind": "timer_s", "value": 331}, "do": {"kind": "withdraw_to", "group": "p2", "to": "probe_w"}},
  {"id": "ms4_the_hour_south", "label": "The cells leave the south crossing", "on": {"kind": "timer_s", "value": 332}, "do": {"kind": "withdraw_to", "group": "p3", "to": "probe_s"}},
  {"id": "ms4_the_hour_road", "label": "The cell on the road back is leaving it", "on": {"kind": "timer_s", "value": 333}, "do": {"kind": "withdraw_to", "group": "last_cell", "to": "cell_fall"}},
  {"id": "ms4_cell_opens", "label": "The road back is under fire", "on": {"kind": "group_fired", "group": "last_cell"}, "do": {"kind": "spawn"}, "say": {"speaker": "idit", "text": "That is the cell from the harbour mouth, on the road from the square."}},
  {"id": "ms4_north_cue", "label": "A unit is over the north crossing", "on": {"kind": "zone_entered", "zone": "north_crossing"}, "do": {"kind": "spawn"}, "say": {"speaker": "shai", "text": "You are over the north crossing. Stay until they reach you, and then walk in behind them."}}
]
```

**`triggers`** (twists, optional: each is its own `HOLD` until `playtest` has read it)

```json ms4.triggers.twist
[
  {"id": "ms4_hour_warning", "label": "Thirty seconds to the hour", "on": {"kind": "timer_s", "value": 300}, "do": {"kind": "spawn"}, "say": {"speaker": "shai", "text": "Thirty seconds to the hour. Hold your fire on everything west of the Line when it comes."}}
]
```

**`triggers`** (ambient lore, optional: labels are proposals for `narrative-designer`)

```json ms4.triggers.lore
[
  {"id": "ms4_lore_crossing", "label": "The middle crossing, where the firing line stood", "on": {"kind": "zone_entered", "zone": "crossing_mid"}, "do": {"kind": "spawn"}, "say": {"speaker": "shai", "text": "This is where the firing line stood when we came in. Now it is the Line, and the far side of it is not ours to stand on."}}
]
```

The strict-hour trigger (T-IV-1), **not** in the core set; add it only on the lead's word:

```json ms4.triggers.strict_hour
[
  {"id": "ms4_hour_strict", "on": {"kind": "timer_s", "value": 330}, "do": {"kind": "remove", "group": "forward_force", "zone": "west_of_line"}}
]
```

Not in the fragments, from the sheets: `name`, `dispatch`, `briefing`, `briefing_sections`, `debrief`, `aftermath`, `hostages_place` **`"the Line"`**; `town`; `phase` `clearance`; `target_minutes` 6; `time_limit_s` 720; `start_layout` **`authored`**; `map` `{"file": "mina_sahil_4", "time_of_day": "day", "player_start": [31, 19]}`; `enemy.faction`; `ledger` `requires` ['roster.surviving_units', 'intel.marked_positions'] / `produces` ['roster.surviving_units', 'roe.mission_ratings', 'campaign.completed_missions', 'campaign.mission_results', 'civ.hostages_recovered'].


---

## 7. Gap report

| id | gap | class | smallest proposal | owner | blocks |
|---|---|---|---|---|---|
| **G-10** | `mina_sahil` (and `jurf_nadi`) are not in the `town` enum; `world.json` has no return region; GDD §2's town list | schema + data | enum; `world.json`; GDD §2. **`world.taken` 24 to 32** with this town (and Jurf Nadi's own) | `sim-guard`, `mission-author`, `app` | **all four** (authoring) |
| **G-14** | `world.json` cannot return to a region; MS IV must be the last mission of the last region for `campaignComplete` | schema + app | a `marj_return` region sharing the `marj` outline | `app` | the board, not the missions |
| **G-MS1** | `escort` has no deadline | schema + engine | `seconds` on `escort` with `until`; or T-IV-1 (§6.5) today | `sim-guard` / the lead | nothing |
| **G-MS2** | no "fails on leaving a zone" objective | engine | an objective type, or `hold_for` with a failure on leaving gated on another objective | `sim-guard` | the design's IV T1 only |
| **G-MS3** | the board writes the flagged objective's `count`, and two flagged objectives add | engine (small) | write `evacuatedFor(group)` at the end; max over flagged objectives; `content-validator` refuses two flagged objectives until then | `sim-guard`, `content-validator` | the honesty of the campaign's last number |
| **G-MS8** | no trigger reads corridor state or an objective's progress | engine | `corridor_cut`, `objective_progress` | `sim-guard` | I's T2/T3 and one cue |
| **G-LS-cue** | six cue triggers (§1.3): `work_complete`, `structure_destroyed`, `civilian_down`, `support_called`, `conduct_lost`, `group_identified` | engine (small, local) | one ticket, six `stepTriggers` branches | `sim-guard` | nothing: nine optional lines |
| **G-LS1** | `ground_only` is in the runtime for `capture` and not in the schema; `hold_for` does not read it | schema + engine | schema key; read it in `hold_for` | `sim-guard` | I fields no drone because of it |
| **G-LS2** | `group_fired` counts a shot at a structure | note | document it, or add an `at_units` filter | `sim-guard` | F-MS-8: a marked cell near a wall fires the cue at 0.2 s |
| **G-LS3** | no hold-fire order for the player's heavy units | design question | the lead decides whether IV's restraint puzzle is a positioning problem (as measured) or a stance | the lead | nothing |
| **G-LS4** | the breach rule is a trap for authors | validator | refuse (or warn) an idle side-1 placement or arrival marker within 2.5 tiles of a neutral breachable structure | `content-validator` | F-MS-3 |
| **G-LS5** | no `do.kind: "none"` | cosmetic | the say-only idiom works today | `sim-guard` | nothing |
| **G-12** | a wave cannot come `from` a tunnel | engine | as in `mission-findings.md` | `sim-guard` | not used |
| **G-15** | no sea tile on an arid map | design note | the sea is off-map west | none | not used |

## 8. What `mission-author` must measure, and what I measured in its place

| bar | what I did | what is left |
|---|---|---|
| **84% of fight tiles visible** (`map_visibility.test.ts`, `--draw=<id>`) | **not run**: the instrument reads the shipped GLBs through `@gltf-transform` and is not installed in this worktree. All four maps share one base; the risk is III's north quay (three 4 x 3 warehouses, 2 floors, `height_px` 22), the customs house (II, III), and the lane house blocks at x 20-24 that every route to the band or the junction passes | run the four maps; a map under the floor needs a named exemption or a street moved to the camera side of the tall buildings. `design.md` §3 says no apartment is placed north-west of the junction or the north crossing |
| **E13 4.5-tile clearance** | `authoredForceToGateFailures` returns 0 on all four; **post-layout** (the real runtime, `assembly` applied): nearest ground KDF body to a civilian or muster is II **15.3** tiles, III **17.0**, IV **9.2** (the sniper); the Easier relief at `player_start` is 17.3 from IV's handover | `validate_force_to_gate.test.ts` for the shipped world; every posture |
| **E10 entity budget (<= 160 authored)** | 36 / 58 / 43 / 31; lifetime `entityCount` at the end of a passive run 36 / 58 / 44 / 33 of 256 (no production, no shed wounded) | `playtest` prints the peak lifetime count on the plan (the wounded and the purchases fill the 96 spare slots) |
| **30-seed playtest** | passive 30/30 loses in all four (§0.3); crude plans exist for II and IV only | the ladder: `plans/mina_sahil_1..4.ts`; the plan 30/30 with 120 s and 20% to the limit; Conduct; the unspent 30% (I, II, III purses); the zone income of the passive control is 0; Easier/Harder monotone |
| **passive control: zero evacuated** | **0 `evacuated` and 0 civilians removed in 120 runs** (30 per mission, with the twist and lore triggers on) | keep it as a gate: re-run after any move of a muster, the barricade crew or a mortar |
| the **carries** | measured the sign of IV's (F-MS-8) and that I's `edge_watch` and III's `last_cell` are reachable | read II against a marked and an unmarked watch, IV against a marked and an unmarked cell, on the ladder |
| drone-camp probe | argued (F-MS-2, F-MS-17), not run | add a `recon_drone` to the plan on I and on II/III captures |
| does a probe cut the Line | no hits in the passive control; estimated 60 to 90 s per tile for a Kornet (III's hesco, 600 hp, fell in 41 s) | the escort plan's `structureHit` trace |
| smoke effect | G-MS7 says it is free; the sight effect is unmeasured | one scripted smoke at a crossing |

## 9. Order of work and hand-off for `mission-author`

### 9.0 Precedence: where the design or the sheet and this script disagree, this script wins

| statement | superseded by | why |
|---|---|---|
| design §3.3/§5.1: `supply_entry` (47,3) with `east_rally` (40,9) cuts the convoy | F-MS-1 | the route is 6.0 tiles from (40,9) |
| §5.1: a `recon_drone` in I | F-MS-2 | `hold_for` counts aircraft |
| §5.1: the watch in houses (20,9) and (23,24) | F-MS-7 | one sweep covers 7.7 tiles |
| §5.1: `ms1_line_wakes` commits group `works` by zone | `line_garrison` and `line_guns` are two groups | a zone cannot pick unit types; it would pull the garrison out of its F |
| §5.2: the barricade stalls the ring crowd; the barricade cells at (17.5,37.5) | F-MS-3, F-MS-4 | the crew cuts the wall; the crowd walks round |
| §5.2: the mortar at (8.5,24.5) | F-MS-15 | it does not reach the crossing |
| §5.2: the watch "ambush 5, garrisoned" | one stance per placement | `ambush` |
| §5.2: `north_of_cut` [3,30,30,10] | [0,0,48,41] | the east-road walkers |
| §5.3: the last cell `hold_position` in III | F-MS-8 | it fires at anything inside 14 tiles |
| §5.3: the D9's short road crosses the square | F-MS-6 | it does not |
| §5.3: `works_point` (8,34), `cellar` (5,38), the atgm at (8.5,37.5) | F-MS-3 | the breach rule |
| §5.4: P2 with a `charge_squad` | F-MS-10 | A-IV-3 |
| §5.4: `line_mid` (24,16), `line_s` (24,29), the cell at (22.5,20.5) | F-MS-3, F-MS-8 | the wall; the carry |
| §5.4: the four hour triggers at 330 s | D-MS-N1, §2.1 | stagger 330/331/332/333 |
| §5.4: "its entry marker" for the last cell's fall-back | `cell_fall` (4,24) | a marker must exist |
| narrative §4.3 beat 2 ("by the hour" is not said) | stands | G-MS1 is open; T-IV-1 would make it true |

### 9.1 Order

1. **Schema and world.** `mina_sahil` in the `town` enum (with `jurf_nadi`); `world.json`: the town, in the return region (G-14); `world.taken` +8; GDD §2. Nothing else in `data/campaign/`.
2. **Four maps** from `design.md` §3's grids (flat, `arid`, 48 x 48, no `elevation`), with the markers and zones of §3.4 to §6.4. Run `map_visibility.test.ts` (84%); a failing map goes back to `campaign-designer`.
3. **MS I, II, III**, then **MS IV last**, assembling §3.7 to §6.7. IV needs `start_layout` `authored` and a harness plan; the harness already finds tagged units (`plans/bir_tarsha_4.ts`, G-16 closed).
4. **`tools/src/mina_sahil_doctrine.test.ts`** with the §2.4 pins, each with its mutation run.
5. **`walk_placements.ts` and `walk_mission.ts`** on each; `validate:data`; then `playtest` with the asks at the end of each mission.
6. The breach audit (G-LS4) belongs in `validate:data` before a fifth town does this again.

### 9.2 Text fields (`mission-author`)

Paste from `narrative.md`: four `name`s, four briefings with `briefing_sections`, 20 objective texts (already in the fragments), the `dispatch` for I and IV, the IV `aftermath`, eight `debrief` lines, `hostages_place` `"the Line"`. **Apply §9.3 first.** The Wadi Halam V `aftermath` re-brief is the Jurf Nadi sheet's; the catalogue lines `debrief.closing.1` and `world.complete` are `app`'s.

### 9.3 Narrative deltas this script needs (`narrative-designer`)

| # | where in `narrative.md` | change | why |
|---|---|---|---|
| **N-MS-1** | I beat 3 second sentence; `edge_watch` `say` | *"Its eyes are two cells…"* to *"Two cells in the houses of the city edge are among its eyes…"*; *"the mortar's eyes"* to *"two of the mortar's eyes"* | F-MS-9: any enemy that sees a KDF unit is the mortar's eye |
| **N-MS-2** | I trigger row, mortar `identified` | the row is `live` and binds `group_fired mortar`; the line is unchanged | §1.3 row 2 |
| **N-MS-3** | II `SimEvent` mortar row | *"That is their mortar firing at our soldiers beside the crowd. Fewer of ours there, fewer rounds."* to *"That is their mortar. Fewer of ours beside the crowd, fewer rounds."* | `group_fired` cannot say where it fires |
| **N-MS-4** | II beat 5; `the_observer` `say` and `say_on_fail` | beat 5: the sheet's §9.1 text (*"…Their mortar fires on any soldier it can see there…"* with *"any of them"*). `say`: *"The customs house is quiet. He was the best eye they had on the crossing, and the mortar still fires on whatever the rest of them see."* `say_on_fail`: *"He is out by the harbour. The mortar keeps whatever eyes the rest of them have, and I do not get him back."* | F-MS-9 |
| **N-MS-5** | III beat 5 and the `engine` shed row | beat 5: *"The D9's short road to the works runs between the city edge houses, and a blade stopped there by fire levels what it stands beside, six Conduct a house. The fish market and the north quay are flagged for rounds, not for blades."* The shed row becomes *"A house on the city edge is down, and nobody ordered it. Get the blade off the lane."* Beat 6 stands | F-MS-6 |
| **N-MS-6** | IV P2 `say` | *"…a charge squad with them."* struck: *"Four from the harbour side for the middle crossing. They want the crossing, not the square."* | F-MS-10 |
| **N-MS-7** | IV `group_fired(last_cell)` line | strike *"It was waiting for whoever came back that way."* | it fires on any shot, marked or not, and a marked cell was never waiting |
| **N-MS-8** | IV hour | add a 300 s countdown: label *"Thirty seconds to the hour"*, Shai *"Thirty seconds to the hour. Hold your fire on everything west of the Line when it comes."* The 330 s line stays | F-MS-13: the 330 s line is overwritten on a win |
| **N-MS-9** | labels | proposed here, to approve: the six ambient labels and `ms4_north_cue` / `ms4_hour_warning` / `ms1_mortar_forward` (§3 to §6 fragments); `ms1_mortar_forward`'s line is mine | `validate:data` requires one |
| **N-MS-10** | IV beat 6 | *"You have the Intel for two smoke screens, and the crossings are where they go."* may add *"They cost no Conduct."* | G-MS7 |

None changes a beat count; N-MS-4 and N-MS-5 change a beat's text, so the briefing strings are re-split with a port of `briefingBeats` and re-joined into `briefing_sections` (`validate_briefing.mjs`).

## 10. Verification record

All in the scratchpad (`ms_scratch/`), none under `data/`. The fragments in §3 to §6 were generated from the same Python source that built the scratch missions, so the text and the validated JSON cannot differ.

**1. Schema.** 8 scratch missions (4 base, 4 with the twist and lore blocks) against `mission.schema.json` and 4 maps against `map.schema.json` (JSON Schema 2020-12). 8 errors, all `town: "mina_sahil"` (G-10); maps 0.

**2. The repository's own validators**, imported by path: `removeTriggerFailures`, `triggerLabelFailures`, `narrativeTextFailures`, `entityBudgetFailures`, `timeLimitFailures`, `incomeFailures`, `triggerZoneFailures`, `musterZoneFailures`, `authoredForceToGateFailures`, `objectiveFailures`, `razeZoneFailures`, `civFireFailures`, plus a cross-check that every marker, zone, group, tag and unit id resolves. **0 failures on 8 missions.** Zone open counts, recomputed from the extracted grids, reproduce `design.md` §3.3 for every zone whose count it gives (121, 95, 95, 24, 146; 27, 10, 40, 187; 84, 42, 28, 94, 12, 21, 32; 996, 652, 23, 32); the two differences are `staging` (66 with the camp footprint raised, the design's 70 is without it) and `north_of_cut` (re-drawn, §4.4).

**3. Placement clearance.** 98 placements (28, 25, 27, 18) on the variant grids with the camp footprints blocked: bodies spread as `spawnPlacement` spreads them, a vehicle refused `b`, a garrison building checked to be a structure: **0 would throw.**

**4. The real runtime started all four** (16 loads, base and with twists, with and without a roster and marked tags).

**5. Passive controls**, 30 seeds each, 900 s horizon (§0.3).

**6. Falsification, each run and watched go red.**
- Validators (13): an unlabelled trigger; a `remove` of an undeclared group; an income zone the map lacks; a muster inside the refuge zone; a squad at 1 tile from a body; `fail_after_losses` 5 of 4; an `until` naming a secondary; `fail_after_losses` 2 on a `from_ledger` tag; 200 civilians (246 authored); `time_limit_s` 600 on a 7-minute mission; a `remove` zone the map lacks; a `do.zone` on a `spawn`. All red.
- Runtime (8): a garrison on open ground; a refuge outside its zone; an escort with no tag; an `until` naming an unknown objective; an evacuation group no civilian declares; a wave from an unknown marker; a Namer on riprap; a squad on the camp footprint. All threw.
- My clearance checker (2): a house tile, riprap under a wheeled body: both red (the first draft of the second test used a tile that was not riprap and stayed green; the input, not the check, was wrong).
- The passive control: red on a real fault (the barricade crew, 120 `evacuated`), green after it was moved 1.5 tiles.
- The cell scan (§1.2 F-MS-8) turned the carry's sign on one coordinate.

**7. Not run, and why.** `pnpm validate:data`, `walk_placements.ts`, `walk_mission.ts`, the doctrine test, `map_visibility`, `pnpm playtest`: no `node_modules`, and none of the four missions or maps is in `data/`. The crude plans are not the ladder. No JSON was written into `data/`; the scratch files are in the scratchpad and may be cleared, so the fragments are the artefact.

**8. What these checks cannot see.** The 84% visibility floor; the real dozer's time on 15 structures; whether a smoke disc blocks a probe; the playtest ladder's plans; the `ui:routes` and the HUD's feed in play; and anything that depends on a player choosing a stance the sim has no verb for.
