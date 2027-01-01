// @lions/app — shell. Composes sim + render + data.
// Two modes: the M0 sandbox (default) and mission mode
// (?mission=<id>), where a MissionRuntime interprets declarative mission
// JSON. The app owns the real-time loop: the sim ticks at a fixed 20 Hz from
// an accumulator; the renderer interpolates between ticks (invariant 1).

import { activeObjectiveZoneNames, incomeZonesFor, objectiveZonesFor } from './objective-zones';
import { incomeViewOf, type IncomeView } from './ui/income-view';
import { SupplyRouteDisplay } from './ui/supply-route-display';
import { activeRefuge, evacuationTargets, refugePoint, withEvacuationProgress } from './evacuation';
import { withCollateralProgress } from './collateral-progress';
import { unitsJustOutside, withOutsideCounts } from './hold-outside';
import {
  deadlineWarningLine,
  deadlineWarnings,
  failureReason,
  limitWarningDue,
  limitWarningLine,
} from './ui/mission-failure';
import { stallHintLine, stallStart, stallStep, tickIsActive } from './ui/stall-hint';
import { nameKind, type NamesJson } from './names';
import { applyRosterCarryover } from './roster-carryover';
import { attachedFor, isMedicUnit } from './attached-force';
import { logDestroyed, logMissionEvent, logWoundEvacuated, newMissionLog, type MissionLog } from './mission-log';
import { lostRecordFor, predecessorOf } from './roster-lost';
import {
  Sim,
  fx,
  ONE,
  HALF,
  TICKS_PER_SECOND,
  CivilianFlight,
  CIV_FLEE_AT,
  missionShepherds,
  MissionRuntime,
  resolveUpgrades,
  loanedPlacements,
  loanedReinforcements,
  reinforceKey,
  starRoeFloor,
  starsEarned,
  zoneContains,
  creditsFor,
  unlockReason,
  creditInputFrom,
  MAX_PATROL_WAYPOINTS,
  unitTypeFromJson,
  compileFormation,
  type CreditInput,
  type FormationJson,
  type MissionEvent,
  type MissionJson,
  type SimEvent,
  type StructureType,
  type TunnelRouteJson,
  type UnitTypeJson,
  WEAPON_CLASS,
} from '@lions/sim';
// ThreeRenderer is deliberately NOT imported here: it arrives by dynamic
// import below, and eslint bans a static import of `@lions/render/three` --
// the barrel imported here is three-free.
import {
  DebugOverlay,
  BattleAudio,
  RAGDOLL_SHOWCASE_CAP,
  TERRAIN_DECOR,
  isOwnSide,
  ownsRoute,
  type AudioManifest,
  type EmitterSpec,
  type Renderer,
  type RendererOptions,
} from '@lions/render';
import {
  units,
  mapManifest,
  missionManifest,
  tutorials,
  countries,
  commander,
  names,
  parseMap,
  applyTerrain,
  roadMaskOf,
  applyMissionLocale,
  DECOR,
  paletteColor,
  audioManifest,
  vfxEmitters,
  menuDiorama,
  type BranchPick,
  type KitLevel,
  type MapJson,
  type MissionLocaleOverlay,
  type MissionSummary,
  type UpgradableUnit,
  firstUseHints,
  videoManifest,
  coupons,
  formations,
  assemblyLayout,
  grades,
  versusModes,
  flagBlockOf,
  structures,
  deviceTypes,
} from '@lions/data';
// B6-6: no map or mission JSON is on the entry chunk. The manifest above answers every synchronous question (names, the
// board's objectives and ledger contracts); a map or a mission loads by id, through `importWithRetry`, where a screen needs it.
// `content-wiring.test.ts` walks this file's static import graph and goes red if it reaches the JSON again.
import { isMapId, loadMap, loadMaps, loadMission } from '@lions/data/content-lazy';
import './ui/theme.css';
import { placementRefusalKey, siteOfSelection, siteSelection, worksCardModel, worksEventNotice, worksLegendKeys, worksPreview, worksRings, worksShapeOf, type WorksShape } from './ui/works-model';
import { sandboxWorksBuilders, sandboxWorksMission, worksTypeIdsFor } from './sandbox-works';
import { Hud, type HudCommanderInfo, type MissionView, type OrderHandlers, type Tone } from './ui/hud';
import { hintFor, loadSeen, markSeen } from './ui/hint-model';
import { anyEnemyPinned, createShownTimer, incomeHeld, loadHintsSeen, markHintSeen, owedRule, type HintContext } from './ui/hint-rules';
import { portraitIds, unitIcon, unitPlate } from './ui/portrait';
import { mountBelowGround, type BelowGroundStrip } from './ui/below-ground';
import { trackCloseup } from './ui/garage-closeup';
import { Minimap, minimapSizeFor, flipRows, type PayZone } from './ui/minimap';
import { pointsExplainer } from './ui/points-explainer';
import { alertsForTick, initAlertState, missionEventTier, nextJump, type Alert, type AlertState, type JumpTarget } from './ui/alerts';
import { roomAlertsForTick, roomArrivals } from './ui/sandbox-feed';
import { PinnedSince } from './ui/pinned-since';
import { alertWorldFor } from './ui/alert-world';
import { placeOnScreen } from './ui/alert-place';
import { ALERT_CUE, CRITICAL_CUES, OUTCOME_CUE, tickCue } from './ui/cues';
import { ambienceBedToPlay } from './ambience';
import { installConfirmCue } from './ui/confirm-cue';
import { CivFlightWatch, type CivObservation } from './ui/civ-flight';
import { refugeJump, sayFlight } from './ui/refuge-ping';
import { evacMarks, evacPoint } from './ui/evac-mark';
import { INITIAL_PINNED_NOTE, pinnedOrderNote } from './ui/pinned-order';
import { isPinned } from './ui/pinned';
import { freePlayMapIds, showMenu, showCampaign, showSandbox } from './ui/menu';
// The garage and its Stores load with the /brigade screen, never with the entry chunk (MAIN_CHUNK_MAX_BYTES).
import type { BrigadeUnit, GarageState } from './ui/brigade';
import { accountView } from './account-view';
import { kdfUnlockGate } from './kdf-gate';
import { spendable } from './roar-wallet';
import { roarBackfill, settleRoarAtBoot, type VictorySettle } from './roar-earn';
import type { CoinHalf } from './ui/stores-model';
import { CUE_SET } from './ui/garage-model';
import { upgradePrepass } from './upgrade-prepass';
import { clock as missionClock, showDebrief, type DebriefCoins, type DebriefCredits, type DebriefOptions, type ReportSpeaker } from './ui/debrief';
import { campaignComplete, closingExchange } from './campaign-close';
import { ratingPrompt, type RatingPrompt } from './ui/feedback-prompt';
import { browserFeedbackSession, type FeedbackSession, type SessionNote } from './feedback/session';
import { fitReportLines } from './feedback/report';
import { reportOnce } from './feedback/report-once';
import { collectContext, type ContextInput } from './feedback/context';
import { installErrorRing, recentErrors } from './feedback/errors';
import { holdDraft, readDraft } from './feedback/draft';
import { isClosed as feedbackClosed } from './feedback/gate';
import { gpuName } from './feedback/gpu';
import { takePicture } from './feedback/picture';
import { withGroundPhoto } from './ui/ground-photo';
import { answered as promptAnswered, asked as promptAsked, ignored as promptIgnored, readPromptState, shouldAsk, writePromptState } from './feedback/prompt-policy';
import { ReplayRecorder, replayStartPicks } from './feedback/replay';
import { afterAction, promotionsBetween } from './ui/after-action';
import { livingHostiles, prisonersTaken } from './ui/withdrew';
import { outcomeMoment, outcomeMomentOptions } from './ui/outcome-moment';
import { beatCamera, beatFocus, beatPose, beatThenReport, hideForBeat, type BeatCamera } from './ui/outcome-beat';
import type { SettingsDeps } from './ui/settings-panel';
import { keymapRows } from './ui/settings-keymap';
import {
  EDGE_MARGIN_PX,
  clampCamera,
  clampZoom,
  createPanDrag,
  edgeVector,
  isPanDragButton,
  panning,
  planZoom,
  stepPan,
  stepZoomGlide,
  wheelZoomFactor,
  zoomAnchor,
  type PanVelocity,
  type ZoomGlide,
} from './ui/camera-input';
import { closeOpenDialog, confirmDialog, isDialogOpen } from './ui/confirm';
import { installEscapeBack } from './shell/escape-back';
import { leaveCopy, leaveHref } from './ui/leave-copy';
import { closeTip } from './ui/tooltip';
import { objectiveStatusShout } from './ui/objective-status';
import { pauseMenu, type PauseDeps, type SaveOutcome } from './ui/pause';
import { advance as advanceClock, type Clock } from './shell/clock';
import { applySettings, loadSettings, saveSettings, settingsBus, type Settings } from './settings';
import { anyArmed, bindingsFrom, escapeTarget, heldAction, isAction, isTextEntry, keyLabel, overridesOf, passesThroughModal, resolveKey, shouldYieldSpace, supportKeyTarget, unloadPress } from './input/keymap';
import { creditTierBuy, creditUnitBuy, guestHandlers, type GarageWrites } from './garage-writes';
import { legacyOffers, legacyOnStore } from './garage-legacy';
import { coinHalfFor } from '@lions/economy';
import { sha256Hex } from './sha256';
import { payVictory } from './campaign-pay';
import { tierLine } from './ui/grade-copy';
import { clocklessObjectives, speakerPlate, speakerPortrait, withoutHiddenClocks } from './ui/hud-model';
import { briefingBeats, briefingHoldsDeployment, broughtFor, showDownloadProgress, showLoading, type FieldOrder } from './ui/loading';
import { INTRO_MS, foldGeometry, introCamera, introPlan, introStartPose, introToward, type IntroCamera } from './ui/mission-intro';
import { runMissionIntro, type IntroRun } from './ui/mission-intro-run';
import { briefingGlance, objectiveClock } from './ui/briefing-glance';
import { briefingObjectives, groundMarks } from './ui/ground-marks';
import { briefingSections, pickBriefingImage } from './ui/briefing-sections';
import { deployRosterView } from './ui/deploy-roster';
import { deployedLedger, type DeploySelection } from './ui/deploy-select';
import { startMission } from './mission-start';
import type { ResumeLoaded } from './mission-resume';
import type * as SaveKit from './mission-save-kit';
import { initTelemetry, telemetry, telemetryPlayerForDeletion, rotateTelemetryPlayer, pauseTelemetrySends, reportsSwitch, NOOP_TELEMETRY, type Loadout, type MissionTelemetry, type RuntimeView } from './telemetry';
import { startLoadout } from './telemetry/loadout';
import { screenFor, tierLabel } from './telemetry/events';
import { objectivesPanel, type ObjectiveRow } from './ui/objectives';
import { focusTrap } from './ui/focus-trap';
import { showKeysOverlay } from './ui/keys-overlay';
import { groupBar, groupChips } from './ui/group-bar';
import { isIdle, nextIdle, type IdleFacts } from './ui/idle';
import { escapeHtml } from './ui/escape-html';
import { watchSmallScreen } from './ui/small-screen';
import { watchNoGpu } from './ui/no-gpu';
import { bootFailureCard, bootFailureKind, guardBoot, mountErrorCard, mountInterrupted, mountLostMission, watchContextLoss } from './ui/boot-failure';
import { errorStopCovers, missionStop, reportUncaught } from './mission-stop';
import { webgl2Available } from './ui/webgl-probe';
import { gpuOf } from './gpu-flag';
import { frameLoopFrozen, setFrameLoopFrozen } from './frame-freeze';
import { consoleStep, type StepOptions } from './console-step';
import {
  alertNotice,
  CivilianFeed,
  evacuatedNotice,
  placePhrase,
  reinforceTrigger,
  removedNotice,
  ledgerSavedNotice,
  triggerLabel,
  unknownSandboxMapNotice,
  writeCivilianLines,
} from './ui/mission-notice';
import { ReinforcementDock, isWorksKind, type ProductionRuntime } from './ui/production';
import { IntelMoments, READY_FLASH_MS, type IntelOutput } from './ui/intel-moments';
import { barrageLine, breakdownLine, strikeLine } from './ui/intel-copy';
import { SUPPORT, SUPPORT_KINDS, type SupportKind } from './ui/support-kinds';
import { doctrineTags } from './ui/dock-model';
import {
  applyIntent,
  issueMove,
  issueOrder,
  haltNote,
  haltTargets,
  resolvePointer,
  resolveKeyVerb,
  type CommandSink,
  type OrderSink,
  type PlayerIntent,
  type IntentWorld,
} from './input/intents';
import { ANIMATED_CURSORS, type CursorName } from './input/cursor';
import { cursorAt, pointerPoint, simBreachWorld, simIntentWorld, type PointerView } from './input/pointer';
import { breachHoverLine, breachTeamSelected, resolveBreachOrder } from './input/breach';
import { breachesSeenEmptied, createBreachWatch, type BreachSight } from './ui/breach-lines';
import { aimFootprint, callSupport, supportAim } from './input/support-call';
import { callRally, canRally } from './input/rally-call';
import { beginPatrol, patrolClick, patrolPointOk, type PatrolDraft } from './input/patrol';
import { formationIds } from './input/formation';
import { createFormationArming } from './input/formation-arming';
import { formationClosedReason, formationsOpenIn, roomKindOf } from './net/versus-formations';
import { breachOpenIn } from './net/versus-breach';
import { formationRow } from './ui/formation-model';
import { formationClassOfUnit, formationUnitFacts } from './ui/formation-sim';
import { callCancelWorks, callWorks, type WorksSeat } from './input/works-call';
import { planRun, runBuildSeconds, runFromDrag, type RunPlan } from './input/works-run';
import { cursorAnimDriver } from './input/cursor-anim';
import { prefersReducedMotion, prefersSaveData } from './ui/motion';
import { firstLaunchIntro, introAvailable, replayIntro } from './ui/intro';
import { isShippedVideo } from './ui/cinematics-model';
import { isMountCarrier, roleBucket } from './ui/role';
import { JEEP_TYPES, rosterLanguages, voiceClassOf } from './voice/lines';
import { VoiceRuntime, voicePlaceholderOn } from './voice/voice-runtime';
import { freePlayMedicInputs, medicCallInputs, type AnnounceInput } from './voice/announce';
import { roeNotice } from './ui/roe-notice';
import {
  invoiceLines,
  placeNamesFor,
  reasonLabel,
  type Deduction,
  type PlaceNames,
} from './ui/conduct-invoice';
import { sandboxAnchors } from './sandbox-anchors';
import { sandboxSpawns, type SandboxForce } from './sandbox-spawn';
import {
  sandboxDitchRows,
  sandboxFlaggedZones,
  sandboxRefuge,
  sandboxTunnelRoute,
} from './sandbox-extras';
import { sandboxGateTiles } from './sandbox-gate';
import {
  bootPicks,
  bootTiers,
  sandboxUnitTypes,
} from './sandbox-force';
import {
  RIGGED_UNIT_MESHES,
  BUILDING_MESHES,
  VFX_MESHES,
  meshUrl,
  missionUnitTypes,
  withWoundedTypes,
  deferredBuildables,
  hasUnitMesh,
  meshPlanFor,
  riggedUnitFiles,
  civilianFiguresOf,
  meshManifestFor,
  vehicleMeshUrl,
  unitMeshUrl,
  MISSION_UNIT_PICTURES,
  dracoDecoderPath,
} from './mesh-catalogue';
import { rendererOptionsFor } from './renderer-options';
import { bindLiveTeamColors } from './live-team-colors';
import { garageColors, garageGroundTexture, garageInsigniaTexture, garageModelSource } from './garage-model-source';
import { standMapStructures } from './map-sim';
import { sandboxHelp, unknownParams } from './sandbox-help';
import { bootFlags } from './boot-flags';
import { withSoftParticles } from './soft-flag';
import { withAntiTile } from './antitile-flag';
import { withTerrain2 } from './terrain2-flag';
import { withLandGround } from './land-ground';
// GH-1500 follow-up (lead ruling 16 Nov 2026): the versus and chat code loads on demand. `./versus-kit` (a dynamic import, below) holds the
// room's transport, lobby wiring, snapshot, chat, advisor, scoreboard and end screen; this file takes ONLY its types. What stays static is
// small and runs outside a room too (`LocalTransport`, ownership, pause copy, the frame step); `versus-kit-wiring.test.ts` pins the boundary.
import { LocalTransport, flagSetupRoom, seatRules, validateCommand, type Faction, type MatchConfig, type Seat, type TransportStatus, type WsTransport } from '@lions/net';
import type { Connected } from './net/connect';
import type * as VersusKit from './versus-kit';
import type * as SandboxSarim from './sandbox-sarim';
import { OfflineMatchGone, dropOffline, isOfflineTransport } from './net/offline-slot';
import { blockedOrderNotes, dockHeld, escapeOpensPause, hudExit, matchLeaveCopy, ordersWait, pauseEndClosesMenu, quitHref, roomExitCopy, roomOrderSink, roomPauseCall, surrenderCopy, surrenderOffered } from './net/room-pause';
import { CatchUpQuiet, roomTickCap, tickCostEma, INITIAL_TICK_COST_MS } from './net/catch-up';
import { HiddenFrames } from './net/hidden-frames';
import { safeStorage as safeStorageLike } from './telemetry/identity';
import { accountsEnabled } from './account/enabled';
import { readBinding } from './account/binding';
import { menuAccountSource } from './account/menu-account';
// Type-only: the account client and the profile screen load by dynamic import (GH-1075 A1), never with the entry chunk.
import type { AccountClient, AccountError } from './account/client';
import { runFramesWith, seatWorldFor, type FrameStep } from './net/frame-run';
import { viewerSideOf } from './net/viewer';
import { tunnelRouteOf } from './net/tunnel-route';
import type { SpectateEnd, SpectateHooks } from './net/spectator';
// Type-only: a mission replay's request is built by the viewer, which loads on demand (GH-2104).
import type { MissionReplayRun } from './net/mission-replay';
import { screenKit } from './net/room-kit';
import { pruneHiddenHostiles, type SeatSight } from './net/hidden-selection';
import { garrisonRoomShown } from './net/hover-garrison';
import type { FlagView } from './net/flag-view';
import type { PointsView } from './net/points-view';
import type { AdvisorPanel } from './ui/advisor';
import type { LocalDecision, MatchResult, NoResult } from './net/outcome';
import { askSearch } from './net/search-ask';
import { gradeOf, lightOverrideOf, timeOfDayOf } from './time-of-day';
import { enginesOf } from './engines-flag';
import { buildingFitOf } from './building-fit-flag';
import { garrisonFloorSharesOf } from './garrison-floor-shares';
import { environmentLightOf } from './environment-flag';
import { duskReadOf } from './dusk-read-flag';
import { duskTeamRingOf } from './dusk-ring-flag';
import { registerServiceWorker } from './service-worker';
import {
  Router,
  interceptLinks,
  legacyRedirect,
  stripBase,
  type Disposer,
  type RouteDef,
  type RouteRequest,
} from './shell/router';
import { reloadMenuHref, routes } from './shell/links';
import { versusRoutes } from './shell/versus-routes';
import { loadSeat } from './net/ticket-store';
import { pauseOffersReport, reportOfferOf } from './net/report-target';
import { pickJsonFile } from './pick-file';
import { campaignWorldJson, demoCut, setWebDemo, webDemoActive, WEB_DEMO_OPEN } from './shell/demo-cut';
import { gateDemoRoutes } from './shell/demo-routes';
import { isWebDemoHost, playerHost } from './shell/player-host';
import { ChunkLoadError, importWithRetry } from './shell/chunk';
import { chunkFailedCard } from './shell/chunk-card';
import { forgetRetiredKeys } from './retired-keys';
// The menu's scene host (scene-host plan, Task 6): the lit diorama behind the
// column. `ui/scene-host.ts` is the only thing that reaches its three.js door,
// by a dynamic import, so neither import below pulls three into this chunk.
import { sceneHost } from './ui/scene-host';
import { loadDioramaSceneOptions } from './front/diorama';
import { initTutorial, advance, productionInputs, fieldCensus, type TutorialState, type StepJson } from './tutorial/runtime';
import { tutorialPanel, type TutorialPanel } from './tutorial/panel';
import { finishTutorial } from './tutorial/complete';
import { hudVisibility, type MissionHudJson, type TutorialHudJson } from './tutorial/hud-visibility';
import type { HudElement } from './ui/hud-elements';
import { fireState, type FireState } from './ui/fire-state';
import {
  parseWorld,
  parseCountries,
  parseCommander,
  campaignRoe,
  campaignSummary,
  commanderForMission,
  continueTarget,
  carryReaderOf,
  hostagesAccount,
  hostagesLine,
  nextMissionAfter,
  newlyUnlocked,
  promotionAfter,
  villainState,
  regionForTown,
  villainPortrait,
  possibleStars,
} from './campaign';
import { commanderPortraitUrl } from './portrait-catalogue';
import { selectLedgerStore, type SelectedStore } from './account/select-store';
import type { SyncHandle } from './account/sync';
import { isAccountStore } from './account/account-store';
import { carriesCampaign } from './account/outbox';
import type { SpendFlow } from './account/spend-flow';
import { creditControls, garageServerMode, serverControls } from './account/garage-server';
import { floorMsOf, opIdsOf, requestMissionStart, victoryCoinLine, victoryCreditLine } from './account/mission-flow';
import { markNever, markShown, promptDue, saveMoment } from './account/prompt';
import { readHeld, type HeldItem } from './account/local-held';
import { creditsOnServer, type CampaignLedger, type LedgerStore, type LostRecord } from './ledger-store';
import { askNewCampaign, freshDeclined, freshLanding, freshStays, menuNewCampaign, withoutFresh } from './shell/new-campaign';
import type { SavesDeps } from './ui/saves';
import type { CreditsDeps } from './ui/credits';
import { versusMaps } from './ui/versus-maps';
import type { VersusDeps } from './ui/versus';
import { LOCALES, PSEUDO_RTL, applyLocale, loadLocale, pseudoModeOf, resolveLang, sessionLangOverride } from './i18n/locales';
import { fetchLocaleJson } from './i18n/overlay-fetch';
import { currentLocale, missingKeys, setCatalogue, t } from './i18n/t';
import { pseudo, pseudoRtl } from './i18n/pseudo';
import { KillCauseTracker, causeText, parseKillCause, type KillCause } from './kill-cause';
import { loadUnitOverlay, localizedUnit, setUnitOverlay, unitName as textUnitName } from './unit-text';
import { loadPlaceOverlay, localizedWorld, mapName, setPlaceOverlay } from './place-text';
import { loadStructureOverlay, localizedStructureNames, setStructureOverlay } from './structure-text';
import { loadChallengeOverlay, setChallengeOverlay } from './challenge-text';
import { loadRegionTextOverlay, localizedRegionText, setRegionTextOverlay } from './region-text';
import { loadCommanderOverlay, localizedCommander, setCommanderOverlay } from './commander-text';

/** Deploy base ('/' locally, '/<repo>/' on GitHub Pages) — every asset URL
 *  is built from it so the same bundle works in both places. */
const BASE = import.meta.env.BASE_URL;
// GH-2047 (premium P0e): the deployed web game is the free demo, the tutorial and Beit Sahwan, WHEN `WEB_DEMO_OPEN` is true (it is
// false: the lead's "Hold the cut", 12 Dec 2026, so the browser plays the whole game). Decided ONCE, here, before anything asks the
// cut: a production build on a real host (never dev, CI, a test or the desktop page, `isWebDemoHost`).
setWebDemo(WEB_DEMO_OPEN && isWebDemoHost({ prod: import.meta.env.PROD, hostname: location.hostname, protocol: location.protocol }));
/** The campaign world this build plays: world.json, or a demo's cut of it (the desktop's, GH-1418, or the web's, GH-2047; `shell/demo-cut.ts`). */
const world = campaignWorldJson();
/** The callsign a player last typed on `/versus` (N1b), in `localStorage`. */
const VERSUS_CALLSIGN_KEY = 'lions.versus.callsign';
/** Every battlefield's `Sim` seed. A constant, so a feedback replay can rebuild
 *  the battle from the start and the orders alone (GH-464 §4.3). */
const SIM_SEED = 20260727;

/** The deploy screen's sections and image, with every path resolved against
 *  BASE (GH-119). A pool picks once, here, at mount. */
function briefingLayout(
  mission: MissionJson | undefined
): { sections: ReturnType<typeof briefingSections>; image?: string } | undefined {
  if (mission === undefined) return undefined;
  const sections = briefingSections(mission.briefing, mission.briefing_sections);
  const resolved = sections?.map((s) => (s.image !== undefined ? { ...s, image: `${BASE}${s.image}` } : s)) ?? null;
  const image = pickBriefingImage(mission.briefing_image);
  return image !== undefined ? { sections: resolved, image: `${BASE}${image}` } : { sections: resolved };
}

const MS_PER_TICK = 1000 / TICKS_PER_SECOND;

/** The briefing's ground photograph, px a side: a 48-tile map at about 13 px
 *  a tile, sharp on the ~580 px frame a 1400x900 screen gives it and on the
 *  ~900 px one at 2560. */
const BRIEFING_GROUND_PX = 960;

/** `window.localStorage` can throw on the PROPERTY ACCESS itself (private mode, site
 *  data blocked) rather than on a method call.
 *
 *  Two callers left, and both are deliberate (R-9): the SETTINGS store
 *  (`settings.ts`) and the hint line's first-use memory (`ui/hint-model.ts`).
 *  Those are facts about the person and the device, not about the campaign, so
 *  they stay on their own guarded access while WP-ST6 moves the campaign to a
 *  server. Everything to do with the ledger, the brigade account and the save
 *  slots goes through `ledgerStore` below instead -- one object, one decision
 *  about what a blocked store means, made once in `ledger-store.ts` rather
 *  than re-made at ten call sites in this file. */
function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The save prompt has been drawn on this page load: all the answer there is when storage is blocked (`account/prompt.ts`). */
let savePromptShownOnPage = false;
/** `markShown` could not keep the count (a refused write): the page alone limits the prompt. */
let savePromptUnpersisted = false;
/** Accounts are on for this page (set once by `main()`): the save prompt and the held list exist only then. */
let accountsOnPage = false;
/** `GET open` said the server switch is open (set after the lazy client loads; false until then and on any failure): the save prompt waits for it. */
let accountOpenOnPage = false;

/** The app's one door to the campaign ledger, the brigade account and the save
 *  slots (`ledger-store.ts`). One per page, because it is a handle on the
 *  browser's own store rather than a snapshot of anything -- every read below
 *  still goes to storage at the moment it is made. */
// GH-1075 A2 (§0.11): a claimed, signed-in device gets the server-backed store. `main()` awaits `GET state` for a claimed device
// with no cache (`account/boot.ts`) and then swaps the blocked store for the real one, so these two are `let`: every reader
// below calls through the name at call time. The store's `onChange` (an op was queued) kicks the sync loop and the screens.
let syncHandle: SyncHandle | null = null;
let spendFlowRef: SpendFlow | null = null;
/** The one account client of a signed-in boot (set by `main()`); `bootBattlefield` asks it for `mission/start`. */
let accountSession: { client: AccountClient } | null = null;
const selectStore = (): SelectedStore =>
  selectLedgerStore(new URLSearchParams(window.location.search), safeStorage(), (w, l) => roarBackfill(w, l, parseWorld(world), Date.now()), {
    world: parseWorld(world),
    onChange: () => {
      syncHandle?.kick();
      spendFlowRef?.notify();
    },
  });
let selectedStore = selectStore();
let ledgerStore: LedgerStore = selectedStore.store;
// Settle the one-time Store back-pay before any slot or import can swap the ledger (G-E3).
settleRoarAtBoot(ledgerStore);

/** `{ id, role }` for `nameKind` (spec §4.7), from the same `units` catalogue every
 *  other lookup in this file reads. An unknown id (a future or removed unit type
 *  surviving in an old save) falls back to a plain squad rather than throwing. */
function unitFor(typeId: string): { id: string; role: string } {
  const u = units[typeId as keyof typeof units] as { id: string; role: string } | undefined;
  return u ?? { id: typeId, role: 'infantry' };
}

/** What `roleBucket` needs to pick a role mark for the brigade screen's
 *  mesh-only stand-in hatch (F2), reproduced from a unit's own JSON exactly
 *  as `sim.ts`'s `addUnitType` derives it (`abilities.includes('kamikaze')`,
 *  `hull.transport_slots ?? 0`, `hull.armor.front < 30` -- tuning.ts's
 *  `SOFT_ARMOR_LIMIT` pins the threshold at 30mm) rather than a new rule,
 *  since this screen has no running Sim to read the real fields off of. The
 *  `in` checks are the same union-narrowing `kdfUnlockGate` above uses --
 *  `(typeof units)[keyof typeof units]` is a union over every faction's unit
 *  JSON, and not every member declares `abilities` or `hull.transport_slots`
 *  at all. */
function kdfBrigadeTraits(
  u: (typeof units)[keyof typeof units]
): { isKamikaze: boolean; transportSlots: number; isSoft: boolean; canCarry: readonly string[] | null; canEmbark: boolean } {
  const abilities = 'abilities' in u ? (u.abilities as string[]) : [];
  const hull = u.hull as { transport_slots?: number; armor: { front: number }; can_carry?: readonly string[] };
  return {
    isKamikaze: abilities.includes('kamikaze'),
    transportSlots: hull.transport_slots ?? 0,
    isSoft: hull.armor.front < 30,
    // GH-707 P2: `canEmbark`'s role default (`FOOT_ROLES`) is the sim's own, so it is read
    // off `unitTypeFromJson` rather than re-derived; it is what tells the medic team's
    // stretcher seat from the ambulance's in `roleBucket`.
    canCarry: hull.can_carry ?? null,
    canEmbark: unitTypeFromJson(u as unknown as UnitTypeJson).canEmbark,
  };
}

/** Mission narration for the HUD notice stack: what to say, and how it lands. */
function describeMissionEvent(
  e: MissionEvent,
  mission: MissionJson,
  /** Reasons already narrated this mission, so the ROE advice is offered once
   *  rather than every time the zone cooldown expires. Owned by the caller
   *  because `describeMissionEvent` is otherwise a pure translation. */
  narratedRoeReasons: Set<string> = new Set(),
  /** GH-345: names the places an ROE reason mentions, for the invoice-style
   *  feed line. Absent, the line falls back to the sim's reason. */
  places?: PlaceNames,
  /** Field works (GH-277): a structure type id's display name, for the feed line. */
  worksName?: (typeId: string) => string
): [string, Tone] | null {
  switch (e.kind) {
    case 'works':
      return worksEventNotice(e, worksName?.(e.typeId) ?? e.typeId);
    case 'objective': {
      const def = mission.objectives.find((o) => o.id === e.id);
      const label = def?.text ?? e.id;
      // I10: the status word goes through the catalogue (shared with the
      // pause menu's objective list), not `e.status.toUpperCase()`.
      // Minor 6: `label` reaches an `innerHTML` sink -- `hud.note` ->
      // `hud.ts`'s notice row -- and its author is mission DATA, now including
      // a translator's `data/locales/<lang>/missions.json` overlay. The
      // `trigger` branch below has always escaped its label; this one did not.
      return e.status === 'complete'
        ? [t('mission.notice.objectiveComplete', { label: escapeHtml(label) }), 'good']
        : [t('mission.notice.objectiveStatus', { status: objectiveStatusShout(e.status), label: escapeHtml(label) }), 'bad'];
    }
    case 'trigger': {
      // A labelled `reinforce` is the alert layer's: it says the label once,
      // with where the units arrive (WP-P5, `ui/alerts.ts`).
      if (reinforceTrigger(mission, e.id) !== null) return null;
      const label = triggerLabel(mission, e.id);
      return label === null ? null : [escapeHtml(label), 'warn'];
    }
    case 'wave':
      // WP-P5: the alert layer words a wave now, with the direction it
      // enters from (`ui/alerts.ts`); a second line here would say it twice.
      return null;
    case 'roe': {
      const first = !narratedRoeReasons.has(e.reason);
      narratedRoeReasons.add(e.reason);
      return roeNotice(
        e.penalty,
        e.reason,
        e.score,
        mission.roe?.fail_below,
        first,
        places ? reasonLabel(e.reason, places) : e.reason
      );
    }
    case 'built':
      // WP-P5: likewise -- `alert.arrived` names the unit and where it stands.
      return null;
    case 'say':
      // The commander bar is the one surface for a story line now -- `hud.say`
      // already runs for every `say` event (see the mission-loop handler
      // below), and echoing it into the feed too meant one sentence with two
      // attributions on two unlinked timers: the bar's own dwell clock and
      // the feed's 9s note() timeout.
      return null;
    case 'removed':
      return removedNotice(e.side, e.unit);
    case 'evacuated':
      return evacuatedNotice();
    case 'missionEnd':
      return [
        e.result === 'victory'
          ? t('mission.notice.missionAccomplished', { roe: e.roeRating, n: e.survivors.length })
          : t('mission.notice.missionFailed'),
        e.result === 'victory' ? 'good' : 'bad',
      ];
    default:
      return null;
  }
}

function bootError(stage: HTMLElement, title: string, body: string, next: string, home = routes.menu()): void {
  mountErrorCard(stage, { title, body, next, reload: false }, home);
}

/** A screen that could not be mounted (pass K): the error goes to the
 *  console whole, and the player gets `ui/boot-failure.ts`'s card -- what
 *  happened, why and what next, in the game's words -- never the exception's
 *  message or its stack. */
function bootFailure(stage: HTMLElement, err: unknown): void {
  console.error('boot failed:', err);
  stage.replaceChildren();
  mountErrorCard(stage, bootFailureCard(bootFailureKind(err, webgl2Available())), routes.menu());
}

/** `ui/saves.ts`'s `download`: a Blob URL and a click on an `<a download>`
 *  nobody sees, revoked right after -- the ordinary way a page hands the
 *  player a file with no server round trip. */
function downloadFile(name: string, json: string, type = 'application/json'): void {
  const blob = new Blob([json], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * The mission-text locale overlay (`data/locales/<lang>/missions.json`,
 * `data/locales/README.md`), for `applyMissionLocale`'s second argument.
 * `en` is the source text on every mission file already, so it is never
 * fetched -- the same short-circuit `i18n/locales.ts`'s `loadLocale` takes
 * for the chrome catalogue. Any OTHER id (an unshipped locale, a genuine
 * 404) is a no-op overlay rather than a boot failure: a translator's file
 * going missing must degrade to English, not break the mission.
 */
async function loadMissionOverlay(lang: string, base: string): Promise<MissionLocaleOverlay | null> {
  // `en` and the pseudo-locales have no file (never fetched, never warned about); any other id that does not arrive warns, naming the URL.
  return fetchLocaleJson<MissionLocaleOverlay>(lang, `${base}locales/${lang}/missions.json`, 'mission text');
}

/**
 * The mixer, one per document rather than one per screen. Recorded clips where
 * they exist, procedural synth per-sound where they do not — so the library
 * can be filled in one file at a time.
 *
 * It used to be built inside `main()`, and that was still one per screen,
 * because every screen was its own page load. The router makes the menu, the
 * campaign board, the free-play picker and a mission one document, so the music
 * has to survive a route change -- and a second `BattleAudio` on the way into a
 * mission would be a second manifest load and a second set of gesture
 * listeners. Lazy rather than module-eager only so that importing this module
 * constructs no audio graph. `attach()` still waits for the browser's first
 * gesture.
 */
let mixer: BattleAudio | null = null;
function battleAudio(): BattleAudio {
  if (mixer === null) {
    mixer = new BattleAudio();
    // The render package cannot read this build's flag; a thrown voice decode
    // pass is noted (one `console.info`) in any dev build, not only under
    // `?voicetick` (R-9).
    mixer.setDev(import.meta.env.DEV);
    mixer.useManifest(audioManifest as AudioManifest, `${BASE}audio/`);
    mixer.attach();
  }
  return mixer;
}

/**
 * The voice lines already noted as missing, for the whole DOCUMENT (R-9): one
 * `[voice]` info line per key, however many battlefields the router boots.
 * Each boot's `VoiceRuntime` is new, so a set of its own would repeat every
 * note on the second mission.
 */
const voiceNoted = new Set<string>();

/**
 * What the brigade account says RIGHT NOW: the units bought and the tiers
 * owned. Every surface that reads a KDF unit's unlock gate through
 * `kdfUnlockGate` starts here -- the dock's `unitInfo`, the brigade screen,
 * `resolveUpgrades`'s lookup and the debrief's `kdfUnits`.
 *
 * Read once per MOUNT, not once per page load, and that is the whole reason
 * it is a function. A purchase used to end in `window.location.reload()`,
 * which re-ran `main()` and with it this read; the brigade screen re-mounts
 * through the router now, so a value resolved once at boot would leave the
 * roster showing the unit the player has just bought as still locked.
 */
/** GH-1393: a mission that has ended (won, lost, or left on purpose) has no place left to resume. Drops the save if it is THIS mission's. */
function dropSavedMission(id: string): void {
  void saveKit().then(({ openSuspendStore, readSuspended, discardSuspended }) => {
    const store = openSuspendStore(() => window.localStorage);
    const r = readSuspended(store);
    if (r.state === 'ready' && r.record.missionId === id) discardSuspended(store);
  }).catch(() => undefined);
}

/** GH-1393: Save and Resume load on demand (mission-save-kit.ts), keeping them out of the entry chunk. */
function saveKit(): Promise<typeof SaveKit> {
  return importWithRetry(() => import('./mission-save-kit'));
}

/** The versus and chat code (lead ruling 16 Nov 2026: the entry ceiling stays), loaded when a player opens the lobby, boots a room (`?net=`)
 *  or spectates, never for a campaign or free-play session. */
function versusKit(): Promise<typeof VersusKit> {
  return importWithRetry(() => import('./versus-kit'));
}

/** GH-1381: the Sarim side of Free play (its two forces and their mesh roster), loaded only when a Free play picks
 *  `&side=sarim`, so a KDF Free play, a mission and the entry chunk never carry it. */
function sandboxSarim(): Promise<typeof SandboxSarim> {
  return importWithRetry(() => import('./sandbox-sarim'));
}

function accountState(): {
  boughtUnits: Set<string>;
  ownedTiers: Record<string, Record<string, number>>;
  ownedPicks: Record<string, Record<string, BranchPick>>;
  balance: number;
} {
  // A blocked store reads as the empty account (`ledger-store.ts`), which has
  // no unlocks and no upgrades -- the same two values the `storage ? ... :
  // null` this used to carry produced. The handle itself is no longer returned:
  // callers that need to know whether there is anywhere to WRITE ask
  // `ledgerStore.available`, and the rest just read.
  // Earned (the brigade account) joined with coin-bought (the Roar coin
  // wallet, GH-317): single-player plays `earned OR coins`. One read, so every
  // surface below sees a coin-bought unit as open by construction.
  return accountView(ledgerStore);
}

/**
 * Start the campaign over: the ledger, and the tutorial's "already learned"
 * mark with it. Without the second line `?fresh` is a one-way door -- finish
 * the tutorial once and Beit Sahwan 0 replays with no step panel at all,
 * which reads as the tutorial being broken rather than already learned.
 *
 * A function because it now has two callers that used to be one: the `fresh`
 * landing flag, and the menu's confirmed "reset campaign ledger" button, which
 * was a navigation to `?fresh=1` purely so that this code would run.
 *
 * The brigade account (`brigade-account.ts`) deliberately survives it: spec
 * 2026-09-15 §4.1 -- a second campaign starts with the brigade you built.
 */
/**
 * The half of a feedback note's context every screen has (GH-464, spec §4.1):
 * the renderer and its quality, the GPU, the window, the locale, the route,
 * the accessibility settings and the last errors. A battlefield adds the
 * mission's own facts on top (`fbWhere`).
 */
function shellContextInput(s: Settings): ContextInput {
  const gpu = gpuName();
  return {
    renderer: 'three',
    quality: s.video.quality,
    ...(gpu === null ? {} : { gpu }),
    viewport: [window.innerWidth, window.innerHeight],
    dpr: window.devicePixelRatio,
    locale: currentLocale(),
    ua: navigator.userAgent,
    route: stripBase(BASE, window.location.pathname),
    settings: {
      uiScale: String(s.video.uiScale),
      textSize: s.video.textSize,
      motion: s.accessibility.motion,
      colorVision: s.accessibility.colorVision,
    },
    errors: recentErrors(),
  };
}

/**
 * A unit type's portrait for the brigade screen: its Blender portrait
 * (`unitIcon`, GH-153), whole team -- every brigade slot is larger than a
 * chip -- or `null`, for which the caller draws the reserved hatch, as the
 * HUD's card does (`civilians` is the one shipped type with none). Until
 * WP-A3.3 a type with no portrait fell back to a frame of its sprite sheet,
 * through `SPRITE_MAP`; the sheets are retired, and every unit with a mesh
 * has a portrait (`portrait.test.ts`, "unit portrait coverage").
 */
const loadBrigadePortrait = (id: string): { url: string; isIcon: boolean } | null => {
  const icon = unitIcon(id, 'full');
  return icon === null ? null : { url: icon.url, isIcon: true };
};

async function main(): Promise<void> {
  // GH-954 W1: the arena watch page's key rides in the URL FRAGMENT and the router rewrites the URL on start, so
  // it is read here, before anything can, and held in memory only (DEV: `false` in a production build).
  const arenaHash = import.meta.env.DEV ? window.location.hash : '';
  // The first statement, so the shell's own question -- did that navigation
  // reload the page? -- has an answer. One `rl:boot` mark per document,
  // however many screens the player walks through.
  performance.mark('rl:boot');
  // GH-464: the last few errors, for a feedback note. Listening from the very
  // first statement, so a boot failure is one of them.
  installErrorRing(window);
  const stage = document.getElementById('stage');
  if (!stage) throw new Error('no #stage');

  // --- audio, on every screen ----------------------------------------------
  // Built before the route table so the menu, the campaign board and the
  // free-play picker carry the music too, not just a mission -- and now it
  // outlives all of them, since a route change no longer reloads the page.
  const audio = battleAudio();
  // UI confirm (polish pass F, A8): one listener for the whole document;
  // primary actions mark themselves (`markConfirm`) and nothing else sounds.
  installConfirmCue(document, () => audio.playCue(CRITICAL_CUES.uiConfirm));

  // --- settings, on every screen --------------------------------------------
  // Loaded and applied before anything else mounts: `applySettings` (settings.ts)
  // is the ONLY writer of the `--ui-scale`/`--text-size` inline overrides and
  // the `data-motion`/`data-cvd` attributes the whole sheet reads off
  // `document.documentElement`, so the menu itself has to carry a saved scale
  // or motion preference, not just a mission. The mixer needs its gains before
  // the first screen's music starts for the same reason.
  // A returning player's `lions.renderer=pixi` is removed once, never read
  // (`retired-keys.ts`; the Pixi backend was retired, WP-A3.3).
  forgetRetiredKeys();
  const settingsStore = safeStorage();
  let settings: Settings = loadSettings(settingsStore);
  /** This load's `?lang=`/`?pseudo=rtl` locale, set once below beside `applyLocale`: every later `applySettings` keeps it (GH-1413 review F2). */
  let sessionLang: string | null = null;
  applySettings(settings, document.documentElement);
  audio.setGains(settings.audio);
  audio.setRadioEffect(settings.audio.radio);
  /** `settingsDeps.set` persists, applies and re-broadcasts through here --
   *  `onChange` is how a SECOND mount of the settings panel (Task 6's pause
   *  menu) and the keymap section (Task 5) learn a change happened without
   *  polling `get()` every frame. The bus itself lives in settings.ts (with
   *  its own tests) so a throwing subscriber can be proven not to starve the
   *  rest without booting the whole shell. */
  const bus = settingsBus();
  const settingsDeps: SettingsDeps = {
    get: () => settings,
    set: (next) => {
      settings = next;
      saveSettings(settingsStore, next);
      applySettings(next, document.documentElement, sessionLang);
      audio.setGains(next.audio);
      // Read by the NEXT radio line as it starts (N17); nothing sounding is touched.
      audio.setRadioEffect(next.audio.radio);
      bus.notify(next);
    },
    onChange: bus.onChange,
    // `document.fullscreenEnabled` is the browser's own permission check
    // (iframe embeds without `allow="fullscreen"` read false) -- a row for a
    // control that would silently no-op is worse than no row.
    fullscreen: document.fullscreenEnabled
      ? {
          supported: () => true,
          active: () => document.fullscreenElement !== null,
          set: async (on) => {
            if (on) await document.documentElement.requestFullscreen();
            else if (document.fullscreenElement) await document.exitFullscreen();
          },
        }
      : null,
    audio,
    locales: LOCALES,
    // `bindings()` always answers the FULL table (defaults plus valid
    // overrides), never the raw override map settings.ts stores -- a rebind
    // row reads and writes bindings, not the sparse form. `set` round-trips
    // the other way: `overridesOf` strips it back to only what differs from
    // the shipped defaults before it is written into `settings.controls.bindings`,
    // which is the same sparse shape `bindingsFrom` reads back out.
    keymap: keymapRows({
      bindings: () => bindingsFrom(settings.controls.bindings),
      set: (next) =>
        settingsDeps.set({
          ...settings,
          controls: { ...settings.controls, bindings: overridesOf(next) },
        }),
    }),
    // GH-1410: reports are sent unless the stored opt-out (`?notrack`, or this switch) says no.
    reports: reportsSwitch,
    build: __APP_BUILD__,
    commit: __APP_COMMIT__,
  };

  /** What the opening cinematic needs besides the settings (`ui/intro.ts`): the
   *  manifest of shipped videos, the base URL, and the two preferences that
   *  forbid auto-play. */
  const introDeps = {
    manifest: videoManifest,
    base: BASE,
    reducedMotion: prefersReducedMotion,
    saveData: prefersSaveData,
  };

  // --- locale, before any screen mounts -------------------------------------
  // `?lang=<id>` overrides the saved `settings.language` for THIS load only
  // -- it is never written back to storage, so a shared link cannot silently
  // change what a returning player sees next time. `?pseudo=1` swaps the real
  // catalogue for the `en` one run through the pseudo-locale transform
  // (i18n/pseudo.ts) instead of a real language -- the fake-translation pass
  // a screen walk uses to catch a string that never went through `t()` at
  // all. Both are read off `window.location.search` for the same reason the
  // service worker escape hatch below is: before the router rewrites a
  // legacy query URL into a path. Both join `KNOWN_PARAMS` (sandbox-help.ts)
  // so `unknownParams` does not report either as a typo, and neither is in
  // `router.start`'s own `drop` list below, so a reload keeps carrying them.
  const q = new URLSearchParams(window.location.search);
  // GH-1075 A1: the one account client of this page. Disabled (`?fresh`, or a dev/CI page with no `?accounts`) it is never even loaded, so it
  // never calls `fetch`; enabled, its module is fetched on first use and the one client is shared by every caller.
  const accountsOn = accountsEnabled(q);
  accountsOnPage = accountsOn;
  let accountClientP: Promise<AccountClient> | null = null;
  const accountClient = (): Promise<AccountClient> =>
    (accountClientP ??= importWithRetry(() => import('./account/client')).then(
      ({ createAccountClient }) =>
        createAccountClient({
          enabled: true,
          fetch: window.fetch.bind(window),
          newOpId: () => crypto.randomUUID(),
        }),
      (err: unknown) => {
        // A failed load must not be cached: the next visit to the screen gets a fresh try.
        accountClientP = null;
        throw err;
      }
    ));
  // The kill switch (D1 `flags`) and the member's name: `account/menu-account.ts`.
  const menuAcctFor = menuAccountSource({ on: accountsOn, hasBinding: () => readBinding(safeStorage()) !== null, loadClient: accountClient, onOpen: (v) => (accountOpenOnPage = v) });
  const lang = resolveLang(q.get('lang'), settings.language);
  // `?pseudo=1` is the accented, padded, bracketed `en`; `?pseudo=rtl` (GH-1406 part 2) is the same forced right-to-left with `dir="rtl"`.
  const pseudoMode = pseudoModeOf(q.get('pseudo'));
  const activeLocale = pseudoMode ?? lang;
  const cat = await loadLocale(activeLocale, BASE);
  setCatalogue(activeLocale, cat, pseudoMode === PSEUDO_RTL ? pseudoRtl : pseudoMode === 'pseudo' ? pseudo : undefined);
  // GH-1406: unit names and blurbs, from data/locales/<lang>/units.json. Mission text is data and is not pseudo-transformed; neither is this.
  setUnitOverlay(await loadUnitOverlay(lang, BASE));
  // GH-1406: map names and the campaign world's names (world, regions, towns), from data/locales/<lang>/places.json, under the same skip rules.
  setPlaceOverlay(await loadPlaceOverlay(lang, BASE));
  // GH-1406: structure type names, from data/locales/<lang>/structures.json, under the same skip rules.
  setStructureOverlay(await loadStructureOverlay(lang, BASE));
  // GH-1406: challenge and amendment labels and blurbs, from data/locales/<lang>/challenges.json, under the same skip rules.
  setChallengeOverlay(await loadChallengeOverlay(lang, BASE));
  // GH-1406: each campaign region's faction and doctrine (the board's card line), from data/locales/<lang>/regions.json, under the same skip rules.
  setRegionTextOverlay(await loadRegionTextOverlay(lang, BASE));
  // GH-1406: the commander file's rank titles, promotion lines and villain lines, from data/locales/<lang>/commander.json, under the same skip rules.
  setCommanderOverlay(await loadCommanderOverlay(lang, BASE));
  applyLocale(document.documentElement, pseudoMode === PSEUDO_RTL ? PSEUDO_RTL : lang);
  sessionLang = sessionLangOverride(q.get('lang'), pseudoMode);
  // Dev-only: which keys a screen walk asked for and never got, without
  // scraping console output for `[i18n] missing key: …` lines.
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__lionsI18n = { missingKeys };
  }

  // GH-1075 A2 (§0.11, Task 2.12): a signed-in device waits (5 s) for its first `GET state` when it has no cache, then the sync loop
  // and the spend flow start around the account store. Only for a claimed binding: a guest never reaches this network call.
  let accountUnreachable: boolean | 'limit' = false;
  if (selectedStore.signedIn && accountsOn) {
    const { bootAccountLazy } = await importWithRetry(() => import('./account/boot'));
    const booted = await bootAccountLazy({
      selected: selectedStore,
      reselect: selectStore,
      loadClient: accountClient,
      storage: safeStorage(),
      now: () => Date.now(),
      schedule: (ms, fn) => {
        const id = window.setTimeout(fn, ms);
        return () => window.clearTimeout(id);
      },
      locks: typeof navigator !== 'undefined' ? navigator.locks : undefined,
      // A different member signed in on this device: the offer (keep or remove the work) is the profile screen's (Task 2.11).
      onForeignMember: () => console.warn('account: another member is signed in on this device'),
    });
    selectedStore = booted.selected;
    ledgerStore = selectedStore.store;
    syncHandle = booted.sync;
    spendFlowRef = booted.flow;
    accountUnreachable = booted.unreachable;
    if (booted.sync !== null && booted.client !== undefined && booted.client !== null) accountSession = { client: booted.client };
    settleRoarAtBoot(ledgerStore);
  }

  // Level load time step 5. Fire-and-forget and deliberately NOT awaited: the
  // worker is a cache for the NEXT load, so making this boot wait on it would
  // trade the thing it is meant to buy. It never rejects (see its own doc
  // comment) -- a browser that refuses registration keeps the game exactly as
  // it is today.
  //
  // Read off `window.location.search` BEFORE the router rewrites a legacy
  // query URL into a path: `?nosw` is the recovery switch for a cached build
  // that has gone wrong, and a switch that only survives the redirects that
  // happen to carry it is not one.
  void registerServiceWorker(BASE, window.location.search);

  // --- where did we land? --------------------------------------------------
  // `?fresh` purges the campaign, but off a player's host never on the way INTO
  // a mission -- the pre-router guard was `params.get('mission') === null`, and
  // this asks the same question of the path the router is about to mount,
  // whether the player typed a path or an old query URL.
  const landingSearch = window.location.search;
  const landingPath = legacyRedirect(landingSearch)?.path ?? stripBase(BASE, window.location.pathname);
  const landingIsMission = landingPath.startsWith('/mission/');
  // On a player's host a stored campaign is never removed unasked: the menu's own New campaign question, put here
  // before the router and its listeners exist, so nothing can navigate under it. A "no" loads the page again without
  // the flag, so the boot that follows is the one the player would have had with no flag: accounts and the store
  // were chosen above, off the flagged address.
  const freshHost = { prod: import.meta.env.PROD, hostname: location.hostname, protocol: location.protocol };
  const fresh = await freshLanding(landingSearch, landingIsMission, ledgerStore, freshHost, () => askNewCampaign(document.body));
  if (freshDeclined(fresh)) {
    window.location.replace(withoutFresh(window.location.href));
    return;
  }

  /** The landing. The one screen that defines no `window.__lions`. */
  function mountMenu(host: HTMLElement): Disposer {
    const worldData = parseWorld(world);
    // Minor 4 + Minor 5: one predicate, through the store. This runs on every
    // menu MOUNT now rather than once per page load, so a store whose property
    // access throws would have thrown on every return to the menu.
    const tutorialIsDone = ledgerStore.tutorialDone();
    // GH-1075: the binding is read per mount (the profile flow writes it after boot); `GET open` is asked once per page.
    const menuAcct = menuAcctFor();
    // GH-464: whether this menu offers feedback, asked per mount.
    const menuFeedback = browserFeedbackSession();
    // The feedback dialog's late-load guards (see `feedback:` below).
    let feedbackLoading = false;
    let menuGone = false;
    // Where the campaign is RIGHT NOW (Task 7): the tutorial while nothing has
    // been played, else the first open mission of wherever the map is live.
    // Null once every authored mission is done, which is `continue: undefined`
    // below -- the first nav item reverts to the plain "Campaign" link.
    const target = continueTarget(worldData, ledgerStore.readLedger(), {
      id: 'beit_sahwan_0_tutorial',
      done: tutorialIsDone,
    });
    const menu = showMenu(host, {
      base: BASE,
      version: __GAME_VERSION__,
      // GH-1406: the one place the menu's world gets its translated names (the screen reads `world.name` as given).
      world: localizedWorld(worldData),
      audio: { isMuted: () => audio.isMuted(), toggle: () => audio.toggle() },
      tutorial: {
        id: 'beit_sahwan_0_tutorial',
        name: missionManifest.beit_sahwan_0_tutorial.name ?? 'Tutorial',
        done: tutorialIsDone,
      },
      continue: target
        ? {
            missionId: target.missionId,
            name: (missionManifest as Record<string, MissionSummary | undefined>)[target.missionId]?.name ?? target.missionId,
            kind: target.kind,
          }
        : undefined,
      // Was `window.location.assign('?fresh=1')`: a whole page load whose only
      // jobs were to run the purge and redraw this screen. Both are explicit
      // now, and `force: true` is what redraws a menu the router already
      // considers mounted. Renamed from `reset` (Task 7): the brigade account
      // survives this, on purpose, and "New campaign" says so where "reset
      // campaign ledger" did not.
      unreachable: accountUnreachable,
      newCampaignFrozen: () => spendFlowRef?.gate.campaignFrozen() ?? false,
      newCampaign: () =>
        menuNewCampaign(
          ledgerStore,
          () => spendFlowRef?.gate.campaignFrozen() === true,
          () => void router.navigate(routes.menu(), { replace: true, force: true })
        ),
      // GH-464: the menu's feedback modal -- the pause form without a picture
      // or a replay. `closeOpenDialog()` takes it down with the screen.
      feedbackAvailable: menuFeedback.shown ? menuFeedback.open() : undefined,
      account: {
        enabled: accountsOn,
        // A client module that will not load reads as signed out, as an unreachable server does (`me()` answers `off`).
        open: menuAcct.open,
        who: menuAcct.who,
        hasAccount: menuAcct.hasAccount,
      },
      feedback: menuFeedback.shown && !feedbackClosed()
        ? () => {
            // The dialog's chunk loads on the click (bundle headroom), so the menu
            // can be left, or the button clicked again, before it arrives: open
            // nothing once this menu is disposed, and one dialog per load.
            if (feedbackLoading || menuGone) return;
            feedbackLoading = true;
            void importWithRetry(() => import('./ui/feedback-dialog')).then(({ feedbackDialog }) => {
              feedbackLoading = false;
              if (menuGone) return;
              feedbackDialog(host, {
                who: menuFeedback.who,
                build: menuFeedback.build,
                storage: menuFeedback.storage,
                send: async (sub, signal) =>
                  menuFeedback.send(
                    {
                      source: 'menu',
                      category: sub.kind,
                      text: sub.text,
                      ...(sub.contact === undefined ? {} : { contact: sub.contact }),
                      where: { context: collectContext(shellContextInput(settingsDeps.get())) },
                    },
                    { signal }
                  ),
              });
            }, (err: unknown) => {
              // A chunk that will not load twice: the menu stays as it is.
              feedbackLoading = false;
              console.error('feedback dialog: its chunk did not load', err);
            });
          }
        : undefined,
      // The host decides its own path (live, plate or off) and builds the
      // diorama's world only on the live one. Settings are read when that
      // world is built, like a mission's at its boot: the colour-vision
      // variant and quality preset the player has right now.
      backdrop: (into, column) =>
        sceneHost(into, column, {
          plateUrl: `${BASE}${menuDiorama.plate}`,
          // B6-6: async, the diorama's map loading by id first; a rejection is the host's plate.
          world: () => {
            const now = settingsDeps.get();
            return loadDioramaSceneOptions(
              menuDiorama,
              { colorVision: now.accessibility.colorVision, quality: now.video.quality },
              BASE
            );
          },
        }),
    });
    // First launch only: the intro plays full screen over the menu, and this
    // screen owns its teardown (it mounts on document.body, which the router
    // does not empty). Nothing happens while no intro ships (`intro.ts`).
    const intro = firstLaunchIntro({ ...introDeps, settings: settingsDeps });
    return () => {
      menuGone = true;
      intro();
      menu();
    };
  }

  /** The Free Play picker (B6-6): each card paints its map's ground, and no map JSON is on the entry chunk, so the listed
   *  maps load first, by id. A map that will not load costs the pictures, never the screen: the picker opens with every
   *  card by its name alone, as it does where there is no canvas, and every card still launches. */
  async function mountFreePlay(host: HTMLElement, req: RouteRequest): Promise<Disposer> {
    const previews = await importWithRetry(() => loadMaps(freePlayMapIds())).catch((err: unknown) => {
      console.error('free play: the map pictures did not load', err);
      return {};
    });
    if (req.signal.aborted) return () => undefined;
    return showSandbox(host, previews);
  }

  /** The saves screen (Task 7): every slot under `lions.saves`, over the SAME
   *  door the active campaign already reads and writes through -- see
   *  `profile.ts`'s own header. No storage means no screen: a save slot with
   *  nowhere durable to live is worse than an error card naming why, and
   *  `available` is that question asked once. */
  function mountSaves(host: HTMLElement): Promise<Disposer> {
    if (!ledgerStore.available) {
      bootError(host, t('boot.savesUnavailable.title'), t('boot.savesUnavailable.body'), t('boot.savesUnavailable.next'), routes.menu());
      return Promise.resolve(() => host.replaceChildren());
    }
    const deps: SavesDeps = {
      store: ledgerStore,
      build: __APP_BUILD__,
      now: () => Date.now(),
      back: routes.menu(),
      download: downloadFile,
      pickFile: () => pickJsonFile().catch(() => null),
      // Nothing to re-read here today: the menu computes `continueTarget`
      // fresh off the ledger every time IT mounts (see `mountMenu` above), so
      // a slot mutation needs no signal beyond the router navigation away
      // from this screen. Kept as a real hook rather than removed from
      // `SavesDeps` -- see that interface's own doc comment.
      onChanged: () => {},
      // Signed in (§0.39): off while a coupon or a reset is in flight.
      ...(spendFlowRef !== null ? { frozen: () => spendFlowRef?.gate.campaignFrozen() ?? false, subscribe: spendFlowRef.gate.subscribe } : {}),
      // The work this device holds that the server did not take; "Save to my account" is the sync loop's own refresh.
      ...(accountsOn ? { heldItems: () => readHeld(safeStorage()) } : {}),
      ...(isAccountStore(ledgerStore) ? { downloading: () => (isAccountStore(ledgerStore) ? ledgerStore.downloading() : []) } : {}),
      ...(syncHandle !== null ? { releaseHeld: () => syncHandle?.release() ?? Promise.resolve({ ok: false as const }), canReleaseHeld: (item: HeldItem) => syncHandle?.canRelease(item) ?? false, queuedHeldIds: () => syncHandle?.queuedHeldIds() ?? [] } : {}),
    };
    return importWithRetry(() => import('./ui/saves')).then(({ showSaves }) => showSaves(host, deps));
  }

  /** The map page. publicDir is the repo-root assets/ dir (vite.config.ts), so
   *  the world render is served rather than bundled; the per-country overlay is
   *  built by worldMap from the generated geometry in countries.json. */
  async function mountCampaign(host: HTMLElement, req: RouteRequest): Promise<Disposer> {
    // GH-1394 slice 2: the posture chip is lazy (off the entry chunk), fetched alongside the save kit; a chunk that will not
    // load leaves the board without the chip, and the posture stays what the ledger says.
    const postureUiLoad = importWithRetry(() => import('./ui/posture-ui')).catch(() => null);
    // GH-1395 slice 2: the challenge mark is lazy (off the entry chunk), fetched alongside the save kit; a chunk that will not
    // load leaves the board without the mark, and nothing it would have shown is counted anywhere else.
    const challengeBoardLoad = importWithRetry(() => import('./ui/challenge-board')).catch(() => null);
    // GH-1393: the Resume row needs the save library; if its chunk will not load the board still opens, without the row.
    const kit = await saveKit().catch(() => null);
    if (req.signal.aborted) return () => undefined;
    const postureUi = await postureUiLoad;
    if (req.signal.aborted) return () => undefined;
    const challengeBoard = await challengeBoardLoad;
    if (req.signal.aborted) return () => undefined;
    // GH-1406: the one place the campaign board (flat and 3D) gets its translated world, region and town names, and each region's faction and doctrine.
    const boardWorld = localizedRegionText(localizedWorld(parseWorld(world)));
    const boardLedger = ledgerStore.readLedger();
    return showCampaign(host, {
      base: BASE,
      world: boardWorld,
      countries: parseCountries(countries),
      ledger: boardLedger,
      ...(challengeBoard === null ? {} : { townMark: challengeBoard.challengeTownMark(boardWorld, boardLedger) }),
      commander: localizedCommander(parseCommander(commander)),
      missionOf: (id) => (missionManifest as Record<string, MissionSummary | undefined>)[id],
      portraitUrl: commanderPortraitUrl,
      // So a click on the 3D board's ground changes screen without reloading
      // the document. The flat board's town pins are real anchors and go
      // through `interceptLinks` instead.
      navigate: (h) => void router.navigate(h),
      // Aborted when this screen is left, so the 3D board can decline to
      // make a WebGL context for a player who has already gone.
      signal: req.signal,
      // GH-1394 slice 2 (D10): the posture chip, one of its two writers; a change applies from the next deploy.
      ...(postureUi === null ? {} : { posture: () => postureUi.posturePicker(postureUi.boardPostureDeps(ledgerStore)) }),
      // GH-1393: the saved mission, if there is one: a Resume row above the footer. The store is read again after a discard.
      ...(kit === null ? {} : { resume: () => kit.resumeRow({
        read: () => {
          const r = kit.readSuspended(kit.openSuspendStore(() => window.localStorage));
          if (r.state === 'refused') return { state: 'refused', reason: r.reason };
          if (r.state !== 'ready') return { state: 'none' };
          const p = kit.peekResumeProblem();
          if (p === 'moved') {
            const posture = kit.peekResumePosture();
            return { state: 'refused', reason: 'moved', moved: kit.peekResumeMoved(), ...(posture === null ? {} : { posture }) };
          }
          return { state: 'ready', missionId: r.record.missionId, savedAt: r.record.savedAt, simTick: r.record.simTick, ...(p === 'failed' ? { note: 'failed' as const } : {}) };
        },
        nameOf: (id) => (missionManifest as Record<string, MissionSummary | undefined>)[id]?.name,
        resume: (id) => void router.navigate(routes.mission(id, { resume: true })),
        discard: () => {
          const ok = kit.discardSuspended(kit.openSuspendStore(() => window.localStorage));
          if (ok) kit.clearResumeProblem();
          return ok;
        },
        now: () => Date.now(),
      }) }),
    });
  }

  /** The roster: every KDF unit the campaign knows about, and what still gates
   *  the ones not yet earned. `possibleStars` (campaign.ts, F10) walks the same
   *  towns the campaign map itself walks, counting only missions whose own
   *  ledger contract can carry a star at all -- a town added to `world.json`
   *  counts itself in without an edit here (the tutorial is deliberately off
   *  the map, so it is never in this sum at all). */
  async function mountBrigade(host: HTMLElement): Promise<Disposer> {
    const worldData = parseWorld(world);
    const { boughtUnits, ownedTiers, balance } = accountState();
    /** The KDF roster as the garage draws it, off one account's bought set.
     *  Called at mount and again for every answer: a purchase can open a
     *  unit (`bought`), and nothing else about the roster moves. */
    const garageUnits = (bought: ReadonlySet<string>): BrigadeUnit[] =>
      Object.values(units)
        // GH-707 P2: `wounded_kdf` is faction kdf and costs nothing, but it is a casualty the sim
        // makes, not a unit anyone buys, fields or upgrades: not in the garage.
        .filter((u) => u.faction === 'kdf' && u.role !== 'wounded')
        .map((u) => ({
          id: u.id,
          name: localizedUnit(u).name,
          role: u.role,
          unlock: kdfUnlockGate(u, bought),
          ...kdfBrigadeTraits(u),
          upgrades: 'upgrades' in u ? u.upgrades : undefined,
        }));
    const kdfUnits = garageUnits(boughtUnits);
    // Loaded once: the set of ids never changes, whatever is bought.
    const portraits: Record<string, string> = {};
    const portraitIcons = new Set<string>();
    // The screen's own module (the garage, the Stores, the "What it adds" panel) is fetched beside the portraits:
    // it is off the entry chunk (MAIN_CHUNK_MAX_BYTES, `pnpm --filter @lions/tools webgpu:bundle`).
    const [{ showBrigade }] = await Promise.all([
      importWithRetry(() => import('./ui/brigade')),
      ...kdfUnits.map(async ({ id }) => {
        const picture = await loadBrigadePortrait(id);
        if (picture === null) return;
        portraits[id] = picture.url;
        if (picture.isIcon) portraitIcons.add(id);
      }),
    ]);
    /** The answer to every purchase and to the reset: the account as the
     *  store holds it NOW, read through `accountState()` (which reads
     *  `ledgerStore.readAccount()`), never a copy this mount kept. A refusal
     *  answers the same way -- the store is the truth either way. */
    const now = (): GarageState => {
      const a = accountState();
      return {
        units: garageUnits(a.boughtUnits),
        credits: a.balance,
        owned: a.ownedTiers,
        earned: ledgerStore.readAccount().upgrades,
        picks: a.ownedPicks,
        // GH-1384: `{}` while the branch switch is closed (the shipped branched table is empty).
        legacy: legacyOffers(ledgerStore.readAccount(), ledgerStore.readRoar()),
      };
    };
    /** Which part of the single-player account came from coins. */
    const coinHalf = (): CoinHalf => coinHalfFor({ brigade: ledgerStore.readAccount(), roar: ledgerStore.readRoar() });
    // Signed-in-ness comes from the STORE (fix round 2): an account store with no flow is offline, never a guest.
    const garageMode = garageServerMode(ledgerStore, spendFlowRef);
    const serverCtl = serverControls<GarageState>(garageMode, now, {
      // GH-2566: `garage-writes.ts`'s guest Buy, Reset and Redeem, each answering the true state after a refused write. The
      // store is read at the click: `ledgerStore` is reassigned once the account boots.
      guest: () =>
        guestHandlers(() => ledgerStore, now, {
          coupons,
          hash: sha256Hex,
          clock: () => Date.now(),
          wasReset: (account) => telemetry().account('reset', account),
        }),
      // Signed in: the server prices and moves the coins (§0.9); each waits for its barrier and answers the account as it then
      // stands. The wallet is never written here.
      flow: (flow) => ({
        buy: (ask) => flow.buy(ask).then(() => now()),
        reset: () =>
          flow.reset().then((out) => {
            if (out === 'ok') telemetry().account('reset', ledgerStore.readAccount());
            return now();
          }),
        redeem: (code) => flow.redeem(code).then((out) => ({ state: now(), ...out })),
      }),
    });
    const garageWrites: GarageWrites<GarageState> = {
      // Read at the click, as the handlers it replaced did: `ledgerStore` is reassigned once the account boots.
      get store() {
        return ledgerStore;
      },
      now,
      purchased: (account, item, price) => telemetry().account('purchase', account, { item, price }),
    };
    // GH-1680 C4: the two credit Buys. A guest's are these local ones, unchanged; a member's are too while the credits are
    // local (the flag closed), and `credits/spend` barrier calls while the server holds them (never a local write then).
    const creditCtl = creditControls<GarageState>(
      garageMode,
      now,
      {
        // GH-2444: `garage-writes.ts`, where a refused account write answers not landed.
        unit: (unitId, price) => creditUnitBuy(garageWrites, unitId, price),
        tier: (unitId, track, tier, price, pick) =>
          creditTierBuy(
            garageWrites,
            {
              prices: () =>
                garageUnits(accountState().boughtUnits)
                  .find((g) => g.id === unitId)
                  ?.upgrades?.[track]?.tiers.map((x) => x.price),
              owned: () => accountState().ownedTiers,
              label: (account) => tierLabel(unitId, track, tier, account.picks?.[unitId]?.[track]),
            },
            unitId,
            track,
            tier,
            price,
            pick
          ),
      },
      (item, price) => telemetry().account('purchase', ledgerStore.readAccount(), { item, price })
    );
    return showBrigade(host, {
      units: kdfUnits,
      ledger: ledgerStore.readLedger(),
      missionName: (id) => (missionManifest as Record<string, MissionSummary | undefined>)[id]?.name,
      portrait: (typeId) => portraits[typeId] ?? null,
      iconIds: portraitIcons,
      // The garage's bay (Task 15/16). `unitPlate` resolves against the
      // plates manifest AND the eager glob of what is actually on disk, so a
      // unit `pnpm plates:units` has not photographed reads as absent and the
      // bay draws its reserved hatch -- never a broken <img>. From kit level 2
      // a kitted vehicle's plate is its kitted photograph (GH-238); the plate
      // is what the bay keeps when the model cannot be drawn.
      plate: (typeId, kitLevel) => unitPlate(`${BASE}ui/plates/units/`, typeId, kitLevel),
      // A track's close-up from the bay's own turntable (GH-238 K11), in the
      // board's track head; a missing one keeps the hatch.
      closeup: (typeId, track) => trackCloseup(`${BASE}ui/garage/closeups/`, typeId, track),
      // GH-316: the unit's own GLB, turnable, over the plate above -- which
      // stays the picture until the model's first frame, and whenever the
      // model cannot be drawn.
      model: {
        source: (typeId) => garageModelSource(typeId),
        dracoDecoderPath: dracoDecoderPath(),
        groundTextureUrl: garageGroundTexture(BASE),
        // GH-1096 S1: the Roaring Lion insignia's distance field, as a mission's renderer loads it.
        insigniaSdfUrl: garageInsigniaTexture(BASE),
        // L3 (GH-943): the owner's team-mark colour follows the colour-vision setting, as a mission's does.
        colors: garageColors(settings.accessibility.colorVision),
      },
      // The raw unit JSON, for the bay's stat panel and every rung's benefit
      // lines. Same `units` catalogue `kdfUnits` above is built from, so the
      // numbers the garage prints and the numbers `applyUpgrades` hands the
      // sim come from one file. An id this does not know (it cannot happen
      // for a `kdfUnits` entry, but the option is called with whatever the
      // screen selects) hands back a bare `{ id }`, which the panel reads as
      // em-dashes.
      baseOf: (typeId) =>
        ((units as Record<string, unknown>)[typeId] as UpgradableUnit | undefined) ?? { id: typeId },
      possibleStars: possibleStars(worldData, missionManifest as Record<string, MissionSummary | undefined>, ledgerStore.readLedger()),
      credits: ledgerStore.available ? balance : undefined,
      // A purchase that landed is heard (WP-S3g T11, spec §3.5). The mixer is
      // the document's one, built at boot, so its `pointerdown` listener has
      // made the AudioContext before this click's handler runs -- the Buy is
      // its own first gesture. Mute and the volume sliders are honoured
      // inside `playUi`; a set with no decoded clip plays its synth arm.
      onCue: (cue) => battleAudio().playUi(CUE_SET[cue]),
      // The Stores tab (GH-317). Every player has a free Roar-coin wallet,
      // earned in the campaign; a Buy sells what credits buy. With no durable
      // storage there is no wallet and the tab is the preview. Nothing is sold
      // for money: the game is bought once (GH-2043).
      stores: {
        coinSrc: (size) => `${BASE}ui/roar_coin/roar_coin_${size}.png`,
        paid: ledgerStore.readAccount().paid,
        read: () => {
          const r = ledgerStore.readRoar();
          return {
            coin: coinHalf(),
            wallet: ledgerStore.available ? { coins: spendable(r), receipts: r.receipts } : undefined,
          };
        },
        // Signed in (GH-1142): which tracks have a coin Buy in flight, so their credit Buys wait. An account store with no flow
        // gets the offline gate (fix round 2), so its coin Buy reads `stores.offlineNow`.
        ...(serverCtl.gate !== undefined ? { pendingTracks: serverCtl.gate.pendingTracks } : {}),
        onBuy: ledgerStore.available ? serverCtl.handlers.buy : undefined,
      },
      ...(serverCtl.gate !== undefined ? { gate: serverCtl.gate, pendingTracks: serverCtl.gate.pendingTracks } : {}),
      onReset: ledgerStore.available ? serverCtl.handlers.reset : undefined,
      // A coupon code (`data/coupons.json`, hashes only; the shipped table is empty, GH-1415). Client-side and trust-based
      // until the server ledger (GH-205). No telemetry: the attempt carries the code.
      onRedeem: ledgerStore.available ? serverCtl.handlers.redeem : undefined,
      onBuy: ledgerStore.available ? creditCtl.unit : undefined,
      owned: ownedTiers,
      earned: ledgerStore.readAccount().upgrades,
      picks: accountState().ownedPicks,
      legacy: now().legacy,
      // GH-1384: the legacy owner's Switch or Return writes both stores at once (`garage-legacy.ts`); a guest's only, since a
      // member's are server routes (the net and Worker slice). Inert while the branch switch is closed: no marker can stand.
      onLegacy:
        ledgerStore.available && garageMode.mode === 'guest'
          ? (unitId, track, action) => {
              const out = legacyOnStore(ledgerStore, unitId, track, action, Date.now());
              return { ...now(), landed: out.ok };
            }
          : undefined,
      onBuyUpgrade: ledgerStore.available ? creditCtl.tier : undefined,
    });
  }

  // Play with a friend (N1b task 6): what the two /versus screens reach for.
  // `open` is the lobby's own create-or-join (`openRoom`, no auto-ready); the
  // battlefield keeps `connectMatch`, which takes the lobby's transport at the
  // start (`net/handoff.ts`). Same build string as the battlefield's, so the
  // room compares like with like (R8).
  const versusStore = safeStorageLike(() => window.localStorage);
  const versusDeps: VersusDeps = {
    chatEnabled: () => settingsDeps.get().chat.enabled,
    chatMask: () => settingsDeps.get().chat.mask,
    open: async (req, signal) => {
      const kit = await versusKit();
      return kit.openRoom(req, `${__APP_BUILD__}+${__APP_COMMIT__}`, {
        fetch: window.fetch.bind(window),
        origin: location.origin,
        openSocket: (url) => new WebSocket(url),
        store: versusStore,
        // Seat tickets are per TAB (R-B6): the battlefield's reload rejoins with it.
        session: safeStorageLike(() => window.sessionStorage),
        ...(signal ? { signal } : {}),
      });
    },
    // GH-1388: a match against the computer seat, offline. The script, its view and its fog load only now.
    playComputer: async ({ specials, ...req }) => {
      const { armOfflineMatch, fieldedRequest } = await importWithRetry(() => import('./net/offline-match'));
      return armOfflineMatch({
        ...req,
        // GH-2362 (the lead's ruling of 15 Dec 2026, option B): the Store specials this player owns (single-player view: earned or
        // bought with coins) join their camp menu in this offline match against the computer, and in no room.
        // GH-3350 (the ruling of 29 Dec on GH-3345): of those, the ones left ticked on the setup screen; where the match has no
        // camp they take a standard unit's place. Both doors send the ticks; the account's own list is read here, never theirs.
        ...fieldedRequest(accountState().boughtUnits, specials),
        computerName: t('versus.cpu.callsign'),
        build: `${__APP_BUILD__}+${__APP_COMMIT__}`,
        seed: crypto.getRandomValues(new Uint32Array(1))[0]! & 0x7fffffff,
      });
    },
    discardComputer: () => dropOffline(),
    ownedUnits: () => accountState().boughtUnits,
    maps: versusMaps(),
    callsign: {
      get: () => versusStore?.getItem(VERSUS_CALLSIGN_KEY) ?? '',
      set: (v) => versusStore?.setItem(VERSUS_CALLSIGN_KEY, v),
    },
    navigate: (href, opts) => void router.navigate(href, opts),
    // Refused (no permission, an insecure origin, no clipboard at all): the
    // lobby says so and the code on screen is the fallback.
    copy: async (text) => {
      try {
        if (!navigator.clipboard) return false;
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    linkFor: (code) => new URL(routes.versusRoom(code), location.origin).href,
    serverOrigin: location.origin,
    // The ticket this tab stored for the room is what is traded (decision D1).
    advisorTicket: async (code, scope) =>
      (await versusKit()).inviteAdvisor(code, scope, { fetch: window.fetch.bind(window), origin: location.origin, session: safeStorageLike(() => window.sessionStorage) }),
    // The menu's still plate behind both screens (the face-off, 2026-10-16):
    // the scene host's own poster, never a second live host.
    plateUrl: `${BASE}${menuDiorama.plate}`,
    saveData: prefersSaveData,
    // GH-2250: "Find an opponent" is offered only with accounts on and the server's queue open (the account server's `GET open` answer, its `queue` (`AccountClient.queue()`)).
    ...(accountsOn ? { queueOpen: () => accountClient().then((c) => c.queue(), () => false) } : {}),
    // GH-2250: a seat this tab took from the casual queue is stored as public (`openRoom`), so a reload draws the public face-off.
    publicSeat: (code) => loadSeat(safeStorageLike(() => window.sessionStorage), code)?.public === true,
    canSignIn: accountsOn,
  };

  // --- the screens ---------------------------------------------------------
  // One table. Every href in the UI comes from `shell/links.ts`, every path
  // this table declares is matched by `shell/router.ts`, and the old query
  // URLs (`?campaign`, `?mission=`, `?sandbox=`, `?sandboxes`, `?brigade`)
  // redirect onto these paths on boot and on click -- so the tools and
  // bookmarks that drive the app by query string keep working.
  // GH-954 W1: the arena watch screen exists in a DEV build only. `import.meta.env.DEV` is replaced by `false` in a
  // production build, so this list is empty there and the dynamic imports inside it are dead code: no route, API
  // path, key header or watch module (the `arena.*` strings, the strip CSS and the `spectate` branches ship, inert) (`tools/src/net/arena-serve.test.ts` builds the app and pins that). It is also served only by
  // `pnpm arena --watch` (`tools/src/net/arena-serve.ts`), which hands the page its key in the URL fragment.
  const arenaRoutes: RouteDef[] = import.meta.env.DEV
    ? [
        // GH-954 W2: `/arena`, the setup screen of `pnpm arena --serve`. Start goes to `/arena/watch` SOFTLY, so the
        // key held in `arenaHash` (the fragment the router rewrites) is still the one the watch screen reads.
        {
          name: 'arena-setup',
          pattern: '/arena',
          mount: async (host) => {
            const [{ showArenaSetup }, { keyFromHash }] = await Promise.all([importWithRetry(() => import('./ui/arena-setup')), importWithRetry(() => import('./net/watch-connect'))]);
            return showArenaSetup(host, {
              key: keyFromHash(arenaHash),
              fetch: window.fetch.bind(window),
              maps: versusMaps(),
              watch: () => void router.navigate(routes.arenaWatch()),
              results: () => void router.navigate(routes.arenaResults()),
            });
          },
        },
        // GH-954 W3: the saved runs, game by game, and the replay of one recorded game. Both go SOFTLY, so the key held in
        // `arenaHash` is still the one they read.
        {
          name: 'arena-results',
          pattern: '/arena/results',
          mount: async (host) => {
            const [{ showArenaResults }, { keyFromHash }] = await Promise.all([importWithRetry(() => import('./ui/arena-results')), importWithRetry(() => import('./net/watch-connect'))]);
            return showArenaResults(host, {
              key: keyFromHash(arenaHash),
              fetch: window.fetch.bind(window),
              replay: (file) => void router.navigate(routes.arenaReplay(file)),
              setup: () => void router.navigate(routes.arenaSetup()),
            });
          },
        },
        {
          name: 'arena-replay',
          pattern: '/arena/replay',
          // A battlefield owns its focus: its keys reach the game.
          focus: false,
          mount: async (host, req) => {
            const [{ showArenaReplay }, { keyFromHash }] = await Promise.all([importWithRetry(() => import('./ui/arena-replay')), importWithRetry(() => import('./net/watch-connect'))]);
            return showArenaReplay(host, {
              key: keyFromHash(arenaHash),
              game: req.query.get('game'),
              fetch: window.fetch.bind(window),
              boot: (stageEl, signal, spectate, map) =>
                bootBattlefield(stageEl, {
                  missionId: null,
                  sandboxMap: map,
                  query: new URLSearchParams(),
                  signal,
                  navigate: (href, opts) => void router.navigate(href, opts),
                  settings: settingsDeps,
                  restart: () => {},
                  spectate,
                }),
              back: () => void router.navigate(routes.arenaResults()),
            });
          },
        },
        {
          name: 'arena-watch',
          pattern: '/arena/watch',
          // A battlefield owns its focus: its keys reach the game.
          focus: false,
          mount: async (host) => {
            const [{ showArenaWatch }, { keyFromHash }] = await Promise.all([importWithRetry(() => import('./ui/arena-watch')), importWithRetry(() => import('./net/watch-connect'))]);
            return showArenaWatch(host, {
              key: keyFromHash(arenaHash),
              fetch: window.fetch.bind(window),
              openSocket: (url) => new WebSocket(url),
              boot: (stageEl, signal, spectate, live) =>
                bootBattlefield(stageEl, {
                  missionId: null,
                  sandboxMap: live.game.map,
                  query: new URLSearchParams(),
                  signal,
                  navigate: (href, opts) => void router.navigate(href, opts),
                  settings: settingsDeps,
                  restart: () => {},
                  spectate,
                }),
              leave: () => void router.navigate(routes.menu()),
            });
          },
        },
      ]
    : [];
  /** GH-1395 slice 2: the amendment set a mission's restart hands its next mount (the deploy panel's change, or the pause
   *  menu's Restart), one shot, in this JS realm only. The mission route takes it and clears it. */
  let amendmentCarry: { missionId: string; ids: readonly string[] } | null = null;
  const router = new Router({
    base: BASE,
    stage,
    // GH-1418: outside the demo's cut a mission, a briefing or Free play leaves softly; with no cut (the web) the same routes.
    routes: gateDemoRoutes([
      ...arenaRoutes,
      { name: 'menu', pattern: '/', mount: (host) => mountMenu(host) },
      { name: 'campaign', pattern: '/campaign', mount: (host, req) => mountCampaign(host, req) },
      { name: 'brigade', pattern: '/brigade', mount: (host) => mountBrigade(host) },
      // The picker. Nothing is passed in but the cards' pictures: the screen reads
      // the map enumeration and SANDBOX_FLAGS itself, so a new map cannot be
      // missing from it.
      { name: 'free-play', pattern: '/free-play', mount: (host, req) => mountFreePlay(host, req) },
      {
        name: 'sandbox',
        // A battlefield owns its focus: its keys reach the game, and its
        // briefing focuses Deploy itself (KS-08, `shell/router.ts`).
        focus: false,
        pattern: '/free-play/:map',
        mount: (host, req) =>
          guardBoot(host, req.signal, (err) => bootFailure(host, err), bootBattlefield(host, {
            missionId: null,
            sandboxMap: req.params.map,
            query: req.query,
            signal: req.signal,
            navigate: (href, opts) => void router.navigate(href, opts),
            settings: settingsDeps,
            // Replacing, forced: a plain navigate() to the same path is a
            // no-op (the router only re-mounts on a real path/query change),
            // so Restart needs `force` to re-run this same route's mount --
            // and `replace` so the attempt that was just lost does not sit in
            // history as a back-button trap into a dead sim.
            restart: () => void router.navigate(router.href(req.path, req.query), { replace: true, force: true }),
          })),
      },
      {
        name: 'mission',
        // A battlefield owns its focus: its keys reach the game, and its
        // briefing focuses Deploy itself (KS-08, `shell/router.ts`).
        focus: false,
        pattern: '/mission/:id',
        mount: (host, req) => {
          // GH-1395 slice 2: the amendment set a restart of THIS mission carried, taken once (a later mount of any mission,
          // from the board, a link or a reload, starts plain).
          const carried = amendmentCarry !== null && amendmentCarry.missionId === req.params.id ? amendmentCarry.ids : undefined;
          amendmentCarry = null;
          return guardBoot(host, req.signal, (err) => bootFailure(host, err), bootBattlefield(host, {
            missionId: req.params.id,
            sandboxMap: null,
            query: req.query,
            signal: req.signal,
            navigate: (href, opts) => void router.navigate(href, opts),
            settings: settingsDeps,
            ...(carried === undefined ? {} : { amendments: carried }),
            // GH-1393: a Restart starts the mission over; it must not carry `resume` along and load the save again.
            // GH-1395 slice 2: it carries the amendment set it is handed (the panel's new one, or the run's own).
            restart: (next) => {
              const ids = next?.amendments ?? [];
              amendmentCarry = ids.length > 0 ? { missionId: req.params.id, ids: [...ids] } : null;
              const q = new URLSearchParams(req.query);
              q.delete('resume');
              void router.navigate(router.href(req.path, q), { replace: true, force: true });
            },
          }));
        },
      },
      {
        name: 'settings',
        pattern: '/settings',
        mount: (host) =>
          importWithRetry(() => import('./ui/settings-panel')).then(({ showSettings }) =>
            showSettings(host, {
              ...settingsDeps,
              back: routes.menu(),
              // "Replay intro": a row only when an intro ships. The pause menu's
              // mount of the panel passes none, so a mission is never covered.
              intro: introAvailable(introDeps) ? { replay: () => replayIntro(introDeps) } : undefined,
            }),
          ),
      },
      { name: 'saves', pattern: '/saves', mount: (host) => mountSaves(host) },
      {
        name: 'profile',
        pattern: '/profile',
        mount: (host, req) => {
          if (!accountsOn) {
            // Accounts off (`?fresh`, or dev/CI): this screen does not exist. Leave softly once the router has finished mounting.
            queueMicrotask(() => void router.navigate(routes.menu(), { replace: true }));
            return () => {};
          }
          // The screen's module and the client load together; a navigation that lands meanwhile wins (`shell/router.ts`).
          // The sync module rides along only when the server-backed store is up (it is already loaded then: boot imported it).
          const syncMod = syncHandle !== null && isAccountStore(ledgerStore) ? importWithRetry(() => import('./account/sync')) : Promise.resolve(null);
          return Promise.all([importWithRetry(() => import('./ui/profile')), accountClient(), syncMod]).then(([{ showProfile }, client, syncApi]) => {
            // C2: every hard reload here keeps the sticky query keys, or the device lands on the guest store.
            const reloadHere = (): void => window.location.assign(reloadMenuHref(window.location.search));
            const sync = syncHandle;
            const acct = isAccountStore(ledgerStore) ? ledgerStore : null;
            const storage = safeStorage();
            const clock = { now: () => Date.now(), schedule: (ms: number, fn: () => void) => { const id = window.setTimeout(fn, ms); return () => window.clearTimeout(id); } };
            return showProfile(host, {
              client,
              store: storage,
              query: req.query,
              telemetryPlayer: () => telemetryPlayerForDeletion(),
              rotateTelemetry: () => rotateTelemetryPlayer(),
              pauseTelemetry: () => pauseTelemetrySends(),
              navigate: (href) => window.location.assign(href),
              reload: reloadHere,
              // C1 (§0.46): with the server-backed store, sign-out and deletion go through the sync module.
              ...(sync !== null && acct !== null && syncApi !== null
                ? {
                    signOut: (logout: () => Promise<'ok' | AccountError>) => syncApi.signOut({ sync, store: acct, client, logout, storage, ...clock }),
                    wipeDeleted: () => {
                      sync.stop();
                      syncApi.wipeMember({ store: acct, storage, now: clock.now });
                    },
                  }
                : {}),
              coins: {
                read: () => ledgerStore.readRoar(),
                onAccount: acct !== null,
                available: ledgerStore.available,
                unread: accountUnreachable !== false,
                coinSrc: (size) => `${BASE}ui/roar_coin/roar_coin_${size}.png`,
                // The history rows name a mission or a unit the way the Stores do; an id this build does not know words generically.
                names: {
                  mission: (id) => (missionManifest as Record<string, MissionSummary | undefined>)[id]?.name,
                  unit: (id) => textUnitName(id),
                },
              },
              // A guest boot only: a claimed device has the server-backed store and nothing to claim.
              claim: selectedStore.signedIn ? undefined : { guest: ledgerStore, download: downloadFile, onClaimed: reloadHere },
            });
          });
        },
      },
      {
        name: 'credits',
        pattern: '/credits',
        mount: (host) =>
          importWithRetry(() => import('./ui/credits')).then(({ showCredits, fetchLicenceText }) =>
            showCredits(host, {
              base: BASE,
              build: __APP_BUILD__,
              back: routes.menu(),
              fetchText: fetchLicenceText,
            } satisfies CreditsDeps),
          ),
      },
      // GH-2062: the replay viewer. A battlefield, so it owns its focus (its keys reach the game); it boots a spectated one, which drops every order.
      // GH-2104: and a finished mission, rebuilt from the start its file carries, through the mission's own boot.
      {
        name: 'replay',
        pattern: '/replay',
        focus: false,
        mount: async (host) => {
          const [{ showReplayViewer }, { heldReplay, dropHeldReplay }, { REPLAY_MAX_BYTES }] = await Promise.all([importWithRetry(() => import('./ui/replay-viewer')), importWithRetry(() => import('./net/replay-store')), importWithRetry(() => import('./net/replay-file'))]);
          // Never rejects (`fetchLocaleJson`): a missing file is English.
          const missionOverlay = await loadMissionOverlay(currentLocale(), BASE);
          const leave = showReplayViewer(host, {
            build: `${__APP_BUILD__}+${__APP_COMMIT__}`,
            held: heldReplay,
            boot: (stageEl, signal, spectate, map) =>
              bootBattlefield(stageEl, {
                missionId: null,
                sandboxMap: map,
                query: new URLSearchParams(),
                signal,
                navigate: (href, opts) => void router.navigate(href, opts),
                settings: settingsDeps,
                restart: () => {},
                spectate,
              }),
            // GH-2104: a finished mission. The battlefield is the mission's own boot (its `missionId`), built from the file's start.
            bootMission: (stageEl, signal, run) =>
              bootBattlefield(stageEl, {
                missionId: run.missionId,
                sandboxMap: null,
                query: new URLSearchParams(),
                signal,
                navigate: (href, opts) => void router.navigate(href, opts),
                settings: settingsDeps,
                restart: () => {},
                replay: run,
              }),
            // GH-2104: the name in the player's language: the translator's overlay (`data/locales/<lang>/missions.json`, read once when the
            // screen opens) over the manifest's English source, as the mission's own boot layers it (`applyMissionLocale`).
            missionName: (id) => (Object.hasOwn(missionManifest, id) ? missionOverlay?.[id]?.name ?? (missionManifest as Record<string, MissionSummary | undefined>)[id]?.name ?? null : null),
            back: () => void router.navigate(routes.menu()),
            pickFile: () => pickJsonFile('.jsonl,.json', REPLAY_MAX_BYTES),
            save: (name, text) => downloadFile(name, text, 'application/x-ndjson'),
          });
          // Leaving lets go of the held match: it is one slot of memory, and the end panel that offered it is gone.
          return () => { try { leave(); } finally { dropHeldReplay(); } };
        },
      },
      { name: 'versus', pattern: '/versus', mount: (host) => importWithRetry(() => import('./ui/versus')).then(({ showVersus }) => showVersus(host, versusDeps)) },
      // GH-2058: the offline skirmish against the computer, from the menu. Arms the lobby's own computer match (`versusDeps.playComputer`).
      {
        name: 'skirmish',
        pattern: '/skirmish',
        mount: (host, req) => {
          const { playComputer, discardComputer } = versusDeps;
          // A build with no offline computer match has no skirmish: the path is a redirect to the menu, not a dead screen.
          if (playComputer === undefined || discardComputer === undefined) {
            void router.navigate(routes.menu());
            return () => undefined;
          }
          // GH-2749: each card paints its map's ground, and no map JSON is on the entry chunk, so the listed maps load first, as
          // Free Play's do. A map that will not load costs its picture, never the screen.
          const previews = importWithRetry(() => loadMaps(versusDeps.maps.map((m) => m.id))).catch((err: unknown) => {
            console.error('skirmish: the map pictures did not load', err);
            return {};
          });
          return Promise.all([importWithRetry(() => import('./ui/skirmish')), previews]).then(([{ showSkirmish, skirmishPick }, loaded]) =>
            req.signal.aborted ? () => undefined : showSkirmish(host, {
              maps: versusDeps.maps,
              previews: loaded,
              // GH-2250: `routes.skirmish({ map, side })` preselects (Find an opponent's "Play the computer").
              pick: skirmishPick(req.query, versusDeps.maps),
              playComputer,
              discardComputer,
              ownedUnits: versusDeps.ownedUnits,
              callsign: () => versusDeps.callsign.get(),
              navigate: (href) => void router.navigate(href),
              back: routes.menu(),
            }),
          );
        },
      },
      // GH-2250: Find an opponent (`/versus/public`) and a room's lobby (`/versus/:code`), in that order (`shell/versus-routes.ts`).
      ...versusRoutes({
        accountsOn,
        queueOpen: () => accountClient().then((c) => c.queue(), () => false),
        navigate: (href, opts) => void router.navigate(href, opts),
        loadVersus: () => importWithRetry(() => import('./ui/versus')),
        loadVersusPublic: () => importWithRetry(() => import('./ui/versus-public')),
        versusDeps,
        publicDeps: () => ({
          // A device with no binding is a guest: no `GET me` (a cookie-less call answers 401, a console line), as the menu does.
          member: async () => {
            if (readBinding(safeStorage()) === null) return null;
            const me = await (await accountClient()).me();
            return me.kind === 'signedIn' ? { displayName: me.displayName, publicId: me.publicId, showRecord: me.showRecord } : null;
          },
          openSocket: (url) => new WebSocket(url),
          origin: location.origin,
          // The build string every room compares (R8), so the queue pools like with like.
          build: `${__APP_BUILD__}+${__APP_COMMIT__}`,
          maps: versusDeps.maps,
          storage: () => window.localStorage,
          navigate: (href, opts) => void router.navigate(href, opts),
          reload: () => window.location.reload(),
          foundSound: () => void battleAudio().playCue(ALERT_CUE.important),
          plateUrl: versusDeps.plateUrl,
          saveData: prefersSaveData,
        }),
      }),
      // Reserved for Phase 1's briefing screen. Until that exists the path is
      // a redirect rather than a 404, so a link written against it today lands
      // the player in the mission rather than on an error card.
      {
        name: 'briefing',
        pattern: '/briefing/:id',
        mount: (_host, req) => {
          void router.navigate(routes.mission(req.params.id), { replace: true });
          return () => {};
        },
      },
    ], (href) => void router.navigate(href, { replace: true }), demoCut(),
    // GH-2047: only the browser demo says why. The desktop demo (baked, GH-1418) keeps its silent leave.
    webDemoActive()
      ? (host, req, to) => {
          const mission = req.name === 'mission' || req.name === 'briefing';
          const id = req.params.id ?? '';
          return importWithRetry(() => import('./ui/demo-gate')).then(({ showDemoGate }) =>
            showDemoGate(host, {
              kind: mission ? 'mission' : 'free-play',
              missionName: (missionManifest as Record<string, MissionSummary | undefined>)[id]?.name ?? id,
              back: mission ? to : routes.campaign(),
            }),
          );
        }
      : undefined),
    notFound: (host, req) => {
      bootError(host, t('boot.notFound.title'), t('boot.notFound.body', { path: req.path }), t('boot.notFound.next'), routes.menu());
      return () => host.replaceChildren();
    },
    // A route chunk that failed twice (`shell/chunk.ts`): the card, with a reload, in the route's place -- never a blank stage.
    chunkFailed: chunkFailedCard(routes.menu()),
  });
  // Same-origin anchors become navigations, for the whole life of the
  // document -- there is no point at which this page stops wanting them, so
  // its disposer is dropped rather than stored.
  interceptLinks(document, router);
  // KS-07: Escape presses the screen's own back control on the shell screens
  // (`shell/escape-back.ts`), never on the menu or a battlefield and never
  // while a dialog owns the key. App-wide, so its disposer is dropped too.
  installEscapeBack({ route: () => router.current()?.name ?? null, stage, dialogOpen: () => isDialogOpen() });
  // The small-screen notice (K-17): app-wide like the line above, so its
  // disposer is dropped for the same reason -- but it has one, and a test
  // proves it removes everything the notice adds.
  watchSmallScreen({ navigate: (href) => void router.navigate(href), menuHref: routes.menu() });
  // The no-graphics-acceleration notice: asked once, at boot, and only on a
  // production build on a real host (or `?gpunotice`), so CI and every test
  // harness -- all SwiftShader -- never see it or even read the renderer. After
  // the phone notice on purpose: it never opens over another dialog.
  watchNoGpu({
    env: { prod: import.meta.env.PROD, hostname: location.hostname, protocol: location.protocol, query: new URLSearchParams(location.search) },
    renderer: gpuName,
  });
  // The slow-frames suggestion (GH-1413): after the notice above on purpose (it never probes a software renderer, which that
  // notice owns). Gated like it; it measures the first seconds of frames on a shell screen and, if they run slow, ASKS once
  // whether to switch to Low. On a software renderer the same chunk shows the one-line Low suggestion instead (`software-hint.ts`,
  // answered once, remembered in `settings.hints.software`). `settingsDeps.set` is the only write, and only their buttons call
  // it; the preset applies at the next mission's boot.
  // The gate is read HERE and the card's code (quality-hint, frame-probe) loaded only past it (`qualityHintAllowed`'s own test),
  // so a harness origin (CI, `pnpm dev`, every test) never carries the module on the board's heap (board budget, GH-1413).
  // GH-1418: `playerHost`, the helpers' half of "a real host" (the desktop build counts; telemetry, accounts and feedback keep their own gates).
  const qualityEnv = { prod: import.meta.env.PROD, hostname: location.hostname, protocol: location.protocol, query: new URLSearchParams(location.search) };
  if (playerHost(qualityEnv) || qualityEnv.query.has('qualityhint')) {
    void import('./ui/quality-hint').then(({ watchQualityHint }) => {
      watchQualityHint({
        env: qualityEnv,
        renderer: gpuName,
        settings: settingsDeps,
        inShell: () => ['menu', 'campaign', 'brigade', 'free-play'].includes(router.current()?.name ?? ''),
        // Null until the route's mount resolves (a deep link, or the leave animation of a click): wait, do not void (GH-1413).
        routePending: () => router.current() === null,
        frames: {
          raf: (cb) => requestAnimationFrame(cb),
          cancel: (id) => cancelAnimationFrame(id),
          now: () => performance.now(),
          visible: () => document.visibilityState === 'visible',
        },
        store: settingsStore,
      });
    }).catch((err: unknown) => console.error('[quality-hint] the card failed to load', err));
  }
  // `fresh` has done its work above and is not a route parameter, so it comes
  // off the URL -- except on the way into a mission off a player's host
  // (`freshStays`), where it still means "run this one against an empty ledger"
  // and `bootBattlefield` reads it back off `req.query`, exactly as the
  // pre-router code read it off the query string.
  // `landingPath` (computed above, pre-router) is what a legacy `?sandbox=`/
  // `?mission=` query rewrites to -- `location.pathname` here would still be
  // the raw pre-rewrite path and misclassify those links as `menu`.
  const telemetryScreen = screenFor(landingPath, '/', 'beit_sahwan_0_tutorial');
  // `renderer` is always 'three' since WP-A3.3: the field stays so old D1
  // rows and `packages/worker/QUERIES.sql` group the same way.
  initTelemetry({
    dev: telemetryScreen === 'sandbox',
    // GH-1410: what the field-signal events say about the machine. A mission always draws through the legacy WebGL2 renderer (`&gpu=` is
    // sandbox-only until the cutover, `gpu-flag.ts`), so the backend is 'webgpu' only on a sandbox page that asked for it.
    gear: () => ({
      preset: settingsDeps.get().video.quality,
      backend: telemetryScreen === 'sandbox' && new URLSearchParams(location.search).get('gpu') === 'webgpu' ? 'webgpu' : 'webgl2',
      gpu: gpuName(), // RAW here; the telemetry façade reduces it to a family before any event is built (`createTelemetry`'s `gear`)
    }),
  }).sessionStart(telemetryScreen, 'three');
  // GH-1410: time to the first drawn frame, from navigation start (`performance.now()` counts from it). Two frames, because the first
  // callback runs BEFORE the first paint it requests.
  // A boot that waited on the new-campaign question sends none: the wait is the player's, not the load's.
  if (!fresh.asked) requestAnimationFrame(() => requestAnimationFrame(() => telemetry().boot(performance.now())));
  // GH-464 (spec §12.2): ask the server's switch once a boot, so the lead can
  // close feedback without an app deploy. Cached for the session; every entry
  // point checks `isClosed()` when it is built, and the menu takes its button
  // down if the answer lands after it mounted. Never asked where nothing can
  // be sent (dev, tests, CI, a local host).
  const bootFeedback = browserFeedbackSession();
  if (bootFeedback.shown) void bootFeedback.open();
  await router.start({ drop: freshStays(landingIsMission, freshHost) ? [] : ['fresh'] });
}

/** What `bootBattlefield` needs off the URL, already resolved by the router:
 *  a mission id or a sandbox map (never both), the residual query, the signal
 *  that goes off when a later navigation wins the race, and the one way out. */
export interface BattlefieldRequest {
  missionId: string | null;
  sandboxMap: string | null;
  query: URLSearchParams;
  signal: AbortSignal;
  /** Leave the battlefield. A ROUTER navigation, not `window.location.assign`:
   *  the exits below go through this so the shell keeps one JS realm across a
   *  mission boundary, which is the whole point of the disposer beneath it.
   *  Passed in rather than closed over so `bootBattlefield` stays a function of
   *  its request and the router stays `main()`'s business. */
  navigate: (href: string, opts?: { replace?: boolean; force?: boolean }) => void;
  /** The shell's one settings store -- read live (`req.settings.get()`) rather
   *  than snapshotted, since a pause-menu change (Task 6) must reach the
   *  camera pan speed and the mixer without a re-boot. */
  settings: SettingsDeps;
  /** Re-mount this same battlefield from scratch -- the pause menu's Restart
   *  (Task 6), confirmed by the caller first. A forced, replacing navigation
   *  to this route's own href rather than a bespoke re-init: the router's
   *  existing mount/dispose sequencing is what tears the old sim/renderer down
   *  and boots a fresh one, so there is no second teardown path to keep in
   *  step with the real one.
   *
   *  GH-1395 slice 2: `next.amendments` is the amendment set the restarted run is played with (the deploy panel's new
   *  choice, or the pause menu's Restart carrying the run's own). Only the mission route reads it; a restart with none
   *  is the plain mission. */
  restart(next?: { amendments?: readonly string[] }): void;
  /** GH-954 W1: this battlefield WATCHES a bot-vs-bot arena game instead of playing one (the DEV-only
   *  `/arena/watch` route builds it; no other screen does). The room is joined with a spectator ticket through
   *  `connect`, and the battlefield then has no command path at all: no order, pause, surrender, chat, advisor
   *  or dock reaches the sim or the room, and the HUD is trimmed to `SPECTATOR_SHOWN`. `hooks` is how the watch
   *  screen learns the handle it may look through and how the game ended; `capTicks` is the arena's cap, at
   *  which the page stops stepping as the arena's own players do. */
  spectate?: {
    connect(signal: AbortSignal): Promise<Connected>;
    hooks: SpectateHooks;
    capTicks: number;
  };
  /** GH-1395: the amendments to the orders this run is ASKED to be played under, carried from the last restart (the
   *  deploy panel's choice, or Restart). Never read raw: `amendmentsForRun` filters it to what the mission offers and the
   *  panel's gates allow (a pilot mission, not the tutorial, not on Easier, open at boot), and a resumed run plays the
   *  save's ids instead. Not a URL key: a link or a reload starts the plain mission. */
  amendments?: readonly string[];
  /**
   * GH-2104: this battlefield REPLAYS a finished single-player mission (the `/replay` route builds it; no other screen does). It is the
   * mission's own boot, through the same code, with three differences. Every input that is not a command (the ledger, the kit, the
   * bought units, the deploy pick, the amendments, the sim's seed) comes from `replay.inputs` and not from this machine's stores, URL or
   * settings. The frames come from `replay.transport`, whose commands are the recorded ones, and the battlefield has no command path
   * (`replay.sink`, the spectator's HUD). And nothing the mission does to the player's world happens: no ledger, account, coin, save,
   * telemetry or after-action write, no tutorial, no dock, no recording of itself. `missionId` is the recorded mission's.
   */
  replay?: MissionReplayRun;
}

/**
 * The mission and the sandbox: map, sim, renderer, HUD, and the real-time
 * loop. Everything below this line was the tail of `main()` before the router;
 * the boundary is what lets the shell mount a battlefield as one screen among
 * several rather than as the end of boot.
 *
 * The returned disposer really tears the battlefield down: the frame loop, the
 * renderer's GPU context, every window listener and timer below, and the HUD,
 * minimap, overlay, marquee, tutorial panel, end screen and debrief that mount
 * on `document.body` rather than on the stage the router clears. Exits are
 * router navigations now, so leaving a mission and entering another one is one
 * JS realm and no page load -- which `pnpm ui:routes` is the standing proof of.
 *
 * Three rules for anything added in here. Register its teardown with
 * `onDispose(...)` at the point it is CREATED, not in a list at the bottom that
 * drifts. Make the teardown idempotent and self-scoped -- a superseded mount's
 * disposer can run after the next battlefield has started booting, so a
 * teardown that reaches for something by name rather than by identity can take
 * the wrong one down (see the `__lions` registration).
 *
 * And **anything that can still COMPLETE after the teardown must consult
 * `disposed` before it touches `renderer`, `sim` or the DOM.** Cancelling the
 * frame loop stops the work this function drives; it does nothing about work
 * already in flight. The deferred art block below is the live case -- wreck
 * sprites, deferred buildables and building-wreck meshes are started two frames
 * after deploy and land whole seconds later, by which time the player may have
 * left and the renderer may be gone. A fetch has no signal to cancel it here,
 * so the guard is at the points where a resolution would reach back in.
 */
async function bootBattlefield(stage: HTMLElement, req: BattlefieldRequest): Promise<Disposer> {
  const params = req.query;
  /** N0: `?net=new|<code>` runs this sandbox in a two-seat lockstep room. A
   *  room runs the sandbox only, and no sandbox flag reaches its sim: two
   *  machines must boot the same world, so a flag one player typed would
   *  desync them at tick 0. Decided here, before the kit below reads `&kit`. */
  const spectate = req.spectate;
  const spectating = spectate !== undefined;
  /** GH-2104: this boot REPLAYS a finished mission (`BattlefieldRequest.replay`). Everything below that reads a store, the URL or a setting for
   *  something the sim is built from reads `replay.inputs` instead, and everything the mission does to the player's world is left out. */
  const replay = req.replay;
  const replaying = replay !== undefined;
  if (replaying && (req.missionId === null || spectating)) throw new Error('a replay is of a mission, and of no room');
  /** Nothing this screen does is an order: a spectated match and a replayed mission alike. */
  const watching = spectating || replaying;
  const inRoom = params.get('net') !== null || spectating;
  if (inRoom && req.missionId !== null) throw new Error('a room runs Free Play only -- open /free-play/<map>?net=new');
  // Lead ruling 16 Nov 2026: a room's code (transport, snapshot, chat, advisor, scoreboard, end screen) is a chunk of its own, fetched here
  // and only here. Nothing is mounted yet, so a chunk that will not load throws a `ChunkLoadError` to the router's error card; a screen
  // already left (`req.signal`) boots nothing. A campaign or free-play boot (`inRoom` false) never touches it.
  const vk: typeof VersusKit | null = inRoom ? await versusKit() : null;
  if (req.signal.aborted) return () => undefined;
  /** The kit, at a site only a room reaches (each is guarded by `room`, `netConfig`, `versusRoom`, `netChat`... which are null outside one). */
  const rk = (): typeof VersusKit => {
    if (vk === null) throw new Error('the versus kit is loaded for a room only');
    return vk;
  };
  /** GH-1381: the side this Free play commands (`&side=`): the KDF, the default, everywhere else. The player is seat 0 and
   *  side 0 on either side; only which force stands where changes (`sandbox-sarim.ts`). The extras follow the side
   *  (`sideFlags`) and the room (`roomFlags`), in `bootFlags`, which prints what each dropped. */
  const { side: playSide, layout: startLayout, capacity: simCapacity, breach: breachOffered, flags } = bootFlags(params, { missionId: req.missionId, inRoom }, (line) => console.warn(line));
  // Nothing is mounted yet, so a chunk that will not load throws a `ChunkLoadError` to the router's error card, as the versus kit's does.
  const sarim: typeof SandboxSarim | null = playSide === 'sarim' ? await sandboxSarim() : null;
  if (req.signal.aborted) return () => undefined;
  const audio = battleAudio();
  // GH-1393: a mission being RESUMED from a save. Everything the save needs is read and checked HERE, before anything is built: a save that
  // will not load, is another mission's, or was started from a campaign that has since moved sends the player back to the board (which says
  // why) without a renderer, a sim or a screen having been made. The world is then built exactly as for a new mission, from the live stores,
  // which `loadResume` has just proved are the ones the mission was started from; only the deploy pick, the restore and the shell differ.
  let resumed: ResumeLoaded | null = null;
  let resumeKit: typeof SaveKit | null = null;
  if (params.has('resume') && req.missionId !== null && !inRoom && !replaying) {
    const a = accountState();
    // A chunk that will not load is a save that will not start: the board says so (the save stays).
    const loadedKit = await saveKit().catch(() => null);
    if (req.signal.aborted) return () => undefined;
    if (loadedKit === null) {
      req.navigate(routes.campaign(), { replace: true });
      return () => undefined;
    }
    resumeKit = loadedKit;
    const got = await loadedKit.loadResume({
      missionId: req.missionId,
      store: loadedKit.openSuspendStore(() => window.localStorage),
      seed: SIM_SEED,
      live: { ledger: ledgerStore.readLedger(), unlocks: a.boughtUnits, tiers: a.ownedTiers, picks: a.ownedPicks },
    });
    if (req.signal.aborted) return () => undefined;
    if (!got.ok) {
      req.navigate(routes.campaign(), { replace: true });
      return () => undefined;
    }
    resumed = got.loaded;
  }
  // GH-2104: a replay is built from the kit and the units the RECORDED run walked in with, never this machine's account.
  const { boughtUnits, ownedTiers, ownedPicks } =
    replay !== undefined ? { boughtUnits: new Set(replay.inputs.boughtUnits), ownedTiers: replay.inputs.ownedTiers, ownedPicks: replay.inputs.ownedPicks } : accountState();
  /** The bought kit, read ONCE from the account through `accountState()`
   *  (WP-S3g §3.4): tiers are type-wide and fixed for the mission (brigade
   *  D3). `upgradePrepass` is one loop that yields both the unit types
   *  registered with the sim below and the HUD card's kit per type, from the
   *  same per-type read, so the card shows the kit this mission actually
   *  runs with -- never the account as it stands later, which a garage visit
   *  can change. */
  const roster = Object.values(units);
  /** `&kit` (sandbox only, WP-S3g plan 2) swaps the account's tiers for the
   *  fixed ladder BEFORE the one prepass, so the swap reaches the sim, the HUD
   *  card and the unit icons together; a mission never takes it (`bootTiers`).
   *  A room never reads this machine's account here -- each machine's own
   *  brigade account would give the two sims different unit stats, and they
   *  would part at the first shot -- so a room's boot prepass is the base
   *  ladder. A SANDBOX room plays on it. A VERSUS room does not: its world
   *  registers each side's kit from the shared config (`buildMatchWorld`),
   *  and its screen's kit tables come from that world through `screenKit`,
   *  never from this prepass. */
  // GH-1381: the account's kit is the KDF the player commands. In a Sarim Free play the KDF is the opposition, and it
  // fields the base ladder, as a matched versus room's does, never the player's own bought tiers.
  const bootKit = inRoom || playSide === 'sarim' ? {} : bootTiers(ownedTiers, { mission: req.missionId !== null, kitFlag: flags.kit }, roster);
  /** GH-1384: the branch owned per branched track, read with the tiers and swapped with them under
   *  `&kit` (`bootPicks`), and dropped wherever the tiers are. Named `branchPicks`, never `picks`: the deploy selection
   *  below is `picks`. */
  const branchPicks = inRoom || playSide === 'sarim' ? {} : bootPicks(ownedPicks, { mission: req.missionId !== null, kitFlag: flags.kit }, roster);
  const prepass = upgradePrepass(roster, bootKit, branchPicks);
  /** The end screen and the debrief mount on `document.body`, not on the
   *  stage, so the router cannot clear them: whoever tears a battlefield down
   *  has to. Collected here and drained by `teardown` below. */
  const screenDisposers: Disposer[] = [];

  /** Every teardown this boot has registered, in creation order. Drained in
   *  REVERSE by `teardown()`, so a thing is released before whatever it was
   *  built on top of. */
  const cleanup: Disposer[] = [];
  const onDispose = (f: Disposer): void => {
    cleanup.push(f);
  };
  /**
   * Set by `teardown()` before it runs anything, and read by every callback
   * that can outlive this battlefield -- see the third rule above.
   *
   * It is set FIRST, not last, and that ordering is the whole point: a
   * disposer partway down the list can itself settle a promise (the loading
   * screen's rejection is one), so a flag set at the end would be false for
   * exactly the callbacks the teardown is causing to run.
   */
  let disposed = false;
  /**
   * Run every registered teardown, once.
   *
   * `splice(0)` empties the list as it takes it, so a second call -- and both
   * happen, since an aborted boot tears down here and the router may still
   * call the disposer it eventually gets back -- finds nothing to do. Each
   * teardown is isolated: one that throws must not strand the rest, and a
   * half-torn-down battlefield is what leaks a WebGL context.
   */
  const teardown = (): void => {
    disposed = true;
    for (const f of cleanup.splice(0).reverse()) {
      try {
        f();
      } catch (err) {
        console.error('battlefield teardown:', err);
      }
    }
  };
  /** Bail out of a boot that has been superseded. The `AbortError` shape is
   *  what `Router.mountLocation` swallows for a stale mount; anything else
   *  would print a boot failure for a mission the player deliberately left. */
  const abandon = (why: string): never => {
    teardown();
    throw new DOMException(why, 'AbortError');
  };
  onDispose(() => {
    for (const d of screenDisposers.splice(0)) d();
  });
  /**
   * `window.addEventListener`, with the removal registered in the same
   * statement.
   *
   * Every listener this function puts on `window` outlives the battlefield
   * unless something takes it off -- `window` is not the stage, and the router
   * cannot clear it. Writing the add and the remove apart is how one of them
   * goes missing, so they are one call here and the listener's own identity is
   * captured rather than re-derived from a name.
   *
   * Listeners on `canvas` are deliberately NOT routed through this: the canvas
   * is the renderer's, it is a child of the stage the router replaces, and it
   * is unreachable and collectable the moment `renderer.dispose()` and that
   * replacement have run.
   */
  const onWindow = <K extends keyof WindowEventMap>(
    type: K,
    fn: (ev: WindowEventMap[K]) => void,
    opts?: AddEventListenerOptions
  ): void => {
    window.addEventListener(type, fn, opts);
    onDispose(() => window.removeEventListener(type, fn, opts));
  };
  /** The same shape for `req.signal`. Used for the one teardown that has to
   *  happen BEFORE this function returns its disposer -- see the loading
   *  screen below, which is the only thing that can park the boot
   *  indefinitely. `once` so it is a single shot; also removed by the ordinary
   *  teardown, so a mission played to its end leaves nothing on the signal.
   *
   *  An ALREADY-aborted signal never fires `abort` again, so it is answered
   *  inline instead. Reachable: several awaits sit between this function's
   *  first line and the registration below, and a navigation during any of
   *  them aborts the signal before this listener exists. */
  const onAbort = (signal: AbortSignal, fn: () => void): void => {
    if (signal.aborted) {
      fn();
      return;
    }
    signal.addEventListener('abort', fn, { once: true });
    onDispose(() => signal.removeEventListener('abort', fn));
  };

  const missionId = req.missionId;
  let mission: MissionJson | undefined;
  if (missionId !== null) {
    // Own keys only (review 559 F5): `?mission=constructor` must be an unknown id,
    // not `Object`'s inherited member.
    const summary = Object.hasOwn(missionManifest, missionId)
      ? (missionManifest as Record<string, MissionSummary | undefined>)[missionId]
      : undefined;
    if (!summary) {
      bootError(stage, t('boot.unknownMission.title'), t('boot.unknownMission.body'), t('boot.unknownMission.next'));
      // `teardown`, not a fresh no-op: nothing has been registered yet, so it
      // does nothing today -- but an early return that opts OUT of the teardown
      // is how the next registration added above this line goes unreleased.
      return teardown;
    }
    // B6-6: the mission's JSON loads by id, and its map's beside it (a warm-up: the boot's own `loadMap` below resolves
    // to the same module). A chunk that fails twice is the download card (`guardBoot`, `bootFailureKind`) with its
    // reload, never a blank stage; a navigation while it loaded leaves through the teardown, as the posture's does.
    void loadMap(summary.map.file).catch(() => undefined);
    const loaded = await importWithRetry(() => loadMission<MissionJson>(missionId)).catch((err: unknown) => (err instanceof ChunkLoadError ? err : new ChunkLoadError(err)));
    if (req.signal.aborted) return teardown;
    if (loaded instanceof ChunkLoadError) {
      teardown();
      throw loaded;
    }
    const rawMission: MissionJson = loaded;
    // The mission-text locale overlay (`data/locales/<lang>/missions.json`,
    // `data/locales/README.md`): `name`/`briefing`/objective `text`/trigger
    // `label` in the current UI language, layered over the `en` source this
    // mission's own JSON carries. `currentLocale()` -- not the `pseudo`
    // wrapper `main()`'s own boot swaps in for chrome text -- because mission
    // text is DATA (CLAUDE.md: "Data text stays data") and never goes through
    // the pseudo-locale transform; under `?pseudo=1` this reads `'pseudo'`,
    // finds no `data/locales/pseudo/` directory, and `loadMissionOverlay`
    // falls back to `null` exactly as it does for `en` or a real 404.
    mission = applyMissionLocale(rawMission, await loadMissionOverlay(currentLocale(), BASE));
  }
  // GH-2104: a replay plays the ledger the recorded run was sent in with (it holds the posture and the roster pool), not the campaign as it stands.
  const ledger: CampaignLedger = replay !== undefined ? replay.inputs.ledger : params.get('fresh') !== null ? {} : ledgerStore.readLedger();
  // GH-1394: the campaign difficulty posture, read from the campaign LEDGER only (never a URL flag, so no dev flag
  // changes a score), applied once to the mission JSON here so every reader below -- briefing, objectives, the
  // runtime, the debrief, a mid-mission save -- sees the mission the run is played on. Standard, and the tutorial
  // under any posture, is the mission itself (`campaignMission` returns it by reference).
  // Loaded lazily, as the save kit is: the posture code is the campaign's alone, and the entry chunk and its static
  // imports sit under a byte ceiling (`pnpm --filter @lions/tools webgpu:bundle`), which an eager import crossed by 2.4 KB.
  // A chunk that will not load must not boot the run at another posture: the board, as for a save that will not start.
  const posture = await importWithRetry(() => import('./posture')).catch(() => null);
  if (req.signal.aborted) return teardown;
  if (posture === null) {
    req.navigate(routes.campaign(), { replace: true });
    return teardown;
  }
  // GH-1395 slice 2: the amendments this run is played with, judged on the AUTHORED mission and the ledger at boot,
  // before the posture is applied (`amendmentsForRun`): a resumed run plays its save's ids (D10), a new run the set its last
  // restart carried, filtered to what the panel may offer (a pilot mission, not the tutorial, not on Easier, open at boot).
  // `amendmentOffer` is the panel's gate: null, no panel. A save whose ids this mission no longer offers is not loaded.
  const amendmentRun =
    mission === undefined || inRoom
      ? { ids: [] as string[], offer: null }
      : posture.amendmentsForRun({ mission, ledger, requested: req.amendments, saved: replay !== undefined ? replay.inputs.amendments : resumed === null ? null : (resumed.inputs.amendments ?? []) });
  // GH-2104: a replay was recorded with these amendments, and this build no longer offers one of them. That is the replay's refusal to
  // boot, which the viewer words (`replay.err.boot`): a player watching must not be sent to a campaign board they did not ask for.
  if ('refused' in amendmentRun && replay !== undefined) {
    teardown();
    throw new Error('replay: an amendment the recording was made with is not one this build offers');
  }
  if ('refused' in amendmentRun) {
    resumeKit?.noteResumeProblem('failed');
    req.navigate(routes.campaign(), { replace: true });
    return teardown;
  }
  /** The run's amendment ids: the start input the save, the replay and Restart carry, and the victory judges. */
  const runAmendments: readonly string[] = amendmentRun.ids;
  if (mission !== undefined) mission = posture.campaignMission(mission, ledger, t);
  // GH-1395: the amendments go on AFTER the posture (`./posture` re-exports `./challenge`, so it is one lazy chunk and
  // nothing campaign-only reaches the entry); with none on, this line does nothing.
  if (mission !== undefined && runAmendments.length > 0) mission = posture.amended(mission, runAmendments);

  // The chain of command (GDD §11): resolved once, here, off the mission id
  // alone -- world.json and commander.json are both static data, so rank and
  // plate need neither the mission JSON nor the ledger. A sandbox (`missionId`
  // null) resolves through the same "unknown mission id" path an unrecognised
  // one would (`commanderForMission`'s own doc comment) and is harmless: the
  // commander bar stays hidden without a briefing regardless of what rank it
  // would have shown (`ui/hud.ts`'s `brief`).
  //
  // The enemy's face (storyline.md G18) is the one piece of this that DOES
  // need the mission JSON: `town` is schema-required (`mission.schema.json`)
  // but, like `phase`, not modelled on `@lions/sim`'s `MissionJson` -- nothing
  // in the sim reads either field -- so it is read off the raw JSON here
  // rather than widening that type for a lookup only `app` makes.
  const commanderData = localizedCommander(parseCommander(commander));
  const worldData = parseWorld(world);
  const missionTown = (mission as { town?: string } | undefined)?.town;
  const enemyRegion = regionForTown(worldData, missionTown);
  // `commanderForMission` never sets `portrait` -- it has no asset resolver
  // to call (`portrait-catalogue.ts`'s own doc comment). The resolved URL is
  // layered on here, once, for every voice the bar can show a face for.
  const hudCommander: HudCommanderInfo = {
    shai: {
      ...commanderForMission(commanderData, worldData, missionId ?? ''),
      portrait: commanderPortraitUrl(commanderData.people.shai.portrait),
    },
    idit: {
      name: commanderData.people.idit.name,
      plate: commanderData.people.idit.plate,
      portrait: commanderPortraitUrl(commanderData.people.idit.portrait),
    },
    ...(commanderData.people.gal
      ? {
          gal: {
            name: commanderData.people.gal.name,
            plate: commanderData.people.gal.plate,
            portrait: commanderPortraitUrl(commanderData.people.gal.portrait),
          },
        }
      : {}),
    enemy: {
      portrait: commanderPortraitUrl(villainPortrait(commanderData, enemyRegion?.id)),
    },
  };

  // --- world ---------------------------------------------------------------
  // `?sandbox=<map id>` walks any shipped map. Bare `?sandbox` keeps loading
  // beit_sahwan_outskirts, so the M0 sandbox is unchanged.
  //
  // This exists because verifying anything visual on a new map used to mean
  // authoring a throwaway mission and deleting it afterwards — Tel Marum's
  // terrain was walked exactly that way. An unknown id falls back rather than
  // failing, and names what it did: a typo in a dev URL should not look like
  // a broken build.
  const sandboxMap = req.sandboxMap;
  if (sandboxMap && !isMapId(sandboxMap)) {
    console.warn(
      `unknown sandbox map "${sandboxMap}" — available: ${Object.keys(mapManifest).join(', ')}`
    );
  }
  // Opt-in extras, so the default sandbox stays exactly what it has always
  // been and a check for one subsystem is not buried under three others.
  // Parsed from SANDBOX_FLAGS rather than named here, so the banner below
  // cannot document a different set than this line reads.
  const wantRoe = flags.roe;
  const wantTunnel = flags.tunnel;
  const wantSur = flags.sur;
  const wantCiv = flags.civ;
  const wantDitch = flags.ditch;
  const wantWorks = flags.works;
  // GH-1438 E2: one gate of each orientation, sandbox only (a mission has its own structures; a room drops the flag).
  const wantGate = flags.gate && !mission;
  // The ground-mark showcase (Task 15, `three/decal-showcase.ts`): a fixed,
  // dated set of craters, scorch, oil, rubble, tread and tyre stamped near
  // the friendly anchor. Sandbox-only and three-only, like every flag beside
  // it -- a real mission's ground must remember only its own battle.
  const wantDecals = flags.decals;
  const wantRubble = flags.rubble;
  // GH-1223 slice 1: the ragdoll showcase, and the ragdoll cap raised for a look (every preset ships 0). Sandbox-only:
  // a dev flag must never change how a mission looks or runs.
  const wantRagdoll = flags.ragdoll;
  // A misspelled flag (`&tunel`) otherwise does nothing at all, silently,
  // which reads as a broken feature rather than as a typo.
  // Level load time step 5. Fire-and-forget and deliberately NOT awaited: the
  // worker is a cache for the NEXT load, so making this boot wait on it would
  // trade the thing it is meant to buy. It never rejects (see its own doc
  // comment) -- a browser that refuses registration keeps the game exactly as
  // it is today.
  void registerServiceWorker(BASE, window.location.search);
  const strays = unknownParams(params);
  if (strays.length > 0) {
    console.warn(
      `[lions] ignoring unknown URL parameter(s): ${strays.join(', ')} — ` +
        `see __lions.help() for what this build reads`
    );
  }
  const mapId = mission?.map.file ?? (sandboxMap && isMapId(sandboxMap) ? sandboxMap : 'beit_sahwan_outskirts');
  // B6-6: the map's JSON, by id, before the transport is resolved (so a room's hooks below are set with no await after
  // them). The same fallback as the eager lookup had: an id no map has walks the default ground. A chunk that fails
  // twice is the download card, as for the mission above.
  const mapLoaded = await importWithRetry(() => loadMap(isMapId(mapId) ? mapId : 'beit_sahwan_outskirts')).catch((err: unknown) => (err instanceof ChunkLoadError ? err : new ChunkLoadError(err)));
  if (req.signal.aborted) return teardown;
  if (mapLoaded instanceof ChunkLoadError) {
    teardown();
    throw mapLoaded;
  }
  // The transport, resolved before the sim exists (spec §3.3): a
  // `LocalTransport` in single-player, else a room, which resolves at its
  // `start` with the seed and the map both machines run. The build string is
  // version AND commit (R8): two deploys of one patch share `__APP_BUILD__`,
  // and a room must refuse a pair whose code differs.
  let match: Connected;
  try {
    match = replay !== undefined ? { transport: replay.transport, seat: null, config: null } : spectate !== undefined ? await spectate.connect(req.signal) : vk === null ? { transport: new LocalTransport(), seat: null, config: null } : await vk.connectMatch(params, mapId, `${__APP_BUILD__}+${__APP_COMMIT__}`, {
      fetch: window.fetch.bind(window),
      origin: location.origin,
      openSocket: (url) => new WebSocket(url),
      replaceUrl: (code, seat) => {
        const u = new URL(location.href);
        u.searchParams.set('net', code);
        u.searchParams.set('seat', String(seat));
        history.replaceState(history.state, '', u);
      },
      note: (text) => console.info(`[net] ${text}`),
      // The property access itself throws when site data is blocked.
      store: ((): Storage | null => { try { return window.localStorage; } catch { return null; } })(),
      // Seat tickets are per TAB (R-B6): a reload rejoins this tab's own seat.
      session: safeStorageLike(() => window.sessionStorage),
      signal: req.signal,
    });
  } catch (err) {
    teardown();
    // review 559 F8: a `?net=<code>` link is not a join. Hand it to the room's own
    // Join confirmation (callsign, explicit click) instead of seating and
    // readying whoever followed it.
    if (vk !== null && err instanceof vk.JoinNeedsConfirmation) {
      req.navigate(routes.versusRoom(err.code), { replace: true });
      return teardown;
    }
    // GH-1388: an offline match lives in the realm that armed it; a reload or a stray link has none to open, so the lobby it came from.
    if (err instanceof OfflineMatchGone) {
      req.navigate(routes.versus(), { replace: true });
      return teardown;
    }
    throw err;
  }
  const transport = match.transport;
  onDispose(() => transport.close());
  const netSeat: Seat | null = match.seat;
  const netConfig = match.config;
  /** A seat's name: the lobby's label (a member's name and public id, GH-1075 A3), else the config's callsign. The
   *  config carries no label (§0.14); after a reload nothing was handed over and the callsign stands. */
  const seatName = (seat: number): string => rk().nameFrom(match.labels, seat, netConfig?.seats[seat]?.callsign ?? '');
  /** GH-1417 S2: the chat word filter, loaded on demand (`ui/chat-filter-gate.ts`, re-exported by the kit) for a room only. Asked for
   *  here, awaited before the room's chat, score and status line are mounted; until it is in, a typed name reads as the fallback name
   *  and a line is held. A config exists only from the kit's `connectMatch`, so `rk()` is loaded wherever this asks. */
  const chatFilterLoad: Promise<boolean> | null = netConfig !== null ? rk().loadChatFilter() : null;
  /** This battlefield's room, when it is one seat of a match (N1b task 8):
   *  where Escape's pause, the menu's Resume and Surrender go. Null in
   *  single-player, which keeps its local pause exactly as it was. */
  const room = netSeat !== null ? rk().reportingRoom(netSeat, transport) : null;
  /** This seat's pauses left, from the last `paused` the room sent (R-B17):
   *  a refused pause is silent, so this count is the only way to know there
   *  is none left. Hooked here, before the first await, so a rejoin into a
   *  pause in force (the room re-sends `paused` behind its `log`) is counted. */
  let roomPausesLeft = vk?.PAUSES_PER_SEAT ?? 0;
  if (room !== null && netSeat !== null) {
    room.setHooks({ onPaused: (_by, _ms, left) => { roomPausesLeft = left[netSeat]; } });
  }
  if (netConfig !== null && netConfig.map !== mapId) {
    teardown();
    throw new Error(`N0: room ${netConfig.code} plays "${netConfig.map}", but this URL asks for "${mapId}" -- open /free-play/${netConfig.map}?net=${netConfig.code}`);
  }
  // The sim side this screen commands (network design §5.1): the seat's own
  // side in a room, 0 everywhere else. Every "is this mine / theirs" below
  // asks `isOwnSide` / `isHostileSide` with it -- never a literal side.
  // Set on the shared mixer every boot, so a single-player mission after a
  // room hears its own side again.
  const me = viewerSideOf(netConfig, netSeat);
  /** A versus room: fog is private to this seat (network design §5.1). */
  const versusRoom = netConfig?.mode === 'versus';
  /** Each side's faction in a versus room (2026-10-14): KDF against KDF -- the
   *  mirror -- or KDF against Sarim, as the host picked. From the config both
   *  seats share, so both spawn the same world. */
  const versusFactions: [Faction, Faction] = vk !== null && versusRoom ? vk.factionsBySide(netConfig) : ['kdf', 'kdf'];
  /** A versus room's own ending (N1b task 10): a surrender or a leave, as a
   *  result for this seat. Hooked here, before the first await, so an ending
   *  that arrives while the battlefield boots is not lost. It is only
   *  RECORDED: the panel waits until the transport has drained the frames it
   *  already holds and the sim has still not decided the match (R-B11,
   *  `matchResult`). A `void` (desync) or `expired` ending is no result --
   *  the status line says so. */
  let roomEnding: MatchResult | null = null;
  if (room !== null && versusRoom && netConfig !== null) {
    room.setHooks({
      onEnded: (reason, seat, cause) => {
        console.info(`[net] match ended: ${reason}`);
        roomEnding = rk().roomEndingOutcome(reason, seat, me, (s) => netConfig.seats[s].side, cause);
      },
    });
  }
  audio.setViewer(me);
  /** The boot banner and the body of `__lions.help()` — one text, so what a
   *  sandbox prints on load and what the console answers can never disagree. */
  const helpText = (): string =>
    sandboxHelp({
      mapId,
      mapIds: Object.keys(mapManifest),
      side: playSide,
      on: Object.entries(flags)
        .filter(([, on]) => on)
        .map(([name]) => name),
    });
  // Printed only in the sandbox: a mission brings its own zones and tunnels,
  // and none of these flags apply to it.
  if (!mission) console.info(`[lions] ${helpText()}`);
  /** A versus room's whole world, built by the ONE function the AI harness
   *  also calls (`net/match-world.ts`): the sim, terrain, buildings, the map's
   *  tunnels, the unit types and both forces. Null everywhere else. */
  // Snapshot S4: a reload that restored a snapshot boots on the RESTORED world, and any refusal on a fresh one
  // (settleRejoin builds it and restarts the transport from zero). Called here, after `connectMatch` resolved and
  // its `log` handler returned -- never from `onStart`. A tab that did not reload gets a fresh world, no outcome.
  const settled = netConfig !== null && room !== null ? rk().settleRejoin(netConfig, match.rejoin, room) : null;
  if (settled?.rejoin) rk().logRejoin(settled.rejoin, console);
  const versusWorld = versusRoom && netConfig !== null ? settled?.world ?? rk().buildMatchWorld(netConfig) : null;
  // GH-1388: the computer seat of an offline match reads this world through the public view only, from its first decision on.
  if (versusWorld !== null && isOfflineTransport(transport)) transport.attach(versusWorld);
  /** The runtime of an ECONOMY room (purse, production, rally, dock): a win-mode room has a runtime too (GH-976), but
   *  it runs goals only -- no purse, no camp line -- so nothing that treats a room's runtime as an economy may see it. */
  const economyRt = versusWorld !== null && versusWorld.winMode === null && !versusWorld.fieldWorks ? versusWorld.runtime : null;
  /** Versus field works: a field-works room's works-only runtime (each seat raises from its own purse); null everywhere else. */
  const roomWorksRt = versusWorld !== null && versusWorld.fieldWorks ? versusWorld.runtime : null;
  /** The kit this screen draws (`net/room-kit.ts`'s `screenKit`): the boot
   *  prepass above everywhere but a versus room, which reads each SIDE's kit
   *  from its world -- the HUD tables for this viewer's side (a card or chip
   *  carries kit only for an own unit), and the renderer both sides. Side 1's
   *  kitted units share side 0's type ids, so an id-keyed table describes one
   *  side; the viewer's is the one the HUD reads. */
  const kit = screenKit(prepass, versusWorld, me);
  const kitByType = kit.kitByType;
  /** The one level every unit ICON reads (WP-S3g plan 2b): the prepass's own
   *  `unitKit` (the viewer's side's, in a versus room), never re-derived --
   *  the loop that registered the sim's types and filled the card's pips. 0
   *  for any type the prepass did not see. */
  const kitLevelOf = (typeId: string): KitLevel => kit.unitKit[typeId] ?? 0;
  const baseMapJson: MapJson = mapLoaded;
  // The ditch is cut into the ROWS, before `parseMap`, rather than poked into
  // the parsed arrays afterwards. That way the sandbox walks exactly the code
  // path an authored `d` walks -- legend lookup, the vehicle mask, the decor
  // layer and `applyTerrain` all see a real map -- so a bug anywhere in that
  // chain shows up here instead of being bypassed by a shortcut.
  //
  // Sandbox-only, like every flag beside it: a mission brings its own terrain,
  // and a dev flag must never change how a real mission is fought.
  const mapJson: MapJson =
    versusWorld !== null
      ? versusWorld.mapJson
      : !mission && wantDitch
        ? { ...baseMapJson, rows: sandboxDitchRows(baseMapJson, sandboxAnchors(baseMapJson)) }
        : baseMapJson;
  const map = versusWorld?.map ?? parseMap(mapJson);
  // 256, not 128: `spawn` never reuses a dead unit's slot, so capacity is a
  // budget for everyone who ever draws breath in a mission rather than for how
  // many stand at once. First Light puts 104 attackers, 7 defenders and 11
  // civilians through it before the player buys anything, and running out is a
  // thrown error mid-mission, not a graceful cap. `simCapacity` is that 256
  // (`SIM_CAPACITY_DEFAULT`) everywhere but a Free play with `&cap=` (GH-2064,
  // a perf probe's 300 living units): `bootFlags` gives a mission and a room the default.
  // GH-3031 slice 2: this world takes the player's breach wherever `breachOpenIn` says so: a mission, Free play and a sandbox room.
  // A versus room's sim is `buildMatchWorld`'s, built with the same predicate (closed).
  const sim = versusWorld?.sim ?? new Sim({ seed: replay?.seed ?? netConfig?.seed ?? SIM_SEED, width: map.width, height: map.height, capacity: simCapacity, humanHeld: seatRules(netConfig).humanHeld, breach: breachOpenIn(netConfig?.mode) });
  /** What the ownership check asks of the live sim: single-player is seat 0
   *  on side 0 (R10), so the check runs on one code path, room or none. */
  // GH-1381: a Sarim Free play's seat 0 is Sarim's, so its tunnel verbs and its formations pass the ownership check.
  const seatWorld = seatWorldFor(netConfig, sim, undefined, playSide);
  // Cover AND blocked terrain, through the one function all three world
  // builders share. Rock ridges arrive here; before this existed, `map.blocked`
  // was filled by parseMap and read by nobody.
  // (A versus room's world arrives built: `buildMatchWorld` ran these.)
  if (versusWorld === null) applyTerrain(map, sim);
  // Buildings are entities, not terrain: each contiguous run of identical
  // symbols becomes one structure with HP, a garrison and rubble.
  if (versusWorld === null) standMapStructures(sim, map);

  // Tunnels: registered from ONE array in ONE loop, and that same array is
  // what the mission context receives. `ctx.tunnels` is positional — entry r
  // IS the sim's route index — and a count guard alone cannot catch an
  // equal-count permutation, which would silently bury units in the wrong
  // route. Asserting `addTunnel(route) === i` on the single shared array is
  // what makes the positional contract impossible to violate from here.
  const anchors = versusWorld?.anchors ?? sandboxAnchors(mapJson);
  // Only ever non-empty in the sandbox: a mission brings its own flagged
  // zones, and mixing the two would let a dev flag quietly change how a
  // real mission scores.
  const sandboxZones: readonly number[][] = !mission && wantRoe
    ? sandboxFlaggedZones(mapJson, anchors)
    : [];

  const tunnelRoutes: TunnelRouteJson[] = map.tunnels.map(tunnelRouteOf);
  // A synthesised route goes on the END of the array, so every route the map
  // declared keeps its index -- the positional contract asserted below is
  // what stops a unit being buried in the wrong tunnel.
  if (!mission && wantTunnel) {
    const r = sandboxTunnelRoute(mapJson, anchors);
    tunnelRoutes.push({
      id: r.id,
      points: r.points.map((p) => [p[0], p[1]] as [number, number]),
      dig_tiles_per_s: r.dig_tiles_per_s,
      pre_dug: r.pre_dug,
    });
  }
  // A versus room's routes are the map's own and `buildMatchWorld` registered them.
  for (let i = 0; versusWorld === null && i < tunnelRoutes.length; i++) {
    const got = sim.addTunnel(tunnelRoutes[i]);
    if (got !== i) {
      throw new Error(`tunnel "${tunnelRoutes[i].id}" registered as route ${got}, expected ${i}`);
    }
  }

  // A versus room's `typeOf` is SIDE 0's map: side 1's kitted types share its
  // ids under other indices (`typeOfBySide`). Every id -> index read below is
  // a mission's or the sandbox's (`startMission`, the dock, `sandboxSpawns`),
  // so a room reads none; a room-side lookup by id must pick a side's map.
  const typeOf = versusWorld?.typeOf ?? new Map<string, number>();
  // The pre-pass's own output (`upgradePrepass`, above): enemy units pass
  // through untouched -- only a KDF unit can carry a bought tier -- and
  // `unitInfo` (cost/gate lookup) below still reads the raw JSON, never this
  // patched copy, because cost is not patchable.
  if (versusWorld === null) {
    for (const registered of prepass.registered) {
      typeOf.set(registered.id, sim.addUnitType(localizedUnit(registered)));
    }
    // GH-859 P1a: the combat formations, after the unit types and in `formations`' own order (a group row's type is
    // an INDEX into this table). Config, not state: it moves no hash until a formation is ordered. A versus room's
    // `buildMatchWorld` registered the same table already, so only the other worlds do it here.
    for (const f of formations) sim.addFormationType(f);
    // GH-7 S4: the explosive device types, in `deviceTypes`' own order (a placed device's type is an INDEX into this
    // table), before `MissionRuntime.start()` places a mission's `devices`. Config, not state: it moves no hash until a
    // device is placed. No versus room places one (the design's rule 6), so only these worlds register them.
    for (const d of deviceTypes) sim.addDeviceType(d);
  }

  // Which ROE reasons have already been narrated, so the advice attached to a
  // protected-zone violation is offered once rather than on every cooldown
  // expiry. One mission, one set — it lives as long as the runtime does.
  const narratedRoeReasons = new Set<string>();
  /** Civilian drama E4 (GH-1438): the civilians leaving the field -- `evacuated`, and `removed` side 2 -- folded into
   *  one feed line a second per tally, carrying the streak's total (`ui/mission-notice.ts`'s `CivilianFeed`). Pure
   *  presentation; a save resumes without it, which drops at most one second's line. `writeCivilianLines` puts a line
   *  up and takes the streak's previous one back, so a steady run holds one feed slot whose count climbs. */
  const civFeed = new CivilianFeed();
  /** Every Conduct deduction this mission, for the debrief. The sim keeps no
   *  presentation log; the events are the record. */
  const deductions: Deduction[] = [];
  /** The memorial half of this mission's service records (WP-G-E4), captured
   *  one `unitLost` event at a time and appended to `roster.lost` on victory
   *  only -- a defeat writes nothing to the ledger at all (M4, no ironman),
   *  so a lost unit on a losing run is not memorialised: the run did not
   *  happen as far as the campaign is concerned. */
  const lostThisMission: LostRecord[] = [];
  /** GH-417 (L-6): what happened, where and when, for the after-action
   *  report -- losses with the tile they fell on, deductions pinned to the
   *  zone they name, objective outcomes, the hostile kill count. Read off
   *  events and sim state; never written back. */
  const missionLog: MissionLog = newMissionLog();
  // GH-1380: why a unit died, derived from the events the sim already emits (read-only, invariant 4). A side-0 death's cause waits here
  // between its `destroyed` SimEvent and the `unitLost` MissionEvent of the same tick, and is taken by the log and the memorial record.
  const killCauses = new KillCauseTracker({
    typeIdOf: (id) => sim.unitTypes[sim.state.typeIdx[id]]?.id,
    isKamikaze: (id) => sim.unitTypes[sim.state.typeIdx[id]]?.isKamikaze === true,
  });
  const causeOfLost = new Map<number, KillCause>();
  /**
   * `&civ`: where the crowd is walked to, and the ground that counts as out.
   *
   * Only ever set in the sandbox, like every flag beside it — a mission brings
   * its own `civilians.refuge` and its own `evacuate_before` zone, and a dev
   * flag that supplied a second one would change how a real mission scores.
   */
  const civRefuge = !mission && wantCiv ? sandboxRefuge(mapJson, anchors) : null;
  /** The shared rule (`@lions/sim`'s `CivilianFlight`), not a copy of it. The
   *  runtime owns one for a mission; this is the sandbox's own. */
  const civFlight = civRefuge ? new CivilianFlight({ shepherd: true }) : null;
  /** Who the sandbox spawned, for the two lists `CivilianFlight.step` takes. */
  let sandboxForce: SandboxForce = { player: [], civilians: [] };
  /**
   * GH-279: the flight rule, SHOWN. The refuge the families walk to (a
   * mission's own `civilians.refuge` marker, or the sandbox's synthesised
   * one), every `evacuate_before` and the tally it is scored on, and the
   * watcher that turns a family breaking into one feed line. All of it read
   * off the mission JSON, the map, `sim.state` and the `evacuated` events --
   * nothing reaches into the runtime's private flight state (`evacuation.ts`,
   * `ui/civ-flight.ts`).
   */
  /** GH-1946: side 0's evacuation point, for the field mark while a rescuer is selected. */
  const evacSpot = evacPoint(map.markers);
  const refugeAt = mission
    ? refugePoint(mission, map.markers)
    : civRefuge
      ? { x: civRefuge.at[0] + 0.5, y: civRefuge.at[1] + 0.5 }
      : null;
  const evacTargets = evacuationTargets(mission);
  /** One per `evacuated` MissionEvent -- the runtime's own tally, counted
   *  from the outside. */
  let evacuatedSoFar = 0;
  // PR 361: deadlines already warned a minute out, and why a lost mission
  // was lost (`ui/mission-failure.ts`).
  let deadlinesWarned: ReadonlySet<string> = new Set();
  // GH-540: the time limit's one-minute warning, once per mission.
  let limitWarned = false;
  // The stall hint (`ui/stall-hint.ts`): sim-time state, so a paused sim
  // (no ticks) cannot advance it. `stallActive` collects progress across the
  // ticks between two looks.
  let stall = stallStart(0);
  let stallActive = false;
  /** S-F F2: held-ground income as presentation data, taken ONCE per 5-tick HUD
   *  beat (the zone write below) and read by the minimap, the strip, its tip, the
   *  world zones and the world route. NOT by the alerts: they read the runtime
   *  at alert time, every tick, since this may be a beat stale. Null for a mission with no income
   *  zones and no convoy -- every shipped mission today. */
  let income: IncomeView | null = null;
  let missionFailure: string | null = null;
  /** No refuge, no flight: `CivilianFlight.step` is never run without one. */
  const civWatch = refugeAt
    ? new CivFlightWatch({ shepherds: mission ? missionShepherds(mission.objectives) : true })
    : null;
  /** `sim.entityCount` at the watch's last observation. */
  let civWatchSeen = -1;
  /**
   * Null until the player deploys (shell Phase 3, Task 4; plan R-5). The
   * runtime copies its roster pool at construction (`mission.ts:550`) and
   * `start()` spawns the starting force at once, so it cannot be built before
   * the deploy screen has been answered -- it is built right after
   * `loading.done()` below, from the ledger the player's choice permuted.
   * Nothing between here and there reads the RUNTIME, and the loading bar's
   * workload is derived from the mission JSON (`missionUnitTypes`), not from
   * anything the runtime spawns. The renderers are another matter:
   * `renderer.init()` below seeds its interpolation, its fog and its
   * structure instancers from the sim, and on a mission it now does that on a
   * sim with no units and none of the mission's own structures in it.
   * `startMission` (`mission-start.ts`) calls `renderer.reseed()` after the
   * spawn, and the backend owns what that re-derives (`api.ts`). The sandbox
   * spawns in the `else` branch below, BEFORE `init()`, so its seeding is
   * what it always was.
   */
  let runtime: MissionRuntime | null = null;
  let missionTelemetry: MissionTelemetry | null = null;
  /** The force `MissionRuntime` and the deploy panel (`broughtFor`) actually see:
   *  `upgrades_to` resolved once here (spec §4.6), before the runtime is built, so
   *  the spawner stays gate-blind. Every other reader of `mission` -- briefing,
   *  debrief, `getMission()` -- keeps the original JSON. */
  let resolvedMission: MissionJson | undefined;
  /** Indices into `resolvedMission.starting_force` of the placements on loan (GH-183, D5),
   *  handed to the runtime so it can answer `isOnLoan`. Computed with the SAME lookup as
   *  `resolveUpgrades` above (one const, so the two cannot drift). */
  let loanedForce: readonly number[] | undefined;
  /** The unit TYPES those placements lend, for `applyRosterCarryover`: R-2 must not replace
   *  an earlier enlisted body of a type this run lent (F3 final review F1). Derived from the
   *  same loan answers the runtime gets (`loanedForce`, `loanedReinforce`), never a second judgement. */
  let lentTypes: ReadonlySet<string> | undefined;
  /** `reinforceKey`s of the `reinforce` placements on loan (GH-801): L-1 for a unit that arrives
   *  by trigger. Same `gateOf` as `loanedForce`. */
  let loanedReinforce: ReadonlySet<string> | undefined;
  if (mission) {
    const gateOf = (id: string) => {
      const u = (units as Record<string, (typeof units)[keyof typeof units] | undefined>)[id];
      return u ? kdfUnlockGate(u, boughtUnits) : undefined;
    };
    resolvedMission = resolveUpgrades(mission, ledger, gateOf);
    loanedForce = loanedPlacements(mission, ledger, gateOf);
    const resolvedForce = resolvedMission.starting_force ?? [];
    // GH-1394: a posture's relief is always on loan (it goes back; it never joins the roster).
    loanedReinforce = posture.withReliefOnLoan(mission, loanedReinforcements(mission, ledger, gateOf));
    // A reinforced loan, like a starting one, brings no body home to replace an earlier one (R-2).
    const reinforceUnits = new Set<string>();
    (mission.triggers ?? []).forEach((t, i) =>
      (t.do.units ?? []).forEach((p, j) => {
        if (loanedReinforce?.has(reinforceKey(i, j)) === true) reinforceUnits.add(p.unit);
      }),
    );
    lentTypes = new Set([...loanedForce.map((i) => resolvedForce[i].unit), ...reinforceUnits]);
  } else if (versusWorld !== null) {
    // A versus room (network design §9): the KDF force (plus the second Spike
    // team, `VERSUS_EXTRA`) on EACH side, mirrored through the hostile anchor,
    // no Sarim and no civilians. `sandboxForce`
    // keeps its meaning -- the seat's own units -- and has no crowd.
    sandboxForce = { player: versusWorld.bySide[me], civilians: [] };
  } else if (sarim !== null) {
    // GH-1381: the versus Sarim force at the friendly anchor against the versus KDF force at the hostile one.
    sandboxForce = sarim.sarimSandboxSpawns(sim, typeOf, anchors, { civ: wantCiv, layout: startLayout });
  } else {
    sandboxForce = sandboxSpawns(sim, typeOf, anchors, {
      tunnel: wantTunnel,
      sur: wantSur,
      civ: wantCiv,
      works: wantWorks,
      layout: startLayout,
    });
    // GH-18 B2 (the lead, 20 Dec, Q2): free play fights the computer, so the rule plays as it does in the campaign. It has
    // no Conduct, so nothing is credited. Not the Sarim branch above: there the KDF is side 1, and the KDF never gives up
    // (Q1). Never in a room (Q6): a room's world comes from `buildMatchWorld`, which never sets it.
    if (!inRoom) sim.enableSurrender();
  }

  // GH-1438 E2: `&gate`. After the force is placed (a gate never lands under a body) and before the first tick, through the sim's
  // own `addStructure` (`standMapStructures` registered both gate types above). Refuses cleanly: no clear ground, no gate.
  const gateTypeIds: string[] = [];
  if (wantGate && versusWorld === null) {
    const occupied = new Set<number>();
    const bodies: [number, number][] = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (sim.state.alive[i] !== 1) continue;
      const bx = sim.state.posX[i] >> 16;
      const by = sim.state.posY[i] >> 16;
      occupied.add(by * sim.width + bx);
      bodies.push([bx, by]);
    }
    const gates = sandboxGateTiles(
      sim.width,
      sim.height,
      (x, y) => sim.blockedVehicle[y * sim.width + x] === 0 && !occupied.has(y * sim.width + x),
      anchors,
      bodies,
    );
    if (gates === null) {
      console.warn('[lions] &gate: no clear ground for a gate near the force on this map; none placed');
    } else {
      for (const [id, tiles] of [['compound_gate', gates.ew], ['compound_gate_ns', gates.ns]] as const) {
        sim.addStructure(sim.structureTypes.findIndex((t) => t.id === id), tiles);
        gateTypeIds.push(id);
      }
    }
  }

  // --- renderer + overlay --------------------------------------------------
  // The options object itself is `./renderer-options`'s `rendererOptionsFor`
  // (Task 2 of the scene-host plan) -- extracted so the menu's own diorama can
  // ask for exactly the same options a mission gets, rather than a second,
  // drifting copy of this literal. What stays here is construction-time:
  // `quality` is read ONCE (like the renderer backend choice below), because
  // it takes effect from the next boot, which its settings hint says.
  // `colorVision` is read here for the boot and then followed live
  // (`bindLiveTeamColors`, below the minimap -- VR-01). `teamColors` and
  // `resolveColor` -- what the renderer, either backend, asks for a palette
  // key by STRING -- have to agree on the same `colorVision` value, or the
  // silhouette outline, the HP bars, the objective-zone tints and the
  // min-range ring would keep drawing the default palette regardless of the
  // setting; `rendererOptionsFor` is what now holds that agreement.
  const cvdVariant = req.settings.get().accessibility.colorVision;
  // R-12/N-23: a mission's own `map.time_of_day` always wins; the sandbox
  // reads `&tod=` instead. `mission` is cast the same way `missionTown` is
  // above -- `MissionJson` (`@lions/sim`) does not model `map.time_of_day`,
  // since the sim never reads it.
  const tod = timeOfDayOf((mission as { map: object } | undefined) ?? null, params);
  if (tod.warning) console.warn(`[lions] ${tod.warning}`);
  const lightOverride = lightOverrideOf((mission as { map: object } | undefined) ?? null);
  // GH-943 P0: which renderer draws. Sandbox only; absent is the legacy renderer, to the bit.
  const gpuChoice = gpuOf(params, mission === undefined);
  if (gpuChoice.warning) console.warn(`[lions] ${gpuChoice.warning}`);
  // Look uplift L2 (GH-943): the colour grade, ON by default (`&grade=0` is the A/B switch).
  // A mission's own `map.grade` wins over the flag's id, like `time_of_day`. Day is the identity and builds no pass.
  const gradeChoice = gradeOf((mission as { map: object } | undefined) ?? null, params, tod.value, grades);
  if (gradeChoice.warning) console.warn(`[lions] ${gradeChoice.warning}`);
  // `&fitbuildings=<rule>` (lead ruling 7 Oct): compare building fits, on a
  // mission as well as the sandbox. Absent leaves the renderer's default.
  const fit = buildingFitOf(params);
  if (fit.warning) console.warn(`[lions] ${fit.warning}`);
  // GH-1227 slice 2: `&soft`, sandbox only, quality.softParticles for this boot.
  const softChoice = withSoftParticles(
    rendererOptionsFor(map, { colorVision: cvdVariant, quality: req.settings.get().video.quality }, BASE),
    params,
    mission === undefined
  );
  if (softChoice.warning) console.warn(`[lions] ${softChoice.warning}`);
  // SPIKE (22 Nov 2026): `&antitile`, sandbox only, the hex-tiled ground for this boot. Absent hands back the same object.
  const antiTileChoice = withAntiTile(softChoice.options, params, mission === undefined);
  if (antiTileChoice.warning) console.warn(`[lions] ${antiTileChoice.warning}`);
  // terrain2, the CC0 ground with height: ON by default on arid and green maps at high and medium (lead ruling 22 Nov 2026,
  // `TERRAIN2_DEFAULT_ON`); `&terrain2=0` is the A/B switch on any boot, a bare `&terrain2` forces it on in a sandbox.
  const terrain2Choice = withTerrain2(antiTileChoice.options, params, mission === undefined, {
    theme: map.terrain,
    preset: req.settings.get().video.quality,
  });
  if (terrain2Choice.warning) console.warn(`[lions] ${terrain2Choice.warning}`);
  // GH-3187: a map's `land.ground: "calm"`. A map without it is handed back the same object.
  const landGroundChoice = withLandGround(terrain2Choice.options, map, { preset: req.settings.get().video.quality, timeOfDay: tod.value, node: gpuChoice.value !== undefined && gpuChoice.value !== 'legacy' }, params);
  if (landGroundChoice.warning) console.warn(`[lions] ${landGroundChoice.warning}`);
  const opts: RendererOptions = {
    ...landGroundChoice.options,
    timeOfDay: tod.value,
    // PA-24: a mission's own `map.light` (First Light's lifted dawn fill).
    ...(lightOverride !== undefined ? { lightOverride } : {}),
    ...(fit.value !== undefined ? { buildingFit: fit.value } : {}),
    // GH-1704: the garrison roof cut's authored top floors (presentation only; the sim does not carry the field).
    garrisonFloorShares: garrisonFloorSharesOf(structures),
    // Look uplift L1 (GH-943): on by default; `&envlight=0` is the A/B switch. Presentation only.
    ...(environmentLightOf(params) ? {} : { environmentLight: false }),
    // GH-1403: the dusk figure read, OFF by default and held for the lead; `&duskread` turns it on. Only a dusk renderer acts on it.
    ...(duskReadOf(params) ? { duskRead: true } : {}),
    // GH-1403 (the lead's option B): the dusk team ring, ON by default (the renderer acts on it only at dusk); `&duskring=0` is the A/B switch.
    ...(duskTeamRingOf(params) ? {} : { duskTeamRing: false }),
    ...(gpuChoice.value !== undefined ? { gpu: gpuChoice.value } : {}),
    ...(gradeChoice.grade !== null ? { grade: { json: gradeChoice.grade, strength: gradeChoice.strength } } : {}),
    // Pass C2/C4 (P5): asked live, so the settings panel's motion switch
    // reaches the near-miss flinch mid-mission.
    reducedMotion: prefersReducedMotion,
    // GH-238: the bought kit each vehicle wears, from the one prepass that
    // registered the sim's types and drew the card -- so the hull on the
    // field is the hull the sim is running. A versus room: each side's own
    // kit, side 0's as `unitKitTiers` and both as `unitKitTiersBySide`, so a
    // type whose two kits differ draws a template per side (`screenKit`,
    // `templateKey`). Everywhere else `unitKitTiersBySide` is absent and the
    // renderer builds the one template per type it always has.
    unitKitTiers: kit.unitKitTiers,
    ...(kit.unitKitTiersBySide !== undefined ? { unitKitTiersBySide: kit.unitKitTiersBySide } : {}),
    // Network design §5.1: whose force this screen draws as its own, and
    // whether fog is private to this seat (absent/false is single-player).
    viewerSide: me,
    versus: netConfig?.mode === 'versus',
    // Sandbox only: a mission brings its own battle, and a dev flag must
    // never change how one looks.
    ...(!mission && wantDecals
      ? { decalShowcase: { x: anchors.friendly[0], y: anchors.friendly[1] } }
      : {}),
    // GH-1197 P5: the settled-rubble showcase, sandbox only, for the same reason.
    ...(!mission && wantRubble
      ? { rubbleShowcase: { x: anchors.friendly[0], y: anchors.friendly[1] } }
      : {}),
  };
  if (!mission && wantRagdoll && opts.quality !== undefined) {
    opts.quality = { ...opts.quality, physics: { ragdolls: RAGDOLL_SHOWCASE_CAP } };
    opts.ragdollShowcase = { x: anchors.friendly[0], y: anchors.friendly[1] };
  }
  // --- which meshes this mission needs -------------------------------------
  //
  // The whole mesh library used to load at boot, before the loading screen was
  // even on screen: 65 GLB fetches and 40.04 MiB, the same for every mission
  // and every sandbox, measured against a production build served from disk.
  // This is the roster that replaces it. `./mesh-catalogue` owns the tables and
  // the arithmetic; what is decided HERE is only which roster to ask about.
  //
  // GH-469: walked over the RESOLVED mission -- `upgrades_to` already
  // decided above -- so the variant a placement did not take (a Shachaf the
  // brigade has not bought, a `gate_only` jeep the gate dropped) is not loaded
  // and decoded for a unit that cannot appear. On a `resources` mission it is
  // still buildable, and so lands in `meshDeferred` below like any other.
  // GH-707 P3: a mission or a sandbox adds each fielded type's `hull.wounds.type`
  // (`withWoundedTypes`), so a man who falls wounded has his mesh at boot, not from
  // the 1 Hz sweep. A versus room does the same since wounds opened to versus
  // (the lead, 23 Oct 2026).
  const woundsOf = units as Readonly<Record<string, { hull?: { wounds?: { type: string } } } | undefined>>;
  const meshRoster = mission
    ? withWoundedTypes(missionUnitTypes(resolvedMission ?? mission, new Set(Object.keys(units))), woundsOf)
    : versusRoom
      // A versus room fields its two factions' forces and nothing else.
      ? withWoundedTypes(rk().versusUnitTypes(versusFactions, versusWorld?.swapsBySide, versusWorld?.medicBySide), woundsOf)
      : sarim !== null
        ? withWoundedTypes(sarim.sarimSandboxUnitTypes({ civ: wantCiv }), woundsOf)
        : withWoundedTypes(sandboxUnitTypes({ tunnel: wantTunnel, sur: wantSur, civ: wantCiv, works: wantWorks }), woundsOf);
  // Only the roster's languages decode (N16). The roster is the one the mesh
  // plan already trusts; a unit it misses still plays -- as `missing` -- and
  // the dev note names the key. Set here, before the deploy gate's click, so
  // a first gesture on this page decodes ui -> voice -> battle in that order.
  const voiceLangs = (audioManifest as AudioManifest).voices?.languages ?? {};
  const unitJson = units as Record<string, { id: string; faction: string; role: string; voice?: unknown } | undefined>;
  audio.setVoiceLanguages(rosterLanguages(meshRoster, (id) => unitJson[id]?.faction, voiceLangs));
  audio.setVoicePlaceholder(voicePlaceholderOn(params, import.meta.env.DEV));
  // Registered where it is set, not with the runtime below: a boot abandoned
  // before the runtime exists must not leave the next screen ticking.
  onDispose(() => audio.setVoicePlaceholder(false));
  // `./mesh-catalogue`'s `meshPlanFor` (Task 2 of the scene-host plan): which
  // meshes this roster and this map's own buildings actually need, so the
  // menu's own diorama can ask the same question about its own roster.
  // Field works are on no map tile and in no mission placement, so their ids join the plan by
  // name: the mission's `field_works`, or in a KDF Free play (field works on by default since
  // 18 Nov 2026, `freePlayDefaults`; `&works` is an alias) every offered type.
  const worksIds = worksTypeIdsFor(
    mission?.field_works,
    wantWorks && !mission && versusWorld === null && !inRoom ? sim.structureTypes : null
  );
  // An economy room's camps (N3 Task 6) are the runtime's structures: the room has no mission.
  // GH-1438 E14: `civilians.figures: "adults"` (D18) leaves the child figure out of the civilians' variants.
  const civilianFigures = civilianFiguresOf(mission);
  const meshPlan = meshPlanFor(
    map,
    meshRoster,
    [...(mission?.structures ?? []).map((s) => s.type), ...(versusWorld?.structureTypes ?? []), ...worksIds, ...gateTypeIds],
    civilianFigures
  );
  // Resolved once, beside `meshPlan` and BEFORE `new ThreeRenderer` below --
  // nothing between here and the renderer's construction may throw, because
  // its teardown is not registered until the context exists.
  // GH-3179: a mission's units (foot teams, civilians, the wounded and vehicles) come from the half-size set.
  const meshManifest = meshManifestFor(meshPlan, MISSION_UNIT_PICTURES);
  /**
   * Types whose mesh is fetched AFTER the mission is running rather than
   * before it starts.
   *
   * A mission with `resources` lets the player build any KDF unit the ledger
   * has unlocked, so its true roster is "what it fields" plus "the whole KDF
   * catalogue" -- which on `beit_sahwan_3_clearance` is most of the library
   * again and would give the change back. They are deferred instead: a build
   * takes seconds of game time to deploy, and the GLB is fetched from the
   * moment the art gate clears. A unit deployed before its GLB lands draws
   * NOTHING until it does -- no sprite placeholder since WP-A3.3 (the lead's
   * ruling 1) -- and its dock tile shows a "deploying" chip meanwhile
   * (`meshReady`). Measuring the alternative (loading every buildable before
   * deploy) is in the PR for the lead.
   */
  // Only the types the campaign has OPENED (`deferredBuildables`): a gate-closed
  // one cannot be built this mission, and 26 of the 31 KDF units are gated.
  const meshDeferred = mission?.resources
    ? deferredBuildables(Object.values(units), meshRoster, (id) => {
        const u = (units as Record<string, (typeof units)[keyof typeof units] | undefined>)[id];
        return u === undefined || unlockReason(kdfUnlockGate(u, boughtUnits), ledger) === null;
      })
    : new Set<string>();
  /** Every type `ensureUnitMesh` has already started. Owned here rather than
   *  asked of the renderer: `ThreeRenderer` exposes no "is this loaded" read,
   *  and this file is the only thing that calls the loaders. */
  const meshLoaded = new Set<string>([...meshPlan.rigged, ...meshPlan.vehicles]);
  /** Unit type ids whose mesh failed (boot or deferred), for the HUD note. */
  const failedMesh: string[] = [];
  /** Unit types whose mesh has LANDED (template built). A deferred buildable
   *  is "pending" until it appears here -- the dock's deploying chip reads
   *  it (WP-A3.3, ruling 1). Failed types never appear: they draw a proxy box
   *  (`units/proxy-box.ts`) and are reported through `failedMesh`. */
  const meshReady = new Set<string>([...meshPlan.rigged, ...meshPlan.vehicles]);

  // The map's decor layer goes to the renderer as `TERRAIN_DECOR` indices, and
  // the two enums are declared separately because @lions/render must not import
  // @lions/data. This is the one module that imports both, so it is where they
  // are held to agree; a silent divergence would draw roads as trees. Checked
  // HERE, before a renderer exists: it reads only imports, and a throw after
  // construction would have left a WebGL context with no `teardown()` to free it.
  if (
    DECOR.none !== TERRAIN_DECOR.none ||
    DECOR.road !== TERRAIN_DECOR.road ||
    DECOR.grove !== TERRAIN_DECOR.grove ||
    DECOR.knoll !== TERRAIN_DECOR.knoll ||
    DECOR.ridge !== TERRAIN_DECOR.ridge ||
    DECOR.ditch !== TERRAIN_DECOR.ditch ||
    DECOR.marsh !== TERRAIN_DECOR.marsh
  ) {
    throw new Error('decor enums have diverged between @lions/data and @lions/render');
  }

  // One backend since WP-A3.3 (the Pixi backend and `?renderer=pixi` are
  // deleted; `?renderer=` is accepted and ignored, `sandbox-help.ts`). It
  // still arrives by dynamic import from its own entry point, so three.js
  // never lands in the main chunk: a static `import { ThreeRenderer } from
  // '@lions/render'` once put its whole runtime -- 1,081 kB -- there.
  const { ThreeRenderer } = await import('@lions/render/three');
  // `three` is the CONCRETE type and is used only for the mesh loading below.
  // `renderer` stays the `Renderer` interface, so `app` still cannot reach a
  // backend-only member anywhere else in this file -- the compiler keeps that,
  // not a grep.
  const three = new ThreeRenderer(sim, opts);
  const renderer: Renderer = three;
  /** The pointer's view of the renderer, plus the side whose enemy is "under
   *  the pointer" (`pointerPoint`). Delegates, so it reads the live renderer. */
  const pointerView: PointerView = {
    screenToWorld: (px, py) => renderer.screenToWorld(px, py),
    structureAtScreen: (px, py) => renderer.structureAtScreen(px, py),
    unitAtScreen: (px, py, radiusTiles) => renderer.unitAtScreen(px, py, radiusTiles),
    isVisible: (wx, wy) => renderer.isVisible(wx, wy),
    viewer: me,
  };
  // Its teardown is registered HERE, the moment the WebGL context exists,
  // not after `init()`: the mesh downloads below are awaited first, and a
  // boot that failed on one used to throw with the context held and no
  // disposer to give it back. Safe this early because `dispose()` works
  // before `init()` and is idempotent, and it runs ONCE -- there is no
  // second registration below. `teardown()` drains in reverse, so this
  // runs after everything built on top of the renderer, the frame loop's
  // `cancelAnimationFrame` (registered last of all) included.
  //
  // The CANVAS is taken off in the same breath, and that half is not
  // redundant. `init()` puts it in the stage, and the router only clears
  // the stage for a screen that actually MOUNTED -- `Router.unmount()`
  // returns early at `if (!m) return` when the mount is still in flight. So
  // a battlefield abandoned on its deploy screen left its canvas behind in
  // the stage, under the campaign board, and the route walk photographed
  // exactly that: two canvases where the board needs one. Measured, not
  // assumed; a teardown that relies on the router to clean up after it is
  // the rule this file states at the top, broken.
  onDispose(() => {
    three.dispose();
    three.canvas.remove();
  });
  // ROSTER-DRIVEN, not the whole library. Everything below is driven by
  // `meshPlan` above: this branch loads the meshes for the unit types this
  // mission or sandbox can actually field, the buildings its map actually
  // stands, and the decor families its terrain can actually place.
  //
  // Before this, the block here was ~300 lines of hand-written calls that
  // ran for every mission alike -- measured, in a production build served
  // from disk, at 65 GLB fetches and 40.04 MiB regardless of what was on
  // the map. `tel_marum_1_recon` fields nine unit types and downloaded all
  // thirty. The catalogue those calls became is `./mesh-catalogue`, whose
  // header carries the reasoning that used to live here: which faction
  // each rigged mesh is shaded through and why that is a design call
  // rather than a naming heuristic, why five Meshy assets cannot share the
  // "team id == unit type id == file basename" convention, why civilians
  // are four variants of one type in a fixed order, and which three
  // shipped GLBs are deliberately never loaded.
  //
  // `meshUrl` keeps the `new URL(..., import.meta.url)` template form Vite
  // rewrites into a glob, so `vite-plugin-asset-watch.ts` (GH-147) still
  // finds and watches all six mesh directories.
  //
  // A UNIT mesh that fails does not fail the boot (WP-A3.3, ruling 2): the
  // renderer logs a console.error naming the GLB and draws that type as a
  // team-coloured proxy box at its footprint (`units/proxy-box.ts`), and
  // `failedMesh` puts it in front of the player as a HUD note. Before the
  // billboard path was retired, the same failure quietly drew the sprite.
  // Every OTHER asset here still propagates, as it always did -- after the
  // teardown, like the other awaits below that can throw: a registered
  // disposer is no use to a boot that throws past it.
  // The renderer has already named the GLB in its own console.error.
  const unitMeshFailed = (id: string) => (): void => {
    meshReady.delete(id);
    failedMesh.push(id);
  };
  // K-15: the blank wait. The briefing below cannot be built until the ground
  // and the force are known, but the player can be told something is
  // happening: the loading screen's own bar and count, one step per model.
  const download = showDownloadProgress(stage, mission?.name ?? mission?.id ?? 'M0 sandbox');
  onDispose(() => download.dispose());
  const counted = <T>(job: Promise<T>): Promise<T> => job.finally(() => download.step());
  const jobs: Promise<unknown>[] = [
    ...meshManifest.rigged.map((m) => three.loadMeshUnit(m.id, m.urls, m.faction).catch(unitMeshFailed(m.id))),
    ...meshManifest.vehicles.map((m) => three.loadVehicleMesh(m.id, m.url).catch(unitMeshFailed(m.id))),
    // Building meshes: the STANDING state only, for the structure types
    // this map actually stands. `colour_key`/`wallColorKey` is resolved
    // inside `loadBuildingMesh` itself off `Sim.structureTypes[...].color`
    // -- nothing here needs to know it.
    //
    // `null` for the wreck, deliberately: it is fetched after the first
    // frame instead (below, `afterFirstFrame`). Level load time,
    // step 3 -- on `beit_sahwan_outskirts` the five wreck GLBs are 9.62
    // MiB of a 47.0 MiB level and `hall_wreck` alone is 3.77, while the
    // earliest a building can fall is minutes of play away.
    ...meshManifest.buildings.map((m) => three.loadBuildingMesh(m.id, m.url, null, m.construction, m.lod1)),
    // The three shared VFX meshes (`units/muzzle-flash.ts`,
    // `units/explosion-burst.ts`, `units/smoke-plume.ts`). Not keyed by
    // anything and wanted by every mission -- 0.46 MiB for the set, so
    // there is nothing to gain by making them conditional. Each falls back
    // to its authored particle layer until it resolves.
    three.loadMuzzleFlashMesh(meshUrl(VFX_MESHES.muzzleFlash)),
    three.loadExplosionBurstMesh(meshUrl(VFX_MESHES.explosionBurst)),
    three.loadSmokePlumeMesh(meshUrl(VFX_MESHES.smokePlume)),
    // Decor: one call for the whole set, so it is one entry rather than a
    // spread. `<family>_<variant>` keys, not unit type ids -- nothing in
    // the sim has a "bush", which is the point.
    three.loadDecorMeshes(meshManifest.decor),
    // Props (ground plan 2): one call for the kit, keyed by kind. Empty on
    // a map with no road and no building tile (`propKindsFor`), which
    // loads nothing and places nothing.
    three.loadPropMeshes(meshManifest.props),
    // The valley backdrop kit (GH-161): only on a map whose JSON carries a `backdrop` block. The renderer
    // swallows a failure itself (console.error naming the file, the map keeps its skirt), so it never fails
    // the boot.
    ...(meshManifest.backdrop !== null ? [three.loadBackdropKit(meshManifest.backdrop)] : []),
  ];
  download.total(jobs.length);
  await Promise.all(jobs.map(counted))
    .catch((err: unknown) => {
      teardown();
      throw err;
    })
    // Whether it landed or failed: the failure card (K-01) or the briefing
    // takes the stage next, and neither should find this screen under it.
    .finally(() => download.dispose());

  // The late arrivals. `loadMeshUnit`/`loadVehicleMesh` are safe to call
  // after the first frame -- both replace a template and tear down every
  // live clone of it first. Until one lands, a unit of that type draws
  // NOTHING (WP-A3.3, ruling 1: no sprite placeholder any more); the dock
  // tile carries a "deploying" chip meanwhile (`meshReady`, below). If it
  // FAILS, the renderer draws a proxy box and `failedMesh` reports it.
  // `civilians` is never deferred: `missionUnitTypes` puts it in the
  // blocking set above whenever a mission fields any.
  const ensureUnitMesh = (typeId: string, cold = false): void => {
    // A mesh started before the player left would otherwise be handed to a
    // disposed renderer whenever it lands. Guarded at the start AND in the
    // handler: `loadMeshUnit` is a fetch plus a GLTF parse, so the window
    // between the two is seconds wide on a cold cache.
    if (disposed || !hasUnitMesh(typeId) || meshLoaded.has(typeId)) return;
    meshLoaded.add(typeId);
    const rigged = RIGGED_UNIT_MESHES[typeId];
    // `cold` (GH-469): a deferred buildable's textures stay encoded until the
    // player orders one (`warmUnitMesh`, per tick below) -- most are never
    // ordered, and each costs 16-48 MiB decoded.
    const job = rigged
      ? three.loadMeshUnit(typeId, riggedUnitFiles(typeId, civilianFigures).map((file) => unitMeshUrl(file, MISSION_UNIT_PICTURES)), rigged.faction, { cold })
      : three.loadVehicleMesh(typeId, vehicleMeshUrl(typeId, MISSION_UNIT_PICTURES), { cold });
    job.then(
      () => {
        if (!disposed) meshReady.add(typeId);
      },
      () => {
        // The renderer has already named the GLB in a console.error.
        if (disposed) return;
        failedMesh.push(typeId);
      }
    );
  };
  // The wreck half of a building type this map stands, started by the
  // renderer at the first hit on the type (GH-2190). Failing is survivable:
  // the type's dead buildings draw their collapse rubble and no wreck mesh, so
  // the warning is the whole cost. Resolves when the load has landed or
  // failed, never rejects: the renderer waits on it to release a building
  // held standing.
  const wreckMeshLoader = (structureId: string): Promise<void> => {
    const files = BUILDING_MESHES[structureId];
    // The longest-latency load in the level -- 9.6 MiB of collapsed masonry
    // across a map's types -- and therefore the one most likely to land after
    // a leave.
    if (disposed || !files) return Promise.resolve();
    return three.loadBuildingWreckMesh(structureId, meshUrl(files.wreck)).catch((err: unknown) => {
      if (disposed) return;
      console.warn(`[lions] building wreck mesh FAILED for ${structureId}:`, err);
      failedMesh.push(`${structureId}_wreck`);
    });
  };
  // Left during the mesh download (or the backend's import). Everything
  // below until the next abandon check -- the loading screen, `init()` --
  // would otherwise run for a screen the player has gone from: measured,
  // `init()` appended the battlefield's canvas into the NEXT screen's stage
  // and fetched five ground textures before that check tore it down.
  if (req.signal.aborted) abandon('left while the meshes were downloading');

  // The map's decor layer -- road, olive grove, rocky knoll -- goes straight to
  // the renderer. It deliberately does NOT travel through the sim: whether a tile
  // draws a tree or a rock changes no outcome, and invariant 4 keeps presentation
  // data out of simulation state. The mechanical half of the same tile, its cover
  // level, went through sim.setCover above. The two enums it is indexed by are
  // held to agree before the renderer is constructed -- see there.
  renderer.setDecor(map.decor);
  renderer.setElevation(map.elevation);
  // Task 5: the briefing's full objective list, off the mission's own JSON
  // rather than `runtime.objectiveList` -- the deploy screen is read before
  // the mission ticks at all, so every objective is 'active' and no clock has
  // started. `resolvedMission` (not `mission`) because `upgrades_to` can
  // change what a placement fields but never touches `objectives`; either
  // would read the same list here, and this keeps one reader for both.
  const objectiveRows: ObjectiveRow[] | undefined = resolvedMission?.objectives.map(
    (o): ObjectiveRow => ({
      id: o.id,
      text: o.text ?? '',
      primary: o.primary,
      carries: o.carries ?? false,
      status: 'active',
      clock: objectiveClock(o) ?? undefined,
    })
  );
  // The same gate `main.ts` puts on `payMission` below (`mission.ledger.
  // produces.length > 0`) -- the tutorial produces no ledger keys and never
  // reaches that call, so its briefing must not promise a secondary pays
  // credits when nothing will pay them.
  const paysCredits = mission !== undefined && mission.ledger.produces.length > 0;
  const unitName = (id: string): string => textUnitName(id);
  // Deploy as a decision (spec Decision 4; plan R-3). The view reads
  // `resolvedMission` for the same reason `broughtFor` does: `upgrades_to` and
  // `gate_only` change which placements draw from the ledger (pre-flight P3).
  // Null for a sandbox and for any mission whose contract reads no roster.
  const deployView = resolvedMission ? deployRosterView(resolvedMission, ledger, unitName) : null;
  // The player's pick, as the spread last reported it. Null means the screen
  // was never touched -- or never drawn, which is the case for a sandbox, the
  // tutorial and a campaign that has no roster yet -- and `deployedLedger`
  // then hands the runtime the original ledger object itself.
  let deploySelection: DeploySelection | null = replay !== undefined ? replay.inputs.deploy : resumed?.inputs.deploy == null ? null : { chosen: new Set(resumed.inputs.deploy) };
  // Up before the canvas exists, so the player never sees the terrain draw
  // itself in or the units stand around as procedural boxes waiting for their
  // sheets. It comes down once the art gate below has settled.
  // The Field order briefing (GH-417, direction A): the glance card, the
  // marked ground and the attached units, every one DERIVED from what the
  // mission already declares (ruling L-3). A sandbox has no mission and keeps
  // the plain screen.
  const briefPlaces = placeNamesFor(map, localizedStructureNames());
  const field: FieldOrder | undefined = resolvedMission && !replaying
    ? (() => {
        const m = resolvedMission;
        const mapMeta = m.map as { time_of_day?: string; player_start?: number[] };
        const sections = briefingLayout(mission)?.sections ?? null;
        const glanceObjectives = briefingObjectives(m.objectives);
        return {
          glance: briefingGlance({
            mapName: mapName(mapJson.id, mapJson.name),
            timeOfDay: mapMeta.time_of_day,
            targetMinutes: (m as { target_minutes?: number }).target_minutes,
            beats: m.briefing ? briefingBeats(m.briefing) : [],
            sections,
            objectives: glanceObjectives,
            timeLimitS: (m as { time_limit_s?: number }).time_limit_s,
            roe: m.roe,
            zoneName: briefPlaces.zone,
          }),
          marks: groundMarks({
            playerStart: mapMeta.player_start,
            zones: (mapJson as { zones?: Record<string, number[]> }).zones ?? {},
            // In the order the briefing's objective list draws them: primaries first, stable.
            objectives: [...glanceObjectives].sort((a, b) => Number(b.primary) - Number(a.primary)),
            flaggedZones: m.roe?.flagged_zones,
            zoneName: briefPlaces.zone,
          }),
          // From the RESOLVED force, the array `loanedForce` indexes (GH-183).
          attached: attachedFor(m.starting_force ?? [], loanedForce, unitName, (id) => isMedicUnit(units[id as keyof typeof units] as { abilities?: string[] } | undefined)),
          unitName,
        };
      })()
    : undefined;
  // GH-1075 A2 (§0.10, Task 2.12): a campaign mission asks the server for its start nonce while the briefing is read, and keeps
  // the answer for this mission's lifetime; the victory sends it back (`VictoryRecord.start`). Not awaited: a slow or lost
  // answer is asked for again (GH-3131), and the briefing says that no coins come only for one refused for good, or for a signed-out player.
  const noteOfflineCoins = (): void => {
    if (stage.querySelector('.rl-loading__offline-coins') !== null) return;
    const box = stage.querySelector('.rl-loading__box');
    if (box === null) return;
    const note = document.createElement('p');
    note.className = 'rl-loading__offline-coins rl-dim';
    note.setAttribute('role', 'status');
    note.textContent = t('account.offline.coins');
    box.appendChild(note);
  };
  const startHandle = requestMissionStart({
    // GH-2104: a replay asks the server for nothing: it is no mission started and none will be won.
    campaign: !replaying && paysCredits && mission !== undefined && (spendFlowRef !== null || isAccountStore(ledgerStore)),
    // A signed-in device whose client failed to load has the account store but no client: the briefing says coins are not promised.
    signedIn: isAccountStore(ledgerStore),
    missionId: mission?.id,
    client: accountSession?.client ?? null,
    onFailed: noteOfflineCoins,
    // GH-3131: the start keeps one id, is asked again while the mission runs, and what is still unanswered at the win is
    // queued ahead of it (the handle's `settle`, at the victory).
    newId: () => crypto.randomUUID(),
    schedule: (ms, fn) => {
      const id = window.setTimeout(fn, ms);
      return () => window.clearTimeout(id);
    },
    now: () => performance.now(),
    ready: () => !isAccountStore(ledgerStore) || !ledgerStore.sync.ops().some(carriesCampaign),
    signedOut: () => ['signedOut', 'foreign'].includes(syncHandle?.status() ?? ''),
    floorMs: floorMsOf(mission?.id),
  });
  onDispose(() => startHandle.dispose());
  // GH-2104: a replay is not briefed or deployed, the recorded run's pick is already in `deploySelection`: with no orders to read the
  // screen resolves at once (as a sandbox's and the tutorial's do).
  const briefing = replaying ? undefined : mission?.briefing;
  const loading = showLoading(
    stage,
    mission?.name ?? mission?.id ?? 'M0 sandbox',
    briefing,
    { rank: hudCommander.shai.rank, plate: hudCommander.shai.plate, portrait: hudCommander.shai.portrait },
    // Only a video `data/video.json` lists is ever requested.
    mission?.briefing_video !== undefined && isShippedVideo(videoManifest, mission.briefing_video)
      ? `${BASE}${mission.briefing_video}`
      : undefined,
    resolvedMission ? (broughtFor(resolvedMission, ledger, unitName) ?? undefined) : undefined,
    // A sandbox has no briefing to go back to -- only a real mission gets an
    // Escape/back edge (task 6). A router navigation now, not a page load:
    // this is the earliest soft exit from a battlefield, and it fires while
    // this very function is still parked on `loading.done()` below.
    mission ? () => req.navigate(routes.campaign()) : undefined,
    objectiveRows,
    paysCredits,
    deployView && !replaying
      ? {
          view: deployView,
          onChange: (sel) => {
            deploySelection = sel;
          },
        }
      : undefined,
    // The ground the orders are about (pre-flight P6): the parsed map and the
    // same resolved tones the minimap paints with. The screen draws it only
    // when there are orders to read, and goes without it where the canvas has
    // no 2D context.
    { map, tones: opts.terrainTones },
    // Named sections and the image slot (GH-119). `briefingSections` returns
    // null -- the plain beats -- unless the sections still spell the briefing,
    // which a locale overlay translating `briefing` alone breaks on purpose.
    briefingLayout(mission),
    field
  );
  onDispose(() => loading.dispose());
  // GH-1394 slice 2 (D10): the deploy line, under the orders: the posture this run is played on, what it does to the grade and
  // the pay, and the one place besides the board to change it. A change rewrites the ledger key and starts this briefing again
  // (`req.restart`), so the mission the player deploys is the one the line names. The restart carries this run's amendments
  // (GH-1395 slice 2): `amendmentsForRun` judges them again on the new posture, so on Easier they drop. Not on the tutorial
  // (D12), a sandbox or a resumed run (its posture is the save's); read-only under `?fresh`, whose ledger is not the
  // campaign's (`deployPostureDeps`).
  // Frozen the moment Deploy is answered (`freezePostureLine`, below `loading.done()`): with an intro planned the screen, and
  // the line, stay up, and a change there would restart a mission that has started, unasked (review finding 2).
  let freezePostureLine = (): void => undefined;
  if (resumed === null && !replaying && posture.showsPosture(mission)) {
    const line = posture.posturePicker(posture.deployPostureDeps({ fresh: params.get('fresh') !== null, ledger, store: ledgerStore, restart: () => req.restart({ amendments: runAmendments }) }));
    (stage.querySelector('.rl-loading__orders') ?? stage.querySelector('.rl-loading__box'))?.append(line.el);
    onDispose(line.dispose);
    freezePostureLine = line.freeze;
  }
  // GH-1395 slice 2: "Amendments to the orders", under the orders (D11). Only where `amendmentOffer` allowed one (a pilot
  // mission, not the tutorial, not on Easier, open at boot) and never on a resumed run (its ids are the save's). A press
  // starts this briefing again on the new set (`req.restart`), as the posture line does, so the mission deployed is the one
  // the panel names; frozen the moment Deploy is answered (`freezeAmendments`, below `loading.done()`).
  let freezeAmendments = (): void => undefined;
  if (resumed === null && !replaying && amendmentRun.offer !== null) {
    const panel = posture.amendmentPanel({ offer: amendmentRun.offer, chosen: runAmendments, onChange: (next) => req.restart({ amendments: next }) });
    (stage.querySelector('.rl-loading__orders') ?? stage.querySelector('.rl-loading__box'))?.append(panel.el);
    onDispose(panel.dispose);
    freezeAmendments = panel.freeze;
  }
  // GH-1393: a resumed mission was briefed and deployed before it was saved: the screen stays up as the loading screen and answers itself.
  if (resumed !== null) loading.deployNow();
  if (startHandle.failed) noteOfflineCoins(); // known before the briefing was up
  // The one teardown that cannot wait for this function to return.
  //
  // `loading.done()` parks on the player's click for as long as they care to
  // read. A navigation that supersedes this boot aborts `req.signal` (the
  // router's `unmount()` aborts an in-flight mount, not just a mounted one) --
  // but the disposer it would run is the value this function has not returned
  // yet, so nothing would unpark the await and the mount would hang forever
  // holding a renderer. Disposing the screen from the signal rejects that
  // parked promise with an `AbortError`; the `catch` below does the rest.
  //
  // Registered with `once` so it is a single shot, and removed by the ordinary
  // teardown so a mission played to its end leaves nothing on the signal.
  onAbort(req.signal, () => loading.dispose());
  // Torn down on a throw like the mesh downloads above: on three the
  // renderer's disposer is already registered, and it only runs if something
  // runs `teardown()`.
  try {
    await renderer.init(stage);
  } catch (err) {
    teardown();
    throw err;
  }
  // D4 (snapshot S4 task 14): the dead before the restore point draw as settled wrecks. A no-op until the backend has it.
  if (settled?.rejoin?.path === 'snapshot') renderer.settleDead?.();
  // `ThreeRenderer` holds a WebGL context, a 4096 shadow map, every geometry
  // and material for the map, and a ResizeObserver on the canvas; its
  // teardown was registered where it was constructed, above, and loses the
  // context.
  if (req.signal.aborted) abandon('left while the renderer was starting');
  renderer.useEmitters(vfxEmitters as EmitterSpec[], paletteColor);
  // GH-954 W1: a spectator opens on Both sides (no veil, no draw gate); the watch strip's toggle changes it.
  if (spectating) renderer.setViewer('all');

  // No sprite sheets load any more (WP-A3.3): every unit and structure draws
  // a mesh, loaded above. The loading bar has nothing to count and reads
  // "ready" (`ui/loading.ts`).
  loading.total(0);

  // The briefing's ground, photographed (ruling L-2): the minimap's own call,
  // rows flipped as the minimap flips them. Every GLB the map stands was
  // awaited above, so the town is in the picture. Optional on `Renderer` and
  // null on anything it cannot do: the painted tiles simply stay.
  if (field) {
    try {
      // GH-943 P1 (T8): awaited. The node backends' photograph is async (a WebGPU readback is); the legacy one resolves at once.
      const shot = (await (renderer.captureGroundAlbedoAsync?.(BRIEFING_GROUND_PX) ?? renderer.captureGroundAlbedo?.(BRIEFING_GROUND_PX))) ?? null;
      if (shot) loading.setGroundPhoto(new ImageData(flipRows(shot.data, shot.width, shot.height), shot.width, shot.height));
    } catch (err) {
      console.warn('briefing: the ground photograph failed; the painted ground stays', err);
    }
    // The photograph can take frames on the node backends: a navigation that superseded this boot meanwhile ends it here.
    if (req.signal.aborted) abandon('left while the ground was photographed');
  }

  /**
   * The picture each unit type shows in the HUD's selection cluster, card and
   * dock (GH-153): its Blender portrait (`unitIcon`), resolved from the
   * bundle with no fetch. A type with none has no picture and the HUD draws
   * its role mark on the reserved hatch -- `civilians` is the one shipped
   * type in that position, and a click-select can reach it. (A sprite-sheet
   * frame was the fallback until the sheets were retired, WP-A3.3.)
   */
  const portraits: Record<string, string> = {};
  /** Which ids in `portraits` above came from `unitIcon` (a Blender portrait
   *  or a cropped icon) rather than a whole sheet frame -- read by the HUD and
   *  the dock to set `data-icon`. */
  const portraitIcons = new Set<string>();
  /** The HUD selection chip's picture where it differs from `portraits`: a
   *  figure team's ONE lead figure (GH-153; the lead's call, 2 Oct -- at
   *  <= 48 px a team shows one man). Every larger slot reads `portraits`. */
  const chipPortraits: Record<string, string> = {};

  for (const id of portraitIds()) {
    const full = unitIcon(id, 'full');
    if (full === null) continue;
    portraits[id] = full.url;
    portraitIcons.add(id);
    const chip = unitIcon(id, 'chip');
    if (chip !== null && chip.url !== full.url) chipPortraits[id] = chip.url;
  }

  // The buildables, now that the blocking meshes are in. Deliberately NOT
  // awaited: these are meshes for units the player MIGHT build, and the whole
  // point of deferring them is that the mission starts without them.
  //
  // This line sits BETWEEN the two waits on purpose. Started any earlier it
  // would compete with the blocking meshes and delay the mission for
  // everyone, including a player who never builds anything.
  // Started any later it would begin only when `loading.done()` returns, which
  // for a mission with a briefing is the moment the player clicks Begin --
  // throwing away the one stretch of wall-clock time in the whole boot where
  // the human is reading and the network is idle.
  for (const id of meshDeferred) ensureUnitMesh(id, true);

  // Waits for the player when there are orders to read; resolves at once when
  // there are none, which is every sandbox and the tutorial.
  //
  // The one await in this function that can park indefinitely, so it is the
  // one with a catch: the signal listener above disposes the screen when this
  // boot is superseded, which rejects this promise with an `AbortError` rather
  // than leaving the mount hanging. Anything else that comes out of here is a
  // genuine boot failure and is rethrown untouched -- after the teardown, so a
  // failed boot does not strand a renderer either.
  //
  // H3: a mission with a briefing keeps the screen through `done()`, so the
  // briefing -> battlefield transition can fold it away over the first world
  // frames (`ui/mission-intro.ts`). Nobody else gets one, and for them this
  // is today's cut exactly: a sandbox (an instrument, and every gated golden
  // scenario), a network room (its frames are the clock, R33, and nothing may
  // hold them), a mission a tutorial teaches (its steps start on the first
  // frame; ruling: no camera ease, so no intro at all), and a mission whose
  // screen did not hold (no briefing). Decided here, before the await,
  // because `keep` is what the deploy click obeys.
  const isTutorialMission = Object.values(tutorials as Record<string, { mission: string } | undefined>).some((tt) => tt?.mission === missionId);
  const introPlanned = introPlan({
    hasBriefing: briefingHoldsDeployment(briefing),
    sandbox: mission === undefined,
    room: inRoom || netConfig !== null,
    tutorial: isTutorialMission,
    reduced: prefersReducedMotion(),
    resumed: resumed !== null || replaying,
  });
  try {
    await loading.done({ keep: introPlanned !== null });
  } catch (err) {
    teardown();
    throw err;
  }
  // Deploy is answered: the posture line takes no more changes (GH-1394 slice 2). In the same task as the resolve, so no click
  // can land between the two.
  freezePostureLine();
  // Deploy is answered: the amendments panel takes no more presses (GH-1395 slice 2). In the same task as the resolve, so no
  // click can land between the two.
  freezeAmendments();
  if (req.signal.aborted) abandon('left before deploy');

  // The mission starts HERE, after the player has answered the deploy screen
  // (plan R-5). It used to be built four hundred lines up, before that screen
  // existed, which is why no choice made on it could reach the map. After the
  // abandon check rather than before it: a boot the player has already left
  // must not spawn a force into a sim that is being torn down, and `abandon`
  // reads nothing the runtime owns.
  //
  // `deployedLedger` is the one place the choice meets the sim. It hands the
  // runtime a shallow copy of `ledger` whose roster pool is PERMUTED so the
  // spawner's first-of-type draw takes the chosen bodies -- never filtered
  // (R-3), so a benched veteran stays in the runtime's pool and comes back
  // out of `checkEnd` unchanged. `ledger` itself is untouched: the debrief and
  // the victory write read it as the roster this mission was sent in with,
  // and a player who quits after deploying leaves the save exactly as it was.
  //
  // `startMission` (`mission-start.ts`) also RE-SEEDS the renderer
  // (`renderer.reseed()`), and that is not optional: `renderer.init()` above
  // ran on a sim with no units in it yet, and without it the whole force drew
  // at world (0, 0) until tick 1, every vehicle threw a dust burst as it
  // lerped out, and the map stayed under full shroud until tick 3. The sandbox branch
  // spawns before `init()` and needs none of this.
  //
  // Wrapped like the await above it: this used to throw before the renderer
  // existed, and now runs after it, so a malformed mission must not strand one.
  // GH-464: the player's orders since mission start, for a Bug note's replay
  // (spec §4.3). In memory only, and only for a mission: a sandbox has no
  // start a replay could rebuild.
  const replayLog = new ReplayRecorder();
  // GH-1393: what this mission was started from, kept for Save and quit (`startInputsJson`); set once the mission has started.
  let startInputs: ReturnType<typeof SaveKit.startInputsJson> | null = null;
  /** GH-2104: this mission's own command log for the replay viewer (`net/mission-recording.ts`), begun once the mission has started. A new
   *  mission played from tick 0 and no other: never a resumed one, the tutorial, a sandbox or a replay (a replay is not recorded again). */
  let missionRec: InstanceType<typeof SaveKit.MissionRecording> | null = null;
  // The save library, loaded on demand. Without it (a chunk that will not load) the mission plays and Save and quit is not offered.
  // GH-2104: a replay saves nothing and records nothing, so it has no use for the kit.
  const sk: typeof SaveKit | null = resumeKit ?? (resolvedMission && !replaying ? await saveKit().catch(() => null) : null);
  // `abandon`, never a bare `() => undefined`: the renderer, its canvas, the transport and the loading screen all exist by now, and the
  // router runs the disposer a stale mount returns rather than tearing down for it, so a no-op here kept them all (WebGL context included).
  if (req.signal.aborted) abandon('left while the save kit loaded');
  // GH-1417 S2: a room waits for its word filter. The load never rejects; a failure is logged by the gate, and the match plays on
  // with its received lines hidden and its typed names read as the fallback name. The wait gives way to a leave (CR1) and to a hung
  // chunk after `CHAT_FILTER_WAIT_MS` (CR7): the match then starts on the same fallback, and the load runs on; when it lands the inbox
  // delivers its held lines, and what draws a name next reads its label (`seatName` is asked at each draw, never kept): the status
  // line and new chat lines; the scoreboard, its advisor chip and the points panel at their next update, which repaints on a changed
  // name (CR9). A feed line already posted, and the chat's mute button until the chat opens or the inbox changes, keep the fallback they drew.
  if (chatFilterLoad !== null) await rk().untilLoadedOrAborted(chatFilterLoad, req.signal);
  if (req.signal.aborted) abandon('left while the chat filter loaded');
  if (resolvedMission) {
    // GH-298 (officers S7): the officer this run was sent in with. The deploy screen offers none yet (officers S10), so today only
    // a save or a replay can carry one, and the runtime it is restored onto must be built with him.
    const officer = replay !== undefined ? replay.inputs.officer : (resumed?.inputs.officer ?? null);
    try {
      // One ledger for the runtime and the loadout (GH-254), so the roster
      // draw telemetry reports can never read a different pool than the one
      // the spawner drew from.
      const sentLedger = deployedLedger(ledger, deploySelection);
      runtime = startMission(sim, resolvedMission, {
        // GH-1360 S3b: a shipped mission's starting force stands in the assembly layout (`start_layout`).
        startLayout: compileFormation(assemblyLayout as unknown as FormationJson),
        // GH-18 B2 (the lead, 20 Dec, Q2): surrender is on in every campaign mission, the tutorial included.
        surrender: true,
        typeIdOf: (id) => {
          const t = typeOf.get(id);
          if (t === undefined) throw new Error(`mission references unknown unit ${id}`);
          return t;
        },
        markers: map.markers,
        zones: map.zones,
        roadMask: roadMaskOf(map),
        tunnels: tunnelRoutes,
        ledger: sentLedger,
        loaned: loanedForce,
        loanedReinforce,
        officer,
        unitInfo: (id) => {
          const u = (units as Record<string, (typeof units)[keyof typeof units] | undefined>)[id];
          if (!u || u.faction !== 'kdf') return null;
          return {
            logistics: u.cost.logistics,
            buildTimeS: 'build_time_s' in u.cost ? u.cost.build_time_s : 20,
            // What the unit takes of the side's population cap (GH-183); the schema default is 1.
            population: 'population' in u.cost ? u.cost.population : 1,
            unlock: kdfUnlockGate(u, boughtUnits),
            // GH-277 forward camp: read only by a production work whose `production.roles` limits its line.
            role: u.role,
          };
        },
      }, renderer);
      // Everything `startMission` consumed, so a replay can rebuild it. The
      // cast: TypeScript narrows `deploySelection` to its initial null, since
      // it is assigned only inside the deploy screen's callback.
      const picks = deploySelection as DeploySelection | null;
      // GH-1395 slice 2 (D10): the amendment ids are a start input, so Save and quit carries them and a resume rebuilds the amended mission.
      startInputs = sk?.startInputsJson({ ledger, tiers: bootKit, picks: branchPicks, unlocks: boughtUnits, deploy: picks === null ? null : picks.chosen, amendments: runAmendments, officer }) ?? null;
      // GH-2104: the same descriptor, plus the sim's seed and this build, is the header of the replay of this mission.
      if (sk !== null && startInputs !== null && typeof startInputs === 'object' && !Array.isArray(startInputs) && resumed === null && !replaying && !isTutorialMission) {
        missionRec = new sk.MissionRecording({ build: `${__APP_BUILD__}+${__APP_COMMIT__}`, missionId: resolvedMission.id, seed: SIM_SEED, start: startInputs, sim, runtime });
      }
      if (resumed !== null && sk !== null) {
        // The world stands at tick 0, built as for a new mission. The save is written onto it, proved (sim hash and runtime digest equal
        // the saved ones) before a tick runs, and the renderer is re-seeded from it. A refusal leaves this sim half-written: it is dropped.
        const r = sk.restoreMission(resumed.prepared, { sim, runtime });
        if (!r.ok) {
          sk.noteResumeProblem('failed');
          teardown();
          req.navigate(routes.campaign(), { replace: true });
          return () => undefined;
        }
        sk.clearResumeProblem();
        renderer.reseed();
        renderer.settleDead?.();
        // The app's own bookkeeping, which no snapshot holds: the debrief and the victory write are built from it.
        const sh = resumed.shell;
        Object.assign(missionLog, sh.log);
        deductions.push(...sh.deductions);
        lostThisMission.push(...sh.lost);
        for (const reason of sh.narratedRoe) narratedRoeReasons.add(reason);
        evacuatedSoFar = sh.evacuated;
        deadlinesWarned = new Set(sh.deadlinesWarned);
        limitWarned = sh.limitWarned;
        stall = stallStart(sim.tickCount);
      }
      // GH-1393: NOT begun on a resumed mission, on purpose. A replay is the start plus every order from tick 0; the save holds the world, not the
      // orders that made it, so a log begun at the saved tick would replay a different battle under this one's name. The Bug note offers no replay
      // there (`replayLog.available` is false) and says nothing else is lost (`feedback/replay.test.ts`; `docs/agent-notes/sim-and-orders.md`).
      if (resumed === null && !replaying) replayLog.begin({
        mission: resolvedMission.id,
        build: __APP_BUILD__,
        ...(__APP_COMMIT__ === '' ? {} : { commit: __APP_COMMIT__ }),
        seed: SIM_SEED,
        ledger: sentLedger,
        tiers: bootKit,
        // GH-1384: only once branching is open; closed, the replay start is dev's (`replayStartPicks`).
        ...replayStartPicks(branchPicks),
        unlocks: [...boughtUnits],
        deploy: picks === null ? null : [...picks.chosen],
        // GH-1395 slice 2 (D10): the replay rebuilds the amended mission, not the plain one under its name.
        ...(runAmendments.length > 0 ? { amendments: [...runAmendments] } : {}),
      });
      // Read after `startMission` has spawned the force: living side-0 units
      // by type, and how many the placements drew from the roster (R-3, R-4).
      // Only when telemetry is on -- the no-op does no work -- and a throw
      // here (a hand-edited roster entry) drops the loadout, never the
      // mission: this sits inside the boot's own try, whose catch tears down.
      // GH-2104: a replay is no mission started: it tells telemetry nothing.
      const telOn = !replaying && telemetry() !== NOOP_TELEMETRY;
      let loadout: Loadout | undefined;
      if (telOn) {
        try {
          loadout = startLoadout(
            { count: sim.entityCount, side: sim.state.side, alive: sim.state.alive, typeIdx: sim.state.typeIdx, typeId: (k) => sim.unitTypes[k]?.id },
            sentLedger['roster.surviving_units'],
            resolvedMission.starting_force
          );
        } catch {
          loadout = undefined;
        }
      }
      // GH-2104: a replay is no mission started, and no telemetry session is opened for it (the Worker would count a run nobody played).
      if (!replaying) {
        const missionTel: MissionTelemetry = telemetry().missionStarted(
          resolvedMission.id,
          (ledger['campaign.mission_results'] ?? {})[resolvedMission.id] !== undefined,
          (): RuntimeView => ({
            tick: sim.tickCount,
            result: runtime?.result ?? 'ongoing',
            defeatCause: runtime?.defeatCause,
            roe: runtime?.roeScore ?? 0,
            fielded: runtime?.fieldedCount ?? 0,
            lost: Object.values(runtime?.lostByType() ?? {}).reduce((a, b) => a + b, 0),
            objectives: runtime?.objectiveList ?? [],
          }),
          loadout
        );
        onDispose(() => missionTel.end());
        missionTelemetry = missionTel;
        // The account the player walks in with (R-5).
        if (telOn && ledgerStore.available) telemetry().account('mission_start', ledgerStore.readAccount(), { mission: resolvedMission.id });
      }
    } catch (err) {
      teardown();
      throw err;
    }
  }

  // The art the game may still need but nobody is waiting for starts two
  // frames after deploy, so the first picture the player sees is not
  // competing with it. Deliberately after `loading.done()`, not between the
  // two waits like the deferred unit meshes: a briefing is read for seconds,
  // so nothing is lost by waiting.
  const afterFirstFrame: Array<() => void> = [];
  // GH-2190 (the lead's ruling, 20 Dec): the wreck meshes no longer load here. Each type's loads at the first hit on it (or its
  // first death, for a building killed from untouched), and a dead building keeps its standing clone under the cloud until it
  // lands. A type nobody hits never loads its wreck, which is the memory this saves. Handed over at once: a hit can come on the
  // first tick.
  three.deferBuildingWreckMeshes(meshPlan.buildings, wreckMeshLoader);
  // GH-748: the fire-support aircraft -- the Peten gunship over a barrage and
  // the strike jet over an air strike. Not units, so not in the roster plan.
  // 1.8 MiB together, fetched on every boot (the sandbox included, which
  // `pnpm support:capture` drives), but only after the first frame: no call
  // can be made before it. Fails soft: a call then flies what loaded.
  afterFirstFrame.push(() => {
    three
      .loadSupportAircraftMeshes(vehicleMeshUrl('heli_peten_gunship', MISSION_UNIT_PICTURES), meshUrl(VFX_MESHES.strikeJet))
      .catch((err: unknown) => console.error('support aircraft meshes failed to load', err));
  });
  /** H3: with an intro, the batch starts when the intro ENDS instead (the
   *  mock measured it landing inside the fold as a 287 ms stall), from
   *  `endIntro` below; once either way, and never into a disposed boot. */
  let deferredArtStarted = false;
  const startDeferredArt = (): void => {
    if (disposed || deferredArtStarted) return;
    deferredArtStarted = true;
    for (const start of afterFirstFrame) start();
  };
  if (afterFirstFrame.length > 0 && introPlanned === null) {
    // Guarded at BOTH hops, and neither is the frame loop. These two callbacks
    // are scheduled on their own, are not the `rafId` the disposer cancels, and
    // fire whether or not the battlefield is still there -- so a player who
    // leaves within two frames of deploying would otherwise start the whole
    // deferred art batch against a renderer that has just been disposed.
    requestAnimationFrame(() => {
      if (disposed) return;
      requestAnimationFrame(() => {
        if (disposed) return;
        startDeferredArt();
      });
    });
  }

  /** The runtime's objective list with each active evacuation's tally and
   *  refuge folded in (GH-279, `evacuation.ts`). What the strip, the tracker
   *  and the pause list read. NOT what `objectiveZonesFor` reads: the refuge
   *  is never drawn in the 3D world (the lead's ruling). */
  // GH-345: objectives authored `clock: false` (First Light's relief hold)
  // keep their countdown out of the strip; read once, it is mission data.
  const clockless = clocklessObjectives(
    (mission?.objectives ?? []) as readonly { id: string; clock?: boolean }[]
  );
  const liveObjectives = () =>
    runtime
      ? withoutHiddenClocks(
          withOutsideCounts(
            withEvacuationProgress(withCollateralProgress(runtime.objectiveList), evacTargets, evacuatedSoFar, refugeAt),
            map.zones,
            (zone) => unitsJustOutside(sim.state, sim.entityCount, zone)
          ),
          clockless
        )
      : [];
  const getMission = (): MissionView | null =>
    runtime && mission
      ? {
          name: mission.name ?? mission.id,
          objectives: liveObjectives(),
          result: runtime.result,
          campaign: campaignSummary(ledger),
          roe: runtime.roeScore,
          // Structured rather than the prose line this used to be: the strip
          // stamps logistics and intel as separate fields with their own
          // glyphs, and a renderer that has to split a sentence back apart is
          // how the two drift.
          logistics: mission.resources ? runtime.logistics : undefined,
          logisticsRate: mission.resources?.logistics_rate_per_min,
          income,
          intel: mission.resources ? runtime.intel : undefined,
          intelLastEarn: intelMoments?.lastEarn(sim.tickCount) ?? undefined,
          // The story voice's closing line (GDD §11) -- read straight off the
          // mission JSON, like `name`/`briefing` already are. The sim never
          // sees this field either (`mission.ts`'s own doc comment).
          aftermath: mission.aftermath,
          // GH-540: the strip's last-minute countdown reads this (`limitClock`).
          limitTicksLeft: runtime.timeLimitTicksLeft,
        }
      : null;
  // Wall-clock pacing, not sim pacing: this multiplies how much real time the
  // accumulator is fed, never the tick itself (invariant 1 — the sim is 20 Hz
  // whatever this says, and a replay at 2x produces the same state hash).
  let gameSpeed = 1;
  // GH-3313: a sim or render step that throws ends the mission on this page (`mission-stop.ts`): the loop stops, play is
  // held, and the boot-failure card says so. Missions and free play only: a match, a spectated game and a replay behave as
  // before. The closures name things built further down; they run only from the frame loop, after all of it exists.
  let missionErrorCard: HTMLElement | null = null;
  const missionError = missionStop({
    covers: errorStopCovers({ online: !transport.local, versus: versusRoom, watching }),
    report: (err) => reportUncaught(err),
    stopFrames: () => cancelAnimationFrame(rafId),
    holdPlay: () => {
      gameSpeed = 0;
      closeOpenDialog();
      pauseHandle?.close();
      pauseHandle = null;
      audio.setPaused(true);
      hud.paintSpeed();
    },
    showCard: () => {
      // A lost graphics context already has its card up: one card, not two.
      if (contextCard !== null) return;
      missionErrorCard = mountInterrupted(document.body, routes.menu(), undefined, 'stopped');
    },
    disposed: () => disposed,
  });
  onDispose(() => {
    missionErrorCard?.remove();
    missionErrorCard = null;
  });
  // PA-07: the held beat between the mission's end and the report. While it
  // is set the tick accumulator is held (the mission has ended; the sim is
  // never slowed and never ticked by the beat), the renderer's presentation
  // time eases down and the camera eases to the deciding ground
  // (`ui/outcome-beat.ts`). Cleared when the moment hands over.
  let beat: { t0: number; reduced: boolean; from: BeatCamera; focus: { x: number; y: number } | null } | null = null;
  /** H3: the briefing -> battlefield transition while it runs (started after
   *  the first world frame, below); null before, after, and for every boot
   *  that has none. While set it HOLDS the tick accumulator, like `beat`. */
  let intro: IntroRun | null = null;
  /** Where the intro's camera starts and lands; null when it does not move. */
  let introCam: { start: IntroCamera; end: IntroCamera } | null = null;
  /**
   * End the intro, once, synchronously: the DOM end state (screen gone, panes
   * shown, the reveal run if it had not), the camera at its landing pose, the
   * clock released with no backlog, and the deferred art batch started.
   * Called by the frame loop when the hold runs out, by a skip input, and by
   * `__lions.step`/`goto`/`sel` before they do anything -- never by a timer,
   * so the golden gate's frozen loop cannot have its framing overwritten.
   */
  const endIntro = (): void => {
    const run = intro;
    if (run === null) return;
    intro = null;
    run.finish();
    if (introCam !== null) {
      renderer.camera.x = introCam.end.x;
      renderer.camera.y = introCam.end.y;
      renderer.camera.zoom = introCam.end.zoom;
      introCam = null;
    }
    // The clock starts now: nothing the hold kept is replayed.
    clock.acc = 0;
    clock.last = performance.now();
    startDeferredArt();
  };
  // BattleAudio keeps `muted` private and reports the new state from
  // `toggle()`, so the strip's chip reads this mirror rather than the mixer.
  // Seeded from the mixer rather than `false`: the mute is remembered across
  // screens now, so a mission opened muted must paint its chip muted.
  let audioMuted = audio.isMuted();

  // --- the five orders, once ------------------------------------------------
  //
  // GH-153's order row draws a button per verb, and the ticket's requirement is
  // that the button "dispatches the same intents as the keys in intents.ts".
  // The way to make that true rather than merely intended is for there to be
  // ONE function per verb: the keydown listener below calls these, and the HUD
  // is handed the same object. There is no second implementation to drift.
  //
  // Every body reads state declared further down this function (`intentWorld`,
  // `dispatch`, `lastCursor`, `production`). That is safe and deliberate: all
  // of them run from a listener, long after main() has finished initialising,
  // so no temporal dead zone is ever entered — and the alternative, moving the
  // HUD's construction below the input block, would put the loading screen's
  // successor on screen after the pointer handlers instead of before them.
  /** The armed order waiting for a click on the map, if any. Only the
   *  point-targeted orders can be armed (Unload only with a loaded air carrier selected, GH-698). */
  let armedOrder: 'attackMove' | 'move' | 'smoke' | 'patrol' | 'unload' | 'breach' | null = null;
  // GH-3031 slice 4: the Breach button. `breachOffered` is the boot's (`&breach`, a Free play only: no shipped mission
  // and no room offers the breach); `breachRoomOpen` is the room's own gate, asked again at the click, so a closed room
  // prints its line and sends nothing even if the button were ever shown there.
  const breachRoomOpen = breachOpenIn(netConfig?.mode);
  const breachWorld = simBreachWorld(sim, me, (wx, wy) => renderer.isVisible(wx, wy));
  const breachInterrupted = createBreachWatch(sim, me);
  const breachSight: BreachSight = {
    viewer: me,
    side: (id) => sim.state.side[id],
    pos: (id) => ({ x: fx.toNumber(sim.state.posX[id]), y: fx.toNumber(sim.state.posY[id]) }),
    isVisible: (x, y) => renderer.isVisible(x, y),
  };
  /**
   * What the mission will take off Conduct for breaching structure `s`, for the line beside the armed cursor.
   *
   * NOT WIRED: the sim has no public read of it. `MissionRuntime.step` works the price out privately when the
   * `structureBreached` event arrives, from the structure type's penalty, the mission's multiplier and its raze
   * exemptions, and the app must not keep a second copy of that rule. Until the runtime exposes it (a read such as
   * `MissionRuntime.breachCostOf(structure)`, a sim change) this is 0 and the line reads as the bare word. That is the
   * true price wherever the button can show today: a Free play has no mission runtime and no Conduct at all.
   */
  const breachCostOf: (structure: number) => number = () => 0;
  /** The armed breach's line is on the cursor tooltip (the works preview's own element; the two are never armed together). */
  let breachTipOn = false;
  /** The armed patrol's walkers and the points placed so far (Lane A mock, Q7). Read only
   *  while `armedOrder === 'patrol'`; `orders.patrol` writes a fresh one on every arm. */
  let patrolDraft: PatrolDraft | null = null;
  const myLiving = (): number[] =>
    renderer.selection.filter((i) => isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1);
  /** GH-859 P1a: formations are off in a versus room until P1b -- the one predicate (`net/versus-formations.ts`),
   *  read by the HUD's row, the arming and the click's resolver alike. */
  const formationsOpen = (): boolean => formationsOpenIn(netConfig?.mode, undefined, netConfig?.map, roomKindOf(netConfig));
  /** GH-859: why `formationsOpen()` is false, for the HUD row and the order note (a room kind its map's rules file closes says so). */
  const formationClosedNow = () => formationClosedReason(netConfig?.map, roomKindOf(netConfig));
  /** Who a formation order is handed: the selected own living, less any unit inside a building, aboard a carrier or
   *  below ground (the sim leaves those out at accept time, so leaving them out here keeps `min_members` honest). */
  const formationOrderIds = (): number[] =>
    formationIds(
      myLiving(),
      (i) => sim.state.garrisonedIn[i] >= 0,
      (i) => sim.state.carriedBy[i] >= 0,
      (i) => sim.state.tunnelIn[i] >= 0,
      (i) => sim.state.routed[i] === 1
    );
  /** The mark an order leaves on the field: none while the room is paused,
   *  when the order waits and nothing was ordered (N1b lead ruling M-4). */
  const orderMarker = (x: number, y: number): void => {
    if (room === null || !ordersWait(room.status())) renderer.addOrderMarker(x, y);
  };
  /**
   * The three verbs `intents.ts` resolves, through one call.
   *
   * The three keydown branches this replaces each passed stub predicates for
   * the fields their own verb ignores (`g` passed `canSmoke: () => false`).
   * Passing the real ones for all three is behaviourally identical —
   * `resolveKeyVerb` reads only the fields its verb needs — and removes three
   * chances to stub the wrong one.
   */
  const runVerb = (verb: 'mount' | 'dismount' | 'smoke', at?: { x: number; y: number }, atPoint = false): void => {
    const w = at ?? renderer.screenToWorld(lastCursor.x, lastCursor.y);
    const res = resolveKeyVerb(intentWorld, verb, {
      ids: myLiving(),
      x: w.x,
      y: w.y,
      // GH-707: a carrier whose seats are for the wounded alone is never a squad's mount.
      isCarrier: (i) => isMountCarrier(sim.unitTypes[sim.state.typeIdx[i]]),
      canEmbark: (i) => sim.unitTypes[sim.state.typeIdx[i]].canEmbark,
      canSmoke: (i) => sim.unitTypes[sim.state.typeIdx[i]].canSmoke,
      passengerCount: (i) => sim.passengerCount(i),
      isAirCarrier: (i) => sim.unitTypes[sim.state.typeIdx[i]].isAirCarrier,
      atPoint,
    });
    for (const intent of res.intents) dispatch(intent);
    if (res.note) hud.note(res.note.text, res.note.tone);
    if (res.marker) orderMarker(w.x, w.y);
  };
  /**
   * Arm (or disarm) a point-targeted order.
   *
   * Attack-move and smoke both need a PLACE, and a button has none — so
   * clicking one lights it lime and the next left click on the map spends it.
   * Without this the Smoke button lays its screen where the pointer is, which
   * after a click on the button is the button: measured on
   * `?sandbox=beit_sahwan_outskirts`, `f` at the cursor and the Smoke button
   * two seconds apart put the screen 1.3 tiles apart, the second one under the
   * HUD. The wireframe draws Smoke lime with a lone Namer selected and nothing
   * laid, which is this state.
   *
   * The KEYS are unchanged: `f` still quick-casts at the cursor, because a
   * hand already on the mouse has a place and does not need a mode. Both paths
   * end in the same `runVerb('smoke', …)` call, so what differs between a
   * button and its key is where the point comes from and nothing else.
   */
  const armOrder = (id: 'attackMove' | 'move' | 'smoke' | 'patrol' | 'unload' | 'breach'): void => {
    armedOrder = armedOrder === id ? null : id;
    if (armedOrder !== 'patrol') patrolDraft = null;
    // Two armed modes cannot both own the next click. Arming an order disarms
    // a fire-support call, and production's onArm does the reverse.
    if (armedOrder !== null && (armedSupport !== null || armedWorks !== null)) {
      armedSupport = null;
      armedWorks = null;
      production?.setArmed(null);
    }
    // F4: and an armed Set rally (the dock's `onArmRally` nulls `armedRally`).
    if (armedOrder !== null) production?.setRallyArmed(null);
    // GH-859 P1a: and an armed formation (it owns the next click too).
    if (armedOrder !== null) formationArming.disarm();
  };
  const orders: OrderHandlers = {
    attackMove: () => armOrder('attackMove'),
    // L1 reopened: the plain move. Armed like attack-move and smoke (a button
    // has no place to send anyone), but the KEY needs a selection to be worth
    // arming at all -- with none it says so instead of lighting a mode that
    // would refuse its own click.
    move: () => {
      if (armedOrder !== 'move' && myLiving().length === 0) {
        hud.note(t('intent.move.noSelection'), 'mute');
        return;
      }
      armOrder('move');
      if (armedOrder === 'move') hud.note(t('intent.move.armed'), 'info');
    },
    // Own side and not `myLiving()`: this is the pre-existing `h` binding
    // moved, not rewritten, and a dead unit's halt is a no-op in the sim.
    halt: () => {
      const mine = renderer.selection.filter((i) => isOwnSide(sim.state.side[i], me));
      // The sim's halt ejects a garrisoned unit; a unit inside is already
      // holding, so H never empties a building (ruling 2026-10-11).
      const outside = haltTargets(mine, (i) => sim.state.garrisonedIn[i] >= 0);
      if (outside.length) dispatch({ kind: 'halt', ids: outside });
      const none = haltNote(mine.length, outside.length);
      if (none) hud.note(none.text, none.tone);
    },
    // Lane A mock (Q6-Q11, the lead, 22 Oct): P or the row's Patrol button arms it, with point 1
    // fixed where the selection stands; pressing it again while armed puts it down. Nobody free
    // to walk (nothing selected, or all inside a building or a carrier): a note, nothing armed.
    patrol: () => {
      if (armedOrder === 'patrol') {
        armOrder('patrol');
        hud.note(t('intent.patrol.cancelled'), 'info');
        return;
      }
      const begun = beginPatrol(
        myLiving(),
        (i) => ({ x: fx.toNumber(sim.state.posX[i]), y: fx.toNumber(sim.state.posY[i]) }),
        intentWorld,
        (i) => sim.state.carriedBy[i] >= 0
      );
      if (typeof begun === 'string') {
        hud.note(t(begun === 'noSelection' ? 'intent.patrol.noSelection' : 'intent.patrol.nobodyFree'), 'mute');
        return;
      }
      armOrder('patrol');
      patrolDraft = begun;
      hud.note(t('intent.patrol.armed', { max: MAX_PATROL_WAYPOINTS }), 'info');
    },
    smoke: () => armOrder('smoke'),
    load: () => runVerb('mount'),
    // GH-698 unload-at-point: with a loaded air carrier selected, U or the Unload button ARMS, and the
    // next click on the map is where it lands to unload (the armed branch of the pointerup handler).
    // Pressed again while armed, it is today's unload, where each carrier is. With no loaded air
    // carrier it acts at once, as it always has. Key and button stay one call (GH-153).
    unload: () => {
      const airLoaded = myLiving().some((i) => sim.unitTypes[sim.state.typeIdx[i]].isAirCarrier && sim.passengerCount(i) > 0);
      const press = unloadPress(armedOrder === 'unload', airLoaded);
      if (press === 'arm') {
        armOrder('unload');
        hud.note(t('intent.unload.armed'), 'info');
        return;
      }
      if (press === 'disarmAndUnload') armOrder('unload');
      runVerb('dismount');
    },
  };

  // Task 6: Escape's target. Declared before `hud` so `isPaused` below closes
  // over it trivially; `pause`/`resume` (which need `hud.paintSpeed()`) are
  // defined just after the Hud exists.
  let paused = false;
  /** A room's pause in force, by either seat (N1b task 8): read off the
   *  transport's status each frame, never set by Escape -- in a match the room
   *  is the clock (R33), and the local `paused` above stays false. Always
   *  false in single-player. */
  let roomPaused = false;
  let pauseHandle: { close: Disposer } | null = null;
  // Fix round 1: set the moment `showEndScreen` shows (below, at the
  // `missionEnd` event) and read by `case 'pause':` -- Escape must do
  // nothing once the mission is over, win or lose, rather than open a menu
  // for an attempt that no longer exists.
  let missionEnded = false;
  /** A versus match's result, once its sim decided it on a hash tick (N1b
   *  task 10), with that tick: the frame loop steps no more from then on, and
   *  the tick is what this seat reports to the room as `over` (L-1). */
  let matchDecided: LocalDecision | null = null;
  /** The match-over panel's disposer while it is up. Like `missionEnded`,
   *  it stops Escape opening the pause menu (R-B11). */
  let netEnd: Disposer | null = null;

  // Task 6: the in-mission objective tracker -- the strip's own `+N` control
  // is the only caller of `openObjectives`. One `objectivesPanel`, mounted
  // lazily on `document.body` (not the stage: like the HUD and the minimap,
  // it has to survive a soft leave on its own, hence the disposer registered
  // the moment it exists) the first time this runs, and toggled open/closed
  // on every call after that -- `hud.ts`'s own doc comment on
  // `openObjectives` describes exactly this shape. Declared before `hud` for
  // the same reason `orders` above references `dispatch` (declared far later
  // in this same function): the closures only RUN on a later click or a
  // later `missionEnd`, long after every `const` below them has initialized.
  //
  // Fix round 1 (task 6 review, I1/I2): the popover had no reliable keyboard
  // dismiss path -- Escape opened the Pause menu ON TOP of it instead of
  // closing it (`isDialogOpen()` does not know about `.rl-obj-panel--tracker`),
  // and the only other way to close it, clicking `.rl-strip__more` again,
  // sits inside `stripBody`, which loses focus every ~250 ms to `renderStrip`'s
  // own 4 Hz rebuild. `closeObjectives` is the ONE function both the second
  // strip click and the popover's own close button (`onClose` below) now
  // call, so there is exactly one way this state ever goes false. It was
  // also never torn down at mission end, unlike `pauseHandle` -- left open,
  // it rendered over the victory/defeat panel, and once every objective
  // resolved the strip's own button vanished and nothing could close it.
  let objectivesHandle: { el: HTMLElement; refresh(): void; dispose: Disposer } | null = null;
  let objectivesOpen = false;
  // Task 8 (R-9, P19): a fourth overlay `focusTrap` closes, and the one whose
  // wiring point is NOT "at mount" -- `objectivesHandle` above is built once
  // and toggled with `.hidden` from then on, so a trap installed alongside
  // it would stay live (and keep capturing Tab) for the rest of the mission
  // after the tracker's first open. Installed in `openObjectives`, disposed
  // in `closeObjectives`, so it exists only while the panel is actually
  // visible -- and the `onDispose` below is a safety net for a soft leave
  // that tears the whole battlefield down while the tracker happens to be
  // open, so this `window` listener can never outlive the mission that
  // created it.
  let objectivesTrapDispose: Disposer | null = null;
  onDispose(() => objectivesTrapDispose?.());
  const closeObjectives = (): void => {
    if (!objectivesOpen) return;
    objectivesOpen = false;
    if (objectivesHandle) objectivesHandle.el.hidden = true;
    hud.setObjectivesOpen(false);
    objectivesTrapDispose?.();
    objectivesTrapDispose = null;
  };
  const openObjectives = (): void => {
    if (!objectivesHandle) {
      objectivesHandle = objectivesPanel(document.body, {
        // A closure, not a snapshot, exactly like `rosterEntryOf` below --
        // `runtime` does not exist yet on every path this function can run.
        rows: liveObjectives,
        paysCredits,
        onClose: closeObjectives,
        // The refuge button on an active evacuation (GH-279): the camera,
        // like the jump key, and the refuge ring on where it lands
        // (`ui/refuge-ping.ts`; three draws it, Pixi has none).
        onJump: refugeJump(renderer.camera, (x, y) => renderer.pingRefuge?.(x, y)),
      });
      objectivesHandle.el.classList.add('rl-obj-panel--tracker');
      objectivesHandle.el.hidden = true;
      onDispose(() => objectivesHandle?.dispose());
    }
    if (objectivesOpen) {
      closeObjectives();
      return;
    }
    objectivesOpen = true;
    objectivesHandle.el.hidden = false;
    objectivesTrapDispose = focusTrap(objectivesHandle.el);
    // Refreshed on the way IN, not the way out -- a closed tracker never
    // paints again until it is reopened, and the tick loop below only calls
    // `refresh()` again while `objectivesOpen` stays true.
    objectivesHandle.refresh();
    hud.setObjectivesOpen(true);
  };

  // Task 8: F1's overlay -- every binding from the same `ACTIONS` table
  // `settings-keymap.ts` renders. Unlike the tracker above, `showKeysOverlay`
  // hands back its own `Disposer` rather than a hide/show handle (`ui/
  // credits.ts`'s `showCredits` is the other caller of that shape): the
  // overlay's own row list is read once at mount from the live `bindings`
  // closure below, so there is nothing to refresh while it sits open, and a
  // second F1 tearing it down and a fresh mount rebuilding it costs nothing a
  // hide/show toggle would have saved. `closeKeysOverlay` is idempotent and
  // is what `onClose` (Escape, the scrim, the close button) calls, so there
  // is exactly one way this ever closes, same rule as `closeObjectives`.
  let keysOverlayDispose: Disposer | null = null;
  const closeKeysOverlay = (): void => {
    if (!keysOverlayDispose) return;
    const dispose = keysOverlayDispose;
    keysOverlayDispose = null;
    dispose();
  };
  const toggleKeysOverlay = (): void => {
    if (keysOverlayDispose) {
      closeKeysOverlay();
      return;
    }
    keysOverlayDispose = showKeysOverlay(document.body, {
      bindings: () => bindings,
      onClose: closeKeysOverlay,
    });
  };
  // Mirrors `pauseHandle`'s own `onDispose(() => pauseHandle?.close());`
  // below: registered ONCE, not on every open, since `closeKeysOverlay` is
  // idempotent and reads `keysOverlayDispose` by reference rather than
  // capturing a particular mount.
  onDispose(() => closeKeysOverlay());

  // Task 9: the hint line's own first-use memory -- one store read here,
  // reused by both the hint dep below and the `production` key handler
  // further down, rather than a fresh `safeStorage()` at each site (they are
  // the same global either way, but one call is what the task asked for).
  // `seen` is mutated in place the moment a first-use thing is actually
  // USED, not the moment its hint is merely shown -- showing it and
  // immediately un-showing it would teach the player nothing.
  const settingsStore = safeStorage();
  const seen = loadSeen(settingsStore);
  /** WP-P5: did this session show the order-row line (`hintFor`)? */
  let showedOrderRowHint = false;
  // GH-345 follow-up: first-use one-liners for the lessons the nine-beat
  // tutorial cut (`data/hints/first_use.json`, `ui/hint-rules.ts`). Never in
  // the tutorial itself and never in a sandbox, so a sandbox walk cannot spend
  // a player's one showing. A line counts as shown, and is remembered, once it
  // has been the hint line for six seconds running -- the dock's own hint
  // included, which used to stay up until the key was pressed.
  const hintsSeen = loadHintsSeen(settingsStore);
  const hintTimer = createShownTimer(6000);
  const contextualHint = () => {
    if (mission === undefined || mission.id === 'beit_sahwan_0_tutorial') return null;
    const sel = renderer.selection.filter((i) => isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1);
    const ctx: HintContext = {
      missionId: mission.id,
      hasResources: mission.resources !== undefined,
      incomeHeld: incomeHeld(income),
      selectedCount: sel.length,
      selectedTypes: () => new Set(sel.map((i) => sim.unitTypes[sim.state.typeIdx[i]].id)),
      forceSize: () => {
        let n = 0;
        for (let i = 0; i < sim.entityCount; i++) if (isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1) n++;
        return n;
      },
      carrierEmptySeat: () =>
        sel.some((i) => {
          const type = sim.unitTypes[sim.state.typeIdx[i]];
          return isMountCarrier(type) && sim.passengerCount(i) < type.transportSlots;
        }),
      enemyPinned: () => anyEnemyPinned(sim.state, sim.entityCount, me),
    };
    const r = owedRule(firstUseHints, hintsSeen, ctx);
    return r ? { key: r.key, id: r.id, ...(r.keys ? { keys: r.keys } : {}) } : null;
  };

  // GH-345: the HUD disclosure set. Seeded from the mission's own
  // `hud.hidden` (everything, for every mission that declares none);
  // `refreshHudShown` below folds a running tutorial in once one exists.
  // Read by the Hud, the minimap, the dock, the group bar and the two
  // keyboard paths those surfaces own (production, ctrl+N), so a hidden
  // surface is inert everywhere at once.
  // GH-345: names for the places Conduct deductions mention -- a flagged
  // zone's structure ("Clinic"), a destroyed structure's catalogue name.
  const placeNames: PlaceNames = placeNamesFor(map, localizedStructureNames());
  /** The HUD a watcher gets, or null for a player: a spectated match's (the versus kit) or a replayed mission's (handed in by the viewer). */
  const watcherHud = (): ReadonlySet<HudElement> | null => (replay !== undefined ? replay.shown : spectating ? rk().SPECTATOR_SHOWN : null);
  let hudShown: ReadonlySet<HudElement> = watcherHud() ?? hudVisibility(null, null, (mission ?? null) as MissionHudJson | null);
  const isShown = (el: HudElement): boolean => hudShown.has(el);
  /** The settings' "has seen this hint" marks (`seen.*`), written when the player USED the thing: a replay uses nothing, so it marks none. */
  const noteHintSeen = (key: Parameters<typeof markSeen>[1]): void => {
    if (!replaying) markSeen(settingsStore, key);
  };

  /** The cursor `updateHover` last chose, bare (no badge). The fire panel
   *  reads it to say what a right-click there does (PA-08), so its line and
   *  the cursor are one decision rather than two that could disagree. */
  let hoverCursorName: CursorName = 'default';
  // Pass C2/C4 (D3): when each unit went to ground, off the sim's own
  // `pinned` events, for the card's break clock.
  const pinnedSince = new PinnedSince();
  const hud = new Hud(document.body, {
    sim,
    viewer: me,
    isShown,
    pinnedTicks: (id) => pinnedSince.ticksPinned(id, sim.tickCount),
    // GH-345: the running Conduct invoice, worded from the sim's own reasons.
    conductInvoice: () => ({ lines: invoiceLines(deductions, placeNames), floor: mission?.roe?.fail_below }),
    getSelection: () => renderer.selection,
    getMission,
    // The strip has drawn the last earn's batch: the next earn opens a new one.
    onStripRendered: () => intelMoments?.sealEarn(),
    hoverStructure: () => renderer.hoverStructure,
    hoverEntity: () => renderer.hoverEntity,
    // Field works (GH-277): the card for a selected own works under construction.
    selectedWorks: () => selectedWorks,
    worksCardOf: (st) => {
      // An unstaked site has no structure row yet: nothing is built, the whole price comes back.
      const site = siteOfSelection(st);
      if (site >= 0) {
        const u = worksRt?.unstakedWorksAtSite(site) ?? null;
        if (u === null) return null;
        // GH-73 (B2): an unstaked run reads its tiles; `logistics` is already what a cancel of it gives back.
        const sw = sim.works;
        const run = sim.structureTypes[sw.type[site]].buildable?.run === true ? { tiles: sw.len[site], built: sw.cursor[site], refund: u.logistics } : null;
        return worksCardModel(u.name, 0, ONE, u.logistics, run);
      }
      const w = worksRt?.worksAt(st) ?? null;
      if (w === null || w.done) return null;
      return worksCardModel(w.name, sim.structures.progress[st], ONE, w.logistics, w.run);
    },
    // Through the order sink as a `cancelWorks` command (check, then send), never a direct
    // runtime call: the runtime runs it in `applyQueued` before the next tick.
    onCancelWorks: (st) => {
      if (!worksRt) return;
      const site = siteOfSelection(st);
      if (site >= 0) {
        if (callCancelWorks(worksRt, cmdSink, site, worksSide)) selectedWorks = -1;
        return;
      }
      const w = worksRt.worksAt(st);
      if (w !== null && callCancelWorks(worksRt, cmdSink, w.site, worksSide)) selectedWorks = -1;
    },
    // F2 follow-up: the logistics tip names each income zone by its bearing from the map's centre.
    project: (x, y) => renderer.worldToScreen(x, y),
    hoverFriendly: () => renderer.rangeRingPreview ?? -1,
    isVisible: (wx, wy) => renderer.isVisible(wx, wy),
    hoverCursor: () => hoverCursorName,
    gameVersion: __GAME_VERSION__,
    // PA-25: a sandbox's strip names the map it walks, as a mission's names
    // the mission; the same name the Free Play picker lists it by.
    placeName: mission ? undefined : mapName(mapJson.id, mapJson.name),
    ...(versusRoom ? { versusFaction: versusFactions[me] } : {}),
    ...(versusRoom && netConfig?.winMode !== undefined ? { versusMode: netConfig.winMode } : {}),
    // N3 Task 6: an economy room's purse and (the KDF seat's only, LD7) Conduct.
    ...(economyRt !== null ? { roomEconomy: () => rk().roomEconomyView(economyRt, me, versusFactions[me]) } : {}),
    // Versus field works: the seat's own purse (no income, no Conduct).
    ...(roomWorksRt !== null ? { roomEconomy: () => rk().roomWorksPurse(roomWorksRt, me) } : {}),
    commander: hudCommander,
    orders,
    // The Breach button is not one of the order row's own ids (it has no drawn mark yet), so the row never sees it armed.
    armedOrder: () => (armedOrder === 'breach' ? null : armedOrder),
    // GH-3031 slice 4: the Breach button, only on a boot that offers it. A press arms it (or puts it down); in a room
    // closed to the breach it arms nothing and says so.
    ...(breachOffered
      ? {
          breach: {
            offered: () => true,
            open: () => breachRoomOpen,
            armed: () => armedOrder === 'breach',
            press: () => {
              if (!breachRoomOpen) {
                hud.note(t('intent.breach.closed'), 'mute');
                return;
              }
              armOrder('breach');
            },
          },
        }
      : {}),
    // GH-859 P1a: the formation row's buttons are the keys' own functions (`formationArming`, below).
    formations: {
      column: () => void formationArming.activate('column'),
      attack: () => void formationArming.activate('attack'),
      ambush: () => void formationArming.activate('ambush'),
    },
    armedFormation: () => formationArming.armed(),
    formationsOpen,
    formationClosedReason: formationClosedNow,
    // `row.key` is an `input/keymap.ts` action id for every bound order and
    // the literal `'RMB'` for `attackMove` -- `isAction` tells the two apart,
    // and `bindings` (declared below, alongside the keydown listener that
    // reads the same table) is closed over rather than copied, so a rebind
    // repaints the button the next time the HUD ticks.
    keyFor: (id) => (isAction(id) ? keyLabel(bindings[id]) : id),
    portrait: (typeId, slot) => (slot === 'chip' ? chipPortraits[typeId] : undefined) ?? portraits[typeId] ?? null,
    portraitIsIcon: (typeId) => portraitIcons.has(typeId),
    kitOf: (typeId) => kitByType.get(typeId) ?? null,
    kitLevelOf,
    // A closure over `runtime`, not a snapshot of it: the Hud is constructed
    // before a runtime exists on some paths (`runtime` is set only `if
    // (mission)`, above), so this must read the variable at call time.
    rosterEntryOf: (id) => runtime?.rosterEntryOf(id),
    // The same closure rule: `runtime` is read at call time. A sandbox has
    // none, and then nothing is ever on loan.
    isOnLoan: (id) => runtime?.isOnLoan(id) ?? false,
    // Reads `ledger`, this battlefield's own `const`: the campaign as it was
    // read at boot, never rebound. That is the right ledger mid-mission, when
    // the card is read: this mission's own losses reach `roster.lost` only
    // through the victory write at mission end, so every record a slot can
    // point to mid-mission is already in it.
    // `type` is resolved to a display name here, through the same
    // `units[type]?.name ?? type` lookup the debrief's own memorial rows use
    // (`unitLost`'s `unit` field, and `lostRecordFor`'s `type`, are both the
    // sim's raw type id) -- the card must never show a raw sim id to the player.
    predecessorOf: (slot) => {
      const record = predecessorOf(ledger['roster.lost'] ?? [], slot);
      if (record === undefined) return undefined;
      const why = parseKillCause(record.cause); // a save is untrusted: a malformed cause is dropped, not worded
      return {
        ...(record.name !== undefined ? { name: record.name } : {}),
        type: textUnitName(record.type),
        // GH-1380: why the one before it fell, worded now in the active language from the structured record.
        ...(why !== undefined ? { cause: causeText(why, textUnitName) } : {}),
      };
    },
    setSelection: (ids) => {
      renderer.selection = ids;
      dispatch({ kind: 'select', ids, via: 'click' });
    },
    getSpeed: () => gameSpeed,
    setSpeed: (s) => {
      gameSpeed = s;
    },
    isMuted: () => audioMuted,
    toggleMute: () => {
      audioMuted = audio.toggle();
    },
    isPaused: () => paused || roomPaused,
    // The in-mission exit, behind the strip's confirm dialog. A router
    // navigation since this task: the campaign screen mounts into the same
    // document, and the disposer registered below is what makes that safe --
    // before it, a soft leave left the HUD, the minimap and the frame loop
    // running over whatever screen came next.
    leave: () => req.navigate(leaveHref(!mission)),
    freePlay: !mission,
    resumed: resumed !== null,
    // A room's exit is the pause menu's (M-1): a confirmed Surrender while
    // the match can be given up, its Quit once it cannot. Absent in
    // single-player, whose leave control is unchanged.
    ...(room !== null && !spectating
      ? {
          exit: {
            // Read per hover: the match ends under a HUD that was built mid-match.
            tip: () => roomExitCopy(room.status()).tip,
            run: () => {
              if (hudExit(true, room.status()) === 'surrender') confirmSurrender(room);
              else confirmQuit();
            },
          },
        }
      : {}),
    openObjectives,
    // Task 9: facts only the shell has, handed to the pure priority list in
    // `hint-model.ts`. `renderer.hoverEntity >= 0` is the same "over a
    // hostile" signal the cursor resolver already reads further down
    // (`hints.hostile`) -- one definition of "hovering a hostile" for both.
    hint: () => {
      const line = hintFor({
        selected: renderer.selection.length,
        hoveringHostile: renderer.hoverEntity >= 0,
        sawProjectedFire: seen.projectedFire,
        sawDock: seen.dock,
        dockAvailable: mission?.resources !== undefined,
        contextual: contextualHint(),
        sawOrderRow: seen.orderRow,
      });
      if (line?.key === 'hud.hint.selected') showedOrderRowHint = true;
      const shown = hintTimer.tick(line?.id ?? null, performance.now());
      if (shown === 'dock') {
        seen.dock = true;
        noteHintSeen('dock');
      } else if (shown !== null) {
        hintsSeen.add(shown);
        if (!replaying) markHintSeen(settingsStore, shown);
      }
      return line;
    },
    // Marked on USE, not on the hint merely showing -- see `hint-model.ts`'s
    // own header for why showing it once would teach nobody. `renderFire`
    // (hud.ts) calls this once per three-tick streak; `case 'production':`
    // below is the dock's own use site.
    onProjectedFireShown: () => {
      seen.projectedFire = true;
      noteHintSeen('projectedFire');
    },
  });
  // Six panes on `document.body`, plus a title card that may still be holding.
  onDispose(() => hud.destroy());
  /** The match's chat (N1b task 9), a room only: Enter opens its input (the
   *  keydown listener below, `chatOpens`), and the room's lines -- both seats',
   *  this one's own echoed back -- go to the HUD feed. The feed sets
   *  `innerHTML`, so the callsign and the text both go through `chatFeedLine`,
   *  which escapes them. */
  /** GH-2911: whom a Report names, a PUBLIC match's other seat (`net/report-target.ts`), or null. Read here, before the chat, because the
   *  chat offers Report too (GH-2249) and the block reads the same id; `openReport` below opens the one dialog. */
  const reportOffer = reportOfferOf({ reportTarget: match.reportTarget, seat: netSeat, spectating });
  /** GH-2249 (GH-2920 part 2, the lead's ruling of 22 Dec): one report per match, for every entry. */
  const reportSent = reportOnce();
  /** GH-2249: a seat's member public id, for the persistent block: the lobby's labels (the hand-over), else the report target the
   *  connect step kept for the other seat of a public match (GH-2919's reload path). A reload of a FRIEND room keeps no id, so a block
   *  cannot recognise the member until the next room (disclosed in the PR). */
  const seatPublicId = (seat: Seat): string | null =>
    match.labels?.[seat]?.publicId ?? (reportOffer !== null && seat === reportOffer.peer ? reportOffer.target : null);
  const chatInbox = room !== null && netConfig !== null && !spectating
    ? rk().inboxOf(room, () => req.settings.get().chat.enabled, () => req.settings.get().chat.mask, netSeat, {
        blocks: rk().browserBlockList(),
        publicIdOf: seatPublicId,
      })
    : null;
  const netChat = room !== null && netConfig !== null && !spectating && chatInbox !== null && netSeat !== null
    ? new (rk().NetChat)(document.body, {
        send: (text) => room.chat(text),
        sendQuick: (id) => room.quick(id),
        // GH-2948: a public room drops typed lines (GH-687), so its chat builds no text input.
        ...(match.publicRoom === true ? { quickOnly: true } : {}),
        nameOf: (seat) => seatName(seat),
        inbox: chatInbox,
        peer: netSeat === 0 ? 1 : 0,
        // GH-2249: Report from the chat, with the room's last lines; only where a Report is offered at all.
        ...(reportOffer !== null ? { report: () => openReport?.(true), reportState: reportSent } : {}),
      })
    : null;
  if (netChat !== null) onDispose(() => netChat.dispose());
  // GH-2719: a seat that waited in its own lobby (a reload) brings what that lobby said of chat; a handed-over seat's inbox has it.
  if (chatInbox !== null && match.chatClosed === true) chatInbox.setRoomClosed(true);
  if (room !== null && netConfig !== null && !spectating && chatInbox !== null) {
    // A line reaches the HUD feed only through the room's inbox, the same one the lobby log used (`chat-inbox.ts`).
    room.setHooks({
      onChat: (seat, text) => chatInbox.deliver(seat, text, (shown) => { if (!disposed) hud.note(rk().chatFeedLine(seatName(seat), shown), 'info'); }),
      // A preset phrase is an id on the wire and is drawn in this client's language, through the same inbox.
      onQuick: (seat, id) => chatInbox.deliver(seat, rk().quickChatText(id), (shown) => { if (!disposed) hud.note(rk().chatFeedLine(seatName(seat), shown), 'info'); }),
      // GH-2736: the room's chat switch, replayed at once from what the lobby or a reload's log heard, then every flip after the
      // start; the inbox hides the input and every line while it is closed.
      onChatState: (open) => chatInbox.setRoomClosed(!open),
    });
  }
  /** The feed line for an order that waits for the pause (L-2), from the two
   *  places that learn of one: the dispatch below (withheld here) and the room
   *  (an order in flight when the pause began, refused there). */
  const blockedNotes = room !== null
    ? blockedOrderNotes(
        () => room.status(),
        () => hud.note(t('net.pause.ordersBlocked'), 'warn'),
        () => audio.playCue(CRITICAL_CUES.uiDeny),
        () => performance.now()
      )
    : null;
  if (room !== null && blockedNotes !== null) room.setHooks({ onCmdRefused: () => blockedNotes.refused() });
  /** Where a dock purchase and an armed support call go (N2 Task 5, D3, lead
   *  16 Oct: "check, then send"): the TRANSPORT, like every other order, built
   *  the way `dispatch` below builds its own. In single-player `room` is null
   *  and the `LocalTransport` hands the command to the next frame; the sim sets
   *  `build`/`support` aside and `runTick` runs them through
   *  `runtime.applyQueued()` before `sim.tick()`. In a paused room the command
   *  is dropped with the pause notice, as every other order is. Declared up
   *  here, not beside `dispatch`, because the dock is built before it. */
  const cmdSink: CommandSink = replay !== undefined
    ? replay.sink
    : spectating
    ? rk().spectatorSink
    : room === null
    ? transport
    : roomOrderSink(() => room.status(), transport, () => { blockedNotes?.blocked(); }, netConfig?.mode, undefined, netConfig?.map, roomKindOf(netConfig));
  /** The advisor's panel and proposal strip (N4a task 10), a versus room only.
   *  Mounted hidden and shown while the room says an advisor sits beside THIS
   *  seat (`onAdvisors`, installed with the scoreboard below, which hears
   *  what the lobby already heard). A proposal the human lets stand is queued through
   *  the same order sink a click uses, as this seat's own `cmd`; `validate` is
   *  the ownership check on the live sim, and refuses while the room is paused
   *  (a paused room would drop the order, and the advisor must be told no). */
  let advisorPanel: AdvisorPanel | null = null;
  if (room !== null && netConfig !== null && netSeat !== null && versusRoom && !spectating) {
    const myNetSeat: Seat = netSeat;
    const orderSink = roomOrderSink(() => room.status(), transport, () => blockedNotes?.blocked(), netConfig.mode, undefined, netConfig.map, roomKindOf(netConfig));
    const panel = rk().mountAdvisorPanel(document.body, {
      send: (a) => room.advisor(a),
      queueCommand: (cmd) => orderSink.queueCommand(cmd),
      validate: (cmd) => !ordersWait(room.status()) && validateCommand(cmd, myNetSeat, seatWorld),
      now: () => performance.now(),
      // GH-73 (B2): a demolish order on a barrier reads as a breach.
      describe: (cmd) =>
        rk().describeCommand(cmd, (st) => st >= 0 && st < sim.structures.alive.length && sim.structureTypes[sim.structures.typeIdx[st]]?.barrier === true),
      // The field's own ping (R-10): a minimap flash and a marker on the ground.
      ping: (x, y) => {
        if (x >= map.width || y >= map.height) return;
        minimap.ping(x, y, performance.now());
        renderer.addOrderMarker(x, y);
      },
    });
    advisorPanel = panel;
    room.setHooks({ onAdvisor: (from, a) => panel.onAdvisor(from, a) });
    onDispose(() => panel.dispose());
  }
  // Pass K: a /free-play/<id> link naming no shipped map still loads the
  // default ground (a typo in a dev URL should not look like a broken build),
  // but the PLAYER is told, by name -- it used to be a console line only, and
  // the sandbox strip names no map, so a different battlefield just appeared.
  const unknownMap = unknownSandboxMapNotice(sandboxMap, mapManifest, mapName(mapJson.id, mapJson.name));
  if (unknownMap) hud.note(...unknownMap, { tier: 'important' });
  // WP-P5 (PA-16): a session that showed the order-row line has done its
  // teaching, so the next one does not show it. Marked on LEAVING rather than
  // on first sight, so the line stays for the whole of that first session --
  // retiring it mid-mission would be a line that vanished for no reason.
  onDispose(() => {
    if (showedOrderRowHint && !seen.orderRow) noteHintSeen('orderRow');
  });

  // Unit voices (WP-AU1 §7). Read-only on the sim (invariant 4): `look` and
  // `onTick` only read state and events the sim already produced. Its intents
  // arrive through `intentListeners` below; the pointing sites call `hint`
  // before they dispatch (R-3).
  const voice = new VoiceRuntime({
    now: () => performance.now(),
    // A microtask, never rAF or a timer: both are throttled in a hidden tab,
    // and a clamped timer would let a LATER input join this gesture.
    schedule: (fn) => queueMicrotask(fn),
    languages: voiceLangs,
    look: {
      unitOf: (id) => {
        const u = unitJson[sim.unitTypes[sim.state.typeIdx[id]].id];
        return u ? { faction: u.faction, voice: voiceClassOf(u) } : null;
      },
      side: (id) => sim.state.side[id],
      viewer: me,
      pos: (id) => ({ x: fx.toNumber(sim.state.posX[id]), y: fx.toNumber(sim.state.posY[id]) }),
      isVisible: (x, y) => renderer.isVisible(x, y),
      camera: () => renderer.camera,
      // GH-262: a move/attack order to a pinned unit gets the pinned call
      // instead of the ordinary line.
      isPinned: (id) => isPinned(sim.state, id),
      // GH-1904: jeeps ordered on their own have a move line of their own.
      isJeep: (id) => JEEP_TYPES.has(sim.unitTypes[sim.state.typeIdx[id]].id),
      // GH-1904: the missile call is for a guided missile, never for the gun beside it.
      isMissile: (id, weaponId) =>
        sim.unitTypes[sim.state.typeIdx[id]].weapons.some((w) => w.id === weaponId && w.cls === WEAPON_CLASS.atgm),
    },
    play: (cue, onResolved) => audio.playVoice({ key: cue.key, priority: cue.priority, at: cue.at ?? undefined, delayS: cue.delayS, onResolved }),
    // A bark follows the captions setting; an announcement shows always
    // (polish pass F, A5) -- it is mission information, and a Hebrew line
    // nobody understands is noise.
    caption: (text, seconds, always) => {
      if (always === true || req.settings.get().accessibility.captions) hud.caption(text, seconds);
    },
    // AU-5: a line cut short, or the verdict, takes its caption with it.
    clearCaption: () => hud.clearCaption(),
    info: import.meta.env.DEV ? (m) => console.info(m) : () => {},
    text: (k, params) => t(k, params),
    noted: voiceNoted,
    // GH-110: the EVA half. The radio net speaks the player faction's
    // language; captions carry it until a line is recorded (D5).
    announcements: (audioManifest as AudioManifest).voices?.announcements,
    // GH-1381: a Sarim Free play's net speaks Sarim's.
    announceLang: voiceLangs[playSide] ?? 'he',
    labelOf: (id) => mission?.objectives.find((o) => o.id === id)?.text ?? id,
  });
  onDispose(() => {
    voice.dispose();
    // Every voice, every cue hold, the ambience bed, and the music back to
    // the menu's level.
    audio.leaveMission();
  });

  // Task 6: the pause menu. `pause`/`resume` are the only two writers of
  // `paused` -- the frame loop below reads it through `advanceClock`, and
  // `Hud.paintSpeed` reads it through `isPaused` above, so nothing else may
  // set it directly (the `missionEnd` handler below is the one exception,
  // and it closes `pauseHandle` without going through `resume`, since
  // "resumed" is not the right word for a mission that just ended). Both are
  // idempotent (`if (paused) return;` / `if (!paused) return;`) -- fix round
  // 1 removed the SECOND caller of `resume` this comment used to describe
  // (`case 'pause':` no longer resumes at all, see there), but idempotence
  // stays right: the modal's own Escape and its Resume button both still
  // reach `resume`, and either can fire first.
  // GH-464: feedback. One session per boot -- the gate, who a note is sent
  // as, the client -- and the pause menu's tab and the debrief's prompt
  // appear only when it says so. `fbWhere` reads the live world for a note's
  // context at the moment it is SENT, read-only (invariant 4).
  const fb: FeedbackSession = browserFeedbackSession();
  const fbWhere = (): SessionNote['where'] => {
    const s = req.settings.get();
    let alive = 0;
    const fielded = new Set<string>();
    for (let i = 0; i < sim.entityCount; i++) {
      if (!isOwnSide(sim.state.side[i], me) || sim.state.alive[i] !== 1) continue;
      alive++;
      fielded.add(sim.unitTypes[sim.state.typeIdx[i]].id);
    }
    const selected = new Set<string>();
    for (const i of renderer.selection) {
      if (i >= 0 && i < sim.entityCount) selected.add(sim.unitTypes[sim.state.typeIdx[i]].id);
    }
    const input: ContextInput = {
      ...shellContextInput(s),
      paused: paused || roomPaused,
      force: { alive, lost: Object.values(runtime?.lostByType() ?? {}).reduce((a, b) => a + b, 0), fielded: [...fielded], selected: [...selected] },
      camera: { x: renderer.camera.x, y: renderer.camera.y, zoom: renderer.camera.zoom },
      feed: hud.feedLines(),
    };
    if (runtime) {
      input.objectives = runtime.objectiveList.map((o) => ({ id: o.id, status: o.status, primary: o.primary }));
      input.conduct = runtime.roeScore;
    }
    if (mission) input.floor = starRoeFloor(mission.roe?.fail_below);
    return {
      context: collectContext(input),
      ...(mission ? { mission: mission.id } : {}),
      map: mapId,
      tick: sim.tickCount,
    };
  };
  /** GH-2911: Report the other player, in a PUBLIC match only (`match.reportTarget`, `net/report-target.ts`: this tab's stored seat
   *  says the casual queue gave it, and the other seat is a member). The pause menu and the end panel offer it, and the dialog
   *  (`ui/report-dialog.ts`) stacks over either; `closeOpenDialog()` in this battlefield's teardown takes it down. Null in a friend
   *  room, against the computer, in the campaign and for a spectator: no control is drawn (`reportOfferOf`). A send outlives the
   *  dialog (the match's end closes it) but not this screen: `req.signal` aborts it. */
  /** GH-2249: from the chat (`fromChat`), the report carries the room's last lines, taken ONCE as the dialog opens: what it shows is
   *  what every send and retry carries. From the pause menu or the end panel it carries none. Either way a report the server stored
   *  mutes the reported seat for the rest of the room (the chat-safety design's automatic mute). */
  const openReport = reportOffer === null ? null : (fromChat = false): void => {
    // One on its way, or sent already: the entries are disabled and open nothing; this is the one place that holds it.
    if (reportSent.busy()) return;
    closeOpenDialog();
    const peer = reportOffer.peer;
    const snap = fromChat && chatInbox !== null ? chatInbox.snapshot() : null;
    const fit = snap === null ? null : fitReportLines(snap.lines, peer, snap.shown);
    const lines = fit === null || fit.lines.length === 0 ? null : fit;
    rk().reportDialog(document.body, {
      name: seatName(peer),
      ...(netSeat !== null ? { ownName: seatName(netSeat) } : {}),
      ...(lines !== null ? { lines: { preview: lines.lines.map((z) => ({ by: z.line.by, shown: z.shown })), dropped: lines.dropped } } : {}),
      // The wait: from Send until the answer, no entry opens another report, even after this dialog was closed (its send is not
      // aborted by a close) or the match ended over it. A stored report ends it as sent; anything else leaves Report open again.
      send: async (reason, note, signal) => {
        if (!reportSent.begin()) return { kind: 'aborted' };
        let stored = false;
        try {
          const r = await fb.report({ publicId: reportOffer.target, reason, note, ...(lines !== null ? { lines: lines.lines.map((z) => z.line) } : {}) }, { signal });
          stored = r.kind === 'sent';
          return r;
        } finally {
          reportSent.settle(stored);
        }
      },
      onSent: () => chatInbox?.setMuted(peer, true),
      signal: req.signal,
    });
  };
  /** The pause menu's Quit, confirmed. Same wording as the HUD's own "leave
   *  the mission" confirm (hud.ts's leaveBtn) -- both ask the identical
   *  question. In a room the HUD's exit asks this too once the match can no
   *  longer be given up (`hudExit`, M-1). */
  const confirmQuit = (): void => {
    // A room's Quit is the end of a match, not of a free-play run (L-3): it
    // never wears the sandbox's wording.
    const leaveText = room !== null ? matchLeaveCopy(room.status()) : leaveCopy(!mission, resumed !== null);
    void confirmDialog(document.body, {
      title: leaveText.title,
      body: leaveText.body,
      confirm: leaveText.confirm,
      danger: true,
    }).answer.then((ok) => {
      // A room's players go to Play with a friend, not the free-play picker.
      // GH-1393: leaving a RESUMED mission KEEPS its save, as the HUD's own leave always did: a quit costs the progress since the resume,
      // which the confirm says, and never the saved game, which only a finished mission or Discard on the board removes. A save that a
      // mis-click could destroy would be the one thing here a player could not take back.
      if (ok) req.navigate(quitHref(room !== null, !mission));
    });
  };
  /** A room's Surrender, confirmed: the pause menu's, and the HUD's exit
   *  while the match runs (`hudExit`, M-1). */
  const confirmSurrender = (r: WsTransport): void => {
    const copy = surrenderCopy();
    void confirmDialog(document.body, {
      title: copy.title,
      body: copy.body,
      confirm: copy.confirm,
      danger: true,
    }).answer.then((ok) => {
      if (!ok) return;
      r.surrender();
      // The room's `ended` brings the match-over panel; the menu has
      // nothing left to offer and must not sit over it.
      pauseHandle?.close();
      pauseHandle = null;
    });
  };
  /** The menu both pauses open -- single-player's, and a room's with
   *  Surrender added (below). */
  /** A campaign mission that is still running (not the tutorial, a sandbox, a match or a spectated game): the one kind that can be saved. */
  const canSave = (): boolean =>
    runtime !== null && startInputs !== null && resolvedMission !== undefined && !isTutorialMission && netSeat === null && !watching && netEnd === null && runtime.result === 'ongoing';
  /** GH-1393: the running mission as the save library takes it, read where it is called (Save and quit, and GH-3314's lost picture). */
  const saveInput = (kit: typeof SaveKit, running: MissionRuntime, start: NonNullable<typeof startInputs>, missionId: string, contentDigest: number) => {
    const { shellJson, captureShell } = kit;
    return {
      sim,
      runtime: running,
      contentDigest,
      missionId,
      seed: SIM_SEED,
      build: `${__APP_BUILD__}+${__APP_COMMIT__}`,
      savedAt: Date.now(),
      campaign: start,
      // GH-1395 slice 2 (D10): the same list `startInputs` holds; `loadResume` refuses a record whose two disagree.
      ...(runAmendments.length > 0 ? { amendments: runAmendments } : {}),
      shell: shellJson(captureShell({ log: missionLog, deductions, lost: lostThisMission, narratedRoe: narratedRoeReasons, evacuated: evacuatedSoFar, deadlinesWarned, limitWarned })),
    };
  };
  /**
   * GH-1393: Save and quit. The mission is read at THIS instant (`cutMission`, synchronous: the sim is paused, and nothing can tick between
   * the read and the gzip), written, READ BACK and compared, and only then left. Any failure comes back as a line for the menu and leaves
   * the mission running and the previous save in place. Returns null once the save is kept (and the player is on their way out), or once
   * the battlefield is gone (torn down mid-save: no menu is left to read a line, and nothing is written or navigated).
   */
  const saveAndQuit = async (): Promise<SaveOutcome> => {
    // The save belongs to the pause it was asked from. Resume and Escape stay live while a chunk loads (the content digest's first load
    // fetches every map's JSON), so once THAT menu is gone, or the mission is decided, the sim may have ticked: nothing is cut, written or
    // navigated, and null leaves no line (a closed menu reads nothing; an open one just clears its busy line). A new pause is a new menu.
    const menu = pauseHandle;
    const stale = (): boolean => !paused || pauseHandle !== menu || runtime?.result !== 'ongoing';
    const kit = await saveKit().catch(() => null);
    if (disposed || stale()) return null; // left by another way while the kit loaded: nothing to cut, write or leave
    if (kit === null) return t('save.err.encode_failed');
    const { cutMission, loadContentDigest, sealMission, writeSuspended, openSuspendStore, saveFailureText, savedToKeep, confirmReplace } = kit;
    if (runtime === null || startInputs === null || resolvedMission === undefined) return saveFailureText('encode_failed');
    // The slot holds ONE save. Replacing another mission's, or this one's from further on, is the player's decision, asked before anything
    // is cut or written.
    const kept = savedToKeep(openSuspendStore(() => window.localStorage), resolvedMission.id, sim.tickCount);
    if (!(await confirmReplace(kept, (id) => (missionManifest as Record<string, MissionSummary | undefined>)[id]?.name))) return { declined: true };
    if (disposed || stale()) return null; // torn down while the replace question was open: nothing to cut, write or leave
    // The content digest (every map's JSON) loads at the save, not with the kit, which rides every mission boot (`loadContentDigest`).
    const contentDigest = await loadContentDigest().catch(() => null);
    if (disposed || stale()) return null; // left, resumed or ended while the digest loaded: nothing to cut, write or leave
    if (contentDigest === null) return saveFailureText('encode_failed');
    const cut = cutMission(saveInput(kit, runtime, startInputs, resolvedMission.id, contentDigest));
    if (!cut.ok) return saveFailureText('encode_failed');
    const sealed = await sealMission(cut.cut);
    if (disposed || stale()) return null; // left or resumed mid-gzip: no save of a mission the player left or went back to, and no navigation
    if (!sealed.ok) return saveFailureText(sealed.reason);
    const wrote = writeSuspended(openSuspendStore(() => window.localStorage), sealed.record);
    if (!wrote.ok) return saveFailureText(wrote.reason);
    req.navigate(routes.campaign());
    return null;
  };
  const pauseMenuDeps = (): PauseDeps => ({
    objectives: liveObjectives,
    paysCredits,
    onResume: resume,
    // Fix round 1: read from `bindings` (declared below, closed over --
    // safe, since this only runs from a captured keydown, long after
    // `bindings` exists) through the same `resolveKey` the game's own
    // keydown listener uses, so a rebind of w/a/s/d is honoured
    // immediately rather than the hardcoded default set this shipped
    // with first. No modifier: none of the four pan actions declares one.
    isPanKey: (ev) => {
      const a = resolveKey(bindings, ev);
      return a === 'panUp' || a === 'panDown' || a === 'panLeft' || a === 'panRight';
    },
    // No Restart in a room (N0): it re-navigates with the boot's own query,
    // which after `?net=new` opens a SECOND room and freezes the other seat.
    ...(netSeat === null
      ? {
          onRestart: () => {
            void confirmDialog(document.body, {
              title: t('pause.restart.confirm.title'),
              // GH-1393: a resumed mission's Restart keeps its save, and says so (the Quit confirm already does: `leaveCopy(.., resumed)`).
              body: t(resumed !== null ? 'pause.restart.confirm.body.resumed' : 'pause.restart.confirm.body'),
              confirm: t('pause.restart.confirm.action'),
              danger: true,
            }).answer.then((ok) => {
              if (!ok) return;
              // GH-1393: Restart keeps a resumed mission's save too (it starts the mission over; the old save is still the player's to resume or discard).
              // GH-1395 slice 2 (D10): and it restarts the run's own amendments, so a restart cannot shed a restriction.
              req.restart({ amendments: runAmendments });
            });
          },
        }
      : {}),
    // A room's Quit (a finished match's, via the desync Report) says what it
    // does; absent, single-player's label.
    ...(room !== null ? { quitLabel: t('pause.quit.match') } : {}),
    onQuit: () => confirmQuit(),
    // GH-1393: Save and quit, where the mission can be saved (`canSave`).
    ...(canSave() ? { onSave: saveAndQuit } : {}),
    settings: req.settings,
    build: __APP_BUILD__,
    feedback:
      fb.shown && !feedbackClosed()
        ? {
            who: fb.who,
            build: fb.build,
            storage: fb.storage,
            ...(mission ? { where: { mission: mission.name ?? mission.id, clock: missionClock(sim.tickCount) } } : {}),
            // Taken when the tab first opens: the frame the player paused on.
            picture: () => takePicture(renderer),
            replay: {
              available: () => replayLog.available,
              approxBytes: () => replayLog.approxBytes,
              log: () => replayLog.log(sim.tickCount, sim.hash()),
            },
            send: async (sub, signal) =>
              fb.send(
                {
                  source: 'pause',
                  category: sub.kind,
                  text: sub.text,
                  ...(sub.contact === undefined ? {} : { contact: sub.contact }),
                  where: fbWhere(),
                  shot: sub.shot,
                  replay: sub.replay,
                },
                { signal }
              ),
          }
        : undefined,
  });
  const pause = (): void => {
    if (watching) return;
    // GH-3313: nothing to pause once a mission has stopped, and no menu over its card.
    if (missionError.stopped) return;
    if (room !== null) {
      roomPause(room);
      return;
    }
    if (paused) return;
    paused = true;
    // The mix's pause row: every voice stops, the music steps 6 dB down.
    audio.setPaused(true);
    // Repainted here, not on the next tick: at `paused` no tick ever comes,
    // so a strip that waits for one never dims.
    hud.paintSpeed();
    pauseHandle = pauseMenu(document.body, pauseMenuDeps());
  };
  /** Escape in a match (N1b task 8, spec §3.2.5): the menu opens as in
   *  single-player, and the room -- not this machine -- is asked to pause,
   *  unless it already is (either seat's pause: the menu is then only the
   *  settings) or this seat has none left (R-B17: the room would ignore it,
   *  so the menu says the match keeps running instead). Nothing local stops:
   *  the room is the clock, and its `paused` status is what the frame loop
   *  hands the audio and the strip. Restart is already absent in a room and
   *  Quit becomes a confirmed Surrender. `report` is a desync's Report (N1b
   *  task 11): the menu opens on its Feedback tab with no replay to attach,
   *  and the room -- void already -- is asked for nothing. */
  const roomPause = (r: WsTransport, report = false): void => {
    if (spectating || pauseHandle !== null) return;
    const call = report ? { send: false, note: false } : roomPauseCall(r.status(), roomPausesLeft);
    if (call.send) r.pause();
    const onSurrender = (): void => confirmSurrender(r);
    const menu = pauseMenuDeps();
    pauseHandle = pauseMenu(document.body, {
      ...menu,
      // GH-2061: a desync's form is anonymous in what it SHOWS as well as what it sends (no contact field, no tester line, no
      // replay), and its note is `desyncNote`: no contact, no ids, none of the match's usage figures.
      ...(report
        ? { openOn: 'feedback' as const, feedback: rk().desyncFeedback(menu.feedback, (sub, signal) => fb.send(rk().desyncNote(sub, fbWhere()), { signal })) }
        : {}),
      // An ended or voided match cannot be given up (N1b task 10): Quit,
      // which leaves, stands in for Surrender.
      ...(surrenderOffered(r.status()) ? { onSurrender } : {}),
      // GH-2911: a public match's Report (never on a desync's report form).
      ...(openReport !== null && pauseOffersReport(reportOffer, report) ? { onReport: () => openReport(), reportState: reportSent } : {}),
      ...(call.note ? { pauseNote: t('pause.noPausesLeft') } : {}),
    });
  };
  /** The desync line's Report (N1b task 11, R-B13/R-B16): the pause menu's
   *  own feedback form, opened on its tab, its draft already a `bug` naming
   *  the room, the match time and this seat. The room code is the reference:
   *  the room has written both seats' hashes to D1 under it (`match_desync`,
   *  one row a match; the time locates it), so nothing else rides on the
   *  note, and the text stays player wording (PA-01: no "tick"). A menu already open
   *  is closed first and reopened there; it never asks the room to pause. */
  const reportDesync = (tick: number): void => {
    if (room === null || netConfig === null || netSeat === null) return;
    rk().desyncReporter({
      code: netConfig.code,
      seat: netSeat,
      readDraft: () => readDraft(fb.storage),
      holdDraft,
      openReport: () => {
        closeOpenDialog();
        pauseHandle?.close();
        pauseHandle = null;
        roomPause(room, true);
      },
    })(tick);
  };
  const resume = (): void => {
    if (room !== null) {
      if (pauseHandle === null) return;
      // Sent whatever this seat sees: the room ends only its pauser's pause
      // and ignores the rest, and one socket keeps order, so a Resume behind a
      // pause the room has not answered yet still ends it.
      room.resume();
      pauseHandle.close();
      pauseHandle = null;
      return;
    }
    if (!paused) return;
    paused = false;
    audio.setPaused(false);
    pauseHandle?.close();
    pauseHandle = null;
    hud.paintSpeed();
  };
  // A superseded battlefield's teardown must close its own pause modal --
  // otherwise leaving a paused mission mid-fight would strand the modal (and
  // its capture-phase keydown guard) on `document.body` under whatever screen
  // the router mounts next.
  onDispose(() => pauseHandle?.close());
  // ...and its own confirm dialogs, which mount on `document.body` (the HUD's
  // leave button, and the pause menu's Restart/Quit) rather than on the stage,
  // so the router never clears them. Without this a battlefield left while one
  // was up would leave the scrim sitting over the next screen, still listening
  // -- the visible half of C1. Idempotent and safe if the router already closed
  // it on its way through `unmount()`.
  onDispose(() => closeOpenDialog());
  // Fix wave I2: `closeTip()` had no production caller at all -- the HUD and
  // the dock each release their OWN tooltip binding in their own `destroy()`
  // (see `hud.ts`'s and `production.ts`'s `tipDisposers`), but a tip shown
  // from a strip field or a chip at the moment the battlefield is torn down
  // (a mid-fight defeat, a leave) is a shared element on `document.body`
  // outside either one's own root, with a `keydown` Escape listener on
  // `window` -- exactly the class of leak C1 named for the pause modal.
  onDispose(() => closeTip());
  // The minimap (GH-153). Mounted here rather than inside the Hud because it
  // needs three things the Hud deliberately does not carry -- the parsed map,
  // the renderer, and this map's terrain tones -- and threading all three
  // through HudDeps to reach one corner of the screen would widen that
  // interface for no gain. It keeps its own 4 Hz counter, so it is driven from
  // the tick loop beside `hud.onTick()` and depends on hud.ts for nothing.
  //
  // `tones` and `teamColors` come straight off `opts`: the minimap paints the
  // ground and the sides in the colours the battlefield itself is painted in,
  // by construction rather than by a second lookup that could drift.
  // The flip's memo, so this thunk is as identity-stable as the renderer it
  // wraps. `flipRows` allocates, and a fresh `ImageData` every ask would tell
  // the minimap the picture had changed on every redraw and make it rebuild
  // its blit canvas four times a second forever. Keyed on the renderer's own
  // object identity, which is the freshness signal it promises
  // (`Renderer.captureGroundAlbedo`) -- not on the pixels, which would cost
  // more to compare than the work being avoided.
  let lastShot: ImageData | null = null;
  let lastFlipped: ImageData | null = null;
  /** GH-1103: the ground a points race pays for, set once the room's points view exists (below the minimap). */
  let payZonesNow: () => readonly PayZone[] = () => [];
  const minimap = new Minimap(document.body, {
    sim,
    viewer: me,
    map,
    view: renderer,
    tones: opts.terrainTones,
    teamColors: opts.teamColors,
    // A thunk: objectives complete and drop off mid-mission, and a sandbox
    // has none at all.
    objectives: () => runtime?.objectiveList ?? [],
    // S-F F2 Z-B: held income ground, from the HUD beat's one view.
    income: () => income,
    payZones: () => payZonesNow(),
    // GH-279: the refuge, only while an evacuation is still being scored.
    refuge: () => (runtime ? activeRefuge(runtime.objectiveList, evacTargets, refugeAt) : null),
    // The map's own lit ground, photographed by the renderer (Task 15).
    // Called on every one of the minimap's 4 Hz redraws, which is NOT a
    // photograph per redraw: `captureGroundAlbedo` answers from its own memo
    // and hands back the same object until its picture changes, and the two
    // memos here make this wrapper do the same. What that buys is the race
    // against `loadGroundTexture`'s six fire-and-forget loads -- a tile that
    // lands after the first capture invalidates it, the next redraw gets a
    // new object, and the minimap re-blits once.
    //
    // `?.` and `?? null` are the whole of the fallback and are not defensive
    // padding: `captureGroundAlbedo` is OPTIONAL on `Renderer` because
    // `renderer.ts` is frozen, so on `?renderer=pixi` this expression is
    // `undefined ?? null` and the minimap paints its own terrain -- which is
    // not a degradation, it is exactly what shipped. `renderer` is held here
    // as a `Renderer`, never as a backend, so the compiler is what keeps
    // this honest rather than a grep.
    //
    // The flip is here rather than in the renderer: the photograph comes
    // back in GL's row order (bottom row first) and `flipRows` is a pure
    // function with its own tests, where a GL readback is untestable --
    // canvas readback is black by design and `preserveDrawingBuffer` stays
    // off.
    groundImage: () => {
      const shot = renderer.captureGroundAlbedo?.(minimapSizeFor(map.width, map.height)) ?? null;
      if (shot === null) return null;
      if (shot === lastShot && lastFlipped !== null) return lastFlipped;
      lastShot = shot;
      lastFlipped = new ImageData(
        flipRows(shot.data, shot.width, shot.height),
        shot.width,
        shot.height
      );
      return lastFlipped;
    },
    // The three player gestures (Task 10). FORWARD REFERENCES, deliberately
    // and not by accident: `orderSink`, `intentWorld` and `minimap` itself
    // are all declared further down this same function, and these three
    // closures name them (`myLiving` is not one of them -- it is declared
    // above, and it is the SAME reading of "whose order is this" the armed
    // left-click path uses, so the two cannot drift). That is safe because none of them RUNS until a
    // pointer event, which cannot be delivered before `bootBattlefield`
    // returns -- by which time every one is initialised. The options object
    // is built here rather than after the instance, and `minimap` is a
    // `const` rather than a `let`, because moving this mount below
    // `intentWorld` (400 lines down, among the input listeners) would put the
    // one piece of body-mounted UI somewhere nobody would look for it.
    input: {
      jumpTo: (x, y) => {
        // `boxToTile` and `screenToWorld` both answer in TILE space, which is
        // what `camera.x`/`camera.y` are measured in (`project.ts` feeds them
        // straight to `isoX`/`isoY`), so there is no conversion here and
        // there must not be one.
        renderer.camera.x = x;
        renderer.camera.y = y;
        keepOnMap();
      },
      // The SAME resolver AND the same carrying-out as the canvas
      // contextmenu below: one `issueOrder`, called twice. A minimap order
      // that resolved differently from the identical click on the field
      // would be two answers to one question, and the one that would drift
      // first is the protected-structure refusal -- invisible on open ground
      // and only reported in the debrief.
      // The minimap has no hover: its order is never "over a hostile" (R-3).
      order: (x, y, mods) => {
        // An armed patrol takes no minimap order: the click puts it down, as the field's
        // right-click does (Q8).
        if (armedOrder === 'patrol') {
          armedOrder = null;
          patrolDraft = null;
          hud.note(t('intent.patrol.cancelled'), 'info');
          return;
        }
        voice.hint({ hostile: false });
        // GH-859 P1a: an armed formation is spent by a minimap click as by the field's: it goes there.
        if (formationArming.spend(x, y, mods.append) !== null) return;
        if (armedOrder === 'move') {
          armedOrder = null;
          issueMove(intentWorld, orderSink, myLiving(), x, y, { append: mods.append });
          return;
        }
        issueOrder(intentWorld, orderSink, myLiving(), x, y, mods);
      },
      // Local and silent to the sim (R-10): a mark on the minimap and a
      // marker on the field, nothing queued, nothing dispatched, no intent
      // kind. There is no second player to signal.
      ping: (x, y) => {
        minimap.ping(x, y, performance.now());
        renderer.addOrderMarker(x, y);
      },
    },
  });
  // Also on the body, and it carries its own pointer listeners and canvas.
  onDispose(() => minimap.destroy());
  // VR-01: a colour-vision change re-colours the world and the minimap at
  // once, as `theme.css` already does the HUD. Registered here, beside the
  // two sinks it drives, and unsubscribed by the battlefield's own disposer.
  onDispose(bindLiveTeamColors((fn) => req.settings.onChange(fn), cvdVariant, { renderer, minimap }));
  /** A unit mesh that failed -- at boot or arriving late -- as a HUD note,
   *  once per type, from the 1 Hz sweep. Loud beside the renderer's own
   *  console.error and the proxy box it draws (WP-A3.3, ruling 2). (A
   *  `failedArt` batch note for sprite sheets stood beside this until the
   *  sheets were retired.) */
  const reportedMeshFailures = new Set<string>();
  const reportMeshFailures = (): void => {
    for (const id of failedMesh) {
      if (reportedMeshFailures.has(id)) continue;
      reportedMeshFailures.add(id);
      // By the unit's NAME, never its id (PA-01). A structure or wreck id
      // has no unit type to name it by, so it gets the scenery sentence.
      const unitName = sim.unitTypes.find((u) => u.id === id)?.name;
      hud.note(
        unitName !== undefined ? t('main.note.meshFailed', { name: unitName }) : t('main.note.sceneryFailed'),
        'bad'
      );
    }
  };
  // The instrument, off by default now that the HUD is not built on top of it.
  const overlay = new DebugOverlay(document.body, sim, () => renderer.selection, __GAME_VERSION__);
  // Two panes on the body -- the status pane and the roll feed -- whether or
  // not the instrument was ever opened.
  onDispose(() => overlay.destroy());
  // DebugOverlay does not expose its own visibility, so the intent that
  // reports it is tracked here, kept in lockstep with every `toggle()` call.
  let overlayOn = false;

  // The escape hatches -- back to the campaign map, and the audio toggle --
  // are stamps in the HUD's top strip now (GH-153). The floating `rl-topbar`
  // that used to hold them sat top-centre, which is where the hold clock goes.

  // The orders, handed to the commander so they stay reachable after the
  // deployment screen is gone. Split the same way loading.ts reads them out,
  // so the bar continues that conversation rather than opening a second,
  // differently-punctuated one.
  if (mission?.briefing) hud.brief(briefingBeats(mission.briefing));

  // Mission start punctuation: the operation names itself before the first
  // order is given. Skippable — a replay for a better ROE should not have to
  // sit through it again.
  // Polish pass F (A10): the music steps down to the battle level as the
  // deploy gate clears, and the start cue says the clock is running.
  audio.setMusicScene('battle');
  // A11: the ground's own bed fades in under it -- picked from the map
  // (ambience.ts), stopped by the pause menu and by `leaveMission` above.
  // SWITCHED OFF (AMBIENCE_ENABLED, the lead's ruling 2026-10-09): null here,
  // so no bed starts and none is fetched.
  audio.setAmbience(ambienceBedToPlay(map));
  // GH-35: the vehicles' engines, until `leaveMission` above. A mission plays
  // every loop's data pick; the sandbox's `&engines=a|b` overrides them all,
  // so the lead can hear candidate A against B in the game.
  const engineChoice = enginesOf(mission, params);
  if (engineChoice.warning) console.warn(`[lions] ${engineChoice.warning}`);
  audio.startEngines(engineChoice.value);
  // The REVEAL (H3): the start cue, Shai's line and the title card, one
  // moment. With an intro it runs when the card lands in the commander bar
  // (`INTRO_MS.land`; reduced motion, when the fade ends), not over a
  // briefing that is still leaving; without one, here, as it always did.
  // Once only: a skip that lands the card early runs it, and the landing
  // timer it cancelled does not run it again.
  let revealed = false;
  const reveal = (): void => {
    if (revealed || !mission) return;
    revealed = true;
    audio.playCue(CRITICAL_CUES.missionStart);
    // AU-5: no bark while the start cue and the title card own the moment.
    voice.hush('start');
    // Shai on the net (A4): caption-only until the line is recorded.
    voice.onMission([], [{ event: 'mission_start' }]);
    const primaries = mission.objectives.filter((o) => o.primary !== false).length;
    // `dispatch` is the story voice (GDD §11); absent, this card behaves
    // exactly as it always has (`titleCard`'s own contract).
    hud.announce(mission.name ?? mission.id, t('main.announce.primaryObjectives', { n: primaries }), mission.dispatch);
  };
  if (introPlanned === null) reveal();
  // GH-1393: a resumed mission lands PAUSED, over the menu with Resume first: nobody is dropped into a running fight.
  if (resumed !== null) pause();

  const start = mission?.map.player_start;
  if (start) {
    renderer.camera.x = start[0];
    renderer.camera.y = start[1];
  } else if (spectating) {
    // GH-954 W1: a spectator belongs to neither camp: it opens on the middle of the map (the minimap jumps).
    renderer.camera.x = map.width / 2;
    renderer.camera.y = map.height / 2;
  } else if (netConfig !== null) {
    // A room's seat starts on its own camp, not on side 0's: its own END,
    // which follows the seat, not the side (LD1 -- a Sarim host is side 1 on
    // the friendly end). A sandbox room (no versus world) is side 0's end.
    const [cx, cy] = rk().campOf(anchors, versusWorld?.endOfSide[me] ?? 'friendly');
    renderer.camera.x = cx;
    renderer.camera.y = cy;
  }
  // H3: the camera lands where it stands now, and starts wider: zoom x0.6, a
  // third of the way toward the first primary objective's zone, clamped to
  // the map for the view at THAT zoom (`clampCamera`, keepOnMap's own
  // arithmetic), so an edge start does not open on void. Set now, so the
  // first world frame under the leaving briefing is already the start pose.
  if (introPlanned !== null && introPlanned.cameraMs > 0) {
    const end: IntroCamera = { x: renderer.camera.x, y: renderer.camera.y, zoom: renderer.camera.zoom };
    const from = introStartPose(end, introToward(mission?.objectives ?? [], map.zones, sim), (c) =>
      clampCamera(c, sim, { width: renderer.width, height: renderer.height })
    );
    introCam = { start: from, end };
    renderer.camera.x = from.x;
    renderer.camera.y = from.y;
    renderer.camera.zoom = from.zoom;
  }

  // Reinforcements and fire support: the dock, bottom left (GH-153 slice 3).
  let production: ReinforcementDock | null = null;
  /** Armed fire-support purchase awaiting a target, if any. */
  let armedSupport: SupportKind | null = null;
  // Field works (GH-277). A works kind armed from the dock owns the next map click, exactly
  // as `armedSupport` does -- and the two (and an armed order) are mutually exclusive.
  let armedWorks: string | null = null;
  /** The structure row of the own works the player has selected, -1 none. */
  let selectedWorks = -1;
  /** The armed work's preview is recomputed only when this changes: type and tile. */
  let worksKey = '';
  /** What the rings drawn for hovered / selected works were built from. */
  let worksRingKey = '';
  /** The cursor tooltip's lines for the armed work, rebuilt with the preview. */
  let worksTip: { text: string; bad: boolean }[] | null = null;
  /** GH-73 (B2): the tile a left press went down on while a run type was armed (the run's origin), else null. */
  let worksRunStart: { x: number; y: number } | null = null;
  // Free play's field works (`flags.works`: on in every KDF Free play since 18 Nov 2026, `freePlayDefaults`)
  // have no mission to raise a work through, so they get a runtime over a synthetic one
  // (`sandbox-works.ts`), held apart from `runtime` so no mission-only path wakes for it.
  let sandboxWorksRt: MissionRuntime | null = null;
  /** The unit types the `&works` sandbox loads a model for: its dock's menu (GH-277 forward camp). */
  const sandboxDockIds = sandboxUnitTypes({ tunnel: wantTunnel, sur: wantSur, civ: wantCiv, works: wantWorks });
  if (wantWorks && !mission && versusWorld === null && !inRoom) {
    sandboxWorksRt = startMission(
      sim,
      sandboxWorksMission(
        sim.structureTypes,
        sandboxWorksBuilders(sim, typeOf, anchors)
      ),
      {
        typeIdOf: (id) => typeOf.get(id) ?? 0,
        markers: map.markers,
        zones: map.zones,
        // GH-277 forward camp: a `&works` sandbox builds a unit from the line a forward camp opens. Every KDF unit the
        // sandbox loads a model for is on the menu at its JSON cost, ungated (a sandbox has no campaign).
        unitInfo: (id) => {
          const u = (units as Record<string, (typeof units)[keyof typeof units] | undefined>)[id];
          if (!u || u.faction !== 'kdf' || !sandboxDockIds.has(id)) return null;
          return {
            logistics: u.cost.logistics,
            buildTimeS: 'build_time_s' in u.cost ? u.cost.build_time_s : 20,
            population: 'population' in u.cost ? u.cost.population : 1,
            role: u.role,
          };
        },
      },
      renderer
    );
  }
  /** The runtime a field work is raised through: the mission's, the sandbox's, or (versus field works) a view of the
   *  room's works-only runtime bound to this seat's side. `worksSide` is the side every works command then carries. */
  const worksRt: WorksSeat | null = runtime ?? sandboxWorksRt ?? (roomWorksRt !== null ? rk().roomWorksSeat(roomWorksRt, me) : null);
  const worksSide: 0 | 1 = roomWorksRt !== null ? me : 0;
  /** F4: the camp line whose Set rally is armed, awaiting a ground click. */
  let armedRally: number | null = null;
  // GH-113: the intel calls' presentation -- the charge clock, the ready and
  // call announcements, the readouts. Read-only over the sim (invariant 4);
  // its outputs go to the HUD's own note(), the minimap's own flash() and the
  // announcer's own table, so it mounts nothing of its own. Torn down with
  // the screen: no readout lands on the next one, and the footprint goes.
  const intelMoments =
    runtime && mission?.resources
      ? new IntelMoments({ supportCost: (k) => runtime.supportCost(k), toFx: fx.from, viewer: me })
      : null;
  onDispose(() => {
    intelMoments?.dispose();
    renderer.aimFootprint = null;
  });
  /** Says one batch of intel outputs. Announcements are RETURNED, not
   *  spoken here: the tick hands them to its one `voice.onMission` call, so a
   *  call and a mission event in the same tick compete under one priority
   *  rule rather than talking over each other. */
  const sayIntel = (outs: readonly IntelOutput[]): AnnounceInput[] => {
    const announce: AnnounceInput[] = [];
    for (const o of outs) {
      if (o.kind === 'note') hud.note(t(o.key, o.params), o.tone, { tier: o.tier });
      else if (o.kind === 'breakdown') hud.note(breakdownLine(o), 'info', { tier: 'minor' });
      else if (o.kind === 'strikeResult') hud.note(strikeLine(o), o.civiliansKilled > 0 ? 'bad' : 'warn', { tier: 'important' });
      else if (o.kind === 'barrageResult') hud.note(barrageLine(o), o.civiliansKilled > 0 ? 'bad' : 'warn', { tier: 'important' });
      else if (o.kind === 'earn') {
        // F-Q7: the earn line, minor and info. Where a rise was taken is worded
        // exactly as the alert layer words its `{place}` (`placePhrase` over
        // the same `placeOf`), so the two cannot name one tile two ways.
        hud.note(
          o.cause === 'identified'
            ? t('intel.note.earnIdentified', { n: o.amount })
            : t('intel.note.earnHighGround', { n: o.amount, place: placePhrase([alertWorld.placeOf(o.at.x, o.at.y)]) }),
          'info',
          { tier: 'minor' }
        );
      } else if (o.kind === 'flash') minimap.flash(o.points, performance.now(), { tier: o.tier, tone: o.tone });
      else if (o.kind === 'announce') announce.push({ event: o.event });
      else if (o.kind === 'ready') production?.flashReady(o.support, performance.now(), READY_FLASH_MS);
    }
    return announce;
  };

  /** The selected units a `construct` order would take: the SAME set the placement click hands
   *  `requestConstruct`, and what the dock and the placement preview ask `constructReason` with,
   *  so a selected engineer that is busy still counts. Empty with none selected (the runtime's
   *  idle-carrier fallback then answers). */
  const ownBuilders = (): number[] =>
    renderer.selection.filter(
      (i) => isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1 && sim.unitTypes[sim.state.typeIdx[i]].canConstruct
    );
  /** An economy room's runtime (N3 Task 3): null in a mirror room and off a room. */
  const roomRt = economyRt;
  /** The units an economy room's dock lists: the viewer's side's resolved doctrine menu, in its
   *  order (N3 Task 6; GH-1383 slice 2 reads it from the world). Null off an economy room. */
  const roomMenu = roomRt !== null && versusWorld !== null ? rk().roomDockMenu(versusWorld.doctrineBySide[me]) : null;
  /** The viewer side's FIELDED catalogue by id (GH-1383 slice 2): the dock tile's price is the one the runtime charges (`unitInfo`). */
  const roomBook = roomRt !== null && versusWorld !== null ? new Map(versusWorld.catalogueBySide[me].map((u) => [u.id, u])) : null;
  /** Versus field works: the dock of a field-works room is its works group and purse alone, the seat's own side's. */
  const roomWorksDock: ProductionRuntime | null = roomWorksRt !== null ? rk().roomWorksDockRuntime(roomWorksRt, me) : null;
  // GH-2104: a replay has no dock: it is a surface for buying, and a replay buys nothing (it also writes `markSeen` to the settings).
  const dockRt: ProductionRuntime | null = replaying ? null :
    roomRt !== null ? rk().roomDockRuntime(roomRt, me) : roomWorksDock ?? (runtime && mission?.resources ? runtime : sandboxWorksRt);
  if (dockRt) {
    production = new ReinforcementDock(document.body, {
      onBought: (id) => {
        missionTelemetry?.onBought(id);
        replayLog.buy(sim.tickCount, id);
      },
      // Ruling 1 (WP-A3.3): a deferred buildable whose GLB has not landed --
      // or not been asked for yet -- draws nothing, so its tile says
      // "deploying" once bought. A FAILED type is not pending: it draws a
      // proxy box and has its own HUD note.
      meshPending: (id) => hasUnitMesh(id) && !meshReady.has(id) && !failedMesh.includes(id),
      units: (dockRt === roomWorksDock
        ? []
        : dockRt === sandboxWorksRt
        ? Object.values(units).filter((u) => u.faction === 'kdf' && u.role !== 'wounded' && sandboxDockIds.has(u.id))
        : roomMenu !== null
          ? roomMenu.map((id) => roomBook?.get(id) ?? (units as Record<string, (typeof units)[keyof typeof units]>)[id])
          // GH-707 P2: not the wounded -- the dock draws a tile for every unit it is handed, and a
          // casualty is no one's to build (it would read as a free "Wounded Soldier" at 0 logistics).
          : Object.values(units).filter((u) => u.faction === 'kdf' && u.role !== 'wounded')
      )
        .map((u) => {
          // The role bucket comes from the SIM's unit type, through the very
          // `roleBucket` call the selection chips make, so a Namer badged as a
          // transport on its chip cannot be badged as armour on its tile while
          // both are on screen. `typeOf` was filled from the same `units`
          // object above, so the lookup cannot miss.
          const typeIdx = typeOf.get(u.id);
          const simType = typeIdx === undefined ? undefined : sim.unitTypes[typeIdx];
          // `in` rather than `??`: these are JSON module imports, so a field
          // absent from SOME units is absent from the union's type as well.
          // Same narrowing `unitInfo` above already uses for `build_time_s`.
          const abilities = 'abilities' in u ? (u.abilities as string[]) : [];
          const bucket = simType === undefined ? ('soft' as const) : roleBucket(simType);
          return {
            id: u.id,
            name: localizedUnit(u).name,
            logistics: u.cost.logistics,
            // The runtime's own default when a unit declares none, so the
            // tooltip's `· 30s` and the bar it fills are one number.
            buildTimeS: 'build_time_s' in u.cost ? u.cost.build_time_s : 20,
            bucket,
            // The dock reads the SAME frame the chips do — `portraits` is
            // resolved from each sheet's own manifest, so the two cannot
            // disagree and neither goes stale when a rig renames its files.
            sprite: portraits[u.id] ?? null,
            spriteIsIcon: portraitIcons.has(u.id),
            // The same one read the chips and the card make.
            kit: kitLevelOf(u.id),
            // GH-1384: the branches the kit sign splits its corner star for (empty while the branch switch is closed).
            kitBranches: kitByType.get(u.id)?.branches ?? [],
            tags: doctrineTags(bucket, abilities),
            blurb: 'blurb' in u ? localizedUnit(u as { id: string; blurb?: string }).blurb : undefined,
            // What it takes of the population cap (schema default 1, a drone 0) --
            // the same read `unitInfo` above hands the runtime. Only words the
            // capped tile's "needs N" line; the cap itself is the runtime's call.
            population: 'population' in u.cost ? u.cost.population : 1,
            // The same gate `unitInfo` above hands `MissionRuntime`, so the tile's
            // lock sentence (`gateSentence`, via `dock-model.ts`'s `tileState`) can
            // never disagree with what the runtime is actually enforcing. A room's doctrine
            // menu IS the gate (N3 P-7): its runtime hands no unlock, so neither does the tile.
            unlock: roomMenu !== null ? undefined : kdfUnlockGate(u, boughtUnits),
          };
        }),
      runtime: dockRt,
      worksBuilders: ownBuilders,
      ledger,
      missionName: (id) => (missionManifest as Record<string, MissionSummary | undefined>)[id]?.name,
      // GH-229 bug 2: the same `ledgerStore.readAccount()` seam the garage
      // screen reads its own wallet through (line ~1001 above) -- never
      // `localStorage` directly. `undefined` when the store itself is
      // unavailable, which `ProductionOptions.credits`' doc comment says is
      // the one state with no number to show.
      // Not in a room: the brigade's credits are no currency of a match.
      // Versus field works: a field-works room's dock is a room's too, so it shows no brigade credits either.
      credits: roomMenu === null && roomWorksDock === null && ledgerStore.available ? ledgerStore.readAccount().balance : undefined,
      // N3 Task 6: the side this dock commands -- every order carries it -- and no fire
      // support in a versus room (LD5).
      side: me,
      support: !versusRoom,
      note: (html, tone) => hud.note(html, tone),
      // N2 D3: an accepted purchase is a `build` command down the frame path.
      dispatch: (cmd) => cmdSink.queueCommand(cmd),
      // N3 Task 4 (spec §11b.4 follow-up): in a paused room a buy is held before the
      // pre-check, with the pause notice, rather than noted "building" and then dropped.
      ...(room === null ? {} : { held: dockHeld(() => room.status(), () => { blockedNotes?.blocked(); }) }),
      onDeny: () => audio.playCue(CRITICAL_CUES.uiDeny),
      // Read at hover time, so a rebind in Settings shows on the next tooltip.
      hotkeyLabel: (kind) => keyLabel(bindings[SUPPORT[kind].action]),
      supportCharge: (kind) => {
        const cost = dockRt.supportCost(kind);
        const have = dockRt.intel;
        const name = t(SUPPORT[kind].name);
        return {
          fraction: Math.min(1, have / cost),
          title: have >= cost ? t('dock.support.charge.ready', { name }) : t('dock.support.charge.short', { name, have, cost }),
        };
      },
      onArm: (kind) => {
        // A works kind takes its own slot; a fire call keeps `armedSupport`. Arming either
        // clears the other, and arming nothing clears both (Escape and the tile toggle).
        armedSupport = kind === null || isWorksKind(kind) ? null : kind;
        armedWorks = isWorksKind(kind) ? kind.works : null;
        worksKey = '';
        // GH-73 (B2): a run being dragged belongs to the work that was armed when the press went down; re-arming drops it.
        worksRunStart = null;
        // The other half of the mutual exclusion in `orders.attackMove`: only
        // one armed mode can own the next click, and the one just asked for
        // wins.
        if (kind !== null) {
          armedOrder = null;
          patrolDraft = null;
          production?.setRallyArmed(null);
          formationArming.disarm();
        }
      },
      // F4: Set rally on a camp's row. The same mutual exclusion: arming a
      // rally disarms a support call and an order.
      onArmRally: (line) => {
        armedRally = line;
        if (line !== null) {
          armedOrder = null;
          patrolDraft = null;
          production?.setArmed(null);
          formationArming.disarm();
        }
      },
    });
  }
  // Also on the body, and only on a `resources` mission -- which is exactly
  // why the route walk leaves its soft-booted mission too. The board's first
  // card is `beit_sahwan_breach`, one of the nineteen missions that field a
  // dock; a walk that only ever left the two recon missions could not have
  // seen this one, and did not.
  onDispose(() => {
    production?.destroy();
    renderer.rallyMarks = null;
  });

  // --- input ---------------------------------------------------------------
  const canvas = renderer.canvas;
  // K-16: a lost graphics context used to leave a silent black canvas. Hold the
  // battle (nothing is drawn, so nothing should play out unseen) and put the
  // boot-failure card over it with Reload and the main menu. The listener comes
  // off in this screen's own disposer, which also runs before the renderer's
  // teardown releases the context on purpose -- that release must not read as
  // a loss.
  let contextCard: HTMLElement | null = null;
  // GH-3314: the sim is whole, so where Save and quit would be offered the mission is written for the campaign map to resume
  // (`context-loss-save.ts`). The card is already up; it is replaced only once something is known.
  const saveLostMission = (): void => {
    if (!canSave() || !errorStopCovers({ online: !transport.local, versus: versusRoom, watching })) return;
    const kit = sk;
    const running = runtime;
    const start = startInputs;
    const mission = resolvedMission;
    if (kit === null || running === null || start === null || mission === undefined) return;
    // Held like a pause with no menu: nothing ticks under the card and Escape opens nothing over it, so what is read below, after
    // the digest has loaded, is the mission at the loss.
    paused = true;
    closeOpenDialog();
    pauseHandle?.close();
    pauseHandle = null;
    audio.setPaused(true);
    hud.paintSpeed();
    void kit.saveAfterLoss({
      record: async () => {
        const contentDigest = await kit.loadContentDigest();
        if (disposed) return null;
        const cut = kit.cutMission(saveInput(kit, running, start, mission.id, contentDigest));
        if (!cut.ok) return null;
        const sealed = await kit.sealMission(cut.cut);
        return sealed.ok ? sealed.record : null;
      },
      store: () => kit.openSuspendStore(() => window.localStorage),
      disposed: () => disposed,
      show: (view) => {
        contextCard?.remove();
        contextCard = mountLostMission(document.body, view, {
          home: routes.menu(),
          missionName: (id) => (missionManifest as Record<string, MissionSummary | undefined>)[id]?.name,
          resume: () => window.location.assign(routes.mission(mission.id, { resume: true })),
        });
      },
    });
  };
  const unwatchContext = watchContextLoss(canvas, () => {
    if (disposed || missionError.stopped) return;
    console.error('[lions] the graphics context was lost mid-mission');
    gameSpeed = 0;
    contextCard = mountInterrupted(document.body, routes.menu());
    saveLostMission();
  });
  onDispose(() => {
    unwatchContext();
    contextCard?.remove();
    contextCard = null;
  });
  // Left drag = box select; a short click = single select.
  const dragBox = document.createElement('div');
  dragBox.className = 'rl-marquee';
  // On the BODY, not the stage -- it is positioned in client coordinates
  // against the canvas's bounding rect -- so the router cannot clear it and
  // this has to.
  document.body.appendChild(dragBox);
  onDispose(() => dragBox.remove());
  let dragStart: { x: number; y: number } | null = null;
  /** Last cursor position over the map, for keyboard-issued orders. */
  const lastCursor = { x: 0, y: 0 };
  // --- field works: placement preview, rings, selection (GH-277) -----------------
  const structureName = (typeId: string): string => sim.structureTypes.find((x) => x.id === typeId)?.name ?? typeId;
  const worksShapes = new Map<string, WorksShape | null>();
  const shapeOfWorks = (typeId: string): WorksShape | null => {
    let shape = worksShapes.get(typeId);
    if (shape === undefined) {
      const type = sim.structureTypes.find((x) => x.id === typeId);
      shape = type === undefined ? null : worksShapeOf(type);
      worksShapes.set(typeId, shape);
    }
    return shape;
  };
  /** GH-73 (B2): the sim's structure type of works `typeId` when it is laid as a run, else null. */
  const runTypeOf = (typeId: string): StructureType | null => {
    const type = sim.structureTypes.find((x) => x.id === typeId);
    return type?.buildable?.run === true ? type : null;
  };
  /** GH-73 (B2): what the runtime would take of the run dragged from `start` to the pointer's tile, `typeId` armed. */
  const planWorksRun = (typeId: string, start: { x: number; y: number }, to: { x: number; y: number }, builders: readonly number[]): RunPlan | null => {
    if (!worksRt) return null;
    const offer = worksRt.worksOffers().find((o) => o.typeId === typeId);
    const shape = runFromDrag(start.x, start.y, to.x, to.y, offer?.left ?? 0);
    const ids = builders.length > 0 ? builders : undefined;
    return planRun(start.x, start.y, shape, (len) => worksRt.constructReason(typeId, start.x, start.y, ids, worksSide, shape.dir, len));
  };
  /** GH-73 (B2): the run tooltip's facts line: tiles laid, their total price, and the build time with the selected builders. */
  const runFactsLine = (typeId: string, type: StructureType, tiles: number, builders: readonly number[]): string => {
    const offer = worksRt?.worksOffers().find((o) => o.typeId === typeId);
    const rates = builders.map((i) => sim.unitTypes[sim.state.typeIdx[i]].constructRate);
    const seconds = runBuildSeconds(tiles, type.buildable?.buildStep ?? 0, rates, TICKS_PER_SECOND);
    return t('works.run.facts', { n: tiles, logistics: (offer?.logistics ?? 0) * tiles, seconds });
  };
  /** The tile under a canvas pixel, the footprint's top-left (drawn centred on the footprint). */
  const worksTileAt = (px: number, py: number): { x: number; y: number } => {
    const g = pointerPoint(pointerView, sim, px, py).ground;
    return { x: Math.floor(g.x), y: Math.floor(g.y) };
  };
  /** The own works structure under a canvas pixel, else -1: a work the player raised, or any
   *  own structure that carries an aura. */
  const ownWorksAt = (px: number, py: number): number => {
    if (!worksRt) return -1;
    const at = pointerPoint(pointerView, sim, px, py);
    const st = sim.structureAt(Math.floor(at.x), Math.floor(at.y));
    if (st < 0) {
      // Nothing stands there yet: a site waiting for its builder is selectable by its footprint.
      const site = worksRt.unstakedWorksAt(Math.floor(at.x), Math.floor(at.y));
      return site === null ? -1 : siteSelection(site.site);
    }
    if (sim.structures.alive[st] === 0 || sim.structures.owner[st] !== me) return -1;
    return worksRt.worksAt(st) !== null || sim.structureTypes[sim.structures.typeIdx[st]].aura !== null ? st : -1;
  };
  /** Whether structure `st` draws rings on hover or selection: complete, with an aura, and
   *  ours -- or a side-1 works the viewer has identified. */
  const ringable = (st: number): boolean => {
    if (st < 0 || sim.structures.alive[st] === 0 || sim.structures.progress[st] < ONE) return false;
    if (sim.structureTypes[sim.structures.typeIdx[st]].aura === null) return false;
    const owner = sim.structures.owner[st];
    return owner === me || (owner >= 0 && sim.structureKnownTo(me, st));
  };
  const clearWorksPreview = (): void => {
    renderer.placementPreview = null;
    renderer.auraRingPreview = [];
    hud.showWorksTip(null, 0, 0);
    worksTip = null;
  };
  let lastBuilderKey = '';
  /** Per frame, from `updateHover`: the armed work's pad, rings and tooltip (recomputed only
   *  when the tile or type changes); otherwise the rings of a hovered or selected works. */
  const updateWorks = (hoverStruct: number, gx: number, gy: number): void => {
    // The dock's works tiles read the selected engineers: repaint on the frame the selection
    // changes, not at the next 4 Hz beat (and not never, with the sim paused).
    const builderKey = ownBuilders().join(',');
    if (builderKey !== lastBuilderKey) {
      lastBuilderKey = builderKey;
      production?.refresh();
    }
    // Any route that selects units (groups, minimap, Tab, chips, box) leaves the works
    // selection behind: one rule here instead of one per route.
    if (selectedWorks !== -1 && renderer.selection.length > 0) selectedWorks = -1;
    if (selectedWorks >= 0 && sim.structures.alive[selectedWorks] === 0) selectedWorks = -1;
    // An unstaked site selected earlier: once the stake lands the selection follows it to the
    // structure row; when the site goes (cancelled, refused) the selection goes.
    const selSite = siteOfSelection(selectedWorks);
    if (selSite >= 0) {
      const sw = sim.works;
      selectedWorks = sw.alive[selSite] === 0 ? -1 : sw.structure[selSite] >= 0 ? sw.structure[selSite] : selectedWorks;
    }
    if (armedWorks !== null && worksRt) {
      worksRingKey = '';
      const tx = Math.floor(gx);
      const ty = Math.floor(gy);
      const builders = ownBuilders();
      // GH-73 (B2): a run type previews the run dragged from the pressed tile (a run of one before the press), tile by tile.
      const runType = runTypeOf(armedWorks);
      if (runType !== null) {
        const start = worksRunStart ?? { x: tx, y: ty };
        const runKey = `run:${armedWorks}:${start.x}:${start.y}:${tx}:${ty}:${builders.join(',')}:${sim.tickCount >> 2}`;
        if (runKey !== worksKey) {
          worksKey = runKey;
          const plan = planWorksRun(armedWorks, start, { x: tx, y: ty }, builders);
          if (plan === null) {
            clearWorksPreview();
          } else {
            renderer.placementPreview = { x: start.x, y: start.y, w: 1, h: 1, valid: plan.send > 0, tiles: plan.tiles };
            renderer.auraRingPreview = [];
            worksTip = [
              ...(plan.why === null
                ? []
                : [{ text: t(placementRefusalKey(plan.why, () => worksRt.sealCutKind(armedWorks ?? '', start.x, start.y, plan.dir, plan.whyLen))), bad: true }]),
              ...(plan.send > 0 ? [{ text: runFactsLine(armedWorks, runType, plan.send, builders), bad: false }] : []),
            ];
          }
        }
        hud.showWorksTip(worksTip, lastCursor.x, lastCursor.y);
        return;
      }
      // The selection is in the key: selecting or deselecting an engineer re-asks the runtime.
      // `tickCount >> 2` (5 Hz) refreshes funds, occupancy and an engineer's death without
      // per-frame work.
      const key = `${armedWorks}:${tx}:${ty}:${builders.join(',')}:${sim.tickCount >> 2}`;
      if (key !== worksKey) {
        worksKey = key;
        const shape = shapeOfWorks(armedWorks);
        if (shape === null) {
          renderer.placementPreview = null;
          renderer.auraRingPreview = [];
          worksTip = null;
        } else {
          const typeId = armedWorks;
          const why = worksRt.constructReason(typeId, tx, ty, builders);
          const pv = worksPreview(shape, tx, ty, why);
          renderer.placementPreview = pv.pad;
          renderer.auraRingPreview = pv.rings;
          worksTip = [
            // GH-73 (B3): a seal names the ground it would wall off.
            ...(why === null ? [] : [{ text: t(placementRefusalKey(why, () => worksRt.sealCutKind(typeId, tx, ty))), bad: true }]),
            ...worksLegendKeys(shape).map((k) => ({ text: t(k), bad: false })),
          ];
        }
      }
      hud.showWorksTip(worksTip, lastCursor.x, lastCursor.y);
      return;
    }
    // Disarmed (`onArm` resets the key, so the key cannot say so): take the pad and tip down.
    if (renderer.placementPreview !== null || worksTip !== null) {
      worksKey = '';
      clearWorksPreview();
    }
    const a = ringable(hoverStruct) ? hoverStruct : -1;
    const b = ringable(selectedWorks) ? selectedWorks : -1;
    const ringKey = `${a}|${b}`;
    if (ringKey === worksRingKey) return;
    worksRingKey = ringKey;
    const rings = [];
    for (const st of a === b ? [a] : [a, b]) {
      if (st < 0) continue;
      const s = sim.structures;
      rings.push(...worksRings(worksShapeOf(sim.structureTypes[s.typeIdx[st]]), (s.minX[st] + s.maxX[st] + 1) / 2, (s.minY[st] + s.maxY[st] + 1) / 2));
    }
    renderer.auraRingPreview = rings;
  };
  onDispose(() => {
    renderer.placementPreview = null;
    renderer.auraRingPreview = [];
  });
  /** Whether the pointer is currently over the canvas -- edge pan (below) is
   *  gated on this AND the settings flag AND window focus (see the `blur`
   *  listener beside the canvas's own pointer listeners), so a pointer that
   *  is merely hovering some other part of the page, or one left behind by a
   *  window that lost focus mid-drag, never starts the camera moving. */
  let pointerInside = false;
  /** Alt/Option state as of the last pointer event — the resolver's `confirm`
   *  for the per-frame hover cursor. The click handlers read `ev.altKey`
   *  directly instead, since the event's own state is authoritative at the
   *  moment of the click. */
  let altHeld = false;
  /** The cursor key last written to the DOM, so the per-frame ticker only
   *  touches `canvas.dataset.cursor` when it actually changes. Compares the
   *  composite key (name plus badge), not the base name -- two badges over
   *  the same name would otherwise look unchanged and the write would be
   *  suppressed. */
  let lastCursorKey: string | null = null;
  /** Advances `canvas.dataset.cursorFrame` for whichever cursor in
   *  ANIMATED_CURSORS is currently showing (`attack`, `charge`) -- separate
   *  from the `lastCursorKey` state write above on purpose. `cursor` is not
   *  reliably repainted by a CSS-only animation with the mouse held still
   *  (see ANIMATED_CURSORS's comment in cursor.ts for what was and was not
   *  verified), so this drives the frame index from a plain `setInterval` at
   *  each cursor's own authored rate instead, using the exact JS-dataset-
   *  write mechanism `lastCursorKey` already relies on. Runs only while an
   *  animated cursor is actually showing: `cursorAnim.show` is called every
   *  `updateHover` tick (every rAF, ~60Hz) regardless of whether the state
   *  key changed that frame, but for every non-animated cursor -- the large
   *  majority of hover time -- its cost is one object-property lookup and an
   *  already-false comparison, no DOM write. The cost while an animated
   *  cursor *is* showing: one attribute write (`data-cursor-frame`) and its
   *  style invalidation, on this one canvas element, every `intervalMs` --
   *  each cursor's own rate, derived from `ORDER_SIGHT` as `round(periodMs /
   *  frames)` for the sight-driven names (225ms for `attack`) and authored
   *  directly for `charge`/`demolish` (200ms/300ms) -- see ANIMATED_CURSORS
   *  in cursor.ts for the full set -- not once per rendered frame.
   *
   *  The driver itself (cursor-anim.ts) additionally pauses -- writing frame
   *  0, the rest pose -- under `prefers-reduced-motion` and while the tab is
   *  hidden. `refresh()` is what notices a change in either: the
   *  `visibilitychange` listener below, and the settings bus, since a motion
   *  preference can change mid-mission from the settings panel and cannot
   *  wait for the next cursor-name change to take effect. */
  const cursorAnim = cursorAnimDriver(ANIMATED_CURSORS, {
    writeFrame: (frame) => {
      canvas.dataset.cursorFrame = String(frame);
    },
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    reducedMotion: prefersReducedMotion,
    hidden: () => document.visibilityState === 'hidden',
  });
  // A `setInterval` outlives the document's attention span, not just the
  // frame loop: left running it writes `data-cursor-frame` to a detached
  // canvas several times a second for the rest of the session.
  onDispose(() => cursorAnim.dispose());
  const onVisibilityChange = (): void => cursorAnim.refresh();
  document.addEventListener('visibilitychange', onVisibilityChange);
  onDispose(() => document.removeEventListener('visibilitychange', onVisibilityChange));
  // The settings bus already notifies on every change (`applySettings`
  // writes `data-motion` first, so `prefersReducedMotion()` sees the new
  // value by the time this fires). `bus` itself lives in `main()`'s own
  // scope, one level up from `bootBattlefield` -- but `req.settings.onChange`
  // (settings.ts's `SettingsDeps`, passed into every battlefield request) is
  // that same bus's `onChange`, and IS reachable here, already relied on for
  // the `bindings` keymap subscription further down (a rebind made from the
  // pause menu must reach the key listener without a re-boot). Subscribing it
  // means a motion toggle mid-mission pauses the cursor immediately rather
  // than waiting for the next name change to notice.
  onDispose(req.settings.onChange(() => cursorAnim.refresh()));
  const canvasXY = (ev: PointerEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  };
  // Every command the player issues goes through here. The tutorial subscribes
  // to the same stream, which is the only way it learns about selection and
  // overlay — facts the sim does not have.
  const intentListeners: ((intent: PlayerIntent) => void)[] = [];
  // The command goes to the TRANSPORT, never straight into the sim: in a
  // room it reaches both sims in the same frame, and in single-player the
  // `LocalTransport` hands it to the next tick exactly as `queueCommand` did.
  // Orders wait while the room is paused, for both seats (N1b lead ruling M-4,
  // R-B27): the room would refuse the cmd, so none is sent -- nothing is
  // buffered for the resume -- and the feed says why. A refused order is no
  // order: the listeners (voice, telemetry, the replay log) never see it.
  // Identical feed lines merge, so a spammed click does not flood the feed.
  const dispatch = (intent: PlayerIntent): void => {
    // GH-954 W1: a spectator orders nothing. Every right-click, hotkey, minimap gesture and dock click ends here
    // (selection is the renderer's own and never passes through); no intent is applied or observed.
    if (watching) return;
    let refused = false;
    applyIntent(
      room === null ? transport : roomOrderSink(() => room.status(), transport, () => { refused = true; }, netConfig?.mode, undefined, netConfig?.map, roomKindOf(netConfig)),
      intent,
      sim
    );
    if (refused) {
      blockedNotes?.blocked();
      return;
    }
    for (const fn of intentListeners) fn(intent);
  };
  intentListeners.push((intent) => voice.observe(intent));
  // The feed line for a pinned or broken unit's order (GH-262). `applyIntent`
  // above only queues the command; `sim.state` is still pre-order here, which
  // is exactly the state the rule wants to read.
  let pinnedNoteState = INITIAL_PINNED_NOTE;
  intentListeners.push((intent) => {
    const result = pinnedOrderNote(
      pinnedNoteState,
      intent,
      {
        pinned: (id) => isPinned(sim.state, id),
        routed: (id) => sim.state.routed[id] === 1,
        soft: (id) => sim.unitTypes[sim.state.typeIdx[id]].isSoft,
      },
      performance.now()
    );
    pinnedNoteState = result.state;
    if (result.line) hud.note(...alertNotice(result.line));
  });
  // Counted after `applyIntent` has run: an observer, like the voice (GH-254).
  intentListeners.push((intent) => missionTelemetry?.onIntent(intent));
  // GH-464: and recorded, at the tick it was issued, for a Bug note's replay.
  intentListeners.push((intent) => replayLog.record(sim.tickCount, intent));
  /** Where a resolved right-click's three effects land. Built once and passed
   *  to `issueOrder` by both pointing surfaces. */
  const orderSink: OrderSink = {
    dispatch,
    note: (text, tone) => hud.note(text, tone),
    marker: orderMarker,
    // Polish pass F: an order that resolved to nothing says so.
    deny: () => audio.playCue(CRITICAL_CUES.uiDeny),
  };

  // The tutorial gets read-only lookups, never the sim itself — it must not be
  // able to queue a command (invariant 4).
  // `tutorials` is keyed by tutorial id (e.g. "beit_sahwan_0"), not by mission
  // id — the mission each entry teaches is its own `.mission` field, so the
  // match has to search by that rather than index directly by `missionId`.
  const stepList = Object.values(
    tutorials as Record<
      string,
      ({ id: string; mission: string; steps: StepJson[]; completes?: string } & TutorialHudJson) | undefined
    >
  ).find((t) => t?.mission === missionId);
  let tut: TutorialState | null = null;
  /** GH-345: recompute the disclosure set from the tutorial as it stands.
   *  Cheap (a set of at most eighteen), and called wherever `tut` changes. */
  const refreshHudShown = (): void => {
    hudShown = watcherHud() ?? hudVisibility(tut, stepList ?? null, (mission ?? null) as MissionHudJson | null);
  };
  /** Where the camera stood when the tutorial first ticked, for beat 1's
   *  `camera` predicate. Captured lazily on that first tick rather than at
   *  init, so a boot-time camera placement is not counted as the player's. */
  let tutCameraStart: { x: number; y: number } | null = null;
  /** The last hover the tutorial was told about, projection included: an
   *  enemy that becomes identified under a still cursor is a new fact. */
  let lastHoverProjection: FireState | null = null;
  /** Whether the Conduct beat currently holds the invoice open. */
  let tutInvoiceOpen = false;
  /** GH-184: each production line's `contested` as the tutorial last read
   *  it, so `productionInputs` can report the paused and resumed edges. */
  let tutLineContested: boolean[] = [];
  /** GH-184: the player's purchases that have already deployed (side-0
   *  `built`), so `productionInputs` counts purchases, not the line. */
  let tutDeployed = 0;
  let telemetryTutIndex = -1;
  let tutPanel: TutorialPanel | null = null;
  // Companions for the hover dispatch in `updateHover`: it runs every frame,
  // and an unchanged hover is not a new thing the player did, so these hold
  // the last-dispatched values to gate on a real change.
  let lastHoverEntity = -1;
  let lastHoverStructure = -1;
  // Two ways to be taught: you have not been yet, or you asked to be again.
  // Without the second, the done flag is a one-way door — the lesson is gone
  // for good and only ?fresh=1 brings it back, at the cost of the campaign.
  const tutorialReplay = params.get('tutorial') !== null;
  // GH-2104: never in a replay: its steps complete objectives from the camera and the clicks, which a replay does not have.
  if (
    mission &&
    !replaying &&
    stepList &&
    (tutorialReplay || !ledgerStore.tutorialDone())
  ) {
    tut = initTutorial(stepList.steps, performance.now());
    refreshHudShown();
    tutPanel = tutorialPanel(document.body, {
      tutorialId: stepList.id,
      onSkip: () => {
        tut = null;
        refreshHudShown();
        tutPanel?.destroy();
        tutPanel = null;
        renderer.clearTutorialFocus();
      },
    });
    // Also on the body. `destroy()` is idempotent-by-nulling here: whichever
    // of Skip and the teardown runs first leaves the other with nothing.
    onDispose(() => {
      tutPanel?.destroy();
      tutPanel = null;
    });
    intentListeners.push((intent) => {
      if (!tut) return;
      // GH-2077: `typeIdOf` lets the take-command beat ask for the SQUAD, not for any selection (a click on empty ground, or on the drone).
      tut = advance(tut, { kind: 'intent', intent, typeIdOf: (id) => sim.unitTypes[sim.state.typeIdx[id]]?.id ?? '' }, performance.now());
    });
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    dragStart = canvasXY(ev);
    // GH-73 (B2): an armed run type lays its run from the pressed tile; box select is suspended while it is armed.
    worksRunStart = armedWorks !== null && runTypeOf(armedWorks) !== null ? worksTileAt(dragStart.x, dragStart.y) : null;
    if (worksRunStart !== null) worksKey = '';
  });
  // Edge pan's own presence gate. `pointerleave` covers the ordinary case (the
  // mouse crosses back onto the HUD or off the window into the OS chrome);
  // `blur` covers the one it cannot -- a window that loses focus (Alt-Tab, a
  // dev-tools click) while the OS never delivers a `pointerleave` at all,
  // which would otherwise leave `pointerInside` stuck true and the camera
  // panning under an unfocused window.
  canvas.addEventListener('pointerenter', () => {
    pointerInside = true;
  });
  canvas.addEventListener('pointerleave', () => {
    pointerInside = false;
  });
  onWindow('blur', () => {
    pointerInside = false;
  });
  onWindow('pointermove', (ev) => {
    // Position and modifier state only. The hover work this used to do
    // inline — screenToWorld, structureAt, the garrison check, and the O(N)
    // entity scan — moved to the ticker (below), which runs it once per
    // frame instead of once per raw pointer event. lastCursor still has to
    // update here: the 'f' smoke key reads it for the live pointer position.
    const hp = canvasXY(ev);
    lastCursor.x = hp.x;
    lastCursor.y = hp.y;
    altHeld = ev.altKey;

    if (!dragStart || worksRunStart !== null) return;
    const p = canvasXY(ev);
    const rect = canvas.getBoundingClientRect();
    dragBox.style.display = 'block';
    dragBox.style.left = `${rect.left + Math.min(dragStart.x, p.x)}px`;
    dragBox.style.top = `${rect.top + Math.min(dragStart.y, p.y)}px`;
    dragBox.style.width = `${Math.abs(p.x - dragStart.x)}px`;
    dragBox.style.height = `${Math.abs(p.y - dragStart.y)}px`;
  });
  onWindow('pointerup', (ev) => {
    if (ev.button !== 0 || !dragStart) return;
    const p = canvasXY(ev);
    // GH-73 (B2): the release lays the dragged run (a click, a run of one): one `raiseWorks` with its dir and the length of
    // its longest valid prefix. Shift keeps the work armed for the next run.
    const runStart = worksRunStart;
    worksRunStart = null;
    // A run the player disarmed (or swapped for another mode) while the button was down is dropped with the gesture: the
    // box select stayed hidden for it, so it must not select either.
    if (runStart !== null && (armedWorks === null || runTypeOf(armedWorks) === null || !worksRt)) {
      worksKey = '';
      dragStart = null;
      dragBox.style.display = 'none';
      return;
    }
    if (runStart !== null && armedWorks !== null && worksRt) {
      const typeId = armedWorks;
      const builders = ownBuilders();
      const plan = planWorksRun(typeId, runStart, worksTileAt(p.x, p.y), builders);
      const out = plan === null || plan.send < 1
        ? { ok: false as const, why: plan?.why ?? null }
        : callWorks(worksRt, cmdSink, typeId, runStart.x, runStart.y, builders, worksSide, { dir: plan.dir, len: plan.send });
      if (out.ok) {
        if (builders.length > 0) {
          voice.hint({ hostile: false });
          voice.observe({ kind: 'order', verb: 'move', ids: builders, x: runStart.x, y: runStart.y, append: false });
        }
        renderer.addOrderMarker(runStart.x + 0.5, runStart.y + 0.5);
        if (!ev.shiftKey) production?.setArmed(null);
      } else {
        const why = out.why;
        // The plan's refusal is asked of the prefix it refused; a refusal from the call itself, of the tiles it sent.
        const tiles = plan === null ? 1 : plan.send < 1 ? plan.whyLen : plan.send;
        if (why !== null) hud.note(t(placementRefusalKey(why, () => worksRt.sealCutKind(typeId, runStart.x, runStart.y, plan?.dir ?? 0, tiles))), 'mute');
        audio.playCue(CRITICAL_CUES.uiDeny);
      }
      worksKey = '';
      dragStart = null;
      dragBox.style.display = 'none';
      return;
    }
    const moved = Math.hypot(p.x - dragStart.x, p.y - dragStart.y);
    if (moved < 6) {
      // F4: an armed Set rally spends this click: a rally where the runtime
      // takes one (disarm, the mark for a few seconds, no cue), the deny cue
      // and a note where it refuses -- and it stays armed, so the player tries
      // again rather than starting over. Before support: arming one disarms
      // the other, so at most one is ever set.
      const rallyRt = runtime ?? economyRt;
      if (armedRally !== null && rallyRt) {
        const line = armedRally;
        const out = callRally(rallyRt, cmdSink, line, pointerView, sim, p.x, p.y, me);
        if (out.ok) {
          production?.setRallyArmed(null);
          production?.flashRally(line, performance.now());
        } else {
          hud.note(t('dock.note.rallyRefused'), 'mute');
          audio.playCue(CRITICAL_CUES.uiDeny);
        }
        dragStart = null;
        dragBox.style.display = 'none';
        return;
      }
      const w = renderer.screenToWorld(p.x, p.y);
      // Ask the resolver what this click means, rather than reading
      // armedSupport directly — the same question slice 2's cursor will ask.
      // The resolver only names the call (it cannot know whether the
      // runtime will accept it), so pointerup still owns making the call,
      // dispatching the real outcome, and choosing the note from it.
      const res = resolvePointer(intentWorld, {
        ids: [],
        x: w.x,
        y: w.y,
        append: false,
        armed: armedSupport,
        confirm: ev.altKey,
      });
      if (res.armed && runtime) {
        const call = res.armed;
        // F-Q10: the click aims through `pointerPoint`, so a wall pixel is the
        // building; `out.x/y` is the one point the dispatch, the marker and
        // the announcer all use.
        // N2 D3: `callSupport` pre-checks with `canSupport` and sends a
        // `support` command to `cmdSink`; the spend lands in `runTick`'s
        // `applyQueued`, before `intelMoments.beforeTick`, so the sweep's
        // board snapshot sees the same before/after as when the click spent.
        const out = callSupport(runtime, cmdSink, call, pointerView, sim, p.x, p.y);
        dispatch({ kind: 'support', call, x: out.x, y: out.y, accepted: out.ok });
        if (out.ok && intelMoments) {
          // GH-113: "inbound -- 3 s" / "on the way", one announcer line and a
          // ring on the minimap, in place of "called on (x, y)" -- grid
          // coordinates no player reads.
          const say = sayIntel(intelMoments.called(call, out.x, out.y, sim.tickCount));
          if (say.length > 0) voice.onMission([], say);
        } else {
          // Reuses the dock's own SUPPORT word keys (production.ts) so a call's
          // name reads the same on the tile and in the notice that confirms it.
          const wordKey = SUPPORT[call].word;
          hud.note(
            out.ok
              ? t('main.note.supportCalled', { name: t(wordKey) })
              : t(out.why === 'intel' ? 'main.note.supportRefused' : 'main.note.supportNoCaller'),
            out.ok ? 'info' : 'mute'
          );
        }
        if (out.ok) {
          renderer.addOrderMarker(out.x, out.y);
          // GH-748: the aircraft over the call. The command is applied on
          // the next tick, hence `+ 1`; the first round re-anchors it exactly.
          // GH-782: the same plan goes to the audio (jet, rotor, whistles), so
          // the sound and the picture share one clock.
          audio.supportPlan(renderer.supportCalled(call, out.x, out.y, sim.tickCount + 1));
        }
        else audio.playCue(CRITICAL_CUES.uiDeny);
        production?.setArmed(null);
        dragStart = null;
        dragBox.style.display = 'none';
        return;
      }
      // Field works (GH-277): the armed work spends this click on the tile under the pointer,
      // with the selected engineers as its builders. Shift keeps it armed for a second one.
      if (armedWorks !== null && worksRt) {
        const typeId = armedWorks;
        const tile = worksTileAt(p.x, p.y);
        const builders = ownBuilders();
        // Check, then send (N2, D3): a `raiseWorks` command down the order sink, priced by the
        // runtime in `applyQueued` before the next tick -- never a direct `requestConstruct`.
        const out = callWorks(worksRt, cmdSink, typeId, tile.x, tile.y, builders, worksSide);
        if (out.ok) {
          // The engineers' acknowledgement is the move family's: the voice hears a move intent,
          // the sim, the replay and telemetry hear nothing but the `construct` command.
          if (builders.length > 0) {
            voice.hint({ hostile: false });
            voice.observe({ kind: 'order', verb: 'move', ids: builders, x: tile.x, y: tile.y, append: false });
          }
          renderer.addOrderMarker(tile.x + 0.5, tile.y + 0.5);
          if (!ev.shiftKey) production?.setArmed(null);
        } else {
          const why = out.why;
          if (why !== null) hud.note(t(placementRefusalKey(why, () => worksRt.sealCutKind(typeId, tile.x, tile.y))), 'mute');
          audio.playCue(CRITICAL_CUES.uiDeny);
        }
        worksKey = '';
        dragStart = null;
        dragBox.style.display = 'none';
        return;
      }
      // GH-859 P1a: an armed formation spends this click as its march. `resolveFormationOrder` decides (the hover
      // cursor reads the same), Shift queues, and it disarms whether or not the ground was taken.
      if (formationArming.armed() !== null) {
        const at = pointerPoint(pointerView, sim, p.x, p.y);
        voice.hint({ hostile: false });
        formationArming.spend(at.x, at.y, ev.shiftKey);
        dragStart = null;
        dragBox.style.display = 'none';
        return;
      }
      // An armed order (GH-153's order row) spends this click instead of
      // selecting with it. Attack-move resolves through `resolvePointer` with
      // the same arguments the contextmenu handler passes, so the armed
      // left-click and the right-click are the same order and not two that
      // look alike — Shift still queues, Alt still confirms fire on a
      // protected site. Smoke goes through the same `runVerb` the `f` key
      // does, with this click's point instead of the cursor's.
      // Lane A mock (Q7, Q9): an armed patrol spends this click as a waypoint. Refused ground
      // (rock, a wall, off the map) keeps it armed with the deny cue, as Set rally does; a
      // Shift-click adds a point and stays armed; a plain click, or the 4th point, sends the one
      // `setStance{patrol}` and disarms.
      if (armedOrder === 'patrol') {
        // No draft can only mean a bug elsewhere: put the mode down rather than let the click
        // fall through to the generic armed branch below as an attack-move (review M-1).
        if (patrolDraft === null) {
          armedOrder = null;
          dragStart = null;
          dragBox.style.display = 'none';
          return;
        }
        const at = pointerPoint(pointerView, sim, p.x, p.y);
        const out = patrolClick(patrolDraft, intentWorld, at.x, at.y, ev.shiftKey);
        if (out.kind === 'refused') {
          hud.note(t('intent.patrol.refused'), 'mute');
          audio.playCue(CRITICAL_CUES.uiDeny);
        } else if (out.kind === 'added') {
          patrolDraft = out.draft;
          orderMarker(at.x, at.y);
          hud.note(t('intent.patrol.point', { n: out.draft.points.length, max: MAX_PATROL_WAYPOINTS }), 'info');
        } else {
          armedOrder = null;
          patrolDraft = null;
          voice.hint({ hostile: false });
          dispatch(out.intent);
          for (const q of out.intent.points) orderMarker(q.x, q.y);
        }
        dragStart = null;
        dragBox.style.display = 'none';
        return;
      }
      // GH-3031 slice 4: the armed Breach button spends this click as a breach or as nothing. A refusal (nobody inside,
      // the player's own building, a wall or a gate) keeps it armed with the deny cue, as Set rally and the patrol do
      // on refused ground; a sent order puts it down. The point is the hover cursor's own (a wall is its building).
      // With nobody left selected who can breach, the mode is put down and this is an ordinary click.
      if (armedOrder === 'breach' && !breachTeamSelected(breachWorld, myLiving())) armedOrder = null;
      if (armedOrder === 'breach') {
        const at = pointerPoint(pointerView, sim, p.x, p.y);
        const res = resolveBreachOrder(breachWorld, { ids: myLiving(), x: at.x, y: at.y, open: breachRoomOpen });
        if (res.note) hud.note(res.note.text, res.note.tone);
        if (res.refused) {
          audio.playCue(CRITICAL_CUES.uiDeny);
        } else {
          armedOrder = null;
          for (const intent of res.intents) dispatch(intent);
          if (res.marker) orderMarker(at.x, at.y);
        }
        dragStart = null;
        dragBox.style.display = 'none';
        return;
      }
      if (armedOrder !== null) {
        const spend = armedOrder;
        armedOrder = null;
        if (spend === 'smoke') {
          runVerb('smoke', w);
        } else if (spend === 'unload') {
          // GH-698: the armed Unload's point, through the same `runVerb` the U key uses.
          runVerb('dismount', w, true);
        } else if (spend === 'move') {
          // The plain move, to the point the hover cursor read (PA-14: a
          // building's wall is the building, and a building is refused as
          // impassable): the same `issueMove` the right click and the
          // minimap call.
          const at = pointerPoint(pointerView, sim, p.x, p.y);
          voice.hint({ hostile: false });
          issueMove(intentWorld, orderSink, myLiving(), at.x, at.y, { append: ev.shiftKey });
        } else {
          // The right-click's own point (PA-14): a building's wall is the
          // building, and an enemy body is that enemy (R-9, R-13). It is the
          // right click's own `issueOrder`, so the armed chip's left click
          // and the right click are the same order by construction.
          const at = pointerPoint(pointerView, sim, p.x, p.y);
          voice.hint({ hostile: at.hostile >= 0 });
          issueOrder(intentWorld, orderSink, myLiving(), at.x, at.y, {
            append: ev.shiftKey,
            confirm: ev.altKey,
            hostile: at.hostile,
            ...(at.hostileAt ? { hostileAt: at.hostileAt } : {}),
            wounded: at.wounded,
            ...(at.woundedAt ? { woundedAt: at.woundedAt } : {}),
            damaged: at.damaged,
            ...(at.damagedAt ? { damagedAt: at.damagedAt } : {}),
          });
        }
        dragStart = null;
        dragBox.style.display = 'none';
        return;
      }
      // The pixel, not `w`: a click on a unit's body meets the ground behind
      // it, which in a group is the next unit's (`unitAtScreen`).
      const hit = renderer.unitAtScreen(p.x, p.y);
      renderer.selection = hit >= 0 ? [hit] : [];
      // Field works: nothing under the pointer but one of our works selects it.
      selectedWorks = hit >= 0 ? -1 : ownWorksAt(p.x, p.y);
      dispatch({ kind: 'select', ids: renderer.selection, via: 'click' });
    } else {
      // GH-859 P1a: a box select changes the selection, so an armed formation is put down, not carried to the next click.
      formationArming.drag();
      selectedWorks = -1;
      renderer.selection = renderer
        .unitsInScreenRect(dragStart.x, dragStart.y, p.x, p.y)
        .filter((i) => isOwnSide(sim.state.side[i], me));
      dispatch({ kind: 'select', ids: renderer.selection, via: 'box' });
    }
    dragStart = null;
    dragBox.style.display = 'none';
  });
  // The resolver's view of the world. One adapter (`simIntentWorld`,
  // input/pointer.ts), so the click and the hover cursor ask the same object
  // the same questions -- and so does pointer.test.ts.
  const intentWorld: IntentWorld = simIntentWorld(sim, (x, y) => {
    // zoneContains is shared with stepRoe's fire/strike branches (task 1) so
    // the warning here and the ROE penalty in the sim cannot drift by a tile.
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    for (const name of mission?.roe?.flagged_zones ?? []) {
      if (zoneContains(map.zones[name], tx, ty)) return true;
    }
    // The sandbox has no mission and therefore no declared no-fire ground,
    // so `?sandbox=<map>&roe` supplies some. Without it the protected X is
    // unreachable on four of the five shipped maps -- only
    // wadi_halam_basin contains a civic hall.
    for (const z of sandboxZones) {
      if (zoneContains(z, tx, ty)) return true;
    }
    return false;
  }, me, versusRoom);
  /** The armed combat formation (R/T/Y or the row's buttons): armed state, the key rule and the click's spend live in
   *  `input/formation-arming.ts`, where a spec can reach them; this only wires the world in. */
  const formationArming = createFormationArming({
    row: (armed) => formationRow({ formationsOpen: formationsOpen(), closedReason: formationClosedNow(), units: formationUnitFacts(sim, myLiving()) }, armed),
    ids: formationOrderIds,
    world: intentWorld,
    sink: orderSink,
    open: formationsOpen,
    reason: formationClosedNow,
    classOf: (i) => formationClassOfUnit(sim, i),
    // The arm note is a promise about the next click: taken back when that click spends it or the arm is put down.
    retire: (text, tone) => hud.retireNote(text, tone),
    // Two armed modes cannot both own the next click: arming a formation disarms every other.
    onArmed: () => {
      armedOrder = null;
      patrolDraft = null;
      armedSupport = null;
      armedWorks = null;
      production?.setArmed(null);
      production?.setRallyArmed(null);
    },
  });
  /**
   * The "Below ground" strip (GH-681): built only for a seat that OWNS a
   * route -- the Sarim seat of a KDF-v-Sarim room. Single-player and the KDF
   * seat own none, so nothing is mounted and nothing below changes for them.
   * On `document.body`, so taken down here (the disposer contract).
   */
  let belowStrip: BelowGroundStrip | null = null;
  if (Array.from({ length: sim.tunnelCount }, (_, r) => ownsRoute(sim, me, r)).some(Boolean)) {
    const strip = mountBelowGround(document.body, {
      state: () => sim.state,
      entityCount: () => sim.entityCount,
      viewer: me,
      routeId: (r) => map.tunnels[r]?.id,
      typeOf: (id) => sim.unitTypes[sim.state.typeIdx[id]].id,
      nameOf: (typeId) => sim.unitTypes.find((u) => u.id === typeId)?.name ?? typeId,
      iconOf: (typeId) => unitIcon(typeId, 'chip')?.url ?? null,
      vent: (ids, mode) => dispatch({ kind: 'vent', ids, mode }),
    });
    belowStrip = strip;
    onDispose(() => {
      strip.dispose();
      belowStrip = null;
    });
  }
  /**
   * Everything the alert layer may ask about the world (`ui/alerts.ts`'s own
   * `AlertWorld`), built once beside `intentWorld` above and for the same
   * reason: the model stays a pure function over a fixture. The adapter is
   * `ui/alert-world.ts`'s since WP-P5, so a test can drive it with a real
   * runtime; the one thing only this file has is the camera, which is what
   * `placeOf` asks -- through the renderer's own projection, never a copy of
   * it (CLAUDE.md), against the canvas the player is looking at.
   */
  const alertWorld = alertWorldFor({
    sim,
    runtime: () => runtime,
    mission: resolvedMission ?? null,
    map,
    units: units as Readonly<Record<string, { name?: string } | undefined>>,
    unitName: textUnitName,
    placeOf: (x, y) => placeOnScreen(renderer.worldToScreen(x, y), canvas.clientWidth, canvas.clientHeight),
    viewer: me,
  });
  /** Carried across ticks: when each entity last made the feed, and which
   *  waves have been announced. Copy-on-write inside `alertsForTick`, so this
   *  is only ever reassigned, never mutated. */
  let alertState = initAlertState();
  /** Where the jump key goes: the latest important or major alert, or a
   *  minor one while nothing heavier has happened (`nextJump`, WP-P5). A
   *  plain local: presentation state read by exactly one keydown case. */
  let jumpTarget: JumpTarget | null = null;
  /** S-F F2 C3: when the world draws side 0's supply routes -- while the
   *  strip's logistics figure is held, or for `ROUTE_JUMP_SHOW_MS` after a
   *  jump lands on a supply alert, on the frame clock -- written every frame
   *  in the loop below. Presentation only; nothing the sim reads. */
  const supplyRouteDisplay = new SupplyRouteDisplay();
  onDispose(() => {
    renderer.supplyRoutes = null;
  });

  canvas.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    // PA-14: the point the hover cursor read, so a click on a building's
    // upper wall orders onto the building, not the ground hidden behind it.
    const w = pointerPoint(pointerView, sim, ev.clientX - rect.left, ev.clientY - rect.top);
    // F4: a right-click while Set rally is armed disarms it and orders
    // nothing -- the rally is the camp's, and the click was meant for it.
    if (armedRally !== null) {
      production?.setRallyArmed(null);
      hud.note(t('dock.note.rallyCancelled'), 'info');
      return;
    }
    // Field works (GH-268): a right-click while a work is armed puts it down and orders nothing.
    if (armedWorks !== null) {
      production?.setArmed(null);
      return;
    }
    // GH-859 P1a: a right-click while a formation is armed puts it down and orders nothing.
    if (formationArming.disarm()) return;
    // Lane A mock (Q8): a right-click while a patrol is armed drops every pending point and
    // sends nothing -- rally's rule, since a patrol is a multi-click mode like it.
    if (armedOrder === 'patrol') {
      armedOrder = null;
      patrolDraft = null;
      hud.note(t('intent.patrol.cancelled'), 'info');
      return;
    }
    // `issueOrder` rather than a resolve-and-dispatch written out here: since
    // Task 10 the minimap issues the same order from the same function, and
    // this call and that one are the whole of it.
    //
    // It passes `armed: null` for both of us, and that is not an omission: a
    // right-click issues an ordinary order and must never spend an armed
    // support call — only pointerup's left-click can do that.
    // Alt held means the player is deliberately confirming fire on a
    // protected structure. Ctrl is not it: on macOS, Ctrl+left-click fires
    // this same contextmenu with ctrlKey true, and ctrl-click is the
    // standard Mac idiom for opening a context menu — that click already
    // means "confirmed attack," not "let me reconsider."
    // The armed plain Move (L1 reopened) is spent by either button: a right
    // click while it is armed is the move, to the ground under the pointer,
    // and disarms it. Smoke and attack-move stay as they were -- a right
    // click while THEY are armed is still the ordinary attack-move.
    if (armedOrder === 'move') {
      armedOrder = null;
      voice.hint({ hostile: false });
      issueMove(intentWorld, orderSink, myLiving(), w.x, w.y, { append: ev.shiftKey });
      return;
    }
    voice.hint({ hostile: w.hostile >= 0 });
    issueOrder(intentWorld, orderSink, myLiving(), w.x, w.y, {
      append: ev.shiftKey,
      confirm: ev.altKey,
      // The same enemy id the hover cursor and the fire panel read (R-13).
      hostile: w.hostile,
      ...(w.hostileAt ? { hostileAt: w.hostileAt } : {}),
      wounded: w.wounded,
      ...(w.woundedAt ? { woundedAt: w.woundedAt } : {}),
      damaged: w.damaged,
      ...(w.damagedAt ? { damagedAt: w.damagedAt } : {}),
    });
  });
  // The keyboard, as data (Task 5): `resolveKey` is the one place a raw
  // `KeyboardEvent` becomes an action id, and everything below dispatches on
  // the id rather than the letter. Read live off the settings store and
  // re-read on every change, the same way `panSpeed` already does below --
  // a rebind made from the pause menu (Task 6) over a running mission must
  // reach this listener without a re-boot.
  let bindings = bindingsFrom(req.settings.get().controls.bindings);
  onDispose(req.settings.onChange((next) => {
    bindings = bindingsFrom(next.controls.bindings);
  }));
  const keys = new Set<string>();
  /** The pan's own velocity, eased by `stepPan` in the frame loop. */
  const panVel: PanVelocity = { right: 0, down: 0 };
  /**
   * Keep the camera on the map (WP-P1, PA-04): applied after every PLAYER
   * camera move -- pan, wheel zoom, the minimap, the alert and idle-unit
   * jumps and control-group centring -- and nowhere else. The dev and tool
   * paths (`__lions.goto`, `__lions.camera`, a capture's own placement) set
   * the camera exactly where they say, so a capture framed past an edge is
   * not silently moved, and nothing clamps a camera nobody touched.
   */
  const keepOnMap = (): void => {
    const c = clampCamera(renderer.camera, sim, { width: renderer.width, height: renderer.height });
    renderer.camera.x = c.x;
    renderer.camera.y = c.y;
  };
  // Control groups 1–9, and double-tap tracking for camera centring.
  const groups = new Map<number, number[]>();
  let lastGroupKey = -1;
  let lastGroupAt = 0;
  /**
   * The recall half of control groups: a bare digit selects the slot's
   * surviving members, and a second recall of the SAME slot inside 400ms
   * centres the camera on them. Extracted (Task 11) so the group bar's click
   * runs through this exact function rather than a second copy of it — R-2's
   * "not a second mechanism" is true in the code, not only in the plan. The
   * assign half (ctrl/cmd+digit) stays inline in the keydown case below,
   * since nothing else needs to trigger it.
   *
   * Sharing `lastGroupKey`/`lastGroupAt` with the keydown case means the
   * double-tap-to-centre gesture is input-agnostic: pressing digit `3` twice,
   * clicking the bar's slot-3 chip twice, or one of each within the window,
   * all centre the camera the same way, because this function does not know
   * or care which input reached it.
   */
  const recallGroup = (slot: number): void => {
    const members = (groups.get(slot) ?? []).filter((i) => sim.state.alive[i] === 1);
    groups.set(slot, members);
    if (members.length === 0) return;
    renderer.selection = members;
    dispatch({ kind: 'group', slot, action: 'recall' });
    const now = performance.now();
    if (lastGroupKey === slot && now - lastGroupAt < 400) {
      let cx = 0;
      let cy = 0;
      for (const i of members) {
        cx += fx.toNumber(sim.state.posX[i]);
        cy += fx.toNumber(sim.state.posY[i]);
      }
      renderer.camera.x = cx / members.length;
      renderer.camera.y = cy / members.length;
      keepOnMap();
    }
    lastGroupKey = slot;
    lastGroupAt = now;
  };
  // The control-group bar (Task 11, R-2): a surface over `groups` above, with
  // no state of its own. `groupColor` reads the exact palette entries
  // `renderer.unitGroup`'s own badge already draws with, so the chip and the
  // badge can never drift apart. `onRecall` is `recallGroup` itself -- not a
  // wrapper, not a second path.
  const groupUnitFacts = (id: number): { alive: boolean; hp: number; hpMax: number } | null => {
    if (id < 0 || id >= sim.capacity) return null;
    const type = sim.unitTypes[sim.state.typeIdx[id]];
    return {
      alive: sim.state.alive[id] === 1,
      hp: fx.toNumber(sim.state.hp[id]),
      hpMax: fx.toNumber(type.hp),
    };
  };
  const groupsBar = groupBar(document.body, {
    chips: () => groupChips(groups, groupUnitFacts),
    onRecall: recallGroup,
    groupColor: (slot) => opts.groupColors[slot - 1],
  });
  onDispose(() => groupsBar.dispose());
  onWindow('blur', () => keys.clear());
  onWindow('keydown', (ev) => {
    // D18 (GH-464): a focused text field owns its keys. The pause menu's capture
    // guard already stops them (`pause.ts`); this is the line for a field on
    // no modal at all -- the debrief's one-line rating note -- where `h` would
    // otherwise still halt and `w` still pan while the player types.
    if (isTextEntry(ev.target)) return;
    // N1b task 9 (R-B12): in a room, a bare Enter opens the chat. Not a keymap
    // action, so single-player's Controls and F1 card are unchanged; never over
    // a dialog or the pause menu.
    // N4a (D11 as ruled): Enter does NOT accept an advisor's proposal -- a
    // player reaching for chat would take it by accident. Accept is the panel's
    // button or its 2 s deadline; Enter always opens the chat (`roomEnterAction`).
    if (netChat !== null && rk().roomEnterAction(ev, { inRoom: true, modalOpen: isDialogOpen() || pauseHandle !== null || netEnd !== null }, advisorPanel) === 'chat') {
      ev.preventDefault();
      netChat.open();
      return;
    }
    // The keydown listener used to be an if-chain of literals -- one per
    // bound key, and a second copy of each letter living in
    // `selection-model.ts`'s ORDERS with nothing keeping the two in step.
    // `resolveKey` is the one place a raw event becomes an action id now,
    // and this switch is the one place an action id becomes a call.
    const action = resolveKey(bindings, ev);
    // I1 (final review): ONE guard for the whole handler, not one per case.
    // With a modal up, the only key this listener may still act on is a camera
    // pan -- see `passesThroughModal` for why that one is not a game verb, and
    // for what Tab was doing behind an open dialog before this line existed.
    // It covers the control-group digits below the switch too, which are not a
    // `case` at all and so could never have been guarded case by case.
    //
    // This is a SECOND line of defence, deliberately: both modals already
    // `stopPropagation()` in the capture phase, so in the normal course this
    // listener never runs at all while one is open. What it defends against is
    // the abnormal course -- a modal whose listener is missing (C1) or one that
    // passes a key through on purpose (Tab, Enter, Escape, and the pause menu's
    // pan exemption).
    if (isDialogOpen() && !passesThroughModal(action)) return;
    switch (action) {
      case 'move':
        orders.move();
        break;
      case 'patrol':
        orders.patrol();
        break;
      // GH-859 P1a: R/T/Y arm a combat formation through the same function as the row's buttons.
      case 'formationColumn':
      case 'formationAttack':
      case 'formationAmbush':
        formationArming.press(action);
        break;
      case 'halt':
        // The four bound verbs go through `orders`, which is the very object
        // the HUD's order row calls (GH-153). A key and its button are one
        // function.
        orders.halt();
        break;
      case 'cycleChips':
        // Final review, ruling 2: nothing while the objectives tracker is
        // open. Tab there belongs to the tracker's own focus trap
        // (`openObjectives` installs it), which has already moved focus by the
        // time this bubble listener runs -- and `isDialogOpen()` does not know
        // the tracker, so the handler-wide guard above lets Tab through. Left
        // alone, one keypress moved focus inside the tracker AND walked the
        // lime frame along the chips behind it: two answers to one key, one
        // of them on a surface the player is not looking at.
        if (objectivesOpen) break;
        // Tab walks the lime frame along the selection chips. Swallowed only
        // when there is something to walk: taking the browser's own focus
        // traversal on a screen with no chips would be a key spent on
        // nothing.
        if (hud.cycleChipFocus()) ev.preventDefault();
        break;
      case 'selectAll':
        ev.preventDefault(); // browser select-all
        renderer.selection = [];
        for (let i = 0; i < sim.entityCount; i++) {
          if (isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1) renderer.selection.push(i);
        }
        break;
      case 'overlay':
        overlay.toggle();
        overlayOn = !overlayOn;
        dispatch({ kind: 'overlay', on: overlayOn });
        break;
      // Mount up / dismount / smoke: the same resolver the right-click uses,
      // asked with a KeyContext instead of a PointerContext. The keys are
      // unchanged; what moved is where the eligibility rules live -- and, as
      // of GH-153, WHERE THE CALL LIVES: `orders` above is the same object
      // the HUD's order row clicks, so Load's key and the Load button are one
      // code path rather than two that have to keep agreeing.
      case 'load':
        orders.load();
        break;
      case 'unload':
        orders.unload();
        break;
      case 'production':
        // The dock's label reads `Reinforcements · B`, and this is what makes
        // that true. It moves keyboard focus onto the first tile the player
        // could actually spend on; from there the tiles are ordinary
        // buttons, so Tab walks them and Enter buys. A label naming a key
        // that did nothing is the same drift slice 2 refused when it
        // declined to print `Attack-move A`.
        // Task 9: this key press IS using the dock, unlike merely reading its
        // hint -- the one place `lions.seen.dock` is ever earned. Gated on
        // `production` actually existing: the key is bound whether or not
        // this mission fields a dock, and a press that did nothing must not
        // be recorded as having taught anything.
        // GH-345: a hidden dock is inert, its key included.
        if (!isShown('dock')) break;
        if (production) {
          seen.dock = true;
          noteHintSeen('dock');
        }
        production?.focusFirst();
        break;
      case 'smoke':
        // Smoke quick-casts at the cursor rather than arming, which is what
        // it has always done and what a hand already on the mouse wants. The
        // Smoke BUTTON arms instead -- see `armOrder` for why a button
        // cannot quick-cast -- and both end in this same call.
        runVerb('smoke');
        break;
      // S-F Task 3: Z Q C V press the dock's four fire-support tiles -- the very
      // `press` a click on a tile runs, so a key and its tile are one path (the
      // GH-153 rule). With no dock (a mission without `resources`) there is
      // nothing to press and nothing is played: the key is bound either way.
      // The modal guard above already ran, and none of the four passes it.
      case 'supportScreen':
      case 'supportBarrage':
      case 'supportSweep':
      case 'supportStrike': {
        // A hidden dock is inert, its keys included (GH-345), and a held key
        // must not re-toggle the arming: both live in `supportKeyTarget`.
        const kind = supportKeyTarget(action, isShown('dock'), ev.repeat, (a) => SUPPORT_KINDS.find((k) => SUPPORT[k].action === a));
        if (kind !== null) production?.press(kind);
        break;
      }
      case 'jumpToAlert':
        // Space is also the activation key of whatever holds focus, and the
        // dock's `focusFirst()` and a Tab onto a chip both leave a button
        // focused -- so the jump stands down and does NOT preventDefault,
        // leaving the control its own key (`shouldYieldSpace`, keymap.ts).
        if (shouldYieldSpace(document.activeElement)) break;
        // The camera, and nothing else: no selection change, no order. The
        // key answers "what just happened, and where" -- deciding what to do
        // about it is still the player's.
        if (jumpTarget) {
          renderer.camera.x = jumpTarget.at.x;
          renderer.camera.y = jumpTarget.at.y;
          keepOnMap();
          // S-F F2 C3: landing on a supply alert shows the line it is about.
          if (jumpTarget.kind === 'supply') supplyRouteDisplay.jumpLanded(performance.now());
        } else {
          // Not padding. A key that does nothing and says nothing is
          // indistinguishable from a key that is broken -- the lesson the
          // campaign board's locked-ground `aria-live` line records, and the
          // reason `?sandbox` warns an unknown flag by name rather than
          // ignoring it.
          hud.note(t('hud.jump.nothing'), 'mute');
        }
        break;
      case 'idleNext': {
        // The idle-unit finder (Task 11, GDD §6). `ids` is every living
        // side-0 entity, in ascending id order -- the same population and
        // order `selectAll` above walks -- and `nextIdle` cycles the search
        // forward from the currently selected unit (so pressing the key
        // again advances rather than re-selecting the same one), wrapping
        // once back to the front. A selection that is not a single unit
        // (nothing, or a box of several) has no "current" to continue from,
        // so the search starts at the front.
        const ids: number[] = [];
        for (let i = 0; i < sim.entityCount; i++) {
          if (isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1) ids.push(i);
        }
        const idleFactsOf = (id: number): IdleFacts => ({
          alive: sim.state.alive[id] === 1,
          side: sim.state.side[id],
          moving: sim.state.moving[id] === 1,
          waypoints: sim.waypointCount(id),
          curTarget: sim.state.curTarget[id],
          curStructure: sim.state.curStructure[id],
          demoTarget: sim.state.demoTarget[id],
          carriedBy: sim.state.carriedBy[id],
          garrisonedIn: sim.state.garrisonedIn[id],
        });
        const after = renderer.selection.length === 1 ? renderer.selection[0] : -1;
        const id = nextIdle(ids, after, (i) => isIdle(idleFactsOf(i), me));
        if (id >= 0) {
          renderer.selection = [id];
          dispatch({ kind: 'select', ids: [id], via: 'click' });
          renderer.camera.x = fx.toNumber(sim.state.posX[id]);
          renderer.camera.y = fx.toNumber(sim.state.posY[id]);
          keepOnMap();
        } else {
          // Same "say why" rule as the jump key just above: nothing found
          // and nothing said is indistinguishable from a broken key.
          hud.note(t('hud.idle.none'), 'mute');
        }
        break;
      }
      case 'keysOverlay':
        // F1 is the browser's own help key everywhere else on the page --
        // always swallowed here, on the open. Blocked over the pause menu by
        // the handler-wide guard above (`isDialogOpen()`, `keysOverlay` is
        // not a pan), the same way every other verb in this switch already
        // is. `toggleKeysOverlay` is a toggle, but fix round 1 (C1) moved the
        // CLOSE half off this case: `.rl-keys` is a dialog now
        // (`isDialogOpen()`, `ui/confirm.ts`), so once it is open this
        // handler-wide guard refuses `keysOverlay` too, and a second F1
        // never reaches this `case` at all -- it is `keys-overlay.ts`'s own
        // capture-phase guard that sees it and closes the card.
        ev.preventDefault();
        toggleKeysOverlay();
        break;
      case 'mute':
        audioMuted = audio.toggle();
        hud.paintMute(); // the key and the strip's chip are one state, both ways
        // Same wording as the strip's own mute chip title (`hud.ts`'s
        // `paintMute`, `hud.mute.muted`/`hud.mute.unmuted`): the key and the
        // chip say the same thing about the same state.
        hud.note(t(audioMuted ? 'hud.mute.muted' : 'hud.mute.unmuted'), 'mute');
        break;
      case 'veto':
        // N4a (D11): X vetoes the advisor's proposal that shows. Nothing showing
        // (or no advisor at all) and the key does nothing, as it always did.
        if (advisorPanel?.veto()) ev.preventDefault();
        break;
      case 'pause': {
        // Fix wave I1: the in-mission objectives tracker (the strip's `+N`
        // popover, `openObjectives`/`closeObjectives` above) had no keyboard
        // dismiss of its own, so Escape used to fall straight through to the
        // logic below and stack the pause menu ON TOP of an open tracker
        // instead of closing it -- `isDialogOpen()` does not know about
        // `.rl-obj-panel--tracker`. `escapeTarget` (`input/keymap.ts`) is the
        // one place this priority is decided; it hands the tracker Escape
        // first, exclusively, so there is exactly one thing a bare Escape
        // does at a time.
        const target = escapeTarget(objectivesOpen, isDialogOpen(), anyArmed(armedOrder, armedSupport, armedRally, armedWorks, formationArming.armed()));
        if (target === 'closeTracker') {
          closeObjectives();
          break;
        }
        if (target === 'none') break;
        // GH-264, widened: Escape used to do nothing once a sweep/strike was
        // armed from the dock, OR an attack-move/smoke order was armed from
        // the order row -- only clicking the same control again disarmed it.
        // The issue that opened this fix named only the support half and
        // assumed the other two already had a rung; they did not, so all
        // three are cancelled together here. `production?.setArmed(null)` is
        // the same call the dock's own tile-toggle makes (clears the lime
        // highlight and calls `onArm(null)`, which nulls `armedSupport`);
        // nulling `armedOrder` directly is the same reset `armOrder` and the
        // mutual-exclusion branches above already do. Both are unconditional
        // -- disarming whichever one was NOT armed is a no-op -- so this one
        // rung covers all three without needing to know which fired. The
        // cursor (`updateCursor` below reads both every frame) falls back to
        // normal on the next frame; the order row's highlight follows on the
        // HUD's own 4 Hz repaint, so within about 250 ms.
        if (target === 'disarm') {
          armedOrder = null;
          patrolDraft = null;
          formationArming.disarm();
          production?.setArmed(null);
          production?.setRallyArmed(null);
          break;
        }
        // Fix round 1: this listener is the OLDEST bubble listener on
        // `window` (registered once at boot, long before any dialog
        // exists), so on a bare Escape it used to run BEFORE any dialog's
        // own Escape handler and act on Escape regardless of what was
        // already open -- resuming the game (and tearing the pause menu
        // down) while the player only meant to cancel a "Restart the
        // mission?" confirm stacked on top of it, or opening this menu
        // under the HUD's own "Leave the mission?" confirm. The game now
        // only OPENS the menu, and only when nothing else already owns
        // Escape: not already paused, no confirm or pause modal in the DOM
        // (`isDialogOpen`, `ui/confirm.ts`), and the mission has not ended.
        // Resuming stays exclusively the modal's own job (its bubble Escape
        // handler and its Resume button, both calling `resume` -- see the
        // comment above `pause`).
        //
        // `target === 'pause'` already implies `!isDialogOpen()` (folded into
        // `escapeTarget` above); `pause.test.ts`'s stand-in mirrors this
        // expression. N1b task 10 (R-B11): nor once a versus match's result
        // is on screen -- `escapeOpensPause`, `net/room-pause.ts`.
        if (escapeOpensPause({ paused, missionEnded, matchOver: netEnd !== null })) pause();
        break;
      }
      case 'panUp':
      case 'panDown':
      case 'panLeft':
      case 'panRight':
        // The PHYSICAL key, not the action -- W and the physical Up arrow are
        // two different keys that both resolve to `panUp`, and storing the
        // action here would collapse them onto one Set entry, so releasing
        // whichever key's `keyup` happens to fire first would stop the pan
        // while the other was still held. `heldAction` (below, in the render
        // loop) is what turns a set of physical keys back into "is this
        // direction held right now".
        keys.add(ev.key.toLowerCase());
        break;
      case null:
        break; // the digit branches below stay exactly as they are
    }

    // Control groups: Ctrl/Cmd+digit assigns the selection, digit recalls it,
    // double-tap centres the camera on the group.
    // GH-345: a hidden group bar is inert -- no assign, no recall.
    if (ev.key >= '1' && ev.key <= '9' && isShown('groups')) {
      const slot = Number(ev.key);
      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault();
        const mine = renderer.selection.filter(
          (i) => isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1
        );
        for (let g = 1; g <= 9; g++) {
          if (g !== slot) groups.set(g, (groups.get(g) ?? []).filter((i) => !mine.includes(i)));
        }
        groups.set(slot, mine);
        for (let i = 0; i < sim.capacity; i++) {
          if (renderer.unitGroup[i] === slot) renderer.unitGroup[i] = 0;
        }
        for (const i of mine) renderer.unitGroup[i] = slot;
        dispatch({ kind: 'group', slot, action: 'assign' });
        hud.note(
          mine.length
            ? t('main.note.groupAssigned', { slot, n: mine.length })
            : t('main.note.groupCleared', { slot }),
          'live'
        );
      } else {
        recallGroup(slot);
      }
    }
  });
  // Deletes the physical key regardless of what it resolves to NOW -- `keys`
  // was populated by physical key, so removal has to match by physical key
  // too, and a delete of something never added is a harmless no-op.
  onWindow('keyup', (ev) => keys.delete(ev.key.toLowerCase()));
  /** Set the camera zoom to `z` (clamped), keeping the point under the cursor
   *  fixed when zoom-to-cursor is on, and the view on the map. The one place a
   *  wheel zoom lands, whether it is instant (reduced motion) or one frame of
   *  a glide. */
  const applyZoom = (z: number): void => {
    if (req.settings.get().controls.zoomToCursor) {
      const before = renderer.screenToWorld(lastCursor.x, lastCursor.y);
      renderer.camera.zoom = clampZoom(z);
      const after = renderer.screenToWorld(lastCursor.x, lastCursor.y);
      const anchored = zoomAnchor(renderer.camera, before, after);
      renderer.camera.x = anchored.x;
      renderer.camera.y = anchored.y;
    } else {
      renderer.camera.zoom = clampZoom(z);
    }
    // Zooming out near an edge would otherwise open up empty ground.
    keepOnMap();
  };
  /** The zoom in flight, if any (`stepZoomGlide`, eased in the frame loop). */
  let zoomGlide: ZoomGlide | null = null;
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    // Proportional to how far the wheel turned (one mouse notch is still
    // 1.1x): a trackpad's stream of small deltas zooms smoothly instead of
    // stepping 10% per event. A notch glides over ~150 ms; under reduced
    // motion it lands at once.
    const plan = planZoom(
      zoomGlide,
      renderer.camera.zoom,
      wheelZoomFactor(ev.deltaY, ev.deltaMode),
      prefersReducedMotion()
    );
    zoomGlide = plan.glide;
    if (plan.glide === null) applyZoom(plan.zoom);
  });

  // Middle-mouse drag grabs the ground (`createPanDrag`): position-based, so
  // frame-rate independent, and it stops the moment the cursor does. It kills
  // any key-pan momentum on the way in, so the two never fight.
  const panDrag = createPanDrag();
  canvas.addEventListener('pointerdown', (ev) => {
    if (!isPanDragButton(ev.button)) return;
    ev.preventDefault();
    const p = canvasXY(ev);
    panDrag.start(p.x, p.y);
    panVel.right = 0;
    panVel.down = 0;
  });
  // Middle-click also starts the browser's autoscroll on some platforms.
  canvas.addEventListener('mousedown', (ev) => {
    if (isPanDragButton(ev.button)) ev.preventDefault();
  });
  onWindow('pointermove', (ev) => {
    if (!panDrag.active) return;
    const p = canvasXY(ev);
    const d = panDrag.move(p.x, p.y, renderer.camera.zoom);
    if (d === null) return;
    renderer.camera.x += d.dx;
    renderer.camera.y += d.dy;
    keepOnMap();
  });
  onWindow('pointerup', (ev) => {
    if (isPanDragButton(ev.button)) panDrag.end();
  });
  onWindow('blur', () => panDrag.end());

  /** Where one tick's alerts land (`ui/alerts.ts` decides WHAT is worth
   *  saying; this decides WHERE it goes): the feed line, the minimap ring, the
   *  jump key, and one cue. Shared by a mission and a Free Play sandbox, so
   *  the two can never word or place the same loss differently. */
  /** The quiet catch-up (N1b follow-up, `net/catch-up.ts`): which ticks of a
   *  batch are far behind the live edge, and whether the one being run is.
   *  Presentation only -- nothing the sim reads. Single-player holds no
   *  backlog, so it is never quiet. */
  const catchUpQuiet = new CatchUpQuiet();
  let tickQuiet = false;
  const announceAlerts = (result: { state: AlertState; alerts: Alert[] }): void => {
    alertState = result.state;
    // An alert from a tick far behind the live edge is history: its cooldown
    // state above is kept, and its chime, voice hush, feed line and minimap
    // flash are not (a rejoin's replay would otherwise fill the feed).
    if (tickQuiet) return;
    // One cue for the tick, the most urgent (`tickCue`): two chimes at once
    // read as noise. The feed below still carries every line.
    const cue = tickCue(result.alerts.map((a) => a.cue));
    if (cue) audio.playCue(cue);
    // AU-5 (audio plan §5.1): nothing at or below a death call talks over a
    // major alert for the next moment.
    if (cue === ALERT_CUE.major) voice.hush('major');
    for (const a of result.alerts) {
      // `alertNotice` escapes the unit NAME `alert.unitLost` interpolates
      // (shell upgrade Phase 3, Task 10); this was `t(key, params)`, raw.
      // The tier styles the line (WP-P5, C3) and ranks the jump key.
      if (a.line) hud.note(...alertNotice(a.line), { tier: a.tier });
      if (a.marks.length > 0) minimap.flash(a.marks, performance.now(), { tier: a.tier, tone: a.tone });
      jumpTarget = nextJump(jumpTarget, a.tier, a.at, a.kind);
    }
  };

  // --- fixed-tick loop with render interpolation ---------------------------
  const runTick = (): void => {
    // N2 Task 5 (D3): the dock's `build` and the armed click's `support`
    // commands, set aside by the sim, are priced and spent here, FIRST --
    // before `intelMoments.beforeTick` and before `sim.tick()`, which discards
    // anything still set aside (R-3). A sweep's `reveal` and a strike's
    // `callStrike` therefore enter the sim queue after this frame's other
    // orders: they run last in their tick, deterministically.
    // `&works`' synthetic runtime prices its `raiseWorks`/`cancelWorks` the same way.
    // A versus room ticks through `matchTick`, the body the AI harness runs too (N3 Task 3):
    // its economy runtime, when the room has one, prices the frame's set-aside commands and
    // steps over the tick. A room has no mission, works runtime or intel moments, so the
    // other branch is exactly what every non-room boot ran before.
    let ranQueued: number;
    let events: SimEvent[];
    /** The economy runtime's events this tick (N3 Task 6); `[]` in a mirror room and off one. */
    let roomEvents: MissionEvent[] = [];
    if (versusWorld !== null) {
      const out = rk().matchTick(versusWorld);
      events = out.sim;
      roomEvents = out.mission;
      // A purchase landed: repaint the dock now rather than at the next 4 Hz beat.
      ranQueued = roomEvents.length;
    } else {
      ranQueued = runtime && mission ? runtime.applyQueued() : sandboxWorksRt ? sandboxWorksRt.applyQueued() : 0;
      intelMoments?.beforeTick(sim);
      events = sim.tick();
    }
    tickQuiet = catchUpQuiet.next();
    renderer.snapshot();
    belowStrip?.update();
    // A tick far behind the live edge throws no burst, plays no sound and
    // speaks no line; the state the same events carry is kept (net/catch-up.ts).
    renderer.setQuiet?.(tickQuiet);
    renderer.onEvents(events);
    renderer.setQuiet?.(false);
    audio.setListener(renderer.camera);
    if (!tickQuiet) audio.onEvents(events, sim);
    // GH-35: engine loops follow each vehicle's speed. Fog-gated by the
    // renderer's own query, so an engine never gives away a hidden enemy.
    if (!tickQuiet) audio.updateEngines(sim, (wx, wy) => renderer.isVisible(wx, wy));
    pinnedSince.onEvents(events);
    if (!tickQuiet) voice.onTick(events);
    // GH-3300: the enemy thrown out of a breached building, said only where this screen's fog shows him.
    if (!tickQuiet) for (let n = breachesSeenEmptied(events, breachSight); n > 0; n--) hud.note(t('intent.breach.farSide'), 'warn', { tier: 'important' });
    // GH-3300: asked every tick, so a stretch of quiet catch-up ticks does not leave it a stale clock to compare with.
    const interrupted = breachInterrupted();
    if (interrupted > 0 && !tickQuiet) hud.note(t('intent.breach.interrupted'), 'warn', { tier: 'important' });
    // PA-25: a Free Play sandbox has no runtime, and the alert layer below
    // used to run only beside one -- so a sandbox fight left the feed empty.
    // The sim half of the layer needs nothing a mission has; the one mission
    // event it reads, a loss of ours, is derived by the runtime's own rule.
    // Nothing is scored: no objective, wave or Conduct line exists here.
    // A room adds its own runtime's purchases (N3 Task 6), each seat hearing its own only.
    if (!mission) announceAlerts(roomAlertsForTick(alertState, events, roomEvents, alertWorld, sim.tickCount));
    // GH-1904: the "Medic!" call below rides the mission runtime; a Free Play has none, so it is raised here.
    const medic = freePlayMedicInputs({ mission: !!mission, room: versusWorld !== null, quiet: tickQuiet }, events, (id) => sim.state.side[id], me);
    if (medic.length > 0) voice.onMission([], medic);
    if (economyRt !== null && !tickQuiet) voice.onMission(roomArrivals(roomEvents));
    // Versus field works: each seat hears its own works' events (started, refused, complete, cancelled, destroyed), worded
    // as a mission's are.
    if (roomWorksRt !== null && !tickQuiet) {
      for (const mev of roomEvents) {
        if (mev.kind !== 'works' || mev.side !== me) continue;
        const line = worksEventNotice(mev, structureName(mev.typeId));
        if (line) hud.note(line[0], line[1]);
      }
    }
    // `&works`: the synthetic runtime settles the sim's answers (charges, refunds, counts) and
    // words the works events; nothing else of a mission runs for it.
    if (sandboxWorksRt) {
      for (const mev of sandboxWorksRt.step(events)) {
        if (mev.kind !== 'works') continue;
        const line = worksEventNotice(mev, structureName(mev.typeId));
        if (line) hud.note(line[0], line[1]);
      }
    }
    if (runtime && mission) {
      const missionEvents = runtime.step(events);
      // The renderer subscribes to the MISSION's events as well as the sim's.
      // The one it reads today is `evacuated`: `MissionRuntime` clears `alive`
      // for a civilian who reaches the refuge with the same write a casualty
      // gets, so without this the renderer played the crawl-and-fade death
      // pose for someone the player had just rescued. Called here, in the same
      // statement order `onEvents` above already follows, so the fact lands
      // before the frame that would otherwise mistake her for a corpse.
      // Optional on the interface (`api.ts`) -- Pixi draws no civilians at all
      // and implements nothing.
      renderer.onMissionEvents?.(missionEvents);
      if (tickIsActive(events, missionEvents, me)) stallActive = true;
      const intelAnnounce = intelMoments
        ? sayIntel([
            ...intelMoments.afterTick(sim, sim.tickCount, events, runtime.intel),
            ...intelMoments.earned(missionEvents, sim.tickCount),
          ])
        : [];
      // GH-707 P2: the "Medic!" call rides the same announcer, so it competes under the one
      // priority rule and its own 8 s cooldown (voice/announce.ts). Empty without wound events.
      if (!tickQuiet) voice.onMission(missionEvents, [...intelAnnounce, ...medicCallInputs(events, (id) => sim.state.side[id], me)]);

      // The alert layer (spec acceptance (a)): one classification of the tick,
      // four consequences, all in one place so a line, a cue and a mark can
      // never disagree about what just happened. `ui/alerts.ts` decides WHAT
      // is worth saying; this decides WHERE it goes.
      //
      // `performance.now()` and not `sim.tickCount`: the flash is a
      // presentation fade on the frame clock, and nothing here writes to the
      // sim (invariant 4). The tick count goes the other way -- into the
      // model, as the cooldown's own clock.
      announceAlerts(alertsForTick(alertState, events, missionEvents, alertWorld, sim.tickCount));

      for (const e of events) {
        const cause = killCauses.observe(e);
        if (e.kind === 'destroyed') {
          if (cause !== undefined && runtime && isOwnSide(sim.state.side[e.entity], me)) causeOfLost.set(e.entity, cause);
          logDestroyed(missionLog, sim.state.side[e.entity]);
        }
        else if (e.kind === 'woundEvacuated') logWoundEvacuated(missionLog, sim.state.side[e.entity], me);
      }
      for (const mev of missionEvents) {
        missionTelemetry?.onEvent(mev);
        logMissionEvent(missionLog, mev, {
          // Sim positions are tile CENTRES; the log keeps the tile.
          positionOf: (id) => ({ x: Math.floor(fx.toNumber(sim.state.posX[id])), y: Math.floor(fx.toNumber(sim.state.posY[id])) }),
          rosterOf: (id) => runtime?.rosterEntryOf(id),
          causeOf: (id) => causeOfLost.get(id),
          zone: (id) => map.zones[id],
        });
        if (tut) tut = advance(tut, { kind: 'mission', event: mev }, performance.now());
        if (mev.kind === 'built' && isOwnSide(mev.side, me)) tutDeployed++;
        if (mev.kind === 'roe') deductions.push({ penalty: mev.penalty, reason: mev.reason, tick: mev.tick });
        if (mev.kind === 'evacuated') evacuatedSoFar++;
        // The memorial half of the service record (WP-G-E4). `unitLost` is already
        // side-0-only (mission.ts:1018) and `entityRoster` is only ever added to, so the
        // dead unit's ledger entry is still readable here -- which is the whole reason
        // this can be a read at the event rather than a diff after checkEnd.
        if (mev.kind === 'unitLost' && runtime) {
          const record = lostRecordFor(runtime.rosterEntryOf(mev.entity), mev.unit, mission.id, mev.tick, causeOfLost.get(mev.entity));
          if (record) lostThisMission.push(record);
          causeOfLost.delete(mev.entity);
        }
        // E4: a civilian leaving the field folds into its tally's line (`civFeed`); any other line first writes
        // the tallies still open, so the feed stays in order. `coalesceCivilianEvents` is this loop's model.
        const described = civFeed.take(mev) ? null : describeMissionEvent(mev, mission, narratedRoeReasons, placeNames, structureName);
        if (described) {
          writeCivilianLines(hud, civFeed.flush());
          hud.note(described[0], described[1], { tier: missionEventTier(mev) ?? undefined });
        }
        // The story voice (GDD §11): the commander bar is the one surface for
        // it now -- `describeMissionEvent`'s own `case 'say'` returns null,
        // so this is the only place a `say` event lands. See `Hud.say`'s own
        // doc comment for why this call is independent of `brief()`.
        if (mev.kind === 'say') hud.say(mev.speaker, mev.text);
        // GH-2104: the mission is decided on THIS frame: its recording closes when the frame is over (`FrameStep.afterFrame`), on the sim's
        // own tick and hash. Every write below is the live mission's alone: a replay reaches the same event and does none of it.
        if (mev.kind === 'missionEnd') {
          const cause = runtime?.defeatCause;
          missionRec?.markEnded(mev.result, mev.result === 'victory' ? 'objectives' : cause === undefined ? 'defeat' : typeof cause === 'string' ? cause : 'objective');
        }
        if (mev.kind === 'missionEnd' && !replaying) {
          // GH-1393: the mission is over, won or lost; a save of it has no place left to resume.
          if (mission) dropSavedMission(mission.id);
          // PR 361: a lost mission names the primary that lost it, at once,
          // in the feed and on the outcome card -- never a bare verdict over
          // clocks that have simply stopped.
          missionFailure = mev.result === 'defeat' ? failureReason(runtime?.defeatCause, liveObjectives(), mev.tick) : null;
          if (missionFailure) hud.note(escapeHtml(missionFailure), 'bad');
          // The end screen must not land over a live step panel — an early
          // mission end (e.g. destroy_all completing before lesson 12) is not
          // tutorial completion, so the completion flag is deliberately not
          // set here.
          tut = null;
          refreshHudShown();
          tutPanel?.destroy();
          tutPanel = null;
          renderer.clearTutorialFocus();
          // The roster half of the victory write (WP-G-E2 + E4): R-13's pipeline
          // and the debrief's two memorial rows, as one pure function driven
          // through two consecutive missions by roster-carryover.test.ts. Victory
          // only -- a defeat writes nothing to the ledger (M4, no ironman), so
          // `lostThisMission`'s records are discarded with the rest of the run and
          // the debrief must not claim a replacement that was never written
          // (R-11). Names are issued inside it, on this path only, from table
          // order and the `campaign.names_issued` counter (spec §4.7); nothing
          // there draws from the sim's RNG. `ledger` is the one this mission was
          // sent IN with, which is the `before` the slot reattachment compares
          // against.
          const carryover =
            mev.result === 'victory'
              ? applyRosterCarryover(ledger, mev.ledger, lostThisMission, {
                  missionId: mission.id,
                  lentTypes,
                  kindOf: (typeId) => nameKind(unitFor(typeId), names as NamesJson),
                  names: names as NamesJson,
                  // The same lookup `alertWorld.unitName` uses (spec §4.7's own
                  // convention), so a feed line, a briefing line and a debrief row
                  // all name a unit the same way.
                  displayName: (typeId) => textUnitName(typeId),
                })
              : null;
          // GH-1395: the challenge, judged on THIS run's own row (the ledger's `campaign.mission_results` is the best-of),
          // against the ledger the run BOOTED with (posture, open-at-boot). Not on Easier, not for a mission played by
          // address, never on a defeat (`victoryMark`, ./challenge via ./posture). Its mark joins the same all-or-none
          // victory write, and `posture.settleVictory` pays its coin there.
          const challengeMark = runtime && posture.victoryMark(mission, ledger, runAmendments, runtime, mev);
          const updatedLedger: CampaignLedger = posture.withChallengeMark(carryover ? carryover.ledger : { ...ledger, ...mev.ledger }, mission.id, challengeMark);
          if (mev.result === 'victory')
            telemetry().campaignProgress(mission.id, Object.keys(updatedLedger['campaign.mission_results'] ?? {}).length);
          let payout: ReturnType<typeof payVictory> | null = null;
          // KS-12: whether this victory's write was refused (and put back), and
          // the balance it would have been paid into -- so the moment and the
          // report claim nothing that was not kept.
          let victoryUnsaved = false;
          let balanceBefore = 0;
          // GH-317: what this win paid in Roar coins (lifetime payouts, `roar-earn.ts`),
          // known only once the write is kept.
          let coinsSettle: VictorySettle | null = null;
          let coinLineFeed: DebriefCoins | undefined;
          // GH-1680 C5: while the server holds the member's credits, the report's credit row is this live line instead.
          let creditLineFeed: DebriefCredits | undefined;
          // Who took a fallen place (WP-G-E4). Empty on a defeat, like `payout`.
          // The fallen themselves are named from the mission log (GH-417).
          const replacements = carryover ? carryover.replacements : [];
          if (mev.result === 'victory') {
            // Read BEFORE the ledger write (GH-330): a version-1 account migrates its
            // per-campaign record against the ledger's completed missions, and after
            // the write this very victory would count as already won this campaign.
            const accountBefore = ledgerStore.readAccount();
            // The brigade account (spec 2026-09-15 §4.2): what this run is worth, paid
            // only for improvement over what this mission has paid IN THIS CAMPAIGN
            // (GH-330; a mission not open in the campaign the run booted in is held to
            // its lifetime best instead -- `campaign-pay.ts`). Read from the
            // runtime's own counters -- the same numbers the debrief prints -- and the
            // wall clock is taken here, never in the sim.
            // R5: a mission that produces no ledger key pays nothing -- the tutorial
            // (`beit_sahwan_0_tutorial`) is the only one, sits outside `world.json`
            // and therefore outside the pinned ladder, and CLAUDE.md already says it
            // is not a campaign mission. Gate on the mission's own contract rather
            // than a name list, the same test `validate_data.mjs` already applies.
            // GH-1680 C0: the same input rides the victory to the server as its `credit` facts (ignored there until C3).
            let creditInput: CreditInput | null = null;
            if (mission.ledger.produces.length > 0 && ledgerStore.available) {
              creditInput = creditInputFrom(runtime, mev.roeRating, mission.roe?.fail_below);
              const runValue = creditsFor(creditInput);
              payout = missionId
                ? payVictory(accountBefore, parseWorld(world), missionId, ledger, runValue, Date.now())
                : null;
            }
            // Pass K: a refused write (storage full, site data blocked) used to
            // throw out of this handler and take the end screen with it, and a
            // browser with no storage at all was still told "campaign saved".
            // Save reliability (keyboard-and-saves): the ledger and the account
            // are now ONE write -- `writeVictory` puts both back on a refusal --
            // because the account write was outside that guard, and a refused one
            // still threw after the ledger had recorded the win.
            // GH-317: and the Roar-coin wallet is the same write's third key. A campaign
            // mission (the same contract test the credit pay uses: the tutorial pays no
            // coins either) earns by THIS run's stars, never by the ledger's best.
            const opsBefore = isAccountStore(ledgerStore) ? opIdsOf(ledgerStore.sync.ops()) : new Set<string>();
            // Read BEFORE the settle: the server holds the credits, so the settle writes no account (GH-1680 C5).
            const creditsServer = creditsOnServer(ledgerStore);
            const started = startHandle.settle();
            coinsSettle = posture.settleVictory(ledgerStore, {
              ledger: updatedLedger,
              account: payout ? payout.account : null,
              win:
                missionId && mission.ledger.produces.length > 0 && ledgerStore.available
                  ? { missionId, stars: runtime.stars, ledger: updatedLedger, ...(challengeMark && { challenge: true }) }
                  : null,
              world: parseWorld(world),
              at: Date.now(),
              start: started.start,
              startPending: started.pending,
              holdMs: started.holdMs,
              credit: creditInput,
            });
            // Signed in (Review Focus 4): the award above is the local table's, PROVISIONAL. The report's coin line opens on it and is
            // corrected in place when the server's figure arrives; with no nonce there is nothing to promise, so no line.
            coinLineFeed = victoryCoinLine({
              flow: spendFlowRef,
              eligible: isAccountStore(ledgerStore) && coinsSettle.write === 'saved' && !!missionId && mission.ledger.produces.length > 0,
              before: opsBefore,
              ops: isAccountStore(ledgerStore) ? ledgerStore.sync.ops() : [],
              start: started.start,
              total: coinsSettle.total,
              balance: coinsSettle.balance,
            });
            // GH-1680 C5: the same for the credits the server holds: `payout` is only the local estimate then.
            creditLineFeed =
              payout === null
                ? undefined
                : victoryCreditLine({
                    flow: spendFlowRef,
                    eligible: creditsServer && coinsSettle.write === 'saved',
                    before: opsBefore,
                    ops: isAccountStore(ledgerStore) ? ledgerStore.sync.ops() : [],
                    start: started.start,
                    paid: payout.paid,
                    balance: payout.account.balance,
                  });
            const victoryWrite = coinsSettle.write;
            const ledgerSaved = victoryWrite === 'saved';
            victoryUnsaved = victoryWrite === 'refused';
            balanceBefore = accountBefore.balance;
            if (payout && ledgerSaved) {
              telemetry().account('payout', payout.account, { mission: mission.id, paid: payout.paid });
            }
            hud.note(...ledgerSavedNotice(ledgerSaved));
          }
          // GH-234: computed once, here, and handed to both the outcome moment
          // (below) and the debrief (`debriefOpts.credits`) -- the payment
          // already ran above this point (victory only), so both surfaces read
          // the same `{ paid, balance }` rather than each re-deriving it.
          const creditsInfo = payout
            ? victoryUnsaved
              ? { paid: 0, balance: balanceBefore, unsaved: true }
              : { paid: payout.paid, balance: payout.account.balance }
            : undefined;
          if (missionId) {
            // Campaign order lives in world.json, not in the order data/missions files
            // happen to be imported.
            const nextMissionId = nextMissionAfter(parseWorld(world), missionId, updatedLedger);
            // The full debrief (Task 9's `ui/debrief.ts`), opened from the end panel's
            // `debrief` button. `kdfUnits` mirrors the `unitInfo` builder above's own
            // narrowing (`'unlock' in u`) -- not every kdf unit's JSON declares one.
            // `enemyRegion` is reused rather than a second `regionForTown` call: it is
            // already `regionForTown(worldData, missionTown)`, and `mission.town` is
            // deliberately not modelled on `@lions/sim`'s `MissionJson` (see the
            // comment above `missionTown`), so this is the one cast that already
            // exists rather than a second one. `target_minutes` gets that same
            // treatment -- the sim never reads it either (`grade.ts`).
            const kdfUnits = Object.values(units)
              // GH-707 P2: not the wounded -- a casualty is never "newly unlocked".
              .filter((u) => u.faction === 'kdf' && u.role !== 'wounded')
              .map((u) => ({
                id: u.id,
                name: localizedUnit(u).name ?? u.id,
                unlock: kdfUnlockGate(u, boughtUnits),
              }));
            const tier = tierLine(runtime.stars, mission);
            const promotion = mev.result === 'victory' ? promotionAfter(commanderData, worldData, missionId) : null;
            // The end of the war: said on the report of the victory that
            // finished the campaign, and never again (`campaign-close.ts`).
            const closing = closingExchange(worldData, ledger, updatedLedger, mev.result);
            const nextJson = nextMissionId ? (missionManifest as Record<string, MissionSummary | undefined>)[nextMissionId] : undefined;
            const region = enemyRegion;
            const villain = region ? commanderData.villains?.[region.id] : undefined;
            // `hostagesAccount` is null for a world that declares no `taken` at
            // all, which is not the same as a world where nobody was taken --
            // that distinction is the whole reason the field is optional, so the
            // line is skipped rather than printed as "Nobody still out."
            const account = hostagesAccount(worldData, updatedLedger);
            // A defeat writes nothing, so nobody "came back" on one.
            const cameBack = mev.result === 'victory' ? (mev.ledger['civ.hostages_recovered']?.[missionId] ?? 0) : 0;
            const place = (mission as { hostages_place?: string }).hostages_place;
            // Truthiness rather than `!== undefined`: the schema puts no
            // `minLength` on `hostages_place`, so an empty string is authorable
            // and would render "Four came back at ." rather than dropping the
            // clause.
            const takenAccount = account
              ? hostagesLine(account, place ? { count: cameBack, place } : undefined)
              : undefined;
            // A victory that left hostiles standing says so ("6 withdrew"). A READ of
            // the sim at the end tick; `after-action.ts` shows it on a victory only.
            const withdrew = livingHostiles(sim.state, sim.entityCount, me);
            // G11: the mission's own closing word, outcome-aware, resolved to a
            // plate/portrait the way the commander bar resolves one.
            const say = mev.result === 'victory' ? mission.debrief?.victory : mission.debrief?.defeat;
            const speaker: ReportSpeaker | undefined = say
              ? {
                  plate: speakerPlate(hudCommander, say.speaker),
                  text: say.text,
                  portrait: speakerPortrait(hudCommander, say.speaker),
                  speaker: say.speaker,
                }
              : undefined;
            // Spec §4.5's WHY for an unlock, kept: the stars or the campaign
            // Conduct that opened it. Through `t()` now (it was raw English).
            const unlocks =
              mev.result === 'victory'
                ? newlyUnlocked(kdfUnits, ledger, updatedLedger).map((u) => {
                    if (u.gate === 'stars') return { name: u.name, why: t('aar.unlock.stars', { n: starsEarned(updatedLedger) }) };
                    if (u.gate !== 'conduct') return { name: u.name };
                    const was = campaignRoe(ledger)?.mean;
                    const now = campaignRoe(updatedLedger)?.mean;
                    return was === undefined || now === undefined
                      ? { name: u.name }
                      : { name: u.name, why: t('aar.unlock.conduct', { was, now }) };
                  })
                : [];
            const typeName = (id: string): string => textUnitName(id);
            // GH-417 (H5): the after-action report. Its words are
            // `after-action.ts`'s; the log is what this run remembered.
            const report = afterAction({
              result: mev.result,
              stars: runtime.stars,
              roe: mev.roeRating,
              roeFloor: starRoeFloor(mission.roe?.fail_below),
              ticks: sim.tickCount,
              targetMinutes: (mission as { target_minutes?: number }).target_minutes,
              objectives: runtime.objectiveList.map((o) => {
                // GH-912 G-T: name the mission that actually READS this objective's recon tag.
                const tag = mission.objectives.find((x) => x.id === o.id)?.target;
                const base = { id: o.id, text: o.text, primary: o.primary, carries: o.carries, status: o.status };
                if (!o.carries || tag === undefined) return base;
                const reader = carryReaderOf(worldData, missionManifest as Record<string, MissionSummary | undefined>, mission.id, tag);
                return { ...base, carriesInto: reader ? { name: missionManifest[reader as keyof typeof missionManifest]?.name ?? reader } : null };
              }),
              log: missionLog,
              invoice: invoiceLines(deductions, placeNames),
              failure: missionFailure,
              withdrew,
              prisoners: prisonersTaken(sim.state, sim.entityCount, me),
              // GH-1680 C5: no static credit row when the live line below carries the credits.
              credits: creditLineFeed === undefined ? creditsInfo : undefined,
              // A signed-in win's coins are the server's: its rows ride the live line below, not this table (no rows to correct).
              coins:
                coinsSettle !== null && coinsSettle.awards.length > 0 && !isAccountStore(ledgerStore)
                  ? { awards: coinsSettle.awards, balance: coinsSettle.balance }
                  : undefined,
              unsaved: victoryUnsaved,
              promotions:
                mev.result === 'victory'
                  ? promotionsBetween(ledger['roster.surviving_units'] ?? [], updatedLedger['roster.surviving_units'] ?? [])
                  : [],
              replacements,
              unlocks,
              next: nextMissionId ? { name: nextJson?.name ?? nextMissionId } : undefined,
              campaignOver: campaignComplete(worldData, updatedLedger),
              taken: takenAccount,
              marked: runtime.markedCount,
              typeName,
              // GH-1395 slice 2: the challenge rung, on a win played with amendments on; worded in the lazy chunk.
              challenge: mev.result === 'victory' ? posture.victoryRung(mission, runAmendments, challengeMark, runtime, mev) : null,
            });
            // GH-1394 slice 2 (D11): one line suggesting Easier on a lost campaign mission, never a change.
            const suggestion = posture.defeatSuggestion(mev.result, mission, ledger);
            const debriefOpts: DebriefOptions = {
              result: mev.result,
              stars: runtime.stars,
              report,
              ...(suggestion === null ? {} : { suggestion }),
              speaker,
              aftermath: undefined,
              tierLine: tier ? { plate: speakerPlate(hudCommander, tier.speaker), text: tier.text } : undefined,
              promotion: promotion
                ? {
                    rank: promotion.rank,
                    stars: promotion.stars,
                    line: promotion.line ? { plate: speakerPlate(hudCommander, promotion.line.speaker), text: promotion.line.text } : undefined,
                  }
                : undefined,
              ...(closing ? { closing: closing.map((l) => ({ plate: speakerPlate(hudCommander, l.speaker), text: l.text })) } : {}),
              ground: field ? { map, tones: opts.terrainTones, marks: field.marks } : undefined,
              next: nextMissionId
                ? {
                    id: nextMissionId,
                    name: nextJson?.name ?? nextMissionId,
                    villainLine:
                      region && villain?.lines
                        ? villain.lines[villainState(region, updatedLedger, (id) => (missionManifest as Record<string, MissionSummary | undefined>)[id], villain.ends_at)]
                        : undefined,
                  }
                : undefined,
              missionId,
              ...(coinLineFeed !== undefined ? { coins: coinLineFeed } : {}),
              ...(creditLineFeed !== undefined ? { credits: creditLineFeed } : {}),
            };
            missionEnded = true;
            if (paused) {
              paused = false;
              audio.setPaused(false);
              pauseHandle?.close();
              pauseHandle = null;
            }
            // Fix round 1 (task 6 review, I2): the tracker is independent of
            // `paused` (it can be open on an unpaused battlefield), so it
            // gets its own unconditional close rather than riding the branch
            // above -- otherwise it would render over the end screen about
            // to be pushed, and once every objective resolves the strip's
            // own button (its only other way to close) vanishes.
            closeObjectives();
            // Task 8: same reasoning as the tracker above -- F1 is independent
            // of `paused` too, and left open it would render over the end
            // screen about to be pushed.
            closeKeysOverlay();
            // PA-11: and the Conduct invoice the tutorial's last beat left open. The
            // HUD closes it on its own 4 Hz rebuild once the result is in;
            // this takes it down on the same frame the moment mounts.
            hud.setInvoiceOpen(false);
            // Task 6: the held victory/defeat moment (`ui/outcome-moment.ts`)
            // goes in front of the end screen, behind the ledger write above
            // -- `writeLedger`/`payMission` already ran (victory only) before
            // this point, so the moment can never delay a write that has
            // already happened, and a player who closes the tab during the
            // hold loses nothing. What it says comes from
            // `outcomeMomentOptions` (`ui/outcome-moment.ts`), the testable
            // half of this handler: the verdict, the mission's own
            // outcome-specific sentence (the same `say` resolved into
            // `debrief` above), and on a victory the mission's `aftermath`,
            // which the HUD banner (suppressed just below) used to be the only
            // thing to draw. The handler is synchronous inside the event loop up to
            // this point, so the moment mounts NOW; `showEndScreen` is
            // deferred to `moment.done`'s `.then()`, guarded by `disposed` the
            // same way the deferred art block guards its own late callbacks
            // (see `bootBattlefield`'s header) -- a player who leaves during
            // the hold has already run this battlefield's teardown, which
            // drains `screenDisposers` (dismissing the still-open moment) and
            // sets `disposed`, so the end screen must not mount on a stage the
            // router has already cleared.
            // One value for both surfaces: the moment previews the
            // `aftermath` for its hold, and the end screen below carries the
            // same one where it can be read (the second correction to ruling 9).
            const momentOptions = outcomeMomentOptions(mev.result, mission, creditsInfo, missionFailure);
            const moment = outcomeMoment(document.body, momentOptions);
            // PA-07: the HUD steps back for the beat and stays back under the
            // report; the battlefield's teardown brings it back.
            screenDisposers.push(hideForBeat(document.body, [stage, moment.el]));
            {
              const statusOf = new Map(runtime.objectiveList.map((o) => [o.id, o.status] as const));
              const civilians: { x: number; y: number }[] = [];
              const force: { x: number; y: number }[] = [];
              for (let i = 0; i < sim.entityCount; i++) {
                if (sim.state.alive[i] !== 1) continue;
                const p = { x: fx.toNumber(sim.state.posX[i]), y: fx.toNumber(sim.state.posY[i]) };
                if (unitJson[sim.unitTypes[sim.state.typeIdx[i]].id]?.faction === 'civilian') civilians.push(p);
                else if (isOwnSide(sim.state.side[i], me)) force.push(p);
              }
              beat = {
                t0: performance.now(),
                reduced: prefersReducedMotion(),
                from: { x: renderer.camera.x, y: renderer.camera.y, zoom: renderer.camera.zoom },
                focus: beatFocus({
                  result: mev.result,
                  objectives: mission.objectives.map((o) => ({
                    type: o.type,
                    primary: o.primary,
                    status: statusOf.get(o.id) ?? 'active',
                    ...(typeof o.target === 'string' ? { target: o.target } : {}),
                  })),
                  zones: map.zones,
                  civilians,
                  force,
                }),
              };
            }
            // Polish pass F: the verdict is heard. The stinger stops every
            // voice, fades combat and the music under itself, and holds every
            // other cue off; the music comes back at the menu's level.
            audio.playCue(OUTCOME_CUE[mev.result]);
            // AU-5: the verdict is the last word -- no bark or call after it.
            voice.hush('outcome');
            // Audio plan §5.4: Shai's verdict on the net, starting as the
            // stinger's head ends (the mixer delays it; no timer here).
            voice.outcome(mev.result);
            audio.setMusicScene('menu');
            // Final review, ruling 9: the moment is the verdict, so the HUD's
            // own "Mission accomplished"/"Mission failed" banner stands down
            // rather than sit behind it and stay up over the end screen after
            // it. Called here, in the same tick's event loop and BEFORE
            // `hud.onTick()` at the end of `runTick`, which is the call that
            // would otherwise put the banner up. The banner's second line, a
            // victory's `aftermath`, did not go with it: the moment carries
            // it now (`outcomeMomentOptions`, the correction to ruling 9).
            hud.suppressEndBanner();
            screenDisposers.push(() => moment.dismiss());
            void moment.done.then(() => {
              beat = null;
            });
            beatThenReport(moment, () => disposed, () => {
              // L-7: the moment hands over straight to the after-action report;
              // the small end panel it used to lead to is folded into the
              // report's verdict and closing word.
              // The ground after the fight, photographed now rather than at
              // the missionEnd event: by the time the moment ends, the renderer
              // has drawn the last tick, so a building that fell on it is rubble.
              const reportWith = (photo: ImageData | null): void => {
              // GH-464: "How was that mission?", at most once per mission
              // (`prompt-policy.ts`). Asked is recorded now, so a reload on
              // this screen does not ask twice.
              // GH-1075 A2 (A2-13): the guest's "Save your progress", at the first campaign victory, the first finished town and the
              // end of the war; at most three showings, and never in the tutorial or on a menu.
              const moment = mev.result === 'victory' && missionId ? saveMoment(worldData, missionTown, mission.ledger.produces.length > 0, true, ledger, updatedLedger) : null;
              const savePrompt =
                moment !== null &&
                promptDue({
                  storage: safeStorage(),
                  enabled: accountsOnPage,
                  open: accountOpenOnPage,
                  signedIn: isAccountStore(ledgerStore),
                  moment,
                  tutorial: mission.ledger.produces.length === 0,
                  pageShown: savePromptShownOnPage,
                  unpersisted: savePromptUnpersisted,
                })
                  ? {
                      onShown: () => {
                        savePromptShownOnPage = true;
                        savePromptUnpersisted = !markShown(safeStorage());
                      },
                      onSave: () => req.navigate(routes.profile()),
                      // A refused write cannot keep "never": the page flag stops it for this page load only (like markShown's).
                      onNever: () => {
                        savePromptShownOnPage = true;
                        savePromptUnpersisted = !markNever(safeStorage()) || savePromptUnpersisted;
                      },
                    }
                  : null;
              let prompt: RatingPrompt | null = null;
              if (fb.shown && !feedbackClosed()) {
                const asking = readPromptState(fb.storage, __APP_BUILD__);
                if (shouldAsk(asking, mission.id, { sandbox: false })) {
                  writePromptState(fb.storage, promptAsked(asking, mission.id));
                  prompt = ratingPrompt({
                    send: async (rating, line, o) =>
                      fb.send({ source: 'debrief', category: 'rating', rating, text: line, where: fbWhere() }, { keepalive: o.keepalive }),
                    onAnswered: () => writePromptState(fb.storage, promptAnswered(readPromptState(fb.storage, __APP_BUILD__))),
                    onIgnored: () => writePromptState(fb.storage, promptIgnored(readPromptState(fb.storage, __APP_BUILD__))),
                  });
                }
              }
              screenDisposers.push(
                showDebrief(document.body, {
                  ...debriefOpts,
                  ...(savePrompt ? { accountPrompt: savePrompt } : {}),
                  aftermath: momentOptions.aftermath,
                  ground: debriefOpts.ground ? { ...debriefOpts.ground, photo } : undefined,
                  ...(prompt ? { prompt: prompt.el } : {}),
                  // GH-2104: only for a run whose recording was closed whole (`missionRec.kept`, set when the deciding frame was over).
                  ...(missionRec !== null && missionRec.kept !== null ? { watchReplay: () => req.navigate(routes.replay()) } : {}),
                  // And a run whose recording had to be given up says so, rather than showing no button and no word.
                  ...(missionRec !== null && missionRec.dropped ? { replayLost: true } : {}),
                })
              );
              if (prompt) screenDisposers.push(prompt.dispose);
              };
              // GH-943 P1 (T8): legacy runs `reportWith` before this returns; a node backend awaits its async photograph, and a
              // disposed screen writes nothing (`ui/ground-photo.ts`).
              if (debriefOpts.ground) withGroundPhoto(renderer, BRIEFING_GROUND_PX, () => disposed, reportWith);
              else reportWith(null);
            });
          }
        }
      }
      // E4: the tallies whose second is up are written once the tick's own lines are.
      writeCivilianLines(hud, civFeed.due(sim.tickCount));
      if (tut) {
        const now = performance.now();
        for (const e of events) {
          tut = advance(
            tut,
            {
              kind: 'sim',
              event: e,
              sideOf: (id) => sim.state.side[id],
              typeIdOf: (id) => sim.unitTypes[sim.state.typeIdx[id]].id,
            },
            now
          );
        }
        // Beat 1's camera predicate: how far the view's centre has travelled
        // from where it stood on the tutorial's first tick.
        if (tutCameraStart === null) tutCameraStart = { x: renderer.camera.x, y: renderer.camera.y };
        tut = advance(
          tut,
          {
            kind: 'camera',
            tilesFromStart: Math.hypot(renderer.camera.x - tutCameraStart.x, renderer.camera.y - tutCameraStart.y),
          },
          now
        );
        // GH-184: the camp beats. The caller reads the player's lines
        // (read-only, the dock's own view); the reducer only compares.
        if (runtime) {
          const read = productionInputs(tutLineContested, runtime.productionLines(0), tutDeployed);
          tutLineContested = read.contested;
          for (const input of read.inputs) tut = advance(tut, input, now);
        }
        // GH-1408: whether the enemy is all gone, for a lesson that needs a
        // live one. Read-only, like the line above. GH-2683, GH-3188: a man who
        // is out of the fight (wounded, or a prisoner) does not count as alive.
        // The map's zones are counted too, for a lesson about one place.
        tut = advance(
          tut,
          fieldCensus(sim.state.side, sim.state.alive, sim.entityCount, (id) => sim.outOfFight(id), {
            zones: map.zones,
            tileX: (id) => sim.state.posX[id] >> 16,
            tileY: (id) => sim.state.posY[id] >> 16,
          }),
          now
        );
        tut = advance(tut, { kind: 'tick' }, now);
        refreshHudShown();
        // GH-345, the Conduct beat (the last): the beat that reveals Conduct opens its invoice, and
        // it stays open past the last beat (the index clamps to it) until the
        // player clicks Conduct -- it is the last thing the tutorial teaches.
        // Only on a CHANGE, so a player who closes it is not overruled four
        // times a second.
        const invoiceBeat = (tut.steps[Math.min(tut.index, tut.steps.length - 1)]?.reveal ?? []).includes('conduct');
        if (invoiceBeat !== tutInvoiceOpen) {
          tutInvoiceOpen = invoiceBeat;
          hud.setInvoiceOpen(invoiceBeat);
        }
        tutPanel?.render(tut);
        const step = tut.steps[tut.index];
        const focus = step?.focus;
        if (focus?.kind === 'marker' && focus.marker) {
          const p = map.markers[focus.marker];
          if (p) renderer.setTutorialFocus(p[0], p[1], 1.5);
        } else if (focus?.kind === 'zone' && focus.zone) {
          const z = map.zones[focus.zone];
          if (z) renderer.setTutorialFocus(z[0] + z[2] / 2, z[1] + z[3] / 2, Math.max(z[2], z[3]) / 2);
        } else {
          renderer.clearTutorialFocus();
        }
        if (tut.done) {
          // GH-2443: a refused flag write is logged there, and the tutorial still ends.
          finishTutorial({
            store: ledgerStore,
            note: () => hud.note(t('main.note.tutorialComplete'), 'good'),
            completes: stepList?.completes,
            completeObjective: (id) => void runtime.completeObjective(id),
            end: () => {
              tut = null;
              refreshHudShown();
              tutPanel?.destroy();
              tutPanel = null;
              renderer.clearTutorialFocus();
            },
          });
        }
      }
    }
    // `&civ`: the same two calls `MissionRuntime.step` makes, in the same
    // order and at the same point in the tick, against the SAME rule object
    // from `@lions/sim` -- not a sandbox reimplementation of it. A sandbox has
    // no runtime, so without this the crowd stands still forever: nothing else
    // can order a side-2 unit (the player selects side 0), so `move` would be
    // a clip that ships and never plays, and the evacuation fade would stay
    // reachable only by launching a real mission.
    //
    // `evacuated` is built here rather than returned by the rule because the
    // two callers announce differently and only the identity matters: without
    // it the renderer sees the same `alive = 0` a casualty leaves and plays
    // the crawl-and-fade death pose for someone who walked to safety.
    if (civFlight && civRefuge) {
      const refuge = [
        fx.add(fx.fromInt(civRefuge.at[0]), HALF),
        fx.add(fx.fromInt(civRefuge.at[1]), HALF),
      ] as const;
      civFlight.step(sim, sandboxForce.civilians, sandboxForce.player, refuge, civRefuge.zone);
      const out = civFlight
        .collect(sim, sandboxForce.civilians, civRefuge.zone)
        .map<MissionEvent>((entity) => ({ kind: 'evacuated', tick: sim.tickCount, entity }));
      if (out.length > 0) {
        renderer.onMissionEvents?.(out);
        hud.note(
          t('main.note.civEvacuated', { n: civFlight.evacuatedCount, total: sandboxForce.civilians.length }),
          'good'
        );
      }
    }
    // GH-279: a family breaking for the refuge, said once and with its cause.
    // Here, after BOTH callers of the flight rule have run this tick (the
    // runtime's, inside the mission block above, and the sandbox's just
    // before this), so the suppression recorded now is the suppression the
    // rule saw -- `CivFlightWatch` reads the cause one observation back.
    // Read-only: `sim.state` in, a feed line out (invariant 4).
    //
    // Skipped once the watch is idle -- every civilian latched or dead, no line
    // waiting -- and nothing new has been spawned since: only a new entity can
    // wake it, and without this a finished evacuation built one observation
    // per civilian per tick for the rest of the mission.
    if (civWatch && refugeAt && !(civWatch.idle && sim.entityCount === civWatchSeen)) {
      civWatchSeen = sim.entityCount;
      const st = sim.state;
      const civs: CivObservation[] = [];
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.side[i] !== 2) continue;
        civs.push({
          id: i,
          alive: st.alive[i] === 1,
          buried: st.tunnelIn[i] >= 0,
          moving: st.moving[i] === 1,
          carried: st.carriedBy[i] >= 0,
          suppressed: st.suppression[i] > CIV_FLEE_AT,
          x: fx.toNumber(st.posX[i]),
          y: fx.toNumber(st.posY[i]),
        });
      }
      const flight = civWatch.observe(civs, sim.tickCount);
      if (flight) {
        // The feed line; the minimap flash on where they broke and where they
        // are going; and the refuge ring, once per LINE, not per family
        // (`ui/refuge-ping.ts`). The jump key takes where they broke, the way
        // every other alert's does.
        // A family running is important: it is the evacuation the mission is
        // scored on, and the jump key should take the player there.
        const fled = sayFlight(
          flight,
          refugeAt,
          {
            note: (line) => hud.note(...alertNotice(line), { tier: 'important' }),
            flash: (points, nowMs) => minimap.flash(points, nowMs, { tier: 'important', tone: flight.line.tone }),
            ping: (x, y) => renderer.pingRefuge?.(x, y),
          },
          performance.now()
        );
        jumpTarget = nextJump(jumpTarget, 'important', fled);
      }
    }
    // GH-345: the surfaces main.ts owns follow the same set the Hud reads in
    // its own onTick. Every tick, for the same reason: a beat's reveal lands
    // on the tick it opens.
    minimap.setShown(isShown('minimap'));
    production?.setShown(isShown('dock'));
    groupsBar.el.toggleAttribute('data-hud-hidden', !isShown('groups'));
    hud.onTick();
    minimap.onTick();
    // Task 11: same cadence as the HUD's own chip row -- rebuilt wholesale
    // every tick from the `groups` map, which is why the bar's click has to
    // be delegated rather than bound per chip.
    groupsBar.refresh();
    overlay.onTick(events);
    // A tick that ran a purchase repaints the dock at once, so its bar starts
    // on the tick the build did rather than at the next 4 Hz beat (N2 D3: the
    // click's own `refresh()` runs before the spend has landed).
    if (production && (sim.tickCount % 5 === 0 || ranQueued > 0)) production.refresh();
    // Task 6: the same 4 Hz cadence `production.refresh()` above already uses
    // (Hud.onTick's own throttle, `tickN % 5`, is private -- this mirrors it
    // rather than reaching for it), and ONLY while the tracker is open: a
    // closed popover costs nothing, since `openObjectives` itself already
    // refreshed it once on the way in.
    if (objectivesOpen && sim.tickCount % 5 === 0) objectivesHandle?.refresh();
    // The safety net under roster-driven mesh loading, once a second.
    //
    // `missionUnitTypes` reads the mission JSON and `sandboxUnitTypes` reads
    // the placement tables; between them they should name every type that ever
    // stands on this map. If one is ever missed, the old failure was the worst
    // kind -- `SPRITE_MAP`'s: a unit that quietly draws the wrong thing, or
    // nothing, with no gate anywhere. This makes that case LOUD and
    // self-healing instead: whatever is actually alive gets its mesh, named in
    // the console so the roster can be fixed rather than lived with.
    //
    // Bounded by `sim.entityCount`, the same scan `__lions.units()` does, at
    // 1 Hz against a 20 Hz tick. `ensureUnitMesh` returns immediately for a
    // type already asked for, so the steady-state cost is the loop itself.
    // GH-469: a queued build is the cue to decode that type's textures -- at
    // least 12 s of sim time before the unit exists (`warmUnitMesh`).
    // Idempotent; a warm type returns at once.
    if (runtime) for (const p of runtime.production) three.warmUnitMesh(p.unit);
    if (sim.tickCount % TICKS_PER_SECOND === 0) {
      for (let i = 0; i < sim.entityCount; i++) {
        if (sim.state.alive[i] !== 1) continue;
        const typeId = sim.unitTypes[sim.state.typeIdx[i]].id;
        if (meshLoaded.has(typeId) || !hasUnitMesh(typeId)) continue;
        console.warn(
          `[lions] ${typeId} reached the field with no mesh queued — loading it now. ` +
            `Its roster (mesh-catalogue.ts) missed it; that is the bug, not this line.`
        );
        ensureUnitMesh(typeId);
      }
      reportMeshFailures();
    }
    // PR 361: a deadline that loses the mission warns once, a minute out,
    // with the alert chime the feed's other warnings use. GH-110 adds its
    // announcement (caption now, audio once recorded).
    if (runtime && runtime.result === 'ongoing' && sim.tickCount % 5 === 0) {
      const due = deadlineWarnings(liveObjectives(), deadlinesWarned);
      deadlinesWarned = due.warned;
      for (const row of due.warn) {
        hud.note(escapeHtml(deadlineWarningLine(row)), 'warn');
        audio.playCue(ALERT_CUE.important);
        voice.onMission([], [{ event: 'deadline', params: { label: row.text } }]);
      }
      // GH-540: not in the tutorial, whose own step machine ends it long before its limit.
      if (stepList === undefined && limitWarningDue(runtime.timeLimitTicksLeft, limitWarned)) {
        limitWarned = true;
        hud.note(escapeHtml(limitWarningLine()), 'warn');
        audio.playCue(ALERT_CUE.important);
      }
    }
    // A mission that has gone quiet with a primary still open says which one
    // (the interim for GH-540's time limit). Not in the tutorial (its own step
    // machine), a sandbox (no runtime), a pause or an ended mission.
    if (runtime && sim.tickCount % 5 === 0) {
      const look = stallStep(stall, {
        enabled: stepList === undefined && !paused && !missionEnded && runtime.result === 'ongoing',
        tick: sim.tickCount,
        active: stallActive,
        rows: liveObjectives(),
      });
      stall = look.state;
      stallActive = false;
      if (look.hint) hud.note(stallHintLine(look.hint), 'info');
    }
    // Show the ground a timed objective is about, and how it is going.
    if (runtime && sim.tickCount % 5 === 0) {
      // The single zone is the Pixi backend's whole picture (renderer.ts is
      // frozen); three draws the full list beside it -- every active zone
      // objective, the cache's draw included (objective-zones.ts).
      const timed = runtime.objectiveList.find((o) => o.status === 'active' && o.zone !== undefined);
      const rect = timed?.zone !== undefined ? map.zones[timed.zone] : undefined;
      renderer.objectiveZone = rect ?? null;
      renderer.objectiveZoneState =
        timed?.paused === 'contested' ? 'contested' : timed?.paused === 'unheld' ? 'unheld' : 'held';
      income = incomeViewOf(runtime);
      renderer.objectiveZones = [
        ...objectiveZonesFor(runtime.objectiveList, map.zones),
        ...incomeZonesFor(income, activeObjectiveZoneNames(runtime.objectiveList)),
      ];
    }
    if (tut && tut.index !== telemetryTutIndex) {
      telemetryTutIndex = tut.index;
      if (tut.index < tut.steps.length) telemetry().tutorialStep(tut.index, tut.steps.length, tut.steps[tut.index]?.id);
    }
  };

  /** The one per-frame body (R9, `net/frame-step.ts`): frames from the
   *  transport, each through the ownership check into the sim, one `runTick`
   *  each, and the tick reported back. The frame loop and `__lions.step` both
   *  run it, so an order a tool dispatches through the UI and then steps
   *  travels exactly the path a player's does. */
  const snapshotLink = match.snapshots;
  /** Snapshot S4: this seat uploads the room's snapshot at each cadence tick, from the world it runs (the restored
   *  one after a rejoin). A human-versus-human room with a cadence and a ticket-holding tab only (a bot never produces,
   *  so a bot room could never store the second copy: `net/snapshot-gate.ts`); reads the sim, never writes it. */
  const producer =
    versusWorld !== null && room !== null && netConfig !== null && snapshotLink !== undefined && rk().seatShouldProduceSnapshots(netConfig)
      ? new (rk().SnapshotProducer)({
          config: netConfig,
          build: netConfig.build,
          sim,
          runtime: versusWorld.runtime,
          behind: () => room.behind(),
          upload: (tick, gz) => snapshotLink.upload(tick, gz),
          log: (line) => console.info(`[net] ${line}`),
        })
      : null;
  /** B6-6: `runFramesWith`'s own digest, which the entry cannot compute (the digest hashes every map, and no map JSON is
   *  on the entry chunk). Never asked: a step without a config hashes nothing, and a room's step carries `dataDigest`
   *  from the kit (below). A throw rather than a wrong number if that ever stops being true. */
  const roomDigestAbsent = (): number => {
    throw new Error('runFrames: a room step must carry its own dataDigest (B6-6)');
  };
  /** GH-2062: this match's own command log, for the replay viewer. A match this page plays from tick 0 (a room, an offline match); never a
   *  spectated game (that IS a replay), a campaign or a sandbox. It reads the frames and changes none (`net/live-recording.ts`). */
  const recording = vk !== null && versusRoom && !spectating && netConfig !== null ? new vk.LiveRecording({ build: `${__APP_BUILD__}+${__APP_COMMIT__}`, config: netConfig }) : null;
  const frameStep: FrameStep = {
    transport,
    sim,
    seatWorld,
    runTick,
    config: netConfig,
    ...(recording !== null ? { beforeFrame: recording.beforeFrame } : missionRec !== null ? { beforeFrame: missionRec.beforeFrame } : {}),
    afterFrame: (tick, digest) => {
      producer?.onFrame(tick, digest);
      missionRec?.afterFrame();
    },
    // N3 Task 3: a versus room folds its economy runtime's digest (0 in a mirror
    // room, which has none), as the AI harness does; single-player is never asked.
    runtimeDigest: () => (versusWorld !== null ? versusWorld.runtime?.digest() ?? 0 : runtime?.digest() ?? 0),
    // L4: this client's OWN content digest, folded into every hash it
    // reports. Taken here at boot in a room, so its ~50 ms cold computation
    // is not a hitch on tick 19; single-player hashes nothing and never pays it.
    // B6-6: from the room kit, which holds the digest and the eager maps it hashes (a room has the kit: `inRoom`).
    ...(netConfig !== null ? { dataDigest: rk().shippedContentDigest() } : {}),
    // A versus match is decided on a hash tick, from sim state alone (N1b
    // task 10), and no frame runs after the tick that decided it: both seats
    // stop on the same tick with the same result.
    ...(versusRoom
      ? {
          stopAfter: (tick: number): boolean => {
            matchDecided = rk().decideOnHashTick(matchDecided, tick, netConfig, sim, versusWorld !== null ? rk().productionOf(versusWorld) : undefined, versusWorld !== null ? rk().goalsOf(versusWorld) : undefined);
            return matchDecided !== null;
          },
        }
      : {}),
  };
  const stepFrames = (maxTicks: number, hidden = false): number => {
    // What is still waiting behind the first tick of this batch: the room's
    // backlog (a rejoin's log), nothing in single-player. A batch run while the
    // tab is hidden (GH-2958) is quiet throughout: nobody is there to see or hear it.
    catchUpQuiet.begin(room?.behind() ?? 0, hidden);
    const { ran, dropped } = runFramesWith(frameStep, maxTicks, roomDigestAbsent);
    if (dropped > 0) console.warn(`[net] dropped ${dropped} command(s) naming units this seat does not command (tick ${sim.tickCount})`);
    return ran;
  };
  /** The room's one HUD line (waiting, a stall, a desync). A room only: in
   *  single-player there is nothing to say and nothing is mounted. */
  // (Not for a spectator: its lines speak to a seat -- "until you win by forfeit" -- and the strip says what the room is doing.)
  const netStatus = netSeat !== null && !spectating
    ? new (rk().NetStatusLine)(document.body, (seat) => seatName(seat ?? netSeat), {
        code: netConfig?.code ?? '',
        // Report only where it leads somewhere: a room, with the feedback
        // form offered at all (`feedback/gate.ts`).
        ...(room !== null && fb.shown ? { onReport: reportDesync } : {}),
      })
    : null;
  if (netStatus !== null) onDispose(() => netStatus.dispose());
  /** The versus scoreboard (2026-10-14): each side's destroyed and lost, and
   *  their value, read from sim state alone (`net/scoreboard.ts`) so both seats
   *  show the same board. A versus room only: single-player and a sandbox room
   *  mount nothing. */
  const otherSeat = netSeat === 0 ? 1 : 0;
  /** Read in a room only (NetScoreboard, NetPoints, showNetEnd): outside one the kit is not loaded, so `seatName` would throw.
   *  A getter, read at each update of the board and the points panel, which key their repaint on it (GH-1417 S2, CR9): a name that
   *  read as the fallback while the word filter loaded is redrawn as its label at the next update once the filter is in (CR7), the
   *  advisor chip with it. The end panel reads it once, when the match is over. `chat-filter-wiring.test.ts` pins the getter. */
  const scoreNames = { get theirs(): string { return vk !== null ? seatName(otherSeat) : ''; } };
  const netScore = vk !== null && vk.showsScoreboard(netConfig) && !spectating ? new vk.NetScoreboard(document.body, me, scoreNames) : null;
  if (netScore !== null) onDispose(() => netScore.dispose());
  /** The points race (GH-976 P2): both sides' points against the target, from the goals-only runtime. Scores and
   *  zone holders are public by design (`net/points-view.ts`); no unit is shown. A points room only, never a spectator. */
  const pointsRules = netConfig?.winMode === 'points' ? versusModes[netConfig.map]?.modes.points : undefined;
  const pointsViewNow = (): PointsView | null =>
    pointsRules !== undefined && versusWorld?.runtime != null && !spectating ? rk().pointsViewOf(versusWorld.runtime, pointsRules, me) : null;
  const netPoints = pointsViewNow() !== null ? new (rk().NetPoints)(document.body, scoreNames, pointsRules !== undefined ? pointsExplainer(pointsRules) : '') : null;
  payZonesNow = () => pointsViewNow()?.zones.map(rk().payZoneOf) ?? [];
  if (netPoints !== null) onDispose(() => netPoints.dispose());
  /** The flag raid (GH-976 P3): how long each flag has been held, from the goals-only runtime's objectives, and the two
   *  flags outlined on the field. Both flags' state is public by design (`net/flag-view.ts`); no unit is shown. A flag room
   *  only, never a spectator. */
  // GH-976 R0.22: the flag block through the one reader, for the rules this room plays.
  const flagFile = netConfig?.winMode === 'flag' ? versusModes[netConfig.map] : undefined;
  const flagRules = flagFile !== undefined && netConfig !== null ? flagBlockOf(flagFile, flagSetupRoom(netConfig)) : undefined;
  const flagViewNow = (): FlagView | null =>
    flagRules !== undefined && versusWorld?.runtime != null && !spectating
      ? rk().flagViewOf(versusWorld.runtime, flagRules, me, versusWorld.endOfSide[me])
      : null;
  const netFlags = flagViewNow() !== null ? new (rk().NetFlags)(document.body) : null;
  if (netFlags !== null) onDispose(() => netFlags.dispose());
  let flagsPainted = false;
  /** Who has an advisor (decision D1): this seat's own to its panel, both
   *  seats' to the board, so an advisor admitted into the running room shows
   *  to the friend as well as in the lobby. Installed here, after both exist:
   *  `setHooks` replays the room's last `advisors` at once, and clears to
   *  none on a relink. */
  if (room !== null && netSeat !== null && versusRoom && !spectating) {
    room.setHooks({ onAdvisors: rk().advisorPresenceHook(netSeat, { panel: advisorPanel, board: netScore }, () => netEnd === null) });
  }
  /** The match is over on this screen (N1b task 10). The sim is stepped no
   *  more; the transport is NOT closed (R-B11) -- the panel's buttons
   *  navigate, and this battlefield's disposer sends the room its `bye`. The
   *  pause menu and any confirm over it (Surrender's) have nothing left to
   *  offer. The status line is hidden -- it would only report the stall the
   *  stopped seats now make -- and comes back for a desync alone
   *  (`lineOverMatchEnd`), which voids the result on the panel. */
  /** GH-954 W1: a spectated game is over on this page. The sim is stepped no more (as `showMatchEnd` stops
   *  it) and the watch screen is told how; there is no panel and nothing to navigate to. */
  const endSpectate = (how: SpectateEnd): void => {
    if (netEnd !== null || spectate === undefined) return;
    netEnd = (): void => {};
    spectate.hooks.onEnd(how);
  };
  /** GH-2104: a replayed mission is over on this page. The sim is stepped no more (the frame loop reads `netEnd`, as for a spectated game)
   *  and the viewer is told once; there is no panel, no ledger and nothing to navigate to. */
  const endReplay = (): void => {
    if (netEnd !== null || replay === undefined) return;
    netEnd = (): void => {};
    replay.hooks.onEnd();
  };
  /** What every end of a match takes off the screen before its panel goes up. */
  const clearForEnd = (): void => {
    pauseHandle?.close();
    pauseHandle = null;
    closeOpenDialog();
    netStatus?.hide();
    netScore?.hide();
    netPoints?.hide();
    netFlags?.hide();
    advisorPanel?.onPresence(null);
  };
  /** The end panel's ways out, the same for a result and for a match with none: a public match goes back to searching at once. */
  const endExits = () => ({
    publicMatch: match.publicRoom === true,
    again: () => {
      if (match.publicRoom === true) askSearch();
      req.navigate(match.publicRoom === true ? routes.versusPublic() : routes.versus());
    },
    menu: () => req.navigate(routes.menu()),
    // GH-2911: a public match's Report, from the end panel too.
    ...(openReport !== null ? { report: () => openReport(), reportState: reportSent } : {}),
  });
  /** The match ended with no result (a desync, a void, a closed room): the same panel says so, in place of the status line, which is taken
   *  down for good (it would say the same thing under it, and a desync's line is otherwise repainted over the panel). */
  const showNoResult = (why: NoResult): void => {
    if (netEnd !== null || spectating) return;
    clearForEnd();
    netStatus?.dispose();
    netEnd = rk().showNoResult(document.body, why, netConfig?.code ?? '', {
      ...endExits(),
      ...(why.why === 'desync' && fb.shown ? { problem: () => reportDesync(why.tick) } : {}),
    });
  };
  const showMatchEnd = (result: MatchResult): void => {
    if (netEnd !== null) return;
    if (spectating) { endSpectate(matchDecided !== null ? 'result' : 'ended'); return; }
    // The sim's own result is told to the room, which closes itself two
    // minutes later (L-1); a result from the room's own ending owes nothing.
    rk().reportOver(room, result, matchDecided, netConfig);
    clearForEnd();
    const endPoints = pointsViewNow();
    // GH-2062: the match as it ran, closed on the sim's own tick and hash and held for the viewer. Null when it was not whole (a rejoin).
    // GH-2316: with the room's runtime, whose economy hash the file keeps (read only; an annihilation mirror room has none and its file no word).
    const kept = recording !== null && netConfig !== null ? recording.finish(sim, result, netConfig, versusWorld?.runtime ?? null) : null;
    netEnd = rk().showNetEnd(document.body, result, me, {
      ...endExits(),
      ...(kept !== null ? { replay: () => req.navigate(routes.replay()) } : {}),
      // No frame runs after the tick that decided the match, so this is the
      // board both seats stopped on.
      score: { score: rk().scoreOf(sim), names: scoreNames },
      factions: versusFactions,
      ...(endPoints === null ? {} : { points: endPoints }),
    });
  };
  onDispose(() => netEnd?.());

  // How long the last presented frame took, in ms. The renderer needs it for
  // presentation-only animation and no longer has a ticker of its own to ask.
  // Seeded with a nominal 60 fps frame, which is exactly what Pixi's ticker
  // reported before its first update.
  let lastFrameMs = 1000 / 60;

  // The console's stepping pair (`console-step.ts`): `__lions.step(n[, { paint: false }])` and `__lions.paint(alpha, dtMs)`.
  const consoleSteps = consoleStep({
    stepFrames,
    frame: (alpha, dtMs) => renderer.frame(alpha, dtMs),
    lastFrameMs: () => lastFrameMs,
    tickCount: () => sim.tickCount,
  });

  // Dev hook: deterministic headless stepping from the console
  // (`__lions.step(1200)` fast-forwards a minute of battle).
  Object.assign(window as unknown as Record<string, unknown>, {
    __lions: {
      sim,
      renderer,
      runtime,
      audio,

      /** This build's digest of its shipped unit, structure and map JSON
       *  (L4, `net/content-digest.ts`) -- the one a room client folds into
       *  every hash. Read by CI's `net:engines` against Node's own. */
      //  B6-6: a promise, the digest and the maps it hashes loading on demand; `two-engine.ts` awaits it.
      contentDigest: (): Promise<number> => importWithRetry(() => import('./net/content-digest')).then((m) => m.shippedContentDigest()),

      /** What this build reads off the URL, and what the console offers.
       *  The three sandbox flags used to be reachable only by reading
       *  CLAUDE.md, which is a poor place for an instrument you reach for
       *  from the URL bar. */
      help: () => {
        console.info(`[lions] ${helpText()}`);
      },
      /** GH-943 P0: raises or lowers the harness's frame-loop freeze (`frame-freeze.ts`): the native rAF keeps running, the loop's
       *  body does not. Capture instruments only; the game never calls it. */
      freezeLoop: (on: boolean) => setFrameLoopFrozen(on),
      // Absent in a room: the room's clock is the only clock, and a console
      // step there would run frames this machine does not have. A room has
      // `net()` instead: hashes agreed, stalls, reconnects (`net/net-report.ts`).
      ...(netSeat === null
        ? {
            step: (n: number, opts?: StepOptions) => {
              // H3: a tool never sees a half transition, and `step(n)` is
              // still n ticks from the end state.
              endIntro();
              return consoleSteps.step(n, opts);
            },
            // GH-1419 (the trailer's frame-stepped capture, `console-step.ts`): one frame at a chosen alpha and frame time,
            // after `step(n, { paint: false })`. Presentation only; absent in a room like `step` itself.
            paint: (alpha: number, dtMs: number) => {
              endIntro();
              return consoleSteps.paint(alpha, dtMs);
            },
          }
        : { net: () => rk().netReport(transport, netSeat, netConfig, sim.tickCount, { rejoin: settled?.rejoin ?? null, snapshot: producer?.stats() ?? null }) }),

      /** Every voiced decision this battlefield made, and the mixer's own
       *  voice stats (WP-AU1 R-10). Read back, never recomputed: the log is
       *  the runtime's ring and the stats are what the MIXER holds, so a
       *  wiring fault shows here rather than agreeing with the logic. */
      voiceLog: () => ({ entries: voice.log(), stats: audio.voiceStats() }),

      /** GH-35: the engine voices as the MIXER holds them -- which candidate
       *  (`override` null = each loop's data pick), how many loops decoded,
       *  and every vehicle sounding with its family, speed share and layers. */
      engines: () => audio.engineState(),

      /** Jump the camera to a named marker, or to a tile. Walking to the far
       *  corner of a 48×48 map to look at one ridge is most of the cost of
       *  checking anything visual. */
      goto: (where: string | number, y?: number) => {
        // H3: first, so the intro's landing pose cannot overwrite this one.
        endIntro();
        if (typeof where === 'number') {
          renderer.camera.x = where;
          renderer.camera.y = y ?? where;
          return [renderer.camera.x, renderer.camera.y];
        }
        const markers = (mapJson.markers ?? {}) as Record<string, readonly number[] | undefined>;
        const p = markers[where];
        if (!p) {
          console.warn(
            `unknown marker "${where}" — this map has: ${Object.keys(markers).join(', ') || '(none)'}`
          );
          return null;
        }
        renderer.camera.x = p[0];
        renderer.camera.y = p[1];
        return [p[0], p[1]];
      },

      /** Set the selection, so a specific unit can be put under the pointer
       *  without hunting for it. Ids come from `sim`, or from `units()` below. */
      sel: (ids: number[]) => {
        endIntro();
        renderer.selection = ids.filter((i) => sim.state.alive[i] === 1);
        return renderer.selection;
      },

      /** Living units with their type id and tile, for finding something to
       *  select. The seat's own side (0 in single-player) unless asked
       *  otherwise. */
      units: (side = me) => {
        const out: { id: number; type: string; x: number; y: number }[] = [];
        for (let i = 0; i < sim.entityCount; i++) {
          if (sim.state.alive[i] !== 1 || sim.state.side[i] !== side) continue;
          out.push({
            id: i,
            type: sim.unitTypes[sim.state.typeIdx[i]].id,
            x: Math.floor(fx.toNumber(sim.state.posX[i])),
            y: Math.floor(fx.toNumber(sim.state.posY[i])),
          });
        }
        return out;
      },

      /** What cursor is actually applied right now.
       *
       *  Deliberately a READ of the DOM attribute rather than a recomputation:
       *  the whole failure this exists to catch is a cursor whose logic is
       *  right and whose wiring is not. Recomputing would agree with the logic
       *  and tell you nothing. A previous slice shipped a selector that could
       *  never match, behind a fully green suite. */
      cursorKey: () => canvas.dataset.cursor ?? '(unset)',

      /** E6 (GH-274): how many members of swarm `id` the renderer's instanced draw was handed last
       *  frame, read off the batch (`Renderer.swarmDrawn`) and never recomputed. The witness for
       *  "the drawn members follow the live count": compare it with `sim.swarmMembers(id)`. */
      swarmDrawn: (id: number) => renderer.swarmDrawn(id),

      /** GH-1741: resolves `true` once the insignia's distance field has replaced its placeholder, `false` if its load failed
       *  (`Renderer.insigniaReady`). The golden-baseline capture awaits it before it settles; nothing at boot does. */
      insigniaReady: () => renderer.insigniaReady(),
      /** GH-2190: every building wreck loaded (`Renderer.wrecksReady`); the golden-baseline capture awaits it beside the insignia. */
      wrecksReady: () => renderer.wrecksReady(),

      /** E6 (GH-274) chunk C: what the beam batch was handed last frame for laser carrier `id`'s weapon
       *  `slot` (look numbers and both ends), or null - read off the batch's inputs (`Renderer.beamDrawn`),
       *  never recomputed from the sim. The witness for "the beam follows the dwell". */
      beamDrawn: (id: number, slot = 0) => renderer.beamDrawn(id, slot),
      /** E6 chunk C: heat-shimmer sites the fog pass was handed last frame (`Renderer.beamShimmerSites`). */
      beamShimmerSites: () => renderer.beamShimmerSites(),

      /** Redraw the minimap's GROUND now, off its own 4 Hz tick, everything
       *  else as its last draw had it (`Minimap.redrawGround`). The visual
       *  gate's `crown` toggle needs it: the frame loop is frozen there, so a
       *  terrain rebuild would otherwise never reach the minimap's photograph
       *  -- the one place `relief` and `aftermath` show a crown summit. */
      redrawMinimap: (fresh?: boolean) => (fresh === true ? minimap.redrawFresh() : minimap.redrawGround()),

      /** Put the pointer somewhere and run the REAL hover read, returning the
       *  cursor key it produced.
       *
       *  Takes WORLD tiles, not screen pixels, so a check reads the way a map
       *  is authored. The hover path used to be reachable only through Pixi's
       *  ticker, which is rAF-backed and therefore dead in a hidden tab --
       *  every automated look at the cursor saw `(unset)` and concluded the
       *  feature was broken. This calls the same `updateHover` the ticker
       *  does, so what it reports is what a frame would have written. */
      hover: (wx: number, wy: number) => {
        // Forward projection, the inverse of screenToWorld's flat path. It
        // does NOT undo terrain lift -- screenToWorld only approximates that
        // itself (see its comment), so rather than pretend, this reports the
        // tile it actually landed on and lets the caller see any drift.
        //
        // Asked of the renderer rather than recomputed here: in a 3D backend
        // the projection is the camera, and a second copy of the arithmetic
        // would drift from it silently.
        const p = renderer.worldToScreen(wx, wy);
        lastCursor.x = p.x;
        lastCursor.y = p.y;
        updateHover();
        const landed = renderer.screenToWorld(lastCursor.x, lastCursor.y);
        return {
          cursor: canvas.dataset.cursor ?? '(unset)',
          asked: [wx, wy] as [number, number],
          landed: [Math.floor(landed.x), Math.floor(landed.y)] as [number, number],
          // The building whose wall this pixel shows (PA-14), which an order
          // here resolves to instead of `landed`; -1 on open ground.
          facade: renderer.structureAtScreen(lastCursor.x, lastCursor.y),
        };
      },
    },
  });
  /**
   * Take the dev hook off on the way out -- `window` is not the stage, so
   * nothing else would, and a `__lions` pointing at a disposed renderer and a
   * frozen sim is worse than none: `__lions.step()` on it draws into a lost
   * context. `pnpm ui:routes` asserts its absence after a leave, which is the
   * cheapest single question that distinguishes "the battlefield went away"
   * from "the battlefield is still running behind the screen you can see".
   *
   * Deleted BY IDENTITY, not by name. A superseded mount's disposer can run
   * after the next battlefield has already installed its own hook, and a bare
   * `delete window.__lions` would take that one down instead -- leaving a live
   * mission with no console API and no error to say why.
   */
  const lionsHandle = (window as unknown as Record<string, unknown>).__lions;
  onDispose(() => {
    const w = window as unknown as Record<string, unknown>;
    if (w.__lions === lionsHandle) delete w.__lions;
  });

  /** The hover read: pointer position -> resolver -> cursor name -> DOM.
   *
   *  Extracted from the rAF callback so it is reachable without one. It ran
   *  ONLY inside requestAnimationFrame, and Chrome runs rAF zero times in a
   *  hidden tab -- so every headless or automated check of the cursor found
   *  `dataset.cursor` absent and the sim at tick 0, which reads as a broken
   *  cursor and is not one. That is why three slices of cursor work shipped
   *  without anything ever having looked at them.
   *
   *  `__lions.hover(x, y)` below calls THIS function, not a copy of it: the
   *  instrument and the loop share one body, so a check cannot pass against
   *  code the real frame does not run. */
  const updateHover = (): void => {
  // Hover work runs once per frame rather than once per pointer event. A
  // high-poll mouse fires several moves a frame, and this loop includes an
  // O(N) scan over every entity, so this is strictly cheaper than before.
  // One read of the pointer for the cursor AND the click (input/pointer.ts):
  // the ground point, the enemy under it, and -- PA-14 -- the building whose
  // wall the pixel shows, which an order resolves to instead of the hidden
  // ground behind it. `hw` is that order point; `pp.ground` stays the
  // ground, for the friendly hover below, which is about units, not orders.
  const pp = pointerPoint(pointerView, sim, lastCursor.x, lastCursor.y);
  const hw = { x: pp.x, y: pp.y };
  const hs = sim.structureAt(Math.floor(hw.x), Math.floor(hw.y));
  renderer.hoverStructure = hs;
  renderer.hoverCanGarrison =
    hs >= 0 &&
    // In a versus room a building out of sight reads as empty, so the arrow
    // does not say whether the enemy has filled it (N1a final review).
    garrisonRoomShown(sim, hs, versusRoom, (wx, wy) => renderer.isVisible(wx, wy)) &&
    renderer.selection.some(
      (i) =>
        isOwnSide(sim.state.side[i], me) &&
        sim.state.alive[i] === 1 &&
        sim.unitTypes[sim.state.typeIdx[i]].canGarrison &&
        sim.state.garrisonedIn[i] !== hs
    );

  // The enemy the pixel shows (`unitAtScreen`), alive, hostile and fog-gated --
  // `enemyAt`'s own comment in input/pointer.ts has the rule.
  const he = pp.hostile;
  renderer.hoverEntity = he;

  // The FRIENDLY hover, for the range-ring preview (shell Phase 2 Task 16).
  // Its own field, never `hoverEntity`: that one is the HOSTILE hover and the
  // cursor hinting and the projected-fire panel both read it, so writing a
  // friendly id there would put a fire solution on the player's own squad.
  //
  // Same half-tile generosity as the enemy scan above, and the same
  // `renderer.isVisible` gate -- a unit the fog is hiding must not draw a
  // range envelope either, which for a side-0 unit only ever matters to a
  // spectator or a replay.
  //
  // A unit ALREADY in the selection is excluded, because a selected unit
  // draws its envelope at full strength and a preview over the top would be
  // the same shape drawn twice. BOTH sides check that, deliberately: here, so
  // the field never names a unit the preview does not mean; and again in
  // `ThreeRenderer`'s ring block, because the selection can change between
  // this write and the next frame that reads it -- `updateHover` runs per
  // frame but a click sets the selection whenever it lands.
  let hf = -1;
  let bestF = 0.5 * 0.5;
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.alive[i] === 0 || !isOwnSide(sim.state.side[i], me)) continue;
    const ex = fx.toNumber(sim.state.posX[i]);
    const ey = fx.toNumber(sim.state.posY[i]);
    if (!renderer.isVisible(ex, ey)) continue;
    const dx = ex - pp.ground.x;
    const dy = ey - pp.ground.y;
    const d = dx * dx + dy * dy;
    // The selection test sits INSIDE the distance test, not above it. It is a
    // linear scan of an array the player can fill with the whole roster, and
    // the outer loop runs over every living side-0 entity every frame; the
    // half-tile radius rejects all but a handful before it, so only those few
    // ever pay for it. Same answer, since neither test can change the other's.
    if (d < bestF && !renderer.selection.includes(i)) {
      bestF = d;
      hf = i;
    }
  }
  renderer.rangeRingPreview = hf;
  updateWorks(hs, pp.ground.x, pp.ground.y);

  // GH-113 / S-F: the armed call's footprint under the cursor -- the same
  // point the click would spend it on (`supportAim`, the pointerPoint rule,
  // F-Q10), and null the frame nothing is armed (or the sweep, which draws none).
  renderer.aimFootprint = aimFootprint(
    armedSupport,
    armedSupport ? supportAim(pointerView, sim, lastCursor.x, lastCursor.y) : null
  );
  // F4 (R3): the camps' rally points, on demand only -- a row pinned, hovered
  // or focused, Set rally armed, or a few seconds after one is set. Null the
  // rest of the time, so no captured frame carries one.
  renderer.rallyMarks =
    production?.rallyMarks(performance.now()) ??
    // GH-1946: with an own medic or carrier of the wounded selected, the map's evacuation point is drawn, so the man being
    // carried has somewhere on screen to go. On demand only, like the rally.
    evacMarks(
      evacSpot,
      renderer.selection.flatMap((i) => {
        if (sim.state.alive[i] !== 1 || !isOwnSide(sim.state.side[i], me)) return [];
        const ty = sim.unitTypes[sim.state.typeIdx[i]];
        if (ty.rescue === null && !(ty.canCarry?.includes('wounded') ?? false)) return [];
        return [{ x: fx.toNumber(sim.state.posX[i]), y: fx.toNumber(sim.state.posY[i]) }];
      })
    );

  // Teach the hover, but only on a real change: `updateHover` runs every
  // frame, and an unchanged hover is not a new thing the player did.
  // GH-345: what the fire panel says about this hover -- the same word
  // (`fireState`) the panel's own wording is chosen by, so "hover the one in
  // cover" is satisfied by exactly the hover the panel calls cover.
  const projection =
    tut && he >= 0
      ? fireState(
          renderer.selection
            .filter((i) => isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1)
            .map((i) => sim.projectHit(i, he))
        )
      : null;
  if (tut && (he !== lastHoverEntity || hs !== lastHoverStructure || projection !== lastHoverProjection)) {
    lastHoverEntity = he;
    lastHoverStructure = hs;
    lastHoverProjection = projection;
    tut = advance(
      tut,
      { kind: 'hover', entity: he, structure: hs, sideOf: (e) => sim.state.side[e], projection },
      performance.now()
    );
  }

  // Keep the projected-fire panel beside the target it describes. Per frame
  // rather than per tick: the HUD rebuilds its CONTENT at 4 Hz, and a panel
  // anchored to a moving unit at 4 Hz visibly steps along behind it. Projection
  // is asked for, never recomputed here (CLAUDE.md: `renderer.worldToScreen`).
  if (he >= 0) {
    const p = renderer.worldToScreen(fx.toNumber(sim.state.posX[he]), fx.toNumber(sim.state.posY[he]));
    hud.placeFire(p.x, p.y);
  }
  // The held tag ("2 / 4 inside") rides beside the building it names, for
  // the same reason.
  const heldAt = hud.heldTarget;
  if (heldAt >= 0) {
    const st = sim.structures;
    const p = renderer.worldToScreen((st.minX[heldAt] + st.maxX[heldAt] + 1) / 2, (st.minY[heldAt] + st.maxY[heldAt] + 1) / 2);
    hud.placeHeld(p.x, p.y);
  }

  // The hover cursor asks the same resolver the click uses, with the same
  // adapter (intentWorld) at the same point (`pp`) -- so the click and the
  // cursor that predicts it can never give different answers. `cursorAt`
  // (input/pointer.ts) is also what pointer.test.ts reads at a fixed pixel.
  const mine = renderer.selection.filter((i) => isOwnSide(sim.state.side[i], me) && sim.state.alive[i] === 1);
  // GH-3031 slice 4: an armed breach with nobody left selected who can breach is put down (the button is gone too).
  if (armedOrder === 'breach' && !breachTeamSelected(breachWorld, mine)) armedOrder = null;
  const armedFormationNow = formationArming.armed();
  const { name, key } = cursorAt(sim, intentWorld, pp, {
    ids: mine,
    armed: armedSupport,
    confirm: altHeld,
    armedSmoke: armedOrder === 'smoke',
    armedMove: armedOrder === 'move',
    // GH-3031 slice 4: the armed breach's cursor reads the click's own resolver (`resolveBreachOrder`).
    breachAt: armedOrder === 'breach' ? (x, y) => !resolveBreachOrder(breachWorld, { ids: mine, x, y, open: breachRoomOpen }).refused : null,
    // GH-859 P1a: the armed formation's cursor reads the click's own resolver (`resolveFormationOrder`).
    armedFormation: armedFormationNow !== null ? { id: armedFormationNow, ids: formationOrderIds(), open: formationsOpen(), reason: formationClosedNow() } : null,
    // Lane A mock (Q9): the armed patrol's cursor reads the same `patrolPointOk` its click does.
    patrolAt:
      armedOrder === 'patrol' && patrolDraft !== null
        ? (x, y) => patrolDraft !== null && patrolPointOk(intentWorld, patrolDraft.ids, x, y)
        : null,
    // F4: the armed rally's cursor reads the runtime's own `canSetRally` at
    // the point the click would send (`callRally`'s `pointerPoint`).
    rallyAt:
      armedRally !== null && (runtime ?? economyRt)
        ? (x, y) => {
            const rt = runtime ?? economyRt;
            return rt ? canRally(rt, armedRally ?? -1, x, y, me) : false;
          }
        : null,
  });
  // GH-3031 slice 4: over a building the armed click would breach, the word and the price ride beside the cursor.
  // `name` is `demolish` exactly when `breachAt` said yes, so the line can never promise a breach the click refuses.
  if (armedOrder === 'breach' && name === 'demolish' && hs >= 0) {
    hud.showWorksTip([{ text: breachHoverLine(breachCostOf(hs)), bad: false }], lastCursor.x, lastCursor.y);
    breachTipOn = true;
  } else if (breachTipOn) {
    hud.showWorksTip(null, 0, 0);
    breachTipOn = false;
  }
  hoverCursorName = name;
  // Guard the write: a dataset attribute set every frame forces needless
  // style invalidation even when the cursor hasn't changed.
  if (key !== lastCursorKey) {
    canvas.dataset.cursor = key;
    lastCursorKey = key;
  }
  // Keyed on `name` (the bare verb), not `key`: a badge change alone --
  // `advance` to `advance-kamikaze` from a selection change while still
  // hovering the same target -- must not restart the pulse, only a change
  // of *which* animation (or none) should be running does.
  cursorAnim.show(name);
  };

  // Paint one real frame before the rAF loop ever gets a callback -- GitHub
  // GH-141. `renderer.frame()` already builds mesh entities (`updateMeshUnits`/
  // `updateVehicleMeshes`) from whatever is CURRENTLY alive in `sim`, with no
  // tick-based gate of its own; the templates (awaited above) and every
  // starting unit (spawned above, sandbox or mission) both already exist by
  // this point. The gap was never in what `frame()` does, only in nothing
  // having called it yet: `main.ts`'s only call site was inside `loop()`
  // below, reachable exclusively through `requestAnimationFrame`, and rAF is
  // throttled to near-zero the moment a tab is backgrounded or unfocused --
  // exactly the state a browser automated for an art check sits in, which is
  // how this shipped unnoticed. Until that first rAF callback landed,
  // `vehicleMeshEntities`/`meshUnitEntities` stayed empty and the billboard
  // sprite path drew instead, indefinitely.
  //
  // `sim.tick()` is deliberately NOT called here -- only `frame()`, the exact
  // call `__lions.step()` already makes after its own tick loop. `tickCount`
  // stays 0, so a page that boots this way still reads as tick 0 to anyone
  // asking, `__lions.step(n)` still means exactly n ticks from here, and this
  // is presentation-only: nothing about sim state changes, only what has
  // already been painted once before anything can observe it unpainted.
  // prevX == curX already holds the force's real starting positions: for a
  // sandbox, from `renderer.init()`'s own seeding, which ran after
  // `sandboxSpawns`; for a mission, from `startMission`'s `renderer.reseed()`
  // (`mission-start.ts`), because on that path `init()` ran before the
  // runtime existed and seeded from an empty sim.
  // Alpha is irrelevant here as a result, but `1` matches `__lions.step()`'s own
  // call for the same reason: on a still frame, prevX + (curX - prevX) * alpha
  // reduces to curX regardless.
  renderer.frame(1, lastFrameMs);

  // Task 6: the accumulator is `shell/clock.ts`'s pure `Clock`, so "paused"
  // (fed in below) is unit-tested without a browser. `paused` is READ here,
  // never written -- `pause`/`resume` above are the only writers.
  const clock: Clock = { acc: 0, last: performance.now() };

  // H3: the transition starts on the first painted world frame (the one
  // drawn just above), so the briefing never leaves onto an unpainted
  // canvas. After `clock` exists, because ending it resets the clock. Its
  // disposer is registered here, where it is created: leaving mid-intro
  // (the pause menu is unreachable -- Escape is a skip -- but a router
  // navigation is not) cancels its timers and listeners and takes its
  // classes back off `body`; `loading.dispose()` removes the screen.
  if (introPlanned !== null) {
    const plan = introPlanned;
    const run = runMissionIntro({
      plan,
      screen: loading,
      body: document.body,
      keep: [stage],
      foldTo: (box) => {
        const cmd = hud.commanderRect();
        return cmd ? foldGeometry(box, cmd) : null;
      },
      onLand: () => {
        reveal();
        hud.landCommander(INTRO_MS.pulse);
      },
      // One input skips the transition AND the title card (ruling 6). The
      // skip lands the card first (`finish` runs the reveal if it had not),
      // so the start cue and Shai's line still sound, then the card is
      // dismissed through its own 250 ms fade -- the input that would have
      // dismissed it was consumed before the card's listeners saw it.
      onSkip: () => {
        endIntro();
        hud.dismissTitle();
      },
    });
    intro = run;
    onDispose(() => {
      run.dispose();
      if (intro === run) intro = null;
    });
  }
  /** When the last tick ran (a room's interpolation clock; see `alpha` below). */
  let lastTickAt = clock.last;
  // The app owns the frame loop, not the renderer.
  //
  // Pixi's ticker is backend-specific, and a renderer that schedules the
  // application's work is the wrong way round: the app decides when a frame
  // happens and asks the renderer to draw it. A three.js backend has no
  // ticker to offer at all.
  //
  // This is the only rAF loop in the app. The renderer's backend is
  // constructed with its own scheduler stopped, and `frame` presents before it
  // returns, so the order within a frame is still tick -> draw -> present.
  let rafId = 0;
  // A versus seat keeps no unit of the other side selected once the fog hides
  // it (N1a final review): its HUD card would go on reporting a unit this seat
  // cannot see. Single-player never prunes, as main never did.
  const seatSight: SeatSight = {
    viewer: me,
    sideOf: (i) => sim.state.side[i],
    posOf: (i) => ({ x: fx.toNumber(sim.state.posX[i]), y: fx.toNumber(sim.state.posY[i]) }),
    fogVisible: (wx, wy) => renderer.isVisible(wx, wy),
  };
  /** A room's wall-clock cost of one tick, ms: an exponential moving
   *  average of what `stepFrames` took per frame it ran (app code on the
   *  frame clock; the sim never sees it). Sizes a rejoin's catch-up. */
  let tickCostMs = INITIAL_TICK_COST_MS;
  /** The room's status as the last frame saw it: what `pauseEndClosesMenu`
   *  compares this frame's with. */
  let roomStatusSeen: TransportStatus = room?.status() ?? { kind: 'local' };
  let telFrameAt = 0;
  /** One batch of the room's frames, from the frame loop or, while the tab is hidden, from the frame's own arrival (GH-2958):
   *  the room's frames are the only clock (R33) either way. `hidden` runs the batch quiet and the caller draws nothing. */
  const runRoomFrames = (now: number, hidden: boolean): void => {
    const t0 = performance.now();
    // A spectated game stops at the arena's cap tick, as the arena's own players do.
    const room1 = roomTickCap(transport.status(), tickCostMs, room?.behind());
    // GH-2104: a replayed mission stops where the recording does, as a spectated game stops at the arena's cap.
    const cap = replay?.capTicks ?? spectate?.capTicks;
    const ran = stepFrames(cap === undefined ? room1 : Math.max(0, Math.min(room1, cap - sim.tickCount)), hidden);
    if (ran > 0) {
      lastTickAt = now;
      tickCostMs = tickCostEma(tickCostMs, (performance.now() - t0) / ran);
    }
    // N1b task 10 (R-B11): the sim's own result shows at once; a room's
    // surrender or leave only once the drain has nothing left to run.
    if (replay !== undefined && sim.tickCount >= replay.capTicks) endReplay();
    if (versusRoom) {
      const result = rk().matchResult(matchDecided?.result ?? null, roomEnding, ran === 0);
      const none = result === null && ran === 0 ? rk().noResultOf(transport.status()) : null;
      if (result !== null) showMatchEnd(result);
      else if (none !== null && !spectating) showNoResult(none);
      else if (spectate !== undefined && sim.tickCount >= spectate.capTicks) endSpectate('cap');
    }
  };
  const loop = (): void => {
    rafId = requestAnimationFrame(loop);
    missionError.run(frameBody);
  };
  const frameBody = (): void => {
    // GH-943 P0: the harness's frame-loop freeze (`frame-freeze.ts`). The loop keeps re-arming through the NATIVE rAF, runs no
    // tick and draws no frame, and holds the clock so nothing is owed when the flag comes down. Never set by the game.
    if (frameLoopFrozen()) {
      advanceClock(clock, performance.now(), gameSpeed, true, MS_PER_TICK);
      return;
    }
    // The speed control feeds the ACCUMULATOR, never the tick. A tick is 50 ms
    // of sim time at every setting (invariant 1); 2x runs two of them where one
    // would have run, and 0 runs none while the frame still draws, so the
    // camera and the selection stay live in a pause. `paused` stops the
    // accumulator itself (Task 6) -- `__lions.step` bypasses this whole loop
    // and runs the same per-frame body (`stepFrames`) on its own count, so it
    // still advances the sim while paused, which the tools depend on. A room
    // has no `step`: there the room's frames are the only clock (R33).
    // PA-07: the held beat holds the accumulator (the mission has ended) and
    // eases the PRESENTATION clock alone; the sim is neither slowed nor
    // ticked by it.
    const now = performance.now();
    // GH-1410: the frame's wall time, for the `perf_sample` event. Presentation only; the sim never sees it.
    if (telFrameAt !== 0) missionTelemetry?.onFrame(now - telFrameAt);
    telFrameAt = now;
    const pose = beat ? beatPose(now - beat.t0, beat.reduced) : null;
    // H3: the intro holds it too, until the camera lands (ruling 2).
    const { ticks, frameMs } = advanceClock(clock, now, gameSpeed, paused || beat !== null || intro !== null, MS_PER_TICK);
    lastFrameMs = frameMs;
    // Single-player runs what the accumulator owes, exactly as before; a room
    // runs what the room has released, up to `roomTickCap` (R33, R-B7, I-1):
    // the normal cap, raised while far behind (a rejoin's log) to what fits
    // the frame's budget at the measured cost per tick -- live, stalled or
    // paused alike, since a reload rejoin spends most of its replay
    // behind-stalled. The cap is never below the normal one, so a 'behind'
    // stall's own seat goes on running the frames it holds to ack (R31).
    if (transport.local) {
      // GH-1388: an offline match against the computer seat is a versus match on local pacing: it ends on the sim's own result, as a
      // room's does, and stops stepping once it is over. Single-player and the sandbox are never `versusRoom`, so nothing changes for them.
      if (netEnd === null) {
        if (stepFrames(ticks) > 0) lastTickAt = now;
        if (versusRoom) {
          const result = rk().matchResult(matchDecided?.result ?? null, null, false);
          if (result !== null) showMatchEnd(result);
        }
      }
    } else if (netEnd === null) {
      runRoomFrames(now, false);
    }
    if (netEnd === null) netScore?.update(rk().scoreOf(sim));
    if (netEnd === null && netPoints !== null) { const pv = pointsViewNow(); if (pv !== null) netPoints.update(pv); }
    // Every 5th tick, and at once on the first frame: a seat that joins or resumes mid-match must not show an empty panel.
    if (netEnd === null && netFlags !== null && (!flagsPainted || sim.tickCount % 5 === 0)) {
      const fv = flagViewNow();
      if (fv !== null) { netFlags.update(fv); renderer.objectiveZones = rk().flagMarksOf(fv); flagsPainted = true; }
    }
    // The advisor's 2 s deadline counts the frames that run here, so a room pause holds it.
    if (netEnd === null && room !== null && !ordersWait(room.status())) advisorPanel?.frame();
    // GH-2117: a replay sets `netEnd` too and mounts no line, with no versus kit: ask for the line first, so `rk()` is reached only in a room.
    if (netStatus !== null && (netEnd === null || rk().lineOverMatchEnd(transport.status()))) netStatus.paint(transport.status(), Date.now(), room?.forfeitClock() ?? null, versusRoom ? room?.outageSince() ?? null : null, versusRoom && (room?.loadingAgain() ?? false));
    // A room's pause (either seat's) quiets the mix and dims the strip as a
    // local pause does; the room's status is the only thing that says so.
    if (room !== null) {
      const roomStatus = room.status();
      // This seat's own pause ended by itself (the room's 90 s auto-resume):
      // the menu it opened closes, or the match runs on under the modal.
      if (netSeat !== null && pauseEndClosesMenu(roomStatusSeen, roomStatus, netSeat, pauseHandle !== null)) {
        pauseHandle?.close();
        pauseHandle = null;
      }
      roomStatusSeen = roomStatus;
      const nowPaused = roomStatus.kind === 'paused';
      if (nowPaused !== roomPaused) {
        roomPaused = nowPaused;
        audio.setPaused(nowPaused);
        hud.paintSpeed();
      }
    }
    // Read live off the settings store, not snapshotted at boot: `set()`
    // reaches every open battlefield the moment the player changes it,
    // pause menu included (Task 6) -- `get()` is a plain getter, so this
    // costs nothing extra per frame.
    // `keys` holds PHYSICAL keys (Task 5 fix round 1) -- W and the physical
    // Up arrow are two different keys that both mean `panUp`, so `held`
    // asks whether ANY held key currently resolves to that action rather
    // than testing one fixed spelling. Holding W and ArrowUp together and
    // releasing only one keeps the camera panning.
    const held = (action: 'panUp' | 'panDown' | 'panLeft' | 'panRight'): boolean =>
      heldAction(bindings, keys, action);
    // The pan INTENT, in screen directions: keys and edge pan add, and
    // `stepPan` clamps and normalises the sum, so the two never disagree
    // about how fast the camera moves, only about what starts it moving.
    const intent: PanVelocity = { right: 0, down: 0 };
    if (held('panUp')) intent.down -= 1;
    if (held('panDown')) intent.down += 1;
    if (held('panLeft')) intent.right -= 1;
    if (held('panRight')) intent.right += 1;
    // Edge pan: gated on its own setting (default off -- see settings.ts) AND
    // the pointer actually being over the canvas AND the window holding
    // focus, so a player reaching for the minimap or the dock never finds the
    // map scrolling under them.
    if (req.settings.get().controls.edgePan && pointerInside) {
      const e = edgeVector(lastCursor.x, lastCursor.y, canvas.clientWidth, canvas.clientHeight, EDGE_MARGIN_PX);
      intent.right += e.right;
      intent.down += e.down;
    }
    // Time-based and eased (WP-P1, PA-03): tiles a SECOND from the frame's own
    // elapsed time, ramping up and down, where it used to be 0.5 tiles a
    // FRAME -- twice as fast on a 120 Hz display, and instant on and off.
    // `frameMs` is the wall-clock frame, not sim time: the camera pans in a
    // pause and at every game speed. The camera speed setting is read live,
    // pause menu included (Task 6).
    if (intent.right !== 0 || intent.down !== 0 || panning(panVel)) {
      const d = stepPan(panVel, intent, frameMs, req.settings.get().controls.cameraSpeed, renderer.camera.zoom);
      renderer.camera.x += d.dx;
      renderer.camera.y += d.dy;
      // Pushing into an edge just stops there: the velocity left over points
      // INTO the wall and dies in its own 90 ms, so nothing slides back out.
      keepOnMap();
    }
    // A wheel zoom's glide (~150 ms, eased on elapsed time like the pan). The
    // outcome beat owns the camera while it runs, so a glide in flight is
    // dropped rather than fought with.
    if (zoomGlide !== null) {
      if (beat) {
        zoomGlide = null;
      } else {
        const g = stepZoomGlide(zoomGlide, frameMs);
        applyZoom(g.zoom);
        if (g.done) zoomGlide = null;
      }
    }
    // H3: the intro owns the camera while it eases -- written HERE, in the
    // frame loop, and nowhere else but `endIntro` -- and ends itself when
    // the hold runs out, which writes the landing pose once.
    if (intro !== null && introPlanned !== null) {
      zoomGlide = null;
      const elapsed = now - intro.t0;
      const c = introCam ? introCamera(elapsed, introPlanned, introCam.start, introCam.end) : null;
      if (c !== null) {
        renderer.camera.x = c.x;
        renderer.camera.y = c.y;
        renderer.camera.zoom = c.zoom;
      }
      if (elapsed >= introPlanned.holdMs) endIntro();
    }
    if (beat && pose && beat.focus) {
      const c = beatCamera(beat.from, beat.focus, pose.camera);
      renderer.camera.x = c.x;
      renderer.camera.y = c.y;
      renderer.camera.zoom = c.zoom;
    }
    // The interpolation alpha. Single-player: the accumulator's remainder, as
    // ever. A room: the accumulator says nothing about when the room's next
    // frame lands, so alpha is the wall time since the last tick ran, over
    // one tick, held at 1 -- a stall or a late frame freezes the picture on
    // the newest state rather than extrapolating past it.
    const alpha = transport.local ? clock.acc / MS_PER_TICK : Math.min(1, (now - lastTickAt) / MS_PER_TICK);
    if (versusRoom) {
      const kept = pruneHiddenHostiles(renderer.selection, seatSight);
      if (kept !== renderer.selection) renderer.selection = kept;
    }
    // S-F F2 C3: the world supply route, on demand, from the HUD beat's one
    // view. Hover and focus alike (`Hud.logisticsHeld`); a confirm dialog or
    // the pause menu clears it. Timed on the frame clock, never sim ticks.
    renderer.supplyRoutes = supplyRouteDisplay.routes({
      view: income,
      logisticsHeld: hud.logisticsHeld,
      modalOpen: isDialogOpen() || pauseHandle !== null,
      nowMs: performance.now(),
    });
    // `live`: this is the running loop (GH-3168). The boot frame above and the console's step and paint are not.
    renderer.frame(alpha, lastFrameMs * (pose?.timeScale ?? 1), true);

    updateHover();
  };
  // GH-3455: the tick loop paints the top bar, and a resumed mission lands paused, so no tick runs to paint it. Painted HERE and not
  // beside its `pause()`: the paint reads things declared far below that (`intelMoments`, `bindings`), and throws if it runs first.
  if (resumed !== null) hud.onTick();
  rafId = requestAnimationFrame(loop);
  // GH-2958: a hidden tab gets no animation frames, so the loop above stops and this seat would stop acking; the room
  // behind-stalls on it within 2 s and both players wait for as long as the tab stays hidden. The room's frames keep arriving
  // on the socket, so while the tab is hidden each arrival runs what it released, quiet and undrawn. Only a seat in a live
  // room: a spectator and a replay ack nothing. The tick still comes from the room's frame, never from wall time.
  if (room !== null && netSeat !== null && !spectating && replay === undefined) {
    const hiddenFrames = new HiddenFrames(
      () => document.visibilityState === 'hidden' && netEnd === null,
      () => runRoomFrames(performance.now(), true),
    );
    room.setHooks({ onFrame: () => hiddenFrames.onFrame() });
    onDispose(() => hiddenFrames.dispose());
  }
  // GH-2104: the viewer reads the replayed sim through these two and nothing else.
  // GH-2316: and the runtime's economy hash, which the file's `end.economy` is read against; a read, like the other two.
  replay?.hooks.onReady({ read: () => ({ tick: sim.tickCount }), digest: () => ({ tick: sim.tickCount, hash: sim.hash(), ...(runtime === null ? {} : { economy: runtime.economyHash() }) }) });
  if (spectate !== undefined && netConfig !== null) {
    const cfg: MatchConfig = netConfig;
    spectate.hooks.onReady({
      setViewer: (v) => renderer.setViewer(v),
      read: () => ({ config: cfg, tick: sim.tickCount, behind: room?.behind() ?? 0, score: rk().scoreOf(sim), over: netEnd !== null }),
      digest: () => ({ tick: sim.tickCount, hash: sim.hash(), ...(versusWorld?.runtime == null ? {} : { economy: versusWorld.runtime.economyHash() }) }),
    });
  }
  // The load-bearing line of this whole teardown, and the one the route walk
  // is calibrated against: without it the loop re-requests itself forever,
  // ticking the sim and asking a disposed renderer for frames from behind
  // whatever screen the player went to. `pnpm ui:routes` was run with exactly
  // this line commented out and fails on its tick counter -- the left
  // mission's sim read 140 then 146 over 1200 ms (2473f688) -- which is what
  // makes its green run evidence rather than an assumption. Not on console
  // errors: `ThreeRenderer.frame()` refuses once disposed, so the draws are
  // silent and the ticks are the only symptom.
  //
  // `requestAnimationFrame` above is deliberately left as the bare global so
  // `capture-protocol.ts`'s `FREEZE_FRAME_LOOP_STATEMENTS` can still stop the
  // loop by replacing `window.requestAnimationFrame` -- the golden gate's
  // whole settle depends on that, and a captured local would be invisible to
  // it. `cancelAnimationFrame` is the global for the same reason.
  onDispose(() => cancelAnimationFrame(rafId));

  return teardown;
}

main().catch((err: unknown) => {
  const stage = document.getElementById('stage');
  if (stage) {
    // t() is safe even here, before main()'s own locale boot: the module
    // starts on the bundled `en` catalogue (`i18n/t.ts`), so a failure that
    // early still reads in English rather than as raw keys.
    bootFailure(stage, err);
  } else {
    console.error('boot failed:', err);
  }
});
