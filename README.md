# GH-3395 step 1: black basalt for Rujm Sawda (picture only, not approved)

Sheet: `gh3395-rujm-sawda.jpg`, today on the left, basalt on the right. High, Metal (M3 Pro), 1440x900 at DPR 2, fog off, HUD hidden, sandbox force.

## Verdict

The change is large and reads as a different place: black boulders that stand up, flat black stones, a smooth pale mudflat.
It is not ready to say yes to as it stands:

- **Dark squads read worse against black rock.** The issue asks for at least today's. It holds on the pale flat, and fails at the mesa foot and among the boulders.
- **The plain is not black.** The real land is far more densely stoned; wide, this reads as a buff desert with black rock lines. I kept it sparse so units stay readable.
- **The mesa is the weakest part:** one flat black cap, less shaped than the boulders. It is not a cairn.
- **By eye, not measured:** the knolls (cover) carry black chips and so does the plain, so a knoll is told mainly by its mound.

## Units (mean CIEDE2000 / share of pixels above the floor, same pixels on both sides)

| spot | unit | today | basalt |
|---|---|---|---|
| pale flat | Lavi | 28.9 / 0.72 | 36.3 / 0.83 |
| pale flat | KDF rifle squad | 26.5 / 0.50 | 26.1 / 0.50 |
| pale flat | Sarim rifles | 14.5 / 0.36 | 19.2 / 0.44 |
| mesa foot | Lavi | 41.9 / 0.86 | 38.7 / 0.84 |
| mesa foot | KDF rifle squad | 17.5 / 0.37 | **12.3 / 0.27** |
| mesa foot | Sarim rifles | 16.3 / 0.37 | 14.3 / 0.33 |
| black boulders | KDF rifle squad | 14.2 / 0.52 | 11.1 / 0.49 |
| black boulders | Sarim militia (partly hidden both sides) | 5.4 / 0.41 | 3.4 / 0.40 |

No vehicle can stand on the boulders or the blocked rock, so the Lavi has two spots.

## Cost

- Frame time (median of 3 quiet rounds): today 16.72 ms, basalt 15.69 ms.
- Draw calls 166 to 164. Triangles 1,847,326 to 1,905,892. Textures 105 to 99. Geometry 46.5 to 46.6 MB.
- The round cut rock adds decor batches: in a headless terrain count a whole-map view goes from 19 calls to 30 to 38. The frame counted above (mesa in sight) still fell; other views were not counted in the game. Dropping `cliffs` from the map's land block would take them back, and change the drawn cut rock.
- Graphics memory with `perf:memory`: not run.
- Visual-gate pictures that will move: none (no scenario or mission uses this map).

## Colours (palette keys only, no new colour, no new model)

Open ground `limestone.3` #C8B494 (as before), mudflat `karst.0` #CFCBBF with a `karst.2` #8A857A ring, rock and boulders `karst.4` #524E47, lit rock `karst.3` #6E6960.

## If the lead wants more

- **Lighter rock** (`karst.3` on boulders and mesa) should give dark squads some contrast back. Not built, not measured.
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

Where the picture departs from them: fewer stones on the plain (photo 3 is about half covered), rock a warm grey-black rather than brown-black (photos 6, 9), and a mudflat paler than any of them shows.
