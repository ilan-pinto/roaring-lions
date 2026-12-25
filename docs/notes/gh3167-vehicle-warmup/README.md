# GH-3167, case 1: every vehicle type a mission loads is drawn once in its first frame

M3 Pro, ANGLE/Metal and WebGPU, headless Chromium, `high`, `beit_sahwan_outskirts`, day, one page at a time, one `frame()` per animation
frame, 24 Dec 2026. Milliseconds from `frame()` to the GPU idle; three pages per type and renderer, each with another order of the types.
"Before" is f39ee591e's vehicle code, "after" this branch. The 12 types are the ones the sandbox loads at boot; no fighting.

| frame | legacy before | legacy after | WebGPU before | WebGPU after |
|---|---|---|---|---|
| a type's first arrival | 36 to 103, one at 12 | 8 to 15 | 48 to 129 | 7 to 14 |
| programs or pipelines built then | 0 to 15 | 0 (`loiter_drone` 1) | 6 to 16 | 0 |
| its first metre | 10 to 37 | 10 to 13 | 9 to 80, one at 572 | 9 to 13 |
| its first death | 11 to 16 | 10 to 16 | 53 and up | 10 to 15 |
| the first death of the page, any type | 31 to 35 | 31 to 32 | up to 224 | 58 to 65 |

These rows are from before the memory limit below, which leaves `technical` as it was in this sandbox.

What is left in the last row is the smoke and fire picture's own first draw (2 programs on legacy, 3 pipelines on WebGPU), not the vehicle's.

## Which types: the memory limit

What was taken when a vehicle came into view is taken at the start now, and nothing is taken down before the mission ends. `perf:memory` allows a
mission 1015 MiB (the same on CI and here), so the first frame counts what the mission holds and stops before it would pass that
(`units/warm-budget.ts`). The player's own types come first, then the others in the order the mission brings them; the first that would
pass ends it, and that type and all after it arrive as they did before. A mission that is over already warms nothing.

The ceiling is 865 MiB of what the renderer can count of itself at that moment (scene, soldiers, buildings, ruins if loaded, the player's own vehicles,
the shadow map). The rest of the 1015:

