# The Sniper Team figure and its kit: plan and numbers for the lead (GH-3018, part of GH-826)

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no GLB, no code and no data file changes with
this document (risk R6: the lead approves the numbers first). Written 22 Dec 2026 against `origin/dev` `80d45b60f`.
It follows the shape of `2026-12-20-militia-cell-kit-plan.md` (GH-2799) and is the last of three plans in the lead's
30 Oct order (Mortar, Recon, Sniper): `2026-12-22-mortar-team-kit-plan.md` (GH-3020) and
`2026-12-22-recon-team-kit-plan.md` (GH-3017) hold the shared method (review rounds, instruments, Metal check), which is
not repeated here.

Tags: **[M]** measured here, headless numpy on the shipped GLB with `2026-12-22-infantry-figure-measure.py` (report-only,
writes nothing; this plan adds its `--extents` option), **[E]** estimate, **[S]** sourced (a file, a ruling or a plan
section named). Domain skills used: `rts-art-direction` and `infantry-movement`. Fictional faction: KDF; no insignia, patch,
flag or text on any part.

**A reviewer measures two figures again** (the unit has two men): `python3 docs/superpowers/plans/2026-12-22-infantry-figure-measure.py
art/meshes/sniper_team.glb --pose=bind --clips` and the same with `--pose=idle --extents` for the prone bodies. Cross-check
against the repository's own gate: the prone rifle's lowest point reads **0.000 m** (`y 0.000..0.514`), the exact figure
`mesh_gait.test.ts:3744` pins ("`snp_a_death_root`'s rifle 0.0: it rests ON the ground"), and the file's 8,450 triangles are
the sum of its parts (§1).

---

## 0. The questions for the lead, and the plan's defaults

**What decides this plan.** `sniper_team` is not a standing squad. It is **two figures with two bodies each**: a standing
walker, drawn only in `move` and `moveFire`, and **the same Meshy man laid on his chest as ONE rigid bone** (`snp_a_death_root`,
`snp_b_death_root`), drawn in every other clip (`idle`, `fire`, `pinned`, `down`, `wreck`), the prone rifle and the spotter's
glasses on the same bone [M; S, `rig.py:1771`, provenance row 1962]. That has two consequences:

- A kit part bound to a prone twin is bound to the SAME bone as the body, in clips that are one frame long (0.042 s). **There is
  nothing to clash with, by construction.** The standing walker is the only body where an arm or a leg can swing into a part.
- **No Meshy route and no skinned-body route is offered**: the Rifle Squad pilot body has no prone capture, and a new prone
  figure is a new sculpt and a new pose gate, which failed twice on two other units this month [S, the Recon plan §2]. Today's
  figure is the lead's B7/B8 art, kept.

**Questions for the lead (each has a default):**

1. **Per-body budget.** The 30 Oct ruling set a **1,200** cap "per visible body for the posture twins" [S], written against the
   pre-9 Nov cap. The measured need is **1,576** triangles on the heaviest body (§4). Default: **ask for 1,600 a body and 4,700 in
   the file**, inside today's contract (7,200 and 23,200). At the literal 1,200 the spotter's radio pack and the shooter's second
   optic drop out (§5) and the rest stands.
2. **No plate carrier.** The Rifle Squad's `carrier` is 2,299 triangles; the prone body it would cover is **1,717** `uniform`
   triangles. Default: **armour reads as the helmet cover, throat, deltoids, sleeves and yoke only** (412 a body), and the lead
   says whether that is "visible" enough for three armour tiers on a man lying down.
3. **The two third-tier branches** (`match_optic`, `tungsten_core`) **cannot be told apart by the kit**, which reads one tier number
   per track (`effectiveKitTiers`, `upgrade-prepass.ts:84`) [M, read]. Default: tier 3 draws **both** items. A contract change
   (a branch id on a part) is the alternative and is not priced here.

**Defaults:**

1. **Order:** unit 7 of the GH-826 order [S, 30 Oct].
2. **Body:** today's two bodies and their clips, unchanged; the kit is rigid parts bound to existing bones. Heights, girth and builds
   unchanged (§3).
3. **Budget:** at most **1,600 triangles on a visible body and 4,700 in the file** worst case [E]; atlas unchanged, **2048 x 1024,
   10.67 MiB** [M]; no new texture or material.
