# Mesh units: pipeline, motion, gait, vehicles, kit, wrecks

Moved verbatim from `CLAUDE.md` (origin/main `f946bb16`, 2026-10-25) when that file was slimmed to its rules.
The rules distilled from these passages stay in `CLAUDE.md`; this file keeps the measurements, history,
reasoning and superseded statements behind them, unedited. Nothing here has been pruned yet.

<!-- CLAUDE.md lines 1588-2078, section "Mesh units / Known scaling debts" -->

### Mesh units

Every unit type draws as a 3D mesh -- rigged teams, rigid vehicles, and
`civilians` as four variant figures -- and since WP-A3.3 (2026-10-04) there is
no other path. It was an opt-in `&mesh` until the mesh flip (no player reached
through `ui/menu.ts` ever saw a mesh: that file builds `?mission=<id>` and
never appended the flag), then the default with a `&nomesh` billboard escape
hatch; both flags are now accepted and do nothing, so old bookmarks and doc
lines do not trip the unknown-parameter warning. `tools/src/mesh_roster.test.ts`
holds the precondition from the files on disk: every unit id has a GLB (and
civilians their four), every vehicle GLB carries `idle` and `wreck`, every team
`down` or `wreck`, every structure type a building and a `_wreck` GLB. A GLB
that fails to load at runtime draws a team-coloured proxy box with a
`console.error` naming it (`units/proxy-box.ts`) and a HUD note; a deferred KDF
buildable draws nothing until its GLB lands, and its dock tile says
"deploying" (the lead's ruling at A3.3, rather than loading every buildable
before deploy).