- 80 for what the count does not see (canvas, the composer's targets): 66 to 80 on the missions where everything counted had been drawn.
- 70 for what play adds that no vehicle brings: `wadi_halam_5_depot` gains that in 120 s, nearly all of it ruin pictures.

**39 of the 48 missions that load a vehicle warm every type.** The nine that do not, MiB at the start on legacy:

| mission | before | after | warmed | left as it was |
|---|---|---|---|---|
| `wadi_halam_5_depot` | 884.9 | 884.9 | 4 | `gun_truck`, `technical` |
| `beit_sahwan_3_clearance` | 833.0 | 878.7 | 5 | `gun_truck`, `loiter_drone` |
| `deir_amun_2_foothold` | not read | 883.1 | 3 | `technical` |
| `jurf_nadi_4_subterranean` | 974.2 | 974.2 | 0 | 4 types |
| `umm_zeitoun_4_clearance` | 971.3 | 971.3 | 0 | 6 types |
| `khan_rafid_3_clearance` | 885.1 | 885.1 | 0 | 7 types |
| `khan_rafid_2_foothold` | 958.3 | 958.3 | 0 | 5 types |
| `mina_sahil_1_buildup` | 1057.2 | 1057.2 | 0 | 3 types |
| `mina_sahil_3_clearance` | 1085.0 | 1085.0 | 0 | 4 types |

After 120 s of play: `wadi_halam_5_depot` 962.0 (twice), `jurf_nadi_4_subterranean` 974.2. Without the limit they were 1072.0 and 1019.9. The last two missions of the
table are over 1015 with or without this: GH-3173.

The most a mission can reach is not changed: once every type has been in view the figures are the same with and without the warm. A long fight
goes higher than any of this, because each ruin brings its own pictures (GH-3173 has the count).

On eight missions the ledger rose 5.7 to 18.1 MiB more than the vehicles account for. Four were run again with only a type spawned that was drawn
already, and three rose by the same amount. It is a soldier type (`rpg_team`), the civilians or the smoke picture coming into sight. The fourth is a depth buffer
the size of the canvas.

GH-3181 moved the soldier types to the first frame as well, on the default path (`warmSoldierTypes`; a node boot already had
`warmSoldiersOnNode`). Named on Ein Qasab III by `tools/src/perf/frame-gap-trace.ts` (`+names`): the frame the enemy's motorbike team
came out of the fog sent its two pictures to the graphics card whole and built one program, 80 and 83 ms on two busy runs. The limit
above was already reckoned with every soldier template held, so this changes when those megabytes arrive and not how many. The smoke
picture (first seen at a mission's first collapse) is still met in play.

## Loading time

The work falls in the first drawn frame, which comes right after the Deploy click and was already the longest one. Milliseconds of that frame,
measured before the memory limit (so with 7 and 6 types on the first two rows; now 5 and 4):

| | types warmed | before | after |
|---|---|---|---|
| `beit_sahwan_3_clearance`, legacy | 7 | 650, 700 | 883, 900 |
| `wadi_halam_5_depot`, legacy | 6 | 567, 567 | 733, 733 |
| `umm_zeitoun_3_clearance`, legacy | 6 | 650, 667 | 717, 733 |
| sandbox `beit_sahwan_outskirts`, legacy | 11 | 967, 967, 1000 | 1250, 1267, 1267 |
| the same, WebGPU (sandbox only) | 11 | 2250, 2250, 2300 | 3883, 3950, 4033 |

What it is made of, main thread, from a CPU profile of the sandbox with the limit on (10 types; three pages each, medians, ms):

| | first frame before | after | more programs | more pictures | more geometry |
|---|---|---|---|---|---|
| legacy | 1000 | 1183 | 0 | 124 | 0 |
| WebGPU | 2300 | 3733 | 1366 | 16 | 36 |

On WebGPU it is the shader programs, 166 more pipelines (399 to 565), not the pictures.

## Not covered

- A type that loads only when it is ordered (the build menu), case 2 of GH-3167: 47 to 72 ms on legacy with this alone. The next section is its cure.
- A vehicle's first hit (its damage picture) and its first shot: not measured.
- On WebGPU a type with a team mark (the Lavi) is warmed for one side only.

## Case 2: a vehicle ordered from the build menu

It is decoded when it is ordered (GH-469) and was sent to the graphics card whole by the first frame that drew it. Now:

- `ThreeRenderer.setBuildOrders` gets the production list every tick, an empty one too. Every entry is decoded, as before.
- The pictures of what is being built NOW go into GH-3146's tile queue, one step a frame (`stepOrderedUnits`), one type at a time, the
  one that is ready first at the front. An item still waiting behind another on its line is only decoded.
- Then its first draw is made ready off the map, a frame each (`stepOrderFigures`): its programs compiled, one figure parked, the same
  figure moving. That is case 1's figure, split up because this happens in play.

**Is there time?** Yes, on `high` and `medium` alike: they send the same pictures (no unit's texture has a size cap). Frames are counted at
speed 2x and 30 frames a second; at 1x and 60 there are four times as many. The game keeps full build speed down to about 10 frames a second
at 2x (`shell/clock.ts`), so a slower machine has fewer frames: at 2x the last column needs 21 a second for `recon_drone`, and 10 with nothing
ahead of it. Below that a unit is ready first, and stalls as it did before.

| | build | frames | pieces | pieces + figure, with the longest picture in the game ahead of it from a second camp |
|---|---|---|---|---|
| Recon Dog robot (shortest build) | 10 s | 150 | 17 | 88 |
| `jeep_shoded` | 12 s | 180 | 17 | 88 |
| `recon_drone` (tightest) | 12 s | 180 | 51 | 122 |
| `scout_shachaf` (longest picture) | 24 s | 360 | 63 | 134 |
| `apc_eitan` | 28 s | 420 | 42 | 113 |

`tools/src/ordered_pictures.test.ts` holds this for all of them, from the shipped files. A ruin or a hit house in the same seconds takes
17 frames each out of the same queue: `recon_drone` still has room for three with everything else against it.

- **Ready first:** it draws in the frame it appears. A picture under way gets its last pieces in that frame, one not started goes up whole,
  as today; `tiledUploadStats().rushed` counts it. Drawing nothing stays limited to what it was, the decode not having landed.
- **Cancelled:** pictures not started come back out of the queue and stay off the card. The one under way is finished (up to 26.7 MiB, kept
  for the mission: half a picture is no use, and a new order sends only the rest). Nothing is decoded twice.
- **Mission left half way:** the queue is emptied, and a decode that lands afterwards queues nothing. After a lost graphics context
  every file is loaded again; a type on order with none on the field is loaded still encoded, so its pictures go up in pieces from the start.
- **Never at load:** a type nobody orders is neither decoded nor sent.
- **Squads** go the same way (5 to 17 pieces). Their first draw's programs are not made ready: no figure for them.
- **Not covered:** a drone swarm (its batch has no first clone; no build-menu type is one today) and the WebGPU renderer (the queue is
  legacy only). A captured frame is unchanged: a paint outside the running loop starts nothing.

**Not measured: the game.** What to read is in the PR's test plan.

`ThreeRenderer.ordered-warm.test.ts` runs whole frames against a model of the card that follows three's own upload rule. It goes red on 50
one-line breaks of the renderer, `ordered_pictures.test.ts` on 3 of its numbers, and the wiring check in `live-frame-wiring.test.ts` on 2 of
`main.ts`; the same copies unbroken stay green.

## PR text

### Summary

The first time a vehicle type came into view its picture was uploaded and its shaders were built inside one frame, a freeze of 36 to 103 ms
(48 to 129 on the sandbox-only WebGPU renderer). The first frame of a mission now draws one of every loaded vehicle type far off the map,
standing and driving, and on WebGPU dying too. A wave's vehicle now arrives, drives and dies in frames of 7 to 16 ms.

**Graphics memory:** what used to be taken as vehicles came into view is taken at the start, but never past `perf:memory`'s limit of 1015 MiB: the
first frame counts what the mission holds and stops in time. 39 of 48 missions warm every type, three warm some, and six that are full
at the start warm none and play as before. `wadi_halam_5_depot` is at 962 MiB after two minutes of play.

**Loading:** 0.07 to 0.25 s more on the missions measured, 0.2 s in the sandbox, and 1.4 s there on WebGPU, nearly all of it shader programs. All of it
is in the first frame after the Deploy click. Types that load only when ordered are not covered, so GH-3167 stays open.

Closes: none (case 1 of 2). Part of GH-3167

**Risk class:** R2 render

### Domain skills consulted

None: no art, terrain or effect changes; this is when a picture goes to the GPU.

### Falsification

`ThreeRenderer.vehicle-warm.test.ts` goes red on 18 one-line breaks: no warm call, no gear push, no plain push, no outline, outline culled, sets
culled, sets never culling again, drawn in view, never taken out, left in the scene, a cold type warmed, the swarm warmed, the switch
ignored, warmed every frame, the flag set only when a type is there, no team material, no death programs, the death root outlined.
`ThreeRenderer.vehicle-warm-node.test.ts` goes red on 11: one frame only, no fading figure, not transparent, no wreck, wreck hidden,
undrawn frames counted, not adopted, pushed once, node left out, no gear, no team material. The memory limit goes red on 19: each of the six things counted left out, the mission's order ignored, the player's own types not
first, dropped, or drawn on a mission that is over, the limit ignored, raised, met exactly, or skipped past, and five on the app's arrival order.
The "before" columns above are the measured red.

### Release notes

`data/release-notes/next.d/GH-3167.json`

### Art and AI disclosure

None.
