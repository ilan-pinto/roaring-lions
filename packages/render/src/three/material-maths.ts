/**
 * GH-943 WebGPU P2 (T1): the material twins' shared maths as VALUES, for `ThreeRenderer` (and the tests) to hand to the node backend
 * through `NodeBackendOptions.materialMaths` (the `output-maths.ts` pattern). The twins (T3 ground, T5 ring, T6 foliage) import
 * this file's types only, never its values: the maths it gathers (`terrain/mesh.ts`, `terrain/wind.ts`, `units/selection-ring.ts`,
 * ...) is also imported by the legacy materials, so a value import in a twin would make the node-backend chunk statically load the
 * ThreeRenderer chunk, and the bundle census fails on exactly that (`MATERIAL_MATHS_MARKER`). Only the app side imports this file.
 *
 * Every slot is `null` until its task fills it.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type { MaterialMaths } from './backend/backend';
import { GROUND_SLOTS, slotUniforms } from './terrain/mesh';
import { ROAD_DISTANCE_RANGE_TILES } from './terrain/control-map';
import {
  RELIEF_CONTOUR_STRENGTH,
  RELIEF_CONTOUR_WIDTH_PX,
  RELIEF_SLOPE_MAX_TILT_RAD,
  RELIEF_TINT_HIGH,
  RELIEF_TINT_LOW,
  contourFactorOps,
  reliefTiltOps,
  reliefTintRampOps,
} from './terrain/relief-read';
import { groundSoil, heightBlendStage, heightBlendTone } from './terrain/height-blend';
import { HEIGHT_BLEND_BUILT_KEY, HEIGHT_BLEND_KEY } from './terrain/height-blend-record';
import { antiTileLattice, antiTileOffset, antiTileWeights } from './terrain/anti-tile';
import { groundBlend, heightBiased, macroDecode, macroFactor, rescaleWeights, rawGroundWeights, roadBands, splitDrySoil } from './terrain/ground-maths';
import { heightPatchBias, sampledHeight } from './terrain/terrain2';
import { NATURE_ATTRIBUTE } from './terrain/decor-mesh';
import { ROCK_HEIGHT_ATTRIBUTE, rockDetailOps, rockFbmOps, rockHashOps, rockNoiseOps } from './terrain/rock-detail';
import { disturbBendOps, disturbSlotPushOps, DISTURB_MAX } from './terrain/disturb';
import { foliageLeanOps } from './terrain/wind';
import { backdropFadeOps } from './terrain/backdrop';
import { DECAL_LIGHTS_KEY, DECAL_POLYGON_OFFSET_FACTOR, DECAL_POLYGON_OFFSET_UNITS, DECAL_WET_DEFINE } from './decal-pool';
import {
  craterGradOps,
  DECAL_PALETTE_ORDER,
  decalAlphaOps,
  decalGroundToneOps,
  decalKindOps,
  decalMultiplierOps,
  decalOutRatioOps,
  decalRimRatioOps,
} from './decal-maths';
import { SELECTION_RING } from './units/readability';
import { ringFragmentOps, ringOutputOps } from './units/selection-ring';
import { bannerSwayOps } from './units/garrison-banner';
import { softParticleOps } from './units/fx';
import { HDR_GAINS } from './units/hdr-gains';
import { rimFadeOps, SMOKE_PLUME_DENSITY, SMOKE_PLUME_EDGE_SOFTNESS, SMOKE_PLUME_TOP_DENSITY } from './units/smoke-plume';
import { COLLAPSE_SHROUD_DENSITY, COLLAPSE_SHROUD_EDGE_SOFTNESS, COLLAPSE_SHROUD_SHADE_BREAKS } from './units/collapse-shroud';
import { beamShapeOps } from './units/beam-batch';
import { rotorBlurOps, rotorSpinOps } from './units/swarm-batch';
import { insigniaHookOf, teamHookOf, teamMarkOps, unitMarkHookOf } from './units/team-mask';
import { insigniaCoordOps, insigniaOps } from './units/insignia';
import { RG_MATRIX_TEXEL, RG_MAX_WHEELS, RG_TRACK_TEXEL, rgBarOps, rgNormalOps, rgPhaseOps, rgVertexOps } from './units/running-gear';
import { RG_TRACK_GEOMETRY_ATTR, RG_WHEEL_GEOMETRY_ATTR, runningGearInstancedUniformsOf, runningGearUniformsOf } from './units/running-gear-material';
import { sootOps } from './world-materials';
import { rimFlavourOf, rimOps, rimUniforms } from './units/rain-rim';
import { floorOps, woundedUniforms } from './units/wounded-read';
import { civilianHueOf, civilianHueOps } from './units/civilian-hue';
import { BLOOD_MAX_FIGURES, BLOOD_PART_ATTRIBUTE, BLOOD_RECORD_KEY, BLOOD_STAIN_ROUGHNESS, bloodNow, bloodStainOps } from './units/blood-maths';
import { outlineExpandOps, SILHOUETTE_DEPTH_BIAS_UNIFORM_KEY, SILHOUETTE_EXPAND_ATTRIBUTE, SILHOUETTE_OUTLINE_UNIFORM_KEY, SILHOUETTE_PX_PER_WORLD_UNIT } from './units/silhouette';
import { zoneHatchOps } from './units/zone-band';
import { dashOps } from './supply-route-maths';
import { flipbookAliveOps, flipbookCoverOps, flipbookMotionOps, flipbookShadeOps, flipbookStreakOps } from './units/flipbook-fx';
import { softParticleFadeOps } from './soft-depth';
import { smokeScreenCoverOps, smokeScreenPuffOps, smokeScreenShadeOps } from './smoke-mesh';
import { vfxBillboardOps } from './units/vfx-noise';
import { SUPPLY_ROUTE_ALPHA } from './supply-route';
import { GRASS_WIDTH_ATTRIBUTE } from './terrain/grass-blade';
import { grassFlutterOps, grassWidthFloorOps } from './terrain/grass-sway';
import { buildingFragmentOps } from './units/building-cut-maths';
import { cutHookOf } from './units/cut-material';
import { holesHookOf } from './units/holed-material';
import { CUT_FLOATS_PER_VOLUME, CUT_VOLUME_CAP } from './units/building-cutaway';
import { HOLE_CAP } from './units/building-holes';
import { xrayBeamOps, xrayCollarOps, xrayFigureOps, xrayRevealOps, xrayScanOps, xrayTubeOps } from './tunnel-xray';

export const MATERIAL_MATHS: MaterialMaths = {
  marker: 'rl-material-maths',
  // T3: the node ground (`terrain/mesh.node.ts`).
  ground: { slots: GROUND_SLOTS, slotUniforms, roadDistanceRangeTiles: ROAD_DISTANCE_RANGE_TILES, roadBands, heightBiased, rescaleWeights, macroDecode, macroFactor, groundBlend,
    // GH-1226 S4: the height blend's stage and the keys of its record and seal.
    heightBlend: { stage: heightBlendStage, recordKey: HEIGHT_BLEND_KEY, builtKey: HEIGHT_BLEND_BUILT_KEY },
    // SPIKE (`&antitile`): the hex-tiled slot taps' lattice, offsets and weights (`terrain/anti-tile.ts`).
    antiTile: { lattice: antiTileLattice, offset: antiTileOffset, weights: antiTileWeights },
    // GH-3085: the terrain2 ground's raw weights (the taps' skip), its soil split and its height decode.
    terrain2: { rawWeights: rawGroundWeights, splitDrySoil, sampledHeight, heightPatchBias },
    // T4: the relief read.
    relief: {
      tilt: reliefTiltOps,
      contour: contourFactorOps,
      tintRamp: reliefTintRampOps,
      maxTiltRad: RELIEF_SLOPE_MAX_TILT_RAD,
      contourStrength: RELIEF_CONTOUR_STRENGTH,
      contourWidthPx: RELIEF_CONTOUR_WIDTH_PX,
      tintLow: RELIEF_TINT_LOW,
      tintHigh: RELIEF_TINT_HIGH,
    },
  },
  // T6, T7: the wind's lean (mode 1) and the reduced-motion sway (mode 0), one body (`wind.ts`), and the attribute it reads.
  foliage: { foliageLeanOps, natureAttribute: NATURE_ATTRIBUTE, disturbSlotPushOps, disturbBendOps, disturbMax: DISTURB_MAX },
  // GH-2647: the decor rock's M2 detail layer, one body (`terrain/rock-detail.ts`), and the per-part height attribute it reads.
  rock: { rockHashOps, rockNoiseOps, rockFbmOps, rockDetailOps, heightAttribute: ROCK_HEIGHT_ATTRIBUTE },
  ring: {
    fragmentOps: ringFragmentOps,
    outputOps: ringOutputOps,
    polygonOffsetFactor: DECAL_POLYGON_OFFSET_FACTOR,
    polygonOffsetUnits: DECAL_POLYGON_OFFSET_UNITS,
    halfExtraTiles: SELECTION_RING.haloTiles + SELECTION_RING.featherTiles,
  },
  // GH-943 P3 (T3): the vehicle hooks of the unit twin (`units/unit-material.node.ts`): the team mark, the running gear and the soot.
  // T4: the rain rim (exposure, contrast, rim) and the wounded floor.
  unit: {
    team: { teamMarkOps, teamHookOf, unitMarkHookOf },
    // GH-1096 S1: the insignia, the unit-mark segment's second term (`units/insignia.node.ts`).
    insignia: { insigniaOps, insigniaCoordOps, insigniaHookOf },
    rg: {
      rgVertexOps,
      rgNormalOps,
      rgPhaseOps,
      rgBarOps,
      uniformsOf: runningGearUniformsOf,
      instancedUniformsOf: runningGearInstancedUniformsOf,
      trackTexel: RG_TRACK_TEXEL,
      matrixTexel: RG_MATRIX_TEXEL,
      maxWheels: RG_MAX_WHEELS,
      wheelAttribute: RG_WHEEL_GEOMETRY_ATTR,
      trackAttribute: RG_TRACK_GEOMETRY_ATTR,
    },
    soot: { sootOps },
    rim: { rimOps, rimUniforms, rimFlavourOf },
    floor: { floorOps, woundedUniforms },
    hue: { civilianHueOps, civilianHueOf },
    // GH-3103: the body blood stain's arithmetic, and the names the legacy side writes it under.
    blood: { bloodStainOps, bloodNow, stainRoughness: BLOOD_STAIN_ROUGHNESS, recordKey: BLOOD_RECORD_KEY, partAttribute: BLOOD_PART_ATTRIBUTE, maxFigures: BLOOD_MAX_FIGURES },
  },
  // GH-943 P3 (T1): every other P3 slot, null until its task fills it.
  // GH-943 P3 (T5): the outline's expansion (rigid and skinned), and the names of its attribute and uniform records.
  outline: { expandOps: outlineExpandOps, expandAttribute: SILHOUETTE_EXPAND_ATTRIBUTE, widthKey: SILHOUETTE_OUTLINE_UNIFORM_KEY, biasKey: SILHOUETTE_DEPTH_BIAS_UNIFORM_KEY },
  // T6: the garrison banner's swing (`units/garrison-banner.ts`), one body for the numbers and the node twin.
  banner: { bannerSwayOps },
  // T10: the valley backdrop's distance fade (`terrain/backdrop.node.ts`).
  backdrop: { fadeOps: backdropFadeOps },
  // T7: the decal kinds, the road under them, the albedo ratio and the crater rim (`decal-pool.node.ts`).
  decal: {
    kindOps: decalKindOps,
    alphaOps: decalAlphaOps,
    groundToneOps: decalGroundToneOps,
    multiplierOps: decalMultiplierOps,
    craterGradOps,
    rimRatioOps: decalRimRatioOps,
    outRatioOps: decalOutRatioOps,
    roadRangeTiles: ROAD_DISTANCE_RANGE_TILES,
    paletteSize: DECAL_PALETTE_ORDER.length,
    wetDefine: DECAL_WET_DEFINE,
    lightsKey: DECAL_LIGHTS_KEY,
    // GH-1226 S6: the tone half the node decal twin divides by.
    heightBlend: { tone: heightBlendTone, soil: groundSoil, recordKey: HEIGHT_BLEND_KEY, builtKey: HEIGHT_BLEND_BUILT_KEY },
  },
  overlay: null,
  // T8: the zone band's hatch (`units/zone-band.node.ts`) and the supply route's dash and alpha (`supply-route.node.ts`).
  zoneBand: { hatchOps: zoneHatchOps },
  supplyRoute: { dashOps, alpha: SUPPLY_ROUTE_ALPHA },
  trail: null,
  // T9: the tunnel x-ray's tube, collar, figure and beam (`tunnel-xray.node.ts`).
  xray: { revealOps: xrayRevealOps, scanOps: xrayScanOps, tubeOps: xrayTubeOps, collarOps: xrayCollarOps, figureOps: xrayFigureOps, beamOps: xrayBeamOps },
  // T11: the simple FX families. The tracer and the flat-colour FX mesh need no maths.
  particle: { softOps: softParticleOps, sparksGain: HDR_GAINS.sparks, depthFadeOps: softParticleFadeOps },
  tracer: null,
  vfxMesh: null,
  rimFade: {
    ops: rimFadeOps,
    plume: { softness: SMOKE_PLUME_EDGE_SOFTNESS, density: SMOKE_PLUME_DENSITY, topDensity: SMOKE_PLUME_TOP_DENSITY },
    shroud: { softness: COLLAPSE_SHROUD_EDGE_SOFTNESS, density: COLLAPSE_SHROUD_DENSITY, shadeBreaks: COLLAPSE_SHROUD_SHADE_BREAKS },
  },
  beam: { shapeOps: beamShapeOps },
  rotor: { blurOps: rotorBlurOps, spinOps: rotorSpinOps },
  // T12: the flipbook and the smoke screen (their shared billow noise is `units/vfx-noise.ts`, reached through these bodies).
  flipbook: { motionOps: flipbookMotionOps, aliveOps: flipbookAliveOps, coverOps: flipbookCoverOps, shadeOps: flipbookShadeOps, streakOps: flipbookStreakOps, softOps: softParticleFadeOps },
  smokeScreen: { coverOps: smokeScreenCoverOps, shadeOps: smokeScreenShadeOps, puffOps: smokeScreenPuffOps, billboardOps: vfxBillboardOps },
  // GH-1167 S5: the 3D grass field (`terrain/grass-field.node.ts`): the foliage slot's wind and disturbers, the per-blade flutter,
  // the width floor, its attribute and the camera's CSS px per world unit at zoom 1.
  grassField: {
    foliage: { foliageLeanOps, natureAttribute: NATURE_ATTRIBUTE, disturbSlotPushOps, disturbBendOps, disturbMax: DISTURB_MAX },
    flutterOps: grassFlutterOps,
    widthFloorOps: grassWidthFloorOps,
    widthAttribute: GRASS_WIDTH_ATTRIBUTE,
    pxPerUnit: SILHOUETTE_PX_PER_WORLD_UNIT,
  },
  // GH-1225 slice 3 (L7): the holes and the roof cut, one fragment body (`units/building-cut.node.ts`).
  building: { fragmentOps: buildingFragmentOps, cutHookOf, holesHookOf, cutBlockFloats: CUT_VOLUME_CAP * CUT_FLOATS_PER_VOLUME, holeCap: HOLE_CAP },
};
