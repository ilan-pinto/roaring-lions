# The Sarim Heavy MG Team (`hmg_team`): plan and numbers for the lead (GH-2802, slice S3 of GH-1382)

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no browser, no Blender run, no GLB, `.blend`,
code or data change comes with this document (risk R6: the lead approves the numbers first). Written 23 Dec 2026
against `origin/dev` `586b5549c`. It follows the shape of the Spike AT Team plan
(`2026-12-22-at-team-kit-plan.md`, GH-2955) and the Militia Cell plan (`2026-12-20-militia-cell-kit-plan.md`, GH-2799).
Revised the same day after the tech-artist review of `745eb0cfa` and the manager's decisions of 23 Dec.

Tags: **[M]** measured here (headless numpy reads of the shipped GLBs with
`docs/superpowers/plans/2026-12-22-infantry-figure-measure.py`, greps of `origin/dev`; nothing written to `art/` or
`assets/`), **[S]** sourced (a file, a page or a ruling named), **[E]** estimate. Domain skills opened:
`infantry-movement` and `rts-art-direction`. Sarim is a fictional force: no insignia, flag, patch, slogan, checked
headwrap or text on any part.

**Rulings that bind this plan** [S]:

- GH-1382, the lead, 19 Nov: both teams on the shipped B3 figure at 0 credits (Q4); the units land unbuyable (Q7);
  descriptive names (Q9); no mission places them (Q10). Q4 also approved "the HMG as a Meshy part at max detail"
  (35 credits planned inside 70, ceiling 200); the manager decided on 23 Dec that the gun is code-built instead.
