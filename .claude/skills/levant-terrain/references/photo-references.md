# Photo references (the lead's standing rule of 1 Dec 2026: "always use photos to learn how to fix issues")

Real photographs to open BEFORE a visual fix, review or numbers table for the ground beyond a map's edge, and for terrain
and dressing in general. **Record only the page URL and one line of what it shows. Never download, copy or ship an image.**
Cite the links in anything that goes to the lead.

**Status of this list.** The first pass (1 Dec 2026, tech art, cloud) had NO image access: the descriptions below come from
page titles, captions and category listings, not from looking at the pictures. Nothing here records a studied shape, colour or
behaviour yet. A session that can view images (RL Old Mac, or the lead) must open each page and add what it shows: silhouette,
colour against `data/palette.json`, scale cues. Licences were not checked unless stated; links are for study, not reuse.

## Map-edge ground (GH-1402): valleys, escarpments and plains

| Kit / region | Page (study only) | What the page says it shows |
|---|---|---|
| K1 valley: Hula and Galilee-Golan valleys (wetland, green, highland maps) | https://commons.wikimedia.org/wiki/Category:Hula_Valley | The drained Hula basin, the farmland and reserve between the Golan escarpment and the Galilee hills (about 15 files when last listed) |
| K1: Upper Galilee limestone hills (highland) | https://commons.wikimedia.org/wiki/Category:Upper_Galilee | Upper Galilee, mountainous, northern Israel to southern Lebanon (files include "Ancient hills, Upper Galilee") |
| K1: general Israeli landscapes | https://commons.wikimedia.org/wiki/Category:Nature_of_Israel | Parent category of the above; look for terraces and olive groves among the subcategories |
| K1: Yarmouk gorge from the Golan side | https://test.livius.org/pictures/israel/yarmouk/yarmouk-from-the-nw | "Yarmouk from the Northwest", taken from the Golan; the page lists CC0 1.0 (not confirmed to be on Commons) |
| K3 escarpment: Negev desert wadis and cliffs | https://commons.wikimedia.org/wiki/Category:Negev | About 700 files; subcategories include Red Canyon, Nahal Roded, Zin Mountain and the Bulbus rocks; the Negev wadi and cliff look |
| K3: the Arava rift floor and its walls | https://en.wikipedia.org/wiki/Arabah | The Arabah article; its Commons link leads to the Arabah category (title not confirmed). Source text: coloured cliffs and sharp-topped mountains, the Edom highlands on the east |
| K3 basalt recolour: Black Desert (Harrat al-Sham) | https://en.wikipedia.org/wiki/Harrat_al-Sham | The rocky basalt desert across southern Syria and northern Arabia; its infobox shows Wadi Rajil near Jawa, eastern Jordan |
| K2 plain: Gaza coastal plain | (none found on Commons in the first pass) | Flat coastal plain, kurkar (a porous calcareous sandstone) and dune ridges, irrigated citrus, greenhouses. Search Commons for "Kurkar" and "Gaza Strip" and add the pages |

## Floor tones beyond the map's edge (GH-1402 S1b, PR 1982): which entries they rest on

The two theme floors in `packages/app/src/terrain-themes.ts` (`backdropFloor`) cite these rows, and nothing else:

| Floor | Entries above it rests on | Colour source |
|---|---|---|
| highland: grey limestone and maquis with terra rossa in the hollows | K1: Upper Galilee limestone hills (`Category:Upper_Galilee`); K1: general Israeli landscapes (`Category:Nature_of_Israel`) | `materials-and-palette.md` section 1 (limestone, `karst.1`/`.2`) and section 2 (terra rossa dry `terracotta.1`, moist `terracotta.2`, sources S10, S11) |
| arid: loess and reg with dust | K3: Negev desert wadis and cliffs (`Category:Negev`); K3: the Arava rift floor (the Arabah article) | `materials-and-palette.md` section 2 (loess `limestone.4`, S33) and section 1 (reg `limestone.5`, hamada) |

**Status, 2 Dec 2026:** cited from this list, NOT studied. The cloud session that chose the tones could not reach
commons.wikimedia.org at all (the egress proxy refused it), so no picture was opened and no new page was added. Before
the D6 mock frames are judged, a session with image access (RL Old Mac, or the lead) must open these pages, and add a Commons
page for terra rossa in a Galilee hollow and one for Negev loess plain, each recording the four lines below.

## What the next pass must record per page (one line each)

1. **Silhouette:** how the far wall meets the sky: stepped terraces, a smooth scarp, a broken cliff, a flat horizon.
2. **Colour:** the nearest `data/palette.json` key for rock, soil and vegetation (the `materials-and-palette.md` tables show the method).
3. **Scale and spacing:** what a person, a house or a tree measures against the wall, in tiles (1 tile = 3 m).
4. **What a screenshot of our map would be missing** if it ended in a slab edge here.

Gaps in this list: no Commons page was found for the Golan pasture and Yarmouk valley floor, nor for the Gaza plain; those need a
direct Commons search by a session with browser access.
