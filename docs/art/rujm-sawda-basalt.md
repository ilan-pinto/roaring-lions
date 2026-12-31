# Rujm Sawda as basalt desert: the paper half (GH-3395, step 1)

31 December 2026. Numbers and links only: no render, no code, no model. Every colour is a `data/palette.json` key.

## The one thing to decide

**Black rock and "units stand out at least as well as today" pull against each other.** Black basalt is as dark as our own
units: `karst.4` has a lightness of 33, `basalt.0` 39, the Lavi 35, the Rifle Squad 38. So:

- **Open ground stays pale.** Nothing a unit walks on is painted darker than today's `limestone.3`. Dark gravel is
  drawn as separate stones, never as grey paint, which reads as shade and costs the units contrast (GH-3394).
- **Black goes where no unit can stand:** the tops and faces of `^` rock.
- **Boulder fields (`b`) are the hard case.** They stop vehicles, but infantry walk through them. The stones are dark, and
  pale silt shows between them.

**For the lead:** boulders in `karst.3`, dark grey (recommended), or `basalt.0`, nearer black. `basalt.0` looks more like
the photos, but a Rifle Squad in front of one has no brightness step at all (0.3).

## Reference photos

Links only, nothing downloaded or committed. The pictures themselves were **not viewed** from the cloud: each line is the photo page's own
caption, or the search result's for 9 and 10. Look before relying on one.

