/**
 * Task B3.13: combat feedback on screen. `vfx/particles.ts`'s `ParticleSystem`
 * (Task B3.12) is already backend-agnostic -- `spawn`/`step`/`forEachLive` are
 * pure struct-of-arrays maths, and `forEachLive` is a read path that names no
 * graphics library at all. `./tracers.ts` (also B3.12) is the same pure port
 * of Pixi's tracer model. Neither is reimplemented here: this module is the
 * three.js *draw*, built the same way `units/instances.ts` is -- pure
 * geometry/attribute arithmetic first (testable in `environment: 'node'`),
 * `THREE.*` GPU construction after the divider below.
 *
 * ## What `FX_LAYER_BELOW`/`FX_LAYER_ABOVE` mean here, and how that changed
 *
 * (This section's title is B3.13's own, kept for history; B3.13's answer was
 * "the distinction dissolves into one mesh" -- B3.14 revises that, see "The
 * `above_units` split (B3.14)" further down for the current answer: it is
 * back, expressed as which of TWO `ParticleInstancer`s a particle's
 * `layerIdx` routes it to, rather than which Pixi `Graphics` it drew on.)
 *
 * Pixi's `fxG` (below `spriteLayer`) and `fxAboveG` (above it) exist because
 * Pixi has no depth buffer -- draw order IS depth there, so "does this effect
 * sit in front of or behind units" has to be decided by which Graphics a
 * particle lands on, once, at spawn time, and held for its whole life
 * regardless of where either the particle or the units around it move to.
 *
 * three.js has no such question to answer FOR OCCLUSION AGAINST TERRAIN --
 * a particle carries a real world position (`writeParticleInstances` below
 * writes it at the particle's own `(x, y)` tile-space coordinates, height
 * included), and the tracer material plus the BELOW-tier particle material
 * (see "The `above_units` split (B3.14)" further down -- Task B3.14 gives
 * `above_units` particles their OWN, `depthTest: false` mesh, so this
 * paragraph's claim is scoped to everything else) keep `depthTest: true`
 * against the terrain/building meshes, which are OPAQUE (`MeshBasicMaterial`,
 * `terrain/mesh.ts`) and so commit real depth in three.js's opaque pass
 * regardless of anything FX does. So "does this effect sit behind a ridge or
 * a building" is answered per pixel, by genuine proximity, for every
 * below-tier FX fragment and every tracer -- see the next section for the
 * browser-verified proof. `above_units` particles deliberately do NOT get
 * this treatment; see the dedicated section below for why that is a faithful
 * match to Pixi, not an oversight.
 *
 * FX-vs-UNIT ordering is a DIFFERENT question, deliberately answered
 * differently, and this is a REVISION from this task's first round: both
 * particle and tracer materials below are `depthWrite: false`, not `true`.
 * Units keep `depthWrite: true` (`instances.ts`'s own recipe is correct for
 * units -- near-binary-alpha sprite texels, where writing depth costs
 * nothing and buys real occlusion). Particles are NOT near-binary alpha --
 * `alpha_over_life` fades 1.0 -> 0.0 by design, and `catastrophic_kill.json`
 * spawns 18-26 overlapping discs meant to read as one dense burst. With
 * `depthWrite: true`, two overlapping translucent particles at nearly the
 * same depth do not blend -- whichever's fragment reaches a pixel first
 * commits depth, and the other is flatly depth-rejected rather than
 * composited, so the burst reads as a handful of separate blobs instead of
 * one dense one. `depthWrite: false` lets every live particle blend against
 * whatever is already in the colour buffer (including other particles,
 * including units), while `depthTest: true` keeps the terrain/building
 * occlusion above intact -- that guarantee comes from terrain's own
 * `depthWrite`, not FX's.
 *
 * Without FX writing depth, FX-vs-UNIT ordering needs a different mechanism
 * than "let the depth buffer sort it out" -- every FX mesh here
 * (`TracerBatch.mesh`, and both `ParticleInstancer` meshes -- see "The
 * `above_units` split (B3.14)" below for why there are now two) sets
 * `renderOrder` strictly above every `UnitInstancer.mesh` -- hull's default
 * (0) AND turret's own explicit, non-default value (Task B3.6,
 * `instances.ts`'s `TURRET_RENDER_ORDER`) alike. (Bugfix note: this
 * parenthetical used to read "0, never set explicitly" -- true when B3.13
 * wrote it, false from the moment B3.6's turret task gave `UnitInstancer` a
 * SECOND, non-default `renderOrder`, and nothing caught the drift because
 * `FX_RENDER_ORDER` was not exported and no test could compare the two
 * modules' constants. `TURRET_RENDER_ORDER` and this file's own
 * `FX_RENDER_ORDER` were both `1` as a result -- see `./render-order`'s doc
 * comment, now the single source of truth both files import from, for the
 * full account and the fix.) three.js sorts its transparent render list by
 * `renderOrder` ascending BEFORE it ever reaches a `z`/`id` tiebreak, which
 * settles FX-vs-FX blend order deterministically (no more "whichever mesh's
 * constructor happened to run first", the accident the next subsection
 * documents) and, for the depthTest-off `above_units` tier specifically,
 * ALSO guarantees it is never hidden behind a unit -- but for anything that
 * keeps `depthTest: true` (tracers, and the below-tier particle mesh),
 * `renderOrder` alone decides only ordering among ties; genuine occlusion by
 * an already-drawn, depth-writing unit still applies regardless of
 * `renderOrder`, exactly the same as it does against terrain. This IS a
 * DECLARED behaviour choice for the `above_units` tier specifically, not a
 * rediscovery of "true depth" -- Pixi's tracers lived on `fxG`, below
 * `spriteLayer` (so below units too); this backend's tracer mesh (and the
 * below-tier particle mesh) stay in that same relative position, and only
 * the NEW `above_units` particle mesh is pulled unconditionally in front,
 * matching Pixi's own `fxAboveG` (drawn after `spriteLayer`, so above
 * BOTH terrain/buildings and unit sprites, unconditionally -- see the
 * `above_units` section for the container-order proof). The two-layer SPLIT
 * Pixi had does NOT dissolve after all; B3.14 reinstates it, on the
 * `depthTest` axis rather than Pixi's container-order one -- see that
 * section for the full account of why round 1 merged it and round 2 split
 * it back apart, and what each choice costs.
 *
 * ### Without an explicit `renderOrder`, ordering against units is an ACCIDENT, not a design
 *
 * The first round of this task shipped with no `renderOrder` at all, relying
 * on three.js's own transparent-list sort. That sort is `WebGLRenderLists`'
 * `painterSortStable`: compare `renderOrder` (tied, both default 0), then
 * `z` -- each object's OWN `matrixWorld` position transformed to view space,
 * NOT per-vertex or per-instance data -- then `id` ascending as the final
 * tiebreak. Every mesh here (`ParticleInstancer.mesh`, `TracerBatch.mesh`,
 * every `UnitInstancer.mesh`) sits at its own untransformed local origin
 * `(0, 0, 0)`; only the vertex/instance buffers carry real position. So `z`
 * ties for EVERY pair of these meshes, every frame, and the sort falls
 * through to `id` -- the order three.js's internal counter assigned each
 * mesh when it was constructed. `ParticleInstancer`/`TracerBatch` are built
 * in `ThreeRenderer`'s constructor; `UnitInstancer`s are built later, inside
 * the async `loadSprites`. Lower id sorts first, so FX drew BEFORE units --
 * true in the browser, verified, but true because of WHEN two unrelated
 * constructors happened to run, not because either drawn frame stood in
 * front of the other. `FX_RENDER_ORDER` replaces that accident with the
 * declared choice above.
 *
 * ## The `trailG`/`fxG`/`wreckLayer`-below-`spriteLayer` debt does not exist here (tracers, below-tier particles)
 *
 * CLAUDE.md's "Known scaling debts" records that Pixi's `fxG` (tracers,
 * particles) sits below `spriteLayer` (raised terrain, buildings)
 * UNCONDITIONALLY -- a tracer genuinely in front of a ridge is still drawn
 * behind it, because "in front of" is never asked; the Graphics container
 * order already decided the answer before either object's position mattered.
 * That is precisely the class of bug a real depth buffer cannot have: the
 * tracer mesh and the BELOW-tier particle mesh are placed at real world
 * positions (see `tracerQuadPositions`, `writeParticleInstances`) and keep
 * `depthTest: true` against the SAME opaque, depth-writing terrain/building
 * geometry units resolve their own tie against (`instances.ts`'s
 * "unit-vs-tree tie" section) -- `depthWrite` on FX's own materials plays no
 * part in this particular guarantee, only `depthTest` does. A tracer nearer
 * the camera than a ridge's own near face draws over it; one farther is
 * correctly hidden. Browser-verified directly (B3.13 report): a tracer run
 * from behind a building to in front of it is cleanly, fully hidden for its
 * occluded span in this backend, where the identical spawn against Pixi
 * bleeds through wherever the building sprite's own art happens to be
 * transparent. Neither the debt nor a version of it was introduced writing
 * this file -- there is no unconditional container order left to
 * reintroduce it into, for tracers or for `below_units` particles.
 *
 * This guarantee is DELIBERATELY NOT extended to the `above_units` particle
 * tier (`depthTest: false`, added in B3.14) -- see "The `above_units` split"
 * below for why matching Pixi's own `fxAboveG` (which is subject to the
 * identical debt in the opposite direction: it draws unconditionally over
 * terrain too, since it sits after `spriteLayer` in Pixi's own container
 * order) is the correct target to match here, not an accidental regression.
 *
 * ## Elevation lift, round 1 (B3.13): deliberately NOT applied to particles or tracers
 *
 * The account below is B3.13's own reasoning for shipping with NO ground-lift
 * fix at all, kept verbatim because the finding it records (particles are
 * physically buried, not merely misplaced) is what B3.14's fix, in the
 * sections below, actually responds to -- for BOTH particles ("round 2") and
 * tracers ("round 3"), the latter added after this task's own first pass
 * shipped tracers still flat and a post-commit review found the same bug in
 * them (see "Elevation lift, round 3" further down for why that finding
 * landed, and why the "flat lift was fine for tracers" claim below does not
 * hold up).
 *
 * Pixi's own particle/tracer/puff draw calls (`particles.ts`'s `draw`,
 * `renderer.ts`'s tracer and puff loops) never call `groundOffset` --
 * unlike every unit, mark and structure sprite, VFX in the shipping game
 * ignores elevation entirely and draws at a small FIXED screen-pixel lift
 * above flat ground (-3px for particles/puffs, -4px for tracers). CLAUDE.md's
 * own "Known scaling debts" names this directly: "VFX are not lifted to
 * terrain height" is one of the three gaps the E1-E3 elevation milestone
 * left inert on purpose, dormant only because no shipped map had authored
 * relief yet. This module reproduces that same flat lift (`PARTICLE_LIFT_PX`,
 * `TRACER_LIFT_PX`, run through `WORLD_Y_PER_LIFT_PIXEL` the same way every
 * other screen-pixel nudge in this backend is) rather than reaching for
 * `groundWorldY` -- fixing an acknowledged, tracked, out-of-scope gap here
 * would be a silent behaviour change relative to Pixi on the one map
 * (Tel Marum) where it would actually show, and "particles must appear where
 * Pixi's do" is this task's own browser-check bar.
 *
 * That gap turns out to be MORE visible here than the CLAUDE.md bullet
 * implies, and the B3.13 browser check found the concrete shape of it: since
 * every OTHER piece of terrain/unit geometry in this backend IS real depth,
 * a particle whose fixed lift sits below the actual ground it is drawn over
 * does not merely draw "at the wrong height" the way it would in Pixi's flat
 * 2D -- it is genuinely, physically buried by the opaque ground/terrace
 * geometry above it and does not render at all. Confirmed two ways in the
 * browser: (1) on flat ground (elevation 0, matching `PARTICLE_LIFT_PX`'s own
 * assumption), a particle whose own radius exceeds the ~3px lift still
 * partially sinks into the ground plane and shows a flat-bottomed silhouette
 * -- expected for a large burst (a 120mm hit, `catastrophic_kill.json`'s
 * `size_px` up to 52), invisible for the small-arms scale (`size_px` 2-3)
 * this system spends most of its particles on; (2) on Tel Marum, EVERY tile
 * this map authors is elevation >= 1, and one elevation level
 * (`WORLD_PER_LEVEL`, ~0.255 world units) already dwarfs the 3px lift
 * (~0.077 world units) by more than 3x -- so a particle spawned anywhere on
 * that map's own ground is buried under its own local terrace regardless of
 * any ridge, ranging from partial to total depending on the tile. Neither
 * finding changes the ruling above -- the fix is still `groundWorldY`, still
 * out of scope, still Tel Marum's alone to need -- but "dormant" undersells
 * it: the moment relief exists, particles on it do not degrade, they
 * disappear.
 *
 * ## Elevation lift, round 2 (B3.14): particles follow the ground
 *
 * B3.14's own orchestrator review sharpened the finding above in two ways,
 * both measured rather than argued:
 *
 *  1. It is not confined to relief. On FLAT ground the particle quad is
 *     CENTRED on the fixed 3px lift (`particleBillboardGeometry`'s local `up`
 *     spans -1..1), so any particle whose radius exceeds `PARTICLE_LIFT_PX`
 *     loses its lower half into the ground plane. `catastrophic_kill.json`
 *     (`size_px` 10-22, `size_over_life` up to x1.6) loses most of itself on
 *     EVERY shipped map, not only Tel Marum -- this was reachable
 *     immediately, not "when a map authors relief."
 *  2. `groundWorldY` is necessary but not sufficient. It answers the
 *     ELEVATION half (which terrace a particle's tile stands on), but a
 *     particle centred on `groundWorldY + PARTICLE_LIFT_PX` still clips into
 *     that same flat ground the instant its own radius exceeds the lift --
 *     `groundWorldY` alone does not touch the round-1 flat-ground finding at
 *     all.
 *
 * `writeParticleInstances` below now writes each live particle's own world
 * Y as `groundWorldY(elevation, mapWidth, mapHeight, x, y) + max(PARTICLE_LIFT_PX,
 * radius) * WORLD_Y_PER_LIFT_PIXEL` -- two decisions, both made deliberately
 * rather than picked by default:
 *
 *  - **Sampled per frame, at the particle's OWN current (x, y), not once at
 *    spawn.** A particle moves during its life (`ParticleSystem.step`
 *    integrates velocity and gravity) -- sampling at spawn would keep it on
 *    the terrace plane it was born on as it crosses a terrace edge, which
 *    reads as the particle floating off a cliff it should be tracking down
 *    (or through a rise it should be tracking up). Sampling per frame instead
 *    makes it visibly STEP as it crosses a terrace, exactly the same
 *    trade-off B2's own terraced ground and `entityFrame`'s own `groundWorldY`
 *    call already accepted for UNITS (`ground-height.ts`'s own doc comment:
 *    "a unit crossing a terrace steps up rather than ramping"). At particle
 *    lifetimes of 60-620ms this pop is not perceptible in practice, and
 *    `ParticleSystem` already treats a particle as flat 2-D motion (`x`, `y`
 *    only, no world-height state of its own) -- there is no smooth height
 *    trajectory being interrupted, because none was ever being tracked.
 *  - **`max(PARTICLE_LIFT_PX, radius)`, not a re-anchored quad.** The other
 *    option the orchestrator review posed was anchoring
 *    `particleBillboardGeometry`'s quad at its bottom edge (local `up` 0..2)
 *    rather than centring it (-1..1), mirroring `unitBillboardGeometry`'s own
 *    feet anchor. Rejected: the circle-cutout fragment shader
 *    (`createParticleMaterial`'s `dot(vLocal, vLocal) > 1.0`) assumes `vLocal`
 *    is the offset from the particle's own CENTRE, and a re-anchored quad
 *    would need that shader to also carry a per-vertex centre-offset to keep
 *    drawing a circle rather than a lopsided sliver -- a real change to
 *    shared, GPU-facing geometry (`fx.ts` is under review; this task was
 *    asked to keep changes here minimal). The chosen formula needs no
 *    geometry change at all, only a different Y written into the SAME
 *    instance-position slot every particle already had: when `radius <=
 *    PARTICLE_LIFT_PX` (the common case -- small-arms muzzle sparks, impact
 *    puffs), the centre sits at `groundWorldY + PARTICLE_LIFT_PX *
 *    WORLD_Y_PER_LIFT_PIXEL` exactly as round 1 already did, comfortably clear
 *    of the ground. When `radius > PARTICLE_LIFT_PX` (a large burst), the
 *    centre rises to `groundWorldY + radius * WORLD_Y_PER_LIFT_PIXEL` -- the
 *    quad's own bottom edge (`centre - radius * WORLD_Y_PER_LIFT_PIXEL`) then
 *    lands EXACTLY on `groundWorldY`, touching the ground plane rather than
 *    crossing it, for every radius, not merely the ones smaller than 3px.
 *
 * ## Elevation lift, round 3 (post-review fix): tracers follow the ground too
 *
 * This task's own first pass left tracers on the flat `TRACER_LIFT_PX` lift,
 * reasoning that giving each of a tracer's two endpoints its own
 * `groundWorldY` sample would "kink" the ribbon and that fixing it was a
 * separate design question. A post-commit review found both halves of that
 * wrong:
 *
 *  - **It is not a misplacement, it is invisibility.** `TRACER_LIFT_PX` (4
 *    lift-px) is smaller than a SINGLE elevation level's own rise
 *    (`ELEV_STEP`, 10 lift-px). So on every raised tile a flat-lifted tracer
 *    sat at least 6px UNDER its own ground -- and `createTracerMaterial`
 *    keeps `depthTest: true`, so a tracer under the ground it is drawn over
 *    does not render at all. That is the exact "buried, not misplaced"
 *    failure round 1 documented for particles above, reproduced here in the
 *    one FX kind round 2 did not reach.
 *  - **A quad cannot kink.** `tracerQuadPositions` returns four vertices for
 *    TWO endpoints (`s0`/`s1` share the shooter's position, `t0`/`t1` share
 *    the target's) -- there is no third, interior vertex along the ribbon's
 *    length for two different end-lifts to disagree across. Lifting each
 *    end by its own `groundWorldY` would TILT the planar quad, which is a
 *    real, harmless geometric operation four-vertex quads support trivially;
 *    it was never going to kink anything.
 *
 * The fix actually shipped sidesteps even the tilt: `liftY` is ONE scalar --
 * `max(groundWorldY(sx, sy), groundWorldY(tx, ty)) + TRACER_LIFT_PX *
 * WORLD_Y_PER_LIFT_PIXEL` -- applied to all four vertices identically, so the
 * ribbon stays exactly as flat and straight as it always was, but never
 * sits under the higher of its own two ends' ground. A tracer whose shooter
 * and target stand at different elevations rides at the higher one's
 * height along its whole length rather than at the lower one's (or a flat
 * average) -- visibly floating a little above the lower end's ground in
 * that specific case, which is a real, acknowledged simplification, not
 * "sits under the ground it's drawn over": a tracer that reads as floating
 * slightly is a cosmetic nit; a tracer that never renders at all is the
 * urgent failure this fix exists for.
 *
 * ## The `above_units` split (B3.14): a second particle draw call, deliberately
 *
 * 11 of the 12 shipped emitters (`data/vfx/*.json`) declare `layer:
 * "above_units"`; only `tunnel_collapse` declares `below_units`. B3.13 merged
 * both into ONE `InstancedMesh` on the argument that the depth buffer
 * resolves front-from-behind per pixel, which is true for particle-vs-terrain
 * occlusion (unchanged, still correct, see the section above this one) but
 * is NOT the same claim as "an above_units effect is never hidden by a unit
 * sprite" -- Pixi's `fxAboveG` draws with NO depth reasoning at all (Pixi has
 * no depth buffer), an absolute guarantee this backend's single merged mesh
 * does not reproduce: `depthTest: true` still rejects a fragment genuinely
 * farther from camera than whatever a unit already committed to the depth
 * buffer at that pixel, and a muzzle flash spawned `shooter + 0.4-0.8 tiles
 * along facing` (`ThreeRenderer.onEvents`, mirroring `renderer.ts:783`)
 * lands exactly there when the barrel points away from camera -- a real,
 * visible regression against Pixi (a flash that flickers out depending on
 * which way the shooter happens to be facing), not a hypothetical.
 *
 * Three shapes were on the table, and the choice is deliberate, not a
 * default:
 *
 *  1. **Leave the single merged mesh alone.** Costs nothing extra, but keeps
 *     the regression above for every one of the 11 `above_units` emitters --
 *     unacceptable given this task exists specifically to make combat FX
 *     read correctly, and the emitter data is unambiguous about intent.
 *  2. **Split into two meshes by layer** (the choice made): one FX draw call
 *     stays exactly as B3.13 left it -- `depthTest: true`, `renderOrder =
 *     FX_RENDER_ORDER` -- for `below_units`/`ground_decal`/`sky`-tagged
 *     particles (today, only `tunnel_collapse`); a SECOND mesh, new in this
 *     task, carries `above_units` particles with `depthTest: false` (an
 *     unconditional pass, matching Pixi's own unconditional `fxAboveG`
 *     guarantee exactly rather than merely approximating it with a higher
 *     `renderOrder` and hoping ties never arise) and a higher `renderOrder`
 *     (`FX_RENDER_ORDER_ABOVE`) so it also wins any blend order contest
 *     against the first FX mesh and against tracers. Cost: one more draw
 *     call (three total for FX instead of two: below-tier particles, tracers
 *     -- both depth-tested against real geometry -- and above-tier
 *     particles, which are not) and one more `PARTICLE_CAPACITY`-sized
 *     `InstancedMesh` (positions/colors/alphas/scale attribute arrays sized
 *     to the full 2048, not half of it -- a live particle's `layerIdx` is
 *     fixed at spawn and the two tiers draw from the SAME underlying
 *     `ParticleSystem` pool, so either tier could in principle hold every
 *     live particle at once, exactly the reasoning `PARTICLE_CAPACITY`
 *     itself already rests on for the single-mesh case). Roughly another
 *     ~40KB of typed-array memory; negligible next to the terrain meshes.
 *  3. **Force `depthTest: false` on the ONE merged mesh instead of adding a
 *     second one.** Free (no extra draw call), and would equally guarantee
 *     `above_units` particles are never hidden -- but it also stops
 *     `tunnel_collapse` particles from being properly occluded by a building
 *     or ridge standing in front of them, which is exactly the terrain-
 *     occlusion win this file's own "The `trailG`/`fxG`/`wreckLayer`..."
 *     section above documents and treats as a real improvement over Pixi's
 *     `fxG`-always-behind-`spriteLayer` bug. Rejected because it would trade
 *     one faithfully-reproduced Pixi guarantee (above_units is never hidden)
 *     for silently breaking a DIFFERENT thing this backend already gets
 *     right that Pixi does not (below_units genuinely occludes against
 *     terrain).
 *
 * Tracers are unaffected by this split -- Pixi's tracers live on `fxG` (the
 * below layer) unconditionally, which is exactly where `TracerBatch` already
 * sits (`depthTest: true`, `renderOrder = FX_RENDER_ORDER`, unchanged by this
 * task). `fxLayerIndex` (in `ThreeRenderer.ts`, mirroring `renderer.ts`'s
 * own private helper of the same name) is what routes a spawned particle --
 * both real emitter particles and this task's own synthetic flat-colour
 * puffs -- to one tier or the other by its declared `layer`.
 */
