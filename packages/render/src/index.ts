// @lions/render -- the three.js renderer's static surface, VFX types, audio,
// the debug overlay. Subscribes to sim events; never mutates sim state
// (invariant 4).

export const RENDER_VERSION = 1;

// The renderer itself is NOT exported here: `ThreeRenderer` lives behind its
// own entry point, `@lions/render/three`, so `import '@lions/render'` never
// drags three.js into the main chunk (comment below). Until WP-A3.3 a second
// backend, `PixiRenderer`, had its own door too (`@lions/render/pixi`); it is
// deleted.
//
// TERRAIN_DECOR is a plain object, used unconditionally by `main.ts` (to
// cross-check `@lions/data`'s `DECOR` enum) before the renderer is built, so
// it stays a static export of the barrel -- see `decor.ts`.
export { TERRAIN_DECOR } from './decor';
// GH-943 P0: the backend vocabulary and the probe, three-free, so the app names them without loading three.
export { GPU_REQUESTS, backendKeyTerm, backendLogLine, planBackend, probeWebGpu, wantsNodeBackend } from './gpu';
export type { BackendInfo, BackendKind, BackendPlan, GpuNavigatorLike, GpuRequest, WebGpuProbe } from './gpu';
export type { RendererOptions, TerrainTones, HeightBlendTones, TerrainScatter, OpenScatter, GroveFamily, AimFootprint, PlacementPreview, AuraRingView, SupplyRouteView, RallyMarkView, ObjectiveZoneView, TimeOfDay, LightOverride, BuildingFit, BackdropSpec } from './api';
// L2 (GH-943): the grade file's type, three-free, so the app can name what it hands the renderer.
export type { GradeJson } from './three/grade-maths';
// Backend-neutral by construction (no three import -- see the file's own
// header), so it stays a static export of the barrel like `TERRAIN_DECOR`
// rather than joining a lazy entry point. `main.ts` reads `QUALITY_PRESETS`
// to translate `Settings.video.quality` into `RendererOptions.quality`
// before the renderer's chunk has loaded.
export { QUALITY_PRESETS, RAGDOLL_SHOWCASE_CAP, type RenderQuality } from './quality';
// Per-seat kit (Task 6): which vehicle template a (type, side) draws from.
// Pure and three-free, so it stays on the barrel; the app's room-kit test
// holds it against `buildMatchWorld`, which decides "side 1 gets its own
// type" with the same `sameTrackTiers` (app -> render, the legal direction).
export { sameTrackTiers, templateKey, type KitTiers, type KitTiersBySide } from './three/units/kit-template-key';
// VR-33: the ground colour of every order's route and marker -- backend-
// neutral (zero imports), read by the app's cursor-agreement test.
export { ORDER_GROUND_COLOR_KEY } from './order-ground';
// GH-3390: where a time of day's sun stands, three-free: the app names it with the tone of a rock's shaded sides.
export { TIME_OF_DAY_PRESETS, resolveTimeOfDay, sunDirectionFor } from './three/time-of-day';
export { DebugOverlay } from './overlay';
// ThreeRenderer is deliberately NOT re-exported here. It lives behind its own
// entry point, `@lions/render/three`, so that `import '@lions/render'` does
// not drag three.js in: while it was on this barrel, Rollup could not
// tree-shake it and every player then on the Pixi default downloaded ~700 kB
// of a second renderer in the main chunk. main.ts loads it with a dynamic
// import. (This reverses Task B1.1's brief, which specified the re-export;
// the brief could not anticipate the bundling consequence.)
// The one fog-of-war gate every unit-draw path shares. It lives under
// `three/` because that is where its third and fourth callers were written,
// but it is backend-neutral by construction -- zero imports, three.js
// included. Re-exported here because the HUD's
// minimap (GH-153) is now a caller too: a minimap decides "may I draw this
// hostile?" for every unit on the map, and a SECOND spelling of that rule in
// `packages/app` would be x-ray vision the first time the two drifted. So the
// app calls the same function rather than agreeing with it.
export { unitIsObserved } from './three/units/observed';
// GH-1388: the fog a seat sees, computed by the renderer's own function. Three-free (zero imports), so the app's computer seat keeps the
// fog it is shown to the same rule the renderer and the AI harness use, instead of a copy.
export { computeFog, isFogVisible, type FogInput } from './three/fog';
export { fogReliefOf, fogWindowOf } from './three/fog-relief';
// Who holds a building and whether the viewer may be told (lead ruling
// 2026-10-14): the banner's rule, three-free, so the minimap's outline and
// the HUD's "2 / 4 inside" ask the same function the renderer does.
export { heldBuilding, heldBuildings, heldShown, type HeldBuilding, type HeldView } from './three/units/held-building';
// GH-681: what of a tunnel route a seat may be shown -- its own routes always,
// another's only as far as it has found them. Three-free, so the minimap
// asks the same function the world's x-ray does.
export { routeLevelFor, ownsRoute, type RouteLevelSource } from './route-level';
export { unitIsDrawn } from './three/units/observed';
export {
  BattleAudio,
  isAnnouncementPriority,
  OUTCOME_LINE_DELAY_S,
  PLACEHOLDER_HZ,
  VOICE_DECODE_BUDGET_BYTES,
  VOICE_RANK,
  type AudioGains,
  type AudioManifest,
  type AudioSet,
  type AudioVariant,
  type CueEntry,
  type CueResult,
  type MusicScene,
  type VoiceManifest,
  type AnnouncementDef,
  type AnnouncementManifest,
  type VoicePlay,
  type VoicePriority,
  type VoiceResult,
  type VoiceStats,
  type VoiceStatus,
  type VoiceVariant,
} from './audio';
export { ENGINE_VARIANTS, isEngineVariant, type EngineSpec, type EngineState, type EngineVariantId } from './engines';
export { type EmitterSpec } from './vfx';
export type { Renderer } from './api';

// Layout constants and the shapes the app passes around -- but deliberately
// NOT `isoX`, `isoY`, `worldToScreen` or `screenToWorldFlat`. Projection is a
// question you ask the renderer (`Renderer.worldToScreen`), because in a 3D
// backend the projection IS the camera; a second exported copy of the
// arithmetic is a source of truth that drifts. `project.ts` stays package
// -internal and is imported directly by the backend that uses it.
export { TILE_W, TILE_H, type Camera, type Viewport } from './project';

// Network design §5.1: who a side is to the viewer. Zero imports, so the
// app's HUD and minimap share it with the renderer.
export { relationOf, isOwnSide, isHostileSide, colorSlot, type Relation } from './relation';
