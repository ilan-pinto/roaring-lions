# The Recon Team figure and its kit: plan and numbers for the lead (GH-3017, part of GH-826)

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no GLB, no code and no data file changes with
this document (risk R6: the lead approves the numbers first). Written 22 Dec 2026 against `origin/dev` `80d45b60f`.
It follows the shape of `2026-12-20-militia-cell-kit-plan.md` (GH-2799) and is the second of three plans in the lead's
30 Oct order (Mortar, Recon, Sniper): `2026-12-22-mortar-team-kit-plan.md` (GH-3020) is its closest sibling and its
instruments and review method are not repeated here.

Tags: **[M]** measured here, headless numpy on the shipped GLBs with `2026-12-22-infantry-figure-measure.py` (report-only,
writes nothing), **[E]** estimate, **[S]** sourced (a file, a ruling or a plan section named). Domain skills used:
`rts-art-direction` and `infantry-movement`. Fictional faction: KDF; no insignia, patch, flag or text on any part.

**A reviewer measures three figures again:** `python3 docs/superpowers/plans/2026-12-22-infantry-figure-measure.py
art/meshes/recon_zikit.glb --pose=bind --clips`. Its heights and triangle sums reconcile with the file's own totals (7,997 =
three men's 5,487 + the rifle 108 + the whip 20 + the tripod 72 + three corpses 2,310) and with `mesh_gait.test.ts`'s
`ACTIVE_BOOT_VERTICES` row for the file (498 boot vertices, 166 a man [M]).

---

## 0. The questions for the lead, and the plan's defaults

**What decides this plan.** The three shipped infantry kits (`inf_squad`, `demo_squad`, `yahalom_squad`) all sit on SMOOTH-SKINNED
Meshy bodies (up to 4 influences a vertex, `uniform` 14,645 to 24,818 triangles). **`recon_zikit` is a RIGID cut of one Meshy
figure, three times** (1,697 `uniform` triangles a man, 0 vertices with a second influence [M]). The one measured attempt to fit
trunk gear to a rigid Meshy body, `sarim_rifles` in GH-2690, floated or pierced every trunk item by 18 to 74 mm and, with
workarounds, cost 2.1 times the whole gear budget for a carrier and a belt [S, Militia plan §2 and §5.2]. So the body route
is the first decision, and the rest follows from it.

**Questions for the lead (each has a default):**

1. **Body route.** **B (recommended, 0 credits): put the Recon Team on the Rifle Squad's skinned pilot body in three scalings**, as
   the Mortar + Spike uplift did on 20 Nov, with its radio whip, its tripod scope and its kneel kept as code-built parts. This is
   also what the 26 Oct ruling asked for ("unarmed figures (… `zk_radio`, `zk_spot` …) are fixed with body variety in GH-746"), and
   it gives all three men the suppressed carbine the unit's data already says it carries (today two of three hold nothing).
   **A-lite (0 credits): keep today's rigid body**, paint and head devices only, specialists on the `prop` set (§2). **C (a new
   Meshy body, priced, not recommended): 40 planned, hard cap 60** (§2).
2. **The death.** Route B brings a `fall` clip the file does not have. Default: **the same death `inf_squad` got on 21 Dec (GH-2883):
   the forward capture, then `wreck` its last frame.** The lead accepted its measured trade there ("ruling A"): back gear clears
   the ground, the carbine ends muzzle-down at -362 to -402 mm [S, `mesh-units.md`, GH-2883]. The three new `WEAPON_UNDER` lines
   are then debt of the same kind, **named to the lead, not silent**.
3. **Three builds** (§3): default the pilot's own scalings, 1.84 / 1.78 / 1.72 m.

**Defaults:**

1. **Order:** unit 6 of the GH-826 order [S, 30 Oct]. After the Mortar plan; no code dependency.
2. **Body:** Route B. Kit tracks: **two** (`sensors`, `armour`); **`recon_zikit` has no firepower track** [S, unit JSON], so no
   firepower kit exists to design.
3. **Specialists approved on 30 Oct** [S]: a thermal sight and rangefinder, a satellite antenna and a drone case. All three are used (§5).
4. **Budget:** kit at most **5,500 triangles on a figure and 15,000 in the file**, worst case with superseded tiers [E].
   Atlas: the pilot's, 2048 x 2048, 21.33 MiB [M on `inf_squad`], inside the 32 MiB ceiling; no new texture or material.
   The file's own atlas today is 1024 x 1024, 5.33 MiB [M]; Route B raises the file's texture memory by 16 MiB, which is a
   ratchet move **named to the lead**, not slipped in.
