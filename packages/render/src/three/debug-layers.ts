/**
 * The named draw layers the visual gate can switch off, and the reason that
 * switch exists at all.
 *
 * `tools/src/ci/three-baseline-gate.ts` is a golden-image gate: it compares a
 * capture against a PNG somebody blessed. On a runner with no blessed baseline
 * -- a fresh OS, a new GL backend, the first CI run on a new platform -- there
 * is nothing to compare against, and until this file existed the whole verdict
 * in that state was ONE structural question about ONE 450x400 ground crop
 * (`groundTextureCheck`: "is this crop mostly a single flat colour"). Erasing
 * every decor object on every map walked straight past it, measured
 * (`tools/src/golden-diff/baseline.ts`'s header).
 *
 * The project's own standard of proof for "this art actually draws" is the
 * visible-toggle A/B: hide the layer, capture, show it, capture, and require
 * the two frames to DIFFER. It is texture-proof by construction -- it does not
 * care what the layer looks like or what is underneath it, only whether the
 * layer contributes pixels -- and it needs no stored reference, so it votes in
 * exactly the state a golden-image gate cannot. This module is the seam that
 * lets the harness perform it against the real renderer instead of a stand-in.
 *
 * WHY A NAMED LIST RATHER THAN A SCENE WALK. A gate that hid "everything whose
 * `renderOrder` is in band N" would be one refactor away from silently hiding
 * nothing, and hiding nothing reads as a layer that draws nothing -- the same
 * false green the toggle exists to remove, arrived at from the other side. A
 * name that no longer resolves THROWS (`ThreeRenderer.setDebugLayerVisible`),
 * and a layer that resolves to zero objects produces a zero pixel delta, which
 * is a FAILING toggle check. Both directions of breakage are loud.
 *
 * This is a debug surface and deliberately NOT on `Renderer` (`../api.ts`):
 * `packages/app` must not grow a dependency on a backend-only instrument, and
 * the compiler is what keeps it off one. The gate reaches it from an injected
 * page script, which is three-only by construction (it drives `?renderer=three`).
 */