4. **Special cases already approved on 30 Oct** [S]: the prone body keeps its kit; the sensors go on the scope and the spotter; the
   spotter's whip is laid back at 0.85 m; **firepower kit on `weapons[0]` only** (`amr`, the prone rifle); **gear already baked is
   not added twice.**
5. **No weapon under the ground:** every part on the prone rifle must read at or above y = 0; the rifle's own reading is exactly
   0.0 today (§7).
6. **Effort:** 3 to 4 days of builder time [E], at most 3 Opus high-effort review rounds, one Metal check.
7. **Meshy credits: 0 planned, hard cap 0.**

---

## 1. Today's `sniper_team` (measured)

Read from `art/meshes/sniper_team.glb` (1,401,724 B art; 572,192 B shipped, Draco) on `origin/dev` `80d45b60f`.

| Fact | Today | Tag |
|---|---|---|
| Men | 2: `snp_a` the shooter, `snp_b` the spotter (`hull.figures` 2, crew 2). **Two clones of ONE Meshy figure** | [M], [S] unit JSON |
| Standing height | **1.7800 m both** (bind pose; 1.76 to 1.83 m during the crawl, `move` t=0) | [M] |
| Prone body (idle, bind spacing) | snp_a: **2.48 m long** with the rifle (x -0.718..1.759), 0.73 m high, 1.02 m wide; snp_b: 2.00 m long (x -1.058..0.946), 0.73 m high | [M] `--pose=idle --extents` |
| Prone rifle | **1.24 m long** (x 0.519..1.759), 501 triangles, lies on the ground (y 0.000..0.514) | [M] |
| Spotter's glasses | 63 triangles (`metal`), 0.19 m, on the ground at his face | [M] |
| Triangles | **8,450 file.** `boot` 540, `face` 52, `metal` 75, `uniform` 7,156, `weapon` 627. Standing man: boot 135, face 13, uniform 1,861, a stowed carbine 63 (`weapon`, 0.43 m, on `spine`); the spotter also 12 `metal` on the head. **Prone twin:** boot 135, face 13, uniform **1,717**, plus the rifle 501 (`snp_a`) or the glasses 63 (`snp_b`) | [M] |
| Meshes / skin / joints | 5 role meshes, 1 skin, **36 joints** (18 a man: a standing rig and one prone bone) | [M] |
| Binding | rigid: 0 of 14,309 `uniform` vertices have a second influence | [M] |
| Atlas | one JPEG **2048 x 1024**, 283,498 B; **10.67 MiB** with mips | [M] |
| Clips (7) | `down 0.042 s`, `fire 0.042`, `idle 0.042`, `move 0.667`, `moveFire 0.667`, `wreck 0.042`, `pinned 0.042`. **No `kneel`, no `fall`** | [M] |
| Gait | `rl_gait` stride 0.920 m, cycle 0.667 s (`CRAWLERS`: the boots drag; the slowest unit, 0.45 tiles/s); `rl_motion` base `13f667ff`; `rl_elbow` on both men | [M], [S] `gait-pass.ts:215` |
| Hands | none separable: "arms welded to the torso" | [S] `mesh_hand_census.test.ts:59` |
| Clips on the ground | nothing under the ground in any of the 7 clips | [M] |
| Death | `down` and `wreck` are the SAME prone build, closed up (`close` 0.24 to 0.12): no corpse twin, no `fall`. The rifle reads **0.0 mm** exactly | [S] `teams.py`, `rig.py:1771`; [M] |
| Source | `art/meshy/sniper-team-20261001-01a0f8a1/` holds `task.json` and a thumbnail only; **`model.glb` is not in the repo**; **no `.blend` is tracked**; the rifle part `art/meshy/sniper-team-rifle-20261002-01a0fae{0,2,4}/` likewise | [M] ls |
| Provenance | Meshy preview `01a0f89a-112b`, refine `01a0f89a-d374`, remesh `01a0f8a1-15c0` at 1,500; rifle and scope B8 `sniper_team_rifle`; `import_meshy_crew_team.py` | [S] provenance rows 247, 1962 |
| Unit data | cost 260 / 20 s / pop 1, speed 0.45 tiles/s, sight 16, `thermal: true`, `abilities: mark_target, garrison`, weapon `amr` (15 tiles, 260 damage, ground and air), **Store unlock 380 at ROE rating 80**, **tracks armour 105 / 155 / 220, sensors 85 / 130 / 180, firepower 130 / 195 / 275 (tier 3 branches `match_optic`, `tungsten_core`)** | [S] |
| Where fielded | named in 20 shipped missions; on the KDF air-mobile doctrine pick (`data/doctrines/picks/kdf_airmobile.json:13`) | [M] grep |

