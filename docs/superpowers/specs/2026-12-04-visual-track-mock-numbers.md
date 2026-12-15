# The visual track's two mocks: the numbers and the shot lists (GH-2049 A2a, GH-2051 A3)

Status: HOLD FOR LEAD. Art numbers for the lead's approval **before any render, any frame or any Meshy call**. Nothing here is built, shot or shipped. The mocks live on a throwaway branch that is never merged.
Plan: `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md` (A2a, A3). Author: tech art (cloud, no GPU, no image access).
Tags: **measured** (read from the repo), **derived** (arithmetic on measured values), **estimate**.
The lead's standing rule applies: start from real photographs; links and one line only, nothing downloaded or shipped. Section 5 lists them and says plainly that they are not yet studied.

## 0. What the lead is asked to approve (one page)

| # | Decision | Recommendation | Default if no answer |
|---|---|---|---|
| Q1 | **A2a, the three themes and the six-site shot list** (section 1.3) | `arid` `beit_sahwan_outskirts`, `highland` `umm_zeitoun_4`, `green` `wadi_halam_basin`: the same three maps as the art-register mock (PR 2000), so one session can shoot both | yes |
| Q2 | **A2a, the sheet's three columns, as defined in section 1.2** | the lead's pipeline shown as three steps on the same frame: Today; **Meshy-fresh** (regenerated from a better input image and ONE shared style reference); **Meshy + Blender-finished** (de-lit, mushy parts rebuilt as geometry, materials re-authored to the sourced PBR values). On the sheet both new columns are runtime approximations on a throwaway branch, no Blender and no Meshy call | yes |
| Q3 | **A2a, the Meshy credits, approved with the look** (section 1.5) | **approve a pilot of 201 credits (about $4.0)** now: one real Meshy-fresh regeneration of the Lavi and one prop, so the sheet carries real output beside the stand-ins; and **a ceiling of 2,400 credits (about $48)** for the bulk (eleven hero assets and up to seven mismatched prop kinds, three tries each), released only after the lead picks the look | no call without a typed yes; the sheet is shot on stand-ins |
| Q4 | **A3, the two alternatives** (section 2.2) and the two vehicles `mbt_lavi` and `apc_eitan` | Alt 1 "stencil": weathered chevron and numeral stencils in the team colour; Alt 2 "cloth panel": a strapped recognition panel on the engine deck. Runtime only, no GLB | yes |
| Q5 | **A3, the budget** | the mark covers 2 to 6% of the vehicle's visible area (the skill's estimate; today's is about 2%), texture at most 256 x 256 (0.35 MiB, derived) for the stencil sheet, no new texture for the cloth, 0 MiB shipped by the mock | yes |

## 1. A2a: one look, the Meshy-then-Blender pipeline beside today's (GH-2049)

### 1.1 What this is and is not
The art-register mock (PR 2000) asks the lead to pick between flat and textured **props and decor**. A2a widens it to the whole picture and to the lead's pipeline (4 Dec: no human artist, **Meshy stays the source, Blender code finishes**): do the heroes and the mismatched props look like ONE art register, and how far should the pipeline go? Today the frame shows Meshy-baked units, vehicles and buildings, lit by their own bake, beside decor and props that are flat palette ramps.

### 1.2 The three columns (the lead's pipeline, 4 Dec: Meshy first, Blender finishing second)

