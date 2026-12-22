# GH-2960: ragdoll start pose, before and after

Pictures for the lead to judge. Not for merging. Each strip has the top row **before** (dev at `54bba62ec`) and the bottom row **after** (`claude/gh2960-ragdoll-fall-pose`), at 200, 250, 300, 500, 1000 and 5000 ms after the last man is hit. The ragdoll takes over at 200 ms.

**Two versions of the fix are shown; each strip prints its own.** After the first look the fix was changed twice: a dying man is drawn once, and his rifle falls as a body of its own. The rows marked **new** below were retaken on that version, `fdc2393b7`. The others are still from `88c5e073e` and were not retaken.

## How they were taken

- Apple M3 Pro, ANGLE Metal, headless Chromium, 1440x900 at device scale 2, `high` preset (one strip on `medium`), music off, 22 December 2026.
- `pnpm blast:capture` with a scratch list of subjects that is not committed. The sim, the unit data and the capture tool are identical in the two trees.
- Every crop is 1:1 in device pixels, never scaled. Its size and position are printed on the strip.
- The kill tick matches in all 21 pairs, and so do the tick and the effect age of every frame. No pair was dropped.
- Hidden in both rows, except the two `fx_` strips: explosions, smoke, dust, blast light, tracers, muzzle flash, missiles, debris, rocks and trees (layers `flipbook 2, smoke-plume 3, particles 4, blast-light 8, tracers 1, muzzle-burst 9, missiles 3, debris 3, decor 2`; the number is how many objects each name reached). Craters, haze and rain stay on.
- The sandbox's own force is off the map, so only the named shooter fires.
- **The plain single-colour man on the ground is the game's wounded-soldier model.** It ships without a texture and is not part of this fix.
- Under fire a squad loses its men one at a time. The falling bodies are the men still standing when the squad is destroyed.

## The strips, and what is visible

`z1` is play zoom, `z2.5` is the closest zoom.

| Strip | Question | What the frames show |
|---|---|---|
| **new** [r1 rifle, z1](r1_rifles_rifle_z1-high.png), [z2.5](r1_rifles_rifle_z2.5-high.png) | Lying long, or a curled heap? In place and visible? | Before: upright and holding the rifle until 500 ms, then on his back with the legs drawn up. After: leaning back with an arm out from 200 ms, then down where he stood. At 5000 ms he is a compact heap, not lying long. The rifle is low. |
| **new** [r9 whole squad, z1](r9_whole_squad_z1-high.png), [z2.5](r9_whole_squad_z2.5-high.png) | The same, three men at once | Before: three upright men, then three tight sitting heaps. After: at 5000 ms all three lie lower and more stretched out, legs partly bent. The rifles lie low; none stands upright. |
| **new** [r3 RPG, z1](r3_rifles_rpg_z1-high.png), [z2.5](r3_rifles_rpg_z2.5-high.png) | Smooth from 200 to 300 ms, believable throw? | Before: moves away from the shot, bodies lie stretched to the right. After: they lean back from 200 ms and fall close to where they stood. The rifles lie low. |
| [r3 155 mm, z1](r3_rifles_155_z1-high.png), [z2.5](r3_rifles_155_z2.5-high.png), [medium z1](r3_rifles_155_z1-medium.png) | The same | Both are thrown to the crater's rim. Before: upright until 500 ms, rests with one leg in the air. After: leaning back from 200 ms, rests low and flat. `medium` looks like `high`. |
| [r4 Sarim rifles, z1](r4_sarim_rifle_z1-high.png), [z2.5](r4_sarim_rifle_z2.5-high.png) | Knees forward, trunk down? | Before: at 1000 ms he is in the air to the left, his shadow below him, and he rests far from where he stood. After: he falls where he stood and lies flat. |
| **new** [r4 Yahalom, z1](r4_yahalom_rifle_z1-high.png), [z2.5](r4_yahalom_rifle_z2.5-high.png) | The same | Before: rests outside the ring to the right. After: leans back at 250 ms and rests against the wounded man, legs out. No rifle points up. |
| **new** [r5 RPG team](r5_rpgteam_rifle_z2.5-high.png), [r5 militia](r5_militia_rifle_z2.5-high.png) | Some knees still bend backwards: fine for now? | Before: a second copy of the dying man lies on the ground to the end. After: one man only. Both rest low and fairly long, weapon on the ground. |
| **new** [r6 medic, rifle](r6_medic_rifle_z2.5-high.png), [r6 medic, 155 mm](r6_medic_155_z2.5-high.png) | Sunk into the ground? | Before: a second copy of the medic and a stretcher lie there to the end; with the 155 mm shell the thrown man is gone from the picture at 5000 ms. After: one man only, still there at 5000 ms, on the surface. The stretcher poles on his back point up at a slant in the rifle strip. |
| [r8 slope, z1](r8_slope_155_z1-high.png), [z2.5](r8_slope_155_z2.5-high.png) | Floating or buried on a slope? | Before: two men thrown, only one visible at 5000 ms. After: both visible at 5000 ms, lying on the slope, one lower down. |
| [fx rifle](fx_rifles_rifle_z1-high.png), [fx 155 mm](fx_rifles_155_z1-high.png) | As a player sees it, all effects on | With the 155 mm shell the dust covers the man until after 1000 ms in both rows. |

## What changed since the first sheet

- **The second body.** In `r5` and `r6` the dying man was drawn twice, once standing and once lying. In the retaken strips there is one man from the first frame (0 ms, checked in the full pictures) to 5000 ms. The top rows still show the second body, because the game before the fix draws it.
- **Rifles standing up.** None does in the retaken strips.

## References (links only)

- [Lying casualty, legs nearly straight, rifle clear](https://commons.wikimedia.org/wiki/File:U.S._Soldiers_observe_as_an_Iraqi_policeman_checks_simulated_casualties_lying_on_the_ground_during_combat_training_in_Ramadi,_Iraq,_April_2,_2011_110402-A-EM978-068.jpg)
- [Limp arms, knees bend one way only](https://commons.wikimedia.org/wiki/File:Casualty_care_training_at_Saber_Junction_20_(6327004).jpg)
