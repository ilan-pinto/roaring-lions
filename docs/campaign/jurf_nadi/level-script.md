# Jurf Nadi: Level Script

**Act IV · The Return · the Marj Strip · Ashwar Front · *The Long Ground*, town 3 of 4 new, the first town of Act IV. Four missions, Option A *Three Quarters*.**

**Date:** 2026-11-21 · **Author:** `level-scripter` · **Status:** proposal for `mission-author`. Nothing here was written into `data/`. Both inputs are proposals: the Mission Design Document (`docs/campaign/jurf_nadi/design.md`) waits for the lead to sign its §9, and the Narrative Trigger Sheet (`narrative.md`) is written against the recommended option of each of L-JN1 to L-JN11. **This script is written against the same recommended options** (L-JN1 a, L-JN2 a, L-JN3 a, L-JN4 a, L-JN5 a, L-JN6 a, L-JN7 a, L-JN8 a, L-JN9 a, L-JN10 a, L-JN11 a). A row that would change under another option says so in its *rests on* column.

**Read, in this order:** `docs/campaign/README.md`; `data/schemas/mission.schema.json` and `packages/sim/src/mission.ts` (every shape below was read there, §0.2); `civilian-drama.md` §10.2 (E3, E5 to E8, E12 to E14); `the_long_ground/arc-outline.md`; the design; the narrative sheet; the Bir Tarsha and Qasr Liwan level scripts for format.

