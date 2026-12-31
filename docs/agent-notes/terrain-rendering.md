# Ground, decals, scatter, props, foliage, haze, relief, crowns, light presets

Moved verbatim from `CLAUDE.md` (origin/main `f946bb16`, 2026-10-25) when that file was slimmed to its rules.
The rules distilled from these passages stay in `CLAUDE.md`; this file keeps the measurements, history,
reasoning and superseded statements behind them, unedited. Nothing here has been pruned yet.

<!-- CLAUDE.md lines 918-1208, section "The three.js backend" -->

- **The ground is SMOOTH since 2026-09-03, and the sim never noticed** (`terrain/ground.ts`,
  `terrain/surface.ts`). It was flat terraces by design -- corners never interpolated, vertices
  never shared -- for two reasons that are both retired: Pixi parity (report-only from
  2026-09-02, the backend deleted in WP-A3.3) and the palette guarantee, which the project lead had already overridden three
  times. Open ground is now **Catmull-Rom bicubic over tile CENTRES**, not corners: corner-bilinear
  is a low-pass, and a lone level-3 tile would draw at a quarter of the height the sim charges a
  climb for. Centres make the surface pass through every authored level exactly, so what the
  player sees and what `FlowField` prices agree. **A tile is a terrace iff `blocked[tile] !== 0`**
  -- the sim's own mask, so `^` ridges and building pads stay cliffs while `b`/`d` ramp, because
  infantry walks them. **The sim reads only the integer grid** (`flowfield.ts:149`, `sim.ts:2165`)
  and is untouched: determinism hash, `playtest` (byte-for-byte) and `balance` all unmoved -- this
  is the spatial twin of interpolating units to 60 fps while the sim ticks at 20. Units, decor,
  fog, smoke and trails all sample the drawn surface through `ground-height.ts`; three of those
  were found sampling a tile CORNER and fixed. Cost: +0 draw calls, +1.87% triangles, fixed per map.
  Open ground carries the supplied **sand** PNG (4 tiles per repeat), `^` walls the supplied
  **rock** PNG (2 tiles), both `NoColorSpace` and plain `RepeatWrapping` -- **never mirror-tile
  them**, it kaleidoscopes -- with roads (`r`) drawn by the control map's distance field (next
  bullet), not masked out as they were. Terrain is the fourth named palette
  exemption, and **since 2026-09-14 only its ALBEDO half survives**: the ground is lit and
  shadowed by the scene sun like everything else, so the *shade* is not an exemption from
  anything any more (`terrain/surface.ts`'s `SURFACE_SHADING_EXEMPTION`, and the paragraph
  `pnpm validate:meshes` prints -- `validate:assets` printed it until it was retired). The albedo is still exempt, on all open ground and on `^`,
  because it is a ratio to each image's own mean rather than a colour -- which is also why these
  six textures alone stay `NoColorSpace`. Two things worth knowing. **For a texture, the image fed to Meshy
  is the asset, not the model it produces** -- `art/blend/desert tile/`'s `.blend` bakes a
  scrambled UV atlas that tiles as noise, while the PNG beside it measured seamless (edge/adjacent
  ratio 0.95x). And **`groundTextureCheck` was structurally inert and is now
  deleted** (2026-09-03): textured ground is never one flat colour, so the `open-ground` crop read
  0.2330 / 6,721 distinct colours against a `<0.95` budget and the gate's only reference-free check
  could no longer fire on the defect class it was built for, or on anything, while printing PASS.
  What replaced it is the visible-toggle A/B — see the visual-gate bullet below.