import * as THREE from 'three';
import { writeTransmittance } from '../fx-transmittance';
import { HDR_GAINS, hostileStreakGain, streakHeadGain, streakKindGain } from './hdr-gains';
import { linearLuminance } from '../bloom';
import type { Ops } from '../fog-ops';
import type { ParticleSystem } from '../../vfx';
import { WORLD_Y_PER_LIFT_PIXEL, TILE_W, TILE_H, isoX, isoY } from '../../project';
import { screenOffsetToWorld, hexToLinear } from '../terrain/shared';
import { groundWorldY, type ElevationSource } from '../ground-height';
import { SOFT_PARTICLE_GLSL, type SoftDepthSource } from '../soft-depth';
import { tracerAlpha, type TracerModel } from './tracers';
import { isHostileSide } from '../../relation';
import { markFrameUpload, type BatchUploadsMode } from './batch-uploads';
import {
  shellPointAt,
  shellTrailSpan,
  shellLaunched,
  shellHidden,
  SHELL_PROFILES,
  SHELL_TRAIL_SEGMENTS,
  type ShellModel,
} from './shells';
import {
  FX_RENDER_ORDER,
  FX_RENDER_ORDER_ADDITIVE,
  FX_RENDER_ORDER_ABOVE,
  FX_RENDER_ORDER_ABOVE_ADDITIVE,
} from './render-order';

// ---------------------------------------------------------------------------
// Pure: geometry and per-instance attribute arithmetic. No THREE.* GPU
// objects below this line yet -- mirrors instances.ts's own split, for the
// same reason: `ParticleInstancer`/`TracerBatch` construction needs nothing
// headless cannot provide, but nothing here needs even that much.
// ---------------------------------------------------------------------------

/** Same capacity Pixi's `ParticleSystem` is built with, `renderer.ts:644`.
 *  Sizing the `InstancedMesh` to the identical number means a live particle
 *  can never outrun what this backend can draw -- the two capacities are the
 *  same pool by construction (`ParticleSystem`'s `layerIdx` is not a second,
 *  per-layer capacity; see `particles.ts`'s own doc comment), so this number
 *  is not a separate guess, it is the one true ceiling reused. */
export const PARTICLE_CAPACITY = 2048;

/**
 * Ceiling on simultaneously-live tracers this backend will draw.
 *
 * Unlike particles, Pixi's own `tracers` array is unbounded (nothing evicts
 * a tracer early; only `TRACER_LIFETIME_S` retires one). An `InstancedMesh`/
 * batched `BufferGeometry` needs a fixed capacity, so this picks one:
 * `TRACER_LIFETIME_S` (150 ms) times a deliberately generous fire cadence
 * (5 shots/s per shooter, well above any authored weapon's real rate) times
 * the GDD's 300-unit target gives ~225 concurrent tracers in the worst
 * physically-plausible case -- but Task B3.14 measured a real firefight
 * (`beit_sahwan_2_foothold`, roughly a dozen shooters) at 268-270 CONCURRENT
 * tracers, already past that estimate with a tenth of the unit count. 512
 * looked like >2x headroom over the analytical estimate and was actually
 * under 2x over the measured one; at 300 units it would silently drop most
 * long-flight tracers (overflow evicts oldest first, so the truncation is
 * quiet -- Task B3.11's 300-unit gate would measure a renderer quietly doing
 * less work than a correct one). Raised to 4096 for that gate: comfortably
 * above the measured 270 even after scaling shooters by another order of
 * magnitude, and still cheap -- 4096 * 4 verts = 16384, four times the
 * particle pool's vertex count but still hundreds of KB, not MB, for a
 * `Float32Array` of positions/colors/alphas.
 */
export const TRACER_CAPACITY = 4096;

/** Screen-pixel lift a particle draws at above flat ground, matching
 *  `particles.ts`'s own `draw()`: `isoY(x, y) - 3`. See this file's top
 *  comment, "Elevation lift is deliberately NOT applied". Exported (like
 *  `TRACER_LIFT_PX`/`TRACER_WIDTH_PX` below) so `fx.test.ts` can check the
 *  actual documented relationship between the two lifts rather than
 *  hardcoding a duplicate literal. */
export const PARTICLE_LIFT_PX = 3;
/** Screen-pixel lift ABOVE ITS OWN GROUND a tracer draws at -- matches
 *  `renderer.ts:2599`'s `isoY(t.sx, t.sy) - 4` on flat ground (elevation 0,
 *  where `groundWorldY` contributes nothing). On a raised tile,
 *  `tracerQuadPositions` adds `groundWorldY`'s own height on top of this;
 *  see that function's doc comment ("Elevation lift, round 3") for why a
 *  flat `TRACER_LIFT_PX` alone buried a tracer under any tile at elevation
 *  >= 1 rather than merely misplacing it. */
