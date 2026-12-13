# The unit value gate (GH-2048, A1 of the commercial-readiness plan): the spec

Refs: GH-2048; `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md` (A1; the visual criterion "(c) units pass a value gate against every theme's ground"); `rts-art-direction` (principle 1: silhouette and value first; the top gap "the value step between a unit and the ground is not gated").
Status: SPEC for render-vfx to build. REPORT-ONLY: it prints today's numbers and exits 0; the lead sets the bar before anything gates. Presentation only; nothing under `packages/sim/`.
Author: tech art (no image access here; the numbers come from the instrument once it runs on Metal or CI).

## 1. The question the gate answers
At the default zoom, does each unit type differ from the ground under it by a clear step in value, on every theme? The reading that matters is the one a player gets: the final frame, after the sun, the shadows, the tone mapper and the fog, not the palette key.

## 2. The metric (all of it defined here, so two builders cannot differ)
**Measured from the rendered frame by an A/B of the unit layer, not by segmentation.** Two repaints of the same frozen frame at zero elapsed time (the gate's own protocol): arm A with units, arm B with the `units` debug layer hidden. Everything else, the shadow map included, is identical between the arms.
- **Unit mask** = pixels where A and B differ by more than 2 of 255 in any channel, minus the unit's cast shadow: the sun shadow is disabled in BOTH arms for the body reading (a debug toggle that holds, `unitsDebugHidden`-style: a flag the per-frame writes consult), and a second reading with shadows on reports the shadow separately (section 6).
- **Ground reference** = arm B's pixels in an annulus around the unit: from 3 px outside the mask's dilation by 3 px to 12 px beyond it, with every pixel that belongs to ANOTHER unit's mask removed. That is the ground the player's eye compares against.
- **Luminance** = relative luminance Y of the 8-bit frame decoded from sRGB to linear (0.2126, 0.7152, 0.0722). Unit pixels: Y_u. Ground pixels: Y_g (mean of the annulus).
- **The two numbers per unit, per ground:**
  - `V_body` = |mean(Y_u) - Y_g| / Y_g (Weber contrast of the unit's mean against the ground).
  - `V_top` = |p90(Y_u) - Y_g| / Y_g, the brightest tenth of the unit's pixels (the sun-lit top: the skill reads the budget "on at least its top surface or its outline").
  - Also printed: the sign (lighter or darker than the ground), and the CIEDE2000 distance between the unit's mean colour and the ground's (`tools/src/delta-e2000.ts`, already shipped), so a hue-only separation is visible.
- **Why not the contrast ratio (WCAG) or a palette-key step:** a palette key is not the drawn colour (the sun, ACES and the bake change it), and a ratio hides which side is darker. Weber is the form the skill's budget is written in ("15 to 25% in linear luminance").

## 3. What is measured
- **Themes:** `arid`, `highland`, `green`, `wetland` (the four a shipped map names), each at the theme's own default light (`time_of_day` day) and `high` quality.
- **Grounds:** the ground tones a unit really stands on, per theme: open ground, the cover/scrub tile classes, a road, and (on arid and highland) an exposed-rock composite from the height blend. The builder chooses a deterministic fixture: a SYNTHETIC map built in the test (`parseMap` of an in-code `MapJson`, never a new file in `data/maps/`) with a band per ground class, and committed site coordinates, so no random draw and no shipped content change. If a ground class cannot be isolated, the table says so, it does not guess.
- **Units:** every placed unit type of both factions grouped by class: infantry, light vehicle (jeep, technical, moto), carrier (APC, IFV), tank (`mbt_lavi`, `mbt_lavi_camo` and the Sarim armour), artillery and support, aircraft. At least one type per class per faction; all of them if the run time allows (several units per frame, spaced so annuli do not overlap).
- **Zoom:** the default camera zoom at the frame the player starts in (read it from the camera module; do not hard-code a number twice), at DPR 2 on Metal and DPR 1 on SwiftShader, stated in the output.

## 4. The output (the product of this slice)
- A table per theme: rows = unit type, columns = ground class, cells = `V_body / V_top` and the sign. A summary line per class. The capture conditions block first (`capture-conditions.ts`: commit, GPU backend, resolution, DPR, tick), because a number without its conditions is not quotable (CLAUDE.md).
- JSON for the same, so a later gate can read it.
- **Report-only flag set:** `--bar=<fraction>` marks cells below it as `LOW` in the table and, only with `--gate`, exits 1. Without `--gate` the exit is 0 unless the instrument itself failed. **No bar is hard-coded as a gate.**
- **Provisional reading line (not a gate):** the skill's budget, an estimate and an inference with no sourced rule, is 15 to 25% in linear luminance on the top surface or the outline. Print `LOW` below 0.15 and `OK` at 0.25 or above, `MID` between, so the lead sees where each cell falls. The lead sets the real bar from the first table.

## 5. The constructed failing input (required, watched red)
- **A unit tinted to its ground's value must read LOW.** A concrete-class debug hook (never on `Renderer`, as `debugSetWetTuning`): tint every unit's material to the measured Y_g of its own annulus, and re-measure. `V_body` must fall below 0.02 on every cell, and the `--gate` exit must be 1 at `--bar=0.15`. The PR shows both runs: today's table, and the tinted table, red.
- **Pure-function tests with literals** (no GPU): the A/B mask on a hand-made 8x8 frame pair, the annulus (an exact pixel list), `V_body` and `V_top` on a four-pixel unit and a known ground, the exclusion of another unit's mask, and a flat frame (unit equal to ground) reading 0. One-line mutations, each shown red: the annulus including the mask, the mask threshold inverted, p90 replaced by the mean (the top reading collapses), the shadow arm not disabled (a constructed unit with a long shadow then reads too high).

## 6. Readings kept separate (so a number is never read as the wrong thing)
- **Body, shadow off** (the primary).
- **With the shadow on:** the shadow darkens the ground beside a unit and adds a separate cue. Print `V_body` and the shadow's own contrast (shadow pixels against the annulus) as a third column. The skill notes a shadow is where separation has to come from when a unit matches the ground.
- **Not measured here:** the team mark (A3), the selection ring, the CVD variants (`tools/src/cvd.ts` covers those), and smoke or dust over the unit.

## 7. Where it runs and what it must not do
- A tool `pnpm value:census` under `tools/src/perf/`, one browser at a time, an own port (not 5177), music off (`musicOffInitScript()`), exit on every path (the harness rule). It runs on CI SwiftShader and on Metal; **numbers from the two are never compared with each other**, each keyed to its own environment.
- **Locally only a smoke:** the full table is for RL Mac (Metal) or CI. Do not run a long browser walk in a cloud container.
- Not wired into `ci.yml` as a gate in this slice. A nightly report step is welcome if it is cheap; the decision to gate is the lead's after the first table.
- No change to a palette key, a material, a threshold or a baseline in this slice. If the table shows a unit that fails, that is the next slice's input (the look mock, GH-2049), not a change here.

## 8. Acceptance (from the issue)
A check reports today's unit-to-ground value contrast per theme and unit class; a unit tinted to its ground's value turns it red, with the threshold's source stated (the skill's estimate above); it starts report-only. The PR shows the red run, the pure-function mutations, and, once RL Mac or CI has run it, the first table.
