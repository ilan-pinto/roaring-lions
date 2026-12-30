# The Mortar Team figure and its kit: plan and numbers for the lead (GH-3020, part of GH-826)

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no GLB, no code and no data file changes with
this document (risk R6: the lead approves the numbers first). Written 22 Dec 2026 against `origin/dev` `80d45b60f`.
It follows the shape of `2026-12-20-militia-cell-kit-plan.md` (GH-2799) and `2026-12-17-sarim-rifles-kit-plan.md`
(GH-2657), and the GH-826 rulings of 26 Oct, 30 Oct (the seven-teams kit spec), 9 Nov (the Meshy kit budget) and 12 Nov.

Tags: **[M]** measured here, headless numpy on the shipped GLBs with `2026-12-22-infantry-figure-measure.py` (committed
beside this file, report-only; reads `art/meshes/<id>.glb`, writes nothing), **[E]** estimate, **[S]** sourced (a file, a
ruling or a plan section named). Domain skills used: `rts-art-direction` (readability at play zoom, value, matching to
the world) and `infantry-movement` (the lead's realism bar). Fictional faction: KDF; no insignia, patch, flag or text
on any part.

**A reviewer measures three figures again.** `python3 docs/superpowers/plans/2026-12-22-infantry-figure-measure.py
art/meshes/mortar_team.glb --pose=bind --clips` prints every number marked [M] below in under a minute. Cross-check of
the instrument against the repository's own gate: its fall and wreck readings for the three carbines (-257.4, -286.3,
-276.0 mm; wreck -256.0, -286.3, -276.0) and the bearer's bag (-256.0, wreck -240.7) equal the pinned rows in
`mesh_gait.test.ts` (`WEAPON_UNDER`, `BONE_GEAR_UNDER`) to the tenth of a millimetre, and its three heights equal the
provenance row's (§3). Those are independent oracles, not numbers the script computed about itself.
Falsified on the instrument: with the inverse bind matrices dropped from its skinning, the three heights read 3.17 / 3.32 /
3.23 m (red against 1.75 / 1.83 / 1.78). Disclosed: its hidden-joint filter (a scale-zero joint hides its vertices) changes
no reading on any of the three files, so no measurement here depends on it.

---

## 0. The questions for the lead, and the plan's defaults

**What the issue's watch turned out to be.** "36,627 triangles against about 8,000 for the Recon and Sniper teams" is
true [M] and is **not a defect of this file**. `mortar_team` is built on the Rifle Squad's Meshy skinned body (GH-746,
the pilot `inf_squad` f1; three scalings of it, the Mortar + Spike uplift of 20 Nov [S]). That body is 8,258-8,339
`uniform` triangles a man; the Recon and Sniper bodies are 1,697-1,861. The Rifle Squad file is 32,955 triangles before
its kit [M]. So the cost here is the body class, and the kit sits on top of it. It is the heaviest team in the roster
that has no kit yet (§4).

**Three decisions only the lead can make** (each has a default, so a "yes to the defaults" answer is enough):

1. **Route.** Keep today's body and build the kit from the Rifle Squad's approved v7 library, fitted to the three
   scalings, plus three Mortar-only specialist items (a sight unit, aiming posts, a spotting scope; §5). **0 Meshy
   credits, hard cap 0** (the 30 Oct ruling: kits are 0 Meshy). No new body is offered: the issue's "unarmed figures
   wait for GH-746" (26 Oct) is already settled, because all three men have carried the Rifle Squad carbine since 20 Nov
   [S, `mesh_armed.test.ts:46`].
2. **The two sensors branches** (`spotting_scope`, `forward_observer`) **cannot be told apart by the kit.** The kit reads
   one tier NUMBER per track (`effectiveKitTiers`, `upgrade-prepass.ts:84`, a `ceil`); a branch pick never reaches it
   [M, read]. Default: tier 3 draws **both** items (the scope on the set and the laser binoculars on the assistant
   gunner), so either pick reads true and the other is a small extra. The alternative is a contract change (a branch id
   on a kit part, the pass, the shipped test and the garage), which this plan does not price: say so if wanted.
