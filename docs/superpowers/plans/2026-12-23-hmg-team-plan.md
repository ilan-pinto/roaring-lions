# The Sarim Heavy MG Team (`hmg_team`) and the shared HMG part: plan and numbers for the lead (GH-2802, slice S3 of GH-1382)

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no browser, no Blender run, no GLB, `.blend`,
code or data change comes with this document (risk R6: the lead approves the numbers first). Written 23 Dec 2026
against `origin/dev` `586b5549c`. It follows the shape of the Spike AT Team plan
(`2026-12-22-at-team-kit-plan.md`, GH-2955) and the Militia Cell plan (`2026-12-20-militia-cell-kit-plan.md`, GH-2799).

Tags: **[M]** measured here (headless numpy reads of the shipped GLBs with
`docs/superpowers/plans/2026-12-22-infantry-figure-measure.py`, greps of `origin/dev`; nothing written to `art/` or
`assets/`), **[S]** sourced (a file, a page or a ruling named), **[E]** estimate. Domain skills opened:
`infantry-movement` and `rts-art-direction`. Sarim is a fictional force: no insignia, flag, patch, slogan, checked
headwrap or text on any part.

**Rulings that bind this plan** [S]:

- GH-1382, the lead, 19 Nov: both teams on the shipped B3 figure at 0 credits (Q4); the units land unbuyable (Q7);
  descriptive names (Q9); no mission places them (Q10). Q4 also approved "the HMG as a Meshy part at max detail"
  (35 credits planned inside 70, ceiling 200). This plan does not need that spend (§5, question 2).
- The manager, 23 Dec: **the shared HMG part is made in this slice, and the carrier (GH-2801, S2) reuses it** (§5).
- Standing: reference photos first, as links only; the lead approves art numbers before any render; kit at real
  sizes; every figure armed; nothing a living team draws under the ground; every armed walker ships `moveFire`.

---

## 0. The first question, and the plan's defaults

**The first question for the lead: does the gunner stand or kneel?** The approved design (19 Nov, §4.2 row 14) wrote
"gunner prone-to-kneel behind the gun, loader kneeling", with the gun about 0.6 m up. Every photo found of a DShK on
its tripod in the field (§1, photos 1 to 5 and 10) shows the **tall** tripod and a **standing** gunner, the bore at
his chest or shoulder. A low ground tripod exists (photos 7 and 8) but no photo found shows a militia crew firing a
DShK from one. So the plan recommends the tall tripod and a standing gunner, with the loader kneeling at the
ammunition box. That sets aside "halt and kneel to fire" for one man of this team, which is the lead's bar to move,
not mine. **Default if unanswered: the approved design's low tripod and kneeling gunner** (§6 gives both).

**Defaults** (each can be changed):

1. **Gun:** a DShKM-pattern 12.7 mm, because the staged data already names it (`dshk_tripod`) and Sarim's
   `technical` already fires a `dshk` [S, unit JSON]. Built in code at its sourced size, **0 Meshy credits** (§4, §5).
2. **Body:** two men of the shipped B3 figure (`militia_cell`), 1.70 m, cut from the shipped bytes, 0 credits (§3).
3. **Arms:** both men keep the B3 rifle (0.887 m [M]) slung across the back. No `UNARMED_EXEMPT` row.
4. **Displace:** the gun comes off the tripod. The gunner carries the gun on his right shoulder; the loader carries
   the folded tripod and the box (§6).
5. **Clips:** `idle move fire moveFire pinned down wreck`, the crew-served set (`atgm_cell`, `recoilless_team`). No
   `fall` (no B3 crew team has one) and no kneel set (§6).
