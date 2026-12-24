# The Breach Team figure and tier kit: plan and numbers for the lead (GH-2931, part of GH-826)

> **Parked behind the Anti-Tank Team (`at_team`, GH-2955).** The lead ruled on 22 Dec (owner comment on GH-2931) that `at_team` comes first, because it is fielded in 37 missions against Breach's 5; that changes the 30 Oct order this plan's §0 follows. The plan is kept as written, and its numbers go to the lead when Breach's turn comes. Re-check §1's measurements and §10's credit totals against `dev` before then.

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no Blender batch, no GLB, code or data change
(risk R6: the lead approves the numbers first). Written 22 Dec 2026 against `origin/dev` `c51ffc940`. It follows the
shape of the `sarim_rifles` (17 Dec) and `militia_cell` (20 Dec) plans, and the `demo_squad` (12 Nov) and
`yahalom_squad` (15 Nov) approvals on GH-826. No separate `demo_squad` plan file is under `docs/superpowers/`; its
numbers are read from the GH-826 comment and the code.

Tags: **[M]** measured here (headless reads of the shipped GLBs, scratch only), **[E]** estimate, **[S]** sourced (a
file or a ruling named). Domain skills used: `rts-art-direction` and `infantry-movement`.

---

## 0. The first question, and the plan's defaults

**Is Breach next? Yes.** The 30 Oct order was Demolition, then Breach, Yahalom, Anti-tank, then Mortar, Recon, Sniper [S].
`demo_squad` and `yahalom_squad` have shipped their figure and kit; the 12 Nov order (`demo_squad`, `sarim_rifles`,
`militia_cell`) is done on `dev`. Breach was parked on 9 Nov only until the Meshy Rifle Squad pilot landed (PR 1174,
10 Nov) [S]. So nothing blocks it. The one argument against: Breach is fielded in 5 shipped missions plus the KDF
urban doctrine, against 37 for `at_team` [M]. The plan keeps the lead's order.

**Defaults** (each can be changed):