export const TRACER_LIFT_PX = 4;
/** Tracer ribbon width in screen pixels, matching `renderer.ts:2601`'s
 *  `stroke({ width: 1.5, ... })`. */
export const TRACER_WIDTH_PX = 1.5;

/**
 * GH-145, the indirect-fire arc. Quads, not shells: one shell draws
 * `SHELL_TRAIL_SEGMENTS` of them, so this holds 64 rounds in the air at
 * once. The whole shipped roster has three indirect weapons (`mortar_60`,
 * `mortar_82`, `grad_122`), the fastest of which is `mortar_60` at 4 rounds
 * per minute, and the longest cosmetic flight is 4 s (`grad_122` at its own
 * 20-tile range) -- so 64 concurrent rounds would need about a thousand
 * tubes firing. Two orders of magnitude of headroom, at 384 * 4 = 1536
 * vertices, under a tenth of the tracer pool's.
 */
export const SHELL_CAPACITY = 384;
/**
 * GH-149, the direct-fire streak. Quads again, `SHELL_TRAIL_SEGMENTS` per
 * round, so this holds 256 bolts and missiles in the air at once.
 *
 * Four times `SHELL_CAPACITY` because direct fire is four orders of
 * magnitude more frequent than indirect. The worst shipped case is the
 * autocannon: `zu23_twin` at 800 rounds per minute is 13.3 shots a second,
 * and a bolt's cosmetic flight over a 10-tile shot is 0.33 s, so ONE gun
 * truck sustains about 4.4 live bolts. 256 is therefore roughly 58
 * simultaneously-firing autocannons -- more than the whole roster of any
 * shipped mission, with the same "evicts the oldest" degradation
 * `writeShellInstances` already documents if it is ever exceeded. 1536 * 4 =
 * 6144 vertices, well under the tracer pool's 16384.
 *
 * Raised to 4096 quads (682 rounds) on 2 Oct 2026, when `small_arms` and
 * `hmg` moved onto this batch as bursts of short streaks (`shells.ts`,
 * "Machine-gun and rifle fire"). An `mg` burst is 3 streaks per 0.15 s
 * cooldown, each about 0.3 s in the air with its stagger, so one HMG holds
 * about 7 live streaks and one rifle squad about 4. 682 is some 100
 * machine guns firing at once; past that the oldest are evicted, as above.
 * 4096 * 4 = 16384 vertices, the tracer pool's own size.
 */
export const BOLT_CAPACITY = 4096;
/** Screen-pixel lift a shell draws at above the ground line between its own
 *  launch and impact tiles, on top of whatever the arc itself contributes.
 *  Exists for one reason: at `u = 0` and `u = 1` the arc's own height is
 *  exactly zero, and with `depthTest: true` a ribbon lying flat on the
 *  ground it is drawn over does not render at all -- the identical "buried,
 *  not misplaced" failure `TRACER_LIFT_PX` documents. Same value, for the
 *  same reason. */
export const SHELL_LIFT_PX = 4;
/** Width in screen pixels of the streak AT THE ROUND, for the ARCING kinds.
 *  More than three times `TRACER_WIDTH_PX`, deliberately: a bullet is a line
 *  and a bomb is an object, and a tracer gets to be 1.5px because it spans
 *  the whole shot while this spans about a tile. 3.5 was the first value
 *  walked in the browser and read as a thin dash; 5 reads as a round.
 *
 *  GH-149 moved the live per-kind value onto `SHELL_PROFILES[kind].widthPx`
 *  -- a bolt is deliberately thinner than a bomb -- and this stays as
 *  `shellSegmentQuad`'s own default parameter and as the number the mortar
 *  and rocket profiles were tuned to. `fx.test.ts` pins the two together so
 *  they cannot drift apart silently. */
export const SHELL_WIDTH_PX = 5;
/** The tail of the streak is this fraction of the head's width -- the taper
 *  that makes it read as a round with a wake rather than a floating dash. */
export const SHELL_TAIL_WIDTH_RATIO = 0.3;
/** Alpha at the very tail. Not 0: a streak that fades to nothing at gameplay
 *  zoom loses roughly its last third to the background, which is the third
 *  that tells you where the round CAME FROM -- the readability this whole
 *  feature exists for. */
export const SHELL_TAIL_ALPHA = 0.2;

/**
 * `renderOrder` for the tracer mesh and the BELOW-tier particle mesh,
 * strictly above every `UnitInstancer.mesh` -- hull's default (0) AND
 * turret's explicit value alike (see `./render-order`'s own doc comment for
 * the collision this fixed: this constant and `instances.ts`'s
 * `TURRET_RENDER_ORDER` used to both be `1`, tying a tracer or a below-tier
 * particle against a turret at the exact instant it passed in front of one).
 * See this file's top comment ("FX-vs-UNIT ordering is a DIFFERENT
 * question") for the ordering reasoning -- in short, `depthWrite: false` on
 * FX's materials means the depth buffer no longer arbitrates FX-vs-FX blend
 * order (though `depthTest: true` on this tier still arbitrates genuine
 * FX-vs-unit and FX-vs-terrain occlusion), so this is the explicit
 * replacement for what used to be an accident of construction order.
 *
 * `FX_RENDER_ORDER_ABOVE` (the ABOVE-tier particle mesh, `above_units`-tagged
 * emitters) is one higher again, so it also wins any submission-order tie
 * against this tier and against tracers, on top of its own `depthTest:
 * false` already guaranteeing it is never hidden behind a unit -- see "The
 * `above_units` split (B3.14)", this file's top comment, for the full
 * reasoning.
 *
 * `FX_RENDER_ORDER_ADDITIVE`/`FX_RENDER_ORDER_ABOVE_ADDITIVE` are the
 * `hotCore` (`additive: true`) sibling of each tier, one band after its own
 * normal tier for a DIFFERENT reason than the above/below split -- normal
 * blending pinned to alpha 1 is an opaque overwrite, not a commutative sum,
 * so a hot core must draw AFTER its tier's own ordinary dust/smoke or a
 * later-submitted normal particle could paint over it. See
 * `createParticleMaterial`'s own doc comment for why this is not a GPU
 * additive blend mode, and `./render-order`'s 2.5/3.5 rows for the band
 * account.
 *
 * All four are re-exported from `./render-order`, the single source of
 * truth for every band this backend uses -- not declared here, so a future
 * band can never collide with `instances.ts`'s bands without both living
 * in, and being checked against, the same file. Exported (unlike before
 * this fix) so `fx.test.ts`'s cross-module invariant suite can assert the
 * relationship directly, rather than being unable to reach this value at
 * all.
 */
export { FX_RENDER_ORDER, FX_RENDER_ORDER_ADDITIVE, FX_RENDER_ORDER_ABOVE, FX_RENDER_ORDER_ABOVE_ADDITIVE };

/**
 * Where a `smoke_puff` particle's feather starts, as a fraction of its own
 * radius: full alpha inside this, smoothstepped to zero at the rim (see
 * `createParticleMaterial`'s own `aSoft` section). 0.15 rather than
 * something larger because the fall-off has to do the work across almost
 * the whole disc -- a puff that is flat out to 0.6 and only feathers the
 * last 40% still shows a visible edge where two of them overlap, which is
 * the artefact this exists to remove. The remaining hard core keeps a
 * SMALL puff (the 3-7 px `cigarette_smoke`/`vehicle_exhaust` sizes, only a
 * few pixels across on screen) from feathering itself out of existence.
 */
export const SOFT_PARTICLE_CORE = 0.15;

/** Plain-array quad geometry for the particle billboard every particle
 *  instance shares, in "per one screen pixel of radius" units -- an
 *  instance's own `radius` (from `ParticleSystem.forEachLive`) scales it via
 *  the instance matrix, so this is built once, not per particle per frame. */
export interface ParticleBillboardGeometry {
  /** xyz triples, three.js world space, per 1px of the eventual instance
   *  radius. Four vertices: bottom-left, bottom-right, top-right, top-left. */
  positions: Float32Array;
  /** Local (-1..1, -1..1) coordinate per vertex, same order as `positions`
   *  -- the circle cutout test in the fragment shader below reads this
   *  directly rather than deriving it from `uv`, since there is no texture
   *  here for a `uv` to address. */
  local: Float32Array;
  indices: Uint32Array;
}

/**
 * The camera-facing quad every particle instance shares, built on the exact
 * two axes `unitBillboardGeometry` (`instances.ts`) uses -- `right =
 * screenOffsetToWorld(1, 0)` for the horizontal axis, `WORLD_Y_PER_LIFT_PIXEL`
 * for the vertical -- because both are already calibrated so that 1 unit
 * along either axis, in this convention, reprojects to 1 equal screen pixel
 * (that calibration is what lets `unitBillboardGeometry` draw a SQUARE sprite
 * frame without distortion; a particle's circle needs the identical
 * property, or it would render as an ellipse). Centred on (0, 0, 0), same as
 * `unitBillboardGeometry`'s own `-half..+half` convention -- a particle's
 * own world position IS its centre, matching Pixi's `g.circle(cx, cy, r)`.
 */
export function particleBillboardGeometry(): ParticleBillboardGeometry {
  const right = screenOffsetToWorld(1, 0);
  const corner = (rightPx: number, upPx: number): [number, number, number] => [
    right.dx * rightPx,
    upPx * WORLD_Y_PER_LIFT_PIXEL,
    right.dy * rightPx,
  ];
  const bl = corner(-1, -1);
  const br = corner(1, -1);
  const tr = corner(1, 1);
  const tl = corner(-1, 1);
  return {
    positions: Float32Array.from([...bl, ...br, ...tr, ...tl]),
    local: Float32Array.from([-1, -1, 1, -1, 1, 1, -1, 1]),
    // Identical corner convention (bl, br, tr, tl) on the identical two axes
    // as unitBillboardGeometry -- the winding this camera needs was already
    // derived and tested there (instances.ts's own top comment, "The
    // unit-vs-tree tie"); centring the quad doesn't change which way it
    // faces, only where its own local origin sits.
    indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
  };
}

/** Per-instance GPU attribute arrays `writeParticleInstances` fills, sized
 *  (by the caller) to `PARTICLE_CAPACITY`. */
export interface ParticleInstanceBuffers {
  /** xyz triples, world space -- the translation each instance's
   *  `instanceMatrix` gets. */
  positions: Float32Array;
  /** rgb triples in 0..1, one per instance. */
  colors: Float32Array;
  /** One alpha per instance. */
  alphas: Float32Array;
  /** World-space uniform scale per instance -- `particleBillboardGeometry`'s
   *  quad is built in "per 1px of radius" units, so this IS the particle's
   *  own screen-pixel radius, applied as `Matrix4.makeScale`. */
  scales: Float32Array;
  /** 1 when the particle's authored `sprite` names a cloud rather than a
   *  solid (`isSoftParticleSprite`, `vfx/particles.ts`), 0 otherwise --
   *  `createParticleMaterial`'s own `aSoft`. A float array rather than a
   *  `Uint8Array` because it is uploaded straight into a
   *  `THREE.InstancedBufferAttribute` the shader reads as `float`. */
  softs: Float32Array;
  /** GH-1705 A1 review: a smoke puff's shape, 4 per instance (`puffShape`: rotation cos, sin, and the 2- and 3-lobe amplitudes);
   *  all 0 for every non-`smoke_puff` sprite, which leaves its fill exactly as before. `createParticleMaterial`'s `aShape`. */
  shapes: Float32Array;
}

/** One 32-bit integer hash step (a lowbias32 variant): `puffShape`'s source of per-particle variety, from the particle's seed. */
function hashU32(x: number): number {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}
const unit = (seed: number, k: number): number => hashU32((Math.imul(seed, 4) + k) >>> 0) / 4294967296;

/** The 2- and 3-lobe amplitude range of a smoke puff's edge (`puffShape`): each lobe pulls the edge in by up to this share. */
export const PUFF_LOBE_AMPLITUDE: readonly [number, number] = [0.08, 0.3];
/** A smoke puff's seeded alpha factor range: overlapping young puffs no longer sum into a clean disc (the core of "round"). */
export const PUFF_ALPHA_RANGE: readonly [number, number] = [0.7, 1.0];

/**
 * GH-1705 A1 review (the lead's "smoke shading should not be round", 28 Nov): a `smoke_puff`'s shape and alpha factor, from the
 * particle's SEED (`ParticleSystem`'s spawn serial: stable for its life, deterministic, never `Math.random` or a clock). The feather
 * was purely radial, so every puff was a perfect disc, and A1's AO weight (`fx-transmittance.ts`) shows the disc's outline on the
 * ground. Each puff now gets its own rotation and two lobe amplitudes (`softParticleOps` pulls its edge IN along 2- and 3-fold lobes,
 * so it never reaches past the disc cut), and an alpha factor in `PUFF_ALPHA_RANGE`. Computed here, on the CPU, so both backends read
 * the same numbers. Presentation only.
 */
export function puffShape(seed: number): { readonly c: number; readonly s: number; readonly amp2: number; readonly amp3: number; readonly alpha: number } {
  const phi = unit(seed, 0) * 2 * Math.PI;
  const [lo, hi] = PUFF_LOBE_AMPLITUDE;
  const [a0, a1] = PUFF_ALPHA_RANGE;
  return {
    c: Math.cos(phi),
    s: Math.sin(phi),
    amp2: lo + (hi - lo) * unit(seed, 1),
    amp3: lo + (hi - lo) * unit(seed, 2),
    alpha: a0 + (a1 - a0) * unit(seed, 3),
  };
}

