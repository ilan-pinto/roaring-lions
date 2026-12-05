# A2a, LOOK 1, round 1: ten REAL assets for the sheet (GH-2049)

Status: HOLD FOR LEAD. The lead picked LOOK 1 (raise props, trees and rocks to the vehicles' fidelity; the vehicles are not flattened) and said of the stand-in sheet "I don't see a real improvement". So this sheet shows real Meshy assets, finished in Blender code. **No call is made by this document.** Credits are inside the approved 2,400 ceiling and are asked here for one small round. Author: tech art (cloud, no image access: the photo lines are from captions and text, not from looking; every credit figure was priced offline with `pnpm meshy -- estimate` and dry-run commands, on 9 Nov and 1 Nov prices at $0.02 a credit).
Related: the pilot (`2026-12-05-visual-track-pilot-and-shoot-notes.md`, PR 2086) is a separate 201 credits and stays as it is; this round adds up to 560 and the two together are 761 of the 2,400.

## 0. The decisions asked (one page)
| # | Decision | Recommendation |
|---|---|---|
| Q1 | The ten assets of section 1 | approve |
| Q2 | **Round 1 credits: up to 560 (about $11.2)**; expected about 430; the stop rule is in section 4 | approve; nothing beyond round 1 until the lead has seen the sheet |
| Q3 | **Per-theme species.** A textured mesh bypasses the palette tint, so one family can no longer serve every theme in a different colour: green rocks must be basalt, highland and arid rocks limestone. That means a mesh per theme for rock families at build time | approve the principle now; the build slice prices it |
| Q4 | The ONE shared style reference (the pilot's, `art/portraits/masters/apc_eitan.png` by default) for these ten too | keep one, as the lead asked |

## 1. The ten assets, and why these (a rule, because I cannot see the frames)
I cannot judge by eye which asset looks worst. The rule is: **wrong species or material for the real place** (`levant-terrain`'s mistakes list and gaps), **lowest geometry for its screen share**, **most instances on the three A2a maps** (`beit_sahwan_outskirts` arid, `umm_zeitoun_4` highland, `wadi_halam_basin` green). The shipped sizes are measured from the GLBs: rocks 229 to 347 triangles, trees 1,523 to 2,998, props 87 to 353, all with zero materials. If the lead sees a worse offender, swap it: the cost is the same.

| # | Replaces (shipped family, triangles) | Real subject | Theme it serves | Why |
|---|---|---|---|---|
| R1 | `slab_0` (outcrop on `^` ridges, 280) | weathered Galilee limestone outcrop: mid-grey karst, bedding lines, solution runnels | highland | every highland ridge; the skill's "grey-white hills, not orange" |
| R2 | `rock_0` (rock cluster on knolls and open scatter, 229) | pale buff-grey limestone or kurkar ledge cluster with joint cracks | arid | the open-ground rock on every arid map |
| R3 | `boulder_0` (the `b` boulder field, 347) | **Golan basalt boulder: mid-grey, fine wavy flow layers, pitted, lichen on the crown; not black banding** | green | the lead's note; Wadi Halam is south Golan basalt pasture |
| R4 | `rock_1` as a basalt cluster | the same basalt, as a knoll cluster | green | a second shape, so a field is not one boulder repeated |
| T1 | `cedar_0` (highland grove, 1,523) | **terebinth (Pistacia palaestina)**: broad spreading crown, dark glossy compound leaves, thick grey trunk | highland | the skill's gap G3: cedars do not grow on 300 to 900 m Galilee hills |
| T2 | `tree_0` (the olive, 2,998) | **olive (Olea europaea)**: gnarled twisted trunk, silver-green crown in clumps with sky holes, grey where lit | green | the lead's note; the shipped olive is a decimated Meshy blob |
| P1 | `jersey_barrier` (101) | weathered concrete barrier: chipped corners, exposed aggregate, dust at the foot, rain streaks | arid roadside | weight 4 of 10 on every roadside |
| P2 | `wrecked_car` (353) | stripped wreck: rust at seams, missing panels, flat tyres | arid, highland | the largest prop, the most visible |
| P3 | `tyre_pile` (260) | stacked tyres with visible tread, dust-grey | yards | weight 2 of 12 |
| P4 | `satellite_dish` (154) | chalked white dish, rust at the bolts, a bent arm | yards | weight 2 of 12 |
| (pilot) | `water_tank` | already specified in the pilot | yards | weight 3 of 12 |

## 2. Reference photographs (links and one line; not downloaded, not copied, not studied)
| For | Page | What the caption or text says |
|---|---|---|
| R3, R4 basalt | https://commons.wikimedia.org/wiki/Category:Gamla | 130 files of the Golan site, with landscape shots of the basalt ground |
| R3, R4 basalt | https://commons.wikimedia.org/wiki/Category:Columnar_basalts | the columnar basalt category; the Hexagon Pool (Yehudiya) is the Golan example |
| R1, R2 limestone | https://commons.wikimedia.org/wiki/Category:Nature_of_Israel | includes "Natural limestone bridge, Upper Galilee" and "Ancient hills, Upper Galilee" |
| R1, R2 limestone | https://commons.wikimedia.org/wiki/Category:Karst | karst forms; pick Israeli files by hand |
| T1 terebinth | https://commons.wikimedia.org/wiki/Pistacia_terebinthus | the Commons page for the species (the Israeli form was once Pistacia palaestina); the species page has a tree on Mount Meron |
| T2 olive | https://www.kkl-jnf.org/our_work/ecotourism/touring-holy-land/trees/olive/ | olives on terraces; old Galilee trees: hollow, twisted, protuberant bark; foliage dense |
| P1 barrier | https://commons.wikimedia.org/wiki/File:Traffic_barrier.jpg | roadside concrete barriers (Slovenia; the shape, not the place) |
| P1 barrier | https://www.ochaopt.org/sites/default/files/Factsheet%20Booklet_Movement_and_Access.pdf | a roadblock is a series of one-cubic-metre concrete blocks |
| P2, P3, P4 | https://scalar.usc.edu/nehvectors/how-to-see-palestine/media/roofscape-detail | rooftop water tanks and satellite dishes of a Bethlehem roofscape |
**Gaps for the next pass (a session that can view images):** no Commons page found for a terebinth canopy, a Galilee olive grove, or a weathered wreck; for each page above record the silhouette, the nearest palette key and the scale in tiles. The lead's three words ("fine wavy layers, mid-grey, not black banding") are the brief for R3 and R4 until then.

**Target colours (from the skills, linear luminance, the finish step's numbers):** weathered basalt `#5C5650` (0.10) with lichen `#7A7A70` (0.19), median target **0.13**, so mid-grey and not the fresh `#4A4844` charcoal; Galilee limestone 0.35 to 0.60, warm buff-grey (estimate); aged concrete 0.30 to 0.40 (fresh is 0.51, dust pulls it toward the ground); tyre rubber 0.023 to 0.06; rust (0.181, 0.057, 0.017), luma 0.080, dielectric; olive lit `#9EA287` and shaded `#7B8063` (a 17.8 colour-distance step); terebinth leaf nearest the Palestine oak and carob rows, `#3F4A2B`, dark and glossy. Roughness: concrete and limestone 0.9 to 1.0, rubber 0.95 to 1.0, worn painted metal 0.5 to 0.6, rust 1.0, weathered wood 0.9 to 1.0 (`rts-art-direction`, materials-and-lighting).

## 3. The input image, the ONE style reference, the prompt (per asset)
- **Style reference (ONE for all calls):** `art/portraits/masters/apc_eitan.png` unless the lead names another in-repo image; sha256 in the first ledger line. No outside photograph is used as an input.
- **Input image:** none exists in the repo for these subjects, so each is generated by `i2i` (`nano-banana-2`, 6 credits) from the style reference and a prompt of this shape: "`<SUBJECT>`, in a plain three-quarter view on a neutral grey background, lit evenly and softly with no cast shadows and no shadows or highlights painted into the surface, in the matte weathered finish of the reference, every small part a separate readable form, no text." Negative: "gloss, plastic or waxy surface, painted shadows, text, logos, blur, fused parts, black banding."
- **`<SUBJECT>` descriptors** (words from the skills and the lead's brief):
  - R1: "a weathered grey limestone outcrop, mid-grey, with horizontal bedding lines, solution runnels and small joints, soil and dry grass at its base".
  - R2: "a cluster of pale buff-grey limestone ledges with open joint cracks and a few loose chips".
  - R3: "a mid-grey basalt boulder with fine wavy flow layers, small gas pits and pale lichen patches on the top; grey, not black, not banded in black".
  - R4: "a low cluster of three mid-grey basalt rocks, fine wavy layers, pits, lichen".
  - T1: "a terebinth tree (Pistacia palaestina): a thick grey trunk, a broad flat spreading crown of dark glossy green compound leaves in distinct clumps, sky showing between them".
  - T2: "an old olive tree: a twisted gnarled trunk with a hollow and protuberant bark, a rounded crown of silver-green leaves in separate clumps with sky holes, paler underside of the leaves".
  - P1: "a weathered concrete road barrier, chipped corners with aggregate showing, dust at the foot, long vertical rain streaks below the top edge".
  - P2: "a stripped car wreck, faded paint with rust at the seams, missing doors and glass, flat tyres, no engine hood".
  - P3: "a stack of used tyres with the tread pattern visible, dust-grey".
  - P4: "a satellite dish with a chalked white finish, rust at the bolts and a slightly bent support arm".

## 4. The calls and the credits (prices from `pnpm meshy -- estimate`; each command shape was dry-run)
**Per asset and per try:** `i2i` 6 + image-to-3D 2K (`meshy-6-lite` 15, or `meshy-6` 30); on the accepted try a remesh 5. **At most two tries an asset.** Paths absolute (`pnpm` runs the CLI from `tools/`); `--plan <tier>` and `--yes`; `MESHY_DRY_RUN=1` first; each call announced in `art/meshy/ledger.jsonl`.

| Asset | Model | `--polycount` (Meshy) | Remesh target | A try (i2i + 3D) | Worst case (2 tries + remesh) |
|---|---|---|---|---|---|
| R1 to R4 (rocks) | `meshy-6-lite` | 6,000 | 1,500 | 21 | 47 each, **188** |
| T1, T2 (trees) | `meshy-6` | 12,000 | 3,000 (the existing tree cap) | 36 | 77 each, **154** |
| P1, P3, P4 (props) | `meshy-6-lite` | 3,000 to 4,000 | 600, 800, 500 | 21 | 47 each, **141** |
| P2 (the wreck) | `meshy-6` | 12,000 | 1,500 | 36 | **77** |
| **Round 1** | | | | | **560 (about $11.2)**; expected about 430 at 1.5 tries |

Command shapes, as in the pilot: `pnpm meshy -- i2i --model nano-banana-2 --plan <tier> --name <id>-in --prompt "<..>" --negative "<..>" $R/art/portraits/masters/apc_eitan.png --yes`, then `pnpm meshy -- image <that image> --ai-model <model> --model-type standard --polycount <n> --topology triangle --tex 2k --name <id> --formats glb --yes`, then on the accepted try `pnpm meshy -- remesh <task id> --polycount <target> --topology triangle --kind image --name <id>-remesh --yes`. `--pbr` is not set (the game's textured class keeps base colour alone). **Stop rule:** the manager sums the ledger's `credits_estimated` before each call and stops at 560; a third try of any asset needs the lead.

## 5. The Blender finishing, in code (blender-art; one script, `tools/terrain/finish_meshy_real.py`, and a `.blend` per asset in `art/src/terrain/real/`)
Per asset, in this order, each step a function with a unit test where it can be tested without Blender:
1. **Import and scale to the shipped footprint.** Read the shipped GLB's bounding box (`art/meshes/decor/<family>_0.glb`, `props/<kind>.glb`) and scale and place the new mesh to the same footprint and height, origin at ground contact, so selection rings, AO and placement do not move. Trees keep `TREE_TARGET_HEIGHT` 3.40 m (olive) and the cedar's 5.4 m crown scale for the terebinth.
2. **Split roles.** Trunk and foliage (trees), rock, and for props the five `PROP_ROLES` (`concrete`, `metal`, `rust`, `rubber`, `cloth`) each a named node with `extras.rl_role`; foliage and trunk split on height before decimation, as `export_meshy_decor.py` does.
3. **De-light the bake.** Divide the albedo by its own low-pass luminance (Gaussian, sigma 6% of the texture edge, strength 0.85) so the baked shadow and highlight go; renormalise the median luminance to the target of section 2; clamp the 99th percentile to 1.35 times the target (this kills baked highlights). No AO is baked: the game's GTAO does contact shadow.
4. **Edge-pad every UV island** by 16 px at 2048 (and the same fraction at 1024): bilinear and mip sampling bleed a bright or dark neighbour onto a thin island's edge, which draws as a streak (see the appendix).
5. **Rebuild the mushy parts as geometry.** A part is mushy if it reads as a lump at zoom 3 and is smaller than about 5 cm of real size: tyre tread (a torus with beveled grooves), dish arm and bolts (cylinders), car door handles, wheel nuts, rebar stubs and chipped concrete corners (a chamfer and a few boolean chips, seeded). Each is built in code from hash noise (never `mathutils.noise`) so a rerun is byte-identical.
6. **Re-author the material to the sourced values.** Base colour to section 2's albedo bands (linear), one roughness per material from the table above. **The game's textured class draws roughness 0.85 and metalness 0 for everything today** (`texturedMapMaterial`), so the finishing writes `extras.rl_roughness` per material and the build adds a small read of it; metal parts of a prop read as worn painted metal at 0.5 to 0.6, not as chrome.
7. **Cap and export.** One material and one image, `extras.rl_textured = true` (the textured-decor flag), zero animation clips (decor and props have none; a tree's sway is a shader term), triangle counts at or under the targets of section 4. Rocks and props pack into shared atlases at build time (section 6).
8. **Provenance.** The ledger holds the calls; `art/meshy/` keeps the source; the PR that ships adds `ASSET_PROVENANCE.md` rows and `art/ATTRIBUTION.md`.

## 6. How each asset reaches the game for the shoot (a throwaway branch `mock/gh2049-real`, never merged)
The shipped decor draws through palette ramps and one `BatchedMesh` per role; textured decor exists for one family only (`ditch`, `TEXTURED_DECOR_FAMILIES`, one `InstancedMesh` per key). For the shoot the patch does four things, all on the throwaway branch:
- **Routes by key and theme:** `rock_0`, `slab_0`, `boulder_0`, `cedar_0`, `tree_0` and the four props load the new GLBs from `assets/meshes/mock/real/` instead of the shipped ones; the green theme loads the basalt rocks, the others the limestone ones.
- **Draws them textured:** through the existing textured-decor path (one `InstancedMesh` per key) and a matching one for the four props, bypassing the palette tint and the prop batch. Their materials carry the finishing's `extras`.
- **What the mock cannot show, stated plainly:** a tree does not sway (the sway is part of the palette batch, not the textured path), and the textured path costs one draw per key per pass, about 30 draws for these ten keys, which the real build removes by packing.
- **The shoot** (Metal, 1920 x 1080 at DPR 2, `high`, music off, own port, frozen tick, the three A2a maps, two sites each): **Today and Real at zoom 1.0 and zoom 3.0, 24 frames**, plus a yaw strip (a rock and a barrel at four rotations, 8 frames), plus one 1:1 4K crop per asset at zoom 3 (10), named `<map>_<site>_<today|real>_z<zoom>.png`; the manifest records the camera and the GPU string.

**At build time (not now), the numbers:** pack rocks per theme into one 2048 x 2048 atlas (21.3 MiB logical, derived), trees into one 2048 (21.3), props into one 1024 (5.3): **about 48 MiB per mission**, which is 36% of the roughly 133 MiB the heaviest roster leaves free (`perf:memory` measured 882 of 1,015 MiB); the prop triangle caps (`PROP_TRI_CAPS`) and the decor caps rise (jersey 120 to 600, wreck 400 to 1,500, tyre 260 to 800, dish 180 to 500), which are gate changes for the lead.

## 7. What the lead should see, at play zoom (zoom 1: a tile is 45 CSS px, so 15 px a metre) and at zoom 3 (45 px a metre)
**Three tests the sheet must pass, each readable on a crop without the numbers:**
1. **Value structure at zoom 1.** Each rock, tree and prop shows at least two value steps inside itself (a lit top and a shaded side, from the game's side sun), not one flat tone with a rim. A basalt boulder is mid-grey with a darker underside and a lighter lichen cap; a limestone ledge shows stepped planes.
2. **Surface features at zoom 3.** At least three distinct features per asset where today there are none: rock bedding lines or flow layers, pits, lichen or chips; a tree's separate leaf clumps with sky holes and a visible trunk fork; a barrier's chipped corner, aggregate and a vertical rain streak; a tyre's tread; a dish's rust at the bolts; a wreck's rust seams and missing panel.
3. **No baked light.** In the yaw strip the lit side follows the game's sun, not the asset: the same rock at four rotations is lit from the same side. If the shaded side turns with the rock, the de-light failed.

**What it must NOT look like (the AI tells, so the lead can reject):** black banding on the basalt; waxy or plastic surfaces; a smooth lump where a tread, bolt or handle should be; a crown that is one uniform ball; a highlight painted on a surface.
**What improves and what does not at zoom 1:** the shape and value structure improve; fine surface detail (chips, lichen, pits) is only readable at zoom 3, which is why the sheet has both. If zoom 1 shows no difference at all, the honest finding is that the investment pays at close zoom only, and the lead should know that before the bulk.

## 8. Appendix: the bright white streak on every Lavi barrel (looked at; a hypothesis, not a proof)
The lead's report: a bright white streak on every Lavi barrel, present in Today with no shot fired. I have no image access, so I measured the bake (`art/meshes/vehicles/mbt_lavi.glb`, one 2048 x 2048 base-colour JPEG, material roughness 0.85, metalness 0, double-sided):
- The barrel is the `turret_metal` mesh (187 triangles, 6.6 m long). Its UV island covers 40,615 texels; the **border ring (2 texels wide) holds 1.37% of texels above linear luminance 0.5, against 0.20% in its interior and 0.07% on the hull's border** (the barrel's mean is 0.12, the hull's 0.09): the barrel's island edges carry bright texels about 7 times its interior and about 20 times the hull's.
- That is the signature of **UV-island edge bleed or a baked highlight at the seam**: bilinear and mip sampling pull the bright border onto a thin strip, which draws as a bright line along the barrel. A bright baked texel lit by the sun can also exceed 1.0 and bloom to white.
- **Not a muzzle effect and not a specular:** the material is a plain diffuse bake at roughness 0.85, and no shot is fired.
- **To confirm (one capture, RL Mac):** a Lavi barrel crop at zoom 3 in Today; then the same crop with the barrel's `map` swapped for the image with the border pixels replaced by the interior's mean. If the streak goes, it is the bleed. The fix is finishing step 4 above for the Lavi (edge padding) and step 3's 99th-percentile clamp, in the Blender code path, with a test that no island border exceeds 1.35 times the interior median.