Meshes are roster-driven (`mesh-catalogue.ts`, `missionUnitTypes`: the types a
mission can field, the buildings its map stands, the decor families its tiles
use; KDF buildables deferred past deploy on a `resources` mission).
**Measure, don't recite:** `pnpm perf:load -- --mission=<id> --serve=preview
--tail=5000` prints what one level fetches and when (`--tail` keeps counting
after first-frame, where the late loads land; the harness stalled on every
mesh-only boot until A3.3 fixed its 'meshes only' match). The first reading
(beit_sahwan_1_recon, production build, cold, localhost) was 3,736 requests /
114.8 MiB, 3,665 / 61 MiB of it sprite sheets for types the mesh path draws as
models; steps 1-2 of `docs/superpowers/specs/2026-09-07-level-load-time-design.md`
cut it to ~170. The sheets that still loaded after the first frame (mesh
vehicles' wreck sprites) went with the retirement: see `docs/PERFORMANCE.md`,
"Retiring the sprite sheets", for before and after on three missions. That
spec ranks what is left (wreck meshes after the first frame, Draco, a service
worker for Pages' `max-age=600`, the first-frame gap). Pipeline: `tools/units/kit.py` (geometry)
→ `tools/units/rig.py` (armature + clips, authored as Python tables) →
`tools/export_mesh_team.py` → `art/meshes/<team_id>.glb` → **`pnpm motion:meshes`**
→ **`pnpm gait:meshes`** → **`pnpm encode:meshes`** → `assets/meshes/` →
`three/units/mesh-*.ts`.
**All three post-export passes are mandatory and their order is load-bearing** — the
motion pass re-times the legs the gait pass then measures, the gait pass writes
into `art/meshes/`, the encoder mirrors it into `assets/meshes/`, and any other
order ships a stale stride. Same shape, and the same rule, as `pnpm wreck:meshes`
for vehicles.

**A painted launch tube is its own node (GH-3124).** As part of `weapon` it is gunmetal, takes the sun glint and draws
as a white rod. `pnpm launcher:meshes -- <team>` moves the triangles of the team's launcher bones (the table in
`tools/src/meshes/launcher-pass.ts`) into a node of role `launcher`. It runs on the finished team, after the motion,
gait and elbow passes and before `encode:meshes`, and again after any re-export: `launcher-tube-glint.shipped.test.ts`
goes red without it.

**No embedded image carries a colour profile (GH-3007).** Three squads re-exported on 21-22 Dec 2026 shipped a 480-byte
sRGB ICC profile in their JPEG: Blender 5.3.0's glTF exporter writes one, 5.2.0's does not (same test file). Chrome for Testing 159.0.8154.6, started plainly, refuses to decode it and the unit draws
untextured, while Playwright's headless Chromium, which CI uses, decodes it, so no capture saw it. `encode:meshes` takes a
profile out of the source and the shipped file (`tools/src/meshes/image-profile.ts`; lossless, no pixel is re-encoded), its
`--check` fails on a source that has one, and `validate:meshes` reads both trees (`check_image_profiles`).

- **The motion pass (5 Oct) owns how infantry hold, kneel, stand and step**
  (`tools/src/meshes/motion/`, contract v5). Four things a later change will get
  wrong. **It refuses a file it has already been through** (`extras.rl_motion`):
  it rebinds vertices and warps tracks, so a re-run starts from the pre-pass
  bytes -- `--from=<rev>`, the rev recorded in `rl_motion.base`. The 8k Meshy
  sources most teams were cut from are not in the repo, which is why this is a
  GLB pass and not Blender work. **`rl_gait.strideM` is the PLANTED ground per
  cycle now, not a boot's peak-to-peak travel** -- the old reading played every
  walker's legs 1.8-2.9x too fast for their stride (feet treadmilling backwards
  at 0.8-1.95x body speed, 3.2-5.0 steps/s; charge_squad 7.9). The gate is the
  foot-skate oracle (`measureFootSkate`, a planted foot under 0.25 of body
  speed) plus a human-cadence band, not the multiplier. **A shooter's weapon
  rides `{prefix}_weapon`, not `forearm_R`**, and both arms are IK'd onto it;
  the shooting side is the anatomical RIGHT (rig.py's `_L` bones -- the B7
  retarget had mirrored every shooter onto his left shoulder). **The tubes keep
  the importer's carry in `idle`/`move`**; the hold only aims them. The runtime
  half: a team marked `squad` draws each figure on its own clip player walking
  its own path to its slot (`units/squad-rig.ts`), the kneel is read through
  `stanceOf(i)` (`units/stance.ts`, #402's `brace`/`braceTicks`,
  feature-detected), and recoil is a spine kick after the mixer, one figure
  per shot. **What turns a bone after the mixer takes the turn off again before the
  next update** (`keepClean`, `putBackClean`, GH-3037): three writes a bone only
  when its clip's value changed, so on a paused frame, or on a head no kneel clip
  keys, the kicks and leans piled up and the man span. Gates: `mesh_hold.test.ts` (hands on the weapon, eye on the bore)
  and `mesh_gait.test.ts`.
- **Nothing a living team draws is under the ground** (ground-fix and
  ground-debt, 6 Oct; `motion/ground.ts`, `motion/carry.ts`). Every rigged
  team is marked `ground` in `MOTION_TEAMS` (22; `sniper_team` and `moto_rpg`
  are in the pass for this alone), and in idle, fire, move and moveFire: a
  standing figure buried at REST is seated first, rigidly (charge_squad, whose
  baked sprint lean put its toes 26 mm in); a foot under 1 mm is planted at it
  by leg IK and the leg re-keyed at 120 fps PLUS every key the clip already had
  (a coarser root bends at its own keys), and any midpoint between two keys
  that still reads under is keyed too (a sprinter's foot sags 1.2 mm between
  120 fps keys); a figure with no ankle (every crew kneeling at its weapon) is
  raised frame by frame; a `prop` is seated, vertices, rest, keys and bind
  together; a turning wheel keeps its axle a radius plus 1 mm up while the
  bike bobs on it. Every grounded walker gets `feet.ts`'s ankle. The civilians
  are the one SMOOTH-skinned rig here, and are read through every weight
  (`restSkinnedVertices`) -- by the dominant joint alone they read 1.4-8.4 mm
  under after planting. Two carries: yah_a's sensor mast 20 degrees tip-up,
  and brc_point's shield (worn on his spine, 148 mm into the ground in the
  run) on a bone of its own, lifted 183 mm up the torso in move and moveFire.
  Two things to know. **Removing the walk's between-key dips moved the gait
  pass's reading**: `rl_gait.strideM` dropped 1.2-3.0% on the teams and 1.5-4.2%
  on the civilians (foot skate 0.026-0.070 after, ceiling 0.25; the sniper's
  crawl declares its boot travel and did not move), because the planted-speed
  weight is relative to the clip's own lowest sole; 1 mm and not the kneel's 3
  is what kept that smallest. And
  **the census is tree-wide**: `mesh_gait.test.ts` reads every rigged file's
  living clips, and what is under is recorded by number -- `BELOW_GROUND_DEBT`
  (empty since ground-debt) or `BELOW_GROUND_BY_DESIGN` (digger_crew's spoil
  heap, three spheres banked 60-139 mm into the ground so a mound shows).

- **`kit.py`'s "No armature." rule is now partly overturned.** Of its three
  reasons, only "blocky is enough at 25 px" fell — beaten by the project lead
  judging rigged motion better on screen. The other two stand, and reason 1 is
  why bones and clips are **authored in code and never hand-posed**, and why
  binding is rigid one-part-to-one-bone with **no weight painting**.
- Adding a part to `kit.py` makes `rig.py`'s `PART_BONE` stale. It **raises
  loudly** rather than leaving gear in bind pose. Extend it; never silence it.
- **A rigged GLB declares the stride its own legs describe, and the renderer
  matches playback to the ground** (2026-09-16, design
  `docs/superpowers/specs/2026-09-15-infantry-gait-design.md`, contract v3 in
  `2026-08-28-mesh-unit-contract.md`). `pnpm gait:meshes`
  (`tools/src/meshes/gait-pass.ts`) measures each locomotion clip and writes
  `rl_gait: { move: { strideM, cycleS }, moveFire?: … }` onto the SCENE's
  `extras`; `gaitTimeScale` (`three/units/mesh-anim.ts`) divides the unit's
  MEASURED ground speed by what the clip's legs cover and hands the result to
  the mixer as a `timeScale`. **A mesh with no `rl_gait` gets exactly 1**,
  which is precisely the old behaviour, so the motorcycle (the three crews
  walk since 2026-09-17, on a third root per figure) and any un-passed
  re-export are never made worse.
  Six things about it are worth knowing and every one was measured.
  **The old behaviour was a third to two-thirds of a stride.** Before this,
  fourteen rigs played a 0.67 s march whatever they were doing: boot travel
  against ground covered read **0.315** for `inf_squad`, **0.321** for
  `charge_squad` (which sprints at 1.9 tiles/s) and 0.295 for a civilian
  child. That is the whole of "they walk nonchalantly" — the legs describe a
  fraction of the ground the body crosses, so the figure glides.
  **Nothing needed to move faster.** One tile is 3 m, so 0.9 tiles/s is
  2.7 m/s: every rifleman in this game was already running and the animation
  simply would not admit it. That is also the answer to GH-152, which was
  blocked on a "fleeing signal" the sim does not have — `move` IS the run, and
  six rigs were shipping an unbound `Running` clip beside the walk they
  played. Closed 2026-09-16 with no sim change at all.
  **The mesh side MULTIPLIES by `cadenceScale` rather than replacing it.**
  The retired billboard path composed `walkFps(anim.speed, n) *
  cadenceScale(anim)` (`anim.ts`, `clip.ts`), so a routed mesh rifleman and a
  routed billboard beside him agreed about how fast a broken man's legs move.
  The billboards are gone (WP-A3.3); the multiplier stays, because it is what
  a routed or pinned figure's legs should do, and `walkFps`/`cadenceScale`
  still live in `anim.ts`/`clip.ts`, not in the trimmed `frame-state.ts`.
  **The clamp is a backstop and a clamp doing real work is a defect to
  report.** Reachable range on shipped art is **0.914x–2.645x**
  (`sniper_team` lowest, `yahalom_squad` highest), bounded from the sim rather
  than from observation: `stepMovement` never moves a unit past
  `type.stepPerTick` and the direction vectors are unit vectors, so a diagonal
  is not faster. `GAIT_TIME_SCALE_MAX` is 4. **The design's own example of 2.5
  was wrong** and would have clipped the unit with the largest correction to
  make, putting its slide back with every test green.
  **A passenger's `entitySpeed` is its CARRIER's**, because `stepTransport`
  overwrites a carried unit's position every tick — measured live, a
  `sniper_team` in a `jeep_shoded` computes **13.53x** and clamps. Carried
  units are excluded outright rather than clamped, which restores exactly
  their pre-change behaviour and is what makes "a clamp means that mesh's gait
  is wrong" true.
  **The stride is the FORWARD component, not the 3-D travel.** Declaring the
  hypotenuse folds foot lift and lateral swing into a number the renderer
  divides by time and treats as a ground speed; the forward fraction ranges
  0.823–0.985 across the seventeen declarations and is rig-dependent, so no
  constant downstream could have corrected it. Fixing it moved every
  declaration down by 1.47%–17.70%.
- **Every armed walker ships a `moveFire`, and three teams play captured
  motion again** (2026-10-05, the B7 regression). B7 replaced the three
  motion-captured Meshy bipeds with rig.py figures and the only two `moveFire`
  clips went with them, so every unit that fired on the move played `fire` and
  slid. `rig.build_move_fire_clip` is `move`'s legs from the same gait dict
  under `fire`'s arms (held against the lean), and `tools/units/mocap.py`
  retargets the captured clips -- extracted once by `extract_mocap.py` from
  `e31ebdf3` into `art/mocap/*.json` -- onto `inf_squad`, `sarim_rifles` and
  `yahalom_squad`'s rig.py bones: world-rotation deltas, mirrored (the capture
  is a right-handed shooter, every target holds its weapon on `forearm_R` at
  +Y), feet planted on the capture's own contact frames, falls ending in their
  own wreck. `mesh_gait.test.ts` gates both: a moving shot must resolve
  (through the renderer's own chain) to a locomotion clip, and the captured
  teams' torsos must move. `charge_squad` and `mortar_crew` got theirs from
  `tools/src/meshes/move-fire-splice.ts`, not a re-export: their importer has
  moved on since B4 and a re-export changes their geometry.
- **`tools/src/mesh_gait.test.ts` is the gait and facing gate, and it is
  tree-wide.** It measured `mortar_team` ALONE until 2026-09-16 — the one file
  GH-145 was raised against — which is how fourteen sliding rigs shipped
  green beside it. It now sweeps `RIGGED_UNIT_MESHES` and gates, per file and
  per FIGURE: the playback multiplier (not the residual — see "Every check
  gets an input that makes it fail"), step cadence, per-figure ground
  coverage, head-to-face bearing, a marker instrument for rigs with no `face`
  role, a weapon-axis PCA with its own elevation and two-instrument agreement
  checks, and the declared `rl_gait` against a FRESH measurement of the same
  bytes, so a re-export that skipped `pnpm gait:meshes` fails loudly instead
  of rate-matching to a stale stride. Named outliers carry their own numbers
  and a DEMOTION assertion: an exemption that is no longer needed fails and
  tells you to delete it, which it has already done once by itself.
- **A GLB carries zero materials — except three buildings, by the lead's
  explicit override.** Colour is applied at runtime from the role ramp. Since
  Phase 0 (2026-09-14) that is ONE flat albedo per part — `liftTone(ramp)`,
  the ramp's lit face, on a `MeshStandardMaterial` — and the sun, the shadow
  map and AO make the shading, where it used to be a ramp SLICE indexed by
  normal. Do not port `render_team.py`'s `ROLE_PALETTE` or `LIT_GAIN` into
  a mesh export — that table compensates for a multiply-style light, and a
  real light does the job now.
  The exception is `house`, `apartment` and `warehouse` (and their wrecks),
  which ship their supplied Meshy `base_color` bake: *"i have provided a very
  detailed blender files and i want them to be used as is unless ill provide
  other instruction."* The opt-out is a NAMED LIST on both sides —
  `TEXTURED_BUILDING_TYPES` (`three/units/textured-building.ts`) and
  `TEXTURED_MESH_EXEMPT` (`tools/validate_mesh_assets.py`) — pinned against
  each other by `textured-building.test.ts`, which parses the Python set. A
  GLB outside the list that ships a texture **throws** rather than being
  silently upgraded. Three things a reader will otherwise get wrong:
  **the decision is per MESH, not per file** — the warehouse's roof cap is
  synthesised by `export_meshy_warehouse.py` (its source is an open-topped
  scan), has no UVs, and stays on the palette inside a textured GLB;
  **`pnpm validate:meshes` does NOT palette-check these six**, and never
  could have — `render_mesh_gate.py` repaints every building from the palette
  before rendering, so the check was measuring a stand-in, and the gate now
  prints a `NOT palette-checked` line naming them (silhouette IoU still runs);
  and ~~**the map's `colorSpace` must be `NoColorSpace`**~~ — **the opposite
  since Phase 0 (2026-09-14): leave the `SRGBColorSpace` `GLTFLoader` stamps
  on a baseColorTexture alone.** `prepareTexturedMap`, which used to undo it,
  is deleted. The old rule was right for a pass-through output and wrong the
  moment the renderer started decoding to linear and encoding in `OutputPass`.
  The one texture class that still takes `NoColorSpace` is ground albedo,
  because a ratio field is not a colour — see the colour-pipeline bullet
  above. `metallic_roughness`/`normal` are no longer dropped at export either
  (the exporters keep them since 2026-09-14) and the renderer binds whatever
  maps a GLB carries: there is a sun in this scene to consume them now.
  **Zero materials is not zero ANIMATIONS any more, for vehicles.** Every
  `art/meshes/vehicles/*.glb` declared no clips at all until 2026-09-15; all
  eleven now carry exactly `idle` and `wreck`, written by `pnpm wreck:meshes`
  and keying only node SCALE, so every living mesh vehicle runs a mixer update
  each frame where it used to skip one on a null check. Nothing in the export
  scripts authors them and nothing else may use those two names — `stripWreck`
  matches by name and would silently eat an authored `idle`.
- **A mesh VEHICLE leans, lags and settles since WP-A1.3 (GH-177,
  2026-09-23); its wheels turn and its tracks scroll since 2026-10-12 (the
  next bullet).** Design
  `docs/superpowers/specs/2026-09-20-art-vehicle-weight-design.md`. What ships,
  all of it presentation on the frame clock with nothing read back by the sim:
  a **four-sample terrain conform** (`units/vehicle-conform.ts` — the hull's
  measured footprint corners on the drawn ground, a corner over a blocked tile
  or off the map standing at the hull centre's height; that fallback is what
  keeps a plain four-corner sample, found in review and never shipped, from
  drawing a >10° false tilt on 130 of `tel_marum`'s 1,534 passable tiles and
  86 of `deir_amun`'s 1,916, and `tools/src/vehicle_conform_census.test.ts`
  holds every shipped map at 0); an **acceleration pitch**
  (`units/vehicle-weight.ts` — a constant-rate speed ramp, because the sim
  has no acceleration, feeding a damped settle spring scaled so a standing
  start draws exactly the authored maximum); a
  **turn roll to the OUTSIDE** of the turn, from the sim's own rate-limited
  yaw rate times the speed share, so a hull pivoting in place does not lean;
  the **settle** on a stop; a **lag** that trails the sim by `lag_tiles` and is
  exactly zero on a stationary unit (R-C: lag plus recoil clamped once at
  0.25 tile); and **dust whose cadence follows speed** (`vehicleDustIntervalMs`
  — 4.40/s for a cruising Lavi, 6.67/s for the Eitan and the technical, which
  both sit on its 150 ms floor, against a fixed 4.00/s before). Per-vehicle
  numbers are an optional `mobility.weight` block in the unit JSON with role
  defaults (`units/vehicle-weight-params.ts`, imported by relative path and
  pinned to `art/meshes/vehicles/*.glb` both ways); air units are excluded and
  the state freezes at death, while the WRECK is handed over at the sim
  position with the terrain conform alone (`poseVehicleWreck`) — no dive,
  lean, lag or recoil frozen into it, so it sits on its own scorch mark and
  shroud. On the running game (`pnpm weight:capture`, whose ladder now VOTES
  through `motionVerdict`): a Lavi's launch reads 1.79°
  at the 200 ms rung of its authored 2°, its turn 1.49° of 1.5°, its lag
  0.06 tile, and climbing onto `tel_marum`'s bench it stands on 16.8° of ground
  where it used to sit level with its nose in the hill. That harness's
  `mbt_lavi_tel_marum` subject is killed by the sandbox's Sarim force at tick
  ~281 in every run, so its `stop` lane is ten seconds of a wreck, before and
  after alike: the one named `KNOWN_DEAD_LANES` entry, reported and labelled
  in `sheet.md`, excluded from the exit code, and red again the moment it
  gains a living rung.
  Two things a later reader will otherwise get wrong. **`rotation.x` under a
  yaw on `rotation.y` is a WORLD-axis tilt**, not a pitch: three composes
  `Rx·Ry·Rz`, so the shipped recoil's 0.06 rad measured a nose lift of
  0.000 / −0.060 (nose DOWN) / 0.000 / +0.060 at facings 0 / 0.25 / 0.5 /
  0.75, with a constant 0.060 sideways bank at every one of them, while its own
  comment claimed a local pitch. The hull now takes ONE write,
  `rotation.set(-roll, yaw, pitch, 'YZX')` — yaw, then pitch about the hull's
  lateral axis, then roll about its length — and reads 0.05996 of nose lift at
  every facing; the recoil pitch is one term of that sum. (The minus is real:
  the corner `hullCornerOffsets` names `right` is the hull's PHYSICAL LEFT.)
  WP-A1.3 left the other half of GH-177 -- wheel spin and track scroll --
  open (R-J). Part of R-J's reasoning went stale before it was built: R-J said
  four vehicles carried no UVs on `hull_rubber`, but since the Meshy
  re-exports (2026-09-30 to 10-02) **all twelve ground vehicles carry
  `TEXCOORD_0` there**. Every one still points it at the hull's own baked
  material, and those UVs are an atlas, not a strip, so scrolling them is the
  wrong tool. No GLB has a `wheel_*` or `track_*` node, and none needs one.
  See the next bullet.
- **Wheels spin and tracks scroll since 2026-10-12 (GH-177's second half)**:
  design `docs/superpowers/specs/2026-10-12-wheels-and-tracks-design.md`,
  approved as written (A1-A12); contract v7 (vehicles).
  - **What turns.** Wheels spin on the jeep, Shachaf, Kipod, Eitan, technical,
    gun truck, Grad and the Namer (its road wheels). Tracks scroll on the
    Namer, the Lavi (and the held command Lavi) and the D9. The Lavi's and the
    D9's road wheels stay static (A3/A4), and the Tzav waits for E6.
  - **How it is cut.** `pnpm running-gear:meshes` tags faces in place, with
    the `_RL_WHEEL`/`_RL_TRACK` vertex pair plus scene
    `extras.rl_running_gear`, from the literal recipes in
    `running-gear-recipes.ts`. It runs before `kit:meshes`, and it appends
    split vertices rather than moving any, so nothing the wreck pass measures
    changes. **+0 draw calls**, measured with `kit-drawcalls.ts
    --running-gear`.
  - **How it draws.** The runtime (`units/running-gear*.ts`) drives the
    wheels from the weight model's own smoothed speed and yaw rate, SIGNED by
    the travel-vs-hull cosine, so a hull turning round while it slides
    backwards runs its tracks backwards. A right turn (increasing facing) runs
    the left side faster. Both sides counter-rotate on the spot. Spin is capped
    at 15 rad/s, and the front axle steers by the bicycle model, clamped to its
    measured clearance (the technical's is 3 degrees).
  - **Two things a later change will get wrong.** First, a vehicle is swapped
    onto its own CLONE of the bake only the first frame it moves, which is what
    keeps parked frames, and so the golden gate, unchanged. Second, the clone
    is per vehicle because three (r170, and still r186) re-uploads a standard
    material's `onBeforeCompile` uniforms only on a material change:
    `uniformsNeedUpdate` is honoured for `ShaderMaterial` alone.
  - **Witnessed by `pnpm weight:capture -- --running-gear`**, the
    `running-gear` debug layer's A/B on moving vehicles. No gated golden
    scenario moves a vehicle. The Lavi's track barely shows from the game
    camera (0-4 px of A/B at zoom 1): its rubber is a slice under the hull
    skirt.
- **The Lavi (and `officer_armour`) is rescaled x1.18 AFTER its Blender export**
  (the lead, 2026-10-15; `tools/src/meshes/rescale-contract.ts`): it was cut to
  the retired Tiger sprite's 6.32 m, the fleet is ~7.1-7.3 m, and it ships at
  7.46 m overall. Every Lavi literal (kit builders, the command Lavi's mast,
  the running-gear and damage recipes) stays in the 6.32 m frame it was
  measured in: the Blender scripts divide an imported rescaled GLB back
  (`tools/vehicles/rescale.py`), and the TS recipes multiply by `rescaleOf`.
  Pipeline: export -> `pnpm rescale:meshes -- --id=<id>` (and `--kit=mbt_lavi`
  for a kit export) -> running-gear -> mark (a vehicle with a team mark: the Lavi) -> kit -> wreck ->
  damage -> encode. The
  pass marks `extras.rl_rescale` and refuses a marked file; the kit pass
  refuses a source whose mark differs from its vehicle's.
- **A mesh VEHICLE wears its bought kit since plan 3 (GH-238, 2026-10-07), in
  the garage and on the field.** Spec `2026-10-06-kitted-vehicles.md`, contract
  v5 (vehicles) in `2026-08-28-mesh-unit-contract.md`. Each of the eight KDF
  vehicles carries every part of its three tracks as `kit_<track>_<tier>_<host>`
  nodes in its ONE GLB (`rl_kit` extras, the host's parent, local TRS, material
  and attribute set). The source is `art/parts/kit/<id>.glb`, Blender-built by
  `tools/vehicles/export_vehicle_kit.py` (0 Meshy credits, UV-pinned to the
  vehicle's existing bake). **Pipeline, order load-bearing:** export ->
  `pnpm kit:meshes` (a gltf-transform graft: every live accessor stays
  byte-identical) -> `pnpm wreck:meshes` (never twins, measures or clips a
  `kit_*`) -> `pnpm damage:meshes` -> `pnpm encode:meshes`. `applyVehicleKit` (`units/vehicle-kit.ts`)
  runs first in `buildVehicleMeshTemplate`: it keeps the parts whose tier is at
  most the type's bought tier, merges them into the host geometry HOST FIRST,
  swaps that onto every LIVE mesh over the old one, and deletes every `kit_*`
  node. **The `WRECK_` twin keeps the unkitted geometry: a kitted vehicle's
  wreck has its kit blown off** (the lead's ruling, 2026-10-14, with the
  damage pass), so the old host geometry stays drawn and is not handed back
  for disposal. The tiers are `RendererOptions.unitKitTiers`,
  from `upgradePrepass`'s own per-type tiers object; tiers absent or 0 is the
  shipped template, so the existing golden scenarios cannot move. The `kit`
  debug layer is `setDrawRange(0, rlKitBaseCount)`, which is why host-first is
  not a taste.
  **+0 draw calls**: `tools/src/perf/kit-drawcalls.ts` reads 12 submissions per
  vehicle (6 for the D9) at tiers 0 and at tiers 3, through the shipped builder
  with `renderer.info` reset BY HAND. three r170 auto-reset it AFTER the
  shadow pass, so a plain read looked half as expensive; r186 resets it BEFORE
  the shadow pass, but every nested `render()` in a composer frame (the AO
  pre-pass, each full-screen quad) resets it again, so a plain read after a
  frame still sees only the last of them.
  **The exporter refuses** a part over 1.10x its budget, a part off its mock by
  more than 3 cm or 10% (a named, printed DEVIATION is the only excuse), more
  than 5,000 kit triangles, and any clash or containment (`kit_clash.py`: kit
  x kit at rest, turret kit x hull kit and x the shipped nodes over 72
  headings, kit x its own host). An exemption is named, scoped to headings and
  given a reason, and one that excuses nothing is itself refused.
  **`validate:meshes` judges kit two ways**: from the bytes (name, host, TRS,
  material, one primitive, declared track and tier, <= 5,000 triangles) with
  `check_kit_owed` requiring a node for EVERY (track, tier) a vehicle's JSON
  declares (`KIT_VEHICLES` is parsed out of `kit-contract.ts`, so the kit pass,
  the draw-call harness and the gate share one list); and from renders, the
  maximum kit plus each track alone at 1-3 and L1-L3 (nine for the D9) through
  the shipped render's own Cycles, every one held under IoU 0.88 against every
  other unit and not against its own base. **Tone** (K3): armour takes the
  shade paint texel (25th-percentile luminance of `hull_hull`), sensors and
  firepower the bake's metal texel, `dark` only lenses, windows and apertures.
  Five bakes (Namer, Eitan, Kipod, Shachaf, D9) carry no steel (a uniform
  metallic map, no textured `*_metal` node), so "the third metal rule" takes
  the greyest paint instead and prints a DEVIATION line. Shipped kit triangles at maximum kit: Lavi 4,740,
  Namer 3,282, Eitan 3,266, Kipod 3,222, jeep 2,264, D9 2,758, Shachaf 1,906,
  Peten 1,434. The `kitted` golden scenario (`vehicle` + `&kit`, gated, `units`
  and `kit` toggles) has NO baseline: **CI's `visual` job is red (exit 1, a
  missing entry in an existing manifest) until the post-merge bless, from CI
  numbers; do not bless from the branch.** `pnpm kit:capture` photographs the
  eight at L0-L3 through the real prepass and measures the toggle.
  The garage's `GarageView.setKit` re-merges from a pristine clone (no fetch),
  draws the new hull and only THEN releases the old, fitted on the maximum kit
  so a purchase never resizes the frame; `cueFor` returns `'kit'`
  (`ui_kit_fitted`) for the eight, in the same task.
  **The slat is a two-level LOD since the leftovers pass (2026-10-12).** Every
  `kit_parts.slat_panel` writes its real bars (30 mm at 120 mm) to a
  `kit_<t>_<n>_<host>_near` node and coarse ones (every other position, 2.58x
  as tall, the same mean coverage from the game camera) to `..._far`, beside
  the part's main node (posts, rails); `rl_kit.lod`, both or neither, checked
  by `kit:meshes`, `validate:meshes` and the shipped-GLB test. At zoom 1, DPR 1
  the real rows are a 1.57 px period of 0.62 px bars: above Nyquist on a
  single-sampled target, so they aliased into a cross-hatch SMAA cannot undo.
  `applyVehicleKit` merges host, main, near, far into ONE geometry with TWO
  index buffers (`rlKitLod`), near by default (the garage only ever draws
  near), and `ThreeRenderer.updateKitLod` swaps every template when
  `camera.zoom x pixelRatio` crosses `KIT_LOD_SWITCH` (1.75): +0 draw calls,
  host still first, so `rlKitBaseCount` and the `kit` layer are unchanged.
  Measured (`pnpm kit:capture -- --measure`, cage pixels, 1 px sub-pixel pan):
  the cross-hatch is gone and cage shimmer at zoom 1 drops 17-27%; the far
  bars still stair-step like any 1 px diagonal. The mesh gate renders the near
  view only. **The five A3.2 metal patches are dielectric** (`bake_fix.
  METAL_METALLIC` 0, `patch_metal_glb.py --metallic-only`): painted metallic
  1.0, they drew near-black, because a vehicle material has no environment
  (`envMapIntensity = 0`) and a metal keeps no diffuse term. The exporter finds
  the patch by its colour off every island now. **Since GH-3173 the last touch before `encode:meshes` is `patch_metal_glb.py
  --shrink-metallic <file>`** for a vehicle whose `metallic_roughness` is one value plus that patch (the D9, the Shachaf, the
  ambulance, the two `spg_*`): a quarter of its size each way, the same two values, 20-25 MiB less on the graphics card. A re-export
  brings the full size back, and `vehicle_flat_pictures.test.ts` says so. **Since GH-3179 `encode:meshes` also writes `assets/meshes-half/vehicles/`**, the
  same files with colour and normal halved each way (`tools/vehicles/half_set.py`, needs python3 + Pillow + numpy); a mission loads
  that set and the Garage and menu keep the full one. Never edit a half file: `half_set.test.ts` and `encode:meshes -- --check`
  go red when one is not its source's copy. **Resolved by PR #661 (15 Oct):** the Peten's kit
  read weakly at zoom 1 (kit-toggle 255 -> 307 px of a ~800 px airframe after
  its camera-facing parts grew ~40% and its metal took a gunmetal texel, the
  "fourth rule"); options A+B (larger camera-facing parts inside the airframe's 0.28 scale,
  and a light metal tone) took the kit pixels at zoom 1 from 287 to 343. Option C, the
  gunship's stores, was not taken (K5).
- **A building's FACING is gated now** (GH-142, `tools/building_facing.py`,
  inside `pnpm validate:meshes`). A building never turns — `mesh-building.ts`
  leaves rotation at identity — so whichever elevation an export bakes toward
  `+X`/`+Z` is the one the player gets forever, and until this that was a
  coincidence held up by two comments in two export scripts. It stopped being
  harmless at `d63cd36`: a palette-painted box has no front, a photographed
  facade does. The gate rasterises each GLB orthographically from all four
  cardinal directions and counts pixels whose nearest FRONT face is
  `glass`-role geometry — the one role that marks an OPENING rather than a
  surface material — then requires the camera-facing half (`+X`+`+Z`, derived
  from `camera.ts`'s `VIEW_DIRECTION`, pinned by `building-facing.test.ts`) to
  beat the hidden half by `FRONT_MARGIN`. Three things about it are worth
  knowing. **Texture statistics do not work and several were measured failing**
  — mean, contrast, dark-fraction and edge energy all pick house's fire-stair
  side over its entrance side, because they score clutter rather than frontage.
  **A third verdict, `symmetric`, is load-bearing**: `warehouse` has a roller
  door on BOTH gable ends and `concrete` reads 1080 px on each half, so
  demanding a front from them would be a false-positive factory; nothing
  shipped falls between 1.32 and 4.67, so 2.0 sits in a gap rather than on a
  fitted line. And **`apartment` is the one shipped textured building the gate
  cannot judge** — its windows are painted into the bake with no pane modelled,
  so it has no `glass` role and no readable front. That is named on the PASSING
  path, like `NOT palette-checked` is.
- **`apartment` deliberately does NOT get a `glass` role**, and the reason is
  not "nobody got round to it". On a textured building the role is inert for
  colour: `buildBuildingMeshTemplate` takes the texture branch BEFORE
  `isBuildingMeshRole`, so `house`'s own `glass` mesh is drawn through the
  photograph and contributes no palette entry — verified from house.glb's bytes
  (its `glass` primitive carries `TEXCOORD_0` and references the one textured
  material). Adding one to `apartment` would therefore buy zero colour and
  would mean re-exporting a supplied Meshy asset purely so a gate can read it,
  against the lead's "used as is". The gap is recorded instead.
- **Mesh units ARE gated now** -- `pnpm validate:meshes` (`tools/render_mesh_gate
  .py` + `validate_mesh_assets.py`) renders every `art/meshes/**/*.glb`
  headlessly through `render_rig.py`'s own rig and runs
  `validate_assets.py`'s IMPORTED palette/silhouette/fill checks. Silhouette IoU
  compares each mesh against every other mesh -- and only that since WP-A3.3: the
  mesh-vs-sprite half and its "own retired sprite" exclusion went with the
  sheets. It is the ONLY art gate now: `validate:assets` walked `assets/sprites/`
  alone and was retired rather than left printing PASS over nothing, and its
  terrain-exemption paragraph prints here. **It is in CI** (`8304f6b`, ci.yml's `gates` job), and CI really can
  run headless Blender: the workflow downloads Blender 5.2.0 linux-x64 from
  download.blender.org and that URL is live (HTTP 200, verified 2026-09-01) --
  this is a real gate, not a green-looking no-op. Current state measured
  2026-09-15, after the wreck pass added eleven extra Cycles wreck renders:
  **passes in roughly 45-70s on this machine, not 31.69s** (Task 3's own
  report read 70.0s, its reviewer 45.7s, the final branch reviewer ~70s —
  Cycles render time varies run to run; the gate logic did not slow down),
  "87 mesh unit(s) rendered and checked against each other; 28 decor, 12 prop
  and 1 campaign world checked against the mesh contract directly" at WP-A3.3
  -- measure rather than recite. Locally it
  needs Blender on PATH or `--blender`/`BLENDER_BIN` (a macOS `Blender.app` is
  found by the default candidate list); with none it fails loudly rather than
  skipping. Two traps when running it in a **shared worktree**: it walks
  `art/meshes/` with no filter and no ignore of untracked files, so another
  session's scratch `.glb` will fail YOUR run (observed -- a stray
  `zz_throwaway.glb`, a copy of `digger_crew`, produced
  `silhouette collision: digger_crew (mesh) vs zz_throwaway (mesh) IoU=1.000
  (limit 0.88)`); and there is no `--meshes` flag to point it elsewhere, so
  `git status art/meshes/` is the first thing to check when it goes red.
- **The sprite renderers stay, and refuse to write sheets.** `render_team.py`,
  `render_vehicle.py`, `render_building.py`, `render_vehicle_glb.py` and the
  `render_<unit>.py` specs on top of them are imported by the mesh gate and
  several exporters (palette tables, rig helpers), so they were kept when the
  sheets went (WP-A3.3) -- but every place they wrote into `assets/sprites/`
  calls `tools/sprites_retired.py`'s `refuse_sprite_output` first. `--probe`
  output (`.superpowers/probe/`) is still allowed. A UI picture of a unit is its
  Blender portrait (`tools/render_unit_portraits.py`); the cropped sheet icons
  (`pnpm icons:units`) and the `SPRITE_MAP` table that queued sheets -- whose
  "art exists but draws nothing" failure shipped three times -- are gone.
- **The elevation debts were walked on `tel_marum` (2026-08-29)** and none
  survives on three: extruded terrain occludes units through the depth
  buffer, mid-slope picking works, the wreck/fx sorting gap produced no
  artifact even at the steepest 4-level drop, `raySmoke` is shared sim code,
  and three's `TracerBatch` lifts by the higher endpoint's ground height. (The
  divergences recorded then were all Pixi's, and went with it in WP-A3.3.)
- **A unit spawned mid-mission is seeded in `snapshot()`** (`prev = cur`,
  speed 0, `4d6d2ede`): every mid-mission spawn happens inside `runtime.step`,
  after that tick's snapshot, so until the next one its id is inside
  `sim.entityCount` with both position copies at zero. Every per-frame loop --
  the proxy boxes included -- is bounded by the count last snapshotted, so the
  unit appears up to one tick late and never slides in from world (0,0).
  Measured before the fix: on `wadi_halam_2_laager` a bought jeep drew at
  (0,0), then halfway across the map at 483.7 tiles/s.
  (`ThreeRenderer.midspawn.test.ts`.)


<!-- CLAUDE.md lines 2340-2475, section "Mesh units / Known scaling debts" -->

- ~~Mesh units have no `down`/`wreck`/`work` clips~~ — **stale for INFANTRY since
  `233f683`, and the debt has moved to vehicles.** The prediction in the old text
  was right and was acted on: FK-folding the standing rig into prone did produce a
  self-intersecting heap, so `rig.py`'s `_figure_death_parts` calls
  `kit.figure(posture="prone")` for SEPARATE geometry, binds it rigidly to a
  per-figure `{prefix}_death_root`, and every clip keys both roots' scale (1/0
  living, 0/1 dead). All sixteen infantry team GLBs now carry `down` and `wreck`
  (`moto_rpg` carries `wreck` only — a motorcycle cannot go prone;
  `yahalom_squad` also carries `work`, built by rig.py since B7), civilians carry `down`, and
  `units/mesh-death.ts` plays them: 0.4 s fade, then a persistent `MeshWreck`.
  **Since 2026-09-17 that is the exception, not the rule** (design
  `2026-09-17-infantry-animation-design.md`): the three Meshy bipeds carry
  `fall`/`fallAlt` (contract v4) and play them once, every other rig topples
  per figure about its own feet away from its killer over 0.5 s, and neither
  path fades — the fade survives only for evacuation and for a body with no
  wreck (civilians). Clip changes crossfade over 150 ms unless the two clips
  key different bone scales, which is decided from the bytes at load
  (`mesh-clip.ts`'s `scaleSignature`).
  Verified 2026-09-01 both from the shipped bytes and on screen — a killed
  `inf_squad` on `?sandbox=beit_sahwan_outskirts` leaves three prone figures beside
  a standing squad.
  **A mesh VEHICLE has one too, since 2026-09-15** (before it, a dying mesh
  vehicle mixed a 2D sprite fade and a sprite wreck with its mesh -- both
  retired with the billboards in WP-A3.3). What closes it is a PROCEDURAL wreck rather than authored geometry
  (`docs/superpowers/specs/2026-09-14-vehicle-wreck-design.md`): `pnpm
  wreck:meshes` (`tools/src/meshes/wreck-pass.ts`) post-processes each GLB with
  `@gltf-transform`, adding one `death_root` node whose `WRECK_<name>` children
  reference **the same `Mesh` objects** their live twins do, displaced by a recipe
  (`wreck-recipes.ts`), plus the two constant-scale clips `idle` and `wreck`
  (1/0 and 0/1) the infantry rigs already ship. Sharing the meshes is why all
  eleven files grew by **+1892…+3220 bytes** rather than by a copy of a 1.6–3.4
  MiB buffer. The pass is idempotent and re-runnable after a re-export; the Draco
  mirror is re-encoded in the same commit.
  **And since WP-A1.2 the swap is not the whole event any more.** A vehicle kill
  now dispatches a BLAST beside the wreck (`docs/superpowers/specs/2026-09-19-art-blast-design.md`):
  a pooled point light, a screen shake applied to a COPY of the camera in
  `threeCamera()`, a hit-stop inside `frame()`, a `CollapseShroudManager` cloud
  sized from the vehicle's own measured mesh bounds that covers the living-body →
  wreck swap, and a scorch mark that is permanent for the mission (a scorch and
  an oil stamp in the persistent decal pool since WP-A2 plan 1; it was
  `ScorchDecalMesh`). A mortar or Grad landing gets the same four minus the
  shroud (and a crater under its scorch), at
  `SHELL_PROFILES[kind].impactPower`. The vehicle-kill branch's outer
  mesh-readiness guard was removed to do it, so the blast fires for a vehicle
  with no mesh loaded too -- with no shroud there, because there are no bounds
  to size one from.
  **Three of those five shipped INERT on this branch, and the way that happened
  is the (now retired) `SPRITE_MAP` failure in a second place.**
  `blastLightSpec`/`blastShake`/`blastHitStopMs` all resolve through
  `emitterLibrary.byName('catastrophic_kill')`, and
  `data/vfx/catastrophic_kill.json` was **never imported into
  `packages/data/src/index.ts`'s `vfxEmitters`** — so `byName` answered `null`,
  each of the three took its own documented "nothing to scale" path, and only the
  scorch and the shroud (the two unconditional calls) ever ran. The file shipped,
  validated against the schema, and was read by name from `ThreeRenderer`.
  Nothing could catch it: `validate:data` walks the FILES,
  `ThreeRenderer.blast.test.ts` calls `useEmitters` with the JSON directly (which
  is better than mocking, and is exactly why that suite could not see this), and
  `vfxEmitters` was a hand-kept list. Measured rather than reasoned, by
  `pnpm blast:capture`: a hand-ticked kill read `hitStop.remainingMs` 0.0 and a
  shake offset of 0.000 px at every frame from 0 to 600 ms, and the `blast-light`
  toggle moved **0 px / 0.0000** — against the mortar's 14224 px / 5.4091 through
  the same code on the same frame, because `shell_impact` WAS in the list.
  **Fixed, and the array is pinned to the directory now**: `index.test.ts` reads
  `data/vfx/*.json` at test time and requires the registered ids to equal them
  exactly, so a file that ships without being registered is a red spec rather
  than an effect nobody can see. Registered, the same kill reads **42119 px /
  11.1762**, holds four frames of hit-stop with the FX clock at 0.0, and peaks at
  **7.971 px of shake** against an authored 9 (the 16 ms sampling grid never
  lands on the continuous 8.79 px peak). Read at test time rather than made an
  import glob on purpose: a glob would derive the array from the directory and
  make the check vacuous.
  Four things about the wreck itself are worth knowing before touching any of it.
  **The recipe is fractions of each vehicle's OWN measured bounds**, tuned
  2026-09-15 against an eleven-pair screenshot sheet
  (`tools/src/perf/wreck-captures.ts`) and recorded beside each constant. Two of
  them are counter-intuitive and were measured: the settle is a fraction of the
  vehicle's **clearance**, not its height, because the measured gap under these
  bodies is 0.000–0.363 world units and a fraction of the height buried every one
  of the eleven; and the turret is thrown **across** the hull, not along it,
  because thrown along it the turret stays inside the vehicle's own silhouette and
  the Lavi photographed as an intact tank with the gun sticking out. Every group
  is then seated on the ground plane off real vertices, so nothing sinks and
  nothing floats.
  **A vehicle GLB without the `wreck` clip is refused at load** (WP-A3.3):
  `loadVehicleMesh` throws naming the GLB and `pnpm wreck:meshes`, the type
  draws a proxy box, and `mesh_roster.test.ts` keeps one from shipping. This
  replaced the sprite-wreck fallback (`addWreck`) and the trap that came with
  it -- there is no sprite wreck left to delete.
  **The runtime half is `units/mesh-vehicle-death.ts`**, a rigid sibling of
  `mesh-death.ts` rather than a generalisation of it, importing that module's fade
  curve, window, `MeshWreck` cap and fog rule unchanged. A vehicle wreck therefore
  shares `MAX_MESH_WRECKS` (256) with infantry corpses. Charring is a runtime
  material treatment of anything marked `rl_wreck` — one shared charred ramp
  slice for a palette vehicle, one memoised SOOT-RECOLOURED clone per distinct
  loaded material for a textured one (since 2026-10-15, `charredTexturedMaterial`:
  the bake's LUMINANCE onto `CHARRED_WRECK_KEY` `gunmetal.2`, normalised by the
  bake's own mean, `extras.rl_bake_luma`, which `pnpm wreck:meshes` stamps on every
  textured material and the runtime refuses to char without, and capped by
  `CHARRED_WRECK_CAP` so a wreck never reads lighter than its living vehicle;
  the old multiply by `limestone.7` drew every textured wreck near-black, and
  that tint now belongs to the SCARS alone) — so **`pnpm validate:meshes` cannot see it**: that
  gate repaints every vehicle from the palette tables before rendering and says so
  on its passing path. It judges the SHAPE, two ways, against a measured floor.
  **Real damaged GEOMETRY ships for thirteen, since 2026-10-14** (`pnpm
  damage:meshes`, `tools/src/meshes/damage-pass.ts`; design and record
  `docs/superpowers/specs/2026-10-14-wreck-damage-design.md`, which closes the
  wreck spec's D1). **The rule is OUTLINE damage only** -- a thrown track on the
  sand, a peeled plate, a broken barrel or rotor, a wheel-off corner drop --
  because the charred wreck draws near-black and a hole or cavity in it has
  nothing to stand out against (a mock measured it; the lead ruled no roof
  holes and no missing wheels on skirted tanks). The pass gives a `WRECK_`
  twin its OWN mesh only where a recipe cuts it, marked `extras.rl_damage =
  { source }` on node and mesh; `validate_mesh_assets.py`'s wreck clause 3
  accepts exactly that in place of a shared mesh, and clause 3c caps the
  copies at **64 KiB Draco / 512 KiB raw per file** (numbers read from
  `damage-recipes.ts`; every file's spend is printed on the passing path).
  Debris is built in `death_root` space and carried into the twin by its
  inverse matrix, so it is +0 nodes and +0 draw calls. Order: ... -> `wreck`
  -> `damage` -> `encode`; the wreck pass disposes every damaged copy, so a
  re-wreck must be followed by a re-damage, and `damage -> damage` is a no-op
  on the bytes. Shipped: `mbt_lavi` and `officer_armour` (thrown track,
  door-swung skirt plate, drooped barrel), `ifv_namer` and `dozer_d9` (thrown
  track only: their rubber copies are most of the cap). **Wheeled hulls lose
  their rear +Z tyre** (`apc_eitan`, `apc_kipod`, `scout_shachaf`, `jeep_shoded`,
  `technical`, `gun_truck`): `WreckRecipe.lostWheel` tips the body onto that
  corner in the WRECK pass and its seat ignores the tyre, which is a VOLUME
  about the axle (`lost-tyre.ts`, read by both passes), not the `_RL_WHEEL`
  tag -- #550's 0.99 r cut leaves outer tread untagged, and that tread held
  the corner up. The gun truck's glass is blown out, and the Petens' rotor is
  split into five blades that droop, one snapped onto the sand. The rocket
  battery's rubber copy is SIMPLIFIED to fit the cap (`simplify`,
  meshoptimizer 1.1.1, an exact tools devDependency; ratio 0.74, the largest
  that fits, raw binding; run first so its collapses see the shipped bytes).
  The corner-drop pivot runs to the FARTHEST same-side wheel: the nearest
  threw a 6x6's cab a metre into the air. Record: the design spec's §7.

## Infantry kit (GH-826, 28 Oct 2026)

- **A rifle squad wears its bought kit on the figures.** Contract v8 (infantry)
  in `2026-08-28-mesh-unit-contract.md`; spec `2026-10-26-infantry-kit-design.md`.
  `inf_squad` is the first team; the other seven upgradable teams take the same
  library in two batches. Pipeline, load-bearing: export -> `motion:meshes` ->
  `gait:meshes` -> `tools/units/export_infantry_kit.py` (Blender, from the
  SHIPPED GLB) -> `pnpm kit:meshes -- --teams` -> `encode:meshes`. A re-export
  of the team makes the kit source stale and the graft refuses it by name (bind
  matrices, then the `rl_kit_base` hash): re-run the exporter.
- **The shipped file carries two packed nodes, `kit_uniform` and `kit_weapon`,
  not 81.** The node-per-part form cost +138 KiB encoded (JSON per accessor);
  packed with a per-vertex `_RL_KIT` part id it is +31 KiB against a +64 KiB
  budget. `infantry-kit-shipped.test.ts` (tools) holds the growth.
- **Read an attribute through its accessor, never `.array`.** The loader hands
  back `InterleavedBufferAttribute`s for these files, whose `.array` is the
  whole interleaved block. The first cut copied `.array` and put 1.37 on a skin
  weight; only the real-file test saw it (the fixture used plain attributes, so
  `infantry-kit.test.ts` now carries an interleaved case too).
- **A bought tier is presentation only.** `unitKitTiers` (from
  `upgradePrepass`, resolved as `applyUpgrades` resolves it) -> `loadMeshUnit` ->
  `buildMeshUnitTemplate(..., kitTiers)`. No world mark (the lead's ruling);
  kit reads on the figure, on the unit icons (the steel star) and in the HUD.
- **Sensors devices ride the `weapon` role primitive** (dark texels), so they take
  the weapon's surface roughness/metalness; soft goods, pouches and the radio
  pack ride `uniform`. **REDESIGNED 29 Oct 2026, "real gear, fitted"** (the
  26-28 Oct kit was three times real size, flat-shaded and pale tan; the lead
  called it robots). Real-world sizes at 1.00x (helmet devices 1.08x, the Meshy
  helmet being 1.08x a real one); the soft goods are shrink-wraps of the
  figure's OWN surface (`tools/units/inf_kit_geo.py` `Wrap`: a regular grid
  projected onto a body zone, offset by the real fabric and plate thickness,
  poke-through checked); every face is smooth with sharp edges only at a 40 deg
  fold; tones are texels of the team's own atlas that match palette keys within
  dE76 2.4: coyote `dust.5`/`dust.6`, olive `olive.2`/`olive.3`, glass
  `shadow.0`. Zero new textures, zero new materials. The per-part refusal
  (`INFANTRY_KIT_PART_TRIS`) is the redesign spec's column.
- **A wrap is trimmed against the clips' own keys** (`inf_kit_fit.py`
  `PoseBank`): every other bone's vertices, carried into the part's bone frame
  over idle, move, fire, moveFire, kneel and pinned, cap the part's thickness
  so it never ends up deeper than 3.5 mm in anything that moves. No clash
  allowance is in force (the carrier's table is empty): the census reads 0 pairs
  over 4 mm in every living clip including kneelIn and kneelOut
  (`tools/inf_kit_clash.py`, every keyframe plus a stride, an open shell closed
  by its own per-vertex thickness). `down` is informational (corpses keep base
  gear). The NVG mount stands 3 cm below the helmet top and the LPVO sits at -0.335 (spec
  -0.55 to -0.285): 0.069 m of eye relief in `fire` and `moveFire`, where -0.42 left the eyepiece in the cheek.
- **The switch is ON (`INFANTRY_KIT_ENABLED = true`, 29 Oct 2026).** It was
  off from PR 891 (the first kit's boxes read as robots) until the redesign
  (PR 896) was approved. It is the kill switch: false makes every infantry team
  draw tier 0 and skips the per-seat `#s1` template set in `loadMeshUnit`
  (`ThreeRenderer.seat-kit-infantry.test.ts` pins both ways). A capture still
  forces it on in its own browser (`inf-kit-capture.ts` `forceKitOn`, a no-op
  while it ships on); the unit tests inject either value through the
  `kitEnabled` parameter.

- **The Demolition squad (`demo_squad`) is the second kit team (30 Oct 2026).**
  `INFANTRY_KIT_TEAMS` carries it; `tools/units/inf_kit_parts.py` has a `Team`
  table (`use_team(id)` rebinds the manifest in place, the default stays
  `inf_squad`), and every Blender tool takes `--team`. What its table changes:
  figures `demo_a` (unarmed: the belt line only) and `demo_b` (carbine, radio,
  the leader); `nvg_mount` is not built (the bake has one, the tubes ride it);
  no deltoid or sleeve (the lead, 30 Oct: they read as a cube over the arm);
  devices ride `uniform`, because its weapon primitive is a palette one with no
  UVs; the torso wraps fit the BAKED VEST (spine triangles with a near-black
  atlas texel), because its spine zone also carries cloth tatters and spine-bound
  hands that draw a shapeless drape; the carrier's back is a flat plate, the
  helmet cover is cut over the open face, the pack is a flat-sided box with a lid.
  Texels are 5 x 5 blocks (`tools/inf_kit_texels.py`, pinned in the table and
  re-searched by `test_inf_kit_parts.py`). The census counts the charge and the
  spool as body and walks `work`, with every keyframe of the 4.8-frame
  kneelIn/kneelOut (the Rifle Squad's integer cap read frame 0 of them).
  `pnpm inf-kit:capture -- --unit=demo_squad` holds its merge numbers
  (`TEAM_CHECKS`), `infantry-kit-shipped.test.ts` loops over every team.

- **The garage turntable wears it too (GH-826).** `garage-view.ts` builds a team
  whose GLB declares kit extras the way it builds a kitted vehicle: the loaded
  scene is a pristine source, each build runs on `cloneForBuild(pristine, true)`
  (the skeleton-aware clone: a plain `Object3D.clone` shares one skeleton), the
  frame and the squad's line are fitted to the MAXIMUM kit, and `setKit` is a
  rebuild with no fetch that draws before it releases the old one. `kitCeiling`
  reads the packed node's `parts` table, not one node per part. A team with no
  kit extras is built straight from the loaded scene as before and has no
  `setKit`. The bay asks EVERY unit (`syncKit` has no kitted-type list); the
  door decides. `pnpm inf-kit:capture -- --garage` photographs tier 0, the full
  kit seeded and the full kit bought live by Buy clicks; its pixel check reads
  only the model's region, because the kit mark and the Maxed stamp are DOM
  over it and change with the account whatever the model does.

## Infantry hands (GH-826 step 2, 1 Nov 2026)

Rifle Squad only so far (`inf_squad`); the Demolition and Breach teams take the same pass next.

- **Pipeline, and the order is load-bearing:** export -> **`pnpm hands:meshes`** -> `motion:meshes` -> `gait:meshes` ->
  `export_infantry_kit.py` -> `kit:meshes -- --teams` -> `encode:meshes`. The hands pass reads the importer's output (git
  `13f667ff` for the Rifle Squad), writes `extras.rl_hands`, and the motion pass REFUSES a file without it for a team in
  `HANDS_TEAMS` and a file already through either pass. Re-runs start from git: `--from=<rev>`.
- **What the hands pass does** (`tools/src/meshes/hands-pass.ts`): elbow at 0.615 S, forearm rebuilt to 0.268 m (the sleeve
  re-bound, the Meshy elbow ball cut), two rigid 397-triangle hands on `{p}_hand_{L|R}`, the firing hand's index finger on
  `{p}_finger_L`, a 64-triangle fist on `{p}_fist_{L|R}` that replaces the hand by scale in `down`/`fall`/`wreck`, the glove a
  texel of the file's own atlas (`limestone.7`), and the Meshy rifles swapped for the reshaped `kdf_carbine` part. The importer's
  output has no corpse twin, so the fists are sibling bones, not a `death_root`.
- **The hold learned the hands** (`motion/hold.ts`, `motion/hands.ts`, `motion/contact.ts`): the weapon is placed by formula
  and the hands follow it onto the part's stations; two-bone IK (hinge form) reaches each wrist; the free variables are the
  elbow's swing and the hand's turn off the station (a roll about its channel axis, a tilt of it <= 14 degrees), priced by the
  wrist's anatomy, the palm contact and weapon depth tabulated from the two library parts, and a charge for leaving the last
  frame's solution. Held clips are keyed at 30 Hz at least. The stance is not the formula holds': blade 38 aimed / 28 ready
  and up to 30 more by search, support shoulder protracted 0.11, butt pocket 0.015, support hand yawed 35 degrees; a drop and
  a rise give 16 degrees of blade back at the half way mark.
- **Instruments** (independent of the pass): `measureGrip` in `mesh_gait.ts` (the review's `gripan.py` ported: the weapon frame by
  PCA, stations carried from the part's frame by a Horn fit against the part's own bytes), `mesh_grip.test.ts` (3 figures x 8
  clips, 60/120 Hz, between keys), `mesh_arm_pops.test.ts`, `mesh_hands.ts`/`mesh_hands.test.ts` (L, palm, T, forearm, hung
  elbow), `check_glove_contrast` in `validate_mesh_assets.py` (+ `tools/test_glove_contrast.py`). The kit is left out of every hand
  reading (`kit_*` nodes), the stature included.
- **Open, named, each gated against going stale:** weapon inside the glove (spec 3 mm), read by `measureGrip` with every weapon
  triangle sampled at 5 mm or finer (the first sampler took each triangle's first vertex and centroid and never reached the support
  fingers: 2.0 mm read, 9.0 real, in `fire`): the FIRING hand meets it in the aimed clips (2.9 in fire, moveFire, kneel, pinned) and
  not in idle, move and the transitions (8.4-8.6: the wrist is read with no twist in the hand, so the hand tilts 14 degrees off its
  station at the low ready); the SUPPORT hand reads 9.0-9.6 in every clip, before the hands pass was fixed too. `mesh_grip.test.ts`
  holds per-clip, per-hand literal ceilings. Arms inside the body are counted, not measured as depth, and the count cannot say
  "deeper" (`launcher_arms.test.ts` holds it where it is). The kit census (`inf_kit_clash.py`) reads 0 pairs over 4 mm in idle,
  move, fire, moveFire, kneel and pinned, devices against the hands included (it did not look for kit vertices inside a glove, and
  the EUD sat 6-12 mm in the firing hand for all of kneel and pinned; it now sits on the left chest, `EUD_AT` y 0.07 z 1.32). The
  transitions still hold the head-bowed NVG pairs (kneelIn: bino tubes x support upper arm 14.6-19.9 mm and the mount 4.2; kneelOut:
  bino tubes x support forearm 7.6-15.1, x the sleeve and deltoid kit parts 8.6-11.3, the mount x forearm 4.9; each over 4 mm for
  2-3 frames), and `down` the grenade pouches x foot 14.7. The trigger finger stays straight along the receiver, and the elbow and
  shoulder discs keep their flat colour (GH-746).
- **Arm pops are gated by RATE** (`mesh_arm_pops.test.ts`): no arm or hand bone of any figure turns faster than 2,400 degrees a second between
  two keys (20 degrees in one 120 Hz step), in any clip, with no exemption, and a LOOPING clip (idle, move, fire, moveFire, kneel, pinned)
  may turn at most 20 degrees in the world between its last key and its first: the hold re-runs a clip from where it ended until its seam is
  under 5 degrees (`moveFire`'s f1 support arm was 38). Measured: kneelIn 2,149, kneelOut 2,315, move 1,009, moveFire 1,369
  (the first version of the file named seven snaps of 71-133 degrees in one step). The solver changes the elbow swing and the hand's turn at
  most 600 deg/s x pace, the pace widened 2, 4, 8, 16 times only where the paced answer would put the wrist past its limit; a drop starts from
  the arms `idle` ended with and a rise from the arms the kneel ended with.
- **The forearm** (`mesh_forearm.test.ts`) is a 5-ring 12-sided ellipse (0.104 x 0.080 at the elbow, 0.095 x 0.074 at mid, 0.086 x 0.068 at the
  cuff, left and right alike) with the old forearm's own sleeve cloth stretched along it and mirrored round the turn (`SleevePatch` in
  `hands-pass.ts`): texel std 13.8 / 16.2 of 255, mean dE76 2.4 / 1.2 to the review's sleeve.
- **Encode:** raw animation keys that never change (1,010 of 2,376 channels) are cut to two keys at the end of the motion pass
  (`collapseConstantTracks`), which more than pays for the hands: `inf_squad` pre-kit 1,799,936 -> 1,650,052 bytes encoded.

## The infantry hand gates (GH-746, PR 935)

Five gates read the shipped `art/meshes/*.glb` of every infantry team and count what the player sees, because every earlier hand
check measured millimetres on the hands a file HAS (a missing, fused or mis-bound hand was not in the population):

| gate | file | holds |
|---|---|---|
| G1 | `tools/src/mesh_hand_census.test.ts` | exactly two modelled hands per figure build (397 triangles, 7 pieces each) |
| G2 | `tools/src/mesh_fragments.test.ts` | no claw-coloured geometry off a hand bone (own claw tone and legacy literals near the hand; the glove's own texel for modelled hands). **Blind on dark claws and on fused arms**: those builds are listed in `G2_BLIND`, not passed |
| G3 | `tools/src/mesh_hand_holds.test.ts` | each hand closed on its declared object per clip (declared pose, palm contact at least 20% within 8 mm). Contact is weak and non-monotonic; `mesh_grip.test.ts`'s station gaps are the real guard for a team that has hands |
| G4 | `packages/render/src/three/units/game-hands.shipped.test.ts` | each hand at least 3 unoccluded px at the game's zoom ceiling, in 6 of 8 facings, idle and fire, max kit |
| G8 | `tools/src/mesh_armed.test.ts` | every figure has a `weapon` or `charge` part on its own bones (no size floor) |

**The exemption table is the art backlog.** Every team or build that fails is a named exemption with a reason, and a second
assertion that it STILL fails: the day its art lands the assertion goes red and the entry must be deleted (G8 and G2's blind
list compare the exact set). Adding a name is a design call. When you fix a team, delete its rows and give it a `HOLDS` entry
(G3), and expect its G1 / G4 rows to be the first to go. The shared readers live in `mesh_figures.ts` and `mesh_hand_gates.ts`,
which register no tests: a test file that exports a helper re-registers its tests in every importer.
`tools/src/no-test-imports.test.ts` refuses a static import, re-export or literal `import()` of a test file, tracked or not yet added (GH-2411).

`rebindVertices` makes the constructed failing input (a copy of a file with one bone's vertices moved to another); it throws
if it moved nothing, so a mutation cannot silently be the shipped file.

## L3: the team mark on the Lavi (GH-943)

Spec `docs/superpowers/specs/2026-11-01-look-uplift-design.md` section 4; the lead's rulings of 2 Nov are on GH-943.

- **What shipped, and what did not.** A first cut added a 2048 px normal map and ORM map to the Lavi, with the team mask in the ORM's inverted
  alpha. The lead judged the sheets: the maps barely showed and cost +42.7 MiB GPU, +4.9 MiB download and about 0.3 s, so they were DROPPED; and the
  mask, which followed the texture's UV islands, read as ragged blue blotches. The mark was rebuilt as a procedural box test.
- **The mark.** `material.extras.rl_team_mark` holds a roof box and a flank band in the mesh-local frame (X forward, Y up), written by `pnpm
  mark:meshes` from `tools/vehicles/lavi_mark.py`: about 2% of the covered surface, strength 0.85. The shader (`units/team-mask.ts`) tests the
  fragment's OBJECT-space `position` and `normal` (varyings from the vertex stage), so the edges are straight lines in that frame, anti-aliased over
  one pixel, and the mark turns with the turret: the turret meshes hang off `turret_pivot`, and the attributes never see its rotation. Pipeline: export
  -> rescale -> running-gear -> mark -> kit -> wreck -> damage -> encode. The pass refuses a re-run, an unrescaled file, one with no running gear and
  one already kitted or wrecked; it drops the export's flat normal and metal-roughness textures, so the GLB is back to its base colour alone (a `keepNormal` carrier keeps its normal map; see below).
- **The two variants (GH-943, 2 Nov).** `mbt_lavi_camo` (the Ambush Tank) and `officer_armour` (the command Lavi) are cut from the shipped
  `mbt_lavi.glb`, so each has its OWN boxes in `lavi_mark.py`'s `MARKS`, placed for what it adds. The command Lavi's raised cupola stands in the middle
  of the Lavi's roof box and would hide a third of the panel, so its roof panel moves forward of the cupola (x -0.55..0.60, |z| <= 0.80); its band is the
  Lavi's. The Ambush Tank's net carries 59 foliage tufts: with the Lavi's thresholds every tuft in the box turned blue (seen on the garage bay), so its
  panel stays under the tuft tips (y 2.28..2.95) and wants `min_ny` 0.55. Three things are different from the Lavi: (1) the export scripts drop the
  imported Lavi's mark (`rescale.drop_imported_mark`) or its boxes would ride in on the variant's material; (2) they have no kit, so their exclusion pins
  are `NO_PIN` (UV -1,-1, outside the unit square; the runtime still wants three); (3) their `team_fraction` is the TRIANGLE share, not the texel share,
  because a part UV-pinned to one bake texel has no texel area (the net's 9,626 triangles and the cupola's 92 were invisible to the texel count) and
  `team_fraction_basis: 'triangle'` says so. The Lavi keeps its texel 2.11% (1.66% on the triangle basis). `officer_armour` has no roster entry (it is
  a held unit), so the garage cannot mount it by id; `look-l3-captures.ts` names its GLB directly.
- **The three KDF carriers (GH-943, 3 Nov): `ifv_namer`, `apc_eitan`, `apc_kipod`.** A Meshy hull (`hull_hull`) with tyres or tracks (`hull_rubber`) and the
  remote weapon station (`turret_metal`, `turret_plate`) on `turret_pivot`; no turret body, so the mark rides the hull alone (`CARRIER_PARTS` and
  `CARRIER_ROLES` in `lavi_mark.py`) and the roof panel is a hull-roof panel. Placement: the roof box sits on the clear deck (the Namer between its two
  hatches and the station, the Eitan aft of the station, the Kipod FORWARD of its station because its rear deck is hatches), the band on a flank
  stretch with no baked vision blocks (the Namer's first cut, x -1.6..-0.05, painted across its four baked windows; it now sits forward of them), and
  no hull vertex rises above a panel, no kit vertex is in either box, and the station's plan is clear (`mark-pass.test.ts`). They declare the TEXEL
  share like the Lavi (their hull is UV-mapped): 2.02% / 2.03% / 1.99%. A Meshy roof is a few HUGE triangles, so a centroid oracle reads 40% high; the
  test SUBDIVIDES every hull triangle (12 x 12) and tests the sub-centroids, which agrees with the texel share to a quarter of a point.
  **How the pass ran: `peel-host.ts`.** None of the three has a re-runnable export (the Namer's Meshy source is not in the tree; the Eitan and Kipod
  went through `rws-swap.ts`), and the mark pass refuses a kitted or wrecked file, so `pnpm --filter @lions/tools exec tsx src/meshes/peel-host.ts --
  --id=<id>` strips damage, wreck and kit (each pass's own idempotent strip) and the pipeline resumes at `mark:meshes`. Peeling then re-running kit, wreck
  and damage with no mark writes the shipped bytes back (checked with `cmp` on all three before any box was placed), and after marking every live, kit
  and `WRECK_` accessor is byte-identical to the shipped file: only the material changed.
  **The carriers KEEP their normal map** (`MARK_RECIPES[id].keepNormal`, `MARK_KEEPS_NORMAL` in `validate_mesh_assets.py`, pinned against each other): it
  is NOT flat (decoded: 30-37% of texels tilt past 0.05, mean tilt 0.20-0.25, p99 about 0.94; track links, wheel hubs, ribs) and GLTFLoader binds it, so
  the pass leaves it byte-identical (`mark-pass.test.ts` pins each file's sha256 and fails if it is stripped). Only the metal-roughness map was flat
  (roughness 0.80 with a std of 0.7, metal 0) and is dropped. A first cut of this batch dropped the normal maps too on the strength of that one
  measurement of the metal-roughness map, which was wrong; the review caught it. The Lavi line's normal maps stay dropped (the lead's 2 Nov ruling).
  **The `.blend` is a SNAPSHOT of the GLB, not its generator.** `art/src/vehicles/<id>_host.blend` (written by `save_carrier_blend.py`) is the shipped,
  already-marked GLB imported with its `kit_*` and wreck nodes removed. Rebuilding the GLB is not "export from the .blend": it is `peel-host.ts` on the
  shipped file, then `pnpm mark:meshes -- --id=<id>` -> `kit:meshes` -> `wreck:meshes` -> `damage:meshes` -> `encode:meshes`. The Meshy sources are listed in
  `docs/ASSET_PROVENANCE.md`.
- **Who carries it.** One VARIANT per (template material x colour slot: own, hostile, neutral), minted lazily, +0 draw calls, +0 textures, and only
  on `rl_role: hull` meshes (the barrel, antennas and tracks are other roles). A kit part is merged INTO the host geometry at runtime and has no UVs
  of its own (the kit pass pins each onto one of three bake texels), so the shader excludes a fragment whose UV is within `exclude_radius` of a pin.
  A wreck takes none. `carryTeamMark` re-applies the hook on scar and running-gear clones (`Material.clone()` drops `onBeforeCompile`); a clone must
  never carry the program key without the patch. The slot colours are shared linear uniforms, so `setTeamColors` (colour vision) is one write.
- **Gates.** The `team-mask` debug layer (the shared strength to 0) and its layer check on the gated `vehicle` scenario; `check_team_marks` in
  `validate:meshes`; `mark-pass.test.ts` (an independent triangle-centroid measurement of the boxes, 95% of the area on `turret_hull` (80% on the Ambush Tank, whose net drapes beside the ring), every kit UV
  inside a pin); and the per-class texture budget (vehicle 80 MiB / 2560 px, building 64 / 2048, infantry 32 / 3072, a ratchet) with a
  report-only roster census. `validate:meshes` requires a mark on `mbt_lavi`, `mbt_lavi_camo`, `officer_armour`, `ifv_namer`, `apc_eitan` and `apc_kipod` (`MARK_REQUIRED`, pinned to `MARK_RECIPES`). The rest of the fleet has none yet.

## GH-1096 S1: the Roaring Lion insignia on the Lavi

Spec `docs/superpowers/specs/2026-11-12-gh1096-lion-insignia-design.md`; the lead's rulings of 12 Nov are on GH-1096 (all defaults, and the
detail band moved from 11-15 px to 15-20 px).

- **What it is.** Paint, not a mesh and not a texture in any GLB: one shared 256 x 256 RG distance field
  (`assets/textures/insignia/roaring_lion_sdf.png`, S0), sampled on a planar flank-pair frame in the vehicle's mesh-local space inside the
  SAME hook as the team mark (`units/insignia.ts`, spliced by `units/team-mask.ts`). +0 draw calls, +0 GLB bytes; a wreck takes none.
- **One hook, one key.** The program-key segment is `rl-unit-mark-3` (was `rl-team-mark-2`), followed by what it patched: `|team`, `|ins`
  or `|team+ins`. A team-only material compiles L3's program unchanged. `carryTeamMark` carries the whole record, so the three clone sites
  (scar, running gear, death fade) still have one call each. On node the segment has two terms (`team-mask.node.ts`, `insignia.node.ts`)
  sharing ONE pair of `vMarkPos`/`vMarkNrm` varyings (`ctx.markVaryings()`); the field is a `renderTexture` (declared, so a late load
  refreshes a parked hull).
- **Frames by TYPE id, generated.** `units/insignia-frames.ts` is written by `python3 tools/vehicles/insignia.py --write` from its
  `FRAMES` (the approved numbers); it measures `luma` and records `host_sha256`, the hash of the host hull POSITION accessors. Looked up
  EXACTLY by unit type id (never the template key: a versus seat's `typeId#s1` is the same vehicle); `mbt_lavi_camo` shares the hull
  and has no frame (decision 3), and `officer_armour`, which shares it too, has its own (S2).
- **The normal test is `|n.z|`, not the spec's `sign(z) * n.z`.** The Lavi's -z flank is mirrored geometry on a double-sided material: its
  vertex and winding normals point +z (mean n.z 0.984 under the disc), so the signed test painted one flank only. The slab keeps the far
  side and the interior out, as on the team band.
- **The placeholder must be FILTERED.** Until the PNG lands a 1 x 1 "outside" texture is bound; a `DataTexture` defaults to nearest, and
  WGSL builds a nearest/nearest texture as an unfiltered `textureLoad` that the late real field would inherit (no filtering, no mips).
- **The garage** builds the variant set whatever the team colour (`VehicleTeamMaterials(null, ...)` is "no team term", not "no
  materials") and owns its own `InsigniaShared`, loaded beside the GLB.
- **Gates.** `insignia-frames.test.ts` (scope a literal list, count pinned), `insignia.test.ts` (the maths on `NUMBER_OPS` with a CPU
  bilinear sample of the committed PNG, an upright-lion pin, the colour key), `insignia.node.test.ts`, the clone and wreck cases in
  `team-mask.test.ts`, `tools/src/insignia.test.ts` (an independent subdivided placement measurement and a third hash), and
  `check_insignia_frames` in `validate:meshes` (`INSIGNIA_REQUIRED`). The `insignia` debug layer writes the insignia's OWN strength
  (never the team mark's, so the gated `team-mask` check is unmoved). No gated `insignia` layer check yet: it waits for the lead's look.

## GH-1096 S2: the insignia on the rest of the ground fleet

**`hide_from_tier` and the oblique gate (13 Nov rulings).** A frame may carry `hide_from_tier` (the ARMOUR track tier from which the type draws NO insignia; `insigniaHiddenAt` in `units/insignia.ts`; set in `FRAMES` in `insignia.py`). The renderer (`vehicleTeamFor`) and the garage (`stageVehicle`) read it against the kit tiers the template is built with and take the unframed path. Only `scout_shachaf` has it (2): its tier-2 plate stands 0.6 m off the host, and a host lion shows over the plate's top edge at every ordinary camera (0.30 of the disc at el 30), however the slab is cut. `obliqueRecess` in `tools/src/insignia.test.ts` walks 60 cameras (el 18 and 30, az every 10 degrees, minus edge-on) over every kit configuration: a painted point visible from a camera but hidden broadside must stay under 0.02 of the disc. `mbt_lavi` has a NAMED ceiling of 0.023 (measured 0.0227: host paint 7 cm behind its skirt), with a ratchet that goes red if it improves.

Twelve frames now (`INSIGNIA_REQUIRED`): the Lavi, `officer_armour`, `apc_kipod`, `demo_tzav`, `aa_remetz`, `dozer_d9`, both Te'o
(`spg_long_range`, `spg_cluster`, on the TURRET flank, so the emblem turns with it), `apc_eitan`, `jeep_shoded`, `ifv_namer` and
`scout_shachaf`. Diameters are decision 10's, never larger. The section 6.1 starting centres were geometry-only: several sat on a track, a
wheel, a door, a step or a plate seam, so every centre was re-placed against what is actually SEEN.

- **What the S1 gates could not see, and the four checks S2 added** (`tools/src/insignia.test.ts`):
  - a part standing OUTBOARD of the slab over the disc (a track, a wheel, a slat cage, a plate the slab leaves out) hides the lion and
    passes every host-area check. "Visible coverage" takes the front-most face of every drawn part, of any role, at L0 and at every kit tier
    of every track, near and far LOD, and requires 90% painted per flank;
  - the absolute luma std cannot fail on a dark hull (the D9's cab windows read 0.029, the Namer's vision block 0.035, both under 0.045).
    The LOCAL contrast (RMS of luma minus its 9 x 9 cm box mean, over the flank mean) reads them at 0.19 and 0.22; the ceiling is 0.10,
    the shipped discs read 0.006-0.050;
  - a frame must paint ONE body (hull or turret), or the emblem tears when the turret turns;
  - the team-marked framed ids are a literal (`apc_eitan`, `apc_kipod`, `ifv_namer`, `mbt_lavi`, `officer_armour`) that gate 5 builds its
    team + insignia cases from; the other seven ship insignia-only.
- **Interpolated normals near a plate edge fail the normal test.** The Shachaf's tier-2 plate has a bevelled top edge, and its slat cage's
  bottom bar sits between the host and the plate in |z|, inside any slab that holds both: the disc sits below the bar (y 1.08, top 1.28 against
  the bar at 1.32).
- **A host with no TEXCOORD_0** (the Remetz's radar turret body) still occludes in `insignia.py`'s front-face ranking but carries no bake.
- **Close-ups:** `pnpm kit:capture -- --garage --only=<id>` also takes the five framed vehicles with no kit (`GARAGE_ONLY`).

## The 60 mm Mortar Team on the Rifle Squad's body (the Mortar + Spike uplift, stage 0, 20 Nov 2026)

Plan `_coord/uplift-mortar-spike-plan.md` section 5, approved by the lead on 20 Nov 2026. 0 Meshy credits.

- **Pipeline:** `mortar_team_part.py` (the Meshy mortar `01a0fae4` raised to 70 deg by `mortar_crew_part.py`'s raise, which it imports
  and does not edit; the bipod's feet re-planted, the baseplate cut to 0.45 m, a 32 mm crank handle added, the carried tube with its
  legs folded, the carried baseplate) -> `import_meshy_skinned_team.py -- mortar_team` (three scalings of f1; `mortar_team_gear.py`
  builds the rounds and the bag and composes the one 2048 atlas) -> `pnpm motion:meshes` (the generic steps, then
  `motion/mortar-crew.ts`, last) -> `pnpm gait:meshes` -> `pnpm encode:meshes`. No hands pass (the importer writes `rl_hands`).
- **Held objects are station tables** (`mortar-crew.ts`): a hand on the round, the collar, the crank or the carried tube is placed as
  `object frame . F^-1 . handRest`, F the carbine's own channel through that fist at rest, so `hold.placeHand` (locked fused hands)
  does the rest. The roll about the object is searched; the skinned wrist's stretch is refused over 30 mm.
- **The carbine hangs in FRONT, never across the back.** The welded shell has no chest under its fused carbine: cut free, the uniform
  is open there (115-119 boundary edges, about 0.35 x 0.43 m a man), covered by the gun's own skirt faces. The weapon bone keeps its
  rest pose in the spine's frame in every clip that is not the walk.
- **The first figure decides the glove's texels.** The importer reads the glove and cuff masks off its FIRST figure's hand weights;
  with the 8 %-heavier gunner first, the glove read 13.1-14.0 dE76 to the gun. The assistant gunner (0.98 across, as the pilot's f0)
  is first in `TEAM_FIGURES`.
- **The kneeling feet.** `kneelBody` puts the front foot along world +X before the turn, so a man turned to the tube puts his boot in
  the baseplate: the assistant gunner's legs turn 25 deg and his shoulders a further 35 (`SEAT_TWIST_DEG`).
- **Gates:** G3 reads the object holds (`OBJECT_HOLDS`, `lowestObjectContact` in `mesh_hand_gates.ts`), `mesh_hold.test.ts` reads
  the carbines only on the walk (`CARBINE_IN_HAND`), `launcher_clearance.test.ts` the raised mortar against the crew. Not in
  `crew_builds.test.ts`'s varied crews until the lead's L1 ruling (21 Nov 2026): at the plan's 4 % shoulder warp its 3 %
  instrument read the assistant gunner and the bearer 2.8 % apart; at 7 % they read 6.2 % apart, in the WAIST width, not the
  chest (the instrument reads spine- and pelvis-dominant vertices, and the warp moves which vertices those are).
- **Round 2 of the Opus review (20 Nov 2026).** What it found and what now holds it:
  - *The bore line is the tube's own.* `tube_axis`'s SVD line (every vertex above the plate, the sight and handwheels with them)
    ran 43-53 mm off the tube, along its wall, so the round dropped through the wall and the flash sat off the mouth.
    `mortar_team_part.py` now measures the axis off the tube's own cross-sections and REBUILDS the tube on it in code (16 sides at
    the measured 83 mm, a slim finned breech, an open bore), and the baseplate and socket too (the source's socket was a ring of
    shards). Every new face takes the bake by barycentric UV off the faces it replaces. `mortar_team_motion.test.ts` (B7).
  - *A hidden prop is still lerped.* The glTF sampler interpolates between a drawn key and a hidden one, so a round hidden at its
    rest place slid off the axis and through the tube wall between keys. Hide it IN PLACE at size 0 (the bone's head is the tail).
  - *Slung carbines swing clear of the legs* (`swingCarbine`): each key the least turn about the sling point that leaves every
    sample 12 mm outside the leg capsules, preferring the last key's. The bearer's huddle carbine is the same carbine, held: his
    fists go with it (`placeHand` with the carbine's own delta).
  - *Free hands route through solved `via` stops*, never one slerp across the work: the loader's support fist draws back off the
    muzzle (0.20 s), then to his side 400 mm under the muzzle (0.30 s); his firing fist to his up thigh. The next round swings
    round him about his spine (polar, the short way) while he turns his shoulders to the bearer and back, both fists SOLVED on it.
  - *A thick tube in a carbine fist*: the support fist sits `TUBE_THICKER_M` off the tube's axis (its palm on the surface).
  - Gates: `launcher_clearance.test.ts`'s `MORTAR_TEAM_ROWS` (carbines vs legs, rounds vs trunks, the carried tube vs the head,
    the wreck), `mortar_team_motion.test.ts` (B3, B4, B5 pitch, B7, F1), `mortar-tube-read.shipped.test.ts` (the tube seen by
    the battle camera: a ratchet at 4 of 8, the review's proposed 6 awaiting the lead).

## The `.blend` exception for Meshy-made skinned figures (lead ruling, 22 Nov 2026, GH-1438)

The rule is a `.blend` source beside every committed GLB. For Meshy-origin skinned figures it does not apply, by the lead's ruling of 22 Nov 2026.

- **What is exempt.** The civilians in `art/meshes/civilians/`: `civilian_child`, `civilian_woman`, `farm_worker`, `office_worker`, and the three GH-1438 adds, `civilian_elder`, `civilian_mother`, `civilian_labourer`. Each is a Meshy `rig_biped` export on the shared 24-joint skeleton, imported by `tools/import_meshy_civilians.py`. Nothing else is exempt: a Meshy body that is modified in Blender keeps its `.blend` in `art/src/` (the Rifle Squad, the Mortar Team, `yahalom_squad`).
- **Where the source lives.** `art/blend/civilian/`, git-ignored (`.gitignore` line 78, `art/blend/`; verify with `git check-ignore -v art/blend/civilian/x.blend`). It is a single copy in the main checkout plus the lead's Drive backup. This is the same folder and the same reasoning as the 12 Nov GH-137 exception in `docs/ART_PIPELINE.md` section 8, which covered sources too large for GitHub; the 22 Nov ruling covers these figures whatever their size.
- **What must exist instead.** (1) A row in `docs/ASSET_PROVENANCE.md` (the civilians row, "Civilians, campaign board and effects"). (2) The tracked `art/meshy/<task>/task.json` records of the Meshy calls (the prompt, `ai_model`, credits). The original four were supplied web exports and have none; the three new ones must. (3) The importer script, which reads `art/blend/civilian/` by name, so a clone without that folder cannot re-run it. That is accepted.
- **Enforcement.** None either way. No test or validator checks for a `.blend` beside a GLB (checked: `tools/validate_mesh_assets.py`, `tools/src/**/*.test.ts`, `.github`); the four civilians pass because nothing looks. `validate:meshes` still gates the GLBs, which are textured: the type id `civilians` is in `TEXTURED_INFANTRY_EXEMPT` and each basename is mapped to it in `TEXTURED_FILE_TYPE`, so the three new basenames must be added there when their GLBs land.

## The compound gate's swing contract (GH-1438 E2)

The gate's leaves swing in the RENDERER, on the sim clock, as presentation only. The art supplies the node layout below; it
does not animate. A gate GLB carries NO animation clips. The code is `packages/render/src/three/gate-mesh.ts` (`GateArtLayer`,
`leafTurn`, `swingAngle`, `stepSwingShown`), wired in `ThreeRenderer.ts` (`bind` when a structure's clone is stood up, `update`
once a frame, `missingGateLeaves` in `loadBuildingMesh`). The proxy leaves of PR 1715 (`GateProxyLayer`) use the very same
`swingAngle`, slew and `leafTurn`, so proxy and art cannot disagree.

**Files.** `buildings/compound_gate.glb` (a gate across x, 2 x 1 tiles) and `buildings/compound_gate_ns.glb` (a gate across z,
1 x 2 tiles), each with its `_wreck` twin. Buildings never rotate at runtime, so each orientation is its own GLB, authored
already in its final orientation: the renderer applies no yaw to a gate.

**Units and frame.** 1 unit = 1 m (a tile is 3 m, `MESH_UNITS_PER_TILE`). The GLB's own frame is glTF's: Y up, origin at the
centre of the footprint on the ground (Blender (x, y, z) exports as glTF (x, z, -y)). The renderer places that origin at the
footprint centre.

**Nodes.** Exactly two named nodes, anywhere in the scene graph (looked up by name, once, when a structure's clone is stood up):

- `leaf_l`: the left leaf. Its node ORIGIN IS ITS HINGE. Its rest rotation may be anything; the renderer reads it once.
- `leaf_r`: the right leaf, the mirror, same rule.

Everything else in the file is the FRAME (posts, header, base, anything that does not swing) and never moves. A leaf's mesh is
a child of its node, modelled relative to the hinge (the geometry sits at the hinge, not at the gate centre).

**Closed pose.** The hinge axis is the node's local +Y (vertical). Shut, each leaf spans from its hinge toward the gate centre,
the two meeting in the middle with the 0.6 m gap of a 6 m opening (each leaf 2.7 m long, 2.4 m high, 0.12 m thick, hinges 3 m
either side of the centre):

| type | opening runs along | `leaf_l` hinge | `leaf_r` hinge | shut leaf extends toward |
|---|---|---|---|---|
| `compound_gate` (2 x 1) | glTF X | (-3, 0, 0) | (+3, 0, 0) | `leaf_l` +X, `leaf_r` -X |
| `compound_gate_ns` (1 x 2) | glTF Z | (0, 0, -3) | (0, 0, +3) | `leaf_l` +Z, `leaf_r` -Z |

**Swing.** Each frame the renderer sets `node.quaternion = rest * axisAngle(+Y, turn)` (rest times the turn, not the other way
round) and re-composes the node's matrix by hand (a standing clone is frozen, `freezeStatic`). `turn` is `leafTurn(side,
shown)`: `leaf_l` by +shown, `leaf_r` by -shown, where `shown` runs from 0 (shut) to 95 degrees (open, `GATE_OPEN_RAD`). A
positive turn about +Y takes +X to -Z and +Z to +X. So:

- `compound_gate`: both leaves open OUTWARD toward -Z, mirrored.
- `compound_gate_ns`: both leaves open OUTWARD toward +X, mirrored.

The sim does not know which side of a wall is outside; these two directions are the layer's convention, and flipping them is a
change to `leafTurn` alone (the proxy follows).

**The clock.** `shown` chases `swingAngle(state, timer, swingTicks, alpha)` (the sim's gate words, interpolated) at the swing's
own speed, advanced by elapsed SIM time (`presentationSimMs`), never frame time: a paused sim holds the gate, and a rewound
clock (a replay seek) snaps to the target. The sim reverses a closing gate to OPEN in one tick, so the target can jump and the
leaves run there rather than teleport. Nothing is read back by the sim.

**What is and is not animated.** Only the two leaf nodes of the STANDING clone, and only while the structure is alive: a dead
gate's clone keeps the pose it died in under the collapse hold. The `_wreck` template is NEVER bound: it is static, and its
leaf nodes (if it has any) stay at rest. The shared template is never touched (the layer rotates nodes on the per-structure
clone only). A gate type has no LOD1 twin; one would not swing.

**If a node is missing.** A GLB without `leaf_l` or without `leaf_r` is NOT registered as the type's standing template, so the
proxy leaves keep drawing, with ONE `console.error` per type naming `buildings/<type>.glb` and the missing node names. (A frozen
frame drawn beside the proxy would double the gate.) The one-per-type set is shared with the proxy, so it adds no second,
misleading "not shipped".

**Passes.** The cutaway, damage bands and holes work on materials and on measurements taken once per clone (roof height, kept
wall), none of which a leaf's swing changes; the shadow and AO passes draw from each mesh's world matrix, which is recomposed.
The occlusion silhouette is a unit effect and does not draw buildings. A non-uniform plot fit (`buildingFitFor`) scales the
root, so author a gate whose bounds equal its footprint (6 m by 3 m, or 3 m by 6 m): a fit away from 1 would skew a turned leaf.

**The staged-file exemption still governs the files.** `STAGED_MESH_FILES` in `packages/app/src/mesh-catalogue.ts` names the
four gate GLBs as claimed-but-not-on-disk, with its demotion assertion in `mesh-catalogue.test.ts` (a staged file that exists,
or one the catalogue no longer claims, fails): the PR that lands a GLB deletes its entry in the same commit. This contract adds
no exemption.

**Tests.** `gate-art.test.ts` (the layer on a fixture tree: angles, mirror, outward sign per type, rest composition, the frozen
matrix, the sim clock, no allocation, no sim write, the missing-node report) and `ThreeRenderer.gate-art.test.ts` (the real
`frame()`: clone stood up, template untouched, fallback to the proxy, wreck static).

## Meshy's AI identifier in the shipped GLBs (GH-1422, 30 Nov 2026)

Meshy's terms (19 Sep 2026, §2.4) ask that the machine-readable AI identifier survive. The raw
download's `asset.generator` is that identifier; Blender and gltf-transform both overwrite it, so it
rides in `asset.extras.rl_source_generator` (list) and `asset.extras.rl_meshy_tasks`.

- **Source of record:** `art/meshy/source-generators.json`, one entry per Meshy-origin GLB in the
  register (`docs/ASSET_PROVENANCE.md`). `python3 tools/meshy_identifier.py --update --raw-root <dir>`
  adds missing entries and fills generators from raw downloads. It never overwrites, and its
  resolution from register prose is a PROPOSAL: a person checks each entry and sets `verified: true`.
- **Writer:** `pnpm identify:meshes` stamps every verified, complete entry into the JSON chunk of
  `art/meshes/<f>` AND `assets/meshes/<f>`, copies the BIN chunk byte for byte (it throws if not),
  prints the per-file proof, and updates that file's sha in `assets/meshes/manifest.json`, so
  `encode:meshes --check` stays green. It also keeps `art-freshness.test.ts` green: every plate, kit plate,
  close-up and portrait of the stamped unit that was current against the old bytes is pinned to the new hash in
  `assets/ui/art-freshness-adopted.json` (`adoptionsFor`); a picture that was already stale stays stale. Commit
  that file with the GLBs. `-- --check` changes nothing and exits 1 on anything missing.
- **Order:** gltf-transform keeps `asset.extras` (encode, kit, hands, motion, gait, elbow, wreck,
  damage). A Blender re-export does NOT: run `pnpm identify:meshes` after any re-export of a Meshy file.
- **Gate:** `tools/src/meshy_identifier.test.ts` (in `pnpm test`): the manifest's keys equal the
  register's Meshy-origin set; a verified entry's twins carry exactly its stamp; a pending entry
  carries none; the pending count is a ratchet (151 on 30 Nov 2026, lower it, never raise it). Ten
  one-line mutations, each red (PR for GH-1422).
- **State on 30 Nov 2026:** 151 pending. The raw downloads live on the Mac and the art backup, not in
  the cloud checkout; 71 entries have no resolvable source and carry a `todo` quoting the row.

## A rigged team's geometry is held once, on the GPU (GH-2177)

`ThreeRenderer.loadMeshUnit` ends every team template with `holdMeshTemplateOnGpu` (`units/mesh-geometry-hold.ts`). The
figure's vertex arrays (position, normal, uv, skinIndex, skinWeight, index) are a JS copy of what the GPU holds, and nothing
uploads again while the context lives: the geometry is static, and every ThreeRenderer parses its own
GLBs (the menu host, the campaign board and each mission boot one, three's file cache is off), so no second renderer
shares an array. `array-release.ts`'s `releaseAfterUpload` drops each array at its FIRST upload (`onUpload`, which three's
WebGL backend calls; in 0.186.1 neither WebGPU backend does, so on the node path the arrays stay: no saving, no harm, pinned
against the installed three in `array-release.test.ts` because a bump that started calling it would release them on a path with no
restore listener). It arms the
interleaved buffer once for a file with a byte stride, and records each size so `memory-inventory.ts` still counts the GPU's bytes.
A type that never draws never uploads, so it keeps its arrays: the saving is per DRAWN team, not per loaded one.

**A lost context that comes back is not terminal, and three re-uploads every attribute from `attribute.array` (GH-2177 B1).**
`rebuildHeldOnContextRestore` is registered after three's own listener, next to the terrain's (`makeGlRenderer`): it gives every
mesh in the scene that draws a held geometry an empty one (three skips a mesh with no position), and `reloadHeldMeshUnits` drops
each held type (clones off the stage, templates disposed) and calls `loadMeshUnit` again with the arguments it filed in
`meshUnitLoads`. The frames until the reload lands draw nothing for those figures and do not throw. The pins are
`ThreeRenderer.held-restore.test.ts` (the renderer end to end) and the last `describe` of `mesh-geometry-hold.test.ts` (three's real
renderer on `fake-gl.ts`, whose premise test shows the render throws without the listener).

What read those arrays later, and where each now gets it:

| reader | after the release |
|---|---|
| culling | each skinned body's `boundingSphere`, computed once on the template at the bind pose (three computes it lazily from `position`); a clone copies it. The geometry's own sphere and box are settled by `releaseAfterUpload`. |
| a clone's silhouette | the shell, built at template time (`prepareMeshSilhouettes`) and cached on the body geometries, so a spawn after the upload is a cache hit; a skinned silhouette takes the union of its bodies' spheres. |
| a ragdoll's capsules | `units/joint-shapes.ts`: per joint, the box of its vertices in its bone's frame and each child joint's box in the parent's frame (min and max are order-independent, so a box of boxes is the same box the points made, bit for bit: the old fit, kept as literals in the test), plus its own vertices' moments, for the axis of a rifle or a bare forearm (GH-2960). |
| the infantry kit | merged into the geometry at template build, before the hold. |
| `garage-view` | builds the same templates for a pose fit that reads the arrays, and does not call the hold. Keep it that way. |

**What a restore does NOT bring back.** A corpse or a showcase ragdoll already on stage is a clone of a held template: the restore
empties its meshes (the same walk, `dropHeldGeometryFromDraw`) and does not rebuild it, because the reload rebuilds the TEAM, not
the bodies that were dead when the context went. The same holds for vehicles since part 2 (GH-2177): every settled wreck already on
the field (`meshWrecks`) is emptied and not rebuilt, and a vehicle caught mid-death-fade is dropped with its type and never settles.
On a `dev` before the hold wrecks survived a restore, so this is new, though rare and low in severity. Rebuilding wrecks from the
reloaded template would be the fix. They vanish and stay gone (`mesh-geometry-hold.test.ts`, "a ragdoll already on
stage"). A dropped TYPE has no template, which is "not loaded yet", not the failed-mesh proxy: the proxy needs
`meshFailures.has(id)`, which a reload never sets, so the type draws nothing until its load lands. And a type first loaded cold
reloads with `cold: this.coldUnitTypes.has(id)`, not with the options it was first filed with: a warmed type has decoded its
textures and must not decode them again (`ThreeRenderer.held-restore.test.ts`).

### Vehicles (GH-2177 part 2)

`loadVehicleMesh` ends with `holdVehicleTemplateOnGpu` (same file), after every reader that runs at load: the kit graft, the muzzle
tip, the shroud bounds and the swarm merge. A swarm type (`drone_swarm`) is not held and its load is not filed: its batch merges new
geometry out of the template, and the template's own geometry is never drawn. The restore reloads vehicles too (`vehicleLoads`,
`unloadVehicleType`): the type comes off the stage whole BEFORE the new template is built, because an instanced draw would
otherwise pick the old template's held geometry up again from the entities still standing.

| reader | after the release |
|---|---|
| a clone's silhouette | `prepareMeshSilhouettes` at template time, with the death root LIFTED OUT as the renderer lifts it for `attachMeshSilhouette`. Not lifted, the wreck group (which shares its first geometry with the live hull's) evicts the live shell from `mergedGeometryCache` on every spawn, and the spawn reads the arrays. 18 of the 30 cases in `vehicle-geometry-hold.test.ts` go red without it. |
| the knocked-out gun | `gun-out.ts` clones the `turret_metal` source at the first knock-out and bends the copy, so that geometry is NEVER released (0.00 to 0.13 MiB a hull, 0.64 on the technical). Its siblings are released: `mantletXOf` reads the box taken at hold time and recomputes only when there is none. |
| an interleaved file | the barrel can share a buffer with a neighbour (`parseGlbHeadless`; the production Draco path gives plain attributes). Such a buffer is spared (`releaseAfterUpload`'s `spare`), whoever else draws it. |
| the wreck | the `WRECK_` meshes upload when the death root is shown, and release then. |
| the kit LOD | only the index in use at hold time is armed; the other keeps its array until swapped in (small). |

`vehicle-geometry-hold.test.ts` draws every shipped vehicle file alive and dead, then spawns a clone after the arrays are gone and
attaches its silhouette, culls it, boxes it and knocks its gun out.

### Buildings (GH-2181)

A building is held with a **CPU proxy**: `holdBuildingTemplateOnGpu` (same file; role `'standing'` or `'other'`) is called by
`ThreeRenderer.loadBuildingMesh`, `loadBuildingWreckMesh` and `loadBuildingConstructionMesh` once every reader that runs at load has
been through the template (the banner spot, the bounds, the instanced sets). A building's clone is read for triangles after its first
draw by two readers, and only they (`units/building-geometry-read.ts`, the renderer calls them):

| reader | what it needs | after the release |
|---|---|---|
| `surfaceAlong`: the surface a hole is cut on (`holeRoot`, `promoteToClone`, GH-1197 P4) | positions, index, groups, bounds | raycast through a VIEW geometry that shares the position attribute and the index and carries nothing else. three's `Mesh.raycast` interpolates a hit's `uv` and `normal` from the geometry when it has them (`Triangle.getInterpolatedAttribute`), so the plain raycast throws on a released geometry; the view runs three's own code, and the hit POINT, which is all a hole reads, is the same to the bit. |
| `worldGeometryOf`: the rim and the roof cut (`keptWallOf`, `topFloorOf`) | positions, index | unchanged: both are kept. |
| `Box3.setFromObject` (`roofYOf`, the hole's box, the garrison floors) | the geometry's box | `GLTFLoader` sets it from the accessors; `releaseAfterUpload` computes only a missing one. |

So the **standing** template keeps each geometry's positions and index (46% of a standing file's bytes: 9.4 MiB of position and 3.4 of
index in 27.6 across the shipped buildings) and releases the normals and the UVs at the first upload. Every other template (a LOD1 twin,
a wreck, a construction site) is drawn and never read: a reader skips what is not alive and stands its clone from the standing template,
so all of it goes. An interleaved file spares the whole buffer (a smaller saving, never a wrong one).

**What it saves, honestly.** A geometry is released at its FIRST upload, so only what is DRAWN lets go. On `umm_zeitoun_4` (SwiftShader,
10 s) the scene's buildings read 5.4 MiB held before and 3.7 after (`perf:memory`'s per-owner table), and the mission's ArrayBuffers
fall by about 1.6 MiB. The 7.3 MiB under `templates: buildings` is the WRECK templates: loaded two frames after the deploy and uploaded at
the first collapse of their type, which is the first time anything draws them, so they stay in the heap until then. Getting them out
needs the wreck loaded at the first collapse, not at the deploy, and that changes the first collapse's frames (the billboard wreck
draws until the mesh lands): its own slice, and a call for the lead.

**A lost context restores IN PLACE, unlike a figure.** A building is world state: its holes (`buildingHoles`), its cut and its place in the
instanced rows hang on the geometry objects, and a building that was dropped with its type would lose them. `restoreBuildingGeometry`
keeps each template's `reparse` (the same load call, in `heldBuildingGeometry`, keyed `<type>:<role>`): on `webglcontextrestored` the
meshes that draw a held building geometry are emptied (`dropHeldGeometryFromDraw` hands back what it emptied), every held file is parsed
again, `patchBuildingGeometry` writes the released arrays into the SAME geometry objects after checking every shape (a mismatch applies
nothing), and the meshes get their geometry back. A mesh stood up while the parse is in flight is taken out too
(`holdBuildingMeshesOut`, while `buildingPending` is not empty). **The guard runs right before every draw** (`frame()`'s render call and
the two ground photographs), not in `updateBuildingMeshes`: the cutaway's promotion, `grow()` and the settle stand meshes up after it, and a
guard at the top of the building update let a late mesh reach the draw over a geometry with no arrays, one thrown frame per stand-up. A file
that cannot be parsed, or parses to another shape, is given up on IN PLACE with a `console.error`: `neutraliseGeometry` takes every
attribute, the index and the groups off the geometry objects themselves, so every holder draws nothing (a clone's mesh, an instanced set's
`part.geometry`, a set that GROWS later and builds a new `InstancedMesh` on it, a LOD set), and `buildingPending` is emptied so the guard
stops walking the scene. Swapping the geometry out of the meshes standing today misses the holders built later; an index left behind is
drawn without a position. The pins are
`building-geometry-hold.test.ts` (every shipped building file, byte-identical readers against the literals of the old code) and
`ThreeRenderer.building-hold.test.ts` (the renderer end to end).

One consequence worth knowing: a body's culling sphere is now the template's bind pose, not the pose of the first frame a
clone was culled in. On the Rifle Squad that is a radius of 2.19 against 1.77 for a clone posed at its idle clip (measured in
`mesh-geometry-hold.test.ts`'s setup), so a unit at the screen edge can stay in the draw list a frame or two longer. It is not a
visible change, and it is the one thing `pnpm perf:census` could move (a unit that was culled is now counted).

## One texture for one picture: a ruin draws with its standing building's (GH-3146, 24 Dec 2026)

A ruin's GLB is exported with its own copy of every picture. Read from the shipped files, 11 of the 16 textured ruins carry
exactly their standing building's bytes in every slot, under the same sampler: `camp`, `concrete`, `fence`, `hesco`,
`militia_field_clinic`, `militia_observation_post`, `militia_weapons_workshop`, `pump_house`, `relay`, `shanty`, `wall`. The
other five (`apartment`, `clinic`, `hall`, `house`, `warehouse`) have a base colour of their own and no other map. Each copy
was a texture of its own: 21.3 MiB at 2048 with mipmaps (64 MiB for a three-map ruin), decoded at the type's first hit and
uploaded on the first frame that drew the ruin, which was a 28 to 39 ms stall in play.

- **How.** `loadBuildingMeshTemplate` names every embedded picture by the SHA-256 of its encoded bytes
  (`units/shared-textures.ts`, `keyGltfTextures`: the bytes are the parser's cached buffer view, and the digest runs off the
  main thread). `ThreeRenderer` keeps one `SharedTextures` pool: a standing template and a ruin template are `adopt`ed when
  they are filed, and a slot whose picture another model already holds is pointed at that model's texture OBJECT. The model's
  own copy is closed, never decoded and never uploaded. A ruin with nothing of its own left is not cold
  (`coldWreckTypes`), so its first hit decodes nothing and its first draw uploads nothing.
- **Same means bytes AND sampling.** The same bytes as colour and as data are two textures.
- **The dispose guard.** A shared texture is released by its LAST user (`SharedTextures.release`, reached through
  `disposeBuildingMeshTemplate`, which asks `sharedTexturesOf`: no call site can forget). Its decoded copy is closed after its
  upload, so one freed early would draw black on the model that still uses it. `disposeBuildingMeshTemplate` now frees every
  picture slot of a model's own (it used to free `map` only, and leaked the normal map on a reload), and never `envMap`.
- **A cold texture is never the shared copy.** A model that adopted it would draw its 1x1 stand-in. A ruin always arrives
  after its standing building (`loadBuildingMesh` awaits the ruin last; GH-2190 loads it at the first hit), so the warm copy
  is there first.
- **The standing model is adopted in the task that files it,** after every `await` of `loadBuildingMesh` (the cap, the LOD1
  twin). Two types that carry one picture (`clinic` and `militia_field_clinic` standing) load at once, and a cap must never
  run on a texture two models hold; and a renderer disposed while a twin loads must hold no picture for a template it never
  filed.
- **No SubtleCrypto, no sharing.** A page that is not a secure context names nothing, and every model keeps its own textures.
- **Which types it cures.** A ruin whose standing building is already on the graphics card needs no upload at all: that is
  every one of the eleven once its standing building has been DRAWN (the wall's LOD1 twin draws with the standing wall's own
  material; the shanty's full art is uploaded at load, `UPLOAD_FULL_ART_AT_LOAD`). A building destroyed before the camera
  ever saw it uploads the shared texture at its first view, as its standing model would have. The five own-bake ruins still
  upload one 2048 base colour in play.

### The flat metal-roughness picture is two numbers

The nine three-map buildings (`camp`, `concrete`, `hesco`, `militia_observation_post`, `militia_weapons_workshop`,
`pump_house`, `relay`, `shanty`, `wall`) and their nine ruins all ship the SAME 2048x2048 metal-roughness picture (65 KiB as
a JPEG, one SHA-256 in 18 files), and every texel of it is one value: green 203 and blue 1 by jpeg-js, and the same by the
system decoder (red reads 0 and 1; nothing reads red). That is roughness 0.796 and metalness 0.004. As a texture it cost
21.3 MiB on the graphics card for every model that carried it.

| picture, wall and wall ruin | what it holds | verdict |
|---|---|---|
| metal-roughness | green 203, blue 1 on all 4,194,304 texels (standard deviation 0) | flat: dropped |
| normal map | tilt from flat: mean 11.8 deg, median 5.8, 28.1% of texels over 15 deg | real: kept |

The normal maps of the other eight types are real too (mean tilt 10.1 to 23.6 deg, 23.8% to 59.7% of texels over 15 deg).

`loadBuildingMeshTemplate` calls `dropFlatMetalRoughness` after the build: a picture named on `FLAT_METAL_ROUGHNESS` (by its
bytes) is replaced by `roughness *= green/255` and `metalness *= blue/255`, the two slots are emptied and the picture is
closed, never decoded further and never uploaded. It runs for standing buildings and ruins alike, so the standing buildings'
material loses its two map lookups (a different shader program, the same numbers). A SCAR keeps the same roughness too: with
the picture the file's factor was 1, so `scarredMaterial`'s lerp of the factor toward 1 did nothing; the drop marks the
material (`ROUGHNESS_WAS_PICTURE_KEY`) and the lerp skips it, or a damaged three-map building would draw rougher (0.842 at
band 5, 0.903 at band 1) than it did. `tools/src/building_textures.test.ts`
decodes every shipped metal-roughness picture and pins the list both ways. **The proper cure is to stop exporting the
picture** (the vehicles' pipeline already drops theirs); that re-encodes 18 files and is an art-pipeline change, left as a
follow-up. Until then the hot path still decodes the flat JPEG once at load before dropping it.

### Measuring an upload in parts, before building it

`tools/src/perf/tiled-upload-probe.ts` (with its page, `tiled-upload-probe.html`) measures what one 2048 base colour costs to
put on the graphics card whole, as three does it, and in parts: 4, 16 or 64 tiles a frame apart, the mipmap pass on a frame
of its own, the levels uploaded in place of `generateMipmap`, and a 1024 picture. Raw WebGL2 on a bare canvas, one step a
frame, each frame ended by a 1-pixel `readPixels`; `--base=0,12` repeats it under a synthetic load. It refuses a run in which
a scheme does not end with the whole upload's texture (`--break=skip` is that check's falsification). It is not the game, and
a SwiftShader reading says nothing about a graphics card: it runs on Metal on RL Old Mac. Option 2 of GH-3146 is built only if
its worst step, added to the game's frame, stays under 33 ms at p95. One thing the software run already shows: the scheme
that uploads its own levels ends with lower levels up to 10 of 255 off the `generateMipmap` ones, so it would move stored
pictures.

**The reading (RL Old Mac, ANGLE Metal, Apple M3 Pro, 24 Dec 2026, at ed47914fb; no scheme refused).** Worst step at p95, in
milliseconds on top of an idle frame, with no load and under the 12 ms load:

| scheme | no load | 12 ms load |
|---|---|---|
| whole, as three does it | 25.7 | 27.4 |
| whole at 1024 | 6.4 | 6.5 |
| upload, mipmaps and first draw on three frames | 24.8 | 24.2 |
| 4 tiles of 1024 | 7.5 | 7.5 |
| **16 tiles of 512** | **3.2** | **2.7** |
| 64 tiles of 256 | 2.4 | 1.4 |
| 16 tiles from 16 bitmaps | 3.3 | 2.5 |
| 16 tiles, levels uploaded | 3.7 | 2.6 |

What it says: the cost is all in the upload (the mipmap pass and the first draw are about 0, so splitting those off buys
nothing), and it is the sRGB conversion (the same picture as linear RGBA8 costs about 4 ms whole). The page reads a little
cheaper than the game (24 to 27 ms against GH-3100's 28 to 30 for `house_wreck`), so leave margin. The 12 ms column from "16
tiles of 512" on comes from short runs: the GPU lowered its clock in the long one (GH-3155). A tile stays under 33 ms while the
game's own frame is under about 30.

### The upload in parts, as built (option 2)

`units/tiled-upload.ts` (`TiledUploads`) puts a decoded picture on the graphics card in 17 steps, one a frame: the allocation,
then 16 tiles of 512 (`UPLOAD_TILE_SIZE`), with the mipmap pass and the loader's after-upload hook (which closes the bitmap) on
the last tile. It does it through three's own calls, so three's state stays true:

- **the allocation** is `renderer.initTexture(texture)` with `texture.source.dataReady = false`: three calls `texStorage2D`
  for every level and skips the data. The texture's `onUpdate` hook is set aside first, or the bitmap would be closed here;
- **a tile** is `renderer.copyTextureToTexture(src, texture, region, at)`, where `src` is a SECOND `THREE.Texture` over the
  same bitmap that three has never uploaded. That choice is load-bearing: three copies from a texture it knows by a
  framebuffer blit, and from one it does not by `texSubImage2D` with the unpack offsets, which is the call the probe timed;
- three runs `generateMipmap` after EVERY copy into a texture that wants mipmaps, so `generateMipmaps` is false around every
  tile but the last.

The texture object never changes, so materials, the shared pool and clones keep what they hold. Refused, and left to three
whole: a picture of one tile or less, flipped rows (`flipY`), data, compressed and render-target textures.

**The renderer's side** (`ThreeRenderer.ts`): `warmWreck` queues a wreck type's pictures when their decode lands
(`queueWreckUpload`) and lists the type in `uploadingWreckTypes`; `frame()` takes ONE step (`stepTiledUploads`) just before
`updateBuildingMeshes`; a dead building of a listed type keeps its STANDING clone under the collapse cloud, exactly as for a
type still cold, and the dead building with the least of its cloud left is served first. Nothing draws a queued texture: one
drawn half-way shows its missing tiles black. The bounds:

- a dead building waits no longer than its cloud lasts (`wreckHoldLeftMs`, 2,400 ms from the death). Past that the rest goes
  up in that frame (`rushWreckUploads`): one stall in place of a building standing in clear air. Not when nothing of the
  building is standing any more (its hold ran out while the ruin's FILE was still loading): then nothing is in clear air and
  the upload keeps its one step a frame. At one step a frame a ruin needs 17 frames, about 0.3 s at 60 fps and 0.6 s at 30,
  so this is for a queue several types deep (see below);
- a lost graphics context gives every picture back to three (`dropTiledUploads`, from the step and from the restore): a
  started one is marked for a whole upload, with its bitmap still open;
- `wrecksReady()` (the capture precondition) empties the queue in the call: a started picture is finished, an unstarted one
  is three's to upload whole. A capture never waits on frames, and the stored pictures are of the same texture either way;
- a node boot (`glRenderer === null`) queues nothing and uploads as before. **That is a written limit, not a fix**: the
  stall is still there under `&gpu=`.

Only the five ruins with their own base colour (apartment, clinic, hall, house, warehouse) queue: the other eleven draw with
their standing building's textures and have nothing cold. (That sharing needs the pictures' names, which need SubtleCrypto:
on a page that is not a secure context nothing is shared and every textured ruin queues its own pictures. It works; it is
only more to upload.) The decode starts at the type's first hit, so in play the 17 frames are over long before the building
falls. `renderer.tiledUploadStats()` reads back what happened: queued now, pictures ever, frames that took a step, pictures
made whole in tiles, and types whose queue was emptied in a hurry.

**Several large buildings at once** (`ThreeRenderer.tiled-upload.test.ts`, the frame loop driven by hand): each stays standing
in its dust until its turn, and the ruins appear 17 frames apart. Three killed in the same frame at 60 frames a second are
ruins at frames 17, 34 and 51, all inside their clouds, with nothing hurried. The case that runs out is all five own-bake
types killed outright in the same frame at 25 frames a second: 2,400 ms is 60 frames, three are whole by then, the fourth
gets its last 8 tiles in frame 60 and the fifth, never started, is uploaded whole by three in the frame that draws it, as
before this change. A building that was HIT before it fell has its picture up already and waits for nothing.

**Graphics memory moves earlier.** A type's ruin picture now goes to the graphics card at the type's first hit, not at its
first fall: 21.3 MiB each, 107 MiB if all five types are hit and none falls, in exchange for the decoded bitmap (16 MiB of
page memory each), which is closed. Not read with `pnpm perf:memory`.

`tools/src/perf/tiled-upload-probe.ts --three` (page `tiled-upload-three.html`) runs the SHIPPED module against the real three
renderer: it compares a tiled texture with a whole one at levels 0, 1, 2, 4, 8 and 11, and refuses a run where they differ,
where a level read nothing, or where the hook did not run exactly once. Run on SwiftShader here (24 Dec 2026, three r186,
`house_wreck.glb`): every level matched with a difference of 0, and `--three --break=skip` (every tile cut from the picture's
corner) was refused at level 0, off by 109 of 255. Its timings on SwiftShader say nothing; on a graphics card the run line is
`cd tools && npx tsx src/perf/tiled-upload-probe.ts <out dir> --gpu=metal --port=5192 --reps=30 --three`. One thing only that
run can settle: the allocation step also runs three's mipmap pass over the empty storage, which the raw page's schemes did
not do in that step.

**Not measured: the game.** No frame time of a falling house with the queue on has been read on a graphics card, and the
acceptance run of GH-3146 (no frame over 33 ms from a ruin's texture, in GH-3100's conditions) is still owed. A run that
awaits `wrecksReady()` before the building falls does not measure the queue: an unstarted picture is then three's, whole.
Not tested through the instanced path either, which is how `house` draws in the game (the spec's rig stands clones up); by
reading, the hold's `continue` comes before both the clone's and the instance's removal.

Tests: `units/shared-textures.test.ts` (the pool and the guard), `ThreeRenderer.shared-textures.test.ts` (the two loaders),
`tools/src/building_textures.test.ts` (the two lists, from the shipped files, by node's own hash) and
`tools/src/building_textures_shared.test.ts` (the shipped loader and three's own parser on the real files, in node).
**Not measured: a browser.** The memory and the stall figures above are from the files and from GH-3146's own reading.

### The standing house's own picture waits behind its twin (GH-3168, 24 Dec 2026)

RL Old Mac read GH-3146 in play (Metal, Long Crest, 300 units, three runs each, 2f73b9c15 against ed47914fb):

| the frame of | before GH-3146 | after |
|---|---|---|
| a house destroyed outright | 44, 43, 46 ms | 16 to 19 ms |
| a house hit, then destroyed 3 s later | 47, 47, 47 ms | 14 to 18 ms |
| a wall section destroyed | 26 to 29 ms | 26 to 29 ms |

`tiledUploadStats` read queued 0, pictures 1, steps 17, finished 1, rushed 0 in all six house runs (the instanced path, which
answers the "not tested through the instanced path" line above), and 21.3 MiB of graphics memory per type hit.

The same reading found the next stall: the FIRST HIT on a standing house still cost 42 to 45 ms, 27 to 28 of it an upload.
Below `STRUCTURE_LOD1_BELOW_ZOOM` a clean house draws its twin, so the full model's own 2048 picture is decoded and never
sent (GH-2017 left it so: sending it at load cost every mission 22 MiB). The first hit scars the house, a scarred house draws
full art, and three sent the picture whole in that frame.

Now a type with an own-bake twin and an unsent full picture is HELD (`ThreeRenderer.heldFullArt`, `holdFullArt` at load,
`StructureInstances.setFullHeld` for the instanced sets):

- held, the twin draws for every building of the type, at any zoom and in any damage state, and no full set or full clone
  is visible;
- the first thing that would draw the full model (`fullArtWanted`: a living building scarred, holed or cut, or the camera
  past the twin's band) puts the picture into `tiledUploads`; the hold ends in the frame the last tile lands
  (`stepFullArtHolds`, between the zoom and the flush), 17 frames later, and never comes back;
- the hit's flash, dust, debris, decal, light, shake and hit-stop are not the building's art and do not wait. What waits is
  the scar and the hole on the building: 0.28 s at 60 frames a second, under the fireball (0.1 to 0.4 s) and the dust;
- a dead building asks for nothing, and its ruin's picture is served first (the GH-3146 rule), so a house destroyed while
  its standing picture goes up stands its ruin up 17 steps after the death is read;
- **only a live frame waits.** `Renderer.frame(alpha, dtMs, live)`: the app's running loop passes `live` true and nothing
  else does (`packages/app/src/live-frame-wiring.test.ts` holds the three call sites). A paint that is not live (every
  capture tool with a stopped loop: `frame(1, 0)`, the console's `step`, which hands a nominal 16.7 ms, and `paint`; the
  boot frame) lets a wanted type go in that call, and three sends the picture whole as before, so no capture photographs a
  twin where it photographed a full model. No frame time can stand in for the mark: a hit-stop zeroes the clocks of the
  live frames right after a blast, a posed camera hands 0, and `step` hands a real frame's length. `wrecksReady()` and the
  twin's A/B switch off let every hold go too;
- a ruin that draws with a picture its standing type's hold is still sending has the rest sent before it stands (one
  stall, counted in `rushed`). No shipped type with a twin shares: the house's ruin has a picture of its own;
- legacy renderer only; the shanty (sent at load) and the wall (its twin draws with the full material) are never held.

Graphics memory is unchanged in amount: 21.3 MiB, once, with the 16 MiB bitmap closed after the last tile; nothing for a
house destroyed outright or a mission that never asks. It can be taken EARLIER than before: `fullArtWanted` does not ask
whether the house is on screen, so a hit on a house out of view or under fog, or a zoom past 2.0 with every house out of
view, sends the picture, where three sent it only when a full model was first drawn. The worst case of a mission is the
same; a mission where a house is hit and never looked at now pays the 21.3 MiB (and trades the 16 MiB bitmap for it).

**Not measured: the game.** No frame time has been read on a graphics card with the hold on. A run that measures it must be
the app's live frame loop (any paint by hand lets the hold go) and must not await `wrecksReady()` first. The frame the full model
first draws (the 18th) also sends its geometry for the first time, which was part of the hit frame before; unread.

Not tested: the minimap photograph taken in the middle of a hold (it reads the visibility the last frame set).

### An ordered unit's pictures use the same queue (GH-3167 case 2, 24 Dec 2026)

`tiledUploads` has a third user: a unit from the build menu, while it is being built (`setBuildOrders`, `stepOrderedUnits`). The rule for
anyone adding a fourth: whoever first DRAWS a queued picture must finish it first, in that frame (`orderArrived` for units, called where a
unit's first clone is made; `releaseFullArt` for houses), or it draws half-sent. A drawer with no such moment, like the drone swarm's
batch, must stay out of the queue. Numbers and edge cases: `docs/notes/gh3167-vehicle-warmup/README.md`, "Case 2".

Tests: `ThreeRenderer.full-art-hold.test.ts` (the renderer: both draw paths, a clone promoted mid-hold, the
destroyed-while-sending cases, live and not-live paints, hit-stop, capture, lost context), `units/structure-instances.test.ts` (the held sets) and one case in
`ThreeRenderer.shared-textures.test.ts` (the real loader sets the hold).

## sarim_rifles base gear (GH-2690, option A, 20 Dec 2026; reworked after the two reviews of 2e411e6fa)

The body is still the `militia_cell` B3 remesh (3,609 triangles a man, rigid, open claws). The gear is a graft on BYTES, because the
Meshy source is not in the tree: `tools/units/sarim_rifles_gear.py` starts from `git show 13f667ff:art/meshes/sarim_rifles.glb`
(the pre-motion file, `rl_motion.base`), always, so a rebuild is the whole chain and nothing is edited post hoc:

    python3 tools/units/sarim_rifles_gear.py      # needs numpy + Pillow; writes the pre-motion art/meshes/sarim_rifles.glb
    pnpm motion:meshes -- --id=sarim_rifles --base=13f667ff+sarim-gear
    pnpm gait:meshes -- --id=sarim_rifles
    pnpm encode:meshes
    blender -b -P tools/units/save_sarim_rifles_blend.py ; blender -b -P tools/render_unit_portraits.py -- --only=sarim_rifles

- ONE gear mesh: the rifle's `sling` (role `webbing`, 33 triangles a man), bound to the joint the rifle is on in the pre-motion file.
  `MotionTeam.sling` (teams.ts) makes the motion pass rebind it to the weapon bone with the rifle (`apply-hold.ts`, which throws if
  the count is wrong or a `sling` mesh meets a team with no flag) and keep it out of the hand (`handPoint(..., ignoreSling)`; `kit.py`'s
  gloves are `webbing` on the forearm too, so the exclusion is per team). Two gates: `mesh_gait.test.ts` "the sarim_rifles sling rides
  the rifle" (the dominant joint of every `webbing` vertex is `<man>_weapon`) and `mesh_rescue.test.ts` "the rifle sling is not the hand".
- Everything else is PAINT on the body's own 2048 x 1024 atlas, UVs untouched: the Meshy plate carrier recoloured, its whole footprint, to
  the olive ramp at its own luminance (so the MOLLE rows and slots stay), four magazine pockets and two 38 mm harness straps painted on
  it. The importer weighted the back panel and the shoulder pads to the UPPER-ARM bones, so the footprint is by geometry (spine
  triangles in the band, upper-arm triangles by their texel, the neck column only for its pads' orange); the keffiyeh drape is left.
  The sling's one colour is a 16 px block in the atlas's black gutter, found by `find_gutter` (an 8 px margin clear of every island).
- Why no belt, yoke or strap GEOMETRY (the reviews measured them): a belt on the pelvis floated 36 mm off the spine-bound hem at rest
  (55 idle, 74 pinned) with the shirt through it, and the bake has its own belt; a yoke plate on the spine floated 38 mm or sank 26 mm
  into the upper-arm-bound back panel; a strap over the shoulder floated 17.8 mm (bar 15) over the torn neck drape, and trimmed to the
  bar it was patches. Paint cannot float. A thin "strap" or "belt" needs a body whose surface is one bone's.
- The sling rides the rifle, so it takes the rifle's own dip in `fall` and `fallAlt`: the only `BACK_GEAR_UNDER` debt (GH-2658).
- No hip bottle or satchel: a hip item clashed 5 to 32 mm and sat 8 to 141 mm under the ground in `fall`.
- The three height builds are deferred: `crew_builds.check_team` refuses the plan's table (every man is under its 5% rule).

Mask ownership (GH-2690 round 3): the carrier recolour only writes texels the carrier owns. `paint_body` builds an `others` mask from every triangle of every body mesh that is not a carrier triangle (corner texels included, since the importer's 72-triangle joint balls, the fists and elbows, pin their uvs to one texel) and restores them from the bake; `joint_ball_triangles` drops those balls from the carrier sets (two shoulder balls are spine-bound). A post-condition raises if any owned-elsewhere texel moved. The orange tips at the shoulders are keffiyeh-drape texels (hiding the keffiyeh mesh removes them), untouched.

## Combat Engineers' firing-cable reel, apron, plate bag and forward fall (GH-2694, 20 Dec 2026, 0 credits)

Numbers: `docs/superpowers/specs/2026-12-17-engineer-reel-apron-bag-numbers.md` (the lead's ruling of 20 Dec: Plan B, a graft on the shipped model,
G1 forward fall, no Meshy). The Meshy source is gone, so the source is the importer's own scene, `art/src/units/demo_squad.blend`, which this change
SAVES with its edits (never a GLB without its `.blend`). The chain, each step on the file the last wrote:

    blender -b art/src/units/demo_squad.blend --python tools/units/demo_squad_reel.py -- art/meshes/demo_squad.glb --save   # G1 clips, the reel, rl_hands/rl_skinned stamped on the scene
    pnpm motion:meshes -- --id=demo_squad --base=demo_squad.blend+reel
    pnpm gait:meshes -- --id=demo_squad
    blender -b -P tools/units/export_infantry_kit.py -- --team demo_squad ; pnpm kit:meshes -- --teams ; pnpm encode:meshes
    blender -b -P tools/render_unit_portraits.py -- --only=demo_squad

- **Reel.** `kit.cable_spool` (`metal`, 40 triangles, a 0.52 m octagon on edge) is replaced by a `webbing` mesh of 284 triangles: a CTS 100/200 m reel
  at 1.00x (flange 0.300, 3 mm flanges 0.125 apart, drum 0.130, cable to 0.270, a U frame 0.175 deep of 20 mm square tubes with the handle over the top,
  two 25 mm straps over the yoke), worn FLAT (axis fore-aft), rigid weight 1 on `demo_a_spine` (the lead's ruling of 20 Dec: it first hung on
  demo_b's pelvis), centre 1.26 m up and 0.200 m across (disc y 1.11-1.41, z 0.05-0.35, all on the carrier), tilted 7.5 degrees top-back, nearest points 11 mm (carrier, radio
  pouch), 12 (arm, `fall`), 48 (yoke); the straps run from the handle forward over the yoke to its top front. demo_a's plate bag has no drag handle (`Team.reel_figure`): the reel hangs over it. Every face is pinned to one of the team's five texels (olive.2 flanges, olive.3 rims and straps, shadow.0 cable (one dark tone, 21 Dec),
  shadow.0 frame): no texture, no new material, draw calls unchanged. `inf_kit_parts.TEAMS["demo_squad"].prims`/`bank_prims`
  say `webbing` (not `metal`), so the kit's fit and census see it as body.
- **Forward fall (G1).** `mocap.CAPTURED["demo_squad"]["death_from"] = {"fall": "fallAlt"}`: `fall` and `wreck` are the Yahalom engineer capture's forward fall
  (`mocap.build_deaths`). The back gear then lies ABOVE the ground (reel +189 / +403 mm in `fall` / `wreck`, radio pack +242 / +507; the Opus review reads the reel +197 / +403); what is left under is the plate bag's
  front edge in `fall` alone (-7.9 / -8.7) and the CARBINE: `WEAPON_UNDER` rows re-pinned, the sheet's D7. The corpse does NOT lie on it: in `wreck` the carbine stands muzzle-down beside the head,
  32.9° / 34.5° from horizontal (demo_a / demo_b), its top 360 / 368 mm above the ground, 0.53 m (horizontally) from the spine joint and 0.68-0.69 m from the pelvis (measured 22 Dec 2026, GH-2883).
- **Apron and bag.** `tools/units/inf_kit_demo_detail.py` adds real geometry to the fitted v7 shells of the ONE team whose row sets `break_up`; the shared
  v7 parts are untouched. Rays onto the shell give every surface point. Apron: shield cut (0.24 to 0.13 wide) by moving each vertex ALONG the shell to its
  narrower lateral coordinate (a plain lateral scale slid the wings into the thigh: demo_a kneelIn `groin_thigh` 92 against the ceiling 84), 15 mm binding
  3 mm proud, a 0.20 x 0.035 flap with a fold groove, 2 x 3 slots, two tie loops (406 triangles, `DEMO_PART_TRIS` groin 440). Bag: a 15 mm binding up the
  sides and along the hem (an OPEN U, `BAG_SIDE_RUN` 0.14 m under the collar: the sheet's closed ring put 4-8 forearm and upper-arm edges over demo_a's pierce
  ceilings, so its top run and upper sides are dropped), a 0.11 m lower flap 15 mm proud with a 10 mm lip, three PALS rows (34 mm pitch, 9 mm gaps: the
  0.345 m bag has no room for real PALS gaps), a loop panel, a back drag handle. Rule the pierce ratchet taught: a part added on a shell must not add pierce
  edges, and the cause is rarely the thick part: bisect by switching features off, never by thinning them.
- **Not fixed, measured.** The reel is rigid on `demo_a_spine`, as is the carrier it hangs over, so its gap to the back does NOT change with the lean (on a dead man it does since GH-1572):
  the carrier is 42 mm off the front face at the centre (11 mm at the nearest point) in every clip, and the body-only gap is a near-constant 151-159 mm
  in the Opus review's reading (124-156 in mine, a cell median). (The first build, on demo_b's pelvis, did hang plumb and open from 72 mm to 343.)
- **The corpse hover, named, not fixed.** In the forward fall (`fall`, and `wreck` after it) the pelvis lands at 1.67 s, then rises and rests there: in `wreck` the
  pelvis joint is 286 / 311 mm above the ground (demo_a / demo_b) and the torso's underside (body vertices on the pelvis, spine and hips) 148 / 156 mm. NOTHING holds
  him up: the kit under the torso (carrier, groin, battle belt, pouches) sits between it and the ground, and everything but the carbine and the boots stays at least
  72 / 80 mm up (the lowest is the left hand). The only things at or under the ground are the left boot's toe (0 mm) and the carbine, which stands beside the head,
  0.53 m from the spine joint, not under him (measured 22 Dec 2026, GH-2883; the earlier text here said he was "propped on his toes and on the carbine"). The hover
  is the capture's pose. The carbine's depths (`WEAPON_UNDER`: foregrip -75 / -67, suppressor -158 / -147, weapon -67 / -78 mm) are its own muzzle-down stance.
  The Yahalom corpse does the same, so it is the capture, not this team's graft.
- **Re-pinned on the lead's ruling of 20 Dec (GH-1573, not the new parts):** `mesh_hand_holds` demo_b firing floor 0.14 to 0.12 (reads 0.1250; the
  instrument counts weapon surface within 8 mm of the palm and at his own sculpted grip there is little: the old 0.15 was a fist 21 mm off his grip);
  pierce demo_b kneelIn upperarm 74 to 76 and kneelOut forearm 33 to 34.

## Yahalom Engineers die forward only (GH-2800, 21 Dec 2026, 0 credits; part of GH-1572, risk R6)

`yahalom_squad`'s `fall` is the engineer capture's forward fall and `wreck` its last frame (`mocap.CAPTURED["yahalom_squad"]`: `death_from={"fall": "fallAlt"}`, `drop_alt=True`, which
`build_deaths` honours by building no `fallAlt`/`wreckAlt` pair). With no `wreckAlt` in the file, `pickDeathClips` names `fall`/`wreck` for every entity: no runtime change, no other
team's bytes or pick moves. The chain, on the saved scene (`art/src/units/yahalom_squad.blend` now carries the forward clips and the importer's `rl_hands`/`rl_gear`/`rl_skinned`):

    RL_BLEND_SOURCE_ROOT=$PWD blender -b art/src/units/yahalom_squad.blend --python tools/units/yahalom_forward_fall.py -- art/meshes/yahalom_squad.glb --shipped <the old art GLB> --save
    pnpm motion:meshes -- --id=yahalom_squad --base="working tree"      # with the Nov-18 tooling, see below
    pnpm gait:meshes -- --id=yahalom_squad
    blender -b -P tools/units/export_infantry_kit.py -- --team yahalom_squad ; pnpm kit:meshes -- --teams ; pnpm encode:meshes
    PATH=<venv>:$PATH blender -b -P tools/render_unit_portraits.py -- --only=yahalom_squad     # needs PIL

`yahalom_squad` is not in `ELBOW_FIGURES`. **The motion and gait passes were run on the Nov-18 tooling** (`git show 1a1852fa8:` of `motion-pass.ts`, `gait-pass.ts` and `motion/{apply-hold,hands,hold,kneel,teams}.ts`,
swapped in for the two runs and put back), so every living clip and `down` is byte-identical to what shipped (the 12 clips compared accessor by accessor: only `fall` and `wreck` differ). Re-running
the CURRENT motion pass on yahalom would also bring yah_b to his own sculpted grip (GH-1573, the `PENDING_REBUILD` row, which therefore stays) and move his arms in every living clip: it read
13 pierce rows over their ceilings (`test_inf_kit_pierce.py`: yah_b upper/forearm/hand, up to +20 edges), his support fist 0.1022 against floors of 0.12 / 0.12 / 0.11 and 2 gear samples in `move`
(`launcher_clearance.test.ts`, ruled 0). Those are the lead's to rule with the GH-1573 rebuild of yahalom; GH-2800 does not take them. Pre-kit encode 1,529,300 B, with the kit 1,606,140 B (the same +76,840 B as before).
Back gear: only the carrier's FRONT plate is under the ground, mid-fall (-8.1 / -7.3 mm); the rifle and
suppressor still dip, -6.5 (lpvo) to -186 mm (suppressor), in `fall` and `wreck`. The carbine is NOT under the body: on the corpse it stands muzzle-down about 0.4 m to the side of the head, 33-35° from horizontal, its top 366 / 348 mm above the ground (yah_a / yah_b) (measured 22 Dec 2026 for GH-2883, the same way as the Rifle Squad's below). Against the old backward fall the weapon sits 10-39 mm DEEPER, on the corpse too (suppressor -152.6/-154.7 -> -163.1/-186.1, weapon_light -13/-19 -> -40/-58); only the buried part is hidden, by the ground. The GH-2694 pelvis hover now comes with every Yahalom death, not half: in `wreck` the pelvis joint rests 306 / 287 mm up (yah_a / yah_b), the torso's underside 155 / 148 mm, and nothing holds it there: the kit under the torso stays at least 78 / 71 mm up, and the only things at or under the ground are the left boot's toe and the carbine beside the head, 0.53 m from the spine joint (measured 22 Dec 2026). The hover is the capture's pose, not a prop on the carbine. Both teams that die forward (yahalom_squad, demo_squad) share one capture, so every corpse of either matches; a second forward capture is the way to restore variety. inf_squad's radio-kit burials (GH-2658) are the next follow-up.

## Militia Cell base gear (GH-2799, 21 Dec 2026, Route B, 0 Meshy credits)

Same method as the Sarim Rifles gear above, on `militia_cell`'s own binding:

    python3 tools/units/militia_cell_gear.py      # numpy + Pillow; writes the pre-motion art/meshes/militia_cell.glb from `git show 13f667ff:`
    pnpm motion:meshes -- --id=militia_cell --base=13f667ff+militia-gear
    pnpm gait:meshes -- --id=militia_cell
    pnpm encode:meshes
    blender -b -P tools/units/save_militia_cell_blend.py ; blender -b -P tools/render_unit_portraits.py -- --only=militia_cell

- The carrier is recoloured to `ramps.dust[5]` (#806032, faded dust-brown) at its own luminance, with the sibling's painted rig, as coded: four magazine pockets (flaps, stitching, a gunmetal[3] toggle) and two 38 mm shoulder harness straps, front and back (no pouch pair, no cross-strap); the sling
  is `ramps.dust[5]` too. `dust[4]` (#96703C) was tried first and failed `mesh_fragments.test.ts` G2 (5-triangle pieces on `mil0_spine`, Lab 56/10/38, 6.7 from the KDF claw literal
  (54, 16, 40)): the carrier tone must stay more than 10 deltaE from the claw literals.
- The militia's CORPSE (`death_root`, 554 triangles a man) samples 75,643 texels of the carrier's footprint (the sibling's file shares 0 such texels with a corpse). Those texels
  are not another part's, so the ownership mask treats them by a looser texel test (`CARRIER_CORPSE_SAT`, `CARRIER_CORPSE_DARK`) instead of excluding them (excluding them left 40% of the
  living carrier unpainted) or forcing them (the dead man's non-carrier texels would move). The post-condition now covers `others | keep_corpse`.
- **The "33 triangles a man" in the GH-2690 notes is a log artefact** (`nt // 9`). A sling is 100 triangles a man (sarim_rifles 300 for 3 men, militia_cell 200 for 2; 200 vertices a man).
- `wreck` scale-hides the rifle with the living men, so the sling reads nothing there: `BACK_GEAR['militia_cell.glb'].undrawnIn = ['wreck']`. `down` keeps the dropped rifle and the sling at or above the ground. No debt line.
- The gear script's guards (GH-2799 review): it LOGS the texels its clamp undid (7,945, the grown edge of a painted triangle) and fails above `SPILL_CEILING` 8,200, because the clamp
  itself hides a paint that spills onto a fist; and its post-condition compares the finished atlas with the bake after the last write (pin blocks, which deliberately take a pinned
  texel's own colour, are skipped).

## The Rifle Squad dies forward only (GH-2883, 21 Dec 2026, 0 credits; part of GH-1572, risk R6)

`inf_squad`'s `fall` is the Sarim capture's forward `fallAlt` and `wreck` its last frame (the lead's ruling A of the three options: the sarim capture, three separate
performances f0/f1/f2, against the engineer capture, whose two figures would have given f2 a copy of f0). The three are separate in the FALL only: all three
figures end in the same corpse pose (the pelvis, spine, head and thigh quaternions are equal at the last frame), so the three `wreck` bodies lie alike, as
`sarim_rifles`' `fallAlt` and the old backward fall did. `mocap.CAPTURED["inf_squad"]`: `clips["fallAlt"]=("sarim_rifles", (f0, f1, f2))`,
`death_from={"fall": "fallAlt"}`, `drop_alt=True`: no `fallAlt`/`wreckAlt` in the file, so `pickDeathClips` names `fall`/`wreck` for every entity and no other team's bytes or pick move
(`inf_grenadier` and `mortar_team` have their own rows and are untouched; a sha256 sweep of the other 352 GLBs under `art/meshes` and `assets/meshes` is identical to dev). The chain, on the saved
scene (`art/src/units/inf_squad.blend`, which now carries the forward clips and the stamped `rl_hands`/`rl_skinned`):

    RL_BLEND_SOURCE_ROOT=$PWD blender -b art/src/units/inf_squad.blend --python tools/units/inf_squad_forward_fall.py -- <scratch.glb> --shipped <the old art GLB> --save
    pnpm motion:meshes -- --id=inf_squad --in=<scratch.glb> --out=art/meshes/inf_squad.glb --base="working tree"      # the Nov-18 tooling, see below
    pnpm gait:meshes -- --id=inf_squad
    pnpm kit:meshes -- --teams --id=inf_squad ; pnpm encode:meshes
    blender -b -P tools/render_unit_portraits.py -- --only=inf_squad

- **No hands pass, no elbow pass, no kit re-export.** The file already carries `rl_hands` (base `skinned-import`: the hands pass would refuse it) and `inf_squad` is not in `ELBOW_FIGURES`
  (`elbow-pass.ts`). The shipped kit source `art/parts/inf_kit/inf_squad.glb` grafts without a stale refusal (its `rl_kit_base` hash still matches, the live accessors being byte-identical).
- **The motion and gait passes were run on the Nov-18 tooling** (`git show 1a1852fa8:` of `motion-pass.ts`, `gait-pass.ts` and `motion/*`, swapped in and put back; cmp identical to dev afterwards), as GH-2800
  did. The CURRENT motion pass on this scene moves f1 and f2's arms, hands and weapon in every living clip (the GH-1573 `PENDING_REBUILD` rows, f1 5.76 mm and f2 24.56 mm): left to the lead's GH-1573 rebuild. With the Nov-18
  tooling a control build (no death change) reproduced all 11 clips of the shipped file accessor by accessor, 0 differing; the real build's ACCESSORS differ in `fall` and `wreck` only (`down`, `fire`, `idle`, `kneel`, `kneelIn`, `kneelOut`, `move`, `moveFire`, `pinned`: 0).
  The file is not otherwise byte-identical: the base-colour JPEG was re-encoded on the way through Blender (559,296 -> 559,877 B, an sRGB ICC profile and 72 dpi added), with identical
  decoded pixels (2048 x 2048, max channel delta 0).
- **Back gear: every line clears.** In `fall` and `wreck` the radio pack (+344 / +435 mm), panel (+349 / +450), whips (+266 / +269), pouches (+475 / +569), carriers (+34 to +65) and throat and yoke all read above the ground.
  The 15 `BACK_GEAR_UNDER` lines (fall: whip_long -408.0 ... wreck: f2 pouch -48.4) are deleted, none left, the table is 10 lines.
- **The weapon gets deeper (named, not fixed; GH-1572). It is NOT hidden under the body:** in `wreck`, and at the end of `fall`, each man's rifle stands muzzle-down in the ground beside his head, about 0.41-0.43 m to the side of the line from his pelvis to his head and level with, or just past, the head, 61-69° from horizontal (f0 69.4°, f1 65.0°, f2 61.3°; the long axis of the `weapon` mesh's vertices). Its top is 403 / 388 / 427 mm above the ground (f0 / f1 / f2) and its bottom -402 / -402 / -362 mm (the suppressor's tip -542 / -545 / -493). Only the buried part is hidden, by the ground; above it a standing rifle shows beside each corpse (seen from straight above, 20-28% of its above-ground vertices have any of the man's own geometry over them within 5 cm). Measured 22 Dec 2026 on these bytes with `mesh_gait.ts`'s own `readGlb`/`nodeWorlds`/`skinPoint` (a scratch script, not committed; its `weapon` minima reproduce the `WEAPON_UNDER` lines to 0.1 mm). The depths: Rifle -259..-287 -> -362..-402 mm, suppressor -365..-403 -> -493..-545, foregrip -256..-294, laser_box -233..-282, lpvo -268..-319, weapon_light -289..-335. The red_dot
  is NEW debt only in `wreck`, the body at rest (f0 -35, f1 -39 mm; it was clear on the corpse, +31..+65). In `fall` it IMPROVED, from -146..-162 to -35 / -39, and f2 is now clear
  (+9 mm). 40 `WEAPON_UNDER` lines, up from 39 (92 in the table). The Yahalom and the Engineers made the same kind of trade, but this one is 3-4 times larger: there the weapon went
  10-39 mm deeper, here the rifle goes 100-115 mm deeper and the suppressor 127-142 mm.
