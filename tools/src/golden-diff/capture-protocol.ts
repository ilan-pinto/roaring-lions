// The capture half of the golden-image diff harness. Unlike diff.ts, this
// half CANNOT run as a plain Node script -- exactly the constraint
// `2026-08-26-three-renderer-design.md`'s Testing section amendment states
// for anything touching a real `ThreeRenderer`: it constructs a real
// `WebGLRenderer` in its constructor and needs real WebGL2, which neither
// `node` nor `jsdom` provide. `tools/src/perf/three-units.ts` hit the same
// wall and answers it the same way this file does: run inside a real
// browser tab pointed at the app's own Vite dev server, not a synthetic DOM.
//
// This file is NOT a script you execute -- `threeUrl`/`captureScript` build
// what a browser-driving caller needs, so every caller
// (`ci/three-baseline-gate.ts` driving Playwright, the perf capture
// harnesses, or a human in devtools) has one source of truth for "what
// counts as an identical scenario" rather than several copies that can
// drift.
//
// It was written for the cross-backend diff (`ci/golden-diff-gate.ts`,
// Pixi against three, report-only from 2026-09-02) and kept `pixiUrl` for
// it; that harness, `pixiUrl` and `expected-differences.ts` went with the
// Pixi backend (WP-A3.3). The visual gate was always three against a
// committed three baseline, and that is all this file serves now.
//
// ============================================================================
// Scenarios
// ============================================================================
//
// A `Scenario` is everything needed to put the renderer into a fixed,
// comparable state: which map, where the camera looks, how far to
// fast-forward the sim, and (optionally) a camera zoom. Each scenario has
// its own budget in `baseline.ts` -- a single global threshold across scenes
// with genuinely different content is the wrong instrument.
//
// `QUIET_SCENARIO` is the original: a static, order-free sandbox scan with
// no vehicle, no combat, no open ground at zoom. It is NOT representative
// of the whole game -- see `.superpowers/d-readiness-audit.md` item "The
// 0.143% scene has exactly one unit in frame."
//
// `OPEN_GROUND_SCENARIO` closes the gap the quiet scenario cannot see by
// construction: it never frames open ground at zoom, which is exactly where
// `.superpowers/d-scatter-report.md` found three's dominant stone-grain mark
// silently invisible on 4 of 5 shipped maps. Parameters below (map, marker,
// ticks, zoom) match that report's own manual walk exactly.
//
// ============================================================================
// Protocol (by hand; the gate automates the same steps)
// ============================================================================
//
// 1. Have a Vite dev server for THIS worktree running (check with `lsof` or
//    similar that its cwd is this checkout -- CLAUDE.md's hard constraint:
//    never kill someone else's `pnpm dev`, never assume port 5173 is yours).
//
// 2. Open ONE browser tab at a fixed window size and reuse it, so window
//    chrome and any DPR quirks cancel out. Record the canvas rect you get.
//
// 3. Navigate to `threeUrl(port, scenario)`, wait for boot (poll
//    `typeof window.__lions !== 'undefined'`), run `captureScript(scenario)`
//    and keep its returned `{camera, rect}`, then screenshot exactly `rect`
//    (HUD chrome outside the canvas only adds noise).
//
// 4. Run `diff.ts` on the saved PNG and the reference.
//
// Why a real compositor screenshot, not `canvas.toDataURL()`/`readPixels`:
// CLAUDE.md is explicit that `preserveDrawingBuffer` stays OFF in shipping
// ThreeRenderer code and this harness must not touch the renderer to make
// itself easier to measure (task's hard constraint). A JS-side canvas
// readback taken any time after the triggering `frame()` call returns is
// therefore unreliable by design -- CLAUDE.md calls the black readback
// "correct, not a broken renderer". A real screenshot (OS/CDP-level
// compositor capture) sidesteps this entirely: it captures what the
// browser actually painted, the same bytes a player sees, regardless of
// `preserveDrawingBuffer`. This is also why `three-units.ts`'s browser mode
// never attempts a screenshot at all -- it only times, never captures --
// and why this harness had to add its own capture step rather than reuse
// one.
//
// A note on rAF, REWRITTEN after it cost a 28% false-red rate. What was here
// before was half right and the missing half was the bug: "`captureScript`
// never relies on `requestAnimationFrame` firing -- `step(n)` calls
// `renderer.frame(...)` directly, synchronously, so the frame it draws is
// current even if the tab is backgrounded and rAF is throttled."
//
// All true, and it says nothing about what happens AFTER `step()` returns.
// The app's own `loop()` (`main.ts`) is still armed, still re-arming itself
// through rAF, and still catching up `runTick()` for every whole
// `MS_PER_TICK` of real time it accumulated -- including the real time
// `step()` itself spent running hundreds of ticks synchronously. So the
// screenshot Playwright takes next is not necessarily the frame `step()`
// drew. Measured on `vehicle` over 20 clean captures: the script returned
// tick 140 every time and the sim read 167-171 immediately after the
// screenshot, and which frame in that window the compositor held was a coin
// toss worth 45-1549 differing pixels.
//
// So the protocol now KILLS the frame loop before it does anything else
// (`FREEZE_FRAME_LOOP_STATEMENTS`, run by `capture()` before its settle and
// again by `captureScript` for a caller driving this by hand). After that the
// old note's advice holds in the form it should always have had: between
// `step()` and the screenshot nothing paints, because nothing can.
//
// ============================================================================

/** The browser viewport every capture is taken at, and therefore the frame every
 *  stored baseline and every `region` is expressed in. Part of the protocol
 *  rather than of the browser driver: a capture at a different viewport is not
 *  the same scenario, and `baseline.test.ts` needs the number in `pnpm test`
 *  (where playwright must not be imported) to check that `RELIEF_SCENARIO`'s
 *  camera still frames the boulder corridor. `browser.ts` re-exports it, so
 *  every existing importer is unaffected. */
import { urlGpuParam, type GpuArm } from './backend';
import { frameClockAdvanceStatements } from './frame-clock';

export const CAPTURE_VIEWPORT = { width: 1400, height: 900 } as const;

export interface Scenario {
  /** Short, stable id -- used as a directory/file-name fragment by callers, so
   *  keep it filesystem-safe (lowercase, hyphens). */
  id: string;
  /** One line: what this scenario frames and why it exists. */
  description: string;
  /** Exactly one of `sandboxMap`/`mission` must be set -- `captureScript`
   *  and `threeUrl` throw if neither is, or both are. A `mission`
   *  scenario gates behind the loading screen's deploy click (see `orders`'
   *  own comment and the gate's own capture loop), which a
   *  `sandboxMap` scenario never does (`main.ts`'s `showLoading` only holds
   *  deployment for a mission's own briefing -- `briefingHoldsDeployment`,
   *  `ui/loading.ts` -- and the sandbox passes no briefing at all). */
  sandboxMap?: string;
  /** A mission id (`data/missions/<id>.json`), in place of `sandboxMap`. The
   *  only way to get a REAL hostile side and real combat in frame: the
   *  sandbox force is friendly-only (`SANDBOX_KDF`/`SANDBOX_ENEMY` place an
   *  opposition too, but it never receives orders and the sandbox force
   *  never receives an attack order either -- see `QUIET_SCENARIO`'s own
   *  comment, "has not left its assembly point"). Pair with `orders` to make
   *  anything actually happen. */
  mission?: string;
  /** Sandbox-only opt-in flags (`packages/app/src/sandbox-help.ts`'s
   *  `SandboxFlagName`), appended to the URL in order as bare `&<flag>`
   *  tokens -- `sceneParam` writes `&decals`, never `&decals=true`, matching
   *  `routes.sandbox`'s own value-less spelling (`shell/links.ts`) and
   *  `readFlags`' `has` check. Exists for `AFTERMATH_SCENARIO`, which needs
   *  `&decals` to stamp the showcase this scenario exists to photograph; a
   *  `mission` scenario has no such flags today, but nothing here refuses
   *  one. */
  sandboxFlags?: readonly string[];
  /** A named marker on the map, OR omit this and set `cameraTile` instead --
   *  see that field for why a scenario would need the latter. */
  cameraMarker?: string;
  /** World tile coordinates, passed to `__lions.goto(x, y)` directly instead
   *  of a marker name. Exists because the sandbox force's own placement
   *  (`SANDBOX_KDF`, `main.ts`) is offsets from an anchor marker, not a
   *  marker itself -- there is no named marker sitting on `mbt_lavi`'s own
   *  tile to frame a vehicle-dense shot with `cameraMarker`. Exactly one of
   *  `cameraMarker`/`cameraTile` must be set; `captureScript` throws if
   *  neither is. */
  cameraTile?: [number, number];
  /** Sim ticks to fast-forward before capturing, via `__lions.step(n)`. Used
   *  as a RELATIVE advance unless `targetTick` is also set -- see that
   *  field's own comment for why a scenario with moving/animated content in
   *  frame wants the absolute form instead. */
  ticks: number;
  /** Absolute sim tick to align to before capturing, INSTEAD OF a relative
   *  `step(ticks)`. When set, the capture script reads
   *  `window.__lions.sim.tickCount` and steps exactly `targetTick - current`
   *  (clamped to >= 0) rather than blindly stepping `ticks` more.
   *
   *  EVERY SCENARIO SETS THIS. An earlier version of this comment said
   *  `QUIET_SCENARIO` and `OPEN_GROUND_SCENARIO` did not, and were
   *  "drift-insensitive by construction" -- that was true of the pair before
   *  the three-vs-three baseline gate, and the same commit that built the gate
   *  gave both of them absolute ticks. The doc is corrected rather than
   *  deleted because the reasoning it carries is still what this field is for.
   *
   *  Why it exists: the app's own rAF accumulator (`main.ts`'s `loop`) starts
   *  ticking in real time the instant `window.__lions` is assigned, and
   *  `capture()`'s documented settle (`document.fonts.ready` + a 1s wait,
   *  BEFORE `captureScript` runs) gives that accumulator up to ~1s of real
   *  wall-clock time to accrue ticks from, non-deterministically, before a
   *  relative `step(ticks)` even runs -- Playwright does not throttle a
   *  headless page's rAF the way a backgrounded real Chrome tab does
   *  (`.superpowers/d-combat-diff-report.md`'s own capture protocol needed
   *  that throttling trick specifically to hold `tickCount` at 0 through an
   *  equivalent boot sequence). Measured: `quiet`'s `ticks: 100` landed on
   *  tick 118, 119 and 122 across three runs, and `open-ground`'s `ticks: 20`
   *  on 40, 42 and 42 -- two ticks of drift worth 1842-5912 differing pixels
   *  on that scenario, several times the whole signal of the defect it exists
   *  to catch.
   *
   *  A scenario whose content moves is hit hardest -- a vehicle's idle turret
   *  sweep, its ambient dust/exhaust and a walk-cycle phase all read the
   *  absolute tick -- but "drift-insensitive by construction" was never a
   *  reason to leave a stored baseline reproducible by luck rather than for a
   *  reason: the moment content drifts into a static shot, the drift starts
   *  reading as a regression.
   *
   *  `capture()` now also freezes the frame loop before its settle
   *  (`FREEZE_FRAME_LOOP_STATEMENTS`), which removes most of the drift this
   *  field compensates for. It does NOT make the field redundant: the freeze
   *  lands after `window.__lions` exists and the loop may already have run,
   *  so the starting tick is small but not guaranteed zero, and `step` cannot
   *  go backwards. `targetTick` is what makes the number in the manifest a
   *  fact rather than an observation. */
  targetTick?: number;
  /** Commands queued at a pinned absolute tick. Two uses, and only the first
   *  was the original one. REAL COMBAT needs `mission` set, because a sandbox
   *  force never fights (see `mission`'s own comment) -- that is
   *  `COMBAT_SCENARIO`. But the same mechanism is also the only way to put a
   *  side-0 unit somewhere the sandbox does not spawn one, which is what
   *  `RELIEF_SCENARIO` needs: fog of war is computed from living side-0 units
   *  alone, so ground nobody is looking at photographs black.
   *
   *  `atTick`: aligned to FIRST (via the exact `step(atTick - tickCount)`
   *  mechanism `targetTick` uses), so every queued command lands at the
   *  identical absolute sim tick regardless of how much boot/deploy-click
   *  wall-clock drift either backend's own `page.goto` navigation happened
   *  to accrue before `window.__lions` existed -- the thing that made
   *  `.superpowers/d-combat-diff-report.md`'s equivalent protocol expensive
   *  (a backgrounded-tab click trick, four figures for `sim.queueCommand`'s
   *  `fx.from` equivalent, cross-tab atomicity traps). Queuing at a
   *  guaranteed-identical tick sidesteps essentially all of that: a `Command`
   *  (`@lions/sim`) has no timestamp of its own, only an order of arrival in
   *  `commandQueue`, so "queued at the same tick" is sufficient for the two
   *  backends' sims to diverge by nothing thereafter, given `step()` calls
   *  `runTick()` synchronously rather than through rAF (this file's own top
   *  comment). Verified empirically before this scenario was written: two
   *  independent Playwright pages (pixi, three), orders queued at tick 20,
   *  stepped to tick 600, reported IDENTICAL living-unit counts on both
   *  sides (9 friendly / 8 hostile, from 11 and 12) -- real combat, real
   *  kills, zero divergence.
   *
   *  `commands`: raw JS statements (not JSON), each expected to call
   *  `window.__lions.sim.queueCommand(...)` -- a raw statement rather than a
   *  `Command[]` this file constructs, because `Command` (`@lions/sim`) is
   *  Q16.16 fixed-point (invariant 2) and this file may not import `@lions/sim`
   *  (`packages/render`'s own layering rule extends to tools built against
   *  it) to reach the real `fx.from` -- the injected script hand-rolls the
   *  encoding (`Math.round(n * 65536)`) the same way
   *  `.superpowers/d-combat-diff-report.md`'s console commands did. */
  orders?: { atTick: number; commands: string[] };
  /** GH-2141: advance to `targetTick` with the FRAME clock running beside the sim clock (`frame-clock.ts`), for a scenario whose
   *  frame has combat, blast lights, smoke or a collapse in it. `step(n)` renders one frame at its end, so the effects of every
   *  tick since the last frame are all at age 0 in the photograph (six white blast discs, a collapse still standing). Needs
   *  `targetTick`. Report-only scenarios only: the helper's last frame time is latched from the real loop and differs process to
   *  process, which a gated pixel budget cannot absorb. Omitted, the scenario's `step(n)` line is byte for byte what it was. */
  frameClock?: boolean;
  /** Camera zoom to set after `goto()`, before stepping. `goto()` itself
   *  never touches zoom (only x/y), so omitting this leaves the camera at
   *  whatever zoom the app booted with (1, i.e. its default). */
  zoom?: number;
  /** RETIRED FIELD, deliberately absent. `groundTextureCheck` used to sit here:
   *  a same-renderer structural self-check that cropped this scenario's ground
   *  and failed if more than 95% of it was a single flat colour. It was the
   *  gate's only reference-free check, and `c38f770` put a photographic sand
   *  tile on every open-ground pixel, so the crop now reads 0.2330 with 6,721
   *  distinct colours against that <0.95 budget -- measured on both stored
   *  baselines, and it can never approach it again. It could not fire on the
   *  defect class it was built for, or on anything else. Replaced by
   *  `BaselineSpec.layerChecks` (`baseline.ts`), which asks whether a layer
   *  CONTRIBUTES pixels rather than what the pixels look like, and so cannot be
   *  blinded by a texture. Do not re-add a statistic about appearance here
   *  without a defect it catches that the toggles do not.
   */
}

