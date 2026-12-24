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

| | types warmed | before | after |
|---|---|---|---|
| `beit_sahwan_3_clearance`, legacy (the most of any mission, with `khan_rafid_3`) | 7 | 650, 700 | 883, 900 |
| `wadi_halam_5_depot`, legacy | 6 | 567, 567 | 733, 733 |
| `umm_zeitoun_3_clearance`, legacy | 6 | 650, 667 | 717, 733 |
| sandbox `beit_sahwan_outskirts`, legacy | 11 | 967, 967, 1000 | 1250, 1267, 1267 |
| the same, WebGPU (sandbox only) | 11 | 2250, 2250, 2300 | 3883, 3950, 4033 |

## Graphics memory

A vehicle's picture used to go up when it was first seen; it goes up in the first frame now, and nothing is taken down before the mission
ends. **A player who never meets a wave holds up to 110 MiB more.** Against `perf:memory`'s mission limit of 1015 MiB (the same on CI and here):

- `wadi_halam_5_depot` after 120 s of play goes from 919.3 to **1029.6**, over it. `perf:memory` does not walk that mission by default.
- `jurf_nadi_4_subterranean` crosses at the start, 974.2 to **1019.9**.
- `umm_zeitoun_4_clearance`, which is walked: 971.3 to 996.7, 18 MiB under.
- `mina_sahil_1_buildup` (1057.2) and `mina_sahil_3_clearance` (1085.0) are over it at the start with or without this.

Is the most a mission can reach higher? No: the ledger after one of every type the mission has a template for has stood in view is the same.
That includes the build-menu types (`jeep_shoded` 24.3 MiB, `apc_eitan` 54.2 MiB where no force fields them), which are not warmed.

| MiB, legacy | start, before | start, after | every type met and ordered, before | the same, after |
|---|---|---|---|---|
| `wadi_halam_5_depot` | 884.9 | 995.2 | 995.2 | 995.2 |
| `beit_sahwan_3_clearance` | 833.0 | 943.3 | 967.6 | 967.6, 985.4 |
| `umm_zeitoun_4_clearance` | 971.3 | 996.7 | 1021.0 | 1021.0 |
| `jurf_nadi_4_subterranean` | 974.2 | 1019.9 | 1098.4 | 1098.4 |
| `mina_sahil_1_buildup` | 1057.2 | 1057.2 | 1135.7 | 1135.7 |
| `mina_sahil_3_clearance` | 1085.0 | 1085.0 | 1169.5 | 1169.5 |

Not explained yet: on eight missions 5.7 to 24.4 MiB more goes up than those two types account for (18.1 of it is why `beit_sahwan_3_clearance` has
two figures). No vehicle type fits those sizes on the 20 missions that show none; the likely source is a soldier the added vehicles bring into sight.

Over all 49 missions the start is at most 958.3 but for those five. Warming the build-menu types at load too
(case 2 done that way) would put the last column at the start.

Sandbox, 11 types: legacy 732.4 to 953.2; WebGPU 729.9 to 954.8 (textures and buffers counted where the page creates them). The WebGPU
renderer runs in the sandbox only, so there is no mission reading of it. `perf:memory`, 120 s of play, the other walked missions:
`qarn_hadid_3` 907.5 and 907.5, `khan_rafid_3` 885.1 and 930.9.

## Not covered

- A type that loads only when it is ordered (the build menu), case 2 of GH-3167: 47 to 72 ms on legacy, unchanged. It needs GH-3146's tile queue.
- A vehicle's first hit (its damage picture) and its first shot: not measured.
- On WebGPU a type with a team mark (the Lavi) is warmed for one side only.

## PR text

### Summary

The first time a vehicle type came into view its picture was uploaded and its shaders were built inside one frame, a freeze of 36 to 103 ms
(48 to 129 on the sandbox-only WebGPU renderer). The first frame of a mission now draws one of every loaded vehicle type far off the map,
standing and driving, and on WebGPU dying too. A wave's vehicle now arrives, drives and dies in frames of 7 to 16 ms.

**Graphics memory:** what used to be taken as vehicles came into view is taken at the start, up to 110 MiB. `wadi_halam_5_depot` reaches 1029.6
MiB after two minutes of play (919.3 before) and `jurf_nadi_4_subterranean` starts at 1019.9 (974.2), both over `perf:memory`'s 1015 limit; its
default walk has neither. A player who meets every vehicle reached the same figures before.

**Loading:** 0.07 to 0.25 s more on the missions measured, 0.3 s in the sandbox with 11 types, and 1.6 to 1.7 s there on WebGPU. All of it is
in the first frame after the Deploy click. Types that load only when ordered are not covered, so GH-3167 stays open.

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
