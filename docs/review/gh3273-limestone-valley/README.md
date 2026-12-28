# The limestone valley beyond the edge, on Umm Zeitoun IV

**The question for the lead: use this valley on the hill maps, as in the second mock, or not?**

**Advice: yes to the second mock, no to the kit as it is painted today.** The kit's own look is a green valley, which draws a bright green band round
brown ground. The second mock keeps the kit's shapes and changes their colours, trees, roofs and placing.

GH-3273, part of GH-1402. Pictures only: no map file and no game code changes on this branch. The second mock was made with local edits and is not built.

## Real photos first

Links only. Each was opened and looked at on 28 Dec 2026.

| Photo | What it shows |
|---|---|
| [Doubay castle near Chaqra, south Lebanon, January 2020](https://commons.wikimedia.org/wiki/File:33_%D9%82%D9%84%D8%B9%D8%A9_%D8%AF%D9%88%D8%A8%D9%8A%D9%87_-_%D8%B4%D9%82%D8%B1%D8%A7.jpg) | Red-brown earth on long low terraces, pale grey rock between dull grey-green scrub, a rounded skyline |
| [Oak hill at Mahrouna, south Lebanon, May 2008](https://commons.wikimedia.org/wiki/File:Mahrona-OakTreeHill-By-H-Makki-5-2008.jpg) | Olives in rows on bare red earth at the foot, round dark oaks close together above, dry straw and white stones in the gaps |
| [Outskirts of Beit Jann, Upper Galilee, June 2011](https://commons.wikimedia.org/wiki/File:Beit_Jann_panorama.jpg) | A rounded hill under dark scrub, with old stone terraces showing through as thin pale lines |
| [Tebnine seen from Haris, south Lebanon, October 2021](https://commons.wikimedia.org/wiki/File:1.Vue_de_Tibnine_du_village_de_Haris.jpg) | Autumn: grey-brown slopes, worn terraces, dark trees in patches, mostly flat roofs and a few red ones |
| [The road below Doubay castle, February 2010](https://commons.wikimedia.org/wiki/File:Lebanon-Chaqra-village-Dubai-fortress.jpg) | The same hills in late winter: bright green grass, white boulders, terraces with red earth cut into them |

## 1. The second mock: fully zoomed out

Free play, daylight, fog of war on, High settings, zoom 0.35, camera at tile 24,24. 1600x900 at 1x, Metal on an Apple M3 Pro, normal
renderer, dev 1676c8bc8. All pictures on this page share these conditions unless their caption says otherwise.

![Today beside the second mock, fully zoomed out](4-second-mock-zoomed-out.jpg)

## 2. The second mock: the map's edge at zoom 1

![Today beside the second mock, at three edges](5-second-mock-edges.jpg)

The west edge again with the fog of war off, to show the true colours:

![Today beside the second mock, west edge, fog off](6-second-mock-colours.jpg)

## What the second mock changes

- **Ground:** the greens become pale tan with a little dull olive, in colours already in the game's palette.
- **Trees:** the game's new olive, cut from 1,522 triangles to 300 and drawn at three quarters of its size. 282 trees.
- **Houses:** about four in five have flat roofs, the rest red ones.
- **Hills:** low rounded hills on all four sides, in place of the tall layered cliff. They are the kit's own near-side pieces, turned round.
- **The join:** the map's ground colour fades about 5 tiles into the valley, and the fog's darkness fades out over 8 tiles.
- **The east edge:** one hill piece is 4.5% lower. The check that the valley never covers playable ground now passes on all four sides.

## Against the photos

- **Rock:** the rounded skyline is right. **Pale stone terrace walls are missing:** the kit's terraces are smooth earth banks.
- **Floor:** dry tan, close to the autumn photo of Tebnine. **The red earth hardly shows.** It is in the hollows, but they are mostly in shade.
- **Trees:** olives in rows look right. There are no dark oaks, which the photos show on most slopes; the kit has none.
- **The join:** hard to find on the west side, faint on the east and south. On the north the map itself ends in grey rock, so a line stays.

## Numbers

| | Today | Kit as it is | Second mock |
|---|---|---|---|
| Triangles in the valley, near (limit 250,000) | 0 | 235,054 | 226,940 |
| Triangles, zoomed out | 0 | 111,090 | 116,512 |
| Graphics memory at the start, MiB | 704.3 | 733.1 | 731.4 |
| Graphics memory with everything seen, MiB (limit 1015) | 965.7 | 994.5 | 992.7 |
| Colour step at the west / north / east / south edge | not measured | 27 / 13 / 12 / 24 | 6 / 13 / 5 / 6 |

The triangles count the floor, the kit, the houses and the trees. The colour step is the difference (CIE76) between the ground 3 tiles inside the edge
and 3 tiles outside it, fog off; about 2 is just visible.

**Memory is not a blocker once GH-3179 is in.** With it, read with the kit as it is and everything seen: Qarn Hadid III 735.4 MiB without the valley and
764.3 with it; Umm Zeitoun IV 697.7 and 726.5.

Memory: `pnpm perf:memory -- --late`, production build, 1400x900 at 1x, Metal, one run each.

### Frame time

| Setting | West edge, zoom 1 | Fully zoomed out |
|---|---|---|
| High | 15.9 ms today, **+0.18** | 15.5 ms today, **+0.48** |
| Medium | 12.3 ms today, **+0.26** | 14.6 ms today, **about +0.4** |
| Low | 9.9 ms today, **+0.23** | 12.0 ms today, **+0.47** |

Good to about 0.05 ms, except Medium zoomed out, where one run was unsteady (about 0.2). Today against itself reads 0.05 or less everywhere.

- **At the edge** the trees are most of the cost (0.1 to 0.2 ms). The hills and houses add about 0.1 on top.
- **Zoomed out** about 0.3 ms is the valley's floor, which fills the black corners of today's picture. Trees add about 0.1.
- **The two fades** cost nothing that could be measured.

Umm Zeitoun IV, free play, fog of war on, 2880x1800, Metal on an Apple M3 Pro, tick 0, no units moving. Today and the mock open side by side in one
browser and timed in turns: 2 runs of 12 rounds of 30 frames. Mean of the differences.

## If the answer is yes

1. **Wadi Halam IV uses the same kit** and must stay green, so the hill colours need their own picture file or a switch, not a repaint of the kit.
2. **The softer fog edge would also reach Wadi Halam IV** unless it is set per map. It reads no extra picture, and its cost could not be measured.
3. **The stone terrace walls** would need new work on the kit's terrace pieces.
4. **Tel Marum is left out for now:** GH-3187 is changing the ground there.

## The first round: the kit as it is

![Today beside the kit as it is, fully zoomed out](1-zoomed-out.jpg)

![Today beside the kit as it is, at three edges](2-edges-zoom-1.jpg)
