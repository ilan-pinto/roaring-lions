# The Sarim Rifles figure and kit: plan and numbers for the lead (GH-2657, part of GH-826)

**Status: PLAN ONLY.** Nothing here is built. No Meshy call, no render, no GLB, no code and no data file
changes with this document (risk R6: the lead approves the numbers first). Written 17 Dec 2026 against
`origin/dev` `18022b1e2`. It follows the shape of the two approvals already on GH-826: the nine numbers of 12 Nov
(`demo_squad`, PR 1537) and the thirteen of 15 Nov (`yahalom_squad`, PR 1576, with the 15 Nov body ruling).

Every figure below is tagged **measured** (and from what), **proposal**, or **estimate**. Domain skills used:
`rts-art-direction` (matching checklist, readability, PBR bands, no status marks in the world) and
`infantry-movement` (the lead's realism bar: right-shoulder grip with recoil, halt and kneel to fire, varied bodies
all fit, every figure armed; load shows in the gait).

Fictional faction: **Sarim is invented.** No part of this figure may carry a real group's insignia, flag, patch,
slogan, calligraphy or headband text, or a colour scheme that is a known group's marker. Every item is generic
irregular kit (surplus vests, cloth, webbing, a plain AK-pattern rifle). Plain, unmarked cloth only.

---

## 0. The one question, and the plan's defaults

**The question for the lead (scope).** `sarim_rifles` has no upgrade tracks (measured: no `upgrades` key in
`data/units/enemy/sarim_rifles.json`; `validate:data` refuses `upgrades` on any faction but `kdf`,
`tools/validate_data.mjs:472-475`; the Sarim roster design §2.3 says so on purpose). So the plan's recommendation is:
**build the figure and its fixed base gear now, and park the 3 x 3 tier kit as a table (section 5) until Sarim
upgrades open.** Opening them is the lead's call and needs: the `unit.schema.json` upgrades block allowed for
`sarim` units, the `validate_data.mjs` faction gate lifted, tracks and prices through `validate_balance.py` and the
cost curve (`pnpm balance`), and a Garage and brigade-account surface for a Sarim unit (today the Garage is the KDF
player's bay). None of that is in this plan. Approve the recommendation, or say to build the kit now (it would ship
dark: nothing could show it).

**Defaults for everything else** (decided values with their reason; the lead can change any):

1. **Order:** unit 3 of the order (`demo_squad`, `yahalom_squad` shipped). Reason: the 12 Nov order. **Proposal, not in
   the 12 Nov approval:** the new body could be reused for `militia_cell` at 0 credits, decided at that plan. Reuse
   would put two Sarim types on one body, which costs the silhouette read between them (today `sarim_rifles`,
   `militia_cell` and others already share one B3 body).
2. **Body:** one new Meshy body on `meshy-6`, posed with both fists closed on a plain AK-pattern rifle; at the
   two-failure stop, fall back to today's body at 0 further credits. Reason: the Rifle Squad method; no other
   Sarim-looking body exists (the three skinned bodies are KDF figures). The fallback keeps today's open claws.
3. **Men:** heights are to the top of the headwrap (today's 1.700 m is the wrap top, face top 1.653 m). sar0 1.72 m /
   0 % (the body as generated, hold-station man), sar1 1.78 m / -3 %, sar2 1.66 m / +3 %; all armed. Reason: today
   all three are one 1.70 m clone (measured); 3 % is the crew-build bar and keeps the GH-1573 error small (a lower
   bound near 6 mm, section 7). Stature is a proposal, unsourced.
4. **Budget:** at most 10,000 triangles a body plus at most 1,200 of base gear a man (about 33,600 for the file), and a
   **2048 x 2048 atlas = 21.33 MiB** by the validator's rule (`glb_texture_bytes`: width x height x 4 bytes x 4/3
   for the mip chain). Today's 2048 x 1024 atlas is **10.67 MiB, leaving 21.33 MiB of headroom** under the infantry
   ceiling of 32 MiB / 3072 px; the default atlas leaves **10.67 MiB** (edge 2048, 1024 px under the 3072 ceiling).
   **The cost is paid on a crowd:** `umm_zeitoun_4_clearance` places 14 `sarim_rifles` (summed from its data),
   42 figures, and the unit is on the Sarim versus menu (`data/doctrines/sarim.json`). 3,609 to 11,200 triangles a man
   is 3.1x, **about +318,000 skinned triangles there (estimate)**. Frame-cost scene: **`umm_zeitoun_4_clearance`**,
   within +10 % (as Yahalom named `beit_sahwan_4_subterranean`); the memory gate is `pnpm perf:memory`
   (+10.67 MiB there, one atlas). **Trade option: a 7,000-triangle body**, 8,200 a man with gear, about +193,000
   there (estimate), at the cost of fur and fold detail on a man seen at 30 to 80 px. Reason for the default: the
   demo and Yahalom bodies are the same size. Keeping 2048 x 1024 halves texel density a man and saves 10.67 MiB.
5. **Base gear (always on, no tier), built in code into a `webbing` role mesh** (not baked into the Meshy body, and
   not bought as a Meshy reference): a four-pouch chest rig, a webbing belt, a water bottle and a satchel **at the
   front or side of the hip, never at the back**, and a sling. The headwrap comes from the new body: the prompt
   asks for a plain, single-colour, unpatterned wrap (sand or olive), and the plan allows no black-and-white
   fishnet pattern (section 12). Reasons: a `webbing` mesh is what the GH-2658 gate (PR 2679, open) finds, so the
   gear is judged in the backward fall and nothing hides in `uniform`; nothing is carried on the back (GH-1572,
   section 9). The module is `tools/units/sarim_rifles_gear.py`, after `mortar_team_gear.py` (texel blocks painted
   in the one 2048 atlas).
6. **`work`:** none. Reason: the unit's only ability is `garrison`. All 13 shipped clips stay, re-authored in code on
   the new body, with the `sarim_rifles` mocap source kept (section 10), so they do not inherit the KDF pilot's
   `meshy_soldier` retarget.
7. **Effort:** about 4 to 5 days (estimate), at most 4 Opus high-effort review rounds, one Metal check (a sandbox
   capture unless upgrades open: no Garage surface exists for this unit).
8. **Fixture:** today's `sarim_rifles.glb` is frozen as `tools/src/fixtures/sarim_rifles_rigid_<sha>.glb` wherever a
   test reads it as its failing input. Reason: the `mortar_team` and `yahalom_squad` precedent.
