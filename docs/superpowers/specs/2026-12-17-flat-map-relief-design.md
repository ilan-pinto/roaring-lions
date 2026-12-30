# Relief on the flat campaign maps: census, one landform per map, and a first build (GH-2655)

Status: **PROPOSED, design only.** No map, mission, test or code is changed by this document. Reversing any town's
"flat by design" record is the lead's call (section 3).
Issue: GH-2655. Related: GH-161 (hills and valleys; section 9 answers its 64x64 spike).
Date: 2026-12-17. Author: RL Old Mac (Claude).
Notes read: `docs/agent-notes/maps-and-terrain-design.md`, `docs/campaign/map-variants-design.md` §2.2 and §2.4, each
flat town's design §3, and `.claude/skills/levant-terrain/references/game-mapping.md`.
Tags: **measured** means run through the real `parseMap`, `applyTerrain`, `FlowField` and `Sim.losRay` code (section 4).
**read** means read from a file today. **not measured** means a judgement.

---

## 0. The answer in brief

- **Census (read).** 28 of the 59 shipped maps have no `elevation` grid. Five are `tile_*` studies and 23 are campaign
  maps. Those 23 maps carry 25 campaign missions: `jurf_nadi` hosts three, every other map hosts one. All 23 are 48x48 and arid.
- **No 2-level landform here makes a real route choice (measured).** The final configurations were re-run together: 63
  routes, every one reachable flat and with relief. 55 stayed on their flat tiles.
  - 6 changed tiles at the same cost: a tie broken differently.
  - 2 detoured by 1 or 2 steps through a gap the landform itself leaves (Qasr Liwan II and III).
  - None got shorter.

  This is the saddle rule (section 2) holding again. Every proposal is therefore a **sight** proposal: it changes *when*
  someone is seen, not where they go. That is also what the one shipped precedent does, Wadi Halam I's east-bank crest
  (GH-161).
- **Ranking by value per cost** (section 7):
  1. Mina Sahil I's kurkar ridge.
  2. Bir Tarsha I's gate swell.
  3. Bir Tarsha IV and V's hamlet lee. It is the design's own wish, but it costs a mission rework.
  4. Then, in order: Beit Sahwan III, Qasr Liwan IV and V, Jurf Nadi's east bank, Qasr Liwan I, Jurf Nadi IV, Khan Rafid IV
     and Beit Sahwan I.
  5. Then the two measured nulls, Khan Rafid I and III.
  6. Last, by rule as well as by measurement: First Light (`marj_perimeter`), then the tutorial (`tutorial_ground`).
- **First build: Mina Sahil I (`mina_sahil.json`)** (section 8). It is a 2-level north-south ridge at x = 35, from y 14 to
  30, 57 raised tiles. The firing line's ATGM first sees an armoured column cresting from the staging area **3 tiles out
  instead of 8**, and loses sight of the staging Lavi at (41.5, 22.5). The crest itself still sees the ATGM, so watching
  the line and assembling for it become two places. The two hold primaries lose nothing: their posts see every wave
  as far out as on flat ground. It touches no marker, spawn, tunnel or garrison. It moves no golden
  capture and no versus file. No test pins the map flat. A ridge parallel to the coast is the coastal plain's own landform,
  the kurkar ridge.
- **GH-161's 64x64 spike: PARTLY answered** (section 9).
  - Answered: relief on maps above 48 is measured and shipped. That covers frame cost, chunked ground and the net budget,
    on three 96x96 maps and one 80x80 map; Long Crest is the newest.
  - Not answered:
    - no 64x64 map exists;
    - no campaign mission plays on a map above 48;
    - no gated golden scenario frames a large relief map;
    - Long Crest is versus-mirror only, with no backdrop block.

---

## 1. The flat-map census (read, 2026-12-17, worktree at origin/dev `21b7f377a`)

**What was counted.** I read every `data/maps/*.json` and every `data/missions/*.json`. "Flat" means no `elevation` key.
The census found:

- 59 maps;
- 31 with relief, matching `tools/src/high_ground_maps.test.ts` ("31 relief maps");
- 28 flat.

The flat maps that are not campaign maps are `tile_green`, `tile_knoll`, `tile_orchard`, `tile_road` and `tile_scrub`.
They are tile studies with no mission. They are out of scope.

| Flat campaign map | Mission(s) on it | Missions | Same-town siblings (tiles that differ) |
|---|---|---|---|
| `tutorial_ground` | `beit_sahwan_0_tutorial` "Working Up" (target 12, limit 1440 s) | 1 | |
| `marj_perimeter` | `beit_sahwan_breach` "First Light" | 1 | |
| `beit_sahwan_outskirts` | `beit_sahwan_1_recon` | 1 | vs `beit_sahwan_3`: 1182 |
| `beit_sahwan_3` | `beit_sahwan_3_clearance` | 1 | |
| `bir_tarsha` | `bir_tarsha_1_recon` | 1 | vs `_2`: 6, vs `_3`: 8 |
| `bir_tarsha_2` | `bir_tarsha_2_foothold` | 1 | |
| `bir_tarsha_3` | `bir_tarsha_3_clearance` | 1 | |
| `bir_tarsha_4` | `bir_tarsha_4_clearance` | 1 | vs `_5`: 30 |
| `bir_tarsha_5` | `bir_tarsha_5_subterranean` | 1 | |
| `jurf_nadi` | `jurf_nadi_1_recon`, `jurf_nadi_2_foothold`, `jurf_nadi_3_clearance` | **3** | vs `jurf_nadi_4`: 815 |
| `jurf_nadi_4` | `jurf_nadi_4_subterranean` | 1 | |
| `khan_rafid` | `khan_rafid_1_recon` | 1 | about 1100-1200 against each of `_3` and `_4` |
| `khan_rafid_3` | `khan_rafid_3_clearance` | 1 | |
| `khan_rafid_4` | `khan_rafid_4_clearance` | 1 | |
| `mina_sahil` | `mina_sahil_1_buildup` | 1 | vs `_2`: 11, `_3`: 14, `_4`: 41 |
| `mina_sahil_2` | `mina_sahil_2_clearance` | 1 | |
| `mina_sahil_3` | `mina_sahil_3_clearance` | 1 | |
| `mina_sahil_4` | `mina_sahil_4_clearance` | 1 | |
| `qasr_liwan` | `qasr_liwan_1_recon` | 1 | the five grids differ by about 560-605 tiles pairwise |
| `qasr_liwan_2` | `qasr_liwan_2_foothold` | 1 | |
| `qasr_liwan_3` | `qasr_liwan_3_buildup` | 1 | |
| `qasr_liwan_4` | `qasr_liwan_4_clearance` | 1 | |
| `qasr_liwan_5` | `qasr_liwan_5_subterranean` | 1 | |

There are 23 maps and 25 missions. None of these maps has a `data/versus/<map>.json` rules file.

`beit_sahwan_outskirts` is still in versus. It is in `VERSUS_FAIR_MAPS` and in `WIN_MODE_FAIR_MAPS.points` in
`packages/net/src/config.ts`. It has a modes file, `data/versus/modes/beit_sahwan_outskirts.json`. It is one of the two
`PIN_MAPS` in `tools/src/backtest/versus-breach.ts`. The menu diorama `data/front/menu_diorama.json` also stands on it.

**Count tiles before claiming a symbol is rare** (the house rule in CLAUDE.md). Flat is not the exception here: it is
28 maps of 59, and 23 of the 54 campaign-capable grids.

The same rule cuts the other way for the knoll `n`, the only "high ground" symbol these maps already author. It appears
on 35 of 59 maps, and on 13 of the flat ones; the counts are 41 tiles on `beit_sahwan_outskirts` and 35 on
`tutorial_ground`. But `n` is cover 2 on flat ground. It is not relief, and it raises no eye.

The CLAUDE.md line that carries the rule is itself stale: "`b` is on 29 of the 41 shipped maps". The count today is `b`
on 41 of 59 maps, `d` on 8 and `3` on 4.

---

## 2. The rules every proposal is held to

These were read in code and in the design notes, and they decide most of the outcome before any digit is drawn.

**Route price.**
- `UPHILL_PER_LEVEL = 10` (`packages/sim/src/tuning.ts:329`). It is charged per level CLIMBED; descending is free
  (`packages/sim/src/flowfield.ts:154,193,355`).
- A step costs `COST_ORTH = 10` or `COST_DIAG = 14` (`flowfield.ts:25-26`). One level of climb is the price of one extra tile.
- Elevation does not change speed. The flow field, line of sight and the corridor fields (`mission.ts:1532`,
  `corridor.ts`) are the only readers.

**Telescoping and the saddle rule** (`docs/campaign/map-variants-design.md` §2.2).
- A climb telescopes: a route that ends higher than it starts pays the same climb whatever path it takes. So only ground
  that rises above its destination *and comes back down* can reorder anything. A monotone slope changes no route.
- A saddle k tiles off the axis is taken iff 10·h > 8·k.
- So a 2-level rise never reorders a route, and a 3-level rise reorders a saddle only up to 3 tiles away.
- `docs/agent-notes/maps-and-terrain-design.md` records the measured negative: **a bowl 16 tiles across prices the ground
  and reorders nothing**.

