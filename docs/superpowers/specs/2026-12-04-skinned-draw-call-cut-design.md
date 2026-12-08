# Performance C2a: the skinned draw-call cut (design and cost)

**Status:** design and cost only. Nothing is built; the build is GH-2066. Asked by the factory manager (GH-2065, lane B, R2).
**Reviewer:** tech-artist (the look cost, section 5).
**Parent:** the commercial-readiness plan, track C ("performance"); the art track (A) waits on section 6.

Every number below is a **draw-call count**, read with `pnpm perf:census`'s own instrument (`readCensus`, the per-object draw
list), on SwiftShader, `high`, 1280x720 at DPR 1, `beit_sahwan_outskirts`, seed 20260827, tick 135, 267 living, on `dev` at
`2f1ec03b3`. A count is the same on SwiftShader as on Metal (`docs/PERFORMANCE.md`, "The CI gate"). It is **not** a frame time:
section 7 says what that leaves unmeasured.

---

## 1. What the 12.35 is made of

The gate pins 12.348 calls per living unit. The same instrument reads **12.210** on `2f1ec03b3` (3,391 calls at the checkpoint,
131 in the empty scene, 267 living; PASS, two pages agreeing). That is the control every prototype below is compared with.

The draw list says what a living unit is made of. Every mesh of a unit is drawn three times (the sun's depth pass, the GTAO
normal pre-pass and the colour pass) and the occlusion outline once more:

| part of the 12.210 | calls | per living unit | share |
|---|---|---|---|
| infantry role meshes (skinned), all three passes | 1,542 | 5.775 | 47% |
| vehicle role meshes (rigid, not skinned), all three passes | 1,412 | 5.288 | 43% |
| occlusion silhouettes (infantry and vehicles) | 298 | 1.116 | 9% |
| the rest (selection ring, particle batches) | 8 | 0.03 | 0% |

By pass: colour 3.72, shadow 3.70, AO normal pre-pass 3.64, silhouette 1.12.

Two facts the issue's title hides, and the whole note turns on them:

1. **Only about half of the 12.2 is skinned.** 119 of the 267 living are infantry teams; each is drawn as 4.3 role meshes on
   average (4 to 9 by team: `boot`, `face`, `uniform`, `weapon`, `keffiyeh`, ...), three times. Calls per infantry team:
   1,542 / 119 = 13 plus its outline. The other 148 are vehicles and the rest, drawn as rigid parts (`hull_hull`,
   `hull_rubber`, `turret_metal`, ...).
2. **A skinned cut alone cannot take the figure below about 6.7.** Section 4 shows that floor, and what vehicles add.

Today's mechanism (so the options can be read against it): `instantiateMeshUnit` clones the template with
`SkeletonUtils.clone` and gives each living entity its own `AnimationMixer`. The clone gives **each role mesh its own
`Skeleton`** (`clonedMesh.skeleton = sourceMesh.skeleton.clone()`), so a team's bone matrices and bone texture exist once
per role mesh, 4.3 times a team. The squad rig re-parents each figure's root bones under a `Group` the renderer moves and turns
(`squad-rig.ts`), and kicks the spine for recoil, so the pose is built on the CPU from live bones, not from a clip alone.
Shipped team GLBs carry one skin, 31 to 82 joints (mean 43), 4 to 9 skinned meshes, 2,300 to 124,000 vertices
(`inf_squad`, `mortar_team` and the 77,000-vertex squads are the Meshy-textured ones).

---

## 2. The three options

### Option 1: merge a team's meshes into one skinned mesh

At template build, after the kit and role pass, the team's role meshes become one `SkinnedMesh` on the one skeleton. One mesh
means one draw per pass and one `Skeleton` per team instead of 4.3.

- **What it needs.** One material for the whole mesh, which today is one ramp-and-surface material per role. A per-vertex
  `role` channel plus a small role table (ramp, roughness, metalness, environment class, rim) read in the shader. The kit is
  stripped before the merge (`applyInfantryKit` runs first), so a kit tier is a template variant, as it is today. A civilian's
  skin and cloth tones and the wounded lift are per-role looks; they become table rows per template.