5. **Gear already baked is not added twice** [S, 30 Oct]: the radio pack on the radio man's back, the whip, the tripod scope.
6. **Effort:** 7 to 9 days of builder time [E], at most 4 Opus high-effort review rounds, one Metal check (the Mortar plan §6's
   method, same instruments).
7. **Meshy credits: 0 planned, hard cap 0** for Route B or A-lite. Route C: 40 planned, hard cap 60.

---

## 1. Today's `recon_zikit` (measured)

Read from `art/meshes/recon_zikit.glb` (2,011,724 B art; 1,213,968 B shipped, Draco) on `origin/dev` `80d45b60f`.

| Fact | Today | Tag |
|---|---|---|
| Men | 3: `zk_rifle`, `zk_radio`, `zk_spot` (`hull.figures` 3, crew 4). **Three clones of ONE Meshy figure** | [M] GLB, [S] unit JSON, `import_meshy_zikit_team.py` |
| Height (body top) | **1.7800 m all three**; face 1.508 to 1.744 m; same girth; the radio man's whip top at **2.044 m** | [M] |
| Triangles | **7,997 file.** `boot` 324, `face` 72, `metal` 92, `uniform` 7,401, `weapon` 108. A man: boot 108, face 24, uniform 1,697. The rifle (`zk_rifle` only) 108; the whip (`zk_radio`) 20; the tripod and scope (`prop`) 72; **three corpses 770 each** (2,310 on the `death_root` bones) | [M] |
| Meshes / skin / joints | 5 role meshes, 1 skin, **56 joints** | [M] |
| Binding | rigid: **0 of 15,402 `uniform` vertices have a second influence** (every role mesh) | [M] |
| Atlas | one JPEG **1024 x 1024**, 156,687 B, one material; **5.33 MiB** with mips | [M] |
| Clips (10) | `down 0.042 s`, `fire 0.25`, `idle 1.333`, `move 0.667`, `moveFire 0.667`, `wreck 0.042`, `kneel 1.333`, `kneelIn 0.2`, `kneelOut 0.2`, `pinned 1.333`. **No `fall`** | [M] |
| Gait | `rl_gait` stride 1.874 m, cycle 0.667 s; `rl_motion` base `working tree`; `rl_elbow` on `zk_radio`, `zk_spot` | [M] |
| Carbine | the `rig.py` kit rifle, `zk_rifle` only: 108 triangles, **0.932 m** on its own bone (the global 0.72 to 0.98 m band reads skinned teams only, so this is not gated) | [M] |
| Hands | open black claws on a black vest; two of three men hold nothing | [S] `mesh_hand_census.test.ts:56` |
| Living clips on the ground | body lowest point: none under, in all 10 clips (the corpses too) | [M] |
| Death | `down` and `wreck` show a separate 770-triangle prone corpse per man and hide the living; **no weapon or gear under the ground** (none read under) | [M] |
| Source | `art/meshy/recon-zikit-20260930-01a0f346/model.glb` (11.9 MB) **is committed**, with the preview and refine `task.json`; **no `.blend` is tracked** (`art/src/units/` has none) | [M] ls |
| Provenance | Meshy preview `01a0f343` (a-pose), refine `01a0f344` (2k), remesh `01a0f346` at 1,500 (1,541); `import_meshy_zikit_team.py`, `rig.py` | [S] `docs/ASSET_PROVENANCE.md:1314` |
| Unit data | cost 290 / 22 s / pop 1, speed 0.9 tiles/s, `thermal: true`, sight 14, `abilities: mark_target, mark_tunnel, garrison`, weapon `suppressed_carbines` (6 tiles), **Store unlock 4,250**, **tracks `sensors` 120 / 180 / 250 and `armour` 120 / 180 / 250**, no firepower | [S] |
| Where fielded | 3 shipped missions (`bir_tarsha_1_recon`, `bir_tarsha_5_subterranean`, `jurf_nadi_1_recon`) and the Store | [M] grep |