9. **Exemptions:** today's open-claws rows demote when the closed hands land; the pilot's named items are expected,
   each with a ratchet; anything new goes back to the lead.
10. **Gun:** the 13 Nov ruling unchanged: a refine only when the preview gun reads at least 0.72 m with the butt in
    view; a short gun gets the stock graft plus its own band. Today's gun is 0.887 m (measured), so the target is
    the global 0.72 to 0.98 m band, no own band.
11. **Meshy credits:** body only, **40 planned (preview 20 + refine 15 + remesh 5), cap 100**; **no part reference is
    bought** (the gear is code, item 5). Unit **40 planned, hard cap 100.** Under the two-failure stop the body can
    reach at most 60 (two previews 40 + refine 15 + remesh 5), so the 100 is the approved shape of the demo cap and
    is not reachable unless a refine or a remesh is redone. `pnpm meshy -- estimate` first; each call announced in
    the ledger with its credits, the prompt text and dry run shown to the lead before the call, one unit per call.

The parked tier kit (section 5) has no number to approve: its budget there (at most 5,500 kit triangles a man,
16,500 a file) is information, to be re-approved when Sarim upgrades open.

---

## 1. Today's `sarim_rifles` (measured)

Read from `art/meshes/sarim_rifles.glb` (3,072,952 bytes) and `assets/meshes/sarim_rifles.glb` (2,061,536 bytes,
Draco), by a stdlib/numpy GLB reader and `tools/validate_mesh_assets.py`'s own `glb_images` / `glb_texture_bytes`.

| Fact | Today | From |
|---|---|---|
| Men | 3 (`sar0`, `sar1`, `sar2`), one body three times, no scaling | `rl_figures` in scene extras; vertex bounds |
| Height (head wrap top) | **1.700 m, all three** (face top 1.653 m) | POSITION bounds of `keffiyeh` and `face`, bind pose |
| Girth | identical, 0 % between men | same |
| Triangles | **10,827 art file** (10,299 encoded twin); **3,609 a man** (boot 277, face 37, keffiyeh 355, uniform 2,601, weapon 339) | index accessors by dominant joint |
| Meshes / nodes | 5 role nodes: `boot, face, keffiyeh, uniform, weapon`; 57 joints, one skin | node list |
| Atlas | **one 2048 x 1024 JPEG** (359,975 bytes), one material `BakedMaterial` | `images[0]` |
| Texture memory | **10.67 MiB** logical (2048 x 1024 x 4 x 4/3), 33 % of the 32 MiB infantry ceiling | `glb_texture_bytes` |
| Gun | **0.887 m** long (PCA extent of the rigid `weapon` verts), 0.316 m deep with the magazine | PCA per man |
| Hands | none grafted: "open claws on all three riflemen" is a named exemption (`mesh_hand_census.test.ts:58`, `mesh_hand_holds.test.ts:136`). `sarim_rifles` is not in `HANDS_TEAMS` (only `inf_squad` is) | grep |
| Clips | 13: `down fall fallAlt fire idle kneel kneelIn kneelOut move moveFire pinned wreck wreckAlt` (backward `fall`, forward `fallAlt`) | animations |
| Gait | `rl_gait` move and moveFire stride 1.853 m, cycle 0.625 s; `rl_motion` v1 | scene extras |
| Exemption set | **in `TEXTURED_INFANTRY_EXEMPT`** (`validate_mesh_assets.py:351`) and the TS twin (`textured-infantry.ts:84`) | grep |
| Kit state | **no kit**: no `kit_uniform`, no `kit_weapon`, no `kit_*` node, no `rl_kit` | node names |
| Source `.blend` | **none tracked**: `art/src/units/` has no `sarim_rifles.blend`; provenance row 245 and the roster design say "no tracked (Meshy + importer)" | `ls`; `ASSET_PROVENANCE.md` |
| Unit data | 8 crew, 3 figures, `speed_tiles_s` 0.9, `abilities: ["garrison"]`, wounds type `wounded_sarim`, `cost` 340 / 26 s / pop 2; **no `upgrades`** | `data/units/enemy/sarim_rifles.json` |

Reference points, same method: `demo_squad` and `yahalom_squad` 2048 x 2048, 21.33 MiB, 34,853 and 39,310 triangles
with 13,804 and 14,685 kit; `inf_squad` 55,412 triangles with 22,457 kit; `militia_cell` 2048 x 1024, 7,846.
A 3-man file with 10,000-triangle bodies (30,000), base gear (3,600) and, when built, up to 16,500 of kit is about 50,000, under `inf_squad`'s 55,412 (estimate).

---

## 2. The body route

**Plan A (recommended): one new Meshy body**, the method of PR 1537, `tools/units/import_meshy_skinned_team.py`
(smooth weights to our skeleton, at most 4 influences, rigid weapon, rigid closed hands, never hand-posed; the one
named exception to rigid binding, as the pilot). The importer writes the GLB, `rl_hands` and the `.blend` itself; the
mortar_team uplift is the precedent (section 10).

| Step | Detail | Credits |
|---|---|---|
| Prompt, shown to you first | text-to-3D, `meshy-6`: one standing irregular rifleman, A-pose-like stance, **both fists closed on a plain AK-pattern rifle held in the low-ready at the right shoulder**, surplus trousers, cloth tunic, a plain, single-colour, unpatterned headwrap (sand or olive; no check, no fishnet), **no chest rig, belt, bottle or satchel** (that gear is built in code, item 5), no insignia, no text, no flag. The text is a proposal, to be posted with the dry run | 0 |
| Preview | the gate is by eye AND by measurement: carbine level (not across the belly), butt visible at the shoulder, gun at least 0.72 m (item 10), both fists closed. The 13 Nov disclosure applies: a gun read by eye at 0.71 m was passed once and cost 20 credits | 20 |
| Refine | 8k bake on `meshy-6`, which removes baked lighting; de-light check per the `rts-art-direction` skill before use | 15 |
| Remesh | to the 10,000-triangle target | 5 |
| **Planned body** | | **40** |
| Re-roll allowance | one more preview if the first fails | +20 |
| **Body cap** | the approved shape (demo_squad cap 100); the two-failure stop reaches at most 60 | **100** |

**Two-failure stop (the Yahalom precedent).** If two previews both fail the same gate (gun across the chest, no
butt, fused pack, mid-stride), stop at 40 credits spent, buy nothing more for the body, and fall back to today's
body at 0 further credits. The 15 Nov ruling is the model: 40 of 140 spent, the previews and ledger lines
committed, a decision sheet for you.

