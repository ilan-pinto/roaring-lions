/**
 * The renderer -- the only one since WP-A3.3 (2026-10-04) retired the Pixi
 * backend and, with it, every BILLBOARD path in this file: the unit and
 * structure sprite instancers (`units/instances.ts`, `units/structures.ts`,
 * `units/atlas.ts`), `loadSprites`/`loadStructureSprite`, the billboard
 * death fade and sprite wrecks, and the 2D falling-building collapse. Every
 * unit and structure draws a mesh; a unit whose GLB failed to load draws a
 * proxy box (`units/proxy-box.ts`). The phase history below, and the many
 * "ported from `renderer.ts`" notes through this file, are kept as history:
 * `renderer.ts` was Pixi's backend and no longer exists.
 *
 * The three.js backend. Phase B1 got it on screen with nothing but the clear
 * colour; Phase B2.4 adds the first drawn geometry -- terrain, built lazily
 * from `buildGround` (see `rebuildTerrain` below) and uploaded once per
 * change via `toGeometry`/`vertexColorMaterial`. Phase B3.5 adds the second:
 * living units, one `THREE.InstancedMesh` per loaded unit type
 * (`units/instances.ts`), fed a fresh `EntityFrame` per living entity every
 * frame (`units/frame-state.ts`) from real per-entity position tracking this
 * class now owns (`prevX`/`curX`/etc. below, populated by `snapshot`).
 *
 * Three kinds of not-yet-implemented member, and the line between them is the
 * whole discipline of this phase: *inventing an answer* is forbidden;
 * *reporting the current state truthfully* is not.
 *
 *  - **Data pushed in** *retains* its argument and returns:  `setElevation`,
 *    `loadStructureSprite`, and `setTutorialFocus`/
 *    `clearTutorialFocus` (a focus ring is state, not a one-shot). The data
 *    has arrived and is correct; it simply is not drawn until B4 (structure
 *    sprites) or is presentation-only Phase C state (`setTutorialFocus`).
 *    `setDecor` and `loadSprites` graduated out of this bucket in B2.6 and
 *    B3.5 respectively -- both now draw what they are given, immediately or
 *    on the next `frame()`. `useEmitters` graduated fully in Task B3.14: it
 *    wires its `EmitterSpec[]` into a real `EmitterLibrary` and constructs a
 *    real `ParticleSystem` from `resolve`, and (since B3.14) `onEvents`
 *    actually SPAWNS into both -- see the next bullet.
 *  - **Truthful no-ops**, where "nothing to do" is the honest answer rather
 *    than a dodge: empty as of Phase C. `addOrderMarker` graduated out of it
 *    there -- it now pushes into `this.orderMarkers`, drawn (and expired) by
 *    `updateOverlays` every `frame()`, the same one-shot-with-a-fade shape
 *    `PixiRenderer`'s own `orderMarkers` array already has. `isVisible`
 *    graduated out of it in Task B4.2: it now queries real fog-of-war state
 *    (`./fog`'s
 *    `isFogVisible`, ported pure from Pixi's own `updateFog`/`hasSight` by
 *    Task B4.1), recomputed at Pixi's own 5 Hz cadence (`recomputeFog`,
 *    called from `snapshot`) -- see that method's own doc comment for the
 *    cadence and `updateUnits`'s own top comment for what changed the moment
 *    a real answer replaced the unconditional `true`: a non-player unit now
 *    draws only while actually observed, the same as Pixi's frame loop.
 *    `snapshot` graduated out of this bucket in B3.5: it now latches
 *    per-entity position and measures ground speed, the same job Pixi's own
 *    `snapshot` does, because `frame()` needs both to draw a single moving
 *    unit. `onEvents` graduated out of this
 *    bucket in Task B3.14: it now wires seven of Pixi's nine event kinds --
 *    `fire`, `impact`, `nearMiss`, `aps`, `strike`, `destroyed`,
 *    `tunnelCollapsed` -- muzzle flashes, tracers, impact effects, the death
 *    fade, and the recoil/flinch latches `drainTimers` decays. Task B3.10
 *    wired the remaining two: `structureHit`/`structureDestroyed` now call
 *    `applyStructureHit`/`applyStructureDestroyed` below (built by Task
 *    B3.9, an O(footprint) per-structure rebuild instead of an O(map area)
 *    one, tested at the pure-function layer they call into and measured in
 *    that task's own report) -- see `onEvents`'s own doc comment for the
 *    cost that made building the incremental path a prerequisite before
 *    this wiring, not merely a nice-to-have.
 *  - **Throws**: this bucket is now empty. `pickUnit` and `unitsInScreenRect`
 *    were the only two members that would have had to *fabricate* -- `-1`
 *    and `[]` both mean "you clicked empty ground", the player acts on that,
 *    and it would be believed -- so they threw rather than invent an answer.
 *    Task B3.8 implements both for real, ported from `PixiRenderer`'s own
 *    members into pure functions (`units/pick.ts`) this class merely calls.
 *    The ruling that sent it: `pickUnit` is NOT a projection question --
 *    Pixi's version is a nearest-entity search over `curX`/`curY` in WORLD
 *    coordinates, with no projection inside it at all; only
 *    `unitsInScreenRect` genuinely projects. Neither needs a GPU or a
 *    raycast, so both are tested in `environment: 'node'` exactly like
 *    `frame-state.ts`'s own `entityFrame`.
 *
 * The rule that catches these: any member reached from the 60 Hz frame loop,
 * the 20 Hz tick loop, or a block whose tail matters must not throw unless
 * fabricating is the only alternative. Two rounds of review found members that
 * broke it -- `isVisible` in the frame loop, the tutorial focus pair in the
 * tick loop -- so weigh that before adding a `notYet` to anything new.
 *
 * ## What B3.5 deliberately does not draw, and what Task B3.14 added to it
 *
 * `units/frame-state.ts`'s landed `EntityFrame` carries what B3.3 decided a
 * unit needs: position, ground/roof lift, clip, frame, facing, body alpha.
 * Task B3.14 EXTENDS `EntityFrameInput` (frame-state.ts was explicitly not
 * barred for this task, unlike B3.5) with `recoilT`/`recoilDir`/
 * `recoilPower`/`flinchT`/`flinchDir` -- both `firing`'s one-shot pose
 * (latched here, from `onEvents`'s `fire` case) and the recoil/flinch
 * screen-space nudges Pixi's own unit loop applies (`renderer.ts:2044-2063`)
 * are drawn now, event-fed exactly like Pixi.
 *
 * Everything ELSE Pixi's unit loop draws beyond what `EntityFrame` carries
 * is still out of scope: pinned TREMBLE and footfall BOB (both continuous,
 * driven every frame off `Sim` state or clip phase directly, not by an
 * event -- this task's brief scopes it to "the recoil and flinch decay
 * timers `frame()` drains", not every screen-space nudge Pixi's unit loop
 * ever applies), air-lift for `isAir` types (the sim's own `UnitType` doc
 * comment calls this "presentation" and names the renderer as the thing
 * that lifts it -- `frame-state.ts` does not), and the procedural-primitive
 * fallback for a unit type with no loaded sheet.
 *
 * Turret sprites (Task B3.6) DID land, closing the one item in this list
 * that B3.14 could not: every shot's muzzle/recoil bearing now reads turret
 * facing, not hull facing, for a unit type with turret art loaded
 * (`onFire` below, and `frame-state.ts`'s own `EntityFrame.turretFacing`).
 * Everything else in this paragraph is unaffected.
 *
 * A unit type with no loaded sheet simply is not drawn: "no mesh
 * units" (the B3 brief's own scope line) rules out inventing a placeholder
 * shape for it the way Pixi's circle fallback does -- and the same rule now
 * also governs a DYING unit with no loaded sheet (`stepDeaths`, Task
 * B3.14): it is silently skipped, not drawn as a placeholder either.
 */
import { duskReadCloneCount, rainRimCloneCount, setUnitSurfacePass, sunGlintCloneCount, surfaceTableFor, type SurfaceTable } from './units/unit-surface';
import { teamRingGain } from './units/hdr-gains';
import { setSunGlintPass, stepSunGlint, stripSunGlint } from './units/sun-glint';
import { duskReadNow, rainReadNow, rainRimNow, setDuskRead, setRainRead, setRainRimGain, type RainRead } from './units/rain-rim';
import { firePointOnMap } from './units/fire-points';
import * as THREE from 'three';
import { FIRE_SUPPORT, FS_AIR_STRIKE, fx, MED_CARRYING, MED_DELIVERING, ONE, WEAPON_CLASS, type Fx, type MissionEvent, type Sim, type SimEvent, type WeaponStats } from '@lions/sim';
import type { AimFootprint, AuraRingView, BeamReadback, ObjectiveZoneView, PlacementPreview, RallyMarkView, Renderer, RendererOptions, SupplyRouteView, TerrainTones } from '../api'; // both, after Step 2
import { WORLD_Y_PER_LIFT_PIXEL, TILE_W, TILE_H, type Camera } from '../project';
import { QUALITY_PRESETS, debrisQualityOf, groundBlendQualityOf } from '../quality';
import { PRESET_SWITCHES, liveRendererOptions } from './preset-live';
import type { GrassFieldTones } from '../api';
import { EmitterLibrary, ParticleSystem, firePower, type EmitterSpec, type ParticleSpec } from '../vfx';
import type { FlipbookLayerSpec } from '../vfx/emitters';
import { SIM_HZ } from '../anim';
import { colorSlot, HOSTILE_COLOR_SLOT, isHostileSide, isOwnSide } from '../relation';
import { resolveClip, cadenceScale, type UnitAnimInput } from '../clip';
import {
  approachAngle,
  BODY_TURN_RAD_S,
  cadenceMultiplier,
  clipPhase,
  KNEEL_SPREAD,
  kneelClipFor,
  kneelHeading,
  leanTarget,
  stepLean,
  flinchPitch,
  flinches,
  FLINCH_RADIUS_TILES,
  lerpFacingTurns,
  METRES_PER_TILE,
  mgBurstRounds,
  recoilAt,
  recoilSeconds,
  shotJitterS,
  slotDrift,
  STANCE_STAGGER_S,
  stanceDepth,
  stepDepth,
  stepFollower,
  TURN_STEP_M_PER_RAD,
  TWIST_MAX_RAD,
  wrapAngle,
  type KneelHeading,
} from './units/squad-motion';
import { concealFigures, revealFigures, rotateBoneWorld, scrubAction, setDrawnAsOne, stopSquadPlayers, type SquadRig } from './units/squad-rig';
import { figuresShown, rescueClipFor, woundedHiddenByCarry } from './units/rescue-pose';
import { stanceOf } from './units/stance';
import {
  updateDimetricCamera,
  worldToScreenThree,
  screenToWorldThree,
  CAMERA_NEAR,
  CAMERA_FAR,
} from './camera';
import { structureAtScreenThree, structureBoxes } from './structure-pick';
import { GateArtLayer, GateProxyLayer, missingGateLeaves, reportGateLeavesMissing } from './gate-mesh';
import { createSceneLights, DAY_LIGHTS, shadowBoxRadius, shadowIntensityOf, withLightOverride, withEnvironmentFill, type ResolvedLights, type SceneLights } from './lighting';
import { EnvironmentRegistry } from './environment';
import { envClassOfDecorMesh, type EnvClass } from './environment-classes';
import { fitShadowBox, type ShadowFitMode, type ShadowFitResult } from './shadow-fit';
import { followFarShadow, nextFarShadow, setFarShadow } from './units/far-shadow';
import { WORLD_PER_LEVEL as SHADOW_WORLD_PER_LEVEL } from './terrain/shared';
import {
  BOUNCE_KEY,
  resolveTimeOfDay,
  sunDirectionFor,
  TIME_OF_DAY_PRESETS,
  type LightPreset,
  type LitTimeOfDay,
} from './time-of-day';
import { disposeAndReleaseContext, noteSharedTextures } from './context-release';
import { backendLogLine, planBackend, probeWebGpu, wantsNodeBackend, type BackendInfo, type GpuNavigatorLike } from '../gpu';
import type { MaterialKit, RenderBackend } from './backend/backend';
import { adoptMaterials, createTwinCache, legacyTwinSlot, mirrorTwinVisibility } from './node-material-adoption';
import { isTwin } from './twin-identity';
import { MATERIAL_MATHS } from './material-maths';
import type { UnportedHook } from './backend/unported';
import { setImageReleaseEnabled } from './units/gltf-loader';
import { freezeSceneRoot, freezeStatic } from './static-matrix';
import { opaqueAlpha } from './fx-transmittance';
import { AO_RESOLUTION_SCALE, createAoPass, createPostChain, PIXEL_RATIO_CAP, type PostChain, type PostChainLike } from './post-chain';
import type { OutputVignetteLike, OutputGradeLike, GradeApplyOptionsLike } from './post-chain-shared';
import { resolveGrade, type GradeJson } from './grade-maths';
import { zoomFadeWeight } from './zoom-fade';
import { BLOOM_STRENGTH, bloomPassFor, luminanceCensus, type LuminanceCensus, type QuarterBloomPass } from './bloom';
import type { Pass } from 'three/addons/postprocessing/Pass.js';
/** GH-943 P1 (T8): the longest an async photograph waits for the native frame it asks for. A hidden tab never fires a rAF. */
const FRAME_WAIT_FALLBACK_MS = 250;

// The ONE piece of the post chain `captureGroundAlbedo` needs -- see that
// method for why a render target cannot simply be read back raw.
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { captureComposerView } from './capture-view';
import { readDustCoverage, DUST_ALPHA_THRESHOLD, DUST_PHOTO_LAYER, type DustCoverage } from './dust-alpha';
import { AsyncPhotoMemo } from './readback';
import { FlashLightManager } from './flash-light';
import { SupportAircraftManager } from './units/support-aircraft';
import { BlastRingPool, ringColorLinear } from './units/blast-ring';
import { DebrisPool } from './units/debris-pool';
import { debrisThrowFor, planDebris, restingPlan, type DebrisPlan } from './units/debris-flight';
import { collapseChunkCount, collapseDustRecipe, planCollapseChunks } from './units/collapse-debris';
import { debrisKeysFor, rampStep } from './units/debris-tone';
import { HOLE_INTERIOR_TOWARD_CHAR, HOLE_SEED_LIMIT, HOLE_SNAP_HEAD_TILES, HOLE_SNAP_STEP_TILES, HOLE_SNAP_TRIES, addHole, holeExtent, holeSpecOf, type Hole, type HoleSpec } from './units/building-holes';
import { BuildingHoleMaterials, type HoleColors } from './units/holed-material';
import {
  BUILDING_HIT_DUST_EMITTER_ID,
  HIT_BURST_MIN_TICKS,
  breachFarPoint,
  HIT_EJECTA_SPREAD_RAD,
  HIT_HEIGHT_FRACTION,
  HIT_STANDOFF_TILES,
  hitFace,
  masonryKeyFor,
  masonryKeysFor,
} from './units/building-hit';
import { tileBaseToneHex } from './terrain/ground';
import {
  AIR_STRIKE_IMPACT_POWER,
  BARRAGE_IMPACT_POWER,
  BARRAGE_SCORCH_TILES,
  strikeScorchRadius,
  supportAirKind,
  type SupportAirPlan,
} from './support-air';
import { MuzzleFlashManager, MUZZLE_FLASH_DEFAULT_DURATION_MS } from './units/muzzle-flash';
import { headingOf, muzzleHeights, muzzleWorld } from './units/muzzle-point';
import {
  ExplosionBurstManager,
  EXPLOSION_BURST_CAPACITY,
  EXPLOSION_BURST_DEFAULT_DURATION_MS,
  loadExplosionBurstTemplate,
  explosionBurstPowerFromFootprint,
  explosionBurstPowerFromMaxHp,
} from './units/explosion-burst';
import {
  SmokePlumeManager,
  SMOKE_PLUME_DEFAULT_DURATION_MS,
  BLAST_SMOKE_DURATION_MS,
  BLAST_SMOKE_RISE_MS,
  BLAST_SMOKE_FADE_MS,
} from './units/smoke-plume';
import { CollapseShroudManager, COLLAPSE_SHROUD_DURATION_MS, COLLAPSE_SHROUD_SWAP_DELAY_MS } from './units/collapse-shroud';
import { scorchRadiusTiles } from './scorch-decals';
import {
  ClusterBurstGrouper,
  BOMBLET_SCORCH_RADIUS_TILES,
  CLUSTER_BURST_LIFT_PX,
  CLUSTER_BURST_POWER,
  clusterCarrierToRetire,
} from './units/cluster-burst';
import { decalShowcase, ragdollShowcaseSite, showcaseAnchor, showcaseSites } from './decal-showcase';
import { ARRIVAL_ELEVATION_DEG, craterShape, firePointSalt, travelBearing, type CraterImpact } from './crater-shape';
import {
  DecalPool,
  createDecalMaterial,
  setDecalLights,
  decalPaletteKeysFor,
  CRATER_RIM_GAIN,
  isFadingKind,
  presentationSimMs,
  rubbleRadiusTiles,
  stampSimMs,
  DECAL_KIND_INDEX,
  FADING_CAPACITY,
  FADING_GRID,
  OIL_RADIUS_TILES,
  PERSISTENT_CAPACITY,
  PERSISTENT_GRID,
  TRACK_STAMP_HALF_LENGTH,
  type DecalKind,
  type DecalStamp,
} from './decal-pool';
import {
  BLAST_EMITTER_ID,
  SHELL_IMPACT_EMITTER_ID,
  BARRAGE_IMPACT_EMITTER_ID,
  AIR_STRIKE_IMPACT_EMITTER_ID,
  CLUSTER_AIRBURST_EMITTER_ID,
  STRUCTURE_COLLAPSE_EMITTER_ID,
  COLLAPSE_FLASH_EMITTER_ID,
  collapseFrontPoint,
  blastLightSpec,
  blastShake,
  blastHitStopMs,
  munitionHitStopMs,
  munitionLightSpec,
  munitionShake,
} from './blast-spec';
import {
  classBlastRecipe,
  drawsClassBlast,
  munitionForSupport,
  munitionForWeapon,
  munitionRow,
  munitionScorchTiles,
  ragdollPushForKill,
  LATCH_PLACED_CHARGE,
  SUPPORT_LATCH,
  SUPPORT_PROFILE,
  supportKindForProfile,
  ringSpecFor,
  withClassColumn,
  type Munition,
  type MunitionClassId,
} from './munitions';
import {
  initShakeState,
  pushShake,
  stepShake,
  shakeOffsetPx,
  requestHitStop,
  stepHitStop,
  type ShakeState,
  type HitStopState,
} from './blast-shake';
import { buildGroundTiled, GROUND_ATTRIBUTES, groundAlbedoSlotsUsed, groundTileEmitter, spliceGround } from './terrain/ground';
import { ChunkedMeshLayer, refreshOnContextRestore } from './terrain/chunk-layer';
import { chunkGridFor, chunkSourceOfEmitter, chunkSourceOfTiled } from './terrain/chunks';
import { decalBaseTone, makeDecalGroundSource, type DecalGroundSource } from './terrain/decal-ground-tone';
import { buildSkirt, disposeSkirt, setSkirtAlbedo, type SkirtMesh } from './terrain/skirt';
import { buildBackdrop, disposeBackdrop, disposeBackdropKit, BACKDROP_OFFMAP_SEEN, type Backdrop, type LoadedBackdropKit } from './terrain/backdrop';
import { readBackdropKit } from './terrain/backdrop-load';
import { buildScatterTiled, scatterTileEmitter, spliceScatter } from './terrain/scatter';
import { changedTerrainTiles, spliceMask, terrainBuildState, wholeBuilds, type TerrainBuildState } from './terrain/incremental';
import type { TiledMeshData } from './terrain/tiled-mesh';
import { buildBuildings, type StructureFootprint } from './terrain/buildings';
import {
  toGeometry,
  vertexColorMaterial,
  GroundMaterial,
  type WetProgram,
  WET_PROGRAM_TIERS,
  prepareGroundTexture,
  albedoMean,
  slotUniforms,
  controlTexturePair,
  controlTextureC,
  macroTexture,
  GROUND_ALBEDOS,
  GROUND_SLOTS,
  srgbToLinearByte,
  type GroundAlbedoId,
  type GroundSlot,
} from './terrain/mesh';
import { T2_ALBEDOS, T2_MOTTLE_GAIN, type T2AlbedoId } from './terrain/terrain2';
import { heightBlendPlaceholder, installHeightBlend, setHeightBlendVisible, type HeightBlendRecord } from './terrain/height-blend-record';
import type { HeightBlendFieldData } from './terrain/height-blend-field';
import { isDebugLayer, FX_FLAG_LAYERS, unknownDebugLayerMessage, type FxFlagLayer } from './debug-layers';
import { buildTerrainSurface, isTerrace, terrainSurfaceFrom, type TerrainSurface } from './terrain/surface';
import {
  buildControlMap,
  buildMacroField,
  changedControlTiles,
  controlInputsMatch,
  updateControlMapRegion,
  type ControlMap,
  neutralTint,
  snapshotControlInputs,
  type ControlInputs,
} from './terrain/control-map';
import { ROAD_GRAIN_GAIN, buildRoadGraph } from './terrain/road-graph';
import { hexToLinear } from './terrain/shared';
import { DEFAULT_WIND, windGust, windHeading } from './terrain/wind';
import { makeWindUniforms, type WindUniformSet } from './terrain/wind-uniforms';
import {
  DISTURB_KIND_AIR,
  DISTURB_KIND_FOOT,
  DISTURB_KIND_HULL,
  DISTURB_KIND_NONE,
  DISTURB_REACH,
  DisturbField,
  natureQualityOf,
  type DisturbFrame,
  type DisturbSource,
} from './terrain/disturb';
import { makeDisturbUniforms, type DisturbUniformSet } from './terrain/disturb-uniforms';
import type { TerrainInput, MeshData } from './terrain/types';
import { buildGrassClump, type GrassGeometry, type GrassLod, type GrassVariant } from './terrain/grass-blade';
import { grassCellMeshes, grassLodFor, grassLodScaleOf, grassRungFor, grassSpliceCells, planGrassField } from './terrain/grass-field-cells';
import type { GrassFieldHandle } from './terrain/grass-field.node';
import {
  buildDecorMesh,
  disposeDecorMesh,
  stripToBatchAttributes,
  FOLIAGE_SWAY_KEY,
  type DecorGeometrySet,
  type SwayRecord,
  type SwayUniforms,
} from './terrain/decor-mesh';
import {
  DECOR_SPLICE_RADIUS_TILES,
  SCATTER_DENSITY,
  buildDecorPlacements,
  changedDecorTiles,
  spliceDecorPlacements,
  type DecorPlacement,
  type TiledDecorPlacements,
} from './terrain/decor-place';
import { isDecorMeshRole, type DecorMeshRole } from './terrain/decor-role';
import { propPlacements, type PropPlacement } from './terrain/prop-place';
import { isPropMeshRole, PROP_MESH_ROLES, type PropKind, type PropMeshRole } from './terrain/prop-role';
import {
  bakePropColors,
  buildPropMesh,
  disposePropMesh,
  type PropGeometrySet,
} from './terrain/prop-mesh';
import {
  buildTexturedDecorMesh,
  disposeTexturedDecorMesh,
  LOD1_VARIANT,
  stepTexturedDecorLod,
  type TexturedDecorPart,
  type TexturedDecorSet,
} from './terrain/decor-textured-mesh';
import { lod1Shown } from './units/building-lod';
import { buildingMask, buildingSkin, keepsFullArt } from './units/building-skin';
import { isTexturedDecorKey } from './terrain/textured-decor';
import { prepareTexturedMap } from './world-materials';
import { dirtyForStructureHit, dirtyForStructureDestroyed } from './terrain/dirty';
import { isGrindingHit } from '../grind';
import { airLiftFrac } from './units/air-lift';
import { airFlyingLiftPx, carrierGearConform } from './units/air-carrier';
import {
  hullPickFor,
  pickUnit as pickUnitPure,
  pickUnitAtScreen as pickUnitAtScreenPure,
  unitsInScreenRect as unitsInScreenRectPure,
} from './units/pick';
import { stepTracers, spawnTracer, type TracerModel } from './units/tracers';
import {
  stepShells,
  spawnShell,
  shellKindFor,
  shellKindForWeapon,
  shellHasLanded,
  isIndirectShell,
  isBurstShell,
  spawnBurst,
  SHELL_PROFILES,
  type ShellModel,
  type ShellKind,
} from './units/shells';
import {
  MissileFx,
  MISSILE_IMPACT_EMITTER_ID,
  MISSILE_TRAIL_EMITTER_ID,
  ROCKET_TRAIL_EMITTER_ID,
  MISS_SCORCH_POWER,
} from './units/missile-fx';
import type { MissileLanding, TargetTrack } from './units/missiles';
import { missileClassOf, missileDurationS, missileResolveTick, SIM_PROJ_SPEED_TILES_S } from './units/missiles';
import { SwarmBatch, extractSwarmParts, newSwarmEntityScratch, type SwarmBatchEvent, type SwarmFrameEnvScratch } from './units/swarm-batch';
import type { DiveRequest } from './units/swarm-layout';
import { BEAM_CAPACITY, BeamBatch, vehicleMuzzleOf } from './units/beam-batch';
import { BEAM_MS_PER_TICK, newBeamLook, newBeamLookState, stepBeamLook, type BeamLook, type BeamLookState } from './units/beam-look';
import { shimmerOffsetOps, shimmerSiteInto, shimmerSiteOnScreen, SHIMMER_MAX_SITES, type MutableShimmerSite } from './shimmer';
import type { FirePoint } from './units/fire-points';
import {
  isKamikazeDetonation,
  detonationHeadingTurns,
  KAMIKAZE_BLAST_POWER,
  KAMIKAZE_BLAST_SCALE,
} from './units/kamikaze-blast';
import {
  TARGET_RING_SCALE,
  pulseAt,
  PULSE_S,
  PULSE_MIN_GAP_S,
  HIT_FLASH_S,
  HIT_FLASH_WIDTH_SCALE,
  landingDelayS,
} from './units/fire-link';
import {
  ParticleInstancer,
  TracerBatch,
  ShellBatch,
  PARTICLE_CAPACITY,
  TRACER_CAPACITY,
  SHELL_CAPACITY,
  BOLT_CAPACITY,
} from './units/fx';
import { rotorSpinPhase } from './units/rotor-spin';
import { exhaustRand, exhaustSlotAgeSec, exhaustSlotDue, exhaustSlotsDue, vehicleTrailsDamageSmoke } from './units/exhaust-slots';
import {
  APS_LAUNCH_EMITTER_ID,
  ARMOR_PENETRATION_EMITTER_ID,
  ARMOR_RICOCHET_EMITTER_ID,
  DEMOLITION_BLAST_EMITTER_ID,
  SMOKE_DISCHARGE_EMITTER_ID,
  WRECK_SMOULDER_EMITTER_ID,
  WRECK_SMOULDER_INTERVAL_MS,
  WRECK_SMOULDER_SALT,
  WRECK_SMOULDER_SECONDS,
  claimLandingBolt,
  claimStrikeBolt,
  demolitionResolveTick,
  findPendingCharge,
  isDirectFireShell,
  nearestFootprintPoint,
  strikeHeadingTurns,
  wreckSmoulderMagnitude,
  APS_LAUNCH_MAGNITUDE,
  DEMOLITION_BLAST_POWER,
  SMOKE_DISCHARGE_MAGNITUDE,
  type PendingCharge,
} from './units/trigger-fx';
import {
  ROTOR_WASH_MIN_STRENGTH,
  rotorWashPuffSpeed,
  rotorWashStrength,
  washAgeSec,
  washRand,
  washSlotAt,
  washSlotsDue,
} from './units/rotor-wash';
import { nextVehicleMoving, pivotDustMagnitude, vehicleDustIntervalMs, vehicleDustMagnitude, vehicleFxAnchor } from './units/vehicle-fx';
import {
  CHURN_EVENT_LAUNCH,
  CHURN_EVENT_NONE,
  CHURN_EVENT_PIVOT,
  CLOD_HISTORY,
  CLOD_LAUNCH_DIR,
  CLOD_LAUNCH_MAGNITUDE,
  CLOD_MAX_LIFE_MS,
  CLOD_PIVOT_DIRS,
  CLOD_PIVOT_MAGNITUDE,
  CLOD_SPAWN_OFFSET_TILES,
  churnStamps,
  makeChurnState,
  makeScuffState,
  pivotScuffStamp,
  resetChurn,
  resetScuff,
  stepChurn,
  stepPivotScuff,
  turnDelta,
  type ChurnEvent,
  type ChurnState,
  type ScuffState,
} from './units/ground-churn';
import {
  addWear,
  createWear,
  wearWeight,
  WEAR_HALF_LENGTH_TILES,
  WEAR_HALF_WIDTH_TILES,
  type WearClass,
  type WearState,
} from './units/ground-wear';
import {
  makeVehicleWeightArrays,
  stepVehicleWeight,
  MAX_DRAWN_OFFSET_TILES,
  type HullCorners,
  type VehicleWeightArrays,
  type VehicleWeightInput,
  type VehicleWeightParams,
} from './units/vehicle-weight';
import {
  makeRunningGearState,
  resetRunningGear,
  stepRunningGear,
  type RunningGearInput,
  type RunningGearState,
} from './units/running-gear';
import {
  bindRunningGear,
  releaseRunningGear,
  runningGearBinding,
  writeRunningGearUniforms,
} from './units/running-gear-binding';
import { conformHull, type HullConform, type HullConformInput } from './units/vehicle-conform';
import { vehicleWeightParamsFor } from './units/vehicle-weight-params';
import { footprintCentre } from './units/footprint';
import { GARRISON_FLOOR_INSET_TILES, GARRISON_FLOOR_THICKNESS_TILES, keptWallAbove, keptWallHeight, lowestSlabBottom, topFloorLevel } from './units/cut-rim';
import {
  CUT_BAND_TILES,
  CUT_HEIGHT_TILES,
  CUT_RIM_WALL_TILES,
  CUT_ROOF_FALLBACK_TILES,
  CUT_SELECT_RADIUS_TILES,
  CutawayTable,
  footprintDistance,
  garrisonCutKey,
  garrisonCutRadius,
  garrisonStations,
  writeCutVolumes,
  type CutTrigger,
  type CutVolume,
} from './units/building-cutaway';
import {
  BuildingCutMaterials,
  createCutMaskMaterials,
  createCutUniforms,
  cutColorsFor,
  type CutMaskMaterials,
  type CutUniforms,
} from './units/cut-material';
import { DEFAULT_BUILDING_FIT, buildingFitScale, type FitScale } from './units/building-fit';
import {
  FX_RENDER_ORDER,
  COLLAPSE_FLASH_RENDER_ORDER,
  DECAL_PERSISTENT_RENDER_ORDER,
  DECAL_FADING_RENDER_ORDER,
} from './units/render-order';
import { unitIsDrawn, unitIsObserved } from './units/observed';
import { ownsRoute, routeLevelFor } from '../route-level';
import { GarrisonBannerBatch, bannerMatrix, bannerSpotFor } from './units/garrison-banner';
import type { BannerSpot } from './units/banner-placement';
import { heldBuildings, heldShown } from './units/held-building';
import { fireVisible } from './fire-visible';
import { arcHiddenUntil, hostileEffectVisible, structureBarVisible } from './versus-fog';
import { isBurstOnlyEvent } from './quiet';
import { ZoneBandBatch } from './units/zone-band';
import { SupplyRouteMesh, SUPPLY_ROUTE_CUT_COLOR_KEY, SUPPLY_ROUTE_OPEN_COLOR_KEY } from './supply-route';
import { ProxyBoxBatch, proxyBoxDims, type ProxyBoxEntry } from './units/proxy-box';
import {
  SILHOUETTE_COLOR_KEY_BY_SIDE,
  SILHOUETTE_FALLBACK_HEX_BY_SIDE,
  silhouetteSideIndex,
  createMeshSilhouetteMaterial,
  attachMeshSilhouette,
  detachMeshSilhouette,
  setSilhouetteOutlineZoom,
  isSilhouette,
  SILHOUETTE_OUTLINE_UNIFORM_KEY,
  SILHOUETTE_OUTLINE_PX,
} from './units/silhouette';
import { infantrySmokeOutlinePx, wearsSmokeOutline } from './units/smoke-outline';
import {
  loadMeshUnitTemplate,
  roleMergeOn,
  instantiateMeshUnit,
  disposeMeshUnitEntity,
  disposeMeshUnitTemplate,
  meshTemplateEnvMaterials,
  liftWoundedMeshTemplate,
  type MeshUnitTemplate,
  type MeshUnitEntity,
} from './units/mesh-unit';
import { surfaceAlong as surfaceAlongRoot, worldGeometryOf as worldGeometryOfRoot } from './units/building-geometry-read';
import { holdBuildingTemplateOnGpu, holdMeshTemplateOnGpu, neutraliseGeometry, holdVehicleTemplateOnGpu, patchBuildingGeometry, rebuildHeldOnContextRestore, type DroppedMesh } from './units/mesh-geometry-hold';
import { advanceMeshClipFades, applyMeshClip } from './units/mesh-clip';
import { pickMeshVariant } from './units/mesh-variant';
import {
  meshYawFromFacing,
  MESH_UNITS_PER_TILE,
  MESH_SCALE,
  resolveMeshMotionClip,
  gaitTimeScale,
  hashEntityId,
  isLocomotionClip,
  type LocomotionClip,
} from './units/mesh-anim';
import type { ClipName } from '../sheet';
import {
  gltfLoader,
  setDracoDecoderPath,
  disposeGltfLoader,
  hasColdTextures,
  warmColdTextures,
  type ImageDecoder,
} from './units/gltf-loader';
import { stepTurretFacing } from './units/frame-state';
import {
  loadVehicleMeshTemplate,
  instantiateVehicleMesh,
  disposeVehicleMeshEntity,
  disposeVehicleMeshTemplate,
  vehicleShroudBounds,
  type VehicleMeshTemplate,
  type VehicleMeshEntity,
} from './units/mesh-vehicle';
import { kitLodIsFar, setKitDrawRange, setKitLod } from './units/vehicle-kit';
import { INFANTRY_KIT_ENABLED } from './units/infantry-kit';
import { SIDE_1_TEMPLATE_SUFFIX, templateKey, templateKitTiers } from './units/kit-template-key';
import { collectWorksObservers } from './works-observers';
import {
  attachConstructionClip,
  constructionClipY,
  disposeConstructionClip,
  type ConstructionClip,
} from './units/construction-clip';
import {
  loadBuildingMeshTemplate,
  wallTreatmentOf,
  instantiateBuildingMesh,
  disposeBuildingMeshTemplate,
  buildingSettleScale,
  type BuildingMeshTemplate,
} from './units/mesh-building';
import { wallSurfaceForBuilding } from './units/building-mesh-role';
import { StructureInstances, STRUCTURE_CHUNK_TILES_BUILDING, instanceableTemplate, lod1Active, structureChunkTilesFor } from './units/structure-instances';
import { INSTANCED_BUILDING_TYPES, isInstancedBuildingType } from './units/instanced-buildings';
import {
  applyBuildingDamageBand,
  buildingDamageBand,
  BuildingScarMaterials,
  isBurningBand,
  scarMixForBand,
  STRUCTURE_BURN_INTERVAL_MS,
  STRUCTURE_BURN_MAGNITUDE,
  STRUCTURE_BURN_PLUME_MS,
  WRECK_BURN_HEIGHT_FRACTION,
  WRECK_BURN_SECONDS,
} from './units/building-damage';
import { GunOutVariants, applyGunOut, vehicleGunOutDrawn } from './units/gun-out';
import { VehicleInstances, collectVehicleParts, releaseVehicleParts, syncVehicleParts, vehicleKeepsGearOnClone, type GearDraw } from './units/vehicle-instances';
import {
  GUN_OUT_FIRE_EMITTER_ID,
  GUN_OUT_FIRE_INTERVAL_MS,
  GUN_OUT_FIRE_LIFT_TILES,
  GUN_OUT_FIRE_REACH_TILES,
  GUN_OUT_FX_SALT,
  GUN_OUT_PUFF_EMITTER_ID,
  GUN_OUT_PUFF_INTERVAL_MS,
  GUN_OUT_PUFF_MAGNITUDE,
  GUN_OUT_PUFF_LIFT_TILES,
  GUN_OUT_PUFF_REACH_TILES,
  gunOutFireMagnitude,
  gunOutFireThrows,
  gunOutWindow,
  liftShiftTiles,
  type GunOutFxWindow,
} from './units/gun-out-fx';
import {
  VEHICLE_BAND_CLEAN,
  VehicleScarMaterials,
  applyVehicleDamageBand,
  vehicleDamageBand,
  vehicleDrawnBand,
  vehicleScarMixForBand,
  vehicleTakesDamageStates,
} from './units/vehicle-damage';
import { TeamMaskSlots, VehicleTeamMaterials, setInsigniaPass, setTeamMaskPass } from './units/team-mask';
import { InsigniaShared, insigniaHiddenAt } from './units/insignia';
import { insigniaFrameOf } from './units/insignia-frames';
import { TEXTURED_BUILDING_TYPES } from './units/textured-building';
import { TEXTURED_VEHICLE_TYPES } from './units/textured-vehicle';
import { TEXTURED_INFANTRY_TYPES } from './units/textured-infantry';
// GH-1223: the one door into presentation-only physics (`tools/physics_fence.mjs`).
import { RagdollSystem, type RagdollDeath } from './physics/ragdoll-system';
import type { StaticBox } from './physics/ragdoll-world';
import {
  beginMeshDeath,
  settleMeshDeath,
  stepMeshDeath,
  pushMeshWreck,
  updateMeshWrecks,
  endMeshDeathFade,
  beginMeshDeathFade,
  type DyingMeshUnit,
  type MeshWreck,
  type MeshDeathEnv,
} from './units/mesh-death';
import { beginVehicleDeath, settleVehicleDeath, stepVehicleDeath, type DyingVehicle } from './units/mesh-vehicle-death';
import { ProgramWarmer, programWarmOn } from './units/program-warm';
import { beginMeshEvac, stepMeshEvac, type DepartingMeshUnit } from './units/mesh-evac';
import type { MeshFaction } from './units/mesh-role';
/** Re-exported so `app` can name the side a mesh unit fights for without
 *  importing anything under `three/units/` directly. TYPE ONLY: it is erased
 *  at compile time, so it cannot pull three.js back into the main chunk --
 *  the regression this entry point exists to prevent. */
export type { MeshFaction } from './units/mesh-role';
import { decalGroundY, groundWorldY } from './ground-height';
import { tileHash } from '../tile-hash';
import { computeFog, isFogVisible, type FogInput } from './fog';
import { ShroudTexture } from './shroud-texture';
import { hazeRadiance, hazeReferenceLevel, hazeAmountOps, HAZE_FORWARD } from './haze';
import { FlipbookFx, flipbookSupersedes } from './units/flipbook-fx';
import { ejectaJets, ejectaJetSpawns, ejectaSurgeSpawns, jetsBody } from './ejecta-jets';
import { NodeSoftDepthCopy, SoftDepthSnapshot } from './soft-depth';
import { FogOfWarPass } from './fog-pass';
import { FOG_OFFMAP_FADE_TILES, FogUniforms, type FogPassLike } from './fog-spec';
import { fogDim, fogFloored } from './fog-ops';
import { AO_MATHS, BLOOM_MATHS, OUTPUT_MATHS, READBACK_MATHS } from './output-maths';
import {
  RAIN_SPLASH_KEY,
  RAIN_STREAK_KEY,
  RAIN_SUN_KEY,
  rainLight,
  rainQualityOf,
  rainShadowMapSize,
  type RainLight,
} from './weather';
import { RainBatch } from './units/rain-batch';
import { rainColour } from './units/rain-maths';
import { SmokeMesh } from './smoke-mesh';
import { perTileYawFor } from './units/run-direction';
import { drawBlockedMask } from './terrain/draw-mask';
import { crownIsEmpty, crownMask, liftCrowns, unterraceCrowns } from './terrain/crown';
import { TrailMesh, collapsedRouteLevel, type TrailInstanceInput } from './trail-mesh';
import { ORDER_GROUND_COLOR_KEY } from '../order-ground';
import { TunnelProps, type TunnelPropsInput, type TunnelRouteView } from './tunnel-props';
import { TunnelXray, XRAY_COLOR_KEYS, XRAY_STEP, type XrayRoute } from './tunnel-xray';
import {
  trackKindFor,
  stepTrackAccum,
  trackStampCenters,
  MAX_PLAUSIBLE_TRACK_STEP_TILES,
  STAMP_SPACING_TILES,
  TRACK_FOOTPRINT,
} from './vehicle-tracks';
import {
  billboardPoint,
  objectiveZoneCorners,
  RANGE_FILL_DESATURATE,
  rangeFillAlphaFor,
  envelopeRangesTiles,
  RANGE_ARC_ALPHA,
} from './units/overlay-geometry';
import {
  OverlayBatch,
  NumeralBatch,
  ChevronBatch,
  STRIPE_COLOR_KEY,
  unitOverlayRadiusPx,
  hpBarColorKey,
  orderMarkerSize,
  ORDER_MARKER_TTL,
  queuedRouteLegs,
  ROUTE_LINE_WIDTH_PX,
  ROUTE_LINE_ALPHA,
  ROUTE_NODE_RADIUS_PX,
  ROUTE_NODE_ALPHA,
  HP_BG_COLOR_KEY,
  WORLD_HALO_COLOR_KEY,
  WOUND_OWN_COLOR_KEY,
  woundRingHex,
  SUPPRESSION_COLOR_KEY,
  OVERLAY_ACCENT_COLOR_KEY,
  BADGE_TEXT_COLOR_KEY,
  objectiveZoneColorKey,
  objectiveZoneFallbackColor,
  objectiveZonePulse,
  objectiveZoneDashed,
  OBJECTIVE_ZONE_DASH_TILES,
  OBJECTIVE_ZONE_HALO_INSET_TILES,
  OBJECTIVE_ZONE_HALO_COLOR_KEY,
  OBJECTIVE_ZONE_HALO_FALLBACK,
  OBJECTIVE_ZONE_STROKE_INSET_TILES,
  AIR_SHADOW_COLOR_KEY,
  suppressionBarVisible,
  buildingIntegrityColorKey,
  MOBILITY_KILL_COLOR_KEY,
  CHARGE_RING_TRACK_COLOR_KEY,
  CHARGE_RING_FILL_COLOR_KEY,
  CHARGE_RING_FILL_FALLBACK_COLOR,
  tileRadiusToEllipsePx,
  cachedDesaturate,
  cachedHexToLinear,
  hpBarVisible,
  REFUGE_RING_TILES,
  AURA_RING_COLOR_KEY,
  AURA_RING_FALLBACK_COLOR,
  AURA_TUNNEL_RING_COLOR_KEY,
  AURA_TUNNEL_RING_FALLBACK_COLOR,
  PAD_INVALID_COLOR_KEY,
  PAD_INVALID_FALLBACK_COLOR,
  PAD_ALPHA,
  PAD_INVALID_ALPHA,
  PAD_LINE_WIDTH_PX,
  padGridLines,
  drawAuraRing,
  REFUGE_RING_COLOR_KEY,
  REFUGE_RING_FALLBACK_COLOR,
  REFUGE_RING_EDGE_COLOR_KEY,
  REFUGE_RING_EDGE_FALLBACK_COLOR,
  REFUGE_RING_STYLE,
  REFUGE_RING_EDGE_STYLE,
  REFUGE_RING_EDGE_ALPHA,
  aimRingSpecs,
  haloStyleOf,
} from './units/overlays';
import { paletteHex } from './palette-hex';
import {
  envelopeDraws,
  GROUP_DESTINATION_MARGIN_TILES,
  groupRoutes,
  primaryRingHex,
  selectionPrimary,
  type UnitRoute,
} from './units/group-overlays';
import { GroundPing } from './units/ground-ping';
import {
  ELLIPSE_BY_TYPE,
  HP_BAR,
  RING_CLASS_OVERRIDE,
  SELECTED_RING_SCALE,
  TEAM_RING,
  WOUND_RING,
  WOUND_RING_SCALE,
  ringClassOf,
  ringRadiusFor,
} from './units/readability';
import { bleedFractionOf, setWoundedLift, type BleedRead } from './units/wounded-read';
import { SelectionRingBatch } from './units/selection-ring';
import { capTextureSize } from './units/texture-cap';
import { widenTreeForWebGpu } from './units/webgpu-vertex-format';
import { buildInventory, type MemoryInventory } from './memory-inventory';
import { CONTACT_MARK, contactHaloTriangles, contactScale, contactShapeOf, contactTriangles } from './units/contact-marks';




/**
 * GH-2017: the instanced types whose full-art textures `loadBuildingMesh` uploads at load when an own-bake LOD1 twin draws in
 * its place below zoom 2 (`uploadTemplateTextures`). The shanty only: before its twin it was drawn at zoom 1 and so uploaded,
 * and this keeps its memory where it was (`pnpm perf:memory`, M3 Pro Metal: decoded bitmaps and GPU ledger at dev's level on
 * all three walk missions). The HOUSE has the same shape since GH-974 and is left out on purpose: measured with it in, every
 * mission traded 16 MiB of bitmaps for 22 MiB of GPU, and umm_zeitoun's GPU ledger is the tight budget (983 of 1,015 with it,
 * 960 without). A cold full art (decoded only on the first zoom past 2) would save both, and is not this change.
 */
const UPLOAD_FULL_ART_AT_LOAD: ReadonlySet<string> = new Set(['shanty']);

/** The mortar barrage's profile index: the ONE renderer-side copy of tuning.ts `FS_MORTAR_BARRAGE`, pinned by
 *  `munitions.test.ts` against the sim's constant. */
const FS_MORTAR_BARRAGE = SUPPORT_PROFILE.mortar_barrage;
/** GH-1197 P5: the rubble showcase's two collapses hash as these (no real structure has an index this high; times 64
 *  plus a salt it stays under 2^22, where `tileHash` is exact). */
const RUBBLE_SHOWCASE_ID_BASE = 60000;
/** GH-1223: the ragdoll showcase's team, its deaths (sim tick, tiles east of the site) and the ids its hashes use (no
 *  sim entity has an index this high). 292 ticks is 14.6 s: 0.4 s into its fall at the scenario's tick 300. */
const RAGDOLL_SHOWCASE_TYPE = 'inf_squad';
const RAGDOLL_SHOWCASE_DEATHS: readonly { tick: number; dx: number }[] = [
  { tick: 0, dx: -1 },
  { tick: 292, dx: 1 },
];
const RAGDOLL_SHOWCASE_ID_BASE = 60_100;

/** GH-1197 P3: the direct-fire classes whose hit on a building throws masonry from the hit face (the coordinator's
 *  ruling Q2): one explosive round per shot. Small arms and the HMG keep today's centroid puff; indirect rounds add
 *  nothing at the building (their landing throws its own); a charge is `eod_breach`. */
const HIT_FACE_CLASSES: ReadonlySet<number> = new Set([
  WEAPON_CLASS.apfsds,
  WEAPON_CLASS.autocannon,
  WEAPON_CLASS.atgm,
  WEAPON_CLASS.rpg,
  WEAPON_CLASS.heat,
  WEAPON_CLASS.he,
]);

/** GH-1197: a loaded weapon's munition, its reach read off the weapon the sim built from the unit JSON
 *  (`splash_tiles`, or the bomblets' for a cluster round). Null for no weapon or one the table does not map. */
/** GH-1223: the killer latch key for a support call (by its profile: a barrage is the mortar class) or a charge. */
function batchActKey(e: { kind: 'strike'; profile: number } | { kind: 'chargeDetonated' }, reported: Set<number>): string | null {
  if (e.kind === 'chargeDetonated') return LATCH_PLACED_CHARGE;
  const kind = supportKindForProfile(e.profile, reported);
  return kind === null ? null : SUPPORT_LATCH[kind];
}

function weaponMunition(wp: WeaponStats | undefined): Munition | null {
  if (wp === undefined) return null;
  return munitionForWeapon(wp.id, fx.toNumber(wp.splash), wp.submunitions ? fx.toNumber(wp.submunitions.splash) : 0);
}

/** GH-1197: the first weapon of a type that maps to a munition of `cls`-class weapons (a kamikaze's warhead,
 *  a swarm's bomblet, a demolition team's charge). */
function typeMunition(weapons: readonly WeaponStats[], cls?: number): Munition | null {
  for (const w of weapons) {
    if (cls !== undefined && w.cls !== cls) continue;
    const m = weaponMunition(w);
    if (m !== null) return m;
  }
  return null;
}
const CARRIER_SMOKE_RANGE_SQ_TILES = 5242880 / 65536; // tuning.ts SMOKE_RANGE_SQ, 80 tile^2

/** Recoil/flinch decay durations, seconds -- redeclared from `renderer.ts`'s
 *  own `RECOIL_SECONDS`/`FLINCH_SECONDS` (private, unexported) rather than
 *  imported, the same reason everything else redeclared from `renderer.ts`
 *  in this backend is: importing from it would pull pixi.js into this
 *  module's graph. Owned here rather than `frame-state.ts` because draining
 *  `recoilT`/`flinchT` toward 0 is a once-a-frame, cross-entity operation
 *  (`drainTimers` below, mirroring `PixiRenderer.frame()`'s own
 *  top-of-frame drain, `renderer.ts:1882-1888`), not the per-entity decision
 *  `entityFrame` makes with the already-drained value. */
const RECOIL_SECONDS = 0.15;
const FLINCH_SECONDS = 0.18;

/** Snapshot S4 (D4): how many settled wrecks or bodies `consumeSettledInfantry` / `consumeSettledVehicles`
 *  build in one frame. Each clones a skinned figure or a hull, and a long match can have hundreds dead
 *  before a rejoin; spread over a few dozen frames they cost nothing visible, in one they are a hitch. */
const SETTLE_PER_FRAME = 24;

/**
 * Mesh-vehicle recoil, a genuine 3D shove -- distinct from the billboard
 * path's screen-pixel `RECOIL_PX_VEHICLE`/`RECOIL_PX_SOFT` (`frame-state.ts`),
 * which exists to nudge a flat sprite a few pixels because Pixi has no real
 * depth. A mesh vehicle has real geometry and a real camera distance, so
 * these are authored in WORLD TILE UNITS -- they read as a consistent shove
 * at any zoom, the same reason `AIR_LIFT_PX` was converted to a real world-Y
 * offset instead of staying a screen nudge (`frame-state.ts`'s own doc
 * comment on `AIR_LIFT_PX`). Judgement calls, not measured: eyeballed at
 * gameplay zoom (2-4) against a firing `mbt_lavi`.
 *
 * Both the hull shove and the turret's own independent kick scale by
 * `recoilPower` (0..1, `firePower(weapon)` at the shot) -- `gun_120`
 * (`apfsds`, penetration 1300 + damage 520) resolves to ~0.98, effectively
 * the maximum below; `coax_mg` (`hmg`, penetration 20 + damage 35, weight 55
 * under `firePower`'s own 100 floor) resolves to EXACTLY 0, so a coax burst
 * still advances `recoilT`/`recoilDir` (fired) but produces zero hull shove
 * and zero turret kick -- not "a smaller shove", none at all. That is not a
 * clamp bug: a coax MG is an internal mechanism with no meaningful external
 * recoil on a 60-tonne hull, so "the coax MG does not shove the tank like
 * the main gun does" is satisfied at its natural, unclamped extreme.
 */
const MESH_HULL_RECOIL_TILES = 0.16;
/** Hull nose-up pitch at full `recoilPower`, radians (~3.4 deg) -- the tank
 *  visibly rocks back onto its rear road wheels under the main gun, not just
 *  translates.
 *
 *  Since WP-A1.3 (R-K) this is one more term in the hull's PITCH SUM
 *  (terrain + weight + recoil), composed in the hull's own frame by
 *  `updateVehicleMeshes`: yaw, then pitch about the hull's lateral axis
 *  (mesh-local Z), then roll about its longitudinal axis (mesh-local X). So
 *  it lifts the nose by the same amount whichever way the hull faces.
 *
 *  What it did before, measured, and what this comment used to claim the
 *  opposite of: it was written to `root.rotation.x` with the yaw on
 *  `rotation.y`, and three.js's default 'XYZ' order composes that as
 *  `Rx(pitch) * Ry(yaw)` -- the tilt taken about the WORLD X axis AFTER the
 *  yaw, not about the hull's own. At full power the nose lift (the world Y
 *  of the hull's unit forward vector) was 0.00000 at facings 0 and 0.5 --
 *  the whole 3.4 deg went into a roll -- -0.05996 at facing 0.25 (nose
 *  DOWN) and +0.05996 at facing 0.75. Nobody saw it because it is 3.4 deg
 *  for 0.4 s on a one-shot.
 *
 *  Still pitch only, and still nose-UP whatever bearing the round left on:
 *  a turret fired over the side rocks the hull back along its own length
 *  rather than rolling it. That is the recoil's shipped intent kept, now in
 *  the right frame; decomposing it by the shot's bearing would be a new
 *  behaviour, not this fix. */
const MESH_HULL_PITCH_RAD = 0.06;
/** The turret's own kick, independent of the hull -- the barrel visibly
 *  recedes into the mantlet along whatever bearing it is CURRENTLY aimed
 *  along (not necessarily the hull's own facing), in ROOT-LOCAL units
 *  (`MESH_UNITS_PER_TILE` per tile, the space `turretPivot.position` lives
 *  in) -- see `updateVehicleMeshes`'s own turret-kick block for the axis
 *  derivation. Smaller than the hull shove: the barrel is the part that
 *  actually recoils on a real gun, but a shove this size on top of the
 *  hull's own translation would read as the turret flying off its mount
 *  rather than kicking.
 */
const MESH_TURRET_RECOIL_TILES = 0.11;
/** E6 chunk C: a carrier with no turret pivot to read the muzzle from draws its beam from this far
 *  above the hull centre, tiles (about 4.5 m: the Remetz's roof module). A fallback, not a measurement. */
const BEAM_FALLBACK_HEIGHT = 1.5;
/** How far behind the carrier's centre, tiles, the `beam_vent` puffs leave (its power module). */
const BEAM_VENT_BACK_TILES = 0.6;
/**
 * Barrel-tip distance BEYOND a mesh vehicle's own `turret_pivot`, tiles --
 * `onFire` uses this to anchor the muzzle flash/tracer origin at the
 * turret's own current world position plus this much further along its
 * bearing, rather than at the hull centre plus a flat guess
 * (`barrelLen`, `onFire`'s own local, still used for a unit type with no
 * mesh turret pivot). `turret_pivot` sits at the mantlet/turret-ring, not
 * the muzzle -- a real gun tube extends visibly beyond it -- but no export
 * pipeline (`tools/export_mesh_vehicle.py` et al.) tags a muzzle point
 * specifically, so this is an estimate, not read from authored data: smaller
 * than the pre-existing 0.8-tile hull-centre guess, since the pivot itself
 * is already offset forward from the hull's own origin.
 */
const MESH_TURRET_MUZZLE_TILES = 0.5;
/**
 * Main-rotor spin rate for a `rotor_pivot`-carrying mesh vehicle (`heli_peten`
 * today), radians/second -- `updateVehicleMeshes`'s own rotor-spin block.
 * `render_apache.py`'s sprite rig had to bake spin into geometry (four
 * `idle` phases at 22.5 deg, exploiting a 4-blade rotor's own 90-degree
 * rotational symmetry, and deliberately no `fire` clip because a fixed pose
 * "would freeze the rotor the instant it fires" -- that file's own
 * docstring) precisely because a sprite has no pivot of its own to spin
 * independently of a clip. A mesh does: this constant drives the pivot
 * directly, every frame, regardless of clip or firing state, so none of
 * that sprite-side constraint applies here.
 *
 * One full turn every ~1 second (2*PI rad/s) -- a judgement call, not
 * measured (this pipeline's own convention for an unmeasured constant, see
 * `MESH_HULL_RECOIL_TILES`'s own doc comment): fast enough to read as an
 * energetic idle rotor at gameplay zoom, slow enough that a 60 fps
 * continuous rotation never strobes or reads as static. Not tied to the
 * real AH-64's own ~289 RPM main-rotor speed, which would be a blur at any
 * sprite-scale render and is not what this constant is trying to reproduce.
 */
const ROTOR_SPIN_RAD_PER_SEC = Math.PI * 2;

/**
 * Particle draw layers -- mirrors `renderer.ts`'s own private
 * `FX_LAYER_BELOW`/`FX_LAYER_ABOVE`/`fxLayerIndex` (redeclared for the same
 * pixi.js-import reason as everything else redeclared from `renderer.ts`).
 * `FX_LAYER_BELOW` routes to `particleInstancerBelow` (real occlusion
 * against units/terrain); `FX_LAYER_ABOVE` routes to `particleInstancerAbove`
 * (unconditional, matching Pixi's own `fxAboveG`) -- see `units/fx.ts`'s own
 * top comment, "The `above_units` split (B3.14)", for the full reasoning.
 *
 * Widened from two values to four for `additive` (the dead-schema-field
 * fix -- see `units/fx.ts`'s `createParticleMaterial`'s own doc comment for
 * the full reasoning, INCLUDING why this is a fragment-alpha-pinned opaque
 * "hot core" rather than a GPU `AdditiveBlending`/summing pass -- the
 * mechanism is not literally additive despite the field's name): blending
 * (and, here, alpha handling) is a whole-material state, so an additive
 * particle layer needs its OWN `ParticleInstancer`/draw call, not merely a
 * flag `writeParticleInstances` could carry per-instance. `layerIdx` here
 * is `ParticleSystem`'s own per-particle routing key (`Uint8Array`, plenty
 * of headroom past 4) -- entirely independent of `Object3D.renderOrder`
 * (`render-order.ts`), which is a different number space for a different
 * purpose; the two axes are combined only at each `ParticleInstancer`'s own
 * construction (`particleInstancerBelow`/`Above`/`BelowAdditive`/
 * `AboveAdditive` below).
 */
const FX_LAYER_BELOW = 0;
const FX_LAYER_ABOVE = 1;
const FX_LAYER_BELOW_ADDITIVE = 2;
const FX_LAYER_ABOVE_ADDITIVE = 3;
/** `additive` is read per PARTICLE LAYER (`ParticleSpec.additive`), not per
 *  emitter -- `fire_apfsds`'s own hot core/flare are additive while its
 *  shockwave ring, dust wash and drifting smoke are not, all under one
 *  `above_units` emitter. Callers already have both the emitter's `layer`
 *  string and the specific `ParticleSpec` layer in hand at every spawn call
 *  site, so this takes both rather than either alone. */
function fxLayerIndex(layer: string | undefined, additive: boolean): number {
  const above = layer === 'above_units' || layer === 'sky';
  if (additive) return above ? FX_LAYER_ABOVE_ADDITIVE : FX_LAYER_BELOW_ADDITIVE;
  return above ? FX_LAYER_ABOVE : FX_LAYER_BELOW;
}

/** `setDebugLayerVisible`'s worker: flips `.visible` on every object it is
 *  given and reports how many really existed. Nullable entries are skipped
 *  rather than rejected -- a layer whose mesh has not been built yet (no
 *  terrain, no silhouette for this sheet) is a legitimate zero, and the
 *  PIXEL delta is what the gate judges either way. */
function setObjectsVisible(visible: boolean, ...objects: readonly (THREE.Object3D | null | undefined)[]): number {
  let n = 0;
  for (const o of objects) {
    if (!o) continue;
    o.visible = visible;
    n++;
  }
  return n;
}

/**
 * The `magnitude` value that makes `ParticleSystem.spawn`'s internal size
 * scale (`0.75 + magnitude * 1.25`) equal exactly 1 -- so `spawnFlatFx`
 * below can pass a `size_px` that becomes the drawn radius directly, rather
 * than one pre-divided by an arbitrary scale factor. See `spawnFlatFx`'s own
 * doc comment for the rest of the reasoning.
 */
const FLAT_FX_MAGNITUDE = 0.2;

/**
 * How far behind the hull, in tiles, `updateVehicleAmbientFx` anchors each
 * effect -- see `vehicleFxAnchor`'s (`units/vehicle-fx.ts`) own doc comment
 * for why the anchor moves at all. Dust sits further back than exhaust: it
 * is kicked up by the rear road wheels/tracks reaching the ground behind the
 * hull, where exhaust vents from the engine deck, closer to the hull itself.
 */
const VEHICLE_DUST_OFFSET_TILES = 0.55;
const VEHICLE_EXHAUST_OFFSET_TILES = 0.35;
/** Pass C2/C4 (P3): the damage smoke rises from the engine deck too, a
 *  touch nearer the hull's middle than the exhaust pipe. */
const VEHICLE_DAMAGE_SMOKE_OFFSET_TILES = 0.2;
/** One thin puff every 300 ms of sim time: a wisp, not a fire. */
const VEHICLE_DAMAGE_SMOKE_INTERVAL_MS = 300;
const VEHICLE_DAMAGE_SMOKE_MAGNITUDE = 0.3;

/**
 * How often (in ms) `updateVehicleAmbientFx` calls `particleSystem.spawn`
 * for a single IDLING vehicle's exhaust, one accumulator per entity
 * (`vehicleExhaustAccumMs`). `vehicle_exhaust.json`'s own `emit_over_ms` is
 * set to MATCH it, so successive spawn windows tile back-to-back with no gap
 * and no overlap -- a continuously trickling plume built from repeated
 * bursts, not a visibly popping one. "Thinner, slower" than dust per the
 * brief this effect was built against, not merely a smaller particle count.
 *
 * DUST has no constant here any more (WP-A1.3, R-O): its cadence is
 * `vehicleDustIntervalMs(speed, accelFraction)` (`units/vehicle-fx.ts`),
 * which reads exactly the old 250 ms at the 1.0 tiles/s reference speed,
 * longer for a crawl and shorter at speed, floored at
 * `VEHICLE_DUST_MIN_INTERVAL_MS` (150). `vehicle_dust.json`'s `emit_over_ms`
 * stays 250, so above the reference speed successive windows overlap and
 * below it they leave gaps -- which is what a denser and a sparser plume
 * are.
 */
const VEHICLE_EXHAUST_INTERVAL_MS = 500;

/** The foliage sway clock (seconds) a minimap ground photograph is taken at, so the memo never depends on when it was retaken. */
const GROUND_PHOTO_SWAY_S = 0;

/**
 * The ceiling every elapsed-time reading in `frame()` is clamped to
 * (`frameDtMs`/`frameDtSeconds`), matching `PixiRenderer.frame()`'s own
 * `dtSeconds` clamp (`renderer.ts:1880`): a tab returning from the
 * background, or a frame that waited on a 5-second GLB load, catches up in
 * one bounded step instead of a huge stride.
 *
 * It MUST stay below the smallest interval either accumulator can be asked
 * for -- `VEHICLE_EXHAUST_INTERVAL_MS` above and the dust floor
 * `VEHICLE_DUST_MIN_INTERVAL_MS` (150, `units/vehicle-fx.ts`) -- and that is
 * a load-bearing coupling rather than a coincidence -- see
 * `updateVehicleAmbientFx`'s own "the ceiling is load-bearing" section for
 * the measurement. A ceiling at or above an interval lets one frame bank
 * more than one spawn's worth of credit, and the accumulator spends credit
 * at one spawn per FRAME, so emission stops being a function of elapsed
 * time for as long as the backlog lasts.
 */
const FRAME_DT_CEILING_MS = 100;

/**
 * Fixed `magnitude` for `vehicle_exhaust`'s `spawn()` call -- unlike dust,
 * which scales with ground speed (`vehicleDustMagnitude`), idle exhaust has
 * no speed to scale against (`nextVehicleMoving` only reaches this branch
 * once speed has settled near 0) and reads as a steady, thin plume rather
 * than one that pulses. 0.4 keeps it visibly present without competing with
 * `FLAT_FX_MAGNITUDE`'s "just big enough to read as one puff" tier below.
 */
const VEHICLE_EXHAUST_MAGNITUDE = 0.4;

/**
 * Phase C: vertex budget for `OverlayBatch`, the shared overlay tier
 * (`units/overlays.ts`'s own top comment). Sized off `sim.capacity` at
 * construction (`ThreeRenderer`'s own field init below), not a bare
 * constant -- every living entity can draw an HP bar (2 rects = 12
 * vertices) and a suppression bar (1 rect = 6) unconditionally, plus a
 * selection ring (`OVERLAY_RING_SEGMENTS` * 6 = 96) or a badge fan
 * (`OVERLAY_RING_SEGMENTS` * 3 = 48) when selected/grouped. 200 vertices per
 * entity is comfortable headroom over that worst case (12 + 6 + 96 = 114)
 * with room left for order markers, the tutorial ring and the hover
 * highlight, which are few and singular rather than per-entity. Past this,
 * `OverlayBatch` silently drops the newest pushes rather than growing --
 * the same trade `PARTICLE_CAPACITY`/`TRACER_CAPACITY` already accept.
 */
const OVERLAY_VERTICES_PER_ENTITY = 200;

/** The maximum-reach hoop's alpha -- the one band of the range envelope
 *  Task 16 kept as a stroke. It is the faintest thing in the shape on
 *  purpose: maximum range is where a weapon can still reach and is no longer
 *  expected to hit, so it is a boundary worth seeing and not worth reading a
 *  distance off, which is the effective-range arc's job.
 *
 *  **0.22, not the 0.28 it drew at before Task 16.** The first cut of this
 *  work carried the old number forward on the grounds that this band was not
 *  being redesigned, which was wrong by omission: the hoop no longer sits on
 *  bare ground. The fill's tint now runs underneath it out to effective
 *  range, so the same alpha reads louder than it used to against a lighter
 *  neighbour -- and the brief's own Step 3 had specified 0.22 for exactly
 *  that reason, designed together with the fill rather than beside it.
 *  Nothing measured contradicts it. */
const MAX_RANGE_HOOP_ALPHA = 0.22;

/**
 * A decal's presentation seed in `[0, 1)`: `tileHash` of the stamp's centre
 * quantised to eighths of a tile, with the kind folded into the second
 * coordinate so a crater and the scorch stamped over it never share a
 * wobble. Presentation only -- nothing here reaches the sim.
 */
/** GH-1892: the class a shell kind's crater falls back to when its round carries no munition. */
const SHELL_KIND_CRATER_CLASS: Readonly<Record<ShellKind, MunitionClassId>> = {
  mortar: 'mortar',
  rocket: 'heavy_artillery',
  grenade: 'grenade',
  bolt: 'direct_he',
  rifle: 'direct_he',
  mg: 'direct_he',
};

/** GH-1892: how steeply a shell kind arrives (`crater-shape.ts`): an arcing kind by its flight, a flat one direct. */
function shellArrivalDeg(kind: ShellKind): number {
  if (!SHELL_PROFILES[kind].indirect) return ARRIVAL_ELEVATION_DEG.direct;
  if (kind === 'mortar') return ARRIVAL_ELEVATION_DEG.mortar;
  if (kind === 'grenade') return ARRIVAL_ELEVATION_DEG.grenade;
  return ARRIVAL_ELEVATION_DEG.rocket;
}

function decalSeed(kind: DecalKind, x: number, z: number): number {
  return tileHash(Math.floor(8 * x), Math.floor(8 * z) + 977 * DECAL_KIND_INDEX[kind]);
}

/**
 * E6 (GH-274) chunk C: one laser carrier weapon slot's presentation state. The look's envelopes
 * (`beam-look.ts`), the events that arrived since the last frame, the last end the beam held (a
 * `struck` spark and a break's fade both need a point after the target has gone), and what was
 * drawn last frame.
 */
interface BeamSlotState {
  readonly look: BeamLookState;
  readonly out: BeamLook;
  pendingStruckMs: number | null;
  pendingLockout: boolean;
  haveEnd: boolean;
  endX: number;
  endY: number;
  endZ: number;
  drawn: boolean;
  /** What was drawn last frame, written in place (a live beam allocates nothing per frame);
   *  `rbLive` is false when nothing was. `beamDrawn` hands out a copy, so a caller keeps what it read. */
  readonly rb: BeamReadbackScratch;
  rbLive: boolean;
}

/** `BeamReadback` with its fields writable, one per beam slot. */
type BeamReadbackScratch = { -readonly [K in keyof BeamReadback]: BeamReadback[K] extends readonly [number, number, number] ? [number, number, number] : BeamReadback[K] };

function newBeamReadbackScratch(): BeamReadbackScratch {
  return {
    origin: [0, 0, 0], end: [0, 0, 0], ribbon: false, corePx: 0, coreAlpha: 0, sheathPx: 0, sheathAlpha: 0,
    targetGlowTiles: 0, lensGlowAlpha: 0, shimmerAmp: 0, focus: 0, pulse: 0,
  };
}

/** One beam's draw record, rewritten in place for `BeamBatch.add`. */
interface BeamDrawScratch {
  ox: number;
  oy: number;
  oz: number;
  ex: number;
  ey: number;
  ez: number;
  look: BeamLook;
}

/**
 * The road shoulder's bleached tone: `data/palette.json`'s `limestone.2`.
 * Named once so `rebuildTerrain`'s `uShoulderTone` uniform and
 * `decalGround`'s own copy (`terrain/decal-ground-tone.ts`'s
 * `DecalGroundSource.shoulder`, the decal pool's local-tone denominator)
 * resolve through the same key (and its palette hex as the fallback) rather
 * than two copies that could drift apart by a retyped literal.
 */
const SHOULDER_TONE_KEY = 'limestone.2';

/** The no-resolver colours for call sites whose palette key is chosen at run
 *  time (an emitter's own `light.color`, an HP ratio), so `overlayColor`'s
 *  key-derived default cannot stand in for them. Read from the palette like
 *  every other fallback (VR-08): `vfx.fire`, `scrub.0` (the HP bar's healthy
 *  green, whatever the ratio) and `gunmetal.1` (a building bar's top rung). */
export const FLASH_LIGHT_FALLBACK = paletteHex('vfx.fire');
/** GH-748: the flash-pool tag on a fire-support impact's light, which the
 *  `support-blast` debug layer zeroes. */
export const SUPPORT_BLAST_TAG = 'support-blast';
export const HP_BAR_FALLBACK = paletteHex('scrub.0');
export const BUILDING_BAR_FALLBACK = paletteHex(MOBILITY_KILL_COLOR_KEY);
/** The flat muzzle-smoke puff's palette key (polish VR-09). */
export const MUZZLE_SMOKE_KEY = 'limestone.7';

/** How strong a HOVER preview's envelope is, as a fraction of the same
 *  unit's envelope when it is selected. One multiplier over all three bands
 *  rather than three more tuned numbers: a preview is the same shape, said
 *  more quietly, and a selected unit must always be the louder of the two
 *  when the cursor is resting on one of its own. */
const PREVIEW_ENVELOPE_STRENGTH = 0.6;

/** The backblast's particle magnitude (`ParticleSystem.spawn`: size x0.75-2,
 *  count x0.5-1.4): mid-scale, so it reads beside the muzzle emitter's own. */
const BACKBLAST_MAGNITUDE = 0.4;
/** The Kornet's backblast off `atgm_cell`'s tube rear (unit polish, the
 *  approved proposal): the RPG's at 0.7 -- a tube-launched ATGM's launch
 *  charge is softer than a rocket leaving an open tube. */
const CREW_BACKBLAST_MAGNITUDE = BACKBLAST_MAGNITUDE * 0.7;
const SQUAD_UP = new THREE.Vector3(0, 1, 0);
const SQUAD_LATERAL = new THREE.Vector3();

/** GH-1226 S5: what the node ground's blend holds across rebuilds (`ThreeRenderer.groundBlendState`). */
interface GroundBlendState {
  /** The record installed on the legacy ground before its twin exists; its `field` is swapped, the object never is. */
  readonly record: HeightBlendRecord;
  readonly placeholder: THREE.Texture;
  /** The lazy module (`terrain/height-blend-texture`: the bake, the splice and the texture), once loaded; null before. */
  lib: typeof import('./terrain/height-blend-texture') | null;
  loading: boolean;
  /** The surface of the latest terrain build, so a bake that lands late reads the ground as it is now. */
  surface: TerrainSurface | null;
  data: HeightBlendFieldData | null;
  texture: THREE.Texture | null;
}

/** The control-group badge (WP-P4, PA-18), in overlay pixels -- the same
 *  zoom-scaled units every overlay here uses. The disc keeps the 7 it always
 *  had; the halo is a 1.5 px `shadow.1` edge; the numeral quad grows from
 *  10 x 12 to 12 x 14 now that it is visible at all, which puts a digit
 *  about 10 px tall inside a 14 px disc at zoom 1. */
const GROUP_BADGE_RADIUS_PX = 7;
const GROUP_BADGE_HALO_PX = 1.5;
const GROUP_NUMERAL_W_PX = 12;
const GROUP_NUMERAL_H_PX = 14;

export class ThreeRenderer implements Renderer {
  readonly camera: Camera = { x: 24, y: 24, zoom: 1 };
  selection: number[] = [];
  readonly unitGroup: Uint8Array;
  hoverEntity = -1;
  hoverStructure = -1;
  hoverCanGarrison = false;
  /** The friendly hover the range-ring preview draws for -- see `api.ts`'s
   *  own comment for why this is NOT `hoverEntity`, which stays the hostile
   *  hover the cursor hinting and the projected-fire panel read. */
  rangeRingPreview = -1;
  /** GH-113 / S-F: see `Renderer.aimFootprint`. The armed fire-support call's
   *  ring(s), per kind (`aimRingSpecs`), drawn in the overlay pass beside the
   *  refuge ring; `null` draws nothing. */
  aimFootprint: AimFootprint | null = null;
  /** Field works (#277 Task 9): see `Renderer.placementPreview`. Nothing in a
   *  capture sets it, so no golden frame draws it. */
  placementPreview: PlacementPreview | null = null;
  /** Field works: see `Renderer.auraRingPreview`. */
  auraRingPreview: readonly AuraRingView[] = [];
  /** S-F F2 C3: see `Renderer.supplyRoutes`. Held by `supplyRoute`, which
   *  rebuilds its one merged geometry on the next overlay pass when a NEW
   *  array arrives (the same array again is a no-op) and disposes the old. */
  get supplyRoutes(): readonly SupplyRouteView[] | null {
    return this.supplyRoute.current;
  }
  set supplyRoutes(routes: readonly SupplyRouteView[] | null | undefined) {
    this.supplyRoute.set(routes ?? null);
  }
  /** F4 (R3): see `Renderer.rallyMarks`. Drawn in the overlay pass beside
   *  the order markers, in their look, held at full strength while set. */
  rallyMarks: readonly RallyMarkView[] | null = null;
  objectiveZone: readonly number[] | null = null;
  objectiveZones?: readonly ObjectiveZoneView[];
  objectiveZoneState: 'held' | 'unheld' | 'contested' = 'held';

  /**
   * The legacy `WebGLRenderer`, built ONLY for the legacy path (`makeGlRenderer`). A node boot (`opts.gpu` asking for the
   * WebGPURenderer) never constructs one: two renderers over one scene graph share `light.shadow.map` (d75c79faa). Reach it
   * through `renderer`, which says so loudly if a legacy-only path runs on a node boot.
   */
  private glRenderer: THREE.WebGLRenderer | null = null;
  /** GH-943 P0: the node `RenderBackend` once `init` has built it, else null (legacy, or before init). */
  private nodeBackend: RenderBackend | null = null;
  /**
   * GH-943 P2 (T1): the node backend's material twin factories (`RenderBackend.materials`), taken when `initNodeBackend` builds it;
   * null on a legacy boot. Held apart from the backend so a spec can hand a renderer a stub kit (production never sets it otherwise).
   */
  private nodeMaterialKit: MaterialKit | null = null;
  /** GH-943 P2 (T1): legacy material -> its node twin, one twin per legacy object (`adoptNodeMaterials`). */
  private readonly nodeTwins = createTwinCache();
  /**
   * GH-943 P3 (T1): subtrees whose materials were swapped since the last node render (`queueNodeAdoption`), adopted at the top of
   * the next one (`flushNodeAdoption`). Empty on a legacy boot: the queue's node-only guard.
   */
  private readonly pendingAdoption = new Set<THREE.Object3D>();
  /** `queueNodeAdoption` as a value, for the unit modules' swap sites (death fades, evacuation). */
  private readonly adoptQueue = (root: THREE.Object3D): void => this.queueNodeAdoption(root);
  /** What `backendInfo()` reports. `legacy-gl` until a node init says otherwise. */
  private backendInfoValue: BackendInfo;
  /** True when `opts.gpu` asked for the node backend; fixed at construction (it decides whether a WebGLRenderer exists). */
  private readonly nodeWanted: boolean;
  /** GH-2217: compiles each vehicle template's death programs at its first spawn (`warmVehiclePrograms`), and the first blast's
   *  at the first frame (`warmBlastPrograms`); legacy path only. */
  private programWarmer: ProgramWarmer | null = null;
  private get renderer(): THREE.WebGLRenderer {
    if (this.glRenderer === null) {
      throw new Error('ThreeRenderer: a legacy-gl path ran on a node backend boot (P1-P5 port it; see docs/agent-notes/renderer.md)');
    }
    return this.glRenderer;
  }
  private readonly scene = new THREE.Scene();
  /** The sim side this player commands (`opts.viewerSide`, network design
   *  §5.1): its units reveal fog and always draw. Absent is 0, single-player,
   *  so every viewer-0 path is exactly the old `side === 0` one. Read once:
   *  `setTeamColors` may swap `opts`, but the seat never changes mid-mission. */
  private readonly viewer: number;
  /** The side whose FOG this screen draws (GH-954 W1, `setViewer`). Always `viewer` unless a spectator chose
   *  the other seat's view: it feeds ONLY the fog gates (what is drawn, picked, shown as fire or smoke, what
   *  the fog reveals), never a colour, so a unit's team colour does not change under the spectator. */
  private fogViewer: number;
  /** `setViewer('all')` (GH-954 W1): both sides drawn, no veil, no draw gate. Only a spectator sets it. */
  private viewAll = false;
  /** `opts.versus` (network design §5.1): fog is private to this seat, so the
   *  two leaks close -- picking a hidden unit, and seeing hostile fire through
   *  fog. False in single-player, where every one of those gates is skipped
   *  and the picture and the click are exactly what they were before. */
  private readonly versus: boolean;
  /** `setQuiet`: the tick being presented is far behind the live edge. */
  private quiet = false;
  /** The scene's sun and sky bounce (`lighting.ts`). Built in the
   *  constructor, not `init`, because every material in this scene is a
   *  `MeshStandardMaterial` now: a scene with no lights in it is not a
   *  dimmer picture, it is a black one. */
  private readonly sceneLights: SceneLights;
  /** Defilade Task 2 (`shadow-fit.ts`): which shadow box the sun
   *  uses this frame, whether the view fit snaps to texels, and the last fit.
   *  `'map'` is today's box and is never rewritten per frame. */
  private shadowFitMode: ShadowFitMode = 'map';
  private shadowFitSnap = true;
  private shadowFitDirty = false;
  private lastShadowFit: ShadowFitResult | null = null;
  /** The light this map is lit by (`time-of-day.ts`), resolved once from
   *  `opts.timeOfDay`: absent is `day`, `night` is `dusk` (D10). Kept, with
   *  its preset row, for the haze (Task 9), which reads `hazeFar` and
   *  `hazeKey` off the same row the lights came from. */
  private readonly timeOfDay: LitTimeOfDay;
  private readonly lightPreset: LightPreset;
  /** The lights `sceneLights` was built from -- `DAY_LIGHTS` itself for day
   *  -- kept so the haze's tint is scaled by the very sun and sky that light
   *  the ground it is mixed over (R-13), not by the table's copy of them. */
  private readonly resolvedLights: ResolvedLights;
  /** `rainLight`'s settings under `weather: 'rain'` (GH-871 P4), else null: the
   *  haze and the fog pass read the rain's key, far and low from here. */
  private readonly rainSettings: RainLight | null;
  /** `hazeReferenceLevel` of the last terrain rebuild's input (N-19): the
   *  map's median open-ground level, 0 on a flat map. */
  private hazeRefLevel = 0;
  /**
   * ONE camera, reconfigured in place every frame by `threeCamera()`.
   *
   * It used to be a fresh `dimetricCamera(...)` per frame, which was free
   * while `frame()` ended in a bare `renderer.render(scene, camera)`. It is
   * not free now: `RenderPass` (and, from Task 13, the AO pass) holds the
   * camera it was constructed with, so a new instance each frame would leave
   * the composer rendering through the camera of whichever frame built the
   * chain -- the picture would simply stop panning.
   */
  private readonly viewCamera = new THREE.OrthographicCamera();
  /** Null until `init` -- building it needs a live GL context, and the nine
   *  `ThreeRenderer*.test.ts` fakes never call `init`. `frame()` therefore
   *  keeps a composer-less path: the raw renderer, whose own `antialias:
   *  true` covers what SMAA covers in the game. */
  private post: PostChain | null = null;
  /** GH-1227 slice 1: the soft-particle depth snapshot, built by `init` only for `quality.softParticles` (`high`, via `preset-live.ts`).
   *  Slice 3: on a node boot it is the node copy (`NodeSoftDepthCopy`), built only when the backend's `softDepthOn` says so. */
  private softDepth: SoftDepthSnapshot | NodeSoftDepthCopy | null = null;
  /** The meshes that sample `softDepth`, set where it is built: its sentinel draws (and the depth is copied) only while one of
   *  these does. Legacy: the smoke pass and the band-2 dust tier. Node: the smoke pass alone, the only node twin that samples it. */
  private softDepthConsumers: readonly THREE.Object3D[] = [];
  /** CSS pixels, which is what `width`/`height` report -- see their own doc
   *  comment for why that is not the drawing buffer's size any more. */
  private cssWidth = 0;
  private cssHeight = 0;
  private host: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  /** Set once by `dispose()`, never cleared. After it the WebGL context is
   *  LOST, and three does not know that (`context-release.ts` says why), so
   *  every method that would issue a GL call -- `frame()`, and
   *  `captureGroundAlbedo()` through `photographGround` -- returns before
   *  reaching one, and a second `dispose()` is a no-op. */
  private disposed = false;

  /**
   * World data the app has already handed over, some of which is now drawn.
   *
   * One bag rather than several fields on purpose: it keeps what B2/B3/B4
   * inherit visible at a glance. Terrain (`decor`, `elevation`) is read by
   * `rebuildTerrain` below whenever `terrainDirty` is set; the tutorial focus
   * ring is still B3's own retained-only state. (`unitSheets` and
   * `structureSheets`, the sprite-sheet bookkeeping, went with the billboard
   * path, WP-A3.3.)
   *
   * The emitter list and its palette resolver used to live here too
   * (`emitters`, `resolveColor`), retained-only, until B3.13 wired them into
   * `emitterLibrary`/`particleSystem` below -- objects that actually consume
   * them (indexing by weapon class, sampling colour curves) rather than a
   * copy of the raw arguments nothing read back. Keeping both would have
   * been two sources of the same state agreeing only by construction.
   */
  private readonly retained = {
    decor: null as Uint8Array | null,
    /** The raw grid the app pushed in, kept because the two callers that
     *  genuinely need integers -- `composeTerrain` and the single-structure
     *  `buildBuildings` rebuild -- read `TerrainInput.elevation`. */
    elevationLevels: null as Uint8Array | null,
    /**
     * The DRAWN ground, and the thing every height query in this class
     * samples. Typed as `TerrainSurface | null` rather than
     * `ElevationSource`, deliberately: that is what makes "production always
     * stands units on the surface it drew, never on the retired terraced
     * approximation" a compiler guarantee. Rebuilt by `refreshSurface` from
     * `elevationLevels` and `sim.blocked` -- so a destroyed structure that
     * clears its own blocked tiles reshapes the ground under it on the same
     * `rebuildTerrain` that redraws it.
     */
    elevation: null as TerrainSurface | null,
    tutorialFocus: null as { x: number; y: number; radius: number } | null,
  };

  /**
   * Set by `setElevation`/`setDecor`, cleared by `rebuildTerrain`. Starts
   * `true` so a map that arrives with elevation/decor already retained (or
   * with neither -- an all-flat, decor-less map is still valid input to
   * `buildGround`) still gets a first build on the first `frame()`.
   *
   * Deliberately not built inside the setters themselves: both are called
   * during boot, in an order this class does not control (`main.ts` calls
   * `setDecor` then `setElevation`, but nothing enforces that), so building
   * on the first one to fire would build from half the data -- silently,
   * since a mesh built from a null elevation is valid, just flat.
   */
  private terrainDirty = true;
  /**
   * `RendererOptions.decalShowcase` is still owed (D4, R-16). Cleared by the
   * first `frame()` that finds a terrain build behind it -- `decalGround` is
   * that build's own record -- so the showcase is stamped exactly once, on
   * the ground it was built for. See `stampDecalShowcase`.
   */
  private showcasePending: boolean;
  /** The ground as `groundLayer` keeps it (`terrain/chunk-layer.ts`): its ONE mesh on a map of 48 x 48
   *  or less, a group of chunk meshes above that. */
  private terrainMesh: THREE.Object3D | null = null;
  private unwatchContextRestore: () => void = () => {};
  /** GH-2177: the held figures' half of the same restore (`rebuildHeldOnContextRestore`). */
  private unwatchHeldRestore: () => void = () => {};
  /** GH-2177: the arguments each `loadMeshUnit` was called with, so a restored context can load the held teams again. */
  private readonly meshUnitLoads = new Map<string, { glbUrl: string | readonly string[]; faction: MeshFaction; opts: { cold?: boolean } }>();
  /** GH-2177 part 2: the same for each held vehicle type (`loadVehicleMesh`); a swarm type is not held and is not filed. */
  private readonly vehicleLoads = new Map<string, { glbUrl: string }>();
  /**
   * GH-2181: every held building template's geometries, with the call that parses the same file again, keyed `<type>:<role>`. A lost
   * context drops these meshes from the draw and `restoreBuildingGeometry` puts the released arrays back into the SAME geometry
   * objects (a building is world state: its holes, its cut and its instanced rows hang on them), so nothing is rebuilt.
   */
  private readonly heldBuildingGeometry = new Map<string, { template: BuildingMeshTemplate; geometries: readonly THREE.BufferGeometry[]; reparse: () => Promise<BuildingMeshTemplate> }>();
  /** GH-2181: the building meshes a restore emptied and has not yet filled (the mesh and the geometry it draws), until the arrays are back. */
  private readonly buildingMeshesOut = new Map<THREE.Mesh, THREE.BufferGeometry>();
  /** GH-2181: the held building geometries whose arrays a restore has not put back yet (a failed one stays here). */
  private readonly buildingPending = new Set<THREE.BufferGeometry>();
  private readonly buildingEmpty = new THREE.BufferGeometry();
  /** GH-2181: the restore that is current; an older one that lands late is ignored. */
  private buildingRestoreEpoch = 0;
  /** A terrain chunk was cut since the last frame's terrain step (by a rebuild a photograph forced, between frames): the next frame
   *  cuts none, so the interval holds at most one chunk per layer whichever path asked (GH-1819, cut C). */
  private terrainChunkSpent = false;
  private groundLayer: ChunkedMeshLayer | null = null;
  private scatterLayer: ChunkedMeshLayer | null = null;
  /** The grain -- flecks, blades, bushes, cover rubble, knolls, ridges,
   *  ruts, slope-face dressing -- as a second mesh sharing the ground's own
   *  material and rebuild path, not a modification of the ground mesh
   *  itself (`buildGround` and `buildScatter` are two independent builders
   *  over the same `TerrainInput`). */
  private scatterMesh: THREE.Object3D | null = null;
  /**
   * Task B3.9: buildings stopped being one fourth mesh. A blocked,
   * non-ridge tile with no live structure at all (the fallback case
   * `buildBuildings`'s own `FALLBACK_HEIGHT_PX` doc comment says is never
   * reached on any shipped map, but is still tested and still handled) is
   * the only thing this mesh draws now -- every REAL, un-arted structure
   * gets its own entry in `structureBoxes` below instead, which is what
   * lets a `structureHit` recompute one box without re-walking the map. See
   * `composeTerrain`'s own doc comment for the full split.
   */
  private residualMesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material> | null = null;
  /**
   * Task B3.9: one small mesh per LIVE, un-arted structure -- keyed by the
   * structure's own index into `sim.structures`, the same index a
   * `structureHit`/`structureDestroyed` event's `structure` field carries.
   * Rebuilt wholesale by `rebuildTerrain` (full rebuild: boot, elevation/
   * decor change, or a structure's death); rebuilt ONE ENTRY AT A TIME by
   * `applyStructureHit`, which is the whole point -- `buildBuildings`'s
   * `tiles` restriction (this task) turns that into an O(footprint) call
   * instead of an O(map area) one. A structure whose type has a building
   * MESH never gets an entry here (`composeTerrain`'s `hasArt` skip): the
   * mesh draws it. (Until WP-A3.3 a structure-sprite billboard could too.)
   */
  private readonly structureBoxes = new Map<number, THREE.Mesh<THREE.BufferGeometry, THREE.Material>>();
  /**
   * Task B3.9: each live, un-arted structure's own footprint tiles, cached
   * from the last full rebuild -- structures are never added or moved after
   * boot (`main.ts` calls `sim.addStructure` exactly once, at load), so this
   * stays valid for a structure's whole life without re-walking the map on
   * every hit. `applyStructureDestroyed` deletes an entry when its structure
   * dies; `structureAt` would already report -1 for those tiles by the time
   * a `structureDestroyed` event is processed (`destroyStructure` unblocks
   * the whole footprint synchronously, before the event is pushed), which is
   * exactly why this cache has to be taken BEFORE that happens, not
   * re-derived after.
   */
  private readonly structureFootprintTiles = new Map<number, readonly number[]>();
  /**
   * Task 6: every decor GLB's role-tagged geometry, keyed `<family>_<variant>`
   * (`loadDecorMeshes`'s own doc comment has the load-time detail). Read back
   * by `rebuildTerrain` on every full rebuild to feed `buildDecorMesh` --
   * decor has no per-structure incremental path the way `structureBoxes`
   * does, because nothing in `decorPlacements`'s own input (blocked/cover/
   * decor/elevation) changes at a finer grain than a full terrain rebuild
   * already walks. Starts empty, which is a correct no-op for a caller that
   * never invokes `loadDecorMeshes` (Pixi; `&nomesh`): `buildDecorMesh`
   * already treats a placement whose key is absent from `parts` as "lose
   * this one object, not the frame" (its own doc comment).
   */
  private decorSet: DecorGeometrySet = { parts: new Map() };
  /** Task 6: the current scattered-decor batch (`BatchedMesh` per role,
   *  `decor-mesh.ts`'s own top comment), rebuilt wholesale by
   *  `rebuildTerrain` alongside ground/scatter/buildings. `null`
   *  before the first rebuild. */
  private decorGroup: THREE.Group | null = null;
  /** The textured half of the decor set -- geometry AND its own baked map,
   *  kept apart from `decorSet` because the two are consumed by different
   *  builders through different materials (`terrain/textured-decor.ts`'s own
   *  top comment for why the exemption exists). Empty on every backend and
   *  every map that never loads a textured family. */
  private texturedDecorSet: TexturedDecorSet = { parts: new Map() };
  /** The current textured-decor batch, rebuilt wholesale by `rebuildTerrain`
   *  alongside `decorGroup`. */
  private texturedDecorGroup: THREE.Group | null = null;
  /** GH-974: is the ditch's LOD1 twin the art drawn (`stepTexturedDecorLod`, with the wall's band and hysteresis)? */
  private ditchLodOn = false;
  /** GH-974: the A/B switch of every LOD1 twin (`debugStructureLod1`): off, full art at every zoom. */
  private lod1Enabled = true;
  /** GH-974: a clone-drawn building's twin (the house): per type the template, per structure the clone. */
  private readonly buildingMeshLod1Templates = new Map<string, BuildingMeshTemplate>();
  private readonly buildingMeshLod1Entities = new Map<number, THREE.Object3D>();
  private buildingLodOn = false;
  /** The `buildings` debug layer is hidden: the per-frame twin swap must not turn anything back on. */
  private buildingLayerHidden = false;
  /**
   * GH-1438 E2: the compound gate's proxy leaves (`gate-mesh.ts`), built the first frame a structure of a gate type
   * exists and never on a map without one. Presentation only: it reads `sim.structures.gate` and writes nothing back.
   */
  private gateProxies: GateProxyLayer | null = null;
  /**
   * GH-1438 E2: the swing of a standing gate clone's own `leaf_l` / `leaf_r` nodes (`gate-mesh.ts`). It shares its
   * `reported` set with the proxy layer, so a type that cannot swing says so once, not twice. Presentation only.
   */
  private readonly gateArt: GateArtLayer;
  /** The structure count `updateGateProxies` last looked for a gate type at, so a map with none pays one compare a frame. */
  private gateProbedCount = -1;
  /** Ground plan 2, Task 5: every prop GLB's role-tagged geometry, keyed by
   *  kind, colour already baked per vertex (`loadPropMeshes`). Empty until
   *  that load lands, which `buildPropMesh` treats as "no props", so Pixi,
   *  `&nomesh` and a map with no road or building tile draw none. */
  private propSet: PropGeometrySet = { parts: new Map() };
  /** The one prop batch (`terrain/prop-mesh.ts`), rebuilt wholesale by
   *  `rebuildTerrain` beside `decorGroup`. `null` before the first rebuild
   *  and whenever nothing is placed or nothing loaded. */
  private propMesh: THREE.BatchedMesh | null = null;
  /**
   * Task B3.9: the renderer-side counterpart of `PixiRenderer`'s own
   * `structureWear` (`renderer.ts:1792`'s `bumpStructureWear`) -- one
   * eight-step wear band per structure, lazily grown to `sim.structureCount`
   * exactly like Pixi's own field, so `applyStructureHit` can tell a hit
   * that crossed a visible step from one that did not
   * (`dirty.ts`'s `dirtyForStructureHit`) without a second copy of that
   * comparison living in this class.
   */
  private structureWear: Uint8Array | null = null;
  /**
   * Task B4.3: the renderer-side counterpart of `PixiRenderer`'s own
   * `structPuffTick` (`renderer.ts:458`) -- the last tick a blade's grind
   * dust was thrown at a given structure, so a demolisher landing a hit
   * every tick still only spawns one puff every four (`onEvents`'s
   * `structureHit` case). Keyed by structure index, exactly like
   * `structureWear` above.
   */
  private readonly structPuffTick = new Map<number, number>();
  /** Reused across rebuilds -- one lit, vertex-coloured material carries no
   *  per-terrain state, so there is nothing a fresh instance would buy. */
  private readonly terrainMat: THREE.MeshStandardMaterial = vertexColorMaterial();
  /** The ground mesh's own material -- see `rebuildTerrain`. Built in the
   *  constructor, not here: under `weather: 'rain'` it is the wet program
   *  (`new GroundMaterial({ wet: true })`, GH-871 P4 T4), and a field
   *  initialiser runs before the options are seen. */
  private readonly groundMat: GroundMaterial;
  /** The unit surface table this renderer was built with (GH-871 P4 T5): the
   *  wet one under `weather: 'rain'`, else the shipped `SURFACE_PARAMS`. Passed
   *  to both mesh template loaders; assigned in the constructor, beside
   *  `groundMat`, because a field initialiser runs before the options are seen. */
  private readonly surfaceTable: SurfaceTable;
  /** GH-1403: this renderer opted into the dusk figure read and is lit at dusk (`dusk-read.ts`). */
  private readonly duskRead: boolean;
  /** GH-1403: the gain on the TEAM ring's colour (`hdr-gains.ts`'s `teamRingGain`); 1 leaves the colour untouched. Not
   *  readonly: `debugSetTeamRingGain` is the capture tool's A/B knob. */
  private teamRingGain: number;
  /** The team ring's gained colour, written in place (no allocation in the overlay loop). */
  private readonly teamRingColor: [number, number, number] = [0, 0, 0];
  /**
   * Look uplift L1 (GH-943): the scene's environment and the registry that hands it to
   * the material classes allowed to see it. Built unless `opts.environmentLight === false`
   * (the `&envlight=0` debug switch); null, nothing in the scene differs from the pre-L1 frame.
   */
  private readonly environment: EnvironmentRegistry | null;
  /** The falling rain (GH-871 P4 T8): ONE instanced draw, built lazily by the
   *  first `frame()` after the terrain exists and only under `weather: 'rain'`
   *  (`updateRain`), null on every other map. */
  private rain: RainBatch | null = null;
  /** True until the rain's height texture has been baked from the CURRENT
   *  ground: set by every terrain rebuild, cleared by `updateRain`. */
  private rainHeightStale = false;
  /** The `rain` debug layer's flag (`unitsDebugHidden`'s shape): the per-frame
   *  visibility write (`writeRainVisibility`) consults it, so a toggle holds
   *  across a repaint. */
  private rainDebugHidden = false;
  /** GH-943 P3 (T2): the FX debug layers held hidden (`trail`, `wreck-soot`, `particles`, `tracers`, `muzzle-burst`, `smoke-plume`,
   *  `collapse-shroud`). `writeFxLayerVisibility` consults it every frame (the `unitsDebugHidden` shape), so a hide holds across a repaint.
   *  `fxLayerSaved` holds each hidden object's own prior `visible`, so a show puts back exactly that. */
  private readonly fxLayerHidden = new Set<FxFlagLayer>();
  private readonly fxLayerSaved = new Map<FxFlagLayer, Map<THREE.Object3D, boolean>>();
  /** The `ripples` debug layer's flag (`unitsDebugHidden`'s shape): the
   *  per-frame write of `uRippleAmp` consults it, so a toggle holds across a
   *  repaint. */
  private ripplesDebugHidden = false;
  /** `opts.reducedMotion?.()`, asked once a frame in `frame()`, before both wet writes (the ripple amplitude and the rain's visibility) (R-9). */
  private reducedNow = false;
  /** The control map's textures, bound on `groundMat` as `uControlA`/
   *  `uControlB` (and `uControlC` under rain) -- rebuilt by every
   *  `rebuildTerrain`, because a destroyed structure turns its pad back into
   *  open ground, and the previous set is disposed there. Null until the
   *  first rebuild, when the material's own 1x1 "nothing here" defaults are
   *  bound instead (`GroundMaterial`). `c` is null on a dry map. */
  private controlTex: { a: THREE.DataTexture; b: THREE.DataTexture; c: THREE.DataTexture | null } | null = null;
  /** What `controlTex` (and `decalGround.graph`) were last built from, so
   *  `rebuildTerrain` can skip an unchanged rebuild (fix wave I-1). */
  private controlInputs: ControlInputs | null = null;
  /** The bytes behind `controlTex` -- the textures were made over these very
   *  arrays, so `updateControlMapRegion` rewriting them in place plus a
   *  `needsUpdate` is the whole of a collapse's control-map cost. */
  private controlMap: ControlMap | null = null;
  /** What the last ground/scatter build was made from, so the next one can
   *  splice instead of rebuilding the map (`terrain/incremental.ts`). Null
   *  before the first build. */
  private terrainState: TerrainBuildState | null = null;
  /** Ground tiles and control texels the last `rebuildTerrain` re-made, for
   *  `debugTerrainRebuild` -- a capture tells a splice from a full build by
   *  reading these, not by timing it. */
  private lastTerrainRebuild = { tiles: 0, texels: 0, full: true };
  /** Disposals held until the next frame has drawn -- see `disposeRetired`. */
  private retiredAfterRender: (() => void)[] = [];
  /** The macro field's texture, bound as `uMacro`. Built once, in the
   *  constructor: it depends on the map's size alone, never on the terrain,
   *  so no rebuild has anything to change in it. */
  private readonly macroTex: THREE.DataTexture;
  /** The minimap's photograph of this map's ground, kept so the answer is
   *  computed once per map rather than once per caller -- see
   *  `captureGroundAlbedo`. Dropped whenever the terrain is rebuilt, so a
   *  stale picture of a ground that has since changed can never be handed
   *  out. `null` means "not taken", never "cannot be taken". */
  private groundPhoto: ImageData | null = null;
  /** The square `groundPhoto` was taken at. A caller asking for a different
   *  size gets a fresh photograph rather than a resampled one. */
  private groundPhotoPx = 0;
  /** GH-943 P1 (T8): the node path's memo. The photograph is ASYNC there, so it lives in a generation-guarded memo
   *  (`readback.ts`): one that lands after an `invalidateGroundPhoto` describes superseded ground and is discarded. */
  private readonly nodePhoto = new AsyncPhotoMemo<ImageData>();

  /**
   * Throw the memo away, so the NEXT `captureGroundAlbedo` photographs again.
   *
   * Three callers, and they are the whole set of things that can change what
   * a photograph of this ground would look like: the terrain rebuild in
   * `frame()`, the same rebuild reached from inside a capture, and a ground
   * albedo texture arriving from `loadGroundTexture` after a capture already
   * ran. One name rather than three `this.groundPhoto = null` lines, because
   * the failure this closes is a fourth invalidating event nobody wired up.
   *
   * It does NOT push anything at the minimap. The seam is a pull: the app
   * asks on each of its own redraws and compares the returned object by
   * IDENTITY, which works precisely because `captureGroundAlbedo` hands back
   * the same `ImageData` until this runs. A renderer that called into the
   * HUD would be the dependency direction inverted for a decoration.
   */
  private invalidateGroundPhoto(): void {
    this.groundPhoto = null;
    this.groundPhotoPx = 0;
    this.nodePhoto.invalidate();
  }

  /** `Renderer.retakeGroundPhoto` (GH-1780): the public door to `invalidateGroundPhoto`, for the visual gate's HUD settle. */
  retakeGroundPhoto(): void {
    this.invalidateGroundPhoto();
  }

  /**
   * Fetches the five ground albedo tiles `RendererOptions` names -- open
   * ground, `^` ridge, cover, `o` grove, `n` knoll -- and, as each arrives,
   * switches its own slot on. Each is independent: a rock tile that 404s
   * costs the ridges their texture and leaves the other four alone.
   *
   * `roadTextureUrl` is no longer fetched (#226): the road is drawn from
   * control B's distance field, and its grain is the KNOLL image. So the
   * knoll image is fetched on a map with roads even where no knoll tile
   * stands, and its arrival switches the road grain on as well
   * (`uRoadGrainGain`, 0 until then -- F-12: before it lands `uKnoll` is the
   * white pixel, and a live gain would draw every road about 1.6x too
   * bright; a knoll 404 leaves the road on its flat palette tone).
   *
   * **The image's own mean and repeat come from `GROUND_ALBEDOS`, keyed by
   * the URL's basename, not from the slot.** That is the whole reason the
   * table exists: the open-ground slot takes `desert_sand_tile` on an arid
   * map and `green_basin_tile` on a green one, and the two have different
   * means (the shader divides by it) and different repeats. A URL the table
   * does not name is REFUSED -- the slot stays off and warns -- rather than
   * bound and divided by whatever the slot's default happened to be, which
   * would put a colour cast over the whole map and still look like ground.
   *
   * Fire-and-forget, and deliberately NOT awaited by `init`: the ground draws
   * correctly without it (every `*Strength` starts at 0, which makes the
   * whole texture term exactly 1.0 on the palette tone), so blocking the
   * first frame on 12 MB of images would trade a visible boot delay for a
   * detail nobody has seen yet. A failure warns by name and leaves the flat
   * tone -- a missing texture must not cost the player a map, which is the
   * same fail-soft rule `loadSprites` follows for a 404ing sheet.
   *
   * **A slot the current map's own tiles can never sample is skipped
   * entirely -- 2026-09-06's boot-cost fix.** `main.ts` still hands this
   * class all six URLs unconditionally (it has no per-tile view of the map,
   * and is expressly forbidden from building one -- `@lions/render/terrain`
   * is production-app-restricted, `eslint.config.mjs`); this is the one place
   * that DOES have a per-tile view, since `setDecor`/`setElevation` have
   * already populated `this.retained` and `this.sim` already carries
   * `applyTerrain`'s `blocked`/`cover` by the time `init()` runs. `ground
   * AlbedoSlotsUsed` (`terrain/ground.ts`) is the SAME per-tile decision
   * `buildGround` itself makes (`albedoFor`, walked once here rather than
   * re-derived from map symbols by a second rule that could drift from it)
   * -- an arid map with no `o` grove tile skips `orchard_floor_tile.jpg`
   * outright, and `tel_marum`'s base map (no `r` road, no plain cover tile at
   * all) skips THREE of the five. Skipping the fetch changes bytes
   * downloaded, never a rendered pixel: the skipped slot's `*Strength`
   * uniform simply never leaves its already-0 default, which is the exact
   * state a 404 on that same URL already leaves it in today.
   */
  private loadGroundTexture(): void {
    const usedSlots = groundAlbedoSlotsUsed({
      width: this.sim.width,
      height: this.sim.height,
      decor: this.retained.decor,
      elevation: this.retained.elevationLevels,
      blocked: this.sim.blocked,
      cover: this.sim.cover,
    });
    // One per fetch actually STARTED -- the guards below return before a
    // skipped or refused slot gets one, so it cannot hold
    // `groundTexturesSettled` open. Each only ever RESOLVES: a failed tile is
    // fail-soft here, and must be the same to anyone awaiting it.
    const settles: Promise<void>[] = [];
    // SPIKE (`&terrain2`): the soil slot is not a `GroundSlot` (its uniforms exist only on a terrain2 ground); it is sampled
    // wherever open ground is, so it is fetched when `sand` is.
    const t2 = this.groundMat.terrain2;
    const namesOf = (slot: GroundSlot | 'soil' | 'mottle'): ReturnType<typeof slotUniforms> =>
      slot === 'soil'
        ? { map: 'uSoil', strength: 'uSoilStrength', mean: 'uSoilMean', tiles: 'uSoilTiles' }
        : slot === 'mottle'
          ? { map: 'uMottle', strength: 'uMottleStrength', mean: 'uMottleMean', tiles: 'uMottleTiles' }
          : slotUniforms(slot);
    const load = (url: string | undefined, slot: GroundSlot | 'soil' | 'mottle', what: string): void => {
      if (!url) return;
      if (!usedSlots.has(slot === 'soil' || slot === 'mottle' ? 'sand' : slot)) return;
      // The basename, with any query string or extension stripped: `BASE`
      // may be a full origin and a bundler may append a hash-free query.
      const id = (url.split('?')[0].split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '');
      const t2Row = t2 && id in T2_ALBEDOS ? T2_ALBEDOS[id as T2AlbedoId] : null;
      if (!(id in GROUND_ALBEDOS) && t2Row === null) {
        console.warn(
          `[lions] ${what} texture ${url} is not in GROUND_ALBEDOS (terrain/mesh.ts), so its mean and repeat are unknown; drawing its flat palette tone`
        );
        return;
      }
      const albedo = t2Row ?? GROUND_ALBEDOS[id as GroundAlbedoId];
      const meanOf = (): THREE.Vector3 =>
        t2Row !== null ? new THREE.Vector3(t2Row.mean[0] / 255, t2Row.mean[1] / 255, t2Row.mean[2] / 255) : albedoMean(id as GroundAlbedoId);
      const u = namesOf(slot);
      let settle = (): void => {};
      settles.push(
        new Promise<void>((resolve) => {
          settle = resolve;
        })
      );
      new THREE.TextureLoader().load(
        url,
        (tex) => {
          this.groundMat.uniforms[u.map].value = prepareGroundTexture(tex);
          this.groundMat.uniforms[u.mean].value = meanOf();
          this.groundMat.uniforms[u.tiles].value = albedo.tiles;
          // SPIKE (`&terrain2`): only a `T2_ALBEDOS` image carries height; any other slot reads the neutral height.
          // Round 3: the open slot's height comes from its MOTTLE (the CC0 aerial image), never from the open image itself.
          if (t2 && slot !== 'sand') {
            const has = this.groundMat.uniforms.uT2HasHeight.value as number[];
            has[slot === 'soil' ? 5 : slot === 'mottle' ? 0 : GROUND_SLOTS.indexOf(slot)] = t2Row !== null ? 1 : 0;
          }
          // The image's own gain, not 1 -- see `GROUND_ALBEDOS`. It cannot
          // move the surface's average colour, only how hard its texture is
          // driven, which is what a 16x minification costs a fine source.
          // Round 3: the mottle's strength is its own constant (it lies UNDER the open image), not the aerial tile's gain.
          this.groundMat.uniforms[u.strength].value = slot === 'mottle' ? T2_MOTTLE_GAIN : albedo.gain;
          // The knoll image is also the road's grain (R-7), whose gain waits
          // for it (F-12) -- see this method's doc comment.
          if (slot === 'knoll') this.groundMat.uniforms.uRoadGrainGain.value = ROAD_GRAIN_GAIN;
          this.groundMat.needsUpdate = true;
          // The skirt beyond the map carries the OPEN-GROUND image and only
          // that one -- it is a continuation of the ground, not of the rock
          // or the road. It takes the same texture OBJECT (one upload, and
          // a repeat that lines up exactly with the ground's at the map
          // edge) applied as the same RATIO to the image's own mean; see
          // `terrain/skirt.ts` for why a plain `map` multiply would be
          // darker but not desaturated.
          if (slot === 'sand') {
            setSkirtAlbedo(
              this.skirtMesh,
              this.groundMat.uniforms[u.map].value as THREE.Texture,
              meanOf(),
              albedo.tiles
            );
          }
          // The minimap's photograph is of ground that did not have this
          // texture on it, so it is dropped here for the same reason the
          // terrain rebuild drops it -- see `invalidateGroundPhoto`. These
          // five loads are fire-and-forget and `init()` does not await them,
          // so a capture taken at map load RACES them: on a sandbox or the
          // tutorial, where nothing holds the player at a briefing, the
          // photograph can be taken before some tiles land and would
          // otherwise show those slots' flat palette tone for the whole
          // mission, quietly and forever. Bounded at five extra captures per
          // map, at boot, before any fight.
          this.invalidateGroundPhoto();
          // LAST, so whoever awaits this tile wakes to it on the ground.
          settle();
        },
        undefined,
        (err) => {
          console.warn(`[lions] ${what} texture FAILED for ${url}; drawing its flat palette tone:`, err);
          settle();
        }
      );
    };
    load(this.opts.groundTextureUrl, 'sand', 'open ground');
    load(this.opts.rockTextureUrl, 'rock', 'rock ridge');
    load(this.opts.scrubTextureUrl, 'scrub', 'cover scrub');
    load(this.opts.groveTextureUrl, 'grove', 'grove floor');
    // The road's grain samples the knoll image too, and `groundAlbedoSlotsUsed`
    // already says so: a road tile adds 'knoll' to the set, so a road-only map
    // still fetches it.
    load(this.opts.knollTextureUrl, 'knoll', 'rocky knoll');
    if (t2) load(this.opts.soilTextureUrl, 'soil', 'dry soil (terrain2)');
    if (t2) load(this.opts.mottleTextureUrl, 'mottle', 'open-ground mottle (terrain2)');
    this.groundTexturesPending = Promise.all(settles).then(() => undefined);
  }

  /** What `groundTexturesSettled` answers until `dispose()`. Already resolved
   *  until `init()` reaches `loadGroundTexture`, which replaces it. */
  private groundTexturesPending: Promise<void> = Promise.resolve();

  /**
   * Resolves once every ground-albedo fetch `init()` started has either been
   * applied to the ground or has failed. Never rejects: a failed tile already
   * draws its flat palette tone and warns (`loadGroundTexture`), and a caller
   * waiting on it is owed the same fail-soft answer, not a throw.
   *
   * Its first reader is the menu's scene host (spec M7,
   * `docs/superpowers/specs/2026-09-24-scene-host-design.md`): on a 20 Mbit/s
   * link the first frame came at 4.18-4.46 s and the tiles landed at
   * 4.43-4.62 s, AFTER it, so a host that revealed on that frame showed flat
   * ground and then popped the sand in. It waits on this, draws once more,
   * and reveals.
   *
   * Three states worth naming:
   * - Before `init()` it is already resolved -- nothing has been asked for.
   * - A slot the map never samples, or a URL `GROUND_ALBEDOS` refuses, starts
   *   no fetch and so is not waited on.
   * - Asked AFTER `dispose()` it is already resolved: this renderer will draw
   *   nothing more, so there is nothing to wait for, and three's
   *   `TextureLoader` cannot abort a fetch still on the network. A promise
   *   taken BEFORE `dispose()` is the same object it was, and settles when
   *   the browser finishes or fails each fetch still in flight -- a caller
   *   holding one across a teardown must check its own abort signal after
   *   the await, as it would after any other.
   */
  groundTexturesSettled(): Promise<void> {
    return this.disposed ? Promise.resolve() : this.groundTexturesPending;
  }
  /**
   * The wind (GH-984 N1; `terrain/wind.ts`): its mode, strength and heading, shared BY REFERENCE
   * with every foliage and trunk batch and with the banners. `mode` is written once a frame from
   * the reduced-motion preference (0 plays today's sway); `strength` and `dir` once, from
   * `opts.wind` in the constructor. The clock is `sway.time` below. Presentation only: the sim
   * never reads any of it.
   */
  private readonly windU: WindUniformSet = makeWindUniforms();
  /**
   * The vehicles' disturbance of the grass and bushes (GH-984 N2; `terrain/disturb.ts`): the capsule array, its
   * bounding box, the slot count and the spring flag, shared BY REFERENCE with every foliage and trunk batch like
   * `windU`. `disturbField` fills them once a frame from the sim's interpolated positions and the per-tick wake
   * ring that `snapshot()` writes; the `disturb` debug layer is the only writer of `amp`. Declared BEFORE `sway`,
   * which holds the set.
   */
  private readonly disturbU: DisturbUniformSet = makeDisturbUniforms();
  /** `disturbU`'s arrays, the per-entity tick ring and the slot chooser; built in the constructor, once the capacity is known. */
  private readonly disturbField: DisturbField;
  /** By unit type index: what the type does to vegetation (`DISTURB_KIND_*`) and the disc radius, tiles. */
  private readonly disturbKindOfType: Uint8Array;
  private readonly disturbRadiusOfType: Float64Array;
  /** The frame's inputs to `disturbField.build`: a persistent object, its fields rewritten every frame (no allocation). */
  private readonly disturbFrame: DisturbFrame = {
    count: 0, tick: 0, alpha: 0, focusX: 0, focusZ: 0, viewRadius: 0, slots: 0, wakes: false, foot: false, air: true,
  };
  /** The `wash` debug layer (GH-984 N3): 1 shipped, 0 takes the helicopters' slots away. Read by `updateDisturbers` every frame, so a repaint cannot undo it. */
  private washLayerOn = true;
  private readonly disturbSource: DisturbSource;
  /** `opts.reducedMotion?.()` as `frame()` last asked it (every frame, every map): the clods read it. */
  private reducedPrefNow = false;
  /** Pivot and launch detection per vehicle (`units/ground-churn.ts`), stepped by `snapshot()`, once a TICK. */
  private readonly churn: ChurnState;
  /** Pivot-scuff detection per vehicle (GH-1207, `units/ground-churn.ts`), stepped by `snapshot()`, once a TICK. */
  private readonly scuff: ScuffState;
  /**
   * Clod events, `CLOD_HISTORY` deep per entity (`units/ground-churn.ts` says why two): the tick, the kind, where,
   * which way the hull faced, and whether a frame has spawned it. Written by `snapshot()`, drained by `updateVehicleClods`.
   */
  private readonly clodTick: Int32Array;
  private readonly clodKind: Uint8Array;
  private readonly clodDone: Uint8Array;
  private readonly clodX: Float64Array;
  private readonly clodY: Float64Array;
  private readonly clodFacing: Float64Array;
  private readonly clodNext: Uint8Array;
  /** The heading the rain slants along and the gust is sampled against (unit, world x/z). */
  private windDirX = DEFAULT_WIND.dirX;
  private windDirZ = DEFAULT_WIND.dirZ;
  /**
   * The crown sway's two uniforms (ground plan 2, Task 7; `terrain/sway.ts`),
   * shared BY REFERENCE with every foliage batch `buildDecorMesh` builds, so a
   * terrain rebuild never needs to be told the clock. `time` is SIM time,
   * written once a frame in `frame()` from `presentationSimMs` -- read from
   * the sim, never written to it (invariant 4), and interpolated by `alpha`
   * so the crowns move at 60 fps while the sim ticks at 20. `amp` is 1 and
   * only the `wind` debug layer writes it; nothing in `frame()` does.
   */
  private readonly sway: SwayUniforms = { time: { value: 0 }, amp: { value: 1 }, wind: this.windU, disturb: this.disturbU };
  /**
   * GH-1167 S5: the 3D grass field (design 2026-11-11, sections 3.1-3.5), built ONLY on a node boot of a map whose tones carry
   * `grassField`, by the node backend's own builder (`RenderBackend.grassField`, `terrain/grass-field.node.ts`), which is the only
   * code that makes a grass scene object (bundle pin P1). Null on every legacy boot (pin P3), on `low` (`grass: 'off'`) and before
   * the first `rebuildTerrain`. A collapse splices it (`replaceCells`); a full terrain build rebuilds it; `dispose()` releases it.
   */
  private grassField: GrassFieldHandle | null = null;
  /**
   * GH-1226 S5: the node ground's height and slope blend (design 2026-11-12, section 3.3), built ONLY on a node boot of a map whose tones
   * carry `heightBlend`. Null on every legacy boot (pin L3), which never reads the tones for it and never loads the field's module.
   * Deliberately not named for the feature: pin L3 greps a legacy renderer's own property names.
   */
  private groundBlendState: GroundBlendState | null = null;
  /** GH-1167 S5: the camera state the field's width floor reads (`GrassFieldRecord.zoom`/`dpr`), written by `stepGrassField`. */
  private readonly grassView = { zoom: { value: 1 }, dpr: { value: 1 } };
  /** GH-1167 S5: the `grass-field` debug layer's flag (the `unitsDebugHidden` shape): `stepGrassField` re-asserts the root's
   *  `visible` from it every frame, and a field built while it is set starts hidden. */
  private grassDebugHidden = false;
  /**
   * Owns the muzzle-flash/blast light pool (`./flash-light.ts`'s own top
   * comment) -- one instance for the whole renderer, `FLASH_CAPACITY` real
   * `THREE.PointLight`s, all `addTo`'d the scene once in the constructor and
   * left there for its life. A changing light COUNT recompiles every
   * material in the scene, so the pool cannot grow, shrink, or toggle a
   * light's `visible` per flash the way a sprite-era pool could -- an idle
   * slot instead sits at intensity 0, which lights nothing. `spawn` (from
   * `onFire`, below) and `step` (once a frame, from `frame()`) are the only
   * two entry points; see their own doc comments in `flash-light.ts`.
   */
  private readonly flashLights = new FlashLightManager();
  /** GH-2002: scratch for the flash pool's eviction test (the camera's frustum), reused so a full pool allocates nothing per step. */
  private readonly flashFrustum = new THREE.Frustum();
  private readonly flashViewProj = new THREE.Matrix4();
  /** Reused across `onFire` calls so reading a mesh vehicle's turret-pivot
   *  world position (`getWorldPosition`) does not allocate a `THREE.Vector3`
   *  per shot. */
  private readonly scratchMuzzleWorld = new THREE.Vector3();
  /** GH-1820: the barrel's world heading at the fire frame, beside `scratchMuzzleWorld`. */
  private readonly scratchMuzzleDir = new THREE.Vector3();
  /** Owns the pooled, modelled muzzle-flash mesh
   *  (`art/meshes/vfx/muzzle_flash.glb`) -- `units/muzzle-flash.ts`'s own
   *  top comment has the full account. Constructed eagerly (like
   *  `flashLights` above); its own `InstancedMesh`es exist only once
   *  `loadMuzzleFlashMesh` resolves, and its three palette colours only
   *  once `useEmitters` has run -- both are no-ops until then, the same
   *  "always present, draws nothing until fed" shape every other FX
   *  instancer in this file already has. */
  private readonly muzzleFlashes = new MuzzleFlashManager();
  /** Owns the pooled, modelled explosion-burst mesh
   *  (`art/meshes/vfx/explosion_burst.glb`) -- `units/explosion-burst.ts`'s
   *  own top comment has the full account, including why it attaches to
   *  `structure_collapse` rather than the never-dispatched
   *  `catastrophic_kill`. Constructed eagerly and wired identically to
   *  `muzzleFlashes` above (same "always present, draws nothing until fed"
   *  shape): its `InstancedMesh`es exist only once `loadExplosionBurstMesh`
   *  resolves, its three palette colours only once `useEmitters` has run. */
  private readonly explosionBursts = new ExplosionBurstManager();
  /** Polish VR-22: the same burst mesh, pooled again at
   *  `COLLAPSE_FLASH_RENDER_ORDER` so a collapse's flash reads THROUGH its own
   *  shroud (`data/vfx/collapse_flash.json`). Loaded and coloured alongside
   *  `explosionBursts`, from the one parsed template. PA-19: a vehicle kill's
   *  fireball draws here too, for the same reason -- it has a shroud of its
   *  own (`beginVehicleCollapseShroud`). Since Defilade T4 that is the
   *  FALLBACK kill only, before the flipbook's atlases land (D5). */
  private readonly collapseFlashBursts = new ExplosionBurstManager(EXPLOSION_BURST_CAPACITY, COLLAPSE_FLASH_RENDER_ORDER);
  /** Defilade T4 (GH-705): the instanced, GPU-aged flipbook billows --
   *  fireballs, dirt and smoke (`units/flipbook-fx.ts`'s own top comment).
   *  Two meshes over one geometry, added to the scene once in the
   *  constructor, stepped on the frame clock beside the bursts, atlases
   *  fetched in `init()`. Hidden while nothing is live, so idle costs 0 draw
   *  calls. An emitter that declares a `flipbook` recipe spawns it through
   *  `flipbookRecipeOf` (D6): the shell landing, the missile impact, the
   *  vehicle kill (D5, replacing its fireball, column AND shroud) and the
   *  `fire_apfsds`/`fire_heat` muzzle. */
  private readonly flipbook = new FlipbookFx();
  /** Scratch for the sun's screen-space direction (`frame()`). */
  private readonly flipbookRight = new THREE.Vector3();
  private readonly flipbookUp = new THREE.Vector3();
  private readonly flipbookSun = new THREE.Vector2();
  /** Owns the pooled, modelled smoke-plume mesh
   *  (`art/meshes/vfx/smoke_plume.glb`) -- `units/smoke-plume.ts`'s own top
   *  comment has the full account, including why its zones split along the
   *  mesh's own rise rather than radially like `explosionBursts` above.
   *  Constructed eagerly and wired identically to `explosionBursts` (same
   *  "always present, draws nothing until fed" shape): its `InstancedMesh`es
   *  exist only once `loadSmokePlumeMesh` resolves, its three palette
   *  colours only once `useEmitters` has run. */
  private readonly smokePlumes = new SmokePlumeManager();
  /** Owns the pooled collapse SHROUD -- the dense, building-sized dust cloud
   *  that covers a structure at the instant it fails so the standing-mesh ->
   *  wreck-mesh swap can happen hidden inside it. See
   *  `units/collapse-shroud.ts`'s own top comment; that swap is what this
   *  exists for, not spectacle.
   *
   *  UNLIKE `smokePlumes`/`explosionBursts` above there is no `load()` and no
   *  `ready` gate: the geometry is procedural, so this manager draws from the
   *  frame it is constructed. Deliberate -- the swap it hides happens on the
   *  first frame after death, and an effect that arrived a moment later would
   *  have nothing left to hide. Its three palette colours still arrive with
   *  `useEmitters`, the same two-phase shape every other manager here uses. */
  private readonly collapseShrouds = new CollapseShroudManager();
  /**
   * The ground's memory of the battle (spec 3.3, D5): one kind shader
   * (`./decal-pool.ts`'s `createDecalMaterial`), two ring pools drawn
   * through it. `decalsPersistent` holds what stays for the mission --
   * crater, scorch, oil, rubble -- on the 4x4 conforming grid;
   * `decalsFading` holds tread and tyre prints, which age out over
   * `TRACK_FADE_SEC` of SIM time on the cheaper 2x2 grid (R-10). Every stamp
   * goes through `stampGroundDecal`, the one entry, which is also the one
   * place R-19's terrace refusal lives.
   *
   * Built in the constructor rather than initialised here because the
   * palette resolves through `overlayColor`, and `this.opts` is a parameter
   * property -- available in the constructor body, not at field-initialiser
   * time. `decalMaterial.uniforms.uNowSec` is written once a frame from the
   * sim clock (`presentationSimMs`), never from `dtMs`, so the visual gate's
   * zero-elapsed repaint reads every fade exactly where the first
   * photograph left it.
   */
  private readonly decalMaterial: THREE.ShaderMaterial;
  private readonly decalsPersistent: DecalPool;
  private readonly decalsFading: DecalPool;
  /**
   * A4 (GH-186): the selection ring, ON the ground in team colour
   * (`units/selection-ring.ts`) -- a circle at the type's radius, or for a
   * ground vehicle a hull-aligned ellipse (`ELLIPSE_BY_TYPE`, G-MOCK).
   * `updateOverlays` rewrites it every frame. It sits under its own GROUP so
   * the `overlays` debug layer can hide it: `endFrame` re-asserts the MESH's
   * `visible` every frame (that is how an empty selection costs no draw
   * call), so hiding the mesh itself would be undone by the next repaint --
   * the `updateVehicleMeshes` trap -- while nothing per-frame writes the
   * group's.
   */
  private readonly selectionRing: SelectionRingBatch;
  /** GH-346: the faint team ring under every UNSELECTED unit on open
   *  ground (`readability.ts`'s `TEAM_RING`) -- a second batch in the same
   *  group, so the `overlays` debug layer hides both. */
  private readonly teamRing: SelectionRingBatch;
  /** GH-707: the pulsing amber/red ring under a DOWN wounded man, with the bleed arc
   *  (`readability.ts`'s `WOUND_RING`). It replaces his team ring; same group, so `overlays` hides it. */
  private readonly woundRing: SelectionRingBatch;
  /** The `wounded-read` debug layer: true draws today's team ring under a wounded man and no lift. A
   *  flag the overlay pass consults (the per-frame rebuild re-asserts the mesh's `visible`). */
  private woundedReadHidden = false;
  private readonly selectionRingGroup = new THREE.Group();
  /** `push`'s placement, reused for every ring every frame: no per-unit
   *  object literal in the overlay loop. `color` is `cachedHexToLinear`'s own
   *  memoised tuple, never a fresh one. */
  private readonly ringScratch: {
    x: number;
    z: number;
    radiusTiles: number;
    color: readonly [number, number, number];
    alongTiles: number | undefined;
    acrossTiles: number | undefined;
    headingRad: number | undefined;
  } = { x: 0, z: 0, radiusTiles: 0, color: [0, 0, 0], alongTiles: undefined, acrossTiles: undefined, headingRad: undefined };
  /** `stampGroundDecal`'s two samplers, built once rather than per stamp:
   *  the height a decal grid vertex takes, and R-19's terrace test for the
   *  decal's CENTRE. Both read `this.retained.elevation` at CALL time, so a
   *  `refreshSurface` between two stamps is seen by the second.
   *
   *  The height is the SMOOTH field (`decalGroundY`), not `groundWorldY`
   *  (fix wave I-4). On open ground the two are the same function; under a
   *  terrace the smooth field continues the apron (so the chord no longer
   *  cuts under a ridge foot by up to 0.62 wu), and off the map it is the
   *  edge-clamped field rather than 0 (so a rim mark no longer dives by up to
   *  0.38 wu). Before a surface exists it falls back to `groundWorldY`. */
  private readonly decalSampleY = (x: number, z: number): number =>
    decalGroundY(this.retained.elevation, this.sim.width, this.sim.height, x, z);
  /** What `decalBaseTone` reads -- the last terrain build's own input
   *  (draw mask, decor, tones) and road graph. `null` until the first build;
   *  a stamp before it divides by the map's open tone, which is what every
   *  tile is before a build has said otherwise. Its draw mask is refreshed
   *  when a structure falls (`structureDestroyed`), for the same F-10 reason
   *  the surface is. */
  private decalGround: DecalGroundSource | null = null;
  private readonly decalIsTerrace = (x: number, z: number): boolean => {
    const surface = this.retained.elevation;
    return surface !== null && isTerrace(surface, Math.floor(x), Math.floor(z));
  };
  /**
   * Every live screen shake, as the pure model's own immutable state
   * (`./blast-shake.ts`). Written at the two dispatch sites (a vehicle kill,
   * a shell landing), aged once in `frame()`, and READ only by
   * `threeCamera()` -- which offsets a COPY of `this.camera`, never
   * `this.camera` itself (R-K; see that method's own comment).
   */
  private shakeState: ShakeState = initShakeState();
  /**
   * How much PRESENTATION time is still being withheld (R-J). Requested at
   * the same two dispatch sites, drained at the top of `frame()`, and read
   * by nothing else. The sim keeps ticking in `main.ts` underneath and never
   * learns this exists (invariant 4); what freezes is the interpolation
   * fraction and every elapsed-time clock `frame()` hands downstream.
   */
  private hitStop: HitStopState = { remainingMs: 0 };
  /**
   * The interpolation fraction the last UNFROZEN frame drew at, re-handed to
   * every consumer for the length of a hit-stop. Without it the freeze would
   * hold the clocks but let the world creep forward on the alpha
   * `main.ts` keeps advancing, which is the one thing the freeze exists to
   * stop.
   */
  private lastAlpha = 0;
  /**
   * `setDebugLayerVisible('blast-light', false)` -- a FLAG, not a write to
   * the lights, for exactly the reason `unitsDebugHidden` below is one:
   * `FlashLightManager.step` rewrites every pooled light's intensity on
   * every frame, so a one-shot write would be undone by the very repaint
   * the gate photographs. See `./debug-layers.ts`'s own entry for it.
   */
  private flashLightsDebugHidden = false;
  /** GH-748: the aircraft over a fire-support call (`units/support-aircraft.ts`).
   *  Built with the flash lights, in the constructor. */
  private supportAircraft!: SupportAircraftManager;
  /** GH-748: the air strike's ground shock ring. */
  /** GH-1197: the two-part blast ring of every landing with a reach (and the strike's, GH-748). */
  private blastRings!: BlastRingPool;
  /** GH-1197 P2: the 3D debris pool, null on a preset that builds none (`low`). */
  private debris: DebrisPool | null = null;
  /** GH-1197: a class blast's flipbook recipe, built once per (class, splash). */
  private readonly classRecipes = new Map<string, FlipbookLayerSpec[]>();
  /** GH-1962: an emitter's flipbook recipe with a class's own column rise (`withClassColumn`), keyed `emitter:class`. */
  private readonly classColumnRecipes = new Map<string, readonly FlipbookLayerSpec[]>();
  /** GH-1197: the munition each `swarmBatchList` entry dives with (null: none), rebuilt beside it. */
  private swarmMunitions: (Munition | null)[] = [];
  /** The ground's world Y at (x, z) tiles, for the blast rings; one closure, not one a frame. */
  private readonly ringHeightAt = (x: number, z: number): number =>
    groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, z);
  /** GH-748: the `support-blast` debug layer -- a FLAG, `blast-light`'s
   *  shape: the flash pool rewrites its lights every frame, so the support
   *  impacts' own (tagged) lights are zeroed again after each `step`. */
  private supportBlastDebugHidden = false;
  /**
   * `setDebugLayerVisible('kit', false)` (GH-238). The draw ranges it sets
   * live on the TEMPLATES' geometries, which nothing per-frame writes, so it
   * needs no per-frame consult -- this flag exists only so a vehicle
   * template that lands AFTER the layer was hidden (a deferred buildable, a
   * reload) is born with its kit hidden too, rather than being the one hull
   * in the frame still wearing it. See `./debug-layers.ts`'s entry.
   */
  private kitDebugHidden = false;
  /**
   * Which level of the kit's slat LOD every vehicle template draws (GH-238
   * leftovers): `true` below `KIT_LOD_SWITCH` (`camera.zoom x pixelRatio`),
   * where the real bars alias into a moire. `null` until the first frame.
   * Swapped on the TEMPLATES' geometries -- every clone shares them -- and
   * only on a change, so a steady zoom costs one comparison a frame.
   */
  private kitLodFar: boolean | null = null;
  /** GH-2067: whether foot figures are out of the sun's shadow pass (`units/far-shadow.ts`); flips with hysteresis on `camera.zoom`. */
  private farShadow = false;
  /** The pixel ratio `init` handed the WebGL renderer, kept for
   *  `updateKitLod` (1 until then). */
  private pixelRatio = 1;
  /** Structure index -> ms of standing-mesh hold still owed, counted down by
   *  `stepCollapseShrouds`. While an entry is present and positive,
   *  `updateBuildingMeshes` leaves the STANDING clone in the scene even
   *  though `sim.structures.alive` already reads 0.
   *
   *  Presentation only, in the strictest sense (invariant 4): the sim is not
   *  consulted, not written, and does not learn this map exists. What it
   *  delays is one `scene.remove`/`scene.add` pair, under a cloud dense
   *  enough that nothing about either mesh is on screen while it is owed. */
  private readonly buildingMeshSwapHold = new Map<number, number>();
  /** Structure type id -> the world-space extents of its STANDING mesh
   *  (`x`/`y`/`z` = width/height/depth in tiles), measured off the loaded
   *  template once in `loadBuildingMesh`.
   *
   *  Measured rather than taken from `structureTypes[...].heightPx`, and the
   *  gap is not small: the mosque declares 34 lift-px, which is 0.867 world
   *  units, against a mesh that measures 3.317 -- 3.8x. `heightPx` is the
   *  BILLBOARD's drawn wall height and is the right number for that path and
   *  no other. See `units/collapse-shroud.ts`'s own measured table. */
  private readonly buildingMeshBounds = new Map<string, THREE.Vector3>();

  /**
   * Per-entity position tracking for interpolation, mirroring
   * `PixiRenderer`'s own `prevX`/`prevY`/`curX`/`curY`/`entitySpeed`
   * (`renderer.ts:244-247,407`) exactly -- `frame()` needs the last two sim
   * ticks to lerp between, and `entityFrame` needs a *measured* ground speed
   * (from the tick delta, not the unit's data speed) so cover slowdowns,
   * pinning and mobility kills pace the gait for free, same as Pixi. All
   * sized to `sim.capacity`, populated by `snapshot()`, indexed by entity id.
   */
  private readonly prevX: Float64Array;
  private readonly prevY: Float64Array;
  private readonly curX: Float64Array;
  private readonly curY: Float64Array;
  /** The sim's facing (turns) at the last two snapshots, so a mesh unit's yaw
   *  is interpolated like its position instead of stepping 18 deg at 20 Hz
   *  (the motion pass, finding #4). */
  private readonly prevFacing: Float64Array;
  private readonly curFacing: Float64Array;
  /** Sim seconds at which each unit last fired (the kneel fallback, `stance.ts`). */
  private readonly lastShotSimS: Float64Array;
  /** Pass C2/C4 (P5): the sim time each unit last flinched at a near miss. */
  private readonly flinchSimS: Float64Array;
  /** The unit-level stance depth, for teams drawn as one (`stance.ts`). */
  private readonly unitDepth: Float64Array;
  /** 1 while the unit is going UP between kneeling and standing, 0 down
   *  (`kneelHeading`): the transition clip is chosen by it, never by depth
   *  against target, which are equal whenever the sim drives the stance. */
  private readonly unitRising: Uint8Array;
  /** A team drawn as one: the yaw its legs face (the line of travel when
   *  moving), and whether it has been set since the entity appeared. */
  private readonly meshBodyYaw: Float64Array;
  private readonly meshBodyYawSet: Uint8Array;
  /**
   * `sim.entityCount` as of the last `snapshot()`: how many entities have a
   * position copy above. Every per-frame entity loop stops here rather than
   * at the live `sim.entityCount`, and the two queries that read the copies
   * (`pickUnit`, `unitsInScreenRect`) do too.
   *
   * The two differ between a snapshot and the next one whenever something
   * spawns between them, and on a mission that is every mid-mission spawn:
   * `main.ts`'s `runTick` runs `sim.tick()`, then `snapshot()`, then
   * `runtime.step()`, and the build queue, `spawn`/`reinforce` triggers and
   * waves all spawn inside that last call. Until the next snapshot such a
   * unit's copies are the zero-fill, so a loop to the live count drew it at
   * world (0, 0) -- and could pick it there -- for up to one tick (50 ms).
   * Stopping at this count means it is not drawn until it has a position,
   * and `snapshot()` seeds it so it then starts still, where it stands.
   */
  private snapshottedCount = 0;
  /** Where the round that killed entity `i` came from, tile coordinates,
   *  written by `onEvents` on `destroyed` and read once by `updateMeshUnits`'
   *  prune loop (D5). NaN = no killer (`by < 0`: `debugKill`, tunnel
   *  collapse). Entity slots are never reused, so a stale value cannot alias
   *  a later unit. */
  private readonly killerX: Float64Array;
  private readonly killerY: Float64Array;
  /** GH-1223: the weapon each entity last fired (`fire` events), and the weapon that killed entity `i` (its killer's last
   *  shot at the `destroyed` event; '' = none known). Read once by `ragdollOffer` for the push. Presentation only. */
  private readonly lastFiredWeapon: string[];
  private readonly killerWeapon: string[];
  /** GH-1223: the strike / charge each caller made in the batch `onEvents` is reading (cleared per batch). */
  private readonly batchAct = new Map<number, string>();
  /** GH-1223: strike profiles already reported as unknown (`supportKindForProfile`): one console.error per value, per renderer. */
  private readonly unknownStrikeProfiles = new Set<number>();
  /** GH-1223: the tick each entity's `destroyed` fired (-1 = none seen), and whether it fired during a catch-up --
   *  a ragdoll's clock starts at the death TICK, never at the frame that noticed it. */
  private readonly deathTick: Int32Array;
  private readonly deathQuiet: Uint8Array;
  /**
   * GH-1223 slice 1: presentation-only ragdolls (`physics/ragdoll-system.ts`). The cap is the preset's
   * `physics.ragdolls`, 0 everywhere today (shipped dark), and at 0 the WASM is never fetched. Nothing it computes is
   * read by the sim (invariant 4): it moves bones of entities the sim has already killed.
   */
  private readonly ragdolls: RagdollSystem<DyingMeshUnit>;
  /** GH-1223: the ragdoll showcase is owed (`RendererOptions.ragdollShowcase`, the gated `ragdoll` scenario). */
  private ragdollShowcasePending: boolean;
  /** GH-1223: every root the ragdolls hold or froze (the `ragdolls` debug layer's reach), and that layer's flag. */
  private readonly ragdollRoots = new Set<THREE.Object3D>();
  private ragdollLayerHidden = false;
  private readonly entitySpeed: Float64Array;
  /**
   * Task B3.14: event-driven presentation timers, one-shot latches set from
   * `onEvents` and drained toward 0 by `drainTimers` at the top of every
   * `frame()` -- mirrors `PixiRenderer`'s identically-named private fields
   * (`renderer.ts:412-419`) exactly, including their shapes: `firingTimer`
   * counts down its own remaining seconds; `recoilT`/`flinchT` count down
   * 1..0 and are read alongside their paired `*Dir`/`recoilPower` by
   * `entityFrame` (`frame-state.ts`) to place the screen-space kick.
   */
  private readonly firingTimer: Float64Array;
  private readonly recoilT: Float64Array;
  private readonly recoilDir: Float64Array;
  private readonly recoilPower: Float64Array;
  private readonly flinchT: Float64Array;
  private readonly flinchDir: Float64Array;
  /**
   * Task B3.6: per-entity turret traverse state, mirroring Pixi's own
   * `turretFacing`/`turretVel` (`renderer.ts:421-425`) field-for-field --
   * owned here, mutated in place by `entityFrame` (`frame-state.ts`'s own
   * `EntityFrameInput.turretFacing`/`turretVel`/`turretSeeded` doc comment),
   * exactly like `entityAnimFrame`/`animSeeded` above. Meaningless (and
   * never mutated) for an entity whose unit type has no turret sheet.
   */
  private readonly turretFacing: Float64Array;
  private readonly turretVel: Float64Array;
  private readonly turretSeeded: Uint8Array;
  /**
   * Per-entity main-rotor spin phase (radians, wrapped mod 2*PI so it never
   * grows unbounded over a long session) for a `rotor_pivot`-carrying mesh
   * vehicle -- `updateVehicleMeshes`'s own rotor-spin block, driven by
   * `ROTOR_SPIN_RAD_PER_SEC`. Sized and allocated alongside `turretFacing`
   * above for every entity regardless of type, the same "harmless no-op for
   * a type that never reads it" shape `recoilT` already has -- but unlike
   * the turret's spring pair, a constant-rate spin has no velocity or
   * target to track, so this is the only array it needs.
   */
  private readonly rotorPhase: Float64Array;
  /**
   * WP-A1.3: per-entity hull WEIGHT state for a mesh vehicle --
   * `units/vehicle-weight.ts`'s `VehicleWeightArrays`: the smoothed speed
   * ramp, the heading's two smoothing stages, the lag offset and the settle
   * spring, with its own `seeded` companion (R-N) so an entity's first frame
   * seeds from its current speed and heading instead of reading a zero-filled
   * slot as a vehicle that materialised at full speed. Mutated in place by
   * `stepVehicleWeight` from `updateVehicleMeshes`, on the FRAME clock
   * (`frameDtSeconds`), never the sim's; nothing here is ever read back by
   * the sim (invariant 4).
   *
   * Sized for every entity like `rotorPhase` above, and meaningless -- never
   * stepped -- for a type with no vehicle mesh template, and for an `isAir`
   * one: a helicopter conforming to the ground under it would be a bug with
   * a straight face. A dead entity leaves `vehicleMeshEntities` in the frame
   * `alive` goes to 0, so its slot simply stops being stepped (R-F, R-N).
   */
  private readonly vehicleWeight: VehicleWeightArrays;
  /** The weight model's `accelFraction` from the most recent frame, per
   *  entity -- +1 pulling away, -1 braking, 0 otherwise -- written by
   *  `updateVehicleMeshes` and read by `updateVehicleAmbientFx`'s dust
   *  cadence (`vehicleDustIntervalMs`), which runs straight after it in
   *  `frame()`. Stays 0 for anything the weight model does not step (a
   *  billboard vehicle, `&nomesh`, an air type), which is exactly the
   *  speed-only cadence. */
  private readonly vehicleWeightAccel: Float64Array;
  /**
   * GH-177's second half: wheel angles, track phases and steering per entity
   * (`units/running-gear.ts`), stepped in `updateVehicleMeshes` from the weight
   * model's own smoothed speed and yaw rate on the frame clock. A vehicle's
   * meshes are swapped onto a running-gear material the first frame it moves
   * (`units/running-gear-binding.ts`) and never before, so a parked force
   * draws exactly as it did.
   */
  private readonly runningGear: RunningGearState;
  /**
   * `setDebugLayerVisible('running-gear', false)`: a FLAG the per-frame
   * uniform write reads (rest pose, no tread), `units`' shape, because the
   * writer runs every frame and a one-off write would be undone by the very
   * repaint meant to photograph it. The state keeps integrating underneath,
   * so showing the layer again resumes where the wheels really are.
   */
  private runningGearDebugHidden = false;
  /** The ONE input object every `stepVehicleWeight` call is handed, refilled
   *  per vehicle: the per-vehicle, per-frame call allocates nothing. */
  private readonly vehicleWeightInput: VehicleWeightInput;
  /** The ONE input every `stepRunningGear` call is handed, refilled per
   *  vehicle. `spec` is overwritten before each call; this one is never read. */
  private readonly runningGearInput: {
    -readonly [K in keyof RunningGearInput]: RunningGearInput[K];
  } = {
    entityId: 0,
    spec: { wheels: [], track: {}, gauge: { r: 0, l: 0 }, wheelbase: 0, steerLimit: 0 },
    smoothedSpeedTilesS: 0,
    yawRateTurnsS: 0,
    moveX: 0,
    moveY: 0,
    headingTurns: 0,
    cruiseTilesS: 0,
    dtSeconds: 0,
  };
  /** The ONE input `conformHull` (`units/vehicle-conform.ts`) is handed,
   *  refilled per vehicle, and its written-in-place answer. Every field is
   *  overwritten before each call; the initial values are never read. */
  private readonly hullConformInput: HullConformInput = {
    elevation: null,
    blocked: new Uint8Array(0),
    mapWidth: 0,
    mapHeight: 0,
    centreX: 0,
    centreY: 0,
    centreGroundY: 0,
    facingNorm: 0,
    lengthTiles: 0,
    widthTiles: 0,
  };
  private readonly hullConform: HullConform = { pitchRad: 0, rollRad: 0 };
  /** Scratch for `hullCornerOffsets` inside `conformHull`, for the same reason. */
  private readonly vehicleHullCorners: HullCorners = {
    frontX: 0,
    frontY: 0,
    rearX: 0,
    rearY: 0,
    leftX: 0,
    leftY: 0,
    rightX: 0,
    rightY: 0,
  };
  /** `vehicleWeightParamsFor(type.id, type.role)`, resolved once per unit
   *  type rather than per frame -- a type that authors a `mobility.weight`
   *  block gets a fresh object from that resolver on every call. */
  private readonly vehicleWeightParams = new Map<string, VehicleWeightParams>();
  /** Scratch for `debugVehicleTransform`'s decomposition of what
   *  `updateVehicleMeshes` wrote. */
  private readonly scratchHullEuler = new THREE.Euler();
  /**
   * Vehicle-only ambient FX state -- `updateVehicleAmbientFx`'s own doc
   * comment has the full account. `vehicleMoving` is the hysteresis latch
   * `nextVehicleMoving` (`units/vehicle-fx.ts`) reads and writes each frame;
   * `vehicleDustAccumMs`/`vehicleExhaustAccumMs` are per-entity clocks that
   * decide when the next dust/exhaust `spawn()` call is due, mirroring the
   * shape `firingTimer`/`recoilT` above already use for a one-shot latch --
   * these instead accumulate UP toward a fixed interval rather than
   * counting down from one, since the effect they gate is sustained, not a
   * one-shot reaction to an event. Never read for a soft (infantry) entity;
   * see that method's own `!type.isSoft` gate.
   */
  private readonly vehicleMoving: Uint8Array;
  private readonly vehicleDustAccumMs: Float64Array;
  /** Last rotor-wash emission slot per entity, -1 = none (sim-clocked, GH-391). */
  private readonly rotorWashSlot: Int32Array;
  /** Last idle-exhaust slot per entity, -1 = none (sim-clocked, GH-391). */
  private readonly exhaustSlot: Int32Array;
  /** Pass C2/C4 (P3): the last damage-smoke slot each vehicle emitted. */
  private readonly damageSmokeSlot: Int32Array;
  /**
   * GH-85: every burnt-out hull still smouldering (`wreck_smoulder`), keyed
   * by the dead vehicle's entity id. Dated off the SIM clock like the damage
   * smoke above -- `startMs`/`endMs` are presentation sim time, `slot` the
   * last emission slot -- so a frozen gate frame repaints the same puffs.
   * An entry goes once its last puff can no longer be alive.
   */
  private readonly wreckSmoulder = new Map<number, { x: number; y: number; startMs: number; endMs: number; slot: number }>();
  /**
   * A hull whose main gun was just knocked out (the lead's ruling of 4 Nov): the opening puff and the small fire
   * (`units/gun-out-fx.ts`), keyed by entity id and dated off the SIM clock like the smoulder above. `puffSlot` and
   * `fireSlot` are the last slot emitted of each.
   */
  private readonly gunOutFx = new Map<number, { w: GunOutFxWindow; puffSlot: number; fireSlot: number }>();
  /** Entities whose knock-out has been armed and whose gun has not been repaired since (`beginGunOutFx`). */
  private readonly gunOutStarted = new Set<number>();
  /** The bent barrels, one per source geometry (`units/gun-out.ts`): shared by every hull of a type with its gun out. */
  private readonly gunOutVariants = new GunOutVariants();
  /**
   * GH-85: demolition charges in the air (`eod_breach`), thrown by a `fire`
   * of the `demolition` class and resolved by the sim event that says where
   * they went off -- see `trigger-fx.ts`'s `PendingCharge`.
   */
  private readonly pendingCharges: PendingCharge[] = [];
  /** GH-1197 P3: explosive direct-fire rounds in flight at a building, matched to the `structureHit` that resolves
   *  them (the event names no weapon). The `pendingCharges` pattern. */
  private readonly pendingStructShots: {
    shooter: number; structure: number; resolveTick: number; munition: Munition; indirect?: boolean;
    /** GH-1957: a missile-kind round's fire tick: its hit is matched on any tick from it on (`takeStructShot`). */
    missileFireTick?: number;
  }[] = [];
  /** GH-1197 P4: the real holes of each holed building, and its holed materials -- minted on its FIRST hole and never
   *  before, so an unhit map binds no new program, material or side. Clone-drawn buildings only (per-tile walls: P4b). */
  private readonly buildingHoles = new Map<number, { holes: Hole[]; mats: BuildingHoleMaterials }>();
  /** GH-1197 P5: where each building was last hit FROM (the shooter's position), so its collapse throws its chunks
   *  60/40 away from that side. */
  private readonly lastHitFrom = new Map<number, { x: number; y: number }>();
  /** GH-1197 P5: the settled-rubble showcase is owed (`RendererOptions.rubbleShowcase`, stamped on the first frame). */
  private rubbleShowcasePending = false;
  /** GH-1197 P3: the last tick a building threw a hit-face burst (`HIT_BURST_MIN_TICKS`). */
  private readonly structHitBurstTick = new Map<number, number>();
  /** Presentation sim time at the last `updateFx`, null before the first. */
  /** Presentation sim time at the last `frame()`, null before the first. */
  private lastFrameSimMs: number | null = null;
  /**
   * Sim seconds the current `frame()` presents beyond the previous one --
   * what skinned-mesh clocks and sim-dated particles advance by (GH-391).
   * Frame time would make a frozen gate frame a function of how many frames,
   * of what length, were drawn on the way. Null until `frame()` has run, so a
   * direct call to a stepping method (a spec) keeps frame time.
   */
  private frameSimDtSeconds: number | null = null;


  /**
   * Mesh units (task: "the runtime that draws mesh units"). The
   * `MeshUnitTemplate`s per unit type `loadMeshUnit` was called with -- empty
   * until something calls it, which nothing does yet (the flag: additive,
   * off by construction). A type present here is drawn through
   * `updateMeshUnits` INSTEAD of a billboard, never both -- see the
   * `meshUnitTemplates.has(type.id)` guard in `updateUnits`.
   *
   * A LIST per type rather than one template, since GH-149: `civilians` is a
   * single unit type supplied as four different figures, and each living
   * entity picks one by `units/mesh-variant.ts`. Every other type loads a
   * one-element list and behaves exactly as before. The list is never empty
   * for a key that exists -- `loadMeshUnit` rejects an empty URL list -- so
   * `[0]` is always a template, which is what the single-asset readers here
   * (the `fire` latch) rely on.
   */
  private readonly meshUnitTemplates = new Map<string, readonly MeshUnitTemplate[]>();
  /** One `MeshUnitEntity` per living entity of a mesh-enabled type, keyed by
   *  entity id -- pooled across frames. Once `Sim` reports the entity no
   *  longer alive, its id is deleted from this map in the SAME step that
   *  hands the `MeshUnitEntity` off to `meshDying` (`updateMeshUnits`'s own
   *  prune loop) -- so an id never appears in both collections at once, and
   *  a later spawn reusing the id can never alias the dying entity. */
  /**
   * `setDebugLayerVisible('units', false)` in force -- the ONE piece of
   * shipping-code surface the visual gate's instrument owns.
   *
   * **A plain `root.visible = false` cannot express this, and that is the
   * whole reason this field exists.** `updateMeshUnits` and
   * `updateVehicleMeshes` assign `entity.root.visible` from fog visibility on
   * EVERY frame, so the repaint that is supposed to photograph the units
   * missing is the same call that puts them back. Measured before this
   * landed: hiding "units" on the `vehicle` scenario -- a frame whose subject
   * IS mesh vehicles, 94 objects toggled -- moved 76 px / 0.0100, against
   * 6922 / 0.5014 for hiding scatter in the same frame. It was not measuring
   * the units; it was measuring the few billboard instancers and silhouettes
   * that happen not to be re-asserted.
   *
   * CLAUDE.md recorded that as a layer the seam "cannot measure" and said a
   * real toggle "means a flag the per-frame path consults, which is shipping-
   * code surface this instrument has not earned". The project lead's call on
   * 2026-09-09 was to earn it: `vehicle` is the only gated scenario whose
   * subject is mesh vehicles, and with no reference-free check it is captured
   * and never judged on a runner with no baseline.
   *
   * Costs one boolean read per entity per frame, on a path that already reads
   * fog for the same entity.
   */
  private unitsDebugHidden = false;
  /** GH-2048: `debugSetSunShadows(false)`'s flag, consulted at the top of `frame()`. */
  private sunShadowsDebugOff = false;
  /** GH-2048: `debugTintUnits`' record: each mesh it swapped, with the material it had, and the flat materials it made. */
  private readonly unitTintWas = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private unitTintMaterials: THREE.MeshBasicMaterial[] = [];
  /**
   * A capture-only override (the garage plates, 6 Oct): every unit is drawn
   * STANDING, whatever the sim's brace says. Since #402 a stationary man
   * takes a knee, so a unit spawned for a portrait drops within one tick;
   * the lead wants the plates upright. Presentation only -- the sim still
   * braces, the stance machine is simply not asked -- and set by nothing but
   * `setDebugHoldStanding`, which only a capture tool calls.
   */
  private debugHoldStanding = false;
  /**
   * Unit types whose GLB FAILED to load, with the URL that failed (WP-A3.3,
   * ruling 2). A type here with no template draws `proxyBoxes` instead of
   * nothing -- see `units/proxy-box.ts`. A type merely not loaded YET (a
   * deferred buildable in flight) is not here and draws nothing.
   */
  private readonly meshFailures = new Map<string, string>();
  /** Built on the first failure, never before: a boot where every GLB lands
   *  adds nothing to the scene. */
  private proxyBoxes: ProxyBoxBatch | null = null;
  /**
   * E6 (GH-274) chunk B: one instanced draw per swarm TYPE (`drone_swarm` is the only one), built
   * when that type's template lands (`loadVehicleMesh`). A swarm entity never gets a per-entity
   * clone: `updateVehicleMeshes` skips any type with `swarm !== null` and `updateSwarms` owns it.
   */
  private readonly swarmBatches = new Map<string, SwarmBatch>();
  /** The same batches as an array, for the per-frame paths: iterating a Map allocates an iterator.
   *  Rebuilt by `refreshSwarmBatchList` wherever `swarmBatches` changes. */
  private swarmBatchList: SwarmBatch[] = [];
  /** Per-frame scratch for `updateSwarms`: the env (its methods bound once), one entity input. */
  private readonly swarmEnv: SwarmFrameEnvScratch = {
    simTick: 0,
    simSec: 0,
    groundAt: (x: number, z: number): number => groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, z),
    drawnAt: (side: number, x: number, z: number): boolean => unitIsDrawn(-1, side, this.fogViewer, x, z, this.fogVisibleAt),
    exploredAt: (x: number, z: number): boolean => this.isExplored(x, z),
    bodiesHidden: false,
    quiet: false,
  };
  private readonly swarmInput = newSwarmEntityScratch();
  /** Latched by `onEvents` while `quiet` is set, and spent by the next `updateSwarms`: `main.ts`
   *  clears `setQuiet` before the frame is painted, so `quiet` itself is never true in `frame()`. */
  private swarmCaughtUp = false;
  /** The `swarm` debug layer. A FLAG `updateSwarms` consults every frame, `unitsDebugHidden`'s shape:
   *  the batch rewrites its own `visible` and `count` on every frame, so a one-shot write would be
   *  undone by the very repaint the gate photographs next. */
  private swarmDebugHidden = false;
  /** The `swarm-wrecks` layer, for the same reason (`SwarmBatch.finish` re-derives `visible`). */
  private swarmWrecksDebugHidden = false;
  /** `fire` events from a swarm shooter this frame, by entity: which exits are dives. Cleared at
   *  the end of `updateSwarms`; events arrive (`onEvents`) before the frame that draws them. */
  private readonly swarmDiveRequests = new Map<number, DiveRequest[]>();
  private readonly swarmEvents: SwarmBatchEvent[] = [];
  /**
   * E6 (GH-274) chunk C: every laser beam in the world, one mesh and one draw call
   * (`units/beam-batch.ts`), fed by `updateBeams` from `Sim.beamState` and the `beam` event. Added
   * to the scene here and empty (`visible = false`, 0 draws) until a carrier lases.
   */
  private readonly beamBatch = new BeamBatch(this.scene);
  /** Per carrier weapon slot (key `entity * 2 + slot`): the look's envelopes and last readback. */
  private readonly beamSlots = new Map<number, BeamSlotState>();
  /** Where this frame's beams land, world space, for the fog pass's heat shimmer. */
  private readonly beamShimmerWorld: { x: number; y: number; z: number; amp: number }[] = Array.from(
    { length: BEAM_CAPACITY },
    () => ({ x: 0, y: 0, z: 0, amp: 0 })
  );
  private beamShimmerWorldCount = 0;
  /** Sites handed to the fog pass last frame: what `beamShimmerSites` reads back. */
  private beamShimmerFed = 0;
  /** The list the fog pass is given (references into the pool below, so no tuple is made per frame). */
  private readonly beamShimmerScratch: MutableShimmerSite[] = [];
  private readonly beamShimmerPool: MutableShimmerSite[] = Array.from({ length: SHIMMER_MAX_SITES }, () => [0, 0, 0, 0]);
  private readonly beamDrawScratch: BeamDrawScratch = { ox: 0, oy: 0, oz: 0, ex: 0, ey: 0, ez: 0, look: newBeamLook() };
  private readonly beamTmp = new THREE.Vector3();
  private readonly beamTmpEnd = new THREE.Vector3();
  /** `rl_fire.muzzle` by template, parsed once: it is turret-local, see `vehicleMuzzleOf`. */
  private readonly beamMuzzles = new WeakMap<object, FirePoint | null>();
  private readonly proxyEntries: ProxyBoxEntry[] = [];
  private readonly meshUnitEntities = new Map<number, MeshUnitEntity>();
  /** Mesh units mid-death-fade, not keyed by entity id -- see
   *  `meshUnitEntities`'s own doc comment for why an id-keyed collection
   *  would be the wrong shape once an id can be reused mid-fade.
   *  `units/mesh-death.ts`'s own top comment is the full account of what
   *  this array is for. */
  private readonly meshDying: DyingMeshUnit[] = [];
  /** Permanent mesh wreckage -- the mesh-path counterpart of `renderer.ts`'s
   *  `wrecks`/`wreckLayer`, populated only for a unit type whose GLB
   *  carries a `wreck` `AnimationClip` (`mesh-death.ts`'s own "Wreck
   *  persistence" section). Bounded by `MAX_MESH_WRECKS`, oldest evicted
   *  first (`pushMeshWreck`). */
  private readonly meshWrecks: MeshWreck[] = [];
  /**
   * Snapshot S4 (D4): ids `settleDead` found dead before this renderer's first frame whose settled
   * wreck or body has not been drawn yet, and every id it has ever taken (`settledDeadIds`, so a
   * second call cannot queue one twice). `updateMeshUnits` and `updateVehicleMeshes` consume an entry
   * once that type's template is ready, at most `SETTLE_PER_FRAME` each, and delete it. Empty on every
   * boot that is not a snapshot rejoin.
   */
  private readonly pendingSettle = new Set<number>();
  private readonly settledDeadIds = new Set<number>();
  /** Mesh units mid-DEPARTURE fade -- rescued, not killed. Same shape and
   *  same reasoning as `meshDying` above (not id-keyed, for the identical
   *  reason), a separate array because the two sequences share no state and
   *  advance under different rules: `units/mesh-evac.ts` plays no `down`,
   *  sinks nothing, fades to zero and never yields a wreck. */
  private readonly meshDeparting: DepartingMeshUnit[] = [];
  /**
   * Entity ids the MISSION runtime has reported evacuated (`onMissionEvents`).
   *
   * The whole disambiguation, and it has to be a latch rather than a
   * per-frame read for an ordering reason: `MissionRuntime.step` clears
   * `alive` and emits its `evacuated` event inside the SAME call, one tick
   * before the next `frame()` runs, so by the time `updateMeshUnits`' prune
   * loop sees `alive === 0` the event has already been and gone. This is what
   * it left behind.
   *
   * Never cleared per entity: `Sim.count` is the LIFETIME spawn count and is
   * never decremented (CLAUDE.md, "Known scaling debts"), so an id is never
   * reused and a stale member can never mislabel a later unit's death. It is
   * bounded by the number of civilians a mission ships -- eleven, at the
   * largest -- and is emptied wholesale by `dispose`.
   */
  private readonly evacuated = new Set<number>();
  /**
   * GH-85: entity ids whose death was their own warhead going off
   * (`units/kamikaze-blast.ts`). A third fork beside `evacuated` and
   * `removed`, latched in `onEvents` for the same ordering reason as
   * `evacuated`: the frame that notices `alive === 0` runs after the event
   * has gone. A munition that went off leaves no wreck and no corpse -- the
   * blast is the whole of its end. Never cleared per entity, for
   * `evacuated`'s reason (ids are never reused); bounded by the kamikazes a
   * mission fields, and emptied wholesale by `dispose`.
   */
  private readonly detonated = new Set<number>();

  /**
   * GH-763: ids of units that died while buried in a tunnel route. A collapse
   * clears `tunnelIn` in the same tick it kills (`Sim.collapseTunnel`), and
   * the sim position still holds the tile the unit went down at, so a death
   * keyed on `alive === 0` alone drew a dying body on the surface, far from
   * the route. Latched by `snapshot()` from `buriedLast`, the previous tick's
   * `tunnelIn >= 0`. A unit that died underground leaves no body (the
   * collapse effect at the route is its whole end). Ids are never reused.
   */
  private readonly buriedDeaths = new Set<number>();
  /** 1 while the entity was alive and `tunnelIn >= 0` at the last `snapshot()`. */
  private readonly buriedLast: Uint8Array;

  /**
   * Vehicle meshes (mesh-unit-contract v2). One `VehicleMeshTemplate` per
   * unit type `loadVehicleMesh` was called with -- the rigid,
   * hull-plus-pivot-turret counterpart of `meshUnitTemplates` above, kept in
   * its OWN map rather than folded into that one: `updateVehicleMeshes`
   * drives a plain `Object3D.clone`/turret-pivot rotation, and its mixer is
   * OPTIONAL (null for every shipped GLB) rather than the guaranteed one a
   * clip, so sharing one map (and thus one draw-time branch) would force
   * `updateMeshUnits`' loop to guess which shape each entry needs.
   */
  private readonly vehicleMeshTemplates = new Map<string, VehicleMeshTemplate>();
  /** Per-seat kit (Task 6): each (side, type id)'s template key, memoised
   *  by `vehicleTemplateKey` so a frame never re-compares the two tier
   *  tables. Indexed by side; empty, and never read, without
   *  `unitKitTiersBySide`. */
  private readonly templateKeysBySide: Map<string, string>[] = [];
  /** Unit type id -> the world-space extents of its LIVING vehicle body
   *  (`x`/`y`/`z` = width/height/depth in tiles), measured off the loaded
   *  template in `loadVehicleMesh` -- the exact counterpart of
   *  `buildingMeshBounds` above, filled at the same moment its own map is
   *  and recomputed on a reload rather than carried on the template, so a
   *  re-export cannot leave a stale size behind.
   *
   *  `vehicleShroudBounds` excludes the `death_root` subtree (R-O): a
   *  wreck's parts are displaced OUTWARD by the wreck recipe, so measuring
   *  the whole clone would size the shroud from scattered debris rather than
   *  from the body it has to cover. */
  private readonly vehicleMeshBounds = new Map<string, THREE.Vector3>();
  /** One `VehicleMeshEntity` per living entity of a vehicle-mesh-enabled
   *  type, keyed by entity id -- pooled across frames like `meshUnitEntities`.
   *  On death it is handed to `vehicleDying` when its template carries the
   *  `wreck` clip, and torn down immediately when it does not (the state
   *  every shipped vehicle was in before the 2026-09-15 wreck pass). */
  private readonly vehicleMeshEntities = new Map<number, VehicleMeshEntity>();
  /** Vehicles mid-death-fade -- the rigid counterpart of `meshDying`, a
   *  separate array for the same reason `meshDeparting` is: the two
   *  sequences share no state and step through different code
   *  (`units/mesh-vehicle-death.ts`). Not keyed by entity id, for the reason
   *  `meshUnitEntities`'s own doc comment gives. Their WRECKS are not
   *  separate: a finished vehicle wreck is pushed into `meshWrecks` above,
   *  so one cap and one fog rule cover both asset classes. */
  private readonly vehicleDying: DyingVehicle[] = [];

  /**
   * Building meshes (mesh-unit-contract v2). One `BuildingMeshTemplate` per
   * structure TYPE's IDLE file, keyed the same way `structureIdle` is --
   * presence here means "this type draws a mesh instead of a billboard",
   * mirroring `meshUnitTemplates.has(type.id)`'s "mesh wins" rule for units.
   */
  private readonly buildingMeshIdleTemplates = new Map<string, BuildingMeshTemplate>();
  /** The WRECK sibling -- absent for a type whose `loadBuildingMesh` call
   *  carried no wreck URL. */
  private readonly buildingMeshWreckTemplates = new Map<string, BuildingMeshTemplate>();
  /** Field works (#277 Task 13): the CONSTRUCTION template of the four KDF
   *  works, and its measured height (world units, MESH_SCALE applied, before
   *  the per-instance fit) -- the clip plane rises over it. */
  private readonly buildingMeshConstructionTemplates = new Map<string, BuildingMeshTemplate>();
  private readonly buildingConstructionHeight = new Map<string, number>();
  /** One entry per UNFINISHED structure (progress < ONE) of a type with a
   *  construction template, by structure index: the clone, and the clip plane
   *  and private material clones that go with it. Bounded by the sim's
   *  `MAX_SITES`. Removed on completion, cancel, death and dispose. */
  private readonly buildingConstruction = new Map<
    number,
    { readonly root: THREE.Object3D; readonly clip: ConstructionClip; readonly heightWorld: number; readonly groundY: number }
  >();
  /** GH-469: unit types / wreck types whose template textures are still
   *  ENCODED (`coldGltfLoader`). Never drawn while listed; see `warmUnitMesh`. */
  private readonly coldUnitTypes = new Set<string>();
  private readonly coldWreckTypes = new Set<string>();
  /** GH-2190 (the lead's ruling, 20 Dec: option B with C as the fallback): building types whose wreck template loads at the FIRST
   *  HIT on the type, not at level load (`deferBuildingWreckMeshes`). A type is here until its load starts, then in
   *  `wreckLoadsInFlight` until it lands or fails. While a type is in either, a dead building of it keeps its standing clone under
   *  the collapse cloud (`wreckAwaited`), as a cold wreck does (GH-469): never a procedural wreck in the gap. */
  private readonly deferredWreckTypes = new Set<string>();
  private readonly wreckLoadsInFlight = new Map<string, Promise<void>>();
  /** GH-2190: what is left (frame-clock ms) of each dead building's wait for its type's wreck. The hold lasts at most the collapse
   *  cloud's life (`COLLAPSE_SHROUD_DURATION_MS`), counted from the death (`beginCollapseShroud`; the first held frame when no
   *  cloud spawned) on the cloud's own clock (`stepCollapseShrouds`), so a pause or a slow replay cannot leave a dead building
   *  standing in clear air, read as alive. Past it the standing clone goes, and the wreck stands up whenever the template lands.
   *  An expired entry stays at 0 so the hold never restarts; it goes when the wait ends. */
  private readonly wreckHoldLeftMs = new Map<number, number>();
  /** The app's loader for a deferred wreck (its URL and its failure report); null until `deferBuildingWreckMeshes`. */
  private deferredWreckLoad: ((typeId: string) => Promise<void>) | null = null;
  /** GH-2190: each wreck texture decode in flight, by type, so `wrecksReady` can wait on it. */
  private readonly wreckWarms = new Map<string, Promise<void>>();
  /** Decodes in flight, so a cue that repeats every tick starts one. */
  private readonly warmingTemplates = new Set<string>();
  /** `warmColdTextures`' decoder; undefined is three's own options. A seam
   *  for the node tests, which have no `createImageBitmap`. */
  private imageDecoder: ImageDecoder | undefined = undefined;
  /** One clone per LIVING structure of a mesh-enabled type, keyed by
   *  structure index (`Sim.structures`' own row index, stable for a
   *  structure's whole lifetime -- unlike an entity id, a structure index is
   *  never reused mid-mission). A building never moves and never turns, so
   *  unlike `vehicleMeshEntities` this clone is positioned exactly once, at
   *  creation, not every frame. */
  private readonly buildingMeshIdleEntities = new Map<number, THREE.Object3D>();
  /** The WRECK sibling -- one clone per DEAD structure of a mesh-enabled
   *  type whose wreck template loaded. */
  private readonly buildingMeshWreckEntities = new Map<number, THREE.Object3D>();
  /**
   * GH #143 follow-up: every WRECK root currently mid-`buildingSettleScale`
   * grow-in, keyed the same way `buildingMeshWreckEntities` is (structure
   * index) -- `updateBuildingMeshes` inserts an entry the instant it
   * instantiates a new wreck clone, `stepBuildingMeshSettle` advances and
   * evicts finished ones every frame. `baseScaleY` is the root's own
   * template-baked Y scale (`MESH_SCALE`, captured once rather than
   * re-imported, in case a future template ever varies it) -- `scale.y` is
   * set to `baseScaleY * buildingSettleScale(t).scaleFactor` each frame,
   * `x`/`z` left untouched, so only the building's HEIGHT grows in, not its
   * footprint (a widening footprint would visibly slide the walls past the
   * ground tile boundary the sim already fixed at spawn).
   */
  private readonly buildingMeshSettling = new Map<number, { root: THREE.Object3D; t: number; baseScaleY: number }>();
  /**
   * GH-974 (design decision 7): the `per_tile` structures (walls, fences,
   * HESCO, T-walls, sandbags) draw INSTANCED -- one `InstancedMesh` per
   * (type, template mesh, damage state) -- rather than as a clone per tile.
   * `units/structure-instances.ts` is the whole argument. The clone maps above
   * keep every other building; a per-tile tile is in exactly one of the two,
   * decided by `perTileInstanced`.
   */
  private readonly structureInstances: StructureInstances;
  /**
   * GH-2099: the rigid parts of the living vehicles, drawn instanced (`units/vehicle-instances.ts`). The clones in
   * `vehicleMeshEntities` stay the per-entity STATE and the transform source; this is who draws what they share.
   */
  private readonly vehicleInstances: VehicleInstances;
  /** The one `GearDraw` every moving hull's `syncVehicleParts` call is handed, refilled per entity (no allocation per hull per frame). */
  private readonly gearDraw: { -readonly [K in keyof GearDraw]: GearDraw[K] };
  /** A wreck mid grow-in on the instanced path: its placement and clock. The
   *  clone path keeps these on `buildingMeshSettling`'s roots. */
  private readonly instancedSettling = new Map<number, { t: number; spec: InstanceRootSpec }>();
  /**
   * GH-2030: the instanced-type buildings that stand as a CLONE for now, because something needs a per-object material
   * hook an instance cannot carry (the roof cutaway's cut material, a hole in a wall). `promoteToClone` adds,
   * `demoteToInstance` removes; a holed building is never demoted (a hole is world state). Presentation only.
   */
  private readonly cloneForced = new Set<number>();
  /** The buildings a garrison cut holds as clones, rebuilt with the garrison triggers (`collectGarrisonCutTriggers`). */
  private garrisonCutNeeds = new Set<number>();
  /** The buildings the cutaway reaches THIS frame (a selected unit near, a volume over): not demoted while there. */
  private readonly cutNeedsFrame = new Set<number>();
  /**
   * Damage states (GH-31, A3.2 remainder; `units/building-damage.ts` is the
   * whole table). `buildingScars` is the per-TYPE memo of scarred material
   * clones; `buildingDamageBand` is the band each standing clone currently
   * draws, keyed by structure index, so a `structureHit` that stays inside
   * the band costs nothing and a frozen gate frame cannot drift;
   * `buildingBurning` is every structure throwing `structure_burning` on
   * the renderer's own timer -- `remainingMs` is `Infinity` while it stands
   * and `WRECK_BURN_SECONDS` once it has fallen (the hand-off to the wreck,
   * made in `updateBuildingMeshes`). All three are presentation: they read
   * `hp`/`maxHp` and write nothing back (invariant 4).
   */
  private readonly buildingScars = new Map<string, BuildingScarMaterials>();
  private readonly buildingDamageBand = new Map<number, number>();
  /**
   * GH-1225 slice 1, the roof cutaway (`units/building-cutaway.ts`, `units/cut-material.ts`): the live volumes, keyed by the
   * selected unit that asked for each, on the FRAME clock; the shared volume block every cut clone binds by reference, minted on
   * the first cut and never before; and the buildings a volume reaches now, each with its cut clones and the root they were put
   * on. Empty while nothing is selected, so a gated capture mints nothing (`cutawayCount`). Presentation only (invariant 4).
   */
  private readonly cutaway = new CutawayTable();
  private cutUniforms: CutUniforms | null = null;
  private readonly buildingCuts = new Map<number, { root: THREE.Object3D; mats: BuildingCutMaterials }>();
  /** Each standing clone's drawn roof, world Y (tiles), read once from its frozen bounds: a standing building never moves. */
  private readonly buildingRoofY = new Map<number, { root: THREE.Object3D; y: number }>();
  /** GH-1225 rim: the wall a cut keeps, per STRUCTURE (its plot's fit scales the clone and its slab), measured once (`keptWallOf`). */
  private readonly keptWallByStructure = new Map<number, { root: THREE.Object3D; kept: number }>();
  /** The top occupied floor of a multi-floor garrisoned building: its floor height and the wall a cut keeps above it (`topFloorOf`). */
  private readonly topFloorByStructure = new Map<number, { root: THREE.Object3D; floor: number; kept: number; modelled: boolean }>();
  /** Garrison floor caps: a slab under the troops of a cut building whose mesh models no floor at the top-floor height. Scene children, never clone children (the cut skin would re-skin them). */
  private readonly garrisonFloors = new Map<number, THREE.Mesh>();
  private readonly garrisonFloorGroup = new THREE.Group();
  /** GH-1869: the buildings that want a floor cap this frame, refilled by `placeGarrisonStations`; a field, so no frame allocates one. */
  private readonly garrisonFloorsWanted = new Set<number>();
  /** GH-1869: the empty want, for every caller that takes all the caps down (never written to). */
  private static readonly NO_GARRISON_FLOORS: ReadonlySet<number> = new Set<number>();
  /** World Y lift of each garrisoned unit drawn in a CUT building: its top floor (`placeGarrisonStations`). Empty when nothing is cut. */
  private readonly garrisonStationLift = new Map<number, number>();
  private readonly cutTriggers: CutTrigger[] = [];
  private readonly cutVolumes: CutVolume[] = [];
  /** GH-1225 slice 2: the shared shadow and AO mask materials, minted with the first cut, never before. */
  private cutMask: CutMaskMaterials | null = null;
  /** GH-1225 slice 2: the garrisons the viewer may know about, as triggers, re-derived only when the tick, the fog array or the
   *  standing clones moved (the banner's own key: garrisons change on a tick). */
  private garrisonCutTriggers: CutTrigger[] = [];
  private garrisonCutKeyState: { tick: number; fog: Uint8Array | null; clones: number } = { tick: -1, fog: null, clones: -1 };
  /** GH-1225 slice 2: where each garrisoned unit inside a CUT building is drawn this frame (x, z), by entity; empty while no
   *  building is cut, so the uncut draw reads the sim's position exactly as before. */
  private readonly garrisonStationAt = new Map<number, [number, number]>();
  /**
   * GH-31, the vehicle half: the per-TYPE memo of scarred hull materials
   * (`units/vehicle-damage.ts`). The band each hull is drawn at lives on the
   * entity itself (`vehicleDrawnBand`), so a rebuilt clone starts clean.
   */
  private readonly vehicleScars = new Map<string, VehicleScarMaterials>();
  /**
   * L3 (GH-943): the team-colour mask's three shared slot colours (own, hostile, neutral; linear, rewritten by
   * `setTeamColors`) and the per-TEMPLATE memo of colour-slot variants of the hull's authored materials
   * (`units/team-mask.ts`). A variant is cut on a living vehicle's instantiation; a wreck takes none.
   */
  private teamMaskSlots: TeamMaskSlots | null = null;
  private readonly vehicleTeamMaterials = new Map<string, VehicleTeamMaterials>();
  /**
   * GH-1096 S1: this renderer's Roaring Lion insignia: the one distance-field texture (a placeholder until
   * `RendererOptions.insigniaSdfUrl` lands), the paint colour and the pixel ratio every insignia variant reads
   * (`units/insignia.ts`). Released in `dispose`.
   */
  private readonly insigniaShared = new InsigniaShared();
  private readonly buildingBurning = new Map<number, { accumMs: number; remainingMs: number }>();



  /**
   * Task B3.13/B3.14: combat feedback's draw path. `emitterLibrary` and
   * `particleSystem` are wired by `useEmitters` below -- `particleSystem`
   * stays `null` until then, exactly like `PixiRenderer.particles`, since a
   * `ParticleSystem` needs the app's `resolve` callback to construct.
   * `tracers` starts empty and is populated by `onEvents`'s own `fire` case
   * (Task B3.14), mirroring `PixiRenderer.tracers`.
   *
   * Two `ParticleInstancer`s, not one: Task B3.14 splits B3.13's single
   * merged mesh back into a below/above pair on the `depthTest` axis -- see
   * `units/fx.ts`'s own top comment, "The `above_units` split (B3.14)", for
   * the full reasoning and cost. `particleInstancerBelow`/`particleInstancerAbove`/
   * `tracerBatch` all exist unconditionally from construction, independent
   * of whether `useEmitters` has run yet or any tracer has ever spawned, so
   * `frame()` always has something to call `.update()` on.
   */
  private readonly emitterLibrary = new EmitterLibrary();
  private particleSystem: ParticleSystem | null = null;
  private tracers: TracerModel[] = [];
  /** Fire link (`units/fire-link.ts`): who the selection is shooting,
   *  shown as a pulse on the target per shot and a flash when a round
   *  lands -- the duel line's replacement. */
  /** Fire link's own presentation clock, seconds: the clamped frame clock
   *  every FX ager already runs on. Never a sim tick, never read back. */
  private fireLinkClockS = 0;
  /** `pulse`: one contracting ring per shot the selection fired. */
  private fireLinkPulses: { target: number; bornS: number }[] = [];
  /** `flash`: a hit on `target` that will be SEEN to land at `startS`. */
  private fireLinkFlashes: { target: number; startS: number }[] = [];
  /** `flash`: the silhouette meshes currently wearing the flash material,
   *  by entity, with the material each one wore before. */
  private readonly fireLinkFlashed = new Map<number, { mesh: THREE.Mesh; was: THREE.Material | THREE.Material[] }[]>();
  /** One flash material per SIDE, built on first use (polish VR-12): the
   *  flash wears the TARGET's team colour, like the pulse it accompanies. */
  private readonly fireLinkFlashMaterials = new Map<number, THREE.MeshBasicMaterial>();
  /** GH-705 (the lead's ruling, 23 Oct 2026): the viewer's OWN units standing
   *  in smoke wear their occlusion outline through it. Two materials, both the
   *  viewer-side silhouette with `depthTest: false` (stencil punch kept):
   *  one for vehicles at the normal ring width, one for infantry at a thinner,
   *  zoom-tapered one (a 2.5 px ring on a 25-60 px figure fills its gaps).
   *  `smokeOutlined` holds each swapped entity's silhouette meshes and which
   *  material they wear. Read-only on the sim (invariant 4). */
  private smokeOutlineVehicleMaterial: THREE.MeshBasicMaterial | null = null;
  private smokeOutlineInfantryMaterial: THREE.MeshBasicMaterial | null = null;
  private readonly smokeOutlined = new Map<number, THREE.Mesh[]>();
  private smokeOutlineOn = true;
  /** Set by the `overlays` layer; a material created AFTER the layer was
   *  hidden must start hidden too. */
  private smokeOutlinesHidden = false;
  /** GH-943 P3 (T5): set by the `outline` layer (the team and smoke silhouettes only). Composed with `smokeOutlinesHidden` by
   *  `writeSilhouetteVisibility`, the one writer of those materials' `visible`. */
  private outlineDebugHidden = false;
  private readonly particleInstancerBelow = new ParticleInstancer(PARTICLE_CAPACITY, FX_LAYER_BELOW, true, false);
  private readonly particleInstancerAbove = new ParticleInstancer(PARTICLE_CAPACITY, FX_LAYER_ABOVE, false, false);
  /**
   * Additive siblings of the two instancers above -- see `FX_LAYER_BELOW`'s
   * own doc comment and `units/fx.ts`'s `createParticleMaterial` for the
   * full reasoning. Exist unconditionally from construction, same as their
   * normal siblings, so `frame()` always has something to call `.update()`
   * on regardless of whether any emitter has spawned an additive particle
   * yet.
   */
  private readonly particleInstancerBelowAdditive = new ParticleInstancer(
    PARTICLE_CAPACITY,
    FX_LAYER_BELOW_ADDITIVE,
    true,
    true
  );
  private readonly particleInstancerAboveAdditive = new ParticleInstancer(
    PARTICLE_CAPACITY,
    FX_LAYER_ABOVE_ADDITIVE,
    false,
    true
  );
  private readonly tracerBatch = new TracerBatch(TRACER_CAPACITY);

  /**
   * GH-145: rounds from indirect weapons, in flight. Exactly the shape
   * `tracers`/`tracerBatch` above have -- populated by `onFire`, aged by
   * `updateFx` on real frame seconds, drawn by one batched mesh that exists
   * unconditionally from construction and draws nothing until fed.
   *
   * A shell REPLACES the tracer for its own shot rather than joining it;
   * see `onFire`'s own comment at the branch, and `units/shells.ts`'s top
   * comment for why indirect fire drawing a flat ground-level ribbon was
   * the bug rather than the baseline.
   */
  private shells: ShellModel[] = [];
  /** GH-709 (E3): collects a cluster round's `submunition` events into their
   *  burst centre. Presentation state only. */
  private readonly clusterBursts = new ClusterBurstGrouper();
  private readonly shellBatch = new ShellBatch(SHELL_CAPACITY);

  /**
   * GH-149: rounds from DIRECT weapons, in flight -- the tank's `bolt` and
   * the missile a helicopter, an AT team or an RPG gunner launches.
   *
   * A second array and a second batch rather than a `kind` test inside the
   * first, because the two differ in three things at once and every one of
   * them is per-BATCH rather than per-shell: the material's `depthTest`, the
   * mesh's render-order band, and the colour pair `update` is handed
   * (`shellColors` for an arcing round since GH-149's recolour,
   * `tracerColors` for a direct one). `SHELL_PROFILES[kind].indirect` is the
   * single authored fact that routes a shell to one or the other, read
   * through `isIndirectShell` at the one place it is decided (`onFire`).
   */
  private bolts: ShellModel[] = [];
  private readonly boltBatch = new ShellBatch(BOLT_CAPACITY, {
    depthTest: true,
    renderOrder: FX_RENDER_ORDER,
  });
  /**
   * GH-250: ATGMs and RPGs -- body, glow and smoke trail, three meshes that
   * share one flight list. A missile left the bolt batch because it is not a
   * streak (see `units/missiles.ts`); spec D5 keeps this file's share of it
   * to this field, the `onFire` branch, one call each in `updateFx`, `aps`,
   * `useEmitters`, `dispose` and the scene add, the `missiles` debug case and
   * `spawnMissileImpactFx`.
   */
  private readonly missileFx = new MissileFx();
  /** What `missileFx.step` tracks a guided missile's target through: this
   *  renderer's own `curX`/`curY` and the sim's `alive`, bound ONCE in the
   *  constructor rather than built every frame. All three are fixed-capacity
   *  typed arrays allocated once and never replaced, so the binding stays
   *  current -- the values move, the arrays do not. Read-only on the sim. */
  private readonly missileTrack: TargetTrack;

  /**
   * Phase C: the unit overlay tier -- see `units/overlays.ts`'s own top
   * comment for why this is two batches, not one. Both sized off `sim
   * .capacity` (`OVERLAY_VERTICES_PER_ENTITY`'s own doc comment), which is
   * not known until the constructor body runs (a class field initializer
   * like `tracerBatch` above executes before `sim`/`opts`'s constructor-
   * parameter assignment does, so neither can be a bare field initializer
   * the way every fixed-capacity FX batch above is) -- assigned in the
   * constructor body instead, from the `sim`/`opts` PARAMETERS directly,
   * the same pattern `this.unitGroup`/`this.prevX`/etc. already use just
   * below.
   */
  private readonly overlayBatch: OverlayBatch;
  /** The held-building banner (lead ruling 2026-10-14, `units/garrison-
   *  banner.ts`): every banner on the map in one instanced mesh, swaying on
   *  the crowns' own sim clock (`sway.time`, shared by reference). It
   *  replaced the held badge this class used to draw in `updateOverlays`. */
  private readonly garrisonBanners = new GarrisonBannerBatch(this.sway.time, undefined, this.windU);
  /** Each garrisonable building TYPE's banner spot, read once off its
   *  standing template as it loads (`loadBuildingMesh`); null where neither
   *  camera-facing face has room for one. */
  private readonly bannerSpots = new Map<string, BannerSpot | null>();
  /** What the banner set was last derived from: the tick, the fog it was
   *  judged against and the team colours. Garrisons change only on a tick and
   *  fog only on a recompute, so a frame between them reuses the answer. */
  private bannerKey: { tick: number; fog: Uint8Array | null; colors: readonly string[] | null; spots: number } = {
    tick: -1,
    fog: null,
    colors: null,
    spots: -1,
  };
  private readonly bannerEntries: { s: number; matrix: THREE.Matrix4; hex: string }[] = [];
  /** #470: every objective zone's hatched ground band (`units/zone-band.ts`).
   *  In its own group so the `overlays` debug layer can hide it without
   *  fighting `endFrame`, which owns the mesh's own `visible`. */
  private readonly zoneBand = new ZoneBandBatch();
  private readonly zoneBandGroup = new THREE.Group();
  /** S-F F2 C3: the world supply route (`supply-route.ts`), band 0.2, on
   *  demand. Its group holds a mesh only while routes are drawn. */
  private readonly supplyRoute = new SupplyRouteMesh();
  /** GH-279: the refuge ring's one slot (`pingRefuge`). Aged in `frame()`
   *  from the frame clock, drawn in `updateOverlays`. */
  private readonly refugePing = new GroundPing();
  private readonly numeralBatch: NumeralBatch;
  /** The veterancy chevron -- `NumeralBatch`'s structural twin, same reason
   *  for a constructor-body assignment rather than a field initializer.
   *  See `units/overlays.ts`'s own `ChevronBatch` doc comment. */
  private readonly chevronBatch: ChevronBatch;
  private readonly silhouetteMeshMaterials: THREE.MeshBasicMaterial[];
  /** Frame counter Pixi's own pulsing overlays (`Math.sin(this.frameN *
   *  k)`) are keyed off -- `PixiRenderer.frameN` (`renderer.ts:1881`,
   *  `this.frameN++`), incremented once per `frame()` call (display refresh
   *  rate, NOT the sim's fixed 20 Hz tick, matching Pixi's own cadence
   *  exactly since this is presentation-only animation, invariant 1 is
   *  about simulation, not this). */
  private frameN = 0;
  /** A fading move/attack order crosshair per recent command -- the three.js
   *  counterpart of `PixiRenderer.orderMarkers` (`renderer.ts:488`). */
  private orderMarkers: { x: number; y: number; ttl: number }[] = [];
  /**
   * WP-P3 (PA-09): what the last `updateOverlays` drew for the selection,
   * counted at the draw calls themselves -- range envelopes, route paths,
   * route destination marks and live order crosshairs. Read by the
   * group-clutter spec (`ThreeRenderer.group-clutter.test.ts`) and nothing
   * else; a count kept beside the draw, not recomputed from the selection,
   * so a draw path that forgets the rule shows up here.
   */
  readonly overlayCensus = { envelopes: 0, routes: 0, destinations: 0, orderMarkers: 0 };

  /**
   * Task B4.2: fog of war. Per tile: 0 never seen, 1 explored but not
   * currently observed, 2 in sight right now -- the three.js counterpart of
   * `PixiRenderer.fog` (`renderer.ts:198`), owned here and reassigned (not
   * mutated) each recompute, matching `./fog.ts`'s `computeFog` returning a
   * fresh array rather than writing through `prev` -- see that module's own
   * doc comment.
   */
  private fog: Uint8Array;
  /** Counts `snapshot()` calls -- `recomputeFog` runs on every FOURTH one,
   *  mirroring Pixi's own `this.fogTick++ % 4 === 0` (`renderer.ts:733`): 5
   *  Hz at the sim's 20 Hz tick. Fog only needs to keep up with movement, not
   *  the tick rate. */
  private fogTick = 0;
  /** Set whenever `recomputeFog` produces new fog data; cleared once
   *  `frame()` has rebuilt `shroud` from it. Mirrors Pixi's own `fogDirty`
   *  (`renderer.ts:200`) -- avoids re-blurring and re-uploading the shroud
   *  image on every 60 Hz `frame()` when the underlying data only changes at
   *  5 Hz. */
  private shroudDirty = true;
  /**
   * Sight radius in tiles, indexed by unit TYPE index (not per entity) --
   * `./fog.ts`'s own `FogInput.sightByType` doc comment names this as an
   * efficiency-only deviation from Pixi's per-entity `fx.toNumber(type
   * .sight)` lookup, behaviourally identical because sight is a property of
   * the TYPE, identical for every living entity of it. Built ONCE, in the
   * constructor, not per frame: `main.ts` finishes every `sim.addUnitType`
   * call (line 438) before constructing this renderer (line 517), so
   * `sim.unitTypes` is already complete and never grows afterward -- the
   * same precondition `unitInstancers`/`turretInstancers` already rely on
   * implicitly (a unit type discovered only via `loadSprites`, never via a
   * NEW `sim.unitTypes` entry appearing later).
   */
  private readonly sightByType: Float64Array;
  /**
   * Task 10: fog of war on screen. The shroud is the feathered R8 IMAGE of
   * `this.fog` (`./shroud-texture.ts`); `fogPass` is what samples it, by the
   * world position the depth buffer reports (`./fog-pass.ts`). Together they
   * replace `FogMesh`, which drew one `depthTest: false` black quad per
   * non-visible tile at render band 10 -- a recipe that could not tell a
   * roof from the ground under it and staircased every fog edge.
   *
   * The split across the two fields is the constructor/`init()` line every
   * GPU-touching thing in this class already respects: a `DataTexture` is a
   * plain JS object and can be built in the constructor the nine
   * `ThreeRenderer*.test.ts` fakes drive, while the pass belongs to the post
   * chain and is therefore built in `init()` alongside it. `post-chain.ts`
   * explicitly does NOT own a pass handed to `setFogPass`, so `dispose()`
   * below releases both of these.
   */
  private readonly shroud: ShroudTexture;
  private fogPass: FogPassLike | null = null;
  /**
   * Task 13: ambient occlusion, the contact shadow under a hull and along a
   * wall base. Built in `init()` for the same reason the fog pass is (it
   * belongs to the post chain, and the nine `ThreeRenderer*.test.ts` fakes
   * never get that far), and held as a field for the same reason too:
   * `post-chain.ts` does not own a pass it was handed, so `dispose()` below
   * is the only thing that can release this one.
   */
  private aoPass: Pass | null = null;
  /**
   * Shell upgrade Phase 0: the corner vignette (`./vignette-pass.ts`), the
   * half of "the world no longer ends in a hard diagonal" that lives in the
   * post chain rather than in the scene -- `skirtMesh` below is the other.
   * Not a pass: since GH-829 it is a switch on the chain's own `OutputPass`
   * (`post.vignette`), set in `init()` and held as a field because the nine
   * `ThreeRenderer*.test.ts` fakes never reach `init()`.
   *
   * `setDebugLayerVisible('vignette', ...)` flips its `enabled` and the
   * visual gate's toggle check is the only thing that proves it still
   * contributes pixels.
   */
  private vignettePass: OutputVignetteLike | null = null;
  /** L2 (GH-943): the grade folded into `OutputPass` (`output-grade.ts`). Held for the `grade` debug layer and `setGrade`. */
  private gradePass: OutputGradeLike | null = null;
  /** `RenderQuality.grade` of this renderer's preset: false on `low`, whose `setGrade` then builds nothing. */
  private gradeAllowed = true;
  /**
   * Defilade Task 4: the selective HDR bloom (`./bloom.ts`), after AO and
   * before `OutputPass`. Built in `init()` only when `quality.bloom` asks
   * (`high` and `medium`, at a quarter of the drawing buffer; `low` never
   * builds one), held for the same two reasons `aoPass` is -- the chain does
   * not own it, and the `ThreeRenderer*.test.ts` fakes never reach `init()`.
   * The composer resizes it with every other pass (`fitToHost` ->
   * `post.setSize`), and `QuarterBloomPass.setSize` keeps it at a quarter.
   * Typed as the concrete class because `setDebugLayerVisible('bloom', ...)`
   * flips its `enabled`, `vignette`'s shape.
   */
  private bloomPass: QuarterBloomPass | null = null;
  /**
   * The ground beyond the map (`./terrain/skirt.ts`). Built and added in the
   * CONSTRUCTOR, unlike every other terrain mesh in this class: it is a
   * function of `sim.width`/`sim.height` alone, so a `rebuildTerrain` -- a
   * destroyed structure, an elevation edit -- has nothing to say about it
   * and rebuilding it there would be 114-179 ms of work for an identical
   * quad. Disposed in `dispose()` with everything else added once here.
   */
  private readonly skirtMesh: SkirtMesh;
  /** The valley backdrop (`./terrain/backdrop.ts`), built from
   *  `opts.backdrop` once BOTH the kit has loaded and the elevation is known;
   *  null on every other map, and on this one while the kit is loading or if it
   *  failed (today's skirt, to the bit). */
  private backdrop: Backdrop | null = null;
  /** The kit GLB, read (`loadBackdropKit`); owned here, disposed in `dispose()`. */
  private backdropKit: LoadedBackdropKit | null = null;
  /** The kit landed after the first terrain build: `frame()` builds the backdrop on its own, without a terrain rebuild. */
  private backdropDirty = false;
  /** Fetch + Draco decode + atlas decode + contract checks of the last kit read, for `backdropStats`. */
  private backdropKitReadMs = 0;
  /** The rim signature the standing backdrop was built for (undefined forces a rebuild). */
  private backdropLevels: number | undefined = undefined;
  private backdropShown = true;
  /** Read by the prototype's capture tool. */
  backdropStats: (Backdrop['stats'] & { kitReadMs: number }) | null = null;
  /**
   * Phase D readiness fix: `sim.smoke` on screen -- see `smoke-mesh.ts`'s own
   * top comment for the full port account. Unlike the shroud, there is no
   * dirty flag gating this one: Pixi's own smoke loop (`renderer.ts:2576`)
   * runs unconditionally every `frame()` call, not behind `fogDirty`, so
   * `smokeMesh.update` is called the same way, every `frame()`, below.
   */
  private readonly smokeMesh: SmokeMesh;
  /**
   * Phase C: tunnel trails, the three.js counterpart of `PixiRenderer
   * .drawTrail` (`renderer.ts:1121-1167`) -- see `./trail-mesh.ts`'s own top
   * comment for the full port account, including why its `renderOrder`/depth
   * recipe deliberately diverges from the retired `FogMesh`'s.
   */
  private readonly trailMesh: TrailMesh;
  /** Set on the SAME `fogTick` cadence as `shroudDirty` -- Pixi's own
   *  `snapshot()` refreshes fog and trail off one shared `refresh` gate
   *  (`renderer.ts:733-735`, "the trail rides the same cadence, since its
   *  stamp/decay clock is slower still"), so this backend reuses `fogTick`
   *  rather than a second, independently-ticking counter that could drift
   *  out of step with it. */
  private trailMeshDirty = true;
  /** GH-227: the tunnel mouth / vent / spoil-heap props, rebuilt on the same
   *  `trailMeshDirty` cadence from the same sim reads the trail uses, under
   *  the same identification rule -- see `./tunnel-props.ts`. */
  private readonly tunnelProps = new TunnelProps();
  /** GH-471: the x-ray reveal of an identified route -- the bore, its shafts,
   *  the fighters inside and the discovery beat (`./tunnel-xray.ts`). It
   *  replaces the trail's identified-line rung (`buildTrailInput`). Reads
   *  only: `tunnelContactLevel`, `markerSeesTile`, `state.tunnelIn` and the
   *  `tunnelContact` event. */
  private readonly tunnelXray: TunnelXray;
  /** The route set and the elevation grid the bore was built over; a change
   *  in either rebuilds it. */
  private xrayBuiltFor = -1;
  private xrayBuiltElevation: unknown = null;
  /** Each route's own tiles, for the 5 Hz "does a carrier see it" read. */
  private xrayRouteTiles: number[][] = [];
  /** Scratch for the per-frame occupant list. */
  private readonly xrayOccupants: [number, number][] = [];

  /**
   * Vehicle track marks (tread ruts, tyre prints), now stamped into
   * `decalsFading` -- see `./vehicle-tracks.ts`'s own top comment for the
   * roster and footprint account. `vehicleTrackAccumTiles` is the
   * per-entity distance-since-last-stamp accumulator `stepTrackAccum`
   * carries forward; `vehicleTrackSeeded` mirrors `turretSeeded`/
   * `animSeeded`'s own pattern -- an entity's first tick only records its
   * position, so a freshly spawned or reinforced vehicle does not stamp a
   * phantom line from `(0, 0)` (the `Float64Array` zero-fill) to its actual
   * spawn tile. There is no track clock of its own any more: a print is
   * dated `stampSimMs(tickCount)` and aged by the decal material's sim-time
   * `uNowSec`.
   */
  private readonly vehicleTrackAccumTiles: Float64Array;
  private readonly vehicleTrackSeeded: Uint8Array;
  /** GH-2056: the per-tile traffic weight and the layers laid (`units/ground-wear.ts`), written once per sim tick. */
  private readonly groundWear: WearState;
  /** GH #144: `SmokeMesh`'s own animation clock, in the "accumulated
   *  `dtMs`, never `Date.now()`" shape `Renderer.frame`'s documented
   *  contract asks for -- its own field, so smoke's own
   *  drift/billow/breathing periods stay independent of every other
   *  presentation clock here. See `smoke-mesh.ts`'s own "Presentation animation (GH #144)"
   *  section comment for what this clock drives. */
  private smokeClockMs = 0;

  constructor(
    private readonly sim: Sim,
    // Not `readonly` since VR-01: `setTeamColors` swaps in a copy carrying a
    // colour-vision variant's `teamColors`/`resolveColor` mid-mission.
    private opts: RendererOptions
  ) {
    // A field initialiser would run BEFORE the `sim` parameter property is assigned (it read `undefined`).
    this.gateArt = new GateArtLayer(sim);
    // GH-1400 (G2): the preset's switched-on features (`preset-live.ts`: ragdolls, soft particles), resolved ONCE, before
    // anything reads `opts.quality`. Ragdolls are off; soft particles are on (17 Nov), so `high` gets a copy with `softParticles`.
    opts = this.opts = liveRendererOptions(opts, PRESET_SWITCHES);
    // FIRST, before any loader can be built: every shipped GLB carries
    // `KHR_draco_mesh_compression` (level load time, step 4), and a
    // `GLTFLoader` constructed without a decoder throws on the first one.
    // `units/gltf-loader.ts` holds it for the whole module graph, because the
    // decoder is a property of the runtime rather than of any one asset.
    if (opts.dracoDecoderPath) setDracoDecoderPath(opts.dracoDecoderPath);
    // GH-871 P4 T4 (R-1): the wet ground program is built under rain and
    // nowhere else; every other map builds today's `new GroundMaterial()`.
    // SPIKE (`&antitile`): the hex-tiled slot taps, only when the sandbox flag asked; absent builds exactly the options above.
    // SPIKE (`&terrain2`): the CC0 ground with height, which implies the hex tiling.
    const groundOpts = opts.weather === 'rain' ? { wet: true, wetProgram: WET_PROGRAM_TIERS[rainQualityOf(opts.quality).ground] } : {};
    this.groundMat = new GroundMaterial(
      opts.terrain2 === true ? { ...groundOpts, terrain2: true } : opts.antiTile === true ? { ...groundOpts, antiTile: true } : groundOpts
    );
    if (opts.wind !== undefined) {
      const w = windHeading(opts.wind.side, opts.wind.skewDeg, opts.wind.strength);
      this.windU.strength.value = w.strength;
      this.windU.dir.value.set(w.dirX, w.dirZ);
      this.windDirX = w.dirX;
      this.windDirZ = w.dirZ;
    }
    // GH-1403: the dusk figure read, only when the app opted in AND the light resolves to dusk (`night` is dusk, D10);
    // rain wins inside `surfaceTableFor`. Off, this is the table it always was, by identity.
    this.duskRead = opts.duskRead === true && resolveTimeOfDay(opts.timeOfDay) === 'dusk';
    // GH-1403 (the lead, 20 Nov: option B): the team ring's dusk gain, ON at dusk unless the app opted out
    // (`&duskring=0`); exactly 1 on every other light, so the ring's colour path is today's.
    this.teamRingGain = teamRingGain(resolveTimeOfDay(opts.timeOfDay), opts.duskTeamRing !== false);
    this.surfaceTable = surfaceTableFor(opts.weather, opts.environmentLight !== false, this.duskRead);
    // L2 (GH-943): `low` builds no grade until the GPU-timer read spec section 3 asks for (`RenderQuality.grade`).
    this.gradeAllowed = (opts.quality ?? QUALITY_PRESETS.high).grade;
    this.viewer = opts.viewerSide ?? 0;
    this.fogViewer = this.viewer;
    this.versus = opts.versus === true;
    this.showcasePending = opts.decalShowcase !== undefined;
    this.rubbleShowcasePending = opts.rubbleShowcase !== undefined;
    this.ragdollShowcasePending = opts.ragdollShowcase !== undefined;
    this.ragdolls = new RagdollSystem<DyingMeshUnit>(opts.quality?.physics?.ragdolls ?? 0, {
      groundAt: (x, z) => groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, z),
      boxesNear: (x, z) => this.ragdollBoxesNear(x, z),
    });
    // The world never moves (a shake moves a COPY of the camera), so the scene
    // stops forcing a world-matrix multiply on every object each frame; what
    // does move still updates itself (`static-matrix.ts`).
    freezeSceneRoot(this.scene);
    this.unitGroup = new Uint8Array(sim.capacity);
    const n = sim.capacity;
    this.prevX = new Float64Array(n);
    this.prevY = new Float64Array(n);
    this.curX = new Float64Array(n);
    this.curY = new Float64Array(n);
    this.prevFacing = new Float64Array(n);
    this.curFacing = new Float64Array(n);
    this.lastShotSimS = new Float64Array(n).fill(-Infinity);
    this.flinchSimS = new Float64Array(n).fill(-Infinity);
    this.unitDepth = new Float64Array(n);
    this.unitRising = new Uint8Array(n);
    this.meshBodyYaw = new Float64Array(n);
    this.meshBodyYawSet = new Uint8Array(n);
    this.missileTrack = { x: this.curX, y: this.curY, alive: sim.state.alive };
    this.killerX = new Float64Array(n).fill(NaN);
    this.lastFiredWeapon = new Array<string>(n).fill('');
    this.killerWeapon = new Array<string>(n).fill('');
    this.deathTick = new Int32Array(n).fill(-1);
    this.deathQuiet = new Uint8Array(n);
    this.buriedLast = new Uint8Array(n);
    this.killerY = new Float64Array(n).fill(NaN);
    this.entitySpeed = new Float64Array(n);
    this.firingTimer = new Float64Array(n);
    this.recoilT = new Float64Array(n);
    this.recoilDir = new Float64Array(n);
    this.recoilPower = new Float64Array(n);
    this.flinchT = new Float64Array(n);
    this.flinchDir = new Float64Array(n);
    this.turretFacing = new Float64Array(n);
    this.turretVel = new Float64Array(n);
    this.turretSeeded = new Uint8Array(n);
    this.rotorPhase = new Float64Array(n);
    this.vehicleWeight = makeVehicleWeightArrays(n);
    this.vehicleWeightAccel = new Float64Array(n);
    this.runningGear = makeRunningGearState(n);
    // Every field is overwritten per vehicle before each call; these values
    // are never read.
    this.vehicleWeightInput = {
      entityId: 0,
      speedTilesS: 0,
      cruiseTilesS: 0,
      headingTurns: 0,
      turnRateTurnsS: 0,
      trueX: 0,
      trueY: 0,
      dtSeconds: 0,
      params: {
        maxPitchRad: 0,
        maxRollRad: 0,
        accelSeconds: 0,
        settleSeconds: 0,
        settleDamping: 0,
        lagTiles: 0,
      },
    };
    this.vehicleMoving = new Uint8Array(n);
    this.vehicleDustAccumMs = new Float64Array(n);
    this.rotorWashSlot = new Int32Array(n).fill(-1);
    this.exhaustSlot = new Int32Array(n).fill(-1);
    this.damageSmokeSlot = new Int32Array(n).fill(-1);
    this.vehicleTrackAccumTiles = new Float64Array(n);
    this.vehicleTrackSeeded = new Uint8Array(n);
    this.groundWear = createWear(this.sim.width, this.sim.height);
    // GH-984 N2: the disturbers' ring and arrays, what each unit type does to vegetation, and the churn/clod state.
    this.disturbField = new DisturbField(n);
    this.disturbU.a.value = this.disturbField.a;
    this.disturbU.b.value = this.disturbField.b;
    this.disturbU.slots = natureQualityOf(this.opts.quality).slots;
    this.disturbKindOfType = new Uint8Array(sim.unitTypes.length);
    this.disturbRadiusOfType = new Float64Array(sim.unitTypes.length);
    for (let t = 0; t < sim.unitTypes.length; t++) {
      const type = sim.unitTypes[t];
      // A rotorcraft is N3's wash, by the rule the dust ring has always used (`updateRotorWash`): an air type that is not soft. A soft one
      // in the air (every drone, the paramotor) throws no wash. A hull is "wheeled" in the sim's own sense (tracked included); the rest walk.
      this.disturbKindOfType[t] = type.isAir
        ? type.isSoft
          ? DISTURB_KIND_NONE
          : DISTURB_KIND_AIR
        : type.wheeled
          ? DISTURB_KIND_HULL
          : DISTURB_KIND_FOOT;
      this.disturbRadiusOfType[t] = ringRadiusFor(type.id, RING_CLASS_OVERRIDE[type.id] ?? ringClassOf(type));
    }
    this.disturbSource = {
      alive: sim.state.alive,
      typeIdx: sim.state.typeIdx,
      prevX: this.prevX,
      prevZ: this.prevY,
      curX: this.curX,
      curZ: this.curY,
      kindOfType: this.disturbKindOfType,
      radiusOfType: this.disturbRadiusOfType,
      speed: this.entitySpeed,
      airHeight: (i, alpha) => this.airLiftY(i, alpha),
      skip: (i) => this.hiddenFromViewer(i) || this.buriedLast[i] === 1 || this.sim.state.garrisonedIn[i] >= 0,
    };
    this.churn = makeChurnState(n);
    this.scuff = makeScuffState(n);
    this.clodTick = new Int32Array(n * CLOD_HISTORY).fill(-1);
    this.clodKind = new Uint8Array(n * CLOD_HISTORY);
    this.clodDone = new Uint8Array(n * CLOD_HISTORY).fill(1);
    this.clodX = new Float64Array(n * CLOD_HISTORY);
    this.clodY = new Float64Array(n * CLOD_HISTORY);
    this.clodFacing = new Float64Array(n * CLOD_HISTORY);
    this.clodNext = new Uint8Array(n);
    // Assigned here, not at the field: a field initialiser runs before the `sim` parameter property exists.
    // 16-tile wall chunks on a 48x48 map, 32 above it (`structureChunkTilesFor`).
    this.structureInstances = new StructureInstances(this.scene, structureChunkTilesFor(sim.width, sim.height));
    // GH-943 P3 (T1): a new set's material (a legacy one) is adopted onto its node twin on a node boot.
    this.vehicleInstances = new VehicleInstances(this.scene, (mesh) => this.queueNodeAdoption(mesh));
    this.gearDraw = { state: this.runningGear, entityId: 0, spec: undefined as never, hidden: false };
    this.fog = new Uint8Array(sim.width * sim.height);
    this.sightByType = new Float64Array(sim.unitTypes.length);
    for (let t = 0; t < sim.unitTypes.length; t++) this.sightByType[t] = fx.toNumber(sim.unitTypes[t].sight);
    // A `DataTexture` and nothing else -- no GL context needed, so this
    // belongs here rather than in `init()`. Its `FogOfWarPass` does not.
    this.shroud = new ShroudTexture(sim.width, sim.height);
    const smokeQuality = opts.quality ?? QUALITY_PRESETS.high;
    this.smokeMesh = new SmokeMesh(sim.width, sim.height, smokeQuality.fxDetail ?? 2, smokeQuality.smokeBillboardGain);
    // Colour baked once from opts.terrainTones.spoil, matching every other
    // per-map tone this backend reads once at construction rather than
    // re-resolving per frame -- see trail-mesh.ts's own top comment for why
    // one uniform colour serves the whole mesh.
    this.trailMesh = new TrailMesh(sim.width, sim.height, opts.terrainTones.spoil);
    {
      // Palette keys only, through the caller's resolver so `team.hostile`
      // follows the colour-vision setting like every other team colour.
      const c = (k: string): string => (opts.resolveColor ? opts.resolveColor(k) : paletteHex(k));
      this.tunnelXray = new TunnelXray({
        rim: c(XRAY_COLOR_KEYS.rim),
        core: c(XRAY_COLOR_KEYS.core),
        hot: c(XRAY_COLOR_KEYS.hot),
        figure: c(XRAY_COLOR_KEYS.figure),
      });
    }
    // The decal kinds' eight colours, resolved once through `overlayColor`
    // exactly as the meshes above resolve theirs -- a caller with a resolver
    // gets the real palette entry, and one without (this backend's own
    // tests) still gets the on-palette hex that key names today rather
    // than magenta. `tread` is `dust.5` on every theme, as spec §5 gives it
    // (fix wave M-2): the ground's own road ruts are a different tone again
    // (`limestone.6`, `uRutTone`), and the retired line here that called
    // tread "the SAME rut tone" was wrong twice -- it read the theme's
    // `terrainTones.rut`, which is `dust.6` on green.
    //
    // The second argument hands the decal shader the ground's OWN road
    // uniform objects (fix wave I-3), so the per-fragment road mix reads the
    // control map `rebuildTerrain` binds and the `roads` toggle with no
    // second write.
    //
    // GH-871 P4 T5: under rain the key table is `WET_DECAL_PALETTE_KEYS` (tread
    // and tyre are prints in mud, `mud.3`), and the material is handed the
    // ground's own `uWetSky` and `uPuddleReflect` objects, which switch the
    // crater water on (`DECAL_WET`). Both are rain-only: a shipped map keys
    // `DECAL_PALETTE_KEYS` and compiles the shipped decal program.
    const decalKeys = decalPaletteKeysFor(opts.weather);
    this.decalMaterial = createDecalMaterial(
      {
        craterBowl: this.overlayColor(decalKeys.craterBowl),
        craterLip: this.overlayColor(decalKeys.craterLip),
        scorch: this.overlayColor(decalKeys.scorch),
        oil: this.overlayColor(decalKeys.oil),
        rubbleA: this.overlayColor(decalKeys.rubbleA),
        rubbleB: this.overlayColor(decalKeys.rubbleB),
        tread: this.overlayColor(decalKeys.tread),
        tyre: this.overlayColor(decalKeys.tyre),
        wear: this.overlayColor(decalKeys.wear),
      },
      {
        uControlB: this.groundMat.uniforms.uControlB,
        uMapSize: this.groundMat.uniforms.uMapSize,
        uRoadTone: this.groundMat.uniforms.uRoadTone,
        uShoulderTone: this.groundMat.uniforms.uShoulderTone,
        uRoadOn: this.groundMat.uniforms.uRoadOn,
      },
      this.groundMat.wet
        ? {
            uWetSky: this.groundMat.uniforms.uWetSky,
            uPuddleReflect: this.groundMat.uniforms.uPuddleReflect,
          }
        : undefined
    );
    // Each decal writes its tone as a ratio over the ground tone under it
    // (`decalGround`, captured per stamp) and is MULTIPLIED onto the lit
    // ground (F-22), so a crater lip in a building's shadow stays in shadow.
    // One material, two pools, one band each (`render-order.ts`'s decal
    // aliases): the persistent marks in the world band, the fading prints
    // one above so a fresh tread lies over an old crater.
    this.decalsPersistent = new DecalPool({
      capacity: PERSISTENT_CAPACITY,
      grid: PERSISTENT_GRID,
      renderOrder: DECAL_PERSISTENT_RENDER_ORDER,
      material: this.decalMaterial,
    });
    this.decalsFading = new DecalPool({
      capacity: FADING_CAPACITY,
      grid: FADING_GRID,
      renderOrder: DECAL_FADING_RENDER_ORDER,
      material: this.decalMaterial,
    });
    // The ring's halo is the one world halo (`WORLD_HALO_COLOR_KEY`, VR-35),
    // resolved through `overlayColor` like
    // every other overlay colour and converted by `cachedHexToLinear`, so
    // `endFrame`'s once-a-frame read parses no hex.
    this.selectionRing = new SelectionRingBatch({
      resolveShadow: () => cachedHexToLinear(this.overlayColor(WORLD_HALO_COLOR_KEY)),
    });
    this.teamRing = new SelectionRingBatch({
      resolveShadow: () => cachedHexToLinear(this.overlayColor(WORLD_HALO_COLOR_KEY)),
      style: TEAM_RING,
      capacity: TEAM_RING.capacity,
    });
    this.woundRing = new SelectionRingBatch({
      resolveShadow: () => cachedHexToLinear(this.overlayColor(WORLD_HALO_COLOR_KEY)),
      style: WOUND_RING,
      capacity: WOUND_RING.capacity,
    });
    this.selectionRingGroup.name = 'selection-ring-layer';
    // Team ring first: at the same band (0.5) a selected unit's own ring is
    // drawn over any team ring a neighbour lays across it.
    this.selectionRingGroup.add(this.teamRing.mesh);
    this.selectionRingGroup.add(this.woundRing.mesh);
    this.selectionRingGroup.add(this.selectionRing.mesh);
    // The ground's macro field (spec 3.1, G4): built once, since it depends
    // on the map's size alone. Its hue pull resolves through `overlayColor`
    // exactly as the decals above do, and is `neutralTint`ed so it moves hue
    // and never luminance -- `MACRO_LUMINANCE` owns that. The control map
    // itself is the terrain's, and is bound by `rebuildTerrain`.
    this.macroTex = macroTexture(buildMacroField(sim.width, sim.height));
    this.groundMat.uniforms.uMacro.value = this.macroTex;
    (this.groundMat.uniforms.uMapSize.value as THREE.Vector2).set(sim.width, sim.height);
    // A theme may name its own pair (`TerrainTones.macroHue`, GH-322: the
    // highland pulls toward pale karst and terra rossa); absent, the desert's.
    const macroHue = opts.terrainTones.macroHue;
    (this.groundMat.uniforms.uMacroBright.value as THREE.Vector3).fromArray(
      neutralTint(macroHue ? macroHue[0] : this.overlayColor('limestone.2'))
    );
    (this.groundMat.uniforms.uMacroDark.value as THREE.Vector3).fromArray(
      neutralTint(macroHue ? macroHue[1] : this.overlayColor('dust.1'))
    );
    // The road's three palette tones (#226, spec 3.2), as LINEAR light: they
    // are mixed into `diffuseColor`, which holds the vertex colour `toGeometry`
    // already decoded to linear. The surface is the theme's own road tone; the
    // bleached shoulder is `limestone.2` and the ruts `limestone.6` on every
    // theme, resolved through `overlayColor` like the tints above.
    (this.groundMat.uniforms.uRoadTone.value as THREE.Vector3).fromArray(hexToLinear(opts.terrainTones.road));
    // SPIKE (`&terrain2`): the soil's tone is the theme's `earth` palette tone.
    if (this.groundMat.terrain2) {
      (this.groundMat.uniforms.uSoilTone.value as THREE.Vector3).fromArray(hexToLinear(opts.terrainTones.earth));
      this.groundMat.uniforms.uSoilBias.value = opts.terrain2SoilBias ?? 0;
    }
    (this.groundMat.uniforms.uShoulderTone.value as THREE.Vector3).fromArray(
      hexToLinear(this.overlayColor(SHOULDER_TONE_KEY))
    );
    (this.groundMat.uniforms.uRutTone.value as THREE.Vector3).fromArray(
      hexToLinear(this.overlayColor('limestone.6'))
    );
    // Phase C: sized off sim.capacity, not a bare constant -- see
    // OVERLAY_VERTICES_PER_ENTITY's own doc comment for the per-entity
    // budget this multiplies, and the "+ 8192" headroom for the handful of
    // singular overlays (order markers, the tutorial ring, the garrison
    // hover highlight) that scale with neither entity nor selection count.
    this.overlayBatch = new OverlayBatch(sim.capacity * OVERLAY_VERTICES_PER_ENTITY + 8192);
    // Badge text fill: Pixi's own literal is '#14150F' with no resolveColor
    // call at that exact site (renderer.ts's Text style) -- resolved here
    // anyway ("colour is looked up, never computed" is this task's own
    // constraint, stricter than what renderer.ts happens to do), with that
    // literal only as the fallback for a caller that built this backend
    // with no resolver at all (ThreeRenderer.test.ts's own makeOpts()).
    this.numeralBatch = new NumeralBatch(
      sim.capacity,
      opts.resolveColor ? opts.resolveColor(BADGE_TEXT_COLOR_KEY) : paletteHex(BADGE_TEXT_COLOR_KEY)
    );
    // Veterancy chevron fill: the same swatch theme.css's --commend maps to
    // (STRIPE_COLOR_KEY's own doc comment), with the identical no-resolver
    // fallback shape the numeral above uses for ThreeRenderer.test.ts's own
    // makeOpts().
    // `#E0B87A` is what `dust.0` resolves to in `data/palette.json`, and the
    // same swatch `theme.css`'s `--commend` maps to -- NOT `team.neutral`'s
    // `#E8C33A`, which is what this line shipped with.
    this.chevronBatch = new ChevronBatch(sim.capacity, opts.resolveColor ? opts.resolveColor(STRIPE_COLOR_KEY) : paletteHex(STRIPE_COLOR_KEY));
    // Occlusion silhouettes: three colours for the whole scene, resolved
    // once here rather than per unit type or per entity. Indexed by
    // `silhouetteSideIndex` -- see `units/silhouette.ts` for the mechanism
    // and for why the colour is "whose unit is that" rather than anything
    // about the unit's own art.
    this.silhouetteMeshMaterials = SILHOUETTE_COLOR_KEY_BY_SIDE.map((key, slot) =>
      createMeshSilhouetteMaterial(this.overlayColor(key, SILHOUETTE_FALLBACK_HEX_BY_SIDE[slot]))
    );
    // `stencil: true` is NOT boilerplate: `units/silhouette.ts` masks a
    // unit's own far side out of its occlusion silhouette with a one-bit
    // stencil, and three.js's own default is `stencil: false`. With no
    // stencil attachment the test silently always passes and every vehicle
    // grows flat blue patches in the open -- measured, not feared.
    // Antialiasing on the raw renderer covers the composer-less path (tests,
    // spikes); the composer's SMAA pass covers the game (post-chain.ts).
    //
    // Which makes the MSAA default framebuffer look like pure cost once the
    // composer exists -- with it, the only thing the default buffer ever
    // receives is SMAA's own quad. Measured rather than reasoned about
    // (Task 13, `docs/PERFORMANCE.md`): turning it OFF saves 0.3-0.7 ms of
    // p95 at the zoom-0.5 view, two samples each way on an M3 Pro. Kept ON,
    // because the saving is under the 1 ms it would take to be worth
    // un-antialiasing the composer-less path -- which is the path the spikes
    // and any future `frame()` before `init()` draw through, and which has
    // no SMAA to fall back on.
    this.nodeWanted = wantsNodeBackend(opts.gpu);
    this.backendInfoValue = { kind: 'legacy-gl', adapter: 'none', requested: opts.gpu ?? 'legacy' };
    if (this.nodeWanted) {
      // GH-943 P0: the node backend closes GLB bitmaps never (WebGPU uploads a texture twice). Before ANY load starts.
      setImageReleaseEnabled(false);
    } else {
      this.glRenderer = this.makeGlRenderer();
    }
    // AND `scene.background`, which is the one that actually decides the
    // colour the composer's target is cleared to -- measured, not belt and
    // braces. `setClearColor` hands the triple to `state.buffers.color`
    // through `getUnlitUniformColorSpace`, which returns
    // `renderer.outputColorSpace` (sRGB) whenever NO render target is bound
    // and the working space (linear) when one is. Every frame ends with
    // `SMAAPass` drawing its quad to the screen -- a `renderer.render` with
    // a null target -- so the GL clear colour is left holding the
    // sRGB-ENCODED triple, and the next frame's `RenderPass.render` clears
    // the linear HalfFloat target with it before anything rebinds. The hex
    // then reaches `OutputPass` as if it were already linear: `shadow.1`
    // (#14150F) photographed as #484B3B off the map edge, 9.3x its authored
    // luminance, where `main`'s pass-through pipeline drew it exactly.
    // A `Scene.background` Color is read inside `WebGLBackground.render`,
    // which runs with the target bound -- so it converts to linear -- and
    // sets `forceClear`, so the clear happens even though `RenderPass` has
    // turned `autoClear` off. Measured after: #050503, the authored tone
    // through ACES's low-end compression, 15/255 from `main` instead of 52.
    // (Re-measured 2026-09-15 off the map edge of `01-wide-fog`, under both
    // the front-lit and the side-light sun: #050503 either way, to the byte.
    // It cannot move with the sun -- nothing is lit out there.)
    this.scene.background = new THREE.Color(this.opts.background);
    // Added unconditionally, not lazily on first useEmitters/spawn -- all
    // three meshes start at count/drawRange 0 (nothing live yet) and simply
    // stay that way until there is something to draw, the same "always
    // present, draws nothing until fed" shape terrain's own meshes have
    // before the first rebuildTerrain.
    this.scene.add(
      this.particleInstancerBelow.mesh,
      this.particleInstancerAbove.mesh,
      this.particleInstancerBelowAdditive.mesh,
      this.particleInstancerAboveAdditive.mesh,
      this.tracerBatch.mesh,
      this.shellBatch.mesh,
      this.boltBatch.mesh,
      ...this.missileFx.meshes,
      ...this.flipbook.meshes
    );
    // The scene's own light, sized to this map: one sun with a map-wide
    // shadow box, one hemisphere bounce, and the sun's target (a
    // DirectionalLight aims at an Object3D, which has to be in the scene for
    // its world matrix to update). Here rather than in `init` because the
    // spike scenes and the tests construct this class and never call `init`
    // -- and with every world material now a `MeshStandardMaterial`, a
    // lightless scene renders black rather than flat.
    // Shell upgrade Phase 1: the quality preset's `shadowMapSize`, falling
    // back to `QUALITY_PRESETS.high` -- today's `SHADOW_MAP_SIZE` -- for a
    // caller (every spike scene, every one of these tests) that builds no
    // opinion on quality at all.
    // Ground plan 2, Task 8: the preset picks the sun. `day` passes
    // `DAY_LIGHTS` -- `lighting.ts`'s own constants by name -- and so builds
    // the very light it did before presets existed, to the bit; it is never
    // rebuilt from the table. Dawn and dusk resolve their palette keys here,
    // through the same resolver every other colour in this scene uses, and
    // keep today's `dust.4` bounce (N-21).
    this.timeOfDay = resolveTimeOfDay(opts.timeOfDay);
    this.lightPreset = TIME_OF_DAY_PRESETS[this.timeOfDay];
    // PA-24: a mission's own `map.light` lifts the fill on top of its preset
    // (and the haze follows, since `applyHaze` reads these lights). Absent,
    // `withLightOverride` hands back the same object, so day is still
    // `DAY_LIGHTS` itself.
    // GH-871 P4 T2 (R-1, R-2): under `weather: 'rain'` the resolved lights go
    // through `rainLight` FIRST, then the mission's override (the mission
    // wins). Any other `weather`, `'clear'` included, is today's path.
    const baseLights = this.timeOfDay === 'day' ? DAY_LIGHTS : this.presetLights(this.lightPreset);
    const rain =
      opts.weather === 'rain'
        ? rainLight(baseLights, this.lightPreset, (key) => this.overlayColor(key))
        : null;
    this.rainSettings = rain;
    const overridden = withLightOverride(
      rain === null
        ? baseLights
        : {
            ...rain.lights,
            direction: new THREE.Vector3(...rain.lights.direction),
          },
      opts.lightOverride
    );
    // L1 (GH-943), ON by default: with the environment on, the hemisphere is set per preset (the
    // environment supplies the rest of the ambient) and a mission's `fill` and
    // rain's scale drop by the same factor. Off, `overridden` itself, to the bit.
    this.environment = opts.environmentLight !== false
      ? new EnvironmentRegistry(this.timeOfDay, (key) => this.overlayColor(key))
      : null;
    this.resolvedLights = this.environment === null ? overridden : withEnvironmentFill(overridden, this.timeOfDay);
    const baseShadowMap = (opts.quality ?? QUALITY_PRESETS.high).shadowMapSize;
    this.sceneLights = createSceneLights(
      sim.width,
      sim.height,
      rain === null ? baseShadowMap : rainShadowMapSize(baseShadowMap, rain.shadowStep),
      this.resolvedLights
    );
    this.sceneLights.sun.shadow.intensity =
      rain === null ? shadowIntensityOf(opts.lightOverride) : (opts.lightOverride?.shadow ?? rain.shadowIntensity);
    this.sceneLights.addTo(this.scene);
    // GH-943 P3 (T7): the decal material's node twin relights the crater rim from these light OBJECTS (the legacy material reads
    // them through three's light uniforms). The scene holds no ambient light. Presentation only; legacy never reads the record.
    setDecalLights(this.decalMaterial, { sun: this.sceneLights.sun, hemisphere: this.sceneLights.hemisphere, ambient: [] });
    this.applyWetUniforms();
    this.shadowFitMode = (opts.quality ?? QUALITY_PRESETS.high).shadowFit ?? 'map';
    // GH-705 smoke uplift P2: the flipbook's low tier (no sparks, thinned column).
    // Set in the constructor, not `init()`, so a GL-free test can see it.
    this.flipbook.setFxDetail((opts.quality ?? QUALITY_PRESETS.high).fxDetail ?? 2);
    // Same "always present, draws nothing until fed" shape as the FX meshes
    // just above, but for real `THREE.PointLight`s rather than a batched
    // mesh: all `FLASH_CAPACITY` of them go in now, at intensity 0, and stay
    // in the scene for its life -- see `flashLights`' own field doc comment
    // for why a changing light count is the thing this avoids. These are the
    // scene's only MOVING lights; the sun and sky above are the standing
    // ones.
    this.flashLights.addTo(this.scene);
    // GH-2002: an eviction prefers a light the camera cannot see. Read lazily (only when the pool is full), once a step.
    this.flashLights.setView(() => {
      const cam = this.threeCamera();
      cam.updateMatrixWorld();
      return this.flashFrustum.setFromProjectionMatrix(this.flashViewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    });
    // GH-748: the fire-support aircraft. GH-1197: the blast rings (the strike's
    // since GH-748, every landing with a reach since GH-1197). Both always in
    // the scene and drawing nothing until a call or a landing. Ring colours are
    // palette keys, resolved to LINEAR through `hexToLinear`: they are vertex
    // colours, which nothing downstream decodes (`ringColorLinear`).
    this.supportAircraft = new SupportAircraftManager(this.overlayColor('vfx.fire', FLASH_LIGHT_FALLBACK));
    this.blastRings = new BlastRingPool((key) => ringColorLinear(this.overlayColor(key)));
    // E6 chunk C: the beam's two palette keys, a white-hot core in an ember sheath.
    this.beamBatch.setColors(this.overlayColor('vfx.white_hot', FLASH_LIGHT_FALLBACK), this.overlayColor('vfx.ember', FLASH_LIGHT_FALLBACK));
    this.scene.add(this.supportAircraft.group, this.blastRings.group);
    // GH-1197 P2: the debris pool, three instanced draws while a piece lives; none on a preset with no pool.
    const debrisQuality = debrisQualityOf(this.opts.quality);
    if (debrisQuality.pool > 0) {
      this.debris = new DebrisPool(debrisQuality);
      this.scene.add(this.debris.group);
    }
    // Same "always present, draws nothing until fed" shape as the FX meshes
    // just above -- both start at drawRange 0 (`beginFrame`/`endFrame`
    // haven't run yet) and stay that way until `updateOverlays`'s first
    // call, from `frame()`.
    this.scene.add(this.overlayBatch.mesh, this.numeralBatch.mesh, this.chevronBatch.mesh);
    this.scene.add(this.garrisonBanners.mesh);
    this.zoneBandGroup.name = 'zone-band-layer';
    this.zoneBandGroup.add(this.zoneBand.mesh);
    this.scene.add(this.zoneBandGroup);
    this.scene.add(this.supplyRoute.group);
    // The ground beyond the map (`./terrain/skirt.ts`), added once here and
    // never rebuilt -- it depends on the map's DIMENSIONS and on nothing
    // `rebuildTerrain` can change. It draws in the world band under the
    // terrain, so it is grouped with the other ground-plane meshes for the
    // same reader's-eye reason they are grouped with each other.
    this.skirtMesh = buildSkirt(this.sim.width, this.sim.height);
    this.scene.add(this.skirtMesh);
    // Pixi's own `trailG` is `world`'s SECOND child (`renderer.ts:539`,
    // below fxG/wreckLayer/spriteLayer alike) -- but per trail-mesh.ts's own
    // top comment, scene-graph position carries no draw-order meaning in
    // this backend; `trailMesh.mesh.renderOrder` (`TRAIL_RENDER_ORDER`) plus
    // real depth-buffer arbitration is what actually places it. Added here
    // only so a reader scanning this constructor sees the ground-plane
    // meshes grouped together.
    this.scene.add(this.trailMesh.mesh);
    this.scene.add(this.tunnelProps.group);
    this.scene.add(this.tunnelXray.group);
    // Both decal pools lie on the same ground plane as the trail, so they
    // are grouped with it for the same reader's-eye reason -- scene-graph
    // position carries no draw-order meaning in this backend (`renderOrder`
    // plus the real depth buffer does). Added once and never removed: each
    // pool is fixed-size and its mesh outlives every mark in it.
    this.scene.add(this.decalsPersistent.mesh);
    this.scene.add(this.decalsFading.mesh);
    // The selection ring lies on the same ground, beside the decals; its
    // band (`SELECTION_RING_RENDER_ORDER`) sits over the tread prints.
    this.scene.add(this.selectionRingGroup);
    // `SMOKE_RENDER_ORDER` sits above the overlay tier -- see
    // `smoke-mesh.ts`'s own top comment. Scene-graph position is cosmetic
    // here for the identical reason it is for `trailMesh` (three.js
    // does not order draws by child order); grouped here only so a
    // reader scanning constructor order sees smoke with the other
    // ground-relative overlay meshes.
    this.scene.add(this.smokeMesh.mesh);
    // The collapse shroud draws in the same band (`SMOKE_RENDER_ORDER`) and
    // with the same `depthTest: false` for the same reason -- see
    // `units/collapse-shroud.ts`'s own material comment. Grouped here beside
    // `smokeMesh` so the two smoke layers read together.
    this.scene.add(this.collapseShrouds.mesh);
    // Nothing for fog: it is a post pass now (`./fog-pass.ts`), not an
    // object in this scene at all. Pixi still ends its own constructor with
    // `world.addChild(this.fogG)` (`renderer.ts:551`, "above terrain AND
    // units"); this backend's equivalent is `init()` handing a
    // `FogOfWarPass` to the post chain, which dims by DEPTH rather than
    // painting quads over whatever happens to be underneath.
  }

  get canvas(): HTMLCanvasElement {
    return this.nodeBackend?.domElement ?? this.renderer.domElement;
  }
  /**
   * CSS pixels, NOT the drawing buffer's size.
   *
   * These two were `domElement.width`/`.height` while the pixel ratio was
   * pinned at 1, where the two readings are the same number. They are not
   * the same number now (`init` sets the ratio up to `PIXEL_RATIO_CAP`), and
   * every caller wants CSS: `worldToScreen`/`screenToWorld` sit on the same
   * axis as a pointer event's `clientX`, and `threeCamera`'s frustum is
   * solved in CSS pixels per tile so a tile keeps its on-screen size. Left
   * on the drawing buffer, every pointer read on a retina display would land
   * one tile-pair off and the camera would frame a quarter of the map.
   *
   * `api.ts` does not say which of the two it means, because until now
   * nothing could tell them apart; Pixi's own `app.renderer.width` is its
   * screen size, i.e. CSS, so this agrees with the other backend.
   */
  get width(): number {
    return this.cssWidth;
  }
  get height(): number {
    return this.cssHeight;
  }

  async init(host: HTMLElement): Promise<void> {
    this.host = host;
    // GH-943 P0: a node boot builds its backend FIRST (it decides whether a WebGLRenderer ever exists); a failure falls back
    // to the legacy path, loudly, and `backendInfo()` says so.
    if (this.nodeWanted) await this.initNodeBackend();
    else {
      this.backendInfoValue = { kind: 'legacy-gl', adapter: 'webgl2', requested: this.opts.gpu ?? 'legacy' };
      console.info(backendLogLine(this.backendInfoValue));
    }
    this.loadGroundTexture();
    // Defilade T4: the flipbook atlases. Fail-soft and unawaited -- until
    // both land the flipbook draws nothing (no fallback billow).
    if (this.opts.flipbookFireUrl && this.opts.flipbookSmokeUrl) {
      void this.flipbook.load(this.opts.flipbookFireUrl, this.opts.flipbookSmokeUrl);
    }
    // GH-1096 S1: the insignia's distance field. Fail-soft and unawaited: until it lands (or if it never does) the placeholder
    // reads "outside" and every hull draws as it did.
    // Fetched only when the roster holds a FRAMED type (`sim.unitTypes` is complete before `init` and never grows), so a mission
    // with no Lavi asks for nothing.
    if (this.opts.insigniaSdfUrl && this.sim.unitTypes.some((t) => insigniaFrameOf(t.id) !== null)) {
      void this.insigniaShared.load(this.opts.insigniaSdfUrl);
    }
    // Everything in this method that needs a live GL context lives here
    // rather than in the constructor, which the nine `ThreeRenderer*.test.ts`
    // fakes exercise with a renderer stub that has four members.
    // `maxPixelRatio` (GH-469): the menu's backdrop asks for a lower one.
    this.pixelRatio = Math.min(globalThis.devicePixelRatio || 1, this.opts.maxPixelRatio ?? PIXEL_RATIO_CAP);
    // GH-1096 S1: the insignia's LOD bands are CSS px; `fwidth` is framebuffer px.
    this.insigniaShared.setPixelRatio(this.pixelRatio);
    if (this.nodeBackend) {
      this.nodeBackend.setPixelRatio(this.pixelRatio);
      this.fitToHost();
      // GH-943 P1 (T2): the node chain is built here, from the same quality preset the legacy chain reads. Its stage factories
      // (`nodeBackend.kit`: fog T4, bloom T5, AO T7) are null until those tasks land, so until then the chain is the scene pass,
      // the output transform and SMAA, and the legacy `fogPass`/`aoPass`/`bloomPass` fields stay null (every toggle that reads
      // them is null-safe and returns 0). Sky environment (T6) is not on this path yet; the grade and the vignette (T3) are, as uniforms of the output stage.
      // GH-943 P1 (T4): the fog's uniform table is the legacy pass's own record (`FogUniforms`), so every `fogPass` site below
      // (reveal, haze, shimmer, focus, the debug layers) is the same code on both backends; the node fog stage reads the table.
      const rain = this.rainSettings;
      const fog = new FogUniforms(this.shroud.texture, this.sim.width, this.sim.height, rain === null ? undefined : { hazeLow: rain.hazeLow });
      this.fogPass = fog;
      if (this.viewAll) fog.uniforms.uRevealAll.value = 1;
      this.nodeBackend.setFog(fog.uniforms, fog.hazeLow, { hazeForward: HAZE_FORWARD, hazeAmountOps, shimmerOffsetOps, fogDim, fogFloored, offMapFadeTiles: FOG_OFFMAP_FADE_TILES, shimmerMaxSites: SHIMMER_MAX_SITES, worldPerLevel: SHADOW_WORLD_PER_LEVEL });
      this.nodeBackend.setOutputMaths(OUTPUT_MATHS);
      this.applyBackdropFog();
      this.applyHaze();
      this.nodeBackend.configure({ scene: this.scene, camera: this.viewCamera, quality: this.opts.quality ?? QUALITY_PRESETS.high });
      // T3: the grade and the vignette are uniforms of the node chain's output stage, held exactly as on the legacy path so
      // `setGrade` and the `grade` / `vignette` debug layers read one shape on both.
      const nodePost = this.nodeBackend.post;
      if (nodePost) {
        this.vignettePass = nodePost.vignette;
        this.vignettePass.enabled = true;
        this.gradePass = nodePost.grade;
        if (this.opts.grade !== undefined) this.setGrade(this.opts.grade.json, this.opts.grade.strength ?? 1);
      }
      this.environment?.attach(this.nodeBackend.pmrem);
      // GH-1227 slice 3: the node twin of the soft-particle snapshot, built only when the backend says the flag is on AND the device
      // can copy the depth (`softDepthOn`, the same predicate that switched the scene pass to depth32float-stencil8). BEFORE the
      // adoption below, so the flipbook's smoke twin is built with `uSoftDepth` in its record. Off: nothing is added, no format moves.
      if (this.nodeBackend.softDepthOn?.(this.opts.quality ?? QUALITY_PRESETS.high) === true) {
        const backend = this.nodeBackend;
        const copy = new NodeSoftDepthCopy(() => (backend.post as { scenePass?: { renderTarget: THREE.RenderTarget } } | null)?.scenePass?.renderTarget ?? null);
        this.softDepth = copy;
        this.softDepthConsumers = [this.flipbook.mesh];
        this.scene.add(copy.sentinel);
        this.flipbook.setSoftDepth(copy);
      }
      this.mountAndObserve(host);
      this.seedFromSim();
      // GH-943 P2 (T1): every legacy material with a twin is swapped BEFORE the first census (inside `prepare`), which would
      // otherwise hide an un-adopted ring or name an un-adopted ground as unported. The ground and decor are built lazily, by the
      // first frame's `rebuildTerrain`, whose own adoption runs before that frame's census; this one takes what exists now.
      // GH-1226 S5: the height-blend record, on the ground and the decals, BEFORE this adoption seals the decal twin.
      this.installGroundBlend();
      this.adoptNodeMaterials(this.scene);
      // GH-943 P3 (T1): and what was queued before the backend existed (templates are not in the scene).
      this.flushNodeAdoption();
      await this.nodeBackend.prepare(this.scene, this.viewCamera);
      return;
    }
    this.renderer.setPixelRatio(this.pixelRatio);
    // L1 (GH-943): the sky needs a live context, so it is painted here. Materials adopted
    // before this line (none in practice: templates load after `init`) receive it now.
    this.environment?.attach(this.renderer);
    this.renderer.shadowMap.enabled = true;
    // Filtered, not Basic: the sun casts one map-wide 4096 map
    // (`lighting.ts`), so a shadow texel is coarse in world terms and a hard
    // edge on it reads as a staircase across a tank's own footprint. This was
    // PCFSoft until three r186 removed it (it now warns and falls back to
    // PCF, which since r182 IS the soft filter: five hardware-compared taps
    // on a Vogel disk, rotated per pixel, `shadow.radius` texels wide).
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.fitToHost();
    // Shell upgrade Phase 1: the one read of the quality preset this method
    // needs, so the chain builder below and the AO guard after it agree on
    // the same object rather than re-deriving the fallback twice.
    const quality = this.opts.quality ?? QUALITY_PRESETS.high;
    // AFTER `fitToHost`, which is what first fills `cssWidth`/`cssHeight`,
    // and after `setPixelRatio`, which `getPixelRatio` reads back here so
    // the composer's targets and the canvas agree on their scale without
    // this line having to re-derive the cap.
    this.post = createPostChain(
      this.renderer,
      this.scene,
      this.viewCamera,
      this.cssWidth,
      this.cssHeight,
      this.renderer.getPixelRatio(),
      quality
    );
    // Task 10: fog of war, slotted directly after `RenderPass` so what it
    // reads as `readBuffer.depthTexture` is that pass's own depth. The chain
    // does NOT take ownership (see `PostChain.setFogPass`), so `dispose()`
    // releases this one.
    const legacyFog = this.createFogPass();
    this.fogPass = legacyFog;
    if (this.viewAll) legacyFog.uniforms.uRevealAll.value = 1;
    this.post.setFogPass(legacyFog);
    this.applyBackdropFog();
    // Ground plan 2, Task 9: the dust haze lives in the same pass (R-14).
    this.applyHaze();
    // Task 13: ambient occlusion, AFTER fog -- see `createAoPass` for why
    // that costs it nothing (it re-renders its own normals and depth rather
    // than reading the chain's) and why `viewCamera`, the persistent one, is
    // the camera it has to be given. Ownership is `setFogPass`'s again: the
    // chain takes the pass, not responsibility for it, so `dispose()` frees
    // this one.
    //
    // Shell upgrade Phase 1: gated on `quality.ao`, `low` and `medium` never
    // build a `WorldGTAOPass` at all rather than building one and hiding it
    // -- the pass re-renders the whole scene through its own normal
    // material, so skipping the call is the actual saving, not merely a
    // cosmetic one. `this.aoPass` stays `null`, which is exactly the state
    // `dispose()` already handles (`this.aoPass?.dispose()`).
    if (quality.ao) {
      this.aoPass = createAoPass(this.scene, this.viewCamera, this.cssWidth, this.cssHeight, quality.aoScale ?? AO_RESOLUTION_SCALE);
      this.post.setAoPass(this.aoPass);
    }
    // Defilade Task 4: bloom, after AO and before OutputPass (see
    // `post-chain.ts`'s header for why both neighbours matter). Gated
    // through `bloomPassFor`, the same call the chain-order test makes, so
    // `low` never builds the pass or its eleven targets. Ownership is
    // `setFogPass`'s again: `dispose()` below frees it.
    this.bloomPass = bloomPassFor(quality, this.cssWidth, this.cssHeight, this.renderer.getPixelRatio());
    if (this.bloomPass) this.post.setBloomPass(this.bloomPass);
    // GH-1227 slice 1: soft particles (`high` only, via `preset-live.ts`). The snapshot copies only from the
    // composer's own two buffers; its sentinel is the first transparent draw (`soft-depth.ts`).
    if (quality.softParticles === true) {
      this.softDepth = new SoftDepthSnapshot([this.post.composer.renderTarget1, this.post.composer.renderTarget2]);
      this.softDepthConsumers = [this.flipbook.mesh, this.particleInstancerBelow.mesh];
      this.scene.add(this.softDepth.sentinel);
      this.flipbook.setSoftDepth(this.softDepth);
      // Slice 4 (decision D4): the band-2 dust tier fades against the same snapshot. The above tiers and the hot cores never do.
      this.particleInstancerBelow.setSoftDepth(this.softDepth);
    }
    // Shell upgrade Phase 0: the corner vignette, on display-referred colour
    // (after the tone map, before SMAA). Since GH-829 it is folded into
    // `OutputPass`'s shader, so there is nothing to build, slot or free: the
    // chain owns the switch. See `vignette-pass.ts` for why it must sit there.
    this.vignettePass = this.post.vignette;
    this.vignettePass.enabled = true;
    // Look uplift L2 (GH-943): the colour grade, folded in beside the vignette. Absent (or an identity) it
    // builds nothing, so every frame without `&grade` is today's, to the bit.
    this.gradePass = this.post.grade;
    if (this.opts.grade !== undefined) this.setGrade(this.opts.grade.json, this.opts.grade.strength ?? 1);
    this.mountAndObserve(host);
    // Everything this backend derives from the sim before the first
    // `frame()`: interpolation, speed, fog, trail, track seeds, structure
    // instancer room. The SAME call `reseed()` makes, so what `init` seeds
    // and what a reseed re-seeds cannot drift apart -- see `seedFromSim`.
    // `main.ts`'s own fixed-tick loop calls `renderer.snapshot()` only from
    // inside `runTick()`, which does not run until after the first
    // `sim.tick()` -- so without this, every unit would render at world
    // (0, 0) (the Float64Array zero-fill) for however many animation frames
    // elapse before that first tick lands.
    this.seedFromSim();
    await Promise.resolve();
  }

  /**
   * The tail of `init` both backends share: the canvas into the host, and the ResizeObserver that keeps it fitted.
   * PixiRenderer gets this from `resizeTo: host` (renderer.ts). Without an equivalent the three canvas would stay at boot size
   * while `width`/`height` -- which `worldToScreen`/`screenToWorld` both read off the canvas -- kept reporting it, so the two
   * backends would disagree by exactly the resize delta and every pointer read would land on the wrong tile.
   *
   * A ResizeObserver on the host rather than a window `resize` listener: it covers the window case and also the ones a window
   * listener misses (a sidebar opening, the host's own layout changing, devtools docking), and it is scoped to the element this
   * renderer actually fills.
   */
  private mountAndObserve(host: HTMLElement): void {
    host.appendChild(this.nodeBackend?.domElement ?? this.renderer.domElement);
    this.resizeObserver = new ResizeObserver(() => {
      this.fitToHost();
    });
    this.resizeObserver.observe(host);
  }

  /** The post chain that is drawing: the node pipeline's, or the legacy composer's. Null before `init` (the tests, the spikes). */
  postChain(): PostChainLike | null {
    return this.nodeBackend?.post ?? this.post;
  }

  /** The legacy renderer, built exactly as the constructor always built it (comment above `nodeWanted` in the constructor). */
  private makeGlRenderer(): THREE.WebGLRenderer {
    const r = new THREE.WebGLRenderer({ antialias: true, stencil: true });
    r.outputColorSpace = THREE.SRGBColorSpace;
    // A field work under construction is cut by a per-material clip plane
    // (`units/construction-clip.ts`); local planes are ignored without this.
    r.localClippingEnabled = true;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.setClearColor(new THREE.Color(this.opts.background));
    // GH-1819 (cut B): a terrain chunk drops its JS arrays after its first upload, so a context that is lost and comes back
    // (three re-uploads from `attribute.array`) needs the chunks cut again. Registered after three's own listener, which the
    // constructor above added.
    this.unwatchContextRestore = refreshOnContextRestore(r.domElement, () => [this.groundLayer, this.scatterLayer]);
    // GH-2177: the rigged figures drop their arrays the same way, so the same event takes them out of the draw and loads them again.
    this.unwatchHeldRestore = rebuildHeldOnContextRestore(r.domElement, () => [this.scene], (dropped) => this.reloadHeldMeshUnits(dropped));
    return r;
  }

  /**
   * GH-943 P0: builds the node backend (`opts.gpu` is auto, webgpu or webgl2), by its own dynamic import. The backend KIND is
   * asserted inside `createNodeBackend` (`forceWebGL` is set explicitly on both arms), so what draws is what `backendInfo()` says.
   * A WebGPU failure falls to node-WebGL2, a node failure to the legacy path; each step is logged with its reason, never silent.
   */
  private async initNodeBackend(): Promise<void> {
    const requested = this.opts.gpu ?? 'legacy';
    const probe = await probeWebGpu(globalThis.navigator as unknown as GpuNavigatorLike | undefined);
    const plan = planBackend(requested, probe);
    let reason = plan.kind === 'node-webgl2' ? plan.reason : '';
    const attempts: boolean[] = plan.kind === 'node-webgpu' ? [false, true] : [true];
    for (const forceWebGL of attempts) {
      const { createNodeBackend } = await import('./backend/node-backend');
      const made = await createNodeBackend({
        background: this.opts.background,
        forceWebGL,
        adapter: plan.kind === 'node-webgpu' ? plan.adapter : 'webgl2',
        bloomMaths: BLOOM_MATHS,
        aoMaths: AO_MATHS,
        readbackMaths: READBACK_MATHS,
        materialMaths: MATERIAL_MATHS,
        // GH-943 P3 (T1): the census backstop's table (`unadopted`). A twin has no slot.
        twinSlotOf: (m) => (isTwin(m) ? null : legacyTwinSlot(m)),
        // GH-943 P3 (T13): timestamp queries for the probe's GPU time; the only read of the option (a legacy boot never gets here).
        timestamps: this.opts.timestamps === true,
        // GH-943 P3 (T14b): the draw-submission switches; read here only, so a legacy boot never reads them (G3).
        ...(this.opts.nodeDraw !== undefined ? { nodeDraw: this.opts.nodeDraw } : {}),
      });
      if (this.disposed) {
        if ('backend' in made) made.backend.dispose();
        return;
      }
      if ('backend' in made) {
        this.nodeBackend = made.backend;
        this.nodeMaterialKit = made.backend.materials;
        // GH-1152 (12 Nov): the fixed-capacity per-frame batches upload only what they drew (`units/batch-uploads.ts`). Node boots
        // only (G3): a legacy boot never reads `nodeDraw`, and its batches keep the whole-buffer upload they always had.
        // Resolved by the backend (`RenderBackend.batchUploads`), never here: a value import of `node-draw-options.ts` from this file
        // moves it into the ThreeRenderer chunk, which the node backend would then load (`webgpu:bundle`).
        const batchUploads = made.backend.batchUploads ?? 'capacity';
        for (const b of [this.overlayBatch, this.tracerBatch, this.shellBatch, this.boltBatch]) b.setUploads(batchUploads);
        this.backendInfoValue = { kind: made.backend.kind, adapter: made.backend.adapter, requested, ...(reason !== '' ? { reason } : {}) };
        console.info(backendLogLine(this.backendInfoValue));
        return;
      }
      reason = made.reason;
    }
    // Nothing node drew: the legacy path, said so.
    this.pendingAdoption.clear();
    this.glRenderer = this.makeGlRenderer();
    this.backendInfoValue = { kind: 'legacy-gl', adapter: 'webgl2', requested, reason };
    console.warn(backendLogLine(this.backendInfoValue));
  }

  /** `Renderer.backendInfo` (`api.ts`). Read by the harness, the log, feedback and settings. */
  backendInfo(): BackendInfo {
    return this.backendInfoValue;
  }

  /**
   * GH-943 P2 (T1): swaps every legacy material under `root` that has a node twin (`MaterialKit`) for that twin, through the
   * identity cache, so one legacy object gets one twin; the legacy object keeps owning its uniforms and debug setters. Runs at
   * every site that makes a ground, chunk or decor mesh (`rebuildTerrain`, which covers the full build, the collapse splice of
   * `terrain/incremental.ts` and the chunk re-slice) and once in `init`'s node branch before `prepare`'s first census. A legacy
   * boot never reaches the kit: that is THIS guard, which `ThreeRenderer.material-seam.test.ts` pins by handing a legacy renderer
   * a stub kit. Returns how many objects it swapped.
   */
  private adoptNodeMaterials(root: THREE.Object3D | null): number {
    if (this.nodeBackend === null) return 0;
    const kit = this.nodeMaterialKit;
    if (kit === null || root === null) return 0;
    return adoptMaterials(root, kit, this.nodeTwins);
  }

  /** GH-2066: true on a node boot that did not fall back. The merged team's one material has no node twin (`role-merge.ts`), so a node boot keeps the role meshes. */
  private nodeDrawn(): boolean {
    return this.nodeWanted && this.glRenderer === null;
  }

  /**
   * GH-943 P3 (T1): every unit swap site calls this with the subtree whose materials it just changed (a template set, a spawn and
   * its team variant, a running-gear bind or release, a scar band, a death or evacuation fade, the backdrop build). The subtree is
   * adopted once, at the top of the next node render (`flushNodeAdoption`), so the twin draws on the frame of the swap, never the
   * stock material for up to 60 frames until the census. A no-op on a legacy boot: nothing node was asked for, or the node path
   * fell back (`glRenderer` built). The 60-frame census's `unadopted` kind is the backstop for a site that forgets.
   */
  queueNodeAdoption(root: THREE.Object3D): void {
    if (!this.nodeWanted || this.glRenderer !== null) return;
    this.pendingAdoption.add(root);
  }

  /**
   * GH-943 P3 (T1): the scar swap's queue: the live subtrees `applyVehicleDamageBand` walks (never the death root). Each swap site
   * queues exactly what it swapped (a bind or release its meshes, a scar the live tops, a fade the root), so no site's queue is
   * covered by another's in the same frame and each is gated on its own (`ThreeRenderer.unit-adoption.test.ts`).
   */
  private queueLiveTops(entity: VehicleMeshEntity): void {
    for (const top of entity.liveTop) this.queueNodeAdoption(top);
  }

  /**
   * GH-943 P3 (T1): run once at the top of every node render, before `nodeBackend.render`: adopts the queued subtrees, then mirrors
   * each live twin's `visible` from its legacy material (ruling P3-R4: traversal skips a hidden material, so this cannot wait for
   * the twin's own per-render update).
   */
  private flushNodeAdoption(): void {
    if (this.nodeBackend === null) return;
    if (this.pendingAdoption.size > 0) {
      for (const root of this.pendingAdoption) this.adoptNodeMaterials(root);
      this.pendingAdoption.clear();
    }
    mirrorTwinVisibility(this.nodeTwins);
  }

  /** `Renderer.unportedHooks` (`api.ts`): the node backend's census, empty on the legacy path. */
  unportedHooks(): readonly UnportedHook[] {
    return this.nodeBackend?.unported() ?? [];
  }

  /** `Renderer.whenGpuIdle` (`api.ts`): the node backend's `onSubmittedWorkDone`; resolved at once on legacy. */
  whenGpuIdle(): Promise<void> {
    return this.nodeBackend?.whenSubmitted() ?? Promise.resolve();
  }

  /** `Renderer.setQuiet` (`api.ts`): see `quiet.ts` for what `onEvents` drops. */
  setQuiet(quiet: boolean): void {
    this.quiet = quiet;
  }

  /** `Renderer.reseed` (`api.ts`): `init`'s own seeding, run again against
   *  the sim as it stands now. Nothing else -- see `seedFromSim`. */
  reseed(): void {
    this.seedFromSim();
  }

  /**
   * `Renderer.settleDead` (`api.ts`): after a snapshot restore the renderer has watched no death, so
   * a world restored at tick T draws nothing for what died before T. This queues every such slot; the
   * frames that load the templates draw it (`consumeSettled*`), as the wreck or body a watched death
   * settles into and nothing of the death itself.
   *
   * Which dead slots come back, from the sim's columns alone (it reads them and writes nothing):
   * `alive === 0`, not `removed` (an abduction, a rescue or an admission is not a death), not `rearSent`
   * (GH-18 B3b: a prisoner sent to the rear left alive; the live path fades him out), and a type that is
   * neither a kamikaze nor a swarm.
   *
   * What does NOT come back, each confirmed against the sim and each ruled an accepted gap (lead,
   * snapshot S4 PR 851) because no column says it happened:
   *  - a unit killed underground: `destroy` calls `releaseTunnel`, which clears `tunnelIn`, so the
   *    body is indistinguishable from a surface kill. The live path draws no body for it
   *    (`buriedDeaths`, GH-763), and here it gets one, on the surface. This is a DRAWN-TOO-MUCH gap,
   *    the reverse of the others;
   *  - a kamikaze, shot down or detonated: the live path infers the detonation from the `destroyed`
   *    event's killer (`isKamikazeDetonation`), which a restore does not replay, so both are left out;
   *  - a swarm's fallen members: a swarm is ONE entity whose members are derived from hp
   *    (`swarmMembers`), and a dead swarm is excluded above;
   *  - passengers lost with an airborne carrier: `destroy` clears `carriedBy` before it kills each, so
   *    nothing marks them. They come back as ordinary bodies at the carrier's last position, which is
   *    also what the live path draws for them.
   *
   * A civilian who reached a refuge is `alive 0, removed 0` too; its GLB carries `down` and no
   * `wreck`, and a body with no wreck leaves nothing (`settleMeshDeath`), so it needs no case here.
   *
   * Idempotent: a slot already queued or drawn is not queued again. Never called on a normal boot.
   */
  settleDead(): void {
    const st = this.sim.state;
    const n = this.snapshottedCount;
    for (let i = 0; i < n; i++) {
      if (st.alive[i] !== 0 || st.removed[i] !== 0 || st.rearSent[i] !== 0 || this.settledDeadIds.has(i)) continue;
      const type = this.sim.unitTypes[st.typeIdx[i]];
      if (type.isKamikaze || type.swarm !== null) continue;
      this.settledDeadIds.add(i);
      this.pendingSettle.add(i);
    }
  }

  /** What `settleDead` has queued and drawn, for the spec that pins it. Debug only, not on `api.ts`. */
  debugSettle(): { pending: number; taken: number; wrecks: number } {
    return { pending: this.pendingSettle.size, taken: this.settledDeadIds.size, wrecks: this.meshWrecks.length };
  }

  /** The `MeshDeathEnv` a watched death is stepped with, shared by the settled path. */
  private deathEnv(): MeshDeathEnv {
    return {
      scene: this.scene,
      elevation: this.retained.elevation,
      width: this.sim.width,
      height: this.sim.height,
      isExplored: (x, y) => this.isExplored(x, y),
      adopt: this.adoptQueue,
    };
  }

  /**
   * Draws up to `SETTLE_PER_FRAME` queued dead infantry whose template is loaded and warm, each as
   * the `MeshWreck` `settleMeshDeath` returns, through `pushMeshWreck` like a watched death. An entry
   * whose type has no infantry template is left for `consumeSettledVehicles` (or for a template that
   * lands later); a body that leaves nothing is dropped from the queue all the same.
   */
  private consumeSettledInfantry(): void {
    if (this.pendingSettle.size === 0) return;
    const st = this.sim.state;
    const env = this.deathEnv();
    let budget = SETTLE_PER_FRAME;
    for (const id of this.pendingSettle) {
      if (budget === 0) break;
      const type = this.sim.unitTypes[st.typeIdx[id]];
      const variants = this.infantryTemplates(type.id, st.side[id]);
      if (!variants) continue;
      if (this.coldUnitTypes.has(type.id)) {
        this.warmUnitMesh(type.id, 'spawned');
        continue;
      }
      this.pendingSettle.delete(id);
      budget--;
      const entity = instantiateMeshUnit(pickMeshVariant(variants, id), type.id, id);
      // GH-2067: a settled body is a foot figure; it takes the far-shadow state here and follows it (`followFarShadowDead`).
      setFarShadow(entity.root, this.farShadow);
      const x = fx.toNumber(st.posX[id]);
      const y = fx.toNumber(st.posY[id]);
      entity.root.position.set(x, groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, y), y);
      entity.root.rotation.y = meshYawFromFacing(fx.toNumber(st.facing[id]));
      const wreck = settleMeshDeath(entity, id, env);
      if (wreck) pushMeshWreck(this.meshWrecks, wreck, this.scene);
    }
  }

  /** The vehicle half of `consumeSettledInfantry`, posed by `poseVehicleWreck` (the sim position, the
   *  sim's facing, the terrain conform) and handed to `settleVehicleDeath`. */
  private consumeSettledVehicles(): void {
    if (this.pendingSettle.size === 0) return;
    const st = this.sim.state;
    const env = this.deathEnv();
    let budget = SETTLE_PER_FRAME;
    for (const id of this.pendingSettle) {
      if (budget === 0) break;
      const type = this.sim.unitTypes[st.typeIdx[id]];
      const key = this.vehicleTemplateKey(type.id, st.side[id]);
      const template = this.vehicleMeshTemplates.get(key);
      if (!template) continue;
      if (this.coldUnitTypes.has(type.id)) {
        this.warmUnitMesh(type.id, 'spawned');
        continue;
      }
      this.pendingSettle.delete(id);
      budget--;
      const entity = instantiateVehicleMesh(template, type.id, key);
      this.poseVehicleWreck(entity, id);
      const wreck = settleVehicleDeath(entity, id, template, env);
      if (wreck) pushMeshWreck(this.meshWrecks, wreck, this.scene);
    }
  }

  /**
   * Every piece of renderer state `init` derives from the sim, derived from
   * the sim as it is now. `init` and `reseed` are its only two callers, and
   * that is the point of it: a seed added here reaches both, and a seed
   * added anywhere else reaches neither.
   *
   *  1. **Fog and trail, now.** `fogTick` restarts at 0, so the first
   *     `snapshot()` below is a 5 Hz refresh beat (`fogTick++ % 4 === 0`):
   *     `recomputeFog` reads the living units the sim holds now, and
   *     `trailMeshDirty` rebuilds the tunnel trail on the next frame. After
   *     the two calls the counter stands at 2, the phase `init` has always
   *     left it at, so the tick loop's refreshes land where the sandbox
   *     path, and every mission before PR #212, had them. (Between PR #212
   *     and `reseed`, a mission's app-side stopgap left the counter at 5.)
   *  2. **Interpolation, speed and track seeds.** The first `snapshot()`
   *     moves `cur` to where every entity stands (and seeds `prev = cur` for
   *     any entity it has never seen -- the whole starting force, on the
   *     mission path); the second copies `cur` into `prev` for the rest,
   *     which matters for any entity that moved since an earlier snapshot.
   *     Either way the first `frame()` lerps nothing in from (0, 0) and
   *     `entitySpeed` reads 0 -- no dust burst off a speed spike
   *     (`updateVehicleAmbientFx`), and no hull thrown into lag, squat and
   *     lean by the weight model, which seeds each vehicle from
   *     `entitySpeed` on its first stepped frame (`stepVehicleWeight`'s R-N
   *     seed). A tracked vehicle's first `snapshot()` marks it seeded
   *     without stamping (`vehicleTrackSeeded`), and the second finds it
   *     still, so no phantom track runs from the zero-fill to its spawn.
   *  3. **Structure instancer room** -- `fitStructureInstancers`.
   *  4. **Terrain.** `rebuildTerrain` reads the sim's structures, and a
   *     mission's own arrive after `init`. Marked dirty so the next frame
   *     builds from what the sim holds; on the mission path no frame has
   *     been drawn yet and the flag is already set from construction, so
   *     this costs nothing there.
   *
   * NOT seeded here, because nothing here would be right to seed: turret
   * facing and animation phase are seeded per entity on that entity's own
   * first decided frame (`turretSeeded`/`animSeeded`, `entityFrame`), which
   * a unit spawned after `init` has not had yet; the weight model likewise
   * seeds per entity (see 2). Hull facing is read live from
   * `sim.state.facing` every frame and holds no copy to go stale. Anything
   * sized from `sim.capacity`, `sim.width`/`height` or `sim.unitTypes` is
   * fixed before this renderer is constructed.
   *
   * Reads the sim, never writes it (invariant 4).
   */
  private seedFromSim(): void {
    this.fogTick = 0;
    this.snapshot();
    this.snapshot();
    this.terrainDirty = true;
  }

  /**
   * Free every GPU resource this renderer owns, stop observing the host, and
   * LOSE the WebGL context. Idempotent: a second call does nothing.
   *
   * `bootBattlefield`'s disposer (`main.ts`) calls this on every soft leave
   * of a mission, so a leak here is paid once per mission played in a
   * session, not once per page.
   *
   * The context loss is the last line and is not implied by anything above
   * it. Every comment in this file that once said `WebGLRenderer.dispose()`
   * "forces context loss" was wrong for three r170: it frees three's own
   * caches and leaves the context alive until the canvas is garbage-
   * collected -- measured at ~0.3-0.4 GB of GPU-process memory still held
   * back on the menu after a leave (`context-release.ts` has the numbers
   * and the order). So the explicit disposals below are real frees,
   * not hygiene riding on a context loss that was never coming, and
   * `disposeAndReleaseContext` at the end is what hands the context back.
   *
   * Once this returns nothing may issue a GL call on this renderer: three
   * never sees the loss (its listener is gone first), so `frame()` and
   * `captureGroundAlbedo()` both check `disposed` rather than trusting three
   * to no-op.
   *
   * The context goes in a `finally`, so a free that throws on the way cannot
   * strand it: `disposed` is already set, so a second call could not retry,
   * and a stranded context is the ~0.4 GB this method exists to give back.
   * The throw still propagates -- `bootBattlefield`'s teardown isolates and
   * reports each disposer -- it just no longer costs the context.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unwatchContextRestore();
    this.unwatchHeldRestore();
    // Before `releaseResources` disposes the materials it is read through.
    if (this.glRenderer) noteSharedTextures(this.glRenderer, this.scene);
    // L1 (GH-943): strip the environment from every material it gave one to (a clone memoised on a
    // shared GLB material outlives this renderer), then free the texture while the context lives.
    this.environment?.dispose();
    try {
      this.releaseResources();
    } finally {
      // LAST: three's own caches, then the context itself. Everything
      // `releaseResources` freed was freed by a live context; after this
      // line there is none.
      if (this.glRenderer) disposeAndReleaseContext(this.glRenderer);
      // The node backend releases its own device (`renderer.dispose()` then `device.destroy()`), never `loseContext()`.
      this.nodeBackend?.dispose();
      this.nodeBackend = null;
      this.host = null;
    }
  }

  /** Everything `dispose()` frees before the context goes. Split out only so
   *  the context release can sit in `dispose()`'s `finally`. */
  private releaseResources(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    // The Draco decoder keeps a worker pool. Shared across renderers by
    // design (it is the runtime's, not this instance's), so this is the one
    // place it can be torn down at all.
    disposeGltfLoader();
    // GH-2217: the warm-up's kept fade clones and depth stand-ins, while the context lives.
    this.programWarmer?.dispose();
    this.programWarmer = null;
    // Anything a rebuild retired and no frame has drawn past yet.
    this.disposeRetired();
    this.groundLayer?.dispose();
    this.scatterLayer?.dispose();
    this.residualMesh?.geometry.dispose();
    for (const mesh of this.structureBoxes.values()) mesh.geometry.dispose();
    this.structureBoxes.clear();
    this.proxyBoxes?.dispose();
    this.proxyBoxes = null;
    this.gateProxies?.dispose();
    this.gateProxies = null;
    // Task 6: the batch itself (per-rebuild geometry/material, disposed by
    // `disposeDecorMesh` the same way `rebuildTerrain` already does on every
    // rebuild) plus the SOURCE geometry clones `loadDecorMeshes` owns
    // (`disposeDecorGeometrySet`'s own doc comment) -- two different owners,
    // both released here.
    if (this.decorGroup) disposeDecorMesh(this.decorGroup);
    if (this.texturedDecorGroup) disposeTexturedDecorMesh(this.texturedDecorGroup);
    // GH-1167 S5: the grass field (its meshes, nine geometries and one material), out of the scene and released.
    this.grassField?.dispose();
    this.grassField = null;
    // GH-1226 S5: the height-blend field's texture (the baked one, or the placeholder while none landed).
    if (this.groundBlendState !== null) {
      this.groundBlendState.texture?.dispose();
      this.groundBlendState.placeholder.dispose();
      this.groundBlendState = null;
    }
    this.disposeDecorGeometrySet(this.decorSet);
    this.disposeTexturedDecorSet(this.texturedDecorSet);
    // Props: the batch and the source clones `loadPropMeshes` owns, the same
    // two owners as decor just above.
    if (this.propMesh) disposePropMesh(this.propMesh);
    this.propMesh = null;
    this.disposePropGeometrySet(this.propSet);
    this.terrainMat.dispose();
    // The ground's data textures: the control pair `rebuildTerrain` last
    // bound, and the macro field the constructor built.
    this.controlTex?.a.dispose();
    this.controlTex?.b.dispose();
    this.controlTex?.c?.dispose();
    this.controlTex = null;
    this.controlInputs = null;
    this.controlMap = null;
    this.terrainState = null;
    this.macroTex.dispose();
    // Mesh units: every `MeshUnitEntity` is added and removed
    // dynamically across a mission (`updateMeshUnits`), so each one gets an explicit `scene.remove` here as
    // well as its `.dispose()`, so the scene graph does not keep a torn-down
    // entity reachable. Entities first (they share the templates'
    // geometries/materials by reference -- `MeshUnitTemplate`'s own doc
    // comment -- so disposing a template before its entities are torn down
    // would be fine here, since nothing renders again after this method
    // returns, but entities-then-templates is the order `loadMeshUnit`'s own
    // reload path already uses, and matching it means there is only one
    // ordering to reason about).
    for (const entity of this.meshUnitEntities.values()) {
      this.scene.remove(entity.root);
      disposeMeshUnitEntity(entity);
    }
    this.meshUnitEntities.clear();
    // Mesh units mid-death-fade own a per-entity material clone
    // (`beginMeshDeathFade`) that nothing else disposes -- `endMeshDeathFade`
    // restores the shared template material first (harmless here, since
    // nothing renders again after this method returns, but it is the same
    // call `stepMeshDeath` itself makes, so there is only one restore path
    // to reason about) and disposes the clone.
    for (const d of this.meshDying) {
      endMeshDeathFade(d.swaps);
      this.scene.remove(d.entity.root);
      disposeMeshUnitEntity(d.entity);
    }
    this.meshDying.length = 0;
    // Mesh units mid-DEPARTURE fade own the identical per-entity material
    // clone (`beginMeshEvac` calls the same `beginMeshDeathFade`), so they
    // need the identical restore-then-dispose, for the identical reason.
    for (const d of this.meshDeparting) {
      endMeshDeathFade(d.swaps);
      this.scene.remove(d.entity.root);
      disposeMeshUnitEntity(d.entity);
    }
    this.meshDeparting.length = 0;
    this.evacuated.clear();
    this.detonated.clear();
    this.buriedDeaths.clear();
    // Permanent wrecks share the template's geometry/material by reference
    // (like every living `MeshUnitEntity` does -- `MeshUnitTemplate`'s own
    // doc comment), so only `scene.remove` is needed; the shared resources
    // themselves are disposed once, below, by `disposeMeshUnitTemplate`.
    for (const w of this.meshWrecks) this.scene.remove(w.root);
    this.meshWrecks.length = 0;
    // GH-1223: the incidents' worlds, and the entities only the ragdolls hold (shared template resources, as above).
    for (const e of this.ragdolls.dispose()) {
      this.scene.remove(e.root);
      disposeMeshUnitEntity(e);
    }
    this.ragdollRoots.clear();
    this.pendingSettle.clear();
    this.settledDeadIds.clear();
    for (const variants of this.meshUnitTemplates.values()) {
      for (const template of variants) disposeMeshUnitTemplate(template);
    }
    this.meshUnitTemplates.clear();
    // Vehicle meshes: entities first, then templates -- the identical
    // "clones share the template's geometry/material by reference" ordering
    // `meshUnitEntities`/`meshUnitTemplates` just above already follow.
    // A `VehicleMeshEntity` now owns its own mixer WHEN its GLB carried
    // clips (`mesh-vehicle.ts`'s own top comment) -- `disposeVehicleMesh
    // Entity` releases it, and is a no-op for the clipless case, which since
    // the wreck pass (2026-09-15) is no shipped vehicle: all eleven carry
    // `idle` and `wreck`, so all eleven allocate a mixer and this loop
    // releases one each. Its per-entity material clone situation is
    // unchanged: there is none, so the shared resources below are still
    // disposed exactly once.
    for (const entity of this.vehicleMeshEntities.values()) {
      this.scene.remove(entity.root);
      disposeVehicleMeshEntity(entity);
    }
    this.vehicleMeshEntities.clear();
    // Vehicles mid-death-fade own the identical per-entity material clone
    // infantry's `meshDying` does (`beginVehicleDeath` calls the same
    // `beginMeshDeathFade`), so they need the identical restore-then-dispose
    // before their shared template resources go below. Their finished
    // WRECKS need nothing here: they live in `meshWrecks`, already emptied.
    for (const d of this.vehicleDying) {
      endMeshDeathFade(d.swaps);
      this.scene.remove(d.entity.root);
      disposeVehicleMeshEntity(d.entity);
    }
    this.vehicleDying.length = 0;
    for (const template of this.vehicleMeshTemplates.values()) disposeVehicleMeshTemplate(template);
    this.vehicleMeshTemplates.clear();
    // E6 chunk B: the swarm batches own merged geometry of their own, nothing shared with a template.
    for (const batch of this.swarmBatches.values()) batch.dispose();
    this.swarmBatches.clear();
    this.refreshSwarmBatchList();
    this.swarmDiveRequests.clear();
    // Building meshes: same shape again -- every clone removed from the
    // scene first (nothing of its own to dispose, matching vehicles), then
    // each template's shared geometry/material released exactly once.
    for (const root of this.buildingMeshIdleEntities.values()) this.scene.remove(root);
    this.buildingMeshIdleEntities.clear();
    this.gateArt.clear();
    for (const root of this.buildingMeshLod1Entities.values()) this.scene.remove(root);
    this.buildingMeshLod1Entities.clear();
    for (const t of this.buildingMeshLod1Templates.values()) disposeBuildingMeshTemplate(t);
    this.buildingMeshLod1Templates.clear();
    // The instanced sets share the templates' geometry, so they go before the
    // templates do; the sets own only their instance attributes.
    this.structureInstances.dispose();
    this.vehicleInstances.dispose();
    this.instancedSettling.clear();
    for (const site of this.buildingConstruction.values()) {
      this.scene.remove(site.root);
      disposeConstructionClip(site.clip);
    }
    this.buildingConstruction.clear();
    for (const root of this.buildingMeshWreckEntities.values()) this.scene.remove(root);
    this.buildingMeshWreckEntities.clear();
    // GH #143 follow-up: bookkeeping only (no owned geometry/material of its
    // own -- every root it references is already torn down above), but left
    // dangling it would otherwise be a map full of stale `THREE.Object3D`
    // references after this method returns.
    this.buildingMeshSettling.clear();
    // GH-1225: the cut clones, on the same footing as the scar clones below.
    for (const cut of this.buildingCuts.values()) cut.mats.dispose();
    this.buildingCuts.clear();
    this.buildingRoofY.clear();
    this.keptWallByStructure.clear();
    this.topFloorByStructure.clear();
    this.garrisonStationLift.clear();
    this.syncGarrisonFloors(ThreeRenderer.NO_GARRISON_FLOORS);
    // GH-1869: the group itself leaves the scene too (empty by now: the line above disposed its caps).
    this.garrisonFloorGroup.removeFromParent();
    this.cutaway.clear();
    this.garrisonStationAt.clear();
    this.garrisonCutTriggers = [];
    if (this.cutMask !== null) {
      this.cutMask.depth.dispose();
      this.cutMask.ao.dispose();
      this.cutMask = null;
    }
    // The scar clones before their templates: a clone shares its base's
    // map by reference and must not outlive the template that owns it.
    for (const scars of this.buildingScars.values()) scars.dispose();
    this.buildingScars.clear();
    for (const scars of this.vehicleScars.values()) scars.dispose();
    this.vehicleScars.clear();
    for (const team of this.vehicleTeamMaterials.values()) team.dispose();
    this.vehicleTeamMaterials.clear();
    this.insigniaShared.dispose();
    this.buildingDamageBand.clear();
    this.wreckHoldLeftMs.clear();
    this.buildingBurning.clear();
    this.wreckSmoulder.clear();
    this.gunOutFx.clear();
    this.gunOutStarted.clear();
    this.gunOutVariants.dispose();
    this.pendingCharges.length = 0;
    for (const template of this.buildingMeshIdleTemplates.values()) disposeBuildingMeshTemplate(template);
    this.buildingMeshIdleTemplates.clear();
    for (const template of this.buildingMeshWreckTemplates.values()) disposeBuildingMeshTemplate(template);
    this.buildingMeshWreckTemplates.clear();
    for (const template of this.buildingMeshConstructionTemplates.values()) disposeBuildingMeshTemplate(template);
    this.buildingMeshConstructionTemplates.clear();
    this.particleInstancerBelow.dispose();
    this.particleInstancerAbove.dispose();
    this.particleInstancerBelowAdditive.dispose();
    this.particleInstancerAboveAdditive.dispose();
    // Same "added once in the constructor, no scene.remove needed" shape as
    // the particle batches just above -- nothing draws this scene again once
    // `disposed` is set. Called for the same blanket "dispose everything this
    // file owns" hygiene the rest of this method follows, though with
    // `castShadow` permanently false on every pooled light (`flash-light.ts`)
    // its own `PointLightShadow` never allocates a map, so there is nothing
    // this actually frees today.
    this.flashLights.dispose();
    this.supportAircraft.dispose();
    this.blastRings.dispose();
    this.muzzleFlashes.dispose();
    this.explosionBursts.dispose();
    this.collapseFlashBursts.dispose();
    this.flipbook.dispose();
    this.debris?.dispose();
    for (const s of [...this.buildingHoles.keys()]) this.dropBuildingHoles(s);
    this.smokePlumes.dispose();
    this.collapseShrouds.dispose();
    // Same "added once in the constructor, no scene.remove needed" shape as
    // the FX batches above: each pool owns its geometry only, and the one
    // material they share is disposed once, here.
    this.decalsPersistent.dispose();
    this.decalsFading.dispose();
    this.decalMaterial.dispose();
    this.selectionRing.dispose();
    for (const m of this.fireLinkFlashMaterials.values()) m.dispose();
    this.fireLinkFlashMaterials.clear();
    this.smokeOutlineVehicleMaterial?.dispose();
    this.smokeOutlineInfantryMaterial?.dispose();
    this.smokeOutlineVehicleMaterial = null;
    this.smokeOutlineInfantryMaterial = null;
    this.smokeOutlined.clear();
    this.teamRing.dispose();
    this.woundRing.dispose();
    this.tracerBatch.dispose();
    this.shellBatch.dispose();
    this.boltBatch.dispose();
    this.beamBatch.dispose();
    this.rain?.dispose();
    this.rain = null;
    this.beamSlots.clear();
    this.missileFx.dispose();
    // Phase C: same "added once in the constructor, no scene.remove needed"
    // shape as the FX batches just above -- see the shroud/fog-pass comment
    // a few lines down for the omit-then-fix history that class of leak has
    // in this file, guarded against here from the start.
    this.overlayBatch.dispose();
    this.garrisonBanners.dispose();
    this.zoneBand.dispose();
    this.supplyRoute.dispose();
    this.numeralBatch.dispose();
    this.chevronBatch.dispose();
    // Task 10, and the one ownership rule the post chain states outright:
    // `PostChain` releases only the four passes it constructed itself, never
    // one handed to `setFogPass`, so BOTH halves of fog are this class's to
    // free -- the shroud's GPU texture and the pass's material/quad. This is
    // the same class of leak the retired `FogMesh` shipped with (a
    // `dispose()` that existed and was called from nowhere), which is why
    // `ThreeRenderer.test.ts` still guards this line.
    //
    // Out of the chain BEFORE it is freed, which is the order `setFogPass`'s
    // own doc asks for ("after taking it out of the chain rather than
    // instead of"). Nothing renders between here and `this.post.dispose()`
    // below, so today it is bookkeeping -- but a composer holding a freed
    // pass is a hazard that costs one line to not have.
    this.post?.setFogPass(null);
    this.shroud.dispose();
    this.fogPass?.dispose();
    this.fogPass = null;
    // Task 13, the same ownership rule and the same order (out of the chain,
    // then freed). GTAO holds rather more than the fog pass does -- three
    // render targets, two noise textures and five materials -- so this is a
    // real free rather than a formality.
    this.post?.setAoPass(null);
    this.aoPass?.dispose();
    this.aoPass = null;
    // The vignette lives in the chain's OutputPass (GH-829): nothing to free.
    this.vignettePass = null;
    this.gradePass = null;
    // Defilade Task 4, the same rule and order: out of the chain, then
    // freed -- the bright target, ten blur mips and nine materials.
    this.post?.setBloomPass(null);
    this.bloomPass?.dispose();
    this.bloomPass = null;
    // GH-1227: the soft-particle snapshot (its sentinel leaves the scene with it).
    this.softDepth?.dispose();
    this.softDepth = null;
    this.softDepthConsumers = [];
    // The skirt's geometry and material -- added once in the constructor, so
    // no `scene.remove`, exactly like `smokeMesh`/`trailMesh` below.
    disposeSkirt(this.skirtMesh);
    if (this.backdrop) disposeBackdrop(this.backdrop);
    this.backdrop = null;
    if (this.backdropKit) disposeBackdropKit(this.backdropKit);
    this.backdropKit = null;
    // A full-map `InstancedMesh`, same "added once in the constructor, no
    // scene.remove needed" reasoning as every mesh above (terrain,
    // particles, tracers): this dispose() sequence never removes those from
    // `scene` either, because nothing draws the scene again once `disposed`
    // is set. Only the `collapsing` loop above calls `scene.remove`, because
    // those meshes are dynamically added and removed one at a time outside
    // of dispose().
    this.smokeMesh.dispose();
    // Phase C: same full-map `InstancedMesh` shape as `smokeMesh`, same
    // "added once in the constructor, no scene.remove needed" reasoning
    // just above.
    this.trailMesh.dispose();
    this.tunnelProps.dispose();
    this.tunnelXray.dispose();
    // BEFORE the renderer goes, and nulled: the composer owns three
    // full-screen render targets plus SMAA's two lookup textures, none of
    // which `WebGLRenderer.dispose()` reaches, and they have to be deleted
    // while the context can still act on the call.
    this.post?.dispose();
    this.post = null;
    // The sun's shadow map is a render target of its own, on the same
    // footing as the composer's above.
    this.sceneLights.dispose();
  }

  /** Size the canvas to the host element: `clientWidth`/`clientHeight`,
   *  floored at ONE CSS pixel on each axis.
   *
   *  The floor is what lets a battlefield boot into a host with no size (a
   *  hidden or collapsed browser pane, 2026-10-13). `width`/`height` are the
   *  viewport every projection is solved from, and a frustum solved from
   *  zero pixels is NaN: every screen-to-world ray then meets no plane and
   *  `screenToWorldThree` throws -- from the minimap's constructor, which
   *  failed the boot, and from the hover read once a frame after it. A
   *  one-pixel view projects; the ResizeObserver's next call gives the real
   *  size back, and any host with a size is unchanged. This used to say "no
   *  clamp, so the two backends agree"; the Pixi backend it agreed with was
   *  retired in WP-A3.3.
   *
   *  These are CSS pixels; `setSize` multiplies them by the pixel ratio for
   *  the drawing buffer, and the composer's targets are sized the same way
   *  from the same two numbers, so the three never drift apart. Retained in
   *  `cssWidth`/`cssHeight` because that is what `width`/`height` report and
   *  the canvas can no longer be asked for it. */
  private fitToHost(): void {
    if (!this.host) return;
    this.cssWidth = Math.max(1, this.host.clientWidth);
    this.cssHeight = Math.max(1, this.host.clientHeight);
    if (this.nodeBackend) {
      this.nodeBackend.setSize(this.cssWidth, this.cssHeight);
      return;
    }
    this.renderer.setSize(this.cssWidth, this.cssHeight);
    this.post?.setSize(this.cssWidth, this.cssHeight, this.renderer.getPixelRatio());
  }

  /** `alpha` (interpolation) and `dtMs` (presentation animation -- frame
   *  advance) now feed every living unit's `EntityFrame` via `updateUnits`,
   *  and (Task B3.13) every live particle/tracer via `updateFx`. Terrain
   *  still reads neither: it has no per-frame presentation state.
   *
   *  Task B4.4: `stepCollapses` runs right after `updateStructures` -- the
   *  two are independent, additive layers (see `beginCollapse`'s own doc
   *  comment), so the order between them does not matter causally; placed
   *  here simply because it is the other structure-presentation update this
   *  frame does. `stepBuildingMeshSettle` (GH #143 follow-up) sits between
   *  the two for the identical reason: independent of both, ordered here
   *  only because this is where structure-presentation updates already live.
   *
   *  `drainTimers` runs FIRST, before anything reads `firingTimer`/`recoilT`/
   *  `flinchT` -- mirroring `PixiRenderer.frame()`'s own top-of-frame drain
   *  (`renderer.ts:1882-1888`) exactly, including the ordering: the decay
   *  has to land before `updateUnits` builds this frame's `EntityFrameInput`
   *  from the just-drained values, or every latch would read one frame
   *  stale.
   *
   *  Task 10: the SHROUD image (blur + GPU upload) rebuilds only when
   *  `shroudDirty` -- set by `recomputeFog`, which runs at 5 Hz from
   *  `snapshot`, not every 60 Hz `frame()` -- mirroring Pixi's own
   *  `fogDirty`-gated `drawFog` (`renderer.ts:2574`). `isVisible`'s
   *  correctness for THIS frame's `updateUnits` call does not depend on this
   *  gate at all: it reads `this.fog` (the plain data `recomputeFog` last
   *  wrote) directly via `isFogVisible`, never through the shroud -- the
   *  rebuild below is purely what appears on screen, decoupled from what the
   *  living-unit skip decides. The pass's CAMERA matrices are not on this
   *  gate: they are refreshed every frame, just before rendering, because
   *  the reconstruction they drive is per-pixel and per-view, not per-tile.
   *
   *  Phase C: `trailMesh` rebuilds on the identical `trailMeshDirty` gate,
   *  set by `snapshot()` on the same 5 Hz tick `shroudDirty` uses -- unlike
   *  fog, there is no intermediate "recompute" step producing owned data:
   *  Pixi's own `drawTrail` reads `Sim.trail`/`tunnelContactLevel`/etc.
   *  live at draw time with nothing cached in between, and `buildTrailInput`
   *  below does the same, so this gate governs only the GPU rebuild, not a
   *  separate computation. */
  /** GH-2067: the far-shadow state for this frame; each foot figure applies it in `updateMeshUnits`. */
  private updateFarShadow(): void {
    this.farShadow = nextFarShadow(this.farShadow, this.camera.zoom);
  }

  /** See `kitLodFar`. */
  private updateKitLod(): void {
    const far = kitLodIsFar(this.camera.zoom, this.pixelRatio);
    if (far === this.kitLodFar) return;
    this.kitLodFar = far;
    for (const template of this.vehicleMeshTemplates.values()) setKitLod(template.geometries, far);
  }

  frame(alpha: number, dtMs: number): void {
    // After `dispose()` the context is lost and three does not know it, so a
    // draw here would reach GL rather than no-op (`context-release.ts`). The
    // app cancels its frame loop on leave; this is the renderer not relying
    // on that, since `__lions.step()` and the capture tools call it too.
    if (this.disposed) return;
    // GH-2048: the value gate's held shadow-off toggle (`debugSetSunShadows`). Re-asserted on the one object a per-frame write could
    // flip, so a repaint cannot undo it (the `unitsDebugHidden` lesson); a renderer nobody asked is untouched.
    if (this.sunShadowsDebugOff && this.sceneLights.sun.castShadow) this.sceneLights.sun.castShadow = false;
    // R-J/R-D: a PRESENTATION pause, and the FIRST thing this method does so
    // that every clock below it is fed the held value rather than half of
    // them. The sim keeps ticking in `main.ts` underneath -- this holds the
    // interpolation fraction and stops every presentation clock for the
    // window, then releases. `frameDtMs`'s own ceiling is the precedent:
    // clamp at the boundary, not deep inside a subsystem.
    //
    // Nothing here reaches the sim, and nothing here is read back by it
    // (invariant 4). On release a unit resumes from wherever the sim has got
    // to -- at the schema's own 70 ms ceiling that is under a tenth of a
    // tile at infantry speed, which the acceptance drive checks rather than
    // assumes.
    //
    // Deliberately the UNCLAMPED `dtMs` here, not `frameDtMs(dtMs)` -- the
    // spec's own R-J text reads as "after the clamp", but draining a long
    // stall in one real step is the CONSERVATIVE direction: it releases an
    // already-running hit-stop (and ages a live shake) early rather than
    // stretching either one out over the extra virtual frames a clamp would
    // manufacture once a backgrounded tab resumes.
    const stop = stepHitStop(this.hitStop, dtMs);
    this.hitStop = stop.state;
    if (stop.frozen) {
      alpha = this.lastAlpha;
      dtMs = 0;
    } else {
      this.lastAlpha = alpha;
    }
    // AFTER the freeze, on the same withheld `dtMs`: a shake that aged
    // through a hit-stop would spend a sixth of its own life during the
    // frames it is not being drawn on.
    this.shakeState = stepShake(this.shakeState, dtMs);
    this.beginFrameSimClock(alpha, dtMs);
    this.drainTimers(this.frameDtSeconds(dtMs));
    // The kit landed after the terrain was built: build the backdrop alone. (Before the first terrain build there is
    // no surface to meet, and `rebuildTerrain` builds it, with everything else.)
    if (this.backdropDirty && !this.terrainDirty) this.syncBackdrop();
    if (this.terrainDirty) {
      this.rebuildTerrain();
      this.terrainDirty = false;
      // The minimap's photograph is of the ground that just went away, so it
      // is dropped here rather than patched. A rebuild is a destroyed
      // building or a first build, both of which change the picture; a
      // photograph nobody invalidated would outlive its own subject.
      this.invalidateGroundPhoto();
    } else if (!this.terrainChunkSpent) {
      // At most one chunk a frame, and not in a frame that already cut one (a rebuild, or a photograph's, since the last frame).
      this.advanceTerrainChunks();
    }
    this.terrainChunkSpent = false;
    // The valley kit's LOD1 twins below zoom 0.6 (terrain/backdrop.ts): by zoom band, never by distance.
    this.backdrop?.setZoom(this.camera.zoom);
    // GH-1167 S5: the grass field's LOD band (zoom alone, with hysteresis), its width floor's camera state and the layer flag.
    this.stepGrassField();
    // After the rebuild, not inside it: `groundPhoto` can build the terrain
    // before any frame has run, and the showcase must still be stamped by
    // the next frame rather than lost to whichever caller built first.
    if (this.showcasePending) this.stampDecalShowcase();
    if (this.rubbleShowcasePending) this.stampRubbleShowcase();
    this.updateFarShadow();
    this.warmBlastPrograms();
    this.updateMeshUnits(alpha, dtMs);
    this.updateVehicleMeshes(alpha, dtMs);
    this.updateSwarms(alpha, dtMs);
    // After the vehicles and the swarms: the beam's two ends are a turret pivot and a swarm member,
    // both written this frame.
    this.updateBeams(alpha);
    this.updateKitLod();
    this.updateProxyBoxes(alpha);
    this.updateVehicleAmbientFx(dtMs);
    // BEFORE `updateBuildingMeshes`, not after: the hold this drains is read
    // by that method, so draining afterwards would spend every hold one
    // frame late and hand the last frame of it to a swap that already ran.
    this.stepCollapseShrouds(dtMs);
    this.updateBuildingMeshes();
    this.updateGateProxies(alpha);
    this.gateArt.update(presentationSimMs(this.sim.tickCount, alpha), alpha, this.buildingMeshIdleEntities);
    // GH-1225: after the clones it cuts are stood up (or taken down) this frame.
    this.updateCutaway(alpha, dtMs);
    this.stepBuildingMeshSettle(this.frameDtSeconds(dtMs));
    this.stepBuildingBurning(dtMs);
    this.updateFx(dtMs, alpha);
    this.fireLinkClockS += this.frameDtSeconds(dtMs);
    this.stepFireLinkFlashes();
    this.stepSmokeOutlines();
    // Ages every active muzzle-flash and rewrites the shared uFlash* arrays
    // every registered toon-ramp/terrain material already points at -- see
    // `FlashLightManager.step`'s own doc comment. Presentation-only timing
    // (`dtMs`, not a sim tick), the same footing `updateFx`'s own particle/
    // tracer stepping already stands on.
    this.flashLights.step(dtMs);
    // AFTER the step that wrote them -- see `flashLightsDebugHidden` and
    // `debug-layers.ts`'s own `blast-light` entry. Costs one branch a frame
    // in shipping code and is the only thing that makes the toggle a
    // measurement rather than the false green `units` once produced.
    if (this.flashLightsDebugHidden) this.zeroFlashLights();
    // GH-748/GH-1197: the blast rings age on the same frame clock as the
    // lights they ride with (hit-stop freezes them); the support impacts' lights are zeroed AFTER the
    // step that wrote them while `support-blast` is hidden. The aircraft fly
    // on the SIM clock, so a paused game or a frozen capture holds them.
    this.blastRings.step(this.frameDtMs(dtMs), this.ringHeightAt);
    if (this.supportBlastDebugHidden) this.flashLights.zeroTagged(SUPPORT_BLAST_TAG);
    this.supportAircraft.update(presentationSimMs(this.sim.tickCount, alpha), (x, y) =>
      groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, y)
    );
    // GH-279: the refuge ring ages on the same clamped frame clock
    // `frameDtSeconds` feeds every other presentation timer -- never a sim
    // tick -- and BEFORE `updateOverlays` reads it.
    this.refugePing.step(this.frameDtMs(dtMs));
    this.updateOverlays(alpha);
    this.updateGarrisonBanners();
    if (this.shroudDirty) {
      this.shroud.update(this.fog);
      this.shroudDirty = false;
    }
    // No dirty gate -- Pixi's own smoke loop redraws every `frame()` call,
    // not behind `fogDirty` (`smokeMesh`'s own doc comment above).
    // GH #144: `smokeClockMs` is real accumulated frame time -- never the
    // sim's own tick.
    this.smokeClockMs += dtMs;
    this.smokeMesh.update(
      this.sim.smoke,
      this.retained.elevation,
      this.sim.width,
      this.sim.height,
      this.smokeClockMs
    );
    if (this.trailMeshDirty) {
      this.trailMesh.update(this.buildTrailInput());
      this.tunnelProps.update(this.buildTunnelPropsInput(), this.propSet);
      this.xrayRouteState();
      this.trailMeshDirty = false;
    }
    this.xrayFrame(alpha);
    // The decals' age is SIM time (R-14), never `dtMs`: the tick the sim has
    // reached and the fraction of the way to it this frame presents. A
    // repaint at zero elapsed time -- the visual gate's second photograph --
    // and a stalled tab's 5-second frame alike leave every fade where it
    // was; only a tick moves it. `alpha` is the held one under a hit-stop.
    this.decalMaterial.uniforms.uNowSec.value = presentationSimMs(this.sim.tickCount, alpha) / 1000;
    // The crowns sway on the SAME clock (ground plan 2, Task 7): a pinned
    // tick repeats, and the gate's zero-time repaint moves no leaf. One
    // uniform write, shared by reference with every foliage batch.
    this.sway.time.value = presentationSimMs(this.sim.tickCount, alpha) / 1000;
    // The wind plays unless the player asked for no motion, asked LIVE once a frame (like `reducedNow`,
    // but on every map: the sway has always run on dry ones). Reduced motion keeps today's sway and
    // adds nothing new (GH-984 decision 6), so mode 0 is the legacy branch of the shader.
    const reducedPref = this.opts.reducedMotion?.() === true;
    this.windU.mode.value = reducedPref ? 0 : 1;
    // GH-984 N2: the vehicles' disturbers, from the sim's interpolated positions and the tick ring. Reduced motion
    // keeps the bend but as a static displacement (no spring) and drops the clods (`updateVehicleClods`).
    this.reducedPrefNow = reducedPref;
    this.updateDisturbers(alpha, reducedPref);
    // Reduced motion is asked ONCE a frame (`reducedPref`, just above, which the wind shares), live (a settings change mid-mission takes effect at
    // the next frame), and the answer is shared by the rain-visibility write and the ripple
    // amplitude write below (GH-871 P4 T9, R-9). Both are per-frame writes; the debug toggles
    // call them between frames and read the last answer, so a show never turns motion back on.
    // Rain-only: both writes are (a dry map has no rain and no ripples), so a dry renderer does no new
    // per-frame work; `reducedNow` stays false there. The wound ring asks for itself, elsewhere.
    this.reducedNow = this.opts.weather === 'rain' && reducedPref;
    this.writeRippleUniforms(alpha);
    this.updateRain(alpha);
    this.updateSilhouetteOutlineWidth();
    this.writeFxLayerVisibility();
    // GH-1361: the shared glint gain, written from the `glint` layer's flag every frame (a hide cannot be undone by a repaint).
    stepSunGlint();
    // `threeCamera()` reconfigures the ONE camera the composer's RenderPass
    // already holds, so this call has to happen whether or not the composer
    // draws -- its return value is used only by the composer-less path.
    const camera = this.threeCamera();
    // AFTER `threeCamera()`, which is what rewrites the projection and world
    // matrices this frame -- copying them before that call would unproject
    // this frame's depth through last frame's view, which reads on screen as
    // the shroud sliding a frame behind the ground whenever the camera pans.
    this.fogPass?.updateCamera(camera);
    // The beam's heat shimmer, projected through the SAME shaken camera that draws the ground.
    this.feedBeamShimmer(camera, alpha);
    this.updateShadowFit(camera);
    // The haze's focus plane is the camera's look-at point, which IS the
    // screen centre: `updateDimetricCamera` aims a symmetric orthographic
    // frustum at world (camera.x, 0, camera.y), so no half-tile offset --
    // the haze is computed in world units, not per tile. `updateCamera`
    // above was called with the SHAKEN camera (this frame's `camera`, from
    // `threeCamera()`), the same one that draws the ground -- so the fog
    // pass unprojects depth through the shaken view and the haze is
    // WORLD-ANCHORED, shaking with the world exactly as the ground does.
    // Only the FOCUS below is unshaken (`this.camera.x/y`, not `camera`'s):
    // the far-ramp's reference point holds steady under a shake rather than
    // jittering with it, unlike `worldToScreen`/`screenToWorldThree`, which
    // stay unshaken for a different reason (R-K, `threeCamera` above) --
    // so clicks land true.
    this.fogPass?.setFocus(this.camera.x, this.camera.y);
    // No composer before `init` (the tests, the spikes): the raw renderer,
    // whose own `antialias: true` stands in for the SMAA pass. Tone mapping
    // and the sRGB encode happen either way -- on this path the renderer
    // does them itself, on the composer's path `OutputPass` does.
    // GH-2181: the last word before anything draws. A building mesh can be stood up after `updateBuildingMeshes` (the cutaway's
    // promotion, a growing settle), and one over a geometry still waiting for its arrays would throw in three's buffer upload.
    this.holdBuildingMeshesOut();
    if (this.nodeBackend) {
      this.applyZoomFade();
      this.flushNodeAdoption();
      this.nodeBackend.render(this.scene, camera);
    } else if (this.post) {
      this.applyZoomFade();
      this.post.render();
    } else this.renderer.render(this.scene, camera);
    this.disposeRetired();
  }

  /**
   * Disposes what `rebuildTerrain` took out of the scene, now that the frame
   * that replaced it has drawn. Not before: disposing a material releases its
   * program, and when nothing else holds that program three DELETES it -- so
   * the replacement batch, whose new material wants the very same program,
   * paid a fresh shader compile on the next draw. Measured on a collapse at
   * 4x CPU: 38 ms in `getProgramInfoLog` alone, the largest single piece of
   * the frame once the terrain itself was spliced. Held until here, the new
   * material finds the program still live and shares it.
   */
  private disposeRetired(): void {
    if (this.retiredAfterRender.length === 0) return;
    const retired = this.retiredAfterRender;
    this.retiredAfterRender = [];
    for (const dispose of retired) dispose();
  }

  /**
   * Switch one named draw layer off (or back on) so a caller can photograph
   * the difference. The visual gate's reference-free check -- see
   * `./debug-layers.ts` for why it exists and why the list is named rather
   * than walked.
   *
   * Returns the number of scene objects it touched, for the log line only.
   * **Nothing votes on that count**, and that is the point: a scene-object
   * tally is exactly the kind of evidence that passes while nothing draws
   * (this repo shipped 44 ditch segments stacked in one corner behind a green
   * count). The gate's verdict comes from diffing two SCREENSHOTS taken
   * either side of this call.
   *
   * An unknown name throws rather than returning 0, because 0 is also what a
   * layer with nothing on screen returns, and a typo in a harness string must
   * not be able to impersonate a real (failing) measurement.
   *
   * Repaint is the CALLER's job -- `frame(1, 0)` -- so the harness can decide
   * how much presentation time passes between the two photographs. Zero, in
   * the gate's case, which makes the pair differ by the layer and nothing
   * else.
   */
  /** See `debugHoldStanding`. Returns 1 when the flag changed, 0 when it
   *  was already there -- `setDebugLayerVisible`'s shape. */
  setDebugHoldStanding(on: boolean): number {
    const changed = this.debugHoldStanding === on ? 0 : 1;
    this.debugHoldStanding = on;
    return changed;
  }

  setDebugLayerVisible(name: string, visible: boolean): number {
    if (!isDebugLayer(name)) throw new Error(unknownDebugLayerMessage(name));
    switch (name) {
      case 'scatter':
        return setObjectsVisible(visible, this.scatterMesh);
      case 'decor':
        return setObjectsVisible(visible, this.decorGroup, this.texturedDecorGroup);
      case 'props':
        // Its own name, deliberately not folded into `decor`: each layer is
        // its own witness. Nothing per-frame writes `propMesh.visible`
        // (grepped), so a plain flag holds across the gate's repaint.
        return setObjectsVisible(visible, this.propMesh);
      case 'wind': {
        // `uSwayAmp` to 0 and back, 1 when it changed and 0 when it was
        // already there -- `macro`'s shape. `frame()` writes the sway CLOCK
        // every frame and never the amplitude, so this holds across the
        // gate's repaint; with the crowns at rest the delta is the lean alone.
        const next = visible ? 1 : 0;
        const changed = this.sway.amp.value === next ? 0 : 1;
        this.sway.amp.value = next;
        return changed;
      }
      case 'disturb': {
        // `uDisturbAmp` to 0 and back, `wind`'s shape: 1 when it changed. `frame()` writes the slot count and
        // the arrays (and none of it while the amplitude is 0), never the amplitude, so this holds across a repaint.
        const next = visible ? 1 : 0;
        const changed = this.disturbU.amp.value === next ? 0 : 1;
        this.disturbU.amp.value = next;
        return changed;
      }
      case 'ragdolls': {
        // A FLAG, re-applied after the corpses' fog reveal every frame (`stepMeshDeaths`).
        this.ragdollLayerHidden = !visible;
        let changed = 0;
        for (const root of this.ragdollRoots) {
          if (root.parent === null) continue;
          if (root.visible !== visible) changed++;
          root.visible = visible;
        }
        return changed;
      }
      case 'selection-ring':
        // The GROUP, not the meshes: each batch's `endFrame` rewrites its own mesh's `visible` every frame (an empty one costs no draw).
        return setObjectsVisible(visible, this.selectionRingGroup);
      case 'grass-field': {
        // GH-1167 S5: a FLAG `stepGrassField` consults every frame (the `unitsDebugHidden` shape: the LOD swap rewrites the meshes).
        // 1 when it changed and a field exists; 0 on a boot with no field (legacy, `low`, a map without `grassField`).
        const hidden = !visible;
        const changed = hidden !== this.grassDebugHidden && this.grassField !== null ? 1 : 0;
        this.grassDebugHidden = hidden;
        if (this.grassField !== null) this.grassField.root.visible = visible;
        return changed;
      }
      case 'wash': {
        // The helicopters' slots, taken away and given back: `updateDisturbers` reads the flag every frame, so a repaint cannot undo it.
        const changed = this.washLayerOn === visible ? 0 : 1;
        this.washLayerOn = visible;
        return changed;
      }
      case 'buildings':
        this.buildingLayerHidden = !visible;
        this.gateProxies?.setVisible(visible);
        return (
          setObjectsVisible(
            visible,
            ...this.structureBoxes.values(),
            ...this.buildingMeshIdleEntities.values(),
            ...this.buildingMeshLod1Entities.values(),
            ...this.buildingMeshWreckEntities.values()
          ) + this.structureInstances.setHidden(!visible)
        );
      case 'units':
        // The one layer that CANNOT be done with `setObjectsVisible`, because
        // the per-frame path would undo it on the very next repaint -- see
        // `unitsDebugHidden`. The flag is set first so the proxy boxes and
        // the mesh entities go dark on the SAME repaint.
        this.unitsDebugHidden = !visible;
        if (this.proxyBoxes) this.proxyBoxes.mesh.visible = visible;
        for (const entity of this.meshUnitEntities.values()) entity.root.visible = visible;
        for (const entity of this.vehicleMeshEntities.values()) entity.root.visible = visible;
        // GH-2099: the instanced parts hide with their hulls (a flag the frame's `end()` consults, like `unitsDebugHidden`).
        this.vehicleInstances.setHidden(!visible);
        // E6 chunk B: the swarm bodies hide with the rest (`updateSwarms` reads the same flag).
        if (!visible) {
          for (const batch of this.swarmBatches.values()) {
            batch.bodies.visible = false;
            batch.rotors.visible = false;
          }
        }
        return this.meshUnitEntities.size + this.vehicleMeshEntities.size + (this.proxyBoxes ? 1 : 0) + this.swarmBatches.size * 2;
      case 'vignette':
        // A uniform write (`OutputVignette.enabled` zeroes the strength inside
        // `OutputPass`'s shader, GH-829) rather than an `Object3D.visible`, and
        // nothing in `frame()` re-asserts it. So the plain toggle holds across
        // the gate's repaint, unlike `units` above, and off is the stock output
        // pass bit for bit, which is what the layer floor measures against.
        // Returns 1 when it actually changed something, which is what makes a
        // missing handle (`init()` never ran) read as 0 objects rather than as
        // a silent pass.
        {
          const was = this.vignettePass?.enabled ?? false;
          if (this.vignettePass) this.vignettePass.enabled = visible;
          return this.vignettePass === null || was === visible ? 0 : 1;
        }
      case 'grade': {
        // L2 (GH-943): `vignette`'s shape exactly -- a uniform inside `OutputPass`'s shader that no
        // per-frame path re-asserts. Returns 1 when a grade is compiled in and the switch moved, else 0
        // (day, no `&grade`, an identity grade, or `init()` never ran).
        const was = this.gradePass?.enabled ?? false;
        if (this.gradePass) this.gradePass.enabled = visible;
        return this.gradePass === null || !this.gradePass.active || was === visible ? 0 : 1;
      }
      case 'ao': {
        // GH-943 P1 (T7): `bloom`'s shape on the legacy path (the pass's own `enabled`, which `applyZoomFade` only ever
        // re-enables if IT held it off), and the backend's `AoControl` on the node path. Neither is re-asserted per frame, so
        // the toggle holds across the gate's zero-time repaint. 0 with no pass (`low` and `medium`, or `init()` never ran) and
        // when it was already in that state.
        const node = this.nodeBackend?.ao ?? null;
        if (this.nodeBackend) {
          if (node === null || !this.postChain()?.passNames.includes('GTAOPass')) return 0;
          const was = node.enabled;
          node.setEnabled(visible);
          return was === visible ? 0 : 1;
        }
        const ao = this.aoPass;
        const was = ao?.enabled ?? false;
        if (ao) ao.enabled = visible;
        return ao === null || was === visible ? 0 : 1;
      }
      case 'bloom': {
        // Defilade Task 4: `vignette`'s shape exactly -- the pass's own
        // `enabled`, which no per-frame path re-asserts (the chain is rebuilt
        // only by the `set*Pass` calls in `init()`/`dispose()`, and
        // `withPreBloomBuffer` restores what it found), so the toggle holds
        // across the gate's zero-time repaint. 0 with no pass (`low`, or
        // `init()` never ran) and when it was already in that state.
        // GH-943 P1 (T5): on a node backend the switch is the bloom STRENGTH uniform (a compiled graph has no skip), held by
        // `nodeBackend.bloom`; 0 with no bloom stage built and when it was already in that state, like the legacy path.
        if (this.nodeBackend) {
          const b = this.nodeBackend.bloom;
          return b.built && b.setEnabled(visible) ? 1 : 0;
        }
        const was = this.bloomPass?.enabled ?? false;
        if (this.bloomPass) this.bloomPass.enabled = visible;
        return this.bloomPass === null || was === visible ? 0 : 1;
      }
      case 'backdrop': {
        // The A/B switch: the backdrop off is today's frame -- skirt back,
        // off-map fog back to never-seen. 0 on a map with no block, and while
        // the kit is not (or never) loaded: there is nothing to switch.
        if (!this.opts.backdrop) return 0;
        this.backdropShown = visible;
        if (this.backdrop) this.backdrop.group.visible = visible;
        this.skirtMesh.visible = !this.backdrop || !visible;
        this.applyBackdropFog();
        return this.backdrop ? 1 : 0;
      }
      case 'skirt':
        // An ordinary `visible` flag: the skirt is added once in the
        // constructor and no per-frame path touches it (grep `skirtMesh` --
        // the constructor, `loadGroundTexture`, `dispose` and this line).
        return setObjectsVisible(visible, this.skirtMesh);
      case 'ground-albedo':
        // Not a visibility flag: the ground's texture term is a per-slot
        // STRENGTH, it starts at 0, and a 404 leaves it there
        // (`loadGroundTexture`'s own doc comment -- "a missing texture must
        // not cost the player a map"). Driving all five to 0 therefore
        // reproduces the real fail-soft path exactly, rather than a
        // synthetic one, so the delta this measures is the whole
        // contribution of the shipped tiles over the flat palette tone.
        // Restoring reads back the strength each slot was loaded with
        // (`GROUND_ALBEDOS[id].gain`, never a hardcoded 1), which is why the
        // previous values are stashed rather than recomputed.
        return this.setGroundAlbedoOn(visible);
      case 'crown': {
        // Crown summits back to today's terraced pad and back
        // (`terrain/crown.ts`). Not a uniform: the dome is geometry and a
        // control-map texel, so this flips the switch and flags a terrain
        // rebuild, which the gate's own zero-time repaint (`frame(1, 0)`)
        // performs -- and which drops the minimap's ground photograph, the
        // one place `relief` and `aftermath` show a crown at all (their 3D
        // frames hold none). Returns the crown tiles affected.
        const hidden = !visible;
        if (hidden === this.crownHidden) return 0;
        this.crownHidden = hidden;
        this.applyCrowns();
        this.refreshSurface();
        this.terrainDirty = true;
        let tiles = 0;
        if (this.crown) for (const c of this.crown) tiles += c;
        return tiles;
      }
      case 'crater-rims': {
        // Defilade Task 5: the rim relief's gain to 0 (today's flat
        // decal) and back. Nothing per-frame writes it.
        const u = this.decalMaterial.uniforms.uRimGain;
        const next = visible ? this.craterRimGain : 0;
        if (u.value === next) return 0;
        u.value = next;
        return 1;
      }
      case 'slope-light':
        // A uniform, the `macro` shape: the slope light's gain to 1 (the
        // identity) and back (`GroundMaterial.setSlopeLightVisible`). Its
        // only writers are `groundUniforms()` and that method.
        return this.groundMat.setSlopeLightVisible(visible);
      case 'height-contours':
        // The same shape: the contour and tint amplitudes to 0 and back
        // (`GroundMaterial.setHeightContoursVisible`).
        return this.groundMat.setHeightContoursVisible(visible);
      case 'height-blend':
        // GH-1226 S4: the record's `amp` to 0 and back; 0 (and no record created) on a legacy boot.
        return setHeightBlendVisible(this.groundMat, visible);
      case 'macro':
        // A uniform, like `ground-albedo` above: the macro field's amplitude
        // to 0 and back (`GroundMaterial.setMacroVisible`), 1 when it changed
        // and 0 when it was already there. Nothing per-frame writes
        // `uMacroAmp` -- its only writers are `groundUniforms()` and that
        // method -- so the plain write holds across the gate's repaint.
        return this.groundMat.setMacroVisible(visible);
      case 'wet':
        // GH-871 P4 T4: the puddle and marsh water amplitude (`uWetAmp`) to 0
        // and back (`GroundMaterial.setWetVisible`, the `macro` stash). Nothing
        // per-frame writes it. The wet TONES stay by design. 0 on a dry map.
        return this.groundMat.setWetVisible(visible);
      case 'marsh':
        // The marsh water weight (`uMarshAmp`, control C's R channel) to 0 and
        // back (`GroundMaterial.setMarshVisible`). Puddles stay.
        return this.groundMat.setMarshVisible(visible);
      case 'ripples': {
        // `uRippleAmp` to 0 and back -- but it IS written every frame
        // (`writeRippleUniforms`: the preset and reduced motion may zero it),
        // so a plain write would be undone by the very repaint the gate takes
        // its second photograph on. The FLAG is what that write consults.
        const hidden = !visible;
        if (!this.groundMat.wet || hidden === this.ripplesDebugHidden) return 0;
        this.ripplesDebugHidden = hidden;
        this.writeRippleAmp();
        return 1;
      }
      case 'rain': {
        // The falling rain's mesh: a FLAG the per-frame write consults
        // (`writeRainVisibility`), the `ripples` standard -- `frame()`
        // re-derives `visible` every frame, so a bare write would hold only
        // until the gate's repaint. 1 when it changed, 0 when it was already
        // there or the map does not rain.
        const hidden = !visible;
        if (this.opts.weather !== 'rain' || hidden === this.rainDebugHidden) return 0;
        this.rainDebugHidden = hidden;
        this.writeRainVisibility();
        return 1;
      }
      case 'roads':
        // `uRoadOn` to 0 and back (`GroundMaterial.setRoadsVisible`), 1 when
        // it changed and 0 when it was already there. The same shape as
        // `macro` and for the same reason: its only writers are
        // `groundUniforms()` and that method, so nothing in `frame()`
        // re-asserts it. What it removes -- the whole road, grain and ruts
        // included -- is that method's own doc comment.
        return this.groundMat.setRoadsVisible(visible);
      case 'overlays': {
        // Unlike `units`, a plain `setObjectsVisible` is correct for the
        // three batches -- `debug-layers.ts`'s own doc comment for
        // `overlays` has the check that makes that safe rather than
        // assumed: `OverlayBatch`/`NumeralBatch`/`ChevronBatch.endFrame()`
        // never touch `.visible`, only `setDrawRange` and the buffer
        // `needsUpdate` flags, so nothing in the per-frame rebuild
        // re-asserts it the way fog visibility re-asserts a mesh unit's
        // `root.visible` every frame.
        // The selection ring's GROUP, not its mesh: see `selectionRing`.
        const batchCount = setObjectsVisible(visible, ...this.overlayLayerObjects());
        // The occlusion silhouette (band 6, `units/silhouette.ts`) is a
        // SEPARATE subsystem folded into this same name -- see
        // `debug-layers.ts`'s own comment for why a key-art tool asking to
        // hide "the overlays" should not need to know that. Three shared
        // `MeshBasicMaterial`s, one per side, cover every MESH unit's
        // silhouette regardless of which entity it belongs to -- a material
        // is not a scene object, so `setObjectsVisible` cannot reach it, and
        // `Material.visible` is the real three.js switch for "do not
        // rasterise anything using this material" with no per-entity
        // traversal required. The billboard path is not covered (see the
        // same comment).
        // The smoke outline's two materials are part of "the overlays" too. GH-943 P3 (T5): written through
        // `writeSilhouetteVisibility`, which also honours the `outline` layer.
        this.smokeOutlinesHidden = !visible;
        this.writeSilhouetteVisibility();
        return batchCount + this.silhouetteMeshMaterials.length;
      }
      case 'outline':
        // GH-943 P3 (T5): the team and smoke silhouettes alone. `Material.visible`, which nothing per-frame re-asserts, shown only while
        // `overlays` is shown too. Returns how many materials it wrote.
        this.outlineDebugHidden = !visible;
        return this.writeSilhouetteVisibility();
      case 'fog':
        // C2 (shell-upgrade Phase 0 final fix wave): this used to be
        // `Pass.enabled`, exactly `vignette`'s shape -- but skipping the
        // whole pass to remove the fog-of-war boundary also skipped
        // `FOG_OFFMAP_FADE_TILES`, the off-map fade the SAME pass carries,
        // and the retired Phase 0 plate capture shipped a pale, unshrouded
        // wedge beyond the map edge as a result. The pass now stays enabled
        // always; hiding this layer instead drives `uRevealAll` on the
        // pass's own uniforms (`fog-pass.ts`), which forces every ON-map
        // sample to read as fully seen while leaving the off-map fade's
        // maths untouched -- see that file's own comment on the uniform.
        // Nothing in `frame()` re-asserts a uniform value any more than it
        // reasserted `enabled`, so the plain toggle still holds across the
        // gate's repaint. Returns 1 when it actually changed something,
        // which is what makes a missing pass (`init()` never ran) read as 0
        // objects rather than as a silent pass.
        {
          const was = (this.fogPass?.uniforms.uRevealAll.value ?? 0) === 1;
          const reveal = !visible;
          if (this.fogPass) this.fogPass.uniforms.uRevealAll.value = reveal ? 1 : 0;
          return this.fogPass === null || was === reveal ? 0 : 1;
        }
      case 'haze': {
        // Ground plan 2, Task 9: `uHazeAmp` to 0 and back, `wind`'s shape --
        // 1 when it changed, 0 when it was already there, and 0 with no pass
        // (`init()` never ran), the `fog` layer's reading. It leaves
        // `uRevealAll` alone, and `fog` leaves this alone (R-14): each layer
        // is its own witness. `frame()` writes the pass's camera and focus
        // every frame, never this, so the gate's repaint does not undo it.
        if (this.fogPass === null) return 0;
        const amp = this.fogPass.uniforms.uHazeAmp;
        const next = visible ? 1 : 0;
        const changed = amp.value === next ? 0 : 1;
        amp.value = next;
        return changed;
      }
      case 'decals':
        // Both decal pools under one name (D5, R-17 -- it replaced `scorch`
        // when the scorch folded into the persistent pool beside crater, oil
        // and rubble, and the tracks into the fading one). An ordinary
        // `visible` flag on each pool's one mesh, `skirt`'s shape: both
        // meshes are added once in the constructor and nothing per-frame
        // writes their visibility -- the fading pool ages a mark by alpha,
        // not by `visible` -- so there is no `step()` to undo this the way
        // `flashLights.step` would undo the layer below. Returns 2, and a
        // count of 1 means a pool dropped out of the layer.
        return setObjectsVisible(visible, this.decalsPersistent.mesh, this.decalsFading.mesh);
      case 'ground-wear':
        // GH-2056: the `wear` stamps alone, a kind rewrite inside the persistent pool (`DecalPool.setKindHidden`),
        // so a hidden layer is the wear-free render and nothing per frame re-asserts it. Returns the stamps switched.
        return this.decalsPersistent.setKindHidden('wear', !visible);
      case 'blast-light':
        // The second layer that CANNOT be a plain write, `units`' shape and
        // for the identical reason: `flashLights.step` rewrites every pooled
        // light's `intensity` on EVERY frame -- that IS its decay curve --
        // so a one-shot zeroing would be undone by the very repaint the gate
        // takes its second photograph on. The flag is what `frame()`
        // consults after stepping, which is the only point at which the
        // pool's values are final for the frame.
        this.flashLightsDebugHidden = !visible;
        if (this.flashLightsDebugHidden) this.zeroFlashLights();
        return this.flashLights.lights.length;
      case 'smoke-outline': {
        // A flag `stepSmokeOutlines` reads every frame (it also puts the
        // meshes back when the flag is off). Returns the swapped count.
        this.smokeOutlineOn = visible;
        this.stepSmokeOutlines();
        return this.smokeOutlined.size;
      }
      case 'kit': {
        // GH-238: every vehicle template geometry that carries merged kit
        // (`rlKitBaseCount`) draws its host alone while hidden, everything
        // when shown; a geometry with no kit is untouched. A draw range on a
        // TEMPLATE geometry, which every clone shares and nothing per-frame
        // writes (grepped: `setDrawRange` in this backend is the batches',
        // the selection ring's and the missile body's, each on its own
        // geometry), so the plain write holds across the gate's repaint.
        // The flag covers a template that lands later. Returns how many
        // kitted geometries it set -- 0 on a field with no kit bought, which
        // is the honest reading for a check to fail on.
        this.kitDebugHidden = !visible;
        let n = 0;
        for (const template of this.vehicleMeshTemplates.values()) {
          n += setKitDrawRange(template.geometries, !visible);
        }
        return n;
      }
      case 'running-gear': {
        // GH-177: a FLAG the per-frame uniform write reads -- see
        // `runningGearDebugHidden`. Returns how many live vehicles are bound
        // (have moved and so draw through a running-gear material): 0 on a
        // parked field, which is the honest reading for a check to fail on.
        this.runningGearDebugHidden = !visible;
        let n = 0;
        for (const [id, entity] of this.vehicleMeshEntities) {
          // Bound (the clone path), or a moving hull drawn through the gear state table (GH-2099 follow-up). A hull the fog hides
          // draws nothing either way (GH-2182: it used to be counted).
          if (!entity.root.visible) continue;
          if (runningGearBinding(entity) || (this.vehicleInstances.isEnabled && this.runningGear.moved[id] === 1)) n++;
        }
        return n;
      }
      case 'smoke-screen':
        // GH-705 smoke uplift: a FLAG on `SmokeMesh`, which `update` never
        // overrides (it does not write `visible`). Returns 1, the mesh.
        return this.smokeMesh.setDebugHidden(!visible);
      case 'soft-depth': {
        // GH-1400: soft particles off and back on, on the legacy consumers (see `debug-layers.ts`).
        const snap = this.softDepth;
        if (!(snap instanceof SoftDepthSnapshot)) return 0;
        const source = visible ? snap : null;
        this.flipbook.setSoftDepth(source);
        this.particleInstancerBelow.setSoftDepth(source);
        return 2;
      }
      case 'flipbook':
        // Defilade T4: a FLAG, `missiles`' shape -- the flipbook's live
        // window rewrites both meshes' `visible` on every `step` and spawn,
        // so a plain write would be undone by the gate's own repaint.
        // Returns 2, the meshes it hides.
        return this.flipbook.setDebugHidden(!visible);
      case 'debris':
        // GH-1197 P2: a FLAG the pool's own `visible` derivation consults (its live window rewrites the three
        // meshes on every step and spawn). Returns the meshes it hides: 3, or 0 on a preset with no pool.
        return this.debris?.setDebugHidden(!visible) ?? 0;
      case 'missiles':
        // P-5: a FLAG, `blast-light`'s shape -- `MissileFx.step` rewrites all
        // three meshes' `visible` every frame (`count > 0 && !debugHidden`),
        // so a plain write would be undone by the gate's own repaint.
        // Returns 3, the meshes it hides.
        return this.missileFx.setDebugHidden(!visible);
      case 'tunnel-xray':
        // GH-471: a FLAG, `missiles`' shape -- `TunnelXray.update` rewrites
        // the figures' and the beam's `visible` every frame. Returns 4.
        return this.tunnelXray.setDebugHidden(!visible);
      case 'supply-route':
        // S-F F2 C3: the GROUP, never the mesh: `sync` adds and removes the
        // mesh, and nothing per-frame writes the group's own `visible`.
        // Returns 1.
        return setObjectsVisible(visible, this.supplyRoute.group);
      case 'support-air':
        // GH-748: a FLAG, `missiles`' shape -- `SupportAircraftManager.update`
        // writes the group's `visible` every frame. Returns 1, the group.
        return this.supportAircraft.setDebugHidden(!visible);
      case 'support-blast':
        // GH-748: a FLAG, `blast-light`'s shape for the support impacts' own
        // (tagged) lights, zeroed again after every `flashLights.step`, plus
        // the blast-ring pool (every landing's ring since GH-1197), which `step` re-asserts the same way.
        // Returns how many lights and rings it holds now: 0 with no impact
        // live, the honest reading for a check to fail on.
        this.supportBlastDebugHidden = !visible;
        this.blastRings.setDebugHidden(!visible);
        if (this.supportBlastDebugHidden) this.flashLights.zeroTagged(SUPPORT_BLAST_TAG);
        return this.flashLights.countTagged(SUPPORT_BLAST_TAG) + this.blastRings.liveCount;
      case 'garrison-banner':
        // A FLAG, `missiles`' shape: `GarrisonBannerBatch.update` writes the
        // mesh's `visible` every frame. Returns 1, the one mesh.
        return this.garrisonBanners.setDebugHidden(!visible);
      // GH-705 Task 6: a material-field write nothing per-frame re-asserts.
      case 'unit-surface':
        return setUnitSurfacePass(visible);
      // GH-1361: the sun-glint lobe. A flag `stepSunGlint` consults every frame; the write here is so a caller that never repaints
      // sees it. Returns how many glint clones exist (a layer that reached none is dead).
      case 'glint':
        setSunGlintPass(visible);
        return sunGlintCloneCount();
      // L3 (GH-943): the team mark's shared strength to 0 and back: a uniform write nothing per-frame re-asserts.
      case 'team-mask':
        return setTeamMaskPass(visible);
      // GH-1096 S1: the insignia's OWN shared strength to 0 and back (not the team mark's): a uniform write nothing per-frame
      // re-asserts. Returns how many insignia variants exist.
      case 'insignia':
        return setInsigniaPass(visible);
      // L1 (GH-943): envMap on/off across the registered materials. 0 with the flag off.
      case 'environment':
        return this.environment?.setEnabled(visible) ?? 0;
      case 'wounded-read':
        // GH-707: a FLAG for the ring (the overlay pass consults it every frame) plus a material-field
        // write for the albedo floor. Returns how many lifted materials it wrote.
        this.woundedReadHidden = !visible;
        return setWoundedLift(visible);
      case 'swarm': {
        // A FLAG (`swarmDebugHidden`): `updateSwarms` rewrites the batch's count and visibility on
        // every frame. Set first, then the meshes go dark on the same repaint; a caller that never
        // repaints still sees it.
        this.swarmDebugHidden = !visible;
        let n = 0;
        for (const batch of this.swarmBatches.values()) {
          if (!visible) {
            batch.bodies.visible = false;
            batch.rotors.visible = false;
          }
          n += 2;
        }
        return n;
      }
      case 'beam':
        // A FLAG on the batch (`BeamBatch.setDebugHidden`): `finish` re-derives the mesh's `visible`
        // from its beam count every frame, so a bare write would hold only until the next repaint.
        // Hides the ribbons and glows, NOT the shimmer (`beam-shimmer`) and not the emitters.
        this.beamBatch.setDebugHidden(!visible);
        return 1;
      case 'beam-shimmer': {
        // `haze`'s shape: the pass's amplitude uniform to 0 and back, which `frame()` never writes
        // (it writes the sites, the aspect and the clock, not this). 1 when it changed, 0 when it was
        // already there or there is no pass.
        if (this.fogPass === null) return 0;
        const amp = this.fogPass.uniforms.uShimmerAmp;
        const next = visible ? 1 : 0;
        const changed = amp.value === next ? 0 : 1;
        amp.value = next;
        return changed;
      }
      case 'trail':
      case 'wreck-soot':
      case 'particles':
      case 'tracers':
      case 'muzzle-burst':
      case 'smoke-plume':
      case 'collapse-shroud': {
        // GH-943 P3 (T2). A FLAG `writeFxLayerVisibility` reads every frame; the write below is only so a caller that never repaints sees it.
        if (visible) this.fxLayerHidden.delete(name);
        else this.fxLayerHidden.add(name);
        return this.writeFxLayerVisibility(name);
      }
      case 'swarm-wrecks': {
        this.swarmWrecksDebugHidden = !visible;
        let n = 0;
        for (const batch of this.swarmBatches.values()) {
          batch.setWrecksDebugHidden(!visible);
          n += batch.wrecks ? 1 : 0;
        }
        return n;
      }
      default:
        // A name `DEBUG_LAYERS` lists and this switch does not handle. The
        // compiler already refuses it (`name` is `never` here), but a build
        // that skips the typecheck -- vite's dev server is one -- would
        // otherwise return `undefined`, toggle nothing and read as a layer
        // that draws nothing. Throwing makes it a capture failure instead.
        throw new Error(unknownDebugLayerMessage(name));
    }
  }

  /** What an FX debug layer hides (GH-943 P3 T2). Resolved on every call: the managers' meshes exist only once their GLB has loaded, and a
   *  vehicle's `WRECK_` twins only once it is spawned. */
  private fxLayerObjects(name: FxFlagLayer): THREE.Object3D[] {
    switch (name) {
      case 'trail':
        return [this.trailMesh.mesh];
      case 'particles':
        return [
          this.particleInstancerBelow.mesh,
          this.particleInstancerAbove.mesh,
          this.particleInstancerBelowAdditive.mesh,
          this.particleInstancerAboveAdditive.mesh,
        ];
      case 'tracers':
        return [this.tracerBatch.mesh];
      case 'muzzle-burst':
        return [...this.muzzleFlashes.zoneMeshes, ...this.explosionBursts.zoneMeshes, ...this.collapseFlashBursts.zoneMeshes];
      case 'smoke-plume':
        return [...this.smokePlumes.zoneMeshes];
      case 'collapse-shroud':
        return [this.collapseShrouds.mesh];
      case 'wreck-soot': {
        const out: THREE.Object3D[] = [];
        const take = (o: THREE.Object3D): void => {
          if ((o.userData as { rl_wreck?: unknown }).rl_wreck === true) out.push(o);
        };
        // The live entity's own twins, and the wrecks left standing after a death (`meshWrecks`: a vehicle's wreck is handed to a root
        // of its own once the death clip ends, which is the wreck a player sees).
        for (const entity of this.vehicleMeshEntities.values()) entity.root.traverse(take);
        for (const w of this.meshWrecks) w.root.traverse(take);
        return out;
      }
    }
  }

  /**
   * Writes the FX debug layers' visibility (GH-943 P3 T2): `name`, or every one when absent. Called by `setDebugLayerVisible` and, for
   * every layer, once per `frame()` just before the draw, so the managers' own per-frame writes cannot undo a hide. A layer that has never
   * been hidden costs a set lookup. Returns the number of objects it wrote.
   */
  private writeFxLayerVisibility(only?: FxFlagLayer): number {
    let n = 0;
    for (const name of only === undefined ? FX_FLAG_LAYERS : [only]) {
      const hidden = this.fxLayerHidden.has(name);
      const saved = this.fxLayerSaved.get(name);
      if (!hidden && saved === undefined) continue;
      if (hidden) {
        // First touch records the object's own `visible` (a living vehicle's `WRECK_` twin is hidden for its own reasons); a show puts
        // back exactly that and nothing else.
        const keep = saved ?? new Map<THREE.Object3D, boolean>();
        for (const o of this.fxLayerObjects(name)) {
          if (!keep.has(o)) keep.set(o, o.visible);
          o.visible = false;
          n++;
        }
        this.fxLayerSaved.set(name, keep);
      } else if (saved !== undefined) {
        for (const [o, was] of saved) {
          o.visible = was;
          n++;
        }
        this.fxLayerSaved.delete(name);
      }
    }
    return n;
  }

  /** Drives every pooled blast/muzzle light to zero intensity -- the
   *  `blast-light` debug layer's whole effect, applied both at the moment
   *  the layer is hidden (so a caller that never repaints still sees it) and
   *  again in `frame()` after `flashLights.step` has rewritten them. See
   *  `flashLightsDebugHidden`' own field doc comment. */
  private zeroFlashLights(): void {
    for (const light of this.flashLights.lights) light.intensity = 0;
  }

  /** Backs `setDebugLayerVisible('ground-albedo', ...)`: the five slot
   *  strengths and the road's grain gain to 0 and back, idempotently, and
   *  nothing else -- see `GroundMaterial.setAlbedoVisible` for why the macro
   *  is NOT part of it. */
  private setGroundAlbedoOn(on: boolean): number {
    return this.groundMat.setAlbedoVisible(on);
  }

  /**
   * A top-down photograph of this map's ground, for the minimap
   * (`../api.ts`'s `captureGroundAlbedo`, spec section 6, plan R-6).
   *
   * Memoised per map and per requested size: the ground does not change over
   * a mission except when it is rebuilt or re-textured, and
   * `invalidateGroundPhoto` drops the memo when either happens. Asking again
   * is answered from the field rather than from the GPU.
   *
   * **The memo is also the seam's freshness signal, and that is why the
   * return is IDENTITY-STABLE.** The app asks on each of its own redraws and
   * re-blits only when the object it gets back is not the one it already
   * has, so two asks with nothing in between must be the same `ImageData`
   * and an ask after an invalidation must not be. That is what makes a
   * per-redraw ask cost one reference compare instead of a readback, and it
   * is what closes the race against `loadGroundTexture`'s six
   * fire-and-forget loads without the renderer knowing the HUD exists.
   *
   * **It builds the terrain if the terrain is not built yet, through the
   * SAME gate `frame()` uses.** `rebuildTerrain` is lazy -- nothing exists
   * until the first `frame()` -- and `main.ts` mounts the minimap
   * (`bootBattlefield`, right after the deploy gate) some 1500 lines BEFORE
   * its first `renderer.frame(1, lastFrameMs)` call, GH-141's
   * one-real-frame-before-the-loop. A capture that merely read
   * `this.terrainMesh` would therefore answer null at exactly the one moment
   * the app asks, the minimap would keep its painted terrain for the whole
   * mission, and nothing would look broken. Building here rather than
   * duplicating a builder is what makes the photograph and the frame the
   * same ground by construction.
   *
   * Returns null rather than throwing on anything it cannot do: a HUD
   * decoration must not be able to take the battlefield down.
   */
  captureGroundAlbedo(sizePx: number): ImageData | null {
    // First, above the terrain build too: after `dispose()` the context is
    // lost, and a render into a fresh target on a lost context throws inside
    // shader compilation (measured, `context-release.ts`) -- caught below,
    // but as a console warning on every minimap redraw that outlived its
    // battlefield. There is no ground to photograph any more; say so.
    if (this.disposed) return null;
    if (!Number.isFinite(sizePx) || sizePx < 1) return null;
    const size = Math.floor(sizePx);
    this.settleTerrainForPhoto();
    if (this.nodeBackend !== null) {
      // GH-943 P1 (T8): the node photograph is ASYNC. The memo answers once it has landed; until then this starts it (once per
      // generation and size) and answers null, so the minimap keeps its painted terrain and picks the photograph up on a later
      // redraw -- by IDENTITY, exactly as the legacy path's invalidation reaches it.
      const have = this.nodePhoto.get(size);
      if (have !== null) return have;
      if (this.terrainMesh !== null) void this.nodePhoto.request(size, () => this.photographGroundNode(size));
      return null;
    }
    if (this.groundPhoto !== null && this.groundPhotoPx === size) return this.groundPhoto;
    if (this.terrainMesh === null) return null;
    this.groundPhoto = this.photographGround(size);
    this.groundPhotoPx = this.groundPhoto === null ? 0 : size;
    return this.groundPhoto;
  }

  /**
   * The dirty gate comes BEFORE the memo and that order is load-bearing, not tidiness. `frame()` drops the memo when it rebuilds,
   * but `setDecor`/`setElevation` only mark the terrain dirty -- so between one of those and the next frame the memo describes
   * ground that is already superseded, and consulting it first would hand out a photograph of a map that no longer exists. The
   * size guard stays above it: a caller asking for no pixels must not trigger a terrain build. The same gate `frame()` uses, not a
   * second builder.
   */
  private settleTerrainForPhoto(): void {
    if (this.terrainDirty) {
      this.rebuildTerrain();
      this.terrainDirty = false;
      this.invalidateGroundPhoto();
      // The rebuild may have cut a chunk between two frames: the next frame's budget is spent (`terrainChunkSpent`).
      this.terrainChunkSpent = true;
    }
  }

  /**
   * One waiting terrain chunk, ground and scatter together; see `rebuildTerrain`. Called once a frame with no rebuild. A chunk cut
   * here is a new mesh carrying the LEGACY ground material, exactly as one cut in `rebuildTerrain` is, so on a node boot it is queued
   * for adoption (`flushNodeAdoption`, at the top of this frame's render): without it chunks 2 to N of a straddled collapse would
   * draw the stock material until the next rebuild. A no-op on a legacy boot (`queueNodeAdoption` says so itself). The minimap's
   * photograph does NOT drain the queue: it shows what the scene draws, and a cut invalidates it, so the next capture shows the cut.
   */
  private advanceTerrainChunks(): void {
    const cut = (this.groundLayer?.advance(1) ?? 0) + (this.scatterLayer?.advance(1) ?? 0);
    if (cut === 0) return;
    this.invalidateGroundPhoto();
    if (this.terrainMesh !== null) this.queueNodeAdoption(this.terrainMesh);
  }

  /**
   * `Renderer.captureGroundAlbedoAsync` (GH-943 P1 T8): the photograph, awaited. Legacy answers from the synchronous path; node
   * waits for the async one (one native frame after the map-wide shadow fit, a direct render into its own target, an async
   * readback). Resolves null on anything it cannot do, and when `invalidateGroundPhoto` ran while it flew (the ground it would
   * have shown has since changed -- ask again).
   */
  async captureGroundAlbedoAsync(sizePx: number): Promise<ImageData | null> {
    if (this.nodeBackend === null) return this.captureGroundAlbedo(sizePx);
    if (this.disposed || !Number.isFinite(sizePx) || sizePx < 1) return null;
    const size = Math.floor(sizePx);
    this.settleTerrainForPhoto();
    if (this.terrainMesh === null) return null;
    return this.nodePhoto.request(size, () => this.photographGroundNode(size));
  }

  /** `Renderer.groundPhotoSettled` (`api.ts`): resolves when no ground photograph is in flight. The capture protocol awaits it before the minimap's fresh redraw. */
  groundPhotoSettled(): Promise<void> {
    return this.nodePhoto.settled();
  }

  /**
   * L2 (GH-943): installs a colour grade at `strength` (1 = as authored, 0 = identity), or removes it
   * (`null`). A grade whose resolved values are an identity builds nothing. Returns whether a lookup is
   * compiled into the output pass. Public for the mock instrument (`tools/src/perf/look-l2-captures.ts`)
   * and `grade-identity.test.ts`; the app sets a grade through `RendererOptions.grade`. Presentation only.
   */
  setGrade(json: GradeJson | null, strength = 1, options?: GradeApplyOptionsLike): boolean {
    if (this.gradePass === null) return false;
    if (!this.gradeAllowed) return this.gradePass.apply(null);
    return this.gradePass.apply(json === null ? null : resolveGrade(json, strength, (key) => this.overlayColor(key)), options);
  }

  /** L2 (GH-943): whether a grade lookup is compiled into the output pass. */
  get gradeActive(): boolean {
    return this.gradePass?.active ?? false;
  }

  /**
   * DEBUG ONLY, three-only and deliberately not on `Renderer` (`../api.ts`):
   * the bloom census's read (`tools/src/perf/bloom-census.ts`). Renders the
   * chain up to the bloom slot -- RenderPass, fog, AO -- into the composer's
   * own HalfFloat buffer (`PostChain.withPreBloomBuffer`), reads it back
   * through `readRenderTargetPixels` (never the canvas:
   * `preserveDrawingBuffer` stays off), and returns the luminance census of
   * every `stride`-th pixel: exactly the scene-referred values the bloom's
   * high-pass thresholds. Built whether or not this preset has a bloom pass,
   * so `low` can be censused too. Nothing per-frame calls it.
   */
  debugPreBloomLuminance(stride = 5): (LuminanceCensus & { width: number; height: number }) | null {
    if (this.disposed || this.post === null) return null;
    return this.post.withPreBloomBuffer((target) => {
      const data = new Uint16Array(target.width * target.height * 4);
      this.renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, data);
      return { ...luminanceCensus(data, stride), width: target.width, height: target.height };
    });
  }

  /**
   * DEBUG ONLY, three-only, node backends only (GH-943 P1 T5): `debugPreBloomLuminance`'s async twin. The node chain has no
   * composer buffer to borrow, so the bloom stage draws its own INPUT node (the fog/AO output the high-pass thresholds) into a
   * HalfFloat target and reads it back asynchronously (`bloom.node.ts`'s `readPreBloom`; WebGPU pads rows to 256 bytes, which
   * `tightHalfRgba` strips). Same census, same stride. `null` on the legacy path (use `debugPreBloomLuminance`) or with no bloom
   * stage built (a `low` preset).
   */
  async debugPreBloomLuminanceAsync(stride = 5): Promise<(LuminanceCensus & { width: number; height: number }) | null> {
    if (this.disposed || this.nodeBackend === null) return null;
    const read = await this.nodeBackend.bloom.readPreBloom();
    if (read === null || this.disposed) return null;
    return { ...luminanceCensus(read.data, stride), width: read.width, height: read.height };
  }

  /**
   * `Renderer.captureView` (GH-464): the player's view for a feedback note's
   * picture. The composer renders once more, short of the screen, and one
   * copy pass resolves its HalfFloat output into an 8-bit target at most
   * `maxWidth` wide, which is what is read -- see `./capture-view.ts`, which
   * owns the order and is tested with a fake composer. Nothing is hidden for
   * it: the picture is what the player is looking at, minus the DOM.
   */
  photographDustCoverage(opts: { fire?: boolean; threshold?: number } = {}): DustCoverage | null {
    if (this.disposed || this.glRenderer === null) return null;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(1, Math.round(size.x));
    const h = Math.max(1, Math.round(size.y));
    const meshes = opts.fire === true ? [this.flipbook.mesh, this.flipbook.fireMesh] : [this.flipbook.mesh];
    const camera = this.threeCamera();
    // An 8-bit target is enough: the line is alpha 0.3, and the byte's step is 0.004.
    const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType });
    const wasTarget = this.renderer.getRenderTarget();
    const wasClear = this.renderer.getClearColor(new THREE.Color());
    const wasClearAlpha = this.renderer.getClearAlpha();
    const cameraMask = camera.layers.mask;
    const meshMasks = meshes.map((m) => m.layers.mask);
    try {
      // ONLY these meshes draw: they move to a layer the camera is switched to, and everything else stays on layer 0. Nothing is
      // reparented, hidden or re-ordered, so the flipbook draws exactly as in the frame (its own soft-depth fade included).
      this.holdBuildingMeshesOut();
      camera.layers.set(DUST_PHOTO_LAYER);
      for (const m of meshes) m.layers.set(DUST_PHOTO_LAYER);
      this.renderer.setRenderTarget(target);
      // Alpha 1: the FX materials write transmittance (dstA x (1 - srcA)) over a cleared target, so what remains is the share still visible.
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.clear();
      this.renderer.render(this.scene, camera);
      const pixels = new Uint8Array(w * h * 4);
      this.renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
      return readDustCoverage(pixels, w, h, opts.threshold ?? DUST_ALPHA_THRESHOLD);
    } catch (err) {
      console.warn('[lions] dust coverage photograph failed:', err);
      return null;
    } finally {
      camera.layers.mask = cameraMask;
      meshes.forEach((m, i) => (m.layers.mask = meshMasks[i] ?? 1));
      this.renderer.setRenderTarget(wasTarget);
      this.renderer.setClearColor(wasClear, wasClearAlpha);
      target.dispose();
    }
  }

  captureView(maxWidth: number): ImageData | null {
    if (this.disposed || this.post === null || this.glRenderer === null) return null;
    const copy = new ShaderPass(CopyShader);
    try {
      const px = captureComposerView(
        {
          gl: this.renderer,
          composer: this.post.composer,
          makeTarget: (w, h) => new THREE.WebGLRenderTarget(w, h),
          // `ShaderPass` reads only `.texture` off its read buffer.
          copy: (into, from) => copy.render(this.renderer, into, { texture: from } as THREE.WebGLRenderTarget, 0, false),
        },
        maxWidth
      );
      return px === null ? null : new ImageData(new Uint8ClampedArray(px.data.buffer), px.width, px.height);
    } finally {
      copy.dispose();
    }
  }

  /**
   * `Renderer.captureViewAsync` (GH-943 P1 T8): `captureView`, awaited. Legacy answers from the synchronous path. Node draws the
   * pipeline's final node into an 8-bit target and reads it back async (`./capture-view.node.ts`); rows BOTTOM-UP either way.
   */
  async captureViewAsync(maxWidth: number): Promise<ImageData | null> {
    const backend = this.nodeBackend;
    if (backend === null) return this.captureView(maxWidth);
    if (this.disposed || !Number.isFinite(maxWidth) || maxWidth < 1) return null;
    try {
      const px = await backend.captureView(maxWidth);
      if (px === null || this.disposed) return null;
      return new ImageData(new Uint8ClampedArray(px.data.buffer), px.width, px.height);
    } catch (err) {
      console.warn('[lions] view capture failed; the note goes without a picture:', err);
      return null;
    }
  }

  /**
   * `captureGroundAlbedo`'s GL half: one orthographic render of the world
   * from straight above, read back as bytes.
   *
   * Five things here were decided rather than inherited.
   *
   * **The frustum is exactly the map's tile extent**, `[0, w] x [0, h]`,
   * centred on the map -- so the result lands on `minimapProjection`'s own
   * linear tile-to-pixel mapping with no second convention to keep in step.
   * A non-square map comes back stretched to fill the square and the
   * minimap's own blit un-stretches it; see `api.ts` for why letterboxing
   * here as well would apply it twice.
   *
   * **`up` is -Z, not the default +Y.** Looking straight down, the default
   * up vector is parallel to the view direction and `lookAt` degenerates.
   * -Z puts world +X across the image and world +Z down it, which is tile
   * (0,0) at the top-left -- the minimap's own convention, and the camera
   * basis is the whole of why the flip below is a row reversal and nothing
   * more.
   *
   * **`units` and `overlays` are hidden for this one render and restored
   * after** -- through `setDebugLayerVisible`, the seam that already names
   * them, rather than a second list of scene objects that could drift from
   * it. The minimap draws its own dots and diamonds from `sim.state` under
   * its own fog rule, so a unit baked into the ground would be a second,
   * permanent, unfogged copy of the roster. `units` MUST go through that
   * seam and not a bare `visible` write: the per-frame path re-asserts fog
   * visibility on every mesh entity (`debug-layers.ts`). Both are restored
   * to what they WERE rather than to `true`, so a debug harness that hid one
   * on purpose does not get it back from a minimap capture.
   *
   * **Decor and buildings deliberately stay** -- the boulder field and the
   * town are ground the player plans around, and the painted terrain drew
   * both. The buildings have to be STOOD UP first, which is what the
   * `updateBuildingMeshes()` call in the body is for: `frame()` makes it
   * AFTER this capture runs at boot, and `composeTerrain` skips the palette
   * box for any structure whose art has loaded, so without it a photographed
   * town is its `underBuilding` pads and nothing else.
   *
   * **A render target, not the canvas.** `preserveDrawingBuffer` stays off
   * (CLAUDE.md) and the drawing buffer reads back black; a
   * `WebGLRenderTarget` is a different buffer and is always readable. It
   * also means this never disturbs what is on screen: the target is bound
   * and unbound inside this call, and the next `frame()` reconfigures the
   * view camera from scratch anyway.
   *
   * **Two targets and an `OutputPass`, not one target read raw.** three.js
   * applies `outputColorSpace` and tone mapping only when rendering to the
   * DEFAULT framebuffer -- rendering into a render target is forced to the
   * linear working space with tone mapping off (`WebGLPrograms.getParameters`,
   * three 0.170). Reading that back as bytes and handing it to a 2D canvas
   * would present linear values as if they were sRGB, which is not a subtle
   * shift: it is the same ground several stops darker and flatter. So the
   * scene renders into a HalfFloat target exactly as `post-chain.ts` does,
   * and three's own `OutputPass` -- the same class the live chain uses, not
   * a reimplementation of ACES -- resolves it into the byte target this
   * reads. What is NOT reproduced is the rest of the chain: no fog-of-war
   * pass (the minimap's terrain is deliberately unfogged, and at map load
   * every tile is unseen, so the honest picture would be a black square), no
   * GTAO, no vignette, no SMAA.
   */
  private photographGround(size: number): ImageData | null {
    // GH-943 P0: the ground photograph is a WebGLRenderer render target. A node boot keeps the minimap's painted terrain until
    // P1 ports it ASYNC on the SAME renderer (never a second renderer over this scene graph).
    if (this.glRenderer === null) return null;
    const w = this.sim.width;
    const h = this.sim.height;
    if (w < 1 || h < 1) return null;

    const camera = this.groundPhotoCamera(w, h);

    // HalfFloat for the scene pass, exactly as `post-chain.ts`'s own target
    // is and for the same reason: the scene renders linear and unclamped, so
    // an 8-bit intermediate would crush the highlights before tone mapping
    // ever saw them. The second target is bytes, because that is what comes
    // back.
    const linear = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType });
    const encoded = new THREE.WebGLRenderTarget(size, size);
    const output = new OutputPass();
    const wasTarget = this.renderer.getRenderTarget();
    let restoreLayers: () => void = () => undefined;
    try {
      // The buildings, before the photograph and not after it. `frame()`
      // stands a loaded building mesh up in `updateBuildingMeshes`, which
      // runs AFTER this capture does at boot -- and `composeTerrain` skips
      // the palette box for any structure whose art has loaded
      // (`hasArt`). So without this call a photographed town is its
      // `underBuilding` pads and nothing else: no buildings, and no
      // building shadows on the ground beside them. Idempotent for a living
      // structure (it only instantiates a clone it does not already have),
      // so `frame()`'s own call a moment later finds the work done. A type
      // whose GLB has not arrived yet keeps the palette box `composeTerrain`
      // already gave it, exactly as it does on the field.
      //
      // `updateStructures` is deliberately NOT called beside it: a
      // structure billboard is a static quad built to face the DIMETRIC
      // camera (`units/structures.ts`), so from straight above it is
      // edge-on. On the mesh path -- the default, and every shipped
      // building type has a GLB -- that path is forced to an empty
      // placement list anyway.
      this.updateBuildingMeshes();
      this.holdBuildingMeshesOut();
      try {
        restoreLayers = this.hideForGroundPhoto();
        this.renderer.setRenderTarget(linear);
        // Explicit rather than trusting `autoClear`, which the post chain's
        // own `RenderPass` turns off and on around itself.
        this.renderer.clear();
        this.renderer.render(this.scene, camera);
        // `renderToScreen` is false by default, so this draws its full-screen
        // quad into `encoded` -- tone-mapped and sRGB-encoded by its own
        // defines, which it reads off this renderer's `toneMapping` and
        // `outputColorSpace`.
        // `deltaTime`/`maskActive` are in the `Pass` signature and unread by
        // this pass; 0 and false are what `EffectComposer` hands a pass with
        // no clock of its own.
        // `OutputPass` binds `encoded` itself but does NOT clear it
        // (`Pass.clear` is false by default), and its full-screen quad
        // depth-tests like any other material. A render target's depth
        // attachment has no defined initial contents, so the quad is given
        // a cleared buffer to draw against rather than a driver's goodwill.
        this.renderer.setRenderTarget(encoded);
        this.renderer.clear();
        output.render(this.renderer, encoded, linear, 0, false);
      } finally {
        // Restored whatever happened above (`hideForGroundPhoto`): a capture that threw with the units switched off would take
        // every unit off the battlefield for the rest of the mission.
        restoreLayers();
      }

      const pixels = new Uint8Array(size * size * 4);
      this.renderer.readRenderTargetPixels(encoded, 0, 0, size, size, pixels);
      // GH-1705 A1: the FX write their transmittance into the scene alpha and this `OutputPass` passes it through; the minimap
      // draws the photo with its alpha, so a smoke puff would land as a see-through hole. The ground is opaque.
      opaqueAlpha(pixels);
      // The rows are bottom-up here (GL's origin) and the app flips them --
      // `minimap.ts`'s `flipRows`, which is pure and has the two tests this
      // method cannot have.
      return new ImageData(new Uint8ClampedArray(pixels.buffer), size, size);
    } catch (err) {
      console.warn('[lions] ground albedo capture failed; the minimap keeps its painted terrain:', err);
      return null;
    } finally {
      this.renderer.setRenderTarget(wasTarget);
      output.dispose();
      encoded.dispose();
      linear.dispose();
    }
  }

  /** The top-down orthographic camera a ground photograph (either backend) is taken from -- see `photographGround`'s notes. */
  private groundPhotoCamera(w: number, h: number): THREE.OrthographicCamera {
    const camera = new THREE.OrthographicCamera(
      -w / 2,
      w / 2,
      h / 2,
      -h / 2,
      CAMERA_NEAR,
      CAMERA_FAR
    );
    // High enough that the whole scene sits inside [near, far] and low
    // enough that it stays there: the terrain tops out around 2.3 world
    // units (9 elevation levels at 10 px each through
    // `WORLD_Y_PER_LIFT_PIXEL`) and a roof under 8, so from 120 up every
    // depth falls in [112, 120] against `CAMERA_NEAR`/`CAMERA_FAR`'s
    // [1, 300]. 120 is `camera.ts`'s own `CAMERA_DISTANCE`, spelled out
    // rather than imported because that module keeps it private -- the two
    // numbers it IS given are imported, so only this one can drift, and it
    // can only drift into a clipped photograph rather than a wrong one.
    const above = 120;
    camera.position.set(w / 2, above, h / 2);
    camera.up.set(0, 0, -1);
    camera.lookAt(w / 2, 0, h / 2);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    return camera;
  }

  /** The scene objects the `overlays` debug layer switches: ONE list, read by that layer and by `hideForGroundPhoto`'s restore. */
  private overlayLayerObjects(): THREE.Object3D[] {
    return [this.overlayBatch.mesh, this.numeralBatch.mesh, this.chevronBatch.mesh, this.selectionRingGroup, this.zoneBandGroup];
  }

  /**
   * Hides what a ground photograph must not show (units, overlays, the rain) and takes the map-wide shadow box, and returns the
   * function that puts every one back to what it WAS. Shared by `photographGround` (legacy, synchronous) and
   * `photographGroundNode` (async): one list of what is hidden, so the two cannot drift.
   *
   * What each layer's visibility was BEFORE this call is what the restore writes back, rather than `true` at all three: a debug
   * harness that switched a layer off on purpose (the visual gate's toggle A/B) must not have it switched back on by a minimap
   * photograph that happened to run in between. Read off the same state `setDebugLayerVisible` itself writes. The rain is weather,
   * not ground: the photograph shows the wet tones and the water but no streaks (spec 4.4).
   *
   * Hiding is several calls, and a throw from a later one must not leave an earlier one's layer hidden for the rest of the
   * mission, which is far worse than a minimap with no photograph: so a throw restores what was done and rethrows.
   */
  private hideForGroundPhoto(): () => void {
    const unitsWereVisible = !this.unitsDebugHidden;
    // The overlays layer's own state is its flag (`smokeOutlinesHidden`, which only that layer writes), and each of its scene
    // objects goes back to ITS OWN `visible`, never to one sample of the layer. A node boot's census hides the unported overlay
    // batches (ShaderMaterials) and leaves the ring and zone-band groups shown, so reading `overlayBatch.mesh.visible` as the
    // layer's state put every ring back HIDDEN after the first minimap photograph, for the rest of the mission (GH-943 P2 T5:
    // the node `selection-ring` A/B read 0 px). Restoring the layer to `true` instead would un-hide what the census hid.
    const overlaysWereVisible = !this.smokeOutlinesHidden;
    const overlayObjects = this.overlayLayerObjects();
    const overlayObjectsWere = overlayObjects.map((o) => o.visible);
    const rainWasVisible = this.rain?.mesh.visible ?? false;
    // GH-1225: the minimap is a map-wide photograph of the UNCUT footprints: the cutaway's volume count is forced to 0 for it.
    const cutsWere = this.cutUniforms?.uRlCutN.value ?? 0;
    // GH-1197 P2: the debris pool is a one-off effect, not ground: the minimap never photographs a flying chunk.
    // Its GROUP is hidden, so the pool's own per-mesh `visible` (its live window) is left alone.
    const debrisWasVisible = this.debris?.group.visible ?? false;
    const garrisonFloorsWereVisible = this.garrisonFloorGroup.visible;
    // GH-1780: the tunnel x-ray is a live reading of the sim clock (the route's strength easing, the discovery sweep and flash, the
    // vent's breathing collar, the figures, and for 1.2 sim seconds after a first find a BEAM from the finder to the route), and the
    // minimap draws every identified route itself (`tunnelMarks`). A photograph retaken inside that window froze the beam into the
    // minimap as a pale diagonal line (37 px on `vehicle` and `quiet`, identical in both), so the group is hidden for the photograph.
    const tunnelXrayWasVisible = this.tunnelXray.group.visible;
    // The photograph is memoised and RETAKEN whenever something drops it (a late ground texture, a rebuild, a crown toggle), at whatever
    // sim time the scene was last framed at: two runs of one tick caught the foliage at two different sways, which is the minimap's
    // run-to-run noise on `relief`. A still map has no sway, so the photograph is taken at one canonical phase, whatever the clock says.
    const swayWas = this.sway.time.value;
    // GH-1780: the same memo is bent by the vehicles' disturbance of the grass and bushes (`disturbU`, GH-984 N2): the capsule arrays
    // are rewritten every frame from where the hulls and the helicopters' wash were at the last frame, so a photograph retaken at a
    // different last-framed tick had the blades laid over around different units. The disturbance amplitude is the multiplier the
    // `disturb` debug layer already owns; it is 0 for the render, so the photograph is the foliage at rest.
    const disturbAmpWas = this.disturbU.amp.value;
    const restore = (): void => {
      this.sway.time.value = swayWas;
      this.disturbU.amp.value = disturbAmpWas;
      this.setDebugLayerVisible('overlays', overlaysWereVisible);
      overlayObjects.forEach((o, k) => (o.visible = overlayObjectsWere[k] ?? o.visible));
      this.setDebugLayerVisible('units', unitsWereVisible);
      if (this.rain !== null) this.rain.mesh.visible = rainWasVisible;
      if (this.cutUniforms !== null) this.cutUniforms.uRlCutN.value = cutsWere;
      if (this.debris !== null) this.debris.group.visible = debrisWasVisible;
      this.garrisonFloorGroup.visible = garrisonFloorsWereVisible;
      this.tunnelXray.group.visible = tunnelXrayWasVisible;
    };
    try {
      this.setDebugLayerVisible('units', false);
      this.setDebugLayerVisible('overlays', false);
      if (this.rain !== null) this.rain.mesh.visible = false;
      if (this.cutUniforms !== null) this.cutUniforms.uRlCutN.value = 0;
      if (this.debris !== null) this.debris.group.visible = false;
      this.garrisonFloorGroup.visible = false;
      this.tunnelXray.group.visible = false;
      this.sway.time.value = GROUND_PHOTO_SWAY_S;
      this.disturbU.amp.value = 0;
      this.fitShadowToMap();
    } catch (err) {
      restore();
      throw err;
    }
    return restore;
  }

  /** Defilade Task 2: a view-fitted shadow box covers only the camera's ground, so a top-down photograph takes the map-wide box; the next frame refits. */
  private fitShadowToMap(): void {
    if (this.shadowFitMode === 'view') {
      this.updateShadowFit(this.viewCamera, 'map');
      this.shadowFitDirty = true;
    }
  }

  /** One native animation frame, or `FRAME_WAIT_FALLBACK_MS` -- whichever comes first, because a hidden tab never fires a rAF and a briefing must not wait on one. */
  private nextNativeFrame(): Promise<void> {
    return new Promise((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        resolve();
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(finish);
      setTimeout(finish, FRAME_WAIT_FALLBACK_MS);
    });
  }

  /**
   * GH-943 P1 (T8): the node path's ground photograph. The same scene, the same camera and the same hidden layers as
   * `photographGround`, but ONE direct `renderer.render` into the backend's own target (never the pipeline), read back ASYNC.
   *
   * Order, and why: the map-wide shadow box is taken FIRST and one native frame is waited out (`PassNode`/the shadow pass redraw
   * once per frame; a same-task render after a refit is stale), THEN the layers are hidden, the box is taken again (a frame in
   * between may have refitted the view), the render and the readback are issued in the SAME task, and the layers are put back in
   * that task too -- so no frame ever draws with the units hidden. The readback itself needs no scene state: it is already
   * submitted.
   *
   * The caller's generation (`nodePhoto`) decides whether the result is still wanted. Null on any failure: a HUD decoration must
   * not be able to take the battlefield down.
   */
  private async photographGroundNode(size: number): Promise<ImageData | null> {
    const backend = this.nodeBackend;
    if (backend === null || this.disposed) return null;
    const w = this.sim.width;
    const h = this.sim.height;
    if (w < 1 || h < 1) return null;
    try {
      // Before the photograph, as on the legacy path (`photographGround`): a loaded building stands up here, not a palette box.
      this.updateBuildingMeshes();
      this.holdBuildingMeshesOut();
      this.fitShadowToMap();
      await this.nextNativeFrame();
      if (this.disposed || this.nodeBackend !== backend) return null;
      const camera = this.groundPhotoCamera(w, h);
      let pending: Promise<Awaited<ReturnType<RenderBackend['photographGround']>>>;
      const restore = this.hideForGroundPhoto();
      try {
        pending = backend.photographGround(this.scene, camera, size);
      } finally {
        restore();
      }
      const raw = await pending;
      if (raw === null || this.disposed) return null;
      // GH-1705 A1: as the legacy path (`photographGround`), the ground is opaque whatever the FX wrote into the alpha.
      opaqueAlpha(raw.data);
      return new ImageData(new Uint8ClampedArray(raw.data.buffer), raw.width, raw.height);
    } catch (err) {
      console.warn('[lions] ground albedo capture failed; the minimap keeps its painted terrain:', err);
      return null;
    }
  }

  /**
   * Assembles `./trail-mesh.ts`'s `TrailInstanceInput` from `this.sim` --
   * the three.js counterpart of `PixiRenderer.drawTrail`'s own direct `Sim`
   * reads (`renderer.ts:1132-1155`). `routeLevel` reproduces that method's
   * collapse downgrade verbatim: "a collapsed route keeps drawing its
   * residual spoil... but never the identified line." Every callback reads
   * the viewer's side (`this.viewer`, 0 outside a versus room) -- trails are
   * what the PLAYER has found, never the other side's contact state.
   */
  /**
   * GH-227: one `TunnelRouteView` per route for `tunnel-props.ts`, from the
   * same reads `buildTrailInput` makes and two more the trail never needed
   * (`tunnelPointAt` for the mouth and the dig head, `tunnelVent` for the
   * exit). Route points are raw tile coordinates; the half-tile puts a
   * piece on the tile's centre, where `Sim.tunnelVent` already puts the
   * vent. The viewer's side, as the trail's is.
   */
  private buildTunnelPropsInput(): TunnelPropsInput {
    const sim = this.sim;
    const routes: TunnelRouteView[] = [];
    for (let r = 0; r < sim.tunnelCount; r++) {
      const mouth = sim.tunnelPointAt(r, 0);
      const vent = sim.tunnelVent(r);
      const head = sim.tunnelPointAt(r, sim.tnProgress[r]);
      const headX = fx.toNumber(head[0]) + 0.5;
      const headY = fx.toNumber(head[1]) + 0.5;
      routes.push({
        alive: sim.tnAlive[r] !== 0,
        contactLevel: routeLevelFor(sim, this.fogViewer, r),
        ventOpen: sim.tnVentOpen[r] !== 0,
        progressTiles: fx.toNumber(sim.tnProgress[r]),
        lengthTiles: fx.toNumber(sim.tnLength[r]),
        mouth: [fx.toNumber(mouth[0]) + 0.5, fx.toNumber(mouth[1]) + 0.5],
        vent: [fx.toNumber(vent[0]), fx.toNumber(vent[1])],
        digHead: [headX, headY],
        digHeadSeen: sim.sideSeesTile(this.fogViewer, Math.floor(headX), Math.floor(headY)),
      });
    }
    return {
      routes,
      groundY: (x, y) => groundWorldY(this.retained.elevation, sim.width, sim.height, x, y),
    };
  }

  /** GH-471: the bore's geometry, built when the route set or the elevation
   *  grid it stands on changes -- both are load-time facts in practice, so
   *  this runs once a mission. */
  private xrayEnsureBuilt(): void {
    const sim = this.sim;
    const elevation = this.retained.elevation;
    if (this.xrayBuiltFor === sim.tunnelCount && this.xrayBuiltElevation === elevation) return;
    this.xrayBuiltFor = sim.tunnelCount;
    this.xrayBuiltElevation = elevation;
    const routes: XrayRoute[] = [];
    this.xrayRouteTiles = [];
    for (let r = 0; r < sim.tunnelCount; r++) {
      const len = fx.toNumber(sim.tnLength[r]);
      const pts: [number, number][] = [];
      const tiles = new Set<number>();
      const n = Math.max(2, Math.ceil(len / XRAY_STEP) + 1);
      for (let i = 0; i < n; i++) {
        const p = sim.tunnelPointAt(r, fx.from(Math.min(len, i * XRAY_STEP)));
        const x = fx.toNumber(p[0]);
        const y = fx.toNumber(p[1]);
        pts.push([x + 0.5, y + 0.5]);
        tiles.add(Math.floor(y) * sim.width + Math.floor(x));
      }
      this.xrayRouteTiles.push([...tiles]);
      routes.push({ points: pts, length: len });
    }
    this.tunnelXray.build(routes, (x, y) => groundWorldY(elevation, sim.width, sim.height, x, y));
    // GH-943 P3 (T9): the bore and the collars are made here, after init, so a node boot adopts their materials on the frame they appear.
    this.queueNodeAdoption(this.tunnelXray.group);
  }

  /** GH-471, on the trail's own 5 Hz refresh: the viewer's level on each route
   *  (after the collapse downgrade), and whether a `mark_tunnel` carrier of
   *  the viewer's side sees any tile of it right now -- `markerSeesTile`, the read the
   *  retired identified-line rung drew with. Stops at the first tile seen. */
  private xrayRouteState(): void {
    this.xrayEnsureBuilt();
    const sim = this.sim;
    const now = presentationSimMs(sim.tickCount, 1) / 1000;
    for (let r = 0; r < sim.tunnelCount; r++) {
      const level = collapsedRouteLevel(sim.tnAlive[r] !== 0, routeLevelFor(sim, this.fogViewer, r));
      // GH-681: the seat's own route is held for good -- it dug it -- so it
      // never fades to the lapsed floor the way a found enemy route does.
      let held = ownsRoute(sim, this.fogViewer, r);
      if (level === 2 && !held) {
        for (const t of this.xrayRouteTiles[r]) {
          if (sim.markerSeesTile(this.fogViewer, t % sim.width, Math.floor(t / sim.width))) {
            held = true;
            break;
          }
        }
      }
      this.tunnelXray.clock.setRoute(r, level, held, now);
    }
  }

  /** GH-471, per frame: the sim clock, the sweep and the figures. Occupants
   *  are read from `state.tunnelIn`; a map with no tunnel skips the scan. */
  private xrayFrame(alpha: number): void {
    const sim = this.sim;
    if (sim.tunnelCount === 0) return;
    const occ = this.xrayOccupants;
    occ.length = 0;
    const st = sim.state;
    for (let i = 0; i < this.snapshottedCount; i++) {
      if (st.alive[i] !== 1 || st.tunnelIn[i] < 0) continue;
      // GH-681, the fog audit: only a route this seat may see in full (its
      // own, or one it has identified) gives up who is inside it. Without
      // this the occupant list held every buried unit on every route, and
      // only the bore's eased strength stood between it and the other seat.
      const r = st.tunnelIn[i];
      if (collapsedRouteLevel(sim.tnAlive[r] !== 0, routeLevelFor(sim, this.fogViewer, r)) !== 2) continue;
      occ.push([r, i]);
    }
    this.tunnelXray.update(presentationSimMs(sim.tickCount, alpha) / 1000, occ);
  }

  private buildTrailInput(): TrailInstanceInput {
    const sim = this.sim;
    return {
      width: sim.width,
      height: sim.height,
      elevation: this.retained.elevation,
      trail: sim.trail,
      routeCount: sim.tunnelCount,
      // GH-471: the identified-line rung is retired -- the x-ray bore draws
      // an identified route now -- so the trail asks for at most the spoil
      // rung. A level-2 route still shows its spoil exactly as a suspected
      // one does: the dirt is real whatever the player knows about it.
      routeLevel: (r) => {
        const lv = collapsedRouteLevel(sim.tnAlive[r] !== 0, routeLevelFor(sim, this.fogViewer, r));
        return lv === 2 ? 1 : lv;
      },
      tunnelUnderTile: (r, x, y) => sim.tunnelUnderTile(r, x, y),
      seenByAnyone: (x, y) => sim.sideSeesTile(this.fogViewer, x, y),
      seenByCarrier: (x, y) => sim.markerSeesTile(this.fogViewer, x, y),
    };
  }

  /**
   * Drains the one-shot firing/recoil/flinch latches -- ported verbatim from
   * `PixiRenderer.frame()`'s own top-of-frame drain (`renderer.ts:1882-1888`,
   * "Drain the one-shot latches before anything reads them. Recoil and
   * flinch decay over their own durations, framerate-independently.").
   * Not gated on `alive[i]`, matching Pixi exactly: a unit killed mid-recoil
   * still has its timer drained (harmlessly -- nothing reads a dead entity's
   * recoil, since `updateUnits`'s living-entity loop skips it and
   * `stepDeaths` builds its own synthetic frame from captured state instead).
   */
  private drainTimers(dtSeconds: number): void {
    const n = this.snapshottedCount;
    for (let i = 0; i < n; i++) {
      if (this.firingTimer[i] > 0) this.firingTimer[i] = Math.max(0, this.firingTimer[i] - dtSeconds);
      if (this.recoilT[i] > 0) this.recoilT[i] = Math.max(0, this.recoilT[i] - dtSeconds / RECOIL_SECONDS);
      if (this.flinchT[i] > 0) this.flinchT[i] = Math.max(0, this.flinchT[i] - dtSeconds / FLINCH_SECONDS);
    }
  }

  /**
   * Copy positions after every sim tick; `frame()` lerps between the
   * copies -- the three.js counterpart to `PixiRenderer.snapshot()`
   * (`renderer.ts:729-751`). Ground speed is measured from the tick delta
   * rather than read off the unit type, matching Pixi exactly, so cover
   * slowdowns, pinning and mobility kills pace the gait for free.
   *
   * Task B4.2 ports the fog half of Pixi's own refresh: `this.fogTick++ % 4
   * === 0` gating `recomputeFog` at 5 Hz, exactly Pixi's own cadence
   * (`renderer.ts:733`). Phase C's trail port reuses the SAME gate for
   * `trailMeshDirty` -- Pixi's own `snapshot()` refreshes both off one
   * shared `refresh` local (`renderer.ts:733-735`, "the trail rides the same
   * cadence, since its stamp/decay clock is slower still"), so this backend
   * does not grow a second, independently-ticking counter for it.
   *
   * Turret facing is NOT seeded here, unlike Pixi's own `snapshot()`
   * (`renderer.ts:748-750`, gated on `this.frameN === 0`): Task B3.6 seeds
   * it per-entity, in `entityFrame` itself (`turretSeeded`, `frame-state.ts`),
   * on that entity's own first decided frame rather than a single
   * tick-loop gate tied to the very first rendered frame. That also seeds a
   * reinforcement correctly on ITS OWN first frame, which Pixi's single
   * `frameN === 0` gate does not (a unit spawned after the first frame has
   * rendered is never seeded there at all, and springs from a frozen 0
   * until it first acquires a target).
   *
   * **A newcomer is seeded, not lerped.** An entity whose id is at or above
   * `snapshottedCount` -- spawned since the previous call -- has no `cur`
   * copy yet, only the zero-fill, so `prev = cur` for it here and its speed
   * reads 0. Without that, its first tick lerped it in from world (0, 0) and
   * `entitySpeed` spiked (467.5 tiles/s measured), throwing vehicle dust
   * along the way. Ids are never reused (`Sim.spawn` is `this.count++`), so
   * "at or above the previous count" is exactly "spawned since". This is
   * the mid-mission case: `main.ts`'s `runTick` snapshots BEFORE
   * `runtime.step`, which is where the build queue, `spawn`/`reinforce`
   * triggers and waves all spawn. The frame loops stop at
   * `snapshottedCount` for the other half of the same defect -- see that
   * field.
   */
  snapshot(): void {
    // Fog only needs to keep up with movement, not the tick rate -- same
    // cadence Pixi uses (renderer.ts:733): every fourth snapshot() call, 5
    // Hz at the sim's 20 Hz tick.
    if (this.fogTick++ % 4 === 0) {
      this.recomputeFog();
      this.trailMeshDirty = true;
    }
    this.prevX.set(this.curX);
    this.prevY.set(this.curY);
    this.prevFacing.set(this.curFacing);
    const st = this.sim.state;
    const seen = this.snapshottedCount;
    const n = this.sim.entityCount;
    for (let i = 0; i < n; i++) {
      this.curX[i] = fx.toNumber(st.posX[i]);
      this.curY[i] = fx.toNumber(st.posY[i]);
      this.curFacing[i] = fx.toNumber(st.facing[i]);
      // GH-763: died while buried last tick -> no surface body. Read BEFORE
      // the flag is rewritten from this tick's state.
      if (st.alive[i] === 0 && this.buriedLast[i] === 1) this.buriedDeaths.add(i);
      this.buriedLast[i] = st.alive[i] !== 0 && st.tunnelIn[i] >= 0 ? 1 : 0;
      if (i >= seen) {
        this.prevX[i] = this.curX[i];
        this.prevY[i] = this.curY[i];
        this.prevFacing[i] = this.curFacing[i];
      }
      const dx = this.curX[i] - this.prevX[i];
      const dy = this.curY[i] - this.prevY[i];
      this.entitySpeed[i] = Math.hypot(dx, dy) * SIM_HZ;

      // GH-984 N2: a hull's tick ring (the wake's tail) and its churn/clod events -- written HERE, once per sim
      // TICK, and nowhere a frame can reach, so two frame cadences that arrive at one tick hold one ring.
      if (st.alive[i] !== 0) this.stepVehicleNature(i, i >= seen, dx, dy);
      // GH-2056: the ground remembers the traffic. Once per sim TICK, never per frame.
      if (st.alive[i] !== 0 && i < seen) this.stepGroundWear(i);

      // Vehicle track marks: tick-driven (not frame-driven), matching this
      // tick's own exact dx/dy rather than a re-derived speed*dt -- see
      // ./vehicle-tracks.ts's own top comment for the full design account.
      // `type.isAir` is checked explicitly (no roster air unit is in
      // trackKindFor's table today, but heli_peten is armoured and would
      // have slipped an isSoft-only gate); membership in trackKindFor's own
      // closed table is what actually excludes every foot/crew-served unit.
      if (st.alive[i] !== 0) {
        const type = this.sim.unitTypes[st.typeIdx[i]];
        if (!type.isAir) {
          const kind = trackKindFor(type.id);
          if (kind) {
            // First tick after spawn/reinforcement only seeds -- avoids a
            // phantom straight-line stamp from the Float64Array zero-fill
            // to this entity's real spawn tile, mirroring turretSeeded/
            // animSeeded's own established pattern above.
            if (this.vehicleTrackSeeded[i] === 1 && (dx !== 0 || dy !== 0)) {
              const r = stepTrackAccum(this.vehicleTrackAccumTiles[i], dx, dy);
              this.vehicleTrackAccumTiles[i] = r.accumTiles;
              // A versus seat gets no prints from a vehicle the fog hides
              // from it (N1a final review): the accumulator above still runs,
              // so the spacing is the same once it comes into sight. Never
              // true in single-player (`hiddenFromViewer` reads `versus` first).
              if (r.stamps > 0 && !this.hiddenFromViewer(i)) {
                const facingNorm = fx.toNumber(st.facing[i]);
                const decalKind = kind === 'tracked' ? 'tread' : 'tyre';
                const footprint = TRACK_FOOTPRINT[kind];
                const simMs = stampSimMs(this.sim.tickCount);
                // F-11: the accumulator crossed each 0.5 BEHIND where the
                // vehicle now is -- by the leftover `accumTiles` for the last
                // stamp, and a further spacing for each earlier one -- so each
                // stamp is placed back along this tick's motion by exactly
                // that much. Stamping at the current position instead makes
                // consecutive spacings 0.5 plus-or-minus a tick's travel,
                // and R-15's feather overlap (sized for exactly 0.5) doubles
                // or gaps at every seam.
                const dist = Math.hypot(dx, dy);
                const ux = dx / dist;
                const uy = dy / dist;
                for (let s = 0; s < r.stamps; s++) {
                  const back = r.accumTiles + (r.stamps - 1 - s) * STAMP_SPACING_TILES;
                  const ox = this.curX[i] - ux * back;
                  const oy = this.curY[i] - uy * back;
                  for (const c of trackStampCenters(ox, oy, facingNorm, kind)) {
                    this.stampGroundDecal({
                      kind: decalKind,
                      x: c.x,
                      z: c.y,
                      halfLength: TRACK_STAMP_HALF_LENGTH,
                      halfWidth: footprint.halfWidthTiles,
                      facingRad: facingNorm * Math.PI * 2,
                      seed: decalSeed(decalKind, c.x, c.y),
                      simMs,
                    });
                  }
                }
              }
            }
            this.vehicleTrackSeeded[i] = 1;
          }
        }
      }
    }
    this.snapshottedCount = n;
  }

  /**
   * GH-2056: one tick of traffic onto the tile under entity `i` (`units/ground-wear.ts`), and a `wear` decal through
   * `stampGroundDecal` when the tile earns a layer. Air units, the buried, the garrisoned, passengers, a unit the viewer's fog
   * hides in a versus room (the same rule the prints follow) and a tile that is a terrace add nothing.
   */
  private stepGroundWear(i: number): void {
    const st = this.sim.state;
    // A passenger (`carriedBy >= 0`: a squad aboard a carrier, a wounded man being carried) rides at its carrier's
    // speed and wears nothing itself, the sim's own off-the-ground filter (`garrisonedIn`, `carriedBy`, `tunnelIn`).
    if (this.buriedLast[i] === 1 || st.garrisonedIn[i] >= 0 || st.carriedBy[i] >= 0) return;
    const type = this.sim.unitTypes[st.typeIdx[i]];
    if (type.isAir) return;
    const cls: WearClass = trackKindFor(type.id) ?? 'foot';
    const speed = this.entitySpeed[i];
    if (speed > MAX_PLAUSIBLE_TRACK_STEP_TILES * SIM_HZ) return; // a teleport, not a walk
    const weight = wearWeight(cls, speed);
    if (weight === 0) return;
    const x = this.curX[i];
    const y = this.curY[i];
    if (this.decalIsTerrace(x, y) || this.hiddenFromViewer(i)) return;
    const layer = addWear(this.groundWear, Math.floor(x), Math.floor(y), weight);
    if (layer === 0) return;
    const cx = Math.floor(x) + 0.5;
    const cy = Math.floor(y) + 0.5;
    const facingNorm = this.curFacing[i];
    this.stampGroundDecal({
      kind: 'wear',
      x: cx,
      z: cy,
      halfLength: WEAR_HALF_LENGTH_TILES,
      halfWidth: WEAR_HALF_WIDTH_TILES,
      facingRad: facingNorm * Math.PI * 2,
      seed: decalSeed('wear', cx + layer * 0.37, cy),
      simMs: stampSimMs(this.sim.tickCount),
    });
  }

  /**
   * GH-984 N2, once per sim tick for a living entity: the hull's wake ring and its churn/clod events.
   * `newcomer` is an entity spawned since the last snapshot; `dx`/`dy` is this tick's displacement.
   * A hull that jumped (`MAX_PLAUSIBLE_TRACK_STEP_TILES`, the tracks' own teleport rule) or that has no
   * ring yet is re-seeded, so a reinforcement never drags a wake across the map.
   */
  private stepVehicleNature(i: number, newcomer: boolean, dx: number, dy: number): void {
    const st = this.sim.state;
    const typeIdx = st.typeIdx[i];
    const tick = this.sim.tickCount;
    if (this.disturbKindOfType[typeIdx] === DISTURB_KIND_HULL) {
      const ring = this.disturbField.ring;
      if (newcomer || !ring.seeded(i) || Math.hypot(dx, dy) > MAX_PLAUSIBLE_TRACK_STEP_TILES) {
        ring.seed(i, tick, this.curX[i], this.curY[i]);
      } else {
        ring.record(i, tick, this.curX[i], this.curY[i]);
      }
    }
    const type = this.sim.unitTypes[typeIdx];
    const kind = type.isAir ? null : trackKindFor(type.id);
    if (kind === null) return;
    if (newcomer || Math.hypot(dx, dy) > MAX_PLAUSIBLE_TRACK_STEP_TILES) {
      resetChurn(this.churn, i);
      resetScuff(this.scuff, i);
      return;
    }
    const facingNorm = fx.toNumber(st.facing[i]);
    const yawTurnsS = turnDelta(this.prevFacing[i], this.curFacing[i]) * SIM_HZ;
    const event = stepChurn(this.churn, i, tick, this.entitySpeed[i], yawTurnsS, fx.toNumber(type.stepPerTick) * SIM_HZ, kind);
    // GH-1207: the pivot scuff, on its own once-per-episode cadence, sharing the churn's pivot detection.
    const scuffed = stepPivotScuff(this.scuff, i, this.entitySpeed[i], yawTurnsS, kind);
    const hidden = this.hiddenFromViewer(i);
    const simMs = stampSimMs(tick);
    if (event !== CHURN_EVENT_NONE && !hidden) {
      for (const c of churnStamps(event, this.curX[i], this.curY[i], facingNorm, kind)) {
        this.stampGroundDecal({
          kind: 'churn',
          x: c.x,
          z: c.y,
          halfLength: c.halfLength,
          halfWidth: c.halfWidth,
          facingRad: c.facingNorm * Math.PI * 2,
          seed: decalSeed('churn', c.x, c.y),
          simMs,
        });
      }
      // The clod burst is an EVENT the frame that presents this tick spawns (`updateVehicleClods`).
      const slot = i * CLOD_HISTORY + this.clodNext[i];
      this.clodNext[i] = (this.clodNext[i] + 1) % CLOD_HISTORY;
      this.clodTick[slot] = tick;
      this.clodKind[slot] = event;
      this.clodDone[slot] = 0;
      this.clodX[slot] = this.curX[i];
      this.clodY[slot] = this.curY[i];
      this.clodFacing[slot] = facingNorm;
    }
    if (scuffed && !hidden) {
      const c = pivotScuffStamp(this.curX[i], this.curY[i], facingNorm);
      this.stampGroundDecal({
        kind: 'scuff',
        x: c.x,
        z: c.y,
        halfLength: c.halfLength,
        halfWidth: c.halfWidth,
        facingRad: c.facingNorm * Math.PI * 2,
        seed: decalSeed('scuff', c.x, c.y),
        simMs,
      });
    }
  }

  /**
   * Task B4.2: one tick of fog-of-war -- assembles `./fog.ts`'s `FogInput`
   * from `Sim` and this class's own `sightByType`, and reassigns `this.fog`
   * to `computeFog`'s fresh result (pure function, never mutates `prev` in
   * place -- see that module's own doc comment). Sets `shroudDirty` so
   * `frame()` rebuilds the shroud image from the new data on its next call.
   */
  private recomputeFog(): void {
    const st = this.sim.state;
    const input: FogInput = {
      width: this.sim.width,
      height: this.sim.height,
      entityCount: this.sim.entityCount,
      alive: st.alive,
      side: st.side,
      typeIdx: st.typeIdx,
      posX: st.posX,
      posY: st.posY,
      sightByType: this.sightByType,
      blocked: this.sim.blocked,
      isLowProfile: (x, y) => this.isLowProfileTile(x, y),
      viewerSide: this.fogViewer,
      extraObservers: this.worksObservers(),
    };
    this.fog = computeFog(this.fog, input);
    this.shroudDirty = true;
  }

  /**
   * Field works (#277): the fixed eyes that are not entities -- the rules
   * live in `works-observers.ts` (complete sensors; garrison sight bonus only
   * from a COMPLETE structure, as the sim's `garrisonAura`). Accepted: these
   * reveal with LOS in fog while the sim's sensor detection has none.
   * Read-only; undefined (today's input exactly) when there are none.
   */
  private worksObservers(): { x: number; y: number; sight: number }[] | undefined {
    const sim = this.sim;
    const st = sim.structures;
    const g = sim.state;
    const garrisoned: { structure: number; sight: number }[] = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (g.alive[i] === 0 || g.side[i] !== this.fogViewer || g.garrisonedIn[i] < 0) continue;
      garrisoned.push({ structure: g.garrisonedIn[i], sight: this.sightByType[g.typeIdx[i]] });
    }
    return collectWorksObservers({
      viewer: this.fogViewer,
      structureCount: sim.structureCount,
      alive: st.alive,
      owner: st.owner,
      progress: st.progress,
      complete: ONE,
      cx: (s) => fx.toNumber(st.cx[s]),
      cy: (s) => fx.toNumber(st.cy[s]),
      auraOf: (s) => {
        const aura = sim.structureTypes[st.typeIdx[s]].aura;
        if (aura === null) return null;
        return {
          sensorSight: aura.sensor !== null ? fx.toNumber(aura.sensor.sight) : null,
          sightBonus: fx.toNumber(aura.sightBonus),
        };
      },
      garrisoned,
    });
  }

  /** A chest-high wall casts no fog shadow, because the sim lets sight and
   *  fire cross it -- ported verbatim from `PixiRenderer.isLowProfile`
   *  (`renderer.ts:1083-1087`); see `./fog.ts`'s `hasSight` doc comment for
   *  why this exemption exists (without it the compound's own garrison would
   *  be shooting at men the fog swears they cannot see). */
  private isLowProfileTile(x: number, y: number): boolean {
    const s = this.sim.structureAt(x, y);
    if (s < 0) return false;
    return this.sim.structureTypes[this.sim.structures.typeIdx[s]].lowProfile;
  }

  /**
   * Task B3.14: the presentation half of `onEvents`, ported from
   * `renderer.ts:756` onward (`PixiRenderer.onEvents`). Wires seven of the
   * nine event kinds Pixi handles there -- `fire`, `impact`, `nearMiss`,
   * `aps`, `strike`, `destroyed`, `tunnelCollapsed` -- muzzle flash position
   * and direction, tracer spawn, impact effects, the death fade
   * (`stepDeaths`), and the recoil/flinch latches `drainTimers` decays.
   *
   * `structureHit` and `structureDestroyed` are wired by Task B3.10, the
   * last two of the nine kinds Pixi handles at `renderer.ts:756` onward.
   * Both mark terrain dirty in Pixi (`renderer.ts:853,881`), and Pixi fires
   * `structureHit` on EVERY damage event -- a full `rebuildTerrain` here
   * costs 114-179ms (this class's own `rebuildTerrain` doc comment), so
   * wiring either directly to that full rebuild would make a siege
   * unplayable rather than merely visually stale. Task B3.9 built the fix
   * first, deliberately ahead of this wiring: `applyStructureHit`/
   * `applyStructureDestroyed`, both public below, an O(footprint)
   * per-structure rebuild instead of an O(map area) one, tested at the
   * pure-function layer they call into (`terrain/dirty.ts`) and measured in
   * that task's own report at 0.52% of a full rebuild worst case. This
   * task's own job is exactly the one-line call each: `applyStructureHit`
   * already contains the eight-step wear quantisation (via
   * `dirtyForStructureHit`) that makes firing it on every `structureHit`
   * survivable, so this method does not -- and must not -- add a second
   * filter of its own on top.
   *
   * Task B3.6 closed the turret gap this comment used to describe: `onFire`
   * below now reads the shooter's TURRET facing for muzzle position/
   * direction and recoil bearing whenever this backend has turret art
   * loaded for that unit type (`this.turretInstancers`), and only falls
   * back to hull facing for a unit type with none -- see `onFire`'s own
   * comment for the one deliberate way this differs from Pixi's `usesTurret`
   * condition (`renderer.ts:778-781`), and why.
   */
  /**
   * Mission events (`api.ts`'s own `onMissionEvents` doc comment for why this
   * seam exists at all). One kind is read today.
   *
   * `evacuated` is the only thing that can tell a rescued civilian from a
   * killed one: `MissionRuntime` writes `alive[civ] = 0` for both, so on
   * `alive` alone `resolveClip` returns `down` and the prune loop starts a
   * death fade -- the crawl pose, for a woman the player just walked to
   * safety. Latched into `this.evacuated` rather than acted on here, because
   * this arrives one tick BEFORE the frame that will notice she is gone; see
   * that field's own comment.
   *
   * Deliberately does not touch the entity: the departure begins in
   * `updateMeshUnits`' prune loop alongside every death, so there is exactly
   * one place an entity leaves `meshUnitEntities` and exactly one ordering to
   * reason about. Splitting the teardown across two call sites is how an
   * entity ends up in both collections at once.
   */
  onMissionEvents(events: readonly MissionEvent[]): void {
    for (const e of events) {
      if (e.kind === 'evacuated') this.evacuated.add(e.entity);
    }
  }

  /** GH-1223: what an entity last did that can kill (a weapon id, or a latch key); the ragdoll push reads it. */
  private latchKiller(who: number, key: string): void {
    if (who >= 0 && who < this.lastFiredWeapon.length) this.lastFiredWeapon[who] = key;
  }

  onEvents(events: SimEvent[]): void {
    const st = this.sim.state;
    // A catch-up tick: the next swarm frame must see it (`main.ts` has cleared `setQuiet` by then).
    if (this.quiet) this.swarmCaughtUp = true;
    // GH-1223: a strike or a charge in THIS batch (one tick's events; a `strike` event is raised on the tick the call
    // RESOLVES, after its delay, not the tick it was called) names its caller's kills in this batch, wherever the kill sits:
    // the sim's `stepCharges` kills a garrison (`destroyStructure`) BEFORE it pushes `chargeDetonated`, so an
    // in-order latch would hand those men a stale act. A fire is NOT pre-latched: it never reaches back.
    this.batchAct.clear();
    for (const e of events) {
      if (e.kind === 'strike' || e.kind === 'chargeDetonated') {
        const key = batchActKey(e, this.unknownStrikeProfiles);
        if (key !== null) this.batchAct.set(e.by, key);
      }
    }
    for (const e of events) {
      // A tick far behind the live edge (`setQuiet`) throws no burst: the
      // events whose whole effect is a one-shot flash, round or puff are
      // dropped here, and the ones that leave something standing (a wreck, a
      // collapsed building, a discovered route) still run below.
      // The killer latch (GH-1223) writes nothing visible, so it runs BEFORE the catch-up drop: a rejoin's old
      // `fire`, `strike` and `chargeDetonated` events still say what the killer last did. In batch order, so a
      // later act (a fire after a strike) wins for the NEXT batch, and a fire never reaches back onto an earlier kill.
      if (e.kind === 'fire') this.latchKiller(e.shooter, e.weaponId);
      else if (e.kind === 'strike' || e.kind === 'chargeDetonated') {
        const key = batchActKey(e, this.unknownStrikeProfiles);
        if (key !== null) this.latchKiller(e.by, key);
      }
      if (this.quiet && isBurstOnlyEvent(e.kind)) continue;
      if (e.kind === 'fire') {
        this.onFire(e);
      }
      else if (e.kind === 'beam') this.onBeam(e);
      else if (e.kind === 'nearMiss') {
        const nx = fx.toNumber(e.x);
        const ny = fx.toNumber(e.y);
        // GH-85: a demolition charge that missed its mark still goes off where
        // it landed -- the sim says exactly where, and that is this event.
        if (!this.detonateChargeAt(e.shooter, e.weaponId, nx, ny) && !this.directRoundLands(e, nx, ny)) {
          this.spawnFlatFx(nx, ny, this.opts.nearMissColor, 7, 14);
        }
        this.flinchNear(nx, ny);
      } else if (e.kind === 'submunition') {
        // E3 (GH-709): a bomblet. A small flat flash and a flinch where the
        // sim put it, and a crater with a dark scorch on it there, on the sim clock (every decal
        // is stamped with the tick it belongs to). `submunition` is a
        // burst-only kind, so a catch-up (`quiet`) never reaches here: the
        // same rule as a mortar bomb, whose shell is a `fire` event and is
        // dropped too, so it too leaves no crater during a catch-up.
        const bx = fx.toNumber(e.x);
        const by = fx.toNumber(e.y);
        this.spawnFlatFx(bx, by, this.opts.nearMissColor, 5, 10);
        this.flinchNear(bx, by);
        let bm: Munition | null = null;
        if (e.by >= 0 && e.by < this.sim.state.typeIdx.length) {
          const bw = this.sim.unitTypes[this.sim.state.typeIdx[e.by]].weapons.find((w) => w.id === e.weaponId);
          bm = weaponMunition(bw);
        }
        // The crater (its blanket under it) first, then the dark scorch over it (a mortar landing's own
        // pairing): three stamps a bomblet, so a 12-bomblet round spends 36 slots. GH-1892: the bomblet's
        // class sizes it, falling near vertical, seeded by the tick and the bomblet's index.
        this.stampCrater({
          cls: bm?.cls ?? 'grenade', x: bx, y: by, bearingRad: null,
          elevationDeg: ARRIVAL_ELEVATION_DEG.bomblet, salt: e.tick * 64 + e.index,
        });
        this.stampGroundDecal(this.persistentStamp('scorch', bx, by, BOMBLET_SCORCH_RADIUS_TILES));
        // GH-1197: each bomblet's ring at the bomblets' own splash (grenade class, inner ring only).
        if (bm !== null) this.spawnReachFx(bm, bx, by);
        // The last bomblet of the round completes its group: the carrier
        // shell opens in the air over the centroid. The sim emits no centre.
        const centre = this.clusterBursts.push({ by: e.by, x: bx, y: by, index: e.index, count: e.count });
        if (centre !== null) this.openClusterShell(centre.by, centre.x, centre.y);
      } else if (e.kind === 'aps') {
        // GH-85 (`interceptor_launch`): the launcher fires on every engagement,
        // hit or miss -- the defender cannot know which (GDD 5.6).
        this.spawnApsLaunch(e.target, e.shooter);
        if (e.intercepted) {
          this.spawnFlatFx(this.curX[e.target], this.curY[e.target], this.opts.interceptColor, 10, 12);
          // GH-250 (spec D4): the round this event names -- (target, shooter)
          // -- dies here, at half scale: the APS got it, the hull did not.
          // (`intercept` returns a reused buffer; consumed here, in full.)
          for (const l of this.missileFx.intercept(e.target, e.shooter)) this.spawnMissileImpactFx(l);
        }
      } else if (e.kind === 'impact') {
        // GH-85: a direct-fire round's outcome rides its bolt and lands with
        // it (`impact_armor`/`penetration`); everything else keeps the flat
        // flash it always had, and only on a penetration.
        const routed = this.routeArmourStrike(e);
        if (e.penetrated) {
          if (!routed) this.spawnFlatFx(this.curX[e.target], this.curY[e.target], this.opts.flashColor, 8, 10);
          // Jolt the target away from the shooter, so a penetrating hit lands
          // on the unit rather than only in the roll feed (renderer.ts:825-832).
          const dx = this.curX[e.target] - this.curX[e.shooter];
          const dy = this.curY[e.target] - this.curY[e.shooter];
          if (dx !== 0 || dy !== 0) {
            this.flinchT[e.target] = 1;
            this.flinchDir[e.target] = (((Math.atan2(dy, dx) / (Math.PI * 2)) % 1) + 1) % 1;
          }
        }
      } else if (e.kind === 'smokeLaid') {
        // GH-85 (`smoke_screen`): the launcher's pop, at the unit that laid
        // it, thrown toward the screen -- which `SmokeMesh` already draws.
        // N1b task 13 (R-N14 leak 2): in a versus room the pop would point at
        // a hostile layer the seat cannot see, so it is thrown only for the
        // seat's own or one in sight. The screen itself stays: it is
        // terrain-scale and the sim's sight rules already treat it as an
        // obstacle. Single-player throws every pop, as before.
        const layer = e.by;
        if (this.isCalledSmoke(layer, fx.toNumber(e.x), fx.toNumber(e.y))) {
          // F-Q8: a CALLED round (a caller with no launcher, or one beyond a
          // carrier's own reach) has no launcher to pop at its caller. The
          // screen is `SmokeMesh`'s, from the sim grid; the point gets a
          // shell's thud instead, once the seat can see where it lands.
          const px = fx.toNumber(e.x);
          const py = fx.toNumber(e.y);
          // Versus: a hostile caller's thud is thrown only where the seat can
          // see the point (the same rule as the carrier pop above).
          if (hostileEffectVisible(this.versus, layer < 0 || isOwnSide(this.sim.state.side[layer], this.fogViewer), this.isVisible(px, py))) {
            this.spawnNamedBurst('mortar_base_dust', px, py, 0);
          }
        } else if (
          layer < 0 ||
          hostileEffectVisible(
            this.versus,
            isOwnSide(this.sim.state.side[layer], this.fogViewer),
            unitIsObserved(this.sim.state.side[layer], this.fogViewer, this.curX[layer], this.curY[layer], this.fogVisibleAt)
          )
        ) {
          this.spawnSmokeDischarge(layer, fx.toNumber(e.x), fx.toNumber(e.y));
        }
      } else if (e.kind === 'strike') {
        this.onStrike(e);
      } else if (e.kind === 'tunnelCollapsed') {
        this.onTunnelCollapsed(e.tunnel, e.tick);
      } else if (e.kind === 'tunnelContact' && isOwnSide(e.side, this.viewer) && e.level === 'identified') {
        // GH-471: the discovery beat. `observer` is the carrier that read
        // the route (-1 when spoil alone got it there); the beam starts at
        // its body, at flying height for an aircraft.
        this.xrayEnsureBuilt();
        const o = e.observer;
        let finder: { x: number; y: number; liftY: number } | null = null;
        if (o >= 0 && o < this.snapshottedCount) {
          const x = this.curX[o];
          const y = this.curY[o];
          const lift = this.sim.unitTypes[st.typeIdx[o]].isAir ? this.airLiftY(o, 1) : 0.35;
          finder = { x, y, liftY: groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, y) + lift };
        }
        this.tunnelXray.discover(e.tunnel, presentationSimMs(e.tick, 1) / 1000, finder);
      } else if (e.kind === 'component') {
        // The lead's ruling of 4 Nov: a main gun knocked out puffs once and burns small. `firepower_kill`, and
        // `combat_ineffective` (which takes the gun with the wheels). Reads the event; writes nothing back.
        if (e.result === 'firepower_kill' || e.result === 'combat_ineffective') this.beginGunOutFx(e.target, e.tick);
      } else if (e.kind === 'destroyed') {
        this.killerX[e.entity] = e.by >= 0 ? this.curX[e.by] : NaN;
        this.killerY[e.entity] = e.by >= 0 ? this.curY[e.by] : NaN;
        this.deathTick[e.entity] = e.tick;
        this.killerWeapon[e.entity] = e.by >= 0 ? this.batchAct.get(e.by) ?? this.lastFiredWeapon[e.by] ?? '' : '';
        this.deathQuiet[e.entity] = this.quiet ? 1 : 0;
        const deadType = this.sim.unitTypes[st.typeIdx[e.entity]];
        // GH-85: a kamikaze's warhead going off. Inferred, not reported --
        // see `units/kamikaze-blast.ts` for the rule and its one accepted
        // false positive (a munition SHOT DOWN by the unit it was diving on,
        // inside the strike reach, also draws the blast).
        const tgt = e.by;
        if (
          tgt >= 0 &&
          isKamikazeDetonation({
            isKamikaze: deadType.isKamikaze,
            by: tgt,
            curTarget: st.curTarget[e.entity],
            x: this.curX[e.entity],
            y: this.curY[e.entity],
            tx: this.curX[tgt],
            ty: this.curY[tgt],
          })
        ) {
          this.detonated.add(e.entity);
          this.spawnKamikazeBlast(e.entity, tgt);
          // Not the vehicle kill below either: a munition that went off is
          // not a hull brewing up, and leaves no wreck to smoulder.
          continue;
        }
        // A hard-target kill (a vehicle) reuses the SAME pooled
        // explosion-burst mesh `structureDestroyed` already draws below --
        // "reuse the pooled mesh path... do not add a second one", per this
        // task's own brief. `!deadType.isSoft` alone is NOT the vehicle
        // gate: it is armour-derived (`SOFT_ARMOR_LIMIT`, 30mm) and every
        // WHEELED unit on the roster except `apc_eitan` carries less than
        // that (`jeep_shoded` 14mm, `technical` 15mm, `gun_truck` 12mm,
        // `rocket_battery` 10mm, `moto_rpg` 0mm) -- the identical trap
        // `vehicle-tracks.ts`'s own top comment documents for its "is this
        // a vehicle" gate, and it bites here in exactly the same shape: on
        // `isSoft` alone, EVERY unit type in `data/units/enemy/` reads as
        // soft (there is no `!isSoft` enemy unit on the roster at all), so
        // an `isSoft`-only gate would never show a burst on an enemy kill --
        // the one case this feature exists to fix. `trackKindFor(deadType.id)
        // !== null` reuses that file's own hand-verified closed vehicle
        // table (never guessed against `isSoft`) to also catch those five;
        // `!deadType.isSoft` alone still covers `heli_peten` (armoured,
        // airborne, absent from that GROUND-vehicle table by construction,
        // exactly as that file's own top comment says to expect). Neither
        // half can ever admit infantry or a crew-served weapon team: every
        // isotropic, `isSoft: true`, non-tracked/wheeled/single unit type on
        // the roster (civilians included) is absent from both.
        // E6 chunk B: not for a swarm. `catastrophic_kill` sized from one drone's bounds would be
        // wrong, and the batch has already drawn the last member's exit (a dive or a fall).
        const isVehicleKill = deadType.swarm === null && (!deadType.isSoft || trackKindFor(deadType.id) !== null);
        // The readiness of the two MESH pools is no longer the gate on this
        // block, only on their own two spawns below (which already carry it,
        // unchanged). Everything the blast package adds -- the light, the
        // shake, the freeze, the scorch, the shroud -- is procedural or
        // pooled from the constructor, so gating it on a GLB that may never
        // load would have made a blast a mesh-path privilege and left
        // `&nomesh` with the same silent kill it had before.
        if (isVehicleKill) {
          const dx = this.curX[e.entity];
          const dy = this.curY[e.entity];
          const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, dx, dy);
          // Scaled by the killed type's own max HP, not a footprint (a unit
          // has none) -- see `explosionBurstPowerFromMaxHp`'s own doc
          // comment for why HP over armour, and for `referenceHp`'s source
          // (`mbt_lavi`, the roster's own largest). Cosmetic yaw, the same
          // per-entity presentation hash `structureDestroyed` below uses for
          // its own structure id.
          const killPower = explosionBurstPowerFromMaxHp(fx.toNumber(deadType.hp));
          const killYawTurns = tileHash(e.entity, e.entity * 7 + 1);
          // PA-19: the kill's fireball draws in the SHROUD-FLASH band (5.5),
          // not the ordinary burst band (3.5). The vehicle shroud spawned
          // below is `depthTest: false` at band 5, so a 3.5 fireball was
          // painted over by the dust it is meant to burn inside -- measured
          // with `pnpm blast:capture` (mbt_lavi, 200 ms): an orange rim round
          // a tan cloud, read as "a brown dust puff". The collapse had the
          // identical defect and the identical fix (VR-22); this is the same
          // pooled burst, its own size, life and colours unchanged.
          // `burst`: false for a tick far behind the live edge (`setQuiet`) --
          // the fireball, column, light, shake, freeze and shroud are the
          // wall-clock one-shots; the scorch, the oil and the smoulder below
          // are dated off the sim clock and stay.
          const burst = !this.quiet;
          const blast = this.emitterLibrary.byName(BLAST_EMITTER_ID);
          // Defilade T4 (D5/D6): with the atlases in, `catastrophic_kill`'s
          // flipbook recipe IS the kill's fire and smoke -- its fireball, its
          // soot column and its dust ring replace the pooled burst, the
          // smoke-plume column and the tan collapse shroud below. Until the
          // atlases land (or for an emitter set with no recipe) the old three
          // stand in, so a kill never draws nothing.
          const killRecipe = this.flipbookRecipeOf(blast);
          if (burst && killRecipe) {
            this.flipbook.spawnRecipe(killRecipe, dx, worldY, dy, killPower);
          }
          if (burst && !killRecipe && this.collapseFlashBursts.ready) {
            this.collapseFlashBursts.spawn(dx, worldY, dy, killYawTurns, killPower, EXPLOSION_BURST_DEFAULT_DURATION_MS);
          }
          // The smoke aftermath follows the same hard-target kill -- a
          // burning hull is exactly what a rising column is FOR. Checked
          // live (this task's report) that pairing the two here reads the
          // same way it does for a building collapse, not merely assumed.
          if (burst && !killRecipe && this.smokePlumes.ready) {
            // R-I: the blast window, not the default one. A burning hull is
            // the one thing on this map that is still smoking twenty seconds
            // later, and `SMOKE_PLUME_DEFAULT_DURATION_MS` (4 s) is sized for
            // a building collapse's dust. The rise and fade are absolute
            // rather than fractions of that longer life, or a column would
            // take three seconds to appear and five to leave.
            this.smokePlumes.spawn(
              dx,
              worldY,
              dy,
              killYawTurns,
              killPower,
              BLAST_SMOKE_DURATION_MS,
              BLAST_SMOKE_RISE_MS,
              BLAST_SMOKE_FADE_MS
            );
          }
          // R-B: the orphaned `catastrophic_kill` emitter, adopted rather
          // than duplicated -- it has declared `light`, `screen_shake` and
          // `hit_stop_ms` since the schema was written and nothing has ever
          // read them. No sim-side classification: `destroyed` carries no
          // catastrophic-vs-ordinary flag and adding one would put a
          // presentation distinction inside the tick (invariant 4). Every
          // one of the four calls is a silent no-op when the emitter never
          // declared its block (`blast-spec.ts`'s own null/zero rule), so an
          // un-`useEmitters`'d renderer spawns nothing rather than a
          // light/shake/freeze built from defaults nobody authored.
          const blastLight = blastLightSpec(blast, killPower);
          if (burst && blastLight) {
            this.flashLights.spawn(
              dx,
              dy,
              worldY,
              blastLight,
              this.overlayColor(blastLight.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK)
            );
          }
          if (burst) {
            this.shakeState = pushShake(this.shakeState, blastShake(blast, killPower), dx, dy);
            this.hitStop = requestHitStop(this.hitStop, blastHitStopMs(blast, killPower));
          }
          // The ground remembers the kill (spec 3.3): a scorch sized by the
          // blast, and the hull's oil at a fixed size, through the one entry.
          const scorchR = scorchRadiusTiles(killPower);
          this.stampGroundDecal(this.persistentStamp('scorch', dx, dy, scorchR));
          this.stampGroundDecal(this.persistentStamp('oil', dx, dy, OIL_RADIUS_TILES));
          if (burst && !killRecipe) this.beginVehicleCollapseShroud(this.vehicleTemplateKey(deadType.id, st.side[e.entity]), dx, dy, worldY);
          // GH-85: and the hull goes on smouldering after the column clears.
          this.beginWreckSmoulder(e.entity, dx, dy, e.tick);
        }
      } else if (e.kind === 'structureHit') {
        // Task B3.10: the quantisation that makes this survivable at
        // Pixi's per-round event volume lives inside `applyStructureHit`
        // itself (`dirtyForStructureHit`) -- see this method's own doc
        // comment. Do not add a second filter here.
        this.applyStructureHit(e.structure);
        // GH-31: the band material swap hangs off the same event -- a
        // per-frame HP scan would recompute every building every frame for
        // a change that only ever arrives through this event.
        this.refreshBuildingDamage(e.structure);
        // Task B4.3, ported from `renderer.ts:858-878`. A blade throws dust
        // where it is cutting; a shell throws it off the roof -- `isGrindingHit`
        // is the shared, sim-only predicate that tells the two apart (see its
        // own doc comment in `grind.ts`), same as the debug overlay uses.
        const hitStruct = e.structure;
        // GH-1197 P5: the side this building was last hit from, for its collapse's 60/40 bias.
        if (e.by >= 0 && e.by < this.curX.length) this.lastHitFrom.set(hitStruct, { x: this.curX[e.by], y: this.curY[e.by] });
        // GH-85: a demolition charge against the wall replaces the dust puff
        // with the blast (`eod_breach`).
        if (this.detonateChargeOnStructure(e.by, hitStruct, e.tick)) {
          // The blast is the whole effect.
        } else if (this.takeStructShot(e.by, hitStruct, e.tick)) {
          // GH-1197 P3: an explosive direct-fire round: masonry and dust from the hit face (or nothing, in fog
          // or during a catch-up), in place of the centroid puff.
        } else if (this.quiet) {
          // A tick far behind the live edge: the building's damage above is
          // kept, the dust it threw is not.
        } else if (!isGrindingHit(this.sim, e.by, hitStruct)) {
          this.spawnFlatFx(
            fx.toNumber(this.sim.structures.cx[hitStruct]),
            fx.toNumber(this.sim.structures.cy[hitStruct]),
            this.opts.nearMissColor,
            9,
            12
          );
        } else if (e.tick - (this.structPuffTick.get(hitStruct) ?? -99) >= 4) {
          // A blade lands a hit every tick; one puff in four is plenty, and it
          // is counted per structure so two dozers do not double the dust.
          this.structPuffTick.set(hitStruct, e.tick);
          const a = tileHash(e.tick, hitStruct);
          const b = tileHash(hitStruct, e.tick);
          this.spawnFlatFx(
            this.curX[e.by] + (a - 0.5) * 0.35,
            this.curY[e.by] + (b - 0.5) * 0.35,
            this.opts.nearMissColor,
            7,
            14
          );
        }
      } else if (e.kind === 'gateOpened' || e.kind === 'gateClosed') {
        // GH-1438 E2: the gate's tiles just unblocked or blocked, and the ground under them is a terrace only while
        // blocked: re-derive the drawn surface and rebuild the terrain, as `structureDestroyed` does for a pad. The
        // leaves themselves read the sim's state every frame and need nothing from this event.
        this.refreshSurface();
        this.terrainDirty = true;
      } else if (e.kind === 'structureDestroyed') {
        // Task B3.10: one-shot per structure's whole life, so the full
        // `rebuildTerrain()` this schedules (see `applyStructureDestroyed`'s
        // own doc comment) is the deliberate asymmetry with `structureHit`
        // above, not an oversight.
        this.applyStructureDestroyed(e.structure);
        // Task B4.3, ported from `renderer.ts:880-901`. Masonry and a dust
        // bloom, authored in `data/vfx/structure_collapse.json`; falls back to
        // flat puffs when no emitter set is loaded, exactly like
        // `onTunnelCollapsed` already does for `tunnel_collapse`.
        const deadStruct = e.structure;
        this.structPuffTick.delete(deadStruct);
        const bx = fx.toNumber(this.sim.structures.cx[deadStruct]);
        const by = fx.toNumber(this.sim.structures.cy[deadStruct]);
        // Feeds the explosion-burst mesh alone (`spawnCollapseFx`'s own doc
        // comment) -- `power` from the building's own footprint size (a
        // bigger building reads as a bigger burst; see
        // `explosionBurstPowerFromFootprint`'s own doc comment for why this
        // is not the sim classification this task's scope excludes),
        // `yawTurns` a purely cosmetic per-structure hash so repeated
        // collapses do not all show the identical silhouette angle -- the
        // same presentation hash the flat-puff fallback below already uses
        // for its own scatter.
        const collapsePower = explosionBurstPowerFromFootprint(
          this.sim.structures.minX[deadStruct],
          this.sim.structures.minY[deadStruct],
          this.sim.structures.maxX[deadStruct],
          this.sim.structures.maxY[deadStruct]
        );
        const collapseYawTurns = tileHash(deadStruct, deadStruct * 7 + 1);
        // N1b task 13 (R-N14 leak 3): a versus seat sees no fireball, shroud,
        // light, shake or freeze for a collapse in fog -- they would mark a
        // hostile building's fall the seat cannot see. The rubble below still
        // lands (the ground remembering, which fog already allows), and the
        // wreck stands when the tile is next seen. FOOTPRINT visibility, not
        // `structureInSight`: that one asks `structureAt`, which no longer
        // answers for a dead structure (R-B15). Single-player throws it all.
        // A tick far behind the live edge (`setQuiet`) throws none of it
        // either, whoever the building was: the rubble and the surface above
        // and below are the state, and stay.
        const collapseSeen =
          !this.quiet &&
          hostileEffectVisible(this.versus, this.structureIsOwn(deadStruct), this.footprintInSight(deadStruct));
        // The shroud, and the swap hold it exists to cover. Spawned HERE and
        // not from `spawnCollapseFx`, deliberately: this effect is sized from
        // the STRUCTURE's own world extents, and `spawnCollapseFx` knows only
        // a point. The consequence is worth stating because it is the whole
        // answer to "does this change shell impacts": `shell_impact.json` and
        // `tunnel_collapse.json` reach that method with no structure at all,
        // so neither can reach this line and neither is touched.
        if (collapseSeen) this.beginCollapseShroud(deadStruct, bx, by);
        // Rubble over the footprint (R-12). F-10: the surface is refreshed
        // HERE, not left to the next frame's `rebuildTerrain` -- the sim has
        // already cleared the pad's `blocked` tiles, but until the surface
        // is rebuilt from that mask the pad still reads as a terrace, and
        // R-19 would refuse the one kind aimed at a pad on every relief map
        // (or, had it stamped, would lay it at the pad's old height, which
        // the rebuild then turns into hillside). The rebuild's own refresh
        // repeats this pass; it is one walk over the map.
        this.refreshSurface();
        // ...and the decal tone's draw mask, for the same reason: until the
        // rebuild the pad still reads as `underBuilding`, and rubble divided
        // by that dark tone would draw far too pale.
        if (this.decalGround !== null) {
          this.decalGround = {
            ...this.decalGround,
            input: { ...this.decalGround.input, blocked: crownDrawMask(this.sim, this.drawnCrown()) },
          };
        }
        {
          const st = this.sim.structures;
          const minX = st.minX[deadStruct];
          const minY = st.minY[deadStruct];
          const maxX = st.maxX[deadStruct];
          const maxY = st.maxY[deadStruct];
          this.stampGroundDecal(this.persistentStamp('rubble', bx, by, rubbleRadiusTiles(minX, minY, maxX, maxY)));
          // GH-1197 P5: the flying debris, added under the shroud (unchanged). Flown when the collapse is seen; else
          // placed at rest -- settled rubble is state, like the decal under it.
          this.spawnCollapseDebris(deadStruct, collapseSeen);
        }
        if (collapseSeen && !this.spawnCollapseFx('structure_collapse', bx, by, collapsePower, collapseYawTurns)) {
          for (let k = 0; k < 14; k++) {
            const a = tileHash(k * 7 + deadStruct, k * 13 + deadStruct);
            const b = tileHash(k * 31 + deadStruct, k * 3 + deadStruct);
            this.spawnFlatFx(bx + (a - 0.5) * 3, by + (b - 0.5) * 3, this.opts.nearMissColor, 10 + a * 10, 26 + Math.floor(a * 16));
          }
        }
        // Polish VR-22: the top of the event ladder. A collapse used to author
        // no light, shake or freeze at all, so it read below a mortar round.
        // `structure_collapse.json` now declares all three one notch above
        // `catastrophic_kill.json`, read through the same three calls and the
        // same null/zero rule as the kill and the shell, at the footprint's
        // own power -- outside the particle fallback above on purpose, since
        // the light and the freeze are not particles.
        if (collapseSeen) {
          const em = this.emitterLibrary.byName(STRUCTURE_COLLAPSE_EMITTER_ID);
          const light = blastLightSpec(em, collapsePower);
          // Low, at street level, OUTSIDE the building's camera-facing corner
          // (the +X/+Z half: `tools/building_facing.py`, `camera.ts`'s
          // VIEW_DIRECTION) -- the lead's ruling. A kill's light sits over
          // open ground it can reach; a collapse's own pad is under the
          // building and its shroud, and a light there, or at the roof, lit
          // almost nothing the camera can see (593 px and 737 px against a
          // Lavi kill's 44282 at the same 200 ms, `pnpm blast:capture`).
          const [fx0, fz0] = collapseFrontPoint(this.sim.structures, deadStruct, this.sim.width, this.sim.height);
          const frontY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, fx0, fz0);
          if (light) {
            this.flashLights.spawn(fx0, fz0, frontY, light, this.overlayColor(light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK));
          }
          this.spawnCollapseFlash(fx0, frontY, fz0, collapsePower, collapseYawTurns);
          this.shakeState = pushShake(this.shakeState, blastShake(em, collapsePower), bx, by);
          this.hitStop = requestHitStop(this.hitStop, blastHitStopMs(em, collapsePower));
        }
      }
    }
    // GH-85: a charge whose resolve tick has passed with no event naming it
    // hit something that emits none (a soft unit). It went off all the same.
    this.resolveOverdueCharges();
  }

  /**
   * The `fire` case, ported from `renderer.ts:758-818`. Split out of
   * `onEvents` itself only because it is by far the longest of the seven --
   * the branch structure otherwise matches Pixi's exactly, kind for kind.
   */
  private onFire(e: Extract<SimEvent, { kind: 'fire' }>): void {
    const st = this.sim.state;
    // Shots at buildings carry target -1: aim the tracer at the building
    // (renderer.ts:759-762).
    const atStruct = e.target < 0 && e.structure !== undefined;
    const tx = atStruct ? fx.toNumber(this.sim.structures.cx[e.structure as number]) : this.curX[e.target];
    const ty = atStruct ? fx.toNumber(this.sim.structures.cy[e.structure as number]) : this.curY[e.target];
    // Network design §5.1's second leak: in a versus room, hostile fire with
    // neither end in sight draws nothing -- no tracer, round, backblast,
    // flash light, muzzle flash or smoke. The audio, the fire link and the
    // shooter's own latch and recoil (its body is fogged anyway) are left as
    // they are. Single-player draws every shot, as it always has.
    const seen =
      !this.versus ||
      fireVisible(
        st.side[e.shooter],
        this.fogViewer,
        this.isVisible(this.curX[e.shooter], this.curY[e.shooter]),
        this.isVisible(tx, ty)
      );

    // N1b follow-up to leak 4: a hostile shooter the seat cannot see leaves
    // no flash, light, backblast or flying direct-fire round, even when its
    // TARGET is in sight (`seen` above) -- they all start at the muzzle, and
    // drawing one marks the hidden tube. What lands on the target (the hit
    // flash, the outline, the audio) is untouched, and an arcing round keeps
    // its own rule below (it appears at its apex). `hostileEffectVisible`
    // answers true outside a room, so single-player draws every shot as
    // before; the fog read is skipped there too.
    const shooterShown = hostileEffectVisible(
      this.versus,
      isOwnSide(st.side[e.shooter], this.fogViewer),
      this.versus && this.isVisible(this.curX[e.shooter], this.curY[e.shooter])
    );
    const type = this.sim.unitTypes[st.typeIdx[e.shooter]];
    // E6 chunk B (spec 5.3): a swarm's shot is a DIVE, not a missile and not a muzzle. The diving
    // member is a body in the swarm batch, so there is no `missileFx` round, no smoke trail and no
    // `fire_heat` flash at the cloud's centre; the landing is thrown by `updateSwarms`. With no batch
    // (the GLB failed) the type falls through to the ordinary heat path below. Only the muzzle and
    // the round are skipped (`muzzleShown` false turns off the tracer, the round, the flash, the
    // light and the particles together): the shot is still a shot, so the shooter's latch, the
    // fire-link pulse and the target's hit flash below run for it as for any other.
    const swarmDive = type.swarm !== null && this.swarmBatches.has(type.id);
    const muzzleShown = seen && shooterShown && !swarmDive;
    // Which weapon fired decides the signature, not whether the shooter is
    // soft (renderer.ts:785-791). Resolved here, at the top, rather than
    // where the muzzle FX below need it: GH-145 made the tracer conditional
    // on the weapon class, so the class has to be known before the tracer
    // decision, not after it.
    const wp = type.weapons.find((w) => w.id === e.weaponId);
    const cls = wp?.cls ?? WEAPON_CLASS.small_arms;
    // GH-145/GH-149. `null` only for the classes that keep the flat
    // full-span tracer -- `small_arms`, `hmg`, `interceptor`, `demolition`
    // -- see `units/shells.ts`'s `shellKindFor` for the whole split and why
    // it is drawn at "one round per shot" versus "a stream".
    const shellKind = shellKindForWeapon(cls, e.weaponId);
    // A travelling round REPLACES the tracer, it does not join it. Every
    // shot has always pushed a tracer here (indirect was never excluded --
    // see `units/shells.ts`'s top comment), and that tracer is a flat ribbon
    // lying on the ground along the shooter-to-target line, drawn at full
    // length on its very first frame: correct for a rifle round, and a
    // straight contradiction of BOTH a bomb that visibly leaves the tube
    // upward and comes down two seconds later somewhere else AND a tank
    // round that is supposed to be seen crossing the gap. Drawing both would
    // show the round travelling along a line already claiming it had
    // arrived.
    // Fire link: is this the SELECTED unit's own shot? Read off the
    // renderer's own selection, never fed back (invariant 4).
    const linked = isOwnSide(st.side[e.shooter], this.viewer) && this.selection.includes(e.shooter);
    // A dive's flight is the sim's own for class `heat`, so the target's hit flash lands with the diver.
    let flightS: number | null = swarmDive ? this.onSwarmDive(e, atStruct, tx, ty, seen) : null;
    // A round that flies from the muzzle needs the muzzle shown; an arc is
    // gated by `hiddenUntil` further down instead and keeps `seen` alone.
    const roundShown = shellKind !== null && shellKind !== 'missile' && isIndirectShell(shellKind) ? seen : muzzleShown;
    if (muzzleShown && shellKind === null) {
      this.tracers.push(spawnTracer(this.curX[e.shooter], this.curY[e.shooter], tx, ty, st.side[e.shooter]));
    }
    // GH-85 (`eod_breach`): a demolition charge is in the air until the sim
    // resolves it. Distance from the SIM's own positions, which is what its
    // flight is counted from (`fireAtStructure`/`fireAt`).
    if (cls === WEAPON_CLASS.demolition) {
      const sx = fx.toNumber(st.posX[e.shooter]);
      const sy = fx.toNumber(st.posY[e.shooter]);
      const ax = atStruct ? tx : fx.toNumber(st.posX[e.target]);
      const ay = atStruct ? ty : fx.toNumber(st.posY[e.target]);
      this.pendingCharges.push({
        shooter: e.shooter,
        structure: atStruct ? (e.structure as number) : -1,
        target: atStruct ? -1 : e.target,
        resolveTick: demolitionResolveTick(e.tick, Math.hypot(ax - sx, ay - sy)),
      });
    }
    // GH-1197 P3: an explosive direct-fire round at a building is matched to the hit that resolves it, which throws
    // masonry from the hit face. Registered whatever the fog: the hit decides what is drawn.
    if (atStruct && wp !== undefined && HIT_FACE_CLASSES.has(cls)) {
      const direct = munitionRow('direct_he');
      const missile = shellKind === 'missile';
      this.pendingStructShots.push({
        shooter: e.shooter,
        structure: e.structure as number,
        resolveTick: missile ? missileResolveTick(cls, this.structAimDistance(e.structure as number, e.shooter), e.tick) : e.tick,
        munition: weaponMunition(wp) ?? { cls: 'direct_he', splash: direct.reference_splash_tiles },
        ...(missile ? { missileFireTick: e.tick } : {}),
      });
      if (this.pendingStructShots.length > 64) this.pendingStructShots.shift();
    }
    // GH-1197 P4: an indirect round fired AT a building (not a cluster carrier) is matched to its hit too: it punches
    // the roof. Its flight is the sim's own speed (`SHELL_PROFILES`, the copied PROJ_SPEED).
    if (atStruct && wp !== undefined && wp.submunitions === null && shellKind !== null && shellKind !== 'missile' && isIndirectShell(shellKind)) {
      const m = weaponMunition(wp);
      if (m !== null) {
        const sx = fx.toNumber(st.posX[e.shooter]);
        const sy = fx.toNumber(st.posY[e.shooter]);
        const flightTicks = Math.ceil((Math.hypot(tx - sx, ty - sy) / SHELL_PROFILES[shellKind].speedTilesS) * 20);
        this.pendingStructShots.push({ shooter: e.shooter, structure: e.structure as number, resolveTick: e.tick + flightTicks, munition: m, indirect: true });
        if (this.pendingStructShots.length > 64) this.pendingStructShots.shift();
      }
    }

    // Latch the fire clip for its own declared duration (renderer.ts:772-777)
    // -- WHOSE duration decided by which asset is actually drawing this
    // unit. See `fireLatchSeconds` for why that distinction is the whole of
    // GH-148.
    const latch = this.fireLatchSeconds(type.id, st.side[e.shooter]);
    if (latch !== null) this.firingTimer[e.shooter] = latch;
    // The kick (motion pass): one figure per shot, in turn from a per-unit
    // start, landing 0-120 ms after the shot -- a squad does not recoil on
    // one frame. Sim time throughout, like the mixers (GH-391).
    const shotS = presentationSimMs(this.sim.tickCount, 0) / 1000;
    this.lastShotSimS[e.shooter] = shotS;
    const squadRig = this.meshUnitEntities.get(e.shooter)?.squad;
    if (squadRig) {
      const armed = squadRig.figures.filter((f) => f.shown && f.recoil !== null && f.spine !== null);
      // A launcher team's shot always comes from its launcher, and throws
      // its backblast behind him (`data/vfx/rpg_backblast.json`, 3-4 m of
      // dust and flame).
      const launchers = armed.filter((f) => f.recoil === 'launcher');
      const fromTube = launchers.length > 0 && shellKind === 'missile';
      if (fromTube && muzzleShown) this.spawnBackblast(e.shooter, Math.atan2(ty - this.curY[e.shooter], tx - this.curX[e.shooter]));
      // A lobbed grenade (GH-709 P2) also comes from a launcher, but a 40 mm
      // launcher throws no backblast.
      const fromGrenadeLauncher = launchers.length > 0 && shellKind === 'grenade';
      const pool = fromTube || fromGrenadeLauncher ? launchers : armed;
      if (pool.length > 0) {
        const shot = squadRig.shots++;
        const fig = pool[(shot + (hashEntityId(e.shooter) % pool.length)) % pool.length];
        const kind = fig.recoil!;
        fig.kicks.push({
          at: shotS + shotJitterS(e.shooter, shot),
          kind,
          rounds: kind === 'mg' ? mgBurstRounds(e.shooter, shot) : 3,
        });
      }
    }

    // Turret facing when this unit type has turret art loaded -- BILLBOARD
    // art (`turretInstancer`) or a mesh vehicle's own `turret_pivot`
    // (`meshTurretPivot`) -- hull facing otherwise. `this.turretFacing
    // [e.shooter]` is the SAME array either way (`updateVehicleMeshes`'s own
    // doc comment: "reuse that source; do not invent a second one"), holding
    // whatever the last `entityFrame`/`updateVehicleMeshes` call sprung it
    // to, matching Pixi's own `usesTurret` read of
    // `this.turretFacing[e.shooter]` (renderer.ts:778-781). Gated on ACTUAL
    // turret art rather than Pixi's `!type.isSoft` -- a deliberate, narrower
    // condition: Pixi's turret-facing spring only ever runs for a unit type
    // with turret art loaded (`if (atlas.turretTextures)`,
    // renderer.ts:2112), so a non-soft vehicle with NO turret sheet (the
    // jeep, the D9, the Apache) has its `turretFacing` seeded once at
    // mission start and then left frozen forever in Pixi -- reading it there
    // would be reading a stale value, not a turret-aware one. Reading hull
    // facing for that case instead (this backend's own pre-B3.6 behaviour)
    // is strictly more correct, not merely different, and only matters for a
    // unit type that never draws a turret (sprite OR mesh) in either
    // backend.
    const meshVehicle = this.vehicleMeshEntities.get(e.shooter);
    const meshTurretPivot = meshVehicle?.turretPivot ?? null;
    let facingRad = meshTurretPivot
      ? this.turretFacing[e.shooter] * Math.PI * 2
      : fx.toNumber(st.facing[e.shooter]) * Math.PI * 2;
    const firePts = this.meshUnitTemplates.get(type.id)?.[0]?.fire;
    const barrelLen = type.isSoft ? 0.4 : 0.8;
    let mzX: number;
    let mzY: number;
    // Real 3D world height at the muzzle -- read for `MuzzleFlashManager`
    // alone (a particle never needs this; `units/fx.ts`'s own
    // `writeParticleInstances` samples ground height itself, live, every
    // frame, because a particle MOVES -- a flash mesh never does, so it is
    // simpler and just as correct to capture height once, here, alongside
    // the X/Z anchor it is spawned at). Do not invent a second anchor: the
    // mesh-turret branch reads the exact same `scratchMuzzleWorld` the X/Z
    // lines below it already populate; the fallback branch reads the exact
    // same `groundWorldY` every particle in this file already anchors to.
    let mzZ: number;
    // GH-1820: true only for a MEASURED barrel tip (below); `muzzleHeights` then raises the light and the particles to it.
    let muzzleRaised = false;
    if (meshTurretPivot) {
      // Anchor at the mesh vehicle's own turret pivot -- its REAL, per-entity
      // world position (position/rotation set by the last `updateVehicleMeshes`
      // call, `matrixWorld` refreshed by the render pass that call's own
      // `frame()` invocation ends with, so this reads at most one frame
      // stale) -- plus a residual barrel-tip extension along the turret's
      // current bearing (`MESH_TURRET_MUZZLE_TILES`'s own doc comment). This
      // replaces the flat hull-centre-plus-`barrelLen` guess below for any
      // unit type whose mesh actually carries a `turret_pivot` node; that
      // guess remains the fallback for every billboard-turret and no-turret
      // type, unchanged.
      const muzzleTip = meshVehicle?.muzzleTip ?? null;
      if (muzzleTip !== null) {
        // GH-1820: the barrel's own end, measured from the mesh (`units/muzzle-point.ts`), carried through the pivot's world
        // matrix as it stands this frame: it follows the turret's yaw, the hull's yaw, pitch and roll and the kick. The flash,
        // its flipbook, its light and the round all start here, and the heading is the barrel's, not the logged turret angle.
        muzzleWorld(meshTurretPivot, muzzleTip, this.scratchMuzzleWorld, this.scratchMuzzleDir);
        mzX = this.scratchMuzzleWorld.x;
        mzY = this.scratchMuzzleWorld.z;
        mzZ = this.scratchMuzzleWorld.y;
        facingRad = headingOf(this.scratchMuzzleDir);
        muzzleRaised = true;
      } else {
        // No measurable turret geometry (a hand-built template): the old estimate, the pivot plus a flat extension.
        meshTurretPivot.getWorldPosition(this.scratchMuzzleWorld);
        mzX = this.scratchMuzzleWorld.x + Math.cos(facingRad) * MESH_TURRET_MUZZLE_TILES;
        mzY = this.scratchMuzzleWorld.z + Math.sin(facingRad) * MESH_TURRET_MUZZLE_TILES;
        mzZ = this.scratchMuzzleWorld.y;
      }
    } else if (firePts?.muzzle) {
      // Unit polish (14 Oct): a crew-served weapon's real muzzle, measured on
      // its own mesh (`units/fire-points.ts`) -- the Kornet's tube mouth, the
      // raised mortar's muzzle 1.25 m up -- instead of the guess below.
      const m = firePointOnMap(firePts.muzzle, this.curX[e.shooter], this.curY[e.shooter], facingRad);
      mzX = m.x;
      mzY = m.y;
      mzZ = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, mzX, mzY) + m.up;
    } else {
      mzX = this.curX[e.shooter] + Math.cos(facingRad) * barrelLen;
      mzY = this.curY[e.shooter] + Math.sin(facingRad) * barrelLen;
      mzZ = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, mzX, mzY);
    }
    // GH-1820: how far above its kind's base lift the round leaves the muzzle, in lift pixels. `mzZ` is the muzzle's real world
    // height; the round's own height is relative to the ground under it (the draw side samples ground at both ends every frame),
    // so what is passed is the HEIGHT ABOVE GROUND, not an absolute Y, which keeps the terrace argument below intact. A muzzle on
    // the ground (the no-turret fallback branch) gives 0 and the round is the object it always was. A turret whose tip could not
    // be measured (the `muzzleTip === null` branch above, a hand-built template) puts `mzZ` at its pivot's height, so that
    // round leaves at the pivot's height too: not 0.
    // GH-1820 (lead, 29 Nov): `muzzleAt` is the ONE origin every layer of this shot reads its height from -- the round (here),
    // the light, the flipbook (its ground ring), the modelled flash and the particles (below). Do not resample per layer.
    const muzzleGroundY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, mzX, mzY);
    const muzzleAt = muzzleHeights(mzZ, muzzleGroundY, muzzleRaised);
    const muzzleLiftOver = (kind: ShellKind): number =>
      Math.max(0, muzzleAt.aboveGroundWu / WORLD_Y_PER_LIFT_PIXEL - SHELL_PROFILES[kind].baseLiftPx);
    // Unit polish (14 Oct): the two crew-served teams' own hooks, which the
    // squad path above cannot give a team on one shared `prop` bone -- the
    // Kornet's backblast out of its tube's rear, and the mortar's baseplate
    // slamming dust up. Presentation only.
    if (firePts && muzzleShown && !squadRig) {
      if (firePts.backblast && shellKind === 'missile') {
        const b = firePointOnMap(firePts.backblast, this.curX[e.shooter], this.curY[e.shooter], facingRad);
        this.spawnBackblast(e.shooter, facingRad, { x: b.x, y: b.y, magnitude: CREW_BACKBLAST_MAGNITUDE });
      }
      if (firePts.base && cls === WEAPON_CLASS.mortar) {
        const b = firePointOnMap(firePts.base, this.curX[e.shooter], this.curY[e.shooter], facingRad);
        this.spawnNamedBurst('mortar_base_dust', b.x, b.y, facingRad);
      }
    }

    // GH-145: the round itself, launched from the muzzle the flash uses --
    // not the unit centre the tracer aims from. The muzzle is what a player
    // watches a bomb leave, and by here it has already been resolved
    // against a mesh turret's own pivot where the shooter has one.
    //
    // `mzZ` (a real world Y) is deliberately NOT passed: a `ShellModel`
    // carries tile-space endpoints and a height in LIFT PIXELS, and the
    // draw side samples ground height itself at both ends every frame
    // (`shellSegmentQuad`), the same way a tracer's own lift is resolved at
    // draw time rather than captured at spawn. Capturing an absolute world
    // Y here would freeze the arc's baseline to whatever the muzzle
    // happened to sit at, which is wrong the moment a shot crosses a
    // terrace.
    if (!roundShown) {
      // A versus seat with neither end of this shot in sight: no round (§5.1);
      // or a direct round whose hostile shooter it cannot see.
    } else if (shellKind === 'missile') {
      // GH-250: a missile is MissileFx's, not a bolt -- see units/missiles.ts.
      // The DURATION uses the shooter-centre distance the sim counts (P-1);
      // the PATH starts at the muzzle, like every round. P-1 is approximate
      // for a MOVING shooter or target: these are the renderer's
      // interpolated positions, not the sim's own at the fire tick.
      const targetAir = !atStruct && e.target >= 0 && this.sim.unitTypes[st.typeIdx[e.target]].isAir;
      // GH-1957: at a building, the sim's own flight is to the footprint tile nearest the shooter, not the centroid
      // the round is drawn toward: the flight (and the tick the missile holds for) is that one.
      const simDistTiles = atStruct
        ? this.structAimDistance(e.structure as number, e.shooter)
        : Math.hypot(tx - this.curX[e.shooter], ty - this.curY[e.shooter]);
      const missile = this.missileFx.launch({
        sx: mzX, sy: mzY, tx, ty,
        simDistTiles,
        side: st.side[e.shooter], cls, weaponId: e.weaponId,
        target: atStruct ? -1 : e.target, willHit: e.willHit,
        shooterAir: type.isAir, targetAir, tick: e.tick, shooter: e.shooter,
        indirect: wp?.isIndirect === true,
      });
      // GH-1197: a missile with a reach (Hellfire, RPG) draws its ring where it lands.
      const missileMunition = weaponMunition(wp);
      if (missile !== null && missileMunition !== null) missile.munition = missileMunition;
      if (missile !== null && atStruct) {
        missile.atStructure = true;
        missile.structure = e.structure as number;
      }
      const mcls = missileClassOf(cls);
      flightS = simDistTiles / SIM_PROJ_SPEED_TILES_S[mcls ?? 'atgm'];
    } else if (shellKind !== null) {
      // GH-85: a hitting direct-fire round at a UNIT is tagged with who fired
      // it at whom, so the sim's `impact` outcome can ride it to the hull.
      const tagStrike = e.willHit && !atStruct && e.target >= 0 && isDirectFireShell(shellKind);
      if (isBurstShell(shellKind)) {
        // Machine-gun and rifle fire: a burst of short streaks, each its own
        // travelling round, staggered inside the weapon's own cooldown --
        // `units/shells.ts`'s `spawnBurst`. Never a full-span line.
        const burst = spawnBurst(mzX, mzY, tx, ty, st.side[e.shooter], shellKind, e.shooter * 7919 + e.tick, e.willHit, muzzleLiftOver(shellKind));
        for (const b of burst) {
          if (tagStrike) {
            b.shooter = e.shooter;
            b.target = e.target;
          }
          this.bolts.push(b);
        }
        flightS = burst.length > 0 ? burst[0].duration : null;
      } else {
        const shell = spawnShell(mzX, mzY, tx, ty, st.side[e.shooter], shellKind, muzzleLiftOver(shellKind));
        // GH-1197: the round's munition class and reach, carried to its landing. Absent for a weapon
        // with no reach, which lands exactly as before.
        const munition = weaponMunition(wp);
        if (munition !== null) shell.munition = munition;
        if (tagStrike) {
          shell.shooter = e.shooter;
          shell.target = e.target;
        }
        // GH-1930: a single direct round, hit or miss, remembers who fired it (and at which building), so a structure hit
        // or a ground miss can ride it to its landing (`claimLandingBolt`).
        if (isDirectFireShell(shellKind)) {
          shell.latchShooter = e.shooter;
          if (atStruct) shell.structure = e.structure as number;
        }
        flightS = shell.duration;
        // GH-709 (E3): a cluster carrier opens in the air, it does not land.
        if (wp?.submunitions != null) {
          shell.cluster = true;
          shell.shooter = e.shooter;
        }
        // N1b task 13 (R-N14 leak 4): an arc from a versus shooter the seat
        // cannot see appears at its apex and falls, instead of drawing its
        // rising half straight back at the hidden tube. `seen` above already
        // means the impact end is in sight. Set only when it hides anything,
        // so a single-player round is the same object it always was.
        if (isIndirectShell(shellKind)) {
          const hiddenUntil = arcHiddenUntil(
            this.versus,
            isOwnSide(st.side[e.shooter], this.fogViewer),
            this.isVisible(this.curX[e.shooter], this.curY[e.shooter])
          );
          if (hiddenUntil > 0) shell.hiddenUntil = hiddenUntil;
        }
        // GH-149: the arcing kinds and the direct kinds live in separate
        // arrays and separate batches -- see the `bolts` field's own doc
        // comment for the three things that differ between them, none of
        // which is per-shell.
        if (isIndirectShell(shellKind)) this.shells.push(shell);
        else this.bolts.push(shell);
      }
    }

    if (linked && !atStruct && e.target >= 0) {
      // One pulse per beat, not per round: a coax burst would otherwise
      // stack five rings on top of each other.
      if (!this.fireLinkPulses.some((p) => p.target === e.target && this.fireLinkClockS - p.bornS < PULSE_MIN_GAP_S)) {
        this.fireLinkPulses.push({ target: e.target, bornS: this.fireLinkClockS });
      }
      if (e.willHit) {
        this.fireLinkFlashes.push({ target: e.target, startS: this.fireLinkClockS + landingDelayS(flightS) });
      }
    }

    // LEAD DECISION (28 Sep, GH-250): no ground backblast for an AIR
    // launcher. Every fire-emitter layer, its light and the flat fallback
    // below spawn at GROUND height under the muzzle, so a Hellfire leaving a
    // gunship threw a plume and a dust ring on the sand beneath it. The
    // missile itself still leaves from `AIR_LIFT_PX` (`MissileFx.launch`
    // above, `shooterAir`). Scoped to missiles: a gunship's cannon keeps
    // whatever its own class draws.
    const airLaunch = shellKind === 'missile' && type.isAir;
    const emitter = airLaunch ? null : this.emitterLibrary.fireEmitterFor(cls);
    const power = wp ? firePower(wp) : 0;
    // Muzzle-flash/blast light (`./flash-light.ts`'s own top comment) -- a
    // no-op when this emitter declares no `light` (`FlashLightManager.spawn`
    // itself no-ops on a missing/zero `decay_ms`, which an absent `light`
    // object also produces via the `?.` below). GH-1820 (lead, 29 Nov, "keep
    // it"): the light stands at the muzzle's x/y -- the barrel tip's, for a
    // measured tip -- and `FLASH_HEIGHT` above the GROUND under it
    // (`muzzleAt.lightBaseY`), so its glow on the ground stays.
    // `light.color` -- a palette key such as `vfx.fire` -- is now read,
    // resolved through the same `overlayColor` every other palette-key
    // consumer in this file already uses, falling back to `vfx.fire`'s own
    // shipped `#FFB43C` if the key is missing.
    if (muzzleShown && emitter?.light) {
      const light = emitter.light;
      this.flashLights.spawn(
        mzX,
        mzY,
        muzzleAt.lightBaseY,
        light,
        this.overlayColor(light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK)
      );
    }

    // Kick the shooter back along its own bearing (renderer.ts:792-800).
    // Demolition charges are placed, not fired -- a satchel charge must not
    // make the squad lurch.
    if (cls !== WEAPON_CLASS.demolition) {
      this.recoilT[e.shooter] = 1;
      this.recoilDir[e.shooter] = facingRad / (Math.PI * 2);
      this.recoilPower[e.shooter] = power;
    }

    // Defilade T4: a main gun's muzzle billows -- a fire puff along the bore,
    // a short grey puff and a ground blast ring -- from its emitter's own
    // `flipbook` recipe, ON TOP of the authored particles below (D6 replaces
    // nothing at the muzzle). Only `fire_apfsds` and `fire_heat` carry one;
    // `he` has no fire emitter (`fireEmitterFor` answers null, so it takes the
    // flat fallback below) and therefore no recipe.
    const muzzleRecipe = this.flipbookRecipeOf(emitter);
    if (muzzleShown && !this.quiet && muzzleRecipe) {
      this.flipbook.spawnRecipe(muzzleRecipe, mzX, mzZ, mzY, power, facingRad, muzzleGroundY);
    }
    if (muzzleShown && emitter && this.particleSystem) {
      const dirTurns = facingRad / (Math.PI * 2);
      const prio = emitter.budget_priority ?? 5;
      for (const layer of emitter.particles) {
        // A layer marked mesh_flash is superseded by the pooled, modelled
        // muzzle-flash mesh once one has loaded (`MuzzleFlashManager.ready`,
        // which only the mesh path sets -- the default on `three`; `&nomesh`
        // never loads the GLB) -- the particle spec stays fully authored
        // underneath it so Pixi (which never reads this field) and a three.js
        // session with no mesh loaded, whether under `&nomesh` or with the
        // GLB still in flight, both still get the exact particle this
        // replaces, unchanged. `emitter.light?.decay_ms` doubles as the
        // mesh's own lifetime -- the same duration the pooled `PointLight`
        // this shot already spawned (`flashLights.spawn`, above) decays
        // over, so the two read as one event rather than two
        // independently-timed effects. See
        // `units/muzzle-flash.ts`'s own top comment for the full account.
        if (layer.mesh_flash && this.muzzleFlashes.ready) {
          this.muzzleFlashes.spawn(
            mzX,
            mzZ,
            mzY,
            dirTurns,
            power,
            emitter.light?.decay_ms ?? MUZZLE_FLASH_DEFAULT_DURATION_MS
          );
          continue;
        }
        const offset = (layer.direction_offset_deg ?? 0) / 360;
        // additive is a per-PARTICLE-LAYER field (`fire_apfsds`'s own hot
        // core is additive; its dust wash and drifting smoke are not, all
        // under the same `above_units` emitter) -- so the draw-layer lookup
        // has to happen per layer, not once for the whole emitter the way
        // `fxLayer` used to be hoisted above this loop.
        const fxLayer = fxLayerIndex(emitter.layer, layer.additive ?? false);
        // GH-1820 (lead, 29 Nov): drawn at the barrel tip's height for its whole life when the tip is measured, not on the
        // ground under it (which read as a bright ball low on the hull front).
        this.particleSystem.spawn(layer, mzX, mzY, dirTurns + offset, power, prio, fxLayer, 0, 0, undefined, 1, muzzleAt.particleLiftWu);
      }
    } else if (muzzleShown && !airLaunch) {
      // No emitter authored for this weapon class yet: the flat-colour
      // fallback Pixi's own `puffs` stand in with (renderer.ts:811-818),
      // reproduced through the SAME ParticleSystem pool real emitters use
      // rather than a second FX mechanism -- see spawnFlatFx's own doc
      // comment.
      const lift = muzzleAt.particleLiftWu;
      if (type.isSoft) {
        this.spawnFlatFx(mzX, mzY, this.opts.flashColor, 5, 7, lift);
      } else {
        this.spawnFlatFx(mzX, mzY, this.opts.flashColor, 14, 4, lift);
        this.spawnFlatFx(mzX, mzY, this.opts.flashColor, 10, 8, lift);
        // Polish VR-09: the smoke was `#6B6355`, the one off-palette colour in
        // this file. `limestone.7` is the nearest entry a world colour may use
        // (CIEDE2000 5.81); `karst.3` is nearer (3.32) but terrain-only.
        this.spawnFlatFx(mzX, mzY, this.overlayColor(MUZZLE_SMOKE_KEY), 7, 18, lift);
      }
    }
  }

  /**
   * How long one shot should hold `firingTimer` -- in seconds, or `null`
   * when nothing loaded for this type declares a `fire` clip at all (leave
   * whatever the latch already held; there is no duration to write).
   *
   * GH-148, the whole of it. Pixi has one answer to this question because it
   * has one asset: a sprite sheet. This backend has two, and the latch has
   * to come from WHICHEVER ONE IS DRAWING THE UNIT -- because `firingTimer`
   * is not one shared read. `updateUnits` reads it for a BILLBOARD entity
   * (and `continue`s past every mesh type before it gets there),
   * `updateMeshUnits` reads it for a skinned infantry mesh, and
   * `updateVehicleMeshes` reads it for a rigid vehicle mesh. A given entity
   * is drawn by exactly one of the three, so sizing the latch from that same
   * one is not a preference, it is the only self-consistent choice.
   *
   * It was previously always the sprite's, and on a billboard "firing" is a
   * single muzzle-flash frame: every infantry sheet that ships declares
   * `fire` as 1 frame @ 12 fps, a 0.083 s latch. The mesh clips are 3-6x
   * longer (0.250 s on `inf_squad`/`militia_cell`, 0.500 s on
   * `meshy_soldier`/`sarim_rifles`). A rifle at 320 rpm fires every 0.188 s,
   * so a mesh figure latched for 0.083 s played 17% of its fire clip,
   * `resolveClip` dropped it to `idle`, and the next shot restarted it from
   * frame 0 -- a pose snapping back and forth 5.3 times a second, which is
   * what the project lead saw as "infantry goes up and down when shooting."
   * The bob was never in the animation: the rigs are vertically flat in
   * `fire` to within 0.00006 m, exactly as `teams.py`'s `_standing_posture`
   * requires.
   *
   * The clip's OWN duration, rather than "hold until the next shot", is
   * what makes a slow weapon still settle: a 3 rpm ATGM fires every 20 s and
   * its figure returns to idle after its clip, instead of standing in a
   * firing pose for twenty seconds.
   *
   * Both mesh maps are consulted, in `updateUnits`' own precedence order
   * (infantry template, then vehicle) -- a type is never in both, and one
   * lookup covering both classes is deliberate: a second copy of this rule
   * living in a vehicle-shaped variant is exactly the shape
   * `units/mesh-clip.ts`'s own top comment records this project having been
   * bitten by. No shipped vehicle GLB declares any clip today, so the
   * vehicle arm changes nothing until one does.
   *
   * The sprite remains the fallback, not a legacy branch: it is the right
   * answer for a billboard type (unchanged -- `?renderer=pixi` has no mesh
   * path at all), and it is also the right answer for a mesh type whose GLB
   * never authored `fire` (`at_team`, `atgm_cell`, `digger_crew`,
   * `mortar_crew` today), where `applyMeshClip` resolves the pose to `idle`
   * regardless and the latch value is unobservable.
   */
  private fireLatchSeconds(unitTypeId: string, side: number): number | null {
    // Variant 0 stands for the whole type. The latch is a per-TYPE duration
    // (`firingTimer` is keyed by entity but sized once, here, from the type),
    // and the only multi-variant type is `civilians`, whose four figures
    // authored no `fire` clip at all and never will -- so `[0]` is either the
    // one template a type has, or one of four that agree on having no `fire`.
    // A future multi-variant COMBAT type whose variants disagreed on clip
    // length would need this to become a per-entity read; it would also need
    // a reason to disagree, which is why this is a comment and not machinery.
    const meshFire =
      this.meshUnitTemplates.get(unitTypeId)?.[0]?.clips.get('fire') ??
      this.vehicleMeshTemplates.get(this.vehicleTemplateKey(unitTypeId, side))?.clips.get('fire');
    // A zero-length clip is degenerate art, not a request for a zero latch
    // (which would mean "never firing"): treat it like an absent one and
    // fall through, the same leniency `fps > 0` already gives the sprite.
    if (meshFire && meshFire.duration > 0) return meshFire.duration;

    return null;
  }

  /**
   * The `strike` case. F-Q8: the sim's `profile` picks the look. Profile 0 (a
   * precision strike) keeps the air-strike scatter ported from
   * `renderer.ts:833-846`: 18 puffs around the impact point, positioned by the
   * SAME deterministic per-sample hash Pixi used (`tileHash`). Profile 1
   * (`FS_MORTAR_BARRAGE`, one round of a barrage) lands as a mortar shell --
   * burst, light, shake, hit-stop, crater and scorch at a mortar bomb's own
   * `impactPower` -- and draws none of the 18 puffs. Any other profile reads as
   * a precision strike.
   */
  private onStrike(e: { x: Fx; y: Fx; tick: number; profile: number }): void {
    const sx = fx.toNumber(e.x);
    const sy = fx.toNumber(e.y);
    // GH-748: a round re-anchors the aircraft flying for its call, so the
    // one-tick gap between the click and the applied command never shows.
    this.supportAircraft.onStrike(e.profile, e.tick, sx, sy);
    // GH-1197: each call draws its class's two-part ring at the sim's own splash for that profile
    // (`FIRE_SUPPORT`, read, never copied): the barrage round 1.0 inner / 1.25 outer, the strike 2.0 / 3.2.
    if (e.profile === FS_MORTAR_BARRAGE) {
      const ring = munitionForSupport('mortar_barrage', fx.toNumber(FIRE_SUPPORT[FS_MORTAR_BARRAGE].splash));
      this.spawnSupportImpact(BARRAGE_IMPACT_EMITTER_ID, sx, sy, BARRAGE_IMPACT_POWER, ARRIVAL_ELEVATION_DEG.mortar, e.tick, BARRAGE_SCORCH_TILES, ring);
      this.cutSupportHoles(ring, sx, sy, e.tick);
      return;
    }
    const scorch = strikeScorchRadius(this.retained.elevationLevels, this.sim.width, this.sim.height, sx, sy);
    const ring = munitionForSupport('air_strike', fx.toNumber(FIRE_SUPPORT[FS_AIR_STRIKE].splash));
    this.spawnSupportImpact(AIR_STRIKE_IMPACT_EMITTER_ID, sx, sy, AIR_STRIKE_IMPACT_POWER, ARRIVAL_ELEVATION_DEG.bomb, e.tick, scorch, ring);
    this.cutSupportHoles(ring, sx, sy, e.tick);
  }

  /**
   * GH-748: one fire-support detonation -- a barrage round or the air strike.
   * `spawnShellLandingAt`'s four calls (burst, light, shake, hit-stop) through
   * the call's OWN emitter at its own power, then the crater and scorch at the
   * approved radii rather than the `0.15 + power` rule, which would put a
   * 0.95-tile crater under a mortar round.
   *
   * The ground marks are world state, so they are stamped even while `quiet`
   * (a seat catching up on a log); everything else is a one-shot burst and is
   * dropped then (`quiet.ts`: `strike` is no longer burst-only).
   *
   * Without its emitter nothing but the marks is thrown -- no light, no
   * shake, no ring -- which is what makes an unregistered emitter read as 0
   * on the `support-blast` toggle rather than as a smaller blast.
   *
   * GH-1197: `ring` is the call's munition; its two-part ring replaces the
   * strike's single 2.2-tile ring (GH-748), and the barrage round gains one.
   */
  private spawnSupportImpact(
    emitterId: string,
    tx: number,
    ty: number,
    power: number,
    arrivalDeg: number,
    tick: number,
    scorchTiles: number,
    ring: Munition | null
  ): void {
    // GH-1892: the call's own class sizes the crater (the barrage round a mortar's, the strike a bomb's).
    if (ring !== null) this.stampCrater({ cls: ring.cls, x: tx, y: ty, bearingRad: null, elevationDeg: arrivalDeg, salt: tick });
    this.stampGroundDecal(this.persistentStamp('scorch', tx, ty, scorchTiles));
    if (this.quiet) {
      // GH-1197 P2: a catch-up places the call's debris at rest, like the marks; the ring is a burst and is not drawn.
      this.spawnReachFx(ring, tx, ty);
      return;
    }
    const em = this.emitterLibrary.byName(emitterId);
    if (em === null) return;
    // GH-1197: the call's two-part ring and its debris.
    this.spawnReachFx(ring, tx, ty);
    const yawTurns = tileHash(Math.floor(tx), Math.floor(ty));
    this.spawnCollapseFx(emitterId, tx, ty, power, yawTurns, 0, ring !== null && munitionRow(ring.cls).jets !== undefined, ring?.cls ?? null);
    const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, tx, ty);
    const light = blastLightSpec(em, power);
    if (light) {
      this.flashLights.spawn(
        tx,
        ty,
        worldY,
        light,
        this.overlayColor(light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK),
        SUPPORT_BLAST_TAG
      );
    }
    this.shakeState = pushShake(this.shakeState, blastShake(em, power), tx, ty);
    this.hitStop = requestHitStop(this.hitStop, blastHitStopMs(em, power));
  }

  /**
   * `Renderer.supportCalled` (`api.ts`, GH-748): the app accepted a
   * fire-support call at (x, y), tiles, on sim tick `tick`. A barrage or an
   * air strike starts its aircraft; the smoke screen and the drone sweep fly
   * nothing. The aircraft come from the friendly side: the centroid of the
   * viewer's living ground units, or a fixed default when there are none.
   * Returns the plan it built (GH-782), the same object the aircraft re-anchor
   * on, for the app to hand to the audio. Presentation only -- nothing here
   * reaches the sim.
   */
  supportCalled(call: string, x: number, y: number, tick: number): SupportAirPlan | null {
    const kind = supportAirKind(call);
    if (kind === null) return null;
    const st = this.sim.state;
    let sumX = 0;
    let sumY = 0;
    let n = 0;
    for (let i = 0; i < this.snapshottedCount; i++) {
      if (st.alive[i] === 0 || !isOwnSide(st.side[i], this.viewer)) continue;
      if (this.sim.unitTypes[st.typeIdx[i]].isAir) continue;
      sumX += this.curX[i];
      sumY += this.curY[i];
      n++;
    }
    return this.supportAircraft.call(kind, tick, x, y, n > 0 ? sumX / n : null, n > 0 ? sumY / n : null);
  }

  /** GH-748: loads the support aircraft's two meshes (`main.ts`, after the
   *  first frame, on a mission that can call fire support). */
  async loadSupportAircraftMeshes(heliUrl: string, jetUrl: string): Promise<void> {
    this.supportAircraft.decoder = this.imageDecoder;
    await this.supportAircraft.load(heliUrl, jetUrl);
    // L1 (GH-943): aircraft take the unit dielectric class throughout (their metal parts are not tagged).
    this.adoptEnvironment(this.supportAircraft.materials(), 'unitDielectric');
  }

  /** GH-748: what the support layers hold right now (a harness read). */
  debugSupport(): { flights: number; heli: boolean; jet: boolean; warm: boolean; rings: number; lights: number } {
    return {
      flights: this.supportAircraft.flightCount,
      warm: this.supportAircraft.isWarm,
      ...this.supportAircraft.ready,
      rings: this.blastRings.liveCount,
      lights: this.flashLights.countTagged(SUPPORT_BLAST_TAG),
    };
  }

  /**
   * The `tunnelCollapsed` case, ported from `renderer.ts:903-935`: a handful
   * of sample points along the route's length, each spawning the
   * `tunnel_collapse` emitter set (`spawnCollapseFx`) or, if no emitter set
   * is loaded, the same flat-puff fallback structure/tunnel collapse share
   * in Pixi.
   */
  private onTunnelCollapsed(tunnel: number, tick: number): void {
    const len = fx.toNumber(this.sim.tnLength[tunnel]);
    const samples = Math.max(2, Math.min(6, 1 + Math.round(len / 2.5)));
    for (let s = 0; s < samples; s++) {
      const d = fx.from((len * s) / (samples - 1));
      const [px, py] = this.sim.tunnelPointAt(tunnel, d);
      const tx = fx.toNumber(px) + 0.5;
      const ty = fx.toNumber(py) + 0.5;
      // N1b task 13 (R-N14 leak 3): in a versus room only the samples the
      // seat can see throw their burst -- a route has no owner side, so none
      // is the seat's own. Single-player throws every sample, as before.
      if (!hostileEffectVisible(this.versus, false, this.isVisible(tx, ty))) continue;
      if (!this.spawnCollapseFx('tunnel_collapse', tx, ty)) {
        for (let k = 0; k < 4; k++) {
          const a = tileHash(k * 7 + tunnel + s * 5, k * 13 + tick);
          const b = tileHash(k * 31 + tick + s * 17, k * 3 + tunnel);
          this.spawnFlatFx(tx + (a - 0.5) * 2, ty + (b - 0.5) * 2, this.opts.nearMissColor, 8 + a * 8, 22 + Math.floor(a * 12));
        }
      }
    }
  }

  /**
   * A collapse's debris and dust bloom -- `structure_collapse` for a
   * building, `tunnel_collapse` for a route's vent. Invoked from
   * `onTunnelCollapsed` for the latter, and (Task B4.3) directly from
   * `onEvents`'s `structureDestroyed` case for the former -- see that
   * branch's own comment; a destroyed building now throws the same burst
   * a route's vent does, with the same flat-puff fallback. Ported from
   * `renderer.ts:330-342` (`PixiRenderer.spawnCollapseFx`). Returns false
   * when no emitter set is loaded, exactly like Pixi, so the caller can
   * fall back to flat puffs.
   *
   * `power`/`yawTurns` feed the explosion-burst AND smoke-plume meshes
   * (default to 1/0, exercised only by a caller that actually has a
   * size/variety signal to offer -- today, only the `structureDestroyed`
   * case below; `onTunnelCollapsed` never passes either, which is fine,
   * since `tunnel_collapse.json` never marks a layer `mesh_burst` or
   * `mesh_plume` -- see `units/explosion-burst.ts`'s own top comment for
   * why that attachment is `structure_collapse`-only). Both meshes are
   * spawned from the SAME event, at the SAME instant, with the SAME power/
   * yaw -- verified live (this task's report) that the pairing reads as one
   * coherent detonation-then-smoke sequence rather than fighting: the
   * plume's own rise envelope (`smokePlumeRiseEnvelope`) keeps it barely
   * visible for its first fraction of a second, so the burst's near-instant
   * flash is what actually catches the eye first, with the column visibly
   * climbing past it as the fireball fades -- an emergent sequencing from
   * each effect's own envelope shape, not an explicit spawn-time delay.
   */
  private spawnCollapseFx(id: string, bx: number, by: number, power = 1, yawTurns = 0, liftWu = 0, jetsShape = false, munitionCls: MunitionClassId | null = null): boolean {
    if (!this.particleSystem) return false;
    const em = this.emitterLibrary.byName(id);
    if (!em) return false;
    const prio = em.budget_priority ?? 1;
    // Defilade T4 (D6): an emitter with a `flipbook` recipe (today
    // `shell_impact`) hands its fireball, column and smoke discs to the
    // flipbook once the atlases are in; the shards stay. One with none --
    // `structure_collapse`, `tunnel_collapse`, `demolition_blast` -- runs the
    // loop below exactly as before.
    const full = this.classColumnRecipe(id, this.flipbookRecipeOf(em), munitionCls);
    // GH-1918: a landing that throws ejecta jets reshapes the recipe's body around them (`jetsBody`).
    const recipe = full && jetsShape ? jetsBody(full, undefined, munitionCls !== null ? munitionRow(munitionCls).jets?.body : undefined) : full;
    if (recipe && !this.quiet) {
      const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, bx, by);
      // `liftWu` (GH-709, an airburst) raises the whole recipe; 0 for every
      // other caller, which is the shipped call.
      if (liftWu === 0) this.flipbook.spawnRecipe(recipe, bx, worldY, by, power);
      else this.flipbook.spawnRecipe(recipe, bx, worldY + liftWu, by, power, 0, worldY);
    }
    for (const layer of em.particles) {
      if (recipe && flipbookSupersedes(layer)) continue;
      // A layer marked mesh_burst is superseded by the pooled, modelled
      // explosion-burst mesh once one has loaded (`ExplosionBurstManager
      // .ready`, set only on the mesh path -- the default on `three`, and
      // never under `&nomesh`, which skips the GLB) -- the identical
      // `mesh_flash`/`onFire` contract, see `units/explosion-burst.ts`'s
      // own top comment.
      if (layer.mesh_burst && this.explosionBursts.ready) {
        const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, bx, by);
        this.explosionBursts.spawn(bx, worldY + liftWu, by, yawTurns, power, EXPLOSION_BURST_DEFAULT_DURATION_MS);
        continue;
      }
      // The `mesh_burst` sibling, for the multi-second smoke AFTERMATH --
      // see `units/smoke-plume.ts`'s own top comment.
      if (layer.mesh_plume && this.smokePlumes.ready) {
        const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, bx, by);
        this.smokePlumes.spawn(bx, worldY, by, yawTurns, power, SMOKE_PLUME_DEFAULT_DURATION_MS);
        continue;
      }
      const fxLayer = fxLayerIndex(em.layer, layer.additive ?? false);
      // Straight up from the footprint centre; the spec's 360-degree cone
      // and the presentation PRNG inside spawn() do the scattering.
      this.particleSystem.spawn(layer, bx, by, 0.25, 1, prio, fxLayer);
    }
    return true;
  }

  /** GH-1962: `recipe` with the class's own column rise (`withClassColumn`), cached per `emitter:class`; the recipe itself when either is null. */
  private classColumnRecipe(emitterId: string, recipe: readonly FlipbookLayerSpec[] | null, cls: MunitionClassId | null): readonly FlipbookLayerSpec[] | null {
    if (recipe === null || cls === null) return recipe;
    const key = `${emitterId}:${cls}`;
    let out = this.classColumnRecipes.get(key);
    if (out === undefined) {
      out = withClassColumn(recipe, munitionRow(cls));
      this.classColumnRecipes.set(key, out);
    }
    return out;
  }

  /**
   * Defilade T4: the emitter's `flipbook` recipe when the flipbook can draw
   * it (both atlases bound), else null -- and null is the caller's cue to run
   * the pre-flipbook path, so an atlas still in flight (or one that failed)
   * never leaves an event drawing nothing.
   */
  private flipbookRecipeOf(em: EmitterSpec | null | undefined): readonly FlipbookLayerSpec[] | null {
    const recipe = em?.flipbook;
    return recipe && recipe.length > 0 && this.flipbook.ready ? recipe : null;
  }

  /**
   * A single-colour, non-authored puff, routed through the SAME
   * `ParticleSystem` pool and draw path every real emitter uses -- not a
   * second FX mechanism. Pixi's equivalent (`renderer.ts`'s `Puff`
   * interface/array, `this.puffs`) is a flat, FRAME-counted circle drawn
   * directly on a `Graphics`, with its own growth formula (`r * (1.4 -
   * ttl/14)`, `renderer.ts:2605`) that has no equivalent in
   * `ParticleSystem`'s 0..1-normalised, TIME-based curve model.
   * `size_over_life`/`alpha_over_life` below reproduce the SHAPE of that
   * effect (a small puff that grows while it fades) rather than its exact
   * numbers -- an approximation, not a pixel-identical port; see this
   * task's report for why an exact port was not attempted (the two curve
   * models are not commensurable without either changing `ParticleSystem`,
   * which is barred this task, or adding a second, incompatible FX
   * mechanism just for these fallback cases).
   *
   * `lifetimeFrames` matches Pixi's own `ttl` values directly ("frames at a
   * nominal 60Hz", the same convention `tracers.ts`'s own
   * `TRACER_LIFETIME_S` documents) so every call site above can reuse
   * Pixi's literal numbers unchanged rather than re-deriving them.
   *
   * `magnitude` is fixed at `FLAT_FX_MAGNITUDE` so `radiusPx` becomes the
   * drawn radius directly (see that constant's own doc comment); `priority`
   * is `0`, the LOWEST possible -- `ParticleSystem.freeSlot`
   * (`vfx/particles.ts:88-103`) recycles the LOWEST-priority live particle
   * first when the pool is full, so `0` is the one value that guarantees a
   * fallback puff is always the first thing evicted under pool pressure,
   * never an authored emitter's own particle (every shipped emitter's
   * `budget_priority` is >= 1, `fire_small_arms.json`'s own floor). A
   * non-zero priority here would have the OPPOSITE effect from what it
   * reads as: `fire_small_arms` (1) and `fire_hmg` (2) -- the two commonest
   * weapon classes in a firefight -- and any other priority-1 emitter would
   * all rank BELOW it and be evicted in ITS favour instead. Always spawns
   * on `FX_LAYER_BELOW`, matching Pixi's `puffs` -- they draw on `fxG` (the
   * below layer) unconditionally, never `fxAboveG`.
   */
  private spawnFlatFx(x: number, y: number, color: string, radiusPx: number, lifetimeFrames: number, liftWu = 0): void {
    if (!this.particleSystem) return;
    const spec: ParticleSpec = {
      count: 1,
      lifetime_ms: (lifetimeFrames / 60) * 1000,
      size_px: radiusPx,
      size_over_life: [0.5, 1.2],
      alpha_over_life: [0.85, 0],
      color_over_life: [color],
    };
    this.particleSystem.spawn(spec, x, y, 0, FLAT_FX_MAGNITUDE, 0, FX_LAYER_BELOW, 0, 0, undefined, 1, liftWu);
  }

  /** The emitter a moving vehicle trails, by name (GH-871 P4: the rain swaps it; `theme-identity.test.ts` pins it). */
  private vehicleMoveEmitterName(): string {
    // Rain throws mud, not dust (R-13): low, short, `mud.2`. By NAME, like the
    // dust: nothing dispatches by the `vehicle_move` trigger.
    return this.opts.weather === 'rain' ? 'vehicle_mud' : 'vehicle_dust';
  }

  /**
   * Vehicle-only ambient VFX: dust while moving, thin engine exhaust while
   * idle. Three-only, by design -- see `units/vehicle-fx.ts`'s top comment
   * for the full "no Pixi counterpart owed" reasoning, and `vfx/emitters.ts`
   * `byName`'s own doc comment for why an ambient effect like this is
   * dispatched from the renderer's own per-frame read rather than a sim
   * event: idling (and moving) is not an event and must not become one.
   *
   * Called once a frame, straight from `frame()`, over every LIVING entity
   * -- not folded into `updateUnits`/`updateVehicleMeshes` the way a
   * per-draw-path effect might be, because a vehicle's speed and facing
   * (`entitySpeed`, `curX`/`curY`, `state.facing`) are the SAME regardless
   * of which of those two paths currently draws it, and this way there is
   * exactly one place that decides "is this vehicle moving", not one copy
   * per draw path that could disagree.
   *
   * WHERE a puff spawns is the one thing that does depend on the draw path
   * (WP-A1.3, R-O). A mesh vehicle's anchor is the hull `updateVehicleMeshes`
   * DREW this frame -- `entity.root.position`, read back, never recomputed:
   * the weight model's lag and the recoil shove included -- so the plume comes
   * off the hull the player sees rather than leading it by up to a tick of
   * travel plus the lag. `updateVehicleMeshes` runs just before this in
   * `frame()`, so that position is this frame's. A vehicle with no mesh
   * entity (a billboard type, `&nomesh`) keeps `curX`/`curY`, exactly as
   * before. For a vehicle the sim reports stationary and that is not
   * recoiling the two are the same number to the bit: its interpolation is
   * its sim position and its lag is forced to zero.
   *
   * HOW OFTEN dust spawns is `vehicleDustIntervalMs(speed, accelFraction)`
   * (`units/vehicle-fx.ts`): the sim's own tick-exact speed, and the weight
   * model's launch signal from `updateVehicleMeshes` this frame
   * (`vehicleWeightAccel`, 0 for anything it does not step).
   *
   * `!type.isSoft` is this file's own established vehicle test (see
   * `onFire`'s "rather than Pixi's `!type.isSoft`" comment above, and
   * `unitOverlayRadiusPx(type.isSoft)` in `updateOverlays`) -- true for
   * every rifle squad, team and demo squad, false for every tank/APC/
   * dozer, so infantry never reaches either spawn call below. A hull under
   * `SOFT_ARMOR_LIMIT` (30 mm front) is SOFT and is skipped by the
   * `if (type.isSoft) continue` below: the `technical` (front armour 15) is
   * soft, so it never sprays dust or mud.
   *
   * Reads only `Sim.state.alive`/`typeIdx`/`facing` (read-only, per
   * invariant 4) plus this class's own presentation arrays. Writes nothing
   * back to `Sim`.
   *
   * ## THE CEILING IS LOAD-BEARING, and leaving it off cost a CI coin flip
   *
   * The two accumulators below are fed `frameDtMs(dtMs)`, not the raw
   * `dtMs`, and that one call is the whole of GH "the vehicle repaint
   * control drifts". Until 2026-09-18 this was the ONE elapsed-time reader
   * in `frame()` that did not go through the shared clamp, while the
   * particle AGEING those spawns feed (`updateFx`) always has -- so a single
   * long frame aged every live particle by 100 ms and banked seconds of
   * fresh emission at the same time.
   *
   * What that bought, measured on `?sandbox=beit_sahwan_outskirts` through
   * the visual gate's own protocol (frame loop frozen, `frame(1, 0)`
   * repaints): boot and the 1 s settle left `vehicleExhaustAccumMs` at
   * **5607.9 ms** for every one of the seven stationary vehicles -- eleven
   * intervals of credit, accrued from a handful of real frames whose `dtMs`
   * were hundreds to thousands of milliseconds -- and `__lions.step(140)`,
   * which repaints once with `lastFrameMs`, took it to **11198.3**. The
   * accumulator spends ONE interval per call, so the next **22 consecutive
   * ZERO-TIME repaints each spawned 7 exhaust puffs** (7, 14, 21 ... 161
   * spawns) before the backlog fell under 500 and the scene finally stood
   * still. That is what the gate photographed: 78-126 scattered pixels
   * around the vehicles, 0.00025 falling to 0.00011 as each fresh puff
   * landed on the same spot as the last and the compositing saturated --
   * decaying, never reaching zero, on a budget of 0.00036.
   *
   * With the clamp the accumulator can never hold more than one interval:
   * it starts a frame below its interval, gains at most
   * `FRAME_DT_CEILING_MS` (100, under every interval either accumulator can
   * be asked for), and a spawn takes a whole interval back off it. So a
   * repaint handed 0 ms adds nothing, crosses nothing and spawns nothing --
   * which is also the only reading that makes the gate's layer toggles
   * measure the layer.
   *
   * A SPEED-DRIVEN dust interval needs two more lines to keep that true,
   * because the interval itself can now shrink between two calls -- a
   * vehicle speeding up, or a launch surge starting -- and credit banked
   * against the old, longer interval would otherwise be worth several puffs
   * under the new one:
   *  - a call with no elapsed time never spawns dust, whatever the
   *    accumulator holds. The one moment the interval moves while the clock
   *    does not is a blast's hit-stop, when `frame()` passes 0 here while the
   *    sim keeps ticking underneath and `entitySpeed` changes;
   *  - after a spawn, whole intervals of credit left over are dropped
   *    (`%`), so one frame buys at most one puff and the accumulator ends
   *    below its interval again.
   * Neither ever acts at a constant interval: there the accumulator already
   * ends every call below it.
   *
   * It is the right behaviour for a player quite apart from the gate: a
   * 5-second load frame used to buy eleven puffs' worth of exhaust, dribbled
   * out one per FRAME over the next fifth of a second, which is a burst of
   * smoke triggered by a slow frame rather than by elapsed time.
   */
  private updateVehicleAmbientFx(dtMs: number): void {
    if (!this.particleSystem) return;
    const dust = this.emitterLibrary.byName(this.vehicleMoveEmitterName());
    const exhaust = this.emitterLibrary.byName('vehicle_exhaust');
    const wash = this.emitterLibrary.byName('rotor_wash');
    if (!dust && !exhaust && !wash) return;

    const st = this.sim.state;
    const n = this.snapshottedCount;
    // The shared ceiling, never the raw `dtMs` -- see this method's own
    // "the ceiling is load-bearing" section.
    const dt = this.frameDtMs(dtMs);

    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 0) continue;
      const type = this.sim.unitTypes[st.typeIdx[i]];
      if (type.isSoft) continue;

      const speed = this.entitySpeed[i];

      // An air unit throws rotor wash instead of road dust and idle exhaust;
      // `updateRotorWash` emits it, after the particle step (see there).
      if (wash && type.isAir) {
        this.exhaustSlot[i] = -1;
        this.vehicleDustAccumMs[i] = 0;
        continue;
      }

      const moving = nextVehicleMoving(this.vehicleMoving[i] === 1, speed);
      this.vehicleMoving[i] = moving ? 1 : 0;
      const facingNorm = fx.toNumber(st.facing[i]);

      if (moving) {
        // Entering (or continuing) motion cancels any exhaust already owed
        // -- the hysteresis in nextVehicleMoving guarantees this branch and
        // the one below are mutually exclusive per entity per frame, so
        // this is strictly resetting a clock the idle branch will not run
        // this frame, not racing it.
        this.exhaustSlot[i] = -1;
        if (!dust) continue;
        this.vehicleDustAccumMs[i] += dt;
        const interval = vehicleDustIntervalMs(speed, this.vehicleWeightAccel[i]);
        // No elapsed time, no dust -- see "a speed-driven dust interval" above.
        if (dt <= 0 || this.vehicleDustAccumMs[i] < interval) continue;
        this.vehicleDustAccumMs[i] = (this.vehicleDustAccumMs[i] - interval) % interval;
        // A versus seat sees no dust from a vehicle hidden from it (N1a final
        // review); the clock above is spent either way. Never in single-player.
        if (this.hiddenFromViewer(i)) continue;

        const drawn = this.vehicleMeshEntities.get(i)?.root.position;
        const anchor = vehicleFxAnchor(
          drawn ? drawn.x : this.curX[i],
          drawn ? drawn.z : this.curY[i],
          facingNorm,
          VEHICLE_DUST_OFFSET_TILES
        );
        const magnitude = vehicleDustMagnitude(speed);
        const prio = dust.budget_priority ?? 2;
        for (const layer of dust.particles) {
          const fxLayer = fxLayerIndex(dust.layer, layer.additive ?? false);
          this.particleSystem.spawn(layer, anchor.x, anchor.y, anchor.dirTurns, magnitude, prio, fxLayer);
        }
      } else {
        // Idle exhaust is emitted by `updateIdleExhaust`, on the sim clock.
        this.vehicleDustAccumMs[i] = 0;
      }

      // Pivot dust (GH-1207): a tracked hull turning on the spot throws dust
      // at both track ends even though it is not translating -- the moving
      // branch above gives it none, since it ramps off translation speed.
      // Read from the weight model's smoothed yaw rate (stepped just above,
      // in `updateVehicleMeshes`), gated on a real turn with translation
      // about 0 and a tracked hull. A wheeled hull cannot pivot, and a parked
      // one has no yaw, so both read 0 and spawn nothing.
      if (dust) {
        const pivot = pivotDustMagnitude(speed, this.vehicleWeight.smoothedYawRate[i], trackKindFor(type.id) === 'tracked');
        if (pivot > 0 && !this.hiddenFromViewer(i)) {
          const prio = dust.budget_priority ?? 2;
          const centers = trackStampCenters(this.curX[i], this.curY[i], facingNorm, 'tracked');
          // Dust off each flank as the tracks counter-rotate -- the same two
          // perpendicular directions the churn's pivot clods use.
          for (let k = 0; k < centers.length; k++) {
            const c = centers[k];
            const dirTurns = (facingNorm + (k === 0 ? 0.25 : 0.75)) % 1;
            for (const layer of dust.particles) {
              const fxLayer = fxLayerIndex(dust.layer, layer.additive ?? false);
              this.particleSystem.spawn(layer, c.x, c.y, dirTurns, pivot, prio, fxLayer);
            }
          }
        }
      }
    }
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return worldToScreenThree(wx, wy, this.camera, { width: this.width, height: this.height });
  }
  /**
   * Bugfix: `screenToWorldThree` now carries the same elevation correction
   * `PixiRenderer.screenToWorld` has always had (`renderer.ts:951-971`) --
   * this is where that correction's inputs actually come from, exactly the
   * way `unitsInScreenRect` below already threads `this.retained.elevation`/
   * `sim.width`/`sim.height` through for the opposite (world-to-screen)
   * direction. `Renderer.screenToWorld(px, py)`'s own signature is
   * unchanged -- no `lift` parameter reaches this seam, per Phase B2's
   * outcome doc -- the correction lives entirely below it, inside
   * `screenToWorldThree` itself, using data this class already retains.
   */
  screenToWorld(px: number, py: number): { x: number; y: number } {
    return screenToWorldThree(
      px,
      py,
      this.camera,
      { width: this.width, height: this.height },
      this.retained.elevation,
      this.sim.width,
      this.sim.height
    );
  }

  /**
   * The standing structure whose DRAWN volume this pixel shows, or -1 (WP-P4,
   * PA-14) -- `structure-pick.ts`'s top comment has the defect and the rule.
   * Each box is as big as what this renderer draws there: the standing
   * mesh's measured size (`buildingMeshBounds`, the numbers the collapse
   * shroud is sized from) where a mesh clone stands, else the extruded wall.
   */
  structureAtScreen(px: number, py: number): number {
    const st = this.sim.structures;
    const boxes = structureBoxes(this.sim, this.retained.elevation, (s) => {
      const type = this.sim.structureTypes[st.typeIdx[s]];
      const w = st.maxX[s] - st.minX[s] + 1;
      const d = st.maxY[s] - st.minY[s] + 1;
      const bounds = this.hasIdleMesh(s) ? this.drawnBuildingSize(s) : undefined;
      if (!bounds) return { width: w, height: type.heightPx * WORLD_Y_PER_LIFT_PIXEL, depth: d };
      // A per-tile run turns a quarter to follow its neighbours, so its
      // measured x/z are not this tile's; it is one tile and low either way.
      if (type.perTile) return { width: w, height: bounds.y, depth: d };
      // The same rule the collapse shroud is sized by: never smaller than
      // the footprint, as big as the mesh where the mesh is bigger.
      return { width: Math.max(w, bounds.x), height: bounds.y, depth: Math.max(d, bounds.z) };
    });
    return structureAtScreenThree(
      px,
      py,
      this.camera,
      { width: this.width, height: this.height },
      boxes,
      this.retained.elevation,
      this.sim.width,
      this.sim.height
    );
  }

  // --- queries. The line is between *inventing* an answer and *reporting the
  //     current state truthfully*, not between "implemented" and "not".
  /**
   * Nearest living, surfaced unit within `radiusTiles` of a world point, or
   * -1. `wx`/`wy` are already world coordinates -- the caller
   * (`main.ts:928`) converts screen to world via `screenToWorld` first, so
   * this is plain arithmetic over `curX`/`curY`, not a projection. See
   * `units/pick.ts`'s own doc comment for the full ruling.
   */
  pickUnit(wx: number, wy: number, radiusTiles = 1.2): number {
    return pickUnitPure(
      wx,
      wy,
      this.curX,
      this.curY,
      this.sim.state.alive,
      this.sim.state.tunnelIn,
      this.snapshottedCount,
      radiusTiles,
      0,
      0,
      this.pickable,
      this.pickRadiusFloor,
      this.pickHull
    );
  }
  /**
   * E6 chunk B: a swarm is picked by its CLOUD, not by one drone. Whatever radius a pick asks for,
   * a swarm entity is hit anywhere within its cloud's radius (`spread_tiles / 2`, the ring's own
   * 0.75): a right-click's tight order radius (0.5) would otherwise miss an edge drone and an order
   * would land on the ground under the cloud. 0 for every other unit, so nothing else moves.
   */
  private readonly pickRadiusFloor = (i: number): number => {
    const swarm = this.sim.unitTypes[this.sim.state.typeIdx[i]].swarm;
    return swarm === null ? 0 : fx.toNumber(swarm.spread) / 2;
  };
  /**
   * GH-1007 P2: how many lift pixels unit `i` is drawn above its tile, for the pick and for box-select
   * (`units/pick.ts`'s `liftPx`): `AIR_LIFT_PX * airLiftFrac`, the pixel form of `airLiftY` and the same
   * two inputs, so a carrier settling onto its LZ is picked where it is drawn. 0 for every unit that is not
   * `isAir`, which is what keeps a ground unit's pick and box-select exactly as they were.
   */
  private readonly pickLiftPx = (i: number): number => {
    const st = this.sim.state;
    const type = this.sim.unitTypes[st.typeIdx[i]];
    return type.isAir ? airFlyingLiftPx(type.isAirCarrier) * airLiftFrac(st.airState[i], st.airTimer[i], 1) : 0;
  };
  /**
   * A ground vehicle is picked by its HULL, not its feet (the 4 Nov lead report: a right-click on an
   * enemy tank was an order on it about half the time, and the rest an attack-move to the ground,
   * which leaves a unit already firing on something else firing on it). `units/pick.ts` has the rule;
   * the footprints are the selection ring's own table. A type with no row is picked as before.
   */
  private readonly pickHull = hullPickFor(
    (i) => this.sim.unitTypes[this.sim.state.typeIdx[i]].id,
    (i) => this.curFacing[i]
  );
  /** GH-1741: `Renderer.insigniaReady` - the insignia's distance field has replaced the placeholder (or none was ever requested). */
  insigniaReady(): Promise<boolean> {
    return this.insigniaShared.ready();
  }

  /** E6 chunk B: `Renderer.swarmDrawn` - the swarm batches' own drawn count for entity `id`. */
  swarmDrawn(id: number): number {
    let n = 0;
    for (const batch of this.swarmBatches.values()) n += batch.drawnCount(id);
    return n;
  }

  /**
   * E6 chunk B, for the beam (chunk C): the world position of live member `slot` of swarm `id` as
   * drawn last frame, or false. The beam ends on slot `live - 1`, the member the next `struck`
   * removes, so the drone the beam is on is the drone that falls. A position, not a pixel: written
   * even for an entity fog hides, so the caller gates on its own visibility.
   */
  swarmMemberWorldPosition(id: number, slot: number, out: THREE.Vector3): boolean {
    const batches = this.swarmBatchList;
    for (let k = 0; k < batches.length; k++) {
      if (batches[k].memberWorldPosition(id, slot, out)) return true;
    }
    return false;
  }

  /** E6 chunk C: `Renderer.beamDrawn` - what the beam batch was handed last frame for this slot. */
  beamDrawn(id: number, slot = 0): BeamReadback | null {
    const bs = this.beamSlots.get(id * 2 + slot);
    if (!bs || !bs.rbLive) return null;
    // A copy: the slot's own record is rewritten in place every frame, a caller keeps what it read.
    const rb = bs.rb;
    return {
      origin: [rb.origin[0], rb.origin[1], rb.origin[2]],
      end: [rb.end[0], rb.end[1], rb.end[2]],
      ribbon: rb.ribbon,
      corePx: rb.corePx,
      coreAlpha: rb.coreAlpha,
      sheathPx: rb.sheathPx,
      sheathAlpha: rb.sheathAlpha,
      targetGlowTiles: rb.targetGlowTiles,
      lensGlowAlpha: rb.lensGlowAlpha,
      shimmerAmp: rb.shimmerAmp,
      focus: rb.focus,
      pulse: rb.pulse,
    };
  }

  /** E6 chunk C: `Renderer.beamShimmerSites` - the sites the fog pass was handed last frame. */
  beamShimmerSites(): number {
    return this.beamShimmerFed;
  }

  /** A left-click's unit -- `units/pick.ts`'s `pickUnitAtScreen` has the
   *  defect and the rule. `radiusTiles` absent is the left-click's own. */
  unitAtScreen(px: number, py: number, radiusTiles?: number): number {
    return pickUnitAtScreenPure(
      px,
      py,
      this.curX,
      this.curY,
      this.sim.state.alive,
      this.sim.state.tunnelIn,
      this.snapshottedCount,
      this.retained.elevation,
      this.sim.width,
      this.sim.height,
      this.camera,
      { width: this.width, height: this.height },
      this.pickable,
      radiusTiles,
      this.pickRadiusFloor,
      this.pickHull,
      this.pickLiftPx
    );
  }
  /**
   * Task B4.2: a real visibility query, replacing the unconditional `true`
   * B2/B3 shipped ("fog is B4," this class's own top comment used to say).
   * `./fog.ts`'s `isFogVisible` reads `this.fog` -- last written by
   * `recomputeFog`, at Pixi's own 5 Hz cadence -- and returns true only for
   * fog level exactly 2 (in sight right now), matching
   * `PixiRenderer.isVisible` (`renderer.ts:1193-1197`) bit for bit.
   *
   * It matters that this does not throw: `updateHover()` calls it once per
   * living hostile every rAF iteration, so a throw here was a 60 Hz stream of
   * expected errors -- which drowns the diagnostics this backend needs and
   * trains everyone to stop reading the console. `isFogVisible` itself never
   * throws (an off-map query is bounds-checked to `false`), so that
   * guarantee still holds with a real answer behind it.
   */
  isVisible(wx: number, wy: number): boolean {
    // A spectator's "both sides": every tile on the map is in sight. Off the map is still false.
    if (this.viewAll) return wx >= 0 && wy >= 0 && wx < this.sim.width && wy < this.sim.height;
    return isFogVisible(this.fog, this.sim.width, this.sim.height, wx, wy);
  }

  /** GH-954 W1: whose eyes this screen draws with. `0` and `1` are that SIDE's fog, exactly the draw gates a
   *  seat of that side has (the fog it reveals, the units it may see, the fire it may see); `'all'` is both
   *  sides with no veil. Presentation only: it reads and writes nothing the sim owns. Colours do not follow
   *  it (side A stays side A's colour), and a side's explored memory starts when it is first chosen. */
  setViewer(v: 0 | 1 | 'all'): void {
    this.viewAll = v === 'all';
    this.fogViewer = v === 'all' ? this.viewer : v;
    // The other side's explored ground is not this side's: start from nothing and recompute at once.
    this.fog = new Uint8Array(this.fog.length);
    if (this.fogPass) this.fogPass.uniforms.uRevealAll.value = this.viewAll ? 1 : 0;
    this.recomputeFog();
  }
  /** `isVisible` as a value, bound once at construction rather than
   *  re-closed per entity per frame -- `units/observed.ts` takes fog as a
   *  predicate so it can stay free of `ThreeRenderer`, and the three unit
   *  loops call it once per living entity. */
  private readonly fogVisibleAt = (wx: number, wy: number): boolean => this.isVisible(wx, wy);
  /** True when unit `i` is one this seat must not be shown through fog: in a
   *  versus room, anyone not its own whom the fog hides right now (network
   *  design §5.1). Always false in single-player, which keeps picking, the
   *  fire link and the charge rings exactly as they were. Reads `this.viewer`
   *  and `this.versus` at call time, so it is safe as a field initialiser. */
  private readonly hiddenFromViewer = (i: number): boolean =>
    this.versus &&
    !unitIsObserved(this.sim.state.side[i], this.fogViewer, this.curX[i], this.curY[i], this.fogVisibleAt);
  /** A unit the viewer may select: their own, or another they can see (§5.1).
   *  Every unit in single-player, as before. */
  private readonly pickable = (i: number): boolean => !this.hiddenFromViewer(i);
  /** True when any tile of structure `s`'s own footprint is in sight this
   *  frame. Asked by the versus integrity-bar gate; a footprint's bounding
   *  box can hold tiles that are not the structure's own, so each tile is
   *  checked against `structureAt` (`units/held-building.ts` has the same
   *  rule, pure, for the banner, the minimap and the HUD). */
  private structureInSight(s: number): boolean {
    const str = this.sim.structures;
    for (let y = str.minY[s]; y <= str.maxY[s]; y++) {
      for (let x = str.minX[s]; x <= str.maxX[s]; x++) {
        if (this.sim.structureAt(x, y) === s && this.isVisible(x + 0.5, y + 0.5)) return true;
      }
    }
    return false;
  }
  /** True when any tile of structure `s`'s bounding box is in sight this
   *  frame. `structureInSight`'s twin for a structure that has just DIED
   *  (N1b task 13, R-B15): `structureAt` answers -1 once a structure is dead,
   *  so that test would read every collapse as out of sight. The bounding box
   *  can hold a tile that was never the structure's own; a collapse that
   *  close to sight is near enough to it. */
  private footprintInSight(s: number): boolean {
    const str = this.sim.structures;
    for (let y = str.minY[s]; y <= str.maxY[s]; y++) {
      for (let x = str.minX[s]; x <= str.maxX[s]; x++) {
        if (this.isVisible(x + 0.5, y + 0.5)) return true;
      }
    }
    return false;
  }
  /** Whose side structure `s` is held by: its first living occupant's, or -1
   *  ("no side found", which every viewer reads as hostile). Read by the
   *  integrity bar (`updateOverlays`) and by a collapse's versus gate (N1b
   *  task 13); the banner reads the same rule in one pass for every building
   *  (`units/held-building.ts`'s `heldBuildings`). */
  private structureHolder(s: number): number {
    if (this.sim.structures.occupants[s] <= 0) return -1;
    const st = this.sim.state;
    const n = this.snapshottedCount;
    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 1 && st.garrisonedIn[i] === s) return st.side[i];
    }
    return -1;
  }
  /** Whether structure `s` is the viewer's own: held by its side, or one its
   *  side produces from (VR-03: the player's own never fills enemy red). */
  private structureIsOwn(s: number, holder: number = this.structureHolder(s)): boolean {
    return (this.sim.structures.occupants[s] > 0 && isOwnSide(holder, this.viewer)) || isOwnSide(this.sim.structureProducesFor(s), this.viewer);
  }

  /**
   * The held-building banners (lead ruling 2026-10-14, `units/garrison-
   * banner.ts`): one per building held by the viewer's own side, and one per
   * building held by anyone else ONLY while a tile of it is in sight
   * (`units/held-building.ts`) -- in single-player as in a versus room. The
   * held badge this replaced was gated only in a room, so a campaign player
   * read an enemy garrison off the dark.
   *
   * Re-derived only when its inputs moved: the tick (garrisons change on a
   * tick), the fog array (`recomputeFog` replaces it, 5 Hz), the team
   * colours (`setTeamColors` swaps `opts`, VR-01) or the set of loaded
   * spots. A zero-time repaint changes none of them and uploads nothing.
   */
  private updateGarrisonBanners(): void {
    const key = this.bannerKey;
    const colors = this.opts.teamColors;
    if (
      key.tick === this.sim.tickCount &&
      key.fog === this.fog &&
      key.colors === colors &&
      key.spots === this.bannerSpots.size
    ) {
      this.garrisonBanners.update(this.bannerEntries);
      return;
    }
    this.bannerKey = { tick: this.sim.tickCount, fog: this.fog, colors, spots: this.bannerSpots.size };
    const entries = this.bannerEntries;
    let n = 0;
    for (const b of heldBuildings(this.sim, this.snapshottedCount)) {
      if (!heldShown(this.sim, b, this.fogViewer, this.fogVisibleAt)) continue;
      const at = this.standingPositionOf(b.s);
      const spot = this.bannerSpots.get(this.sim.structureTypes[this.sim.structures.typeIdx[b.s]].id);
      if (!at || !spot) continue;
      const slot = entries[n] ?? { s: -1, matrix: new THREE.Matrix4(), hex: '' };
      slot.s = b.s;
      bannerMatrix(spot, at, this.buildingFitFor(b.s), slot.matrix);
      slot.hex = colors[colorSlot(b.holder, this.viewer)];
      entries[n++] = slot;
    }
    entries.length = n;
    this.garrisonBanners.update(entries);
  }
  /**
   * Living units whose projected FEET fall inside a screen-space rect --
   * box-select's answer. A genuine projection question, unlike `pickUnit`
   * above, so it goes through `worldToScreenThree` (via `units/pick.ts`) at
   * each unit's own tile height rather than assuming flat ground. See
   * `units/pick.ts`'s own doc comment for the parity argument against
   * `PixiRenderer.unitsInScreenRect`.
   */
  unitsInScreenRect(x0: number, y0: number, x1: number, y1: number): number[] {
    return unitsInScreenRectPure(
      x0,
      y0,
      x1,
      y1,
      this.curX,
      this.curY,
      this.sim.state.alive,
      this.snapshottedCount,
      this.retained.elevation,
      this.sim.width,
      this.sim.height,
      this.camera,
      { width: this.width, height: this.height },
      this.pickable,
      this.pickLiftPx
    );
  }

  // --- world data pushed in. Decor/elevation/emitters are now drawn (or,
  //     for emitters, consumed by objects `updateFx` draws from -- see
  //     `onEvents`'s own doc comment for what still has to happen before a
  //     particle actually appears); the sheet maps and tutorial focus stay
  //     retained only, for B3/B4.
  setElevation(elevation: Uint8Array): void {
    this.crownRawLevels = elevation;
    this.applyCrowns();
    this.refreshSurface();
    this.terrainDirty = true;
  }

  /**
   * Crown summits (`terrain/crown.ts`): the raw levels the sim handed in,
   * kept so the lift is always taken off THEM, never off a lift; the crown
   * mask of the current map (null when it has none, or before decor and
   * elevation have both arrived); and the `crown` debug layer's switch.
   */
  private crownRawLevels: Uint8Array | null = null;
  private crown: Uint8Array | null = null;
  private crownHidden = false;

  /** The crown mask the DRAWN surface uses this frame: null when there is
   *  none or the `crown` debug layer is hidden, which is exactly today's
   *  terraced pad. */
  private drawnCrown(): Uint8Array | null {
    return this.crownHidden ? null : this.crown;
  }

  /** Recompute the crown mask and `retained.elevationLevels` from the raw
   *  levels. Needs both the decor and the elevation; the sim's `blocked`
   *  (a crown touches no other blocked tile) is set by `applyTerrain` before
   *  either arrives. With no crown the levels are the sim's own array,
   *  untouched. */
  private applyCrowns(): void {
    const decor = this.retained.decor;
    const levels = this.crownRawLevels;
    if (decor && levels) {
      const mask = crownMask(decor, this.sim.blocked, levels, this.sim.width, this.sim.height);
      this.crown = crownIsEmpty(mask) ? null : mask;
    } else {
      this.crown = null;
    }
    const drawn = this.drawnCrown();
    this.retained.elevationLevels = drawn && levels ? liftCrowns(levels, drawn) : levels;
  }

  /**
   * Rebuilds `retained.elevation` (the drawn surface) from the raw grid and
   * the sim's CURRENT `blocked` mask.
   *
   * Called from `setElevation` and again at the top of `rebuildTerrain`,
   * which is not redundant: the terrace rule is `blocked !== 0`, and
   * `blocked` changes under this class -- a structure destroyed mid-mission
   * flags a full terrain rebuild (`applyStructureDestroyed`), and the ground
   * that was a flat building pad has to become hillside on the same rebuild
   * that stops drawing the building. Recomputing costs one pass over the
   * map plus the terrace fill; `rebuildTerrain` already pays 114-179 ms for
   * the GPU re-upload beside it.
   */
  private refreshSurface(): void {
    const crown = this.drawnCrown();
    this.retained.elevation = terrainSurfaceFrom(
      this.retained.elevationLevels,
      crown ? unterraceCrowns(this.sim.blocked, crown) : this.sim.blocked,
      this.sim.width,
      this.sim.height
    );
    // S-F F2 C3: the route is draped on the drawn surface, so a new surface
    // (a collapse turning a pad into hillside) re-drapes it next overlay pass.
    this.supplyRoute.invalidate();
    // The selection ring's cached grids were conformed to the old ground.
    this.selectionRing.invalidate();
    this.woundRing.invalidate();
  }
  setDecor(decor: Uint8Array): void {
    this.retained.decor = decor;
    if (this.crownRawLevels) {
      this.applyCrowns();
      this.refreshSurface();
    }
    this.terrainDirty = true;
  }
  /**
   * Wires weapon-fire emitters into a real `EmitterLibrary` (indexed by
   * weapon class, mirroring `PixiRenderer.useEmitters`) and constructs a
   * real `ParticleSystem` from the app's `resolve` callback, at the SAME
   * `PARTICLE_CAPACITY` (2048) Pixi's own `ParticleSystem` uses
   * (`renderer.ts:644`) -- one pool, matched, not two independently-guessed
   * ceilings. Both are actually read from now: `emitterLibrary.
   * fireEmitterFor`/`byName` and `particleSystem.spawn` are wired from
   * `onEvents` (Task B3.14), and `particleSystem.step`/both
   * `ParticleInstancer.update` calls already run every frame regardless,
   * from `updateFx` below.
   *
   * `resolve` is wrapped, not passed straight through: `spawnFlatFx` (Task
   * B3.14) feeds ALREADY-RESOLVED hex strings (`this.opts.flashColor` et
   * al., resolved once at `RendererOptions` construction time in `main.ts`)
   * through `ParticleSpec.color_over_life`, and `ParticleSystem.spawn`
   * unconditionally calls `resolve` on every entry of that array
   * (`vfx/particles.ts:125`). The app's real `resolve` (`paletteColor`,
   * `packages/data/src/index.ts`) treats anything that is not a recognised
   * `band.index`/`band.name` palette key as unknown and returns magenta
   * (`#FF00FF`) -- a hex string has no `.` in it and is not a real palette
   * key, so passing one through unwrapped would silently turn every
   * `spawnFlatFx` puff (every fallback muzzle flash, every impact/near-miss/
   * intercept/strike effect) magenta. Hex strings pass straight through
   * here instead; anything else still resolves through the real palette
   * exactly as before -- authored emitters' own `color_over_life` entries
   * (palette keys like `"vfx.fire"`) are unaffected.
   */
  useEmitters(list: EmitterSpec[], resolve: (key: string) => string): void {
    this.emitterLibrary.useEmitters(list);
    const passthroughResolve = (key: string): string => (key.startsWith('#') ? key : resolve(key));
    this.particleSystem = new ParticleSystem(PARTICLE_CAPACITY, passthroughResolve);
    // Resolves core/mid/outer against the real `resolve` -- safe in either
    // order against `loadMuzzleFlashMesh`, see `MuzzleFlashManager`'s own
    // "Two-phase construction" doc comment.
    this.muzzleFlashes.setColors(resolve);
    // Identical two-phase-construction safety, for the explosion-burst mesh.
    this.explosionBursts.setColors(resolve);
    this.collapseFlashBursts.setColors(resolve);
    // The flipbook's seven palette keys, linear through `THREE.Color`'s own
    // sRGB decode -- the same path `explosionBursts.setColors` takes.
    this.flipbook.setColors((key) => new THREE.Color(resolve(key)));
    // Identical two-phase-construction safety, for the smoke-plume mesh.
    this.smokePlumes.setColors(resolve);
    // Identical two-phase-construction safety, for the collapse shroud --
    // which resolves `ramps.dust` rather than the plume's `ramps.gunmetal`;
    // see `units/collapse-shroud-role.ts` for why the two differ on purpose.
    this.collapseShrouds.setColors(resolve);
    // GH-250: the missile trail's look and body colour, same resolver.
    this.missileFx.setLook(this.emitterLibrary.byName(MISSILE_TRAIL_EMITTER_ID), resolve);
    // GH-85: the Grad's smoke, through the same lifted pool (no extra draw).
    this.missileFx.setRocketLook(this.emitterLibrary.byName(ROCKET_TRAIL_EMITTER_ID), resolve);
  }
  /**
   * The mesh-unit flag itself: loads `glbUrl` (`art/meshes/<team_id>.glb`
   * per `mesh-unit-contract.md`) -- or SEVERAL, one per variant of the same
   * unit type -- builds a `MeshUnitTemplate` each
   * (`units/mesh-unit.ts`), and files them under `unitTypeId`. Additive --
   * nothing calls this today, so unless and until something does, every
   * existing billboard type keeps drawing exactly as before (see
   * `updateUnits`'s own `meshUnitTemplates.has(type.id)` guard).
   *
   * Once loaded, `unitTypeId` draws through `updateMeshUnits` instead of a
   * billboard, regardless of whether `loadSprites` was ALSO called for it --
   * mesh wins. A reload (`loadMeshUnit` called twice for the same type, not
   * exercised by any caller today) disposes the old template's own
   * materials/geometries and tears down every live clone of it first, the
   * same "must not leak the thing it replaces" guarantee `loadSprites`
   * itself gives.
   *
   * Errors propagate rather than being swallowed, matching `loadSprites` and
   * `loadStructureSprite`: a missing or malformed GLB fails loudly, for the
   * one caller (`main.ts`, when something wires this up) to decide how to
   * report it -- exactly the precedent those two methods' own doc comments
   * already set.
   */
  async loadMeshUnit(
    unitTypeId: string,
    glbUrl: string | readonly string[],
    faction: MeshFaction,
    /** GH-469: parse now, decode the textures only on `warmUnitMesh`. */
    opts: { cold?: boolean } = {}
  ): Promise<void> {
    // One URL or several. Several means VARIANTS of one unit type -- see
    // `units/mesh-variant.ts` for which entity draws which, and why. Loaded
    // in parallel and in order, so variant `n` is always the `n`th URL the
    // caller listed however the fetches interleave: which figure an entity id
    // maps to is then a property of the call site, readable there, rather
    // than of network timing.
    const urls = typeof glbUrl === 'string' ? [glbUrl] : glbUrl;
    if (urls.length === 0) {
      throw new Error(`loadMeshUnit: no GLB urls given for "${unitTypeId}"`);
    }
    this.meshUnitLoads.set(unitTypeId, { glbUrl, faction, opts });
    // Computed once, like `loadVehicleMesh`'s: see `units/textured-infantry.ts`.
    const allowTextured = TEXTURED_INFANTRY_TYPES.has(unitTypeId);
    // GH-826: the team's bought kit, merged into its role primitives at load
    // (`units/infantry-kit.ts`), once, for every clone. Side 0's tiers
    // (`unitKitTiers` with no `bySide`, so single-player builds exactly the one
    // template set it always built).
    const bySide = this.opts.unitKitTiersBySide;
    const buildSet = (tiers: Readonly<Record<string, number>> | undefined): Promise<MeshUnitTemplate[]> =>
      Promise.all(
        urls.map((url) =>
          loadMeshUnitTemplate(url, faction, allowTextured, opts.cold === true, tiers, undefined, this.surfaceTable, roleMergeOn() && !this.nodeDrawn()).catch((err: unknown) => {
            this.noteMeshFailure(unitTypeId, url, err);
            throw err;
          })
        )
      );
    const templates = await buildSet(templateKitTiers(unitTypeId, 0, this.opts.unitKitTiers, bySide));
    for (const t of templates) this.adoptTemplateEnvironment(t);
    // Per-seat kit: a second set only for a kitted team whose side-1 tiers
    // differ from side 0's (`templateKey`). Built before either is filed, so a
    // failure leaves the type with neither.
    const side1Key = templateKey(unitTypeId, 1, bySide);
    let side1Templates: MeshUnitTemplate[] | null = null;
    // GH-826: with the kit switched off (the kill switch) both seats draw the same figure, so no second set.
    if (INFANTRY_KIT_ENABLED && side1Key !== unitTypeId && templates.some((t) => t.kitted === true)) {
      try {
        side1Templates = await buildSet(templateKitTiers(unitTypeId, 1, this.opts.unitKitTiers, bySide));
        for (const t of side1Templates) this.adoptTemplateEnvironment(t);
      } catch (err) {
        for (const template of templates) disposeMeshUnitTemplate(template);
        throw err;
      }
    }

    const previous = this.meshUnitTemplates.get(unitTypeId);
    const previousSide1 = this.meshUnitTemplates.get(`${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`);
    if (previous || previousSide1) {
      for (const [id, entity] of this.meshUnitEntities) {
        if (entity.typeId !== unitTypeId) continue;
        this.scene.remove(entity.root);
        disposeMeshUnitEntity(entity);
        this.meshUnitEntities.delete(id);
      }
      for (const template of previous ?? []) disposeMeshUnitTemplate(template);
      for (const template of previousSide1 ?? []) disposeMeshUnitTemplate(template);
      this.meshUnitTemplates.delete(`${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`);
    }
    if (this.opts.maxTextureSize !== undefined) {
      const cap = this.opts.maxTextureSize;
      await Promise.all([...templates, ...(side1Templates ?? [])].map((t) => capTextureSize(t.root, cap)));
    }
    // GH-707: a wounded TYPE's figure gets its own material copies carrying a minimum-albedo floor,
    // so a man lying in a building's shadow or on a dusk map is never near-black. After the cap, so
    // an emissive map points at the resampled texture's source.
    if (this.sim.unitTypes.some((t) => t.id === unitTypeId && t.isWounded)) {
      for (let k = 0; k < templates.length; k++) {
        // Every drawn look takes the floor, a civilian's other tones and hues included (`liftWoundedMeshTemplate`).
        templates[k] = liftWoundedMeshTemplate(templates[k]);
      }
    }
    // GH-2177: the figures' vertex arrays are on the GPU once they draw; let the heap's copies go at that first upload.
    for (const t of [...templates, ...(side1Templates ?? [])]) holdMeshTemplateOnGpu(t);
    this.meshUnitTemplates.set(unitTypeId, templates);
    if (side1Templates) this.meshUnitTemplates.set(side1Key, side1Templates);
    // GH-943 P3 (T1): the templates' final materials (after the cap and the wounded copies) are adopted on node, so every clone
    // draws the twin from its first frame.
    for (const t of [...templates, ...(side1Templates ?? [])]) this.queueNodeAdoption(t.root);
    if ([...templates, ...(side1Templates ?? [])].some((t) => hasColdTextures(t.root))) this.coldUnitTypes.add(unitTypeId);
    else this.coldUnitTypes.delete(unitTypeId);
  }

  /**
   * GH-2177: after a lost graphics context comes back, every held type (a rigged team, and since part 2 a rigid vehicle) is
   * dropped (its clones off the stage, its templates disposed) and loaded again from its files. The arrays went at their first
   * upload, and three re-uploads from `attribute.array`; `rebuildHeldOnContextRestore` has already taken the held meshes out of
   * the draw. A dropped type has no template, which is "not loaded yet", NOT the failed-mesh proxy (that needs
   * `meshFailures.has(id)`, which a reload never sets): it draws nothing until its load lands. Corpses, showcase ragdolls and
   * settled vehicle wrecks already on stage (`meshWrecks`) stay emptied and are not rebuilt, and a vehicle caught mid-death-fade
   * is dropped with its type and never settles (`docs/agent-notes/mesh-units.md`).
   *
   * A type first loaded cold reloads cold only while it is still cold (`coldUnitTypes`): `meshUnitLoads` holds the options as
   * first passed, and a warmed type has decoded its textures and must not decode them again on the next `warmUnitMesh`.
   */
  private reloadHeldMeshUnits(dropped: readonly DroppedMesh[] = []): void {
    if (this.disposed) return;
    this.restoreBuildingGeometry(dropped);
    for (const [unitTypeId, args] of [...this.meshUnitLoads]) {
      const keys = [unitTypeId, `${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`];
      for (const [id, entity] of this.meshUnitEntities) {
        if (entity.typeId !== unitTypeId) continue;
        this.scene.remove(entity.root);
        disposeMeshUnitEntity(entity);
        this.meshUnitEntities.delete(id);
      }
      for (const key of keys) {
        for (const template of this.meshUnitTemplates.get(key) ?? []) disposeMeshUnitTemplate(template);
        this.meshUnitTemplates.delete(key);
      }
      this.loadMeshUnit(unitTypeId, args.glbUrl, args.faction, { ...args.opts, cold: this.coldUnitTypes.has(unitTypeId) }).catch((err: unknown) => {
        console.error(`[render] ${unitTypeId} could not be loaded again after the graphics context came back`, err);
      });
    }
    for (const [unitTypeId, args] of [...this.vehicleLoads]) {
      this.unloadVehicleType(unitTypeId);
      this.loadVehicleMesh(unitTypeId, args.glbUrl, { cold: this.coldUnitTypes.has(unitTypeId) }).catch((err: unknown) => {
        console.error(`[render] ${unitTypeId} could not be loaded again after the graphics context came back`, err);
      });
    }
  }

  /**
   * GH-2177 part 2: a vehicle type taken off the stage whole, ahead of a reload: its clones, its templates (side 1's too), the
   * instanced rows over their geometry, and everything cut from them. The same teardown `loadVehicleMesh` runs on a template it
   * replaces, run here BEFORE the new one is built, because the old one's arrays are gone and a frame must not draw it.
   */
  private unloadVehicleType(unitTypeId: string): void {
    for (const [id, entity] of this.vehicleMeshEntities) {
      if (entity.typeId !== unitTypeId) continue;
      this.scene.remove(entity.root);
      disposeVehicleMeshEntity(entity);
      this.vehicleMeshEntities.delete(id);
    }
    for (const key of [unitTypeId, `${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`]) {
      const outgoing = this.vehicleMeshTemplates.get(key);
      if (!outgoing) continue;
      this.vehicleInstances.dropGeometries(outgoing.geometries);
      disposeVehicleMeshTemplate(outgoing);
      this.vehicleScars.get(key)?.dispose();
      this.vehicleScars.delete(key);
      this.vehicleTeamMaterials.get(key)?.dispose();
      this.vehicleTeamMaterials.delete(key);
      this.vehicleMeshTemplates.delete(key);
      this.vehicleMeshBounds.delete(key);
    }
  }

  /**
   * GH-2181: files a building template's geometries for the restore and arms the hold. `role` 'standing' keeps each geometry's
   * positions and index (what `surfaceAlong` and `worldGeometryOf` read, `units/building-geometry-read.ts`); any other role lets all
   * of it go at the first upload. `reparse` loads the same file by the same call, for the restore.
   */
  private holdBuildingTemplate(key: string, template: BuildingMeshTemplate, role: 'standing' | 'other', reparse: () => Promise<BuildingMeshTemplate>): void {
    this.heldBuildingGeometry.set(key, { template, geometries: holdBuildingTemplateOnGpu(template, role), reparse });
  }

  /**
   * GH-2181: after a lost graphics context comes back, the building geometries that let their arrays go at their first upload get
   * them back. `rebuildHeldOnContextRestore` has taken every mesh that draws one out of the draw (`dropped`); each held template is
   * parsed again from its file, its arrays written into the geometry objects the clones, the instanced rows and the shells already
   * hold (`patchBuildingGeometry`), and the meshes are given their geometry again. A building is world state, so unlike a figure it is
   * not dropped with its type: its holes, its cut and its place in the instanced sets are never touched. A mesh stood up while the
   * parse is in flight is taken out too (`holdBuildingMeshesOut`), and a file that does not patch leaves its meshes out, with an error.
   */
  private restoreBuildingGeometry(dropped: readonly DroppedMesh[]): void {
    for (const d of dropped) if (!this.buildingMeshesOut.has(d.mesh)) this.buildingMeshesOut.set(d.mesh, d.geometry);
    if (this.heldBuildingGeometry.size === 0) return;
    const epoch = ++this.buildingRestoreEpoch;
    const entries = [...this.heldBuildingGeometry];
    for (const [, entry] of entries) for (const g of entry.geometries) this.buildingPending.add(g);
    // One file at a time: a restore has every held template to parse, and the parses are not worth a burst of them in the heap at once.
    void (async (): Promise<void> => {
      const back = new Set<THREE.BufferGeometry>();
      for (const [key, entry] of entries) {
        if (this.disposed || epoch !== this.buildingRestoreEpoch) return;
        try {
          const fresh = await entry.reparse();
          try {
            const problem = patchBuildingGeometry(entry.geometries, fresh.geometries);
            if (problem === '') for (const g of entry.geometries) back.add(g);
            else console.error(`[render] ${key} could not be put back after the graphics context came back: ${problem}`);
          } finally {
            disposeBuildingMeshTemplate(fresh);
          }
        } catch (err) {
          console.error(`[render] ${key} could not be loaded again after the graphics context came back`, err);
        }
      }
      if (this.disposed || epoch !== this.buildingRestoreEpoch) return;
      for (const g of back) this.buildingPending.delete(g);
      for (const [mesh, geometry] of this.buildingMeshesOut) {
        if (!back.has(geometry)) continue;
        mesh.geometry = geometry;
        this.buildingMeshesOut.delete(mesh);
      }
      // A file that did not come back is given up on, IN PLACE: its geometry objects lose their attributes and index, so every holder
      // (a clone's mesh, an instanced set's part, a set that grows later) draws nothing instead of throwing every frame, and the guard
      // stops walking the scene for them.
      for (const [, entry] of entries) {
        if (entry.geometries.every((g) => back.has(g))) continue;
        for (const g of entry.geometries) {
          neutraliseGeometry(g);
          this.buildingPending.delete(g);
        }
        for (const [mesh, geometry] of this.buildingMeshesOut) if (entry.geometries.includes(geometry)) this.buildingMeshesOut.delete(mesh);
      }
    })();
  }

  /** GH-2181: while a restore's parse is in flight, a building mesh stood up over a geometry without its arrays comes out of the draw too. */
  private holdBuildingMeshesOut(): void {
    if (this.buildingPending.size === 0) return;
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !this.buildingPending.has(mesh.geometry)) return;
      this.buildingMeshesOut.set(mesh, mesh.geometry);
      mesh.geometry = this.buildingEmpty;
    });
  }

  /**
   * Vehicle meshes (mesh-unit-contract v2): loads
   * `art/meshes/vehicles/<id>.glb`, builds a `VehicleMeshTemplate`, and
   * files it under `unitTypeId` -- the rigid counterpart of `loadMeshUnit`
   * above. No `faction` parameter: see `vehicle-mesh-role.ts`'s top comment
   * for why a vehicle GLB is faction-specific by construction and the ramp
   * choice already lives at "which vehicle", not "which side".
   *
   * `unitTypeId` doubles as both the map key AND the vehicle id
   * `vehicle-mesh-role.ts`'s ramp table is keyed by -- the same "team id ==
   * file basename" convention `main.ts`'s own `MESH_TEAMS` comment names for
   * infantry, restated here because a mismatch would resolve a real ramp for
   * the WRONG vehicle rather than failing at all.
   *
   * Once loaded, `unitTypeId` draws through `updateVehicleMeshes` instead of
   * a billboard -- see that method's own doc comment and `updateUnits`'s
   * `vehicleMeshTemplates.has(type.id)` guard for the "mesh wins" rule this
   * shares with `loadMeshUnit`.
   *
   * `allowTextured` is computed here, once, the same way `loadBuildingMesh`
   * computes its own -- see `units/textured-vehicle.ts` for the named list.
   */
  async loadVehicleMesh(
    unitTypeId: string,
    glbUrl: string,
    /** GH-469: parse now, decode the textures only on `warmUnitMesh`. */
    opts: { cold?: boolean } = {}
  ): Promise<void> {
    const allowTextured = TEXTURED_VEHICLE_TYPES.has(unitTypeId);
    // The swarm test `syncSwarmBatch` makes: a type the sim does not know is no swarm.
    const heldType = (this.sim.unitTypes.find((t) => t.id === unitTypeId)?.swarm ?? null) === null;
    if (heldType) this.vehicleLoads.set(unitTypeId, { glbUrl });
    const bySide = this.opts.unitKitTiersBySide;
    // The type's bought kit (GH-238), fixed for the mission: merged into the
    // template's host geometry here, once, for every clone it ever makes.
    // Side 0's (`unitKitTiers` with no `bySide`, so single-player builds
    // exactly the one template it always built).
    const template = await this.buildVehicleTemplate(
      unitTypeId,
      glbUrl,
      allowTextured,
      templateKitTiers(unitTypeId, 0, this.opts.unitKitTiers, bySide),
      opts.cold === true
    );
    // Per-seat kit (Task 6): a second template only for an id whose side-1
    // tiers differ from side 0's (`templateKey`). Built before either is
    // filed, so a failure leaves the type with neither -- it draws the
    // failed-mesh proxy box on both sides rather than a kit on one only.
    const side1Key = templateKey(unitTypeId, 1, bySide);
    let side1: VehicleMeshTemplate | null = null;
    if (side1Key !== unitTypeId) {
      try {
        side1 = await this.buildVehicleTemplate(
          unitTypeId,
          glbUrl,
          allowTextured,
          templateKitTiers(unitTypeId, 1, this.opts.unitKitTiers, bySide),
          opts.cold === true
        );
      } catch (err) {
        disposeVehicleMeshTemplate(template);
        throw err;
      }
    }

    // E6 chunk B: a swarm type also builds its instanced draw, BEFORE anything is filed, so a GLB
    // that lacks the swarm extras fails whole (a proxy box and a console.error naming it) rather than
    // leaving a template that quietly draws one drone for a cloud of twelve.
    try {
      this.syncSwarmBatch(unitTypeId, template);
    } catch (err) {
      disposeVehicleMeshTemplate(template);
      if (side1) disposeVehicleMeshTemplate(side1);
      this.noteMeshFailure(unitTypeId, glbUrl, err);
      throw err;
    }

    const staleSide1Key = `${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`;
    const previous = this.vehicleMeshTemplates.get(unitTypeId);
    const previousSide1 = this.vehicleMeshTemplates.get(staleSide1Key);
    if (previous || previousSide1) {
      for (const [id, entity] of this.vehicleMeshEntities) {
        if (entity.typeId !== unitTypeId) continue;
        this.scene.remove(entity.root);
        // Its actions point at the OUTGOING template's clips, so the mixer
        // has to go with the clone -- a reload rebuilds both.
        disposeVehicleMeshEntity(entity);
        this.vehicleMeshEntities.delete(id);
      }
      for (const [key, outgoing] of [
        [unitTypeId, previous],
        [staleSide1Key, previousSide1],
      ] as const) {
        if (!outgoing) continue;
        this.vehicleInstances.dropGeometries(outgoing.geometries);
        disposeVehicleMeshTemplate(outgoing);
        // Its scars were cut from the outgoing template's materials.
        this.vehicleScars.get(key)?.dispose();
        this.vehicleScars.delete(key);
        this.vehicleTeamMaterials.get(key)?.dispose();
        this.vehicleTeamMaterials.delete(key);
      }
      // A reload whose kits now agree files no side-1 template: drop the old
      // one. (Side 0's key is overwritten below, in place, as it always was.)
      if (previousSide1 && side1 === null) {
        this.vehicleMeshTemplates.delete(staleSide1Key);
        this.vehicleMeshBounds.delete(staleSide1Key);
      }
    }
    const filed: [string, VehicleMeshTemplate][] = [[unitTypeId, template]];
    if (side1) filed.push([side1Key, side1]);
    if (filed.some(([, t]) => hasColdTextures(t.root))) this.coldUnitTypes.add(unitTypeId);
    else this.coldUnitTypes.delete(unitTypeId);
    for (const [key, t] of filed) {
      this.vehicleMeshTemplates.set(key, t);
      if (this.kitDebugHidden) setKitDrawRange(t.geometries, true);
      // Born at the level the camera is on now; `updateKitLod` only acts on a
      // change. (A template disposed while far frees its current index; the
      // near one, if ever uploaded, goes with the context at `dispose`.)
      if (this.kitLodFar === true) setKitLod(t.geometries, true);
      // Measured here, from the template just built, exactly as
      // `loadBuildingMesh` measures its own -- recomputed on every reload and
      // never carried on the template, so a re-export cannot leave a stale
      // size behind for `beginVehicleCollapseShroud` to size a cloud from.
      // `vehicleShroudBounds` excludes the `death_root` subtree (R-O): the
      // wreck recipe displaces those parts OUTWARD, so measuring the whole
      // clone would size the shroud from scattered debris. Per template key:
      // a side-1 kit's own hull is the one its conform and shroud measure.
      this.vehicleMeshBounds.set(key, vehicleShroudBounds(t.root));
    }
    // GH-2177 part 2: the hulls' vertex arrays are on the GPU once they draw. After every reader that runs at load (the kit
    // graft, the muzzle tip, the shroud bounds above, the swarm merge); the gun-out source geometry stays (`holdVehicleTemplateOnGpu`).
    if (heldType) for (const [, t] of filed) holdVehicleTemplateOnGpu(t);
  }

  /**
   * E6 chunk B: a swarm type's template just landed (or was reloaded) - build its instanced
   * draw from it. Any other type is a no-op. The batch merges NEW geometry out of the template, so
   * the template stays the vehicle path's to dispose; a reload replaces the batch whole.
   */
  private syncSwarmBatch(unitTypeId: string, template: VehicleMeshTemplate): void {
    const swarmType = this.sim.unitTypes.find((t) => t.id === unitTypeId);
    if (!swarmType || swarmType.swarm === null) return;
    // Build the new batch FIRST: `extractSwarmParts` throws on a GLB without the swarm extras, and a
    // reload that fails must leave the type with the batch it had, not with none.
    const batch = new SwarmBatch(this.scene, extractSwarmParts(template, unitTypeId));
    batch.setWrecksDebugHidden(this.swarmWrecksDebugHidden);
    // GH-943 P3 (T11): a batch is built per mission, after `init`: its rotor blur draws through the twin from its first frame.
    this.queueNodeAdoption(batch.rotors);
    this.adoptEnvironment(batch.envMaterials(), 'unitDielectric');
    const old = this.swarmBatches.get(unitTypeId);
    this.swarmBatches.set(unitTypeId, batch);
    this.refreshSwarmBatchList();
    old?.dispose();
  }

  private refreshSwarmBatchList(): void {
    this.swarmBatchList = Array.from(this.swarmBatches.values());
    // GH-1197: each swarm's dive munition (its bomblet's ring), in the list's own order.
    this.swarmMunitions = Array.from(this.swarmBatches.keys()).map((id) => {
      const t = this.sim.unitTypes.find((u) => u.id === id);
      return t ? typeMunition(t.weapons) : null;
    });
  }

  /**
   * One vehicle template wearing `kitTiers`: loaded, refused by name when its
   * GLB carries no `wreck` clip, and texture-capped -- `loadVehicleMesh`'s
   * build half, run once per template key.
   */
  private async buildVehicleTemplate(
    unitTypeId: string,
    glbUrl: string,
    allowTextured: boolean,
    kitTiers: Readonly<Record<string, number>> | undefined,
    cold: boolean
  ): Promise<VehicleMeshTemplate> {
    const template = await loadVehicleMeshTemplate(glbUrl, unitTypeId, allowTextured, kitTiers, cold, this.surfaceTable).catch((err: unknown) => {
      this.noteMeshFailure(unitTypeId, glbUrl, err);
      throw err;
    });
    // Every vehicle GLB must carry the `wreck` clip `pnpm wreck:meshes`
    // writes (WP-A3.3). Until the billboard path was retired, a GLB without
    // one fell back to its sheet's 2D wreck sprite -- the "do NOT add
    // `vehicleMeshTemplates` to the `addWreck` guard unconditionally" trap.
    // There is no sprite left to fall back to, so a wreck-less GLB is refused
    // here, by name, the same shape as `TEXTURED_MESH_EXEMPT`'s throw, and
    // the type draws a proxy box like any other failed mesh.
    // `tools/src/mesh_roster.test.ts` keeps one from shipping.
    if (!template.hasWreck) {
      disposeVehicleMeshTemplate(template);
      const err = new Error(
        `loadVehicleMesh: ${glbUrl} (${unitTypeId}) carries no \`wreck\` clip -- run \`pnpm wreck:meshes\` on it`
      );
      this.noteMeshFailure(unitTypeId, glbUrl, err);
      throw err;
    }
    this.adoptEnvironment(template.materials, 'unitDielectric');
    if (this.opts.maxTextureSize !== undefined) await capTextureSize(template.root, this.opts.maxTextureSize);
    // GH-1319: node only (`queueNodeAdoption`'s guard), before any entity clones the template: `_rl_wheel` arrives as an
    // interleaved 8-bit scalar, which three's WebGPU backend gives no vertex format, and a moving vehicle's pipeline reads it.
    if (this.nodeWanted && this.glRenderer === null) widenTreeForWebGpu(template.root);
    // GH-943 P3 (T1): after the cap, which writes the template's own (legacy) materials.
    this.queueNodeAdoption(template.root);
    return template;
  }

  /**
   * GH-469: decode a cold unit type's textures, ahead of its first draw.
   *
   * The cue is the player's ORDER: `main.ts` calls this for every entry in
   * `runtime.production` each tick, so decoding starts the tick a build is
   * queued -- at least 12 s of sim time (the shortest `build_time_s`, two
   * jeeps and the recon drone) before the unit can exist, against tens of
   * milliseconds to decode its textures. Until the decode lands the type is
   * not drawn at all (`updateMeshUnits`/`updateVehicleMeshes` treat it as not
   * loaded), so even a unit that arrives with no cue -- `reason` 'spawned' --
   * appears textured or not at all, never with a placeholder; that case is
   * reported, because it means a cue is missing. Idempotent and cheap for a
   * type that is already warm.
   */
  warmUnitMesh(unitTypeId: string, reason: 'ordered' | 'spawned' = 'ordered'): void {
    if (!this.coldUnitTypes.has(unitTypeId)) return;
    const key = `unit:${unitTypeId}`;
    if (this.warmingTemplates.has(key)) return;
    this.warmingTemplates.add(key);
    if (reason === 'spawned') {
      console.warn(`[render] ${unitTypeId} reached the field before its textures were warmed; it draws once they decode`);
    }
    const roots = [
      ...(this.meshUnitTemplates.get(unitTypeId) ?? []).map((t) => t.root),
      ...(this.meshUnitTemplates.get(`${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`) ?? []).map((t) => t.root),
      ...[
        this.vehicleMeshTemplates.get(unitTypeId)?.root,
        this.vehicleMeshTemplates.get(`${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`)?.root,
      ].filter((r): r is THREE.Object3D => r !== undefined),
    ];
    void Promise.all(roots.map((r) => warmColdTextures(r, this.imageDecoder))).then(
      () => {
        this.warmingTemplates.delete(key);
        if (!this.disposed) this.coldUnitTypes.delete(unitTypeId);
      },
      (err: unknown) => {
        this.warmingTemplates.delete(key);
        if (this.disposed) return;
        // A template that cannot be decoded is a mesh that failed: drop it,
        // and the type draws the failed-mesh proxy box like any other. What is
        // dropped is disposed with it, as teardown and a reload do: a cold
        // type is never instantiated (`updateMeshUnits`/`updateVehicleMeshes`
        // skip it), so no clone shares these buffers and textures, and each
        // side's template owns its own (a side-1 kit is a separate load).
        this.coldUnitTypes.delete(unitTypeId);
        for (const key of [unitTypeId, `${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`]) {
          const droppedUnits = this.meshUnitTemplates.get(key);
          this.meshUnitTemplates.delete(key);
          if (droppedUnits) for (const template of droppedUnits) disposeMeshUnitTemplate(template);
        }
        for (const key of [unitTypeId, `${unitTypeId}${SIDE_1_TEMPLATE_SUFFIX}`]) {
          const droppedVehicle = this.vehicleMeshTemplates.get(key);
          if (!droppedVehicle) continue;
          this.vehicleMeshTemplates.delete(key);
          disposeVehicleMeshTemplate(droppedVehicle);
        }
        this.noteMeshFailure(unitTypeId, '(texture decode)', err);
      }
    );
  }

  /** Whether `unitTypeId`'s template is still cold (read by tests). */
  isUnitMeshCold(unitTypeId: string): boolean {
    return this.coldUnitTypes.has(unitTypeId);
  }

  /**
   * GH-2190: the wreck templates of `typeIds` load at the first hit on their type (or its first death, for a building killed
   * from untouched), not now. `load` is the caller's loader for one type: it resolves the file, calls `loadBuildingWreckMesh`
   * and reports a failure, and it is called at most once per type. Until a type's template lands, a dead building of that type
   * keeps its standing clone under the collapse cloud (`updateBuildingMeshes`). A second call replaces the list and the loader
   * for the types not yet started.
   */
  deferBuildingWreckMeshes(typeIds: Iterable<string>, load: (typeId: string) => Promise<void>): void {
    this.deferredWreckLoad = load;
    this.deferredWreckTypes.clear();
    for (const id of typeIds) if (!this.buildingMeshWreckTemplates.has(id) && !this.wreckLoadsInFlight.has(id)) this.deferredWreckTypes.add(id);
  }

  /** GH-2190: starts `typeId`'s deferred wreck load, once. A no-op for a type that was not deferred, or whose load has started. */
  private requestWreck(typeId: string): void {
    const load = this.deferredWreckLoad;
    if (load === null || !this.deferredWreckTypes.delete(typeId) || this.disposed) return;
    // A template that arrived by another path (`loadBuildingMesh` with a wreck URL) is not loaded a second time.
    if (this.buildingMeshWreckTemplates.has(typeId)) return;
    const done = (): void => {
      this.wreckLoadsInFlight.delete(typeId);
      if (this.disposed) return;
      // Asked for by a hit or a death: either way the wreck is wanted soon, so its textures start decoding as it lands. No terrain
      // rebuild: the terrain reads only the STANDING templates (`hasArt`), and `updateBuildingMeshes` stands the wreck up itself.
      this.warmWreck(typeId);
    };
    // The loader reports its own failure; a rejection that reaches here still ends the wait (the type then has no template).
    const p = Promise.resolve()
      .then(() => load(typeId))
      .then(done, (err: unknown) => {
        if (!this.disposed) console.error(`[render] ${typeId}'s wreck mesh failed to load at its first hit:`, err);
        done();
      });
    this.wreckLoadsInFlight.set(typeId, p);
  }

  /** GH-2190: whether a dead building of `typeId` must wait for its wreck template: deferred and not landed, or in flight. */
  private wreckAwaited(typeId: string): boolean {
    if (this.buildingMeshWreckTemplates.has(typeId)) return false;
    return this.deferredWreckTypes.has(typeId) || this.wreckLoadsInFlight.has(typeId);
  }

  /**
   * GH-2190: the capture precondition. Starts every deferred wreck, then decodes every wreck's textures, and resolves once
   * nothing is in flight: `true` when every type that was owed a wreck has a warm template, `false` when a load or a decode
   * failed. A capture awaits it before its settle, so whether a building that falls during the settle swaps to its wreck never
   * depends on when a file lands (`WRECKS_READY_SCRIPT`). A template nothing has died into draws nothing, so loading one changes
   * no frame. Resolves `true` at once when nothing is owed.
   */
  async wrecksReady(): Promise<boolean> {
    const owed = new Set([...this.deferredWreckTypes, ...this.wreckLoadsInFlight.keys(), ...this.buildingMeshWreckTemplates.keys()]);
    for (const id of [...this.deferredWreckTypes]) this.requestWreck(id);
    await Promise.all([...this.wreckLoadsInFlight.values()]);
    for (const id of owed) this.warmWreck(id);
    await Promise.all([...this.wreckWarms.values()]);
    if (this.disposed) return false;
    // A decode that failed drops its template (`warmWreck`), so a template still here is a warm one.
    return [...owed].every((id) => this.buildingMeshWreckTemplates.has(id));
  }

  /** GH-469: `warmUnitMesh`'s twin for a building type's wreck template. */
  private warmWreck(structureId: string): void {
    if (!this.coldWreckTypes.has(structureId)) return;
    const key = `wreck:${structureId}`;
    if (this.warmingTemplates.has(key)) return;
    const template = this.buildingMeshWreckTemplates.get(structureId);
    if (!template) return;
    this.warmingTemplates.add(key);
    const warm = warmColdTextures(template.root, this.imageDecoder).then(
      () => {
        this.warmingTemplates.delete(key);
        this.wreckWarms.delete(structureId);
        if (!this.disposed) this.coldWreckTypes.delete(structureId);
      },
      (err: unknown) => {
        this.warmingTemplates.delete(key);
        this.wreckWarms.delete(structureId);
        if (this.disposed) return;
        // Same as a wreck GLB that failed to load: the type's dead buildings
        // draw no wreck mesh, only their collapse rubble.
        console.error(`[render] could not decode the textures of ${structureId}'s wreck:`, err);
        this.coldWreckTypes.delete(structureId);
        this.buildingMeshWreckTemplates.delete(structureId);
        disposeBuildingMeshTemplate(template);
      }
    );
    this.wreckWarms.set(structureId, warm);
  }

  /**
   * The unit types whose GLB failed to load (WP-A3.3, ruling 2). Read by
   * tests and by anything that wants to say which models are proxies.
   */
  failedMeshTypes(): ReadonlySet<string> {
    return new Set(this.meshFailures.keys());
  }

  /** Records a failed unit GLB and says so loudly, once per (type, url). The
   *  caller still sees the rejection; this only makes sure the unit draws a
   *  proxy box rather than nothing, and that the console names the file. */
  private noteMeshFailure(unitTypeId: string, url: string, err: unknown): void {
    if (this.meshFailures.get(unitTypeId) === url) return;
    this.meshFailures.set(unitTypeId, url);
    console.error(
      `[lions] unit mesh FAILED for ${unitTypeId} (${url}) -- drawing a proxy box in its place`,
      err
    );
  }

  /**
   * The proxy boxes for every living, observed unit of a FAILED type that has
   * no template (a later successful reload supersedes the failure). Called
   * every frame after the two mesh loops; costs one map lookup when nothing
   * has failed.
   */
  /**
   * The world-Y height an `isAir` unit flies at: `AIR_LIFT_PX`, scaled by
   * `airLiftFrac` (GH-698), so a Yanshuf is drawn settling onto its LZ while it
   * lands, on the ground while it loads or unloads, and climbing while it lifts
   * -- and since #706 §3.5 every air type is: a forced-landed gunship sits on
   * the ground. `airLiftFrac` is exactly 1 while AIRBORNE and `x * 1 === x`, so
   * an air unit that never lands gets the same product it always did, bit for
   * bit. Callers check `isAir` first.
   */
  private airLiftY(i: number, alpha: number): number {
    const st = this.sim.state;
    // GH-1007 P2: an air carrier flies at AIR_CARRIER_LIFT_PX (28), every other aircraft at AIR_LIFT_PX (14).
    const flyPx = airFlyingLiftPx(this.sim.unitTypes[st.typeIdx[i]].isAirCarrier);
    return flyPx * WORLD_Y_PER_LIFT_PIXEL * airLiftFrac(st.airState[i], st.airTimer[i], alpha);
  }

  /**
   * E6 chunk B (spec 2026-10-24 section 5.2): every swarm entity, drawn as slots `0 .. live-1` of its
   * type's `SwarmBatch`. `live` is `Sim.swarmMembers(id)` and nothing else - the draw count is never
   * derived from the type's `count` - and the highest slots are the ones that leave.
   *
   * Presentation only and one-way: sim state in, instance matrices out. The sim does not know
   * which member died, so a drop in the live count is classified HERE: a `fire` event from that
   * shooter this frame makes the highest slot a dive (`onFire` filed the request), anything else a
   * fall. A dead entity is processed once with `live = 0`, so its last members still exit, and then
   * forgotten; the entity's own `destroyed` fires no kill blast (`onEvents`).
   *
   * The fog gate is `updateVehicleMeshes`'s own (`unitIsDrawn`, at the interpolated centre), and so
   * is the `units` debug flag. Positions wander on the SIM clock; exits age on the FRAME clock, as
   * a missile's flight does.
   */
  private updateSwarms(alpha: number, dtMs: number): void {
    // A catch-up latched since the last frame is spent by THIS frame, batches or not.
    const caughtUp = this.swarmCaughtUp;
    this.swarmCaughtUp = false;
    const batches = this.swarmBatchList;
    if (batches.length === 0) return;
    const st = this.sim.state;
    const n = this.snapshottedCount;
    const elevation = this.retained.elevation;
    // One env and one input per renderer, rewritten here: a swarm frame allocates nothing per entity.
    const env = this.swarmEnv;
    env.simTick = this.sim.tickCount;
    env.simSec = presentationSimMs(this.sim.tickCount, alpha) / 1000;
    env.bodiesHidden = this.unitsDebugHidden || this.swarmDebugHidden;
    // `setQuiet` is only ever on around `onEvents` (`main.ts`), so `this.quiet` is false by the time a
    // frame paints; the latch is what carries a catch-up tick into this frame. Without it the first
    // frame after a catch-up tumbled every member it had lost, with a burst for each.
    env.quiet = this.quiet || caughtUp;
    for (let b = 0; b < batches.length; b++) batches[b].beginFrame(env);
    const events = this.swarmEvents;
    events.length = 0;
    const input = this.swarmInput;
    for (let i = 0; i < n; i++) {
      const type = this.sim.unitTypes[st.typeIdx[i]];
      const swarm = type.swarm;
      if (swarm === null) continue;
      const batch = this.swarmBatches.get(type.id);
      if (!batch) continue;
      const alive = st.alive[i] === 1;
      if (!alive && !batch.has(i)) continue;
      // An abduction (a mission `remove`) is not a death: the cloud just goes, nothing falls or dives.
      if (st.removed[i] === 1) {
        batch.forget(i);
        continue;
      }
      const wx = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
      const wy = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
      input.id = i;
      input.side = st.side[i];
      input.count = swarm.count;
      input.spreadTiles = fx.toNumber(swarm.spread);
      input.live = alive ? this.sim.swarmMembers(i) : 0;
      input.x = wx;
      input.z = wy;
      input.groundY = groundWorldY(elevation, this.sim.width, this.sim.height, wx, wy);
      input.liftY = this.airLiftY(i, alpha);
      input.yaw = meshYawFromFacing(fx.toNumber(st.facing[i]));
      input.drawn = unitIsDrawn(st.tunnelIn[i], st.side[i], this.fogViewer, wx, wy, this.fogVisibleAt);
      batch.updateEntity(input, this.swarmDiveRequests.get(i), events);
      // Everything of the dead entity that outlives it is in the batch's exits.
      if (!alive) batch.forget(i);
    }
    this.swarmDiveRequests.clear();
    const dt = this.frameDtSeconds(dtMs);
    for (let b = 0; b < batches.length; b++) {
      const batch = batches[b];
      const landings = batch.stepExits(dt);
      for (let k = 0; k < landings.length; k++) {
        const l = landings[k];
        if (l.showImpact) {
          this.spawnMissileImpactFx({
            x: l.x,
            y: l.z,
            headingTurns: l.headingTurns,
            power: l.power,
            scale: l.scale,
            miss: l.miss,
            munition: this.swarmMunitions[b] ?? undefined,
          });
        }
      }
      batch.finish();
    }
    // A member shot down throws its own spark-and-puff where it was hit. The batch pushes the event
    // only for a swarm that is drawn, so a fogged hostile swarm in a versus room throws nothing.
    for (let k = 0; k < events.length; k++) {
      const e = events[k];
      if (e.kind === 'down') this.spawnNamedBurst('swarm_member_down', e.x, e.z, 0);
    }
  }

  /**
   * E6 (GH-274) chunk C, spec 6.2: every laser carrier's beam for this frame.
   *
   * Per carrier weapon slot, `Sim.beamState` (target, dwell, locked: "as the next tick will see it",
   * allocating a little, once per slot per frame) and the `beam` events `onBeam` filed go through
   * `stepBeamLook`, which decides the look; this puts its two ends on the world. The ORIGIN is the
   * carrier's `rl_fire.muzzle` through its clone's live `turret_pivot` world matrix, so the beam
   * follows traverse, recoil and hull pitch and roll. The END of a swarm target is the member at
   * slot `live - 1` - the one the next `struck` removes, so the drone the beam is on is the drone
   * that falls - and of any other air target its interpolated position plus the air lift.
   *
   * Fogged: a beam is drawn only while its carrier AND its target are (`unitIsDrawn`, the vehicle
   * rule); a break's fade holds the last end the beam had. Presentation only, one-way: sim state in,
   * quads out. The weapon's `beam.dwellTicks` is read from the unit type, never hard-coded.
   */
  private updateBeams(alpha: number): void {
    const st = this.sim.state;
    const n = this.snapshottedCount;
    const nowMs = presentationSimMs(this.sim.tickCount, alpha);
    this.beamBatch.beginFrame(this.camera.zoom);
    this.beamShimmerWorldCount = 0;
    for (let i = 0; i < n; i++) {
      const type = this.sim.unitTypes[st.typeIdx[i]];
      for (let slot = 0; slot < type.weapons.length && slot < 2; slot++) {
        const beam = type.weapons[slot].beam;
        if (beam === null) continue;
        if (st.alive[i] === 0 || st.removed[i] === 1) {
          this.beamSlots.delete(i * 2 + slot);
          continue;
        }
        this.updateBeamSlot(i, slot, beam.dwellTicks, alpha, nowMs);
      }
    }
    this.beamBatch.finish();
  }

  private updateBeamSlot(i: number, slot: number, dwellTicks: number, alpha: number, nowMs: number): void {
    const st = this.sim.state;
    const key = i * 2 + slot;
    const bs = this.beamSlots.get(key) ?? this.newBeamSlot(key);
    const s = this.sim.beamState(i, slot);
    // An idle slot (no target, not locked out, both envelopes spent, nothing pending) draws nothing and
    // `stepBeamLook` would only restamp its clock: do exactly that and stop. The clock must still be
    // kept current, or the next beam's fade-in would read the whole idle gap as elapsed time and pop.
    if (
      bs.look.seen && s.target < 0 && !s.locked && bs.look.env === 0 && bs.look.lens === 0 &&
      bs.pendingStruckMs === null && !bs.pendingLockout
    ) {
      bs.look.lastMs = nowMs;
      bs.drawn = false;
      bs.rbLive = false;
      return;
    }
    const lockout = bs.pendingLockout;
    const look = stepBeamLook(
      bs.look,
      {
        target: s.target, dwell: s.dwell, locked: s.locked, dwellTicks, alpha, nowMs,
        struckAtMs: bs.pendingStruckMs, lockout,
      },
      bs.out
    );
    bs.pendingStruckMs = null;
    bs.pendingLockout = false;
    bs.drawn = false;
    bs.rbLive = false;
    const dark = !look.ribbon && !look.lens;
    if (dark && !lockout) return;

    const wx = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
    const wy = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
    const shown = unitIsDrawn(st.tunnelIn[i], st.side[i], this.fogViewer, wx, wy, this.fogVisibleAt);
    if (lockout && shown) {
      // Out of the power module at the carrier's BACK, drifting backwards and rising for 1.2 s
      // (`beam_vent.json`): from where the carrier is drawn this frame, aimed away from its facing.
      const facing = fx.toNumber(st.facing[i]) * Math.PI * 2;
      this.spawnNamedBurst('beam_vent', wx - Math.cos(facing) * BEAM_VENT_BACK_TILES, wy - Math.sin(facing) * BEAM_VENT_BACK_TILES, facing + Math.PI);
    }
    if (dark || !shown) return;

    const origin = this.beamTmp;
    this.beamOriginInto(i, wx, wy, origin);

    if (s.target >= 0) {
      const t = s.target;
      const tx = this.prevX[t] + (this.curX[t] - this.prevX[t]) * alpha;
      const ty = this.prevY[t] + (this.curY[t] - this.prevY[t]) * alpha;
      if (!unitIsDrawn(st.tunnelIn[t], st.side[t], this.fogViewer, tx, ty, this.fogVisibleAt)) {
        // The target is in fog: no beam into the dark, and no stale end to fade onto either.
        bs.haveEnd = false;
        return;
      }
      const end = this.beamTmpEnd;
      let found = false;
      if (this.sim.unitTypes[st.typeIdx[t]].swarm !== null) {
        const live = this.sim.swarmMembers(t);
        found = live > 0 && this.swarmMemberWorldPosition(t, live - 1, end);
      }
      if (!found) {
        end.set(tx, groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, tx, ty) + this.airLiftY(t, alpha), ty);
      }
      bs.endX = end.x;
      bs.endY = end.y;
      bs.endZ = end.z;
      bs.haveEnd = true;
    }
    // A ribbon needs both ends; a fade with no end ever held draws the lens glow alone.
    const ribbon = look.ribbon && bs.haveEnd;
    if (!ribbon) look.ribbon = false;
    if (!ribbon && !look.lens) return;

    const draw = this.beamDrawScratch;
    draw.ox = origin.x;
    draw.oy = origin.y;
    draw.oz = origin.z;
    draw.ex = bs.endX;
    draw.ey = bs.endY;
    draw.ez = bs.endZ;
    draw.look = look;
    if (!this.beamBatch.add(draw)) return;
    bs.drawn = true;
    const rb = bs.rb;
    rb.origin[0] = origin.x;
    rb.origin[1] = origin.y;
    rb.origin[2] = origin.z;
    rb.end[0] = bs.endX;
    rb.end[1] = bs.endY;
    rb.end[2] = bs.endZ;
    rb.ribbon = ribbon;
    rb.corePx = look.corePx;
    rb.coreAlpha = look.coreAlpha;
    rb.sheathPx = look.sheathPx;
    rb.sheathAlpha = look.sheathAlpha;
    rb.targetGlowTiles = look.targetGlowTiles;
    rb.lensGlowAlpha = look.lensGlowAlpha;
    rb.shimmerAmp = ribbon ? look.shimmerAmp : 0;
    rb.focus = look.focus;
    rb.pulse = look.pulse;
    bs.rbLive = true;
    if (ribbon && look.shimmerAmp > 0 && this.beamShimmerWorldCount < this.beamShimmerWorld.length) {
      const site = this.beamShimmerWorld[this.beamShimmerWorldCount++];
      site.x = bs.endX;
      site.y = bs.endY;
      site.z = bs.endZ;
      site.amp = look.shimmerAmp;
    }
  }

  private newBeamSlot(key: number): BeamSlotState {
    const bs: BeamSlotState = {
      look: newBeamLookState(), out: newBeamLook(), pendingStruckMs: null, pendingLockout: false,
      haveEnd: false, endX: 0, endY: 0, endZ: 0, drawn: false, rb: newBeamReadbackScratch(), rbLive: false,
    };
    this.beamSlots.set(key, bs);
    return bs;
  }

  /**
   * Where carrier `i`'s beam leaves: `rl_fire.muzzle` (turret-local, in the GLB's metres) through
   * the clone's live `turret_pivot` world matrix. The pivot's world matrix is brought up to date
   * HERE rather than read off the last render: `updateVehicleMeshes` has just rewritten its
   * rotation and recoil kick this frame and nothing has walked the scene since. A carrier with no
   * mesh yet (a proxy box, a GLB still in flight) or no muzzle falls back to the hull centre at
   * turret height.
   */
  private beamOriginInto(i: number, wx: number, wy: number, out: THREE.Vector3): void {
    const entity = this.vehicleMeshEntities.get(i);
    const pivot = entity?.turretPivot ?? null;
    if (entity && pivot) {
      const template = this.vehicleMeshTemplates.get(entity.templateKey);
      let muzzle = template ? this.beamMuzzles.get(template) : null;
      if (template && muzzle === undefined) {
        muzzle = vehicleMuzzleOf(template.root.userData as Record<string, unknown>, `${entity.typeId}.glb`);
        this.beamMuzzles.set(template, muzzle);
      }
      if (muzzle) {
        pivot.updateWorldMatrix(true, false);
        out.set(muzzle[0], muzzle[1], muzzle[2]).applyMatrix4(pivot.matrixWorld);
        return;
      }
    }
    out.set(wx, groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, wx, wy) + BEAM_FALLBACK_HEIGHT, wy);
  }

  /**
   * A `beam` event (E6 chunk C, spec 6.2). Files it for the next `updateBeams` (the pulse is
   * stamped with the EVENT's tick, so it is on the sim clock) and throws `beam_strike` where the beam
   * was last seen on its target; the lockout's `beam_vent` is thrown by the next `updateBeamSlot`,
   * from the carrier's drawn position. A beam is one-shot presentation and a catch-up (`quiet`) drops
   * it whole, as it drops every burst.
   */
  private onBeam(e: Extract<SimEvent, { kind: 'beam' }>): void {
    if (this.quiet) return;
    const st = this.sim.state;
    const type = this.sim.unitTypes[st.typeIdx[e.shooter]];
    const found = type.weapons.findIndex((w) => w.id === e.weaponId);
    const slot = found < 0 ? 0 : found;
    const key = e.shooter * 2 + slot;
    const bs = this.beamSlots.get(key) ?? this.newBeamSlot(key);
    if (e.phase === 'struck') {
      bs.pendingStruckMs = e.tick * BEAM_MS_PER_TICK;
      if (bs.drawn && bs.haveEnd) this.spawnNamedBurst('beam_strike', bs.endX, bs.endZ, 0);
      return;
    }
    // The vent leaves from the frame (`updateBeamSlot`), where the carrier's interpolated position and
    // its fog gate are both in hand.
    bs.pendingLockout = true;
  }

  /**
   * Hands the fog pass this frame's heat-shimmer sites: each lasing beam's target end, projected
   * through the camera that draws the frame. An empty list is `uShimmerCount = 0`, which skips the
   * whole block in the shader (a frame with no beam is bit-identical to one without the feature).
   */
  private feedBeamShimmer(camera: THREE.OrthographicCamera, alpha: number): void {
    const sites = this.beamShimmerScratch;
    sites.length = 0;
    const world = this.beamShimmerWorld;
    const count = this.beamShimmerWorldCount;
    const pool = this.beamShimmerPool;
    const aspect = this.width / Math.max(this.height, 1);
    // A site off the frame distorts nothing the player can see, so it must not spend one of the
    // eight slots a visible beam could have used: the cap counts what is ON screen.
    for (let k = 0; k < count && sites.length < SHIMMER_MAX_SITES; k++) {
      const w = world[k];
      const ndc = this.beamTmp.set(w.x, w.y, w.z).project(camera);
      const site = pool[sites.length];
      shimmerSiteInto(site, ndc.x, ndc.y, w.amp, this.camera.zoom, this.height);
      if (shimmerSiteOnScreen(ndc.x, ndc.y, site[2], aspect)) sites.push(site);
    }
    if (this.fogPass === null) {
      this.beamShimmerFed = 0;
      return;
    }
    this.fogPass.setShimmer(sites, this.width, this.height, presentationSimMs(this.sim.tickCount, alpha) / 1000);
    this.beamShimmerFed = sites.length;
  }

  private updateProxyBoxes(alpha: number): void {
    if (this.meshFailures.size === 0) return;
    const st = this.sim.state;
    const n = this.snapshottedCount;
    const entries = this.proxyEntries;
    entries.length = 0;
    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 0) continue;
      const type = this.sim.unitTypes[st.typeIdx[i]];
      if (!this.meshFailures.has(type.id)) continue;
      if (this.meshUnitTemplates.has(type.id) || this.vehicleMeshTemplates.has(this.vehicleTemplateKey(type.id, st.side[i]))) continue;
      const x = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
      const z = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
      if (this.unitsDebugHidden || !unitIsDrawn(st.tunnelIn[i], st.side[i], this.fogViewer, x, z, this.fogVisibleAt)) continue;
      const cls = RING_CLASS_OVERRIDE[type.id] ?? ringClassOf(type);
      const lift = type.isAir ? this.airLiftY(i, alpha) : 0;
      const facing = fx.toNumber(st.facing[i]);
      const dims = proxyBoxDims(type.id, cls);
      // Centred on the hull, not the origin: game facing `f` points along
      // (cos 2*pi*f, sin 2*pi*f) on world X/Z, the same convention the turret
      // spring's goal angle uses.
      const bx = x + Math.cos(facing * Math.PI * 2) * dims.offsetAlong;
      const bz = z + Math.sin(facing * Math.PI * 2) * dims.offsetAlong;
      entries.push({
        x: bx,
        z: bz,
        groundY: groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, bx, bz) + lift,
        yaw: meshYawFromFacing(facing),
        dims,
        side: st.side[i],
      });
    }
    if (entries.length === 0 && this.proxyBoxes === null) return;
    if (this.proxyBoxes === null) {
      this.proxyBoxes = new ProxyBoxBatch(this.scene, this.opts.teamColors, (side) => colorSlot(side, this.viewer));
    }
    this.proxyBoxes.update(entries);
  }

  /**
   * The pooled, modelled muzzle-flash mesh (`units/muzzle-flash.ts`'s own
   * top comment) -- loads `art/meshes/vfx/muzzle_flash.glb` ONCE (there is
   * only one asset, unlike `loadVehicleMesh`/`loadMeshUnit`, which key a
   * per-unit-type map) and adds its three pooled `InstancedMesh` zones to
   * the scene. Called once by `main.ts`, inside the same `wantMesh` branch
   * (`!flags.nomesh` -- meshes are the default on `three` since the mesh
   * flip, and `&nomesh` is the opt-out) every other mesh asset in this
   * backend already loads from -- `onFire` falls back to the authored
   * particle for any `mesh_flash` layer until this resolves
   * (`MuzzleFlashManager.ready`), so a caller that never invokes this at
   * all (Pixi; three.js under `&nomesh`) is a silent, correct no-op, not a
   * missing effect.
   */
  async loadMuzzleFlashMesh(glbUrl: string): Promise<void> {
    const meshes = await this.muzzleFlashes.load(glbUrl);
    this.scene.add(...meshes);
    // GH-943 P3 (T11): built after `init`, so the node adoption at init never saw them.
    for (const m of meshes) this.queueNodeAdoption(m);
  }

  /**
   * The pooled, modelled explosion-burst mesh (`units/explosion-burst.ts`'s
   * own top comment) -- loads `art/meshes/vfx/explosion_burst.glb` ONCE and
   * adds its three pooled `InstancedMesh` zones to the scene. Mirrors
   * `loadMuzzleFlashMesh` exactly, including the same silent-no-op contract
   * for a caller that never invokes this (Pixi; three.js under `&nomesh`):
   * `spawnCollapseFx` falls back to `structure_collapse.json`'s own
   * authored `mesh_burst` particle layer until this resolves
   * (`ExplosionBurstManager.ready`).
   */
  async loadExplosionBurstMesh(glbUrl: string): Promise<void> {
    const template = await loadExplosionBurstTemplate(glbUrl);
    const burstMeshes = [...this.explosionBursts.adopt(template), ...this.collapseFlashBursts.adopt(template)];
    this.scene.add(...burstMeshes);
    // GH-943 P3 (T11): built after `init`, so the node adoption at init never saw them.
    for (const m of burstMeshes) this.queueNodeAdoption(m);
  }

  /**
   * The pooled, modelled smoke-plume mesh (`units/smoke-plume.ts`'s own top
   * comment) -- loads `art/meshes/vfx/smoke_plume.glb` ONCE and adds its
   * three pooled `InstancedMesh` zones to the scene. Mirrors
   * `loadExplosionBurstMesh` exactly, including the same silent-no-op
   * contract for a caller that never invokes this (Pixi; three.js under
   * `&nomesh`): `spawnCollapseFx` falls back to `structure_collapse.json`'s
   * own authored `mesh_plume` particle layer until this resolves
   * (`SmokePlumeManager.ready`).
   */
  async loadSmokePlumeMesh(glbUrl: string): Promise<void> {
    const meshes = await this.smokePlumes.load(glbUrl);
    this.scene.add(...meshes);
    // GH-943 P3 (T11): built after `init`, so the node adoption at init never saw them.
    for (const m of meshes) this.queueNodeAdoption(m);
  }

  /**
   * Building meshes (mesh-unit-contract v2): loads
   * `art/meshes/buildings/<type>.glb` (and, when `wreckUrl` is given,
   * `<type>_wreck.glb`), builds one or two `BuildingMeshTemplate`s, and
   * files them under `structureId` -- the mesh counterpart of
   * `loadStructureSprite`.
   *
   * **`wreckUrl` is `null` from the shipping caller since 2026-09-08**, and
   * the wreck arrives later through `loadBuildingWreckMesh` (level load
   * time, step 3). The parameter stays because the two-argument form is the
   * honest one for anybody loading a type outright -- a test, a future
   * tool -- and because splitting the METHOD in two while leaving the
   * capability only in the deferred path would make "load this building" a
   * thing no single call can do.
   *
   * `wallColorKey` is looked up here, once, from `Sim.structureTypes` --
   * never from `@lions/data` (this package must not import it) -- and
   * threaded into BOTH templates: idle and wreck share the same building's
   * wall colour (`building-mesh-role.ts`'s own top comment explains why a
   * wrecked wall still wants its own type's stone, not a generic rubble
   * tone). Throws if `structureId` names no known structure type -- there is
   * no wall colour to build a template with, matching every other member in
   * this class that fails loudly rather than fabricating one (this file's
   * own top comment, "Three kinds of not-yet-implemented member").
   *
   * `terrainDirty = true` for the identical reason `loadStructureSprite`
   * sets it: `composeTerrain`'s `hasArt` callback (below, `rebuildTerrain`)
   * must stop drawing this type's procedural box the instant its mesh art
   * is available.
   */
  /**
   * GH-2017: upload a template's textures now, through three's own `initTexture`, so `releaseImageAfterUpload` closes each
   * decoded bitmap at once. Meant for a full-art template behind an own-bake LOD1 twin: below zoom 2 the twin draws and the
   * full art does not, so its textures were never uploaded and their bitmaps (the shanty's three 2048 maps, 48 MiB) stayed
   * decoded in the page for the whole mission (`pnpm perf:memory`, decoded ImageBitmaps). Uploading them costs the GPU what
   * the full art cost before the twin, and nothing is decoded twice. The textures' sampling is final at load (nothing
   * re-uploads a building map), so the upload is the only one. A node boot has no `glRenderer`, and keeps its bitmaps (its
   * release is off anyway, GH-943 P0).
   */
  private uploadTemplateTextures(template: BuildingMeshTemplate): void {
    const gl = this.glRenderer;
    if (gl === null) return;
    const seen = new Set<THREE.Texture>();
    for (const m of template.materials) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture && !seen.has(v)) seen.add(v);
    }
    for (const t of seen) gl.initTexture(t);
  }

  async loadBuildingMesh(
    structureId: string,
    idleUrl: string,
    wreckUrl: string | null,
    /** Field works (#277 Task 13): the `_construction` GLB of a buildable
     *  work; absent for every other type (which draws its standing mesh
     *  from the first frame). */
    constructionUrl?: string,
    /** GH-974: the lower-detail twin of the standing mesh, drawn by the instanced per-tile path below
     *  `STRUCTURE_LOD1_BELOW_ZOOM`. Zero materials; drawn with the standing mesh's own. A failure to
     *  load it (or to pair it) is a `console.error` and the type keeps its full art at every zoom. */
    lod1Url?: string
  ): Promise<void> {
    const structureType = this.sim.structureTypes.find((t) => t.id === structureId);
    if (!structureType) {
      throw new Error(`loadBuildingMesh: unknown structure type "${structureId}"`);
    }
    const wallColorKey = structureType.color;
    // What the wall is MADE of, keyed by type id -- masonry courses, poured-
    // concrete form-work banding, or flat. Resolved here, once, beside
    // `wallColorKey` and threaded into both templates for the same reason: a
    // wrecked masonry wall is still masonry.
    const wallSurface = wallSurfaceForBuilding(structureId);

    // The named textured opt-out -- see `units/textured-building.ts`. The
    // LIST lives there and is answered here, once, for both states: a
    // building's wreck is the same asset class as its standing state and a
    // type whose idle draws its own bake would look absurd collapsing into
    // a palette-painted pile.
    const allowTextured = TEXTURED_BUILDING_TYPES.has(structureId);

    const idleTemplate = await loadBuildingMeshTemplate(
      idleUrl,
      wallColorKey,
      wallSurface,
      allowTextured,
      false,
      wallTreatmentOf(structureType)
    );
    // GH-1438 E2: a gate GLB that lacks `leaf_l` or `leaf_r` cannot swing. It is NOT registered, so `hasArt` stays false and
    // the proxy keeps drawing (drawing a frozen frame under the proxy's leaves would double the gate). One console.error.
    if (structureType.gate !== null) {
      const missing = missingGateLeaves(idleTemplate.root);
      if (missing.length > 0) {
        reportGateLeavesMissing(structureId, missing, this.gateArt.reported);
        disposeBuildingMeshTemplate(idleTemplate);
        return;
      }
    }
    this.adoptEnvironment(idleTemplate.materials, 'building');
    if (this.opts.maxTextureSize !== undefined) await capTextureSize(idleTemplate.root, this.opts.maxTextureSize);
    // The twin is fetched BEFORE the standing template goes live, so a tile stood up by the next
    // `updateBuildingMeshes` is in the twin's sets from its first frame.
    let lod1Template: BuildingMeshTemplate | null = null;
    if (lod1Url && structureType.perTile && !constructionUrl) {
      try {
        lod1Template = await loadBuildingMeshTemplate(lod1Url, wallColorKey, wallSurface, false, false, wallTreatmentOf(structureType));
      } catch (e) {
        console.error(`loadBuildingMesh: ${structureId} LOD1 twin ${lod1Url} failed to load; drawing full art at every zoom`, e);
      }
    }
    // The clone-drawn types (the house) keep their twin as a template of their own. It ships its OWN bake (a
    // textured building: `TEXTURED_BUILDING_TYPES` names `<id>_lod1`), so it owns its material and texture.
    let cloneLod1: BuildingMeshTemplate | null = null;
    if (lod1Url && !structureType.perTile && !constructionUrl) {
      try {
        cloneLod1 = await loadBuildingMeshTemplate(lod1Url, wallColorKey, wallSurface, TEXTURED_BUILDING_TYPES.has(`${structureId}_lod1`), false, wallTreatmentOf(structureType));
        this.adoptEnvironment(cloneLod1.materials, 'building');
        if (this.opts.maxTextureSize !== undefined) await capTextureSize(cloneLod1.root, this.opts.maxTextureSize);
      } catch (e) {
        cloneLod1 = null;
        console.error(`loadBuildingMesh: ${structureId} LOD1 twin ${lod1Url} failed to load; drawing full art at every zoom`, e);
      }
    }
    const previousIdle = this.buildingMeshIdleTemplates.get(structureId);
    if (previousIdle) {
      // `buildingMeshIdleEntities` is keyed by STRUCTURE INDEX, not type --
      // every OTHER mesh-enabled type's clones live in this same map, so a
      // reload must tear down only the entries belonging to THIS type
      // (`sim.structures.typeIdx[s]` resolved back to its own id), not the
      // whole map. Not exercised by any real caller today (`main.ts`'s
      // `MESH_BUILDINGS` is static, loaded once), same caveat
      // `loadMeshUnit`/`loadVehicleMesh` already carry for their own reload
      // paths -- but wrong is wrong whether or not it is reachable yet.
      const st = this.sim.structures;
      for (const [s, root] of this.buildingMeshIdleEntities) {
        if (this.sim.structureTypes[st.typeIdx[s]].id !== structureId) continue;
        this.scene.remove(root);
        this.buildingMeshIdleEntities.delete(s);
        this.dropBuildingHoles(s);
        this.removeLod1Entity(s);
        this.buildingDamageBand.delete(s);
      }
      const staleLod = this.buildingMeshLod1Templates.get(structureId);
      if (staleLod) {
        disposeBuildingMeshTemplate(staleLod);
        this.buildingMeshLod1Templates.delete(structureId);
      }
      // The instanced tiles of this type, and the band they were last drawn at.
      this.structureInstances.dropIdle(structureId);
      for (const s of [...this.buildingDamageBand.keys()]) {
        if (this.sim.structureTypes[st.typeIdx[s]].id === structureId) this.buildingDamageBand.delete(s);
      }
      // The scar memo is keyed by the OLD template's materials.
      this.buildingScars.get(structureId)?.dispose();
      this.buildingScars.delete(structureId);
      disposeBuildingMeshTemplate(previousIdle);
    }
    this.buildingMeshIdleTemplates.set(structureId, idleTemplate);
    if (cloneLod1) this.buildingMeshLod1Templates.set(structureId, cloneLod1);
    // GH-974: a per-tile type with no construction mesh draws instanced, if its
    // template can (every mesh at the root's own frame). The tiles are stood up
    // by the next `updateBuildingMeshes`.
    // GH-2030: and a clone-drawn building of the explicit list (`INSTANCED_BUILDING_TYPES`) draws instanced the same way,
    // in 32-tile chunks on every map. Its twin keeps its own bake (`cloneLod1`); a gate or a construction type never does.
    const drawsInstanced = (structureType.perTile || isInstancedBuildingType(structureId)) && !constructionUrl && structureType.gate === null;
    // GH-2181: whether the instanced twin was KEPT (a disposed one has nothing left to hold or restore).
    let lod1Kept = false;
    if (drawsInstanced && instanceableTemplate(idleTemplate)) {
      this.structureInstances.setIdleTemplate(structureId, idleTemplate, structureType.perTile ? undefined : STRUCTURE_CHUNK_TILES_BUILDING);
      if (cloneLod1 && !this.structureInstances.setIdleLod1(structureId, cloneLod1, true)) {
        console.error(`loadBuildingMesh: ${structureId} LOD1 twin ${lod1Url} is not instanceable; its clones keep it, its instances draw full art at every zoom`);
      } else if (cloneLod1 && UPLOAD_FULL_ART_AT_LOAD.has(structureId)) {
        this.uploadTemplateTextures(idleTemplate);
      }
      if (lod1Template) {
        if (this.structureInstances.setIdleLod1(structureId, lod1Template)) lod1Kept = true;
        if (!lod1Kept) {
          console.error(`loadBuildingMesh: ${structureId} LOD1 twin ${lod1Url} does not pair with its standing mesh by rl_role; drawing full art at every zoom`);
          disposeBuildingMeshTemplate(lod1Template);
        } else {
          // Only the twin's geometries are kept (`StructureInstances` owns them now). The loader painted each
          // mesh a fresh ramp `MeshStandardMaterial` (no texture: the twin ships none); nothing draws with
          // them, so release them rather than leave one set per load.
          for (const m of lod1Template.materials) m.dispose();
        }
      }
    } else {
      this.structureInstances.dropIdle(structureId);
      if (lod1Template) disposeBuildingMeshTemplate(lod1Template);
    }
    // Measured off the STANDING template only -- a wreck is by definition
    // shorter, and the shroud has to cover the building that was there, not
    // the pile that replaces it. `Box3.setFromObject` walks the root's own
    // world matrix, which already carries `MESH_SCALE`, so the number is in
    // real world (tile) units with nothing left to convert.
    this.buildingMeshBounds.set(
      structureId,
      new THREE.Box3().setFromObject(idleTemplate.root).getSize(new THREE.Vector3())
    );
    // Where this type hangs a banner when it is held (`units/banner-
    // placement.ts`), read once here off the standing template, lit by THIS
    // map's sun -- 4-45 ms a type under node on an M3 Pro, so at load and
    // never in a frame. Only for a type that can be held at all.
    if (structureType.garrisonSlots > 0) {
      this.bannerSpots.set(structureId, bannerSpotFor(idleTemplate.root, sunDirectionFor(this.lightPreset)));
    }

    // GH-2181: the standing template's arrays go at its first upload, but its positions and index stay (`surfaceAlong` and
    // `worldGeometryOf` read them); a LOD1 twin, drawn but never read, lets all of it go. After everything above that reads a template.
    const treatment = wallTreatmentOf(structureType);
    this.holdBuildingTemplate(`${structureId}:standing`, idleTemplate, 'standing', () =>
      loadBuildingMeshTemplate(idleUrl, wallColorKey, wallSurface, allowTextured, true, treatment)
    );
    if (cloneLod1 && lod1Url) {
      const lodTextured = TEXTURED_BUILDING_TYPES.has(`${structureId}_lod1`);
      this.holdBuildingTemplate(`${structureId}:lod1`, cloneLod1, 'other', () =>
        loadBuildingMeshTemplate(lod1Url, wallColorKey, wallSurface, lodTextured, true, treatment)
      );
    } else this.heldBuildingGeometry.delete(`${structureId}:lod1`);
    if (lod1Template && lod1Url && lod1Kept) {
      this.holdBuildingTemplate(`${structureId}:lod1`, lod1Template, 'other', () =>
        loadBuildingMeshTemplate(lod1Url, wallColorKey, wallSurface, false, true, treatment)
      );
    }

    if (constructionUrl) await this.loadBuildingConstructionMesh(structureId, constructionUrl);
    if (wreckUrl) await this.loadBuildingWreckMesh(structureId, wreckUrl);

    this.terrainDirty = true;
  }

  /**
   * One building type's CONSTRUCTION template (#277 Task 13): a palette GLB,
   * the standing building's lower 45 % plus a scaffold kit, drawn clipped by
   * `progress x height` while the structure is unfinished. Re-entrant: a
   * reload tears down that type's live sites and disposes the old template.
   */
  async loadBuildingConstructionMesh(structureId: string, constructionUrl: string): Promise<void> {
    const structureType = this.sim.structureTypes.find((t) => t.id === structureId);
    if (!structureType) {
      throw new Error(`loadBuildingConstructionMesh: unknown structure type "${structureId}"`);
    }
    const template = await loadBuildingMeshTemplate(
      constructionUrl,
      structureType.color,
      wallSurfaceForBuilding(structureId),
      false,
      false,
      wallTreatmentOf(structureType)
    );
    const previous = this.buildingMeshConstructionTemplates.get(structureId);
    if (previous) {
      const st = this.sim.structures;
      for (const [s, site] of this.buildingConstruction) {
        if (this.sim.structureTypes[st.typeIdx[s]].id !== structureId) continue;
        this.scene.remove(site.root);
        disposeConstructionClip(site.clip);
        this.buildingConstruction.delete(s);
      }
      disposeBuildingMeshTemplate(previous);
    }
    this.buildingMeshConstructionTemplates.set(structureId, template);
    // GH-2181: a construction site is drawn, never read for triangles.
    this.holdBuildingTemplate(`${structureId}:construction`, template, 'other', () =>
      loadBuildingMeshTemplate(constructionUrl, structureType.color, wallSurfaceForBuilding(structureId), false, true, wallTreatmentOf(structureType))
    );
    // A part-built work is cut by a per-clone clip plane: its type keeps the clone path.
    this.structureInstances.dropIdle(structureId);
    // The tiles stand up again as clones: forget the band they were drawn at so `refreshBuildingDamage` scars them.
    this.forgetDamageBands(structureId);
    this.buildingConstructionHeight.set(
      structureId,
      new THREE.Box3().setFromObject(template.root).getSize(new THREE.Vector3()).y
    );
    this.terrainDirty = true;
  }

  /**
   * One building type's WRECK template, on its own -- `loadBuildingMesh`
   * without the standing half.
   *
   * **Why it is separate: a wreck is 20% of a level's bytes and nobody is
   * waiting for it.** On `beit_sahwan_outskirts` the five wreck GLBs are
   * 9.62 MiB of a 47.0 MiB level (`hall_wreck` alone is 3.77), and a
   * building takes MINUTES of play to fall -- the first one cannot collapse
   * before the player has even deployed, and most types on a map never fall
   * at all. `main.ts` therefore passes `wreckUrl: null` to `loadBuildingMesh`
   * and hands the wreck loads to `deferBuildingWreckMeshes`, which starts a
   * type's at the first hit on it (GH-2190, the lead's ruling of 20 Dec;
   * before it, every type's loaded two frames after deploy).
   *
   * **Nothing draws a hole or a procedural wreck while it is in flight.** A
   * building that dies before its type's template lands (killed from
   * untouched, by a charge or a D9) keeps its STANDING clone under the
   * collapse cloud (`updateBuildingMeshes`, `wreckAwaited`), as a cold wreck
   * does (GH-469), and its death starts the load if no hit did.
   * `updateBuildingMeshes` revisits every dead structure each frame and
   * stands the mesh wreck up on the first frame a warm template exists (its
   * `!this.buildingMeshWreckEntities.has(s)` guard is what makes that
   * self-healing rather than a one-shot). The hold lasts at most the cloud's
   * life (`wreckHoldLeftMs`); a load that stalls past it lets the standing
   * clone go, and the wreck stands up when it lands. A load that fails draws
   * no wreck mesh for the type, only its collapse rubble.
   *
   * Re-entrant like `loadBuildingMesh`: a second call for the same type
   * tears down that type's live wreck clones and disposes the old template
   * first.
   */
  async loadBuildingWreckMesh(structureId: string, wreckUrl: string): Promise<void> {
    const structureType = this.sim.structureTypes.find((t) => t.id === structureId);
    if (!structureType) {
      throw new Error(`loadBuildingWreckMesh: unknown structure type "${structureId}"`);
    }
    // Resolved here rather than passed in, so this method is callable on its
    // own -- and resolved the SAME three ways `loadBuildingMesh` resolves
    // them, because a wrecked masonry wall is still that type's masonry
    // (`building-mesh-role.ts`'s own top comment).
    const wreckTemplate = await loadBuildingMeshTemplate(
      wreckUrl,
      structureType.color,
      wallSurfaceForBuilding(structureId),
      TEXTURED_BUILDING_TYPES.has(structureId),
      // GH-469: a wreck is drawn only when one of these collapses, so its
      // textures stay encoded until the type is first hit (`warmWreck`).
      true,
      // The same concrete standing and fallen (#643).
      wallTreatmentOf(structureType)
    );
    // GH-2190: a load now starts mid-battle, so a parse landing after the player has left is likelier: it is dropped, not filed.
    if (this.disposed) {
      disposeBuildingMeshTemplate(wreckTemplate);
      return;
    }
    this.adoptEnvironment(wreckTemplate.materials, 'building');
    const previousWreck = this.buildingMeshWreckTemplates.get(structureId);
    if (previousWreck) {
      const st = this.sim.structures;
      for (const [s, root] of this.buildingMeshWreckEntities) {
        if (this.sim.structureTypes[st.typeIdx[s]].id !== structureId) continue;
        this.scene.remove(root);
        this.buildingMeshWreckEntities.delete(s);
      }
      this.structureInstances.dropWreck(structureId);
      for (const s of [...this.instancedSettling.keys()]) {
        if (this.sim.structureTypes[this.sim.structures.typeIdx[s]].id === structureId) this.instancedSettling.delete(s);
      }
      disposeBuildingMeshTemplate(previousWreck);
    }
    this.buildingMeshWreckTemplates.set(structureId, wreckTemplate);
    if (
      (structureType.perTile || isInstancedBuildingType(structureId)) &&
      !this.buildingMeshConstructionTemplates.has(structureId) &&
      structureType.gate === null &&
      instanceableTemplate(wreckTemplate)
    ) {
      this.structureInstances.setWreckTemplate(structureId, wreckTemplate, structureType.perTile ? undefined : STRUCTURE_CHUNK_TILES_BUILDING);
    }
    if (hasColdTextures(wreckTemplate.root)) this.coldWreckTypes.add(structureId);
    else this.coldWreckTypes.delete(structureId);
    // GH-2181: a wreck is drawn, never read for triangles. Its arrays go at the first collapse of the type, which is its first upload.
    this.holdBuildingTemplate(`${structureId}:wreck`, wreckTemplate, 'other', () =>
      loadBuildingMeshTemplate(
        wreckUrl,
        structureType.color,
        wallSurfaceForBuilding(structureId),
        TEXTURED_BUILDING_TYPES.has(structureId),
        true,
        wallTreatmentOf(structureType)
      )
    );
    // No terrain rebuild (GH-2190): the terrain reads only the STANDING
    // templates (`hasArt`), and this arrival now comes mid-battle, at the
    // first hit, where a rebuild and a new minimap photograph would be paid
    // at the worst moment. `updateBuildingMeshes` stands the wreck up itself.
  }

  /**
   * Task 6: loads every decor GLB (`urls` keyed `<family>_<variant>`, one
   * entry per `art/meshes/decor/*.glb`) and keeps its role-tagged geometry --
   * the decor counterpart of `loadBuildingMesh`/`loadMeshUnit`, except decor
   * never becomes a scene entity of its own the way a template's clones do:
   * `rebuildTerrain` reads `decorSet` back out through `buildDecorMesh`
   * instead, every full rebuild.
   *
   * Three seam fixes a whole-branch review found before this method existed
   * (this task's own brief numbers them 1, 2 and part of 4):
   *
   *  1. `gltf.scene.scale.setScalar(MESH_SCALE)` -- every unit/vehicle/
   *     building loader applies `MESH_SCALE` to its own root
   *     (`mesh-anim.ts`'s own constant: "Blender builds at 3 units per
   *     tile"). Decor is authored to the identical mesh contract and ships
   *     3x oversized without it. Applied to the GLTF's own root, BEFORE the
   *     bake below, so the scale folds into the same world-matrix multiply
   *     rather than needing a second, separate one.
   *  2. `mesh.updateWorldMatrix(true, false)` then `mesh.geometry.clone().
   *     applyMatrix4(mesh.matrixWorld)` -- a mesh's own `.geometry` is in
   *     its LOCAL space; a multi-part decor GLB (the rock-cluster case)
   *     collapses every part onto the origin without baking each part's
   *     node transform first. `updateParents: true` recomputes the whole
   *     ancestor chain -- including the scale just set above -- rather than
   *     relying on a render loop this loader runs well before ever reaching.
   *  3. The clone in (2) means THIS renderer now owns that geometry, not
   *     GLTFLoader's own scene graph -- nothing else will ever dispose it.
   *     `disposeDecorGeometrySet` is the other half: called on the outgoing
   *     set here (a reload releases its predecessor, the same order every
   *     other `load*` method above uses for its own previous template) and
   *     again from `dispose()`.
   *
   * `rl_role` is validated against the closed decor vocabulary with
   * `isDecorMeshRole` -- a mesh carrying an unrecognised role throws rather
   * than silently guessing a colour, the "throws by design" contract
   * `decor-role.ts`'s own `rampForDecorRole` already documents for exactly
   * this string. A family with no `rl_role`-tagged mesh at all (a failed
   * fetch never reaches this point -- `Promise.all` would already have
   * rejected) simply contributes no entry to `parts`, which `buildDecorMesh`
   * already treats as "lose this family's objects, not the frame".
   *
   * `terrainDirty = true` for the same reason `loadBuildingMesh` sets it
   * just above: whatever `rebuildTerrain` last drew (nothing, on the very
   * first call) is stale the instant new decor geometry is available.
   */
  async loadDecorMeshes(urls: ReadonlyMap<string, string>): Promise<void> {
    const parts = new Map<string, { role: DecorMeshRole; geometry: THREE.BufferGeometry }[]>();
    const textured = new Map<string, { geometry: THREE.BufferGeometry; map: THREE.Texture | null }>();
    await Promise.all(
      [...urls].map(async ([id, url]) => {
        const gltf = await gltfLoader().loadAsync(url);
        gltf.scene.scale.setScalar(MESH_SCALE);
        const list: { role: DecorMeshRole; geometry: THREE.BufferGeometry }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          // The textured branch, taken BEFORE `rl_role` is even looked at: a
          // textured decor mesh has no palette ramp and therefore no role to
          // carry, so the `rl_role === undefined` skip just below would drop
          // it silently and the ditch would simply never draw.
          //
          // Both locks are checked here, the same pair
          // `terrain/textured-decor.ts` documents. The flag says this mesh
          // ships a bake; the family list says whether it is allowed to. A
          // GLB that sets the flag from a family outside the list THROWS
          // rather than being quietly upgraded -- the runtime half of the
          // rule `tools/validate_mesh_assets.py` enforces on the bytes.
          if ((mesh.userData as { rl_textured?: boolean }).rl_textured === true) {
            if (!isTexturedDecorKey(id)) {
              throw new Error(
                `loadDecorMeshes: "${id}" declares rl_textured but its family is not in ` +
                  `TEXTURED_DECOR_FAMILIES -- add it there (and to TEXTURED_DECOR_EXEMPT ` +
                  `in tools/validate_mesh_assets.py) or drop the flag`
              );
            }
            const src = (mesh.material as THREE.MeshStandardMaterial | undefined)?.map;
            if (!src && id.endsWith(`_${LOD1_VARIANT}`)) {
              // GH-974: the LOD1 twin ships zero materials and a UV0 into `<family>_0`'s bake; it is paired with
              // that map below, once every part of this load has arrived.
              mesh.updateWorldMatrix(true, false);
              textured.set(id, { geometry: mesh.geometry.clone().applyMatrix4(mesh.matrixWorld), map: null });
              return;
            }
            if (!src) {
              throw new Error(
                `loadDecorMeshes: "${id}" declares rl_textured but carries no base_color map`
              );
            }
            mesh.updateWorldMatrix(true, false);
            textured.set(id, {
              // Baked into world space like the palette path's clone, and for
              // the same reason -- a mesh's own `.geometry` is in its local
              // space. UVs are deliberately NOT stripped here: they are what
              // the map is addressed by.
              geometry: mesh.geometry.clone().applyMatrix4(mesh.matrixWorld),
              map: prepareTexturedMap(src),
            });
            return;
          }
          const role = (mesh.userData as { rl_role?: string }).rl_role;
          if (role === undefined) return;
          if (!isDecorMeshRole(role)) {
            throw new Error(`loadDecorMeshes: unknown rl_role "${role}" in "${id}"`);
          }
          mesh.updateWorldMatrix(true, false);
          // `stripToBatchAttributes` normalises every decor geometry down to
          // position+normal. `BatchedMesh` takes its attribute set from the
          // first geometry added and rejects any later one that lacks a member
          // of it, and `tree_*.glb` ships a `uv` its foliage/trunk batch-mates
          // (grass, bush) do not -- which threw
          // `BatchedMesh: Added geometry missing "uv"` and killed the boot on
          // `wadi_halam_basin`. See that function's own doc comment.
          list.push({
            role,
            geometry: stripToBatchAttributes(
              mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
            ),
          });
        });
        if (list.length > 0) parts.set(id, list);
      })
    );
    // GH-974: pair each LOD1 twin with the map of its family's variant 0. A twin whose full part did not arrive
    // is dropped (the family then draws its full art at every zoom), never drawn with no texture.
    const pairedTextured = new Map<string, TexturedDecorPart>();
    for (const [id, part] of textured) {
      if (part.map !== null) {
        pairedTextured.set(id, { geometry: part.geometry, map: part.map });
        continue;
      }
      const full = textured.get(`${id.slice(0, -(LOD1_VARIANT.length + 1))}_0`);
      if (full?.map) pairedTextured.set(id, { geometry: part.geometry, map: full.map });
      else {
        console.error(`loadDecorMeshes: ${id} has no full part to take its map from; drawing the full art at every zoom`);
        part.geometry.dispose();
      }
    }
    this.disposeDecorGeometrySet(this.decorSet);
    this.disposeTexturedDecorSet(this.texturedDecorSet);
    this.decorSet = { parts };
    this.texturedDecorSet = { parts: pairedTextured };
    this.terrainDirty = true;
  }

  /** `disposeDecorGeometrySet`'s counterpart for the textured half. Disposes
   *  the map as well as the geometry: unlike the palette path's shared ramp
   *  material, each textured part owns a GPU texture that nothing else
   *  references once this set is replaced. */
  private disposeTexturedDecorSet(set: TexturedDecorSet): void {
    for (const part of set.parts.values()) {
      part.geometry.dispose();
      part.map.dispose();
    }
  }

  /**
   * Task 6, seam fix 3's other half: disposes every geometry
   * `loadDecorMeshes` cloned into a `DecorGeometrySet`. `disposeDecorMesh`
   * (`terrain/decor-mesh.ts`) deliberately does NOT reach these -- its own
   * geometries are per-BATCH copies `BatchedMesh.addGeometry` uploads fresh
   * every `rebuildTerrain` and disposes every subsequent one; these are the
   * SOURCE clones it reads from on every rebuild, living for this renderer's
   * whole life (or until a reload replaces them) rather than one rebuild's.
   */
  private disposeDecorGeometrySet(set: DecorGeometrySet): void {
    for (const list of set.parts.values()) {
      for (const part of list) part.geometry.dispose();
    }
  }

  /**
   * Ground plan 2, Task 5: loads every prop GLB (`urls` keyed by kind, one
   * entry per `art/meshes/props/*.glb` the map's plan asks for) into
   * `propSet`. `loadDecorMeshes`' shape exactly -- `MESH_SCALE` on the root,
   * each mesh's geometry cloned into world space and stripped to position +
   * normal -- with one step added: `bakePropColors` writes the role's lit
   * tone into a `color` attribute, because the prop batch is ONE material for
   * every kind (`prop-mesh.ts`'s top comment) and a role can no longer be a
   * material.
   *
   * A role outside `PROP_MESH_ROLES` THROWS, naming the kind. `validate:meshes`
   * already refuses such a file, so reaching here means a GLB nobody checked;
   * guessing a colour would hide that.
   *
   * `terrainDirty = true` afterwards, as `loadDecorMeshes` does: a late load
   * rebuilds the terrain, and with it the prop batch.
   */
  async loadPropMeshes(urls: ReadonlyMap<PropKind, string>): Promise<void> {
    const parts = new Map<PropKind, { role: PropMeshRole; geometry: THREE.BufferGeometry }[]>();
    await Promise.all(
      [...urls].map(async ([kind, url]) => {
        const gltf = await gltfLoader().loadAsync(url);
        gltf.scene.scale.setScalar(MESH_SCALE);
        const list: { role: PropMeshRole; geometry: THREE.BufferGeometry }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const role = (mesh.userData as { rl_role?: string }).rl_role;
          if (role === undefined || !isPropMeshRole(role)) {
            throw new Error(
              `loadPropMeshes: "${kind}" carries rl_role "${String(role)}", not one of ` +
                `${PROP_MESH_ROLES.join(', ')} -- validate:meshes refuses this file`
            );
          }
          mesh.updateWorldMatrix(true, false);
          list.push({
            role,
            geometry: bakePropColors(
              stripToBatchAttributes(mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)),
              role
            ),
          });
        });
        if (list.length > 0) parts.set(kind, list);
      })
    );
    this.disposePropGeometrySet(this.propSet);
    this.propSet = { parts };
    this.terrainDirty = true;
    // The tunnel props draw from this set (GH-227); their last rebuild may
    // have run before it landed.
    this.trailMeshDirty = true;
  }

  /** `disposeDecorGeometrySet`'s counterpart for the prop set's source clones. */
  private disposePropGeometrySet(set: PropGeometrySet): void {
    for (const list of set.parts.values()) {
      for (const part of list) part.geometry.dispose();
    }
  }

  /**
   * A one-shot: a marker blooms at the ordered point and fades -- Pixi's own
   * `this.orderMarkers.push({ x, y, ttl: 80 })` (`renderer.ts`'s
   * `addOrderMarker`). Phase C: `this.orderMarkers` graduates out of the
   * "truthful no-op" bucket this class's own top comment describes --
   * `updateOverlays` (`frame()`) decrements every entry's `ttl` once per
   * call and draws it as a fading crosshair (`orderMarkerSize`, `units/
   * overlays.ts`) until it expires, the identical shape `PixiRenderer.frame`
   * ()`'s own trailing pass uses.
   *
   * Reached from the pointer handler, never from a loop -- but at `main.ts:962`
   * it is NOT the last statement: a throw there skipped `production.setArmed`
   * and left the drag box stuck on screen.
   */
  addOrderMarker(x: number, y: number): void {
    this.orderMarkers.push({ x, y, ttl: ORDER_MARKER_TTL });
  }

  /**
   * GH-279: a dashed ring on the refuge for three seconds -- a second of
   * full strength, then a linear fade (`units/ground-ping.ts`). A call while
   * one is showing restarts it. The app calls it when a flight line is said
   * and when the tracker's "Show refuge" is pressed; it is never a standing
   * mark. Presentation only: it reads nothing from the sim beyond the ground
   * height under the point, and nothing reads it back.
   */
  pingRefuge(x: number, y: number): void {
    this.refugePing.restart(x, y);
  }

  /**
   * The tutorial focus ring is *state*, not a one-shot: set it and it stands
   * until cleared. So it retains, like its siblings above, rather than no-ops.
   *
   * Both halves run inside the 20 Hz tick loop (`main.ts:1233`/`:1238`)
   * whenever a tutorial is active -- which is every fresh-`localStorage` boot
   * of the first mission. Throwing there was the `updateHover` failure again:
   * 20 errors a second, and the tail of that block -- `tut.done`, the
   * completion flag, `runtime.completeObjective` -- never ran, so the tutorial
   * could not finish.
   *
   * Phase C: `updateOverlays` (`frame()`) now reads `this.retained
   * .tutorialFocus` every frame and draws the pulsing ring `renderer.ts`'s
   * own tutorial-focus block does (`g.poly(ringPts, true).stroke(...)`) --
   * the state this method retains was always correct, only nothing consumed
   * it until now.
   */
  setTutorialFocus(x: number, y: number, radius: number): void {
    this.retained.tutorialFocus = { x, y, radius };
  }
  clearTutorialFocus(): void {
    this.retained.tutorialFocus = null;
  }

  /** Whether `applyZoomFade` is the one holding each pass off, so it never
   *  re-enables a pass the `bloom` debug layer switched off. */
  private zoomFadeHeldAo = false;
  private zoomFadeHeldBloom = false;

  /**
   * `high` only (the passes exist nowhere else): fade the AO blend and the
   * bloom strength out as the camera pulls back (`zoom-fade.ts`). A pass is
   * skipped only at weight exactly 0. Frame-clock presentation, no sim read.
   */
  private applyZoomFade(): void {
    const w = zoomFadeWeight(this.camera.zoom);
    // GH-943 P1 (T7): the node path has no `aoPass`; its AO reads the same weight through the backend's control (the blend
    // uniform, and the pre-pass is skipped at exactly 0, as the legacy pass is disabled there).
    this.nodeBackend?.ao?.setBlend(w);
    const ao = this.aoPass as unknown as { enabled: boolean; blendIntensity: number } | null;
    if (ao) {
      ao.blendIntensity = w;
      if (w === 0 && ao.enabled) {
        ao.enabled = false;
        this.zoomFadeHeldAo = true;
      } else if (w > 0 && this.zoomFadeHeldAo) {
        ao.enabled = true;
        this.zoomFadeHeldAo = false;
      }
    }
    // GH-943 P1 (T5): the node chain's bloom is faded through its strength uniform (`BloomControl.setFade`).
    this.nodeBackend?.bloom.setFade(w);
    const bloom = this.bloomPass;
    if (bloom) {
      bloom.strength = BLOOM_STRENGTH * w;
      if (w === 0 && bloom.enabled) {
        bloom.enabled = false;
        this.zoomFadeHeldBloom = true;
      } else if (w > 0 && this.zoomFadeHeldBloom) {
        bloom.enabled = true;
        this.zoomFadeHeldBloom = false;
      }
    }
  }

  /** Defilade Task 2: refit the sun's shadow box to `camera`
   *  (`'view'`), or put the map-wide box back once after a switch (`'map'`). */
  private updateShadowFit(camera: THREE.OrthographicCamera, force?: ShadowFitMode): void {
    const mode = force ?? this.shadowFitMode;
    if (mode === 'map' && !this.shadowFitDirty) return;
    const w = this.sim.width;
    const h = this.sim.height;
    let maxLevel = 0;
    const levels = this.retained.elevationLevels;
    if (levels) for (let i = 0; i < levels.length; i++) if (levels[i] > maxLevel) maxLevel = levels[i];
    this.lastShadowFit = fitShadowBox(
      this.sceneLights.sun,
      mode,
      camera,
      this.resolvedLights.direction,
      new THREE.Vector3(w / 2, 0, h / 2),
      shadowBoxRadius(w, h),
      -1,
      maxLevel * SHADOW_WORLD_PER_LEVEL + 4,
      this.shadowFitSnap
    );
    this.shadowFitDirty = mode === 'view';
  }

  /** Defilade Task 2 debug seam (reached through `__lions.renderer`
   *  by the A/B harness): switch the shadow box fit live. */
  setShadowFit(mode: ShadowFitMode, snap = true): void {
    this.shadowFitMode = mode;
    this.shadowFitSnap = snap;
    this.shadowFitDirty = true;
  }

  /** Defilade Task 5 debug seam: the crater rim's gain and shape
   *  (bowl depth, rim height, in crater radii). */
  private craterRimGain = CRATER_RIM_GAIN;
  setCraterRim(gain: number, bowlDepth?: number, rimHeight?: number): void {
    this.craterRimGain = gain;
    this.decalMaterial.uniforms.uRimGain.value = gain;
    const shape = this.decalMaterial.uniforms.uRimShape.value as THREE.Vector2;
    if (bowlDepth !== undefined) shape.x = bowlDepth;
    if (rimHeight !== undefined) shape.y = rimHeight;
  }

  /** The last fit, for the harness: texel size, extents, centre. */
  shadowFitInfo(): ShadowFitResult | null {
    return this.lastShadowFit;
  }

  /** Reconfigures `viewCamera` in place and returns it -- never a fresh
   *  instance, because `RenderPass` (and Task 13's AO pass) holds the one it
   *  was built with. See the field's own doc comment. */
  private threeCamera(): THREE.OrthographicCamera {
    // R-K: a COPY. `this.camera` is the object `packages/app` owns and writes
    // every frame for panning and edge-pan; a shake written into it would
    // fight those writes and leak presentation state across the api.ts seam.
    // The consequence is deliberate: in-scene overlays (band 4) shake with
    // the world because they are scene objects, while `worldToScreen` and
    // `screenToWorldThree` stay unshaken -- so no DOM element jitters, and a
    // click during a shake lands on the tile the player aimed at.
    //
    // `shakeOffsetPx` answers in SCREEN PIXELS (the schema's `amplitude_px`)
    // and this camera is described in TILES, so the offset has to go through
    // the projection's INVERSE -- see `cameraShiftedByPx` below, and read its
    // comment before changing either.
    const { dx, dy } = shakeOffsetPx(this.shakeState, this.camera.x, this.camera.y);
    return updateDimetricCamera(
      this.cameraShiftedByPx(dx, dy),
      { width: this.width, height: this.height },
      this.viewCamera
    );
  }

  /**
   * `this.camera`, displaced so the view moves by exactly `(dx, dy)` SCREEN
   * PIXELS at the current zoom -- and never `this.camera` itself (R-K, see
   * `threeCamera` above).
   *
   * **This is the dimetric projection's inverse, not a per-axis division,
   * and the difference is not small.** `worldToScreen` is
   * `x = (wx - wy) * TILE_W / 2`, `y = (wx + wy) * TILE_H / 2` (`project.ts`'s
   * `isoX`/`isoY`), so BOTH screen axes depend on BOTH world axes. Dividing
   * `dx` by `TILE_W * zoom` and `dy` by `TILE_H * zoom` -- which an earlier
   * version of this method did, claiming it was "exactly what `worldToScreen`
   * multiplies by" -- inverts a projection that does not exist: it is the
   * inverse of `x = wx * TILE_W`, `y = wy * TILE_H`. Projecting the result
   * back through `worldToScreen` returns roughly 0.64x the authored
   * magnitude, rotated about 34 degrees, at every zoom. An authored 9 px peak
   * landed as ~5.7 px along the wrong axis.
   *
   * The arithmetic here is `screenToWorldFlat`'s own last line
   * (`project.ts`), applied to a DELTA rather than to an absolute point:
   * undo the zoom to get unscaled iso offsets, then
   * `wx = sx / TILE_W + sy / TILE_H`, `wy = sy / TILE_H - sx / TILE_W`.
   * Substituting back gives `isoX(wx, wy) === sx` and `isoY(wx, wy) === sy`
   * exactly, which is the round-trip `ThreeRenderer.blast.test.ts` asserts to
   * 0.01 px at both ends of `main.ts`'s 0.35-2.5 zoom clamp. It is not
   * `screenToWorldFlat` itself because that function adds the viewport centre
   * and the camera's own iso position, both of which cancel in a difference
   * and neither of which this caller has a use for.
   *
   * The identity branch is not an optimisation: it returns `this.camera`
   * itself on every frame with nothing live, so the steady state allocates
   * nothing at all.
   */
  private cameraShiftedByPx(dx: number, dy: number): Camera {
    if (dx === 0 && dy === 0) return this.camera;
    const sx = dx / this.camera.zoom;
    const sy = dy / this.camera.zoom;
    return {
      ...this.camera,
      x: this.camera.x + sx / TILE_W + sy / TILE_H,
      y: this.camera.y + sy / TILE_H - sx / TILE_W,
    };
  }

  /**
   * One squad entity's frame (motion pass, approved 5 Oct; `units/squad-rig.ts`
   * and `units/squad-motion.ts`). Every figure walks its own path to its own
   * slot -- the team's wedge turned to the line of travel, drifting, spread
   * wider when kneeling -- under its own clip player: its own phase, its own
   * cadence, its own stance, a stagger behind the man before it. Its legs
   * face where it is going; its upper body turns to the aim (at most 60 deg)
   * after the mixer, with any recoil on top. The unit's sim position is the
   * only input; nothing is written back.
   */
  private updateSquad(
    entity: MeshUnitEntity,
    squad: SquadRig,
    template: MeshUnitTemplate,
    i: number,
    c: {
      wx: number;
      wy: number;
      worldY: number;
      aimYaw: number;
      anim: UnitAnimInput;
      desiredClip: ClipName;
      depthTarget: number;
      heading: KneelHeading;
      fromSim: boolean;
      dt: number;
      nowS: number;
    }
  ): void {
    const M = METRES_PER_TILE;
    const vx = (this.curX[i] - this.prevX[i]) * SIM_HZ * M;
    const vz = (this.curY[i] - this.prevY[i]) * SIM_HZ * M;
    const speedM = Math.hypot(vx, vz);
    const moving = c.anim.speed > 0 && speedM > 0.05;
    const travelYaw = moving ? -Math.atan2(vz, vx) : c.aimYaw;
    // The wedge turns with the line of march, and to the aim when halted.
    if (!squad.started) {
      squad.formationYaw = travelYaw;
    } else {
      squad.formationYaw = approachAngle(squad.formationYaw, travelYaw, BODY_TURN_RAD_S * c.dt);
    }
    const fy = squad.formationYaw;
    entity.root.rotation.y = fy;
    const cos = Math.cos(fy);
    const sin = Math.sin(fy);
    const cx = c.wx * M;
    const cz = c.wy * M;
    // The unit's own depth history, so each man can follow it a beat late.
    const unitTarget = c.depthTarget;
    squad.depthHistory.push({ t: c.nowS, d: unitTarget, h: c.heading });
    while (squad.depthHistory.length > 2 && squad.depthHistory[1].t < c.nowS - 0.5) squad.depthHistory.shift();
    const entryAt = (t: number): { d: number; h: KneelHeading } => {
      const h = squad.depthHistory;
      for (let k = h.length - 1; k >= 0; k--) if (h[k].t <= t) return h[k];
      return h[0];
    };
    const unitDepthNow = this.unitDepth[i];
    this.unitDepth[i] = c.fromSim ? unitTarget : stepDepth(unitDepthNow, unitTarget, c.dt);
    const spread = 1 + KNEEL_SPREAD * this.unitDepth[i];
    const driftGain = Math.min(1, speedM / 1.5);
    for (const f of squad.figures) {
      if (!f.player || !f.group) continue;
      // The slot, in metres in the world.
      const [da, dc] = slotDrift(i, f.index, c.nowS);
      const lx = f.slot.x * spread + da * driftGain;
      const lz = f.slot.z * spread + dc * driftGain;
      // Root-local (x, z) -> world: three's rotation about +Y.
      const tx = cx + lx * cos + lz * sin;
      const tz = cz - lx * sin + lz * cos;
      if (!squad.started || !f.started) {
        f.follower.x = tx;
        f.follower.z = tz;
        f.follower.vx = vx;
        f.follower.vz = vz;
        f.yaw = travelYaw;
      } else {
        stepFollower(f.follower, tx, tz, vx, vz, c.dt);
      }
      const fs = Math.hypot(f.follower.vx, f.follower.vz);
      const wantYaw = fs > 0.4 ? -Math.atan2(f.follower.vz, f.follower.vx) : c.aimYaw;
      const prevYaw = f.yaw;
      f.yaw = f.started ? approachAngle(f.yaw, wantYaw, BODY_TURN_RAD_S * c.dt) : wantYaw;
      const yawRate = c.dt > 0 ? Math.abs(wrapAngle(f.yaw - prevYaw)) / c.dt : 0;
      // Group transform: the figure at its follower, turned to its own yaw,
      // about its own rest slot (root-local metres; the armature node is the
      // identity in every rig.py file).
      const ox = f.follower.x - cx;
      const oz = f.follower.z - cz;
      const lfx = ox * cos - oz * sin;
      const lfz = ox * sin + oz * cos;
      const dYaw = wrapAngle(f.yaw - fy);
      const rc = Math.cos(dYaw);
      const rs = Math.sin(dYaw);
      const rx = f.slot.x * rc + f.slot.z * rs;
      const rz = -f.slot.x * rs + f.slot.z * rc;
      const fg = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, f.follower.x / M, f.follower.z / M);
      f.group.position.set(lfx - rx, (fg - c.worldY) * M, lfz - rz);
      f.group.rotation.set(0, dYaw, 0);
      // Stance, a beat behind the unit.
      const stagger = STANCE_STAGGER_S[f.index % STANCE_STAGGER_S.length];
      const lagged = entryAt(c.nowS - stagger);
      const tgt = lagged.d;
      f.lastDepth = f.depth;
      f.depth = c.fromSim && stagger === 0 ? tgt : stepDepth(f.depth, tgt, c.dt);
      // The way the unit was going a beat ago, when the sim says; otherwise
      // the way this man's own depth is moving.
      f.heading = c.fromSim ? lagged.h : f.depth < f.lastDepth ? 'up' : f.depth > f.lastDepth ? 'down' : f.heading;
      // Steps: its own speed, or a turn in place.
      const stepM = Math.max(fs, yawRate * TURN_STEP_M_PER_RAD);
      const stepping = stepM > 0.15;
      let base: ClipName = c.desiredClip;
      if (base === 'idle' || base === 'fire') base = stepping ? 'move' : base;
      else if (base === 'move' || base === 'moveFire') base = stepping ? base : c.anim.firing ? 'fire' : 'idle';
      const k = kneelClipFor(base, f.depth, f.heading, f.player.actions.has('kneel'));
      const before = f.player.currentClip;
      applyMeshClip(f.player, k.clip, k.scrub === null ? undefined : { once: true });
      const action = f.player.actions.get(f.player.currentClip ?? k.clip);
      if (action && before !== f.player.currentClip && k.scrub === null) {
        action.time = clipPhase(i, f.index) * action.getClip().duration;
      }
      if (action) {
        if (k.scrub !== null) scrubAction(action, k.scrub);
        else if (isLocomotionClip(f.player.currentClip ?? '')) {
          const clip = f.player.currentClip as LocomotionClip;
          action.timeScale =
            gaitTimeScale(template.gait?.get(clip), stepM / M, cadenceScale(c.anim)) * cadenceMultiplier(i, f.index);
        } else action.timeScale = 1;
      }
      advanceMeshClipFades(f.player, c.dt);
      f.started = true;
    }
    squad.started = true;
    entity.mixer.update(c.dt);
    this.applyFigureAdditives(entity, squad, c.aimYaw, c.nowS, true, i, c.dt);
  }

  /**
   * After the mixer: each figure's upper body turned to the aim (a squad's
   * legs face their own heading, at most TWIST_MAX_RAD off) and any recoil
   * kick still running on its spine. World-space rotations about the spine's
   * own origin, so the arms and the weapon -- children of the spine -- come
   * with it and the hands stay on the grips.
   */
  /**
   * Pass C2/C4 (P5): every drawn infantry team within the sim's own
   * near-miss radius of a round that landed, already suppressed or pinned,
   * flinches -- unless the player asked for reduced motion. Dated on the
   * SIM clock like the shot latch, so a frozen frame repaints the same pose.
   */
  private flinchNear(x: number, y: number): void {
    const reduced = this.opts.reducedMotion?.() === true;
    if (reduced) return;
    const st = this.sim.state;
    const now = presentationSimMs(this.sim.tickCount, 0) / 1000;
    const r2 = FLINCH_RADIUS_TILES * FLINCH_RADIUS_TILES;
    for (const id of this.meshUnitEntities.keys()) {
      if (st.alive[id] !== 1) continue;
      const dx = this.curX[id] - x;
      const dy = this.curY[id] - y;
      if (dx * dx + dy * dy > r2) continue;
      if (!flinches(fx.toNumber(st.suppression[id]), st.pinned[id] === 1, st.routed[id] === 1, reduced)) continue;
      this.flinchSimS[id] = now;
    }
  }

  private applyFigureAdditives(
    entity: MeshUnitEntity,
    squad: SquadRig,
    aimYaw: number,
    nowS: number,
    twist: boolean,
    id: number,
    dt: number
  ): void {
    // The suppression lean (pass C2/C4, P2), read off the sim and written to
    // bones only: nothing here reaches back (invariant 4).
    const st = this.sim.state;
    const target = leanTarget(
      fx.toNumber(st.suppression[id]),
      st.pinned[id] === 1 || st.prisoner[id] === 1, // GH-18 B3b: the huddle is the fold; no lean on top once he unpins
      st.routed[id] === 1,
      this.entitySpeed[id] > 0
    );
    let dirty = true;
    for (const f of squad.figures) {
      if (!f.spine) continue;
      f.lean = stepLean(f.lean, target, dt);
      f.kicks = f.kicks.filter((k) => nowS - k.at < recoilSeconds(k.kind, k.rounds));
      const figYaw = twist && f.group ? f.yaw : entity.root.rotation.y;
      const turn = twist ? Math.max(-TWIST_MAX_RAD, Math.min(TWIST_MAX_RAD, wrapAngle(aimYaw - figYaw))) : 0;
      let pitch = 0;
      let yaw = 0;
      for (const k of f.kicks) {
        const r = recoilAt(k.kind, nowS - k.at, k.rounds);
        pitch += r.pitch;
        yaw += r.yaw;
      }
      // A negative pitch is forward (a launcher's own `lower`).
      pitch -= f.lean.spine + flinchPitch(nowS - this.flinchSimS[id]);
      const neck = f.neck !== null ? f.lean.neck : 0;
      const head = f.head !== null ? f.lean.head : 0;
      if (turn === 0 && pitch === 0 && yaw === 0 && neck === 0 && head === 0) continue;
      if (dirty) {
        entity.root.updateMatrixWorld(true);
        dirty = false;
      }
      if (turn + yaw !== 0) rotateBoneWorld(f.spine, SQUAD_UP, turn + yaw);
      if (pitch !== 0 || neck !== 0 || head !== 0) {
        const lateral = SQUAD_LATERAL.set(Math.sin(figYaw + turn), 0, Math.cos(figYaw + turn));
        if (pitch !== 0) rotateBoneWorld(f.spine, lateral, pitch);
        // Each later joint's parent world rotation is read fresh, after the
        // one above it has turned.
        if (neck !== 0 && f.neck) {
          f.spine.updateMatrixWorld(true);
          rotateBoneWorld(f.neck, lateral, -neck);
        }
        if (head !== 0 && f.head) {
          (f.neck ?? f.spine).updateMatrixWorld(true);
          rotateBoneWorld(f.head, lateral, -head);
        }
      }
    }
  }

  /** A shoulder-fired tube's backblast, a quarter tile behind the gunner,
   *  thrown backwards (the emitter's layers carry `direction_offset_deg` 180). */
  /** One named emitter's particles and light at (x, y), turned to `facingRad`
   *  (`data/vfx/<id>.json`, registered in `@lions/data`'s `vfxEmitters`). */
  private spawnNamedBurst(id: string, x: number, y: number, facingRad: number): void {
    const em = this.emitterLibrary.byName(id);
    if (!em || !this.particleSystem) return;
    const dirTurns = facingRad / (Math.PI * 2);
    const prio = em.budget_priority ?? 5;
    for (const layer of em.particles) {
      const offset = (layer.direction_offset_deg ?? 0) / 360;
      this.particleSystem.spawn(layer, x, y, dirTurns + offset, 1, prio, fxLayerIndex(em.layer, layer.additive ?? false));
    }
    if (em.light) {
      const gy = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, y);
      this.flashLights.spawn(x, y, gy, em.light, this.overlayColor(em.light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK));
    }
  }

  /**
   * E6 chunk B: files a swarm shooter's `fire` event as a dive request for `updateSwarms` to pair with
   * the exit the live-count drop produces this frame. Distance is the SIM's own (positions, not the
   * interpolated ones), which is what the round's flight is counted from.
   */
  private onSwarmDive(e: Extract<SimEvent, { kind: 'fire' }>, atStruct: boolean, tx: number, ty: number, seen: boolean): number {
    const st = this.sim.state;
    const sx = fx.toNumber(st.posX[e.shooter]);
    const sy = fx.toNumber(st.posY[e.shooter]);
    const ax = atStruct ? tx : fx.toNumber(st.posX[e.target]);
    const ay = atStruct ? ty : fx.toNumber(st.posY[e.target]);
    const req: DiveRequest = {
      tick: e.tick,
      target: atStruct ? -1 : e.target,
      structure: atStruct ? (e.structure as number) : -1,
      toX: tx,
      toZ: ty,
      willHit: e.willHit,
      simDistTiles: Math.hypot(ax - sx, ay - sy),
      showImpact: seen,
    };
    const pending = this.swarmDiveRequests.get(e.shooter);
    if (pending) pending.push(req);
    else this.swarmDiveRequests.set(e.shooter, [req]);
    return missileDurationS(WEAPON_CLASS.heat, req.simDistTiles);
  }

  private spawnBackblast(shooter: number, facingRad: number, at?: { x: number; y: number; magnitude: number }): void {
    const em = this.emitterLibrary.byName('rpg_backblast');
    if (!em || !this.particleSystem) return;
    const x = at ? at.x : this.curX[shooter] - Math.cos(facingRad) * 0.25;
    const y = at ? at.y : this.curY[shooter] - Math.sin(facingRad) * 0.25;
    const magnitude = at ? at.magnitude : BACKBLAST_MAGNITUDE;
    const dirTurns = facingRad / (Math.PI * 2);
    const prio = em.budget_priority ?? 5;
    for (const layer of em.particles) {
      const offset = (layer.direction_offset_deg ?? 0) / 360;
      this.particleSystem.spawn(layer, x, y, dirTurns + offset, magnitude, prio, fxLayerIndex(em.layer, layer.additive ?? false));
    }
    if (em.light) {
      const gy = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, y);
      this.flashLights.spawn(x, y, gy, em.light, this.overlayColor(em.light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK));
    }
  }

  /** Sets `frameSimDtSeconds` for this frame -- see that field. */
  private beginFrameSimClock(alpha: number, dtMs: number): void {
    const nowSimMs = presentationSimMs(this.sim.tickCount, alpha);
    this.frameSimDtSeconds =
      this.lastFrameSimMs === null ? this.frameDtSeconds(dtMs) : Math.max(0, nowSimMs - this.lastFrameSimMs) / 1000;
    this.lastFrameSimMs = nowSimMs;
  }

  /** Wall-clock MILLISECONDS since the previous frame, clamped exactly the
   *  way `PixiRenderer.frame()` clamps its own `dtSeconds`
   *  (`renderer.ts:1880`): a `FRAME_DT_CEILING_MS` ceiling so a tab
   *  returning from the background catches up in one bounded step instead of
   *  a huge stride.
   *
   *  Every consumer in `frame()` that measures ELAPSED TIME goes through
   *  this or `frameDtSeconds` below, so none of them can silently clamp
   *  differently -- and `updateVehicleAmbientFx` being the one that did NOT
   *  is what made the visual gate's `vehicle` repaint control drift. See
   *  that method's own "the ceiling is load-bearing" section. */
  private frameDtMs(dtMs: number): number {
    return Math.min(dtMs, FRAME_DT_CEILING_MS);
  }

  /** `frameDtMs` in seconds. Shared by `updateUnits` (animation phase
   *  advance) and `updateFx` (particle/tracer ageing). */
  private frameDtSeconds(dtMs: number): number {
    return this.frameDtMs(dtMs) / 1000;
  }

  /**
   * `curTarget`/`curStructure` -> a world aim point, or `null` for "no live
   * target" -- ported from `renderer.ts:2113-2123`, extracted out of
   * `updateUnits`'s own per-entity loop (Task B3.6) so `updateVehicleMeshes`
   * can resolve the IDENTICAL target for a mesh vehicle's own turret pivot,
   * off the same `curTarget`/`curStructure` read and the same last-tick
   * `curX`/`curY` snapshot -- one implementation, two callers, exactly the
   * "reuse that source, do not invent a second one" the mesh-unit contract's
   * own turret-bearing section asks for.
   */
  private resolveTurretTarget(i: number): { x: number | null; y: number | null } {
    const st = this.sim.state;
    const target = st.curTarget[i];
    const struct = st.curStructure[i];
    const aimAtStructure = target < 0 && struct >= 0 && this.sim.structures.alive[struct] === 1;
    if (target >= 0 && st.alive[target] !== 0) {
      return { x: this.curX[target], y: this.curY[target] };
    }
    if (aimAtStructure) {
      return { x: fx.toNumber(this.sim.structures.cx[struct]), y: fx.toNumber(this.sim.structures.cy[struct]) };
    }
    return { x: null, y: null };
  }

  /**
   * Mesh units: called separately from `frame()`, right after `updateUnits`.
   * A SEPARATE per-entity loop rather than folded into `updateUnits` itself
   * -- `updateUnits` has no headless test coverage of its own (this class's
   * top comment: "`ThreeRenderer` itself has no test file"), and keeping
   * this new, first-cut path in its own method means a bug in it cannot
   * corrupt the billboard loop's own state, and reading either method never
   * requires reading both.
   *
   * Unlike a billboard, whose `EntityFrame` is only computed for a VISIBLE
   * entity (`updateUnits`'s own `isVisible` `continue`, so an out-of-fog
   * hostile is simply never added to that frame's instance buffer), this
   * loop updates position/clip for every LIVING entity of a mesh-enabled
   * type regardless of current fog state, and gates only `root.visible` on
   * it. Skipping the update entirely while fogged would leave the clone
   * frozen at its last-SEEN position; if that stale tile later comes back
   * into view (the player re-scouts it) while the unit itself has moved on,
   * the frozen clone would render as a ghost at a position fog is no longer
   * covering -- a real information leak, not merely a cosmetic gap. Always
   * updating position and gating only visibility avoids that by
   * construction, at the cost of a `Vector3`/`Euler` write for a unit
   * nobody can currently see, which is cheap next to the JS-side skinning
   * `AnimationMixer.update` already does for it every frame regardless.
   *
   * `mixer.update` runs even while `!visible`, deliberately: it keeps the
   * clip's phase advancing so a unit that re-enters fog resumes mid-stride
   * rather than snapping back to frame zero, and three.js's own render
   * traversal already skips an invisible object's draw call for free, so
   * this costs nothing beyond the CPU-side interpolation already paid.
   */
  private updateMeshUnits(alpha: number, dtMs: number): void {
    if (this.meshUnitTemplates.size === 0) return;

    const dtSeconds = this.frameDtSeconds(dtMs);
    const st = this.sim.state;
    const n = this.snapshottedCount;

    this.consumeSettledInfantry();
    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 0) continue;
      const type = this.sim.unitTypes[st.typeIdx[i]];
      const variants = this.infantryTemplates(type.id, st.side[i]);
      if (!variants) continue;
      // GH-469: a cold template is never drawn (its textures are a 1x1
      // placeholder until decoded). Treated exactly like one not loaded yet;
      // reaching here at all means no pre-warm caught it, which is said.
      if (this.coldUnitTypes.has(type.id) && !this.meshUnitEntities.has(i)) {
        this.warmUnitMesh(type.id, 'spawned');
        continue;
      }
      // One variant for almost every type; four for `civilians` (GH-149).
      // `pickMeshVariant` is a pure function of the entity id, so this
      // resolves to the same figure every frame of that entity's life and
      // costs a modulo -- see `units/mesh-variant.ts` for why the id and not
      // a hash or a draw at instantiation.
      const template = pickMeshVariant(variants, i);

      let entity = this.meshUnitEntities.get(i);
      if (!entity) {
        entity = instantiateMeshUnit(template, type.id, i);
        // The occlusion silhouette, attached ONCE at instantiation and
        // never touched again: it lives inside this entity's own subtree,
        // shares each mesh's geometry and skeleton, and therefore inherits
        // position, pose and -- the part that matters -- `root.visible`.
        // See `units/silhouette.ts` for why that structural inheritance,
        // rather than a second visibility test, is what keeps a silhouette
        // from ever revealing a fogged unit.
        attachMeshSilhouette(entity.root, this.silhouetteMaterialFor(st.side[i]));
        // GH-943 P3 (T1): a clone draws its template's twins already; whatever the spawn swapped (the outline) is adopted on node.
        this.queueNodeAdoption(entity.root);
        this.meshBodyYawSet[i] = 0;
        this.unitDepth[i] = 0;
        this.meshUnitEntities.set(i, entity);
        this.scene.add(entity.root);
      }

      setFarShadow(entity.root, this.farShadow);
      const simX = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
      const simY = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
      // GH-1225 slice 2: a garrisoned unit in a CUT building is drawn at its station (presentation only; the sim is not
      // touched). Uncut, the map is empty and this is the sim's position, as before.
      const station = this.garrisonStationAt.size > 0 ? this.garrisonStationAt.get(i) : undefined;
      const wx = station !== undefined ? station[0] : simX;
      const wy = station !== undefined ? station[1] : simY;
      const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, wx, wy);
      // Garrison roof cut: in a cut multi-floor building the figure stands on its top floor, where the sim fires from.
      const lift = station !== undefined ? this.garrisonStationLift.get(i) ?? 0 : 0;
      entity.root.position.set(wx, worldY + lift, wy);
      // Interpolated between the last two ticks, the short way round, like
      // the position above: the sim turns a foot unit 18 deg a tick, which
      // drawn raw is a 20 Hz stutter (motion pass, finding #4).
      const aimYaw = meshYawFromFacing(lerpFacingTurns(this.prevFacing[i], this.curFacing[i], alpha));
      entity.root.rotation.y = aimYaw;
      // The viewer's own side is always drawn, matching `entityFrame`'s
      // own `contactLevel` short-circuit for it -- everything else defers to
      // real fog-of-war, exactly like `updateUnits`'s own `isVisible` gate.
      // GH-681: a buried unit has no body on the surface, for any viewer.
      entity.root.visible =
        !this.unitsDebugHidden && unitIsDrawn(st.tunnelIn[i], st.side[i], this.fogViewer, simX, simY, this.fogVisibleAt);

      const anim: UnitAnimInput = {
        alive: st.alive[i],
        routed: st.routed[i],
        pinned: st.pinned[i],
        prisoner: st.prisoner[i], // GH-18 B3b: the kneeling huddle, held while he is a prisoner (`resolveClip`)
        speed: this.entitySpeed[i],
        firing: this.firingTimer[i] > 0,
        // A tunnel charge OR a field-works build (#277 Task 13): the builder
        // plays `work` (`demo_squad` carries the clip) while it stakes a site.
        working: this.sim.tunnelChargeProgress(i) > 0 || this.sim.isConstructing(i),
      };
      // SIM time, not frame time (GH-391): a frozen gate frame then holds the
      // pose sim time says, whatever frames were drawn on the way.
      const dt = this.frameSimDtSeconds ?? dtSeconds;
      const nowS = presentationSimMs(this.sim.tickCount, alpha) / 1000;
      // The kneel (`units/stance.ts`): the sim's brace when it has one (#402),
      // otherwise "stationary and fired in the last few seconds".
      const reading = this.debugHoldStanding
        ? { stance: 'none' as const, progress: 0, fromSim: true }
        : stanceOf(this.sim, i, alpha, {
            speed: anim.speed,
            sinceShotS: nowS - this.lastShotSimS[i],
            prevDepth: this.unitDepth[i],
          });
      const depthTarget = reading.fromSim
        ? stanceDepth(reading.stance, reading.progress)
        : reading.stance === 'dropping' || reading.stance === 'kneeling'
          ? 1
          : 0;
      const heading = kneelHeading(
        reading.stance,
        reading.fromSim,
        this.unitDepth[i],
        depthTarget,
        this.unitRising[i] === 1 ? 'up' : 'down'
      );
      this.unitRising[i] = heading === 'up' ? 1 : 0;
      const carried = st.carriedBy[i] >= 0;
      // `resolveMeshMotionClip` overrides `fire` to `moveFire` only when this
      // entity is actually moving AND its GLB carries the clip; every other
      // mesh gets `resolveClip`'s own answer back unchanged.
      const motionClip = resolveMeshMotionClip(resolveClip(anim), anim.speed > 0, entity.actions.has('moveFire'));
      // GH-707 P2: a wounded man's lie/crawl and a medic's treat/carry, only for those two
      // kinds of type and only where the GLB authors the clip -- every other unit is untouched.
      const rescueClip =
        type.isWounded || type.rescue !== null
          ? rescueClipFor(
              { isWounded: type.isWounded, isMedic: type.rescue !== null, medState: st.medState[i], moving: anim.speed > 0 },
              entity.actions
            )
          : null;
      const desiredClip = rescueClip ?? motionClip;
      const squad = entity.squad ?? null;
      // GH-707 P2: figures a team has shed. Rejoining ones are restored BEFORE the mixer runs,
      // hidden ones collapsed AFTER it (below); a type with figures 1 takes neither path.
      const shownFigures =
        squad && type.figures > 1 ? figuresShown(type.figures, st.figuresUp[i], squad.figures.length) : null;
      if (squad && shownFigures !== null) revealFigures(squad, shownFigures);
      // A medic with a casualty aboard draws as one rig (its `carry` clip), not as bearers walking
      // to formation slots.
      const bearing = type.rescue !== null && (st.medState[i] === MED_CARRYING || st.medState[i] === MED_DELIVERING);
      if (squad?.squad) setDrawnAsOne(entity, squad, bearing);
      // A casualty on a foot medic's stretcher (or in a vehicle) is drawn by the carrier's clip, not here.
      if (woundedHiddenByCarry(type.isWounded, st.carriedBy[i])) entity.root.visible = false;
      if (squad?.squad && !carried && !bearing) {
        this.updateSquad(entity, squad, template, i, { wx, wy, worldY, aimYaw, anim, desiredClip, depthTarget, heading, fromSim: reading.fromSim, dt, nowS });
      } else {
        // A team drawn as one. Its legs still face where it is going (the
        // moonwalk, finding #5: the sim moves a unit at full speed while its
        // facing is still turning 18 deg a tick), turned at the figures' own
        // rate, and its upper body turns back onto the aim below.
        if (!carried) {
          const vx = this.curX[i] - this.prevX[i];
          const vz = this.curY[i] - this.prevY[i];
          const moving = anim.speed > 0 && Math.hypot(vx, vz) > 1e-4;
          const want = moving ? -Math.atan2(vz, vx) : aimYaw;
          this.meshBodyYaw[i] =
            this.meshBodyYawSet[i] === 1 ? approachAngle(this.meshBodyYaw[i], want, BODY_TURN_RAD_S * dt) : want;
          this.meshBodyYawSet[i] = 1;
          entity.root.rotation.y = this.meshBodyYaw[i];
        }
        // The kneel at unit level (no stagger), the clip scrubbed through a
        // drop or a rise.
        this.unitDepth[i] = reading.fromSim ? depthTarget : stepDepth(this.unitDepth[i], depthTarget, dt);
        const kneelClip = kneelClipFor(desiredClip, this.unitDepth[i], heading, entity.actions.has('kneel'));
        applyMeshClip(entity, kneelClip.clip, kneelClip.scrub === null ? undefined : { once: true });
        // `carriedBy >= 0` is a passenger. Its `entitySpeed` is its CARRIER's
        // -- see `applyGaitRate`'s own doc comment -- so its legs are not
        // rate-matched at all.
        this.applyGaitRate(entity, template, anim, carried);
        if (kneelClip.scrub !== null) scrubAction(entity.actions.get(kneelClip.clip), kneelClip.scrub);
        advanceMeshClipFades(entity, dt);
        entity.mixer.update(dt);
        if (squad) this.applyFigureAdditives(entity, squad, aimYaw, nowS, true, i, dt);
      }
      // GH-707 P2: a team that has shed men draws fewer figures (a type with figures 1 takes no
      // new path). After the mixer, so the collapsed bone trees are the last write.
      if (squad && shownFigures !== null) concealFigures(squad, shownFigures);
    }

    // Hand off entities no longer alive to the death sequence instead of
    // tearing them down on the spot -- `units/mesh-death.ts`'s own top
    // comment is the full account of what that buys (a fade, a `down` pose,
    // and wreck persistence where a GLB has one). Not gated on
    // `seen`/visibility this frame -- see this method's own top comment on
    // why a fogged unit stays instantiated (and simply invisible) rather
    // than being torn down and rebuilt on every fog flicker; the same
    // applies to a unit that dies while fogged, which still gets its full
    // fade (`beginMeshDeath` reads `entity.root.position.y` as-is, whatever
    // it last was). `meshUnitEntities.delete(id)` runs in the SAME step as
    // `beginMeshDeath`, before the entity is reachable any other way, so a
    // later spawn reusing this id can never alias the dying entity --
    // `beginMeshDeath`'s own doc comment spells out why that makes this
    // safe with no captured x/y/facing/typeId at all, unlike Pixi's
    // `DyingUnit`.
    const ragdollOffers: RagdollDeath<DyingMeshUnit>[] = [];
    for (const [id, entity] of this.meshUnitEntities) {
      if (id < n && st.alive[id] !== 0) continue;
      this.meshUnitEntities.delete(id);
      // Detach BEFORE the death sequence takes the entity. `mesh-death.ts`
      // clones every mesh's material to fade it and then writes
      // `uniforms.uOpacity` on the clone -- which a silhouette's
      // `MeshBasicMaterial` does not have, and which would in any case be
      // mutating a material shared by every other unit on that side. A
      // wreck has nothing left to keep track of either.
      detachMeshSilhouette(entity.root);
      // A squad's figure players hand every bone back to the team's death
      // clips (`squad-rig.ts`): stopped before anything plays a fall, but NOT
      // for one who departs alive (GH-18 B3b): `stop()` restores the rest pose,
      // so a squad-drawn prisoner would stand up, rifle in hand, for the fade.
      const departs = this.evacuated.has(id) || (id < n && st.rearSent[id] === 1);
      if (entity.squad && !departs) stopSquadPlayers(entity.squad);
      // The one fork: was this entity KILLED, or did it get out? `alive === 0`
      // cannot answer -- `MissionRuntime.stepObjectives` clears it for a
      // civilian who reaches the evacuation zone using the identical write a
      // casualty gets. `this.evacuated` is the mission runtime's own answer,
      // delivered by `onMissionEvents` on the tick that made the call. Without
      // this branch a rescued civilian played `down` (the held crawl frame)
      // and sank, so saving someone looked exactly like killing them.
      // The second fork, alongside the evacuation one just above: was this
      // entity KILLED, or did a mission `remove` trigger take it off the
      // board? `alive === 0` cannot answer that either -- `removeFromPlay`
      // sets it exactly as `destroy()` does (`Sim.removeFromPlay`'s own doc
      // comment) -- but unlike evacuation this needs no event-driven latch:
      // `removed` is a persistent flag on `Sim.state`, set synchronously
      // before any later frame can read it, so it is checked directly here
      // rather than through a `Set` populated from `onMissionEvents`. No
      // fade, no `down` clip, no wreck: an abduction must never draw as a
      // death. Symmetric with `updateVehicleMeshes`'s own unconditional
      // immediate-removal branch, and with the BILLBOARD path (`onEvents`),
      // which never enters `dying` for this case at all -- `removeFromPlay`
      // never emits `destroyed`, the one event that ever pushes there.
      // GH-85: the third fork -- a charge carrier whose own warhead went off
      // (`this.detonated`, latched in `onEvents`) leaves no body, exactly as
      // a removed unit leaves none: the blast is the whole of its end.
      // GH-18 B3b: a prisoner sent to the rear (`rearSent`) leaves alive too: he fades as the evacuated do, still in the
      // huddle he last played, never the death topple (design GH-2794 section 8.1).
      if (departs) this.meshDeparting.push(beginMeshEvac(entity, this.adoptQueue));
      else if (id < n && (st.removed[id] === 1 || this.detonated.has(id) || this.buriedDeaths.has(id))) {
        this.scene.remove(entity.root);
        disposeMeshUnitEntity(entity);
      } else {
        const kx = this.killerX[id];
        const dying = beginMeshDeath(entity, id, Number.isNaN(kx) ? null : { x: kx, y: this.killerY[id] });
        this.meshDying.push(dying);
        const offer = this.ragdollOffer(id, dying);
        if (offer !== null) ragdollOffers.push(offer);
      }
    }
    // GH-1223: claims in (death tick, entity id) order, whatever order the map iterated in.
    ragdollOffers.sort((a, b) => a.deathTick - b.deathTick || a.entityId - b.entityId);
    for (const o of ragdollOffers) if (this.ragdolls.claim(o)) this.ragdollRoots.add(o.entity.root);
    this.stepRagdolls();
    this.stepMeshDeaths(dtSeconds);
    this.stepMeshEvacs(dtSeconds);
    this.followFarShadowDead();
  }

  /**
   * GH-2067: a dead foot figure follows the far-shadow state like a living one -- the dying, the ragdolls, the corpses and
   * the departing. `followFarShadow` skips any root that is not a foot figure (a vehicle's wreck), and a root already in
   * the state costs one property read.
   */
  private followFarShadowDead(): void {
    const far = this.farShadow;
    for (const d of this.meshDying) followFarShadow(d.entity.root, far);
    for (const root of this.ragdollRoots) followFarShadow(root, far);
    for (const w of this.meshWrecks) followFarShadow(w.root, far);
    for (const d of this.meshDeparting) followFarShadow(d.entity.root, far);
  }

  /**
   * Sets the playing action's `timeScale` so a figure's legs cover the ground
   * its body is actually crossing -- design sec 3.4 (D4), the runtime half of
   * the gait milestone.
   *
   * Called every frame, immediately after `applyMeshClip` and before
   * `mixer.update`, and it reads `entity.currentClip` rather than the clip
   * that was ASKED for: `applyMeshClip` degrades a clip the GLB never
   * authored to `idle`, and rate-scaling that would be scaling a stance.
   *
   * ## Why the assignment is unconditional
   *
   * `timeScale` lives on the `AnimationAction`, which is pooled per clip per
   * entity and outlives any one clip switch. Writing it only on the
   * locomotion branch would leave a stale rate on an action that later plays
   * something else; writing `1` on every other branch is what makes the
   * non-locomotion rule self-healing rather than order-dependent. Cost is one
   * float store per living mesh unit per frame. The `carried` exclusion is
   * part of that: a unit that dismounts must get its rate-match back on the
   * very next frame, and it does, because nothing here is latched.
   *
   * ## A CARRIED unit is never rate-matched, and this is a real bug it fixes
   *
   * `Sim.stepTransport` overwrites a passenger's `posX`/`posY` with its
   * carrier's every tick, so `entitySpeed` -- a raw per-tick position delta
   * -- reports the VEHICLE's speed for a man sitting inside it. This loop
   * does not skip carried entities (deliberately: their clones still need
   * position and fog), so without this flag a passenger's legs were
   * rate-matched to a hull.
   *
   * Measured live on `?sandbox=beit_sahwan_outskirts&sur` with a real load
   * order: `inf_squad` id 5, `carriedBy` 2, clip `move`, `entitySpeed`
   * 1.3000, `timeScale` **2.2265**. Every foot role has `canEmbark`, so the
   * reachable set is worse -- a `sniper_team` in a `jeep_shoded` at 2.9
   * tiles/s computes **13.53** and clamps, `yahalom_squad` 9.03,
   * `inf_squad` 4.97, `sarim_rifles` in a `technical` 4.29.
   *
   * So the clamp was binding on ordinary shipped configurations, which would
   * have made Task 7's whole invariant ("a clamp doing real work on a
   * shipped mesh means that mesh's gait is wrong") false on arrival.
   *
   * The fix is to not compute the number rather than to clamp it: a man
   * inside a hull has his legs off the ground and no ground speed of his
   * own, so rate-matching him is meaningless in BOTH directions -- speeding
   * his legs up for a fast APC and slowing them for a slow one are equally
   * fictional. `timeScale = 1` is also exactly what a carried unit had
   * before this task, so this is strictly less change than clamping.
   *

   * ## Why non-locomotion clips cannot be reached here even by mistake
   *
   * `template.gait` is keyed by `LocomotionClip`, so `gait.get(clip)` does not
   * compile for a `ClipName` without narrowing, and `isLocomotionClip` below
   * is that narrowing. **It is a type guard and not a second runtime check,
   * and pretending otherwise would be the "check that passes by construction"
   * this branch has already been bitten by five times.** Measured: forcing
   * this ternary to take its locomotion branch unconditionally changes NO
   * observable behaviour and no test goes red, because a map keyed by
   * `LocomotionClip` returns `undefined` for `idle` and `gaitTimeScale`
   * answers 1 to that anyway.
   *
   * The rule "`idle`, `fire`, `down`, `work` and the two wreck poses are never
   * rate-scaled" is therefore enforced in exactly ONE place that can fail:
   * `parseGaitExtras` refusing a non-locomotion key at load (falsifiable --
   * weakening it to `isMeshClipName` turns `mesh-anim.test.ts`'s "drops a
   * NON-LOCOMOTION clip" red, and stops compiling besides).
   *
   * ## Rout: `ROUT_CADENCE` MULTIPLIES the rate match, and that was a real
   * decision rather than the spec being followed
   *
   * The tension is genuine and the design doc did not see it. Rate-matching
   * exists to make feet match ground; `ROUT_CADENCE` (1.6, `../clip.ts`)
   * exists to make a broken unit READ as broken, which means deliberately
   * breaking that match. And the sim already slows a routed unit by half
   * (`ROUT_SPEED_SHIFT = 1`, `tuning.ts`), so rate-matching alone halves its
   * cadence and 1.6x on top lands at **0.8x of a calm walk** -- in absolute
   * terms, a panicking man whose legs move slower than a strolling one's.
   *
   * It still multiplies, for three reasons, in order of weight:
   *
   * 1. **The billboard path has always done exactly this**, on BOTH backends
   *    -- `units/frame-state.ts`'s `walkFps(anim.speed, nFrames) *
   *    cadenceScale(anim)`, where `walkFps` is itself a rate match (a sprite
   *    walk cycle covers `STRIDE_TILES`, `anim.ts`). So this is not a new
   *    composition of two ideas; it is the composition this renderer already
   *    ships for every unit type without a GLB. Not multiplying would make a
   *    routed mesh rifleman and the routed `manpad_team` beside it disagree,
   *    in the same frame, on the same backend. (The brief for this task said
   *    "no three.js code reads `cadenceScale`" -- that is true of the MESH
   *    path only; `frame-state.ts` has read it since B3.)
   * 2. **Relative to the ground, which is what rate-matching made legible,
   *    1.6x IS short quick steps.** A routed figure completes 1.6 gait cycles
   *    over the ground a calm one covers in 1, so each cycle carries him less
   *    far and there are more of them per metre. That is the read
   *    `ROUT_CADENCE`'s own doc comment asks for, and a time scale can
   *    express it after all -- against the ground, not against the clock.
   * 3. **It is strictly closer to the truth than what ships today.** A routed
   *    mesh unit currently plays `move` at 1.0x while travelling at half
   *    speed: its feet over-run the ground by 2x. This takes that to 1.6x.
   *    Dropping the cadence would take it to 1.0x -- a perfect match and no
   *    panic at all -- which is a legibility regression traded for a
   *    correctness gain nobody asked for.
   *
   * Measured on the running game, `?sandbox=beit_sahwan_outskirts&sur`, three
   * broken `inf_squad`s read off their own live `AnimationAction`:
   * `entitySpeed` 0.4496 (exactly half of 0.9), `timeScale` 1.2321 against
   * the same squad's calm 1.5413. On `meshy_soldier.glb`'s 0.625 s `move`
   * that is **1.97 gait cycles/s while broken against 2.47 while calm**,
   * over half the ground -- so the figure travels visibly slower than its
   * calm neighbours while taking 1.6 strides for every stride's worth of
   * ground it covers. Captures in
   * `.superpowers/sdd/2026-09-15-infantry-gait/gait-live-routed.png`.
   */
  private applyGaitRate(
    entity: MeshUnitEntity,
    template: MeshUnitTemplate,
    /**
     * The SINGLE source of this unit's measured ground speed: `anim.speed` is
     * `this.entitySpeed[i]`, the same array `resolveClip` read to decide
     * `move` in the first place. It used to be passed a second time as its
     * own argument alongside this object -- two channels for one number,
     * which a future caller could hand an inconsistent pair and get the rate
     * from one and the cadence from the other, with nothing able to see it.
     */
    anim: UnitAnimInput,
    carried: boolean
  ): void {
    const playing = entity.currentClip;
    if (playing === null) return;
    const action = entity.actions.get(playing);
    if (!action) return;
    action.timeScale =
      isLocomotionClip(playing) && !carried
        ? gaitTimeScale(template.gait?.get(playing), anim.speed, cadenceScale(anim))
        : 1;
  }

  /**
   * Vehicle meshes: called separately from `frame()`, alongside
   * `updateMeshUnits` -- its own separate method for the identical reason
   * that one is its own method rather than folded into `updateUnits`
   * (`updateMeshUnits`'s own doc comment: no headless test coverage of
   * `updateUnits` itself, and a bug here must not be able to corrupt the
   * billboard loop's state).
   *
   * Position and hull yaw are set every frame for every LIVING entity of a
   * vehicle-mesh-enabled type, gated only on `root.visible` -- the identical
   * "never freeze a fogged unit's position, or a later re-scout reads as a
   * ghost" reasoning `updateMeshUnits`'s own top comment gives for infantry,
   * unchanged here.
   *
   * Turret bearing is the payoff this method exists for: `stepTurretFacing`
   * (`frame-state.ts`) is the SAME function, driven off the SAME persisted
   * `turretFacing`/`turretVel`/`turretSeeded` arrays, a turreted BILLBOARD
   * vehicle's own `entityFrame` call already uses -- see that function's own
   * doc comment, "reuse that source; do not invent a second one." Because
   * `updateUnits` skips a vehicle-mesh-enabled type entirely (the "mesh
   * wins" guard), this method is the only place the spring advances for such
   * an entity; `resolveTurretTarget` is the identical target-resolution
   * `updateUnits` itself calls, so a mesh vehicle's turret tracks exactly
   * what a billboard one would have.
   *
   * A vehicle with no `turretPivot` (`dozer_d9` today) simply never reads
   * `turretFacing` at all -- there is no pivot node to rotate.
   *
   * A vehicle WITH a `rotorPivot` (`heli_peten` today, the mesh-unit-contract
   * v2 extension this task adds) spins it at a constant rate every frame,
   * independent of clip, firing state, or the turret spring above -- see
   * `ROTOR_SPIN_RAD_PER_SEC`'s own doc comment. `heli_peten` is also the
   * first `isAir` type this method draws, which is why `worldY` below reads
   * `type.isAir` at all: every other mesh vehicle is ground-domain and gets
   * `airLift = 0`.
   *
   * Death: a fade into a persistent charred wreck, for a type whose GLB
   * carries the `wreck` clip -- `units/mesh-vehicle-death.ts`, and the prune
   * loop at the bottom of this method. That was a known gap until
   * 2026-09-15 ("immediate removal, no fade... no vehicle authors a death
   * pose yet"); the wreck pass closed the asset half and this closed the
   * runtime half. A vehicle WITHOUT the clip still takes the old
   * unconditional immediate removal, and so does a mission `remove` trigger
   * (GDD §11) on any vehicle -- the same abduction fork `updateMeshUnits`
   * makes, for the same reason: an abduction must never draw as a death.
   */
  private updateVehicleMeshes(alpha: number, dtMs: number): void {
    if (this.vehicleMeshTemplates.size === 0) return;

    const dtSeconds = this.frameDtSeconds(dtMs);
    const st = this.sim.state;
    const n = this.snapshottedCount;

    this.consumeSettledVehicles();
    this.vehicleInstances.begin();
    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 0) continue;
      const type = this.sim.unitTypes[st.typeIdx[i]];
      // E6 chunk B: a swarm is one instanced draw for the whole cloud, never a per-entity clone.
      if (type.swarm !== null && this.swarmBatches.has(type.id)) continue;
      // Per-seat kit (Task 6): a versus side-1 hull whose kit differs from
      // side 0's draws its own template; everything else draws `type.id`'s.
      const key = this.vehicleTemplateKey(type.id, st.side[i]);
      const template = this.vehicleMeshTemplates.get(key);
      if (!template) continue;
      // GH-469: see `updateMeshUnits` -- a cold template is never drawn.
      if (this.coldUnitTypes.has(type.id) && !this.vehicleMeshEntities.has(i)) {
        this.warmUnitMesh(type.id, 'spawned');
        continue;
      }

      let entity = this.vehicleMeshEntities.get(i);
      if (!entity) {
        entity = instantiateVehicleMesh(template, type.id, key);
        // GH-2099: the parts an instanced set may draw, recorded before the silhouette or the scorch shell adds a child.
        collectVehicleParts(entity);
        // L3 (GH-943): a living hull draws on the variant of its template's authored materials that carries
        // ITS side's colour (own, hostile or neutral for this viewer): +0 draw calls. BEFORE the silhouette
        // attach, which stamps the body material the hull actually draws with.
        this.vehicleTeamFor(key, type.id).applyTo(entity, colorSlot(st.side[i], this.viewer));
        // GH-943 P3 (T1): the team variant `applyTo` just minted or reused (`vehicleTeamFor`'s `onMint`) is adopted on node.
        this.queueNodeAdoption(entity.root);
        // GH-2217: the template's first clone compiles what its death will draw, BEFORE the silhouette joins the subtree.
        this.warmVehiclePrograms(key, entity.root);
        resetRunningGear(this.runningGear, i);
        // Same attach-once contract as `updateMeshUnits` above -- and here
        // the turret comes along for free, because a vehicle's turret
        // meshes hang off `turretPivot` inside this same subtree.
        //
        // The death root is lifted OUT for the attach pass and put straight
        // back. `attachMeshSilhouette` walks whatever root it is handed, and
        // a wreck-bearing GLB carries a second copy of every mesh under
        // `death_root` -- outlining those buys nothing (the subtree is
        // invisible while the vehicle lives, and the silhouette is detached
        // the moment it dies) and costs a merged-geometry build per clone:
        // the live group and the wreck group share their first
        // `BufferGeometry`, which is the key `mergedGeometryCache` is stored
        // under, so the two would evict each other every single
        // instantiation. `add` re-appends as the LAST child, which is where
        // the wreck pass authored it.
        //
        // One consequence, recorded rather than fixed, and MEASURED rather
        // than reasoned: `attachMeshSilhouette` is also where
        // `markSilhouetteOccludee` stamps a body material into the silhouette
        // stencil, so a wreck material never gets stamped and a vehicle wreck
        // does not mask another unit's outline the way an INFANTRY wreck does
        // (that path marks the shared TEMPLATE material while the figure is
        // alive, and it stays marked). It is visible on screen: killing
        // `mbt_lavi` on `?sandbox=beit_sahwan_outskirts&sur` puts a team-blue
        // (#2F6FD9) contour across the wreck, 0 blue pixels alive and
        // mid-fade against 97 once it settles. It is the LIVING `dozer_d9`
        // one tile west -- hiding that unit's own silhouette objects takes the
        // count 97 -> 0, hiding the `at_team`'s leaves it at 97, and the wreck
        // root itself holds zero silhouette objects. The divergence runs in
        // the vehicle's favour -- a unit behind a burnt-out hull keeps its
        // whole outline instead of having it punched out -- so it is noted
        // here rather than chased.
        const deathRoot = entity.deathRoot;
        if (deathRoot) entity.root.remove(deathRoot);
        attachMeshSilhouette(entity.root, this.silhouetteMaterialFor(st.side[i]));
        if (deathRoot) entity.root.add(deathRoot);
        this.vehicleMeshEntities.set(i, entity);
        this.scene.add(entity.root);
      }

      // The INTERPOLATED position, not the tick-exact `curX`/`curY`: the
      // weight model's lag returns `trueX + lag`, so a tick-exact input would
      // step every moving hull at 20 Hz (0.055 tiles a step for a Lavi, 0.145
      // for a jeep). Everything R-C bounds is therefore measured against THIS
      // point -- see the composition below.
      const wx = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
      const wy = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
      // Air lift: `heli_peten` is this path's first `isAir` type, so this is
      // the first read of `type.isAir` here -- reused verbatim from the
      // billboard path (`frame-state.ts`'s own `AIR_LIFT_PX` doc comment),
      // same constant, same `WORLD_Y_PER_LIFT_PIXEL` conversion to a real
      // world-Y offset rather than a screen-space nudge. The ground shadow
      // ellipse needs no change to match: `updateOverlays` computes it from
      // `groundWorldY` directly, independent of mesh-vs-billboard body
      // representation, so it already draws under a mesh-drawn air unit.
      // GH-698: an air carrier is drawn down onto its LZ while it lands (`airLiftY`).
      const airLift = type.isAir ? this.airLiftY(i, alpha) : 0;
      const facingNorm = fx.toNumber(st.facing[i]);

      // Hull recoil: a genuine world-space shove opposite the bearing the
      // shot was fired along, easing out over `RECOIL_SECONDS` -- see
      // `MESH_HULL_RECOIL_TILES`'s own doc comment for units and scaling.
      // `recoilT`/`recoilDir`/`recoilPower` are drained/latched once a frame
      // by `drainTimers`/`onFire`, identically to the billboard path; this is
      // simply the first reader of them for a mesh-enabled type. Held as an
      // OFFSET and a PITCH TERM rather than written: both join the weight's
      // own below and the object is written once (R-K).
      let shoveX = 0;
      let shoveY = 0;
      let recoilPitch = 0;
      if (this.recoilT[i] > 0) {
        const k = this.recoilT[i] * this.recoilT[i]; // ease-out: hardest at the shot
        const power = this.recoilPower[i];
        const kick = MESH_HULL_RECOIL_TILES * power * k;
        const a = this.recoilDir[i] * Math.PI * 2;
        // Game (x, y) maps directly onto world (X, Z) for this backend
        // (`EntityFrame`'s own top comment) -- no `screenOffsetToWorld`
        // detour needed, unlike the billboard path, which only ever had a
        // screen-space nudge to offset.
        shoveX = -Math.cos(a) * kick;
        shoveY = -Math.sin(a) * kick;
        recoilPitch = MESH_HULL_PITCH_RAD * power * k;
      }

      // WP-A1.3, the hull's weight: the dynamic half (lag, squat/dive, turn
      // lean -- `stepVehicleWeight`) and the terrain conform (four ground
      // samples under the hull's own footprint). Ground vehicles only: an air
      // type keeps the identity here, since a helicopter conforming to the
      // ground under it would be a bug with a straight face. `moto_rpg` never
      // reaches this loop at all -- it ships as an infantry GLB.
      //
      // Inputs, and what each is measured against:
      //  - position: the interpolated `wx`/`wy` above.
      //  - speed: TICK-EXACT (`entitySpeed`, the last tick's delta times
      //    `SIM_HZ`), deliberately not re-derived from the interpolated
      //    positions: the ramp chases a constant target and reads exactly 0
      //    pitch at cruise, where differentiating interpolated positions would
      //    add seam noise at every tick boundary.
      //  - cruise and turn rate: off the sim's own `UnitType`
      //    (`stepPerTick`, `turnPerTick`, times `SIM_HZ`), never the JSON --
      //    `rocket_battery` authors no `turn_rate_deg_s` and the sim defaults
      //    it, and this has to agree with the rate `turnToward` really used.
      //  - dt: `frameDtSeconds(dtMs)` passed straight through. During a
      //    blast's hit-stop `frame()` hands this method 0, and the model's own
      //    contract is that 0 is an exact no-op on its state -- so no floor is
      //    substituted here, ever.
      //
      // R-C's "exactly 0 when stationary" is measured against `wx`/`wy`, and
      // it is also exact against the sim: `entitySpeed[i] === 0` means the
      // last tick did not move the unit, so `prevX === curX` and the
      // interpolation IS the sim position for every alpha; the model forces
      // its lag to exactly zero on that frame. While moving, the drawn hull
      // sits within `MAX_DRAWN_OFFSET_TILES` of `wx`/`wy` -- and interpolation
      // alone already puts `wx`/`wy` up to `speed / SIM_HZ` tiles behind the
      // sim's `posX`/`posY` (0.17 at 3.4 tiles/s), which picking has always
      // read and still does.
      let drawX = wx;
      let drawY = wy;
      let pitch = recoilPitch;
      let roll = 0;
      if (!type.isAir) {
        let params = this.vehicleWeightParams.get(type.id);
        if (params === undefined) {
          params = vehicleWeightParamsFor(type.id, type.role);
          this.vehicleWeightParams.set(type.id, params);
        }
        const input = this.vehicleWeightInput;
        input.entityId = i;
        input.speedTilesS = this.entitySpeed[i];
        input.cruiseTilesS = fx.toNumber(type.stepPerTick) * SIM_HZ;
        input.headingTurns = facingNorm;
        input.turnRateTurnsS = fx.toNumber(type.turnPerTick) * SIM_HZ;
        input.trueX = wx;
        input.trueY = wy;
        input.dtSeconds = dtSeconds;
        input.params = params;
        const weight = stepVehicleWeight(this.vehicleWeight, input);
        drawX = weight.drawX;
        drawY = weight.drawY;
        pitch += weight.pitchRad;
        roll += weight.rollRad;
        this.vehicleWeightAccel[i] = weight.accelFraction;

        // GH-177, the second half: wheels and tracks, from the same smoothed
        // motion the hull just took (`units/running-gear.ts` for every sign).
        const gear = template.runningGear;
        if (gear) {
          const rg = this.runningGearInput;
          rg.entityId = i;
          rg.spec = gear;
          rg.smoothedSpeedTilesS = this.vehicleWeight.smoothedSpeed[i];
          rg.yawRateTurnsS = this.vehicleWeight.smoothedYawRate[i];
          rg.moveX = this.curX[i] - this.prevX[i];
          rg.moveY = this.curY[i] - this.prevY[i];
          rg.headingTurns = facingNorm;
          rg.cruiseTilesS = input.cruiseTilesS;
          rg.dtSeconds = dtSeconds;
          stepRunningGear(this.runningGear, rg);
          let binding = runningGearBinding(entity);
          // GH-2099 follow-up: with instancing ON a moving hull is one instance of a gear set (no per-entity material, nothing to bind);
          // the clone-per-vehicle path is the switch-off A/B, a hull that was bound before the switch went on, and (GH-2182) a hull one of
          // whose gear parts the clone must keep for a visible child it cannot hand to a set (its wheels would otherwise stand frozen).
          if (!binding && this.runningGear.moved[i] === 1 && (!this.vehicleInstances.isEnabled || vehicleKeepsGearOnClone(entity))) {
            binding = bindRunningGear(entity, gear) ?? undefined;
            // GH-943 P3 (T1): the meshes the bind just swapped onto their clone are adopted on node.
            if (binding) for (const s of binding.swaps) this.queueNodeAdoption(s.mesh);
          }
          if (binding) writeRunningGearUniforms(binding, this.runningGear, i, this.runningGearDebugHidden);
        }
      }
      // GH-31: the hull's damage band (`units/vehicle-damage.ts`). Read from
      // hp every frame and acted on only when it moves -- a band that did not
      // move costs one compare and touches no material. After the running-gear
      // bind above, so a hull that started moving this frame is scarred on
      // its own clone rather than on a template material the bind replaced.
      if (vehicleTakesDamageStates(type.isAir, template.hasRotorPivot)) {
        const band = vehicleDamageBand(st.hp[i], type.hp);
        if (band !== vehicleDrawnBand(entity)) {
          applyVehicleDamageBand(entity, band, this.vehicleScarsFor(entity.templateKey));
          // GH-943 P3 (T1): the scar (or the clean template) the band just swapped in is adopted on node.
          this.queueLiveTops(entity);
        }
      }
      // The lead's ruling of 4 Nov: a knocked-out main gun droops on the model (`units/gun-out.ts`). Read from the
      // sim's own component state every frame and acted on only when it moves, like the band above; never written.
      // Ground hulls only (an aircraft's gun has no `turret_pivot` to bend, and `applyGunOut` finds none).
      const gunOut = st.firepowerKilled[i] === 1;
      if (gunOut !== vehicleGunOutDrawn(entity)) applyGunOut(entity, gunOut, this.gunOutVariants);
      if (!gunOut && this.gunOutStarted.size > 0) this.gunOutStarted.delete(i);

      // The hull's own height: the ground under its drawn centre, sampled
      // BEFORE the recoil shove, exactly like `entityFrame`'s own recoil block
      // on the billboard path -- recoil travels a fraction of a tile, so
      // re-sampling terrain from the offset position could only ever matter
      // exactly at a terrace edge.
      const centreGroundY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, drawX, drawY);
      const worldY = centreGroundY + airLift;

      // The terrain half, ground vehicles only, at the DRAWN centre (the hull
      // stands on the ground it is drawn over) -- `vehicleConformAt`.
      // GH-1007 P2: an air CARRIER blends the same conform in by `1 - airLiftFrac` over its gear footprint, so it is
      // level in the air and sits on its four gear contacts once landed. Every other aircraft stays null.
      const conform = type.isAirCarrier
        ? this.carrierConformAt(drawX, drawY, centreGroundY, facingNorm, airLiftFrac(st.airState[i], st.airTimer[i], alpha))
        : this.vehicleConformAt(entity.templateKey, type.isAir, drawX, drawY, centreGroundY, facingNorm);
      if (conform !== null) {
        pitch += conform.pitchRad;
        roll += conform.rollRad;
      }

      // R-C / R-K: the lag and the recoil shove write the same position, so
      // their SUM is clamped once, here, against the 0.25-tile budget --
      // never two clamps that can add past it. The parameter tables keep the
      // lag inside `MAX_LAG_TILES` (0.25 - the recoil's 0.16), so this binds
      // only on a table that broke that budget.
      let offX = drawX - wx + shoveX;
      let offY = drawY - wy + shoveY;
      const offLen = Math.sqrt(offX * offX + offY * offY);
      if (offLen > MAX_DRAWN_OFFSET_TILES) {
        const k = MAX_DRAWN_OFFSET_TILES / offLen;
        offX *= k;
        offY *= k;
      }
      const px = wx + offX;
      const py = wy + offY;
      entity.root.position.set(px, worldY, py);
      // One write, in the hull's own frame (R-K). Euler order 'YZX' is
      // `Ry(yaw) * Rz(pitch) * Rx(-roll)`: the yaw first, then PITCH about the
      // hull's own lateral axis (mesh-local Z; +pitch lifts local +X, the
      // nose), then ROLL about its own longitudinal axis (mesh-local X, the
      // forward axis under the mesh contract).
      //
      // The roll's minus sign is load-bearing. `terrainRollRad` and the
      // dynamics agree that positive roll LOWERS the corner
      // `hullCornerOffsets` names `right` -- which is mesh-local -Z, the
      // hull's PHYSICAL LEFT (forward +X x up +Y = +Z is the physical right,
      // and at facing 0 `hullCornerOffsets(...).left` is world +Z). A positive
      // rotation about local +X lowers +Z, so "+roll about the forward axis"
      // would tip the hull INTO the hillside and lean it INTO a turn.
      // `ThreeRenderer.vehicle-weight.test.ts` pins the sign in world space.
      entity.root.rotation.set(-roll, meshYawFromFacing(facingNorm), pitch, 'YZX');
      entity.root.visible =
        !this.unitsDebugHidden && unitIsDrawn(st.tunnelIn[i], st.side[i], this.fogViewer, px, py, this.fogVisibleAt);

      if (entity.turretPivot) {
        const target = this.resolveTurretTarget(i);
        const turretFacingOut = stepTurretFacing({
          entityId: i,
          facingNorm,
          curX: this.curX[i],
          curY: this.curY[i],
          targetX: target.x,
          targetY: target.y,
          dtSeconds,
          turretFacing: this.turretFacing,
          turretVel: this.turretVel,
          turretSeeded: this.turretSeeded,
        });
        // The pivot is a CHILD of `entity.root` (a scene-root sibling of the
        // hull meshes, per `mesh-vehicle.ts`'s own top comment), so
        // `entity.root.rotation.y` already carries the hull's own yaw --
        // this local rotation only has to cover the DELTA between the
        // turret's absolute bearing and the hull's, exactly like
        // `meshYawFromFacing`'s own derivation applied to that delta turn.
        const deltaYaw = meshYawFromFacing(turretFacingOut) - meshYawFromFacing(facingNorm);
        entity.turretPivot.rotation.y = deltaYaw;

        // Turret kick: the barrel recedes along whatever bearing it is
        // CURRENTLY aimed at (`deltaYaw`, root-local), independent of the
        // hull's own shove above -- this is what actually sells a main gun
        // firing, per this task's own brief ("You have a real turret pivot
        // to work with too... which is what actually sells it"). Offset from
        // `turretPivotBase` (the pivot's own AUTHORED rest position),
        // never overwritten outright -- see that field's own doc comment.
        if (entity.turretPivotBase) {
          if (this.recoilT[i] > 0) {
            const k = this.recoilT[i] * this.recoilT[i];
            const kickLocal = MESH_TURRET_RECOIL_TILES * MESH_UNITS_PER_TILE * this.recoilPower[i] * k;
            // Rest pose faces local +X (mesh-unit-contract.md), rotated by
            // this pivot's own current `deltaYaw` -- the identical
            // `makeRotationY` derivation `meshYawFromFacing`'s own doc
            // comment already works out: local +X -> (cos θ, 0, -sin θ).
            // "Backward" is the negation of that.
            entity.turretPivot.position.set(
              entity.turretPivotBase.x - Math.cos(deltaYaw) * kickLocal,
              entity.turretPivotBase.y,
              entity.turretPivotBase.z + Math.sin(deltaYaw) * kickLocal
            );
          } else {
            entity.turretPivot.position.copy(entity.turretPivotBase);
          }
        }
      }

      // Rotor spin (mesh-unit-contract v2 extension): constant-rate, driven
      // every frame regardless of clip or firing state -- see
      // `ROTOR_SPIN_RAD_PER_SEC`'s own doc comment for why a mesh pivot has
      // none of the sprite rig's phase-count constraint. `rotorPhase[i]`
      // persists per entity (wrapped mod 2*PI) the same way `turretFacing`
      // does above it, but needs no velocity/target pair: nothing ever
      // stops or redirects this spin the way the turret spring tracks a
      // moving contact.
      if (entity.rotorPivot) {
        // SIM clock, not an accumulator of frame deltas (GH-391): a frozen
        // gate frame photographs the same blade angle on every run.
        this.rotorPhase[i] = rotorSpinPhase(presentationSimMs(this.sim.tickCount, alpha), ROTOR_SPIN_RAD_PER_SEC);
        entity.rotorPivot.rotation.y = this.rotorPhase[i];
      }

      // Clips, when this vehicle's GLB carries any. Gated on `entity.mixer`
      // rather than run unconditionally, and that gate is the whole
      // "clipless vehicles cost exactly what they did before" contract.
      //
      // It used to be free for every shipped vehicle and is not any more:
      // since the wreck pass (2026-09-15) all ELEVEN declare `idle` and
      // `wreck`, so every living mesh vehicle now runs this block and its
      // `mixer.update` every frame. What it costs is one `UnitAnimInput`,
      // one `resolveClip` and one mixer update over two constant scale
      // channels per vehicle -- and `applyMeshClip` returns at its first
      // line once `idle` has latched, so nothing switches. The null check
      // still carries `&nomesh` and any GLB the pass has not been run on.
      //
      // Everything inside is the infantry path, reused rather than
      // reinvented: `resolveClip` (`../clip.ts`) is the SAME precedence
      // chain `updateMeshUnits` feeds, and `applyMeshClip`
      // (`units/mesh-clip.ts`) is the SAME switcher -- a `VehicleMeshEntity`
      // satisfies its `ClipPlayer` shape structurally. The only difference
      // is the `working` read: infantry's is tunnel-charge work, and a
      // vehicle's is that PLUS demolition, because `dozer_d9` is an
      // engineer that razes buildings and that is the vehicle state
      // `resolveClip` already answers `work` for. Both reads are the
      // existing presentation accessors `updateOverlays`'s own charge ring
      // already pairs the identical way (`demo > 0 ? demo :
      // tunnelChargeProgress`) -- no new sim coupling, and nothing written
      // back (invariant 4).
      if (entity.mixer) {
        const anim: UnitAnimInput = {
          alive: st.alive[i],
          routed: st.routed[i],
          pinned: st.pinned[i],
          prisoner: st.prisoner[i], // always 0 on a vehicle (only a foot unit gives up), read for one shape
          speed: this.entitySpeed[i],
          firing: this.firingTimer[i] > 0,
          working: this.sim.demolitionProgress(i) > 0 || this.sim.tunnelChargeProgress(i) > 0,
        };
        applyMeshClip(entity, resolveClip(anim));
        // Frame time, never sim time (invariant 1) -- `dtSeconds` is
        // `frameDtSeconds(dtMs)`, the same clamped real-time delta
        // `updateMeshUnits` advances infantry's mixer by.
        advanceMeshClipFades(entity, dtSeconds);
        entity.mixer.update(dtSeconds);
      }
      // GH-2099: last, after every write to this hull's node tree (root pose, turret, rotor, mixer): its shared parts go into their sets.
      // A hull that has moved draws its wheels and tread from its row of the gear state table (`vehicle-instances.ts`).
      const gearSpec = template.runningGear;
      let gearDraw: GearDraw | undefined;
      if (gearSpec && this.runningGear.moved[i] === 1) {
        const g = this.gearDraw;
        gearDraw = g;
        g.entityId = i;
        g.spec = gearSpec;
        g.hidden = this.runningGearDebugHidden;
      }
      syncVehicleParts(entity, this.vehicleInstances, gearDraw);
    }

    // Death. The fork is `template.hasWreck` -- CLAUDE.md's own recorded
    // trap, and the spec's Global Constraints, both say the same thing: a
    // vehicle steps off the billboard path ONLY when its own GLB carries the
    // `wreck` clip. A type whose export has not been through the wreck pass
    // (and `&nomesh`, which never builds a template here at all) keeps the
    // immediate removal, the billboard death fade and the sprite wreck,
    // byte for byte.
    //
    // `st.removed[id] === 1` is the same abduction fork `updateMeshUnits`
    // makes: a mission `remove` trigger must never draw as a death, so it
    // gets no fade, no `wreck` clip and no wreckage. `id >= n` falls to the
    // same branch -- there is no `removed` flag to read, and nothing to
    // stage a death for.
    for (const [id, entity] of this.vehicleMeshEntities) {
      if (id < n && st.alive[id] !== 0) continue;
      this.vehicleMeshEntities.delete(id);
      // GH-2099: a hull leaving the living draw hands its parts back to the clone (the death fade, or the removal, is the clone's).
      releaseVehicleParts(entity);
      const deadTemplate = this.vehicleMeshTemplates.get(entity.templateKey);
      // GH-85: a drone whose own warhead went off (`this.detonated`) takes
      // the immediate removal too -- a munition that detonated is not a hull
      // that burnt out, and leaves no wreck.
      if (deadTemplate?.hasWreck === true && id < n && st.removed[id] === 0 && !this.detonated.has(id) && !this.buriedDeaths.has(id)) {
        // Detach BEFORE the death sequence takes the entity, exactly as
        // `updateMeshUnits` does: the fade clones every material under the
        // root, and a silhouette's own `MeshBasicMaterial` is shared by every
        // unit on that side. A wreck has no outline to keep either.
        detachMeshSilhouette(entity.root);
        // A wreck's wheels do not turn, and the fade below clones every
        // material under the root: the original bake goes back first.
        const released = runningGearBinding(entity);
        releaseRunningGear(entity);
        // GH-943 P3 (T1): the meshes the release handed their (legacy) materials back to are adopted on node.
        if (released) for (const s of released.swaps) this.queueNodeAdoption(s.mesh);
        // ...which hands back the materials the hull had when it was BOUND,
        // possibly clean: re-draw its last living band so the fade starts
        // from the scar the player was looking at (GH-31).
        if (vehicleScarMixForBand(vehicleDrawnBand(entity)) > 0) {
          applyVehicleDamageBand(entity, vehicleDrawnBand(entity), this.vehicleScarsFor(entity.templateKey));
          this.queueLiveTops(entity);
        }
        // The wreck's pose, BEFORE `beginVehicleDeath` latches `baseWorldY`
        // off it -- see `poseVehicleWreck`.
        this.poseVehicleWreck(entity, id);
        // `null` means "this entity cannot start a death" -- it warns and
        // falls through to the same immediate removal a clipless vehicle
        // takes. Never a throw: this runs inside `frame()`, where an
        // exception stops the whole screen rather than reporting anything.
        const dying = beginVehicleDeath(entity, id, deadTemplate, this.adoptQueue);
        if (dying) this.vehicleDying.push(dying);
        else {
          this.scene.remove(entity.root);
          disposeVehicleMeshEntity(entity);
        }
      } else {
        this.scene.remove(entity.root);
        disposeVehicleMeshEntity(entity);
      }
    }
    this.stepVehicleDeaths(dtSeconds);
    this.vehicleInstances.end();
  }

  /**
   * The terrain conform for a hull standing at `(x, y)` -- `units/
   * vehicle-conform.ts`, fed this renderer's own surface, blocked mask and
   * the type's measured footprint. A corner over a blocked tile or off the
   * map stands at the centre's own height instead of on a ridge top or at 0;
   * every other corner is on the smooth surface the units stand on.
   *
   * `null` for an air type, and for a type with no measured footprint: a
   * missing footprint SKIPS the conform rather than taking a default, since
   * a wrong footprint tilts the wrong way and a skipped one draws what
   * shipped before WP-A1.3. `vehicleMeshBounds` is the live body's measured
   * size in tiles in the template root's frame -- `x` along the hull's
   * forward axis, `z` across it.
   *
   * Two callers, one answer: the living loop (at the DRAWN centre) and the
   * death hand-off (`poseVehicleWreck`, at the sim position). The returned
   * object is the shared scratch `hullConform`, overwritten by the next
   * call -- read it before calling again.
   */
  private vehicleConformAt(
    /** A template key (`vehicleTemplateKey`): the bounds are the kitted hull's. */
    templateKey: string,
    isAir: boolean,
    x: number,
    y: number,
    centreGroundY: number,
    facingNorm: number
  ): HullConform | null {
    const bounds = isAir ? undefined : this.vehicleMeshBounds.get(templateKey);
    if (bounds === undefined || !(bounds.x > 0 && bounds.z > 0)) return null;
    const input = this.hullConformInput;
    input.elevation = this.retained.elevation;
    input.blocked = this.sim.blocked;
    input.mapWidth = this.sim.width;
    input.mapHeight = this.sim.height;
    input.centreX = x;
    input.centreY = y;
    input.centreGroundY = centreGroundY;
    input.facingNorm = facingNorm;
    input.lengthTiles = bounds.x;
    input.widthTiles = bounds.z;
    return conformHull(input, this.vehicleHullCorners, this.hullConform);
  }

  /**
   * GH-1007 P2: the terrain conform of an air carrier (`units/air-carrier.ts`): the ground under its four gear
   * contacts, scaled by `1 - liftFrac`. Same scratch and same caveat as `vehicleConformAt`: the returned object is
   * `hullConform`, overwritten by the next call.
   */
  private carrierConformAt(x: number, y: number, centreGroundY: number, facingNorm: number, liftFrac: number): HullConform {
    const input = this.hullConformInput;
    input.elevation = this.retained.elevation;
    input.blocked = this.sim.blocked;
    input.mapWidth = this.sim.width;
    input.mapHeight = this.sim.height;
    input.centreX = x;
    input.centreY = y;
    input.centreGroundY = centreGroundY;
    input.facingNorm = facingNorm;
    return carrierGearConform(input, this.vehicleHullCorners, this.hullConform, liftFrac);
  }

  /**
   * The pose a vehicle's wreck is handed over in (final review of WP-A1.3,
   * ruling 9). `beginVehicleDeath` and the settle after it keep the root's
   * position and rotation for the rest of the mission, and the root still
   * holds whatever the last LIVING frame wrote: a hull killed mid-dive stayed
   * nose-down for good, and one killed at cruise sat its lag (up to 0.06 tile
   * on a Lavi) behind the scorch mark, the blast and the collapse shroud --
   * all three placed at the sim position by `onEvents` (`curX`/`curY`).
   *
   * So the hand-off re-poses it from scratch: at the sim position, on the
   * ground there (plus the air lift, for an air type -- its settle drops it
   * to the ground later, as before), yawed to the sim's facing, and tilted by
   * the terrain conform ALONE. Everything that only means "this hull is
   * moving or has just fired" is dropped -- the weight model's pitch, roll
   * and lag, and the recoil's pitch and shove with them. The conform stays:
   * the ground under a wreck is still the ground.
   *
   * A write to the drawing only. The weight state is not touched (R-F: it
   * freezes at death), and nothing here is read back by the sim. Every read
   * is of state the living loop already reads for this entity; a hull that
   * dies parked and not recoiling is written the same pose it already held.
   */
  private poseVehicleWreck(entity: VehicleMeshEntity, id: number): void {
    const st = this.sim.state;
    const type = this.sim.unitTypes[st.typeIdx[id]];
    const x = this.curX[id];
    const y = this.curY[id];
    const facingNorm = fx.toNumber(st.facing[id]);
    const centreGroundY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, y);
    const airLift = type.isAir ? this.airLiftY(id, 1) : 0;
    let pitch = 0;
    let roll = 0;
    const conform = type.isAirCarrier
      ? this.carrierConformAt(x, y, centreGroundY, facingNorm, airLiftFrac(st.airState[id], st.airTimer[id], 1))
      : this.vehicleConformAt(entity.templateKey, type.isAir, x, y, centreGroundY, facingNorm);
    if (conform !== null) {
      pitch = conform.pitchRad;
      roll = conform.rollRad;
    }
    entity.root.position.set(x, centreGroundY + airLift, y);
    // The living loop's own single write, same order and same roll sign --
    // see the comment above that one.
    entity.root.rotation.set(-roll, meshYawFromFacing(facingNorm), pitch, 'YZX');
  }

  /** What the last terrain rebuild re-made: ground/scatter tiles re-emitted,
   *  control-map texels rewritten, and whether it was a full build. A splice
   *  after a collapse reads a few dozen tiles and a few thousand texels; a
   *  full build reads the whole map. Read by capture tools, never by the game. */
  debugTerrainRebuild(): { tiles: number; texels: number; full: boolean } {
    return { ...this.lastTerrainRebuild };
  }

  /**
   * GH-974: the A/B switch for the LOD1 twin of per-tile structures (the compound wall's `wall_lod1`).
   * Off, full art is drawn at every zoom: the pre-twin path. Debug only; a flag `updateBuildingMeshes`
   * consults every frame, so it holds. `instancing-ab.ts --toggle=lod1` times it.
   */
  debugStructureLod1(enabled: boolean): void {
    this.lod1Enabled = enabled;
    this.structureInstances.setLod1Enabled(enabled);
  }

  /**
   * GH-2099: the A/B switch for the instanced vehicle parts. Off, every part draws on its clone again, as before the slice; on, a part with
   * a shared material is one instance of its (geometry, material) set. A flag `updateVehicleMeshes` consults every frame, so it holds.
   * Debug only: not on `api.ts`. The census and the equal-pixels check use it. Returns the sets alive now.
   */
  debugVehicleInstancing(enabled: boolean): number {
    this.vehicleInstances.setEnabled(enabled);
    return this.vehicleInstances.meshes().length;
  }

  /** GH-2099: what the instanced vehicle parts drew at the last frame (`drawnInstances` over `liveSets` sets), for the census and the tests. */
  debugVehicleInstanceStats(): { sets: number; instances: number } {
    return { sets: this.vehicleInstances.liveSets, instances: this.vehicleInstances.drawnInstances };
  }

  /**
   * GH-974: the A/B switch for instanced per-tile structures. Off, a wall,
   * fence or HESCO tile is a clone of its template again (the path every
   * other building takes); on, it is one instance of a per-type set. Debug
   * only, like `debugMemoryInventory`: not on `api.ts`, and nothing in
   * `frame()` reads it but the answer `perTileInstanced` gives. `pnpm perf:fx
   * -- --no-instancing` and the equal-pixels check use it.
   */
  debugPerTileInstancing(enabled: boolean): void {
    this.structureInstances.setEnabled(enabled);
    this.instancedSettling.clear();
    // Either way the tiles change how they are drawn: the band each was drawn at no longer holds.
    for (const type of this.sim.structureTypes) if (type.perTile || isInstancedBuildingType(type.id)) this.forgetDamageBands(type.id);
    if (enabled) this.releaseInstancedClones(() => true);
  }

  /**
   * GH-2030: the A/B switch for the clone-drawn BUILDINGS alone (`INSTANCED_BUILDING_TYPES`): off, a house, shed, concrete or
   * pump house is a clone of its template again, exactly as it was drawn on dev before this change, while the compound wall
   * and the other per-tile runs stay instanced; on, it is one instance of a per-type set. Debug only, like
   * `debugPerTileInstancing`. `pnpm perf:building-census` counts the draw calls of the two arms.
   */
  debugBuildingInstancing(enabled: boolean): void {
    for (const id of INSTANCED_BUILDING_TYPES) {
      this.structureInstances.setTypeEnabled(id, enabled);
      this.forgetDamageBands(id);
    }
    const st = this.sim.structures;
    for (const s of [...this.instancedSettling.keys()]) {
      if (isInstancedBuildingType(this.sim.structureTypes[st.typeIdx[s]].id)) this.instancedSettling.delete(s);
    }
    if (enabled) this.releaseInstancedClones((id) => isInstancedBuildingType(id));
  }

  /**
   * Back on: the clones an off arm stood up leave, or both would draw. A building held as a clone by a hole or a cut
   * (`cloneForced`) is not one of them: it stays a clone, as it would have without the switch. `ofType` picks the types.
   */
  private releaseInstancedClones(ofType: (typeId: string) => boolean): void {
    const st = this.sim.structures;
    for (const [s, root] of [...this.buildingMeshIdleEntities]) {
      const type = this.sim.structureTypes[st.typeIdx[s]];
      if (!ofType(type.id) || this.cloneForced.has(s) || !this.perTileInstanced(type)) continue;
      this.scene.remove(root);
      this.buildingMeshIdleEntities.delete(s);
      this.dropBuildingHoles(s);
      this.removeLod1Entity(s);
      this.buildingDamageBand.delete(s);
    }
    for (const [s, root] of [...this.buildingMeshWreckEntities]) {
      const type = this.sim.structureTypes[st.typeIdx[s]];
      if (!ofType(type.id) || !this.structureInstances.handlesWreck(type.id)) continue;
      this.scene.remove(root);
      this.buildingMeshWreckEntities.delete(s);
      this.buildingMeshSettling.delete(s);
    }
  }

  /**
   * GH-469: what this renderer holds, in bytes, grouped by owner -- the scene
   * (each top-level child labelled by the field that owns it), then the mesh
   * TEMPLATES units are cloned from (not in the scene, but their arrays stay
   * in the JS heap), then the shadow map and the composer's two targets.
   * `pnpm perf:memory` reads it through `window.__lions.renderer`, beside its
   * own GL-call ledger; the ledger is the total, this is the attribution.
   * Debug only: it allocates its answer and nothing in `frame()` calls it.
   * Not on `api.ts`, like `debugVehicleTransform` below.
   */
  debugMemoryInventory(): MemoryInventory {
    const label = new Map<THREE.Object3D, string>();
    const tag = (o: THREE.Object3D | null | undefined, l: string): void => {
      if (o) label.set(o, l);
    };
    for (const o of [this.terrainMesh, this.scatterMesh, this.residualMesh, this.skirtMesh]) tag(o, 'ground');
    for (const m of this.structureBoxes.values()) tag(m, 'structure boxes');
    tag(this.decorGroup, 'decor');
    tag(this.texturedDecorGroup, 'decor');
    tag(this.propMesh, 'props');
    tag(this.tunnelProps.group, 'props');
    tag(this.decalsPersistent.mesh, 'decals');
    tag(this.decalsFading.mesh, 'decals');
    for (const e of this.meshUnitEntities.values()) tag(e.root, 'units: infantry');
    for (const e of this.vehicleMeshEntities.values()) tag(e.root, 'units: vehicles');
    for (const m of this.vehicleInstances.meshes()) tag(m, 'units: vehicles');
    for (const r of this.buildingMeshIdleEntities.values()) tag(r, 'buildings');
    for (const r of this.buildingMeshLod1Entities.values()) tag(r, 'buildings');
    for (const r of this.buildingMeshWreckEntities.values()) tag(r, 'buildings');
    for (const r of this.structureInstances.meshes()) tag(r, 'buildings');
    for (const w of this.meshWrecks) tag(w.root, 'wrecks');
    // E6 chunk B: the swarm batches' three instanced meshes.
    for (const b of this.swarmBatches.values()) {
      tag(b.bodies, 'units: vehicles');
      tag(b.rotors, 'units: vehicles');
      tag(b.wrecks, 'wrecks');
    }
    for (const o of [
      this.particleInstancerBelow.mesh,
      this.particleInstancerAbove.mesh,
      this.particleInstancerBelowAdditive.mesh,
      this.particleInstancerAboveAdditive.mesh,
      this.tracerBatch.mesh,
      this.shellBatch.mesh,
      this.boltBatch.mesh,
      this.beamBatch.mesh,
      ...this.missileFx.meshes,
      this.smokeMesh.mesh,
      this.collapseShrouds.mesh,
      this.trailMesh.mesh,
    ]) {
      tag(o, 'vfx');
    }
    for (const o of [this.overlayBatch.mesh, this.numeralBatch.mesh, this.chevronBatch.mesh, this.selectionRingGroup]) {
      tag(o, 'overlays');
    }
    const entries: [string, THREE.Object3D][] = this.scene.children.map((c) => [
      label.get(c) ?? `other: ${c.name || c.type}`,
      c,
    ]);
    for (const list of this.meshUnitTemplates.values()) for (const t of list) entries.push(['templates: infantry', t.root]);
    for (const t of this.vehicleMeshTemplates.values()) entries.push(['templates: vehicles', t.root]);
    for (const t of this.buildingMeshIdleTemplates.values()) entries.push(['templates: buildings', t.root]);
    for (const t of this.buildingMeshWreckTemplates.values()) entries.push(['templates: buildings', t.root]);
    const extra: [string, THREE.Texture][] = [];
    const shadow = this.sceneLights.sun.shadow.map;
    if (shadow) extra.push(['shadow map', shadow.texture]);
    if (this.post) {
      extra.push(['post chain', this.post.composer.renderTarget1.texture]);
      extra.push(['post chain', this.post.composer.renderTarget2.texture]);
    }
    if (this.glRenderer === null) return buildInventory(entries, null, extra);
    return buildInventory(entries, this.renderer, extra);
  }

  /**
   * WP-A1.3 (R-Q): what `updateVehicleMeshes` last WROTE onto a living mesh
   * vehicle -- its drawn position in tiles (`x` is world X, `y` is world Z,
   * the game's own axes; recoil shove and weight lag both included) and its
   * pitch and roll in degrees, decomposed back out of `root.quaternion`
   * with the same 'YZX' order the write used (positive pitch nose-up,
   * positive roll lowering the hull's physical left, the corner
   * `hullCornerOffsets` names `right`). `simSpeed` is the sim's own measured
   * speed the model was fed (`entitySpeed`); `smoothedSpeed` is the model's
   * ramp.
   *
   * A READ, never a recomputation, for the reason `cursorKey()` reads
   * `canvas.dataset.cursor`: the failure worth catching is a model whose
   * arithmetic is right and whose wiring is not, and recomputing would agree
   * with the arithmetic and say nothing. `null` for an entity with no live
   * vehicle mesh entity -- never spawned on the mesh path, not loaded yet, or
   * dead (a dying vehicle leaves `vehicleMeshEntities` in the frame `alive`
   * goes to 0). Debug only: it allocates its answer, and nothing in
   * `frame()` calls it. Not on `api.ts`; the capture harness reaches it
   * through `window.__lions.renderer`, which is this concrete class.
   */
  debugVehicleTransform(entityId: number): {
    x: number;
    y: number;
    pitchDeg: number;
    rollDeg: number;
    simSpeed: number;
    smoothedSpeed: number;
  } | null {
    const entity = this.vehicleMeshEntities.get(entityId);
    if (entity === undefined) return null;
    const e = this.scratchHullEuler.setFromQuaternion(entity.root.quaternion, 'YZX');
    const toDeg = 180 / Math.PI;
    return {
      x: entity.root.position.x,
      y: entity.root.position.z,
      // `+ 0` turns a -0 into the +0 an exact flat-ground check compares with.
      pitchDeg: e.z * toDeg + 0,
      rollDeg: -e.x * toDeg + 0,
      simSpeed: this.entitySpeed[entityId],
      smoothedSpeed: this.vehicleWeight.smoothedSpeed[entityId],
    };
  }

  /**
   * Advances every vehicle mid-death-fade (`units/mesh-vehicle-death.ts`'s
   * own `stepVehicleDeath`) and reveals any newly-explored permanent wreck --
   * the rigid counterpart of `stepMeshDeaths`, and the same thin glue: three
   * bookkeeping collections and the `isExplored` fog query neither module can
   * reach on its own.
   *
   * `updateMeshWrecks` is called from here as well as from `stepMeshDeaths`,
   * and that is not a redundant second call: `updateMeshUnits` returns early
   * when no INFANTRY mesh template is loaded, so on a mission that fields
   * mesh vehicles and no mesh infantry the fog reveal would never run. The
   * rule it applies is a latch ("never goes back to false"), so running it
   * twice in a frame is exactly as correct as running it once.
   */
  private stepVehicleDeaths(dtSeconds: number): void {
    const env: MeshDeathEnv = {
      scene: this.scene,
      elevation: this.retained.elevation,
      width: this.sim.width,
      height: this.sim.height,
      isExplored: (x, y) => this.isExplored(x, y),
      // GH-943 P3 (T1): the fade's restore is adopted on node (a wreck keeps its live nodes in the scene).
      adopt: this.adoptQueue,
    };
    for (let k = this.vehicleDying.length - 1; k >= 0; k--) {
      const result = stepVehicleDeath(this.vehicleDying[k], dtSeconds, env);
      if (result === 'fading') continue;
      this.vehicleDying.splice(k, 1);
      if (result !== 'removed') pushMeshWreck(this.meshWrecks, result, this.scene);
    }
    updateMeshWrecks(this.meshWrecks, (x, y) => this.isExplored(x, y));
  }

  /** Tile (`y * width + x`) -> the structure authored on it, dead or alive;
   *  rebuilt by `perTileLayout` when `sim.structureCount` changes. */
  private perTileLayoutOf: Int32Array | null = null;
  private perTileLayoutCount = -1;

  /** The authored layout: every structure the sim ever created, alive or not
   *  (`sim.structures` keeps its footprint and type after it falls). Built
   *  lazily and again only when a structure is added (a mid-mission build),
   *  so `perTileYaw` allocates nothing per call. A tile a later structure
   *  re-used keeps the LIVING one, else the newest. */
  private perTileLayout(): Int32Array {
    const count = this.sim.structureCount;
    if (this.perTileLayoutOf !== null && this.perTileLayoutCount === count) return this.perTileLayoutOf;
    // Per-tile structures are single-tile: keyed on minX/minY alone.
    const st = this.sim.structures;
    const w = this.sim.width;
    const of = this.perTileLayoutOf !== null && this.perTileLayoutOf.length === w * this.sim.height
      ? this.perTileLayoutOf.fill(-1)
      : new Int32Array(w * this.sim.height).fill(-1);
    for (let s = 0; s < count; s++) {
      const t = st.minY[s] * w + st.minX[s];
      const prev = of[t];
      if (prev < 0 || st.alive[s] === 1 || st.alive[prev] === 0) of[t] = s;
    }
    this.perTileLayoutOf = of;
    this.perTileLayoutCount = count;
    return of;
  }

  /** A per-tile structure turns to read along its run -- see
   *  `units/run-direction.ts` -- unless its type keeps its authored facing
   *  (`PER_TILE_FACING`, the sandbag post). The run is read from the AUTHORED
   *  layout (`perTileLayout`: every structure the sim holds, dead or alive),
   *  not from the neighbours still standing, so a wreck faces along its run
   *  even when it is the last tile of the run to fall (`sim.structureAt`
   *  answers only for a living structure and would leave it isolated, yaw 0).
   *  The standing mesh and its wreck both come through here, so a post's
   *  wreck keeps the post's authored facing. Called when a mesh or wreck is
   *  created, not per frame. */
  private perTileYaw(s: number): number {
    const st = this.sim.structures;
    const x = st.minX[s];
    const y = st.minY[s];
    const typeIdx = st.typeIdx[s];
    const layout = this.perTileLayout();
    const w = this.sim.width;
    const h = this.sim.height;
    return perTileYawFor(this.sim.structureTypes[typeIdx].id, (dx, dy) => {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return false;
      const n = layout[ny * w + nx];
      return n >= 0 && n !== s && st.typeIdx[n] === typeIdx;
    });
  }

  /**
   * Building meshes: called separately from `frame()`, alongside
   * `updateStructures`. Unlike every unit path above, a building mesh clone
   * is positioned exactly ONCE, at creation -- a structure's footprint never
   * moves and a building never turns (mesh-unit-contract.md: "rigid and
   * never turns... no pivot"), so there is no per-frame transform to redo.
   * What this method actually does every frame is the idle<->wreck SWAP,
   * mirroring `updateStructures`'s own per-frame poll of live `Sim` state
   * for the identical reason that method's own doc comment gives: structure
   * death is not (yet) wired through `onEvents` the way unit death is, so
   * polling `st.alive` is still the source of truth for "did this one just
   * die".
   *
   * One pass over `sim.structureCount`, not one pass per mesh-enabled type
   * (`updateStructures`'s own O(types x structureCount) shape) -- there is
   * no per-type instance BUFFER to write here, only a plain `Map` lookup per
   * structure, so folding every type into a single scan costs nothing extra.
   *
   * GH #143 follow-up: a freshly-instantiated wreck clone is armed into
   * `buildingMeshSettling` at a squashed Y scale rather than left at its
   * template's full baseline -- `stepBuildingMeshSettle` grows it in over
   * the next `BUILDING_SETTLE_SECONDS` of real frames. `!this.
   * buildingMeshWreckEntities.has(s)` already guards this to fire exactly
   * ONCE per structure (this method itself is polled every frame, same as
   * `updateStructures`), so a later frame that finds the wreck clone already
   * present skips straight past this block and leaves whatever scale the
   * settle step last wrote alone.
   */
  /** The fit (`units/building-fit.ts`) for structure `s`'s mesh:
   *  `opts.buildingFit`, absent being `DEFAULT_BUILDING_FIT` (`stretch`,
   *  lead ruling 7 Oct); unit scale under `off` and until the type's
   *  standing bounds are measured. A WRECK takes its standing building's
   *  fit, so the pile shrinks by exactly what the building did. */
  private buildingFitFor(s: number): FitScale {
    const fit = this.opts.buildingFit ?? DEFAULT_BUILDING_FIT;
    const st = this.sim.structures;
    const type = this.sim.structureTypes[st.typeIdx[s]];
    const bounds = fit === 'off' ? undefined : this.buildingMeshBounds.get(type.id);
    if (!bounds) return { sx: 1, sy: 1, sz: 1 };
    return buildingFitScale(
      bounds.x,
      bounds.z,
      bounds.y,
      st.maxX[s] - st.minX[s] + 1,
      st.maxY[s] - st.minY[s] + 1,
      fit,
      type.perTile
    );
  }

  /** Structure `s`'s STANDING mesh size as drawn (width/height/depth in
   *  tiles): the type's measured bounds times its fit. Undefined for a type
   *  with no mesh. What the collapse shroud, the roof fire and the drawn-
   *  volume pick are sized from, so a fitted house is not shrouded, lit and
   *  picked as the shipped one. */
  private drawnBuildingSize(s: number): THREE.Vector3 | undefined {
    const type = this.sim.structureTypes[this.sim.structures.typeIdx[s]];
    const bounds = this.buildingMeshBounds.get(type.id);
    if (!bounds) return undefined;
    const f = this.buildingFitFor(s);
    return new THREE.Vector3(bounds.x * f.sx, bounds.y * f.sy, bounds.z * f.sz);
  }

  /**
   * GH-1438 E2: swing the proxy leaves of every gate whose type has no standing template yet. The layer is made the first
   * time a gate structure exists (a structure can be added mid-mission, so the count is probed, not read once).
   */
  private updateGateProxies(alpha: number): void {
    if (this.gateProxies === null) {
      if (this.sim.structureCount === this.gateProbedCount) return;
      this.gateProbedCount = this.sim.structureCount;
      const st = this.sim.structures;
      let any = false;
      for (let s = 0; s < this.sim.structureCount && !any; s++) any = this.sim.structureTypes[st.typeIdx[s]].gate !== null;
      if (!any) return;
      this.gateProxies = new GateProxyLayer(
        this.sim,
        this.scene,
        (key) => (this.opts.resolveColor ? this.opts.resolveColor(key) : paletteHex(key)),
        (x, z) => groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, z),
        (id) => this.buildingMeshIdleTemplates.has(id),
        this.gateArt.reported
      );
      this.gateProxies.setVisible(!this.buildingLayerHidden);
    }
    this.gateProxies.update(presentationSimMs(this.sim.tickCount, alpha), alpha);
  }

  /** Is `id` a structure type with a `gate` block? Such a type draws no extruded box: its leaves are the whole of it. */
  private isGateType(id: string): boolean {
    for (const t of this.sim.structureTypes) if (t.id === id) return t.gate !== null;
    return false;
  }

  private updateBuildingMeshes(): void {
    if (this.buildingMeshIdleTemplates.size === 0) {
      this.stepLod1(this.camera.zoom); // the ditch's twin needs no building template
      return;
    }
    const st = this.sim.structures;
    const elevation = this.retained.elevation;

    for (let s = 0; s < this.sim.structureCount; s++) {
      const type = this.sim.structureTypes[st.typeIdx[s]];
      const idleTemplate = this.buildingMeshIdleTemplates.get(type.id);
      if (!idleTemplate) continue; // this structure type has no mesh loaded

      const alive = st.alive[s] === 1;
      // Field works (#277 Task 13): an UNFINISHED structure of a type with a
      // construction mesh draws that mesh under a clip plane at
      // `progress x height`, and no standing clone; at ONE the site goes and
      // the standing mesh takes over (the branch below, same frame).
      const constructionTemplate = this.buildingMeshConstructionTemplates.get(type.id);
      const unfinished = constructionTemplate !== undefined && st.progress[s] < ONE;
      if (alive && unfinished) {
        this.stepConstructionSite(s, constructionTemplate, type.id, elevation);
        continue;
      }
      const site = this.buildingConstruction.get(s);
      if (site && !(this.buildingMeshSwapHold.has(s) && !alive)) {
        // Completed, cancelled, or destroyed (once its dust has covered it).
        this.scene.remove(site.root);
        disposeConstructionClip(site.clip);
        this.buildingConstruction.delete(s);
      }
      // By design an unfinished site leaves no wreck: there is no finished building
      // to wreck (completed works take the normal wreck path below).
      // A dead site that never finished has no standing building to collapse
      // and no wreck of one: a cancelled stake leaves nothing (the sim pushes
      // no event), a destroyed one leaves its rubble decal and dust.
      if (!alive && constructionTemplate !== undefined && st.progress[s] < ONE) continue;
      const instanced = this.standsInstanced(s, type);
      if (alive) {
        // GH-1438 E2: an instanced (perTile) building is never bound to `GateArtLayer`, so a perTile gate would not swing.
        // No gate type is perTile (`compound_gate` is `per_tile: false`); a perTile gate needs the binding here first.
        if (instanced) {
          if (!this.structureInstances.hasIdle(s)) this.standUpBuildingInstance(s, type, idleTemplate, elevation);
        } else if (!this.buildingMeshIdleEntities.has(s)) {
          this.standUpBuildingClone(s, type, idleTemplate, elevation);
        }
        // A structure that somehow re-gains `alive` after being wrecked is
        // not a real case today (structures never heal), but tearing down a
        // stale wreck clone here keeps this method correct if that changes.
        if (this.structureInstances.removeWreck(s)) this.instancedSettling.delete(s);
        this.wreckHoldLeftMs.delete(s);
        const staleWreck = this.buildingMeshWreckEntities.get(s);
        if (staleWreck) {
          this.scene.remove(staleWreck);
          this.buildingMeshWreckEntities.delete(s);
          // Same "keeps this method correct if that changes" reasoning as
          // the scene.remove above -- an unfinished settle for a wreck that
          // no longer exists must not go on being stepped (harmless today:
          // nothing reads a settling entry whose root was already removed
          // from `scene`, but a dangling reference is still wrong).
          this.buildingMeshSettling.delete(s);
        }
        continue;
      }

      // Dead, but still shrouded: leave the STANDING clone exactly where it
      // is. `beginCollapseShroud` owes this structure a hold, and the whole
      // point of that hold is that the swap below happens while a dust cloud
      // dense enough to hide it is over the building -- see
      // `units/collapse-shroud.ts`'s own top comment for the photographed
      // hard cut this removes. `stepCollapseShrouds` counts the entry down
      // and deletes it, and the swap lands on the next frame after that.
      //
      // Presentation only: `sim.structures.alive` already reads 0 and
      // nothing here writes back to it (invariant 4). What is delayed is one
      // `scene.remove`/`scene.add` pair, for 420 ms, under smoke.
      if (this.buildingMeshSwapHold.has(s)) continue;
      // GH-2190: the wreck template has not landed (deferred to the type's first hit, and this building went from untouched to
      // dead, or its load is still in flight). Start it if it has not started, and keep the STANDING clone under the cloud until
      // it lands, as for cold textures below -- but no longer than the cloud lasts (`wreckHoldLeftMs`).
      if (this.wreckAwaited(type.id)) {
        this.requestWreck(type.id);
        const left = this.wreckHoldLeftMs.get(s);
        if (left === undefined) this.wreckHoldLeftMs.set(s, COLLAPSE_SHROUD_DURATION_MS);
        if (left === undefined || left > 0) continue;
      } else {
        this.wreckHoldLeftMs.delete(s);
      }
      // GH-469: the wreck's textures are still encoded. Keep the STANDING
      // clone -- still under the collapse cloud -- until they are decoded,
      // rather than stand up a wreck that would draw a 1x1 placeholder. The
      // first hit on this type started the decode (`refreshBuildingDamage`),
      // so in practice this only waits on a building killed outright.
      if (this.coldWreckTypes.has(type.id) && this.buildingMeshWreckTemplates.has(type.id)) {
        this.warmWreck(type.id);
        continue;
      }

      // Dead: drop the idle clone, and stand up the wreck one if this type
      // loaded a wreck template.
      const idleEntity = this.buildingMeshIdleEntities.get(s);
      const idleInstanced = idleEntity === undefined && this.structureInstances.removeIdle(s);
      if (idleEntity || idleInstanced) {
        if (idleEntity) {
          this.scene.remove(idleEntity);
          this.buildingMeshIdleEntities.delete(s);
          this.dropBuildingHoles(s);
          this.removeLod1Entity(s);
          this.cloneForced.delete(s);
        }
        this.buildingDamageBand.delete(s);
        // The hand-off: a building that died BURNING keeps its fire on the
        // wreck for `WRECK_BURN_SECONDS`; one killed clean never lit.
        const burn = this.buildingBurning.get(s);
        if (burn && burn.remainingMs === Infinity) burn.remainingMs = WRECK_BURN_SECONDS * 1000;
      }
      const wreckTemplate = this.buildingMeshWreckTemplates.get(type.id);
      if (wreckTemplate && this.structureInstances.handlesWreck(type.id)) {
        if (!this.structureInstances.hasWreck(s)) {
          // The instanced wreck: the same placement, facing and fit as the
          // clone's, starting squashed and grown in by `stepBuildingMeshSettle`.
          const spec = this.instanceRootSpec(s, wreckTemplate, elevation, type);
          this.structureInstances.addWreck(
            s,
            type.id,
            instanceRootMatrix(spec, buildingSettleScale(0).scaleFactor, INSTANCE_SCRATCH),
            spec.yaw
          );
          this.instancedSettling.set(s, { t: 0, spec });
        }
      } else if (wreckTemplate && !this.buildingMeshWreckEntities.has(s)) {
        const root = instantiateBuildingMesh(wreckTemplate);
        const { fx: cx, fy: cy } = footprintCentre(this.sim, s);
        const worldY = groundWorldY(elevation, this.sim.width, this.sim.height, cx, cy);
        root.position.set(cx, worldY, cy);
        if (type.perTile) root.rotation.y = this.perTileYaw(s);
        // Before `baseScaleY` is read: the settle grows the wreck to its
        // FITTED height, not the shipped one.
        const fitWreck = this.buildingFitFor(s);
        root.scale.multiply(new THREE.Vector3(fitWreck.sx, fitWreck.sy, fitWreck.sz));
        // GH #143 follow-up: start squashed on Y alone (see this method's
        // own doc comment and `buildingSettleScale`'s), so the wreck appears
        // already forming rather than instantly at full height.
        const baseScaleY = root.scale.y;
        const initial = buildingSettleScale(0);
        root.scale.y = baseScaleY * initial.scaleFactor;
        this.buildingMeshWreckEntities.set(s, root);
        this.buildingMeshSettling.set(s, { root, t: 0, baseScaleY });
        this.scene.add(root);
      }
    }
    // GH-974: the frame's zoom decides full art or LOD1 twin for every instanced per-tile set.
    this.structureInstances.setZoom(this.camera.zoom);
    this.structureInstances.flush();
    this.stepLod1(this.camera.zoom);
  }

  /** Stands structure `s` up as one instance of its type's sets (the placement a clone's root would have). */
  private standUpBuildingInstance(
    s: number,
    type: { readonly id: string; readonly perTile: boolean },
    idleTemplate: BuildingMeshTemplate,
    elevation: ThreeRenderer['retained']['elevation']
  ): void {
    const spec = this.instanceRootSpec(s, idleTemplate, elevation, type);
    this.structureInstances.addIdle(s, type.id, instanceRootMatrix(spec, 1, INSTANCE_SCRATCH), spec.yaw, this.scarMaterialFor(type.id));
    this.refreshBuildingDamage(s);
  }

  /** Stands structure `s` up as a clone of its type's template: the path every non-instanced building takes. */
  private standUpBuildingClone(
    s: number,
    type: { readonly id: string; readonly perTile: boolean; readonly gate: unknown },
    idleTemplate: BuildingMeshTemplate,
    elevation: ThreeRenderer['retained']['elevation']
  ): THREE.Object3D {
    const root = instantiateBuildingMesh(idleTemplate);
    const { fx: cx, fy: cy } = footprintCentre(this.sim, s);
    const worldY = groundWorldY(elevation, this.sim.width, this.sim.height, cx, cy);
    root.position.set(cx, worldY, cy);
    if (type.perTile) root.rotation.y = this.perTileYaw(s);
    const fitIdle = this.buildingFitFor(s);
    root.scale.multiply(new THREE.Vector3(fitIdle.sx, fitIdle.sy, fitIdle.sz));
    this.buildingMeshIdleEntities.set(s, root);
    // GH-1438 E2: a gate's two leaf nodes, looked up once, here. (The wreck clone is never bound: it stays static.)
    if (type.gate !== null) this.gateArt.bind(s, type.id, root);
    // A standing building never moves: placed once, frozen once, except a gate's two leaf nodes, which
    // `GateArtLayer` turns and re-composes by hand (`updateMatrix`) on their own clone.
    this.scene.add(freezeStatic(root));
    // GH-974: the twin, the same placement, hidden until `stepLod1` shows it below the zoom band.
    const lodTemplate = this.buildingMeshLod1Templates.get(type.id);
    if (lodTemplate) {
      const twin = lodTemplate.root.clone(true);
      twin.position.copy(root.position);
      twin.quaternion.copy(root.quaternion);
      twin.scale.copy(root.scale);
      twin.visible = false;
      this.buildingMeshLod1Entities.set(s, twin);
      this.scene.add(freezeStatic(twin));
    }
    // A clone stood up already damaged (a type whose mesh landed after
    // the first hit) draws its band from the first frame, not from
    // the next `structureHit`.
    this.refreshBuildingDamage(s);
    return root;
  }

  /**
   * GH-2030: structure `s`'s standing clone, standing it up as a clone first if it is an instance. What a per-object
   * material hook needs (a hole, the roof cutaway): an `InstancedMesh` shares ONE material per set. The building stays a
   * clone until `demoteToInstance` lets it go, which a holed one never is. Undefined when `s` is drawn as neither.
   */
  private promoteToClone(s: number): THREE.Object3D | undefined {
    const existing = this.buildingMeshIdleEntities.get(s);
    if (existing !== undefined) return existing;
    if (!this.structureInstances.hasIdle(s)) return undefined;
    const st = this.sim.structures;
    const type = this.sim.structureTypes[st.typeIdx[s]];
    const template = this.buildingMeshIdleTemplates.get(type.id);
    if (template === undefined || st.alive[s] !== 1) return undefined;
    this.structureInstances.removeIdle(s);
    this.cloneForced.add(s);
    // The band the instance was drawn at does not hold for the clone: let `refreshBuildingDamage` scar it afresh.
    this.buildingDamageBand.delete(s);
    // This can run after the frame's `updateBuildingMeshes` (the cutaway does): upload the emptied slot now, and pick the
    // clone's twin or full art now, so no frame draws the building twice, not at all, or in the wrong art.
    this.structureInstances.flush();
    const root = this.standUpBuildingClone(s, type, template, this.retained.elevation);
    this.stepLod1(this.camera.zoom);
    return root;
  }

  /**
   * GH-2030: the inverse of `promoteToClone`, once nothing needs the clone: a holed building is world state and keeps it
   * for good, a cut one waits for its cut to close. Returns whether it went back to an instance.
   */
  private demoteToInstance(s: number): boolean {
    if (!this.cloneForced.has(s) || this.buildingHoles.has(s) || this.buildingCuts.has(s)) return false;
    const st = this.sim.structures;
    const type = this.sim.structureTypes[st.typeIdx[s]];
    const template = this.buildingMeshIdleTemplates.get(type.id);
    const root = this.buildingMeshIdleEntities.get(s);
    if (template === undefined || root === undefined || st.alive[s] !== 1) return false;
    if (!(this.perTileInstanced(type) && this.structureInstances.handles(type.id))) return false;
    this.scene.remove(root);
    this.buildingMeshIdleEntities.delete(s);
    this.removeLod1Entity(s);
    this.buildingRoofY.delete(s);
    this.keptWallByStructure.delete(s);
    this.topFloorByStructure.delete(s);
    this.cloneForced.delete(s);
    this.buildingDamageBand.delete(s);
    this.standUpBuildingInstance(s, type, template, this.retained.elevation);
    this.structureInstances.flush();
    return true;
  }

  /** Removes the LOD1 clone of structure `s`, if it has one (its geometry belongs to the template). */
  private removeLod1Entity(s: number): void {
    const twin = this.buildingMeshLod1Entities.get(s);
    if (twin === undefined) return;
    this.scene.remove(twin);
    this.buildingMeshLod1Entities.delete(s);
  }

  /**
   * GH-974: this frame's zoom decides full art or LOD1 twin for the clone-drawn buildings and the ditch. One band and
   * one hysteresis for all of them (`lod1Active`, the wall's). A clone keeps its full art while scarred.
   */
  private stepLod1(zoom: number): void {
    this.buildingLodOn = this.lod1Enabled && lod1Active(zoom, this.buildingLodOn);
    for (const [s, twin] of this.buildingMeshLod1Entities) {
      const full = this.buildingMeshIdleEntities.get(s);
      if (full === undefined) continue;
      // GH-1197 P4 / GH-1225 L7: a holed or cut building keeps its full art, as a scarred one does (the twin has neither).
      const showTwin = !this.buildingLayerHidden && lod1Shown(this.buildingLodOn, this.buildingDamageBand.get(s))
        && !keepsFullArt(this.buildingHoles.has(s), this.buildingCuts.has(s));
      twin.visible = showTwin;
      full.visible = !this.buildingLayerHidden && !showTwin;
    }
    if (this.texturedDecorGroup !== null) {
      this.ditchLodOn = stepTexturedDecorLod(this.texturedDecorGroup, zoom, this.ditchLodOn, this.lod1Enabled);
    }
  }

  /**
   * Is `type` drawn instanced? A `per_tile` type whose standing template could
   * be (`StructureInstances.handles`) and that has no construction mesh: a
   * part-built work is cut by a per-clone clip plane, which an instanced set
   * cannot carry, so a buildable per-tile work keeps the clone path.
   */
  private perTileInstanced(type: { readonly id: string; readonly perTile: boolean }): boolean {
    return (type.perTile || isInstancedBuildingType(type.id)) && !this.buildingMeshConstructionTemplates.has(type.id) && this.structureInstances.handles(type.id);
  }

  /** GH-2030: does structure `s` stand as an instance now: its type draws instanced and nothing has promoted it to a clone? */
  private standsInstanced(s: number, type: { readonly id: string; readonly perTile: boolean }): boolean {
    return this.perTileInstanced(type) && !this.cloneForced.has(s);
  }

  /** Forgets the damage band of every structure of `typeId`, so the next `refreshBuildingDamage` redraws it. */
  private forgetDamageBands(typeId: string): void {
    const st = this.sim.structures;
    for (const s of [...this.buildingDamageBand.keys()]) {
      if (this.sim.structureTypes[st.typeIdx[s]].id === typeId) this.buildingDamageBand.delete(s);
    }
  }

  /** Where structure `s`'s standing root is, clone or instance: its clone's own position, else the placement an instance
   *  was given (a building's root is at its footprint centre, on the ground there). Undefined when it stands as neither. */
  private standingPositionOf(s: number): THREE.Vector3 | undefined {
    const root = this.buildingMeshIdleEntities.get(s);
    if (root !== undefined) return root.position;
    if (!this.structureInstances.hasIdle(s)) return undefined;
    const { fx: cx, fy: cy } = footprintCentre(this.sim, s);
    return STANDING_AT.set(cx, groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, cx, cy), cy);
  }

  /** Does structure `s` stand as a mesh, cloned or instanced? */
  private hasIdleMesh(s: number): boolean {
    return this.buildingMeshIdleEntities.has(s) || this.structureInstances.hasIdle(s);
  }

  /** The material an instanced set takes for `typeId` at scar state `state`
   *  (0 clean): the template's own, or the memoised scar clone. */
  private scarMaterialFor(typeId: string): (mesh: THREE.Mesh, state: number) => THREE.Material {
    let scars = this.buildingScars.get(typeId);
    if (!scars) {
      scars = new BuildingScarMaterials();
      this.buildingScars.set(typeId, scars);
    }
    const memo = scars;
    return (mesh, state) => memo.materialFor(mesh, state);
  }

  /** Where the clone path would stand structure `s`'s root (centre, ground,
   *  run facing, fit), for `template`'s own scale. */
  private instanceRootSpec(
    s: number,
    template: BuildingMeshTemplate,
    elevation: ThreeRenderer['retained']['elevation'],
    type: { readonly perTile: boolean }
  ): InstanceRootSpec {
    const { fx: cx, fy: cy } = footprintCentre(this.sim, s);
    const fit = this.buildingFitFor(s);
    const base = template.root.scale;
    // The clone path writes `rotation.y` only for a per-tile run and otherwise keeps the template root's own rotation: a
    // building's instance takes that rotation whole (`base`), so a root the GLB turned is turned the same way.
    return {
      x: cx,
      y: groundWorldY(elevation, this.sim.width, this.sim.height, cx, cy),
      z: cy,
      yaw: type.perTile ? this.perTileYaw(s) : template.root.rotation.y,
      sx: base.x * fit.sx,
      sy: base.y * fit.sy,
      sz: base.z * fit.sz,
      quat: type.perTile ? undefined : template.root.quaternion,
    };
  }

  /** Stands up (once) and re-cuts (every frame) one unfinished work's
   *  construction clone. The plane is the only thing that changes. */
  private stepConstructionSite(
    s: number,
    template: BuildingMeshTemplate,
    typeId: string,
    elevation: ThreeRenderer['retained']['elevation']
  ): void {
    const st = this.sim.structures;
    let site = this.buildingConstruction.get(s);
    const fit = this.buildingFitFor(s);
    const heightWorld = (this.buildingConstructionHeight.get(typeId) ?? 0) * fit.sy;
    if (!site) {
      const root = instantiateBuildingMesh(template);
      const { fx: cx, fy: cy } = footprintCentre(this.sim, s);
      const groundY = groundWorldY(elevation, this.sim.width, this.sim.height, cx, cy);
      root.position.set(cx, groundY, cy);
      root.scale.multiply(new THREE.Vector3(fit.sx, fit.sy, fit.sz));
      const clip = attachConstructionClip(root, groundY);
      this.scene.add(freezeStatic(root));
      site = { root, clip, heightWorld, groundY };
      this.buildingConstruction.set(s, site);
    }
    const y = constructionClipY(fx.toNumber(st.progress[s]), heightWorld, site.groundY);
    // `unfinished` guarantees progress < 1, so y is non-null.
    if (y !== null) site.clip.plane.constant = y;
  }

  /**
   * GH #143 follow-up: advances every wreck root mid-`buildingSettleScale`
   * grow-in and evicts the ones that finish this frame -- the mesh-building
   * counterpart to `stepCollapses` for the billboard path, run from `frame()`
   * right alongside it for the same "independent, additive layer" reason
   * that method's own doc comment gives.
   */
  private stepBuildingMeshSettle(dtSeconds: number): void {
    for (const [s, entry] of this.buildingMeshSettling) {
      entry.t += dtSeconds;
      const result = buildingSettleScale(entry.t);
      entry.root.scale.y = entry.baseScaleY * result.scaleFactor;
      if (result.done) {
        this.buildingMeshSettling.delete(s);
        // Settled: the wreck never moves again.
        freezeStatic(entry.root);
      }
    }
    if (this.instancedSettling.size === 0) return;
    for (const [s, entry] of this.instancedSettling) {
      entry.t += dtSeconds;
      const result = buildingSettleScale(entry.t);
      this.structureInstances.setWreckRoot(s, instanceRootMatrix(entry.spec, result.scaleFactor, INSTANCE_SCRATCH));
      if (result.done) this.instancedSettling.delete(s);
    }
    this.structureInstances.flush();
  }

  /**
   * GH-2217: at a vehicle template's first clone, compiles every program its death draws -- its parts drawn plain (a living hull's
   * draw through GH-2099's instanced sets), its hidden `WRECK_` subtree (the charred `rl-soot` material), the death fade's
   * transparent clones, and each part's shadow depth program -- so the death frame finds them cached (`units/program-warm.ts`).
   * Once per template key: the team variant of another side shares the programs. Legacy path only: a node boot compiles in
   * `prepare`, and its twins are not these materials. `window.__rlProgramWarm = false` turns it off (`programWarmOn`).
   */
  private warmVehiclePrograms(key: string, root: THREE.Object3D): void {
    if (this.glRenderer === null || this.nodeDrawn() || !programWarmOn()) return;
    this.programWarmer ??= new ProgramWarmer(this.glRenderer);
    const warmer = this.programWarmer;
    warmer.warm(key, root, this.viewCamera, this.scene, [
      (subtree) => {
        const swaps = beginMeshDeathFade(subtree);
        return () => {
          const fades = new Set<THREE.Material>();
          for (const s of swaps) {
            s.mesh.material = s.original;
            fades.add(s.fade);
          }
          for (const f of fades) warmer.keep(f);
        };
      },
    ]);
  }

  /**
   * GH-2217 (the first blast): the debris pool and the blast rings are in the scene from boot but draw nothing until the first
   * landing, so three compiled their programs inside that frame -- the debris colour and shadow-depth programs, and the additive
   * ring's two (a transparent `DoubleSide` material draws back faces then front faces, `flipSided` off and on; `compile` builds
   * both). Warmed at the first frame, when the scene's lights and passes are in place, and once: a later frame is two key reads in
   * the warmer (`ProgramWarmer.warm` skips a key it has warmed). `programWarmOn` and the legacy-path rule as `warmVehiclePrograms`.
   * A preset with no debris pool warms the rings alone.
   */
  private warmBlastPrograms(): void {
    if (this.glRenderer === null || this.nodeDrawn() || !programWarmOn()) return;
    this.programWarmer ??= new ProgramWarmer(this.glRenderer);
    this.programWarmer.warm('fx:blast-rings', this.blastRings.group, this.viewCamera, this.scene);
    if (this.debris) this.programWarmer.warm('fx:debris', this.debris.group, this.viewCamera, this.scene);
  }

  /** GH-2217: what the warm-up compiled and what it cost on the main thread, summed over the mission so far, and the blast pools'
   *  share of it (`fx`, the `fx:` keys of `warmBlastPrograms`) on its own (a perf tool reads it). */
  programWarmStats(): { programs: number; ms: number; fx: { programs: number; ms: number } } {
    const fx = { programs: 0, ms: 0 };
    for (const [key, v] of this.programWarmer?.byKey ?? []) {
      if (!key.startsWith('fx:')) continue;
      fx.programs += v.programs;
      fx.ms += v.ms;
    }
    return { programs: this.programWarmer?.compiled ?? 0, ms: this.programWarmer?.ms ?? 0, fx };
  }

  /** GH-31: the scar memo for one vehicle TEMPLATE (`vehicleTemplateKey`:
   *  the type id, or a side-1 kit's own key), minted on first use. Keyed by
   *  template because its scars are cut from that template's materials. */
  private vehicleScarsFor(templateKey: string): VehicleScarMaterials {
    let scars = this.vehicleScars.get(templateKey);
    if (!scars) {
      scars = new VehicleScarMaterials();
      this.vehicleScars.set(templateKey, scars);
    }
    return scars;
  }

  /**
   * L3 (GH-943): the team-colour variants of one vehicle TEMPLATE's authored materials, minted on first use.
   * The slot colours are shared by every variant of a slot, so `setTeamColors` is one write per slot.
   * A minted variant goes to the environment registry under the class its surface clone was tagged with.
   *
   * GH-1096 S1: the insignia frame is looked up by the unit TYPE id, never the template key (a versus seat's `typeId#s1` is the
   * same vehicle), and EXACTLY: `mbt_lavi_camo` shares the Lavi's hull and has no frame of its own. `officer_armour` has its own
   * (GH-1096 S2), so it is looked up by its own id like the rest.
   */
  private vehicleTeamFor(templateKey: string, typeId: string): VehicleTeamMaterials {
    let team = this.vehicleTeamMaterials.get(templateKey);
    if (!team) {
      if (!this.teamMaskSlots) this.teamMaskSlots = new TeamMaskSlots(this.opts.teamColors);
      const found = insigniaFrameOf(typeId);
      // The kit the TEMPLATE was built with (a versus seat's `#s1` key is side 1's): a frame with `hide_from_tier` draws nothing from
      // that armour tier up, so the type takes the same no-insignia path as an unframed one.
      const tiers = templateKitTiers(typeId, templateKey === typeId ? 0 : 1, this.opts.unitKitTiers, this.opts.unitKitTiersBySide);
      const frame = found !== null && !insigniaHiddenAt(found, tiers) ? found : null;
      team = new VehicleTeamMaterials(
        this.teamMaskSlots,
        (m) => this.adoptEnvironment([m], 'unitDielectric'),
        frame !== null ? { frame, shared: this.insigniaShared } : null
      );
      this.vehicleTeamMaterials.set(templateKey, team);
    }
    return team;
  }

  /**
   * Per-seat kit (Task 6): the key of the vehicle template a unit of
   * `typeId` on `side` draws from (`units/kit-template-key.ts`). Without
   * `unitKitTiersBySide` -- single-player, a mission, the sandbox -- it is
   * `typeId` for every side, at the cost of one compare, so that path reads
   * exactly the map entries it always read.
   */
  private vehicleTemplateKey(typeId: string, side: number): string {
    const bySide = this.opts.unitKitTiersBySide;
    if (bySide === undefined) return typeId;
    let memo: Map<string, string> | undefined = this.templateKeysBySide[side];
    if (memo === undefined) {
      memo = new Map();
      this.templateKeysBySide[side] = memo;
    }
    let key = memo.get(typeId);
    if (key === undefined) {
      key = templateKey(typeId, side, bySide);
      memo.set(typeId, key);
    }
    return key;
  }

  /**
   * GH-826: the infantry templates a unit of `typeId` on `side` draws from. A
   * kitted team in a versus room whose two seats bought different kit has a
   * second template set under `${typeId}#s1` (`loadMeshUnit`); everywhere else
   * the key is `typeId` and this is the one `Map.get` it always was. A key with
   * no templates falls back to the id's own, so a seat can never draw nothing.
   */
  private infantryTemplates(typeId: string, side: number): readonly MeshUnitTemplate[] | undefined {
    return this.meshUnitTemplates.get(this.vehicleTemplateKey(typeId, side)) ?? this.meshUnitTemplates.get(typeId);
  }

  /**
   * GH-31 (A3.2 remainder): re-derives a STANDING mesh building's damage
   * band from `hp`/`maxHp` and, if it moved, swaps every mesh of its clone
   * to the memoised scarred material for that band (`units/building-damage.ts`)
   * and starts or stops its fire. Called on every `structureHit` and once
   * when a clone is stood up; a band that did not move returns before it
   * touches a material, which is what keeps a rifle plinking a wall from
   * costing anything per round. A structure with no clone (a type with no
   * mesh, or one not yet instantiated) is the billboard path's concern.
   */
  private refreshBuildingDamage(s: number): void {
    const root = this.buildingMeshIdleEntities.get(s);
    const instanced = root === undefined && this.structureInstances.hasIdle(s);
    if (!root && !instanced) return;
    const st = this.sim.structures;
    if (st.alive[s] !== 1) return;
    // GH-469: the first hit on a type is the wreck's cue to decode -- the
    // earliest moment a collapse becomes possible, and seconds of fire (or at
    // the least the 420 ms swap hold) before it can be needed.
    // GH-2190: and, before that, the cue to LOAD it, when the type's wreck was deferred to its first hit (the lead's option B).
    if (st.hp[s] < st.maxHp[s]) {
      const hitType = this.sim.structureTypes[st.typeIdx[s]].id;
      this.requestWreck(hitType);
      this.warmWreck(hitType);
    }
    const band = buildingDamageBand(st.hp[s], st.maxHp[s]);
    if (this.buildingDamageBand.get(s) === band) return;
    this.buildingDamageBand.set(s, band);
    const typeId = this.sim.structureTypes[st.typeIdx[s]].id;
    let scars = this.buildingScars.get(typeId);
    if (!scars) {
      scars = new BuildingScarMaterials();
      this.buildingScars.set(typeId, scars);
    }
    if (root) {
      applyBuildingDamageBand(root, band, scars);
      // GH-1197 P4 / GH-1225 L7: a holed or cut building keeps both across a band change: one clone of the new band's
      // material carrying every hook it has.
      if (this.buildingHoles.has(s) || this.buildingCuts.get(s)?.root === root) this.applyBuildingSkin(s, root);
    } else {
      // One set per scar band, none for the clean three: bands 8-6 share the
      // template's own material, so they share one set too.
      this.structureInstances.setIdleState(s, scarMixForBand(band) === 0 ? 0 : band, this.scarMaterialFor(typeId));
    }
    if (isBurningBand(band)) {
      // Primed to fire on the next step rather than an interval later: the
      // band change is the moment the player is looking.
      if (!this.buildingBurning.has(s)) {
        this.buildingBurning.set(s, { accumMs: STRUCTURE_BURN_INTERVAL_MS, remainingMs: Infinity });
      }
    } else {
      this.buildingBurning.delete(s);
    }
  }

  /**
   * GH-1225 slice 1: how many buildings are cut now (hold cut clones). 0 whenever nothing has been selected beside a building
   * for the last `CUT_HOLD_MS + CUT_CLOSE_MS`, which is what the visual gate's capture precondition asserts.
   */
  cutawayCount(): number {
    return this.buildingCuts.size;
  }

  /**
   * GH-1225 slice 1, the roof cutaway on the FRAME clock: the selection's triggers into the volume table, the table into the
   * shared volume block, and the cut clones onto exactly the clone-drawn buildings a volume reaches (released from the rest).
   * Returns before touching anything while nothing is selected and nothing is open, so a frame with no selection does no new
   * work and binds nothing. Instanced per-tile sets take no cut. GH-1225 slice 3: the node backend runs the same table and draws
   * the cut through the TSL twin (`units/building-cut.node.ts`), adopted at the skin write (`applyBuildingSkin`).
   */
  private updateCutaway(alpha: number, dtMs: number): void {
    const triggers = this.cutTriggers;
    triggers.length = 0;
    this.cutNeedsFrame.clear();
    // GH-2030: an instanced building is promoted to a clone where the cutaway reaches it, so it counts among the standing clones.
    if (this.buildingMeshIdleEntities.size > 0 || this.instancedBuildingIds().length > 0) {
      for (const t of this.collectGarrisonCutTriggers()) triggers.push(t);
      if (this.selection.length > 0) this.collectCutTriggers(alpha, triggers);
    }
    if (triggers.length === 0 && this.cutaway.size === 0 && this.buildingCuts.size === 0) {
      this.garrisonStationAt.clear();
      this.garrisonStationLift.clear();
      this.syncGarrisonFloors(ThreeRenderer.NO_GARRISON_FLOORS);
      this.demoteIdleClones();
      return;
    }
    this.cutaway.step(triggers, this.frameDtMs(dtMs));
    const vols = this.cutaway.volumes(this.cutVolumes);
    if (vols.length > 0 && this.cutUniforms === null) this.cutUniforms = createCutUniforms();
    if (vols.length > 0 && this.cutMask === null) this.cutMask = createCutMaskMaterials(this.cutUniforms!);
    if (this.cutUniforms !== null) this.cutUniforms.uRlCutN.value = writeCutVolumes(vols, this.cutUniforms.uRlCutV.value);
    const st = this.sim.structures;
    if (vols.length > 0) this.promoteReachedByVolumes(vols);
    let changed = false;
    for (const [s, root] of this.buildingMeshIdleEntities) {
      let reached = false;
      if (st.alive[s] === 1) {
        for (const v of vols) {
          if (footprintDistance(st.minX[s], st.minY[s], st.maxX[s], st.maxY[s], v.cx, v.cz) < v.r + v.w) {
            reached = true;
            this.cutNeedsFrame.add(s);
            break;
          }
        }
      }
      const cut = this.buildingCuts.get(s);
      if (reached && (cut === undefined || cut.root !== root)) {
        if (cut !== undefined) this.dropBuildingCut(s);
        const type = this.sim.structureTypes[st.typeIdx[s]];
        const mats = new BuildingCutMaterials(this.cutUniforms!, cutColorsFor(type.color));
        this.buildingCuts.set(s, { root, mats });
        this.applyBuildingSkin(s, root);
        changed = true;
      } else if (!reached && cut !== undefined) {
        this.releaseBuildingCut(s);
        changed = true;
      }
    }
    // A cut whose clone left the scene (death, a template reload) goes with it.
    for (const [s, cut] of this.buildingCuts) {
      if (this.buildingMeshIdleEntities.get(s) !== cut.root) {
        this.dropBuildingCut(s);
        changed = true;
      }
    }
    this.demoteIdleClones();
    if (changed) this.stepLod1(this.camera.zoom);
    this.placeGarrisonStations();
  }

  /** The reusable list of the structures standing instanced from the clone-drawn building types (a snapshot: promoting
   *  one changes the sets it was read from). */
  private instancedBuildingIds(): number[] {
    const out = this.instancedIdsScratch;
    out.length = 0;
    for (const typeId of INSTANCED_BUILDING_TYPES) for (const s of this.structureInstances.idleIds(typeId)) out.push(s);
    return out;
  }
  private readonly instancedIdsScratch: number[] = [];

  /** GH-2030: promotes every instanced building a cut volume reaches, so the cut loop below finds it among the clones. */
  private promoteReachedByVolumes(vols: readonly { readonly cx: number; readonly cz: number; readonly r: number; readonly w: number }[]): void {
    const st = this.sim.structures;
    for (const s of this.instancedBuildingIds()) {
      if (st.alive[s] !== 1) continue;
      for (const v of vols) {
        if (footprintDistance(st.minX[s], st.minY[s], st.maxX[s], st.maxY[s], v.cx, v.cz) >= v.r + v.w) continue;
        if (this.promoteToClone(s) !== undefined) this.cutNeedsFrame.add(s);
        break;
      }
    }
  }

  /** GH-2030: promotes every instanced building within `reach` tiles of (x, z): what a selected unit's cut will open. */
  private promoteNearCut(x: number, z: number, reach: number, ids: readonly number[]): void {
    const ss = this.sim.structures;
    for (const s of ids) {
      if (ss.alive[s] !== 1 || !this.structureInstances.hasIdle(s)) continue;
      if (footprintDistance(ss.minX[s], ss.minY[s], ss.maxX[s], ss.maxY[s], x, z) >= reach) continue;
      if (this.promoteToClone(s) !== undefined) this.cutNeedsFrame.add(s);
    }
  }

  /** GH-2030: every promoted building nothing needs any more goes back to an instance (a holed or still-cut one stays). */
  private demoteIdleClones(): void {
    if (this.cloneForced.size === 0) return;
    for (const s of [...this.cloneForced]) {
      if (this.cutNeedsFrame.has(s) || this.garrisonCutNeeds.has(s)) continue;
      this.demoteToInstance(s);
    }
  }

  /**
   * GH-1225 slice 2, the garrison trigger: one volume over the whole of every standing clone holding a garrison the viewer may
   * know about -- the banner's rule (`heldShown`): its own garrison always, anyone else's only while a tile of the building is
   * in sight. A fogged enemy garrison cuts nothing. The volume stands at the footprint centre, R its half-diagonal + 0.25 t,
   * the cut 0.4 t over the ground there. Re-derived on the banner's key (tick, fog array, standing clones), else reused.
   */
  private collectGarrisonCutTriggers(): readonly CutTrigger[] {
    const key = this.garrisonCutKeyState;
    if (key.tick === this.sim.tickCount && key.fog === this.fog && key.clones === this.buildingMeshIdleEntities.size) {
      return this.garrisonCutTriggers;
    }
    const out: CutTrigger[] = [];
    const needs = new Set<number>();
    const ss = this.sim.structures;
    for (const b of heldBuildings(this.sim, this.snapshottedCount)) {
      if (!heldShown(this.sim, b, this.fogViewer, this.fogVisibleAt)) continue;
      // GH-2030: a shown garrison cuts its building, so an instanced one is a clone for as long as it is held and shown.
      const root = this.promoteToClone(b.s);
      if (root === undefined) continue;
      needs.add(b.s);
      const cx = (ss.minX[b.s] + ss.maxX[b.s] + 1) / 2;
      const cz = (ss.minY[b.s] + ss.maxY[b.s] + 1) / 2;
      const top = this.topFloorOf(b.s, root);
      const yCut = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, cx, cz) + top.floor + top.kept;
      const yTop = this.roofYOf(b.s, root);
      if (yTop <= yCut) continue;
      const r = garrisonCutRadius(ss.minX[b.s], ss.minY[b.s], ss.maxX[b.s], ss.maxY[b.s]);
      out.push({ key: garrisonCutKey(b.s), r, garrison: true, x: cx, z: cz, yCut, yTop, focusDist2: 0 });
    }
    this.garrisonCutTriggers = out;
    this.garrisonCutNeeds = needs;
    // The key is read back AFTER the promotions above, which change the clone count.
    this.garrisonCutKeyState = { tick: this.sim.tickCount, fog: this.fog, clones: this.buildingMeshIdleEntities.size };
    return out;
  }

  /**
   * GH-1225 slice 2 (L6): each garrisoned unit inside a CUT building gets one of its type's `garrison_slots` stations
   * (`garrisonStations`), by its rank among that building's occupants in entity order, so the cut shows the men spread
   * through the house rather than stacked at the centre. Only while that building is cut: with no cut the map is empty and
   * `updateMeshUnits` draws the sim's position, byte for byte. Presentation only.
   */
  private placeGarrisonStations(): void {
    this.garrisonStationAt.clear();
    this.garrisonStationLift.clear();
    const capped = this.garrisonFloorsWanted;
    capped.clear();
    if (this.buildingCuts.size === 0) {
      this.syncGarrisonFloors(capped);
      return;
    }
    const st = this.sim.state;
    const ss = this.sim.structures;
    const n = this.snapshottedCount;
    const rank = new Map<number, number>();
    const stations = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      if (st.alive[i] !== 1) continue;
      const s = st.garrisonedIn[i];
      if (s < 0 || !this.buildingCuts.has(s)) continue;
      let pts = stations.get(s);
      if (pts === undefined) {
        const slots = this.sim.structureTypes[ss.typeIdx[s]].garrisonSlots;
        pts = garrisonStations(s, ss.minX[s], ss.minY[s], ss.maxX[s], ss.maxY[s], Math.max(1, slots));
        stations.set(s, pts);
      }
      const k = rank.get(s) ?? 0;
      rank.set(s, k + 1);
      const at = k % (pts.length / 2);
      this.garrisonStationAt.set(i, [pts[2 * at], pts[2 * at + 1]]);
      const root = this.buildingMeshIdleEntities.get(s);
      const lift = root === undefined ? 0 : this.topFloorOf(s, root).floor;
      if (lift > 0) {
        this.garrisonStationLift.set(i, lift);
        if (root !== undefined && !this.topFloorOf(s, root).modelled) capped.add(s);
      }
    }
    this.syncGarrisonFloors(capped);
  }

  /**
   * Garrison floor caps: one slab under the troops of each building in `want` (cut, garrisoned above the ground, and its mesh has no
   * slab at the top-floor height), covering the footprint inside the walls; gone the frame the building is uncut or empties. The
   * colour is the type's section-cap tone (palette keys through `cutColorsFor`). Out of shadow casting and AO; the minimap hides the group.
   */
  private syncGarrisonFloors(want: ReadonlySet<number>): void {
    for (const [s, mesh] of this.garrisonFloors) {
      if (want.has(s) && mesh.userData.rlRoot === this.buildingMeshIdleEntities.get(s)) continue;
      this.garrisonFloorGroup.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.garrisonFloors.delete(s);
    }
    if (want.size === 0) return;
    if (this.garrisonFloorGroup.parent === null) this.scene.add(this.garrisonFloorGroup);
    const ss = this.sim.structures;
    for (const s of want) {
      if (this.garrisonFloors.has(s)) continue;
      const root = this.buildingMeshIdleEntities.get(s);
      if (root === undefined) continue;
      const inset = GARRISON_FLOOR_INSET_TILES;
      const w = ss.maxX[s] + 1 - ss.minX[s] - 2 * inset;
      const d = ss.maxY[s] + 1 - ss.minY[s] - 2 * inset;
      if (!(w > 0 && d > 0)) continue;
      const cx = (ss.minX[s] + ss.maxX[s] + 1) / 2;
      const cz = (ss.minY[s] + ss.maxY[s] + 1) / 2;
      const type = this.sim.structureTypes[ss.typeIdx[s]];
      const material = new THREE.MeshStandardMaterial({ color: cutColorsFor(type.color).cap, roughness: 1, metalness: 0 });
      const thick = GARRISON_FLOOR_THICKNESS_TILES;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
      mesh.scale.set(w, thick, d);
      const ground = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, cx, cz);
      // The slab's TOP face is the station height, so the figures' feet stand on it.
      mesh.position.set(cx, ground + this.topFloorOf(s, root).floor - thick / 2, cz);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData.rlAoExempt = true;
      mesh.userData.rlRoot = root;
      this.garrisonFloorGroup.add(mesh);
      this.garrisonFloors.set(s, mesh);
    }
  }

  /** Every selected unit this seat may see that stands within `CUT_SELECT_RADIUS_TILES` of a standing clone's footprint, where
   *  it is drawn this frame, with its cut height and the tallest roof in its reach. */
  private collectCutTriggers(alpha: number, out: CutTrigger[]): void {
    const st = this.sim.state;
    const ss = this.sim.structures;
    const n = this.snapshottedCount;
    const reach = CUT_SELECT_RADIUS_TILES + CUT_BAND_TILES;
    const instanced = this.instancedBuildingIds();
    for (const i of this.selection) {
      if (i >= n || st.alive[i] !== 1 || st.tunnelIn[i] >= 0) continue;
      const x = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
      const z = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
      if (!isOwnSide(st.side[i], this.fogViewer) && !this.isVisible(x, z)) continue;
      const ground = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, z);
      // GH-2030: the buildings in reach stand as clones from here, so the walk below sees them.
      if (instanced.length > 0) this.promoteNearCut(x, z, reach, instanced);
      // The rim is the LOWEST kept wall among the buildings in reach, so no reached building keeps a slab standing.
      let kept = CUT_RIM_WALL_TILES;
      let near = false;
      let yTop = -Infinity;
      for (const [s, root] of this.buildingMeshIdleEntities) {
        if (ss.alive[s] !== 1) continue;
        const d = footprintDistance(ss.minX[s], ss.minY[s], ss.maxX[s], ss.maxY[s], x, z);
        if (d >= reach) continue;
        const roof = this.roofYOf(s, root);
        const keep = this.keptWallOf(s, root);
        // A structure no taller than the cut (a sandbag line) has nothing to take away.
        if (roof <= ground + keep) continue;
        if (d <= CUT_SELECT_RADIUS_TILES) near = true;
        if (roof > yTop) yTop = roof;
        if (keep < kept) kept = keep;
      }
      if (!near) continue;
      const yCut = ground + kept;
      const dx = x - this.camera.x;
      const dz = z - this.camera.y;
      out.push({ key: i, r: CUT_SELECT_RADIUS_TILES, garrison: false, x, z, yCut, yTop, focusDist2: dx * dx + dz * dz });
    }
  }

  /**
   * GH-1225 rim: the wall a cut keeps on building `s`: `keptWallHeight` of the lowest slab in its drawn clone, measured once per
   * structure (not per type: `buildingFitScale` shrinks a clone to its plot, and its slab with it) and read back from the memo.
   */
  private keptWallOf(s: number, root: THREE.Object3D): number {
    const known = this.keptWallByStructure.get(s);
    if (known !== undefined && known.root === root) return known.kept;
    const { chunks, tri } = this.worldGeometryOf(root);
    const kept = keptWallHeight(lowestSlabBottom(chunks, tri, root.position.y));
    this.keptWallByStructure.set(s, { root, kept });
    return kept;
  }

  /** A clone's meshes as world-space positions and a triangle list (for the slab measures): `units/building-geometry-read.ts`. */
  private worldGeometryOf(root: THREE.Object3D): { chunks: number[]; tri: number[] } {
    return worldGeometryOfRoot(root);
  }

  /**
   * Garrison roof cut: the TOP occupied floor of building `s` (`floors` from its structure type; the sim fires from there,
   * `eyeLift`): `floor` is its height over the clone's ground and `kept` the wall a cut keeps above it. One floor: floor 0 and
   * the unchanged `keptWallOf`. Memoised per clone, like the rim.
   */
  private topFloorOf(s: number, root: THREE.Object3D): { floor: number; kept: number; modelled: boolean } {
    const type = this.sim.structureTypes[this.sim.structures.typeIdx[s]];
    const floors = type.floors;
    if (floors <= 1) return { floor: 0, kept: this.keptWallOf(s, root), modelled: true };
    const known = this.topFloorByStructure.get(s);
    if (known !== undefined && known.root === root) return known;
    const { chunks, tri } = this.worldGeometryOf(root);
    const shares = this.opts.garrisonFloorShares;
    const share = shares !== undefined && Object.hasOwn(shares, type.id) ? shares[type.id] : undefined;
    const lv = topFloorLevel(chunks, tri, root.position.y, floors, share);
    const e = { root, floor: lv.floor, kept: keptWallAbove(lv.floor, lv.ceiling), modelled: lv.modelled };
    this.topFloorByStructure.set(s, e);
    return e;
  }

  /** Building `s`'s drawn roof, world Y: its clone's bounds, read once (a standing building never moves). */
  private roofYOf(s: number, root: THREE.Object3D): number {
    const known = this.buildingRoofY.get(s);
    if (known !== undefined && known.root === root) return known.y;
    const box = new THREE.Box3().setFromObject(root);
    const y = box.isEmpty() ? root.position.y + CUT_HEIGHT_TILES + CUT_ROOF_FALLBACK_TILES : box.max.y;
    this.buildingRoofY.set(s, { root, y });
    return y;
  }

  /**
   * GH-1225 L7: the ONE material write for a holed and/or cut clone-drawn building: each mesh gets its band material, holed
   * then cut (`buildingSkin`), so one clone carries both hooks, and its shadow and AO mask (`buildingMask`) discard alike.
   */
  private applyBuildingSkin(s: number, root: THREE.Object3D): void {
    const sc = this.scarsFor(this.sim.structureTypes[this.sim.structures.typeIdx[s]].id);
    const band = this.buildingDamageBand.get(s) ?? 8;
    const holes = this.buildingHoles.get(s)?.mats ?? null;
    const c = this.buildingCuts.get(s);
    const cut = c !== undefined && c.root === root ? c.mats : null;
    const mask = buildingMask(holes, cut, this.cutMask);
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      // Through the scar memo FIRST: it records each mesh's own base the first time it sees it, so a mesh is never taken
      // to have been born with a holed or cut clone.
      mesh.material = buildingSkin(sc.materialFor(mesh, band), holes, cut);
      // GH-1225 x GH-1197 P4: the shadow and the AO G-buffer take ONE mask of holes and cut, the colour clone's discards.
      mesh.customDepthMaterial = mask.depth;
      if (mask.ao !== undefined) mesh.userData.rlCutAo = mask.ao;
      else delete mesh.userData.rlCutAo;
    });
    // GH-1225 slice 3 (L7): on the node backend the holed and/or cut clone draws through its TSL twin from this frame on.
    this.queueNodeAdoption(root);
  }

  /** Building `s` leaves the cut: its meshes back on their band materials, and its clones released. */
  private releaseBuildingCut(s: number): void {
    const cut = this.buildingCuts.get(s);
    if (cut === undefined) return;
    const root = cut.root;
    this.dropBuildingCut(s);
    // GH-1225 L7: a holed building keeps its holes once the cut closes.
    if (this.buildingHoles.has(s)) this.applyBuildingSkin(s, root);
    else applyBuildingDamageBand(root, this.buildingDamageBand.get(s) ?? 8, this.scarsFor(this.sim.structureTypes[this.sim.structures.typeIdx[s]].id));
  }

  /** Releases building `s`'s cut clones without touching its meshes (its clone is gone, or about to be re-cut). */
  private dropBuildingCut(s: number): void {
    const cut = this.buildingCuts.get(s);
    if (cut === undefined) return;
    // The shadow and AO masks off every mesh: an uncut building casts its stock shadow and occludes through the override.
    cut.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.customDepthMaterial = undefined;
      delete mesh.userData.rlCutAo;
    });
    cut.mats.dispose();
    this.buildingCuts.delete(s);
  }

  /** The per-type scar memo, minted on first use. */
  private scarsFor(typeId: string): BuildingScarMaterials {
    let scars = this.buildingScars.get(typeId);
    if (!scars) {
      scars = new BuildingScarMaterials();
      this.buildingScars.set(typeId, scars);
    }
    return scars;
  }

  /**
   * The renderer's own timer for `structure_burning` -- the same shape as
   * `updateVehicleAmbientFx`'s exhaust, including the ceiling: elapsed time
   * goes through `frameDtMs`, so a long frame cannot bank spawns that later
   * zero-time repaints would spend (the drift that made the visual gate's
   * `vehicle` repaint control move until `c0044ff6`). At most one spawn per
   * structure per frame, whatever the backlog.
   */
  private stepBuildingBurning(dtMs: number): void {
    if (this.buildingBurning.size === 0) return;
    const dt = this.frameDtMs(dtMs);
    for (const [s, burn] of this.buildingBurning) {
      if (burn.remainingMs !== Infinity) {
        burn.remainingMs -= dt;
        if (burn.remainingMs <= 0) {
          this.buildingBurning.delete(s);
          continue;
        }
      }
      burn.accumMs += dt;
      if (dt <= 0 || burn.accumMs < STRUCTURE_BURN_INTERVAL_MS) continue;
      burn.accumMs %= STRUCTURE_BURN_INTERVAL_MS;
      this.spawnBurningFx(s, burn.remainingMs === Infinity);
    }
  }

  /**
   * One beat of a burning building: the emitter's `mesh_plume` layer goes
   * to the pooled smoke-plume mesh at the ROOF -- the standing template's
   * own measured height (`buildingMeshBounds`, the way the collapse shroud
   * is sized), a fraction of it once the building is down -- because
   * `ParticleSystem` has no height and a puff laid at the roof would drop
   * to the ground (the missile trail's own finding). The flame layers go
   * through the particle system at the footprint, scattered over it by the
   * presentation hash so a 3x3 hall burns across its plan rather than at
   * one point. Spread with the footprint, like the collapse burst.
   */
  private spawnBurningFx(s: number, standing: boolean): void {
    if (!this.particleSystem) return;
    const em = this.emitterLibrary.byName('structure_burning');
    if (!em) return;
    const st = this.sim.structures;
    const type = this.sim.structureTypes[st.typeIdx[s]];
    const { fx: cx, fy: cy } = footprintCentre(this.sim, s);
    const groundY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, cx, cy);
    const bounds = this.drawnBuildingSize(s);
    const roof = bounds ? bounds.y : type.heightPx * WORLD_Y_PER_LIFT_PIXEL;
    const roofY = groundY + roof * (standing ? 1 : WRECK_BURN_HEIGHT_FRACTION);
    const power = explosionBurstPowerFromFootprint(st.minX[s], st.minY[s], st.maxX[s], st.maxY[s]);
    const tick = this.sim.tickCount;
    const yawTurns = tileHash(s, tick);
    const prio = em.budget_priority ?? 1;
    const spreadX = (st.maxX[s] - st.minX[s] + 1) * 0.6;
    const spreadY = (st.maxY[s] - st.minY[s] + 1) * 0.6;
    for (const layer of em.particles) {
      if (layer.mesh_plume && this.smokePlumes.ready) {
        this.smokePlumes.spawn(cx, roofY, cy, yawTurns, 0.35 + 0.4 * power, STRUCTURE_BURN_PLUME_MS);
        continue;
      }
      const fxLayer = fxLayerIndex(em.layer, layer.additive ?? false);
      const jx = (tileHash(s, tick + 1) - 0.5) * spreadX;
      const jy = (tileHash(tick + 2, s) - 0.5) * spreadY;
      // A small magnitude: the flame layer is embers rising off the plan,
      // not a burst -- at 0.5 the first capture read as one flat orange disc
      // the size of a window at zoom 2.5.
      this.particleSystem.spawn(layer, cx + jx, cy + jy, 0.25, STRUCTURE_BURN_MAGNITUDE, prio, fxLayer);
    }
  }

  /**
   * GH-1223 slice 1: whether a death just handed to `meshDying` is offered to the ragdolls, and in what frame. Only a
   * death the sim reported (`destroyed`, so its tick is known), outside a catch-up (a catch-up's deaths are placed at
   * rest, today's path), drawn for this viewer and inside the camera's view. The frame is the SIM's: the snapshot
   * position and facing, the ground under it, the killer's side -- never the interpolated, frame-clock pose on screen.
   */
  private ragdollOffer(id: number, dying: DyingMeshUnit): RagdollDeath<DyingMeshUnit> | null {
    if (!this.ragdolls.ready || this.quiet) return null;
    if (id >= this.snapshottedCount || this.deathTick[id] < 0 || this.deathQuiet[id] === 1) return null;
    const entity = dying.entity;
    if (!entity.root.visible) return null;
    const st = this.sim.state;
    const variants = this.infantryTemplates(entity.typeId, st.side[id]);
    if (!variants) return null;
    const x = this.curX[id];
    const z = this.curY[id];
    const y = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, z);
    const cam = this.threeCamera();
    cam.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    );
    if (!frustum.containsPoint(new THREE.Vector3(x, y, z))) return null;
    const yaw = meshYawFromFacing(this.curFacing[id]);
    const kx = this.killerX[id];
    const ky = this.killerY[id];
    let ax = Number.isNaN(kx) ? -Math.cos(yaw) : x - kx;
    let az = Number.isNaN(kx) ? Math.sin(yaw) : z - ky;
    const len = Math.hypot(ax, az);
    if (len < 1e-9) [ax, az] = [1, 0];
    else [ax, az] = [ax / len, az / len];
    return {
      entityId: id,
      deathTick: this.deathTick[id],
      entity,
      template: pickMeshVariant(variants, id),
      at: { x, y, z, yaw },
      away: [ax, az],
      push: ragdollPushForKill(this.killerWeapon[id]),
      handle: dying,
    };
  }

  /**
   * GH-1223 slice 1: steps the ragdolls to the presentation SIM time (`beginFrameSimClock`'s, never frame time): drops
   * the death sequences they took over from `meshDying`, and files every incident that froze as a corpse
   * (`MeshWreck`), revealed by the fog like any other.
   */
  private stepRagdolls(): void {
    // A corpse the wreck cap evicted (`pushMeshWreck`) left the scene: forget its root, whether or not the layer is hidden.
    for (const root of this.ragdollRoots) if (root.parent === null) this.ragdollRoots.delete(root);
    if (this.ragdollShowcasePending) this.stampRagdollShowcase();
    if (this.ragdolls.incidents === 0) return;
    const { taken, settled } = this.ragdolls.update(this.lastFrameSimMs ?? 0);
    for (const d of taken) {
      const k = this.meshDying.indexOf(d);
      if (k >= 0) this.meshDying.splice(k, 1);
      // The fade clones the death sequence may hold are nobody's now: restore the shared materials and dispose them.
      endMeshDeathFade(d.swaps, this.adoptQueue);
      d.swaps = [];
    }
    for (const c of settled) {
      const shown = this.opts.ragdollShowcase !== undefined || this.isExplored(c.x, c.z);
      c.entity.root.visible = c.entity.root.visible && shown;
      pushMeshWreck(this.meshWrecks, { root: c.entity.root, x: c.x, y: c.z, shown }, this.scene);
    }
  }

  /** GH-1223: standing footprints within 2 tiles of (x, z), as boxes in world metres (the ragdoll's static patch). */
  private ragdollBoxesNear(x: number, z: number): StaticBox[] {
    const st = this.sim.structures;
    const out: StaticBox[] = [];
    const M = METRES_PER_TILE;
    for (let s = 0; s < st.alive.length; s++) {
      if (st.alive[s] !== 1) continue;
      if (st.maxX[s] + 1 < x - 2 || st.minX[s] > x + 2 || st.maxY[s] + 1 < z - 2 || st.minY[s] > z + 2) continue;
      const type = this.sim.structureTypes[st.typeIdx[s]];
      const cx = (st.minX[s] + st.maxX[s] + 1) / 2;
      const cz = (st.minY[s] + st.maxY[s] + 1) / 2;
      const base = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, cx, cz);
      // GH-1958: the DRAWN height (the template's bounds times its fit), as the hit point's (GH-1947): the template's own
      // stood a fitted house's box about twice its roof, an invisible wall a thrown body stopped on.
      const height = this.drawnBuildingSize(s)?.y ?? type.heightPx * WORLD_Y_PER_LIFT_PIXEL;
      out.push({
        centre: [cx * M, (base + height / 2) * M, cz * M],
        half: [((st.maxX[s] - st.minX[s] + 1) / 2) * M, (height / 2) * M, ((st.maxY[s] - st.minY[s] + 1) / 2) * M],
      });
    }
    return out;
  }

  /**
   * GH-1223 slice 1: the ragdoll showcase (`RendererOptions.ragdollShowcase`, the gated `ragdoll` scenario). Two
   * `inf_squad` teams on the decal showcase's flat site, renderer-only (no sim entity, no sim kill): one dies at sim
   * time 0 (settled long before tick 300), one at 14.6 s (mid-fall at 15 s). Ids, yaws and pushes are hashed; every
   * time is on the sim clock. Owed until the ragdolls are loaded, the terrain is built and the team's mesh is warm.
   */
  private stampRagdollShowcase(): void {
    const anchor = this.opts.ragdollShowcase;
    const ground = this.decalGround;
    const surface = this.retained.elevation;
    if (anchor === undefined || ground === null || surface === null || !this.ragdolls.ready) return;
    const variants = this.meshUnitTemplates.get(RAGDOLL_SHOWCASE_TYPE);
    if (!variants || variants.length === 0) return;
    if (this.coldUnitTypes.has(RAGDOLL_SHOWCASE_TYPE)) {
      this.warmUnitMesh(RAGDOLL_SHOWCASE_TYPE, 'spawned');
      return;
    }
    this.ragdollShowcasePending = false;
    const site = ragdollShowcaseSite(showcaseSites(ground.input, surface, showcaseAnchor(ground.input, surface, anchor)));
    if (site === null) return;
    RAGDOLL_SHOWCASE_DEATHS.forEach((d, k) => {
      const id = RAGDOLL_SHOWCASE_ID_BASE + k;
      const x = site.x + 0.5 + d.dx;
      const z = site.y + 0.5;
      const y = groundWorldY(surface, this.sim.width, this.sim.height, x, z);
      const yaw = tileHash(id, 1) * Math.PI * 2;
      const heading = tileHash(id, 2) * Math.PI * 2;
      const template = variants[0];
      const entity = instantiateMeshUnit(template, RAGDOLL_SHOWCASE_TYPE);
      // GH-2869: a showcase body is a dying figure from its first frame, as `beginMeshDeath` makes a killed one: no glint lobe.
      stripSunGlint(entity.root);
      this.queueNodeAdoption(entity.root);
      entity.root.position.set(x, y, z);
      entity.root.rotation.y = yaw;
      this.scene.add(entity.root);
      // GH-2220: a showcase figure is a foot figure; it takes the far-shadow state here and follows it (`followFarShadowDead`).
      setFarShadow(entity.root, this.farShadow);
      this.ragdollRoots.add(entity.root);
      entity.root.visible = !this.ragdollLayerHidden;
      this.ragdolls.claim({
        entityId: id,
        deathTick: d.tick,
        entity,
        template,
        at: { x, y, z, yaw },
        away: [Math.cos(heading), Math.sin(heading)],
        handle: null,
      });
    });
  }

  /**
   * Advances every mesh unit mid-death-fade (`units/mesh-death.ts`'s own
   * `stepMeshDeath`) and reveals any newly-explored permanent wreck
   * (`updateMeshWrecks`). All GPU-facing state lives in `mesh-death.ts`,
   * exercisable with a real `THREE.Scene` and no `WebGLRenderer` -- this
   * method is the thin, `ThreeRenderer`-private glue: three bookkeeping
   * arrays (`meshDying`, `meshWrecks`) and the `isExplored` fog query
   * neither can reach on its own.
   */
  private stepMeshDeaths(dtSeconds: number): void {
    const env: MeshDeathEnv = {
      scene: this.scene,
      elevation: this.retained.elevation,
      width: this.sim.width,
      height: this.sim.height,
      isExplored: (x, y) => this.isExplored(x, y),
      // GH-943 P3 (T1): the fade's clones and restores are adopted on node.
      adopt: this.adoptQueue,
    };
    for (let k = this.meshDying.length - 1; k >= 0; k--) {
      const result = stepMeshDeath(this.meshDying[k], dtSeconds, env);
      if (result === 'fading') continue;
      this.meshDying.splice(k, 1);
      if (result !== 'removed') pushMeshWreck(this.meshWrecks, result, this.scene);
    }
    updateMeshWrecks(this.meshWrecks, (x, y) => this.isExplored(x, y));
    if (this.ragdollLayerHidden) {
      for (const root of this.ragdollRoots) {
        if (root.parent === null) this.ragdollRoots.delete(root);
        else root.visible = false;
      }
    }
  }

  /**
   * Advances every mesh unit mid-DEPARTURE fade (`units/mesh-evac.ts`'s own
   * `stepMeshEvac`) -- the rescued counterpart of `stepMeshDeaths` above.
   *
   * Thinner than that method because a departure needs less: no `MeshDeathEnv`
   * (nothing is re-grounded, so no elevation), no fog query (nothing persists
   * to be revealed later), and no second collection to push into. Reverse
   * iteration for the same reason -- splicing during a forward walk skips the
   * next entry.
   */
  private stepMeshEvacs(dtSeconds: number): void {
    for (let k = this.meshDeparting.length - 1; k >= 0; k--) {
      if (stepMeshEvac(this.meshDeparting[k], dtSeconds, this.scene) === 'fading') continue;
      this.meshDeparting.splice(k, 1);
    }
  }

  /**
   * "Ever seen", not "currently seen" -- `PixiRenderer.isExplored`
   * (`renderer.ts:1200-1206`)'s own distinction, level >= 1 rather than
   * `isVisible`'s level === 2. A small, deliberate duplicate of
   * `isVisible`'s bounds check (`./fog.ts`'s `isFogVisible` only exposes
   * the `=== 2` threshold, and the mesh-death task's own file ownership did
   * not extend to `fog.ts`) rather than a shared helper -- the two thresholds differ
   * by one comparison operator. Originally named `isMeshTileExplored`
   * (`mesh-wreck` fog-gating was its only caller) and generalised here: the
   * billboard-path permanent wreck (`UnitWreck`/`addWreck`/`stepDeaths`)
   * needs the identical "ever seen" reading Pixi's own `isExplored`
   * (`renderer.ts:1200-1206`) gates its `wrecks`/`wreckLayer` on, and
   * duplicating this method a second time for that caller would be the
   * exact "two sources of the same state agreeing only by construction"
   * this backend's own doc comments elsewhere warn against.
   */
  private isExplored(wx: number, wy: number): boolean {
    const x = wx | 0;
    const y = wy | 0;
    if (x < 0 || y < 0 || x >= this.sim.width || y >= this.sim.height) return false;
    return this.fog[y * this.sim.width + x] >= 1;
  }

  /**
   * Idle exhaust, dated off the SIM clock exactly as rotor wash is (GH-391;
   * `units/exhaust-slots.ts`): 500 ms windows, rolls seeded by (entity, slot),
   * the trickle dated inside `ParticleSystem.spawn`, puffs aged by sim time.
   * After the particle step, for the reason `updateRotorWash` gives. A vehicle
   * that is moving, or an air unit with a rotor-wash emitter, has none.
   */
  private updateIdleExhaust(alpha: number): void {
    if (!this.particleSystem) return;
    const exhaust = this.emitterLibrary.byName('vehicle_exhaust');
    if (!exhaust) return;
    const hasWash = this.emitterLibrary.byName('rotor_wash') !== null;
    const st = this.sim.state;
    const n = this.snapshottedCount;
    const nowMs = presentationSimMs(this.sim.tickCount, alpha);
    const interval = VEHICLE_EXHAUST_INTERVAL_MS;
    let maxLifeMs = 0;
    let emitOverMs = 0;
    for (const layer of exhaust.particles) {
      const l = layer.lifetime_ms;
      maxLifeMs = Math.max(maxLifeMs, typeof l === 'number' ? l : l ? l[1] : 0);
      emitOverMs = Math.max(emitOverMs, layer.emit_over_ms ?? 0);
    }
    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 0) continue;
      const type = this.sim.unitTypes[st.typeIdx[i]];
      if (type.isSoft || (hasWash && type.isAir)) continue;
      if (this.vehicleMoving[i] === 1) continue;
      // Pass C2/C4 (P3): a mobility kill stops the engine -- no exhaust.
      if (st.mobilityKilled[i] === 1) continue;
      const [first, last] = exhaustSlotsDue(this.exhaustSlot[i], nowMs, interval, emitOverMs, maxLifeMs);
      if (last < first) continue;
      const drawn = this.vehicleMeshEntities.get(i)?.root.position;
      const anchor = vehicleFxAnchor(
        drawn ? drawn.x : this.curX[i],
        drawn ? drawn.z : this.curY[i],
        fx.toNumber(st.facing[i]),
        VEHICLE_EXHAUST_OFFSET_TILES
      );
      const prio = exhaust.budget_priority ?? 1;
      // A versus seat sees no exhaust from a vehicle hidden from it (N1a final
      // review): the slots are still spent below, so no backlog is banked for
      // when it comes into sight. Never true in single-player.
      const exhaustHidden = this.hiddenFromViewer(i);
      for (let slot = first; slot <= last && !exhaustHidden; slot++) {
        const rand = exhaustRand(i, slot);
        const ageSec = exhaustSlotAgeSec(slot, nowMs, interval);
        for (const layer of exhaust.particles) {
          const fxLayer = fxLayerIndex(exhaust.layer, layer.additive ?? false);
          this.particleSystem.spawn(layer, anchor.x, anchor.y, anchor.dirTurns, VEHICLE_EXHAUST_MAGNITUDE, prio, fxLayer, 0, 0, { rand, ageSec });
        }
      }
      this.exhaustSlot[i] = last;
    }
  }

  /**
   * Pass C2/C4 (P3): a living vehicle that has lost its mobility or its
   * firepower trails a thin, dark wisp from its engine deck, for as long as
   * it lives. Which kind of damage it is lives on the HUD (the card and the
   * chip marks); the world says only "this one is hurt". Dated off the SIM
   * clock exactly like `updateIdleExhaust` (GH-391), so a frozen gate frame
   * repaints the same puffs. Reads `mobilityKilled`/`firepowerKilled` and
   * writes nothing back.
   */
  private updateDamageSmoke(alpha: number): void {
    if (!this.particleSystem) return;
    const smoke = this.emitterLibrary.byName('vehicle_damaged_smoke');
    if (!smoke) return;
    const st = this.sim.state;
    const n = this.snapshottedCount;
    const nowMs = presentationSimMs(this.sim.tickCount, alpha);
    const interval = VEHICLE_DAMAGE_SMOKE_INTERVAL_MS;
    let maxLifeMs = 0;
    let emitOverMs = 0;
    for (const layer of smoke.particles) {
      const l = layer.lifetime_ms;
      maxLifeMs = Math.max(maxLifeMs, typeof l === 'number' ? l : l ? l[1] : 0);
      emitOverMs = Math.max(emitOverMs, layer.emit_over_ms ?? 0);
    }
    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 0) continue;
      const hull = this.vehicleMeshEntities.get(i);
      // GH-31: the drawn band too, so a hull at band 2..1 wisps -- the SAME
      // band its scar shows (`vehicleDrawnBand`); no mesh hull reads clean.
      const band = hull ? vehicleDrawnBand(hull) : VEHICLE_BAND_CLEAN;
      if (!vehicleTrailsDamageSmoke(this.sim.unitTypes[st.typeIdx[i]], st.mobilityKilled[i], st.firepowerKilled[i], band)) continue;
      const [first, last] = exhaustSlotsDue(this.damageSmokeSlot[i], nowMs, interval, emitOverMs, maxLifeMs);
      if (last < first) continue;
      const drawn = hull?.root.position;
      const anchor = vehicleFxAnchor(
        drawn ? drawn.x : this.curX[i],
        drawn ? drawn.z : this.curY[i],
        fx.toNumber(st.facing[i]),
        VEHICLE_DAMAGE_SMOKE_OFFSET_TILES
      );
      const prio = smoke.budget_priority ?? 2;
      // As the exhaust: no smoke from a vehicle hidden from a versus seat,
      // slots still spent (N1a final review). Never true in single-player.
      const smokeHidden = this.hiddenFromViewer(i);
      for (let slot = first; slot <= last && !smokeHidden; slot++) {
        // Salted away from the exhaust's stream: the two never share puffs.
        const rand = exhaustRand(i + 0x20000, slot);
        const ageSec = exhaustSlotAgeSec(slot, nowMs, interval);
        for (const layer of smoke.particles) {
          const fxLayer = fxLayerIndex(smoke.layer, layer.additive ?? false);
          this.particleSystem.spawn(layer, anchor.x, anchor.y, anchor.dirTurns, VEHICLE_DAMAGE_SMOKE_MAGNITUDE, prio, fxLayer, 0, 0, { rand, ageSec });
        }
      }
      this.damageSmokeSlot[i] = last;
    }
  }

  /**
   * Rotor wash, from the DRAWN height above the drawn ground, dated off the
   * SIM clock (GH-391; `units/rotor-wash.ts`). Runs AFTER `particleSystem.step`
   * and BEFORE the instancers read the pool, on purpose: a puff is born with
   * the age sim time says it has, and a step in the same frame would add the
   * frame's own length on top -- a latched, per-process number in the gate's
   * frozen frame.
   */
  private updateRotorWash(alpha: number): void {
    if (!this.particleSystem) return;
    const wash = this.emitterLibrary.byName('rotor_wash');
    if (!wash) return;
    const st = this.sim.state;
    const n = this.snapshottedCount;
    const nowMs = presentationSimMs(this.sim.tickCount, alpha);
    let maxLifeMs = 0;
    for (const layer of wash.particles) {
      const l = layer.lifetime_ms;
      maxLifeMs = Math.max(maxLifeMs, typeof l === 'number' ? l : l ? l[1] : 0);
    }
    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 0) continue;
      const type = this.sim.unitTypes[st.typeIdx[i]];
      if (type.isSoft || !type.isAir) continue;
      const drawn = this.vehicleMeshEntities.get(i)?.root.position;
      const wx = drawn ? drawn.x : this.curX[i];
      const wy = drawn ? drawn.z : this.curY[i];
      const groundY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, wx, wy);
      const height = drawn ? drawn.y - groundY : this.airLiftY(i, 1);
      const strength = rotorWashStrength(height, this.entitySpeed[i]);
      if (strength < ROTOR_WASH_MIN_STRENGTH) {
        // No backlog for a stretch spent too high or too fast to throw dust.
        this.rotorWashSlot[i] = washSlotAt(nowMs);
        continue;
      }
      const [first, last] = washSlotsDue(this.rotorWashSlot[i], nowMs, maxLifeMs);
      const prio = wash.budget_priority ?? 1;
      // As the exhaust: no wash from an aircraft hidden from a versus seat,
      // slots still spent (N1a final review). Never true in single-player.
      const washHidden = this.hiddenFromViewer(i);
      // GH-984 N3: a stronger wash flings its ring wider (the count and size already follow the strength).
      const puffSpeed = rotorWashPuffSpeed(strength);
      for (let slot = first; slot <= last && !washHidden; slot++) {
        const rand = washRand(i, slot);
        const ageSec = washAgeSec(slot, nowMs);
        for (const layer of wash.particles) {
          const fxLayer = fxLayerIndex(wash.layer, layer.additive ?? false);
          this.particleSystem.spawn(layer, wx, wy, 0, strength, prio, fxLayer, 0, 0, { rand, ageSec }, puffSpeed);
        }
      }
      if (last >= first) this.rotorWashSlot[i] = last;
    }
  }

  /**
   * GH-984 N2: fills the disturber array the foliage and trunk shader reads, from the sim's interpolated
   * positions (`lerp(prev, cur, alpha)`, never the drawn hull) and the per-tick wake ring `snapshot()` keeps.
   * A pure function of (tick, alpha), the camera focus and the preset. While the `disturb` layer is hidden
   * (`amp` 0) it does nothing and the shader skips its loop, which is also what the cost run's "off" arm measures.
   */
  private updateDisturbers(alpha: number, reduced: boolean): void {
    const u = this.disturbU;
    u.spring.value = reduced ? 0 : 1;
    const quality = natureQualityOf(this.opts.quality);
    const field = this.disturbField;
    if (u.amp.value === 0 || quality.slots === 0) {
      field.count = 0;
      u.n.value = 0;
      return;
    }
    const f = this.disturbFrame;
    // `footprintHalfExtents`' arithmetic written out (it returns a fresh object): half the ground footprint along the screen's two axes.
    const halfA = this.width / (TILE_W * this.camera.zoom * Math.SQRT2);
    const halfB = this.height / (TILE_H * this.camera.zoom * Math.SQRT2);
    f.count = this.snapshottedCount;
    f.tick = this.sim.tickCount;
    f.alpha = alpha;
    f.focusX = this.camera.x;
    f.focusZ = this.camera.y;
    // The ground footprint's corner is the farthest point on screen; the widest hull's reach beyond it can still touch it.
    f.viewRadius = Math.hypot(halfA, halfB) + 2.5 * DISTURB_REACH + 2;
    f.slots = quality.slots;
    f.wakes = quality.wakes;
    f.foot = quality.foot;
    f.air = this.washLayerOn;
    field.build(this.disturbSource, f);
    u.n.value = field.count;
    u.box.value.set(field.box[0], field.box[1], field.box[2], field.box[3]);
  }

  /**
   * GH-984 N2: the clod bursts `snapshot()` recorded for pivots and launches. An event is spawned by the first
   * frame that PRESENTS its tick (`nowMs >= tick x 50`), already as old as sim time says, with its randomness
   * seeded by (entity, tick): the puffs in a frozen frame are a pure function of sim time, as the rotor wash's
   * are, and a zero-time repaint spawns nothing. An event older than `CLOD_MAX_LIFE_MS` when a frame finally
   * sees it (a jump of ticks with no frame) spawns nothing and is closed. Reduced motion and `fxDetail` 0 spawn
   * none either, but still close the event, so changing the setting back does not replay a stale burst.
   */
  private updateVehicleClods(alpha: number): void {
    const clods = this.emitterLibrary.byName('vehicle_clods');
    if (!this.particleSystem || clods === null) return;
    const n = this.snapshottedCount;
    const nowMs = presentationSimMs(this.sim.tickCount, alpha);
    const allowed = !this.reducedPrefNow && (this.opts.quality ?? QUALITY_PRESETS.high).fxDetail !== 0;
    for (let i = 0; i < n; i++) {
      for (let h = 0; h < CLOD_HISTORY; h++) {
        const slot = i * CLOD_HISTORY + h;
        if (this.clodDone[slot] === 1) continue;
        const tick = this.clodTick[slot];
        const eventMs = presentationSimMs(tick, 1);
        if (nowMs < eventMs) continue;
        this.clodDone[slot] = 1;
        const ageMs = nowMs - eventMs;
        if (!allowed || ageMs > CLOD_MAX_LIFE_MS || this.sim.state.alive[i] === 0 || this.hiddenFromViewer(i)) continue;
        const kind = this.clodKind[slot] as ChurnEvent;
        const facing = this.clodFacing[slot];
        const magnitude = kind === CHURN_EVENT_LAUNCH ? CLOD_LAUNCH_MAGNITUDE : CLOD_PIVOT_MAGNITUDE;
        const dirs = kind === CHURN_EVENT_PIVOT ? CLOD_PIVOT_DIRS : [CLOD_LAUNCH_DIR];
        const prio = clods.budget_priority ?? 2;
        const rand = washRand(i, tick);
        // A burst is born at the hull's EDGE along its own direction of throw (clods draw below the units, so one born
        // under the hull is hidden by it): behind the hull for a launch, out of each flank for a pivot.
        for (const dir of dirs) {
          const rad = (facing + dir) * Math.PI * 2;
          for (const layer of clods.particles) {
            const fxLayer = fxLayerIndex(clods.layer, layer.additive ?? false);
            this.particleSystem.spawn(
              layer,
              this.clodX[slot] + Math.cos(rad) * CLOD_SPAWN_OFFSET_TILES,
              this.clodY[slot] + Math.sin(rad) * CLOD_SPAWN_OFFSET_TILES,
              (((facing + dir) % 1) + 1) % 1,
              magnitude,
              prio,
              fxLayer,
              0,
              0,
              { rand, ageSec: ageMs / 1000 }
            );
          }
        }
      }
    }
  }

  /**
   * Task B3.13/B3.14: ages and draws every live particle and tracer, every
   * frame, unconditionally -- mirrors `PixiRenderer.frame()`'s own `if
   * (this.particles) this.particles.step(dtSeconds)` (`renderer.ts:1902`)
   * plus its end-of-frame tracer step+draw (`renderer.ts:2597-2613`). Pixi's
   * `puffs` fallback path is NOT missing here -- Task B3.14's `spawnFlatFx`
   * (called from `onEvents`, above) routes the equivalent flat-colour
   * effects through this SAME `particleSystem`, so `updateFx` ages and draws
   * them exactly like any authored emitter's particles, with no separate
   * step of its own.
   *
   * `particleSystem` is `null` until `useEmitters` runs -- both
   * `ParticleInstancer.update` calls already handle that truthfully (see
   * their own doc comment), so there is nothing to guard here. `tracers`
   * needs no such guard: `stepTracers` (`units/tracers.ts`) is total over an
   * empty array.
   *
   * Called after `updateUnits`, but the ORDER between the two calls does not
   * matter for what ends up on screen -- NOT because three.js sorts by true
   * proximity (an earlier version of this comment claimed that; it does not:
   * every mesh here sits at its own untransformed origin, so three.js's
   * transparent-list sort ties on `z` for all of them and falls through to
   * `renderOrder` then insertion `id`). It does not matter because
   * `units/fx.ts`'s three FX meshes (Task B3.14 split the former two-mesh
   * pair into three -- see its own top comment, "The `above_units` split")
   * are each given an explicit `renderOrder` strictly above every unit
   * mesh -- hull AND turret alike, per the band table in `units/
   * render-order.ts` -- a declared choice ("FX draws after every unit"), not
   * a rediscovery of depth. `units/fx.ts`'s own top comment has the full
   * account, including the fix this replaced: without that explicit
   * `renderOrder`, FX-vs-unit draw order was an ACCIDENT of which class's
   * constructor three.js happened to run first, not a design. Occlusion
   * against terrain/buildings, for the below-tier particle mesh and for
   * tracers, is unaffected by any of this -- that still comes from real
   * `depthTest` against opaque, depth-writing geometry, independent of
   * `renderOrder` or of FX's own `depthWrite` (`false` for every FX
   * material, unlike units' `true`). The above-tier particle mesh
   * deliberately skips `depthTest` altogether -- see `units/fx.ts` for the
   * full reasoning on both counts.
   */
  private updateFx(dtMs: number, alpha?: number): void {
    const dtSeconds = this.frameDtSeconds(dtMs);
    // Sim-dated particles (rotor wash, idle exhaust) age by the sim time this
    // frame presents beyond the last frame's (`frameSimDtSeconds`, set at the
    // top of `frame()`) -- zero on a repaint, the whole jump when the gate
    // steps ticks without frames. A direct call with no `alpha` keeps frame time.
    const simDtSeconds = alpha !== undefined && this.frameSimDtSeconds !== null ? this.frameSimDtSeconds : dtSeconds;
    this.particleSystem?.step(dtSeconds, simDtSeconds);
    if (alpha !== undefined) {
      this.updateRotorWash(alpha);
      this.updateVehicleClods(alpha);
      this.updateIdleExhaust(alpha);
      this.updateDamageSmoke(alpha);
      this.updateWreckSmoulder(alpha);
      this.updateGunOutFx(alpha);
    }
    const elevation = this.retained.elevation;
    this.particleInstancerBelow.update(this.particleSystem, elevation, this.sim.width, this.sim.height);
    this.particleInstancerAbove.update(this.particleSystem, elevation, this.sim.width, this.sim.height);
    this.particleInstancerBelowAdditive.update(this.particleSystem, elevation, this.sim.width, this.sim.height);
    this.particleInstancerAboveAdditive.update(this.particleSystem, elevation, this.sim.width, this.sim.height);
    // Ages every active modelled flash and rewrites its own three
    // InstancedMesh zones -- presentation-only timing, the same footing
    // every other FX ageing call in this method already stands on.
    this.muzzleFlashes.step(dtMs);
    // Identical presentation-only ageing, for the explosion-burst mesh.
    this.explosionBursts.step(dtMs);
    this.collapseFlashBursts.step(dtMs);
    // The flipbook ages on the same frame clock (hit-stop freezes `dtMs`), and
    // shades its billows toward the sun as the camera sees it: the sun's
    // direction on the camera's right/up axes. A few multiplies a frame.
    this.flipbook.step(dtMs);
    // GH-1227: the soft-particle snapshot is taken only while one of its consumers draws (legacy: the smoke pass or the band-2
    // dust tier; node: the smoke pass).
    this.softDepth?.sync(this.softDepthConsumers);
    // GH-1197 P2: debris flies on the same frame clock (hit-stop freezes it mid-air) and fades on the sim clock.
    this.debris?.step(dtMs, presentationSimMs(this.sim.tickCount, alpha ?? 0));
    {
      const m = this.viewCamera.matrixWorld.elements;
      this.flipbookRight.set(m[0], m[1], m[2]).normalize();
      this.flipbookUp.set(m[4], m[5], m[6]).normalize();
      const d = this.resolvedLights.direction;
      this.flipbookSun.set(this.flipbookRight.dot(d), this.flipbookUp.dot(d));
      if (this.flipbookSun.lengthSq() > 1e-6) this.flipbookSun.normalize();
      const radiance = hazeRadiance(
        this.resolvedLights.sunIntensity,
        this.resolvedLights.direction.y,
        this.resolvedLights.hemiIntensity
      );
      this.flipbook.setLighting(radiance, this.flipbookSun);
      // GH-705 smoke uplift: the smoke screen is lit by the same light.
      this.smokeMesh.setLook(this.flipbook.smokeAtlas, radiance, this.flipbookSun);
    }
    // Identical presentation-only ageing, for the smoke-plume mesh.
    this.smokePlumes.step(dtMs);
    // Identical presentation-only ageing, for the collapse shroud.
    this.collapseShrouds.step(dtMs);
    this.tracers = stepTracers(this.tracers, dtSeconds);
    this.tracerBatch.update(this.tracers, this.opts.tracerColors, elevation, this.sim.width, this.sim.height, this.viewer);
    // GH-145: the same real-frame-seconds ageing, for indirect rounds. Sim
    // ticks never reach this -- an arc is presentation, and a presentation
    // clock is the frame clock (invariant 1's other half).
    // GH-149: a round that ends its flight this frame detonates where it
    // lands. Read BEFORE the step, since `stepShells` drops exactly these.
    // Presentation only in both directions: the sim never learns that a
    // shell was drawn, and this reads nothing from it that `onFire` did not
    // already capture at launch.
    for (const s of this.shells) {
      // A cluster carrier (GH-709) lands as nothing: `openClusterShell`
      // retires it at the sim's burst, and one that outlives its own flight
      // (the sim bursts a tick late) simply ends without a bomb's crater.
      if (shellHasLanded(s, dtSeconds) && s.cluster !== true) this.spawnShellImpactFx(s);
    }
    this.shells = stepShells(this.shells, dtSeconds);
    // GH-85: an arcing ROCKET lays smoke along its real arc, on this same
    // frame clock; a mortar bomb lays none. Before `missileFx.step` below,
    // which ages and draws the shared pool.
    this.missileFx.layShellTrails(this.shells, elevation, this.sim.width, this.sim.height);
    this.shellBatch.update(this.shells, this.opts.shellColors, elevation, this.sim.width, this.sim.height, this.viewer);
    // The direct-fire half, identical in shape and different in exactly the
    // three ways the `bolts` field documents -- here, the colour pair.
    // GH-85: a round carrying an `impact` outcome throws it on the frame it
    // lands, the same read-before-step rule as the arcing rounds above.
    for (const s of this.bolts) {
      if (!shellHasLanded(s, dtSeconds)) continue;
      if (s.strike !== undefined) this.spawnArmourStrikeFx(s.tx, s.ty, strikeHeadingTurns(s), s.strike.penetrated, s.strike.magnitude);
      // GH-1930: a tank round's breach or ground blast, waiting for the round (the lead, 1 Dec: "tie to arrival").
      s.onLand?.();
    }
    this.bolts = stepShells(this.bolts, dtSeconds);
    // GH-941: a hostile direct round (bolt, rifle, mg) is the hostile TEAM colour (red, and the player's
    // colour-vision variant of it), not the pair's `vfx.ember`.
    this.boltBatch.update(this.bolts, this.opts.tracerColors, elevation, this.sim.width, this.sim.height, this.viewer, this.opts.teamColors[HOSTILE_COLOR_SLOT]);
    // GH-250: missiles on the same frame clock; a landing throws the HEAT
    // impact on this frame, the shellHasLanded rule (spec D7).
    // `landings` is MissileFx's own buffer, valid until the next step: it is
    // consumed here, in full, before anything can step again.
    // `tickCount` holds a finished flight until the sim has resolved it, so
    // an `aps` on that tick intercepts it rather than racing a landing.
    const landings = this.missileFx.step(
      dtSeconds,
      this.missileTrack,
      elevation,
      this.sim.width,
      this.sim.height,
      this.sim.tickCount
    );
    for (const l of landings) {
      this.spawnMissileImpactFx(l);
      // GH-1957: a building's hole and burst, waiting for the missile (GH-1930's "tie to arrival").
      l.onLand?.();
    }
  }

  /**
   * Polish VR-22: the brief bright burst a collapse throws through its own
   * dust shroud (`data/vfx/collapse_flash.json`). On the mesh path it is the
   * pooled burst at `COLLAPSE_FLASH_RENDER_ORDER`, above the shroud, living
   * for the layer's own longest `lifetime_ms`; without the mesh (`&nomesh`)
   * the authored particle layer stands in, exactly as `spawnCollapseFx`'s
   * `mesh_burst` fallback does.
   */
  private spawnCollapseFlash(x: number, y: number, z: number, power: number, yawTurns: number): void {
    const em = this.emitterLibrary.byName(COLLAPSE_FLASH_EMITTER_ID);
    if (!em || power <= 0) return;
    for (const layer of em.particles) {
      if (layer.mesh_burst && this.collapseFlashBursts.ready) {
        const life = layer.lifetime_ms;
        this.collapseFlashBursts.spawn(x, y, z, yawTurns, power, typeof life === 'number' ? life : life[1]);
        continue;
      }
      if (!this.particleSystem) continue;
      const prio = em.budget_priority ?? 8;
      this.particleSystem.spawn(layer, x, z, 0.25, power, prio, fxLayerIndex(em.layer, layer.additive ?? false));
    }
  }

  /**
   * GH-149: the explosion an arcing round throws where it lands.
   *
   * Routed through `spawnCollapseFx`, not a new mechanism -- `shell_impact`
   * (`data/vfx/shell_impact.json`) is an ordinary authored emitter whose hot
   * layer carries `mesh_burst`, so it gets the same pooled fireball mesh a
   * building collapse does and the same authored-particle fallback when that
   * mesh has not loaded. Since Defilade T4 its `flipbook` recipe supersedes
   * that fireball, its column and its smoke discs once the atlases are in
   * (`spawnCollapseFx`, D6); the shards, light, shake, freeze and decals
   * stay. The only thing this adds over calling it directly is the size and
   * the yaw: `SHELL_PROFILES[kind].impactPower` (a mortar bomb is a third
   * of a collapsing house, a Grad rocket nearer a half), and a per-impact
   * `tileHash` so twenty rounds on the same grid square do not all show the
   * identical silhouette angle -- the same presentation hash the
   * `structureDestroyed` case already uses for its own.
   *
   * This is deliberately NOT tied to the sim's own `impact`/`nearMiss`
   * event. Those fire when the ROUND resolves, which is a different clock
   * (sim ticks) from the one the arc flies on (real frame seconds), and
   * pairing them would make the fireball appear at a moment unrelated to
   * where the bomb visibly is. The sim's own small `flashColor`/
   * `nearMissColor` puff still happens, unchanged, and reads as the hit on
   * top of the burst rather than instead of it.
   */
  private spawnShellImpactFx(s: ShellModel): void {
    this.spawnShellLandingAt(s.kind, s.tx, s.ty, s.munition, travelBearing(s.sx, s.sy, s.tx, s.ty), firePointSalt(s.sx, s.sy));
  }

  /**
   * GH-709 (E3): a cluster round opens. Called once per round, when its last
   * `submunition` event arrives, with the centroid of the bomblets.
   *
   * THE CLOCK. The airburst is thrown on the SIM clock, at the tick the sim
   * resolves the round, and not off `shellHasLanded` on the frame clock like
   * a mortar bomb's fireball. Both are defensible; the sim clock is the
   * honest one here for three reasons. The bomblets, their flashes and their
   * craters are on it already, so the carrier opening and what falls out of it
   * cannot disagree. The shell is drawn at the speed the sim flies it
   * (`SHELL_PROFILES.mortar` is 4 tiles/s, `PROJ_SPEED`'s mortar entry), so the
   * two land within a tick or two of each other. And the centre is only known
   * from those events: the shell's own aim point is the target's position at
   * FIRE time, which a moving target has left. In lock-step the drawn carrier
   * ends a few frames before the burst and lands as nothing; when the frame
   * clock lags the sim it is still in the air, and is retired here so it ends
   * where it opens -- only a carrier nearly down, never a younger round from the
   * same gun (`clusterCarrierToRetire`).
   *
   * The charge is in the air (`CLUSTER_BURST_LIFT_PX`), a modest power, light
   * only -- no shake and no hit-stop, which a barrage of these would stack.
   */
  private openClusterShell(shooter: number, x: number, y: number): void {
    // Retire this shooter's carrier that is nearly down, never a younger one.
    const best = clusterCarrierToRetire(this.shells, shooter);
    if (best >= 0) this.shells.splice(best, 1);
    const lift = CLUSTER_BURST_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL;
    this.spawnCollapseFx(CLUSTER_AIRBURST_EMITTER_ID, x, y, CLUSTER_BURST_POWER, tileHash(Math.floor(x), Math.floor(y)), lift);
    const em = this.emitterLibrary.byName(CLUSTER_AIRBURST_EMITTER_ID);
    const light = blastLightSpec(em, CLUSTER_BURST_POWER);
    if (light) {
      const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, x, y) + lift;
      this.flashLights.spawn(x, y, worldY, light, this.overlayColor(light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK));
    }
  }

  /** A shell of `kind` landing at (tx, ty): the body `spawnShellImpactFx` always
   *  had, lifted out so a barrage round (F-Q8) lands through the same code. */
  private spawnShellLandingAt(
    kind: ShellKind,
    tx: number,
    ty: number,
    munition?: Munition,
    bearingRad: number | null = null,
    salt = 0
  ): void {
    const power = SHELL_PROFILES[kind].impactPower;
    // GH-1197: the two-part ring of a round with a reach, whatever its look.
    if (power > 0) this.spawnReachFx(munition, tx, ty);
    // GH-1197 Phase 1: a class that draws its own row (heavy artillery: the 155 and the Grad) lands as that
    // row, sized by the round's splash; every other round lands exactly as before.
    if (munition !== undefined && power > 0 && drawsClassBlast(munition)) {
      this.spawnClassBlast(munition, kind, tx, ty, bearingRad, salt);
      return;
    }
    // The one gate on this whole method, unchanged: `impactPower` is 0 for
    // `bolt`, so direct fire never detonates on landing (a missile is
    // `MissileFx`'s since GH-250 and lands through `spawnMissileImpactFx`). A
    // `bolt` cannot even reach here today (`shellHasLanded` runs over
    // `this.shells`, the indirect list) -- this is what keeps that true if
    // the two lists are ever merged.
    if (power <= 0) return;
    const yawTurns = tileHash(Math.floor(tx), Math.floor(ty));
    const jetsCls = munition?.cls ?? SHELL_KIND_CRATER_CLASS[kind];
    this.spawnCollapseFx(SHELL_IMPACT_EMITTER_ID, tx, ty, power, yawTurns, 0, munitionRow(jetsCls).jets !== undefined, jetsCls);
    // R-Q/G0 #14: the mortar/Grad half of the blast, at the ROUND's own
    // power (0.3 mortar, 0.45 rocket) rather than a kill's. Same four calls
    // as the vehicle-kill branch and the same silent no-ops when the emitter
    // declares nothing -- `shell_impact.json` declares all three blocks one
    // notch below `catastrophic_kill.json`'s, because a bomb crater is not a
    // burning hull.
    //
    // Deliberately NO shroud: there is no mesh swap to hide at an impact,
    // and a building-sized dust cloud with nothing under it is decoration
    // this package was not asked for.
    //
    // This runs whether or not `spawnCollapseFx` found anything to spawn:
    // that method short-circuits on a renderer with no `ParticleSystem` yet,
    // which is a fact about the particle pool and not about whether the
    // ground was scorched.
    const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, tx, ty);
    const em = this.emitterLibrary.byName(SHELL_IMPACT_EMITTER_ID);
    const light = blastLightSpec(em, power);
    if (light) {
      this.flashLights.spawn(tx, ty, worldY, light, this.overlayColor(light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK));
    }
    this.shakeState = pushShake(this.shakeState, blastShake(em, power), tx, ty);
    this.hitStop = requestHitStop(this.hitStop, blastHitStopMs(em, power));
    // The crater first, then the scorch over it: both persistent. GH-1892: the crater is the round's
    // CLASS's (`munitions.json`), shaped by its own arrival; the scorch stays at the round's power.
    this.stampCrater({
      cls: munition?.cls ?? SHELL_KIND_CRATER_CLASS[kind], x: tx, y: ty, bearingRad,
      elevationDeg: shellArrivalDeg(kind), salt,
    });
    this.stampGroundDecal(this.persistentStamp('scorch', tx, ty, scorchRadiusTiles(power)));
  }

  /**
   * GH-1197 Phase 1: a round whose class draws its own row (`blast_from: 'class'`
   * in `data/vfx/munitions.json`: `heavy_artillery`, the Te'o 155 and the Grad),
   * sized by its own splash `S`. The flipbook recipe is built from the row
   * (`classBlastRecipe`: a fireball of `f x S` at 200 ms, lobes, thrown dirt, the
   * dust column and the dust skirt out to the outer wave), beside the shell
   * emitter's shards, which no recipe supersedes. The light, shake and hit-stop
   * are the row's own (the ladder holds them under a kill, `fx-ladder.test.ts`),
   * and the crater and scorch are `c x S` and `s x S`. Until the flipbook's
   * atlases are in, the shell emitter's own look stands in, so a landing never
   * draws nothing. The ring is the caller's.
   */
  /**
   * GH-1197: what a landing with a reach throws beside its own look -- the two-part ring (P1), and the
   * 3D debris from its class row (P2): clods and chunks by `(S / ref)^2`, thrown `throw x S / ref`, in the
   * colours of the ground they land on (`debris-tone.ts`). The ring is a one-shot burst and is skipped
   * during a catch-up (`setQuiet`); the debris is world state for 90 s, so a catch-up places it at rest.
   * No munition, nothing.
   */
  private spawnReachFx(m: Munition | null | undefined, x: number, y: number, debris = true): void {
    if (m === null || m === undefined) return;
    if (!this.quiet) this.blastRings.spawn(x, y, ringSpecFor(m));
    if (debris && this.debris !== null && m.splash > 0) this.spawnDebris(m, x, y);
  }

  /**
   * GH-1197 P3: a `structureHit` that resolves an explosive direct-fire round (`pendingStructShots`). True when it
   * did, so the caller draws no centroid puff for it. The burst itself is thrown only out of a catch-up, where the
   * versus seat can see the building (`hostileEffectVisible`, a hostile hit in fog draws nothing), and at most once
   * per `HIT_BURST_MIN_TICKS` a building.
   */
  private takeStructShot(by: number, structure: number, tick: number): boolean {
    const list = this.pendingStructShots;
    for (let i = list.length - 1; i >= 0; i--) if (list[i].resolveTick < tick - 40) list.splice(i, 1);
    // An indirect round's flight is the renderer's estimate of the sim's: three ticks of slack. GH-1957: a missile's hit
    // is matched on any tick from its fire on, the oldest first (the sim resolves a shooter's rounds in order): the sim
    // flies it from the shooter's WINDOW when garrisoned (`eyePoint`), which the renderer does not know, and a window
    // that opened late dropped every hit to the centroid puff, with no hole.
    const k = list.findIndex((p) => p.shooter === by && p.structure === structure &&
      (p.missileFireTick !== undefined ? tick >= p.missileFireTick : tick >= p.resolveTick - (p.indirect ? 3 : 1)));
    if (k < 0) return false;
    const shot = list[k];
    list.splice(k, 1);
    // GH-1197 P4: the hole is world state, like the scars: cut whatever the fog, the catch-up or the burst limit. Wall
    // or roof is the class row's `hole.axis` (munitions.json): a direct round's classes punch walls, an indirect one's
    // roofs, as data.
    const cut = (): void => {
      const at = this.structHitPoint(structure, by, tick);
      this.cutClassHole(structure, shot.munition, tick, { x: at.face.x, y: at.hitY, z: at.face.y, nx: at.face.nx, nz: at.face.ny });
    };
    // An indirect hit adds nothing else at the building (P3 ruling Q2): the caller draws today's puff.
    if (shot.indirect === true) {
      cut();
      return false;
    }
    const land = (): void => {
      cut();
      if (this.quiet) return;
      if (!hostileEffectVisible(this.versus, this.structureIsOwn(structure), this.footprintInSight(structure))) return;
      if (tick - (this.structHitBurstTick.get(structure) ?? -1e9) < HIT_BURST_MIN_TICKS) return;
      this.structHitBurstTick.set(structure, tick);
      this.spawnBuildingHitFx(structure, by, shot.munition, tick);
    };
    // GH-1930 (the lead, 1 Dec: "tie to arrival"): a direct round's hole, dust and bricks wait for the bolt to reach the
    // wall, on the frame clock (`shellHasLanded`). With no bolt in flight (a catch-up, a round never drawn) they come now,
    // as before: the hole is world state and is always cut.
    // A catch-up (`quiet`) draws no burst and steps no flight it can wait on: the hole is cut now, as before.
    const bolt = this.quiet ? -1 : claimLandingBolt(this.bolts, by, structure);
    // GH-1957: a missile-kind round (Hellfire, RPG, a tank's HE) rides its drawn missile the same way.
    const missile = this.quiet || bolt >= 0 ? null : this.missileFx.claimLanding(by, structure);
    if (bolt >= 0) this.bolts[bolt].onLand = land;
    else if (missile !== null) missile.onLand = land;
    else land();
    return true;
  }

  /** GH-1957: how far the sim flies a round from `shooter` at `structure`: to the footprint tile centre nearest the
   *  shooter (`fireAtStructure`'s aim, `nearestStructTile`), here the nearest within the footprint's box, so never
   *  farther than the sim's. The shooter at its sim position, which is where the sim counts from. */
  private structAimDistance(structure: number, shooter: number): number {
    const st = this.sim.structures;
    const sx = fx.toNumber(this.sim.state.posX[shooter]);
    const sy = fx.toNumber(this.sim.state.posY[shooter]);
    const ax = Math.min(Math.max(sx, st.minX[structure] + 0.5), st.maxX[structure] + 0.5);
    const ay = Math.min(Math.max(sy, st.minY[structure] + 0.5), st.maxY[structure] + 0.5);
    return Math.hypot(ax - sx, ay - sy);
  }

  /** GH-1197 P3/P4: where a round from `shooter` hits `structure` -- the face toward the shooter, 0.3-0.8 up the wall
   *  (hashed on the tick) -- and the standoff point just outside it. */
  private structHitPoint(structure: number, shooter: number, tick: number) {
    const st = this.sim.structures;
    const sx = shooter >= 0 && shooter < this.curX.length ? this.curX[shooter] : fx.toNumber(st.cx[structure]) + 1;
    const sy = shooter >= 0 && shooter < this.curY.length ? this.curY[shooter] : fx.toNumber(st.cy[structure]);
    return this.facePointToward(structure, sx, sy, tick);
  }

  /** GH-1197 P4: `structHitPoint` from a point rather than a shooter (a strike's detonation). */
  private facePointToward(structure: number, sx: number, sy: number, tick: number) {
    const st = this.sim.structures;
    const face = hitFace(st.minX[structure], st.minY[structure], st.maxX[structure], st.maxY[structure], sx, sy);
    const px = face.x + face.nx * HIT_STANDOFF_TILES;
    const py = face.y + face.ny * HIT_STANDOFF_TILES;
    const type = this.sim.structureTypes[st.typeIdx[structure]];
    // GH-1947: the DRAWN height (the template's bounds times its fit). The template's own bounds put a fitted house's hits
    // over its roof, where the wall raycast found nothing and the breach was cut in the air.
    const height = this.drawnBuildingSize(structure)?.y ?? type.heightPx * WORLD_Y_PER_LIFT_PIXEL;
    const frac = HIT_HEIGHT_FRACTION[0] + (HIT_HEIGHT_FRACTION[1] - HIT_HEIGHT_FRACTION[0]) * tileHash(tick, structure);
    const groundY = this.ringHeightAt(px, py);
    return { face, px, py, groundY, hitY: groundY + height * frac, type };
  }

  /** GH-1197 P4: a building's clone-drawn root, or null (per-tile walls, instanced or not, take no holes: P4b). */
  private holeRoot(s: number): THREE.Object3D | null {
    if (this.sim.structures.alive[s] !== 1) return null;
    if (this.sim.structureTypes[this.sim.structures.typeIdx[s]].perTile) return null;
    // GH-2030: an instanced building takes its hole as a clone, and keeps the clone for good (a hole is world state).
    return this.promoteToClone(s) ?? null;
  }

  /** The first point of `root`'s meshes along a ray, or null: `units/building-geometry-read.ts`. */
  private surfaceAlong(root: THREE.Object3D, origin: THREE.Vector3, dir: THREE.Vector3, far: number): THREE.Vector3 | null {
    return surfaceAlongRoot(root, origin, dir, far);
  }

  /**
   * GH-1197 P4: the hole a munition's class cuts, by its row's `hole.axis` (munitions.json, the section 3a table): a
   * `roof` class punches the roof (at a hashed point, or the point nearest `roofAt`), a `wall` class the face given by
   * `wall`. A class with no `hole` cuts nothing. Every caller hands both, so the data decides, never the call site.
   */
  private cutClassHole(
    s: number, m: Munition, tick: number,
    wall: { x: number; y: number; z: number; nx: number; nz: number },
    roofAt?: { x: number; y: number }
  ): void {
    const hole = munitionRow(m.cls).hole;
    if (hole === undefined) return;
    if (hole.axis === 'roof') this.cutRoofHole(s, m, tick, roofAt);
    else this.cutWallHole(s, m, wall.x, wall.y, wall.z, wall.nx, wall.nz, tick);
  }

  /** GH-1197 P4, GH-1947: a WALL breach of the munition's class (its row's shape and half-extents) at (x, y, z) on the face whose
   *  outward normal is (nx, nz), moved onto the wall the mesh actually draws there. A class with no hole cuts nothing. */
  private cutWallHole(s: number, m: Munition, x: number, y: number, z: number, nx: number, nz: number, tick: number): void {
    const root = this.holeRoot(s);
    const row = munitionRow(m.cls).hole;
    if (root === null || row === undefined) return;
    const origin = new THREE.Vector3(x + nx * 2, y, z + nz * 2);
    const hit = this.surfaceAlong(root, origin, new THREE.Vector3(-nx, 0, -nz).normalize(), 4);
    // GH-1947 (RL Old Mac's tank crop, c ON the footprint face): a ray that misses the wall (through a window or a door, or past
    // a set-back storey) puts the hole on the DRAWN mesh's face on that side, and under its top, never on the footprint edge.
    let c: [number, number, number];
    if (hit) c = [hit.x, hit.y, hit.z];
    else {
      // The height under the drawn top, then the wall found there or a little lower (past a window or a door); the box face
      // on that side only when no ray finds it (the box can be an eave's, not the wall's).
      const box = new THREE.Box3().setFromObject(root);
      const yMax = Math.max(box.min.y, box.max.y - row.half_height_tiles - HOLE_SNAP_HEAD_TILES);
      const yc = Math.min(Math.max(y, box.min.y + row.half_height_tiles), yMax);
      c = [nx > 0 ? box.max.x : nx < 0 ? box.min.x : x, yc, nz > 0 ? box.max.z : nz < 0 ? box.min.z : z];
      for (let k = 0; k < HOLE_SNAP_TRIES; k++) {
        const yy = yc - k * HOLE_SNAP_STEP_TILES;
        if (yy < box.min.y) break;
        const found = this.surfaceAlong(root, new THREE.Vector3(x + nx * 2, yy, z + nz * 2), new THREE.Vector3(-nx, 0, -nz).normalize(), 4);
        if (found) {
          c = [nx !== 0 ? found.x : x, yc, nz !== 0 ? found.z : z];
          break;
        }
      }
    }
    const len = Math.hypot(nx, nz) || 1;
    this.cutBuildingHole(s, root, c, [nx / len, 0, nz / len], holeSpecOf(row), tick);
  }

  /** GH-1197 P4, GH-1947: a ROOF breach of the munition's class at a hashed point of the roof, inset so the opening stays off
   *  the walls (or, with `at`, the roof point nearest it), on the roof surface the mesh draws there. */
  private cutRoofHole(s: number, m: Munition, tick: number, at?: { x: number; y: number }): void {
    const root = this.holeRoot(s);
    const row = munitionRow(m.cls).hole;
    if (root === null || row === undefined) return;
    const spec = holeSpecOf(row);
    const st = this.sim.structures;
    const inset = holeExtent(spec) + 0.15;
    const lane = (lo: number, hi: number, u: number): number => (hi - lo > 2 * inset ? lo + inset + (hi - lo - 2 * inset) * u : (lo + hi) / 2);
    const clampIn = (lo: number, hi: number, v: number): number => (hi - lo > 2 * inset ? Math.min(Math.max(v, lo + inset), hi - inset) : (lo + hi) / 2);
    const x0 = st.minX[s];
    const x1 = st.maxX[s] + 1;
    const z0 = st.minY[s];
    const z1 = st.maxY[s] + 1;
    const x = at ? clampIn(x0, x1, at.x) : lane(x0, x1, tileHash(tick, s * 2 + 1));
    const z = at ? clampIn(z0, z1, at.y) : lane(z0, z1, tileHash(s * 2 + 1, tick));
    const top = new THREE.Box3().setFromObject(root).max.y;
    const hit = this.surfaceAlong(root, new THREE.Vector3(x, top + 2, z), new THREE.Vector3(0, -1, 0), top + 4);
    this.cutBuildingHole(s, root, [x, hit ? hit.y : top, z], [0, 1, 0], spec, tick);
  }

  /** GH-1197 P4 (ruling Q1 d): a strike or a barrage round holes every building inside its splash -- its class is a roof
   *  class, so at the roof point nearest the detonation. World state, so a catch-up cuts them too. */
  private cutSupportHoles(m: Munition | null, x: number, y: number, tick: number): void {
    if (m === null || !(m.splash > 0)) return;
    const st = this.sim.structures;
    for (let s = 0; s < this.sim.structureCount; s++) {
      if (st.alive[s] !== 1) continue;
      const dx = Math.max(st.minX[s] - x, 0, x - (st.maxX[s] + 1));
      const dy = Math.max(st.minY[s] - y, 0, y - (st.maxY[s] + 1));
      if (dx * dx + dy * dy > m.splash * m.splash) continue;
      const at = this.facePointToward(s, x, y, tick);
      this.cutClassHole(s, m, tick, { x: at.face.x, y: at.hitY, z: at.face.y, nx: at.face.nx, nz: at.face.ny }, { x, y });
    }
  }

  /** GH-1197 P4 (ruling Q1 c), GH-1947: a demolition charge against a wall cuts a door-height cut of its class's half-height there. */
  private cutChargeHole(structure: number, thrower: number, px: number, py: number, tick: number): void {
    if (thrower < 0 || thrower >= this.sim.state.typeIdx.length) return;
    const m = typeMunition(this.sim.unitTypes[this.sim.state.typeIdx[thrower]].weapons, WEAPON_CLASS.demolition);
    const row = m === null ? undefined : munitionRow(m.cls).hole;
    if (m === null || row === undefined) return;
    const st = this.sim.structures;
    const face = hitFace(st.minX[structure], st.minY[structure], st.maxX[structure], st.maxY[structure], this.curX[thrower], this.curY[thrower]);
    // Door height: the opening's foot on the ground.
    this.cutClassHole(structure, m, tick, { x: px, y: this.ringHeightAt(px, py) + row.half_height_tiles, z: py, nx: face.nx, nz: face.ny });
  }

  /** GH-1197 P4: adds a hole to building `s` (minting its holed materials on the first) and puts them on its meshes. */
  private cutBuildingHole(
    s: number, root: THREE.Object3D, c: [number, number, number], axis: [number, number, number], spec: HoleSpec, tick: number
  ): void {
    let entry = this.buildingHoles.get(s);
    if (entry === undefined) {
      const type = this.sim.structureTypes[this.sim.structures.typeIdx[s]];
      entry = { holes: [], mats: new BuildingHoleMaterials(this.holeColorsFor(type.color)) };
      this.buildingHoles.set(s, entry);
    }
    // Seeded from the hit's own data (the building, the tick, the count so far and where it landed), so no two breaches match.
    const at = Math.round(c[0] * 37 + c[1] * 101 + c[2] * 53);
    const seed = Math.floor(tileHash(s, tick + entry.holes.length * 7919 + at) * HOLE_SEED_LIMIT);
    entry.holes = addHole(entry.holes, { c, axis, seed, spec });
    entry.mats.setHoles(entry.holes);
    this.applyBuildingHoles(s, root);
  }

  /** Puts building `s`'s holed clones of its CURRENT band materials on every mesh, and its depth material (under its cut, if any). */
  private applyBuildingHoles(s: number, root: THREE.Object3D): void {
    if (!this.buildingHoles.has(s)) return;
    this.applyBuildingSkin(s, root);
  }

  /** A holed building's edge and interior colours, from its type's palette key: the lip one ramp key darker, the
   *  halo `gunmetal.3`, the cracks `shadow.1`, the interior the ramp's darkest key 0.6 toward `gunmetal.2`. */
  private holeColorsFor(colorKey: string): HoleColors {
    // GH-1947 (RL Old Mac's final crop, S76): the room seen through a hole is DARK: shadow.1 (the house's floors seen through a
    // roof hole are back faces, drawn in this colour, and lit by the sun the hole lets in).
    const interior = ringColorLinear(paletteHex(rampStep(colorKey, 99))).lerp(ringColorLinear(paletteHex('shadow.1')), HOLE_INTERIOR_TOWARD_CHAR);
    return {
      lip: ringColorLinear(paletteHex(rampStep(colorKey, 1))),
      // GH-1947 (RL Old Mac's review against S74): the spall crater and the rubble are fresh stone, one step LIGHTER.
      scar: ringColorLinear(paletteHex(rampStep(colorKey, -1))),
      // GH-1971 (S81): a bar is rust, lit from above; its core is the crack's near-black.
      rebar: ringColorLinear(paletteHex('terracotta.1')),
      halo: ringColorLinear(paletteHex('gunmetal.3')),
      crack: ringColorLinear(paletteHex('shadow.1')),
      interior,
    };
  }

  /** Releases building `s`'s holes (it died, or its clone left). */
  private dropBuildingHoles(s: number): void {
    const entry = this.buildingHoles.get(s);
    if (entry === undefined) return;
    entry.mats.dispose();
    this.buildingHoles.delete(s);
  }

  /**
   * GH-1197 P3: the hit face of `structure` struck by a round from `shooter`: the class's debris (clods and chunks,
   * all masonry here) thrown along the face normal +-35 degrees back toward the shooter, from a point 0.3-0.8 up
   * the wall, in the building's own ramp with a quarter charred; and the masonry dust (`building_hit_dust`) at the
   * face. Never at the centroid. Returns the pieces placed.
   */
  private spawnBuildingHitFx(structure: number, shooter: number, m: Munition, tick: number): number {
    const { face, px, py, groundY, hitY, type } = this.structHitPoint(structure, shooter, tick);
    const dirRad = Math.atan2(face.ny, face.nx);
    // The dust, at the face, drifting out along its normal.
    const em = this.emitterLibrary.byName(BUILDING_HIT_DUST_EMITTER_ID);
    const recipe = this.flipbookRecipeOf(em);
    if (recipe) this.flipbook.spawnRecipe(recipe, px, hitY, py, 0, dirRad, groundY);
    else if (em && this.particleSystem) {
      const prio = em.budget_priority ?? 6;
      for (const layer of em.particles) {
        this.particleSystem.spawn(layer, px, py, dirRad / (Math.PI * 2), 1, prio, fxLayerIndex(em.layer, layer.additive ?? false));
      }
    }
    const pool = this.debris;
    if (pool === null) return 0;
    const row = munitionRow(m.cls);
    const t = debrisThrowFor(row.debris, m.splash, row.reference_splash_tiles);
    const n = t.clods + t.chunks;
    const keys = masonryKeysFor(type.color);
    const plans: DebrisPlan[] = [];
    const colors: THREE.Color[] = [];
    // A per-hit salt, so two hits on one face do not throw the identical spray; still a function of sim data.
    const salt = (tick % 4096) * 64;
    // GH-1930: a class with a `breach` row (the tank gun) throws `back` pieces off the hit face and `away` pieces out
    // through the far face, the hit point mirrored through the centroid, along the inward normal (explosion-physics
    // section 7.3: a front face spalls back, a breach drives bricks through). Every other class: all `n` back (ruling Q3).
    const breach = row.breach;
    const back = breach ? breach.back : n;
    const away = breach ? breach.away : 0;
    for (let k = 0; k < back; k++) {
      plans.push(planDebris(px, hitY, py, salt + k, k < t.clods, t, this.ringHeightAt, { dirRad, spreadRad: HIT_EJECTA_SPREAD_RAD }));
      colors.push(ringColorLinear(paletteHex(masonryKeyFor(keys, k))));
    }
    if (away > 0) {
      const st = this.sim.structures;
      const cx = fx.toNumber(st.cx[structure]);
      const cz = fx.toNumber(st.cy[structure]);
      const far = breachFarPoint(px, py, cx, cz);
      for (let k = 0; k < away; k++) {
        plans.push(planDebris(far.x, hitY, far.z, salt + back + k, false, t, this.ringHeightAt, { dirRad: dirRad + Math.PI, spreadRad: HIT_EJECTA_SPREAD_RAD }));
        colors.push(ringColorLinear(paletteHex(masonryKeyFor(keys, back + k))));
      }
    }
    return pool.spawn(plans, colors);
  }

  /**
   * GH-1930: a direct-fire round with no splash of its own whose class is sized by a nominal S (the tank gun's
   * `tank_gun`), landing on the ground where the sim's `nearMiss` puts it: its class blast (fireball, dust, the GH-1918
   * ejecta star), its crater and scorch (GH-1892), its clods, its light and shake. No ring: the class has none, so
   * nothing looks like a danger reach. True when it drew; false leaves the caller's flat flash. An armour hit never
   * comes here (`routeArmourStrike` keeps it), and a building hit goes through `takeStructShot`.
   */
  private directRoundLands(e: Extract<SimEvent, { kind: 'nearMiss' }>, x: number, y: number): boolean {
    if (e.shooter < 0 || e.shooter >= this.sim.state.typeIdx.length) return false;
    const wp = this.sim.unitTypes[this.sim.state.typeIdx[e.shooter]].weapons.find((w) => w.id === e.weaponId);
    if (wp === undefined || !isDirectFireShell(shellKindFor(wp.cls))) return false;
    const m = weaponMunition(wp);
    if (m === null || !drawsClassBlast(m) || munitionRow(m.cls).nominal_splash_tiles === undefined) return false;
    const sx = this.curX[e.shooter] ?? x;
    const sy = this.curY[e.shooter] ?? y;
    const bearing = travelBearing(sx, sy, x, y);
    // A salt from the event itself (its tick and shooter), so a replay throws the same crater and star.
    const salt = ((e.tick % 4096) * 64 + (e.shooter % 64)) | 0;
    const land = (): void => {
      this.spawnReachFx(m, x, y);
      this.spawnClassBlast(m, 'bolt', x, y, bearing, salt);
    };
    // GH-1930 (the lead, 1 Dec: "tie to arrival"): the blast waits for the bolt, which is turned to land where the sim says
    // the round came down, so the tracer ends in the crater. With no bolt in flight it comes now.
    const k = claimLandingBolt(this.bolts, e.shooter, null);
    if (k >= 0) {
      const b = this.bolts[k];
      b.tx = x;
      b.ty = y;
      b.onLand = land;
    } else land();
    return true;
  }

  /** GH-1197 P2: the debris of one landing into the pool. Returns how many pieces were placed. */
  private spawnDebris(m: Munition, x: number, y: number): number {
    const pool = this.debris;
    if (pool === null) return 0;
    const row = munitionRow(m.cls);
    const t = debrisThrowFor(row.debris, m.splash, row.reference_splash_tiles);
    const n = t.clods + t.chunks;
    if (n === 0) return 0;
    const groundAt = this.ringHeightAt;
    const y0 = groundAt(x, y);
    const keys = debrisKeysFor(this.groundToneHexAt(x, y), this.opts.terrainTones.open);
    const clod = ringColorLinear(paletteHex(keys.clod));
    const chunks = [ringColorLinear(paletteHex(keys.chunks[0])), ringColorLinear(paletteHex(keys.chunks[1]))];
    const charred = ringColorLinear(paletteHex(keys.charred));
    const plans: DebrisPlan[] = [];
    const colors: THREE.Color[] = [];
    for (let k = 0; k < n; k++) {
      const isClod = k < t.clods;
      const plan = planDebris(x, y0, y, k, isClod, t, groundAt);
      plans.push(this.quiet ? restingPlan(plan) : plan);
      const c = k - t.clods;
      colors.push(isClod ? clod : c % 4 === 3 ? charred : chunks[c % 2]);
    }
    // GH-1912: open ground throws stones and soil, never the masonry slab.
    return pool.spawn(plans, colors, undefined, 'terrain');
  }

  /** The ground's own palette tone at (x, y), tiles: the tile tone the terrain builder drew there. */
  private groundToneHexAt(x: number, y: number): string {
    const src = this.decalGround;
    if (src === null) return this.opts.terrainTones.open;
    const tx = Math.min(src.input.width - 1, Math.max(0, Math.floor(x)));
    const tz = Math.min(src.input.height - 1, Math.max(0, Math.floor(y)));
    return tileBaseToneHex(src.input, src.tones, tz * src.input.width + tx, src.background);
  }

  private spawnClassBlast(m: Munition, kind: ShellKind, tx: number, ty: number, bearingRad: number | null, salt: number): void {
    const row = munitionRow(m.cls);
    const yawTurns = tileHash(Math.floor(tx), Math.floor(ty));
    const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, tx, ty);
    const em = this.emitterLibrary.byName(SHELL_IMPACT_EMITTER_ID);
    if (this.flipbook.ready) {
      if (!this.quiet) {
        const key = `${m.cls}:${m.splash}`;
        let recipe = this.classRecipes.get(key);
        if (recipe === undefined) {
          recipe = classBlastRecipe(row, m.splash);
          this.classRecipes.set(key, recipe);
        }
        this.flipbook.spawnRecipe(recipe, tx, worldY, ty, 0);
        if (em && this.particleSystem) {
          const prio = em.budget_priority ?? 1;
          for (const layer of em.particles) {
            if (flipbookSupersedes(layer)) continue;
            this.particleSystem.spawn(layer, tx, ty, 0.25, 1, prio, fxLayerIndex(em.layer, layer.additive ?? false));
          }
        }
      }
    } else {
      this.spawnCollapseFx(SHELL_IMPACT_EMITTER_ID, tx, ty, SHELL_PROFILES[kind].impactPower, yawTurns);
    }
    const light = munitionLightSpec(row, m.splash);
    if (light) {
      this.flashLights.spawn(tx, ty, worldY, light, this.overlayColor(light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK));
    }
    this.shakeState = pushShake(this.shakeState, munitionShake(row), tx, ty);
    this.hitStop = requestHitStop(this.hitStop, munitionHitStopMs(row));
    this.stampCrater({ cls: m.cls, x: tx, y: ty, bearingRad, elevationDeg: shellArrivalDeg(kind), salt });
    this.stampGroundDecal(this.persistentStamp('scorch', tx, ty, munitionScorchTiles(row, m.splash)));
  }

  /**
   * GH-250: the HEAT impact -- `missile_impact.json`, spawned where the
   * missile visibly lands, off the frame clock (spec D7). `spawnCollapseFx`'s
   * loop, except the particles leave along the missile's own heading (a spall
   * cone, not a column), light and shake are the emitter's authored values x
   * `scale` rather than x `impactPower` (P-4), and there is no hit-stop and no
   * crater: a kill already owns the blast. A miss marks the ground.
   */
  private spawnMissileImpactFx(
    l: Pick<MissileLanding, 'x' | 'y' | 'headingTurns' | 'power' | 'scale' | 'miss' | 'munition' | 'atStructure'> &
      Partial<Pick<MissileLanding, 'variant'>>
  ): void {
    // GH-1197: a landing with a reach (a missile with a splash, a kamikaze's warhead, a swarm's bomblet)
    // draws its two-part ring; an intercept carries no munition and bursts in the air with none.
    // A round fired at a building throws masonry from its hit face instead (P3); a miss still marks the ground.
    this.spawnReachFx(l.munition, l.x, l.y, !(l.atStructure === true && !l.miss));
    const em = this.emitterLibrary.byName(MISSILE_IMPACT_EMITTER_ID);
    const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, l.x, l.y);
    // Defilade T4 (D6): `missile_impact`'s flipbook recipe replaces its
    // fireball and smoke once the atlases are in; the spall shards stay.
    const recipe = this.classColumnRecipe(MISSILE_IMPACT_EMITTER_ID, this.flipbookRecipeOf(em), l.munition?.cls ?? null);
    if (recipe && !this.quiet) {
      this.flipbook.spawnRecipe(recipe, l.x, worldY, l.y, l.power, l.headingTurns * Math.PI * 2);
    }
    if (em && this.particleSystem) {
      const prio = em.budget_priority ?? 7;
      for (const layer of em.particles) {
        if (recipe && flipbookSupersedes(layer)) continue;
        if (layer.mesh_burst && this.explosionBursts.ready) {
          this.explosionBursts.spawn(l.x, worldY, l.y, tileHash(Math.floor(l.x), Math.floor(l.y)), l.power, EXPLOSION_BURST_DEFAULT_DURATION_MS);
          continue;
        }
        const offset = (layer.direction_offset_deg ?? 0) / 360;
        this.particleSystem.spawn(layer, l.x, l.y, l.headingTurns + offset, l.power, prio, fxLayerIndex(em.layer, layer.additive ?? false));
      }
    }
    const light = blastLightSpec(em, l.scale);
    if (light) this.flashLights.spawn(l.x, l.y, worldY, light, this.overlayColor(light.color ?? 'vfx.fire', FLASH_LIGHT_FALLBACK));
    this.shakeState = pushShake(this.shakeState, blastShake(em, l.scale), l.x, l.y);
    if (l.miss) {
      // GH-1892: a round that misses into the ground leaves its class's crater, long along its heading
      // for a direct-fire round and near round for a top-attack dive. A hit leaves none (it burst on
      // its target).
      if (l.munition !== undefined) {
        this.stampCrater({
          cls: l.munition.cls, x: l.x, y: l.y, bearingRad: l.headingTurns * 2 * Math.PI,
          elevationDeg: l.variant === 'top_attack' ? ARRIVAL_ELEVATION_DEG.topAttack : ARRIVAL_ELEVATION_DEG.direct, salt: 0,
        });
      }
      this.stampGroundDecal(this.persistentStamp('scorch', l.x, l.y, scorchRadiusTiles(MISS_SCORCH_POWER)));
    }
  }

  /**
   * GH-85: a kamikaze's warhead going off -- `charge_squad`, `loiter_drone`,
   * `attack_drone`. `missile_impact.json` through `spawnMissileImpactFx`, the
   * path a landing missile takes (the pooled burst for its `mesh_burst` layer,
   * spall along the dive, the emitter's own light and shake), at
   * `KAMIKAZE_BLAST_POWER`; then a scorch through `stampGroundDecal`, the one
   * entry. At the TARGET, where `stepKamikaze` centres its splash.
   *
   * Thrown from the `destroyed` event rather than off the frame clock: there
   * is no round in flight to wait for, since the munition IS the round and
   * the sim has already flown it home. A tick far behind the live edge
   * (`setQuiet`) keeps the scorch and throws nothing else, as a vehicle kill
   * does.
   */
  private spawnKamikazeBlast(munition: number, target: number): void {
    const x = this.curX[target];
    const y = this.curY[target];
    if (!this.quiet) {
      this.spawnMissileImpactFx({
        x,
        y,
        headingTurns: detonationHeadingTurns(
          this.curX[munition],
          this.curY[munition],
          x,
          y,
          fx.toNumber(this.sim.state.facing[munition])
        ),
        power: KAMIKAZE_BLAST_POWER,
        scale: KAMIKAZE_BLAST_SCALE,
        miss: false,
        munition: typeMunition(this.sim.unitTypes[this.sim.state.typeIdx[munition]].weapons) ?? undefined,
      });
    }
    this.stampGroundDecal(this.persistentStamp('scorch', x, y, scorchRadiusTiles(KAMIKAZE_BLAST_POWER)));
  }

  /**
   * GH-85: route an `impact` event to the direct-fire strike path, or report
   * that it is not one. A direct-fire class (`isDirectFireShell`: the bolt
   * and the rifle/MG streaks) whose emitter is loaded gets its outcome
   * latched onto the round that carries it, and the sparks fly where that
   * round visibly lands (`updateFx`); with no such round still in the air
   * they fly now, at the hull. Everything else -- a missile, which
   * `missile_impact` already lands, an arcing round, a kamikaze's own
   * warhead -- answers false and keeps the flat flash it always had.
   */
  private routeArmourStrike(e: Extract<SimEvent, { kind: 'impact' }>): boolean {
    if (e.shooter < 0 || e.target < 0) return false;
    const st = this.sim.state;
    const wp = this.sim.unitTypes[st.typeIdx[e.shooter]].weapons.find((w) => w.id === e.weaponId);
    if (!wp || !isDirectFireShell(shellKindFor(wp.cls))) return false;
    if (!this.emitterLibrary.byName(e.penetrated ? ARMOR_PENETRATION_EMITTER_ID : ARMOR_RICOCHET_EMITTER_ID)) return false;
    const strike = { penetrated: e.penetrated, magnitude: firePower(wp) };
    const k = claimStrikeBolt(this.bolts, e.shooter, e.target);
    if (k >= 0) {
      this.bolts[k].strike = strike;
      return true;
    }
    const tx = this.curX[e.target];
    const ty = this.curY[e.target];
    const heading = strikeHeadingTurns({ sx: this.curX[e.shooter], sy: this.curY[e.shooter], tx, ty });
    this.spawnArmourStrikeFx(tx, ty, heading, strike.penetrated, strike.magnitude);
    return true;
  }

  /**
   * GH-85: a round meeting a hull -- `armor_ricochet` when the plate held
   * (sparks thrown back toward the shooter, the layer's own 180-degree
   * offset), `armor_penetration` when it did not (spall carried on along the
   * round's heading). Scaled by the weapon's own `firePower`, as the muzzle
   * flash is. Presentation only: the sim settled the outcome before this ran.
   */
  private spawnArmourStrikeFx(x: number, y: number, headingTurns: number, penetrated: boolean, magnitude: number): void {
    if (!this.particleSystem) return;
    const em = this.emitterLibrary.byName(penetrated ? ARMOR_PENETRATION_EMITTER_ID : ARMOR_RICOCHET_EMITTER_ID);
    if (!em) return;
    const prio = em.budget_priority ?? 5;
    for (const layer of em.particles) {
      const offset = (layer.direction_offset_deg ?? 0) / 360;
      this.particleSystem.spawn(layer, x, y, headingTurns + offset, magnitude, prio, fxLayerIndex(em.layer, layer.additive ?? false));
    }
  }

  /**
   * GH-85 (`interceptor_launch`): the hull's active protection firing at the
   * inbound round, from the hull toward the shooter. On every `aps` event,
   * intercepted or not -- the launcher fires either way; whether it got the
   * round is the half-scale `missile_impact` the intercept branch throws.
   */
  private spawnApsLaunch(target: number, shooter: number): void {
    if (!this.particleSystem || target < 0) return;
    const em = this.emitterLibrary.byName(APS_LAUNCH_EMITTER_ID);
    if (!em) return;
    const x = this.curX[target];
    const y = this.curY[target];
    const dir = shooter >= 0 ? Math.atan2(this.curY[shooter] - y, this.curX[shooter] - x) / (Math.PI * 2) : 0;
    const prio = em.budget_priority ?? 6;
    for (const layer of em.particles) {
      const offset = (layer.direction_offset_deg ?? 0) / 360;
      this.particleSystem.spawn(layer, x, y, dir + offset, APS_LAUNCH_MAGNITUDE, prio, fxLayerIndex(em.layer, layer.additive ?? false));
    }
  }

  /** A `smokeLaid` whose layer cannot lay smoke itself (`by < 0`, or a type
   *  without the `smoke` ability), or stands beyond a carrier's own range of the
   *  point, is a called round (F-Q8): there is no launcher to pop at it. */
  private isCalledSmoke(by: number, sx: number, sy: number): boolean {
    if (by < 0) return true;
    if (!this.sim.unitTypes[this.sim.state.typeIdx[by]].canSmoke) return true;
    const dx = sx - this.curX[by];
    const dy = sy - this.curY[by];
    return dx * dx + dy * dy > CARRIER_SMOKE_RANGE_SQ_TILES;
  }

  /**
   * GH-85 (`smoke_screen`): the discharger's pop at the unit that laid the
   * screen, thrown toward where it lands. The screen itself is `SmokeMesh`'s;
   * this only says who fired it. A screen laid on the unit's own tile throws
   * along its hull facing instead of a zero-length bearing.
   */
  private spawnSmokeDischarge(by: number, sx: number, sy: number): void {
    if (!this.particleSystem || by < 0) return;
    const em = this.emitterLibrary.byName(SMOKE_DISCHARGE_EMITTER_ID);
    if (!em) return;
    const x = this.curX[by];
    const y = this.curY[by];
    const dx = sx - x;
    const dy = sy - y;
    const dir =
      dx * dx + dy * dy > 0.01 ? Math.atan2(dy, dx) / (Math.PI * 2) : fx.toNumber(this.sim.state.facing[by]);
    const prio = em.budget_priority ?? 4;
    for (const layer of em.particles) {
      const offset = (layer.direction_offset_deg ?? 0) / 360;
      this.particleSystem.spawn(layer, x, y, dir + offset, SMOKE_DISCHARGE_MAGNITUDE, prio, fxLayerIndex(em.layer, layer.additive ?? false));
    }
  }

  /** GH-85 (`eod_breach`): a demolition charge going off at a point, through
   *  the same path a shell landing uses (`spawnCollapseFx`: the pooled burst
   *  for the `mesh_burst` layer, particles for the rest). False when nothing
   *  could be spawned, so the caller keeps its flat fallback. */
  private spawnDemolitionBlast(x: number, y: number, shooter: number): boolean {
    // GH-1197: the thrower's charge draws its class's ring (demolition: dust-toned, hugging the ground).
    if (shooter >= 0 && shooter < this.sim.state.typeIdx.length) {
      this.spawnReachFx(typeMunition(this.sim.unitTypes[this.sim.state.typeIdx[shooter]].weapons, WEAPON_CLASS.demolition), x, y);
    }
    return this.spawnCollapseFx(DEMOLITION_BLAST_EMITTER_ID, x, y, DEMOLITION_BLAST_POWER, tileHash(Math.floor(x * 4), Math.floor(y * 4)));
  }

  /** A `nearMiss` from a demolition weapon is a charge that went off where
   *  it landed. Consumes the thrower's earliest pending charge, if any. */
  private detonateChargeAt(shooter: number, weaponId: string, x: number, y: number): boolean {
    if (shooter < 0) return false;
    const wp = this.sim.unitTypes[this.sim.state.typeIdx[shooter]].weapons.find((w) => w.id === weaponId);
    if (!wp || wp.cls !== WEAPON_CLASS.demolition) return false;
    const k = findPendingCharge(this.pendingCharges, shooter);
    if (k >= 0) this.pendingCharges.splice(k, 1);
    return this.spawnDemolitionBlast(x, y, shooter);
  }

  /** A `structureHit` by a thrower with a charge in the air at that building,
   *  on or after the tick before it resolves: the charge, against the wall
   *  nearest the thrower. A rifle round from the same team earlier in the
   *  flight is not it. */
  private detonateChargeOnStructure(by: number, structure: number, tick: number): boolean {
    if (by < 0) return false;
    const k = findPendingCharge(this.pendingCharges, by, structure);
    if (k < 0 || tick < this.pendingCharges[k].resolveTick - 1) return false;
    this.pendingCharges.splice(k, 1);
    const [px, py] = this.chargeWallPoint(structure, by);
    this.cutChargeHole(structure, by, px, py, tick);
    return this.spawnDemolitionBlast(px, py, by);
  }

  /** Charges whose resolve tick passed a tick ago with no event naming them:
   *  a hit on a soft unit emits none. They go off at the target. The tick of
   *  grace lets the exact event-matched paths above win whenever one exists. */
  private resolveOverdueCharges(): void {
    if (this.pendingCharges.length === 0) return;
    const tick = this.sim.tickCount - 1;
    for (let i = this.pendingCharges.length - 1; i >= 0; i--) {
      const c = this.pendingCharges[i];
      if (tick <= c.resolveTick) continue;
      this.pendingCharges.splice(i, 1);
      if (c.structure >= 0) {
        const [px, py] = this.chargeWallPoint(c.structure, c.shooter);
        this.cutChargeHole(c.structure, c.shooter, px, py, tick);
        this.spawnDemolitionBlast(px, py, c.shooter);
      } else if (c.target >= 0) {
        this.spawnDemolitionBlast(this.curX[c.target], this.curY[c.target], c.shooter);
      }
    }
  }

  private chargeWallPoint(structure: number, shooter: number): [number, number] {
    const st = this.sim.structures;
    return nearestFootprintPoint(st.minX[structure], st.minY[structure], st.maxX[structure], st.maxY[structure], this.curX[shooter], this.curY[shooter]);
  }

  /**
   * GH-85: arm a burnt-out hull's smoulder (`wreck_smoulder`) for
   * `WRECK_SMOULDER_SECONDS` of SIM time from the kill tick. The first slot
   * is the one after the kill, so nothing is dated before the vehicle died.
   */
  private beginWreckSmoulder(entity: number, x: number, y: number, tick: number): void {
    const em = this.emitterLibrary.byName(WRECK_SMOULDER_EMITTER_ID);
    if (!em) return;
    let emitOverMs = 0;
    for (const layer of em.particles) emitOverMs = Math.max(emitOverMs, layer.emit_over_ms ?? 0);
    // The kill is drained on `tick`; the first frame after it presents
    // `tick * MS_PER_TICK` at alpha 0 (`presentationSimMs(tick + 1, 0)`).
    const startMs = presentationSimMs(tick + 1, 0);
    this.wreckSmoulder.set(entity, {
      x,
      y,
      startMs,
      endMs: startMs + WRECK_SMOULDER_SECONDS * 1000,
      slot: exhaustSlotDue(startMs, WRECK_SMOULDER_INTERVAL_MS, emitOverMs),
    });
  }

  /**
   * The lead's ruling of 4 Nov: arm the opening puff and the small fire of a hull whose main gun was knocked out on
   * `tick`. Dated like `beginWreckSmoulder`: the first slot is the one after the kill. Re-armed by a second
   * knock-out (a workshop repair, then another hit); an entity that is gone is dropped by `updateGunOutFx`.
   */
  private beginGunOutFx(entity: number, tick: number): void {
    if (entity < 0 || entity >= this.sim.entityCount) return;
    // A gun already out stays out: a second `firepower_kill`, or the `combat_ineffective` that follows a mobility
    // kill, is not a new knock-out and must not restart the puff and the fire. Cleared when the gun is repaired.
    if (this.gunOutStarted.has(entity)) return;
    this.gunOutStarted.add(entity);
    const w = gunOutWindow(entity, presentationSimMs(tick + 1, 0));
    this.gunOutFx.set(entity, {
      w,
      puffSlot: Math.floor(w.startMs / GUN_OUT_PUFF_INTERVAL_MS) - 1,
      fireSlot: Math.floor(w.startMs / GUN_OUT_FIRE_INTERVAL_MS) - 1,
    });
  }

  /**
   * The turret ring and the muzzle end of a hull, in tiles: the turret pivot's own world matrix (the turret turns,
   * the hull does not), else the hull centre and facing. `reachTiles` is how far along the gun it stands and
   * `liftTiles` how high above the ground: a particle has no height, so the point is shifted to where that height
   * projects (`liftShiftTiles`).
   */
  private gunOutAnchor(i: number, reachTiles: number, liftTiles: number, out: { x: number; y: number; dirTurns: number }): void {
    const entity = this.vehicleMeshEntities.get(i);
    const pivot = entity?.turretPivot ?? null;
    if (pivot !== null) {
      pivot.updateWorldMatrix(true, false);
      const m = pivot.matrixWorld.elements;
      const dx = m[0];
      const dz = m[2];
      const len = Math.hypot(dx, dz) || 1;
      out.x = m[12] + (dx / len) * reachTiles;
      out.y = m[14] + (dz / len) * reachTiles;
      out.dirTurns = (((Math.atan2(dz, dx) / (Math.PI * 2)) % 1) + 1) % 1;
      const lift = liftShiftTiles(liftTiles);
      out.x += lift.x;
      out.y += lift.y;
      return;
    }
    const facing = fx.toNumber(this.sim.state.facing[i]);
    const a = facing * Math.PI * 2;
    out.x = this.curX[i] + Math.cos(a) * reachTiles;
    out.y = this.curY[i] + Math.sin(a) * reachTiles;
    out.dirTurns = facing;
    const lift = liftShiftTiles(liftTiles);
    out.x += lift.x;
    out.y += lift.y;
  }

  private readonly gunOutScratch = { x: 0, y: 0, dirTurns: 0 };

  /**
   * The opening puff (`gun_out_puff`, 600 ms from the muzzle end) and the small fire (`gun_out_fire`, 8-15 s of
   * sim time at the turret ring, thinning and shrinking into the damage wisp the hull already trails), dated off
   * the SIM clock like `updateWreckSmoulder`: slots seeded by (entity, slot), puffs born with the age sim time
   * says they have, so a frozen gate frame repaints the same puffs and a zero-time repaint emits nothing.
   * Reduced motion keeps the droop and drops both (no flicker); slots are still spent so nothing is banked.
   */
  private updateGunOutFx(alpha: number): void {
    if (!this.particleSystem || this.gunOutFx.size === 0) return;
    // The lowest fx detail draws no particles at all (`updateVehicleClods` asks the same); slots are still spent below.
    const detailOff = (this.opts.quality ?? QUALITY_PRESETS.high).fxDetail === 0;
    const puff = this.emitterLibrary.byName(GUN_OUT_PUFF_EMITTER_ID);
    const fire = this.emitterLibrary.byName(GUN_OUT_FIRE_EMITTER_ID);
    const st = this.sim.state;
    const nowMs = presentationSimMs(this.sim.tickCount, alpha);
    const reduced = this.reducedPrefNow || detailOff;
    const a = this.gunOutScratch;
    const trickle = (em: NonNullable<typeof puff>): [number, number] => {
      let maxLifeMs = 0;
      let emitOverMs = 0;
      for (const layer of em.particles) {
        const l = layer.lifetime_ms;
        maxLifeMs = Math.max(maxLifeMs, typeof l === 'number' ? l : l ? l[1] : 0);
        emitOverMs = Math.max(emitOverMs, layer.emit_over_ms ?? 0);
      }
      return [maxLifeMs, emitOverMs];
    };
    const [puffLife, puffOver] = puff ? trickle(puff) : [0, 0];
    const [fireLife, fireOver] = fire ? trickle(fire) : [0, 0];
    for (const [id, g] of this.gunOutFx) {
      const over = nowMs >= g.w.fireEndMs + fireLife + fireOver && nowMs >= g.w.puffEndMs + puffLife + puffOver;
      // An aircraft has no ground point for a flame to stand on (the same reason the damage wisp skips it).
      const airborne = id < this.snapshottedCount && this.sim.unitTypes[st.typeIdx[id]].isAir;
      if (over || airborne || id >= this.snapshottedCount || st.alive[id] === 0 || st.firepowerKilled[id] === 0) {
        // Gone, dead (the wreck's smoulder takes over), repaired, or never a ground hull: the fx end with the state they show.
        this.gunOutFx.delete(id);
        if (id >= this.snapshottedCount || st.alive[id] === 0 || st.firepowerKilled[id] === 0) this.gunOutStarted.delete(id);
        continue;
      }
      const hidden = this.hiddenFromViewer(id);
      if (puff) {
        const [first, due] = exhaustSlotsDue(g.puffSlot, nowMs, GUN_OUT_PUFF_INTERVAL_MS, puffOver, puffLife);
        const last = Math.min(due, Math.floor((g.w.puffEndMs - 1) / GUN_OUT_PUFF_INTERVAL_MS));
        if (last >= first) {
          if (!hidden && !reduced) {
            this.gunOutAnchor(id, GUN_OUT_PUFF_REACH_TILES, GUN_OUT_PUFF_LIFT_TILES, a);
            const prio = puff.budget_priority ?? 3;
            for (let slot = Math.max(first, Math.floor(g.w.startMs / GUN_OUT_PUFF_INTERVAL_MS)); slot <= last; slot++) {
              const rand = exhaustRand(id + GUN_OUT_FX_SALT, slot);
              const ageSec = exhaustSlotAgeSec(slot, nowMs, GUN_OUT_PUFF_INTERVAL_MS);
              for (const layer of puff.particles) {
                const fxLayer = fxLayerIndex(puff.layer, layer.additive ?? false);
                this.particleSystem.spawn(layer, a.x, a.y, a.dirTurns, GUN_OUT_PUFF_MAGNITUDE, prio, fxLayer, 0, 0, { rand, ageSec });
              }
            }
          }
        }
        if (due > g.puffSlot) g.puffSlot = Math.max(g.puffSlot, last);
      }
      if (fire) {
        const lifeMs = g.w.fireEndMs - g.w.startMs;
        const [first, due] = exhaustSlotsDue(g.fireSlot, nowMs, GUN_OUT_FIRE_INTERVAL_MS, fireOver, fireLife);
        const last = Math.min(due, Math.floor((g.w.fireEndMs - 1) / GUN_OUT_FIRE_INTERVAL_MS));
        if (last >= first) {
          if (!hidden && !reduced) {
            this.gunOutAnchor(id, GUN_OUT_FIRE_REACH_TILES, GUN_OUT_FIRE_LIFT_TILES, a);
            const prio = fire.budget_priority ?? 2;
            for (let slot = Math.max(first, Math.floor(g.w.startMs / GUN_OUT_FIRE_INTERVAL_MS)); slot <= last; slot++) {
              const ageMs = Math.max(0, slot * GUN_OUT_FIRE_INTERVAL_MS - g.w.startMs);
              if (!gunOutFireThrows(id, slot, ageMs, lifeMs)) continue;
              const magnitude = gunOutFireMagnitude(ageMs, lifeMs);
              const rand = exhaustRand(id + GUN_OUT_FX_SALT + 0x1000, slot);
              const ageSec = exhaustSlotAgeSec(slot, nowMs, GUN_OUT_FIRE_INTERVAL_MS);
              for (const layer of fire.particles) {
                const fxLayer = fxLayerIndex(fire.layer, layer.additive ?? false);
                this.particleSystem.spawn(layer, a.x, a.y, a.dirTurns, magnitude, prio, fxLayer, 0, 0, { rand, ageSec });
              }
            }
          }
        }
        if (due > g.fireSlot) g.fireSlot = Math.max(g.fireSlot, last);
      }
    }
  }

  /**
   * GH-85: every smouldering wreck, dated off the SIM clock exactly as
   * `updateDamageSmoke` is (GH-391) -- slots seeded by (entity, slot), puffs
   * born with the age sim time says they have -- so a frozen gate frame
   * repaints the same puffs and a zero-time repaint emits nothing. A wreck on
   * ground the player has never seen spends its slots without emitting, as
   * its mesh stays hidden there (`updateMeshWrecks`), so revealing it later
   * does not flush a backlog.
   */
  private updateWreckSmoulder(alpha: number): void {
    if (!this.particleSystem || this.wreckSmoulder.size === 0) return;
    const em = this.emitterLibrary.byName(WRECK_SMOULDER_EMITTER_ID);
    if (!em) return;
    const nowMs = presentationSimMs(this.sim.tickCount, alpha);
    const interval = WRECK_SMOULDER_INTERVAL_MS;
    let maxLifeMs = 0;
    let emitOverMs = 0;
    for (const layer of em.particles) {
      const l = layer.lifetime_ms;
      maxLifeMs = Math.max(maxLifeMs, typeof l === 'number' ? l : l ? l[1] : 0);
      emitOverMs = Math.max(emitOverMs, layer.emit_over_ms ?? 0);
    }
    const prio = em.budget_priority ?? 1;
    for (const [id, w] of this.wreckSmoulder) {
      if (nowMs >= w.endMs + maxLifeMs + emitOverMs) {
        this.wreckSmoulder.delete(id);
        continue;
      }
      const [first, due] = exhaustSlotsDue(w.slot, nowMs, interval, emitOverMs, maxLifeMs);
      // A slot opens inside the window or not at all.
      const last = Math.min(due, Math.floor((w.endMs - 1) / interval));
      if (last < first) continue;
      if (this.isExplored(w.x, w.y)) {
        for (let slot = first; slot <= last; slot++) {
          const magnitude = wreckSmoulderMagnitude(Math.max(0, slot * interval - w.startMs));
          if (magnitude <= 0) continue;
          const rand = exhaustRand(id + WRECK_SMOULDER_SALT, slot);
          const ageSec = exhaustSlotAgeSec(slot, nowMs, interval);
          for (const layer of em.particles) {
            const fxLayer = fxLayerIndex(em.layer, layer.additive ?? false);
            this.particleSystem.spawn(layer, w.x, w.y, 0.25, magnitude, prio, fxLayer, 0, 0, { rand, ageSec });
          }
        }
      }
      w.slot = last;
    }
  }

  /**
   * The ONE entry every ground decal goes through (spec 3.3). Refuses a
   * stamp whose centre tile is a terrace (R-19) -- a pad or a `^` wall is
   * vertical, and a mark centred on one would hang in the air or wrap a
   * wall -- and returns whether it stamped. Routes tread/tyre to the fading
   * pool and every other kind to the persistent one. Heights come from the
   * drawn surface's SMOOTH field (`decalSampleY`, fix wave I-4): the drawn
   * ground itself on open ground, continued under terraces and past the map
   * edge rather than held at the centre's height or dropped to 0.
   */
  private stampGroundDecal(s: DecalStamp): boolean {
    if (this.decalIsTerrace(s.x, s.z)) return false;
    const pool = isFadingKind(s.kind) ? this.decalsFading : this.decalsPersistent;
    // The ratio's denominator is the ground under THIS decal (fix round 2),
    // not the map's open tone: a green map's road is dust, not grass.
    // Fix wave I-3: the TILE tone only -- the shader mixes the road and its
    // shoulder in per fragment, from the same control B the ground reads.
    const ground =
      this.decalGround === null ? hexToLinear(this.opts.terrainTones.open) : decalBaseTone(this.decalGround, s.x, s.z);
    pool.stamp(s, this.decalSampleY, ground);
    return true;
  }

  /**
   * D4: lays `RendererOptions.decalShowcase` once, through
   * `stampGroundDecal` -- the entry every real event uses, so the showcase
   * photographs the code a battle runs rather than a copy of it. Waits for
   * the first terrain build (`decalGround` is its record), because the sites
   * are chosen from that build's own input: the draw mask, the decor and the
   * drawn surface, exactly what the marks will lie on. Every stamp is dated
   * sim time 0 (R-14), so the fades a capture sees do not depend on how many
   * ticks ran before it.
   */
  private stampDecalShowcase(): void {
    const anchor = this.opts.decalShowcase;
    const ground = this.decalGround;
    const surface = this.retained.elevation;
    if (anchor === undefined || ground === null || surface === null) return;
    // Fix wave I-2: clear of the force the anchor names, not on it.
    const at = showcaseAnchor(ground.input, surface, anchor);
    for (const s of decalShowcase(showcaseSites(ground.input, surface, at))) this.stampGroundDecal(s);
    this.showcasePending = false;
  }

  /**
   * GH-1197 P5: a building's final collapse throws its masonry from the roof line (`units/collapse-debris.ts`): 40
   * chunks a 3x3 by area, capped at 48 (6 a tile for a per-tile wall), over 0-300 ms, 60/40 away from the side it was
   * last hit from, 1.5-3.0 t and an apex of 2-4 t, coming to rest inside the rubble decal; the building's own ramp,
   * a quarter charred. `fly` false places them at rest (a catch-up, or a collapse a versus seat cannot see). The
   * landing debris' 12 dust billows go with a flown collapse only. Returns the chunks placed.
   */
  private spawnCollapseDebris(s: number, fly: boolean): number {
    const st = this.sim.structures;
    const type = this.sim.structureTypes[st.typeIdx[s]];
    const minX = st.minX[s];
    const minY = st.minY[s];
    const maxX = st.maxX[s];
    const maxY = st.maxY[s];
    const radius = rubbleRadiusTiles(minX, minY, maxX, maxY);
    const cx = (minX + maxX + 1) / 2;
    const cz = (minY + maxY + 1) / 2;
    const groundY = this.ringHeightAt(cx, cz);
    if (fly && this.flipbook.ready) this.flipbook.spawnRecipe(collapseDustRecipe(radius), cx, groundY, cz, 0, 0, groundY);
    const hitFrom = this.lastHitFrom.get(s) ?? null;
    this.lastHitFrom.delete(s);
    const pool = this.debris;
    if (pool === null) return 0;
    const root = this.buildingMeshIdleEntities.get(s);
    const roofY = root !== undefined
      ? new THREE.Box3().setFromObject(root).max.y
      : groundY + (this.drawnBuildingSize(s)?.y ?? type.heightPx * WORLD_Y_PER_LIFT_PIXEL);
    const tiles = (maxX - minX + 1) * (maxY - minY + 1);
    const chunks = planCollapseChunks(s, minX, minY, maxX, maxY, hitFrom, radius, collapseChunkCount(tiles, type.perTile));
    return pool.spawn(...this.collapsePlans(chunks, roofY, type.color, fly));
  }

  /** The pool's plans and colours for planned collapse chunks launched from `roofY`, in the masonry of `colorKey`. */
  private collapsePlans(
    chunks: ReturnType<typeof planCollapseChunks>, roofY: number, colorKey: string, fly: boolean
  ): [DebrisPlan[], THREE.Color[]] {
    const keys = masonryKeysFor(colorKey);
    const plans: DebrisPlan[] = [];
    const colors: THREE.Color[] = [];
    for (let k = 0; k < chunks.length; k++) {
      const c = chunks[k];
      const plan = planDebris(
        c.x, roofY, c.z, k, false,
        { clods: 0, chunks: 1, throwTiles: c.rangeTiles, apexTiles: c.apexTiles },
        this.ringHeightAt, { dirRad: c.headingRad, spreadRad: 0 }, true
      );
      plans.push(fly ? { ...plan, delayMs: c.delayMs } : restingPlan(plan));
      colors.push(ringColorLinear(paletteHex(masonryKeyFor(keys, k))));
    }
    return [plans, colors];
  }

  /**
   * GH-1197 P5: the settled-rubble showcase (`RendererOptions.rubbleShowcase`, the gated `rubble` scenario): on the
   * decal showcase's own anchor (clear of the force) and its flat and road sites, a 3x3 `limestone.3` house and a 2x2
   * `dust.1` shed, each a rubble decal and its chunks at rest, all dated sim time 0. Owed until the terrain exists.
   */
  private stampRubbleShowcase(): void {
    const anchor = this.opts.rubbleShowcase;
    const ground = this.decalGround;
    const surface = this.retained.elevation;
    if (anchor === undefined || ground === null || surface === null) return;
    this.rubbleShowcasePending = false;
    const at = showcaseAnchor(ground.input, surface, anchor);
    const sites = showcaseSites(ground.input, surface, at);
    const flat = sites.find((x) => x.kind === 'flat');
    // The shed takes the road site, else the relief one, else stands five tiles east of the house.
    const shed = sites.find((x) => x.kind === 'road') ?? sites.find((x) => x.kind === 'relief') ?? (flat ? { x: flat.x + 5, y: flat.y } : undefined);
    const specs: { site: { x: number; y: number } | undefined; size: number; color: string; id: number }[] = [
      { site: flat, size: 3, color: 'limestone.3', id: 0 },
      { site: shed, size: 2, color: 'dust.1', id: 1 },
    ];
    for (const spec of specs) {
      const site = spec.site;
      if (site === undefined) continue;
      const minX = site.x - (spec.size === 3 ? 1 : 0);
      const minY = site.y - (spec.size === 3 ? 1 : 0);
      const maxX = minX + spec.size - 1;
      const maxY = minY + spec.size - 1;
      const radius = rubbleRadiusTiles(minX, minY, maxX, maxY);
      const cx = (minX + maxX + 1) / 2;
      const cz = (minY + maxY + 1) / 2;
      this.stampGroundDecal({ ...this.persistentStamp('rubble', cx, cz, radius), simMs: 0 });
      if (this.debris === null) continue;
      const chunks = planCollapseChunks(RUBBLE_SHOWCASE_ID_BASE + spec.id, minX, minY, maxX, maxY, null, radius, collapseChunkCount(spec.size * spec.size, false));
      const [plans, colors] = this.collapsePlans(chunks, this.ringHeightAt(cx, cz) + 1, spec.color, false);
      this.debris.spawn(plans, colors, 0);
    }
  }

  /** A round persistent mark of radius `r` tiles at `(x, z)`, dated this
   *  tick. Facing 0: every persistent kind is radially symmetric but for
   *  its seeded wobble, which the seed already turns. */
  /**
   * GH-1892: one impact's crater, through `stampGroundDecal` like every mark: its ejecta blanket first,
   * then the crater over it, both shaped by `craterShape` from the impact's own data. A class with no
   * `crater_c` leaves none.
   */
  private stampCrater(impact: CraterImpact): void {
    const row = munitionRow(impact.cls);
    if (row.crater_c === undefined) return;
    const shape = craterShape(impact, row);
    const simMs = stampSimMs(this.sim.tickCount);
    const e = shape.ejecta;
    this.stampGroundDecal({ kind: 'ejecta', x: e.x, z: e.z, halfLength: e.halfLength, halfWidth: e.halfWidth, facingRad: e.facingRad, seed: e.seed, simMs, fan: shape.fan });
    const c = shape.crater;
    this.stampGroundDecal({ kind: 'crater', x: c.x, z: c.z, halfLength: c.halfLength, halfWidth: c.halfWidth, facingRad: c.facingRad, seed: c.seed, simMs });
    // GH-1918: the first second's radial jets, from the same impact data as the crater, so a replay throws the same star.
    if (row.jets !== undefined && this.flipbook.ready && !this.quiet) {
      const groundY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, impact.x, impact.y);
      const jets = ejectaJets(impact, row, c.facingRad, shape.fan);
      for (const o of ejectaJetSpawns(jets, row, impact.x, groundY, impact.y)) this.flipbook.spawn(o);
      for (const o of ejectaSurgeSpawns(impact, row, impact.x, groundY, impact.y)) this.flipbook.spawn(o);
    }
  }

  private persistentStamp(kind: DecalKind, x: number, z: number, r: number): DecalStamp {
    return {
      kind,
      x,
      z,
      halfLength: r,
      halfWidth: r,
      facingRad: 0,
      seed: decalSeed(kind, x, z),
      simMs: stampSimMs(this.sim.tickCount),
    };
  }

  /**
   * One selected unit's ground ring (A4, GH-186): the type's own radius, or a
   * ground vehicle's hull-aligned ellipse turned to the hull's heading --
   * `fx.toNumber(st.facing)`, the value `updateVehicleMeshes` yaws the hull
   * by, in `writeDecalGrid`'s `facingRad` convention the tread prints already
   * use -- in the side's team colour, on the same smooth ground field the
   * decals sample. false when the batch refuses it; the caller then draws the
   * billboard fallback.
   */
  private pushSelectionRing(
    i: number,
    type: Sim['unitTypes'][number],
    x: number,
    z: number,
    side: number,
    batch: SelectionRingBatch = this.selectionRing,
    scale: number = SELECTED_RING_SCALE,
    colorHex: string = this.opts.teamColors[colorSlot(side, this.viewer)],
    arcFraction = 0,
    pulse = false
  ): boolean {
    const p = this.ringScratch;
    p.x = x;
    p.z = z;
    p.radiusTiles = ringRadiusFor(type.id, RING_CLASS_OVERRIDE[type.id] ?? ringClassOf(type)) * scale;
    p.color = cachedHexToLinear(colorHex);
    // GH-1403: the team ring at dusk is brighter, never bigger (overlays scale with zoom, and that is faithful). At a
    // gain of exactly 1 (every light but dusk) this is skipped and the ring pushes the cached tuple as before.
    if (batch === this.teamRing && this.teamRingGain !== 1) {
      const c = p.color;
      const g = this.teamRingGain;
      const out = this.teamRingColor;
      out[0] = c[0] * g;
      out[1] = c[1] * g;
      out[2] = c[2] * g;
      p.color = out;
    }
    const e = ELLIPSE_BY_TYPE[type.id];
    if (e === undefined) {
      p.alongTiles = undefined;
      p.acrossTiles = undefined;
      p.headingRad = undefined;
    } else {
      const heading = fx.toNumber(this.sim.state.facing[i]) * Math.PI * 2;
      p.alongTiles = e.along * scale;
      p.acrossTiles = e.across * scale;
      p.headingRad = heading;
      // Centred on the HULL, not the unit origin (fix round 1): the hull
      // box's own centre sits `offsetAlong` tiles along the heading.
      p.x = x + e.offsetAlong * Math.cos(heading);
      p.z = z + e.offsetAlong * Math.sin(heading);
    }
    // The entity id keys the batch's position cache (fix round 1).
    return batch.push(p, this.decalSampleY, i, arcFraction, pulse);
  }

  /**
   * GH-707: the ring under a down wounded man -- amber (`vfx.fire`) for the viewer's own, the team's
   * hostile (or neutral) colour for anyone else's, 1.15 x the type's ring, the arc the bleed clock
   * still has, breathing while he bleeds. false when the batch refuses it (caller keeps the team ring).
   */
  private pushWoundRing(i: number, type: Sim['unitTypes'][number], x: number, z: number, side: number, read: BleedRead): boolean {
    const hex = woundRingHex(side, this.viewer, this.overlayColor(WOUND_OWN_COLOR_KEY), this.opts.teamColors);
    return this.pushSelectionRing(i, type, x, z, side, this.woundRing, WOUND_RING_SCALE, hex, read.fraction, read.bleeding);
  }

  // ------------------------------------------------------------------
  // Fire link (`units/fire-link.ts`). Presentation only:
  // every input is sim state this renderer already reads, nothing is
  // written back.
  // ------------------------------------------------------------------

  /** A ring's outer semi-axis for a unit, tiles: the selection ring's own
   *  radius, or the larger semi-axis of its hull ellipse. */
  private fireLinkRingRadius(type: Sim['unitTypes'][number]): number {
    const e = ELLIPSE_BY_TYPE[type.id];
    if (e !== undefined) return Math.max(e.along, e.across);
    return ringRadiusFor(type.id, RING_CLASS_OVERRIDE[type.id] ?? ringClassOf(type));
  }

  /** Interpolated position of entity `i` this frame. */
  private fireLinkPos(i: number, alpha: number): [number, number] {
    return [this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha, this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha];
  }

  /**
   * Where a target's pulse lands, tiles: around the unit, or -- for a unit
   * inside a building, which has no ground of its own to stand a ring on --
   * around that building's footprint, so the house you are shooting into is
   * what gets ringed.
   */
  private fireLinkTargetShape(t: number, alpha: number): { x: number; z: number; along: number; across: number } {
    const st = this.sim.state;
    const inside = st.garrisonedIn[t];
    if (inside >= 0) {
      const ss = this.sim.structures;
      const w = ss.maxX[inside] - ss.minX[inside] + 1;
      const h = ss.maxY[inside] - ss.minY[inside] + 1;
      return {
        x: (ss.minX[inside] + ss.maxX[inside] + 1) / 2,
        z: (ss.minY[inside] + ss.maxY[inside] + 1) / 2,
        // An ellipse through the footprint's CORNERS needs sqrt(2) x the
        // half-extent; anything less runs under the walls and is hidden.
        along: (w / 2) * Math.SQRT2 + 0.3,
        across: (h / 2) * Math.SQRT2 + 0.3,
      };
    }
    const type = this.sim.unitTypes[st.typeIdx[t]];
    const [x, z] = this.fireLinkPos(t, alpha);
    const r = this.fireLinkRingRadius(type) * TARGET_RING_SCALE;
    return { x, z, along: r, across: r };
  }

  /** The pulse: one ground ring contracting onto the target per shot the
   *  selection fires, in the overlay tier the range envelope already draws
   *  in -- +0 draw calls while anything is selected. */
  private drawFireLinkOverlays(alpha: number): void {
    if (this.fireLinkPulses.length === 0) return;
    const st = this.sim.state;
    const n = this.snapshottedCount;
    const elevation = this.retained.elevation;
    const halo = this.overlayColor(WORLD_HALO_COLOR_KEY);
    const now = this.fireLinkClockS;
    this.fireLinkPulses = this.fireLinkPulses.filter((p) => now - p.bornS < PULSE_S && p.target < n && st.alive[p.target] === 1);
    for (const p of this.fireLinkPulses) {
      const k = pulseAt(now - p.bornS);
      if (k === null) continue;
      if (this.hiddenFromViewer(p.target)) continue;
      const shape = this.fireLinkTargetShape(p.target, alpha);
      const { rightR, upR } = tileRadiusToEllipsePx(Math.max(shape.along, shape.across) * k.scale, TILE_W, TILE_H);
      const anchor: [number, number, number] = [
        shape.x,
        groundWorldY(elevation, this.sim.width, this.sim.height, shape.x, shape.z),
        shape.z,
      ];
      this.overlayBatch.ellipseRing(anchor, rightR, upR, 4, halo, k.alpha * 0.5);
      this.overlayBatch.ellipseRing(anchor, rightR, upR, 2, this.opts.teamColors[colorSlot(st.side[p.target], this.viewer)], k.alpha);
    }
  }

  /**
   * VR-01: a colour-vision change reaches the world mid-mission. Everything
   * drawn per frame (rings, contact marks, HP bars, badges, range fills, the
   * garrison house) already reads `this.opts.teamColors` /
   * `this.overlayColor` every frame, so swapping the options is the whole of
   * it for those. What follows is the short list of things that BAKED a team
   * colour when they were built, and each is re-coloured in place -- nothing
   * is rebuilt, so this costs no draw call and no allocation beyond the
   * options copy:
   *
   * - the three shared occlusion-silhouette materials (one per side);
   * - the hit-flash outline materials (one per side, VR-12), once they exist;
   * - the proxy boxes' per-side instance colours, once they exist.
   *
   * A copy rather than a write into `this.opts`: that object is the app's,
   * and the minimap was handed its `teamColors` array by reference.
   */
  setTeamColors(teamColors: [string, string, string], resolveColor: (paletteKey: string) => string): void {
    this.opts = { ...this.opts, teamColors, resolveColor };
    // L3: the team mask's slot colours (linear uniforms shared by every variant). `needsUpdate` makes
    // sure a material drawn twice in a row re-uploads; a colour-vision switch is this and nothing else.
    if (this.teamMaskSlots) {
      this.teamMaskSlots.set(teamColors);
      for (const team of this.vehicleTeamMaterials.values()) for (const m of team.variants()) m.needsUpdate = true;
    }
    SILHOUETTE_COLOR_KEY_BY_SIDE.forEach((key, slot) => {
      this.silhouetteMeshMaterials[slot].color.set(this.overlayColor(key, SILHOUETTE_FALLBACK_HEX_BY_SIDE[slot]));
    });
    for (const m of [this.smokeOutlineVehicleMaterial, this.smokeOutlineInfantryMaterial])
      m?.color.copy(this.silhouetteMaterialFor(this.viewer).color);
    // One hit-flash material per side since VR-12, each in its own side's colour.
    for (const [side, m] of this.fireLinkFlashMaterials) m.color.set(teamColors[colorSlot(side, this.viewer)]);
    this.proxyBoxes?.setTeamColors(teamColors);
  }

  /** GH-943 P3 (T5): the one writer of the team and smoke silhouette materials' `visible`: shown only while both the `overlays` and the
   *  `outline` layers are. Returns how many materials it wrote. */
  private writeSilhouetteVisibility(): number {
    const visible = !this.smokeOutlinesHidden && !this.outlineDebugHidden;
    let n = 0;
    for (const m of [...this.silhouetteMeshMaterials, this.smokeOutlineVehicleMaterial, this.smokeOutlineInfantryMaterial]) {
      if (m === null) continue;
      m.visible = visible;
      n++;
    }
    return n;
  }

  /** `flash`: the occlusion outline's own material with NO depth test, so
   *  the outline shows whether the target stands in the open or behind a
   *  wall. The first cut used an ordinary depth test, and a target behind a
   *  building then lost BOTH outlines for the flash -- the occlusion one was
   *  swapped away and the flash one failed the depth test. The stencil still
   *  punches the body's own footprint out, so it stays an outline. */
  private fireLinkFlashMat(side: number): THREE.MeshBasicMaterial {
    let m = this.fireLinkFlashMaterials.get(side);
    if (m === undefined) {
      // Polish VR-12: the TARGET's side, with the pulse's own fallback. It was
      // `teamColors[1]` for every target, so a friendly unit hit by enemy fire
      // flashed enemy red while its pulse ring was friendly.
      m = createMeshSilhouetteMaterial(this.opts.teamColors[colorSlot(side, this.viewer)]);
      m.depthTest = false;
      this.fireLinkFlashMaterials.set(side, m);
    }
    return m;
  }

  /** Puts the viewer's own units that stand in smoke onto a no-depth outline
   *  material (vehicles: the normal ring; infantry: the thinner one) and
   *  everyone else back on the shared one. +0 draw calls: the silhouette
   *  meshes draw every frame at band 6 (> smoke's 5). */
  private stepSmokeOutlines(): void {
    const st = this.sim.state;
    if (this.smokeOutlineVehicleMaterial === null || this.smokeOutlineInfantryMaterial === null) {
      const mk = (): THREE.MeshBasicMaterial => {
        const m = createMeshSilhouetteMaterial(this.silhouetteMaterialFor(this.viewer).color.getStyle());
        m.depthTest = false;
        m.visible = !this.smokeOutlinesHidden && !this.outlineDebugHidden;
        return m;
      };
      this.smokeOutlineVehicleMaterial = mk();
      this.smokeOutlineInfantryMaterial = mk();
      this.updateSilhouetteOutlineWidth();
    }
    const want = new Map<number, THREE.MeshBasicMaterial>();
    if (this.smokeOutlineOn) {
      const scan = (entities: Map<number, { root: THREE.Object3D }>, mat: THREE.MeshBasicMaterial): void => {
        for (const [id, e] of entities) {
          const level = this.sim.smokeAt(Math.floor(fx.toNumber(st.posX[id])), Math.floor(fx.toNumber(st.posY[id])));
          if (
            wearsSmokeOutline(
              st.alive[id], st.side[id], this.viewer, level,
              e.root.visible && !this.fireLinkFlashed.has(id),
              this.sim.unitTypes[st.typeIdx[id]].isAir === true
            )
          ) want.set(id, mat);
        }
      };
      scan(this.meshUnitEntities, this.smokeOutlineInfantryMaterial);
      scan(this.vehicleMeshEntities, this.smokeOutlineVehicleMaterial);
    }
    for (const [id, list] of this.smokeOutlined) {
      if (want.has(id)) continue;
      // A live hit flash owns the meshes: leave them be; the flash's own end
      // restores the plain material and the next step re-applies smoke.
      if (!this.fireLinkFlashed.has(id)) {
        const was = this.silhouetteMaterialFor(st.side[id]);
        for (const m of list) m.material = was;
        // GH-943 P3 (T5): the plain team silhouette is a LEGACY material; on node its twin draws from this frame (a no-op on legacy).
        for (const m of list) this.queueNodeAdoption(m);
      }
      this.smokeOutlined.delete(id);
    }
    for (const [id, mat] of want) {
      if (this.smokeOutlined.has(id)) continue;
      const root = this.meshUnitEntities.get(id)?.root ?? this.vehicleMeshEntities.get(id)?.root;
      if (!root) continue;
      const list: THREE.Mesh[] = [];
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !isSilhouette(mesh)) return;
        mesh.material = mat;
        list.push(mesh);
      });
      // GH-943 P3 (T5): the smoke outline is a LEGACY material; on node its twin draws from this frame (a no-op on legacy).
      this.queueNodeAdoption(root);
      this.smokeOutlined.set(id, list);
    }
  }

  /** `flash`: swaps a target's silhouette meshes onto the flash material for
   *  `HIT_FLASH_S` from the moment its round visibly lands, then back. The
   *  silhouette already draws every frame, so this is +0 draw calls. */
  private stepFireLinkFlashes(): void {
    if (this.fireLinkFlashes.length === 0 && this.fireLinkFlashed.size === 0) return;
    const st = this.sim.state;
    const now = this.fireLinkClockS;
    this.fireLinkFlashes = this.fireLinkFlashes.filter((f) => now < f.startS + HIT_FLASH_S && st.alive[f.target] === 1);
    const active = new Set<number>();
    for (const f of this.fireLinkFlashes) if (now >= f.startS) active.add(f.target);
    for (const [id, list] of this.fireLinkFlashed) {
      if (active.has(id)) continue;
      for (const { mesh, was } of list) mesh.material = was;
      // GH-943 P3 (T5): `was` is the plain team silhouette (LEGACY) for a unit that was in smoke; on node its twin draws from this frame.
      for (const { mesh } of list) this.queueNodeAdoption(mesh);
      this.fireLinkFlashed.delete(id);
    }
    for (const id of active) {
      if (this.fireLinkFlashed.has(id)) continue;
      const root = this.meshUnitEntities.get(id)?.root ?? this.vehicleMeshEntities.get(id)?.root;
      if (!root) continue;
      const mat = this.fireLinkFlashMat(st.side[id]);
      const list: { mesh: THREE.Mesh; was: THREE.Material | THREE.Material[] }[] = [];
      // A unit already on a smoke outline is handed to the flash: `was` is
      // the plain team silhouette (never the smoke material), and the smoke
      // step re-derives its state once the flash is over.
      const smoked = this.smokeOutlined.has(id);
      const plain = this.silhouetteMaterialFor(st.side[id]);
      this.smokeOutlined.delete(id);
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !isSilhouette(mesh)) return;
        list.push({ mesh, was: smoked ? plain : mesh.material });
        mesh.material = mat;
      });
      // GH-943 P3 (T5): the flash outline is a LEGACY material; on node its twin draws from this frame (a no-op on legacy).
      this.queueNodeAdoption(root);
      this.fireLinkFlashed.set(id, list);
    }
  }

  /** `this.opts.resolveColor(key)` if the app supplied one, `fallback`
   *  otherwise -- the identical optional-resolver shape `renderer.ts`'s own
   *  handful of `resolveColor`-through-a-ring-colour call sites already use
   *  (e.g. its tutorial-focus-ring block, `this.opts.resolveColor ? this
   *  .opts.resolveColor('vfx.tracer') : '#B8FF5A'`), not a new pattern. */
  private overlayColor(key: string, fallback?: string): string {
    return this.opts.resolveColor ? this.opts.resolveColor(key) : (fallback ?? paletteHex(key));
  }

  /**
   * Whether the preset allows ripples (`RenderQuality.rain.ripples`, R-8):
   * absent means "no opinion" and reads `high`'s (`rainQualityOf`), `false` is
   * `low`. Reduced motion is applied in `writeRippleAmp`.
   */
  private ripplesAllowed(): boolean {
    return rainQualityOf(this.opts.quality).ripples;
  }

  /**
   * The wet ground's per-frame uniforms (GH-871 P4 T4): the ripple clock and
   * the ripple amplitude. The clock is the SIM clock, `presentationSimMs`, never
   * `performance.now()` or accumulated `dtMs`: a repaint at zero elapsed time
   * (the visual gate's second photograph) reads the same time and moves no
   * ring, and a pause freezes them mid-ring. The amplitude is 0 when the preset
   * turns ripples off or the `ripples` layer is hidden (`ripplesDebugHidden`),
   * so the layer holds across the repaint. A dry ground has no such uniforms.
   */
  private writeRippleUniforms(alpha: number): void {
    if (!this.groundMat.wet) return;
    this.groundMat.uniforms.uRippleTimeSec.value = presentationSimMs(this.sim.tickCount, alpha) / 1000;
    this.writeRippleAmp();
  }

  /** The amplitude half of `writeRippleUniforms`, also what the `ripples`
   *  layer calls the moment its flag flips. */
  private writeRippleAmp(): void {
    if (!this.groundMat.wet) return;
    this.groundMat.uniforms.uRippleAmp.value =
      this.ripplesAllowed() && !this.ripplesDebugHidden && !this.reducedNow ? 1 : 0;
  }

  /**
   * The falling rain, once a frame (GH-871 P4 T8; R-7): builds the batch the first
   * time the terrain exists, re-bakes its height texture after every terrain
   * rebuild, then hands it the SIM clock, the camera and the pixel ratio.
   *
   * Built here, in `frame()`, not in the constructor (it reads the drawn ground)
   * and not in `init()` (the GL-free harnesses never call it, and the wetland
   * `scene` digest has to see the mesh): the first frame after `init` is
   * "after init" for the app. Only under `weather: 'rain'`; a preset with 0
   * drops (the last step of `RAIN_LADDER`) builds none. The time is
   * `presentationSimMs`, never `performance.now()` or `dtMs`: a repaint at zero
   * elapsed time reads the same uniforms and a pause freezes the rain mid-air.
   */
  private updateRain(alpha: number): void {
    if (this.opts.weather !== 'rain') return;
    if (this.rain === null) {
      const { drops } = rainQualityOf(this.opts.quality);
      if (drops <= 0 || this.retained.elevation === null) return;
      this.rain = new RainBatch(this.scene, {
        drops,
        mapWidth: this.sim.width,
        mapHeight: this.sim.height,
      });
      this.applyRainColours();
      this.rainHeightStale = true;
    }
    if (this.rainHeightStale) {
      const { elevation } = this.retained;
      const w = this.sim.width;
      const h = this.sim.height;
      this.rain.bakeHeights((x, z) => groundWorldY(elevation, w, h, x, z));
      this.rainHeightStale = false;
    }
    const simSec = presentationSimMs(this.sim.tickCount, alpha) / 1000;
    this.rain.update({
      simSec,
      // The same wind the foliage reads (GH-984 N1): its travelling gust under the camera's focus.
      gust: windGust(simSec, this.camera.x, this.camera.y, this.windDirX, this.windDirZ),
      view: {
        x: this.camera.x,
        y: this.camera.y,
        zoom: this.camera.zoom,
        width: this.cssWidth,
        height: this.cssHeight,
        windX: this.windDirX,
        windZ: this.windDirZ,
      },
      dpr: this.pixelRatio,
    });
    this.writeRainVisibility();
  }

  /**
   * The rain batch's visibility, written every frame. It consults
   * `rainDebugHidden` (the `rain` layer's flag), so a hide holds across the
   * gate's repaint, and reduced motion (`reducedNow`, R-9) stills it: the debug
   * flag and the motion preference are ANDed, so showing the layer never turns
   * the rain back on for a player who asked for no motion.
   */
  private writeRainVisibility(): void {
    if (this.rain === null) return;
    this.rain.mesh.visible = !this.rainDebugHidden && !this.reducedNow;
  }

  /**
   * The rain's two colours (GH-871 P4 T8; R-7): `overcast.0` for the streak and
   * `overcast.1` for the splash, linear, times the `hazeRadiance` of the lights
   * this scene is lit by -- the factor the haze tint and the water's sky take --
   * so rain sits at lit ground's scene-referred level. Under 0.9 on every
   * preset (`RAIN_COLOUR_CEILING`), so it never blooms and `hdr-gains.ts` has no
   * entry for it. Called once, when the batch is built.
   */
  private applyRainColours(): void {
    if (this.rain === null) return;
    const k = hazeRadiance(
      this.resolvedLights.sunIntensity,
      this.resolvedLights.direction.y,
      this.resolvedLights.hemiIntensity
    );
    this.rain.setColors(
      rainColour(hexToLinear(this.overlayColor(RAIN_STREAK_KEY)), k),
      rainColour(hexToLinear(this.overlayColor(RAIN_SPLASH_KEY)), k)
    );
  }

  /**
   * L1 (GH-943): hand a template's materials to the environment registry, each under the
   * class its producer tagged it with, else `fallback`. A no-op while the flag is off, so
   * the call sites cost nothing and change nothing on main.
   */
  private adoptEnvironment(materials: readonly THREE.Material[], fallback: EnvClass): void {
    this.environment?.adopt(materials, fallback);
  }

  /**
   * A mesh template's materials, and a civilian's looks as they are forged (`CivilianTintTable.onForge`: a look is made on its
   * first use, long after this call, so it is adopted the moment it exists, not in a batch now).
   */
  private adoptTemplateEnvironment(t: MeshUnitTemplate): void {
    this.adoptEnvironment(meshTemplateEnvMaterials(t), 'unitDielectric');
    if (t.civilianTint !== undefined) t.civilianTint.onForge = (made) => this.adoptEnvironment(made, 'unitDielectric');
  }

  /**
   * The wet ground's two palette colours (GH-871 P4 T4): `uWetSky`, the water's
   * sky, is `overcast.0` linear x the `hazeRadiance` of the lights this scene is
   * lit by (the very factor `applyHaze` scales the haze tint with), and
   * `uWetRim`, the bank, is `mud.3` linear. Linear, through `hexToLinear`, like
   * every colour uniform here. Called once, after the lights are resolved; a
   * dry ground has neither uniform.
   */
  private applyWetUniforms(): void {
    if (!this.groundMat.wet) return;
    const k = hazeRadiance(
      this.resolvedLights.sunIntensity,
      this.resolvedLights.direction.y,
      this.resolvedLights.hemiIntensity
    );
    const [r, g, b] = hexToLinear(this.overlayColor(RAIN_SUN_KEY));
    (this.groundMat.uniforms.uWetSky.value as THREE.Vector3).set(r * k, g * k, b * k);
    (this.groundMat.uniforms.uWetRim.value as THREE.Vector3).fromArray(hexToLinear(this.overlayColor('mud.3')));
  }

  /**
   * The puddle-reflectance A/B's only door (GH-871 P4, R-12): writes the two
   * authored reflectances, `puddle` (roads) and `marsh`. On the
   * CONCRETE class only -- never on the `Renderer` interface, never in `api.ts`,
   * no flag reaches a player -- the `debugPreBloomLuminance` precedent;
   * `ground:capture` calls it. A value outside 0..1 throws (it is not a
   * reflectance); a dry ground has neither uniform and the call does nothing.
   */
  debugSetWetTuning(tuning: { puddle?: number; marsh?: number }): void {
    for (const [name, v] of Object.entries(tuning)) {
      if (!Number.isFinite(v) || (v as number) < 0 || (v as number) > 1) {
        throw new Error(`debugSetWetTuning: ${name} must be a reflectance in 0..1, got ${String(v)}`);
      }
    }
    if (!this.groundMat.wet) return;
    if (tuning.puddle !== undefined) this.groundMat.uniforms.uPuddleReflect.value = tuning.puddle;
    if (tuning.marsh !== undefined) this.groundMat.uniforms.uMarshReflect.value = tuning.marsh;
  }

  /** GH-2048: the sun's shadow, switched off or back on for the unit value gate (`tools/src/perf/value-census.ts`), so the body
   *  reading sees no cast shadow and a second reading with it on reports the shadow apart. A FLAG `frame()` consults, not a bare
   *  write (nothing re-asserts `castShadow` today; the flag is what keeps it so). On the CONCRETE class only, never on `Renderer`;
   *  presentation only. Returns the sun's `castShadow` as it now stands. Switching it recompiles the lit programs once. */
  debugSetSunShadows(on: boolean): boolean {
    this.sunShadowsDebugOff = !on;
    this.sceneLights.sun.castShadow = on;
    return this.sceneLights.sun.castShadow;
  }

  /**
   * GH-2048: the unit value gate's constructed failing input (`value-census.ts --tint`). Replaces every unit mesh's material
   * with one flat, unlit grey at a LINEAR level, so the harness can drive each unit's rendered luminance onto the ground's and
   * check the gate reads it as no step at all. `levels`: a number for every unit, a map keyed by entity id for one level a unit
   * (an entity it names no level for is left as it was), or `null` to put every original material back.
   *
   * Every route a unit's material takes is covered because the swap is on the MESH, not on a material: a template's shared
   * material, a per-entity clone (running gear, wounded lift, civilian tint, team mark), a skinned figure, and the swarm's
   * instanced bodies. The occlusion silhouette meshes are left alone (the harness hides that layer). Entities that appear
   * after the call are not tinted. Legacy backend only (the node twins are built once, at adoption). On the CONCRETE class
   * only, never on `Renderer`; presentation only. Returns the number of meshes it wrote (or restored).
   */
  debugTintUnits(levels: number | ReadonlyMap<number, number> | null): number {
    if (this.nodeWanted) throw new Error('debugTintUnits: legacy only (a node twin is built once, at adoption)');
    let touched = 0;
    for (const [mesh, was] of this.unitTintWas) {
      mesh.material = was;
      touched++;
    }
    this.unitTintWas.clear();
    for (const m of this.unitTintMaterials) m.dispose();
    this.unitTintMaterials = [];
    if (levels === null) return touched;
    for (const level of typeof levels === 'number' ? [levels] : levels.values()) {
      if (!Number.isFinite(level) || level < 0) throw new Error(`debugTintUnits: a level must be a linear grey 0..1 or more, got ${String(level)}`);
    }
    const made = new Map<number, THREE.MeshBasicMaterial>();
    const materialFor = (level: number): THREE.MeshBasicMaterial => {
      let m = made.get(level);
      if (m === undefined) {
        m = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(level, level, level, THREE.LinearSRGBColorSpace) });
        m.name = 'rl-value-gate-tint';
        made.set(level, m);
        this.unitTintMaterials.push(m);
      }
      return m;
    };
    const swap = (mesh: THREE.Mesh, level: number): void => {
      if (!this.unitTintWas.has(mesh)) this.unitTintWas.set(mesh, mesh.material);
      mesh.material = materialFor(level);
      touched++;
    };
    for (const entities of [this.meshUnitEntities, this.vehicleMeshEntities] as const) {
      for (const [id, entity] of entities) {
        const level = typeof levels === 'number' ? levels : levels.get(id);
        if (level === undefined) continue;
        entity.root.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh && !isSilhouette(mesh)) swap(mesh, level);
        });
      }
    }
    // The swarm's bodies are one InstancedMesh a batch, not an entity each: they take the number, or the map's mean.
    const swarmLevel = typeof levels === 'number' ? levels : levels.size === 0 ? undefined : [...levels.values()].reduce((a, v) => a + v, 0) / levels.size;
    if (swarmLevel !== undefined) for (const batch of this.swarmBatches.values()) swap(batch.bodies, swarmLevel);
    return touched;
  }

  /**
   * The rain rim's calibration knob (GH-871 P4 PR 914): writes the ONE shared gain
   * uniform every KDF figure's rim material reads (`units/rain-rim.ts`), so a single
   * call moves every figure on screen. On the CONCRETE class only -- never on the
   * `Renderer` interface, never in `api.ts`, no flag reaches a player -- the
   * `debugSetWetTuning` precedent; `ground:capture --rim=` calls it and repaints at
   * zero elapsed time. A non-finite or negative gain throws. A renderer that does not
   * rain builds no rim material, so the write moves nothing on it (`debugRainRim().built`
   * says so, and the tool fails loud on it).
   */
  debugSetRainRim(gain: number): void {
    setRainRimGain(gain);
  }

  /**
   * The wet-ground cost run's door (GH-871 cheap-wet follow-up): recompiles the wet ground with
   * another `WetProgram` (its own cache key) so `perf:fx` can time one program against another on a
   * live page. On the CONCRETE class only, like `debugSetWetTuning`; a dry ground throws.
   */
  debugSetWetProgram(p: WetProgram): void {
    this.groundMat.setWetProgram(p);
  }

  /**
   * SPIKE (`&antitile`): the cost run's door. Recompiles the LEGACY ground with or without the hex-tiled slot taps, so one live page
   * can time the programs interleaved; `skip: false` is the all-fifteen-taps arm. On the concrete class only, like `debugSetWetProgram`. A node boot throws: its twin is
   * built once at adoption from the owner's flag, and a door that recompiled only the legacy object would time nothing.
   */
  debugSetAntiTile(on: boolean, skip = true): void {
    if (this.nodeWanted) throw new Error('debugSetAntiTile: legacy only (the node twin is built once, at adoption)');
    this.groundMat.setAntiTile(on, skip);
  }

  /** SPIKE: whether the ground's slot taps are hex-tiled now. */
  debugAntiTile(): boolean {
    return this.groundMat.antiTile;
  }

  /** The wet program the ground compiles now, or null on a dry ground. */
  debugWetProgram(): WetProgram | null {
    return this.groundMat.wet ? this.groundMat.wetProgramNow : null;
  }

  /**
   * The readability sweep's door (GH-871 cheap-wet follow-up): writes every knob of the KDF rain
   * treatment (rim gain and power, the albedo exposure and the contrast gamma) into
   * the ONE shared uniform set, so a single call moves every figure on screen. Concrete class only,
   * like `debugSetRainRim`; `ground:capture --read=` calls it.
   */
  debugSetRainRead(p: RainRead): void {
    setRainRead(p);
  }

  /** The knobs the KDF figure shaders read now (the EFFECTIVE values: gain 0, exposure and contrast 1 while the `unit-surface` layer is off), and whether a rim material exists. */
  debugRainRead(): RainRead & { built: boolean } {
    return { ...rainReadNow(), built: this.opts.weather === 'rain' && rainRimCloneCount() > 0 };
  }

  /** GH-1403: the team ring's dusk gain, the capture tool's A/B knob (1 is today's ring). Concrete class only. Throws on
   *  a non-finite or non-positive gain. Takes effect at the next frame (the ring's colour is rewritten every frame). */
  debugSetTeamRingGain(gain: number): void {
    if (!Number.isFinite(gain) || gain <= 0) throw new Error(`team ring gain must be a finite number > 0, got ${String(gain)}`);
    this.teamRingGain = gain;
  }

  /** The team ring gain in force now. */
  debugTeamRingGain(): number {
    return this.teamRingGain;
  }

  /**
   * GH-1403: the dusk figure read's sweep door (`dusk-read.ts`): writes every knob into the dusk flavour's ONE shared
   * uniform set, so one call moves every figure on screen. Concrete class only, like `debugSetRainRead`;
   * `tools/src/perf/dusk-read-captures.ts` calls it. A renderer that did not opt in has no dusk material, and the write
   * reaches nothing (`debugDuskRead().built` says so).
   */
  debugSetDuskRead(p: RainRead): void {
    setDuskRead(p);
  }

  /** The knobs the dusk figure shaders read now (effective, like `debugRainRead`), and whether a dusk read material exists. */
  debugDuskRead(): RainRead & { built: boolean } {
    return { ...duskReadNow(), built: this.duskRead && duskReadCloneCount() > 0 };
  }

  /** What the rim shaders read now: the effective `gain` (0 while the `unit-surface` debug layer is off), the
   *  `wanted` gain the knob holds, the `power`, and whether this renderer has built at least one rim material. */
  debugRainRim(): { gain: number; power: number; wanted: number; built: boolean } {
    const now = rainRimNow();
    return {
      gain: now.gain,
      power: now.power,
      wanted: now.wanted,
      built: this.opts.weather === 'rain' && rainRimCloneCount() > 0,
    };
  }

  /**
   * Hands the fog pass its haze (ground plan 2, Task 9; N-18, R-13): the
   * preset's own haze key where it names one (dusk's `dust.1`), otherwise
   * the theme's tone (`TerrainTones.haze`); in linear, like every colour
   * uniform here, then scaled by `hazeRadiance` of the lights this scene is
   * lit by, so it sits at lit ground's scene-referred level on the
   * pre-tone-map target. Called when the pass is built and again on every
   * terrain rebuild, which is where the reference level's input is in hand.
   * A no-op before `init()`.
   */
  private applyHaze(): void {
    if (this.fogPass === null) return;
    const p = this.lightPreset;
    // Under rain the haze takes the rain's key and far (R-2), whatever the
    // preset or the theme says; `lightOverride` reaches it through the lights.
    const rain = this.rainSettings;
    const hazeKey = rain !== null ? rain.hazeKey : p.hazeKey;
    const hex = hazeKey !== null ? this.overlayColor(hazeKey) : this.opts.terrainTones.haze;
    const [r, g, b] = hexToLinear(hex);
    const k = hazeRadiance(
      this.resolvedLights.sunIntensity,
      this.resolvedLights.direction.y,
      this.resolvedLights.hemiIntensity
    );
    this.fogPass.setHaze({ tint: [r * k, g * k, b * k], far: rain !== null ? rain.hazeFar : p.hazeFar, refLevel: this.hazeRefLevel });
  }

  /** The fog pass, built the way `init()` builds it. Under rain the low-lying
   *  haze is 0.10 (`RAIN_HAZE_LOW`, a compile-time option); otherwise the pass
   *  is built with no option at all and its source is today's. A method so a
   *  GL-free test (`tools/src/theme-identity.test.ts`) builds the same pass. */
  private createFogPass(): FogOfWarPass {
    const rain = this.rainSettings;
    return new FogOfWarPass(
      this.shroud.texture,
      this.sim.width,
      this.sim.height,
      rain === null ? undefined : { hazeLow: rain.hazeLow }
    );
  }

  /** A dawn or dusk preset as lights: its sun direction (`sunDirectionFor`),
   *  its sun and sky keys through `overlayColor`, and the bounce every preset
   *  shares (N-21). `day` never comes through here -- see the constructor. */
  private presetLights(p: LightPreset): ResolvedLights {
    const [x, y, z] = sunDirectionFor(p);
    return {
      direction: new THREE.Vector3(x, y, z),
      sunHex: this.overlayColor(p.sunKey, p.sunFallback),
      sunIntensity: p.sunIntensity,
      skyHex: this.overlayColor(p.skyKey, p.skyFallback),
      bounceHex: this.overlayColor(BOUNCE_KEY, DAY_LIGHTS.bounceHex),
      hemiIntensity: p.hemiIntensity,
    };
  }

  /**
   * Whether entity `i` gets a range envelope FILL at all: alive, carrying a
   * weapon, and that weapon having an effective range to fill out to.
   *
   * ONE predicate rather than the same conditions written twice, because the
   * ring block both COUNTS the envelopes it is about to draw -- which is what
   * picks the fill's per-unit alpha (`rangeFillAlphaFor`) -- and then draws
   * them. Counting by one rule and drawing by another dims every other unit's
   * fill by the share of a unit that then contributes none, and it would read
   * as a tuning problem rather than as a mismatch.
   *
   * The effective-range clause is in here for that reason and not because
   * anything shipped needs it: all 29 `weapons[0]` in `data/units/` declare a
   * non-zero `effectiveRange` today, so this moves no pixel. It is the third
   * condition the DRAW side already had, brought to the side that counts.
   *
   * An id past `snapshottedCount` has no position copy yet (spawned since
   * the last snapshot); the app can still select one -- select-all walks
   * the live `sim.entityCount` -- and its envelope would be drawn at world
   * (0, 0). Not drawn until the next snapshot, like the unit itself.
   */
  /** GH-34: the tiles the building unit `i` is garrisoned in adds to its reach (that structure type's own `garrison_range_bonus`,
   *  PR 1243), or null when it is not in one. Read from the sim's public state; presentation only. */
  private garrisonBonusTiles(i: number): number | null {
    const s = this.sim.state.garrisonedIn[i];
    if (!(s >= 0)) return null;
    return fx.toNumber(this.sim.structureTypes[this.sim.structures.typeIdx[s]].garrisonRangeBonus);
  }

  private drawsEnvelope(i: number): boolean {
    const st = this.sim.state;
    if (i >= this.snapshottedCount || st.alive[i] === 0) return false;
    // In a versus room a selected hostile shows no range envelope (§5.1).
    if (this.versus && !isOwnSide(st.side[i], this.fogViewer)) return false;
    const type = this.sim.unitTypes[st.typeIdx[i]];
    if (type.weapons.length === 0) return false;
    return fx.toNumber(type.weapons[0].effectiveRange) > 0;
  }

  /** GH-346: one observed hostile's contact mark (`units/contact-marks.ts`),
   *  over its head with a dark halo under it; `unknown` while only suspected. */
  private pushContactMark(
    anchor: readonly [number, number, number],
    type: Sim['unitTypes'][number],
    r: number,
    side: number,
    contactLevel: number,
    scale: number
  ): void {
    const cls = RING_CLASS_OVERRIDE[type.id] ?? ringClassOf(type);
    const shape = contactShapeOf(cls, contactLevel);
    const h = CONTACT_MARK.halfPx * scale;
    const at = billboardPoint(anchor, 0, r + CONTACT_MARK.liftPx * scale);
    const halo = this.overlayColor(WORLD_HALO_COLOR_KEY);
    const team = this.opts.teamColors[colorSlot(side, this.viewer)] ?? this.overlayColor('team.hostile');
    for (const t of contactHaloTriangles(shape, h, CONTACT_MARK.haloPx * scale)) this.overlayBatch.triangle(at, t, halo, CONTACT_MARK.haloAlpha);
    for (const t of contactTriangles(shape, h)) this.overlayBatch.triangle(at, t, team, 1);
  }

  /** The shared occlusion-silhouette material for `side` -- one of three for
   *  the whole scene, not one per unit. See `silhouetteMeshMaterials`' own
   *  field doc comment. */
  private silhouetteMaterialFor(side: number): THREE.MeshBasicMaterial {
    return this.silhouetteMeshMaterials[silhouetteSideIndex(side, this.viewer)];
  }

  /**
   * Retunes every occlusion outline to the camera's current zoom, once per
   * frame, just before `render`.
   *
   * The outline is a fixed number of SCREEN pixels wide at every zoom (see
   * `silhouette.ts`'s `SILHOUETTE_OUTLINE_PX` for why world units are the
   * wrong choice against `main.ts`'s 0.35..2.5 clamp), and neither path can
   * work that out for itself: a mesh silhouette is a child of a unit and
   * never sees the camera, and a billboard's is an `InstancedMesh` with no
   * per-frame CPU work of its own by design. Three material writes plus one
   * per unit-type instancer, all of them a single uniform assignment.
   */
  private updateSilhouetteOutlineWidth(): void {
    const zoom = this.camera.zoom;
    setSilhouetteOutlineZoom(this.silhouetteMeshMaterials, zoom);
    if (this.smokeOutlineVehicleMaterial) setSilhouetteOutlineZoom([this.smokeOutlineVehicleMaterial], zoom);
    if (this.smokeOutlineInfantryMaterial)
      setSilhouetteOutlineZoom([this.smokeOutlineInfantryMaterial], zoom, infantrySmokeOutlinePx(zoom, SILHOUETTE_OUTLINE_PX));
    for (const m of this.fireLinkFlashMaterials.values()) {
      setSilhouetteOutlineZoom([m], zoom);
      const w = (m.userData as Record<string, { value: number } | undefined>)[SILHOUETTE_OUTLINE_UNIFORM_KEY];
      if (w) w.value *= HIT_FLASH_WIDTH_SCALE;
    }
  }

  /**
   * Phase C: every unit overlay named in the task brief's own "Scope" list
   * -- selection rings, HP bars, suppression bars, control-group badges,
   * the garrison hover highlight, order markers, and the tutorial focus
   * ring. Ported from `renderer.ts`'s single per-entity unit loop
   * (`renderer.ts:1898` onward) and its trailing per-frame passes, in the
   * same relative order those appear there, so a reader diffing the two can
   * follow along section by section.
   *
   * A SEPARATE per-entity loop from `updateUnits`, deliberately, rather than
   * folded into it: `updateUnits` skips a mesh-unit-typed entity outright
   * (`meshUnitTemplates.has(type.id)` `continue`, before it ever builds an
   * `EntityFrame`) because that type draws through `updateMeshUnits`
   * instead -- but Pixi draws an HP bar/selection ring for EVERY alive,
   * visible unit regardless of which draw path its body takes, and so does
   * this method. Folding overlay computation into `updateUnits`'s own loop
   * would silently drop overlays for exactly the units the mesh path draws
   * -- every rigged type, by default, on `three`, under any URL but
   * `&nomesh`.
   *
   * `frameN` increments once per call, mirroring `PixiRenderer.frameN`
   * (`renderer.ts`'s own `this.frameN++`, top of `frame()`) -- every pulsing
   * overlay below (`Math.sin(this.frameN * k)`) reads it exactly the way
   * Pixi's own do.
   */
  private updateOverlays(alpha: number): void {
    this.frameN++;
    const census = this.overlayCensus;
    census.envelopes = 0;
    census.routes = 0;
    census.destinations = 0;
    census.orderMarkers = 0;
    this.overlayBatch.beginFrame();
    this.zoneBand.beginFrame();
    this.numeralBatch.beginFrame();
    this.chevronBatch.beginFrame();
    this.selectionRing.beginFrame();
    this.teamRing.beginFrame();
    this.woundRing.beginFrame();
    const markScale = contactScale(this.camera.zoom);

    const st = this.sim.state;
    const n = this.snapshottedCount;
    // WP-P3 (PA-09, `units/group-overlays.ts`): the selection's primary
    // carries the one range envelope, and -- only when more than one unit is
    // selected -- wears its ground ring lightened so it reads apart from the
    // rest. A single selection keeps the plain team ring.
    const isDrawn = (i: number): boolean => i < n && st.alive[i] === 1;
    const primary = selectionPrimary(this.selection, (i) => this.drawsEnvelope(i), isDrawn);
    let selectedDrawn = 0;
    for (const i of this.selection) if (isDrawn(i)) selectedDrawn++;
    const groupPrimary = selectedDrawn > 1 ? primary : -1;
    const elevation = this.retained.elevation;
    const width = this.sim.width;
    const height = this.sim.height;

    for (let i = 0; i < n; i++) {
      if (st.alive[i] === 0) continue;
      const side = st.side[i];
      const ix = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
      const iy = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
      // Anyone who isn't ours draws only while actually observed -- the
      // identical fog gate `updateUnits`'s own per-entity loop applies
      // (that method's own top comment, "Task B4.2: a non-player unit is
      // now skipped..."), ported here separately because this loop is
      // separate (see this method's own top comment for why).
      if (!isOwnSide(side, this.fogViewer) && !this.isVisible(ix, iy)) continue;
      // GH-681: nor for a buried unit, own or not -- no body, no bar, no ring.
      if (st.tunnelIn[i] >= 0) continue;

      const type = this.sim.unitTypes[st.typeIdx[i]];
      const r = unitOverlayRadiusPx(type.isSoft);

      // Ground/garrison lift: the same two facts `updateUnits` folds into
      // `EntityFrameInput`'s `roofPx` (`resolveRoofPx`, that method's own
      // "garrison roof placement" section) -- recomputed here rather than
      // read back from `EntityFrame` because that struct carries no entity
      // id to re-associate it with (`frame-state.ts`'s own `EntityFrame`
      // has no `entityId` field), and because a mesh-unit-typed entity, per
      // this method's own top comment, never gets one built at all.
      let groundY = groundWorldY(elevation, width, height, ix, iy);
      const inside = st.garrisonedIn[i];
      if (inside >= 0) {
        const sType = this.sim.structureTypes[this.sim.structures.typeIdx[inside]];
        // The type's own roof height: the per-sheet `roofTopPx` that could
        // override it went with the structure sprites (WP-A3.3), and was
        // never loaded on the mesh path anyway.
        groundY += sType.heightPx * WORLD_Y_PER_LIFT_PIXEL;
      }
      const anchor: [number, number, number] = [ix, groundY, iy];

      // Air-lift shadow -- renderer.ts's own comment: "An airborne unit gets
      // a shadow on the tile it actually occupies. Without it the lift...
      // just reads as a sprite drawn in the wrong place; with it, the gap is
      // the altitude and the shadow says which tile the sim is really
      // using." Drawn at GROUND level (`anchor`, before `updateUnits`'
      // separate world-Y air lift is applied to the body itself -- see
      // `frame-state.ts`'s own `isAir` doc comment for why that lift is a
      // real world-Y offset here, not a screen-pixel one), a few pixels
      // below the unit's own feet, exactly like Pixi's `sy + 3`.
      if (type.isAir) {
        // Pixi's own `bodyAlpha`: full for the player's own units, faded by
        // contact level otherwise (`renderer.ts:1984-1988`). Recomputed here
        // rather than shared with `updateUnits`' identical value -- this is
        // a separate per-entity loop (this method's own top comment) with no
        // `EntityFrame` to read it back from.
        let bodyAlpha = 1;
        if (!isOwnSide(side, this.viewer)) {
          const lvl = this.sim.contactLevel(this.viewer, i);
          bodyAlpha = lvl === 2 ? 1 : lvl === 1 ? 0.65 : 0.35;
        }
        // GH-698: an aircraft's lift shadow fades with its own descent
        // (`airLiftFrac`), so a landed Yanshuf -- or, since #706 §3.5, a
        // forced-landed gunship -- is not drawn over a gap shadow. AIRBORNE
        // reads exactly 1, so an air unit that never lands is unchanged.
        bodyAlpha *= airLiftFrac(this.sim.state.airState[i], this.sim.state.airTimer[i], alpha);
        const shadowR = r * 0.7 + 2;
        this.overlayBatch.ellipseFan(
          billboardPoint(anchor, 0, -3),
          shadowR,
          shadowR / 2,
          this.overlayColor(AIR_SHADOW_COLOR_KEY),
          0.28 * bodyAlpha
        );
      }
      // Ground units get a real shadow from the lit scene's own shadow map
      // (Task 9 -- every unit mesh casts one) instead of a second, synthetic
      // one here; the opaque single-colour blob this `else` branch used to
      // push (`./unit-shadows.ts`, deleted) is now a redundant, wrong-looking
      // shadow next to the real one.

      // HP bar (A4, GH-186): only for a unit that is damaged, selected or
      // hovered -- `hoverEntity` is the hostile hover, `rangeRingPreview`
      // the friendly one. Fill colours are unchanged; the 1 px frame is new.
      const selected = this.selection.includes(i);
      if (hpBarVisible(st.hp[i], type.hp, selected, i === this.hoverEntity, i === this.rangeRingPreview)) {
        const halfW = HP_BAR.widthPx / 2;
        const top = -(r + 10);
        const bottom = top + HP_BAR.heightPx;
        const hpRatio = Math.max(0, fx.toNumber(st.hp[i]) / fx.toNumber(type.hp));
        const bgColor = this.overlayColor(HP_BG_COLOR_KEY);
        this.overlayBatch.rect(
          anchor,
          -halfW - HP_BAR.framePx,
          top - HP_BAR.framePx,
          halfW + HP_BAR.framePx,
          bottom + HP_BAR.framePx,
          bgColor,
          HP_BAR.frameAlpha
        );
        this.overlayBatch.rect(anchor, -halfW, top, halfW, bottom, bgColor, 0.8);
        if (hpRatio > 0) {
          this.overlayBatch.rect(
            anchor,
            -halfW,
            top,
            -halfW + HP_BAR.widthPx * hpRatio,
            bottom,
            this.overlayColor(hpBarColorKey(hpRatio, isOwnSide(side, this.viewer)), HP_BAR_FALLBACK),
            1
          );
        }
      }

      // Suppression bar -- renderer.ts: `g.rect(sx - 12, sy - r - 6, 24 *
      // supp, 3).fill('#FFB43C')`, only once supp clears the same 0.02 floor
      // Pixi uses. Since pass C2/C4 (P4) it draws only for a unit that is
      // selected or hovered: unselected, the posture carries suppression
      // (the lean, the `pinned` huddle), and an always-on bar over every
      // suppressed unit was a status mark in the world.
      const supp = Math.min(1, fx.toNumber(st.suppression[i]));
      if (supp > 0.02 && suppressionBarVisible(selected, i === this.hoverEntity, i === this.rangeRingPreview)) {
        this.overlayBatch.rect(
          anchor,
          -12,
          -(r + 6),
          -12 + 24 * supp,
          -(r + 3),
          this.overlayColor(SUPPRESSION_COLOR_KEY),
          1
        );
      }

      // The 3 px mobility (grey) and firepower (dark red) kill pips are
      // retired (pass C2/C4, P4): unreadable at gameplay zoom, and a status
      // mark in the world. A damaged vehicle trails smoke now
      // (`updateDamageSmoke`), and WHICH damage it is reads on the chip and
      // the card.

      // Control-group colour -- the badge's. Every selected ring, the ground
      // one and the flat fallback below, is TEAM colour (A4 Q1, G-MOCK; VR-34).
      const grp = this.unitGroup[i];
      const groupColor =
        grp > 0 && this.opts.groupColors.length > 0 ? this.opts.groupColors[(grp - 1) % this.opts.groupColors.length] : '';
      const accentDefault = this.overlayColor(OVERLAY_ACCENT_COLOR_KEY);

      // GH-346: a faint team ring under every unselected unit standing on
      // open ground (a garrisoned one has a building over it), and a
      // shape-coded contact mark over every observed hostile -- this loop
      // has already skipped any hostile the player does not observe.
      // GH-707: a man DOWN (or stabilised) wears the wounded ring instead of the faint team ring.
      // Not while carried (his body is hidden) and not in a building (no ground to stand it on).
      let woundRung = false;
      if (!this.woundedReadHidden && inside < 0 && st.carriedBy[i] < 0) {
        const read = bleedFractionOf(this.sim, i);
        if (read !== null) woundRung = this.pushWoundRing(i, type, ix, iy, side, read);
      }
      if (!selected && inside < 0 && !woundRung) this.pushSelectionRing(i, type, ix, iy, side, this.teamRing, 1);
      if (isHostileSide(side, this.viewer)) this.pushContactMark(anchor, type, r, side, this.sim.contactLevel(this.viewer, i), markScale);

      // Selection ring (A4, GH-186): on the ground, in team colour, for a
      // unit standing on it. The old flat billboard ellipse -- renderer.ts:
      // `g.ellipse(sx, sy + 2, r + 7, (r + 7) / 2).stroke({ width: 2, ... })`
      // -- stays for exactly two cases: a garrisoned unit, whose ring belongs
      // on the ROOF it stands on (Q7), and a ring the batch refused (full, or
      // an unusable axis). It wears the SAME colour the ground ring does
      // (VR-34): it used to take the control group's colour, or tracer lime
      // with no group, so a unit's "selected" changed colour the moment it
      // stepped into a building. The group is still told by the badge.
      const ringSlot = colorSlot(side, this.viewer);
      const ringHex = i === groupPrimary ? primaryRingHex(this.opts.teamColors[ringSlot]) : this.opts.teamColors[ringSlot];
      if (selected && (inside >= 0 || !this.pushSelectionRing(i, type, ix, iy, side, this.selectionRing, SELECTED_RING_SCALE, ringHex))) {
        const ringCenter = billboardPoint(anchor, 0, -2);
        this.overlayBatch.ellipseRing(ringCenter, r + 7, (r + 7) / 2, 2, ringHex, 1);
      }

      // Control-group badge: a disc in the group's colour with its numeral
      // on top, in two batches (units/overlays.ts's top comment says why).
      // WP-P4 (PA-18): the numeral used to draw UNDER the disc
      // (`BADGE_NUMERAL_RENDER_ORDER` was 1.5, the disc's tier is 4), so the
      // badge was a blank lime blob at every zoom. It now draws above it,
      // a size up, and the disc wears the `shadow.1` halo every ring in the
      // world vocabulary wears (#364), so a pale disc holds its edge on
      // pale sand. The disc's own size is unchanged.
      if (grp > 0) {
        const badgeCenter = billboardPoint(anchor, -(r + 4), r + 4);
        const haloR = GROUP_BADGE_RADIUS_PX + GROUP_BADGE_HALO_PX;
        this.overlayBatch.ellipseFan(badgeCenter, haloR, haloR, this.overlayColor(WORLD_HALO_COLOR_KEY), 0.85);
        this.overlayBatch.ellipseFan(
          badgeCenter,
          GROUP_BADGE_RADIUS_PX,
          GROUP_BADGE_RADIUS_PX,
          groupColor || accentDefault,
          1
        );
        this.numeralBatch.push(badgeCenter, 0, 0, GROUP_NUMERAL_W_PX, GROUP_NUMERAL_H_PX, grp);
      }

      // Veterancy chevron (spec §4.7): top-right, opposite the group badge, one quad
      // from a three-cell atlas. Reads the sim's own stripe count; the card and the
      // board show the same number in the same colour.
      const stripes = st.veterancy[i];
      if (isOwnSide(st.side[i], this.viewer) && stripes > 0) {
        this.chevronBatch.push(billboardPoint(anchor, r + 4, r + 4), 0, 0, 12, 12, stripes);
      }
    }
    // The ground rings pushed above, drawn in one call -- or none, and hidden,
    // when nothing on open ground is selected.
    this.selectionRing.endFrame(this.camera.zoom);
    this.teamRing.endFrame(this.camera.zoom);
    this.woundRing.endFrame(this.camera.zoom);
    // The pulse reads the SIM clock (a paused game holds it), and reduced motion holds a steady ring.
    this.woundRing.setClock(presentationSimMs(this.sim.tickCount, alpha) / 1000, this.opts.reducedMotion?.() !== true);

    // Building status: an integrity bar once a building has been hit --
    // renderer.ts's own comment: "you should be able to see that a house is
    // held and how close it is to coming down." Who holds it is the banner
    // on its wall since 2026-10-14 (`updateGarrisonBanners`), and how many
    // are inside is the HUD's ("2 / 4 inside"); the held badge that drew a
    // house glyph and a pip per man here is retired.
    // `footprintCentre` (already this file's own choice for the garrison
    // hover affordance below) anchors the bar -- the
    // SAME point Pixi's `fx.toNumber(str.cx[s])`/`cy[s]` resolves to for a
    // rectangular footprint (that function's own doc comment has the
    // algebra), chosen over reading `str.cx`/`cy` directly so this loop's
    // anchor and the hover affordance's anchor for the SAME structure never
    // disagree.
    {
      const str = this.sim.structures;
      for (let s = 0; s < this.sim.structureCount; s++) {
        if (str.alive[s] === 0) continue;
        const stype = this.sim.structureTypes[str.typeIdx[s]];
        const { fx: scx, fy: scy } = footprintCentre(this.sim, s);
        const groundYs = groundWorldY(elevation, width, height, scx, scy);
        const structAnchor: [number, number, number] = [scx, groundYs, scy];
        // The type's own `heightPx`. A sheet's `badgeTopPx` used to override
        // it; the structure sprites are retired (WP-A3.3), and on the mesh
        // path it was never loaded.
        const badgeTopPx = stype.heightPx;
        const topUp = badgeTopPx + 12; // Pixi's `top = by - badgeTopPx - 12`

        // Integrity bar -- renderer.ts: `g.rect(bx - 16, top, 32, 4)` (bg)
        // then the same rect scaled by `ratio` (fill), only once damaged.
        const ratio = str.maxHp[s] > 0 ? str.hp[s] / str.maxHp[s] : 1;
        // Whose side the building is on, for the integrity bar (VR-03: the
        // player's own never fills enemy red): the first living occupant's
        // side, else hostile. -1 is "no side found", which every viewer reads
        // as hostile (`colorSlot` slot 1, never `isOwnSide`).
        const holder = this.structureHolder(s);
        const friendlyStructure = this.structureIsOwn(s, holder);
        // N1b task 13 (R-N14 leak 1): a versus seat is not shown how damaged
        // a hostile building it cannot see is. `structureInSight` is asked
        // only in a room; single-player answers true without it, so every
        // campaign bar draws exactly as before.
        if (ratio < 0.999 && structureBarVisible(this.versus, friendlyStructure, this.versus && this.structureInSight(s))) {
          this.overlayBatch.rect(
            structAnchor,
            -16,
            -topUp,
            16,
            -topUp + 4,
            this.overlayColor(HP_BG_COLOR_KEY),
            0.85
          );
          this.overlayBatch.rect(
            structAnchor,
            -16,
            -topUp,
            -16 + 32 * Math.max(0, ratio),
            -topUp + 4,
            this.overlayColor(buildingIntegrityColorKey(ratio, friendlyStructure), BUILDING_BAR_FALLBACK),
            1
          );
        }
      }
    }

    // Charges being set -- demolition against a building, a tunnel charge
    // against a route: a ring that grows as the timer runs. renderer.ts's
    // own comment: "eight seconds standing still in the open is exactly
    // when the player wants to know how long is LEFT." Demolition reads
    // first, matching Pixi's own priority (no production unit carries both
    // abilities today). Anchored at `this.curX[i]`/`curY[i]` DIRECTLY, not
    // the interpolated `ix`/`iy` every neighbouring overlay in this method
    // uses -- renderer.ts's own charge-ring block reads `this.curX[i]`,
    // `this.curY[i]` verbatim, unlike the blocks immediately above and
    // below it; a faithful port, not a judgement call (a charging unit is
    // required to stand still, so the two are visually indistinguishable in
    // practice, but this is what Pixi's own source says).
    {
      const ringTrack = this.overlayColor(CHARGE_RING_TRACK_COLOR_KEY);
      const ringFill = this.overlayColor(CHARGE_RING_FILL_COLOR_KEY, CHARGE_RING_FILL_FALLBACK_COLOR);
      for (let i = 0; i < n; i++) {
        if (st.alive[i] === 0) continue;
        if (this.hiddenFromViewer(i)) continue;
        const demo = this.sim.demolitionProgress(i);
        const prog = demo > 0 ? demo : this.sim.tunnelChargeProgress(i);
        if (prog <= 0) continue;
        const groundYc = groundWorldY(elevation, width, height, this.curX[i], this.curY[i]);
        const chargeAnchor: [number, number, number] = [this.curX[i], groundYc, this.curY[i]];
        this.overlayBatch.ellipseRing(chargeAnchor, 20, 10, 2, ringTrack, 0.5);
        this.overlayBatch.ellipseRing(chargeAnchor, 20 * prog, 10 * prog, 3, ringFill, 0.9);
      }
    }

    // Weapon envelopes (GDD S5.8), redrawn for shell Phase 2 Task 16 as ONE
    // readable shape instead of three competing hoops.
    //
    // What shipped until 2026-09-20 was three strokes per selected unit --
    // maximum range at alpha 0.28, effective at 0.5, and the minimum-range
    // hoop in HOSTILE RED at 0.35 -- so six units selected drew eighteen
    // hoops with nothing in the picture saying which belonged to which unit,
    // and the red inner ring read as an enemy's envelope rather than as this
    // unit's own dead ground.
    //
    // It is now a filled ANNULUS from minimum range to effective range in the
    // desaturated team hue, its outer edge drawn as a brighter arc -- "reach
    // fades out at this line" -- with the maximum-range hoop kept as today's
    // faint stroke. The inner red ring is deleted: its job is now the HOLE in
    // the annulus, which cannot be mistaken for anyone else's ring.
    //
    // **It is not a facing sector**, and ruling R-12 has the reason: S6's
    // "designed arc" reads most naturally as a sector on the unit's heading,
    // and that would draw a rule the model does not have. `selectTarget`
    // gates a shot on identification and range and NEVER on bearing, and no
    // weapon in `data/units/` declares a traverse limit -- so a sector would
    // tell the player "this unit can only shoot this way", which is false,
    // and a player who believed it would manoeuvre against a constraint that
    // does not exist.
    //
    // The colour is DERIVED from the resolved team hex rather than being a
    // new palette row (ruling R-5, G0 decision #3): `this.opts.teamColors` is
    // already per colour-vision variant, so the variant follows for free and
    // no accessibility claim is made for three values nobody measured.
    //
    // `tileRadiusToEllipsePx` (units/overlays.ts) is Pixi's own `ring()`
    // closure -- `tiles * TILE_W * ISO_K, tiles * TILE_H * ISO_K` -- pulled
    // out once so this, the shepherd radius below, and the tutorial focus
    // ring above all share the identical formula.
    //
    // It draws for the selection's PRIMARY only (WP-P3, PA-09 -- fourteen
    // selected units drew fourteen of these until 6 Oct 2026), and then, at
    // reduced strength, once more for `rangeRingPreview` -- the friendly unit
    // under the cursor, written by `main.ts`'s `updateHover`, selected or
    // not. That is a SEPARATE field from `hoverEntity`, which stays the
    // hostile hover the cursor hinting and the projected-fire panel read
    // (api.ts has both comments). Hovering the primary itself adds nothing.
    {
      // WP-P3 (PA-09): the primary's envelope, plus the friendly under the
      // cursor as a preview -- two at most, never one per selected unit
      // (`units/group-overlays.ts`). The count still picks the fill's
      // per-unit alpha (`rangeFillAlphaFor`'s own doc comment).
      const draws = envelopeDraws(primary, this.rangeRingPreview, (i) => this.drawsEnvelope(i));
      const fillAlpha = rangeFillAlphaFor(draws.length);
      const drawEnvelope = (i: number, previewing: boolean): void => {
        if (!this.drawsEnvelope(i)) return;
        const type = this.sim.unitTypes[st.typeIdx[i]];
        const ux = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
        const uy = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
        const groundYe = groundWorldY(elevation, width, height, ux, uy);
        const envelopeAnchor: [number, number, number] = [ux, groundYe, uy];
        const ring = (tiles: number, colorHex: string, widthPx: number, a: number): void => {
          if (tiles <= 0) return;
          const { rightR, upR } = tileRadiusToEllipsePx(tiles, TILE_W, TILE_H);
          this.overlayBatch.ellipseRing(envelopeAnchor, rightR, upR, widthPx, colorHex, a);
        };
        census.envelopes++;
        const w0 = type.weapons[0];
        // GH-34 acceptance 3: a garrisoned unit's ring is the building-extended envelope, not the open-ground reach.
        const reach = envelopeRangesTiles(
          { range: fx.toNumber(w0.range), effectiveRange: fx.toNumber(w0.effectiveRange), firesFromBuilding: w0.firesFromBuilding },
          this.garrisonBonusTiles(i),
        );
        const fillHex = cachedDesaturate(this.opts.teamColors[colorSlot(st.side[i], this.viewer)], RANGE_FILL_DESATURATE);
        // A preview is a hint at a unit the player has not committed to, so
        // every band of it is drawn at the same fraction of its own strength
        // rather than at a second set of tuned numbers.
        const strength = previewing ? PREVIEW_ENVELOPE_STRENGTH : 1;
        // `drawsEnvelope` has already established a non-zero effective range
        // -- it is the same predicate the count above used, on purpose.
        const outer = tileRadiusToEllipsePx(reach.effective, TILE_W, TILE_H);
        // `minRangeSq` is 0 for every weapon but a mortar's, and a zero
        // inner radius is a disc -- so this needs no branch.
        const inner = tileRadiusToEllipsePx(Math.sqrt(fx.toNumber(w0.minRangeSq)), TILE_W, TILE_H);
        this.overlayBatch.ellipseAnnulusFill(
          envelopeAnchor,
          inner.rightR,
          inner.upR,
          outer.rightR,
          outer.upR,
          fillHex,
          fillAlpha * strength
        );
        this.overlayBatch.ellipseRing(envelopeAnchor, outer.rightR, outer.upR, 1.5, fillHex, RANGE_ARC_ALPHA * strength);
        ring(reach.max, fillHex, 1, MAX_RANGE_HOOP_ALPHA * strength);
      };
      for (const d of draws) drawEnvelope(d.id, d.previewing);
    }

    // Shepherd radius: when a player unit is selected, highlight nearby
    // civilians that can still be evacuated -- renderer.ts's own comment:
    // "a pulsing ring on each civilian tells the player 'drive here to
    // rescue them.'" Ties directly to `evacuate_before`: without this a
    // player has no way to see how close an escort must stay.
    const SHEPHERD_TILES = 4;
    if (this.selection.length > 0) {
      const shepherdColor = this.overlayColor(OVERLAY_ACCENT_COLOR_KEY);
      for (let ci = 0; ci < n; ci++) {
        if (st.alive[ci] === 0 || st.side[ci] !== 2) continue;
        const ctype = this.sim.unitTypes[st.typeIdx[ci]];
        if (ctype.weapons.length > 0) continue;
        if (st.moving[ci] === 1) continue;
        const cx = this.prevX[ci] + (this.curX[ci] - this.prevX[ci]) * alpha;
        const cy = this.prevY[ci] + (this.curY[ci] - this.prevY[ci]) * alpha;
        const groundYc2 = groundWorldY(elevation, width, height, cx, cy);
        const shepherdAnchor: [number, number, number] = [cx, groundYc2, cy];
        const pulse = 0.35 + 0.2 * Math.sin(this.frameN * 0.12);
        const { rightR, upR } = tileRadiusToEllipsePx(SHEPHERD_TILES, TILE_W, TILE_H);
        this.overlayBatch.ellipseRing(shepherdAnchor, rightR, upR, 1.5, shepherdColor, pulse * 0.4);
      }
    }

    // Fire link (`units/fire-link.ts`): the selection's shots pulse onto
    // their target, in the overlay tier the range envelope already draws in.
    // It replaced a 1 px duel line from shooter to target plus corner
    // brackets, retired by the lead (2 Oct) once tracers, missiles and
    // muzzle flashes carried the fire itself.
    this.drawFireLinkOverlays(alpha);

    // Queued route for the selection -- renderer.ts's own "the path you
    // drew, in order": a stroke per leg from the unit through its current
    // goal and every Shift-queued waypoint, a filled node at each leg's end.
    // This block was NOT ported when `orderMarkers` graduated in Phase C
    // (this file's own top comment), so on the default renderer a queued
    // route was real in the sim, named on the unit card, and invisible --
    // GH-154, "I don't see the path creation any more". Two things carried
    // over deliberately: only a unit under way has a route (Pixi's own
    // `st.moving[i] === 0` skip -- a halted unit's queue is not a path), and
    // every point samples ITS OWN ground height, like Pixi's per-point
    // `groundOffset`. One thing does not: the first leg starts at the
    // interpolated position this frame draws the unit at, where Pixi reads
    // `posX` at the last tick (its `curX`-derived `px`/`py` are dead code,
    // `void`ed) -- a 20 Hz tail on a 60 fps sprite.
    if (this.selection.length > 0) {
      // Every order's route wears the one ground key (VR-33), the key the
      // move cursor is drawn in too.
      const routeColor = this.overlayColor(ORDER_GROUND_COLOR_KEY);
      const unitRoutes: UnitRoute[] = [];
      for (const i of this.selection) {
        if (i >= n || st.alive[i] === 0 || st.moving[i] === 0) continue;
        // In a versus room a selected hostile's route is its orders (§5.1).
        if (this.versus && !isOwnSide(st.side[i], this.fogViewer)) continue;
        const ix = this.prevX[i] + (this.curX[i] - this.prevX[i]) * alpha;
        const iy = this.prevY[i] + (this.curY[i] - this.prevY[i]) * alpha;
        const goal = this.sim.goalOf(i);
        const queued = this.sim.waypointCount(i);
        const waypoints: [number, number][] = [];
        for (let k = 0; k < queued; k++) {
          const [wx, wy] = this.sim.waypointAt(i, k);
          waypoints.push([fx.toNumber(wx), fx.toNumber(wy)]);
        }
        unitRoutes.push({ points: queuedRouteLegs([ix, iy], [fx.toNumber(goal[0]), fx.toNumber(goal[1])], waypoints) });
      }
      // WP-P3 (PA-09): one path per ORDER, not per unit -- the units an
      // order sent to one place (a formation's neighbouring slots) draw one
      // merged route from their centroid to the group's destination, and a
      // ring round the slots they will stand on (`units/group-overlays.ts`).
      // One unit alone is its own group, and draws exactly what it drew.
      for (const route of groupRoutes(unitRoutes)) {
        const legs = route.points;
        if (legs.length < 2) continue;
        census.routes++;
        census.destinations++;
        for (let k = 1; k < legs.length; k++) {
          const [ax, ay] = legs[k - 1];
          const [bx, by] = legs[k];
          const p0: [number, number, number] = [ax, groundWorldY(elevation, width, height, ax, ay), ay];
          const p1: [number, number, number] = [bx, groundWorldY(elevation, width, height, bx, by), by];
          this.overlayBatch.lineWorld(p0, p1, ROUTE_LINE_WIDTH_PX, routeColor, ROUTE_LINE_ALPHA);
          this.overlayBatch.ellipseFan(p1, ROUTE_NODE_RADIUS_PX, ROUTE_NODE_RADIUS_PX, routeColor, ROUTE_NODE_ALPHA);
          if (k === legs.length - 1 && route.members > 1) {
            const { rightR, upR } = tileRadiusToEllipsePx(
              route.spreadTiles + GROUP_DESTINATION_MARGIN_TILES,
              TILE_W,
              TILE_H
            );
            this.overlayBatch.ellipseRing(p1, rightR, upR, ROUTE_LINE_WIDTH_PX, routeColor, ROUTE_NODE_ALPHA);
          }
        }
      }
    }

    // Order markers -- renderer.ts's own trailing pass: `this.orderMarkers
    // = this.orderMarkers.filter((m) => --m.ttl > 0)`, then a crosshair plus
    // a fading ring per survivor.
    this.orderMarkers = this.orderMarkers.filter((m) => --m.ttl > 0);
    census.orderMarkers = this.orderMarkers.length;
    if (this.orderMarkers.length > 0) {
      const markerColor = this.overlayColor(ORDER_GROUND_COLOR_KEY);
      for (const m of this.orderMarkers) {
        const groundYm = groundWorldY(elevation, width, height, m.x, m.y);
        const manchor: [number, number, number] = [m.x, groundYm, m.y];
        const a = m.ttl / ORDER_MARKER_TTL;
        const s = orderMarkerSize(a);
        this.overlayBatch.rect(manchor, -s, -1, -4, 1, markerColor, a);
        this.overlayBatch.rect(manchor, 4, -1, s, 1, markerColor, a);
        this.overlayBatch.rect(manchor, -1, -s / 2, 1, -2, markerColor, a);
        this.overlayBatch.rect(manchor, -1, 2, 1, s / 2, markerColor, a);
        this.overlayBatch.ellipseRing(manchor, s + 4, (s + 4) / 2, 1.5, markerColor, a * 0.6);
      }
    }

    // F4 rally points (the lead's R3, 18 Oct): the move order's own look,
    // held rather than timed -- a solid route stroke from the camp exit and
    // the order marker at full size at the point. No band of its own and no
    // new art: the same `ORDER_GROUND_COLOR_KEY`, stroke width and marker
    // geometry as the route and marker passes above. On demand only; the app
    // writes `null` the rest of the time.
    const rallies = this.rallyMarks;
    if (rallies !== null && rallies.length > 0) {
      const rallyColor = this.overlayColor(ORDER_GROUND_COLOR_KEY);
      const rs = orderMarkerSize(1);
      for (const r of rallies) {
        const p0: [number, number, number] = [r.from.x, groundWorldY(elevation, width, height, r.from.x, r.from.y), r.from.y];
        const p1: [number, number, number] = [r.to.x, groundWorldY(elevation, width, height, r.to.x, r.to.y), r.to.y];
        this.overlayBatch.lineWorld(p0, p1, ROUTE_LINE_WIDTH_PX, rallyColor, ROUTE_LINE_ALPHA);
        this.overlayBatch.rect(p1, -rs, -1, -4, 1, rallyColor, 1);
        this.overlayBatch.rect(p1, 4, -1, rs, 1, rallyColor, 1);
        this.overlayBatch.rect(p1, -1, -rs / 2, 1, -2, rallyColor, 1);
        this.overlayBatch.rect(p1, -1, 2, 1, rs / 2, rallyColor, 1);
        this.overlayBatch.ellipseRing(p1, rs + 4, (rs + 4) / 2, 1.5, rallyColor, 0.6);
      }
    }

    // Objective zone -- renderer.ts's own comment: "the ground the mission
    // is actually about. Without this the player is told to 'hold the
    // western approach' and has to guess where that is." `objectiveZone`/
    // `objectiveZoneState` are `Renderer`-interface members, already written
    // every 5 ticks by `main.ts`'s tick loop -- until this port, nothing in
    // this backend ever read them (Phase D readiness audit, "the only two
    // genuine interface stubs of 28"). The colour is not decoration: it is
    // the hold-state readout itself (held/unheld/contested), exactly like
    // every other palette-key overlay in this tier.
    // Every active zone objective when the app supplies the list (2026-09-06:
    // the cache's draw beside the approach on Tel Marum II), else the single
    // zone the Pixi-era interface carries.
    const zoneViews: readonly ObjectiveZoneView[] =
      this.objectiveZones ??
      (this.objectiveZone ? [{ id: 'zone', rect: this.objectiveZone, state: this.objectiveZoneState }] : []);
    for (const zv of zoneViews) {
      const [zx, zy, zw, zh] = zv.rect;
      const corners = objectiveZoneCorners(zx, zy, zw, zh, (cx, cy) =>
        groundWorldY(elevation, width, height, cx, cy)
      );
      const colorKey = objectiveZoneColorKey(zv.state);
      const color = this.overlayColor(colorKey, objectiveZoneFallbackColor(zv.state));
      const pulse = objectiveZonePulse(zv.state, this.frameN);
      // Was renderer.ts's `.stroke({width: 2, ...})` + `.fill({alpha: 0.05})`
      // verbatim until 2026-09-06; see OBJECTIVE_ZONE_HALO_INSET_TILES for
      // why a dark halo now sits under a wider stroke. The halo and stroke
      // stay in the overlay tier; there is no fill there any more (#470).
      const halo = this.overlayColor(OBJECTIVE_ZONE_HALO_COLOR_KEY, OBJECTIVE_ZONE_HALO_FALLBACK);
      this.overlayBatch.polygonStrokeWorld(corners, OBJECTIVE_ZONE_HALO_INSET_TILES, halo, 0.6);
      // VR-36: not held and contested are DASHED over the continuous halo,
      // so the dark band shows in the gaps; the colour is unchanged.
      this.overlayBatch.polygonStrokeWorld(
        corners,
        OBJECTIVE_ZONE_STROKE_INSET_TILES,
        color,
        pulse + 0.35,
        objectiveZoneDashed(zv.state) ? OBJECTIVE_ZONE_DASH_TILES : undefined
      );
      // #470: the zone's ground band, hatched, 0.5 tile inside the edge,
      // depth-tested and multiplied onto the lit ground. It replaced a 0.12
      // fill over the whole rectangle in this overlay tier, which tinted
      // every roof and hull in a town lime (`units/zone-band.ts`).
      this.zoneBand.pushZone(zv.rect, color, (x, y) => groundWorldY(elevation, width, height, x, y));
    }

    // Tutorial focus ring -- renderer.ts's own manual 24-point loop, a
    // WORLD-TILE-radius circle (not a screen-pixel one), which for a flat
    // map is algebraically the identical ellipse the weapon-envelope `ring
    // ()` helper draws (`tiles * TILE_W * ISO_K`, `tiles * TILE_H * ISO_K`)
    // -- see units/overlay-geometry.ts's own top comment for the derivation.
    // Sampled at the CENTRE's own ground height only, not per ring vertex
    // (Pixi samples `groundOffset` at every one of its 24 points): every
    // shipped map the tutorial actually runs on today is flat (CLAUDE.md's
    // own "every shipped map is flat" note), so the two are identical in
    // practice; documented here as the simplification it is rather than
    // silently matched only by accident.
    const tut = this.retained.tutorialFocus;
    if (tut) {
      const groundYt = groundWorldY(elevation, width, height, tut.x, tut.y);
      const tanchor: [number, number, number] = [tut.x, groundYt, tut.y];
      const pulse = 0.35 + 0.25 * Math.sin(this.frameN * 0.09);
      const color = this.overlayColor(OVERLAY_ACCENT_COLOR_KEY);
      // `tileRadiusToEllipsePx` (units/overlays.ts) is this same `tiles *
      // TILE_W * ISO_K, tiles * TILE_H * ISO_K` formula, pulled out once now
      // that the weapon-envelope ring below actually exists and shares it.
      const { rightR: rPx, upR: rPxUp } = tileRadiusToEllipsePx(tut.radius, TILE_W, TILE_H);
      this.overlayBatch.ellipseRing(tanchor, rPx, rPxUp, 2, color, pulse + 0.25, 24);
    }

    // GH-279: the refuge ring. After the objective zones, so the dashes sit
    // over the ward's own outline where the two cross; the dark under-stroke
    // first, then the green, in the one batch -- same band, same
    // `depthTest: false` as a selection ring, so a roof between the camera
    // and the refuge does not cut it. Centre-sampled ground height, the
    // tutorial ring's simplification above and for the same reason.
    const ping = this.refugePing.view();
    if (ping) {
      const groundYp = groundWorldY(elevation, width, height, ping.x, ping.y);
      const panchor: [number, number, number] = [ping.x, groundYp, ping.y];
      const { rightR, upR } = tileRadiusToEllipsePx(REFUGE_RING_TILES, TILE_W, TILE_H);
      const edge = this.overlayColor(REFUGE_RING_EDGE_COLOR_KEY, REFUGE_RING_EDGE_FALLBACK_COLOR);
      const green = this.overlayColor(REFUGE_RING_COLOR_KEY, REFUGE_RING_FALLBACK_COLOR);
      this.overlayBatch.dashedEllipseRing(
        panchor,
        rightR,
        upR,
        REFUGE_RING_EDGE_STYLE,
        edge,
        REFUGE_RING_EDGE_ALPHA * ping.strength
      );
      this.overlayBatch.dashedEllipseRing(panchor, rightR, upR, REFUGE_RING_STYLE, green, ping.strength);
    }

    // GH-113: the strike footprint under the armed cursor. Same pass, same band
    // and the same halo-under-dash as the refuge ring above; static, full
    // strength, gone the frame the app writes null.
    const aim = this.aimFootprint;
    if (aim) {
      const groundYa = groundWorldY(elevation, width, height, aim.x, aim.y);
      const aanchor: [number, number, number] = [aim.x, groundYa, aim.y];
      const edge = this.overlayColor(REFUGE_RING_EDGE_COLOR_KEY, REFUGE_RING_EDGE_FALLBACK_COLOR);
      // S-F: the rings are per kind (`aimRingSpecs`). Each is its halo, then its dash.
      for (const ring of aimRingSpecs(aim.kind, aim.radius, aim.scatter)) {
        const { rightR, upR } = tileRadiusToEllipsePx(ring.radiusTiles, TILE_W, TILE_H);
        const tone = this.overlayColor(ring.colorKey);
        this.overlayBatch.dashedEllipseRing(aanchor, rightR, upR, haloStyleOf(ring.style), edge, REFUGE_RING_EDGE_ALPHA);
        this.overlayBatch.dashedEllipseRing(aanchor, rightR, upR, ring.style, tone, 1);
      }
    }

    // Field works (#277 Task 9, spec §6 treatment B): the footprint pad (the
    // tile grid, flat, no fill), then the aura rings (dashed, no fill), after
    // the refuge and strike rings. Preview-only: nothing arms in a capture.
    const pad = this.placementPreview;
    if (pad) {
      const padColor = pad.valid
        ? this.overlayColor(AURA_RING_COLOR_KEY, AURA_RING_FALLBACK_COLOR)
        : this.overlayColor(PAD_INVALID_COLOR_KEY, PAD_INVALID_FALLBACK_COLOR);
      const padAlpha = pad.valid ? PAD_ALPHA : PAD_INVALID_ALPHA;
      for (const [a, b] of padGridLines(pad.x, pad.y, pad.w, pad.h)) {
        const p0: [number, number, number] = [a[0], groundWorldY(elevation, width, height, a[0], a[2]), a[2]];
        const p1: [number, number, number] = [b[0], groundWorldY(elevation, width, height, b[0], b[2]), b[2]];
        this.overlayBatch.lineWorld(p0, p1, PAD_LINE_WIDTH_PX, padColor, padAlpha);
      }
    }
    if (this.auraRingPreview.length > 0) {
      const colors = {
        edge: this.overlayColor(REFUGE_RING_EDGE_COLOR_KEY, REFUGE_RING_EDGE_FALLBACK_COLOR),
        dashed: this.overlayColor(AURA_RING_COLOR_KEY, AURA_RING_FALLBACK_COLOR),
        dotted: this.overlayColor(AURA_TUNNEL_RING_COLOR_KEY, AURA_TUNNEL_RING_FALLBACK_COLOR),
      };
      for (const ring of this.auraRingPreview) {
        const groundYr = groundWorldY(elevation, width, height, ring.cx, ring.cy);
        drawAuraRing(this.overlayBatch, [ring.cx, groundYr, ring.cy], ring, TILE_W, TILE_H, colors);
      }
    }

    // Garrison hover highlight -- renderer.ts's own doorway-arrow affordance,
    // shown only while the current selection could actually garrison the
    // hovered building. Structure-anchored, not unit-anchored: `top` there
    // is a SCREEN point (`by - badgeTopPx - 12`), reproduced here as a
    // derived world anchor the same `billboardPoint` convention every other
    // overlay in this method uses.
    if (
      this.hoverStructure >= 0 &&
      this.hoverCanGarrison &&
      this.hoverStructure < this.sim.structureCount &&
      this.sim.structures.alive[this.hoverStructure] === 1
    ) {
      const s = this.hoverStructure;
      const stype = this.sim.structureTypes[this.sim.structures.typeIdx[s]];
      const { fx: cxTile, fy: cyTile } = footprintCentre(this.sim, s);
      const groundYs = groundWorldY(elevation, width, height, cxTile, cyTile);
      const structAnchor: [number, number, number] = [cxTile, groundYs, cyTile];
      // The type's own `heightPx` -- see the integrity bar's note above.
      const badgeTopPx = stype.heightPx;
      const hyUp = badgeTopPx + 12 + 34; // top = anchor_up(badgeTopPx + 12); hy = top - 34 (Pixi y-down)
      const hAnchor = billboardPoint(structAnchor, 0, hyUp);
      const pulse = 0.55 + 0.45 * Math.sin(this.frameN * 0.12);
      const color = this.overlayColor(OVERLAY_ACCENT_COLOR_KEY);
      // Door outline + jamb: renderer.ts's `g.rect(bx + 2, hy - 9, 11, 18)
      // .stroke(...)` and `g.rect(bx + 2, hy - 9, 3, 18).fill(...)`.
      this.overlayBatch.rectStroke(hAnchor, 2, -9, 13, 9, 2, color, pulse);
      this.overlayBatch.rect(hAnchor, 2, -9, 5, 9, color, pulse);
      // Arrow shaft + head: renderer.ts's `moveTo(bx - 14, hy).lineTo(bx -
      // 2, hy).stroke({ width: 2.5, ... })` and `g.poly([bx - 2, hy - 5, bx
      // + 4, hy, bx - 2, hy + 5]).fill(...)`.
      this.overlayBatch.rect(hAnchor, -14, -1.25, -2, 1.25, color, pulse);
      this.overlayBatch.triangle(hAnchor, [[-2, -5], [4, 0], [-2, 5]], color, pulse);
    }

    // S-F F2 C3: the supply route, rebuilt only when the app handed over a
    // new set (or the ground under it changed); its colours every frame, so
    // a colour-vision switch reaches a route already drawn.
    this.supplyRoute.setColors(
      this.overlayColor(SUPPLY_ROUTE_OPEN_COLOR_KEY),
      this.overlayColor(SUPPLY_ROUTE_CUT_COLOR_KEY)
    );
    // GH-943 P3 (T8): the route's mesh is made here, after init, so a node boot adopts its material on the frame it appears.
    if (this.supplyRoute.sync(width, (x, y) => groundWorldY(elevation, width, height, x, y))) this.queueNodeAdoption(this.supplyRoute.group);

    this.overlayBatch.endFrame();
    this.zoneBand.endFrame();
    this.numeralBatch.endFrame();
    this.chevronBatch.endFrame();
  }

  /**
   * (Re)build the valley backdrop once its kit is loaded AND the elevation
   * grid it meets has arrived (`setElevation` lands after the first rebuilds).
   * A collapse never touches the rim, so it never rebuilds. With no kit --
   * still loading, or failed (`loadBackdropKit` has said so in the console) --
   * nothing is built and the frame is today's skirt, to the bit.
   */
  private syncBackdrop(): void {
    const spec = this.opts.backdrop;
    this.backdropDirty = false;
    if (!spec || !this.backdropKit) return;
    const surf = this.retained.elevation;
    const w = this.sim.width;
    const h = this.sim.height;
    const rim = (x: number, z: number): number =>
      groundWorldY(surf, w, h, Math.min(w - 0.01, Math.max(0.01, x)), Math.min(h - 0.01, Math.max(0.01, z)));
    // What the backdrop meets is the rim: the drawn ground along the map's boundary (the floor reads nothing else,
    // and a near-side cap's entry points lie on it). A collapse that turns an edge pad into hillside changes it;
    // one that does not leaves the backdrop alone.
    let key = 0;
    const mixIn = (v: number): void => {
      key = (Math.imul(key, 31) + Math.round(v * 4096)) | 0;
    };
    for (let i = 0; i <= w; i++) {
      mixIn(rim(i, 0));
      mixIn(rim(i, h));
    }
    for (let j = 0; j <= h; j++) {
      mixIn(rim(0, j));
      mixIn(rim(w, j));
    }
    if (this.backdrop && this.backdropLevels === key) return;
    if (this.backdrop) {
      this.scene.remove(this.backdrop.group);
      disposeBackdrop(this.backdrop);
      this.backdrop = null;
    }
    try {
      this.backdrop = buildBackdrop(spec, this.backdropKit, rim, w, h, this.opts.background, this.opts.terrainTones.backdropFloor);
    } catch (err) {
      // A bad placement list (an id the kit does not have, a Y scale out of range) is data, and data must not stop
      // the terrain from building: say so, and keep today's skirt.
      console.error(`syncBackdrop: the backdrop block of this map (kit "${spec.kit}") could not be placed -- drawing the plain skirt`, err);
      this.backdrop = null;
      this.backdropKit = null;
      this.skirtMesh.visible = true;
      this.applyBackdropFog();
      return;
    }
    this.backdropLevels = key;
    this.backdropStats = { ...this.backdrop.stats, kitReadMs: this.backdropKitReadMs };
    this.backdrop.group.visible = this.backdropShown;
    this.scene.add(this.backdrop.group);
    // GH-943 P3 (T1): the backdrop's five fade materials are adopted on node.
    this.queueNodeAdoption(this.backdrop.group);
    this.skirtMesh.visible = !this.backdropShown;
    this.applyBackdropFog();
  }

  private applyBackdropFog(): void {
    if (!this.fogPass) return;
    this.fogPass.uniforms.uOffMapSeen.value = this.backdrop !== null && this.backdropShown ? BACKDROP_OFFMAP_SEEN : 0;
  }

  /**
   * Read the map's backdrop kit GLB (`opts.backdrop.kit`, fetched by the app
   * from `meshes/backdrop/<kit>.glb`). NEVER rejects: a kit that fails to load
   * or breaks its contract leaves the map on today's skirt with a
   * `console.error` naming the file -- a backdrop is scenery, and losing it
   * must not lose the mission. A no-op on a map with no `backdrop` block.
   */
  async loadBackdropKit(url: string): Promise<void> {
    const spec = this.opts.backdrop;
    if (!spec) return;
    const t0 = performance.now();
    try {
      const gltf = await gltfLoader().loadAsync(url);
      const kit = readBackdropKit(gltf.scene, spec.kit);
      this.backdropKitReadMs = performance.now() - t0;
      // Landed after the mission was left: nobody will ever use it, and nobody else will free it.
      if (this.disposed) {
        disposeBackdropKit(kit);
        return;
      }
      if (this.backdropKit) disposeBackdropKit(this.backdropKit);
      this.backdropKit = kit;
    } catch (err) {
      console.error(`loadBackdropKit: ${url} FAILED (kit "${spec.kit}") -- drawing the plain skirt`, err);
      return;
    }
    // The backdrop is stale the instant the kit lands. Only the backdrop: the terrain under it did not change, and
    // a terrain rebuild is 50-80 ms that a kit landing late in a boot has no reason to pay.
    this.backdropLevels = undefined;
    this.backdropDirty = true;
  }

  /**
   * (Re)builds the ground mesh, its scatter (grain) mesh, the decor and prop
   * batches, the residual (fallback-only) buildings mesh, and one
   * small mesh per LIVE, un-arted structure, from the sim's static layout
   * (`width`, `height`, `blocked`, `cover`, `structures`) plus whatever
   * `setElevation`/`setDecor` have retained -- via `composeTerrain` below,
   * the pure function this method's own body used to be before Task B3.9
   * split it out (see that function's own doc comment for why, and for the
   * per-structure building split this method now wires into the scene).
   *
   * Only ever called from `frame()`, guarded by `terrainDirty` -- see that
   * field's doc comment for why building here, and not inside the setters,
   * is load-bearing rather than a style choice. Task B3.9 adds a second
   * trigger for this same full rebuild: `applyStructureDestroyed` sets
   * `terrainDirty = true` too, since a structure's death is the one event
   * that changes the ground/scatter tone under its own footprint
   * (open ground where a building's box used to stand), and those
   * layers have no per-structure invalidation of their own -- see
   * `applyStructureDestroyed`'s own doc comment for the measured reasoning.
   *
   * Disposes each outgoing geometry before dropping the reference to it: a
   * rebuilt terrain that leaks its predecessor is invisible until a mission
   * rebuilds terrain a few hundred times, and then it is a memory bug nobody
   * can attribute. `terrainMat` is not disposed -- it is reused across
   * rebuilds, not replaced (every mesh this method builds shares it,
   * `structureBoxes` included).
   *
   * What this closes: a destroyed, un-arted structure's box now disappears
   * and its ground tone reverts to open the next time THIS method runs --
   * which `applyStructureDestroyed` triggers directly, closing the gap
   * B2.7/B3.7's own doc comments here used to describe as open. Task B3.10
   * wired `onEvents` to call `applyStructureHit`/`applyStructureDestroyed`
   * for real `structureHit`/`structureDestroyed` events, so that staleness
   * is now closed in PRACTICE too, not merely in principle -- see
   * `onEvents`'s own doc comment on those two kinds.
   */
  /**
   * GH-1167 S5: the grass field's tones when THIS boot draws the field, else null. The node check comes first, so a legacy boot
   * never reads `terrainTones.grassField` (pin P4, `tools/src/grass_legacy_scene.test.ts`); then the backend's builder (absent on a
   * test double), then the preset (`low` builds none, decision 8), and last the tones (only `green` sets `grassField`).
   */
  private grassFieldTones(): GrassFieldTones | null {
    if (this.nodeBackend === null) return null;
    if (this.nodeBackend.grassField === undefined) return null;
    if (grassLodScaleOf(this.opts.quality) === null) return null;
    return this.opts.terrainTones.grassField ?? null;
  }

  /**
   * GH-1167 S5: builds, splices or drops the grass field after a terrain rebuild. `dirty` is the terrain splice's re-emitted tiles
   * (`ComposedTerrainBuild.dirtyTiles`): with a field standing, only the cells it touched are re-placed (`grassSpliceCells`), each
   * byte-identical to the same cell of a full build (`packages/app/src/grass-field-cells.test.ts`). A full terrain build (`dirty`
   * null) builds the whole field; the one it replaces leaves the scene now and is released after the next draw (`disposeRetired`).
   */
  private syncGrassField(tones: GrassFieldTones | null, input: TerrainInput, surface: TerrainSurface, dirty: Uint8Array | null): void {
    const kit = this.nodeBackend?.grassField;
    if (tones === null || kit === undefined) {
      this.retireGrassField();
      return;
    }
    if (this.grassField !== null && dirty !== null) {
      const cells = grassSpliceCells(dirty, input.width, input.height);
      if (cells.length > 0) this.grassField.replaceCells(cells, cells.flatMap((c) => grassCellMeshes(input, surface, c, kit.maxInstancesPerMesh)));
      return;
    }
    this.retireGrassField();
    const plan = planGrassField(input, surface, kit.maxInstancesPerMesh);
    const variants: readonly GrassVariant[] = [0, 1, 2];
    const lods: readonly GrassLod[] = [0, 1, 2];
    const geometries: GrassGeometry[][] = variants.map((v) => lods.map((l) => buildGrassClump(v, l, tones)));
    const scale = grassLodScaleOf(this.opts.quality) ?? 1;
    const sway: SwayRecord = {
      time: this.sway.time,
      amp: this.sway.amp,
      wind: this.windU,
      disturb: this.disturbU,
      wet: this.opts.weather === 'rain',
      trunk: false,
      key: FOLIAGE_SWAY_KEY,
    };
    const field = kit.build({
      record: { sway, zoom: this.grassView.zoom, dpr: this.grassView.dpr },
      geometries,
      meshes: plan.meshes,
      lod: grassLodFor(this.camera.zoom, null, scale),
      rung: grassRungFor(this.camera.zoom, null, scale),
    });
    field.root.visible = !this.grassDebugHidden;
    this.scene.add(field.root);
    this.grassField = field;
  }

  /** GH-1167 S5: the standing field out of the scene now, released after the next draw (the decor's `retiredAfterRender` shape). */
  private retireGrassField(): void {
    const old = this.grassField;
    if (old === null) return;
    this.grassField = null;
    old.root.removeFromParent();
    this.retiredAfterRender.push(() => old.dispose());
  }

  /**
   * GH-1167 S5: once a frame, with a field standing: the LOD band for the zoom (`grassLodFor`, +/-0.05 hysteresis; `medium` draws
   * the bands x 1.2 coarser), the width floor's zoom and device pixel ratio, and the `grass-field` layer's flag. Camera state, never a
   * clock: the field's wind reads the sim clock through the sway record.
   */
  private stepGrassField(): void {
    const field = this.grassField;
    if (field === null) return;
    this.grassView.zoom.value = this.camera.zoom;
    this.grassView.dpr.value = this.pixelRatio;
    const bandScale = grassLodScaleOf(this.opts.quality) ?? 1;
    field.setLod(grassLodFor(this.camera.zoom, field.lod(), bandScale));
    field.setRung(grassRungFor(this.camera.zoom, field.rung(), bandScale));
    field.root.visible = !this.grassDebugHidden;
  }

  /**
   * GH-1226 S5: installs the height-blend record on the legacy ground (design 2026-11-12, section 3.3), once, BEFORE the first node
   * adoption builds the ground twin (`installHeightBlend` throws after it). The node check comes first, so a legacy boot never reads
   * `terrainTones.heightBlend` (pin L3). The record starts on the 1x1 placeholder field, which makes the stage contribute 0; the bake
   * swaps the real one in when its module lands. `low` compiles the stage without the texture edge and the joints, and a tone set with
   * no joint (arid) compiles no joints: with joints on and `aJ` 0 the stage would still mix toward pure rock tone.
   */
  private installGroundBlend(): void {
    if (this.groundBlendState !== null || this.nodeBackend === null) return;
    const tones = this.opts.terrainTones.heightBlend;
    if (tones === undefined) return;
    const tone = (hex: string): THREE.Color => new THREE.Color().fromArray(hexToLinear(hex));
    const full = groundBlendQualityOf(this.opts.quality) === 'full';
    const joints = full && tones.joint !== undefined && tones.aJ !== undefined;
    const placeholder = heightBlendPlaceholder();
    const record: HeightBlendRecord = {
      field: placeholder,
      controlA: this.groundMat.uniforms.uControlA,
      rockTone: tone(tones.rock),
      ...(joints && tones.joint !== undefined && tones.aJ !== undefined ? { jointTone: tone(tones.joint), aJ: tones.aJ } : {}),
      hollowTone: tone(tones.hollow),
      aR: tones.aR,
      aH: tones.aH,
      kH: tones.kH,
      amp: 1,
      options: { textureEdge: full, joints, ...(tones.slope !== undefined ? { slope: tones.slope } : {}) },
    };
    installHeightBlend(this.groundMat, record);
    // The decal pools are in the scene from the constructor and their twin is sealed by init's adoption, so the SAME record goes on
    // `decalMaterial` here too (the decal twin, S6, reads it): installing it later would throw on frame one.
    installHeightBlend(this.decalMaterial, record);
    this.groundBlendState = { record, placeholder, lib: null, loading: false, surface: null, data: null, texture: null };
  }

  /**
   * GH-1226 S5: after a terrain build. The first call starts the field's lazy import (the only reference to it in this chunk: pin L1);
   * once it has landed, a full build (`dirty` null) bakes the whole field from the surface just built and swaps its texture into the
   * record, and a collapse splices the changed region in place (`spliceHeightBlendField`, byte-identical to a full bake) and re-uploads
   * the same texture. A bake that was waiting on the import reads `state.surface`, the latest, never the surface it was asked about.
   */
  private syncGroundBlend(surface: TerrainSurface): void {
    const state = this.groundBlendState;
    if (state === null) return;
    state.surface = surface;
    const lib = state.lib;
    if (lib === null) {
      if (state.loading) return;
      state.loading = true;
      const failed = (what: string, err: unknown): void => {
        // The placeholder stays bound, so the stage adds nothing and the ground is today's; the next rebuild tries again.
        state.loading = false;
        console.error(`height blend: ${what}; the ground draws without the blend`, err);
      };
      void import('./terrain/height-blend-texture').then(
        (loaded) => {
          try {
            state.lib = loaded;
            if (this.disposed || state.surface === null) return;
            this.bakeGroundBlend(state, loaded, state.surface);
          } catch (err) {
            // Never an unhandled rejection: a throw in the bake leaves the placeholder, and the next rebuild bakes again.
            state.lib = null;
            failed('the bake failed', err);
          }
        },
        (err: unknown) => failed('the field module failed to load', err)
      );
      return;
    }
    this.bakeGroundBlend(state, lib, surface);
  }

  private bakeGroundBlend(
    state: GroundBlendState,
    lib: NonNullable<GroundBlendState['lib']>,
    surface: TerrainSurface
  ): void {
    // With a field standing, splice first whatever the build was: the splice diffs the surface against the copy the field kept, so a
    // rebuild that moved nothing (a late asset load) writes nothing, swaps nothing and uploads nothing; `null` (a different size or
    // flatness) bakes whole.
    if (state.data !== null && state.texture !== null) {
      const written = lib.spliceHeightBlendField(state.data, surface);
      if (written !== null) {
        if (written > 0) state.texture.needsUpdate = true;
        return;
      }
    }
    const data = lib.bakeHeightBlendField(surface, surface.width, surface.height);
    const texture = lib.heightBlendTexture(data);
    const old = state.texture ?? state.placeholder;
    state.record.field = texture;
    state.data = data;
    state.texture = texture;
    // The twin may still be bound to the old one this frame: released after the next draw.
    this.retiredAfterRender.push(() => old.dispose());
  }

  private rebuildTerrain(): void {
    // The terrace rule reads `sim.blocked`, which changes under this class
    // (a destroyed structure). See `refreshSurface`.
    this.refreshSurface();
    // The rain lands on the ground that just changed (both callers, `frame()`
    // and the minimap photograph, come through here): re-bake its heights.
    this.rainHeightStale = true;
    this.syncBackdrop();
    // The ground and scatter groups stay in the scene across rebuilds: `ChunkedMeshLayer.update`
    // swaps only the chunk meshes a rebuild changed (all of them, on a full build).
    if (this.residualMesh) {
      this.scene.remove(this.residualMesh);
      this.residualMesh.geometry.dispose();
    }
    for (const mesh of this.structureBoxes.values()) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    this.structureBoxes.clear();
    this.structureFootprintTiles.clear();
    // Task 6: same "remove then dispose" shape as every layer above --
    // `disposeDecorMesh` both disposes each batch's geometry/material AND
    // empties the group's own `children`, so nothing here needs a second
    // per-child loop the way `structureBoxes` does.
    // Out of the scene now, disposed only after the next draw -- see
    // `disposeRetired` for the shader compile disposing them here cost.
    if (this.decorGroup !== null) {
      const old = this.decorGroup;
      this.scene.remove(old);
      this.retiredAfterRender.push(() => disposeDecorMesh(old));
    }
    if (this.texturedDecorGroup !== null) {
      const old = this.texturedDecorGroup;
      this.scene.remove(old);
      this.retiredAfterRender.push(() => disposeTexturedDecorMesh(old));
    }
    if (this.propMesh !== null) {
      const old = this.propMesh;
      this.scene.remove(old);
      this.retiredAfterRender.push(() => disposePropMesh(old));
      this.propMesh = null;
    }

    // GH-1167 S5: the 3D grass field's tones, non-null only on a node boot that draws it (`grassFieldTones`, which a legacy boot
    // never reaches past its first line: pin P4). The field then replaces the sward strokes and the Meshy tufts (design 3.5).
    const grassTones = this.grassFieldTones();
    // Spliced from the last build where it can be: a collapse re-emits the
    // ground, scatter and decor placements only around the footprint it
    // reopened, and the result is byte-identical to a full build
    // (`composeTerrainFrom`).
    const build = composeTerrainFrom(
      this.terrainState,
      this.sim,
      this.retained.decor,
      // The RAW grid: the terrain builders take a `TerrainInput` and build
      // their own surface from it, so that both routes to the surface start
      // from the same two arrays. `surface.test.ts` pins that they agree.
      this.retained.elevationLevels,
      (id) => this.buildingMeshIdleTemplates.has(id) || this.isGateType(id),
      this.opts.terrainTones,
      this.opts.resolveColor,
      this.opts.background,
      this.drawnCrown(),
      this.opts.weather === 'rain',
      grassTones === null,
      // A chunked map holds no whole-map ground or scatter build (GH-1819, cut C); a map of 48x48 or less is one mesh over it.
      chunkGridFor(this.sim.width, this.sim.height, 'ground') === null ? 'whole' : 'chunks'
    );
    const composed = build.composed;
    this.terrainState = build.state;
    let controlTexels = 0;
    // The haze's low-lying reference (N-19): the median open-ground level of
    // the input the ground was just built from. Elevation never changes
    // after load, so this settles on the first rebuild that has the grid; a
    // later rebuild (a destroyed structure reopening its pad) can move the
    // median of the open set only by the tiles it reopens.
    this.hazeRefLevel = hazeReferenceLevel(composed.input);
    this.applyHaze();
    // Relief read's height tint is relative to the SAME median
    // (`terrain/relief-read.ts`): the median itself tints by exactly 1, so a
    // flat map -- all median -- is unchanged.
    this.groundMat.setReliefMedianLevel(this.hazeRefLevel);

    // The control map is built from `composed.input` -- the SAME draw mask
    // the ground itself was, so a live low-profile structure stays open
    // ground here too -- and here rather than inside `composeTerrain`, which
    // `terrain-parity.test.ts` calls ~80 times with no GPU to feed (F-21).
    // A destroyed structure lands here through `terrainDirty`, which is what
    // turns its pad back into open ground in the map.
    //
    // Fix wave I-1: only when its inputs changed. Most of a boot's 3-5
    // rebuilds change neither the decor, the draw mask nor the cover (a
    // building template landing, a decor set loading, `setElevation`), and
    // each used to pay 48-80 ms for a map byte-identical to the one bound.
    // `controlInputsMatch` compares the masks by CONTENT -- see its doc
    // comment for why a reference compare is wrong in both directions.
    //
    // GH-871 P4 (coordinator ruling 4): control C reads the drawn SURFACE, so
    // the surface goes to ALL FIVE control-map calls below together
    // (`buildControlMap`, `snapshotControlInputs`, `changedControlTiles`,
    // `updateControlMapRegion`, `controlInputsMatch`). On a dry map the surface
    // is ignored by every one of them (`input.wet` is absent), so a shipped
    // map's calls compute what they always did; on a wet map, dropping it from
    // any one leaves C unbuilt, stale or wrongly reused.
    const surface = build.state.surface;
    const controlReused =
      this.controlTex !== null &&
      this.decalGround !== null &&
      controlInputsMatch(this.controlInputs, composed.input, surface);
    const graph =
      controlReused && this.decalGround !== null ? this.decalGround.graph : buildRoadGraph(composed.input);
    if (!controlReused) {
      // A collapse changes `blocked` and `cover` under one footprint: rewrite
      // only the texels those tiles reach, in place, and re-upload. Anything
      // else -- the first build, a road or ridge tile changing -- builds the
      // map whole (`changedControlTiles`).
      const changed =
        this.controlTex !== null && this.controlMap !== null && this.controlInputs !== null
          ? changedControlTiles(this.controlInputs, composed.input, surface)
          : null;
      if (changed !== null && this.controlTex !== null && this.controlMap !== null) {
        controlTexels = updateControlMapRegion(this.controlMap, composed.input, changed, undefined, surface);
        this.controlTex.a.needsUpdate = true;
        this.controlTex.b.needsUpdate = true;
        if (this.controlTex.c !== null) this.controlTex.c.needsUpdate = true;
      } else {
        const map = buildControlMap(composed.input, surface);
        const control = { ...controlTexturePair(map), c: controlTextureC(map) };
        this.controlTex?.a.dispose();
        this.controlTex?.b.dispose();
        this.controlTex?.c?.dispose();
        this.controlTex = control;
        this.controlMap = map;
        controlTexels = map.width * map.height;
        this.groundMat.uniforms.uControlA.value = control.a;
        this.groundMat.uniforms.uControlB.value = control.b;
        // Control C exists exactly when the input is wet (the wet material is
        // the only one with the sampler); a dry map binds nothing here.
        if (control.c !== null && this.groundMat.wet) this.groundMat.uniforms.uControlC.value = control.c;
      }
      this.controlInputs = snapshotControlInputs(composed.input, surface);
    }
    this.lastTerrainRebuild = {
      tiles: build.rebuiltTiles,
      texels: controlTexels,
      full: build.rebuiltTiles === composed.input.width * composed.input.height,
    };
    // The decal pool's local ground tone reads the same input the ground and
    // the control map were built from (fix round 2) -- refreshed on every
    // rebuild, since its draw mask is the one the ground just drew.
    this.decalGround = makeDecalGroundSource(
      composed.input,
      this.opts.terrainTones,
      this.opts.background,
      this.overlayColor(SHOULDER_TONE_KEY),
      graph
    );

    // The GROUND alone draws through `GroundMaterial` -- the one material here
    // that carries the six-slot albedo blend. Scatter, the residual
    // layer and every building box take the plain vertex-coloured
    // `terrainMat`; every one of them is lit by the same scene sun now, which
    // is what the ground's own private light used to do for it alone.
    //
    // Shadows are asymmetric across these layers, deliberately. RECEIVING is
    // universal: every terrain layer is ground, or lies on it, and must darken
    // under a building or a tank. CASTING is not. Scatter marks and the
    // residual layer are FLAT polygons lying IN the surface -- a caster
    // coplanar with its own receiver is the textbook acne case, and a mark has
    // no height to throw anything with. The GROUND is a real judgement rather
    // than an obvious one: a ridge genuinely could shadow the valley beside
    // it, but a self-shadowing heightfield is also where a bias tuned for
    // objects (`lighting.ts`) shows up as acne along every slope -- so it
    // stays off here, as something to measure on screen and turn on
    // deliberately, not to assume.
    // Every layer this method builds stands still until the next rebuild
    // replaces it: built once, matrices composed once (`static-matrix.ts`).
    //
    // Chunked on a map larger than 48 x 48 (`terrain/chunks.ts`), so the frustum can skip the parts
    // the camera cannot see; one mesh, built as ever, on every other map. A splice names the tiles
    // it re-emitted (`build.dirtyTiles`) and only the chunks holding one are rebuilt.
    // GH-1226 S5: before the ground's first node adoption (a record installed after the twin exists throws).
    this.installGroundBlend();
    if (this.groundLayer === null || this.scatterLayer === null) {
      this.groundLayer = new ChunkedMeshLayer(this.scene, 'ground', this.groundMat, true, (data, opts) => toGeometry(data, opts));
      this.scatterLayer = new ChunkedMeshLayer(this.scene, 'scatter', this.terrainMat, true, (data, opts) => toGeometry(data, opts));
    }
    // A collapse on a chunked map cuts ONE touched chunk now (the one holding the collapsed footprint) and the rest one a frame
    // (`advanceTerrainChunks`), so no frame pays for four chunks at a straddled corner (GH-1819, cut C; measured on Metal: about
    // 15 to 20 ms a chunk). The ground and the scatter take the same chunk in the same frame: their queues are identical.
    const paced = { priority: build.changedTiles, perFrame: this.terrainChunkSpent ? 0 : 1 };
    this.groundLayer.update(build.state.groundSource, build.dirtyTiles, paced);
    this.scatterLayer.update(build.state.scatterSource, build.dirtyTiles, paced);
    this.terrainMesh = this.groundLayer.root;
    this.scatterMesh = this.scatterLayer.root;
    // GH-943 P2 (T1): every ground mesh this update made carries the LEGACY `groundMat` (a full build, a collapse splice, a chunk
    // re-slice alike: `ChunkedMeshLayer.place`), so the node twin is adopted here, on every rebuild. A no-op on legacy.
    this.adoptNodeMaterials(this.terrainMesh);

    this.residualMesh = freezeStatic(new THREE.Mesh(toGeometry(composed.residual), this.terrainMat));
    this.residualMesh.receiveShadow = true;
    this.scene.add(this.residualMesh);

    for (const box of composed.buildings) {
      // A box is extruded, and `{ normals: 'compute' }` is what makes its
      // walls shade as walls instead of taking the up-fill default and
      // lighting like the ground they stand on.
      const mesh = freezeStatic(new THREE.Mesh(toGeometry(box.mesh, { normals: 'compute' }), this.terrainMat));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.structureBoxes.set(box.structureIndex, mesh);
      this.structureFootprintTiles.set(box.structureIndex, box.tiles);
      this.scene.add(mesh);
    }

    // Task 6, seam fix 4: `composed.decorPlacements` is `composeTerrain`'s
    // own `TerrainInput` run through `decorPlacements` -- see that
    // function's own doc comment for why giving `composeTerrain` a decor
    // layer, rather than reconstructing an `input` here, is the coherent
    // choice (this method has no `TerrainInput` of its own to reach for).
    // GH-1167 S5: with a field, the `grass` family (the Meshy tufts) is filtered out AFTER placement, so every other placement's
    // roll, family and position is today's (pin P2). The green theme remaps no family, so its tufts are `grass`.
    const decorPlacements = grassTones === null ? composed.decorPlacements : composed.decorPlacements.filter((p) => p.family !== 'grass');
    this.decorGroup = buildDecorMesh(
      decorPlacements,
      this.decorSet,
      this.sway,
      this.opts.terrainTones.decorColors,
      this.opts.weather === 'rain'
    );
    this.scene.add(freezeStatic(this.decorGroup));
    // GH-943 P2 (T1): the decor is rebuilt wholesale on every rebuild, with new sway materials: adopted here, before the
    // environment below, so the class table adopts the material that draws. A no-op on legacy.
    this.adoptNodeMaterials(this.decorGroup);
    // GH-1167 S5: the field, from the very input and surface the ground was just built from. Spliced on a collapse.
    this.syncGrassField(grassTones, composed.input, build.state.surface, build.dirtyTiles);
    // GH-1226 S5: the height-blend field, from the very surface the ground was just built from. Spliced on a collapse.
    this.syncGroundBlend(build.state.surface);

    // The textured half of the same placement list. `buildDecorMesh` above
    // and this partition it by family rather than competing for it -- a
    // placement whose family is textured has no entry in `decorSet` and is
    // skipped there, and one whose family is not is skipped here.
    this.texturedDecorGroup = buildTexturedDecorMesh(
      composed.decorPlacements,
      this.texturedDecorSet,
      chunkGridFor(composed.input.width, composed.input.height, 'ditch')
    );
    this.scene.add(freezeStatic(this.texturedDecorGroup));

    // Ground plan 2, Task 5: the one prop batch, from the same `input` as
    // the decor above. `null` when nothing is placed or nothing loaded.
    this.propMesh = buildPropMesh(composed.propPlacements, this.propSet);
    if (this.propMesh !== null) this.scene.add(freezeStatic(this.propMesh));
    // L1 (GH-943): scenery (props, trees, foliage) is the `prop` class. These meshes are rebuilt
    // on every terrain rebuild, so they are adopted here, after each one.
    if (this.environment !== null) {
      for (const root of [this.decorGroup, this.texturedDecorGroup, this.propMesh]) {
        root?.traverse((o) => {
          const mat = (o as THREE.Mesh).material;
          // Ground litter (`decor-sand`) lies on the ground and reads as it: no environment.
          if (mat) this.environment?.adopt(Array.isArray(mat) ? mat : [mat], envClassOfDecorMesh(o.name));
        });
      }
    }
  }

  /**
   * Task B3.9: the renderer-side counterpart of `PixiRenderer.
   * bumpStructureWear`'s lazy grow (`renderer.ts:1792-1799`) -- returns the
   * per-structure wear-step array, growing it (and copying whatever it
   * already held) the first time `sim.structureCount` outgrows it. Returns
   * the array rather than relying on the caller re-reading `this.
   * structureWear` afterward so nothing here needs a non-null assertion to
   * use what it just assigned.
   */
  private ensureStructureWear(): Uint8Array {
    const current = this.structureWear;
    if (current && current.length >= this.sim.structureCount) return current;
    const next = new Uint8Array(this.sim.structureCount);
    next.fill(0xff); // never a real structureWearStep() output (range 0..8)
    if (current) next.set(current);
    this.structureWear = next;
    return next;
  }

  /**
   * Task B3.9: the incremental half of `structureHit` -- recomputes ONLY
   * the hit structure's own box geometry, and only when `dirty.ts`'s
   * eight-step wear quantisation says the hit actually crossed a visible
   * step. Called from `onEvents` since Task B3.10 (that wiring is a single
   * call, exactly as this method was built to make it -- see `onEvents`'s
   * own doc comment on `structureHit`).
   *
   * A structure with no tracked footprint (arted -- drawn by
   * `StructureInstancer` instead, see `structureBoxes`'s own doc comment --
   * or simply unknown) is a silent no-op, matching this class's own
   * "truthful no-op, not a fabricated answer" discipline for input this
   * backend has nothing to draw for.
   */
  applyStructureHit(structure: number): void {
    const tiles = this.structureFootprintTiles.get(structure);
    if (!tiles) return;
    const wear = this.ensureStructureWear();
    const st = this.sim.structures;
    const result = dirtyForStructureHit(tiles, wear[structure], st.hp[structure], st.maxHp[structure]);
    wear[structure] = result.wearStep;
    if (!result.dirty) return;

    const type = this.sim.structureTypes[st.typeIdx[structure]];
    const footprint: StructureFootprint = {
      tiles,
      heightPx: type.heightPx,
      colorKey: type.color,
      hp: st.hp[structure],
      maxHp: st.maxHp[structure],
    };
    const input: TerrainInput = {
      width: this.sim.width,
      height: this.sim.height,
      decor: this.retained.decor,
      elevation: this.retained.elevationLevels,
      blocked: this.sim.blocked,
      cover: this.sim.cover,
    };
    const data = buildBuildings(input, [footprint], this.opts.terrainTones, this.opts.resolveColor, this.opts.background, tiles);

    const previous = this.structureBoxes.get(structure);
    if (previous) {
      this.scene.remove(previous);
      previous.geometry.dispose();
    }
    // The same three lines `rebuildTerrain` uses for a box, and they have to
    // be: this replaces one box in place, so a damaged building that shaded or
    // cast differently from its undamaged neighbours would announce which one
    // has been shot at.
    const mesh = freezeStatic(new THREE.Mesh(toGeometry(data, { normals: 'compute' }), this.terrainMat));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.structureBoxes.set(structure, mesh);
    this.scene.add(mesh);
  }

  /**
   * Task B3.9: the incremental half of `structureDestroyed`. Removes the
   * dead structure's own box mesh directly (O(1) -- no rebuild needed to
   * make a box disappear, only to make one appear correctly shaped
   * elsewhere) when this structure had one (un-arted only, see
   * `structureBoxes`'s own doc comment), then flags a full `rebuildTerrain`
   * for the ground/scatter retessellation ANY structure's death owes:
   * those layers read every LIVE structure's raw `blocked` state
   * UNCONDITIONALLY, arted or not (`composeTerrain`'s own comment; the
   * `underBuilding` ground wash and scatter's own "skip blocked
   * tiles" branches all read `sim.blocked` directly, never `structureBoxes`
   * or `structureFootprintTiles`), and have no per-structure invalidation
   * of their own (see this module's own `dirty.ts` top comment). Death is a
   * one-shot event per structure, not a several-times-a-second one --
   * unlike `structureHit`, there is no quantisation to defeat here, so a
   * full rebuild's cost is paid once per structure's whole life, not once
   * per round fired at it. See this task's report for the measured
   * reasoning and the numbers that back this choice over a second
   * per-tile splice mechanism for those three layers.
   *
   * Called from `onEvents` since Task B3.10, same as `applyStructureHit`.
   * That wiring's own review caught a real defect this method shipped with:
   * `terrainDirty` used to be set only inside the `tiles` branch below, so
   * an ARTED structure's death -- no tracked footprint, hence no `tiles` --
   * fell through as a silent no-op that never flagged the ground beneath
   * it. Every shipped structure type has art (`main.ts`'s
   * `STRUCTURE_SPRITES`), so that was the ONLY path any real mission ever
   * took: the wreck sprite would swap in (`updateStructures`'s own
   * per-frame path, unaffected) while the ground stayed permanently
   * blocked-looking underneath it, on every map, for every building. Fixed
   * by setting the flag unconditionally -- `tiles` still gates the box
   * removal and the `dirtyForStructureDestroyed` call (meaningless without
   * a tracked footprint), but not the flag itself.
   */
  applyStructureDestroyed(structure: number): void {
    const mesh = this.structureBoxes.get(structure);
    if (mesh) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      this.structureBoxes.delete(structure);
    }
    const tiles = this.structureFootprintTiles.get(structure);
    this.structureFootprintTiles.delete(structure);
    if (tiles) {
      const dirty = dirtyForStructureDestroyed(tiles);
      if (dirty.kind === 'unblocked') this.terrainDirty = true;
      return;
    }
    this.terrainDirty = true;
  }

  /**
   * Throws the collapse shroud over a structure that has just died, and
   * starts the standing-mesh hold that lets the wreck swap happen inside it
   * (`units/collapse-shroud.ts`'s own top comment is the whole argument;
   * this method is the `Sim`-facing glue that file deliberately has none of).
   *
   * COVERAGE IS DERIVED, NEVER CONSTANT, and it is derived from two sources
   * because neither alone is right:
   *
   *   - The FOOTPRINT (`minX`..`maxX`, `minY`..`maxY`) is what the sim says
   *     this structure occupies, and it is authoritative for ground extent --
   *     a `per_tile` wall run is one structure per tile, a mosque is 3x3.
   *   - The MESH BOUNDS are what is actually on screen, and a building model
   *     routinely overhangs its own footprint (the mosque measures 3.60 wide
   *     over a 3-tile footprint). Height comes from here and nowhere else:
   *     `heightPx` is off by 3.8x on that same building, see
   *     `buildingMeshBounds`' own doc comment.
   *
   * Taking the larger of the two per horizontal axis covers whichever is
   * bigger without ever under-covering either.
   *
   * The billboard path (`&nomesh`, or a type with no mesh loaded) has no mesh
   * to measure and reads its SHEET's own drawn height instead
   * (`billboardDrawSize`, the same formula `collapseBillboardGeometry` sizes
   * the falling quad with). Not `structureTypes[...].heightPx`, which was
   * tried and photographed under-covering: that is the authored WALL height,
   * and for the mosque it is 34 lift-px (0.87 world units) against a sprite
   * the same path draws several times taller. `heightPx` survives only as the
   * last resort for a type with no sheet at all -- the un-arted case
   * `beginCollapse` itself bails on.
   *
   * The hold is set only when there is a standing clone to hold. Without
   * that guard a structure destroyed before `updateBuildingMeshes` had ever
   * instantiated its idle clone would spend the hold with NOTHING drawn where
   * the building is, which is the same hard cut this exists to remove, merely
   * inverted.
   */
  private beginCollapseShroud(structure: number, cx: number, cy: number): void {
    const st = this.sim.structures;
    const type = this.sim.structureTypes[st.typeIdx[structure]];
    const bounds = this.drawnBuildingSize(structure);
    const footprintW = st.maxX[structure] - st.minX[structure] + 1;
    const footprintD = st.maxY[structure] - st.minY[structure] + 1;
    const width = bounds ? Math.max(footprintW, bounds.x) : footprintW;
    const depth = bounds ? Math.max(footprintD, bounds.z) : footprintD;
    const height = bounds ? bounds.y : type.heightPx * WORLD_Y_PER_LIFT_PIXEL;
    const worldY = groundWorldY(this.retained.elevation, this.sim.width, this.sim.height, cx, cy);
    // `structure` as the scatter seed: stable across a replay, never a clock,
    // never sim state that could feed back -- the same presentation-hash rule
    // `collapseYawTurns` at the call site already follows.
    this.collapseShrouds.spawn(cx, worldY, cy, width, depth, height, structure);
    if (bounds && this.hasIdleMesh(structure)) {
      this.buildingMeshSwapHold.set(structure, COLLAPSE_SHROUD_SWAP_DELAY_MS);
    }
    // GH-2190: a wreck still loading may hold the standing building under this cloud for no longer than the cloud lasts, counted
    // from now (the swap hold above included).
    this.wreckHoldLeftMs.set(structure, COLLAPSE_SHROUD_DURATION_MS);
  }

  /**
   * The vehicle counterpart of `beginCollapseShroud` above -- the dust cloud
   * that covers a killed vehicle at the instant it dies, so the
   * living-mesh -> wreck-mesh reveal happens hidden inside it.
   *
   * Two things differ from the building version, and both are decisions
   * rather than omissions.
   *
   * **NO SWAP-HOLD (R-S).** `beginCollapseShroud` sets
   * `buildingMeshSwapHold` because a building's wreck swap is INSTANTANEOUS
   * -- `updateBuildingMeshes` would otherwise exchange the two clones on the
   * very next frame, in plain sight. A vehicle's is not: `stepVehicleDeath`
   * holds the living body through `MESH_DEATH_SECONDS` (400 ms) before it
   * reveals the `death_root`. Spawned here at the kill instant, the shroud
   * has bloomed by `COLLAPSE_SHROUD_DURATION_MS *
   * COLLAPSE_SHROUD_BLOOM_FRACTION` (192 ms) and still holds full density to
   * `* COLLAPSE_SHROUD_HOLD_FRACTION` (840 ms), so the reveal lands inside
   * the dense window with nothing to add. That containment is pinned as a
   * TEST rather than asserted here --
   * `units/mesh-vehicle.test.ts`'s "the vehicle needs no swap-hold (R-S)",
   * which derives both ends from the constants so a later retune of either
   * side fails loudly instead of silently uncovering the swap.
   *
   * **No shroud at all without measured bounds.** A type whose GLB has not
   * loaded (`&nomesh`, or any frame before the fetch resolves) has no mesh
   * swap to hide and no body to size a cloud from, and
   * `CollapseShroudManager.spawn` would refuse a zero-sized one anyway. The
   * rest of the blast still fires; only the cover it was covering is absent.
   */
  private beginVehicleCollapseShroud(templateKey: string, x: number, y: number, worldY: number): void {
    const bounds = this.vehicleMeshBounds.get(templateKey);
    if (!bounds) return;
    // `x`/`y` (the death tile) as the scatter seed rather than the entity id:
    // stable across a replay, never a clock, never sim state that could feed
    // back -- the same presentation-hash rule `killYawTurns` at the call site
    // follows. `tileHash` is the project's own, already used for exactly this.
    this.collapseShrouds.spawn(x, worldY, y, bounds.x, bounds.z, bounds.y, tileHash(Math.floor(x), Math.floor(y)));
  }

  /**
   * Counts down every owed standing-mesh hold and drops the ones that expire
   * this frame -- run from `frame()` beside `stepBuildingMeshSettle` for the
   * same "independent, additive layer" reason that method's own doc comment
   * gives. `updateBuildingMeshes` does the actual swap the next time it runs,
   * once the entry is gone.
   *
   * Frame-clock driven (`dtMs`), never the sim's tick: the shroud it is
   * synchronised with ages on the same clock, and a hold measured in ticks
   * would drift against the cloud that has to hide it.
   */
  private stepCollapseShrouds(dtMs: number): void {
    // GH-2190: the wreck-load hold runs down on the same clock as the cloud it stands under.
    for (const [structure, left] of this.wreckHoldLeftMs) if (left > 0) this.wreckHoldLeftMs.set(structure, Math.max(0, left - dtMs));
    if (this.buildingMeshSwapHold.size === 0) return;
    for (const [structure, remaining] of this.buildingMeshSwapHold) {
      const left = remaining - dtMs;
      if (left <= 0) this.buildingMeshSwapHold.delete(structure);
      else this.buildingMeshSwapHold.set(structure, left);
    }
  }

}

/** Where a per-tile structure's root sits: what the clone path writes to
 *  `position`, `rotation.y` and `scale`. `sy` is the settled height scale. */
interface InstanceRootSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  /** A non-per-tile building's template root rotation, whole; absent, the facing is `yaw` about Y alone. */
  readonly quat?: THREE.Quaternion;
}

const ROOT_POS = new THREE.Vector3();
const ROOT_QUAT = new THREE.Quaternion();
const ROOT_SCALE = new THREE.Vector3();
const ROOT_AXIS_Y = new THREE.Vector3(0, 1, 0);
const INSTANCE_SCRATCH = new THREE.Matrix4();
const STANDING_AT = new THREE.Vector3();

/** The matrix a clone's root would have for `spec`, with `heightFactor` on Y. */
function instanceRootMatrix(spec: InstanceRootSpec, heightFactor: number, out: THREE.Matrix4): THREE.Matrix4 {
  ROOT_POS.set(spec.x, spec.y, spec.z);
  if (spec.quat !== undefined) ROOT_QUAT.copy(spec.quat);
  else ROOT_QUAT.setFromAxisAngle(ROOT_AXIS_Y, spec.yaw);
  ROOT_SCALE.set(spec.sx, spec.sy * heightFactor, spec.sz);
  return out.compose(ROOT_POS, ROOT_QUAT, ROOT_SCALE);
}

/** `StructureFootprint` plus the one fact `buildBuildings` itself does not
 *  need but `composeTerrain`'s own per-structure split does: which structure
 *  TYPE this is, so it can be asked of `hasArt`. */
interface IndexedStructureFootprint extends StructureFootprint {
  readonly structureTypeId: string;
}

/**
 * Every LIVING structure, as the plain-array snapshot `buildBuildings`
 * needs -- the pure builder must stay ignorant of `Sim`, so this is where
 * that boundary is actually crossed. Walks every tile once (same cost
 * `rebuildTerrain`'s own `TerrainInput` assembly already pays elsewhere)
 * asking `structureAt`, rather than trusting `structures.minX/maxX/minY/
 * maxY` as a solid rectangle -- a `per_tile` structure (a fence, a wall
 * run) is NOT a filled rectangle, and `structureAt` is the one query that
 * already gets this right for every structure shape the sim has.
 *
 * Keyed by structure INDEX (`sim.structures`' own array index -- the same
 * index a `structureHit`/`structureDestroyed` event's `structure` field
 * carries), not merely collected into an array: `structureFootprintsFor` and
 * `composeTerrain` both need that index for their own reasons (the former to
 * preserve its own pre-B3.9 array-order contract, the latter to key
 * `ComposedBuildingBox` so `ThreeRenderer` can cache tiles per structure for
 * O(footprint) incremental updates) -- one walk, two consumers, rather than
 * two copies of the same `structureAt` scan.
 *
 * A demolished structure never appears: `structureAt` returns -1 the moment
 * `alive` drops to 0 (and `destroyStructure` unblocks its whole footprint
 * besides), so this walk simply never visits its tiles.
 */
function walkStructureFootprints(sim: Sim): Map<number, IndexedStructureFootprint> {
  const { width, height, structures: st, structureTypes } = sim;
  const tilesByStructure = new Map<number, number[]>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sIdx = sim.structureAt(x, y);
      if (sIdx < 0) continue;
      const tiles = tilesByStructure.get(sIdx);
      if (tiles) tiles.push(y * width + x);
      else tilesByStructure.set(sIdx, [y * width + x]);
    }
  }
  const result = new Map<number, IndexedStructureFootprint>();
  for (const [sIdx, tiles] of tilesByStructure) {
    const type = structureTypes[st.typeIdx[sIdx]];
    result.set(sIdx, {
      tiles,
      heightPx: type.heightPx,
      colorKey: type.color,
      hp: st.hp[sIdx],
      maxHp: st.maxHp[sIdx],
      structureTypeId: type.id,
    });
  }
  return result;
}

/**
 * Still draws no distinction between a structure with sprite art and one
 * without, even after Task B3.7 gave `ThreeRenderer` its own art atlas
 * (`structureIdle`): this function's own JOB is "every living structure,
 * unconditionally" -- `packages/app/src/terrain-parity.test.ts` relies on
 * exactly that neutrality to prove `buildBuildings` boxes EVERY structure
 * when handed an unfiltered snapshot, independent of whatever a real
 * `ThreeRenderer` instance has or has not loaded. `composeTerrain` (below)
 * is where art-aware filtering actually happens now, via `walkStructureFootprints`
 * directly -- this function stays the neutral, whole-map snapshot it always
 * was, just sharing that walk instead of repeating it.
 *
 * Module-level (not a private method) and exported so
 * `packages/app/src/terrain-parity.test.ts` can build the same
 * `StructureFootprint[]` snapshot from its own `Sim` without maintaining a
 * second copy of this walk -- Task B2.8 duplicated it there verbatim
 * because this method was both private and, at the time, in a file B2's
 * later tasks were barred from editing. Task B3.1 lifts that bar: this is
 * now the one copy, reached from `ThreeRenderer` internally and from the
 * test (a `*.test.ts` file, exempt from the bundle-rule lint that would
 * otherwise stop `packages/app` from statically importing `@lions/render/
 * three`) via `@lions/render/three`.
 */
export function structureFootprintsFor(sim: Sim): StructureFootprint[] {
  return Array.from(walkStructureFootprints(sim).values());
}

/** `composeTerrain`'s per-structure output: which structure (by index into
 *  `sim.structures`), which tiles it occupies (cached by the caller for
 *  later O(footprint) incremental rebuilds), and its box geometry. */
export interface ComposedBuildingBox {
  readonly structureIndex: number;
  readonly tiles: readonly number[];
  readonly mesh: MeshData;
}

/** `composeTerrain`'s full result -- one entry per terrain layer
 *  `rebuildTerrain` used to build inline before Task B3.9 lifted this out. */
export interface ComposedTerrain {
  /** The `TerrainInput` every layer below was built from -- the DRAW mask,
   *  not the sim's. Surfaced so `rebuildTerrain` builds the ground's control
   *  map from exactly the grid the ground itself saw (F-21), without this
   *  pure function paying for a GPU-only grid on every test call. */
  readonly input: TerrainInput;
  readonly ground: MeshData;
  readonly scatter: MeshData;
  /** The fallback-only layer: a blocked, non-ridge tile that belongs to no
   *  live structure at all (`buildBuildings`'s own `FALLBACK_HEIGHT_PX`
   *  case, "never reached on any shipped map" per that file's own doc
   *  comment, but still correct and still tested). Every LIVE structure's
   *  own tiles are excluded from this layer's input regardless of whether
   *  it has art -- see `withoutLiveStructures` below -- so it can never
   *  double-draw a box a `ComposedBuildingBox` entry, or a
   *  `StructureInstancer` sprite, already covers. */
  readonly residual: MeshData;
  /** One entry per LIVE, un-arted structure. */
  readonly buildings: readonly ComposedBuildingBox[];
  /**
   * Task 6, seam fix 4: `decorPlacements(input)` over this same call's own
   * `TerrainInput` -- surfaced here rather than left for `rebuildTerrain` to
   * reconstruct a second `TerrainInput` from `retained`/`sim` fields, which
   * is what the brief's original snippet needed and did not have. Plain
   * data, not GPU geometry (unlike every other field on this interface):
   * `rebuildTerrain` is what turns it into a `THREE.Group` via
   * `buildDecorMesh`, the same "compose is pure, the caller builds GPU
   * state" split `ground`/`scatter`/`buildings` already draw.
   */
  readonly decorPlacements: readonly DecorPlacement[];
  /** Ground plan 2, Task 5: `propPlacements(input)` over the same `input` as
   *  `decorPlacements`. Plain data, like it. */
  readonly propPlacements: readonly PropPlacement[];
}

/**
 * The decor placements for `input`, spliced from `prev` around `changed` (the
 * terrain diff) where it can: `changed` plus anything only decor reads (the
 * boulder mask), grown by `DECOR_SPLICE_RADIUS_TILES` -- wider than the
 * ground's margin, because a clump member lands up to a tile from the tile
 * that seeds it. Nothing changed is the last build's placements, the same
 * array; a `prev` placed from another density or theme is a full placement.
 * Byte-identical to `buildDecorPlacements(input)` either way
 * (`packages/app/src/terrain-splice.test.ts`).
 */
function spliceDecor(
  prev: TiledDecorPlacements,
  changed: Uint8Array,
  input: TerrainInput,
  surface: TerrainSurface
): TiledDecorPlacements {
  const own = changedDecorTiles(prev, input, SCATTER_DENSITY);
  if (own === null) return buildDecorPlacements(input, SCATTER_DENSITY, surface);
  let any = false;
  for (let t = 0; t < own.length; t++) {
    if (changed[t] !== 0) own[t] = 1;
    if (own[t] !== 0) any = true;
  }
  if (!any) return prev;
  const dirty = spliceMask(own, input.width, input.height, DECOR_SPLICE_RADIUS_TILES);
  return spliceDecorPlacements(prev, dirty, input, surface, SCATTER_DENSITY);
}

/** `sim.blocked`, with every currently-live structure's own tiles zeroed
 *  out -- what the RESIDUAL layer's input needs so its tile walk only ever
 *  reaches the fallback case (a blocked tile no structure claims at all),
 *  never a REAL structure's tiles, whether or not that structure has art.
 *  Deliberately broader than the old `maskArtedStructures` this replaces
 *  (Task B3.9): that function only masked ARTED structures, because the
 *  merged `buildBuildings` call still needed every un-arted structure's
 *  tiles left `blocked` so its own single pass could box them. Now that
 *  every un-arted structure gets its own `ComposedBuildingBox` instead, the
 *  residual layer needs NO live structure's tiles at all -- masking only
 *  arted ones would leave every un-arted structure double-drawn, once by
 *  its own box and once by the residual layer's fallback branch. */
function withoutLiveStructures(sim: Sim, footprints: ReadonlyMap<number, IndexedStructureFootprint>): Uint8Array {
  const masked = Uint8Array.from(sim.blocked);
  for (const footprint of footprints.values()) {
    for (const ti of footprint.tiles) masked[ti] = 0;
  }
  return masked;
}

/**
 * Task B3.9: `rebuildTerrain`'s own body, lifted into a pure function so the
 * WIRING it performs -- ground/scatter/grove read the sim's raw `blocked`
 * unconditionally, regardless of `hasArt`; a structure's own box is skipped
 * entirely when `hasArt` says so, rather than drawn and hidden -- is
 * testable under `environment: 'node'` the same way `structureFootprintsFor`
 * already is (`packages/app/src/terrain-parity.test.ts` constructs a real
 * `Sim` there; `ThreeRenderer` itself is the only thing in this file that
 * cannot exist under node, because it constructs a real
 * `THREE.WebGLRenderer`). A review of the task before this one named the
 * missing case directly: nothing previously caught a break that fed
 * `buildGround` the ART-MASKED blocked array instead of the raw one, which
 * would make an arted structure's own ground tile read as open instead of
 * `underBuilding`-washed the moment its sheet finished loading -- this
 * function's own shape (ground/scatter built from the untouched
 * `input`, buildings alone built from a filtered view) is what a test can
 * now assert directly against a real `Sim` with `hasArt` both true and
 * false for the same structure.
 *
 * Buildings split three ways here, not built as one merged pass: `residual`
 * (the always-near-empty fallback layer, `withoutLiveStructures`'s own doc
 * comment), and one `ComposedBuildingBox` per live, un-arted structure --
 * each built by restricting `buildBuildings`'s walk to exactly that
 * structure's own tiles (`buildings.ts`'s own `tiles` parameter, this same
 * task). That split is what lets `ThreeRenderer.applyStructureHit` recompute
 * a SINGLE structure's box in O(its own footprint) rather than re-walking
 * the whole map -- see this task's report for the measured fraction.
 *
 * Task 6 adds `decorPlacements` (scattered rocks/bushes/grass/trees/slabs)
 * over the same `input` every other layer here already reads -- the
 * coherent place for it precisely because `input` is otherwise built
 * privately inside this function and unreachable from outside (seam
 * problem 4 in that task's own brief).
 */
export function composeTerrain(
  sim: Sim,
  decor: Uint8Array | null,
  elevation: Uint8Array | null,
  hasArt: (structureId: string) => boolean,
  tones: TerrainTones,
  resolveColor: ((key: string) => string) | undefined,
  background: string
): ComposedTerrain {
  return composeTerrainFrom(null, sim, decor, elevation, hasArt, tones, resolveColor, background).composed;
}

/** `composed.ground` and `composed.scatter` of a chunk-source build: no whole-map mesh exists to hand back. */
const NO_MESH: MeshData = { positions: new Float32Array(0), colors: new Float32Array(0), indices: new Uint32Array(0) };

/** `composeTerrainFrom`'s result: the composed layers, the state the next
 *  rebuild splices against, and how many ground tiles this one re-emitted
 *  (`width * height` for a full build) -- reported, so a capture can tell a
 *  splice from a full rebuild without timing it. */
export interface ComposedTerrainBuild {
  readonly composed: ComposedTerrain;
  readonly state: TerrainBuildState;
  readonly rebuiltTiles: number;
  /** The tiles the ground and scatter splice re-emitted (1 = re-emitted), or null for a full
   *  build. What lets the chunked layers rebuild only the chunks that hold one
   *  (`terrain/chunk-layer.ts`). */
  readonly dirtyTiles: Uint8Array | null;
  /** The tiles whose OWN inputs changed (a collapsed footprint), before the splice margin widened them into `dirtyTiles`; null for
   *  a full build. What orders a paced re-emit: the chunks holding these are cut first (`ChunkedMeshLayer.update`). */
  readonly changedTiles: Uint8Array | null;
}

/**
 * `composeTerrain`, splicing the ground and scatter meshes from `prev` (the
 * last build's state) where it can: only the tiles whose inputs changed, plus
 * `SPLICE_RADIUS_TILES` around them, are re-emitted, and the rest are copied
 * (`terrain/incremental.ts`, `terrain/tiled-mesh.ts`). The result is
 * byte-identical to a full build -- `packages/app/src/terrain-splice.test.ts` holds it there
 * after real collapses on shipped maps -- which is what lets a building
 * collapse stop paying for the whole map. With `prev` null, or a `prev` that
 * cannot be compared (another map, replaced decor or elevation), it is a full
 * build. The decor placements splice the same way, with their own wider
 * margin (`spliceDecor`). Every other layer (residual, boxes, prop
 * placements) is rebuilt in full either way: together they cost a few
 * milliseconds. Prop placements cannot splice per tile: they are sorted and
 * spaced map-wide under a cap (`prop-place.ts`).
 */
/** The draw mask (`terrain/draw-mask.ts`) with a crown's tiles cleared. */
function crownDrawMask(sim: Sim, crown: Uint8Array | null): Uint8Array {
  const mask = drawBlockedMask(sim);
  return crown ? unterraceCrowns(mask, crown) : mask;
}

export function composeTerrainFrom(
  prev: TerrainBuildState | null,
  sim: Sim,
  decor: Uint8Array | null,
  elevation: Uint8Array | null,
  hasArt: (structureId: string) => boolean,
  tones: TerrainTones,
  resolveColor: ((key: string) => string) | undefined,
  background: string,
  /** Crown summits (`terrain/crown.ts`): the tiles drawn as a smooth dome
   *  rather than a terrace, or null for none. `elevation` must already carry
   *  their lift. */
  crown: Uint8Array | null = null,
  /** `opts.weather === 'rain'`: control C is baked (GH-871 P4). */
  wet: boolean = false,
  /** GH-1167 S5: the scatter's sward strokes (`ScatterOptions.swardMarks`); `false` on a node boot that draws the 3D grass field. A
   *  `prev` built with the other value is not spliced from: the build is full. */
  swardMarks: boolean = true,
  /**
   * GH-1819, cut C. `'whole'` (the default, and every map of 48x48 or less): build the whole-map ground and scatter and keep
   * them, so a collapse can splice them (`state.ground`). `'chunks'` (a CHUNKED map): hold NO whole-map build; the chunk
   * layers cut each chunk straight from the tile emitters over this build's own inputs (`state.groundSource`), and a collapse
   * or a restored graphics context re-emits the chunks it touched from those inputs. `composed.ground` and `composed.scatter`
   * are then empty (the renderer reads the layers' sources). The chunk bytes are the same either way (`chunk-build.test.ts`).
   */
  retain: 'whole' | 'chunks' = 'whole'
): ComposedTerrainBuild {
  const input: TerrainInput = {
    width: sim.width,
    height: sim.height,
    decor,
    elevation,
    // The DRAW mask, not the sim's: a live low-profile structure (fence,
    // compound wall) stands on the ground rather than covering it, so its
    // tiles draw as open ground under the mesh -- terrain/draw-mask.ts.
    // A crown summit leaves it too, so it draws as a dome (`terrain/crown.ts`).
    blocked: crownDrawMask(sim, crown),
    // Read only by `decorPlacements`, to seat the rocks on a crown's slope.
    crown,
    cover: sim.cover,
    // Read only by `decorPlacements`'s `boulder` family below -- ground/
    // scatter/buildings are indifferent to it, the same reason a
    // ridge's `^` needs no layer of its own here either.
    boulder: sim.boulder,
    // The theme's grove species, read only by `decorPlacements` below.
    groveFamily: tones.groveFamily,
    // GH-322: the theme's extra open-ground decor, read only by
    // `decorPlacements`. Absent on every theme but `highland`.
    openScatter: tones.openScatter,
    // GH-871: the wetland's remap and waterside tree. Read by the decor pass (T6b/T6c).
    familyRemap: tones.familyRemap,
    waterside: tones.waterside,
    // GH-871 P4: set under rain only, so a dry input has no `wet` key at all.
    ...(wet ? { wet: true as const } : {}),
    // GH-871 P3: the wetland's own yard and roadside prop mixes, read by `propPlacements`.
    propMix: tones.propMix,
  };
  // One surface for both builders and for the diff -- each used to build its
  // own from the same `input`.
  const surface = buildTerrainSurface(input);
  const changed = prev === null || prev.swardMarks !== swardMarks ? null : changedTerrainTiles(prev, input, surface);
  let groundTiled: TiledMeshData | null = null;
  let scatterTiled: TiledMeshData | null = null;
  let decorTiled: TiledDecorPlacements;
  let rebuiltTiles: number;
  let dirtyTiles: Uint8Array | null = null;
  // A chunk-source build reads its inputs again later (a collapse re-emits a chunk, a restored context re-emits them all), so
  // it reads COPIES of the two arrays the world writes in place: `sim.cover`, and a draw mask that is fresh per build anyway.
  // The whole-map build reads them once, now.
  const frozen = retain === 'chunks' ? { blocked: input.blocked.slice(), cover: input.cover.slice() } : undefined;
  const sourceInput: TerrainInput = frozen === undefined ? input : { ...input, blocked: frozen.blocked, cover: frozen.cover };
  if (prev !== null && changed !== null) {
    const dirty = spliceMask(changed, input.width, input.height);
    dirtyTiles = dirty;
    rebuiltTiles = 0;
    for (let t = 0; t < dirty.length; t++) rebuiltTiles += dirty[t];
    if (retain === 'whole') {
      const was = wholeBuilds(prev);
      groundTiled = rebuiltTiles === 0 ? was.ground : spliceGround(was.ground, dirty, input, tones, background, surface);
      scatterTiled = rebuiltTiles === 0 ? was.scatter : spliceScatter(was.scatter, dirty, input, tones, background, surface, { swardMarks });
    }
    decorTiled = spliceDecor(prev.decorPlacements, changed, input, surface);
  } else {
    if (retain === 'whole') {
      groundTiled = buildGroundTiled(input, tones, background, surface);
      scatterTiled = buildScatterTiled(input, tones, background, surface, { swardMarks });
    }
    decorTiled = buildDecorPlacements(input, SCATTER_DENSITY, surface);
    rebuiltTiles = input.width * input.height;
  }
  const groundSource =
    groundTiled !== null
      ? chunkSourceOfTiled(groundTiled, srgbToLinearByte)
      : chunkSourceOfEmitter(input.width, input.height, GROUND_ATTRIBUTES, groundTileEmitter(sourceInput, tones, background, surface), srgbToLinearByte);
  const scatterSource =
    scatterTiled !== null
      ? chunkSourceOfTiled(scatterTiled, srgbToLinearByte)
      : chunkSourceOfEmitter(input.width, input.height, [], scatterTileEmitter(sourceInput, tones, background, surface, { swardMarks }), srgbToLinearByte);
  const ground = groundTiled?.mesh ?? NO_MESH;
  const scatter = scatterTiled?.mesh ?? NO_MESH;
  // Grove tiles draw real tree meshes from `decor-place.ts`'s `tree` family,
  // in the decor batch (ground Task 7). Ground plan 2, Task 7 retired the
  // empty `groves` layer this used to return and the wind material that drew
  // it, and GH-2257 deleted the procedural builder (`grove.ts`) itself.

  const footprints = walkStructureFootprints(sim);
  const residualInput: TerrainInput = { ...input, blocked: withoutLiveStructures(sim, footprints) };
  const residual = buildBuildings(residualInput, [], tones, resolveColor, background);

  const buildings: ComposedBuildingBox[] = [];
  for (const [structureIndex, footprint] of footprints) {
    if (hasArt(footprint.structureTypeId)) continue;
    buildings.push({
      structureIndex,
      tiles: footprint.tiles,
      mesh: buildBuildings(input, [footprint], tones, resolveColor, background, footprint.tiles),
    });
  }

  return {
    composed: {
      input,
      ground,
      scatter,
      residual,
      buildings,
      decorPlacements: decorTiled.placements,
      propPlacements: propPlacements(input),
    },
    state: terrainBuildState(input, surface, { tiled: groundTiled, source: groundSource }, { tiled: scatterTiled, source: scatterSource }, decorTiled, swardMarks, frozen),
    rebuiltTiles,
    dirtyTiles,
    changedTiles: prev !== null && changed !== null ? changed : null,
  };
}