/**
 * `hexToLinear(color)`, memoised. `forEachLive`'s own doc comment (`particles.ts`)
 * says the flat-argument callback shape exists so a three.js caller
 * "inherits no GC-pressure regression `draw()` never had" -- `writeParticleInstances`
 * calling `hexToLinear` fresh per particle per frame would be exactly that
 * regression reintroduced one call up: one destructured tuple plus (inside
 * `hexToLinear`, which itself calls `hexToUnit`) four `slice`/`parseInt`
 * substring allocations, for EVERY live particle, EVERY frame -- roughly 10k
 * allocations a frame at `PARTICLE_CAPACITY`. `color_over_life` and
 * `tracerColors` both draw from a tiny, effectively fixed palette (a handful
 * of `data/vfx/*.json` hex strings, two team tracer colours), so a
 * module-level cache keyed on the hex string itself is safe -- `hexToLinear`
 * is pure, and every distinct colour this module will ever see gets computed
 * once and reused for the life of the tab, not per
 * `ParticleSystem`/`ThreeRenderer` instance. Callers only ever READ the
 * returned tuple (destructure into scalars, copy into a typed array) --
 * never mutate it -- so sharing the same array reference across every hit is
 * safe. LINEAR, not sRGB-unit, for the same reason `vehicle-tracks.ts`'s own
 * `createTrackMaterial` gives: every value this cache feeds lands in an
 * instanced `aColor` attribute with no colour-space transform of its own, so
 * it has to already be linear before the composer's `OutputPass` encodes the
 * frame once on the way out.
 */
const hexToLinearCache = new Map<string, readonly [number, number, number]>();
function cachedHexToLinear(hex: string): readonly [number, number, number] {
  let rgb = hexToLinearCache.get(hex);
  if (!rgb) {
    rgb = hexToLinear(hex);
    hexToLinearCache.set(hex, rgb);
  }
  return rgb;
}

/**
 * Visits every live particle on ONE of `ParticleSystem`'s draw layers
 * (`layerIdx` -- see "The `above_units` split (B3.14)", this file's top
 * comment, for why callers now visit the two layers separately, into two
 * separate instance buffers, rather than merging both into one the way
 * B3.13 did) and writes GPU-facing attributes. Pure aside from the
 * `forEachLive` callback boundary -- no `THREE.*` touched, so this is
 * exercised directly in `fx.test.ts` with a real `ParticleSystem` (itself
 * Pixi-free) rather than needing a `WebGLRenderer`.
 *
 * `elevation`/`mapWidth`/`mapHeight` are `groundWorldY`'s own inputs
 * (`ground-height.ts`), threaded through unchanged so this function needs no
 * `Sim` of its own -- exactly the same boundary `frame-state.ts`'s
 * `entityFrame` already draws for units. See "Elevation lift, round 2
 * (B3.14)" for the `max(PARTICLE_LIFT_PX, radius)` formula's derivation.
 *
 * Returns the number of instances written, which the caller sets
 * `mesh.count` to -- the only "hide an instance" mechanism an
 * `InstancedMesh` has, exactly `writeUnitInstances`'s own contract.
 */
export function writeParticleInstances(
  particles: ParticleSystem,
  layerIdx: number,
  elevation: ElevationSource,
  mapWidth: number,
  mapHeight: number,
  out: ParticleInstanceBuffers
): number {
  const capacity = out.alphas.length;
  let count = 0;
  const visit = (x: number, y: number, color: string, alpha: number, radius: number, soft: boolean, seed: number, lift: number, centred: boolean): void => {
    if (count >= capacity) return;
    const [r, g, b] = cachedHexToLinear(color);
    // Standing on the ground a sprite needs its own radius under its middle. GH-3095: a `centred` one has its middle AT its height,
    // raised only as far as it must be to clear the ground.
    const stand = Math.max(PARTICLE_LIFT_PX, radius) * WORLD_Y_PER_LIFT_PIXEL;
    // GH-1820: `lift` is the particle's own height above the ground (0 for all but a measured barrel tip's muzzle particles).
    const ground = groundWorldY(elevation, mapWidth, mapHeight, x, y);
    const liftY = centred ? ground + Math.max(lift, stand) : ground + lift + stand;
    out.positions[count * 3] = x;
    out.positions[count * 3 + 1] = liftY;
    out.positions[count * 3 + 2] = y;
    out.colors[count * 3] = r;
    out.colors[count * 3 + 1] = g;
    out.colors[count * 3 + 2] = b;
    out.scales[count] = radius;
    out.softs[count] = soft ? 1 : 0;
    // GH-1705 A1 review: a smoke puff's seeded shape and alpha (`puffShape`); every other sprite keeps a zero shape and its alpha.
    if (soft) {
      const sh = puffShape(seed);
      out.alphas[count] = alpha * sh.alpha;
      out.shapes[count * 4] = sh.c;
      out.shapes[count * 4 + 1] = sh.s;
      out.shapes[count * 4 + 2] = sh.amp2;
      out.shapes[count * 4 + 3] = sh.amp3;
    } else {
      out.alphas[count] = alpha;
      out.shapes[count * 4] = 0;
      out.shapes[count * 4 + 1] = 0;
      out.shapes[count * 4 + 2] = 0;
      out.shapes[count * 4 + 3] = 0;
    }
    count++;
  };
  particles.forEachLive(layerIdx, visit);
  return count;
}

/**
 * World-space corners of one tracer's ribbon quad -- a thin rectangle from
 * the shooter's position to the target's, `TRACER_WIDTH_PX` wide in SCREEN
 * pixels regardless of the shot's own bearing.
 *
 * World X/Z here are `t.sx`/`t.sy`/`t.tx`/`t.ty` directly, unprojected --
 * `camera.ts`'s own documented convention, "game tile (x, y) is three.js
 * (x, elevation, y)". `isoX`/`isoY` (`project.ts`) are used ONLY to find the
 * shot's on-SCREEN direction, so the perpendicular offset -- computed in
 * screen space, then converted back to a world delta via
 * `screenOffsetToWorld` -- keeps the ribbon's width constant on screen no
 * matter which way the shot points, the same guarantee `stroke({width:
 * 1.5})` gives Pixi for free from a 2D API this backend does not have.
 *
 * `liftY` FIX (post-B3.14 review): `TRACER_LIFT_PX` (4) is smaller than a
 * SINGLE elevation level's own lift (`ELEV_STEP` is 10 lift-pixels), so a
 * flat `TRACER_LIFT_PX` sat at least 6px under a tracer's own ground on
 * every raised tile -- with `depthTest: true` on the tracer material, that
 * is not a misplaced tracer, it is an INVISIBLE one, the identical failure
 * mode particles had before the B3.14 ground-lift fix, just not caught by
 * that fix because tracers were left out of it on a "would kink the ribbon"
 * argument that does not survive scrutiny: with four vertices for two
 * endpoints, lifting each end by its OWN `groundWorldY` tilts the ribbon (a
 * planar quad can be tilted), it cannot kink it (kinking needs a THIRD
 * vertex along the ribbon's length, which this geometry never had). The fix
 * actually shipped is simpler than either: `liftY` is ONE scalar,
 * `max(groundWorldY(sx,sy), groundWorldY(tx,ty)) + TRACER_LIFT_PX *
 * WORLD_Y_PER_LIFT_PIXEL`, applied to all four vertices -- still flat, still
 * perfectly straight, but never sits under the higher of its own two ends'
 * ground.
 */
export function tracerQuadPositions(
  t: TracerModel,
  elevation: ElevationSource,
  mapWidth: number,
  mapHeight: number
): Float32Array {
  const dxScreen = isoX(t.tx, t.ty) - isoX(t.sx, t.sy);
  const dyScreen = isoY(t.tx, t.ty) - isoY(t.sx, t.sy);
  const len = Math.hypot(dxScreen, dyScreen);
  // A zero-length shot (source === target, e.g. a point-blank resolve with
  // no travel) has no defined bearing. Falling back to a fixed perpendicular
  // keeps the quad's area nonzero rather than collapsing it to an invisible
  // line; nobody can tell which way a 1.5px-wide, near-zero-length ribbon's
  // width axis points regardless.
  const nx = len > 0 ? -dyScreen / len : 1;
  const ny = len > 0 ? dxScreen / len : 0;
  const half = TRACER_WIDTH_PX / 2;
  const perp = screenOffsetToWorld(nx * half, ny * half);
  const groundY = Math.max(
    groundWorldY(elevation, mapWidth, mapHeight, t.sx, t.sy),
    groundWorldY(elevation, mapWidth, mapHeight, t.tx, t.ty)
  );
  const liftY = groundY + TRACER_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL;

  return Float32Array.from([
    t.sx - perp.dx, liftY, t.sy - perp.dy,
    t.sx + perp.dx, liftY, t.sy + perp.dy,
    t.tx + perp.dx, liftY, t.ty + perp.dy,
    t.tx - perp.dx, liftY, t.ty - perp.dy,
  ]);
}

/** Per-vertex GPU attribute arrays `writeTracerInstances` fills, sized (by
 *  the caller) to `TRACER_CAPACITY * 4` vertices -- four per tracer slot,
 *  not instanced (see `TracerBatch`'s own doc comment for why). */
export interface TracerInstanceBuffers {
  /** xyz triples, world space, `capacity * 4` long. */
  positions: Float32Array;
  /** rgb triples in 0..1, `capacity * 4` long -- all four vertices of one
   *  tracer share a colour, but this is per-vertex storage regardless,
   *  since the mesh is a single batched (not instanced) geometry. */
  colors: Float32Array;
  /** One alpha per vertex, `capacity * 4` long. */
  alphas: Float32Array;
}

/**
 * Which half of a `[own, hostile]` tracer/shell colour pair a shot from
 * `side` draws in, for the person looking (`viewer`, network design §5.1):
 * the hostile half for the other army, the own half otherwise. A civilian
 * (side 2) never fires, but if one did it would draw in the own half, exactly
 * as the old `tracerColors[side] ?? tracerColors[0]` read did.
 */
export function tracerColorIndex(side: number, viewer: number): 0 | 1 {
  return isHostileSide(side, viewer) ? 1 : 0;
}

/** True for a kind the profile table says flies straight (bolt, rifle, mg). */
function isDirectKind(kind: string): boolean {
  const p = (SHELL_PROFILES as Record<string, { indirect: boolean } | undefined>)[kind];
  return p !== undefined && !p.indirect;
}

/**
 * The palette colour (as hex) one round's streak is drawn in.
 *
 * GH-941: a DIRECT round -- a `bolt` (the autocannon shell and the tank round: the
 * Sarim AA gun truck's `zu23_twin` and the KDF Namer's `cannon_30` alike), a
 * `rifle` or an `mg` streak -- draws in the `[own, hostile]` pair's own half for
 * the viewer's side and in `hostileStreakColor` (the hostile TEAM colour, red)
 * for the other army, instead of the pair's hostile half. That half is
 * `vfx.ember`, which at these gains reads as a dim orange next to the own half's
 * lime and, for the lead, did not look like the same weapon. Same profile, same
 * width, same gain: only the hue differs. An ARCING round (`indirect`: mortar,
 * rocket, grenade) is untouched and keeps the pair's ember, per GH-149, and so
 * is a call with no `hostileStreakColor`.
 */
export function shellStreakHex(
  kind: string,
  side: number,
  viewer: number,
  tracerColors: readonly [string, string],
  hostileStreakColor?: string
): string {
  const idx = tracerColorIndex(side, viewer);
  if (idx === 1 && hostileStreakColor !== undefined && isDirectKind(kind)) return hostileStreakColor;
  return tracerColors[idx];
}

/**
 * Writes every live tracer's quad into a flat, batched buffer. Pure aside
 * from calling `tracerQuadPositions`/`tracerAlpha` (both pure themselves) --
 * no `THREE.*`. Returns the number of QUADS written (not vertices or
 * indices); the caller derives `drawRange` from it.
 *
 * `tracers` is spawn-ordered (oldest at index 0, newest last -- `Array.push`
 * spawn order, preserved by `stepTracers`'s own filter). When there are more
 * live tracers than `TRACER_CAPACITY`, this keeps the NEWEST ones and drops
 * the oldest, by starting the walk at `tracers.length - capacity` rather
 * than at 0: a `break` at capacity, ordered oldest-first, would silently
 * drop the shots that just happened -- the ones a player is actually
 * looking at -- while a handful of stale, nearly-faded-out tracers held the
 * buffer for the rest of their (short) lives. Dropping the oldest instead
 * means the tracer capacity, whatever it is set to, degrades toward "the
 * newest N stay visible" rather than "the game freezes which shots you can
 * see."
 */
export function writeTracerInstances(
  tracers: readonly TracerModel[],
  tracerColors: readonly [string, string],
  elevation: ElevationSource,
  mapWidth: number,
  mapHeight: number,
  out: TracerInstanceBuffers,
  viewer: number
): number {
  const capacity = out.alphas.length / 4;
  const start = Math.max(0, tracers.length - capacity);
  let count = 0;
  for (let i = start; i < tracers.length; i++) {
    const t = tracers[i];
    const quad = tracerQuadPositions(t, elevation, mapWidth, mapHeight);
    const alpha = tracerAlpha(t);
    const [r, g, b] = cachedHexToLinear(tracerColors[tracerColorIndex(t.side, viewer)]);
    out.positions.set(quad, count * 12);
    for (let v = 0; v < 4; v++) {
      const ci = count * 12 + v * 3;
      out.colors[ci] = r;
      out.colors[ci + 1] = g;
      out.colors[ci + 2] = b;
      out.alphas[count * 4 + v] = alpha;
    }
    count++;
  }
  return count;
}

/** Index buffer for `capacity` batched tracer quads: two triangles per quad,
 *  `(4i, 4i+1, 4i+2)` and `(4i, 4i+2, 4i+3)` -- the same `[0,1,2,0,2,3]`
 *  pattern `particleBillboardGeometry`/`unitBillboardGeometry` use, just
 *  repeated at every quad's own vertex base. Built once at construction, not
 *  touched again -- only the positions/colors/alphas and the draw range
 *  change per frame. Plain `Uint32Array` arithmetic, no `THREE.*`. */
