# The A2a Meshy pilot (two calls) and the hand-over note for the shoots (GH-2049, GH-2051, GH-2052)

Approved by the lead (PR 2086, Q1 to Q5, 4 Dec): the Meshy pilot of **201 credits** (the Lavi plus one prop). The 2,400 ceiling stays locked until the lead picks the look.
Author: tech art (no image access; every number below is read from the repo or priced offline with `pnpm meshy -- estimate`, no API call).
The key is on the lead's Mac; the factory manager runs these there, announcing each call in `art/meshy/ledger.jsonl` first.

## 1. The pilot: what is generated and why these two
- **`mbt_lavi`** (`art/meshes/vehicles/mbt_lavi.glb`, 20,578 triangles, one base-colour image): the hero vehicle, seen on every frame, and the asset whose bake the lead's AI-tells complaint is most likely about. It tests "regenerate from a better input image and one shared style reference".
- **`water_tank`** (`art/meshes/props/water_tank.glb`, 220 triangles, zero materials today): the most common yard prop (weight 3 of 12 in `YARD_MIX`), flat today, so it tests the prop end of the same pipeline. If GH-2083's audit names a worse offender before the call, swap it; the cost is the same.

## 2. The inputs (all in the repo or made from the repo; nothing downloaded from outside)
| Input | For | Path | Notes |
|---|---|---|---|
| Content reference | Lavi | `art/portraits/masters/mbt_lavi.png` | the existing portrait master (in the repo) of the shipped Lavi; it carries portrait lighting, which the prompt asks the generator to flatten |
| **The ONE shared style reference** | both assets, and every later call | `art/portraits/masters/apc_eitan.png` (**default**) | the carrier whose bake the pipeline already treats as real detail (CLAUDE.md: the carriers keep their normal map). **The lead may name any other in-repo image before the first call** (the alternative is `ifv_namer.png` beside it). Its sha256 is written in the ledger line of the first call and the same file is used for every call, so the look is shared |
| Content reference | water tank | none | there is no picture of the prop in the repo, so its image is generated from the style reference and the prompt alone (the `i2i` call below, one reference) |

