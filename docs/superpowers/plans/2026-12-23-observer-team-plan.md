# The Sarim Observer Team (`observer_team`): plan and numbers for the lead (GH-2803, slice S4 of GH-1382)

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no browser, no Blender run, no GLB, `.blend`,
code or data change comes with this document (risk R6: the lead approves the numbers first). Written 23 Dec 2026
against `origin/dev` `586b5549c`. It follows the shape of its sibling, the Heavy MG Team plan
(`2026-12-23-hmg-team-plan.md`, GH-2802, branch `claude/gh2802-hmg-team-plan` at `19adbe8c9`), and binds that plan's
review fixes from the start.

Tags: **[M]** measured here (headless numpy and Pillow reads of the shipped GLBs with
`docs/superpowers/plans/2026-12-22-infantry-figure-measure.py` and scratch probes, greps of `origin/dev`; nothing
written to `art/` or `assets/`), **[S]** sourced (a file, a page or a ruling named), **[E]** estimate. Domain skills
opened: `infantry-movement` and `rts-art-direction`. Sarim is a fictional force: no insignia, flag, patch, slogan,
checked headwrap or text on any part.

---

## 0. Step 0: what the lead's 19 Nov brief rules for this team

Two comments by the lead's account on GH-1382 bind this slice: the rulings (2026-11-19T07:54Z) and the art brief
for slices S2 to S4 (2026-11-19T08:13Z). The lines that touch `observer_team`, quoted:

**The rulings (07:54Z):**

- "**Q6, Q9, Q10:** the spec's defaults: one camp line, the descriptive names, no mission placement."
- "**Fairness (Q7).** The units and art land first, unbuyable. The menu edit waits for the GH-1381 probe ruling"
- "**Art (Q4), approved numbers.** 70 credits planned, a 200 ceiling, and 25–35 Blender hours." / "Both teams on
  the shipped B3 figure, at 0 credits." / "2K textures." / "The infantry gets the Opus high-effort review before
  merge." / "AI-generated art is disclosed in each PR, and Meshy assets get an `art/ATTRIBUTION.md` entry."
- "**Q8:** the nine new entries are appended after the six shipped ones."

**The brief (08:13Z):**

- §1: '**"B3 figure" = the `militia_cell` remesh** `art/meshy/militia-cell-*-01a0f30b/model.glb`, 1.70 m, tan bake
  (`SOURCES` in `tools/units/import_meshy_crew_team.py`; `sarim_rifles` and `manpad_team` already reuse it).'
- §2, the credit table: "`hmg_team` body, `observer_team` body | none (B3 figure) | 0 | 0".
- §5: "The order (CLAUDE.md, "Mesh units") is: part GLB → `tools/units/import_meshy_crew_team.py` →
  `pnpm motion:meshes` → `pnpm gait:meshes` → `pnpm encode:meshes`. **`pnpm hands:meshes` is NOT needed**"
- §5.2: "`HAND_PARTS` (`hmg_team`: `("dshk_part",)`; `observer_team`: `("sarim_rifle",)`)", "`ADD_KEFFIYEH` (true, as
  for `militia_cell`)", and the figures: "**observer: one man kneels with `kit.binoculars`; the second carries the
  whip antenna (one `kit.tube`, about 1.2 m) as the silhouette cue.**"
- §5.3: "**Clips needed:** `idle`, `move`, `fire`, `moveFire` (every armed walker, `mesh_gait.test.ts`),
  `down`/`wreck` (`mesh_roster.test.ts`), `pinned`, and the kneel set." and "Do not add to `GAIT_EXEMPT`."
- §5.5: register `TEXTURED_INFANTRY_EXEMPT` and `TEXTURED_INFANTRY_TYPES`, and `RIGGED_UNIT_MESHES`.
- §6: the JSON moves "in the same commit as the GLB"; "Register it LAST"; the `formation-template.test.ts` row,
  "observer `recon`"; portraits "Renders need the lead's go"; "do NOT edit `data/doctrines/sarim.json`".
- §7: "silhouette IoU < 0.88 against every mesh: ... the observer against `sniper_team`/`manpad_team`".
- §8: the Opus high-effort review "reviews `hmg_team` and `observer_team` ONLY".

**Where the issue text (GH-2803) and the brief differ. The brief wins each time.**

