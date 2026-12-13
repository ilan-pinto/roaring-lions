# The art-register mock (M0 to M3): the numbers and the capture list (GH-1998, part of GH-1401)

Status: HOLD FOR LEAD. Numbers for the lead's approval **before any bake and before any frame is shot**. No render, no Meshy call, no new prop type, nothing shipped by this document. Author: tech art (cloud, no GPU, no image access). Builds on the 29 Nov draft on GH-1401 and corrects it (section 1).
Tags: **measured** (read from the repo today), **derived** (arithmetic on measured values), **estimate**.

## 0. The decision, on one page

**The question (GH-1401):** units, vehicles and buildings are textured; props and decor are flat palette-ramp colour. Which look wins, and what converts?

**My recommendation, to be judged on the mock frames:** textured props through ONE shared atlas, and a shader detail layer on flat decor (M2 below). Units and buildings stay as they are (they are the lead's maximum-detail Meshy bakes; they cannot go flat).

**Numbers I ask the lead to approve now:**

| # | Number | Proposal | Why |
|---|---|---|---|
| N1 | Maps for the mock | `beit_sahwan_outskirts` (arid, Gaza coastal plain, street props), `umm_zeitoun_4` (highland, Upper Galilee, the store frame), `wadi_halam_basin` (green, south Golan) | One map per theme that carries props, covering three of the real regions. The 28 Nov draft named `tel_marum` third; it shares `umm_zeitoun_4`'s theme, so the mock would show one theme twice. Say if the gate map is wanted instead |
| N2 | Prop bake | **one 1024 x 1024 atlas for all seven placed kinds**, 5.33 MiB logical (derived: 1024 x 1024 x 4 B x 4/3) | Props draw as one `BatchedMesh`, which needs one shared material (section 1), so one atlas is the natural fit. About 340 px a kind: 85 px per metre on the 4 m wreck, against 15 px per metre on screen at zoom 1 (derived) |
| N3 | Texture memory | a new `prop` class ceiling in `validate:meshes` of **6 MiB**, set at the shipped maximum (a ratchet, never raised); +5.33 MiB on every mission | The heaviest roster is 882 of 1,015 MiB (`perf:memory`, measured in the budget file's own comment), so about 133 MiB is free, shared by everything: props take 4% of it. `perf:memory` stays the gate |
| N4 | The mock itself | M0 to M3, built as a **throwaway branch that is never merged** and bakes nothing in Blender (section 3) | The lead decides from pictures before a bake is spent |

**Two decisions asked** (each with a default if no answer comes): **Q1** approve N1 to N4 (default: yes, with the maps as in N1). **Q2** after the frames, pick M1, M2 or M3 as the register (recommendation: M2; the frames decide).

## 1. What I found since the 29 Nov draft (corrections, measured)

- **Seven kinds are placed, not fourteen.** The 14 GLBs in `art/meshes/props/` are the seven placed kinds, three more with no UVs (`culvert_pipe`, `round_bale`, `spoil_heap`) and four tunnel pieces (mouths and vents, mission works). `PROP_KINDS` is `jersey_barrier`, `water_tank`, `satellite_dish`, `laundry_line`, `tyre_pile`, `rebar`, `wrecked_car`. Yards take `water_tank` 3, `satellite_dish` 2, `laundry_line` 3, `tyre_pile` 2, `rebar` 2; roadsides take `jersey_barrier` 4, `wrecked_car` 2, `tyre_pile` 2, `rebar` 2 (`YARD_MIX`, `ROADSIDE_MIX`). A map carries at most 150 (`PROP_CAP`).
- **They are tiny:** 87 to 353 triangles each and 9 to 32 KB for the seven placed kinds. All seven already carry `TEXCOORD_0`, so a bake needs no re-unwrap. The three without UVs are out of this slice.
- **One atlas, not per-kind textures.** Props are one `BatchedMesh` ("one vertex-coloured batch"), which shares one material. The draft's "512 px a kind, about 1.3 MiB each" would not draw in that batch. The atlas costs 5.33 MiB, the draft's per-kind figure for seven kinds would have been 9.3 MiB.
- **Solar water heaters are missing from the kit** and are the most characteristic Israeli roof object (about 90% of homes, per the Wikipedia article below). That is a new prop type, so it is out of scope here and noted for the lead.

## 2. The three maps and the real places they stand for

| Map | Theme | Real place (`levant-terrain`) | Why this map |
|---|---|---|---|
| `beit_sahwan_outskirts` | arid (default) | Gaza coastal plain | Street props (barriers, wrecked cars, tyres); a visual-gate map |
| `umm_zeitoun_4` | highland | Upper Galilee, south Lebanon | The store frame (the audit's frame 04) |
| `wadi_halam_basin` | green | south Golan pasture | The only theme with 3D grass; props beside its civic hall |

## 3. What M0 to M3 are (nothing here bakes)

| Frame set | Props | Decor (trees, rocks, scrub) | Built by |
|---|---|---|---|
| **M0** | today | today | nothing: the current build |
| **M1** | runtime-generated 1024 px **stand-in textures**, one per role (concrete speckle and stains, rusted metal, rubber, cloth), drawn with the shipped UVs, or in object space where two kinds' UVs overlap | today | a throwaway patch |
| **M2** | as M1 | plus a shader detail layer (value noise, an edge-wear and a dirt band at the foot, per-instance tint jitter), no texture | the same patch |
| **M3 (upper bound)** | as M1 | plus two families textured at 1024 px (a tree and a rock), to show what the expensive route adds | the same patch |

The stand-in is **not** the bake: it shows the register (detail at the right scale, not flat clay), not the final pixels. The lead should judge M1 to M3 as "this much surface detail", knowing a Blender bake of the shipped meshes would look similar in density but not in design. The patch lives on a branch that is never merged and is deleted after the lead picks. M3's decor textures are an upper bound only and are not approved by this document.

## 4. The capture list (for the station that shoots it)

**Conditions, stated once and on every frame:** a Metal browser (ANGLE on Apple GPU, confirmed by `WEBGL_debug_renderer_info` and printed), 1920 x 1080 CSS at DPR 2, quality `high`, time of day as the map's own, music off through `musicOffInitScript()`, **one browser at a time, an own port (not 5177)**. No `&decals`, no `&tod=`. `?sandbox=<map>` boot, tick 0 (props and buildings are static; units stand at their issued positions), camera frozen before the shot. Never `ui:shots`, `ui:routes` or `golden-baseline` locally.

**Camera rule (so M0 to M3 share one camera per site).** On each map, turn the `props` debug layer on and choose **two sites**: (a) a **yard**: the 12 x 8 tile view with the most `YARD_MIX` kinds beside a building, and (b) a **roadside**: the 12 x 8 view with a barrier or a wreck beside a road. Record each site's camera (x, y, zoom) in a manifest file and reuse it for all four frame sets. If a map has no roadside prop, say so and shoot the yard only.

| Per map | Frames | Zoom |
|---|---|---|
| each site (a, b) | M0, M1, M2, M3 | **1.0 (play zoom)** |
| each site | M0, M1, M2, M3, cropped 1:1 at 4K | **3.0 (the lead's close look)** |
| one building beside a prop | M0 and the chosen set, cropped 1:1 | 3.0, to compare a Meshy building against a prop in one frame |

That is up to 3 maps x 2 sites x 4 sets x 2 zooms = 48 frames, plus 3 building comparisons. If time is short, M0 and M2 only first (24), and M1 and M3 after the lead's look.

**What to hand back:** PNGs named `<map>_<site>_<set>_z<zoom>.png`, the manifest (map, site, camera, tick, the prop kinds visible, GPU string), and a contact sheet per site (4 columns M0 to M3). Crops at 1:1 and at 4K. Say what was not shot.

## 5. Reference photos (the lead's standing rule of 1 Dec: links and one line, no image downloaded or copied)

**Status: not studied.** The session that wrote this has no image access: the lines come from page captions and text only. The shooting station or the lead must open each page and add what it shows. They are for study, not reuse.

| Region (map) | Page | What the caption or text says |
|---|---|---|
| Rooftop dressing, Bethlehem (Levant towns generally) | https://scalar.usc.edu/nehvectors/how-to-see-palestine/media/roofscape-detail | "a typical roofscape" has a set of water tanks and satellite dishes |
| Weathered cylindrical tank, south Lebanon village (Upper Galilee / Sur look, `umm_zeitoun_4`) | https://thepublicsource.org/after-image/infrastructure-resistance-lebanon | a large cylindrical water tank with peeling paint stands behind a rough concrete wall |
| Concrete road blocks (`beit_sahwan_outskirts`) | https://www.ochaopt.org/sites/default/files/Factsheet%20Booklet_Movement_and_Access.pdf | defines a roadblock as usually a series of one-cubic-metre concrete blocks |
| Roadblock photo on Commons | https://commons.wikimedia.org/wiki/File:Road_Block_Sarif_and_Al%27jab%27a.jpg | a gate between two West Bank villages; URL rebuilt from a mirror, verify the file name |
| Basalt-stone houses, south Golan (`wadi_halam_basin`) | https://commons.wikimedia.org/wiki/Category:Former_populated_places_in_the_Golan_Heights | former Golan villages; the Golan's houses were built of basalt (an 1888 account counts about 260 buildings in Quneitra, mostly basalt) |
| Solar water heaters on roofs | https://en.wikipedia.org/wiki/Solar_power_in_Israel | rooftop heaters in about 90% of Israeli homes; none in the prop kit today |
| Gaza coastal plain, Hula valley, Upper Galilee | https://commons.wikimedia.org/wiki/Category:Nature_of_Israel | parent of the Hula Valley and Upper Galilee categories; no Gaza-plain page found |

Gaps: no photograph page found for yard dressing beside a coastal-plain house, nor for a laundry line or a tyre pile; the station should search Commons directly.

## 6. Gates for the slice that follows (not this one)

- **This PR** adds the document only. No bake, no frames, no code.
- **After the lead picks:** the real bake is its own slice (a shared 1024 atlas through Blender, the seven placed kinds' UVs re-packed into one layout, a `prop` entry in `TEXTURE_BUDGET` pinned like the others, a literal-input test of the atlas size and the ceiling, red first). Props remain zero-material GLBs until the exemption list names them (`TEXTURED_PROP_EXEMPT`, pinned against the TypeScript set the way the building, vehicle and backdrop lists are).
- **Frames move the visual gate** and are blessed from CI after the lead's look. `perf:memory` and `perf:census` read the cost before merge.
