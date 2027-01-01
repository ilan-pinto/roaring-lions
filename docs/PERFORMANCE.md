# Performance — the renderer, and sim tick cost

> **Pixi and the billboard path are retired (WP-A3.3, 2026-10-04).** Every
> section below that measures Pixi, or three drawing billboards
> (`measurePixi`, `measureThree`, "What mesh units cost against billboards",
> the `three, billboards` rows), is **history**: kept because the
> measurements explain decisions that still stand, and no longer
> reproducible -- `backend-curve-gate.ts` runs `measureThreeMesh` and
> `measureSkinnedInfantry` only, and `measureThreeMesh` now loads every
> roster type's GLB rather than a quarter of them over billboards. The level
> load numbers for the retirement itself are in "Retiring the sprite sheets"
> at the end of this file.

## The 300-unit figure, reconciled (GH-1411, 2026-11-19)

**R1. At 300 units (267 living, tick 135), the shipped `high` preset, 1280x720 at DPR 1, on an Apple M3 Pro through ANGLE/Metal: render p95 21.8-23.2 ms to SUBMIT a frame, and 33.4-35.8 ms with the GPU synced.** Both are over the 16.7 ms frame. This is the figure to quote for the 300-unit frame today, with its conditions; it replaces F6, F9 and the audit's "18 ms" for that purpose. No "300 units at 60 fps" claim is supported at any preset or pixel ratio measured. On `high` it is refuted on both clocks. On `medium` and `low` the synced frame is over 16.7 ms and the submit time is under it, so 60 fps there is unsupported rather than refuted.

Conditions, as the run printed them:
- **Instrument:** `pnpm exec tsx src/perf/backend-curve-gate.ts --only=three-mesh,census --gpu=metal --dpr=1,2 --quality=high,medium,low --repeat=2 --port=5291`, run from `tools/`. That is the F6/F9 harness (`measureThreeMesh`): `beit_sahwan_outskirts`, seed `20260827`, the two 10-type rosters, every roster type drawing its real GLB, cumulative checkpoints 65 / 150 / 300 / 400. Each checkpoint runs 5 + 40 ticks, then 10 warm-up frames, 3 census frames, 180 timed frames of `frame()` alone ("submit") and 90 timed frames of `frame()` followed by a 1x1 `readPixels` ("synced"). The sim is held still while frames are timed.
- **The queue drain (GH-2215, 14 Dec 2026):** the submit phase never waits on the GPU, so it can end with work still queued. Until GH-2215 the synced phase's frame 0 paid for that backlog, so a synced MAX read before then can be a drain, not a frame: the 128-353 ms "hitch" GH-2066 recorded with the role merge on was one. Why the merge leaves a deeper queue is an INFERENCE, not measured: it makes a submit cheaper (render median 11.7-24.2 ms against 35.2 ms without it at 300), so the submit loop can run further ahead of the GPU, but the arm without the merge also submits faster than it draws (35.2 against 45.0 ms synced median), and no reading here separates the two. The harness now drains with one readPixels between the phases and prints it as `queue drain`, apart from the samples; across seven pages on 14 Dec 2026 (M3 Pro, ANGLE Metal, 1280x720 DPR 1, `high`, 1-minute load 6-46 from other sessions) it read 3.8-16.3 ms at 25 of 28 checkpoints, and 137.6 ms (one page, at 300, with no program compiled and no draw state new in the window, `--trace-draw-states`), 912.5 ms and 443.5 ms (one other page, at 300 and 400) at the other three, all with the merge on; the one page with the merge off read 6.4-11.0 ms. Three of the seven pages ran the GH-2217 branch. Seven pages are too few to say how often a long drain comes, or that the merge-off arm never has one. Each checkpoint also prints every timed frame over 100 ms (`long-frames.ts`, report-only) with the programs it compiled, and `--trace-draw-states` names the draw states a long frame used for the first time.
- **GPU:** `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)`, read from `WEBGL_debug_renderer_info` in the page. The run refuses any other string under `--gpu=metal`.
- **Resolution:** a 1280x720 CSS host. The drawing buffer was read back from the `WebGLRenderer`: 1280x720 at DPR 1, and 2560x1440 at DPR 2.
- **Preset:** passed explicitly, as `main.ts` passes the player's (`high` is the settings default). F9 passed none.
- **Machine:** Node v25.9.0, 12 cores. The 1-minute load was 3.7-6.5 across the run (system daemons, not this run). Headless Chromium, one browser, music off. Each preset, DPR and repeat got a fresh page, interleaved, so drift lands on every arm.
- **Tree:** origin/dev `7a268db89` plus this change. Nothing under `packages/` was changed.

Submit is the time `frame()` takes to return: the CPU's share, draw-call submission included. Synced is serialised CPU plus GPU wall. Neither is the live cadence a player sees; that is R2, in the next section (GH-2064, measured 2026-12-06). GH-829 found a 16.7 ms live cadence beside synced readings of 16-19 ms on a small force (`docs/agent-notes/renderer.md`). On `high` both are over 16.7 ms. Submit is about 65% of the synced median at DPR 1 (20.3-20.6 of 31.4-31.9 ms) and 56% at DPR 2 (23.0-23.4 of 40.9-42.1). The remainder grows from about 11 to 18 ms with the pixels, so at 300 units the frame is not submission alone. The 74-84% submission share on record (F4, "Unit ceiling") was the skinned figures on a bare renderer, without the lit chain.

| preset | DPR (buffer) | submit median | submit p95 | synced median | synced p95 | calls / frame |
|---|---|---|---|---|---|---|
| `high` | 1 (1280x720) | 20.3-20.6 | **21.8-23.2** | 31.4-31.9 | **33.4-35.8** | 3,448 |
| `medium` | 1 | 13.4-13.5 | 14.3-15.7 | 25.7-25.8 | 27.3-28.6 | 2,399 |
| `low` | 1 | 12.9-13.0 | 13.8 | 24.9-25.0 | 25.6-26.9 | 2,393 |
| `high` | 2 (2560x1440) | 23.0-23.4 | 25.3-27.0 | 40.9-42.1 | 44.9-47.2 | 3,448 |
| `medium` | 2 | 15.0-15.1 | 17.0-17.1 | 33.9-34.1 | 35.3-36.4 | 2,399 |
| `low` | 2 | 14.5-15.6 | 15.8-17.7 | 31.8-31.9 | 33.5-35.8 | 2,393 |

All rows are ms at the 300 checkpoint (267 living, tick 135). Each range is the two repeats, which agreed to within 1.5 ms on submit p95 and 2.4 ms on synced p95, so no disagreement had to be published.

The rest of the `high`, DPR 1 curve, two repeats:

| checkpoint (living, tick) | submit p95 | synced p95 |
|---|---|---|
| 65 (65, 45) | 6.7 | 12.0-12.7 |
| 150 (146, 90) | 12.8-13.7 | 19.6-20.3 |
| 400 (324, 180) | 27.2-29.6 | 40.1-43.2 |

So the synced frame on `high` crosses 16.7 ms between 65 and 146 living in this world. 65 is the largest authored mission. The in-tab sim tick at 300 read p95 2.7-3.2 ms. The tick and the frame have different budgets.

**The census.** `high` submits 131 calls in the empty scene and 7.76 more per living unit (12.35 until the rigid vehicle parts instanced, GH-2099). `medium` and `low` submit 77-80 and about 8.7 per unit (measured before GH-2099, not re-read since: instancing the vehicle parts lowers it there too), because they build no GTAO normal pre-pass, which redraws every unit. In census-only mode (no timed frames) the count is 131 empty and 872 / 1,845 / 3,428 / 4,300 at 65 / 146 / 267 / 324 living. That count was identical on SwiftShader (two runs) and on Metal (two repeats at DPR 1 and two at DPR 2). The count does not depend on the rasteriser or the pixel ratio, which is why CI can gate it (below). The bench-mode count (3,448) differs from census mode (3,428) only because the timed frames before each checkpoint advance the frame clock: rounds in flight and particles.

### Why the old figures differ

- **F6, 6.5 ms p95 (15 Sep):** same harness, same 1280x720 DPR 1 host, same statistic (submit p95). It drew 5 of the 20 roster types as meshes over a billboard majority. The shipped game has drawn every type as a mesh since the 4 Oct flip, so F6 measured a roster the game no longer draws.
- **F9, 30.0 ms p95 (4 Oct):** same harness, same statistic, same world (266 living against 267 today). The size is now a fact, not an inference: `43dcc0cc8` (2026-10-04, the retirement's harness commit) sizes the host 1280x720 and opens the page at 1280x720 with no `deviceScaleFactor`, so DPR 1. R1 reads 23-27% lower than F9. **Not attributed:** no A/B was run across the six weeks between them. In that time the preset became explicit (F9's `undefined` meant 0 ragdolls), per-tile structures became instanced (GH-974), and the look uplift (L1 to L5) landed. F9's machine load was not recorded. **Why F9 stood for six weeks:** observed on `7a268db89` (origin/dev, 19 Nov), `buildWorld` throws `ReferenceError: process is not defined` in the page. The bare `process.env` read arrived in GH-707 P3 (`d2c73e9c0`, 23 Oct; `git log -S PERF_NO_WOUNDS`). The webgpu harnesses call the same `buildWorld` but shim `window.process = { env: {} }` in an init script; `backend-curve-gate.ts` never had that shim. So, by reading the code rather than by running that commit, the browser curve could not run from 23 Oct until this change.
- **"18 ms median, 12-13 Nov" (the 15 Nov audit):** this is not a 300-unit reading. The audit cites `docs/agent-notes/webgpu-backend.md`, "Draw submission (P3 T13)"; the number there is the legacy arm's **600-unit** base, `18.10` ms, in rows H1 and H3, whose `n` column reads 600. The Metal hold was 10 Nov. The 12-13 Nov date belongs to the grass section beside it. That figure was taken on `wadi_halam_4` at zoom 0.5, 1280x720 at DPR 2, as the median of ABBA round medians, readPixels-synced, and on the WebGPU harness page's own scene (`webgpu-page.ts`), which spawns and frames units differently from this bench. That page's legacy arm reads cheaper at 600 units than this bench at 300, synced. Nobody has read the two scenes on one page, so the gap between them is **not attributed**.
- **Submit and synced are different statistics.** Every F-row of this harness before R1 is submit only (F6's own row says "no `gl.finish()`"). The GH-829 and webgpu figures are synced. Comparing one with the other compares two different clocks.

### The CI gate: the 300-unit draw-call census

`pnpm perf:census` runs in CI's `memory` job, on SwiftShader. It is the same bench in census mode at `high`: two pages, `tools/src/perf/draw-census.ts`. It reads `perUnit = (calls at the 300 checkpoint - calls in the empty scene) / living` and fails in five cases:
- with exit 1, when `perUnit` falls outside `3.278 +-5%` (3.344 before GH-3507, 3.434 before GH-3293; still a PARKED-FORCE figure: the frame is tick 135 and only 7 of 147 hulls have moved, so it under-reads the saving for a force on the move), either way, or the empty scene exceeds 145 calls;
- with exit 1, when the SHADOW pass alone falls outside `0.726 +-2%` a living unit (0.755 before GH-3507, 0.775 before GH-3293) (either way), or the empty scene's shadow pass exceeds 35 calls. The shadow pass is counted by wrapping `shadowMap.render` for the census frames (`readCensus`, `three-units.ts`): the calls it adds are the counter's difference across it. 1,031 of the 3,428 calls at 267 living are the sun's depth pass (31 in the empty scene), read identically on two SwiftShader pages, 2026-11-20. This closes the blind spot of the total alone, where calls moved between the colour and shadow passes, or a shadow-only change under 5% of the total, passed unseen;
- with exit 2, when the two pages disagree by a single call;
- with exit 2, when a census frame moves more than 1%;
- with exit 2, when fewer than 200 units are living, or on any page error. A GLB that fails to load draws a proxy box, and a proxy's count is not the shipped one.

It is two-sided because units that stop drawing would otherwise read as a saving. A real saving is re-pinned in `CENSUS_BUDGET` with its reason, like the golden hash.

Falsified 2026-11-19, each mutation one line, run through `pnpm perf:census` on SwiftShader and then put back:
- **Green:** 12.348, exit 0, two pages agreeing.
- **GH-2099 (6 Dec, vehicle parts instanced), re-pinned to 7.764 and 2.221:** 3,391 calls (12.210 a unit) down to 2,204 (7.764) on the same tree, SwiftShader, two pages agreeing; the shadow pass 1,019 down to 624. The one-line mutation `const through = instances.isEnabled;` to `const through = false;` (`units/vehicle-instances.ts`) reads 3,391 again, OVER the new band (7.376-8.152), through `censusVerdict` on that run's report. (The local run reports INSTRUMENT FAILURE from one 403 on a file outside the worktree's Vite root; the counts and the verdict function are the gate's own.)
- **GH-2099 follow-up (8 Dec, the running gear of moving hulls instanced), re-pinned to 7.614 and 2.169:** 2,204 calls down to 2,164 (7.764 to 7.614 a unit), the shadow pass 624 down to 610, on SwiftShader, two pages agreeing; small because the census frame has 7 of 147 hulls moving. The moving-force saving is read on Metal (the Old Mac A/B), not here.
  - **What this gate does not see.** (Since GH-2295 a moving-force reading is PRINTED beside the parked lines, REPORT-ONLY and NOT GATED: the next bullet.) The moving case is not gated in CI: only 7 of the 147 hulls move at the census frame, so the gear path is a small part of what the band measures. The one-line mutation `if (part.gear && gear !== undefined)` to `if (false && part.gear && gear !== undefined)` (`syncVehicleParts`, `units/vehicle-instances.ts`; a moving hull's wheels and tread then go through the plain rigid set and stand frozen) was run through `pnpm perf:census` on this tree, SwiftShader, two pages agreeing, 9 Dec, against 2,164 calls and 610 shadow calls with the gear path intact (782aeef03, clean tree): it reads **2,131 calls (7.491 a unit) and a shadow pass of 599 (2.127 a unit)**, PASS, inside the total band (7.233-7.995) and above the shadow floor (2.125) by 0.002 a unit. The frozen wheels read as a small SAVING, which a two-sided band cannot call a fault. Reverting the whole gear path to the per-entity clone path reads 7.764, inside the total band as well, with a shadow pass of about 593 against the ceiling of 590.6, which is the only band that would hold it, by about 0.4% (the steward's read of that revert, not re-run here). The evidence for the moving case is the Metal A/B by hand (Old Mac, `--moving`, 129 of 134 hulls moving at 300 living): at 300 living the synced frame reads 25.60 to 24.70 ms at zoom 0.5 and 33.40 to 31.90 ms at zoom 1, calls -30% and -32%. This is a saving in calls and a few percent of the frame, **not a fix**: the synced frame is still over 16.7 ms.
  - **The moving reading (GH-2295, 15 Dec): printed, REPORT-ONLY, NOT GATED.** `pnpm perf:census` now runs one more page AFTER the parked pages (so no parked world is touched; the parked verdict, `CENSUS_BUDGET` and the exit code are byte-for-byte what they were): `measureThreeMesh` with `movingCensus` walks 65, 150 and 300 with ticks alone (the same spawns and ticks as the parked pages: 267 living at tick 135 before the orders), queues one `move` Command per living ground hull (`moveDomain` vehicle, not air; 113 of them here) to a goal 20 tiles along y, runs 40 ticks, and draws the census of the force on the move (`moving-census.ts`, `three-units.ts` `measureMovingCensus`). It prints the hulls whose renderer `entitySpeed` is above 0 beside the sim's own count of hulls the last tick displaced, the calls, the shadow pass and per-unit figures, next to the parked line, under the label "REPORT-ONLY, NOT GATED". `exitWithMoving` returns the exit code unchanged; a moving page that fails prints why and changes nothing (`--no-moving` turns it off, `--moving` turns it on without `--gate`). It has no band, ceiling or floor, and any future band on it is the steward's and the lead's numbers decision, taken from several runs, not from these two. Why 40 ticks: for the first 20 ticks after the orders only about 30 of 111 hulls are displaced a tick (read in Node, per tick), then about 100 from the 21st for the next 120 ticks, so a frame drawn at tick 20 reads "30 of 111 moving" (that was the first run of this change, and is why the settle is 40). The moving page took 46 s of a 5 m 52 s run under heavy machine load (load average 16-27, other jobs running; the unmodified gate took 2 m 53 s at load 6-12), so expect about +45 s on a CI step of about 3 m.
    - **Unmutated, 15 Dec, SwiftShader (`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)...`), 1280x720 at DPR 1, `high`, exit 0:** parked 1,048 calls at 267 living, tick 135 (3.434 a unit, shadow 238, 0.775 a unit), two pages agreeing; moving 896 calls at 250 living, tick 175, with 100 of 110 living hulls moving (3.060 a unit, shadow 190, 0.636 a unit): 0.374 calls a unit and 0.139 shadow a unit below the parked reading.
    - **Gear path off (`if (false && part.gear && gear !== undefined)`), same conditions, exit 1:** parked 1,015 calls (3.311 a unit, shadow 227, 0.734 a unit), UNDER both the shadow floor (0.760) and the far-zoom shadow band (0.262 against 0.297): on this tree the parked bands DO catch the mutation, which the 9 Dec reading above (before the shadow band was re-pinned at 0.775) did not; moving 875 calls at 250 living, 100 of 110 hulls moving (2.976 a unit, shadow 183, 0.608 a unit). The moving reading moves by 21 calls (0.084 a unit) against the parked reading's 33 (0.123 a unit): in this world the moving reading is NOT a more sensitive witness of the gear path than the parked one, and frozen wheels still read as a SAVING. Do not read the moving line as a gear-path gate. The Metal A/B by hand above remains the evidence for the moving frame.
    - **Not the Old Mac world.** The Old Mac `--moving` run had 129 of 134 hulls moving at 300 living, in a harness that is not in this tree; this one orders 113 ground hulls, 110 living at the frame, 250 living. The figures are comparable with each other, not with that A/B.
  - **The gear witness (GH-2651, 17 Dec): structural, no band, and it votes.** The moving page now also counts what the gear path drew (`three-units.ts` `readGearCounts`, carried out as `MovingCensusReport.gear`): the gear instances the renderer's sets hold for the frame (`VehicleInstances.gearInstances`), and, from the renderer's vehicle entities and their parts table (`vehiclePartsOf`), the visible running-gear parts of every drawn hull its state marks `moved`, with the hulls whose gear stays on their own clone (`vehicleKeepsGearOnClone`) and the hulls fog or a tunnel hides counted apart and out of the sum. `gearWitness` (`moving-census.ts`) PASSES when the instances equal those parts exactly and at least one hull on the move carries a gear part; anything else is a FAIL, and under `--gate` a FAIL raises the exit code to at least 1 (`exitWithGear`). A moving page that is unavailable, a report with no gear counts, or a renderer with vehicle instancing off votes nothing and prints why. `CENSUS_BUDGET` and the parked verdict are byte-for-byte unchanged, and the moving calls and shadow figures stay report-only (`exitWithMoving`).
    - **The relation, as found on this tree:** gear instances = the gear parts of the drawn moved hulls, exactly. A hull keeps its gear instance once it has moved, stopped or not, so the sum is over `moved`, not over `entitySpeed > 0`; in this world every moved gear hull is also moving at the frame, so the two sums agree (124 and 124), but only the `moved` sum is pinned. The two classes apart are named and counted on every line; on this tree no hull keeps its gear on the clone (0) and 13 moved gear hulls are not drawn at the frame.
    - **Unmutated, 17 Dec, SwiftShader (`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)...`), 1280x720 at DPR 1, `high`, two runs agreeing, exit 0:** `gear witness ... PASS, 124 gear instances drawn; 124 gear parts on 76 drawn moved hulls (124 on the 76 of them moving at the frame); apart: 0 with gear on the clone, 13 not drawn`. The parked verdict read as before: 1,048 calls at 267 living (3.434 a unit, shadow 0.775).
    - **Gear path off (`if (false && part.gear && gear !== undefined)` in `syncVehicleParts`), same conditions, exit 1:** `gear witness ... FAIL, the gear instances drawn are not the moved hulls' gear parts (0 != 124)`. The parked bands fail too on this tree (3.311 a unit, shadow 0.734 under 0.760, as the 15 Dec reading above found), but the witness does not lean on them: it reads the count the break zeroes, not a figure the break nudges, and its right-hand side (124 parts) is read from the parts table, which the mutation does not touch. The verdict's own mutations are in `moving-census.test.ts`'s literal reports.
- **GH-2066 (role meshes merged by draw state), first pinned at 8.030 and 2.307:** exit 0, two pages agreeing (2,275 calls, the shadow pass 2.307; it was 12.348, 3,428 calls, before a team's role meshes were merged). Read on dev `07e585d` plus the GH-2066 branch, with PR 2142 (vehicle instancing) NOT merged: it will move this figure again and re-pins it. It is 8.030 and not the 7.772 of the first merge because a team is one mesh per DRAW STATE, not one mesh: a textured team's bake parts are DoubleSide and its ramp parts FrontSide, so it draws two.
- **GH-3507 (1 Jan), re-pinned to 3.278, 0.726 and, zoomed out, 0.263:** 1,003 calls (shadow 224; 101 at zoom 0.5), 266 living, CI run 53163061158, SwiftShader, two pages agreeing to the call. Guided missiles and shoulder-fired rockets land sooner, so the bench battle stands differently at tick 135; no mesh stopped casting. The same scene through the real renderer without a browser, at both sets of speeds, reads CI's figures both times and accounts for the 13 shadow calls, at play zoom and zoomed out alike:

  | what casts at the old speeds only | calls |
  | --- | ---: |
  | a damaged Eitan's four parts (a damaged hull draws in its own sets); now it is gone before the frame that would draw it | 4 |
  | a damaged Lavi's four parts; now it is unhurt | 4 |
  | a shot-down loitering drone's three parts; now one more dies before it is ever drawn | 3 |
  | the two wheel sets of the one Shoded that had turned on the spot; now none has | 2 |

  The seven fewer living (foot teams and casualties, and one Eitan) are not what the missing calls are made of: the foot figures' shadow calls are 123 both times. The bands stay, and refuse 4 shadow calls fewer at play zoom and 2 zoomed out.
- **GH-3293 (31 Dec), re-pinned to 3.344, 0.755 and, zoomed out, 0.304:** 1,044 calls (shadow 237; 114 at zoom 0.5), 273 living, CI run 52923496897, SwiftShader, two pages agreeing to the call. The world moved, not the drawing: no render file or mesh differs from dev's. With bodies on foot 5 more casualties are still alive at tick 135, and a dead figure draws and casts at play zoom as a living one does, so the divisor rises and the calls stay.
- **GH-2066 merged with dev's GH-2099 (13 Dec), re-pinned to 3.434 and 0.775:** 1,048 calls at the 300 checkpoint (empty scene 131), the shadow pass 238 (empty 31), 267 living, CI run 49153139901, SwiftShader, two pages agreeing to the call. The role-mesh merge and the instanced vehicle parts each took their own share (3,428 to 2,275 and 3,428 to 2,164 alone). `draw-census.test.ts` holds the shipped pin against that reading as literals, and refuses dev's own reading (2,164 and 610) as the merge undone.
- **Merge undone** (GH-2066, `mesh-unit.ts`, `ROLE_MERGE_ENABLED` set to `false`): under today's pins (3.434 and 0.775) the merge undone is dev's own reading, 2,164 calls and 610 shadow (7.614 and 2.169 a unit), OVER the ceilings of 3.606 and 0.791; `draw-census.test.ts` holds that against the shipped pin. Before dev's vehicle instancing (2026-12-08, pinned at 8.030) the same mutation read 3,391 calls, 12.210 a unit, OVER that pin's ceiling, exit 1, and the shadow pass 3.700 a unit, OVER too.
- **Wreck twins drawn** (`mesh-vehicle.ts`, the `death_root` `visible = false` set to `true`): 4,880 calls, 17.787 a unit, OVER, exit 1.
- **GTAO pre-pass not built** (`ThreeRenderer.ts`, `if (quality.ao)` set to `if (quality.ao && false)`): 2,406 calls, 8.663 a unit, UNDER, exit 1.
- **Two survivors of the total band:** infantry ramp-path meshes not casting shadows (-22 calls, 12.266 a unit), and vehicle ramp-path meshes not casting (-30 calls, 12.236). Both are CAUGHT by the shadow band (2026-11-20, SwiftShader, one page each): 3.663 a unit against a floor of 3.670 (`mesh-unit.ts` line 211, `castShadow = false`), and 3.633 (`mesh-vehicle.ts` line 432). The infantry margin is thin (2.19% against 2%), which is why the band is not wider. The textured infantry path (line 192) reads 1.910 and fails both bands.

**The role merge (GH-2066): what was measured and what was not.**
- **Look.** `role-merge-look.test.ts` builds every shipped team unmerged and merged, on three surface tables, and compares each part's vertex range with its own material (colour, roughness, metalness, env multiplier, map mix, glint), with literals for `sarim_rifles`. `tools/src/perf/role-merge-ab.ts` is the equal-pixels A/B (merged, merged again, unmerged, one frozen sim tick): on SwiftShader, `beit_sahwan_outskirts` by day, three infantry subjects at zoom 1, 2.5 and 0.5, A-B read 0 px against an A-A' floor of 0 px, with the arms checked to differ (35 skinned meshes against 93). With roughness and metalness swapped in the merge, it reads 2,064 to 17,182 px.
- **Memory.** The merge adds 32 bytes to every merged vertex (colour 12, look 16, glint 4); a merged part with no uv gains 8 and a dropped `uv1` frees 8. Over all 27 shipped teams, if every one were loaded at once, geometry goes from 37.3 to 58.2 MiB (+20.9 MiB, +56%). That is a ceiling, not a mission's figure. `pnpm perf:memory` is the real gate and runs on the RL Old Mac station.
- **Frame time is NOT measured here** (a count is not a time). On the Old Mac, on Metal: `cd tools && pnpm exec tsx src/perf/backend-curve-gate.ts --only=three-mesh --gpu=metal --dpr=1 --quality=high --repeat=2 --port=5291 --out=../.superpowers/c2b-merged.json`, then the same with `--no-role-merge` and `--out=../.superpowers/c2b-unmerged.json`. Read `render p95` and `synced p95` at the 300 row.
- **WebGPU node path:** the merged material has no node twin, so a node boot keeps its role meshes (`ThreeRenderer.loadMeshUnit`, `nodeDrawn()`).

So the gate sees a change of about 5% of the per-unit submissions, roughly 0.6 calls a unit, and not less.

What it cannot see:
- fill and shader cost: a heavier fragment shader at the same call count;
- CPU work in `frame()` that submits nothing;
- frame time itself.

The census guards the bottleneck the frame was measured to have, not the frame. CI renders on SwiftShader, whose frame time is no frame time a player sees (F5), and no frame time is gated there.

## The live cadence (rAF cadence, headless 60 Hz) at 65, 150 and 300 living units (GH-2064, 2026-12-06)

This is item C1 of `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md` ("Measure LIVE cadence at 65, 150, 300 living units on all three presets"). Its Performance targets (a) and (b) are 60 fps live cadence at 150 on `high` and at 300 on `medium`, at 1280x720 on the M3 Pro and Metal; R2 reads both under headless Chromium's 60 Hz clock, not on the laptop's own display.

**R2 (rAF cadence, headless 60 Hz). The LIVE frame cadence, the interval between two presented frames of the real game loop, on an Apple M3 Pro through ANGLE/Metal at 1280x720, DPR 1, on headless Chromium's 60 Hz presentation clock: at 300 living units, `high` reads p50 16.7 ms and p95 33.4 ms (52.7-53.3 fps, 12.3-13.7% of frames over 20 ms); `medium` and `low` read p50 16.7 and p95 16.7 (59.7-59.9 fps, 0.1-0.3% over 20 ms). At 65 and 150 living, every preset reads p50 16.7 and p95 16.7-16.8 (0.0-0.1% over 20 ms), the same as the near-empty scene.** In this world, then, 300 units holds a 60 Hz cadence on `medium` and `low` and misses it on `high` by about one frame in eight.

**What this changes in R1, and what it does not.** R1 said 60 fps at 300 units was refuted on `high` and *unsupported* on `medium` and `low`, because their synced frame (25.6-28.6 ms p95) is over 16.7 ms and their submit time is under it. R2 is the reading R1 lacked: in the live loop, on `medium` and `low`, the frame presents at the vsync. A synced reading serialises the CPU and the GPU; the live loop overlaps them. At 300 on those presets the main thread's `frame()` median is 10.1-10.8 ms, and the GPU's own time a frame was not read: that it fits under 16.7 ms is inferred from the cadence, not measured. That holds within R2's limits: a 60 Hz clock, a world cheaper per unit than R1's (next paragraph), idle forces with light fire, one machine.

**R2's world is cheaper per unit than R1's bench, and the gap is not fully attributed.** On `high` at 300, R2's loop draws 2,274-2,285 calls a frame and `renderer.frame()` takes 16.8-17.0 ms at the median. R1 at 267 living draws 3,448 and submits in 20.3-20.6 ms. Per living unit above the empty scene, that is 6.7 calls in R2 against 12.35 in R1 (`medium`: 4.8 against about 8.7; both R1 figures are from before GH-2099 and have not been re-read). Candidates, none measured apart: 43 of R2's 300 stand outside the canvas and are culled; R2's forces stand idle (14-15 `fire` events in a 15-17 s window), while R1's checkpoints come after real combat (rounds in flight, particles, wrecks); and R2's type mix is the sandbox's 21 types, cloned in turn, not R1's two 10-type rosters. So **R2 is not a re-read of R1 in the live loop**. It is the live cadence of a 300-unit idle sandbox. The cadence of R1's own world in the live loop is still unmeasured.

**Why `high` misses by one frame in eight and not one in two.** `frame()` alone takes 16.8-17.0 ms at the median on `high`, and the tick adds 2.8 ms every third frame. A 60 Hz clock still stamps most frames 16.7 ms apart: when a frame overruns, the next begin-frame is delivered late but keeps the vsync tick's timestamp, and only when the lateness accumulates past a whole tick is one skipped (a 33.4 ms interval). The skipped share follows the mean main-thread time a frame (about 19 ms, so 52-53 fps), not the median. That is why the shares over 20 ms and over 34 ms are printed beside p50 and p95: a 60 Hz clock quantises every interval to a multiple of 16.7 ms.

| living units | preset | p50 | p95 | p99 | max | > 20 ms | > 34 ms | fps | `frame()` p50 / p95 | tick p95 | calls a frame |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 (floor: every unit killed) | `high` | 16.7 | 16.7 | 16.8 | 16.8 | 0.0% | 0.0% | 60.0 | 3.0 / 3.6 | 0.1 | 266 |
| 0 | `medium` | 16.7 | 16.7 | 16.8 | 16.8 | 0.0% | 0.0% | 60.0 | 2.3-2.5 / 3.0-3.5 | 0.1 | 176 |
| 0 | `low` | 16.7 | 16.7 | 16.8 | 16.8 | 0.0% | 0.0% | 60.0 | 2.4-2.5 / 3.0-3.1 | 0.1 | 172 |
| 65 | `high` | 16.7 | 16.7 | 16.8 | 16.8 | 0.0% | 0.0% | 60.0 | 4.6-5.6 / 6.1-6.4 | 0.5 | 600-601 |
| 65 | `medium` | 16.7 | 16.7-16.8 | 16.8 | 16.8 | 0.0% | 0.0% | 60.0 | 4.5 / 5.1-5.2 | 0.5 | 411 |
| 65 | `low` | 16.7 | 16.7 | 16.8 | 16.8-100.0 | 0.0-0.1% | 0.0-0.1% | 59.7-60.0 | 4.5 / 5.1-5.2 | 0.5 | 408-409 |
| 150 | `high` | 16.7 | 16.8 | 16.8 | 33.3-33.4 | 0.1% | 0.0% | 59.9 | 6.4 / 7.8 | 0.9-1.0 | 1,146 |
| 150 | `medium` | 16.7 | 16.7-16.8 | 16.8 | 16.8-33.3 | 0.0-0.1% | 0.0% | 59.9-60.0 | 5.4-5.6 / 6.1-6.3 | 1.0-1.1 | 796 |
| 150 | `low` | 16.7 | 16.7-16.8 | 16.8 | 33.3-33.4 | 0.1% | 0.0% | 59.9 | 5.7 / 6.5-7.0 | 1.1 | 793 |
| 300 (299 at the window's end) | `high` | 16.7 | **33.4** | 33.4 | 50.0-66.6 | **12.3-13.7%** | 0.2% | **52.7-53.3** | 16.8-17.0 / 18.4 | 3.0-3.1 | 2,274-2,285 |
| 300 (299) | `medium` | 16.7 | 16.7 | 16.8 | 49.9 | 0.3% | 0.1% | 59.7 | 10.8 / 12.4 | 2.9 | 1,605 |
| 300 (299) | `low` | 16.7 | 16.7 | 16.8 | 33.3 | 0.1% | 0.0% | 59.9 | 10.1 / 11.0-11.2 | 2.6 | 1,593-1,595 |

All in ms. Each range is two repeats, interleaved (every cell of repeat 1, then every cell of repeat 2), 900 intervals a window; where a cell shows one value, both repeats read it. `frame()` is the time `renderer.frame()` takes on the main thread, over every presented frame. The tick p95 is over the frames that ran a tick. Calls are one whole frame's draw calls, read once a window. The capacity was 512 in every cell (`&cap=512`, below). A first run of the same grid, before `frame()`, calls and fire were read back, agreed with this one on every cadence statistic: 300 `high` p95 33.4, 13.3-15.9% over 20 ms, 51.6-52.9 fps; every other cell p95 16.7-16.8.

Conditions, as the run printed them:
- **Instrument:** `pnpm perf:cadence -- --port=5264 --units=65,150,300 --quality=high,medium,low --repeat=2 --frames=900 --floor` (`tools/src/perf/live-cadence.ts`). The recorder and the wraps are `low-end.ts`'s. A rAF callback registered every frame beside the app's own records the timestamp (all callbacks of one frame share one timestamp), so an interval is one presented frame of `main.ts`'s loop. `sim.tick` and `renderer.frame` are wrapped on the live instances only to time them, count ticks and `fire` events, and sum one frame's draw calls. The instrument never calls `frame()` itself and never reads pixels. The sim ticks at 20 Hz inside the loop, and the HUD, audio and hover run.
- **World:** the real app, `?sandbox=beit_sahwan_outskirts&cap=512` (R1's map). The sandbox force (15 a side) is topped up through the sim's public `spawn`, both sides in turn. Each new unit copies the type of one of its side's starting units in turn, on the nearest open tile (the vehicle mask) that is nearer its own side's centroid than the other's. At 300: 40 `militia_cell`, 30 `inf_squad`, 20 each of `mbt_lavi`, `ifv_namer`, `rpg_team` and `technical`, and 10 each of 15 other types. No orders are given. The forces stand where they spawned, and the nearest pairs exchange some fire: 11 `fire` events a window at 150, 11-15 at 300, none at 65. One unit died in each 300 window. The camera sits on the centroid of everything living, at zoom 1. 58 of 65, 136 of 150 and 257 of 300 living units projected inside the canvas. The floor scene is the same boot with every unit killed through `sim.debugKill` and 4 s for the deaths to play out.
- **Capacity:** `&cap=512`, a sandbox-only flag added for this measurement (`sandbox-help.ts`, `sandboxCapacityOf`, through `bootFlags`): the default sim holds 256 lifetime spawns, so 300 living units cannot be reached without it. A mission and a room always build the default 256 sim and say the value was ignored (`boot-flags.test.ts`), and nothing under `packages/sim` changed. Capacity sizes per-entity arrays. Per-tick scans bound on the lifetime spawn count, not on the capacity (`scaling-debts.md`), so it is not expected to move a frame. That was not A/B'd.
- **GPU:** `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)`, read from `WEBGL_debug_renderer_info` in the page. The run refuses any other string under `--gpu=metal`.
- **Resolution:** a 1280x720 viewport at DPR 1. The drawing buffer was read back from the canvas in every cell: 1280x720.
- **Preset:** seeded into `lions.settings` before boot (one fresh browser context a cell, because the preset applies at boot). It was read back two ways in every cell: the saved value, and what the renderer built. `high` built a 4096 shadow map and the post chain Render+FogOfWar+WorldGTAO+QuarterBloom+Output+SMAA; `medium` 2048 and Render+FogOfWar+Output+SMAA; `low` 1024 and Render+FogOfWar+Output.
- **Presentation clock:** headless Chromium, which presents on a 60 Hz begin-frame clock, so 16.7 ms is the floor every cell can reach (the floor rows). The laptop's own panel is a Liquid Retina XDR, a ProMotion panel that runs up to 120 Hz (8.3 ms a frame); its refresh rate was not read back, and **the cadence on it was not measured**. R2 says what a 60 Hz display shows. Every window was `visible`. The sim ran 1.00x real time in every grid window, so no window was paused, frozen or behind a modal. These conditions FAIL the run, not just warn (`cellFailures`, exit 1 with the JSON still written): a tab not `visible` at the window's start or end, a page error, a living count at the start that is not the cell's own, more than max(1, 2%) of it lost by the end, or a sim under 0.9x (the load twins are spared the sim rule, because falling behind is their load showing). The rule was added after the runs and checked against their JSON: every grid, floor and twin window quoted here passes it (84 windows over five runs). The one exception is the SwiftShader window below, which fails the sim rule (0.76x) and is quoted only to say why it is not a falsification.
- **Machine:** Node v25.9.0, 12 cores; the 1-minute load was 3.0-6.8 across the grid run (system daemons and other sessions, not this run). One browser, music off, port 5264.
- **Tree:** origin/dev `9c896606d` plus this change (the `&cap` flag and the instrument).

**The falsification.** The instrument has to be able to read slower, on both planes. **The twin checks ran on one cell only, 65 living on `low`**; no load twin ran at 150 or 300 or on another preset. That cell sits at the floor: was booted plain and then with load added after the boot and the top-up, back to back, twice (the GPU rows in a separate run of the same shape):

| twin (65 living, `low`) | p50 | p95 | > 20 ms | fps | `frame()` p50 / p95 |
|---|---|---|---|---|---|
| plain | 16.7 | 16.7-16.8 | 0.0% | 60.0 | 4.5 / 5.0-5.2 |
| CPU: CDP throttle 4x | 16.7 | 16.7-16.8 | 0.1-0.2% | 59.9 | (not read) |
| CPU: CDP throttle 10x | 33.3-50.0 | 50.0-66.7 | 95.2-98.1% | 20.3-27.6 | (not read) |
| CPU: CDP throttle 20x | 83.3-83.4 | 100.0-116.7 | 100% | 11.2-11.9 | (not read) |
| CPU: 10 ms busy-wait a frame | 16.7 | 16.7-16.8 | 0.0% | 60.0 | (not read) |
| CPU: 20 ms busy-wait a frame | 16.7 | 33.4 | 39.8-40.6% | 42.7-42.9 | (not read) |
| GPU: 1,000-iteration fragment load | 16.7 | 16.7-16.8 | 0.0% | 60.0 | 2.5 / 3.0 |
| GPU: 2,000 | 16.7 | 16.8 | 3.6-3.8% | 57.8-57.9 | 4.3 / 18.1-18.2 |
| GPU: 4,000 | 33.3 | 33.4 | 87.1-88.0% | 31.7 | 3.2 / 33.0 |

It reads slower on both. The CPU twins load the main thread: Chrome's CDP CPU throttle (the renderer process's main thread, not the GPU process or the compositor) or a rAF callback that spins. The GPU twins add a second WebGL2 canvas over the viewport (opacity 0.02, so it is composited and must finish before the frame presents). It draws one full-screen triangle a frame whose fragment shader loops N times a pixel: one draw call, no readback. At 4,000 iterations the cadence halves while `frame()`'s median stays at 3.2 ms (plain: 4.5). The GPU plane's backlog reaches the cadence through presentation, and only its p95 tail reaches `frame()`, where a GL call waits on the queue. The twins that did not move are measurements, not blind spots. That cell's main thread fits a 16.7 ms frame with more than 10 ms to spare, and four times over. Its GPU absorbs a load somewhere between 1,000 and 2,000 iterations before a frame slips. **A 4x throttle alone did not read slower**: the first falsification run (4x only) falsified nothing, and the 10x, 20x, busy-wait and GPU twins were added for that reason.

Two more twins tried to load the GPU and do not count as falsifications. `--dpr=3` asked for a 3x pixel ratio, but the renderer allocated 2560x1440 (DPR 2, its own cap). At that size 300 `medium` read 59.5-59.7 fps (0.4-0.9% over 20 ms, `frame()` 13.3-13.4 ms) and 300 `low` 59.9: four times the pixels did not break the cadence on those presets. That is a reading about DPR 2, not proof the instrument can fail. SwiftShader read 3.1 fps at 65 `low`, but its `frame()` took 316.6 ms on the main thread, so it loads the CPU plane, not the GPU alone.

**What R2 does not say.** It is a sandbox with no orders: no attack, no blasts, almost no pathing. A battle's tick and its effects land on the same frames, and `low-end.ts`'s fight and blast windows ("Low-end" below) are that instrument. It says nothing about a 120 Hz display, about DPR 2 on `high`, about R1's own world, or about a machine other than this M3 Pro.

## The 300-unit figures: one table, with their conditions (GH-1411)

Reconciled 2026-11-15; made one table with every figure's conditions 2026-11-17 (GH-1411, CPU half). This file and `docs/agent-notes/webgpu-backend.md` quote "about 300 units" in many places, with numbers that look contradictory. They do not measure the same thing: they differ in roster, pixel count, renderer path, map, statistic and machine. Every row below is a figure as it was published, with its conditions copied from the section it came from. Where a section did not record a condition, the cell says **unknown**; nothing was filled in by inference.

**Only one figure was measured for this table** when it was made (17 Nov): the sim tick at 300 units (row C8), CPU only. **No GPU or frame figure was re-measured then; F9 was re-read on Metal on 19 Nov as R1, in the section above.** Every frame, GPU and draw-submission row whose instrument still runs is marked **needs Metal re-read**; rows whose renderer path was retired (Pixi, billboards) cannot be re-read and say so.

A row with a letter after its number (F1a) is a sibling of the row above it, from the same table or paragraph of the source: an avg or max beside a p95, a ratio or slope the source states, a per-type split, a count. Its cells say "as F1" where they repeat a parent's condition.

Columns: **units** is the checkpoint's lifetime spawn target and, after the slash, the units living when it was measured (the curve harnesses lose units to real combat between checkpoints). **Tick** is where the sim stood while the figure was taken. Every M3 Pro row is one Apple M3 Pro laptop (12 cores, macOS); every "ANGLE/Metal" row printed `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)` or names it as confirmed.

### Frame, GPU and draw-submission figures

| # | Figure | What it measures | Units | Map / scenario | Backend / GPU | Resolution | Tick | Date / commit | Source | Re-read |
|---|---|---|---|---|---|---|---|---|---|---|
| F1 | 4.40 ms | render p95, Pixi billboards | 300 / 266 | `beit_sahwan_outskirts`, seed `20260827`, two 10-type rosters | Pixi on ANGLE/Metal, M3 Pro | unknown (not stated on 30 Aug) | per checkpoint: 40 timed ticks, then 180 timed frames (5-tick / 10-frame warm-up); absolute tick not recorded | 2026-08-30, `15bd819` + uncommitted `tools/src/perf/` | `backend-curve-gate.ts` (`measurePixi`); "Backend curve" below | cannot be re-read: Pixi retired (WP-A3.3) |
| F1a | render avg 2.26–2.58 ms, render max 6.7–7.4 ms | render avg and max beside F1's p95, Pixi billboards | 300 / 266 | as F1 | as F1 | unknown | as F1 | as F1 | as F1 | cannot be re-read: Pixi retired (WP-A3.3) |
| F2 | 1.50 ms | render p95, three.js, every unit a billboard | 300 / 266 | as F1 | three.js (pre-lit) on ANGLE/Metal, M3 Pro | unknown | as F1 | as F1 | `measureThree`; "Backend curve" | cannot be re-read: billboard path retired |
| F2a | render avg 0.84–0.86 ms, render max 15.5–17.7 ms | render avg and max beside F2's p95, three.js, every unit a billboard | 300 / 266 | as F1 | as F2 | unknown | as F1 | as F1 | as F2 | cannot be re-read: billboard path retired |
| F3 | 1.90-2.00 ms | render p95, three.js, 5 of 20 roster types as meshes, the rest billboards | 300 / 266 | as F1 | three.js (pre-lit) on ANGLE/Metal, M3 Pro | unknown | as F1 | as F1 | `measureThreeMesh`; "Backend curve" | superseded by F9; needs Metal re-read only as F9 |
| F3a | render avg 1.60–1.66 ms, render max 2.2–2.5 ms | render avg and max beside F3's p95 | 300 / 266 | as F1 | as F3 | unknown | as F1 | as F1 | as F3 | superseded by F9; needs Metal re-read only as F9 |
| F4 | 2.80 / 2.60 ms p95 (avg 2.60 / 2.54); 1,800 draw calls | render cost of N skinned infantry figures alone: R0's spike GLB, bare `WebGLRenderer`, no lit chain | 300 figures (not units) | none: figures only, no map | three.js bare renderer on ANGLE/Metal, M3 Pro | unknown | no sim | 2026-08-30, as F1 | `measureSkinnedInfantry`; "Unit ceiling" | needs Metal re-read (and a shipped GLB, see "Known limitations") |
| F5 | 53 ms avg | the same as F4 | ~300 figures | as F4 | **SwiftShader** (software), by mistake | unknown | no sim | 2026-08-30, as F1 | `measureSkinnedInfantry` before the GPU fix; "Unit ceiling" | **retracted**: a software-rendering artifact, not a frame cost |
| F6 | **6.70 / 6.50 ms** | render p95 (CPU bracket of `frame()`, no `gl.finish()`), whole lit chain, 5 mesh types + billboards | 300 / 266 | as F1 | three.js lit on ANGLE/Metal, M3 Pro; Node v25.9.0 | 1280x720, DPR 1 | as F1 | 2026-09-15, `3dd6151` | `backend-curve-gate.ts --only=three-mesh`; "The 300-unit acceptance, measured" | superseded by F9 (partial roster); needs Metal re-read only as F9 |
| F6a | render avg 4.92–4.95 ms, render max 8.7–9.0 ms | render avg and max beside F6's p95, the lit chain | 300 / 266 | as F1 | as F6 | 1280x720, DPR 1 | as F1 | as F6 | as F6 | superseded by F9; needs Metal re-read only as F9 |
| F6b | 3.4×; 2.5× | ratios the section states: "the lit renderer costs **3.4× at 300 living-266**" (F6 against F3's 1.90–2.00 p95; "That multiple is indicative, not a controlled A/B": the harness scene changed between the arms), and "it still clears the budget by **2.5×** at the GDD target" (16.7 ms against F6) | 300 / 266 | as F1 | as F6 | as F6 | as F1 | as F6 | as F6 | superseded by F9 |
| F7 | 7.40 before, 7.60 after | render p95, as F6, before/after infantry crossfades | 300 / 266 | as F1 | as F6 | unknown (source: "same instrument and conditions as 'Backend curve'", and that section's resolution is unknown, F1) | as F1 | 2026-09-17; before = branch base (`4884a9d8`, the merge-base the same section names), after = branch head (sha not recorded); "a 1-minute load average of ~5.5 across 12 cores at capture time" | as F6; "Infantry animation" | superseded by F9 |
| F7a | 0.20 ms | render p95 that the crossfades, falls and crew walk cost together at the 300 checkpoint (F7's after minus before) | 300 / 266 ("mixed roster, `beit_sahwan_outskirts` seed `20260827`") | as F1 | as F6 | as F7 | as F1 | as F7 | as F7 | superseded by F9 |
| F8 | main 7.20, 7.60; branch 7.50, 7.30 (25 Sep). main 7.60 / 7.20 / 8.00, branch 6.60 / 7.30 / 6.80 (28 Sep) | render p95, as F6 | 300 / 266 | as F1 | as F6; Node v25.9.0 | 1280x720, DPR 1 (25 Sep: stated, "Viewport 1280x720, DPR 1, `--port=5198`". 28 Sep: the section does not state it; the pre-GH-1411 summary table in this file gave 1280x720 DPR 1 for both) | as F1 | 2026-09-25: main `8d525c81`, branch `64afcf3b`. 2026-09-28: main `b6497c12`, branch `17480db0`; load 4-8 on 12 cores | as F6; "The ground, plan 1" and "plan 2" | superseded by F9 |
| F8a | three, real shipped meshes: render avg 5.64 / 5.49 before → 5.54 / 5.58 after | render avg beside F8's 25 Sep p95s | 300 / 266 | as F1 | as F6; Node v25.9.0 | 1280x720, DPR 1 (stated) | as F1 | 2026-09-25: before `8d525c81`, after `64afcf3b` | `backend-curve-gate.ts`; "The ground, plan 1", "300-figure curve" | superseded by F9 |
| F8b | three, billboards: render p95 2.40, 2.60 before → 2.70, 2.90 after; render avg 3.09 / 3.07 → 2.96 / 3.22 | render p95 and avg, three.js with every unit a billboard (the `three, billboards` row of the 25 Sep table) | 300 / 266 | as F1 | three.js on ANGLE/Metal, M3 Pro; Node v25.9.0 | 1280x720, DPR 1 (stated) | as F1 | as F8a | as F8a | cannot be re-read: billboard path retired |
| F8c | means: main 7.60, branch **6.90** ms; and the plan's budget line "≤ 7.5 ms p95 (7.30–7.60 ms today)" | the mean of F8's three 28 Sep render p95 runs a tree (n = 3, sequential), and the readings the plan quoted before part B | 300 / 266 | as F1 | as F6 | as F8's 28 Sep half | as F1 | 2026-09-28: main `b6497c12`, branch `17480db0`; load 4-8 on 12 cores | `backend-curve-gate.ts --only=three-mesh`; "The ground, plan 2" | superseded by F9 |
| F9 | **30.0 ms** (curve 10.8 / 17.8 / 30.0 / 39.7 at 65 / 143 / 266 / 320 living) | render p95, three.js, **all 20 roster types drawing their real GLB** | 300 / 266 | as F1 | three.js lit on ANGLE/Metal, M3 Pro | 1280x720, DPR 1 (from git: `43dcc0cc8`, the harness that day, sizes the host 1280x720 and opens the page with no `deviceScaleFactor`; the 4 Oct section does not say) | as F1 | 2026-10-04, `feat/retire-pixi` head (sha not recorded; base `f818eb7b`) | `backend-curve-gate.ts --only=three-mesh`; "Retiring the sprite sheets" | **re-read 2026-11-19 as R1** ("The 300-unit figure, reconciled", above): 21.8-23.2 ms on the same harness and size |
| F10 | 9.15 -> 10.95 ms | frame median of the round medians (6 ABBA rounds, 80 timed frames a reading), WebGPU node path, before/after the T3-T12 node twins | 300 | `wadi_halam_4`, z0.5, quality `high` | WebGPU (`apple / metal-3`), M3 Pro | 1280x720, DPR 2 | parked (the word comes from the pre-GH-1411 summary table in this file, row "10-13 Nov", `git show 1e6d60b:docs/PERFORMANCE.md`; `webgpu-backend.md` does not use it) | 2026-11-10, integration tree `bab8b69ff`; load 2.50-4.00 | `webgpu:abba` / `runArm`; `webgpu-backend.md` "Draw submission", H6 | **needs Metal re-read** |
| F10a | ×1.197 at n300; the G slope 6.80 → 8.88 ms per 300 units, the intercept 2.35 → 2.08; spreads 0.2-0.85 | H6's reading of F10: what P3 added at n300, and the line through its n300 and n600 points before and after | 300 (the slope also uses n600) | as F10 | as F10 | as F10 | as F10 | as F10 | `webgpu-backend.md` "Draw submission", H6 | **needs Metal re-read** |
| F10b | about 2.1 ms per 300 units (3.9 ms at n600) | the saving T14 was expected to make ("Expected saving: up to the P3 addition H6 measured"), for the non-skinned share: an estimate, not a reading | 300 | as F10 | as F10 | as F10 | as F10 | as F10 | `webgpu-backend.md` "Draw submission", below the table | not a measurement |
| F10c | 435 skinned draws at the 1st and 2nd `snapshot()` call, 708 at the 3rd, 1295 at the 4th | a count: the submit page's drawn scene growing with repeated `snapshot()` calls, "byte-identical on L and G and across runs, no sim tick between them" | 300 | as F10 | L and G (as F10) | as F10 | "no sim tick between them" | as F10 | `webgpu-backend.md` "Draw submission", the caveats | needs Metal re-read (why repeated snapshots change the drawn set is open) |
| F11 | 1,117 a frame | FULL material refreshes a frame (a count, not a time), WebGPU node path | 300 | as F10 | as F10 | as F10 | as F10 | as F10 | `webgpu-submit-probe.ts`; `webgpu-backend.md` H2 | needs Metal re-read (a count: CI `webgpu-noise.yml probe=submit` reads counts on SwiftShader, not compared with this) |
| F11a | skinned 435, nodeMesh 258, stockMesh 406 | H2's per-type split of F11's 1117 FULL refreshes a frame (counts) | 300 | as F10 | as F10 | as F10 | as F10 | as F10 | `webgpu-backend.md` H2 | needs Metal re-read (a count) |
| F11b | +2959 FULL refreshes per 300 units | H2's slope between n300 (1117) and n600 (4076) | 300 / 600 | as F10 | as F10 | as F10 | as F10 | as F10 | `webgpu-backend.md` H2 | needs Metal re-read (a count) |
| F12 | grass off 27.90, on 33.95 ms | frame median, WebGPU node path, 3D grass field off / on | 300 | `wadi_halam_4`, z0.5, `high`, reduced motion on the harness page | as F10 | 1280x720, DPR 2 | parked (as F10) | 2026-11-13, origin/main `68938665c` + tool edits; load 2.94-3.99 | `webgpu:abba --arms=G --grass --counts=0,300`; `webgpu-backend.md` "The 3D grass field", r1 | **needs Metal re-read** |
| F12a | delta median +6.05, delta p95 +5.95 ms; spread 0.55 / 1.40 | grass ON minus OFF at n300 (F12's pair), against a budget of median +1.0, p95 +1.5 | 300 | as F12 | as F10 | 1280x720, DPR 2 | parked (as F10) | as F12 | as F12 | **needs Metal re-read** |
| F12b | delta median +6.75, delta p95 +7.35 ms; spread (on / off) 1.60 / 0.55 | the depth-writing arm (r3, `--grass-depth-write`: ONLY `depthWrite` true on the field's material), grass ON minus OFF at n300 | 300 | as F12 ("Same hold") | as F10 | 1280x720, DPR 2 | parked (as F10) | as F12 | `webgpu:abba --arms=G --grass`, r3 with `--grass-depth-write`; `webgpu-backend.md` "The depth-writing arm" | **needs Metal re-read** |
| F13 | grass off 28.10, on 31.10 ms | as F12, after the taller, denser, single-pass field | 300 | as F12 | as F10 | 1280x720, DPR 2 | parked (as F10) | 2026-11-13, `cl/gh1167-taller-denser` merged with origin/main (sha not recorded); load 3.24-4.00 | as F12, `--rounds=3 --wait-quiet=30`; `webgpu-backend.md` "taller and denser grass" | **needs Metal re-read** |
| F13a | delta median +3.00, delta p95 +4.35 ms; "OVER (both)" | as F12a, the taller, denser, single-pass field | 300 | as F12 | as F10 | 1280x720, DPR 2 | parked (as F10) | as F13 | as F13 | **needs Metal re-read** |
| F13b | ×1.133 (bar 1.05 NOT MET) | the "G vs L n300" ratio the same ABBA printed, "unrelated to grass (grass hidden on those rows)" | 300 | `wadi_halam_4`, as F13 | G on `apple / metal-3` against L | 1280x720, DPR 2 | parked (as F10) | as F13 | as F13 | **needs Metal re-read** |

Not 300-unit figures, kept here because they are quoted beside them: GH-829's 19.1 / 18.4 / 16.4 ms (`wadi_halam_4`) and 21.0 / 18.1 / 17.0 ms (`wadi_halam_basin`) at z1 / z1.6 / z2.5 are a **29-32 entity** parked sandbox force, `high`, DPR 2 (2880x1800), readPixels-synced, 2026-10-26 (`fx-cost.ts --breakdown`): a small force at four times F6's pixels, GPU-bound. The legacy WebGL path's 18.10 ms in `webgpu-backend.md` (H1, H3) is at **600** units, `wadi_halam_4`, 1280x720 DPR 2. The grass probe's default `--counts=0,300` "timed out at 580 s" on SwiftShader (`webgpu-backend.md`): a timeout, not a reading. No memory figure at 300 units exists in this file: `pnpm perf:memory` reads missions, the largest of which fields about 65 units.

### Sim tick figures (CPU)

| # | Figure | What it measures | Units | Map / scenario | Backend / CPU | Resolution | Tick | Date / commit | Source | Re-read |
|---|---|---|---|---|---|---|---|---|---|---|
| C1 | avg 2.08 (other run 2.54), p95 2.58, max 2.67 ms | `sim.tick()` alone, 4 authored tunnel routes registered | 300 / 296 | `beit_sahwan_outskirts`, seed `20260827`, the F1 rosters | CPU only, Node v25.9.0, M3 Pro (12 cores); load 8.7-9.6 | n/a | 40 timed after 5 warm-up, cumulative checkpoints 150 to 2100 | 2026-08-30, `15bd819` + uncommitted `tools/src/perf/` | `sim-scaling.ts --checkpoints=150,300,600,1000,1500,1800,2100 --ticks=40 --warmup=5`; "Sim tick cost" | history: the sim has changed since; see C5, C8 |
| C1a | detection pairwise 1.17, trailStrengthFor 0.36, markerSeesRoute 0.02, stepCombat 0.45, flowField.compute 0.15 (1 call) ms; "**4.2% of budget**" | C1's per-phase split (the 300 row of "The main curve"), and C1's 2.08 ms avg against the 50 ms tick | 300 / 296 | as C1 | as C1 | n/a | as C1 | as C1 | as C1 | history |
| C2 | avg 1.45, p95 1.60 ms | `sim.tick()` in the browser tab, **no tunnels registered** | 300 / 266 | as F1 | CPU, in a Chromium tab, M3 Pro | n/a | 40 timed after 5 warm-up | 2026-08-30, as F1 | `backend-curve-gate.ts` tick column (`measureThreeMesh` table); "Backend curve" | history |
| C2a | tick avg 1.61, p95 1.90 ms | as C2, the Pixi table's tick column | 300 / 266 | as F1 | CPU, in a Chromium tab with Pixi attached, M3 Pro | n/a | as C2 | as F1 | `backend-curve-gate.ts` (`measurePixi`) tick column; "Backend curve" | history (Pixi retired) |
| C2b | tick avg 1.46, p95 1.70 ms | as C2, the three-billboards table's tick column | 300 / 266 | as F1 | CPU, in a Chromium tab with three.js drawing billboards attached, M3 Pro | n/a | as C2 | as F1 | `backend-curve-gate.ts` (`measureThree`) tick column; "Backend curve" | history (billboard path retired) |
| C3 | p95 1.80-2.00 ms | as C2 | 300 / 266 | as F1 | as C2 | n/a | as C2 | 2026-09-15, `3dd6151` | as F6 | history |
| C4 | p95 2.20 ms | as C2 | 300 / 266 | as F1 | as C2 | n/a | as C2 | 2026-10-04, as F9 | as F9 | history; the last in-tab tick reading |
| C5 | avg 3.51 / 3.60, p95 4.01 / 4.05 ms (wounds on); 3.55 / 3.36, 4.13 / 4.11 (off) | as C1, with and without `hull.wounds` | 300 / 295 | as C1 | CPU only, Node v25.9.0, M3 Pro; load 6-15 | n/a | as C1, checkpoints 150, 300, 600 | 2026-10-22, commit not recorded | `sim-scaling.ts --checkpoints=150,300,600 --ticks=40 --warmup=5` (`PERF_NO_WOUNDS=1` for off); "Wounded men" | the latest M3 Pro reading |
| C5a | stepCombat 1.35 / 1.40 (wounds on), 1.41 / 1.36 (off) ms | C5's `stepCombat` column | 300 / 295 | as C1 | as C5 | n/a | as C5 | as C5 | as C5 | the latest M3 Pro reading |
| C6 | 0.02-0.04 ms a tick (mean), 0.10-0.13 interdicted | `MissionRuntime.stepIncome` alone, not the whole tick | 300 living | `deir_amun_2`, `deir_amun_2_foothold` cloned in memory, 4 income zones and a convoy | CPU only, node v25.9.0 under tsx, M3 Pro; load 14.6-21.6 | n/a | 2,000 timed after 200 warm-up, 6 runs a cell | 2026-10-15, harness and sim at `53282f8f` | `income-cost.ts`; "Held-ground income" | not re-read |
| C6a | microseconds a tick, before mean / median-based amortised → after mean / median-based; recheck-tick median before → after; field computes a recheck before → after. `mixed` 65-91 / 58-64 → 20-27 / 16-17, 493-589 → 77-88, 2 → 0. `held4-clean` 96-132 / 77-85 → 20-36 / 17-18, 762-845 → 111-120, 3 → 0. `held4-scatter` 95-184 / 78-85 → 22-43 / 18-21, 782-884 → 136-155, 3 → 0. `held4-interdict` 179-273 / 169-206 → 107-131 / 100-113 (one run 301 / 205 under a load spike), 2,526-3,322 → 1,752-2,005 (3,786), 3 → 0. `flap-one` 614-1,984 / 597-1,154 → 120-589 / 101-160, (every tick), 2.5 → 0. `flap-swap` 615-876 / 592-694 → 110-142 / 95-102, (every tick), 2.5 → 0. `flap-all` 506-681 / 575-644 → 80-130 / 94-102, (every tick), 2 → 0 | C6 per scenario (the Task 11 table) | 300 living | as C6 | as C6 | n/a | as C6 | 2026-10-15: before = the same harness over the sim sources of `92b0189a`; after = `53282f8f` | `income-cost.ts`; "Held-ground income", "Task 11" | not re-read |
| C6b | median 0.016-0.021 ms a tick (0.04-0.09% of the budget), "about 4x below the before column"; presence test (the non-recheck tick) 35-45 → 11-17 us; recheck 0.5-0.9 → 0.08-0.16 ms; `held4-interdict` recheck 1.75-2.0 ms (median-based 0.100-0.113 ms a tick); a flapping holder ~0.1 ms a tick on the median (0.095-0.16), 6x less; p99 1.0-1.7 → 0.14-0.33 ms (`held4-clean`), 0.6-0.9 → 0.12-0.20 (`mixed`); worst tick of a run 1-123 ms before, 0.4-21 ms after; `control` 0.6-2.5 us mean, worst tick 0.02-1.7 ms | C6's parts and tails, before → after | 300 living | as C6 | as C6 | n/a | as C6 | as C6a | as C6a | not re-read |
| C6c | amortised 0.07-0.15 ms a tick on the mean (quiet pass 0.09-0.10), 0.06-0.12 on the median; presence test 38-45 us a tick (4 zones x 300 units); a recheck 0.53-0.94 ms median steady and 1.1-2.4 ms interdicted, ~80% of it `FlowField.compute` (2-3 computes, ~0.2-0.3 ms each); a flapping holder ~0.7 ms a tick on the median when quiet (1.2-1.4 loaded); `control` worst tick 19.6 ms (`node --trace-gc`: longest scavenge 3.76 ms) | `MissionRuntime.stepIncome`, Task 10's reading, before Task 11 | 300 living | `deir_amun_2`, the older staging (no `roadMask` line, the old `held4-interdict`) | CPU only; machine **unknown** (not stated for Task 10); load 11-44 | n/a | three passes, 5 runs of 2,000 ticks | date not recorded (before Task 11, 2026-10-15); harness `752e78d0` | `income-cost.ts`; "Held-ground income", "Task 10's reading" | history: superseded by C6 |
| C7 | 4.5 ms | sim tick | 324 | **unknown** | **unknown** | n/a | **unknown** | 2026-11-15 | the readiness audit of 15 Nov (the page GH-1411 links); tool, machine, statistic and commit not recorded in the repository | not re-read: its conditions are unknown; C8 is a reading with them |
| C8 | **avg 4.35 / 3.93, p95 5.09 / 4.66, max 5.32 / 4.67 ms** (two fresh processes) | as C1 | 300 / 295 | as C1 | CPU only, node v22.23.4, `Intel(R) Xeon(R) Processor @ 2.30GHz`, 4 cores (a cloud container, not the M3 Pro: **not comparable with C1 to C7**); load (1 / 5 / 15 min) 2.97 / 4.69 / 2.59 before and after run 1, 2.89 / 4.65 / 2.59 before and after run 2 | n/a | 40 timed after 5 warm-up, checkpoints 150, 300, 600 | 2026-11-17, origin/main `1e6d60b3` plus this change (tools only; `packages/sim` unchanged) | `pnpm --filter @lions/tools exec tsx src/perf/sim-scaling.ts --checkpoints=150,300,600 --ticks=40 --warmup=5`, which now prints its conditions block first (GH-1411) | measured here |
| C9 | base avg 2.82 / 2.21, p95 5.22 / 3.02 ms; with one Ronen 2.31 / 2.21, p95 3.35 / 3.09 ms (runs 1 and 3 base, 2 and 4 officers; run 1 the coldest) | as C1, without and with `--officers` (GH-298 S4: one staged `officer_armour` at the friendly anchor, so `officerLive` is on and 55 vehicles are flagged for fire distribution) | 300 / 300 | as C1 | CPU only, Node v25.9.0, Apple M3 Pro (12 cores, 36 GB), macOS 27.3, on AC power (RL Old Mac); **not quiet: load (1 min) 9.3-11.8**, Spotlight, another session's git and other apps busy, so absolute ms are noisy | n/a | 200 timed after 20 warm-up, checkpoints 300 and 600, four fresh processes alternating base / officers / base / officers | 2026-12-21, `27280d0fb` (clean) | `pnpm --filter @lions/tools exec tsx src/perf/sim-scaling.ts --checkpoints=300,600 --ticks=200 --warmup=20 --select-target` (and `--officers`); the paragraph under C8's | measured here; runs 3 and 4 are the like-for-like pair |
| C9a | `fillFirstEngager` 0.0007-0.0011 ms a tick: 0.02-0.04% of the tick, 0.03-0.08% of `stepCombat` | GH-298 S4's O(n) pass at the head of `stepCombat` alone (`--officers`' table), with 55 flagged; the `taken` read inside `selectTarget` is in C9's `selectTarget` column | 300 / 300 and 600 / 518 | as C9 | as C9 | n/a | as C9 | as C9 | as C9 | measured here |

C8's other checkpoints, run 1 / run 2: 150 / 150 living, avg 1.95 / 2.05, p95 4.99 / 5.76 ms; 600 / 539 living, avg 11.14 / 10.91, p95 12.74 / 12.45 ms. At 300 units the tick uses **8-9% of its 50 ms budget on the average and 9-10% at p95** on this container; detection's pair scan (1.91-2.16 ms) and `stepCombat` (1.32-1.41 ms) are about 80% of it.

C9's selectTarget and 600 checkpoint (GH-2836, officers S4), run by run in the order base, officers, base, officers: `stepCombat` 1.421 / 1.167 / 1.147 / 1.116 ms and `selectTarget` 1.358 / 1.125 / 1.106 / 1.079 ms at 300 (223 / 220 / 223 / 220 calls a tick, 48-50% of the tick); at 600 the tick reads 5.82 / 5.29 / 5.21 / 5.21 ms avg (p95 7.80 / 6.64 / 6.47 / 6.39), `stepCombat` 3.549 / 3.255 / 3.221 / 3.194 and `selectTarget` 3.460 / 3.187 / 3.152 / 3.128 ms (388 calls, about 60% of the tick). **The 600 rows are not like for like**: the officers arm has 518 living units against the base arm's 509 (the extra Ronen changes the fight before the checkpoint). Read with that and the load: **the fire-distribution fill costs about a microsecond a tick (C9a), and no officers-minus-base difference in the tick, `stepCombat` or `selectTarget` stands out above run-to-run noise** (runs 3 and 4 at 300: tick 2.21 against 2.21 ms, `selectTarget` 1.106 against 1.079). The design's estimate was under 1% of `stepCombat` (spec 2026-09-30 §2.3); C9a reads under 0.1%.

### Why the figures disagree

- **F6 (6.5 ms, 15 Sep) and F9 (30.0 ms, 4 Oct)** are the same harness on the same machine (both at 1280x720 DPR 1, the harness's fixed host: F6's section states it, F9's is read from git, `43dcc0cc8`). The roster changed: five mesh types over a billboard majority, against all twenty types as meshes, the skinned infantry included. The 4 Oct section calls it "a new number, not a regression". F6's verdict ("the 300-unit acceptance holds") rests on a roster the game no longer draws and must not be quoted for the shipped game.
- **F10 to F13 (9 to 34 ms, 10 to 13 Nov)** are a different instrument (`webgpu:abba`, a median over ABBA rounds rather than a p95), a different backend (the WebGPU node path), a different map (`wadi_halam_4`, a green-theme map) and four times F6's pixels (DPR 2 against DPR 1). They answer "what does the node path cost against legacy", not "what does the shipped game cost at 300 units".
- **F10 against F12**: the same instrument family on the same map, zoom and size reads 10.95 ms at n300 on 10 Nov and 27.90-28.10 ms with grass off on 13 Nov. The n0 baselines agree (about 9.5 to 10 ms), so the difference is in what 300 units cost. **Not reconciled: the cause is unknown.** Two candidates are on record, neither shown to be the cause: the grass page ran with reduced motion on, and on 10 Nov the submit page's drawn scene was measured to grow with repeated `snapshot()` calls at n300 (435, then 708, then 1,295 skinned draws, with no tick between them; `webgpu-backend.md`, the caveats under H6). Whether the 13 Nov page read a grown scene was not checked.
- **C1 to C8** are CPU. They agree in order of magnitude (2 to 5 ms against a 50 ms budget). C5 against C1 is the same machine and instrument and reads about 1.7x higher seven weeks later. The sim changed in between, and which change costs what was not measured; C5's own wounds-off arm reads the same as its wounds-on arm, so it is not the wounds. C8 is another machine and is not a trend point against either.

**What follows for any "300 units at 60 fps" claim:** no figure in this file supports one. F9 was re-read on 2026-11-19 as R1 (above): 21.8-23.2 ms submit and 33.4-35.8 ms synced at p95, on `high`, DPR 1, over the 16.7 ms frame on both clocks, and `medium` and `low` are over it synced as well. Make no such claim until a measured figure is under it.

**Still to be measured on real hardware** (none of it was run here):
- ~~the all-mesh 266-living curve on the current build, at DPR 1 and 2, on all three presets, with its resolution printed~~: done 2026-11-19, R1 above;
- what moved F9's 30.0 ms to R1's 22-23 ms (an A/B across the six weeks; not run);
- F10 against F12: the same n300 scene read twice in one hold, to find what moved;
- a live fight (every 300-unit frame figure above is parked or held still);
- any GPU other than this one Apple M3 Pro: a Windows or Linux machine, an integrated GPU, a discrete one. CI reads SwiftShader only, which is not a frame-time instrument;
- ~~the sim tick on the M3 Pro on the current build (C5, 22 Oct, is the last), with `sim-scaling.ts`'s conditions block quoted beside it~~: read 2026-12-21 as C9, on a loaded machine (load 9-12); a quiet re-read is still wanted.

**Last measured:** each section below is dated on its own; the first pass is 2026-08-30, this branch's HEAD (`15bd819` + this session's
uncommitted `tools/src/perf/` changes). **Re-run before quoting these numbers
again if either backend, the mesh contract, or vehicle FX has changed since.**
A second pass the same day (this session) added the "Sim tick cost" section
below — the renderer sections above it are unchanged from the prior pass.

This is the doc `docs/superpowers/specs/2026-08-29-phase-d-todo.md`'s item #11
names: the corrected Phase B4 perf measurement used to live only in
`.superpowers/` (gitignored, unreachable outside the session that produced
it). As of Phase D, three.js is the **default** renderer — every player gets
it — so its performance characteristics are the game's performance
characteristics, and belong in the repository, not a session's scratch
directory.

**If you are about to cite a number from `.superpowers/f-scaling-report.md`,
`.superpowers/f-vehicle-cost-report.md`, or any other gitignored report:
don't.** Those predate vehicle/building meshes drawing, rigged infantry
meshes drawing, and continuous vehicle dust/exhaust FX. Re-run the harness
below and cite what it prints, or cite this file.

---

## How to reproduce

```bash
# Terminal 1: nothing to start manually -- the gate starts its own dev
# server on a port you choose (default 5190), and REUSES one already
# listening there rather than starting a second (never touches :5173).
npx tsx tools/src/perf/backend-curve-gate.ts --port=5190 --out=.superpowers/perf-evidence.json
```

This drives a real headless Chromium (Playwright, already a `tools`
devDependency) through the measurement functions exported by
`tools/src/perf/three-units.ts`. When this section was written there were
four -- `measurePixi`, `measureThree`, `measureThreeMesh` and
`measureSkinnedInfantry`; since WP-A3.3 only the last two exist. Each runs in its own fresh page
navigation to `/` (the campaign menu, not a sandbox/mission — see the
capture-conditions section for why). Progress lines and the final JSON path
print to stdout; the full per-checkpoint data (tick/render `SampleStats`,
texture budget, skinned-mesh draw-call counts) lands in the `--out` file.

For the pure-sim tick-cost cross-check (no renderer, no browser, no GPU at
all):

```bash
npx tsx tools/src/perf/three-units.ts
```

---

## Capture conditions (read this before trusting any number below)

- **Machine:** Apple M3 Pro (12 cores), macOS 26.6.2, Node v25.9.0.
- **Browser:** Playwright-managed Chromium (`playwright@1.62.1`,
  `chromium-1234`/`chromium_headless_shell-1234` locally cached), headless.
- **GPU backend was the single largest confound found while producing this
  doc, and is worth its own paragraph.** Playwright's default headless
  Chromium launch renders WebGL through **SwiftShader** (software), not real
  hardware — confirmed directly via `WEBGL_debug_renderer_info`:
  `unmaskedRenderer` read `"ANGLE (Google, Vulkan 1.3.0 (SwiftShader
  Device...))"` with no extra launch args. Under SwiftShader, the checkpoint
  curve measurements were dominated by single-frame stalls of **1,000–13,000
  ms** — reproducible in *position* (same checkpoint, run to run) but not
  explicable as organic per-frame cost (one frame among 180 samples routinely
  accounted for >90% of the whole timed phase's total). Launching with
  `args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle',
  '--enable-gpu-rasterization', '--disable-gpu-sandbox']` switches to the real
  backend — confirmed the same way, `unmaskedRenderer` reads `"ANGLE (Apple,
  ANGLE Metal Renderer: Apple M3 Pro...)"` — and the multi-second stalls
  disappear entirely (max readings drop to single-digit-to-low-double-digit
  ms, matching p95 within noise). **Every number below is the hardware-GPU
  run.** `backend-curve-gate.ts` hard-codes these args for exactly this
  reason; do not remove them without re-confirming the renderer string.
- **Every reported checkpoint-curve number below was reproduced across two
  independent runs** (fresh dev server reuse, fresh browser launch, fresh
  pages) on the hardware-GPU path; both runs are quoted where they differ
  meaningfully, otherwise one representative run is shown. The skinned-mesh
  ceiling numbers were reproduced the same way.
- **Why the harness navigates to `/`, not `?sandbox=...`:** `measurePixi`/
  `measureThree`/`measureThreeMesh` build their own independent `Sim` +
  `Renderer` entirely inside the imported module — they never touch
  `window.__lions`. Navigating to a sandbox/mission URL would boot `main.ts`'s
  *own* renderer in the same tab, running its own rAF loop concurrently with
  the harness's renderer for the whole measurement — exactly the
  tab-contamination `three-units.ts`'s own `measureThree` doc comment already
  warns about (a co-resident Pixi renderer previously inflated bare
  `sim.tick()` cost 5–8x in an earlier investigation). The bare `/` route
  renders the campaign menu only, confirmed live (`window.__lions` stays
  `undefined`), so the harness's own renderer is the *only* renderer running
  in the tab.
- **rAF/backgrounded-tab throttling was avoided by construction, not by
  care.** `measureCheckpoint`'s render-timing loop calls `renderer.frame(1,
  dtMs)` directly and synchronously — it never awaits `requestAnimationFrame`
  or a `setTimeout`, so Chrome's ~1s clamp on backgrounded-tab timers (the
  documented trap) cannot silently stretch a sample.
- **A real machine, not an idle one.** `uptime`/`top` during capture showed a
  load average of ~3.4–5.5 across 12 cores (moderate, not idle) — other
  local processes, including a separate Claude Code session driving a real
  browser against real missions, were active throughout. Under the
  hardware-GPU path this did not visibly perturb the numbers (see the two-run
  reproducibility above); it is the leading suspect for why the
  *SwiftShader* run's stalls appeared where they did, though that
  hypothesis was not chased further once the GPU-backend fix made the whole
  question moot.
- **Ticks vs frames are two different clocks, reported separately below**, per
  invariant 1: sim tick is fixed 20 Hz (50 ms hard budget); the renderer
  targets 60 fps (16.7 ms) but nothing in this game *requires* 60 fps — the
  renderer interpolates, and a slower frame is smoothness lost, not a
  correctness failure the way a slow tick would be.
- **Roster and map are fixed** across every backend/checkpoint:
  `beit_sahwan_outskirts`, seed `20260827`, two 10-type rosters
  (`FRIENDLY_ROSTER`/`HOSTILE_ROSTER` in `three-units.ts`) spawned in
  expanding rings around two anchors 16 tiles apart (close enough for a real,
  sustained firefight at spawn — tracers in flight, turrets tracking — not a
  static crowd). Checkpoints are **lifetime spawn count** (65/150/300/400);
  the **living** count at measurement time is lower at the higher checkpoints
  because real combat has been running (266–320 living at the 300/400
  checkpoints, not 300/400 — attrition, not a bug).
- **40 timed ticks, 180 timed render frames per checkpoint**, after 5 tick /
  10 frame warmup respectively — unchanged from the harness's existing
  constants, not tuned for this doc.
- **Time in short blocks, with the GPU clock beside the frames (GH-3155).** On an M3 Pro a headless loop that waits for the GPU after
  every frame can lose three quarters of its clock after about 20 s, in one run and not in the next, and gets it back slowly. Keep a run under 15 s, alternate the arms, and
  drop any block whose clock moved. The reader and the runs: `docs/notes/gh3155-gpu-clock/`.
- **One `frame()` per animation frame on the node renderer.** On WebGPU and on its WebGL2 fallback, a second `frame()` in the same
  animation frame does not draw the scene (21 render passes, then 1). Count the passes, and stop the run if a frame has fewer. The old
  renderer draws every call.

---

## Backend curve: tick and render cost, both backends, 65–400 units

`p95` is the metric to trust here, not `avg` — see the GPU-backend paragraph
above for why `avg`/`max` were unusable before the hardware fix; with it,
`avg` and `p95` agree closely (both quoted for completeness). All times in ms.

### Pixi (billboards only, as shipped) — history, backend retired in WP-A3.3

| target | living | tick avg | tick p95 | render avg | render p95 | render max |
|---|---|---|---|---|---|---|
| 65  | 65  | 0.15 | 0.40 | 1.22–1.34 | 4.10–4.70 | 5.5–7.2 |
| 150 | 143 | 0.55 | 1.00 | 1.69–1.93 | 3.70–4.00 | 5.4–8.0 |
| 300 | 266 | 1.61 | 1.90 | 2.26–2.58 | 4.40 | 6.7–7.4 |
| 400 | 320 | 2.38 | 3.70 | 2.33–2.66 | 4.40–5.00 | 6.7–8.9 |

### Three, billboards only (`measureThree` — same roster, no `&mesh`) — history, billboard path retired in WP-A3.3

| target | living | tick avg | tick p95 | render avg | render p95 | render max |
|---|---|---|---|---|---|---|
| 65  | 65  | 0.16 | 0.30 | 0.81–0.85 | 1.90–2.10 | 14.5–19.5 |
| 150 | 143 | 0.52 | 1.20 | 0.87–0.89 | 1.80–1.90 | 14.5 |
| 300 | 266 | 1.46 | 1.70 | 0.84–0.86 | 1.50 | 15.5–17.7 |
| 400 | 320 | 2.25 | 3.00 | 1.01–1.05 | 1.50 | 20.1–20.9 |

### Three, real shipped meshes (`measureThreeMesh` — see below for what loads)

| target | living | tick avg | tick p95 | render avg | render p95 | render max |
|---|---|---|---|---|---|---|
| 65  | 65  | 0.16 | 0.30 | 0.74–0.78 | 0.90–1.00 | 1.3–1.6 |
| 150 | 143 | 0.53 | 1.10 | 1.03–1.06 | 1.20 | 1.6–1.9 |
| 300 | 266 | 1.45 | 1.60 | 1.60–1.66 | 1.90–2.00 | 2.2–2.5 |
| 400 | 320 | 2.33 | 3.00 | 1.84–1.90 | 2.10–2.20 | 2.9–3.3 |

**Headline: three is 2.3–4.5x cheaper per frame than Pixi at every checkpoint
up to and including the GDD's 300-unit target (living 266) and beyond it
(living 320 at the 400 checkpoint), with or without real mesh units in the
scene.** Tick cost (pure `@lions/sim`, shared code, unaffected by which
renderer is attached) is identical between backends within measurement noise,
as expected, and matches the renderer-free Node CLI almost exactly at 400
units (2.38ms node vs 2.25–2.38ms in-tab) — unlike the earlier documented
Node-vs-tab divergence, because this harness never lets a *live app* renderer
share the tab (see the capture-conditions section).

---

## What mesh units cost against billboards (history: billboards retired in WP-A3.3)

`measureThreeMesh` runs the **identical** curve to `measureThree` — same
roster, same checkpoints, same map — with the real shipped mesh GLBs loaded
for every roster type that has one, exactly the way `main.ts`'s `&mesh` flag
does it: `inf_squad` → `art/meshes/meshy_soldier.glb` (faction `kdf`), and
`apc_eitan`/`dozer_d9`/`mbt_lavi`/`technical` → their own
`art/meshes/vehicles/<id>.glb`. That's 4 of 10 friendly types and 1 of 10
hostile types — roughly a quarter of the roster by type, more than a quarter
of living units in practice since `inf_squad` spawns as a multi-figure squad.
Every other roster type (`ifv_namer`, `at_team`, `mortar_team`,
`jeep_shoded`, `recon_drone`, `heli_peten`, `militia_cell`, `rpg_team`,
`atgm_cell`, `mortar_crew`, `gun_truck`, `charge_squad`, `loiter_drone`,
`moto_rpg`, `paramotor`) has no shipped GLB and keeps its billboard
regardless, matching `main.ts`'s own "a type absent from the list stays a
billboard" rule.

Reading the two three.js tables above side by side: at 400/320-living, mesh
render p95 (2.10–2.20ms) runs slightly *above* pure-billboard p95
(1.50ms) — the real, measurable cost of the extra draw calls and skinning —
but at 65 living, mesh is actually *cheaper* (0.90–1.00ms vs 1.90–2.10ms),
and at every checkpoint both stay far below Pixi's billboard-only numbers.
**Swapping a quarter of the roster from billboards to real shipped meshes,
at up to 320 living units, costs at most about 1ms of extra p95 frame time
and never approaches either the 16.7ms render budget or the 50ms tick
budget.** This is a real, mixed, realistic-composition scene — not a
synthetic all-mesh stress test (that's the next section).

---

## What continuous vehicle dust/exhaust FX cost

Not isolated by an on/off toggle — that would need editing
`ThreeRenderer.ts`, out of this task's scope (constraints forbid touching
`packages/render/src/renderer.ts`, and touching `ThreeRenderer.ts` to add a
throwaway kill-switch risked exactly the kind of drive-by renderer change
this task should not make). What *is* measured: **three's billboard curve
above already includes continuous dust/exhaust for every vehicle in the
roster** (`vehicle-fx.ts`'s dust/idle-exhaust hysteresis runs unconditionally
for every non-soft unit type, no flag) — most of both 10-type rosters are
vehicles (`mbt_lavi`, `ifv_namer`, `apc_eitan`, `jeep_shoded`, `dozer_d9`,
`heli_peten` on the friendly side; `technical`, `gun_truck` and others on the
hostile side). Despite that, three's billboard render p95 (1.50–2.10ms
across checkpoints) stays 2.3–2.9x *below* Pixi's, which has no such FX at
all. This is indirect evidence, not a measured delta: it shows continuous
vehicle FX is not large enough to erase three's structural advantage over
Pixi at these unit counts, not what the FX cost in isolation. A future
measurement wanting the isolated number would need a dev-only toggle wired
into `ThreeRenderer` deliberately, reviewed on its own terms.

---

## Unit ceiling: does item #15's ~420–460 figure still hold?

**Short answer: item #15's number cannot be directly re-confirmed or
corrected from a gitignored report that no longer exists on disk, but a
fresh run of the same stand-in harness on real hardware GPU is consistent
with 420–460 being a *conservative* number, not an inflated one — the
budget-crossing point measured here is materially higher.**

This section reuses `three-units.ts`'s existing `measureSkinnedInfantry` —
unchanged this session, still explicitly a **stand-in**: it loads R0's
throwaway rigged spike (`art/spike/inf_squad_rigged.glb`, one unarmed KDF
figure, not the shipped `meshy_soldier.glb`), role-merges its 56 mesh parts
into 6 per figure, and instances N independent clones with independent
`AnimationMixer`s and skeletons — the shape the mesh-unit contract commits
to, not the exact shipped geometry. Figures, not units: this scales
skinned-mesh *infantry* in isolation, not a mixed roster.

Real-hardware-GPU results, two independent runs (avg / p95, ms):

| figures | drawCalls | avg (run1/run2) | p95 (run1/run2) |
|---|---|---|---|
| 100  | 600  | 0.81 / 0.77  | 0.90 / 0.90 |
| 300  | 1800 | 2.60 / 2.54  | 2.80 / 2.60 |
| 600  | 3600 | 6.45 / 6.53  | 6.80 / 7.00 |
| 900  | 5400 | 10.96 / 11.21 | 11.60 / 12.60 |
| 1350 | 8100 | 19.58 / 19.29 | 20.40 / 19.80 |

Cost scales close to linearly with figure count (and therefore with draw
call count — 6 per figure, unchanged across the curve — consistent with the
existing "draw-call submission is the bottleneck" finding). Interpolating
between the 900 and 1350 checkpoints, **the 16.7ms/60fps render budget is
crossed around ~1,150–1,180 figures**, comfortably past the previously
recorded 420–460. The 50ms/20Hz sim-tick budget (the one invariant 1 actually
requires) is not reached anywhere in the tested range — at 1,350 figures the
full-render cost is still under half of it.

**A methodological note earns its place here rather than being buried**:
the first pass at this exact measurement, before the SwiftShader-vs-hardware
GPU backend was diagnosed (see capture conditions), reproducibly showed the
render budget blown by ~300 figures (53ms avg) — a *dramatic*, and wrong,
apparent contradiction of the 420–460 figure. That number was an artifact of
software rendering, not a real regression; it is recorded here as the
concrete illustration CLAUDE.md's own "state capture conditions" rule exists
to prevent, alongside the golden-diff harness's 6.5x screenshot-downscaling
story.

What this does **not** do: reconcile the exact number with whatever produced
"420–460" originally. That report is the gitignored file this whole task
exists to stop relying on, and its own capture conditions (real GPU? which
one? headless or a real user-facing tab?) are not recoverable from
CLAUDE.md's one-line summary. What can be said cleanly: **on this machine,
this browser, this GPU backend, reproduced twice, the same stand-in harness
does not show the ceiling any lower than 420–460 — if anything, materially
higher (~1,150 figures).** Treat 420–460 as continuing to hold, with margin,
until a real shipped-mesh-based ceiling test (using `meshy_soldier.glb`
itself, not R0's spike) replaces this stand-in.

---

## Texture / VRAM budget

Unchanged from the existing figure, re-confirmed by this run:
`computeTextureBudget` (sums every roster type's hull+turret
`DataArrayTexture` bytes at RGBA8, no mipmaps) reads **584.0 MB** for the
full 20-type roster on both backends' identical sprite set (the number is
backend-independent — Pixi and three both load the same sheets, this
function computes it directly from the manifest rather than reading a
backend's own GPU state). Against a modern discrete or Apple-Silicon
integrated GPU's typical several-GB budget, this is not tight.

---

## Sim tick cost: scaling curve and per-loop attribution (no renderer, no browser)

**Added 2026-08-30, same session as the rest of this doc.** Everything
above measures the RENDERER. This section measures the other half of
invariant 1's budget — the fixed 20 Hz, 50 ms `sim.tick()` — which nothing
above exercises: the renderer curve's own tick column tops out at 400 units
on a world with zero tunnels registered (`buildWorld` never calls
`addTunnel`), so it cannot speak to CLAUDE.md's "Known scaling debts"
entries at all — the trail-detection scan and `markerSeesRoute` cost
exactly zero when `tunnelCount_` is 0. This section closes that gap: a
curve that goes well past the GDD's 300-unit target, with per-loop
attribution, on a world where the tunnel debt actually has something to
scan.

### How to reproduce

```bash
npx tsx tools/src/perf/sim-scaling.ts \
  --checkpoints=150,300,600,1000,1500,1800,2100 --ticks=40 --warmup=5
```

Since GH-1411 the tool opens its output with a capture-conditions block (commit and whether tracked files
were dirty, node version, CPU model, core count, load average, date, and the backend, `CPU only`) and
closes it with the load average at the end (`tools/src/perf/capture-conditions.ts`). Quote both with any
figure taken from it. Where `npx tsx` is not on the root's path, `pnpm --filter @lions/tools exec tsx
src/perf/sim-scaling.ts <flags>` runs the same file.

`tools/src/perf/sim-scaling.ts` reuses `three-units.ts`'s own
`buildWorld`/`computeAnchors`/`createSpawner`/`spawnUpTo` unchanged — same
map (`beit_sahwan_outskirts`), same seed, same two 10-type rosters, same
ring-spawn pattern, same "checkpoint = lifetime spawn count, living count
is lower at high checkpoints from real attrition" convention as the
renderer curve above, so a unit count means the same thing in both tables.
It additionally registers the map's own 4 authored tunnel routes
(`bs_tn_west`, `bs_tn_north`, `bs_tn_souk`, `bs_tn_clinic` — the same
conversion `main.ts` performs from `map.tunnels`), which the renderer
curve's harness never does. The friendly roster's `recon_drone` already
carries `mark_tunnel`, so `markerSeesRoute` gets real load without
inventing a unit for the purpose. Per-loop attribution works by wrapping
the relevant PROTOTYPE methods (`stepDetection`, `stepCombat`, every other
named phase in `tick()`'s body, `trailStrengthFor`, `markerSeesRoute`,
`FlowField.prototype.compute`) with a timing accumulator before the timed
loop and restoring the originals after — TypeScript `private` is erased at
compile time, so this reaches the real methods without editing `sim.ts`.
"detection pairwise" in the table below is `stepDetection`'s own total
minus the two named sub-scans, i.e. just the O(N²) unit-vs-unit contact
loop.

### Capture conditions

Same machine as the renderer curve (Apple M3 Pro, 12 cores, macOS 26.6.2,
Node v25.9.0) — pure Node, no browser, no GPU, so the SwiftShader confound
above does not apply here at all. Load average ~8.7–9.6 across 12 cores
during capture (other local processes active, same as the renderer
capture). 40 timed ticks / 5 warmup per checkpoint. **Reproduced across two
independent runs** (fresh process each time); both agree closely (e.g. the
300 checkpoint read 2.54 ms / 2.08 ms avg tick across the two runs — noise
at that scale, not a real difference) and one representative run is quoted
below.

### The main curve (cumulative checkpoints — living < target from real attrition, same convention as the renderer curve)

All times in ms. "detection pairwise" / "trailStrengthFor" /
"markerSeesRoute" are the three components of `stepDetection`'s own total
(they sum to it, modulo the small state-transition/decay loop). `flowField
calls` is how many times `FlowField.compute` — the O(width×height) BFS a
fresh movement goal triggers — ran across the 40 timed ticks; it is not
called every tick and its cost is negligible throughout.

| target | living | tick avg | tick p95 | tick max | detection pairwise | trailStrengthFor | markerSeesRoute | stepCombat | flowField.compute (calls) |
|---|---|---|---|---|---|---|---|---|---|
| 150  | 150  | 1.05  | 2.66  | 5.50  | 0.43  | 0.21 | 0.03 | 0.20  | 0.11 (6) |
| 300  | 296  | 2.08  | 2.58  | 2.67  | 1.17  | 0.36 | 0.02 | 0.45  | 0.15 (1) |
| 600  | 563  | 6.42  | 7.58  | 10.07 | 3.89  | 0.67 | 0.04 | 1.49  | 0.31 (24) |
| 1000 | 899  | 13.53 | 16.22 | 19.27 | 7.94  | 1.12 | 0.06 | 3.80  | 0.50 (33) |
| 1500 | 1330 | 25.31 | 27.87 | 28.11 | 15.12 | 1.48 | 0.07 | 7.84  | 0.57 (4) |
| 1800 | 1526 | 33.00 | 37.93 | 56.66 | 19.77 | 1.63 | 0.07 | 10.52 | 0.64 (0) |
| 2100 | 1691 | 39.39 | 44.57 | 45.26 | 23.46 | 1.64 | 0.08 | 12.96 | 0.71 (4) |

**The 50 ms / 20 Hz tick budget (invariant 1) is not crossed anywhere in
this table.** Even at the highest checkpoint measured this way (2100
lifetime spawns, 1691 living after sustained combat), tick avg is 39.39 ms
(79% of budget) and p95 is 44.57 ms (89%) — close, but under. One thing
worth flagging rather than burying: the 1800 checkpoint's **max** reading
(56.66 ms) already exceeds the budget once, on an average tick of 33.00 ms
— a single-tick spike (GC pause is the leading suspect, not investigated
further), not a sustained overrun. Read as: comfortably-average-safe
stops being spike-safe somewhere around 1500–1800 living units, before the
average itself crosses.

### Why "living" alone does not determine cost — the crossing point depends on attrition state, not just unit count

Every per-tick scan in `sim.ts` (`stepDetection`'s pair loop,
`selectTarget`, `trailStrengthFor`, `markerSeesRoute`, and effectively
every other phase) bounds its loop on `this.count` — the **lifetime**
spawn count, which never decreases — and skips dead/irrelevant entries
with an early `continue`. That early exit is cheap but not free, so a
battle-worn world (many of `this.count` already dead) costs less than a
freshly-spawned world with the identical `this.count`, because more
iterations short-circuit immediately. Measured directly: spawning straight
to 2100 units with only 5 warmup ticks (so `living ≈ 2100`, essentially no
attrition yet) reads **58.11 ms avg / 74.49 ms p95 / 97.00 ms max** —
budget crossed decisively — for the *same* `this.count` (2100) that the
cumulative-checkpoint table above reads 39.39 ms avg for, at that point
carrying only 1691 living because five earlier checkpoints' worth of
sustained combat had already happened. Continuing the fresh run two more
checkpoints (2200, 2300 — each now battle-worn from the checkpoint before
it) reads 49.80 ms/58.26 ms p95 and 50.14 ms/58.14 ms p95 respectively —
both p95-crossed, the second average-crossed too.

**Net: the budget crossing point is not one number, it is a band —
roughly 1700–2100 living units depending on how much prior attrition the
world carries, with a freshly-spawned world at the pessimistic end.** Both
ends of that band sit **5.7×–7× the GDD's 300-unit target**, and far
beyond the largest authored mission (65 units, ~26–32× headroom). At the
actual GDD target (300, living 296) tick avg is 2.08 ms — **4.2% of
budget**. At 1000 living it is 13.53 ms — **27% of budget**, still not
"near" by any reasonable reading.

### What actually dominates — and it is not the debt CLAUDE.md names first

At every checkpoint measured, **`stepDetection`'s pairwise unit-vs-unit
scan and `stepCombat`'s per-shooter target selection (`selectTarget`)
together account for 85–95% of total tick cost**, and both are separately
O(N²) — `selectTarget` scans every entity for every weapon slot of every
living shooter, unconditionally, every tick (`sim.ts`'s `stepCombat`, not
gated on "no current target"). `stepCombat`'s **share of the tick is
growing with N**: 19% at 150 living → 30% at 1691 living, the same
super-linear shape `stepDetection`'s pair scan has. **This is a second
O(N²) scan CLAUDE.md's scaling-debt entry does not name** — only detection
is called out today. Anyone staggering detection without also staggering
`selectTarget` will move the cliff, not remove it, exactly as the
delegation brief's framing predicted for the four named debts — it is true
of a fifth, unnamed one too.

By contrast, **the trail-detection scan and `markerSeesRoute` — the two
debts CLAUDE.md's entry actually singles out — are real but proportionally
small everywhere tested**: `trailStrengthFor` never exceeds 1.64 ms (4% of
tick) and `markerSeesRoute` never exceeds 0.08 ms (0.2%) across the whole
table, against 4 authored routes. Pushed to `MAX_TUNNELS` (16 routes — the
sim-enforced ceiling, `--stress-routes`, cloning the map's 4 routes to fill
the cap) at 1500 fresh living units, `trailStrengthFor` rises to 7.61 ms —
still smaller than `stepCombat` (10.33 ms) and well under `stepDetection`'s
own pairwise cost (21.16 ms) at the same checkpoint. **The trail/marker
scans scale exactly as documented (linear in route count, confirmed
directly) but never become the dominant cost within the game's own
structural limits** — no authored mission has ever shipped more than 4
routes, and the sim caps it at 16 regardless.

### What was fixed: nothing, and that is the finding

**No staggering was implemented.** The task brief's own instruction — "if
nothing is near budget at 1,000 units, that is a genuinely valuable
finding — say so plainly and stop, rather than optimising to justify the
task" — is the case this measurement lands in: nothing is near budget at
either the GDD's actual 300-unit target (4.2%) or at 1,000 units (27%),
and the budget-crossing band (1700–2100 living) sits 5.7×–7× past the
target this milestone is scoped to. Implementing a stagger now would be
optimising to justify the task, not responding to a measured need, and
would spend the "staggering changes WHEN a detection resolves, which
changes outcomes" cost (this task brief's own words) for no present
benefit. The determinism hash (`packages/sim/src/determinism.test.ts`,
`1147898451`) and `pnpm balance`'s §5.7 targets are both unchanged by this
session — confirmed by running both after adding the harness — because
nothing under `packages/sim/` besides this measurement's own
prototype-wrapping (which is undone before the process exits, and lives in
`tools/`, not `sim.ts`) was touched.

If a future mission or the GDD's larger targets push sustained living
counts past roughly 1500, the two things actually indicated by this
measurement are `stepDetection`'s pairwise scan and `stepCombat`'s
`selectTarget` — staggered together, on the same tick-index-and-entity-id
schedule, for the reason the brief itself gives: they share the per-tick
budget, and fixing one alone just moves the cliff onto the other (measured
here: `stepCombat`'s share was still growing at the highest checkpoint
tested). The trail/marker scans do not need staggering on this evidence —
they are a rounding error next to either O(N²) scan at every count and
route total the game can currently produce.

### Structure recompute with a full flow-field pool (Field Works Task 3, #277, 18 Oct 2026)

`addStructure` and `removeStructure` each end in `recomputeFields`, which used to
recompute EVERY cached flow field. Field Works stakes and cancels buildings
mid-mission, so the cost with the pool at `MAX_FLOW_FIELDS` (128) was measured
before deciding whether to make it lazy. `pnpm perf:recompute`
(`tools/src/perf/recompute-fields.ts`): `beit_sahwan_outskirts` (48x48) through
`parseMap` + `applyTerrain`, 128 units each ordered `exact` to its own goal so
128 fields are cached, one 2x2 on open ground, 50 runs after 3 warm-up runs.
Machine: Apple M3 Pro, arm64, Node v25.9.0, on the Task 3 commit's parent
`bc541fd7` plus the harness. Three runs of the eager loop, all 128 fields followed:

| Variant | addStructure 2x2 median | p95 |
|---|---|---|
| eager, 128 fields (all followed) | 24.26 / 24.41 / 24.46 ms | 24.94 / 25.00 / 25.40 ms |
| lazy, 128 followed (`--live=128`) | 24.38 ms | 25.40 ms |
| lazy, 8 followed, 120 cached idle (`--live=8`) | 1.22 ms | 1.32 ms |
| lazy, 0 followed (`--live=0`) | 0.003 ms | 0.003 ms |

24 ms is 49% of the 50 ms tick, over the plan's 10 ms threshold, so
`recomputeFields` is now lazy: only the fields a living unit's `fieldRef` points
at are recomputed, and the rest are dropped from `fieldByGoal` (the next
`fieldFor` computes them fresh). The lazy rows after the first run read the
steady state (the first stake drops the idle fields; the eager cost for those
was the same 24 ms). **What lazy does NOT fix:** 128 fields that are all
followed by living units still costs 24 ms a stake. A group order gives every
unit its own slot tile, so a 9-unit force holds 9 fields, and 128 followed
fields is the pool's upper bound rather than a mission. If a mission ever
holds that many, the next step is an incremental update (only tiles whose
distance changed), not a threshold change.

### Flow fields: a bucket queue and an incremental repair (GH-913 L1 and L2, 1 Nov 2026)

Both are exact. The golden hash and every pin are unchanged, and two witnesses hold the new code to the old
bytes (`tools/src/flowfield_exact.test.ts`, `tools/src/flowfield_repair.test.ts`, against the frozen heap
implementation in `tools/src/flowfield_oracle.ts`).

**Conditions for every number below.** Apple M3 Pro (12 cores), Node v25.9.0, one process, no browser or GPU.
**The machine was heavily loaded**: the 1-minute load average read 15 to 25 for the `perf:flowfield` runs and
100 to 180 for the `perf:recompute` runs (other sessions on the same box). Wall time under that load is
inflated and unsteady, so `perf:recompute` prints process CPU time next to wall time, and the CPU rows are the
ones to compare. Ratios between arms measured back to back are steadier than absolute milliseconds.

**L1, `FlowField.compute`** (`pnpm perf:flowfield`, 200 goals per terrain, median of 11 repeats, old and new
interleaved, three runs). At 80x80 the new compute is 2.2x to 3.1x faster per terrain and 2.55x to 2.64x on the
mean of ten terrains (`wadi_tarfan` stretched: about 830 us to about 305 us); at 48x48 it is 1.8x to 3.3x. The
lowest ratio is always random terrain with steep relief (many queued-then-improved tiles).

**L2, `addStructure` / `removeStructure` with followed fields** (`pnpm perf:recompute -- --scale=80 --live=100
--map=wadi_tarfan --spot=centre`: `wadi_tarfan` stretched to 80x80, 100 fields followed, a 2x2 in the middle,
50 runs after 3 warm-ups, two runs per arm). Medians, add / remove, in ms:

| Code | CPU time | Wall time (load average 100 to 200) |
|---|---|---|
| origin/main (heap, recompute every followed field) | 78 and 81 / 79 and 82 | 246 and 84 / 245 and 86 |
| L1 only (bucket ring, recompute every followed field) | 30 and 30 / 31 and 29 | 69 and 67 / 80 and 65 |
| L1 + L2 (repair) | 4.3 and 4.2 / 2.3 and 2.3 | 4.4 and 4.2 / 2.3 and 2.3 |

The two origin/main wall readings disagree 3x for the same code (load, not the code); CPU time does not. A
third set taken after the load fell to about 15 agrees with the CPU rows: wall 83 / 83 ms (origin/main), 29 / 31
(L1), 4.2 / 2.2 (L1 + L2), and `pnpm perf:flowfield` at that load read 2.3x to 3.2x at 80x80, mean 2.54x. The
design's gate was a median at or under 20 ms for 100 followed fields at 80x80: this reads 4.3 ms, p95 9 ms.
Other readings of the same tool: a 2x2 in the top-left corner at 80x80 (100 followed) reads 0.19 / 0.54 ms CPU
against 30 / 31 ms with L1 alone; the original 48x48 case (`beit_sahwan_outskirts`, 128 followed, corner) reads
0.26 / 0.45 ms against 13 / 13 ms with L1 alone.

**Real collapses**, `debugDestroyStructure` over every building of eight shipped 48x48 maps
(`beit_sahwan_outskirts`, `wadi_halam_basin`, `qarn_hadid`, `tel_marum`, `marj_perimeter`, `khan_rafid`,
`umm_zeitoun`, `deir_amun`; 307 collapses, 60 followed fields each, a throwaway script, load average 40 to 120):
CPU median 6.3 ms with L1 alone against 0.57 ms with L2, p95 8.9 against 3.5 to 3.8, **max 19 to 25 against
14 to 16**. A repair's cost depends on where the change falls, which a recompute's does not. A repair that
would touch more than a quarter of the map recomputes that field in full, so the worst case is one `compute`
per followed field plus the abandoned work. The slowest collapses were not isolated further: the six slowest
made 60 repair calls with 0 to 3 fallbacks and 2,000 to 11,000 tile re-derivations in total, so they are not
full recomputes, and the very first op of a process carries JIT warm-up. Read the max as unexplained, not as
improved.

---

## Infantry animation: crossfades and falls (2026-09-17)

`worktree-art-phase1-infantry` (design `2026-09-17-infantry-animation-design.md`)
made every clip change a 150 ms blend (two actions evaluated per figure for
the window), replaced the 0.04 s death swap with a supplied fall or a
0.5 s topple, and gave three crews a real walk. Same instrument and
conditions as "Backend curve" above (`backend-curve-gate.ts`, hardware GPU
confirmed — `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified
Version)` on both runs), before at the branch base and after at its head:

| checkpoint | living | render p95 before | render p95 after |
|---|---|---|---|
| 300 | 266 | 7.40 | 7.60 |

The +0.5 ms budget held with margin: crossfading two actions per figure for
150 ms, playing a supplied fall or a per-figure 0.5 s topple instead of a
one-frame pose swap, and a real walk cycle on three crews together cost
**0.20 ms** of render p95 at the 300 checkpoint (266 living, mixed roster,
`beit_sahwan_outskirts` seed `20260827`) — measured under the same moderate,
non-idle load this document's capture-conditions section already describes
for the "before" pass (`uptime` read a 1-minute load average of ~5.5 across
12 cores at capture time).

### Level-load cost: the six re-exported GLBs, Draco-mirror bytes (Ruling 13)

Six team files were re-exported on this branch to carry the new `fall`/
`fallAlt` clips or the crew walk cycles: three Meshy importers gained a
supplied fall (`meshy_soldier`, `sarim_rifles`, `yahalom_engineer`) and three
kit crews gained a real `move` gait (`atgm_cell`, `mortar_crew`,
`digger_crew`). Measured off the committed bytes — `/usr/bin/git show
4884a9d8:assets/meshes/<file>.glb | wc -c` (the branch's merge-base) against
the current working tree, one file at a time, 2026-09-17:

| file | before (B) | after (B) | delta (B) | delta (%) |
|---|---|---|---|---|
| `sarim_rifles.glb` | 1,030,396 | 1,600,992 | +570,596 | +55.4% |
| `yahalom_engineer.glb` | 608,544 | 966,648 | +358,104 | +58.8% |
| `meshy_soldier.glb` | 820,504 | 1,060,980 | +240,476 | +29.3% |
| `atgm_cell.glb` | 96,644 | 178,760 | +82,116 | +85.0% |
| `mortar_crew.glb` | 97,032 | 178,364 | +81,332 | +83.8% |
| `digger_crew.glb` | 54,180 | 96,948 | +42,768 | +78.9% |
| **total** | 2,707,300 | 4,082,692 | **+1,375,392** | **+50.8%** |

**+1,375,392 B (+1.31 MiB) on a 2.58 MiB starting set.** Most of it is the
whole-length fall clips on the three Meshy files (2.3–4.6 s at 24 fps, one
keyframe per bone across 72 bones each — Ruling 6 kept them whole rather than
trimmed, since the real fall checks are standing→prone/zero drift/last-frame
==wreck, not a duration band): `sarim_rifles` and `yahalom_engineer` alone
account for +928,700 B, 67.5% of the total delta, and both carry TWO fall
variants (`fall`/`fallAlt`) rather than one. The three kit crews' deltas are
smaller in absolute bytes but the largest in percentage (+79–85%) because
their starting files were small (54–97 KB) and a `move` gait cycle is new
keyframe data across every walking bone, not a swap of an existing clip.
Whether to trim the fall clips (an importer-side change, reversible) is an
art call for the lead — this table is the number needed to make it, not a
recommendation either way.

---

## Known limitations of this evidence

- **Not wired into CI or `pnpm test`.** Same gap `playtest.ts` and
  `golden-diff-gate.ts` both had before someone wired them in by hand — this
  is a manual `npx tsx` command, matching the existing precedent for
  browser-dependent measurement in this repo.
- **The mesh-ceiling section (`measureSkinnedInfantry`) still measures R0's
  spike GLB, not the shipped `meshy_soldier.glb`.** The billboard-vs-mesh
  section above *does* use the real shipped asset, but only up to 320 living
  units in a mixed roster — it does not find where an all-mesh-infantry
  scene's own ceiling sits for the *real* geometry. A true replacement for
  item #15 would repoint `measureSkinnedInfantry` at the shipped GLB (which
  has no bare `move`-only clip loop coded for it the way the spike does) —
  scoped out of this task, which is measurement, not a harness rewrite.
- **Vehicle FX cost is inferred, not isolated** — see that section's own
  caveat.
- **`node --version` / OS / GPU here are one Apple-Silicon laptop.** No
  Linux/Windows, no discrete-GPU, no CI-runner numbers exist for the
  render-cost half of this claim — the same gap `three-units.ts`'s own
  Node-CLI comment already names for why *that* half (sim tick cost only)
  is the one wired into an automated gate and this half is not.
- **The sim-scaling section above (`sim-scaling.ts`) is Node-only, sim-tick
  cost in isolation** — no renderer runs concurrently, matching (not
  contradicting) the renderer curve's own finding that tick cost measured
  in-process matches an in-tab measurement almost exactly once no *other*
  renderer shares the tab. It measures one synthetic roster/map/spawn
  pattern (the same one the renderer curve uses, for comparability), not
  a real mission — the largest authored mission (65 units) is nowhere near
  either curve's tested range, so nothing here has been cross-checked
  against real mission content at scale. `drawTrail`, the fourth named debt
  ("O(width × height × routes) at 5 Hz"), is a render-side cost: measured and
  removed on 28 Dec 2026, see "The tunnel spoil marks" (GH-3329).
- **Not wired into CI or `pnpm test`** either, same as the harness above —
  a manual `npx tsx` command.

---

## Lit renderer frame cost (2026-09-14)

The before/after for the lit-renderer branch (`worktree-art-uplift`, tasks
9–13: sun and shadows, fog as a post pass, the linear colour pipeline, and
ambient occlusion), and the gate that decided how ambient occlusion ships.

**Instrument:** `tools/src/perf/render-frame-cost.ts`. It drives the REAL
renderer through `window.__lions` on a sandbox the dev server is serving —
`?sandbox=beit_sahwan_outskirts&sur&civ` — at three fixed camera positions,
and reports median and p95 of `renderer.frame(1, 16)` over 240 frames after a
30-frame warm-up. It is deliberately not a unit-count curve; `three-units.ts`
above is that.

**Two numbers per view, and only one of them can reject a post pass.**
`frame()` submits GL commands and returns; it does not wait for them. So
`cpu` is scene update plus draw-call submission, and a pass that costs the
GPU milliseconds of fill can move it by nothing at all. `gpu` brackets the
same call with `gl.finish()` — frame wall time on this canvas, a lower bound
on what the display sees. The two tracked each other within 0.4 ms through
every configuration below.

**That agreement is a property of the platform, not a finding about the
scene, and an earlier draft of this section got it wrong.** The obvious
reading — "the scene is submission-bound, so `cpu` already tells you
everything" — is disproved by the control below: a change that alters *only*
fill moves `cpu` almost exactly as much as `gpu`. On ANGLE/Metal here,
`frame()` does not return before the GPU work; the driver applies
back-pressure inside submission, so `cpu` is already most of a wall-clock
frame. Read `gpu` for the accept/reject, treat `cpu` as a slightly looser
measure of the same thing, and **do not use the pair to attribute cost
between submission and fill** — that needs a GPU timer query
(`EXT_disjoint_timer_query_webgl2`), which this instrument does not use and
which is still owed.

**The positive control for `gpu`.** A `gpu` figure that just tracks `cpu` has
a dull explanation too: ask a canvas with no context for `webgl2` and the
browser hands you a fresh empty one, whose `finish()` drains nothing,
forever. Two things rule that out here. The instrument takes
`Renderer.canvas` (public API) rather than guessing at the biggest canvas in
the document, and it then **asserts the context is one it did not create** —
`stencil: true`, which is in `ThreeRenderer`'s own context attributes and is
not a WebGL default, and a non-null `CURRENT_PROGRAM`, which only a context
that has actually drawn has. Either check failing throws. And the fill
control, same scene, same camera tile and zoom, run at 4× the pixels
(`2880x1800` CSS, so a 5760×3600 drawing buffer):

| view | cpu median @1× | cpu median @4× | gpu median @1× | gpu median @4× |
|---|---|---|---|---|
| (5,22) zoom 2.5 | 11.70 | 36.00 | 11.80 | 35.90 |
| (22,24) zoom 0.5 | 10.30 | 27.60 | 10.60 | 27.50 |
| (26,22) zoom 1.6 | 11.30 | 38.90 | 11.20 | 38.80 |

Fill is being measured — by both figures.

**This is not a pure fill control, and the sentence above used to say it was
("not one draw call different"). It is wrong.** This camera's orthographic
frustum is sized from the CSS viewport — `camera.ts`, `halfWidth = vp.width /
(TILE_W · zoom · √2)` — so doubling the CSS size shows **4× the world** as
well as drawing 4× the pixels: more tiles, more units, more draw calls. The
`cpu` column rising with the `gpu` one is therefore partly real submission
work, not only evidence that the two figures track. The **zoom-0.5 row is the
closest thing to a fill-only change** in the table, because at that zoom the
48-tile map already overflows a 1440×900 frame and widening it mostly adds
empty ground — and it is also the row with the smallest 4× multiple (2.7× on
both figures, against 3.1× and 3.4× for the two closer views), which is what
that explanation predicts. What the control still establishes is the thing it
was built for: `gpu` moves substantially when the GPU is given more to do, so
it is not a dead `finish()` on an empty context.

### Capture conditions

- **Machine:** Apple M3 Pro, macOS 26.6.2, Node v25.9.0.
- **GPU:** `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified
  Version)` — the real hardware backend, via the same launch args
  `backend-curve-gate.ts` hard-codes. The script prints this string on every
  run and warns if it reads SwiftShader; a software run is not comparable to
  anything below.
- **Viewport** 1440×900 at `deviceScaleFactor: 2`, so the drawing buffer and
  every composer target are 2880×1800.
- **Dev servers were started by hand for this measurement** — `main` on 5179,
  the branch on 5178, never both at once, and each stopped afterwards.
- **Two samples of every configuration**, taken as separate browser launches
  against the same server. Both are quoted.

### BEFORE — `main` @ 8db0215 (the branch point; no lighting, no composer)

| view | cpu median | cpu p95 | gpu median | gpu p95 |
|---|---|---|---|---|
| (5,22) zoom 2.5 | 1.10 | 1.50 | 1.00 | 1.50 |
| (22,24) zoom 0.5 | 1.50 | 2.00 | 1.50 | 1.80 |
| (26,22) zoom 1.6 | 1.10 | 1.40 | 0.90 | 1.10 |

### AFTER — this branch, ambient occlusion as shipped (half resolution)

| view | cpu median | cpu p95 | gpu median | gpu p95 |
|---|---|---|---|---|
| (5,22) zoom 2.5 | 11.70 / 11.70 | 13.20 / 12.90 | 11.80 / 11.70 | 13.00 / 13.00 |
| (22,24) zoom 0.5 | 10.30 / 10.40 | 12.20 / 12.30 | 10.60 / 10.60 | 12.60 / 12.50 |
| (26,22) zoom 1.6 | 11.30 / 11.50 | 12.30 / 13.00 | 11.20 / 11.40 | 12.20 / 12.30 |

**The branch costs roughly 7.5 ms a frame more than `main` before AO is added
at all**, and that is the headline number here: the sun with its 4096 shadow
map, the composer's four passes at 2880×1800, and the fog post pass. AO is
the smaller half of the change — 2.8–3.7 ms of median across the three views,
against the AO-free baseline in the ladder below.

### One 4096 shadow map a frame was being drawn and thrown away

GTAO's G-buffer pre-pass is a full `renderer.render(scene, camera)` with an
override material, and `WebGLShadowMap.render` runs on every one of those
unless it is told otherwise — its only early returns are `enabled === false`
and `autoUpdate === false && needsUpdate === false`. So the sun's whole
shadow map was being redrawn inside the AO pass, each frame, for a pre-pass
that draws through `MeshNormalMaterial` and consumes no shadows at all.

`WorldGTAOPass.render` now saves `shadowMap.autoUpdate`, clears it around the
nested render, and restores it. **This is not the frame-level
`autoUpdate = false` that would freeze shadows under moving units** — that
was considered for this branch and ruled out, correctly. It is scoped to the
one nested render; the composer's `RenderPass` has already drawn this frame's
real shadows before the AO pass runs.

Measured, half-resolution AO, same two-sample protocol, before → after:

| view | cpu median | gpu median | saved |
|---|---|---|---|
| (5,22) zoom 2.5 | 12.40 / 12.30 → 11.70 / 11.70 | 12.50 / 12.30 → 11.80 / 11.70 | ~0.65 ms |
| (22,24) zoom 0.5 | 11.30 / 11.10 → 10.30 / 10.40 | 11.50 / 11.20 → 10.60 / 10.60 | ~0.85 ms |
| (26,22) zoom 1.6 | 12.20 / 12.10 → 11.30 / 11.50 | 12.10 / 12.10 → 11.20 / 11.40 | ~0.75 ms |

**0.7–0.9 ms a frame** — near a tenth of the lit renderer's whole frame cost,
and roughly a quarter of what ambient occlusion costs in total. Anyone adding
another pass that re-renders the scene should check the same thing.

### The ladder, and where it stopped

Every row is the acceptance view, (22,24) zoom 0.5, both samples, against the
16.7 ms frame budget.

All rows carry the shadow-map fix above, so they are comparable to each other
and to the AFTER table.

| configuration | cpu p95 | gpu p95 | verdict |
|---|---|---|---|
| branch, no AO pass | 9.00 | 9.00 | — (one sample; the AO-free baseline) |
| AO at full resolution | 15.40 | 15.40 | one sample; clears the stated gate, and takes the other two views to **20.3–21.7** |
| **AO at half resolution (shipped)** | **12.20 / 12.30** | **12.60 / 12.50** | **accepted** — 4.1 ms of margin, every view under 13.2 |
| `setAoPass(null)` | not reached | | |

Full-resolution AO clears the stated gate at the stated view and was still
rejected, because the gate names one view while the pass has to survive all
three: at zoom 2.5 and 1.6 the same build sits at 21.7 and 20.3 ms p95,
**3.6 to 5.0 ms over budget**. Half resolution costs 2.8–3.7 ms of median
across the three views instead of 6.5–12.3, and what it gives up is sharpness
in the occlusion TERM only, which a Poisson denoise has already blurred and
which the blend lays over a full-resolution frame. Ladder step (b), shipping
AO off, was never reached.

(The pre-shadow-fix readings, for the record: full resolution 16.20 / 16.40
cpu p95 at this view and 21.1–22.4 at the other two; half resolution 13.20 /
12.70. The decision was taken on those and is unchanged by the fix, which
moves both arms of it by the same ~0.8 ms.)

**Half resolution is not `createAoPass(scene, camera, w / 2, h / 2)`**, and
that was measured before it was designed around: `EffectComposer.addPass`
calls `pass.setSize(css × pixelRatio)` on every pass it takes, so the
constructor's size is overwritten before the first frame. It lives in an
overridden `setSize` (`WorldGTAOPass`).

### The G-buffer filter is free

GTAO as it first went in rendered every unit, vehicle and building **solid
black** over correct ground, because its normal pre-pass drew this scene's
outline hulls, billboards and decals too — see `isAoOccluder`, which also
says how to photograph the G-buffer again. Filtering them out both fixes the
picture and removes draw calls, while adding a scene traversal. Net, at half
resolution, zoom 0.5: cpu p95 13.20 / 12.80 unfiltered against 13.20 / 12.70
filtered. No measurable difference either way — so the correctness fix is
free, and neither the filtered nor the unfiltered figure above needs an
asterisk.

### `antialias: true` on the WebGLRenderer context: measured, and kept

With the composer in place the default framebuffer only ever receives SMAA's
quad, which makes the context-level MSAA buffer look like pure cost. It is
cost, and it is small. Acceptance view, half-resolution AO, two samples each:

| | cpu median | cpu p95 | gpu median | gpu p95 |
|---|---|---|---|---|
| `antialias: true` (shipped) | 11.30 / 11.30 | 13.20 / 12.80 | 11.50 / 11.40 | 13.00 / 12.70 |
| `antialias: false` | 10.80 / 10.80 | 12.60 / 12.10 | 10.90 / 10.80 | 12.50 / 12.70 |

**0.3–0.7 ms of p95, 0.5 ms of median.** Kept ON, because the threshold for
switching it off was 1 ms and because the renderer keeps a composer-less path
(`frame()` before `init()`, which the spikes and the nine `ThreeRenderer*`
test fakes take) where that context flag is the only antialiasing there is.

Both arms of that A/B were taken on the pre-shadow-fix build, so the rows
read ~0.8 ms high against the AFTER table — the *difference* between them,
which is the only thing the A/B is for, is unaffected.

### The 300-unit acceptance, measured (2026-09-15)

> **Superseded (see "The 300-unit figures: one table, with their conditions" at the top, rows F6 and F9).** This roster drew five mesh types and the rest as billboards. The same harness with all 20 types drawing meshes read 30.0 ms p95 at 266 living on 4 Oct.

**Spec §11's acceptance holds, and the number is 6.50–6.70 ms p95 against a
16.7 ms budget.** It had never actually been run: everything above this
subsection measures one fixed sandbox roster, and the caveat below used to say
so and stop there. This is the unit-COUNT curve, on the real `ThreeRenderer`
with the whole lit chain in it.

**Instrument:** `tools/src/perf/backend-curve-gate.ts` — the Playwright driver
for `three-units.ts`'s `measureThreeMesh`, which builds its own `Sim` and its
own `ThreeRenderer`, calls `renderer.init(host)` (so the composer, the sun's
shadow pass, GTAO's normal pre-pass, fog and SMAA are all live), loads the real
shipped mesh GLBs for the five roster types that have one, and times
`renderer.frame()` over 180 frames with the sim held still at each checkpoint.
That `render` figure is the CPU-side bracket around `frame()` with no
`gl.finish()`; on this ANGLE/Metal platform it tracks the `gl.finish()` figure
within 0.4 ms ("Two numbers per view" under the capture conditions above), so
read it as a frame time here and re-check that agreement before trusting it on
another driver.
Two things were added to that driver for this measurement and are now
permanent: it prints the unmasked GL renderer string on every run (the
capture-conditions section calls the GPU backend the largest confound in this
whole document, and until now the launch args had to be taken on trust), and
`--only=` selects one measurement function so a ladder rung can be re-read
without re-running all four.

```bash
pnpm --filter @lions/app exec vite --port 5178 --strictPort --host 127.0.0.1   # terminal 1
npx tsx tools/src/perf/backend-curve-gate.ts --port=5178 --host=127.0.0.1 \
  --only=three-mesh --out=/tmp/perf.json                                       # terminal 2
```

**Capture conditions.** Apple M3 Pro, macOS 26.6.2, Node v25.9.0. GPU string
printed by the run: `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro,
Unspecified Version)` — the real hardware backend. Playwright viewport
1280×720 at `deviceScaleFactor` 1, which is the harness's own fixed host size
and **5.6× fewer pixels than the frame-cost sections above** (1440×900 at dSF
2); the two are not comparable to each other and neither is quoted against the
other. Dev server started by hand on this worktree and stopped afterwards. Two
runs of every configuration, both quoted, as this document's own standard asks.

**AFTER — this branch (`3dd6151`), the whole lit chain, real shipped meshes**

| target | living | tick p95 | render avg | render p95 (run1 / run2) | render max |
|---|---|---|---|---|---|
| 65  | 65  | 0.30–0.40 | 3.36–3.45 | 3.20 / 3.10 | 126–131 |
| 150 | 143 | 1.00 | 3.55–3.65 | 5.90 / 5.40 | 8.1–9.0 |
| **300** | **266** | 1.80–2.00 | 4.92–4.95 | **6.70 / 6.50** | 8.7–9.0 |
| 400 | 320 | 2.70–2.90 | 5.98–6.00 | **7.80 / 7.80** | 9.2–20.3 |

**BEFORE** is the pre-lit `measureThreeMesh` table in "Backend curve" above
(2026-08-30, same machine, same instrument, same checkpoints): 1.90–2.00 p95 at
the 300 checkpoint and 2.10–2.20 at 400. So the lit renderer costs **3.4× at
300 living-266 and 3.6× at 400 living-320** on this curve — the shadow map's
re-submission of every caster plus GTAO's normal pre-pass plus four composer
passes, which is exactly the tripling the review predicted — and it still
clears the budget by **2.5×** at the GDD target. **That multiple is indicative,
not a controlled A/B**: the harness scene itself changed between the two arms
(smooth ground on 2026-09-03, the desert grove via `groveFamily: 'desert_tree'`
on 2026-09-07), and the pre-lit arm was not re-taken on this branch's scene
with the lighting off. The acceptance verdict does not rest on the multiple;
only the attribution does. **No ladder rung was taken.**
Shadow map stays 4096², infantry still cast, AO stays at half resolution.

Two readings of the table worth stating rather than leaving to be inferred.
The `render max` of 126–131 ms at the FIRST checkpoint is shader compilation,
not frame cost: it is one frame in 180, it appears at the first checkpoint
only, and it is gone by the second — the same first-draw stall the billboard
curve shows at 87–105 ms. And the curve is close to linear from 143 units up
(0.0107 ms per living unit between the 150 and 400 checkpoints), which puts the
budget crossing near **~1,150 living units** if it stays linear — worth
recording as an extrapolation and nothing more, since nothing was measured
above 320.

**One instrument was NOT re-run, deliberately.** `measureSkinnedInfantry` —
the source of the ~1,150-figure ceiling in "Unit ceiling" above — builds its
own bare `THREE.WebGLRenderer`, its own scene and its own inline skinned
material. It never constructs a `ThreeRenderer`, so it has no sun, no shadow
map, no composer and no AO pass, and this branch cannot have moved it. Re-running
it would have produced the pre-lit numbers again and proved nothing. The
instrument that answers "what does the lit chain cost per unit" is the one
above, and it is the one that was run.

### What this section does not measure

- **One machine, one GPU, one OS.** Same gap the sections above name. No
  Linux, no Windows, no discrete GPU, no CI runner.
- **Not wired into CI or `pnpm test`** — a manual `npx tsx` command against a
  dev server you start yourself, matching the precedent above.
- **`gpu` is a lower bound, not the frame time a player sees.** It excludes
  compositing and presentation, and `gl.finish()` drains a pipeline the
  browser would otherwise overlap with the next frame's CPU work.
- **Nothing here attributes cost between submission and fill**, and the one
  attempt to (the retracted "submission-bound" reading) was wrong. The
  control above shows `cpu` and `gpu` both respond to a pure fill change, so
  neither figure isolates either half. **A GPU timer query
  (`EXT_disjoint_timer_query_webgl2`) is still owed** if anyone wants to say
  where a pass's cost actually goes — which means the claim that GTAO's price
  here is its second scene render rather than its fill is also unproven. What
  *is* measured is that removing a whole shadow pass from it saved 0.7–0.9 ms
  and quartering its fill saved ~4 ms, so both halves are real.
- **The sandbox roster is not a mission roster.** `&sur&civ` on
  `beit_sahwan_outskirts` is a fixed, modest force, so the frame-cost tables
  above say nothing about unit count on their own. That gap is closed by "The
  300-unit acceptance, measured" — but note the two halves were captured at
  different viewports (1440×900 dSF 2 versus the curve harness's 1280×720 dSF
  1, 5.6× the pixels) and cannot be read against each other. Neither has been
  taken on a real mission's roster at scale; the largest authored mission is
  65 units.
- **Frame-level `shadowMap.autoUpdate = false` was not tried**, deliberately:
  units move every frame and their shadows have to follow. The fix recorded
  above is the opposite scope — the flag is cleared and restored around
  GTAO's own nested render only, and never spans a `RenderPass`.

## The ground, plan 1 (WP-A2) — 2026-09-25

What the splat control map, the macro field, the road SDF, the skirt ring and the shared decal
pool cost. Spec: `docs/superpowers/specs/2026-09-25-ground-design.md`, plan
`docs/superpowers/plans/2026-09-25-ground-plan-1.md` (Task 18).

### Capture conditions

- **One machine**: Apple M3 Pro, macOS, ANGLE Metal. Every tool printed `ANGLE (Apple, ANGLE Metal
  Renderer: Apple M3 Pro, Unspecified Version)`, so this is real hardware and not SwiftShader.
  Node v25.9.0, pnpm 11.17.0.
- **Before** is `8d525c81`: main plus the spec, and no ground code. Its first numbers were taken
  earlier the same day (`.superpowers/ground/cost-t0/README.txt`). The frame, unit-curve and boot
  numbers below were **re-taken in the same session as the after**, from a throwaway detached
  worktree, because p95 moves by more than the effect between sessions.
- **After** is `feat/ground` at `64afcf3b`.
- Each tree had its own dev server, in its own process group. Runs were **sequential and
  interleaved** (branch, main, branch, main), never concurrent.

### Draw calls and triangles: `pnpm ground:capture`

Viewport 1400x900, DPR 1, frame loop frozen, `frame(1, 0)` read through `renderer.info`. Centre of
each map, zoom 1, no fog:

| Map | Calls, before → after | Triangles, before → after | Textures |
|---|---|---|---|
| `beit_sahwan_outskirts` | 346 → 346 | 2,229,870 → 2,229,226 (−644) | 90 → 92 |
| `tel_marum` | 260 → 260 | 1,948,524 → 1,948,536 (+12) | 84 → 86 |
| `qarn_hadid` | 378 → 378 | 5,436,294 → 5,435,866 (−428) | 90 → 92 |
| `wadi_halam_basin` | 667 → 667 | 11,186,149 → 11,185,817 (−332) | 89 → 91 |

**Calls are +0 on every view of every map**: zoom 0.35, 0.5, 1, 2.5, fogged and the road
close-up. That is inside the budget (≤ +4 planned, capped at +6). Each triangle delta is the same
at every zoom of a map, and splits exactly into two parts:
- **+12** is the skirt ring (G5), per map;
- **−656 / −440 / −344** is the retired rut-dash scatter on the three maps with roads. `tel_marum`
  has no road, so its delta is 0.

The terrain itself adds no triangles.

**Decal calls are net +0 (R-11).** Hiding `decals` on an empty map moves 2 calls and 0 triangles,
against main's `scorch` at 1 call and 0 triangles. Totals are identical, so the other call is
main's retired `VehicleTrackMesh`, which drew under no named layer. With `--decals`, hiding the
layer at the centre moves 2 calls and 240–720 triangles, depending on how much of the showcase is
in frame.

**Textures +2**: control A, control B and the macro field came in, and the road image went out.

### Decals at the aftermath view, and at full pools

Measured with `.superpowers/ground/t18/probe.ts` at 1400x900, DPR 1, on `qarn_hadid&decals`
at (25,38), zoom 1:

| Condition | Calls | Triangles | Hiding `decals` moves |
|---|---|---|---|
| Showcase, fog on or off | 348 | 5,181,999 | 2 calls, 738 triangles |
| Full pools: 1024 persistent + 4096 fading, through `stampGroundDecal` | 349 | 5,214,873 | **2 calls, 26,624 triangles** |

The full-pool figure is R-10's number exactly, and inside the ≤ 27k budget. The index draw ranges
read 55,296 and 24,576, which is (1024×18 + 4096×2) × 3.

A full pool costs no measurable frame time at that view. Over 240 frames with `gl.finish()`, p95
reads:
- showcase only: 5.4 ms;
- full pools: 5.7 ms;
- full pools with decals hidden: 5.4–5.8 ms.

**The AO and shadow exclusion, proven on the real renderer.** `renderBufferDirect` was wrapped for
one frame, and the shadow map was forced to update:

| Object | Draws per frame | Passes |
|---|---|---|
| Each decal pool | **1** | main pass only |
| Ground mesh | 2 | main + GTAO; it does not cast shadows |
| Visible shadow caster (78 of them) | 3 | main + GTAO + shadow |

Both pools have `castShadow` false and no `normal` attribute, which is what `isAoOccluder` drops.

### Control and macro memory (R-21)

Read off the bound `DataTexture`s on a 48x48 map, counting the full mip chain:

| Texture | Size | Bytes with mips |
|---|---|---|
| Control A, RGBA8 | 384² | 786,424 |
| Control B, RGBA8 | 384² | 786,424 |
| Macro, R8 | 256² | 87,381 |
| **Total** | | **1,660,229 (1.58 MiB)** |

That matches R-21's "about 1.6 MiB". Without mips it would be 1.19 MiB, the spec's 1.2.
`renderer.info.memory` gives counts only, and reads +2 textures, as above.

### Frame cost at the acceptance views: `render-frame-cost.ts`

Viewport 1440x900, DPR 2, so the drawing buffer is 2880x1800. Each figure is p95 over the tool's
240 (cpu) or 120 (gpu, `gl.finish`-bracketed) frames, and is the mean of n runs per tree, with the
range in brackets.

| View | n | cpu p95, before → after | gpu p95, before → after | Δ gpu |
|---|---|---|---|---|
| beit (5,22) z2.5 | 2 | 13.35 [13.3–13.4] → 13.55 [13.5–13.6] | 13.50 [13.3–13.7] → 13.85 [13.6–14.1] | +0.35 |
| beit (22,24) z0.5 | 2 | 12.90 → 12.90 | 12.90 [12.7–13.1] → 12.80 | −0.10 |
| beit (26,22) z1.6 | 2 | 13.15 → 13.50 | 13.05 [12.9–13.2] → 13.15 [12.6–13.7] | +0.10 |
| qarn (5,22) z2.5 | 5 | 17.62 [17.3–18.0] → 17.82 [17.4–18.4] | 19.28 [19.1–19.4] → 19.28 [19.0–19.4] | +0.00 |
| qarn (22,24) z0.5 | 5 | 14.14 [13.7–14.4] → 14.32 [13.9–14.5] | 14.74 [14.5–15.3] → 14.72 [14.4–15.0] | −0.02 |
| qarn (26,22) z1.6 | 5 | 13.90 [13.5–14.2] → 14.62 [14.3–15.2] | 14.64 [14.2–15.2] → 15.40 [14.8–16.1] | **+0.76** |

**The delta budget (≤ +1.5 ms) is met on every view.** The largest move is qarn z1.6, at +0.76
gpu and +0.72 cpu. There the gpu median moved +0.30 (11.64 → 11.94), consistent with the ground
shader's extra taps. That cannot be isolated with the debug toggles: hiding `macro` or `roads`
zeroes a uniform, and the taps still run.

**The absolute ceiling (every view ≤ 14.5 ms p95) is MISSED on `qarn_hadid`, and main misses it
too:**
- **z2.5 (19.3 gpu, 17.8 cpu) is pre-existing and owned by the `decor` layer.** Hiding `decor`
  takes that view's gpu p95 from 17.2 to 13.0 on the branch, and from 16.6 to 12.7 on main
  (`.superpowers/ground/t18/layer-frame-cost.ts`, 120 frames, a noisy instrument). This is the
  ditch and boulder geometry the spec already records as the next ground cost.
- **z0.5** is just over on gpu on both trees (14.74 → 14.72) and under on cpu (14.14 → 14.32).
- **z1.6** is over on gpu on both trees (14.64 before, 15.40 after), and the branch's +0.76 takes
  its cpu p95 over the line (13.90 → 14.62).

`beit_sahwan_outskirts` is inside 14.5 on every view.

### 300-figure curve: `backend-curve-gate.ts`

Viewport 1280x720, DPR 1, `--port=5198`. Rows are "target 300, living 266":

| Backend | Render p95, before | Render p95, after | Render avg, before → after |
|---|---|---|---|
| three, real shipped meshes | 7.20 (earlier today), 7.60 (same session) | **7.50, 7.30** | 5.64 / 5.49 → 5.54 / 5.58 |
| three, billboards | 2.40, 2.60 | 2.70, 2.90 | 3.09 / 3.07 → 2.96 / 3.22 |

**`perf:units` at 300 is ≤ 7.5 ms p95 on both after runs**, so the budget is met. Main itself read
7.60 in the same session, so this line sits inside run-to-run noise on both trees. The ground adds
nothing distinguishable here.

### Boot time

Measured with `.superpowers/ground/t18/boot-probe.ts`. Conditions:
- viewport 320x200, which is Task 13's probe;
- one warm-up load, then 3 runs on beit and 2 on qarn;
- a CDP sampling profile at 100 µs. The profiler inflates JS time, so read the profiled
  milliseconds as proportions.

"Boot" is navigation start to the first animation frame with `__lions` present:

| Map | Before | After | Δ |
|---|---|---|---|
| `beit_sahwan_outskirts` | 1107 / 1113 / 1136 ms | 1206 / 1191 / 1208 ms | **+~80 ms (+7%)** |
| `qarn_hadid` | 1186 / 1176 ms | 1271 / 1232 ms | +~70 ms |

**Where it comes from: `buildControlMap`, paid once per terrain rebuild, and a boot rebuilds the
terrain 3–5 times.** `terrainDirty` fires as structure templates finish loading. That already
happened on main; plan 1 makes each rebuild heavier.

| Map | Rebuilds | `rebuildTerrain` bursts, before → after | `buildControlMap` inside each |
|---|---|---|---|
| beit | 3 | 79–94 ms → 136–159 ms | 60–68 ms |
| qarn | 5 | 87–126 ms → 131–179 ms | 49–60 ms |

Total per boot is +~180 ms on beit and +~255 ms on qarn, in profiled time.

The `ThreeRenderer` constructor grows from 11.9 to 24.5 ms. `buildMacroField` is 10.6 ms of that,
and both `DecalPool`s together are ~0.9 ms.

The rebuilds that land AFTER `__lions` show up as a hitch: the longest post-boot frame reads
- beit: 98–108 ms before, 173–178 ms after;
- qarn: 145–151 ms before, 196–202 ms after.

Task 13 read this as a ~6.05 s → ~6.35 s "first frame" (+5%) with a different probe. The +5–7% and
its cause agree. **Fixed in the fix wave (I-1), below.**

### The fix wave after the final review (2026-09-25)

Same machine (ANGLE Metal, M3 Pro), same session for every before/after pair. BEFORE is
`f5ecf82f` (the branch at the final review), served from a throwaway detached worktree on :5197;
AFTER is the fix wave's working tree on :5195. Runs were interleaved, never concurrent.

**Boot (I-1: the control map is built only when its inputs change).** `t18/boot-probe.ts`, 320x200,
one warm-up then 2 runs per server, done twice interleaved (4 runs each). Profiled milliseconds are
inclusive and inflated by the 100 µs sampler; read them as proportions.

| Map | `buildControlMap` per boot | `rebuildTerrain` per boot | Longest frame after `__lions` | `__lions` at |
|---|---|---|---|---|
| beit, before | 180–182 ms (3 builds) | 418–425 ms | 162–182 ms | 1187–1221 ms |
| beit, after | **65–66 ms (1 build)** | 304–377 ms | **96–115 ms** | 1175–1196 ms |
| qarn, before | 209–305 ms | 583–837 ms | 193–206 ms | 1237–1263 ms |
| qarn, after | **111–114 ms (2 builds)** | 486–643 ms | 188–190 ms | 1237–1247 ms |

- beit's post-boot hitch is back to main's own 98–108 ms (Task 18).
- qarn still builds twice: its second rebuild genuinely changes the draw mask. Its longest frame is
  owned by something else (main read 145–151 ms there).
- Time to `__lions` barely moves, because the first build always ran before it. What the fix
  removes is main-thread time after it: about 115 ms a boot on beit and 100–190 ms on qarn, in
  profiled time.
- A structure collapse still pays one full build. A dirty-rect rebuild (the footprint plus about
  2 tiles) is the follow-up.

**The road block skip (lead item 2).** `render-frame-cost.ts` on `?sandbox=qarn_hadid&sur`,
1440x900 at DPR 2, n = 5 interleaved per tree:

| View | cpu p95, before → after | gpu p95, before → after | gpu median |
|---|---|---|---|
| qarn (26,22) z1.6 | 14.56 [14.2–14.8] → 14.50 [14.1–14.9] | 15.36 [14.9–15.7] → **14.86** [14.4–15.3] | 12.06 → 12.06 |
| qarn (22,24) z0.5 | 14.32 → 14.06 | 14.78 → 14.46 | 12.92 → 12.84 |
| qarn (5,22) z2.5 | 18.06 → 17.80 | 19.74 → 19.88 | 11.56 → 11.50 |

The skip is pixel-identical: a golden A/B against a scratch baseline blessed from `f5ecf82f` reads
0 px / 0.0000 on `quiet`, `open-ground` and `relief`. `vehicle` reads 2 px and `aftermath` 656 px;
a HEAD-vs-HEAD control run of the same two read 0 and 519 px, which is their own unit and effect
noise. The z1.6 gpu p95 falls 0.5 ms, with the medians unchanged. That is within this instrument's
run-to-run spread, and it still sits over the 14.5 ms line. The albedo-skip rework (`textureGrad`
on the five slot taps) was not attempted.

**Decal buffers (M-1).** 16-bit indices for both pools (each holds exactly 16,384 vertices): 1.805 →
**1.652 MiB** (persistent 0.961 → 0.855, fading 0.844 → 0.797). A stamp now uploads its own slot:
640 B for a persistent decal and 160 B for a fading one. Before, it uploaded the pool's three
dynamic attributes whole, 0.625 MiB, almost every frame while vehicles moved.

**The showcase search (I-2).** `showcaseAnchor` scans every tile once, on the first terrain build,
under the sandbox `&decals` flag only: 46–63 ms in node on five maps.

## The ground, plan 2 (WP-A2) — 2026-09-28

**Status: complete. One budget miss found and accepted by the lead ("Accept the miss",
2026-09-28); density 0.75 ships.** Task 12 was split: part A produced the review captures, ran
`blast:capture`, and wrote the record with the numbers below left as placeholders; part B (this
session) re-ran `render-frame-cost` interleaved with main on a quiet machine (load average 4–8 on
12 cores, no other agent running — confirmed before starting and monitored throughout; one
self-inflicted contamination from running two measurement scripts concurrently was caught,
discarded, and re-run strictly sequentially), `perf:units`/`backend-curve-gate` at 300, folded
`ground:capture`'s `wadi_halam_basin` triangle count to exact digits, and re-ran the two
`blast:capture` subjects part A could not settle.

**Every budget passes except one: `beit_sahwan_outskirts` (22,24) z0.5, which the lead accepted.**
At n = 10, interleaved, gpu p95 rises from a 13.84 ms mean (main) to a 14.67 ms mean (branch) —
**+0.83 ms mean / +0.80 ms median, over the +0.74 ms cap**, with the two trees' distributions not
overlapping at all (main 13.5–14.1 ms across all 10 runs, branch 14.3–15.2 ms across all 10). cpu
p95 shows the same shape (+0.84 ms mean). This view was not named a pre-existing miss — main itself
sits cleanly under the 14.5 ms line here (13.7–14.2 ms) — so the branch's own 14.5–15.2 ms readings
on 6 of 10 runs are also a new miss on the absolute ceiling, not only on the delta budget.
`qarn_hadid` z1.6, the view the plan's own stop condition names explicitly, is clean: branch reads
0.86–1.07 ms **faster** than main (n = 10), resolving the straddle Task 5 and Task 0 left open. Per
the brief ("a missed budget is a stop... not traded away, no code changed"), no code was changed to
chase the miss; the shed ladder Task 5 already measured (density 1 → 0.75 → 0.5) was reported to
the lead alongside the fresh numbers this miss was measured against, and the lead's ruling was to
ship density 0.75 as measured rather than take a lower rung.

Spec: `docs/superpowers/specs/2026-09-25-ground-design.md`. Plan:
`docs/superpowers/plans/2026-09-27-ground-plan-2.md` (Task 12). Budgets it is measured against
(spec §2, §8, less what plan 1 spent): draw calls +3 planned (props × shadow/AO/main), cap +6
across both plans; p95 ≤ +0.74 ms at any acceptance view; `qarn_hadid` z1.6 (already at 14.86 ms
gpu p95, fix wave, n = 5, against the 14.5 ms ceiling) must not rise by more than +0.20 ms
(n = 5, interleaved) without a reported stop; every acceptance view ≤ 14.5 ms p95 with the two
pre-existing `qarn_hadid` misses (z2.5, z0.5) named, not hidden; `perf:units` at 300 figures
≤ 7.5 ms p95 (7.30–7.60 ms today), re-run after the scatter (Task 5) and again here.

### Draw calls and triangles: `pnpm ground:capture` (part A, real numbers — this table is not a
placeholder)

Machine: macOS 15, Apple M3 Pro, ANGLE Metal (`ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro,
Unspecified Version)`), not interleaved with a fresh main run (that comparison is part B's job;
these are HEAD's own absolute readings). Viewport 1400×900, DPR 1, frame loop frozen, `frame(1,
0)` read through `renderer.info`. Centre of each map, zoom 1, no fog, `--port=5196`:

| Map | Calls | Triangles | `props` layer (calls / triangles) |
|---|---|---|---|
| `beit_sahwan_outskirts` | 349 | 2,744,480 | −3 / −9,201 |
| `tel_marum` | 263 | 2,121,055 | −3 / −1,622 |
| `qarn_hadid` | 381 | 5,913,608 | −3 / −4,857 |
| `wadi_halam_basin` | 670 | 4,304,407 | −3 / −10,543 |

**The props batch draws exactly 3 calls on every map that has any props**, confirming the
shadow/AO/main triple the plan's budget names — hiding `props` moves calls by exactly 3 on every
one of the four maps above, none of them props-free. This is the one line of Step 1 this
implementer could measure without an interleaved main run: draw-call counts are a property of a
single capture, not a timing comparison, so no quiet-machine requirement applies to them.

`wadi_halam_basin`'s decor triangle budget (the olive, D8/D9), exact digits, this session, fresh
dev servers (no caching involved — see Task 6's own note that `ground:capture` read stale numbers
in its session): **main (b6497c12) 9,174,535 decor triangles at centre-z1 → branch (17480db0)
2,283,358 → −6,891,177 (−75.1%)**. This is Task 6's D8/D9 olive-LOD-plus-crown effect net of Task
1's density-0.75 clusters (both land in the `decor` layer). It does not match the spec's original
"about −3.4M a pass" estimate for this line — Task 6's own report already flagged that its
`ground:capture` readings that session were stale (byte-identical before/after a GLB swap that
could not physically cost the same triangles) and that the estimate "could not be confirmed this
way." This session's dev servers were started fresh for the timing work above and are not subject
to that staleness; −6.89M is this plan's first trustworthy reading of this line, roughly double the
spec's estimate but the same sign and the same order of magnitude, and consistent with Task 5's own
mid-plan reading of −6.78M at the same view (before Tasks 7–11 added sway/haze/floor changes that
do not touch triangle counts).

### `render-frame-cost` (part B — measured)

Machine: macOS 15, Apple M3 Pro, ANGLE Metal (`ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro,
Unspecified Version)`). Viewport 1440×900 CSS, DPR 2 (drawing buffer 2880×1800). Main
(`b6497c12`) on `:5195`, branch (`17480db0`) on `:5196`, both persistent dev servers started this
session and interleaved run-by-run (never two measurement scripts running concurrently — one
self-inflicted concurrent-load contamination was caught mid-session via `uptime`/`ps`, discarded,
and every number below is from the clean, strictly-sequential re-run). n = 10 per view per tree
(one discarded warm-up run per tree, then 2×5 interleaved rounds; the first 5 already sat close
enough to the ±0.3 ms repeat line — see global-constraints' own convention — to justify a second
round rather than reporting on 5). Acceptance views: `?sandbox=beit_sahwan_outskirts&sur&civ` and
`?sandbox=qarn_hadid&sur`, the same rosters Task 0 and Task 5 used. Raw logs:
`.superpowers/ground2/cost-t12/*.log`.

| View | cpu p95 mean, main → branch (range) | gpu p95 mean, main → branch (range) | Δ gpu (mean/median) | Budget | Verdict |
|---|---|---|---|---|---|
| beit (5,22) z2.5 | 14.01 → 14.39 (13.8–14.6 → 14.1–14.6) | 14.04 → 14.33 (13.8–14.4 → 14.0–14.7) | +0.29 / +0.30 | ≤ +0.74 ms, ≤ 14.5 ms | PASS (branch mean under 14.5; 1 of 10 runs touches 14.7) |
| **beit (22,24) z0.5** | **13.88 → 14.72** (13.7–14.2 → 14.3–15.1) | **13.84 → 14.67** (13.5–14.1 → 14.3–15.2) | **+0.83 / +0.80** | ≤ +0.74 ms, ≤ 14.5 ms | **MISS, ACCEPTED by the lead — both the delta cap and the absolute ceiling miss; distributions do not overlap; density 0.75 ships** |
| beit (26,22) z1.6 | 13.23 → 13.44 (13.0–13.4 → 13.3–13.6) | 13.05 → 13.27 (12.8–13.3 → 13.1–13.6) | +0.22 / +0.20 | ≤ +0.74 ms, ≤ 14.5 ms | PASS |
| qarn (5,22) z2.5 | 18.10 → 15.74 (17.7–19.1 → 15.5–16.0) | 20.29 → 20.86 (19.6–22.0 → 19.6–22.0) | +0.57 / +0.55 | pre-existing miss, named | PASS on delta; pre-existing miss unchanged |
| qarn (22,24) z0.5 | 15.24 → 15.97 (14.6–16.1 → 15.4–16.8) | 15.44 → 16.06 (14.9–16.1 → 15.7–16.5) | +0.62 / +0.60 | pre-existing miss, named | PASS on delta; pre-existing miss unchanged |
| qarn (26,22) z1.6 | 14.09 → 14.11 (13.8–15.5 → 13.8–14.5) | 15.38 → 14.31 (14.4–16.3 → 14.1–15.0) | **−1.07 / −0.90** | ≤ before-mean + 0.20 ms | **PASS — branch is faster than main.** Resolves the Task 0/Task 5 straddle: on a clean, quiet, interleaved n = 10 read, this view is not a regression. |

**One budget misses: `beit_sahwan_outskirts` (22,24) z0.5 — accepted by the lead.** cpu p95 shows
the identical shape (+0.84 ms mean), so this is not a gpu-only artefact. The 10-sample main and
branch distributions do not overlap at all (main max 14.1/14.2, branch min 14.3), so this is not
run-to-run noise at this sample size — a repeat is not expected to change the verdict, unlike the
`qarn` views that sat within 0.3 ms of a line. Per the brief, no code was changed to chase it; Task
5's shed ladder (reproduced below) was reported to the lead as the available lower rungs, and the
lead's ruling ("Accept the miss", 2026-09-28) is to ship density 0.75 as measured.

**Task 5's shed ladder** (`.superpowers/sdd/2026-09-27-ground-plan-2/task-5-report.md`, gpu p95
delta over main, n = 5 each, cumulative rungs — the density=0.75 rung is what HEAD ships today and
is the row this session's own n=10 re-measure updates):

| Rung | beit z2.5 | beit z0.5 | beit z1.6 | qarn z2.5 | qarn z0.5 | qarn z1.6 | calls at beit z1 | tris at beit z1 |
|---|---|---|---|---|---|---|---|---|
| HEAD-equivalent, density 1 | +0.26 | +1.18 | +0.00 | −0.26 | +0.18 | −1.30 | 349 | 2,875,588 |
| **1a density 0.75 (shipped)** | +0.22 | +0.72 (Task 5, n=5) / **+0.83 (this session, n=10)** | +0.36 | +0.58 | +0.76 | −0.28 | 349 | 2,744,480 |
| 1b density 0.5 | +0.16 | +0.38 | −0.02 | −0.14 | +0.38 | +0.32 | 349 | 2,647,428 |
| 2 + sand no-cast | +0.08 | +0.28 | −0.04 | +0.66 | +0.24 | −0.30 | 348 | 2,609,115 |
| 3 + PROP_CAP 75 | −0.14 | +0.36 | +0.16 | +0.00 | +0.46 | −0.20 | 348 | 2,609,115 |

Rung 1b (density 0.5) is the next rung that reads clean on every one of Task 5's own n=5 samples
(+0.38 at beit z0.5); this session did not re-measure it, per "do not trade anything away." The
lead's ruling ("Accept the miss") means it is not taken: density 0.75 ships as measured.

### `perf:units` / `backend-curve-gate` at 300 figures (part B — measured)

Same machine as above. `--only=three-mesh`, target=300 (settles at living=266 on both trees, same
as every prior session — this harness's roster count does not depend on the branch). n = 3 per
tree, sequential (this harness boots its own page navigation per run and is not meant to be
interleaved mid-run the way `render-frame-cost` is). Raw logs: `.superpowers/ground2/cost-t12/units-{main,branch}-{1,2,3}.log`.

| Tree | render p95 (3 runs) | mean |
|---|---|---|
| main (`b6497c12`) | 7.60, 7.20, 8.00 | 7.60 |
| branch (`17480db0`) | 6.60, 7.30, 6.80 | **6.90** |

**PASS, branch mean 6.90 ms ≤ 7.5 ms budget**, and reads slightly better than main's own mean
(7.60 ms, itself already brushing the 7.5 ms line — a pre-existing condition, not this plan's). As
Task 5 already noted, this harness loads no decor or prop meshes, so it cannot see this plan's
density or props changes at all; the two trees' numbers differing only by ordinary run-to-run noise
is the expected result, not a null test.

### Review captures (part A)

Full list and method in `.superpowers/sdd/2026-09-27-ground-plan-2/task-12a-report.md`. Summary:
`ground:capture` before (`.superpowers/ground2/cost-t0/`) vs after
(`.superpowers/ground2/t12-review/`) at zoom 0.35/0.5/1/2.5 plus fogged and road close-ups, for
`beit_sahwan_outskirts`, `qarn_hadid`, `tel_marum`, `wadi_halam_basin`; one before|after composite
per map at zoom 1 (`.superpowers/ground2/t12-review/composites/`); a close-up of each of the seven
prop kinds in place, at the exact tile the real placer put one on a shipped map
(`.superpowers/ground2/t12-review/props-closeup/`); Task 10's dawn/day/dusk set
(`.superpowers/ground2/tod/`, unchanged, produced earlier).

### `blast:capture` (part A + part B — now a clean pass)

Part A (`--port=5199 --label=after`): every floor the run was able to measure passed
(`blast-light`/`decals` on `mbt_lavi`, `apc_eitan`, `mortar_team`, `scorch_qarn_shoulder`,
`blast_in_firefight`, `blast_nomesh` — several by a wide margin, e.g. `blast_nomesh`'s
`blast-light` at 76,514 px). Two of the tool's eight subjects (`tel_marum||scorch_tel_ridge`,
`beit_sahwan_outskirts||shake_probe`) hit the settle harness's own 30-second ceiling without
reaching 5 steady frames and were skipped rather than measured, the concurrent-machine-load
confound named throughout this section.

**Part B (this session, quiet machine): `--port=5199 --label=after --only=scorch_tel_ridge,shake_probe`.
Both settle cleanly and both pass every floor:**

| Subject | Settle | `blast-light` | `decals` |
|---|---|---|---|
| `scorch_tel_ridge` (`tel_marum\|\|`) | 5 frames ≤ 150 ms after 3,093 ms / 9 frames | 49,017 px / 11.5026 — PASS | 0 px / 0.4611 — PASS |
| `shake_probe` (`beit_sahwan_outskirts\|\|shake_probe`) | 5 frames ≤ 150 ms after 7,893 ms / 14 frames | 10,716 px / 4.4540 — PASS | 7,599 px / 1.7880 — PASS |

All 8 subjects now measured, all floors clear. `.superpowers/art-captures/blast/after/` carries
219 frames (the original 6-subject run's 190 plus this retry's 29); index at
`.superpowers/art-captures/blast/after/sheet.md`. Full part-A numbers:
`.superpowers/sdd/2026-09-27-ground-plan-2/task-12a-report.md`; this retry's raw log:
`.superpowers/ground2/cost-t12/blast-retry.log`.

---

## Selection ring (A4, GH-186, 2026-09-29)

The selection ring is a conformed ground mesh (`units/selection-ring.ts`), rewritten every frame in `updateOverlays`.

**What it costs.** Nearly all of the cost is the ground height samples behind each ring's grid (`writeDecalGrid` plus its sag lattice). The grid comes in three tiers, all in one draw call, with the numbers in `readability.ts`:

| Tier | Grid | Rings | Why |
|---|---|---|---|
| Small | 4×4 | up to 0.72 tile | never buried |
| Large | 6×6 | 0.72–1.28 tile | Lavi, Grad, jeep, the Peten's circle |
| XL | 7×7 | over 1.28 tile | the four ellipses grown to hold their hull corners: Namer, Kipod, Eitan and D9; on 6×6 the Namer was buried by up to 0.027 wu |

On relief the height samples are bicubic, which makes them several times dearer than on flat ground.

**The cache.** A per-slot position cache (`RING_CACHE`) skips the samples for any ring whose unit has not moved more than 0.05 tile, or turned more than 2°, since its last build. So a STATIONARY selection costs almost nothing, and a MOVING one pays in full.

**The lead accepted the moving cost on relief on 29 Sep ("Cache + accept").**

### Capture conditions

- **Machine and browser:** Apple M3 Pro, macOS; Playwright headless Chromium with `--use-angle=metal` (hardware GPU: "ANGLE Metal Renderer: Apple M3 Pro"); 1440×900 CSS at device scale 2, which gives a 2880×1800 buffer.
- **Dev server:** the worktree's own vite on :5226.
- **Load:** checked with `uptime` before the runs, and runs started once the 1-minute load was under 5. It read 4.95 at the start (7:13) and 6.47 at the end (7:19). The machine was NOT idle: a VM service ran at about 40% CPU and a stuck System Settings process at 100%. The runs were sequential, never in parallel.
- **Scenes:** `?sandbox=beit_sahwan_outskirts&sur&civ` (flat) and `?sandbox=tel_marum` (relief).
- **The isolated batch.** The renderer's own `SelectionRingBatch` and ground sampler, with 100 rings: 70 circles at 0.56 tile and 30 Namer ellipses at 1.61 × 1.03 (7×7), over 2000 frames. "Moving" shifts every ring 0.085 tile and turns it about 3° per frame, over both cache limits. "Stationary" holds every ring still.
- **The overlay pass.** Each sandbox fields 14 side-0 units, all selected through `__lions.sel`, and a page-side wrapper on `SelectionRingBatch.push` pushes each unit's ring 7 times at offsets. That gives 98 real rings, drawn in the real frame. "Moving" shifts them 0.07 tile per frame.
- **Harness:** `.superpowers/sdd/2026-09-28-a4-readability/t5-visual/bench.mjs` and `perf100.mjs` (git-ignored scratch). The committed `tools/src/perf/render-frame-cost.ts --select-all` gives the 14-unit selection and the draw-call count.
- **Resolution:** `performance.now` resolution is 0.1 ms.

### Results

**The ring batch in isolation**, 100 rings, 2 runs, ms per frame.

| Map | Stationary | Moving |
|---|---|---|
| outskirts (flat) | 0.013 | 0.194 |
| tel_marum (relief) | 0.013 | 0.91 |

**The grid-size split**: the same 100 placements all written at one grid size, ms per frame.

| Map | 4×4 | 6×6 | 7×7 |
|---|---|---|---|
| outskirts | 0.11 | 0.27 | 0.38 |
| tel_marum | 0.50 | 1.30 | 1.85 |

A 7×7 ring costs about 1.4× a 6×6 one. Only the four XL types pay it.

**`updateOverlays` alone, 98 rings, 2 runs per arm, three views, ms (median / p95).** It contains everything a selection draws, including 14 HP bars and range envelopes.

| Map | No selection | Stationary | Moving |
|---|---|---|---|
| outskirts | 0.0 / 0.1 | 0.2 / 0.3 | 0.4 / 0.5 |
| tel_marum | 0.0 / 0.1 | 0.2 / 0.3 | 1.3 / 1.4 |

The stationary figure matches what was measured in fix round 1 for 14 selected units with UNCACHED rings (0.2 / 0.3 ms: 14 HP bars, range envelopes and 14 rings rebuilt every frame). So 98 cached rings cost no more at this 0.1 ms resolution than 14 uncached ones. The pre-A4 cost of the same selection (no ground ring) was not measured.

**Draw calls.** A selection adds exactly **+1** in every view on both maps: 340→341, 381→382 and 534→535 on the outskirts; 117→118, 133→134 and 296→297 on tel_marum.

**Whole-frame p95 (`frame()` wall time with `gl.finish`)** did not separate the arms from noise in fix round 1. Deltas ran from −0.4 to +0.6 ms run to run, and tel_marum's zoom-2.5 view has 19 ms p95 spikes in every arm. Read the rows above instead.

### Reading

- **Budget (spec §5):** ≤ 0.25 ms added at 100 rings.
  - It is met on flat ground, moving or not (0.19 ms).
  - It is met on relief while the selection is stationary.
- **Moving on relief** costs about 0.9 ms at 100 rings, up from 0.8 before the 7×7 tier. The lead accepted the moving relief cost on 29 Sep, and fix round 2's tier was ruled with it.
- **Next step, should it matter later:** the lift lattice is already coarse (2, not 4). What would help next is caching `decalGroundY` per tile corner, or sampling the ground mesh's own vertices instead of the bicubic.

---

## Retiring the sprite sheets (WP-A3.3, 2026-10-04)

The Pixi backend, the `&nomesh` billboard path and the 43 sheets under
`assets/sprites/` were deleted on `feat/retire-pixi` (GH-189). On the default
path the sheets were no longer drawn by anything a player could see -- every
unit already drew a mesh -- but a mission still FETCHED some after its first
frame: each fielded mesh vehicle's sheet (for a sprite wreck no shipped vehicle
reached any more, since all 18 vehicle GLBs carry a `wreck` clip) and, on a
`resources` mission, every deferred KDF buildable's sheet (a billboard
placeholder until its GLB landed). This measures what that cost.

**Conditions.** `pnpm perf:load -- --mission=<id> --serve=preview --runs=3
--tail=5000`, a production build served by `vite preview` from `dist/`,
headless Chromium with the HTTP cache and the service worker bypassed (a cold
first visit), unthrottled localhost, ANGLE/Metal on an M3 Pro (the harness
prints the renderer). `--tail=5000` keeps counting five seconds past
first-frame -- without it the harness stops at first-frame and every one of
these sheet requests is invisible, which is why it was added. Before: base
`f818eb7b`. After: the branch head. The harness itself had to be fixed first:
it waited for "N / N sheets" and a mesh-only boot reads "meshes only", so on
`main` every run timed out at 180 s without clicking Deploy.

| mission | requests before | requests after | MiB before | MiB after | sheet requests / MiB before | first-frame ms before | after |
|---|---|---|---|---|---|---|---|
| `beit_sahwan_1_recon` | 465 ×3 | 116 ×3 | 29.91 ×3 | 24.08-24.09 | 346 / 5.82 | 2166 / 1397 / 1214 | 1781 / 1472 / 1305 |
| `tel_marum_2_foothold` | 1163 ×3 | 151 ×3 | 42.64 ×3 | 27.29 ×3 | 1009 / 15.33 | 1542 / 1177 / 1198 | 1455 / 1181 / 1316 |
| `wadi_halam_2_laager` | 1300 / 732 / 884 | 172 ×3 | 52.10 / 43.34 / 45.83 | 34.68 ×3 | 1125 / 557 / 709 -- 17.41 / 8.65 / 11.14 | 2002 / 1394 / 1694 | 1619 / 1406 / 1486 |

Reading it:

- **Sheet requests go to zero on every run**, and nothing else moved: meshes are
  57 / 61 / 68 requests and 20.27 / 20.26 / 30.78 MiB before and after.
- **The saving is 5.8 / 15.4 / 11.2-17.4 MiB and 349 / 1,012 / 560-1,128
  requests per mission load.** `wadi_halam_2_laager`'s before-numbers vary
  because its sheets were still loading when the five-second tail closed; the
  run with the longest tail-end read 17.41 MiB of sheets, so the real figure is
  at least that.
- **Time to first frame did not change**, and should not have: every sheet in
  question loaded AFTER the first frame. What the player got back is bandwidth
  and request count in the first seconds of play, not a faster deploy.
- `dist/` went from **195,364 KiB to 120,896 KiB** (-74,468 KiB, -38%): the
  sheets (72 MiB) plus the ten Pixi chunks (592.1 kB raw). The tracked
  `assets/` tree went from 154.2 MiB to 90.4 MiB. Clone size does not shrink
  -- history keeps the PNGs, and rewriting it is not a goal (the plan's risk
  12).

The deferred-buildable option the plan left to the lead (load every buildable
GLB before deploy) was NOT taken: the lead's ruling was to keep them invisible
until their GLB lands, with a "deploying" chip on the dock tile. So
time-to-deploy is unchanged by this work, and the cost of the alternative was
not measured.

**The all-mesh backend curve** (**the current legacy-path curve in this file**, row F9 of the table at the top; `backend-curve-gate.ts --only=three-mesh`, same
machine, ANGLE/Metal): with every one of the 20 roster types drawing its real
GLB -- where the old "three, meshes" curve swapped a quarter of the roster over
a billboard majority -- render p95 is 10.8 / 17.8 / 30.0 / 39.7 ms at 65 / 143
/ 266 / 320 living units (tick p95 0.30 / 1.20 / 2.20 / 3.40 ms). That is a new
number, not a regression: it is the shipped default since the mesh flip, now
measured for the first time.

## Kitted vehicles (GH-238 plan 3, 2026-10-07)

What bolting a bought kit onto the eight KDF vehicles costs. Spec
`docs/superpowers/specs/2026-10-06-kitted-vehicles.md`, plan
`docs/superpowers/plans/2026-10-07-kitted-vehicles.md` (Task 10). The design
claim is **+0 draw calls**: `applyVehicleKit` merges the bought parts into their
host node's geometry at load, so a kitted hull submits exactly as often as a bare
one.

### Capture conditions

- **One machine**: Apple M3 Pro, macOS, ANGLE Metal (`ANGLE (Apple, ANGLE Metal
  Renderer: Apple M3 Pro, Unspecified Version)`, printed by the tool), real
  hardware and not SwiftShader.
- **Draw calls and triangles**: `tools/src/perf/kit-drawcalls.ts`, run on the
  final art at the tip of the branch (all eight GLBs, as shipped in
  `assets/meshes/vehicles/`, Draco). Twenty clones of one vehicle through the
  SHIPPED `buildVehicleMeshTemplate`, three passes (shadow, main, and the GTAO
  pre-pass's override material), `renderer.info` reset **by hand** around each:
  three r170 resets it after the shadow pass, so the default reading is short
  (with `autoReset` left on, the harness read Lavi 8 and D9 4 and exited 1, which
  is how it was falsified).
- **Sizes** are `wc -c` of the tracked files at the branch tip against
  `origin/main`.

### Draw calls: +0 at every tier

| Vehicle | Submissions/vehicle, tiers 0 | tiers 3 | Live meshes carrying kit at tiers 3 |
|---|---|---|---|
| `mbt_lavi` | 12 | 12 | 3 (`hull_hull`, `turret_hull`, `turret_metal`) |
| `ifv_namer` | 12 | 12 | 2 |
| `apc_eitan` | 12 | 12 | 2 |
| `apc_kipod` | 12 | 12 | 2 |
| `jeep_shoded` | 12 | 12 | 2 |
| `scout_shachaf` | 12 | 12 | 2 |
| `dozer_d9` | 6 | 6 | 1 |
| `heli_peten` | 12 | 12 | 3 |

12 is 4 live meshes x 3 passes; the D9 has 2 meshes, so 6. The harness exits 1 on
any other reading, and on a tiers > 0 reading in which no mesh carries kit (which
would be the bare hull read twice and prove nothing about the merge): run on the
kit-less art of the time it failed, "tiers=3 but no mesh carries kit", where it
had printed PASS.

### Triangles: what the kit adds

Kit triangles at maximum kit (every track at tier 3), and the triangles one
vehicle submits across the shadow and main passes (the kit is in both, so it
counts twice; the AO pre-pass is not in these totals):

| Vehicle | Kit triangles (budget) | shadow + main, tiers 0 | tiers 3 |
|---|---|---|---|
| `mbt_lavi` | 4,740 (4,880; cap 5,000) | 16,692 | 26,172 |
| `ifv_namer` | 3,282 (3,580) | 15,620 | 22,184 |
| `apc_eitan` | 3,266 (3,850) | 15,922 | 22,454 |
| `apc_kipod` | 3,222 (3,590) | 16,104 | 22,548 |
| `jeep_shoded` | 2,264 (2,560) | 87,870 | 92,398 |
| `dozer_d9` | 2,758 (3,360) | 15,802 | 21,318 |
| `scout_shachaf` | 1,906 (2,340) | 10,152 | 13,964 |
| `heli_peten` | 1,434 (1,680) | 82,062 | 84,930 |

Each tiers-3 figure is the tiers-0 figure plus twice the kit triangles. The kit
is a share of what the vehicle already costs, not a new order of magnitude: the
Lavi's grows by 57% (it was a 16,692-triangle model), the jeep's by 5% and the
Peten's by 3.5% (both ship an 80,000-triangle Meshy hull). A mission fields the
tier the player bought, so a bare brigade pays nothing per frame: tiers 0 is the
shipped template, the same geometry objects.

### Encoded size

| Vehicle | `art/meshes/vehicles` | `assets/meshes/vehicles` (Draco) |
|---|---|---|
| `mbt_lavi` | +223,036 B (2,831,440 -> 3,054,476) | +29,584 B, 28.9 KiB (2,487,272 -> 2,516,856) |
| `ifv_namer` | +162,852 B | +21,172 B, 20.7 KiB |
| `apc_eitan` | +170,984 B | +21,548 B, 21.0 KiB |
| `apc_kipod` | +166,524 B | +20,252 B, 19.8 KiB |
| `jeep_shoded` | +105,904 B | +18,268 B, 17.8 KiB |
| `scout_shachaf` | +98,408 B | +16,600 B, 16.2 KiB |
| `dozer_d9` | +142,440 B | +14,408 B, 14.1 KiB |
| `heli_peten` | +67,884 B | +15,612 B, 15.2 KiB |
| **All eight** | **+1,138,032 B (1,111.4 KiB)** | **+157,444 B (153.8 KiB)** |

What a player downloads is the second column: the Draco twin, **+153.8 KiB for all
eight**. The kit is loaded with its vehicle whether or not any of it is bought,
because the merge happens in the browser and the player's tiers can change
between missions. The `art/parts/kit/*.glb` sources (66-217 KiB each, 1.1 MiB for
eight) are build intermediates and are not shipped to the player.

### What was NOT measured

- **The merge itself.** `applyVehicleKit` runs once per vehicle type at template
  build, `mergeGeometries` over the host and its kept parts, and the old
  geometries are disposed. No wall-clock number was taken for it, and no
  frame-cost or boot-time reading was taken with kit bought. The triangle table
  above is the only per-frame evidence.
- **A kitted force at scale.** `backend-curve-gate.ts` was not re-run for this
  work.

### `validate:meshes` gate time

The gate now renders, per kitted vehicle, a maximum-kit render and the twelve
(nine for the D9) variant masks, 101 kit renders in all, and reads the kit
nodes from the bytes. Same machine, wall clock, `pnpm validate:meshes`:

| Reading | Time | Conditions |
|---|---|---|
| before the kit renders | 62.2 s | back to back with the next row, quiet |
| after Task 6 (variants through Workbench) | 69.0 s | back to back, quiet |
| the same, noisy | 112.9 s | load average 21-25 from other work |
| after the review round (masks through the shipped render's own Cycles, 64 samples, so they compare like with like) | 154.9-174.5 s | load average 8-29 |

The eight kitted vehicles alone, at load 15: Workbench 17.1 s, Cycles at 1 sample
17.2 s, **Cycles at 64 samples 64.5 s**. So the Cycles switch is worth about 47 s
of the gate on that machine, bought so the variant masks use the rasteriser every
other mask in the gate was made by (the largest change on any variant against
another unit was 0.0153 IoU with Workbench, 0.0070 at one sample). **There is no
quiet-machine reading of the final gate**: the 154.9-174.5 s range was taken
under load, and the 62-69 s before it is the figure to compare against only
loosely. CI's `gates` job runs it headless on ubuntu with no GPU; its time was
not measured. `export_vehicle_kit.py` over all eight takes about 64-70 s
(63.8 s before the stricter clash check, 69.5 s after).

## Memory (GH-469, 2026-10-08)

The lead: *"I think the game uses a lot of memory on users' computers."* It
does. On the heaviest missions a tab holds **about 3.0-3.2 GB** across
Chromium's processes on a Mac (2.76-2.93 GB under CI's SwiftShader), of which
the game's own JavaScript is **only 119-129 MiB**. The rest is pictures:
**~1 GB of decoded GLB textures in the renderer process, ~0.9 GB of GPU
allocations**, and the GPU process's own overhead on top. Leaving a mission
gives every JS and GL byte back -- after two fixes this work found -- but not
every process byte. Nothing has been optimised yet; the ranked list at the end
is for the lead to pick from.

### The instrument: `pnpm perf:memory`

`tools/src/perf/memory.ts`. ONE browser, ONE page, ONE JS realm: the menu, the
campaign board, the menu again, then each mission booted SOFTLY (an anchor
click the shell's `interceptLinks` turns into a router navigation), played for
120 s of sim time through `__lions.step` in 30 s slices, left through the HUD's
leave button and confirm, and followed back to the menu softly. A hard
`page.goto` between missions would hand every reading a fresh heap and make
the leak check unable to fail.

At every checkpoint, after `Runtime.discardConsoleEntries` and two
`HeapProfiler.collectGarbage`s:

| reading | source | what it is |
|---|---|---|
| **JS** | CDP `Runtime.getHeapUsage` | V8's used heap **plus `backingStorageSize`** -- the ArrayBuffer backing stores, which `JSHeapUsedSize` / `performance.memory` do NOT include. Every geometry array, Draco-decoded buffer and sim component lives there; at a mission it is two thirds of the JS total. |
| **GPU** | a GL-call ledger (`memory-ledger.ts`, an `addInitScript`) | every byte the page ASKS WebGL for -- `texImage2D`/`texStorage2D`/`texImage3D`/compressed textures with their mip chains, `bufferData`, renderbuffer storage x samples -- per context, live contexts only, plus an ESTIMATE of each default framebuffer. Logical bytes, not driver bytes, so it reads the same on every machine (Metal and SwiftShader agree to 0.1 MiB). `renderer.info.memory` is two counts and sees one renderer; the ledger sees the menu's scene host and the board too. |
| **process** | CDP `SystemInfo.getProcessInfo` pids | every Chromium process: `phys_footprint` on macOS (`footprint`, Activity Monitor's Memory column, which counts Metal allocations in the GPU process), PSS on Linux (`/proc/<pid>/smaps_rollup`). |
| **bitmaps** | the ledger wraps `createImageBitmap` | every decoded ImageBitmap still reachable, uploaded or not, at 4 B/px |
| DOM | `Memory.getDOMCounters` | nodes, JS event listeners -- the leak tell |
| attribution | `ThreeRenderer.debugMemoryInventory()` (new, debug-only, not on `api.ts`) | scene and mesh-template bytes by owner, each geometry and texture `Source` counted once |

`performance.measureUserAgentSpecificMemory()` is **not available**: it needs
a cross-origin-isolated page (COOP + COEP), which neither the dev server nor
the Worker sends. The reading says so rather than going missing.

Flags: `--missions=a,b`, `--play-s`, `--slice-s`, `--viewport=WxH`, `--dpr`,
`--serve=dev|preview`, `--gpu=metal|swiftshader`, `--port`, `--out`, `--gate`.
Exit codes: **0** report or every budget met, **1 over budget** (or a leak
check failed), **2 the instrument failed** (bad argument, a boot that never
finished, a readback that came back empty), **3** `--gate` with no budget for
this capture environment.

**Which missions.** (Since GH-3173, 24 Dec 2026, the walk is followed by a page of its own for `beit_sahwan_3_clearance`, the most any of the 49
missions puts on the graphics card. It is read twice, for the card alone: `start`, as it opens, and `late`, once every unit type the
mission loads and both fire-support aircraft have been in view and one building of every type has been seen close up and has fallen
(`memory-late.ts`). Both are held to the mission's GPU ceiling. A page of its own because the browser's total grows by about 100 MiB a
mission played in one tab, whichever it is, and the ceilings were measured over three. `--late` reads any missions so; the table of
all 49 is in `docs/notes/gh3173-graphics-memory/`.) All 27 missions are played on 48x48 maps, so map size separates nothing. The
default three are the top three of 27 by the GLB payload their roster,
structures and decor plan (`meshPlanFor`): `qarn_hadid_3_clearance` 26.0 MiB on
disk / 58 GLBs / 33 placed units, `umm_zeitoun_4_clearance` 24.5 / 59 / 39,
`khan_rafid_3_clearance` 24.4 / 52 / 41 (the most unit types, 19).
`beit_sahwan_3_clearance` ties the second on bytes (24.5) with fewer units;
`beit_sahwan_breach` fields the most units (53) on a light payload (17.0) --
GPU memory follows textures, not unit count, below.

### Readings

**Conditions, local:** M3 Pro, ANGLE/Metal (hardware, read back from
`WEBGL_debug_renderer_info`), headless Chromium, 1400x900 @1x, dev server,
machine shared with other sessions, **n=4** walks (three with 10 s play slices,
one with 30 s; every checkpoint of the fourth within 1% of the first three's range).
MiB throughout.

| checkpoint | JS heap | + ArrayBuffers | = JS | GPU ledger | process total | renderer proc | GPU proc | DOM nodes |
|---|---|---|---|---|---|---|---|---|
| menu | 20.9-21.3 | 33.7 | 54.6-55.1 | 522.1 | 1,434-1,474 | 424-440 | 929-953 | 230 |
| board | 17.7 | 14.2 | 31.8 | 138.2 | 611-649 | 268-283 | 259-283 | 326 |
| menu (again, after the board) | 21.6-22.1 | 33.8 | 55.5-55.9 | 522.1 | 1,522-1,569 | 467-487 | 968-1,000 | 230 |
| mission qarn_hadid_3_clearance | 42.6-43.3 | 84.9 | 127.5-128.2 | 882.2 | 2,986-3,050 | 1,467-1,488 | 1,419-1,461 | 1,068-1,093 |
| menu after qarn_hadid_3_clearance | 25.7-26.2 | 34.5 | 60.1-60.6 | 522.1 | 1,748-1,797 | 620-637 | 1,027-1,059 | 230 |
| mission umm_zeitoun_4_clearance | 42.3-43.2 | 85.6 | 127.9-128.9 | 880.5 | 3,157-3,207 | 1,594-1,614 | 1,460-1,497 | 937-951 |
| menu after umm_zeitoun_4_clearance | 26.6-27.4 | 34.5 | 61.1-61.8 | 522.1 | 1,833-1,878 | 669-686 | 1,054-1,087 | 230 |
| mission khan_rafid_3_clearance | 42.4-43.6 | 81.7 | 124.1-125.3 | 847.3 | 3,049-3,118 | 1,483-1,506 | 1,457-1,514 | 935-962 |
| menu after khan_rafid_3_clearance | 27.5-28.1 | 34.5 | 61.9-62.6 | 522.1 | 1,893-1,935 | 675-691 | 1,112-1,139 | 230 |

**Conditions, CI:** `ubuntu-latest`, SwiftShader (software; the GPU ledger is
the same bytes, the process total is not), 1400x900 @1x, dev server, **n=4** walks on four runners (run 37826952688: the `memory` job and three temporary `memory-calibrate` runners), 30 s play slices. A fifth walk with 10 s slices (run 37820472000) read inside these ranges but for one mission process total of 2,947. **Walk time on CI: 428 / 676 / 753 / 768 s** -- one runner much faster than the other three, cause not established; with 10 s slices it was 917 s.

| checkpoint | JS | GPU ledger | process total | DOM nodes |
|---|---|---|---|---|
| menu | 54.3-54.8 | 522.1 | 1,297-1,330 | 230 |
| board | 31.9 | 138.3 | 709-751 | 326 |
| menu (again, after the board) | 54.9-55.4 | 522.1 | 1,360-1,404 | 230 |
| mission qarn_hadid_3_clearance | 122.3-122.5 | 882.2 | 2,756-2,800 | 943 |
| menu after qarn_hadid_3_clearance | 58.1-58.5 | 522.1 | 1,506-1,521 | 230 |
| mission umm_zeitoun_4_clearance | 124.4-125.2 | 880.5 | 2,901-2,927 | 937-978 |
| menu after umm_zeitoun_4_clearance | 59.0-59.2 | 522.1 | 1,549-1,576 | 230 |
| mission khan_rafid_3_clearance | 118.9-119.9 | 847.3 | 2,769-2,788 | 933-974 |
| menu after khan_rafid_3_clearance | 59.3-59.7 | 522.1 | 1,579-1,636 | 230 |

Two more conditions, n=1 each, Metal:

- **Retina** (`--viewport=1440x900 --dpr=2`, `qarn_hadid_3_clearance`): the
  menu's GPU ledger goes 522 -> **870 MiB**, the mission's 882 -> **1,215 MiB**,
  process 3.0 -> **3.5 GB**. Every full-screen target scales with
  width x height x dpr^2 (`PIXEL_RATIO_CAP` is 2); the default framebuffer
  estimate alone goes 48 -> 198 MiB. A Mac laptop is this case, not the 1x one.
- **The production build** (`pnpm build`, `--serve=preview`): JS is 18-20 MiB
  LOWER than dev at every checkpoint (menu 35.4, missions 103.9-108.3, after
  leave 41.0-42.5), the GPU ledger is identical to the byte, and the process
  total is 0.2-0.3 GB HIGHER (missions 3.33-3.51 GB; renderer +220, browser
  +60). The higher process figure was not chased; the service worker and the
  HTTP cache are the obvious suspects.

### What leaving gives back

**JS and GL, all of it -- after two fixes.** The first walk read every left
mission STILL IN THE HEAP after a forced GC: +15-25 MiB of JS, ~750 DOM nodes
and one lost-but-reachable WebGL context per mission, accumulating. A heap
snapshot after the leave traced two retainer chains, neither visible to
`pnpm ui:routes` (which checks body children, `__lions` and the frozen tick --
all of which passed):

1. **The harness.** `dismissDeployGate` (`golden-diff/capture-guard.ts`) kept
   the ElementHandle `waitForSelector` returned. An undisposed Playwright
   handle is a DevTools global handle: it kept the deploy button, its click
   listener, and through that closure the sim, renderer and runtime alive for
   the life of the realm. Disposed now. Every harness that uses it was
   measuring a heap with a battlefield in it.
2. **The game.** `Hud.destroy()` cleared neither the feed rows' 7-12 s dwell
   timers nor the commander bar's beat-fold timer. Each closes over the HUD,
   which holds the sim, the renderer and the runtime, so the last-left
   battlefield stayed reachable until its last timer fired -- a whole mission's
   JS held through the next mission's boot. Cleared in `destroy()` now, under
   the disposer contract; `hud.test.ts` pins it.

After both, over **eight** consecutive mission visits in one realm (Metal,
30 s of play each): DOM nodes return to the menu's 230 every time, listeners
to 58 (the menu's 45 + 13 registered once by the first mission's modules, flat
after), no released context stays reachable, the GPU ledger returns to 522.1
exactly, and JS plateaus at **+8 MiB** over the first menu (60-63 vs 55: the
mission chunks' code, flat from the third visit).

**The process total does NOT come back, and it is not a leak.** After one
mission it sits +0.3 GB over the first menu, after three +0.45 GB, and over
eight visits it plateaus at **1.83-1.93 GB against 1.47** -- with JS and GL
flat underneath it. The growth is in the renderer and GPU processes' own
allocators and caches (Chromium's allocator does not return freed pages
promptly; ANGLE and the shader cache keep what they built). That is why the
leak checks below read JS and GL, never the process total.

### A long sitting in one tab: the growth is the instrument (GH-3180, 25 Dec 2026)

Driven through Playwright (`--inspector=on`, the only way before GH-3071), `perf:memory`'s process total climbs by about 100 MiB with every
mission played in one tab. **A player's browser does not.** Playwright switches Chromium's network inspection on for the page, the service worker
and the Draco workers. An inspected browser keeps copies of what it downloaded, as blobs in the **browser process**, and no player runs one.

Ten missions, then the same two quiet minutes and a `critical` memory-pressure signal, both ways. Game code `dev` a7046a608, production build,
`HeadlessChrome/159.0.8154.6`, ANGLE/Metal on an M3 Pro, macOS 27.3, 1400x900 @1x, quality High, 120 s of sim a mission (tick about 2,440),
n=1 each. MiB after two forced GCs; **page** is the renderer process, **script** is V8's heap plus ArrayBuffers, **graphics** the GL ledger. The
total also holds the network, audio and (once a memory dump has run) tracing processes. **Player** means `tab-memory.ts`: a bare DevTools client
on a headless shell with a profile on disk and nothing inspecting it, not somebody's own Chrome. **Tool** is `perf:memory` through Playwright, off the record;
its quiet, pressure, disk-profile and memory-dump readings, here and below, were taken with switches that were not kept.

| menu reading | player total | browser | GPU proc | page | script | graphics | tool total | browser | GPU proc | page | script | graphics |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| first menu | 982 | 22 | 693 | 251 | 41 | 242 | 1,077 | 64 | 672 | 300 | 41 | 242 |
| first menu, after the self-check's two dumps | 1,137 | 76 | 687 | 277 | 41 | 242 | - | - | - | - | - | - |
| menu after 1 (`beit_sahwan_1_recon`) | 1,342 | 76 | 773 | 393 | 47 | 242 | 1,680 | 228 | 774 | 603 | 50 | 242 |
| menu after 2 (`khan_rafid_1_recon`) | 1,337 | 79 | 825 | 335 | 49 | 242 | 1,781 | 329 | 812 | 566 | 51 | 242 |
| menu after 3 (`umm_zeitoun_1_recon`) | 1,331 | 78 | 817 | 336 | 50 | 242 | 1,853 | 418 | 780 | 584 | 53 | 242 |
| menu after 4 (`deir_amun_1_recon`) | 1,351 | 79 | 829 | 344 | 50 | 242 | 1,989 | 515 | 796 | 606 | 53 | 242 |
| menu after 5 (`qarn_hadid_1_recon`) | 1,230 | 64 | 785 | 284 | 51 | 242 | 1,974 | 592 | 766 | 553 | 53 | 242 |
| menu after 6 (`bir_tarsha_1_recon`) | 1,225 | 64 | 776 | 290 | 51 | 242 | 2,087 | 682 | 777 | 559 | 54 | 242 |
| menu after 7 (`ein_qasab_1_recon`) | 1,227 | 61 | 799 | 273 | 51 | 242 | 2,173 | 757 | 772 | 574 | 55 | 242 |
| menu after 8 (`jurf_nadi_1_recon`) | 1,286 | 64 | 836 | 291 | 50 | 242 | 2,288 | 837 | 810 | 573 | 55 | 242 |
| menu after 9 (`qasr_liwan_1_recon`) | 1,235 | 62 | 787 | 291 | 51 | 242 | 2,386 | 923 | 830 | 566 | 56 | 242 |
| menu after 10 (`tel_marum_1_recon`) | 1,269 | 65 | 836 | 273 | 52 | 242 | 2,409 | 997 | 779 | 564 | 56 | 242 |
| 11, replay of 1 | 1,267 | 65 | 817 | 290 | 52 | 242 | - | - | - | - | - | - |
| 12, replay of 2 | 1,235 | 64 | 800 | 276 | 51 | 242 | - | - | - | - | - | - |
| two quiet minutes, then GC | 1,140 | 65 | 744 | 238 | 51 | 242 | 2,307 | 997 | 708 | 533 | 56 | 242 |
| after critical memory pressure | 1,140 | 65 | 742 | 238 | 51 | 242 | 2,260 | 997 | 706 | 533 | 56 | 242 |

- **What an evening of ten missions costs a player: nothing that keeps growing.** The menu reads 1,225-1,351 MiB after each mission and 1,140 MiB
  after two quiet minutes. Against the menu before any mission: 1,137 MiB once the tracing service is running (+132 after the tenth, +3 after the
  quiet), or 982 MiB before the self-check's dumps started it (+287 and +158 as read, about +220 and +90 without that service's 70 MiB). The
  browser process holds 61-79 MiB across the missions, and replaying two of them adds nothing.
- **The tool's extra is blob storage in the browser process.** Over three missions (a memory-infra dump at each menu) it read 61 -> 134 -> 228 ->
  305 MiB under Playwright. In the bare client it stays at 0.1 MiB, with no `Blob` alive in the page. Switching `Network.enable` on for the page
  alone gives 9 -> 41 -> 69 -> 94; for the page, the service worker and the workers 21 -> 96 -> 187 -> 261, the tool's own slope. A disk profile
  under Playwright grows the same way (browser process 91 -> 177 -> 273 -> 352), so it is not the off-the-record cache.
- **So every process total taken from a Playwright walk includes those copies**: in the browser process, which
  grows with every mission, and in the page process (564 MiB against 273 after ten missions, about as high from the first mission on). That includes the service-worker readings
  under "The CI gate". Script and graphics memory, which the leak checks judge, read about the same both ways. No ceiling is changed here;
  GH-3071 took the copies out of the gate.

```bash
pnpm build && pnpm --filter @lions/tools exec tsx src/perf/tab-memory.ts --port=<n> --quiet-s=120 --pressure --out=<file>
```

### Where it goes (attribution)

`qarn_hadid_3_clearance` at 120 s, Metal, 1400x900 @1x, n=1 (the other two
missions are within 9% on every row):

| consumer | MiB | where | notes |
|---|---|---|---|
| **Decoded GLB textures (ImageBitmaps)** | **972** (70 bitmaps) | renderer process, CPU | GLTFLoader decodes every texture of every loaded GLB. **440 MiB** (30) are the CPU copies of textures also on the GPU; **532 MiB** (40) belong to templates never drawn -- building wrecks, buildables not yet fielded -- and were never uploaded at all. Menu: 184 MiB (12). |
| **GLB textures on the GPU** | **587** (30) | GPU | almost all 2048x2048 RGBA8 at 21.3 MiB each with mips: building facades, vehicle and infantry bakes (base colour, normal, metal/rough). Menu: 245 (12). |
| **Shadow map** | **128** (80 since GH-3173) | GPU | 4096x4096: a 64 MiB colour target AND a 64 MiB depth texture. Nothing reads the colour one, so since GH-3173 it is one byte a texel, 16 MiB (`leanShadowMap`, `lighting.ts`). Same on the menu, at its own size. |
| Screen-sized targets | ~41 + 48 est. | GPU | four 1400x900 composer/AO/SMAA targets (38.5) and two half-size depth renderbuffers (2.4), plus the ESTIMATED default framebuffer (`antialias: true`, 4x MSAA) at 48. About x4 at dpr 2. |
| JS heap | 43 | JS | |
| ArrayBuffers | 85 | JS | scene geometry 43, mesh templates 19 (the same arrays are also on the GPU: buffers 31.5 MiB) |
| Ground | ~28 tex + 4.6 geo | GPU | five 1024x1024 tile JPGs at 5.3 each with mips, control maps A/B at 0.75 each, the macro field |
| Decals | 1.7 geo + 0.8 tex | GPU + JS | both pools at full size, preallocated |
| Decoded audio | 0-16 | renderer | 0 at the first mission's reading, 16.1 (53 buffers) at the second and third; 8.8 stays decoded after a leave |
| Flow-field pool | < 0.1 | JS | 0-4 fields x 11.5 KB at this point in these missions |
| **The menu's scene host** | GPU **522**, bitmaps 184, process **1.43-1.46 GB** | all | the live diorama behind the menu costs 2.3x the campaign board (GPU 138, process 0.61-0.65 GB) |

### Ranked optimisation candidates (the lead picked 1, 2 and 4 -- shipped, see "The three savings" below)

Savings are at the heaviest mission unless stated, Metal 1x; "process" is
what a player's Activity Monitor would show.

| # | candidate | saves (estimate) | risk | effort |
|---|---|---|---|---|
| 1 | **Close each texture's ImageBitmap once it is on the GPU** (`texture.image.close()` after the first upload; three keeps `texture.image` forever) | ~440 MiB process at a mission, ~185 at the menu | medium: anything that re-uploads (a `needsUpdate`, a context restore, a template cloned into a second renderer such as the garage viewer) would upload a closed bitmap | S |
| 2 | **Do not decode textures nobody draws**: load building wrecks and unfielded buildables' GLBs on first use, or close their bitmaps and re-decode on demand | ~530 MiB process | medium: a first-wreck or first-build hitch; the wreck swap is under a shroud today | M |
| 3 | **Halve GLB texture resolution in `encode:meshes`** (2048 -> 1024; the `art/` sources untouched) | GPU ~440 MiB, bitmaps ~730 MiB, menu ~185 + ~140 (not additive with 1 and 2: it shrinks what they free) | visual: a unit is 25-60 px on screen, but the garage viewer and the 600 px unit plates read the same GLBs; "models at max detail" means this is the lead's call. KTX2/Basis (GPU-compressed, keeps 2048) is the higher-effort variant with no CPU copy at all | M (L for KTX2) |
| 4 | **A lighter menu scene host** (its own quality preset: 2048 shadow, no AO/SMAA, smaller textures -- or the plate by default) | up to ~0.8 GB process at the menu (the plate; the menu reads 1.43-1.47 GB, the board 0.61-0.65) | design: the live diorama was the lead's choice | S-M |
| 5 | **Shadow map 4096 -> 2048 at `high`** | 96 MiB GPU (60 since GH-3173), menu and mission alike | visual: softer shadow edges (`medium` already does this) | XS |
| 6 | `antialias: false` on the context (the composer's SMAA already antialiases) | ~34 MiB at 1x, ~140 at dpr 2 (the ledger's framebuffer estimate) | low; costs 0.5 ms p95 to keep (see above) | XS |
| 7 | Drop geometry arrays from the JS heap after upload (`onUploadCallback`) | ~40-60 MiB JS | high: picking, bounds and cloning read those arrays | M |

Candidates 1 and 2 are invisible on screen and together are about **a third
of the process total**. 3 is the largest single lever and the only one that
needs an art decision.

### The browser's network inspector is in every figure before GH-3071 (GH-3071, 23 Dec 2026)

Playwright turns the browser's network inspector on in every page and in every service worker it drives, and the inspector keeps a
copy of every download (the GLBs, the textures, the scripts) for as long as the page lives. `pnpm perf:memory` drove the game through
Playwright, so its **process** total (every Chromium process, PSS on Linux, `phys_footprint` on a Mac) counted the measuring tool's
copies as well as the game. GH-2933 found it on a Mac: about 200 MiB in the renderer after a mission, and +63.6 MiB in the service
worker's own process (+75 MiB after a mission with the inspector on, +8 without). **On CI's production-bundle walk the effect is larger:
370 to 770 MiB** (the on-minus-off per mission read 372 to 412 after the first, 546 to 586 after the second, 737 to 768 after the third;
the table below), and it lives in the browser process as well as the renderer (the browser process alone grows about 115 MiB a mission with
the inspector on and sits flat at 46 to 48 MiB with it off).

**Every process figure in this document written before GH-3071 was read with the inspector on**: the GH-469 readings and its three
savings, the CI gate's ceilings (GH-469, GH-1818, GH-2177's ratchet, GH-2905's production-bundle ceilings and the service worker's
cost, GH-2929's 94 MiB, GH-2933), the "Memory" subsection of Defilade T4, and the numbers other sections quote from `perf:memory`.
Read each as "the game, plus the browser's own copies": about 200 MiB on a Mac's first mission (GH-2933), and 370 to 770 MiB on the
Linux runner's production walk, growing with every mission left. Only the process total moves: the JS heap
and its ArrayBuffers, the GL ledger, the decoded bitmaps and the DOM counts are logical readings the inspector does not add to, so
those figures and the desktop tab budget stand.

`perf:memory --inspector=off` (the default since GH-3071) launches Chromium itself and drives it over the DevTools protocol with
`tools/src/perf/raw-cdp.ts`, which refuses to send any `Network.*` command (`raw-cdp.test.ts` drives that refusal and watches it go
red without it). With no network agent there are no copies, in the page or in the worker. `--inspector=on` is the Playwright walk the
old figures were read with, kept for the A/B. A budget carries the inspector it was measured with, and `--gate` judges a walk only by a
budget measured the same way (`memoryBudgetFor`; a mismatch is exit 3, never a pass). `--inject-leak-mib=N` holds N MiB of canvas pixels
after the first mission is left: the process total grows and the JS heap and the GL ledger do not, which is the falsification input for
a process ceiling.

First reading, one walk each on this session's container (Linux, SwiftShader, 1400x900 @1x, `--serve=dev`, one mission,
`qarn_hadid_3_clearance`, 10 s of play; n=1, not CI, and on the dev server, so it is the size of the effect and not a number to gate by).
Process total, MiB:

| checkpoint | inspector on | inspector off | the inspector's copies |
|---|---|---|---|
| menu | 821.9 | 762.9 | 59.0 |
| board | 651.1 | 581.1 | 70.0 |
| menu again, after the board | 883.8 | 762.7 | 121.1 |
| mission, after 10 s | 1871.2 | 1652.8 | 218.4 |

The JS and the GL ledger read the same on both to within a MiB (menu 50.3 and 242.4 MiB with it off, 51.1 and 242.4 on). That rules out a
different game state; it cannot say what the difference IS, because no ledger sees the browser, renderer and network processes where it
sits. `--inject-leak-mib=200` read 1001.6 MiB at the menu after the mission against 798.0 without it: +203.6 MiB of process, JS 58.2 against 58.3,
GL 242.4 against 242.4.

**Is it the inspector, or the launcher?** The off walk differs from the Playwright walk in more than the inspector: Playwright's own launch flags,
its off-the-record browser context (in-memory cache and Cache Storage), its injected script world (JS reads +0.4 to +2.6 MiB higher and 13 more
listeners per page with it on, in every one of CI's 27 paired readings). So the A/B alone does not name the cause, and three more walks were taken
to (this container, `--serve=dev`, two missions, 10 s of play, n=1 each; `RL_RAW_DIAG` below). Process total, MiB:

| checkpoint | Playwright, inspector on | raw launcher + `Network.enable` | raw launcher, off-the-record context, no Network | raw launcher (the new walk) |
|---|---|---|---|---|
| menu | 826.2 | 824.0 | 828.4 | 762.6 |
| board | 659.3 | 656.8 | 638.2 | 584.3 |
| menu again | 885.9 | 885.1 | 821.6 | 765.9 |
| mission 1 | 1878.4 | 1841.3 | 1701.3 | 1653.3 |
| menu after leave 1 | 1101.3 | 1059.6 | 849.0 | 799.7 |
| mission 2 | 2068.5 | 2029.5 | 1782.4 | 1736.8 |
| menu after leave 2 | 1176.3 | 1132.1 | 881.8 | 824.3 |

Turning the inspector on in the raw launcher gives back Playwright's totals to within 4%, and by process type it reproduces the browser process
(89 and 125 MiB at the two missions against Playwright's 91 and 127; 48 off) and the renderer (596 and 713 against 570 and 687; 450 and 495 off).
The off-the-record context alone adds a roughly constant 46 MiB, all in the network service (77 against 31), and none of the browser or renderer
growth. So of the 352 MiB between the Playwright walk and the new walk at the second leave, 308 are the inspector and about 44 are the
context and launch flags. The new walk is on a disk profile in the default context, which is what a player's browser is; the Playwright walk was never that.

**CI's own readings, inspector on and off (PR 3079, run 51234202386, three attempts of the `memory` job, three missions each; process total, MiB).**
Both walks ran in each attempt, on the same runner and the same bundle. Largest, smallest and mean of each kind over the three attempts
(menu n=6: the first menu and the one after the board, for each attempt; board n=3; mission n=9; menu after a leave n=9; sd is the sample sd, n-1):

| kind | on: min..max (mean) | off: min..max (mean, sd) | the inspector's copies, mean |
|---|---|---|---|
| menu | 904..1057 (965) | 765.5..838.4 (795, 26) | 170 |
| board | 677..696 (684) | 537..561 (546, 13) | 138 |
| mission | 2130..2532 (2357) | 1724..1873 (1788, 47) | 569 |
| menu after a leave | 1356..1683 (1517) | 867..916 (893, 19) | 624 |

The copies are not a constant: with the inspector on, the menu after the first, second and third leave read 1368, 1509, 1659 (attempt 1) while
with it off the same three read 872, 901, 906. The game's own process total after a leave grows too, by 34 to 47 MiB from the first leave to
the third (872 to 906, 867 to 913, 871 to 907 over the three attempts), far less than the old gate's 150 MiB a leave. Its menu-after ceiling (1959)
therefore had about 1,000 MiB of room over what the game itself holds. JS and the GL ledger read the
same both ways (JS within 1 to 3 MiB, GPU to the byte), so none of their ceilings moved.

The new process ceilings are each kind's largest off reading x `MARGIN.processOff` 1.07, rounded up: menu 898 (was 1299), menu after a leave 981
(was 1959), board 601 (was 810), mission 2004 (was 3037). Only down. **Why 1.07:** leaving one attempt out and ceiling-ing from the other two's
largest reading, the unseen attempt's largest read at most 1.038 over it (menu 1.037, board 1.038, mission 1.020, menu after 1.010), so 1.07 is
1.9 times the worst run-to-run excess seen, and each ceiling sits 7% above the largest reading of its kind. **The odds, honestly:** the three
attempts share one commit, one runner image and one afternoon, so twelve leave-one-out trials say less than they seem to (none exceeded 1.07;
the rule of three puts the true chance of one at up to 25% a trial at 95% confidence, from this sample alone). Each ceiling is 4.0 to 4.6
sample standard deviations over its kind's mean, but with n=3 to 9 the plug-in normal tail is not a forecast; a Student-t on the same numbers
gives per-reading chances from about 1 in 30 (the board, n=3, two degrees of freedom) to about 1 in 750 (mission and menu after, n=9). Plan on
a red by chance in the low hundreds of runs, not millions: the answer to one is a re-run of the job, not a wider ceiling, and the figures are
provisional until about ten off-walk runs have been read (the first run of this gate is its first out-of-sample test: the ceilings come from
the same readings the stage-1 report-only walk took). A tighter
margin (1.05) would catch a 100 MiB leak on every baseline but leaves 1.4 times the worst excess for the menu and board; 1.10 is safer against
chance and misses a 100 MiB leak on 7 baselines in 9 (per reading; see below for per walk). The forced garbage collection before every reading is already in the walk (the JS ledger
is collected twice); the run-to-run spread is in native memory, which a collection does not move.

**What the new gate catches that the old one does not.** A leak that survives a mission's leave adds its size to the menu-after reading:
- today's gate (inspector on, ceiling 1959) misses a leak of up to 276 MiB on the tightest third-leave reading (attempt 2: 1959 - 1682.9; 299 on attempt 1's), and up to about 600 on the first leave;
- the new gate (ceiling 981), per reading: red on every baseline from +115 MiB, on six of the nine baseline readings at +100 MiB (the other three read 867 to 872) and on the highest from +66 MiB. A
  leak that persists shows in all three post-leave readings of a walk and the gate is red if any one is, so per WALK it is red at +100 MiB on all three attempts, and +76 MiB is the smallest leak red on every attempt.

`memory-budgets.test.ts` holds both as literals (attempt 1's readings, plus an injected 125 MiB: the old budget passes it, the new one reports
`menu after a: all Chromium processes 1031.0 MiB <= 981`), and a one-line mutation of either ceiling turns it red. A leak that exists only
inside a mission (gone at the leave) is judged by the mission ceiling, 2004, which a 100 MiB leak does not cross: the leave is what this gate
sees. A cheap reading for it, named and not built (the lead's rule: a follow-up): the second mission's reading against the first's, since the
game's own total grows by 34 to 47 MiB from the first leave to the third, and a leak inside one mission would show as growth beyond that.

**Diagnosis switch, `RL_RAW_DIAG=network,otr`** (environment variable, refused by `--gate`, never set in CI): `network` sends `Network.enable` on the raw
launcher's page (the one place the `Network.*` refusal is lifted, `Connection.allowNetwork`), `otr` opens the page in an off-the-record context. They
exist to keep the table above reproducible and the attribution honest; the refusal itself is covered by `raw-cdp.test.ts`.

**What this walk still does not show:** whether the production bundle's service worker registers and fills its cache on the raw launcher
(the walk now prints `service worker: {...}` for each arm; the first CI run will say), and an independent oracle for the process total
(cgroup `memory.current`, or `Private_Dirty` from `smaps_rollup`). The inspector-off walk always ran second in the job.

### The CI gate

**Since GH-2905 (21 Dec 2026) the gate walks the production bundle.** The job
runs `pnpm build`, then `pnpm perf:memory -- --gate --serve=preview`, and judges
the walk against `PREVIEW_MEMORY_BUDGETS`. The dev server served every module
unbundled, and V8 keeps each module's source text alive with every comment in
it (sim.ts is ~349 KB of comments in 762 KB), so a comment added to sim code
moved the board's JS reading on 21 Dec. The production bundle is minified and
comment-free: 100 KB of comments appended to `sim.ts` leaves every built chunk
byte-identical (same SHA, 6,424,484 bytes of JS either way). The draw-call census
stays on the dev server, since it counts calls, not bytes. `MEMORY_BUDGETS`, and
the history below, are the dev-server basis, kept for a local `--serve=dev` walk.
A budget only ever judges a walk on its own basis (`memoryBudgetFor`, picked in
`memory-args.ts`'s `gateFor`), and no budget for the pair is exit 3. The JS, GPU
and bitmap ceilings are min(today's dev ceiling, GH-2070's 8 Dec production
reading x the same margin), accepted by the lead on 22 Dec: linux JS menu 64,
menu after a leave 75, board 20, mission 149; GPU and bitmaps the dev numbers;
leak bounds the dev ones.

**The process ceilings, and the service worker (lead's ruling (a), 22 Dec: measure
what ships).** A production build registers the service worker
(`service-worker.ts` is PROD only), and it costs process memory the dev server
never showed. Everything the page measures (JS heap, GL ledger, bitmaps) is the
same; the cost is in the renderer and browser processes. On CI (n=1, PR 2913) the
menu after a mission read 1413 / 1504 / 1567 MiB against the dev server's 1152 /
1223 / 1276. A Metal walk of each kind, menu, board and one mission (M5 Pro,
1400x900, production build), all Chromium processes, MiB, total / renderer / browser:

| reading | worker on (the gate) | worker blocked | worker on, persistent profile |
|---|---|---|---|
| menu | 1033 / 322 / 52 | 922 / 232 / 31 | 1152 / 421 / 36 |
| board | 732 / 294 / 60 | 597 / 184 / 33 | 854 / 404 / 37 |
| menu, again | 1228 / 423 / 70 | 1068 / 297 / 46 | 1396 / 601 / 50 |
| mission | 2490 / 791 / 129 | 2252 / 569 / 71 | 2741 / 1083 / 79 |
| menu after the mission | 1681 / 706 / 148 | 1391 / 454 / 85 | 1974 / 1084 / 94 |

The worker cached 49.7 MiB (152 entries); the walk's context is off-the-record,
so Cache Storage sits in the browser process, about the browser share. Most of
the cost is the renderer's, about 250 MiB after a mission, which a player with a
normal profile pays too (the persistent profile reads more, not less). The gate
keeps the worker on. Linux process ceilings, the largest reading of CI run
50863353431 x 1.25, rounded up, from ONE run (re-derive at the next re-measure):
menu 1299 (dev 1406), the menu after a mission 1959 in its own field
(`menuAfterProcessMiB`, so the first menu stays tighter), board 810 (the dev
ceiling; 680 x 1.25 would be 851), mission 3037 (dev 2511). Darwin: see below.

#### This Mac's process totals, re-read on the production bundle (GH-3174, 27 Dec 2026)

Read before GH-3071 merged: `perf:memory` below is the inspected walk, today's `--inspector=on`. The darwin budget is marked
`on`, so on this Mac `--gate` judges only that walk; the default (`off`) walk has no darwin budget and exits 3.

M3 Pro (Mac15,7, 36 GB), macOS 27.3, `dev` a7046a608, ANGLE/Metal, 1400x900 @1x,
120 s of sim a mission, `high`, service worker on, mains power, no thermal
warning, 81% memory free, 1-minute load 2.1 to 3.5, no other session's work
running, though the Mac's own background software was busy (02:29 to 02:38). Nine walks, three of each, taking turns. All Chromium
processes, MiB, the three walks in order. `perf:memory` is what the gate reads;
**uninspected** is `tab-memory.ts` (GH-3180, branch `claude/gh3180-tab-memory`
at 3709bd508, with a board visit and a reading in every mission added for this
run); **control** is the same reader with `--network=all`.

| checkpoint | `perf:memory` | uninspected | control | ceiling |
|---|---|---|---|---|
| menu | 1110 / 1060 / 1069 | 1146 / 1142 / 1153 | 1266 / 1269 / 1259 | 1743 |
| board | 670 / 632 / 638 | 680 / 683 / 682 | 839 / 834 / 838 | 662 |
| menu, again | 1266 / 1230 / 1272 | 1209 / 1211 / 1187 | 1439 / 1423 / 1423 | 1743 |
| mission `qarn_hadid_3` | 2584 / 2561 / 2563 | 2342 / 2329 / 2355 | 2759 / 2752 / 2747 | 2880 |
| menu after it | 1723 / 1705 / 1784 | 1310 / 1274 / 1312 | 1853 / 1846 / 1844 | 1743 |
| mission `umm_zeitoun_4` | 2850 / 2835 / 2849 | 2366 / 2387 / 2391 | 3043 / 3065 / 3033 | 2880 |
| menu after it | 1811 / 1822 / 1838 | 1361 / 1357 / 1352 | 2045 / 1979 / 2038 | 1743 |
| mission `khan_rafid_3` | 2950 / 2984 / 3018 | 2392 / 2400 / 2384 | 3227 / 3156 / 3186 | 2880 |
| menu after it | 1999 / 2023 / 2050 | 1401 / 1380 / 1349 | 2251 / 2187 / 2230 | 1743 |

- **Spread** between walks, largest over smallest: uninspected 0.4 to 3.8%,
  control 0.4 to 3.3%, `perf:memory` 0.5 to 6.1% (the board is the widest).
- **No ceiling moved.** The board is over 662 both ways (680 to 683 without
  inspection; `perf:memory` 670.4 in one walk of three). The file's rule would
  give 838, and it is not applied: the growth over the reading behind 662 is
  only partly explained.
- **What is and is not known about the board's extra 140 MiB.** 662 is 529.5 x
  1.25: this Mac, 9 October (efc36d4f3), the **dev server** (no service worker),
  Playwright 1.62.1; now it is the production bundle and Playwright 1.65.2. What
  the game counts has not grown: the GL ledger reads 138.2 both times, no
  bitmaps, script no higher. The change of reading accounts for part: the other
  Mac (M5 Pro, one walk each, 21 and 22 December) read 666 on the dev server and
  732 to 754 on the production bundle, +66 to +88, although the service worker
  alone costs 135 there ("The process ceilings, and the service worker"). The
  rest, some 50 to 75 MiB, no record accounts for: the parts of the 529.5 were
  not kept, so the browser update and the tree cannot be told apart. A board
  walk on this Mac of today's dev server and of efc36d4f3's, both under today's
  Playwright, would separate them.
- **The `perf:memory` readings over 2880 and 1743 are the inspected browser's
  copies.** Its browser process goes 116 -> 233 -> 345 -> 465 MiB from the menu
  before the first mission to the menu after the third (means); uninspected it
  holds 76 to 80. No ceiling is raised for them, so `--gate` still fails on this
  Mac: 4 checks in walks 1 and 3 (walk 1's includes the board), 3 in walk 2.
- **The menu still climbs without inspection, by less each time:** 1202, 1299,
  1357, 1377 (means: before the missions and after each). The GL ledger stays
  242.4 and script memory goes 42.2, 47.6, 48.4, 49.0; the growth is in the GPU
  process (725 -> 869) and the renderer (303 -> 330). No walk's climb is larger
  than the one before. Three visits to three different missions cannot show
  where it levels off; GH-3180's ten-mission run on this reader did level off.
- `perf:memory`'s own leak checks passed in all three walks.

What the file's rule (largest reading x 1.25, rounded up) would give on the
uninspected readings, for the choice of basis, none of it applied: menu 1514,
menu after a mission 1752, board 854, mission 3000.

The paragraphs below describe the dev-server gate as it ran until GH-2905.

A `memory` job in `ci.yml` runs `pnpm perf:memory -- --gate` on every PR and
push to main, on its own dev server (:5179), and uploads the walk's JSON as
the `memory-output` artifact. Budgets live in `tools/src/perf/memory-budgets.ts`,
keyed by capture environment like the visual gate's baselines -- a missing
environment is exit 3, never a pass -- and are the largest CI reading of each
kind x a margin: **JS x1.25, GPU ledger x1.15, process x1.25**, rounded up.
The ledger gets the smallest margin because it does not move run to run.

| environment | kind | JS (MiB) | GPU ledger | process | leak: JS over first menu | GPU over first menu | DOM nodes over | released contexts reachable |
|---|---|---|---|---|---|---|---|---|
| `linux-x64-swiftshader` (CI) | menu (and every menu after a leave) | 65 | 266 | 1,406 | +20% (measured <= +13.7%) | +2% (measured +0.0%) | 50 (measured 0) | 0 (measured 0) |
| | board | 26 | 159 | 810 | | | | |
| | mission | 154 | 1,015 | 2,511 | | | | |
| `darwin-arm64-metal` (local only) | menu | 68 | 266 | 1,743 | +30% (measured <= +16.4%) | +2% | 50 | 0 |
| | board | 26 | 159 | 662 | | | | |
| | mission, map up to 48x48 | 153 | 1,015 | 2,880 | | | | |
| | mission, map above 48x48, up to 128x128 | 512 | 1,015 | 2,880 | | | | |

**The darwin mission JS ceiling is split by map size** (GH-1818, the lead's
ruling of 26 Nov 2026 on GH-1816). GH-1816 measured mission JS growing about
6.05 KiB a tile from map-sized arrays (Metal: 48x48 129.7-132.5, 80x80
153.8-157.2, 96x96 170.7-174.0 MiB), so one 153 MiB ceiling failed every large
versus map. The class is the map's tile count (width x height, from the walk's
`sim` reading, never a map id). 48x48 and below keep 153. Above that, up to
128x128, the ceiling is 512 MiB: the lead's number, not a measured x1.25, set
for 128x128 maps the measured line puts at ~214 MiB (extrapolated). It is a
crash guard there, not a regression alarm: a 96x96 map would have to grow
~340 MiB to fail it. A map above 128x128 has no class and fails; a mission
whose size was not read is held to 153. Linux is one ceiling: CI walks no
large map.

The JS column is measured with inline source maps stripped (below; CI n=3,
Metal n=3); GPU, process and bitmaps were re-derived at the three savings
(further down, and in `memory-budgets.ts`), and the bitmap ceilings (16 /
16 / 161 MiB) are not in this table. The leak percentages were set at about
twice the largest measured, rounded up to 5, when the menu was ~60 MiB; they
were left alone when it shrank, which is what buys the sensitivity back.

**The walk strips inline source maps** (#611's follow-up). The gate measures
the DEV server, and vite 8 inlines a base64 source map into every module it
serves (#574 step 2: the prebundled `three` chunk's map moved from a `.map`
file into the chunk, and Oxc keeps the comments esbuild dropped). The page
keeps each module's source text alive, so the maps were JS heap the gate
judged -- dev-only, a production build (`--serve=preview`) never had them
(Metal: menu 38.6 on vite 7 and 38.5 on vite 8) -- and they were in the
FIRST-MENU reading the leak percentage is taken of. #611 had to raise the
JS ceilings to 105 / 66 / 192 for them, and +20% of a 77 MiB menu let
~15 MiB of after-leave growth through.

`memory.ts` now routes every `script` request through
`stripInlineSourceMaps` (`strip-inline-maps.ts`), which cuts the trailing
`//# sourceMappingURL=data:...` (or a CSS `/*# ... */` block) before the page
sees it; everything else continues untouched. It is anchored at the end of
the file, so a module that merely contains the text is never cut.
`--keep-source-maps` turns it off (and `--gate` then warns that the budgets
do not allow for the maps); `--serve=preview` has nothing to strip. The walk
prints what it removed, and a strip that removes nothing, or a script the
route cannot fetch after five tries, is exit 2: the budgets were measured on
the stripped page. The retries are not decoration -- Node opens a socket per
routed request, a boot's ~650 module fetches at once had the dev server reset
one in one walk of three locally, and the handler's unhandled rejection
killed the walk before its `finally` stopped the dev server.

This was preferred over gating a `--serve=preview` build: the gate was
designed around the dev server (it is what CI already runs, with no build
step), and the strip changes the page by exactly one thing, the map text.
The 2.2 MiB of Oxc-kept comments stay; nothing short of a build removes them.

| reading (MiB) | CI #611 (n=4) | CI stripped (n=3) | Metal unstripped (n=3) | Metal stripped (n=3) |
|---|---|---|---|---|
| menu | 77.0-77.1 | 45.5-45.7 | 78.7-78.8 | 46.4 |
| menu-kind, largest | 83.7 | 51.9 | 86.6 | 54.0 |
| board | 52.5-52.6 | 20.0-20.1 | 52.8-52.9 | 20.3 |
| mission, largest | 153.1 | 122.5 | 154.9 | 121.9 |
| after-leave JS over the first menu | <= +8.6% | +4.7-6.3 MiB, <= +13.7% | +5.9-7.9 MiB, <= +10.0% | +5.7-7.6 MiB, <= +16.4% |
| map text removed | -- | 16.3 MiB, 642 of 655 scripts | -- | 16.3 MiB, 642 of 655 scripts |

CI stripped is this PR's own `memory` job, run 38650120593 attempts 1-3; the
three walks agree within 0.2 MiB at every checkpoint. The Metal columns are
interleaved walks of one tree (M3 Pro, 1400x900 @1x, music off). The heap
reads ~32 MiB less at every checkpoint for 16.3 MiB of text removed: the page
held each map about twice. The after-leave growth is the same in MiB with or
without the maps, so none of it is map text; as a percentage of the smaller
menu it reads larger, still inside +20% / +30%. GPU and bitmaps did not move;
the process total moved down (Metal menu <= 1,312 against <= 1,413) and its
ceilings are left alone.

**What they can resolve:** the leak check fails a walk whose menu after a
leave holds more than +20% of the first menu -- **9.1 MiB** of JS on CI
(45.6 MiB menu), against 15.4 under #611 and ~11 before vite 8 (54 MiB
menu); on Metal +30% of 46.4 is 13.9 MiB, against 23.6. The walk already
grows 4.7-6.3 MiB over its three leaves on CI, so an extra retained
allocation of roughly 3 MiB or more is caught there; at 0.2 MiB of
run-to-run spread that headroom is not noise. A retained `Sim` (a few MiB)
is now near the line rather than well under it. The DOM-node and
released-context checks are exact, so anything that holds a left screen's
DOM or its renderer fails regardless of size.

**Falsified, red now and green under #611.** A temporary line in
`bootBattlefield`'s `teardown` (`main.ts`) retained a fresh allocation on
every leave, `window.__rlProbe = new Uint8Array(N * 1048576).fill(1)`, and
was reverted. Metal walks, each judged by the gate and then offline
(`judge()`) against both environments' budgets; "#611" is an unstripped walk
(`--keep-source-maps`) against #611's budgets, which is what #611 ran:

| probe | stripped, this PR's budgets | unstripped, #611's budgets |
|---|---|---|
| none | darwin and linux: every budget met | darwin and linux: every budget met |
| 12 MiB | **exit 1**: after-leave +17.9 / +18.8 / +19.7 MiB, +38.6-42.6% against +30% (darwin); linux also red | darwin **green**, +22.7-25.2% against +30%; linux red, +25% against +20% |
| 6 MiB | darwin green, +25.4-28.4% against +30%; linux **red**, against +20% | darwin and linux **green** (<= +17.6%) |

So on Metal's budgets a 12 MiB leak passed #611's gate and fails this one;
on CI's budgets (judged here on Metal readings, whose after-leave growth runs
~1.3 MiB above CI's) the window is lower: a 6 MiB leak passed #611's and
fails this one, while 12 MiB already failed both, because the walk's own
after-leave growth plus 12 exceeds +20% of 77. The strip itself is falsified
by `strip-inline-maps.test.ts` (four one-line mutations -- unanchored, one
map only, `#` only, LF only -- all red).

It runs as its OWN job, `memory`, beside `visual` rather than as a step in
it, which is where it started: as a step it measured 917 s on top of a job
already 35-40 minutes long. Beside it, it adds nothing to a PR's wall clock.

**Falsified, red first.** Two one-line mutations of `packages/app/src/main.ts`
(`bootBattlefield`, beside the `__lions` registration), each run and reverted:

| mutation | CI (`linux-x64-swiftshader`, run 37829076706, the temporary `memory-falsify` jobs) | local (`darwin-arm64-metal`) |
|---|---|---|
| none -- the `memory` job, same run | **exit 0**, every budget met (walk 451 s) | exit 0 |
| `window.__rlProbe = new Uint8Array(200 * 1048576).fill(1)` -- a retained 200 MiB allocation | **exit 1**, 9 checks over: every mission JS 318.9-324.6 MiB against 157, every after-leave menu 258.3-259.5 against 75 and +375-377% against +20% | exit 1, 9 over |
| `window.addEventListener('rl-probe', () => void renderer)` -- a listener holding a mission object | **exit 1**, 13 checks over: after each leave 1 / 2 / 3 released contexts still reachable, 989 / 1,742 / 2,491 DOM nodes against 230, JS +44 / +81 / +111%, and the third mission's JS 158.7 against 157 | exit 1, 10 over (before the DOM check existed) |

Both mutations are reverted (they were applied inside the CI job only, never
committed). Neither moved the process total past its ceiling: +200 MiB is
inside a 25% margin on 2.9 GB, which is why the process check is a backstop
and the JS, ledger, DOM and context checks are the ones that resolve.
A mission that never boots exits **2**, not 1 (`--missions=no_such_mission`,
locally: the deploy gate's 240 s guard).

`memory-budgets.test.ts` falsifies the judge itself (each leak check and each
ceiling forced to pass, a walk with no baseline passed: all red);
`memory-ledger.test.ts` runs the shipped init-script string in a `vm` against a
fake WebGL2 prototype (five mutations, all red); `memory-inventory.test.ts`
(three, all red).

### The desktop tab budget (GH-2070, 2026-12-08)

`pnpm perf:memory -- --desktop --gate` judges **per-tab logical memory** (V8 heap plus ArrayBuffers, the GL ledger and decoded bitmaps) of ONE TAB
of the production bundle, the code the desktop build (GH-2079) ships, against `DESKTOP_TAB_BUDGETS` (`memory-budgets.ts`, `judgeTab`). The walk
runs in **plain Chromium under Playwright, not in Electron's own processes**: Electron's main and GPU processes are not measured, and neither is
anything the packaged shell adds. The **menu leak baseline is the first menu** of the walk (the one before any mission), and the leak checks compare every
later reading with it. It implies `--serve=preview` (run `pnpm build`
first) and refuses a dev server. Four numbers a reading, all logical bytes (the ledger and the bitmap count agree across rasterisers; the
JS heap is V8's own): **JS heap + ArrayBuffers**, **GPU ledger**, **decoded ImageBitmaps** and their **sum**, the tab total, which is the
one check no per-component ceiling makes: growth spread over all three, each under its own ceiling, still fails. The process total is
not in it (it depends on the rasteriser and the OS, and `MEMORY_BUDGETS` holds it for the dev walk). The leak checks are the dev walk's,
the same function (`leakChecks`), the same bounds. A mission map above 48x48 is refused, not judged: the ceilings never saw one.

Measured **2026-12-08, SwiftShader (`linux-x64-swiftshader`), 1400x900 @1x, `vite preview`, n=3 walks**, 120 s a mission, one 4-core
container, harness at `f36f241a7` (dev's tip when GH-2070 was cut). Largest reading of each kind (MiB), and the ceiling it gives (largest x margin, rounded up;
margins JS x1.10, GPU x1.05, bitmaps x1.15, tab x1.05):

| kind | JS | GPU ledger | bitmaps | tab total | ceilings (JS / GPU / bitmaps / tab) |
|---|---|---|---|---|---|
| menu | 50.47 | 239.35 | 0 | 289.83 | 56 / 252 / 16 / 305 |
| menu after a mission | 59.83 | 239.35 | 0 | 299.18 | 66 / 252 / 16 / 315 |
| board | 15.91 | 138.25 | 0 | 154.16 | 18 / 146 / 16 / 162 |
| mission | 135.36 (`umm_zeitoun_4`) | 960.44 (`umm_zeitoun_4`) | 128 (`khan_rafid_3`) | 1,175.80 | 149 / 1,009 / 148 / 1,235 |

The GPU ledger and the bitmaps read the same bytes in all three walks (and the same as the dev-server walk the same day), JS moved 2-3% a
mission and 0.1 MiB at the menu and board. **Headroom on the mission GPU ceiling is 48.6 MiB at `umm_zeitoun_4`** (960.44 against 1,009;
the dev ceiling it tightens, 1,015, leaves 54.6): about 5% of a tab, which is one 2048x2048 base-colour map with its mips (21.3 MiB)
plus change, and less than one 4096x4096 (64 MiB, which is what the falsification below inflated). No ceiling here is looser than the dev
budget's for the same kind and component (`memory-tab-budget.test.ts` pins it), and `menu after a mission` JS 66 is below the dev
Linux 78. Walked the same day on **Metal** (RL Old Mac: ANGLE Metal on an M3 Pro, `darwin-arm64-metal`, 1400x900 @1x, `vite preview` of the production bundle at
`e5cdd8f0f`, 120 s a mission, n=3, music off). Largest readings, and the same margins:

| kind | JS | GPU ledger | bitmaps | tab total | ceilings (JS / GPU / bitmaps / tab) |
|---|---|---|---|---|---|
| menu | 52.10 | 239.35 | 0 | 291.45 | 58 / 252 / 16 / 307 |
| menu after a mission | 60.82 | 239.35 | 0 | 300.17 | 67 / 252 / 16 / 316 |
| board | 16.37 | 138.22 | 0 | 154.59 | 19 / 146 / 16 / 163 |
| mission | 131.95 (`umm_zeitoun_4`) | 960.44 (`umm_zeitoun_4`) | 128 (`khan_rafid_3`) | 1,172.40 | 146 / 1,009 / 148 / 1,232 |

The ledger and the bitmaps match SwiftShader exactly (board GPU 138.22 against 138.25); JS is up to 1.6 MiB higher at the menu and board and about 3
MiB lower in a mission, and spread 1 MiB or less run to run. All three Metal walks pass the SwiftShader ceilings above (51 checks each, none failing);
one context throughout, DOM after a mission 583-587 against 568. The Metal row is **proposed** like the SwiftShader one.

**Proposed, not ruled.** These are new ceilings, each below an existing one, and the margins are mine; the lead rules on a budget.

**Falsified once, on a real inflated asset.** `mbt_lavi.glb`'s base-colour map (2048x2048) replaced in `packages/app/dist/` by a 4096x4096
JPEG of the same picture (the one vehicle every walked mission fields; the file is a build output, restored after): `umm_zeitoun_4` GPU
960.4 -> **1,024.4 MiB** (+64.0), `qarn_hadid_3` 896.6 -> 960.6, `khan_rafid_3` 876.3 -> 940.3, and the walk exits **1**: `FAIL mission
umm_zeitoun_4_clearance: GPU ledger 1024.4 MiB <= 1009` and `FAIL ... tab total (JS + GPU + bitmaps) 1239.8 MiB <= 1235`; the clean bundle
exits 0. Every other check is a hand-built reading in `memory-tab-budget.test.ts`, 28 one-line mutations of `judgeTab` and its table
run over it: 26 red, one survivor (a strict `<` on the tab total: an at-the-ceiling test was added, then red), and one mutation that did not change the text, redone on the real no-mission guard (red).

**In CI**: the `tab-memory` job of `.github/workflows/desktop.yml`, its own job with a 30-minute timeout, on a push to dev or main, on a
pull request that touches the desktop wrapper or `tools/src/perf/memory*.ts`, and on dispatch. It is not a step of `ci.yml`'s `memory` job
(that one judged the dev server on every pull request until GH-2905 and walks the production bundle since; its GPU and bitmap ceilings are the same logical bytes).

**Already red on the dev walk, reported and not changed.** On the dev server (`pnpm perf:memory -- --gate --serve=dev` today, same container, SwiftShader)
the CI ceilings all hold (board JS 26.4 against 27; menu after a mission 68.4 / 69.9 / 70.4 against 78). The Metal ceilings, the
`darwin-arm64-metal` block, are 26 for the board and 68 for the menu after a mission, so the same readings read 26.4 > 26 and 68.4-70.4 > 68
there: that is the failure the lead sees on a Mac, and it is not new. Neither ceiling moved in this change; a ceiling change is the lead's.

### The three savings (2026-10-09)

The lead picked candidates 1, 2 and 4. They shipped as three PRs, each
re-measured and each locking its saving into the budgets:

- **#478, free each GLB texture's CPU copy after upload.** A loader plugin
  closes the `ImageBitmap` from three's own after-upload callback.
  Invisible: every gated scenario 0 px.
- **#479, don't decode what nobody draws.** Building wrecks and unordered
  KDF buildables load through `coldGltfLoader`, with their images kept
  encoded. A wreck decodes on the first hit to its type; a buildable decodes
  on the order, at least 12 s before the unit exists. A template that is
  still cold is never drawn: a wreck keeps its standing clone under the
  collapse cloud until it decodes, and a unit is not instantiated until
  then. An outright kill swapped to a textured wreck at 465 ms against
  main's 460. Invisible: 0 px.
- **#480, a lighter live menu backdrop.** Quality is capped at `medium`,
  `maxPixelRatio` is 1 and `maxTextureSize` is 1024. It is softer at dpr 2
  and loses ambient occlusion. The lead approved it from before/after
  captures ("Ship it").

**Combined before/after.** MiB. Metal is M3 Pro, 1400x900 @1x, dev
server, n=3 each: main is `6cdfb8d9`, after is #480's branch with
#478 and #479 merged in. CI is ubuntu-latest SwiftShader: main from #474
(n=4), after n=1 (run 37880172368; the 40-minute bound on this round left no room for reruns; the commit that sets these budgets is the second CI walk of this tree).

| reading | Metal main | Metal after | CI main | CI after |
|---|---|---|---|---|
| menu, all Chromium processes | 1,431-1,440 | 921-929 | 1,297-1,330 | 861-889 |
| menu, GPU ledger | 522 | 231 | 522 | 231 |
| heaviest missions, all processes | 2,997-3,141 | 2,102-2,303 | 2,756-2,927 | 1,859-2,011 |
| heaviest missions, decoded bitmaps | 888-1,004 | 48-140 | 888-1,004 | 48-140 |
| menu after a leave, all processes | 1,734-1,905 | 1,240-1,394 | 1,506-1,636 | 1,043-1,125 |
| board, all processes | 607-612 | 528-530 | 709-751 | 661 |
| JS (heap + ArrayBuffers), any checkpoint | unchanged | unchanged | unchanged | unchanged |

A retina screen (1440x900 @2, menu only, n=1) goes 1,858-1,882 ->
979-990. The plate fallback (0.24 GB) was measured and not taken. The plate
image itself is stale and needs `pnpm plate:host` before it is ever made
the default.

**Why the bitmap ceiling exists.** A 1.25 margin on the process total is
wider than any one saving: main's mission total fit under #478's own
re-derived ceiling. The ledger's decoded-bitmap reading is logical bytes,
identical on CI and Metal, so it got a x1.15 ceiling of its own
(`bitmapsMiB`). Reverting #478 reads 488-552 at the missions and
reverting #479 reads 500-564, against a ceiling of 161; both fail. #480 is
locked by the menu's GPU ledger, 231 x 1.15 = 266 against main's 522
(reverted on Metal: exit 1, every menu reading 522.1 > 266). The visual
gate's menu-scene-host votes still pass with the lighter backdrop: path
`live` in 1809 ms, contribution 105.2485 over the flanks (floor 30.4426,
main 104.5415), register dY 2.2% / dS 0.2% against the mission frame
(tolerance 10%; main 1.5% / 0.7%).

**Two things found on the way.**

- **#479's first cut leaked memory.** It read +30 MiB of ArrayBuffers: a
  closure created inside the loader plugin captured the GLTF parser, and
  with it every cold GLB's whole body. `coldTexture` is module-scope for
  that reason.
- **The GPU ledger is not perfectly deterministic.** `khan_rafid_3`
  read 806 instead of 848 in a few walks, on main and on the branches
  alike: two 2048 textures not yet uploaded at the read, depending on
  what fog had let draw. The 1.15 margin covers it. "Same bytes every run"
  above holds for the menu and board, and for missions only to within
  that.

### Half-size vehicle pictures in missions (GH-3179, 25 Dec 2026)

Vehicles ordered from the store could take a mission past the 1,015 MiB ceiling. The lead ruled half size. `pnpm encode:meshes` writes
`assets/meshes-half/vehicles/` (colour and normal halved each way, everything else the same bytes; foot teams and civilians followed on 26 Dec, below); a mission loads that set, the menu scene and the Garage
keep the full one. Readings: graphics ledger, MiB, production build, ANGLE/Metal on an M3 Pro, 1400x900 @1x, `high`, 0 page errors; "full" is the same
build with the full files answered in place of the half ones. Orders are the dearest vehicle types the mission's logistics pay for by the minute.

| Mission | 7 min full | 7 min half | 14 min full | 14 min half |
|---|---|---|---|---|
| `mina_sahil_1_buildup` | 1,195 | 913 | 1,314 | 948 |
| `beit_sahwan_3_clearance` | 1,158 | 868 | 1,237 | 893 |
| `mina_sahil_3_clearance` | 1,144 | 886 | 1,223 | 911 |
| `khan_rafid_2_foothold` | 1,104 | 854 | 1,213 | 885 |
| `jurf_nadi_4_subterranean` | 1,099 | 857 | 1,193 | 885 |
| `umm_zeitoun_4_clearance` | 1,113 | 863 | 1,192 | 888 |
| `deir_amun_2_foothold` | 1,071 | 820 | 1,180 | 852 |
| `khan_rafid_3_clearance` | 1,092 | 868 | 1,154 | 888 |
| `wadi_halam_5_depot` | 1,070 | 814 | 1,143 | 839 |
| `qarn_hadid_3_clearance` | 1,067 | 881 | 1,130 | 896 |

- With vehicles and infantry ordered within the same money, minute 14: `mina_sahil_1` 1,292.5 -> 1,010.5, `mina_sahil_3` 1,194.7 -> 966.7. `mina_sahil_1`
  with no orders: 980 -> 848. The nearest to the ceiling is the mixed one, 4.5 MiB under.
- **The gate reads the mixed case too** (`mixed`, `MIXED_ORDERS_READING` in `memory-args.ts`): `mina_sahil_1` with six vehicles and six foot
  teams ordered. On Metal the gate read 1,009.9 MiB with half-size vehicles, 5.1 under the 1,015 ceiling, and 1,049.0 with the infantry art that was
  finished and not yet landed (GH-3164's Recon model 23.4 of it, GH-2998's two wounded files 12.7). Since foot pictures were
  halved too (next section) the gate's `mixed` set is another one.
- Load time (to every vehicle model ready, one Deploy click, 5 counted runs each, full and half alternating, taken with no other session running
  anything). The vehicle files of both sides are answered from disk by the test driver, so this times handing the file to the page, decoding and
  upload, **not a download**; the rest comes from a local server. Medians: fresh account 2,802 ms full / 2,606 half (ranges 2,536-2,987 and
  2,246-2,802; half faster in 3 of 5 pairs, so no clear difference); nine types owned 2,956 / 2,478 ms (2,654-3,210 and 2,368-2,703; half faster
  in 5 of 5). Load average 3.9-5.6 over the counted runs, rising with the runs. How the 0.48 s splits between hand-over, decoding and upload was not
  measured. A first set, not used because another session's probes ran during part of it, read half slower: 2,710 / 2,864 and 2,723 / 2,924 ms.
- Bytes fetched by one mission: 61.9 -> 56.1 MiB fresh, 78.8 -> 66.9 MiB with the nine owned (uncompressed). A type also seen large (the menu's two, or one
  opened in the Garage) is fetched in both sizes.
- The CI gate reads `ORDERS_READING` (`memory-args.ts`): `mina_sahil_1_buildup` with an account owning the nine, against the mission ceiling, and fails if
  the mission fetches any full-size vehicle file. Red with full pictures, 1,313.5; green with half, 947.5. The desktop tab walk does not run it.

### Half-size soldiers' and civilians' pictures too (GH-3179, 26 Dec 2026)

The lead: "Yes, smaller ones". Every foot team, civilian and wounded figure loads its half-size copy in a mission, by the same mechanism as the
vehicles (`assets/meshes-half/`, the same filter); the Garage, the menu scene, the cards and the plates keep the full files. Readings: graphics
ledger, MiB, production build, ANGLE/Metal on an M3 Pro, 1400x900 @1x, `high`, 100 ticks and the late script, no page errors. **Before** is the same
build with the full foot, civilian and wounded files answered in place of the half ones (vehicles half in both), and it reproduces the gate's recorded
947.5 and 1,010.9 MiB. **Art base:** this tree has no wounded pictures yet and the older Recon model; with that art the six-and-six mixed set read
829.0 after and 1,049.1 before (25 Dec, not read again).

Dearest orders, vehicles and foot together, per mission: the set of most graphics memory that the logistics and one production line pay for by
minute 7 (`target_minutes`) and by the time limit, chosen under the half sizes from per-type readings and then read. The same set is ordered before
and after, so `before` is not always the dearest set of the old build (`mina_sahil_1`'s was 1,010.9).

| Mission | 7 min before | 7 min after | 14 min before | 14 min after |
|---|---|---|---|---|
| `mina_sahil_1_buildup` | 948.1 | 780.5 | 990.1 | 821.7 |
| `mina_sahil_3_clearance` | 928.8 | 760.8 | 953.0 | 793.0 |
| `qarn_hadid_3_clearance` | 902.9 | 766.9 | 935.1 | 783.1 |
| `beit_sahwan_3_clearance` | 903.2 | 751.2 | 915.2 | 779.2 |
| `umm_zeitoun_4_clearance` | 897.3 | 745.3 | 909.3 | 773.3 |
| `qarn_hadid_2_foothold` | 838.4 | 726.4 | 894.3 | 758.3 |
| `khan_rafid_3_clearance` | 911.1 | 742.9 | 942.5 | 758.2 |
| `khan_rafid_2_foothold` | 889.7 | 721.7 | 925.3 | 757.3 |
| `wadi_halam_5_depot` | 836.5 | 720.5 | 861.7 | 745.7 |
| `jurf_nadi_4_subterranean` | 865.2 | 717.2 | 884.8 | 744.8 |
| `deir_amun_2_foothold` | 837.2 | 681.2 | 877.8 | 714.1 |

- **The highest is 821.7 MiB, 193 under the 1,015 ceiling** (`mina_sahil_1`, 14 min). The set is mostly vehicles now: `aa_remetz`, `air_medevac_heli`,
  `attack_drone`, `heli_peten_gunship`, `heli_yanshuf`, `recon_drone`, `scout_shachaf`, `spg_cluster`, `spg_long_range`, `ugv_recon_dog`,
  `yahalom_squad`.
- **The CI gate reads that set** as `MIXED_ORDERS_READING`, beside the vehicles-only `ORDERS_READING` (811.5). The old mixed set, six vehicles and
  six foot teams, read 810.5 (1,010.9 with full foot pictures). The ceiling is still 1,015. On this tree's art a build without the foot saving
  still reads under it on either set (990.1 and 1,010.9), so what fails that build is the fetch check: any full-size unit file fetched by an ordered
  mission.
- Per type, MiB before -> after: `mortar_team` 31.3 -> 15.3, `yahalom_squad` 27.6 -> 11.6, `demo_squad` 27.6 -> 11.6, `ugv_recon_dog` 22.4 -> 6.4,
  `inf_grenadier` 17.7 -> 5.7, `at_nlos_team` 13.9 -> 5.9, `sniper_team` 12.3 -> 4.3, `breach_team` 12.2 -> 4.2, `inf_medic_squad` 7.4 -> 3.4,
  `recon_zikit` 7.0 -> 3.0.
- **Download.** A mission fetches 0.2-1.0 MiB less of models. The repository and the published package grow by 26.8 MiB (31 files, 15.4 MiB packed
  in git). A type also seen large is fetched in both sizes: coming through the menu scene, which shows the Rifle Squad from the full file, a player
  downloads about 1-1.8 MiB more than before.

Every mission with no orders, late reading, MiB (64-148 saved each):

| Mission | before | after |
|---|---|---|
| `qarn_hadid_3_clearance` | 855.4 | 735.4 |
| `mina_sahil_1_buildup` | 847.8 | 711.8 |
| `mina_sahil_3_clearance` | 845.6 | 717.6 |
| `khan_rafid_3_clearance` | 843.5 | 707.8 |
| `beit_sahwan_3_clearance` | 823.6 | 703.6 |
| `jurf_nadi_4_subterranean` | 819.3 | 679.3 |
| `umm_zeitoun_4_clearance` | 817.7 | 697.7 |
| `khan_rafid_2_foothold` | 807.1 | 671.1 |
| `wadi_halam_5_depot` | 780.9 | 680.9 |
| `deir_amun_2_foothold` | 774.2 | 633.9 |
| `qarn_hadid_2_foothold` | 765.6 | 669.6 |
| `khan_rafid_1_recon` | 764.4 | 680.4 |
| `bir_tarsha_4_clearance` | 761.7 | 633.7 |
| `mina_sahil_2_clearance` | 752.4 | 628.2 |
| `khan_rafid_4_clearance` | 749.3 | 613.3 |
| `beit_sahwan_2_foothold` | 728.1 | 600.1 |
| `bir_tarsha_2_foothold` | 719.7 | 607.7 |
| `beit_sahwan_1_recon` | 709.0 | 609.0 |
| `beit_sahwan_breach` | 705.5 | 609.5 |
| `qasr_liwan_5_subterranean` | 705.3 | 601.3 |
| `qarn_hadid_1_recon` | 685.9 | 605.9 |
| `qasr_liwan_2_foothold` | 685.1 | 569.1 |
| `wadi_halam_4_village` | 684.1 | 600.1 |
| `qasr_liwan_3_buildup` | 681.8 | 565.8 |
| `umm_zeitoun_3_clearance` | 680.0 | 576.0 |
| `ein_qasab_3_buildup` | 676.7 | 552.7 |
| `wadi_halam_1_fords` | 668.5 | 588.5 |
| `qasr_liwan_4_clearance` | 667.7 | 567.7 |
| `jurf_nadi_3_clearance` | 665.9 | 545.9 |
| `beit_sahwan_4_subterranean` | 664.4 | 556.4 |
| `jurf_nadi_2_foothold` | 655.1 | 507.1 |
| `mina_sahil_4_clearance` | 643.2 | 547.2 |
| `bir_tarsha_1_recon` | 628.1 | 532.1 |
| `umm_zeitoun_1_recon` | 627.8 | 555.8 |
| `bir_tarsha_3_clearance` | 626.3 | 542.3 |
| `wadi_halam_2_laager` | 625.6 | 517.6 |
| `deir_amun_3_subterranean` | 621.1 | 513.1 |
| `deir_amun_1_recon` | 615.3 | 535.3 |
| `umm_zeitoun_2_buildup` | 603.5 | 515.5 |
| `ein_qasab_2_foothold` | 602.9 | 478.9 |
| `tel_marum_3_clearance` | 600.6 | 504.6 |
| `qasr_liwan_1_recon` | 598.9 | 502.9 |
| `bir_tarsha_5_subterranean` | 567.8 | 471.8 |
| `beit_sahwan_0_tutorial` | 558.7 | 494.7 |
| `wadi_halam_3_counterraid` | 546.2 | 438.4 |
| `ein_qasab_1_recon` | 488.2 | 388.2 |
| `jurf_nadi_1_recon` | 480.9 | 400.9 |
| `tel_marum_2_foothold` | 470.8 | 382.8 |
| `tel_marum_1_recon` | 461.1 | 389.1 |

### GH-3179 on dev after GH-3173 and GH-3180 (28 Dec 2026)

The two sections above were read on GH-3173's branch. Brought onto dev, where the walk is driven over the DevTools protocol by default
(`--inspector=off`) and Playwright only with `--inspector=on`, the ordered readings count a mission's full-size unit files from the page's own
resource timing (a request listener needs the Network domain, which the default walk never enables). The control: the menu scene shows full-size
units, so its own fetches must show (6 here). Two headless runs on ANGLE/Metal (the renderer string reads M5 Pro), 1400x900 @1x, `high`, production
bundle, graphics ledger in MiB:

| Reading | Missions load half pictures, `--inspector=off`, report run | Missions set to load FULL pictures, `--inspector=on --gate` |
|---|---|---|
| `late beit_sahwan_3_clearance` | 703.6 | 1,011.6 (PASS, 3.4 under) |
| `orders mina_sahil_1_buildup` | 811.1 | 1,313.5 (FAIL) |
| `mixed mina_sahil_1_buildup` | 821.7 | 1,335.6 (FAIL) |
| Full-size unit files fetched by the two ordered missions | 0 and 0 | 29 and 31 (FAIL: 60) |

- **The gate is red on a build without the saving** (exit 1), on the ledger of both ordered readings and on the fetch check. The first column is
  the figures of 26 Dec (811.1 and 821.7).
- **Not read:** the real build through `--inspector=on --gate` (the path a Mac is judged on), and anything on CI's renderer.
- The full-pictures run also failed two process totals that the pictures setting does not reach: `board` 717.9 against 662 (read before any
  mission) and `menu after khan_rafid_3_clearance` 1,974.9 against 1,743 (the kind GH-3174 records on a Mac). Neither limit was touched; neither
  was read on dev the same day, so their cause is not established here.

### GH-3446: the late reading on a mission that offers hesco (31 Dec 2026)

The late reading only visited building types with one standing. A mission also loads the models of the field works it offers, and of those
hesco is the one that carries pictures: with none on the map they never reached the card, and the walk stopped. It now raises one of each
loaded type that stands nowhere, complete, on the open tile nearest the camera, and says which and where. A type it cannot raise stops the
reading.

Graphics ledger, MiB, production build, `--inspector=off`, headless ANGLE/Metal (the renderer string reads M5 Pro), 1400x900 @1x, `high`,
100 ticks, commit `62b3932f0`, one run:

| Mission | At the start | With everything seen |
|---|---|---|
| `tel_marum_2_foothold` | 322.7 | 417.0 |
| `qarn_hadid_2_foothold` | 505.9 | 705.3 |

- Eight missions offer hesco with none standing (`beit_sahwan_2`, `deir_amun_2`, `ein_qasab_2`, `jurf_nadi_2`, `khan_rafid_2`,
  `qarn_hadid_2`, `tel_marum_2`, `wadi_halam_2`). Only the two above were read.
- Not counted: the construction stages of the KDF works (no pictures, some geometry).
- These are not comparable with the 26 Dec table above: dev's art and ground have changed since.

### What this does not measure

- **A real player's process total.** Headless Chromium, one tab, no
  extensions; a real browser adds its own processes, and a retina screen
  multiplies every full-screen target (above). The gate's process ceiling is
  a regression fence, not a player number.
- **Driver bytes.** The ledger counts what the game asked for. Metal's GPU
  process reads 0.41-0.43 GB above the ledger at the menu and 0.55-0.65 GB
  above it at a mission.
- **Peak during load.** Every reading is after a settle and a forced GC; the
  transient peak while GLBs decode and upload was not sampled.
- **Missions longer than 2 minutes, or the other 24.** `--missions=` reaches
  any of them.

## Low-end (2026-10-09)

The audit's last unassessed area (`docs/polish/commercial-polish-audit.md`,
"Remaining work"; §22 "Visible stutters", unjudged). Measured on a proxy,
because no low-end machine was available: the M3 Pro with Chromium's CPU
throttled, and with no GPU at all.

**The short version.**

- **One real stutter, and the quality preset cannot touch it: a building
  collapse.** It blocks the main thread for **141–175 ms on an unthrottled M3
  Pro, 499–643 ms at 4x CPU and 753–927 ms at 6x** (the longest task in every one of
  the 54 matrix runs, the same at every preset and both viewports). The time is
  `rebuildTerrain`: a full ground, scatter, decor and control-map rebuild for
  one fallen building. It is the only frame over 100 ms found anywhere except
  the no-GPU case.
- **On a slow CPU, `high` costs 5–8 ms a frame more than `medium`, and
  `medium` and `low` cost the same.** The difference is the ambient-occlusion
  pre-pass, which submits the scene a second time (772 draw calls against 555,
  measured at the fight). At 4x CPU that takes the fight from 4–7% of frames
  over 33 ms to under 1%; at 6x from 24–36% to 5–13%. Dropping further to
  `low` buys nothing measurable on the CPU.
- **With no GPU (SwiftShader) the game is unplayable at every preset**: 0.6–1.9
  fps, frames of 0.5–7.8 s, `low` no better than `high` in any useful sense.
  No preset is the answer there; telling the player is.
- **The default `high` is GPU-bound on the measuring machine itself at a
  Retina size**: 31–34 fps in the heaviest mission's opening at 1440x900 @2x,
  and 33–51 fps at 1920x1080 @1x across three sessions (that one disagrees with
  itself; see "Opening").
- **Nothing chooses the preset automatically, by ruling.** `video.quality`
  defaults to `high` and only the player changes it. An automatic step-down
  was built, measured and **declined by the lead on 2026-10-10 ("Nothing
  automatic")**; it would have lowered the default on the lead's own Retina
  Mac. See "The automatic quality step-down" below.

### The instrument: `pnpm perf:lowend`

`tools/src/perf/low-end.ts`, new, because none of the existing harnesses can
see a stutter: `three-units.ts` is a unit-count curve over a stand-in roster
and `render-frame-cost.ts` calls `renderer.frame()` in a tight loop with no sim
and no rAF. This one lets `main.ts`'s own loop run (sim ticks, audio, HUD,
hover, render) and records the **rAF timestamps**, so an interval is what the
player sees. It wraps `sim.tick` and `renderer.frame` only to split each frame
into tick time and render-submit time. Boot milestones come from
`tools/src/perf/boot.ts`, the loop `pnpm perf:load` uses, moved out of
`load-profile.ts` unchanged so both read boot the same way.

One boot per (GPU, CPU throttle, viewport, preset, run), since the preset is
read once at boot. The preset is seeded through `musicOffInitScript`'s new
`video` argument, as the player's own choice, and **read back** from
`localStorage` after boot (it matched in every run). Four windows per boot:

| window | what | length |
|---|---|---|
| opening | untouched live play, 2 s after the first frame (`--opening-skip-ms`) | 8 s |
| fight | `umm_zeitoun_4_clearance` (one of #474's three heaviest): the whole force attack-moves on the depot yard (the playtest plan's first order, to everyone), the sim is stepped to tick 660, camera on the force. `--probe` printed the timeline this was picked from: the ambush springs at ~tick 298, shots run ~35/s from 320 and peak at 44–49/s around 667–688 | 10 s |
| blast | the building nearest the camera levelled and the two nearest vehicles killed on one tick (`debugDestroyStructure`, `debugKill`), drained by the loop's own next tick: collapse plus two catastrophic kills, the top of the event ladder | 4 s |
| pan | arrow keys held through the real `stepPan` path: right, down, left, up, 2.5 s each (101 tiles at 1366, 74 at 1920) | 10 s |

"Frames > 33 ms" is the share of presented intervals longer than 33.4 ms, i.e.
below 30 fps. `--profile` records a V8 CPU profile over each window and prints
self time by function and file; `--profile-dir` keeps the raw `.cpuprofile`.
`pnpm perf:load` gained `--cpu=N`, `--gpu=metal|swiftshader` and
`--viewport=WxH` for the boot half.

**Conditions, for every number below unless a row says otherwise:** Apple M3
Pro (12 cores), macOS, headless Chromium (Playwright), the production build
(`pnpm build`, `vite preview`, own port) of `origin/main` at `97e8e5f5` (the
app code under test is unchanged from it; the harness is this branch's),
deviceScaleFactor 1, page visible (read back every run), music off. GPU read
back from `WEBGL_debug_renderer_info` every run: **Metal** is `ANGLE Metal
Renderer: Apple M3 Pro`, **SwiftShader** is `Vulkan 1.3.0 (SwiftShader Device
(LLVM 10.0.0))`. CPU throttling is CDP `Emulation.setCPUThrottlingRate`
(Chrome's own "4x / 6x slowdown"): it slows the renderer's main thread and
**not** the GPU process, the compositor or the network, so "Metal 4x" is a slow
CPU behind a capable GPU, and SwiftShader is the no-GPU floor (every fragment
rasterised on the CPU). Neither is a real low-end machine, and no integrated
GPU was measured. The machine was shared with other sessions throughout:
1-minute load average 2.2–7.2 on the Metal runs, 6.5–10.7 on SwiftShader (which
loads the CPU itself). **n=3 per cell**, the three runs of a cell taken
minutes apart (run-major order), not back to back.

**One limit of the fight window, found while reading it.** The order goes in
at whatever tick live play has reached by then, so two runs do not fight the
identical fight. In the main matrix (order at roughly tick 80–120) every
window held one building collapse; in the profiling runs (order at ~tick 240,
after the opening window) none did. The harness now prints `orderTick`.

### Frame time on Metal, per preset

"Render submit" is the median time inside `renderer.frame()` (scene update
plus draw-call submission; on ANGLE/Metal it also absorbs GPU back-pressure,
see `render-frame-cost.ts`'s header). Sim tick time is not tabulated: it read
0.1–0.8 ms median on ticking frames in every Metal cell (p95 at most 1.7 ms) --
this is a renderer story.

**The fight** (the worst frame in every row is the building collapse that fell
inside the window; see above):

| CPU | viewport | preset | n | fps | p50 / p95 / p99 ms | worst frame ms | frames > 33 ms | render submit p50 ms |
|---|---|---|---|---|---|---|---|---|
| 1x | 1366x768 | high | 3 | 59.2–59.3 | 16.7 / 16.7–16.8 / 16.8 | 133–150 | 0.2% | 5.2–5.3 |
| 1x | 1366x768 | medium | 3 | 55.8–59.2 | 16.7 / 16.7 / 16.8 | 150–383 | 0.2–0.9% | 3.7–4.6 |
| 1x | 1366x768 | low | 3 | 59.2–59.3 | 16.7 / 16.7–16.8 / 16.8 | 133–150 | 0.2% | 4.3–4.8 |
| 1x | 1920x1080 | high | 3 | 59.2–59.3 | 16.7 / 16.7–16.8 / 16.8 | 133–150 | 0.2% | 4.3–5.2 |
| 1x | 1920x1080 | medium | 3 | 59.2–59.3 | 16.7 / 16.7–16.8 / 16.8 | 133–150 | 0.2% | 3.7–3.8 |
| 1x | 1920x1080 | low | 3 | 59.2–59.3 | 16.7 / 16.7 / 16.8 | 133–150 | 0.2% | 4.0–4.1 |
| 4x | 1366x768 | high | 3 | 42.1–43.9 | 16.7 / 33.4 / 33.4 | 517–550 | 4.0–6.4% | 19.3–20.0 |
| 4x | 1366x768 | medium | 3 | 55.8–56.4 | 16.7 / 16.8 / 33.3–33.4 | 483–533 | 0.4–0.5% | 13.7–14.6 |
| 4x | 1366x768 | low | 3 | 56.1–56.6 | 16.7 / 16.8 / 33.3 | 500–533 | 0.2–0.4% | 13.5–14.1 |
| 4x | 1920x1080 | high | 3 | 38.8–39.3 | 16.7–16.8 / 33.4 / 33.4–33.5 | 517–567 | 4.9–7.4% | 21.6–21.7 |
| 4x | 1920x1080 | medium | 3 | 52.0–54.7 | 16.7 / 16.8–33.4 / 33.4 | 517–533 | 0.8–0.9% | 15.6–16.2 |
| 4x | 1920x1080 | low | 3 | 55.1–55.6 | 16.7 / 16.8 / 33.3–33.4 | 517–533 | 0.2–0.7% | 15.0–15.3 |
| 6x | 1366x768 | high | 3 | 26.4–27.4 | 33.3 / 50.0 / 50.1–66.6 | 750–833 | 23.6–26.1% | 29.0–29.9 |
| 6x | 1366x768 | medium | 3 | 35.9–37.8 | 16.7–33.3 / 33.4 / 33.4–50.1 | 767–783 | 5.3–12.6% | 21.1–21.8 |
| 6x | 1366x768 | low | 3 | 36.9–38.8 | 16.7–16.8 / 33.4 / 49.9–50.0 | 767–783 | 4.5–9.0% | 20.9–21.2 |
| 6x | 1920x1080 | high | 3 | 24.6–25.6 | 33.3–33.4 / 50.0–50.1 / 50.1–66.7 | 817 | 28.5–36.2% | 31.0–32.1 |
| 6x | 1920x1080 | medium | 3 | 34.5–35.9 | 33.3 / 33.4 / 50.0 | 783–817 | 7.8–12.5% | 22.1–22.8 |
| 6x | 1920x1080 | low | 3 | 29.6–36.2 | 33.2–33.3 / 33.4–50.0 / 33.4–50.1 | 783–933 | 9.4–17.3% | 21.9–26.5 |

**The blast** (levelled building plus two vehicle kills on one tick; the worst
frame is the collapse again, and the hit-stop and FX after it barely register
beside it):

| CPU | viewport | preset | n | fps | p50 / p95 / p99 ms | worst frame ms | frames > 33 ms | render submit p50 ms |
|---|---|---|---|---|---|---|---|---|
| 1x | 1366x768 | high | 3 | 57.3–57.5 | 16.7 / 16.7–16.8 / 16.8–33.4 | 167 | 0.4–1.3% | 4.9–5.3 |
| 1x | 1366x768 | medium | 3 | 57.5–57.8 | 16.7 / 16.7–16.8 / 16.8 | 150–167 | 0.4–0.9% | 3.6–4.6 |
| 1x | 1366x768 | low | 3 | 57.5–57.8 | 16.7 / 16.8 / 16.8–33.2 | 150 | 0.4–0.9% | 4.2–4.8 |
| 1x | 1920x1080 | high | 3 | 57.5–57.7 | 16.7 / 16.7–16.8 / 16.8–33.4 | 150–167 | 0.4–0.9% | 4.2–5.0 |
| 1x | 1920x1080 | medium | 3 | 57.5–57.7 | 16.7 / 16.7–16.8 / 16.8 | 150–167 | 0.4% | 3.7–4.0 |
| 1x | 1920x1080 | low | 3 | 57.7 | 16.7 / 16.7–16.8 / 16.8 | 150 | 0.4–0.9% | 3.9–4.0 |
| 4x | 1366x768 | high | 3 | 38.7–40.6 | 16.7 / 33.4 / 66.6 | 550–567 | 7.1–9.6% | 19.1–19.9 |
| 4x | 1366x768 | medium | 3 | 50.5–51.3 | 16.7 / 16.7–16.8 / 33.4–50.1 | 533–550 | 1.5% | 13.6–14.2 |
| 4x | 1366x768 | low | 3 | 50.3–51.0 | 16.7 / 16.8 / 33.4–49.9 | 533–567 | 1.5% | 13.2–13.8 |
| 4x | 1920x1080 | high | 3 | 34.3–36.0 | 16.7 / 33.4 / 66.6–83.4 | 550–583 | 10.3–12.7% | 21.7–21.9 |
| 4x | 1920x1080 | medium | 3 | 48.1–50.3 | 16.7 / 16.8–33.3 / 33.4–83.4 | 533–650 | 1.5–2.1% | 15.3–15.9 |
| 4x | 1920x1080 | low | 3 | 49.8–50.8 | 16.7 / 16.8 / 33.3–50.1 | 550–567 | 1.0–1.5% | 14.7–15.0 |
| 6x | 1366x768 | high | 3 | 23.0–24.1 | 33.3 / 50.0–50.1 / 816.6–866.7 | 817–867 | 29.8–32.3% | 29.0–29.4 |
| 6x | 1366x768 | medium | 3 | 32.1–33.8 | 16.7 / 33.4 / 66.7–83.4 | 800–833 | 7.3–12.3% | 20.7–21.4 |
| 6x | 1366x768 | low | 3 | 33.5–34.5 | 16.7 / 33.4 / 66.6–83.4 | 750–833 | 10.3–14.1% | 20.5–20.6 |
| 6x | 1920x1080 | high | 3 | 21.4–22.3 | 33.3–33.4 / 50.1 / 833.3–850.0 | 833–850 | 31.1–40.9% | 31.1–31.6 |
| 6x | 1920x1080 | medium | 3 | 30.9–32.1 | 16.7–33.3 / 33.4 / 66.7–83.4 | 800–867 | 8.5–15.3% | 21.8–22.5 |
| 6x | 1920x1080 | low | 3 | 26.5–32.2 | 16.8–33.3 / 33.4–50.0 / 66.7–116.7 | 767–900 | 8.7–15.0% | 21.6–24.4 |

**Panning** (no collapse in the window, so this is the steady cost of moving
the camera):

| CPU | viewport | preset | n | fps | p50 / p95 / p99 ms | worst frame ms | frames > 33 ms | render submit p50 ms |
|---|---|---|---|---|---|---|---|---|
| 1x | 1366x768 | high | 3 | 60.0 | 16.7 / 16.7 / 16.8 | 17 | 0.0% | 4.9–5.4 |
| 1x | 1366x768 | medium | 3 | 60.0 | 16.7 / 16.7 / 16.8 | 17 | 0.0% | 4.0–4.5 |
| 1x | 1366x768 | low | 3 | 60.0 | 16.7 / 16.7 / 16.8 | 17 | 0.0% | 4.4–4.6 |
| 1x | 1920x1080 | high | 3 | 60.0 | 16.7 / 16.7–16.8 / 16.8 | 17 | 0.0% | 4.2–4.7 |
| 1x | 1920x1080 | medium | 3 | 60.0 | 16.7 / 16.7–16.8 / 16.8 | 17 | 0.0% | 3.9–4.1 |
| 1x | 1920x1080 | low | 3 | 60.0 | 16.7 / 16.7–16.8 / 16.8 | 17 | 0.0% | 4.1–4.3 |
| 4x | 1366x768 | high | 3 | 50.3–53.1 | 16.7 / 33.3–33.4 / 33.4 | 50 | 3.6–4.4% | 16.0–17.0 |
| 4x | 1366x768 | medium | 3 | 59.4–59.6 | 16.7 / 16.8 / 16.8 | 33–50 | 0.0–0.3% | 11.9–12.8 |
| 4x | 1366x768 | low | 3 | 59.6–59.7 | 16.7 / 16.7–16.8 / 16.8 | 33 | 0.2% | 11.5–11.9 |
| 4x | 1920x1080 | high | 3 | 42.3–43.6 | 16.7 / 33.4 / 33.4–33.5 | 50–67 | 9.4–11.4% | 20.3–20.7 |
| 4x | 1920x1080 | medium | 3 | 57.5–58.0 | 16.7 / 16.8 / 33.4 | 33–50 | 0.8–1.7% | 14.5–14.9 |
| 4x | 1920x1080 | low | 3 | 58.5–59.0 | 16.7 / 16.8 / 33.3–33.4 | 33–50 | 0.5–0.8% | 13.9–14.2 |
| 6x | 1366x768 | high | 3 | 31.3–34.2 | 33.3 / 33.4–49.9 / 50.0–50.1 | 67–800 | 20.3–23.8% | 24.4–24.9 |
| 6x | 1366x768 | medium | 3 | 45.1–46.5 | 16.7 / 33.4 / 33.4 | 50–83 | 7.0–8.0% | 18.4–18.9 |
| 6x | 1366x768 | low | 3 | 46.8–47.0 | 16.7 / 33.4 / 33.4 | 67 | 5.4–6.0% | 18.0–18.3 |
| 6x | 1920x1080 | high | 3 | 26.7–29.4 | 33.3 / 50.0–50.1 / 50.1 | 83–783 | 30.8–36.1% | 28.8–29.6 |
| 6x | 1920x1080 | medium | 3 | 39.9–41.4 | 16.7–16.8 / 33.4 / 33.4–33.5 | 83 | 11.2–13.7% | 20.5–21.4 |
| 6x | 1920x1080 | low | 3 | 41.3–42.5 | 16.7 / 33.4 / 33.4–33.5 | 67 | 9.6–12.0% | 20.2–20.8 |

Reading the three tables together:

- **Unthrottled, every preset holds 60 fps at both sizes** (a mission force, `umm_zeitoun_4_clearance`, not 300 units: the 300-unit frame is R1 at the top of this file) in the fight, blast
  and pan, and the only frames over 33 ms are the collapse.
- **At 4x the preset matters once.** `high` puts 4–13% of frames over 33 ms;
  `medium` and `low` hold 0.2–0.9% in the fight, 0–1.7% panning and 1–2% in
  the blast. The render submit time says why: `high` 16–22 ms, `medium`/`low`
  12–16 ms.
- **At 6x nothing holds 60.** `high` runs 21–34 fps with a fifth to two-fifths
  of frames over 33 ms; `medium`/`low` 27–47 fps with 5–17%. `medium` and
  `low` cannot be told apart in any of these three windows (their ranges
  overlap everywhere).
- **The viewport moves submit by 1–2 ms on Metal** (1920x1080 over
  1366x768), which is enough to matter only at the margin: panning at 4x on
  `high` it is 4% of frames over 33 ms against 11%.
- The sim kept 0.89–1.00 of real time at 4x and 0.84–1.00 at 6x (ticks per
  wall second over 20): the 20 Hz sim holds except across the collapse's
  freeze, where `MAX_ACC_MS` drops the backlog.

### Frame time with no GPU (SwiftShader, CPU 1x)

n=3 per cell, 18 boots. A frame here is so long that the 10 s fight window
saw only 2–8 intervals and the 4 s blast window 0–3, so these are small
samples and the table gives what the windows did see:

| viewport | preset | fight fps | fight interval p50 | pan fps | worst frame seen |
|---|---|---|---|---|---|
| 1366x768 | high | 1.1–1.4 | 600–933 ms | 1.0–1.6 | 4.6 s |
| 1366x768 | medium | 1.1–1.6 | 533–783 ms | 1.1–1.9 | 4.7 s |
| 1366x768 | low | 1.4–1.8 | 483–683 ms | 1.4–1.9 | 3.8 s |
| 1920x1080 | high | 0.8–1.0 | 1,367–1,550 ms | 0.6–0.8 | 7.8 s |
| 1920x1080 | medium | 0.7–1.0 | 1,167–1,783 ms | 0.7–0.9 | 5.6 s |
| 1920x1080 | low | 0.9–1.3 | 917–950 ms | 1.0–1.1 | 4.1 s |

Render submit stayed 6–20 ms median, so the seconds are the software
rasteriser, in the GPU process, not the game's JavaScript. The sim fell to
0.15–0.46 of real time (the accumulator cap drops what a frame cannot run), so
the battle also plays in slow motion. `low` is the best
row and still under 2 fps. This is the player whose browser has hardware
acceleration off or a blocklisted driver -- the renderer string says so
(`SwiftShader`, `llvmpipe`, `Microsoft Basic Render Driver`), and a preset
cannot rescue them.

### The opening, and the auto-pick question

The first 8 s of untouched play after the first frame (2 s skipped), on the
mission's own opening view (`player_start`, the south edge of the map). This is
the only signal a rule that decides early can have.

| CPU | viewport | preset | n | fps | p50 / p95 / p99 ms | worst frame ms | frames > 33 ms | render submit p50 ms |
|---|---|---|---|---|---|---|---|---|
| 1x | 1366x768 | high | 3 | 49.6–55.5 | 16.7 / 33.3–33.4 / 33.4 | 34–50 | 0.9–2.3% | 5.4–5.7 |
| 1x | 1366x768 | medium | 3 | 59.5–60.0 | 16.7 / 16.7 / 16.8 | 17–33 | 0.0–0.4% | 4.2–4.3 |
| 1x | 1366x768 | low | 3 | 58.6–60.0 | 16.7 / 16.7–16.8 / 16.8–33.3 | 17–117 | 0.0–0.4% | 4.2–4.4 |
| 1x | 1920x1080 | high | 3 | 33.1–36.6 | 33.3 / 33.4 / 50.0–50.1 | 50–83 | 9.5–14.6% | 6.5–15.6 |
| 1x | 1920x1080 | medium | 3 | 47.0–56.1 | 16.7 / 33.3–33.4 / 33.4–49.9 | 33–67 | 1.3–5.3% | 4.3–4.9 |
| 1x | 1920x1080 | low | 3 | 53.2–55.9 | 16.7 / 33.3–33.4 / 33.4–50.1 | 50–67 | 1.6–3.8% | 4.3–4.5 |
| 4x | 1366x768 | high | 3 | 32.7–36.9 | 33.3 / 33.4–50.0 / 50.0–50.1 | 50–67 | 9.8–16.9% | 23.5–26.6 |
| 4x | 1366x768 | medium | 3 | 47.4–57.6 | 16.7 / 16.8–33.4 / 33.4–33.5 | 33–50 | 0.2–4.5% | 13.6–17.7 |
| 4x | 1366x768 | low | 3 | 52.1–59.9 | 16.7 / 16.8–33.4 / 16.8–33.4 | 33–50 | 0.2–3.1% | 11.9–15.8 |
| 4x | 1920x1080 | high | 3 | 28.4–33.4 | 33.3 / 33.4–50.0 / 50.0–66.6 | 50–83 | 13.9–25.2% | 26.1–29.6 |
| 4x | 1920x1080 | medium | 3 | 41.7–45.3 | 16.7 / 33.4 / 33.4–50.0 | 50–67 | 2.8–6.0% | 18.6–19.3 |
| 4x | 1920x1080 | low | 3 | 43.6–49.8 | 16.7 / 33.4 / 49.9–50.0 | 50–67 | 2.5–7.8% | 17.5–19.3 |
| 6x | 1366x768 | high | 3 | 29.3–29.9 | 33.3 / 33.4–50.0 / 50.1–83.3 | 67–500 | 10.6–25.5% | 25.6–29.2 |
| 6x | 1366x768 | medium | 3 | 41.0–47.3 | 16.7 / 33.4 / 33.4–66.6 | 34–517 | 3.2–5.2% | 17.9–20.0 |
| 6x | 1366x768 | low | 3 | 48.1–51.6 | 16.7 / 33.3–33.4 / 33.4 | 33–50 | 0.5–1.3% | 17.2–18.2 |
| 6x | 1920x1080 | high | 3 | 20.3–22.5 | 49.9–50.0 / 66.7 / 83.3–116.7 | 83–500 | 55.3–64.8% | 39.1–40.0 |
| 6x | 1920x1080 | medium | 3 | 27.3–30.5 | 33.3 / 50.0–50.1 / 50.1–66.8 | 50–500 | 20.5–23.0% | 28.1–28.5 |
| 6x | 1920x1080 | low | 3 | 32.4–34.9 | 33.3 / 33.4–50.0 / 50.0–50.1 | 50–533 | 7.9–16.2% | 23.1–27.3 |

Three supplementary readings at the same view, Metal 1x, because the
1920x1080 @1x `high` row above is GPU-bound on the measuring machine (render
submit 6–16 ms, interval median 33 ms):

| condition | n | fps | frames > 33 ms | render submit p50 |
|---|---|---|---|---|
| 1920x1080 @1x high, window 20–28 s after first frame (not 2–10) | 3 | 38.7–45.2 | 7.8–13.6% | 5.9–6.4 ms |
| 1920x1080 @1x high, the same 2–10 s window, a later session | 2 | 48.6–51.1 | 3.2–3.6% | 5.7 ms |
| 1920x1080 @1x medium, that later session | 2 | 58.1–59.5 | 0.2% | 4.2–4.6 ms |
| **1440x900 @2x high (a Retina Mac)** | 3 | **30.8–33.5** | **11.2–17.6%** | 6.5–6.8 ms |
| 1440x900 @2x medium | 3 | 40.8–42.8 | 5.3–7.1% | 4.8–4.9 ms |
| 1440x900 @2x low | 3 | 47.9–55.9 | 0.4–4.2% | 4.2–4.4 ms |

**These disagree, and the disagreement is the finding.** The same view, same
preset, same build read 33–51 fps across three sessions (8 runs), and a
fourth reading through a different probe (a page-side rAF loop used for the
layer A/B below) read 58–59. The CPU load average was 2.2–7.2 throughout and
does not track it; the GPU was shared with other sessions' browsers, which the
load average cannot see, and that is the surviving explanation. It is not a
start-up transient: the 20–28 s window reads the same as the 2–10 s one. So
**an opening measurement on a machine whose GPU is shared is a weak witness**,
which is why the declined rule below waited for two slow openings in a row.

What separates the cells is the ambient-occlusion pass: at every condition
where the opening is slow at `high`, `medium` takes most of the slow frames
away. A debug-layer A/B at that view (Metal 1x, 1920x1080, 3 s per layer, n=1)
ran in the fast fourth session and so could not attribute the slow sessions'
cost: `high` read 57.7–59.0 fps with every layer shown and no hidden layer
moved it by more than ~2 fps; `medium` read 60.0 throughout.

### Boot

From the same boots, the same loop as `perf:load` (deploy clicked as soon as
it can be). "Deploy ready" is the loading bar's `ready` state; "first frame"
is `window.__lions` existing after the click. Cold HTTP cache, localhost (no
network cost):

| condition | n (both viewports, 3 presets x 3) | deploy ready | first frame |
|---|---|---|---|
| Metal 1x | 18 | 0.79–0.92 s | 1.34–1.51 s |
| Metal 4x | 18 | 2.13–2.45 s | 3.51–4.04 s |
| Metal 6x | 18 | 3.03–3.40 s | 4.88–5.40 s |
| SwiftShader 1x | 18 | 4.56–6.17 s | 7.43–18.81 s |

The preset does not move boot on Metal (every per-preset range overlaps).
`pnpm perf:load` itself, `umm_zeitoun_4_clearance`, 1366x768, production
build, cold, n=3 each: **1x** deploy ready 0.80–0.87 s, first frame
1.41–1.50 s (45.3–47.3 MiB before first frame); **6x** 3.10–3.20 s and
5.16–5.24 s (40.3 MiB); **6x behind a 20 Mbit/s, 20 ms link** 14.19–14.23 s
and 15.95–16.08 s (29.5 MiB). On a slow machine on a home connection the
network, not the CPU, is most of a 16 s boot. The byte count falls as the CPU
slows because fewer late loads land before the first frame, not because less
is fetched.

### Where the time goes on `low` (CPU profile)

`--profile` on the DEV server (so names survive), Metal, CPU 4x, 1366x768,
n=1 per preset, V8 sampling every 500 µs (the profiler's own overhead is in
these numbers; the profiled runs' frame rates sat inside the unprofiled
matrix's ranges, bar the collapse, which fell outside their fight window). Fight window, 10.6 s, ~630 frames at `low`; per-frame figures divide
by that count:

| cost | share of the window | per frame at 4x | what it is |
|---|---|---|---|
| the main render pass (`post-chain.ts` RenderPass: three.js traversal, culling, submission) | 53% (5.6 s) | ~8.9 ms | of which: `BatchedMesh.onBeforeRender` **1.7 ms** (per-instance frustum cull and sort of the decor and prop batches, run again for every pass that draws them: shadow, main, AO pre-pass); matrix upkeep (`multiplyMatrices`, `updateMatrixWorld`, `Matrix4.toArray`) **~1.8 ms**, for every object every frame -- nothing in `packages/render` sets `matrixAutoUpdate = false`; `bufferSubData` 0.6 ms; the rest is per-object submission |
| animated infantry (`updateMeshUnits` > `updateSquad`, the `AnimationMixer` and the squad rig) | 17% (1.7 s) | ~2.8 ms | every figure's mixer and bone pose every frame, visible or not |
| overlays (`updateOverlays`: zone bands, rings, HP) | 4% | ~0.6 ms | `pushZone` re-samples the ground height each frame |
| FX (`updateFx`) | 2% | ~0.4 ms | |
| the sim (`sim.tick`) | under 1% | | |
| the ambient-occlusion pass, **`high` only** | 23% of `high`'s window | **~5.5 ms** | a second submission of every occluder for the normals pre-pass |

The blast window adds one more line: **`rebuildTerrain` took 0.92 s of the
4.9 s window** under the profiler (`composeTerrain` 0.48 s -- the scatter
rebuild and its tone quantising; `buildControlMap` 0.21 s and its
`surfaceWeightsAt` / `roadDistanceAt` samplers), all inside one task.

### Ranked fixes (proposals; none built)

Ranked by milliseconds saved times the inverse of the risk. Each wants the
golden gate's verdict before it lands, since each touches what draws.

| # | fix | saves (4x CPU) | risk | owner |
|---|---|---|---|---|
| 1 | **Make a collapse not rebuild the map.** Rebuild only the dirty rectangle the footprint touches (the follow-up `CLAUDE.md` already names for `buildControlMap`), or split the full rebuild across frames behind the collapse shroud that already covers the swap | most of **500–640 ms** off one frame per collapse (0.75–0.93 s at 6x, 0.14–0.18 s unthrottled): the only stutter found | medium-high: incremental terrain has to match the full rebuild at the seams | `render-vfx` |
| 2 | **Cull and sort the static decor and prop batches once per frame, not once per pass**, or turn `sortObjects` off on them (opaque, depth-tested: the picture is unchanged; only early-z order moves) | ~1.0–1.7 ms a frame | low | `render-vfx` |
| 3 | **`matrixAutoUpdate = false` on static objects** (terrain, buildings, decor, props; `updateMatrix()` once at build) | up to ~1.8 ms a frame (an upper bound: some of that upkeep is the moving units') | low-medium: anything later moved must call `updateMatrix()` or it silently stops moving | `render-vfx` |
| 4 | **Animation LOD**: skip or halve mixer updates for figures off screen or under fog | ~1–2 ms a frame in a big fight | medium: a figure must not pop when it comes into view | `render-vfx` |
| 5 | The AO pass on slow machines: a player's own choice of `medium` (the auto step-down was declined, below) | ~5.5 ms a frame | none to correctness; a visible loss of contact shadow | the player |

Fixes 2 and 3 together are ~3 ms a frame at 4x, about a fifth of `low`'s
render submit there; fix 1 is the one that changes the §22 verdict.

### The automatic quality step-down (built, measured, declined)

**Lead ruling, 2026-10-10: "Nothing automatic."** `high` stays the default and
only the player changes the preset. The rule below was built on the
`perf/low-end` branch (PR #507), tested and walked, and then removed from it
before merge. It is recorded here so the next proposal does not start from
zero.

**What it was.** It watched a mission's opening (8 s of presented frames, 2 s
after the first) and called it slow when 5% or more of the intervals were
longer than 33.4 ms. Two slow openings in a row at the same preset lowered the
SAVED preset one step (`high` -> `medium` -> `low`) for the next mission. It
never raised. It never changed a running mission. It was never armed over a
quality picked in Settings (a `video.qualitySource` field). A hidden tab voided
the sample, and tool browsers were pinned out of it. Walked on the production
build at 6x CPU, 1920x1080: boot 1 recorded a strike (19% of 213 opening
frames slow), boot 2 lowered `high` to `medium` (16% of 263), boot 3 at
`medium` wrote nothing.

**Why it was declined: it would fire on the lead's own machine.** The 5% line
separated the throttled cells as intended: `high` at 4x and 6x read
9.8–64.8%, `medium` at 4x on 1366x768 read 0.2–4.5%. But an M3 Pro on a Retina
screen (1440x900 @2x) reads **11–18% at `high`** in the heaviest opening. So
two missions in, the reference machine's default would have become `medium`.
`medium` there reads 5–7%, so two missions later it would have become `low`.
At 1920x1080 @1x it fired in some sessions and not others (3–15% across three
sessions; see "The opening"). The rule was working as measured. The trouble is
that what it measured includes the machine everyone judges the game on.

What stays from it: the opening table above is the evidence any future
automatic rule must be read against. If one is revisited, start from the
Retina rows.

### Recommendation

1. **Fix the collapse stall** (ranked fix 1) before calling §22 "Visible
   stutters" met: it is preset-independent, it happens in ordinary play (a
   building fell inside the heaviest mission's opening fight in every matrix
   run), and it is 0.5–0.9 s on a slow CPU.
2. **Take fixes 2 and 3** together as one low-risk renderer pass: ~3 ms a
   frame at 4x, no visible change. (In progress in a separate PR at the time of
   writing.)
3. **The AO default stays `high`** (the lead's ruling above). The lever a slow
   machine has is the player's own: a one-line Settings hint naming the trade
   ("High adds ambient occlusion, the most expensive effect; Medium if the game
   stutters"). This is a string change, proposed and not built.
4. **Detect a software renderer at boot and say so** (`SwiftShader`,
   `llvmpipe`, `Microsoft Basic Render Driver` in the unmasked renderer string,
   already read by the feedback context): "Your browser is drawing without the
   graphics card; turn on hardware acceleration." Proposed, not built: it is a
   visible notice, and the copy is the lead's.
5. **A resolution cap per preset** for the GPU-bound case (`low` at pixel
   ratio 1, `medium` at 1.5): the Retina rows say fill, not submission, is the
   cost there. Not measured beyond those rows; it wants its own A/B.

### What this does not measure

- **A real low-end machine, or any integrated GPU.** CPU throttling slows only
  the main thread; SwiftShader is far below any real GPU. An Intel UHD-class
  laptop sits somewhere between "Metal 4x" and "SwiftShader" and could be
  fill-bound at `high` in a way the Metal rows cannot show. The tester cohort
  (#302) is where that number comes from, and the feedback context already
  records the GPU string and the preset.
- **Missions other than `umm_zeitoun_4_clearance`**, larger fights than its
  ~30 units, or the 300-unit GDD target under throttling.
- **Mobile or touch**, and display rates other than 60 Hz.
- **The menu, the campaign board and the garage** under throttling.
- **Long sessions**: GC was under 0.5% of every profiled window, but no window
  was longer than 10 s.

## A collapse splices the terrain; static upkeep once per view (2026-10-10)

The fixes ranked 1-3 in the low-end assessment (PR #507, "Low-end": a
building collapse was the only stutter, 141-175 ms unthrottled and 499-643 ms
at 4x CPU, all of it a full `rebuildTerrain`).

**What changed.**

- **The collapse is a splice** (`terrain/tiled-mesh.ts`, `terrain/incremental.ts`).
  `buildGround`/`buildScatter` are tile emitters that record where each tile's
  vertices and indices start; a rebuild diffs the new draw mask, cover, terrace
  flag and smooth-field source against the last build, re-emits the changed
  tiles grown by `SPLICE_RADIUS_TILES` = 2 (Catmull-Rom's support), and copies
  the rest with their indices shifted. The control map rewrites in place only
  the texels within `CONTROL_SPLICE_MARGIN_TEXELS` = 4 of a changed tile
  (0.2 tile of edge bend + 0.25 of band = 0.45 tile); a road or ridge tile
  changing builds it whole. **Byte-identical to a full build**: swept once over
  every structure of every shipped map, 1,724 single collapses, 0 differences;
  one tile narrower differs on 13 relief maps and one texel narrower on 25 maps,
  so both margins are tight. `packages/app/src/terrain-splice.test.ts` keeps
  chains of real collapses equal to full builds and one witness per margin.
- Two costs that only showed once the splice removed the bulk: `toGeometry`'s
  `Math.pow` sRGB decode (a byte table now, same bits, ~12 ms at 4x off a
  collapse), and a **shader compile**: disposing the replaced decor and prop
  batches' materials before the new ones drew released their program, and the
  new batch recompiled it (38 ms in `getProgramInfoLog` at 4x). They are
  disposed after the next draw now.
- **Decor and prop batches cull and sort once per view** (`terrain/batch-cull.ts`):
  the draw list is kept per camera matrices, so the AO pre-pass reuses the main
  pass's and the fixed shadow box reuses its own, frame to frame.
- **Static objects stop recomposing matrices** (`static-matrix.ts`): the scene no
  longer forces a multiply onto every child, and terrain, structure boxes, decor,
  props, standing buildings and settled wrecks are frozen where they are built.

**Measured** with PR #507's `low-end.ts` harness (copied in, unchanged but for
its imports), production build, Apple M3 Pro, Metal, headless Chromium,
1366x768 @1x, `high`, `umm_zeitoun_4_clearance`, music off. Base is `origin/main`
97e8e5f5 from its own worktree, interleaved run by run with this branch. **The
machine was shared and loaded** (1-minute load 6-20, against 2-3 for PR #507's
matrix) and the display ran at 120 Hz in some runs, so frame-interval
percentiles are noisier than #507's; the collapse task and render submit are
the robust readings.

| | base | this branch |
|---|---|---|
| collapse long task, 4x CPU | 531-583 ms (n=3, load ~3); 602-726 ms (n=5, load 8-17) | 95-178 ms (n=5, load 6-17; 95-103 at load <= 12) |
| collapse long task, 1x | 163-172 ms (n=3, load ~3); 167-228 (n=3, load 9-15) | none over 50 ms (n=2, load 6-11); 104 ms (n=1, load 20) |
| render submit p50, 4x, fight | 25.3-28.8 ms, mean 26.5 (n=4) | 22.4-26.9, mean 24.5 (n=4) |
| render submit p50, 4x, pan | 21.2-24.8, mean 22.9 (n=4) | 19.4-23.7, mean 21.2 (n=4) |
| render submit p50, 4x, opening | 21.0-24.0, mean 22.4 (n=4) | 18.1-21.9, mean 19.9 (n=4) |
| draw calls at the fight | 769-783 | 769-771 |

What is left in the 4x collapse frame (profiled, dev server): ~25 ms in
`rebuildTerrain` (decor and prop placements recomputed whole, ~6 ms; the
splices ~5; `toGeometry` ~5; the decor batches rebuilt ~5), the next draw's
uploads, and the sim's own `recomputeFields` (~9-19 ms at 4x, sim side, out of
scope). The decor placements are not spliced: the clump rule drops members by
the tile they land on, so a splice would need `decor-place.ts` restructured for
~1 ms unthrottled.

### Decor placements splice too (2026-10-10)

`decor-place.ts` is now three per-tile emitters (terrain decor, grass and
sand, the highland open-ground pass), and `buildDecorPlacements` records where
each SOURCE tile's placements start in each pass -- the order
`decorPlacements` always returned. `spliceDecorPlacements` re-emits the dirty
source tiles and copies every other tile's placements, the same objects.
The clump rule is no obstacle once a placement is keyed by the tile that
PUSHED it rather than the tile it lands on: a member lands at most a tile from
its source (`CLUSTER_R_MAX` 1.2; a highland chip 1.25), reads that tile's
blocked/cover/boulder/decor, and stands on the smooth field two tiles further
-- so the margin is `DECOR_SPLICE_RADIUS_TILES` = 3, one wider than the
ground's. `composeTerrainFrom` also hands the placement its own surface rather
than letting it build a second one.

**Byte-identical**, measured by sweeping every structure of every shipped map
(33 maps, 1,724 single collapses) against a full placement: 0 differences at
3; at 2, 10 collapses on 6 relief maps (`beit_sahwan_2`, `khan_rafid_2`,
`qarn_hadid_2`, `umm_zeitoun`, `umm_zeitoun_2`, `wadi_halam_5`), every one a
clump member or chip at a different height; at 1, 77 on 17; at 0, 384 on 25.
The refactor itself was held against the previous `decorPlacements` on all 33
maps at densities 0.75 and 1, 0 differences. Node, unthrottled: full
placement 0.65 ms mean, splice 0.05 ms. `terrain-splice.test.ts` keeps decor
in every collapse chain (plus `beit_sahwan_2`'s 9 and `umm_zeitoun_2`'s 14
and 19, which radius 2 breaks) and one witness at radius 2.

**Measured** with `pnpm perf:lowend` (Apple M3 Pro, Metal, headless Chromium,
1366x768 @1x, `high`, `umm_zeitoun_4_clearance`, 4x CPU, music off), base
`origin/main` c4ac2fe5 from its own worktree, interleaved run by run, load
3-10. The blast window's long-task max (collapse plus two kills, production
build) does not resolve a change this size: base 79/69/89/87 ms, this branch
73/93/88 ms. The profile does (dev server, `--profile`, n = 3 each, sampled
every 0.82 ms, inclusive time in the blast window):

| | base | this branch |
|---|---|---|
| decor placements (`decorPlacements` / `spliceDecor`) | 5.9, 7.9, 5.6 ms | 1.8, 3.2, 1.7 ms |
| `composeTerrainFrom` | 22.3, 25.0, 20.2 ms | 19.8, 21.6, 15.7 ms |

Still whole on a collapse: the decor batches (`buildDecorMesh`, 3-11 ms at
4x in the same profiles) and the prop placements (2-5 ms), which sort every
candidate map-wide and space them under a cap, so a prop's acceptance is not a
function of the tiles near it.

## Held-ground income (F2, GH-183), 2026-10-15

What `MissionRuntime.stepIncome` costs per tick at the GDD's 300-unit target. **Tick cost, not frame
cost**: nothing here touches the renderer, so there is no frame-time number and no draw call. The
step does two kinds of work. Every tick, the presence test: since Task 11 `zoneStates`, ONE pass over
the living units through a per-tile zone bitmask (it was `zoneState` per zone, O(zones x units)). On a
recheck (every 20 ticks, on a `structureDestroyed`, and on any tick a zone's holder changes): a route
per held zone and for the convoy, and `corridorCut` over each route, O(living enemies x route tiles)
plus an O(units) contest scan for each enemy near a route. Since Task 11 a route is REUSED unless the
terrain or one of its ends changed: the runtime keeps a copy of `blockedVehicle`, `blocked` and the
elevation, compares them byte for byte at each recheck, and only a difference stales its flow fields
(one `FlowField.compute` per goal tile), zone starts, rears and routes. The cut test still runs at
every recheck. Same answers by construction, and the pins agree: the sim pins, `ECONOMY_PIN` and
`ECONOMY_PIN_RELIEF` (both fixtures carry two zones and a live convoy), `pnpm balance` and `pnpm
playtest` did not move.

### The instrument

`tools/src/perf/income-cost.ts`, report-only (no gate, not in CI). It builds the real `deir_amun_2`
map (48x48, two tunnel routes, a road, a camp at (21,35) as the rear) with `deir_amun_2_foothold`
cloned IN MEMORY (starting force, enemy, triggers and ROE emptied; four income zones
`pump_yard`, `hamlet`, `store_yard`, `the_wadi`; `supply_corridor` and a `supply_entry` at the
`store_road` marker, so a convoy of 29 tiles is live; the map's roads in `roadMask`), and **300 living
units**: 140 + 140 unarmed ground (`dozer_d9` and `digger_crew`, so nobody dies and the count holds)
and 10 + 10 `recon_drone` (air, which the presence test must skip). It wraps the prototype methods
`stepIncome`, `recheckCorridors` and `FlowField.compute` with a clock (TypeScript `private` is
compile-time only; the same trick as `sim-scaling.ts`) and moves its flappers by writing the sim's
position arrays between ticks, which a bench may do and the game never does. A run that did not
build its state throws rather than reading cheap: the end states are asserted, a flap scenario must
recheck on every measured tick (Task 11: a dead flapper rechecks on the cadence alone), and the bench
mission ending throws.
`pnpm --filter @lions/tools exec tsx src/perf/income-cost.ts [--scenario=N] [--runs=5] [--ticks=2000]`.

**`held4-interdict` was re-staged in Task 11.** Task 10's passes ran before the harness gained the
`roadMask` line; with the roads in, the routes are short and the zone occupants, spread over their
zones, contested every route tile, so the committed scenario threw "0 zones cut" on seeds 1001 and
1003. Each zone's 20 occupants now stack on its tile farthest from the routes, and half the enemy
stack stands 6.5+ tiles from them: every zone and the convoy end interdicted, on every seed. It is
therefore MORE adversarial than the scenario Task 10 measured (half the stack is uncontested, so half
the contest scans run the whole unit list), and its Task 10 row below is not comparable with it.

### Task 11: before and after, one machine, interleaved

**Conditions.** Apple M3 Pro, 12 cores, macOS (Darwin 27.0.0), node v25.9.0 under tsx, no browser, no
GPU, **a shared machine with other sessions running** (1-minute load 14.6-21.6 during the run,
16:34-16:45 IDT). Harness and "after" sim at `53282f8f`; "before" = the same harness over the sim
sources of `92b0189a` (`mission.ts`, `income.ts`, `corridor.ts` copied in per run), so only the sim
differs. Per scenario, before and after alternate, two rounds, 3 runs of 2,000 timed ticks (+200
warm-up) each: 6 runs a cell. Microseconds; `performance.now()`; the `control` (no zones, no convoy)
reads 0.6-2.5 us mean, the wrapper's floor. Budget 50,000 us a tick. Raw: the task-11 scratch
`ab/{before,after}-<scenario>-r{1,2}.json`.

| Scenario | Before: mean / median-based amortised | After: mean / median-based | Recheck tick median, before -> after | Field computes a recheck |
|---|---|---|---|---|
| `mixed`: 1 held by side 0, 1 contested, 1 held by side 1, 1 empty | 65-91 / 58-64 | **20-27 / 16-17** | 493-589 -> 77-88 | 2 -> 0 |
| `held4-clean`: side 0 holds all four, nothing cut | 96-132 / 77-85 | **20-36 / 17-18** | 762-845 -> 111-120 | 3 -> 0 |
| `held4-scatter`: same, 140 enemies scattered | 95-184 / 78-85 | **22-43 / 18-21** | 782-884 -> 136-155 | 3 -> 0 |
| `held4-interdict`: every line interdicted, half the stack uncontested | 179-273 / 169-206 | **107-131 / 100-113** (one run 301 / 205 under a load spike) | 2,526-3,322 -> 1,752-2,005 (3,786) | 3 -> 0 |
| `flap-one`: one zone empty <-> held each tick | 614-1,984 / 597-1,154 | **120-589 / 101-160** | (every tick) | 2.5 -> 0 |
| `flap-swap`: one zone side 0 <-> side 1 each tick | 615-876 / 592-694 | **110-142 / 95-102** | (every tick) | 2.5 -> 0 |
| `flap-all`: every zone empty <-> held each tick | 506-681 / 575-644 | **80-130 / 94-102** | (every tick) | 2 -> 0 |

**Is amortised under the 0.1 ms line now?** For every steady state but the adversarial one, yes, with
room: **0.02-0.04 ms a tick** on the mean, 0.016-0.021 on the median (0.04-0.09% of the budget),
about 4x below the before column. The presence test (the non-recheck tick) fell from 35-45 us to 11-17 us, the
recheck from 0.5-0.9 ms to 0.08-0.16 ms, and `FlowField.compute` from 2-3 calls a recheck to none.
**`held4-interdict` is not: 0.10-0.13 ms a tick** (median-based 0.100-0.113), because what is left of
its recheck (1.75-2.0 ms, no field computed) is the cut test itself: 140 enemies within 2 tiles of five
lines, half of them uncontested, so each runs `nearRoute` over every route and an O(300) contest scan.
That is the cost `corridorCut` was specified to pay at every recheck and Task 11 left it as it was.
**A flapping holder** now costs a cut test a tick, not a Dijkstra: **~0.1 ms a tick** on the median
(0.095-0.16), 6x less, and it allocates nothing per tick but the `zoneHolder` / `corridor` events
themselves (a reused route is the same object; `structureExit` is read only when the anchor or the
terrain changed; the vents are copied once).

The tail: p99 over a run (a recheck tick) went 1.0-1.7 ms -> 0.14-0.33 ms in `held4-clean` and
0.6-0.9 -> 0.12-0.20 in `mixed`. The single worst tick of a run still reaches 0.4-21 ms after (1-123
ms before). This run's `control`, which does no income work, read a worst tick of 0.02-1.7 ms (19.6
ms in Task 10's passes), so a single spike is still not attributable to the step: unresolved, as
Task 10 left it (`node --trace-gc` then: longest scavenge 3.76 ms).

### Task 10's reading (before Task 11, for the record)

Measured at `752e78d0`'s harness without the `roadMask` line (so on the flow routes, and with the old
interdict staging), three passes, 5 runs of 2,000 ticks, load 11-44: amortised **0.07-0.15 ms a tick**
on the mean (quiet pass 0.09-0.10), 0.06-0.12 on the median; presence test 38-45 us a tick (4 zones x
300 units); a recheck 0.53-0.94 ms median steady and 1.1-2.4 ms interdicted, ~80% of it
`FlowField.compute` (2-3 computes, ~0.2-0.3 ms each); a flapping holder ~0.7 ms a tick on the median
when quiet (1.2-1.4 loaded), allocating a route per recheck. Its remedy -- fields reused while the
mask holds, and one pass for the presence test -- is what Task 11 built (the mask is compared byte
for byte rather than versioned on `structureDestroyed`, so a mask change no event announces is seen
too, and routes, starts and rears are cached as well as fields).

### Still not built

The cut test's contest scan (O(units) per enemy near a route, per line) is what keeps the adversarial
case at 0.1 ms. A per-recheck tile grid of the holder's living ground units would make each contest
query O(contest-radius tiles) instead of O(units) with the same answers; not built: four missions now
author zones (lead-approved 15 Oct) and the measured costs above are unchanged, and the steady cases
are a fifth of the line.

### What this does not measure

Open hostile vents (`hostileStocked` is O(units) per open stocked route per cut test; the bench has
none open: bounded by routes x zones x N, not measured); routes longer than 29 tiles (the cut test
scales with route length; the longest on this map are 18-29); maps other than 48x48; side 1 holding
zones against a rear (side 1 has no camp in the bench, so its zones are never cut and never routed);
a terrain change (a structure falling) inside the measured window: that recheck pays the old cost
once (fields, starts, rears and routes recomputed), and none of the scenarios fells one; the renderer
(the zones' display is Lane A's, WP-S-F #184).

## Defilade T4: bloom and flipbook (GH-705, 2026-10-21)

What the selective HDR bloom (`three/bloom.ts`, D1/D8) and the instanced flipbook
(`units/flipbook-fx.ts`, D6/D7) cost, main (`f3329631`) against the branch (`feat/defilade-t4` at
`9de4f669` plus this task's harness flags; no renderer code changed in this task).

### Conditions

- Apple M3 Pro, ANGLE/Metal (confirmed through `WEBGL_debug_renderer_info` on every run), headless
  Chromium, one browser at a time, music off, CSS 1440x900 at DPR 2 (drawing buffer 2880x1800).
- `tools/src/perf/render-frame-cost.ts` on `?sandbox=beit_sahwan_outskirts&sur&civ`, two dev servers
  started once (`--attach`): main from a detached worktree on :5182, the branch on :5181. New flags,
  this task: `--quality=` seeds the preset before boot (read back from `lions.settings` and printed);
  `--hide=bloom` hides the `bloom` debug layer (the pass's `enabled`, which nothing per frame
  re-asserts); `--stress` adds two rows at (26,22) zoom 1.6: the view frozen (`frame(1, 0)`), then the
  same after 24 Grad landings (`spawnShellLandingAt('rocket', ...)`, a 6x4 lattice at 1.5-tile spacing)
  aged 250 ms of FX time, frozen. The branch's stress row read **432 live flipbook instances** on every
  run; main has no flipbook.
- 3 presets x 3 runs, interleaved main / branch / branch bloom-off per preset per round (24 runs,
  22:31-23:12 IDT). The driver waited for the 1-minute load average to fall under 6 before each run
  (up to 15 min). **Load at the start of each run: 4.15-5.98**, except one run (`branch-nobloom-high`
  round 3) that started at **22.56** after the wait expired; it was re-run at load **3.04** (the
  quiet reading is the one tabulated). A confirming medium pair ran at load 3.85 (main) and 3.36
  (branch). Raw logs: `.superpowers/sdd/plan/task-8-perf/runs.log` (git-ignored), with the driver
  and parser beside them.
- `cpu` is `renderer.frame()` wall time; `gpu` brackets it with `gl.finish()` (see the harness header:
  on this platform the two agree and cannot split submission from fill). Each cell is the range of the
  per-run medians (240 / 120 frames each) over 3 runs.

### Frame time, median ms (`gpu` column; `cpu` agrees within ~1 ms)

| preset | view | main | branch | branch, bloom hidden |
|---|---|---|---|---|
| high | (5,22) z2.5 | 12.8-13.1 | 14.2-16.0 | 12.2-13.2 |
| high | (22,24) z0.5 | 12.8-13.1 | 14.6-16.0 | 12.1-12.9 |
| high | (26,22) z1.6 | 12.5-13.0 | 13.8-15.4 | 12.0-12.9 |
| medium | (5,22) z2.5 | 2.6-3.4 | **10.4-11.0** | 2.8-3.6 |
| medium | (22,24) z0.5 | 3.5-4.2 | **10.4-11.0** | 3.8-4.2 |
| medium | (26,22) z1.6 | 2.8-3.6 | **10.4-11.1** | 2.7-3.0 |
| low | (5,22) z2.5 | 2.6-3.0 | 2.3-2.9 | (no bloom on low) |
| low | (22,24) z0.5 | 3.8-4.0 | 3.5-4.1 | |
| low | (26,22) z1.6 | 2.6-2.9 | 2.7-3.0 | |

`gpu` p95: high 13.8-15.2 (main) against **22.4-27.6** (branch) and 13.1-15.1 bloom hidden; medium
3.6-5.8 against 13.6-16.3 and 3.7-5.9.

### Draw calls and programs (identical on every run)

| preset | views (5,22) / (22,24) / (26,22) | main | branch | branch, bloom hidden | programs main -> branch |
|---|---|---|---|---|---|
| high | calls | 310 / 497 / 365 | 323 / 510 / 378 | 310 / 497 / 365 | 51 -> 60 |
| medium | calls | 246 / 344 / 268 | 259 / 357 / 281 | 246 / 344 / 268 | 43 -> 52 |
| low | calls | 243 / 341 / 265 | 243 / 341 / 265 | -- | 40 -> 41 |

Bloom is **+13 draw calls** where it is built (bright pass, 5 mips x 2 separable blurs, composite,
blend) and +0 on `low`. Programs at boot: +1 on every preset, `low` included (not attributed: present
before any effect has spawned), plus +8 on `high`/`medium`, which matches the bloom's own eight
materials (high pass, five blur kernels, composite, blend) and stays with the pass hidden. Separately,
on the branch only, the first stress landing compiles one more program (main's landings compile
none).

### The flipbook stress: 24 Grad landings, 250 ms in, frozen (zoom 1.6)

| preset | main: control -> stress | branch: control -> stress | bloom hidden: control -> stress |
|---|---|---|---|
| high, gpu median | 12.6-13.0 -> 12.7-13.2 (+6 calls) | 13.8-15.7 -> 15.1-16.8 (+2-3 calls) | 11.9-12.6 -> 13.2-13.9 (+2-3 calls) |
| medium, gpu median | 2.7-3.4 -> 2.9-3.5 (+6) | 10.5-11.0 -> 11.9-12.1 (+2) | 2.7-3.2 -> 2.8-3.1 (+2) |
| low, gpu median | 2.2-2.9 -> 2.6-2.8 (+6) | 2.4-3.0 -> 2.3-2.5 (+2) | -- |

24 landings add **2-3 draw calls** on the branch (the flipbook's two meshes, and a third on some
runs, with and without bloom) where main's fireball meshes and puffs added 6. The burst adds about
**+1.2 ms** at `high` (432 live billboards over a 2880x1800 buffer) and nothing measurable at `medium`/`low` with bloom hidden. With bloom on, the same burst also blooms, +1.1-1.4 ms.

### Memory (`pnpm perf:memory`, its own server, Metal, 1400x900 @1x, 120 s a mission)

Branch with `--gate`: **every budget met, exit 0** (load 4.00 at start). GPU ledger, main -> branch:
menu 227.9 -> 230.2 MiB, `qarn_hadid_3_clearance` 913.3 -> 915.5, `umm_zeitoun_4_clearance`
911.6 -> 913.8, `khan_rafid_3_clearance` 889.9 -> 902.9; JS heap + ArrayBuffers within 1 MiB on every
row; no leak on leaving (GPU +0.0 MiB over the first menu). One run each, so the 13 MiB on
`khan_rafid_3_clearance` is not separated from what that mission happened to spawn (the two 1024^2
atlases with mips are ~10.7 MiB once uploaded).

### Reading, and what the lead must decide

1. **Bloom on `medium` reads +7.5 ms in this harness, and that reading is dominated by a
   render-target-switch cliff** (follow-up below): the same frame without bloom crosses it with four
   extra colour clears of tiny targets. The pass's own work, read on `high` where main and the branch
   both already read high, is about +1.3-1.5 ms. **What the live game pays on `medium` in GPU time is
   UNMEASURED**: the 60 Hz rAF check is capped (a 10 ms GPU frame also passes) and its `frame()`
   figure is CPU submission, and spacing the harness's frames 16 ms apart still read 3.3 -> 8.9-9.4
   ms, so the cliff may be real cost that 60 Hz headroom hides. **Ruled 22 Oct 2026: bloom is OFF on `medium`** (kept on `high` at quarter resolution, off on
   `low`) until a GPU-timer measurement confirms the medium cost.
2. **The flipbook is cheaper than what it replaced in draw calls** (+2-3 against +6 for 24 landings) and
   costs ~1.2 ms of fill at `high` for a 432-billboard burst; nothing else in a quiet frame moves.
3. **Open: the `aftermath` census is RED** (`pnpm perf:bloom-census --aftermath=only`, Task 7). At
   tick 300 the sandbox force is firing, and seven small-arms muzzle-flash `PointLight`s
   (`units/flash-light.ts`, unchanged since main) light the frame's corner: pre-bloom max **2.99-3.26
   lit against 0.69 with the lights hidden** (`medium` DPR 1, `high` DPR 1 and 2). Decals and pale
   lips stay under 0.9. CI's gated `aftermath` frame will probably move and need a bless. The lead's
   two options: change the scenario so nothing fires at the capture tick, or accept a named exemption.
   The 0.9 ceiling was not raised.
4. **Open: the D2 muzzle-mesh HDR gains are unwitnessed.** Setting `muzzleCore/Mid/Outer` to 1 left
   `lavi_fire`'s bloom reading unchanged (54125 px / 26.7251) and the pre-bloom max at 6.53 either way;
   what blooms there is the muzzle light on the ground. The three zones are a triangle partition of one
   surface, drawn `depthTest: false` at one `renderOrder`, so "hidden inside the outer shell" is not
   the explanation. **Cause not established**; no toggle floor can witness those three gains today.

### Follow-up: what the `medium` +7.5 ms is made of (bisected, 2026-10-21)

Measured in one page per preset (Metal, DPR 2, the same sandbox and view (26,22) zoom 1.6), each
variant 150 frames off then 300 on, median of the last 200, `frame(1, 16)` + `gl.finish()` back to
back. **Load average 31-84 throughout** (another session's test run held the machine), so read the
contrasts, not the absolute numbers; every contrast below repeated on every run, but none was taken
on a quiet machine. Scripts: `.superpowers/sdd/plan/task-8-perf/bisect/` (git-ignored).

- **The onset is delayed.** Enabling the pass on `medium` reads 3.1-3.8 ms for the first ~30 frames,
  then 10.3-11.4 ms for as long as it stays on; off again, back to 3.0-3.7 within ~20 frames.
- **The pass's draws are not what moves it.** Skipping all 13 of its full-screen draws but keeping its
  `setRenderTarget` + `clear` calls: 9.6 ms. Each draw class alone (high pass, blend, blurs and
  composite) also reads 9.1-10.1; strength 0, 10.9. Replacing `render` with a no-op: 2.8.
- **What moves it is the number of DISTINCT render targets a frame switches between.** With the pass's
  `render` replaced by k colour-only clears of the bloom's own tiny targets (45x29 up): k = 0-3 read
  3.2-3.6 ms, k = 4-11 read 9.2-9.5 ms. Six clears of ONE target: 3.2. Six alternating between TWO
  targets: 9.5. Binding without clearing (no render pass started): 3.2. `bindFramebuffer` calls a
  frame: `medium` 9 with bloom off, 22 on; `high` 13 off, 26 on. So in this harness the step sits
  between 12 and 13 switches a frame. That main's `high` (13) is already past it, and that this is
  why main reads 12.5 ms on `high` against 3 on `medium`, is a **hypothesis** consistent with the
  counts, not something measured here.
- **What the live game pays is not settled.** Letting the app's own rAF loop run for 4 s each way,
  both presets drew 240 frames in 4.0 s with bloom on and off, and `frame()` (CPU submission, not GPU
  time) read 2.2-2.3 -> 2.4-2.6 ms on `medium` and 5.3-5.6 -> 5.5-5.7 on `high`. A 60 Hz cap passes
  a 10 ms GPU frame too, so this does not show the cliff is absent. Spacing the tight loop 16 ms
  apart did NOT remove it on `medium` (3.3 -> 8.9-9.4). Why ANGLE/Metal (or the GPU's clocking)
  behaves this way is not established.
- **Ruled out in the pass itself**: it is quarter size (bright 720x450, mips 720/360/180/90/45), does
  0 `readPixels` and compiles nothing per frame (programs 52 before and after 300 frames).

No code change in this round. What it changes is how to read `render-frame-cost.ts`: a frame that
switches render targets 13+ times reads far more than its draws in that harness, so compare presets
or trees only on the same side of the step (its header now says so). A GPU timer query (the ad hoc
one tried here disagreed with `gl.finish` by 3x, so it was not used) is what would settle the live
cost.

### What this does not measure

The live game loop (sim ticking, HUD, a real fight): the harness calls `renderer.frame()` in a tight
loop with the sim parked. SwiftShader (CI's rasteriser). A GPU timer that separates the bloom's own
cost from back-pressure. Any map but `beit_sahwan_outskirts`, and DPR 1.

## Defilade Tasks 2 and 5: view-fitted shadow box and crater rims (GH-705, 2026-10-23)

Apple M3 Pro, ANGLE/Metal, headless Chromium, 1440x900 at DPR 2, `high`, load average 1.6-5.6.
Instrument: `tools/src/perf/defilade-25-captures.ts --only=cost` -- arms interleaved on one page,
16 blocks of 40 frames of `frame(1, 16)` bracketed by `gl.finish()`, draw calls summed by hand over
one frame. `EXT_disjoint_timer_query_webgl2` is absent on ANGLE/Metal, and wall time is bimodal in
every arm (q1 ~2.7 ms, q3 ~13 ms: the render-pass cliff above), so the MEDIAN is the mix of the two
modes and moved +3 ms on one run with no cause; q1 is the steady-state figure.

| frame | map box q1 / calls / tris | view box q1 / calls / tris |
|---|---|---|
| beit_sahwan_outskirts force, z1 | 3.10 ms / 334 / 1.83 M | 2.90 / 323 / 1.59 M |
| same, z2.5 | 2.80 / 279 / 1.40 M | 2.70 / 238 / 0.89 M |
| tel_marum force, z1 | 2.90 / 251 / 1.49 M | 2.60 / 248 / 1.31 M |
| same, z2.5 | 2.70 / 241 / 1.28 M | 2.60 / 238 / 0.93 M |

No measured cost; the shadow pass culls casters outside the box (up to -41 calls, -36% triangles).
Shadow map memory unchanged (still 4096 at `high`). Crater rims: 334 = 334 calls, +0 textures,
+0 programs, q1 3.10 / 3.10 ms (z1) and 2.70 / 2.60 (z2.5) on a 20-crater field. Not measured: the
app's own 60 Hz loop, and `medium`/`low`. Full account and sharpness/shimmer numbers:
the PR description.

## Defilade Task 6: the smoke outline (GH-705, 2026-10-23)

Apple M3 Pro, ANGLE/Metal, headless Chromium, 1440x900 at DPR 2, `high`, load average 5.4-10.0 (the
machine was shared). Instrument: `pnpm smoke-outline:capture -- --time`, `beit_sahwan_outskirts`
force with six smoke carriers ordered, tick 90 (dense), 10 own units standing in smoke at >= 48/255.

| measure | reading |
|---|---|
| `stepSmokeOutlines` per frame | median 0.6 us, p95 1.2 us per call (200 batches of 500 calls; `performance.now` is coarsened in a page, a single call reads 0) |
| draw calls, toggle off / on | 326 / 326 at z1, 241 / 241 at z2.5, 324 / 324 and 239 / 239 on the quiet frame |

The scan is one `smokeAt` read per own mesh entity; it allocates only on a swap. Not measured: frame
time with the outline on (the silhouette meshes draw every frame whatever material they wear, so the
submissions are the same), and a 300-unit fight.

## Wounded men and the lifetime id count (GH-707 P3, 2026-10-22)

P3 puts `hull.wounds` on every infantry unit of both sides (and `in_place` on the civilians). Two
costs follow, and both were measured rather than argued: the tick, and the ids a long mission
spends on men who fall wounded (`spawn` never reuses a slot, so every shed man is a lifetime id
against the `capacity: 256` the app and the playtest harness both use).

### Capture conditions

Apple M3 Pro, macOS, Node v25.9.0, no browser. Load average 6-15 across 12 cores during the capture
(other sessions active), so read differences under ~10% as noise. `sim-scaling.ts` as in "Sim tick
cost" above, `--checkpoints=150,300,600 --ticks=40 --warmup=5`, two fresh-process runs per arm. The
wounds-off arm is `PERF_NO_WOUNDS=1`, which makes `three-units.ts`'s `buildWorld` register every
type without `hull.wounds`/`hull.figures` (the shipped data otherwise).

### Tick cost at the 300-unit target: no measurable change

| arm | target | living | tick avg (run 1 / run 2) | tick p95 | stepCombat |
|---|---|---|---|---|---|
| wounds on  | 300 | 295 | 3.51 / 3.60 ms | 4.01 / 4.05 | 1.35 / 1.40 |
| wounds off | 300 | 295 | 3.55 / 3.36 ms | 4.13 / 4.11 | 1.41 / 1.36 |
| wounds on  | 600 | 538 | 9.97 / 10.16 ms | 11.10 / 11.42 | 4.15 / 4.21 |
| wounds off | 600 | 563 | 10.97 / 10.43 ms | 12.11 / 11.80 | 4.77 / 4.61 |

At 300 the two arms overlap run for run. At 600 the wounds-on arm reads LOWER, and that is not a
saving: a checkpoint is a lifetime spawn count, and with wounds on some of those ids are wounded men
rather than fresh squads, so fewer fighters stand (538 against 563) and the O(N^2) scans have less to
do. The wound systems themselves (bleed, crawl, rescue) are per-wounded loops over at most
`MAX_WOUNDED_PER_SIDE` (24) bodies a side, and nothing in this table can see them.

### Lifetime ids spent on shed men

`woundedDown` events counted over every winning plan of `pnpm playtest` on seed 424242 (one count
per man down, the in-place civilians included, who spend no id), against the mission's final
`sim.entityCount`:

| mission | wounded | ids at the end |
|---|---|---|
| beit_sahwan_breach | 25 | 78 |
| umm_zeitoun_4_clearance | 23 | 61 |
| deir_amun_3_subterranean | 19 | 50 |
| beit_sahwan_4_subterranean | 18 | 51 |
| umm_zeitoun_3_clearance | 17 | 49 |
| (the other 21 plans) | 0-16 | 16-56 |

The worst mission spends 25 ids on wounded men and ends at 78 of 256: about a third of its ids are
shed men, and the budget is under a third used. A 300-unit fight would spend proportionally more
(the 600-checkpoint row above lost 25 fighters to wounded ids), so a world sized near its capacity
should be sized with that in mind; a fall at `count === capacity` kills the man rather than
throwing (`fallMan`), so running out costs the rescue, never the mission.

## The vignette folded into OutputPass (GH-829 option 2)

`VignettePass` was a full-screen draw of its own between `OutputPass` and `SMAAPass`. It is now the last
statement of `OutputPass`'s fragment shader (`vignette-pass.ts`, `OutputVignette`): one pass, one HalfFloat
read and one write of the frame fewer, on every preset.

**Pixel identity, measured.** One session, one build, a toggle between the separate pass and the fold. Per
view: `frame(1, 0)` and a full-frame `readPixels` of the 2880x1800 drawing buffer in the same task, 36 views
(`high`, `medium`, `low` x `wadi_halam_4`, `wadi_halam_basin`, `beit_sahwan_outskirts` x zoom 0.5, 1, 1.6, 2.5,
camera (24, 24)). Legacy against fold: **max per-channel delta 0, zero pixels differing, in all 36** (20,736,000
channel samples each). Controls that could fail: legacy against legacy reads 0 (the capture is repeatable);
legacy against no vignette at all reads 31-114 on 3.6-4.2M samples (the toggle does change the picture).

**What it took.** The first fold multiplied the unrounded output. That is within 1/255 everywhere on `low`
(max 1, 283k-412k samples at exactly 1) but not under SMAA: `high` and `medium` read max delta 32 on 250-330
pixels per frame (0.0015%), because SMAA edge-detects against a threshold and a half-ulp moves a few pixels
across it. The separate pass read a HalfFloat target, so the fold now rounds through half float itself
(`packHalf2x16`, which moves the output shader to GLSL ES 3.00) before the multiply. A max of 32 is the red.

**Saving.** readPixels-synced `frame(1, 0)`, 100 frames, median, legacy and fold interleaved over 3 rounds.
Apple M3 Pro, headless Chromium, ANGLE/Metal confirmed through `WEBGL_debug_renderer_info`, 1440x900 CSS at DPR 2
(2880x1800), tab visible, music off, parked sandbox (no fight FX), own port.

| quiet machine (load 2.7-4.4), `high` | z0.5 | z1 | z1.6 | z2.5 |
|---|---|---|---|---|
| wadi_halam_4, ms saved | 0.60 | 0.70 | 0.70 | 0.80 |
| wadi_halam_basin, ms saved | 0.60 | 0.50 | 0.40 | 0.70 |

Under heavy load (1-minute load average 25-260 across the longer run) the 36-view range was 0.1-1.3 ms,
median about 0.7 ms; `low` and `medium` read 0.1-0.9 ms. This is a serialised-latency saving on a GPU-bound
frame, not a live-cadence figure (see the GH-829 profiling comment on why those differ). Not measured: any
other GPU, a live fight.

## GH-829: where the `high` / DPR 2 frame goes on the Wadi Halam maps (2026-10-26)

Apple M3 Pro, ANGLE/Metal (confirmed through `WEBGL_debug_renderer_info`), headless Chromium, tab
visible, music off, CSS 1440x900 at DPR 2 (2880x1800), `wadi_halam_4` and `wadi_halam_basin` sandbox
forces (29-32 entities, parked), views z1 / z1.6 / z2.5 at the booted centre. Load average at run
start 2-12 (one preliminary run at 54 agreed within 0.4 ms). Instrument:
`tools/src/perf/fx-cost.ts --breakdown`, readPixels-synced, configs interleaved over 3 rounds.

- **Two instruments disagree, so both are published.** `high` reads **19.1 / 18.4 / 16.4 ms** on
  wadi_halam_4 and **21.0 / 18.1 / 17.0 ms** on basin, synced. The free-running rAF cadence with the
  app loop live holds **16.7 ms with 0.0% of 300 frames over 20 ms** on every view of both maps, on
  `high` and `medium`. The cadence check goes red when it should: `--burn=2` reads 50 ms (under load
  100, so a direction, not a number). GH-777 saw 1-16% of frames over 20 ms at load 36-70.
- **No pass dominates** (ms saved when switched off, z1 / z1.6 / z2.5, wadi_halam_4): main scene
  pass 7.6 / 6.1 / 4.9, SMAA 2.4 / 2.8 / 2.1, shadow casting 1.7 / 1.9 / 1.3, GTAO 1.4 / 1.6 / 1.1,
  bloom 1.0 / 1.3 / 1.2, fog 0.6 / 0.8 / 0.2, vignette 0.3 / 0.7 / -0.3. The basin reads the same
  within 0.6 ms except decor at z1 (2.2 ms; ~2.0M of 3.9M triangles, drawn by shadow, main and
  GTAO). Decals, scatter, props, overlays and the ground uniforms are inside noise. CPU submit is 2-3
  ms of the frame: GPU-bound, not submission-bound.
- `medium` DPR 2 reads 15.7 / 13.2 / 12.0 and 16.0 / 13.4 / 12.5; `high` DPR 1 reads 9.5 / 8.1 / 7.4
  and 10.6 / 8.6 / 7.9.
- Nothing shipped: the identical-image options total about 1.5 ms; the look-changing ones (SMAA off
  at DPR 2, a 1.5 pixel-ratio cap, decor LOD) are the lead's call. Full tables:
  `_coord/frame-829/report.md`.
- Not measured: a live fight, tick time, other GPUs, a real compositor.

## Wetland P4: the wet layers (GH-871 P4 T11, 2026-10-30)

What the wet package costs on `ein_qasab` (rain map: wet ground program, rain batch, ripples, marsh, height bake)
against the dry `wadi_halam_basin`, per preset. Instrument: `tools/src/perf/fx-cost.ts --breakdown` (the wet
configs, `tools/src/perf/fx-cost-plan.ts`). **Run under heavy load: the 1-minute load average was 18-77 for every
run below, never under 4, on a machine with other sessions' work on it. Read every number as loaded.** The one
quiet-machine rerun the S-C rule asks for was not possible: the load did not fall during this task.

**Conditions.** Apple M3 Pro, `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)` (confirmed
through `WEBGL_debug_renderer_info`), headless Chromium, tab visible, music off, CSS 1440x900 at DPR 2 (2880x1800),
`ein_qasab` views `causeway_s` at zoom 1 / 1.6 / 2.5, `wadi_halam_basin` booted centre at zoom 1 / 1.6 / 2.5, 29
entities, parked, 12 interleaved rounds x 20 readPixels-synced frames, median (p95 in the raw output), the tool's
own port 5211, one browser. Each row is `config - baseline`, in ms, so a layer that costs shows as the NEGATIVE of
its "hidden" row. Resolution (the tool prints `n/a` for anything it could not time, and none of the wet rows
was `n/a` on `ein_qasab` except `ripples` on `low`, which has ripples off, and `shadow-full` on `low`, whose
shadow map is not stepped): facts on `ein_qasab` were `rainMap, wetGround, rainBatch, wetDefine` all true on all
three presets, `false` on the basin; no WARN line, no `n/a` row beyond those two.

**Budget row: `NET (total wet)`** = (baseline - the frame with the wet ground program removed) - (shadow-full frame
- baseline). `gross` is therefore the whole standing cost of the wet package (program, rain, ripples), `saving` the
shadow map the wet maps no longer pay for (`high` 4096 -> 2048, `medium` 2048 -> 1024, `low` unchanged). Budget:
`high` <= +1.0 ms, `medium` <= +0.7, `low` <= +0.4. `NET (layers)` (toggling the four layers only) is reported
beside it and is not gated.

| preset | view | gross | shadow saving | **NET (total wet)** | budget | NET (layers) |
|---|---|---|---|---|---|---|
| high | z1 | 1.00 | 0.40 | **0.60** | 1.0 | 0.30 |
| high | z1.6 | 0.80 | 0.30 | **0.50** | 1.0 | 0.30 |
| high | z2.5 | 0.80 | 0.60 | **0.20** | 1.0 | -0.10 |
| medium | z1 | 0.40 | 0.40 | **0.00** | 0.7 | -0.20 |
| medium | z1.6 | 0.60 | 0.00 | **0.60** | 0.7 | 0.10 |
| medium | z2.5 | 0.50 | 0.30 | **0.20** | 0.7 | -0.10 |
| low, drops 1500, run 1 | z1 / z1.6 / z2.5 | 0.40 / -0.20 / 0.70 | none (1024 -> 1024) | **0.40 / -0.20 / 0.70** | 0.4 | 0.20 / -0.20 / 0.50 |
| low, drops 1500, run 2 | z1 / z1.6 / z2.5 | 0.10 / 0.30 / 0.90 | none | **0.10 / 0.30 / 0.90** | 0.4 | -0.10 / 0.20 / 0.70 |
| low, **drops 900 (shipped)**, run 3 | z1 / z1.6 / z2.5 | 0.40 / 0.20 / 0.20 | none | **0.40 / 0.20 / 0.20** | 0.4 | 0.20 / 0.00 / 0.00 |

Load average (1 min, start -> end of the run): high 18.7 -> 34.3, medium 34.3 -> 24.3 (same run 1; whole run 18.7
-> 37.6), low run 1 24.3 -> 37.5, low run 2 30.4 -> 44.6, low run 3 49.8 -> 53.3 (71.8 in the middle). `high` and
`medium` are inside budget on all three views.

**`low` and the ladder.** `low` at 1500 drops read over budget at zoom 2.5 in both of two runs (0.70, 0.90 ms
against 0.4). It was judged real, not load: in each run the wet-program frame was below the baseline in 10 of 12
paired rounds at zoom 2.5, the layers that differ between the two arms are the rain batch (-0.4 / -0.5 ms when
hidden at zoom 2.5) and the ground program, and the other two views read inside budget. The first ladder step was
taken: **`low` drops 1500 -> 900** (commit `Was drops 1500`). With 900 drops, zoom 2.5 reads 0.20 and zoom 1.6 0.20.
Zoom 1 reads 0.40, which the tool prints as `OVER` because 13.6 vs 14.0 ms is 0.4 plus floating-point residue
against a 0.4 budget: it is AT the budget at the tool's 0.1 ms resolution (and under load 50-77), not past it, so
no second step was taken. If a quiet machine reads zoom 1 above 0.4, the next step is 900 -> 525.

**One at a time** (`config - baseline`, ms; z1 / z1.6 / z2.5; hiding a layer that costs reads negative).
`wet` zeroes the ripple branch as well, so the rows are not additive.

| preset | rain | wet | marsh | ripples | wet-all | wet-program | shadow-full |
|---|---|---|---|---|---|---|---|
| high | -0.40 / -0.40 / -0.50 | 0.10 / -0.20 / -0.20 | 0.30 / -0.20 / 0.00 | 0.00 / -0.40 / -0.10 | -0.70 / -0.60 / -0.50 | -1.00 / -0.80 / -0.80 | 0.40 / 0.30 / 0.60 |
| medium | -0.40 / -0.10 / -0.40 | 0.00 / -0.20 / 0.00 | 0.00 / -0.10 / 0.10 | -0.10 / 0.00 / -0.10 | -0.20 / -0.10 / -0.20 | -0.40 / -0.60 / -0.50 | 0.40 / 0.00 / 0.30 |
| low, 1500, run 1 | 0.10 / 0.10 / -0.40 | 0.00 / 0.70 / -0.10 | 0.00 / 0.50 / -0.30 | n/a (ripples off) | -0.20 / 0.20 / -0.50 | -0.40 / 0.20 / -0.70 | n/a |
| low, 1500, run 2 | 0.10 / -0.10 / -0.50 | 0.30 / 0.00 / -0.20 | 0.40 / -0.10 / 0.00 | n/a | 0.10 / -0.20 / -0.70 | -0.10 / -0.30 / -0.90 | n/a |
| low, 900, run 3 | -0.20 / 0.00 / 0.00 | 0.10 / 0.00 / 0.30 | 0.00 / -0.10 / 0.10 | n/a | -0.20 / 0.00 / 0.00 | -0.40 / -0.20 / -0.20 | n/a |

Against the spec 6 estimates (rain +0.5 to +1.0 at `high`): the rain batch reads 0.4-0.5 ms at `high`, wet ground
and marsh are inside noise (about 0.3 ms), ripples are inside noise, and the standing wet program (the part the
layer toggles miss) is the largest single row, 0.8-1.0 ms at `high`. Per-round spread of a single row is about
1 ms under this load, so a row of 0.3 ms or less is not distinguishable from zero.

**Whole frame, `ein_qasab` against `wadi_halam_basin`** (baseline medians, ms; decision 13: wet <= basin + the
budget). **Measured with P3's real art** (`f4bad02ff`), not the 0.533 M-triangle stand-in the plan expected: the
tool prints total triangles per view, not the decor's share, so the decor count itself is **not measured here**
(the whole-view triangles are: `ein_qasab` causeway_s 1718k / 1082k / 704k at `high` against basin 3940k / 1861k /
1041k). The views are different places on different maps, so this is read crudely.

| preset | z1 (ein vs basin) | z1.6 | z2.5 |
|---|---|---|---|
| high | 19.50 vs 20.50 (-1.00) | 18.00 vs 17.50 (+0.50) | 17.20 vs 16.20 (+1.00) |
| medium | 15.90 vs 17.10 (-1.20) | 14.90 vs 14.00 (+0.90) | 14.20 vs 12.60 (+1.60) |
| low, 1500 (run 1) | 12.60 vs 13.90 (-1.30) | 11.40 vs 11.10 (+0.30) | 10.90 vs 9.40 (+1.50) |
| low, 900 (run 3) | 14.00 vs 15.20 (-1.20) | 12.60 vs 12.00 (+0.60) | 11.80 vs 10.60 (+1.20) |

The wet map is cheaper than the basin at zoom 1 (the basin draws about 2.2x the triangles), and dearer by up to
1.0 ms at `high` and 1.6 ms at `medium` at zoom 2.5, where the basin is almost empty and the fixed wet cost shows.
Against decision 13 ("basin + the budget") that is at the line at `high` (+1.00 vs +1.0) and 0.9 ms past it at
`medium` (+1.60 vs +0.7) and 0.8-1.1 past it at `low` zoom 2.5 (+1.2 to +1.9 vs +0.4); the views are different
places, so it is reported, not gated. The budgeted NET rows above are the gated reading.

**Draw calls.** Hiding the rain batch changes the call count by exactly -1 on every wet view of every preset
(`ein_qasab` high 95 -> 94, 54 -> 53; medium 63 -> 62, 30 -> 29; low 60 -> 59, 27 -> 26): one batch, no WARN line.
The basin has `rainBatch: false`, so the rain adds 0 there. **Not measured by the tool:** programs (+1 rain, +4
permutations expected), textures (+2 expected: control C and the height texture), and the height-bake time
(`tools/src/rain-height-bake.test.ts` pins it under 5 ms, best of five; it passed alone at load 46-76 and failed
once inside the full parallel suite at load 45-76, a timing flake).

**rAF cadence.** With the app loop live, every `ein_qasab` and basin view on every preset reads **16.70 ms median,
16.7-16.8 p95**, with 0.0% of frames over 20 ms, except the basin at `high` zoom 1 on run 1 (4.3% over 20 ms, one
load spike: load average 51 at that moment). The GH-829 reading therefore holds: the frames are vsync-bound, the
synced medians above (10-20 ms) are serialised GPU latency, not the live cadence. The cadence check goes red when
it should: `--burn=2` (two extra frames per rAF) reads **50.0 ms median, 50.1 p95, 99.3-99.7% of frames over 20 ms**
on `ein_qasab` `high` (load 44-54), against 16.7 without.

**Bloom census** (`pnpm perf:bloom-census -- --only=ein_qasab --quality=medium,high`, ANGLE/Metal, load 48-61, max
quiet-pixel value, ceiling 0.9): `ein_qasab` whole 0.318 (`medium`) / 0.318 (`high`); force view 0.333 / 0.263;
p99 0.15-0.20; fraction above 1.0 is 0. The wet frame stays well under 0.9. The census exited 1 on its separate
`aftermath` block (a `qarn_hadid` decal scene), which is not the wet map: max 3.03-3.30 caused by pooled muzzle-flash
lights, 0.51-0.55 with them hidden, as the tool's own attribution says; it is not a P4 finding and the wet
numbers above do not depend on it.

Not measured: a quiet machine (load never under 18), any other GPU, a live fight on the wet map, tick time, the
program and texture counts, the decor triangle count on its own. Also not in these tables (found at the final review): the control-C bake, about 205 ms on `ein_qasab` under
rain, probably paid twice at boot and again on a mid-mission road or ridge tile change (a parked frame never sees it); and enemy and
civilian readability under rain (the rain lift is KDF-only). Raw output: `_coord/wet-theme/p4/cost/` (run1,
run2-low, run3-low900, run4-burn2, bloom-census).

### Final tip re-run (b7f872f5e)

The one remaining cost re-run, at the final tip of the branch (`b7f872f5e`: includes the rain keep-fraction density
change and the KDF rain lift that postdate the tables above; the flat lift was later replaced by a Fresnel rim light, PR 914, a few ALU operations in the KDF unit fragment that this run did not cost), on a **quiet machine**. Same instrument and conditions as
the tables above (Apple M3 Pro, `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)`, headless
Chromium, 1440x900 CSS at DPR 2, 12 interleaved rounds x 20 readPixels-synced frames, median, port 5211, music off,
29 entities, `low` at 900 drops as it shipped before this step). Load average (1 min): `uptime` 4.57 before and 3.15
after; the tool's lines: high 4.7 -> 5.2, medium 5.2 -> 3.4, low 3.4 -> 3.1 (cadence reads 2.6-4.9). Every load
reading is under 8. All three presets booted with `rainMap, wetGround, rainBatch, wetDefine` true on `ein_qasab` and
false on the basin; no WARN line; the rain toggle changed the draw-call count by exactly -1 on every wet view; the rAF
cadence read 16.70 ms median, 16.7-16.8 p95, 0.0% over 20 ms on every view of every preset. The per-round spread of a
single row is about 0.5 ms here (it was about 1 ms under the earlier load), so these are the cleaner reads.

| preset | view | gross | shadow saving | **NET (total wet)** | budget | verdict | NET (layers) |
|---|---|---|---|---|---|---|---|
| high | z1 | 0.60 | 0.40 | **0.20** | 1.0 | within | 0.10 |
| high | z1.6 | 0.80 | 0.30 | **0.50** | 1.0 | within | 0.40 |
| high | z2.5 | 0.60 | 0.40 | **0.20** | 1.0 | within | 0.20 |
| medium | z1 | 0.60 | 0.10 | **0.50** | 0.7 | within | 0.10 |
| medium | z1.6 | 0.70 | -0.20 | **0.90** | 0.7 | **OVER** | 0.70 |
| medium | z2.5 | 1.00 | 0.00 | **1.00** | 0.7 | **OVER** | 0.60 |
| low, 900 drops | z1 | 0.50 | none (1024 -> 1024) | **0.50** | 0.4 | **OVER** | 0.10 |
| low, 900 drops | z1.6 | 0.50 | none | **0.50** | 0.4 | **OVER** | 0.40 |
| low, 900 drops | z2.5 | 0.40 | none | **0.40** | 0.4 | at budget (the tool prints OVER on float residue) | 0.10 |

`low` read over its +0.4 ms budget at two of three views on a quiet machine, so the second ladder step was taken in
the commit after this run: **`low` drops 900 -> 525** (`render: low rain drops 900 -> 525, second ladder step`, which
carries `Was drops 900`). It was **not re-measured** (the re-run budget is spent). The rain layer alone reads -0.3 /
-0.4 / -0.2 ms on `low` and the standing wet program -0.5 / -0.5 / -0.4, so the step can recover at most the rain
row's share, and `low` may still read about 0.1 ms over at zoom 1 and 1.6. **`medium` is over its +0.7 ms budget at
zoom 1.6 (0.90) and 2.5 (1.00)**, which the earlier loaded run had read as 0.60 and 0.20; no step was taken for it
(outside the re-run's decision rule), and it is reported for the controller. `medium` zoom 1.6 also shows a negative
shadow saving (-0.20: the stepped 1024 map read slower than the full 2048 one), which is inside the noise.

**One at a time** (`config - baseline`, ms; z1 / z1.6 / z2.5).

| preset | rain | wet | marsh | ripples | wet-all | wet-program | shadow-full |
|---|---|---|---|---|---|---|---|
| high | -0.20 / -0.60 / -0.40 | -0.20 / -0.10 / 0.30 | -0.20 / -0.20 / 0.10 | -0.20 / -0.30 / 0.00 | -0.50 / -0.70 / -0.60 | -0.60 / -0.80 / -0.60 | 0.40 / 0.30 / 0.40 |
| medium | -0.20 / -0.40 / -0.60 | -0.20 / -0.20 / -0.30 | -0.10 / -0.10 / -0.30 | -0.10 / -0.20 / -0.20 | -0.20 / -0.50 / -0.60 | -0.60 / -0.70 / -1.00 | 0.10 / -0.20 / 0.00 |
| low, 900 | -0.30 / -0.40 / -0.20 | -0.30 / -0.40 / -0.10 | -0.20 / -0.30 / -0.10 | n/a (ripples off) | -0.10 / -0.40 / -0.10 | -0.50 / -0.50 / -0.40 | n/a (no shadow step) |

Whole frame, `ein_qasab` against `wadi_halam_basin` (baseline medians, ms, ein vs basin): high 17.80 vs 18.70 (-0.90) /
16.50 vs 15.80 (+0.70) / 15.40 vs 14.50 (+0.90); medium 14.20 vs 15.00 (-0.80) / 13.30 vs 12.50 (+0.80) / 12.60 vs
11.20 (+1.40); low 11.80 vs 12.60 (-0.80) / 10.80 vs 10.00 (+0.80) / 9.70 vs 8.60 (+1.10). Raw output:
`_coord/wet-theme/p4/cost/run4-final.txt` (with `uptime-run4-before.txt`, `uptime-run4-after.txt`). The earlier tables
above are kept; their loaded readings of `medium` (inside budget) did not reproduce on the quiet machine.

## What the staged redos spend their extra centre-view time on (GH-2956, part of GH-974, 22 Dec 2026)

M10 (GH-2247) read all three staged redos 0.5 to 0.7 ms over `milh_flats` at the centre. This splits that delta by layer. Report only: the three staged
`map.json` files were copied over `data/maps/` in a worktree for the run and copied back after; no map, rules, renderer or tuning change is committed.

**Conditions.** ANGLE Metal on an Apple M3 Pro, 1440x900 at DPR 2, one browser, own dev server, music off, sim frozen at the sandbox boot (tick 25 to 30,
30 entities), 12 rounds of 20 synced frames, each cell one span (the timer steps 0.1 ms), 1-minute load 2.9 to 4.5. Camera on each map's `centre` marker.
Calls and triangles match M10's redo rows (Rujm 150 calls and 1,468k against its 1,474k, Milh 117 and 1,521k against 1,517k, Tarfan 129 and 1,510k against
1,513k; control 115 calls), so the staged maps were what drew.

**Method.** Per round and map: the baseline, each layer, the baseline again (the null). The shadow part is the baseline with the shadow map frozen; every
other geometry layer is hidden with the map frozen, so casting is counted once. A part is (redo's saving) minus (control's saving) in the same round.
Hiding `backdrop`, which none of these maps draws, reads as an instrument fault, as it should.

ms, mean and 95% half-width; "other layers" is the range of the means of ground, scatter, decor, props, overlays, decals, AO and post:

| Redo | preset | zoom | total over control | structures | shadow casting | other layers | unattributed |
|---|---|---|---|---|---|---|---|
| Rujm Sawda | high | 1 | 0.59 ±0.16 | 0.30 ±0.18 | 0.33 ±0.24 | -0.20 to 0.04 | 1.08 ±0.76 |
| Rujm Sawda | high | 1.6 | 0.57 ±0.10 | 0.48 ±0.20 | 0.18 ±0.17 | -0.27 to 0.25 | 0.03 ±0.99 |
| Milh Flats (large) | high | 1 | 0.57 ±0.15 | 0.91 ±0.39 | 0.11 ±0.29 | -0.17 to 0.14 | -0.58 ±1.53 |
| Milh Flats (large) | high | 1.6 | 0.49 ±0.12 | 0.47 ±0.50 | 0.23 ±0.49 | -0.52 to 0.07 | 1.00 ±2.53 |
| Wadi Tarfan (large) | high | 1 | 0.58 ±0.18 | 0.32 ±0.34 | 0.43 ±0.30 | -0.12 to 0.09 | 0.12 ±1.54 |
| Wadi Tarfan (large) | high | 1.6 | 0.45 ±0.16 | 0.22 ±0.29 | 0.26 ±0.23 | -0.33 to 0.02 | 0.72 ±0.93 |
| Rujm Sawda | medium | 1 | 0.48 ±0.10 | 0.44 ±0.09 | 0.09 ±0.15 | 0.01 to 0.20 | -0.38 ±0.52 |
| Rujm Sawda | medium | 1.6 | 0.53 ±0.15 | 0.36 ±0.20 | 0.31 ±0.13 | -0.17 to 0.07 | 0.22 ±0.91 |
| Milh Flats (large) | medium | 1 | 0.49 ±0.12 | 0.49 ±0.16 | 0.24 ±0.12 | -0.18 to 0.09 | 0.18 ±0.79 |
| Milh Flats (large) | medium | 1.6 | 0.42 ±0.14 | 0.60 ±0.23 | 0.14 ±0.27 | -0.32 to 0.10 | 0.21 ±0.69 |
| Wadi Tarfan (large) | medium | 1 | 0.60 ±0.11 | 0.14 ±0.23 | 0.33 ±0.15 | -0.06 to 0.08 | 0.14 ±0.77 |
| Wadi Tarfan (large) | medium | 1.6 | 0.59 ±0.19 | 0.43 ±0.32 | 0.22 ±0.32 | -0.20 to 0.26 | -0.30 ±1.86 |

**Read.** Structures are the larger of the two costs in 8 of 12 cells and shadow casting in the other 4; both are positive in all twelve. Nothing else is consistently above 0.
`units` reads about -0.3 at zoom 1 because only the control draws units there. CPU submit is not higher on the redos, so this is not scene traversal. Each
part is only good to about 0.2 to 0.6 ms, and the parts do not add up exactly (the unattributed column), so trust the ranking more than a cell.

Draw calls / triangles each layer takes out of the `high` frame when hidden, zoom 1 then zoom 1.6 (the same every round):

| Layer | Rujm Sawda | Milh Flats (large) | Wadi Tarfan (large) | control |
|---|---|---|---|---|
| ground | 12 / 321k, 12 / 321k | 14 / 457k, 14 / 457k | 14 / 459k, 14 / 459k | 2 / 147k, 2 / 147k |
| structures | 48 / 215k, 46 / 200k | 24 / 223k, 24 / 223k | 32 / 156k, 24 / 130k | 20 / 63k, 18 / 57k |
| scatter | 12 / 81k, 12 / 81k | 14 / 116k, 14 / 116k | 14 / 119k, 14 / 119k | 2 / 39k, 2 / 39k |
| decor | 8 / 422k, 8 / 160k | 8 / 324k, 8 / 85k | 8 / 396k, 8 / 130k | 10 / 383k, 10 / 187k |
| props | 2 / 7k, 2 / 5k | 2 / 14k, 2 / 9k | 2 / 7k, 2 / 5k | 2 / 9k, 2 / 8k |
| units | 0 / 0k, 0 / 0k | 0 / 0k, 0 / 0k | 0 / 0k, 0 / 0k | 15 / 66k, 0 / 0k |
| overlays | 6 / 1k, 6 / 1k | 6 / 1k, 6 / 1k | 6 / 1k, 6 / 1k | 9 / 18k, 6 / 1k |
| decals | 2 / 0k, 2 / 0k | 2 / 0k, 2 / 0k | 2 / 0k, 2 / 0k | 2 / 0k, 2 / 0k |
| shadow-pass | 30 / 420k, 28 / 275k | 17 / 387k, 17 / 238k | 21 / 371k, 18 / 225k | 26 / 322k, 16 / 193k |
| ao | 46 / 523k, 45 / 384k | 36 / 566k, 36 / 444k | 40 / 569k, 36 / 421k | 29 / 346k, 22 / 219k |
| post-rest | 17 / 0k, 17 / 0k | 17 / 0k, 17 / 0k | 17 / 0k, 17 / 0k | 17 / 0k, 17 / 0k |

Draw calls / triangles each layer takes out of the `medium` frame when hidden, zoom 1 then zoom 1.6 (the same every round):

| Layer | Rujm Sawda | Milh Flats (large) | Wadi Tarfan (large) | control |
|---|---|---|---|---|
| ground | 6 / 161k, 6 / 161k | 7 / 228k, 7 / 228k | 7 / 230k, 7 / 230k | 1 / 74k, 1 / 74k |
| structures | 24 / 108k, 23 / 100k | 12 / 111k, 12 / 111k | 16 / 78k, 12 / 65k | 10 / 32k, 9 / 29k |
| scatter | 6 / 40k, 6 / 40k | 7 / 58k, 7 / 58k | 7 / 60k, 7 / 60k | 1 / 20k, 1 / 20k |
| decor | 4 / 211k, 4 / 80k | 4 / 162k, 4 / 42k | 4 / 198k, 4 / 65k | 5 / 191k, 5 / 93k |
| props | 1 / 4k, 1 / 3k | 1 / 7k, 1 / 4k | 1 / 3k, 1 / 2k | 1 / 5k, 1 / 4k |
| units | 0 / 0k, 0 / 0k | 0 / 0k, 0 / 0k | 0 / 0k, 0 / 0k | 9 / 41k, 0 / 0k |
| overlays | 6 / 1k, 6 / 1k | 6 / 1k, 6 / 1k | 6 / 1k, 6 / 1k | 9 / 18k, 6 / 1k |
| decals | 2 / 0k, 2 / 0k | 2 / 0k, 2 / 0k | 2 / 0k, 2 / 0k | 2 / 0k, 2 / 0k |
| shadow-pass | 30 / 420k, 28 / 275k | 17 / 387k, 17 / 238k | 21 / 372k, 18 / 225k | 26 / 322k, 16 / 193k |
| ao | 0 / 0k, 0 / 0k | 0 / 0k, 0 / 0k | 0 / 0k, 0 / 0k | 0 / 0k, 0 / 0k |
| post-rest | 4 / 0k, 4 / 0k | 4 / 0k, 4 / 0k | 4 / 0k, 4 / 0k | 4 / 0k, 4 / 0k |

On `high` the geometry rows count the AO pre-pass as well as the main pass, so they are about double `medium`'s.

**Where the structure triangles are.** A wall is one mesh per tile; every other building is one mesh per building, whatever its footprint. Walls, shanties and
houses already draw a lighter twin below zoom 2.0 (310, 2,878 and 516 triangles); pump houses (7,594) and concrete (7,155) have none. Over the whole map,
meshes times triangles at these zooms:

| Map | wall | shanty | pump house | concrete | house | all | in view (`medium`, measured) |
|---|---|---|---|---|---|---|---|
| Rujm Sawda redo | 64k (208) | 23k (8) | 30k (4) | 0 | 1k (2) | 119k | 108k |
| Milh Flats (large) redo | 53k (172) | 46k (16) | 15k (2) | 14k (2) | 3k (6) | 132k | 111k |
| Wadi Tarfan (large) redo | 55k (176) | 23k (8) | 15k (2) | 0 | 1k (2) | 94k | 78k |
| `milh_flats` | 4k (12) | 12k (4) | 0 | 14k (2) | 2k (4) | 32k | 32k |

**What each fix would be.** None is made here, and which redo opens is the lead's call.

1. *Lighter art at play zoom*: new twins for the pump house and concrete, a leaner one for the shanty, and possibly a leaner wall, which is the largest
   share. Art work per building (mesh, one catalogue line, `validate:meshes`); no map, rule or balance change. In the picture: simpler buildings below zoom 2.0.
   `milh_flats` draws the same art, so the gap closes less than the redos' own saving.
2. *No shadow, or a cheaper caster, for small structures*: a small renderer change, no art. It can give back at most the shadow part (about 0.25 ms). In the
   picture: walls and sheds stop grounding, so yards look flatter, on every map that uses them.
3. *Fewer structure meshes in the redos*: `map.json` edits. It changes cover and the fight, so the versus probes run again. In the picture: emptier yards. A
   pump house costs about 24 wall tiles and a shanty about 9, but there are 172 to 208 wall tiles on each map.

## Wetland cheap wet (GH-871 cheap-wet follow-up, 1 Nov 2026)

P4 merged with `medium` over its wet budget (NET total wet 0.9 / 1.0 ms at zoom 1.6 / 2.5 against 0.7) and `low` at or over its 0.4. This follow-up gives
medium and low a cheaper wet ground program (`rain.ground`: `lite` and `minimal`, `terrain/mesh.ts` `WET_PROGRAM_TIERS`) and re-measures. `high` is unchanged
(its program is P4's, byte for byte).

**Conditions.** Apple M3 Pro, `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)`, headless Chromium, 1440x900 at DPR 2, `ein_qasab`
`causeway_s` at zoom 1 / 1.6 / 2.5, 29 entities, parked, music off, port 5198, one browser, the tool's own `--breakdown` at its P4 defaults (12 rounds x 20
readPixels-synced frames, difference of medians). **The machine is shared**: `uptime` 1-minute load 3-6 for every run below, with other applications and sessions on the GPU. The baseline medians were 15.5 / 14.5 / 13.9 ms (medium) and 12.8 / 11.8 / 11.0 (low), about 10% above the P4 quiet run's 14.2 /
13.3 / 12.6 and 11.8 / 10.8 / 9.7: the GPU was not quiet, and a run on a clearly busier GPU read 2x those (medium 30 ms, low 27 ms) and was discarded; read
the numbers as on a mildly busy GPU. Raw output: `_coord/wet-theme/p5-cost/`.

**NET (total wet), ms, zoom 1 / 1.6 / 2.5 (budget: high 1.0, medium 0.7, low 0.4).**

| preset | P4 final tip (quiet, load 3-5) | run A | run B | run C |
|---|---|---|---|---|
| high (unchanged) | 0.2 / 0.5 / 0.2 | -0.1 / -0.1 / 0.1 | | |
| medium | 0.5 / 0.9 / 1.0 (**over**) | 0.2 / 0.3 / 0.4 | 0.2 / 0.1 / 0.7 | 0.0 / -0.1 / 0.5 |
| low | 0.5 / 0.5 / 0.4 (**over**) | 0.1 / 0.2 / 0.2 | 0.2 / 0.3 / 0.4 | 0.1 / 0.3 / 0.2 |

Medium reads -0.1 to 0.7 across the nine readings and low 0.1 to 0.4: every one is at or under its budget, and two sit exactly on it (medium 0.7 and low
0.4, both zoom 2.5, run B). Medium's other eight readings are 0.2 to 0.8 under (the lowest are 0.0 and -0.1), low's other eight 0.1 to 0.3 under. **The tiers'
own saving is at the noise floor**: the old program recompiled on the same page (`--probes=full`, `probe:full`, in the preset's own frame) reads only 0.0 to
+0.3 dearer than medium's tier and 0.0 to +0.2 than low's, one reading's spread is about 0.2 ms, and P4's own quiet run read these presets over budget where
its loaded run had not (medium's zoom 1.6 read 0.9 against 0.6), so some of the move against P4's reading is the machine. What the flip rests on is
"inside budget on a shared GPU, at the line once each, the tier a little cheaper than the old program". **A re-run on a GPU with nothing else on it is
still open.**

**Where the wet cost is.** `--pairs=8x6 --probes=` times each config as ABBA blocks against the baseline inside one cell, the baseline against itself as the null
control (it reads 0.00 [-0.2, +0.2]). Medium, zoom 1.6 / 2.5, config minus baseline: hiding the rain batch -0.3 / -0.4, the whole wet program (rain
included) -0.5 / -0.6, so the ground program is about 0.2 and the rain 0.3-0.4. The rain row scales with the number of streaks on screen: an instance count of 100
costs nothing, 1000 about a third of 3500, and it does NOT move with the streak's width, with the depth test, with `discard`, or with the splash quads or the
height fetch (probes `rain-halfwidth`, `rain-nodepth`, `rain-nodiscard`, `rain-nosplash`, `rain-noheight`: all 0.0 against the baseline), while the streak quads
alone are all of it (`rain-nostreak` reads the same as hiding the rain) and a batch of every instance collapsed (`rain-collapsed`, submitted and none live) also
reads as hiding it, so the cost is the LIVE streaks (thin diagonal quads shade whole 2x2 quads whatever their width). At low (525 drops, about 115 on screen) the
rain row is 0.0. Of the ground program's terms, each of the rim derivative, the ripple code and the roughness table reads at most 0.1 ms alone (inside the 0.1
ms resolution), and the cost is not additive: removing ANY of them recovers most of what removing all does, as a register-pressure threshold would. On a busy GPU
(where everything reads about 2x) the rim-off, roughness-off and the combined `min` probes read 0.4 / 0.3 / 0.5 against a whole program of 0.7.

**Not measured:** a GPU with nothing else on it, program and texture counts, the whole-frame `ein_qasab` against `wadi_halam_basin` line, `--pairs` as a budget
estimator (its cells read about 2x the sustained medians on this machine at times: block alternation is a different clock regime, so it ranks terms and does
not replace the budget rows), and tick time. The 525-drop step on `low` is the one P4 shipped unmeasured: it reads rain 0.0 here.

## Sun glint on unit metal and glass (GH-1361 slice 1, G-cost, GH-2954, 22 Dec 2026)

The design estimates the lobe at **under 0.05 ms** (`docs/superpowers/specs/2026-11-16-sun-glint-design.md` section 6).

**Hiding the `glint` layer cannot measure it.** The layer writes 0 into the gain uniform and every glint program still computes the lobe. The `-glint` row of
`perf:fx --breakdown` exists, but the cost is read by `--glint-pairs=<blocks>x<frames>`, which times four arms against the baseline in ABBA blocks: `null`
(baseline against itself), `glint` (the layer hidden), `glint-program` (the glint materials recompiled on the live page without the lobe) and `glint-same` (the
same recompile with nothing changed). Differences are baseline minus arm, so a cost is positive. The verdict rule was written and tested before the run: under or
over 0.05 ms only when the pooled 95% interval clears it and both control arms' intervals include 0.

**Conditions.** ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro), 1440x900 at DPR 2 (canvas 2880x1800), sim frozen at tick 160 (161 on arid day `high`), own
dev server, music off, one browser, tree `ebdc71f90`. 1-minute load 2.8 to 4.5 during the runs (5-minute 3.1 to 7.6; no other measurement was running). 28 blocks
of 16 synced frames, each block timed as one span because `performance.now` steps 0.1 ms here. Views: the force (the side-0 unit nearest its median tile) at zoom
1, 1.6 and 2.5; arid is `beit_sahwan_outskirts`, dusk the same with `&tod=dusk`, rain `ein_qasab`. 16 glint clones; 12 materials drawn without the lobe in every
view of the `glint-program` arm. On the arid views hiding the layer drops the pre-bloom peak from 1.9 to 4.8 down to about 0.6 to 0.7, and compiling the lobe out
lands on the same figure.

Pooled over the three zooms (n=84), mean and 95% half-width, ms:

| Scene, preset | frame at zoom 1 | null | layer hidden | same-shader recompile | **lobe compiled out** | rule says |
|---|---|---|---|---|---|---|
| arid day, high | 17.2 | 0.019 ±0.063 | -0.117 ±0.179 | 0.082 ±0.066 | **0.094 ±0.073** | not resolved (a control reads nonzero) |
| arid day, medium | 13.2 | 0.079 ±0.052 | 0.087 ±0.049 | -0.024 ±0.049 | **0.097 ±0.048** | not resolved (a control reads nonzero) |
| arid dusk, high | 17.1 | 0.029 ±0.062 | 0.068 ±0.051 | -0.019 ±0.060 | **0.131 ±0.052** | over 0.05 |
| arid dusk, medium | 13.5 | 0.020 ±0.053 | 0.023 ±0.056 | -0.011 ±0.049 | **0.073 ±0.048** | not resolved |
| rain, high | 15.8 | 0.022 ±0.066 | -0.057 ±0.063 | -0.054 ±0.063 | **0.057 ±0.063** | not resolved |
| rain, medium | 12.4 | -0.003 ±0.046 | 0.022 ±0.045 | 0.006 ±0.047 | **0.035 ±0.052** | not resolved |

**Read.** By the rule, one of six is over the estimate, none is under, five are not resolved. Taken together (an average made after the run, not part of the rule):
the compiled-out arm averages 0.08 ms against 0.00 for the same-shader recompile and 0.03 for the null, and is positive in all six. So the lobe probably costs
about 0.05 to 0.1 ms, at or above the estimate, about half a percent of a 16.7 ms frame. The control arms reach 0.08 by themselves, so this instrument cannot
resolve it more finely. No shader, gain or preset was changed.

A first run the same day, timing frame by frame, is not a result: its differences were multiples of the 0.1 ms step.

Not measured: `low`, any GPU but the M3 Pro, the WebGPU path (the node twin of the lobe is not built), and a force larger than the sandbox's.
## Runs and the anchor seal (GH-73 B1, 20 Dec 2026)

**Conditions.** Apple M3 Pro (12 cores), Node v26.13.1, one process, no browser or GPU, load average 1.4 to 1.8.

**A run's stake is a 1x1** (`pnpm perf:recompute -- --size=1`, new flag; the default is still the 2x2). Medians, add / remove,
CPU time, 50 runs after 3 warm-ups:

| Case | 1x1 | 2x2 (same run, same box) |
|---|---|---|
| `beit_sahwan_outskirts` 48x48, first spot, 128 followed | 0.071 / 0.088 ms | 0.157 / 0.262 ms |
| `wadi_tarfan` stretched to 80x80, centre, 100 followed | 1.80 / 0.93 ms | 2.62 / 1.39 ms |

**The anchor labelling** (a throwaway probe, not a tool): `placementReason` of an accepted 12-tile wire run (both masks, two
labellings each) nearest the centre of `wadi_tarfan` stretched to 80x80, 550 calls after 3 warm-ups: median 0.174 ms, p95 0.207 ms
with 10 anchors (the most any shipped mission registers); 0.172 / 0.201 ms with 64 (`MAX_SEAL_ANCHORS`). It runs at a request,
once per accepted run at `applyConstruct`, and again at each stake: well under 1% of a 50 ms tick.

**Own units shut in (GH-2957, 22 Dec 2026).** A throwaway probe on the same machine at load 30 to 50, so read the differences,
not the levels: `placementReason` of a 12-tile wall on an open 96x96 map (400 calls, two runs), before and after. Median 0.53 to
0.59 ms -> 0.84 to 0.86 ms with 10 anchors, about 0 -> 0.27 to 0.31 ms with none; the same for a line that closes nothing and one
that closes a dead end, and the same at 40 and 300 units (the cost is one flood a mask, not the unit scan). A tick that stakes or
advances a tile: median 1.24 to 1.29 -> 1.36 to 1.58 ms with 10 anchors, 0.72 to 1.09 -> 1.15 to 1.43 ms with none, under 3% of a
50 ms tick, about twice in a tile's build time. A refused drag asks prefix by prefix (`planRun`), so its hover pays up to 12 of
these.

Where each builder goes next is asked per builder as a tile is finished: on an open 96x96 with 10 anchors at load 23, a 12-tile
wall, two runs, median 0.38 to 0.48 -> 0.63 to 0.67 ms with one builder, 0.72 to 0.73 -> 1.78 to 1.79 ms with six (worst single
tick 2.07 ms), once per tile laid. When a tile stakes the builders are asked once a tick, one flood for all on the same ground,
so the ceiling (`MAX_SITES` 8 lines, all in step) does not grow with stakes times builders: stake and finish ticks, median 10.7
-> 10.6 ms with 6 builders a line and 10.5 -> 9.9 ms with 12, worst 17.3 -> 14.2 and 16.0 -> 23.3 ms. An earlier cut asked at
every stake and read 43 and 71 ms there at a lower load.

## The foot cost's repair (GH-73 B5, 21 Dec 2026)

**Conditions.** Apple M3 Pro (12 cores), Node v26.13.1, one process, no browser or GPU, load average 3.0 to 3.3 (falling from
a busy hour: 9.6 over five minutes).

A costed barrier's stake and removal flip the foot COST of its tile, not the foot mask: foot fields take the cost repair
(`FlowField.repair(..., costOnly)`), vehicle fields the ordinary closing and opening one (a costed barrier is wheeled).
`pnpm perf:recompute -- --size=1 --type=<id>` (the new `--type` flag) stakes and removes one tile of that catalogue type with the
pool full; the first column is the default type (`shanty`, the catalogue's first: it blocks like any wall), read in the same minute. Medians, add / remove, CPU time, 50 runs after 3
warm-ups:

| Case | `shanty` 1x1 (blocks) | `concertina_wire` 1x1 (30) | `earth_berm` 1x1 (10) |
|---|---|---|---|
| `beit_sahwan_outskirts` 48x48, first spot, 128 followed | 0.073 / 0.090 ms (`t_wall` 0.071 / 0.088) | 0.071 / 0.088 ms | (not read) |
| `wadi_tarfan` stretched to 80x80, centre, 100 followed | 1.88 / 0.94 ms | 2.00 / 0.99 ms | 2.07 / 1.04 ms |

The cost repair costs what a blocking stake's does, within 10%: no fallback to a full compute is needed, and a run of wire laid a tile at
a time pays the per-tile figure above per stake, as B1's walls do. The movement term is one byte read and one `fx.mul` per
foot unit per tick, and only once a costed barrier has stood (`footCostLive`); a world without one runs no new instruction.

## The tunnel spoil marks (GH-3329, 28 Dec 2026)

Five times a second the renderer rewrites the marks of disturbed earth over the tunnel routes a player has found
(`writeTrailInstances`). It used to look at every tile of the map once per found route. It now walks a list of the tiles the routes run
under, made once a battlefield. The marks, their strengths, their order and their count are the same.

**Conditions.** Apple M5 Pro (18 cores), Node v26.13.1, CPU only (no browser, no GPU: the upload and the draw are not in it), a busy
machine at load average 27 to 34, base 1676c8bc8. The old and the new code ran in turn, three times each, in the same four minutes. The script times the
code it is committed with; "before" is the same worlds and the same loop over a copy of the base's `trail-mesh.ts`, which is not committed. Read
the ratios, not the microseconds. `npx tsx src/perf/trail-redraw-cost.ts` in `tools/`: a real `Sim`, every route found and
covered in fresh spoil, which is the most a redraw can have to write. "Units" is what the game asks: `Sim.sideSeesTile` with 40 units.
"All seen" leaves that question out, so it is the walk and the writing alone. Median of 600 redraws, the middle one of the three runs:

| Map | Routes | Tiles under a route | All seen: before | after | Units: before | after |
|---|---:|---:|---:|---:|---:|---:|
| 48x48 | 4 | 95 | 119 us | 4 us | 144 us | 19 us |
| 48x48 | 16 | 364 | 447 us | 9 us | 511 us | 69 us |
| 96x96 | 4 | 191 | 697 us | 5 us | 778 us | 64 us |
| 96x96 | 16 | 748 | 1,905 us | 20 us | 2,265 us | 296 us |

Making the list costs about one old redraw (0.2 ms at 48x48 with 4 routes, 2.6 ms at 96x96 with 16), at the first redraw of a battlefield
and again only if the sim is given another route. A battlefield whose routes are never found pays it too, once; it paid nothing before. What is left on a found route is the sight question, one a tile with spoil on it.

**Not measured:** the frame in a browser, and the buffer upload, which still sends the whole map's worth of instances at each redraw.

## The hill colouring at medium and low (GH-3333, 30 Dec 2026)

The rock and hollow blending (GH-1226) had been timed on `high` only. This is `medium` and `low`. It is drawn only on the
WebGPU path, which a mission cannot use today (`&gpu=` is read in the sandbox alone, and the legacy renderer has no blend), so
it takes nothing from a mission now.

| Target (GH-1226 design, sections 3.5 and 5) | Reading | Mark |
|---|---|---|
| Frame median, on minus off, at most +0.3 ms at `medium` | 12 views: 4 over (+0.36 to +0.60 ms, two of them by 0.06 ms), 8 inconclusive, none met. In 6 of the 12 every round was over. | **Not met** in 4 views; the size is rough, see below |
| Frame median at `low`, at most +0.15 ms (over it, the design says `low` builds no stage) | 12 views, all inconclusive. In 6 of the 12 every round was over. | **Inconclusive** |
| Frame p95, at most +0.5 ms | `medium`: 1 view met, 3 not, 8 inconclusive. `low`: 2 met, 3 not, 7 inconclusive. | **Not met** in 6 views |
| Draw calls, passes, programs: +0 | +0 calls in every pass, +0 triangles, +0 programs, in all 24 views of all 3 rounds | **Met** |
| Field preparation on 96x96, at most 20 ms | 22.2 to 26.7 ms over 20 boots of two maps | **Not met** |
| Field preparation on 48x48, at most 5 ms | 10.6 to 12.7 ms over 10 boots | **Not met** |
| Texture memory: +144 KiB (48x48), +576 KiB (96x96) | field +147,456 and +589,824 bytes, plus one 1x1 texture of 5 bytes, not identified | **Met** on bytes; 2 textures where the design says 1 |

**Conditions.** Apple M3 Pro (12 cores, 36 GB), macOS 27.3.1, headless Chromium, ANGLE on Metal, backend `node-webgpu`
(adapter "apple / metal-3"), Vite dev server, 1280x720 at DPR 2 (canvas 2560x1440), music off, one browser, sim at tick 0,
base 6f887fff4. Load (1 minute) 1.2 to 4.3 while timing (each new set of pages waited for 4 or less) and 2.2 to 4.0 at the boots;
other work on the Mac was asked to stop for the run. Memory is three's own byte count, not a reading from the GPU.

**Method.** Frame times come from the perf harness's renderer and world (`tools/src/perf/webgpu-page.ts`) on the backend
the game takes with `&gpu=webgpu`, not from the game's own page: arid base ground tones on every map, no
environment light, the units held still. A view has no figures unless it says so. The blend's tones are the map's own theme, so `qarn_hadid` and `umm_zeitoun`
(highland) have the red-soil joint step and `milh_flats_l` (arid) does not. "Off" is a boot with no blend tones, so the ground
compiles without the stage; the `height-blend` debug layer is not used, because it sets the amount to 0 and leaves the shader
running. Each map and preset had three live pages, booted in this order: off, on, a second off. Each view ran 8 blocks of 30
frames a page, in rotating order; a frame is timed from its start to GPU idle, on a timer that steps in 0.1 ms. A round's
reading is the median over blocks of on minus the mean of the two off pages. Three rounds. The rule was fixed before them:
rounds spread (largest minus smallest) wider than the target is inconclusive, otherwise the median of the rounds is held to
the target.

**On is on and off is off.** Each page's ground record was read back (on: the baked field, amount 1, the preset's options;
off: no record), a `medium` or `low` page had to draw no ambient occlusion, and for each map and preset in each round the on
frame differed from off by 673,599 to 896,073 pixels while the second off differed by 0. Before the rounds, five bad inputs
were run and each was refused: the off switch ignored ("the ground still has a record"), the field never baked, `high` built
where `medium` was asked, `high` built where `low` was asked, and an off frame offered as the on frame.

**Frame time, on minus off, in ms.** "Off2" is the second off page against the first: what the method reads when nothing differs.

| Map | Preset | View | Rounds 1 / 2 / 3 | Median | Mark | Off2, rounds | p95 median (spread) | p95 mark |
|---|---|---|---|---:|---|---|---:|---|
| `qarn_hadid` | medium | z0.5 | +1.40 / +0.05 / +0.16 | +0.16 | inconclusive | +0.48 / +0.08 / -0.42 | -0.25 (2.25) | inconclusive |
| `qarn_hadid` | medium | z1 | +0.66 / +1.00 / +0.91 | +0.91 | inconclusive | +0.53 / -0.15 / +0.02 | +0.95 (0.95) | inconclusive |
| `qarn_hadid` | medium | z2.5 | +0.19 / +0.74 / +0.84 | +0.74 | inconclusive | +0.42 / -0.07 / -0.02 | +0.75 (0.80) | inconclusive |
| `qarn_hadid` | medium | z0.5, 300 figures | +0.35 / +0.36 / +0.55 | +0.36 | not met | +0.45 / +0.33 / +0.15 | +0.90 (0.50) | not met |
| `qarn_hadid` | low | z0.5 | +1.04 / -0.11 / +2.20 | +1.04 | inconclusive | +1.12 / +0.40 / -0.02 | +1.00 (3.50) | inconclusive |
| `qarn_hadid` | low | z1 | +1.39 / -0.30 / +1.91 | +1.39 | inconclusive | +0.90 / +0.17 / +0.88 | +1.00 (1.55) | inconclusive |
| `qarn_hadid` | low | z2.5 | +1.36 / +0.23 / +0.49 | +0.49 | inconclusive | +0.15 / -0.17 / +0.10 | +0.85 (1.80) | inconclusive |
| `qarn_hadid` | low | z0.5, 300 figures | +0.18 / +0.24 / +0.87 | +0.24 | inconclusive | +0.53 / +0.15 / +0.55 | +1.05 (0.30) | not met |
| `umm_zeitoun` | medium | z0.5 | +0.54 / -0.37 / +0.00 | +0.00 | inconclusive | +0.35 / +0.60 / -0.65 | -0.05 (1.75) | inconclusive |
| `umm_zeitoun` | medium | z1 | +0.12 / +0.75 / -0.96 | +0.12 | inconclusive | +0.28 / +0.00 / -1.90 | +0.05 (1.00) | inconclusive |
| `umm_zeitoun` | medium | z2.5 | +0.31 / +0.42 / +0.49 | +0.42 | not met | -0.02 / -0.05 / -0.03 | +0.40 (0.20) | met |
| `umm_zeitoun` | medium | z0.5, 300 figures | +0.14 / +0.47 / +0.05 | +0.14 | inconclusive | +0.52 / +0.50 / +0.05 | +0.80 (0.40) | not met |
| `umm_zeitoun` | low | z0.5 | +0.26 / -0.92 / +1.25 | +0.26 | inconclusive | -0.08 / -0.60 / +0.55 | +0.65 (4.05) | inconclusive |
| `umm_zeitoun` | low | z1 | +1.50 / +1.31 / +1.26 | +1.31 | inconclusive | -0.87 / +0.70 / -0.82 | +0.80 (0.25) | not met |
| `umm_zeitoun` | low | z2.5 | +0.46 / +0.83 / +0.59 | +0.59 | inconclusive | -0.08 / +0.32 / +0.40 | +0.50 (0.20) | met |
| `umm_zeitoun` | low | z0.5, 300 figures | +0.54 / -0.18 / -0.06 | -0.06 | inconclusive | +0.30 / -0.10 / +0.28 | +0.50 (1.70) | inconclusive |
| `milh_flats_l` | medium | z0.5 | -0.76 / -2.98 / -1.60 | -1.60 | inconclusive | -2.48 / -0.57 / +1.82 | -2.45 (5.15) | inconclusive |
| `milh_flats_l` | medium | z1 | +0.59 / +0.83 / +0.60 | +0.60 | not met | -0.10 / -0.02 / +0.20 | +0.60 (0.55) | inconclusive |
| `milh_flats_l` | medium | z2.5 | +2.19 / +2.82 / +0.75 | +2.19 | inconclusive | +0.17 / -0.05 / -0.05 | +1.15 (0.90) | inconclusive |
| `milh_flats_l` | medium | z0.5, 300 figures | +0.56 / +0.36 / +0.34 | +0.36 | not met | +0.15 / -0.03 / +0.18 | +1.35 (0.50) | not met |
| `milh_flats_l` | low | z0.5 | -2.06 / +1.69 / +2.84 | +1.69 | inconclusive | +1.53 / +2.62 / -0.15 | +2.95 (6.80) | inconclusive |
| `milh_flats_l` | low | z1 | +0.14 / +0.45 / +0.31 | +0.31 | inconclusive | -0.25 / -0.32 / +0.30 | +0.35 (0.20) | met |
| `milh_flats_l` | low | z2.5 | +0.82 / +1.56 / +1.61 | +1.56 | inconclusive | -0.65 / -0.35 / -0.80 | +2.10 (1.80) | inconclusive |
| `milh_flats_l` | low | z0.5, 300 figures | +0.58 / +0.79 / +0.66 | +0.66 | inconclusive | +0.17 / +0.28 / -0.10 | +1.45 (0.00) | not met |

**Why the frame readings are rough.** On several views the time of a frame sat in one of two states about twice apart (for
example 9 and 18 ms, or 24 and 54 ms with 300 figures) and moved between them in the middle of a view. At 300 figures the
change is regular: in all 18 readings the first off page went slow at its 5th block of 8 and the other two pages at their 6th,
which points at the harness rather than at other load. The cause was not found, so none of these is a safe figure for what a
frame takes. In 34 of the 72 readings the two off pages differ by more than 0.3 ms. `low` also reads higher than `medium`
although it compiles less of the stage, which says the same: the median of the 36 round readings in the table is +0.63 ms at
`low` against +0.45 ms at `medium` (their means, +0.71 against +0.36).

Looked at afterwards, and not part of the marks: keeping only the blocks where the three pages' block medians were within 1.3
times of each other, the median over those blocks of on minus the mean of the two off pages is +0.55 ms at `medium` (above 0
in 82% of 245 blocks of 288) and +0.66 ms at `low` (80% of 248), against +0.10 ms for the second off page minus the first (above
0 in 58% and 57%). So the blend does take time; this method cannot say how much to 0.3 ms.

**Preparation.** The first bake of the field on a fresh page of the game itself (`?sandbox=<map>&gpu=webgpu`), five boots each.
The bake call only: not the lazy import, the texture or the upload. A dev-server build; a production build was not timed. The
game built the full stage at `medium` (joints on highland) and tone only at `low`.

| Map | Size | `medium`: median (range), ms | `low`: median (range), ms |
|---|---|---|---|
| `milh_flats_l` | 96x96 | 24.1 (24.0 to 25.2) | 25.6 (24.6 to 26.7) |
| `long_crest` | 96x96 | 25.1 (23.8 to 25.7) | 24.2 (22.2 to 24.8) |
| `qarn_hadid` | 48x48 | 12.2 (10.6 to 12.7) | 10.9 (10.7 to 11.8) |

**Follow-ups proposed.** No look or preset is changed here.

1. Preparation is over on both sizes. Profile the bake, then make it cheaper or take it off the loading path. Where its time
   goes was not measured.
2. Before anyone sheds part of the stage: a way of timing that can resolve 0.3 ms, starting with the two states.
3. If the frame stays over, the design's order is: `medium` goes tone only; then joints on `high` only; then `low` builds no
   stage; each read again, and the lead picks. These numbers do not pick a step: `low`, already tone only, reads no lighter.
4. The `webgpu:abba --height-blend` column draws every map with the arid blend tones, has no preset option, and takes its z1
   and z2.5 views after the first figure count. The 2 Dec table on GH-1226 came from it, so its highland rows had no joint
   step; if it ran with 0 and 300 figures, as its columns suggest, its z1 and z2.5 views had no figures.

**Not measured:** z1 and z2.5 with 300 figures (the 2 Dec table heads those columns "last"), `high` with the map's own tones, a collapse splice, a production build, another GPU, the JavaScript heap, and
80x80 (the one map of that size is opted out of the blend). The driver that took these readings is not committed.