/** The original scenario (`.superpowers/d-golden-diff-report.md`): a static,
 *  order-free sandbox scan. 100 ticks = 5 sim-seconds at the fixed 20 Hz tick
 *  (invariant 1) -- enough for units to have oriented/animated past their
 *  spawn pose and fog to have resolved around the camera's framing, on a map
 *  where the sandbox force has not been given a move order and so has not
 *  left its assembly point (see main.ts: sandbox mode sets no
 *  `player_start`/orders, only a mission does). No vehicle, no combat, no
 *  open ground at zoom -- see this file's own top comment for what that
 *  means for what this scenario can and cannot catch. */
export const QUIET_SCENARIO: Scenario = {
  id: 'quiet',
  description:
    'beit_sahwan_outskirts @ town_center, order-free sandbox -- the original, ' +
    'hand-measured baseline. No vehicle, no combat, no open ground at zoom.',
  sandboxMap: 'beit_sahwan_outskirts',
  cameraMarker: 'town_center',
  ticks: 100, // unused when targetTick is set; kept as documentation of the original relative advance
  // ABSOLUTE, added for the three-vs-three baseline gate. A relative
  // `step(100)` does not land on tick 100: `capture()` waits for fonts and
  // settles for a second first, and rAF has been advancing the sim the whole
  // time, so three consecutive runs measured tick 118, 119 and 122. Nothing in
  // THIS framing animates (the sandbox force spawns at the friendly anchor,
  // well outside the shot), so that drift cost nothing here -- diffing the
  // tick-118 capture against the tick-200 one gives 29 differing pixels, the
  // same as diffing two captures at the same tick. It is pinned anyway because
  // a stored baseline must be reproducible for a REASON, not by luck: the
  // moment content drifts into this shot the drift would start showing up as a
  // regression. 200 rather than 100 because `step(max(0, target - current))`
  // cannot go backwards, and 100 is already behind by capture time.
  targetTick: 200,
};

/** Added for Phase D item #20/#8 (`.superpowers/d-scatter-report.md`,
 *  `docs/superpowers/specs/2026-08-29-phase-d-todo.md`): open ground, at
 *  native in-game zoom, on an arid map -- the one framing the quiet scenario
 *  never exercises, which is exactly where three's stone-grain scatter
 *  quietly collapsed to a no-op on 4 of 5 shipped maps (fixed in `d9fd1c7`).
 *  Parameters match the scatter report's own manual walk exactly:
 *  `tutorial_ground`'s `field` marker sits in open ground with no
 *  knoll/ridge/road/cover nearby (confirmed against the map's own tile
 *  grid), `zoom: 3` is a real `renderer.camera.zoom` value -- a genuine
 *  camera state, not a screenshot crop -- close to but slightly past the
 *  in-game mouse-wheel zoom ceiling of 2.5 (`main.ts`'s wheel handler clamps
 *  `[0.35, 2.5]`; this harness sets the property directly, which the wheel
 *  handler never gates), chosen because it is what the scatter report proved
 *  actually shows the marks large enough to matter without cropping. 20
 *  ticks = 1 sim-second, enough for the terrain scatter (built once at map
 *  load, not animated) to be fully drawn and for units to have settled from
 *  their spawn pose, without walking them out of the tight open-ground
 *  framing the way the quiet scenario's fuller 100 ticks would risk on a
 *  smaller, more open map.
 *
 *  A real, measured limitation, found while sanity-checking this scenario
 *  against `671acdb` (the commit immediately before the scatter fix) and
 *  `d9fd1c7` (the fix itself) -- recorded here because it shaped both this
 *  scenario's retired `groundTextureCheck` and `golden-diff-gate.ts`'s
 *  `SCENARIO_BUDGETS` comment: the ordinary pixi-vs-three
 *  `diffPixelPct`/`meanAbsChannelDelta` pair, run against this exact
 *  scenario, does NOT discriminate the buggy commit from the fixed one
 *  (671acdb: 1.945% / 8.547; d9fd1c7: 1.937% / 8.733 -- indistinguishable
 *  from run-to-run noise, and not even consistently ordered the direction
 *  you'd expect). Root cause, confirmed by inspecting captured crops
 *  directly: Pixi's own open-ground rendering carries a per-tile colour
 *  jitter (`groundTone`'s checkerboard, visible by eye) plus soft,
 *  anti-aliased, larger-reading round blob marks, while three -- fixed or
 *  not -- draws flat-shaded, hard-edged diamonds (a deliberate Phase 0
 *  choice). That shape/softness gap is large, pervasive across nearly every
 *  open-ground pixel, and present in BOTH the buggy and fixed commit --
 *  `.superpowers/d-scatter-report.md` already named a version of this
 *  ("Pixi's blobs are larger-reading and softer-edged than Three's flat,
 *  hard-edged diamonds even now... architectural, not a further shading
 *  bug"). It swamps this specific bug's much smaller marginal contribution
 *  to a full-canvas pixi-vs-three percentage. A SAME-RENDERER, cross-commit
 *  comparison (three's own `671acdb` capture vs its own `d9fd1c7` capture,
 *  no Pixi involved) DOES discriminate clearly -- pixelmatch counts 485
 *  differing pixels here vs 14 for the same cross-commit comparison on
 *  `QUIET_SCENARIO` (34x), and `meanAbsChannelDelta` 0.401 vs 0.054 (7.4x) --
 *  and that sentence is the reason `three-baseline-gate.ts` exists.
 *
 *  WHAT THIS PARAGRAPH USED TO SAY, AND WHY IT WAS WRONG: "a CI gate only
 *  ever has ONE commit's captures to look at, not a before/after pair, so
 *  that technique cannot run automatically here." True only if you do not
 *  STORE a baseline, which is ordinary golden-image practice. Committing one
 *  turns "cross-commit" into "current commit against a picture somebody
 *  approved", and the discriminating power measured just above is what you
 *  get. The same defect, re-injected into today's HEAD and captured through
 *  the new gate, reads meanAbsChannelDelta 0.3519 on this scenario's own
 *  ground crop against a run-to-run noise floor of 0.0000 -- while
 *  pixelmatch counts ZERO differing pixels either way, because the whole
 *  ground moves by one palette step (19/255) and that is under pixelmatch's
 *  threshold. See `baseline.ts`.
 *
 *  THIS SCENARIO USED TO CARRY THE GATE'S ONLY REFERENCE-FREE CHECK, and it
 *  does not any more. `groundTextureCheck` asked how much of the crop below
 *  was literally one flat colour (budget <0.95; the scatter defect read
 *  0.9542, the fix 0.9408) -- a structural property of three's OWN output,
 *  which is what made it the one check that could vote in an environment
 *  nobody had blessed a baseline for. Then `c38f770` put a photographic sand
 *  tile on every open-ground pixel and the crop went to 0.2330 with 6,721
 *  distinct colours, a margin it can never close again. It could no longer
 *  fire on the defect it was built for, or on anything, and it was deleted
 *  rather than left passing. What votes here now is the visible-toggle A/B in
 *  `baseline.ts`'s `layerChecks` -- hide `scatter`, repaint, photograph, and
 *  require the frames to differ -- which asks whether the marks CONTRIBUTE
 *  pixels rather than what the crop looks like, so no texture underneath can
 *  blind it. On this crop that reads 4610 px / 1.6858. */
export const OPEN_GROUND_SCENARIO: Scenario = {
  id: 'open-ground',
  description:
    'tutorial_ground @ field, zoom 3 -- open arid ground at native in-game zoom, ' +
    'the framing that caught the stone-grain scatter defect (d9fd1c7).',
  sandboxMap: 'tutorial_ground',
  cameraMarker: 'field',
  ticks: 20, // unused when targetTick is set; kept as documentation of the original relative advance
  // ABSOLUTE, added for the three-vs-three baseline gate, and here it MATTERS
  // rather than merely being tidy: `tutorial_ground`'s sandbox infantry stand
  // in the top-left of this framing, and a relative `step(20)` landed on tick
  // 40, 42 and 42 across three runs. Those two ticks of drift alone put
  // 1842-5912 differing pixels between two captures of the same commit --
  // several times the whole signal of the scatter defect this scenario exists
  // to catch. Pinning the tick takes that to 879-1762 (what remains is the
  // rigged idle clip, which advances on wall-clock time and no tick can pin),
  // and `BASELINES`' region takes the gated part of it to zero. 60 rather than
  // 20 for the same reason `quiet` uses 200: the sim is already past 20 by the
  // time the capture script runs.
  targetTick: 60,
  zoom: 3,
};


/** Promoted from `.superpowers/d-ground-clip-report.md` and
 *  `.superpowers/d-anchor-fix-report.md`'s own ad-hoc "vehicle-dense"
 *  scenario -- proven useful twice by hand, never committed. Same map,
 *  same tile, same aligned tick (140) as both reports; the crop and exact
 *  percentage will differ from either report's own numbers, because both
 *  measured a hand-picked sub-crop around the vehicle and this harness's
 *  `capture()` always screenshots the FULL canvas rect (`capture-protocol.ts`
 *  step 3d) for consistency with `QUIET_SCENARIO`/`OPEN_GROUND_SCENARIO` --
 *  re-measured fresh against the real committed harness rather than reusing
 *  either report's crop-scoped figure.
 *
 *  `beit_sahwan_outskirts`'s sandbox force (`SANDBOX_KDF`, `main.ts`) places
 *  two `mbt_lavi`, an `ifv_namer`, an `apc_eitan`, a `jeep_shoded` and more
 *  around the friendly anchor -- no named marker sits on any of their tiles,
 *  hence `cameraTile` rather than `cameraMarker`. `targetTick: 140` (not a
 *  relative `ticks`) for the reason that field's own comment gives: vehicles
 *  have idle turret sweep and ambient dust/exhaust, both tick-phase-sensitive,
 *  so this scenario is NOT drift-insensitive the way the other two are. */
export const VEHICLE_SCENARIO: Scenario = {
  id: 'vehicle',
  description:
    "beit_sahwan_outskirts sandbox force's own mbt_lavi tile, tick 140 (aligned, not relative) -- " +
    'several vehicles at native zoom, the framing neither other scenario puts in front of the diff.',
  sandboxMap: 'beit_sahwan_outskirts',
  cameraTile: [4.5, 20.5],
  ticks: 140, // unused when targetTick is set; kept as documentation of the intended advance
  targetTick: 140,
};

/** `VEHICLE_SCENARIO`'s own map, camera and tick, with `&kit` (GH-238, plan 3
 *  K8): the same mesh vehicles, each carrying the sandbox ladder's kit
 *  (`SANDBOX_KIT_LEVELS`, applied by `bootTiers` before the one
 *  `upgradePrepass`) merged into its host geometry at load
 *  (`three/units/vehicle-kit.ts`). Deliberately not a new framing, for the
 *  reason `DUSK_SCENARIO` gives: the useful comparison is the SAME shot with
 *  one thing added, and `vehicle` itself stays the kit-free reference, so a
 *  regression that only shows with kit on reads here and nowhere else.
 *
 *  WHY IT EXISTS. Before it, no gated frame carried a single kit part: the
 *  sandbox force boots with an empty brigade account, so `vehicle` draws
 *  every hull at L0 and deleting every `kit_*` node from the eight GLBs
 *  would leave the gate green. Its `kit` layer check (`BASELINES.kitted`)
 *  asks whether the merged kit contributes pixels -- reference-free, so it
 *  votes even before this scenario has a baseline.
 *
 *  GATED FROM BIRTH, with no baseline committed in the same change: the
 *  first `kitted` entry in an existing environment's manifest comes from the
 *  post-merge bless, so until then CI's `visual` job is red (exit 1, a
 *  missing entry in an EXISTING manifest) -- the `aftermath` precedent, and
 *  intended. Do not bless it from the branch. */