1. **Body:** the shipped `demo_squad` skinned body, **0 Meshy credits** (§2).
2. **Men:** `brc_point` 1.82 m, girth +8 %; `brc_cover` 1.72 m, girth -2 % (§3).
3. **Shield:** raised, on its own bone, with a rear handle in the point man's left fist and a viewport; he fires the
   carbine one-handed past its right edge (the lead's 31 Oct ruling) (§5.1).
4. **Kit:** the v7 tier kit fitted once on the final figure, at most 7,200 kit triangles a man (§5.2).
5. **No breaching tools, charges or pole** (lead, 7 Oct and 30 Oct) [S].
6. **`work`:** none. **Kneel:** none; both stand to fire (31 Oct exception).
7. **Death:** forward fall only, as GH-2800 and GH-2883.
8. **Reviews:** at most 4 Opus high-effort rounds. **Metal:** one check for the figure, one for the kit.
9. **Meshy:** 0 planned, **hard cap 0**.

---

## 1. Today's `breach_team` (measured)

`art/meshes/breach_team.glb`, last changed `362b6ea84` (27 Nov); 1,479,184 bytes art, 708,372 shipped.

| Fact | Today | Tag |
|---|---|---|
| Men | 2: `brc_point` (shield and carbine), `brc_cover` (carbine). `hull.figures` 2, crew 6 | [M], [S] `data/units/kdf/breach_team.json` |
| Height (helmet top) | **1.780 m both**, one body twice, girth identical | [M] |
| Triangles | about 8,078 in the file. Per man about 2,790 living (point, shield included) / 2,760 (cover) and a 1,265 corpse twin | [M] |
| Meshes | `boot face metal uniform weapon`; 37 joints; `metal` is the shield | [M] |
| Binding | rigid: 0 of 15,500 vertices have a second influence | [M] |
| Arms | **no left arm of its own**: no `upperarm_L` or `forearm_L` triangles (fused into the spine); the right arm is cut; no hand bones | [M] |
| Carbine | 0.854 m, 315 triangles, **bound to the spine** on both men | [M] |
| Shield | 1.200 tall x 0.550 wide x 0.055 m; bottom 0.030 m, top 1.230 m; 28 triangles; no viewport, no handle | [M] |
| **Defect** | **70 of the point man's 784 weapon vertices are inside the shield's box** (muzzle 34 mm into the back face) | [M] |
| Atlas | one JPEG 2048 x 1024, 10.67 MiB (ceiling 32 MiB / 3072 px) | [M] |
| Clips (7) | `down fire idle move moveFire pinned wreck`. No `fall`, no kneel set | [M] |
| Gait | stride 1.939 m, cycle 0.667 s; speed 0.95 tiles/s | [M] |
| Living clips on the ground | 0.6 to 3.0 mm above; nothing under | [M] |
| Death | `down` and `wreck` scale-hide the living man and show the corpse twin, 0.4 mm above ground. **Weapon and shield are not drawn** | [M] |
| Exemptions naming it | textured-infantry set (py and ts); hand census ("one separable claw"); hand holds; `game-hands` ("left hand 0 of 8 on both men"); `mesh_fragments` (G2 blind); `GEAR_BONES` `brc_point_shield`; `glb_source_census.ts:154`; `rig.py` `TEAM_MESH_OWNER` | [M] grep |
| Source `.blend` | **none tracked** | [M] |
| Kit | none on `dev`; `INFANTRY_KIT_TEAMS` is `inf_squad`, `demo_squad`, `yahalom_squad` | [M] |
| Upgrades | 3 tracks x 3 tiers (armour, sensors, firepower) | [S] unit JSON |

**PR 906** (the parked kit, now closed): 50 kit nodes, 2,300 triangles, 1,048 / 1,004 a man, on the rigid body. The
9 Nov review: the groin guard a flat plank, optics about 4 cm above the receiver, belt and pouches 6 to 16 cm off the
body [S]. Its approved content still applies: no shoulder or sleeve armour, no right-arm pads, gun gear at real rail
positions, a 4x prism sight in place of the LPVO, a shield light.

---

## 2. The body route

| Route | Credits | For | Against |
|---|---|---|---|
| **B1 (recommended): `demo_squad` body** | **0** | Skinned, two closed fists on a carbine, 2048 bake, forward fall capture proven; its fitter row already fixes the three parked faults (`groin_wrap`, `weapon_by_surface`, `belt_from_spine=0.065`); Yahalom is the precedent | Third team on one body; the carbine is 0.68 m before girth, so it needs its own gun band |
| B2: `inf_squad` f1 body | 0 | Full-length carbine, modelled hands | The most fielded figure in the game; Breach would read as a Rifle Squad man with a shield |
| A: new Meshy body | 41 planned, cap 77 | A figure of its own | The Yahalom and Sarim prompts each failed the pose gate twice; militia spent 41 credits and fell back to paint |

**One risk on every 0-credit route, to settle first.** The Meshy `model.glb` of the demo body (`01a1d151`) and of the
pilot (`01a197a3`) are **not on this Mac**, neither in the main checkout nor in `roaring-lions-art-backup` [M]. The
skinned importer reads that file. So step 1 of the build, at 0 credits, is: find it (another station or a backup), and
if it is gone, rebuild Breach from the tracked `art/src/units/demo_squad.blend` or the shipped GLB bytes at a pinned
revision (the 31 Oct "GLB pass from git bytes" route; GH-1847 recovered the Spike the same way) [S]. That this works
for a whole rescaled, re-posed team is **not established**.

**Two-failure stop.** 0-credit route: two failed build attempts at the shield hold or the recovery, judged at review,
stop the work and come back to the lead with a sheet. No Meshy spend follows without a new ruling. Route A, if chosen:
two previews failing the same gate stop the spend, and the build falls back to B1.

---

## 3. The men

| Man | Role | Today | Proposed | Why |
|---|---|---|---|---|
| `brc_point` | leader, shield, carbine one-handed | 1.78 m, 0 % | **1.82 m, +8 %** | the shield man is the big man; differs from demo_b (1.74, +8 %) and yah_b (1.86, -2 %) |
| `brc_cover` | carbine, shoulders and aims | 1.78 m, 0 % | **1.72 m, -2 %** | a visible 10 cm step inside the team |

Stature is a proposal, unsourced. The head does not widen with girth (13 Nov ruling). Gloves dark coyote
`limestone.7` (31 Oct) [S], with the dE floor on the base figure checked in the build. The 31 Oct modelled-hand and
trigger-finger work was written for the old rigid figure; the skinned body brings its own fists, as `demo_squad` did.

Silhouette: the shield is the tell against `demo_squad` and `yahalom_squad`. `brc_cover` alone will look like an
engineer with no pack. Today's worst IoU is 0.625 against `demo_squad` (PR 906's gate run) [S]; limit 0.88. Re-run in
the build.