- **What the prototype showed (not in the arithmetic).** The role meshes of one team do **not** all carry the same attribute
  set: `mergeGeometries` refused a team (`uv1` on some parts, a different attribute count on others) and the census gate
  failed the run as an instrument failure, as it should. The prototype merges the attributes every part has. A shipped merge
  needs the exporter to emit one attribute set, or the loader to trim to the common one.
- **Measured: 7.772 per living unit (-4.438, -36%).** Infantry role-mesh calls 1,542 to 357, exactly one mesh per team per
  pass. Vehicles and silhouettes unchanged.
- **CPU, not measured by a count:** 4.3 times fewer `Skeleton` objects, bone-matrix updates and bone-texture uploads per team.
  By arithmetic, not by a timing: 119 teams at 4.3 skeletons of 43 bones is about 22,000 bone matrices a frame, against about
  5,100 merged.

### Option 2: instanced skinning with a bone texture

One `InstancedMesh` per (team type, role mesh), every living team of that type one instance. The instance's pose is its
bones' `matrixWorld x boneInverse`, copied each frame into one shared bone texture, a row per instance; the vertex shader
skins from its row. The mixers and the squad rig keep running on the CPU exactly as today, so recoil, kneel and per-figure
phase need no change. This is the shape the 26 Aug three.js design named as the eventual one ("a bone-matrix texture plus one
`InstancedMesh` per unit type", `2026-08-26-three-renderer-design.md`), and `mesh-unit.ts`'s own header still says the
per-entity clone is the naive first cut.

- **What it needs.** three r186 has no instanced skinning: a custom skinning stage on the colour material, the sun's depth
  material and the AO normal override (an override cannot know a per-instance skeleton), and the TSL twin each of those has on
  the WebGPU path. A hit flash, a team variant, fog visibility and the death fade (opacity, per entity) need per-instance
  attributes or a way off the instanced path; the building work did the second with `promoteToClone` / `demoteToInstance`
  (GH-2030) and the same idea fits a dying or garrison-cut figure here. A civilian's tones and a kit tier split a type into
  more sets.
- **Measured (a count prototype that draws every set in its bind pose; a draw is a draw whatever its vertex shader does):**

  | variant | per living unit | change | calls |
  |---|---|---|---|
  | role meshes instanced, outlines as today | **7.075** | -5.135 (-42%) | 2,020 |
  | the infantry outlines instanced too | 6.738 | -5.472 (-45%) | 1,930 |

  The count stops depending on how many teams there are: **43 sets** (a set per type per role mesh), 129 calls in the three
  passes, against 1,542.
- **Bandwidth.** About 119 teams x 43 joints x 64 B = 330 KB of bone matrices a frame at the checkpoint (about 20 MB/s at
  60 fps), 460 KB at the 400 checkpoint. No per-type clip texture: the poses come from the live mixers.
- **Break-even.** The sets cost 129 calls whatever the count, and a clone team costs 13, so instancing wins from about ten
  infantry teams. Sets for a type that is not on the field have `count` 0 and draw nothing.

### Option 3: baked vertex-animation textures for far figures

For figures far from the camera, replace the skinned clone by a static, low-poly mesh whose vertices are animated from a
baked texture (clip x frame x vertex), instanced per type. Near figures stay as they are.

- **What it needs: a figure re-export.** A VAT stores a position per vertex per frame. The shipped meshes are 10,000 to
  124,000 vertices (mean 33,000, median 17,000). Over the three clips that matter at a distance (idle 1.33 s, move 0.67 s,
  fire) at 20 fps, about 50 frames at 8 B a vertex, a 15,000-vertex team is **6.5 MB** and `inf_squad` alone is **54 MB**,
  about 170 MB for the 27 teams. At a far LOD of 2,000 vertices it is 0.9 MB a team and about 24 MB for all. That LOD does not
  exist; a team's far mesh has to be authored and exported (the Meshy figures cannot simply be decimated to a rig-free
  mesh and keep their read), so **option 3 is the one that needs a figure re-export, and track A waits for it.**