export const KITTED_SCENARIO: Scenario = {
  id: 'kitted',
  description:
    "vehicle's own map/camera/tick (beit_sahwan_outskirts sandbox force's mbt_lavi tile, tick 140) " +
    "with &kit -- the same mesh vehicles carrying the sandbox ladder's kit, the only gated frame " +
    'with any kit part in it (GH-238 K8).',
  sandboxMap: VEHICLE_SCENARIO.sandboxMap,
  sandboxFlags: ['kit'],
  cameraTile: VEHICLE_SCENARIO.cameraTile,
  ticks: VEHICLE_SCENARIO.ticks,
  targetTick: VEHICLE_SCENARIO.targetTick,
};

/** `vehicle`'s own map and tick, pulled out to zoom 0.5 and panned east of the force so the frame
 *  carries what `vehicle` does not: the fog-of-war shroud, the dust haze and the off-map fade, with
 *  the force's mesh vehicles (metal and painted hulls) standing in them. Look uplift L1 (GH-943).
 *
 *  WHY IT EXISTS. The fog pass and the haze read the LIT frame, so an environment term that is
 *  counted twice (once in the material, once in the lights the haze radiance is derived from) shows
 *  up where the lit frame meets them, not on the open ground `vehicle` frames. `tools/src/perf/
 *  env-doublecount.ts` doubles every environment intensity on this frame and reads how far it
 *  moves: that number, against this scenario's ceilings, is the falsifier. The `environment`,
 *  `fog` and `haze` layer checks say the frame really holds all three.
 *
 *  GATED FROM BIRTH, with no baseline committed in the same change: the first `fogged` entry in an
 *  existing environment's manifest comes from the post-merge bless, so until then CI's `visual`
 *  job is red (exit 1) -- the `aftermath` and `kitted` precedent, and intended. */
export const FOGGED_SCENARIO: Scenario = {
  id: 'fogged',
  description:
    "vehicle's own map and tick (beit_sahwan_outskirts sandbox force, tick 140) at zoom 0.5, panned " +
    'east of the force: shroud, haze and the off-map fade with mesh vehicles in them (L1, GH-943).',
  sandboxMap: VEHICLE_SCENARIO.sandboxMap,
  cameraTile: [12.5, 22.5],
  zoom: 0.5,
  ticks: VEHICLE_SCENARIO.ticks,
  targetTick: VEHICLE_SCENARIO.targetTick,
};

/** GH-2053 (Visual A5): the never-seen FOG FLOOR's witness, as the lead ruled it on 6 Dec 2026: Tel Marum free play at tick 30, play zoom. At that tick most
 *  of the map is unscouted, and the fog pass took never-seen ground to about a fifth of its displayed luma (25/18/8 sRGB, against a documented 58/48/31),
 *  which read as a cloud shadow. The camera is the boot camera, tile (24, 24) at zoom 1: the framing a player first sees. Own scenario because no
 *  existing one holds a large never-seen share at play zoom (`fogged` is beit_sahwan_outskirts at zoom 0.5, tick 140).
 *
 *  GATED FROM BIRTH, no baseline in the change that adds it: the first entry in an existing environment's manifest comes from the post-merge bless, so
 *  CI's `visual` job is red until then (the `fogged` precedent, and intended). Do not bless it from the branch. What votes meanwhile is the repaint control and `fogFloor`
 *  (the never-seen floor check). It has no layer checks. */
export const FOG_FLOOR_SCENARIO: Scenario = {
  id: 'fog-floor',
  description:
    'tel_marum free play at tick 30, boot camera (24, 24) at zoom 1: most of the map never seen, the witness of the never-seen fog floor (GH-2053).',
  sandboxMap: 'tel_marum',
  cameraTile: [24, 24],
  zoom: 1,
  ticks: 30, // unused when targetTick is set; kept as documentation of the intended advance
  targetTick: 30,
};

/** `vehicle`'s own map, camera and tick under the dusk preset: the same mesh vehicles, lit by the dusk sun and DRAWN THROUGH
 *  THE DUSK COLOUR GRADE (look uplift L2, GH-943; on by default, so no flag is needed). Deliberately not a new framing, for
 *  the reason `DUSK_SCENARIO` gives: the useful comparison is the SAME shot under one more thing.
 *
 *  WHY IT EXISTS. `dusk` and `combat` are captured REPORT-ONLY, so a dusk look is covered by no baseline at all (spec
 *  section 8). Without a gated frame that carries the grade, deleting the lookup from `OutputPass` would leave the gate
 *  green. Its `grade` layer check asks whether the lookup contributes pixels (reference-free, so it votes before this
 *  scenario has a baseline), and its ceilings hold the graded frame still against a stored picture.
 *
 *  GATED FROM BIRTH, with no baseline committed in the same change: the first `graded` entry in an existing environment's
 *  manifest comes from the post-merge bless, so until then CI's `visual` job is red (exit 1) -- the `fogged` precedent,
 *  and intended. Do not bless it from the branch. */
export const GRADED_SCENARIO: Scenario = {
  id: 'graded',
  description:
    "vehicle's own map, camera and tick (beit_sahwan_outskirts sandbox force's mbt_lavi tile, tick 140) under " +
    'the dusk preset, drawn through the dusk colour grade -- the only gated frame carrying a grade (L2, GH-943).',
  sandboxMap: VEHICLE_SCENARIO.sandboxMap,
  sandboxFlags: ['tod=dusk'],
  cameraTile: VEHICLE_SCENARIO.cameraTile,
  ticks: VEHICLE_SCENARIO.ticks,
  targetTick: VEHICLE_SCENARIO.targetTick,
};

/** Real combat: `beit_sahwan_3_clearance`'s own opening roster, ordered to
 *  fight. Closes the gap named in `docs/superpowers/specs/2026-08-29-phase-d-todo.md`
 *  #8 -- `.superpowers/d-combat-diff-report.md` measured 2.133%-3.395% on
 *  this exact mission by hand and found a real, since-fixed defect
 *  (`d-anchor-fix-report.md`'s 60-90px sprite offset) that no committed gate
 *  could have caught, because none exercised combat at all.
 *
 *  Verified deterministic (see `orders`' own comment) at tick 20 (order) /
 *  600 (capture): two independent Playwright pages reported IDENTICAL
 *  living-unit counts on both sides. `attackMove` for the opening armour/
 *  infantry/AT push (ids 0-7 -- `mbt_lavi` x1, `ifv_namer` x2, `apc_eitan`,
 *  `inf_squad` x3, `at_team`) toward world tile (20, 20), which by tick 600
 *  has closed with the mission's own nearest militia/RPG/ATGM group and
 *  taken losses on both sides (9 of 11 friendly, 8 of 12 hostile survive) --
 *  real fire, real kills, not merely movement. `cameraTile` is the mission's
 *  own surviving cluster's centroid at that tick (queried live, not guessed),
 *  so the capture frames the fight rather than empty ground nearby. */
export const COMBAT_SCENARIO: Scenario = {
  id: 'combat',
  description:
    'beit_sahwan_3_clearance, tick 600 -- an attackMove queued at tick 20 for the opening armour/' +
    'infantry push, closed with the enemy by capture time. Real combat: fire, kills, wrecks.',
  mission: 'beit_sahwan_3_clearance',
  cameraTile: [21, 21],
  ticks: 600, // unused when targetTick is set; kept as documentation of the intended advance
  targetTick: 600,
  // GH-2141: the advance runs frame by frame (`frame-clock.ts`). `step(580)` renders ONE frame, so the flash lights of the whole
  // fight were at age 0 in the photograph. Report-only (see the `Scenario.frameClock` note), so no baseline or threshold moves.
  frameClock: true,
  zoom: 1.5,
  orders: {
    atTick: 20,
    commands: [
      "window.__lions.sim.queueCommand({ kind: 'attackMove', ids: [0,1,2,3,4,5,6,7], " +
        'x: Math.round(20 * 65536), y: Math.round(20 * 65536) });',
    ],
  },
};

/** MAP COVERAGE, and it was a real blind spot rather than a nice-to-have.
 *  The four scenarios above sample two of the five shipped maps --
 *  `beit_sahwan_outskirts` twice and `tutorial_ground` once -- and both of
 *  them are FLAT and boulder-free. Deleting every boulder decor object
 *  (`decor-place.ts`, `if (boulder) return 'boulder'` -> `return null`), which
 *  erases the whole T1-C boulder field and the exact feature `ad7ac3d` fixed,
 *  left the gate exiting 0 with every gated scenario passing.
 *
 *  `tel_marum` is the only shipped map with relief and the only one with `b`
 *  tiles, so one scenario on it closes both gaps at once. This framing puts
 *  the boulder corridor (x 10-11, y 12-17) and its scree apron (x 9-12, y 18)
 *  in the middle of the shot, with the extruded `^` rock-ridge walls either
 *  side of it and the elevation band they stand on.
 *
 *  WHY THIS SCENARIO NEEDS AN `orders` ENTRY AND THE OTHER SANDBOX ONES DO
 *  NOT -- the trap that cost the first three attempts at this framing. Fog of
 *  war is computed from LIVING SIDE-0 UNITS ONLY (`three/fog.ts`'s
 *  `computeFog`: "only living side-0 units reveal"), and the sandbox force
 *  spawns from this map's own anchors at [24,44], thirty tiles south of the
 *  corridor. A camera pointed here with nobody watching photographs a black
 *  rectangle: only the ridge TOPS and the boulders themselves poke above the
 *  fog quad, because that quad is drawn at each tile's own ground height and
 *  an extruded ridge stands two levels over it. That picture would technically
 *  still move when the boulders were deleted, and it would be a terrible
 *  baseline -- 90% of it is unexplored black, so nothing else on the map could
 *  ever regress into view.
 *
 *  So one unit is sent to look. `recon_drone` is id 11 -- `SANDBOX_KDF`
 *  (`app/src/sandbox-force.ts`) spawns side 0 in array order from index 0, and
 *  the drone is the twelfth entry -- and it is the right one three times over:
 *  `domain: air`, so the boulder field is not a wall to it and its route is
 *  not the pathing question this map exists to pose; `sight_tiles: 16`, which
 *  covers the whole corridor from one hover point; and it is one small mesh
 *  rather than a squad, so the region below has little to dodge. It is ordered
 *  at tick 20 to [10,18], the corridor mouth, and arrives well before the
 *  capture: 2.2 tiles/s over ~30 tiles is ~14 s, against `targetTick: 500`'s
 *  25 s. The extra ten seconds are deliberate slack -- the drone is stationary
 *  and the fog settled by then, so a small change in pathing speed moves
 *  nothing in the picture.
 *
 *  A capture where the drone died on the way is not a subtle failure and does
 *  not need its own check: the frame goes back to black and every metric
 *  saturates at once.
 *
 *  `zoom: 2` is inside the in-game mouse-wheel clamp of [0.35, 2.5]
 *  (`main.ts`'s wheel handler), unlike `open-ground`'s deliberate 3: this is
 *  meant to be ground a player actually looks at, and at zoom 1 a single
 *  boulder is small enough that losing the entire field moves less of the
 *  frame than it should. */
export const RELIEF_SCENARIO: Scenario = {
  id: 'relief',
  description:
    'tel_marum boulder corridor @ tile (10,15), zoom 2, tick 500 -- the T1-C boulder field and ' +
    'the extruded rock-ridge relief either side of it, revealed by the sandbox recon drone. The ' +
    'only shipped map with elevation and the only one with `b` tiles.',
  sandboxMap: 'tel_marum',
  // No named marker sits where this wants to look: `saddle_narrow` is [10,14],
  // which frames the corridor but pushes the scree apron off the bottom of the
  // shot. Same reason `vehicle` uses `cameraTile`.
  cameraTile: [10, 15],
  ticks: 20, // unused when targetTick is set; kept as documentation of the original relative advance
  targetTick: 500,
  zoom: 2,
  orders: {
    atTick: 20,
    commands: [
      // id 11 is `recon_drone` in `SANDBOX_KDF` -- see this scenario's own
      // comment for why the fog makes this order mandatory rather than
      // decorative.
      "window.__lions.sim.queueCommand({ kind: 'move', ids: [11], x: Math.round(10 * 65536), y: Math.round(18 * 65536) });",
    ],
  },
};

/**
 * GH-3054: the four `qarn_hadid` scenes (`aftermath`, `rubble`, `ragdoll`, `soft-smoke`) are drawn with no fog of war. The fog follows
 * the ground now, and from where the sandbox force stands half of each frame went dark, the rocks the `environment` check reads
 * among it. These scenes are about marks, debris, bodies and smoke, never about sight, so they take the spectator's view
 * (`ThreeRenderer.setViewer`) and the whole frame is lit. The fog keeps its own scenes (`fogged`, `fog-floor`, `relief`). A drone
 * flown to a lookout was tried first and left a dark strip behind a rise.
 *
 * That view also draws the enemy, and one truck (id 22) stands at (34, 23), inside three of the frames, where the fog hid it. So it
 * drives off, to (30, 14): parked by tick 243, and no other unit's place, health, facing or target differs for it.
 *
 * GH-3507: and nobody fires. One militia cell (id 17) comes into the sandbox force's sight at tick 137, and the force used to shoot it
 * dead by tick 200. These scenes run from tick 20 to tick 300 and then draw ONE frame, so every muzzle flash of a fight that was over
 * was still at age 0 in the picture (the GH-2141 defect): pooled lights just past the left edge, whose bloom washed `aftermath` and
 * `rubble` orange, and a picture that moved whenever a weapon's speed did. The cell walks off north instead, to (18, 20), and nobody
 * fires by tick 300, at the missile speeds of GH-3507 or at the ones before it (`qarn-scenes-lit.test.ts`).
 */
