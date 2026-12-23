# GH-3103: blood and injuries, the mock (never merges)

Branch `mock/gh3103-blood`, from `origin/dev` 586b5549c. No PR. The lead's rulings are in GH-3103; this is the mock they asked for before anything is built in for good.

Everything is presentation. The sim is not touched (invariant 4): the renderer reads only events and arrays it already reads.

## What the mock draws (`&blood=1` or `&blood=2`; absent draws and installs nothing)

| Part | Where | What it does |
|---|---|---|
| Ground | `decal-maths.ts`, `decal-pool.ts`, `ThreeRenderer.stampBlood` | New decal kind `blood` (index 10, persistent pool, through `stampGroundDecal`, aged on the SIM clock). A pool spreads for 6 s, throws four satellite drops as it does, is fresh until 8 s, mid by 30 s, dry by 120 s. One pool per figure of a squad (placed by the figure's slot turned by the body's yaw), one under a wounded man. |
| Body | `units/blood.ts` | One shader rule for every team, tested in the figure's REST position (the `position` attribute, before skinning), so it rides the body through a clip, a topple or a ragdoll. A wound point per figure from a seed (the entity id plus the figure index): a dark opening, a wet bright rim, a stain that drips downward. Strength 2 adds a second wound and a 1.45x stain. Fresh to dry on the sim clock. No texture, no per-team asset. |
| Hit | `BloodSpatter` (units/blood.ts), `ThreeRenderer.spatterHit/bleedDead` | One instanced draw of at most 256 small drops, ballistic on the frame clock, 0.9 s life. Thrown from a hit (`fire` with `willHit`, from the line of fire) and from a death. A drop that lands leaves a small pool (every second one, so the shared 1,024-slot persistent pool is not eaten). `low` (`fxDetail` 0) spawns none. |
| Switch | `blood-flag.ts`, `sandbox-help.ts`, `main.ts`, `api.ts` | `&blood=1` or `&blood=2`. `RendererOptions.blood`. |
| Who | `bloodAllowed` (units/blood.ts), `ThreeRenderer.bloodFor` | The single gate: strength above 0, side not 2, and the catalogue's faction is not `civilian` (unknown counts as no). Every effect goes through it. |

What it does not do: nothing torn off, no missing limbs, no gore beyond the stain and the spatter. A man with no entry in `BLOOD_FIGURES` (today only `inf_squad`, `sarim_rifles`, `wounded_kdf`, `wounded_sarim`) gets the ground pool and the spatter but no body wound.

Legacy WebGL only. The node twin (WebGPU) has no blood term in the mock: its `decalAlphaOps` answers none for the new kind, and the unit hook has no twin. That is real-build work (below).

## The colour ramp (proposed): `blood` in `data/palette.json`, `theme_only`

`blood.0` `#8E1210` fresh, `blood.1` `#5C0F0E` drying, `blood.2` `#30160F` dry. `total_colors` 93 to 96. `pnpm validate:data` passes.

Measured by `tools/src/blood-palette-probe.ts` (report-only; `cd tools && node_modules/.bin/tsx src/blood-palette-probe.ts`, `ALL=1` for every row). CIE76, plain and under Machado 2009 severity-1 deuteranopia, protanopia and tritanopia. The worst of plain and simulated for `blood.0` (fresh), the tone that could be mistaken:

| Against | plain | worst under CVD |
|---|---|---|
| default hostile ring `#D93A2B` | 24.5 | **19.5** |
| default hostile text `#F26A55` | 31.6 | 31.6 |
| tritanopia hostile (same hex) | 24.5 | 27.9 |
| deuteranopia / protanopia hostile `#D55E00` | 36.8 | 33.2 / 37.7 |
| Sarim ring and marks | the team's hostile colours: the first three rows and their variants | |
| neutral (default / tritanopia, yellow and pink) | 77.5 / 57.1 | 55.0 / 45.6 |
| kedem blue, all sets | 94.6 to 103.0 | 69.2 to 99.7 |
| `vfx.fire` (the wounded own-side ring) / `vfx.ember` | 66.2 / 34.2 | 52.3 / 31.1 |
| skin ramp | 42.0 to 44.7 | 29.1 to 34.6 |
| terracotta ramp (roof trim) | 22.9 to 28.1 | 7.5 to 22.2 |

