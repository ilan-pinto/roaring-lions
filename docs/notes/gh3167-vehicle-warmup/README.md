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

These rows are from 24 Dec, before the memory limit below and before GH-3146 and GH-3173. A shorter repeat on 28 Dec, with both in, is under the table of missions.

What is left in the last row is the smoke and fire picture's own first draw (2 programs on legacy, 3 pipelines on WebGPU), not the vehicle's.

## Which types: all of them, on every shipped mission

What was taken when a vehicle came into view is taken at the start now, and nothing is taken down before the mission ends. `perf:memory` allows a
mission 1015 MiB (the same on CI and here), so the first frame counts what the mission holds and stops before it would pass that
(`units/warm-budget.ts`). The player's own types come first, then the others in the order the mission brings them; the first that would
pass ends it, and that type and all after it arrive as they did before. A mission that is over already warms nothing.

**Read on 28 Dec 2026, with GH-3146 (shared pictures) and GH-3173 (smaller pictures) in: all 48 missions that load a vehicle warm every type, none
is left as it was.** The 49th, `bir_tarsha_1_recon`, loads none. On 24 Dec, before those two, it was 39 of 48, and six warmed nothing.
The limit stays for what a mission may load later: a brigade's bought vehicles bring 21 to 42 MiB a type (GH-3223), and the first that would pass is left out.

The ceiling is 865 MiB of what the renderer can count of itself at that moment (scene, soldiers, buildings, ruins if loaded, the player's own vehicles,
the shadow map). The rest of the 1015:

- 80 for what the count does not see (canvas, the composer's targets): 66 to 80 on the missions where everything counted had been drawn, 24 Dec.
- 70 for what play adds that no vehicle brings: `wadi_halam_5_depot` gained that in 120 s, nearly all of it ruin pictures, 24 Dec.

The missions that hold the most at the start, and those the table of 24 Dec had to leave types out on. MiB, production build, 1400x900 at 1x, `high`, Metal.
"Late" is `perf:memory --late`: every type the mission loads has been in view and one building of each type has fallen. "Before" is GH-3173's table.

| mission | types warmed | start, before | start, after | late, before | late, after |
|---|---|---|---|---|---|
| `beit_sahwan_3_clearance` | 7 | 641 | 720 | 1012 | 1013 |
| `khan_rafid_3_clearance` | 7 | 677 | 729 | 1008 | 1009 |
| `mina_sahil_3_clearance` | 4 | 731 | 738 | 1002 | 1003 |
| `qarn_hadid_3_clearance` | 4 | 699 | 706 | 987 | 989 |
| `mina_sahil_1_buildup` | 3 | 711 | 742 | 979 | 982 |
| `jurf_nadi_4_subterranean` | 4 | 666 | 719 | 977 | 980 |
| `wadi_halam_5_depot` | 6 | 646 | 725 | 953 | 954 |
| `umm_zeitoun_4_clearance` | 6 | 699 | 731 | 966 | not read |
| `khan_rafid_2_foothold` | 5 | 723 | 719 | 955 | not read |
| `deir_amun_2_foothold` | 4 | 643 | 690 | 922 | not read |

No mission starts above 742 MiB, and the largest rise at the start is 93 (`beit_sahwan_1_recon`). The most a mission can reach hardly changes: 1 to 3 MiB more on
the seven read late, because the vehicles would have come into view anyway. `beit_sahwan_3_clearance` has 2 MiB of the 1015 left, as GH-3173 says.

## The repeat of 28 Dec, with GH-3146 and GH-3173 in

Same sandbox and method as the first table, one page per type and renderer: dev at 554cb0a15 against this branch (with GH-3103 and GH-3117 under it). The 12
types this sandbox loads at boot, `technical` now among them. Milliseconds from `frame()` to the GPU idle.

| frame | legacy, dev | legacy, this | WebGPU, dev | WebGPU, this |
|---|---|---|---|---|
| a type's first arrival | 51 to 117, one at 15 | 8 to 15 | 61 to 112 | 10 to 14 |
| programs or pipelines built then | 0 to 15 | 0 (`loiter_drone` 1) | 9 to 15 | 0 |
| its first death | 14 to 19 | 12 to 18 | 53 to 149 | 10 to 19 |
| the first death of the page, any type | 34 to 45 | 35 to 45 | 181 to 201 | 68 to 132 |

The page's first type of all on dev also builds what every vehicle shares; that is the top of each range. The 12 types that load after the boot are not warmed and
arrive in 41 to 92 on legacy here, 51 to 130 on dev. Two pages of this branch were run again: three such types had read up to 797 the first time, and 17 to 134 the second.

From the page's address to a sandbox that can be played, dev server: 2.2 s to 2.8 on legacy, 2.5 to 4.8 on WebGPU.

## Loading time

The work falls in the first drawn frame, which comes right after the Deploy click and was already the longest one. Milliseconds of that frame, 24 Dec,
with every type warmed, as now; not measured again since the pictures became smaller:

| | types warmed | before | after |
|---|---|---|---|
| `beit_sahwan_3_clearance`, legacy | 7 | 650, 700 | 883, 900 |
| `wadi_halam_5_depot`, legacy | 6 | 567, 567 | 733, 733 |
| `umm_zeitoun_3_clearance`, legacy | 6 | 650, 667 | 717, 733 |
| sandbox `beit_sahwan_outskirts`, legacy | 11 | 967, 967, 1000 | 1250, 1267, 1267 |
| the same, WebGPU (sandbox only) | 11 | 2250, 2250, 2300 | 3883, 3950, 4033 |

What it is made of, main thread, from a CPU profile of the sandbox (10 types; 24 Dec, three pages each, medians, ms):

| | first frame before | after | more programs | more pictures | more geometry |
|---|---|---|---|---|---|
| legacy | 1000 | 1183 | 0 | 124 | 0 |
| WebGPU | 2300 | 3733 | 1366 | 16 | 36 |

On WebGPU it is the shader programs, 166 more pipelines (399 to 565), not the pictures.

## Not covered

- A type that loads only when it is ordered (the build menu), case 2 of GH-3167: 47 to 72 ms on legacy, unchanged by this branch. It has its own (`claude/gh3167-ordered-vehicles`).
- A vehicle's first hit (its damage picture) and its first shot: not measured.
- On WebGPU a type with a team mark (the Lavi) is warmed for one side only.

## PR text

### Summary

The first time a vehicle type came into view its picture was uploaded and its shaders were built inside one frame, a freeze of 51 to 117 ms
(61 to 112 on the sandbox-only WebGPU renderer, one page each on dev at 554cb0a15). The first frame of a mission now draws one of each vehicle type it has loaded far off the map,
standing and driving, and on WebGPU dying too. A wave's vehicle now arrives, drives and dies in frames of 8 to 19 ms. The first
vehicle death of a page still costs 35 to 45 (68 to 132 on WebGPU): that is the smoke and fire picture's own first draw.

**Graphics memory:** what used to be taken as vehicles came into view is taken at the start, but never past `perf:memory`'s limit of 1015 MiB: the
first frame counts what the mission holds and stops in time. With GH-3146 and GH-3173 in, all 48 missions that load a vehicle warm every type. With everything
seen the heaviest mission reads 1013 MiB, one more than without this.

**Loading:** the first frame after the Deploy click was 0.07 to 0.25 s longer on the three missions measured (24 Dec, not repeated). The sandbox takes about
0.6 s longer to open with this and the two branches below it, and 2.3 s on WebGPU, nearly all of it shader programs. Types that load only when ordered are not covered, so GH-3167 stays open.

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

### For whoever lands second

`effectObjectsForGroundPhoto()` in `ThreeRenderer.ts` comes with `claude/gh3136`; dev does not have it on 28 Dec. Whichever of that branch and the blood (GH-3103, GH-3117)
lands second adds the blood's line to that list (the line is in GH-3117's text). `claude/gh3136`'s rings add one line next to it: both stay.

### Release notes

`data/release-notes/next.d/GH-3167.json`

### Art and AI disclosure

None.