export const QARN_CLEAR = {
  atTick: 20,
  commands: [
    "window.__lions.renderer.setViewer('all');",
    "window.__lions.sim.queueCommand({ kind: 'move', ids: [22], x: Math.round(30.5 * 65536), y: Math.round(14.5 * 65536) });",
    "window.__lions.sim.queueCommand({ kind: 'move', ids: [17], x: Math.round(18.5 * 65536), y: Math.round(20.5 * 65536) });",
  ],
};

/** The decal showcase (D4, ground plan Task 15/16/17): `qarn_hadid` under
 *  `&decals`, framed on the showcase's own three sites -- road, relief and
 *  flat -- so the gate has a witness that the ground can remember a battle.
 *
 *  WHY THIS MAP. `qarn_hadid` is "the terrain map" (CLAUDE.md): the only one
 *  carrying every terrain symbol legal on arid (all ten; `~` is wetland-only),
 *  elevation range 0-7 (every other map tops out at 4), and a rock wall with
 *  two ways through. That gives the showcase's own site picker
 *  (`showcaseSites`, `decal-showcase.ts`) a real `relief` candidate -- a tile
 *  whose drawn-surface normal tips far enough from vertical -- which
 *  `tel_marum`'s corridor floor (flat but for the boulders themselves) does
 *  not reliably offer near ITS friendly anchor, and a real `road` candidate
 *  from the diagonal `r` tiles this map authors. The
 *  same reason `RELIEF_SCENARIO` exists for map coverage applies again here:
 *  a decal regression that only shows on sloped ground would be invisible on
 *  every flat-map scenario.
 *
 *  WHY `&decals`. `main.ts` hands `RendererOptions.decalShowcase` the
 *  sandbox's friendly anchor (`kdf_start` at (24,39) here, matched by
 *  `FRIENDLY_HINTS`' `/^kdf[_-]/`), and the renderer anchors the showcase
 *  CLEAR of it (`showcaseAnchor`, `decal-showcase.ts`) -- the camera below is
 *  computed the SAME way, not from a copy that could drift. Without the flag
 *  there is nothing to photograph: `stampDecalShowcase` (`ThreeRenderer.ts`)
 *  is a no-op when `opts.decalShowcase` is undefined.
 *
 *  THE CAMERA is the three sites' own centroid, `((x+0.5) averaged, (y+0.5)
 *  averaged)` rounded to the nearest half-tile -- `aftermath.test.ts` recomputes
 *  this from `showcaseAnchor` + `showcaseSites` rather than asserting a
 *  literal, so a site-picker change that moves the sites re-fails this
 *  scenario's OWN test rather than silently leaving the camera pointed at
 *  empty ground. Measured on the shipped map: anchor (34,35), road (30,28),
 *  relief (34,31), flat (38,36) -> centroid (34.50, 32.17) -> (34.5, 32).
 *
 *  WHY THE SHOWCASE MOVED OFF THE FORCE (fix wave I-2). It used to be anchored
 *  ON the friendly anchor, its sites 4-9 tiles out, inside the column of
 *  fourteen idle mesh units the sandbox spawns there -- and the drone this
 *  scenario flew over them started a fight with the nearest hostiles, so a
 *  fireball and a missile streak sat over the marks too. Every one of those
 *  animates on the frame clock, and `step()` advances that clock by a frame
 *  time latched from the real loop, which differs process to process
 *  (`smokeClockMs` read 20715-20933 at the same tick over three runs). Two
 *  captures of the same commit differed by 519-656 px / 0.040-0.047 against
 *  this scenario's 40 px / 0.004 budget. Now every site stands at least
 *  `SHOWCASE_CLEAR_TILES` (10) from the force.
 *
 *  WHY `zoom: 2.2`. At zoom 1 the frame spans about 31 x 31
 *  tiles, which on a 48-tile map takes in both forces wherever the camera
 *  sits; at 2.0 the column's west edge (the `inf_squad` at (26.5,34.5)) still
 *  reaches the frame's left edge (390-500 px of noise over three runs); at
 *  2.2 no unit of either side is in frame and three fresh-process captures
 *  were bit-identical, raw. 2.2 is inside the wheel clamp `[0.35, 2.5]` and
 *  still frames all three sites and the diagonal road the `road` site sits
 *  on. The recon drone is NOT flown here any more: flying it over the marks
 *  would put an animating unit back in the frame this move exists to empty.
 *  The orders lift the fog instead (`QARN_CLEAR`).
 *
 *  `targetTick: 300` -- 15 sim-seconds. Every stamp in the showcase is dated
 *  `simMs: 0` (R-14, D4), so its fade depends only on the tick a capture
 *  pins. */
export const AFTERMATH_SCENARIO: Scenario = {
  id: 'aftermath',
  description:
    'qarn_hadid @ the decal showcase centroid, zoom 2.2, tick 300 -- the fixed crater/scorch/oil/' +
    'rubble/tread/tyre showcase on its road, relief and flat sites, anchored clear of the sandbox ' +
    'force: a few of its parked units show at the left edge, and no live effect is in frame. The only shipped map with a relief showcase site.',
  sandboxMap: 'qarn_hadid',
  sandboxFlags: ['decals'],
  cameraTile: [34.5, 32],
  ticks: 20, // unused when targetTick is set; kept as documentation of the original relative advance
  targetTick: 300,
  zoom: 2.2,
  orders: QARN_CLEAR,
};

/** GH-1197 P5: the settled-rubble showcase -- the `aftermath` pattern for collapse debris. `qarn_hadid` under
 *  `&rubble` (and NOT `&decals`, so `aftermath` does not move): `RendererOptions.rubbleShowcase` stamps two finished
 *  collapses on the decal showcase's own anchor, clear of the sandbox force -- a 3x3 `limestone.3` house on the flat
 *  site and a 2x2 `dust.1` shed on the road site -- each its rubble decal and its chunks AT REST, dated sim time 0.
 *
 *  THE CAMERA is the two sites' centroid, rounded to the half tile (`rubble.test.ts` recomputes it from the
 *  renderer's own site picker, so a picker change re-fails this scenario's own test). Zoom 2.2 and no orders for
 *  `aftermath`'s reasons: no live effect in frame, and only parked units at its left edge. `targetTick: 300` is 15 sim-seconds, far inside the 90 s
 *  the rubble stands before it fades into its decal, so the frame is the settled state, identically every run.
 *
 *  No baseline exists for it in any environment: the first comes from CI and the post-merge bless, after the lead
 *  has looked at it. CI's `visual` job is red until then (the `fogged` and `aftermath` precedent). */
export const RUBBLE_SCENARIO: Scenario = {
  id: 'rubble',
  description:
    'qarn_hadid @ the rubble showcase centroid, zoom 2.2, tick 300 -- two settled collapses (a 3x3 house, a 2x2 ' +
    'shed): rubble decals and their chunks at rest, dated sim time 0, clear of the sandbox force (GH-1197 P5).',
  sandboxMap: 'qarn_hadid',
  sandboxFlags: ['rubble'],
  // The house on the flat site (38,36) is centred at (38.5, 36.5), the shed on the road site (30,28) at (31, 29).
  cameraTile: [35, 33],
  ticks: 20, // unused when targetTick is set
  targetTick: 300,
  zoom: 2.2,
  orders: QARN_CLEAR,
};

/** GH-1223 slice 1: the ragdoll showcase -- the `aftermath` pattern for presentation-only physics. `qarn_hadid` under
 *  `&ragdoll` (and NOT `&decals`, so `aftermath` does not move): `RendererOptions.ragdollShowcase` stands two
 *  `inf_squad` teams on the decal showcase's flat site, clear of the sandbox force, renderer-only (no sim entity, no
 *  sim kill). One dies at sim time 0 and has long frozen by the capture; the other dies at tick 292 and is 0.2 s into
 *  its ragdoll at tick 300 -- MID-FLIGHT, which is the point: physics on the frame clock would put those bodies
 *  somewhere different in every process (the `aftermath` measurement, 519-656 px), physics on the sim clock puts
 *  them in the same place every time.
 *
 *  THE CAMERA is the site's tile centre (`ragdoll.test.ts` recomputes it from the renderer's own site picker). Zoom
 *  2.2 and no orders for `aftermath`'s reasons. No baseline exists in any environment: the first comes from CI and
 *  the post-merge bless, after the lead has looked at it. CI's `visual` job is red until then (the `fogged` and
 *  `aftermath` precedent). */
export const RAGDOLL_SCENARIO: Scenario = {
  id: 'ragdoll',
  description:
    'qarn_hadid @ the ragdoll showcase (the decal showcase flat site), zoom 2.2, tick 300 -- two renderer-only ' +
    'inf_squad teams: one ragdoll frozen at rest (died at 0 s), one 0.2 s into its fall (died at 14.6 s) (GH-1223).',
  sandboxMap: 'qarn_hadid',
  sandboxFlags: ['ragdoll'],
  cameraTile: [38.5, 36.5],
  ticks: 20, // unused when targetTick is set
  targetTick: 300,
  zoom: 2.2,
  orders: QARN_CLEAR,
};

/** GH-1400: the soft-particle G-visual witness, the frame where a billow meets the ground (the soft-particles design, gate
 *  G-visual). No other gated frame has one in its WORLD view: a one-run probe (`soft-depth` zero checks on every gated
 *  scenario, ci.yml run 44300457135) read 0 px on six, 0-2 px perceptual on the vehicle family, and 251 / 167 px on
 *  `aftermath` / `relief`, every one of those pixels in the MINIMAP, not the world.
 *
 *  `aftermath`'s own map, camera, zoom and tick (no live effect in frame, 0 px over 22 fresh-process captures), and
 *  NOT `&decals`, so `aftermath` does not move. At the capture tick, six `grenade` landings go down on a 3 x 2 lattice
 *  round the camera through `spawnShellLandingAt` (the body every landing runs), then 45 frames at a FIXED 16 ms age them
 *  720 ms of FX time, past the fireball, the blast light, the shake and the hit-stop, with the smoke billows still standing
 *  on the ground. The flipbook draws from a SEEDED stream, and no frame-clock time from the real loop is spent on it
 *  (the frame loop is frozen before boot): the one exception is `step(0)`'s own repaint at the latched frame time.
 *
 *  GH-3507: a SEVENTH grenade lands `SOFT_SMOKE_HOT_FRAMES` frames before the picture (about 49 ms with `step(0)`'s frame): the one
 *  bright thing this gate places itself, and what the positive `bloom` check asks about. It has to be that young: a landing's fire is
 *  hot for 16% of its 700 ms, 112 ms, and at 12 frames it read 0 px. It stands at `SOFT_SMOKE_HOT_TILE`, further from the six than its
 *  light reaches (3 tiles), and `soft-depth` read 1004 px without it and 994 with it. Its dust draws from `Math.random`, so that is a
 *  fixed sequence for those frames and put back after (`BLAST_LIGHT_SCENARIO`'s rule): capture only.
 *
 *  The smoke's shapes come from one seeded stream (`FlipbookFx`), and the sandbox's fight used to draw from it first, so a change to
 *  the fight changed the six smoke fields too. `SOFT_SMOKE_SEED` restarts it before the landings: the scene owns its smoke now.
 *
 *  REFUSES (throws, a gated capture failure) when no billow is live or no soft-particle snapshot exists: a witness of the
 *  fade with nothing to fade, or with soft particles off, must not read as a pass.
 *
 *  No baseline exists in any environment: the first comes from CI and the post-merge bless, after the lead has looked at it.
 *  CI's `visual` job is red until then (the `fogged`, `aftermath`, `rubble` and `ragdoll` precedent). Do not bless from the
 *  branch. */
