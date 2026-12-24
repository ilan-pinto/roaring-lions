# GH-3117: soldiers are warmed while a mission loads (node renderer)

M3 Pro, ANGLE/Metal and WebGPU, headless Chromium, 1280x720, `high`, `beit_sahwan_outskirts`, day, one page at a time, one
`frame()` per animation frame, 24 Dec 2026. Milliseconds from `frame()` to the GPU idle. "Off" is the same build with
`window.__rlProgramWarm = false`. Every number is one frame, one value per run.

| first frame of | WebGPU, off | WebGPU, on | legacy | calm frame |
|---|---|---|---|---|
| the first fall | 48.7, 48.4, 48.7 | 11.1, 11.2, 12.4, 13.2 | 15.7, 14.8, 15.8 | 7.7 to 10.1 |
| a second soldier type's first fall | 25.1, 22.8, 22.4 | 9.7, 8.2, 10.6, 9.7 | 8.9, 8.7, 8.3 | |
| the first wounded man | 118.7, 118.8, 121.0 | 19.6, 18.1, 21.0, 18.3 | 22.5, 23.3, 21.3 | |
| a soldier type nobody had drawn, arriving (3 types, 4 to 5 runs) | 63 to 79 | 17 to 30 | 21 to 37 | |

| render pipelines built | off | on |
|---|---|---|
| at the first fall | 3 | 0 |
| at the first wounded man, his ring included | 7 | 0 |

**Loading (WebGPU only; legacy is not touched).** About 0.35 s more on 2.7 s with every soldier type of the sandbox standing on the
map (3.09, 3.02 against 2.73, 2.66), about 0.55 s with three of them still to come (3.28, 3.21 against 2.65, 2.75): a type to
come costs more, because its standing man is drawn too. Drawing all of it in one frame of play was read at 636 ms.

**A type that lands in play** (a build-menu type, decoded when it is ordered) is drawn one mesh a frame. Read by switching the warm
on in play for the whole sandbox: 86 meshes, median frame 13 ms, p95 27, 3 of 86 over 33, worst 44 and 52.

**Not covered.** Vehicles. On WebGPU a vehicle type's arrival costs 102 to 128 ms (12 to 16 pipelines) and its first death 102 to
210 (16 to 19), 2.3 s for the first of a cold shader cache; legacy pays 91 to 104 for the first armoured carrier of a mission.
The physics' first step, four frames after a fall, is 36 to 45 ms on every renderer (GH-3159).

## PR text

### Summary

On the node renderer (`&gpu=webgpu`, sandbox only) the first fallen man of a mission cost a 48 ms frame and the first wounded man
119, because nothing had asked the GPU for their pipelines. The first frame of a mission, behind the loading screen, now draws every
loaded soldier type once, far off the map: already bleeding, and standing too if nobody on the field is of that type, so a wave's or
a reinforcement's arrival is covered as well. The first fall is now 11 to 13 ms and builds nothing. The wounded man's ring is warmed the
same way. Loading takes 0.35 to 0.55 s longer on that renderer. The legacy renderer is unchanged.

One fix with it: on the node renderer a wounded man had lost his brightness floor (blood was cut from the converted material, not the
original), so he drew darker than on legacy. `bloodifyEntity` now cuts from the original.

**Whichever of this stack and GH-3136 lands second** adds one line to `effectObjectsForGroundPhoto()` in `ThreeRenderer.ts`:
`...(this.bloodSpatter === null ? [] : [this.bloodSpatter.mesh]),`. GH-3136's minimap photograph hides a hand-kept list of effects, and
the blood drops in flight (`rl-blood-spatter`) are not on it. The pools are ground marks and stay in the photograph.

Closes GH-3117

**Risk class:** R2 render

### Domain skills consulted

None: no art, terrain or effect changes; this is when a pipeline is built.

### Falsification

`ThreeRenderer.blood-warm.test.ts` (in CI) goes red on 25 one-line breaks, listed in its header; one more, dropping the Blood test inside
the warm, changes nothing drawn and stays green. `tools/blood-programs.mjs` with `GPU=webgpu METAL=1 WARM=0` exits 1: "the first fall
built 3 render pipeline(s)".

### Release notes

Release-notes: none (flagged-off)

### Art and AI disclosure

None.