export function tracerIndexBuffer(capacity: number): Uint32Array {
  const indices = new Uint32Array(capacity * 6);
  for (let i = 0; i < capacity; i++) {
    const base = i * 4;
    const o = i * 6;
    indices[o] = base;
    indices[o + 1] = base + 1;
    indices[o + 2] = base + 2;
    indices[o + 3] = base;
    indices[o + 4] = base + 2;
    indices[o + 5] = base + 3;
  }
  return indices;
}

/**
 * GH-145: one segment of an indirect round's streak, as four world-space
 * corners in `tracerQuadPositions`'s own vertex order -- a0 (0,1,2), a1
 * (3,4,5), b1 (6,7,8), b0 (9,10,11), where `a` is the segment's tail (`uA`)
 * and `b` its head (`uB`).
 *
 * Everything here is a tracer ribbon with ONE difference, and every property
 * worth knowing follows from it: **the two ends sit at different heights.**
 *
 *  - **World Y is real, not a lift.** Each end's Y is the ground line
 *    between the shot's own LAUNCH and IMPACT tiles, linearly interpolated
 *    at that end's `u`, plus `SHELL_LIFT_PX`, plus the parabola's own height
 *    at that `u`. It deliberately does NOT sample the ground under the arc
 *    the way `tracerQuadPositions` samples its two endpoints: a bomb does
 *    not bulge upward crossing a ridge. With a genuine height and
 *    `depthTest: true`, terrain occlusion is the depth buffer's job -- a
 *    round passing over a 3-level ridge clears it because it is actually
 *    above it, and one arcing INTO a hillside is hidden by that hillside,
 *    both for free and both correct.
 *  - **The perpendicular is taken in SCREEN space including height.**
 *    `worldToScreen`'s own convention is that a lifted point's screen Y is
 *    `isoY(x, y) - liftPx`, so a climbing segment's on-screen direction is
 *    not its ground bearing. Taking the perpendicular against the ground
 *    bearing alone would make the ribbon narrow as the arc steepens, worst
 *    exactly at launch and impact where a mortar is steepest. The offset
 *    itself is still a pure ground-plane delta (`screenOffsetToWorld`) with
 *    no Y component, so both vertices at one end keep that end's single Y --
 *    the quad tilts, and, having only two distinct Y values across four
 *    vertices, still cannot kink.
 *  - **Each end carries its own width**, so a caller can taper the streak
 *    across segments (`SHELL_TAIL_WIDTH_RATIO`) without the notches a
 *    per-segment constant width would leave at every join.
 */
export function shellSegmentQuad(
  s: ShellModel,
  uA: number,
  uB: number,
  elevation: ElevationSource,
  mapWidth: number,
  mapHeight: number,
  widthAPx: number = SHELL_WIDTH_PX,
  widthBPx: number = SHELL_WIDTH_PX
): Float32Array {
  const launchGround = groundWorldY(elevation, mapWidth, mapHeight, s.sx, s.sy);
  const impactGround = groundWorldY(elevation, mapWidth, mapHeight, s.tx, s.ty);
  const a = shellPointAt(s, uA);
  const b = shellPointAt(s, uB);
  const worldYAt = (u: number, liftPx: number): number => {
    const p = u < 0 ? 0 : u > 1 ? 1 : u;
    return launchGround + (impactGround - launchGround) * p + (SHELL_LIFT_PX + liftPx) * WORLD_Y_PER_LIFT_PIXEL;
  };
  const aY = worldYAt(uA, a.liftPx);
  const bY = worldYAt(uB, b.liftPx);
  return liftedSegmentQuad(a.x, a.y, aY, b.x, b.y, bY, widthAPx, widthBPx);
}

/**
 * GH-250 T5: the segment maths `shellSegmentQuad` above always did, pulled
 * out to six plain endpoint numbers and two widths so `MissileFx` (T5's other
 * half, `./missile-fx.ts`) can draw its own body streak without going through
 * a `ShellModel`/`shellPointAt` it does not have -- a missile's flight lives
 * in `MissileModel`/`missilePointAt` (Task 2), a parallel but distinct model.
 * `shellSegmentQuad` is now a thin caller: it derives `a`, `b`, `aY` and `bY`
 * exactly as it always did (unchanged, so every existing caller and every
 * pre-existing `fx.test.ts` assertion stays byte-identical), then hands the
 * six numbers here. See this file's own equality test in `fx.test.ts`
 * ("liftedSegmentQuad is the one segment maths") for the falsification that
 * guards the split.
 */
export function liftedSegmentQuad(
  ax: number,
  ay: number,
  aY: number,
  bx: number,
  by: number,
  bY: number,
  widthAPx: number,
  widthBPx: number
): Float32Array {
  const out = new Float32Array(12);
  liftedSegmentQuadInto(out, 0, ax, ay, aY, bx, by, bY, widthAPx, widthBPx);
  return out;
}

/**
 * `liftedSegmentQuad`, written into `out` at `offset` (12 floats) instead of
 * a fresh array -- the per-frame form `MissileFx` draws its body streak
 * through (final fix wave), since the returning form built an array literal
 * plus a `Float32Array.from` per missile per frame. The ONE copy of the
 * segment maths: `liftedSegmentQuad` is a thin caller, and so every shell
 * streak goes through here too, byte-identical (`fx.test.ts` pins it
 * against the old `screenOffsetToWorld` formula). `screenOffsetToWorld` is
 * inlined for the same reason -- it returns an object -- with its own
 * expressions, in its own order.
 */
export function liftedSegmentQuadInto(
  out: Float32Array,
  offset: number,
  ax: number,
  ay: number,
  aY: number,
  bx: number,
  by: number,
  bY: number,
  widthAPx: number,
  widthBPx: number
): void {
  // On-screen direction of the segment, height included -- see
  // `shellSegmentQuad`'s own doc comment for why the ground bearing alone is
  // wrong.
  const dxScreen = isoX(bx, by) - isoX(ax, ay);
  const dyScreen = isoY(bx, by) - bY / WORLD_Y_PER_LIFT_PIXEL - (isoY(ax, ay) - aY / WORLD_Y_PER_LIFT_PIXEL);
  const len = Math.hypot(dxScreen, dyScreen);
  // A zero-length segment has no bearing -- the same fixed fallback
  // `tracerQuadPositions` uses, for the same reason.
  const nx = len > 0 ? -dyScreen / len : 1;
  const ny = len > 0 ? dxScreen / len : 0;
  // `screenOffsetToWorld(sx, sy)` = { dx: sx / TILE_W + sy / TILE_H, dy: sy / TILE_H - sx / TILE_W }.
  const sxA = (nx * widthAPx) / 2;
  const syA = (ny * widthAPx) / 2;
  const sxB = (nx * widthBPx) / 2;
  const syB = (ny * widthBPx) / 2;
  const pAdx = sxA / TILE_W + syA / TILE_H;
  const pAdy = syA / TILE_H - sxA / TILE_W;
  const pBdx = sxB / TILE_W + syB / TILE_H;
  const pBdy = syB / TILE_H - sxB / TILE_W;

  const o = offset;
  out[o] = ax - pAdx;
  out[o + 1] = aY;
  out[o + 2] = ay - pAdy;
  out[o + 3] = ax + pAdx;
  out[o + 4] = aY;
  out[o + 5] = ay + pAdy;
  out[o + 6] = bx + pBdx;
  out[o + 7] = bY;
  out[o + 8] = by + pBdy;
  out[o + 9] = bx - pBdx;
  out[o + 10] = bY;
  out[o + 11] = by - pBdy;
}

/**
 * Writes every live shell's streak into the same flat, batched buffer shape
 * tracers use (`TracerInstanceBuffers`), `SHELL_TRAIL_SEGMENTS` quads per
 * shell. Returns the number of QUADS written; the caller derives
 * `drawRange` from it.
 *
 * Colour comes from the SAME per-side `tracerColors` pair a tracer is drawn
 * with, not a new palette entry: indirect fire from your own side should
 * read as your own side's fire, and adding a second colour key for it would
 * be a palette decision this feature does not need to make.
 *
 * Alpha and width both ramp from the tail to the round -- `SHELL_TAIL_ALPHA`
 * and `SHELL_TAIL_WIDTH_RATIO` to 1 -- across the whole streak, not per
 * segment, so the joins are continuous.
 *
 * Overflow evicts the OLDEST shells, exactly as `writeTracerInstances` does
 * and for the identical reason: the rounds a player is watching are the ones
 * still in the air, and truncating from the front would hold the buffer for
 * shells about to land while dropping the ones just fired.
 */