**Plan B (the fallback, 0 credits): today's body.** It is the `militia_cell` B3 remesh (`art/meshy/militia-cell-*-01a0f30b`,
scaled to 1.70 m in `import_meshy_crew_team.py:211`): rigid parts, no closed hands, 3,609 triangles a man,
2048 x 1024. Honest limits: (a) it keeps today's open claws and its named exemptions; (b) the v7 fit tools
(`inf_kit_fit.py`, `inf_kit_v7.py`) fit soft goods to a skinned torso ring and were never run on a rigid-cut body,
so how far the kit parts fit it is **not established**; (c) the three men would still be one clone unless the
scalings of item 3 are applied to the rigid rig, which `rig.py`/`crew_builds.py` already support (to be verified).

The previously shipped bodies are not an option: all three are KDF figures with KDF helmets, plate carriers and
colours, and the 15 Nov "demo body" fallback worked only because Yahalom is also a KDF unit.

**Disclosure and provenance (every path).** The body is generative (Meshy). It is disclosed in the PR; its tasks and
credits go in `art/ATTRIBUTION.md` (CC BY 4.0 credit) and `docs/ASSET_PROVENANCE.md`, and in the ledger. Everything
else is code and Blender written with an AI assistant, disclosed likewise. The new GLB ships with its `.blend` under
`art/src/units/sarim_rifles.blend` (today there is none: the build adds it, which also closes that gap).

---

## 3. The men, heights and girth

| Man | Height | Girth | Role | Note |
|---|---|---|---|---|
| `sar0` | **1.72 m** | 0 % | the body as generated; the hold-station man | first in `rl_figures` |
| `sar1` | **1.78 m** | -3 % | taller, leaner | |
| `sar2` | **1.66 m** | +3 % | shorter, broader | |

