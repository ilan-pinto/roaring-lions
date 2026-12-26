# Rock and hollows on the green ground of Wadi Halam: the numbers (GH-3194, slice S9 of GH-1226)

Status: NUMBERS for the lead. No code, no render, no Meshy call. Nothing here is built until the lead answers section 8.
Builds on: `2026-11-12-gh1226-height-blend-design.md` (the design), `2026-12-04-gh1226-blend-tuning.md` (the ruling of 4 Dec: greyer rock, weaker red soil).
Skills: `levant-terrain` (Yarmouk and Lower Galilee pasture, February to April) and `rts-art-direction` (the readability rule).
Presentation only, and only on the new renderer (WebGPU), which is sandbox-only today. The old renderer does not change.

## In short

- **Rock:** the same grey limestone as Tel Marum, `karst.1` at 0.90. It passes.
- **Joints:** terra rossa, `terracotta.1` at 0.40, weaker than Tel Marum's 0.60. It passes.
- **Hollows:** a duller, damper green, `fen.0` at 0.50. No red soil. It passes.
- **Slope band:** 8 to 26 degrees, as on the desert maps, because these maps are terraced in the same way.
- **How much shows:** rock covers 3 to 15% of the earth ground. Two of the five maps are nearly flat and would hardly change.
- **A problem that is already there:** the dry-soil patch players see on these maps today fails the readability rule at full strength (section 3).
- **S9 cannot start yet:** GH-3085 and GH-3114 both rewrite the files it needs, and their branches conflict (section 7).

## 1. Photos

**None of these pages has been opened for this note.** The cloud session cannot reach the sites, so each line says only what the page's title or search listing states. Someone with a browser must look at them before the colours are approved. Links only; nothing was downloaded.

| Page | What the page says it shows |
|---|---|
| https://kkl-jnf.org/tourism-and-recreation/recommended_trips_and_tracks/beit-keshet/ | Lower Galilee: slopes that flower in February, with a conspicuously rocky dolomite area about 50 m up |
| https://www.kkl-jnf.org/tourism-and-recreation/forests-and-parks/landau-forest/ | Lower Galilee, near Alonim: a winter slope with anemones and cyclamen, herbs growing among the rocks |
| https://holylandphotos.org/browse.asp?s=1,2,5,36,2610&img=INLGSPGN10 | Lower Galilee: the Beth Netofa Valley, seen north from Sepphoris; season not stated |
| https://www.dreamstime.com/elenarostunova_info | A photographer's page; its listing includes broom flowering among limestone rocks in the Lower Galilee |
| https://commons.wikimedia.org/wiki/File:Yarmouk_River_Valley.jpg | The Yarmouk valley at Hamat Gader, with Umm Qais in view; season not stated |
| https://commons.wikimedia.org/wiki/File:Umm_Qais_(Jordan)_banner.jpg | From the Gadara ruins across the Yarmouk valley to the south Golan; season not stated |
| https://test.livius.org/pictures/israel/yarmouk/yarmouk-from-the-nw | "Yarmouk from the Northwest", taken from the Golan; season not stated |
| https://www.dreamstime.com/spring-irbid-north-jordan-beauty-sunny-day-cloudy-sky-image170328674 | Spring near Irbid, on the Jordanian side |

What to look for: how grey the rock is, whether red soil shows between the slabs or only grass, whether the hollows are greener or darker than the slope, and how sharp the edge between rock and grass is.

One caution: the south Golan side of the Yarmouk is basalt, with limestone lower down. These maps stand for the limestone side. A photo of black rock is the wrong reference.

## 2. The colours

Every colour is a `data/palette.json` key, mixed in linear light over the ground it replaces. The sRGB value is for reading.