---

## 4. Triangles and the atlas

| | Today | Proposed |
|---|---|---|
| Body, per man | about 2,800 living + 1,265 corpse [M] | about 10,000 (the demo body) [E] |
| Shield | 28 | at most 600, with viewport and handle [E] |
| File, base | 8,078 | about 20,600 [E] |
| Kit, per man at max | 0 on `dev` (906: about 1,000) | **at most 7,200** (`INFANTRY_KIT_FIGURE_TRIS`) [S] |
| File, max kit | 8,078 | at most about 35,000; kit nodes at most 14,400 against the 23,200 file cap [E] |
| Atlas | 2048 x 1024, 10.67 MiB | **2048 x 2048, 21.33 MiB**; 10.67 MiB and 1,024 px of headroom |
| Shipped bytes | 708,372 | about 1.6 MB (`demo_squad` 1,635,420) [M]/[E] |
| Draw calls | 5 role meshes | 5 (+0; the kit joins its hosts) [E] |

Mission cost: one Breach team in each of 5 missions, about +12.5k triangles base and about +27k at max kit [E].
Nothing here raises a ratchet.

---

## 5. Shield and kit

### 5.1 The point man's shield and left hand

The 31 Oct approved pose [S]: the cover man shoulders and aims; the point man raises the shield by a new rear handle
and fires the carbine one-handed past its right edge. Both stand.