- **Variety.** Both teams that die forward on the engineer capture (yahalom_squad, demo_squad) share it; the Rifle Squad now shares the Sarim capture's `fallAlt` with `sarim_rifles`' alternate death. No third forward capture exists in `art/mocap`.
- **The skinned f1 pilot** shows no new tearing: max 14.9 / p99.9 4.0 (the backward fall: 22.0 / 6.8), where each number is a unitless RATIO, an edge's length at the clip's
  last frame over its length at the clip's FIRST frame (not the bind pose), over the three men's `uniform` mesh. It was a scratch measurement (a Blender script, not committed, its output not kept), so treat it as indicative; the footprint table does not move (idle is byte-identical;
  `inf_squad` 0.64) and the garage plate is not re-shot here (the manager's go).
- **The `ragdoll` golden scenario will move.** It stands two `inf_squad` teams (`tools/src/golden-diff/baseline.ts`, the `ragdoll` entry at line 2102), and each ragdoll starts
  from the `fall` clip sampled at 0.20 s (`HANDOFF_MS`, `packages/render/src/three/physics/ragdoll-rig.ts` line 32; the clip is picked at line 229). At 0.20 s the pelvis
  (the pelvis joint to the spine joint) is 41.0 / 39.4 / 36.8° from vertical (f0 / f1 / f2; the clip's first frame is already 33.8°, standing in `idle` 9.0-9.8°), and the
  trunk (pelvis joint to neck joint) 27.3 / 26.3 / 23.1°. It needs a CI bless, with the lead looking at the picture. **That bless approves the ragdoll, not the corpse.**
  The scenario draws only ragdolls (one at physics rest, one 0.2 s into its fall), never the animated `wreck` pose. Ragdolls are live on `medium` (8 at once) and `high`
  (16) since GH-1400 (`RAGDOLL_PRESETS_LIVE = true` in `packages/render/src/three/preset-live.ts`, the lead's ruling of 18 Nov, PR 1566, applied in `ThreeRenderer`'s
  constructor; `quality.ts`'s table still reads 0 on every preset and its comment says so, but the renderer overrides it). On `low`, and for every death past the cap, a
  player sees the animated `fall` and the `wreck` corpse, rifle standing beside the head, and no gated picture shows that.
- **Depths no gate checks (ungated, named for GH-1572).** The below-ground census (`measureLowestVertex`) reads living clips only, and in the death clips only the back
  gear (`BACK_GEAR`, spine-bound parts) and the weapon (`WEAPON_UNDER`) are gated. Read the readers' way (every key and midpoint, kit parts by name, the hand as the
  `uniform` vertices whose dominant joint is `hand_L`), mm, worst over `fall` (time) and on the corpse (`wreck`):
  - `groin` (pelvis): -150.0 (f0, 1.63 s), -93.8 (f1, 1.71 s), -55.3 (f2, 1.79 s); corpse -53.7 (f0), -24.6 (f1), f2 clear (+32).
  - `battle_belt` (pelvis): -88.1 (f0), -62.6 (f1), -20.6 (f2), mid-fall; corpse -7.9 (f0), f1 and f2 clear.
  - NVG (head): `nvg_bino` -36.0 / -39.3 / -18.3 and `nvg_mono` -25.0 / -28.3 / -7.3, worst AT REST (2.2-2.4 s, held into `wreck`), not mid-fall.
  - left hand (`uniform`, `hand_L`): corpse -29.6 (f0), -38.9 (f1), -7.0 (f2).
  - smaller: the body (`uniform`) -14.6 / -15.0 / -5.6 mid-fall, f1's `helmet_cover` -4.5 at rest, the boots -3.3 to -3.4 mid-fall.
- **Reference photos, all PARTIAL (none shows a worn ruck on a man face-down; about 20 pages checked):**
  [prone and crawling under a full combat load](https://www.dvidshub.net/image/8893342/soldiers-conquer-25-meter-high-crawl-combat-gear-during-epfa-al-tanf-garrison) (10th Mountain, 25 m high crawl in body armour, SSG Fred Brown, 12 Feb 2025);
  [low crawl to cover in full combat gear](https://www.dvidshub.net/image/9638850/stay-low-move-fast-reacting-contact) (Best Squad lane, Steven Roussel, 18 Apr 2026);
  [prone on the elbows, high crawl](https://www.dvidshub.net/image/9630640/combat-field-test-trial-run) (Combat Field Test, SGT Aaron Troutman, 31 Mar 2026);
  [high crawl during a ruck march](https://www.dvidshub.net/image/8331679/meddac-b-leader-validation-exercise) (whether the crawler wears the ruck is not stated; Sgt. Emma Roberts, 8 Apr 2024);
  [the pack's form, a radio rucksack with its antenna, worn standing](https://www.dvidshub.net/image/4288395) (Wolfhound direction-finding training, SSG Armando Limon, 2018).

### How the dead rest: the resting gate (GH-3014, part of GH-2961 and GH-1572)

`tools/src/mesh_gait.test.ts` ("how the dead rest") reads, in every `fall`, `fallAlt`, `wreck` and `wreckAlt` clip on disk, the
four things the sink gates above cannot see: the rifle's top at the corpse's rest (limit 200 mm), the rifle's float (limit 20 mm),
the `uniform` mesh's float (limit 30 mm) and what sinks at the groin plate, battle belt, night-vision sets and left hand (limit 0).
Today's faults are debt tables that may only shrink (`WEAPON_TOP_ABOVE` 1 line, `WEAPON_REST_FLOATING` none, `BODY_FLOATING` 1,
`KIT_SINK_UNDER` none; 39, 12, 15 and 37 before GH-2961's first two teams; each a two-sided 1 mm pin). The ragdoll (GH-2960) has its own test; this one reads the baked clips only.
The limits are a carbine's own size, not a photograph: no public photo was found of how a rifle lies beside a fallen soldier.
The fix (GH-2961) deletes the lines; a model change that does not clear a line fails "shrink the line".

### A dead man lets go of his rifle: `pnpm rest:meshes` (GH-2961, 23 Dec 2026, 0 credits)

`tools/src/meshes/death-rest-pass.ts` (the maths in `motion/death-rest.ts`, the posed triangles in `motion/posed-mesh.ts`) runs
after `kit:meshes` and before `encode:meshes`, on the teams in `REST_TEAMS`: `inf_squad`, `sarim_rifles`, `yahalom_squad`, `demo_squad`, `inf_grenadier` and `mortar_team` so far. It writes the
death clips alone: the root's height, the weapon bone's place and turn, and where the table asks the turns of his limbs and the places of his headcloth and of what he wears in front. Everything else in the file is
compared byte for byte before it is written (`restProof`), and a file already through it (`extras.rl_rest`) is refused; re-run it with
`--from=<rev>`. A kitted team without its kit is refused too, because the kit's parts decide what may touch the ground.

- **The man** is raised or lowered so his lowest piece just touches (0.4 mm), on the smoothest curve that never lets a piece under
  (`solveLift`). At rest the Rifle Squad comes up 54 / 40 / 19 mm and Sarim's backward fall down 60 mm. The largest lift is
  150 mm, f0 at 1.6 s, where his groin plate was 150 mm under. Up to 57 mm of air (f2) is left mid-fall: the price of no bounce.
- **The rifle** is held as before until he lets go, then is a body of its own (`tumble`): it falls freely and keeps its spin
  until a corner touches, the ground pushes that corner up (and never pulls), the push tips it over, and friction takes its speed
  along the ground, most of it in the slap that ends the tip. It stops on the facet its own weight settles it on. What is given
  and not simulated: it turns the shortest way to how it will lie, and nothing bounces. The release and the lie are searched for
  the cheapest pair (a jolt as he lets go, a lie far from his hand or near another man's, the open side of a cut sculpt showing,
  a lie that copies the man before).
  The first build turned it at an even rate and made its height follow the ground: the physics review read 4.6 to 9.0 g downward
  and 0.14 to 0.21 m of slide once flat. Now no more than its weight ever pulls it, and it slides 4 mm at most.
- **An approved lie is data** (`RestTeam.approved`): the lead approved how these nine lie, so only the release and the way down
  are searched, and `mesh_death_rest.test.ts` holds three points of each rifle to 0.5 mm. Still open: as he lets go the spin still
  jumps from the hand's to the turn's own axis (100 to 910 degrees a second, f1 the most).
- **His legs, and on his back his head, lie down with him** (`RestTeam.laid`, `motion/dead-limbs.ts`). The lift is one number for the whole man, so he touched
  with his trunk while his boots hung 50 to 90 mm up, which the lead saw at once from the side. Each thigh is turned at the hip, in
  the plane the leg hangs in, until the first of the leg touches: 3.4 to 8.4 degrees on the Rifle Squad until it was laid down whole (below), 4.6 and 8.5 on Sarim's `fall`, whose head tips
  back 16 degrees at the neck. Knees and ankles keep their
  bend, nothing above the hips moves, and the turn comes in on the widest even curve that keeps every leg vertex over the ground.
- **A man on his face is laid down whole** (`RestTeam.prone`, `motion/dead-prone.ts`; Sarim's `fallAlt`). The bought fall folds his
  left arm under him and below the floor, so the lift held all of him 142 mm (chest) to 238 mm (a thigh) up on that arm. Before
  the lift is asked, his trunk is turned 11 degrees onto the face its weight settles it on, and each part outwards from it goes
  straight up or down at its own joint until it touches. The outline from above is kept: no joint moves more than 40 mm along the
  ground. His right arm falls last (0.35 s after his head), because laid down at once it swept through the rifle. Three rifles
  had to make room for an arm that now reaches the ground: 85, 35 and 120 mm from where the lead approved them. **Commit
  "the Sarim man face down" holds all of it; the lead decides it from a picture, and it comes out alone (revert, rebuild, encode).**
- **The Rifle Squad lies down whole too** (`RIFLE_PRONE`). With its boots down it still did a push-up: chest 115 to 142 mm up, hips
  135 to 163, on his helmet, one hand and his boots. Hips and chest are each turned square to the ground, he gives at the waist (25 to 28
  degrees) until both touch, his face turns to the side, and the rest goes down from the trunk outwards as above. No joint moves
  more than 95 mm along the ground but the hand he flung out (153 to 177), which hung 190 to 214 mm up and now lies. The
  rifles stay where the lead put them, to 0.5 mm. `fromS` on the third keeps him from letting go with the rifle over his head: the
  smoothest moment was one, and it flew 1.6 m. **Commit "the Rifle Squad lies flat" holds all of it; the lead decides it from a
  picture, and it comes out alone (revert, rebuild, encode).**
- **Nobody comes to rest inside another man** (`goesOn`, 23 Dec 2026). The rear man's head lay in the front man's shin and boot, on
  dev too (`f0` in `f1`, `sar0` in `sar1`). The front man now goes on 0.28 m (`f1`) and 0.29 m (`sar1`) while he pitches forward, his
  rifle with him: just enough to clear every part of the other man, kit and rifle, with 14 mm (`f1`) and 18 mm (`sar1`) to
  spare along the way he went. Of the spots that clear, `sar1`'s is one where his muzzle does not point at `sar0`'s hand. The falls were baked with the hips held over one spot, so this also takes 0.2 m off the way his
  planted boot dragged back. Mid-fall the two still graze with their legs in the air (24 and 27 triangles at worst, 330 and 120
  before): the test names both numbers. The Rifle Squad would need 0.40 m to clear that too; no way up to 0.40 m clears the Sarim men.
- **What he wears in front gives way under him** (`RestTeam.fronts`, `motion/worn-front.ts`). What held him up was mostly nothing
  one could see: the kit's groin plate, 170 mm further out than his hips, hidden on a squad without the kit and yet in the lift,
  because all kits share one clip. Kit that stands out further than his body at the same height has bones of its
  own, and the ground presses it straight into him (vest 0 to 23 mm, belt and plate 154 to 230). Two traps. The uniform's weights are soft: only the bone is swapped, since a rigid rebind moved a living man
  28 mm in `fire`. And a leaf 0.35 m long is a thing on a strap to the ragdoll (`LIMB_LEAF_M`): a vest in one piece would have
  dropped off him, at some armour tiers and not at others, so there are five short bones a man and `ragdoll-rig.test.ts` counts
  the bodies in all 64 kits. His ragdoll's trunk is 23 to 26 mm a side shorter for it; no other body changed, and 192 deaths settle as before.
- **A headcloth hangs** (`RestTeam.cloth`, `motion/headcloth.ts`). kit.py's scarf was one stiff sheet on the head bone, and a head
  thrown back swung its hem 63 degrees (`fall`) and 80 (`fallAlt`) out from hanging, like a board. What hangs below the head joint
  (146 vertices a man; whole sheets only, so the wrap round the crown stays) has its own bone, `<man>_cloth`; binding stays rigid,
  one vertex to one bone, and the faces between brow and chin stretch as a boot's do at the ankle. It hangs on the NECK, never the
  head: a head with a bone child is a ragdoll body. Living clips copy the head's keys, so nothing moves in them (proved by position,
  `clothFaults`). In a fall it is a critically damped weight on a string that cannot enter his chest, the ground or a lying rifle.
  Two traps: over ground that rises under it, free swings on both sides of a bump threw it across at 4,700 to 8,600 degrees a second
  until it was drawn back in time; and its ragdoll head is one capsule now (it was two), which settled the same or lower (192 deaths,
  highest body point 587 mm from 887).
- **The two times that bound the release.** Nothing before 0.3 s moves, because a ragdoll starts from this clip at 0.20 s. And he
  lets go before the held rifle would be buried.
- **The Rifle Squad lets go late, as his arm comes down** (1.44 / 1.52 / 1.63 s of 2.38), and the rifle lies 0.45 to 0.52 m
  from there, still at 1.57 / 1.65 / 2.02 s. The first cut let go at 0.85 s, at the top of the arm's swing: with its upward
  4.6 m/s cut to nothing, the rifle hung at head height and drifted 1.1 m, and it read as a throw.
- **What a dropped rifle crosses.** It is excused 0.1 s to leave the trunk and legs and 0.2 s to leave the hands and forearms it
  was drawn inside; after that it crosses no triangle of any man, at every key and midpoint.

- **The Yahalom Engineers** (GH-1572). Both let go (1.48 and 1.58 s) and the rifles lie at 33 and 82 mm from their hands. The two lay
  through each other worse than anybody (507 triangles at rest, 561 on the way, both none now): one alone would have to go 0.47 m, so both go on 0.15 m
  the way they fall and part to the sides, 0.39 m (`yah_a`) and 0.33 m (`yah_b`) in all. A charge set only in `work` is shrunk to nothing in the fall
  and is a point in the air: it held `yah_b` 91 mm up until the lift stopped asking for what nobody can see.
  They lie flat as the Rifle Squad does (`ENGINEER_PRONE`: the ankle may turn 55 degrees, and the right elbow comes down over 80 mm, because
  their sleeves are thicker): chest 148 to 155 mm up before and 6 to 7 now, hips 184 to 202 and 16. The kit's vest and belt give way on four
  bones a man (`KIT_FRONTS`), 14 to 22 mm and 68 to 84. A helmet without the kit's goggles is 34 to 43 mm up (the Rifle Squad's 24 at most): his head
  rests on them, and one clip serves every kit.
- **The Combat Engineers** (GH-1572): the same pose and the same numbers within 5 mm (a bare helmet 34 and 46 mm up). They let go at 1.50
  and 1.58 s and the rifles lie at 40 and 136 mm from their hands. `demo_b`'s rifle stood through `demo_a`
  (59 triangles), they fell through each other (190) and flat they would lie so too (90): `demo_a` goes 0.18 m aside, and all are none. One commit, not two: in the old pose no place for `demo_b`'s rifle was both quiet and clear of `demo_a`.
- **The Combat Engineer's cable reel settles onto his back** (GH-1572, `motion/worn-back.ts`; `REST_TEAMS.demo_squad.wornBack`). Alive it is worn where the lead put it on
  20 Dec, on demo_a's upper back, 11 mm off the thickest kit at the nearest point and 33 mm off the bare man (median 41 and 93): room for every vest. On a dead man that
  room was air. It has a bone of its own (`demo_a_reel`, a leaf of his spine no living clip keys), and as he lands it slides 0.31 m down his
  back and 0.11 m in, in half a second, into the hollow of his waist, leant against the vest (20 degrees): 0.13 m lower. One death clip serves every kit, so
  the vest decides where it stops: under the full kit it touches, with no vest on it could go 21 mm lower (54 where he wears it alive, 17 under the kit). Its two straps go with it, their ends hidden in his back.
  Nothing else in the file's pictures moves. LOOK at such a fit: a first place read 1 to 8 mm of air and hung there on its frame alone, the drum in the air.
  In the ragdoll a thing this long on the trunk is a body of its own on a rope (`LIMB_LEAF_M`), and so is the reel now. Stiff, it propped him up: over 48
  deaths his spine joint lay 0.46 m over the ground in 15; now 0.23 m, and the reel is 0.08 m into the ground at most, from 0.13.
- **The Grenadiers** (GH-1572) fall on their backs, legs and head held up (boots 139 to 218 mm, heads 101 to 118, weapons 185 to 286 under
  the ground). They let go at 1.02, 1.17 and 1.37 s, and launchers and carbine lie 84 to 139 mm from their hands. `SUPINE`: each leg comes down whole
  at the hip, both arms, and the head. The plate on the back is a hump and one waist joint cannot put seat and head down together: a degree back at
  the waist lifts the seat 4 mm and lowers the head 6. His head was already 23 degrees back against his chest, so the neck gives 35 more and no
  further, and the waist at most 12: the seat is 23 to 48 mm up (it was 4 to 13) and the stout man's head 38, the others' down. Settling the bent
  trunk again put his feet in the air; tipping the hips moves the seat by nothing. `gre0`, whose boot lay in `gre1`'s helmet, goes 0.14 m aside
  (at 0.10 they still touched on the way), from 0.3 to 1 s of the fall, so that he is not carried there in one frame. Not touched: the vest is open at the sides, on the living man too.
- **The Mortar Team** (GH-1572) falls on its backs too (`SUPINE_HANDS`: hands with bones of their own), three men with 1.8 m of outstretched arms round a
  tube that stays standing. They lay through each other (387 and 214 triangles, and through a carbine), and went through the mortar until 2.1 s; heads 186 to 217 mm up, boots 203 to 216, carbines 256 to
  286 under. Now heads, hands and boots are down, and from 0.3 s to the end no man
  goes through another (before that they stand that close, as shipped), nor through the mortar from 1 s. That takes 0.37, 0.67 and 0.61 m (`mtr_crew0`, `mtr_crew1`,
  `mtr_no3`), the most of any team; with 3 cm less each touches somebody or the mortar again. **How fast he goes there is asked too** (`goesOnS`, the way spread over 0.3 to
  1.3 s; under 1 m/s). The usual window is a share of the head's drop, and a man who falls on his back drops his head in 0.06 s: two of them were carried 0.6 m at 10 m/s,
  and every check read only where they ended. Carbines still pass through another man on the way down, as shipped (233 triangles; now 31 at most, `mtr_crew0`'s through `mtr_no3`'s forearm, 1.51 to 1.56 s).
  What they lie over is a pack, thicker than the Grenadiers' plate, and it stays on (the lead, 23 Dec 2026). Stiff at the waist each was a bridge from pack to boots
  (seat 83 to 92 mm up, left thigh 120 to 138). So the waist bends back over the pack and the weight of the hips rocks him 4 degrees over it (`hangs`): seat 57 to 72
  (shipped 45 to 57), left thigh 61 to 79 (64 to 72), right 16 to 25 (91 to 101). Rolling him off it brings the seat down 15 mm at best and lifts an arm and a leg.
  **When to let go** is the team's own (`letsGoS`, 1.48, 1.40 and 1.71 s). This arm swings the carbine at 6 to 9 m/s all through the usual window, and a hand that
  opened there threw it (jolts of 3 to 5 m/s; now 0.4 to 0.6). Just after the hand has hit the ground the carbine is slow and a few centimetres up (25 to 70 mm; 22 to 33 before GH-3115): he puts it down.
  Two things had to give for it. Nothing of him is laid flat before he lets go (the carbine hangs on his chest bone and went into the ground
  with it), and until then the carbine in his hand holds him up as his boots do. He bounced 149 to 172 mm off the ground (his own body), 254 to 273 as shipped; with his boots down (GH-3115) his lowest point stays within 15 mm of it.
  For one frame of the impact his fist, as shipped, is 50 to 60 mm off the grip: not touched, and the test asks for the LAST moment in hand.
  **The bag comes off** (`motion/set-down.ts`): `mtr_no3`'s ammunition bag lay 256 mm under the ground (GH-2695). It slips off his back from 0.99 to 1.39 s and lies flat beside him.
  **The scraps** of cloth his sculpt left on the carbine (165 faces, 74 / 15 / 76) are not cut as the Rifle Squad's were, since only 20 have a copy on the man: they ride a bone
  of their own (`<man>_shreds`) with the weapon's keys, shrunk to nothing in `fall` and `wreck`. It hangs beside `<man>_weapon` and never under it: the ragdoll drops what
  the trunk carries only while that is a leaf, and with a bone below it the dead man's carbine was a stiff limb. No living clip moves, by position, at any vertex.
  A later kit must be fitted to the file from BEFORE this pass. In the shipped sculpt and not touched: the chest behind the carbine is open, a few faces of
  the carbine float over it on the body's own bones, and long threads run from the right upper arm to the chest, on the living man too.
- **No legs in the air, and one man after another** (GH-3115; the Grenadiers and the Mortar Team, the two that fall on their backs). The bought fall
  threw both legs up as the seat landed: boots 0.8 to 1.1 m high, over a knee of 0.5, and the men went down 0.08 s apart. Three rules, all in `fall` alone:
  - `motion/boots-down.ts`: from the last moment a boot stands it slides along the ground to where it will lie (`bootsDownS`), and hip, knee and ankle are solved
    between (two bones, no search). The trunk falls as bought. The knee keeps the side it stood on until the boot lies; the right leg lies a few degrees PAST straight,
    and turned to that side on the way its knee swept 15 mm into the ground. A boot counts as standing under 15 mm; asked to be slow as well, the leg was
    caught folded and its knee spun at up to 37 m/s. Lying, he goes slack through straight, and where his calf would touch the ground the boot rides up
    (16 mm at most). Limiting the slack instead, instant by instant, made a still man's knee jump 31 mm; `KNEE_JUMP_M` holds it.
  - `motion/goes-later.ts` (`later`): the second and third man start 0.15 and 0.35 s after the first, by falling behind from 0.3 s and making it up while they settle.
    The clip keeps its length. Nothing before 0.3 s moves (the ragdoll takes over at 0.2), nor the last two keys.
  - How they lie is GH-1572's to the byte. The places of the rifles are therefore written down (`approved`), and only times were searched; `mesh_fall_boots.test.ts` holds
    `wreck` and the first 0.3 s of `fall` to digests of that file.
  Forward falls and the Sarim man's backward one are not touched: one boot of theirs kicks up to 0.59 to 0.72 m, over the knee, as the lead approved them. The test
  holds each to that, by name, and asks every model with a fall for a row.
- **The Anti-Tank Team dies in two poses** (GH-3116; `REST_TEAMS.at_team`, from b9fa4e761). It has two deaths, picked by posture (`rl_death_by_posture`): `fallAlt`, killed as
  they carry the launcher, and `fall`, killed at it.
  - *Carrying.* Both men had the Rifle Squad's fall and lay in one pose, 128 triangles through each other, each carbine on end. The gunner keeps that fall and is laid down
    (`GUNNER_PRONE`). The spotter is LENT the Mortar Team's first man's (`like`, `motion/falls-like.ts`): same skeleton to 20 mm a joint, so from 0.3 to 0.9 s his bones go over
    into that clip, he turns 42 degrees and goes 0.55 m aside, and from there the backward man's rules hold for him (boots down, `SUPINE_HANDS`). Both let go.
  - *At the launcher.* The gunner is not touched, to the byte (`asIs`). His carbine stays on his chest, 420 to 534 mm up: his hands were on the launcher, so it hangs on its
    sling, and the lead has seen it there (the manager's ruling, 24 Dec 2026). His head stays 134 mm up. The spotter lay propped on an elbow (head 210 mm up, a boot 286); he goes
    on over onto his chest (`SPOTTER_PRONE`). From his knees he would lie as folded as he knelt, so first he goes `slack`, a share of the way back to how his bones hang on a
    standing man. His face goes only as far aside as the skin of his neck allows (62 degrees under level; at 25, 40 triangles tore, up to 257 mm).
  - What hangs on a man and must not move with him `stays`: the launcher in `fallAlt`, the spotter's carbine in `fall`. It is keyed again against the man, in the world's place.
  - The carbines slide 7 to 281 mm in the hand on the way down, since GH-2955 hangs them on the chest at one fixed offset. So the test reads the hand's distance to the
    rifle (`IN_HAND_M`) and not the rifle's place in the hand. Not fixed here.
  - `mesh_death_rest.test.ts` asks that the two never lie in one pose, each seen from his own hips along his own back: a copy moved or turned about reads 0.
- **It reaches for nobody** (`reachesForHand`). A rifle 450 mm clear of the next man's hand still read as a bar between the two
  men, because the camera looks along the gap. So from all four corners of the camera a lying rifle keeps `pictureRoomM` from
  every other man's hand IN THE PICTURE, and none lies ahead of its muzzle within its own length and 40 degrees to either side.
  At 80 mm the Rifle Squad's left man still held out his bar, so that team asks 150; the Sarim rifles lie along their own men
  and keep 80.
- **What a posed sculpt tears** (GH-3112, `pnpm torn:meshes`, `motion/torn-cloth.ts`; after `rest:meshes`, before `encode:meshes`; NOT yet run on a shipped file).
  A figure bought as one sculpt has arm, rifle and chest in one skin wherever they touched, and skinned to bones that skin is a web up to 0.56 m long. The pass takes
  the Mortar Team's 502 faces some clip pulls over 80 mm, the bits those held (70) and the scraps on the carbines (159). The pulled faces leave holes, whatever the limit (80 to 200 mm tried): nothing was ever sculpted
  behind the web. So they go only with a closed trunk (GH-3105); the Rifle Squad keeps his 608, which read as his side when he fires. Its place is before `liner:meshes`,
  and it refuses a lined file.
- **The body inside a man's trunk** (GH-3105, `pnpm liner:meshes`, `motion/liner.ts`; after `rest:meshes`, before `encode:meshes`; on the Grenadiers and the Mortar Team).
  The bought sculpts have nothing behind the arm, the rifle or the vest, so one looked into them. The pass adds at most 300 faces a man to the END of `uniform`: fans
  over the open edges, a barrel inside spine and pelvis pulled under the cloth in every pose it looks at, and a second side behind single sheets that still show their
  backs. No corner or face he had changes (`linerFaults`), and it adds no face that would stretch over 80 mm (`pulls`): a second side of the web would be a second
  web. Tried and left: a finer barrel or a deeper fan moves nothing, a fan in a hole under 10 edges shows its own back beside an arm, and `torn:meshes` in front of it
  closes the Mortar Team's last trunk patch (20 to 26 px) but opens his arm when he walks (5 to 79 px). What is left, at zoom 2.5 from the play camera: the Mortar
  Team's web, 44 px standing and 33 as one lies; arms and legs, as before. From straight above a crouched Grenadier shows ground between pack and back (71 px pinned),
  a view the game's camera has of no man on his feet. `withoutLiner` gives the man back, to the byte.
- **A pass that drops faces keeps the corners in their order** (`dropFaces`, GH-3112). `tools/inf_kit_pierce.py` files a limb edge under the bone
  of its first corner, so an edge from hand to forearm changes rows when the corners are numbered afresh: 29 rows read 1 to 5 over their
  ceilings with no man changed. `dropFaults` refuses a shuffled file. The check itself still depends on the order.
- **A loose piece may be a piece of the rifle on the wrong bone** (GH-3112, `settleLooseBits` in `motion/torn-cloth.ts`, run by `rest:meshes` before the fall is solved). The cut
  between man and rifle left the Rifle Squad's MAGAZINES (102 / 102 / 101 faces) and a side of each sight (17 / 17 / 21) on the men's spines. As sculpted they sit in their places,
  so standing still looks right and firing leaves the magazine at his belly. They go to the rifle's mesh and bone, and four scraps (60 faces) go away. The first plan was to cut them
  all off, which looked fine at zoom 2.5 and left three rifles without a magazine: only the portrait showed it. Measure a piece against his rifle in the pose he was sculpted in
  BEFORE taking it off. `loosePieces` says it (`ofRifle`). The Mortar Team's 385 faces of the same moved too (125 / 119 / 141 a man); `mtr_crew1` keeps two real scraps (29 faces, `left`) until the
  trunk is closed. A magazine that is no longer his body changes how he lies: two of the three rest 3 degrees further over, and the same open trunk shows 343 px instead of 324.
  A magazine given back is part of everything that reads the rifle's mesh, and its colour is not the metal's: the glove check read 14.4 to 14.6 where its floor
  is 15, with no glove changed. A check set on the metal leaves the magazine out by its PART (`magazine_vertices` in `tools/magazine_part.py`: the one loose
  piece of 15 cm or more), and refuses a file that says it has one (`rl_rest.looseBits`) and does not. The Mortar Team's clearance rows do the same, and count the magazine by itself
  (`magazinePiece` in `mesh_gait.ts`, the same rule; `MORTAR_MAGAZINE_DEBT`).
  The Rifle Squad's kit belt and apron were FITTED around that magazine and stand off the first two men's bellies without it: 46 and
  122 mm on the first (median, 90th percentile) where the limits are 40 and 80. `test_inf_kit_standoff.py` reads body and magazine, as its
  limits were set, and holds the body alone in `ALONE_DEBT`. A refit of the belt deletes those rows. **Refitted (GH-3177):** the
  kit is exported from the file BEFORE `rest:meshes` with the loose pieces left out of the BELT's zone (`magazine_part.trunk_bits`,
  `Team.loose_bits`), and every row is read against the body alone again. With the magazine gone the belly's front is nearer the
  ring's centre (the ankles' mean) than the 12 cm least radius, so the Rifle Squad's row reads down to 8 cm (`Team.belt_rmin`).
  The lead chose this over the fit that stood off him (25 Dec 2026, "B, closer to the body"), knowing that his thigh passes
  through the apron as he walks and fires. Those four readings are `NAMED_APRON` in `tools/test_inf_kit_pierce.py`; the graze
  of the first two fallen men (30) and the first man's rifle (3.4 mm off its sheet, from the belt) are named in
  `mesh_death_rest.test.ts`. Each may only go down.
- **The Rifle Squad's back plate (GH-3177).** The carrier's inner back wall stood outside its outer one and showed as dark
  patches. `Team.carrier_back` drops the inner faces that stand outside, or within 3 mm, and pushes the third man's lower
  back out 30 mm, tapered to nothing 0.15 m from the centre line so his arms cross the plate no more than before.
- **How open a man is** is measured by `tools/src/mesh_openings.ts` and held by `mesh_openings.test.ts`: the largest patch at zoom 2.5 that shows the inside of his cloth, or the
  ground through him. It does NOT see a bite out of his side that is open to the edge: judge a cut by his outline. The material is double-sided, so a hole is the inside of a surface, never a missing one. A part built inside out (a headcloth, a shield) is turned round
  first. `OPEN_YET` is a debt per team and may only go down.
- **168 faces of sleeve come off the Rifle Squad's rifles** (`motion/seam-scraps.ts`, 15 / 80 / 73 a man, before the fall is
  solved). The bought sculpt was cut in two along the seam between rifle and man, and the faces on the seam went to both sides
  (`_split_roles`); in his hands the rifle's copy lies on the man's, on the ground it was a shred of cloth hanging off a rifle.
  The copies over a hand stay, because they close the handguard while he fires. Measured on the final bytes, bare squad, 8
  facings x 6 instants x 3 men, zoom 2.5 on a 2x screen (75.4 px a metre): holes of at most 1 px in `fire`, 2 in `idle`,
  `moveFire` and `pinned`, 3 in `kneelOut`, 4 in `move`, `kneel` and `kneelIn`, 5 in `down` (means 0.03 to 0.58). The ragged butt
  that is left is the sculpt's own open rim.
  The kit was fitted to the body with the scraps on, so the pass writes both body hashes on the scene (`rl_rest.body`), and
  `infantry-kit-shipped.test.ts` holds one to the kit's source and the other to the file. Fit a new kit to the file BEFORE this
  pass (`rest:meshes` starts again from it), never to the finished one.

`tools/src/mesh_death_rest.test.ts` asks the shipped files what the resting gate cannot: that he lets go, that the loose rifle
crosses nobody, that in the air it answers to gravity alone and on the ground nothing pulls it down either, that it lies within 300 mm of his firing hand and nearer it than any
other man's, closed side up, and that the fall ends on the corpse to 0.1 mm.