1. [Al-Harra near Safawi](https://commons.wikimedia.org/wiki/File:The_landscape_of_Al-Harra_region.jpg): the black basalt desert itself. CC BY-SA 4.0.
2. [Wadi Rajil near Jawa](https://commons.wikimedia.org/wiki/File:Wadi_Rajil_near_Jawa,_eastern_Jordan.jpg): a deeply cut stream bed in the basalt; for the cliffs. CC BY-SA 4.0.
3. [Jebel Hassan near Azraq](https://commons.wikimedia.org/wiki/File:Jebel_Hassan,_near_Azraq.jpg): a volcanic hill with a small cinder cone; for the high rock. CC0.
4. [Jawa](https://commons.wikimedia.org/wiki/File:Jawa,_eastern_Jordan.jpg): a ruined Bronze Age city in the Black Desert. CC BY-SA 4.0.
5. [Jawa, city walls](https://commons.wikimedia.org/wiki/File:Remains_of_the_city_walls_of_Jawa,_eastern_Jordan.jpg): what is left of the walls. CC BY-SA 4.0.
6. [Qasr Burqu and its lake](https://commons.wikimedia.org/wiki/File:Qasr_Burqu.jpg): the fort and Burqu lake from the north; for dark stone by low ground. CC BY-SA 4.0.
7. [Qasr Burqu, walls](https://commons.wikimedia.org/wiki/File:Qasr_Burqu_walls.jpg): the fort's walls, close. CC BY-SA 4.0.
8. [Burqu from the air](https://commons.wikimedia.org/wiki/File:Air_views_of_Palestine._Air_route_to_Baghdad_via_Amman_and_the_desert._Kasr-el-Burq._A_mystical_castle_of_black_basalt_in_mid-desert_LOC_matpc.15956.jpg): "castle of black basalt in mid-desert"; closest to our camera. Public domain.
9. [A basalt cairn in the Black Desert](https://alamy.com/a-cairn-of-basalt-rocks-from-ancient-volcanoes-cover-the-eastern-desert-or-black-desert-in-the-badia-region-of-the-hashemite-kingdom-of-jordan-image366727060.html): the map's name. Stock photo: study only.
10. [Rajil kite and wheel, 2008](https://www.sampleshots.com/flickr-photos/5128045827/): old stone hunting walls from the air. Rights not checked: study only.

## The map today

80x80, `terrain: arid`, no `land` block.

| tile | count | who can be there |
|---|---|---|
| `.` open | 4,812 | everyone |
| `b` boulder field | 360 (272 at level 3, 88 at level 0) | infantry; vehicles are stopped |
| `n` knoll | 204 | everyone |
| `^` rock | 200 (176 at level 4) | nobody |

Levels 0 and 1 are 52% of the map: the low ground the pale mudflats belong on.

## Proposed values beside today's

| part | today | proposed |
|---|---|---|
| open ground | `limestone.3` | `limestone.3`, unchanged |
| mudflat crust, low ground | none | `limestone.1` at 0.65, one step darker than the `salt` ground's `limestone.0`: silt, not salt |
| damp rim of the mudflat | none | `karst.2` at 0.3, as `salt` has it |
| `^` rock top, face, shade | `limestone.4` top | `karst.3`, `karst.4`, `karst.4` |
| boulders on `b` | `limestone.6` | `karst.3`; second picture with `basalt.0` |
| loose gravel | none | separate stones in `karst.3`, thickest beside `b` and `^` |
| haze | `dust.0` (orange) | `limestone.1`, as `salt` has it |

The keys in the table: `limestone.0` #F2E8D5, `limestone.1` #E6D8BE, `limestone.3` #C8B494, `limestone.4` #B8A182, `limestone.6` #8C7659, `karst.2` #8A857A, `karst.3` #6E6960, `karst.4` #524E47, `basalt.0` #625A4D, `dust.0` #E0B87A. All ten are in the palette today; no new colour is needed.

## How far a unit stands out

Lightness (L*) of the unit less that of what is behind it. Minus means the unit is the darker one; **further from 0 is
easier to see**. Unit values are the average of each model's own colour: Lavi 34.7, Rifle Squad 38.3, Sarim pickup 43.2,
Sarim rifles 54.4.

| behind the unit | L* | Lavi | Rifle Squad | Sarim rifles | Sarim pickup |
|---|---|---|---|---|---|
| **today** open ground, `limestone.3` | 74.2 | -39.6 | -35.9 | -19.8 | -31.0 |
| **after** open ground | 74.2 | the same | the same | the same | the same |
| **after** mudflat crust | 82.8 | -48.1 | -44.5 | -28.4 | -39.5 |
| **today** `^` rock top, `limestone.4` | 67.5 | -32.8 | -29.2 | -13.1 | -24.3 |
| **today** rock model, `limestone.6` | 51.0 | -16.3 | -12.7 | +3.4 | -7.7 |
| **after** `karst.3` | 44.6 | -9.9 | -6.3 | +9.8 | -1.4 |
| or `basalt.0` | 38.6 | -4.0 | -0.3 | +15.8 | +4.6 |
| **after** `karst.4` (`^` only) | 33.3 | +1.3 | +5.0 | +21.0 | +9.9 |
| rejected: open ground painted `karst.4` at 0.45 | 61.1 | -26.4 | -22.8 | -6.7 | -17.8 |

- **On the ground: as good as today, and about 9 better on the mudflats.**
- **Against dark rock: worse than today for the Lavi, the squad and the pickup, better for the Sarim rifles.** The biggest
  loss is a Lavi drawn in front of a black cliff: -32.8 becomes +1.3. For the boulders, no grey
  darker than today's rock avoids this; `karst.2` (55.7) holds the first two and the pickup but loses the rifles (-1.3).
- These are paint values, with no light, haze, outline or selection ring. On `milh_flats` the measured gaps on screen were
  48, 27, 16 and 35 in the same order (GH-3394), so use this table to rank choices. The first picture has to be measured.

## What fits from the `land` block

| part | fits? | why |
|---|---|---|
| `ground: "salt"` | the layout, not the colours | it already puts pale pans on the low ground; its rock is limestone |
| `plants: "clumps"` | yes | sparse scrub gathered at cliff feet and benches |
| `cliffs: "blocks"` or `"worn"`, with `outline` | allowed, wrong stone | `blocks` cuts bedded limestone and `worn` a wind-worn sandstone bank. `outline` curves the edge ([PR 3462](https://github.com/ilan-pinto/roaring-lions/pull/3462), on dev since 31 December). Basalt breaks into rough dark blocks: try `blocks` with a curved outline and the dark keys first |
| `rock_step` | no | its limit of 2 only reaches `limestone.7`, a brown |
| `trees: "olive"` | no | refused on `arid` with a named ground, and wrong for this desert |

## What is missing

**Code, before the first picture**
- A new `ground` value, for example `basalt`, chosen by the map's data: the schema, its two theme lists and a colour-table entry.
- `karst` among the palette ramps the cliffs may use. Without it a dark cliff snaps back to limestone.
- A tint for the rock models on this ground. `arid` has none, so they draw `limestone.6`.

**Textures:** `basalt_rock_tile` and `basalt_scree_tile` exist and only `wetland` uses them. Try them first. Their graphics
memory on this map is not measured (limit 1,015 MiB).

**Models, each needing the lead's yes on numbers before any render or Meshy call**
- A stone cairn, for the map's name. Nothing like it ships.
- Low stone hunting walls ("kites"). Optional, and they must not look like cover.
- Basalt boulders. `art/src/terrain/real/boulder_basalt.blend` and `rock_basalt.blend` exist from GH-2049, with no GLB. Try tinting
  the boulders we ship first.

**Two risks for step 2**
- The frame limit is +0.85 ms on High, and this map is already slow at the far zoom (16 to 18 ms recorded).
- The Low preset and the WebGPU path draw neither land layer, so they need a look of their own or a plain fallback.