| Item | Today | Proposed [E] |
|---|---|---|
| Size | 1.20 x 0.55 x 0.055 m | unchanged (it is the silhouette tell) |
| Height | bottom 0.03, top 1.23 m | **bottom 0.58, top 1.78 m**; viewport 1.64 to 1.72 m, tuned on the first still |
| Place | centred on the man | centre **0.12 m to his left**, so the right edge clears the carbine by at least 10 mm |
| Bone | own bone under the spine, lifted only in `move`, `moveFire` | own bone, keyed in every clip |
| Left hand | none (fused into the torso) | **the left fist closes on a vertical rear handle**, placed by a station table as the mortar crew's held objects are (`object frame . F^-1 . handRest`); skinned wrist stretch refused over 30 mm |
| Carry | none | a **forearm cuff** on the skinned left forearm takes the weight, the fist on the vertical handle steers. Real weights: about 10 kg (IIIA), 20 kg or more (rifle-rated); an unsourced estimate |
| Right hand | a cut arm, carbine on the spine | on the pistol grip, carbine on the weapon bone; no support hand |
| Carbine | across the torso | **stock in the right shoulder pocket**, handguard resting in a **rifle notch** cut in the shield's right edge (the 10 mm edge clearance is read at the notch) |
| `fire` | a 3 degree brace lean | a **recoil key** in `fire` and `moveFire` (the lead's bar: right-shoulder grip with recoil) |
| In the fall | hidden | released, **lies flat beside him** on its own bone, never under him: a **readability choice, not realism** |

**Head above the shield.** A 1.82 m man's eyes are at about 1.70 m [E]. The first draft (top 1.70, viewport 1.58 to 1.66)
put them above the edge. So the shield goes up 80 mm, and the point man's clips get a **10 degree forward trunk lean**,
authored in code, never hand-posed. That drops the eye about 10 mm, to 1.69 m, inside the viewport. Acceptance, in every
living clip: the eye inside the viewport with at least 20 mm to spare, **at most 40 mm of helmet above the top edge**,
at least 30 mm between face or helmet and the shield's back face. The cost is lower leg showing under 0.58 m.
The lean sits inside the 2 to 11 degrees of extra trunk lean under load (`infantry-movement`,
`references/soldier-movement.md` §4, measured on packs; the same section says front-worn load pushes the other way, so
this is a posture choice). **No skill has a shield source**: heights, lean for a shield and weights are all estimates.

New checks, each watched red first: 0 weapon vertices inside the shield box in every living clip (today 70); the left
fist at least 20 % contact within 8 mm of the handle (G3); the shield at or above the ground in `fall` and `wreck`
(`GEAR_BONES_DRAWN_IN_DEATH`). The point man's **left hand is behind the shield** in some
facings, so G4 (3 px in 6 of 8) may stay red for that one hand. It is counted on the build and brought back with the
sheet; no exemption is asked for now.

Risk, said plainly: the demo body's left fist was sculpted round a handguard, not a vertical handle. If it cannot take
the handle inside the stretch limit, that is the two-failure stop of §2.

### 5.2 The tier kit, fitted once on the final figure

`tools/units/inf_kit_parts.py` gets a `breach_team` row (the `demo_squad` flags) and the team joins
`INFANTRY_KIT_TEAMS`. Order: figure, motion and gait frozen, then `export_infantry_kit.py` from the SHIPPED GLB,
`pnpm kit:meshes -- --teams`, encode.

| Track / tier | Parts (both men unless said) |
|---|---|
| armour 1 / 2 / 3 | helmet cover; plate carrier with back plate and cummerbund; throat, yoke, **wrapped** groin protector |
| sensors 1 / 2 / 3 | headset, tubes on the baked mount, strobe; radio and pouch, short whip; man-pack and long whip on `brc_cover` only (the point man's back is free but one radio reads) |
| firepower 1 / 2 / 3 | belt with mag pouches, red dot, foregrip (cover man only); 4x prism sight, laser, **shield light** on the shield bone; suppressor |

Dropped, as on the source body: `nvg_mount` (baked), deltoid, sleeve, `eud`. Colours coyote and olive from this
atlas's own texels, within dE 6. Corpses keep base gear.

**The three parked faults, with a number each** (read by `tools/inf_kit_standoff.py`, each red on PR 906's bytes first):

| Fault | 9 Nov | Acceptance [E] |
|---|---|---|
| belt and pouches off the body | 60 to 160 mm | belt median at most 35 mm (the Rifle Squad reads 29 to 34) |
| groin guard a flat plank | flat | wrapped shell, median standoff at most 105 mm (the Rifle Squad reads 67 to 106); dropped before it gets a clash allowance |
| optics float | about 40 mm | optic base to receiver surface at most 5 mm |

Readability floors at zoom 1 are printed, never grown (28 Oct).

---

## 6. Review rounds and the Metal checks

- At most **4** Opus high-effort rounds: figure and shield hold; clips and death; kit fit; kit in game.
- Garage close-up at four turntable angles in every approval render (15 Nov).
- **Metal, figure:** one sandbox capture, Breach beside `demo_squad` and `yahalom_squad`, three zooms.
- **Metal, kit:** one `pnpm inf-kit:capture -- --unit=breach_team` (in game and garage).
- Own port, never 5177, music off. A second run of either is asked of the manager first.
- Portraits re-rendered; re-check the facing override (`render_team.py`, `breach_team`: 5).

---

## 7. Work pose, hold, fixture and exemptions

**Work pose: none** (`garrison`, `smoke`, `mark_target` need none). Clips: `idle move fire moveFire pinned fall wreck
down`. No kneel set (`kneel: false` stays). Every armed walker ships `moveFire`. A raised shield and a plate carrier
load the gait; the gait pass re-measures `rl_gait`, and a clamp doing real work is a defect.

**Fixture: mandatory.** Freeze today's file as `tools/src/fixtures/breach_team_rigid_362b6ea84.glb`.
`mesh_hands.test.ts` reads today's Breach bytes as a failing input, and the new checks of §5.1 need them.

**Exemptions:** the "one claw" and `game-hands` rows demote; the `mesh_fragments` blind row is re-read; `rig.py`
`TEAM_MESH_OWNER` and the `glb_source_census` regex move to the skinned importer. **`breach_team` comes out of
`ELBOW_FIGURES`** (`tools/src/meshes/elbow-pass.ts:46`), as the sister skinned plans do: the elbow graft is for rigid
teams only. `mesh_elbow.test.ts` is watched red on the new file first, then the row is removed. Expected named items, each a ratchet:
the pilot's firing-fist and contact floors, the point man's hidden left hand, the death-clip weapon depths. **Anything
else goes back to the lead.** `IOU_LIMIT`, the fill minimum and the texture budget do not move. The textured-infantry
exempt set already names the type.

---

## 8. The gun band

On the demo body the grafted carbine is about 0.68 m x girth: **point 0.739 m, cover 0.670 m** [E]. The global band is
0.72 to 0.98 m, so the cover man falls under it. Proposed own band, a ratchet: `brc_point` [0.734, 0.744],
`brc_cover` [0.665, 0.675], the same two readings `demo_squad` ships [S]. A short carbine suits an entry man. The
global band is not widened.

---

## 9. Follow-ups that apply

- **GH-1572, back gear and weapon in the death clips.** **Today's burial is 0 mm only because nothing is drawn:**
  `down` and `wreck` hide the man, carbine and shield and show a corpse twin [M]. The new figure falls on its living
  body, so it can bury. A backward fall buries back gear (Rifle Squad radio pack 218 mm, `demo_squad` whip 460 mm)
  [S], so **yes, a forward fall is needed**, as GH-2800 and GH-2883: `fall` and `wreck` from the engineer capture's
  `fallAlt`, no `fallAlt` / `wreckAlt`. Expected from the same body on that capture: carbine **67 to 78 mm** under,
  suppressor **147 to 158 mm**, carrier front plate **8 to 9 mm** mid-fall [S `demo_squad` rows]. Recorded as
  `WEAPON_UNDER` / `BACK_GEAR_UNDER` debt. Do NOT assume it is hidden under the body: on the Rifle Squad (GH-2883)
  the rifle ended standing muzzle-down beside the head, its top ~400 mm above ground. The build measures where the
  weapon lies at rest (angle, top and bottom) and shows an in-game corpse crop before the lead judges it. The one-handed
  hold may move these numbers too.
- **GH-1573, per-man hold station.** **Applies and cannot be deferred here:** the two men hold differently (shield
  against shouldered) and differ 10 points in girth. Build a station per man for this team only, so no other team's
  bytes move. Done when each man's firing fist reads 0 mm off its grip. GH-1573 stays open for the other two teams.
- **GH-2680, the dropped weapon under the ground.** Issue closed (the gate shipped); the debt table is live and Breach
  gets rows in it, as above. The fix (release the weapon) stays with GH-1572.
- **GH-2883 (PR 2945, open at writing)** touches `mesh_gait.test.ts`; build after it merges.

---

## 10. Build order, credits and the ledger

Find or recover the body (§2) -> the team row in the skinned importer (two scalings, the shield, its bone and handle)
with a tracked `art/src/units/breach_team.blend` -> `pnpm motion:meshes` (forward fall, shield stations, per-man hold)
-> `pnpm gait:meshes` (no `elbow:meshes`; the `ELBOW_FIGURES` row is removed, §7) -> `export_infantry_kit.py` -> `pnpm kit:meshes -- --teams` -> `pnpm encode:meshes` ->
`pnpm validate:meshes`, `npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts`. No hands pass (the
importer writes `rl_hands`). Set `RL_BLEND_SOURCE_ROOT`. Never `mathutils.noise`. Disclose the AI-generated base body
in the PR, `art/ATTRIBUTION.md` and `docs/ASSET_PROVENANCE.md`.

| Call | Price | B1 planned | B1 cap | Route A planned | Route A cap |
|---|---|---|---|---|---|
| i2i (pose-in) | 6 | 0 | 0 | 1 = 6 | 2 = 12 |
| image-to-3D | 30 | 0 | 0 | 1 = 30 | 2 = 60 |
| remesh | 5 | 0 | 0 | 1 = 5 | 1 = 5 |
| **Total** | | **0** | **0** | **41** | **77** |

Standing budget 500 a week. The ledger shows 61 spent since 20 Dec (one Sarim preview, the militia's 41) [M]/[S], so
at most 439 remain; other stations' spend is not visible here. Under Route A every call is announced with its credits,
the prompt and dry run are shown first, and downloads are backed up the same day.

---

## 11. Reference photos (links only)

Public US training images on DVIDS (public domain), non-graphic, checked against each page's caption and alt text
on 22 Dec 2026. **Three of the five wanted views are covered; two are gaps, said plainly.**

1. **The stack at a door:** [a stack along a wall, lead soldier at the door](https://www.dvidshub.net/image/6974818/preparing-enter-and-clear-building)
   (2SBCT 2ID, Sgt. Jerod Hathaway, 10 Dec 2021).
2. **The stack in file while the charge fires:** [Marines and soldiers in file at a fabricated building as a charge
   blows the door handle](https://www.dvidshub.net/image/4519615/95th-combat-engineers-breach-doors-with-marines)
   (SSG John Portela, 7 Jun 2018).
3. **The charge placed on the door:** [a soldier places explosive material on a door during breach training](https://www.dvidshub.net/image/6442391/soldiers-undergo-breaching-and-demolition-training)
   (USAJFKSWCS, K. Kassens, 8 Sep 2020).
4. **The breach itself (backup for 3):** [a charge blasts a doorway open during urban entry training](https://www.dvidshub.net/image/9277087/combat-engineers-train-breach-doors-with-infantry-rodriguez-live-fire-complex)
   (1 SBCT, 1st Lt. Jonathan Sauls, 22 Aug 2025).
5. **The handheld ballistic shield, PARTIAL:** [instructors train law enforcement officers on a ballistic shield](https://dvidshub.net/image/8899831/ballistic-shield-demonstration)
   (Naval Base San Diego, PO1 Bryce Cothran, 26 Feb 2025). The shield is in the gallery, not the lead frame. The page
   gives no size or viewport, so the 1.20 x 0.55 m proposal in section 5.1 is not photo-backed yet.

**Gaps:** no public page found gives a shield's size, viewport or rear grip (wanted views 2 and 3), or a side view of
a plate carrier with belt and groin protection (view 4). No compact carbine with prism, laser and light was found
either (view 5). If the lead wants those backed by photos before the build, they're the first thing the build slice
gathers.

Check for the shield pose: real shield carriers often fire a pistol, not a carbine. The 31 Oct ruling says carbine;
the photo may be worth a second look by the lead.

---

## 12. Numbers for the lead

| Number | Today | Proposed | Why |
|---|---|---|---|
| Body | rigid Meshy B5, fused left arm | `demo_squad` skinned body | hands, fall, fitter; 0 credits |
| Meshy credits | - | **0, cap 0** | shipped body |
| Point man | 1.78 m, 0 % | 1.82 m, +8 % | shield man |
| Cover man | 1.78 m, 0 % | 1.72 m, -2 % | visible variety |
| Body triangles a man | about 2,800 | about 10,000 | the shipped body |
| Kit triangles a man | 0 (906: 1,000) | at most 7,200 | contract cap |
| Atlas | 2048 x 1024, 10.67 MiB | 2048 x 2048, 21.33 MiB | under 32 MiB |
| Shield | bottom 0.03, top 1.23 m, no handle | bottom 0.58, top 1.78 m, cuff, handle, viewport, notch | eye at the viewport |
| Point man's trunk lean | 3 degrees in `fire` | 10 degrees forward | head behind the shield |
| Weapon inside shield | 70 vertices, 34 mm | 0 | defect |
| Gun | 0.854 m both | 0.739 / 0.670 m, own band | the body's carbine |
| Death | corpse twin, nothing drawn | forward fall only | GH-1572 |
| Carbine under ground in fall | not drawn | 67 to 78 mm, recorded | same capture and body |
| Review rounds / Metal | - | at most 4 / one figure, one kit | |
| Effort | - | **about 4 to 6 days** [E] | Yahalom's 3 to 4 days, plus 1 to 2 for the shield and the body recovery |

## Not established here

- Whether the demo body can be recovered without its Meshy `model.glb`.
- Whether the left fist can take the shield handle inside the stretch limit.
- IoU, G4 count, and every death-clip depth on the new figure (nothing was rendered or built).
- Exact base triangle count after the rescale; shipped bytes.
- Whether a gated golden scenario shows a Breach man (none is expected).
- The effort figure in §12: the 3 to 4 days are the Yahalom approval's [S]; the 1 to 2 added days are a guess.