Honest reading: fresh blood is **not** as far from the hostile ring as the team colours are from each other (the team test's floor is 25; fresh blood reads 19.5 against the hostile red under deuteranopia). What separates them is lightness (blood is much darker) and shape (a patch under a man and a stain on a body, never a ring around his place). The two later tones are 32 and 40 away. If the lead wants more margin, darken `blood.0` (every step toward `#760E0D` buys about 6 points, at the cost of "bright", which the ruling asked for). The medic's ring is a ring in a team or amber colour, so it keeps its shape against a pool; the readability pictures below are what decide this, not the numbers.

The terracotta row is trim on buildings, never on the ground where a pool lies.

## What I checked here (SwiftShader, one browser, my own port; Metal is Old Mac's)

- Compiles and draws on the legacy path. A squad (3 men) and a wounded man bleed, the pools spread and darken, a spatter lands as small pools, the bodies lie after the fall.
- Kill a civilian with `&blood=2`: no stamp (the budget counter stayed 600), no material swapped. A caveat: in the sandbox the civilian template is not in the load table, so that path is refused by "unknown is not a soldier" and not by the faction string. `blood.test.ts` pins the gate with both wrong at once (below).
- Falsified: with `bloodAllowed` mutated to `return strength > 0;` the "never lets a civilian bleed" test goes red; restored, green.
- 222 render tests pass (decal pins updated for the new kind, 12 colours, index 10).

## The list for RL Old Mac (Metal)

One browser, music off, my port is irrelevant; use yours. Every URL is `http://localhost:<port>/?sandbox=<map>&tod=<day|dusk>&blood=<1|2>&gpu=legacy`. Maps: arid `beit_sahwan_outskirts`, green `wadi_halam_basin`, wet (rain) `ein_qasab`. The capture script I used is `tools/blood-mock-capture.cjs` (`GROUP=kdf|sar|civ node tools/blood-mock-capture.cjs <strength> <day|dusk> <out-prefix> <zoom> [map]`, `TIMES=0.6,4,12,60`, `FALL_DT=130`; it needs the dev server's port edited in, and chromium's path edited for Metal); it spawns the men with `__lions.sim.spawn`, kills them with `__lions.sim.debugKill`, advances with `__lions.step(n)` and `renderer.frame(1, dtMs)` (the fall is frame time: give it about 12 frames of 130 ms, the pools age on `step`), and clips around `renderer.worldToScreen`. Camera: `renderer.camera.zoom = 1` and `= 2.5`.

For each map, each of day and dusk, each of zoom 1 and 2.5, strengths 1 and 2:

1. **Rifle Squad `inf_squad` fallen by clip.** Spawn, step 2 ticks, one frame (so the entity exists), `debugKill`, then frames at about 0.2 s, 0.6 s, 4 s, 12 s and 60 s of sim time.
2. **Sarim Rifles `sarim_rifles` fallen by clip.** Same.
3. **Both by ragdoll.** The same with the sandbox flag `&ragdoll` added (Rapier loads on Metal; it fails on my container's proxy).
4. **A wounded man**, `wounded_kdf` and `wounded_sarim`: spawn, one frame, no kill; shoot at 0 s, then 12 s. Also with his medic's ring (`inf_medic_squad` next to him) to judge "the medic's ring stays the clearest thing at his place".
5. **The control:** the same scene with `blood` absent. It must be byte-identical to dev's (the off picture is the baseline).
6. **A civilian** (`civilians`, side 2) killed beside the squad, with `&blood=2`: it must show no stain, no pool.
7. **Readability in a fight:** one live firefight at strength 2 (`attack-move` the two squads at each other), zoom 1, a frame at 10 s and one at 40 s: is the fight still readable, do the living still read as living.
8. **Colour-blind and team sets:** settings `colour vision` deuteranopia, protanopia, tritanopia, and the four team-colour sets, on the squad-and-wounded scene at zoom 1. Judge a pool against the hostile ring and the Sarim marks.
9. **Cost:** 60 bodies on the ground (spawn 20 squads, kill them) on `high`, `medium` and `low`, frame time with `blood` absent, 1 and 2; plus `pnpm perf:census` figure if the gate tool can take the flag (it cannot today; see below).

## References (links only; not fetched from here)

My container refuses en.wikipedia.org, esrb.org and pegi.info, so none of these were opened. Check each before it goes in a PR. No photographs of real casualties are used or linked.

- Moulage (medical-training wound make-up): https://en.wikipedia.org/wiki/Moulage
- Stage blood and film make-up: https://en.wikipedia.org/wiki/Stage_blood
- How blood stains change colour as they dry: https://en.wikipedia.org/wiki/Bloodstain_pattern_analysis
- Strategy-game stills for how a pool and a stain read at RTS zoom: Company of Heroes (https://en.wikipedia.org/wiki/Company_of_Heroes) and Men of War (https://en.wikipedia.org/wiki/Men_of_War_(video_game))
- Rating descriptors for blood: https://www.esrb.org/ratings-guide/ and https://pegi.info/page/pegi-descriptors

## What the real build costs

Measured on this container: the mock's body shader, ground branch and spatter compile and draw. Not measured: frame time on any preset (SwiftShader here, no Metal). Everything per preset below is structure and arithmetic until Old Mac's item 9 is in.

| | `high` | `medium` | `low` |
|---|---|---|---|
| Body rule | one per-entity material clone per man (the Rifle Squad draws as ONE merged mesh: one clone each); the PROGRAM is shared, so no extra compile, no extra draw. About 120 ALU per figure fragment, on bodies that are down or wounded only | same | same, or a single wound (strength 1 only) if the number says so |
| Ground | the existing decal pool, 1 draw; a squad costs 3 stamps, a wounded man 1, a landing drop every second one. 60 bodies is about 180 stamps and about 30 splats of the 1,024 persistent slots shared with craters | same | same (it is a decal) |
| Spatter | +1 draw (an instanced blob batch, at most 5,120 triangles), a 256-slot CPU step per frame | same | none (`fxDetail` 0) |
| Draw-call census | +0 with the switch off (the spatter is created on first use, nothing is installed); +1 with it on. `pnpm perf:census` counts a living unit, so it does not see this and needs a "60 on the ground" row | | |
| Memory | 60 material clones plus 3 `Vector3`s and a few `Vector2`s each: small; they MUST be disposed with the entity or the wreck (the mock leaks them) | | |
| Decal program | the blood branch is compiled into every decal program, so even the off frame compiles a bigger shader; the real build should put it behind a define, as `THEME_WET` is, so off is today's program byte for byte | | |

Real-build work the mock skips, so the estimate is honest:

1. **Node twin (WebGPU).** The unit hook needs a TSL twin written against `Ops<T>` like `civilian-hue.node.ts` (`UNIT_TERM_ORDER`, `unitTermTable`, `material-maths.ts`, `material-names.ts`, `unported.ts`); the decal needs the `blood` arm in `decalAlphaOps` and its `sel(...)`. The mock's `decal-maths.ops.test.ts` oracle answers none for it.
2. **Figure centres from the rig**, not the table: read each figure's pelvis bone's bind position for every infantry team, so a new team bleeds without a table row.
3. **Clone sites.** The mock cloned at death and at a wounded man's first frame, chaining the hooks the material already had. The real build must also cover the death-fade clone (`beginMeshDeathFade`) and `wounded-read.ts`'s lift, and dispose the clones.
4. **The Blood setting.** A "Blood" row in the settings screen through `settings.ts` and `t()` (on at first, the lead's ruling), `?blood` kept as the sandbox override, `bloodOf` in the app. `validate:ui`'s string rules apply.
5. **The civilian-never test**, for real: iterate the catalogue and fail if any `civilian`-faction type, or any unit type with `side 2` in a shipped mission, can reach `bloodAllowed`. The mock's test pins only the gate.
6. **Palette.** The `blood` ramp (3 colours, `theme_only`), `total_colors`, and the CVD rows above in a test with a floor the lead chooses (fresh blood against the hostile ring is 19.5 under deuteranopia today).
7. **Docs.** `docs/legal/age-rating-questionnaire-draft.md` answers 1.6 and 1.7; the "No gore, no blood decals" line in `docs/superpowers/specs/2026-08-04-unit-animation-design.md`; a release line.
8. **Gates.** `pnpm perf:census` row, the golden baselines (they must not move with the switch off: the shader define), the `ragdoll` scenario if blood is on in it.