**Downstream.**
- `mission-author`: §4 (two maps), §5 to §8 (the mission bodies), §10 (doctrine pins), §11 (order of work, hand-off, narrative deltas), §13 (measurements).
- `narrative-designer`: §11.3, six small text deltas (two labels the idioms need, three lines that say more than the engine can promise, one trigger binding).
- `sim-guard`: §12, the gap report.
- `playtest`: the asks at the end of each mission and §13.
- The lead: §11.4, four decisions the reads forced (the G-14 fallback does not validate; one shared map; the flagged zone on the workshop; the commander's trigger arithmetic).

**The brief says `enemy.garrisons` and "the charge chief in IV". The schema's key is `enemy.garrison` (singular), as in the Bir Tarsha and Qasr Liwan scripts. The charge chief is III's adversary (`jn_charge_chief`, secondary); IV's is the complex commander (`jn_complex_commander`, secondary). Both are covered.**

---

## 0. How to read this script

### 0.1 Status vocabulary

| status | means |
|---|---|
| `live` | every field in the row exists in `mission.schema.json`, the runtime acts on it today, and the scratch rig (§14) ran it |
| `idiom` | `live`, by the `do: { "kind": "spawn" }` with no `units` idiom (shipped in `bir_tarsha_5_subterranean`): it spends one trigger and prints a **label** the narrative sheet did not write. Each says which label it needs |
| `schema` | the runtime would act, the schema or the validator refuses |
| `engine` | neither: `sim-guard` work in `stepTriggers` or the runtime. The gap id is in the row |

### 0.2 What I read in the code, and where the brief, the design or the narrative sheet were stale

| # | claim | source | result |
|---|---|---|---|
| 1 | the enemy list is `enemy.garrisons` | `mission.schema.json` `properties.enemy.properties.garrison` | **singular**: fragments use `garrison` |
| 2 | `on.kind`: six; `do.kind`: seven | schema `triggers`; `stepTriggers` | `first_contact casualties_pct timer_s zone_entered group_in_zone group_fired`; `commit withdraw_to spawn reinforce dismount remove abduct` |
| 3 | `first_contact` means "a fight" | `mission.ts:3281-3283`, `isEnemyContact` | **it fires on the first identification by either side**, including an enemy cell spotting a scout at 7 tiles. The design's and the sheet's crew trigger would fire on the first look. F-1 |
| 4 | works can be drawn in a grid | `validate:data` (run in the scratch copy) | **refused**: `row 38 uses "F", the symbol of work "militia_firing_position" -- works are never drawn into a map grid`. The design's `F`, `X`, `P` (and `#`, `H`) go in `structures[]`. F-2 |
| 5 | G-14's fallback "runs today" | `tools/validate_world.mjs` rule (c), run on the scratch `world.json` | **refused**: `town "jurf_nadi" unlocks after "wadi_halam_5_depot", which is in "naharin" -- that region is not earlier`. F-3 |
| 6 | "a belt seen first does not spring" (design §5.1, D-JN7) | `sim.ts` `stepKamikaze`, `checkAmbushSpring` | **false for a `charge_squad`.** It is a kamikaze: it runs at any player unit its SIDE has identified, from any distance, whatever its stance. `ambush(N)` changes its signature (what the player's recon sees), not its spring. Measured: F-4 |
| 7 | does an in-mission identification disarm an `ambush`? | `checkAmbushSpring` | **no**: it tests ground-truth proximity and line of sight. Only the carried pre-mark (`spawnPlacement`, `!preMarked`) skips `setAmbush`. D-JN7 resolved |
| 8 | does `withdraw_to` lift a garrison? | `sim.ts` `applyMove` 5871: `if (this.garrisonedIn[id] >= 0) this.leaveStructure(id)` | **yes** (`commit` and `withdraw_to` queue `attackMove`/`move`). R-10 resolved. Measured: F-12 |
| 9 | default demolition time | `structures.ts:504` `DEMO_SECONDS = 5`; `sim.ts:1092` | **5 s** a structure (`demo_squad` sets none). `dozer_d9` 2.0 s blade. `yahalom_squad` `tunnel_charge_time_s` 8 |
| 10 | tunnel-charge time | `tunnels.ts` `CHARGE_SECONDS = 8`, `yahalom_squad.json` 8 | **8 s** a route, and the squad walks to the **nearest tile of the route**, not the mouth (`sim.ts:6812`). F-10 |
| 11 | can the HUD stop a tank firing on its own? | `packages/app/src/input/intents.ts` `PlayerIntent` | **no**: `halt` and `patrol` exist; `setStance` (hold or ambush) is reached only by the computer player (`net/computer/view.ts`). G-JN7 resolved |
| 12 | which player units shepherd | `civilians.ts:37-39, 225` | any **ground** side-0 unit within 4.0 tiles, only in a mission with an `evacuate_before`; only `isAir` is excluded, so **`ugv_recon_dog` shepherds** |
| 13 | what `casualties_pct` divides by | `mission.ts:4896-4908`, `enemyAtStart` | every side-1 body spawned from `enemy.garrison`, **buried stock included**; waves and trigger spawns excluded; a `removed` body is not a casualty; a sprung belt and a collapsed route's stock are. F-14 |
| 14 | a flagged zone bills once per zone | `stepRoe`, the `nearMiss` branch; `ZONE_DEDUCT_COOLDOWN` 200 ticks | a near miss, a submunition or a strike in a flagged zone bills `flagged_structure_penalty` once per zone per 10 s, and the loop **`break`s after the first zone that contains the point**, so listing a zone inside another adds nothing |
| 15 | what an enemy-owned work draws | `sim.ts` `selectStructureTarget` 8374-8412 | an **enemy-owned** structure is a target in its own right once seen (`stKnown`), occupied or not; a neutral house only when it holds identified enemies; a protected site (`roe_penalty` 20 or more) never. `demo_squad` carries `charges` (collateral 0.6, over the 0.3 line), so its near misses at the workshop bill a flagged zone. F-7 |
| 16 | `zone_entered` and `hold_for` count aircraft | `livingIn` 4748, no ground filter | yes (`ground_only` is read for `capture` only and is not in the schema). F-15 |
| 17 | a `spawn` trigger can order what it spawns | `stepTriggers` | **no**: a spawned body holds or fights where it stands. A moving spawn takes a `patrol` stance. F-18 |
| 18 | `group_fired` | `mission.ts:4877`, schema `on.group` | shipped in the schema, **no mission uses it yet**; first use here (II). `abduct` and `counts_rescued` likewise have no shipped mission |
| 19 | a `remove` of a group | `stepTriggers` 5009 | removes **every living member** (or those in `do.zone`). A two-body group is removed whole when either arrives. F-13 |
| 20 | `fires_on_civilians` | `validate_civ_fire.mjs` | refused only on the player and civilian sides. **On an enemy placement it validates**, so D18's "none in this town" is a doctrine pin, not a gate. F-20 |
| 21 | `town` enum | schema `properties.town` | has `bir_tarsha`, not `jurf_nadi`: G-10 |
| 22 | the content registry and locale rows | `validate:data` | a new map or mission must be named in `packages/data/src/content.ts` (and `content-manifest.ts` regenerated), and each mission needs a row in `data/locales/en/missions.json`. Both are `mission-author`'s (§11) |

### 0.3 What I ran

A scratch copy of `data/`, `tools/` and `packages/` outside the worktree (the worktree has no `node_modules`; the main checkout's `ajv` and `vitest` were linked in), the four maps and missions below assembled **from the fragments in this file**, then: `node tools/validate_data.mjs` (the real gate), 23 constructed faults against it (22 red, one green by design), headless passive controls, and eight small world-walks. §14 has every number and says what it cannot see. **No file in `data/` was touched.**

---

## 1. The narrative sheet's defects, resolved

| # | defect | resolution |
|---|---|---|
| **D-JN1** | II's four `timer_s(2)` `withdraw_to` triggers would print four labels in one second | **One group, one trigger.** The four 6-person placements all carry `group: "lane_families"`; `jn2_residents_gather` is the single `withdraw_to`, one label. Validated: `civilianOnlyGroups` treats the shared group as all-civilian, so E13 rule (a) checks the one muster `lane_muster` |
| **D-JN2** | draft labels outside the register | replaced as the sheet says (`jn1_the_taking`, `jn2_cells_with_residents`); the label strings in §5 to §8 are the sheet's |
| **D-JN3** | do not bind a `remove` of the takers to their arrival | **Not bound.** The takers are never removed. Read: `stepAbductions` takes a captive standing in `west_exit` while the leader lives; the leader is the lowest-id living escort member, so killing the first leaves the second leading; a `remove` of the group on arrival would drop the leader and let every captive still trailing go (`mission.ts:5075-5100`). After the taking the two cells stand at (0.5,4.5) and (1.5,4.5) holding. Measured: the six are removed at **151 s and 152 s** (taking fires at 120 s, a 22-step, 24.8-tile walk paced to the captives) |
| **D-JN4** | the chief's and commander's `remove` and the objective's failure land on one tick | confirmed in the sim: `jn3_chief_gone` and `the_charge_chief=failed` at 12 s together (§7). The `remove` carries no `say`; the objective's `say_on_fail` speaks. The same for the commander (§8). Unlabelled `remove` triggers pass `validate:data` |
| **D-JN5** | the ceasefire's end: IV's `aftermath` or Mina Sahil I's `dispatch` | the lead's. This script follows the sheet (L-14): nothing in the level data depends on it |
| **D-JN6, D-JN8** | the Wadi Halam V `aftermath`, four locale rows | `mission-author`, §11.2 |
| **D-JN7** | does an identification inside a mission disarm an ambush? | **No** (§0.2 row 7). And for the belts it is moot (row 6): a `charge_squad` hunts by the side's contacts whatever its stance. What a carried tag changes is **what the player knows**: the placement spawns identified and without an `ambush` stance, so it has no signature drop either. The briefing lines ("cheaper found than walked into", "how many of those belts I can show you") stay true |
| **D-JN9** | no trigger on a captive's release | `engine`: `on.kind: "captives_released"` (§12, E-JN3). The release line stays unbound. What the player sees instead: the engine-owned `clear (n)` as freed captives arrive, and the objective lines |

---

## 2. The sheet's 20 "needs engine" lines, resolved

Ten in the mission tables and ten ambient. Every one gets a disposition; **none is silently dropped**.

### 2.1 The ten in the mission tables

| # | line (sheet §) | disposition | how |
|---|---|---|---|
| 1 | I: a captive is let go or freed (§1.6) | **engine** E-JN3 | no condition watches a captive. Proxy considered and **not adopted**: `group_in_zone(north_families, <a band east of the pen>)` fires for a shepherded family as much as a freed one, so the line (which says "the escort") would be false before 120 s |
| 2 | I: `jn_belt_road` identified | **engine** G-LS1 | `on.kind: "tag_identified"` (Qasr Liwan's proposal; one read of two existing sets). Not adopted as a `locate` secondary: it would add a panel row and 40 Intel (QL O-LS2) |
| 3 | I: `jn_fence_watch` identified | **engine** G-LS1 | as 2 |
| 4 | II: a resident discharged from the aid post | **engine** E-JN4 | the event is `woundEvacuated` with carrier -1; no `on.kind` reads a SimEvent |
| 5 | II: the outpost finishes building | **engine** E-JN4 | the event is `structureComplete` |
| 6 | II: the orchard mortar's first round | **idiom** (`jn2_mortar_laid`) | `on: group_fired`, group `orchard_mortar`. Measured live at **13 s** when a squad stood on the checkpoint's west edge. Needs the label `The orchard mortar is firing` and a softened line (§11.3, N-2) |
| 7 | III: a lane house falls to a side-0 charge | **drop** | the engine already prints it on the same tick: the Conduct deduction notice (`roe`, `House destroyed`, measured `-6 House destroyed => 94`). The line would say the same twice. If wanted: E-JN4 |
| 8 | III: a `jn_belt_lane` body identified | **engine** G-LS1 | as 2 |
| 9 | IV: a vent opens on the hamlet's side | **idiom** (`jn4_vent_surfaces`) | `on: group_in_zone` of the stock of `jn4_a` and `jn4_b` (group `hamlet_vents`) in a new zone `vent_ab`. A buried body is never "in" a zone, so it fires on the first **surfacing**, not on the vent opening; measured at 34 s. Needs the label `A crew has surfaced on the hamlet's side` (§11.3, N-3) |
| 10 | IV: a route first identified | **engine** G-QL2 | `on.kind: "route_found"`; the engine already prints `tunnel found - route and shafts marked` |

**Net: 2 become live by idiom, 1 is dropped as redundant, 7 stay engine** (four small `on.kind` additions cover them: `tag_identified`, `route_found`, `captives_released`, and one SimEvent read for rows 4 and 5, §12).

### 2.2 The ten ambient lines (sheet §5)

All ten wait on **G-N1** (a say-only trigger: `do` optional, label optional when a `say` is present). The `spawn`-with-no-units idiom would make each one print a label the sheet did not write and spend one of "a handful" of triggers, which is why Qasr Liwan declined it (O-LS1); **this script declines it for the same reason and adopts none.** Zones for them, if G-N1 lands:

| line | zone it would bind to | exists on the map? |
|---|---|---|
| the order road | the road, x 30 to 31 | no: new `order_road` [30,0,2,48] |
| the camp square | `camp_square` | yes |
| the main lane | `main_lane` | yes |
| the north lane | `north_lane` | yes |
| the ring | the ring road, rows 35 to 36 | no: new `ring_road` [0,35,48,2] |
| the east ground | x 32 to 47 | no: new `east_ground` [32,0,16,48] |
| the orchard edge | `orchard_edge` | yes |
| the fence hamlet | `hamlet` (IV) | yes |
| the fence track | x 43 to 44 | no: new `fence_track` [43,0,2,48] |
| the spoil field | `spoil_field` | yes |

---

## 3. Findings this pass added

Every number below was produced in the scratch rig (§14); where a finding changes a fragment, the fragment carries the change.

| # | finding | evidence | what I did |
|---|---|---|---|
| **F-1** | **`first_contact` fires on the first identification, by either side.** The sheet's and the design's crew trigger (I) would send the crew up the road the first time any cell sees any scout | `mission.ts:3281-3283` | I's crew trigger is `zone_entered(camp_square)`. Measured: a UGV entering the square fires it at 30 s and `find_the_crew` completes at 32 s |
| **F-2** | **The design's `F`, `X`, `P` (and `#`, `H`) cannot be drawn in a grid.** `validate:data` refuses any work's symbol. Bir Tarsha's missions put theirs in `structures[]`. With the works gone the design's three camp-quarter variants are **grid-identical** | scratch `validate:data` | all works are in the missions' `structures[]`. **One map file `jurf_nadi` for I, II and III** (the union of their markers and zones), and `jurf_nadi_4`: two maps, as the brief expects. L-JN8 (a)'s named exception still applies (a pair on one file compares a map with itself at 100%) |
| **F-3** | **G-14's "fallback that runs today" does not validate.** A town in `marj` unlocking after a `naharin` mission fails `townGateFailures` rule (c) ("that region is not earlier") | scratch `validate:data`, then rule (c) switched off in the scratch copy only | §12 G-14: a validator change (rule (c) is a region-order check, not a reachability check) is the smallest honest fix; or a `marj_return` region needs a `countries.json` outline (every region id must be a country, and every town must sit in its outline). **Not mine to decide; blocks the board, not the mission files** |
| **F-4** | **A `charge_squad` is not a mine: it hunts.** `stepKamikaze` sends every charge squad at the nearest player unit **its side has identified**, from any distance, in any stance. In the trace two squads walking the road were identified by a patrol cell 4.5 tiles off at about 25 s, and the belts 8 and 10 tiles away ran in and killed both at 29.9 s and 30.9 s | scratch trace, `ambushSprung` on entity 13 at (28.9,24.9): the "belt" had left (31.5,19.5) | stances are kept as authored (`ambush(2 or 3)`, which still lowers the belt's signature so the **player's** recon sees it later) and §5.3 states the rule. The decision is "what does the enemy identify", not "which tile do I step on". The sniper (range 15) kills a belt before its 1.9 tiles/s run ends if it is seen first; a squad does not outrun it |
| **F-5** | **`residents_out` is satisfied by a drive-by.** The musters (33,12) and (33,26) are 3 tiles from the east ground (x 35 to 37). Two squads walking x=36 at t=0 completed `residents_out` at **68 s**; a lone UGV at x=38 completed it with the north six at **85 s** | scratch plans | **not changed**: difficulty is `playtest`'s. The failable primary is still lost by a passive force (§5.6). Data-only knobs if `playtest` shows it never binds: raise `count` (the share rule caps it at 18 of 30), or move the two musters 3 tiles west so the shepherd must stand on the road |
| **F-6** | **The taking is stoppable by one cheap unit.** A UGV sent at t=0 saves all six (with `residents_out`, both complete at 85 s); sent at 60 s it still does (`the_north_families` complete at 145 s); sent at 100 s it is too late: the six are removed at 151 s and 152 s. The pen is 41 steps (48.9 tiles) from the start: a UGV needs about 38 s, a squad about 54 s, the jeep about 17 s, so foot arrives well before 120 s and the jeep is not "the only way", as the design says | scratch plans | the design's R-2 is real. The abduct clock stays 120 s because the sheet's briefing says "at two minutes"; if `playtest` finds it never binds, the lever is `timer_s` 120 to 75, with the three sheet lines re-read |
| **F-7** | **The camp quarter flagged zone bills the workshop job.** III's `bring_the_workshop_down` zone lies inside `camp_quarter`, and `demo_squad`'s `charges` weapon (collateral 0.6) engages enemy-owned works on its own initiative and near-misses them. Eight seeds, two demolishers, enemy removed: **1 or 2 flagged bills (-5 each) on every seed, final Conduct 90 to 95**, against a ceiling of 10 that one house (6) then breaks. Flagging the lane and the south blocks instead: **0 bills on all eight** | scratch run, table in §7.6 | III flags `main_lane` and `south_blocks` (new zone [2,26,24,8]) and **not** `camp_quarter`. I and II keep `camp_quarter` (nothing of ours works a structure there). IV's `hamlet` does not overlap `complex_yard` (checked) |
| **F-8** | **A house on the lane costs exactly what the design says.** A `demo_squad` halted on the lane levels the house it stands beside on its own initiative; two squads, two houses: `-6 House destroyed => 94` at 38 s, `=> 88` at 62 s, and `keep_the_lane` fails at the second | scratch run | as designed. The sheet's III beats are true |
| **F-9** | **Measured work times.** III: the demolishers reach the workshop by the long road at **60.5 s**; the eight structures are gone at **109 to 117 s** (about 50 s of work, 5 s a structure plus repositioning). IV: a D9 and a `demo_squad` on `demolish` orders clear the 16 structures of `complex_yard` at **85.9 s** on all three seeds. The design's estimates (130 s and 105 s) were high by 10 to 18% | scratch run | no fragment depends on them; the clocks (330 s, 360 s) are slack by 210 s and 270 s unopposed |
| **F-10** | **`chargeTunnel` walks to the nearest tile of the route, and `yahalom_squad` identifies the route itself (`mark_tunnel`).** From the start line two squads, one each, collapsed routes `jn4_d` and `jn4_e` by **20 s** (their vents are 11.8 and about 10 tiles away). So at least those two, and probably `jn4_c` (vent (30,26), 19 tiles out), fall from the **south** side near the start; the design's "engineers at the mouths, in the open between the yard and the track" is wrong for them (the squad goes to the nearest tile of the route, which for these is the vent). The two hamlet routes (a, b) are reached at their vents beside the houses: 38 steps, about 47 s, then 8 s | scratch run, `nearestRouteTile` | the fragments are unchanged (the mouths still decide `collapse` membership). The decision the sheet describes survives in the hamlet pair; §8.5 restates it |
| **F-11** | **The commander's trigger is half-spent by the collapse.** IV has 14 bodies at the start, 5 of them buried stock (a 2, b 1, c 1, d 1; e is empty). `casualties_pct(40)` is 6 deaths. A collapse kills the route's stock (`destroy(..., 'collapse')`, counted), so **bringing down the four stocked routes is 5 of the 6** | `enemyAtStart`, `collapseTunnel` | kept at 40 (the briefing says "four in ten"). `playtest` ask: does a plan that collapses first lose the chase every time? Levers: `value` 50 (7 deaths), or the per-group count (G-LS3) |
| **F-12** | **`commit`/`withdraw_to` lift a garrison, and the walks are short.** III's chief: 12.5 tiles, **12 s** from the trigger to the `remove` (measured). IV's commander: 19 tiles, **16 s**. A chase the player starts at the moment of the trigger has about 12 to 16 s | scratch run | as designed (L-JN11 a). **Precedent to weigh:** the lead's ruling of 20 Nov (`d82c073e1`) moved Bir Tarsha V's commander to a post he can be taken at, because an off-map retreat lost 30 of 30 with the unchanged plan. Here both are secondaries, so an escape costs a star and not the mission. The fallback is one deleted trigger and one marker (§7.5, §8.5) |
| **F-13** | **A two-body group is removed whole.** The design's `post` group (the commander and a second cell) would lose both when the **first** arrived | `stepTriggers` 5019 | split: group `commander` (1 body, tagged) and `post_guard` (1 body, stays in the block). The commander walks alone; the sheet's "the command block is emptying" becomes "the commander is leaving the command block" (N-4) |
| **F-14** | **`casualties_pct` denominators.** I **11** (the design says 13), II **7**, III **11**, IV **14** (5 buried). Thresholds: I's T-JN1a at 25% is 3 deaths; II's 50% is 4; III's 40% is 5; IV's 40% is 6. A sprung belt is a death | `enemyAtStart` | II's orchard withdraws after any four deaths of seven, a lane massacre included (G-LS3). Noted in the asks |
| **F-15** | **An aircraft fires `zone_entered`.** A `recon_drone` sent over IV's `complex_yard` commits the lee at **12 s** | scratch run | kept (it is a cue, not a harm). II fields no aircraft. The plan sketch says: do not overfly the yard before the force is ready. G-QL5 is the proper fix |
| **F-16** | **A carried tag completes a `locate` at t=0** on a replay with the tag already in the ledger. I's `find_the_cells` and `find_the_crew` behave so (Beit Sahwan I does) | `spawnPlacement` 4297-4315 | not fixed; `playtest` reads the replay |
| **F-17** | **The human cannot hold fire.** The Lavi shoots any occupied lane house with an identified occupant within its 12-tile reach, and any seen enemy-owned work | row 11, row 15 | III's bait is real and the only control is distance. Measured: nearest garrisoned lane house to the Lavi's start is **28.4 tiles** |
| **F-18** | **A `spawn` has no order.** The design's T-JN1a ("spawns, then commits") is two triggers that cannot be chained | row 17 | T-JN1a is a `patrol` spawn (§5.5). The II infiltrators already are |
| **F-19** | **`commit lee` to the yard sweeps the lee out of the bait.** The design's `complex_point` (30,24) is 11 tiles into the yard; the lee would leave the hamlet's edge and fight in the open | `commit` sweeps (`sweep: true`) | the marker is `lee_front` (22,16), 2.5 tiles from the lee's post. Sweeping still hunts what the side remembers once it arrives: `playtest` reads whether the bait holds |
| **F-20** | **`fires_on_civilians` validates on an enemy placement.** D18's "none in this town" has no gate | row 20 | pinned in §10 (JN-A12) |
| **F-21** | **Wave rows are at most 2 wide at `fence_north_point`.** Body k of a placement lands 1.25 tiles east per column; a row of 3 at (44.5,1.5) puts a body at x=47.0, **east of the fence column (x=46)** and out of the game | `spawnPlacement` | IV's rows are 2 and 1; pinned (JN-A9) |
| **F-22** | **Stock surfaces on its own schedule.** `stepSurfacing` raises a buried body when `hasTargetFrom` the vent finds a target: measured at **8 s** for route d when a squad passed 3.7 tiles from the vent, and repeated every 3 s. The hamlet stock of route b surfaced at 34 s in one run with no unit within 16 tiles (cause not isolated) | scratch trace | the vent cue is a cue, not a function of the player's position; `playtest` prints the first `surfaced` per route |
| **F-23** | **The sheet's II lane radio says "in the lane houses".** `lanes` stand in the lane row 28, not in houses | design §5.2 | N-1 |
| **F-24** | **Replay and registry.** Four locale rows and the `content.ts` / `content-manifest.ts` registry are the only `validate:data` failures left on the assembled files | scratch `validate:data` | §11.2 |

---


## 4. The two maps

The design's four map ids become **two files** (F-2). `validate:data` refuses a work's symbol in a grid, so `F`, `X`, `P`, `#` and `H` are all authored in the missions' `structures[]` and the three camp-quarter variants are the same grid. The grids are the design's §3.1 and §3.4 verbatim, with those five symbols read as `.`; both are 48 by 48, `terrain: "arid"`, no `elevation`. The open counts and walks below are re-measured by script on those grids, with each mission's `structures[]` footprints blocked (§14).

| file | missions | what it is |
|---|---|---|
| `data/maps/jurf_nadi.json` | I, II, III | the camp quarter, the design's §3.1. Carries the **union** of the three missions' markers and zones |
| `data/maps/jurf_nadi_4.json` | IV | the fence hamlet and the complex, §3.4, with the five `pre_dug` routes |

Both go in `packages/data/src/content.ts` (the registry refuses an unregistered file) and `content-manifest.ts` is regenerated. L-JN8 (a)'s `NAMED_EXCEPTIONS` entry names `jurf_nadi_1_recon`, `jurf_nadi_2_foothold` and `jurf_nadi_3_clearance`: three missions on **one** file compare a map with itself at 100%, so the entry is needed exactly as for Bir Tarsha. `map_distinctness.test.ts` also reads the cross-town gate (35% feature identity) for a regular block grid: unmeasured (§13).

### 4.1 `jurf_nadi` (I, II, III)

| marker | tile | used by | notes |
|---|---|---|---|
| `muster_north` | (33,12) | I | the north crowd; outside `order_route` (E13 a) |
| `muster_south` | (33,26) | I | the south crowd |
| `order_point` | (31,45) | I, II | the civilians' `refuge` in both; inside `order_route`. **The design's `south_point` (31,45) is the same tile and is dropped** |
| `west_exit_point` | (0,4) | I, III | the takers' `to` (I), the chief's (III); inside `west_exit` |
| `lane_muster` | (19,18) | II | the residents' muster; inside `muster_yard`, outside `order_route` |
| `checkpoint_point` | (31,34) | II | `lanes`' and the three waves' goal |
| `ring_west` | (0,35) | II, III | wave spawn; rows 35 to 36 are all road, so a count-3 row lands on open road |
| `orchard_point` | (15,40) | II | the orchard's `commit` goal |
| `orchard_rear` | (2,41) | II | the orchard's `withdraw_to` goal |
| `square_point` | (17,14) | III | the crew's and the waves' goal; inside `camp_square` |
| `north_entry` | (10,3) | III | wave 2's spawn |
| `wounded_evac` | (45,44) | I, II, III | **not in the design for these maps**; the medic needs it (`mission.ts:3055`), and every Long Ground map carries one |

The design's `start` markers and `lane_houses` are not read by anything (QL finding 16: `camp_exit` and `ql_start` are inert) and are **dropped**: `map.player_start` carries the start, and the II infiltrators spawn by `at`.

| zone | rect [x,y,w,h] | open | used by |
|---|---|---|---|
| `camp_quarter` | [2,6,28,28] | 618 (601 with III's works) | I, II flagged |
| `order_route` | [26,42,10,6] | 60 | I `evacuate_before` (primary and secondary), II `evacuate_before`. **The design's `south_refuge` (same rect) is dropped** |
| `west_exit` | [0,2,2,6] | 12 | I `abduct` zone; III the chief's exit |
| `camp_square` | [13,12,9,5] | 45 | I trigger; III `capture` and trigger. **New on I's map** (F-1) |
| `checkpoint` | [27,32,8,7] | 56 | II `hold_for`, income 28, trigger |
| `orchard_edge` | [10,37,11,8] | 88 (80 with II's two `F`) | II `capture`, income 20, trigger |
| `muster_yard` | [14,17,10,4] | 32 | II trigger |
| `jn_workshop` | [13,7,9,4] | 36 (19 with III's works) | III `raze` |
| `north_lane` | [11,3,12,4] | 48 | III income 12 |
| `main_lane` | [2,19,28,7] | 160 | III flagged |
| `south_blocks` | [2,26,24,8] | 102 | III flagged. **New** (F-7) |

`north_fringe` [32,0,16,8] (the design's dressing for `jn_fence_watch`) is not read by anything and is dropped.

```json map:jurf_nadi
{
  "name": "Jurf Nadi",
  "markers": {"muster_north": [33, 12], "muster_south": [33, 26], "order_point": [31, 45], "west_exit_point": [0, 4], "lane_muster": [19, 18], "checkpoint_point": [31, 34], "ring_west": [0, 35], "orchard_point": [15, 40], "orchard_rear": [2, 41], "square_point": [17, 14], "north_entry": [10, 3], "wounded_evac": [45, 44]},
  "zones": {"camp_quarter": [2, 6, 28, 28], "order_route": [26, 42, 10, 6], "west_exit": [0, 2, 2, 6], "camp_square": [13, 12, 9, 5], "checkpoint": [27, 32, 8, 7], "orchard_edge": [10, 37, 11, 8], "muster_yard": [14, 17, 10, 4], "jn_workshop": [13, 7, 9, 4], "north_lane": [11, 3, 12, 4], "main_lane": [2, 19, 28, 7], "south_blocks": [2, 26, 24, 8]}
}
```

### 4.2 `jurf_nadi_4` (IV)

| marker | tile | used by |
|---|---|---|
| `spoil_point` | (26,30) | both waves' goal; a cover-2 tile |
| `fence_north_point` | (44,1) | both waves' spawn; the commander's `withdraw_to`; road tile |
| `lee_front` | (22,16) | the lee's `commit` goal (F-19). **New**; replaces the design's `complex_point` (30,24) |
| `wounded_evac` | (21,45) | the medic |

| zone | rect | open | used by |
|---|---|---|---|
| `complex_yard` | [24,14,14,10] | 104 | `raze`, trigger. 16 structures at the start (measured by `structureAt`) |
| `fence_routes` | [38,4,5,36] | 180 | `collapse` (the five mouths) |
| `hamlet` | [2,2,18,14] | 210 | flagged |
| `spoil_field` | [19,27,10,6] | 60 | income 20 |
| `fence_track_s` | [42,36,4,6] | 24 | income 12 |
| `fence_north` | [40,0,6,3] | 18 | the commander's exit |
| `vent_ab` | [18,4,5,10] | 50 | the vent cue (§2.1 row 9). **New** |

Tunnels: the design's five, all `pre_dug`, every mouth in `fence_routes`, every mouth, waypoint and vent an open tile (checked). `jn4_a` (40,6)-(30,6)-(20,6), `jn4_b` (40,13)-(30,12)-(21,12), `jn4_c` (40,21)-(38,25)-(30,26), `jn4_d` (40,29)-(32,31)-(26,33), `jn4_e` (40,36)-(37,38)-(33,40).

```json map:jurf_nadi_4
{
  "name": "Jurf Nadi IV",
  "markers": {"spoil_point": [26, 30], "fence_north_point": [44, 1], "lee_front": [22, 16], "wounded_evac": [21, 45]},
  "zones": {"complex_yard": [24, 14, 14, 10], "fence_routes": [38, 4, 5, 36], "hamlet": [2, 2, 18, 14], "spoil_field": [19, 27, 10, 6], "fence_track_s": [42, 36, 4, 6], "fence_north": [40, 0, 6, 3], "vent_ab": [18, 4, 5, 10]},
  "tunnels": [
    {"id": "jn4_a", "mouth": [40, 6], "waypoints": [[30, 6]], "vent": [20, 6], "pre_dug": true},
    {"id": "jn4_b", "mouth": [40, 13], "waypoints": [[30, 12]], "vent": [21, 12], "pre_dug": true},
    {"id": "jn4_c", "mouth": [40, 21], "waypoints": [[38, 25]], "vent": [30, 26], "pre_dug": true},
    {"id": "jn4_d", "mouth": [40, 29], "waypoints": [[32, 31]], "vent": [26, 33], "pre_dug": true},
    {"id": "jn4_e", "mouth": [40, 36], "waypoints": [[37, 38]], "vent": [33, 40], "pre_dug": true}
  ]
}
```

### 4.3 Visibility and distinctness (not measured here)

`map_visibility.ts` needs `@gltf-transform`, which neither the worktree nor the main checkout's `node_modules` has, so **the 84% floor is unmeasured** (§13). A crude pre-read with the design's own rule (a building hides the ground up-screen, about 2.5 tiles for a 2 by 2) on the base grid: `camp_square` 0 of 45 tiles hidden, `jn_workshop` 0 of 36, `north_lane` 0 of 48, `checkpoint` 0 of 56, `orchard_edge` 0 of 88, the order road 0 of 96, but **the main lane 32 of 56 (57%)**, because the row 23 to 24 house fronts stand south-east of it. If the flow-field route from the start to III's objectives runs along the lane, the lane is the failure; if it runs by the order road, it is not. This is an estimate with the instrument's rule, not the instrument.

---

## 5. JN I: `jurf_nadi_1_recon` · Ground Taken Twice

Phase `recon`, dawn, **Colonel**, requires **R**, produces **R M C X I E**, `target_minutes` 6, `time_limit_s` 720, no economy (L-JN2 a). **What six ground teams look at while thirty residents walk out and a cell walks six of them away.** Passive-loss clock: `residents_out` fails at **300 s** (deadline clearance 420 s).

### 5.1 Flags

| flag | meaning in the fiction |
|---|---|
| `find_the_cells` | the four `jn_cells` bodies are all identified; cannot fail; nobody within 24 tiles of the start |
| `residents_out` | 14 of the 30 reach `order_route`; **fails at 300 s**; unscoped (the freed six count) |
| `the_north_families` | 4 of the six from the north pen reach `order_route`; group-scoped (E3); secondary |
| `find_the_crew` | both crew bodies identified; **`carries`** into III |
| `jn1_gather_north`, `jn1_gather_south` | the two crowds have walked to their musters (t=2) |
| `jn1_the_taking` | the cell has set off with the six (t=120); the six are **removed** at 151 to 152 s unless a ground unit of ours gets within 4 tiles of them first |
| `jn1_crew_moves` | a unit of ours has entered `camp_square`; the crew is committed to the road |

### 5.2 ECA rows

| event | IF | THEN | cue bound | status |
|---|---|---|---|---|
| Start | mission start | title, `dispatch`, briefing | `title`, `dispatch`, `brief` | live |
| Crowds gather | `timer_s` 2 | `withdraw_to` `lane_families` to `muster_north` | label `Residents are gathering on the order road`; radio Idit (one line for both crowds) | live |
| | `timer_s` 2 | `withdraw_to` `south_families` to `muster_south` | label `More residents are gathering further south` | live |
| The taking | `timer_s` 120 | `abduct` group `jn_takers`, captives `north_families`, to `west_exit_point`, zone `west_exit` | label `A cell is walking people down the north lane`; radio Idit | live (first shipped use of E8) |
| Six taken | a captive stands in `west_exit` while the leader lives | engine `removeFromPlay` | engine-owned toast `taken (n)` | live |
| Six freed | escort dead, down or 6+ tiles off; or a ground soldier within 4 tiles | the flight rule takes them; they walk to `order_point` | `clear (n)` on arrival | live; the release line is engine (E-JN3) |
| The crew moves | `zone_entered` `camp_square` | `commit` `crew` to `muster_north` | label `The crew in the square is moving on the road`; radio Idit | live (**changed from `first_contact`**, F-1) |
| Cells found | `find_the_cells` complete | objective `say` | radio Idit | live |
| Crew found | `find_the_crew` complete | objective `say`; tag enters the ledger | radio Idit | live |
| Fourteen out | `residents_out` complete | objective `say` | radio Shai | live |
| Out of time | `residents_out` fails at 300 s | `failObjective`; the mission is lost | radio Idit (`say_on_fail`) | live |
| North six home / lost | `the_north_families` complete / fails | objective `say` / `say_on_fail` | radio Idit | live |
| A belt or the fence watch seen | `jn_belt_road`, `jn_fence_watch` identified | | radio Idit | engine (G-LS1) |
| A captive freed | | | radio Shai | engine (E-JN3) |
| End | `missionEnd` | | toast, `debrief` | live |

### 5.3 AI director

**There are no waves**: a recon is the enemy at rest. The cadence is stances, three triggers and one hunt.

| t | what | where | stance |
|---|---|---|---|
| 0 | 4 `militia_cell`, tag `jn_cells`: west block (7.5,13.5), square (17.5,12.5), south block (13.5,28.5), patrol (23.5,31.5) to (23.5,28.5) | the quarter | hold, hold, hold, patrol |
| 0 | `militia_cell` (16.5,9.5) and `charge_squad` (19.5,9.5), tag `jn_rigging_crew`, group `crew` | the square's north half | hold, hold |
| 0 | `charge_squad`, tag `jn_belt_road` (31.5,19.5); `charge_squad`, tag `jn_belt_lane` (20.5,21.5) | the order road, the main lane | `ambush(3)` |
| 0 | `atgm_cell`, tag `jn_fence_watch` (41.5,2.5) | `north_fringe` | hold |
| 0 | `militia_cell` x2, group `jn_takers` (22.5,3.5) and (23.75,3.5) | beside the north pen | hold |
| 2 | both crowds to their musters | | |
| 120 | `abduct`: the takers lead the six west | (24.5 to 27, 2.5 to 3.75) to (0,4) | move, paced to the slowest captive |
| zone | a unit of ours in `camp_square`: the crew attack-moves to `muster_north` | (17,14) to (33,12) | commit (sweeps) |

**Stances, one per placement, fixed for the mission**: every row above. **The belts' `ambush(3)` is not a mine** (F-4): a `charge_squad` runs at any player unit its side has identified, so what springs a belt is *an enemy cell seeing you*, the cell's sight being 7 tiles (the fence watch's 10). `ambush` keeps the belt's signature low until it moves, which is why a carried belt (spawned without the stance) is easier to find in III.

**Pressure curve.** The first two minutes are the quiet half. The shepherds' clocks are short: south muster 18 steps from the start (22.6 tiles, about 25 s on foot), north muster 32 steps, the north pen 41 steps (48.9 tiles: a UGV about 38 s, a squad about 54 s, the jeep about 17 s). A squad that walks the east ground at x=36 shepherds **both** crowds in passing (F-5) and `residents_out` is done by about 70 s; a scout that goes for the pen first saves the six (F-6). What costs is the **look**: four cells over 600 tiles, the nearest 24 tiles from the start and the farthest 40 steps, with three charge squads waiting for the first identification of any of ours (two squads on the road at 25 s were dead at 31 s, F-4). At 120 s the taking starts and at 151 to 152 s the six are gone. There is no second clock; the pressure is the player's own order of looking.

**The passive control** (measured): no orders; `residents_out` fails at **300 s** with **0 evacuated**, the six removed at 151 s and 152 s, Conduct 100, 11 enemy and 24 civilians alive at the end, no stall. Nothing of the enemy is within 24 tiles of the start, so no fire lands near a resident and nobody is frightened into the refuge.

### 5.4 Map requirements

`jurf_nadi` (§4.1). Used here: markers `muster_north`, `muster_south`, `order_point`, `west_exit_point`, `wounded_evac`; zones `camp_quarter`, `order_route`, `west_exit`, `camp_square`. All exist in the §4.1 file; none exists on a shipped map.

### 5.5 Twists

| id | proposal | class |
|---|---|---|
| **T-JN1a** "They come back for the north muster" | at `casualties_pct(25)` (3 deaths of 11), a cell is spawned on the north lane **on a patrol** toward `muster_north`. The design's "spawn, then commit" is two triggers that cannot be chained (F-18) | expressible today, as a patrol |
| **T-JN1b** "The patrol walks into the taking" | the fourth cell's patrol is moved to (24.5,6.5) to (29.5,6.5), so a shepherd bound for the pen meets it. 42 tiles from the start | expressible today |
| **T-JN1c** "The six are walked to the orchard" | the `abduct` goes to a new marker `orchard_west_point` (2,41) in a new zone `orchard_west` [0,38,4,6]: a walk of 38 steps (46 tiles), across the ring road, through the south blocks | expressible today; needs the narrative sheet's §7 replacement lines (already written) and one marker, one zone |

Neither is in the baseline fragments; the copy-ready blocks are in §5.7. All three assembled clean under `validate:data`.

### 5.6 Gap report and playtest asks

| gap | smallest proposal | owner | status |
|---|---|---|---|
| G-10 | add `jurf_nadi` to the `town` enum | `sim-guard` | blocks all four |
| E-JN3 | `on.kind: "captives_released"` naming an `abduct` trigger | `sim-guard` | the release line |
| G-LS1 | `on.kind: "tag_identified"` | `sim-guard` | two lines |

**Playtest asks.**
- The passive control must lose at 300 s with **zero `evacuated` events** and the six `removed` side 2 (measured once; 30 seeds).
- Does `residents_out` ever bind (F-5)? Report the time it completes on the wins.
- Does the taking bind (F-6)? Report, per seed, who reached the pen and when.
- Slowest 30-seed win must clear 120 s and 20% under 720 s.
- The replay case (F-16).

### 5.7 Copy-ready fragments

Field names are the schema's. `at` values are tile centres. `town` is `jurf_nadi` once the enum has it; `name`, `dispatch`, `briefing`, `briefing_sections`, `debrief` are the sheet's (§1 of `narrative.md`).

**`starting_force`**, **`roe`**, **`civilians`**

```json jn1.starting_force
[
  {"unit": "recon_zikit", "count": 1, "at": [45.5, 42.5]},
  {"unit": "sniper_team", "count": 1, "at": [44.5, 42.5]},
  {"unit": "ugv_recon_dog", "count": 1, "at": [43.5, 42.5]},
  {"unit": "inf_squad", "count": 2, "at": [41.5, 44.5], "from_ledger": true},
  {"unit": "inf_medic_squad", "count": 1, "at": [45.5, 44.5]},
  {"unit": "jeep_shoded", "count": 1, "at": [44.5, 45.5]}
]
```

```json jn1.roe
{"enabled": true, "flagged_zones": ["camp_quarter"], "fail_below": 55}
```

```json jn1.civilians
{
  "refuge": "order_point",
  "figures": "adults",
  "groups": [
    {"unit": "civilians", "count": 12, "at": [27.5, 10.5], "group": "lane_families"},
    {"unit": "civilians", "count": 12, "at": [27.5, 24.5], "group": "south_families"},
    {"unit": "civilians", "count": 6, "at": [24.5, 2.5], "group": "north_families"}
  ]
}
```

**`objectives`**

```json jn1.objectives
[
  {
    "id": "find_the_cells",
    "type": "locate",
    "primary": true,
    "target": "jn_cells",
    "text": "Identify the four cells in the camp quarter",
    "say": {"speaker": "idit", "text": "All four. The quarter has the same number of cells it had a year ago, and none of them in the same houses."}
  },
  {
    "id": "residents_out",
    "type": "evacuate_before",
    "primary": true,
    "target": "order_route",
    "count": 14,
    "seconds": 300,
    "text": "Get fourteen residents down the order road inside five minutes",
    "say": {"speaker": "shai", "text": "Fourteen at the end of the road. Keep it open; the rest are still walking it."},
    "say_on_fail": {"speaker": "idit", "text": "Five minutes, and fewer than fourteen reached the end of the order road. Everybody else is still in the quarter."}
  },
  {
    "id": "the_north_families",
    "type": "evacuate_before",
    "primary": false,
    "target": "order_route",
    "group": "north_families",
    "count": 4,
    "seconds": 300,
    "text": "Bring four of the six from the north lane down the order road",
    "say": {"speaker": "idit", "text": "Four from the north lane are at the end of the road. That walk ended with us, not at the west edge."},
    "say_on_fail": {"speaker": "idit", "text": "Fewer than four from the north lane reached the road. The rest are across the west edge or still out, and they go in the book by number."}
  },
  {
    "id": "find_the_crew",
    "type": "locate",
    "primary": false,
    "carries": true,
    "target": "jn_rigging_crew",
    "text": "Identify the crew in the north of the camp square",
    "say": {"speaker": "idit", "text": "Marked: a rifle cell and a charge squad in the north of the square. When we go into the square, I will know which of the positions there are theirs."}
  }
]
```

**`enemy.garrison`**

```json jn1.garrison
[
  {"unit": "militia_cell", "count": 1, "at": [7.5, 13.5], "stance": {"kind": "hold_position"}, "tag": "jn_cells"},
  {"unit": "militia_cell", "count": 1, "at": [17.5, 12.5], "stance": {"kind": "hold_position"}, "tag": "jn_cells"},
  {"unit": "militia_cell", "count": 1, "at": [13.5, 28.5], "stance": {"kind": "hold_position"}, "tag": "jn_cells"},
  {"unit": "militia_cell", "count": 1, "at": [23.5, 31.5], "stance": {"kind": "patrol", "waypoints": [[23.5, 31.5], [23.5, 28.5]]}, "tag": "jn_cells"},
  {"unit": "militia_cell", "count": 1, "at": [16.5, 9.5], "stance": {"kind": "hold_position"}, "tag": "jn_rigging_crew", "group": "crew"},
  {"unit": "charge_squad", "count": 1, "at": [19.5, 9.5], "stance": {"kind": "hold_position"}, "tag": "jn_rigging_crew", "group": "crew"},
  {"unit": "charge_squad", "count": 1, "at": [31.5, 19.5], "stance": {"kind": "ambush", "tiles": 3}, "tag": "jn_belt_road"},
  {"unit": "charge_squad", "count": 1, "at": [20.5, 21.5], "stance": {"kind": "ambush", "tiles": 3}, "tag": "jn_belt_lane"},
  {"unit": "atgm_cell", "count": 1, "at": [41.5, 2.5], "stance": {"kind": "hold_position"}, "tag": "jn_fence_watch"},
  {"unit": "militia_cell", "count": 2, "at": [22.5, 3.5], "stance": {"kind": "hold_position"}, "group": "jn_takers"}
]
```

**`triggers`**

```json jn1.triggers
[
  {
    "id": "jn1_gather_north",
    "label": "Residents are gathering on the order road",
    "on": {"kind": "timer_s", "value": 2},
    "do": {"kind": "withdraw_to", "group": "lane_families", "to": "muster_north"},
    "say": {"speaker": "idit", "text": "Two crowds on the order road, and neither moves until one of ours is within four tiles of it. The belt between them is on the road they will walk."}
  },
  {
    "id": "jn1_gather_south",
    "label": "More residents are gathering further south",
    "on": {"kind": "timer_s", "value": 2},
    "do": {"kind": "withdraw_to", "group": "south_families", "to": "muster_south"}
  },
  {
    "id": "jn1_the_taking",
    "label": "A cell is walking people down the north lane",
    "on": {"kind": "timer_s", "value": 120},
    "do": {"kind": "abduct", "group": "jn_takers", "captives": "north_families", "to": "west_exit_point", "zone": "west_exit"},
    "say": {"speaker": "idit", "text": "The cell by the north lane is walking six people west toward the edge. They are not hurrying, and they stop when the people do."}
  },
  {
    "id": "jn1_crew_moves",
    "label": "The crew in the square is moving on the road",
    "on": {"kind": "zone_entered", "zone": "camp_square"},
    "do": {"kind": "commit", "group": "crew", "to": "muster_north"},
    "say": {"speaker": "idit", "text": "The crew has left the square for the road, toward the people gathering by it. Seen on the road counts the same as seen in the square."}
  }
]
```

**Not in the fragments**, from the sheet: `name`, `dispatch`, `briefing`, `briefing_sections`, `debrief`; `target_minutes` 6, `time_limit_s` 720, `start_layout` `assembly`, `start_front` `N`, `map` `{ "file": "jurf_nadi", "time_of_day": "dawn", "player_start": [44, 44] }`, `ledger.requires` `["roster.surviving_units"]`, `ledger.produces` `["roster.surviving_units", "roe.mission_ratings", "campaign.completed_missions", "campaign.mission_results", "intel.marked_positions", "civ.settlements_evacuated"]`. No `resources`, no `structures`, no `waves`.

**Twist blocks (not in the baseline).**

```json jn1.a
{
  "id": "jn1_t_return",
  "label": "A cell is coming back for the north crowd",
  "on": {"kind": "casualties_pct", "value": 25},
  "do": {
    "kind": "spawn",
    "units": [
      {
        "unit": "militia_cell",
        "count": 1,
        "at": [24.5, 4.5],
        "stance": {"kind": "patrol", "waypoints": [[24.5, 4.5], [32.5, 12.5]]},
        "group": "returners"
      }
    ]
  },
  "say": {"speaker": "idit", "text": "One cell back out of the north lane, walking at the north crowd. It came back for the road, not for us."}
}
```

```json jn1.b
{"unit": "militia_cell", "count": 1, "at": [24.5, 6.5], "stance": {"kind": "patrol", "waypoints": [[24.5, 6.5], [29.5, 6.5]]}, "tag": "jn_cells"}
```

T-JN1c: add to the map `jurf_nadi` the marker and zone below, and replace `jn1_the_taking` with the trigger below.

```json jn1.c.marker
{"orchard_west_point": [2, 41]}
```

```json jn1.c.zone
{"orchard_west": [0, 38, 4, 6]}
```

```json jn1.c.trigger
{
  "id": "jn1_the_taking",
  "label": "A cell is walking people toward the orchard",
  "on": {"kind": "timer_s", "value": 120},
  "do": {"kind": "abduct", "group": "jn_takers", "captives": "north_families", "to": "orchard_west_point", "zone": "orchard_west"},
  "say": {"speaker": "idit", "text": "The cell by the north lane is walking six people south toward the orchard. They have the ring road to cross, and we are on it."}
}
```

---


## 6. JN II: `jurf_nadi_2_foothold` · The Checkpoint

Phase `foothold`, day, **Colonel**, requires **R I**, produces **R M C X E**, `target_minutes` 7, `time_limit_s` 840 (L-JN10 a), economy: a camp, 400 + 120/min, income `checkpoint` 28 and `orchard_edge` 20, field works `kdf_outpost` 1 and `kdf_aid_post` 1. **Hold the checkpoint or go into the lanes for the residents; the post or the people.** Passive-loss clock: `residents_through` fails at **300 s** (clearance 540 s).

### 6.1 Flags

| flag | meaning in the fiction |
|---|---|
| `hold_the_checkpoint` | a player unit holds `checkpoint` uncontested for 240 s, **accumulating** |
| `residents_through` | 14 of the 24 reach `order_route`, a carried or treated resident counting (`counts_rescued`); **fails at 300 s** |
| `take_the_orchard_edge` | 15 s uncontested on `orchard_edge`; resets when broken |
| `jn2_residents_gather` | the 24 have walked to `lane_muster` (t=2) |
| `jn2_lanes_move` | a unit of ours is on the checkpoint; the two `lanes` cells are committed |
| `jn2_cells_with_residents` | a unit of ours is in `muster_yard`; the two infiltrators are on the road |
| `jn2_orchard_meets` / `jn2_orchard_falls_back` | the orchard comes out; the orchard goes back at 4 deaths of 7 |
| `jn2_mortar_laid` | the orchard mortar has fired its first round |

### 6.2 ECA rows

| event | IF | THEN | cue bound | status |
|---|---|---|---|---|
| Start | mission start | title, briefing | `title`, `brief` | live |
| Residents gather | `timer_s` 2 | `withdraw_to` `lane_families` (all 24) to `lane_muster` | label `Residents are gathering in the square` | live (**one trigger**, D-JN1) |
| The lanes move | `zone_entered` `checkpoint` | `commit` `lanes` to `checkpoint_point` | label `The lanes are moving on the checkpoint`; radio Idit | live |
| Cells among the residents | `zone_entered` `muster_yard` | `spawn` 2 `militia_cell`, tag `jn_cells`, group `infiltrators`, on a patrol | label `Two cells are walking out with the residents`; radio Idit | live; **pre-identified when I was won** (measured) |
| The orchard comes out | `zone_entered` `orchard_edge` | `commit` `orchard` to `orchard_point` | label `The orchard edge is coming out to meet you`; radio Idit | live |
| The orchard goes back | `casualties_pct` 50 | `withdraw_to` `orchard` to `orchard_rear` | label `The orchard edge is falling back west` | live |
| The tube starts | `group_fired` `orchard_mortar` | `spawn` with no units | label `The orchard mortar is firing`; radio Idit | **idiom** (N-2) |
| First push | wave 120 s | 2 `militia_cell`, `rpg_team` from `ring_west` to `checkpoint_point`, group `push_1` | radio Idit (`waves[].say`); engine alert | live |
| Second push | wave 210 s | `technical`, group `push_2` | radio Idit | live |
| Third push | wave 330 s | 2 `moto_rpg`, group `push_3` | radio Idit | live |
| Checkpoint held | `hold_the_checkpoint` complete | objective `say` | radio Shai | live |
| A resident is through | `evacuated` | `residents_through` counts | engine toast `clear (n)` | live |
| Fourteen through / not | `residents_through` complete / fails at 300 s | `say` / `say_on_fail`; the failure ends the mission | radio Shai / Idit | live |
| Orchard held | `take_the_orchard_edge` complete | objective `say` | radio Shai | live |
| An aid-post discharge, the post finished | | | radio Idit, Shai | engine (E-JN4) |
| End | `missionEnd` | | toast, `debrief` | live |

### 6.3 AI director

| t | wave | size | `from` | `to` | group |
|---|---|---|---|---|---|
| 120 s | 1 | `militia_cell` x2, `rpg_team` x1 | `ring_west` (0,35) | `checkpoint_point` (31,34) | `push_1` |
| 210 s | 2 | `technical` x1 | `ring_west` | `checkpoint_point` | `push_2` |
| 330 s | 3 | `moto_rpg` x2 | `ring_west` | `checkpoint_point` | `push_3` |

**Stances** (one per placement): `orchard` (group): `militia_cell` x2 garrison the two firing positions (12,38) and (16,41), `atgm_cell` at (18.5,38.5) `ambush(10)`, tag `jn_orchard_atgm`; `mortar_crew` (19.5,40.5) hold, tag `jn_orchard_mortar`, group `orchard_mortar` (its own group, so the orchard's `commit` leaves it where it is); `charge_squad` (31.5,30.5) `ambush(3)`, tag `jn_belt_road`, 3.5 tiles north of `checkpoint_point`; `lanes` (group): `militia_cell` x2 at (26.5,28.5) and (27.75,28.5) hold (the design's second body at (26.5,28.5) is moved so the infiltrators' pair does not stand on it); the infiltrators patrol (23.5,28.5) to (29.5,31.5) from (22.5,28.5).

**Pressure curve.** The camp starts paying at once. The checkpoint is 11 steps from the start (13.5 tiles), the orchard 27, `lane_muster` 26: a unit that stands on the checkpoint at 11 s draws the lanes (measured 11 to 18 s) and the orchard's mortar (measured **13 s**, when a squad stood on the checkpoint's west edge, 9.8 tiles from the tube). The residents are 16 tiles from `lane_muster` and 32 tiles from `order_point`: the first resident through the checkpoint is at **73 s** on a plain shepherd walk (measured, enemy removed) and 14 by **84 s**. Wave 1 reaches the checkpoint at about 153 s (31 steps at 0.95), wave 2 about 222 s (the technical, 2.6 tiles/s), wave 3 about 339 s: **after both clocks that matter**, so the third push, like Bir Tarsha II's second, is insurance for a force that is contested, not pressure on a clean run (QL F-5). The belt on the north mouth hunts whoever the side identifies first (F-4); with `jn_belt_road` carried from I the player can kill it at range with the sniper (range 15, the belt's sight 7).

**The passive control** (measured): `residents_through` fails at **300 s**, **0 evacuated**, Conduct 100, the hold never started (nothing in `checkpoint`), the 9 starting units alive at the end. The waves march on `checkpoint_point`, 13.5 tiles from the start line, and the passive force is not harmed by them in the run; no resident is within 24 tiles of any of it, and no starting placement stands inside an income zone.

### 6.4 Map requirements

`jurf_nadi` (§4.1). Used here: markers `lane_muster`, `checkpoint_point`, `ring_west`, `orchard_point`, `orchard_rear`, `order_point`, `wounded_evac`; zones `checkpoint`, `order_route`, `orchard_edge`, `muster_yard`, `camp_quarter`. The two firing positions are in the mission's `structures[]`, not the grid (F-2).

### 6.5 Twists

| id | proposal | class |
|---|---|---|
| **T-JN2a** "The belt is on the other road" | at 180 s a second `charge_squad` is spawned at (36.5,35.5) on the ring road east, 7.8 tiles from the start line. The design wanted it conditional on I's ledger (D9 forbids it), so it is unconditional | expressible today |
| **T-JN2b** "The infiltrators fire first" | `group_fired` on `infiltrators` commits `lanes` at once (E7, first use) | expressible today |
| **T-JN2c** "The orchard falls back into the blocks" | `orchard_rear` becomes (14,31) in the south blocks: the next fight is among houses and inside `camp_quarter` | expressible today (a marker); costs Conduct risk |

All three assembled clean. T-JN2a changes the passive control (a belt spawns near the start force); `playtest` reads it before adoption.

### 6.6 Gap report and playtest asks

| gap | smallest proposal | owner | status |
|---|---|---|---|
| G-LS3 | `casualties_pct` per group: the orchard falls back after 4 of 7 **enemy** deaths, a lane massacre included | `sim-guard` | F-14 |
| E-JN4 | one `on.kind` over a SimEvent (`structureComplete`, `woundEvacuated`) | `sim-guard` | two lines |
| first shipped `counts_rescued` and `kdf_aid_post` in a campaign mission | none; `playtest` prints `evacuated` by cause | `playtest` | G-JN5 |
| first shipped `group_fired` | none | `playtest` | measured live once |

**Playtest asks.** Passive loses at 300 s with zero `evacuated` (measured once). A plan that buys the outpost wins 30 of 30; a plan that only holds loses at 300 s. Does an aid-post discharge count exactly once (E12) on the plan that uses one? The Lavi's gun, the AT team's Spike (0.30) and the mortar are over the 0.3 line: does a near miss into `camp_quarter` (which overlaps the checkpoint's west 3 columns) cost a plan that holds the crossing? Is wave 3 ever binding? `time_limit_s` 840 or Bir Tarsha II's 900 (L-JN10 b).

### 6.7 Copy-ready fragments

**`starting_force`**, **`structures`**, **`resources`**, **`field_works`**, **`roe`**

```json jn2.starting_force
[
  {"unit": "inf_squad", "count": 3, "at": [44.5, 36.5], "from_ledger": true},
  {"unit": "at_team", "count": 1, "at": [44.5, 38.5], "from_ledger": true},
  {"unit": "mortar_team", "count": 1, "at": [45.5, 38.5], "from_ledger": true},
  {"unit": "mbt_lavi", "count": 1, "at": [40.5, 38.5]},
  {"unit": "demo_squad", "count": 1, "at": [41.5, 40.5]},
  {"unit": "inf_medic_squad", "count": 1, "at": [44.5, 40.5]},
  {"unit": "sniper_team", "count": 1, "at": [46.5, 40.5]}
]
```

```json jn2.structures
[
  {"type": "camp", "at": [42, 43], "size": [2, 2]},
  {"type": "militia_firing_position", "at": [12, 38], "size": [2, 2]},
  {"type": "militia_firing_position", "at": [16, 41], "size": [2, 2]}
]
```

```json jn2.resources
{
  "logistics_start": 400,
  "logistics_rate_per_min": 120,
  "income_zones": [{"zone": "checkpoint", "rate_per_min": 28}, {"zone": "orchard_edge", "rate_per_min": 20}]
}
```

```json jn2.field_works
{"kdf_outpost": 1, "kdf_aid_post": 1}
```

```json jn2.roe
{"enabled": true, "flagged_zones": ["camp_quarter"], "fail_below": 55}
```

**`civilians`**: four placements, one group, so one trigger (D-JN1).

```json jn2.civilians
{
  "refuge": "order_point",
  "figures": "adults",
  "groups": [
    {"unit": "civilians", "count": 6, "at": [4.5, 21.25], "group": "lane_families"},
    {"unit": "civilians", "count": 6, "at": [10.5, 21.25], "group": "lane_families"},
    {"unit": "civilians", "count": 6, "at": [16.5, 21.25], "group": "lane_families"},
    {"unit": "civilians", "count": 6, "at": [22.5, 21.25], "group": "lane_families"}
  ]
}
```

**`objectives`**

```json jn2.objectives
[
  {
    "id": "hold_the_checkpoint",
    "type": "hold_for",
    "primary": true,
    "target": "checkpoint",
    "seconds": 240,
    "text": "Hold the checkpoint for four minutes",
    "say": {"speaker": "shai", "text": "The checkpoint is ours. Everything that leaves the quarter now leaves through us."}
  },
  {
    "id": "residents_through",
    "type": "evacuate_before",
    "primary": true,
    "target": "order_route",
    "count": 14,
    "seconds": 300,
    "counts_rescued": true,
    "text": "Get fourteen residents through the checkpoint inside five minutes",
    "say": {"speaker": "shai", "text": "Fourteen through. Keep the crossing open; the rest are still on the road."},
    "say_on_fail": {"speaker": "idit", "text": "Five minutes, and fewer than fourteen came through. Everybody else is still in the quarter, and the checkpoint is holding a road nobody is on."}
  },
  {
    "id": "take_the_orchard_edge",
    "type": "capture",
    "primary": false,
    "target": "orchard_edge",
    "seconds": 15,
    "text": "Hold the orchard edge for fifteen seconds",
    "say": {"speaker": "shai", "text": "The orchard edge is ours for now, and it pays while we stand in it."}
  }
]
```

**`enemy.garrison`** and **`enemy.waves`**

```json jn2.garrison
[
  {"unit": "militia_cell", "count": 1, "at": [12.5, 38.5], "stance": {"kind": "garrison", "building": [12, 38]}, "group": "orchard"},
  {"unit": "militia_cell", "count": 1, "at": [16.5, 41.5], "stance": {"kind": "garrison", "building": [16, 41]}, "group": "orchard"},
  {"unit": "atgm_cell", "count": 1, "at": [18.5, 38.5], "stance": {"kind": "ambush", "tiles": 10}, "tag": "jn_orchard_atgm", "group": "orchard"},
  {"unit": "mortar_crew", "count": 1, "at": [19.5, 40.5], "stance": {"kind": "hold_position"}, "tag": "jn_orchard_mortar", "group": "orchard_mortar"},
  {"unit": "charge_squad", "count": 1, "at": [31.5, 30.5], "stance": {"kind": "ambush", "tiles": 3}, "tag": "jn_belt_road"},
  {"unit": "militia_cell", "count": 2, "at": [26.5, 28.5], "stance": {"kind": "hold_position"}, "group": "lanes"}
]
```

```json jn2.waves
[
  {
    "at_seconds": 120,
    "to": "checkpoint_point",
    "units": [
      {"unit": "militia_cell", "count": 2, "from": "ring_west", "group": "push_1"},
      {"unit": "rpg_team", "count": 1, "from": "ring_west", "group": "push_1"}
    ],
    "say": {"speaker": "idit", "text": "First push, along the ring from the west: rifles and a rocket team. It wants the checkpoint, not the road."}
  },
  {
    "at_seconds": 210,
    "to": "checkpoint_point",
    "units": [{"unit": "technical", "count": 1, "from": "ring_west", "group": "push_2"}],
    "say": {"speaker": "idit", "text": "A technical on the ring from the west. Whatever holds the crossing has to answer it, and the camp is behind the crossing."}
  },
  {
    "at_seconds": 330,
    "to": "checkpoint_point",
    "units": [{"unit": "moto_rpg", "count": 2, "from": "ring_west", "group": "push_3"}],
    "say": {"speaker": "idit", "text": "Two riders with rockets, fast along the ring. They are the last push I can see."}
  }
]
```

**`triggers`**

```json jn2.triggers
[
  {
    "id": "jn2_residents_gather",
    "label": "Residents are gathering in the square",
    "on": {"kind": "timer_s", "value": 2},
    "do": {"kind": "withdraw_to", "group": "lane_families", "to": "lane_muster"}
  },
  {
    "id": "jn2_lanes_move",
    "label": "The lanes are moving on the checkpoint",
    "on": {"kind": "zone_entered", "zone": "checkpoint"},
    "do": {"kind": "commit", "group": "lanes", "to": "checkpoint_point"},
    "say": {"speaker": "idit", "text": "The two cells in the lane houses north of the crossing are coming down on it. They were waiting for somebody to stand there."}
  },
  {
    "id": "jn2_cells_with_residents",
    "label": "Two cells are walking out with the residents",
    "on": {"kind": "zone_entered", "zone": "muster_yard"},
    "do": {
      "kind": "spawn",
      "units": [
        {
          "unit": "militia_cell",
          "count": 2,
          "at": [22.5, 28.5],
          "stance": {"kind": "patrol", "waypoints": [[23.5, 28.5], [29.5, 31.5]]},
          "tag": "jn_cells",
          "group": "infiltrators"
        }
      ]
    },
    "say": {"speaker": "idit", "text": "Two cells out of the lane houses, on the residents' road toward the checkpoint, with the people on it between them and us. They are cells I named in the quarter."}
  },
  {
    "id": "jn2_orchard_meets",
    "label": "The orchard edge is coming out to meet you",
    "on": {"kind": "zone_entered", "zone": "orchard_edge"},
    "do": {"kind": "commit", "group": "orchard", "to": "orchard_point"},
    "say": {"speaker": "idit", "text": "The orchard edge is coming out of the trees at you, the missile team with it. The mortar stays where it is."}
  },
  {
    "id": "jn2_orchard_falls_back",
    "label": "The orchard edge is falling back west",
    "on": {"kind": "casualties_pct", "value": 50},
    "do": {"kind": "withdraw_to", "group": "orchard", "to": "orchard_rear"}
  },
  {
    "id": "jn2_mortar_laid",
    "label": "The orchard mortar is firing",
    "on": {"kind": "group_fired", "group": "orchard_mortar"},
    "do": {"kind": "spawn"},
    "say": {"speaker": "idit", "text": "The tube on the orchard edge has started. The gaps between its rounds are the time to move people through."}
  }
]
```

**Not in the fragments**: `name`, `briefing`, `briefing_sections`, `debrief`; `target_minutes` 7, `time_limit_s` 840, `start_layout` `assembly`, `start_front` `W`, `map` `{ "file": "jurf_nadi", "time_of_day": "day", "player_start": [42, 40] }`, `ledger.requires` `["roster.surviving_units", "intel.marked_positions"]`, `ledger.produces` `["roster.surviving_units", "roe.mission_ratings", "campaign.completed_missions", "campaign.mission_results", "civ.settlements_evacuated"]`.

**Twist blocks (not in the baseline).** T-JN2c: replace the map marker `orchard_rear` with the value below.

```json jn2.a
{
  "id": "jn2_t_second_belt",
  "label": "A second belt is on the ring road east",
  "on": {"kind": "timer_s", "value": 180},
  "do": {
    "kind": "spawn",
    "units": [{"unit": "charge_squad", "count": 1, "at": [36.5, 35.5], "stance": {"kind": "ambush", "tiles": 3}, "tag": "jn_belt_ring"}]
  },
  "say": {"speaker": "idit", "text": "Another belt, on the ring road east of the crossing. The first one was not the only one."}
}
```

```json jn2.b
{
  "id": "jn2_t_infiltrators_fire",
  "label": "The lanes are moving on the shots",
  "on": {"kind": "group_fired", "group": "infiltrators"},
  "do": {"kind": "commit", "group": "lanes", "to": "checkpoint_point"},
  "say": {"speaker": "idit", "text": "Shots from the residents' road, and the lane houses heard them. Both cells north of the crossing are coming down."}
}
```

```json jn2.c.marker
{"orchard_rear": [14, 31]}
```

---


## 7. JN III: `jurf_nadi_3_clearance` · Rigged Streets

Phase `clearance`, day, **Colonel**, requires **R I**, produces **R M C X**, `target_minutes` 7, `time_limit_s` 840, economy: a camp, 400 + 80/min, income `camp_square` 20 and `north_lane` 12. **The short road through the rigged lane, which levels houses, or the long road round by the north lane.** Passive-loss clock: `bring_the_workshop_down` fails at **330 s** (clearance 510 s). The adversary here is **the charge chief** (`jn_charge_chief`, secondary); IV's is the complex commander.

### 7.1 Flags

| flag | meaning in the fiction |
|---|---|
| `take_the_square` | 20 s uncontested on `camp_square`; resets when broken |
| `bring_the_workshop_down` | all eight structures of `jn_workshop` are destroyed (snapshot at the start; four are sandbag tiles, each its own `demolish` order); **fails at 330 s** |
| `keep_the_lane` | Conduct lost has not passed 10; a house costs 6, a flagged-zone near miss 5; **fails the tick it passes** |
| `the_charge_chief` | the chief is killed (a `remove` fails it); secondary |
| `jn3_crew_out` | a unit of ours is in `camp_square`; the crew is committed to `square_point` |
| `jn3_chief_runs` | five of eleven enemy are dead; the chief walks for `west_exit_point` |
| `jn3_chief_gone` | he is in `west_exit`; he is removed, silently |

### 7.2 ECA rows

| event | IF | THEN | cue bound | status |
|---|---|---|---|---|
| Start | mission start | title, briefing | `title`, `brief` | live |
| The crew comes out | `zone_entered` `camp_square` | `commit` `crew` to `square_point` | label `The workshop crew is coming out`; radio Idit | live |
| The chief runs | `casualties_pct` 40 | `withdraw_to` `chief` to `west_exit_point` | label `The charge chief is making for the west edge`; radio Idit | live (measured: 12 s to the exit) |
| The chief is gone | `group_in_zone` `chief` in `west_exit` | `remove` `chief` | **silent, no label, no `say`** (D-JN4) | live |
| First push | wave 180 s | 2 `militia_cell`, `rpg_team` from `ring_west` to `square_point`, group `push_1` | radio Idit; engine alert | live |
| Second push | wave 270 s | 2 `charge_squad` from `north_entry` to `square_point`, group `push_2` | radio Idit | live |
| Square taken | `take_the_square` complete | objective `say` | radio Shai | live |
| Workshop down / not | `bring_the_workshop_down` complete / fails at 330 s | `say` / `say_on_fail`; the failure ends the mission | radio Idit / Shai | live |
| Past ten | `keep_the_lane` fails | `say_on_fail`; the failure ends the mission | radio Shai | live |
| Chief killed / escaped | `the_charge_chief` complete / fails | `say` / `say_on_fail` | radio Shai / Idit | live |
| A belt seen | `jn_belt_lane` identified | | radio Idit | engine (G-LS1) |
| A house falls to a charge of ours | | | radio Shai | **drop** (the Conduct notice says it, §2.1 row 7) |
| End | `missionEnd` | | toast, `debrief` | live |

### 7.3 AI director

| t | wave | size | `from` | `to` | group |
|---|---|---|---|---|---|
| 180 s | 1 | `militia_cell` x2, `rpg_team` x1 | `ring_west` (0,35) | `square_point` (17,14) | `push_1` |
| 270 s | 2 | `charge_squad` x2 | `north_entry` (10,3) | `square_point` | `push_2` |

**Stances.** The lane (group `lane`, tag `jn_cells`): four `militia_cell` **garrison** the houses (9,19), (15,19), (18,23), (24,23). The doors: three `charge_squad`, tag `jn_belt_lane`, `ambush(2)` at (10.5,21.5), (16.5,22.5), (24.5,21.5). The crew (group `crew`, tag `jn_rigging_crew`): two `militia_cell` garrison the firing position (16,8), a `charge_squad` at (18.5,11.5) `ambush(3)`. The chief (group `chief`, tag `jn_charge_chief`): `militia_cell` hold at (12.5,7.5), **moved from the design's (12.5,6.5)**: tile (12,6) is inside `north_lane`, so the enemy would hold the income zone from the first tick.

**Pressure curve.** The workshop is 35 steps from the start by the long road; the demolishers are on it at **60.5 s** (measured) and the eight structures are gone at **109 to 117 s**, about 50 s of work (F-9). The lane is the cost and the bait: its four garrison cells are pre-identified when I was won, so the Lavi (reach 12) shoots an occupied house the moment it is in reach and there is no way to stop it (F-17); a `demo_squad` that halts beside a house levels it (F-8, `-6` each). The three lane belts, like every `charge_squad`, run at whatever the side identifies (F-4): the cells in the lane houses see 7 tiles, so **a force on the lane is hunted by three vests before it reaches a door**; the north lane is 14 tiles or more from them. Wave 1 reaches the square at about 213 s (31 tiles at 0.95); wave 2 spawns 15 tiles from `square_point` and runs at 1.9 tiles/s, so it is on the square at about **278 s**, which is the long road's cost: whatever is still working the workshop or holding the square at 270 s is met by two vests.

**The chase.** `casualties_pct(40)` is **5 deaths of 11**, belts included (a sprung belt is a death): a careless entry to the lane can start the chief's walk. He is 13 tiles from `west_exit_point` and was gone **12 s** after the trigger (measured). The fallback if `playtest` finds the chase unwinnable for a sensible plan (the Bir Tarsha V precedent, F-12): delete `jn3_chief_gone` and add a marker 3 tiles inside the map, so he stands where he can be taken. No other fragment changes.

**The passive control** (measured): no orders, `bring_the_workshop_down` fails at **330 s**, 0 evacuated (no civilians), Conduct 100, 11 starting units alive; the Lavi (28.4 tiles from the nearest garrisoned house) engages nothing.

### 7.4 Map requirements

`jurf_nadi` (§4.1). Used here: markers `square_point`, `ring_west`, `north_entry`, `west_exit_point`, `wounded_evac`; zones `camp_square`, `jn_workshop`, `north_lane`, `main_lane`, `south_blocks`, `west_exit`. The workshop (two `militia_weapons_workshop`, one `militia_firing_position`, one `militia_observation_post`, four `sandbag_wall` tiles owner 1) is in `structures[]`, 36 open tiles less 17 of works = 19.

### 7.5 Twists

| id | proposal | class |
|---|---|---|
| **T-JN3a** "A belt in the square" | the middle lane belt moves to (17.5,17.5), the square's south door | expressible today |
| **T-JN3b** "The chief rigs the north lane" | `zone_entered` `north_lane` spawns a `charge_squad` at (20.5,5.5), `ambush(3)`. It punishes the safe road by one vest, and it also fires on a drone or the UGV scouting ahead | expressible today |
| **T-JN3c** "A demolisher that will not act alone" | one `demo_squad` becomes a `demo_tzav` (`placed`: no initiative; it sets a charge only on an order; wheeled, so the lane must be clear and the north lane is one tile wide: **the long road may not take a wheeled body**; `walk_mission` checks) | expressible today; L-JN7 b |

All three assembled clean.

### 7.6 Gap report and playtest asks

The measurement behind F-7 (eight seeds, two `demo_squad`, enemy removed, the long road, orders issued as each structure falls):

| `roe.flagged_zones` | flagged bills per seed (seeds 11 to 18) | final Conduct | workshop down at |
|---|---|---|---|
| `main_lane`, `camp_quarter` (the design) | 2, 2, 2, 2, 2, 1, 2, 2 | 90 (95 once) | 109.5 to 116.7 s |
| `main_lane`, `south_blocks` (this script) | 0 on all eight | 100 | 109.5 to 116.7 s |

| gap | smallest proposal | owner | status |
|---|---|---|---|
| G-LS3 | `casualties_pct` per group, so the chief's walk is not started by the lane massacre | `sim-guard` | F-14 |
| G-LS1 | `tag_identified` | `sim-guard` | one line |
| G-JN7 | the human cannot hold fire | `render-vfx` (HUD) | resolved as **no**; the bait is distance |

**Playtest asks.**
- A plan that takes the short road with the demolishers and the Lavi **loses on the ceiling** (the bait is real: measured `94` then `88` and `keep_the_lane` failed at 62 s), and the long-road plan wins with it intact.
- Passive loses at 330 s (measured once).
- Does the chase cost a sensible plan the chief more than 20% of seeds (F-12)? Does the lane massacre start it?
- Do the three lane belts kill a long-road plan at the square (F-4)? Is the 270 s wave binding?
- The flagged-zone fix (F-7): confirm 0 bills with the real plan.
- Is the lane inside the 84% (§4.3)?

### 7.7 Copy-ready fragments

**`starting_force`**, **`structures`**, **`resources`**, **`roe`**

```json jn3.starting_force
[
  {"unit": "inf_squad", "count": 4, "at": [44.5, 36.5], "from_ledger": true},
  {"unit": "breach_team", "count": 1, "at": [46.5, 38.5]},
  {"unit": "demo_squad", "count": 2, "at": [43.5, 40.5]},
  {"unit": "mbt_lavi", "count": 1, "at": [46.5, 41.5]},
  {"unit": "sniper_team", "count": 1, "at": [45.5, 41.5]},
  {"unit": "ugv_recon_dog", "count": 1, "at": [44.5, 42.5]},
  {"unit": "inf_medic_squad", "count": 1, "at": [45.5, 43.5]}
]
```

```json jn3.structures
[
  {"type": "camp", "at": [40, 42], "size": [2, 2]},
  {"type": "militia_weapons_workshop", "at": [13, 7], "size": [2, 2]},
  {"type": "militia_weapons_workshop", "at": [19, 7], "size": [2, 2]},
  {"type": "militia_firing_position", "at": [16, 8], "size": [2, 2]},
  {"type": "militia_observation_post", "at": [21, 10], "size": [1, 1]},
  {"type": "sandbag_wall", "at": [13, 10], "size": [1, 1], "owner": 1},
  {"type": "sandbag_wall", "at": [14, 10], "size": [1, 1], "owner": 1},
  {"type": "sandbag_wall", "at": [19, 10], "size": [1, 1], "owner": 1},
  {"type": "sandbag_wall", "at": [20, 10], "size": [1, 1], "owner": 1}
]
```

```json jn3.resources
{
  "logistics_start": 400,
  "logistics_rate_per_min": 80,
  "income_zones": [{"zone": "camp_square", "rate_per_min": 20}, {"zone": "north_lane", "rate_per_min": 12}]
}
```

```json jn3.roe
{"enabled": true, "flagged_zones": ["main_lane", "south_blocks"], "fail_below": 55}
```

**`objectives`**

```json jn3.objectives
[
  {
    "id": "take_the_square",
    "type": "capture",
    "primary": true,
    "target": "camp_square",
    "seconds": 20,
    "text": "Hold the camp square for twenty seconds",
    "say": {"speaker": "shai", "text": "The square is ours. Hold it while the workshop comes down."}
  },
  {
    "id": "bring_the_workshop_down",
    "type": "raze",
    "primary": true,
    "target": "jn_workshop",
    "seconds": 330,
    "by_order": true,
    "text": "Level the workshop in the square inside five and a half minutes",
    "say": {"speaker": "idit", "text": "The workshop is down, and whatever it was making is down with it. The belts in this quarter came out of that yard."},
    "say_on_fail": {"speaker": "shai", "text": "Five and a half minutes, and the workshop is standing. Every door in the quarter stays as it is."}
  },
  {
    "id": "keep_the_lane",
    "type": "no_collateral_above",
    "primary": true,
    "threshold": 10,
    "text": "Lose no more than 10 Conduct",
    "say_on_fail": {"speaker": "shai", "text": "That is past ten. There is a second house in the count, and the lane is what we were sent to keep."}
  },
  {
    "id": "the_charge_chief",
    "type": "eliminate_hvt",
    "primary": false,
    "target": "jn_charge_chief",
    "text": "Take the charge chief",
    "say": {"speaker": "shai", "text": "That is the charge chief. Whoever lays belts in this quarter now has to learn it from somebody else."},
    "say_on_fail": {"speaker": "idit", "text": "He is off the north lane and out of the quarter. A charge chief who walks out of one town works in the next."}
  }
]
```

**`enemy.garrison`** and **`enemy.waves`**

```json jn3.garrison
[
  {"unit": "militia_cell", "count": 1, "at": [9.5, 19.5], "stance": {"kind": "garrison", "building": [9, 19]}, "tag": "jn_cells", "group": "lane"},
  {"unit": "militia_cell", "count": 1, "at": [15.5, 19.5], "stance": {"kind": "garrison", "building": [15, 19]}, "tag": "jn_cells", "group": "lane"},
  {"unit": "militia_cell", "count": 1, "at": [18.5, 23.5], "stance": {"kind": "garrison", "building": [18, 23]}, "tag": "jn_cells", "group": "lane"},
  {"unit": "militia_cell", "count": 1, "at": [24.5, 23.5], "stance": {"kind": "garrison", "building": [24, 23]}, "tag": "jn_cells", "group": "lane"},
  {"unit": "charge_squad", "count": 1, "at": [10.5, 21.5], "stance": {"kind": "ambush", "tiles": 2}, "tag": "jn_belt_lane"},
  {"unit": "charge_squad", "count": 1, "at": [16.5, 22.5], "stance": {"kind": "ambush", "tiles": 2}, "tag": "jn_belt_lane"},
  {"unit": "charge_squad", "count": 1, "at": [24.5, 21.5], "stance": {"kind": "ambush", "tiles": 2}, "tag": "jn_belt_lane"},
  {
    "unit": "militia_cell",
    "count": 2,
    "at": [16.5, 8.5],
    "stance": {"kind": "garrison", "building": [16, 8]},
    "tag": "jn_rigging_crew",
    "group": "crew"
  },
  {"unit": "charge_squad", "count": 1, "at": [18.5, 11.5], "stance": {"kind": "ambush", "tiles": 3}, "tag": "jn_rigging_crew", "group": "crew"},
  {"unit": "militia_cell", "count": 1, "at": [12.5, 7.5], "stance": {"kind": "hold_position"}, "tag": "jn_charge_chief", "group": "chief"}
]
```

```json jn3.waves
[
  {
    "at_seconds": 180,
    "to": "square_point",
    "units": [
      {"unit": "militia_cell", "count": 2, "from": "ring_west", "group": "push_1"},
      {"unit": "rpg_team", "count": 1, "from": "ring_west", "group": "push_1"}
    ],
    "say": {"speaker": "idit", "text": "Rifles and a rocket team along the ring from the west, walking at the square."}
  },
  {
    "at_seconds": 270,
    "to": "square_point",
    "units": [{"unit": "charge_squad", "count": 2, "from": "north_entry", "group": "push_2"}],
    "say": {"speaker": "idit", "text": "Two charge squads in from the west end of the north lane. That is the long road, and anything of ours on it is in their way."}
  }
]
```

**`triggers`**

```json jn3.triggers
[
  {
    "id": "jn3_crew_out",
    "label": "The workshop crew is coming out",
    "on": {"kind": "zone_entered", "zone": "camp_square"},
    "do": {"kind": "commit", "group": "crew", "to": "square_point"},
    "say": {"speaker": "idit", "text": "The workshop crew is leaving its firing position for the square. Its charge squad is the one to see first."}
  },
  {
    "id": "jn3_chief_runs",
    "label": "The charge chief is making for the west edge",
    "on": {"kind": "casualties_pct", "value": 40},
    "do": {"kind": "withdraw_to", "group": "chief", "to": "west_exit_point"},
    "say": {"speaker": "idit", "text": "The charge chief is out of the workshop and walking west along the north lane, toward the edge. It is not a long walk."}
  },
  {"id": "jn3_chief_gone", "on": {"kind": "group_in_zone", "group": "chief", "zone": "west_exit"}, "do": {"kind": "remove", "group": "chief"}}
]
```

**Not in the fragments**: `name`, `briefing`, `briefing_sections`, `debrief`; no `civilians`, no `dispatch`; `target_minutes` 7, `time_limit_s` 840, `start_layout` `assembly`, `start_front` `W`, `map` `{ "file": "jurf_nadi", "time_of_day": "day", "player_start": [42, 40] }`, `ledger.requires` `["roster.surviving_units", "intel.marked_positions"]`, `ledger.produces` `["roster.surviving_units", "roe.mission_ratings", "campaign.completed_missions", "campaign.mission_results"]`.

**Twist blocks (not in the baseline).** T-JN3a replaces the second `jn_belt_lane` row; T-JN3c replaces the `demo_squad` row of `starting_force` (index 2) with the two rows below.

```json jn3.a
{"unit": "charge_squad", "count": 1, "at": [17.5, 17.5], "stance": {"kind": "ambush", "tiles": 2}, "tag": "jn_belt_lane"}
```

```json jn3.b
{
  "id": "jn3_t_north_belt",
  "label": "A belt is on the north lane",
  "on": {"kind": "zone_entered", "zone": "north_lane"},
  "do": {
    "kind": "spawn",
    "units": [{"unit": "charge_squad", "count": 1, "at": [20.5, 5.5], "stance": {"kind": "ambush", "tiles": 3}, "tag": "jn_belt_north"}]
  },
  "say": {"speaker": "idit", "text": "A charge squad on the north lane, ahead of you. The chief has heard which road we chose."}
}
```

```json jn3.c
[{"unit": "demo_squad", "count": 1, "at": [43.5, 40.5]}, {"unit": "demo_tzav", "count": 1, "at": [43.5, 38.5]}]
```

---


## 8. JN IV: `jurf_nadi_4_subterranean` · The Complex

Phase `subterranean`, dusk, **Colonel**, requires **R I**, produces **R M C X I**, `target_minutes` 7, `time_limit_s` 840, economy: a camp, 500 + 90/min, income `spoil_field` 20 and `fence_track_s` 12. **Routes at the fence or works in the yard first, who covers whom, and whether to start the commander's walk.** Passive-loss clock: `the_last_routes` **and** `the_complex` fail together at **360 s** (clearance 480 s). The adversary is **the complex commander** (`jn_complex_commander`, secondary).

### 8.1 Flags

| flag | meaning in the fiction |
|---|---|
| `the_last_routes` | all five routes (snapshot by **mouth**) are collapsed; **fails at 360 s** |
| `the_complex` | all 16 structures of `complex_yard` are destroyed (3 firing positions, 2 workshops, 2 posts, the command block, 8 hesco tiles each its own order); **fails at 360 s** |
| `keep_the_hamlet` | Conduct lost has not passed 10; fails the tick it does |
| `the_complex_commander` | the commander is killed; secondary |
| `jn4_lee_fires` | any unit of ours (a drone included, F-15) is in `complex_yard`; the lee is committed to `lee_front` |
| `jn4_commander_runs` | six of fourteen enemy are dead (F-11); the commander walks for `fence_north_point` |
| `jn4_commander_gone` | he is in `fence_north`; he is removed, silently |
| `jn4_vent_surfaces` | a body of the hamlet-side stock has surfaced |

### 8.2 ECA rows

| event | IF | THEN | cue bound | status |
|---|---|---|---|---|
| Start | mission start | title, briefing | `title`, `brief` | live |
| The lee opens | `zone_entered` `complex_yard` | `commit` `lee` to `lee_front` | label `The hamlet's lee is firing on the yard`; radio Idit | live (measured: 12 s for a drone, 35 s for a D9) |
| The commander runs | `casualties_pct` 40 | `withdraw_to` `commander` to `fence_north_point` | label `The complex commander is making for the fence`; radio Idit | live (measured: removed 16 s later) |
| The commander is gone | `group_in_zone` `commander` in `fence_north` | `remove` `commander` | silent | live |
| A crew surfaces on the hamlet's side | `group_in_zone` `hamlet_vents` in `vent_ab` | `spawn` with no units | label `A crew has surfaced on the hamlet's side`; radio Idit | **idiom** (N-3) |
| First push | wave 150 s | 2 `militia_cell`, `rpg_team` from `fence_north_point` to `spoil_point`, group `push_1` | radio Idit; engine alert | live |
| Second push | wave 270 s | `technical`, group `push_2` | radio Idit | live |
| A route is found | the engine | `tunnel found - route and shafts marked` | engine-owned toast | live |
| Routes down / not | `the_last_routes` complete / fails at 360 s | `say` / `say_on_fail` | radio Idit / Shai | live |
| Yard level / not | `the_complex` complete / fails at 360 s | `say` / `say_on_fail` | radio Shai / Idit | live |
| Past ten | `keep_the_hamlet` fails | `say_on_fail`; ends the mission | radio Shai | live |
| Commander killed / escaped | `the_complex_commander` complete / fails | `say` / `say_on_fail` | radio Shai / Idit | live |
| A route first identified | | | radio Idit | engine (G-QL2) |
| End | `missionEnd` | `aftermath` on a victory | toast, `debrief`, `aftermath` | live |

### 8.3 AI director

| t | wave | size | `from` | `to` | group |
|---|---|---|---|---|---|
| 150 s | 1 | `militia_cell` x2, `rpg_team` x1 | `fence_north_point` (44,1) | `spoil_point` (26,30) | `push_1` |
| 270 s | 2 | `technical` x1 | `fence_north_point` | `spoil_point` | `push_2` |

Both waves cross `fence_track_s` and `spoil_field`, the two income zones (ground both sides want). The rows are at most 2 wide so no body lands at x=47, beyond the fence (F-21).

**Stances** (one per placement). The yard (group `complex`): `militia_cell` x3 **garrison** the firing positions (25,15), (33,15), (29,21); `mortar_crew` (34.5,21.5) hold. The block: `militia_cell` tag `jn_complex_commander`, group `commander`, **garrison** the command block (30,14); a second `militia_cell`, group `post_guard`, garrison the same block (F-13). The watch: `atgm_cell` (36.5,24.5) hold, tag `jn_fence_watch`, over the yard road. The lee (group `lee`): `militia_cell` x2 hold at (19.5,15.5) and (20.75,15.5), on the flagged zone's edge (the first stands on tile (19,15), inside `hamlet`). The stock, `in_tunnel` and `hold_position`: `jn4_a` a `militia_cell` and an `rpg_team` (group `hamlet_vents`), `jn4_b` a `militia_cell` (group `hamlet_vents`), `jn4_c` and `jn4_d` a `militia_cell` each (group `stock`), `jn4_e` empty (the decoy).

**Pressure curve.** The south of the map is not safe: stock of `jn4_d` came up and fired at a passing squad at **8 s** and every 3 s after (F-22). Three routes fall from the south: from the start line a yahalom pair collapsed `jn4_d` and `jn4_e` by **20 s** (F-10). The work is the hamlet pair: `jn4_a`'s vent at (20,6) is 38 steps (39.7 tiles) away and 2.5 tiles from the hamlet's nearest house edge, `jn4_b`'s 4.3. The yard is 25 steps; with the enemy removed a D9 and a `demo_squad` on orders level all 16 structures by **85.9 s**; under the atgm, the mortar, three firing positions and the lee it is the long pole. The commander's walk (6 deaths) is **five-sixths spent by the collapse alone** (F-11): the four stocked routes are five bodies, so the player who collapses everything first starts the chase with the sixth death and has 16 s to answer it. Wave 1 reaches `spoil_point` (37 tiles) at about 190 s, the technical at about 284 s.

**The passive control** (measured): no orders, both works fail at **360 s**, 0 evacuated, Conduct 100, the 12 starting units alive at the end. The nearest stocked vent to the start is `jn4_d` at (26,33), 11.8 tiles away, and nothing surfaced against a force that stood still.

### 8.4 Map requirements

`jurf_nadi_4` (§4.2). Used here: markers `spoil_point`, `fence_north_point`, `lee_front`, `wounded_evac`; zones `complex_yard`, `fence_routes`, `hamlet`, `spoil_field`, `fence_track_s`, `fence_north`, `vent_ab`; the five tunnels. Works in `structures[]`: 3 firing positions, 2 workshops, 2 observation posts (owner 1 by type), the command block (`concrete`, 3 by 2, owner 1) and two runs of 4 `hesco` tiles (owner 1, raised one tile each).

### 8.5 Twists

| id | proposal | class |
|---|---|---|
| **T-JN4a** "The empty route" | `jn4_e` holds nobody (as drafted, in the baseline). The sheet declines to put "the main route" in the briefing because nothing in the sim makes one route main; the only honest line is the one said when the route is found empty | expressible today (baseline) |
| **T-JN4b** "A route still being dug" | one route not `pre_dug` with a `digs` placement. Does `collapse` count an un-dug route, and can `chargeTunnel` reach one? `tnAlive` is set at registration, so it is counted; whether a charge can be set before it is dug through is UNREAD | schema today, **UNREAD**; do not adopt before `sim-guard` reads it |
| **T-JN4c** "They come out of the fence track" | a wave `from` a tunnel (G-12) | engine work; the waves from `fence_north_point` stand in |
| **T-JN4d** "The commander stays" | the Bir Tarsha V form (F-12): delete `jn4_commander_gone` and put the `withdraw_to` goal on a marker 3 tiles inside the map, `commander_post` (44,10), where he stands and can be taken | expressible today; the fallback, not the baseline |

### 8.6 Gap report and playtest asks

| gap | smallest proposal | owner | status |
|---|---|---|---|
| G-5 | player units go below | `sim-guard` | raids stay at the vents (F-10) |
| G-12 | a wave `from` a tunnel | `sim-guard` | T-JN4c |
| G-QL2 | `on.kind: "route_found"` | `sim-guard` | one line |
| G-QL5 | `ground_only` on `zone_entered` | `sim-guard` | the drone (F-15) |
| G-LS3 | `casualties_pct` per group | `sim-guard` | the commander (F-11) |
| G-JN2 | a route id in `intel.marked_positions` | `sim-guard` | recon cannot map IV's routes |

**Playtest asks.**
- Passive loses at 360 s on both works (measured once).
- Does the plan that collapses first lose the commander on every seed (F-11)? If so, `value` 50 (7 deaths) or G-LS3.
- Does the hamlet pair cost Conduct (the vents are 2.5 and 4.3 tiles from the nearest house edge, 3.2 and 5.0 centre to centre; a stray into `hamlet` bills 5)? Does the lee hold the edge after its sweep (F-19)?
- Is the yard or the routes the long pole? If 360 s on both leaves no clean win, stagger `the_last_routes` to 390 s (R-8; the sheet has the text).
- A recon drone over the yard commits the lee at 12 s: does the plan avoid it?

### 8.7 Copy-ready fragments

**`starting_force`**, **`structures`**, **`resources`**, **`roe`**

```json jn4.starting_force
[
  {"unit": "yahalom_squad", "count": 2, "at": [24.5, 45.5]},
  {"unit": "ugv_recon_dog", "count": 1, "at": [26.5, 44.5]},
  {"unit": "recon_drone", "count": 1, "at": [27.5, 45.5]},
  {"unit": "dozer_d9", "count": 1, "at": [23.5, 46.5]},
  {"unit": "demo_squad", "count": 1, "at": [26.5, 46.5]},
  {"unit": "inf_squad", "count": 3, "at": [22.5, 44.5], "from_ledger": true},
  {"unit": "mbt_lavi", "count": 1, "at": [28.5, 44.5]},
  {"unit": "sniper_team", "count": 1, "at": [29.5, 45.5]},
  {"unit": "inf_medic_squad", "count": 1, "at": [25.5, 43.5]}
]
```

```json jn4.structures
[
  {"type": "camp", "at": [19, 42], "size": [2, 2]},
  {"type": "militia_firing_position", "at": [25, 15], "size": [2, 2]},
  {"type": "militia_firing_position", "at": [33, 15], "size": [2, 2]},
  {"type": "militia_firing_position", "at": [29, 21], "size": [2, 2]},
  {"type": "militia_weapons_workshop", "at": [28, 17], "size": [2, 2]},
  {"type": "militia_weapons_workshop", "at": [32, 19], "size": [2, 2]},
  {"type": "militia_observation_post", "at": [26, 20], "size": [1, 1]},
  {"type": "militia_observation_post", "at": [36, 18], "size": [1, 1]},
  {"type": "concrete", "at": [30, 14], "size": [3, 2], "owner": 1},
  {"type": "hesco", "at": [25, 23], "size": [4, 1], "owner": 1},
  {"type": "hesco", "at": [33, 23], "size": [4, 1], "owner": 1}
]
```

```json jn4.resources
{
  "logistics_start": 500,
  "logistics_rate_per_min": 90,
  "income_zones": [{"zone": "spoil_field", "rate_per_min": 20}, {"zone": "fence_track_s", "rate_per_min": 12}]
}
```

```json jn4.roe
{"enabled": true, "flagged_zones": ["hamlet"], "fail_below": 55}
```

**`objectives`**

```json jn4.objectives
[
  {
    "id": "the_last_routes",
    "type": "collapse",
    "primary": true,
    "target": "fence_routes",
    "seconds": 360,
    "text": "Bring down the five routes to the fence inside six minutes",
    "say": {"speaker": "idit", "text": "Five down. Nothing runs under this ground to the fence now."},
    "say_on_fail": {"speaker": "shai", "text": "Six minutes, and routes to the fence are still open. Everything we brought here was for those."}
  },
  {
    "id": "the_complex",
    "type": "raze",
    "primary": true,
    "target": "complex_yard",
    "seconds": 360,
    "by_order": true,
    "text": "Level the complex yard inside six minutes",
    "say": {"speaker": "shai", "text": "The yard is level. Nothing stands in it that the fence can see."},
    "say_on_fail": {"speaker": "idit", "text": "Six minutes, and the yard is still standing. The routes ran out of it, and it can dig more."}
  },
  {
    "id": "keep_the_hamlet",
    "type": "no_collateral_above",
    "primary": true,
    "threshold": 10,
    "text": "Lose no more than 10 Conduct",
    "say_on_fail": {"speaker": "shai", "text": "That is past ten. The hamlet is in the count, and it was the one thing here not to be."}
  },
  {
    "id": "the_complex_commander",
    "type": "eliminate_hvt",
    "primary": false,
    "target": "jn_complex_commander",
    "text": "Take the complex commander",
    "say": {"speaker": "shai", "text": "That is the complex commander. The last of the northern works had one man running them, and he did not reach the end of the track."},
    "say_on_fail": {"speaker": "idit", "text": "He made the north end of the fence track and he is gone. Whatever he ran here, he runs somewhere else now."}
  }
]
```

**`enemy.garrison`** and **`enemy.waves`**

```json jn4.garrison
[
  {"unit": "militia_cell", "count": 1, "at": [25.5, 15.5], "stance": {"kind": "garrison", "building": [25, 15]}, "group": "complex"},
  {"unit": "militia_cell", "count": 1, "at": [33.5, 15.5], "stance": {"kind": "garrison", "building": [33, 15]}, "group": "complex"},
  {"unit": "militia_cell", "count": 1, "at": [29.5, 21.5], "stance": {"kind": "garrison", "building": [29, 21]}, "group": "complex"},
  {
    "unit": "militia_cell",
    "count": 1,
    "at": [30.5, 14.5],
    "stance": {"kind": "garrison", "building": [30, 14]},
    "tag": "jn_complex_commander",
    "group": "commander"
  },
  {"unit": "militia_cell", "count": 1, "at": [31.5, 14.5], "stance": {"kind": "garrison", "building": [30, 14]}, "group": "post_guard"},
  {"unit": "atgm_cell", "count": 1, "at": [36.5, 24.5], "stance": {"kind": "hold_position"}, "tag": "jn_fence_watch"},
  {"unit": "mortar_crew", "count": 1, "at": [34.5, 21.5], "stance": {"kind": "hold_position"}, "group": "complex"},
  {"unit": "militia_cell", "count": 2, "at": [19.5, 15.5], "stance": {"kind": "hold_position"}, "group": "lee"},
  {"unit": "militia_cell", "count": 1, "at": [20.5, 6.5], "stance": {"kind": "hold_position"}, "in_tunnel": "jn4_a", "group": "hamlet_vents"},
  {"unit": "rpg_team", "count": 1, "at": [20.5, 6.5], "stance": {"kind": "hold_position"}, "in_tunnel": "jn4_a", "group": "hamlet_vents"},
  {"unit": "militia_cell", "count": 1, "at": [21.5, 12.5], "stance": {"kind": "hold_position"}, "in_tunnel": "jn4_b", "group": "hamlet_vents"},
  {"unit": "militia_cell", "count": 1, "at": [30.5, 26.5], "stance": {"kind": "hold_position"}, "in_tunnel": "jn4_c", "group": "stock"},
  {"unit": "militia_cell", "count": 1, "at": [26.5, 33.5], "stance": {"kind": "hold_position"}, "in_tunnel": "jn4_d", "group": "stock"}
]
```

```json jn4.waves
[
  {
    "at_seconds": 150,
    "to": "spoil_point",
    "units": [
      {"unit": "militia_cell", "count": 2, "from": "fence_north_point", "group": "push_1"},
      {"unit": "rpg_team", "count": 1, "from": "fence_north_point", "group": "push_1"}
    ],
    "say": {"speaker": "idit", "text": "Rifles and a rocket team down the fence track from the north, toward the spoil field."}
  },
  {
    "at_seconds": 270,
    "to": "spoil_point",
    "units": [{"unit": "technical", "count": 1, "from": "fence_north_point", "group": "push_2"}],
    "say": {"speaker": "idit", "text": "A technical down the fence track. The engineers at the mouths are the nearest thing of ours to it."}
  }
]
```

**`triggers`**

```json jn4.triggers
[
  {
    "id": "jn4_lee_fires",
    "label": "The hamlet's lee is firing on the yard",
    "on": {"kind": "zone_entered", "zone": "complex_yard"},
    "do": {"kind": "commit", "group": "lee", "to": "lee_front"},
    "say": {"speaker": "idit", "text": "Rifles out of the hamlet's lee, on the yard's west side. The houses stand behind them, and that is where they want the answer to go."}
  },
  {
    "id": "jn4_commander_runs",
    "label": "The complex commander is making for the fence",
    "on": {"kind": "casualties_pct", "value": 40},
    "do": {"kind": "withdraw_to", "group": "commander", "to": "fence_north_point"},
    "say": {"speaker": "idit", "text": "The commander is leaving the command block for the fence track. He has the track to walk and nothing to cover him on it."}
  },
  {
    "id": "jn4_commander_gone",
    "on": {"kind": "group_in_zone", "group": "commander", "zone": "fence_north"},
    "do": {"kind": "remove", "group": "commander"}
  },
  {
    "id": "jn4_vent_surfaces",
    "label": "A crew has surfaced on the hamlet's side",
    "on": {"kind": "group_in_zone", "group": "hamlet_vents", "zone": "vent_ab"},
    "do": {"kind": "spawn"},
    "say": {"speaker": "idit", "text": "A route vented behind you, on the hamlet's side. Its houses are three tiles from it."}
  }
]
```

**Not in the fragments**: `name`, `briefing`, `briefing_sections`, `debrief`, `aftermath`; no `civilians`, no `dispatch`; `target_minutes` 7, `time_limit_s` 840, `start_layout` `assembly`, `start_front` `N`, `map` `{ "file": "jurf_nadi_4", "time_of_day": "dusk", "player_start": [24, 44] }`, `ledger.requires` `["roster.surviving_units", "intel.marked_positions"]`, `ledger.produces` `["roster.surviving_units", "roe.mission_ratings", "campaign.completed_missions", "campaign.mission_results", "intel.marked_positions"]`.

---

## 9. Tag carry-forward, I to II, III and IV

A tag joins `intel.marked_positions` the moment **any** body of it is identified (`mission.ts:3306-3314`), with no objective needed; a later placement carrying a marked tag spawns **identified** and **without an `ambush` stance** (`spawnPlacement` 4297-4315), a buried placement is exempt, and the ledger is a union over the campaign. Measured: the II infiltrators are in the runtime's identified book with the ledger `["jn_cells"]` and not without it.

| tag | marked in I by | reappears | if carried | if rushed | what the engine does |
|---|---|---|---|---|---|
| `jn_cells` | `find_the_cells`, the primary (all four) | II: the infiltrators (a `spawn`, group `infiltrators`). III: the four lane garrisons | visible from tick 0; in III the Lavi sees four occupied houses and fires on them in reach (F-17) | cannot be missed on a won I | `spawn` and garrison placements both honour it |
| `jn_belt_road` | anyone in sight of (31.5,19.5) | II: the checkpoint's north belt | known, and no signature drop; it still **hunts** (F-4) | hidden: harder for the player's recon | pre-mark skips `setAmbush` |
| `jn_belt_lane` | anyone on the lane's east end (sniper from the road: 10.5 tiles) | III: three doors, one tag | three known belts | three hidden ones | **one body marks all three**: the tag is the mark |
| `jn_rigging_crew` | `find_the_crew`, the carrying secondary | III: the firing position's two cells and the charge squad | visible, no `ambush` on the charge squad | hidden squad and vest | |
| `jn_fence_watch` | anyone into `north_fringe` or within the atgm's 10 | IV: the atgm over the yard road | the Lavi can take it first | the D9's hull finds it | |

New tags that are **not** carried (never in I): `jn_orchard_atgm`, `jn_orchard_mortar` (II), `jn_charge_chief` (III), `jn_complex_commander` (IV). Every tag is prefixed `jn_` so the union stays unique. The third star: I has one carrying secondary (`find_the_crew`); II, III and IV have none and cap at two stars.

---


## 10. Doctrine pins for `tools/src/jurf_nadi_doctrine.test.ts`

The design's §3.8 assertions, re-measured on the grids as shipped here (works in `structures[]`), plus the ones this pass added. Every literal is a hand-written number from the scratch rig, never imported from the code under test; each names the one-line mutation that must turn it red. Distances are Euclidean tiles; steps are 8-connected with corner-cutting refused.

| # | pin | literal | falsify by |
|---|---|---|---|
| **JN-A1** | no `h` or `s` tile within 2 tiles of `jn_workshop` or `complex_yard` | 3.0 and 7.2 | add an `h` at (12,8) |
| **JN-A2** | every structure in `jn_workshop` and `complex_yard` has `roe_penalty` below 20 and owner 1; every `low_profile` one is covered by `by_order` | 8 and 16 structures, 4 and 8 low-profile tiles | set `by_order` false |
| **JN-A3** | the north lane's centre line (y=5.5, x 0 to 29) is at least 2.0 from every house tile edge | **2.5** (the houses at (25,8) and the west block; 3.5 from the north row). The sheet's "three and a half from every house" is the north row only | add an `h` at (25,7) |
| **JN-A4** | E13 (a): every all-civilian `withdraw_to` targets a marker outside every `evacuate_before` zone | I: (33,12) and (33,26) outside [26,42,10,6]; II: (19,18) | set `muster_north` to (31,45) (measured red) |
| **JN-A5** | E13 (b): no ground side-0 unit starts within 4.5 tiles of a civilian body or a muster | I: nearest body 21.1, nearest muster 21.1; II: nearest body 24.4, `lane_muster` 31.8 (the assembly layout moves a body up to 11 tiles) | put the sniper at (34.5,12.5) (measured red) |
| **JN-A6** | I: no `jn_cells` body, belt or crew within 17 tiles of `player_start` (the sniper's sight is 16) | cells 24.0, `jn_belt_road` 27.5, `jn_belt_lane` 32.5, crew 44.1 | move cell 4 to (40.5,36.5) |
| **JN-A7** | I: the abduct geometry. The takers' farthest body is within 6 tiles of the farthest captive; `west_exit_point` is inside `west_exit`; the walk is 22 steps (22.4 tiles) from the takers and 24 steps (24.8) from the pen | 4.6; (0,4) in [0,2,2,6]; 22; 24 | move the takers to (12.5,3.5) (measured red) |
| **JN-A8** | the zone open counts | 618 / 60 / 12 / 45 / 56 / 88 (80 with II's `F`) / 32 / 36 (19 with III's works) / 48 / 160 / 102; IV 104 / 180 / 210 / 60 / 24 / 18 / 50 | block one tile of each |
| **JN-A9** | IV: every wave row is at most 2 wide at `fence_north_point`; no body of any row lands at x of 46 or more | 2, 1, 1 | set the first wave row to count 3 (body 3 lands at x=47.0, beyond the fence) |
| **JN-A10** | no flagged zone of a mission overlaps its `raze` zone | III `main_lane` and `south_blocks` against `jn_workshop`: no; IV `hamlet` against `complex_yard`: no. (`camp_quarter` against `jn_workshop`: **yes**, the reading that cost 1 to 2 bills a seed, F-7) | add `camp_quarter` to `jn3.roe.flagged_zones` |
| **JN-A11** | the `casualties_pct` denominators | I 11, II 7, III 11, IV 14 (5 buried: `jn4_a` 2, `jn4_b` 1, `jn4_c` 1, `jn4_d` 1) | add one body to IV's lee |
| **JN-A12** | **no placement in any Jurf Nadi mission carries `fires_on_civilians`** (D18; `validate:data` does not forbid it on an enemy placement, F-20) | 0 | add the field to the takers (measured: validates) |
| **JN-A13** | `time_limit_s` is exactly twice `target_minutes` | 720 / 840 / 840 / 840 | set 700 (measured red) |
| **JN-A14** | the authored-entity budget | 48 / 48 / 27 / 30, limit 160 | add a count-120 row (measured red at 168) |
| **JN-A15** | IV's `commander` group is exactly one body, so the `remove` takes only him (F-13); III's `chief` likewise | 1 and 1 | put the second block cell into group `commander` |
| **JN-A16** | no enemy placement starts inside an income zone it should not hold | II: the four `orchard` bodies stand inside `orchard_edge` (by design: the capture and its income are contested from tick 0); III, IV: none | move the chief to (12.5,6.5) (inside `north_lane`) |
| **JN-A17** | each tunnel mouth lies in `fence_routes`; every mouth, waypoint and vent is open ground; the nearest hamlet houses to the two hamlet vents | 5 of 5; vents a and b are 3.2 and 5.0 tiles from the nearest house centre-to-centre (the design's measure) and **2.5 and 4.3 from its nearest edge** (from the vent tile's centre) | move a mouth to row 3 |
| **JN-A18** | the lane, III: the nearest garrisoned lane house to the Lavi's start | 28.4, against its 12-tile reach | move the Lavi to (30.5,30.5) |

---

## 11. Order of work and hand-off for `mission-author`

### 11.1 Order

1. **The lead's four decisions (§11.4) first**, because two of them change files: the region (G-14) and the map count.
2. **Schema and world.** `mission.schema.json` `town` enum gains `jurf_nadi` (G-10). `data/campaign/world.json`: the town (four missions, a `marj`-board pin of about (48,420), north of Beit Sahwan's (42.6,467.6)) with its gate: **the design's town-level `unlock` after `wadi_halam_5_depot` fails `validate:data` (F-3)**; the lead's choice decides whether `validate_world.mjs` rule (c) is relaxed or a `marj_return` region and a `countries.json` outline are authored.
3. **Two maps** (§4), then register both in `packages/data/src/content.ts` and run `pnpm content:manifest -- --write`. A `NAMED_EXCEPTIONS` entry for the three on `jurf_nadi` (lead, L-JN8).
4. **The four missions**, assembling §5.7, §6.7, §7.7 and §8.7 with the sheet's text. Each needs a row in `data/locales/en/missions.json` (and the translations by the translators). Nothing else failed `validate:data` on the assembled scratch files.
5. **`tools/src/jurf_nadi_doctrine.test.ts`** with §10.
6. **`walk_placements.ts` and `walk_mission.ts`**: the scratch rig already started all four through `makeWorld` (the same world `walk_mission` builds), so `assertGroundClear` passed for every placement. Re-run them on the real files and check the routes the rig could not: IV's wheeled `dozer_d9` from (23.5,46.5) to the yard (the `b` fields at (8 to 12, 30 to 32) and (36 to 39, 40 to 41) are off its way), and T-JN3c's wheeled `demo_tzav` on the north lane.
7. **`map_visibility` and `map_distinctness`** (§13).
8. **`playtest`** the ladder with the asks in §5 to §8, and the registrations (`tools/src/backtest/plans/jurf_nadi*.ts`, `playtest.ts`).
9. **The Wadi Halam V `aftermath`** and its five locale overlays, with JN I (narrative §9), and the GDD blocks (narrative §10).

### 11.2 Hand-off items, spelled out

- **Locale rows**: `data/locales/en/missions.json` has no entry for any of the four (the only `validate:data` failure besides the manifest, on the assembled files).
- **`content.ts`** (two imports and two map entries, four mission entries) and `content-manifest.ts`.
- **Mission fields from the sheet**: `name`, `dispatch` (I), `briefing` with `briefing_sections`, `debrief`, `aftermath` (IV).
- **`commander.json`**: no edit (the Colonel entry has no `until_mission`; design §2).
- **`hostages_place`**: none (no objective is `hostages: true`).

### 11.3 Narrative deltas this script needs (`narrative-designer`)

| # | where in `narrative.md` | change | why |
|---|---|---|---|
| **N-1** | II, `jn2_lanes_move` radio | "The two cells in the lane houses north of the crossing" to "The two cells in the lane north of the crossing" | the `lanes` stand in the lane, not in houses (F-23) |
| **N-2** | II, the mortar row (was `engine`) | now `idiom`, label **`The orchard mortar is firing`** (29), line "The tube on the orchard edge has started. The gaps between its rounds are the time to move people through." | the first round may land on any unit in 16 tiles, so "is on the crossing" can be false |
| **N-3** | IV, the vent row (was `engine`) | now `idiom`, label **`A crew has surfaced on the hamlet's side`** (40); the line is the sheet's | it fires on the surfacing, not the vent opening (§2.1 row 9) |
| **N-4** | IV, `jn4_commander_runs` radio | "The command block is emptying north toward the fence track." to "The commander is leaving the command block for the fence track." | one body leaves (F-13) |
| **N-5** | I, trigger table row for `jn1_crew_moves` | the event is `zone_entered(camp_square)`, not `first_contact` | F-1; label and radio unchanged |
| **N-6** | §5, the north lane's ambient line | "three and a half from every house" to "two and a half from the houses to the south and three and a half from the row to the north" | JN-A3 |

None changes a beat, an objective text, a briefing or a character count except N-4 and N-6, and both stay under the limits.

### 11.4 Decisions for the lead

1. **The region (G-14).** The design's "fallback that runs today" does not validate. Either (a) relax `validate_world.mjs` rule (c) for **town-level** gates only (it is a region-order check, not a reachability check; rule (d) already catches real cycles), with its test; or (b) author a `marj_return` region after `naharin` plus a `countries.json` country of that id with an outline holding the town (every region id must be a country, every town inside its outline; how the 3D board draws two Marj outlines is UNREAD). Recommended: **(a)**, the smaller change. It blocks the board, not the mission files.
2. **One map file for I, II and III** (F-2), not three identical ones. Recommended, with the named exception unchanged.
3. **III flags `main_lane` and `south_blocks`, not `camp_quarter`** (F-7), because the workshop is inside the quarter and the demolishers' own near misses spent the ceiling on every one of eight seeds.
4. **The commander and the chief** (F-11, F-12): keep 40% and the `remove` escape (recommended; secondaries), with the Bir Tarsha V form (`commander_post`, no `remove`) as the one-trigger fallback if `playtest` shows the chase is unwinnable for a sensible plan.

---

## 12. Gap report

**Expressible today (nothing to build):** every `live` and `idiom` row; T-JN1a to T-JN1c, T-JN2a to T-JN2c, T-JN3a to T-JN3c, T-JN4a and T-JN4d (the nine assembled clean, §14).

| id | gap | class | smallest proposal | owner | rows waiting |
|---|---|---|---|---|---|
| **G-10** | `jurf_nadi` not in the `town` enum | schema | add the value | `sim-guard`, `mission-author` | all four |
| **G-14** | the town-level gate to a later region is refused (F-3) | validator + data | relax rule (c) for town gates, or a `marj_return` region and country | `content-validator`, `app`, the lead | the board only |
| **F-2** | works cannot be drawn in a grid | none (a data correction) | `structures[]`, one shared map | `mission-author` | the design's §3.3 variants |
| **E-JN3** | no trigger on a captive's release | engine | `on.kind: "captives_released"` with the `abduct` trigger's id | `sim-guard` | I, one line |
| **G-LS1** | no trigger on an identification | engine | `on.kind: "tag_identified"` (a read of two existing sets) | `sim-guard` | I x2, III x1 |
| **G-QL2** | no trigger on a route found | engine | `on.kind: "route_found"` with `route` | `sim-guard` | IV x1 |
| **E-JN4** | no trigger on a SimEvent | engine | `on.kind: "work_complete"` and one for an aid-post discharge, or one `sim_event` with a closed enum | `sim-guard` | II x2 |
| **G-N1** | no say-only trigger | schema | `do` optional, label optional when a `say` is present | `sim-guard` | the ten ambient lines |
| **G-LS3** | `casualties_pct` is mission-wide | schema + engine | an optional `on.group` | `sim-guard` | II's orchard, III's chief, IV's commander |
| **G-QL5** | `zone_entered` and `hold_for` count aircraft | schema + engine | `ground_only` on both (`capture` already reads it, undocumented) | `sim-guard` | IV's drone |
| **G-12** | a wave cannot come `from` a tunnel | engine | build it, or correct the schema text | `sim-guard` | T-JN4c |
| **G-JN2** | the ledger cannot pre-reveal a route | engine | a route id in `intel.marked_positions` | `sim-guard` | IV's recon |
| **G-JN7** | the human cannot hold fire (resolved: **no**) | app | a stance verb in `PlayerIntent` | `render-vfx` (HUD) | III's bait |
| **G-JN9** | a `spawn` has no order | schema | an optional `to` on `spawn` | `sim-guard` | T-JN1a (a patrol stands in) |
| **G-JN10** | `fires_on_civilians` is legal on an enemy placement | validator | a per-town ban, or a pin | `content-validator` | JN-A12 is the pin |
| **G-5, G-9** | player units go below; `locate` of routes | engine / schema | as `arc-outline.md` | `sim-guard` | raids stay at the vents |
| lead | `NAMED_EXCEPTIONS` for I to III | data | the entry | the lead | `map_distinctness` |

---

## 13. Measurements `mission-author` and `playtest` must make

What I measured is marked; the rest I could not and say why.

| # | measurement | status |
|---|---|---|
| 1 | **The 84% visibility floor**, both files, per mission | **not run**: `@gltf-transform` is in no `node_modules` reachable here. The crude pre-read in §4.3 flags the main lane (57% hidden) and nothing else |
| 2 | **`map_distinctness`**, the cross-town 35% gate for a block grid | not run (needs the same tool chain); R-6 stays open |
| 3 | **E13 4.5-tile clearance**: the authored form | **passes** (`validate:data`: `authoredForceToGateFailures`, `musterZoneFailures`); the laid-out reading (`validate_force_to_gate.test.ts`, which re-lays the force) is `mission-author`'s. Authored margins are 21 to 32 tiles (JN-A5), against 4.5 plus the layout's 11 |
| 4 | **E10 entity budget** | **passes**: 48 / 48 / 27 / 30 against 160 (`validate:data`) |
| 5 | **Passive control: zero evacuated** | **measured once** per mission (seed 11): 0 evacuated and the intended loss at 300 / 300 / 330 / 360 s on all four; the 30-seed `passive-sweep` is `playtest`'s |
| 6 | **The abduct** takes the six on the passive control and is broken by a plan | **measured**: removed at 151 and 152 s; a UGV sent at 0 or 60 s saves all six, at 100 s or later it does not. `playtest` prints `removed` side 2 per seed |
| 7 | **The 30-seed ladder** per mission: win rate, three stars on I, slowest win with 120 s and 20% to the limit, zone income against the 40% anchor, 0 in each passive control | not run |
| 8 | the short road loses on the ceiling and the long road wins (III) | partly measured: the ceiling falls at the second house (62 s); a full plan is `playtest`'s |
| 9 | the flagged-zone bills with the **real** III plan (F-7) | measured with a scripted pair; the fix is in the fragments |
| 10 | casualty thresholds (F-11, F-14) | arithmetic and one chain walk; the rate at which the chief and the commander escape on 30 seeds is `playtest`'s |
| 11 | does `residents_out` / the taking ever bind (F-5, F-6) | two scripted plans each; a ladder number is `playtest`'s |
| 12 | `walk_placements.ts`, `walk_mission.ts` on the real files | the same world was built here for the scratch files (all placements passed `assertGroundClear`); re-run on the real ones |
| 13 | the replay case (F-16) | not run |

---

## 14. Verification record

Everything below ran in the scratchpad, outside the worktree. The rig is a copy of `data/`, `tools/` and `packages/` with `ajv` and `vitest` linked from the main checkout, the two maps and four missions **generated from the same fragments this file prints**, a patched `mission.schema.json` `town` enum, a `world.json` town, `content.ts` registrations, and (to get past F-3) `validate_world.mjs` rule (c) switched off in the copy.

1. **`node tools/validate_data.mjs`** on the assembled files: the full real gate, `data gate passed` except five issues: four missing `data/locales/en/missions.json` rows and a stale `content-manifest.ts`. Nothing else, including `entityBudgetFailures`, `abductFailures`, `musterZoneFailures`, `authoredForceToGateFailures`, `triggerZoneFailures`, `incomeFailures`, `garrisonStanceFailures`, the raze/collapse zone checks, the label rule and the schema. (Before the corrections of F-2 and F-3 the same gate refused the design's grids and the design's world gate.)
2. **Twenty-three constructed faults, each run through that gate and each put back.** Red on 22, each with the validator's own words: abduct captives 14.5 tiles from the escort; abduct `to` outside its zone; abduct captives naming a soldier group; a muster inside an `evacuate_before` zone; a sniper 1 tile from a muster; a time limit of 700; a `raze` zone holding sandbags with `by_order` removed; a 49-character label; an unlabelled trigger; a `withdraw_to` group typo; a garrison stance on a `charge_squad`; an unknown unit id; an unknown trigger zone; an unknown `commit` marker; 168 authored entities; a `collapse` zone with no mouths; a `group_in_zone` and a `remove` on an undeclared group; an `evacuate_before` group nobody declares; an income zone the map lacks; a non-buildable field work; an invented `on.kind`. **Green by design on the 23rd**: `fires_on_civilians` on an enemy placement validates (F-20, JN-A12). After the last restore the gate was clean again.
3. **Nine twists** (T-JN1a to c, T-JN2a to c, T-JN3a to c) each applied to the baseline and run through the same gate: clean. (The first run of T-JN3c replaced the Lavi row by mistake; the index was corrected and re-run clean.)
4. **Passive controls, headless, seed 11, to the end**: the four results in §5.3, §6.3, §7.3 and §8.3. All four start (`start()` and its `assertGroundClear`), lose on the intended objective at the intended second, evacuate nobody, lose no Conduct, and do not stall.
5. **World-walks** (scripted orders against the real sim, enemy removed with `debugKill` where a mechanic is being isolated): the two shepherd plans and three UGV timings in I; the crew trigger; the infiltrators with and without the ledger; the checkpoint and the mortar cue; the chief's and the commander's chains; the lane initiative; the workshop raze on eight seeds under two flag sets; the D9 and `demo_squad` raze in IV on three seeds; the yahalom charges; the drone over the yard; the vent cue.
6. **Geometry by script** on the grids with each mission's footprints blocked: marker tiles open, zone open counts, walks, distances, entity counts, zone overlaps, nearest houses.

**Not run, and why.** `pnpm validate:data` itself (the pnpm script is `node tools/validate_data.mjs`, which was run), `pnpm test`, `pnpm playtest` and the 30-seed ladder, the 84% gate, `map_distinctness` (no `@gltf-transform`), `walk_placements.ts` as such (no `tsx`; `makeWorld`, the world it shares with `walk_mission.ts`, was). The scripted plans are **not** the harness's plans and prove a mechanic, not a win rate.

**What the checks cannot see.** Detection across a whole fight (every scripted plan above died or was spared by it); the real cost of the lane belts to a human; whether the stock of `jn4_b` surfaced at 34 s on its own (F-22); how the 3D board draws a second Marj outline; the replay.

**Files.** This file only: `docs/campaign/jurf_nadi/level-script.md`. The rig is in the session scratchpad and is not committed.