The rule (design, section 2.3): at least 15.6 in Delta-E 2000 from the KDF uniform `olive.1` (#6E7449), and at least 1.3 times its brightness. "Greyness" is Lab chroma: lower is greyer.

**Recommended**

| Layer | Key and strength | Result | Brightness, x uniform | Distance from uniform | Greyness | Rule |
|---|---|---|---|---|---|---|
| Open pasture today | `grass.2` | #A6BC66 | 2.76 | 23.9 | 46.0 | pass |
| **Rock** | `karst.1`, 0.90 | #ABA894 | 2.39 | 21.1 | 11.2 | **pass** |
| **Joints** (over pure rock) | `terracotta.1`, 0.40 | #A68B7C | 1.73 | 23.3 | 14.3 | **pass** |
| **Hollows** | `fen.0`, 0.50 | #94AE5F | 2.30 | 20.1 | 43.7 | **pass** |
| Texture softened in hollows | 40%, as on highland | | | | | |

**Why, and what was rejected**

| Mix | Result | Brightness | Distance | Rule | Comment |
|---|---|---|---|---|---|
| Rock `karst.1` at 0.60 (the design's old note) | #A9AF87 | 2.51 | 20.5 | pass | Still greenish: greyness 22.0, twice the recommended mix. The ruling of 4 Dec asked for greyer |
| Rock `karst.0` at 0.90 | #CBCAB8 | 3.58 | 29.6 | pass | Paler than Tel Marum's rock, close to the chalk the lead turned down on desert maps |
| Rock `karst.2` at 0.60 | #969E73 | 1.97 | 15.2 | **FAIL** | Too close to the uniform |
| Rock `karst.2` at 0.90 | #8D8C78 | 1.58 | 13.2 | **FAIL** | The same; the mid-grey of a real slab is not available under the rule |
| Joints `terracotta.1` at 0.60 (Tel Marum's) | #A37B6A | 1.42 | 24.7 | pass | Stronger red than winter pasture needs |
| Joints `terracotta.1` at 0.70 | #A2725F | 1.27 | 25.5 | **FAIL** | Too dark |
| Joints `terracotta.2` at 0.60 | #907567 | 1.21 | 21.3 | **FAIL** | Too dark |
| Hollows `grass.3` at 0.50 (the design's old note) | #99B65B | 2.52 | 22.6 | pass | Only 2.6 from the pasture, so barely visible, and more saturated: a step towards a lawn |
| Hollows `scrub.0` at 0.60 | #87A057 | 1.91 | 16.2 | pass | Passes by 0.6; too little room |
| Hollows `terracotta.1` at 0.25 (Tel Marum's) | #A4A95C | 2.27 | 19.4 | pass | A yellowed patch, not damp pasture |
| Hollows `terracotta.1` at 0.50 | #A29350 | 1.78 | 15.6 | **FAIL** | Just under the floor before rounding |

`fen.0` is reserved for the rain maps' own ground. As a tint it can be used here without moving any map, the way `karst` already is on the desert maps.

**Joint width.** Green maps draw a different rock picture from Tel Marum on `high` and `medium` (`rock_face_03`, not `rock_ground_tile`). With the same joint threshold it gives joints over 29 to 33% of the rock at play distances, against 21 to 27% on Tel Marum's picture. That is another reason for the weaker 0.40.

## 3. The dry-soil patch fails the rule today

The brown patches on green maps (on by default since 22 Nov) mix `dust.5` at 0.55 into the grass. Nobody had held them to this rule, which was written for the rock and the hollows.

| Mix | Result | Brightness | Distance from uniform | Rule |
|---|---|---|---|---|
| Patch as drawn, full strength | #93934F | 1.69 | 13.1 | **FAIL** |
| Hollow (`fen.0` at 0.50) on top of a patch | #899953 | 1.77 | 14.0 | **FAIL** |
| Rock (`karst.1` at 0.90) on top of a patch | #A9A493 | 2.28 | 20.9 | pass |
| Patch at 0.45 | #969B53 | 1.89 | 15.4 | **FAIL** |
| Patch at 0.40 | #989F56 | 1.98 | 16.4 | pass |

A KDF squad on such a patch stands out less than on grass. These are flat colours; the texture and the light also play a part, and nothing was measured in a picture. The fix would be one number for green maps only, but it would also move the old renderer's look, so it is its own slice (question 5).

## 4. How much ground each layer covers

Read from the real terrain surface of each map, with the design's formulas and patch noise, four samples a tile each way. "Earth" is ground that is not a road, building, ridge or grove: 76 to 83% of each map. Shares are of the earth.

| Map | Steepness: 90% of earth is under | 99% is under | Rock, band 8 to 26 | Rock, band 10 to 22 | Hollows | Joints (about 30% of rock) |
|---|---|---|---|---|---|---|
| `wadi_halam_basin` | 0.0° | 17.1° | **2.7%** | 2.9% | 0.9% | 0.8% |
| `wadi_halam_2` | 24.3° | 36.6° | **14.7%** | 15.3% | 12.0% | 4.4% |
| `wadi_halam_3` | 13.6° | 18.3° | **8.9%** | 9.5% | 3.1% | 2.7% |
| `wadi_halam_4` | 12.5° | 18.3° | **8.5%** | 9.1% | 6.4% | 2.6% |
| `wadi_halam_5` | 2.8° | 17.1° | **3.3%** | 3.5% | 2.9% | 1.0% |

For scale, the same reading gives `tel_marum` 3.8% rock and `tel_marum_1` 23.5%, on their own band of 10 to 22. Without the patch noise the method lands within 1.5 points of the design's own census on both green maps it listed.

**Which band.** The two bands differ little in total (0.2 to 0.6 points). They differ in shape. Maps 3 and 4 are terraced, with 99% of their earth under 18.3 degrees, almost exactly like Milh Flats (19.0), where the narrow band drew the terraces as solid stripes of rock and the lead asked for the wider one. With 8 to 26, ground that is more than half rock falls from 8.5% to 6.4% on map 3 and from 8.6% to 7.0% on map 4.

**The flat maps.** On the basin and map 5 the change will be hard to notice. That is right for a river plain, and it isn't a reason to lower the threshold.

## 5. How the grass skips the rock

The 3D grass decides clump by clump, by comparing a fixed random number with a "keep" chance. S9 multiplies that chance by one minus the rock's share at that point:

- full rock keeps no grass, half rock keeps half, and the edge thins out instead of stopping at a line;
- the random numbers don't change, so every clump that stays is exactly where it was;
- only the new renderer's grass changes. The old flat tufts stay, because the old renderer shares them;
- the rock map must be baked before the grass is placed, and again around a collapsed building.

| Map | Clumps today | Removed, band 8 to 26 |
|---|---|---|
| `wadi_halam_basin` | 21,432 | 2.3% |
| `wadi_halam_2` | 22,421 | 14.5% |
| `wadi_halam_3` | 21,482 | 11.2% |
| `wadi_halam_4` | 20,054 | 9.0% |
| `wadi_halam_5` | 20,458 | 3.3% |

Fewer clumps means less to draw, and the grass was over its time budget at the last reading. How much time it saves is not known until it is measured.

## 6. What S9 costs

**To build:** one pull request.
- The green keys and band in `terrain-themes.ts` and `height-blend.ts`, and the grass rule in `grass-field-place.ts`, with the order of the two bakes in `ThreeRenderer.ts`.
- Tests, each shown failing first: the readability rule on the three new mixes, the band at fixed angles, the share per map from section 4, and grass that never stands on full rock.
- The Wadi Halam frame-time tools must hide the new layer when they compare the two renderers.
- No new picture file, no Meshy credits, no extra draw call. Graphics memory: 144 KiB a map. One more texture for the ground shader to read; the limit is 16, and the count must be taken again after GH-3085 and GH-3114, which add their own.

**To measure:** one session on the Mac.
- Pictures for the lead: maps 2, 3 and 4 at zoom 1 and 2.5, at dawn, day and dusk, with a KDF and a Sarim squad on rock, in a hollow and on grass.
- Frame time with the layer on and off: map 2 (most rock), map 4 (the usual reference) and the basin (almost none, as a control). Budget from the design: at most 0.3 ms more at the median and 0.5 ms at the 95th percentile.

## 7. What must finish first

| Issue | Files it changes that S9 needs | State on 26 Dec |
|---|---|---|
| GH-3085, dry-soil patches on the new renderer | `height-blend.ts`, `ground-maths.ts`, `mesh.node.ts`, `material-maths.ts`, `terrain2.ts` | Branch, not merged |
| GH-3114, flat-looking sand | `ground-maths.ts`, `mesh.node.ts`, `material-maths.ts`, `terrain2.ts` | Branch, not merged |

**The two branches collide.** Both add the dry-soil patches to the new renderer, each in its own way. A trial merge conflicts in four code files (`ground-maths.ts`, `mesh.node.ts`, `material-maths.ts` and one test) and one note. They also disagree in hollows: GH-3085 softens the patch and puts the hollow colour on top, and GH-3114 leaves the patch's texture as it is. One has to be the base. My suggestion is GH-3114, because it ports the whole ground and its frame time was accepted; GH-3085 would then add only its hollow rule. That is the manager's call.

**GH-3187, the calmer Tel Marum ground.** The two agree as written:
- the same rock key and strength on both, `karst.1` at 0.90; the results are 4.0 apart, so they read as one stone;
- red earth only in the joints and hollows there, only in the joints here;
- the paler ground and finer stones there replace Tel Marum's own ground picture, which green maps don't use.

If the lead picks a different rock colour for Tel Marum, the rock row here changes with it. S9 should therefore wait for that answer.

## 8. Questions for the lead

1. **Rock: the same grey as Tel Marum, `karst.1` at 0.90?** Recommended: yes. One stone on both fronts.
2. **Joints: terra rossa at 0.40, weaker than Tel Marum's 0.60?** Recommended: yes. The other choice is no red at all, only grass between the slabs, if the photos show that.
3. **Hollows: a duller, damper green, `fen.0` at 0.50, and no red soil?** Recommended: yes. The old idea, `grass.3`, can hardly be seen.
4. **Slope band: 8 to 26 degrees?** Recommended: yes, for the terraces on maps 3 and 4.
5. **The dry-soil patch on green maps fails the readability rule. Weaken it from 0.55 to 0.40, on green maps only?** Recommended: yes, as its own slice, with before-and-after pictures, because players see it today.
6. **Grass thins out towards the rock and stops on it?** Recommended: yes.
7. **Start S9 only after GH-3085, GH-3114 and your answer on GH-3187?** Recommended: yes.

"Defaults" accepts all seven. Before that, someone should open the photos in section 1.
