# The three.js backend: rules, history and measurements

Moved verbatim from `CLAUDE.md` (origin/main `f946bb16`, 2026-10-25) when that file was slimmed to its rules.
The rules distilled from these passages stay in `CLAUDE.md`; this file keeps the measurements, history,
reasoning and superseded statements behind them, unedited. Nothing here has been pruned yet.

<!-- CLAUDE.md lines 368-374, section "The three.js backend" -->

- **The render quality preset** (`packages/render/src/quality.ts`) is
  `high` / `medium` / `low`, applied at the next mission's BOOT, not live.
  `high` is pinned to the constants that existed before the preset and every
  parameter defaults to it, so the golden baselines did not move; `low` drops
  GTAO and SMAA and halves the shadow map. Since Defilade T4 `high`
  also builds a quarter-resolution bloom; `medium` and `low` build none (D8; `medium` off by
  the lead's ruling of 22 Oct pending a GPU-timer measurement).
  **`high` at DPR 2 is best-effort on the Wadi Halam maps (GH-829, the lead's ruling of 12 Nov 2026).** It may run just under
  60 fps there: 16.1-19.2 ms against the 16.7 ms frame budget (M3 Pro, ANGLE/Metal, 1440x900 at DPR 2, parked sandbox force,
  synced readPixels; the free-running cadence with the app loop live read 16.7 ms and 0.0% of 300 frames over 20 ms, but the margin is
  smaller than the machine's load swing). The look does not change to buy it back: no pixel-ratio cap, no SMAA change, no decor LOD.
  Revisit only if holding 60 fps at `high` on Retina becomes a goal. The per-pass profile (no pass dominates; main scene 4.9-7.6 ms,
  SMAA 2.1-2.8 ms) and the vignette fold into `OutputPass` (PR 841, pixel-identical) are in `docs/PERFORMANCE.md`.

<!-- CLAUDE.md lines 632-917, section "The three.js backend" -->

## The three.js backend

**The only renderer since WP-A3.3 (2026-10-04).** The default since Phase D;
the PixiJS backend (`renderer.ts`, `?renderer=pixi`), the `&nomesh` billboard
path, the sprite sheets and the cross-backend harnesses are deleted. The seam is
`packages/render/src/api.ts`, and `main.ts` holds a `Renderer`, never the
concrete class — so the compiler, not a grep, keeps `app` off backend-only
members. three.js arrives by dynamic import from its own entry point, so the
shell paints before it loads. Every VFX is three-only by construction now, and
many comments under `packages/render` still say "ported from `renderer.ts`" or
"Pixi ignores it": those are history. A unit whose GLB fails to load (or a
vehicle GLB with no `wreck` clip, which `loadVehicleMesh` refuses) draws as a
team-coloured proxy box at its footprint beside a `console.error` naming the
file (`units/proxy-box.ts`) -- never as nothing. A deferred buildable whose GLB
is still in flight draws nothing until it lands, and its dock tile says
"deploying" (the lead's ruling, A3.3).

**Design and outcomes** are in `docs/superpowers/specs/`: the migration design
(`2026-08-26-three-renderer-design.md`), the palette GO/NO-GO
(`2026-08-26-phase-0-verdict.md`), phase outcomes B1-B4, the rigged-infantry
design (`2026-08-28-rigged-infantry-design.md`), its verdict
(`2026-08-28-phase-r0-verdict.md`), and the pinned mesh contract
(`2026-08-28-mesh-unit-contract.md`). Read the outcome doc for the phase before
yours; each one records what the next phase inherits.

**Rules specific to this backend, each of which has already cost a bug:**

- **There is no kit mark in the world, on purpose.** A steel plate over the HP
  bar in `OverlayBatch` (plan 2, Tasks 1–3, measured at +0 draw calls) was
  built and shown to the lead at the picture gate, who rejected it on sight:
  *"The mark is ugly maybe it should only show on the icons."* It was reverted
  in a follow-up commit (`38fe0075`), and `packages/render` is `main`'s bytes
  again. Kit reads on the unit ICONS instead — selection chips, the HUD unit
  card, dock tiles, the garage rail — through `kitIconSignHtml`, fed by
  `upgradePrepass.unitKit`. The sign is DOM, not canvas (which is why it drew
  identically on both backends while there were two). Do not reintroduce a world overlay for kit without the lead.
  The glyph on those icons is not the garage bay's own plate-with-bars mark —
  the lead reopened it at G-P2 and settled on 1–3 steel Stars of David with a
  per-level chip border tint (G-P3, `docs/superpowers/plans/2026-09-27-garage-kit-on-icons.md`),
  drawn as SVG rather than a Meshy render so it stays crisp at 8–10 px.
- **`three` may only be imported under `packages/render/src/three/**`**, enforced
  by eslint in `packages/render/src` and `packages/app/src` (non-test), subpaths
  like `three/addons/loaders/GLTFLoader.js` included (a `three/*` pattern beside
  the `three` path, since #574 step 3; before it `packages/app` was not covered
  at all and subpaths were "discipline"). `tools/` is not covered and imports
  three for its harnesses.
- **The colour pipeline is the standard one since Phase 0 (2026-09-14).**
  `renderer.outputColorSpace = SRGBColorSpace`, ACES tone mapping at exposure
  1.0 applied in the composer's `OutputPass`, and every world material a
  `MeshStandardMaterial` (`world-materials.ts`, and `terrain/mesh.ts`'s
  `GroundMaterial`). One sun plus one hemisphere bounce in
  `lighting.ts`, with a 4096² orthographic shadow box that **follows the
  camera** (GH-705, `shadow-fit.ts`, `shadowFit: 'view'` on every preset): refit
  each frame to the view's receivers, its SIZE a function of zoom alone and its
  centre snapped to whole texels, so panning does not crawl; about one screen
  pixel a texel from zoom 0.5 up, where the old once-per-map box was 1.9-6.4.
  Its depth stays the map-wide box's, so off-screen casters still cast, and
  `photographGround` (the minimap) takes the map-wide box. Crater decals carry a
  procedural rim normal lit by the sun, sky and shadow map (`decal-pool.ts`
  `craterHeight`, the `crater-rims` debug layer). **The sun is a SIDE light — `SUN_DIRECTION` `(-0.406, 0.819, 0.406)`,
  the render rig's stated azimuth 135° at altitude 55°, which is the CAMERA'S
  LEFT** (the camera sits at 225° in `dimetric.py`, so its right-hand vector
  points at 315°). The X and Z signs DIFFER and that is the point: a box's
  screen-left face is lit, its screen-right face falls to hemisphere light
  alone, and shadows land on the ground beside a caster instead of straight
  up-screen inside its own silhouette. Do **not** re-derive it from
  `build_lights`' lamp — `rotation_euler = (90−55, 0, 135)` yaws a beam
  already tilted toward `+Y` and puts the light source at 45°, behind the
  subject; that rig convention bug is why every retired sprite sheet had a
  bright top over two equally dark sides (`BLD_WALL` is `limestone.0` on top and
  `limestone.7` on BOTH flanks, identical to the byte -- the sheets are gone
  since WP-A3.3, the rig is not). Settled by the project
  lead on 2026-09-15; `lighting.ts`'s header and the spec's Deviations entry 3
  carry both retired alternatives with their measurements.
  The frame goes through `post-chain.ts`: `RenderPass → FogOfWarPass →
  WorldGTAOPass (half resolution) → bloom (quarter resolution) → OutputPass →
  SMAAPass`; AO, bloom and SMAA are present or not by preset. The corner vignette is
  not a pass: it is the last statement of `OutputPass`'s shader (`vignette-pass.ts`, GH-829),
  pixel-identical to the pass it replaced only because it rounds through half float first.
  **The scene alpha is the FX transmittance (GH-1705 A1).** The translucent FX (particles, tracers, flipbooks,
  smoke plume and screen, collapse shroud, fireball meshes, rain, beam, normal blast rings) blend their alpha as
  `(ZERO, ONE_MINUS_SRC_ALPHA)` and the additive ones (additive blast rings, the support-aircraft glow) as
  `(ZERO, ONE)`, with today's colour factors, through `writeTransmittance` (`fx-transmittance.ts`). The AO
  composite (`AO_COMPOSITE_FRAGMENT`, and the node twin's one term) multiplies by `mix(1, ao, intensity * a)`, so
  a fireball no longer carries the ground's contact shadow, and writes alpha 1. The output pass writes alpha 1 on
  every preset, because `medium` and `low` have no AO pass and the legacy canvas is `alpha: true`. The ground
  photograph forces its alpha bytes to 255 (`opaqueAlpha`). A ground mark, overlay, ring or unit body never
  calls `writeTransmittance`: it keeps alpha 1, and AO darkens it as before. Fog of war is
  `shroud-texture.ts` + `fog-pass.ts` — a depth-reading post pass, not
  geometry. A muzzle flash is a pooled `PointLight` (`flash-light.ts`),
  not a ramp-index shift. `applyPalettePipeline`, `paletteColorNoConvert`, the
  toon ramp materials, the blob shadows and the black fog quads are all
  deleted. Ground decals (`decal-pool.ts`) are albedo RATIOS: each decal's
  colour is divided by the ground tone under THAT FRAGMENT and MULTIPLIED
  (`DstColor * SrcColor`) onto the lit ground, so a crater lip in a building's
  shadow stays in shadow. The divisor has two halves: the tile's own palette
  tone, stamped per decal (`terrain/decal-ground-tone.ts`, `decalBaseTone`),
  and the road and its shoulder, mixed in PER FRAGMENT from the ground's own
  control B through the ground material's shared uniform objects (fix wave
  I-3; `decalRoadMix` is the TypeScript mirror). Dividing by the map's one
  open tone was wrong on every green map (a salmon lip on a dust road, red
  tyre prints on grass); dividing by the road at a crater's CENTRE was wrong
  on every road crater, because the lip ring (0.34-0.60 tile out) lies on the
  road's edge and shoulder -- it drew blue-white, blue multiplied eightfold.
  A decal straddling two TILE tones still divides both by its centre tile's;
  that part is accepted. A pale mark is a ratio above 1, so decals need the composer's
  **HalfFloat** scene target; **the raw-renderer path without the composer is
  not supported** -- an 8-bit target clamps the source to 1 and every pale lip
  disappears.
  **Two rules survive and both still cost a bug if broken.** Vertex colours
  and shader-uniform colours must be LINEAR — `hexToLinear`, and `toGeometry`
  decodes on the way in — because nothing between them and the frame buffer
  will decode them for you. And **ground albedo textures stay `NoColorSpace`**
  while every base-colour map in the game is `SRGBColorSpace`: they are not
  colours, they are a ratio to their own measured mean
  (`terrain/surface.ts`'s `SURFACE_SHADING_EXEMPTION`), and decoding a ratio
  bends the mean it is taken against.
  **The per-pixel palette guarantee is retired, deliberately.** It was never
  protecting much: measured on `main`, a real frame was **24.5%** exact
  palette colours at the force close-up and **11.3%** in a town fight, across
  29,705 and 52,227 distinct colours against a 56-entry palette — so a rule
  that forbade antialiasing, blending, lights, shadows and tone mapping was
  costing the other 75–89% of the frame everything a lit renderer needs. The
  argument and the nine captures are in
  `docs/superpowers/specs/2026-09-14-lit-renderer-design.md`; the palette is
  still the source of every AUTHORED colour (`docs/ART_PIPELINE.md` §2), and
  `pnpm validate:ui` and `pnpm validate:meshes` hold it (`validate:assets`, the
  sprite gate, was retired with the sheets in WP-A3.3).
- **Unit surfaces take per-role roughness/metalness** (`units/unit-surface.ts`,
  GH-705 Task 6, ruled 23 Oct 2026). The GLB's one material is cloned once per
  surface class (cloth, gunmetal, rubber, ...): +0 draw calls and textures,
  +0 programs except one permutation where a metal class drops an MR map. The bakes' own MR maps are flat (roughness 0.797, metal ~0.004), so
  this is the only source of contrast. Metal is capped at 0.45: there is no
  environment map, so a metal surface keeps only the sun's lobe. The
  `unit-surface` debug layer restores today's values; its floors are in
  `golden-diff/baseline.ts`. A scar or running-gear clone keeps the values it was cut with.
- **`units/render-order.ts` is the single source of truth for every
  `renderOrder`.** Read it before setting one. Bands are: **-1 world (mesh
  buildings)**, 0 hull/structures, 0.5 selection ring, 1 turret, 1.5 badge numeral, 2 FX,
  2.5 FX additive, 3 FX-above, 3.5 FX-above additive, 4 overlays, 5 smoke,
  **6 occlusion silhouette**, 7-9 reserved. **Band 10 is retired** — fog of
  war was `FogMesh`, one black quad per unseen tile at the top band, and it is
  a post pass now, so nothing in the scene draws at 10 and "must sit below the
  fog band" no longer constrains anything. The overlay tier sits where it
  does as history: it matched the retired Pixi backend's paint order, and
  nothing has needed it to move. Band -1 is the only one whose value changes
  anything for an OPAQUE mesh, where the depth buffer normally makes
  submission order irrelevant. It was added for the occlusion silhouette's
  stencil mask, back when that silhouette was a solid FILL and a unit body
  stamped the mask only where its fragment WON the depth test -- true only
  once the world had already drawn, and three.js sorts the opaque queue by
  `material.id` BEFORE `z`, so at band 0 the draw order between a unit and a
  building was decided by which GLB finished loading first (measured on
  `beit_sahwan_outskirts`: unit materials 164-167, building materials
  246-250, so units drew first and a tank behind an apartment silhouetted as
  a few slivers). **The outline retired that dependency**: the mask now means
  "a unit's footprint covers this pixel" and is stamped on `stencilZFail`
  too, so no draw order can falsify it. The band stays -- still correct,
  still free, still where a future opaque occluder belongs -- but it is no
  longer load-bearing.
  **The ground decals have two named aliases, not bands of their own.**
  `DECAL_PERSISTENT_RENDER_ORDER` = `WORLD_RENDER_ORDER` (-1) carries
  craters, scorch, oil and rubble; `DECAL_FADING_RENDER_ORDER` =
  `TRAIL_RENDER_ORDER` (= `HULL_RENDER_ORDER`, 0) carries tread and tyre
  prints, so a fresh print lies over an old crater and never over a unit.
  Set them by those names: a "fix" that moves either into an FX band paints
  the mark over the unit standing in it.
- **The occlusion silhouette is an OUTLINE, not a fill** (`units/silhouette.ts`).
  An inverted hull -- the merged silhouette geometry pushed out along a welded
  per-vertex normal by a constant 2.5 SCREEN pixels at any zoom -- with the
  interior punched out by the footprint stencil above. Three things about it
  are counter-intuitive and were each measured, not reasoned. `side` must be
  `BackSide` on the mesh path: `FrontSide` only widens the silhouette where a
  face's normal is perpendicular to the view, which is a razor-thin set of
  grazing triangles half of which are culled, and it photographs as broken
  squiggles rather than an outline. The width must be constant in PIXELS, not
  world units, because `main.ts` clamps zoom to 0.35-2.5. And it is applied in
  the GLB's own object space, so it needs multiplying by `MESH_UNITS_PER_TILE`
  to undo `MESH_SCALE` -- forget that and the outline is a third as thick as
  asked for, which looks plausible and is wrong. (A billboard path dilated
  the atlas alpha instead, with a fixed 0.75 world-unit bias; it went with
  the billboards in WP-A3.3, and its recorded defect -- 75-432 false px along
  a billboard Lavi's hull base -- went with it, retired rather than fixed.)
  Costs no extra draw call over the fill: measured +24 on 310, both ways.
- **Own units in smoke keep their outline** (GH-705, the lead's ruling 23 Oct 2026;
  `units/smoke-outline.ts`, `ThreeRenderer.stepSmokeOutlines`). A living, visible unit of
  the VIEWER's side on a tile with `sim.smokeAt` >= 48/255 (`SMOKE_OUTLINE_MIN`) has its
  silhouette meshes swapped onto a `depthTest: false` copy of the team material, so the
  ring draws at band 6 over the smoke (band 5); enemies never get it, smoke is cover.
  +0 draw calls. **Infantry wear a thinner ring**: 2.5 px tapers to 1.5 px between zoom 1
  and 2 (`infantrySmokeOutlinePx`), because a 2.5 px ring measured 5.0 device px at DPR 2
  and was 32% of a kneeling figure's area; 1.5 px reads 3.0 device px and 23%. Vehicles
  keep 2.5; the behind-building silhouette is unchanged for everyone. Hiding `overlays`
  hides these materials too. The witness is `pnpm smoke-outline:capture` (no gated golden
  scenario lays smoke): the `smoke-outline` toggle A/B must clear a third of the smallest
  of three runs (dense and thin smoke at zoom 1 and 2.5, floors in its source), the quiet
  frame must read 0 px, and hidden `overlays` must read 0 px; it exits 1 otherwise.
- **The smoke screen is a lit, standing billboard** (GH-705 smoke uplift P1;
  `smoke-mesh.ts`). It was a flat feathered disc lying on the ground with
  `depthTest: false`; each puff is now a camera-facing quad that stands on the
  ground (`SMOKE_STAND` 0.9), samples the flipbook's smoke atlas and is lit by the
  same sun (`setLook`), `depthTest` on so terrain and buildings hide it. The quad's
  foot fades out (`smoothstep(-1.0, -0.55, vUv.y)`) so it never shows the depth test's
  hard cut on the ground; `smoke-mesh.test.ts` pins that from `VIEW_DIRECTION`.
  `RenderQuality.fxDetail` (low 0 / medium 1 / high 1; `high` also draws `smokeBillboardGain` 0.8) compiles its noise down.
  Debug layer `smoke-screen` is a flag on `SmokeMesh`; its witness is
  `blast:capture`'s `smoke_eitan` (an opt-in layer: only that subject runs it).
- **Every shot draws a travelling projectile; no line spans the gap any
  more** (PR #342, 2 Oct 2026, the lead: "no need for the straight lines").
  `units/shells.ts` is the whole model — `mortar`/`rocket` arc (GH-145),
  `bolt` (`apfsds`, `autocannon`) flies a short flat streak (GH-149), and
  since #342 `small_arms` and `hmg` fire bursts of short streaks too (rifle
  2 a burst, mg 3; numbers in the PR) instead of `TracerBatch`'s full-span
  ribbon. Who shoots whom is shown by a pulse ring contracting onto the
  selected unit's target, a red outline flash on each hit, and "Engaging:
  <enemy>" on the unit card; the old duel line is deleted. Three things about
  this are worth knowing before touching it. **The flat tracer was never
  absent from direct fire** — the complaint "direct fire has no visible
  projectile" is literally false and substantially true: photographed at
  `ad7ac3d`, a Lavi's `gun_120` drew two dead-straight lines that spanned the
  whole gap on frame 0, did not move for seven more frames, and faded. It was
  a laser that dimmed. **The brief's "~4 frames" was argued down with a
  frame-for-frame A/B and the shipped bolt lives ~13** (30 tiles/s over the
  6.7-tile engagement range measured on `beit_sahwan_outskirts`): at 4 frames
  the streak is longer than its own travel, so it reads as one shape that
  flashes — the identical failure, shorter. **There are two `ShellBatch`
  instances**, and they differ in exactly three things, none per-shell:
  `depthTest` (off for the arc, which flies 88 lift px up and was measured
  drawing behind a one-storey house; ON for a bolt at 9, where a building in
  front SHOULD hide it and cannot be in the way anyway, since direct fire
  needs LOS), the band (3 vs 2), and the colour pair. Which one a round goes
  to is `SHELL_PROFILES[kind].indirect`, read once through `isIndirectShell`.
  **Since GH-250 a `missile` (`atgm`, `rpg`, `heat`, `he` — the unguided rocket pods) is a `ShellBatch`
  round**: it flies `units/missile-fx.ts` — body, glow and smoke trail, three
  meshes over one flight list. Its flight time is the sim's own, to the tick:
  `PROJ_SPEED` is COPIED into `units/missiles.ts`, never exported, and a test
  pins the copy against `tuning.ts` as text. Top-attack is a named weapon set
  (`TOP_ATTACK_WEAPON_IDS`, today only `spike_atgm`), not a class. The trail
  has its own pool because `ParticleSystem` has no height, and a puff laid at
  apex or rotor height would drop to the ground. The HEAT impact is
  `data/vfx/missile_impact.json`, thrown on the FRAME clock where the round
  visibly lands (the `shellHasLanded` rule), with its light and shake × the
  landing's `scale` (1 for a hit, 0.5 for an APS intercept), not ×
  `impactPower`. `pnpm atgm:capture` is the instrument, with a `missiles`
  toggle floor and a flash reading, and the lead judges its `flip-<id>.html`
  pages, not the stills.
  **A Grad rocket (`rocket`, not `mortar`) lays smoke along its real arc too**
  (GH-85, `data/vfx/rocket_trail.json`): `MissileFx.layShellTrails` puts
  `emitAlongShell`'s puffs into the SAME lifted `TrailPool`, flagged `PUFF_ROCKET`
  so they wear the rocket look, and the same sprite mesh draws them -- no new
  mesh, material or GPU resource, and +1 draw call only while a puff lives (the
  missile sprite mesh was hidden at zero puffs; 0 more if a missile trail is
  already drawing). A mortar bomb is unpowered and leaves none.
- **Bloom and the flipbook (Defilade T4, GH-705, 2026-10-21).** Bloom
  (`three/bloom.ts`) is three's `UnrealBloomPass` slotted after AO and before
  `OutputPass`, on the HalfFloat SCENE-REFERRED buffer: threshold 1.0
  luminance, strength 0.5, radius 0.35 (D1), its targets at a quarter of the
  drawing buffer per axis on `high`/`medium`, absent on `low` (D8). Only an
  effect that is told to exceed 1.0 blooms: the HDR gains live in ONE table,
  `units/hdr-gains.ts` (D2, D9), applied to palette-key colours, never a raw
  hex. `pnpm perf:bloom-census` holds every map's quiet frame under 0.9 (quiet frames only); the
  `bloom` debug layer flips the pass's `enabled`. The flipbook
  (`units/flipbook-fx.ts`) is one GPU-aged instanced billboard pool drawn by
  two meshes: soot and dirt at band 5, depth-tested, and fire at 5.5 with
  `depthTest: false` (see `render-order.ts`). It samples two Blender-baked
  8x8 atlases, `assets/textures/vfx/flipbook_{fire,smoke}.png` (channels are
  DATA: R density, G/B gradient, A heat; `NoColorSpace`, no premultiply),
  made by `tools/vfx/bake_flipbook_atlases.py` with hand-rolled noise, two runs
  byte-identical (D7). Recipes are DATA: an emitter's `flipbook` array in
  `data/vfx/*.json` (five today), and while it spawns it REPLACES the
  emitter's `mesh_burst`, `mesh_plume` and `smoke_puff` layers (D6) on shell
  and missile impacts and vehicle kills. A vehicle kill drops its tan
  collapse shroud for the flipbook's soot column (D5); building and tunnel
  collapses keep theirs. Until both atlases load the old layers draw, so a
  kill never draws nothing. A kill's column is OIL (smoke layer `oil` 0..1,
  a negative tint in the shader, GH-705 P2): near-black soot, a flickering
  ember glow in a young puff's dense lower core, and a sun-side grey crown
  (`FLIPBOOK_OIL_CROWN`); its embers are a fourth layer type, `spark`, an HDR
  ballistic dot in the fire pass (x `HDR_GAINS.sparks`). At `RenderQuality.fxDetail`
  0 (`low`) spark layers are skipped and a layer with `low_fraction` spawns
  `ceil(count * low_fraction)`. Witnessed by `pnpm blast:capture`'s `bloom` and
  `flipbook` toggle floors; see `docs/PERFORMANCE.md`, "Defilade T4", for
  cost and the two open items (the `aftermath` frame's muzzle-light bloom,
  and the unwitnessed muzzle-mesh gains).
- **An arcing round is `vfx.fire`/`vfx.ember`, not `vfx.tracer`** — the new
  `RendererOptions.shellColors`. A landing
  mortar bomb or Grad rocket also throws `data/vfx/shell_impact.json` through
  the same `spawnCollapseFx`/`mesh_burst` path a building collapse uses, at
  `impactPower` 0.3/0.45. That fires off the FRAME clock (`shellHasLanded`),
  deliberately not off the sim's own `impact` event, which resolves on a
  different clock and would put the fireball where the bomb visibly is not.
  Note `screen_shake` in `vfx_emitter.schema.json` is still read by nothing —
  `emitters.ts` types it and no backend consumes it.
- **A hostile DIRECT round (bolt, rifle, mg) is the hostile TEAM colour, lifted to its own kind's own-side
  luminance (GH-941).** `shellStreakHex` (`units/fx.ts`) draws `teamColors[HOSTILE_COLOR_SLOT]` (red, and the
  player's colour-vision variant of it) for the other army instead of the pair's `vfx.ember`. Bloom thresholds
  LINEAR LUMINANCE, so a red at the 4x gain sits under 1.0 and drew with no glow while the lime own tracer
  bloomed: `hostileStreakGain` (`units/hdr-gains.ts`) scales the hostile colour to the own tracer's luminance.
  The kind gain (rifle 0.45, mg 0.6) multiplies both sides afterwards, so every kind matches its own kind's
  own-side streak. Arcing rounds (mortar, rocket, grenade) keep ember (GH-149); the flat tracer is unused by any
  shipped unit. Witnesses: `tools/src/perf/aa-tracer-capture.ts` (`--pair=aa|mg`).
- **Overlays scale with zoom, and that is faithful.** HP bars look enormous
  zoomed in, as they did on the retired Pixi backend, which scaled its whole
  `world` container by `camera.zoom` (verified side by side before it went).
  Not a bug; changing it is a design decision.

<!-- CLAUDE.md lines 1209-1215, section "The three.js backend" -->

- **`preserveDrawingBuffer` must stay off** in shipping code. Canvas readback
  therefore returns black — that is correct, not a broken renderer. The
  sanctioned way to photograph the scene from inside the renderer is a RENDER
  TARGET readback (`ThreeRenderer.photographGround`, shell Phase 2 Task 15:
  render into a `WebGLRenderTarget`, resolve it through three's own
  `OutputPass`, and `readRenderTargetPixels` it) — a different buffer, always
  readable, and it needs no `preserveDrawingBuffer` at all.

<!-- CLAUDE.md lines 1554-1587, section "The three.js backend" -->

- **The cross-backend Pixi-vs-three diff is gone** (`golden-diff-gate.ts`,
  `expected-differences.ts`, `pnpm golden-diff:compare`, deleted in WP-A3.3).
  It was report-only from 2026-09-02, when the lead retired its pass/fail
  ("retire cross-backend and rebuild it as three-vs-three") after the mesh
  flip put every scenario 1.8x-2.3x over budget with no regression behind it.
  The one lesson worth keeping: cross-backend could not discriminate the
  scatter defect from its fix at all (1.945% buggy vs 1.937% fixed) while the
  same-renderer comparison separated them 34x -- which is why the gate is
  three against a committed three baseline. Full account:
  `.superpowers/queue/golden-diff-red-report.md`. Capture conditions must still
  be stated with any visual number -- screenshot downscaling and a font-load
  race once read 6.5x high, and the OS mouse cursor can leak into a capture.
- **Selection is a ground ring, and HP bars are conditional (A4, GH-186).**
  The ring is `units/selection-ring.ts`: one mesh at order 0.5, depth-tested but
  not depth-writing, drawn in team colour via `teamColors[side]` (so it follows
  colour-vision variants) with a `shadow.1` halo. Ground vehicles get a
  hull-aligned ellipse centred on the hull box (`ELLIPSE_BY_TYPE`); everything
  else gets a circle (`RADIUS_BY_TYPE`). **Both tables are GENERATED** by
  `tools/src/perf/unit-footprints.ts` -- never hand-edit them. `dozer_d9` is
  forced to `light` by `RING_CLASS_OVERRIDE`. Grid tiers are 4x4, then 6x6 above
  0.72 tile, then 7x7 above 1.28; those thresholds were LOWERED until a ring at
  either boundary buries under 0.02 wu (`ring_burial.test.ts`) -- do not widen
  the 0.02. Rings are cached per slot, keyed by entity id, and rebuilt after
  0.05 tile of movement or 2 degrees of turn; `refreshSurface` invalidates the
  cache. Moving rings on relief cost about 0.9 ms per 100 -- the lead accepted
  it ("Cache + accept", `docs/PERFORMANCE.md`). The fallback flat ring
  (garrisoned units, or overflow) wears the same team colour (VR-34; it took
  the group colour, or lime, until the chrome register). The `overlays` debug
  layer hides `selectionRingGroup`, never the mesh. HP bars draw only for a
  unit that is damaged, selected or hovered, with a 1 px `shadow.1` frame at
  alpha 1.0. **Captures ASSERT no selection and no hover**, so no gated
  scenario photographs a ring or a hover bar: the ring has no gate witness, by
  ruling.

## The rain and the wet light (GH-871 P4)

The wetland's air: `rainLight`, the falling rain, the ladder, reduced motion, the KDF rain rim and the instruments that measure them.
The ground, control C and the ripples are in `terrain-rendering.md` ("The wetland theme (GH-871 P4)"); the as-built record, pins and
cost tables are the spec's section 14. All of it keys on ONE switch, `RendererOptions.weather === 'rain'`; a renderer built without it
never calls into `three/weather.ts`, so a shipped map's light, haze, shadow map and draw list are today's.

- **`rainLight(lights, preset, resolve)` (`three/weather.ts`) is pure and three-free.** It takes the RESOLVED lights (`DAY_LIGHTS` itself for
  day, `presetLights(row)` for dawn and dusk, not a `LightPreset` row: `day` is not built from the table), keeps the sun's DIRECTION (rain
  at dawn is still dawn) and returns the sun x `RAIN_SUN_SCALE` 0.46 in `overcast.0`, the fill x `RAIN_FILL_SCALE` 1.5 (on every preset,
  ruling Q2), the sky key `overcast.1`, `sun.shadow.intensity` `RAIN_SHADOW` 0.45, `hazeFar` `RAIN_HAZE_FAR` 0.26 on every preset, the haze
  key `overcast.1` (it overrides dusk's own `dust.1`) and `hazeLow` `RAIN_HAZE_LOW` 0.10. Open-ground irradiance `(sunI x sun.y + hemiI) / pi`
  goes 0.964 -> 0.741 on `day`. **A mission's `lightOverride` is applied AFTER it: the mission wins.** The constructor builds the Vector3.
  The shadow map steps down once and floors at 1024 (`rainShadowMapSize`: 4096 -> 2048, 2048 -> 1024, 1024 -> 1024); it is the one saving
  the cost budget nets out. `hazeLow` is compiled into the fog pass's source (`createFogPass`, shared by the constructor and the
  `theme-identity` harness), so the shipped fog program is byte-identical. The haze, the rain colours and `uWetSky` all scale by
  `hazeRadiance` of the lights the scene is lit by.
- **The rain is ONE instanced draw** (`units/rain-batch.ts`, `units/rain-maths.ts`), built lazily by the first `frame()` after the terrain
  exists, only under rain and only when the preset's `drops > 0`. Each instance owns a static seed (`dropSeed`) and the vertex shader ages
  it from a time uniform; the base geometry holds a STREAK quad and a SPLASH quad, so a drop and its ring are one instance. The shader is a
  GLSL copy of `rain-maths.ts` built from the same exported constants, never retyped literals. Fall 4.0 wu/s through 6 wu, slanted 14
  degrees in a breeze (GH-940; it was 12) down-wind on the foliage sway's axis, and gusted (the wind bullet below); a streak is 0.42 wu long, `RAIN_STREAK_CSS_PX` 1.5 CSS px wide at every zoom
  (`streakWidthWorld`, rewritten per frame from zoom and DPR), alpha 0.28; the splash ring grows 0.05 -> 0.20 wu over 260 ms, alpha 0.5
  -> 0, floating 0.04 above the ground, with a bright impact core for the first 35% of its life (GH-940: it was 0.04 -> 0.10 over 150 ms at
  0.35, a 4 px speck at zoom 1 that the lead could not see). Colour is `overcast.0` (streak) and `overcast.1` (splash) linear x `hazeRadiance`: the largest
  channel is 0.4331 on day, under `RAIN_COLOUR_CEILING` 0.9, so it never blooms and `hdr-gains.ts` has no entry.
- **The time is the SIM clock.** `uFall = mod(4.0 x presentationSimMs/1000, 6)`; nothing in the rain or ripple path reads
  `performance.now()`, `Date.now()` or accumulated `dtMs`. A repaint at zero elapsed time reads the same uniforms and a pause freezes the
  rain mid-air. A drop lands on ONE fixed point and repeats it every 1.5 s (the spec's formula); a re-hash per cycle is a GLSL change if
  a pattern ever shows.
- **The lattice period is CONTINUOUS, the window is never clipped to the map, and the density is held by a keep fraction.** (R-7 said the
  period snapped to {8, 16, 32, 64} and "a P step reshuffles": both are SUPERSEDED by S-L2 ruling 2; the map clip is SUPERSEDED by GH-940.)
  A drop's landing point is world-anchored modulo `P`: `x = lo + mod(seed.x P - lo, P)`, inside a `P` window centred on the box of landing
  points the screen can see (`windowLow`). `P` is the side of the box (`footprintExtent`: zoom, viewport and the map's highest ground only,
  grown toward the camera by `rainReach(maxGround)`, `(6 + g) / tan(elevation)`, and on the two sides the slant reaches toward (+x, -z) by
  the strongest gust's head offset `RAIN_SLANT_OFFSET x sqrt(1/2)`), clamped to `[RAIN_PERIOD_MIN 8, RAIN_PERIOD_MAX 320]`, `RAIN_PERIOD_PAD` 1.
  **It is never a function of the pan** (a pan slides the window and moves no drop). **No term reads the map** (GH-940): the box is not
  clipped to it and `rainKeep` has no map argument. Until GH-940 the box was clipped to the map plus 8 tiles, the period capped at 64, and the
  shader removed every drop whose landing point was off `[0, W] x [0, H]`: a dimetric map is a diamond, so the corners of the screen are off
  the map at EVERY focus at game zoom, and the lead saw Ein Qasab II's corners and its backdrop dry (the cause was found by a before
  capture, and `rain-coverage.test.ts` is the guard). A zoom SLIDES the pattern (`s x P` moves with `P`). A pure per-instance keep seed
  (`dropKeepSeed`, tile-hash streams 9973/16183) and `uKeep = min(1, F x P^2 / A)` (`rainKeep`; `A` = `footprintAreaInView`, the mean over 8
  heights of the fall of the footprint's area, clipped only to the period window, memoised by `RainKeepCache`) hold the on-screen count at
  `RAIN_DENSITY_FRACTION` 0.22 of the preset total at every zoom AND every focus: the shader collapses an instance whose `aKeep >= uKeep` FIRST,
  with every varying written before the exit. `A / P^2` is scale-free, so the count is the same at the 0.35 floor as at 2.5 (about 1,320 at
  high, with the same 0.184-0.225 ceiling at the highest zoom over raised ground). A screen wider than about 2,600 CSS px at the 0.35 floor
  would meet the 320 cap and thin at its far corners.
- **The splash stops at the map edge, the streak does not.** The vertex shader removes a SPLASH whose landing point is outside
  `[0, W] x [0, H]` and fades one within `RAIN_EDGE_FADE` (0.5 tile) inside it (`mapEdgeFade` is the pure mirror): a ring needs ground to lie on, and
  past the map the height texture is clamped to its edge. A STREAK is drawn wherever it lands, falling to the clamped edge height (hidden by the
  depth test where the backdrop rises above it).
- **The wind (GH-940), presentation only, on the sim clock.** `rainWindScale(t)` (`rain-maths.ts`) multiplies the slant's TANGENT: 1 + a slow
  meander of +-0.2 over 8.3 s + up to 0.9 at the peak of a gust, so the slant runs 11 to 28 degrees (0.8x to 2.1x of tan 14). The gust is the
  FOLIAGE'S OWN (`sway.ts` `gustFactor(t, true)`, every 11 s, 2.5 s wide), so the reeds lean hardest while the rain slants hardest. The batch writes
  it as `uWind` once a frame from `presentationSimMs / 1000`; the shader derives the path's sine and cosine from the scaled tangent. The wet sway
  amplitude is x2.2 (was 1.5) and its gust 3.0 (was 1.8). Reduced motion stills the rain and leaves the sway rule as it was.
- **The draw (S-5).** `RAIN_RENDER_ORDER` is a named ALIAS of `FX_RENDER_ORDER_ABOVE` (band 3, the decal-band pattern): over units and decals,
  under overlays (4), smoke (5) and the silhouette (6). Transparent, `depthTest` ON (a roof in front of a drop hides it; the fog pass
  shrouds a streak by the ground behind it), `depthWrite` OFF, `castShadow` false, NO `normal` attribute. It is out of the AO pre-pass and
  the shadow pass **by omission** (no normal, no cast) **and by its material** (`isAoOccluder` also requires an opaque, depth-writing
  material; the attribute alone does not raise the AO count, an opaque depth-writing material would), and `rain-batch.test.ts` counts the
  draws through three's own render lists ({main 1, shadow 0, ao 0}; the harness proves it can see a shadow or AO draw first). It is
  +1 draw call and +24,000 triangles at high, 0 on a dry map. **It is hidden in `photographGround`**: the minimap's photograph shows
  the wet tones and the water but no streaks, and the mesh's visibility is restored to what it was.
- **The height texture.** An R16F texture, 4 texels a tile (74 KB on 48x48), baked from `groundWorldY` at the first build and after every
  terrain rebuild (`rainHeightStale`), round-to-nearest to half float, under 5 ms (best of five 2.2-2.9 ms on `ein_qasab`; the test
  flaked once in a full parallel run at load 45-76 and passes alone). A drop lands where the ground IS, sampled at the landing point.
- **The ladder.** `RenderQuality.rain = { drops, ripples }` (no `openPuddles`: the lead removed the open-ground puddle at S-L1). Shipped:
  `high` 6000, `medium` 3500, `low` 525 drops with `ripples: false`. `RAIN_LADDER = [1, 0.6, 0.35, 0]` is the order a preset's `drops`
  steps through when it is over its cost budget (`rainLadderDrops`); a step is a one-line edit to the preset's `drops`, committed with
  its measurement and `Was drops <n>`. `low` took two: 1500 -> 900 (S-C, loaded run) -> 525 (final tip, quiet machine, NOT re-measured).
  `medium` took none, because its rain row (-0.4 / -0.6 ms) could not close the gap: **the dominant cost is the wet GROUND program, not the
  rain** (below). A preset with 0 drops builds no batch; an absent `quality.rain` reads `high`'s (`rainQualityOf`).
- **Reduced motion.** `reducedNow = opts.reducedMotion?.() === true` is asked ONCE a frame, live, at the top of the wet writes; the rain
  mesh is visible only when `!rainDebugHidden && !reducedNow` and the ripple amplitude is 1 only when `ripplesAllowed() &&
  !ripplesDebugHidden && !reducedNow`, so **showing a debug layer never turns motion back on for a player who asked for none**. The
  wet ground, the light and the haze stay, and the foliage sway follows the shipped rule (neither added nor removed). The test uses
  literal oracles (fall 1.2, ripple time 1.8 s at 37 ticks, the wall clock mocked forward).
- **The KDF rain rim (PR 914 ruling 1; presentation only; it REPLACED the flat lift of S-L2 ruling 3).** `WET_SURFACE_PARAMS`
  (`units/unit-surface.ts`) is built from `SURFACE_PARAMS` and rain films every surface: cloth 0.92 -> 0.80, armour 0.78 -> 0.52, plate
  0.70 -> 0.48, gunmetal 0.42 -> 0.32, every other class and every metalness unchanged (the 0.45 cap holds). It also carries the switch
  `kdfRim: true` (ABSENT from the shipped table; a switch, not a parameter): `figureRimFor(table, faction)` is true for `'kdf'` on a table
  that has it, `mesh-unit.ts`'s two call sites pass it to `surfaceMaterialFor`, and the clone becomes a rim variant (`units/rain-rim.ts`):
  `totalEmissiveRadiance += uRimColor * uRimGain * pow(1 - saturate(dot(normalize(normal), v)), uRimPower)` with `v = isOrthographic ? (0, 0, 1) : normalize(vViewPosition)` (three's own view vector in `lights_fragment_begin`: the game camera is orthographic, and `normalize(vViewPosition)` on it skews the rim toward the screen edges, about 20 degrees at the 0.35 zoom floor), injected
  after `#include <emissivemap_fragment>` (the declarations after `#include <common>`). Colour `overcast.1` linear, power 3
  (`RAIN_KDF_RIM_POWER`), gain `RAIN_KDF_RIM_GAIN` (`weather.ts`; 0.6, picked at look4: the smallest gain that reads as a rim without frost, 0.2 and 0.4 nearly invisible, 0.9 frost; **no gain 0..0.9 clears dE 15.6 on road or water**, the rim lights grazing edges only, see the spec's 14.6 item 7). The rim is a thin
  soft edge on the outline (a sphere's mean factor is 0.1, 4% of its area is at or over 0.5) and gives the middle of a figure nothing, so
  camouflage, faces, helmets and team colour read as they did at S-L2, the look the flat lift (emissive `overcast.1 x 0.4` on every texel,
  flat pale grey-blue ghosts) had washed out. **The uniforms are ONE shared set** (`rimUniforms()`), so one `.value` write moves every figure:
  the `unit-surface` debug layer sets the gain to 0 and back (the knob's value is stashed, idempotent both ways), and
  `ThreeRenderer.debugSetRainRim(gain)` / `debugRainRim() {gain, power, built}` (concrete class only, never `api.ts`; a non-finite or
  negative gain throws) is the capture knob. **Compile-time variant**: the clone has its own `customProgramCacheKey`
  (`rl-unit-rain-rim`) and the memo key gains `/rim`; a dry renderer never builds one (programs, materials and the three shipped digests are
  today's). The wounded copy (`wounded-read.ts`) CHAINS the source's `onBeforeCompile` (`Material.clone` does not copy it), so a wounded KDF
  copy under rain keeps the rim and the floor and carries both program keys. The silhouette outline is a separate `MeshBasicMaterial` and
  does not interact. Vehicles, enemy and civilian figures are not rimmed (`ugv_recon_dog` is catalogued `kdf` and is). The model
  is `tools/src/wet-unit-rim.test.ts`; the flat lift's calibration test was removed with it.
- **The rain uniform is light khaki (GH-3111; the lead, 24 Dec 2026: "A, light khaki", brightness 8, colour x1.6).** It replaces the
  values and the per-channel lines of the next entry, whose reasoning still holds. Six times each channel clipped red first and drew the
  olive cloth mustard, so `RAIN_KDF_EXPOSURE` 8 and `RAIN_KDF_CONTRAST` 1.5 now run on the texel's LUMINANCE, and the colour follows it in
  Oklab with a and b times `RAIN_KDF_CHROMA` 1.6 (`lightnessOps`, `RAIN_LIGHTNESS_GLSL` in `units/rain-rim.ts`). A colour that would pass 1
  is divided by its largest channel; a texel the curve would darken is scaled whole. `uRainChroma` and `uRainPlainExposure` join the
  shared uniforms and go to 1 with the others when the `unit-surface` layer is off. **Dusk keeps the per-channel lines to the byte**; both flavours share a program key,
  safe because one renderer only builds one.
  **A part with no texture takes 6, not 8** (`RAIN_KDF_PLAIN_EXPOSURE`): the flat gunmetal of some rifles, pouches and radios came out
  near-white at 8 (`#EEF9F3`) and is `#C3CEC9` at 6 (`#BECFC7` before the khaki). By `USE_MAP`; a node graph decides when it is
  built. A merged team's textured and flat parts are two meshes in every shipped file (the textures are double-sided, the flat parts not),
  so `USE_MAP` settles it there too; `vRlLook.w` is for a merge that ever holds both. Flat skin and wood do shift under the khaki
  (`#A87262`, `#96703C`: pinker, and yellow to orange). Not by role: a textured rifle stays dark under the khaki (Oklab L 0.34 to 0.75), and
  textured pouches on the old curve would be the old mustard beside khaki cloth. Measured on the legacy renderer (`ein_qasab`, textured teams, zoom 2.5): colour strength
  on grass 1.01 of the dry green map's (was 1.22; 10 teams), figure pixels at dE >= 15.6 on road / water / grass 65 / 69 / 59% (were 61 / 65 / 53).
  The node renderer was not photographed: `rain-rim.node.test.ts` runs BOTH program texts as numbers (`glsl-eval.test-support.ts`) and holds
  them together over 216 colours. `selectLt` once a channel made the node builder emit the treatment three times; the 0-or-1 blend does not.
- **The KDF exposure and contrast (cheap-wet follow-up, readability; presentation only; its values and lines are the entry above's now).** `RAIN_KDF_EXPOSURE` 6 and
  `RAIN_KDF_CONTRAST` 1.5 with the rim OFF (`RAIN_KDF_RIM_GAIN` 0; the lead's ruling of 1 Nov 2026, the subtler of 6 and 8) are two more
  lines in the same rim material, BEFORE lighting (`diffuseColor.rgb = min(diffuseColor.rgb * uRainExposure, 1)`, then
  `pow(., uRainContrast)`), on the same shared uniform set (the `unit-surface` layer sets them to 1 and back,
  `ThreeRenderer.debugSetRainRead({rimGain, rimPower, exposure, contrast, chroma, plainExposure})` / `debugRainRead()` are the capture door). Why: the KDF
  camouflage texture is a tan-and-green pattern the rain's light and the wet table crush to near black, and **the CIEDE2000 floor 15.6
  cannot be reached on the mean or the darkest 15% against the wet road (L* 19) or the marsh (L* 10) by anything short of a pale
  ghost**: pure black is at most about 13.7 from that road, the darkest 15% is at 11.7 (road) and 7.0 (water) already, and a lift only
  moves it TOWARD the ground. Measured (`_coord/wet-theme/p5-read-v2/`; road / water / grass, P4 as shipped = rim 0.6, then now): the share
  of figure pixels at dE >= 15.6 against the pixel behind them 31 / 26 / 64% -> 41 / 47 / 58%, per-pixel median dE 11.2 / 8.8 / 22.7 -> 13.2 /
  14.6 / 19.7; **three readings get worse**: the darkest 15% (11.1 -> 9.4, 6.6 -> 5.7, 28.4 -> 26.8) and the mean on water and grass (11.8 -> 8.2,
  15.4 -> 13.1). The measure: `pnpm ground:capture --stops=road,water,grass --read=...` then `tools/src/perf/wet-readability-report.ts <captures
  dir>`; **a figure's pixels are those that differ between its frame and the same view with the units hidden** (rain and the sun's shadow off,
  so the mask follows each treatment's own frame and drops figure pixels within 10 levels of the ground: a ~5% smaller denominator for the
  treatments that leave the figure darkest), and **a squad that has moved cycles through six poses under repeated `frame(1, 0)`** (cause not
  found), so every treatment is six samples. Do not score a treatment with a detector shaped for it.
- **The wet ground program tiers (cheap-wet follow-up).** `RenderQuality.rain.ground` (`full` high, `lite` medium, `minimal` low) picks
  a `WetProgram` (`terrain/mesh.ts`'s `WET_PROGRAM_TIERS`): the rim as the mask's derivative (`gradient`, P4) or a constant (`mask`) or
  off, the ripple code in or out, the roughness table (`full`) or the water's alone (`water`). Compile-time terms with their own
  `customProgramCacheKey` (`rl-ground-wet-rim-<r>-rip<0|1>-rough-<r>`), `full` = `rl-ground-wet` byte for byte; `CHEAP_WET_GROUND_LANDED`
  (`weather.ts`) is true and `tools/src/wetland-listing-guard.test.ts` pins the tiers. **What it cost, term by term, is below the
  noise of the P4 instrument** (`perf:fx --pairs --probes=`, docs/PERFORMANCE.md "Wetland cheap wet"): the rain batch is half of medium's
  wet cost and scales with the on-screen streak COUNT (not width, depth test or discard), the ground program the other half.
- **The density instrument is `pnpm ground:capture`** (`tools/src/perf/ground-captures.ts`, pure half `ground-captures-plan.ts`). Every
  frame carries `preset`, `zoom`, `tick`, `drops=` (on screen), `P=` and `total=` on its printed line and in `cost.json`; `onScreenDropCount`
  mirrors the shader's keep and edge cull. Options: `--reflect`, `--wade`, `--quality=high,medium,low` (one boot per preset, read back
  and fail loud), `--ticks=<n>`, `--motion=reduce`, `--clip=<s>`, `--stops=road,water,grass` (a squad ordered by a sim `move` Command, never
  a state write), `--zooms=`, `--vehicle[=marker]` (the first living side-0 wheeled non-air, non-soft hull; a `technical` is soft and never
  sprays), `--rim=<g>[,<g>...]` (needs `--stops`: each stop frame is repainted at each rim gain, named `<map>-squad-<kind>-rim<g>`, the
  gain read back off the shared uniform and a renderer with no rim material fails loud). Each option reads back what it asked for and fails loud, and a frame is only comparable with one from the same GPU backend.
- **The cost instrument is `pnpm perf:fx -- --breakdown --maps=ein_qasab,wadi_halam_basin --presets=high,medium,low`**
  (`tools/src/perf/fx-cost.ts`, pure half `fx-cost-plan.ts`; rounds interleaved so the basin shares the machine's drift). Configs: `rain`,
  `wet`, `marsh`, `ripples`, `wet-all`, `wet-program`, `shadow-full`. `wet-all` only zeroes the wet UNIFORMS and hides the rain, so the compiled
  `THEME_WET` program still runs in both arms: **`NET (layers)` therefore understates the wet cost and carries no budget**.
  `wet-program` strips the define (and hides rain and ripples) and recompiles; **`NET (total wet)` = (baseline - wet-program frame) -
  (shadow-full frame - baseline)** is the figure the budgets +1.0 / +0.7 / +0.4 ms (high / medium / low) apply to. Its scope excludes the
  rain light, the wet sway program and vehicle mud (they stay in both arms). A config with nothing to act on (a layer on the dry basin)
  prints `n/a (<reason>)`, never 0.00. The tool compares unrounded floats, so a reading AT the budget at its 0.1 ms resolution prints
  OVER. `--burn=2` (two extra frames per rAF) is the cadence check's falsification: 50.0 ms median, 99% of frames over 20 ms, against 16.70
  vsync-bound. NOT measured by the tool: program count, texture count, the height-bake time.
- **The cost verdict, plainly: `medium` is OVER budget, and `low` is at or just over, on the final tip at a quiet load (3-5).** NET (total
  wet) high 0.20 / 0.50 / 0.20 (<= 1.0, within); medium 0.50 / 0.90 / 1.00 (<= 0.7, OVER at z1.6 and z2.5); low 0.50 / 0.50 / 0.40 at 900
  drops (<= 0.4), before the unmeasured 525 step. An earlier run at load 18-77 had read medium inside budget; the quiet machine did
  not reproduce it. Do not take a ladder step to fix it: the standing wet GROUND program is the dominant row (-0.6 / -0.7 / -1.0 ms on
  medium) and the rain row cannot close the gap. The options are the lead's (spec section 14.6).

## Look uplift L1: environment lighting (GH-943), SHIPPED ON 2 Nov 2026

Spec: `docs/superpowers/specs/2026-11-01-look-uplift-design.md` §2 and §7. The lead judged the mock on 2 Nov (`_coord/look-l1/mock/sheet.png`, three columns: today | census-solved | approved starting hemisphere) and shipped the **middle** column. **ON by default.** `&envlight=0` (app: `environment-flag.ts`; renderer: `RendererOptions.environmentLight === false`) draws the pre-L1 frame and stays as an A/B tool: no registry, the shipped hemisphere, the shipped surface tables by identity.

- `EnvironmentRegistry` (`three/environment.ts`): a CPU sky gradient from the preset's palette keys (sky key overhead, sun key at the horizon, `dust.4` below, no sun disc), through `PMREMGenerator.fromEquirectangular`, painted again into the SAME render target when the preset changes (so a clone cut earlier sees the new sky).
- **Per material, never `scene.environment`.** In three 0.186.1 a material with no `envMap` and a scene environment reads one global `environmentIntensity`. The registry sets `material.envMap` and `envMapIntensity` per CLASS (`environment-classes.ts`: one table, `envSpecFor` throws on a class it does not list). Ground, decals, smoke, FX and the backdrop never get one: an exact zero. Producers tag a class in `material.userData.rlEnvClass` (rides `clone()`; only written when the surface table is an environment table, so a flag-off clone is untouched); `ThreeRenderer.adoptEnvironment` hands each template's materials over. Untagged materials take their template's fallback class. `decor-sand` (flat ground litter) is `ground`: given an environment it washed pale beside a ground that has none.
- Values: unit metal 0.6, dielectric 0.3, building 0.2 (approved); glass 0.6 and prop 0.3 (my picks, shipped with the middle column). Metal cap 0.45 -> 0.7 (`withMetalCap`, memoised per base table so loaders compare by identity). Hemisphere per preset is `ENV_HEMISPHERE_INTENSITY`, SOLVED by the quiet-frame luminance census, not set by eye: with the ground exempt the ground-dominated frame needs **0.70 / 0.82 / 0.65** (was 0.75 / 0.9 / 0.7), NOT the approved starting 0.5 / 0.6 / 0.47 (`ENV_HEMISPHERE_START`), which darken the frame 9 / 3 / 10%. The haze, rain, water and smoke read `resolvedLights.hemiIntensity`, so they follow the scaled value (haze tint -2.6% on day).
- **Gates** (`tools/src/golden-diff/baseline.ts`): an `environment` layer check on `quiet`, `open-ground`, `vehicle`, `kitted`, `relief` and `aftermath`, and a new gated scenario `fogged` (`FOGGED_SCENARIO`: `vehicle`'s map and tick at zoom 0.5, panned into the shroud, haze and off-map fade) with `environment`, `fog`, `haze` and `units` checks. Floors are a third of the smallest of three bit-identical runs of `relief-read-signal.ts --layers=environment`, each watched red with `EnvironmentRegistry.setEnabled` made a no-op (0 px / 0.0000). `fogged`'s falsifier is `tools/src/perf/env-doublecount.ts`: every `envMapIntensity` doubled moves it 87 px / 0.3183 against ceilings of 40 px / 0.004. **`fogged` has no baseline yet**: CI's `visual` job is red (exit 1) until the post-merge bless, like `aftermath` and `kitted`. Do not bless from the branch.
- **Known gaps** (untagged, so no environment): the garage view, the campaign board and menu diorama materials built outside `ThreeRenderer`'s template path, tunnel props, garrison banners, proxy boxes, and the field-works. Support aircraft (`SupportAircraftManager.materials()`) and swarm drones (`SwarmBatch.envMaterials()`) are adopted under `unitDielectric` throughout, so their metal parts do not get the metal class.
- **N3, a known gap of the `environment` debug layer.** It toggles only REGISTERED materials. Scar, running-gear, wounded and death-fade clones are cut with `Material.clone()` and are not in the registry's live set, so they keep their `envMap` while the layer is hidden, and a clone cut while it is hidden never regains it on show. Debug-only, and the gated frames hold none of those clones; but a hide is partial on a frame with them in it.
- **The haze half of the `fogged` falsifier** (`env-doublecount.ts --mode=haze`): the haze, rain, water and smoke read `resolvedLights.hemiIntensity`, which L1 scales. Feeding the haze the unscaled lights moves `fogged` 0 px / 0.0681, every pixel under pixelmatch's threshold, so the MAGNITUDE ceiling (0.004) is what sees it, 17x over. `scene.environment` is held null by `environment-leak.test.ts` (a source scan; the renderer tests are GL-free, so the texture is null there and a runtime check cannot see the leak).
- The menu scene host is a stock `ThreeRenderer` and takes L1 too (its day hemisphere drops 0.9 to 0.82); `assets/ui/menu_host_plate.jpg` was re-photographed with `pnpm plate:host` on 2 Nov so the plate and the live host agree.
- The theme-identity `program` digests did not move (the ground shader is byte-identical); `scene` moved with the 0.45 -> 0.7 cap and `light` with the hemisphere and haze (`tools/src/theme-identity.test.ts` lists the Was values).
- Instruments: `tools/src/perf/look-l1-captures.ts` (mock, census, probe, layer) and `tools/look_l1_sheet.py`. Frame cost, 2 Nov, `perf:fx --breakdown`: +0.1 to +0.3 ms on high and medium, draw calls and triangles identical.

## Per-tile structures draw instanced (GH-974)

`units/structure-instances.ts` (`StructureInstances`, `ThreeRenderer.structureInstances`). A `per_tile` type (wall, fence, HESCO, T-wall, sandbag wall and post) used to stand up one `template.root.clone(true)` per tile: two primitives each, drawn in the colour, shadow and AO passes. Now one `InstancedMesh` per (type, template mesh, scar state, 16-tile chunk of the map) draws them, and every other building keeps its clone.

- **Facts that cost thinking.**
  - The materials are the template's own and the memoised scar clones (`BuildingScarMaterials`), so colour, environment class and the cold-texture decode reach the instanced draw untouched. `renderOrder` is `WORLD_RENDER_ORDER`, shadows are cast and received, as on the clone.
  - Sets are packed densely (swap-remove, `count` is what is drawn): a destroyed tile is REMOVED from the standing set and added to the wreck set, never hidden by a zero-scale matrix. A scarred tile moves to the set of its band; bands 8-6 share the clean set (`scarMixForBand`), so a full-HP map mints no scar set.
  - **Chunks, not one map-wide set.** A set's culling sphere spans its instances, so a single set per type would draw every wall of a 96x96 map from the seats and cost 1.5 M triangles for walls nobody sees. 16-tile chunks (`STRUCTURE_CHUNK_TILES`) recovered all of it on Milh (centre z1 high: 8,876k triangles unchunked, 8,431k chunked, the clones' own figure). Per-instance culling (the decor BatchedMesh finding) was not added.
  - An instance is the template ROOT's matrix, which is what the clone's world matrix was: that holds only when every mesh of the template sits at the root's frame, so `instanceableTemplate` checks it (all six shipped per-tile GLBs pass) and a template that fails keeps the clone path. A part off the root frame under a non-uniform fit would shear its lighting (three derives an instance's normal matrix per axis).
  - A type with a construction mesh keeps clones (a clip plane is per material, not per instance). The wreck settle (`BUILDING_SETTLE_SECONDS`) rewrites the one instance's Y scale per frame (`instancedSettling`).
  - The facing is `perTileYaw` as before, read once when the tile is stood up.
- **Not bit-identical to the clones, and that is stated, not widened.** A clone's modelView is multiplied on the CPU in double, an instance's on the GPU in float32, so a few silhouette-edge pixels land on the other side of a tie. `pnpm perf:instancing` (`tools/src/perf/instancing-ab.ts`) photographs the same frame instanced and as clones (`ThreeRenderer.debugPerTileInstancing(false)`, the A/B switch; `fx-cost.ts --no-instancing` is the same arm): 0 to 4,807 of 5.18 M pixels differ (mean absolute channel delta 0.0000-0.0006, over 98% of them by 1-3 levels, a handful by tens), pixelmatch 0-23. A 0.05-unit lift on every instance reads 152,290 px and mean 0.72 at 1x, so the line is easy to see. The gated scenarios frame no per-tile structure (`aftermath`'s 12 wall tiles on `qarn_hadid` are 22 tiles from its camera). `combat` (report-only; `beit_sahwan_3`, 27 wall tiles 6-12 tiles from its camera at zoom 1.5) does, and the instanced-vs-clone diff has not been run there; a report-only drift on `combat` is this change's, not noise.
- **What it bought, and what it did not (Milh Flats (large) redo, 4 Nov, M3 Pro, ANGLE Metal, 1440x900 @2x, music off, :5186).** Draw calls 1,106 -> 386 and JS heap 154.3 -> 153.9 MiB, but the town view at z1 on `high` fell only +3.70 -> +3.40 ms against the 48x48 (this tree's own before arm; +3.85 in PR 996 under load 250), paired in-page 21.2 -> 20.8 ms. **The design predicted -2.9 ms from draw calls, and that attribution was wrong**: the 172 walls cost about 1.4-2.1 ms with walls hidden entirely and nothing like the 0.0005 ms a call the call count implied. The cost is triangles: 3,010 a wall tile x 172 x three passes (shadow, colour, AO) = 1.59 M, and hiding the walls drops exactly 1,593k triangles. Removing a wall from the shadow pass or from AO alone (-531k triangles each) moved the frame by under 0.2 ms, so it is the sum of three passes at about 1 ns a triangle, not one pass. Where the rest goes: the whole redo adds 5.2 M triangles over the 48x48 for +3.4 ms, about 0.65 ns a triangle.
- **LOD1 twin of the compound wall (GH-974, `wall_lod1`).** Below `STRUCTURE_LOD1_BELOW_ZOOM` 2.0 (hysteresis 0.05: the twin holds until 2.05) the instanced wall draws a 310-triangle twin, not the 3,087-triangle Meshy remesh. The twin is a file of the wall's own `BUILDING_MESHES` entry (`lod1:`), not an entry, a unit or a structure id. It ships zero materials and a UV0 that samples the FULL wall's bake (one projected texel a face, `tools/buildings/author_wall_lod1.py`: the bake is ~600 small islands with black gaps, so a continuous mapping would smear), and the renderer draws it with the full template's own material, paired by `rl_role`: +0 materials, +0 textures. The swap is at frame level (`StructureInstances.setZoom`): a clean standing tile is in both its full set and its twin set and one of the two is visible, so draws stay one per set. A scarred tile and a wreck keep the full geometry. `debugStructureLod1(false)` and `pnpm perf:instancing -- --toggle=lod1` are the A/B. `validate:meshes` names the pair in `LOD_TWINS` (wall vs wall_lod1 is IoU 0.946 against 0.88, which is the point) and holds the exemption to the twin being wired in the catalogue and still a twin (IoU >= 0.90 against its full mesh).
- **LOD1 twins of the house and the ditch (GH-974, `house_lod1`, `ditch_lod1`).** Same band as the wall (`STRUCTURE_LOD1_BELOW_ZOOM` 2.0, held to 2.05, `lod1Active`), same rule for colour (zero materials, UV0 into the full mesh's bake), different seams. The house is a CLONE-drawn building: `BUILDING_MESHES.house.lod1`, a second clone per standing house kept in `buildingMeshLod1Entities`, drawn with its OWN 512 px base-colour bake of the house (Cycles selected-to-active from `house.glb`; a textured building, `house_lod1` in `TEXTURED_BUILDING_TYPES`/`TEXTURED_BUILDING_EXEMPT`), because patches of one texel a cell read as plaster at zoom 1.6 (`units/building-lod.ts` holds the clean-band rule); `stepLod1` (end of `updateBuildingMeshes`) shows one of the two, and a scarred house keeps its full art. The ditch is a textured decor, not a structure: `DECOR_LOD1.ditch` loads as the key `ditch_lod1` (never a variant), the loader hands it `ditch_0`'s map, `buildTexturedDecorMesh` adds ONE twin InstancedMesh per chunk beside each full one (`userData.lod1`), and `stepTexturedDecorLod` flips which is visible, so a chunk is still one draw. A group with no twin (load failure) keeps the full ditch at every zoom. The gate: `LOD_TWINS` has `house_lod1`; the ditch twin is the one zero-texture file of the textured decor family, named in `DECOR_LOD1_TWINS` and held by `check_decor_meshes` (wired in `DECOR_LOD1`, full beside it, still `rl_textured`); `tools/test_lod_twin_gate.py` has a constructed failing input for each. `debugStructureLod1(false)` switches all three twins off together. The visual gate may move below zoom 2.0; do not bless from the branch.
- **The lever that is left is triangles, not calls**: a wall LOD (about 300 triangles below a zoom, as the kit and backdrop LODs do), or fewer, cheaper houses. Both change pixels and one is art; neither is done.

## Clone-built buildings draw instanced too (GH-2030)

GH-2017 option a, the lead's ruling of 3 Dec 2026. `StructureInstances` now also draws the CLONE-built buildings that can be an instance: `INSTANCED_BUILDING_TYPES` in `units/instanced-buildings.ts` (shanty, house, warehouse, apartment, clinic, concrete, hall, camp, relay, pump_house). It is an explicit list, not `!perTile`, and `tools/src/instanced_buildings.test.ts` holds it against `data/structures.json`, `BUILDING_MESHES` and the GLB node trees: no gate (its leaves swing on their own nodes), no type with a construction mesh (a clip plane is per material), and every mesh of every file at the root frame, so an instance is the root matrix. A type added to `BUILDING_MESHES` stays a clone until someone puts it on the list.

- **Same machinery, three differences.** A building set's chunk edge is `STRUCTURE_CHUNK_TILES_BUILDING` 32 (a building is fewer and bigger than a wall run; `setIdleTemplate(id, tpl, chunkTiles)`). The yaw is the template root's own quaternion (`InstanceRootSpec.quat`) where a per-tile type's is `perTileYaw`. The house's LOD1 twin keeps its OWN 512 px material (`setIdleLod1(id, tpl, true)`, `full: null`): the wall's twin borrows the full template's by `rl_role`, the house's is a separate bake.
- **What an instance cannot carry, the clone path still serves.** A per-object material hook (the roof cutaway `buildingCuts`, a wall hole `buildingHoles`, `applyBuildingSkin`) and gate leaves. So `promoteToClone(s)` takes a building out of its set and stands up its clone (`cloneForced`), and `demoteToInstance(s)` puts it back. A HOLE promotes for good (`holeRoot`; a hole's cut lives on that clone's materials). A cutaway or a garrison cut promotes transiently: `updateCutaway` promotes the structures a selected unit or a volume reaches (`promoteNearCut`, `promoteReachedByVolumes`), `demoteIdleClones` demotes what nothing needs now. Both flush the structure sets and call `stepLod1` in the same call, so the swap never shows a frame with neither or both. A death clears `cloneForced`; a wreck is an instance (`instanceRootSpec` with the wreck template).
- **Banners and the other readers** that took a building's clone position read `standingPositionOf(s)` (the clone's, or the instance's computed from the footprint centre and the ground height).
- **A/B.** `debugBuildingInstancing(false)` turns the building types back to clones and leaves the walls instanced (`StructureInstances.setTypeEnabled`, `releaseInstancedClones`); `debugPerTileInstancing` still does the walls. `pnpm perf:building-census` (`tools/src/perf/building-census.ts`, SwiftShader, a count) is the instrument: per map and view, building calls and triangles in the two arms, the difference of a frame with and without the `buildings` debug layer. `--max-instanced=<n>` is its falsification. `--chromium=<path>` takes a browser the installed Playwright was not bundled with.
- **Not bit-identical to the clones**, for the reason GH-974 gives (a clone's modelView in double, an instance's in float32): a handful of edge pixels. The houses appear in gated golden scenarios, so `visual` goes red on the PR until a scoped bless from CI numbers; never bless from the branch.
- **Disclosed differences.** The collapse debris roof height of an instanced building takes `drawnBuildingSize` where a clone took a `Box3` of its meshes (a small difference). The draw cost moves `emptyCalls` in `pnpm perf:census`, a ceiling, not the per-unit band.

## The wind (GH-984 N1)

`terrain/wind.ts` is the one three-free field every swaying thing reads (grass, reeds, shrubs, crowns, TRUNKS, the held-building banners, the
rain's slant); `sway.ts` keeps only the legacy maths, which is what reduced motion plays (`windU.mode` 0: the old shader branch, crowns only,
the periodic 11 s gust on the fixed axis; a trunk holds still). Facts that cost thinking:

- **`rlNature` (vec2: height, class) is normalised to the box of ALL the foliage and trunk parts of one `<family>_<variant>` key**, not to the
  part's own box (design section 3 said "the geometry's own bbox"): a bush's foliage starts half way up its trunk, and per-part
  normalisation would give the halves of one bush different bend curves. A tree uses WORLD height over `SWAY_TOP` squared, so trunk and
  crown at one height move identically and "trunk follows crown" is exact where they meet.
- **The GLSL `rlWindLean` / `rlWindGust` are written in a scalar subset and `wind.test.ts` transpiles and RUNS them** against `windLean` /
  `windGust` (the hash from its own text, in BigInt `uint`). A constant-search alone passes a shader that computes the wrong thing.
- **A gust is travelling value noise** (`s = t - dot(p, dir) / 3 tiles/s`, lattice 3 s, `smoothstep(0.5, 0.85)`): median 11.8 s between
  gusts at a point (p10 5.9 s). A gust also leans the stand downwind by `WIND_GUST_LEAN` x amp (an addition to the design; one constant).
- **Map data** is `wind: { strength 0-2, side east|west, skew_deg -30..30 }` (`map.schema.json`, `parseMap`), each field optional and falling
  back to `TERRAIN_WIND[theme]` in the app; `RendererOptions.wind` carries it and the sim never reads it. The rain uses the heading and the
  travelling gust under the camera focus; `strength` scales foliage only (the rain's culling bounds assume `RAIN_WIND_MAX`).
- **`reducedMotion` is now asked every frame on every map** (the wind plays on dry maps), shared with the wet writes: a dry renderer asks twice
  a frame (wound ring + wind), a wet one still twice.
- Shadow and AO passes keep the rest pose (unchanged from the old sway). Instrument: `pnpm wind:capture` (the mock clip sheets).

## Vehicles bend the vegetation (GH-984 N2)

`terrain/disturb.ts` (three-free) is a uniform array of DISTURBERS the foliage and trunk vertex shader loops over: option A of the design, the
lead's pick, +0 draw calls and +0 programs (the chunk rides the wind's, after it). `terrain/disturb-uniforms.ts` is the three-side uniform set, shared
by reference like the wind's. Facts that cost thinking:

- **A disturber is `a = (ax, az, bx, bz)` and `b = (radius, strength, kind)`** (`kind` 1 is a rotor wash, N3; three floats a slot, `DISTURB_B_STRIDE`). A moving hull is a capsule from where it is now (`lerp(prev, cur, alpha)` of
  the sim, never the drawn hull: its weight lag is per frame) back to where it was 30 ticks (1.5 s) ago; a parked one is the same capsule with no length,
  a disc of its `RADIUS_BY_TYPE` ring radius (full push inside 0.55 of it, gone at 1.25). A wake shorter than 0.3 tile blends to the disc, so a hull that has
  just stopped is not a streak. Infantry are discs at 0.25 strength, `high` only. A helicopter is N3's rotor wash (next section).
- **The wake is built from the TICK ring and nothing a frame can reach.** `WakeRing` holds 8 samples per entity at ticks that are multiples of 5;
  `ThreeRenderer.snapshot()` (via `stepVehicleNature`) writes it once per sim tick, re-seeding a newcomer or a hull that jumped more than a tile (the tracks'
  own teleport rule). `ThreeRenderer.disturb-clock.test.ts` proves two frame cadences reaching one tick leave every disturber uniform bit-identical, and that a
  renderer whose `snapshot()` never runs has no ring. Recording the ring from `frame()` instead turns it red.
- **The bend** rotates a vertex about its instance's foot, away from the summed pushes (vectors, so two hulls either side cancel), by `amount x
  (family-box height)^stiffness x thetaMax(class)`; `thetaMax = acos(1 - cap)`, grass 0.8, reed 0.7, shrub 0.35, tree 0.01 (the lead's 0.8 and 0.35; reed and
  tree are mine). The profile along the wake is a damped spring (1.1 Hz, zeta 0.45, about 20% overshoot toward the track); under reduced motion it is a
  monotone fall, a static displacement with no spring (`uDisturbSpring` 0). The GLSL is a scalar subset the test transpiles and RUNS against the TS mirror.
- **Slots by preset** (`RenderQuality.nature`): high 24 with foot, medium 16 with wakes and no foot, low 8 discs. Vehicles first, ranked by distance to the camera
  focus, culled beyond the view's ground footprint. A uniform bounding box of every slot's reach lets most vertices skip the loop. Absent reads `high`.
  The cost run steps a preset down 24/16/8/0 if it is over budget (`DISTURB_LADDER`).
- **The `disturb` debug layer** drives `uDisturbAmp` to 0 and back (the `wind` shape); the frame skips its own work while it is 0. Its gate check is on the
  `vehicle` scenario (`baseline.ts`): 25 px / 0.0015, measured on Metal, so the floor must be re-measured from CI at the bless.
- **Churn and clods.** `stepChurn` (`units/ground-churn.ts`) reads each tick's ground speed and heading change: a PIVOT is one tracked hull's side reversing
  (`|yaw| x halfGauge >= speed`, at 0.05 turn/s or more, held 4 ticks, one scuff per 10), a LAUNCH the first tick out of a halt of 6 ticks or more. Each lays a
  `churn` decal (DecalKind 6, the FADING pool, tread's colour, 120 s fade, dated at the tick) under each track or behind each driven wheel, and records a clod
  EVENT (two deep per entity). `updateVehicleClods` spawns it once, from the first frame that presents its tick, seeded by (entity, tick) and aged by sim
  time (the rotor wash's way): none on a zero-time repaint, none under reduced motion or `fxDetail` 0, none for an event seen more than 0.6 s late.
  `data/vfx/vehicle_clods.json` must stay registered in `@lions/data`'s `vfxEmitters`. `churn` is in the decal showcase (a column west of the lattice), so
  `aftermath`'s `decals` layer witnesses it.
- Shadow and AO keep the rest pose (as for the wind). Instrument: `pnpm nature:capture` (the mock sheets, the layer signal and the frame-cost A/B in one Metal
  browser, port 5182 by default, 5177 refused).

## Rotor wash on the vegetation (GH-984 N3)

A helicopter (an air type that is not `isSoft`: the rule `updateRotorWash` has always used, so every drone and the paramotor still throw nothing) takes a
slot of kind `DISTURB_KIND_AIR` in N2's array. +0 draw calls, +0 programs; the chunk is N2's with a second accumulator. Facts that cost thinking:

- **The curve was on its flat top.** `rotorWashStrength` was 1.0 from 0.6 wu down, and the renderer draws every air unit at `AIR_LIFT_PX` = 14 px =
  **0.357 wu** (a landing brings it down over `airLiftFrac`), so a hover and a touchdown threw identical dust and "peaks on a landing" was impossible. The
  full point is now the ground (0 wu), the none-height 1.5 wu (was 3.0): hover 0.76, touchdown 1.0. `rotor-wash.test.ts` pins strength strictly rising
  as `airLiftFrac` falls through a landing (mutation: invert the height term).
- **The slot** is a disc (head = tail, no wake) at `lerp(prev, cur, alpha)`, strength `rotorWashStrength(airLiftY(i, alpha), entitySpeed[i])` (both pure in the
  tick and alpha; the dust keeps reading the DRAWN height), reach `R0 x (1.5 + hNorm)` tiles with R0 = 1.2 and `hNorm` the height over the curve's span.
  `b.x` holds the reach over `DISTURB_REACH`, because the falloff is written in ring radii. No slot under `ROTOR_WASH_MIN_STRENGTH`.
- **Flatten is N2's push**, radial because a disc pushes away from its centre: grass and reeds lie down outward.
- **Thrash** is `min(wash, 1) x weight x thrashMax(class) x sin(2 pi (uSwayTime / 0.4 + phase))` added to the lean's angle, `wash` the sum of the pushes of the
  wash slots only (`b.z`), `phase = fract(0.7361 x ox + 0.4219 x oz)` per instance, `uSwayTime` the wind's SIM clock. Shrub 0.06 and crown 0.02 of their height
  each way (mine, for the sheets to judge); grass and reed 0. The GLSL evaluates it only where `rlDWash > 0.0001`, so N2 pays for no `sin`/`pow`.
  `uDisturbSpring` 0 (reduced motion) drops it and leaves the flatten static.
- **Dust.** `ParticleSystem.spawn` takes a trailing `speedScale` (default 1, applied after the speed is drawn so the random stream is unchanged); the wash passes
  `rotorWashPuffSpeed(strength)` = 0.5 + 0.5 x strength. Count and size already followed the strength (the magnitude argument).
- **The `wash` debug layer** is a flag (`washLayerOn`) the frame's disturber build reads every frame: hidden, helicopters take no slot. The dust ring is not its.
  Gate check on the `vehicle` scenario (`baseline.ts`): hiding it moves only 15 px / 0.0008 (one parked `heli_peten`, little foliage in reach), floor 0 px / 0.0002, measured
  on Metal, so re-measure from CI at the bless. No new scenario was added.
- Instrument: `pnpm nature:capture` defaults to `--phase=wash-sheets,signal,cost --layer=wash` (`--layer=disturb` reproduces N2, `--phase=sheets` is N2's sheets).
  The sheet arms are two page loads (the dust is dated by slot).

## Presentation-only physics: ragdolls (GH-1223 slice 1)

- **Rapier** (`@dimforge/rapier3d-deterministic-compat`, exactly 0.21.0) lives in `three/physics/` and nowhere else;
  only `ThreeRenderer.ts` (and the three folder's specs) may import that folder. `tools/physics_fence.mjs` is the rule
  (static imports, re-exports, `import()`, `require`), `tools/src/physics_fence.test.ts` pins it. Loaded by a dynamic
  import (`physics/rapier.ts`) only when `RenderQuality.physics.ragdolls > 0`: **0 on every preset** (shipped dark), so
  no player fetches the WASM until the lead turns it on. `&ragdoll` (sandbox) raises it to 16.
- **The clock is the sim's.** `RagdollIncident.advanceTo(presentationSimMs)` runs every owed step at 50/3 ms (three a
  tick, counted in integers by `stepsOwed`); frame time is never read and steps are never dropped. The drawn pose is
  the last two steps interpolated by the sim time.
- **One world per incident** (an entity's figures, killed on one tick): measured, a shared world's bits move when
  unrelated bodies are added. Bodies start at the identity rotation with their capsules rotated inside them, so a
  joint's angle 0 is the handoff pose (ball limits +-1.0 rad per axis, a knee's and an elbow's hinge and a hip its own (GH-3154, GH-3171, GH-3169), a muscle tone toward it that
  fades over 0.6 s to nothing; once he has slowed, from 1.5 s on, his bodies are damped, up to 10 a second: see GH-3150 below).
- **Bones to bodies, structurally** (`physics/ragdoll-rig.ts`; the contract forbids bone names): bodies are the LINK
  bones under each `liveFigureRoots` root (a bone with a bone child: 11 on a rig.py figure); leaves (head, hand, foot,
  hip) ride their parent. Capsules from the body's own
  vertices (plus its leaves' when it ends a chain); a hinge where a body ends a two-link chain (elbow, knee).
  A leaf as long as a limb (0.35 GLB m) on a body that ENDS a chain is the rest of that limb (a forearm with no hand bone, a
  shin): its own capsule on the body it rides, along the axis its vertices lie on (`JointShape.moments`): its box is useless, a
  rifle lies diagonally in its bone's frame. A radio's whip has none and may lie up to 1.02 m under the ground.
- **What the trunk carried is roped to it (GH-2960; design L7, changed).** In every kit rig the `weapon` bone is a child of the
  SPINE (so are a tube, a breach shield, a bag), so a rifle that rode its parent was stiff to the trunk and stood on end when the
  man landed on his back (Rifle Squad: weapon's highest point median 738 mm, worst 1310). A limb-length leaf of a body that
  carries on is now a body of its own (`RagdollBodySpec.slung`), joined to its carrier by `JointData.rope` as long as it was held
  from it: no limits, no tone, it falls and lies by him (median 182, worst 350). One more body a carried thing (a rifleman 11 to
  12). It is not in his hand: nothing ties it to the forearm. A weapon that is no bone of its own but part of a forearm's mesh
  (the officer teams, the recoilless tube) stays in the hand; the tube and the Engineer officer's can still stand up (`WEAPON_ON_FOREARM` in the settle
  test, held to its own reading); so does kit that is part of the trunk's mesh (packs, aerials, the medics' stretcher poles).
- **A hidden part has no shape (GH-2960).** A clip hides a part by scaling its bone to 0 (the mortar's tube once the mortar
  stands). three's `decompose` answers scale 1 for a collapsed matrix, so it kept a full-size unseen capsule on the spine that
  propped the man up (Mortar Team trunk worst 45 degrees, 21 without it). `limbLeaves` and the settle table both test the
  world matrix's determinant, never the decomposed scale.
- **A dying man is drawn once (GH-2960).** A kit figure ships two bone trees, the living man and his lying twin
  (`<prefix>_death_root`; a medic's litter too), and the living clips hold the twin at scale 0. `stopSquadPlayers` at the death
  puts every bone back to REST, where both are at scale 1; a death clip rewrites them on its first frame, but a team with no
  `fall` clip plays nothing, so each of its men was drawn twice, standing and lying at his own feet: for the 300 ms to the
  ragdoll's blend, for the whole 617 ms topple with ragdolls off, and on dev with ragdolls on for ever beside the ragdoll. The
  death handoff calls `stopSquadPlayersForDeath`, which keeps each figure tree's scale across the stop.
- **Handoff:** claimed at the death (seen, in the camera's view, not in a catch-up, under the cap, in (tick, id)
  order) and taken over in the same frame (`HANDOFF_MS` 0, GH-3132). The start pose is SAMPLED from the clips he was drawn in, one a
  man in a squad (`heldClips`, read before the death stops them), at the sim's position and facing -- never read off the
  frame-clock screen -- and the screen blends into the ragdoll over 100 ms. Freeze at 30 quiet steps or 240 steps;
  the entity is then a `MeshWreck` (fog-revealed as usual).
- **A killed man goes down at once (GH-3132).** Three things held him up for 0.3 to 0.4 s, measured on 23 rigs: the death threw his
  pose away, so a kneeling man stood up 0.35 m and a pinned one 0.56 m; the physics came 0.2 s late, from a standing pose; and a
  bullet's push had 0.4 m/s of lift. **The muscle tone (`TONE_STEPS`) was NOT it**: with the motors
  really absent he falls the same, to 3 cm. (Do not test that by writing stiffness 0 and damping 0: a Rapier acceleration motor so set
  is a brake that locks the joint: GH-3150, below.)
  - **Now:** no wait, his own pose, no lift, straight knees giving at 4 rad/s (`kneesGive`; a straight braced leg is a post: without it a
    Grenadier was 1 cm down after 0.1 s; a bent knee and a man a blast lifts get none), and the whole man tipping away at 0.73 rad/s
    about the point under his NECK (`tipOver`). About his feet, a head leaning at the killer went up; with no tip, 25 men of 1,584
    stay sitting up, against 9 (read with the joints loose, GH-3150).
  - **The pose:** a loop on the spot is read at its LOWEST moment, each man of a crew at his own (`lowestMs`: data, read on a whole team of
    its own), a stride where it was. A man the screen had lower than that, or over 10 cm higher, starts as he was drawn (`startPose`):
    the suppression's lean, a recoil and a fade are added after the clip. Without them a man under fire rose 4 cm, one just unpinned
    35 cm, and one killed on the tick after he was pinned was pulled 0.5 m down in 0.1 s. That start is the frames', so those
    corpses differ by frame rate; a man standing at ease does not.
  - **The gate:** `ThreeRenderer.ragdoll-goes-down.test.ts`, every rig, eleven ways of dying, frame by frame, by a bullet.
  - **What still stands up first:** `low`, and any death past the cap, on any team with a `fall` clip (its first frame is a standing man).
- **His joints stay loose until he lies still (GH-3150).** The tone ended at stiffness 0 and damping 0, a brake in Rapier: every joint
  locked 0.6 s after the death. It ends at 1e-6 now (`TONE_GONE_DAMPING`). From 0.65 to 1 s the median joint turns 47 degrees, where it
  turned 9; the slowest men are down sooner (97th in 100: 1.5 s, was 1.8); two officer teams' weapons lie down. The locked joints also crept
  the body over the ground, and a rifle, a capsule, rolls for ever: 9 deaths in 10 were stopped dead by the 4 s limit. From 1.5 s,
  once nothing in the death moves faster than 3 m/s, and from 2 s whatever it does, every body is damped (`REST_STEP`), and in the last second the median death moves 1 mm, not 61; 41 in 100 bullet deaths still end at the limit (93 before).
  By the clock alone, a man a howitzer threw down a steep hill was braked in the air and floated; later than 2 s, on a long 51% slope he
  slid off his ground patch and the guard ended him, which puts him back where he was hit (of 300 deaths 56 from 2.5 s, 3 now, 66 before).
  **The bones no mesh is bound to have no body** (`drawnLinks`): the Digger Crew's arms, the Sniper Team's, Sagi's and both Breach men's left arm are
  part of the chest's mesh. Their arm bones were a ball at the shoulder that nobody sees, and it rocked under the trunk until the limit.
  **Still shakes, rarely:** the drawn arm of the medics' `med_b`, killed pinned: 1.5 m of path in the last second, 1 death of 445 (38 of them went
  over 1 m before).
  **Cost** of 16 men killed on one tick (the shipped rigs, Node, one step a frame): median 0.7 ms a frame, p95 0.9 to 1.2, old and new alike.
  **It does not cure sitting up**: 27 men of 3,168 with the trunk over 45 degrees, 26 before (over 35: 48, was 69), most of them the
  Charge Squad. Wider hip limits make it worse. A stiffer waist and hips (0.5 and 0.7 rad) read 11, not taken: it changes how every
  body lies. The limits are about the pose he died in, not about his body, and a man who died crouched can fold until he sits.
- **A walking man carries on (GH-3153).** His ragdoll started from rest but for the push, so a man running at 2.7 m/s stopped in one frame,
  and shot from ahead slid back the way he came at 1.5 m/s. Every body now starts with his walk too (`walkAtDeath`, `carriedOn`), and he tips the
  way he is then going: shot from ahead he goes on at 2.9 m/s (his chest, 0.1 s) and falls on his face. A man who stood, had just stopped or was pinned gets no walk.
  - **The speed is the step of his last LIVING tick** (`lastStepX/Y`, tiles, read from the sim's positions in `snapshot`). Not `entitySpeed`:
    the sim fights before it moves, so a man killed in combat takes no step that tick and it reads 0. No more than his unit's own step, and a step over
    twice it is a man set down out of a carrier or a house, who starts from rest. So does a rider killed as his carrier is lost: its step is not his.
  - **4 m/s at most (`CARRIED_MAX_M_S`; the factory manager, 24 Dec).** Only the Charge Squad (5.7) is over it, and a test names it. A falling
    runner catches the ground with his legs, which a ragdoll cannot: at 5.7, 344 of 768 Charge Squad men (45 in 100) went heels over head; at 4.0, 28 (4); pushed at 0.5 m/s, 388 and 14 (another 768 deaths, the code review's: 357 and 31).
  - **A bullet pushes at 0.5 m/s, not 1.0 (the factory manager, 24 Dec).** A real one gives a man 0.01 to 0.18, and nobody could tell 1.0, 0.5 and 0.2
    apart at play zoom. Two copies, held equal by a test: `PUSH_M_S` and `RAGDOLL_PUSH_DEFAULT`. Over 8,496 men the trunk ends over 45 degrees 29 times (25 at
    1.0). A Charge Squad man shot from ahead as he stops is the worst case: 54 of 768 (44).
  - **The walk and the push together are no faster than the greater of the two.** Added at full run, a blast threw Charge Squad men 23 m:
    off the ground patch on a slope (the guard ended them) and into houses. Capped, they go no farther than a blast alone throws a standing man.
  - **Read** over 552 deaths, walking against standing: 0 men of 1,224 over 45 degrees (7), 162 at the 4 s limit (241), 25 heels over head (17), the
    shaking alike. The median man lies 1.8 m on, the Charge Squad's 2.6 m, the farthest 3.4 m.
  - **His head may beat a dropped stone** (by 0.148 m at 2.7 m/s, the Officer of Infantry, and only after 0.3 s): the ground stops his feet and he turns about them, as a tripped man does.
    A stiff one at that test's 3.6 m/s is 0.50 m ahead (`ThreeRenderer.ragdoll-goes-down.test.ts`, which `file-readers.mjs` does not list: run all of `packages/render`).
- **A thing held that hangs from the figure's own root is a body too (`looseLeaves`, GH-3132):** the Mortar Team's bombs, which the
  clip only places in the hands. Without one they stayed in the air where the men had stood. So is the medics' litter (`heldBetween`), which hangs from the unit's
  root: a childless root bone clear of the ground falls, one that stands on it (a mortar's tube) stays.
- **`stopAllAction()` RESTORES the bones (GH-2960).** three.js puts every bone back to what it held before the action played,
  so `sampleClipPose` reads the sampled pose first and puts it back after the stop. Until 22 Dec 2026 it did not: every ragdoll
  started from the standing rest pose at zero clip speed. A body already lying (`beginMeshDeath` went straight to `settling`:
  a prone sniper, a wounded man) starts no ragdoll.
- **The ground patch and the walls reach 6 tiles (`PATCH_HALF_TILES`).** At 2, a man thrown by a shell ran off the edge and fell for
  ever. `physics/ragdoll-settle.test.ts` settles every team on its shipped GLB, at full strength and down to one man, and gates
  lost, buried, hovering and upright bodies, and a weapon standing over the man; `RAGDOLL_SETTLE=<file>` writes the whole table. Flat ground only.
- **A squad's lost men are not figures (GH-2960).** They are drawn at scale 0 by a node above their bones or by the bones
  themselves, so `drawnFigureRoots`, not `liveFigureRoots`, is what a ragdoll claims and builds; `sampleClipPose` hides them
  again after its sample. Before, a squad down to one built invisible, three-times-size bodies that threw the last man away.
- **A knee bends one way (GH-3154).** Its stops were `HINGE_LIMIT_RAD` either side of the pose he died in, so a straight leg could end 80
  degrees forwards and a kneeling man's folded to 206. They are now the leg's own (`foldRoom`): from straight to 138 degrees, measured from hip,
  knee and foot at the handoff. Over 3,792 bullet deaths of 23 types (14,208 knees; the three officers have none), more than 15 degrees the wrong way at rest 1,096 -> 0, folded over
  145 degrees 2,025 -> 5; by blast (7,104 knees) 1,131 -> 1 and 705 -> 2. The trunk over 45 degrees 29 -> 19 of 8,496 men, a death still shaking in its fourth
  second 10 -> 14, a knee resting over 0.4 m up 30 -> 59, the cost the same.
  - **A stop can give way:** pushed at 1.0 m/s, one man's own weight held a shin 28 degrees past a stop that had stopped it before.
- **A hip bends forward and back as far as a real one (GH-3169):** 9.5 degrees back and 120 forward of a leg hanging down (Roaas and Andersson 1982),
  about the man's right hand (`hipJoint`, `RagdollBodySpec.ball`). It was 57 each way about the world's axes, and 19 thighs in 100 lay over 20 degrees behind him; now 3.
  - **Count a wide stop from the MIDDLE of its range.** Rapier reads a ball joint's angle about an axis off the turn's quaternion, which mixes the axes once one is
    large: counted from the handoff pose the stop leaked and the leg shook.
  - **Known limit: out, in and twist stay at 57.** The study's 38, 30 and 33 cut the thighs crossed over 35 degrees inwards from 4,280 to 1,294 in 3,792 deaths,
    but more men shook (7 -> 13), more legs stayed propped up (71 -> 125) and more were moving at the 4 s limit (808 -> 985). About 45 inwards is untried.
  - Known limit: a man can fold far over a straight leg, mostly by blast; hamstrings stop a real one at 40 to 85 degrees, and a hip's and a knee's stops do not know of each other.
  - **At rest a turn is damped six times as much as a slide** (`REST_TURN_DAMPING`): a leg against its hip's stop trembles by turning.
  - Over 11,376 bullet deaths (50,976 thighs): over 20 degrees behind 9,421 -> 1,684, sitting up 70 -> 57 men, still shaking 36 -> 26 deaths, at the 4 s limit 2,908 -> 2,482.
  - Known limit: a leg out to one side can still lie further behind him, for the stop is on one axis.
  - Known limit: by blast more thighs end 130 to 150 degrees forward (341 -> 642 of 6,048; past 150, 218 -> 30), most of them out to one side too.
- **An elbow bends one way (GH-3171).** It turned about an axis across the MAN, up to 76 degrees off the plane his arm was bent in, with the old stops.
  Its axis is now square to that plane (`elbowAxis`): a man is drawn with it bent the right way, but for one mortarman in half a second of `fire`. An arm bent under 15 degrees
  shows no plane and takes his right hand's. Its stops are the arm's own, straight to 145 degrees (`foldRoom`, the knee's too). Only four teams have elbows: `demo_squad`,
  `inf_squad`, `mortar_team`, `yahalom_squad` (and the civilians, who are never ragdolled: GH-3108).
  - **From `REST_STEP` on the solver takes 6 rounds a step, not 4** (`REST_SOLVER_ITERATIONS`, every team). With the stops alone more deaths were still moving at the 4 s
    limit (2,627 -> 2,757 of 5,040); with the rounds 1,517. A frame with 16 men dying costs about a tenth more (Node, median 1.0 -> 1.1 ms).
  - Over 5,040 bullet deaths of the four teams (23,856 elbows): more than 15 degrees the wrong way at rest 1,461 -> 3, folded over 150 degrees 2,180 -> 2, still shaking 46 -> 33,
    the trunk over 45 degrees 15 -> 20 of 12,432 men (chance). By blast (6,816 elbows) 232 -> 5 and 1,166 -> 0. Left out of these: an arm drawn all but straight, one mortarman's (1 in 25).
    All 23 teams, 3,792 deaths: trunk 19 -> 18 of 8,496, shaking 14 -> 10. The axis or the stops alone did not do it.
  - **What is left is the solver giving way** under a man lying on his arm, and then by a lot: -58 degrees at the worst by bullet, -52 by blast.
- **The push per killer (GH-1223).** The push is read off the killer's last act (`ragdollPushForKill`): a weapon id, or a
  latch key for a strike (`SUPPORT_LATCH`, one per `SupportMunitionKind`, an exhaustive `Record`) or a placed charge. A
  strike profile the table does not know (`supportKindForProfile`) latches nothing and logs a `console.error`: it never
  reads as an air strike. Known limit: a strike or charge names every kill its caller makes in the same event batch (one
  tick). A `strike` event is raised on the tick the call RESOLVES, after its delay, not when it was called, so a round the
  caller fires in that same tick takes the strike's push. Rare, accepted.
- **The frame-cost burst needs WHOLE teams (`pnpm perf:fx -- --ragdoll-ab`, GH-2960).** A team down a man draws one figure and takes
  one place under the cap. The sandbox's opposition stands five tiles from the burst's view and killed eight of the nine victim teams
  inside 90 ticks (headless, this map and seed), so a read peaked at 12 figures of 16. The harness takes side 1 out of play before the
  victims arrive (`removeFromPlay`: no death drawn, no ragdoll offered) and refuses a read where a victim was not whole at the kill
  (`depletedVictims`).
- **The `ragdolls` debug layer** hides every root the ragdolls hold or froze (a flag re-applied after the wreck reveal).
- Tests: `physics/ragdoll-world.test.ts` (a committed digest, so CI's Linux and a developer's macOS must agree),
  `physics/ragdoll-rig.test.ts` (the shipped GLBs), `ThreeRenderer.ragdoll*.test.ts` (wiring, the sim hash with physics
  on and off, low never loads, the showcase).

## Blast size from splash, and the two-part ring (GH-1197 P1)

Design: `docs/superpowers/specs/2026-11-09-explosion-scale-and-building-physics-design.md` §2 (approved 9 Nov, mock v2).

- **The table is data:** `data/vfx/munitions.json` (`vfx_munitions.schema.json`; `@lions/data`'s `vfxMunitions`, the one
  non-emitter file in `data/vfx/`, which every emitter sweep skips by name). `weapons` maps every weapon with a reach to a class;
  `support` maps the fire-support kinds; `charge` the placed charge. **`S` is never copied**: the renderer reads
  `WeaponStats.splash` (or the bomblets' `submunitions.splash`) at the `fire` event, and `FIRE_SUPPORT[profile].splash` for a
  call (`three/munitions.ts`, `weaponMunition` in `ThreeRenderer.ts`). The round carries it as `ShellModel.munition` /
  `MissileModel.munition` to the frame it lands.
- **Phase 1 scope (the brief and the coordinator's ruling Q1):** only a class with `blast_from: "class"` draws its row (fireball
  `f x S` at 200 ms through `classBlastRecipe`, lobes, dirt, the dust column and skirt, crater `c x S`, scorch `s x S`, the row's
  light, shake and hit-stop). That is `heavy_artillery`: `howitzer_155` AND `grad_122`. Every other class keeps its emitter's look
  and gains only the ring. The fireball radius is a MODEL (`flipbookFireRadius`: the shader's size times the billow's fill,
  `0.5 / FLIPBOOK_FIT.fire.zoom`); `blast:capture` has not measured it yet.
- **The ring** (`units/blast-ring.ts`): inner shock 0 -> `S` over `inner_ms` (ease-out, alpha 0.6 held to 70% then linear to 0, a
  0.07 t edge at `HDR_GAINS.shockRingEdge` and 1.6x the alpha for 120 ms, then easing to the body's); the outer wave `S` ->
  `outer_k x S` from `inner_ms` to `outer_end_ms`, a 0.45 t band never inside `S`, alpha 0.3 -> 0, non-additive. Two meshes (one
  additive at `FX_RENDER_ORDER_ADDITIVE`, one normal at `FX_RENDER_ORDER`), each one dynamic geometry rewritten from the live
  rings once a frame on the FX frame clock, every vertex on the ground: **+2 draws only while a ring lives**, stock
  `MeshBasicMaterial` with vertex colour and alpha, so no GLSL and no node twin. It replaced the strike's single 2.2 t
  `ShockRingPool` (the strike now rings 2.0 / 3.2). Drawn on: shell landings, bomblets (grenade class, k 1: inner only), missile
  landings with a splash (never an intercept), kamikaze warheads, swarm dives, demolition charges, the barrage round and the
  strike. The `support-blast` debug layer hides the whole pool. A placed charge (`chargeDetonated`) still has no consumer (P6).
- **Flipbook `alpha`** (`FlipbookLayerSpec.alpha`, the `aAlpha` instance attribute, 1 by default): the dust column's 0.45 and the
  skirt's 0.35 ceilings. A recipe that authors none multiplies by exactly 1.
- **The ladder** (`fx-ladder.test.ts`) reads every drawn shell-rung class through `munitionLightSpec`/`munitionShake`/
  `munitionHitStopMs`, and names every class on a rung. The 155's approved 4 px shake EQUALS a barrage round's (5 x 0.8); the
  strict strike > barrage > shell order is kept for the emitter-drawn landings, and a drawn heavy class is held at or under a
  barrage round.

## Roof cutaway, slice 1: the selected-unit cut (GH-1225)

Design: `docs/superpowers/specs/2026-11-11-roof-cutaway-design.md` (Option A, L2-L8 ruled 10 Nov). Slice 1 is the WebGL2 colour
pass for the SELECTED-unit trigger only; the garrison trigger and figure spread, the shadow and AO cut (a depth material), the merge
with P4's `rl-holes` hook, and the TSL twin are later slices.

- **Maths** (`units/building-cutaway.ts`): the constants, `cutawayOps<T>` against `Ops<T>` (reach `r + w`, the cut height sloping
  from `yCut` to `yTop` over the band, the 0.03 t section cap), and `CutawayTable`, the live volumes keyed by unit index. The iris
  scales R AND W together (a fresh cut takes nothing away), opens ease-out over 250 ms, holds 1.0 s after the trigger ends and
  closes ease-in over 400 ms, on the FRAME clock (`frameDtMs`; a hit-stop holds it, a paused sim does not). At most 8 volumes:
  triggered nearest the camera focus first, then the most-open closing ones.
- **The hook** (`units/cut-material.ts`, key `rl-cut`): a per-building `DoubleSide` clone of the band material, minted when a
  volume first reaches the building and released (meshes back on the band material, clones disposed) when none does. Every clone
  binds ONE shared volume block (`uRlCutV`, a `Float32Array` of two `vec4` a volume, and `uRlCutN`) by reference; each building owns
  its cap (ramp key 0) and interior (darkest key 0.6 toward `gunmetal.2`) colours, LINEAR. The GLSL is pinned line for line
  against `cutawayOps` in `cut-material.test.ts`.
- **No trigger, no change:** `updateCutaway` returns before anything while nothing is selected and nothing is open, so a capture
  mints no material, program or uniform; the capture precondition asserts `renderer.cutawayCount() === 0` beside the selection
  check. A cut building keeps its full art over its LOD1 twin; instanced per-tile sets take no cut; the node backend draws none
  yet; `hideForGroundPhoto` forces the volume count to 0 for the minimap.

## Roof cutaway, slice 2: garrisons, the figure spread, the shadow and AO cut (GH-1225)

- **The garrison trigger:** every standing clone holding a garrison the viewer may know about, by the banner's rule
  (`heldBuildings` + `heldShown`: own always, anyone else's only while a footprint tile is in sight; a fogged enemy garrison cuts
  nothing). One volume at the footprint centre, R = half-diagonal + 0.25 t (`garrisonCutRadius`), keyed `-1 - s`, re-derived on the
  banner's key (tick, fog array, clone count). Garrisons rank first under the 8-volume cap, in the slice and in the trim.
- **The figure spread:** `placeGarrisonStations` (after the cut is applied, so `updateMeshUnits` reads it a frame later) gives each
  garrisoned unit in a CUT building a station from `garrisonStations` (a jittered grid over the footprint inset 0.3 t, distinct by
  construction). Only `entity.root`'s drawn position moves; fog is still asked at the sim position, so a station cannot reveal a
  fogged unit. Uncut, the map is empty and the draw is the sim's position.
- **Shadow and AO:** a cut mesh gets `customDepthMaterial` = one shared mask `MeshDepthMaterial` (built like r186's stock one) and
  `userData.rlCutAo` = one shared mask `MeshNormalMaterial` (`allowOverride` false). **The design said the AO occluder reads the
  depth material; it does not**: `GTAOPass` draws its G-buffer through `scene.overrideMaterial`, so `WorldGTAOPass.render` swaps
  `rlCutAo` on for that render and back in `finally`. Both masks bind the shared block, so `photographGround`'s forced 0 suspends
  them. Release unsets both.
- **One mask for holes and cut (after PR 1221):** `buildingMask` (`units/building-skin.ts`) is `buildingSkin`'s composition for
  the shadow and AO, built from the colour hook's own discard terms (`maskHook`, `units/building-mask.ts`; `HOLES_MASK_TERM`,
  `CUT_MASK_TERM`). Holed AND cut: the building's own pair (`BuildingCutMaterials.maskWith`, key `rl-holes|rl-cut-mask`), over
  its hole uniforms and the shared block by reference, so depth, AO and colour discard on a hole OR the cut alike (a mismatch
  draws a hole open in colour and shut in depth). Cut alone: the shared pair, text unchanged (one term is slice 2's hook byte
  for byte). Holed alone: P4's `holes.depth` and no AO mask, unchanged (P4 accepted the AO seeing the wall whole). The one
  write is `applyBuildingSkin`.
- **The capture precondition:** a `mission=` scenario (only the report-only `combat`) drops the `cutawayCount` clause
  (`capturePreconditionFor`): a mission's visible garrison is its own picture. Every gated (sandbox) scenario keeps it.

## Roof cutaway, the rim (GH-1225, lead ruling 13 Nov 2026, variant B)

A cut keeps a wall, so a cut building still reads as a house with people inside (the 0.4 t rim read as a fence).
- **Height:** `kept = min(0.9 t, lowest slab - 0.16 t)` per structure, measured once from its drawn clone (`ThreeRenderer.keptWallOf`,
  `units/cut-rim.ts` `lowestSlabBottom`: horizontal triangles, up or down, spanning at least 20% of the footprint, over 0.5 t). A floor
  slab left standing hides the garrison below it (the house's ceiling is 1.28 t; a 1.37 t cut showed a floor over the men), and a roof that is
  one up-facing plane (the hall's, 0.87 t) must be cut too. The memo is per STRUCTURE, never per type: `buildingFitScale` shrinks a plot's
  clone, and the slab with it (house 5 is 1.28 t, a full-size house 1.6 t). A selected unit takes the lowest kept height among the buildings in reach.
- **The one type that keeps LESS wall than before:** `kdf_outpost` keeps 0.36 t (its lowest deck is at 0.52 t), below the old fixed 0.4 t. Every other shipped clone-drawn type keeps 0.64 t or more (table in `tools/src/cut_rim_heights.test.ts`).
- **Ragged top:** `tileHash` of the 0.25 t brick cell (`CUT_RIM_CELLS_PER_TILE`), +-0.12 t, in `cutawayOps` through `IntOps` (the holes' body),
  amplitude in slot 6 of the volume block (iris-scaled). No sin hash, no per-fragment noise: a cell is flat and never moves.
- **Cap:** 0.06 t, its colour halfway from the ramp's lightest key to the interior (`CUT_CAP_TONE`, CPU side, so both backends match).
- `tools/src/cut_rim_heights.test.ts` prints every shipped clone-drawn type's full-size kept height from its GLB and pins that no rim reaches a slab.

## The debris pool (GH-1197 P2)

- **What throws it:** every landing that draws a P1 ring (`spawnReachFx` in `ThreeRenderer.ts`), with clods and chunks from
  its class row in `munitions.json` scaled by `(S / reference_splash_tiles)^2` and thrown `throw_tiles x S / ref` (the
  coordinator's ruling Q1). A DPICM bomblet throws about 4 clods, the 155 36 + 18, the strike 48 + 24. The dirt flipbook stays
  on every preset.
- **Colour (ruling Q2):** the ground under the landing (`tileBaseToneHex`, the tile tone the terrain builder drew) is a palette
  entry; `units/debris-tone.ts` finds its key and steps its OWN ramp: a clod one step lighter, chunks one and two darker, a
  quarter of the chunks `gunmetal.2` (charred). A basalt ground throws basalt. Resolved through `hexToLinear`, as instance colours.
- **Flight (`units/debris-flight.ts`):** closed form, solved once at spawn: a parabola at the flipbook dirt's gravity (9.8), one
  touchdown on the drawn ground, one bounce (restitution 0.3, horizontal x0.5), a slide at 4 t/s^2 to rest. Every random number
  is a hash of the landing point (to 1/16 tile) and the piece's index, so a capture reproduces bit for bit. A catch-up
  (`setQuiet`) places the pieces at rest. Settled debris shrinks into the ground from 90 s over 1.5 s on the SIM clock.
- **Draw (`units/debris-pool.ts`):** three shared shapes built in code (slab 12, block 20, shard 8 triangles), one
  `InstancedMesh` each, a lit `MeshStandardMaterial` with an `onBeforeCompile` flight hook (`rl-debris`, and `rl-debris-depth`
  on the custom depth material, so the shadow flies too). The CPU writes a slot once; the instance matrix IS the rest pose, so
  the node backend (no twin yet) draws the pieces at rest with no flight or fade. `WORLD_RENDER_ORDER`, out of AO
  (`rlAoExempt`). Caps: 0.35 t largest, 0.12 t settled height. A full pool never steals a live piece.
- **Cost (`RenderQuality.debris`):** high 1024 pieces with shadows (+3 colour, +3 shadow draws, <= 27.4k triangles of the
  design's 49k), medium 512 with none (+3, <= 6.9k of 12k), low none. `debris-pool.test.ts` is the cost test. The `debris` debug
  layer hides the pool; `blast:capture` has no `debris` toggle floor yet (no browser in P2).

## Building hits (GH-1197 P3)

- **Which hits:** only an explosive DIRECT-fire round (`apfsds`, `autocannon`, `atgm`, `rpg`, `heat`, `he`) fired at a
  building (coordinator ruling Q2). `structureHit` names no weapon, so `onFire` files the round in `pendingStructShots`
  (resolve tick: the fire tick for a bolt, `missileResolveTick` for a missile; the `pendingCharges` pattern) and the hit
  that resolves it consumes it (`takeStructShot`). Small arms and the HMG keep today's centroid puff, an indirect hit adds
  nothing (its landing throws ring and debris), a charge stays `eod_breach`. A missile fired at a building lands with its
  ring but no ground debris (`MissileLanding.atStructure`), unless it missed.
- **Where and which way (`units/building-hit.ts`):** the hit face is the footprint's nearest point to the shooter, its
  normal the side that point is on, the hit 0.3-0.8 up the wall (hashed). The class debris (a mapped weapon's row at its
  S; an unmapped one, `gun_120` or `kornet`, `direct_he` at its reference S: 12 + 8) leaves along the normal +-35 degrees
  back toward the shooter (ruling Q3; the 60/40 bias "away" is the P5 collapse's). `planDebris` takes the `aim`.
- **Colour:** the building type's `structures.json` colour key and the two darker keys on its ramp, every fourth piece
  `gunmetal.2`. **Dust:** `data/vfx/building_hit_dust.json` (trigger `structure_hit`), 6 flipbook smoke billows in dust
  tones for about 3 s at alpha 0.55, drifting out along the normal; its particle layer stands in until the atlases load.
- **Limits:** at most one burst a building per 4 ticks (an autocannon lands ten rounds a second); nothing in a catch-up;
  in versus nothing for a hostile hit on a building out of sight (`hostileEffectVisible`, the collapse's rule).
- **Not here:** the char halo goes with the hole (P4, ruling Q1); holes (P4); the staged collapse (P5).

## Real holes in buildings (GH-1197 P4)

- **Which hits cut (coordinator ruling Q1):** a P3-matched explosive direct-fire round -> a WALL hole at its hit point; an
  indirect round fired AT a building (not a cluster carrier), matched to its `structureHit` the same way -> a ROOF hole at a
  hashed roof point; a demolition charge -> a 0.60 wall hole at door height (`cutChargeHole`); the strike and the barrage ->
  a roof hole in every building inside their splash (`cutSupportHoles`). Radii and axes are data: each munition class row's
  `hole` block (`munitions.json`, section 3a's table). No holes from small arms, the HMG, the blade, kamikaze, or splash on a
  building nobody fired at; none on per-tile walls (P4b). Holes are world state: cut through fog and catch-ups, like scars.
- **Where:** raycast onto the surface the frozen clone draws (`surfaceAlong`), so a hole sits on the wall or roof, not on the
  footprint's edge. WORLD space: a standing building never moves.
- **Bookkeeping (`units/building-holes.ts`):** at most 6 holes; a hit within 1.2 r grows the nearest by 25%, capped at 1.6x
  its class radius; a seventh distinct hit grows the nearest. The edge: `r (0.85 + 0.30 e(theta))`, `e` a 4-octave periodic
  value-noise fbm on the `tileHash` lattice (the GLSL carries the same uint hash); 6 cracks, a 0.03 t lip one ramp key darker,
  a 0.15 t `gunmetal.3` halo at 0.7 (the char halo P3 deferred).
- **The material (`units/holed-material.ts`):** minted on a building's FIRST hole and never before (`buildingHoles`), so an
  unhit map binds no new program, material or side. One uniform set per building, shared by its holed clones (one per band
  material, `DoubleSide`, the base's own hook chained, key `<base>|rl-holes`) and its `customDepthMaterial` (the shadow is
  cut). Back faces seen through a hole are the interior: the wall ramp's darkest key 0.6 toward `gunmetal.2`. A band change
  re-derives the clones from the new band material; a holed building keeps its full art (no LOD1 twin); death releases them.
- **WebGPU:** no node twin (ruling Q3). The census (`censusUnported`) walks each object's `.material` only, so it lists the
  holed colour clones as kind `on-before-compile`, key `rl-holes` -- not as `partial`, which is a twin's own declaration,
  and there is no twin. The depth material is a `customDepthMaterial`, which the census never walks, so `rl-holes-depth` is
  NOT listed. On node a holed building draws its band material without the hook: whole (no cut, lip, cracks, halo or
  interior), but still `DoubleSide` (the clone's side), and its shadow is uncut.
- **The breach, not a disc (GH-1947, the lead, 1 Dec 2026: "the damage should not be round. It should be the physics of the
  blast"; explosion-physics 7.6).** A class's `hole` row (`munitions.json`) is now `shape` (`pitted`, `ragged`, `coursed`,
  `cut`, `bay`), `half_width_tiles` and `half_height_tiles` (replacing `radius_tiles`; growth scales both by one factor, capped
  at 1.6x the class half-width), `spall_tiles`, `cracks {count, reach}` (reach in multiples of the larger half-extent),
  `soot_tiles` and `rebar`. ONE mechanism: `units/building-holes-shapes.ts` writes the shapes and every mark once against
  `Ops<T>` (the TSL twin runs it on nodes, `holeAt` on numbers, and `HOLES_PARS_GLSL` is its text, held to it by the number
  oracle in `building-cut.node.test.ts` and the line pins in `holed-material.test.ts`). Per-hole uniforms: `uRlHoleC` (centre,
  half-width), `uRlHoleA` (axis, seed), `uRlHoleS` (half-height, shape id, soot, spall), `uRlHoleK` (crack count, reach, rebar).
  `pitted` NEVER discards (6-10 pits inside the soot radius: a grenade and a vest scar a wall, they do not hole it); `coursed`
  quantises each 0.08 t row's half-width to 0.065 t (a tank round's toothed edge, stair-step cracks); `cut` is a rectangle with
  straight sides; `bay` a superellipse. Soot replaces the char halo: radial, centred, never shifted up (the upward V is a fire
  pattern), `gunmetal.3` toward `shadow.1` at the core. The Hellfire and the kamikaze warhead are `missile_he`, the vest is
  `vest` (each their parent's blast channel for channel, another hole). A hole past its reach (`holeReachOps`) is skipped.
- **`buried_charge` (GH-2887)** is the class a buried or ground explosive DEVICE draws (`data/devices.json`'s `roadside_charge`; the
  device path reads the class from the device type, sized by its `splash_tiles`, so the drawn ring is the sim's splash). It
  is `blast_from: emitter` like `demolition`, with a 2.7 m buried-charge crater (`crater_c` 0.28), soil CLODS (no stone chunks),
  a crown of 9-12 jets at 45-50 degrees whose fastest throws 5-10 w, and a faint surge (alpha 0.2). Oracles, from the charge's
  1.7 kg by cube root, are in `munitions.test.ts`. **What data cannot reach:** a device's dust column is the shared
  `demolition_blast` emitter, named in code by `onDeviceDetonated` (a class's `dust` row is not read on that path), so the
  0.45 dust cap (rule 6) is not a `buried_charge` knob; retuning that emitter also changes the charge squad's `eod_breach` blast.
- **Why world space, not object space** (the coordinator's ruling on PR 1221): a standing building never moves or rotates
  at runtime (placed once and frozen, `freezeStatic`; its facing is gated), so its world frame is its object frame; world
  space also keeps a hole round under the non-uniform `buildingFitFor` scale. Anything that moves a standing root must
  move its holes with it.
- **Wall or roof is data:** `cutClassHole` dispatches on the class row's `hole.axis`; every call site hands both a wall
  face and a roof point.
- **The gate:** the gated scenarios hit no building, so they mint no holed material
  (`ThreeRenderer.building-holes.test.ts`, "an unhit map mints no holed material"; its falsifier, a hole on every building as
  it stands up, goes red). The GLSL was checked with `glslangValidator` (GLSL ES 3.00) outside the suite; its edge lattice
  is pinned line for line in `holed-material.test.ts`, because the TS mirror's seam test cannot see the GLSL copy.

## The staged collapse (GH-1197 P5)

- **Today's shroud is unchanged** (the lead's ruling 2: 2.4 s, hold 0.35, cover 1.25, the swap at 420 ms). On a building's
  `structureDestroyed`, beside its rubble decal, `spawnCollapseDebris` ADDS the flying debris (`units/collapse-debris.ts`): 40
  chunks a 3x3 by area, capped at 48 (6 a tile for a per-tile wall), launched from the roof line over 0-300 ms (the plan's
  `delayMs`), 60/40 AWAY from the side the building was last hit from (`lastHitFrom`, the shooter's position on its last
  `structureHit`; no hit, all round), 1.5-3.0 t and an apex of 2-4 t, clamped so every chunk rests INSIDE the rubble decal (the
  clamp wins where the two meet). The building's own masonry ramp, a quarter `gunmetal.2`. The landing debris' 12 dust billows
  (alpha 0.45) go with a flown collapse. A catch-up, or a collapse a versus seat cannot see, places the chunks at rest (state,
  like the decal). Rubble fades into its decal 90 s on, over 1.5 s, on the SIM clock: the P2 pool's own fade.
- `planDebris(..., exact)` takes the collapse's own range and apex, and the launch speed is now solved from the fall to the
  ground under the launch point (a roof or a wall is higher), so a piece rests within its range from any height.
- **Not in P5** (the coordinator's ruling Q1): the band-2 partial-collapse sag.
- The settled-rubble showcase for the gated `rubble` scenario: `RendererOptions.rubbleShowcase` (`&rubble`, sandbox only; see
  `visual-gate.md`).

## Sun glint on unit metal and glass (GH-1361 slice 1)

- **What it is.** One extra, wider lobe on the sun's DIRECT light, on the `glass` and `gunmetal` clones `surfaceMaterialFor` cuts
  (`units/sun-glint.ts`): `directSpecular += directLight.color * gain * smoothstep(cos 10deg, mix(cos, 1, 0.6), n.h) * step(0, n.l)`. Gain 2
  (`HDR_GAINS.sunGlint`), all three presets, no palette key (it rides the sun's colour). `directLight.color` already holds the sun's
  shadow, so a part in a building's shadow cannot glint. Reasoning and rulings: `docs/superpowers/specs/2026-11-16-sun-glint-design.md`.
- **The barrel tier (GH-2158, 8 Dec 2026, option B with D).** A straight tube lined up with H glints along its whole length, so on a
  vehicle the D5 point became a full-length white rod at zoom 3 that read as a tracer. A VEHICLE's `gunmetal` clone is now the `barrel`
  tier: its own shared uniforms, a 6-degree cone (`SUN_GLINT_BARREL_CONE_DEG`) at `HDR_GAINS.sunGlintBarrel` 0.45. Glass and every
  infantry weapon keep the `point` tier (10 degrees, gain 2). Only the caller can tell the two apart (a vehicle and a figure both name the
  role `metal`), so `mesh-vehicle.ts` passes `surfaceMaterialFor(..., { vehicle: true })`. The tier rides `userData`
  (`SUN_GLINT_TIER_KEY`), so `carrySunGlint` keeps it on a scar, running-gear or death-fade clone. Both tiers splice one GLSL string, so
  there is no new key and no new program. Measured on Metal (M5 Pro, 3840x2160, high, tick 30, arid, facing 0.375, z3), pre-bloom max:
  Lavi 4.56 -> 1.49 (0.76 with the glint hidden), Eitan 3.92 -> 0.98. The decision's "about 0.97" estimate assumed the peak was all
  glint; the Lavi's brightest barrel pixel is about 0.60 base plus 1.98 per unit of gain, so 0.20 would be needed for under 1.0 (measured
  0.990), and at 0.20 the line nearly disappears. The done-when was amended to a Lavi peak <= 1.5. Of the Lavi's 409 pre-bloom pixels
  over 1.0, 352 are the line itself (one pixel high, 176 px along each tube top, 1.01-1.32) and 57 are the bore evacuator and mantlet;
  bloom's high-pass is fully open by 1.01, so the line feeds a faint bloom.
- **The tube tier (GH-3125, 24 Dec 2026): the infantry `tube` role.** The same rod on bare steel a man carries (the RPG Team's tube,
  the Machine-Gun Team's barrel). The role is `tube`, never `barrel`: that word is the vehicles' tier. A team is ONE merged material,
  so it has one cone; what a part carries per vertex is `rlGlint`, a SHARE of the gain and not a 0/1 mask: 1 on `weapon` and `metal`,
  0 on cloth and on the painted `launcher`, 0.225 on `tube` (`sunGlintMergeShare`: `HDR_GAINS.sunGlintTube` 0.45 over the point's 2).
  Unmerged (a merge refusal, and every node-path build) the role's clone is the `tube` tier with its own shared uniforms, the point's
  10 degrees at 0.45. No GLSL, key or program is added on either path; unmerged, a file that splits its `weapon` mesh in two draws
  one more mesh. Read on an ideal tube (RPG firing, raised 9 degrees; glint alone = gain x the sun's 2.6 x the lobe): the peak falls
  5.20 -> 1.17, the vehicles' own, and with the steel's shading (about 0.6 on the Lavi) about 5.8 -> 1.8. That takes the bloom off.
  It does NOT narrow the line or make it rare: the strip over 1.0 is 13% of the tube's diameter (16% as `weapon`, 8% on a 6-degree
  cone), and with a 0.6 base the tube is over 1.0 at 16.4% of facings (17.8%; 10.0%). A lower gain does not fix that, the cone does,
  and a cone per part is a second value per vertex that changes every merged team's program text: not built. Computed, never
  photographed: no model file carries the role yet. The node path draws no unit glint at all until the lobe is ported. The tools-side
  role lists do not know `tube`, and some fail silently (`mesh_gait.ts` `measureHeldWeaponInBody` reads `weapon` and `metal` only):
  the model step extends them.
- **Geometry.** The camera is orthographic, so the half-vector H is the same everywhere: a glint depends on the surface NORMAL, never on
  screen position, and it moves as a unit turns. No flat surface can mirror this sun (water, roofs, windows), which is why only
  tilted and curved parts glint, and why the light on water (slice 2) is a term of its own, on the ripples' tilted sides.
- **Clones.** `Material.clone()` drops `onBeforeCompile`, so `carrySunGlint` runs at every site that runs `carryTeamMark` (scar, running
  gear, death fade). A running-gear clone's key already NAMES glint (it copies the base's), so the carry installs the patch without
  doubling the key; the hook set is tracked by identity, not by the key. A wounded copy chains its source's hook itself.
- **The flag.** `setSunGlintPass` is the `glint` layer; `stepSunGlint` runs every frame in `frame()` and writes the shared gain from that
  flag, so a hide holds across a repaint. It is independent of `unit-surface`.
- **Not in slice 1.** The WebGPU twin. The segment is in `UNIT_HOOK_SEGMENTS` with
  no node term (`UNIT_SEGMENTS_WITHOUT_NODE_TERM`), so a node boot draws the clone without it and the census names `rl-unit: rl-sun-glint`.
- **Gate consequences.** The glint is an HDR point on a lined-up barrel, so `vehicle` and `kitted` hold pixels over 1.0 and left
  `BLOOM_ZERO_SCENARIOS` (hiding bloom there moves 485 / 55 px). `glint` is checked on those two frames.

## Glint on ripple rings (GH-1361 slice 2, second version)

- **What it is.** Where a raindrop's ring spreads on the marsh or a road puddle, the side of the ring tilted toward the bright part of the sky
  shows a short pale dash along its edge, and the rest of the ring shows faintly. Water with no ring has no light. `glintAt` in
  `terrain/wet-shading.ts` is the maths and says what each number is; `terrain/mesh.ts` builds the GLSL from it.
- **Why not points.** The first version (23 Dec 2026) followed the rulings D3 and D5 of 16 Nov to the letter: round points on 2% of the water's
  cells, in the sun's colour at gain 2. Filmed on RL Old Mac it read as round white dots of one size, evenly spread, caused by nothing, and at
  zoom 2.5 they bloomed like small lamps. An overcast map has no sun to glitter either. Do not bring the points back.
- **Whose rings.** The shader's own (`rlRipple`), the ones that already bend the water. The white ovals beside them are the rain batch's splashes
  (`units/rain-maths.ts`), another system on other places. The two do not share a position.
- **Direction.** `uGlitterDir` is the ground part of the half-vector between the sun's side of the sky and the camera, written with the other wet
  uniforms. The camera is orthographic and never turns, so it is one direction for the whole map: down the screen and a little left.
- **Light, and why it cannot bloom.** `directSpecular += uWetSky * rlWetGlit` behind three's lights: the sky's colour, not the sun's, so no sun
  shadow falls on it. The gain is 1.6, the bright patch of an overcast over its average; sky x (gain + the water's own mirror) stays under
  the bloom threshold of 1.0 (real water returns a few percent of the sky at this angle, so the strength is an exaggeration, on purpose), and `ThreeRenderer.wet-ground.test.ts` holds that sum.
- **Where it compiles.** `WetProgram.glitter`, true in `WET_PROGRAM_TIERS.full` only: `high`, on a ground built under `weather: 'rain'`. Medium, low
  and every dry map keep their program AND their uniform list byte for byte (`height-blend-pins`, `theme-identity`). It is keyed on no map id.
- **Fog of war.** The term is multiplied by `glitterSight` of the fog pass's OWN shroud texture: exactly 0 over every tile not in sight now. The
  threshold is 0.88, because the corner of one unseen tile inside seen ground reads 0.876 (`wet-shading.test.ts` measures it).
- **Size.** The line is 1.8 pixels to each side, between 0.012 and 0.03 tiles, so it reads at zoom 1 and stays a line at zoom 2.5.
  The light takes 0.35 of the ring's life to rise: at 0.12 it peaked while the ring was smaller than its line, and at zoom 1 each one began
  as a dot. Panned in quarter pixels at zoom 1 and DPR 1 (SwiftShader, 79 glints), the hardest case, a glint's peak moves by 14 of 255 at the
  median and 47 at the 90th percentile.
- **Switches.** The `glint` layer hides it with the metal's lobe, through `writeGlitterGain`, which runs every frame. Reduced motion turns it off.
  The minimap's photograph is taken without it. The names keep `glitter`, as the cost probe and the film script read them.
- **Cost.** It runs in the ripples' own loop: one hash more for each ring line a pixel lies on, and one fog read where that is lit. The first version
  read at most 0.10 ms on RL Old Mac, against a budget of 0.3 ms at DPR 2. This one has not been read yet. The command: `pnpm perf:fx -- --breakdown
  --maps=ein_qasab --presets=high --dpr=2 --configs= --probes=no-glitter,full "--views=ein_qasab:17,39,1;ein_qasab:16,42,2.5" --rounds=8 --pairs=12x20
  --port=5231 --label=glint`. Read `paired` on `probe:no-glitter`: NEGATIVE is what the glint costs. `baseline` and `probe:full` should read about 0.
- **WebGPU: not drawn, and named.** The node ground draws a wet map DRY (`GROUND_WET_TERM`, and `GROUND_GLITTER_TERM` for this one), so the water
  itself has to be ported first (control C, the coverage, the ripples and their hash). After that the glint needs `glintAt` in the ripple nodes
  and the shroud as a texture node. It no longer needs the sun's shadowed colour, so no lighting model of its own.

## The vehicle death-program warm-up (GH-2217)

- **The hitch.** A living hull never draws its own parts (GH-2099 draws them through instanced sets) and its `WRECK_` subtree is
  hidden. The frame it dies, `releaseVehicleParts` hands the parts back to the clone and the wreck appears, so three compiled 4-5
  programs (the plain parts, their glint and `rl-unit-mark-3` variants, the charred `rl-soot` wreck) in that one frame, and the
  wreck's shadow depth program a few frames later. On ANGLE/Metal (M3 Pro) at the 150 and 400 checkpoints of
  `backend-curve-gate.ts`, merge on or off, that frame read 46.2 and 48.0 ms with the machine quiet (1-minute load 6-15, the
  GH-2217 A/B, the figures PR 2219 quotes) and up to 136 ms with it busy (load 16-46, GH-2215's runs).
- **The cure.** `warmVehiclePrograms` (`units/program-warm.ts`) compiles them at a template's FIRST clone, before the silhouette joins:
  the clone as drawn, its death fade (`beginMeshDeathFade`'s transparent clones, since `opaque` is a program parameter), and a depth
  stand-in per shadow-casting part built as `WebGLShadowMap.getDepthMaterial` builds its own. It compiles with a 1x1 off-screen
  target bound (tone mapping and output colour space are the only target-dependent parameters, and the game draws into the
  composer's target); the fade clones and stand-ins are kept for the renderer's life, or three would release their programs.
  Legacy path only. `window.__rlProgramWarm = false` (`--no-program-warm`) is the A arm.
- **Measured** (14 Dec 2026, M3 Pro, ANGLE Metal, 1280x720 DPR 1, `high`, 1-minute load 6-15): 42 programs, 32.9 ms of main thread
  summed over the roster's first spawns; timed frames that first drew a wreck compiled 0 programs (warm-up off: +5 and +1 at 150,
  +4 at 400), render max 12.6 / 19.4 ms at 150 / 400 against 46.2 / 48.0. The check is `--trace-draw-states`'s `wreck frames`
  line (`wreckFrameCompiles`, report-only).
- **The first blast (GH-2217, second slice).** The debris pool and the blast rings stand in the scene from boot and draw nothing until
  the first landing, so their 4 programs compiled in that frame: the debris colour (`rl-debris`) and shadow-depth (`rl-debris-depth`)
  programs, and the additive ring's two. A transparent `DoubleSide` material draws back faces then front faces, `flipSided` off and
  on, and `WebGLRenderer.compile` builds both. `warmBlastPrograms` hands both groups to the warmer at the FIRST frame, after the
  scene's lights and passes are in place (keys `fx:blast-rings`, `fx:debris`; once, by the warmer's key set).
- **A custom depth material is not compiled as it stands.** `WebGLShadowMap.getDepthMaterial` writes the part's side (flipped),
  `visible` and `wireframe` onto a `customDepthMaterial` before every shadow draw, so the warm sets the same three for its compile
  (`shadowSideOf`) and restores them; compiled as it stood (FrontSide), it built a program the shadow pass never used, and the
  debris depth program still compiled at the first blast.
- **Counting.** Three numbers programs from one counter shared by every renderer on the page, so the warm counts this renderer's
  programs newer than its highest id (`programsSince`), never an id difference: the blast warm is the first warm on a renderer
  that has drawn nothing, and an id difference read 62 programs for its 4. `programWarmStats().fx` is the blast pools' share.
- **Measured** (15 Dec 2026, M5 Pro, ANGLE Metal, 1280x720 DPR 1, `high`, 1-minute load 17-18): the 65 checkpoint's timed frames
  compiled 0 programs (before: `render#7 +2` debris, `render#151 +2` rings); the blast pools' warm is 4 programs (p60-p63 in the
  trace) and 1.6 ms of main thread at the first frame.

## The minimap photograph draws no effect, and waits for the ruin (GH-3136)

The minimap's ground is a top-down photograph of the scene (`photographGround`, and `photographGroundNode` on a node boot), kept
until something retakes it. A house that falls retakes it a few ticks later, with the blast still in the scene, so the flash and
the dust stayed on the minimap (20 s and more, seen on Metal). `hideForGroundPhoto`, the one hide list both paths share, now also:

- hides every EFFECT object, from one list, `effectObjectsForGroundPhoto()`: the four particle instancers, tracers, shells,
  bolts, the beam, the missiles, both flipbook meshes, the support aircraft, the blast rings, the smoke screen, the collapse
  shroud, and the muzzle-flash, explosion-burst, collapse-flash and smoke-plume zone meshes (resolved on each call: those exist
  only once their GLB has loaded). Each goes back to its OWN `visible`;
- sets every blast and muzzle light's INTENSITY to 0 and puts it back. Never `visible`: the light count is part of every lit
  program's key, and a light switched off relinks them all (what GH-3100 took out of this photograph).

The same list hides two things that are not effects and last no longer: the supply route (drawn only while the player looks at
logistics; the minimap draws routes itself) and a body fading out as it is evacuated.

Kept on purpose: both decal pools (craters, scorch, rubble, tracks), wrecks, the tunnel trail and props, and the garrison
banners. The smoke screen is out: the minimap never drew smoke of its own, and a photograph taken inside a screen froze it there.
A new effect added to the scene goes on the list: `ThreeRenderer.photo-effects.test.ts` fails on any top-level object the
photograph draws that it cannot name.

**The photograph waits for the ruin.** A house does not turn into its ruin at once: its standing model stays under the collapse
cloud for 420 ms, then the ruin grows in over 350 ms (longer when the ruin's file or textures are still coming, GH-2190). The
one retake came before that (the minimap asks every 5 ticks), so the minimap kept a house that was gone. `ruinWaits()` (a dead
building still draws its standing model, or a ruin is still growing) now counts as busy in `heldGroundPhoto`, like a waiting
chunk, and a photograph taken while it is true (`GROUND_PHOTO_HOLD_TICKS`' limit, or a retake asked for at once) is held again
from that tick (`notePhotographTaken`). At game speed that is still ONE photograph a fall, about 19 ticks after it, not 4.
The limit photographs a waited ruin ONCE (`ruinPhotoForced`): a ruin whose textures never decode would otherwise cost a
photograph every 20 ticks for the rest of the mission. The next fall clears the mark and counts its own limit from its own
tick, so it is still photographed. While chunks wait too, the limit is every 20 ticks, as GH-3100 left it.

**What this moves for GH-3146.** A fall off screen used to be photographed standing (already on the graphics card). Now the
photograph, about tick 19, is the first thing to draw that ruin, so the ruin's texture upload lands in the photograph's frame for
every off-screen fall, where before it waited for the camera. Read on Metal with the camera looking away before this ships.

**With GH-3146's tiled upload under it (2f73b9c15), that upload is no longer in the photograph's frame** for the five ruins
that have a picture of their own: the picture goes up in 17 steps, a frame apart, while the dead building still shows its
standing model, and `ruinWaits()` is true all that time, so the photograph waits through the tiles as it waits through the
cloud (`ThreeRenderer.tiled-upload.test.ts`, "the minimap photograph waits through the tiles"). The other eleven ruins draw
with textures already on the graphics card. The Metal reading with the camera looking away is still owed. One gap, older than
both: a building whose ruin FILE loads for longer than its cloud loses its standing model before any ruin exists, and a
photograph taken in that gap shows bare ground until the next retake.

Known limits, none of them new:
- **A node boot (`&gpu=`, sandbox only) still photographs a blast light.** three's node lights copy `color x intensity` once a
  frame id, and the photograph is drawn in a frame whose lights were already read, so the intensity write does not reach it.
  The effect OBJECTS are hidden there as on legacy. To close before the node path ships missions (GH-943).
- **A node boot marks its photograph before the buildings are updated** (`requestNodePhoto` calls `notePhotographTaken` first),
  so a photograph asked for between a fall's event and the next frame can keep the standing house. Same deadline.
- A man in the middle of falling, a ragdoll in flight and a vehicle in its death fade are drawn (1 to 4 px on the minimap).
- A garrison banner photographed stays after the garrison leaves, until the next retake.
- The spec's scene has no units, bodies, wrecks, swarms, rain, backdrop or grass field, and it passes any light: an effect
  parented under one of those, or a new effect light outside `FlashLightManager`, is not seen by it.

**Seen on Metal** (`tools/src/perf/minimap-photo-captures.ts`, long_crest, one house felled, 1280x720 DPR 1, headless, 24 Dec
2026; pixels of the minimap that differ from the picture before the fall by more than 24 of 765):

| build | photograph retaken | 3 s after | 20 s after | what the minimap shows |
|---|---|---|---|---|
| before (6a5277665) | 3 ticks after the fall | 225 | 225 | the dust and the flash over the house, for good |
| the first part alone (3c6909f0a) | 6 ticks after | 2 | 2 | no effect; the house still drawn STANDING |
| both parts (8511d009b, without GH-3146) | 25 ticks after | 48 | 48 | the ruin |

**The first part alone leaves the fallen house standing on the minimap**: the retake comes while the standing model is still
under the collapse cloud, as it always did; the cloud used to cover it. The wait for the ruin is this second part. It lands
after GH-3146, because it makes the photograph the first thing to draw an off-screen ruin, and it wants a Metal reading of a
fall the camera is not looking at before it ships. **GH-3100's frame numbers describe 6a5277665 only**: they were read before
either part of this, and before GH-3146, so none of them describes this tree.

