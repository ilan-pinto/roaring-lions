# GH-2960: ragdoll start pose, before and after

Pictures for the lead to judge. Not for merging. Each strip has the top row **before** (dev at `54bba62ec`) and the bottom row **after** (`claude/gh2960-ragdoll-fall-pose` at `88c5e073e`), at 200, 250, 300, 500, 1000 and 5000 ms after the last man is hit. The ragdoll takes over at 200 ms.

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
| [r1 rifle, z1](r1_rifles_rifle_z1-high.png), [z2.5](r1_rifles_rifle_z2.5-high.png) | Lying long, or a curled heap? In place and visible? | Before: upright and holding the rifle until 500 ms, then on his back with the legs drawn up. After: leaning back with an arm out from 200 ms, then down low beside the wounded man, still fairly compact at 5000 ms. |
| [r9 whole squad, z1](r9_whole_squad_z1-high.png), [z2.5](r9_whole_squad_z2.5-high.png) | The same, three men at once | Before: three upright men, then three tight sitting heaps. After: two lie stretched out, one is more compact. One rifle stands upright beside a body at 1000 and 5000 ms, and a second points up at a slant at 5000 ms. |
| [r3 RPG, z1](r3_rifles_rpg_z1-high.png), [z2.5](r3_rifles_rpg_z2.5-high.png) | Smooth from 200 to 300 ms, believable throw? | Before: moves away from the shot, bodies lie stretched to the right. After: falls closer to where they stood, bodies overlap. Three rifles point up at 5000 ms. |
| [r3 155 mm, z1](r3_rifles_155_z1-high.png), [z2.5](r3_rifles_155_z2.5-high.png), [medium z1](r3_rifles_155_z1-medium.png) | The same | Both are thrown to the crater's rim. Before: upright until 500 ms, rests with one leg in the air. After: leaning back from 200 ms, rests low and flat. `medium` looks like `high`. |
| [r4 Sarim rifles, z1](r4_sarim_rifle_z1-high.png), [z2.5](r4_sarim_rifle_z2.5-high.png) | Knees forward, trunk down? | Before: at 1000 ms he is in the air to the left, his shadow below him, and he rests far from where he stood. After: he falls where he stood and lies flat. |
| [r4 Yahalom, z1](r4_yahalom_rifle_z1-high.png), [z2.5](r4_yahalom_rifle_z2.5-high.png) | The same | Before: rests outside the ring to the right. After: goes down on his knees at 500 ms and rests beside the wounded man. The rifle points up at a slant at 5000 ms. |
| [r5 RPG team](r5_rpgteam_rifle_z2.5-high.png), [r5 militia](r5_militia_rifle_z2.5-high.png) | Some knees still bend backwards: fine for now? | See "One thing to look at" below. RPG team after: folded up at rest. Militia after: lying long, his rifle pointing up at a slant. |
| [r6 medic, rifle](r6_medic_rifle_z2.5-high.png), [r6 medic, 155 mm](r6_medic_155_z2.5-high.png) | Sunk into the ground? | Rifle, after: lies beside the wounded man, the stretcher poles on his back pointing up. 155 mm, before: the thrown man is outside the crater at 1000 ms and gone from the whole picture at 5000 ms. After: he is still there at 5000 ms, in a compact heap. |
| [r8 slope, z1](r8_slope_155_z1-high.png), [z2.5](r8_slope_155_z2.5-high.png) | Floating or buried on a slope? | Before: two men thrown, only one visible at 5000 ms. After: both visible at 5000 ms, lying on the slope, one lower down. |
| [fx rifle](fx_rifles_rifle_z1-high.png), [fx 155 mm](fx_rifles_155_z1-high.png) | As a player sees it, all effects on | With the 155 mm shell the dust covers the man until after 1000 ms in both rows. |

## One thing to look at

In `r5_rpgteam`, `r5_militia` and both `r6` strips a comrade already lies on the ground when the last man is hit. Before, he stays to the end, and so does the medics' stretcher. After, he is there at 0 ms, partly gone at 200 ms and gone at 250 ms.

## References (links only)

- [Lying casualty, legs nearly straight, rifle clear](https://commons.wikimedia.org/wiki/File:U.S._Soldiers_observe_as_an_Iraqi_policeman_checks_simulated_casualties_lying_on_the_ground_during_combat_training_in_Ramadi,_Iraq,_April_2,_2011_110402-A-EM978-068.jpg)
- [Limp arms, knees bend one way only](https://commons.wikimedia.org/wiki/File:Casualty_care_training_at_Saber_Junction_20_(6327004).jpg)