/**
 * Every layer the gate can toggle. Each entry is a real, separable
 * contribution to the frame -- not a scene-graph convenience.
 *
 * - `scatter`     the stone-grain/sward/rubble mark mesh (`terrain/scatter.ts`).
 *                 The defect class this whole gate was built for: marks that
 *                 composite into their own ground tone and vanish.
 * - `decor`       both decor batches, palette-shaded and textured
 *                 (`terrain/decor-mesh.ts`, `terrain/decor-textured-mesh.ts`).
 *                 One name, because one authoring fault (`decor-place.ts`'s
 *                 `familyFor`) empties both.
 * - `props`       the one prop batch (`terrain/prop-mesh.ts`); `decor` does not hide it.
 * - `haze`        the dust haze (ground plan 2, Task 9; `haze.ts`), which
 *                 lives inside the fog-of-war pass (R-14): `uHazeAmp` driven
 *                 to 0, the haze term's own amplitude, so the rest of the
 *                 pass -- the shroud and the off-map fade -- runs exactly as
 *                 shipped. The reverse holds too: `fog` drives `uRevealAll`
 *                 and never this. A uniform nothing in `frame()` re-asserts
 *                 (`frame()` writes the pass's camera and focus, never its
 *                 amplitude), so it holds across the gate's repaint.
 * - `wind`        the crown sway (`terrain/sway.ts`), its amplitude uniform
 *                 driven to 0 so every foliage vertex stands at rest. A
 *                 uniform, `macro`'s shape: the sway CLOCK is written every
 *                 frame but the amplitude is not (its only writer is this
 *                 layer), so the plain write holds across the gate's repaint.
 * - `ground-albedo` the six ground texture slots, driven to strength 0 --
 *                 which is not a visibility flag but the material's OWN
 *                 documented fail-soft path (`GROUND_SLOTS`; every strength
 *                 starts at 0 and a 404 leaves it there). Hiding it therefore
 *                 reproduces exactly "the texture never arrived", and the
 *                 delta is the whole contribution of the shipped tiles.
 *                 It does NOT touch the macro field: a 404 leaves the macro
 *                 on, so neither does this (`GroundMaterial.setAlbedoVisible`).
 * - `macro`       the ground's macro field (ground Task 5), its amplitude
 *                 driven to 0 (`GroundMaterial.setMacroVisible`). Hidden
 *                 TOGETHER with `ground-albedo` it gives the flat vertex
 *                 palette tone the `scatter` tone check flattens to
 *                 (`ToneCollapseSpec.over`); scatter marks carry no macro,
 *                 so leaving it on would blind that check. Its OWN check
 *                 (ground Task 9) is declared only on a framing where the
 *                 pure `buildMacroField` predicts real signal -- mean |m|
 *                 of at least 0.2 over the crop's tile footprint (F-18) --
 *                 because the field is 12 tiles to a period and a crop that
 *                 sits near a zero crossing would carry a floor set at noise.
 *                 A plain uniform write that nothing in `frame()` re-asserts:
 *                 the only writers of `uMacroAmp` are `groundUniforms()` and
 *                 `setMacroVisible` (grepped), so it holds across the gate's
 *                 repaint, the `fog` layer's standard.
 * - `slope-light` relief read A (`terrain/relief-read.ts`): the ground's
 *                 lighting-normal gain driven to 1, the identity
 *                 (`GroundMaterial.setSlopeLightVisible`). Moves only ground
 *                 on a SLOPE: flat ground has no horizontal normal to
 *                 exaggerate, so a flat map reads 0 for it by construction.
 *                 Witnessed on `relief` and `aftermath`; a plain uniform
 *                 write nothing per-frame re-asserts, the `macro` standard.
 * - `height-contours` relief read B: the contour and height-tint amplitudes
 *                 driven to 0 (`GroundMaterial.setHeightContoursVisible`).
 *                 The tint is relative to the map's median open level and
 *                 contours sit at HALF levels, so flat ground -- all median,
 *                 all whole levels -- reads 0 by construction too.
 * - `roads`       the procedural road (#226), `uRoadOn` driven to 0
 *                 (`GroundMaterial.setRoadsVisible`). Everything road-shaped
 *                 on the ground goes with it -- the packed surface tone, the
 *                 bleached shoulder, both wheel ruts and the knoll-image
 *                 grain the road carries -- and the ground it was painted
 *                 over shows through. That makes it a witness for the road
 *                 ITSELF rather than for its texture: the ruts' breakup reads
 *                 the knoll image's luminance even at grain gain 0 (Task 6
 *                 review, advisory C), so hiding `ground-albedo` leaves the
 *                 road and its broken ruts on screen, while hiding `roads`
 *                 leaves none of it. Also a plain uniform write that nothing
 *                 per-frame re-asserts: `uRoadOn`'s only writers are
 *                 `groundUniforms()` and `setRoadsVisible` (grepped).
 * - `buildings`   structure boxes, mesh building clones (idle and wreck) and
 *                 the billboard structure instancers.
 *
 * THERE IS A `units` LAYER SINCE 2026-09-10, and the paragraph that used to
 * stand here explaining why there could not be one is worth keeping, because
 * it is still true about the OBVIOUS implementation.
 *
 * One was written, gated and thrown away first: `updateMeshUnits` and
 * `updateVehicleMeshes` assign `entity.root.visible` from fog visibility on
 * EVERY frame (`ThreeRenderer.ts`, the two `unitIsObserved` writes), so the
 * repaint that is supposed to photograph the units missing is the same call
 * that puts them back. On the `vehicle` scenario -- a frame whose subject IS
 * mesh vehicles, 94 objects toggled -- hiding "units" that way moved 76 px /
 * 0.0100, against 6922 px / 0.5014 for hiding scatter in the same frame. It
 * was not measuring the units; it was measuring the few billboard instancers
 * and silhouettes that happen not to be re-asserted.
 *
 * The conclusion drawn then was that a real toggle "means a flag the
 * per-frame path consults, which is shipping-code surface this instrument has
 * not earned". The project lead's call on 2026-09-09 was to earn it, and the
 * reason is that `vehicle` is the ONLY gated scenario whose subject is mesh
 * vehicles: with no reference-free check it was captured and never judged on
 * a runner with no baseline, so a mesh-vehicle regression on a fresh
 * environment passed silently. That is `ThreeRenderer`'s `unitsDebugHidden`
 * -- one boolean, read on a path that already reads fog for the same entity.
 *
 * So the lesson survives the change: **a toggle that only holds until the
 * next frame is not a measurement**, and any future layer whose objects are
 * re-asserted per frame needs the same treatment rather than a bare
 * `setObjectsVisible`.
 *
 * TWO MORE SINCE THE SHELL UPGRADE'S PHASE 0, and they are the two halves of
 * "the world no longer ends in a hard black diagonal":
 *
 * - `vignette`  the corner darkening (`../vignette-pass.ts`), toggled by the
 *               handle's own `enabled`. The first entry here that is not a
 *               scene object at all -- it is a term inside `OutputPass`'s
 *               shader (GH-829; it was a post pass of its own until then),
 *               so there is nothing to hide, only a strength to zero. It
 *               survives the repaint for the reason the paragraph above
 *               demands be checked rather than assumed: no per-frame path
 *               re-asserts `enabled`.
 * - `skirt`     the ground beyond the map (`terrain/skirt.ts`), an ordinary
 *               `visible` on one quad added once in the constructor. Only a
 *               scenario whose viewport actually reaches past the map edge
 *               can see it, which is why it does not get a check on every
 *               gated scenario.
 * - `backdrop`  PROTOTYPE (Wadi Halam look): the valley walls beyond a map whose
 *               JSON carries a `backdrop` block (`terrain/backdrop.ts`). Off is
 *               today's frame exactly: the skirt comes back and the off-map fog
 *               returns to never-seen, so it is the A/B switch. Returns 0 on a
 *               map with no block.
 *
 * `bloom`, ADDED FOR DEFILADE TASK 4 (`./bloom.ts`): the selective HDR
 * bloom pass, toggled by its own `enabled` -- `vignette`'s shape exactly,
 * and it holds across the repaint for the same reason (the chain is rebuilt
 * only from `init()`/`dispose()`; the census's `withPreBloomBuffer` restores
 * whatever it found). Absent on `low` (`RenderQuality.bloom` `'off'` builds
 * no pass), where it toggles 0 objects. On a QUIET frame it moves nothing at
 * all -- nothing in one crosses the 1.0 threshold, which is what the census
 * (`tools/src/perf/bloom-census.ts`) holds -- so its witness has to be a
 * frame with an HDR effect in it (`blast:capture`), never a gated golden
 * scenario.
 *
 * `ao`, ADDED FOR GH-943 P1 T7 (`./post-chain.ts` `WorldGTAOPass`, `./post-chain.node.ts`
 * `createNodeAoStage`): the ambient-occlusion pass, on BOTH paths. Legacy: the
 * pass's own `enabled`, `bloom`'s shape. Node: the backend's `AoControl`, which
 * zeroes the blend uniform and skips the pre-pass. Neither is re-asserted per
 * frame (`applyZoomFade` re-enables a pass only if it held it off), so it
 * holds across the repaint. Absent on `low` and `medium` (`quality.ao` false
 * builds no pass), where it toggles 0 objects.
 *
 * `overlays`, ADDED FOR TASK 10'S KEY-ART PLATE (not the visual gate -- the
 * Phase 0 capture tool that added it was its only caller, and retired with
 * the key-art plate it drew (scene-host plan Task 7); no capture tool calls
 * it today, and a `layerChecks` entry can still be added later if a scenario
 * ever wants to gate it). HP
 * bars, suppression bars, selection/threat rings, control-group badges and
 * their numerals, the veterancy chevron, order/objective markers -- every
 * unit AND structure overlay this backend draws, because all of it funnels
 * through the same three meshes (`units/overlays.ts`'s `OverlayBatch`,
 * `NumeralBatch`, `ChevronBatch`; one shared name rather than three, since a
 * key-art plate wants none of them and a caller that hid only one would still
 * show a bare badge ring with no numeral in it). Unlike `units`, this one IS
 * a plain `setObjectsVisible`, not a flag the update path has to consult:
 * each batch's `endFrame()` (`overlays.ts`) only calls `setDrawRange` and
 * flags the buffer attributes dirty -- checked directly, nothing in the
 * per-frame rebuild path ever touches `.visible` -- so a mesh hidden once
 * stays hidden across every later beginFrame/push/endFrame cycle.
 *
 * THE SELECTION RING (A4, GH-186) IS THE EXCEPTION TO THAT RULE, and is why
 * the layer hides a GROUP for it rather than its mesh. The ground ring
 * (`units/selection-ring.ts`) is its own mesh, and its `endFrame()` DOES
 * write `.visible` every frame -- that is how an empty selection costs no
 * draw call -- so hiding the mesh would be undone by the next repaint, the
 * `updateVehicleMeshes` trap. The mesh therefore lives under
 * `ThreeRenderer.selectionRingGroup`, which nothing per-frame touches, and
 * this layer flips the group: seven objects in all, not six. The objective
 * zone's hatched ground band (#470, `units/zone-band.ts`) follows the same
 * rule for the same reason -- its `endFrame()` hides an empty batch -- so it
 * too is hidden through a group, `ThreeRenderer.zoneBandGroup`: eight.
 *
 * IT ALSO HIDES THE OCCLUSION SILHOUETTE (`units/silhouette.ts`, band 6),
 * which is a SEPARATE subsystem from the three batches above, not a fourth
 * member of the same tier -- see that file's own top comment for why it
 * exists (a unit walking behind a building must not simply vanish) and
 * `debug-layers.ts`'s task-10-follow-up history for how this was found: a
 * plate captured near a civic structure showed a thin red outline poking
 * through its wall -- not a HUD element at all, but a HOSTILE unit's
 * occlusion outline (`SILHOUETTE_COLOR_KEY_BY_SIDE`, team-coloured),
 * standing behind the building and revealed by the sandbox force's own
 * recon drone. One mesh's ghost-through-walls hint is exactly as unwelcome
 * in key art as a health bar, so it is folded into the same name rather than
 * given its own -- a caller asking a key-art tool to hide "the overlays"
 * should not need to know this is architecturally a different system. Only
 * the MESH-unit path is covered (`ThreeRenderer.silhouetteMeshMaterials`,
 * three shared `MeshBasicMaterial`s, one per side, toggled by `.visible`
 * rather than by object -- every mesh unit's silhouette parts share one of
 * the three regardless of which entity they belong to, so three writes
 * reach all of them with no traversal). The BILLBOARD path
 * (`&nomesh`/`?renderer=pixi`) is NOT covered: it colours per-instance
 * through a shader uniform (`silhouetteTeamColors`, plain `THREE.Color`
 * values with no material of their own to hide), and this layer's only
 * caller always runs on the mesh path, so that gap is recorded rather than
 * closed.
 *
 * TWO MORE FOR THE BLAST PACKAGE (2026-09-19, R-M), one following each of
 * the two rules above -- which is the whole reason they are described
 * together rather than as one name:
 *
 * - `decals`      both decal pools (`../decal-pool.ts`) -- TWO meshes,
 *                 `ThreeRenderer.decalsPersistent.mesh` (crater, scorch,
 *                 oil, rubble: what the battle leaves for the mission) and
 *                 `ThreeRenderer.decalsFading.mesh` (tread and tyre prints,
 *                 which age out) -- each hidden by a plain `visible` flag on
 *                 the one `THREE.Mesh` that pool draws through. It follows
 *                 the `overlays`/`skirt` rule, and that is checked by grep
 *                 rather than assumed: nothing in `ThreeRenderer.ts`,
 *                 `decal-pool.ts` or `vehicle-tracks.ts` writes either
 *                 mesh's `.visible` outside this layer's own switch arm --
 *                 a mark is written once at `stamp()`, and the fading pool
 *                 ages a mark through its alpha, never through visibility --
 *                 so there is no per-frame path to undo the toggle. This
 *                 name REPLACED `scorch` (D5, R-17) when the scorch mesh
 *                 folded into the persistent pool beside crater, oil and
 *                 rubble, and the track mesh into the fading one; `scorch`
 *                 was removed rather than aliased, so a harness still
 *                 asking for it throws instead of silently measuring a
 *                 layer that now carries four more kinds of mark.
 * - `blast-light` the eight pooled `THREE.PointLight`s
 *                 (`../flash-light.ts`), driven to intensity 0. It follows
 *                 the `units` rule, and it MUST: `FlashLightManager.step`
 *                 rewrites `light.intensity` for every slot on EVERY frame
 *                 (that is the whole of its decay curve), so a one-shot
 *                 write here would be undone by the very repaint the gate
 *                 takes its second photograph on -- the identical false
 *                 green the paragraph above records for `units`, arrived at
 *                 for the identical reason. It is therefore a FLAG
 *                 (`ThreeRenderer.flashLightsDebugHidden`) that the
 *                 per-frame call consults, not a write to the lights.
 *
 * Neither gets a `layerChecks` entry in `tools/src/golden-diff/baseline.ts`,
 * and that is deliberate (R-M): no gated scenario contains a blast, so a
 * check there would measure an empty pool and read 0 px on a healthy tree.
 * The blast harness (`tools/src/perf/blast-captures.ts`) is where these two
 * are exercised, against a scene that actually has one in it.
 *
 * ONE MORE FOR GH-250, the `blast-light` rule again:
 * - `missiles`    MissileFx's body, glow and trail (GH-250). A flag, not a
 *                 `visible` write, because `step` rewrites visibility every
 *                 frame; see `blast-light`. No `layerChecks` entry either,
 *                 for the same reason: no gated scenario has a missile in
 *                 flight. `tools/src/perf/atgm-captures.ts` is where it is exercised.
 *
 * ONE MORE FOR DEFILADE T4 (GH-705), the `missiles` rule again:
 * - `flipbook`    the instanced flipbook billows (`units/flipbook-fx.ts`):
 *                 fireballs, dirt and smoke, two meshes over one geometry.
 *                 A FLAG (`FlipbookFx.setDebugHidden`), not a `visible`
 *                 write, because the live window re-derives both meshes'
 *                 `visible` on every `step` and every spawn -- that is how
 *                 an idle flipbook costs no draw call. Returns 2. No
 *                 `layerChecks` entry: no gated scenario has a blast in it
 *                 (`blast-light`'s reason); its witness is a frame with one.
 *
 * ONE MORE FOR THE LIT SMOKE SCREEN (GH-705 smoke uplift, P1):
 * - `smoke-screen` the standing smoke billboards (`smoke-mesh.ts`), one
 *                 instanced mesh. A flag (`SmokeMesh.setDebugHidden`) that
 *                 `update` never overrides. Returns 1. No `layerChecks`
 *                 entry: no gated scenario lays smoke. `blast:capture`'s
 *                 `smoke_eitan` subject votes it.
 *
 * ONE FOR LOOK UPLIFT L1 (GH-943), behind the `&envlight` flag:
 * - `environment` the sky environment (`environment.ts`) on every material that
 *                 carries it: hiding strips `envMap` from the registered
 *                 materials (units, buildings, props) so the frame is lit by
 *                 the hemisphere and the sun alone; showing hands it back. A
 *                 material-field write nothing per-frame re-asserts, so it
 *                 holds across the gate's repaint. Returns how many live
 *                 materials it wrote: 0 while the flag is off (there is no
 *                 environment), the honest reading for a check to fail on.
 *                 NO `layerChecks` entry yet, deliberately: with the flag off
 *                 on main the layer writes nothing, so a gated check would
 *                 read 0 px. It is witnessed by `tools/src/perf/look-l1-captures.ts`
 *                 and its entry lands with the ship PR, beside its scenario.
 *
 * ONE FOR LOOK UPLIFT L2 (GH-943), on by default for dawn and dusk (`&grade=0` is the A/B switch):
 * - `grade`       the colour grade (`output-grade.ts`), toggled by its own `enabled`:
 *                 `vignette`'s shape exactly, a uniform inside `OutputPass`'s shader
 *                 that no per-frame path re-asserts, so it holds across the gate's
 *                 repaint. Hidden is the ungraded output, bit for bit. Returns 1 when
 *                 it changed something and 0 with no grade compiled in (day, no
 *                 `&grade`, an identity), the honest reading for a check to fail on.
 *                 Witnessed by the `graded` scenario's `grade` layer check
 *                 (`BASELINES.graded`, dusk preset, the dusk grade on by default): hidden
 *                 reads 0 px / 0.0000 against a measured 186 px / 5.0668. Day and every
 *                 other gated scenario draw no grade, so none of them carries the check.
 *
 * ONE MORE FOR GH-471, the `missiles` rule again:
 * - `tunnel-xray` the x-ray of an identified tunnel (`../tunnel-xray.ts`):
 *                 bore and shafts, surface collars, the figures inside and
 *                 the discovery beam. A flag, not a `visible` write alone,
 *                 because `update` rewrites the figures' and the beam's
 *                 visibility every frame. Returns 4, the meshes it governs.
 *                 No `layerChecks` entry: no gated scenario has a tunnel.
 *                 `tools/src/perf/tunnel-xray-captures.ts` exercises it.
 *
 * ONE MORE FOR THE HELD-BUILDING BANNER (lead ruling 2026-10-14), the
 * `missiles` rule again:
 * - `garrison-banner` every held building's banner (`units/garrison-
 *                 banner.ts`), one instanced mesh. A flag, not a `visible`
 *                 write alone, because `GarrisonBannerBatch.update` rewrites
 *                 the mesh's `visible` every frame. Returns 1. No
 *                 `layerChecks` entry, and there must not be one: a gated
 *                 scenario with a garrison in it would move the moment a
 *                 banner changed, so none may hold one, and a check there
 *                 would read 0 px on a healthy tree.
 *                 `tools/src/perf/garrison-banner-captures.ts` exercises it
 *                 against a scene that has held buildings in it.
 *
 * ONE MORE FOR THE WORLD SUPPLY ROUTE (S-F F2 C3):
 * - `supply-route` side 0's supply routes in the world (`../supply-route.ts`),
 *                 one merged mesh, drawn only on demand. The GROUP, a plain
 *                 `visible` write: `sync` adds and removes the mesh inside
 *                 it and nothing per-frame writes the group's own flag.
 *                 Returns 1. No `layerChecks` entry: no gated scenario has a
 *                 supply corridor, and none shows the route, which the app
 *                 writes only while the logistics figure is hovered.
 *
 * ONE MORE FOR KITTED VEHICLES (GH-238, plan 3):
 * - `kit`         the bought kit merged into each mesh vehicle's host
 *                 geometry at load (`units/vehicle-kit.ts`). Host first, kit
 *                 after, so hiding sets `setDrawRange(0, rlKitBaseCount)` on
 *                 every kitted template geometry and the hull draws exactly
 *                 as shipped; showing restores `Infinity`. A geometry with no
 *                 kit is untouched, and the count returned is the kitted
 *                 geometries reached, so a field with nothing bought reads 0.
 *                 The `decals` rule, not the `units` one: a template's draw
 *                 range is written by nothing per-frame (clones share the
 *                 geometry and only read it), so the write holds across the
 *                 gate's repaint; `ThreeRenderer.kitDebugHidden` exists only
 *                 so a template loaded later is born hidden too. It hides the
 *                 kit's own pixels in every pass that draws the host (main,
 *                 shadow, AO), and not its occlusion outline, which is built
 *                 from the whole geometry.
 *
 * TWO FOR E6 (GH-274, chunk B), the `units` rule again, for the swarm's instanced draw:
 *
 * - `swarm`       the three `InstancedMesh`es' BODY draw (`units/swarm-batch.ts`): the live members,
 *                 the rotor blur discs (which share the bodies' matrix buffer) and every member in
 *                 flight, a dive or a fall. A FLAG (`ThreeRenderer.swarmDebugHidden`), because
 *                 `updateSwarms` rewrites `count` and `visible` every frame - a bare `visible`
 *                 write would hold only until the next repaint and read as ~76 px of residue, the
 *                 `vehicle` story. The existing `units` layer hides the swarm bodies too, so
 *                 `vehicle` and `kitted` keep meaning "unit bodies". Returns the meshes it governs
 *                 (2 per swarm type: bodies and rotors), 0 with no swarm template loaded.
 * - `swarm-wrecks` the ground wreck batch. Also a flag (`SwarmBatch.setWrecksDebugHidden`), since
 *                 `finish()` re-derives the mesh's `visible` from its wreck count each frame (an
 *                 empty batch costs no draw call). Returns 1 per swarm type.
 *
 * Neither gets a `layerChecks` entry: no gated scenario contains a swarm, so a check there would
 * read 0 px on a healthy tree. `pnpm e6:capture` (chunk D) is where they vote.
 *
 * TWO FOR E6 (GH-274, chunk C), the laser carrier's beam:
 *
 * - `beam`        the beam batch's one mesh (`units/beam-batch.ts`): the core and sheath ribbons and the
 *                 lens and target glows. A FLAG the batch's `finish` consults (`BeamBatch.setDebugHidden`),
 *                 because `finish` re-derives `visible` from its beam count every frame - a bare write would
 *                 hold only until the next repaint, the `vehicle` story. It hides neither the heat shimmer
 *                 (its own layer) nor the `beam_strike`/`beam_vent` particles. Returns 1.
 * - `beam-shimmer` the heat shimmer at the target, which lives inside the fog-of-war pass (spec 6.3):
 *                 `uShimmerAmp` driven to 0, the term's own amplitude, so the shroud and the haze run
 *                 exactly as shipped and the beam itself still draws. `haze`'s shape: a uniform
 *                 `frame()` never writes (it writes the sites, the aspect and the clock), so the plain
 *                 write holds across the gate's repaint. Returns 1 when it changed, 0 when it was already
 *                 there or the pass does not exist.
 *
 * Neither gets a `layerChecks` entry: no gated scenario contains a beam, so a check there would read 0 px
 * on a healthy tree. `pnpm e6:capture` (chunk D) is where they vote.
 *
 * THREE FOR THE WET GROUND (GH-871 P4 T4, R-10), each a stash on the
 * `GroundMaterial`'s wet uniforms or a flag; all three report 0 on a map that
 * does not rain (the dry ground has no such uniform):
 *
 * - `wet`         the puddle AND marsh water amplitude (`uWetAmp`) to 0 and
 *                 back, the `macro` stash: a second hide reports 0 and never
 *                 overwrites the stash with the 0 it just wrote. The wet TONES
 *                 stay, by design (the palette is already the theme's), so
 *                 what leaves is the water surface, its rim and its ripples.
 * - `marsh`       the marsh water weight alone (`uMarshAmp`, control C's R
 *                 channel) to 0 and back; puddles stay.
 * - `ripples`     the ripple amplitude (`uRippleAmp`) to 0 and back. A FLAG
 *                 (`ThreeRenderer.ripplesDebugHidden`) the per-frame write
 *                 consults, the `units` rule: the frame re-derives the
 *                 amplitude every frame (the preset and reduced motion may
 *                 zero it), so a bare uniform write would hold only until the
 *                 gate's repaint. The gated `wetland` scenario (GH-1361)
 *                 votes on this one and on `wet`, `marsh` and `rain`.
 * - `rain`        the falling rain's one instanced mesh (`units/rain-batch.ts`,
 *                 GH-871 P4 T8). A FLAG (`ThreeRenderer.rainDebugHidden`) the
 *                 per-frame visibility write (`writeRainVisibility`) consults,
 *                 the `units` rule again: `frame()` re-derives `visible` every
 *                 frame, so a bare write would hold only until the gate's
 *                 repaint. Hides the streaks and their splashes, not the wet
 *                 ground. 0 on a map that does not rain.
 * - `ragdolls`    every figure the presentation-only physics holds (GH-1223): the
 *                 ragdolls in flight, the showcase teams waiting for their death,
 *                 and the corpses they froze into. A FLAG
 *                 (`ThreeRenderer.ragdollLayerHidden`) re-applied after the
 *                 corpses' fog reveal each frame, so a repaint cannot undo it.
 *                 Voted by the gated `ragdoll` scenario (PENDING its first CI
 *                 readings); 0 wherever no ragdoll stands (every shipped preset).
 *
 * `fog`, ADDED FOR THE SAME KEY-ART PLATE, ONE STEP LATER (task-10
 * follow-up 2): the large dark diagonal a first attempt at the plate read as
 * a shadow was the fog-of-war boundary -- `FogOfWarPass` (`../fog-pass.ts`)
 * pulling never-seen ground toward 85% shroud and explored ground toward
 * 40%, which a camera parked near the edge of what the sandbox force can
 * see paints as a hard line.
 *
 * C2 (shell-upgrade Phase 0 final fix wave) CHANGED WHAT THIS DOES. It used
 * to be a `Pass.enabled` flip, exactly `vignette`'s shape -- but that
 * skipped the WHOLE pass, including `FOG_OFFMAP_FADE_TILES`, the off-map
 * fade the same pass carries so ground beyond the map edge reads as
 * never-seen distance rather than a raw, `ClampToEdgeWrapping`-flooded
 * wedge. Disabling the pass to remove the fog-of-war boundary reinstated
 * exactly that wedge in the shipped key art. Hiding this layer now sets
 * `uRevealAll` on the pass's OWN uniforms (`fog-pass.ts`) instead, which
 * forces every ON-map sample to read as fully seen while the off-map fade's
 * maths runs unchanged -- so the fog-of-war boundary disappears and the
 * off-map skirt still darkens toward never-seen. The pass itself is never
 * disabled by this layer any more. Confirmed by reading rather than
 * assumed: `ThreeRenderer.fogPass` is a `Pass | null` set once in `init()`
 * (`this.fogPass = new FogOfWarPass(...)`) and handed to the chain through
 * `PostChain.setFogPass`, which only stores it (`post-chain.ts`) --
 * grepping the whole file for `fogPass.uniforms.uRevealAll` finds no writer
 * outside this one case, so nothing per-frame re-asserts it and a plain
 * uniform write holds across the repaint the way `vignette`'s `enabled`
 * flip does and `units`' plain `visible` write could not.
 */
