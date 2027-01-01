# GH-3395 step 1: black basalt for Rujm Sawda (picture only, not yet seen by the lead)

Sheet: `gh3395-rujm-sawda.jpg`, today on the left, basalt on the right. High, Metal (M3 Pro), 1440x900 at DPR 2, fog off, HUD hidden, sandbox force. Captured from the final code, all views.

## Verdict

A clear change that reads as a different place, with a clean edge on the mesa, knolls that tell themselves and a mudflat whose shape shows in the wide view.

- **Mesa foot: the two squads stay under today's contrast** (close zoom: KDF 17.6 to 15.9, Sarim 16.6 to 14.0). They read clearly by eye, and at play zoom the KDF squad gains (21.2 to 23.5); the Sarim squad does not (19.9 to 17.5). **The cause is not isolated:** going from 40 knoll stones a tile to 28 barely moved either squad, so the knoll stones are not it.
- **On the pale flat and among the boulders** units read about as well as today or better.
- **It is less black than the real land.** The boulders and mesa are one shade lighter than the darkest rock and read grey more than black. That is the price of keeping units readable.

## What is drawn

- **Mesa:** `karst.3`, the dark ending at the top of the slope. The cut cliffs skip it (blocked tiles, but drawn as a rounded summit). The wandering summit edge is off on this ground alone.
- **Boulders:** all `karst.3`. `karst.4` on 30% of them was tried and dropped: a KDF squad among them lost 1.9 against today.
- **Mudflat:** `sand.0`, mixed at the block's `soil` 0.85 (the ground's own is 0.7). Full strength (1) was looked at beside it and reads the same.
- **Knolls:** 28 flat stones a tile against the plain's 14. **Plain:** as in the first round.
- **Cut cliffs beside both camps:** kept, they are in plain sight (last row of the sheet).

## Units (mean CIEDE2000 / share of pixels above the floor, same pixels on both sides)

| spot | unit | today, close (2.2) | basalt, close | today, play (1) | basalt, play |
|---|---|---|---|---|---|
| pale flat | Lavi | 29.2 / 0.73 | 36.1 / 0.82 | 27.6 / 0.71 | 32.0 / 0.81 |
| pale flat | KDF rifle squad | 26.6 / 0.50 | 26.1 / 0.50 | 29.2 / 0.61 | 28.2 / 0.61 |
| pale flat | Sarim rifles | 14.7 / 0.37 | 19.0 / 0.43 | 16.3 / 0.43 | 20.5 / 0.53 |
| mesa foot | Lavi | 42.0 / 0.86 | 37.0 / 0.84 | 41.6 / 0.84 | 38.6 / 0.82 |
| mesa foot | KDF rifle squad | 17.6 / 0.37 | **15.9 / 0.36** | 21.2 / 0.51 | 23.5 / 0.49 |
| mesa foot | Sarim rifles | 16.6 / 0.37 | **14.0 / 0.33** | 19.9 / 0.47 | **17.5 / 0.42** |
| black boulders | KDF rifle squad | 14.2 / 0.52 | 14.8 / 0.51 | 14.8 / 0.47 | 14.7 / 0.45 |
| black boulders | Sarim militia (partly hidden both sides) | 5.6 / 0.42 | 7.2 / 0.39 | 8.3 / 0.41 | 9.3 / 0.38 |

No vehicle can stand on the boulders or the blocked rock, so the Lavi has two spots.

## Cost

- Frame time, quiet slot, median of 3 rounds: today 16.72 ms, basalt 15.76 ms.
- Draw calls 166 to 164. Triangles 1,847,326 to 1,922,828. Textures 105 to 99. Geometry 46.5 to 46.6 MB.
- The round cut rock adds decor batches: in a headless terrain count a whole-map view goes from 19 calls to 30 to 38.
- Graphics memory with `perf:memory`: not run.
- Visual-gate pictures that will move: none (no scenario or mission uses this map).

## Colours (palette keys only, no new colour, no new model)

Open ground `limestone.3` #C8B494 (as before), mudflat `sand.0` #D1BE9E with a `karst.2` #8A857A ring, rock and boulders `karst.3` #6E6960, the flat stones `karst.4` #524E47 and `karst.3`.

The staged larger Rujm Sawda (`docs/campaign/staged_maps/rujm_sawda_redo`) has no `land` block, so opening it would lose this look.

## If the lead wants more

- **A real cairn** for the middle mesa needs one new model, made in Blender (no Meshy credits), untextured, rock colours, on blocked tiles only, sized to the boulder models. Not built.

## Reference photos (links only, nothing downloaded; seen as search thumbnails)

1. A stone-strewn black plain cut by a rocky gully: https://commons.wikimedia.org/wiki/File:Wadi_Rajil_near_Jawa,_eastern_Jordan.jpg
2. Stacked black basalt blocks: https://commons.wikimedia.org/wiki/File:Remains_of_the_gate_of_Jawa,_eastern_Jordan.jpg
3. Dark rounded stones on pale tan silt, from above: https://commons.wikimedia.org/wiki/File:Basalt_pavement_in_the_Black_Desert,_eastern_Jordan.jpg
4. A tumbled black stone wall, pale plain behind: https://commons.wikimedia.org/wiki/File:Remains_of_the_city_walls_of_Jawa,_eastern_Jordan.jpg
5. Black stone ruins on a rubble field: https://commons.wikimedia.org/wiki/File:Old_houses_in_the_Black_Desert,_eastern_Jordan.jpg
6. A brown-black plain with a boulder heap in front: https://commons.wikimedia.org/wiki/File:Camels_in_the_Black_Desert,_eastern_Jordan.jpg
7. Pale tan flats against dark stone ground: https://commons.wikimedia.org/wiki/File:Edge_of_Black_Desert_near_Azraq,_eastern_Jordan.jpg
8. A dark flat-topped rise with a rock band: https://commons.wikimedia.org/wiki/File:Jawa,_eastern_Jordan.jpg
9. Black stones to the horizon: https://commons.wikimedia.org/wiki/File:View_from_Kef_el-Kelb_in_the_Black_Desert,_eastern_Jordan.jpg

Where the picture departs from them: fewer stones on the plain (photo 3 is about half covered), and rock a mid grey where theirs is brown-black (photos 6, 9).