**Rows and exemptions that name the file** (re-read at build, none silenced):
- `validate_mesh_assets.py:343` (`TEXTURED_INFANTRY_EXEMPT`); `mesh-catalogue.ts:200`; `render_unit_portraits.py:93,122`.
- `mesh_gait.test.ts`: `ACTIVE_BOOT_VERTICES` `move` and `moveFire` 498 (889, 922); the rig lists (1218, 1535); the `down` census, 3 men
  (1669-1671); the pinned-head deviation `zk_rifle_head 0.0149` (1731); the weapon axis, 1 figure, clips `fire`, `moveFire`, `kneel`
  (1880); `WEAPON_IDLE_ELEVATION_DEG` -30 (2099); the grounded and kneeler rows (2200, 2629, 2857); `GROUNDED_DRAWN` standing
  `[prop, zk_radio, zk_rifle, zk_spot]`, walking the three men (3008).
- `mesh_hand_census.test.ts:56`; `mesh_hand_holds.test.ts:135`; `mesh_fragments.test.ts:56`; `mesh_armed.test.ts:52`
  ("radio operator: a radio, no rifle"; "spotter: nothing in hand"); `elbow-pass.ts:57` and `elbow-pass.test.ts:118`;
  `motion/teams.ts:219`; `e5_staged.test.ts:58-63`; `bought_unit_tracks.test.ts:50` (the price exemption, asserted to deviate).
- **Not in** `INFANTRY_KIT_TEAMS` (`kit-contract.ts:77`) or `HANDS_TEAMS`. **No GH-2680 or GH-2695 row** (no `fall`, no gear bone).

---

## 2. The body route

### Route B (recommended, 0 credits): the pilot body, three scalings