**Rows and exemptions that name the file** (re-read at build, none silenced; `mesh_gait.test.ts` lines):
- `validate_mesh_assets.py:351` (`TEXTURED_INFANTRY_EXEMPT`); `mesh_ownership.test.ts:126-137` (`TEAM_MESH_OWNER["sniper_team"]` is
  `import_meshy_crew_team.py`); `gait-pass.ts:215` (`CRAWLERS`) and `gait-pass.test.ts:133-137`; `elbow-pass.ts:52`; `motion/teams.ts:243`.
- `mesh_gait.test.ts`: facing (218, 537); `ACTIVE_BOOT_VERTICES` `move` and `moveFire` **332** (859, 909); the boot-lift rows
  -0.012 (1007-1008); the rig lists (1221, 1538); the `down`, `fire`, `idle`, `pinned` census, 2 men each (1674-1681); the weapon
  axis exemption `WEAPON_ON_SPINE` (1912); the grounded rows (2632); `GROUNDED_DRAWN` standing `[snp_a_death_root,
  snp_b_death_root]`, walking `[snp_a_root, snp_b_root]` (3044); `WEAPON_DRAWN_IN_DEATH` `['snp_a_death_root']` (3774).
- `mesh_hand_census.test.ts:59`; `mesh_hand_holds.test.ts:138`; `mesh_fragments.test.ts:59`; `mesh_elbow.test.ts:35`.
- **Not in** `INFANTRY_KIT_TEAMS` (`kit-contract.ts:77`) or `HANDS_TEAMS`. **No GH-2680 or GH-2695 row** (the rifle reads 0.0, not under).

---

## 2. The body route

**Only Route A is offered: today's two bodies, 0 credits.** The kit is rigid parts bound to bones that already exist:

| Where it sits | Bone | Clips that draw it | Fit risk |
|---|---|---|---|
| the prone body, head, shoulders and back | `snp_<a|b>_death_root` (the whole prone body is ONE bone) | `idle`, `fire`, `pinned`, `down`, `wreck` | none: same bone, one frame; **heights above the ground are the only check** |
| the prone rifle (firepower, shooter's sensors) | `snp_a_death_root` | the same five | none |
| the standing walker, head and back | the standing head and spine bones | `move`, `moveFire` | small items only: the arms swing past the trunk, so the clash census runs on this body alone |

**Why no carrier, and why parts rather than wraps.** The v7 soft goods are shrink-wraps of the figure's OWN surface, designed for
a smooth-skinned body with real surface density. The standing walker's `uniform` is 1,861 triangles and the prone body's 1,717; a
wrap projected onto that is faceted and its fit on a rigid body is the failure the Sarim sibling met (GH-2690: 18 to 74 mm
floating or piercing) [S, Militia plan §2]. So the plan uses **the library's small hard parts and helmet items at their v7 rows**
and builds the rest as small new parts, and leaves out the carrier (§0 question 2).

**What a different body would cost, said plainly** [E]: the skinned importer builds standing figures only; a prone skinned
clip does not exist in `tools/units/mocap.py`; a new Meshy prone figure repeats the B7 preview (which "came AIMING its carbine,
arms up on the gun, no ghillie hood" [S, provenance]) and the cut-and-lay method. **No credits are planned or capped here** (cap 0); if the lead
wants a new body it is a separate plan with its own numbers.

**Provenance and disclosure.** The kit is Blender and code written with an AI assistant, disclosed in the PR; no Meshy part, so no
`art/ATTRIBUTION.md` row.

---

## 3. The men, heights and girth

| Man | Standing | Prone (idle spacing) | Role |
|---|---|---|---|
| `snp_a` shooter | **1.780 m**, 0 % | 2.48 m with the rifle, 0.73 m high | the `amr` gunner |
| `snp_b` spotter | **1.780 m**, 0 % | 2.00 m, 0.73 m high | the spotter, glasses at his face |

Unchanged: two clones, no build change. A pair of builds needs at least 5 % between the men to clear `crew_builds`' rule, and the
only measured result on a rigid body's seam (Sarim: +9.7 to +26.9 mm) is the reason to leave it [S]. The 26 Oct "unarmed figures
(… `snp_b`) wait for body variety in GH-746" [S] stays waiting: the spotter holds glasses, not a weapon, in the prone clips, and carries
the stowed carbine on the walk.

**Readability at play zoom 1** (the lead's 26 Oct ruling: kit reads at zoom 1; shortfalls printed, never grown). The camera sees
the prone men from above and behind: the back, the shoulders and the rifle read; the sides do not. The tiers that should read at zoom
1 are the ones on the rifle (long, high contrast against the ground) and the spotter's radio (a block on the back with a whip);
armour parts on a prone man are expected to fail the floor and be printed [E]. `tools/inf_kit_floors.py` reads the floors; **not run here**.

---

## 4. Triangles and the atlas

Counts per VISIBLE body, worst case with every tier (the file holds superseded tiers; a body draws the highest of each slot) [E]:

| Visible body | Body today | Kit worst case | Which tiers |
|---|---|---|---|
| `snp_a` prone | 1,717 + 135 + 13 + rifle 501 = 2,366 | **1,262** | armour 412; sensors 350 (clip-on thermal 150, second optic 200); firepower 500 |
| `snp_a` standing | 1,861 + 135 + 13 + carbine 63 = 2,072 | **412** | armour only (the shooter's sensors are on the scope) |
| `snp_b` prone | 1,717 + 135 + 13 + glasses 63 = 1,928 | **1,576** | armour 412; sensors 1,164 (headset side and rangefinder 400, tripod scope 220, radio pack and whip 544) |
| `snp_b` standing | 1,861 + 135 + 13 + 12 + carbine 63 = 2,084 | **1,356** | armour 412; sensors 944 (400, 544) |
| **File** | **8,450** | **4,606** | about **13,056** triangles all kitted |

| | Today | Proposed | Tag |
|---|---|---|---|
| Atlas | 2048 x 1024, 10.67 MiB | **unchanged**; colours are 5 x 5 texel blocks of the team's own atlas (dE76 2.4; deviations at most dE 6, printed) | [S] 30 Oct |
| Shipped bytes | 572,192 | about +25 KiB (the Rifle Squad's +110 KiB was for 22,457 kit triangles); a `growthKiB` row of the team's own, set at the measured growth | [E] |
| Draw calls | 5 role meshes | 5 + up to 2 kit hosts (`kit_uniform`, `kit_weapon`) | [S] |

**Mass cost:** in 20 shipped missions [M]; +2 skinned draw calls a unit (`SkinnedMesh` does not instance) is the whole cost, and
the census gate counts draw calls. A per-mission total needs the placed counts: **not established here**; the build prints it
(`pnpm perf:memory`, the census).

---

## 5. The kit, track by track

Every part: texels of the team's own atlas, real-world size at 1.00x, rigid on one bone. **v7** rows are the Rifle Squad library at
their `V7_PART_TRIS`; **new** rows are this plan's proposals, real-world sizes **not yet sourced** [E].

| Track / tier (price) | What it buys | Item | Source | Where | Triangles |
|---|---|---|---|---|---|
| **Armour 1** (105) | +21 hp, +1 armour | helmet cover | v7 table 64 | all four bodies, head | 64 |
| **Armour 2** (155) | +45 hp, +2 | throat; two deltoids | v7 188; 24 x 2 | all four | 236 |
| **Armour 3** (220) | +75 hp, +2 | yoke; two sleeves | v7 32; 40 x 2 | all four | 112 |
| **Sensors 1** (85) | +0.13 optics, +1 sight | one earcup of the headset; laser rangefinder on the glasses | v7 280 (one side); **new** 120 | spotter, standing and prone | 400 |
| **Sensors 2** (130) | +0.24, +2 | clip-on thermal sight on the scope (0.25 m); tripod spotting scope (0.30 m) | **new** 150; **new** 220 | shooter prone rifle; spotter prone, on the ground beside him | 150; 220 |
| **Sensors 3** (180) | +0.40, +3 | fused day/night optic on the rifle (supersedes the clip-on); radio pack with the long whip **laid back at 0.85 m** | **new** 200; v7 514 + 30 | shooter prone; spotter, standing and prone, on the back | 200; 544 |
| **Firepower 1** (130) | +0.03 accuracy, +4 pen | muzzle brake (0.12 m); cheek riser (0.15 m) | **new** 90, 60 | prone rifle | 150 |
| **Firepower 2** (195) | +0.06, +7 | scope sunshade and lens covers (0.12 m); five-round magazine box beside the rifle | **new** 80, 90 | prone rifle | 170 |
| **Firepower 3** (275) | +0.10 / +0.06 and +7 / +11 (by branch) | `match_optic`: ring set and parallax turret (0.14 m); `tungsten_core`: an ammunition box with three tall rounds (0.20 x 0.12 x 0.08 m) | **new** 110; **new** 70 | prone rifle | 180 |

**Not used:** no carrier, groin, belt or pouches on the prone bodies (hidden by the pose and over budget); no night-vision on the
shooter's head (the 30 Oct ruling puts his sensors on the scope); no weapon item on the standing walker's stowed carbine (firepower
is `weapons[0]` only, the `amr`, and the `amr` is the prone rifle).

**At the literal 1,200 per body** the spotter's radio pack (544) and the shooter's second optic (200) drop, leaving the heaviest body at
1,032 and the file at 3,318 [E] (4,606 less the pack on both spotter bodies, 2 x 544, and the second optic, 200); **the radio pack is the item the lead trades.**

**Branches.** `match_optic` and `tungsten_core` both draw at firepower tier 3 (§0, question 3).

---

## 6. Review rounds, instruments and the Metal check

The Mortar plan §6's instruments (`tools/inf_kit_sheet.py`, `inf_kit_garage.py`, `inf_kit_floors.py`, `inf_kit_texels.py`,
`render_clip_pose.py`, `gait-captures.ts`) and its method. Differences:
- At most **3** Opus high-effort rounds (two bodies, rigid parts, no wrap). Round 1: the prone twins from the play camera (above and
  behind), the rifle read against the ground, the spotter's pack. `tech-artist` reviews realism, readability and cost; `physics-reviewer`
  the real sizes (the AMR's length, the optics).
- **Metal check, one:** a sandbox capture of a KDF force with the Sniper Team at tier 0 and top tier, prone and walking, min /
  default / max zoom; plus Garage close-ups at four turntable angles of the prone pose. Music off, one browser, own port,
  `--gpu=metal`; **a second run is asked of the manager first.**

---

## 7. The work pose, the hold, fixtures, gates and follow-ups

**Work pose: none.** Prone is the living pose, the walk is a crawl-stand clip; both are authored in code (`rig.py`'s sniper rest and
`build_sniper_clips`), never hand-posed. Parts ride existing bones; nothing in a clip changes.

**Fixture.** Today's file is the failing input for "the kit parts are present": frozen as `tools/src/fixtures/sniper_team_unkitted_<sha>.glb`
(the `inf_squad_rigid_*` precedent). The build greps for each reader first.

**Gates the kit meets** (re-read, each verified, none silenced):
- **GH-2680 (weapon under the ground), the critical one here.** The prone rifle is pinned at **exactly 0.0** with no tolerance, so a
  0.1 mm sink fails (`mesh_gait.test.ts:3744`). Every part on the rifle and the body must read at or above y = 0: parts that touch
  the ground (the bipod-side items, the magazine box, the ammunition box, the tripod feet) are placed **at least 1 mm above** it, so no
  reading is exactly 0 and none is negative. The census reads the new parts the way it reads the rifle.
- **GH-1572 / GH-2658 (back gear in death clips).** The spotter's radio pack is a back item. On the prone twin it lies on his back,
  above the ground (a prone man's back faces up); on the standing walker it is hidden with the walker in `down`/`wreck`. The twin has
  no backward fall, so the burial the Rifle Squad had does not apply [M: no `fall` clip]; `BACK_GEAR` rows for the file are added.
- **GH-2695 (gear bones):** none; no part gets a bone of its own.
- `validate:meshes`, `mesh_roster.test.ts`, `mesh_gait.test.ts` (nothing under the ground in a living clip; `ACTIVE_BOOT_VERTICES` 332
  unchanged: no boot vertex is added), `infantry-kit-shipped.test.ts` (a per-team `growthKiB` row), `kit-contract.test.ts` (rows for
  the new parts).
- **GH-1573 (hold station):** unchanged; no firing hand, no carbine grip moves. **GH-746:** not in scope.

**Exemptions:** `sniper_team` stays in `TEXTURED_INFANTRY_EXEMPT` and its TypeScript twin; no new material or texture. The unit joins
`INFANTRY_KIT_TEAMS` with its per-part rows. Whether the kit contract accepts the prone body's `death_root` bone and the standing
walker's bones as part bones is **not established**; if it does not, that is a contract extension named to the lead before it is
made. **Anything new goes back to the lead.** `IOU_LIMIT`, the fill minimum and the texture budget never move to pass.

---

## 8. The gun band

The global 0.72 to 0.98 m band (`mesh_gun_length.test.ts`) reads the skinned teams only. The prone `amr` is **1.24 m** [M], a sniper
rifle, and outside any band by its nature; the stowed carbine on the walker is 0.43 m [M] and is a compact weapon, not a rifle. **No
band is claimed for either**, no refine, and no kit part lengthens the prone rifle past the muzzle brake's 0.12 m (the plan states that
length so a reviewer can check it: 1.24 + 0.12 = 1.36 m, inside a real anti-materiel rifle's 1.3 to 1.4 m [E, unsourced here]).

---

## 9. Follow-ups that apply

- The B7 `model.glb` for `sniper_team` is not in the repo, so a rebuild from source is impossible; the kit is a graft on the shipped
  bytes, as the Militia plan's. The missing `.blend` is closed by saving `art/src/units/sniper_team.blend` in the build.
- GH-746's body variety for `snp_b` remains open and unrelated to the kit.
- The three plans (Mortar, Recon, Sniper) can share one `kit-contract.ts` extension if the bone question (§7) needs one.

---

## 10. The build order, credits and the ledger

**Order:** a Sniper `Team` entry in `tools/units/inf_kit_parts.py` (rigid parts on named bones) -> `tools/units/export_infantry_kit.py
--team sniper_team` (Blender, from the SHIPPED GLB) -> `pnpm kit:meshes -- --teams --id=sniper_team` -> `pnpm encode:meshes` ->
`assets/meshes/` -> the `.blend` -> portraits (`tools/render_unit_portraits.py`) -> the fixture -> `docs/ASSET_PROVENANCE.md` row 247
and 1962 gain the kit. Not in this pipeline: `import_meshy_crew_team.py`, `pnpm motion:meshes`, `pnpm gait:meshes`, `pnpm hands:meshes`,
`pnpm elbow:meshes` (the clips do not change). Gate output verbatim in the PR. Set `RL_BLEND_SOURCE_ROOT` for exports. Never
`mathutils.noise`.

| Line | Planned | Hard cap |
|---|---|---|
| Kit parts (v7 rows plus new parts, code and Blender) | **0** | **0** |
| New body | not offered | 0 |
| Part references | 0 | 0 |

Inside the standing weekly budget of 500 credits (nothing is spent). **Any Meshy call, if the lead ever approves one, is announced in the
ledger with its credits before it is made**; `pnpm meshy -- estimate` first.

---

## Not established here (said plainly)

- Whether the kit contract accepts `death_root` and the standing walker's bones as part bones.
- Every real-world size marked **new** (clip-on thermal sight, tripod scope, fused optic, muzzle brake, cheek riser, sunshade, magazine
  box, match rings, ammunition box): estimates, none sourced yet; the AMR's real length is quoted from memory and marked unsourced.
- The standing walker's clash census with a radio pack on the back (the arms swing; not run).
- What the 63-triangle stowed carbine on each walker is (it reads 0.43 m on its own bone); the plan adds nothing to it.
- The zoom-1 floors, the silhouette IoU against the Rifle Squad and the Recon Team, and the per-mission mass cost (20 missions).
- The Metal check's force composition.
