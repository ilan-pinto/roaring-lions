# The Militia Cell figure and its base gear: plan and numbers for the lead (GH-2799, part of GH-826)

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no GLB, no code and no data file changes with
this document (risk R6: the lead approves the numbers first). Written 20 Dec 2026 against `origin/dev` `4e2af4fed`.
It follows the shape of `2026-12-17-sarim-rifles-kit-plan.md` (GH-2657) and the GH-826 approvals of 12 Nov
(`demo_squad`), 15 Nov (`yahalom_squad`) and the 17 Dec `sarim_rifles` ruling.

Tags: **[M]** measured here (headless numpy on the shipped GLBs, scratch scripts in the session scratchpad, nothing
written to `art/` or `assets/`), **[E]** estimate, **[S]** sourced (a file, a ruling or a plan section named).
Domain skills used: `rts-art-direction` (matching checklist, readability, value bands) and `infantry-movement`
(the lead's realism bar). Fictional faction: Sarim is invented; no insignia, flag, patch, slogan, checked headwrap
or text on any part (sarim plan §12 rules apply unchanged).

---

## 0. The one question, and the plan's defaults

**The question for the lead (route).** `militia_cell` is the figure every other Sarim rigid unit was cloned from, and
the new-body Meshy route has just failed twice on its sibling. So the plan recommends **no Meshy spend: keep today's
body, give the Militia Cell its OWN carrier colour and no extra geometry, and build it after GH-2690 merges** (it needs
that branch's paint tool and its sling flag). Say "buy a body" instead and §2 prices it (40 planned, cap 60).

**Scope (as ruled for `sarim_rifles`, 17 Dec).** `militia_cell` has no upgrade tracks: `validate:data` refuses
`upgrades` on any faction but `kdf` [S, sarim plan §0]. So this plan builds the figure and its fixed base gear and
leaves the 3 x 3 tier kit as a table (§5), parked until Sarim upgrades open.

**Defaults** (each can be changed by the lead):

1. **Order:** unit 4 of the GH-826 order (`demo_squad`, `yahalom_squad` shipped; `sarim_rifles` built in GH-2690, open).
   Reason: the 12 Nov order. Depends on GH-2690 merging first [S].
2. **Body:** today's, 0 credits (§2, Route B). Not a new Meshy body (Route A, priced for comparison).
3. **Men:** both stay 1.700 m, girth 0 %. The two height builds are deferred, as for `sarim_rifles` (§3).
4. **Budget:** triangles unchanged at 3,369 living + 554 corpse a man [M]; atlas unchanged 2048 x 1024, 10.67 MiB [M];
   gear at most 100 triangles a man.
5. **Base gear:** a recoloured, baked carrier (paint, 0 triangles) in a colour that is NOT `sarim_rifles`' olive, plus
   one painted cross-strap and two pouches. An optional rifle sling on the weapon bone (33 triangles a man, GH-2690's
   mechanism). No belt, bottle, satchel, strap or yoke GEOMETRY (§4, measured on the sibling body).
6. **`work`:** none. Its abilities are `garrison` and `tunnel_travel`; none needs a work pose [M, unit JSON]. All 10
   shipped clips stay.
7. **Effort:** about 2 to 3 days after GH-2690 merges [E], at most 3 Opus high-effort review rounds, one Metal check.
8. **Fixture:** none expected (§7); decided by grep at build.
9. **Exemptions:** every row that names the file stays as it is (the geometry does not change); anything new goes
   back to the lead.
10. **Gun:** 0.887 m [M], inside the global 0.72 to 0.98 m band; no own band, no refine.
11. **Meshy credits:** **0 planned, hard cap 0.** Route A, if the lead prefers it: 40 planned, **hard cap 60**.
    Inside the standing 500 credits a week (§10).

---

## 1. Today's `militia_cell` (measured)

Read from `art/meshes/militia_cell.glb` (1,891,544 B art; 1,135,568 B shipped, Draco) on `origin/dev` `4e2af4fed`.

| Fact | Today | Tag |
|---|---|---|
| Men | 2 (`mil0`, `mil1`), `hull.figures` 2, crew 6 | [M] GLB, [S] `data/units/enemy/militia_cell.json` |
| Height (headwrap top) | **1.7000 m both**; face top 1.6526 m; same girth (chest 0.527 x 0.330 m, waist width 0.327 m) | [M] |
| Triangles | 7,846 file; **3,369 living + 554 corpse a man**. Living: boot 277, face 37, keffiyeh 355, uniform 2,361, weapon 339. Corpse: 554 `uniform` triangles on the `death_root` bone | [M] |
| Meshes / skin | 5 skinned role meshes (`boot face keffiyeh uniform weapon`), 1 skin, **38 joints = 19 a man**, no hand bones, no `webbing` | [M] |
| Binding | rigid: **0 of 15,165 vertices have a second influence** | [M] |
| Atlas | one JPEG **2048 x 1024**, 359,975 B, one `BakedMaterial`; **10.67 MiB** (a third of the 32 MiB / 3072 px infantry ceiling) | [M] |
| Atlas identity | **byte-identical (md5 `1d56a774...`) to `sarim_rifles.glb`'s atlas** | [M] |
| Clips (10) | `down 0.042 s`, `fire 0.25`, `idle 1.333`, `move 0.667`, `moveFire 0.667`, `wreck 0.042`, `kneel 1.333`, `kneelIn 0.2`, `kneelOut 0.2`, `pinned 1.333`. **No `fall`, `fallAlt`, `wreckAlt`** | [M] |
| Gait | `rl_gait` stride 1.927 m, cycle 0.667 s; `rl_motion` v1 base `13f667ff` | [M] |
| Gun | 0.887 m long, 0.316 m deep with the magazine (PCA), identical to `sarim_rifles` | [M] |
| Carry | rifle low on the right (y 0.77 to 1.09 m); left forearm at y 1.145 to 1.254 m across the front of the body in `idle`, right forearm y 1.02 to 1.17 m | [M] |
| Death | `down` and `wreck` scale-hide every living joint (living-vertex hidden fraction 1.0) and show the 554-triangle corpse, 1.75 x 0.46 x 1.17 m, on `death_root`. Body and weapon read 0.0 mm in both, never under the ground | [M] |
| Living clips on the ground | body lowest point 0.0 mm in all 10 clips (none under) | [M] |
| Source `.blend` | **none tracked** (`art/src/units/` has no `militia_cell.blend`) | [M] ls |
| Provenance | Meshy B3 remesh `01a0f30b` (refined, 1,500 target, scaled to 1.70 m by `import_meshy_crew_team.py:180`), `sarim_rifle` Meshy part, `docs/ASSET_PROVENANCE.md:234` | [S] |
| Unit data | cost 280 / 10 s / pop 1, speed 0.95 tiles/s, `abilities: garrison, tunnel_travel`, no `upgrades` | [S] |
| Where fielded | named in 37 shipped missions (226 mentions) and on the Sarim `sarim_militia` doctrine menu at 258 | [M] grep |

**Rows and exemptions that name the file** [M, grep of `origin/dev`]:
- `validate_mesh_assets.py:332`: in `TEXTURED_INFANTRY_EXEMPT` (one baked material; no palette check).
- `mesh_gait.test.ts`: facing (124, 218); `ACTIVE_BOOT_VERTICES` `'militia_cell.glb move': 704` and `moveFire` 704 (868, 909);
  the rig lists (1213, 1530); the `down` census rows, 2 men (1638); weapon axis, 2 figures (1849);
  `WEAPON_IDLE_ELEVATION_DEG` -30 for `mil0`, `mil1` (2071); the facing and grounded sets (2197, 2623);
  `GROUNDED_DRAWN` standing and walking roots (2999).
- `mesh_hand_census.test.ts:50` ("open claws, the firing hand flat and short"); `mesh_hand_holds.test.ts:128`
  ("open claws on the AK"); `game-hands.shipped.test.ts:240` ("every hand 5 of 8 in idle"); `mesh_fragments.test.ts:52`;
  `mesh_kneel_transition.test.ts:12`; `mesh_hold.test.ts:119`; `glb_source_census.ts:154`; `rig.py` `TEAM_MESH_OWNER`
  (`:227`); `teams.ts:116` (the two slots, `hold kneel formation stride ground`).
- **GH-2658 back gear: no row.** The file has no `webbing` mesh; any `webbing` mesh makes `BACK_GEAR` mandatory.
- **GH-2680 `WEAPON_UNDER`: no row**, because the file has no `fall` or `fallAlt` [M].
- **GH-2695 gear bones: no row** (no gear bone).

---

## 2. The body route

### Route B (recommended, 0 credits): today's body

It is the body the GH-2690 build kept, and it is the body `sarim_rifles` was cloned from, so the comparison is exact:

| | `militia_cell` | `sarim_rifles` (origin/dev) | Tag |
|---|---|---|---|
| boot / face / keffiyeh / weapon vertices | 277 / 37 / 355 / 339 triangles | same | [M] |
| Their positions, man to man | **0.0 mm apart**, all four roles | | [M] |
| `uniform` | 2,361 living + 554 corpse triangles; spine 1,544, upper arm L/R 252/376, hip 84 each | 2,601 triangles; spine 1,666, upper arm 319/436, hip 144 each | [M] |
| `uniform` shape | sarim's shirt lies within 60 mm of militia's (sarim to militia, worst vertex); chest 0.527 against 0.540 m | | [M] |
| Atlas | the same bytes; **every UV of the sarim shirt is found in the militia shirt** (3,316 of 3,316) | | [M] |

So the carrier texels of the two units are the same texels, and GH-2690's `paint_body` can be re-pointed here
with a militia triangle set (the ownership mask must be rebuilt: the vertex binding differs, see below) [E].

**Honest limits of the rigid body:**
- **The binding differs from sarim's**, so the GH-2690 float and pierce numbers do not transfer. On `sarim_rifles` the importer binds the shirt hem to the
  spine and the carrier panels to the upper arms, and every geometry item on the trunk floated 18 to 74 mm or
  pierced the shirt [S, GH-2690 commit messages and `gh2690-planb-sheet.md`]. Here the bone shares differ (upper arm 252/376
  against 319/436), so which items fail is **not established**; the same failure is the expectation [E], and the first build step re-measures it
  with numpy at 0 credits before any geometry is modelled.
- It keeps its open claws and its named exemptions (§7).
- **Carry:** the left forearm lies across the belly in `idle` (y 1.145 to 1.254 m, in front of the trunk) [M]: the cause of the chest-rig clash
  (23 to 25 mm, 10 of 11 living clips) on the sibling [S]. A chest-rig GEOMETRY item is therefore the one thing that cannot work here
  without a motion change.
- No `.blend` is tracked. The build adds one (`save_*_blend.py`, as GH-2690 did for `sarim_rifles`), which closes the gap.
- The Meshy source `art/meshy/militia-cell-*-01a0f30b/model.glb` is not on this Mac [E, the sibling sheet says the same of its source]; every
  edit is a graft on the shipped file's bytes, as GH-2690's is (it starts from `git show 13f667ff:art/meshes/<id>.glb`).

**Which gear routes work on this body** (the sibling's measured outcomes, applied; each must be re-checked on this binding):

| Gear route | `sarim_rifles` result [S] | Here |
|---|---|---|
| Paint on the baked atlas (carrier recolour, pouches, strap) | shipped, accepted | **works**: same atlas layout, 0 triangles, cannot float |
| Sling on the weapon bone (`MotionTeam.sling`, role `webbing`, 33 triangles a man) | shipped, accepted | **works** after GH-2690 merges; needs the team flag in `teams.ts` and its 2 gates |
| Belt, yoke, strap, pouch geometry on the spine or pelvis | floated 17.8 to 74 mm or pierced; rejected | expected to fail [E]; measure first |
| Hip bottle or satchel | 5 to 32 mm clash, 8 to 141 mm under the ground in `fall` | here there is no `fall`, so only the living clash applies [E]; still rejected |
| New body mesh with a rig of its own | n/a | Route A |

### Route A (priced, not recommended now): one new Meshy body

The method of PR 1537 and the sarim plan §2: `tools/units/import_meshy_skinned_team.py` (smooth weights, at most 4 influences,
rigid weapon, rigid closed hands, never hand-posed). Steps and credits (estimate from `docs/ART_PIPELINE.md`; `pnpm meshy -- estimate` has
not been run):

| Step | Detail | Credits |
|---|---|---|
| Prompt, shown to the lead first | a militia fighter distinct from the Sarim rifleman: mismatched civilian layers, plain headwrap, AK-pattern rifle level in both fists, no gear (gear is code) | 0 |
| Preview | the gate is by eye AND measurement: carbine level, butt visible at the shoulder, gun at least 0.72 m, both fists closed | 20 |
| Refine | 8k, removes baked lighting; de-light check per `rts-art-direction` | 15 |
| Remesh | to the 10,000-triangle target | 5 |
| **Planned body** | | **40** |
| **Cap** | the two-failure stop reaches at most two previews + refine + remesh = **60** | **60** |

**Why it is not the recommendation:** the same prompt family failed the same pose gate twice this week on the sibling. Preview 1 (17 Dec,
task `01a28587`) failed the pose gate; preview 2 (20 Dec, task `01a2929b`) had the stock at the right hip and the barrel across to his left-front, the
headwrap a headband and the tunic a collared shirt with a belt [S, `art/meshy` commits on `claude/gh2690-sarim-figure`, ledger]. GH-2690 then fell
back to today's body at 40 of 40 credits spent. A third attempt on a militia prompt has no better odds that I can show [E]. The two-failure stop
is systematic here too: after two failed previews, stop at 40 and fall back to Route B at no further spend.

**Disclosure and provenance (every path).** Any Meshy body is disclosed in the PR and goes in `art/ATTRIBUTION.md` and
`docs/ASSET_PROVENANCE.md`; the paint and sling work is code and Blender written with an AI assistant, disclosed likewise.

---

## 3. The men, heights and girth

| Man | Height | Girth | Note |
|---|---|---|---|
| `mil0` | **1.700 m** | 0 % | the body as shipped; the hold-station man |
| `mil1` | **1.700 m** | 0 % | a clone of `mil0` (local vertices identical; 7,584 against 7,581 vertices where welds differ) [M] |

**Heights are deferred, again.** The sibling's measured result [S, GH-2690 sheet]:
- `crew_builds.check_team` refuses any build that moves the source body by under 5 % anywhere ("not a different build");
  the sarim table of 1.72 / 1.78 / 1.66 m was refused for all three men (1.2 %, 4.7 %, 3 %).
- Applied after the source cut with a scratch scaler, the tallest build opened the shoulder seam by **+9.7 mm (rim metric), up to +26.9 mm (drift
  metric)** and nearly doubled the elbow gap in `moveFire`.
- The visible difference between 1.78 m and 1.66 m is about 7 %, 2 to 5 px at play zoom [E].

For a pair the honest options are: (1) both 1.70 m (recommended); (2) a rule change in `crew_builds.py`, or a
build of at least 5 % (1.62 m and 1.79 m), which opens joints by the sibling's numbers or more [E]. Both are the lead's call.
Two men have one pair of differences to hold, so GH-1573 (the per-man hold station) stays at **0 mm** while both are 0 % girth.

**Readability against `sarim_rifles` at play zoom** (the two GH-826 Sarim units must read as two units; `rts-art-direction` principles 1 and 4).
Measured today, they do not differ by body: same atlas bytes, same headwrap, same 1.700 m, same 0.887 m gun, 0.0 mm apart in four of five roles [M].
What differs today [M]:

| Cue | `militia_cell` | `sarim_rifles` |
|---|---|---|
| Men in the block | **2** | **3** |
| Stride / cycle | 1.927 m / 0.667 s | 1.853 m / 0.625 s |
| Idle length | 1.333 s | 2.333 s |
| Speed (data) | 0.95 tiles/s | 0.9 tiles/s |
| Colours (shipped) | the B3 bake | after GH-2690: the carrier recoloured olive, a sling |

Count and colour carry the read; stride is invisible at 30 to 80 px. So the plan gives `militia_cell` **its own carrier hue** (§5), and the
silhouette IoU gate is the check (limit 0.88, which today's pair passes on the gate's own run [S, CI]; **not re-run here**: the gate renders with Blender, and the lead's rule is no render before approval).

**Value, today** (the shared atlas, so the sarim plan's numbers hold [S, sarim plan §3; same md5]): cloth 0.275 linear luminance on a ground of 0.25 to 0.33
(dust ramp, index 0 lightest), no step against the ground. **Target band, proposal: cloth mean 0.10 to 0.18**, headwrap and face free, boots and weapon at or under 0.08.
Re-measured on the new atlas with the same method in the build; play-zoom crops against `sarim_rifles` and `inf_squad` are judged by `tech-artist`.

---

## 4. Triangles and the atlas

| | Today | Proposed (Route B) | Route A |
|---|---|---|---|
| Body, per man | 3,369 living + 554 corpse [M] | unchanged | at most 10,000 |
| Gear, per man | 0 | 0 (paint) or 33 (sling) | at most 1,200 |
| File (2 men) | 7,846 [M] | 7,846, or 7,912 with the sling [E] | about 22,400 [E] |
| Atlas | 2048 x 1024, 10.67 MiB [M] | **unchanged**; colour blocks in the gutter | 2048 x 2048, 21.33 MiB, leaving 10.67 MiB |
| Shipped bytes | 1,135,568 [M] | about +0 (paint re-encodes the JPEG; sling +1 KB) [E] | about +0.4 MB [E] |
| Draw calls | 5 role meshes | 5, or 6 with a `webbing` role mesh [E] | the importer's count, **not established until built** |

**The atlas stays 2048 x 1024, with each colour block in the gutter**, as GH-2690 settled: the sling's one colour is a 16 x 16 block found by
`find_gutter` (an 8 px margin clear of every UV island) [S]. Texture memory is a ratchet: nothing here raises it.
**Mass cost** of Route A: `militia_cell` is in 37 missions; 3,369 to 10,000 triangles a man is 3.0x, so +13,262 triangles a unit. A per-mission
total needs the placed counts: **not established**; Route A would measure it on the heaviest mission with `pnpm perf:memory` and the census.

---

## 5. Base gear and the parked kit

### 5.1 Base gear (always on, no tier)

What irregulars carry (`levant-terrain`-style generic kit; the sarim plan §12 references apply, no new link gathered): cloth, a canvas bandolier, a few pouches, a plain sling.
Reasoning from the measurements, the plan is **paint first**:

| Item | Route | Where | Triangles | Tag |
|---|---|---|---|---|
| Carrier recolour | repaint the baked plate carrier's own texels (the GH-2690 `paint_body` with a militia triangle set; ownership mask rebuilt; raises if a texel owned elsewhere moves) | hue not `sarim_rifles`' olive: a **faded dust-brown** (dust ramp index 3 to 4 at the carrier's own luminance, so the MOLLE rows and slots stay) | 0 | [E] |
| Cross-strap and two pouches | paint, over the carrier | on the carrier texels | 0 | [E] |
| Rifle sling | optional; `MotionTeam.sling` (needs GH-2690 on `dev`), role `webbing`, on the weapon bone | 0.05 to 0.58 m of the rifle, 28 mm wide | 33 a man | [S] mech. |
| Headwrap | no change; plain single-colour, no pattern; a recolour of the keffiyeh drape only if the lead wants it | | 0 | |

Palette: `data/palette.json` ramps, `dust`, `olive`, `gunmetal`, `basalt`; **index 0 is the LIGHTEST** (verify the direction before the bake); no `signal`, no
`reserved.team`, no black-and-white, no red-green cloth, no writing. Textured infantry carry no team colour in the world: nothing adds a team colour or a status mark.
**Not on the back** (GH-1572, §9). No hip bottle or satchel (rejected on the sibling, §2).

### 5.2 The parked tier kit (information only; nothing built)

Opening Sarim upgrades needs the schema, `validate_data.mjs:472`, balance work and a Garage surface, and is the lead's ruling [S]. The table is the
same shape as the sarim plan §5.2, trimmed to an irregular cell of 2 men: armour 1 cloth vest 450, armour 2 plate pockets 700, armour 3 yoke 800; sensors
1 goggles/torch 220, sensors 2 hand radio on `mil0` only 350, sensors 3 monocular 380; firepower 1 magazine coupling and red dot 400, firepower 2 4x scope
600, firepower 3 underslung launcher 700: **about 4,600 a man, a ceiling of 5,500 a man, 11,000 a file** [E]. No number to approve now. Two caveats from
the measurements: a kit part on this rigid body meets the same float problem (the v7 fit tools were never run on a rigid-cut body; on the sibling, stock code failed 3 ways and, with workarounds, gave 2,520 triangles
for carrier and belt, 2.1x the whole gear budget [S]); and the militia plain-headwrap cue must survive any helmet.

---

## 6. Review rounds and the Metal check

- **Reviews:** at most 3 Opus high-effort rounds (the paint and sling are smaller than the sibling's 4), sheet by sheet. Round 1 after the paint:
  carrier hue, value band, 64 px read against `sarim_rifles`. The reviewer's tools: `tools/render_clip_pose.py` stills across every clip and
  `tools/src/perf/gait-captures.ts`. `tech-artist` reviews realism, readability and cost; the builder does not judge its own output.
- **Metal check, one:** a sandbox capture (`?sandbox=<map>` with a Sarim force that fields both units side by side) on the play camera at min, default and max
  zoom, plus the garage-style close-up from the review stills. There is no Garage surface for a Sarim unit [S]. Music off, one browser, own port,
  `--gpu=metal`; **a second run is asked of the manager first.**
- Garage close-up framing in every approval render, at four turntable angles (15 Nov standing rule).

---

## 7. The work pose, the hold, fixture and exemptions

**Work pose: none.** The abilities are `garrison` and `tunnel_travel`. The shipped hold stays: right-shoulder grip, the kneel set, `pinned`,
`fire` and `moveFire`, authored in code, never hand-posed. The motion pass refuses a file it has already been through, so the build re-runs from
`--from=13f667ff` (`pnpm motion:meshes -- --id=militia_cell --base=13f667ff+<tag>`, `pnpm gait:meshes -- --id=militia_cell`) [S, sibling commands].

**Fixture.** With paint and a sling the bytes change but no test needs today's file as a FAILING input [E]; the build greps for a reader first. If one appears, today's file is
frozen as `tools/src/fixtures/militia_cell_rigid_<sha>.glb` (the `mortar_team` / `yahalom_squad` precedent). Under Route A the fixture is mandatory.

**Rows that read today's bytes** (re-read in the build, each verified, none silenced):
- Unchanged under Route B, because the geometry and clips do not change: facing, cadence, `ACTIVE_BOOT_VERTICES` 704, weapon axis, idle elevation, `GROUNDED_DRAWN`,
  hand census, hand holds, `game-hands` 5 of 8, fragments, kneel transition.
- With the sling: a `webbing` mesh makes `BACK_GEAR` mandatory in GH-2658's gate, and the sling joins the GH-2680 weapon read. Today no clip puts the weapon under the ground (`down`, `wreck` hide it) [M], so the expected new debt is **0 lines** [E]. Verify in the build, since the sibling's
  sling rode the rifle's own -130 to -312 mm dip in `fall` and `fallAlt`, which this file lacks [S].
- Under Route A: the open-claws rows demote (delete them as their demotion assertion demands); `rig.py:227` `TEAM_MESH_OWNER["militia_cell"]` moves to `import_meshy_skinned_team.py`; the `meshy-crew-teams` regex in `glb_source_census.ts:154` drops `militia_cell`; the `down` and weapon rows are re-measured.

**Exemptions:** `militia_cell` is already in `TEXTURED_INFANTRY_EXEMPT` and its TS twin; no new material enters a GLB outside those sets.
The pilot's named items (the coarse firing fist, the contact floors) apply only under Route A. **Anything new goes back to the lead.** `IOU_LIMIT`, the fill minimum and the texture budget never move to pass.

---

## 8. The gun band

0.887 m long [M], inside the global **0.72 to 0.98 m** band (`mesh_gun_length.test.ts`). No own band under Route B. Under Route A the 13 Nov ruling
applies: a refine is bought only when the preview's gun reads at least 0.72 m with the butt in view; a short gun gets the stock graft plus a team band ratchet.
The sibling's two previews came back with the stock at the hip, not the shoulder [S].

---

## 9. Follow-ups that apply

- **GH-1572, back gear in the death clips (and GH-2658's gate).** Does **not** bite today: the file has `down` and `wreck` only, and both show the separate corpse, scale-hiding
  every living bone [M]; a living-bone item vanishes with the man, and is also absent from his corpse, so the dead man loses his carrier colour only if the
  corpse's 554 triangles do not sample the recoloured texels (**not established**; checked in the build). If the lead later gives the militia the sibling's 13-clip set (`fall`, `fallAlt`, `wreckAlt`), a back item would be buried in the backward `fall` (sibling: body 22 to 42 mm under, a 0.40 m pack 228 mm under on Yahalom [S]). The plan carries **nothing on the back**.
- **GH-2680, the dropped weapon under the ground.** No row and no debt today (no `fall`, `fallAlt`) [M]. It would apply with the 13-clip set: the sibling's rifle reads -146 to -312 mm in those clips [S].
- **GH-1573, per-man hold station:** 0 mm while both men are 0 % girth; reopens if the builds of §3 are taken.
- **GH-2658 / GH-2695:** the sling makes the file a `BACK_GEAR` file with no debt expected; no gear bone, so no `GEAR_BONES` entry.
- **The Sarim wound twin** `wounded_sarim.glb` is untouched.
- **A new `rl_gait`:** the motion and gait passes re-measure it; a clamp doing real work is a defect to report.

---

## 10. The build order, credits and the ledger

**Order (Route B), after GH-2690 is on `dev`:** a militia gear script after `tools/units/sarim_rifles_gear.py` (the paint and sling graft, starting
from `git show 13f667ff:art/meshes/militia_cell.glb` so a rebuild is the whole chain) -> `pnpm motion:meshes` (from `--from=13f667ff`) -> `pnpm gait:meshes` ->
(Sarim upgrades, when they open: `tools/units/export_infantry_kit.py`, `pnpm kit:meshes -- --teams`) -> `pnpm encode:meshes` -> `assets/meshes/` -> the `.blend`
(`art/src/units/militia_cell.blend`) -> portraits (`tools/render_unit_portraits.py`, both). Not in this pipeline: `export_mesh_team.py`, `pnpm hands:meshes`, `pnpm elbow:meshes`.
Then `docs/ASSET_PROVENANCE.md` and `art/ATTRIBUTION.md` rows, and `pnpm validate:meshes`,
`npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts`, with the gate output verbatim in the PR. Set `RL_BLEND_SOURCE_ROOT` for exports. Never `mathutils.noise`.

| Line | Planned | Hard cap |
|---|---|---|
| **Route B (recommended): paint and sling** | **0** | **0** |
| Route A (alternative): body preview 20 + refine 15 + remesh 5 | 40 | 60 (the two-failure stop) |
| Part references | 0 | 0 |

**Inside the standing weekly budget of 500 credits (confirmed by the lead, 20 Dec).** The Mac ledger on `dev` shows 40 credits spent since 14 Dec (the two GH-2690
previews, 17 and 20 Dec), so **460 remain** on this ledger's reading [M]; other stations' spends are not visible here, so that is an upper bound on what is left. Route A at its cap of 60
fits.
Rules: **every call is announced in the ledger with its credits before it is made**; the prompt text and the dry run are shown to the lead first (the 15 Nov process note); `pnpm meshy -- estimate` first;
one unit per call; **every download is backed up the same day** (the Meshy `model.glb` is gitignored, so the committed `task.json` and thumbnail are not a backup: the lead names the backup location, **not
established here**); each failed preview's `task.json` and thumbnail are committed; two failures stop the spend at 40.

---

## Not established here (said plainly)

- Whether this body's binding makes the sibling's float and pierce failures recur: the bone shares differ and no gear was modelled.
- Whether the militia corpse (554 triangles on `death_root`) samples the carrier texels, so whether a recolour reaches the dead man.
- The silhouette IoU of the militia against the new olive `sarim_rifles` (the gate renders in Blender; not run).
- Mass cost of Route A (placed counts per mission) and its draw-call effect.
- The exact credits (`pnpm meshy -- estimate` not run) and the other stations' spend this week.
- Stature numbers for Sarim men remain proposals, unsourced.
- Whether the Meshy source for B3 `01a0f30b` still exists anywhere (it is not on this Mac).
- The Metal check's sandbox force composition.
