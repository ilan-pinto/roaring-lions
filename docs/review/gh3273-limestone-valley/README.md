# The limestone valley beyond the edge, on Umm Zeitoun IV

**The question for the lead: use this kit on the eleven hill maps, or not?**

**Advice: not as it is.** The kit is painted for a green valley. On a hill map it draws a bright green band round brown ground. The same shapes
repainted in the map's own browns fit much better (picture 3).

GH-3273, part of GH-1402. Pictures only: the map's file is not changed.

## Real photos first

Links only. Each was opened and looked at on 28 Dec 2026.

| Photo | What it shows |
|---|---|
| [Doubay castle near Chaqra, south Lebanon, January 2020](https://commons.wikimedia.org/wiki/File:33_%D9%82%D9%84%D8%B9%D8%A9_%D8%AF%D9%88%D8%A8%D9%8A%D9%87_-_%D8%B4%D9%82%D8%B1%D8%A7.jpg) | Red-brown earth on long low terraces, pale grey rock between dull grey-green scrub, a rounded skyline |
| [Oak hill at Mahrouna, south Lebanon, May 2008](https://commons.wikimedia.org/wiki/File:Mahrona-OakTreeHill-By-H-Makki-5-2008.jpg) | Olives in rows on bare red earth at the foot, round dark oaks close together above, dry straw and white stones in the gaps |
| [Outskirts of Beit Jann, Upper Galilee, June 2011](https://commons.wikimedia.org/wiki/File:Beit_Jann_panorama.jpg) | A rounded hill under dark scrub, with old stone terraces showing through as thin pale lines |
| [Tebnine seen from Haris, south Lebanon, October 2021](https://commons.wikimedia.org/wiki/File:1.Vue_de_Tibnine_du_village_de_Haris.jpg) | Autumn: grey-brown slopes, worn terraces, dark trees in patches, mostly flat roofs and a few red ones |
| [The road below Doubay castle, February 2010](https://commons.wikimedia.org/wiki/File:Lebanon-Chaqra-village-Dubai-fortress.jpg) | The same hills in late winter: bright green grass, white boulders, terraces with red earth cut into them |

## 1. Fully zoomed out: today, and the kit as it is

Free play, daylight, fog of war on, High settings, zoom 0.35, camera at tile 24,24. 1600x900 at 1x, Metal on an Apple M3 Pro, normal
renderer, dev 1676c8bc8. All pictures on this page share these conditions; only the camera changes.

![Today beside the kit, fully zoomed out](1-zoomed-out.jpg)

## 2. The map's edge at zoom 1: today, and the kit as it is

West edge (camera at tile 1,24), north edge (24,1), south edge (24,47).

![Today beside the kit, at three edges](2-edges-zoom-1.jpg)

## 3. A trial: the same kit, its grass repainted

Same shapes and trees. Only the greens of the ground are changed, to browns already in the game's palette. This was done in the browser for the
picture; it is not built. Zoom 0.35, then the west and south edges at zoom 1.

![The kit as it is beside the repainted trial](3-repainted.jpg)

## Against the photos

- **Rock colour:** close. The walls are a warm pale grey, a little browner than the limestone in the photos. Their shape is not: the kit stands a
  tall layered cliff behind two sides, and the photos show rounded hills with low terrace walls.
- **Floor colour:** wrong as it is. A red-earth floor for hill maps does exist, but only as patches on a mostly green and grey floor, and the kit's
  own green pieces lie on top of most of it. Such a green is real in late winter (the February photo), but this map is dry and brown.
- **Trees:** olives in rows on terraces are right. Close up they have a few flat leaves and look more like small palms, next to the map's own
  finer trees. There are no oaks. Every house has a red pitched roof; most in the photos are flat.
- **The join:** easy to see on all four sides, as a straight line from brown to green. Repainted, it is much weaker. It still shows where the map is
  under fog, because the valley is not darkened by it.

## Numbers

| | Umm Zeitoun IV |
|---|---|
| Placed triangles | 235,054 near, 111,090 when zoomed out (46 pieces, 454 olives, 39 houses; the kit's limit is 250,000) |
| Graphics memory at the start | 704.3 MiB today, 733.1 with the kit |
| Graphics memory with everything seen | 965.7 MiB today, 994.5 with the kit |
| **What the kit adds** | **28.8 MiB** (the limit for a mission is 1015) |

Memory: `pnpm perf:memory -- --late`, production build, 1400x900 at 1x, Metal, one run each.

## If the answer is yes, three things to settle

1. **Qarn Hadid III has no room.** It reaches 987.4 MiB today, so the kit would take it to about 1016, one over the limit. The other hill missions
   that could be read reach 828 or less. Two could not be read with everything seen: Qarn Hadid II and Tel Marum II.
2. **The placing needs a nudge.** The check that the valley never covers playable ground fails on this map: four points on the east edge, each
   over by less than 0.01 of a tile.
3. **Tel Marum is changing.** GH-3187 is changing the ground on Tel Marum's maps, so match the colours to that, not to today's.
