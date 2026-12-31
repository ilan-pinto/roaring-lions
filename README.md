# GH-3395 step 1: black basalt for Rujm Sawda (picture only, not approved)

Sheet: `gh3395-rujm-sawda.jpg`, today on the left, the second round on the right. High, Metal (M3 Pro), 1440x900 at DPR 2, fog off, HUD hidden, sandbox force.

## Verdict (second round)

Better, and nearer to a yes, with three things still open:

- **Units:** they now read at least about as well as today on the pale flat and among the boulders. At the foot of the mesa the two squads are still under today's (the foot numbers below). That comes from the black stones on the ground round them, and from the mesa's top behind one KDF man. The mesa's slope itself is pale again, as today.
- **It is less black.** The boulders and the mesa are one shade lighter, and in the pictures they read grey more than black. That is the price of the units rule.
- **The mudflat** no longer reads as snow close up. In the wide view its patches look like grey haze.

The mesa's edge is clean and the knolls now read apart from the plain.

## What changed

- **Mesa:** `karst.3`, and the dark ends at the top of the slope. The cut cliffs never applied to it: its tiles are blocked, but it is drawn as a rounded summit, which the cut skips. The black running down was the summit's wandering edge, now off on this map's ground alone.
- **Boulders:** all `karst.3`. `karst.4` on 30% of them was tried and dropped: a KDF squad among them lost 1.9 against today (limit 1).
- **Mudflat:** `karst.1`, a pale beige grey. `sand.0` was tried too: the units gained a little more on it, but the flat melted into the plain.
- **Knolls:** they had no black stones at all; they now take 40 a tile against the plain's 14.
- **The `cliffs` setting stays.** The cut cliffs beside both camps use it, in plain sight (last row of the sheet).
- The plain is as it was.

## Units (mean CIEDE2000 / share of pixels above the floor, same pixels on both sides, zoom 2.2)

| spot | unit | today | basalt |
|---|---|---|---|
| pale flat | Lavi | 29.2 / 0.73 | 32.5 / 0.80 |
| pale flat | KDF rifle squad | 26.6 / 0.50 | 25.9 / 0.50 |
| pale flat | Sarim rifles | 14.7 / 0.37 | 18.0 / 0.40 |
| mesa foot | Lavi | 42.0 / 0.86 | 36.2 / 0.84 |
| mesa foot | KDF rifle squad | 17.6 / 0.37 | **15.8 / 0.36** |
| mesa foot | Sarim rifles | 16.6 / 0.37 | **14.0 / 0.34** |
| black boulders | KDF rifle squad | 14.2 / 0.52 | 14.7 / 0.51 |
| black boulders | Sarim militia (partly hidden both sides) | 5.6 / 0.42 | 7.2 / 0.37 |

No vehicle can stand on the boulders or the blocked rock, so the Lavi has two spots.

## Cost

- Draw calls 166 today, 164 basalt. Triangles 1,847,326 to 1,930,088. Textures 105 to 99. Geometry 46.5 to 46.6 MB.
- Frame time was timed on the first round only (median of 3 quiet rounds: today 16.72 ms, basalt 15.69 ms). Not timed again.
- The round cut rock adds decor batches: in a headless terrain count a whole-map view goes from 19 calls to 30 to 38.
- Graphics memory with `perf:memory`: not run.
- Visual-gate pictures that will move: none (no scenario or mission uses this map).

## Colours (palette keys only, no new colour, no new model)

Open ground `limestone.3` #C8B494 (as before), mudflat `karst.1` #ABA698 with a `karst.2` #8A857A ring, rock and boulders `karst.3` #6E6960, the flat stones `karst.4` #524E47 and `karst.3`.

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

Where the picture departs from them: fewer stones on the plain (photo 3 is about half covered), rock a mid grey where theirs is brown-black (photos 6, 9), and a mudflat cooler and greyer than their tan silt.