6. **Atlas:** 3072 x 1024, 16.00 MiB, under the 32 MiB / 3072 px ceiling (§4).
7. **Triangles:** at most 12,500 in the file, under the heaviest shipped rigid crew team (`manpad_team`, 13,052 [M]).
8. **Meshy:** **0 planned, hard cap 0.**
9. **Reviews:** at most 4 Opus high-effort rounds; one Metal check; the lead sees pictures before it merges.
10. **Effort:** about 7 to 9 days [E] (the design's row said 7, ceiling 10 [S]; the shared part adds about 1).

---

## 1. Reference photos (links only)

All on Wikimedia Commons, under the licence named on each page (read through the Commons API on 23 Dec 2026).
Nothing is downloaded into the repo; each image was viewed as a thumbnail in scratch.

| # | View wanted | Page | Caption on the page | What the image shows (viewed) | Cover |
|---|---|---|---|---|---|
| 1 | **Firing; the gunner's stance; his own rifle** | [Ukrainian Land Forces, Yavoriv, 7 Apr 2016](https://commons.wikimedia.org/wiki/File:A_soldier_with_the_Ukrainian_Land_Forces_fires_a_Degtyaryov-Shpagin_Large-Caliber_heavy_machine_gun.jpg) (CC0) | "A soldier ... fires a Degtyaryov-Shpagin Large-Caliber Modernized (1946 pattern) heavy machine gun" | The gunner **stands**, both hands on the rear grips at shoulder height, smoke at the muzzle. Three long tubular legs, olive, one to the rear. **His rifle is slung across his back.** An ammunition box on the ground behind him. | YES |
| 2 | **A militia gunner; the belt** | [Kurdish militant, northern Iraq, 1991](https://commons.wikimedia.org/wiki/File:Kurdish_militant_with_machine_gun,_Northern_Iraq,_1991.jpg) (public domain) | "Kurdish militant with machine gun during the 1991 Iraqi uprisings" | A man in civilian clothes stands behind the gun on the tall tripod, arms out to the grips. A long belt hangs from the feed to the ground. | YES |
| 3 | **A militia crew at an emplaced gun** | [Jamiat-e Islami, Kunar, Oct 1987](https://commons.wikimedia.org/wiki/File:Jamiat_e-Islami_in_Shultan_Valley_1987_with_Dashaka.jpg) (CC BY-SA 3.0) | '"Dashaka" .50 cal. machine gun position in Shultan Valley' | Four men round the gun on the tall tripod, barrel raised. A grey-green ammunition box on the gun's side, a ring sight, one man with a rifle. | YES (posed, not firing) |
| 4 | **The gun in profile at standing height** | [Afghan Local Police, Paktika, 4 Sep 2011](https://commons.wikimedia.org/wiki/File:Afghan_Local_Policemen_monitor_a_valley_from_an_observation_post_at_Paktika_province,_Afghanistan,_Sept._4,_2011_110904-A-AR883-003.jpg) (public domain) | "Afghan Local Policemen monitor a valley from an observation post" | The whole gun side-on: finned barrel, muzzle brake, front sight, cradle, the tripod head at a standing man's waist. Two men behind it. | YES |
| 5 | **A crew of two: gunner and second man** | [Luhansk region fire training, 2017](https://commons.wikimedia.org/wiki/File:На_Луганщині_пройшли_заняття_з_вогневої_підготовки_01.jpg) (CC BY-SA 2.0) | "DShK machine gun." | The gunner at the grips; a second man at his shoulder, pointing out the target. The belt hangs from the feed. The tripod head and its three leg roots. | YES |
| 6 | **The gun's shape, clean** | [UM Cugir display, 2004](https://commons.wikimedia.org/wiki/File:Mitraliera_DShK_UM_Cugir.jpg) (CC BY-SA 3.0) | "DShK MG ... made by UM Cugir on display" | Slotted muzzle brake, finned barrel over the gas tube, ring anti-aircraft sight, belt in the feed, two wooden spade grips, the cradle on the tripod head. | YES (shape; a 12.7 x 99 export model) |
| 7 | **A low tripod** | [Fort Bragg museum plaque](https://commons.wikimedia.org/wiki/File:Russian_12.7mm_Machine_Gun_(10470398666).jpg) (CC0) | "Special Warfare Museum, Fort Bragg" | A drawing of the DShK-38 with its three legs spread nearly flat. | PARTIAL: a drawing, no people |
| 8 | **A Levant militia's ground gun** | [IDF, southern Lebanon, 26 Aug 2006](https://commons.wikimedia.org/wiki/File:Flickr_-_Israel_Defense_Forces_-_Hezbollah_Weaponry_Found_in_Lebanon_(3).jpg) (CC BY 2.0) | "found a stockpile of weaponry" | A heavy machine gun on a **low** tripod behind sandbags under trees, an ammunition box on it, a wooden grip. | PARTIAL: the caption does not name the gun, and it looks like a later 12.7 mm on its own tripod, not a DShK |
| 9 | **A pedestal mount; the box on the gun; a militia gunner** (for the carrier, §5) | [YPG fighter, Dec 2013](https://commons.wikimedia.org/wiki/File:Kurdish_YPG_Fighter_(11485990975).jpg) (CC BY 2.0) | "YPG" | The gun on a pedestal in a pickup bed, a large ammunition box on the gun's **left** side, the gunner standing behind in a headwrap. | YES |
| 10 | **The tall tripod beside a standing man** | [Peshmerga, Sep 2014](https://commons.wikimedia.org/wiki/File:Peshmerga_Kurdish_Army_(15186750329).jpg) (CC BY 2.0) | "YPG" (as uploaded) | The gun on its tripod in a truck bed; the tripod head at the standing man's waist, the bore at his chest. | YES (size) |
| 11 | **A kneeling man at a low gun** | [Ukraine 80th Brigade, DShKM-TK, May 2021](https://commons.wikimedia.org/wiki/File:UA_80th_brigade_DShKM-TK_03.jpg) (CC BY 4.0) | "training with DShKM-TK" | A man kneels over the gun on a short bipod to load it. | PARTIAL: a later bipod variant, not the tripod gun |

Manual: the US Army's FM 23-65 for the M2, a public-domain scan on Commons:
[FM 23-65, June 1991](https://commons.wikimedia.org/wiki/File:FM_23-65_Browning_Machine_Gun_Caliber_.50_HB,_M2_June_1991_(Change_2).pdf).
It is the nearest public crew drill for a 12.7 mm gun on a tripod.

**Gaps, said plainly:**

- **No photo of a crew carrying or displacing a DShK was found.** Commons search answered empty or refused from this
  station for every carry query. The displace in §6 rests on the gun's weight and on the M2 drill, not on a picture.
- No published size or weight was found for the DShKM's tall tripod. Every tripod number here is an estimate scaled
  from photo 1 against the gunner.
- No photo shows a militia crew firing a DShK from a low tripod.
- FM 23-65 was not re-read page by page here; the weights quoted from it in §2 are marked.

---

## 2. Real numbers

| Item | Real | Source |
|---|---|---|
| Gun length | **1,625 mm** | [S] Wikipedia, [DShK](https://en.wikipedia.org/wiki/DShK) infobox (secondary) |
| Barrel | 1,070 mm | [S] same |
| Gun mass | **34 kg**, gun only; 157 kg on the wheeled mount | [S] same |
| Feed | 50-round belt; the 1938 gun feeds from the left, a licensed 38/46 version from either side | [S] same |
| Rate, range | 600 rounds/min cyclic; 2,000 m effective, 2,500 m maximum | [S] same |
| A 50-round 12.7 x 108 belt | 11 kg | [S] Wikipedia, [NSV](https://en.wikipedia.org/wiki/NSV_machine_gun) infobox |
| A lighter 12.7's ground tripod | 16 kg (NSV: 25 kg gun, 41 kg on tripod) | [S] same |
| M2 for comparison | 1,654 mm, barrel 1,143 mm | [S] Wikipedia, [M2 Browning](https://en.wikipedia.org/wiki/M2_Browning) infobox |
| M2 loads by man | receiver about 60 lb, barrel about 24 lb, M3 tripod about 44 lb, each carried by one man | [E] recalled from FM 23-65, not re-read here |
| Tall tripod, bore height | about **1.40 m** | [E] photo 1, scaled on the gunner at 1.82 m in boots and helmet |
| Tall tripod, head height | about 1.10 m | [E] photo 1; photos 4 and 10 agree (a standing man's waist) |
| Tall tripod, legs and footprint | legs about 1.30 m; feet on a circle of about 0.70 m radius | [E] photo 1 |
| Tall tripod, mass | not found; 16 to 20 kg for the two lighter tripods above | not established |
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
| `art/meshes/militia_cell.glb` | 2,044,124 B; **8,046 triangles**; 38 joints; rigid, **0 vertices with a second influence**; atlas 2048 x 1024 (10.67 MiB) | [M] |
| A B3 man | **3,469 living triangles** (boot 277, face 37, keffiyeh 355, uniform 2,361, weapon 339, sling 100) **+ 554 corpse** | [M] |
| Height | 1.7006 m and 1.7014 m; rifle 0.887 m | [M] |
| Clips | `down fire idle kneel kneelIn kneelOut move moveFire pinned wreck`; nothing under the ground in any | [M] |
| Death | `down` and `wreck` hide the living man and his rifle and show the corpse twin | [S] militia plan §1 |
| The Meshy source `01a0f30b/model.glb` | **not on this Mac**: `art/meshy/militia-cell-20260930-01a0f30b/` holds `task.json` and a thumbnail only, in this worktree and the main checkout; `roaring-lions-art-backup` holds the unshipped 21 Dec body, not B3 | [M] ls, find |
| `art/src/units/militia_cell.blend` | tracked (GH-2799) | [M] ls |
| The pre-motion bytes | `git show 13f667ff:art/meshes/militia_cell.glb`, the base GH-2799 and GH-2690 graft from | [S] `mesh-units.md`, "Militia Cell base gear" |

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
| **B (recommended): cut the two men from the shipped bytes** (`13f667ff`, pre-motion) | **0** | The figure is rigid, one part to one bone, so a cut is a copy: no re-skinning and no stretch. GH-2690 and GH-2799 both graft on these bytes. The B3 men already kneel, huddle and walk through the motion pass | No new team has been built this way yet (the two precedents edit the SAME team). Open claws stay, with their named rows |
| I: the importer, if RL Old Mac holds `01a0f30b/model.glb` | 0 | the brief's written path (19 Nov, §5) | not established that the file exists anywhere; the importer adds kneeler and walker twins (three bodies a man) |
| A: a new body | 35 to 60 | a figure of its own | outside Q4; posed-body prompts failed five times this month [S, at_team plan §3.2] |

**Step 1 of the build is a proof, at 0 credits, about half a day [E].** Cut `mil0` out of the `13f667ff` bytes by his
joints into a one-man file and compare it with the same man in the source: **every vertex and every joint at 0.000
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
| A dark blob at play zoom | the men are tan; the gun is held at a mid tone (§4.3) | gate G8 |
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
| Box on the gun, with a belt stub | 50 rounds, 11 kg | 0.36 x 0.11 x 0.25 m, on the **left** | 250 | [S] side; [E] size |
| Ring sight | a ring and post on an arm | ring 0.12 m across | 90 | [E] photo 6 |
| **The shared gun, all of the above** | | | **1,640** | |
| Tall tripod | bore 1.40 m, head 1.10 m, legs 1.30 m, feet at 0.70 m radius | the same; three tube legs 45 mm across with feet, a head with the socket | 500 | [E] photo 1 |
| Low tripod (the default if question 1 is not answered) | legs spread nearly flat (photo 7) | the same legs at a wider spread: bore 0.60 m | 500 | [E] |
| Spare box on the ground by the loader | 0.36 x 0.11 x 0.25 m | the same | 60 | [E] |

Nothing is thicker, longer or boxier than its source to read better. The 45 mm legs draw about 1 px wide at
default zoom [E]; they stay 45 mm, and the long barrel and the men's postures carry the read.

### 4.2 The file

| | Shipped crew teams | Proposed `hmg_team` |
|---|---|---|
| Men, living | 3,469 a B3 man [M] | 2 x 3,469 = 6,938 |
| Corpse twins | 554 a man [M] | 1,108 |
| Gun, deployed (on the tripod) | post 633, tube 511 [M] | 1,640 |
| Gun, carried (the same part, on the gunner's shoulder, drawn in `move` and `moveFire` only) | none: the shipped teams hide the weapon on the march | 1,640 |
| Tripod, deployed and folded | - | 500 + 500 |
| Spare box | - | 60 |
| **File** | 7,709 to 13,052 [M] | **about 12,400; cap 12,500** |
| Atlas | 2048 x 1024, 10.67 MiB, every B3 team [M] | **3072 x 1024, 16.00 MiB**: the B3 atlas unchanged in the first 2048 px, the gun's 1024 x 1024 tile in the last third. Under the 32 MiB / 3072 px ceiling; the ratchet does not move |
| Material, draw calls | one baked material | one baked material; the gun is `weapon`-role geometry in the same skinned set, so no added material. `pnpm perf:census` gates it on CI |
| Joints | 38 (militia) to 63 [M] | 38 for the men + `prop` + 5 gear bones (§6.1) |

**Why the gun is drawn twice.** glTF has no parent switch, so a gun that must stand still on the ground in `fire`
and ride a walking man's shoulder in `move` is either one mesh counter-keyed against his sway (it wobbles between
keys) or two copies switched by scale keys. The shipped crew teams already switch kneelers and walkers that way. Two
copies cost 1,640 triangles and cannot wobble. Question 4 offers the cheaper way.

### 4.3 Colour: palette keys, and the gun's tone

The gun's 1024 x 1024 tile is painted in code from palette keys, with hand-rolled noise for wear (never
`mathutils.noise`). Relative luminance Y and L* are computed from `data/palette.json` [M]:

| Role | Key | Y | L* | Against sand `dust[2]` (Y 0.333) | Against green `scrub[0]` (Y 0.218) |
|---|---|---|---|---|---|
| Gun body, the base | `gunmetal[2]` #5C625F | 0.118 | 41.0 | 2.8 times darker | 1.8 times darker |
| Worn edges, fin crests, feed cover top | `gunmetal[1]` #8E9491 | 0.290 | 60.8 | 1.1 times darker | 1.3 times lighter |
| Recesses only (fin gaps, the brake's slots) | `gunmetal[3]` #363B39 | 0.042 | 24.3 | 7.9 | 5.2 |
| Tripod legs, box (faded paint, photo 1) | `olive[1]` #6E7449 | 0.163 | 47.3 | 2.0 | 1.3 |
| Dust on the feet and box lid | `dust[3]` #AC8248 | 0.252 | 57.3 | 1.3 | 1.2 lighter |
| Belt (brass) | `signal[2]` #A07218 | 0.196 | 51.4 | 1.7 | 1.1 |
| Grip wood | `mud[2]` #584535 | 0.066 | 30.8 | 5.0 | 3.3 |

- **The rule that makes it read:** the gun's area-weighted mean is **L* 38 to 46**, and **at most 15 % of its texels
  are under L* 25** [E]. Real DShKs in photos 4, 6 and 9 are near-black; this is the one place the plan departs from
  the photos, on purpose, by drawing a worn and dusty gun (photo 1's is grey, not black).
- The men are B3's tan and dust, so the gun is the dark element between two light men on sand, and the brass belt
  and worn fin crests are the light element on green. The olive tripod is the weakest read on scrub (1.3 times);
  that is accepted, because its legs are thin.
- Roughness and metal come from the runtime's per-role table (`units/unit-surface.ts`); the GLB ships base colour
  only, as every textured infantry type does. No `ROLE_PALETTE` or `LIT_GAIN` is ported.

---

## 5. The shared HMG part (S2 follows this section as written)

The manager's ruling: this slice makes the part, and the carrier reuses it. The part is **the gun**. The tripod is
the team's alone. The part is designed once for both hosts.

### 5.1 Files

| File | What |
|---|---|
| `tools/units/hmg_part.py` | the Blender builder, in code: sizes from §4.1 as named constants, each with its source |
| `art/parts/hmg/dshkm.blend`, `dshkm.glb` | the part: no skin, no animation, one material slot name, UVs into its own tile |
| `art/parts/hmg/dshkm.jpg` | the 1024 x 1024 base-colour tile (§4.3) |
| `art/parts/hmg/points.json` | the points below, in the part's frame, measured from its vertices by the builder (the `art/parts/mortar_crew/points.json` convention) |
| `art/parts/hmg_team/tripod.blend`, `tripod.glb` | the team's tripod: **not shared** |

### 5.2 Frame, origin and pivots

Real metres. **+X is the muzzle, +Y is up, +Z is the gun's right.** (In Blender the builder works Z-up and the
exporter converts, as every tool here does.)

| Point (`points.json`) | Position | Meaning |
|---|---|---|
| origin `socket` | (0, 0, 0) | the foot of the cradle's pintle pin, where it meets the host's socket. The pin runs from y 0 down to y -0.060, 40 mm across: the host sinks it in its own socket |
| `traverse_axis` | the Y axis through the origin | the host turns the whole part about it |
| `trunnion` | (0, 0.135, 0) [E] | the elevation axis, parallel to Z. `hmg_gun` and everything under it turn about it; `hmg_cradle` does not |
| `bore` | the line y = 0.195, z = 0 [E] | the barrel's axis at 0 degrees |
| `muzzle` | (1.100, 0.195, 0) | where the round leaves; the host writes it to `rl_fire.muzzle` |
| `rear` | (-0.525, 0.195, 0) | the back of the spade-grip frame; 1.100 + 0.525 = 1.625 m [S] |
| `grip_l`, `grip_r` | (-0.50, 0.195, -0.10) and (-0.50, 0.195, +0.10) [E] | the two grip centres, for a gunner's hands |
| `feed` | (-0.05, 0.215, -0.07) [E] | where the belt enters, on the left |

The 1,625 mm is sourced; how it splits about the trunnion is an estimate from photo 6 and is fixed by the builder
before either host uses it.

### 5.3 Nodes, roles and triangles

| Node | Parent | Holds | Triangles | Each host |
|---|---|---|---|---|
| `hmg_cradle` | the part's root | yoke and pintle pin | 200 | must keep |
| `hmg_gun` (origin at `trunnion`) | `hmg_cradle` | receiver, feed cover, finned barrel, gas tube, muzzle brake, front and rear sights, the grip frame and two grips | 1,100 | must keep |
| `hmg_feed` | `hmg_gun` | the box on its bracket, left side, and a belt stub into the feed | 250 | may drop |
| `hmg_ring_sight` | `hmg_gun` | the anti-aircraft ring and post | 90 | may drop |
| **Total** | | | **1,640** (1,300 with both optional nodes dropped) | |

The part's GLB carries `extras.rl_part = "hmg"` and no game role. **The host names the role:** the team merges the
nodes into its `weapon` role mesh on its own bones (§6.1); the carrier merges them into `turret_metal` under
`turret_pivot`. Same vertices, same UVs, both times.

**Not in the part:** a tripod, a pedestal, a ring mount, a gun shield, a spare box, a crew. Each host adds its own.

### 5.4 What the carrier's mount needs, and what the part gives it

| Need | Fact | So |
|---|---|---|
| Traverse | the vehicle runtime turns one node, `turret_pivot` (`extras.rl_pivot = "turret"`), in yaw only (`units/mesh-vehicle.ts`) [M] | S2 puts `turret_pivot` on the roof mount's vertical axis and the part's `socket` on that axis. All 360 degrees are the runtime's |
| Elevation | **the runtime has no elevation pivot** [M, grep `rl_pivot`] | S2 bakes `hmg_gun` at **0 degrees** (bore level). The part still elevates about `trunnion` for the team's clips and for any later runtime pivot; S2 writes no elevation of its own |
| Mount | photo 9: a pedestal with the gun on a pin | S2 models its own pedestal or hatch ring on the carrier's roof, ending in a socket 40 mm across and 60 mm deep, its top about 0.35 m over the roof [E] |
| Sweep | muzzle 1.100 m and rear 0.525 m from the axis, bore 0.195 m over the socket | S2 keeps a clear cylinder of **1.15 m radius**, from 0.10 m over the socket upward: no hatch lid, aerial, stowage or shield inside it |
| Shield | none in photos 9 and 10 | none in the part. If S2 wants one it is S2's own `turret_plate` node under `turret_pivot`: it must leave the bore a window at least 0.20 m wide and 0.22 m tall, and stay clear of `hmg_feed` (0.30 m to the left of the bore) [E] |
| Feed side | left [S] | the part's box is on the left. A carrier fed from a hull bin drops `hmg_feed` and keeps the gun |
| Texture | the carrier is one 2048 x 2048 material | S2 copies the part's tile into a free 512 x 512 rectangle of its atlas (the carrier is about 306 px a metre; the 1.6 m gun fills about 500 px) and moves the part's UVs by that one scale and offset. No re-unwrap |
| Team mark | hull only, on a carrier [S, CLAUDE.md] | the gun takes none |
| Wreck and damage | the wreck twin shares the live meshes | the gun follows `turret_pivot` in the wreck recipe like any turret part; no new mechanism |
| Budget | carrier remesh 5,000, cap 8,000 [S, the 19 Nov brief] | +1,300 to 1,640 triangles, +0 draw calls (merged into `turret_metal`) |

### 5.5 For GH-2801 (S2)

> **What S2 takes from S3:** `art/parts/hmg/dshkm.glb`, its tile `dshkm.jpg` and `points.json`, as merged with
> GH-2802. S2 grafts the part under the carrier's `turret_pivot` with the part's `socket` on the pivot's axis and
> `hmg_gun` at 0 degrees, merges it into `turret_metal`, copies the tile into its own atlas at 512 px, and reads
> `muzzle` for the carrier's fire point. S2 builds its own mount (and shield, if it wants one) to §5.4's socket and
> clear cylinder.
>
> **What S2 must not change:** the part's geometry, sizes, node names, origin, pivots, UVs or texels. It may drop
> `hmg_feed` and `hmg_ring_sight` and may add nodes of its own. Anything else it needs is a change to
> `tools/units/hmg_part.py`, re-exported for both hosts in one commit, with the team's gates re-run.
>
> **What changes in S2's own plan:** the 19 Nov brief's carrier prompt asks Meshy for "a small round cone-shaped
> turret ... with one long heavy machine gun barrel". With a shared gun the Meshy body must come **without** a gun:
> a flat roof with a hatch ring right of centre. That prompt edit costs nothing (no S2 call has been made [M, the
> ledger]) and the brief's three `hmg_team_dshk` calls (35 credits) are not made at all.
>
> **One mismatch for the lead (question 3):** the carrier's staged weapon is `kpvt_14_5`, a 14.5 mm gun, and the
> shared part is a 12.7 mm DShKM. The data is the lead's approved text and this plan does not touch it.
>
> **Order:** S3 merges first. Both slices append to `@lions/data`'s `units` and move the versus pins, and both hold
> `lock:en-json`, so S2 rebases on S3.

**S2 first, or S3 first: the cost of each.**

| | S3 builds the part first (ruled) | S3 waits for S2 |
|---|---|---|
| Blocked time | none: S2 has no plan, branch or call yet [M] | S3 waits for a vehicle slice of about 5 days plus its Meshy rounds |
| Meshy | 0 for the gun; S2's body prompt loses its turret | 35 planned, 60 worst case, for a gun fused into one object that the team must then cut apart |
| Fit | pivots and node names decided once, here | the team inherits whatever the carrier's graft needed |
| Risk | the carrier may want a change to the part: one builder edit, both hosts re-exported | two gun models if the team cannot use the carrier's |

---

## 6. Clips, poses, deploy and displace

### 6.1 Bones

The men keep B3's 19 joints each. Added, all rigid, one part to one bone, authored as a Python table:

| Bone | Parent | Drawn in | Holds |
|---|---|---|---|
| `prop` | the team root, never keyed | `idle fire pinned down wreck` | the deployed tripod and `hmg_cradle` |
| `hmg_gun_dep` | `prop`, at `trunnion` | the same | the deployed gun: elevation and the recoil key |
| `hmg_box` | `prop` | the same | the spare box on the ground |
| `hmg_gun_carry` | the gunner's spine | `move moveFire` | the carried gun |
| `hmg_tripod_carry` | the loader's spine | `move moveFire` | the folded tripod |
| `hmg_box_carry` | the loader's right hand | `move moveFire` | the box in his hand |

Each is scale-keyed to 0 outside its clips, the way the shipped crew teams hide walkers. `rig.py`'s `PART_BONE`
and `TEAM_FIGURES` are extended, never silenced. All six gear bones are listed in `mesh_gait.test.ts`'s `GEAR_BONES`.

### 6.2 The clips

| Clip | Pose | From | Sim |
|---|---|---|---|
| `idle` | The gun stands deployed. **Recommended:** the gunner stands behind it, hands on the grips, bore at 1.40 m; the loader kneels on the left at the box, head turning inside the existing 60 degree twist. **Default:** the gunner kneels behind a 0.60 m bore | photos 1, 2, 5; default: photo 7 and the design row | a halted unit is an emplaced gun |
| `fire` | The same, firing: `hmg_gun_dep` recoils 8 mm along the bore once every 0.2 s (300 rounds/min is 5 a second [S]) and the gunner's shoulders take it; the loader's left hand is at the belt. The tripod does not move | photo 1 (smoke at the muzzle, the gunner braced); photo 5 | plays on the sim's `fire` events |
| `move` | The displace: gun on the gunner's right shoulder, muzzle forward and 10 degrees up, his right hand on the barrel; folded tripod on the loader's left shoulder, the box in his right hand; both rifles on their backs. Gunner leans +6 degrees, loader +4 (`infantry-movement`: 2 to 11 under load), with longer double support | [E]: no photo (§1). 34 kg and 11 kg are sourced; one load a man follows FM 23-65's drill | 0.6 tiles/s = 1.8 m/s, a loaded walk (walk band, under 2 m/s) |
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

**Gait.** `rl_gait` is measured by the gait pass on the exported bytes. Target [E]: a 1.0 s cycle and a 1.8 m
stride at 1.8 m/s. The declared value must equal a fresh measure, and the clamp must not be doing the work.

**`teams.ts` row:** `hmg_team: { figures: [], hold: false, kneel: false, formation: false, stride: true, ground:
true, speedTiles: 0.6 }` plus a new step `motion/hmg-team.ts` for the grips, the loads and the recoil key. Hands
close on the grips by `twoBoneIK`, refused over `CREW_GRIP_GAP_M` (0.04 m), as `crew-fire.ts` does.

---

## 7. Gates, and how each is falsified

Each new check is watched red before it is trusted, by a one-line mutation of the build, and the falsification is
written in the commit message. Reused checks get the team's row and one mutation that turns that row red.

| # | Gate | Where | Checks | Falsified by |
|---|---|---|---|---|
| G1 | **Refit proof** | new `tools/src/hmg_team_refit.test.ts` (a) | the cut man equals his source: every vertex, joint and UV at 0.000 mm on the shipped bytes | shift one vertex 0.01 mm in the cut: red |
| G2 | **Export census** | the same file (b) | the role meshes are exactly `boot face keffiyeh uniform weapon sling`; no other mesh node (no bone-shape Icosphere); no face of the body samples a texel of the gun's tile, and none of the gun samples the body's | add an empty Icosphere node: red; move one gun UV into the body's third: red |
| G3 | **Joint gap**, the rigid form of the stretch gate | the same file (c), with `mesh_hinge.test.ts`'s row for the team | at every joint of both men in every clip, the open gap between the two parts' rims is at most 6 mm [E], and the gunner's shoulders and elbows are included by name. Its blind spot is stated: it reads rims, not a part bound to the wrong bone | rotate the gunner's upper arm 25 degrees more in `fire`: red |
| G4 | **Arm in body** | `launcher_arms.test.ts` (`measureArmInBody`), a row a man a clip | 0 arm samples inside his own head, neck or torso, in all seven clips; not vacuous (samples over 500) | drop the elbow stand-off to 0 in `move`: red |
| G5 | **Weapon against support weapon, every clip** | the same new file (d), on at_team's gate (f) | 0 vertices of either man's rifle inside the gun, the tripod or the box, and the reverse, in **all seven clips**, the death clips included. A clip where a part is scaled out must report 0 instants for that part, by name, not a silent pass | slide the gunner's slung rifle 80 mm to his right in `move`: red |
| G6 | **Gun and tripod out of the men** | `launcher_clearance.test.ts`, MOUNTED row (`measureMountedPartInBody`) and a carried row | 0 samples of the deployed gun or tripod inside either man in `idle fire pinned`; 0 of the carried gun or tripod inside its carrier in `move moveFire` | move the loader's kneel slot 0.15 m toward the tripod: red |
| G7 | **Under the ground** | `mesh_gait.test.ts`: the tree-wide census, `GEAR_BONES`, the grounded sets | nothing a living man draws under y 0 in any clip; the tripod's three feet at 0 to 2 mm in `idle fire pinned down wreck`; no `WEAPON_UNDER`, `BONE_GEAR_UNDER` or `BACK_GEAR_UNDER` line is expected, and one appearing goes to the lead | lower `prop` 5 mm: red; rotate the carried gun's muzzle 40 degrees down in `move`: red |
| G8 | **The gun reads** | new, in `hmg_team_refit.test.ts` (e), numpy on the atlas | the gun's texels: area-weighted mean L* 38 to 46, at most 15 % under L* 25; the gun 1,625 mm ± 10 | repaint the base `gunmetal[3]`: red; scale the part 0.97: red |
| G9 | **Hands on the gun** | `crew_on_gun.test.ts`, `mesh_hand_holds.test.ts` | each of the gunner's hands within 0.04 m of its grip point in `idle` and `fire`; his right hand on the barrel and the loader's on the box handle in `move` | move `grip_r` 0.06 m in `points.json`: red |
| G10 | **Every figure armed** | `mesh_armed.test.ts` | both men carry a weapon of their own; **no `UNARMED_EXEMPT` row** for this team | delete the loader's rifle from the build: red |
| G11 | **Gait and facing** | `mesh_gait.test.ts` | declared `rl_gait` equals a fresh measure; facing per figure; `moveFire` present; the team is not in `GAIT_EXEMPT` | write a stride 5 % long into `rl_gait`: red |
| G12 | **Roster** | `mesh_roster.test.ts`, `e5_staged.test.ts` | the id has a GLB; `down`/`wreck` present; `hull.figures` 2 equals the `_death_root` count; the id is in `data/units` and not in staging | leave the JSON in both places: the half-landed pin is red |
| G13 | **The art gate** | `pnpm validate:meshes` | IoU under 0.88 against every mesh (nearest: `recoilless_team`, `atgm_cell`, `mortar_crew`, `militia_cell`); fill; texture budget; the textured-infantry set and its TypeScript twin | remove the id from `TEXTURED_INFANTRY_TYPES`: `textured-infantry.test.ts` red |
| G14 | **The shared part's contract** | new `tools/src/hmg_part.test.ts` | the part's node names, origin, `points.json` and triangle counts are literals; the team's deployed and carried guns are the part's vertices under a rigid transform | rename `hmg_gun` in the builder: red; this is the test S2 inherits |

`IOU_LIMIT`, the fill minimum and the texture budget do not move. If the IoU against `recoilless_team` or
`atgm_cell` is over the limit, the answer is the profile (question 1's standing gunner is the lever), and the
decision goes to the lead.

---

## 8. The pipeline, in its load-bearing order

Set `RL_BLEND_SOURCE_ROOT`. Check `uptime` before each heavy step; one Blender job at a time.

1. **The proof** (§3.2): `tools/units/hmg_team_cut.py` (numpy), G1. Two failures stop.
2. **The shared part:** `blender -b --factory-startup --python tools/units/hmg_part.py` writes `art/parts/hmg/*`; then
   the tripod; G14.
3. **The team, pre-motion:** `tools/units/hmg_team_build.py` (numpy and Pillow, the GH-2799 pattern) writes
   `art/meshes/hmg_team.glb` from the `13f667ff` men, the part twice, the tripod twice and the box, with the
   3072 x 1024 atlas. `rig.py`: `SUPPORTED_TEAMS`, `TEAM_MESH_OWNER`, `TEAM_FIGURES`, `expect_faction` "enemy",
   `PART_BONE`.
4. `pnpm motion:meshes -- --id=hmg_team` (new `motion/hmg-team.ts`; the pass refuses a second run, so re-run from
   `--from=<rev>` or `--base=`).
5. `pnpm gait:meshes -- --id=hmg_team`.
6. No `hands:meshes` (`HANDS_TEAMS` is the Rifle Squad), no `elbow:meshes` (the 13 grafted teams), no infantry kit
   (Sarim has no upgrades).
7. `pnpm encode:meshes`, then `pnpm encode:meshes -- --check`, which must write nothing.
8. `blender -b -P tools/units/save_hmg_team_blend.py` writes `art/src/units/hmg_team.blend` (the GH-2799 pattern).
9. Gates: `git status art/meshes/`, then `pnpm validate:meshes`, then
   `npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts` and the files of §7.
10. Stills of every clip (`tools/render_clip_pose.py`), four turntable angles, a play-zoom sheet beside
    `recoilless_team`, `atgm_cell` and `militia_cell`: **after the lead's go**. Then the reviews, then one Metal
    check on an own port, headless, music off.
11. Portraits (`tools/render_unit_portraits.py -- --only=hmg_team`, team and lead; `tools/portrait_manifest.py`):
    after the manager's go.

**What moves in the art commit** (one commit; the id in exactly one place):

- `git mv docs/campaign/special_units/gh1382/hmg_team.json data/units/enemy/hmg_team.json`, unchanged; the staging
  README's table loses its row.
- `art/meshes/hmg_team.glb`, `assets/meshes/hmg_team.glb`, `art/src/units/hmg_team.blend`; `art/parts/hmg/*`;
  `art/parts/hmg_team/tripod.*`.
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
| Gun | a DShK as a Meshy part, 1.6 m, 400 to 1,500 triangles, 35 credits | code-built, **1,625 mm**, 34 kg class, **1,640 triangles**, 0 credits | sourced size; separate pivots for two hosts |
| Gunner | prone or kneeling, gun at 0.6 m | **standing** at a 1.40 m bore (default: kneeling at 0.60 m) | photos 1 to 5 and 10 |
| Loader | kneeling | kneeling at the box, on the left | photo 5; left feed [S] |
| Men | 2 on B3 | 2 on B3, 1.70 m, from the shipped bytes | the Meshy source is not on this Mac |
| Arms | not stated | both rifles on the back; no exemption | photo 1; "every figure armed" |
| On the march | weapon hidden (the crew-team habit) | **gun on the gunner's shoulder, tripod and box on the loader** | the signature weapon reads while moving |
| Clips | all, with a kneel set | 7: `idle move fire moveFire pinned down wreck` | the crew-served set |
| Triangles | not stated | about 12,400, cap 12,500 | under `manpad_team`'s 13,052 |
| Atlas | 2K | 3072 x 1024, 16.00 MiB | under 32 MiB / 3072 px |
| Gun tone | "gunmetal, faded green-grey" | mean L* 38 to 46, at most 15 % under L* 25; brass belt | reads on sand and on green |
| Meshy | 35 planned, 95 ceiling for this row | **0, hard cap 0** | |
| Effort | 7 days, ceiling 10 | about 7 to 9 days [E] | |

## 10. Open questions for the lead

1. **Standing or kneeling gunner?** *Recommended:* standing at the tall tripod, as every field photo shows, with the
   loader kneeling; it is also the profile that separates this team from the two-kneeler ATGM and recoilless teams.
   *Default if unanswered:* the approved design's kneeling gunner at a 0.60 m bore.
2. **The gun: code-built at 0 credits, or the Meshy part Q4 approved (35 planned)?** *Recommended and default:*
   code-built. It is exact to the sourced length, comes apart on the pivots both hosts need, and cannot arrive fused
   or baked with light. The Meshy part stays approved and unspent, as the fallback if the close-up fails review.
3. **The carrier's gun is `kpvt_14_5` in the data and a 12.7 mm DShKM in the shared part.** *Recommended and
   default:* keep the data as approved and accept the shared gun on the carrier; at play zoom the two are one long
   finned barrel [E]. The alternative is a second, longer barrel for S2, which the manager's ruling is meant to avoid.
4. **Draw the gun twice (deployed and carried, +1,640 triangles), or once?** *Recommended and default:* twice: no
   wobble on the tripod, and the gun is seen on the march. Once saves the triangles and hides the gun while moving,
   as `atgm_cell` does.
5. **Does the gun stay standing when the crew is dead?** *Recommended and default:* yes, upright on its tripod
   beside the corpse twins, until GH-2961's pass decides how weapons rest.
6. **The body source.** *Recommended and default:* cut from the shipped bytes after the exact proof (§3.2). If RL
   Old Mac turns out to hold the B3 `model.glb`, the importer route is available instead.

## Not established here

- Whether a new team can be assembled from men cut out of shipped rigid bytes: that is the §3.2 proof.
- Whether B3's open claws reach both spade grips, and the barrel on the shoulder, inside the 0.04 m grip bound.
- Whether a rifle slung on the back clears a shouldered 1.6 m gun and a folded tripod in a walk (G5 decides).
- IoU against the crew teams, every arm count, every joint gap and the gait: nothing was built or rendered.
- Whether the 3072 x 1024 atlas is needed, or the gun's tile fits unused space in B3's 2048 x 1024 (not measured).
- The tall tripod's real size and weight, the DShK's time into action, and how a real crew carries it: no source found.
- How the trunnion divides the 1,625 mm, and every `points.json` value marked [E].
- Whether RL Old Mac holds the B3 Meshy model. Other stations' Meshy spend this week.
- Whether the at_team gate-import fix (`315c2963d`) is on `dev` when this builds; it is on the at_team branch today.
- The effort.
