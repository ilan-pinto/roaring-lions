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

What is left in the last row is the smoke and fire picture's own first draw (2 programs on legacy, 3 pipelines on WebGPU), not the vehicle's.

## Loading time

The work falls in the first drawn frame, which comes right after the Deploy click and was already the longest one. Milliseconds of that frame:

| | types | before | after |
|---|---|---|---|
| `beit_sahwan_3_clearance`, legacy (the most types of any mission) | 8 | 650, 700 | 883, 900 |
| `wadi_halam_5_depot`, legacy | 6 | 567, 567 | 733, 733 |
| `umm_zeitoun_3_clearance`, legacy | 6 | 650, 667 | 717, 733 |
| sandbox `beit_sahwan_outskirts`, legacy | 11 | 967, 967, 1000 | 1250, 1267, 1267 |
| the same, WebGPU (sandbox only) | 11 | 2250, 2250, 2300 | 3883, 3950, 4033 |

## Graphics memory

A picture that used to go up when its vehicle was first seen goes up in the first frame, and nothing is ever taken down before the mission
ends. So the figure is reached earlier and is not higher: "all met" is the ledger after one of every loaded type has stood in view.

| MiB, legacy | at the start, before | at the start, after | all met, before | all met, after |
|---|---|---|---|---|
| `wadi_halam_5_depot` | 884.9 | 995.2 | 995.2 | 995.2 |
| `beit_sahwan_3_clearance` | 833.0 | 943.3 | 967.6 | 967.6 |
| `umm_zeitoun_4_clearance` | 971.3 | 996.7 | 1021.0 | 1021.0 |
| `jurf_nadi_4_subterranean` | 974.2 | 1019.9 | 1098.4 | 1098.4 |
| `mina_sahil_1_buildup` | 1057.2 | 1057.2 | 1135.7 | 1135.7 |
| `mina_sahil_3_clearance` | 1085.0 | 1085.0 | 1169.5 | 1169.5 |

Sandbox, 11 types: legacy 732.4 to 953.2; WebGPU 729.9 to 954.8 (textures and buffers counted where the page creates them).
`perf:memory`, 120 s of play, against its limit of 1015: `qarn_hadid_3` 907.5 and 907.5, `umm_zeitoun_4` 971.3 and 996.7, `khan_rafid_3`
885.1 and 930.9. Not in its default walk: `wadi_halam_5_depot` 919.3 and **1029.6**, `beit_sahwan_3` 833.0 and 943.3.

## Not covered

- A type that loads only when it is ordered (the build menu), case 2 of GH-3167: 47 to 72 ms on legacy, unchanged. It needs GH-3146's tile queue.
- A vehicle's first hit (its damage picture) and its first shot: not measured.
- On WebGPU a type with a team mark (the Lavi) is warmed for one side only.

## PR text

### Summary

The first time a vehicle type came into view its picture was uploaded and its shaders were built inside one frame, a freeze of 36 to 103 ms
(48 to 129 on the sandbox-only WebGPU renderer). The first frame of a mission now draws one of every loaded vehicle type far off the map,
standing and driving, and on WebGPU dying too. A wave's vehicle now arrives, drives and dies in frames of 7 to 16 ms.

It costs 0.07 to 0.25 s in the frame after the Deploy click, and graphics memory that used to be taken as vehicles came into view is taken at the
start. The most a mission can reach is unchanged. Types that load only when ordered are not covered, so GH-3167 stays open.

Closes: none (case 1 of 2). Part of GH-3167

**Risk class:** R2 render

### Domain skills consulted

None: no art, terrain or effect changes; this is when a picture goes to the GPU.

### Falsification

`ThreeRenderer.vehicle-warm.test.ts` goes red on 18 one-line breaks: no warm call, no gear push, no plain push, no outline, outline culled, sets
culled, sets never culling again, drawn in view, never taken out, left in the scene, a cold type warmed, the swarm warmed, the switch
ignored, warmed every frame, the flag set only when a type is there, no team material, no death programs, the death root outlined.
`ThreeRenderer.vehicle-warm-node.test.ts` goes red on 11: one frame only, no fading figure, not transparent, no wreck, wreck hidden,
undrawn frames counted, not adopted, pushed once, node left out, no gear, no team material. The "before" columns above are the measured red.

### Release notes

`data/release-notes/next.d/GH-3167.json`

### Art and AI disclosure

None.