- **GH-2801 keeps its enclosed turret; nothing here is shared (the lead's 19 Nov brief).** The gun part is this
  team's alone, and the carrier keeps the 14.5 mm in its own Meshy body. GH-2802's line "after S2, whose HMG part
  it reuses" is superseded; the manager notes it on GH-2801. The two slices do not depend on each other.
- **Decided by the manager, 23 Dec** (recorded as decisions, not questions): the gun is code-built at 0 credits;
  it is drawn twice, and the copy not in use is hidden, so a parked team draws one gun; the gun stays standing
  when the crew is dead; the men are cut from the militia bytes at `13f667ff+militia-gear`; the march uses short
  steps (0.75 m or less) at a higher cadence, at the same speed.
- Standing: reference photos first, as links only; the lead approves art numbers before any render; kit at real
  sizes; every figure armed; nothing a living team draws under the ground; every armed walker ships `moveFire`.

---

## 0. The first question, and the plan's defaults

**The one open question, for the lead: does the gunner stand or kneel?** The approved design (19 Nov, §4.2 row 14) wrote
"gunner prone-to-kneel behind the gun, loader kneeling", with the gun about 0.6 m up. Every photo found of a DShK on
its tripod in the field (§1, photos 1 to 5 and 10) shows the **tall** tripod and a **standing** gunner, the bore at
his chest or shoulder. A low ground tripod exists (photos 7 and 8), and **photo 8, the only Levant ground gun in the set, is on a low
tripod behind sandbags**; no photo found shows a crew firing a DShK from one. So the plan recommends the tall tripod and a standing gunner, with the loader kneeling at the
ammunition box. That sets aside "halt and kneel to fire" for one man of this team, which is the lead's bar to move,
not mine. **Default if unanswered: the approved design's low tripod and kneeling gunner** (§6 gives both).

**Defaults** (each can be changed):

1. **Gun:** a DShKM-pattern 12.7 mm, because the staged data already names it (`dshk_tripod`) and Sarim's
   `technical` already fires a `dshk` [S, unit JSON]. Built in code at its sourced size, **0 Meshy credits**, for this team alone (decided; §4, §5).
2. **Body:** two men of the shipped B3 figure (`militia_cell`), 1.70 m, cut from the militia bytes at `13f667ff+militia-gear`, 0 credits (decided; §3).
3. **Arms:** both men keep the B3 rifle (0.887 m [M]) slung across the back. No `UNARMED_EXEMPT` row.
4. **Displace:** the gun comes off the tripod. The gunner carries the gun on his right shoulder; the loader carries
   the folded tripod and the box (§6).
5. **Clips:** `idle move fire moveFire pinned down wreck`, the crew-served set (`atgm_cell`, `recoilless_team`). No
   `fall` (no B3 crew team has one) and no kneel set (§6).
6. **Atlas:** 3072 x 1024, 16.00 MiB, under the 32 MiB / 3072 px ceiling (§4).
7. **Triangles:** at most 12,500 in the file, under the heaviest shipped rigid crew team (`manpad_team`, 13,052 [M]).
   The estimate left 0.9 % of headroom, so the cuts were named in advance (§4.2). As built: 11,834, and none was used.
8. **Meshy:** **0 planned, hard cap 0.**
9. **Reviews:** at most 4 Opus high-effort rounds; one Metal check; the lead sees pictures before it merges.
10. **Effort:** about 7 to 9 days [E] (the design's row said 7, ceiling 10 [S]).

---

## 1. Reference photos (links only)

All on Wikimedia Commons, under the licence named on each page (read through the Commons API on 23 Dec 2026).
Nothing is downloaded into the repo; each image was viewed as a thumbnail in scratch.

| # | View wanted | Page | Caption on the page | What the image shows (viewed) | Cover |
|---|---|---|---|---|---|
| 1 | **Firing; the gunner's stance; his own rifle** | [Ukrainian Land Forces, Yavoriv, 7 Apr 2016](https://commons.wikimedia.org/wiki/File:A_soldier_with_the_Ukrainian_Land_Forces_fires_a_Degtyaryov-Shpagin_Large-Caliber_heavy_machine_gun.jpg) (CC0) | "A soldier ... fires a Degtyaryov-Shpagin Large-Caliber Modernized (1946 pattern) heavy machine gun" | The gunner **stands**, both hands on the rear grips at shoulder height, smoke at the muzzle. Three long tubular legs, olive, one to the rear. **His rifle is slung across his back.** An ammunition box on the ground behind him. | YES |
| 2 | **A militia gunner; the belt** | [Kurdish militant, northern Iraq, 1991](https://commons.wikimedia.org/wiki/File:Kurdish_militant_with_machine_gun,_Northern_Iraq,_1991.jpg) (public domain) | "Kurdish militant with machine gun during the 1991 Iraqi uprisings" | A man in civilian clothes stands behind the gun on the tall tripod, arms out to the grips. A long belt hangs from the feed to the ground. | YES |
| 3 | **A militia crew at an emplaced gun** | [Jamiat-e Islami, Kunar, Oct 1987](https://commons.wikimedia.org/wiki/File:Jamiat_e-Islami_in_Shultan_Valley_1987_with_Dashaka.jpg) (CC BY-SA 3.0) | '"Dashaka" .50 cal. machine gun position in Shultan Valley' | Four men round the gun on the tall tripod, barrel raised. A grey-green ammunition box on the gun's side, a ring sight, one man with a rifle. | YES (posed, not firing) |
| 4 | **The gun in profile at standing height** | [Afghan Local Police, Paktika, 4 Sep 2011](https://commons.wikimedia.org/wiki/File:Afghan_Local_Policemen_monitor_a_valley_from_an_observation_post_at_Paktika_province,_Afghanistan,_Sept._4,_2011_110904-A-AR883-003.jpg) (public domain) | "Afghan Local Policemen monitor a valley from an observation post" | The whole gun side-on: finned barrel, muzzle brake, front sight, cradle, the tripod head at the standing man's **chest**, behind a waist-high wall. Two men behind it. | YES |
| 5 | **A crew of two: gunner and second man** | [Luhansk region fire training, 2017](https://commons.wikimedia.org/wiki/File:На_Луганщині_пройшли_заняття_з_вогневої_підготовки_01.jpg) (CC BY-SA 2.0) | "DShK machine gun." | The gunner at the grips; a second man at his shoulder, pointing out the target. The belt hangs from the feed. The tripod head and its three leg roots. | YES |
| 6 | **The gun's shape, clean** | [UM Cugir display, 2004](https://commons.wikimedia.org/wiki/File:Mitraliera_DShK_UM_Cugir.jpg) (CC BY-SA 3.0) | "DShK MG ... made by UM Cugir on display" | Slotted muzzle brake, finned barrel over the gas tube, ring anti-aircraft sight, belt in the feed, two wooden spade grips, the cradle on the tripod head. | YES (shape; a 12.7 x 99 export model) |
| 7 | **A low tripod** | [Fort Bragg museum plaque](https://commons.wikimedia.org/wiki/File:Russian_12.7mm_Machine_Gun_(10470398666).jpg) (CC0) | "Special Warfare Museum, Fort Bragg" | A drawing of the DShK-38 with its three legs spread nearly flat. | PARTIAL: a drawing, no people |
| 8 | **A Levant militia's ground gun** | [IDF, southern Lebanon, 26 Aug 2006](https://commons.wikimedia.org/wiki/File:Flickr_-_Israel_Defense_Forces_-_Hezbollah_Weaponry_Found_in_Lebanon_(3).jpg) (CC BY 2.0) | "found a stockpile of weaponry" | A heavy machine gun on a **low** tripod behind sandbags under trees, an ammunition box on it, a wooden grip. | PARTIAL: the caption does not name the gun, and it looks like a later 12.7 mm on its own tripod, not a DShK |
| 9 | **The box on the gun's left; a militia gunner** | [YPG fighter, Dec 2013](https://commons.wikimedia.org/wiki/File:Kurdish_YPG_Fighter_(11485990975).jpg) (CC BY 2.0) | "YPG" | The gun on a pedestal in a pickup bed, a large ammunition box on the gun's **left** side, the gunner standing behind in a headwrap. | YES |
| 10 | **The tall tripod beside a standing man** | [Peshmerga, Sep 2014](https://commons.wikimedia.org/wiki/File:Peshmerga_Kurdish_Army_(15186750329).jpg) (CC BY 2.0) | "YPG" (as uploaded) | The gun on its tripod in a truck bed; the tripod head at the standing man's waist, the bore at his chest. | YES (size) |
| 11 | **A kneeling man at a low gun** | [Ukraine 80th Brigade, DShKM-TK, May 2021](https://commons.wikimedia.org/wiki/File:UA_80th_brigade_DShKM-TK_03.jpg) (CC BY 4.0) | "training with DShKM-TK" | A man kneels over the gun on a short bipod to load it. | PARTIAL: a later bipod variant, not the tripod gun |
| 12 | **Carrying a folded tripod** | [Australian soldier, Camp Taji, 28 Feb 2016](https://commons.wikimedia.org/wiki/File:An_Australian_soldier_with_Task_Group_Taji_carries_two_50-caliber_machine_gun_tripods_during_group_competitions_at_Camp_Taji,_Iraq,_Feb_28,_2016.jpg) (CC BY-SA 4.0) | "carries two .50-caliber machine gun tripods during group competitions" | One man walks with two folded M3 tripods, one on each shoulder, a hand on each, the feet forward and down; his rifle hangs at his side. | YES for the loader's tripod (an M3, not the DShK's; a competition, and two tripods) |

Manual: the US Army's FM 23-65 for the M2, a public-domain scan on Commons:
[FM 23-65, June 1991](https://commons.wikimedia.org/wiki/File:FM_23-65_Browning_Machine_Gun_Caliber_.50_HB,_M2_June_1991_(Change_2).pdf).
It is the nearest public crew drill for a 12.7 mm gun on a tripod.

**Gaps, said plainly:**

- **No photo of a man carrying the gun itself was found**, for a DShK or an M2. Photo 12 covers a folded tripod on
  a shoulder. The gunner's carry in §6 rests on the gun's weight and on the M2 drill, not on a picture.
- No published size or weight was found for the DShKM's tall tripod. Every tripod number here is an estimate scaled
  from photo 1 against the gunner.
- No photo shows a crew firing a DShK from a low tripod. Photo 8's low gun is unmanned and is not named as a DShK.
- FM 23-65 was not re-read page by page here; the weights quoted from it in §2 are marked.

---

## 2. Real numbers

| Item | Real | Source |
|---|---|---|
| Gun length | **1,625 mm** | [S] Wikipedia, [DShK](https://en.wikipedia.org/wiki/DShK) infobox (secondary) |
| Barrel | 1,070 mm | [S] same |
| Gun mass | **34 kg**, gun only; 157 kg on the wheeled mount | [S] same |
| Feed | 50-round belt; a licensed 38/46 version feeds from either side [S, the DShK page]. **The box is on the gun's left in photo 9** | [S] as marked |
| Rate, range | 600 rounds/min cyclic; 2,000 m effective, 2,500 m maximum | [S] same |
| A 50-round 12.7 x 108 belt | 11 kg | [S] Wikipedia, [NSV](https://en.wikipedia.org/wiki/NSV_machine_gun) infobox |
| A lighter 12.7's ground tripod | 16 kg (NSV: 25 kg gun, 41 kg on tripod). The only published tripod weight found | [S] same |
| M2 for comparison | 1,654 mm, barrel 1,143 mm | [S] Wikipedia, [M2 Browning](https://en.wikipedia.org/wiki/M2_Browning) infobox |
| M2 loads by man | receiver about 60 lb, barrel about 24 lb, M3 tripod about 44 lb, each carried by one man | [E] recalled from FM 23-65, not re-read here |
| Tall tripod, bore height | about **1.40 m** | [E] photo 1, scaled on the gunner at 1.82 m in boots and helmet |
| Tall tripod, head height | about 1.10 m | [E] photo 1. Photo 10 agrees (a standing man's waist); **photo 4 does not** (his chest), so 1.10 m is one real setting, not the only one |
| Tall tripod, legs and footprint | legs about 1.30 m; feet on a circle of about 0.70 m radius | [E] photo 1 |
| Tall tripod, mass | not found. The NSV's tripod is 16 kg [S]; the M3's about 20 kg is recalled, not re-read [E] | not established |
| Ammunition box | about 0.36 x 0.11 x 0.25 m | [E] photos 3 and 9, scaled on the gun |
| Crew | gunner, a second man (loader, target indication), bearers | [S] photos 3 and 5; FM 23-65 for the M2 |

**The game's numbers** [S, `docs/campaign/special_units/gh1382/hmg_team.json`]: crew 3 drawn as `figures: 2`; speed
0.6 tiles/s, which is 1.8 m/s (1 tile = 3 m); range 9 tiles (27 m); 300 rounds/min; targets ground and air;
`garrison`. **The data has no set-up time.** The unit halts to fire like every armed foot unit, with the sim's
`KNEEL_DROP_TICKS` of 4 ticks (0.2 s) down and 0.2 s up (`packages/sim/src/tuning.ts`) [M].

---

## 3. The body: two men of the shipped B3 figure

### 3.1 What exists (measured)

| Fact | Value | Tag |
|---|---|---|
| `art/meshes/militia_cell.glb`, as shipped | 2,044,124 B; **8,046 triangles**; 38 joints (19 a man); rigid, **0 vertices with a second influence**; atlas 2048 x 1024 (10.67 MiB) | [M] |
| A B3 man, as shipped | **3,469 living triangles** (boot 277, face 37, keffiyeh 355, uniform 2,361, weapon 339, sling 100) **+ 554 corpse** | [M] |
| Height | 1.7006 m and 1.7014 m; rifle 0.887 m | [M] |
| Clips | `down fire idle kneel kneelIn kneelOut move moveFire pinned wreck`; nothing under the ground in any | [M] |
| Death | `down` and `wreck` hide the living man and his rifle and show the corpse twin | [S] militia plan §1 |
| The Meshy source `01a0f30b/model.glb` | **not on this Mac**: `art/meshy/militia-cell-20260930-01a0f30b/` holds `task.json` and a thumbnail only, in this worktree and the main checkout; `roaring-lions-art-backup` holds the unshipped 21 Dec body, not B3 | [M] ls, find |
| `art/src/units/militia_cell.blend` | tracked (GH-2799) | [M] ls |
| `git show 13f667ff:art/meshes/militia_cell.glb` | **7,846 triangles, 32 joints (16 a man), no sling**, 6 clips (`down fire idle move moveFire wreck`); 3,369 living + 554 corpse a man. Before the gear pass and before the motion pass | [M] |
| **The base this plan cuts from** | the gear pass's pre-motion output, `13f667ff+militia-gear`: `python3 tools/units/militia_cell_gear.py` writes it from `13f667ff`, and the motion pass takes it as `--base=13f667ff+militia-gear`. It carries the sling (100 triangles a man) and the painted carrier. The shipped file has three more joints a man than `13f667ff`; which pass adds each is read at build, not assumed | [S] `mesh-units.md`, "Militia Cell base gear"; [M] the counts |

Crew teams measured for the budget [M]:

| Team | Triangles | Men drawn | Notes |
|---|---|---|---|
| `atgm_cell` | 7,709 | 2 kneelers + 2 walker twins + corpses; post 633 on `prop` | no rifles; two `UNARMED_EXEMPT` rows |
| `mortar_crew` | 8,442 | the same shape; tube 511 | two exempt rows |
| `militia_cell` | 8,046 | 2 men | |
| `sarim_rifles` | 11,127 | 3 men | |
| `recoilless_team` | 12,675 | 2 + 2 twins | one exempt row |
| `manpad_team` | 13,052 | 2 + 1 twin | the heaviest |

**Three figures a reviewer re-reads** (a figure that does not reproduce blocks the plan):
`python3 -I docs/superpowers/plans/2026-12-22-infantry-figure-measure.py art/meshes/militia_cell.glb` prints
`total 8046 triangles`, `influences max 1 (>1: 0 verts)` on every mesh, and `2048 x 1024`. The same command on
`art/meshes/manpad_team.glb` prints 13052, so it does not read one number for every input.

### 3.2 The route

`import_meshy_crew_team.py` builds a B3 team from the Meshy `model.glb`, which is not here. So:

| Route | Credits | For | Against |
|---|---|---|---|
| **B (decided, the manager, 23 Dec): cut the two men from the militia bytes at `13f667ff+militia-gear`** | **0** | The figure is rigid, one part to one bone, so a cut is a copy: no re-skinning and no stretch. GH-2690 and GH-2799 both graft on these bytes. The B3 men already kneel, huddle and walk through the motion pass | No new team has been built this way yet (the two precedents edit the SAME team). Open claws stay, with their named rows |
| I: the importer, if RL Old Mac holds `01a0f30b/model.glb` | 0 | the brief's written path (19 Nov, §5) | not established that the file exists anywhere; the importer adds kneeler and walker twins (three bodies a man) |
| A: a new body | 35 to 60 | a figure of its own | outside Q4; posed-body prompts failed five times this month [S, at_team plan §3.2] |

**Step 1 of the build is a proof, at 0 credits, about half a day [E].** Regenerate the base in scratch with `militia_cell_gear.py`, log its hash, cut `mil0` out of it by his
joints into a one-man file and compare it with the same man **in that base** (not in `13f667ff` itself, which has
no sling and fewer joints): **every vertex and every joint at 0.000
mm**, every UV equal. It is a copy, so the bar is exact; the at_team bar of 99 % within 2 mm was for a re-skinned
body and does not apply. The bar, the pair and the script are fixed in writing before the run. **Two failures stop
the work** and it comes back to the lead before anything else is built.

### 3.3 The men

| Man | Role | Height | Carries on the march | Tag |
|---|---|---|---|---|
| `hmg_gun` | gunner | 1.70 m, girth 0 % | the gun (34 kg) on his right shoulder; rifle on his back | [S] 34 kg |
| `hmg_load` | loader, second man | 1.70 m, girth 0 % | the folded tripod on his left shoulder, the box (11 kg belt) in his right hand; rifle on his back | [S] 11 kg; [E] tripod |

Both stay 1.70 m: the B3 height builds are deferred, as ruled for `sarim_rifles` and `militia_cell` [S]. The two
read apart by posture (one up, one down) and by load, not by build. Textured infantry carry no team colour in the
world; the team reads on the ring and the icon.

**Lessons from the at_team build, and whether each can happen here:**

| at_team fault | Here | What holds it |
|---|---|---|
| Skin stretch on a re-posed saved body (the armpit wedge) | cannot stretch: the body is rigid. The rigid equivalent is a **gap or overlap at a joint** in a pose the body has not held (arms out to the grips, a shouldered load) | gate G3 (§7) |
| Arm inside the body on new poses | **live risk**: both arm poses are new | gate G4, a count per clip, zero |
| A carbine through the support weapon in death clips | the rifle is on the back and hidden in `down`/`wreck`; the live risk is the **slung rifle against the shouldered gun or tripod in `move`** | gate G5 on every clip |
| Meshy cloth fused to a weapon | the B3 rifle is its own part (339 triangles, own bone); the gun is code-built | G5 reads the rifle's colour census too |
| Cap faces taking a strap's colour | no new cut through the body is planned; if the proof needs one, the at_team rule applies (a cap face keeps a neighbour's texel only within 10 L* of its cap's median) | G2 |
| A stray glTF bone-shape Icosphere | the export must hold the role meshes and nothing else | G2; the at_team gate-import fix (`315c2963d`) must be on `dev` first |
| Gloves under the glove band | the B3 file has no `glove` role mesh [M]; whether the gate reads its hands at all is checked at build. **No `GLOVE_BAKED_TONE` row is added** | `validate:meshes`; a red glove line goes to the lead, never a new row |
| A dark blob at play zoom | the men are tan; the gun is near black with lighter fin crests (§4.3) | gate G8 |
| Blender 5.3 writes an ICC profile into JPEGs (GH-3007) | the atlas is written by numpy and Pillow where possible; any Blender-written JPEG is scanned for an APP2 block and reported, not stripped by hand | a build log line; `encode:meshes` owns the fix |

---

## 4. The gun, the tripod and the box: real against proposed

### 4.1 Sizes and triangles

| Part | Real | Proposed | Triangles | Tag |
|---|---|---|---|---|
| Gun, muzzle brake to spade grips | 1,625 mm | **1,625 mm**, pinned at ± 10 mm by a new row | 1,100 | [S] |
| Barrel with fins, gas tube under it | 1,070 mm | 1,070 mm; fins as 14 rings, not a smooth tube | (in the gun) | [S]; [E] fin count from photos 4 and 6 |
| Muzzle brake | slotted, wider than the barrel | 0.14 m long, 0.07 m across | (in the gun) | [E] photo 6 |
| Spade grips | two wooden grips on a rear frame | two grips 0.11 m long, 0.20 m apart | (in the gun) | [E] photo 6 |
| Cradle and pintle | a yoke under the receiver on a vertical pin | yoke 0.20 m wide; pin 40 mm across, 60 mm long | 200 | [E] photos 4 and 6 |
| Belt from the feed to the spare box | 50 rounds, 11 kg | one thin strip 80 mm wide, dark steel links with a row of brass along its rear edge, no single rounds, hanging in a curve from the left of the receiver into the box; no box on the gun | 144 | [S] side; photos 2 and 5; the manager, 23 Dec |
| Ring sight | a ring and post on an arm | ring 0.12 m across | 90 | [E] photo 6 |
| **The gun, all of the above** | | | **1,360** | |
| Tall tripod | bore 1.40 m, head 1.10 m, legs 1.30 m, feet at 0.70 m radius | the same; three tube legs 45 mm across with feet, a head with the socket | 500 | [E] photo 1; folded on a shoulder as in photo 12 |
| Low tripod (the default if question 1 is not answered) | legs spread nearly flat (photo 7) | the same legs at a wider spread: bore 0.60 m | 500 | [E] |
| Spare box on the ground by the loader | 0.36 x 0.11 x 0.25 m | the same | 60 | [E] |

Nothing is thicker, longer or boxier than its source to read better. The 45 mm legs draw about 1 px wide at
default zoom [E]; they stay 45 mm, and the long barrel and the men's postures carry the read.

### 4.2 The file

| | Shipped crew teams | Proposed `hmg_team` |
|---|---|---|
| Men, living | 3,469 a B3 man [M] | 2 x 3,469 = 6,938 |
| Corpse twins | 554 a man [M] | 1,108 |
| Gun, deployed (on the tripod) | post 633, tube 511 [M] | 1,360, and the 144-triangle belt |
| Gun, carried (the same part, on the gunner's shoulder, drawn in `move` and `moveFire` only) | none: the shipped teams hide the weapon on the march | 1,164 (no cradle, no belt) |
| Tripod, deployed and folded | - | 500 + 500 |
| Spare box | - | 60 |
| **File** | 7,709 to 13,052 [M] | **11,834 as built; cap 12,500** |
| Atlas | 2048 x 1024, 10.67 MiB, every B3 team [M] | **3072 x 1024, 16.00 MiB**: the B3 atlas unchanged in the first 2048 px, the gun's 1024 x 1024 tile in the last third. Under the 32 MiB / 3072 px ceiling; the ratchet does not move |
| Material, draw calls | one baked material | one baked material. Bare gun steel is the `weapon` role; the tripod, the boxes and the grips are dielectric roles (§4.3). **+0 draws, provided the new roles sample the same bake** [M, code read]: the role merge is on (`units/mesh-unit.ts:74`, `ROLE_MERGE_ENABLED`; applied at `:299-306`); its `stateKey` (`units/role-merge.ts:111-135`) holds no role, roughness or metalness; `planRoleMerge` (`:151-170`) groups parts by that key, by whether they carry an environment, and by bake; and `wood`, `gear` and `gunmetal` all carry one (`environment-classes.ts:98-100`). The gun's tile is in the team's one atlas, so it is the same bake. The build still reads `renderer.info` beside `militia_cell` as the check. **`pnpm perf:census` does not gate this team**: its roster is a fixed list (`tools/src/perf/three-units.ts`) without `hmg_team` [M]. The reading that counts is one `pnpm perf:memory` run on Metal (own port, music off), reported against `memory-budgets.ts` |
| Joints | 38 as shipped (militia) to 63 [M] | the two men's joints as the base has them + `prop` + 5 gear bones (§6.1) |

**The cap was expected to bind** (an estimate of 12,400; 11,834 as built). So the cuts were fixed in advance, in this
order, and each is reported if used: (1) the carried copy drops the ring sight (-84); (2)
the barrel's fins go from 14 rings to 10 on both copies (about -300 [E]); (3) the spare box on the ground goes
(-60). The cap is not raised to let the gun in; if all three are not enough, it goes back to the manager.

**The gun is drawn twice (decided, the manager, 23 Dec).** glTF has no parent switch, so a gun that must stand
still on the ground in `fire` and ride a walking man's shoulder in `move` is two copies switched by scale keys, the
way the shipped crew teams switch kneelers and walkers. **The copy not in use is hidden, not moved away:** its bone
is at scale 0 at every key of the clip, so a parked team draws exactly one gun and a marching team exactly one.
Gate G15 counts the drawn copies in every clip.

### 4.3 Colour: palette keys, roles, and the tone the gun DRAWS at

**The atlas tone is not the drawn tone.** The `weapon` role draws as the `gunmetal` surface class
(`units/unit-surface.ts`, `TEAM_ROLE_CLASS`). Its metalness is 0.45, lifted to the 0.7 cap when the sky environment
is on, which is the default [M, `SURFACE_PARAMS`, `withMetalCap`]. A metal's diffuse is its albedo times
(1 - metalness). So the first draft's `gunmetal[2]` body (L* 41 in the atlas) would have drawn at about L* 22, and
an olive tripod on the same role at about L* 26: the dark blob the at_team build warned of. Two changes:

1. **Only bare gun steel is on the `weapon` role.** The tripod, both boxes and the grips are painted steel and wood,
   so they take dielectric roles: `wood` for the grips, and a `gear`-class role for the tripod and boxes (`charge` or
   `webbing`; `webbing` makes a `BACK_GEAR` row mandatory, so the build picks by which rows each drags in and says
   which). Both classes are metalness 0 [M].
2. **The steel draws near black** (the manager's ruling, 23 Dec), with lighter steel on the fin crests.

Y and L* are computed from `data/palette.json` [M]. "Shaded" is Y x (1 - 0.7), the environment-on case:

| Part | Role (class, metal) | Key | Atlas Y / L* | **Shaded Y / L*** | Against sand `dust[2]` (Y 0.333) | Against green `scrub[0]` (Y 0.218) |
|---|---|---|---|---|---|---|
| Gun steel, the base | `weapon` (gunmetal, 0.7) | `gunmetal[3]` #363B39 | 0.043 / 24 | **0.013 / 11** | near black | near black |
| Fin crests, feed cover top, worn flecks | `weapon` | `gunmetal[1]` #8E9491 | 0.290 / 60.8 | 0.087 / 35.4 | the lighter edges | the lighter edges |
| Recesses (fin gaps, the brake's slots) | `weapon` | `gunmetal[3]` #363B39 | 0.043 / 24 | 0.013 / 11 | near black | near black |
| Belt | `weapon` | links `gunmetal[3]`; brass edge `dust[1]` and `dust[3]`, alternating | | | dark, with a light edge | a light edge |
| Tripod legs, boxes (faded paint, photo 1) | gear class, 0 | `olive[1]` #6E7449 | 0.163 / 47.3 | 0.163 / 47.3 | 2.0 | 1.3 |
| Dust on the feet and box lids | gear class, 0 | `dust[3]` #AC8248 | 0.252 / 57.3 | 0.252 / 57.3 | 1.3 | 1.2 times lighter |
| Grip wood | `wood`, 0 | `mud[2]` #584535 | 0.066 / 30.8 | 0.066 / 30.8 | 5.0 | 3.3 |

- **The rule that makes it read (gate G8), on the SHADED tone:** the `weapon`-role faces of the standing gun have an
  area-weighted mean of **shaded L* 13 to 22**, with **lighter edges (L* 33 and up) over 8 to 35 %** of the area. As
  built: 77 % steel, 13 % recesses, 10 % crests.
- **The gun is near black (the manager's ruling, 23 Dec), which reverses this plan's first choice of a mid grey.** It
  is what photos 4, 6 and 9 show and what every other gun in the game draws (shaded L* mean: militia rifle 14.7,
  recoilless 13.6, ATGM 17.9). The lighter fin crests are what keeps the long barrel from reading as a hole at play
  zoom.
- The men are B3's tan and dust, so the gun is the dark element between two light men on sand, and the brass belt
  and worn fin crests are the light element on green. The olive tripod is the weakest read on scrub (1.3 times);
  that is accepted, because its legs are thin.
- The GLB ships base colour only, as every textured infantry type does. Roughness and metal are the runtime's. No
  `ROLE_PALETTE` or `LIT_GAIN` is ported, and no surface class is changed for this unit.

---

## 5. The gun part (this team's alone)

**GH-2801 keeps its enclosed turret; nothing here is shared (the lead's 19 Nov brief).** This slice does not wait
for S2 and S2 takes nothing from it. Both slices append to `@lions/data`'s `units`, move the versus pins and hold
`lock:en-json`, so whichever merges second rebases; that is the only tie between them.

### 5.1 Files

| File | What |
|---|---|
| `tools/units/hmg_part.py` | the Blender builder, in code: the sizes of §4.1 as named constants, each with its source; hand-rolled noise only |
| `art/parts/hmg_team/dshk.blend`, `dshk.glb` | the gun: no skin, no animation, UVs into its own tile (the path the 19 Nov brief names) |
| `art/parts/hmg_team/dshk.jpg` | the 1024 x 1024 base-colour tile (§4.3), copied into the last third of the team's atlas |
| `art/parts/hmg_team/tripod.blend`, `tripod.glb` | the tripod, spread and folded |
| `art/parts/hmg_team/points.json` | the points below, measured from the part's vertices by the builder (the `art/parts/mortar_crew/points.json` convention) |

### 5.2 Frame and points

Real metres. **+X is the muzzle, +Y is up, +Z is the gun's right** (the builder works Z-up in Blender and the
exporter converts).

| Point | Position | Meaning |
|---|---|---|
| origin `socket` | (0, 0, 0) | the foot of the cradle's pin, where it sits in the tripod's head |
| `trunnion` | (0, 0.135, 0) [E] | the elevation axis, parallel to Z; the gun turns about it, the cradle does not |
| `bore` | the line y = 0.195, z = 0 [E] | the barrel's axis at 0 degrees |
| `muzzle` | (1.100, 0.195, 0) | where the round leaves; written to the team's `rl_fire.muzzle` |
| `rear` | (-0.525, 0.195, 0) | the back of the grip frame; 1.100 + 0.525 = 1.625 m [S] |
| `grip_l`, `grip_r` | (-0.50, 0.195, -0.10) and (-0.50, 0.195, +0.10) [E] | the two grip centres, for the gunner's hands; the builder also records which vertices are each grip (gate G9) |
| `feed` | (-0.05, 0.215, -0.07) [E] | where the belt enters, on the left (photo 9) |

The 1,625 mm is sourced; how it divides about the trunnion is an estimate from photo 6, fixed by the builder.

### 5.3 Pieces

| Piece | Holds | Role | Triangles |
|---|---|---|---|
| cradle | yoke and pin | `weapon` | 200 |
| gun | receiver, feed cover, finned barrel, gas tube, muzzle brake, front and rear sights, the grip frame | `weapon` | 1,100 (with the grips) |
| grips | the two wooden grips | `wood` | (in the gun's count) |
| belt (in the tripod file, on `prop_box`) | from the feed into the spare box; hidden with the box on the march | `weapon` | 144 |
| ring sight | the anti-aircraft ring and post | `weapon` | 90 |
| **The gun, whole** | | | **1,360** |

---

## 6. Clips, poses, deploy and displace

### 6.1 Bones

The men keep the joints the base gives them (§3.1). Added, all rigid, one part to one bone, authored as a Python
table:

| Bone | Parent | Drawn in | Holds |
|---|---|---|---|
| `prop` | the team root; its position is never keyed, **its scale is 0 at every key of `move` and `moveFire`** and 1 elsewhere, as `mesh_gait.test.ts`'s "a ground prop is packed away while the team moves" requires; that test's literal list of prop teams gains `hmg_team.glb` | `idle fire pinned down wreck` | the deployed tripod and the cradle |
| `prop_gun` | the team root, beside `prop`, at `trunnion` | the same | the deployed gun: elevation and the recoil key |
| `prop_box` | the team root, beside `prop` | the same | the spare box on the ground |
| `hmg_carry_gun` | the gunner's spine | `move moveFire` | the carried gun |
| `hmg_carry_tripod` | the loader's spine | `move moveFire` | the folded tripod |
| `hmg_carry_box` | the loader's right hand | `move moveFire` | the box in his hand |

Each is at scale 0 at every key outside its clips (hidden, not moved away), the way the shipped crew teams hide
walkers; gate G15 counts the result. `rig.py`'s `PART_BONE`
and `TEAM_FIGURES` are extended, never silenced. All six gear bones are listed in `mesh_gait.test.ts`'s `GEAR_BONES`.

**As built: `prop`, `prop_gun` and `prop_box` stand side by side.** A shared mount with a bone under it reads as a
man to `liveFigureRoots`, which the death stagger and the ragdoll drive, so nothing hangs under `prop`. The store
pose (`GEAR_BONE`) and the ground census read `prop_<what>` as gear with the mount.

**As built: the loader's hands.** He takes the belt 0.47 of the way along the feed-to-box line, leaning in 14 degrees,
and rests the other hand on the raised knee, 6 cm to the side. With the plan's first places a hand showed from only
3 and 5 of the 8 facings; `game-hands.shipped.test.ts` asks for 6.

### 6.2 The clips

| Clip | Pose | From | Sim |
|---|---|---|---|
| `idle` | The gun stands deployed. **Recommended:** the gunner stands braced behind it, the foot on his own left ahead, trunk leaning in a little, eyes behind the sights, hands on the grips, bore at 1.40 m; the loader kneels on the left at the box, head turning inside the existing 60 degree twist, his right hand on the belt. **Default:** the gunner kneels behind a 0.60 m bore | photos 1, 2, 5; default: photo 7 and the design row | a halted unit is an emplaced gun |
| `fire` | The same, firing: `hmg_gun_dep` recoils 8 mm along the bore once every 0.2 s (300 rounds/min is 5 a second [S]) and the gunner's shoulders take it; the loader's right hand (the gun's side of him) is on the belt. The tripod does not move | photo 1 (smoke at the muzzle, the gunner braced); photo 5 | plays on the sim's `fire` events |
| `move` | The displace: gun on the gunner's right shoulder, muzzle forward and 10 degrees up, his right hand on the barrel; folded tripod on the loader's left shoulder, feet forward and down, his left hand on a leg (photo 12), the box in his right hand; both rifles on their backs. Gunner leans +6 degrees, loader +4 (`infantry-movement`: 2 to 11 under load), with longer double support | the tripod: photo 12. The gun on the shoulder: [E], no photo (§1). 34 kg and 11 kg are sourced; one load a man follows FM 23-65's drill | 0.6 tiles/s = 1.8 m/s; short quick steps (see Gait) |
| `moveFire` | **The march carry, not a firing pose:** `move`'s walk and loads, no aim, no recoil | the at_team ruling of 22 Dec [S]: a tripod gun is not fired walking | exists because every armed walker ships one; the unit halts to fire |
| `pinned` | Both men kneel in the huddle (the 7 Oct ruling), the gunner beside the left rear leg, the loader at the box. The gun stays up, unmanned | [E] | suppression resistance 0.55 |
| `down`, `wreck` | B3's own: the living men and their rifles are hidden, the corpse twins lie beside the gun. **The gun stays standing on its tripod** | B3 as shipped [M] | no `fall`: the forward-fall programme (GH-1572) and the dropped-weapon pass (GH-2961) are not in this slice |

**Deploy and displace at game scale.** Really, a crew takes the gun off, folds the tripod and shoulders both; no
public time was found for a DShK. The sim gives 0.2 s each way and no set-up time. So the change between the carry
and the deployed gun is a **cut at the halt**, as it is on `atgm_cell` today: the scale keys flip at the first
frame of `idle` or `fire`, and the visual is complete inside the sim's 0.2 s window (the skill's pitfall: no shot
from a man still setting up). A drawn 0.2 s deploy clip would not be seen at that length; a longer one would need a
sim set-up time, which is a sim change with a balance run and is not proposed here.

**What stays unreal, said plainly:** the gun does not turn on its tripod (the whole team turns, as every crew team
does); it does not elevate against aircraft (the `fire` clip is level, although `can_target` includes air); no
reload is drawn; crew 3 is drawn as 2; in a building the team is not drawn at all.

**Gait (decided, the manager, 23 Dec): short steps at a higher cadence, at the same speed.** A man with 34 kg on
one shoulder does not stride out: `infantry-movement` gives a shorter step and about 30 % longer double support
under load. Target: **a step of 0.72 m (0.75 m at most), 150 steps a minute, so a 1.44 m stride and a 0.80 s cycle
at 1.8 m/s** [E]. The first draft's 1.8 m stride is withdrawn. Said plainly: a real crew under this load marches
nearer 106 to 120 steps a minute, which at a 0.72 m step is 1.3 to 1.4 m/s (0.43 to 0.48 tiles/s); the data's
0.6 tiles/s is the approved number and is not touched, so the cadence carries the difference and reads as a hurried
shuffle. `rl_gait` is measured by the gait pass on the exported bytes; the declared value must equal a fresh
measure, a new row pins the step at 0.75 m or less, and the clamp must not be doing the work.

**As built.** `teams.ts` sets `cadence: 2.28` for this team: a 0.757 m step at 143 a minute. The 0.75 m maximum
above cannot be had at 1.8 m/s: it needs 2.4 steps a second or more, and `mesh_gait.test.ts` holds a walk under 2 m/s
to fewer than 2.4. This is the shortest step that gate allows (G17, 0.65 to 0.775 m); no band was widened. A second
departure: each foot is down for 43 % of the cycle, so there is a short moment with neither down, not the longer double
support named above. The rig's legs cannot reach far enough for it at this speed.

**`teams.ts` row:** `hmg_team: { figures: [], hold: false, kneel: false, formation: false, stride: true, ground:
true, speedTiles: 0.6 }` plus a new step `motion/hmg-team.ts` for the grips, the loads and the recoil key. Hands
close on the grips by `twoBoneIK`, refused over `CREW_GRIP_GAP_M` (0.04 m), as `crew-fire.ts` does.

---

## 7. Gates, and how each is falsified

Each new check is watched red before it is trusted, by a one-line mutation of the build, and the falsification is
written in the commit message. Reused checks get the team's row and one mutation that turns that row red.

| # | Gate | Where | Checks | Falsified by |
|---|---|---|---|---|
| G1 | **Refit proof** | new `tools/src/hmg_team_refit.test.ts` (a) | the cut man equals the same man in the `13f667ff+militia-gear` base (regenerated, its hash pinned as a literal): every vertex, joint and UV at 0.000 mm | shift one vertex 0.01 mm in the cut: red |
| G2 | **Export census** | the same file (b) | the role meshes are exactly the base's (`boot face keffiyeh uniform weapon sling`, read from the `13f667ff+militia-gear` bytes) plus the two this plan adds (`wood`, and the tripod's gear-class mesh); no other mesh node (no bone-shape Icosphere); no face of the body samples a texel of the gun's tile, and none of the gun samples the body's | add an empty Icosphere node: red; move one gun UV into the body's third: red |
| G3 | **Joint gap**, the rigid form of the stretch gate | the same new file (c). **Not `mesh_hinge.test.ts`:** that file reads only GLBs carrying `rl_elbow_hinge`, which the elbow pass writes, and this team does not go through it (§8), so a row there would read nothing | at every joint of both men in every clip, the open gap between the two parts' rims is at most a bound. **The bound is measured first, not guessed:** step 0 reads the same measure on `militia_cell`'s own shipped clips and the bound is that file's worst joint (6 mm is a placeholder [E] until then). Not vacuous: it names the joints it read and fails on fewer than the base's. Its blind spot is stated: it reads rims, not a part bound to the wrong bone | rotate the gunner's upper arm 25 degrees more in `fire` on the exported bytes: red |
| G4 | **Arm in body** | `launcher_arms.test.ts` (`measureArmInBody`), a row a man a clip | 0 arm samples inside his own head, neck or torso, in all seven clips; not vacuous (samples over 500) | drop the elbow stand-off to 0 in `move`: red |
| G5 | **Weapon against support weapon, every clip** | the same new file (d), on at_team's gate (f) | 0 vertices of either man's rifle inside the gun, the tripod or the box, and the reverse, in **all seven clips**, the death clips included. A clip where a part is scaled out must report 0 instants for that part, by name, not a silent pass | slide the gunner's slung rifle 80 mm to his right in `move`: red |
| G6 | **Gun and tripod out of the men** | `launcher_clearance.test.ts`, MOUNTED row (`measureMountedPartInBody`) and a carried row | 0 samples of the deployed gun or tripod inside either man in `idle fire pinned`, read on the `prop` joint AND on `hmg_gun_dep` (if the measure reads `prop` alone it is extended to the named gear bones, and each row asserts over 500 samples so it cannot pass on an unread gun); 0 of the carried gun or tripod inside its carrier in `move moveFire` | move the loader's kneel slot 0.15 m toward the tripod: red |
| G7 | **Under the ground** | `mesh_gait.test.ts`: the tree-wide census, `GEAR_BONES`, the grounded sets, the packed-prop test | nothing a living man draws under y 0 in any clip; the tripod's three feet at 0 to 2 mm in `idle fire pinned down wreck`; `prop` at scale 0 in `move` and `moveFire`; no `WEAPON_UNDER`, `BONE_GEAR_UNDER` or `BACK_GEAR_UNDER` line is expected, and one appearing goes to the lead | **mutate the exported bytes AFTER the motion pass**, in a scratch copy: lower `prop`'s rest and keys 5 mm: red. (Lowering it in the build stays green, because the pass's `seatProp` re-seats the prop at `GROUND_CLEAR`; that mutation proves nothing.) Also on the exported bytes: drop the carried gun 1.5 m in `move`: red; set `prop`'s scale to 1 in `move`: red. (A muzzle-down tilt of the carried gun proves nothing: the gun rides at shoulder height and stays above ground at 40 and at 90 degrees, run 23 Dec.) |
| G8 | **The gun reads, as drawn** | new, in `hmg_team_refit.test.ts` (e), numpy on the atlas | the SHADED tone, albedo x (1 - metalness), with the metalness a literal 0.7 pinned against `surfaceTableFor('clear', true).gunmetal` by a second assertion: the `weapon`-role gun faces' area-weighted mean shaded L* 13 to 22, with L* 33 and up over 8 to 35 %; the tripod, boxes and grips are NOT on the `weapon` role; the gun 1,625 mm ± 10 | crests painted as dark as the steel: red; move the tripod's faces to the `weapon` role: red; scale the part 0.97: red |
| G9 | **Hands on the gun** | new, in `hmg_team_refit.test.ts` (f). **Not `measureCrewOnGun`:** it reads `weapon` vertices on the `prop` joint, and this gun is on `hmg_gun_dep`; it also takes the nearest vertex anywhere on the weapon | each of the gunner's hand points within a literal **0.04 m** of the nearest vertex of ITS OWN grip (the grip vertex sets come from `points.json`, on `hmg_gun_dep`), in `idle` and `fire`; his right hand within 0.04 m of the carried barrel and the loader's of the box handle and a tripod leg in `move` and `moveFire`; not vacuous (each grip set over 20 vertices) | move the motion step's `grip_r` target 0.06 m: red (the hand follows the target off the grip) |
| G10 | **Every figure armed** | `mesh_armed.test.ts` | both men carry a weapon of their own; **no `UNARMED_EXEMPT` row** for this team | delete the loader's rifle from the build: red |
| G11 | **Gait and facing** | `mesh_gait.test.ts` | declared `rl_gait` equals a fresh measure; facing per figure; `moveFire` present; the team is not in `GAIT_EXEMPT` | write a stride 5 % long into `rl_gait`: red |
| G12 | **Roster** | `mesh_roster.test.ts`, `e5_staged.test.ts` | the id has a GLB; `down`/`wreck` present; `hull.figures` 2 equals the `_death_root` count; the id is in `data/units` and not in staging | leave the JSON in both places: the half-landed pin is red |
| G13 | **The art gate** | `pnpm validate:meshes` | IoU under 0.88 against every mesh (nearest: `recoilless_team`, `atgm_cell`, `mortar_crew`, `militia_cell`); fill; texture budget; the textured-infantry set and its TypeScript twin | remove the id from `TEXTURED_INFANTRY_TYPES`: `textured-infantry.test.ts` red |
| G14 | **The part's contract** | new `tools/src/hmg_part.test.ts` | the part's triangle counts, origin and `points.json` are literals; the team's deployed and carried guns are each the part's vertices under a RIGID transform (rotation and translation only: pairwise distances equal within 0.01 mm) | change a size constant in the builder: red; **scale one copy by 1.01**: red; shear one copy: red |
| G15 | **One gun drawn** (the manager, 23 Dec) | new, in `hmg_team_refit.test.ts` (g) | at every key of every clip, exactly one gun copy and one tripod copy have an **accumulated** scale over 0.999 and the other under 1e-6: the deployed ones in `idle fire pinned down wreck`, the carried ones in `move moveFire`. **Accumulated means the product of the scales down the whole parent chain, read from the world matrix, not the bone's own key:** the carried gun hangs under the gunner's spine, whose root is at scale 0 in `down` and `wreck`, and the deployed gun under `prop`, at scale 0 in `move`, so each reads 1 on its own bone while its parent hides it, and a gate on the bone's own scale would turn correct bytes red. It reads scale, not position, so a copy moved out of sight still counts as drawn | leave the carried gun at scale 1 in `idle`: red (two drawn); hide both in `fire`: red (none drawn); move the carried copy 50 m away at scale 1: still red |
| G16 | **The gunner is braced** (the manager, 23 Dec) | new, in `hmg_team_refit.test.ts` | at every key of `idle` and `fire`: the foot on his own left at least 0.25 m ahead of the other; trunk (pelvis to neck) 8 to 25 degrees forward; eyes at least 0.15 m behind the rear sight, within 0.04 m of the line over both sights and 0.07 m of the bore sideways | feet together, head bowed, trunk upright, bent over, head pushed forward, head turned aside: each red |
| G17 | **Short quick steps** | `hmg_team_refit.test.ts` | the step in `move` and `moveFire` (half of `rl_gait.strideM`) is 0.65 to 0.775 m | the walk at the speed's own step rate: 0.81 m, red; at 3.2 steps a second: 0.55 m, red |

`IOU_LIMIT`, the fill minimum and the texture budget do not move. If the IoU against `recoilless_team` or
`atgm_cell` is over the limit, the answer is the profile (question 1's standing gunner is the lever), and the
decision goes to the lead.

---

## 8. The pipeline, in its load-bearing order

Set `RL_BLEND_SOURCE_ROOT`. Check `uptime` before each heavy step; one Blender job at a time.

0. **The joint-gap bound:** read G3's measure on the shipped `militia_cell.glb` (numpy, no render), and **commit the
   measured bound as a literal in the test before any `hmg_team` reading exists**, so it cannot be fitted to the result.
1. **The proof** (§3.2): `tools/units/hmg_team_cut.py` (numpy), G1. Two failures stop.
2. **The gun part:** `blender -b --factory-startup --python tools/units/hmg_part.py` writes `art/parts/hmg_team/*`,
   the gun and the tripod; G14. (A Blender run: after the lead's approval of these numbers.)
3. **The team, pre-motion:** `tools/units/hmg_team_build.py` (numpy and Pillow, the GH-2799 pattern) writes
   `art/meshes/hmg_team.glb` from the `13f667ff+militia-gear` men, the part twice, the tripod twice and the box, with the
   3072 x 1024 atlas. `rig.py`: `SUPPORTED_TEAMS`, `TEAM_MESH_OWNER`, `TEAM_FIGURES`, `expect_faction` "enemy",
   `PART_BONE`. **As built: `rig.py` was not touched.** `hmg_team_build.py` assembles the team without it, so the
   `rig.py` rows named here and in §6.1 do not exist.
4. `pnpm motion:meshes -- --id=hmg_team` (new `motion/hmg-team.ts`; the pass refuses a second run, so re-run from
   `--from=<rev>` or `--base=`). The falsifying mutations of G3, G7 and G15 are made on its OUTPUT.
5. `pnpm gait:meshes -- --id=hmg_team`.
6. No `hands:meshes` (`HANDS_TEAMS` is the Rifle Squad), no `elbow:meshes` (the 13 grafted teams; `militia_cell` is
   not one [M], and both men's arms hold loads), no infantry kit (Sarim has no upgrades). So no `rl_elbow_hinge`, and
   `mesh_hinge.test.ts` does not read this file.
7. `pnpm encode:meshes`, then `pnpm encode:meshes -- --check`, which must write nothing.
8. `blender -b -P tools/units/save_hmg_team_blend.py` writes `art/src/units/hmg_team.blend` (the GH-2799 pattern).
9. Gates: `git status art/meshes/`, then `pnpm validate:meshes`, then
   `npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts` and the files of §7.
10. Stills of every clip (`tools/render_clip_pose.py`), four turntable angles, a play-zoom sheet beside
    `recoilless_team`, `atgm_cell` and `militia_cell`: **after the lead's go**. Then the reviews, then one Metal
    check on an own port, headless, music off, which is also the `pnpm perf:memory` reading.
11. Portraits (`tools/render_unit_portraits.py -- --only=hmg_team`, team and lead; `tools/portrait_manifest.py`):
    after the manager's go.

**What moves in the art commit** (one commit; the id in exactly one place):

- `git mv docs/campaign/special_units/gh1382/hmg_team.json data/units/enemy/hmg_team.json`, unchanged; the staging
  README's table loses its row.
- `art/meshes/hmg_team.glb`, `assets/meshes/hmg_team.glb`, `art/src/units/hmg_team.blend`; `art/parts/hmg_team/*`.
- `packages/app/src/mesh-catalogue.ts` (`RIGGED_UNIT_MESHES`); `TEXTURED_INFANTRY_EXEMPT` and
  `TEXTURED_INFANTRY_TYPES`; `teams.ts`; `fire-points` (`rl_fire.muzzle` from `points.json`); `readability.ts`, whose
  footprint tables are regenerated by `tools/src/perf/unit-footprints.ts`, never hand-edited.
- The §5 seam of the design: registered **last** in `@lions/data`'s `units`; the `formation-template.test.ts` row
  (`support_weapon`); the `en.json` unit catalogue line; `halt_to_fire_roster.test.ts`'s literal list gains
  `hmg_team`; the versus roster-count and hash pins move once; `pnpm store:threats` regenerated; `FIGURE_TEAMS` in
  `portrait.test.ts`; the portraits.
- **Not touched:** `data/doctrines/sarim.json` (Q7: unbuyable until S5); any mission (Q10); `tuning.ts`.
- Then: `pnpm validate:data`, the six `validate_balance.py` invocations, `pnpm test:determinism` (expected unmoved:
  data only), `pnpm typecheck`, `pnpm lint`.
- **Disclosure:** the B3 body is Meshy-made, so the PR says so, and `hmg_team` joins the infantry rows of
  `art/ATTRIBUTION.md` and `docs/ASSET_PROVENANCE.md`. The gun, tripod and box are code-built and recorded as such.

---

## 9. Numbers for the lead

| Number | Design of 19 Nov | Proposed | Why |
|---|---|---|---|
| Gun | a DShK as a Meshy part, 1.6 m, 400 to 1,500 triangles, 35 credits | code-built (decided), **1,625 mm**, 34 kg class, **1,360 triangles** and a 144-triangle belt, 0 credits; this team's alone | sourced size |
| Gunner | prone or kneeling, gun at 0.6 m | **standing** at a 1.40 m bore (default: kneeling at 0.60 m) | photos 1 to 5 and 10 |
| Loader | kneeling | kneeling at the box, on the left | photo 5; left feed [S] |
| Men | 2 on B3 | 2 on B3, 1.70 m, from the militia bytes at `13f667ff+militia-gear` (decided) | the Meshy source is not on this Mac |
| Arms | not stated | both rifles on the back; no exemption | photo 1; "every figure armed" |
| On the march | weapon hidden (the crew-team habit) | **gun on the gunner's shoulder, tripod and box on the loader**; drawn twice, the idle copy hidden (decided) | the signature weapon reads while moving |
| Clips | all, with a kneel set | 7: `idle move fire moveFire pinned down wreck` | the crew-served set |
| Triangles | not stated | 11,834 as built, cap 12,500 | under `manpad_team`'s 13,052 |
| Atlas | 2K | 3072 x 1024, 16.00 MiB | under 32 MiB / 3072 px |
| Gun tone | "gunmetal, faded green-grey" | **as drawn** at metal 0.7: steel mean shaded L* 33 to 41, at most 15 % under 25; tripod, boxes and grips on dielectric roles; brass belt | reads on sand and on green |
| Meshy | 35 planned, 95 ceiling for this row | **0, hard cap 0** | |
| Gait | not stated | step 0.72 m (0.75 at most), 150 steps/min, cycle 0.80 s, at 1.8 m/s (decided) | a loaded man steps short |
| Dead crew | not stated | the gun stays standing (decided) | until GH-2961's pass |
| Effort | 7 days, ceiling 10 | about 7 to 9 days [E] | |

## 10. Open questions for the lead: one that decides the build, one that does not

**Does the gunner stand or kneel?** The manager asks the lead.

- *Recommended:* **stand**, at the tall tripod with the bore at 1.40 m, the loader kneeling at the box. Six field
  photos of a DShK on its tripod show it (1 to 5 and 10), and it is the profile that separates this team from the
  two-kneeler ATGM and recoilless teams.
- *Against it, said plainly:* it changes the lead's approved design of 19 Nov (gunner prone or kneeling, gun about
  0.6 m up) and sets aside "halt and kneel to fire" for one man. **Photo 8, the only Levant ground gun found, is on
  a LOW tripod** behind sandbags, unmanned.
- *Default if unanswered:* the approved kneeling design, at a 0.60 m bore. The same gun and the same legs serve both;
  only the leg spread and the gunner's pose differ.

**A second question, NOT blocking the build: the march speed.** The data's 0.6 tiles/s is 1.8 m/s; the
`infantry-movement` skill's loaded road march is about 1.35 m/s (0.45 tiles/s). *Default: keep the data*, with the
decided short step carrying the difference. Changing the speed is a data change that needs a balance run and the
cost-curve fit again, in its own slice.

**Decided on 23 Dec by the manager, no longer questions:** the gun is code-built at 0 credits; it is drawn twice
with the idle copy hidden (G15); it stays standing when the crew is dead; the men come from the militia bytes at
`13f667ff+militia-gear`; the march uses steps of 0.75 m or less at a higher cadence. The carrier (GH-2801) keeps its
enclosed turret and shares nothing with this slice.

## Not established here

- Whether a new team can be assembled from men cut out of shipped rigid bytes: that is the §3.2 proof.
- Whether B3's open claws reach both spade grips, and the barrel on the shoulder, inside the 0.04 m grip bound.
- Whether a rifle slung on the back clears a shouldered 1.6 m gun and a folded tripod in a walk (G5 decides).
- IoU against the crew teams, every arm count, every joint gap and the gait: nothing was built or rendered.
- Whether the 3072 x 1024 atlas is needed, or the gun's tile fits unused space in B3's 2048 x 1024 (not measured).
- The tall tripod's real size and weight, the DShK's time into action, and how a real crew carries it: no source found.
- How the trunnion divides the 1,625 mm, and every `points.json` value marked [E].
- G3's joint-gap bound (measured on `militia_cell` in step 0).
- Whether a 150 steps/min shuffle reads well on these legs; the gait pass and the stills decide.
- Other stations' Meshy spend this week.
- Whether the at_team gate-import fix (`315c2963d`) is on `dev` when this builds; it is on the at_team branch today.
- The effort.