Every proposal below is 2 levels high, so every one is a sight proposal by construction. The measurements agree.

- **63 routes were measured on the final configurations** (one combined run, counting family repeats). Every one was
  reachable both flat and with relief. 55 kept their flat tiles.
- **6 changed tiles at the same cost and the same step count.** That is a tie broken differently.
- **2 detoured to avoid the climb**, each paying less than the +20 the climb would have cost. Both go through the bank's
  gap:
  - Qasr Liwan II's vehicle route to the Cut gate: 21 steps against 20, +6.
  - Qasr Liwan III's route to the staging: 16 steps against 14, +12.
- Superseded drafts showed the same thing twice more:
  - Beit Sahwan I's first ridge sends a foot route through its road cut: same 40 steps, +8.
  - The rejected Mina Sahil water-tower rise is passed round its end: 15 steps, +16.

  Each is the k < 2.5 case of the saddle rule: a 0-level gap or end within two tiles of the line. A gap the author cuts
  becomes the route, which is worth knowing when placing one. No route got shorter.

**Sight** (`Sim.losRay`, `packages/sim/src/sim.ts:7353`).
- Each eye is its ground plus `EYE_HEIGHT` 1 (plus a garrison's window lift). The drone's eye is the same.
- A tile blocks when its top stands above the straight line between the two eyes.
- A blocked tile adds `BLOCK_RISE` 2, except low-profile structures (`=`, `f`, `H`, `g`, `G`, `N`, `q`; `T` is NOT low
  profile) and the structures at either end of the ray.
- Consequences:
  - a level-1 step never hides anyone on level 0;
  - **a hiding crest needs 2 levels** over the eyes either side;
  - sight RANGE never changes;
  - the test is symmetric, so a crest that hides the enemy from you hides you from the enemy.

**Rises** (`packages/sim/src/intel-earn.ts`).
- `HIGH_GROUND_LEVELS = 2`, `INTEL_PER_RISE = 30`, `HIGH_GROUND_HOLD_TICKS = 200`.
- A rise is a 4-connected run of open tiles at least 2 above the map's median open level. The table is built once at
  mission start (`mission.ts:3049`).
- On a flat map the median is 0, so every 2-level crest below is one rise: 30 intel, once per mission.
- A design that lifts the whole plain to 2 and cuts a valley to 0 has median 2. It gets no rise and no intel.

**Field works** refuse a footprint that is `not_level` (`sim.ts:3903`).
- A slope, or a 1-tile crest top, is ground where an outpost or camp cannot be built.
- This matters on `mina_sahil` and `jurf_nadi`, whose missions list `field_works`: `mina_sahil_1_buildup`
  (`kdf_outpost` 2, `kdf_medic_station` 1), `mina_sahil_3_clearance` and `jurf_nadi_2_foothold` (read,
  `tools/src/validate_works.test.ts`).

**The five rules for bending without sealing** (`map-variants-design.md` §2.4) bind each proposal:
1. both domains reach every objective;
2. every primary has two routes with no shared chokepoint;
3. a detour is priced in tiles, not in deaths;
4. **never lengthen a civilian's line to its refuge** (civilians walk the foot field);
5. measure before it ships.

Rule 4 was measured for every civilian group a proposal sits near. None lengthened in tiles. Several pay a 1-level climb
(+10 cost, same tiles). This is noted per map.

**The precedent** (`maps-and-terrain-design.md`, "Wadi Halam I: the east-bank crest").
- The crest is level 2 along one column, with 1-level skirts either side.
- The ford watch's first sight of a rider went from 8 tiles out to 4. The wave routes stayed on the same tiles (+20 cost).
- One rise.
- Every proposal here copies that shape: a 2-level top, a 1-level skirt, every building on one level, and every open step
  at most 1 level per tile.

---

## 3. "Flat by design": the records, faced

Every town on this list says, in its own design, that it is flat on purpose.

| Town | Record (read) | What it argues |
|---|---|---|
| Beit Sahwan | `docs/campaign/beit_sahwan/design.md` | Both maps flat. First Light: "Dead ground: none — the map is flat and open". |
| Bir Tarsha | `docs/campaign/bir_tarsha/design.md` §3, "Why flat, and why b appears" | Cites §2.2. The constraints are Conduct, a barrier and a fence, and the houses supply the dead ground. |
| Jurf Nadi | `docs/campaign/jurf_nadi/design.md`, "Why flat" | "the houses are the dead ground" |
| Khan Rafid | `docs/campaign/khan_rafid/design.md` §3, `design-iv.md` | Flat. |
| Mina Sahil | `docs/campaign/mina_sahil/design.md` line 219 | "Flat. The decisions here are restraint, ROE and routes between buildings" |
| Qasr Liwan | `docs/campaign/qasr_liwan/mdd.md` §3, "Why flat, and why no domain split" | "A city's sight is dominated by its buildings" |

These records also name tests that pin the flatness. Each would have to change in the same commit as a relief edit (read):

- `tools/src/bir_tarsha_maps.test.ts:57` asserts `elevation` undefined on all five Bir Tarsha maps.
- `tools/src/beit_sahwan_ground.test.ts:166` (Beit Sahwan III, grid `false`) and `:348` ("there is no relief") pin
  `beit_sahwan_3` flat.
- `tools/src/khan_rafid_ground.test.ts:262` pins `khan_rafid_3` flat ("the town is flat").
- `tools/src/high_ground_maps.test.ts` pins the counts (31 relief, 28 flat) and the RISES table. Its comment calls the
  flat maps flat by design and cites the Mina Sahil and Bir Tarsha designs.

**Where the record is weakest.** The §2.2 argument is right about routes, and this document's measurements agree with it:
2 levels reorder nothing. It is wrong about one thing on one town. **Bir Tarsha's own design wanted dead ground it could not
have.**

- Design §3.4/§3.5 put vents and missile teams in "the hamlet's lee" on Bir Tarsha IV.
- Level-script finding F-5 then recorded "A flat map has no dead ground". It reworked the bait at `bait_lee` (20, 13) to work
  by overshoot and sight range: 13.6 tiles from the lane, outside the Lavi's 12, inside the sniper's 16.

Proposal 5.6 is that lee. Elsewhere relief adds something the designs did not ask for, and the ranking weighs that against it.

---

## 4. How the proposals were measured

**The probe** is a throwaway tsx script kept outside the repository, on RL Old Mac (available on request). It imports the
worktree's own code by absolute path:

- `parseMap` and `applyTerrain` (`packages/data/src/map`);
- `FlowField` (`packages/sim/src/flowfield`);
- `Sim` (calling its private `losRay`);
- `highGroundRises` (`intel-earn`).

**What it does for each candidate patch:**

1. builds the map twice, flat and with the patch;
2. stamps each mission's structures into both;
3. reports:
   - the raised tile count;
   - every marker, zone, tunnel mouth or vent, starting-force unit, garrison, civilian group and mission structure the
     patch covers, flagging a structure that would not be level;
   - building pairs split across levels, and the largest open step;
   - the rise count;
   - flat-vs-relief viewsheds for named posts at their units' sight;
   - pair line of sight;
   - per route: steps and cost, tiles off the flat route, levels climbed, and the step at which each post group first sees
     the route.

**Approximations, disclosed:**
- mission structures are stamped as `#` (`=` for low-profile types);
- low-profile symbols are cleared to `.` in the sight world;
- distances are tile floor to tile floor;
- viewsheds are counted tiles, not unit exposure in a running battle;
- no mission was played. `pnpm playtest`, `pnpm balance` and every browser capture were out of scope for this brief.

**Where the posts come from.** Unless a line says otherwise, the measured posts and routes are the FIRST mission's on a
family's map. A family sibling with different garrisons (Mina Sahil II, Bir Tarsha II and III) was measured on the same
points. Its numbers say what the ground does, not that that mission has a unit standing there. Section 6 says so wherever
it matters.

**What the prior work measured.** The 25 Oct hills proposal (outside the repository, in the
coordination notes; branch `feat/hills-design` `a43294ba`, GH-161 Lane B) measured seven of these
maps with the same code and reported their effect on the start-to-objective route. Its verdicts are cited per map. Its
numbers used a different metric and are **not** reproduced here. My own Beit Sahwan I run gives different viewshed counts
from the same ridge, and I do not claim a reproduction.

---

## 5. Proposals, one per flat campaign map

Each sketch is the real `rows` excerpt on the left and the proposed `elevation` digits for the same window on the right.
The two header lines are the x tens and units, and the row label is y. Mission structures are drawn into the rows (`#`,
or `=` when low profile). Digits outside the window are 0.

### 5.1 Mina Sahil I (`mina_sahil`): the kurkar ridge (measured) — FIRST BUILD

**Ground.** Mina Sahil is Qasr Liwan's harbour district, with the sea off-map to the west (design lines 82 and 207). The
levant-terrain skill puts this coast on a sandy coastal plain whose only relief is low kurkar ridges running parallel to
the shore. A north-south ridge is that landform.

**The mission.** `mina_sahil_1_buildup` is "Held Ground":
- hold `held_east` and `held_south` for four minutes;
- **raze the firing line** `firing_line` [27,13,5,25] inside 6.5 minutes;
- keep Conduct.

The force starts in `staging` [41,17,7,10]. The line's ATGM is at (31.5, 18.5).

**Landform.** Level 2 along x = 35 from y 14 to 30. The skirts are x = 34 and x = 36 at level 1, with caps at y 13 and
y 31. That is 57 tiles, 1 rise. It sits two tiles east of the road at x = 33.

```
     22222333333333344444444   22222333333333344444444
     56789012345678901234567   56789012345678901234567
  12 ........r..............   00000000000000000000000
  13 ........r..............   00000000011100000000000
  14 ........r...........2..   00000000012100000000000
  15 ........r..............   00000000012100000000000
  16 rrrrrrrrrrrrrrrrrrrrrrr   00000000012100000000000
  17 ........r..............   00000000012100000000000
  18 ........r..............   00000000012100000000000
  ..   (rows 19-28: the same 1-2-1 band at x 34-36; a water-tower `#` at (38,23), road at y 29)
  29 rrrrrrrrrrrrrrrrrrrrrrr   00000000012100000000000
  30 ........r...........2..   00000000012100000000000
  31 ........r..............   00000000011100000000000
  32 ........r..hh.hh.hh....   00000000000000000000000
```

**Measured.**

| Reading | Flat | Ridge |
|---|---|---|
| Line ATGM first sees a vehicle column from the staging start (44, 22) to the line front (32, 22) | 8 tiles out | **3 tiles out** |
| The line's posts first see that column | 4 out | 3 out |
| Staging Lavi (41.5, 22.5) to line ATGM | sees | **BLOCKED** |
| (38, 20) to line ATGM | sees | BLOCKED |
| (38, 20) to line post (30.5, 21.5) | sees | BLOCKED |
| Crest (35, 22) to line ATGM | sees | **still sees** |

- Viewsheds: line ATGM 232 to 166 tiles; staging posts at sight 12, 342 to 285. The crest top sees 374 against 373 flat:
  it loses nothing.
- The route keeps the same 12 steps at cost 120 to 140 (2 levels climbed).
- **The two holds lose nothing.** Squad posts (sight 8) were placed in each held zone: `held_east` at (36, 8), (38, 9) and
  (42, 9); `held_south` at (37, 33), (40, 34) and (44, 35). Their viewsheds are unchanged, at 172 and 158 tiles.
  - The 120 s and 300 s waves from `west_n` to `east_rally` keep the same tiles and cost, and are first seen 5 tiles out
    in both.
  - The 210 s wave from `city_sw` to `south_rally` likewise, first seen 7 tiles out in both.
  - Both vehicle routes from the staging to the rallies are unchanged.
  - The ridge lies between the two holds, not on the waves' lines. The cost Beit Sahwan III's hump charges its hold
    (5.5) is not charged here.

**What it decides (sight, not route).**
- Behind the ridge the staging area is dead ground to the line.
- On the crest you see the line, and it sees you; at x = 35 you are about 4.5 tiles from the ATGM, inside its 14 range.
- The raze approach becomes a choice:
  - crest the ridge and meet the ATGM at 3 tiles;
  - or go round an end (y 12 or y 32), where the line sees you sooner but at the flat distance;
  - or put a watcher on the crest and bring the column up behind it.
- It is Wadi Halam I's crest pattern: watching and assembling become two places.

**Touches** (measured).
- Covered: 6 of 143 tiles of `held_east`, 3 of 117 of `held_south`, and **5 of 25 of `water_tower`** (the secondary
  capture's zone; the skirt at x = 36, level 1). The water-tower building at (38, 23) is untouched.
- No marker, spawn, garrison, starting-force unit, tunnel or structure.
- Buildings split 0; largest open step 1.
- Field works cannot go on the ridge's slopes or its 1-tile crest (`not_level`).

**Rejected alternative (measured).** A 2-level rise under the water tower, top x 36-40 y 21-25 with 49 tiles, decides
nothing. The line ATGM loses 1 tile, the line posts 0, and the tower top gains nothing; only the staging behind it loses 83.
It also lifts the starting Lavi (41.5, 22.5) and the dozer (41.5, 26.5) onto its skirt.

**Family.**
- Mina Sahil II: the same ridge touches only its 1968-tile `north_of_cut` zone. That mission's fight is in the city edge
  (x 11-24), so **the ridge decides nothing measured there**. The line-ATGM numbers above were measured on MS I's ATGM,
  which MS II does not field.
- Mina Sahil III and IV: the force starts WEST of the ridge, at (28, 22) and (31, 19). The ridge only blinds its rear.
  A post at (30, 22), sight 12, loses 78 tiles on MS III and 91 on MS IV. On MS III the loaned medic at (34.5, 23.5) stands
  on the level-1 skirt.
- So the ridge belongs on MS I for a reason, and on MS II–IV only for continuity. A ridge that stands in one mission and
  is gone in the next, on grids 11-41 tiles apart, is a continuity break; carrying it is the lead's call.
- `tools/src/map_distinctness.ts`'s `NAMED_EXCEPTIONS` excuses the four Mina Sahil missions as one place, and
  `tools/src/map_distinctness.test.ts` asserts that each excused pair is still alike. I read `tooAlike` but did not run
  it: a pair is alike when its feature score exceeds `FEATURE_GATE` 0.35, OR when both maps' elevation is within 0.8.
  Elevation can only add a way of being alike, and the Mina Sahil grids differ by 11-41 tiles of 2,304. So the pairs stay
  excused and the demotion assertion should stay green.

**Re-read** (grep of `tools/` and `packages/` for `mina_sahil_1_buildup` and `'mina_sahil'`, terrain-sensitive hits only):
- `tools/src/backtest/plans/mina_sahil.ts` and `tools/src/backtest/plans/mina_sahil_1.ts`, `mina_sahil_util.ts`;
- `tools/src/backtest/ms_probe.ts`, `tools/src/ms_maps.test.ts`, `tools/src/ms_drama.test.ts`;
- `tools/src/backtest/play-order.test.ts`;
- `tools/src/backtest/income-shipped.test.ts`, `tools/src/backtest/income-proposal.test.ts`, `tools/src/income_census.test.ts`;
- `tools/src/validate_works.test.ts`;
- plus the every-build list (section 6).

### 5.2 Bir Tarsha I (`bir_tarsha`): the gate swell (measured)

**The mission.** "The Gate Road" (`bir_tarsha_1_recon`):
- identify the gate garrison: militia (21.5, 33.5), ATGM (26.5, 32.5), RPG (22.5, 32.5);
- walk six residents to `gate_refuge` (7, 5) inside five minutes.

The force comes down the north-south road (x 23-24) from y 1-3.

**Landform.** A low swell across the gate road between the crossroads and the gate: top x 17-31 at y 26-27, level 2, with
a 1-level skirt (x 16-32, y 25-28). That is 68 tiles, 1 rise. It stops short of the west quarter's houses at (14-15, 28-29).

```
     1111111122222222223333333   1111111122222222223333333
     2345678901234567890123456   2345678901234567890123456
  21 .........2.rr.2..........   0000000000000000000000000
  22 ...........rr............   0000000000000000000000000
  23 hh..ss.....rr............   0000000000000000000000000
  24 hh.........rr.....ss.....   0000000000000000000000000
  25 ...........rr............   0000111111111111111110000
  26 ...........rr..........ss   0000122222222222222210000
  27 ......1....rr............   0000122222222222222210000
  28 sshh.......rr...ss.......   0000111111111111111110000
  29 ..hh.......rr............   0000000000000000000000000
  30 ...........rr............   0000000000000000000000000
  31 .....ss....rr.....1......   0000000000000000000000000
  32 ...........rr............   0000000000000000000000000
  33 ...........rr............   0000000000000000000000000
  34 rrrrrrrrr..rr.rrrrrrrrrrr   0000000000000000000000000
  35 rrrrrrr####rr####rrrrrrrr   0000000000000000000000000
```

**Measured.**

| Reading | Flat | Swell |
|---|---|---|
| Gate ATGM first sees a vehicle on the road, start (24, 2) to the gate (24, 33) | 10 tiles out | **7 tiles out** (31 steps either way; +20 cost) |
| Crossroads (24, 21) to the gate ATGM | sees | **BLOCKED** |
| Crossroads (24, 21) to the gate militia | sees | **BLOCKED** |
| (24, 23) to the gate ATGM | sees | BLOCKED |
| (24, 24) to the gate militia | sees | BLOCKED |
| The swell's west shoulder (17, 26) to the ATGM | sees | still sees |
| The swell's west shoulder (17, 26) to the militia | sees | still sees |

- Viewsheds: the crossroads post at sight 16 drops 683 to 531, and the gate ATGM 231 to 200.
- The shoulder post rises from 468 to 633 tiles at sight 16.
- The shoulder is 11.5 tiles from the ATGM: outside its sight 10, inside a sniper's 16.
- Civilians (rule 4): the west-quarter group's line to `gate_refuge` is unchanged, 21 steps at cost 230.

**What it decides (sight, not route).**
- Flat, the crossroads already gave an unseen watch on the gate, 11.8 tiles from the ATGM.
- The swell takes that away and makes the road from the crossroads to the swell a reverse slope: a column can form up at
  y 21-24 unseen from the gate.
- The watch post moves onto the swell's west shoulder, and the shoulder is the rise worth 30 intel. The recon objective
  is exactly "go and look", so the swell gives it a place to look from.

**Touches** (measured).
- Covered: 12 of 72 tiles of `gate_approach` (skirt, levels 0-1) and 16 of 204 of `west_quarter`.
- No marker, spawn, garrison, structure or tunnel. Buildings split 0; largest step 1.

**Family.**
- Bir Tarsha II holds the gate against waves from `fence_east` (42, 34). The swell leaves that wave route unchanged
  (18 steps, cost 184). The crossroads civilians' line to `safe_point` stays 13 steps at the same cost; 3 tiles differ,
  a tie.
- Bir Tarsha III's extraction runs north over the swell (+1 to 2 levels, no reorder).
- So the swell decides something in Bir Tarsha I only. II and III carry it for continuity, and the three grids differ by
  6-8 tiles. `NAMED_EXCEPTIONS` names the three as "the Gate is one place seen three times".

**Re-read:**
- `tools/src/bir_tarsha_maps.test.ts`: **pins all five maps flat**, line 57.
- `tools/src/bir_tarsha_doctrine.test.ts`.
- `tools/src/backtest/plans/bir_tarsha.ts`, `bir_tarsha_1.ts` (and `_2`, `_3`), `bir_tarsha_util.ts`.
- `tools/src/backtest/bt_probe.ts`.
- `tools/src/backtest/spend-oracle.test.ts`.
- `tools/src/start_layout.test.ts`.
- `tools/src/raze_by_order.test.ts`.
- `tools/src/perf/hero-sheet-frames.ts`: a `sandbox:bir_tarsha` frame at camera tile (27, 24), which is on the swell.

### 5.3 Jurf Nadi I–III (`jurf_nadi`): the east bank (measured; ranked 6)

**Ground.** "Jurf" is a bank.
- The camp quarter fills x 2-29, the north-south road is x 30-31, and the east (x 32-47) is open ground where every one of
  the three missions starts, in the south-east.
- The landform is a bank along x = 34, from y 5 to 31: level 2, with skirts at x 33 and x 35 and caps at y 4 and y 32.
  That is 87 tiles, 1 rise.

```
     22333333333344444444   22333333333344444444
     89012345678901234567   89012345678901234567
  03 ..rr................   00000000000000000000
  04 ..rr................   00000111000000000000
  05 rrrr................   00000121000000000000
  06 ..rr..1.............   00000121000000000000
  07 ..rr................   00000121000000000000
  08 ..rr....hh..hh......   00000121000000000000
  09 ..rr....hh..hh......   00000121000000000000
  10 ..rr............nn..   00000121000000000000
  ..   (rows 11-30: the same 1-2-1 band at x 33-35; road crossings at y 21-22)
  31 ..rr................   00000121000000000000
  32 ..rr................   00000111000000000000
  33 ..rr................   00000000000000000000
```

**Measured** (Jurf Nadi I's posts and routes).

| Post | Flat | Bank |
|---|---|---|
| Two posts BEHIND the bank, (40, 12) and (40, 22), sight 14 | 618 | **443** (lose 178) |
| Posts ON the bank, (34, 12) and (34, 22) | 736 | 758 (gain 30) |
| The camp's road post (31.5, 19.5), sight 7 | 143 | 115 |

- The JN I route from the start to `muster_north` stays on its tiles (+10). The road garrison `jn_belt_road`
  (31.5, 19.5) first sees it 13 tiles out in both.
- No enemy first-sight moved on any Jurf Nadi route measured:
  - JN I: a recon walk from the start (44, 42) up the east ground to (40, 10) is never seen by `jn_belt_road` or the fence
    watch ATGM (41.5, 2.5), flat or with the bank.
  - JN II: the start-to-checkpoint walk is first seen by the road garrisons 5 out in both, and the `ring_west` wave is
    unchanged.
  - JN III: the start-to-square walk climbs 2 on the same tiles.
- Both civilian groups' lines to `order_point` are unchanged, at 21 and 35 steps.

**What it decides (sight).**
- The open east becomes two places: the lee, where a force assembles unseen from the camp edge, and the bank top, which
  sees more than the flat plain did.
- Most of the camp's own sightlines into the east were already cut by its houses. The pair (40, 20) to the cell at
  (17.5, 12.5) is blocked flat and with the bank. So the bank adds less than the 178-tile number suggests.
- **Value is in viewsheds of posts I placed, not in any measured enemy contact.** Jurf Nadi II and III fight in the
  west (the checkpoint, the orchard, the square), and there the bank decides nothing measured. "One edit for three
  missions" is a cost here (three plans to re-read), not a multiplier. That is why it ranks sixth, not third.

**Touches.**
- `muster_north` (33, 12) and `muster_south` (33, 26) stand on the level-1 skirt. These are Jurf Nadi I trigger move
  targets (`jurf_nadi_1_recon.json` lines 364, 381, 413).
- Also covered: 2 of 56 tiles of the `checkpoint` zone (JN II's hold).
- No spawn, garrison or structure. Buildings split 0.
- JN II lists `field_works`, and the bank's slopes refuse them.

**Rejected alternative (measured): the orchard terrace.** The orchard at x 4-21, y 38-44 at level 2 is 180 tiles. It puts
**every** Jurf Nadi II garrison on level 2: ATGM (18.5, 38.5), mortar (19.5, 40.5), militia (12.5, 38.5) and (16.5, 41.5).
It puts both firing-position structures there, at (12, 38) and (16, 41). It covers all of `orchard_edge` and the
`orchard_point` marker. Yet it changes almost nothing: the orchard ATGM loses 22 tiles, and the wave from `ring_west`
is first seen at the same step.

**Re-read:**
- `tools/src/backtest/plans/jurf_nadi.ts`, `jurf_nadi_util.ts`;
- `tools/src/backtest/jn_probe.ts`;
- `tools/src/jn_civilians.test.ts`, `tools/src/jn_drama.test.ts`;
- `tools/src/backtest/play-order.test.ts`;
- `tools/src/backtest/posture-ladder.ts`, `tools/src/backtest/posture-report-only.test.ts`;
- `tools/src/backtest/income-shipped.test.ts`, `tools/src/backtest/income-proposal.test.ts`, `tools/src/income_census.test.ts`;
- `tools/src/start_layout.test.ts`;
- `tools/src/runtime_digest_shipped.test.ts` (it names Jurf Nadi I's abduct row);
- `tools/src/validate_works.test.ts`.

### 5.4 Jurf Nadi IV (`jurf_nadi_4`): the spoil heap (measured)

**Landform.** The tunnel's spoil, heaped where the mission already calls it `spoil_field` [19,27,10,6]: top x 21-26,
y 29-31, level 2, skirt 1. That is 40 tiles, 1 rise. The precedent is Deir Amun's spoil field, at elevation 4.

```
     1111222222222233333333334   1111222222222233333333334
     6789012345678901234567890   6789012345678901234567890
  26 .......rr................   0000000000000000000000000
  27 .......rr................   0000000000000000000000000
  28 .......rr.............2..   0000111111110000000000000
  29 .....1.rr................   0000122222210000000000000
  30 .......rr.2..............   0000122222210000000000000
  31 .......rr................   0000122222210000000000000
  32 .......rr...1............   0000111111110000000000000
  33 .......rr................   0000000000000000000000000
```

**Measured.**
- A post at (24, 33), sight 16, just south of the heap, drops from 760 to 538 tiles. The heap screens the complex from
  the south.
- The heap top gains nothing over the open map (750 to 745).
- The complex's firing positions and the fence-watch ATGM (36.5, 24.5) see the start-to-complex route at the same steps.
- The wave from `fence_north` to `spoil_point` climbs 2 (+20).

**Decides:** little. The posts that would care have sight 7, and the heap is farther than that.

**Touches:** the `spoil_point` marker (26, 30), which is the wave's target, at level 2, and 40 of 60 tiles of `spoil_field`.

**Re-read:**
- `tools/src/backtest/plans/jurf_nadi.ts`;
- `tools/src/backtest/jn_probe.ts`;
- `tools/src/start_layout_s4.test.ts`;
- the every-build list.

### 5.5 Beit Sahwan III (`beit_sahwan_3`): the boulevard hump (measured)

**The mission.** The primary kill is the ATGM at (39.5, 23.5), looking west down the boulevard (rows 21-22). The old town
is dense on x 12-47. One wave at 300 s runs from `mortar_line` to `town_center` (28, 21).

**Landform.** A hump across the boulevard: top x 33-34, y 19-24, level 2, skirt 1. That is 32 tiles, 1 rise.

```
     2222333333333344444444   2222333333333344444444
     6789012345678901234567   6789012345678901234567
  16 hhrr.mmm.s1.hhb.rr....   0000000000000000000000
  17 ..rr............rr....   0000000000000000000000
  18 ..rr............rr..2.   0000001111000000000000
  19 1.rr..11........rr..2.   0000001221000000000000
  20 .2rr.1..........rr....   0000001221000000000000
  21 rrrrrrrrrrrrrrrrrrrrrr   0000001221000000000000
  22 rrrrrrrrrrrrrrrrrrrrrr   0000001221000000000000
  23 2.rr.1.......2..rr...1   0000001221000000000000
  24 1.rr..11....===.rr....   0000001221000000000000
  25 ..rr..........2=rr....   0000001111000000000000
  26 ..rr............rr..1.   0000000000000000000000
```

**Measured.**
- The ATGM first sees armour coming from the assembly (4, 20) at **6 tiles out instead of 10**. The route keeps its 35
  steps at +20 cost. The ATGM's viewshed drops 244 to 217.
- The cost falls on the defender too: a KDF post at the town centre (29, 21) first sees the 300 s wave **6 out instead
  of 13**, and its viewshed drops 370 to 304.

**Decides (sight):** a hull-down approach to the primary target, paid for by a shorter warning in the hold.

**Touches:** 32 of 768 tiles of the `town` zone. Nothing else.

**Prior work.** The 25 Oct proposal's knoll under the ATGM at (40, 23) gave 268 to 268, so it recommended keeping the
map flat. The hump is a different, measured placement, but it inherits that verdict's caution.

**Re-read:**
- `tools/src/beit_sahwan_ground.test.ts`: **pins the map flat**, lines 166 and 348.
- `tools/src/backtest/bs_ladder.ts`.
- `tools/src/backtest/challenge-reading.test.ts`.
- `tools/src/backtest/income-shipped.test.ts`, `tools/src/backtest/income-proposal.test.ts`, `tools/src/income_census.test.ts`.
- `tools/src/map_visibility.ts` and `.test.ts`.
- `tools/src/walk_carryover.ts`, `tools/src/walk_world.ts`.
- `tools/src/golden-diff/capture-protocol.ts`: the `combat` scenario plays this mission. It is report-only, so its
  capture moves but gates nothing.

### 5.6 Bir Tarsha IV and V (`bir_tarsha_4`, `bir_tarsha_5`): the hamlet's lee (measured)

**Landform.** The lee that Bir Tarsha's design §3.4/§3.5 asked for. A crest south of the hamlet: top x 18-34 at y 18,
level 2, with skirts at y 17 and y 19 and ends at x 17 and x 35. That is 57 tiles, 1 rise. It stops one tile short of the
`^` ridge at x = 36.

```
     111111222222222233333333   111111222222222233333333
     456789012345678901234567   456789012345678901234567
  12 ......................^.   000000000000000000000000
  13 rrrrrrrrrrrrrrrrrrrr..^.   000000000000000000000000
  14 ......................^.   000000000000000000000000
  15 ......................^.   000000000000000000000000
  16 ........1.............^.   000000000000000000000000
  17 ..............1.......^.   000111111111111111111100
  18 ......................^.   000122222222222222222100
  19 ......................^.   000111111111111111111100
  20 ...HHHH...............^.   000000000000000000000000
  21 ......................^.   000000000000000000000000
  ..   (rows 22-25: T walls at x 36)
  26 rrrrrrrrrrrrrrrrrrrrrrTr   000000000000000000000000
  27 rrrrrrrrrrrrrrrrrrrrrrTr   000000000000000000000000
```

**Measured.**

| Reading (Bir Tarsha IV) | Flat | Crest |
|---|---|---|
| Fence Road post (24, 26) to `bait_lee` (20, 13) | sees | **BLOCKED** |
| Fence Road post (24, 26) to the centre vent bt4_c (24, 17) | sees | **BLOCKED** |
| Two hamlet posts at (20, 14) and (28, 14), sight 10 | 407 | 316 |
| Three Fence Road posts | 673 | 636 |

- Bir Tarsha V shows the same pattern: 415 to 316 and 902 to 852.
- Routes stay on their tiles at the same cost.
- A first draft that ran the crest to x 9 put five starting-force units on its skirt (`ifv_namer` ×2, `yahalom_squad`,
  `mortar_team`, `ugv_recon_dog`). The x 17-35 extent clears them all.

**Decides (sight): exactly the dead ground the design wanted.** What sits in the lee is hidden from the Fence Road, and
from the crest you see down into it.

**But it undoes F-5's rework.**
- The trigger `bt4_lee_opens` spawns two `atgm_cell` at `bait_lee` (20, 13) when the player enters `fence_works`. The rework
  made that bait work because the lane SEES it at 13.6 tiles.
- Behind the crest the bait is invisible from the lane. So the bait, its trigger and F-5's numbers must be redesigned:
  move the spawn onto the crest, or accept a lee ambush. That is a mission edit, and the reason this ranks third, not first.

**Touches.**
- Bir Tarsha IV: vent `bt4_c` (24, 17) and the militia garrison at (24.5, 17.5), both on the level-1 skirt.
- Bir Tarsha V: vents `bt5_c` (30, 18) at level 2 and `bt5_d` (34, 17) at level 1, the militia at (30.5, 18.5) at level 2,
  and 12 of 60 tiles of `rescue_refuge`.

**Re-read:**
- `tools/src/bir_tarsha_maps.test.ts`: the flat pin, plus its line 118 loop over `bir_tarsha_4` and `_5`.
- `tools/src/bir_tarsha_doctrine.test.ts`, `tools/src/bir_tarsha_blades.test.ts`, `tools/src/bir_tarsha_commander.test.ts`.
- `tools/src/backtest/plans/bir_tarsha.ts`, `bir_tarsha_4.ts`, `bir_tarsha_5.ts`.
- `tools/src/backtest/posture-ladder.ts`, `tools/src/backtest/posture-report-only.test.ts`.
- `tools/src/start_layout.test.ts` (IV), `tools/src/start_layout_s4.test.ts` (V).
- Section 3.4/3.5 of the design and its level-script F-5.

### 5.7 Qasr Liwan II–V (`qasr_liwan_2` to `_5`): the Cut's north bank (measured)

**Landform.** "The Cut" is the full-width road at y = 41. The Qasr Liwan MDD makes the ground south of it (y 42-47) the
brigade's. The proposal is a bank on its north side: a 2-level line one row back, with 1-level rows either side and a
gap cut to 0 where a road or a footprint crosses.

**The four sketches, as finally measured** (the crest starts at x = 4 on II-IV, see the defect note below).

Qasr Liwan II: the bank runs x 3-39, rows 37-39. The gap at x 25-30 is the Cut gate, between the `T` checkpoint lines.
That is 93 tiles, 2 rises.

```
     0000000000111111111122222222223333333333444   0000000000111111111122222222223333333333444
     0123456789012345678901234567890123456789012   0123456789012345678901234567890123456789012
  36 ..r.ss....................r.ooooo.......r..   0000000000000000000000000000000000000000000
  37 ..r.......................r.ooooo.......r..   0001111111111111111111111000000111111111000
  38 ..r..............................11.....r..   0001222222222222222222221000000122222221000
  39 ..r....................H..........H.....r..   0001111111111111111111111000000111111111000
  40 ..r.....................TTTT..TTTT......r..   0000000000000000000000000000000000000000000
  41 rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr   0000000000000000000000000000000000000000000
```

Qasr Liwan III: the bank runs x 3-36, rows 37-39, with the gap at x 28-31. That is 90 tiles, 2 rises.

```
     0000000000111111111122222222223333333333444   0000000000111111111122222222223333333333444
     0123456789012345678901234567890123456789012   0123456789012345678901234567890123456789012
  36 ..rss..........................r........r..   0000000000000000000000000000000000000000000
  37 ..r............................r.....hh.r..   0001111111111111111111111111000011111000000
  38 ..r.2...........22...............11..hh.r..   0001222222222222222222222221000012221000000
  39 ..r....................H..........H.....r..   0001111111111111111111111111000011111000000
  40 ..r.....................TTTT..TTTT......r..   0000000000000000000000000000000000000000000
  41 rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr   0000000000000000000000000000000000000000000
```

Qasr Liwan IV: the bank runs x 3-39, rows 38-40, with the gap at x 16-18 on the north-south road. That is 102 tiles,
2 rises.

```
     0000000000111111111122222222223333333333444   0000000000111111111122222222223333333333444
     0123456789012345678901234567890123456789012   0123456789012345678901234567890123456789012
  36 ..r....ss.hh.....r..ss...............ss.r..   0000000000000000000000000000000000000000000
  37 ..r....ss2hh.....r..ss...............ss.r..   0000000000000000000000000000000000000000000
  38 ..r..............r......................r..   0001111111111111000111111111111111111111000
  39 ..r..............r......................r..   0001222222222221000122222222222222222221000
  40 ..r..............r......................r..   0001111111111111000111111111111111111111000
  41 rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr   0000000000000000000000000000000000000000000
```

Qasr Liwan V: the bank runs x 12-40, rows 38-40, with the gap at x 29-31 on the north-south road. That is 78 tiles,
2 rises.

```
     0000000000111111111122222222223333333333444   0000000000111111111122222222223333333333444
     0123456789012345678901234567890123456789012   0123456789012345678901234567890123456789012
  36 ..r...........................rhh.......r..   0000000000000000000000000000000000000000000
  37 ..r.......ss.............ooooor........2r..   0000000000000000000000000000000000000000000
  38 ..r.......ss.............ooooor.....1...r..   0000000000001111111111111111100011111111100
  39 ..r...........................r.........r..   0000000000001222222222222222100012222222100
  40 ..r...........................r.........r..   0000000000001111111111111111100011111111100
  41 rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr   0000000000000000000000000000000000000000000
```

**A draft defect the probe found, and fixed.** The first drafts of II-IV started the crest at x = 3, so a level-2 tile
stood next to the coast road at x = 2, which is at 0. That is a 2-level step; on IV the east end did the same at x = 39
and 40. Starting the crest at x = 4, and ending it at x = 38 on IV, fixes it. All four maps now measure a largest open
step of 1.

| Map | Assembly or staging posts | Flat | Bank | What else |
|---|---|---|---|---|
| Qasr Liwan IV | assembly posts (28.5, 43.5) and (33.5, 45.5), sight 11 | 334 | **235** | the forecourt civilians climb 1 to the clinic refuge (same 12 steps) |
| Qasr Liwan V (x 12-40) | assembly posts | 303 | 241 | the shore posts first see the start-to-pump route one step later |
| Qasr Liwan III | staging ON the bank | 224 | 251 | |
| Qasr Liwan II | nothing measurable | | | |

**Decides (sight):** the brigade's ground south of the Cut becomes dead ground to the city, which is what the MDD says it
is. On IV and V it is real; on II and III it is marginal.

**One small route effect:** the gap becomes the way through.
- Qasr Liwan II's vehicle route from the start to the Cut gate passes through the gap at x 25-30: 21 steps against 20, +6.
- Qasr Liwan III's route to the staging does the same: 16 steps against 14, +12.

Where the gaps go is therefore a design decision, not a fix-up.

**Touches.**
- Qasr Liwan II: the vent `ql2_vent_south` (6, 38) and its marker at level 2, and three civilian groups on level 1.
- Qasr Liwan III: `handover_point` (12, 38) and `water_mk` (17, 38) at level 2, and parts of `staging`, `handover` and
  all of `water_point`.
- Qasr Liwan IV: the `clinic_refuge_point` marker (29, 38) at level 1.
- Qasr Liwan V: vent `ql5_deep_cut` (22, 39) at level 2.
- Each map needs its own gaps: the four grids differ by about 600 tiles each.

**Re-read:**
- `tools/src/qasr_liwan_doctrine.test.ts`;
- `tools/src/backtest/plans/qasr_liwan.ts`;
- `tools/src/backtest/income-shipped.test.ts`, `tools/src/backtest/income-proposal.test.ts`,
  `tools/src/income_census.test.ts` (II, III);
- `tools/src/backtest/posture-report-only.test.ts`;
- `tools/src/backtest/posture-ladder.ts` (IV);
- `tools/src/start_layout.test.ts` (III, V).

**Also weighed and not proposed:** the bigger idea of a city plain at 2 with the Cut sunk to 0. It is about 2,000 tiles
per map and gives NO rise, because the median becomes 2 (section 2).

### 5.8 Qasr Liwan I (`qasr_liwan`): make the tower knoll a knoll (measured)

**Landform.** The map already names it: the marker `tower_knoll` (32, 5) and two `n` tiles at (32, 5) and (33, 6). The
proposal raises it: top x 31-34, y 4-6, level 2, skirt 1. That is 30 tiles, 1 rise.

```
     111111111122222222223333333333444   111111111122222222223333333333444
     012345678901234567890123456789012   012345678901234567890123456789012
  03 rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr..   000000000000000000001111110000000
  04 ...........r.............2....r..   000000000000000000001222210000000
  05 ..hh..ss...r..s.......n.......r..   000000000000000000001222210000000
  06 ..hh..ss...r..s........n...hh.r..   000000000000000000001222210000000
  07 .....===.==r...............hh.r..   000000000000000000001111110000000
```

**Measured.**
- A sight-16 post on the knoll gains 56 tiles (342 to 398).
- The militia already posted there (`ql_post_tower`, (32.5, 5.5), sight 7) gains nothing.
- A drone at the start (40, 3) loses 35 tiles behind it.
- The start-to-house route is unchanged in cost (a tie, 15 tiles differ).

**Decides:** little, beyond the name and 30 intel. **Touches:** the `tower_knoll` marker, the militia garrison (now on
level 2), and 24 of 432 tiles of `ql_edge`.

**Re-read:**
- `tools/src/qasr_liwan_doctrine.test.ts`;
- `tools/src/backtest/plans/qasr_liwan.ts`;
- `tools/src/start_layout.test.ts`.

**Note:** Qasr Liwan IV has a warehouse at (29-32, 4-6), so the knoll is a Qasr Liwan I feature only.

### 5.9 Khan Rafid IV (`khan_rafid_4`): the upper-town shelf (measured)

**Landform.** The upper town on a shelf: all of y 0-20 at level 2, and y 21 at level 1. That is 1,056 tiles, 1 rise. It
keeps the house at (36-37, 19-20) on one level.

```
     1111111111222222222233333333334   1111111111222222222233333333334
     0123456789012345678901234567890   0123456789012345678901234567890
  19 .s.............1..........hh...   2222222222222222222222222222222
  20 ....s.....................hh...   2222222222222222222222222222222
  21 ........s.s.1..................   1111111111111111111111111111111
  22 ......2..........s..s..........   0000000000000000000000000000000
```

**Measured.**
- A post on the lip at (23, 20) gains 28 tiles.
- A post at `souk_corner` (29, 24) loses 64.
- The approach to `yard_gate` climbs 2 on the same tiles, and the upper garrison sees it at the same step.

**Decides:** a lip to hold, at the cost of the largest edit on the list.

**Touches:**
- six markers;
- all of `houses_n`, `houses_w`, `houses_e`, `block_yard`, `lane_head` and `kr4_away`;
- five garrisons and the taken civilian at (23.5, 11.5).

**Re-read:**
- `tools/src/kr4_second_floor.test.ts`;
- `tools/src/backtest/plans/khan_rafid_4.ts`;
- `tools/src/backtest/passive-sweep.ts`;
- `tools/src/backtest/income-shipped.test.ts`, `tools/src/backtest/income-proposal.test.ts`, `tools/src/income_census.test.ts`;
- `tools/src/runtime_digest_shipped.test.ts` (it names Khan Rafid IV's abduct row);
- `tools/src/start_layout.test.ts`;
- `tools/src/khan_rafid_doctrine.test.ts`.

### 5.10 Beit Sahwan I (`beit_sahwan_outskirts`): the east ridge (measured)

**Landform.** The 25 Oct draft, kept with one fix: level 2 along x = 41 for y 12-19 and y 24-34, skirts at x 40 and 42,
the road rows 21-22 cut to 0, and the rows either side of the road ramped to 1. That is 69 tiles, 2 rises.

```
     33333344444444   33333344444444
     45678901234567   45678901234567
  14 ..ooo.o.o.....   00000012100000
  15 222222........   00000012100000
  ..   (rows 16-19 the same; row 20 ramps to 1)
  20 222222........   00000011100000
  21 rrrrrrr.......   00000000000000
  22 rrrrrrr.......   00000000000000
  23 2.............   00000011100000
  24 2.............   00000012100000
```

**Measured.**
- The east crews (technicals (42.5, 14.5) and (42.5, 30.5), mortar (44.5, 24.5), sight 9) drop 390 to 274.
- The HVT ATGM's viewshed drops 212 to 166.
- The drone pairs into the east do not change: drone to mortar sees in both; drone to technical and drone to paramotor
  are blocked in both.
- The armour route to the ATGM is unchanged.
- On the first draft (no ramp at rows 20 and 23), a foot route from the assembly to the mortar pit went through the
  ridge's road cut: same 40 steps, +8 instead of the climb's +20, and 39 tiles differ. It was not re-run on this draft.

**Prior work** called it "optional, not recommended".

**Touches:** both technicals stand on the level-1 skirt.

**Costs, all read:**
- the gated golden scenarios `quiet`, `vehicle`, `kitted` and `fogged`, and the report-only `dusk`
  (`tools/src/golden-diff/capture-protocol.ts`);
- the menu diorama `data/front/menu_diorama.json`, then a `pnpm plate:host` re-photograph;
- `VERSUS_FAIR_MAPS` and `WIN_MODE_FAIR_MAPS.points` (`packages/net/src/config.ts`), and the modes file;
- `PIN_MAPS` in `tools/src/backtest/versus-breach.ts`.

**Re-read:**
- `tools/src/beit_sahwan_ground.test.ts`;
- `tools/src/golden-diff/capture-protocol.ts`, `screens-check.ts`, `baseline.ts`, `baseline.test.ts`;
- `tools/src/backtest/versus-breach.ts` and `.test.ts`, `tools/src/backtest/versus-probe.test.ts`;
- `tools/src/backtest/challenge-reading.test.ts`, `commander-scenarios.test.ts`, `probe-guards.test.ts`, `vehicle-overlap-probe.ts`;
- `tools/src/perf/draw-census.ts`, `building-census.ts`, `bloom-census.ts`;
- `tools/src/walk_carryover.ts`;
- `tools/src/start_layout.test.ts`;
- `packages/app/src/sandbox-anchors.ts` and `.test.ts`;
- `packages/net/src/config.ts`, `packages/net/src/config.test.ts` and `packages/net/src/protocol.test.ts`;
- `tools/src/net/two-engine.ts`, `two-client.test.ts`, `two-client-formation.test.ts`, `arena-control.test.ts`,
  `arena-replay.test.ts`, `match-recorder.test.ts` and `win-mode-harness.test.ts`.

**Not a dependency:** `packages/sim/src/determinism.test.ts` names the map only as a string in a synthetic mission.

### 5.11 Khan Rafid I (`khan_rafid`): the ward tell (measured: no change)

**Landform.** The walled ward [20,17,9,7] on a tell: inside at 2, the wall ring at 1. That is 99 tiles.

```
     1111111122222222223333333   1111111122222222223333333
     2345678901234567890123456   2345678901234567890123456
  16 .r...................r...   0000000111111111110000000
  17 .rwwwww=====.=====...rwww   0000000111111111110000000
  18 .rwwwww=.kkk..mmm=...rwww   0000000122222222210000000
  ..   (rows 19-22 the same)
  23 .r.....=====.=====111r1ss   0000000111111111110000000
  24 .r11111...........111r111   0000000111111111110000000
```

**Measured:**
- the watch posts at (19, 11) and (29, 11): 77 to 77;
- the lane posts: 174 to 173;
- a ward post: 86 to 82;
- the civilians' line to `civ_refuge` climbs 1, same tiles.

**It decides nothing.** It also covers `civ_refuge`, `ward_gate`, `ward_north_gate`, a garrison and both civilian
groups. The 25 Oct proposal's Old Town shelf on Khan Rafid II reached the same verdict.

**Re-read** (if it were ever built):
- `tools/src/khan_rafid_doctrine.test.ts`, `tools/src/khan_rafid_ground.test.ts`, `tools/src/deir_amun_doctrine.test.ts`;
- `tools/src/backdrop_census.test.ts`;
- `tools/src/backtest/challenge-reading.test.ts`, `tools/src/backtest/probe-guards.test.ts`;
- the every-build list.

### 5.12 Khan Rafid III (`khan_rafid_3`): the store on a rise (measured: no change)

**Landform.** The walled store [9,1,12,7] lifted to 2, with the wall ring at 1. That is 84 tiles.

```
     0000111111111122222222223   0000111111111122222222223
     6789012345678901234567890   6789012345678901234567890
  01 ...============..........   0001111111111110000000000
  02 ...=.ss....www=........ss   0001222222222210000000000
  ..   (rows 03-06 the same)
  07 ...=====.======.....ss..h   0001111111111110000000000
```

**Measured:**
- the store garrison: 125 to 124;
- the wave from `north_road` is never seen by it, flat or raised;
- the start-to-store route is first seen at the same step.

**It decides nothing,** and `tools/src/khan_rafid_ground.test.ts:262` pins the map flat. The 25 Oct proposal's terraced
orchards here cost a post 72 tiles of view (196 to 124) and were rejected for that.

**Re-read** (if it were ever built):
- `tools/src/khan_rafid_ground.test.ts` (the flat pin), `tools/src/kr4_second_floor.test.ts`,
  `tools/src/first_contact_start.test.ts`;
- `tools/src/backtest/kr_ladder.ts`, `tools/src/backtest/playtest-run.ts`;
- `tools/src/backtest/bought-tracks.test.ts`, `tools/src/backtest/spacing-census.test.ts`,
  `tools/src/backtest/spend-table.test.ts`;
- `tools/src/backtest/income-proposal.ts` and `.test.ts`;
- `tools/src/perf/memory-budgets.ts` and `.test.ts`, `tools/src/perf/memory.ts`;
- `packages/app/src/terrain-splice.test.ts`;
- `packages/sim/src/garrison.test.ts`.

### 5.13 First Light (`marj_perimeter`): the outpost knoll (measured: no change) — LAST BUT ONE

**Landform.** A knoll under the outpost: top x 19-22, y 12-14, level 2, skirt 1. That is 30 tiles, 1 rise.

```
     11111122222222223   11111122222222223
     45678901234567890   45678901234567890
  11 .................   00001111110000000
  12 .o.......nn....o.   00001222210000000
  13 .......o....o....   00001222210000000
  14 .................   00001222210000000
  15 .................   00001111110000000
  16 ...==============   00000000000000000
```

**Measured:**
- three raid routes from the north edge stay on their tiles at the same cost and are first seen at the same steps;
- the north-face posts lose 9 tiles;
- the knoll post gains 0;
- the north-west families' line to the refuge is unchanged.

**It decides nothing.** It covers the `outpost` marker and `assault_nw`, and all of `outpost_ground`.

The 25 Oct proposal tried three other drafts here, a north crest, diagonal swells and road swells. Each did nothing or
cost the force its view.

**Ranked last but one by rule:** First Light is the first real battle a player meets. Its pins include
`tools/src/first_light_fence.test.ts`, `tools/src/validate_force_to_gate.test.ts`, `tools/src/backtest/fl_ladder.ts`,
`tools/src/backtest/wh_pacing.ts`, `tools/src/backtest/plans/beit_sahwan.ts`, `tools/src/backtest/passive-probe.test.ts`,
`tools/src/backtest/challenge-reading.test.ts`, `tools/src/beit_sahwan_ground.test.ts` and `tools/src/start_layout.test.ts`.

### 5.14 The tutorial (`tutorial_ground`): the east-view knoll (measured: no change) — LAST

**Landform.** A knoll under the olive grove the tutorial points at: top x 31-35, y 12-15, level 2, skirt 1. That is 42
tiles, 1 rise.

```
     22222222333333333   22222222333333333
     23456789012345678   23456789012345678
  11 .......o.o.......   00000000111111100
  12 ......oo.o.o.....   00000000122222100
  13 ......o.o.o......   00000000122222100
  14 .................   00000000122222100
  15 ..hh.............   00000000122222100
  16 ..hh.............   00000000111111100
```

**Measured:**
- a squad on the knoll at (33, 13) sees 197 tiles, flat or raised;
- the drone at (38.5, 24.5) loses 20;
- the walk from `kdf_start` to `olive_east` climbs 2 on the same tiles;
- the clinic civilians' line is unchanged.

**It decides nothing,** and no tutorial step teaches high ground: the `use_the_ground` step reads "move into the rocks or
right-click the house". It covers `olive_east` and 42 of 72 tiles of `z_east_view`. The 25 Oct proposal's knoll at
(20, 12) gave 366 to 366.

**Last by rule:** it is the first mission a player meets, and its `open-ground` golden scenario frames it. Its pins
include:
- `tools/src/golden-diff/capture-protocol.ts`, `baseline.ts` and `baseline.test.ts`;
- `tools/src/backtest/passive-probe.test.ts`, `tools/src/backtest/posture-ladder.test.ts`;
- `tools/src/backtest/versus-probe.ts` and `.test.ts`;
- `tools/src/start_layout.test.ts`.

---

## 6. What every build moves, whichever map (read)

Any `elevation` key added to any of these maps turns these checks red or moves them, and each needs its edit in the same
commit:

| File | Why |
|---|---|
| `tools/src/high_ground_maps.test.ts` | Relief 31, flat 28, the RISES table and its comment, which calls these maps flat by design. |
| `tools/src/sim_epoch.test.ts`, with `packages/sim/src/sim-epoch.ts` | The fingerprint folds `data/maps` by value (GH-2208), so the test goes red until `SIM_EPOCH_RECORD` and a history line are edited. Whether the epoch moves is the author's call in that line. I recommend it moves: elevation changes sight and route cost, so a mid-mission save from before it would resume into other rules. |
| `packages/app/src/height-blend-field.test.ts` | A new relief map must be added to `UNCENSUSED_RELIEF`, or given a census entry. |
| `packages/app/src/terrain-defaults.fixture.json`, via `packages/app/src/terrain-defaults.test.ts` | The per-map composed-terrain digest. Regenerate only that map's pin, and say so. |
| `tools/src/map_distinctness.ts` / `.test.ts` | Elevation joins the comparison. Read, not run: elevation can only make a pair MORE alike (`tooAlike`), so a family's `NAMED_EXCEPTIONS` stays needed and its demotion assertion stays green. |
| `tools/src/backtest/playtest.ts` | `LADDER_CREDITS`, because a plan re-solved on new ground can move a mission's pay. Wadi Halam I's crest moved it by 10 (`packages/economy/src/stores.ts` history). |
| `tools/src/validate_time_limit.test.ts` | Per-mission time limits against the playtest. |
| `packages/app/src/sandbox-anchors.pinned.json` | A per-map sandbox anchor. Check that it is not on the new slope. |
| `tools/src/presentation_census.ts`, `tools/src/relief_census.ts`, `tools/src/map_visibility.ts` / `.test.ts` | These read `map.elevation` for every map. `map_visibility.test.ts` covers every campaign map. Re-read them; not run. |

Checked and NOT moved: `packages/data/src/content-manifest.ts` is generated, but it carries only each map's `name`
(read), so an `elevation` key does not change it.

Then the per-map lists in section 5. The town's design doc also needs an amendment: its "Why flat" paragraph is the
record a relief build reverses.

---

## 7. Ranking: value of relief per cost

The value is what the measured sight change does for a mission objective. The cost is:

- the maps and missions touched;
- the markers and spawns covered;
- the flat pins and goldens moved;
- versus;
- any mission rework;
- reversing a "flat by design" record, which every row pays.

| Rank | Map(s) | Landform | Value (measured) | Cost |
|---|---|---|---|---|
| 1 | `mina_sahil` (MS I) | kurkar ridge, x 35, 57 tiles | Raze approach: the ATGM first sees the column at 3 tiles (8 flat). Staging is out of the line's sight; the crest still sees the line. | One map, one mission. No flat pin, golden or versus file. 5 of 25 tiles of a secondary capture zone are on a skirt. Field works are refused on the slope. |
| 2 | `bir_tarsha` (BT I) | gate swell, y 26-27, 68 tiles | The road approach is dead ground until 7 tiles (10 flat). The crossroads loses the gate and the watch moves onto the shoulder. | One map plus continuity for II and III. Edit the BT flat pin and the doctrine test. A perf frame sits on it. |
| 3 | `bir_tarsha_4`, `_5` | hamlet lee, y 18, 57 tiles | Restores the dead ground the design wanted. The lane loses `bait_lee` and the centre vent. | Reworks F-5's bait and trigger. Vents and militia sit on the skirt. Two maps. |
| 4 | `beit_sahwan_3` | boulevard hump, 32 tiles | The primary ATGM sees the armour at 6 tiles (10 flat). | The hold's warning falls from 13 to 6. Two flat pins. The report-only `combat` capture moves. |
| 5 | `qasr_liwan_4`, `_5` (II, III for continuity) | the Cut's north bank | The assembly is hidden from the city: 334 to 235 (IV), 303 to 241 (V). The shore posts on V see the start one step later. | Four distinct grids, each with its own gaps. Markers and vents covered on II, III and V. |
| 6 | `jurf_nadi` (JN I–III) | east bank, x 34, 87 tiles | The open east gets a lee (178 tiles hidden from the west) and a bank top (+30). No enemy first-sight moved on any route measured; JN II and III fight in the west. | One edit for three missions, so three plans and two field-works missions. Two trigger markers are on the skirt. |
| 7 | `qasr_liwan` (QL I) | the tower knoll, 30 tiles | A sniper on it gains 56. The post on it gains nothing. | Cheap. Covers the named marker and a garrison. |
| 8 | `jurf_nadi_4` | spoil heap, 40 tiles | It screens the complex from the south start. Nothing changes for the enemy posts measured. | Covers the wave's target marker. |
| 9 | `khan_rafid_4` | upper shelf, 1,056 tiles | A lip worth +28 to one post. | The largest edit. Six markers, five garrisons and the taken civilian covered. |
| 10 | `beit_sahwan_outskirts` | east ridge, 69 tiles | The east crews lose 116 tiles. No drone pair changes. | 4 gated goldens plus dusk. The menu diorama plate. Versus fair map, points mode, modes file and breach pin. |
| 11 | `khan_rafid` (KR I) | ward tell | none (77 to 77) | Covers the refuge, gates and civilians. |
| 12 | `khan_rafid_3` | store rise | none (125 to 124) | A flat pin. |
| 13 | `marj_perimeter` (First Light) | outpost knoll | none | **Last by rule:** the first real battle a player meets. |
| 14 | `tutorial_ground` | east-view knoll | none | **Last by rule:** the first mission a player meets. The `open-ground` golden moves. |

Four maps (`mina_sahil_2`–`_4`, `bir_tarsha_2`/`_3`) appear only as continuity followers of their family's lead.

---

## 8. Recommendation: the first build

**Build Mina Sahil I's kurkar ridge (5.1) on `data/maps/mina_sahil.json` alone.** It needs the lead's ruling, because
`docs/campaign/mina_sahil/design.md` line 219 says "Flat.".

**Why this one first:**
- It has the largest measured change to a primary objective on the list: 8 tiles of warning to 3, on the raze.
- It charges the mission's other primaries nothing: the holds' first sight of every wave is unchanged (5.1).
- It is the cheapest build: one map and one mission. It covers no marker, spawn, garrison or structure. It moves no
  golden, no versus file and no explicit flat pin.
- It copies the one relief feature already shipped on a campaign map: Wadi Halam I's crest, same shape, same mechanism.
- It is the right landform for the ground.

**What the build should do:**

1. **Grid.** Write the 48-row `elevation` key: zeros everywhere, plus the band in 5.1 (x 34-36, y 13-31). Run
   `pnpm validate:data`.
2. **Pin.** Add one claim, with its own control: the same map with the `elevation` key removed. Candidate pins from this
   document's measurements:
   - the staging Lavi (41.5, 22.5) cannot see the line ATGM (31.5, 18.5), and can with the ridge flattened;
   - the ATGM's first sight of the column comes at 3 or fewer tiles, against 8 flat.

   Before it lands, run the falsification: set the crest to 1. Section 2 says a 1-level step blocks no one, so both pins
   must go red. That mutation was **not run** here.
3. **Every-build list** (section 6), including the sim epoch.
4. **Mina Sahil re-read list** (5.1). Re-solve `plans/mina_sahil_1.ts` if the playtest plan stalls, and let CI's
   `pnpm playtest` read the new pay.
5. **Continuity.** MS II–IV keep flat in this build, and the lead rules on continuity. Measured: carrying the ridge
   decides nothing on II and costs III and IV their rear view.

**Second build:** Bir Tarsha I's gate swell. **Third:** Bir Tarsha IV's lee, once F-5's bait is redesigned for it.
**Do not start with:**
- Bir Tarsha IV's lee, until someone has redesigned F-5's bait for it;
- Jurf Nadi's bank: it moved no enemy contact measured;
- Beit Sahwan I, until its goldens and versus slot are worth moving.

---

## 9. GH-161's "64x64 spike": partly answered

**Source.** `gh issue view 161` failed: `gh` is not authenticated in this session. **The issue text itself was not read.**
The spike's wording is taken from two places outside the repository:

- the 25 Oct hills proposal §6: "GH-161's own spike is the right first step, after the bank has been played: one 64×64
  sandbox map, with the frame and the flow-field compute measured";
- the 10 Nov audit row in the coordination notes' agent-report audit: "GH-161 | STILL OPEN | Relief shipped only on
  Wadi Halam; campaign maps flat, no 64×64 spike, no golden valley scenario".

**Answered: relief on maps bigger than 48, measured (read).**
- Four maps above 48 carry elevation:
  - `rujm_sawda` (80x80, levels 0-6, 28 rises);
  - `wadi_tarfan_l` (96x96, 0-4);
  - `milh_flats_l` (96x96, 0-5);
  - The Long Crest, `long_crest` (96x96, 1-5, one rise of 2,982 tiles).
- The Long Crest opened on 2 Dec 2026 (GH-2003). It had passed fairness (GH-1806), frame cost (GH-1812, GH-1817) and the
  net budget (`docs/agent-notes/maps-and-terrain-design.md`).
- The ground, scatter and ditch above 48x48 are chunked (GH-913, GH-920, `CHUNKED_ABOVE_TILES`).
- Memory at 96x96 is measured in `docs/PERFORMANCE.md`.
- The frame half of the spike is therefore answered at a size larger than the spike asked for.
- The flow-field half is answered indirectly: these maps run the shipped flow field in versus and the net budget passed. I
  found no isolated "flow-field compute on a relief map above 48" number, so I do not claim one.

**Not answered (read):**
- **No 64x64 map exists.** The sizes are 48, 80 and 96.
- **No campaign mission plays on a map above 48.** I checked every mission's `map.file` against the map widths.
- **No golden scenario frames a large relief map.** The `relief` scenario in `tools/src/golden-diff/capture-protocol.ts`
  frames `tel_marum`, a 48x48 map. Long Crest has only a perf hero frame (`tools/src/perf/hero-sheet-frames.ts`, frame
  05), which is not gated.
- **The Long Crest is versus-mirror only** (KDF v KDF, annihilation), with no `backdrop` block and no modes file.

**What this means for GH-2655.** The spike's purpose was to show that relief can be afforded beyond 48. That is settled.
What GH-161 still lacks is relief *in the campaign*, and that is what this document is about. The 48x48 campaign maps need
no spike. I recommend GH-161's spike item be closed as superseded by the large maps' measurements, and the
golden-valley-scenario item be kept open. That is the lead's call.

---

## 10. Not verified

- The text of GH-161, because `gh` was unauthenticated (section 9).
- No mission was played. `pnpm playtest`, `pnpm balance`, browser captures and goldens were all out of scope. No pay,
  duration or win rate here is measured.
- The probe's approximations (section 4).
  - Sibling missions were measured on their family lead's posts, as stated per map.
  - Viewsheds are tile counts, not exposure in a battle.
- The falsification mutation in section 8 (crest at 1) was not run.
- The `presentation_census`, `relief_census` and `map_visibility` readers, and `map_distinctness`'s demotion assertion,
  were read for what they read, not run against a patched map.
- The 25 Oct proposal's numbers were not reproduced: different metric, different posts.