export const SOFT_SMOKE_HOT_TILE: readonly [number, number] = [34, 38];
export const SOFT_SMOKE_HOT_FRAMES = 2;
export const SOFT_SMOKE_SEED = 3507;
export const SOFT_SMOKE_SCENARIO: Scenario = {
  id: 'soft-smoke',
  description:
    "aftermath's own map, camera, zoom and tick (qarn_hadid @ (34.5,32), zoom 2.2, tick 300), plus six grenade landings " +
    'aged 720 ms at a fixed 16 ms frame: smoke billows standing on the ground, the soft-particle fade\'s witness (GH-1400); ' +
    'and a seventh, clear of them and just landed, whose fireball is the bloom\'s witness (GH-3507).',
  sandboxMap: 'qarn_hadid',
  cameraTile: [34.5, 32],
  ticks: 20, // unused when targetTick is set
  targetTick: 300,
  zoom: 2.2,
  orders: {
    atTick: QARN_CLEAR.atTick,
    commands: [
      ...QARN_CLEAR.commands,
      // The landings belong to the capture tick.
      'window.__lions.step(300 - window.__lions.sim.tickCount);',
      '{ const r = window.__lions.renderer; ' +
        // GH-1873: six landings, not PR 1566's twelve. Twelve smoke fields cost CI's SwiftShader about 150 s of GPU time a capture.
        // GH-1918 follow-up: `grenade` landings, not `rocket`. A rocket lands as `heavy_artillery`, which now throws ejecta jets
        // and thins its round smoke (`jetsBody`), so at 720 ms the frame is jets in the air and the soft fade had almost nothing
        // on the ground to fade (soft-depth 2,065 px / 0.0615 on Metal against 7,849 / 0.1955 with that class's jets removed).
        // A grenade's class throws no jets, so its landing still stands the shell recipe's smoke fields on the ground (7,951 /
        // 0.1915): the same witness, at the same cost. `soft-smoke.test.ts` refuses a class with jets here.
        `r.flipbook?.reseed(${SOFT_SMOKE_SEED}); ` +
        "for (let i = 0; i < 6; i++) r.spawnShellLandingAt('grenade', 32 + (i % 3) * 2.5, 30.75 + Math.floor(i / 3) * 2.5); " +
        `for (let i = 0; i < ${45 - SOFT_SMOKE_HOT_FRAMES}; i++) r.frame(1, 16); ` +
        'const rnd = Math.random; let k = ' + String(SOFT_SMOKE_SEED) + '; Math.random = () => (k = (k * 16807) % 2147483647) / 2147483647; ' +
        `try { r.spawnShellLandingAt('grenade', ${SOFT_SMOKE_HOT_TILE[0]}, ${SOFT_SMOKE_HOT_TILE[1]}); ` +
        `for (let i = 0; i < ${SOFT_SMOKE_HOT_FRAMES}; i++) r.frame(1, 16); } finally { Math.random = rnd; } ` +
        // GH-1873: wait for the GPU HERE, with a 1x1 readback. `frame()` only queues the work; until PR 1746's HUD settle happened to
        // read pixels back, nothing waited for it, and `page.screenshot` was the first call to need a finished frame: it hit its 30 s
        // limit behind the queue (three CI runs, 18-22 Nov). The node arm has no `glRenderer`; its settle awaits `whenGpuIdle`.
        "const gr = r.glRenderer; if (gr) { const gl = gr.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); } " +
        "if (!(r.flipbook && r.flipbook.liveCount > 0)) throw new Error('soft-smoke: no flipbook billow is live'); " +
        "if (!r.softDepth) throw new Error('soft-smoke: no soft-particle snapshot (soft particles are off at this preset)'); }",
    ],
  },
};

/** `QUIET_SCENARIO`'s own map/camera/tick, replayed under the dusk preset
 *  (ground plan 2, Task 11, spec §3.6). Deliberately not a new framing: the
 *  whole point of this scenario is to let a human compare the SAME shot
 *  under a different light, and re-deriving a fresh map/marker/tick pair
 *  would make that comparison worse, not better. `tod=dusk` is a value flag
 *  (`sandbox-help.ts`'s `KNOWN_PARAMS`, added by Task 10), so it is appended
 *  through `sandboxFlags` exactly like `AFTERMATH_SCENARIO`'s `&decals` --
 *  see `sceneParam`'s own comment for why that append is bare-token by
 *  default and what `'tod=dusk'` needs from it.
 *
 *  REPORT-ONLY BY DESIGN (spec §3.6), not merely unbudgeted yet. A dusk
 *  preset is one lit frame with no cross-commit reference to judge it
 *  against other than a human's own eye -- there is no defect class a
 *  pixel-count floor could separate from "the light moved because someone
 *  meant it to move". The preset itself IS pinned, by unit tests
 *  (`time-of-day.test.ts` and friends), so what this scenario is for is
 *  showing the lead the result, not gating it. See `BASELINES.dusk`. */
export const DUSK_SCENARIO: Scenario = {
  id: 'dusk',
  description:
    "quiet's own map/camera/tick (beit_sahwan_outskirts @ town_center, tick 200) under the dusk " +
    'time-of-day preset -- report-only, judged by the lead\'s eye, not a threshold (spec §3.6).',
  sandboxMap: QUIET_SCENARIO.sandboxMap,
  sandboxFlags: ['tod=dusk'],
  cameraMarker: QUIET_SCENARIO.cameraMarker,
  ticks: QUIET_SCENARIO.ticks,
  targetTick: QUIET_SCENARIO.targetTick,
};

/** GH-2656 (part of GH-161): the valley backdrop, which no scenario looked at. `wadi_halam_4` is the one Wadi Halam map whose JSON
 *  carries a `backdrop` block (`wadi_halam_basin` has none, and `ein_qasab_3` and `jebel_matar` are wetland maps); its `valley` is
 *  `ns`, so the walls stand beyond the west and east edges, and the west wall carries 22 of the 46 pieces, its terrace run included.
 *  `civ_refuge` (3,24) sits three tiles in from that edge, beside the sandbox force's own anchor (`kdf_crossing`, 9,21), so the rim
 *  there is seen ground, not the never-seen floor. At zoom 1 (above `LOD1_BELOW_ZOOM`, so the full kit) the frame holds the feet of
 *  nine west-wall pieces and 38 of the rim's 48 rows (`baseline.test.ts` projects them from the map). Tick 100, frozen, like the
 *  rest. REPORT-ONLY: see `BASELINES['halam-backdrop']` for what ends that. */
export const HALAM_BACKDROP_SCENARIO: Scenario = {
  id: 'halam-backdrop',
  description:
    'wadi_halam_4 @ civ_refuge (3,24), zoom 1, tick 100 -- the valley backdrop (GH-161) beyond the west rim: the far wall, its ' +
    'terraces and the floor ring, with the rim itself in view. Report-only (GH-2656).',
  sandboxMap: 'wadi_halam_4',
  cameraMarker: 'civ_refuge',
  ticks: 100, // unused when targetTick is set
  targetTick: 100,
  zoom: 1,
};

/** GH-3328 (part of GH-943): the light a blast throws, which no scenario looked at, so it could vanish and nothing said so (it has
 *  happened once: `blast-light` read 0 px on every kill because its emitter was never registered).
 *
 *  `soft-smoke`'s ground and view (`qarn_hadid`, no unit in frame, fog lifted), with ONE mortar bomb landing at the camera's centre
 *  through `spawnShellLandingAt`, the body every landing runs. It is then aged by 12 frames of a FIXED 16 ms: 192 ms, which is
 *  where the light peaks (`shell_impact`'s `decay_ms` is 380 and its curve is half a sine). Never photographed at age 0: the
 *  light is off there, and `step(n)`'s one frame leaves a whole fight's flashes at that age (GH-2141). The loop is frozen before
 *  boot, so the only other frame time spent is `step(0)`'s own repaint, a constant 1000/60 ms.
 *
 *  It throws when no fireball is live, so a landing that drew nothing is a failed capture. It does NOT throw on a missing light:
 *  that is the question the layer check asks, and it must be read, not refused.
 *
 *  REPORT-ONLY: see `BASELINES['blast-light']`. */
export const BLAST_LIGHT_AGE_FRAMES = 12;
export const BLAST_LIGHT_FRAME_MS = 16;
export const BLAST_LIGHT_SCENARIO: Scenario = {
  id: 'blast-light',
  description:
    "aftermath's own map, camera, zoom and tick (qarn_hadid @ (34.5,32), zoom 2.2, tick 300), plus one mortar bomb landing at the " +
    'centre, aged 192 ms at a fixed 16 ms frame: the light a blast throws. Report-only (GH-3328).',
  sandboxMap: 'qarn_hadid',
  cameraTile: [34.5, 32],
  ticks: 20, // unused when targetTick is set
  targetTick: 300,
  zoom: 2.2,
  orders: {
    atTick: QARN_CLEAR.atTick,
    commands: [
      ...QARN_CLEAR.commands,
      'window.__lions.step(300 - window.__lions.sim.tickCount);',
      '{ const r = window.__lions.renderer; ' +
        // The dust at the blast's foot draws from `Math.random` (`vfx/particles.ts`), so three loads read 27963 to 28087 px with every
        // differing pixel in that dust. A fixed sequence (a plain LCG) for this one landing, put back after: capture only.
        'const rnd = Math.random; let k = 3328; Math.random = () => (k = (k * 16807) % 2147483647) / 2147483647; ' +
        "try { r.spawnShellLandingAt('mortar', 34.5, 32); " +
        `for (let i = 0; i < ${BLAST_LIGHT_AGE_FRAMES}; i++) r.frame(1, ${BLAST_LIGHT_FRAME_MS}); } finally { Math.random = rnd; } ` +
        // GH-1873: wait for the GPU here, so the frames' cost never lands on the screenshot (`SOFT_SMOKE_SCENARIO`).
        "const gr = r.glRenderer; if (gr) { const gl = gr.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); } " +
        "if (!(r.flipbook && r.flipbook.liveCount > 0)) throw new Error('blast-light: the landing drew no fireball'); }",
    ],
  },
};

/** Every scenario this harness knows about. `three-baseline-gate.ts` runs
 *  all of them, each against its own budget. Add a new one here rather than
 *  building another ad-hoc scenario by hand.
 *
 *  Adding one here and forgetting its `BASELINES` entry is caught by
 *  `baseline.test.ts` in `pnpm test`, which asserts the two sets are equal --
 *  it reads THIS array rather than a hand-written copy of `BASELINES`' own
 *  keys, which is what it used to do and what made it incapable of failing. */
export const SCENARIOS: readonly Scenario[] = [
  QUIET_SCENARIO,
  OPEN_GROUND_SCENARIO,
  VEHICLE_SCENARIO,
  KITTED_SCENARIO,
  FOGGED_SCENARIO,
  FOG_FLOOR_SCENARIO,
  GRADED_SCENARIO,
  RELIEF_SCENARIO,
  AFTERMATH_SCENARIO,
  RUBBLE_SCENARIO,
  RAGDOLL_SCENARIO,
  SOFT_SMOKE_SCENARIO,
  DUSK_SCENARIO,
  HALAM_BACKDROP_SCENARIO,
  BLAST_LIGHT_SCENARIO,
  COMBAT_SCENARIO,
];

/** Back-compat named export for the quiet scenario's fields -- kept because
 *  the manual protocol above (and any existing external notes) may still
 *  refer to these names directly. Prefer `QUIET_SCENARIO`/`SCENARIOS` in new
 *  code. */
export const SANDBOX_MAP = QUIET_SCENARIO.sandboxMap;
export const CAMERA_MARKER = QUIET_SCENARIO.cameraMarker;
export const CAPTURE_TICKS = QUIET_SCENARIO.ticks;

function baseUrl(port = 5173): string {
  return `http://localhost:${port}`;
}

/** The gate's captures opt out of the free-play defaults TWICE over. `layout=table` (GH-1360 S4, the lead's decision on PR 1893): the sandbox's force stands in the
 *  assembly layout by default now, which moves it into frames framed to hold no unit (an APC at aftermath's edge, the force firing through open-ground), so the captures
 *  keep the spawn tables' own offsets and the gate's frames stay independent of the start layout (`sandbox-help.ts`, `sandboxLayoutOf`).
 *
 *  The lead's ruling of 18 Nov 2026 (PR 1586): field works are ON by default in every KDF Free play, which draws
 *  the production dock over the canvas and spawns a demolition squad at the friendly anchor. A capture is not a
 *  player: every free-play boot the visual gate photographs opts out with this, so its frame stays the frame it
 *  was before that default (`packages/app/src/sandbox-help.ts`, `freePlayDefault`). A mission ignores it, so only
 *  a sandbox scenario carries it. `free-play-opt-out.test.ts` pins every scenario URL and the URL the
 *  menu-host register's vote opens (`screens-check.ts`'s `gotoMenuHostMission`) against the app's own boot pipeline. */
export const CAPTURE_FREE_PLAY_OPT_OUT = 'works=0&layout=table';

/** A free-play path a gated capture boots, opted out of the free-play defaults (`CAPTURE_FREE_PLAY_OPT_OUT`):
 *  the menu-scene-host register's sandbox (`screens-check.ts`). Relative, no leading slash. */
export function captureFreePlayPath(mapId: string): string {
  return `free-play/${mapId}?${CAPTURE_FREE_PLAY_OPT_OUT}`;
}

function sceneParam(scenario: Scenario): string {
  if (scenario.sandboxMap !== undefined && scenario.mission !== undefined) {
    throw new Error(`scenario "${scenario.id}" sets both sandboxMap and mission -- exactly one is allowed`);
  }
  // Bare tokens (`&decals`), never `&decals=true`: `routes.sandbox`'s own
  // links and `readFlags`' `has` check both treat the flag as value-less, and
  // `URLSearchParams.has('decals')` reads a bare token exactly as it reads
  // `decals=`, so this is the simpler spelling with nothing lost.
  const flags = (scenario.sandboxFlags ?? []).map((f) => `&${f}`).join('');
  if (scenario.mission !== undefined) return `mission=${scenario.mission}${flags}`;
  if (scenario.sandboxMap !== undefined) return `sandbox=${scenario.sandboxMap}${flags}&${CAPTURE_FREE_PLAY_OPT_OUT}`;
  throw new Error(`scenario "${scenario.id}" sets neither sandboxMap nor mission`);
}

/** The scenario's URL. It carried `&renderer=three` until WP-A3.3, when
 *  the backend choice was retired (`?renderer=` is accepted and ignored). */
export function threeUrl(port = 5173, scenario: Scenario = QUIET_SCENARIO, arm: GpuArm = 'legacy'): string {
  // GH-943 P0: `urlGpuParam('legacy')` is the empty string, so a legacy URL is byte-identical to what it always was.
  return `${baseUrl(port)}/?${sceneParam(scenario)}${urlGpuParam(arm)}`;
}