No photograph is downloaded or used as an input (the lead's rule: links only, nothing copied or shipped).

## 3. The calls, in order (credits from `pnpm meshy -- estimate`; plan rate $0.02 a credit)

**Checked offline:** each command below was dry-run (`MESHY_DRY_RUN=1`, no key, no spend) and printed its request and its price: `i2i` 6 credits with two references, `image` 30 on `meshy-6` at 25,000 triangles and 15 on `meshy-6-lite` at 3,000, `remesh` 5. The prompts and negatives are the only free text.

**Common to every call:** `pnpm` runs the CLI from `tools/`, so **give the image paths as ABSOLUTE paths** (below, `$R` is the repo root, e.g. `R=$PWD` at the root); a relative `art/...` path fails with ENOENT. `MESHY_DRY_RUN=1` first (prints the request body and stops); then the real call with `--plan <the lead's paid tier>` and `--yes`; `art/meshy/ledger.jsonl` announced before; output lands in `art/meshy/<name>-<date>-<id>/`.

### Lavi, a try (up to 3)
| # | Call | Command (repo root) | Credits |
|---|---|---|---|
| L1 | a better input image | `pnpm meshy -- i2i --model nano-banana-2 --plan <tier> --name mbt-lavi-pilot-in --prompt "<PROMPT_L>" --negative "<NEG>" $R/art/portraits/masters/mbt_lavi.png $R/art/portraits/masters/apc_eitan.png --yes` | **6** |
| L2 | image-to-3D, textured 2K | `pnpm meshy -- image <the image L1 downloaded> --ai-model meshy-6 --model-type standard --polycount 25000 --topology triangle --tex 2k --name mbt-lavi-pilot --formats glb --yes` | **30** |
| L3 | remesh, **only on the try the lead accepts** | `pnpm meshy -- remesh <L2 task id> --polycount 20000 --topology triangle --kind image --name mbt-lavi-pilot-remesh --yes` | **5** |

`PROMPT_L`: "The same main battle tank as the first reference, in a clean front three-quarter view on a plain neutral grey background, lit evenly and softly from above with no cast shadows and no highlights or shadows painted into the surface, in the matte desaturated painted-metal finish and edge wear of the second reference. Keep its proportions. Every hatch, vision block, antenna, tow cable and track link reads as a separate part. No text, no insignia, no people, nothing else in the frame."
`NEG`: "gloss, plastic or waxy surface, painted shadows, text, logos, blur, extra or fused parts."
`--polycount 25000` brackets the shipped 20,578 triangles; the remesh brings the accepted try to 20,000. `--pbr` is NOT set: the game's GLB keeps the base colour alone and the finish step re-authors roughness and metalness from the sourced values.

### Water tank, a try (up to 3)
| # | Call | Command | Credits |
|---|---|---|---|
| T1 | an input image from the style reference alone | `pnpm meshy -- i2i --model nano-banana-2 --plan <tier> --name water-tank-pilot-in --prompt "<PROMPT_T>" --negative "<NEG>" $R/art/portraits/masters/apc_eitan.png --yes` | **6** |
| T2 | image-to-3D, textured 2K | `pnpm meshy -- image <the image T1 downloaded> --ai-model meshy-6-lite --model-type standard --polycount 3000 --topology triangle --tex 2k --name water-tank-pilot --formats glb --yes` | **15** |
| T3 | remesh, accepted try only | `pnpm meshy -- remesh <T2 task id> --polycount 1500 --topology triangle --kind image --name water-tank-pilot-remesh --yes` | **5** |

`PROMPT_T`: "A cylindrical galvanised steel water tank standing on a low steel frame with a short ladder, a filler cap and a float-valve pipe, three-quarter view on a plain neutral grey background, lit evenly and softly with no cast shadows and no painted shadows, in the matte weathered painted-metal finish of the reference. Separate readable parts. No text."

### The budget, and the rule that keeps it at or under 201
| | per try | worst case |
|---|---|---|
| Lavi | L1 + L2 = 36; the accepted try adds L3 = 41 | 36 + 36 + 41 = **113** |
| Water tank | T1 + T2 = 21; the accepted try adds T3 = 26 | 21 + 21 + 26 = **68** |
| **Pilot** | | **181** (the full 3 x 41 + 3 x 26 = 201 is the hard cap, if every try also remeshed) |

The manager sums the ledger's `credits_estimated` for the two pilot names before each call and stops at 201. Nothing is regenerated beyond the third try of either asset without the lead.

## 4. What comes back, and what happens to it
- Files: each task folder's `model.glb`, the image used (`image` input), and a preview (the downloaded thumbnail if there is one, otherwise a turntable still from the Mac). The Mac sends them back. **Do not `git add` them:** `.gitignore` names `model.glb` files by path, not by a blanket rule (28 smaller ones are tracked by precedent), so a new pilot `model.glb` is NOT ignored and would be picked up by a careless add. Commit only the ledger line, with `git commit -- art/meshy/ledger.jsonl`.
- On the sheet the Lavi pilot replaces the Meshy-fresh stand-in on that one vehicle; the water tank replaces its stand-in on the prop. **Nothing ships:** no provenance row is added (nothing enters `art/meshes/`), but the ledger holds every call, and the PR that finally ships a Meshy asset carries the disclosure and `art/ATTRIBUTION.md` as always.

## 5. The hand-over note for the shoots (A2a, A3, A4 crops)
Both stations are offline. This is self-contained.

**Step 0 (before any shoot): the throwaway patch.** The sheet's Meshy-fresh and Blender-finished columns and the two team-mark alternatives are runtime approximations that **do not exist yet**. A render-vfx slice writes them on a branch `mock/gh2049-2051` (never merged, deleted after the lead picks), from `docs/superpowers/specs/2026-12-04-visual-track-mock-numbers.md` sections 1.2 and 2.2. Tech art specs, render-vfx builds; the station shoots from that branch. **This slice has not been queued; the manager decides when.**

**Conditions on every frame:** Metal (ANGLE on Apple GPU, confirmed by `WEBGL_debug_renderer_info`, printed), 1920 x 1080 CSS at DPR 2, `high`, the map's own time of day, music off (`musicOffInitScript()`), one browser at a time, an own port (not 5177), `?sandbox=<map>`, a frozen tick, camera frozen before the shot. No `ui:routes`, `ui:shots` or `golden-baseline`. Hand back the PNGs, a manifest (map, site, camera, tick, GPU string) and what was not shot.

| Order | Shoot | Frames | Where |
|---|---|---|---|
| 1 | **A2a first pass:** Today and Meshy + Blender-finished, zoom 1.0 | 12 | `beit_sahwan_outskirts`, `umm_zeitoun_4`, `wadi_halam_basin`: two sites each (a yard; a roadside or slope), per `...-mock-numbers.md` 1.3 |
| 2 | **A3:** Today, Alt 1 (weathered stencil), Alt 2 (strapped panel); `mbt_lavi` and `apc_eitan`, a KDF and a Sarim vehicle side by side; zoom 1.0 and a 1:1 4K crop at zoom 3.0 | 24 (+ 4 turntable stills a set) | `beit_sahwan_outskirts` and `umm_zeitoun_4` |
| 3 | **A4 close crops (the AI-tells audit):** per hero asset three 1:1 crops (front three-quarter, side, top) and for each figure a fourth on hands and kit | 38 | the garage turntable pose; the eleven assets: five portrait figures (assumed `inf_squad`, `sarim_rifles`, `inf_grenadier`, `at_team`, `rpg_team`: the manager to confirm), `mbt_lavi`, `ifv_namer`, `apc_eitan`, `apc_kipod`, `jeep_shoded`, `technical`; names `<asset>_<view>.png` |
| 4 | **A2a full sheet:** the remaining sets and zoom 3.0 crops, plus a building beside a unit and a prop crop per map | 24 + 9 | as row 1 |
| 5 | **The unit value gate table** (GH-2048), when its PR lands: `pnpm value:census`, Metal | a table | report-only; see its PR |

**Rules for the station:** the same camera per site across all sets, recorded in the manifest; a frame that fails to load is named, not dropped; no threshold, baseline or palette key is touched; the patch branch is not pushed to `dev`.

**What the lead looks for** (so the sheet answers it): (1) is the Meshy-fresh column's detail level right beside the heroes; (2) does the Meshy + Blender-finished column lose life or gain unity; (3) do the stencil and the strapped panel read as part of the vehicle at play zoom, from above, on both teams.