| Column | Props, trees, rocks, mismatched assets | Hero units and vehicles | How the sheet makes it |
|---|---|---|---|
| **Today** (0) | as shipped | as shipped (Meshy bakes) | the current build |
| **Meshy-fresh** (1) | runtime stand-in textures at 1024 px, one per role (concrete, rust, bark, leaf, limestone), UVs where the GLB has them, object-space triplanar where it does not | unchanged geometry; a brighter, cleaner bake is NOT faked | a throwaway patch (the register mock's M1 plus M3). It shows the detail level a fresh Meshy re-texture should reach beside the heroes. **The pilot (Q3) replaces two stand-ins with real output: the Lavi and one prop** |
| **Meshy + Blender-finished** (2) | as column 1 | de-lit and re-authored: `albedo' = mix(albedo, ramp(luma(albedo)), 0.7)` (a gradient map onto the role's palette ramp, which removes the baked light and shadow), then roughness and metalness set from the sourced PBR table (`rts-art-direction`, materials-and-lighting section 2; metal capped at 0.7 with the environment) | a throwaway `onBeforeCompile` hook on the textured classes (vehicle, building, infantry); the vehicles' `rl_bake_luma` is the per-asset anchor. **It does not show rebuilt geometry** (webbing, small parts), which is Blender code work, shown only in the A4 crops |

Columns 1 and 2 are two steps of one pipeline, not rivals: the lead's question is how far to go. Column 2 without column 1 (finish what exists) is also a legitimate answer, so the sheet lets the lead read both.

### 1.3 The shot list (for RL Mac or RL Old Mac; the manager routes it)
**Conditions on every frame:** Metal (ANGLE on Apple GPU, confirmed by `WEBGL_debug_renderer_info` and printed), 1920 x 1080 CSS at DPR 2, `high`, the map's own time of day, music off (`musicOffInitScript()`), one browser at a time, an own port (not 5177), `?sandbox=<map>` boot, a frozen tick, camera frozen before the shot. No `ui:routes`, `ui:shots` or `golden-baseline`.

| Map | Theme | Real place | Sites per map |
|---|---|---|---|
| `beit_sahwan_outskirts` | arid | Gaza coastal plain | a yard (a building with props and a tree) and a roadside (a barrier or a wreck) |
| `umm_zeitoun_4` | highland | Upper Galilee | a yard and a slope with rock and scrub |
| `wadi_halam_basin` | green | south Golan pasture | the civic hall with its props, and a grove edge |

Per site, three frame sets (Today, Meshy-fresh, Meshy + Blender-finished) at **zoom 1.0 (play zoom)** and **zoom 3.0**, the second cropped 1:1 at 4K, on the same camera. That is 3 maps x 2 sites x 3 sets x 2 zooms = **36 frames**, plus one **building beside a unit and a prop** crop per map for each set (9). Same camera per site in all three sets, recorded in a manifest (map, site, camera, tick, GPU string). Hand back the PNGs named `<map>_<site>_<set>_z<zoom>.png`, a contact sheet per site (three columns), the manifest, and what was not shot. First pass if time is short: Today and Meshy + Blender-finished at zoom 1.0 only (12 frames).

### 1.4 Numbers
- **Mock memory (not shipped):** runtime stand-ins at 1024 px are 5.33 MiB each, logical (derived: 1024 x 1024 x 4 x 4/3); the worst theme holds about 6 role textures, so about 32 MiB for the mock's run. Nothing reaches `validate:meshes`, `perf:memory` or a commit.
- **The real build, if chosen:** one shared 1024 px prop atlas (5.33 MiB, the register mock's N2); the heaviest roster is 882 of 1,015 MiB (measured), so about 133 MiB is free for everything. The finishing step (de-light, PBR) is a Blender-side change to the assets and a shader-free one in the game, so it moves every textured frame in the visual gate: a large bless, lead-visible.
- **Order of work:** GH-2065 (the draw-call cut) lands before any bulk figure re-export.

### 1.5 The Meshy credits (priced offline with `pnpm meshy -- estimate`, no API call; prices as quoted by the CLI on 9 Nov and 1 Nov, plan rate $0.02 a credit)

| Step | Model | Credits | Source |
|---|---|---|---|
| A better input image (image-to-image, one shared style reference) | `nano-banana-2` | **6** an image | `estimate i2i` |
| Image-to-3D, textured 2K | `meshy-6` | **30** | `estimate image --ai-model meshy-6 --tex 2k` |
| Image-to-3D, textured 2K | `meshy-6-lite` | **15** | same, `meshy-6-lite` |
| Remesh to a target polycount | any | **5** | `estimate remesh` |

Per asset, three tries (the same reroll allowance the height-blend design used), the input image generated once per try: on `meshy-6`, (6 + 30 + 5) x 3 = **123 credits (about $2.46)**; on `meshy-6-lite`, (6 + 15 + 5) x 3 = **78 credits (about $1.56)**.

| Set | Assets | Model | Credits | USD (derived) |
|---|---|---|---|---|
| **Pilot (asked now)** | the Lavi (`meshy-6`) and one prop (`meshy-6-lite`) | mixed | 123 + 78 = **201** | about $4.0 |
| Eleven hero assets | five portrait figures (assumed `inf_squad`, `sarim_rifles`, `inf_grenadier`, `at_team`, `rpg_team`: **the manager to confirm**), `mbt_lavi`, `ifv_namer`, `apc_eitan`, `apc_kipod`, `jeep_shoded`, `technical` | `meshy-6` | 11 x 123 = **1,353** | about $27.1 |
| Mismatched props (upper bound: the seven placed kinds; GH-2083's audit will name the real list) | `jersey_barrier`, `water_tank`, `satellite_dish`, `laundry_line`, `tyre_pile`, `rebar`, `wrecked_car` | `meshy-6-lite` | 7 x 78 = **546** | about $10.9 |
| **Bulk total, heroes on `meshy-6`, props on lite** | | | **1,899** | about **$38** |
| Cheaper, all on lite | | `meshy-6-lite` | 11 x 78 + 546 = **1,404** | about $28 |
| Dearer, all on `meshy-6` | | `meshy-6` | 1,353 + 7 x 123 = **2,214** | about $44 |

**The ceiling asked (Q3): 2,400 credits (about $48)**, the dearest case plus about 8% margin, released only after the lead picks the look. Not priced: Meshy's own retexture and rigging endpoints (the repo's CLI has neither; the figures are skinned to the existing skeleton in Blender, which costs no credits), and any asset that needs more than three tries. Every call goes in the ledger with its credits first; none is made before the lead's typed approval.

## 2. A3: the team mark, two alternatives beside today's (GH-2051)

### 2.1 Today (measured)
`material.extras.rl_team_mark` (`tools/vehicles/lavi_mark.py`): two boxes in the vehicle's own frame, a roof recognition panel and a flank band on the turret, about 2% of the surface, strength 0.85, tested in the fragment shader against object-space position and normal (`units/team-mask.ts`). It is a flat patch of team colour. It exists on `mbt_lavi`, `mbt_lavi_camo`, `officer_armour`, `ifv_namer`, `apc_eitan`, `apc_kipod`. A texture mark was tried first and read as ragged blotches (CLAUDE.md), so these are shader boxes.

### 2.2 The two alternatives (runtime, on a throwaway branch; no GLB, no Blender in the mock)

| | What it is | Why it should read as part of the vehicle | Numbers |
|---|---|---|---|
| **Today** | two flat boxes, strength 0.85 | pasted-on | about 2% of the surface |
| **Alt 1, stencil** | the same two boxes, but the paint is a stencilled **inverted chevron** on the turret flanks and roof and a **numeral block** on the hull side, in the team colour, with edge wear, dirt in the recesses and a slight transparency at the stencil's edge, all procedural from object-space noise | real vehicles carry stencilled recognition marks: the Gulf War inverted V on hulls and turrets; the Israeli armoured corps's company chevron and white numerals on the turret | mask sheet 256 x 256 (0.35 MiB, derived), 3 to 5% of the visible surface, strength 0.8 |
| **Alt 2, cloth panel** | a **recognition panel** strapped on the engine deck or turret bustle: a thin draped sheet in the team colour with a stitched border, two straps and a few folds (a subdivided plane of about 96 triangles, vertex noise for the fold), matte, dulled so it never blooms | the real air-recognition aids are cloth panels (the VS-17 style: fluorescent orange or violet, fixed with loops and straps), and fuel drums painted red | no new texture; 4 to 6% of the visible surface; a plane child of the hull in the mock |

Both read **from above first**, the camera's view. Neither adds a bloom source (bloom is for effects above 1.0). Neither changes a unit's silhouette gate in the mock (the cloth adds a few centimetres).

### 2.3 The shot list
Vehicles: **`mbt_lavi`** and **`apc_eitan`** (the carrier with a mark on the hull alone). Themes: two, `arid` (`beit_sahwan_outskirts`) and `highland` (`umm_zeitoun_4`). Same conditions as 1.3. Per theme: a KDF vehicle and a Sarim vehicle of the same class side by side (the team colour is the point), three sets (Today, Alt 1, Alt 2), at **zoom 1.0** and a **zoom 3.0 crop at 1:1 4K**: 2 vehicles x 2 themes x 3 sets x 2 zooms = **24 frames**, plus one turntable still per alternative per vehicle from the front-left (4 more per set). The four team-colour variants and the colour-vision variants are out of this mock; the lead can ask for them once an alternative wins.
**What to hand back:** PNGs named `<vehicle>_<theme>_<set>_z<zoom>.png`, a contact sheet per theme (three columns), the manifest, and the capture conditions.

### 2.4 After the lead picks
The build is its own slice (`blender-art` for a GLB part if Alt 2, `mark:meshes` and `validate:meshes` for either), with the mark's area and strength pinned as literals and the value gate (GH-2048) reading the mark's contrast against the hull.

## 2b. A4 prerequisite: the AI-tells audit of the eleven hero assets (GH-2052)
The lead asked for each asset's AI tells from close crops before any build. **This session cannot view images, so it cannot name the tells; it can fix what is looked for and what to crop.**
- **Tells to record per asset** (the lead's four, plus two that Meshy bakes commonly show): waxy or plastic skin and cloth; **mushy webbing** (straps, slings, pouches fused into the body); **melted small parts** (hands, fingers, magazines, antennas, hatches, tool clamps, wheel nuts); **baked light** (shadow and highlight painted into the albedo, which fights the sun); and, if present, repeated texture patches and uniform roughness.
- **Crops (RL Mac or RL Old Mac, Metal, 1920 x 1080 at DPR 2, the garage's turntable pose, the same conditions block as 1.3):** per asset three crops at 1:1: front three-quarter, side, and top; for each figure a fourth on the hands and kit. Eleven assets x 3 (plus 5 hand crops) = **38 crops**, named `<asset>_<view>.png`, with the manifest.
- **The table to fill (by whoever views them):** one row per asset, one column per tell, each cell a one-line description and a severity (none, minor, readable at play zoom); a last column "fix: regenerate, retexture, or rebuild in Blender code". The lead sees the crops and the table before any build.
- **Overlap with the art inspector (PR 2085, GH-2083):** its baseline audit judges whether an asset belongs with the others in numbers; this table is the eye's reading of the same eleven assets. A R6 PR needs both.

## 3. What the mocks must not do
No merge; no Meshy call; no new prop or unit type; no change to a palette key, a threshold or a baseline; nothing the sim reads. Frames and the branch are deleted after the lead picks.

## 4. Gates for the slices that follow (not this one)
Each real build is a HOLD FOR LEAD PR with red-first checks; a frame that moves goes to the scoped CI bless after the lead has seen the picture; `perf:memory` and `perf:census` read the cost; GH-2065 (the draw-call cut) lands before any bulk figure re-export.

## 5. Reference photographs (links and one line; **not studied**: this session has no image access, the lines are from captions and text)

| For | Page | What the caption or text says |
|---|---|---|
| A3, Alt 1 | https://en.wikipedia.org/wiki/Gulf_War | Wikipedia article; the coalition's identification markings (the large inverted chevron) applied to the invasion vehicles just before the ground war, 24 February 1991 |
| A3, Alt 1 | https://wikipedia.com/wiki/File:A_Challenger_1_tank_during_the_Gulf_War.JPEG | a British tank in the Gulf War (the file listing shows no caption about markings; verify what is on the hull) |
| A3, Alt 1 | https://tankmuseum.org/?p=9260 | The Tank Museum's Gulf War anniversary post; a Challenger 1 with a recognition sheet on the turret bustle and a red fuel drum as a further air-recognition aid |
| A3, Alt 1 | https://forum.treefrogtreasures.com/threads/israeli-tank-markings.62210 | forum text (a modeller's source, not a primary one): a chevron's direction marks the company, white numerals and barrel rings mark the battalion; look for photographs on Commons |
| A3, Alt 2 | https://en.wikipedia.org/wiki/VS-17 | the VS-17 signal panel: a two-sided fluorescent panel fixed with loops to antennas and tie-down points on vehicles including tanks; orange recommended to face the sky |
| A3, Alt 2 | https://en.wikipedia.org/wiki/Aerial_roof_markings | roof markings that identify a vehicle or its type from the air |
| A2a, Meshy-fresh | https://commons.wikimedia.org/wiki/Category:Nature_of_Israel | parent of the landscape and tree categories (592 files); for Galilee limestone look for "Natural limestone bridge, Upper Galilee" and the karst subcategory |
| A2a, Meshy-fresh | https://commons.wikimedia.org/wiki/Category:Limestone | limestone, with a link to Karst; the listed boulders are not from Israel, so pick Israeli files by hand |
| A2a, Meshy-fresh | https://www.kkl-jnf.org/our_work/ecotourism/touring-holy-land/trees/olive/ | olives planted on terraces and in plantations in Israel |
| A2a, Blender-finished | https://en.wikipedia.org/wiki/Physically_based_rendering | the PBR albedo and roughness targets for the finish step come from the skill's sourced table (`rts-art-direction`, materials-and-lighting), not from a photograph; the lead can name RTS frames to match, which only they can do |

**Gaps (the next pass must fill, from a session that can view images):** no Commons photograph of a recognition marking on a Merkava, a VS-17 on a tank, or an olive terrace with carob and Palestine oak was found; for each page the next pass records the silhouette, the nearest `data/palette.json` key and the scale in tiles.