/** Statements (not an expression) that stop the app's own rAF frame loop.
 *  Must run inside an `async` context -- it awaits a real frame.
 *
 *  WHY, AND IT IS THE SECOND HALF OF THE `targetTick` BUG. Pinning the tick
 *  the capture script STEPS TO does not pin the tick the SCREENSHOT sees.
 *  `main.ts`'s `loop()` re-arms itself through `requestAnimationFrame` and
 *  keeps running while Playwright is between `page.evaluate(captureScript)`
 *  and `page.screenshot()`; every one of those frames calls `runTick()` for
 *  each whole `MS_PER_TICK` of real time it accumulated, then repaints. The
 *  synchronous `step()` inside the capture script takes real wall-clock time
 *  of its own (140 ticks of sim), so `acc` is large when the next frame lands
 *  and the loop catches up in a burst.
 *
 *  Measured on the `vehicle` scenario, 20 clean captures at HEAD: the capture
 *  script returned tick 140 every single time, and the sim read **167-171**
 *  immediately after the screenshot. The picture was therefore never the
 *  tick-140 frame `step()` drew; it was whichever frame in the 140 -> 168
 *  window the compositor happened to hold, which is a coin toss and is exactly
 *  the bimodality (45-204 px in one mode, 1164-1549 in the other) that made
 *  this scenario false-red 28% of the time on an unmodified tree.
 *
 *  The fix is to make `step()`'s own paint the LAST paint. Replacing
 *  `window.requestAnimationFrame` with a stub makes `loop()`'s self-re-arm a
 *  no-op, so the loop dies after at most one more callback -- which is what
 *  the two nested real-rAF waits below are for. After this runs, the sim
 *  advances only when something calls `step()`, and the canvas is repainted
 *  only by that call.
 *
 *  Idempotent by flag, because `capture()` freezes BEFORE its settle (so the
 *  settle accrues no ticks and no wall-clock VFX either) and `captureScript`
 *  freezes again for a caller driving it by hand from devtools. Without the
 *  flag the second run would capture the STUB as `_raf` and await a promise
 *  nothing can ever resolve. */
export const FREEZE_FRAME_LOOP_STATEMENTS = `
if (!window.__lionsCaptureFrozen) {
  const _raf = window.requestAnimationFrame.bind(window);
  window.__lionsCaptureFrozen = true;
  window.requestAnimationFrame = function () { return 0; };
  await new Promise(function (r) { _raf(function () { _raf(function () { r(null); }); }); });
}
`.trim();

/** The HUD's alert feed (`.rl-feed`, `ui/hud.ts`), taken out of every
 *  scenario photograph. Statements, run inside `captureScript`'s async IIFE.
 *
 *  WHY. The feed is the one piece of chrome in shot whose content moves on the
 *  WALL clock: a line enters on a CSS animation, dwells on a `setTimeout`
 *  (`FEED_DWELL_MS`, 7-12 s) and leaves on a fade. Freezing the frame loop
 *  stops none of that. Until #488 (PA-25) a sandbox ran no alert layer, so the
 *  feed was empty in every gated scenario and it did not matter; since #488 a
 *  sandbox fight writes lines ("2 tunnels found -- route and shafts marked"),
 *  and between the gate's two repaint-control photographs, taken seconds
 *  apart, a line's dwell runs out. Measured on main run 37897958966 (the #490
 *  re-bless): repaint-control 15213 px / 1.5732 on `kitted`, 7305 / 0.2858 on
 *  `relief`, 9713 / 0.3254 on `aftermath`, and `quiet`'s scatter tone ratio
 *  0.6366 against its bit-identical 0.9250 -- a toggle pair contaminated by a
 *  line leaving. No gated scenario judges the feed; the strip stays in shot.
 *
 *  A stylesheet, not an inline style, so a row the HUD adds or re-creates
 *  later is hidden too; `display: none`, not `visibility`, so lines arriving
 *  and leaving cannot reflow the column the feed heads. It THROWS when the
 *  page has no `.rl-feed` -- a renamed class would otherwise hide nothing,
 *  silently, and the drift would come back as "renderer noise". Idempotent
 *  by the style's id. Capture-only: shipping code is untouched. */
export const HIDE_ALERT_FEED_STATEMENTS = `
if (!document.querySelector('.rl-feed')) {
  throw new Error('capture: no .rl-feed in the page -- the alert feed moved, so the capture cannot keep it out of shot');
}
if (!document.getElementById('rl-capture-hide-feed')) {
  const _s = document.createElement('style');
  _s.id = 'rl-capture-hide-feed';
  _s.textContent = '.rl-feed { display: none !important; }';
  document.head.appendChild(_s);
}
`.trim();

/** The stated precondition of every gated capture, ASSERTED rather than hoped
 *  for: nothing selected, no hostile hover, no friendly range-ring preview.
 *  Since A4 (GH-186) an HP bar draws for a damaged, selected OR hovered unit
 *  and a selection draws a ground ring, so a stray hover or selection at
 *  capture time is a real picture difference, not noise. Run after the final
 *  `step()` so it sees the state the screenshot will. Throws a named error in
 *  the page, which surfaces as a capture failure.
 *
 *  GH-1225: no building is cut by the roof cutaway either (`cutawayCount`, the
 *  buildings holding cut clones), so every gated scenario mints no cut
 *  material: a cut outlives its trigger by the hold and the close, and a
 *  selection cleared just before the capture would otherwise still show one. */
export const CAPTURE_PRECONDITION_STATEMENTS = `
{
  const _r = window.__lions.renderer;
  if (_r.selection.length !== 0) {
    throw new Error('capture precondition violated: renderer.selection.length is ' + _r.selection.length + ', expected 0');
  }
  if (_r.cutawayCount() !== 0) {
    throw new Error('capture precondition violated: renderer.cutawayCount() is ' + _r.cutawayCount() + ', expected 0');
  }
  if (_r.hoverEntity !== -1) {
    throw new Error('capture precondition violated: renderer.hoverEntity is ' + _r.hoverEntity + ', expected -1');
  }
  if ((_r.rangeRingPreview ?? -1) !== -1) {
    throw new Error('capture precondition violated: renderer.rangeRingPreview is ' + _r.rangeRingPreview + ', expected -1');
  }
}
`.trim();

/** The roof cutaway's clause of `CAPTURE_PRECONDITION_STATEMENTS`, spelled once so a `mission=` scenario can drop it. */
const CUTAWAY_PRECONDITION_CLAUSE = `
  if (_r.cutawayCount() !== 0) {
    throw new Error('capture precondition violated: renderer.cutawayCount() is ' + _r.cutawayCount() + ', expected 0');
  }`;

/**
 * GH-1225 slice 2: the precondition for a `mission=` scenario, which is `CAPTURE_PRECONDITION_STATEMENTS` WITHOUT the cutaway
 * clause. A mission places real garrisons, and slice 2 cuts a building whose garrison the viewer can see: that is the
 * mission's own picture, not a leftover trigger (the selection, the hover and the range preview are still asserted, so no UI
 * state can cut). The only mission scenario is the report-only `combat`; every GATED scenario is a sandbox, whose force
 * garrisons nobody (`sandbox-force.test.ts`), and keeps the full assertion.
 */
export function capturePreconditionFor(scenario: Pick<Scenario, 'mission'>): string {
  if (scenario.mission === undefined) return CAPTURE_PRECONDITION_STATEMENTS;
  if (!CAPTURE_PRECONDITION_STATEMENTS.includes(CUTAWAY_PRECONDITION_CLAUSE)) {
    throw new Error('capturePreconditionFor: the cutaway clause is no longer spelled as CUTAWAY_PRECONDITION_CLAUSE');
  }
  return CAPTURE_PRECONDITION_STATEMENTS.replace(CUTAWAY_PRECONDITION_CLAUSE, '');
}

/** Parks the hover somewhere nothing lives, for `mission=` scenarios.
 *  The deploy-gate clicks leave the cursor resting where the button was, which
 *  is over the canvas once the loading screen goes; `updateHover` can then pick
 *  a hostile (`hoverEntity`) or a friendly (`rangeRingPreview`) and the
 *  precondition below throws, so the report-only `combat` capture is dropped.
 *  Runs the app's REAL hover read at a tile far off the map. It must come
 *  BEFORE the final `step()`, whose paint is the frame the screenshot sees,
 *  and the precondition is still asserted afterwards, unrelaxed. */
export const PARK_POINTER_STATEMENTS = `window.__lions.hover(-1000, -1000);`;

/** An init script (`page.addInitScript`) that stops the app's frame loop
 *  before it draws a single frame, so every frame drawn before the capture is
 *  the harness's own fixed schedule (`BOOT_SETTLE_SCRIPT`) -- on every run,
 *  on every runner.
 *
 *  WHY, AND IT IS THE THIRD HALF OF THE `targetTick` BUG (the `kitted` flake,
 *  CI run 38092145339 attempt 1, on a docs-only PR: 2354 px / 0.1576 against
 *  its baseline, 0 px on the re-run). `targetTick` pins the tick the capture
 *  steps TO, and `FREEZE_FRAME_LOOP_STATEMENTS` pins that the step's paint is
 *  the last one -- but neither pins the tick of the loop's LAST FRAME BEFORE
 *  the freeze, and the renderer reads that frame back. Squad figures
 *  (`ThreeRenderer.updateSquad`) keep a per-frame stance history and read each
 *  staggered figure's kneel off it at `now - stagger`; across `step()`'s one
 *  7-second frame the newest entry older than that is the pre-freeze frame's,
 *  and clip phases and yaws are carried from it the same way. Read back on the
 *  running game (Metal, `kitted`, the gate's own URL and capture script): last
 *  pre-freeze frame at tick 1, every staggered figure of every squad, both
 *  sides, kneels at depth 0.50 at tick 140; at tick 3, 0.93. In pictures, one
 *  tick late moves 8857 px, two 10004, four 13779 -- all on the infantry and
 *  the occluded militia's outline, where the CI failure's 10312 changed pixels
 *  are. The freeze tick is a race between the loop and Playwright's round
 *  trip: 4 of 26 local loads froze late (2-3), and on CI `quiet` froze at 5 on
 *  five loads running (run 38096843792), so no fixed tick can be demanded of
 *  the old protocol and the only repeatable one is "before the loop ran".
 *
 *  HOW. `main.ts` assigns `window.__lions` and arms the loop
 *  (`requestAnimationFrame(loop)`) in one synchronous run with no `await`
 *  between, after painting its one boot frame at tick 0 (GH-141). An accessor
 *  on `window.__lions` sees the assignment; every `requestAnimationFrame` call
 *  made before the current task's microtasks run -- the loop's arm and
 *  nothing else -- is dropped, and every later call passes through to the
 *  real one, so a deferred double-rAF (`afterFirstFrame`, the wreck-mesh
 *  loader) and Playwright's own polling still work. Sets
 *  `__lionsCaptureFrozen`, so `FREEZE_FRAME_LOOP_STATEMENTS` becomes a no-op.
 *  The frames the loop used to draw at the start are then drawn by
 *  `BOOT_SETTLE_SCRIPT`, at a fixed tick and a fixed step.
 *
 *  Idempotent per document (a second copy finds the accessor and stands
 *  down). Capture-only: shipping code is untouched. */
export const BOOT_FREEZE_INIT_SCRIPT = `
(function () {
  if (Object.getOwnPropertyDescriptor(window, '__lions')) return;
  var lions;
  Object.defineProperty(window, '__lions', {
    configurable: true,
    enumerable: true,
    get: function () { return lions; },
    set: function (v) {
      lions = v;
      if (v === undefined || v === null || window.__lionsCaptureFrozen) return;
      window.__lionsCaptureFrozen = true;
      var real = window.requestAnimationFrame;
      var dropping = true;
      queueMicrotask(function () { dropping = false; });
      window.requestAnimationFrame = function (cb) {
        if (dropping) return 0;
        return real.call(window, cb);
      };
    },
  });
})();
`.trim();

/**
 * GH-943 P0 (design section 4): the boot freeze for the NODE backends, in place of the global rAF stub.
 *
 * `BOOT_FREEZE_INIT_SCRIPT` wraps `window.requestAnimationFrame` (dropping the loop's first arm), and the legacy
 * `FREEZE_FRAME_LOOP_STATEMENTS` replaces it with a stub that returns 0. WebGPURenderer and the browser's presentation path want a
 * NATIVE rAF, and the L5 trial's invalid rows ("CPU render 0") ran under the stub. This installs nothing on the global: it raises
 * the app's own flag (`packages/app/src/frame-freeze.ts`) before the app boots, so `loop()` re-arms through the native rAF and runs
 * no tick and draws no frame. `__lionsCaptureFrozen` makes `FREEZE_FRAME_LOOP_STATEMENTS` a no-op. The legacy path does not use
 * this and is unchanged, to the bit.
 */
export const NODE_BOOT_FREEZE_INIT_SCRIPT = `
(function () {
  window.__lionsFreezeLoop = true;
  window.__lionsCaptureFrozen = true;
})();
`.trim();

/** The init script an arm's pages get. Legacy keeps the rAF-dropping script, untouched. */
export function bootFreezeScriptFor(arm: GpuArm): string {
  return arm === 'legacy' ? BOOT_FREEZE_INIT_SCRIPT : NODE_BOOT_FREEZE_INIT_SCRIPT;
}

/** Presentation milliseconds each `BOOT_SETTLE_SCRIPT` frame is handed. The
 *  renderer's own `FRAME_DT_CEILING_MS`, i.e. what a frame on a slow runner
 *  was clamped to under the old protocol. */
export const BOOT_SETTLE_FRAME_MS = 100;
/** Real-time spacing of the settle's paced frames, and how long they run:
 *  the old protocol's 1 s settle, now with frames in it. */