- **Measured:** the same count as option 1 plus option 2 for the far population, because a far figure is one merged mesh drawn
  as one instanced set per type: **6.693** when every figure is far (-5.517, -45%; 27 sets' calls instead of 1,542).
  The census camera has one zoom, so it reads all-or-nothing: with a fraction `f` of the infantry far, the figure is
  `12.210 - f x 5.517` (about 9.45 at `f` = 0.5), and a near frame gets nothing.
- **What it loses.** Per-figure phase, recoil and kneel, and blending between clips (the 26 Aug design rejected VAT for
  exactly this). Acceptable at a distance, and a pop at the near/far swap that needs a crossfade and a hysteresis band.

---

## 3. The options side by side

Control 12.210 per living unit, 3,391 calls. All on the same conditions. Each row is one census run on one page (the gate's
two-page agreement was checked on the control, whose draw lists matched; a prototype run is one page).

| option | per living unit | change | needs a figure re-export | look cost | CPU cost beyond today |
|---|---|---|---|---|---|
| 1. merge a team's meshes | **7.772** | -36% | no (an exporter tidy of attribute sets is wanted) | a role table instead of a material per role | fewer skeletons: lower |
| 2. instanced skinning, bone texture | **7.075** (6.738 with the outlines) | -42% (-45%) | no | none by design (same pose, same maths); the risk is a shader fork | 330 KB bone upload a frame; mixers unchanged |
| 3. VAT for far figures | **6.693** (all far) | -45% (far fraction only) | **yes: a far LOD per team** | far figures lose recoil, kneel, phase, blending | none on the CPU; 24 to 170 MB of textures |
| 1 + 2 | 6.693 | -45% | no | as 1 | as 2 |

Options 1 and 2 stack for a small gain (7.075 to 6.693, 104 calls): once the draw is instanced, the number of role meshes
per type no longer matters (43 sets to 9). Option 1's value on top of option 2 is the shader (one set, one material per
type) and the CPU (one skeleton), not calls.

---

## 4. What a skinned cut cannot reach, and the lever beside it

The floor of the skinned work, with silhouettes of skinned teams instanced as well, is 6.7. The vehicle half is untouched.
Vehicles are rigid parts, not skinned, and the same prototype instancing them reads:

| variant | per living unit | change | calls |
|---|---|---|---|
| option 2 plus every vehicle part instanced | **2.963** | -9.247 (-76%) | 922 |
| everything instanced, merged and with outlines (a floor, not a proposal) | 1.562 | -10.648 (-87%) | 548 |

So **instancing the vehicles is a bigger cut than the whole skinned track** (-4.1 against -5.1 on top of it), and it is the
same machinery GH-2030 built for buildings: part-level sets with a per-instance matrix. It is not skinned and it is not in
GH-2065's scope; it is named here so the plan can decide. Its hazards are real (the running-gear material clone on a vehicle's
first moving frame, the kit graft, the team mark's object-space test, the wreck twin and the damage pass) and were not
costed.

---

## 5. Look cost, for the tech-artist

- **Option 1** is the only one that changes how a figure is shaded: roughness, metalness, environment class (a metal part
  takes the sky environment, a cloth part must not), rim and ramp are per role today and become rows of a role table. The risk
  is a role that reads differently by a table lookup (a per-vertex role index interpolates across a seam), which a merged
  geometry avoids only if the role is a flat attribute, not interpolated. Needs a close-up check on the textured Meshy teams
  (one baked material, so the cheapest) and on the kit-built ones.