| # | GH-2803 says | The brief says | This plan |
|---|---|---|---|
| 1 | "the silhouette check tells it from the HMG team and sarim_rifles" | the observer against `sniper_team` and `manpad_team`, and under 0.88 against every mesh | the brief's two are the named neighbours; the gate reads every mesh, so the issue's two are covered, with `atgm_cell`, `mortar_crew`, `militia_cell` and `recon_zikit` (§4.3) |
| 2 | "recon kit that reads at play zoom (optics, radio)" | binoculars on the kneeling man; a whip antenna of about 1.2 m on the second man, "as the silhouette cue". No radio body is named, and no scope | binoculars and a 1.20 m whip, as ruled. The whip stands on a radio set on his back (the design row's "on the second man's pack" [S, design §4.2 row 15]), because an antenna needs something to stand on |
| 3 | (silent) | no tripod spotting scope in the figure line, although the approved design row lists one | **no scope.** It stays a named lever if the silhouette gate needs it, and using it goes to the lead (§7) |
| 4 | "The infantry pipeline in its load-bearing order" | part → importer → motion → gait → encode; "`hands:meshes` is NOT needed" | no hands pass. The importer cannot run: the Meshy `model.glb` is not on this Mac [M], so the men are cut from committed bytes (§3.2). That is the one place this plan leaves the brief's written path, and it was bound for this slice before planning |
| 5 | "every figure armed" | both men carry the `sarim_rifle` part | both keep the B3 rifle, 0.887 m [M]. No `UNARMED_EXEMPT` row. The JSON's weapon id `carbines` is this rifle; no new weapon part |
| 6 | (no clip list) | ten clips: `idle move fire moveFire down wreck pinned` and the kneel set | the ten, the set `militia_cell` ships [M]. No `fall` |
| 7 | "the section 5 seam", "portraits" | the same, and renders need the lead's go | as the brief |

**Bound for this slice before planning** (the HMG plan's review rounds; not questions): 0 Meshy credits; the men come
from the shipped Sarim figure's committed bytes at a named base; the drawn tone is gated, not the atlas tone; a gate
reads what the kit's faces actually draw; every gate is watched red; weapon checks run in every clip.

**Standing** [S]: reference photos first, as links only; the lead approves art numbers before any render; kit at
real sizes ("robots" is his word for boxy kit); every figure armed; halt and kneel to fire; the kneeling huddle when
pinned (7 Oct); nothing a living team draws under the ground; every armed walker ships `moveFire`.

---

## 1. The plan's defaults

1. **Men:** two of the shipped B3 figure, 1.70 m, cut from the militia bytes at `13f667ff+militia-gear`, 0 credits.
   `obs_spot` is the observer, `obs_radio` the radio man.
2. **Optic:** one pair of binoculars, 7x50 class, code-built, on the observer. At his eyes in `idle`; on his chest in
   every other clip.
3. **Radio:** a manpack set on the radio man's back with a 1.20 m whip. Code-built.
4. **Arms:** both men keep the B3 rifle. The observer's hangs on his chest while he observes; the radio man's is in
   his hands.
5. **Posture:** both men kneel whenever the team is halted, because the sim kneels every stopped armed foot man
   (§6.2). The observer keeps his glasses up; the radio man aims his rifle (question 1).
6. **Clips:** the ten of `militia_cell`.
7. **Atlas:** 2560 x 1024, 13.33 MiB, under the 32 MiB / 3072 px ceiling. **Q4 approved "2K textures"; this is
   wider than 2K, and so is GH-2802's 3072 px.** It is on the card for the lead (§9, §10).
8. **Triangles:** about 8,654; cap 9,000.
9. **Meshy:** **0 planned, hard cap 0.**
10. **Reviews:** the Opus high-effort infantry review; one Metal check; the lead sees pictures before it merges.
11. **Effort:** about 5 to 7 days [E] (the design's row said 6, ceiling 9 [S]).

---

## 2. Reference photos (links only)

All on Wikimedia Commons, under the licence named on each page (read through the Commons API on 23 Dec 2026).
Nothing is downloaded into the repo. **Every photo in this table was viewed** as an 800 px thumbnail in scratch.
Commons search was refusing requests ("too busy"), so the set was drawn from three category listings, not a search.

| # | View wanted | Page | Licence | What the image shows (viewed) | Cover |
|---|---|---|---|---|---|
| 1 | **The two-man team: one observes, one talks** | [81 mm mortar observers, Luxembourg, 25 Jan 1945](https://commons.wikimedia.org/wiki/File:111-SC-330445_-_How_81mm_mortar_observers_work,_is_demonstrated_by_SSGT_Glenn_K._Keller,_left,_and_PFC_Virgil_Williams,_using_binoculars_and_phone,_near_Oberwampach,_Luxembourg._Both_Men_are_with_the_90th_Infantry_Division.jpg) | public domain | One man **kneels** with binoculars at his eyes in both hands, elbows out, his rifle stood beside him. The second **stands** about 2 m behind him with a handset at his ear and a field phone at his hip (a phone on a wire, not a radio set on his back). | YES: the team, and the second man stands. Not a radio |
| 2 | **Binoculars at the eyes; their size on a man** | [Afghan soldier, Sperwan, Apr 2012](https://commons.wikimedia.org/wiki/File:120401-A-1234G-016_An_Afghan_Soldier_scans_the_horizon_for_enemy_forces_during_operations_in_Sperwan,_Panjwayi_District,_Apr._01,_2012.jpg) | CC BY-SA 2.0 | Black rubber-armoured binoculars held to the eyes, the two objectives ahead of the brow, one hand on each barrel, the upper arm level. Dry tan ground. | YES |
| 3 | **Binoculars, close** | [2CR forward observer, Finland, 7 May 2022](https://commons.wikimedia.org/wiki/File:2CR_Forward_Observer_Calls_for_fire_during_Exercise_Arrow_22_(7182230).jpg) | public domain | Large black binoculars in both hands, each objective housing about as wide as the palm that holds it, lens caps hanging, a neck strap. | YES for shape and size |
| 4 | **An observation post on a rise** | [Forward observation post, Rovajärvi, 17 May 2024](https://commons.wikimedia.org/wiki/File:Forward_Observation_Post_(8421322).jpg) | public domain | A man stands, one foot up on a rock, binoculars at his eyes, elbows wide; a second man beside him looks the same way. | YES (standing, not kneeling) |
| 5 | **A radio man on one knee, rifle in hand** | [82nd Airborne radio operator, Honduras, 19 Mar 1988](https://commons.wikimedia.org/wiki/File:An_82nd_Airborne_Division_radio_operator_holding_an_M16A2_rifle_kneels_near_an_M998_high_mobility_multi-purpose_wheeled_vehicle_during_Operation_GOLDEN_PHEASANT_-_DPLA_-_48e81e06cae6d5713c2b610023bb1d24.jpeg) | public domain | He kneels on his right knee, rifle level across the raised thigh in his left hand, handset at his ear in his right. The set rides high in a pack; **a thin whip leans from behind his right shoulder to well above his helmet.** | YES: the radio man's `idle` |
| 6 | **A whip against a kneeling man; rifle on the back** | [Colombian Marine with a field radio, 29 Jun 1985](https://commons.wikimedia.org/wiki/File:A_Colombian_Marine_armed_with_an_M14_rifle_communicates_with_a_field_radio_during_the_joint_US_and_Colombian_counterinsurgency_Exercise_FUERZAS_UNITAS_%2785_DF-ST-86-11946.jpg) | public domain | He kneels with the handset; the set stands on the ground beside him with a **long black whip rising past the top of the frame**; his rifle is slung on his back, muzzle up. | YES for the whip's height and thinness |
| 7 | **The set on the back, on the move** | [82nd Airborne, Grenada, 31 Oct 1983](https://commons.wikimedia.org/wiki/File:Members_of_the_82nd_Airborne_Division_walk_up_a_dirt_road_during_Operation_URGENT_FURY._The_soldier_on_the_left_is_equipped_with_a_field_radio_and_the_soldier_on_the_right_is_armed_-_DPLA_-_78fecd0887a25cabed77e0dbb8f38894.jpeg) | public domain | Seen from behind: the set sits high between the shoulder blades, its top at the nape, about as wide as the back. He walks upright with a handset in his hand. | YES (a walk, not a run) |
| 8 | **A Soviet-pattern manpack set, clean** | [R-159, 2014](https://commons.wikimedia.org/wiki/File:%D0%A0%D0%B0%D0%B4%D0%B8%D0%BE%D1%81%D1%82%D0%B0%D0%BD%D1%86%D0%B8%D1%8F_%D0%A0-159.JPG) | CC0 | A tall ribbed steel case in worn ochre-olive paint, scratched to bare metal at the edges; a bright metal antenna socket at one top corner with a black whip in it; a handset on a cord. | YES for the case, its paint and the wear |
| 9 | **A Western manpack set, clean** | [PRC-77 at Latrun, 2006](https://commons.wikimedia.org/wiki/File:PRC-latrun-exhibition-1.jpg) | CC BY 2.5 | A dark grey-green case with a battery box under it, knobs on top, a flexible gooseneck base and a jointed black whip, a handset. | YES for the antenna base |
| 10 | **A radio man in contact** | [Rangers, Vietnam, about 1969](https://commons.wikimedia.org/wiki/File:Rangervietnam1969.jpg) | public domain | One man fires his rifle; beside him the radio man is low with the handset at his mouth, the set on his back. | PARTIAL: both prone, in jungle |

**Gaps, said plainly:**

- **No photo of an irregular or militia observer team was found.** All ten are regular armies. The kit choice (a
  Soviet-pattern set, plain binoculars) rests on Sarim's shipped equipment family, not on a picture.
- No photo shows a man running with a manpack set and a rifle. Photo 7 is a walk.
- No photo shows the binoculars lowered and the rifle taken up; that change is drawn from the shipped Spike spotter.
- Commons search was down, so nothing here was chosen from a full search of the subject.

---

## 3. Real numbers

| Item | Real | Source |
|---|---|---|
| Manpack set, Soviet pattern (R-159) | **305 x 180 x 410 mm; 14.5 kg** working set | [S] Russian Wikipedia, [Р-159](https://ru.wikipedia.org/wiki/Р-159) (secondary) |
| Its antennas | a flexible whip of **1.5 m**; a sectional whip of 2.7 m | [S] same |
| Manpack set, Western (AN/PRC-77) | **6.2 kg** (13.75 lb) | [S] Wikipedia, [AN/PRC-77](https://en.wikipedia.org/wiki/AN/PRC-77_Portable_Transceiver) |
| Its antennas | a 3 ft (**0.91 m**) whip on a gooseneck base; a 10 ft (3.05 m) whip | [S] same |
| The brief's whip | "about 1.2 m" | [S] the brief, §5.2. Between the two real short whips |
| Whip thickness | about 16 mm at the base, 8 mm at the tip | [E] photos 8 and 9. The shipped `recon_zikit` whip is 24 mm thick and 0.89 m long [M] |
| Binoculars, 7x50 class | 50 mm objectives by the designation. Body about 0.18 m long, 0.19 m wide, 0.07 m deep; each objective housing about 62 mm across | [S] the designation; **every size is [E]**, scaled from photo 3 against the hand. No published size was fetched |
| The shipped Spike spotter's binoculars | 0.13 m long, barrel radius 0.034 m | [S] `tools/src/meshes/motion/spotter.ts` |
| `kit.binoculars`, the part the brief names | **one box**, 0.16 x 0.24 x 0.12 m, 12 triangles, role `metal` | [M] `tools/units/kit.py:1254`; on `manpad_team`'s spotter |
| Loaded movement | 2 to 11 degrees more forward lean, about 30 % longer double support; road march about 1.35 m/s | [S] `infantry-movement` |

**The game's numbers** [S, `docs/campaign/special_units/gh1382/observer_team.json`]: crew 2, `figures: 2`; speed 0.8
tiles/s, which is 2.4 m/s (1 tile = 3 m); sight 14 tiles, signature 0.35; `mark_target` and `garrison`; one weapon,
`carbines`, range 6 tiles, 160 rounds/min; `wounds`. The unit halts to fire like every armed foot unit, 0.2 s down
and 0.2 s up [S, HMG plan §2].

---

## 4. The body: two men of the shipped B3 figure

### 4.1 What exists (measured here)

| Fact | Value | Tag |
|---|---|---|
| `art/meshes/militia_cell.glb`, as shipped | 2,044,124 B raw, 1,265,892 B encoded; **8,046 triangles**; **38 joints (19 a man)**; rigid, 0 vertices with a second influence; atlas 2048 x 1024 (10.67 MiB); one material, `TEXCOORD_0` only | [M] |
| A B3 man, as shipped | **3,469 living triangles** (boot 277, face 37, keffiyeh 355, uniform 2,361, weapon 339, **sling 100**) + 554 corpse | [M] |
| Height; rifle | 1.7006 m and 1.7014 m; 0.887 m | [M] |
| Clips | `down fire idle kneel kneelIn kneelOut move moveFire pinned wreck` | [M] |
| Declared gait | stride 1.927 m, cycle 0.667 s: 2.89 m/s, a 0.96 m step at 180 steps a minute | [M] `rl_gait` |
| Base tag | `rl_motion.base` is `13f667ff+militia-gear` | [M] the file's own extras |
| `git show 13f667ff:art/meshes/militia_cell.glb` | 1,299,836 B; **7,846 triangles; 32 joints (16 a man); no sling mesh**; 6 clips (`down fire idle move moveFire wreck`); 3,369 living + 554 corpse a man | [M] |
| The three joints a man that the shipped file adds | `foot_L`, `foot_R` and `weapon` (parent: the spine), appended after the 32. The **sling is bound to the `weapon` joint** and moves with the rifle | [M] joint list and bindings |
| **The base this plan cuts from** | the gear pass's pre-motion output, `13f667ff+militia-gear`: `python3 tools/units/militia_cell_gear.py` writes it from `13f667ff` (it carries the sling, 100 triangles a man, and the painted carrier); the motion pass takes it as `--base=13f667ff+militia-gear`. Its counts (expected 8,046 triangles, 32 joints) are read at build | [S] `mesh-units.md`, "Militia Cell base gear"; [M] the two files either side of it |
| The Meshy source `01a0f30b/model.glb` | **not on this Mac**: the folder holds `task.json` and a thumbnail only, in this worktree and the main checkout | [M] ls |
| Atlas free space | 72.9 % of the 2048 x 1024 atlas is sampled by a triangle; **the largest empty square is 64 px**, and no empty 128 px square exists | [M] a conservative raster of every UV triangle at half resolution |
| Tones of the shipped figure | uniform L* 57.6, keffiyeh 64.7, face 65.8, sling 42.8, boot 24.9; rifle atlas L* 29.8 | [M] area-weighted, sampled at triangle centroids |

Teams measured for the budget and the silhouette [M]:

| Team | Triangles | Joints | Atlas | Raw / encoded | Idle |
|---|---|---|---|---|---|
| `militia_cell` | 8,046 | 38 | 2048 x 1024 | 2.04 / 1.27 MB | two men standing |
| `atgm_cell` | 7,709 | - | - | 1.86 / 1.08 MB | two kneelers and a post |
| `recon_zikit` (KDF) | 7,997 | 56 | 1024 x 1024 | 2.01 / 1.21 MB | three men; a 0.89 m whip to 2.04 m |
| `sniper_team` (KDF) | 8,450 | 36 | 2048 x 1024 | 1.40 / 0.57 MB | two men |
| `sarim_rifles` | 11,127 | 57 | 2048 x 1024 | 3.25 / 2.20 MB | three men standing |
| `manpad_team` | 13,052 | 50 | 2048 x 1024 | 2.47 / 1.24 MB | one man standing with a tube to 2.17 m; **a B3 kneeler with the `kit.binoculars` box on his head joint** |

**Figures a reviewer re-reads:** `python3 -I docs/superpowers/plans/2026-12-22-infantry-figure-measure.py
art/meshes/militia_cell.glb` prints `skin: 38 joints`, `total 8046 triangles` and `sling: 200 tris`; the same on the
`13f667ff` blob prints `skin: 32 joints`, `total 7846 triangles` and no sling line. On `manpad_team.glb` it prints
13052, so it does not read one number for every input.

### 4.2 The route

| Route | Credits | For | Against |
|---|---|---|---|
| **B (bound): cut the two men from the militia bytes at `13f667ff+militia-gear`** | **0** | The figure is rigid, one part to one bone, so a cut is a copy. GH-2690 and GH-2799 graft on these bytes, and the HMG team takes the same route. These men already kneel, huddle and walk through the motion pass | The same men as `militia_cell`: the two teams differ by kit and posture only |
| I: the importer, as the brief wrote it | 0 | the brief's path | `model.glb` is not here [M]; the importer adds kneeler and walker twins (three bodies a man) |
| A: a new body | 35 | a second face | outside Q4 |

**Step 1 of the build is a proof, at 0 credits.** Regenerate the base in a **scratch tree** (the gear script writes
to a fixed path, `art/meshes/militia_cell.glb` [M], so it is never run over the shipped file), log its hash, cut
`mil0` out by his joints and compare him with the same man in that base: every vertex, joint and UV at 0.000 mm.
It is a copy, so the bar is exact. **Two failures stop the work.** If GH-2802 has landed its cut tool by then, this
slice uses it and does not write a second.

### 4.3 The men

| Man | From | Role | Carries | Load |
|---|---|---|---|---|
| `obs_spot` | `mil0` | observer | binoculars on a neck strap; rifle | about 1 kg more than a militia man |
| `obs_radio` | `mil1` | radio man | the set on his back with the whip; rifle in his hands | **14.5 kg** [S] |

Both stay 1.70 m: the B3 height builds are deferred, as ruled for `sarim_rifles` and `militia_cell` [S]. They read
apart by kit: one has a dark shape at his eyes, the other a dark box on his back and a line above it.

**Silhouette neighbours.** The gate renders frame 0 of `idle` [M, `tools/render_mesh_gate.py:535`], and `idle` is
the STANDING pose (§6.2), not the kneel a halted team shows in play. So the gate compares two standing men:

| Neighbour | Why it is near | What separates it |
|---|---|---|
| `militia_cell` | **the same two men, standing. The nearest pair** | the observer's arms are up at his face with the rifle hung on his chest; a box on the other man's back |
| `sarim_rifles` (the issue's) | the same body, standing | three men |
| `manpad_team` (the brief's) | the same B3 body; a spotter with binoculars | its spotter kneels in `idle` and its other man shoulders a tube to 2.17 m |
| `sniper_team` (the brief's) | two men | a KDF body and a long rifle |
| `recon_zikit` | a whip on a back | three men |
| `atgm_cell`, `mortar_crew`, `hmg_team` (the issue's) | Sarim two-man teams | kneelers with a post, a tube or a tripod gun |

Nothing can measure an IoU before the build, and the pair with `militia_cell` is a real risk: the kit adds little
area. **It is the builder's risk, so the standing `idle` is authored apart from `militia_cell` from the start**, not
after a red gate: the observer with his glasses up, elbows out, rifle hung on his chest; **the radio man turned
side-on to the gate's view, so the set shows in profile behind his back** and his rifle is seen end-on. If a pair
still reads over 0.88, the builder's levers are that pose (the observer's stance, the radio man's turn, the gap
between them), inside the tile's footprint. **Only the design's tripod scope goes to the lead**, because the brief
left it out. `IOU_LIMIT` does not move.

---

## 5. The kit: real against proposed

### 5.1 Sizes and triangles

| Part | Real | Proposed | Triangles | Tag |
|---|---|---|---|---|
| **Binoculars** | 7x50 class: about 0.18 x 0.19 x 0.07 m | **0.18 m long, 0.19 m wide, 0.07 m deep**: two 6-sided barrels with objective housings 62 mm across, and a bridge (no separate eyecups or prism shoulders: under 3 px at zoom 1). At most 48 triangles (the manager, 23 Dec). Length pinned at 0.180 m ± 5 mm | 48 | [E] sizes, photo 3 |
| Neck strap | a 20 mm band | 20 mm, collar to the bridge | 40 | [E] |
| **Radio set** | **305 x 180 x 410 mm** | **305 wide x 180 deep x 410 tall**, pinned ± 5 mm: a ribbed case with bevelled edges, a top panel with two knobs, the antenna socket at the top right corner | 250 | [S] size; photo 8 |
| Harness and handset | two shoulder straps; a handset on a cord | two 38 mm straps over his shoulders (the militia harness width [S]); the handset clipped to the left strap | 150 | [E] |
| Bare fittings | socket, latches, worn corners | the antenna socket and four latches, on the `metal` role | 40 | photo 8 |
| **Whip** | 0.91 m and 1.5 m real; the brief: about 1.2 m | **1.20 m**, pinned ± 10 mm; 8-sided, 16 mm at the base to 8 mm at the tip, on a 60 mm flexible base; it leans 8 degrees back | 80 | [S] the brief; [E] thickness |
| **The kit** | | | **608** | |

Nothing is thicker, longer or boxier than its source to read better.

**Said plainly, in pixels** [M, derived from `packages/render/src/three/camera.ts:156-157` and `project.ts`]. The
frustum's half-width is `vp.width / (TILE_W * zoom * sqrt 2)` tiles, so one tile across the screen is
`TILE_W * sqrt 2 / 2` = 45.25 px at zoom 1, and a tile is 3 m: **15.1 px a metre across**. The pitch is
`asin(TILE_H / TILE_W)` = 30 degrees, so a height draws at cos 30: **13.1 px a metre up the screen**. Both scale with
zoom; the maximum is 2.5 [M, `ZOOM_MAX`, `packages/app/src/ui/camera-input.ts:17`]. (The HMG plan's 22 px a metre is zoom 1.46, not zoom 1.)

| Part | Size | At zoom 1 | At zoom 2.5 |
|---|---|---|---|
| Binoculars | 0.18 m across | **2.7 px** | 6.8 px |
| Radio set | 0.305 m wide, 0.41 m tall | **4.6 x 5.4 px** | 11.5 x 13.4 px |
| Whip | 1.20 m tall, 16 mm thick at the base | **15.7 px tall, 0.24 px wide** | 39 px tall, 0.6 px wide |

**The whip cannot be the silhouette cue the brief names.** It is under a pixel wide at every zoom the game allows,
and the IoU gate counts area, so it will not separate this team from a neighbour either. The plan keeps it at its
real 16 mm and lets the set and the binoculars carry the read, but that sets the brief's sentence aside, so it is
**question 2 for the lead**, not a decision made here. At zoom 1 the binoculars are under 3 px and the set about
5 px: small marks, read by their value against a tan man (§5.3), not by their shape.

### 5.2 The file

| | Shipped | Proposed `observer_team` |
|---|---|---|
| Men, living | 3,469 a man [M] | 6,938 |
| Corpse twins | 554 a man [M] | 1,108 |
| Kit | `manpad_team`'s binoculars: 12 | 608 |
| **File** | 7,709 to 13,052 [M] | **about 8,654; cap 9,000** |
| Joints | 38 (`militia_cell`) [M] | **40**: the base's 38 after the motion pass, plus `obs_spot_binos` and `obs_radio_ant` |
| Atlas | 2048 x 1024, 10.67 MiB [M] | **2560 x 1024, 13.33 MiB**: the B3 atlas unchanged in the first 2048 px, the kit's 512 x 1024 tile beside it. The B3 atlas has no free 128 px square [M], so the kit cannot go inside it. Under the 32 MiB / 3072 px ceiling; the ratchet does not move |
| Material, draws | one baked material | one baked material, `TEXCOORD_0` only. **+0 draws expected**, by the HMG plan's code read of the role merge [S, HMG plan §4.2; not re-read here]; the build reads `renderer.info` beside `militia_cell` as the check |
| Raw / encoded | 2.04 / 1.27 MB [M] | about 2.2 / 1.4 MB [E] |

The cap has 1.4 % of headroom on an estimate, so the cuts are fixed now, in this order, each reported if used: the
case's ribs go from geometry to paint (about -80); the barrels go from 12 sides to 10 (about -40); the handset goes
(-50). The cap is not raised.

**`pnpm perf:census` does not gate this team:** its roster is a fixed list (`tools/src/perf/three-units.ts`, which
names `militia_cell` and not `observer_team`) [M]. The reading that counts is one `pnpm perf:memory` run on Metal
(own port, headless, music off), reported against `memory-budgets.ts`.

### 5.3 Colour: roles, and the tone each part DRAWS at

**The atlas tone is not the drawn tone.** `metal` and `weapon` both draw as the `gunmetal` surface class
[M, `units/unit-surface.ts:222-223`], whose metalness is lifted to the 0.7 cap when the sky environment is on, the
default [S, HMG plan §4.3; `environment-classes.ts`]. A metal's diffuse is its albedo times (1 - metalness).
`kit.binoculars` is on the `metal` role [M], so black binoculars on it would draw at about L* 11: a hole at the
observer's face. Two rules follow:

1. **The binoculars, the set, its harness and the whip are painted or rubber-covered, so they take a dielectric,
   gear-class role** (`webbing` or `charge`, metalness 0; the build picks by which gate rows each drags in and says
   which). They draw at their atlas tone.
2. **Only the bare fittings are on the `metal` role** (40 triangles), with the albedo lifted so that they land at a
   mid tone AFTER the metal factor.

Y and L* are computed from `data/palette.json` [M]. "Shaded" is Y x (1 - 0.7).

| Part | Role (class, metal) | Key | Atlas Y / L* | **Drawn Y / L*** | Against |
|---|---|---|---|---|---|
| Binoculars, body | gear, 0 | `gunmetal[3]` #363B39 | 0.042 / 24.3 | 0.042 / 24.3 | his face (L* 65.8) and headwrap (64.7) [M]: 8 times darker |
| Binoculars, worn rims | gear, 0 | `gunmetal[2]` #5C625F | 0.118 / 41.0 | 0.118 / 41.0 | |
| Set, case | gear, 0 | `olive[2]` #4E5433 | 0.082 / 34.4 | 0.082 / 34.4 | his back (uniform L* 57.6) [M]: 3.1 times darker; sand `dust[2]` (Y 0.333): 4.1; green `scrub[0]` (Y 0.218): 2.7 |
| Set, worn edges and rib crests | gear, 0 | `olive[1]` #6E7449 | 0.163 / 47.3 | 0.163 / 47.3 | |
| Set, dust on the top | gear, 0 | `dust[3]` #AC8248 | 0.252 / 57.3 | 0.252 / 57.3 | |
| Harness straps | gear, 0 | `dust[5]` #806032 | 0.132 / 43.0 | 0.132 / 43.0 | the militia carrier's own tone [S] |
| Whip | gear, 0 | `gunmetal[3]` #363B39 | 0.042 / 24.3 | 0.042 / 24.3 | sand: 7.9 times darker |
| Fittings, base | `metal` (gunmetal, 0.7) | `gunmetal[1]` #8E9491 | 0.290 / 60.8 | **0.087 / 35.4** | |
| Fittings, crests | `metal` | `gunmetal[0]` #C3C7C4 | 0.564 / 79.9 | 0.169 / 48.2 | |
| Fittings, recesses | `metal` | `gunmetal[2]` #5C625F | 0.118 / 41.0 | 0.036 / 22.1 | |

- **The rule on the metal fittings (gate G4), on the SHADED tone:** area-weighted mean shaded L* 33 to 41, and at
  most 15 % of their texels under shaded L* 25. The recesses draw under that line, so their share is **authored at
  about 10 %**, with 5 points of room; the limit stays 15 %.
- **The rule on the two signature items (gate G4), on the tone they draw at:** the set's mean is L* 32 to 42 and at
  least 14 L* under the mean of the uniform's back texels in the same file; the binoculars' mean is L* 20 to 30 and
  at least 30 L* under the face's mean.
- The real set in photo 8 is a lighter ochre-olive (about the uniform's own tone). This is the one place the plan
  departs from the photos, on purpose: at that tone the set would vanish against a tan back. Photo 9's set is the
  dark green used here.
- The observer's dark binoculars and the radio man's dark box are the two dark marks on two light men; that is the
  team's read on sand. On green the set is the weaker read (2.7 times).
- **An observation for the lead, not a fix in this slice:** the shipped B3 rifle's atlas mean is Y 0.062, L* 29.8
  [M], on the `weapon` role, so with the environment on it draws at about **Y 0.019** (L* 14): under the Y 0.02
  floor for dark gear (charcoal, `rts-art-direction`). That is the figure's shipped state on `militia_cell`,
  `sarim_rifles` and every team cut from them, this one included. This slice copies the rifle byte for byte (G1).
- The GLB ships base colour only. Roughness and metal are the runtime's. No `ROLE_PALETTE` or `LIT_GAIN` is ported,
  no surface class is changed, and textured infantry carry no team colour in the world.

### 5.4 Files

| File | What |
|---|---|
| `tools/units/observer_kit_part.py` | the Blender builder, in code: the sizes of §5.1 as named constants, each with its source; hand-rolled noise only |
| `art/parts/observer_team/kit.blend`, `binoculars.glb`, `radio.glb` | the parts: no skin, no animation, **UVs in `TEXCOORD_0`**, into their own tile |
| `art/parts/observer_team/kit.jpg` | the 512 x 1024 base-colour tile, copied beside the B3 atlas |
| `art/parts/observer_team/points.json` | measured from the parts' vertices by the builder: each barrel's axis and vertex set, the eyecup plane, the strap's collar end, the set's back plane, the whip's socket and tip |

Frame: real metres, +X forward, +Y up.

---

## 6. Clips, poses and gait

### 6.1 Bones

The men keep the joints the base and the motion pass give them (19 a man [M]). Added, all rigid, one part to one
bone, authored as a Python table:

| Bone | Parent | Holds | Keyed |
|---|---|---|---|
| `obs_spot_binos` | `obs_spot_spine` | the binoculars. Rest: hung on his chest | to his eyes in `idle`, `kneel` and `fire`, riding his head's turn (the `spotter.ts` solve); between chest and eyes through `kneelIn` and `kneelOut` |
| `obs_radio_ant` | `obs_radio_spine` | the whip, pivot at the socket | sways ± 4 degrees at the stride's rate in `move` and `moveFire` [E] |

The set and its harness are bound to `obs_radio_spine` itself, and the neck strap to `obs_spot_spine`: a short loop
at the collar, with no band drawn to the glasses. **It is not folded by scale keys** (`spotter.ts`'s `STRAP_FOLD`
is not used): a scale key in a living clip changes the clip's scale signature and turns every blend with it into a
hard cut (`transitionIsCut`, `units/mesh-clip.ts:101-105` [M]). The observer's rifle stays on his `obs_spot_weapon`
joint (parent: the spine [M]), with its sling. `rig.py`'s `PART_BONE` and `TEAM_FIGURES` are extended, never
silenced, and the two gear bones join `mesh_gait.test.ts`'s `GEAR_BONES`.

**Nothing is drawn twice.** One pair of binoculars, one set, one whip. In `down` and `wreck` all of it hangs under a
man's root, which the death clips scale to 0, so the kit goes with the living man.

### 6.2 The clips

**What the sim and the runtime do, which decides the design** [M]:

- The sim kneels every stopped armed foot man: "a man who has stopped takes a knee, target or no target"
  (`packages/sim/src/sim.ts:10033-10040`); `haltsToFire` defaults true for this unit (`sim.ts:1358`: on foot, armed,
  no kamikaze).
- At stance depth 1 the runtime draws **`kneel`** whatever was asked for, `idle`, `fire`, `move` or `moveFire`
  (`kneelClipFor`, `units/squad-motion.ts:263-268`). So a halted team shows `kneel`, never `idle`, and `fire` is
  drawn as `kneel`.
- Every brace plays `kneelIn` scrubbed from 0, and every rise `kneelOut`; both are entered from the walk.

So **`kneel` is this team's rest pose AND its firing pose**, and nothing in the renderer changes. The first two
drafts (a `kneelIn` rebuilt on the knee; a `restKneel` renderer rule) are withdrawn.

| Clip | `obs_spot` | `obs_radio` | From |
|---|---|---|---|
| `kneel` (rest and fire; `fire` is drawn as it) | **Kneels, binoculars at his eyes in both fists**, elbows out, head sweeping ± 20 degrees over the loop. His rifle hangs muzzle-down on his chest, swung clear of the raised knee. **No recoil row: he observes, he does not shoot** | **Kneels** 0.9 m behind his right shoulder and **aims his rifle from the right shoulder**, with the recoil row (question 1) | photos 1, 2, 5; the shipped Spike spotter, whose glasses are raised in `fire` and the kneel (GH-1847, approved by the lead from mock sheets, 29 Nov) [S] |
| `fire` | the same pose as `kneel` (it is what plays if the runtime ever asks for `fire` at depth 0) | the same, firing | as the base: `fire` is built as the finished kneel |
| `kneelIn`, `kneelOut` | **From standing, as the runtime needs:** frame 0 is the walk's standing pose, rifle in both hands, glasses on his chest; over the sim's 0.2 s he drops to the knee while the rifle goes to its hang and the glasses rise to his eyes. `kneelOut` is the reverse. **The hand change is authored here, in keys**, so G7 reads every instant of it | the base's own: standing to the firing kneel | `spotter.ts` already carries the glasses between chest and eyes through these two clips [S] |
| `move`, `moveFire` | The base's gait at this team's stride, a jog (§6.3); rifle in both hands; glasses on his chest; lean + 2 degrees | The same; lean **+ 5 degrees** under the set; the whip sways | photo 7; `infantry-movement`: 2 to 11 degrees under load |
| `pinned` | The kneeling huddle, glasses on his chest, his right fist on the hung rifle's grip | The huddle, rifle in hand. **The whip stays up**: it does not fold | the 7 Oct ruling |
| `idle` | **Stands**, binoculars at his eyes, elbows out, rifle hung on his chest (photo 4) | **Stands** behind his shoulder, **side-on to the unit's facing so the set shows** (§4.3), rifle at the low ready, head to the flank; the whip's tip about 2.6 m up [E] | see below |
| `down`, `wreck` | the base's: the living man and his kit hidden, the corpse twin shown | the same | no `fall`: GH-1572 and GH-2961 are not in this slice |

**What `idle` is for.** In play it is what the team shows only when the sim has it halted AND standing, which for an
armed foot unit is at most the frame a halt begins on, before the stance depth leaves 0. Its real readers are the
tools: `validate:meshes` takes its silhouette from frame 0 of `idle`, `game-hands.shipped.test.ts` reads it, and it
is the fallback for any clip a file lacks. So it is authored as the team's standing likeness (the observer with his
glasses up), not as the base's two riflemen. The brief's "one man kneels" is met where the player sees it, in
`kneel`; the gate's frame is standing, and that is said in §4.3.

**The blends, said plainly.** A change between two clips with the same scale signature is a 0.15 s blend
(`MESH_CLIP_FADE_SECONDS`, `units/mesh-clip.ts:37` [M]); with different signatures it is a hard cut.

- `move` to `kneelIn` and `kneelOut` to `move`: the poses match at the join (standing, rifle in hands, glasses on
  the chest), so the blend has nothing to cross.
- `kneelIn` to `kneel`: the same pose at the join.
- **`kneel` to `pinned`,** every time the team is suppressed: the rifle hangs in the same place either side, so only
  the glasses and his arms travel, eyes to chest, for 0.15 s. They are interpolated, not authored.
- **`idle` to `move` or `kneelIn`:** the rifle goes from its hang to his hands and the glasses from his eyes to his
  chest, interpolated, so for 0.15 s they can pass through each other and through his chest. `idle` is at most a
  frame in play.
- **G7 reads keyed poses only and does not see a blend.** Both stay unreal, and are listed below.
- The death clips scale the men out, so they cut, as on the base.

**The muzzle flash does not come from either man's rifle, and this slice leaves it so.** `militia_cell` declares no
`rl_fire` [M, its scene extras], so the renderer draws the shot from the unit's centre plus a barrel length along
its facing, at ground height (`ThreeRenderer.ts:7812-7824`, the last branch [M]). This team fires the same way, like
every other rifle team. `rl_fire` is **not** used: `firePointOnMap` places one point fixed to the unit's centre and
facing, and with `formation: true` each figure drifts and turns on its own, so the point would not stay on the
radio man. The gap is every rifle team's; it is proposed as a renderer slice of its own, which the manager files.

**The motion step.** `teams.ts` gains a row, and a new step `motion/observer.ts` built on `motion/spotter.ts`'s
solver:

    observer_team: { figures: rifles(['obs_spot', 'obs_radio'], [[0.30, 0.40], [-0.35, -0.45]]),
      hold: true, kneel: true, formation: true, stride: true, ground: true, speedTiles: 0.8, sling: true, ... }

The Spike spotter's carbine is on a bone of its own. Here the observer's rifle is on the `weapon` joint and carries
its sling, and he holds it in both hands on the move. So the step keys the `weapon` joint between the base's hold
(`move`, `moveFire`) and the hung position (every halted clip), by the spotter's swing rule (clear of thigh, shin
and ground). `obs_spot` gets no recoil row; `rl_figures` gives `recoil: 'rifle'` to `obs_radio` alone. How
`teams.ts` writes an armed man with no hold in the halted clips is read at build. The slots are [E] and stay
inside the tile's footprint.

**What stays unreal, said plainly:** the data's `carbines` fire at 160 rounds a minute and one rifle is drawn
firing; the flash and the round start at the unit's centre at ground height, not at his muzzle; the observer never shoulders his rifle; his glasses are blended, not
authored, between the kneel and the pinned huddle (0.15 s), and out of the standing `idle` his glasses and rifle
may pass through each other; the kneel and the hand change take the sim's 0.2 s; the whip is rigid
and does not whip; no handset is lifted to an ear; the observer marks targets with nothing but his glasses; the
team's dead leave no set on the ground; in a building the team is not drawn at all.

### 6.3 Gait

The radio man carries 14.5 kg and a rifle. `infantry-movement` gives a shorter step under load. **The move is a jog,
not a walk:** 2.4 m/s is inside the skill's run band (2 to 4 m/s), at 180 steps a minute.

| | `militia_cell`, shipped [M] | `observer_team`, proposed |
|---|---|---|
| Speed | 0.95 tiles/s, 2.85 m/s | 0.8 tiles/s, **2.4 m/s** (the data; not touched) |
| Stride / step | 1.927 m / 0.96 m | **1.60 m / 0.80 m**, 17 % shorter |
| Cycle / cadence | 0.667 s / 180 steps a minute | **0.667 s / 180**: the base clip's own cycle, so the time scale is 1.0 and the clamp is idle |

Both men take the same stride, because they move as one unit. `rl_gait` is measured by the gait pass on the exported
bytes; the declared value must equal a fresh measure, and a new row pins the stride at 1.60 m ± 0.05.

---

## 7. Gates, and how each is falsified

Each new check is watched red before it is trusted, by a one-line mutation, and the falsification goes in the commit
message. Four rules from the HMG review bind all of them:

- a gate on a hidden item reads the scale **accumulated down the parent chain** (the world matrix), not the bone's key;
- **mutations are made on the motion pass's OUTPUT**, in a scratch copy;
- `measureCrewOnGun` and its kin read the `prop` joint only, and this file has no `prop`, so none is used here;
- `mesh_hinge.test.ts` reads only files carrying `rl_elbow_hinge`; this team does not go through the elbow pass, so
  a row there would read nothing.

| # | Gate | Where | Checks | Falsified by |
|---|---|---|---|---|
| G1 | **Refit proof** | new `tools/src/observer_team_refit.test.ts` (a) | each cut man equals the same man in the regenerated `13f667ff+militia-gear` base (its hash a pinned literal): every vertex, joint and UV at 0.000 mm; his rifle and sling included | shift one vertex 0.01 mm in the cut: red |
| G2 | **Export census** | the same file (b) | the role meshes are exactly the base's six (`boot face keffiyeh uniform weapon sling`) plus the kit's two (a gear-class mesh and `metal`); **no other mesh node** (no glTF bone-shape Icosphere); no body face samples a texel at x 2048 or more, and no kit face samples one below it; the rifle's texel census equals the base's (no cloth fused to a weapon); no cap face is added (no new cut through a body) | add an empty Icosphere node: red; move one kit UV into the body's part: red |
| G3 | **The kit draws what was painted** (the at_team `TEXCOORD_1` fault) | the same file (c), numpy and Pillow on the exported bytes | for each of binoculars, set, whip and fittings: the primitive has `TEXCOORD_0` and **no `TEXCOORD_1`**; the material's `baseColorTexture.texCoord` is absent or 0; 400 area-weighted points on the item's faces, looked up through `TEXCOORD_0` in the decoded atlas, land on **at least 150 distinct texels**, 95 % of them inside the kit's tile, with a mean within 6 deltaE of that item's authored mean, **written in the test as a Lab literal** (computed once from the palette keys of §5.3 and their shares, never read back from the tile or the atlas) | write the item's UVs to `TEXCOORD_1` and zeros to `TEXCOORD_0`: red (one texel); collapse its UVs to one point inside the tile: red |
| G4 | **The signature items read, as drawn** | the same file (d) | the SHADED tone, albedo x (1 - metalness), the 0.7 a literal pinned against `surfaceTableFor('clear', true).gunmetal` by a second assertion. `metal` fittings: mean shaded L* 33 to 41, at most 15 % under shaded L* 25. **The binoculars, set, harness and whip are NOT on `metal` or `weapon`.** Set: mean L* 32 to 42 and 14 or more under the uniform's back mean. Binoculars: mean L* 20 to 30 and 30 or more under the face's mean. Sizes: set 305 x 180 x 410 ± 5 mm, whip 1.20 m ± 10 mm, binoculars 0.180 m ± 5 mm | repaint the fittings `gunmetal[2]`: red; move the binoculars' faces to `metal`: red; repaint the case `dust[3]`: red; scale the set 0.95: red |
| G5 | **Joint gap**, the rigid form of the stretch gate | the same file (e). Not `mesh_hinge.test.ts` | at every joint of both men in every clip, the open gap between the two parts' rims is at most a bound **measured first** on `militia_cell`'s own shipped clips and committed as a literal before any reading of this team exists. It names the joints it read and fails on fewer than the base's | rotate the observer's upper arm 25 degrees more in `kneel`, on the exported bytes: red |
| G6 | **Arm in body** | `launcher_arms.test.ts` (`measureArmInBody`), a row a man a clip | 0 arm samples inside his own head, neck or torso, in all ten clips; over 500 samples each | drop the elbow stand-off to 0 in `kneel`: red |
| G7 | **Weapon and kit clear, every clip** | the same new file (f) | in **all ten clips, `down` and `wreck` included**: 0 vertices of each man's rifle inside his own torso or head; 0 inside the other man, the binoculars, the set or the whip, and the reverse; 0 binoculars samples inside his head; 0 samples of the set inside his torso beyond its strap contact. A part whose accumulated scale is 0 in a clip reports **0 instants, by name**, never a silent pass | slide the observer's hung rifle 60 mm into his chest in `kneel`: red; move the eyepieces 15 mm back: red (the spotter's own finding: 4 to 10 samples in the head) |
| G8 | **Hands on the glasses** | the same new file (g). Not `measureCrewOnGun` | in `kneel`, `fire` and `idle`, each of the observer's fists within a literal **0.04 m** of the nearest vertex of ITS OWN barrel (vertex sets from `points.json`, each over 20 vertices); the radio man's hands on his rifle by the base's hold in every living clip, the observer's in `move` and `moveFire` | move the right fist's target 0.06 m: red |
| G9 | **Under the ground** | `mesh_gait.test.ts`: the tree-wide census, `GEAR_BONES`, a `BACK_GEAR` row for `observer_team.glb` (the sling, the set and the whip; worn by `obs_radio`; `undrawnIn: ['wreck']`) | nothing a living man draws under y 0 in any clip; no `WEAPON_UNDER`, `BONE_GEAR_UNDER` or `BACK_GEAR_UNDER` line is expected, and one appearing goes to the lead | **on the FINAL bytes the test reads** (`art/meshes/observer_team.glb` after the gait pass, in a scratch copy the test is pointed at): translate `obs_spot_weapon` 1.5 m down at every key of `kneel`: red; translate the set's vertices 1.5 m down: red. A translation, because a rotation of a rifle that already hangs muzzle-down may not reach the ground |
| G10 | **The kit goes with the man** | the same new file (h) | at every key of `down` and `wreck`, the binoculars, strap, set and whip have an **accumulated** scale under 1e-6, read from the world matrix; in the eight living clips, over 0.999. Each kit bone's own key reads 1 in the death clips, so a gate on the bone alone would pass a floating whip. It also asserts that **no kit bone carries a scale key in a living clip**, so every living transition stays a blend | re-parent `obs_radio_ant` to `rig` in the output: red (a whip standing over a corpse) |
| G11 | **Every figure armed** | `mesh_armed.test.ts` | both men carry a weapon of their own; **no `UNARMED_EXEMPT` row** | `rebindVertices(glb, 'obs_spot_weapon', 'obs_radio_spine')` reads `['obs_spot']` |
| G12 | **Gait and facing** | `mesh_gait.test.ts` | declared `rl_gait` equals a fresh measure; stride 1.60 m ± 0.05; facing per figure; `moveFire` present; not in `GAIT_EXEMPT`; the clamp not at work | write a stride 5 % long into `rl_gait`: red |
| G14 | **Roster** | `mesh_roster.test.ts`, `e5_staged.test.ts`, `halt_to_fire_roster.test.ts` | the id has a GLB; `down` and `wreck` present; `hull.figures` 2 equals the death-root count; the id is in `data/units` and not in staging | leave the JSON in both places: the half-landed pin is red |
| G15 | **The art gate** | `pnpm validate:meshes` | IoU under 0.88 against every mesh (§4.3); fill; the texture budget; the textured-infantry set and its TypeScript twin | remove the id from `TEXTURED_INFANTRY_TYPES`: `textured-infantry.test.ts` red |
| G16 | **Budget** | the same new file (i) | triangles at most 9,000; atlas 2560 x 1024; 40 joints; one material | add a second pair of binoculars: red |
| G13 | **Hands seen from the game's camera** | `packages/render/src/three/units/game-hands.shipped.test.ts`, which reads every team file | every hand shows in 6 of 8 facings, in the clips it reads. The base is exempt: `militia_cell: 'every hand 5 of 8 in idle'` (line 240). **Expected here [E]:** the radio man 5 of 8, as the base; the observer **3 to 5 of 8 in `idle`**, his fists at his face behind the glasses. So the team will need a row in `HAND_VISIBILITY_EXEMPT`, and **a row there is an exemption: the manager's or the lead's call, made on the measured reading**, never added by the builder to get green. The row's text is a reason, not a checked number: the test never compares the counts in it | the test's own two: **before the row exists**, the team is red in the non-exempt test ("every hand shows in 6 of 8 facings", line 275), which is the measured reading the call is made on; **with the row**, a scratch copy in which every hand is made visible (both men's rifles and the glasses scaled out) turns "still fails (else delete it)" red (lines 279-282). The population pin (`teams.length` 23) moves to 24 in the same commit |

`IOU_LIMIT`, the fill minimum and the texture budget do not move.

**Gloves: no gate.** The B3 file has no `glove` mesh [M], so the glove band of `validate:meshes` reads nothing on
this team and nothing here can go red. No `GLOVE_BAKED_TONE` row is added; if a glove line ever appears it goes to
the lead.

---

## 8. The pipeline, in its load-bearing order

Set `RL_BLEND_SOURCE_ROOT`. Check `uptime` before each heavy step; one Blender job at a time. No Blender run, render
or browser before the lead's approval of these numbers.

0. **The joint-gap bound:** read G5's measure on the shipped `militia_cell.glb` (numpy), and commit it as a literal.
1. **The proof** (§4.2), in a scratch tree: G1. Two failures stop.
2. **The kit:** `blender -b --factory-startup --python tools/units/observer_kit_part.py` writes
   `art/parts/observer_team/*`.
3. **The team, pre-motion:** `tools/units/observer_team_build.py` (numpy and Pillow, the GH-2799 pattern) writes
   `art/meshes/observer_team.glb`: the two men, the kit, the 2560 x 1024 atlas. `rig.py`: `SUPPORTED_TEAMS`,
   `TEAM_MESH_OWNER`, `TEAM_FIGURES`, `expect_faction` "enemy", `PART_BONE`. `teams.py`: a `TEAMS` entry.
4. `pnpm motion:meshes -- --id=observer_team` (`motion/observer.ts`). The pass refuses a second run; re-run from
   `--from=<rev>` or `--base=`. **The falsifying mutations of G5, G7 and G10 are made on its output; G9's and G13's on the final bytes, after
   the gait pass.**
5. `pnpm gait:meshes -- --id=observer_team`.
6. No `hands:meshes` (the brief; `HANDS_TEAMS` is the Rifle Squad), no `elbow:meshes` (`militia_cell` is not one of
   the 13 grafted teams), no infantry kit (Sarim has no upgrades).
7. `pnpm encode:meshes`, then `pnpm encode:meshes -- --check`, which must write nothing.
8. `blender -b -P tools/units/save_observer_team_blend.py` writes `art/src/units/observer_team.blend`.
9. Gates: `git status art/meshes/`, then `pnpm validate:meshes`, then
   `npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts` and the files of §7.
10. Stills of every clip (`tools/render_clip_pose.py`), four turntable angles, and a play-zoom sheet beside
    `manpad_team`, `atgm_cell`, `militia_cell` and `sniper_team`: **after the lead's go**. Then the Opus high-effort
    infantry review with those stills and the `mesh_gait` output, then one Metal check on an own port, headless,
    music off, which is also the `pnpm perf:memory` reading.
11. Portraits (`tools/render_unit_portraits.py -- --only=observer_team`, team and lead;
    `tools/portrait_manifest.py`): after the go.

**What moves in the art commit** (one commit; the id in exactly one place):

- `git mv docs/campaign/special_units/gh1382/observer_team.json data/units/enemy/observer_team.json`, unchanged;
  the staging README's table loses its row.
- `art/meshes/observer_team.glb`, `assets/meshes/observer_team.glb`, `art/src/units/observer_team.blend`,
  `art/parts/observer_team/*`.
- `packages/app/src/mesh-catalogue.ts` (`RIGGED_UNIT_MESHES`); `TEXTURED_INFANTRY_EXEMPT` and
  `TEXTURED_INFANTRY_TYPES`; `teams.ts`; `readability.ts`, whose footprint tables are regenerated by
  `tools/src/perf/unit-footprints.ts`, never hand-edited.
- The design's §5 seam: registered **last** in `@lions/data`'s `units`; the `formation-template.test.ts` row
  (`recon`); the `en.json` unit catalogue line (the issue holds `lock:en-json`); `halt_to_fire_roster.test.ts`; the
  versus roster-count and hash pins, moved once; `pnpm store:threats` regenerated; `FIGURE_TEAMS` in
  `portrait.test.ts`; the portraits.
- **Not touched:** `data/doctrines/sarim.json` (Q7); any mission (Q10); `tuning.ts`; the unit's numbers.
- **Not needed here, though the brief lists them for the pair:** a `launcher_clearance` MOUNTED row and a
  `crew_on_gun` row. Both are for a team with a ground part; this one has none.
- Then: `pnpm validate:data`, the `validate_balance.py` invocations of `ci.yml`, `pnpm test:determinism` (expected
  unmoved: data only), `pnpm typecheck`, `pnpm lint`.
- **Disclosure:** the B3 body is Meshy-made, so the PR says so, and `observer_team` joins the infantry rows of
  `art/ATTRIBUTION.md` and `docs/ASSET_PROVENANCE.md`. The kit is code-built and recorded as such.
- **Order with the siblings:** GH-2801 and GH-2802 also append to `units`, move the versus pins and hold
  `lock:en-json`. Whichever merges later rebases; nothing else ties the three.

---

## 9. Numbers for the lead

| Number | Design and brief of 19 Nov | Proposed | Why |
|---|---|---|---|
| Men | 2 on B3, by the importer | 2 on B3, 1.70 m, cut from the militia bytes at `13f667ff+militia-gear` | `model.glb` is not on this Mac [M] |
| Optic | `kit.binoculars`: a 12-triangle box, 0.16 x 0.24 x 0.12 m, `metal` | binoculars shaped as binoculars, 0.18 x 0.19 x 0.07 m, at most 48 triangles, a dielectric role (decided by the manager, 23 Dec) | kit at real sizes; a `metal` role draws black |
| Scope | a tripod scope in the design row; none in the brief | none | the brief |
| Radio | a whip of about 1.2 m, "as the silhouette cue" | a 305 x 180 x 410 mm set [S] on his back, a 1.20 m whip 16 to 8 mm thick (question 2) | the whip is 0.24 px wide at zoom 1 and 0.6 px at the maximum |
| Arms | `sarim_rifle` in hand | both rifles kept, 0.887 m; no exemption | "every figure armed" |
| Posture | "one man kneels" | both kneel whenever halted: the observer with his glasses up, the radio man aiming (question 1). `idle` is a standing pose that play almost never shows | the sim kneels every stopped armed man |
| Clips | idle, move, fire, moveFire, down, wreck, pinned, the kneel set | the same ten; `kneel` is the rest and the firing pose; `kneelIn` and `kneelOut` start standing and carry the observer's hand change; no renderer change | the runtime draws `kneel` at depth 1 |
| Who fires | carbines, both men | the radio man, with recoil; the observer observes. The flash stays at the unit's centre, as on every rifle team | observers observe |
| Triangles | not stated | about 8,654, cap 9,000 | `militia_cell` 8,046 [M] plus 608 |
| Joints | not stated | 40 | 38 [M] plus 2 |
| Atlas | "2K textures" (Q4) | **2560 x 1024**, 13.33 MiB: wider than 2K (GH-2802's is 3072 x 1024) | no free 128 px in B3's atlas [M]; inside the 3072 px class ceiling |
| Tone | not stated | set L* 32 to 42, binoculars L* 20 to 30, as drawn; metal fittings shaded L* 33 to 41, at most 15 % under 25, recesses authored at 10 % | reads on a tan man on sand |
| Gait | not stated | a jog: stride 1.60 m, cycle 0.667 s, 180 steps a minute, at 2.4 m/s; the radio man leans 5 degrees | a loaded man steps short |
| Meshy | 0 planned, 35 ceiling for this row | **0, hard cap 0** | |
| Effort | 6 days, ceiling 9 | about 5 to 7 days [E] | |

## 10. Open questions for the lead

**1. The radio man's pose on his knee at rest: aiming his rifle, or the handset at his ear?** Both men rest
kneeling; the sim decides that. `kneel` is one clip for rest and for fire, so he has one pose for both.

- *Recommended:* **he aims his rifle**, from the right shoulder, and fires with recoil. The team's fire is then
  drawn by someone, and the observer is left to observe.
- *The other way:* the handset at his ear in his right hand, rifle across his thigh in his left (photo 5). It reads
  as a radio man at once, but then nobody is drawn firing while the sim fires 160 rounds a minute, and what the
  player sees no longer equals what the sim does.
- *Default if unanswered:* he aims. The handset stays clipped to his strap.

**2. The whip cannot be the silhouette cue. What carries the read?** The brief names the whip "as the silhouette
cue". At its real 16 mm it draws 0.24 px wide at zoom 1 and 0.6 px at the maximum zoom, and the IoU gate counts
area (§5.1).

- *Recommended:* keep the whip at its real size, and let the radio set (4.6 x 5.4 px at zoom 1, a dark box on a tan
  back) and the binoculars carry the read.
- *The other way:* a whip thick enough to read would be about 70 mm (1 px at zoom 1), four times the real one; that
  is the boxy, oversized kit the lead has ruled against.
- *Default if unanswered:* real size; the set and the binoculars carry it.

**Decided, not a question: the binoculars** (the manager, 23 Dec). A pair shaped as binoculars, as long as it costs
no more than a few dozen triangles: at most 48 (two 6-sided barrels and a bridge, a dielectric role), against the
brief's 12-triangle `metal` box, which draws near-black. The first draft's 260-triangle pair is cut to that; at under
3 px on screen the eyecups and prism shoulders do not read. `manpad_team`'s spotter keeps the box; that is not this
slice's.

**3. The march speed.** NOT blocking. The data's 0.8 tiles/s is 2.4 m/s, a jog in the skill's run band, with a
14.5 kg set on one man; the skill's loaded road march is about 1.35 m/s (0.45 tiles/s). *Recommended and default:
keep the data*, with the shorter stride carrying the load. A speed change is a data change that needs a balance run
and the cost-curve fit again, in its own slice.

**Two notes for the lead's card, not questions:**

- **"2K textures" (Q4) against the atlases.** This team's atlas is 2560 x 1024 and GH-2802's is 3072 x 1024. Both
  are inside the infantry ceiling (32 MiB / 3072 px) and both keep the B3 atlas at its 2048 x 1024, but neither is
  "2K" as Q4 approved it. If 2K is a hard limit, the kit has to displace B3 texels, and that comes back as a plan.
- **The shipped B3 rifle draws at about Y 0.019,** under the Y 0.02 floor for dark gear, on every B3 team (§5.3).
  Observed here; not changed here. The manager, 23 Dec: too close to the floor to touch; left as shipped.

**Not a question any more:** whether the second man kneels or stands. The sim kneels every halted armed man, so
both rest kneeling; the brief's "one man kneels" is met and exceeded.

**Not questions, because the brief settled them:** the B3 figure at 0 credits; binoculars and a whip of 1.20 m; no
scope; both men armed with the `sarim_rifle`; the ten clips; no hands pass; unbuyable; no mission; the Opus
high-effort review; disclosure and attribution.

## Not established here

- IoU against any neighbour, every arm and weapon count, every joint gap and the gait: nothing was built or rendered.
- Whether `militia_cell_gear.py`'s output has exactly 8,046 triangles and 32 joints; that is read at build.
- Whether `motion/spotter.ts`'s solver serves a rifle on the `weapon` joint that is also shouldered in `fire`, or
  whether `motion/observer.ts` needs its own.
- Whether B3's sling, rigid on the `weapon` joint and fitted to the held rifle, reads right when the rifle hangs on
  the chest. If it does not, the sling gets a bone of its own (41 joints, not 40), moved and never scaled.
- Whether B3's open claws close on a 62 mm barrel inside the 0.04 m bound.
- Whether the set on his back clears the back of his headwrap and his rifle's butt in the kneel (G7 decides).
- The binoculars' real size (every figure is an estimate), and the whip's real thickness.
- The zoom a mission opens at: the pixel sizes are given at zoom 1 and at the maximum, 2.5.
- How the 0.15 s blends out of `kneel` and `idle` look; no gate reads a blend.
- IoU of the standing `idle` against `militia_cell`, the nearest pair.
- The `game-hands` reading for either man (G13's numbers are estimates).
- The +0 draw calls, taken from the HMG plan's code read and not re-read.
- Whether the at_team gate-import fix (`315c2963d`) is on `dev` when this builds; it is not today [M].
- G5's joint-gap bound (measured in step 0), and the slots.
- How an irregular observer team is really equipped: no photo was found.
- Other stations' Meshy spend this week, and the effort.