Proposal; the stature spread (0.12 m) is within the 1.74 to 1.86 and 1.76 to 1.86 spreads the lead approved for the
engineers and Yahalom, and lower on average because Levant adult-male mean stature is under the KDF figures'
(estimate, to source). The head does not widen with girth (the 13 Nov ruling for `demo_squad`). Why girth is kept to
+-3 %: section 7, GH-1573. If you want the KDF spread (+8 % / -2 %), say so; the cost is a larger per-man hold-station
error (about 16 mm at 8 %, from Yahalom's 17.8 mm at 8 % times the 0.204 m station arm, an estimate).

Readability at play zoom (`rts-art-direction` principles 1 and 4): the Sarim rifle squad must not read as the Rifle
Squad. Gates: the 64 px silhouette IoU against `inf_squad`, `demo_squad`, `yahalom_squad` and `militia_cell` (the
gate's limit is 0.88; Yahalom measured 0.176 against `demo_squad`). **Textured infantry carry no team colour in the
world**: rings and unit icons carry it, so nothing here adds a team-colour element or a status mark.

**Value, today (measured, read-only, no render):** the mean linear luminance (Rec. 709) of the atlas texels at each
role's triangle-centroid UVs, from the shipped JPEG: uniform **0.275** (10th to 90th percentile 0.05 to 0.45),
headwrap 0.371, face 0.351, weapon 0.070, boot 0.044. Ground, from `data/palette.json` linear luminance (index 0
lightest): `dust` 0.515, 0.418, 0.333, 0.252, 0.184, 0.132, 0.089; `grass` 0.713, 0.569, 0.450, 0.370, 0.280. So
today's cloth sits **on** the dust ground's mid steps (0.25 to 0.33): almost no value step, the top gap named by the
`rts-art-direction` skill. **Target band (proposal): cloth mean 0.10 to 0.18** (two to three dust steps under the
ground, the `olive` ramp's 0.163 and 0.082 band), headwrap and face free to stay lighter (the head reads against the
ground as a bright dot), boots and weapon at or under 0.08. Measured in the build, from the new atlas, by the same
method. **Play-zoom crops against `inf_squad` and `militia_cell` come in the build** (no render is allowed now), and
are judged by `tech-artist`.

---

## 4. Triangles and the atlas

| | Today (measured) | Proposed |
|---|---|---|
| Body, per man | 3,609 (all roles) | **at most 10,000** (ceiling) |
| File, 3 men, base | 10,827 | about 33,600: 3 x (10,000 body + 1,200 gear, estimate) |
| Kit, at max, per man | 0 | at most 5,500 (parked table, information only) |
| File, max kit | n/a | about 50,000 or less (33,600 + 16,500, estimate) |
| Atlas | 2048 x 1024, 10.67 MiB | **2048 x 2048, 21.33 MiB** |
| Class ceiling | 32 MiB / 3072 px | headroom **10.67 MiB**; the edge is 2048, 1024 px under the ceiling |
| Mass cost | `umm_zeitoun_4_clearance`: 14 units, 42 figures | +318,000 skinned triangles (estimate); 7,000-triangle option +193,000; memory +10.67 MiB, gate `pnpm perf:memory` |
| Draw calls | 5 role meshes a file | **+0 for the kit** (it joins its host's primitive); the body's mesh count is whatever the Meshy import gives, to be counted against `pnpm perf:census` (12.348 +-5 %, CI-gated): **not established until built** |
| Encoded twin | 2.06 MB | to be measured; ceilings 512 KiB/64 KiB are for damaged vehicles, not here |

If the lead prefers to keep the 2048 x 1024 atlas, the body is textured on a smaller sheet (about half the texel
density a man; the Yahalom/demo plan judged 2048 x 2048 necessary for close-up garage reads). Texture memory stays
a ratchet: nothing here raises it, and the new file is checked by `validate:meshes`'s texture budget row.

---

## 5. The kit: tiers, tracks and what a Sarim irregular would carry

### 5.1 The mapping, and why it is parked

The KDF contract (`kit-contract.ts`, `inf_kit_parts.py`): a part node is `kit_<track>_<tier>_<part>[_<L|R>]_<figure>`,
tracks `armour`, `sensors`, `firepower`, three tiers each; the runtime shows the parts of every tier the account owns,
and `applyUpgrades` (`packages/data/src/upgrades.ts`) patches the numbers of the same tiers. **`sarim_rifles` has no
track, no tier and no purchase path** (the scope question). The table below is the design a ruling would build; the base gear of
item 5 is what ships without one. **Opening Sarim upgrades needs:** the schema and the validator gate (`tools/validate_data.mjs:472`), tracks and prices through `validate_balance.py` and `pnpm balance`, and a Garage and brigade-account surface; the lead's ruling. Nothing in the table touches the numbers: a patch whitelist
(`hull.hp`, `hull.armor.*`, `hull.suppression_resistance`, `sensors.optics`, `sensors.sight_tiles`,
`weapons[i].accuracy|penetration`) is the data side, owned by the balance work, not by art.

### 5.2 The kit table (proposal; visible kit only; generic irregular gear)

| Track / tier | Parts (host bone, role) | Reads as | Triangles a man (estimate) |
|---|---|---|---|
| **armour 1** | surplus vest, no plates visible, cloth-covered (spine, uniform); surplus cloth-covered helmet, **headwrap left showing at the brow and neck** (head, uniform) | first protection | 450 |
| **armour 2** | front and back plate pockets and side cummerbund (spine); heavy neck scarf; knee pads (thigh L/R) | plates in the vest | 700 |
| **armour 3** | second vest layer with shoulder yoke (spine); helmet with ear flaps (head); elbow pads (upperarm L/R) | well armoured | 800 |
| **sensors 1** | sand goggles pushed up on the helmet or brow (head, `uniform` role); hand torch taped to the vest strap (spine) | basic night and dust gear | 220 |
| **sensors 2** | hand radio on the chest strap with a short whip, **sar0 only** (spine); binocular case (pelvis) | a leader with a radio | 350 |
| **sensors 3** | helmet-mounted night monocular on a mount (head); **no back-mounted radio pack** (see section 9) | night capability | 380 |
| **firepower 1** | four-magazine canvas chest rig is base gear; here a taped magazine pair coupling and a rifle red-dot (weapon) | quicker reloads, an optic | 400 |
| **firepower 2** | side-rail 4x scope (PSO-pattern, weapon); foregrip; rifle torch (weapon) | a marksman's rifle | 600 |
| **firepower 3** | underslung grenade launcher (weapon); grenade bandolier (pelvis, uniform) | a heavy rifleman | 700 |
| **Sum** | | | **about 4,600, under the 5,500 plan** |

Palette: texel blocks from `data/palette.json`'s ramps, kept in the family of the irregular's cloth (`dust`, `olive`,
`gunmetal`, `basalt`; index 0 is the LIGHTEST, so verify the direction before the export); **no `signal`, no
`reserved.team`**, no red-green cloth that reads as a flag or a faction marker, no writing. Colour is applied from
the baked texel blocks (the file is a textured-infantry exemption), never a new material.

**Cue to protect:** the plain headwrap is the strongest cue that tells this unit from KDF infantry at play zoom. A steel helmet pulled down over it (the first draft of armour 1) erases that cue, so the helmet is a cloth-covered shell with the wrap showing, and the reviewer checks the 64 px read of every tier.

Why these items: an irregular's equipment is mixed, surplus and civilian-sourced: cloth and canvas chest rigs, cloth-covered
helmets, surplus vests, hand radios, AK-pattern rifles with side-rail optics and underslung launchers.
These are the generic items and none carries a marking. Real-world references are in section 12.

Rules from the lead that bind (`rts-art-direction`): kit looks real at real sizes, no boxy "robot" exaggeration;
no kit mark in the world (kit reads on the unit icon, `kitIconSignHtml`, DOM); no status marks.

### 5.3 How the branched tiers (GH-1384) would read on this figure

Measured: `BRANCHES_OPEN` is `false` (`packages/data/src/branches-open.ts`); thirteen KDF types branch ONE track's
tier 3 today (e.g. `inf_squad` firepower 3: `red_dot` against `steel_core`); a branched tier reads as its envelope
while closed. The ruled rule (design §3.3 and its list on `apc_kipod`/`dozer_d9`): **parts follow the TIER, not the
branch.** On the figure nothing changes: both branches of a branched tier 3 show the same tier-3 parts, and the branch
reads only as the split corner star on the unit icon. If Sarim ever gets tracks and the lead branches
`sarim_rifles`, the natural split is firepower 3 (an optic branch against a launcher branch), drawn as the tier-3
parts above with no extra art. A branch-specific part set would be a new request: two sets of one tier, at most
+700 triangles a man and 0 credits (code parts), and I do not recommend it.

---

## 6. Review rounds and the Metal check

- **Reviews:** at most 4 Opus high-effort rounds, sheet by sheet, as for the engineers (4) and Yahalom (2). Round 1
  after the fit: gun, hands, base gear, scalings. The reviewer's tools: `tools/render_clip_pose.py` stills across
  every clip and `tools/src/perf/gait-captures.ts` for runtime behaviour. The builder does not judge its own output;
  `tech-artist` reviews for realism, readability and cost.
- **Metal check, one:** `pnpm inf-kit:capture -- --garage --dpr=2 --unit=sarim_rifles --port=<own> --gpu=metal`,
  music off, one browser, through the tool's own dev server. **Not established:** the garage tool takes a team only
  from its `TEAM_CHECKS` table (as it did for Yahalom, which needed a row) and the Garage is the KDF player's bay, so
  with no Sarim upgrades there is no garage surface for this unit. Unless Sarim upgrades open, the Metal check
  is a sandbox capture of the figure (`?sandbox=<map>` with a Sarim force) on the play camera at min, default and max
  zoom, the garage-style close-up taken from the review stills. Say which at the first sheet.
- **Garage close-up framing in every approval render** (the 15 Nov standing rule), at four turntable angles.
- The Metal browser run is one run; a rerun is asked of the manager first.

---

## 7. The work pose, the hold and the per-man hold station (GH-1573)

No `work` clip (item 6). The hold is the shipped one: both fists closed on the rifle at the right shoulder, the
kneel set (`kneel`, `kneelIn`, `kneelOut`), `pinned`, `fire`/`moveFire` with recoil, authored in code, never hand-posed.

**GH-1573 applies.** The skinned teams carry ONE hold station taken on the first man (`rl_hands.stations`); a man
whose girth differs sits off it by about `0.204 m x (girth difference)` (their reading: 17.8 mm at an 8 % step on
`yah_b`, 21.4 mm on `demo_b`). With the men of item 3 the station man is `sar0` (0 %), the others are 3 % off:
about **6 mm, a lower bound** (estimate from that formula; it counts girth only, and the heights also move by -3.5 % and +3.5 % from 1.72 m, which the formula does not include; to be measured). That is why item 3 keeps girth to 3 %. It does not fix
the issue: a fix per man is GH-1573's own slice and moves `demo_squad` and `yahalom_squad` bytes too. Plan: ship with
the measured error named, and re-read the contact floors (`CONTACT_NAMED`, 0.12 / 0.10) after GH-1573.

Also noted: `sarim_rifles` today has "open claws"; this plan's new body gives it the closed fists of the other skinned
squads, a visible improvement the lead asked for on 30 Oct ("disproportionate hands").

---

## 8. Fixture and exemptions

**Fixture (item 8).** Freeze today's file as `tools/src/fixtures/sarim_rifles_rigid_<sha>.glb` (the directory's README
explains the naming) for any test that reads it as a FAILING input. The exact set is read in the build, from the grep
below.

**Rows that read today's Sarim bytes and will change (measured by grep; each one is re-read, none is silenced):**
- `mesh_hand_census.test.ts:58` `HAND_CENSUS_EXEMPT.sarim_rifles` ("open claws on all three riflemen") and
  `mesh_hand_holds.test.ts:136` ("open claws on the AK"): the closed hands make them **demote**; delete the rows,
  as the demotion assertion demands. They stay on Plan B.
- `mesh_gait.test.ts`: `sarim_rifles.glb move` / `moveFire` 1078 (the slip count rows, `:875`, `:912`), the weapon idle
  elevation `-30` per figure (`:2066-2068`), the facing, cadence and below-ground sets, and the death-clip files
  (`FALL_FILES`, `FALL_ALT_FILES`, `:2463`): re-measured on the new bytes, never loosened.
- `mesh_fragments.test.ts:58` (`['sar0','sar1','sar2']`): the figure ids stay the same so it holds.
- `mesh_gun_length.test.ts`: the global band `0.72 to 0.98`, the file's own check.
- `rig.py:259` `TEAM_MESH_OWNER["sarim_rifles"]` points at `import_meshy_crew_team.py` and moves to `import_meshy_skinned_team.py` (as `demo_squad` and `mortar_team` did); the `meshy-crew-teams` regex at `tools/src/glb_source_census.ts:154` drops `sarim_rifles`, so the same-stem `.blend` default applies. Both rows move in the build.

**Exemptions kept (each with a ratchet):** the pilot's named items for a Meshy skinned body (the coarse firing fist
and the contact floors, `COARSE_FIRING_FIST`, `CONTACT_NAMED`; the open carrier hem when a kit lands; the second and
third men's firing fist from GH-1573). **Anything not on that list goes back to the lead.** Never raise `IOU_LIMIT`,
lower the fill minimum or raise the texture budget to pass.

**Exemption sets:** `sarim_rifles` is already in `TEXTURED_INFANTRY_EXEMPT` and its TS twin: no change, and no new
material is added to a GLB outside those sets. The gun band: item 10, the global band, no new row.

---

## 9. Follow-ups that apply to this body

- **GH-1572, back gear in the death clips (and the PR 2679 / GH-2658 gate).** Measured on Yahalom: a 0.40 m pack lay
  **228 / 231 mm under the ground** in the backward `fall` and `wreck`; the forward `fallAlt` / `wreckAlt` are clean.
  `sarim_rifles` ships **both** pairs (measured: `fall`, `fallAlt`, `wreck`, `wreckAlt`), `pickDeathClip` picks per
  entity by hash, so about half its corpses go over backward. **Plan: carry nothing on the back in the base gear and
  no back radio pack in the kit** (item 5, section 5.2), so the backward fall has nothing to bury. **What the gate sees:** PR 2679 finds gear only as a `webbing` role mesh, a `metal` mesh, or a spine-bound kit part, so a bottle or satchel baked into `uniform`, or bound to the pelvis outside `webbing`, would never be judged. The base gear is therefore built into a `webbing` mesh (as Yahalom's was), the bottle and satchel sit at the front or side of the hip, and the build adds `sarim_rifles` to the gate's table with **zero debt lines**; any exemption is a named ratchet that may only shrink. If you want
  a ruck, it is a named design decision with its measured depth, judged by the gate once PR 2679 is on `dev`.
  **PR 2679 is OPEN, not merged** (state read on `gh pr view` at writing; this worktree's `tools/src/mesh_gait.test.ts`
  has no gear census), so the build slice must re-read the gate's rows; any back gear on the backward `fall` is
  judged and must not be buried, and the corpse is part of the review, not only the living clips.
- **GH-1573, the per-man hold station** (section 7): ships named at its measured value (a lower bound of about 6 mm before measurement).
- **The Sarim wound twin** `wounded_sarim.glb` and `wreck` pose are untouched; the dead's `down` and the
  `inf_medic_squad` rescue flow (`wounded_sarim` type) are unchanged.
- **The cable spool GH-1509 and the Rifle Squad's back-plate tooling** (`tools/units/yahalom_back_plate.py`) do not
  apply: no back plate, no pack.
- **A new `rl_gait` and a below-ground census:** the new body's stride and the moveFire clip are re-measured by
  `pnpm gait:meshes`; a gait clamp doing real work is a defect to report.

---

## 10. The build, in the order that is load-bearing

For the figure (infantry, `docs/agent-notes/mesh-units.md`, "The 60 mm Mortar Team on the Rifle Squad's body", the
precedent; each step is a later slice, after approval):

`tools/units/sarim_rifles_gear.py` (the `webbing` mesh, after `mortar_team_gear.py`) -> `import_meshy_skinned_team.py --
sarim_rifles` (a new `SOURCES` row; it writes the GLB, `rl_hands` and `art/src/units/sarim_rifles.blend` itself) ->
`pnpm motion:meshes` (re-run from `--from=<rev>`: the pass refuses a file it has been through) -> `pnpm gait:meshes` ->
(when Sarim upgrades open: `tools/units/export_infantry_kit.py`, `pnpm kit:meshes -- --teams`) -> `pnpm encode:meshes` ->
`assets/meshes/`.

**Not in this pipeline:** `export_mesh_team.py` (the importer replaces it), `pnpm hands:meshes` (`HANDS_TEAMS` is the rigid
`inf_squad` graft only) and `pnpm elbow:meshes` (`ELBOW_FIGURES` covers 13 rigid teams, none skinned).

**Motion identity:** the `sarim_rifles` mocap source is kept (`tools/units/mocap.py:91`, `source="sarim_rifles"`), so the
clips are the Sarim capture's and do not inherit the KDF pilot's `meshy_soldier` retarget.

**Rows that must move:** `tools/units/rig.py:259` `TEAM_MESH_OWNER` and the `meshy-crew-teams` regex at
`tools/src/glb_source_census.ts:154` (section 8). Then `docs/ASSET_PROVENANCE.md`, `art/ATTRIBUTION.md`, portraits
through `tools/render_unit_portraits.py` (team and lead), and `rig.SUPPORTED_TEAMS` and `PART_BONE` extended where a
part is added, never silenced. `mesh-catalogue.ts` is unchanged (`sarim_rifles` is already in it). Never
`mathutils.noise`. Verify the exported GLB, not the script: stills across every clip, then:

```
pnpm validate:meshes
npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts
```

with the gate output verbatim in the PR. If a script needs the blend root, set `RL_BLEND_SOURCE_ROOT`.

---

## 11. Credits and the ledger

| Line | Planned | Cap |
|---|---|---|
| Body: preview 20 + refine 15 + remesh 5 | 40 | 100 (at most 60 under the two-failure stop) |
| Part references | 0: the base gear is code in a `webbing` mesh (item 5), so no Meshy reference is bought | 0 |
| **Unit** | **40** | **100 (hard)** |

A Meshy reference for the rig or satchel would be a new ask (about 15 credits on the lite tier), not a default.

Rules: every call is announced in the ledger with its credits before it is made; the prompt text and the dry run are
shown to the lead before the call (the 15 Nov process note: the Yahalom body prompt went out before the lead saw it);
one unit per Meshy call; the previews' `task.json` and thumbnails are committed on failure as at Yahalom; the
two-failure stop is systematic, not discretionary. Estimates are to be confirmed with `pnpm meshy -- estimate`
(credit prices from `docs/ART_PIPELINE.md`: 20 for a preview on `meshy-6`, 5 on the lite tiers).

---

## 12. References (links only)

Gathered and fetched on 17 Dec 2026 (HTTP 200 each unless noted). No image was downloaded, copied or committed. Licences are as each page states them. Stature for item 3 has no source here: those heights stay proposals.

**Fiction rule for the artist.** Model the equipment and how it is worn. Do
not model any flag, patch, unit marking, slogan, painted text or stamp. Every
link where one is visible or likely is marked **INSIGNIA**.

**Keffiyeh caution.** The black-and-white fishnet keffiyeh pattern is a
strong national and political symbol, and checked patterns in general read as
markers. For Sarim, use a plain, single-colour, unpatterned headwrap (solid sand or olive).


### 12.1. Base irregular rifleman (civilian or mixed clothes, face wrap, footwear, sling-carried AK)

| URL | Shows | Licence | Notes |
|---|---|---|---|
| https://commons.wikimedia.org/wiki/File:Masked_rebel.jpg | Close-up of a man with a black cloth face wrap, a knit cap and a printed T-shirt, holding a wood-stock AK upright (Libya, 2011). | CC BY-SA 2.0 (Al Jazeera English) | Visual check: no insignia. The T-shirt carries English print; ignore it. Best reference for the face wrap and soft cap. |
| https://commons.wikimedia.org/wiki/File:Ajdabiya_checkpoint_-_Flickr_-_Al_Jazeera_English.jpg | Two men in civilian jackets and jeans at a pickup truck, one holding a rifle, one an RPG (Libya, 2011). | CC BY-SA 2.0 | Visual check: no flags in frame. Shows mixed civilian layers and boots or trainers. |
| https://commons.wikimedia.org/wiki/File:USMC-100604-M-5332N-083.jpg | A training role-player in a civilian shirt, a head wrap and sunglasses, loading an AK. | Public domain (US DoD) | Visual check: no insignia. Afghan-style dress, worn for a US exercise. Use it for the head wrap and the hand pose on the rifle. |
| https://commons.wikimedia.org/wiki/File:Arming_up_-_Flickr_-_Al_Jazeera_English_(4).jpg | A roadside group of armed civilians in jackets, trousers and trainers; mid-distance silhouettes (Libya, 2011). | CC BY-SA 2.0 | Visual check: no flags in frame. Useful for silhouette and proportions at RTS distance. |
| https://www.dvidshub.net/news/110019/live-action-role-playing-done-right-marine-corps-way | A DVIDS article on insurgent role-players in "Middle Eastern garb" carrying AK-47s (2013). | Public domain (DVIDS) | Fictional training OPFOR, so no real group. The photos are small. |

### 12.2. Chest rigs (Type 56 / Type 81, Rhodesian-style, generic 3-4 magazine AK)

| URL | Shows | Licence | Size stated |
|---|---|---|---|
| https://commons.wikimedia.org/wiki/File:Chicom.jpg | A green Chinese Type 56 AK rig laid flat: three centre magazine pockets with toggle flaps, a small pouch at each side, and a crossed-strap harness. | Public domain | No size stated. Visual check: no markings. Best clean front view. |
| https://commons.wikimedia.org/wiki/File:A_chest_rig_on_the_ground_in_Aleppo-_December_2024.png | A plain olive multi-cell chest rig lying on Levant roadside ground (Aleppo, 2024). | Public domain | No size stated. Visual check: no insignia. Gives a real Levant setting and wear. |
| https://commons.wikimedia.org/wiki/File:050814-A-AB374-028_-_Iraqi_soldier_examines_flak_vest_that_was_found_outside_of_a_house_during_a_patrol_in_Rawah,_Iraq.jpg | A soldier WEARING a black 4-cell AK chest rig high on the chest over a uniform, holding a found flak vest (Iraq, 2005). | Public domain (US Army) | No size stated. **INSIGNIA**: state army uniform, helmet and goggles; use the rig position only. Also counts for category 3. |
| https://middleeastmilitaria.com/iraqitype56chestrig.html | A collector page: two Iraqi-used Type 56 rigs, light green and tan. Three AK pockets plus four small pockets; snaps and D-rings added locally. | Collector photos; rights not stated | No size stated. **INSIGNIA**: Arabic numbers and writing painted on the green rig; ignore them. |
| https://middleeastmilitaria.com/war-on-isis-iraqi-army-chest-rigs.html | A black Chinese-made copy of a PLCE-style rig recovered in Mosul: three front magazine pouches, two side pouches each side, and a buckle closure. | Collector photo; rights not stated | No size stated. No markings described. |
| https://helikon-tex.com/en/chicom-chest-rig-corduraen.html | A manufacturer page for a modern Chicom-pattern rig (three AK pockets), with photos worn on the chest. | Manufacturer page | **20 x 5 x 48 cm (h x w x l), 430 g.** Reproduction; use it for scale only. |
| https://kommandopost.com/2015/08/26/chinese-type-56-ak-chest-rig-chicom/ | A blog with front and back photos of two Type 56 samples (mud brown, green); shows the oiler pocket and the rubber-lined lips. | Blog; rights not stated | No size stated. |
| https://www.venturesurplus.com/products/type-81-chicom-chest-rig/ | A Type 81 rig: four AK magazine pockets, two small side pockets, loop-and-toggle closures. | Retail page | 15 oz (about 425 g); no cm. |
| https://mistymountainsupply.com/shop/p/vietnamese-army-current-issue-chest-rig-k17-pattern | A K17 rig (Type 81 descendant): four single-stack magazine pockets and six grenade pouches; fits 7.62x39 AK magazines. | Retail page | No size stated. Camouflage fabric; colour it Sarim-neutral. |
| https://kommandostore.com/pages/pattern-83-history | The SADF Pattern 83 history page, a Rhodesian-lineage X-harness rig that takes AKM magazines among others. | Retail and history page | No size stated. |
| https://www.thefirearmblog.com/blog/2023/06/06/tfb-review-kommandostore-pattern-84-chest-rig/ | A review of a Pattern 84 rig: three double magazine pouches flanked by two utility pouches, shown with AK-74 magazines. | Review; rights not stated | No size stated. The final re-check timed out (earlier fetch answered 200). |
| https://www.knifecountryusa.com/store/product/316917.316922/mil-tec-4483-od-mag-carrier-chest-rig.html | A generic Mil-Tec 4-cell rig: four large AK-capable pockets, two small pockets, OD polyester. | Retail page | 20 x 9.5 x 1 in is the PACKAGE size, not the rig; 1.08 lb. |
| https://commons.wikimedia.org/wiki/File:ChestRig-MRKOWW.jpg | A coyote MOLLE chest rig, close-up (L3 "upgraded" look). | CC BY-SA 3.0 | **INSIGNIA**: a national flag patch on the top pouch; do not model it. |

No source states the original Type 56 magazine pocket size in cm. The nearest
real figures are the Helikon reproduction above, and Varusteleka's Type 79
pouches at about 12.5 x 4 x 3 cm, which are SMG pockets and too small for AK
magazines. Varusteleka and the Kommandostore product pages refused automated
fetches (HTTP 429), so they are left out.

### 12.3. Light body armour an irregular would scavenge

| URL | Shows | Licence | Size stated |
|---|---|---|---|
| https://commons.wikimedia.org/wiki/File:Flakjacketparts.png | A British surplus flak vest: a plain OD cover and its soft armour insert, side by side. | CC BY-SA 3.0 | No size stated. Visual check: no markings. |
| https://commons.wikimedia.org/wiki/File:M69_2.JPG | A US M69 frag vest (Vietnam era) on a hanger, front view, OD nylon with a collar. | CC BY-SA 3.0 | No size stated. The inner label is visible; ignore it. |
| https://commons.wikimedia.org/wiki/File:Body_armor_fragmentation_protective_vest_ground_troops.jpg | A PASGT vest with woodland and desert covers, laid flat. | CC0 | No size stated. Visual check: no insignia; there is a paper tag. |
| https://commons.wikimedia.org/wiki/File:US_Navy_070709-N-5555T-002_Suspected_Iranian_money_and_a_flack_jacket_found_in_the_home_of_a_local_Iraqi_man_who_was_detained_by_the_1st_Battalion,_30th_Infantry_Regiment_in_the_Arab_Jabour_region_of_Iraq_is_shown.jpg | A woodland surplus vest found in a house, laid on a tiled floor: exactly the "scavenged" look. | Public domain (US Navy) | No size stated. Banknotes lie on top; ignore them. |
| https://en.wikipedia.org/wiki/Personnel_Armor_System_for_Ground_Troops | Text and photos for PASGT. | CC BY-SA (text) | **Vest 3.2-4.9 kg; helmet 1.41-1.91 kg** by size. |
| https://middleeastmilitaria.com/nif-misc-iraqi-plate-carriers.html | Five Iraqi-used plate carriers and soft vests (black and tan; some MOLLE, one slick vest worn under a chest rig). | Collector photos; rights not stated | No size stated. No markings described. |
| https://commons.wikimedia.org/wiki/File:ELMON_Plate_Carrier.png | A plain modern plate carrier with MOLLE, studio shot (L3). | CC BY-SA 4.0 (manufacturer upload) | No size stated. Visual check: no patches. Tiny image. |

### 12.4. Headgear (none or scarf, soft cap, surplus steel or composite helmet)

| URL | Shows | Licence | Size stated |
|---|---|---|---|
| https://commons.wikimedia.org/wiki/File:Kuffiya_from_Syria.jpg | A red-and-white check shemagh laid out as a triangle, showing its fringe and fold. | CC BY 4.0 | No size stated. For the fold, the fringe and how it is tied only: the pattern is not used (plain headwrap, above). |
| https://commons.wikimedia.org/wiki/File:Kufiya.jpg | A tan and red scarf with fringes, hanging. | Public domain | No size stated. Low resolution. |
| https://commons.wikimedia.org/wiki/File:Masked_rebel.jpg | A knit soft cap with a face wrap (see category 1). | CC BY-SA 2.0 | |
| https://commons.wikimedia.org/wiki/File:SSh-68.jpg | A plain olive Soviet SSh-68 steel helmet, three-quarter view. | CC BY 4.0 | Visual check: no markings. |
| https://commons.wikimedia.org/wiki/File:Ssh-68_Liner.jpg | The SSh-68 liner and leather chinstrap, riveted to the shell. | CC BY 4.0 | |
| https://commons.wikimedia.org/wiki/File:%D0%A1%D0%A8_68.jpg | An SSh-68 (East German use), exterior. A companion file shows the inside. | CC0 | |
| https://en.wikipedia.org/wiki/SSh-68 | SSh-68 data. | CC BY-SA (text) | **About 1.3 kg; size 2 is 290 x 270 x 170 mm** (L x W x H). |
| https://commons.wikimedia.org/wiki/File:PASGT_KPot.jpg | A PASGT composite helmet in a 6-colour desert cover. | CC BY 4.0 | **INSIGNIA-lite**: a service name is written on the cover; ignore it. |
| https://www.middleeastmilitaria.com/nifpasgtkevlariraqihelmet.html | An Iraqi-used PASGT helmet with a locally made chocolate-chip cover, faded. | Collector photo; rights not stated | No size stated. No markings described. |

There is no good link for a plain baseball cap or a boonie hat; use any
stock reference.

### 12.5. Weapon furniture (optic on side rail, taped magazines, wood vs polymer, sling)

| URL | Shows | Licence | Size stated |
|---|---|---|---|
| https://commons.wikimedia.org/wiki/File:AKM_automatkarbin,_Ryssland_-_7,62x39mm_-_Arm%C3%A9museum.jpg | A museum AKM (1971), both sides: wood stock, wood handguard, steel magazine. | CC BY 4.0 (Swedish Army Museum) | No size stated. Clean profile for modelling. |
| https://commons.wikimedia.org/wiki/File:Type_56.jpg | A Chinese Type 56, wood furniture, profile. | Public domain (ATF) | |
| https://commons.wikimedia.org/wiki/File:Ak-74mpdomain.JPG | An AK-74M-pattern rifle with black polymer stock and furniture, profile (airsoft replica). | CC0 | The polymer counterpart to the wood rifles above. |
| https://commons.wikimedia.org/wiki/File:AK-74M_with_collimator_sight_PKM-Alpha.jpg | A polymer AK-74M with a red-dot sight on a side-rail mount. | CC0 | |
| https://commons.wikimedia.org/wiki/File:Saiga_Mk_%26_PSO.JPG | An AK-pattern Saiga carbine with a PSO-style 4x24 scope on the receiver side rail, leaning on a car. | CC BY-SA 3.0 | A civilian rifle, so no military markings. |
| https://commons.wikimedia.org/wiki/File:Pso-1onsvd.jpg | A PSO-1 scope on its side-rail mount, close-up. | CC BY 3.0 | |
| https://en.wikipedia.org/wiki/PSO-1 | PSO-1 data. | CC BY-SA (text) | **375 mm long, about 0.6 kg, 4x**, offset left of the receiver. |
| https://www.militarytimes.com/skillz/2019/03/20/3-ways-to-mount-an-optic-to-that-rail-less-ak-of-yours/ | Photos of three AK optic mounts: side rail, gas-tube rail and handguard rail. | Article; rights not stated | No height figures. |
| https://commons.wikimedia.org/wiki/File:AK-47_magazines_and_a_Mauser_bayonet_seized_by_the_USMC_from_insurgents_in_Al_Anbar,_Iraq.jpg | Seized AK magazines, including a taped pair, beside a bayonet (Iraq). | Public domain (USMC) | Visual check: no markings. |
| https://commons.wikimedia.org/wiki/Category:Jungle_style_magazines | A Commons category of taped and clamped magazine pairs. | Mixed (per file) | Several files show national uniforms or flags; pick object-only shots. |
| https://enemymilitaria.com/product/soviet-north-vietnamese-army-viet-cong-cuban-iraqi-ak-47-sks-akm-khaki-green-canvas-sling-1960/ | An original 1960 Soviet AK canvas sling, khaki green. | Retail page | No size stated. Dealer copy elsewhere gives about 27-30 mm wide canvas. |

### 12.6. Back and belt kit (daypack or canvas bag, water bottle, grenade pouch, radio)

| URL | Shows | Licence | Size stated |
|---|---|---|---|
| https://survivalpreps.blogspot.com/2017/01/russian-surplus-veshmeshok-pack.html | A Soviet veshmeshok canvas sack-pack with a single strap. | Blog; rights not stated | **About 45 x 67 cm, about 30 L.** |
| https://berlin.museum-digital.de/object/72138 | A Soviet field flask (aluminium, green), museum record with photo. | CC BY-NC-SA 4.0 (Museum Berlin-Karlshorst) | **6.5 x 19.5 x 12.5** (unit not given; cm implied). |
| https://middleeastmilitaria.com/saddam-era-iraqi-canteens.html | Three Iraqi canteens: a P44-style metal one and two P58-style plastic ones, with belt covers. | Collector photos; rights not stated | No size stated. **INSIGNIA-lite**: property stamps on the bottles. |
| https://middleeastmilitaria.com/saddam-era-iraqi-ammo-pouches.html | Iraqi-used belt pouches: Russian and Romanian 3-cell AK pouches, an East German 4-cell, and others. | Collector photos; rights not stated | No size stated. The East German pouch is in rain camo. |
| https://hessenantique.com/mil-tec-black-double-ak47-magazine-pouch/ | A generic double AK magazine belt pouch. | Retail page | **15 x 19 x 7 cm.** |
| https://commons.wikimedia.org/wiki/File:Baofeng_UV-5R.jpg | A Baofeng UV-5R cheap handheld radio, front view with antenna. | CC BY-SA 4.0 | Brand logo on the radio; drop it. |
| https://commons.wikimedia.org/wiki/File:Baofeng_BF-888S.jpg | A Baofeng BF-888S, a simpler cheap handheld. | CC BY-SA 4.0 | Brand logo; drop it. |
| https://en.wikipedia.org/wiki/Baofeng_UV-5R | UV-5R data. | CC BY-SA (text) | **95 x 55 x 30 mm; 265 mm tall with antenna; about 400 g.** |

---

### 12.7. Gaps and rejects

**Gaps:**
- No clean, verifiable photo of a radio worn on a chest rig.
- No good dedicated grenade-pouch page that fetches: Varusteleka and Army & Outdoors answered HTTP 429, and the eBay and Etsy listings are unstable. The Type 56 and K17 side pouches above double as grenade pouches.
- No measured Type 56 pocket size.
- No good Levant-specific base-rifleman photo without a group flag. The Libyan and Afghan-style shots above are the closest clean ones.

**Rejected after a visual check or on context:**
- VOA "FSA fighter" images: group-named and dark.
- Kurdish Front fighters: group context and a VOA logo.
- Polish AKMS: national flag patch.
- Iraqi soldier with RPK: state uniform, and not a rifle.
- Ajdabiya checkpoint (1): political flags.
- Splitterschutzweste1: shows only a label.
- Combined Resolve "Friend or Foe": the subjects are uniformed soldiers.

## Not established here (said plainly)

- **The estimate for the Meshy calls:** `pnpm meshy -- estimate` was not run; the figures are from `docs/ART_PIPELINE.md`
  and the prior approvals.
- **A Sarim upgrade surface:** none exists (the scope question); how the Metal check and the kit reach the player is a ruling.
- **How well the v7 fit tools suit a Sarim body or the fallback's rigid body** (Plan B): never run on either.
- **The draw-call and frame effect** of the new body (the census, the heaviest Sarim mission): measured only in the build.
- **PR 2679's gate rows** against this body: the PR is open and its test is not in this worktree.
- **Stature numbers** for Sarim men: proposals; sources are for the References section.
- **No `.blend` is tracked for today's `sarim_rifles.glb`:** the existing file cannot be re-exported from source.