- **The ground reads a CONTROL MAP, not per-vertex masks** (WP-A2 plan 1, 2026-09-25;
  `terrain/control-map.ts`, spec `docs/superpowers/specs/2026-09-25-ground-design.md`, whose
  Deviations R-1 to R-21 are the record). Two RGBA8 textures at `CONTROL_TEXELS_PER_TILE` = 8
  texels a tile: A holds open, rock, scrub and grove weights; B holds knoll, road distance,
  junction distance and the road-edge bend noise (R-6), all baked in TypeScript, so the GLSL is
  arithmetic and every number in it is unit-tested. Soft edges are a 0.5-tile band (D1: 1.5
  smeared a lone cover tile past recognition), bent ±0.2 tile by noise. A 256² R8 macro field
  (±7% luminance, ±0.04 hue) lies over it. Four things a later change will get wrong:
  **`wallAlbedo` is the ONE per-vertex surface fact left** (R-5): -1 on every top (sample the
  control map), 0 on a building wall, 1 on a ridge wall. A vertical face sits exactly on a texel
  boundary, so the map cannot tell the two walls apart. **Terraces stay hard**: a pad and a `^`
  top are never blended. But a ridge throws a 0.5-tile rock APRON onto the open ground beside it,
  never the reverse. Pads keep a hard edge on purpose (R-4, the rest of G3 is plan 2's).
  **Road tone lives in the shader** (R-3): a road tile's VERTEX colour is the open wash, and the
  road tone is mixed in by the distance field. Put the road tone back in the vertex and the SDF
  road steps at every tile edge again. A street authored two tiles wide is ONE street (2x2 road
  blocks are solid, and ladder rungs are not junctions); three-wide is unhandled, and no map has
  one. **Road grain shares `uKnoll`** (R-7) at its own 2-tile repeat and 0.6 gain. There is no
  road image any more; `road_track_tile.jpg` is still on disk and in `GROUND_ALBEDOS`, waiting
  for its own deletion task. Cost, measured on ANGLE/Metal M3 Pro at `64afcf3b`: **+0 draw calls
  on every view of four maps**, texture count +2 (A, B and macro in; the road image out), and
  **1.58 MiB** a 48x48 map with mips (A and B 768 KiB each, macro 85 KiB). `buildControlMap`
  costs ~50-68 ms a call, and **it runs only when what it reads changed** (fix wave I-1,
  `controlInputsMatch`): the decor array by reference, the draw mask and `cover` by CONTENT.
  Both halves of that are load-bearing -- `drawBlockedMask` returns a new array every call, so a
  reference compare never matches, and `sim.cover` is written IN PLACE when a structure dies, so
  a reference compare always does. A boot fires 3-5 terrain rebuilds (templates, decor sets,
  `setElevation`) and now builds the map once. See `docs/PERFORMANCE.md`, "The ground, plan 1".
  **A structure collapse SPLICES** (PR #509, `terrain/incremental.ts`, `terrain/tiled-mesh.ts`):
  the new draw mask, cover, terrace flag and field source are diffed against the last build,
  ground and scatter re-emit only changed tiles grown by `SPLICE_RADIUS_TILES` = 2 (Catmull-Rom's
  support) and copy the rest with shifted indices, and `updateControlMapRegion` rewrites in place
  the texels within `CONTROL_SPLICE_MARGIN_TEXELS` = 4 (0.2 bend + 0.25 band); a ridge
  tile changing still builds the map whole. **A road tile changes in play** (GH-3348: a gate across a road, a barrier on one) and
  reaches `ROAD_SPLICE_MARGIN_TEXELS` = 20, since a junction reads the road two tiles off; until 31 Dec 2026 it built the map whole
  too, 60 ms in the frame Qarn Hadid II's gate fell and 317 ms on a 124x124 map. Byte-identical to a full build: swept over all 1,724
  single collapses on every shipped map, 0 differences, and both margins are tight -- 1 tile
  differs on 13 relief maps, 3 texels on 25 maps (`packages/app/src/terrain-splice.test.ts` keeps
  chains and one witness per margin). The collapse frame at 4x CPU went 531-627 ms -> 95-103 ms.
  **Decor placements splice too** (`decor-place.ts`, `spliceDecorPlacements`): every placement
  belongs to the SOURCE tile that pushed it, a clump member lands at most a tile from its source
  and its height reads the field two further, so `DECOR_SPLICE_RADIUS_TILES` = 3; same sweep, 0
  differences, and 2 tiles differs on 10 collapses on 6 relief maps (a tuft at the wrong height).
  Profiled at 4x: 5.6-7.9 ms -> 1.7-3.2 ms. Left on it: the decor batches rebuilt whole, prop
  placements (a global sort and cap, not spliceable per tile) and the sim's own `recomputeFields`
  (9-19 ms at 4x). See `docs/PERFORMANCE.md`, "A collapse splices the terrain".
  **The road block in the ground shader is skipped where control B saturates**
  (`if (rlB.g < 1.0)`): there every road term is exactly 0, the golden A/B read 0 px, and its
  grain tap is a `textureGrad` whose derivatives are taken OUTSIDE the branch. Keep them there.
- **Ground decals are ONE pool class, two instances, on the SIM clock** (`decal-pool.ts`, the
  pure maths in `decal-maths.ts`). Persistent: 1024 stamps on a 4x4 grid (crater, scorch, oil,
  rubble). Fading: 4096 on 2x2 (tread, tyre). Both share one material and one program, and the
  oldest stamp is evicted (R-10). At full pools that is exactly **26,624 triangles and 2 draw
  calls**, measured. `ScorchDecalMesh` and `VehicleTrackMesh` are gone and their calls with them,
  so the net is +0 (R-11). Four rules. **`stampGroundDecal` is the one entry**: a shell landing
  (`shellHasLanded`), a vehicle kill (scorch plus oil) and a structure collapse (rubble, R-12)
  all go through it. It refuses a terrace centre (R-19) and routes by kind. **Age is sim time**
  (R-14): a stamp is dated `tickCount x 50` ms, and a frame presents `(tickCount - 1 + alpha) x
  50`. So a frozen gate frame never fades, and wall-clock fades would make `quiet` noisy.
  **`&decals` is the showcase** (R-16): `RendererOptions.decalShowcase` stamps every kind at
  three sizes on a flat, a road and a relief site, dated 0 ms, through the same entry. It is
  sandbox-only, and a mission never sees it. The option names the sandbox FORCE's anchor, and
  the showcase sits CLEAR of it (`showcaseAnchor`, fix wave I-2): every site at least
  `SHOWCASE_CLEAR_TILES` (10) from the force, as near as that allows, with the most kinds the
  map offers -- on `qarn_hadid` road (30,28), relief (34,31), flat (38,36). It used to sit on
  the force, under fourteen idle mesh units and the fight the drone started, and that frame
  moved 519-656 px between two captures of the same commit. The search costs ~50-60 ms, once.
  **`decal-maths.ts` is three-free** (F-27), and that is TIDINESS, not a requirement: `three`
  loads under node (`decal-pool.test.ts` builds meshes there, and tools resolves it through
  `packages/render/node_modules`), so nothing breaks if it slips. `decal-maths.test.ts` pins its
  direct imports.
  **Rubble is chips, not cells** (fix wave I-5): at most one soft, jittered disc per
  `RUBBLE_CELL_TILES` (0.1 tile) cell, the lattice turned by `2 pi seed`, thinned by the chip
  centre's radius from 0.55 r to the rim. The first cut filled whole 0.34-0.5-tile squares in a
  hard step, and on grass, where the ratio divides by the grass tone, it drew a checkerboard.
  The GLSL hash (`rlHash`) takes its multipliers AND its two shifts from `tile-hash.ts`'s own
  exports, which `tileHash` itself reads. **Tread is `dust.5` on every theme** (spec §5): the
  ground's road ruts are `limestone.6`, and the theme's `rut` tone is `dust.6` on green -- the
  old comment that called tread "the SAME rut tone" was wrong twice. **A stamp uploads its own
  slot** (`addUpdateRange`, M-1) rather than the pool's 0.64 MiB of dynamic attributes, and both
  pools index in 16 bits: 1.81 -> 1.65 MiB of buffers for the two.
  The AO pre-pass and the shadow pass never see a decal. This is by omission: the pool geometry
  has no `normal` attribute, so `isAoOccluder` drops it, and `castShadow` is false. **Proved on
  the real renderer**, by counting `renderBufferDirect` per object over one frame with the shadow
  map forced: each pool draws **1** time, the ground 2 (main + AO), and a shadow caster 3.
  **The sag lift is capped at 0.08 wu (`DECAL_LIFT_CAP`, F-23), and clipping remains.** Between
  vertices the grid is flat triangles, and over a bicubic crest the chord passes under the
  ground. Each vertex is lifted by the largest sag of its cells, up to the cap. Uncapped, it
  floated over units standing in the mark, and darkened a squad by p90 16 grey levels (8 capped).
  Measured on 2026-09-25 by `writeDecalGrid` over every non-terrace centre on a quarter-tile
  lattice, against the drawn surface, on `qarn_hadid` (level 0-7). Where every grid vertex is on
  open ground: craters 0; mortar scorch (r 0.876) 0.025 wu worst, 9 centres over 0.01; Grad
  scorch (r 1.07) 0.067; full-power scorch (r 1.6) **0.203 wu**, 3,749 of 22,464 centres over
  0.01, photographed as a straight cut edge at zoom 2.5 (`tel_marum`: 0.170). With no wreck
  over it, that cut reads as a pale, hull-shaped patch inside the scorch on tel_marum's steepest
  shoulder (review capture 16) -- the one clipping the approved cap leaves. **A grid vertex
  over a terrace or off the map samples the SMOOTH field** (`decalGroundY`, fix wave I-4): the
  drawn ground on open tiles, the field `buildTerrainSurface` fills in under a terrace, and the
  edge-clamped field past the rim; the decal shader discards what hangs past the edge. Holding
  the terrace vertex at the centre's height cut under a ridge-foot apron by 0.62 wu, and the old
  off-map 0 dived 0.38 wu on qarn's rim. Re-scanned on `qarn_hadid` at the fix: terrace class
  full-power 0.624 -> 0.202 wu (now the open-ground cap's own limit), Grad 0.520 -> 0.067,
  mortar scorch 0.433 -> 0.025, craters 0.21 -> 0; edge class 0.353 -> 0.043, craters 0.376 -> 0.
- **Grass and sand gather in clumps, on a density dial with a shed ladder** (WP-A2 plan 2,
  2026-09-27/28; `terrain/decor-place.ts`, spec Deviations R-2 to R-4). What §3.4 calls "scatter"
  is `decorPlacements`'s `grass`/`sand` families, not the flat grain mesh below (`buildScatter`,
  D9, next bullet) -- two different files, and the gate's `decor` layer witnesses the first while
  `scatter` witnesses the second. Members seed at `CLUSTER_SEED_P` = 0.114 and roll a radius
  `CLUSTER_R_MIN`-`CLUSTER_R_MAX` (0.5-1.2 tiles); `SINGLETON_P` = 0.19 places lone members outside
  any cluster. Both were raised 1.267x from the spec's 0.09/0.15 (same ratio, the lead's "raise
  seeds to hit 0.9") because R-3 (a member that lands on a road, building or off-map is DROPPED,
  never moved) costs real maps about 12% of density; all 26 shipped maps now read 0.731-0.920 of
  the spec's 0.9-an-open-tile target (mean 0.862). `GRASS_SCALE_MAX` = 0.9. **`SCATTER_DENSITY`
  (R-4) is the ship-time dial, currently 0.75** -- the approved shed ladder's first rung
  (1.0 -> 0.75 -> 0.5), scaling `CLUSTER_SEED_P`/`SINGLETON_P` together so a shed map stays
  clumpy rather than thinning into a uniform spread. It scales grass/sand only: trees, boulders,
  ditches, rocks, slabs and bushes are untouched by the dial. Every clump-shape test (Clark-Evans
  ≥ 0.7, family agreement ≥ 0.85, Ripley's K(1)/πr² > 1.4 at 1.71) is measured at dial 1, the
  unshed rule; a separate pin checks the shipped default clears 0.75 ± 0.08 of dial 1 on every
  real map. Road/building/ditch clearance is memoized per `composeTerrain` call
  (`WeakMap<Uint8Array, RoadGraph>` keyed on `input.decor`'s stable identity, since `blocked` is
  rebuilt fresh every call) so the unconditional `decorPlacements` call inside `composeTerrain`
  costs nothing extra on a road-free rebuild. **The 0.75 rung does not clear its own frame-cost
  budget, and the lead accepted the miss** ("Accept the miss", 2026-09-28): a clean,
  quiet-machine, n = 10 interleaved read (Task 12 part B, `docs/PERFORMANCE.md`) puts
  `beit_sahwan_outskirts` (22,24) z0.5 gpu p95 at 14.67 ms, +0.83 ms over main's 13.84 ms mean,
  over both the plan's +0.74 ms cap and the 14.5 ms ceiling, with no overlap between the two
  trees' sample distributions -- a real cost, not noise. A lower rung (1b, density 0.5, is the
  next one Task 5 measured clean) was available and not taken. Density 0.75 ships as the
  lead-accepted number; the "currently 0.75" line above is settled, not provisional.
- **The flat grain loses its discs and half its flecks (D9)** (`terrain/scatter.ts`). Limestone
  flecks halve to 2-4 a tile, rounded up so a tile never drops to one; ground discs retire
  outright. The `scatter` layer floor was re-derived by the one-third rule after the trim and is
  unchanged in shape, only in the reading it is a third of.
- **Props are one vertex-coloured batch, seven kinds, placed near structures and roads, capped at
  150 a map** (WP-A2 plan 2, Tasks 3-5; `terrain/prop-role.ts`, `terrain/prop-place.ts`,
  `terrain/prop-mesh.ts`, spec Deviations R-5 to R-8). The seven — `jersey_barrier`, `water_tank`,
  `satellite_dish`, `laundry_line`, `tyre_pile`, `rebar`, `wrecked_car` — are **Meshy-generated**
  (seven text-to-3D previews, approved "Use all 7"; four of the seven collapsed under the
  120-400-tri caps at first decimation and were re-submitted through the Meshy CLI's `remesh`
  command, 35 more credits, before Blender only strips materials, assigns a `PROP_ROLES` role and
  sets tri caps — this is an AI-art disclosure item, distinct from the desert/olive trees, which
  are re-exports of an EARLIER Meshy source). **The vertex colour is baked at LOAD, not export**
  (R-6): a GLB carries `extras.rl_role` and zero materials, exactly decor's contract, and
  `bakePropColors` writes the `color` attribute from `prop-role.ts`'s ramp table when the loader
  clones the geometry — so a palette repaint never needs a re-export, and `validate:meshes` checks
  props by the same "zero materials, every role known, tri cap from the table" contract decor gets
  (R-7), never by rendering them. Placement (R-3-shaped: dropped, never moved) draws from a
  roadside mix {jersey 0.35, tyre 0.25, wrecked car 0.15, rebar 0.25} near roads and a yard mix
  {water tank 0.25, dish 0.20, laundry 0.25, tyre 0.15, rebar 0.15} near buildings; a map with no
  building and no road loads none of them (R-8). **The whole batch costs +3 draw calls** — a
  plain `BatchedMesh` (`terrain/prop-mesh.ts`), drawn once each in the shadow, AO and main
  passes, with no `renderBufferDirect` wrap — and is invisible to `decor`'s own debug toggle —
  `props` is its own `DEBUG_LAYERS` entry and its own gate check (floors: `quiet` 767 px / 0.0465,
  `aftermath` 1783 px / 0.1505, both one-third-of-smallest-of-three, macOS/M3 Pro/SwiftShader).
  The tyre pile's `rubber` role was retuned twice on the lead's word after the first review capture
  (too dark to read): first one step up the `shadow` ramp, then to the `gunmetal` ramp's index 3 —
  through the role table both times, never a raw hex.
- **The olive is decimated by triangle count now, not vertex count** (R-9,
  `tools/terrain/export_meshy_decor.py`, `TREE_TARGET_TRIS` = 3000 replacing `TREE_TARGET_VERTS` = 3500,
  which had shipped 13,383-14,239 triangles because a vertex target says nothing about face count).
  The trunk and foliage are split and decimated SEPARATELY before rejoining — plain single-pass
  decimation collapsed the trunk/foliage colour boundary along with the canopy — and `tree_1`/
  `tree_2` stay byte-identical exports (an olive art judgement, out of scope to change). Shipped
  tri counts: 2,999 / 2,847 / 2,847. Measured where it costs the most: `wadi_halam_basin`'s decor
  triangle budget fell from 9.17M to 2.39M (-6.79M) at `centre-z1`. The desert tree's var1 and
  var3 trunks grow a **desert crown** (R-10) replacing their foliage objects, generated in Blender
  from a hand-rolled hash (never `mathutils.noise`, nondeterministic per process in Blender 5.2) so
  two exports of the same crown are byte-identical; the var1/var3 trunk objects themselves are
  untouched.
- **Foliage sways on the SIM clock, in the foliage material only; the shadow and AO passes keep
  the rest pose** (R-11, `terrain/sway.ts`). The clock is `presentationSimMs(sim.tickCount,
  alpha) / 1000` — the same sim-time source the ground decals already use (invariant 4) — never
  accumulated wall-clock `dtMs`, so a gate capture at a pinned tick repeats exactly and a
  `frame(1, 0)` repaint moves nothing. `SWAY_TOP` = 1.0 world unit above a foliage instance's
  origin (amplitude tapers to 0 at the base, full above it); `SWAY_AMPLITUDE` = 0.035 wu at weight
  1, period 3.8 s, with an 11 s gust cycle 1.4x the base amplitude for 2.5 s. The dead
  `GroveMaterial`/`groveMesh`/`groveMat`/`windClockMs` wind path (wired to an empty `groves` layer
  that has drawn nothing since the mesh trees shipped) is deleted, and GH-2257 deleted `grove.ts`,
  `buildGroves` and `grove.test.ts` with it (nothing imported them). Grove trees come from
  `decor-place.ts`'s `tree` family alone; its twin-tree tests are now the rule's only pin. Gate: `wind` is its own `DEBUG_LAYERS` entry and its own floor (406 px / 0.0284 on
  `quiet`, one-third-of-smallest-of-three; hiding it drives `uSwayAmp` to 0 and every foliage
  vertex snaps to rest at the frozen tick).
- **The fog of war follows the ground (GH-3054; the lead, 22 Dec 2026: "Yes, on every map").** `hasSight` (`three/fog.ts`) makes the
  same comparison as `Sim.losRay`, on the sim's integer grid, for the player and for the versus computer (`fog-tracker.ts`).
  `fogReliefOf` is the one place that hands over the ground and the sim's two heights; never copy the numbers.
  `tools/src/fog_height.test.ts` asks `Sim.canObserve`, tile by tile, on every shipped map. Not covered: smoke. **A gated scene on a hilly map needs a unit that can see its subject, or no fog**: the four `qarn_hadid` scenes
  take the spectator's view (`QARN_CLEAR`, `qarn-scenes-lit.test.ts`), which draws the enemy too, so check who stands in the frame.
- **A man in a building lifts the fog from his window (GH-3064).** Which tile he looks from, how many levels his floor lifts him and how
  far he sees, a field work's bonus included, are `Sim.lookoutTile` and `Sim.lookoutOf`, handed over by `fogWindowOf`; never work them
  out again. `Sim.canObserve` itself won't do: it says a pinned man sees nothing and it stops at smoke, and the fog does neither.
  `tools/src/fog_window.test.ts` puts a man in every building of every shipped map and compares the whole map with `canObserve`. Before,
  the fog looked from the middle of the house and about half of what the men saw was dark. Cost of one refresh (every 4th snapshot) with
  300 units, in Node on an M3 Pro, 23 Dec 2026: `khan_rafid_2` with 124 of them inside 0.31 -> 0.61 ms, `long_crest` with 20 inside
  0.40 -> 0.53 ms. One man in each of the 82 houses of `khan_rafid_2` and nobody else, sight 10: 0.46 ms, against 0.18 ms for the same
  82 men beside their houses (medians of 200 after 60 to warm up; a single cold call reads about 3 ms).
- **Dust haze lives inside the fog-of-war pass, spliced BEFORE the shroud mix, and only where
  depth < 1** (R-13, R-14; `three/haze.ts`, `three/fog-pass.ts`, `three/time-of-day.ts`). It
  mixes toward a SCENE-REFERRED tint — the fog pass runs on the composer's HalfFloat, pre-tone-map
  target, so the haze colour is the tint's linear value times the same
  `(sunIntensity · sun.y + hemiIntensity) / π` factor lit open ground sits near, which is why haze
  neither darkens bright ground nor glows on it, and why dusk's haze reads dimmer by the same
  ratio as its light. Two terms, added: a FAR term ramping to the active preset's `hazeFar` at
  `HAZE_RAMP_TILES` = 20 tiles ahead of the camera's focus plane (`HAZE_FORWARD`, the camera's own
  view direction); and a LOW-LYING term reaching `HAZE_LOW` = 0.06 at `HAZE_LOW_LEVELS` = 2 levels
  below the map's own MEDIAN open-ground level, computed once per terrain rebuild
  (`hazeReferenceLevel`). **A flat map has no low-lying term at all** — every open tile sits at the
  median, so `levelsBelowRef` is 0 everywhere (`quiet`, on `beit_sahwan_outskirts`, moves only from
  the far term; Tel Marum's basin IS its own median, so `relief`'s haze floor is the far term alone
  too — the low-lying term has no gated witness, only `deir_amun`/`umm_zeitoun`/`qarn_hadid` carry
  open ground below their own median). `haze` is its own `DEBUG_LAYERS` entry driving `uHazeAmp`;
  floors (one-third-of-smallest-of-three, macOS/M3 Pro/SwiftShader): `quiet` 986 px / 0.2515,
  `relief` 0 px / 0.1291 (under pixelmatch's threshold everywhere, so the magnitude floor is the
  whole check). The haze reads noticeably weaker over fog-shrouded ground than the approved mock
  (+3.7 vs the mock's +16) — the lead's ruling, 2026-09-28, is "keep as built": R-14's ordering
  (haze before the shroud, inside one pass) stands.
- **Relief reads through two ground-shader terms, both presentation-only** (2026-10-15,
  `terrain/relief-read.ts`; mock and decision in `docs/superpowers/specs/2026-10-15-relief-read-design.md`).
  Smooth open ground turns its normal only a few degrees over a 3-4 level bluff, so before this
  relief read almost entirely through the terraced `^` walls. **A, slope light**: for LIGHTING
  only, the world normal's tilt becomes `atan(RELIEF_SLOPE_GAIN x tan(tilt))` (gain 2), capped at
  `RELIEF_SLOPE_MAX_TILT_DEG` (38) so a shade face never falls to sky light alone, and never
  flattened; flat ground and walls are untouched, shadows still come from the geometry. **B, height
  contours and tint**: on ground TOPS only, a thin line where the surface crosses a HALF level
  (constant pixel width via `fwidth`) and a tint by height relative to the map's MEDIAN open level
  -- the same median the haze's low-lying term reads (`hazeReferenceLevel`) -- so a flat map, all
  whole levels and all median, does not move. Debug layers `slope-light` (gain to 1) and
  `height-contours` (both amplitudes to 0) are uniform writes nothing per-frame re-asserts, the
  `macro` standard. Floors are a third of `tools/src/perf/relief-read-signal.ts`'s reading (the
  gate's own capture, 3 runs, bit-identical); with the shader terms removed both read 0 px /
  0.0000. **The frame cost**: +0 draw calls, +0 programs, +0
  textures, ALU per ground fragment only. It was timed and closed under GH-804: about +0.15 ms median at every
  preset (high, medium, low; M3 Pro, ANGLE/Metal, DPR 2), under the 0.3 ms line, taken at load average 3-10 on a
  shared machine, not a quiet one; `low` on `qarn_hadid` is the one cell near +0.3 ms. The earlier timings were swamped by load. A valley
  AO boost (no visible effect) was rejected; the tell-crown summit landed after it (next bullet).
- **A tell's `^` crown draws as a smooth ROCK summit, lifted 2 levels, presentation-only**
  (`terrain/crown.ts`). A crown is a 4-connected `^` cluster of at most 12 tiles that is a SUMMIT:
  every 8-neighbour open in the SIM's mask (another ridge, any building, a low-profile wall all
  disqualify) and at or below the cluster's lowest level -- 20 of the 61 small clusters on the
  shipped maps (`packages/app/src/crown-summit.test.ts`, against an independent count); the rest
  are ridge fragments, escarpment bits, wadi rocks and fortified hilltops, and stay terraces. The
  lift goes to a renderer-side copy of the levels and the crown leaves the DRAW mask only; the sim's
  elevation, `blocked` and sight never change. **2 is the sim's `BLOCK_RISE`, and that is the
  point**: mirrored over every crown-crossing ray (and checked ray for ray against the real
  `losRay`), today's flat pad looks open on 74-81 % of rays the sim blocks, lift 2 on none, and
  lift 3 makes 10.6 % of Tel Marum's rays look hidden while the sim sees through them. The pin is
  `CROWN_LIFT_LEVELS === BLOCK_RISE`. It reads as rock because `tileSurface`/`groundTone`/
  `buildScatter` key rock on the `^` symbol rather than the mask (#635); in the control map a crown
  is rock that BLENDS (a 1-tile `CROWN_SKIRT_TILES` fade) where a terraced ridge stops hard with a
  0.5-tile apron. Rocks, slabs and boulders within 4 tiles of a crown are SEATED on the slope
  (`decor-place.ts` `seatedY`: sunk to the lowest ground under a contact radius, at most a fifth
  of their own height -- the first cut buried slabs whole). **Gate witness: the minimap.** Neither
  gated crown (`relief`'s at (24,20.5), `aftermath`'s at (11,8)) is in its 3D frame, so the `crown`
  debug layer is checked in the crown's MINIMAP box, LAST in each scenario's list, through
  `__lions.redrawMinimap` (`Minimap.redrawGround`: a fresh ground photograph with every dot,
  marker and flash replayed from the last draw -- a plain redraw also walks the units to the
  capture tick, and the ground photograph itself carries transient glows a stale one does not).
- **`day` is the light preset, not a table lookup, and it is byte-identical to what shipped before
  this plan** (spec §3.6, R-12; `time-of-day.ts`). `LightPreset` (`dawn`/`day`/`dusk`, each with
  its own sun direction, intensities, `hazeFar` and an optional sky-tint `hazeKey`) reproduces
  today's constants exactly for `day`: `hazeFar` 0.12, `hazeKey` null; dawn is 0.16 with no sky key,
  dusk is 0.18 with `hazeKey: 'dust.1'`. `day`'s LIGHTS are bit-identical to what shipped before
  this plan, enforced by a test that compares bits, not a tolerance — but `day` is not a 0-px A/B
  any more: since Task 9 spliced haze into the fog pass, `day` is hazed at 0.12 like every other
  preset, and four of the five gated scenarios move against their pre-haze captures (`open-ground`
  is the one that does not, per the haze bullet above). `night` resolves to `dusk` (D10 — it is not
  its own light yet). `RendererOptions.timeOfDay` is read off `map.time_of_day` by the APP's
  `timeOfDayOf` (`packages/app/src/time-of-day.ts`), which validates only `&tod=` against the four
  names — a mission's own authored value is trusted to `validate:data`'s schema enum and is never
  re-checked by `isTimeOfDay` — **not** added to `packages/sim/src/mission.ts`'s `map` type, because
  the sim never reads it (R-12, the four invariants stay clean). Two missions author it today:
  `beit_sahwan_breach` (dawn) and `beit_sahwan_0_tutorial` (day, i.e. unchanged).
  **`&tod=` is sandbox-only** (`sandbox-help.ts`'s flag table) and applies only when there is no
  mission; a mission's own `time_of_day` always wins over `&tod=`, so it is not a real
  player-facing control. The visual gate's `dusk` scenario is REPORT-ONLY — captured, printed, no baseline,
  no vote — because a new preset with no prior baseline has nothing to diff against yet; it exists
  so a human reviewer (not the gate) can look at it.

## The wetland theme (GH-871 P2)

P2 wired a fourth theme, `wetland`, with stand-in art (spec: `docs/superpowers/specs/2026-10-28-rain-terrain-design.md`,
section 12 is "P2 as built"; plan: `docs/superpowers/plans/2026-10-29-wetland-p2.md`). Its one map is `ein_qasab`, held out of
the Free Play list. No shipped map changed theme, so the 35 terrain pins, the three shipped `theme-identity` entries, the
determinism hashes and the visual baselines did not move. Each bullet below is a rule a change will get wrong.

- **Two per-theme tables sit beside `TERRAIN_THEMES`, both `Record<TerrainTheme, ...>` so a theme cannot fall back to
  another's** (`packages/app/src/terrain-themes.ts`). `TERRAIN_SLOT_TEXTURES` names the four slot images a map's tiles
  sample (`rock`, `scrub`, `grove`, `knoll`) and `rendererOptionsFor` turns them into the four `*TextureUrl` options.
  All four themes name today's shared four files (R-2); P3 gives `wetland` its own five in the commit that ships them,
  with five `GROUND_ALBEDOS` means. `TERRAIN_WEATHER` is `rain` for `wetland` and `clear` for the rest, and
  `rendererOptionsFor` spreads `weather: 'rain'` only when it is `rain`. **Nothing reads `weather` until P4's
  `rainLight`**; `theme-identity.test.ts`'s `weather: 'clear'` arm is a tripwire for that reader, and it cannot go red
  today by design. `TERRAIN_GROUND_TEXTURE.wetland` is `green_basin_tile` (a sward image; the ratio form recolours it
  to `fen.0`).
- **The family remap is a RENAME at the push site, never earlier** (`TerrainTones.familyRemap`, `decor-place.ts`'s
  `remapped`). `{ grass: 'wet_grass', bush: 'shrub' }`. Every roll, jitter, scale and variant is computed from the
  ORIGINAL family; only the `family` field written into the placement is renamed. Remapping before `openObjectScale`
  would make `wet_grass` miss `GRASS_SCALE_*` and the tuft would stand taller than the units it hides. The test is a
  rename-only one: a wet map's placements equal the same input without the remap, family name aside. `NO_TWIN` is
  `{cedar, oak}` (the oak never places a grove twin, as the cedar never does; its own GLBs, 5.0 / 4.2 / 3.4 m, since GH-3059). The remap does not touch
  `sand`, `rock`, `slab` or `boulder`.
- **The marsh branch goes BEFORE the boulder branch, in `familyFor` and in `decorFamiliesFor`, and that order is
  load-bearing.** A `~` tile sets the boulder mask (the vehicle wall it shares with `b` and `d`), so a marsh that fell
  through to `if (boulder) return 'boulder'` would draw a field of rocks where the sim says mud, and no reed anywhere.
  It is the same reason `ditch` is checked first. The marsh branch returns `reed`.
- **`marshWaterAt(decor, width, height, x, z)` is the one water function** (`terrain/shared.ts`, three-free: `fbm2`
  over `tileHash`, no `Math.random`). A weight in `[0, 1]`, open water where `>= 0.5`. It is WORLD-ANCHORED, not scaled
  to the marsh's bounding box, so a marsh of any shape reads the same and the share is a property of the field, not
  of the map: **a new marsh map must measure its own share.** Two fields, the larger wins: a thin band around the
  isoline of one fBm (a meander: period 1.2 tiles, half-width 0.12, 3 octaves, seed 6101) and a threshold of another
  (a pool: period 1, threshold 0.4, soft 0.04, 3 octaves, seed 6203). Water is kept 0.25 tile inside the marsh
  boundary with a 0.1 ramp (`MARSH_WATER_INSET`, `MARSH_WATER_RAMP`), so it never laps a causeway, a bank or a road.
  The S-4 gate is a water share of 0.25-0.35 inside the marsh tiles. Over 36 placements of a 6x6 marsh the share
  has mean 0.298, min 0.199, max 0.387 (29 of 36 in band); the greybox's is **0.3119**. Coarser periods (2.5-3.5
  tiles) gave far wider spread, so the features are about a tile across. P3 retunes with the real mesh; P4's control-C
  bake samples this same function.
- **Reed clumps** (`emitReedMat`, pass 0): a `~` tile places **three clumps** (`REED_CLUMPS`; P2 placed one plus a 50% second, mean 1.5, and the lead
  ruled three on 30 Oct after the P3 R1 measurement: the reed share at zoom 1 was 29% of the marsh at 1.5 clumps and is 49% at 3, 72% of the dry part,
  against the sheet's 65-75%). Clumps 0 and 1 keep their P2 streams, so their centres, variants and yaws are unchanged; clump 2 has its own (centres
  13337..14143, variant 14251/14363, yaw 14479/14591, grepped unused). Each clump tries up to four jittered centres (jitter 0.9 tile, twelve
  stream pairs 10453..14143) and takes the first whose `marshWaterAt` is below 0.5; if all four are water the clump is
  dropped. Scale is the per-tile 0.8-1.2 roll. Measured on the 6x6 test marsh: 108 expected, 102 placed (5.6% dropped,
  limit 20%; at 1.5 clumps it was 54 and 50). The footprint (about 0.8 tile) is P3's, tuned with the real mesh.
- **The waterside pass is pass 3 and `DECOR_PASSES` is 4** (`emitWaterside`, R-8). A plain open tile (`familyFor` gives
  `open`, `isOpenScatterAt` allows the jittered spot) within Chebyshev `reach` (1) of a `~` tile rolls `waterside.p`
  (0.12) for a `willow`, scale 0.85-1.15. **A tile where pass 2 rolled a tree is skipped**, through a shared helper,
  `openTreeBand`/`openScatterRollsTree`, so the two passes can never disagree about which tiles hold a tree: one trunk
  on a tile, never two. The pass has fresh streams, grepped unused in `decor-place.ts`, `prop-place.ts`, `scatter.ts`
  and `grove.ts`: roll 12301/12413, jitter 12541/12653, variant 12739/12823, yaw 12911/13007, scale 13121/13229. Both
  `starts` allocations use `DECOR_PASSES`, so the splice is four-pass. A direct `spliceDecorPlacements` case (a wall
  reopened with no rubble on a ring tile, a willow roll under 0.12 at 12301/12413) is the real pass-3 splice witness:
  the plan's "house beside the marsh" case in `terrain-splice.test.ts` cannot catch a pass-3-skipping splice, because a
  collapsed building leaves rubble of cover 1-2 and never plain open ground.
- **The marsh floor and its ragged shoreline** (`terrain/tones.ts`, `terrain/control-map.ts`, `terrain/shoreline.ts`).
  `tileSurface` gives a `~` tile `scrub` at `SCRUB_TIER_STRENGTH[0]` (0.4), after road, grove and knoll; `groundTone`
  gives it `quantise(composite(background, tones.marsh, 1))` when `tones.marsh` is set, the open wash otherwise, so a
  theme without the field is byte-identical. The marsh floor tone is **`mud.2`** (`#584535`). The S-6 look found the
  tile staircase ugly, and the cause was the per-tile VERTEX COLOUR, not a control-map weight: the control map blends
  the scrub albedo across a soft edge but carries no marsh colour. A road has no such step because its tile carries
  the open wash and the road tone is baked into control B's distance field. So the raggedness lives in **per-vertex
  colours on fringe tiles** (`shoreline.ts`, hooked in `ground.ts`'s `groundTileEmitter`): a fringe tile (a tile that
  takes the marsh tone and has an opposite neighbour among its eight) is emitted as the existing 4x4
  (`SURFACE_SUBDIVISIONS`) patch, 25 vertices, and each vertex mixes the open wash and the marsh tone by
  `marshWeightAt`. That is the control map's own recipe: wander the query point by noise, weight the 3x3 tiles by the
  overlap of a window centred on it, renormalise over the tiles that MAY take the tone (a road or causeway, a ridge
  and a building pad are left out, and a vertex of such a tile is never computed). Constants: `SHORE_BAND_TILES` 0.5,
  `SHORE_WANDER_TILES` 0.45, `SHORE_WANDER_PERIOD_TILES` 1.6, 2 octaves, seeds 6307/6409. Measured on a straight edge:
  the 0.5 crossing swings 0.50 tile between rows, tone is exactly 1 at `x <= 7.44` and exactly 0 at `x >= 8.41` (the
  worst-case reach past the boundary is 0.70 tile, 0.41 observed). The first cut (wander 0.35) swung only 0.39, hence
  0.45. **It is gated twice**: the theme must have a marsh tone AND the map must have a `~` tile (`shoreTileMask`
  returns null otherwise), so every shipped map draws its old 4-vertex quads. No shader change: `toGeometry`
  linearises non-byte vertex colours, so the sRGB mix is converted there; nothing in the ground program, the control
  textures or the `GroundMaterial` uniforms changed, so every theme's program digest is untouched. On a relief map the
  fringe tiles are the patch a hillside tile already is (byte-identical positions); only a FLAT map's fringe grows,
  from 4 to 25 vertices (a flat plane cannot crack), and that path is not exercised by `ein_qasab` (it has an
  elevation grid). The splice radius (2 tiles) covers the one-tile dependence and a test pins splice equal to a full
  build. Known looseness: the mix is in sRGB unit space (a linear-space mix would be a little brighter mid-band);
  decals on a fringe tile read the tile's single base tone; the albedo-mottle edge and the colour edge follow
  different wander noises; and **a marsh|fen|road T-junction corner has a one-vertex colour step** (`homeMarsh` is a
  per-tile verdict; no corner test). P4's control-C weight could replace the vertex mixes; `marshWeightAt` is written
  to be the bake's source function for that.
- **The stand-ins (R-1), and P3 swaps rows, never names.** The five new families draw shipped GLBs in P2 and take
  their own tint by key from `decorColors`: `oak` is `cedar_{0,1,2}` (height-true to 5.0 / 4.2 / 3.4 m; foliage
  `scrub.1`, trunk `mud.2`), `willow` is `desert_tree_{0,1,2}` (an open crown, 2.9 m, short and said so; foliage
  `fen.0`, trunk `mud.2`), `shrub` and `reed` are both `bush_{0,1,2}` (0.9 m; shrub foliage `scrub.1`, trunk `mud.2`;
  reed foliage `dust.5`, trunk `scrub.1`), `wet_grass` is `grass_{0,1,2}` (foliage `grass.3`). Silhouettes are wrong
  by design, so a capture judges TONE and PALETTE only. `shrub` and `reed` share URLs, so a wet map fetches the bush
  GLBs twice under two keys (about 130 kB, P2 only). **P3 changes `DECOR_MESHES` rows, `TERRAIN_GROUND_TEXTURE.wetland`
  and the `TERRAIN_SLOT_TEXTURES.wetland` row; it never renames a family id or a table key.** Census with the stand-ins
  on `ein_qasab`: 1,416 placements, about 0.533 M triangles (reed 447, wet_grass 473, oak 68, shrub 176, willow 13,
  rock 135, boulder 64, slab 40). The 0.9 M ceiling is P3's measurement, with the real meshes.
  **The stand-ins are gone (GH-3059, 27 Dec 2026).** Oak, willow and shrub draw their own GLBs from
  `tools/terrain/fit_meshy_wet_trees.py`; the tints above did not move. `ein_qasab_3` places 869,989 triangles, 96.7% of the
  ceiling (`tools/src/ein_qasab_3_marsh.test.ts`). `olive.0` was tried on the willow for a greyer green and turned it tan: keep `fen.0`.
- **The tone history, so the next retint knows what was tried (S-6, 29 Oct).** `fen.0` `#75A659` -> **`#7F9F57`**
  (hue 98 -> 87, luma 150 -> 147, HSL S 0.302 -> 0.292); `fen.1` `#4B7135` -> **`#4F6732`**; the marsh floor `mud.3`
  (`#413327`, lit mean about `#342E23`, read as burnt holes) -> **`mud.2`** (`#584535`, luma 53 -> 72; `mud.3` itself
  untouched, and `rut`, `spoil` and `trunk` stay `mud.3`); `basalt.0` `#4B453D` -> **`#625A4D`** (luma 70 -> 91, hue
  37). The lead asked for fen toward the mood board's hue 54. **That was unreachable under the 15.6 floor**: the floor
  is the CIEDE2000 distance from the KDF uniform `olive.1` (`#6E7449`, hue 68, luma 112), so a green clears it by being
  lighter or more saturated or farther in hue, and hue 54 is CLOSER to `olive.1`. Hue 54 clears only as a mustard
  (`#9D9545`, HSL S 0.39, more saturated) or a pale straw (`#A09752`, no longer green); the mood board's own scrub
  (`#54502B`) fails at 13.01. Hue 87 at luma 147 is the furthest olive-ward that is still darker and less saturated
  and clears. To go further the lever is the KDF uniform's tone or the floor, not a ramp pick.
- **Readability floors, as pinned** (`tools/src/wetland-readability.test.ts`, `foliage-figure-ground.test.ts`; all
  CIEDE2000 against `olive.1`). The open ground `fen.0` is **15.82** (floor 15.6; was 18.37). The five wetland
  families clear the 12 foliage floor: oak and shrub 12.60, willow 15.82, reed 15.65, wet_grass 21.30. The
  **`low` scatter tussock (`fen.1`) is 8.44 and does NOT clear 12** (it was 9.34, spec 4.2 verbatim): a known debt,
  pinned with `toBeCloseTo` to two digits and a "delete when retinted" note, because it is the scatter tussock and not a
  foliage family and the wetland figure-ground gates the five families only. Darker `fen.1` candidates that would lift
  `low` toward 12 (`#46562E` clears at 12.14) collapse into `scrub.1` (dE 2.6-4.0), which is `cover[1]` and the
  oak/shrub foliage, so they were not taken. Side effects to watch in a capture: `fen.1` vs `scrub.1` (`cover[0]` vs
  `cover[1]`) is 4.85 (was 7.49), and the marsh floor vs the road `mud.1` is 7.74 (was 14.30); neither is pinned. The
  boulder tint `basalt.0` is 12.5 from `overcast.3` and 11.9 from `overcast.4`, each pinned above 10.
- **Ein Qasab is held out of the Free Play list by `UNLISTED_MAP_IDS`** (`packages/app/src/ui/menu.ts`, a
  `ReadonlySet` of `['ein_qasab']`; the picker's card loop skips it, so 35 of 36 maps are listed). It stays in
  `SHIPPED_MAP_IDS` (the worker pin test forbids removal) and `/free-play/ein_qasab` and `?sandbox=ein_qasab` still
  boot it (dev paths, by the lead's allowance); it is NOT a versus map. **Delete the entry when P3's art lands.**
  A test pins the set to exactly `['ein_qasab']` and every entry to a shipped map. The `freePlay.map.ein_qasab` copy
  was kept so P3 lists the card again with no copy to rewrite.

## The valley backdrop (Wadi Halam IV, GH-161)

Record: `_coord/wadi-halam-look/` (proposal, kit spec, render-2 notes). Code: `packages/render/src/three/terrain/backdrop*.ts`.

- **Two layers.** A 1-tile floor ring (`floorHeight`: the rim blended to its mean over 10 tiles, an 18-tile swell; pasture coloured by a 4-texel-a-tile bake from palette keys) and the kit (`backdrop-kit.ts`: the map's explicit `pieces` merged into ONE mesh, plus an instanced olive batch and an instanced house batch). The floor runs to the 48-tile margin. (Culling it at the fade left a stair-step edge at dusk: faded floor and the clear colour differ a little after the fog pass.) Only the 8-tile ring around the map is in the AO pre-pass (`AO_RING_TILES`); the rest is `rlAoExempt`.
- **Heights are baked per vertex from the floor** (`y = floor(x,z) + lift + ys * local - FOOT_BURY`), by the drawn mesh's own triangulation. That replaces the render-2 mock's per-piece tilt: no seam at the rim, no gap beyond it, neighbours agree at their seam by construction. `lift` is the authored exception (a crest on a wall, scree on a wall's surface, a terrace on a hillside).
- **Placement convention** (pinned in `backdrop-kit.test.ts` against `layout.py`): rot 0/90/180/270 = the piece stands on the west/north/east/south side and extends away from the map; `s` runs north/east/south/west; `mirror` flips `s` and the winding.
- **Never covers the lozenge.** `backdrop-lozenge.ts` is the check, `tools/src/backdrop_lozenge.test.ts` runs it on the shipped GLB over each map's real rim, for the full meshes AND the LOD1 twins. Far-wall terraces are set back 0.52 tile (`TERRACE_SETBACK`): their tread starts 0.3 m up and they overlap the map by 1.5 m. Zoom does not matter to the geometry (orthographic), only to what a frame reaches.
- **AO.** The kit is out of the pre-pass. The FLOOR STAYS IN: taking it out changes the AO band along the lozenge's rim (measured, `capture.ts --lozenge`). The map's own base wall (the brown strip along the near edges in a `before` frame) is hidden under the floor by design; it is outside the playable ground.
- **The near ground tapers onto the floor** (`TAPERED_PIECES`: the slopes, their corner, the outer corners) between `FADE_FROM` and `FADE_TO` of the margin. They ended as a cliff facing the camera; faded to the background it read as a ragged black void. Far-side pieces keep their height. Corner terraces (`CORNER_TERRACES`) stand where the fade has not yet taken them: a slab wholly past it is a hard-edged black quad.
- **Cost at minimum zoom is triangles.** About 7 ns per rendered triangle there (the tiler), so LOD1 below zoom 0.6 (`LOD1_BELOW_ZOOM`, by zoom band, never distance) and half the olives (`OLIVE_SHARE_AT_MIN_ZOOM`) are what keep it near budget. `tools/src/wadi-look/parts.ts` splits a frame by part; `cost.ts` is the A/B with paired rounds; `cold.ts` boots fresh browsers with and without the kit (its request aborted).
- **Instruments.** `capture.ts` (before/after, `--lozenge` pixel witness with a `control` shot for the page's own noise: ambient dust differs between any two captures), `cost.ts`, `parts.ts`. Own port, Metal, music off.
- **Rebuilding the kit:** `blender -b -P tools/backdrop/build_kit.py -- --out art/src/backdrop/wadi_halam_kit.blend`, then `blender -b art/src/backdrop/wadi_halam_kit.blend -P tools/backdrop/export_kit.py -- --out art/meshes/backdrop/wadi_halam_kit.glb`, then `pnpm encode:meshes`. The atlas is byte-identical run to run (md5 `bf2af79f...` since the house swatches).

## The wetland's procedural art (GH-871 P3)

Reeds (`decor/reed_{0,1,2}`), winter grass (`decor/wet_grass_{0,1,2}`), the round bale and the culvert mouth (`props/`) and five ground
tiles are code-built (`tools/terrain/build_reeds.py`, `build_wet_grass.py`, `build_wetland_props.py` over `wetland_kit.py`;
`tools/textures/author_wetland_tiles.py`; sources under `art/src/terrain/wetland/`). `export_wetland_p3.py` writes the GLBs.
- **Never a single-sided card.** Decor draws `FrontSide`; a blade is a 3-triangle cone or a double-sided 2-triangle ribbon.
- **Hash, not noise.** `wetland_kit.hash01` is an FNV fold with a murmur3 finaliser (a bare FNV step left consecutive inputs 0.94
  correlated); never `mathutils.noise`. The tile tool's numpy hash is the same mix.
- **The ratio form decides the tile's look.** A tile is `tone * (1 + gain * (texel / mean - 1))`, so mixing a brown with the green tone
  reads as olive drab: `author_wetland_tiles.py` prints the figure-ground share (texels within CIEDE2000 12 of KDF `olive.1`, limit 5%).
  Mud in the open tile cost the lead's patience three rounds and is gone.
- **A theme's prop mix** is `TerrainTones.propMix`, read by `propPlacements` through `TerrainInput.propMix`; absent means the shared
  `YARD_MIX` / `ROADSIDE_MIX`. `propKindsFor` fetches the bale and culvert only for a map whose theme names them.
- The R1 approval rig (`render_wetland_r1.py`, `wetland_r1_rig.py`, calibrated against three.js's light formulas) and its census,
  ground-composite and sheet tools live beside the builders.

## The wetland theme (GH-871 P4)

P4 made the wetland WET: a wet ground program, a control texture for the water, ripples, wet sway, mud prints and crater water,
plus the rain's light and the falling rain (the last two are in `renderer.md`). Spec: `docs/superpowers/specs/2026-10-28-rain-terrain-design.md`,
section 14 is "P4 as built"; plan: `docs/superpowers/plans/2026-10-30-wetland-p4.md`. No shipped map rains, so the 35 terrain digests, the
three shipped `theme-identity` entries, the determinism hashes and the visual baselines did not move. Each bullet below is a rule a change
will get wrong.

- **One switch: `RendererOptions.weather === 'rain'`.** Control C, the `THEME_WET` ground, `rainLight`, the wet fog, the wet sway, the
  wet decal palette and crater water, the wet unit surfaces, `vehicle_mud` and the rain batch all key on it, and on nothing else. The
  theme id never reaches the renderer: `TERRAIN_WEATHER` (app) turns `wetland` into `rain`, and a renderer built with
  `weather: 'clear'` gets the dry path whatever the theme (the shipped three pin it). Never key a wet term on the theme, on "the map has a `~`" or on a map id.
- **Control C is a third control texture, RGBA8 at `CONTROL_TEXELS_PER_TILE` 8, and exists only when `TerrainInput.wet` is true AND a
  `TerrainSurface` was given** (`terrain/control-map.ts`, `terrain/wet-masks.ts`). **R is the marsh water weight AND the flood margin around it
  (GH-940)**: `max(marshWaterAt, poolTexel)` at the texel CENTRE. Inside a `~` tile it is `marshWaterAt`, as is. The reed placer rejects a
  centre where that function reads `>= 0.5`, so the POINT contract holds (see the reed-agreement rule below: it is not strict on the texels).
  Outside one it is the pool term: **the marsh spills onto the low ground around it** in irregular blobs (`poolTerm`: `uniformNoise` at 0.7
  cycles a tile, stream 15601/15733, pass share `POOL_FILL_NEAR` 0.85 at the marsh's edge falling linearly to 0 at `POOL_REACH_TILES` 2), only
  on `open` or `scrub` tiles that pass `neverWater`, and only where the ground is at or under the WATER TABLE (`WetField.waterLevel`: the mean
  integer level of the marsh's own tiles, else the lowest non-terrace level, else 0; ground `POOL_LEVEL_SLACK` 0.6 level over it is still low,
  ramping off over 0.5). It rides in R so a pool takes the marsh's reflectance, ripples, rim and `marsh` debug layer with NO shader term; on a
  map with no marsh it is zero. **G is the road puddles ONLY**, two terms, the larger wins: the RUT puddle is a band of unsigned road distance
  `PUDDLE_RUT_HALF_BAND` (0.14 tile; 0.12 until GH-940) either side of `RUT_OFFSET`, where a per-texel rut noise passes (`PUDDLE_RUT_FILL` 0.62; 0.56
  until GH-940, stream 14011/14153, mapped through its own empirical CDF so a share is a share), and the FORD (GH-940) is a road in LOW ground
  flooded across its whole width where a coarse noise passes (`FORD_FILL` 0.3, 0.45 cycles a tile, stream 15811/15907). **B and A are spare, written 0.** The lead removed the
  open-ground puddle term and the low-ground boost at S-L1 (30 Oct) and **GH-940 kept that**: `G == 0` on every texel off a road, and the flood
  margin is the marsh's own edge, not a puddle on the grass. Both masks are SOFT, with the 0.5 crossing at the rule's edge; a share is the fraction of
  texels with `>= 0.5`. Measured on `ein_qasab`: marsh 0.3119 inside the marsh tiles (band 0.25-0.35, unchanged), road puddles and fords 0.3697
  (band 0.33-0.42; it was 0.2948 in 0.25-0.35, and a first cut at rut fill 0.7 and ford fill 0.5 read 0.4443 and flooded a whole road in a
  capture), 6,018 pooled texels outside the marsh (94 tile-equivalents, +30% of the marsh's 311 tiles). The bake is about 200 ms on `ein_qasab`
  (the pool adds a 7x7 tile search to texels on tiles within 3 of a marsh tile only), wet only. One predicate, `neverWater`, zeroes G (and the pool): a pad, a `^` top, a crown, a terrace top, a slope over 10 degrees.
- **Control C's splice has its own margin and reads the surface.** `WET_SPLICE_MARGIN_TEXELS` is 16 (two tiles at 8 texels, the Catmull-Rom
  stencil `incremental.ts` derives `SPLICE_RADIUS_TILES` 2 from), a second constant beside `CONTROL_SPLICE_MARGIN_TEXELS` 4 on purpose:
  A and B read no surface, and raising theirs would loosen a margin `terrain-splice.test.ts` pins tight. `changedControlTiles` marks
  `CHANGED_SURFACE` where the smoothing field or the terrace flag differs (a collapse can re-flow the fill under a neighbour). **The surface
  (`build.state.surface`) must reach all five functions together**: `buildControlMap`, `snapshotControlInputs`, `changedControlTiles`,
  `updateControlMapRegion` and `controlInputsMatch` (`rebuildTerrain` does). A missed one silently stales the puddles, so
  **`updateControlMapRegion` THROWS when `map.c !== null` and no surface is given**; the other three degrade to a full build. A road-tile or
  ridge change still forces a full bake. Only the 16-texel margin's falsification needs a map with a hump beside a road
  (`ein_qasab`'s sweep cannot go red on it; the constructed road-beside-hump fixture falsifies 8 and 0, not 12).
- **`THEME_WET` is a compile-time define, and its strip property is the 9.1 pin.** `new GroundMaterial()` compiles today's source byte for
  byte; `new GroundMaterial({ wet: true })` sets the define, adds the wet uniforms and the cache key `rl-ground-wet`, and splices four
  blocks (`wetBlock`): HEADER (after `<common>`: uniforms, `rlRipHash`, `rlRipple`), COLOR (after `<color_fragment>`), ROUGHNESS (after
  `<roughnessmap_fragment>`) and NORMAL (after the relief normal). `theme-identity.test.ts` proves, on output, that the wetland program
  with every `\n#ifdef THEME_WET ... \n#endif` block, the define, the `-wet` cache-key suffix and the wet uniforms removed IS arid's
  program. **Every wet line lives inside its `#ifdef`**; the strip is a lazy match to the FIRST `#endif`, so a block may hold no nested
  conditional, and (it is a JS template literal) no backticks and no dollar signs. Every term has a TS mirror in `terrain/wet-shading.ts`
  and the GLSL is built FROM its constants; `mesh.test.ts` pins that the compiled string carries each. Some terms have no mirror (the
  reflectance weighting, the rim's `(1 - cover)`, the composite order, the 2x2 gradient solve) and are covered by string-contains tests
  only: a swap of two of them would pass.
- **The surface term.** On ground TOPS (`rlTop`) `m = max(R * uMarshAmp, G) * uWetAmp`; coverage is a smoothstep over `WATER_COVER_LO..HI`
  (0.4..0.6). The water albedo is the tone under it x `WATER_ALBEDO` (0.55), mixed toward `uWetSky` by the reflectance, the
  reflectance weighted by which mask is the stronger. A 0.06-tile rim of `mud.3` (`uWetRim`) edges every water mask on the LAND side; the
  distance to the 0.5 crossing is read off the mask's own gradient (`dFdx/dFdy`), so it hugs about one texel and may spawn a sliver at a
  terrace wall. Roughness is written into three's own `roughnessFactor`: open 0.62, road mud 0.45, basalt top 0.55, water 0.08; the wet
  program writes 0.62 on walls and non-top fragments where dry keeps 1.0 (wet only, by design).
- **The reflectances are authored, not Fresnel, and they are on the DRAWN scale.** `PUDDLE_REFLECT` 0.35 (road puddles, and the crater
  water, which shares the uniform) and `MARSH_REFLECT` 0.25 (`weather.ts`), picked by the lead from the 0.20/0.25/0.35 A/B at S-L1. They
  seed `uPuddleReflect` / `uMarshReflect`; `ThreeRenderer.debugSetWetTuning` (a concrete-class method, never on `Renderer`) is the A/B's
  only door. **`uWetSky` is `overcast.0` linear x `hazeRadiance`, mixed into the ALBEDO, and the light then scales the albedo by about the same
  factor again**: the sky is lit twice by design, so the effective sky share is about `reflect x 0.74` and the drawn water reads about 26%
  dimmer than the T3 readability proxy models. The lead chose 0.35/0.25 by eye on that scale. Dropping the extra `hazeRadiance` factor (an
  honest-model refactor) would brighten every pool, change the approved look, and needs a recapture. Do not "fix" it in passing.
- **Ripples** (`wet-shading.ts`, mirrored in the header block): on water fragments only (`m >= 0.5`), on the SIM clock
  (`uRippleTimeSec = presentationSimMs / 1000`, never `performance.now()` or accumulated `dtMs`: a repaint at zero elapsed time moves no
  ring and a pause freezes them mid-ring). The plane is cut into 0.5-tile cells, 2 rings a cell from `tileHash` on fresh streams
  (x 14621/14731, z 14843/14957, phase 15061/15173, ring stride 331), 0.12-tile rings, 0.9 s life, each centre kept clear of the cell edge
  so no ring crosses a cell, the summed normal tilt CAPPED at 8 degrees and the reflectance swung +-15%. Off on `low`
  (`quality.rain.ripples`), off under reduced motion, off with the `ripples` layer hidden: `writeRippleAmp` ANDs all three each frame.
- **Wet sway** (`terrain/sway.ts`, `terrain/decor-mesh.ts`): a compile-time variant of the foliage chunk, amplitude x `RAIN_SWAY_AMP` 1.5
  and gust `RAIN_SWAY_GUST` 1.8, on the same sim clock, under its own cache key `rl-foliage-sway-wet`. `buildDecorMesh(..., wet)` hands
  only the foliage role the variant; a shipped renderer's chunk is untouched. The `scene` digest cannot see it (the harness builds no
  decor GLBs), so `decor-mesh.test.ts` compares the compiled programs directly and `ThreeRenderer.wet-units.test.ts` asserts the flag
  reaches the call site. Reduced motion neither adds nor removes sway: the shipped sway rule stands.
- **Decals** (`decal-maths.ts`, `decal-pool.ts`): under rain `tread` and `tyre` resolve to `mud.3` (`WET_DECAL_PALETTE_KEYS`; the other six
  keys are today's), and the decal program gains a `DECAL_WET` define with five spliced blocks (`decalWetFragmentShader`, each behind
  `#ifdef DECAL_WET`, `spliceAfter` throws when an anchor is not unique). **Crater water** stands where the crater height is below
  `CRATER_WATER_LEVEL` (-0.12 radii, ramp `CRATER_WATER_EDGE` 0.02, opacity `CRATER_WATER_ALPHA` 0.9, about the inner 72% of the lip's
  inner radius): the ground tone x 0.55 mixed toward the sky by the puddle reflectance, the rim relief off (`gst *= 1 - rlCraterWater`).
  It shares the GROUND's own `uWetSky` / `uPuddleReflect` uniform objects by reference, so `debugSetWetTuning` and `applyWetUniforms`
  move it with the puddles, and it follows `PUDDLE_REFLECT` (0.35). It ignores the `wet` debug layer and draws over already-wet pixels.
- **Debug layers.** `wet` (`uWetAmp` to 0: the wet TONES stay, by design, so the layer shows what leaves is the water surface), `marsh`
  (`uMarshAmp`, the C.R weight), `ripples` and `rain` (both FLAGS the per-frame writes consult, the `unitsDebugHidden` standard). All four
  report 0 on a map that does not rain.

**Rules a change will get wrong**
- **`groundMat` is built in the constructor, not as a field initialiser.** A field initialiser runs before the options are seen, and the
  wet program is `new GroundMaterial({ wet: true })` only under rain. Moving it back silently gives a wet map the dry ground.
- **The reed agreement is the point contract, not strict.** `marshWaterAt` at a reed's POINT is `< 0.5` at every reed, but the control-C
  texel under it reads water for a few: 56 of 897 reeds (6.2%) with P3's three clumps a tile, bound 8% (72), and each such reed needs a
  dry neighbour texel (at most 2 reeds have a 3x3 patch around a dry pinhole). The test falsifies at the texel corner. A strict
  version needs a placer change, which moves P2's reed set and P3's.
- **The wetland map stays out of the 35 terrain digests**, and the `wetland` `theme-identity` entry moves deliberately with a `Was` in the
  commit (`program` 770e1d73 -> 0ce466f4 at T4; `scene` eight times; `light` once; the Was values are in the spec's section 14). A shipped entry moving is a bug, not a bless.
- **Do not re-add an open-ground or low-ground puddle without the lead.** The share tests assert `G == 0` off a road. The flood margin (GH-940) is R and hugs the marsh; to let it reach plain grass anywhere, the lead has to say so (`poolTerm` would drop its marsh-distance reach).
- **Wet GLSL changes need a GPU compile.** There is no GLSL validator in the test run; the first real compile was S-L1's capture. After
  touching a wet block, read it for ES 3.00 by hand and take one `ground:capture` view (the house browser rules apply).
- **A new control-C reader must use the texel CENTRE** (`(i + 0.5) / N`), as `marshTexel` and `puddleTexel` do.

## Chunks: the ground and the ditch of a large map (GH-913 follow-up, GH-920)

Written 2026-11-01 for Rujm Sawda (80x80), the first map above 48x48. Gates: `packages/app/src/terrain-chunks.test.ts` and
`terrain-chunk-budget.test.ts`, `packages/render/src/three/terrain/chunk-layer.test.ts` and `ditch-chunks.test.ts`,
`packages/render/src/three/ThreeRenderer.chunks.test.ts`.

**What was actually expensive.** The L7 report read Rujm's +0.7 to +1.2 ms at the seat view as "the ground is one unculled whole-map
mesh and the decor batches cull per instance". The draw census (`render/src/three/chunk-census.ts`: three's REAL render lists on a fake
GL, over the real map, GLBs, camera and shadow fit) reproduces the browser's triangle count (Rujm 22.9M vs Wadi 19.7M a frame; `perf:fx`
read 23.2M vs 20.9M) and splits it: the ground is 0.39M and the scatter 0.10M, the four decor batches 0.1-0.4M (they DO cull per
instance: 764 of 4,387 instances drawn at the centre, zoom 1), and the **ditch is 22.0M**, 96%. The ditch family is one `InstancedMesh`
of every segment on the map; three culls an `InstancedMesh` as ONE object by the sphere around all its instances; and `ditch_0.glb` is
~38k triangles a segment. So every segment draws in the shadow, AO and main passes whatever the camera sees. That is what `-decor` removed
in the L7 layer table (-5.1 ms on Rujm, -4.0 on Wadi). Rujm costs more than Wadi because it has 192 ditch segments to Wadi's 166
(+3M triangles), not because it is bigger. **Wadi Tarfan and every other 48x48 map with a ditch still pay this.**

**What is chunked: the ground, the scatter and the ditch. The decor BatchedMeshes are NOT, on purpose** (built, measured, taken out).

**Which maps.** `chunkGridFor(width, height, layer)` (`terrain/chunks.ts`) answers null for width x height <= 48 x 48, and then every
layer is the ONE mesh it always was, built by the same code path and added straight to the scene (no group: `theme-identity`'s scene
census pins it). By area, not by a map flag, so GH-920's bigger maps are chunked without anyone asking. Checked on the real GPU, not
argued: `ground:capture` at 8 views of Wadi Tarfan against the L7 captures of origin/main, 0 pixels differing in every one; the old and
new `buildTexturedDecorMesh` compared byte for byte with the grid null; the full test run, `theme-identity` included, unchanged.

**A chunk is a range of tiles, not new geometry.** `buildGround`/`buildScatter` are tile loops (`tiled-mesh.ts`), so tile `t` owns
vertices `[vertexStart[t], vertexStart[t+1])`. `sliceChunk` copies a chunk's tile ranges out of the whole-map build float for float and
shifts the indices down to the chunk. Nothing is recomputed per chunk, and the ground's normals are analytic (the Catmull-Rom
derivative at the vertex, a function of position alone), so a vertex on a chunk edge has one position and one normal whichever side
emits it. `terrain-chunks.test.ts` compares every tile of every chunk with the whole build byte for byte on six maps (Rujm at two edges,
and four 48x48 relief maps forced into 16/20-tile grids so cliffs and partial chunks are covered), and the surface vertices both sides of
every chunk edge share (924 on Rujm at 32, 1,848 at 16) must have the same height and normal. Terraces keep their cliffs: those are
real height steps in the whole build, so the seam check skips a vertex whose tile or neighbour is a terrace. Seven mutations of
`chunks.ts` and `ground.ts` go red there; the seam check is falsified separately, by a normal perturbed in the BUILD at a chunk line
(the partition check stays green, as it must, and the seam check goes red).

**The collapse splice maps onto chunks without touching the splice.** `spliceTiledMesh` still builds the whole-map `TiledMeshData`,
byte identical to a full build. `composeTerrainFrom` now also returns `dirtyTiles`, the splice's own mask (changed tiles dilated by
`SPLICE_RADIUS_TILES` 2), and `ChunkedMeshLayer.update(tiled, dirty)` re-slices only the chunks holding a dirty tile; every other chunk
keeps its mesh, geometry and GPU buffers. Exact, because a chunk is a function of its tiles' bytes and a copied tile is byte-identical
to the last build's. A collapse on Rujm touches 1 of 9 chunks, where it used to re-upload the map. A full build, or a mask for another
map size, rebuilds everything. Decor placements still splice per tile (`DECOR_SPLICE_RADIUS_TILES` 3); the decor and ditch BATCHES are
still rebuilt whole on every terrain rebuild, as before.

**Edges (`CHUNK_EDGE_TILES`: ground 32, ditch 8), measured in the browser** (Rujm Sawda, ANGLE/Metal M3 Pro, 1440x900 at DPR 2, high,
readPixels-synced wall ms, A/B interleaved over 6 rounds in one page by moving the constants and rebuilding; loadavg ~8; the whole map
as one mesh is the zero):

    ditch edge, ground whole        centre z1   seat z1   mesa z1   centre z2.5     triangles at the seat
    whole (80)                        21.4       21.5      20.3       20.6            23.6M
    8                                 -2.1       -4.0      -3.1       -2.3             1.5M
    12                                -2.0       -3.7      -2.8       -2.1             2.8M
    16                                -0.8       -2.0      -3.3       -2.6            14.4M   (a chunk straddles a run)
    24                                -2.0       -3.2      -3.3       -2.6             8.9M
    ground edge, ditch 8
    whole (80)                        19.3       17.5      17.2       18.3
    32                                -0.2       +0.1      -0.5       -0.2
    16                                +0.2       +0.6      -0.3       -0.5

The ditch is the whole win and wants the finest cut: each draw is ~38k triangles a segment. The ground is a wash at 80x80 (inside the
0.3-0.7 ms round-to-round spread); it is kept at 32 because its cost grows with area and a draw per chunk does not, and for GH-920.

**Chunking the decor was built, measured and removed.** The brief's premise was that the decor batches walk every instance on the map and
chunks would cut that. Measured in the same page (one `BatchedMesh` per role per chunk, the exact per-instance cull and sort kept,
memoised; `pan-cull` is the sum of the batches' `onBeforeRender` over a 40-frame pan, the camera moving every frame):

    decor edge   wall delta vs whole decor: centre z1 / seat z1 / mesa z1 / centre z2.5     pan-cull ms z1 centre / seat / mesa      batches   draws z1 centre
    whole        0 / 0 / 0 / 0                                                               0.7 / 0.7 / 0.6                          4         196
    32           -0.2 / +0.2 / +1.8 / +0.5                                                   0.7 / 0.6 / 0.4                          36        236
    16           +0.6 / +0.6 / +1.1 / +0.5                                                   0.8 / 0.8 / 0.4                          92        301
    8            +0.6 / +0.7 / +1.1 / +0.5                                                   1.2 / 1.1 / 0.6                          303       450

No gain anywhere, and 0.2 to 1.8 ms lost. A draw is dear on this stack (about 0.1 ms of wall each, going by the mesa view's +19 draws for
+1.8 ms) and a visible chunk still walks every instance in it, while at zoom 1 more than half the map's chunks are visible. The
pan cull never reaches the 0.3 ms target by chunking: it stays at Rujm's 0.6-0.7 (Wadi 0.3), the cost of walking the ~4,400 instances
the view and the sun need, ~50 ns each. **Switching the per-instance cull and sort off ("the chunk is the cull") was tried first and is
4.3 ms worse at the centre** (25.2 vs 20.9): `multiDrawElementsWEBGL` is a draw per ENTRY on ANGLE/Metal, a visible chunk then submits
every instance it holds (3,600 entries a pass against 760), and the entries cost far more than the walk they avoid. The cull is not only
CPU: it is what keeps the multi-draw list short. So the decor batches are unchanged, and `ThreeRenderer.chunks.test.ts` pins that.
Where it could change: the walk grows with map AREA and a chunk's cost does not, so a map several times Rujm's size may pay; measure
there (`perf:cullpan`, then this experiment), do not extrapolate from here. A cheaper cull would be a three change (a cached world
sphere per instance), not a chunk.

**That finding is about zoom 1 and closer. Zoomed right out, the decor is drawn by instancing (GH-3403, `terrain/decor-far.ts`).** At zoom
0.35 nearly every instance is in view, so no cull can shorten the list: 12,500 entries a frame on `long_crest`, 8 ms of the frame.
`buildFarDecor` reads the batches back into one `InstancedMesh` a model, and `stepFarDecor` draws that set at zoom 0.50 and further out,
the batches again above 0.55. Zoomed in it would lose, because an `InstancedMesh` is not culled per instance. Three rules:
- **One set is visible, never both**: `FarDecor.set` is the only writer. The `decor` debug layer hides the group they both stand in.
- **Warm BOTH sets after EVERY rebuild** (`warmFarDecorPrograms`, a new key each time). A rebuild makes new materials, and disposing the old ones
  deletes the programs nothing else holds, so a once-only warm-up brings the first-switch stutter back after the first collapse.
- **A shader that reads `batchingMatrix` needs its `USE_INSTANCING` branch** (`wind.ts` and `disturb.ts` have one), or a far plant bends
  as if it stood at the map's origin. The node foliage twin has none, so a node boot builds no far set.
Maps of 48x48 or less build none (`chunkGridFor`). Numbers and the options not taken: `docs/superpowers/specs/2026-12-30-far-zoom-decor.md`.

**Memory cost.** Before, `toGeometry` wrapped the whole-map arrays without copying them (only the linearised colours were new). A chunk
is a copy of its tiles' range, so a chunked map holds the ground and scatter mesh twice in the JS heap: the whole-map `TiledMeshData`
the splice needs as `prev` (required, and kept before this change too) plus the per-chunk attribute and index arrays. Measured on Rujm
(`perf:memory`, 1400x900 @1x): JS heap + buffers 126.6 -> 136.0 MiB (+9.4, ceiling 153); GPU bytes unchanged (932.4 MiB). It scales with
AREA: expect about +25 MiB at 128x128 (GH-920). Sub-array views cannot avoid it (a multi-row chunk is not contiguous), and dropping the
CPU arrays after upload would lose three's context-loss re-upload. A cheap partial win, not done: slice straight into the linear colour
array to skip the transient sRGB copy.

**Left whole on purpose.** The decor batches (above), the prop batch (<= 150 instances, 3 draws), the residual and per-structure boxes,
the skirt and backdrop.

**Rules a change will get wrong**
- **Never chunk a 48x48 map without the golden baseline.** `CHUNKED_ABOVE_TILES` is what keeps 38 maps' pixels still. Splitting the one
  ditch `InstancedMesh` re-sorts coplanar ditch pieces; it needs CI to say 0 px before it ships. The census says it would take Wadi from
  19.4M to ~9M triangles a frame, and the same experiment says what that is worth in ms.
- **A chunk's bytes are the whole build's bytes.** Do not compute anything per chunk (a normal pass, a colour, a tone): a seam opens the
  moment two chunks disagree about a shared vertex. The splice, the control map and the decal ground all read the whole-map build.
- **Count draws before adding a chunked layer.** On this stack each draw is ~0.1 ms of wall. A layer chunks only if it saves more in
  triangles than the chunks it adds cost in draws: the ditch does (38k a segment), the decor (~100 an instance) does not.
- **The census is a count, not a clock.** `terrain-chunk-budget.test.ts` says what three SUBMITS; `perf:fx --breakdown` and
  `perf:cullpan` say what it costs. A fix that moves the first and not the second is not a fix (the cull-off decor above moved the walk
  to zero and the frame 4.3 ms the wrong way).


## The 3D grass field on the node path (GH-1167)

Design `docs/superpowers/specs/2026-11-11-wadi-halam-3d-grass-design.md`; numbers and the frame cost in `webgpu-backend.md`, "The 3D grass field: the sheet and the frame cost". As built on main (S1-S6): procedural clumps (no GLB), instanced per 8x8-tile cell and variant (at most 108 meshes, all named `rl-grass-field-*`), three LODs by camera zoom with hysteresis, drawn only by the node backend (`RenderBackend.grassField`, the chunk `terrain/grass-field.node.ts`) when `TerrainTones.grassField` is set (the `green` theme only: the five Wadi Halam maps) and the quality preset is not `low`. On such a boot it REPLACES the flat sward strokes and the Meshy grass tufts; legacy, `low` and every other theme draw exactly what they drew before (four pins). The material is transparent at opacity 1 with `depthTest` on and `depthWrite` off, in `GRASS_RENDER_ORDER` (-0.5), so rings, the zone band, the route and the x-ray draw over it; it receives shadows and casts none, is out of the AO pre-pass, and reads the shared wind and disturber records by reference (sim clock). The `grass-field` debug layer is a flag `stepGrassField` re-asserts every frame. Measured on Metal (2026-11-13) it costs +2 to +7 ms on G against the +1.0 ms budget at every zoom; the material is transparent and DoubleSide, which three draws as two passes (216 calls for 108 meshes), and `forceSinglePass` halves the cost (the table is in the file above). Read it before touching the LODs: LOD2 is already the cheapest geometry and z0.5 is still the widest cost.

## terrain2: the CC0 ground with height (PR 1723, default on 22 Nov 2026)

Code: `terrain/terrain2.ts` (maths, constants, `T2_ALBEDOS`), `terrain/mesh.ts` (`TERRAIN2_HEADER_GLSL`, `terrain2BlendGlsl`),
`terrain/anti-tile.ts` (the hex tiling), `packages/app/src/terrain2-flag.ts` (the switch). Tiles: `assets/textures/t2/*.png`, five
Poly Haven CC0 sets re-encoded by `tools/textures/encode_cc0_tiles.py` (RGB diffuse, A height floored at 64); provenance row in
`docs/ASSET_PROVENANCE.md`. Instrument: `tools/src/perf/antitile-spike.ts --t2` (two pages, today via `&terrain2=0`).

- **On by default** on ARID and GREEN maps at the `high` and `medium` presets, missions included (`TERRAIN2_DEFAULT_ON`,
  `terrain2Candidate`); `low`, highland and rain maps draw today's ground. `&terrain2=0` is the A/B switch on any boot.
- **`new GroundMaterial()` is still the pre-spike program, byte for byte**: `mesh.anti-tile.test.ts` and
  `mesh.node.anti-tile.test.ts` pin digests frozen before any of this existed. terrain2 is its own program (`rl-ground-t2`), spliced
  by string only when built `{ terrain2: true }`; its uniforms exist only then.
- **The open slot keeps today's image and is NOT hex-tiled** (the lead: keep the ripples). On arid maps `aerial_sand` lies under it
  as a mottle (`T2_MOTTLE_GAIN`) and carries its height; a green map takes no mottle (its tyre tracks drew stripes on grass).
  Scrub, rock and knoll take the CC0 tiles, hex-tiled, with an exact skip of any slot whose raw weight is 0.
- **The height-aware blend** (`heightLerpWeights`) replaces the luminance bias in the 0.5-tile bands and returns a lone weight
  exactly (tile interiors unchanged). A slot with no height channel (a JPG: alpha 1) reads `T2_NO_HEIGHT` 0.5 through
  `uT2HasHeight`, or it wins every band it touches.
- **Dry soil** (`dry_ground_01`) takes open ground where the macro field is high (`soilMask`, `T2_GREEN_SOIL_BIAS` on green), toned
  by the theme's `earth` palette tone.
- **The node twin** draws a terrain2 owner hex-tiled and names the height blend, soil and mottle as unported (`GROUND_TERRAIN2_TERM`).
- **Cost** (M3 Pro, Metal, DPR 2, high, boot view): +0.35 to +0.7 ms a frame; ground textures +11.2 MB GPU on arid (soil and
  mottle), +5.6 MB on green (soil); about +9.4 MB of texture download per arid 48x48 map, fetched only when terrain2 draws.

## Ground normals come from a pre-smoothed level field (GH-2007, 2 Dec 2026)

At dawn and dusk, rows of round dark blobs lay across `milh_flats` and `wadi_tarfan` (RL Old Mac, the GH-1226 S8 sheets). Not a debug layer, not a cast shadow, not the height blend: **the ground's own vertex normals**. Setting every ground vertex normal to up made them vanish. A diagonal elevation contour is a staircase of one-level steps; Catmull-Rom through tile centres draws a bump per step, and under a grazing sun the analytic normal alternates toward and away from the light, one dark spot per step (every 3 m, an 85 px period at the S8 camera). The relief read's slope light (gain 2) adds to it but is not the source.

**The fix is lighting only.** `buildTerrainSurface` also builds `TerrainSurface.lightField`: `field` through a 5 x 5 box (`LIGHT_FIELD_RADIUS` 2, `boxBlur`, edges replicated). `smoothLightNormal` is `smoothNormal`'s analytic Catmull-Rom derivative over that field (one body, `normalOfField`; `smoothNormal`'s own bytes did not move), and **`ground.ts`'s smooth vertices alone** call it. Heights (`smoothLevel`, `smoothWorldY`), terraces (`blocked[tile] !== 0`, hard), `ground-height.ts`, decals, the wet masks, the height blend, the scatter drape and the sim keep the unsmoothed field and the physical normal. The shade at a bump is now gentler than the geometry's own tilt, by the filter and no more.

**Why 5 x 5** (`tools/src/ground_normal_ripple.ts`, the probe; it reads the vertices `buildGround` emits on the contour, and over the whole map the ripple against the real band): ripple (high-pass N.L) over band (low-pass) is 2.4 to 2.9 on the unsmoothed normal at dawn (1.9 to 2.5 at dusk) on `wadi_tarfan`, `milh_flats` and `qarn_hadid`; 3 x 3 leaves 1.0 to 1.2 (band kept 94 to 100%); 5 x 5 leaves 0.58 to 0.80 (band kept 79 to 92%); 7 x 7 leaves 0.38 to 0.62 (band kept 65 to 83%). Along the `wadi_tarfan` 3|2 staircase the drawn N.L high-pass RMS goes from 0.118 (dawn) and 0.123 (dusk) to 0.011 and 0.021, 29 and 31 alternations to 6 and 4. `ground_normal_ripple.test.ts` holds both ends (a 3 x 3 fails the ratio, a 7 x 7 fails the band) and the "today" control (the unsmoothed field as the light field) must read the defect.

**Rules a change will get wrong**
- **The normal reaches `2 + LIGHT_FIELD_RADIUS` = 4 tiles**, so `SPLICE_RADIUS_TILES` is 4 (it was 2). A collapse splice at 2 or 3 is not byte-equal to a full build (`terrain-splice.test.ts`, `chunk-build.test.ts`: both go red).
- **Do not smooth `field`, and do not point a physical-slope consumer at `smoothLightNormal`.** Wet masks, the height blend, decals and the scatter drape read the surface's real tilt (`smoothNormal`); only the shade is softened.
- **A chunk's bytes are still the whole build's bytes**: the light normal is a function of position alone, so two chunks sharing an edge vertex agree on it (`terrain-chunks.test.ts`).
- Both backends (legacy and node) read the same vertex `normal` attribute (`toGeometry`; the node slope light reads `normalWorldGeometry`), so one change in the data serves both.

## A long straight low step takes no bare rock (GH-3321, 30 Dec 2026)

The node path's height blend (GH-1226) paints pale rock by the slope and the crest baked in `terrain/height-blend-field.ts`. A one-level step reads about 17 degrees, inside the 10 to 22 the rock fades in over, so every step is painted. Some maps lay such steps dead straight from edge to edge, and there it drew pale ruled lines: `umm_zeitoun_4` below rows 31 and 37 is the one that was reported. The legacy path has no height blend and never drew them.

**The rule** is `gateOf`, in the bake alone, so the ground and its decal twin both read it: beside a one-level step that runs straight along a row or a column for 12 tiles (`HEIGHT_BLEND_FIELD_STRAIGHT_TILES`; 6 where the map's edge cuts it off), slope and TPI are scaled to 0, unless the ground within two tiles spans more than one level. No map id. Every other tile keeps its bytes.

**What was tried and dropped.** Treating every lone one-level step as soil cleared the lines and took the mounds and wadi edges with them (13 of the 24 census maps left their 3 points). Asking whether a step bends within 2 to 4 tiles kept those, but cut the straight sides out of small mounds and left their corners.

**Rules a change will get wrong**
- **The gate has no fixed reach.** A collapse can join or break a step 40 tiles long, so the splice also rewrites round every tile whose gate moved. A margin alone is not byte-equal to a full bake.
- **A straight slanting step keeps its rock** (`deir_amun_3`): the walk reads rows and columns only.
- A real terrace here is held by a dry-stone wall. That is a drawn object (levant-terrain G4), not this blend.

## Plants in clumps (GH-3187 slice 2, 27 Dec 2026)

A map whose `land` block says `plants: "clumps"` draws its open-ground plants gathered where they grow. The four Tel Marum maps (`tel_marum`, `_1`, `_2`, `_3`) carry the key, and a map without it places and draws what it did before, to the byte (all 59 maps hashed before and after the slice: placements, ground and scatter meshes, the input's keys, and the placements after one collapse).

**What changes on a clumped map** (`terrain/clumps.ts`, `decor-place.ts`; every branch is behind `DecorContext.edgeDist !== null`):
- Grass rolls are scaled by `clumpGain` of the tile's distance to the nearest edge feature (a `^` ridge, a knoll, a grove, a boulder field, a bench of two levels): 3x within 1.5 tiles, 0.6x to 4, 0.15x beyond. The map's share of that gain is `CLUMP_GRASS_SHARE` (0.75) or less (`clumpGrassShare`), so no map rolls more grass than it does without clumps.
- A bush is a group of low cushions near an edge and is dropped on the open field. A tree roll at the foot of relief is oak scrub 1.0 to 1.7 m tall, never a tree.
- The plain's trees stand in groups of two or three, one group at most to a 7-tile cell. They are the theme's own tree (`OpenScatter.tree`, the cedar on the highland) at a single tree's size. A swap of species is one word of theme data plus the model.
- No single stone and no pointed outcrop on the plain: stone lies in a few stone groups. At a cliff's foot stones lie in 3-tile patches. The foot of a small rock summit (a crown), of a knoll and of a bench keeps every stone.
- Trees and bushes are turned to face the camera (`fanYaw`), 18 to 36 degrees off it.

**The tree rule** (`packages/app/src/tree-clear.ts`, handed down as `TerrainTones.treeClear`). No trunk stands within 2 tiles of a marker, a zone of 100 tiles or fewer, a point of the map's tunnels, or a tile the fight is written at (the manifest's `authored`); none in a lane, a lane being the sim's own cheapest route on wheels from each start to every marker and a tile to each side. (It was 3 tiles and 1 off a lane's edge until 27 Dec 2026: that left 23 trees on `tel_marum`, which the manager judged thin from the pictures; 2 and 0 leave 36.) A group whose usual place is kept clear is MOVED within its cell (`TREE_GROUP_WIDE_TRIES`), not dropped.

Measured on the four Tel Marum maps with the key written in (open-ground trees: today's single trees / groups with no rule / groups under the rule): `tel_marum` 26 / 49 / 23, `tel_marum_1` 36 / 45 / 32, `tel_marum_2` 29 / 47 / 36, `tel_marum_3` 18 / 22 / 17. The rule costs `tel_marum` half its trees because the whole plain is the versus fight (two camps, twelve tunnel points, four mode grounds, lanes to eleven markers). At 2 tiles round a place and no margin beside a lane it keeps 36.

**Rules a change will get wrong**
- **Anything that reaches across the map reads only what a mission never changes** (the map's symbols, boulder tiles, elevation). `isClumpFeature` must not read `cover` or `blocked`: with `cover` in it a collapse splice differs from a full build (`terrain-splice.test.ts` goes red). A group's anchor tile is chosen from static ground (`groupGroundStatic`); whether it is drawn is the live check.
- **A clumped map's decor splice margin is 4, not 3** (`decorSpliceRadiusFor`): a tree of a group stands up to two tiles from its seed. The fourth tile is from that arithmetic alone: 477 single collapses on the twelve highland maps are byte-equal at 3 too. No witness for 4 is pinned.
- **A model the boot does not fetch draws nothing, silently** (`buildDecorMesh`). The groups place the theme's own tree, which `decorFamiliesFor` already plans; `land-clumps.test.ts` holds every placed family against the plan.
- **The mask is the same in every mode a map is played in.** It is made from the map and the manifest, never from the mission in hand, so a map has one picture.
- The trees are still cedars, which do not grow on hills of 300 to 900 m (`levant-terrain`, G3). A map's own tree is its own slice ("A map's own tree", below).

## Cut cliffs (GH-3187 slice 3, 27 Dec 2026)

A map whose `land` block says `cliffs: "blocks"` draws its `^` cliff edges as jointed, bedded limestone (`terrain/cliff.ts`). The four Tel Marum maps (`tel_marum`, `_1`, `_2`, `_3`) carry the key, and a map without it builds what it did before, to the byte. The sim's blocked tiles, elevation and sight are untouched: nothing is drawn outside a blocked tile or above its level, and a blocked tile never ramps down to open ground.

`land.outline: "strong"` (or `"gentle"`; it needs `cliffs`) rounds the outline of that rock (`terrain/cliff-round.ts`): the four Tel Marum maps carry it. A field of small shifts moves the whole cut, never over a tile line that a unit or a sight line depends on. A wall drawn in steps of changing length (5, 4, 3, 2, 1, 1, 2) reads as one sweep; an even staircase reads as a staircase, and rock one tile thick as a mound, so draw the tiles that way. A thin ledge is drawn at the top's height only where it reaches a block of the top (`cliffSliver`); drawn so everywhere it stood as needles.

What a change to the round outline will get wrong, each held by `packages/app/src/land-round.test.ts`:
- **The map's own edge is one plain slice.** No block leans there: blocks leaning by different amounts showed their lit sides as pale upright lines. The sheet under the rock (`pushUnderlay`, `ground.ts`) ends `UNDERLAY_IN` inside the edge, or its rim is a long pale line on the wall.
- **The sheet has a lip on its north and west sides,** up to the open ground beyond. The camera looks that way and down, so a sight line through a slit between two bent blocks ran out under that ground.
- **No bay near an outer corner** (`CLIFF_BAY_CORNER_ROUND`, 0.75 of a side; 0.4 on the straight cut). A set-back is a quarter as deep here, the bay's second seed is dropped, and the bay runs in to `CLIFF_BAY_REACH`: two of them round one corner left its block standing free as a post.
- **A cut in a block's top puts a point on an edge the face below does not have;** once bent, the two part. The fill after the far-rim cut closes it (`cuts`, `cliff.ts`).
- **The sheet never stands over the rock's own top.** Open ground can lie higher than the rock beside it (Umm Zeitoun's north edge), and there the sheet came out on top as a dark patch.

What keeps a curved map's rebuild cheap (Tel Marum III and II: 17 ms a fallen building before, 3.5 and 5.1 after at the median, 7 for the slowest, 30 Dec 2026):
- **The rock is cut once** (`cliffCut`, `cliff.ts`): the blocks read the rock's tiles, the levels and the look, so the ground, the plants, the marks and every rebuild share them. Anything new that the cut reads must join the comparison there.
- **The bend is redone in a box round what changed** (`makeRoundField`, `cliff-round.ts`); the outline itself is kept.
- **What reads the whole map is asked once** (GH-3348): the list of steps left plain is kept by content (`keptSpare`, `cliff.ts`), and the outline's field with its surface (`cliffRoundField`). One rebuild used to work the list out three times and read the map for the field five times. It grows with the map, not with the fall: about half a millisecond at 48x48, a third to nearly half of the rebuild frame at 124x124. A new reader of anything else in `cliffSpare` must join the comparison.
- **Time a map above 48x48 on the chunked path.** `land-build-times.test.ts` does since 31 Dec 2026; before, it timed the whole-map mesh there, which the game never makes at that size.
- **The ground and scatter splice takes `spliceGroundMask`, not the whole margin:** 4 tiles round a tile whose value in the smooth field moved, 2 round any other. Nine falls in ten leave the field alone: 25 tiles, not 81. Every map gains, with a block or without. `dirtyTiles`, which the chunks and the grass read, is still the wide mask.
- **Small objects are instances, not batch entries** (`addSmallInstances`, `decor-mesh.ts`). A `BatchedMesh` entry is a draw call of its own on ANGLE/Metal. Tel Marum III draws 1,335 objects in the play view against 713 without the block, 926 of them small, which are 1,037 draws (a bush has two parts); as instances they are 60 for the whole map. Every object past the large batches should go this way.

**What is cut.** A cliff tile is a ridge terrace tile with a neighbour one level or more lower (`cliffContext`). Each is cut into the Voronoi cells of seeds; a cell is floor (open ground carried in), a ledge on a bedding plane, or top. `pushCliffTile` draws it, `cliffHeightAt` answers its height, and the rock tiles behind the edge stay plain.

**The three rules that fixed the first cut's faults** (each measured off the drawn mesh on all four Tel Marum maps, `packages/app/src/land-cliffs.test.ts`):
- **No long wall is one plane.** The face of a wall of two levels or more is set back INTO its tile in runs of blocks at one of `CLIFF_SETBACKS` (0, 0.13, 0.24, 0.35 of a tile), a run never longer than `CLIFF_SETBACK_RUN_TILES` and two neighbours never at one depth. Longest stretch on one plane: 1.6 to 2.2 tiles (6 to 15 before). The set-back is on all four sides; on the unseen north and west sides the darker far-rim line follows it.
- **A side wall is not one flat face.** Two fronts a tile or more on every wall of two tiles or more.
- **A wall's end is no way up.** The last tile of a wall of two levels or more stands at its full height (`cliffStands`), with no collapse within `CLIFF_END_HOLD` of it and no heap under it. Lowest block of any end: 1.44 m over the lower ground (0.26 to 0.40 m before). Stone at an end's foot lies flat, on the open tile, under 0.3 m.

**Rules a change will get wrong**
- **Measure a face or a floor against the DRAWN ground, never the foot tile's integer level.** Open ground beside a tall terrace is smooth and rises toward it, by up to half a level.
- **A floor is drawn in flat triangles over a curved field.** `cliffFloorY` therefore reads the triangles (`cliffTile(...).parts`), not the field: the two differ by up to 0.05 of a world unit beside a tall terrace.
- **A ground mark over a cut tile** takes the floor's height over a floor, and over rock the smooth field sunk at least `CLIFF_MARK_SINK` under the rock's top (`cliffMarkY`, through `decalGroundY`'s last argument; the renderer keeps one `CliffContext` for marks, cut again when the surface or the decor grid is replaced). Without it a crater stopped on the tile's line, and showed through a low ledge.
- **A ledge under 0.4 m across is drawn as top** (`cliffThin`). It is measured over the ledge's whole block, across tile lines. It is a small rule: 24 of the 2,911 ledge blocks on the four maps.
- **An edge of a cut tile on a tile line is one straight run; the open ground across is drawn in four pieces a tile and curves.** The two part between the run's ends, by up to 18 cm on these maps. So a face's foot goes down by the ground's dip between its ends (`cliffKnotsBetween`; the foot is under the ground beyond either way), and the rise that closes a floor on a north or west line is drawn piece by piece along that ground. Before this the mesh had gaps the camera looked into at 401 of 33,328 sampled points on the four maps (the mock had them too). The check reads the mesh, not the rule: every edge a cut tile draws on a line against the ground drawn just outside it.
- **Still open, and small:** a leaning face's own side, where the face ends on a north or west tile line, stands inside the tile's corner by its lean (under 0.07 of a tile), and its foot is sunk under the floor it stands on. Against open ground beyond that leaves a wedge a few centimetres wide. It is not gated; the check above reads only floors on those lines.
- **A tile's side is `flank` in this code, never `side`**: the renderer's guard against team-side literals (`side-literals.test.ts`) reads `side === 0` as "side 0 is the player".
- **What the cutter keeps (`CliffContext`'s maps) must not depend on the order tiles are asked in.** A chunked map emits a chunk on its own. `chunk-build.test.ts` holds Long Crest with cut cliffs, chunk by chunk, against the whole build.
- **A building at a cliff's foot is a level pad until it falls and hillside after**, so the cut rock beside it changes with a collapse. The splice margin (4) covers it: 72 single collapses on the four maps, 44 of them houses stamped at cliff feet, are byte-equal to a full build (`terrain-splice.test.ts` keeps the walks; 5 of 8 stamped houses move cut rock, and a splice of the house's own tile alone is wrong for all 5).
- **The decor reads the same cutter** (`DecorContext.cliff`): fallen stone in fans and, under a collapse, heaps; plateau stones; rim plants and gravel; oak scrub against a standing wall's seen foot (clumped maps only). Scrub is placed only where the tile behind it is cut rock two levels or more over it, so none stands past a wall's end. The scrub stands in GROUPS of one to four with uneven gaps (`FOOT_SCRUB_*` in `clumps.ts`: one group to a stretch of three fan cells, 1.65 tiles, placed anywhere in it that leaves 0.36 clear at each end); a roll for every cell was an even row, a hedge. In an inner corner the north wall's bushes give way to the west wall's, or the two groups meet as one of up to eight.
- The plateau's shrub pockets are not in this slice: they need the calm-ground field (slice 4).
- The test's measurement lines print only with `LAND_NOTES=1`.

**A ridge one tile wide is a hump, not cut rock (28 Dec 2026; its flank runs into the open tile since 29 Dec).** On a map that cuts its cliffs, a `^` tile whose two neighbours across it both lie a level or more lower and are open ground is drawn as a smooth hump (`terrain/crown.ts` `ridgeHumps` and `drawnRidges`, `terrain/surface.ts` `humpRise`): earth low down, rock at the crest. tel_marum_2 has 95 such tiles (runs of 3 to 48); the other three Tel Marum maps have none. Cut into blocks such a ridge read as a palisade, and with a bedding rule as poured steps (picture runs 13 and 14); kept inside its own tile it read as a wall (runs 15 and 16: 3 to 4.4 m on a 1.2 m run).
- **A hump is a rise added to the field, from a foot about a metre into the open tile on either side.** Its tile leaves the smoothing source as a terrace does, so the field under it is the open ground's own. The rise runs from a foot `humpReachAt` outside the tile's line (0.9 to 1.35 m, 1.1 on the mean, on a noise; the manager's limit is 1.5 m) to the middle of the tile, on `humpEase` (level at the foot, a straight slope, round at the crest; its steepest is 1.33 times the mean slope). On tel_marum_2 a flank stands at 65 degrees foot to crest at the steepest. Beyond the reach the ground is the ground the map has with that ridge cut, to the bit (`land-humps.test.ts`). A vehicle parked against the ridge stands on the first metre of the flank and leans a little, as on any slope. A crown summit is a lifted sample of the field whose slope runs half a tile into each neighbour and which left a hole at a standing block (run 14): do not turn a hump into a crown.
- **The rise is 0 along every line of a WALL**: a standing block of cut rock, a building, a smooth summit (`RidgeHumps.rock`: rock that is not a hump) and the rim (`humpShare`: the way up is also no more than twice the distance to the nearest wall tile). So what is drawn at a wall's foot, and how a cut block closes against the ground, is what it was. A hump therefore comes down to the ground at a standing block: a notch, by design.
- **A spine on a plateau is not a hump** (rock on both sides: tel_marum_3's row 17). It has no ground to come down to; it stays cut rock.
- **The summit** is the tile's level and the crown's 2, or `HUMP_LEAST_LEVELS` (5.3) over the higher side where that is more, as a float and never clamped to 9. The crest falls by up to 26% along the run (`HUMP_SAG`, a long swell and short notches summed): on tel_marum_2 it stands 3.0 to 4.4 m over its higher side. At a 16% swell alone a long run's crest stayed within 35 cm of one height and the ridge read as a poured wall (run 15). Drawing only: the sim's grid, pathing and sight are untouched (it blocks the tile at its own level).
- **The foot is drawn where it is.** The open tile beside a hump (`humpFlankAt`: by a side or a corner, 219 tiles on tel_marum_2) is drawn in 8 pieces a side like the hump, and its three rows of vertices next to the hump's line are moved: `HUMP_FLANK_ROW_SHARES` of the reach there, the third ON the foot (`pushSmoothTile`, `flankFootOut`). On an even grid the foot was a line ruled on the nearest eighth of a tile (run 15's fault, at another scale). A vertex on a line shared with another flank tile is moved only where that tile moves it alike. The hump's own rows stand evenly.
- **A hump is earth low down and rock toward its crest** (`humpRockAt`, `HUMP_ROCK_LO`/`_HI` 0.28 and 0.6 of the way up, the edge shifted by a noise). The flank on the open tile is earth with rock in patches at the most (its outer two thirds never rock); the open tile mixes the rock into its own tone. All rock from foot to crest, 3 to 5 m on a 3 m base read as concrete (run 15). A hump is NOT `smoothRock` for the summit's wandering edge (`cliff.ts`): it carries its own tone.
- **The ground image's projection leans AGAINST the rise on a hump and its flank** (`groundUv` = `(x - rise, z - rise)`). Straight down, the image is drawn out up the slope. Leaning WITH the rise (the first version) the image ran `1 - slope` times as fast on the east and south flanks, the two the camera sees: nothing where a flank passes 45 degrees, mirrored beyond. Those were the thin parallel lines up the face at zoom 2.2 in run 16. Leaning against it the image's area over the map's is `1 + slope` there (1.2 at the least on tel_marum_2), and the standstill is on the north and west flanks past 39 degrees, which the camera cannot see. Only the albedo reads `groundUv`; the control map reads world xz and is untouched.
- **A ground mark follows the drawn ground up a flank; a unit's ring does not (the manager, 29 Dec 2026).** `decalGroundY` reads the drawn surface (`smoothWorldY`), as on every other slope: the ground really rises there, and a scorch kept flat would be buried in it. A RING is a mark about a unit, not on the land. In run 17 the task force stood against a ridge and four vehicles' team rings ran up its flank, two to the crest. So a ring takes `ringGroundY` (`ground-height.ts`): within `RING_RISE_LIMIT` (a tenth of a tile, 0.3 m) of the ground under its unit's own centre it is a mark's height; over that it takes the ground's height LESS the ridge's rise, and no less than the limit. Where the ridge is higher the ring runs on under it, hidden by the ridge's depth (the ring material tests depth and writes none): it is never lifted and never drawn through. Only a ridge's rise is held. On a plain hillside the rise is 0 and the ring follows the slope as on every map (held level it would dig in on one side and hang on the other), so on a hill a ring beside a ridge still lies on the hillside the ridge stands on. With the lift every mark has (0.09 at the most) a ring's vertex stands 0.19 of a tile over its unit's ground at the most on tel_marum_2 (`tools/src/ring_ridge.test.ts`, 9,160 rings); as a mark it stood 1.7 over the limit. On a map with no one-tile ridge `ringGroundY` is `decalGroundY` to the bit. `ThreeRenderer.selection-ring.test.ts` holds that the renderer hands every ring batch this sampler, about the unit's own centre. (With the hump inside its own tile the mark was kept on the field, 28 Dec; that rule is gone with the level ground it was for.) `fieldWorldY`, the field without the rise, is read by tests only.
- **Faint lines along a seen flank at full size are in the ground image as it is mapped there, not in the mesh; left as they are (29 Dec 2026).** At zoom 1 and DPR 2 a seen flank shows thin darker lines along the ridge, about six up the face, with oblique ones across them, like courses of stone. MEASURED on run 17's picture of tel_marum_2: along 91 of the mesh's own cross-sections of the south flanks in view, the 672 darkest lines lie within 1 px of a row of vertices 10% of the time, where chance gives 9% (median distance 5.7 px, chance 6.1), so they are not a seam between rows, a crease in the light or an edge of the mesh. What is left is the image: `groundUv` runs `1 + slope` times as fast up a seen face (up to 3 times), so whatever the image carries stands that much closer there. The likely carrier is the anti-tile lattice: `rlAntiTile4` blends three shifted reads over a triangular lattice in `groundUv` (`ANTI_TILE_LATTICE_SCALE` 3.46 cells an image, weights to the power `ANTI_TILE_SHARPNESS` 7), and a cell's edge shows faintly wherever its reads differ. That is the faint lattice seen from far on level ground, already accepted; squeezed, its edges read as lines. That part is a reading of the shader, not a measurement: no A/B was run. Curing it means projecting the image on the slope in the shader, or a softer lattice on every map; both were out of this slice. The crop is `run17/sheets/tel_marum_2-flank-lines-x4.png` in the shared notes folder.
- **A hump tile and a flank tile are drawn in 8 pieces a side** (`HUMP_SUBDIVISIONS`), an open tile in 4. Two such tiles meet vertex for vertex. Where the tile beside one is drawn in 4, or is a wall, the in-between edge vertices are put ON that tile's straight pieces (`pushSmoothTile`), or the meshes part by the curve's sagitta. Both light with `humpNormal`: the field's light normal tilted by the rise's own slope, which is the light normal to the bit where nothing has risen.
- **The levels handed to the build hold the LOWER ground's level under a hump** (`lowerHumps`), so a cut block beside it draws its face down to that ground. `drawnRidges` remembers its answer against the elevation array: the same arrays give the same levels by reference, which is what lets a collapse still splice. The renderer's own surface (`refreshSurface`) and the build ask the same function.
- **Its seen feet are dressed on the flank** (`emitHumpFoot`): oak scrub and small stones on the east and south sides, on the open tile, 75 to 115% of the reach out from the ridge's line (0.7 to 1.5 m), on the ground as it is drawn (`surfaceWorldY`), where it has risen 0.5 m at the most and is earth; only where open ground lies beyond. Each carries `DecorPlacement.foot`, which only tests read: it stands among the open tile's own scatter and could not be told from it. Inside the ridge's tile they stood ON the face, up to 1.8 m up it (run 15). No slab is placed on a hump. The scrub stands in groups with gaps, never in a row: one group to a 2-tile stretch of the foot (`HUMP_FOOT_STRETCH_TILES`), 0.8 of the stretches hold one, of one to three bushes, clear of the stretch's ends (on tel_marum_2: 19 groups of one, 10 of two, 10 of three, none longer; a draw per tile made rows of five). Low draws no scrub, Medium the first bush of each group.
- **A crown summit is never a hump, drawn or not.** `drawnRidges` takes the map's summits (`crownMask`) whether the `crown` debug layer shows them or not; a caller of `composeTerrainFrom` that passes no crown has them read off the grid. Without that, hiding the crown layer turned tel_marum_1's eight summit tiles into humps.
- **A cut block beside a hump closes its floor against the ground as DRAWN** (`cliff.ts` `drawnOverField`, `CLIFF_CHORD_MIN`, `humpBeside`). The ground bends sharply round a ridge's end, and a floor's end that lies between two of the ground's knots stood 2 mm under the straight piece drawn beyond it (tel_marum_2, tile 9,41, a west line): a hole `land-cliffs.test.ts` found. The rule is applied only to a cut tile with a hump among its eight neighbours, so a map with no hump is cut byte for byte as before. Applied to every far edge it moves risers on the other three Tel Marum maps by under a millimetre: not done here, since those maps are approved as they are.
- **Its vertex tone is rock wherever it stands over the ground**; the crown's wandering edge is used on its foot line alone.

## A map's own tree (GH-3187, 27 Dec 2026)

`land.trees: "olive"` draws the old olive (`decor/olive_0.glb`, family `old_olive`: 5.0 m, a crown 5.0 m across, 1,522 triangles, no texture; the lead's choice for Tel Marum) wherever the map's theme draws its own tree. The four Tel Marum maps (`tel_marum`, `_1`, `_2`, `_3`) carry the key. A light terebinth (6.0 m, 1,522 triangles) was a second value while the lead chose between the two; it read as round, dense and too green on the map, and it left the legal values with its model. The numbers below that compare the two trees were measured while both existed.

- **The olive's crown against the tree rule (measured, 27 Dec 2026).** Its crown reaches 2.8 m from the trunk against the terebinth's 2.0 m, but it is a metre shorter, so its shadow's far tip is as far from the trunk as the terebinth's (5.4 m against 5.5 m, at size 1). The rule's 2 tiles therefore hold: on the four Tel Marum maps no protected place lies under a crown or a shadow of a tree the rule stands. A trunk may stand beside a lane, so crowns hang over 18 of tel_marum's 475 lane tiles against the terebinth's 13, and over none of the routes' own tiles there. Two things the rule does not govern: a tree on an authored `o` tile stands where the map says (33 on tel_marum_1, 27 on tel_marum_3, some of them beside a place), and the crowns of a group join, because a group's trees stand 0.8 to 1.3 tiles apart and the crown is 1.7 tiles across (on tel_marum 32 of 36 crowns touch another, 23 with the terebinth; in tel_marum_1's grove up to 8 join).

- **It is in the land block, not `grove`.** `grove` moves only the `o` tiles, and `tel_marum` has none: its trees are the open-ground pass's (`openScatter.tree`). `grove` is also inside the sim-epoch content pin, and the land block is not.
- **One place decides it:** `terrainTonesFor` (`withLandTrees`). The mesh catalogue's fetch list and the menu's map pictures call the same function, so the model that is placed is the model that is fetched. A map's own `grove` still wins on its grove tiles.
- **A swap and nothing else.** Every roll (place, turn, size, variant) is made before the family is named, so each olive stands exactly where the cedar stood. `land-trees.test.ts` holds that placement for placement on the four Tel Marum maps, alone and with the clumps and the cliffs.
- **One model, listed three times.** The placer rolls one of three variants for every tree. Trees differ by turn and by the placer's size roll (0.8 to 1.2: 4.8 to 7.2 m).
- **Tones:** leaves `scrub.1` like every highland foliage; bark `karst.3`, a grey (the theme's trunk ramp is orange-brown `dust`). A keyed family switches the whole `trunk` batch to instance colours, at no draw call.
- It sways as a tree (`windClassOfKey` is a string switch with a shrub default: a new tree family must be added there by hand).

## Calm ground (GH-3187 slice 4, 27 Dec 2026)

`land.ground: "calm"` is the ground of the picture the lead approved on Tel Marum. The four Tel Marum maps (`tel_marum`, `_1`, `_2`, `_3`) carry the key.

- **It adds no ground system.** On High and Medium it is the shipped terrain2 ground with data differences: the open image is terrain2's fine gravel, the open tone is `limestone.6` (the highland's `dust.5` is darker and more saturated), the soil's tone is soft-edged (`soilSoft`, program key `-t2-soft`), and the earth (`mud.1`) is laid out by the land field (`landform`, program key `-t2-soft-land`). The app's `land-ground.ts` is the only place that sets any of it, keyed on the map's block: no map id, no theme id, no sandbox flag. A map without the key is handed back the same options object.
- **The land field** (`terrain/land-field.ts`) is one 256 x 256 texture built once a mission from the `^` tiles alone, which no collapse changes. R is earth: full at a cliff's foot, gone 1.3 to 2.8 tiles out, 0.8 through a pass, and exactly 0 on the plain. B is pockets on a rock top, in a band 0.35 to 2.3 tiles from its edge. The builders ask it the same questions on the CPU: loose stone lies in gravel only (`landGravelAt`, the scatter's chips) and a flat top holds a low shrub where a pocket is 0.3 or more (`landTopPocketAt`, 9 shrubs and 2 tufts on `tel_marum`; only with cut cliffs).
- **The earth has no image of its own (28 Dec 2026).** The land program draws the earth with the grain of the ground it lies on, the open ground's on the plain and the rock's in a top's joints, under the earth's tone, at the neutral height, so the height blend still cuts its edge on that ground's relief. terrain2's dry-soil image (`dry_ground_01`) was three reads a pixel over a fifth to a quarter of a land map, and the costliest single part of the program: left out, one ground draw fell by 0.53 ms of 3.90 on `tel_marum_2` and 0.36 of 4.48 on `tel_marum_3` (`tools/src/perf/land-ground-split.ts`: the ground alone, headless ANGLE Metal on an M5 Pro, High, 2880x1800, quads A B B A, the shipped program against itself reading -0.08 and -0.02). `land-ground.ts` hands the renderer no earth image, so a land map fetches one 1024 x 1024 image fewer. A terrain2 map without the block keeps its dry soil as it was. The same run found nothing in the two control maps being read twice a pixel (-0.01 and 0.02), in the open ground's under-image (0.02 and 0.03) or in the road block; its parts do not add up (every image out saved 0.74 and 0.94, less than the sum of the four), so a figure for one part is that part alone.
- **Cover scrub, a grove's floor and a knoll have no image of their own either (28 Dec 2026, the grain route).** The land program draws each with the open ground's grain (the open image over its under-image, at the open ground's strength) under the cover's own tone, which is a vertex colour, at the neutral height. The three were hex-tiled, nine reads a pixel where a cover is drawn: left out, one ground draw fell by 0.43 ms of 3.90 on `tel_marum_2` and 0.41 of 4.48 on `tel_marum_3` (the same probe and conditions as the earth's). The open ground's two taps therefore run wherever open ground or a cover is drawn. The knoll's image is still the road's grain, so the app hands it over; the scrub's and the grove's it does not (two 1024 x 1024 images fewer). A cover on a land map is told from open ground by its tone, its plants and its stones, no longer by its own image; a terrain2 map without the land block keeps all three.
- **Low** draws today's ground program with the calm tones, the calm flecks and the same layout of stone and shrubs, and no new texture: no earth at the cliffs' feet. `&terrain2=0` draws that ground on any preset, which is the A/B switch for the program's cost.
- **Low's two images are at half strength.** Under the calm tones today's highland images at full strength read as paving: the open image as cobbles (fine contrast 15.0 against the calm ground's 7.9), and the rock image on the wide flat tops of the cut cliffs as laid flagstones. `TerrainTones.openGrain` and `rockGrain` are each a share of the slot's own gain (`slotImageStrength`, `slot-strength.ts`), set by `land-ground.ts` on today's program only; they add no program and no frame cost. The rock slot has one strength, so a cliff's face draws the image at half as well.
- **Dusk:** each of the land's tones is one step further down its ramp (`CALM_GROUND_DUSK_STEPS`). Under `limestone.6` the dusk ground measured 1.6 times today's luminance and took the Lavi's step from the ground from +4.1 to -1.9 L*. The dusk light is not touched.
- **The earth's strength.** The program draws `mud.1` at 0.55 at a foot's strongest: a step of 6.1 from the ground, 5% over the first brown patch the lead saw (5.8) and far under the red stain (15.0). A typical foot is about 4. The mock's own check held 0.4 there, a number the program never drew, and so claimed "weaker than round 1's patch"; the built test states what is drawn.
- **A rain map** keeps its wet ground whole (terrain2 has no wetland tiles). The data gate allows `calm` on highland maps only.
- **Not covered without a browser:** that `ThreeRenderer` hands the two options to `GroundMaterial` and binds the field as `uLand`. The picture tool refuses a page whose ground program key does not end with `--program=-t2-soft-land`. The menu's map pictures use the theme's tones, not the calm ones.
- **Cost:** +10.6 MiB of ground textures on High and Medium (measured on the mock). The frame cost is the terrain2 ground's known +0.35 to +0.7 ms, inside the +0.85 ms ceiling the manager set for the whole look at play zoom on High; RL Old Mac measures it.
- **The worn paths take `limestone.2` here (GH-3389, the lead on 31 Dec 2026).** At the decal's own `limestone.4` and the shipped strength (`WEAR_ALPHA`, 0.09) a path read 0 px against no path on this ground, on `tel_marum` and on `qarn_hadid` close up; `limestone.2` at the same strength read 864 and 4,633 (SwiftShader). At dusk (`tel_marum_1`) it is the same key and read 6 px: faint, where the old key read 0. The tone is `TerrainTones.wear`, set by `withLandGround` for `calm` alone; every other ground keeps the decal table's key, to the bit.
- **On the node path (`&gpu=`, sandbox only) the calm ground is drawn without its earth, and says so.** The node twin of the ground (`mesh.node.ts`) has none of terrain2's height blend, soil or mottle (`GROUND_TERRAIN2_TERM`, true of every terrain2 map), so it cannot draw what stands on them: the soil's soft tone and the land field's earth at the cliffs' feet and in the rock's joints (`GROUND_LAND_TERM`). A land ground's twin is the terrain2 twin, statement for statement: the calm tones over the hex-tiled slot images, whole. The cliffs, the clumps, the small stones and the olive are geometry and batches and draw there as on legacy. **Until 28 Dec 2026 the land program's key was not on `legacyTwinSlot`'s list, so the node path hid a land map's ground altogether**; `mesh.node.anti-tile.test.ts` holds the adoption and the two named terms. Read from the code, not photographed: no node picture of a land map has been taken. Porting it means porting terrain2 to the twin first.


## Coast ground (GH-3325, 29 Dec 2026)

`land.ground: "coast"` is the ground of the sandy southern coastal plain, which the lead approved on Beit Sahwan on 28 Dec 2026 (GH-3248). The four Beit Sahwan maps carry it: `beit_sahwan_outskirts` and `beit_sahwan_3` with `plants: "clumps"`, and `beit_sahwan_2` and `beit_sahwan_4`, which have `^` tiles and an elevation grid, with `cliffs: "blocks"` too. None names `trees`.

- **It is the calm ground's program with its own keys** (`land-ground.ts`, `COAST_GROUND`): the same terrain2 land program on High and Medium, the same Low route, the same dusk rule. Nothing in code reads a map id or a theme: the map's block chooses it, and the data gate allows it on arid maps only.
- **The sand is `sand.0`, D1BE9E**, `limestone.2` and `limestone.3` half and half. It is a palette ramp of its own (`theme_only`, one entry) because the ground build snaps every tone to the palette: handed over as a bare value, the mix drew as plain `limestone.2`, which read as snow or salt. Only the coast tones name the ramp (`paletteRamps`), so no other map's ground can snap to it. At dusk the sand is `limestone.3` (the ramp has no second step). `limestone.4` was tried first and drew the dusk ground 31% darker than the arid ground it replaces, which cost the olive vehicles; `limestone.3` reads 5% darker on II and 8% on IV (M5 Pro, Metal, 30 Dec 2026). At dusk the pale drift and the pale fleck are then the sand's own tone and do not show.
- **Field soil and dust come from the land field** (`TerrainTones.landFields`, `land-field.ts`). R is the red-brown field soil (`terracotta.2` at 0.55, or the map's `land.soil`): patches about 8 tiles across with an edge about a tile wide, none within 4 tiles of a building and full from 6, none on a camp's ground and full again 2 tiles out. G is grey concrete dust (`karst.1` at 0.85) against a building, gone 2 tiles out. A cliff's foot gets no earth and a rock top no pockets. Measured on the four maps: soil on 0.13, 0.08, 0.12 and 0.11 of the map, dust on 0.07, 0.23, 0.29 and 0.14.
- **The program gained three uniforms and one line**: `uLandEarthTone` (the earth's strength, was a constant), `uLandDustTone` and `uLandDust`. `setLandTones` writes them, and its defaults draw the highland exactly as before (`mesh.terrain2.test.ts` holds the program's text). The WebGPU path has to follow.
- **Today's trees stay where they stand.** With `landFields` no tree is grouped, dropped or turned to scrub, and a grove tile keeps its tree; scrub and loose stone still gather, and a field patch's edge counts as a place they gather at (`isClumpFeature`). No olive: the gate refuses `trees` on an arid map.
- **Kurkar**: the cliffs' rock is `limestone.3` lit and `limestone.5` in shade (the ochre `dust` keys read as clay). The map's own east and south edge takes the open ground's tone on an open tile and not the rock's: a rock-toned band the length of the map read as a second ridge.
- **Low** draws today's ground program with the coast's tones, and has the field soil and the dust BAKED into the ground's vertex colours (`TerrainTones.landBake`, `ground.ts`, `landBakedColour`): the program does not change. The field is the same `buildLandField` High uses, made at the first terrain build and carried in the terrain state, so a fallen building moves nothing and a splice equals a full build of it (`land-bake.test.ts`). A flat tile the field changes across is cut as a smooth tile is (`SURFACE_SUBDIVISIONS`); every other stays one quad. The mix is the program's, in linear light, without the height blend. The soil is gated by the open-ground weight High gates it by (`surfaceWeightsAt(...).open`), so a grove or cover tile shades off it; a tile is cut where that product or the dust varies. Measured in Node on an M5 Pro, best of nine, load average 25 (30 Dec 2026): the terrain build at load 6-45 ms before and 74-114 ms after (limit 200; the field alone is 49-62 of it), a fallen building at most 5.7 ms (limit 11), and on the two flat maps 12,000 to 27,000 more ground vertices.
- **`land.soil`** is a map's own field-soil strength (0 to 1), in place of 0.55. `beit_sahwan_2` carries 0.3: it is played at dusk, where 0.55 read as shadow and 0.2 lost the soil. At 0.3 on the dusk sand the patch reads 0.039 linear luminance against a cast shadow's 0.013-0.017.
- **The rest of the plain (GH-3390, 31 Dec 2026).** Each town has its own mix of `land.soil` / `land.dust`, in its map file alone. Khan Rafid is pale sand with little soil and grey dust round the houses (`khan_rafid` 0.25 / 0.7, `khan_rafid_2` 0.25 / 0.7, `khan_rafid_3` 0.2 / 0.6, `khan_rafid_4` 0.25 / 0.7; III is played at dusk, so less of both). Marj Perimeter is open red-brown fields (`marj_perimeter` 0.5 / 0.5): at 0.75 its dawn light turned the soil nearly black and it read as burnt ground. Deir Amun has the wadi's cut banks, `cliffs: "worn"` with the `"strong"` outline and `rock_step` 2 (`deir_amun` 0.3 / 0.7, `deir_amun_2` 0.3 / 0.7, `deir_amun_3` 0.3 / 0.7). A rock top is ground nobody can walk on, so it must not read as sand: with 2 the lightness gap between a top and the sand beside it is 22 on I, 23 on II and 21 on III, as on the old ground (19, 23 and 21); with 1 it was 15, 18 and 14 (M3 Pro, Metal, play zoom, High). A cut face is lit as the upright face it is, so in this dark rock a side turned from the sun drew nearly black (lightness 5 against 24 on the old ground, at III's big bank's east end and on its rock at the map's east border; hiding the shading pass changed nothing). So a map with a `rock_step` hands the ground build `rockShade` (`terrain/rock-shade.ts`): those sides alone take the ochre `dust.0`, each vertex by its own normal and the hour's own sun, and they read 17 and 20 under a top of 47. The pale limestones are a little brighter, but the sky's light is blue and they came out slate grey. At dawn and dusk the top is dim itself, so the tone is `dust.3` there (13 under 23 on I, 12 under 18 on II). The top, the sunlit sides and the light are untouched, and no other map is handed the tone (`land-rock-shade.test.ts`). The training ground is the calmest (`tutorial_ground` 0.15 / 0.5): new players learn to see units there. Full dust (1) was tried on Khan Rafid and cost a unit standing in it up to 3 points of lightness, so it stays at 0.7 or under. The mixes are held in `tools/src/coastal_plain_land.test.ts`.
- **The edge of a worn bank's sandy floor is sand (GH-3390, 1 Jan 2027).** A bay's floor lies 1.5 cm over the open ground (`CLIFF_BAY_LIFT_LEVELS`), and the face that closed that step was the bank's stone: thinner than a pixel, it drew a row of dark dots along the tile line, on ground a unit walks over. On `cliffs: "worn"` that edge, and the riser where the open sand stands a little higher than the floor, are now drawn as sand (`sill` in `cliff.ts`, `land-worn-floor.test.ts`). At most 0.019 world units of one shows. Cut blocks (Tel Marum) keep the stone: their bay floors are dark earth, where the edge reads as the hollow's own.
- **The menu's backdrop** draws `beit_sahwan_outskirts` with its block, clumps and ground, through `withLandGround` as a mission boot does (`front/diorama.ts`). The gate's `menu-scene-host` register holds the live menu to a free-play boot of the same map, so a menu that left the block out fails it (11.9% saturation against a 10% band).
- **Cost:** the ground's triangles are unchanged on the two flat maps and up 5% and 8% on the two with cliffs (68,931 to 72,349 and 68,433 to 73,804); decor placements go from 1,456, 1,306, 1,167 and 1,514 to 1,412, 1,362, 1,086 and 1,565. Frame time and memory are RL Old Mac's to measure.
- **The visual gate.** `beit_sahwan_outskirts` is the map of most gated captures (`quiet`, `vehicle` and the frames built on them) and of the draw-call census, and `beit_sahwan_3` of `combat`. Their baselines move with this ground and are blessed from CI, after a look at the pictures.

## Low grounds: a wadi and a salt flat (GH-3394, 30 Dec 2026)

`land.ground: "gravel"` is a desert wadi (`wadi_tarfan`, `wadi_tarfan_l`) and `"salt"` a salt flat (`milh_flats`, `milh_flats_l`), both with `plants: "clumps"`. The lead approved the look of the two small maps on 30 Dec 2026. The block chooses the ground, never a map id, and the data gate allows both on arid maps only.

- **No shader change.** Both are the land program's two layers with other tones (`land-low-ground.ts`) and another layout (`low-ground.ts`, read by `buildLandField`). Everything finer than the layers is flat marks in the scatter mesh (`low-marks.ts`): no texture, no draw call of their own, nothing that stands up.
- **The layout is read from the elevation grid.** A wadi's bed is the lowest level alone (`BED_LEVELS` 0); a salt flat's low ground is the lowest two (`LOW_LEVELS` 1), and pans of crust lie on its plain too. Ground three or more levels up stays bare.
- **A wadi:** R is a thin broken line of soil along both banks (`limestone.7` at 0.7), G the silt of the bed (`limestone.1` at 0.8), full in three winding channels and a quarter of it on the bars between. **The bars are stones and no paint**: painted grey they read as shade.
- **A large wadi's field is 512 texels a side** (`landFieldSize`), every other map's 256: the cut bank is a line a third of a tile wide, and at 2.7 texels a tile a third of it was lost. It is built once, at load: 38 ms on `wadi_tarfan_l`, 12 to 14 on the other three.
- **A salt flat:** R is the crust (`limestone.0` at 0.65), G the damp rim round it (`karst.2` at 0.3), and the crust is cut by thin `limestone.2` cracks into plates of about 3 m. At a rim of 0.5 units stood out less than before the change.
- **`soil` and `dust` in the block** are those two strengths (R, then G), as on `coast`.
- **Nothing on open ground may look like cover.** Small stones that stand up (`emitBarRocks`) lie on `b` tiles alone, which stop a vehicle already; the shrubs added on open ground are under 0.7 m. The tan sand discs are gone (`sandKeep: 0`).
- **Rocks** take Tel Marum's grey through `decorColors`, on these maps only.
- **A map's cracks are cut once**, kept by the plan, which is kept by the elevation array. Cut tile by tile they took the large salt map 746 ms to build and up to 32 ms when a building fell; they take 112 and 6. A new mark that looks round its tile belongs in the same cache.
- **Not drawn:** on Low neither layer and no program of its own, though the plants, rocks and marks are the same; on the WebGPU path neither layer.
- **Cost against dev** (two small maps, High): 0.3 to 0.6 ms a frame less, 15 to 17 MiB less graphics memory. Objects: 1,514 to 1,385 on Wadi Tarfan, 1,440 to 992 on Milh Flats. Measured before `bushOfScale` reached these maps: their shrubs under a metre now draw as two batches of their own on screen, and in neither the shadow nor the AO pass.
- **The visual gate** frames none of the four maps.