export const BOOT_SETTLE_PACE_MS = 100;
export const BOOT_SETTLE_PACED_MS = 1000;
/** Back-to-back frames after the paced ones: one second of presentation time,
 *  so anything a late arrival started on the frame clock has run out before
 *  the capture step. */
export const BOOT_SETTLE_TAIL_FRAMES = 10;
/** The tick the settle frames are drawn at: the sim is stepped here first.
 *  Not 0, because the renderer must be idempotent under the gate's zero-time
 *  repaint and at tick 0 it is not: the sandbox force's squads begin their
 *  brace on tick 1, so a stance history whose newest pre-capture entry is
 *  tick 0 leaves every staggered figure standing and turning on the capture
 *  frame, and a zero-time repaint of that state moved 8247 px locally. Five
 *  is where the old protocol most often froze on CI (`quiet`, five loads
 *  running, run 38096843792): past the brace ramp, and the condition every
 *  committed baseline was blessed under as nearly as a fixed schedule can
 *  reproduce it. Every scenario's `targetTick` and `orders.atTick` must be at
 *  least this (`boot-freeze.test.ts`). */
export const BOOT_SETTLE_TICK = 5;

/** The frames the frozen-at-boot loop no longer draws, drawn by the harness:
 *  one `step(BOOT_SETTLE_TICK)`, then `renderer.frame(1, BOOT_SETTLE_FRAME_MS)`
 *  with NO sim tick, paced through the settle and then a fixed tail. Returns
 *  the tick, which must be exactly `BOOT_SETTLE_TICK`.
 *
 *  WHY FRAMES AT ALL. Freezing at boot and drawing nothing until the capture
 *  step was tried on CI first (run 38096031781) and is worse: a frame is also
 *  what instantiates a unit whose mesh template warmed after the boot frame
 *  (GH-469's cold templates are warmed BY a frame), so without these a squad
 *  was born on the capture frame itself, its second frame -- the zero-time
 *  repaint control -- moved 726 px on `vehicle`/`kitted`, and four scenarios
 *  left their baselines. Every settle frame is at one tick, so whichever of
 *  them a late template lands on, the unit starts at the same sim time (skinned-mesh
 *  clocks are sim-clocked, GH-391), and the frame-clock state they advance is
 *  a fixed count of fixed steps. */
export const BOOT_SETTLE_SCRIPT = `(async () => {
  window.__lions.step(${BOOT_SETTLE_TICK});
  const r = window.__lions.renderer;
  const until = performance.now() + ${BOOT_SETTLE_PACED_MS};
  while (performance.now() < until) {
    r.frame(1, ${BOOT_SETTLE_FRAME_MS});
    await new Promise(function (res) { setTimeout(res, ${BOOT_SETTLE_PACE_MS}); });
  }
  for (let i = 0; i < ${BOOT_SETTLE_TAIL_FRAMES}; i++) r.frame(1, ${BOOT_SETTLE_FRAME_MS});
  return JSON.stringify({ tick: window.__lions.sim.tickCount });
})()`;

/** How long the capture waits for the insignia's distance field before it refuses. The PNG is a few tens of KiB from the page's
 *  own origin: a healthy load lands in well under a second, so this is a bound on a hang, never a tuned band. */
export const INSIGNIA_READY_TIMEOUT_MS = 15_000;

/** The wait itself (GH-1741, the lead's ruling): run BEFORE `BOOT_SETTLE_SCRIPT`, so the settle frames draw the roundels. It reads
 *  `__lions.insigniaReady()` (true: bound or none owed; false: the load failed) and races it against a timer. Returns
 *  `{ ready: true | false | null }`, null meaning the timer won. The timer is cleared so the page holds nothing open. */
export const INSIGNIA_READY_SCRIPT = `(async () => {
  let timer;
  const timeout = new Promise(function (res) { timer = setTimeout(function () { res(null); }, ${INSIGNIA_READY_TIMEOUT_MS}); });
  const ready = await Promise.race([window.__lions.insigniaReady(), timeout]);
  clearTimeout(timer);
  return JSON.stringify({ ready: ready });
})()`;

/** Why a capture whose insignia wait returned `ready` must not be photographed, or null when it may. Never a silent capture
 *  without the roundels: a hang and a failed load both refuse, naming the insignia. */
export function insigniaReadyRefusal(ready: boolean | null): string | null {
  if (ready === true) return null;
  if (ready === false) {
    return 'the Roaring Lion insignia distance field failed to load: the vehicle hulls would be captured without their roundels';
  }
  return (
    `the Roaring Lion insignia distance field was not loaded after ${INSIGNIA_READY_TIMEOUT_MS} ms: ` +
    'the vehicle hulls would be captured without their roundels, so the capture is refused'
  );
}

/** How long the capture waits for the building wrecks before it refuses. A map's wreck GLBs are a few MiB from the page's own
 *  origin, decoded once; a healthy load lands in seconds even on SwiftShader, so this is a bound on a hang, never a tuned band. */
export const WRECKS_READY_TIMEOUT_MS = 30_000;

/** GH-2190: a building type's wreck now loads at the first hit on the type, so whether a building that falls during the settle
 *  draws its wreck or stands held under its cloud would be a race. Run BEFORE `BOOT_SETTLE_SCRIPT`, beside the insignia wait: it
 *  reads `__lions.wrecksReady()` (true: every wreck loaded and decoded; false: one failed) and races it against a timer. Returns
 *  `{ ready: true | false | null }`, null meaning the timer won. The timer is cleared so the page holds nothing open. */
export const WRECKS_READY_SCRIPT = `(async () => {
  let timer;
  const timeout = new Promise(function (res) { timer = setTimeout(function () { res(null); }, ${WRECKS_READY_TIMEOUT_MS}); });
  const ready = await Promise.race([window.__lions.wrecksReady(), timeout]);
  clearTimeout(timer);
  return JSON.stringify({ ready: ready });
})()`;

/** Why a capture whose wreck wait returned `ready` must not be photographed, or null when it may. A hang and a failed load both
 *  refuse, naming the wrecks: never a capture whose collapsed buildings depend on when a file landed. */
export function wrecksReadyRefusal(ready: boolean | null): string | null {
  if (ready === true) return null;
  if (ready === false) {
    return 'a building wreck mesh failed to load or decode (or the renderer was disposed): a building that falls in the settle would be captured without it';
  }
  return (
    `the building wreck meshes were not loaded after ${WRECKS_READY_TIMEOUT_MS} ms: ` +
    'a building that falls in the settle could be captured standing or as its wreck, so the capture is refused'
  );
}

/** Why a capture whose sim reached `tick` before its capture step must not be
 *  photographed, or null when it may: the boot freeze held only if the sim
 *  stands exactly where the settle stepped it. */
export function bootFreezeRefusal(tick: number): string | null {
  if (tick === BOOT_SETTLE_TICK) return null;
  return (
    `boot freeze did not hold: the sim reached tick ${tick} before the capture step (expected ${BOOT_SETTLE_TICK}) -- ` +
    `the frame loop ran, so the frames drawn before the capture are not repeatable`
  );
}

/** The same freeze as a standalone expression a `page.evaluate` can run on its
 *  own, returning the sim tick it froze at. */
export const FREEZE_FRAME_LOOP_SCRIPT = `(async () => {
${FREEZE_FRAME_LOOP_STATEMENTS}
return JSON.stringify({ tick: window.__lions.sim.tickCount });
})()`;

/** Repaints the canvas WITHOUT advancing anything: no sim tick, and zero
 *  presentation milliseconds, so every clock `frame()` accumulates
 *  (`smokeClockMs`, every animation mixer, every particle age) is handed 0
 *  and stands still -- and, since `tickCount`/`alpha` are also unchanged,
 *  the two sim-time clocks (`decal-pool.ts`'s `uNowSec`, R-14, and the crown
 *  sway's `uSwayTime`, ground plan 2 Task 7) stand still with them, by the
 *  same repaint.
 *
 *  That is what makes the toggle A/B below a measurement of the LAYER rather
 *  than of the layer plus one frame of animation. Two consecutive evaluations
 *  of this script with nothing changed in between produce a bit-identical
 *  picture -- the gate photographs exactly that as its `repaint-control` and
 *  votes on it, because if it ever stops being true every toggle delta below
 *  is contaminated and the numbers would silently stop meaning what they say.
 *
 *  `alpha: 1` matches `__lions.step`'s own repaint: interpolation fully
 *  arrived at the current tick, never a partial frame between two. */
export const REPAINT_SCRIPT = `(async () => {
  window.__lions.renderer.frame(1, 0);
  return JSON.stringify({ tick: window.__lions.sim.tickCount });
})()`;

/**
 * GH-943 P0: the HUD's wall-clock animations must have RUN OUT before ANY arm photographs (the legacy arm too: it skipped this once, and `relief` read bimodal, 29 px on 25 CI runs and 43 px on one, the extra ~160 faint pixels one minimap ring at the 1268,758 box). The minimap's alert ring
 * (`FLASH_MS` 1400) and ping (`PING_MS` 2500, `packages/app/src/ui/minimap.ts`) fade on WALL time and are drawn only on a sim tick,
 * so the phase a photograph catches is however long the capture step happened to take: on CI's wgpu arm 5 fresh-page captures of
 * `quiet` gave 4 distinct pictures, every difference a 36 x 36 px faint ring on the minimap (443-459 px, max channel delta 11-26).
 * The legacy protocol was thought never exposed because it photographs promptly, but a fast runner catches a ring that has not faded; the node arms take two extra photographs for the settled-frame
 * check, so they wait the animations out and then ask for the minimap's ground (T8: the node photograph is ASYNC, so `groundPhotoSettled()` is awaited, or the first fresh redraw would paint the painted terrain) and redraw the minimap FRESH once (`redrawMinimap(true)`: `redrawGround` would keep the clock of the last draw, ring included), which paints it with no ring. Chrome, not the world:
 * nothing here reaches the renderer or the sim.
 *
 * GH-1780: the ground photograph the minimap shows is a MEMO, retaken whenever something drops it (a late ground texture, a
 * rebuild), so which photograph a capture kept depended on when those landed: on the Mac probe the memo differed on rubble r2 and r3
 * and on relief r4 while the clocks it recorded were equal, and two fresh photographs at the frozen tick agreed on every run. The
 * settle now drops the memo (`retakeGroundPhoto`) before the first redraw, so the photograph the minimap carries is the one taken at the
 * frozen tick, after the wait. The renderer's own photograph path (what is hidden, what is pinned) is unchanged.
 */
export const HUD_WALL_CLOCK_SETTLE_MS = 2600;
const HUD_SETTLE_STATEMENTS = `await new Promise(function (r) { setTimeout(r, ${HUD_WALL_CLOCK_SETTLE_MS}); });
window.__lions.renderer.retakeGroundPhoto?.();
window.__lions.redrawMinimap();
await window.__lions.renderer.groundPhotoSettled?.();
window.__lions.redrawMinimap(true);
`;

/** The node backends' zero-time repaint: the same `frame(1, 0)`, then wait for the GPU to finish the submitted work
 *  (`onSubmittedWorkDone`), so the next screenshot cannot catch a frame still in flight. Legacy keeps `REPAINT_SCRIPT`. */
export const NODE_REPAINT_SCRIPT = `(async () => {
  window.__lions.renderer.frame(1, 0);
  await window.__lions.renderer.whenGpuIdle();
  return JSON.stringify({ tick: window.__lions.sim.tickCount });
})()`;

export function repaintScriptFor(arm: GpuArm): string {
  return arm === 'legacy' ? REPAINT_SCRIPT : NODE_REPAINT_SCRIPT;
}

/**
 * GH-943 P1 T1: on a node arm, one NATIVE rAF between the toggle and the zero-time repaint. The node backend's `PassNode` redraws at
 * most once per `frameId`, and `frameId` advances on the renderer's own rAF, so a `frame(1, 0)` issued in the same task as the toggle
 * is a stale repaint: the "hidden" photograph would show the "shown" frame and every layer would read as contributing nothing. The
 * frame loop is frozen by the app flag on a node arm (never a stubbed global rAF), so this rAF is the real one. Legacy has no such
 * seam and keeps its script byte-identical.
 */
export const NODE_NATIVE_RAF_STATEMENT = `  await new Promise(function (r) { window.requestAnimationFrame(function () { r(); }); });
`;

/** Switches one named draw layer off (`visible: false`) or back on, then
 *  repaints with `REPAINT_SCRIPT`'s own zero-time `frame(1, 0)`.
 *
 *  `setDebugLayerVisible` is a three.js-only instrument
 *  (`packages/render/src/three/debug-layers.ts`); this harness only ever
 *  drives `threeUrl`, so there is no Pixi path to guard. An unknown layer
 *  name throws IN THE PAGE, which surfaces as a capture failure rather than
 *  as a layer that quietly appears to draw nothing -- the distinction that
 *  makes a typo here impossible to mistake for a measurement.
 *
 *  `crown` alone also redraws the minimap (`__lions.redrawMinimap`): a crown
 *  summit is outside both frames it is gated on (`relief`, `aftermath`), and
 *  shows only in the minimap's ground photograph, which the toggle's terrain
 *  rebuild drops but the frozen frame loop never redraws. Only for `crown`,
 *  so no other layer's reading or floor can move.
 *
 *  Returns the object count `setDebugLayerVisible` reports, for the log line
 *  only. The gate's verdict comes from the two SCREENSHOTS. */