- **Option 2** changes no pixel by design. The risks are numerical (a custom skinning stage against three's own) and
  structural (the AO and sun passes must skin the same way). Check with the visual gate's equal-pixels method used for the
  buildings (GH-974): a few edge pixels from float32 are expected, not a pose.
- **Option 3** is visible: far figures stop recoiling, kneeling and desynchronising their steps, and the swap pops. Judge it
  at the zoom where the far set starts.

---

## 6. Which option needs a figure re-export

- **Option 3 does, and only option 3 does.** A far-LOD mesh per team, authored and exported (rig-free, about 2,000 vertices),
  then a bake pass for the three clips. **Track A waits for it** if option 3 is chosen.
- **Option 1 does not** need one. A clean exporter output (one attribute set across a team's role meshes) is wanted, not
  required: the loader can trim to the common attributes, as the prototype does.
- **Option 2 does not** need one: bones and clips are read from the shipped files.

---

## 7. What these numbers do not say

- **No time.** The census counts calls. The 1,542 calls removed from infantry are a saving of about 0.0036 ms a call plus
  0.65 ns a triangle on the GH-2017 price model, which gives a figure only for submission. The GPU vertex cost of skinning
  (instancing does not change it; VAT would remove it for far figures) and the CPU cost of building the bone texture were not
  measured. GH-2066 should read both on Metal before it commits to option 3.
- **Bind pose.** The instancing prototypes draw each set unskinned, so triangles, fill and the shadow are not those of a real
  skinned instance. The call count is right; nothing else is.
- **Frustum culling.** The prototype sets do not cull per set, so a type whose only members are off-screen still draws one set.
  The error is a few calls at most and the wrong way for the saving.
- **One checkpoint, one map, one roster.** 119 infantry teams and 148 other units at tick 135 on the outskirts bench. A mission
  with a different mix moves the split in section 1 and not the method.
- **One page per prototype.** The control's two-page agreement was read; the prototypes ran once each.

### How the prototypes were checked

- **Cross-check by arithmetic.** Calls before, minus what the prototype removed, plus what it added, equal what the census
  read. Option 1: 3,391 - (1,542 - 357) = 2,206, read 2,206. Instanced: 3,391 - (1,542 - 42) + 129 = 2,020, read 2,020. With the
  outlines: 3,391 - 1,500 - 99 + 138 = 1,930, read 1,930. Merged and instanced: 3,391 - 1,500 + 27 = 1,918, read 1,918.
  Vehicles too: 3,391 - 1,500 - 1,412 - 42 + 485 = 922, read 922.
- **The instrument could fail.** The first merge attempt tripped the gate (`INSTRUMENT FAILURE`, two page errors, no number
  taken), which is what keeps a prototype that quietly falls back to proxy boxes from reading as a saving.
- **Left out on purpose.** The prototype is `prototype.patch` in `2026-12-04-skinned-draw-call-cut/` and is **not** applied on
  `dev`: it merges onto the first role's material and draws bind poses, so it must never ship. `README.md` there says how to
  re-read each number (`VITE_PROTO=merge`, `inst`, `inst,sil`, `inst,rigid`, `merge,inst`, `merge,inst,sil,rigid`).

---

## 8. Recommendation for GH-2066

1. **Build option 1 first.** It needs no re-export, it takes 36% off the figure on its own, it is the smallest shader change,
   and it removes 4.3 skeletons a team from the CPU. It also makes the instanced draw of option 2 one set per type.
2. **Then option 2** on top (-5.5 in all). It is where the call count stops depending on the number of teams.
3. **Hold option 3** unless the Metal read in section 7 shows GPU skinning cost, not submission, to be the long pole. It is
   dominated by option 2 on calls (the same 6.693) and on fidelity, and it is the only one that makes track A wait.
4. **Put vehicle instancing in the plan** as its own slice (section 4): it is the larger half.
5. **GH-2066's housekeeping.** `CENSUS_BUDGET` (`draw-census.ts`) is two-sided and pinned to 12.348 +-5% with a 3.745 +-2%
   shadow band; both move with any of these and are re-pinned with the reason in the same PR, never widened. A figure change
   re-blesses the golden baselines from CI numbers, not from the branch. Every new check arrives with the input that makes it
   fail.