export function writeShellInstances(
  shells: readonly ShellModel[],
  tracerColors: readonly [string, string],
  elevation: ElevationSource,
  mapWidth: number,
  mapHeight: number,
  out: TracerInstanceBuffers,
  viewer: number,
  hostileStreakColor?: string
): number {
  const quadCapacity = out.alphas.length / 4;
  const shellCapacity = Math.floor(quadCapacity / SHELL_TRAIL_SEGMENTS);
  const start = Math.max(0, shells.length - shellCapacity);
  let count = 0;
  for (let i = start; i < shells.length; i++) {
    const s = shells[i];
    // A burst's later streaks wait with a negative `t` (`spawnBurst`).
    if (!shellLaunched(s)) continue;
    // N1b task 13: a versus arc from an unseen shooter waits for its apex.
    if (shellHidden(s)) continue;
    const { tail, head } = shellTrailSpan(s);
    // GH-149: per KIND, not one constant -- a `bolt` is a thinner streak than
    // a mortar bomb. `SHELL_WIDTH_PX` remains the arcing kinds' own value.
    const widthPx = SHELL_PROFILES[s.kind].widthPx;
    const hex = shellStreakHex(s.kind, s.side, viewer, tracerColors, hostileStreakColor);
    let [r0, g0, b0] = cachedHexToLinear(hex);
    if (hex !== tracerColors[tracerColorIndex(s.side, viewer)]) {
      // GH-941: a recoloured (red) streak is lifted to the own tracer's luminance,
      // or it sits under the bloom threshold and loses the glow. See `hostileStreakGain`.
      const [or, og, ob] = cachedHexToLinear(tracerColors[0]);
      const k = hostileStreakGain(linearLuminance(or, og, ob), linearLuminance(r0, g0, b0));
      r0 *= k;
      g0 *= k;
      b0 *= k;
    }
    // A rifle or mg streak glows less than a tank round (HDR_GAINS.streakKind).
    const kindGain = streakKindGain(s.kind);
    const r = r0 * kindGain, g = g0 * kindGain, b = b0 * kindGain;
    // The head segment may carry a glint (the grenade's: a dark round with a
    // small bright point at its nose). Same palette colour, its own gain.
    const headGain = streakHeadGain(s.kind);
    const hr = r0 * headGain, hg = g0 * headGain, hb = b0 * headGain;
    for (let seg = 0; seg < SHELL_TRAIL_SEGMENTS; seg++) {
      const isHead = seg === SHELL_TRAIL_SEGMENTS - 1;
      const fA = seg / SHELL_TRAIL_SEGMENTS;
      const fB = (seg + 1) / SHELL_TRAIL_SEGMENTS;
      const alphaA = SHELL_TAIL_ALPHA + (1 - SHELL_TAIL_ALPHA) * fA;
      const alphaB = SHELL_TAIL_ALPHA + (1 - SHELL_TAIL_ALPHA) * fB;
      const quad = shellSegmentQuad(
        s,
        tail + (head - tail) * fA,
        tail + (head - tail) * fB,
        elevation,
        mapWidth,
        mapHeight,
        widthPx * (SHELL_TAIL_WIDTH_RATIO + (1 - SHELL_TAIL_WIDTH_RATIO) * fA),
        widthPx * (SHELL_TAIL_WIDTH_RATIO + (1 - SHELL_TAIL_WIDTH_RATIO) * fB)
      );
      out.positions.set(quad, count * 12);
      for (let v = 0; v < 4; v++) {
        const ci = count * 12 + v * 3;
        out.colors[ci] = isHead ? hr : r;
        out.colors[ci + 1] = isHead ? hg : g;
        out.colors[ci + 2] = isHead ? hb : b;
      }
      // Vertex order a0, a1, b1, b0: the first two are the tail end.
      out.alphas[count * 4] = alphaA;
      out.alphas[count * 4 + 1] = alphaA;
      out.alphas[count * 4 + 2] = alphaB;
      out.alphas[count * 4 + 3] = alphaB;
      count++;
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// GPU-facing: everything below touches THREE.* GPU-side construction
// (BufferGeometry, InstancedMesh, ShaderMaterial). Not exercised by
// fx.test.ts for the same reason instances.ts's own GPU half is not --
// three.js accepts these buffers under `environment: 'node'` (no
// WebGLRenderer needed merely to construct them, `instances.test.ts`'s own
// "render-order tie-break" suite already relies on this), but *using* them
// end to end needs a real WebGLRenderer. Covered by the browser verification
// in the B3.13 report instead.
// ---------------------------------------------------------------------------

/**
 * GH-943 WebGPU P3 (T11): the particle fragment's coverage maths, written ONCE against `Ops<T>`. The legacy GLSL below keeps its own
 * text (pinned to `SOFT_PARTICLE_CORE` by its template); the node twin (`fx.node.ts`) is handed this function as a value.
 *
 *   `r2    = |local|^2`                                   the fragment is DISCARDED where `r2 > 1` (the hard circle cutout)
 *   `alpha = base * mix(1, 1 - smoothstep(CORE, 1, |local|), soft)`    `base` is the instance alpha, or 1 for a `hotCore` sibling
 *
 * `soft` 0 makes the mix exactly 1, so a spark, a shard or a ring keeps its hard fill.
 */
export function softParticleOps<T>(
  o: Ops<T>,
  i: {
    readonly localX: T;
    readonly localY: T;
    readonly alpha: T;
    readonly soft: T;
    /** GH-1705 A1 review: the puff's shape (`puffShape`): rotation cos, sin, and the 2- and 3-lobe amplitudes; 0s for a hard sprite. */
    readonly shapeC: T;
    readonly shapeS: T;
    readonly amp2: T;
    readonly amp3: T;
  },
  hotCore: boolean
): { readonly r2: T; readonly alpha: T } {
  const r2 = o.add(o.mul(i.localX, i.localX), o.mul(i.localY, i.localY));
  const d = o.length2(i.localX, i.localY);
  // GH-1705 A1 review: the edge pulled IN along seeded 2- and 3-fold lobes, so a puff is an irregular blob, not a disc. With the
  // puff's local coords rotated by its seed (u, v), cos 2t = (u^2 - v^2) / r^2 and cos 3t = u (4u^2 - 3r^2) / r^3; the feather reads
  // the distance scaled by 1 + amp2 (1 + cos 2t) / 2 + amp3 (1 + cos 3t) / 2 >= 1, so it never reaches past the disc cut. A hard
  // sprite's amplitudes are 0: the scale is exactly 1 and its fill is unchanged.
  const u = o.add(o.mul(i.localX, i.shapeC), o.mul(i.localY, i.shapeS));
  const v = o.sub(o.mul(i.localY, i.shapeC), o.mul(i.localX, i.shapeS));
  const eps = o.lit(1e-6);
  const cos2 = o.div(o.sub(o.mul(u, u), o.mul(v, v)), o.add(r2, eps));
  const cos3 = o.div(o.mul(u, o.sub(o.mul(o.lit(4), o.mul(u, u)), o.mul(o.lit(3), r2))), o.add(o.mul(r2, d), eps));
  const half = o.lit(0.5);
  const lobes = o.add(o.mul(i.amp2, o.mul(half, o.add(o.lit(1), cos2))), o.mul(i.amp3, o.mul(half, o.add(o.lit(1), cos3))));
  const dShaped = o.mul(d, o.add(o.lit(1), lobes));
  const feather = o.sub(o.lit(1), o.smoothstep(o.lit(SOFT_PARTICLE_CORE), o.lit(1), dShaped));
  const base = hotCore ? o.lit(1) : i.alpha;
  return { r2, alpha: o.mul(base, o.mix(o.lit(1), feather, i.soft)) };
}

/**
 * One draw call's worth of particles, on ONE of Pixi's former layers --
 * `ParticleInstancer` now builds one of these per tier (below/above), see
 * this file's top comment ("The `above_units` split (B3.14)") for why the
 * two-layer distinction is back, on the `depthTest` axis this parameter
 * controls.
 *
 * `depthWrite: false` unconditionally, NOT the `true` `units/instances.ts`
 * uses -- see this file's top comment, "FX-vs-UNIT ordering is a DIFFERENT
 * question", for the full reasoning. In short: particles are inherently
 * translucent (`alpha_over_life` fades by design; `catastrophic_kill.json`
 * overlaps 18-26 discs meant to read as one dense burst), and `depthWrite:
 * true` would depth-reject the far side of every overlap instead of letting
 * it blend.
 *
 * `depthTest` is the caller's choice: `true` for the below-tier (matches
 * `units/instances.ts`'s own building/ridge occlusion result -- terrain and
 * units are opaque and write real depth regardless of what FX does with its
 * own), `false` for the above-tier (an unconditional pass, matching Pixi's
 * own `fxAboveG`, which has no depth reasoning to opt out of because Pixi
 * has no depth buffer at all -- see the `above_units` section for the full
 * account).
 *
 * No alpha-threshold discard is needed here the way `instances.ts`'s
 * `ALPHA_PADDING_DISCARD` is for units: that constant exists purely to stop
 * a near-zero-alpha fragment from committing occluding depth, and with
 * `depthWrite: false` a particle commits no depth at all, so there is
 * nothing for a faint fragment to pollute.
 *
 * ## `hotCore` (`ParticleSpec.additive`): the dead-schema-field fix, and why
 * it is NOT GPU additive blending
 *
 * ## `aSoft`: `smoke_puff` is feathered, every other sprite is not
 *
 * The hard circle above is right for a spark, a shard, a ring or a
 * `soft_dot` and it is WRONG for smoke, which is the failure the collapse
 * screenshot caught: `structure_collapse.json`'s dust layer spawns 16-24
 * `smoke_puff` discs at ONE point and grows each to `size_over_life` 2.6 of
 * a 10-20 px base. Measured live on `beit_sahwan_outskirts` at zoom 1.6
 * (`.superpowers/queue/smoke-animation-report.md`), that is 31 live discs
 * of 18-37 px radius at ~0.6 alpha rising to 8 discs of 34-71 px, all
 * concentric -- and a stack of concentric flat-filled circles does not read
 * as 24 puffs, it reads as TWO discs with a lighter rim, because every
 * overlap interior is uniform and only the outermost few radii differ. On
 * the above-tier material (`depthTest: false`, Pixi-`fxAboveG`-faithful)
 * they paint straight over the face of the building that just collapsed,
 * which is what made them read as decals stuck to the wall rather than
 * smoke in front of it.
 *
 * Shrinking them was rejected: the discs are the right SIZE for a
 * building collapse (a four-storey house throws a dust cloud several tiles
 * across) and the wrong SHAPE. `1.0 - smoothstep(SOFT_PARTICLE_CORE, 1.0,
 * d)` gives each puff a dense core and a transparent rim, so the union of
 * many overlapping puffs has a soft, varying interior and no rim at all --
 * which is what a dust cloud is. `mix(1.0, feather, vSoft)` keeps every
 * non-`smoke_puff` sprite bit-identical to before rather than softening the
 * whole particle system; `vSoft` comes from the `sprite` string every
 * emitter already authors, so no `data/vfx/*.json` changed to opt in and
 * none can opt in by accident.
 *
 * ## `hotCore` (`ParticleSpec.additive`): the dead-schema-field fix, and why
 * it is NOT GPU additive blending
 *
 * `ParticleSpec.additive` has validated and typechecked since the emitter
 * schema's own first draft, and until this fix nothing read it -- every
 * particle composited with three.js's default `NormalBlending` regardless
 * of what the JSON said, so `vfx.white_hot` (`#FFF6D0`) painted exactly the
 * pale cream blob it is, alpha-diluted against the ring/smoke/terrain
 * around it, never the blown-out incandescent core the reference photos the
 * project lead supplied show.
 *
 * The first draft of this fix (kept in history, not here) used
 * `THREE.AdditiveBlending` (`ONE, ONE`) -- the obvious reading of "additive"
 * -- and it was REJECTED after review, not merely reconsidered:
 *
 *  - **This backend's palette guarantee is per-material, enforced by
 *    construction.** The toon-ramp era's `toonRampMaterial` (retired by
 *    Task 7, `palette-material.ts`) could only emit a colour it read out of
 *    `uRamp` -- its own doc comment said: "A shaded fragment cannot emit an
 *    off-palette colour because the only values it can write are the ones
 *    read out of the ramp." This material has no ramp (it writes a literal
 *    resolved palette hex straight to `gl_FragColor`), but the SAME
 *    property -- every fragment this material ever writes is one of the
 *    65 -- held for it too (before the HDR gain, D9), by a different
 *    mechanism (a hardcoded, already-palette-resolved `vColor`), until
 *    `AdditiveBlending` broke it: the GPU blend stage runs AFTER the
 *    fragment shader, summing whatever the shader wrote with whatever is
 *    already in the framebuffer, and that sum is arithmetic on RGB channels
 *    with no palette awareness at all. Two `vfx.white_hot` (`#FFF6D0`)
 *    fragments overlapping at partial alpha sum to something between
 *    `#FFF6D0` and white that is neither -- off-palette, silently, every
 *    frame it happens.
 *  - **Clamping to white does not save it.** `#FFFFFF` was checked against
 *    `data/palette.json` directly (`grep -n "FFFFFF" data/palette.json`) --
 *    zero hits. The palette has no white entry, so even the one case where
 *    additive summation saturates cleanly (enough full-alpha overlap to hit
 *    the byte ceiling) lands on a colour the palette does not name either.
 *    There is no accidental save here.
 *  - **The `vfx` band being "RUNTIME ONLY... rejected by CI if found in
 *    STATIC ART" is licence for saturated colour CHOICE, not for
 *    arithmetic that exceeds the palette.** `data/palette.json`'s own text
 *    for that band: "reserved so explosions and tracers pop against
 *    desaturated terrain" -- about which 65 colours exist to choose from,
 *    not about permission to synthesise a 66th at the blend stage. Ordinary
 *    alpha compositing already produces continuously-varying, technically
 *    off-palette output pixels wherever two different palette colours
 *    overlap at partial alpha (every particle system in this file has
 *    always done this, unremarked, because no CI path screenshots a live
 *    frame and checks it) -- but that is `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`
 *    interpolating BETWEEN two already-on-palette colours (before the HDR
 *    gain), bounded within their span. Additive is `ONE, ONE`, unbounded,
 *    and can produce a result brighter than either input -- a qualitatively
 *    different kind of off-palette, not the same accepted-by-precedent one.
 *
 * The fix actually shipped keeps `NormalBlending` for every tier and
 * instead makes the `hotCore` fragment shader IGNORE its own alpha
 * attribute and always write 1.0: `gl_FragColor = vec4(vColor, 1.0)`. With
 * alpha pinned to 1, `SRC_ALPHA, ONE_MINUS_SRC_ALPHA` degenerates to `dst =
 * src` -- a flat, opaque overwrite of whatever pixel is beneath it with
 * the resolved `color_over_life` palette entry for that particle's current
 * age times `HDR_GAINS.sparks` (`./hdr-gains.ts`), no interpolation, no
 * summation. The authored colour is a palette key; its brightness may exceed
 * 1 as an HDR gain (Phase 0 retired the per-pixel palette rule; PM ruling
 * D9, reversible), and that is what crosses the bloom threshold. The
 * missile core glow draws through this same material, so it takes the same
 * gain.
 *
 * This is a real, load-bearing behaviour change from what `additive: true`
 * suggests by name: it no longer sums brightness at all, so a cluster of
 * overlapping `vfx.white_hot` particles reads as a solid patch of
 * `#FFF6D0`, not a blown-out white beyond it -- `#FFF6D0` IS already close
 * to white (246, 208 of 255 on the two cooler channels) and, drawn fully
 * opaque rather than alpha-diluted toward the dust/smoke around it, reads
 * meaningfully brighter than the pre-fix pale blob, but it has a real
 * ceiling the gain now lifts: before it, no arrangement of `hotCore`
 * particles could look brighter than `vfx.white_hot` itself.
 * `data/vfx/fire_apfsds.json`'s own redesign (multiple concentric
 * `hotCore` layers -- a tight `vfx.white_hot` root, a wider
 * `vfx.white_hot`-to-`vfx.fire` flare, a `vfx.fire`-to-`vfx.ember` outer
 * edge) leans on SPATIAL layering of the three reserved `vfx` ramp steps to
 * build the reference's white-to-orange-to-red-orange grade, rather than on
 * summation this fix deliberately does not provide -- see that file's own
 * comments for the full account.
 *
 * `additive: true` is kept as the schema field's name (renaming it would
 * touch every shipped emitter and the schema's own vocabulary for no
 * behavioural gain) but is renamed to `hotCore` at this function's own
 * boundary and below, so nothing in this module's code claims a summing
 * blend mode it does not have. `ParticleInstancer`'s `additive` CONSTRUCTOR
 * parameter is left as `additive` for now (it reads `ParticleSpec.additive`
 * one call site up in `ThreeRenderer.ts`, and renaming across that seam too
 * is out of scope for this fix) but is documented there with the same
 * correction.
 */
export function createParticleMaterial(depthTest: boolean, hotCore: boolean): THREE.ShaderMaterial {
  return writeTransmittance(new THREE.ShaderMaterial({
    // GH-943 P3 (T1): the legacy name the node twin table and the census key it by (`material-names.ts`); no program moves.
    name: hotCore ? 'rl-fx-particle-hot' : 'rl-fx-particle',
    vertexShader: /* glsl */ `
      attribute vec2 aLocal;
      attribute vec3 aColor;
      attribute float aAlpha;
      attribute float aSoft;
      attribute vec4 aShape;
      varying vec2 vLocal;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vSoft;
      varying vec4 vShape;
      void main() {
        vLocal = aLocal;
        vColor = aColor;
        vAlpha = aAlpha;
        vSoft = aSoft;
        vShape = aShape;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vLocal;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vSoft;
      varying vec4 vShape;
      void main() {
        // Hard-edged circle cutout -- matches Pixi's g.circle().fill(),
        // itself a flat fill with no soft falloff, rather than inventing
        // a smoother look Pixi's own particles do not have. Nothing else is
        // discarded: alpha, however faint, still blends (see this
        // function's own doc comment for why that is now safe).
        if (dot(vLocal, vLocal) > 1.0) discard;
        // SMOKE ONLY (aSoft, from the layer's authored sprite --
        // isSoftParticleSprite): feather the disc instead of filling it
        // flat. Every other sprite keeps the hard fill above, unchanged and
        // bit-identical -- mix(1.0, feather, vSoft) is exactly 1.0 when
        // vSoft is 0, so a spark, a shard or a ring is not touched by this
        // at all. See this function's own doc comment for the measured
        // failure that made a shape fix necessary.
        float d = length(vLocal);
        // GH-1705 A1 review: the seeded lobes, exactly as \`softParticleOps\` (a hard sprite's vShape is 0: the scale is 1).
        float r2 = dot(vLocal, vLocal);
        float pu = vLocal.x * vShape.x + vLocal.y * vShape.y;
        float pv = vLocal.y * vShape.x - vLocal.x * vShape.y;
        float cos2 = (pu * pu - pv * pv) / (r2 + 1e-6);
        float cos3 = pu * (4.0 * pu * pu - 3.0 * r2) / (r2 * d + 1e-6);
        float dShaped = d * (1.0 + vShape.z * 0.5 * (1.0 + cos2) + vShape.w * 0.5 * (1.0 + cos3));
        float feather = 1.0 - smoothstep(${SOFT_PARTICLE_CORE.toFixed(2)}, 1.0, dShaped);
        float a = ${hotCore ? '1.0' : 'vAlpha'} * mix(1.0, feather, vSoft);
        // hotCore: alpha pinned to 1.0 (an opaque overwrite; see this
        // function's doc comment) and colour times the sparks gain. No shipped
        // emitter marks a smoke_puff layer additive, so the mix above
        // is a no-op on that material in practice; it is written anyway
        // rather than compiled out, so a future emitter that does both gets
        // a soft hot core rather than a silently square one.
        gl_FragColor = vec4(vColor * ${hotCore ? HDR_GAINS.sparks.toFixed(2) : '1.0'}, a);
      }
    `,
    transparent: true,
    depthTest,
    depthWrite: false,
    side: THREE.FrontSide,
    // NormalBlending's colour factors, always -- see this function's own doc
    // comment for why AdditiveBlending was tried and rejected. hotCore's
    // opacity guarantee comes from the fragment shader above pinning alpha to
    // 1, not from a different GPU blend equation. GH-1705 A1: the alpha
    // factors write transmittance (`writeTransmittance`), so a hot core
    // (alpha 1) takes no AO and a smoke puff takes it in proportion.
  }), 'translucent');
}

/**
 * GH-1227 slice 4: a soft particle's drawn size, in world units (the camera is orthographic, so a view-plane length), per unit of the
 * instance scale. The scale is the particle's radius in screen pixels and the quad's corners sit at +-1 along the screen-right ground
 * vector, whose length is `|screenOffsetToWorld(1, 0)|` (`sqrt2 / TILE_W`): the drawn diameter is twice that, per unit of scale.
 * `rlSoftFade` wants a WORLD length (its `gap` is in world units), so passing the radius in pixels would make the band 3 to 25 world
 * units wide and the dust nearly invisible.
 */
export const PARTICLE_QUAD_EDGE_PER_SCALE = 2 * Math.hypot(screenOffsetToWorld(1, 0).dx, screenOffsetToWorld(1, 0).dy);

/** The anchors `softParticleShaders` splices at; each must occur exactly once in `createParticleMaterial`'s text for the soft tier. */
const SOFT_PARTICLE_ANCHORS = Object.freeze({
  main: '\n      void main() {',
  vertOut: '        vSoft = aSoft;\n',
  fragOut: '        gl_FragColor = vec4(vColor * 1.0, a);',
});

function spliceOnce(src: string, anchor: string, replacement: string, where: string): string {
  const at = src.indexOf(anchor);
  if (at < 0 || src.indexOf(anchor, at + 1) >= 0) throw new Error(`particle soft depth: the ${where} anchor must occur exactly once`);
  return src.slice(0, at) + replacement + src.slice(at + anchor.length);
}

/**
 * GH-1227 slice 4: the normal-blended, depth-tested particle material's two shaders with the soft-particle depth fade spliced in
 * (`../soft-depth.ts`, the SAME fade the flipbook smoke pass uses, against the same snapshot). The drawn world size arrives as the
 * `aSize` instance attribute and leaves the vertex stage as `vSoftSize`; the fragment multiplies its ALPHA by `rlSoftFade` and nothing
 * else (the colour expression is untouched, which is the palette guarantee). Built only by `ParticleInstancer.setSoftDepth`, so with
 * soft particles off the material carries the shipped text byte for byte. The hot-core text does not match the fragment anchor and
 * is refused: its alpha is pinned to 1 on purpose.
 */
export function softParticleShaders(vert: string, frag: string, fadeGlsl: string): { vertexShader: string; fragmentShader: string } {
  let v = spliceOnce(vert, SOFT_PARTICLE_ANCHORS.main, `\n      attribute float aSize;\n      varying float vSoftSize;${SOFT_PARTICLE_ANCHORS.main}`, 'vertex main');
  v = spliceOnce(v, SOFT_PARTICLE_ANCHORS.vertOut, `${SOFT_PARTICLE_ANCHORS.vertOut}        vSoftSize = aSize;\n`, 'vertex output');
  let f = spliceOnce(frag, SOFT_PARTICLE_ANCHORS.main, `\n      varying float vSoftSize;${fadeGlsl}${SOFT_PARTICLE_ANCHORS.main}`, 'fragment main');
  f = spliceOnce(
    f,
    SOFT_PARTICLE_ANCHORS.fragOut,
    '        float soft = rlSoftFade(texture2D(uSoftDepth, gl_FragCoord.xy * uSoftInvSize).x, gl_FragCoord.z, uSoftSpan, vSoftSize);\n' +
      '        gl_FragColor = vec4(vColor * 1.0, a * soft);',
    'fragment output'
  );
  return { vertexShader: v, fragmentShader: f };
}

/**
 * Every live particle on ONE tier (`layerIdx`), one `THREE.InstancedMesh`,
 * one draw call -- the same shape `UnitInstancer` gives units, sized to
 * `PARTICLE_CAPACITY` (not a fraction of it) so a live particle can never
 * outrun what this instancer can draw REGARDLESS of which tier ends up
 * holding it -- both tiers draw from the same underlying `ParticleSystem`
 * pool, and a particle's `layerIdx` is fixed at spawn, so in the worst case
 * every live particle could land on ONE tier at once (today, 11 of 12
 * shipped emitters are `above_units`, so this is not merely a theoretical
 * worst case).
 *
 * `ThreeRenderer` constructs two of these -- one per tier -- rather than
 * this class branching on `layerIdx` internally, so each tier's `depthTest`
 * material flag and `renderOrder` are fixed at construction, matching how
 * `UnitInstancer` is one instance per unit type rather than one instance
 * juggling several.
 */
export class ParticleInstancer {
  readonly mesh: THREE.InstancedMesh;
  private readonly layerIdx: number;
  private readonly colorAttr: THREE.InstancedBufferAttribute;
  private readonly alphaAttr: THREE.InstancedBufferAttribute;
  /** `createParticleMaterial`'s `aSoft` -- 1 for a `smoke_puff`-sprite
   *  particle, 0 for every other sprite. See that function's own `aSoft`
   *  section. */
  private readonly softAttr: THREE.InstancedBufferAttribute;
  /** GH-1705 A1 review: `aShape`, a smoke puff's seeded shape (`puffShape`). */
  private readonly shapeAttr: THREE.InstancedBufferAttribute;
  private readonly scratchPositions: Float32Array;
  private readonly scratchScales: Float32Array;
  private readonly scratchMatrix = new THREE.Matrix4();
  private readonly capacity: number;
  /** The legacy material, held apart: once the node backend adopts the mesh, `mesh.material` is the twin and must not be written through. */
  private readonly legacyMaterial: THREE.ShaderMaterial;
  /** This tier's own pipeline state, kept for `setSoftDepth`: only the depth-tested, normal-blended tier can fade. */
  private readonly depthTest: boolean;
  private readonly hotCore: boolean;
  /** The shipped shader text, restored when soft particles go off. */
  private readonly shippedShaders: { readonly vertexShader: string; readonly fragmentShader: string };
  /** GH-1227 slice 4: the per-instance drawn world size (`aSize`), present only while soft particles are on. */
  private sizeAttr: THREE.InstancedBufferAttribute | null = null;
  /** The mesh's `onBeforeRender` from before `setSoftDepth` turned soft particles on; null while they are off. */
  private softPrevBeforeRender: THREE.Object3D['onBeforeRender'] | null = null;

  /**
   * `layerIdx` selects which of `ParticleSystem`'s FOUR draw layers this
   * instancer reads (`FX_LAYER_BELOW`/`FX_LAYER_ABOVE`/
   * `FX_LAYER_BELOW_ADDITIVE`/`FX_LAYER_ABOVE_ADDITIVE`, `ThreeRenderer.ts`)
   * -- widened from two to four the same day `additive` itself was wired,
   * since blending is a whole-`ShaderMaterial` state (there is no per-
   * instance blend mode an `InstancedMesh` can express), so a `hotCore`
   * particle needs its own draw call, exactly like an above/below-tier
   * particle already does. `depthTest` is this tier's own material flag --
   * `true` for a below-tier instancer (real occlusion against
   * units/terrain), `false` for an above-tier one (Pixi-`fxAboveG`-faithful,
   * unconditional). `additive` (this constructor's own parameter name, kept
   * for the caller in `ThreeRenderer.ts` which reads `ParticleSpec.additive`
   * directly -- see `createParticleMaterial`'s own doc comment for why the
   * schema field name did not change) is orthogonal to both: whether this
   * instancer's material pins every fragment's alpha to 1 (an opaque hot
   * core, `vfx.white_hot`-class effects) or samples the authored
   * `alpha_over_life` curve normally (everything else, unchanged). This is
   * NOT a summing/additive GPU blend mode -- see `createParticleMaterial`'s
   * own doc comment for the full account of why that was tried and
   * rejected, and for what `additive: true` in the JSON actually causes
   * now.
   */
  constructor(capacity: number, layerIdx: number, depthTest: boolean, additive = false) {
    this.layerIdx = layerIdx;
    this.capacity = capacity;
    this.depthTest = depthTest;
    this.hotCore = additive;
    const geo = particleBillboardGeometry();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(geo.positions, 3));
    geometry.setAttribute('aLocal', new THREE.BufferAttribute(geo.local, 2));
    geometry.setIndex(new THREE.BufferAttribute(geo.indices, 1));

    this.colorAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.alphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.softAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.shapeAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    geometry.setAttribute('aColor', this.colorAttr);
    geometry.setAttribute('aAlpha', this.alphaAttr);
    geometry.setAttribute('aSoft', this.softAttr);
    geometry.setAttribute('aShape', this.shapeAttr);

    const material = createParticleMaterial(depthTest, additive);
    this.shippedShaders = { vertexShader: material.vertexShader, fragmentShader: material.fragmentShader };
    this.legacyMaterial = material;
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    // Draw after every unit, deliberately -- see this file's top comment,
    // "FX-vs-UNIT ordering is a DIFFERENT question", for why this is now
    // required rather than optional once depthWrite is off above. The
    // above-tier (depthTest false) additionally wins any tie against the
    // below-tier and against tracers, via the higher constant. A hotCore
    // (additive: true) instancer sits ONE BAND AFTER its own tier's normal
    // sibling, not tied to it -- with alpha pinned to 1 (an opaque
    // overwrite, `createParticleMaterial`'s own doc comment), draw order
    // between it and its normal sibling is no longer harmless the way true
    // additive summation would have been: a normal-tier dust/smoke particle
    // that happened to submit after the hot core would opaquely paint over
    // it. `render-order.ts`'s own 2.5/3.5 rows have the full account.
    this.mesh.renderOrder = depthTest
      ? additive
        ? FX_RENDER_ORDER_ADDITIVE
        : FX_RENDER_ORDER
      : additive
        ? FX_RENDER_ORDER_ABOVE_ADDITIVE
        : FX_RENDER_ORDER_ABOVE;
    // Particles move continuously across the whole map, exactly like units
    // -- see UnitInstancer's own identical frustumCulled = false and its
    // comment for why an origin-centred bounding sphere would be wrong, not
    // merely unhelpful, here.
    this.mesh.frustumCulled = false;

    this.scratchPositions = new Float32Array(capacity * 3);
    this.scratchScales = new Float32Array(capacity);
  }

  /**
   * `particles` is `null` before `ThreeRenderer.useEmitters` has wired a
   * `ParticleSystem` in. Truthfully nothing to draw yet -- `mesh.count`
   * drops to 0 rather than throwing or holding stale instances on screen.
   *
   * `elevation`/`mapWidth`/`mapHeight` thread straight through to
   * `writeParticleInstances` -- see its own doc comment for why they are
   * needed at all (Task B3.14's ground-lift fix).
   */
  update(particles: ParticleSystem | null, elevation: ElevationSource, mapWidth: number, mapHeight: number): void {
    if (!particles) {
      this.mesh.count = 0;
      return;
    }
    const count = writeParticleInstances(particles, this.layerIdx, elevation, mapWidth, mapHeight, {
      positions: this.scratchPositions,
      colors: this.colorAttr.array as Float32Array,
      alphas: this.alphaAttr.array as Float32Array,
      scales: this.scratchScales,
      softs: this.softAttr.array as Float32Array,
      shapes: this.shapeAttr.array as Float32Array,
    });
    for (let i = 0; i < count; i++) {
      this.scratchMatrix.makeScale(this.scratchScales[i], this.scratchScales[i], this.scratchScales[i]);
      this.scratchMatrix.setPosition(
        this.scratchPositions[i * 3],
        this.scratchPositions[i * 3 + 1],
        this.scratchPositions[i * 3 + 2]
      );
      this.mesh.setMatrixAt(i, this.scratchMatrix);
    }
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.softAttr.needsUpdate = true;
    this.shapeAttr.needsUpdate = true;
    const sizes = this.sizeAttr;
    if (sizes !== null) {
      const out = sizes.array as Float32Array;
      for (let i = 0; i < count; i++) out[i] = this.scratchScales[i]! * PARTICLE_QUAD_EDGE_PER_SCALE;
      sizes.needsUpdate = true;
    }
  }

  /**
   * GH-1227 slice 4: soft particles on this tier (the design's decision D4, "debris dust"), or `null` to take them off again. On: the
   * material's program gains the SAME depth fade the flipbook smoke pass uses (`softParticleShaders`, `rlSoftFade`), bound to `source`
   * (the snapshot, by reference), with the drawn world size fed through an `aSize` instance attribute and the camera's `far - near`
   * refreshed by the mesh's `onBeforeRender` (chained onto any hook the mesh already had). Off: the shipped program, an empty uniform
   * record, no `aSize` and the previous hook, exactly. Only the depth-tested, normal-blended tier (band 2) can fade: the above tiers
   * are `depthTest: false` (they draw over what they would fade against) and the hot core pins its alpha to 1 on purpose, so turning
   * either on throws rather than quietly drawing unfaded. WebGL2 only here; the node twin (`fx.node.ts`) reads the same record.
   */
  setSoftDepth(source: SoftDepthSource | null): void {
    const m = this.legacyMaterial;
    if (source) {
      if (!this.depthTest || this.hotCore) throw new Error('particle soft depth: only the depth-tested, normal-blended tier can fade');
      const s = softParticleShaders(this.shippedShaders.vertexShader, this.shippedShaders.fragmentShader, SOFT_PARTICLE_GLSL);
      m.vertexShader = s.vertexShader;
      m.fragmentShader = s.fragmentShader;
      m.uniforms.uSoftDepth = { value: source.depthTexture };
      m.uniforms.uSoftInvSize = { value: source.invSize };
      const span = { value: 1 };
      m.uniforms.uSoftSpan = span;
      if (this.sizeAttr === null) {
        this.sizeAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1);
        this.mesh.geometry.setAttribute('aSize', this.sizeAttr);
      }
      // CHAINED, not overwritten, and a second call chains onto the hook saved the first time, never onto its own.
      const prev = (this.softPrevBeforeRender ??= this.mesh.onBeforeRender);
      this.mesh.onBeforeRender = function (this: THREE.Object3D, renderer, scene, camera, geometry, material, group) {
        prev.call(this, renderer, scene, camera, geometry, material, group);
        const c = camera as THREE.OrthographicCamera;
        span.value = c.far - c.near;
      };
    } else {
      m.vertexShader = this.shippedShaders.vertexShader;
      m.fragmentShader = this.shippedShaders.fragmentShader;
      delete m.uniforms.uSoftDepth;
      delete m.uniforms.uSoftInvSize;
      delete m.uniforms.uSoftSpan;
      if (this.sizeAttr !== null) {
        this.mesh.geometry.deleteAttribute('aSize');
        this.sizeAttr = null;
      }
      if (this.softPrevBeforeRender) this.mesh.onBeforeRender = this.softPrevBeforeRender;
      this.softPrevBeforeRender = null;
    }
    m.needsUpdate = true;
  }

  /** Whether `setSoftDepth` is on (tests). */
  get softDepthOn(): boolean {
    return this.legacyMaterial.uniforms.uSoftDepth !== undefined;
  }

  dispose(): void {
    // Soft particles off first, so no uniform keeps a pointer to the snapshot's depth texture its owner frees next.
    if (this.softDepthOn) this.setSoftDepth(null);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/**
 * Flat-shaded, per-vertex-alpha material for the batched tracer mesh -- no
 * texture and no circle cutout, a tracer is a plain rectangle.
 *
 * `depthWrite: false`, matching `createParticleMaterial`'s own revised
 * recipe and for the same reason (this file's top comment,
 * "FX-vs-UNIT ordering is a DIFFERENT question") -- a tracer fades over its
 * lifetime exactly like a particle does (`tracerAlpha`), and two tracers
 * that happen to cross should blend, not depth-reject one of them.
 * `depthTest` stays `true`, which is the half of this recipe the
 * building/ridge occlusion result actually depends on.
 */
export function createTracerMaterial(depthTest = true): THREE.ShaderMaterial {
  return writeTransmittance(new THREE.ShaderMaterial({
    // GH-943 P3 (T1): the legacy name the node twin table and the census key it by (`material-names.ts`); no program moves.
    name: 'rl-fx-tracer',
    uniforms: { uHdr: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aAlpha;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uHdr;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        gl_FragColor = vec4(vColor * uHdr, vAlpha);
      }
    `,
    transparent: true,
    // `true` for a tracer, which lies on the ground and SHOULD be hidden by
    // the building in front of it. `false` for the indirect-fire arc
    // (`ShellBatch`), which must not be -- see that class's own doc comment.
    depthTest,
    depthWrite: false,
    // DoubleSide, unlike every billboard elsewhere in this backend --
    // deliberate, not an oversight. unitBillboardGeometry/
    // particleBillboardGeometry are each built ONCE against this camera's
    // fixed azimuth and their winding proven correct for it (instances.ts's
    // own "unit-vs-tree tie" section, confirmed to float precision against
    // the real camera). A tracer's quad is rebuilt fresh EVERY FRAME from
    // two arbitrary world points whose bearing changes shot to shot
    // (`tracerQuadPositions`), so there is no fixed winding to prove once --
    // getting it backwards for some bearings and not others would make
    // tracers flicker depending on which way a unit happened to be facing
    // when it fired. instances.ts's own top comment already notes DoubleSide
    // "addresses back-face culling, not depth ordering" -- exactly why this
    // costs nothing: the depth resolution against opaque terrain/buildings
    // (`depthTest: true` above) is unaffected by which faces get
    // rasterised.
    side: THREE.DoubleSide,
  }), 'translucent');
}

/**
 * Every live tracer, ONE batched (not instanced) `THREE.Mesh`, one draw
 * call. Not an `InstancedMesh` like `ParticleInstancer`/`UnitInstancer`:
 * both of those scale a SHARED base quad by a single per-instance factor
 * (radius, or nothing at all) via `Matrix4`. A tracer's quad varies in both
 * length AND direction per shot (`tracerQuadPositions` computes four
 * absolute world corners, not a scale+translate of a shared shape), so this
 * writes real per-vertex positions into one large `BufferGeometry` instead
 * -- still exactly one draw call, `drawRange`-trimmed to the live count each
 * frame, the same "hide the unused tail" idea `mesh.count` gives an
 * `InstancedMesh`.
 */
export class TracerBatch {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly positionAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  /** GH-1152 (`batch-uploads.ts`): what a frame's write marks for upload. */
  private uploads: BatchUploadsMode = 'capacity';

  constructor(capacity: number) {
    const geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(new Float32Array(capacity * 4 * 3), 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(new Float32Array(capacity * 4 * 3), 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(capacity * 4), 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positionAttr);
    geometry.setAttribute('aColor', this.colorAttr);
    geometry.setAttribute('aAlpha', this.alphaAttr);
    geometry.setIndex(new THREE.BufferAttribute(tracerIndexBuffer(capacity), 1));
    geometry.setDrawRange(0, 0);

    this.mesh = new THREE.Mesh(geometry, createTracerMaterial());
    // Draw after every unit -- see ParticleInstancer's identical field and
    // this file's top comment for why.
    this.mesh.renderOrder = FX_RENDER_ORDER;
    // Tracers span the whole map, exactly like units and particles -- see
    // ParticleInstancer's identical field and UnitInstancer's own comment.
    this.mesh.frustumCulled = false;
  }

  /**
   * `elevation`/`mapWidth`/`mapHeight` thread straight through to
   * `tracerQuadPositions` via `writeTracerInstances` -- the post-B3.14
   * review fix: a tracer's own lift now tracks the higher of its two
   * endpoints' ground height, so it is never buried under a raised tile
   * the way a flat `TRACER_LIFT_PX` left it. See `tracerQuadPositions`'s
   * own doc comment for the full account.
   */
  update(
    tracers: readonly TracerModel[],
    tracerColors: readonly [string, string],
    elevation: ElevationSource,
    mapWidth: number,
    mapHeight: number,
    viewer: number
  ): void {
    const count = writeTracerInstances(
      tracers,
      tracerColors,
      elevation,
      mapWidth,
      mapHeight,
      {
        positions: this.positionAttr.array as Float32Array,
        colors: this.colorAttr.array as Float32Array,
        alphas: this.alphaAttr.array as Float32Array,
      },
      viewer
    );
    // Quad i uses vertices 4i..4i+3 (`tracerIndexBuffer`), so `count` quads read the first `count * 4` vertices.
    markFrameUpload([this.positionAttr, this.colorAttr, this.alphaAttr], count * 4, this.uploads);
    this.mesh.geometry.setDrawRange(0, count * 6);
  }

  /** GH-1152: `'drawn'` on a node boot (`RendererOptions.nodeDraw.batchUploads`); a legacy boot keeps `'capacity'`. */
  setUploads(mode: BatchUploadsMode): void {
    this.uploads = mode;
  }

  get uploadsMode(): BatchUploadsMode {
    return this.uploads;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/**
 * GH-145: every indirect round in flight, one batched `THREE.Mesh`, one draw
 * call -- structurally `TracerBatch` with `SHELL_TRAIL_SEGMENTS` quads per
 * item instead of one, and `writeShellInstances` in place of
 * `writeTracerInstances`.
 *
 * GH-149 added a SECOND instance of this same class for direct fire
 * (`boltBatch` in `ThreeRenderer`), which is why the two flags that used to
 * be hardcoded here are now constructor options -- see "`depthTest: false`,
 * and band 3 rather than band 2" below, which is still the DEFAULT and is
 * still the arcing case's answer, and `ShellBatchOptions` for the direct
 * case's opposite one. Nothing else differs between the two instances: the
 * geometry writer, the material and the index buffer are shared outright.
 *
 * It shares `createTracerMaterial` and `tracerIndexBuffer` outright rather
 * than growing near-copies. `transparent` (the streak tapers) and
 * `depthWrite: false` (a fading streak must not punch a hole in what is
 * drawn after it) are right here for exactly the reasons they are right for
 * a tracer, and `DoubleSide` applies with MORE force, not less: a shell
 * segment's quad is rebuilt every frame from a bearing that changes
 * continuously along its own arc, so there is no fixed winding to prove
 * once.
 *
 * ## `depthTest: false`, and band 3 rather than band 2
 *
 * The one flag that differs, and the only one that had to be MEASURED. A
 * tracer lies on the ground, so a building in front of it should hide it,
 * and `depthTest: true` gets that right for free. An arcing round is the
 * opposite case, and the browser walk caught it: the friendly mortar's
 * round, 88 lift pixels up -- nearly nine elevation levels, about three
 * tile-heights, far above any building on any shipped map -- was drawing
 * BEHIND a one-storey house it was passing over. Toggling `depthTest` off
 * at runtime made it appear, which is what identified the cause. A bomb
 * that vanishes depending on what happens to stand under it is exactly the
 * "flickers out depending on geometry" failure `units/fx.ts`'s own
 * `above_units` section already rejected for muzzle flashes.
 *
 * So this takes the treatment that section already established for effects
 * that must not be hidden: no depth test, and `FX_RENDER_ORDER_ABOVE`
 * (band 3, `./render-order.ts`'s "unconditionally on top") instead of
 * `TracerBatch`'s band 2. A round in the air IS the `above_units` case.
 * The acknowledged cost is the mirror image: a round arcing INTO a hillside
 * will draw over the hillside for its last few frames rather than
 * disappearing behind it, the same trade every `above_units` emitter in
 * `data/vfx/` already makes. Fog (band 10) still covers it, unchanged --
 * a round over unexplored ground stays unseen, exactly as a tracer there
 * does.
 *
 * `capacity` is in QUADS, like `TracerBatch`'s, so the caller passes
 * `SHELL_CAPACITY` and `writeShellInstances` derives the shell count from
 * it.
 */
export interface ShellBatchOptions {
  /**
   * `false` (the default) for the arcing batch, for the measured reason
   * above. `true` for GH-149's DIRECT-fire batch, where the argument runs
   * the other way and lands where `TracerBatch`'s already does: a bolt flies
   * at `SHELL_PROFILES.bolt.baseLiftPx` (9 lift pixels, about turret
   * height), not the eighty-eight a mortar reaches, so it is at exactly the
   * height a building or a ridge in front of it SHOULD hide -- and the
   * "vanishes depending on what stands under it" hazard cannot bite,
   * because direct fire needs line of sight to have been fired at all, so
   * there is nothing sight-blocking between the two ends by construction.
   * What is left for the depth test to arbitrate is the honest case: a
   * wreck, a rock or another unit standing in front of the line.
   */
  depthTest?: boolean;
  /** Defaults to `FX_RENDER_ORDER_ABOVE` (band 3). The direct batch passes
   *  `FX_RENDER_ORDER` (band 2) so it sits with `TracerBatch`, which is what
   *  it is a variant of -- see `./render-order.ts`, the single source of
   *  truth for every band this backend uses. */
  renderOrder?: number;
}

export class ShellBatch {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly positionAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  /** GH-1152 (`batch-uploads.ts`): what a frame's write marks for upload. */
  private uploads: BatchUploadsMode = 'capacity';

  constructor(capacity: number, opts: ShellBatchOptions = {}) {
    const geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(new Float32Array(capacity * 4 * 3), 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(new Float32Array(capacity * 4 * 3), 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(capacity * 4), 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positionAttr);
    geometry.setAttribute('aColor', this.colorAttr);
    geometry.setAttribute('aAlpha', this.alphaAttr);
    geometry.setIndex(new THREE.BufferAttribute(tracerIndexBuffer(capacity), 1));
    geometry.setDrawRange(0, 0);

    const material = createTracerMaterial(opts.depthTest ?? false);
    // A bolt (depth-tested) is the hotter streak; the arc batch is the other.
    material.uniforms.uHdr.value = (opts.depthTest ?? false) ? HDR_GAINS.bolt : HDR_GAINS.arc;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.renderOrder = opts.renderOrder ?? FX_RENDER_ORDER_ABOVE;
    this.mesh.frustumCulled = false;
  }

  update(
    shells: readonly ShellModel[],
    tracerColors: readonly [string, string],
    elevation: ElevationSource,
    mapWidth: number,
    mapHeight: number,
    viewer: number,
    hostileStreakColor?: string
  ): void {
    const count = writeShellInstances(
      shells,
      tracerColors,
      elevation,
      mapWidth,
      mapHeight,
      {
        positions: this.positionAttr.array as Float32Array,
        colors: this.colorAttr.array as Float32Array,
        alphas: this.alphaAttr.array as Float32Array,
      },
      viewer,
      hostileStreakColor
    );
    // Quad i uses vertices 4i..4i+3 (`tracerIndexBuffer`), so `count` quads read the first `count * 4` vertices.
    markFrameUpload([this.positionAttr, this.colorAttr, this.alphaAttr], count * 4, this.uploads);
    this.mesh.geometry.setDrawRange(0, count * 6);
  }

  /** GH-1152: `'drawn'` on a node boot (`RendererOptions.nodeDraw.batchUploads`); a legacy boot keeps `'capacity'`. */
  setUploads(mode: BatchUploadsMode): void {
    this.uploads = mode;
  }

  get uploadsMode(): BatchUploadsMode {
    return this.uploads;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