export function layerToggleScript(layer: string, visible: boolean, arm: GpuArm = 'legacy', opts: CaptureScriptOptions = {}): string {
  return `(async () => {
  const objects = window.__lions.renderer.setDebugLayerVisible(${JSON.stringify(layer)}, ${visible});
${arm !== 'legacy' && opts.nodeCensusRoot !== undefined ? nodeCensusStatements(opts.nodeCensusRoot) : ''}${arm === 'legacy' ? '' : NODE_NATIVE_RAF_STATEMENT}  window.__lions.renderer.frame(1, 0);
${arm === 'legacy' ? '' : '  await window.__lions.renderer.whenGpuIdle();\n'}${layer === 'crown' ? '  window.__lions.redrawMinimap();\n' : ''}${opts.matchNodeRoot !== undefined ? matchNodeStatements(opts.matchNodeRoot) : ''}  return JSON.stringify({ layer: ${JSON.stringify(layer)}, visible: ${visible}, objects, tick: window.__lions.sim.tickCount });
})()`;
}

/** Evaluated in-page (browser console / javascript_tool). Returns JSON so
 *  the two backends' results can be diffed textually before trusting the
 *  screenshots -- see protocol step 3c. Zoom (if the scenario sets one) is
 *  applied AFTER `goto()`, matching the scatter report's own sequence --
 *  `goto()` never touches `camera.zoom` (only x/y), so the order does not
 *  change the result, but keeping it explicit keeps this script legible as
 *  "frame, then zoom, then advance" rather than relying on that fact.
 *
 *  An `async` IIFE rather than a bare statement list because it opens with
 *  `FREEZE_FRAME_LOOP_STATEMENTS`, which awaits a real frame. Playwright
 *  awaits a promise an evaluated expression returns, and so does devtools'
 *  console. */
/**
 * GH-943 P1 T1: the `--match-node` legacy arm. The node backend draws less than the shipping legacy chain (its census hides every
 * `ShaderMaterial` object and the occlusion outline), so a parity ratio against SHIPPED legacy would measure that gap, not the
 * effect. This statement runs the node backend's own `censusUnported` on the LEGACY scene (the same function, loaded from the dev
 * server by its `/@fs/` path so the module instance is the page's own), then repaints, so the legacy frame is "what the node chain
 * draws". Presentation only: it touches scene visibility, never the sim. Legacy arm only (a node arm needs no matching, it IS the
 * node chain).
 *
 * GH-943 P2 (T1): it passes `{ portedKeys: PORTED_MATERIAL_KEYS }`, and it is the ONLY caller that does
 * (`match-node-ported-keys.test.ts`): a legacy material whose twin the node chain now draws stays visible here, so the ported
 * layer's legacy delta is real and its parity ratio measures something. The node backend's own census never passes it.
 *
 * GH-943 P3 (T1): the list is read per hook SEGMENT (`censusKey`): a hooked unit material stays visible here only when every one
 * of its `rl-` program-key segments is on `PORTED_MATERIAL_KEYS` (a moving hull is `rl-unit-mark-3|rl-running-gear-1`), so a port
 * that lands one hook does not show a hull whose other hook the node chain still drops. Still the only caller (G7).
 *
 * The AO pass stays ON. P0 had no node AO, so this used to switch the legacy GTAO off; T7 (`createNodeAoStage`) ported it, and with
 * the line still here the parity job compared an AO-less L against node arms that draw AO. Whatever the quality preset turns on for
 * the node chain, it turns on for legacy too, so nothing else needs matching.
 */
export function matchNodeStatements(repoRoot: string): string {
  return `{
${matchNodeCensusStatements(repoRoot)}  window.__rlMatchFound = _found;
  _r.frame(1, 0);
}
`;
}

/** The matched census itself (declares `_r`, `_u`, `_found`): the ONE place the `portedKeys` call is written, shared by
 *  `matchNodeStatements` and `matchNodeCensusScript`. */
function matchNodeCensusStatements(repoRoot: string): string {
  const unported = `/@fs${repoRoot}/packages/render/src/three/backend/unported.ts`;
  return `  const _r = window.__lions.renderer;
  const _u = await import(${JSON.stringify(unported)});
  const _found = _u.censusUnported(_r.scene, { portedKeys: _u.PORTED_MATERIAL_KEYS });
  if (!Array.isArray(_found)) throw new Error('match-node: censusUnported returned no list');
`;
}

/**
 * GH-943 P2 (T4, ruling R9): the NODE arms' census, re-run after a layer toggle. The node backend hides every `ShaderMaterial` object
 * (the decal pools, until P3) from `render()` every `CENSUS_EVERY_FRAMES` (60) frames. A layer toggle that shows a layer writes
 * `visible = true` on those objects, and the frame loop is frozen, so no census runs before the next photograph: the node draws a
 * ShaderMaterial as an empty node material, a ~330k-390k px constant. Every aftermath check after the `decals` toggle read it (T1 and
 * T3 both saw the same 330k-390k px on roads, macro and the rest). Re-running the SAME census the backend runs puts the scene back in
 * the state the real node chain draws. Placed BEFORE the repaint so the next photograph sees it. Node arms only.
 */
export function nodeCensusStatements(repoRoot: string): string {
  const unported = `/@fs${repoRoot}/packages/render/src/three/backend/unported.ts`;
  return `{
  const _u = await import(${JSON.stringify(unported)});
  const _found = _u.censusUnported(window.__lions.renderer.scene);
  if (!Array.isArray(_found)) throw new Error('node-census: censusUnported returned no list');
}
`;
}

/**
 * GH-943 P2 (T4, R9): the matched census, run ONCE MORE before the layer checks' reference photograph. On `relief` and `aftermath` the
 * legacy-matched arm read a constant offset (12932 px / 1.27 and 17586 px / 2.36, EXACTLY its own `environment` reading) on every check
 * after the first toggle: the first toggle's census hid or dropped something the capture's census had not yet met, so the reference
 * (taken before any toggle) differed from every toggled photograph by that. Settling the census before the reference makes the
 * reference and the toggled frames the same state. Legacy-matched arm only.
 */
export function matchNodeSettleScript(repoRoot: string): string {
  // `matchNodeStatements` leaves its census list on `window.__rlMatchFound` (kind, key, objects), so the gate can NAME what the first
  // matched census meets. It stays the ONLY caller of `censusUnported` with the ported-key option.
  return `(async () => {
${matchNodeStatements(repoRoot)}  return JSON.stringify({ tick: window.__lions.sim.tickCount, found: window.__rlMatchFound });
})()`;
}

/** GH-943 P2 (T9): the matched census as a page expression that returns the list it left as JSON and does NOT repaint (the P2
 *  sheet's L arm reads the list, then repaints on its own schedule). Same statement as `matchNodeStatements`, so the ported-key
 *  option keeps one caller (`match-node-ported-keys.test.ts`). */
export function matchNodeCensusScript(repoRoot: string): string {
  return `(async () => {
${matchNodeCensusStatements(repoRoot)}  return JSON.stringify(_found);
})()`;
}

export interface CaptureScriptOptions {
  /** Re-run the node census after a layer toggle (NODE arms only; the gate sets it for webgl2 and webgpu). See `nodeCensusStatements`. */
  readonly nodeCensusRoot?: string;
  /** Run `matchNodeStatements` before the camera is read (legacy arm only; the gate's `--match-node`). */
  readonly matchNodeRoot?: string;
}

export function captureScript(scenario: Scenario = QUIET_SCENARIO, arm: GpuArm = 'legacy', opts: CaptureScriptOptions = {}): string {
  if (opts.matchNodeRoot !== undefined && arm !== 'legacy') {
    throw new Error('captureScript: --match-node is a legacy-arm option (a node arm already draws the node chain)');
  }
  if (scenario.cameraMarker === undefined && scenario.cameraTile === undefined) {
    throw new Error(`captureScript: scenario "${scenario.id}" sets neither cameraMarker nor cameraTile`);
  }
  const gotoLine =
    scenario.cameraTile !== undefined
      ? `window.__lions.goto(${scenario.cameraTile[0]}, ${scenario.cameraTile[1]});`
      : `window.__lions.goto(${JSON.stringify(scenario.cameraMarker)});`;
  const zoomLine = scenario.zoom !== undefined ? `window.__lions.renderer.camera.zoom = ${scenario.zoom};\n` : '';
  // targetTick: align to an ABSOLUTE tick regardless of real-time rAF drift
  // accrued since __lions was assigned (see Scenario.targetTick's own
  // comment for why relative step(ticks) is not safe for a scenario with
  // tick-phase-sensitive content). Falls back to the plain relative step for
  // every scenario that omits it.
  if (scenario.frameClock === true && scenario.targetTick === undefined) {
    throw new Error(`captureScript: scenario "${scenario.id}" sets frameClock without a targetTick`);
  }
  // GH-2141 follow-up: the WebGPU arm keeps the plain `step(n)`. On SwiftShader's WebGPU a frame costs seconds, so the ~125 frames
  // of the advance took 12.5 minutes a `combat` attempt (run 48114205224: three attempts, each ending in "settled-frame: two
  // zero-time repaints ... different encoded sizes", then the job's 1h10 limit), and the node path's live effects do not hold still
  // for the settled-frame check the way the legacy and WebGL2 ones do. The webgl2 arm took the advance without trouble.
  const frameClockArm = arm !== 'webgpu';
  const stepLine =
    scenario.frameClock === true && scenario.targetTick !== undefined && frameClockArm
      ? `${frameClockAdvanceStatements(scenario.targetTick)}\nconst tick = window.__lions.sim.tickCount;`
      : scenario.targetTick !== undefined
      ? `const _cur = window.__lions.sim.tickCount; const tick = window.__lions.step(Math.max(0, ${scenario.targetTick} - _cur));`
      : `const tick = window.__lions.step(${scenario.ticks});`;
  // orders: align to atTick FIRST (same absolute-tick mechanism as
  // targetTick, independently, so the order-queuing moment is exactly as
  // drift-proof as the final capture moment -- see Scenario.orders' own
  // comment), queue every command, then fall through to stepLine's own
  // (also absolute, when targetTick is set) advance to the capture tick.
  const ordersLine =
    scenario.orders !== undefined
      ? `{ const _o = window.__lions.sim.tickCount; window.__lions.step(Math.max(0, ${scenario.orders.atTick} - _o)); }\n` +
        scenario.orders.commands.join('\n') +
        '\n'
      : '';
  const parkLine = scenario.mission !== undefined ? `${PARK_POINTER_STATEMENTS}\n` : '';
  return `(async () => {
${FREEZE_FRAME_LOOP_STATEMENTS}
${HIDE_ALERT_FEED_STATEMENTS}
${gotoLine}
${zoomLine}${ordersLine}${parkLine}${stepLine}
${capturePreconditionFor(scenario)}
${opts.matchNodeRoot !== undefined ? matchNodeStatements(opts.matchNodeRoot) : ''}${HUD_SETTLE_STATEMENTS}${arm === 'legacy' ? '' : 'await window.__lions.renderer.whenGpuIdle();\n'}const c = window.__lions.renderer.camera;
const canvas = window.__lions.renderer.canvas;
const r = canvas.getBoundingClientRect();
const bi = window.__lions.renderer.backendInfo();
return JSON.stringify({
  backend: { kind: bi.kind, adapter: bi.adapter },
  tick,
  camera: { x: c.x, y: c.y, zoom: c.zoom },
  rect: { x: r.x, y: r.y, w: r.width, h: r.height },
  dpr: window.devicePixelRatio,
});
})()`.trim();
}

/** Back-compat named export: the quiet scenario's capture script, exactly as
 *  it was before scenarios existed. Prefer `captureScript(scenario)`. */
export const CAPTURE_SCRIPT = captureScript(QUIET_SCENARIO);

/**
 * Hides every `<body>` child that does not itself CONTAIN the canvas --
 * the HUD, the minimap, any other chrome -- for a clean capture, never an
 * app flag (CLAUDE.md, "Verify UI features by driving the UI": a flag
 * exercises a code path a player never takes).
 *
 * Tests by CONTAINMENT, not `tagName !== 'CANVAS'`: in this build the canvas
 * is not a direct child of `<body>`, it is nested one level down (`main.ts`:
 * `document.getElementById('stage')` -> `renderer.init(stage)` ->
 * `host.appendChild(this.renderer.domElement)`), while the HUD and minimap
 * attach straight to `body` as its SIBLINGS. Hiding by `tagName !== 'CANVAS'`
 * would hide `#stage` -- and the canvas inside it -- right along with the
 * HUD; hiding by containment (`el.contains(canvas)`) is correct for the
 * nesting this build actually has.
 *
 * Passed BY REFERENCE to `page.evaluate` (`page.evaluate(hideHudExceptCanvas)`)
 * rather than invoked here -- this module is imported by Node, but the
 * function body only ever runs inside the page. No nested `const f = (...)
 * => {}`, so `tsx`'s `keepNames` cannot rewrite it into an
 * `__name(f, "f")` call the page has no definition for (see
 * `FREEZE_FRAME_LOOP_STATEMENTS`'s neighbour scripts for the same trap
 * pattern, and `unit-plates.ts`'s own top comment for a caller that hit it
 * elsewhere in the same file).
 *
 * Extracted from the Phase 0 key-art plate capture (v2 of that file, since
 * retired -- scene-host plan Task 7) when `unit-plates.ts` needed the
 * identical snippet a second time -- two independent copies of a DOM-shape
 * assumption this specific is exactly the kind of thing that goes stale
 * silently in one copy after the other is fixed.
 */
export function hideHudExceptCanvas(): void {
  const canvas = document.querySelector('canvas');
  for (const el of Array.from(document.body.children)) {
    if (canvas && el.contains(canvas)) continue;
    (el as HTMLElement).style.display = 'none';
  }
}