The method of `mortar_team`: `tools/units/import_meshy_skinned_team.py` takes a team as one row of `SOURCES`, scaling the pilot's
body (task `01a197a3`) per man; `rl_hands` and the closed fists come with it; the motion pass supplies the hold, the kneel and
the stride; the kit pass is the proven one. The Yahalom precedent is the reason to take it: that unit's own two Meshy previews
failed the pose gate at 40 of 140 credits, and the lead approved this same fallback on 15 Nov [S, the importer's docstring].

What survives from today, as code: the radio whip (0.90 m at 80 degrees, bound to the radio man's spine), the tripod and scope
on `prop` (packed away on the walk by `_key_death_visibility`), the kneel on the sim's brace. What goes: the Meshy black-vest
look and the three-clone sameness. What it costs [E]: the body and the 770-triangle corpses are replaced; roughly **33,100
triangles** for the file (the pilot's 32,955 with three carbines, plus the prop), against 7,997 today; every gate row above
is re-read.

| Row | Today | Route B | Tag |
|---|---|---|---|
| Triangles | 7,997 | about 33,100 before kit | [E] from [M] `inf_squad` |
| Atlas | 1024 x 1024, 5.33 MiB | 2048 x 2048, 21.33 MiB | [M] |
| Armed men | 1 of 3 | 3 of 3 (the pilot's carbine; inside the 0.72 to 0.98 m band by `mesh_gun_length.test.ts`) | [S] |
| Death | corpse twins | forward `fall`, `wreck` its last frame (§0 question 2) | [S] |
| Clips | 10, no `fall` | the same 10 and `fall`; `kneel`, `kneelIn`, `kneelOut` kept (the pilot has them) | [S] |
| Rows reopened | | gun length, hands (the three named deviations leave and the pilot's return), hold station (GH-1573), weapon texels, arm pops, elbow list (the file leaves `ELBOW_FIGURES`), `TEAM_MESH_OWNER`, `glb_source_census.ts` | [E] |
| Meshy credits | | **0** | [S] |

### Route A-lite (0 credits): today's rigid body

Paint the baked vest (the carrier tiers as texels, 0 triangles), rigid head devices on the head bone (a rigid head does not
deform), and every specialist on `prop` where no body fit is needed. **No trunk geometry**, because the rigid-body precedent
says it floats or pierces and a 1,697-triangle man has too little surface for the shrink-wrap to project onto [E]. Cost: about
**+1,700 triangles** [E] (head devices 3 x about 400, specialists 430, drone case 90). The honest limit: armour then reads as
paint at zoom 1, not as the Rifle Squad's silhouette, so **the "visible upgrade" the 30 Oct order asked for is weaker on
armour** and the lead decides if that is enough. A mandatory fixture and every row in §1 stay as they are.

### Route C (priced, not recommended): a new Meshy skinned body

| Step | Detail | Credits |
|---|---|---|
| Prompt, shown to the lead first | a recon soldier distinct from the Rifle Squad: dark kit, helmet, suppressed carbine level in both fists | 0 |
| Preview | the gate is by eye AND measurement (carbine level, butt at the shoulder, gun at least 0.72 m, closed fists) | 20 |
| Refine | 8k, de-light check | 15 |
| Remesh | 10,000-triangle target | 5 |
| **Planned body** | | **40** |
| **Cap** | the two-failure stop: two previews + refine + remesh | **60** |

Why not: the same pose gate failed on `sarim_rifles` twice (17 and 20 Dec) and on the Yahalom twice (40 of 140 credits, 15 Nov),
and each fell back to the pilot body at no further spend [S]. A third attempt has no better odds that I can show [E]. Estimates are
`docs/ART_PIPELINE.md`'s; `pnpm meshy -- estimate` has not been run. The existing Meshy source `01a0f346` stays in the repo for
Routes A-lite and C either way.

**Disclosure and provenance (every route).** Any Meshy body is disclosed in the PR and goes in `art/ATTRIBUTION.md` and
`docs/ASSET_PROVENANCE.md`; the kit and import are code and Blender written with an AI assistant, disclosed likewise.

---

## 3. The men, heights and girth

| Man | Today | Route B proposal | Role |
|---|---|---|---|
| `zk_rifle` | 1.780 m, 0 % | 1.78 m, 0 % (the pilot f1 as it is) | the carbine man, kneels on the brace |
| `zk_radio` | 1.780 m, 0 % (2.044 m with the whip) | 1.72 m, +8 % across | the radio operator and the section leader of the kit |
| `zk_spot` | 1.780 m, 0 % | 1.84 m, -2 % | the spotter behind the tripod scope |

The three numbers are the pilot's own measured scalings (stature 1.84 / 1.72, girth -2 % / +8 %) [S, the importer's docstring];
which man takes which is a proposal [E]. They clear `crew_builds` (3 % bar) by construction. GH-1573 (per-man hold station) is
re-measured for three men with three builds, as for the Mortar Team, and is **not established here**.

**Readability** (`rts-art-direction` principles 1 and 4; the lead's 26 Oct "must read at zoom 1" ruling; shortfalls printed,
never grown). A Recon Team must read as not a Rifle Squad: three levers survive the body change as code, **the whip at 80
degrees, the tripod, and the kneeling man behind it**; the dark vest does not. The silhouette IoU against `inf_squad` is the gate (limit 0.88);
**not run here** (the gate renders in Blender). Colour: the pilot's coyote and olive texels; a darker recon tone is a colour
question for the lead, not a plan item, and would be a texel block under the 30 Oct deviation rule.

---

## 4. Triangles and the atlas

| | Today | Route B, worst case (every tier) | Route A-lite | Tag |
|---|---|---|---|---|
| Body, per man | 1,829 (boot 108, face 24, uniform 1,697) | about 11,000 (the pilot: boot 1,264, face 173, uniform about 8,300, carbine about 1,270) | 1,829 | [M], [E] |
| Kit, per figure | 0 | `zk_radio` **5,431**; `zk_spot` **4,561**; `zk_rifle` **4,471** | head devices about 400 | [E] §5 |
| Kit on the set (`prop`) | 0 | 430 | 430 | [E] |
| **File** | **7,997** | about 33,100 + 14,893 = **48,000** (the Rifle Squad is 55,412 [M]) | about 9,700 | [E] |
| Atlas | 1024 x 1024, 5.33 MiB | 2048 x 2048, 21.33 MiB | 1024 x 1024, paint in the gutter | [M] |
| Draw calls | 5 role meshes (a man skins separately) | 5, plus up to 2 kit hosts | 5 | [S] |

Only the highest tier of each slot draws. **Mass cost:** the unit is in 3 missions and the Store, so the file's weight is low
on the mass side [M]; the census gate counts draw calls, not triangles, and the build prints `pnpm perf:memory`.

---

## 5. The kit, track by track

Every part: texels of the team's own atlas (5 x 5 blocks, dE76 2.4, deviations printed), real-world size at 1.00x, soft goods
in `uniform`, devices in `weapon`. **v7** rows are the approved Rifle Squad library at their `V7_PART_TRIS` rows [S]; **new**
rows are this plan's proposals with real-world sizes **not yet sourced** [E].

| Track / tier (price) | What it buys | Item | Source | Where | Triangles |
|---|---|---|---|---|---|
| **Armour 1** (120) | +22 hp, +0.03 suppression resistance | plate carrier; helmet cover | v7 `carrier` 2,299, `helmet_cover` 64 | all three | 2,363 each |
| **Armour 2** (180) | +48 hp, +0.06 | throat; groin; two deltoids | v7 188, 220, 24 x 2 | all three | 456 each |
| **Armour 3** (250) | +80 hp, +0.10 | yoke; two sleeves | v7 32, 40 x 2 | all three | 112 each |
| **Sensors 1** (120) | +0.1 optics, +1 sight | headset; night-vision mount; IR strobe | v7 280 x 2, 40, 116 | all three | 716 each |
| **Sensors 2** (180) | +0.2, +1 | night-vision mono and counterweight; **thermal sight** (a sleeve on the tripod scope, 0.20 m) and **laser rangefinder** (0.15 x 0.08 x 0.06 m, on the tripod head) | v7 348, 140; **new** 150, 100 | NVG all three; devices on `prop` | 488 each; 250 |
| **Sensors 3** (250) | +0.3, +2 | binocular night-vision (supersedes the mono); radio pack and long whip, panel and short whip (the radio man, as the Rifle Squad's leader); **satellite antenna** (a flat panel 0.30 x 0.25 x 0.03 m on 0.5 m legs, set down beside the radio man, packed on the walk); **drone case** (0.40 x 0.28 x 0.12 m, on the spotter's back) | v7 336, 514, 30, 386, 30; **new** 180, 90 | NVG all three; radio items `zk_radio`; antenna on `prop`; case `zk_spot` | 336 each; 960; 180; 90 |

The radio man's baked pack is the Rifle Squad leader's pack only under Route B; under A-lite the baked Meshy pack stays and the
radio items are not drawn. **Back items need the forward fall** (question 2): on today's rigid body they cannot be asked of
`fall`, which does not exist, and on Route B with the old backward fall they would bury (§7).

**Totals, worst case, file holding every tier** [E]: armour 2,931 and sensors 1,540 per man; `zk_radio` also 960 (5,431),
`zk_spot` also the case 90 (4,561), `zk_rifle` 4,471; the set 430. File **14,893**. Both caps hold (7,200 and 23,200) [S].
No firepower track means no weapon part, so the carbine band, the hold and the weapon axis rows are untouched by the kit.

---

## 6. Review rounds, the instruments and the Metal check

As the Mortar plan §6 (same instruments: `tools/inf_kit_sheet.py`, `inf_kit_garage.py`, `inf_kit_clash.py`, `inf_kit_pierce.py`,
`inf_kit_floors.py`, `inf_kit_texels.py`, `render_clip_pose.py`, `gait-captures.ts`). Differences:
- At most **5** Opus high-effort rounds under Route B (a body change AND a kit, three clips more than the Mortar's, the kneel
  twins); **3** under A-lite. `tech-artist` reviews realism, readability and cost; `physics-reviewer` the gear sizes.
- **Metal check, one:** a sandbox capture of a KDF force with the Recon Team at tier 0 and top tier, deployed and walking, min /
  default / max zoom, plus the Garage close-up from the review stills (the Garage already plans close-ups for this unit's two
  tracks, `garage-closeups-plan.ts:9`). Music off, one browser, own port, `--gpu=metal`; **a second run is asked of the manager first.**

---

## 7. The work pose, the hold, fixtures, gates and follow-ups

**Work pose:** the kneel behind the tripod is the sim's brace, built by the motion pass; no hand-posing. **The set's parts ride
`prop`** and must be hidden on the walk with the tripod; whether the kit contract accepts `prop` as a part's bone is **not
established** (the Mortar plan §7 has the same question; one answer serves both).

**Fixture.** Mandatory under Route B and C (the file's bytes change): today's file is frozen as
`tools/src/fixtures/recon_zikit_rigid_<sha>.glb`, the `demo_squad_rigid_*` precedent.

**Gates re-read in the build:** `validate:meshes`, `mesh_roster.test.ts` (`down`/`wreck`, and `fall` for a team that has it), `mesh_gait.test.ts`,
`infantry-kit-shipped.test.ts` (a per-team `growthKiB` row, measured and rounded up), `kit-contract.test.ts` (rows for the three
new parts), `bought_unit_tracks.test.ts` (unchanged: no data change).
- **GH-1572 / GH-2658 (back gear):** the radio pack, panel, whips and the drone case are back items. They clear the ground only on the
  forward fall (`inf_squad`'s radio kit read +266 to +569 mm in `fall` and `wreck` after GH-2883 [S]). If the lead keeps the old
  backward capture instead, **nothing goes on the back** and the radio items and the case move to the set.
- **GH-2680 (weapon under the ground):** under Route B, three new `WEAPON_UNDER` lines in `fall` and `wreck` (the Rifle Squad's
  are -362 to -402 mm after the forward fall) [S]: named, pinned two-sided, the options being GH-2680's own (release, pitch, hide).
  Not measured on this file; **debt the lead accepts or fixes, never silent.**
- **GH-2695 (gear bones):** none today; any part bound to a bone of its own joins `GEAR_BONES`.
- **GH-1573:** reopened under Route B for three builds. **GH-746:** this plan is the recon's share of it.

**Exemptions:** `recon_zikit` stays in `TEXTURED_INFANTRY_EXEMPT` and its TypeScript twin; Route B adds no material and no
texture beyond the pilot's. `INFANTRY_KIT_TEAMS` gains the unit with its per-part rows. **Anything new goes back to the lead.**
`IOU_LIMIT`, the fill minimum and the texture budget never move to pass; the texture ratchet gets a **new** per-file row
instead (the file's 5.33 MiB becomes 21.33 MiB), named in the PR.

---

## 8. The gun band

Today the one carbine reads 0.932 m [M], outside the gate's reach and inside the band. Under Route B all three carbines are the pilot's
(0.82 to 0.85 m) and the global band gate covers them. No own band, no refine.

---

## 9. Follow-ups that apply

- GH-2883's forward fall for this team (§0 question 2); GH-2680's three lines.
- The Sniper plan (GH-3018) is the next unit; it has the same rigid-body question and the same two precedents.
- The hand census rows for this file (`mesh_hand_census.test.ts:56`, `mesh_hand_holds.test.ts:135`) and the elbow list demote
  under Route B and are deleted as their demotion assertions require.

---

## 10. The build order, credits and the ledger

**Route B order:** a `recon_zikit` row in `SOURCES` of `import_meshy_skinned_team.py` plus its team extras (whip, tripod and scope as
code) -> `pnpm motion:meshes` -> `pnpm gait:meshes` -> `tools/units/export_infantry_kit.py` (a `Team` entry in `inf_kit_parts.py`) ->
`pnpm kit:meshes -- --teams --id=recon_zikit` -> `pnpm encode:meshes` -> `assets/meshes/` -> the `.blend` (`art/src/units/recon_zikit.blend`,
closing the missing-source gap) -> portraits (`tools/render_unit_portraits.py`) -> the fixture -> `docs/ASSET_PROVENANCE.md` and
`art/ATTRIBUTION.md`. Not in this pipeline: `export_mesh_team.py`, `pnpm hands:meshes`, `pnpm elbow:meshes`. Gate output verbatim in the PR.

| Line | Planned | Hard cap |
|---|---|---|
| **Route B (recommended):** pilot body, scalings, kit | **0** | **0** |
| Route A-lite: paint, head devices, set parts | 0 | 0 |
| Route C: body preview 20 + refine 15 + remesh 5 | 40 | 60 (two-failure stop) |

Inside the standing weekly budget of 500 credits. **Every Meshy call is announced in the ledger with its credits before it is made**; the
prompt and the dry run are shown to the lead first; `pnpm meshy -- estimate` first; every download is backed up the same day (the lead
names the backup location, **not established here**); each failed preview's `task.json` and thumbnail are committed; two failures stop at 40.

---

## Not established here (said plainly)

- The weapon-under-the-ground depths for the Recon's forward fall (not measured; the Rifle Squad's are cited).
- Whether the kit contract accepts `prop` as a part bone, and the fit of the v7 wraps on the +8 % and -2 % builds.
- GH-1573's per-man hold station for three builds.
- Every real-world size in §5 marked **new** (sight sleeve, rangefinder, antenna, drone case): estimates, none sourced.
- The silhouette IoU against `inf_squad` and the zoom-1 floors (neither run); the Route A-lite trade on armour at zoom 1.
- The per-mission mass cost (3 missions) and the Metal check's force composition; the exact credits (`pnpm meshy -- estimate` not run).