export const DEBUG_LAYERS = [
  'scatter',
  'decor',
  'props',
  'wind',
  // GH-2647: the decor rock batch's M2 detail layer (`terrain/rock-detail.ts`): grain, speckle, cracks, the foot, tint jitter.
  // Writes the renderer's one strength record 1 -> 0 (`mix(tone, detailed, strength)`), shared by reference with every rebuild's
  // rock material and its node twin: a uniform write nothing per frame re-asserts, the `wind` shape. Hidden is the plain ramp tone
  // the rock batch drew before GH-2647. Witnessed (report-only, GH-2170's provisional shape) by the `relief` scenario's layer check.
  'rock-detail',
  'ground-albedo',
  'macro',
  'roads',
  'buildings',
  'units',
  'vignette',
  'bloom',
  'ao',
  'skirt',
  'backdrop',
  'overlays',
  'fog',
  'haze',
  'decals',
  // GH-2056: the wear layers of the ground-wear system, hidden by a kind rewrite in the persistent pool.
  'ground-wear',
  'blast-light',
  'missiles',
  'flipbook',
  // GH-1400: the soft-particle depth fade (GH-1227) on the legacy consumers, the smoke pass and the band-2 dust tier.
  // Hidden is the soft-OFF render exactly (`setSoftDepth(null)`: the shipped programs and uniform records); shown puts the
  // snapshot back. Nothing per frame re-asserts it. Returns the consumers it switched: 0 with no snapshot (soft off, `medium`,
  // `low`) and 0 on the node backend (its smoke twin is built once, at adoption), which is the honest reading for a check to
  // fail on. Witnessed by `BaselineSpec.layerChecks`; falsified by forcing the fade to 1.
  'soft-depth',
  // GH-1197 P2: the 3D debris pool (`units/debris-pool.ts`), a flag the pool's visibility consults.
  'debris',
  'kit',
  'tunnel-xray',
  'running-gear',
  'garrison-banner',
  'supply-route',
  'slope-light',
  'height-contours',
  // GH-1226 S4: the node ground's height and slope blend (`terrain/height-blend-record.ts`): `amp` to 0 and back. A no-op on legacy,
  // which has no record, so a legacy layer check can name it. A uniform write nothing per frame re-asserts, the `macro` standard.
  'height-blend',
  'crown',
  'crater-rims',
  // GH-748: the aircraft over a fire-support call, and the support impacts'
  // own light and shock ring. Witnessed by `pnpm support:capture`; no gated
  // golden scenario calls fire support.
  'support-air',
  'support-blast',
  // GH-705 Task 6: the per-role surface pass on units. Hiding it puts every
  // unit surface clone back on today's roughness/metalness (the bake's own
  // values). A material-field write nothing per-frame re-asserts, so the
  // toggle holds; witnessed by the golden scenarios' `unit-surface` checks.
  'unit-surface',
  // GH-705: the viewer's own units in smoke keep their occlusion outline
  // through it. A flag `stepSmokeOutlines` reads per frame.
  'smoke-outline',
  // GH-705 smoke uplift P1: the lit, standing smoke screen (`smoke-mesh.ts`).
  // A flag on `SmokeMesh`. Witnessed by the `smoke_eitan` subject of `blast:capture`.
  'smoke-screen',
  // E6 (GH-274) chunk B: the swarm's instanced draw (`units/swarm-batch.ts`). `swarm` hides the
  // bodies, the rotor discs and every member in flight; `swarm-wrecks` the ground wreck batch.
  // Both are FLAGS the per-frame path consults (the `units` lesson): the batch rewrites its own
  // `visible` and `count` every frame. Witnessed by `pnpm e6:capture` (chunk D); no gated golden
  // scenario holds a swarm.
  'swarm',
  'swarm-wrecks',
  // E6 (GH-274) chunk C: the beam batch's mesh, a flag (`BeamBatch.setDebugHidden`); and the heat
  // shimmer, `uShimmerAmp` in the fog pass. Witnessed by `pnpm e6:capture` (chunk D).
  'beam',
  'beam-shimmer',
  // GH-707: the wounded readability pass -- the pulsing ring with its bleed arc, and the albedo
  // floor on a wounded figure. Hidden is today's faint team ring and no floor. A flag the overlay
  // pass reads, plus a material write.
  'wounded-read',
  // GH-871 P4 T4: the wet ground. `wet` and `marsh` are stashes on the ground
  // material's wet uniforms; `ripples` is a flag the per-frame write consults.
  // All three are 0 on a map that does not rain. The gated `wetland` scenario votes them.
  'wet',
  'marsh',
  'ripples',
  // GH-871 P4 T8: the falling rain's mesh (`units/rain-batch.ts`), behind a flag the per-frame
  // visibility write consults. 0 on a map that does not rain. The gated `wetland` scenario votes it.
  'rain',
  // Look uplift L1 (GH-943): the sky environment on units, buildings and props. See the doc entry.
  'environment',
  // Look uplift L2 (GH-943): the colour grade folded into OutputPass. See the doc entry.
  'grade',
  // Look uplift L3 (GH-943): the team mark on a vehicle's hull and turret. Writes the one strength every hooked
  // material shares to 0 and back (`units/team-mask.ts`): a uniform write nothing per-frame re-asserts. Witnessed
  // by the gated `vehicle` scenario's layer check.
  'team-mask',
  // GH-1096 S1: the Roaring Lion insignia painted on a KDF hull (the Lavi in S1). Writes the insignia's OWN shared strength to 0
  // and back (`units/insignia.ts`, never the team mark's): a uniform write nothing per-frame re-asserts. No gated layer check yet:
  // it lands on `vehicle` and `kitted` after the lead's look at the S1 close-up.
  'insignia',
  // GH-984 N2: the vehicles' disturbance of the grass and bushes (`terrain/disturb.ts`). `uDisturbAmp` to 0 and back,
  // the `wind` shape: the frame writes the slot count and the arrays, never the amplitude, and skips its own work
  // while the amplitude is 0, so a repaint cannot undo it. Witnessed by the gated `vehicle` scenario's layer check.
  'disturb',
  // GH-984 N3: the helicopters' rotor wash on the vegetation (the flatten and the thrash; `terrain/disturb.ts`). A flag the frame's
  // disturber build reads every frame (a helicopter takes no slot while hidden), so a repaint cannot undo it, and the vehicles'
  // `disturb` bend stays. The dust ring is not this layer's. Witnessed by the gated `vehicle` scenario's layer check.
  'wash',
  // GH-1167 S5: the 3D grass field (`terrain/grass-field.node.ts`), node boots of a `grassField` theme only (0 everywhere else). A FLAG
  // `ThreeRenderer.stepGrassField` consults every frame (the `unitsDebugHidden` lesson: the LOD swap rewrites the meshes). The A/B for
  // the field's cost reading and for the probes (design 2026-11-11, section 3.4); no gated golden scenario frames a green map.
  'grass-field',
  // GH-943 P3 (T5): the occlusion outline (the three team silhouette materials) and the smoke outline (its two materials), on both
  // paths: their `Material.visible`, which nothing per-frame re-asserts, composed with the `overlays` layer's own hide (each shows only
  // while BOTH layers do; `ThreeRenderer.writeSilhouetteVisibility`). The hit flash's outline is not in it. Witnessed by the T5
  // `outline` layer check (Step A) and the units probe's `occluded` and `smoke-own` subjects.
  'outline',
  // GH-943 P2 (T5): the ground rings only (selection, team, wound), on both paths. The GROUP is hidden, never a mesh: `endFrame` rewrites each
  // mesh's `visible` every frame. Witnessed by the gated `vehicle` scenario's layer check (its own team rings).
  'selection-ring',
  // GH-943 P3 (T2): the layers no gated scenario shows, so the units/fx probe (`tools/src/perf/webgpu-units-probe.ts`) can read them.
  // Every one is a FLAG that `ThreeRenderer.writeFxLayerVisibility` consults on EVERY frame (the `unitsDebugHidden` pattern), because
  // the managers behind them rewrite their own meshes each frame. A bare `visible = false` would hold only until the next repaint.
  // `trail`          the tunnel trail's instanced mesh (`trail-mesh.ts`).
  // `wreck-soot`     the `WRECK_` twins of the vehicle meshes (`rl_wreck`), the charred textured wreck.
  // `particles`      the four authored-particle instancers (below/above, plain/additive).
  // `tracers`        the tracer batch (`units/fx.ts`'s `TracerBatch`), not the shells.
  // `muzzle-burst`   the modelled muzzle-flash zones and the explosion-burst zones (the collapse flash included).
  // `smoke-plume`    the modelled smoke-plume zones.
  // `collapse-shroud` the building-collapse dust shroud.
  'trail',
  'wreck-soot',
  'particles',
  'tracers',
  'muzzle-burst',
  'smoke-plume',
  'collapse-shroud',
  // GH-1223 slice 1: the ragdolls. See the doc entry.
  'ragdolls',
  // GH-1361 slice 1: the sun-glint lobe on unit glass and gunmetal (`units/sun-glint.ts`). A FLAG `stepSunGlint` consults on EVERY frame
  // before it writes the shared gain uniform, so a hide holds across a repaint (the `unitsDebugHidden` standard). Witnessed by the
  // gated `vehicle` scenario's layer check. Slice 2: the same flag hides the glint on a rain map's ripple rings (`terrain/mesh.ts`),
  // witnessed by the `wetland` scenario.
  'glint',
] as const;

/** The layers `ThreeRenderer.writeFxLayerVisibility` holds hidden every frame. */
export const FX_FLAG_LAYERS = ['trail', 'wreck-soot', 'particles', 'tracers', 'muzzle-burst', 'smoke-plume', 'collapse-shroud'] as const;
export type FxFlagLayer = (typeof FX_FLAG_LAYERS)[number];

export function isFxFlagLayer(name: string): name is FxFlagLayer {
  return (FX_FLAG_LAYERS as readonly string[]).includes(name);
}

export type DebugLayer = (typeof DEBUG_LAYERS)[number];

export function isDebugLayer(name: string): name is DebugLayer {
  return (DEBUG_LAYERS as readonly string[]).includes(name);
}

/** The message a bad layer name throws with. Names the known set, because the
 *  caller is a string in a harness script and a typo there would otherwise be
 *  indistinguishable from a layer that draws nothing. */
export function unknownDebugLayerMessage(name: string): string {
  return (
    `ThreeRenderer.setDebugLayerVisible: unknown layer "${name}". ` +
    `Known layers: ${DEBUG_LAYERS.join(', ')}.`
  );
}