3. **The firepower track belongs on the mortar, not the carbines.** `weapons[0]` is `mortar_60`; the 30 Oct ruling says
   "firepower kit on `weapons[0]` only" [S]. So the Rifle Squad's red dot, LPVO, laser, light, suppressor, foregrip and
   magazine pouches are **not** used. The three firepower tiers are fire-control items on the set (§5). Their bones are
   `prop` and `mtr_crew0_tube`, which no infantry kit part has used; whether the kit pass accepts them is **not
   established** (§7), and the first build step finds out at 0 credits.

**Defaults:**

1. **Order:** unit 5 of the GH-826 order (Demolition, Breach, Yahalom, Anti-tank shipped or in flight; then Mortar,
   Recon, Sniper) [S, 30 Oct]. No dependency on another open branch is known.
2. **Body:** today's, 0 credits. Heights, girth and builds unchanged (§3).
3. **Budget:** kit at most **5,000 triangles on any one figure and 15,000 in the file** worst case, counting superseded
   tiers [E] (the pilot's contract caps, 7,200 and 23,200, are not raised and not approached). Atlas unchanged: 2048 x
   2048, 21.33 MiB [M], inside the 32 MiB infantry ceiling; **no new texture, no new material**.
4. **Base gear already on the men stays** and is never added twice (30 Oct: "gear already baked into a figure is not
   added twice"): the carried tube, the baseplate, the rounds, the round bag, the carbine.
5. **Nothing on the back** other than what is baked: a back item is buried in `fall` while `fall` is the old backward
   capture (§7, GH-1572). The Rifle Squad's items that ride the back (`radio_pack`, `radio_panel`, the long whip) are not
   used; the leader's radio goes on the chest (§5).
6. **Death debts** (the three carbines and the bag under the ground, §1) are **not fixed by this plan**; the kit adds none.
   Fixing them is the lead's call (§7, options named).
7. **Effort:** 6 to 8 days of builder time [E], at most 4 Opus high-effort review rounds, one Metal check (§6).
8. **Meshy credits: 0 planned, hard cap 0** (§10).

---

## 1. Today's `mortar_team` (measured)

Read from `art/meshes/mortar_team.glb` (8,156,904 B art; 1,815,736 B shipped, Draco) on `origin/dev` `80d45b60f`.

| Fact | Today | Tag |
|---|---|---|
| Men | 3 (`mtr_crew0` gunner, `mtr_crew1` assistant gunner, `mtr_no3` ammunition bearer); `hull.figures` 3, crew 3 | [M] GLB, [S] `data/units/kdf/mortar_team.json` |
| Height (top of the hair/helmet mesh, bind pose) | **1.750 / 1.830 / 1.780 m** (the provenance row's 1.75 / 1.83 / 1.78) | [M], [S] `docs/ASSET_PROVENANCE.md:246` |
| Builds | gunner +8 % across; assistant gunner -2 %; bearer's shoulders and chest +7 % (the lead's L1 ruling of 21 Nov, so the crew meets `crew_builds`' 3 % bar) | [S] provenance |
| Triangles | **36,627 file.** `boot` 3,792, `face` 519, `uniform` 24,926, `weapon` 7,390. A man: boot 1,264, face 173, uniform 8,258 / 8,329 / 8,339 | [M] |
| `weapon` role, by bone | carbines 1,280 / 1,233 / 1,260 (crew0 / crew1 / no3); the deployed set on `prop` 1,490; the carried tube `mtr_crew0_tube` 1,023; baseplate `mtr_crew1_plate` 304; one 60 mm round each for crew1 and no3 (400 each). The bag is in `uniform` on `mtr_no3_bag` | [M] |
| Meshes / skin / joints | 4 role meshes (`boot face uniform weapon`), 1 skin, **69 joints** (23 a man) | [M] |
| Binding | smooth, up to 4 influences: `uniform` 39,926 of 74,668 vertices have more than one, `face` 598 of 1,557; `boot` and `weapon` rigid | [M], `rl_skinned.binding: smooth` |
| Atlas | one JPEG **2048 x 2048**, 460,084 B, one `base_color`; **21.33 MiB** with mips (two thirds of the 32 MiB / 3072 px ceiling). Body bake in the top 2048 x 1536; the Meshy mortar's own bake in the strip under it; five texel blocks for the rounds and the bag | [M], [S] `mortar_team_gear.py` |
| Clips (8) | `down 0.042 s`, `fall 2.833`, `wreck 0.042`, `idle 2.333`, `fire 1.600`, `pinned 2.333`, `move 0.625`, `moveFire 0.625`. **No `kneel`** (`MOTION_TEAMS.mortar_team.kneel` false) | [M] |
| Gait | `rl_gait` stride 1.7016 m, cycle 0.625 s; `rl_motion` base `skinned-import` | [M] |
| Carbine | 0.845 / 0.824 / 0.824 m on its own weapon bone (global band 0.72 to 0.98); hangs in every living clip, the mortar is what the crew fires | [M], [S] `mesh_armed.test.ts:46` |
| Living clips on the ground | body and weapon lowest point: none under in `idle`, `fire`, `pinned`, `move`, `moveFire` | [M] |
| **Death: weapons under the ground** | `fall`: carbines **-257.4 / -286.3 / -276.0 mm**; `wreck`: -256.0 / -286.3 / -276.0. Three men, three rifles. In `fall` the body also dips: boots -20.5 mm, crew0 and crew1 `uniform` -56.7 / -57.3 mm (recovered to -1.9 mm on the corpse). `down` clear | [M]; the rifle lines are `WEAPON_UNDER` debt (GH-2680), `mesh_gait.test.ts:3915` |
| **Death: the bag** | the bearer's round bag (144 triangles in `uniform`) **-256.0 mm in `fall`, -240.7 mm in `wreck`**; his `uniform` reads the same. Recorded as `BONE_GEAR_UNDER` debt (GH-2695) | [M], `mesh_gait.test.ts:3613` |
| Source `.blend` | `art/src/units/mortar_team.blend` (tracked); the mortar part `art/parts/mortar_team/mortar.{glb,blend,jpg}` | [M] ls |
| Provenance | `inf_squad_f1` Meshy pilot body (preview `01a19787`, refine `01a1979f`, remesh `01a197a3`, 0 further credits); mortar part `01a0fae4`; rounds and bag in code (`tools/units/mortar_team_gear.py`) | [S] provenance row 246, 375 |
| Unit data | cost 209 / 18 s / pop 1, speed 0.65 tiles/s, `abilities: garrison, smoke`, weapon `mortar_60` (18 tiles, 4 rpm), **9 upgrade tiers**: armour 85 / 125 / 180; sensors 70 / 105 / 145 (tier 3 branches `spotting_scope`, `forward_observer`); firepower 105 / 155 / 220 | [S] unit JSON |
| Where fielded | named in 25 shipped missions; on the KDF doctrine menu (`data/doctrines/kdf.json:11`) | [M] grep |

**Rows and exemptions that name the file** (each must be re-read, none silenced; `mesh_gait.test.ts` line numbers):
- `validate_mesh_assets.py:351` `TEXTURED_INFANTRY_EXEMPT` (one baked material; no palette check) and `:2292` `GLOVE_BAKED_TONE`.
- `mesh_gait.test.ts`: facing (224); `ACTIVE_BOOT_VERTICES` `move` and `moveFire` 11,376 (881, 916); the crew's turn-to-the-tube
  rows (1360-1361); `FALL_FILES` (2466); the grounded rows (2627, 2691, 2855); `GROUNDED_DRAWN` standing `[crew0, crew1, no3, prop]`,
  walking `[crew0, crew1, no3]` (3014); `GEAR_BONES` `[tube, plate, crew1_round, bag, no3_round]` (3602); `WEAPON_DRAWN_IN_DEATH`
  (3772); `WEAPON_UNDER` (3915).
- `mesh_gun_length.test.ts:111-114` (three men, global band); `mesh_hand_census.test.ts:87,94`; `mesh_hand_holds.test.ts:98`
  (the object holds: crank, collar, rounds, carried tube) and `:248`; `mesh_hands.test.ts:184-197,204` (named hand deviations
  per man); `mesh_hold_station.test.ts:70`; `mesh_weapon_texels.test.ts:49,81`; `mesh_arm_pops.test.ts:188`;
  `mesh_armed.test.ts:46,133`; `mesh_gait.winding.test.ts:247`; `motion/teams.ts:159`; `mocap.py:149,190`.
- **Not in** `INFANTRY_KIT_TEAMS` (`kit-contract.ts:77`: `inf_squad`, `demo_squad`, `yahalom_squad`), `ELBOW_FIGURES`, `HANDS_TEAMS`.
- **Fixtures** exist for the frozen B7 crew (`tools/src/fixtures/mortar_team_crew_7dae29e2f.glb`, the claw hands). A new
  `mortar_team_unkitted_<sha>.glb` fixture is expected at build (§7).

---

## 2. The body route

**Route B (recommended, 0 credits): today's body.** It is the body the Rifle Squad kit was fitted to, so the fit
method is proven on it: shrink-wraps of the figure's own surface (`inf_kit_geo.py` `Wrap`), trimmed against the clips'
own keys (`inf_kit_fit.py` `PoseBank`, nothing deeper than 3.5 mm in any moving clip), the clash census at 4 mm
(`tools/inf_kit_clash.py`), real-world sizes at 1.00x (helmet devices 1.08x) [S, `mesh-units.md`, "Infantry kit"].
The Rifle Squad file carries 22,457 kit triangles on exactly this body [M, `kit_uniform` 15,015 + `kit_weapon` 7,442].

**Honest limits of reuse:**
- The three men are NOT the pilot: 1.75 / 1.83 / 1.78 m with a +8 % and a +7 % build. v7 parts are fitted per figure, so
  each of the three men needs his own wrap and his own trim. That is the work; it is not a new technique.
- The firing sides differ: the gunner's two fists are on the crank and the collar of the set (`OBJECT_HOLDS`), the
  assistant's and the bearer's are on rounds, and all three carbines hang. A Rifle-Squad part that sits on the
  support forearm or the carbine side can clash with a round or a tube the carbine never met. The first build step
  re-runs the clash census on the three men with the parts in place, at 0 credits, before any specialist is modelled.
- **A hold-station reopening:** GH-1573's per-man hold station reads the carbine's grip. With the carbine hanging and
  no firepower part on it, nothing here touches it (§7).

**Route A (a new Meshy body) is not offered.** The body is already the lead's Meshy pilot (GH-746) and was just
rebuilt on 20 Nov; a new body would reopen 36 gate rows (§1) and the hands pipeline for no gain the kit needs.

---

## 3. The men, heights and girth

| Man | Height | Build | Role in the kit (§5) |
|---|---|---|---|
| `mtr_crew0` gunner | **1.750 m** | +8 % across | the section leader: headset, hand radio, the sight unit's operator |
| `mtr_crew1` assistant gunner | **1.830 m** | -2 % | carries the baseplate on his back; the laser binoculars on his chest |
| `mtr_no3` ammunition bearer | **1.780 m** | shoulders and chest +7 % | carries the round bag on his back |

Unchanged. The three builds already clear the 3 % `crew_builds` bar [S, provenance]. A further change to a build would
open the shoulder seam on this body family (the Sarim plan's measured +9.7 to +26.9 mm on a 1.78 m build) [S]. GH-1573
(per-man hold station) stays at its current pinned values while no height or girth moves.

**Readability at play zoom 1** (`rts-art-direction` principles 1 and 4; the lead's 26 Oct ruling that kit must read at
zoom 1, "chunkier, bolder silhouettes per tier, within the budgets"). Shortfalls are printed, never grown (30 Oct). The
three men are the only KDF unit with a deployed 60 mm set beside them, so the SILHOUETTE already tells a Mortar Team
from a Rifle Squad; the kit's job is to say which tier. The tiers that read at zoom 1 are the ones on the head and the
trunk (carrier colour and helmet cover, headset, the scope on the set); the small items (aiming posts, a sight unit)
are expected to fail the zoom-1 floor and be printed as such [E]. `tools/inf_kit_floors.py` reads the floors; **not run here**.
Cloth value target: the pilot's coyote and olive texels of the team's own atlas; **no new colour**.

---

## 4. Triangles and the atlas

| | Today | Proposed worst case (every tier, superseded ones included) | Tag |
|---|---|---|---|
| Body and carbine, per man | 10,975 / 10,999 / 11,036 (boot 1,264, face 173, uniform 8,258 / 8,329 / 8,339, carbine 1,280 / 1,233 / 1,260) [M] | unchanged | [M] |
| Kit, per figure | 0 | crew0 **4,891**; crew1 **4,771**; no3 **4,471** | [E] §5 |
| Kit on the set (`prop`, tube) | 0 | 620 | [E] |
| **File** | **36,627** | 36,627 + 14,753 = **51,380** | [E] |
| Rifle Squad for comparison | 32,955 body + 22,457 kit = **55,412** [M] | | |
| Atlas | 2048 x 2048, 21.33 MiB | **unchanged**; colours are texels of the team's own atlas (5 x 5 blocks, dE76 2.4, deviations at most dE 6 and printed) | [S] 30 Oct |
| Shipped bytes | 1,815,736 | about +70 KiB, scaled from the Rifle Squad's measured +110,104 B for 22,457 kit triangles (`infantry-kit-shipped.test.ts:43`); the build adds this team's own `growthKiB` row, set at the measured growth rounded up | [E] |
| Draw calls | 4 role meshes | 4: parts pack into `kit_uniform` and `kit_weapon` hosts (+1 each, so up to 6) | [S] contract |

Only the HIGHEST tier of each (track, figure, slot, side) draws (`slot` supersession), so the DRAWN kit on a fully
upgraded figure is lower than the file's worst case above (the armour carrier is drawn once, not at three tiers).
**Mass cost:** `mortar_team` is in 25 shipped missions and on the KDF doctrine menu [M]. A fully kitted team DRAWS about
13,700 kit triangles (the highest tier of each slot: the file's 14,753 less the superseded night-vision mono), +37 % on a
36.6k base [E]; the census gate counts draw calls, not triangles (`pnpm perf:census`), and
`SkinnedMesh` does not instance. A per-mission total needs the placed counts: **not established here**; the build
measures the heaviest mission with `pnpm perf:memory` and the census, and prints it.

---

## 5. Base gear (what is baked) and the kit, track by track

### 5.1 Already on the figures, left alone

Carbine on the sling; the deployed set (`prop`, idle and fire); the carried tube and its folded bipod (crew0, walk), the
baseplate (crew1's back, 0.45 m), two 60 mm rounds (crew1, no3: 0.06 m across, 0.37 m long) and the bearer's bag
(0.40 x 0.30 x 0.20 m) [S, `mortar_team_gear.py`]. Real sizes, none enlarged.

### 5.2 The kit (a proposal; sizes are real-world estimates, **none sourced yet**; sourcing each is build step 1)

Every part: coyote / olive / glass texels of the team's own atlas; shrink-wrap or rigid on its host bone; soft goods in
`uniform`, devices in `weapon`; sized at 1.00x. Rows marked **v7** are the approved Rifle Squad library and take their
triangle rows from `V7_PART_TRIS` [S]; **new** rows are this plan's proposal.

| Track / tier (price) | What the patch buys | Item | Source | Where | Triangles | Zoom-1 read [E] |
|---|---|---|---|---|---|---|
| **Armour 1** (85) | +25 hp, +1 armour | plate carrier; helmet cover | v7 `carrier` 2,299; `helmet_cover` 64 | all three, spine; head | 2,363 each | reads (trunk colour) |
| **Armour 2** (125) | +52 hp, +2 | throat; groin; two deltoids | v7 `throat` 188, `groin` 220; deltoid 24 x 2 | all three | 456 each | partly |
| **Armour 3** (180) | +88 hp, +2 | yoke; two sleeves | v7 32; 40 x 2 | all three | 112 each | no (printed) |
| **Sensors 1** (70) | +0.07 optics, +1 sight | comms headset; night-vision mount; IR strobe | v7 `headset` 280 x 2 sides, `ir_strobe` 116; `nvg_mount` 40 (the shared table) | all three, head | 716 each | reads (head) |
| **Sensors 2** (105) | +0.14, +2 | mono night-vision on its mount; counterweight; hand radio on the chest | v7 `nvg_mono` 348, `counterweight` 140; **new** hand radio 0.16 x 0.08 x 0.04 m, front-left chest, 300 | NVG all three; radio crew0 only | 488 each; +300 crew0 | head reads |
| **Sensors 3** (145) | +0.23 / +0.14, +2 / +3 (by branch) | binocular night-vision (supersedes mono); **spotting scope** 0.30 x 0.07 m on a 0.5 m tripod beside the set (`spotting_scope`); **laser binoculars** 0.19 x 0.17 x 0.07 m on the assistant gunner's chest (`forward_observer`) | v7 `nvg_bino` 336; **new** scope 420 on `prop`; **new** binoculars 300 | NVG all three; scope on the set; binoculars crew1 | 336 each; 420; 300 | scope reads (a silhouette on the ground) |
| **Firepower 1** (105) | +0.03 accuracy, +2 pen | sight unit on a bracket at the tube's left (the mortar's collimating sight, 0.20 m) | **new** | set (`prop`); also on the carried tube while walking | 120 | no (printed) |
| **Firepower 2** (155) | +0.06, +5 | two aiming posts planted 0.8 m ahead of the baseplate, 1.2 m tall | **new** | set | 80 | the posts read as lines |
| **Firepower 3** (220) | +0.10, +8 | mortar ballistic computer: a rugged tablet 0.20 x 0.14 x 0.04 m on the gunner's chest strap | **new** | crew0, chest | 120 | no (printed) |

**What is not used, and why:** no red dot, LPVO, laser box, weapon light, suppressor, foregrip or magazine pouches (the
carbine is not `weapons[0]`; 30 Oct); no belt or grenade pouches (no fit to the hanging carbine, and the Sarim plan's
trunk-geometry failures were on a rigid body, not this one, so they are not expected here [E], but nothing needs them); no
`radio_pack`, `radio_panel` or `whip_long` (back items, §0 default 5). The leader's radio is the chest radio.

**Totals, worst case, file holding every tier** [E]: armour 2,931 per man; sensors 1,540 per man; crew0 also the chest radio
300 and the computer 120 (plus the sight 120, posts 80 and scope 420 on the set); crew1 also the binoculars 300. So crew0
**4,891**, crew1 **4,771**, no3 **4,471**, set 620, file **14,753** (§4). The three-bodies cap, 23,200, and the per-figure
cap, 7,200, hold with room [S, `kit-contract.ts`].

**Branches.** Both `spotting_scope` and `forward_observer` draw at sensors tier 3 (§0, question 2). Say so on the Garage
card if the lead agrees; the cost of the alternative is a contract change, not art.

---

## 6. Review rounds, the instruments and the Metal check

- **Reviews:** at most **4** Opus high-effort rounds, sheet by sheet (the Rifle Squad pilot had a fresh body to fit; this
  has a proven method on three scalings, but three men and a crew-served set to clear). Round 1 after the armour tier on
  all three men: carrier colour and fit, the clash census, the 64 px read against `inf_squad`. Then sensors, then
  firepower on the set. `tech-artist` reviews realism, readability and cost; `physics-reviewer` reads the gear sizes against
  the sourced real values; the builder does not judge its own output.
- **Instruments (all exist; none run here):** `tools/inf_kit_sheet.py` (tier grid), `inf_kit_garage.py` (turntable, four
  angles per the 15 Nov rule), `inf_kit_scene.py` and `inf_kit_stage.py`, `inf_kit_clash.py` and `inf_kit_pierce.py`
  (clash and pierce census), `inf_kit_floors.py` (zoom-1 floors), `inf_kit_texels.py` (the colour deviations),
  `inf_kit_standoff.py`; `tools/render_clip_pose.py` stills across every clip; `tools/src/perf/gait-captures.ts` for runtime behaviour.
- **Metal check, one:** a sandbox capture (`?sandbox=<map>` with a KDF force that fields the Mortar Team at tier 0 and at
  each track's top tier, deployed and walking) at min, default and max zoom, and the garage-style close-up from the review
  stills. Music off, one browser, own port, `--gpu=metal`; **a second run is asked of the manager first.** Garage close-ups at
  four turntable angles.

---

## 7. The work pose, the hold, fixtures, gates and follow-ups

**Work pose: none new.** The crew's clips (`idle`, `fire`, `pinned`, `move`, `moveFire`, the death pair) are authored in code
(`motion/mortar-crew.ts`) and never hand-posed. Kit parts ride bones; **the set's parts (`prop`) must go with the set**: the
motion pass packs the deployed mortar away on the walk, so the sight, the posts and the scope must be hidden with it, and the
sight rides the carried tube (`mtr_crew0_tube`) while walking. Whether the kit pass accepts `prop` and a gear bone as a part's
bone is **not established**; if it does not, that is a contract extension (named to the lead before it is made), not a
workaround.

**Fixture.** Today's file is the failing input for the kit's "parts are present" checks, so it is frozen as
`tools/src/fixtures/mortar_team_unkitted_<sha>.glb` (the `inf_squad_rigid_592ebbb19.glb` and `yahalom_squad_rigid_*`
precedent); the build greps for each reader first.

**Gates the kit meets** (re-read in the build, each verified, none silenced):
- `validate:meshes`, `mesh_roster.test.ts`, `mesh_gait.test.ts` (nothing under the ground in a living clip; the new parts
  inherit the rule), `infantry-kit-shipped.test.ts` (the node count, `kit_uniform` and `kit_weapon`, and the budget),
  `kit-contract.test.ts` (the per-part rows; a Mortar-only row table like `INFANTRY_KIT_TEAM_PART_TRIS`'s Yahalom entry holds
  the three new parts).
- **GH-2658 / GH-1572 (back gear in the death clips).** Today `BACK_GEAR` rows for this file are the baked bag and plate
  only. Any NEW item on the back would be buried in `fall` because `mortar_team`'s `fall` is still the **backward** capture
  (`mocap.py:149`, from `meshy_soldier`); `inf_squad` moved to the forward capture on 21 Dec (GH-2883) and its back lines then
  cleared. So the plan carries nothing on the back, and **a forward fall for `mortar_team` is a separate decision**, not
  assumed: it would use `tools/units/inf_squad_forward_fall.py` as a pattern, and by `inf_squad`'s own result it would
  make the carbines deeper (-362..-402 mm there), not shallower.
- **GH-2680 (weapon under the ground in a death clip).** The three carbines (-257 / -286 / -276 mm in `fall`) stay as the
  recorded debt; no kit part rides the carbine, so no new line. **Options for the lead if it wants them gone** (GH-2680's own
  list, each 0 credits, each a motion-pass change): release (the carbine leaves the hand and lands on the ground), pitch (the
  carbine is rotated flat on the corpse), hide (scale it out in `fall` and `wreck`, as 15 teams already do). I have not
  measured these on this file; each deletes six lines (three men, two clips) and each changes the death a player sees.
- **GH-2695 (gear bones).** The five gear bones stay; the bearer's bag (-256.0 / -240.7 mm) stays as debt. Any new kit part
  that binds to a gear bone (the sight on the carried tube) joins `GEAR_BONES` and the death-clip reads.
- **GH-1573 (per-man hold station)** and **GH-746 (squad rework, hands):** unchanged; no height, girth or hand moves.

**Exemptions:** `mortar_team` is already in `TEXTURED_INFANTRY_EXEMPT` and its TypeScript twin; the kit adds no material and
no texture. **Anything new goes back to the lead.** `IOU_LIMIT`, the fill minimum and the texture budget never move to pass.
Adding `mortar_team` to `INFANTRY_KIT_TEAMS` is the one list change, and it arrives with the per-part rows.

---

## 8. The gun band

The carbines read 0.845 / 0.824 / 0.824 m [M], inside the global **0.72 to 0.98 m** band; no kit part is added to them, so
no own band and no refine. The mortar itself is a Meshy part scaled to a 1.02 m tube [S, provenance row 375]: its length is
the set's, not the gun band's.

---

## 9. Follow-ups that apply

- The forward fall for `mortar_team` (above): a separate issue, with `inf_squad`'s measured trade in front of the lead.
- The three buried carbines and the buried bag: debt that predates this plan; the three options in §7.
- The Recon and Sniper plans (GH-3017, GH-3018) are the next two units of the order; neither shares a body with this one.
- `WEAPON_UNDER`'s two-sided pin means the day one of those lines is fixed, the test asks for the line to be deleted: that
  is the intended handshake, not a regression.

---

## 10. The build order, credits and the ledger

**Order:** a Mortar kit part table in `tools/units/inf_kit_parts.py` (a `Team` entry, as `demo_squad` and `yahalom_squad`
have) -> `tools/units/export_infantry_kit.py --team mortar_team` (Blender, from the SHIPPED GLB) -> `pnpm kit:meshes --
--teams --id=mortar_team` -> `pnpm encode:meshes` -> `assets/meshes/` -> the `.blend` re-saved (`art/src/units/mortar_team.blend`)
-> portraits (`tools/render_unit_portraits.py`) -> the fixture -> `docs/ASSET_PROVENANCE.md` row 246 gains the kit; no
`art/ATTRIBUTION.md` row (no Meshy part). Not in this pipeline: `export_mesh_team.py`, `pnpm hands:meshes`, `pnpm elbow:meshes`,
`pnpm motion:meshes` and `pnpm gait:meshes` (the file's motion is unchanged; the kit pass is the graft). Gate output verbatim in the PR:
`pnpm validate:meshes`, `npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts tools/src/meshes`.
Set `RL_BLEND_SOURCE_ROOT` for exports. Never `mathutils.noise`.

| Line | Planned | Hard cap |
|---|---|---|
| Kit parts (v7 library plus three new parts, all code and Blender) | **0** | **0** |
| New body | not offered | 0 |
| Part references | 0 | 0 |

**Inside the standing weekly budget of 500 credits** (nothing is spent). Rules: **every Meshy call, if the lead ever approves
one, is announced in the ledger with its credits before it is made**; `pnpm meshy -- estimate` first. Disclosure: the kit is
Blender and code written with an AI assistant, disclosed in the PR.

---

## Not established here (said plainly)

- Whether the kit pass accepts `prop` and `mtr_crew0_tube` as part bones (§5, §7).
- The fit of the v7 wraps on the +8 % and +7 % builds: the Rifle Squad numbers are for the pilot's own build.
- Every real-world size in §5.2 (hand radio, spotting scope, binoculars, sight unit, aiming posts, tablet) is an estimate; none
  has a source gathered yet.
- The silhouette IoU of the kitted Mortar Team against `inf_squad` (the gate renders in Blender; not run).
- The per-mission mass cost and the draw-call effect of the +2 hosts.
- The zoom-1 floors (`inf_kit_floors.py` not run).
- Whether the fall's body dip (boots -20.5 mm, uniform -57 mm in `fall`) is held by any gate: the below-ground census reads
  living clips and the weapon and gear lines, so a body dip in a death clip is read here but not found in a pin.
- The Metal check's force composition.
