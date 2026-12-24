// The pure, Node-only half of the three-vs-three baseline gate: where a
// baseline lives, what counts as a match, and what "the same capture
// environment" means. No browser, no GPU, no filesystem walk -- everything
// here is a function of its arguments so `baseline.test.ts` can exercise it in
// `pnpm test`, which is the only part of this gate that runs on every push.
//
// ============================================================================
// Why this exists at all: cross-backend could not see the bug it was built for
// ============================================================================
//
// (History: the Pixi backend and that harness were deleted in WP-A3.3. The
// reasoning below is kept because it is why this gate is shaped as it is.)
//
// `golden-diff-gate.ts` compared the Pixi capture against the three capture and
// failed the build on the difference. Since the mesh flip (`362bde7`) that
// comparison measures a divergence the project chose on purpose -- Pixi has no
// mesh units, no mesh buildings, no mesh decor and, since 2026-08-30, is not
// owed a matching VFX -- so all four of its scenarios sit 1.8x-2.3x over
// budget with no regression behind it (`.superpowers/queue/golden-diff-red-report.md`).
// The project lead's call was to retire that pass/fail and rebuild the gate as
// three-vs-three.
//
// The evidence that three-vs-three is the better INSTRUMENT, not merely the
// politically-available one, was already written in `capture-protocol.ts`'s
// `OPEN_GROUND_SCENARIO` comment: on the stone-grain scatter defect
// (`671acdb` -> `d9fd1c7`) the cross-backend diff read 1.945% buggy against
// 1.937% fixed -- indistinguishable, and not even ordered the right way --
// while a same-renderer, cross-commit diff separated them 485 pixels vs 14.
// The author's stated blocker was that "a CI gate only ever has ONE commit's
// captures to look at, not a before/after pair". Storing a baseline removes
// that blocker, which is what this file is.
//
// ============================================================================
// Three measured facts that shaped every number below
// ============================================================================
//
// CAPTURE CONDITIONS, stated once and true of every figure in this file unless
// an entry says otherwise: macOS 15 / M3 Pro, headless Chromium (the version
// `pnpm-lock.yaml` pins), 1400x900, deviceScaleFactor 1, no GL launch
// arguments -- so software SwiftShader, read back from
// `WEBGL_debug_renderer_info` on every run rather than assumed. Sample sizes
// are given with every range, because the first two versions of `vehicle`'s
// entry recorded a best case as if it were the spread, twice.
// Measurements: `.superpowers/queue/golden-three-report.md`,
// `golden-three-fix-report.md`, `golden-three-residuals-report.md`.
//
// 1. RUN-TO-RUN NOISE IS NOT SPREAD OVER THE FRAME. It sits in tight clusters
//    around animating mesh units and real-time VFX; every other pixel is
//    bit-identical across repeated captures. A per-block stability map over 3
//    captures of the `vehicle` scenario showed the whole frame at zero except
//    six 100px blocks around the vehicles and their dust. That is why each
//    entry below carries a `region`: scoping `open-ground` to a declared
//    unit-free ground crop took its own run-to-run noise from 1762 differing
//    pixels / 0.1544 meanAbsChannelDelta to **0 / 0.0000**.
//
// 2. `pixelmatch`'s DIFFERING-PIXEL COUNT IS BLIND TO THE DEFECT CLASS THIS
//    RENDERER ACTUALLY SUFFERS. Colour here is quantised onto a palette, so a
//    real regression moves a large area by ONE palette step -- 19/255 for the
//    scatter defect, comfortably under pixelmatch's 0.1 perceptual threshold.
//    Re-injecting that exact defect into today's HEAD and capturing gave
//    `diffPixels = 0` on the open-ground crop while `meanAbsChannelDelta` read
//    **0.3519** against a measured noise floor of 0.0000. So
//    `maxMeanAbsChannelDelta` is the primary metric of this gate and
//    `maxDiffPixels` is the secondary one -- the reverse of how a golden-image
//    gate is usually written, and the reason is measured, not stylistic.
//
// 3. WHAT LOOKED LIKE RENDERER NOISE WAS THE HARNESS TAKING THE WRONG FRAME,
//    and it was worth 28% false reds on `vehicle` before it was found. Pinning
//    the tick the capture script STEPS TO does not pin the tick the SCREENSHOT
//    sees: `main.ts`'s rAF loop keeps ticking and repainting between
//    `page.evaluate(captureScript)` and `page.screenshot()`. Reading
//    `sim.tickCount` right after the screenshot on 20 runs gave 167-171 every
//    time against a capture script that returned 140. `capture()` now kills
//    the frame loop before its settle (`FREEZE_FRAME_LOOP_STATEMENTS`), and
//    every threshold below is calibrated against full-gate runs taken that way
//    -- 24 of them when they were set, and 94 pooled across three independent
//    samples since (`vehicle`; 73 for the other three). See each entry's own
//    comment for its before and after. The lesson generalises TWICE: measure
//    the spread over enough runs to see a second mode, treat a bimodal reading
//    as a bug to find rather than a band to widen -- and never record one
//    sample's extremes as "the noise", which this file did with `vehicle`
//    before the freeze and again after it. A range without a sample size
//    beside it is an anecdote.

import { backendTerm, type BackendKind, type GpuArm } from './backend';
import { HEIGHT_BLEND_LAYER } from './height-blend-gate';
import { FOG_FLOOR_TEL_MARUM_SPEC, type FogFloorSpec } from './fog-floor';
import type { DiffSummary, Region } from './diff';

/**
 * One visible-toggle A/B: hide a named draw layer, repaint, photograph, and
 * require the two frames to DIFFER by at least this much.
 *
 * The floor is a MINIMUM, which is the whole inversion -- every other
 * threshold in this file is a maximum, "do not change too much". These are
 * "prove you are still there". A layer that stops contributing pixels drives
 * its own delta to zero and fails, whatever the rest of the frame looks like,
 * with no stored reference involved.
 *
 * `minMeanAbsChannelDelta` is the PRIMARY floor for the same measured reason
 * `maxMeanAbsChannelDelta` is the primary ceiling: a palette-quantised mark
 * can move a wide area by one step (19/255) and leave pixelmatch's count at
 * zero. `minDiffPixels` is the secondary one and is deliberately 0 for a
 * layer whose contribution is entirely sub-threshold -- stated in that
 * entry's own `rationale` rather than left to be inferred.
 */
export interface LayerCheckSpec {
  /** GH-943 P1: `'floor'` (the default) requires the toggle to MOVE the frame by at least the floors below. `'zero'` is the opposite
   *  question: hiding the layer must move NOTHING, exactly (0 px changed, 0.0000 mean delta). It is for a layer whose effect is
   *  defined to be absent in the framing (bloom on a scene with no HDR, the repaint control), and for the parity job's zero band.
   *  A `zero` check ignores `minMeanAbsChannelDelta` / `minDiffPixels` (set them to 0, so a reader sees there is no floor). */
  kind?: 'floor' | 'zero';
  /** GH-1226 S7: the arms this check runs on. Absent means every arm (today's behaviour for every existing check). A layer that exists on one renderer
   *  only (the node ground's height blend: a no-op on legacy) needs a different question per arm: `legacy` must move nothing, a node arm must move the frame,
   *  and the two never share a check. `checksForArm` is the one reader. */
  arms?: readonly GpuArm[];
  /** A `DEBUG_LAYERS` name (`packages/render/src/three/debug-layers.ts`). An
   *  unknown one THROWS in the page rather than reading as a dead layer. */
  layer: string;
  /** Fails when hiding the layer moves the mean absolute per-channel delta
   *  by LESS than this. */
  minMeanAbsChannelDelta: number;
  /** Fails when hiding the layer changes FEWER than this many pixels at
   *  pixelmatch's 0.1 threshold. */
  minDiffPixels: number;
  /** Sub-rectangle the toggle diff covers. Omitted means the scenario's own
   *  `region` -- which is the right default: a crop chosen to exclude
   *  real-time content is exactly as useful here as it is for the baseline
   *  comparison. `null` forces whole-frame even when the scenario crops. */
  region?: Region | null;
  /** An optional SECOND question about the same layer, asked from the same two
   *  photographs plus two more: not "is it there" but "is it a different TONE
   *  from the ground beneath it". See `ToneCollapseSpec`. */
  toneCheck?: ToneCollapseSpec;
  /** GH-1361: layers held HIDDEN while this check is asked (the gate hides them, re-takes the "shown" photograph, toggles `layer`,
   *  and restores them in reverse). For a check whose question is about one layer alone: the bloom ZERO check holds `glint` hidden,
   *  because the sun glint is the one deliberate HDR source in the quiet frames. */
  holdHidden?: readonly string[];
  /** GH-2170: REPORT-ONLY, and why. The check is asked and printed on every run, with what it WOULD read against its provisional
   *  floors, and votes on nothing (`evaluateLayerCheck` marks the verdict `gated: false`; the gate takes `votingFailures`). For a
   *  floor that must come from three CI readings no run has taken yet: a gated scenario does not go red on a guess meanwhile.
   *  The reason names what ends it (`baseline.test.ts` lists every report-only check by hand). */
  reportOnly?: string;
  /** Measured signal, sample size, and what the floor is a fraction OF.
   *  Printed on every run. */
  rationale: string;
}

/**
 * The tone-collapse ratio: proof that a layer's marks differ in COLOUR from
 * the surface they sit on, with no stored reference.
 *
 * WHY A SECOND SHAPE OF CHECK EXISTS AT ALL, measured rather than assumed. The
 * defect this whole gate was built for -- the stone-grain scatter no-op
 * (`671acdb`), where every fleck composites into its own tile's base tone --
 * is NOT an erasure, and the plain toggle floor above cannot see it. Before
 * `c38f770` the marks vanished; since the ground gained a photographic sand
 * tile they do not, because a flat base-toned mark still breaks a textured
 * surface. Re-injected into this tree and measured: hiding `scatter` on
 * `open-ground` moved 4610 px / 1.6858 clean against 4067 / 1.5393 defective
 * -- a 9% dip. Hiding it against the FLAT palette ground was barely better
 * (1.6239 vs 1.3923, 14%). No honest floor separates those, and a floor tight
 * enough to would be a golden number in disguise.
 *
 * What DOES separate them is a ratio of two footprints of the same layer:
 *
 *   over TEXTURED ground -- every mark shows, including one whose colour has
 *     collapsed into the ground's own tone, because a flat mark still flattens
 *     the texture under it;
 *   over FLAT ground (the `over` layers hidden: `ground-albedo`, the
 *     material's own 404 path, AND `macro`, since ground Task 5 -- a 404
 *     leaves the macro on, and scatter marks carry none) --
 *     only a mark that is genuinely a different tone shows at all.
 *
 * So the ratio flat/textured is "what fraction of this layer's marks are a
 * real tone difference rather than a hole in the texture", and it is 1.0 for a
 * healthy layer by construction. Measured PRE-LIT: 0.9306 / 0.9544 / 0.9377
 * clean on quiet / open-ground / relief, against 0.5927 / 0.6938 / 0.6359 with
 * the defect re-injected -- nothing between 0.70 and 0.93, so 0.8 sat in a gap
 * rather than on a fitted line, the same standard `tools/building_facing.py`'s
 * FRONT_MARGIN is held to.
 *
 * RE-MEASURED ON THE LIT RENDERER, 2026-09-15, and the answer is not uniform.
 * Clean 0.9301 / 0.9260 / 0.9935, defective 0.6692 / 0.7109 / **0.9186**. The
 * sun pushes the DEFECTIVE ratio up everywhere, because a lit mark differs
 * from lit ground by its own micro-relief shading even when its colour has
 * collapsed into the ground's -- and on `relief`, where every mark sits on a
 * shaded hillside, it pushes it clean past the floor. So two of the three
 * scenarios still discriminate this defect and `relief` does not; its floor is
 * deliberately NOT lowered into the 0.075 that would separate them, and its
 * own entry carries the account. Read each scenario's `toneCheck.rationale`
 * for its own pair rather than treating the three as one number.
 *
 * IT DEPENDS ON THE GROUND ACTUALLY BEING TEXTURED, and that is not a hidden
 * assumption: the same scenario's `ground-albedo` layer check proves the
 * texture contributes pixels, and if it ever stops the gate goes red there
 * first. Without a texture both footprints are the same set and the ratio is a
 * vacuous 1.0.
 */
export interface ToneCollapseSpec {
  /** The layers hidden TOGETHER to flatten the backdrop, in order (and put
   *  back in reverse) -- `['ground-albedo', 'macro']` in every case today.
   *  `ground-albedo` drives the six texture strengths to 0, the renderer's own
   *  fail-soft path rather than a synthetic state; `macro` (ground Task 5)
   *  takes the macro field's amplitude to 0 as well. Both are needed: scatter
   *  marks carry no macro, so over macro-shaded ground a mark whose colour has
   *  collapsed into its tile's tone still differs by the macro factor, and the
   *  671acdb no-op then PASSED this check (quiet 0.9328, open-ground 0.9675,
   *  measured with only `ground-albedo` hidden). `ground-albedo` alone is kept
   *  macro-free on purpose -- its own check means "the texture never arrived",
   *  and a 404 leaves the macro on. */
  over: readonly string[];
  /** Fails when the flat-ground footprint is smaller than this fraction of
   *  the textured-ground one. */
  minFootprintRatio: number;
  /** Measured clean and defective readings, with sample size. */
  rationale: string;
}

/** How a captured frame is compared against its stored baseline. */
export interface BaselineSpec {
  /** Sub-rectangle of the 1400x900 capture that the comparison covers, or
   *  `null` for the whole frame. Chosen so the region contains no content
   *  whose appearance depends on real (wall-clock) time -- see fact 1 above. */
  region: Region | null;
  /** Fails the scenario when the candidate differs from the baseline by more
   *  than this many pixels, at pixelmatch's 0.1 threshold, inside `region`. */
  maxDiffPixels: number;
  /** Fails the scenario when the mean absolute per-channel delta over every
   *  pixel of `region` exceeds this. THE primary metric -- see fact 2. */
  maxMeanAbsChannelDelta: number;
  /** `false` keeps the scenario captured and reported but out of the pass/fail
   *  decision, for a scene whose measured noise leaves no room for a
   *  threshold. Reported, never silently dropped. Omitted means gated -- a new
   *  entry has to opt OUT, which is the direction that fails loudly when
   *  someone forgets. */
  gated?: boolean;
  /** The reference-free half of this scenario's verdict: one entry per draw
   *  layer this framing is a good witness for. Empty (or absent) means this
   *  scenario judges nothing at all on a runner with no baseline, which is a
   *  choice to state rather than a default to fall into. */
  layerChecks?: readonly LayerCheckSpec[];
  /**
   * GH-2053: the never-seen FLOOR check (`fog-floor.ts`). Reads the frame at the tiles the page's own fog grid says are never seen and
   * asks that they sit at the floor and still clearly below seen ground. Reference-free, like `layerChecks`: it votes on a runner with no
   * baseline. Absent means the scenario asks nothing about the never-seen tier.
   */
  fogFloor?: FogFloorSpec;
  /**
   * Per-scenario budget for the zero-time repaint CONTROL, when this scenario
   * cannot meet the global hard zero. Absent means
   * `REPAINT_CONTROL_MAX_DIFF_PIXELS` / `REPAINT_CONTROL_MAX_MEAN_DELTA`,
   * which are 0 and stay 0.
   *
   * **This is deliberately NOT a widening of those constants**, and the
   * distinction is the whole reason it exists as a field. Their own comment
   * says a drifting control is "a bug to find rather than a number to widen --
   * widening it would silently loosen every layer floor below at the same
   * time". That is true of the constants and false of this: a value here
   * loosens ONE scenario's control and nothing else, and every other scenario
   * still has to be bit-identical.
   *
   * **NOTHING USES IT TODAY, and that is the outcome the field was for.**
   * `vehicle` was the only user, at 0 px / 0.00036, from 2026-09-10 until
   * 2026-09-18, when the drift behind it was found and fixed at the source
   * (`ThreeRenderer.updateVehicleAmbientFx` added the RAW frame delta to its
   * emission accumulators instead of the clamped one, so a long frame banked
   * seconds of exhaust that later frames spent one puff at a time, elapsed
   * time or not -- see that method's own "the ceiling is load-bearing"
   * section, and this file's `vehicle` entry for the numbers). All five
   * scenarios now meet the global hard zero.
   *
   * The field stays because the shape is still right for a scenario that
   * genuinely cannot be bit-identical, and because deleting it would lose the
   * argument above. A NEW user is a claim that needs the same treatment the
   * last one eventually got: the stopgap bought eight days and one red CI
   * run, not a resolution.
   */
  repaintControl?: { readonly maxDiffPixels: number; readonly maxMeanAbsChannelDelta: number };
  /** Provenance for both numbers, printed on every run so it travels with the
   *  result rather than only with this file. */
  rationale: string;
}

/** Per-scenario baseline configuration, keyed by `Scenario.id`.
 *
 *  Every threshold is calibrated against THIS scenario's own measured
 *  run-to-run noise on a fixed capture environment, never against another
 *  scenario's number and never widened to clear a failing run -- the same rule
 *  the retired `golden-diff-gate.ts`'s `SCENARIO_BUDGETS` stated and the same rule
 *  `tuning.ts` follows. The measurements are in
 *  `.superpowers/queue/golden-three-report.md`; the short form is in each
 *  `rationale`. */
/** A STATED PRECONDITION of every gated scenario below, alongside the frozen
 *  frame loop and the absolute `targetTick`: **the capture is taken with
 *  `renderer.selection.length === 0`, `renderer.hoverEntity === -1` and
 *  `renderer.rangeRingPreview === -1`**, so no range envelope is drawn in any
 *  baseline (shell Phase 2 Task 16), and no HP bar or selection ring either:
 *  since A4 (GH-186) a hover draws a bar and a selection draws a ring. The
 *  capture script now ASSERTS all three (`CAPTURE_PRECONDITION_STATEMENTS`). It
 *  holds today because no scenario selects anything and none parks the cursor
 *  over a friendly unit -- but the second half is not inert the way the first
 *  is: `main.ts`'s `updateHover` writes `rangeRingPreview` from `lastCursor`
 *  EVERY frame, and `lastCursor` starts at screen (0, 0), so a re-authored
 *  scenario that moves the pointer, or whose camera puts a living side-0 unit
 *  within half a tile of where the pointer happens to sit, silently adds a
 *  desaturated annulus to the frame. Re-check both when you add or re-frame a
 *  scenario; a preview ring is a legitimate picture, so a baseline blessed
 *  with one in it looks entirely correct. */
/** Look uplift L1 (GH-943), the `environment` layer checks: what they were measured with, written once. */
const L1_ENV =
  'Look uplift L1 (GH-943), measured 2 Nov 2026 with `tools/src/perf/relief-read-signal.ts --layers=environment` ' +
  '(`fogged` also `--layers=environment,fog,haze,units`): the gate\'s own capture, 3 fresh page loads per scenario, ' +
  'BIT-IDENTICAL across all three, repaint control 0 px / 0.0000 on every one, macOS host, SwiftShader (ANGLE, Vulkan, ' +
  'SwiftShader driver). Hiding `environment` strips the sky `envMap` from every unit, building and prop material ' +
  '(`EnvironmentRegistry.setEnabled`, a material-field write nothing per-frame re-asserts), so the frame is lit by the ' +
  'hemisphere and the sun alone. Floors are a third of the smallest of the three, rounded down. ';

/** Look uplift L2 (GH-943), the `graded` scenario's layer checks: what they were measured with, written once. */
const L2_GRADE =
  'Look uplift L2 (GH-943), measured 2 Nov 2026 with `tools/src/perf/relief-read-signal.ts --scenario=graded ' +
  '--layers=grade,units,environment`: the gate\'s own capture, 3 fresh page loads, BIT-IDENTICAL across all three, repaint ' +
  'control 0 px / 0.0000 on every one, macOS host, SwiftShader (ANGLE, Vulkan, SwiftShader driver). Floors are a third of the ' +
  'smallest of the three, rounded down. ';

/** Every floor below is ONE THIRD of this machine's measured signal, on both
 *  metrics, rounded down to a readable number.
 *
 *  Why a third, when the measurement carries almost no noise to leave room
 *  for -- ten of the eleven layer deltas below are BIT-IDENTICAL across five
 *  consecutive full-gate runs, to four decimal places, because the scene is
 *  frozen and the two photographs differ only by the toggle. (The eleventh is
 *  `vehicle`'s `units`, whose frame carries continuous dust and exhaust FX:
 *  27531-27536 px / 2.6776-2.6797, and the floor is a third of the
 *  smallest.) The floor's job
 *  is therefore not headroom; it is a statement about how much of a layer may
 *  disappear before the gate calls it gone. A third says "two thirds of this
 *  layer's contribution can vanish before this fails", which is loose enough
 *  that an ordinary art change does not turn every floor into a second
 *  baseline needing its own bless, and tight enough that both documented
 *  erasure defects (which drive their delta to zero, or near it) fail by a
 *  wide margin. Tightening it toward the signal would make this a golden
 *  number in disguise, which is the one thing a reference-free check must not
 *  become. */
/** The capture conditions every floor below was re-measured under, written
 *  once because all eleven share them, and written at all because a range
 *  with no conditions beside it is an anecdote (see fact 3 above).
 *
 *  The lit renderer moved every one of these signals, so every floor here is
 *  a fresh third of a fresh measurement rather than a carried-forward number
 *  -- the pre-lit reading is quoted in each entry so the size and DIRECTION
 *  of the move is on the record.
 *
 *  ONE FINDING MADE THE RE-MEASUREMENT POSSIBLE AT ALL, and it is the fourth
 *  instance of this file's own rule that a drifting number is a bug to find
 *  rather than a band to widen. With AO in the chain, the first post-bless
 *  run read `quiet` 20 px / 0.1021, `relief` 2 px / 0.1418 and `vehicle`
 *  57 px / 0.1051 against a baseline blessed from the SAME commit minutes
 *  earlier -- 25x to 35x the ceilings, on scenarios whose pre-lit noise was a
 *  literal zero -- while each scenario's own zero-time repaint control still
 *  read 0 px / 0.0000. Deterministic inside a process, random across
 *  processes: `GTAOPass.generateNoise` builds its Poisson-denoise texture
 *  from `new SimplexNoise()`, which defaults its random source to `Math`.
 *  `post-chain.ts` seeds it now (`AO_NOISE_SEED`), and the same three
 *  scenarios went back to 0 px / 0.0000 over five runs. Nothing in this file
 *  was widened for it. */
/**
 * Every figure in a `vignette` or `skirt` rationale below, and the conditions
 * it was taken under.
 */
const SHELL_P0 =
  'measured 2026-09-17 on the shell upgrade\'s Phase 0 Task 9 (a radial vignette after ' +
  'OutputPass, `packages/render/src/three/vignette-pass.ts`, and a ground skirt three map ' +
  'widths across beyond the boundary, `terrain/skirt.ts`), 3 consecutive full-gate runs on ' +
  'macOS 15 / M3 Pro, headless Chromium, software SwiftShader, frame loop frozen. Every figure ' +
  'below was bit-identical across the three, and the repaint control read 0 px / 0.0000 on both ' +
  'scenarios, so the whole delta is the layer. Floors are a third, rounded down. EVERY ONE OF ' +
  'THE FOUR WAS WATCHED GOING RED: with the vignette never handed to the post chain and the ' +
  'skirt never added to the scene -- the erasure defect, not a toggle a later restore can undo ' +
  '-- all four read 0 px / 0.0000 and FAIL. ';

const PRE_LIT =
  're-measured 2026-09-15 on the LIT renderer with the sun as a SIDE light (Phase 0: one sun at ' +
  'SUN_DIRECTION (-0.406, 0.819, 0.406) -- the rig azimuth 135 = the camera\'s LEFT, Task 16 -- ' +
  'a map-wide shadow box, half-resolution GTAO, sRGB/ACES output through OutputPass, SMAA, and ' +
  'fog as a depth-reading pass), 5 consecutive full-gate runs on macOS 15 / M3 Pro, headless ' +
  'Chromium, software SwiftShader, frame loop frozen. Bit-identical across the five for every ' +
  'layer check EXCEPT vehicle/units, whose own entry states its spread. Floors are a third of ' +
  'the SMALLEST of the five. ';

/**
 * Every figure in a `roads` or `macro` rationale below, and the conditions it
 * was taken under.
 */
const GROUND_T9 =
  'measured 2026-09-25 on ground Task 9 (the `roads` and `macro` debug layers, #226), 3 ' +
  'consecutive full-gate runs (`--scenario=quiet,open-ground,relief`) on macOS 15 / M3 Pro, ' +
  'headless Chromium, software SwiftShader, frame loop frozen. Every figure below was ' +
  'bit-identical across the three, and the repaint control read 0 px / 0.0000 on all three ' +
  'scenarios, so the whole delta is the layer. Floors are a third, rounded down. ';

/**
 * Every figure in an `aftermath` rationale below, and the conditions it was
 * taken under.
 */
const GROUND_T17 =
  'measured 2026-09-25 on the ground fix wave (I-2), after `aftermath` moved OFF the sandbox force: ' +
  'the showcase now anchors clear of it (`showcaseAnchor`, every site >= 10 tiles out) and the ' +
  'camera frames it at (34.5, 32), zoom 2.2, with no drone order. 23 consecutive full-gate runs ' +
  '(`--scenario=aftermath`, each its own fresh dev-server and browser process) on macOS 15 / M3 Pro, ' +
  'headless Chromium, software SwiftShader, frame loop frozen: every layer reading below was ' +
  'BIT-IDENTICAL across all 23, and the repaint control read 0 px / 0.0000 on every run. Task 17 ' +
  'measured these at the OLD framing (on the force, zoom 1) with a spread under 1% and blamed it on ' +
  '"process to process" -- the cause was animating mesh units and a live fight (a fireball and a ' +
  'missile streak over the marks) on the FRAME clock, which `step()` advances by a latched real ' +
  'frame time that differs per process (`smokeClockMs` 20715-20933 at the same tick). With nothing ' +
  'in frame on that clock the spread is gone. Floors are a third of the reading, rounded down. ';

/**
 * Every figure in a `kitted` rationale below, and the conditions it was taken
 * under. Measured through the GATE'S OWN capture code (`capture()`,
 * `rephotograph()`, `captureScript`, `REPAINT_SCRIPT`, `layerToggleScript`,
 * `computeDiff` at the gate's pixelmatch threshold, `launchCaptureBrowser`)
 * by `pnpm kit:capture -- --toggle`, never by `pnpm golden-baseline`, which a
 * branch must not run against a scenario it is about to ask CI to bless.
 */
const KIT_K8 =
  'measured 2026-10-07 on plan 3 Task 8 (GH-238 K8), all eight vehicles carrying their final kit ' +
  '(d68ffc50), by `pnpm kit:capture -- --toggle --port=5232`: 3 fresh page loads of the kitted URL ' +
  'per session, two sessions (one per layer below; for `units` the tool\'s toggled layer name was ' +
  'edited to `units` for that run and edited back), on macOS / M3 Pro, headless Chromium, ' +
  'SwiftShader -- the gate\'s own browser ("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device ' +
  '(LLVM 10.0.0)), SwiftShader driver)"), the same rasteriser family as CI\'s linux-x64-swiftshader ' +
  '(and floors are not per-environment: CLAUDE.md\'s visual-gate section records ANGLE/Metal, a ' +
  '230 px rasteriser difference against a stored baseline, moving the layer deltas under 2% bar ' +
  'one -- not re-measured for these two). Frame loop ' +
  'frozen, tick 140, repaint control 0 px / 0.0000 on all six. ';

/**
 * Ground plan 2, Task 11: every layer check on every gated scenario
 * re-measured once, after Tasks 5 (props), 7 (sway), 9 (haze) and 10 (the
 * dusk/tod flag) had all landed on top of whatever reading each check's own
 * floor was last set from -- exactly the situation a one-time re-measurement
 * exists to catch, since none of those four tasks re-ran every OTHER task's
 * checks when it landed. Three consecutive full-gate runs, `t11-r{1,2,3}`,
 * `--port=5195 --out-dir=.superpowers/ground2/t11-r<k>`, on macOS 15 / M3 Pro,
 * headless Chromium, software SwiftShader, frame loop frozen. Every reading
 * below was bit-identical across the three runs unless stated otherwise
 * (`vehicle`'s `units` read 29775/29774/29775, a 1-px spread already named as
 * this gate's one non-bit-identical check). Per the plan's own rule: a
 * reading within 5% of the one the floor was set from leaves the floor
 * unchanged; `decor` on `quiet` and `open-ground` moved enough (Tasks 5/7/9
 * all add shadow/lit interactions decor's own removal now also clears) that a
 * third of the new minimum sits above today's floor, so those two are raised,
 * per the named exception for decor. No check's reading fell below its own
 * floor -- nothing here is a stop.
 */
const GROUND_T11 =
  'GROUND TASK 11 (ground plan 2, 2026-09-28): re-measured once for the dusk capture task, after ' +
  'Tasks 5/7/9/10 landed on top of the reading this floor was last set from -- 3 consecutive ' +
  'full-gate runs (`t11-r{1,2,3}`, port 5195) on macOS 15 / M3 Pro, headless Chromium, software ' +
  'SwiftShader, frame loop frozen. ';

/** Look uplift L3 (GH-943), the `team-mask` layer check: what it was measured with, written once. */
const L3_MARK =
  'Look uplift L3 (GH-943), measured 2 Nov 2026 with `tools/src/perf/relief-read-signal.ts --layers=team-mask`: the gate\'s own ' +
  'capture, 3 fresh page loads, BIT-IDENTICAL across all three, on macOS / M3 Pro, headless Chromium, SwiftShader (ANGLE, Vulkan, ' +
  'SwiftShader driver). Hiding `team-mask` writes the one strength every hooked material shares to 0: the crisp roof recognition ' +
  'panel and the turret band (boxes tested on the object-space position, `units/team-mask.ts`) fall back to the bake. Floors are a ' +
  'third of the smallest run, rounded down. ';

/** GH-1361 slice 1, the `glint` layer check: what it was measured with, written once. */
const GH1361_GLINT =
  'GH-1361 slice 1 (the sun-glint lobe on unit glass and gunmetal, `units/sun-glint.ts`), measured 16 Nov 2026 with ' +
  '`tools/src/perf/relief-read-signal.ts --layers=glint,bloom`: the gate\'s own capture, 3 fresh page loads, BIT-IDENTICAL across all three, ' +
  'repaint control 0 px / 0.0000 on all three, macOS / M3 Pro, headless Chromium, SwiftShader (ANGLE, Vulkan, SwiftShader driver), ' +
  '1400x900, quality high. Hiding `glint` writes the shared gain to 0 (a flag `stepSunGlint` consults every frame): the HDR point on a ' +
  'lined-up barrel and its bloom halo fall away. Floors are a third of the smallest run, rounded down. ';

/*
 * GH-1837's `soft-depth` layer checks on `vehicle`, `kitted` and `graded` (PR 1870) are RETIRED by the lead's ruling of
 * 29 Nov 2026 (GH-1705 A1, PR 1856). On dev they read 1 px / 0.0007, 0 px / 0.0007 and 1 px / 0.0010. A1's FX alpha plus the
 * lobed smoke_puff (4701976c4) cut that to 0 px / 0.0002, 1 px / 0.0003 and 0 px / 0.0002 (ci.yml run 46164837155 attempt 2,
 * linux-x64-swiftshader), under the floors of 0.0002 / 0.0002 / 0.0003. A signal of 0.0002 is not worth gating. The soft-particle
 * witness is GH-1873's `soft-smoke` frame (PR 1878: 2641 px / 0.2290 on three CI readings). Until it lands, no soft-particle check
 * is gated.
 */

const BASELINES_DECLARED: Readonly<Record<string, BaselineSpec>> = {
  quiet: {
    // The camera sits on `town_center` while the sandbox force spawns at the
    // friendly anchor, so almost nothing in this framing is driven by
    // wall-clock time and the whole frame qualifies. What it covers is exactly
    // what the cross-backend gate could never judge: mesh buildings, mesh
    // decor trees and the mosque compound, none of which Pixi draws at all.
    //
    // RECALIBRATED after the frame-loop freeze. The bimodal 0-2 / 41 px noise
    // this entry used to describe was the rAF race, not a lazy asset load: the
    // screenshot was taken while `main.ts`'s `loop()` was still painting, so it
    // captured either the frame `step()` drew or a later one. With the loop
    // frozen (`FREEZE_FRAME_LOOP_STATEMENTS`) 73 full-gate runs across two
    // independent samples (24 + 49) read 0 or 1 differing pixels and
    // 0.0000-0.0001 -- unimodal, and 41x tighter on magnitude than before the
    // freeze. Thresholds are 40x the pixel maximum and 39x the magnitude one
    // (0.004 against a raw 0.000103).
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'environment',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.29,
        rationale:
          L1_ENV +
          'The town frame: buildings, props and decor take the sky. 69 px is under SUB_THRESHOLD_PX (100), so the pixel floor is 0 and the magnitude floor carries it. Measured 69 px / 0.8959; floor a third of that. ' +
          'WATCHED GOING RED: `EnvironmentRegistry.setEnabled` made a no-op reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'haze',
        minDiffPixels: 986,
        minMeanAbsChannelDelta: 0.2515,
        rationale:
          GROUND_T11 +
          'hiding `haze` moves 2959 px / 0.7545 here, bit-identical across r1-r3 -- identical to the ' +
          'reading the floor was set from. Unchanged. ' +
          'measured 2026-09-28 on ground plan 2, Task 9 (the dust haze, a term inside the fog-of-war pass: `haze.ts`, `fog-pass.ts`), ' +
          '3 consecutive full-gate runs (`t9-r{1,2,3}`) on macOS / M3 Pro, headless Chromium, software SwiftShader, frame loop ' +
          'frozen; bit-identical across the three, repaint control 0 px / 0.0000. Hiding `haze` drives `uHazeAmp` to 0, the ' +
          'haze term\'s own amplitude, and leaves the shroud and the off-map fade running (R-14). Floors are a third of the ' +
          'smallest reading, rounded down. ' +
          'On `quiet` (zoom 1, flat outskirts, reference level 0 so no low-lying term) it moves 2959 px / 0.7545: the top ' +
          'third of the frame, 0 at the focus plane and rising to 12% at +20 tiles; the lower half does not change at all. ' +
          'Floors 986 / 0.2515 (a third of 0.7545 is 0.2515 exactly in binary floating point). Falsified by removing the ' +
          '`setHaze` call (`uHazeFar` left at its default 0): 0 px / 0.0000, FAIL.',
      },
      {
        layer: 'scatter',
        // GH-2053 (the lead's ruling of 7 Dec 2026, option 1): 586 / 0.07 -> 162 / 0.0439. The never-seen floor (`fog-pass.ts`) lifts
        // ground nobody has scouted to a minimum, and on `quiet` the grain mesh sits on exactly that ground, so hiding it now moves
        // 486 px / 0.1319 where it moved 1758 / 0.2242 (D9) with no floor. That is by design, not a lost layer: the grain's contrast
        // under the floor is what the floor takes away. Three fresh readings of ci.yml run 47682769887 on head 51e6c1232 (attempts 1-3,
        // visual-scenes (1) jobs 146187394916, 146733914172 and 146745122685), bit-identical: 486 px / 0.1319. A third, rounded down:
        // 162 px, 0.0439. A soft knee that kept this floor at 586 was measured (slope 0.75: 655 px here, but luma 20.7 on the Tel Marum
        // witness against its 28.6 minimum) and cannot meet both, so the floor moved instead. No other threshold moved.
        minDiffPixels: 162,
        minMeanAbsChannelDelta: 0.0439,
        // GROUND TASK 11: hiding the grain mesh moves 1724 px / 0.2152 here, bit-identical across
        // r1-r3 -- 1.9% below the D9 1758/0.2242 reading the floor was set from. Within 5% (N-7
        // exempts scatter from the "never re-derive downward" stop in any case): floor unchanged.
        toneCheck: {
          over: ['ground-albedo', 'macro'],
          minFootprintRatio: 0.8,
          rationale:
            'GROUND TASK 11 (2026-09-28): footprint re-measures at 31057 / 28728 = 0.9250 on all 3 ' +
            'of r1-r3 (bit-identical), 0.09 points above D9\'s 0.9241 -- comfortably above 0.8, ratio ' +
            'floor unchanged (it never moves under N-7). ' +
            'D9 (ground plan 2, Task 2, 2026-09-27): after the grain trims (stone flecks halve ' +
            'from 3-7 a tile to 2-4, the earth disc retires), the tone footprint re-measures at ' +
            '31150 / 28785 = 0.9241 on all 3 of this task\'s re-derivation runs (bit-identical), ' +
            'comfortably above the 0.8 floor. The ratio floor does not move under N-7 -- only the ' +
            'toggle floor below does -- so 0.8 stays; re-derived under N-7, approved by the lead ' +
            'on 2026-09-27. ' +
            'the grain mesh covers 52767-52768 px of this frame over textured ground and 49082 px ' +
            'over the flat palette tone -- ratio 0.9301-0.9302 over the 5 side-light runs, the ' +
            'one-pixel spread being the only tone footprint in the gate that is not bit-identical ' +
            '(it was 53427 / 49830 = 0.9326 under the front-lit sun, and 8938 / 8318 = 0.9306 ' +
            'before the lights at all; the footprints grew when the scene gained a sun, because a ' +
            'lit mark differs from lit ground over its whole area, not only where the tone ' +
            'stepped). THE DEFECT WAS RE-MEASURED ON THIS RENDERER on 2026-09-15 and the 0.8 ' +
            'floor still separates: with the scatter no-op re-injected (the 671acdb composite, ' +
            'd9fd1c7 reverted by hand) this reads 50651 / 33898 = 0.6692, against a pre-lit ' +
            '8794 / 5212 = 0.5927. The sun moved the defective ratio UP by 0.077 -- exactly the ' +
            'direction predicted (a lit mark differs from lit ground by its own micro-relief ' +
            'shading even when its colour has collapsed into the ground tone) -- and the gap is ' +
            'now 0.67 to 0.93 rather than 0.59 to 0.93. Still a gap, not a fitted line. ' +
            'GROUND TASK 5 (2026-09-25: the control-map splat under the macro field; bit-identical over 3 full-gate runs for ground-albedo, 2 for the tone pairs): the backdrop is now `ground-albedo` + `macro` hidden ' +
            'together, and the footprints read 52200 / 48994 = 0.9386 clean and 49619 / 28646 = ' +
            '0.5773 with the no-op re-injected -- a wider gap than before the splat. With ' +
            '`ground-albedo` ALONE hidden the macro survived the flattening and the no-op read ' +
            '0.9328 and PASSED: scatter marks carry no macro, so a colour-collapsed mark still ' +
            'differed from macro-shaded ground. That is why `over` names both layers.',
        },
        rationale:
          PRE_LIT +
          'hiding the grain mesh moves 2105 px / 0.4032 here (2151 / 0.4168 under the front-lit ' +
          'sun, 1730 / 0.1318 before the lights at all). The side light cost this check 2% of its ' +
          'pixels and 3% of its magnitude, which is the smallest move of any check in the gate: ' +
          'the sun\'s Y stayed at 0.819, so the ground the marks sit on is lit exactly as it was ' +
          'and only the shading of the marks\' own micro-relief changed. The weakest of the three ' +
          'scatter witnesses -- this camera looks at a town, not at open ground -- which is why ' +
          'open-ground carries the same check at 1.7x the signal. ' +
          'D9 (ground plan 2, Task 2, 2026-09-27): after the grain trims, hiding the grain mesh ' +
          'moves 1758 px / 0.2242 here, bit-identical across 3 consecutive full-gate runs ' +
          '(r1-r3). Floor re-derived per N-7 as a third of the smallest of the three readings, ' +
          'rounded down: 586 px / 0.07, down from the pre-D9 700 px / 0.13 -- a fall, not a ' +
          'tightening, so it is kept rather than held at the higher pre-D9 number. Re-derived ' +
          'under N-7, approved by the lead on 2026-09-27.',
      },
      {
        layer: 'decor',
        // RAISED, ground plan 2 Task 11 (2026-09-28): 3500/0.25 -> 7274/0.4421. Hiding both decor
        // batches now moves 21823 px / 1.3264 here, bit-identical across r1-r3 -- more than double
        // the 10505/0.7573 this floor was set from. The growth is real, not noise: Task 5's prop
        // batch, Task 7's crown sway and Task 9's haze all landed on this scenario since, each
        // adding a shadow/lit interaction that hiding decor now also clears. A third of the new
        // minimum (21823/3 = 7274.33 -> 7274; 1.3264/3 = 0.44213 -> 0.4421) sits above today's
        // floor, so per the named exception ("the decor checks after the density, crowns and
        // props") the floor is raised rather than left. Never lowered, and this is not one:
        // 7274 > 3500, 0.4421 > 0.25.
        minDiffPixels: 7274,
        minMeanAbsChannelDelta: 0.4421,
        rationale:
          GROUND_T11 +
          'hiding both decor batches moves 21823 px / 1.3264 here, bit-identical across r1-r3. ' +
          'RAISED per the named exception: 3500/0.25 -> 7274/0.4421 (see the field comment above). ' +
          PRE_LIT +
          'hiding both decor batches moves 10505 px / 0.7573 here -- 2.9x the pre-lit 3576 / ' +
          '0.2919, because a tree now casts a shadow on the ground beside it and hiding the tree ' +
          'takes the shadow with it. The side light added 10% to the magnitude over the front-lit ' +
          '10424 / 0.6869 for the same reason the captures show: a tree\'s shadow now lands on ' +
          'open ground beside it instead of up-screen underneath its own canopy. The RE-CUT of ' +
          '2026-09-07 (from 4700 / 0.4 down to 1190 / ' +
          '0.097, when the project lead retired the olive from every arid map and the desert tree ' +
          'that replaced it drew a fifth of the canopy) is therefore superseded by a measurement ' +
          'rather than reversed: the art is the same, the light is new. Quiet is no longer the ' +
          'weakest decor witness -- open-ground is, at 1025 px. Erasing every decor object ' +
          '(decor-place.ts `familyFor` -> null) still takes this to 0 / 0.0000, and 3500 px now ' +
          'stands between that and a pass.',
      },
      {
        layer: 'props',
        minDiffPixels: 767,
        minMeanAbsChannelDelta: 0.0465,
        rationale:
          GROUND_T11 +
          'hiding the prop batch moves 2299 px / 0.1313 here, bit-identical across r1-r3 -- 0.13% ' +
          'below the 2302 px reading the floor was set from, 6.0% below on magnitude (0.1397). Both ' +
          'still 2.8x-3.0x the floor; within tolerance, unchanged. ' +
          'measured 2026-09-27 on ground plan 2, Task 5 (the one prop batch, `terrain/prop-mesh.ts`), ' +
          '3 consecutive runs (`--scenario=quiet,aftermath`) on macOS 15 / M3 Pro, headless Chromium, ' +
          'software SwiftShader, frame loop frozen; bit-identical across the three, repaint control ' +
          '0 px / 0.0000. Floors are a third of the smallest reading, rounded down. ' +
          'hiding the prop batch moves 2307 px / 0.1404 here, with all 18 of the map\'s placed props ' +
          'projecting inside the frame (water tanks and dishes in the yards, a jersey barrier and a ' +
          'wrecked car by the crossroads, tyre piles). A small magnitude over a wide spread: every ' +
          'prop is a few dozen pixels at zoom 1, most of them beside a building that already owns ' +
          'the ground around it. `decor` does not hide props (`debug-layers.ts`), so this is the ' +
          'props\' own witness. Falsified by making `composeTerrain` place no props ' +
          '(`propPlacements: []`, the pure tests untouched): 0 px / 0.0000, FAIL. ' +
          'RE-DERIVED 2026-09-28 after the lead\'s two answers to Task 5 (SCATTER_DENSITY 0.75; the ' +
          'tyre pile\'s `rubber` lifted one palette step, #14150F -> #23241F): 2302 px / 0.1400 on 3 ' +
          'bit-identical runs, so the floor is 767 / 0.0466 (was 769 / 0.0468) -- lower by two ' +
          'pixels, because a lighter tyre sits nearer the ground tone, re-derived on the lead\'s word. ' +
          'RE-DERIVED AGAIN 2026-09-28 (Task 7, carried item) after the lead\'s third answer, "Use the ' +
          'dark-grey \'gunmetal\' ramp": `rubber` is gunmetal[3] alone, #23241F -> #363B39. 2302 px / ' +
          '0.1397 on 3 bit-identical runs (`t7a-r{1,2,3}`), so the floor is 767 / 0.0465 (was 767 / ' +
          '0.0466): the pixel floor holds, the magnitude floor drops 0.0001 because a grey tyre sits ' +
          'nearer the sand it lies on than a black one did. 151 px of the frame change between the two ' +
          'tones; their mean moves from RGB 6.8/6.1/4.2 to 9.3/9.1/6.8 through ACES.',
      },
      {
        layer: 'wind',
        minDiffPixels: 406,
        minMeanAbsChannelDelta: 0.0284,
        rationale:
          GROUND_T11 +
          'hiding `wind` moves 933 px / 0.0712 here, bit-identical across r1-r3 -- 23% below the ' +
          '1218/0.0853 reading the floor was set from. Task 9\'s haze landed on this scenario since ' +
          'and plausibly softens the contrast a sway diff is detected against; still 2.3x-2.5x the ' +
          'floor, so unchanged rather than lowered (floors are minimums, never lowered on a fall). ' +
          'measured 2026-09-28 on ground plan 2, Task 7 (the crowns sway on sim time, `terrain/sway.ts`), ' +
          '3 consecutive runs (`--scenario=quiet`, `t7-r{1,2,3}`) on macOS / M3 Pro, headless Chromium, ' +
          'software SwiftShader, frame loop frozen; bit-identical across the three (the three captures ' +
          'are byte-equal files), repaint control 0 px / 0.0000. Hiding `wind` drives `uSwayAmp` to 0, ' +
          'so every foliage vertex stands at rest at the SAME tick: 1218 px / 0.0853 each run, the olive ' +
          'crowns in the frame changing from edge to edge (the crown is faceted, so a lean of up to ~2 px ' +
          'reshades its whole face, not just its rim); trunks and cast shadows do not move. Floors are a ' +
          'third of the smallest reading, rounded down: 406 / 0.0284. It repeats because the sway clock ' +
          'is `presentationSimMs(tickCount, alpha)`, not accumulated frame time: tick 200 is t = 10.0 s ' +
          'on every run. Falsified by initialising `uSwayAmp` to 0 in `ThreeRenderer` (the crowns never ' +
          'sway): 0 px / 0.0000, FAIL.',
      },
      {
        layer: 'ground-albedo',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.34,
        rationale:
          GROUND_T11 +
          'driving the six strengths to 0 moves 8 px / 0.8667 here, bit-identical across r1-r3 -- ' +
          '16% below the 51/1.0316 magnitude reading the floor was set from, still 2.5x the 0.34 ' +
          'floor. Pixel count stays sub-threshold either way (`minDiffPixels` is 0). Unchanged. ' +
          PRE_LIT +
          'driving the six ground texture strengths to 0 -- the material\'s own 404 path -- moves ' +
          '51 px / 1.0316 here, against 29 px / 1.0883 under the front-lit sun and a pre-lit 2861 ' +
          'px / 0.9137. THE PIXEL COUNT COLLAPSED AND ' +
          'THE MAGNITUDE DID NOT, and that is the shape of the whole gate rather than a fault: ' +
          'under one sun the albedo ratio field shifts a wide area by a fraction of a level, ' +
          'which is under pixelmatch\'s 0.1 perceptual threshold everywhere and over it almost ' +
          'nowhere. A third of 51 px is not a floor, it is a coin toss, so `minDiffPixels` is 0 ' +
          'here for exactly the reason `LayerCheckSpec` gives for allowing it -- the contribution ' +
          'is sub-threshold and the magnitude is the whole check. A texture that never arrives ' +
          'still reads 0.0000 and still fails. If a future environment reads a big pixel count ' +
          'here, that is a rasteriser difference worth understanding, not a floor worth raising. ' +
          'GROUND TASK 5 (2026-09-25: the control-map splat under the macro field; bit-identical over 3 full-gate runs for ground-albedo, 2 for the tone pairs): 26 px / 0.9531. The hide drives the six strengths ONLY -- ' +
          'the macro field stays on, as it does on a real 404 -- so this delta is still the ' +
          'tiles\' own contribution. Falsified by making every tile top ignore the control map ' +
          '(the splat\'s `rlTop` step moved past -1): 0 px / 0.0537, FAIL; the residue is the ' +
          'road\'s per-vertex slot, which that mutation does not reach.',
      },
      {
        layer: 'roads',
        minDiffPixels: 62,
        minMeanAbsChannelDelta: 0.156,
        // GROUND TASK 11 FINDING (2026-09-28, not a stop): driving `uRoadOn` to 0 now moves 76 px /
        // 0.4577 here, bit-identical across r1-r3. The pixel count fell 59% from the 187 the floor
        // was set from (0.4577 is within 5% on magnitude) -- still above the 62-px floor, but the
        // margin the floor was designed with (3.0x) has eroded to 1.2x. Reported to the lead rather
        // than acted on: it still passes, so it is not the "fell below the floor" stop, and roads is
        // not in the decor/scatter exception this task is authorised to raise. Worth a look if
        // anything else touches ground contrast or the haze low-ground term before this is next
        // re-measured. Not lowered or raised; left at 62/0.156.
        rationale:
          GROUND_T11 +
          'hiding `roads` moves 76 px / 0.4577 here, bit-identical across r1-r3 -- see the FINDING ' +
          'comment above the field. ' +
          GROUND_T9 +
          'driving `uRoadOn` to 0 -- the procedural road (#226) gone whole: its packed surface ' +
          'tone, the bleached shoulder, both wheel ruts and the knoll-image grain, with the ' +
          'ground it was painted over showing through -- moves 187 px / 0.4680 here, identical on ' +
          'all three runs. Floor a third, rounded down: 62 px / 0.156. This framing is the ' +
          'outskirts crossroads, and an exact (unthresholded) compare of the two photographs ' +
          'changes 66343 px inside x[275,1043] y[245,623] -- the crossroads and nothing else. ' +
          'The pixelmatch count is small against that because the road tone and the ground ' +
          'beside it are one or two palette steps apart, which is why the magnitude is the ' +
          'primary floor. It measures the ROAD, not its texture: the ruts\' breakup reads the ' +
          'knoll image\'s luminance even at grain gain 0 (Task 6 review, advisory C), so ' +
          '`ground-albedo` hidden still leaves the road and broken ruts on screen, but every ' +
          'road band -- ruts included -- is multiplied by `uRoadOn`. Falsified by baking control ' +
          'B\'s road distance (B.g) to 255 in `buildControlMap`, so no tile is within range of a ' +
          'road: 0 px / 0.0000, FAIL on both floors.',
      },
      {
        layer: 'macro',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.1599,
        rationale:
          GROUND_T11 +
          'driving the macro amplitude to 0 moves 2 px / 0.4493 here, bit-identical across r1-r3 -- ' +
          '6.4% below the 0.4798 reading the floor was set from, still 2.8x the floor. Unchanged. ' +
          GROUND_T9 +
          'driving the macro field\'s amplitude to 0 moves 6 px / 0.4798 here, identical on all ' +
          'three runs. Floor a third of the magnitude, rounded down: 0.1599. SIX pixels is not ' +
          'a count a third can be taken of, so `minDiffPixels` is 0 for the reason ' +
          '`LayerCheckSpec` allows it, exactly as `ground-albedo` here: the field is a +/-7% ' +
          'luminance ratio over a 12-tile period, so removing it shifts a wide area smoothly ' +
          'and stays under pixelmatch\'s 0.1 threshold almost everywhere. F-18: the pure ' +
          '`buildMacroField(48, 48)` predicts mean |m| 0.253 over this frame\'s 1198-tile ' +
          'footprint (0.251 per pixel), above the 0.2 the ruling asks for. Not in the plan\'s ' +
          'list (open-ground and relief); declared here because relief FAILED the F-18 test ' +
          'and this is the second witness that passed it, on a second map. Falsified by ' +
          'initialising `uMacroAmp` to 0 in `groundUniforms()`: 0 px / 0.0000, FAIL.',
      },
      {
        layer: 'buildings',
        minDiffPixels: 72000,
        minMeanAbsChannelDelta: 3.5,
        rationale:
          GROUND_T11 +
          'hiding buildings moves 218480 px / 10.4909 here, bit-identical across r1-r3 -- within 1% ' +
          'of the 216469/10.6308 reading the floor was set from. Unchanged. ' +
          PRE_LIT +
          'hiding structure boxes, mesh building clones and billboard structure instancers moves ' +
          '216469 px / 10.6308 here, against 122262 / 7.4369 under the front-lit sun and a pre-lit ' +
          '28026 / 1.4580 -- 7.7x and 7.3x the pre-lit figures. THE SIDE LIGHT NEARLY DOUBLED THIS ' +
          'CHECK (+77% pixels, +43% magnitude) and the captures say why: a box-shaped caster\'s ' +
          'shadow used to fall straight up-screen, inside its own silhouette, so hiding a building ' +
          'removed almost nothing but the building; it now lands on the ground BESIDE it, so ' +
          'hiding a building clears a large patch of lit street as well. The largest signal in the ' +
          'gate by a wide margin. Only this scenario and vehicle frame a ' +
          'building at all; open-ground and relief read a literal 0 and therefore do not declare ' +
          'it.',
      },
      {
        layer: 'vignette',
        minDiffPixels: 6800,
        minMeanAbsChannelDelta: 0.73,
        rationale:
          GROUND_T11 +
          'switching vignette off moves 19211 px / 2.1470 here, bit-identical across r1-r3 -- 6.7% ' +
          'below the 20583 px reading the floor was set from (magnitude within 5%), still 2.8x the ' +
          'floor. Unchanged. ' +
          SHELL_P0 +
          'switching the corner vignette off moves 20583 px / 2.1920 here. It is the weaker of ' +
          'the two vignette witnesses because this camera looks at a town from close in, so most ' +
          'of the frame sits inside the untouched radius; relief carries the same check at 2.9x ' +
          'the pixels. Turning the pass off at construction -- the falsification -- takes it to ' +
          '0 px / 0.0000 and fails both floors.',
      },
      {
        layer: 'skirt',
        minDiffPixels: 7100,
        minMeanAbsChannelDelta: 0.28,
        rationale:
          GROUND_T11 +
          'hiding the skirt moves 21550 px / 0.8449 here, bit-identical across r1-r3 -- within 1% ' +
          'of the 21455/0.8442 reading the floor was set from. Unchanged. ' +
          SHELL_P0 +
          'hiding the ground beyond the map moves 21455 px / 0.8442 here. The magnitude is small ' +
          'against the pixel count and that is the shape of the layer rather than a weak signal: ' +
          'the skirt is uniformly shrouded ground, so every pixel it owns moves by the same ' +
          'modest step from the background tone, where a building moves a few pixels a long way. ' +
          'Hiding the mesh takes it to 0 px / 0.0000. Only a framing whose viewport reaches past ' +
          'the map edge can see it at all: open-ground\'s crop reads a literal 0 px / 0.0000 and ' +
          'therefore does not declare it.',
      },
    ],
    rationale:
      'whole frame, no units in shot. Noise 0-1 px / 0.0000-0.0001 pooled over 73 gate runs in two ' +
      'samples (24 + 49; macOS SwiftShader, frame loop frozen) BEFORE the lit renderer, and ' +
      're-measured at a literal 0 px / 0.0000 over 5 runs against the 2026-09-14 baseline once the ' +
      'AO noise texture was seeded (see PRE_LIT), and again at 0 px / 0.0000 over 5 runs against ' +
      'the 2026-09-15 side-light baseline. The thresholds are therefore UNCHANGED: the noise ' +
      'model held, which is why nothing here was widened for the relight. The re-injected scatter ' +
      'defect read 14 px / 0.0470 pre-lit -- 12x over the magnitude threshold -- and has not been ' +
      're-taken since.',
  },
  'open-ground': {
    // The crop the retired `groundTextureCheck` used, kept for its own reason:
    // it was confirmed unit-free and HUD-free at this scenario's exact
    // framing. Whole-frame here is NOT usable -- sandbox infantry stand in the
    // top-left of the shot and their rigged idle clip advances on wall-clock
    // time, giving 879-1762 differing pixels / 0.087-0.154 run to run even
    // with the tick pinned. Inside the crop the same six captures are
    // bit-identical: 0 px / 0.0000.
    //
    // THIS CROP SITS INSIDE THE VIGNETTE'S FALL-OFF SINCE 2026-09-17, AND IT
    // STAYS WHERE IT IS. The crop's far corner IS the frame's bottom-right
    // corner, so `vignette-pass.ts` darkens it by up to 48.6%; toggling that
    // pass moves 8309 px / 4.0929 inside this crop. Task 9's brief asked for
    // the crop to be moved toward the centre (x:700, y:350, same size) if
    // that number cleared this scenario's own 0.02 magnitude threshold, and
    // it clears it by 200x -- so the move was MEASURED rather than made, and
    // the measurement says do not make it. At the candidate crop, hiding
    // `units` moves 229 px / 0.1943, where at this one it moves a literal
    // 0 px / 0.0000: the candidate contains animating rigged infantry, and
    // being unit-free is the entire reason this crop exists. The 0.02 is a
    // ceiling on RUN-TO-RUN NOISE in a like-for-like baseline diff, not a
    // budget for a deterministic change -- the vignette is a pure function of
    // uv, contributes no noise at all, and is inside the baseline once it is
    // blessed, after which the diff is 0 again. What it does cost is a little
    // of the other checks' signal, and that was measured too: scatter
    // 1.6088 -> 1.5825, ground-albedo 2.6616 -> 2.5622, decor 0.646 ->
    // 0.6444, all 1-4% and all still far above their own floors.
    region: { x: 950, y: 500, w: 450, h: 400 },
    // Tightened from 60 / 0.050 once 24 consecutive runs read a literal zero
    // inside the crop, and re-measured since at a literal zero over 49 more
    // (73 runs in total, two samples). Still above the 25 px / 0.0131 a
    // different GL backend costs on this crop -- that number is a deliberate
    // cushion, not the calibration basis, since baselines are env-keyed and a
    // backend change should be a re-bless rather than a red run.
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.02,
    layerChecks: [
      {
        layer: 'environment',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.027,
        rationale:
          L1_ENV +
          'Open ground at zoom 3: only a few props and decor stand in it, so the signal is small by nature (the ground itself takes no environment). 4 px is under SUB_THRESHOLD_PX (100), so the pixel floor is 0 and the magnitude floor carries it. Measured 4 px / 0.0814; floor a third of that. ' +
          'WATCHED GOING RED: `EnvironmentRegistry.setEnabled` made a no-op reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'scatter',
        // GROUND TASK 11: hiding the grain mesh moves 3476 px / 1.4088 inside this crop,
        // bit-identical across r1-r3 -- within 0.1% of D9's 3479/1.4086. Unchanged.
        minDiffPixels: 1159,
        minMeanAbsChannelDelta: 0.46,
        toneCheck: {
          over: ['ground-albedo', 'macro'],
          minFootprintRatio: 0.8,
          rationale:
            'GROUND TASK 11 (2026-09-28): footprint re-measures at 8191 / 7790 = 0.9510 on all 3 of ' +
            'r1-r3 (bit-identical), close to D9\'s 0.9569 -- comfortably above 0.8, ratio floor ' +
            'unchanged (never moves under N-7). ' +
            'D9 (ground plan 2, Task 2, 2026-09-27): after the grain trims, the tone footprint ' +
            're-measures at 8149 / 7798 = 0.9569 on all 3 of this task\'s re-derivation runs ' +
            '(bit-identical), above the 0.8 floor with more headroom than before the trims (the ' +
            'flecks that survive keep the composite-order gap this check reads). The ratio floor ' +
            'does not move under N-7 -- only the toggle floor below does -- so 0.8 stays; ' +
            're-derived under N-7, approved by the lead on 2026-09-27. ' +
            'the grain mesh covers 10170 px of this crop over textured ground and 9417 px over ' +
            'the flat palette tone -- ratio 0.9260, identical on the 5 side-light runs (10254 / ' +
            '9487 = 0.9252 under the front-lit sun; 8967 / 8558 = 0.9544 before the lights). THE ' +
            'DEFECT WAS RE-MEASURED ON THIS RENDERER on 2026-09-15 and the 0.8 floor still ' +
            'separates, but this is the TIGHTEST pair in the gate from BOTH sides: re-injected ' +
            '(the 671acdb composite) it reads 9948 / 7072 = 0.7109, against a pre-lit 8912 / ' +
            '6183 = 0.6938. The clean ratio fell 0.03 toward the floor when the lights landed ' +
            'and the defective one rose 0.02 toward it, leaving 0.71 to 0.93 -- 0.09 of headroom ' +
            'below and 0.13 above. Re-measure this entry first if anything about the ground ' +
            'texture, the sun or the scatter composites changes again. ' +
            'GROUND TASK 5 (2026-09-25: the control-map splat under the macro field; bit-identical over 3 full-gate runs for ground-albedo, 2 for the tone pairs): with `ground-albedo` + `macro` hidden together it reads ' +
            '10057 / 9422 = 0.9369 clean and 9922 / 6474 = 0.6525 with the no-op -- 0.15 of ' +
            'headroom below and 0.14 above, no longer the tightest pair. With `ground-albedo` ' +
            'alone hidden the no-op read 0.9675 and PASSED (the macro survived the flattening).',
        },
        rationale:
          PRE_LIT +
          'hiding the grain mesh moves 3615 px / 1.6088 inside this crop, against a pre-lit 4610 ' +
          'px / 1.6858 -- the one signal in the gate that went DOWN, and only on the pixel count: ' +
          'this crop is bare ground at zoom 3, so the marks had nothing but ground to differ from ' +
          'already and the sun shades mark and ground together. The side light moved it by one ' +
          'part in a thousand (3615 / 1.6071 front-lit, the same 3615 pixels), because this ' +
          'crop holds no vertical face for an azimuth to change. Still the strongest scatter ' +
          'witness on magnitude, which is what the crop was chosen for. ' +
          'D9 (ground plan 2, Task 2, 2026-09-27): after the grain trims, hiding the grain mesh ' +
          'moves 3479 px / 1.4086 here, bit-identical across 3 consecutive full-gate runs ' +
          '(r1-r3). Floor re-derived per N-7 as a third of the smallest of the three readings, ' +
          'rounded down: 1159 px / 0.46, down from the pre-D9 1200 px / 0.53 -- a fall, kept as ' +
          'such. Re-derived under N-7, approved by the lead on 2026-09-27.',
      },
      {
        layer: 'macro',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.2924,
        rationale:
          GROUND_T11 +
          'driving the macro amplitude to 0 moves 1 px / 0.8905 inside this crop, bit-identical ' +
          'across r1-r3 -- within 2% of the 0.8773 reading the floor was set from. Unchanged. ' +
          GROUND_T9 +
          'driving the macro field\'s amplitude to 0 moves 0 px / 0.8773 inside this crop, ' +
          'identical on all three runs. Floor a third of the magnitude, rounded down: 0.2924. ' +
          'ZERO pixels: the whole contribution is under pixelmatch\'s 0.1 threshold, so ' +
          '`minDiffPixels` is 0 and the magnitude is the check, as on quiet. The strongest ' +
          'macro witness in the gate. F-18: the pure `buildMacroField(48, 48)` predicts mean ' +
          '|m| 0.381 over this crop\'s 35-tile footprint (0.344 per pixel), above 0.2 -- a ' +
          '450x400 crop at zoom 3 spans about six tiles of a 12-tile-period field, and here it ' +
          'sits on a lobe rather than a zero crossing. Falsified by initialising `uMacroAmp` to ' +
          '0 in `groundUniforms()`: 0 px / 0.0000, FAIL.',
      },
      {
        layer: 'decor',
        // RAISED, ground plan 2 Task 11 (2026-09-28): 340/0.21 -> 384/0.2388. Hiding both decor
        // batches now moves 1154 px / 0.7165 inside this crop, bit-identical across r1-r3 -- up
        // 12.6% on pixels and 10.9% on magnitude from the 1025/0.6460 this floor was set from (the
        // same Task 5/7/9 growth as `quiet`'s decor check, on the smaller of the two signals). A
        // third of the new minimum (1154/3 = 384.67 -> 384; 0.7165/3 = 0.238833 -> 0.2388) sits
        // above today's floor, so per the named exception it is raised: 384 > 340, 0.2388 > 0.21.
        minDiffPixels: 384,
        minMeanAbsChannelDelta: 0.2388,
        rationale:
          GROUND_T11 +
          'hiding both decor batches moves 1154 px / 0.7165 inside this crop, bit-identical across ' +
          'r1-r3. RAISED per the named exception: 340/0.21 -> 384/0.2388 (see the field comment). ' +
          PRE_LIT +
          'hiding both decor batches moves 1025 px / 0.6460 inside this crop, against 958 px / ' +
          '0.5393 under the front-lit sun and a pre-lit 915 ' +
          'px / 0.4583 -- the side light bought 7% more pixels and 20% more magnitude, because a ' +
          'shrub\'s shadow now falls on ground the crop can see. The smallest decor signal of the ' +
          'three, and kept anyway: it is the only ' +
          'decor check on `tutorial_ground`, and a decor fault that spared the other two maps ' +
          'would otherwise be invisible.',
      },
      {
        layer: 'ground-albedo',
        minDiffPixels: 150,
        minMeanAbsChannelDelta: 0.88,
        rationale:
          GROUND_T11 +
          'driving the six strengths to 0 moves 198 px / 2.4538 inside this crop, bit-identical ' +
          'across r1-r3 -- consistent with Ground Task 5\'s 196/2.4182 recorded reading, comfortably ' +
          'above 150/0.88. Unchanged. ' +
          PRE_LIT +
          'driving the six ground texture strengths to 0 moves 470 px / 2.6616 inside this crop ' +
          '(472 / 2.6658 under the front-lit sun -- this crop holds no vertical face, so the ' +
          'azimuth barely reaches it), against a pre-lit 6840 px / 6.9094. Both halves fell, and ' +
          'the reason is the same one ' +
          'that collapsed quiet\'s pixel count to 51: the albedo is a RATIO field, and under one ' +
          'sun removing it shifts a wide area smoothly instead of stepping it between palette ' +
          'tones. This is still the largest ground-albedo signal in the gate and the only one ' +
          'whose pixel count is worth a floor at all. ' +
          'THE FLOOR IS A THIRD OF THIS MEASUREMENT, which was a change of policy when the lights ' +
          'landed: the entry before that deliberately kept a third of the OLDER five-slot signal, ' +
          'because the extra headroom came from 35 `n` knoll tiles that someone might edit away. ' +
          'That argument did not survive the relight -- the 2.66 here is the sand and road over ' +
          'the whole crop, not the knolls, and holding a 1.84 floor against a 2.66 signal would ' +
          'leave only 31% of headroom on the metric this check actually rests on. ' +
          'GROUND TASK 5 (2026-09-25: the control-map splat under the macro field; bit-identical over 3 full-gate runs for ground-albedo, 2 for the tone pairs): 196 px / 2.4182. The hide drives the six strengths ONLY -- ' +
          'the macro stays on, as on a real 404 -- so that is the tiles\' contribution with the ' +
          'macro\'s own removed, and the PIXEL margin is now about 1.3x the 150 px floor ' +
          '(magnitude 2.7x). Recorded, not re-floored. Falsified by making every tile top ' +
          'ignore the control map: 0 px / 0.0000, FAIL.',
      },
    ],
    rationale:
      'unit-free ground crop (the region the retired groundTextureCheck used). Noise 0 px / 0.0000 over 73 gate ' +
      'runs in two samples (24 + 49) before the lit renderer, a literal 0 px / 0.0000 again ' +
      'over 5 runs against the 2026-09-14 baseline, and 0 px / 0.0000 over 5 more against the ' +
      '2026-09-15 side-light baseline -- so no headroom multiple exists, and these ' +
      'thresholds are unchanged. A different GL backend on the same machine moved it to 25 px / ' +
      '0.0131, which is the cushion these thresholds sit above rather than their calibration ' +
      'basis. The re-injected scatter defect read 0 px / 0.3519 pre-lit -- 17x over the threshold ' +
      'on meanAbsChannelDelta and literally invisible to the pixel count. This is the scenario ' +
      'that discriminates the defect cross-backend measured 1.945%-vs-1.937% on. ' +
      'Shell Phase 2 Task 10 (the minimap becomes a control) put the minimap box and its ' +
      'hostile/neutral side dots inside this crop -- it sits at the frame\'s bottom-right corner, ' +
      'same as the minimap. A red here after that landing is the expected bless, not new noise: ' +
      'check the diff picture before touching a threshold.',
  },
  vehicle: {
    // Whole frame: the vehicles' own dust and exhaust are the only real-time
    // content. Cropping them out would remove the only mesh VEHICLES the gate
    // ever looks at, so the noise is paid here rather than dodged.
    //
    // THIS ENTRY'S OLD NUMBERS WERE THE BEST CASE, NOT THE SPREAD, and it made
    // the scenario false-red 28% of the time on an unmodified tree: an
    // independent 18-run sample measured 45-1549 px / 0.0110-0.1299, strongly
    // bimodal (13 runs low, 5 runs 1164-1549), where this file had recorded
    // 78-133 px / 0.0136-0.0170. The cause was not a lazy load and not a
    // settling race in the renderer: the app's rAF loop kept ticking and
    // repainting between `page.evaluate(captureScript)` and
    // `page.screenshot()`, so the picture was whichever frame in the tick
    // 140-168 window the compositor held -- confirmed by reading
    // `sim.tickCount` after the screenshot on 20 runs and getting 167-171
    // every time against a script that returned 140.
    //
    // Freezing the frame loop (`FREEZE_FRAME_LOOP_STATEMENTS`) removed the
    // race, not merely narrowed it. The shape of what is left is unimodal and
    // that is the substantive claim; the RANGE below is a pooled figure, and
    // the first version of this comment got that wrong the same way the
    // pre-freeze one did.
    //
    // THE 5-101 px / 0.0029-0.0058 THIS ENTRY USED TO RECORD WAS ONE SAMPLE'S
    // BEST CASE. It came from 24 runs. An independent 21-run sample on the same
    // machine, same rasteriser, same clean tree measured 15-157 px /
    // 0.0033-0.0069 -- two runs above that pixel maximum and three above that
    // magnitude maximum. A third sample taken while writing this, 49 runs in
    // two batches (35 + 14), each run its own Node and Chromium process, read
    // 8-92 px / 0.0031-0.0060, mean 48 px, largest internal pixel gap 9 --
    // still one continuous mode, still no second cluster.
    //
    // So the recorded range was the UNION of all three samples on this machine,
    // 94 runs: 5-157 px / 0.0029-0.0069 -- a macOS figure from BEFORE c0044ff6,
    // retired below. It is kept as history, and 300 px / 0.02 were calibrated
    // against it (1.9x and 2.9x).
    //
    // RE-DERIVED 2026-10-25 (GH-803): 300 px / 0.02 -> 40 px / 0.004. The
    // sample is CI's own, `linux-x64-swiftshader`, every `ci.yml` `visual` job
    // and nightly `visual-baseline-nightly` run whose log could be read, from
    // 2026-10-12 to 2026-10-24: 217 runs, read off the `[golden-diff] ...
    // vehicle.png vs` block of each log (differing pixels, pixels not
    // bit-identical, mean |channel delta|, max |channel delta|).
    //   - 200 of the 217 read a literal 0 px / 0 not bit-identical / 0.0000 /
    //     max 0. That includes ALL 34 runs against the current baseline (the
    //     PR 788 bless, `2b8a00e`, blessed 2026-10-23T15:58Z): 39985245927
    //     39985604114 39986052250 39998898888 40069340413 40071684971
    //     40076388855 (nightly) 40109303501 40109333962 40109337528 40109342236
    //     40109859496 40109943524 40110421933 40112067082 40112180916
    //     40112222329 40112566752 40112696474 40114283706 40114441269
    //     40117051197 40118444565 40118487281 40120054319 40121310302
    //     40121496688 40123993760 40124229179 40134175602 40135341229
    //     40135576919 40135703865 40137507901. Three runs started after
    //     18ff0bab were still in progress when this was collected and are not
    //     counted.
    //   - The other 17 are NOT noise: they are 7 distinct readings, each one
    //     the footprint of a render change that was then blessed, and every
    //     reading that repeated did so to the pixel on separate runner VMs.
    //       781 px / 0.0805 x6 and 817 px / 0.0994 x1 (baseline 97bc171; view-fitted shadows, PR 772);
    //       43 px / 0.0202 x2 (baseline 3ea821c; the unit-surface pass on a PR branch);
    //       639 px / 0.3130 x4 and 702 px / 0.3163 x1 (baseline 3ea821c; quarter-resolution GTAO, PR 786);
    //       36 px / 0.0203 x2 (baseline 6755f22; per-surface roughness, PR 788);
    //       5279 px / 0.2134 x1 (baseline 05492a6; nightly 38871126710, 16 Oct, next bless PR 685).
    //     Run ids: 39925433274 39933729532 39935307799 39935619722
    //     39936659302 39943109985 (781); 39941297093 (817); 39966375244
    //     39976495459 (43); 39972891061 39977994337 39978272894 39981371451
    //     (639); 39979793693 (702); 39982578512 39982953538 (36); 38871126710
    //     (5279).
    //   So the unimodal noise reading is a LITERAL ZERO, and there is no second
    //   cluster. The 1-9 px (1 px x2, 9 px x3) recorded on 2026-09-23 with "no
    //   established cause" did not recur in 217 runs and none of the 17
    //   non-zero ones sits near it; the 2026-09-23 reading is kept below.
    // With a maximum of 0 there is no headroom multiple to quote, and "a
    // multiple of the largest reading" is a ceiling of 0. The rule this file
    // already follows for a whole-frame scenario that reads 0-1 px is the one
    // `quiet`, `relief` and `aftermath` carry: 40 px / 0.004 (`quiet`'s own
    // comment: 40x the pixel maximum, 39x the magnitude one). `vehicle` takes
    // that ceiling, and it also clears the one post-fix non-zero noise reading
    // ever recorded for it, 9 px / 0.0012, by 4.4x and 3.3x. If a future run
    // exceeds it, say so and find the cause: widening is the rejected fix.
    //
    // WHAT THE OLD CEILING MISSED, from the same logs. PR 788 (per-surface
    // roughness) read 36 px / 0.0203 on this scenario: red under 0.02 by 0.0003
    // (1.5%), and nowhere near the 300 px limit. A change 1.5% smaller would
    // have passed. Under 40 px / 0.004 it is red on magnitude with 5.1x to
    // spare. Pinned in `baseline.test.ts` with the exact readings above.
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    // NO reference-free check, and that is a measurement rather than an
    // omission. What this scenario uniquely frames is mesh VEHICLES, and mesh
    // units are the one thing the toggle seam cannot hide: `updateVehicleMeshes`
    // re-asserts `root.visible` from fog on every frame, so the repaint that
    // should photograph them missing is the call that puts them back (measured:
    // 76 px / 0.0100 for hiding "units" here, against 6922 px / 0.5014 for
    // hiding scatter in the same frame -- see `debug-layers.ts`). Every OTHER
    // layer in shot is already gated on `quiet`, which is the same map. So this
    // scenario is judged by its baseline and, on an unblessed runner, captured
    // and not judged -- which the summary says in those words.
    //
    // WHAT DRIFTED IS KNOWN NOW, AND IT IS FIXED (2026-09-18). This entry
    // carried a `repaintControl` of 0 px / 0.00036 from 2026-09-10 -- the one
    // scenario in the gate whose zero-time repaint was not bit-identical
    // (0 px / 0.0001-0.0004, ~65-99 scattered pixels around the vehicles,
    // decaying over successive repaints) and the one whose whole-frame
    // baseline comparison carried 5-157 px / 0.0029-0.0069 of run-to-run
    // noise. BOTH were the same defect, and it was not in the harness or the
    // GPU: `ThreeRenderer.updateVehicleAmbientFx` added the RAW `dtMs` to its
    // per-entity dust/exhaust accumulators while every other elapsed-time
    // reader in `frame()` clamped to 100 ms, so one long frame banked seconds
    // of emission credit that later frames spent at ONE puff per call,
    // whatever the elapsed time -- including zero.
    //
    // Measured on this scenario's own protocol: boot plus the 1 s settle left
    // `vehicleExhaustAccumMs` at 5607.9 ms for all SEVEN stationary vehicles
    // in shot, and `__lions.step(140)`'s single `frame(1, lastFrameMs)` took
    // it to 11198.3 -- so the next 22 consecutive zero-time repaints each
    // spawned 7 exhaust puffs (7, 14, 21 ... 161) before the backlog fell
    // under one 500 ms interval and the scene finally stood still. Each fresh
    // puff landed on the last one's pixels, which is why the series decayed
    // (0.00025, 0.00020, 0.00013 ...) without ever reaching zero. And because
    // the size of the backlog is set by `lastFrameMs` -- a load time -- it
    // differed run to run, which is where this entry's baseline noise came
    // from too.
    //
    // After the fix (`frameDtMs(dtMs)`, one call) the control reads a literal
    // 0 px / 0.0000 over 8 successive repaints on the standalone instrument
    // and on 2 full-gate runs, so NO `repaintControl` override is declared and
    // the global hard zero applies. Falsified by re-injecting the one-line
    // defect: 0 px / 0.0004 -> FAIL, the same coin flip CI saw (PASS at
    // 0.0003, FAIL at 0.0004, same commit). Two whole-gate runs with the fix
    // are now bit-identical to each other on this frame (0 px / 0.0000), so
    // the noise figures above are HISTORY -- they are left in the rationale
    // below because the thresholds were calibrated against them and have not
    // been re-derived.
    layerChecks: [
      {
        layer: 'environment',
        minDiffPixels: 358,
        minMeanAbsChannelDelta: 0.15,
        rationale:
          L1_ENV +
          'The mesh vehicles take the sky on their metal and painted parts. Measured 1074 px / 0.4642; floor a third of that. ' +
          'WATCHED GOING RED: `EnvironmentRegistry.setEnabled` made a no-op reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'units',
        minDiffPixels: 9800,
        minMeanAbsChannelDelta: 0.98,
        rationale:
          GROUND_T11 +
          'hiding every unit body moves 29775/29774/29775 px and 2.9730/2.9729/2.9730 across r1-r3 ' +
          '-- the 1-px spread already named below as this gate\'s one non-bit-identical check, and ' +
          'within 1% of the 29622-29624 range the floor was set from. Unchanged. ' +
          PRE_LIT +
          'hiding every unit body moves 29622-29624 px / 2.9600-2.9620 here -- a spread of 2 px ' +
          'and 0.0020, measured BEFORE c0044ff6 -- then the one layer delta in the gate that was ' +
          'not bit-identical run to run, for the same reason this scenario\'s baseline was not: ' +
          'the vehicle ambient FX spending a banked emission backlog one puff per frame() call. ' +
          'That defect is fixed and the repaint-control reads a literal 0 here now; this ' +
          'delta has NOT been re-measured since, so the spread above may simply be gone. ' +
          'Floors are a third of the SMALLEST of the five. Against 27531-27536 px / 2.6776-2.6797 ' +
          'under the front-lit sun and a pre-lit 23147-23152 px / ' +
          '2.0232-2.0247: the pixel count is up 28% on the pre-lit figure and the magnitude 46%, ' +
          'because each vehicle now takes an AO seam AND a cast shadow that lands on open sand ' +
          'beside it rather than up-screen inside its own silhouette (+8% pixels from the side ' +
          'light alone, on top of the +19% the lights themselves bought). ' +
          'THIS SCENARIO HAD NO REFERENCE-FREE CHECK AT ALL until 2026-09-10, so on a runner with no ' +
          'baseline it was captured and never judged -- and it is the only gated scenario whose subject ' +
          'is mesh vehicles, which is exactly what a fresh environment could not see. ' +
          'The reason it had none is measured and is why this entry is worth reading: the obvious ' +
          'implementation moved 76 px / 0.0100, because `updateMeshUnits`/`updateVehicleMeshes` ' +
          're-assert `root.visible` from fog every frame and the repaint meant to photograph the units ' +
          'missing is the call that puts them back. It was measuring the few billboard instancers and ' +
          'silhouettes that happen not to be re-asserted. `ThreeRenderer.unitsDebugHidden` -- a flag ' +
          'that per-frame path consults -- takes the same toggle from 76 px to 23149, 305x. ' +
          'Falsified by reverting the flag on the VEHICLE write alone, leaving the mesh-unit write ' +
          'respecting it -- so the infantry hide and the vehicles do not: 1472 px / 0.1384, under both ' +
          'floors on both metrics, red. That is also the honest shape of what this check now guards: ' +
          'most of the signal in this frame is the vehicles, which is the point of the scenario.',
      },
      {
        layer: 'bloom',
        minDiffPixels: 42,
        minMeanAbsChannelDelta: 0.0086,
        rationale:
          GH1361_GLINT +
          'GH-2158 (PR 2163) re-derived this floor, 9 Dec 2026: the barrel tier\'s deliberate cut (gain 2 -> 0.45, a 6-degree cone) moved the frame, and the ' +
          'decided rule is to re-measure the floor, never raise the gain. Same tool and conditions as above (macOS / M3 Pro, headless SwiftShader, ' +
          'bit-identical x3, repaint control 0 px); the `vehicle` readings equal CI\'s red run to the pixel. ' +
          'Now 126 px / 0.0259 x3 -> 42 / 0.0086. With the barrel gain at 0 this still reads 126 px: the halo here is the point tier\'s. ' +
          'WATCHED GOING RED: bloom strength 0 every frame reads 0 px / 0.0000, and every glint gain at 0 reads 0 px / 0.0000. Was: ' +
          'POSITIVE bloom floor (GH-1361): with the glint ON, hiding bloom moves `vehicle` 485 px / 0.0800 x3 (the glint\'s halo), so a dead ' +
          'bloom pass cannot hide behind the zero checks, which a bloom that draws nothing passes. Floors are a third of the smallest, rounded ' +
          'down, from local SwiftShader runs; CI re-measures at the bless. `kitted` read 55 px then, under the 100 px convention, and carried ' +
          'none; PR 2163 re-read it at 127 px / 0.0267, so it now carries one, REPORT-ONLY until three CI readings set its floor (GH-2170).',
      },
      {
        layer: 'glint',
        minDiffPixels: 51,
        minMeanAbsChannelDelta: 0.0093,
        rationale:
          GH1361_GLINT +
          'GH-2158 (PR 2163) re-derived this floor, 9 Dec 2026: the barrel tier\'s deliberate cut (gain 2 -> 0.45, a 6-degree cone) moved the frame, and the ' +
          'decided rule is to re-measure the floor, never raise the gain. Same tool and conditions as above (macOS / M3 Pro, headless SwiftShader, ' +
          'bit-identical x3, repaint control 0 px); the `vehicle` readings equal CI\'s red run to the pixel. ' +
          'Now 154 px / 0.0280 x3 -> 51 / 0.0093 (was 552 px / 0.0869 x3 -> 184 / 0.0289). The vehicles\' and figures\' gun metal at zoom 1 on `vehicle`. ' +
          'WATCHED GOING RED: every glint tier\'s gain at 0 reads 0 px / 0.0000; bloom strength 0 leaves 27 px / 0.0022, under both. ' +
          'NOT a guard on the barrel tier alone: its gain at 0 still reads 141 px / 0.0267 (the point tier, glass and infantry weapons, is most of it).',
      },
      {
        layer: 'unit-surface',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.0067,
        rationale:
          'GH-705 Task 6, 2026-10-23: hiding the per-role surface pass puts every unit surface clone back ' +
          'on the bake\'s own roughness/metalness (a material-field write nothing per-frame re-asserts). ' +
          'Hiding it moves 43 / 43 / 43 px and 0.0202 x3, bit-identical across three fresh page loads (r1-r3), repaint control 0 px / 0.0000 on ' +
          'all three; measured with `relief-read-signal.ts --layers=unit-surface` on ' +
          'macOS host, SwiftShader (ANGLE, Vulkan, SwiftShader driver), the gate\'s own capture. ' +
          'A small signal by nature: a unit is ~25 px at this zoom and the pass moves its specular, not ' +
          'its colour. 43/40 px is under SUB_THRESHOLD_PX (100), so the pixel floor is 0 and the magnitude ' +
          'floor carries it (a third of the smallest, rounded down). WATCHED GOING RED: `setUnitSurfacePass` made a no-op (returns before writing) reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'team-mask',
        minDiffPixels: 94,
        minMeanAbsChannelDelta: 0.0044,
        rationale:
          L3_MARK +
          "The two Lavis' roof panel and turret band at zoom 1: 283 px / 0.0132 x3. " +
          'WATCHED GOING RED: `setTeamMaskPass` made a no-op reads 0 px / 0.0000 here, under both floors; the mark\'s boxes moved off the ' +
          'turret (x 50 m) read 0 px / 0.0000 too.',
      },
      {
        layer: 'disturb',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.0005,
        rationale:
          'GH-984 N2, 2026-11-03: hiding the vehicles\' disturbance of the vegetation (`uDisturbAmp` to 0; the frame skips its own work meanwhile) moves ' +
          '25 px / 0.0015, bit-identical across three fresh page loads, repaint control 0 px / 0.0000 on all three; measured with ' +
          '`pnpm nature:capture --phase=signal` (the gate\'s own URL, freeze, repaint, toggle script and pixelmatch threshold), ANGLE Metal, Apple M3 Pro, ' +
          'frame loop frozen, tick 140, 21 disturber slots live at the shown frame. A small signal by nature: the sandbox force\'s hulls are parked, ' +
          'so each is a disc, and the grass and bushes in reach of one are a few dozen blades at zoom 1. 25 px is under SUB_THRESHOLD_PX (100), so the pixel ' +
          'floor is 0 and the magnitude floor carries it (a third of 0.0015, rounded down). THE FLOOR WAS MEASURED ON METAL, NOT ON CI\'S SWIFTSHADER: ' +
          're-measure it from the CI logs at the bless (a third of the smallest reading), and do not bless it from the branch. ' +
          'WATCHED GOING RED: `setDebugLayerVisible(\'disturb\')` made a no-op reads 0 px / 0.0000 here, under both floors ' +
          '(`ThreeRenderer.disturb-clock.test.ts` goes red on the same mutation).',
      },
      {
        layer: 'wash',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.0002,
        rationale:
          'GH-984 N3, 2026-11-04: hiding the helicopters\' rotor wash on the vegetation (the `wash` flag: a helicopter takes no disturber slot; the dust ring is not this layer\'s) moves ' +
          '15 px / 0.0008, bit-identical across three fresh page loads, repaint control 0 px / 0.0000 on all three; measured with ' +
          '`pnpm nature:capture --phase=signal --layer=wash` (the gate\'s own URL, freeze, repaint, toggle script and pixelmatch threshold), ANGLE Metal, Apple M3 Pro, ' +
          'frame loop frozen, tick 140, 22 disturber slots live of which ONE is a rotor wash (the sandbox force\'s parked `heli_peten`). A very small signal by nature: ' +
          'it hovers where only a little foliage is in reach. 15 px is under SUB_THRESHOLD_PX (100), so the pixel floor is 0 and the magnitude floor carries it ' +
          '(a third of 0.0008, rounded down to 0.0002). THE FLOOR WAS MEASURED ON METAL, NOT ON CI\'S SWIFTSHADER: re-measure it from the CI logs at the bless, and do not bless it ' +
          'from the branch. No new gated scenario was added: the `vehicle` scenario does give a signal; a stronger witness (a helicopter over a grove) would be a new scenario with an ' +
          'absolute targetTick, which the lead has not asked for. NOT watched going red in the browser (the sheets launch had no second pass for it): at the renderer level, ' +
          'removing the `f.air = this.washLayerOn` write turns `ThreeRenderer.wash-clock.test.ts` red.',
      },
      {
        layer: 'selection-ring',
        minDiffPixels: 1368,
        minMeanAbsChannelDelta: 0.0591,
        rationale:
          'GH-943 P2 T5: hiding the ground rings (the team ring of every own unit; `selectionRingGroup`, never a mesh, because `endFrame` rewrites ' +
          'each mesh\'s `visible` every frame) on the vehicle frame moves 4104 px / 0.1775, bit-identical on the two `visual` runs read so far ' +
          '(ci.yml runs 42456785749 and 42473526531, linux-x64-swiftshader, the two heads differing only in node-path code), repaint control 0 px / 0.0000. ' +
          'Floors are a third of the smallest reading, rounded down (1368, 0.0591). Falsified by forcing the ring\'s core AND halo alpha to 0 in the ' +
          'legacy shader (the halo is drawn outside the core, so zeroing the core alone leaves pixels): the commit pair carries the CI line.',
      },
      {
        layer: 'outline',
        minDiffPixels: 102,
        minMeanAbsChannelDelta: 0.0047,
        rationale:
          'GH-943 P3 T5 Step A (branch 1 held): hiding the occlusion outline (the three team silhouette materials) and the smoke outline on the vehicle frame ' +
          'moves 306 px / 0.0142 on all three fresh-process `visual` readings, bit-identical (ci.yml run 42584225531, attempts 1-3, linux-x64-swiftshader, ' +
          '1400x900, targetTick 140). Floors are a third of the smallest, rounded down (102, 0.0047). `fogged` read 144 px / 0.0068 (< 200 px) and carries no check. ' +
          'WATCHED GOING RED: forcing the legacy `uOutlineWidth` uniform to 0 (a pushed run, ci.yml 42611764482, commit a11abd304, since reverted) reads 0 px / 0.0000 here, under both floors: FAIL.',
      },
    ],
    rationale:
      'whole frame, mesh vehicles plus continuous dust/exhaust FX. 40 px / 0.004 since GH-803 ' +
      '(2026-10-25), the ceiling quiet/relief/aftermath carry: 200 of 217 CI runs (linux-x64-swiftshader, ' +
      '12-24 Oct, ci.yml `visual` + nightly) read a literal 0 px / 0.0000, all 34 against the current ' +
      '2b8a00e baseline; the other 17 are 7 distinct render changes that were then blessed, 36 px / ' +
      '0.0203 (PR 788) the smallest. Run ids beside the constants. History: the 5-157 px / 0.0029-0.0069 this ' +
      'line used to carry as noise (94 gate runs, 24 + 21 + 49, one macOS machine) is RETIRED: every one ' +
      'of those runs predates c0044ff6 (2026-09-18), and what varied was the ambient-FX emission ' +
      'backlog, whose size is a load time -- never renderer noise. Re-measured 2026-09-23 from every ' +
      'ci.yml `visual` run since that fix, all on linux-x64-swiftshader: against a baseline captured ' +
      'after it (the a387a6a bless) 1-9 px / 0.0004-0.0012 over 5 runs, in two clusters (1 px x2, ' +
      '9 px x3) with no established cause; against the pre-fix 03fad18 baseline 33-47 px / ' +
      "0.0031-0.0054 over 26 runs, the offset being that baseline's own banked puffs. The thresholds " +
      'were then 300 px / 0.02 -- 33x and 17x that post-fix maximum -- and re-deriving them was a ' +
      'decision nobody has taken. [Taken 2026-10-25, GH-803: see the comment above the constants.] ' +
      'The re-injected scatter defect reads 63 px / 0.1953 -- 10x over the ' +
      'threshold on meanAbsChannelDelta and under it on pixel count, which is why magnitude is the ' +
      'primary metric here.',
  },
  kitted: {
    // `vehicle`'s own frame with `&kit` (GH-238 K8, `KITTED_SCENARIO`). No
    // baseline exists for it in ANY environment: it ships in the change that
    // adds it, and the first one comes from the post-merge bless. In an
    // environment whose manifest already exists (darwin, linux-x64-swiftshader)
    // a missing entry is exit 1, not 3, so CI's `visual` job is red until that
    // bless -- the `aftermath` precedent, and intended. What votes meanwhile is
    // the two reference-free checks below.
    //
    // SETTLED 2026-10-25 (GH-803, the issue's step 4): 40 px / 0.004, from this
    // scenario's OWN reading rather than mirrored from `vehicle`. The baseline
    // exists now. Read off the same 217 CI logs as `vehicle` (see that entry
    // for the method and the run ids; `kitted.png vs` block of each log):
    // 200 of 217 read a literal 0 px / 0 not bit-identical / 0.0000, all 34
    // against the current 2b8a00e baseline. The 17 others are the same render
    // changes that moved `vehicle`, blessed since: 810 px / 0.0865 x6 and
    // 843 px / 0.1106 x1 (97bc171), 40 px / 0.0258 x2, 658 px / 0.3328 x5
    // (3ea821c), 38 px / 0.0256 x2 (6755f22), 5450 px / 0.2243 x1 (05492a6).
    // Same ceiling as `vehicle`, for the same reason: no noise, so the rule
    // this file already follows for a whole-frame scenario at 0-1 px. PR 788
    // read 38 px / 0.0256 here, red on 0.02 by 0.0056 and by 6.4x on 0.004.
    // The zero-time repaint control reads a literal 0 px / 0.0000 here (six of
    // six fresh loads when it was added, and every `kitted` repaint control in
    // the 217 logs since).
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'bloom',
        // Provisional, a third of RL Old Mac's reading rounded down (127 / 3 = 42.3; 0.0267 / 3 = 0.0089). It votes on nothing.
        minDiffPixels: 42,
        minMeanAbsChannelDelta: 0.0089,
        reportOnly:
          'GH-2170: the floor must come from three CI readings of this check (the `visual` job prints one every run), and none exists ' +
          'yet: CI has only ever asked `kitted` the bloom ZERO question, with the glint held hidden. Once three are in, the floor is a third ' +
          'of the smallest, rounded down, this field goes, and the check is watched red with bloom strength 0 on that run\'s frame.',
        rationale:
          GH1361_GLINT +
          'GH-2170, the POSITIVE bloom question on the kitted frame (glint ON; the zero check below asks it with the glint hidden): a dead ' +
          'bloom pass passes every zero check. PR 2163\'s floor re-derivation read 127 px / 0.0267 here (RL Old Mac, headless SwiftShader, ' +
          '3 bit-identical runs), over the 100 px convention it once fell under at 55 px. Not a CI reading, hence report-only.',
      },
      {
        layer: 'environment',
        minDiffPixels: 514,
        minMeanAbsChannelDelta: 0.15,
        rationale:
          L1_ENV +
          'The same vehicles with the kit merged into the host geometry. Measured 1542 px / 0.4733; floor a third of that. ' +
          'WATCHED GOING RED: `EnvironmentRegistry.setEnabled` made a no-op reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'units',
        minDiffPixels: 9800,
        minMeanAbsChannelDelta: 0.98,
        rationale:
          KIT_K8 +
          "`vehicle`'s own floor, carried over rather than re-derived, because hiding every unit body " +
          'on this frame hides the kit with it (the kit is merged INTO the host geometry, so it is a ' +
          'unit body) and can only move MORE than on `vehicle`. Measured, not assumed: 37565 / 37565 / ' +
          '37565 px and 3.7734 x3 here, against 35339 px / 3.3737 on the bare `vehicle` URL in the same ' +
          'session -- the kit adds 2226 px / 0.3997, and the floor sits 3.8x under this reading. ' +
          "Falsification is `vehicle`'s own: revert `unitsDebugHidden` on the vehicle write and the " +
          'vehicles stay drawn (1472 px / 0.1384 there, under both floors).',
      },
      {
        layer: 'kit',
        minDiffPixels: 2153,
        minMeanAbsChannelDelta: 0.1425,
        rationale:
          KIT_K8 +
          'hiding the kit (`setDrawRange` back to each host\'s own index count, `debug-layers.ts`) on ' +
          'the 13 kitted geometries in this frame moves 6460 / 6460 / 6460 px and 0.4278 x3, ' +
          'bit-identical across three fresh page loads. Floors are a third of the smallest, rounded ' +
          'down. WATCHED GOING RED: the same capture on the bare `vehicle` URL -- no `&kit`, a fresh ' +
          'context, so the brigade account is empty and `applyVehicleKit` is handed empty tiers for ' +
          'every type, through the boot a player takes and no debug path -- reports 0 kitted ' +
          'geometries and moves 0 px / 0.0000, under both floors. That is the erasure defect this ' +
          'check exists for (the kit never reaching the renderer: a seed that does not arrive, a merge ' +
          'that keeps nothing, `kit_*` nodes dropped at export), not a toggle a later restore undoes.',
      },
      {
        layer: 'glint',
        minDiffPixels: 49,
        minMeanAbsChannelDelta: 0.0093,
        rationale:
          GH1361_GLINT +
          'GH-2158 (PR 2163) re-derived this floor, 9 Dec 2026: the barrel tier\'s deliberate cut (gain 2 -> 0.45, a 6-degree cone) moved the frame, and the ' +
          'decided rule is to re-measure the floor, never raise the gain. Same tool and conditions as above (macOS / M3 Pro, headless SwiftShader, ' +
          'bit-identical x3, repaint control 0 px); the `vehicle` readings equal CI\'s red run to the pixel. ' +
          'The kitted frame\'s gun metal: now 147 px / 0.0279 x3 -> 49 / 0.0093 (was 117 px / 0.0463 x3 -> 39 / 0.0154; it passed that floor, re-derived ' +
          'with the vehicle frame). WATCHED GOING RED: every glint tier\'s gain at 0 reads 0 px / 0.0000. The barrel gain at 0 still reads 142 px / 0.0275.',
      },
      {
        layer: 'unit-surface',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.0086,
        rationale:
          'GH-705 Task 6, 2026-10-23: hiding the per-role surface pass puts every unit surface clone back ' +
          'on the bake\'s own roughness/metalness (a material-field write nothing per-frame re-asserts). ' +
          'Hiding it moves 40 / 40 / 40 px and 0.0258 x3, bit-identical across three fresh page loads (r1-r3), repaint control 0 px / 0.0000 on ' +
          'all three; measured with `relief-read-signal.ts --layers=unit-surface` on ' +
          'macOS host, SwiftShader (ANGLE, Vulkan, SwiftShader driver), the gate\'s own capture. ' +
          'A small signal by nature: a unit is ~25 px at this zoom and the pass moves its specular, not ' +
          'its colour. 43/40 px is under SUB_THRESHOLD_PX (100), so the pixel floor is 0 and the magnitude ' +
          'floor carries it (a third of the smallest, rounded down). WATCHED GOING RED: `setUnitSurfacePass` made a no-op (returns before writing) reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'outline',
        minDiffPixels: 102,
        minMeanAbsChannelDelta: 0.0047,
        rationale:
          'GH-943 P3 T5 Step A (branch 1 held): hiding the occlusion outline (the three team silhouette materials) and the smoke outline on the kitted frame ' +
          'moves 306 px / 0.0142 on all three fresh-process `visual` readings, bit-identical (ci.yml run 42584225531, attempts 1-3, linux-x64-swiftshader, ' +
          '1400x900, targetTick 140). Floors are a third of the smallest, rounded down (102, 0.0047). `fogged` read 144 px / 0.0068 (< 200 px) and carries no check. ' +
          'WATCHED GOING RED: forcing the legacy `uOutlineWidth` uniform to 0 (a pushed run, ci.yml 42611764482, commit a11abd304, since reverted) reads 0 px / 0.0000 here, under both floors: FAIL.',
      },
    ],
    rationale:
      "whole frame, `vehicle`'s mesh vehicles carrying the sandbox ladder's kit. 40 px / 0.004 since " +
      "GH-803 (2026-10-25), settled from this scenario's own reading: 200 of 217 CI runs " +
      '(linux-x64-swiftshader, 12-24 Oct) read a literal 0 px / 0.0000, all 34 against the current ' +
      '2b8a00e baseline; the other 17 are blessed render changes, 38 px / 0.0256 (PR 788) the smallest. ' +
      'Same frame plus static geometry; repaint control 0 px / 0.0000.',
  },
  fogged: {
    // Look uplift L1 (GH-943), `FOGGED_SCENARIO`. No baseline exists for it in ANY environment: it ships in the
    // change that adds it, and the first one comes from the post-merge bless. In an environment whose manifest
    // already exists a missing entry is exit 1, not 3, so CI's `visual` job is red until that bless -- the
    // `aftermath` and `kitted` precedent, and intended. What votes meanwhile are the four reference-free checks.
    //
    // 40 px / 0.004 is `vehicle`'s own ceiling (GH-803), carried over rather than re-derived: the same sandbox force
    // at the same tick, the same mesh vehicles, a frozen frame whose zero-time repaint control reads a literal
    // 0 px / 0.0000 (three of three fresh loads here). It has NOT been read against a stored `fogged` baseline, since
    // none exists: re-derive it from the first CI runs after the bless, as GH-803 did for the others.
    //
    // THE FALSIFIER, measured 2 Nov 2026 with `tools/src/perf/env-doublecount.ts` (the gate's own capture, 3 fresh
    // loads, bit-identical): multiplying every environment-carrying material's `envMapIntensity` by 2 -- the
    // environment counted twice -- moves this frame 87 px / 0.3183, past BOTH ceilings (2.2x on pixels, 80x on
    // magnitude). `vehicle` reads 250 px / 0.4233 for the same doubling. A scenario this frame could not see that
    // defect in would be a gate that cannot fail.
    //
    // THE HAZE HALF of the coupling (review N2), the reason this frame is zoomed out: the haze, rain, water and smoke read
    // `resolvedLights.hemiIntensity`, which L1 scales (0.9 to 0.82 on day). `env-doublecount.ts --mode=haze` feeds the haze
    // the UNSCALED lights while the ground keeps the scaled ones: 0 px / 0.0681 on this frame (3 of 3 bit-identical;
    // `vehicle` 0 px / 0.0447). Every pixel is under pixelmatch's 0.1 threshold, so the pixel ceiling is blind to it and the
    // MAGNITUDE ceiling carries it, 17x over 0.004. The gate fails on either ceiling (`evaluateBaseline`), so it sees it.
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'environment',
        minDiffPixels: 84,
        minMeanAbsChannelDelta: 0.1,
        rationale:
          L1_ENV +
          'The vehicles standing in shroud and haze. Measured 253 px / 0.3295; floor a third of that. ' +
          'WATCHED GOING RED: `EnvironmentRegistry.setEnabled` made a no-op reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'fog',
        minDiffPixels: 116802,
        minMeanAbsChannelDelta: 9.7,
        rationale:
          L1_ENV +
          'Proves the frame really holds the shroud: revealing every tile (`uRevealAll`) moves 350407 px / 29.3152 here, ' +
          'a third of the smallest of three. Without it this scenario would be `vehicle` at a smaller zoom.',
      },
      {
        layer: 'haze',
        minDiffPixels: 95,
        minMeanAbsChannelDelta: 0.32,
        rationale:
          L1_ENV +
          'Proves the frame really holds the dust haze (`uHazeAmp` to 0): 285 px / 0.9784, floor a third of that.',
      },
      {
        layer: 'units',
        minDiffPixels: 3012,
        minMeanAbsChannelDelta: 0.22,
        rationale:
          L1_ENV +
          'Proves the vehicles are really in frame: hiding every unit body moves 9036 px / 0.6724. A small share of the ' +
          'frame at zoom 0.5 by design; the shroud is the rest.',
      },
    ],
    rationale:
      'whole frame: shroud, haze, the off-map fade and the force\'s mesh vehicles at zoom 0.5. 40 px / 0.004, ' +
      "`vehicle`'s ceiling carried over (see the comment above); the double-count falsifier moves it 87 px / 0.3183.",
  },
  graded: {
    // Look uplift L2 (GH-943), `GRADED_SCENARIO`. No baseline exists for it in ANY environment: it ships in the change
    // that adds it, and the first one comes from the post-merge bless. In an environment whose manifest already exists a
    // missing entry is exit 1, not 3, so CI's `visual` job is red until that bless -- the `fogged` and `kitted`
    // precedent, and intended. What votes meanwhile are the three reference-free checks.
    //
    // 40 px / 0.004 is `vehicle`'s own ceiling (GH-803), carried over rather than re-derived: the same sandbox force at
    // the same tick and camera, a frozen frame whose zero-time repaint control reads a literal 0 px / 0.0000 (three of
    // three fresh loads here). The grade adds no time-varying term: the dither is a hash of the pixel position. It has NOT
    // been read against a stored `graded` baseline, since none exists: re-derive it from the first CI runs after the
    // bless, as GH-803 did for the others.
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'grade',
        minDiffPixels: 62,
        minMeanAbsChannelDelta: 1.68,
        rationale:
          L2_GRADE +
          'Hiding `grade` zeroes the lookup and the dither in `OutputPass` (`OutputGrade.enabled`, a uniform nothing per-frame ' +
          're-asserts), so the frame is the ungraded dusk frame bit for bit. Measured 186 px / 5.0668; floor a third of that. ' +
          'Almost all of the signal is under pixelmatch\'s 0.1 threshold (the dusk grade is a half-strength tint), so the ' +
          'magnitude floor carries it. WATCHED GOING RED: `OutputGrade.apply` made to build nothing (returns false before ' +
          'compiling the lookup) reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'units',
        minDiffPixels: 16700,
        minMeanAbsChannelDelta: 0.62,
        rationale:
          L2_GRADE +
          'Proves the vehicles are really in the graded frame: hiding every unit body moves 50100 px / 1.8734.',
      },
      {
        layer: 'environment',
        minDiffPixels: 64,
        minMeanAbsChannelDelta: 0.11,
        rationale:
          L2_GRADE +
          'The sky environment still reaches the vehicles under the grade (L1 + L2 together): 192 px / 0.3496.',
      },
      {
        layer: 'outline',
        minDiffPixels: 102,
        minMeanAbsChannelDelta: 0.0041,
        rationale:
          'GH-943 P3 T5 Step A (branch 1 held): hiding the occlusion outline (the three team silhouette materials) and the smoke outline on the graded frame ' +
          'moves 306 px / 0.0124 on all three fresh-process `visual` readings, bit-identical (ci.yml run 42584225531, attempts 1-3, linux-x64-swiftshader, ' +
          '1400x900, targetTick 140). Floors are a third of the smallest, rounded down (102, 0.0041). `fogged` read 144 px / 0.0068 (< 200 px) and carries no check. ' +
          'WATCHED GOING RED: forcing the legacy `uOutlineWidth` uniform to 0 (a pushed run, ci.yml 42611764482, commit a11abd304, since reverted) reads 0 px / 0.0000 here, under both floors: FAIL.',
      },
    ],
    rationale:
      'whole frame: `vehicle`\'s mesh vehicles under the dusk preset and the dusk grade. 40 px / 0.004, `vehicle`\'s ' +
      'ceiling carried over (see the comment above); repaint control 0 px / 0.0000.',
  },
  relief: {
    // MAP COVERAGE. The other four scenarios look at two of the five shipped
    // maps, both of them flat and boulder-free, which is how deleting every
    // boulder decor object left the whole gate green (see
    // `RELIEF_SCENARIO`'s own comment). This one frames `tel_marum`'s narrow
    // corridor: the T1-C boulder field, the rock-ridge walls either side of
    // it, and the elevation band the corridor cuts.
    //
    // Whole frame, and the measurement earns it: 0 px / 0.0000 over 73 gate
    // runs in two samples (24 + 49). One further run of the second sample is
    // excluded rather than counted as 0: it reported `capture drift: zoom 2 ->
    // 0.5` because this scenario's zoom was being deliberately falsified at
    // that moment, which is `capturePreconditionMismatches` doing its job by
    // accident. That is despite one unit being in shot -- the
    // `recon_drone` the scenario orders forward so the fog lifts at all (see
    // `RELIEF_SCENARIO`). It is one small hovering mesh at a pinned tick, and
    // with the frame loop frozen its animation clock no longer advances by a
    // wall-clock amount either, so there is no unstable cluster to crop
    // around. If a future change puts real-time content here, crop it the way
    // `open-ground` does rather than widening these numbers.
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'environment',
        minDiffPixels: 4282,
        minMeanAbsChannelDelta: 0.42,
        rationale:
          L1_ENV +
          'Decor and props on the hillside take the sky. Measured 12848 px / 1.2654; floor a third of that. ' +
          'WATCHED GOING RED: `EnvironmentRegistry.setEnabled` made a no-op reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'haze',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.1291,
        rationale:
          GROUND_T11 +
          'hiding `haze` moves 4 px / 0.3875 here, bit-identical across r1-r3 -- identical to the ' +
          'reading the floor was set from. Unchanged. ' +
          'measured 2026-09-28 on ground plan 2, Task 9 (the dust haze, a term inside the fog-of-war pass: `haze.ts`, `fog-pass.ts`), ' +
          '3 consecutive full-gate runs (`t9-r{1,2,3}`) on macOS / M3 Pro, headless Chromium, software SwiftShader, frame loop ' +
          'frozen; bit-identical across the three, repaint control 0 px / 0.0000. Hiding `haze` drives `uHazeAmp` to 0, the ' +
          'haze term\'s own amplitude, and leaves the shroud and the off-map fade running (R-14). Floors are a third of the ' +
          'smallest reading, rounded down. ' +
          'On `relief` (zoom 2, tel_marum) it moves 4 px / 0.3875: a smooth ramp over the upper frame, under pixelmatch\'s ' +
          '0.1 threshold nearly everywhere, so `minDiffPixels` is 0 for the reason `LayerCheckSpec` allows it and the ' +
          'magnitude is the whole check (floor 0.1291). Tel Marum\'s median open-ground level is 0 -- the basin IS the ' +
          'median, and no open tile lies below it -- so this is the far term alone: the low-lying term has no witness in ' +
          'the gate (deir_amun, umm_zeitoun and qarn_hadid are the maps with open ground below their median). Falsified ' +
          'by removing the `setHaze` call: 0 px / 0.0000, FAIL.',
      },
      {
        layer: 'scatter',
        // GROUND TASK 11: hiding the grain mesh moves 4090 px / 0.3273 here, bit-identical across
        // r1-r3 -- 0.9% below D9's 4126/0.3294. Within 5%, unchanged.
        minDiffPixels: 1375,
        minMeanAbsChannelDelta: 0.10,
        toneCheck: {
          over: ['ground-albedo', 'macro'],
          minFootprintRatio: 0.8,
          rationale:
            'GROUND TASK 11 (2026-09-28): footprint re-measures at 80307 / 79772 = 0.9933 on all 3 ' +
            'of r1-r3 (bit-identical), close to D9\'s 0.9959 -- still a texture witness rather than a ' +
            'defect witness here (see below), ratio floor unchanged (never moves under N-7). ' +
            'D9 (ground plan 2, Task 2, 2026-09-27): after the grain trims, the tone footprint ' +
            're-measures at 79711 / 79387 = 0.9959 on all 3 of this task\'s re-derivation runs ' +
            '(bit-identical), still comfortably above 0.8 -- as the entry below already ' +
            'establishes, this scenario\'s tone check is a texture witness rather than a defect ' +
            'witness, and that has not changed. The floor stays at 0.8, unmoved, per N-7 (which ' +
            'approves a fall in the toggle floor below, never a change to the ratio floor). ' +
            're-derived under N-7, approved by the lead on 2026-09-27. ' +
            'the grain mesh covers 91990 px of this frame over textured ground and 91394 px over ' +
            'the flat palette tone -- ratio 0.9935, identical on the 5 side-light runs (93062 / ' +
            '92076 = 0.9894 under the front-lit sun; 23915 / 22426 = 0.9377 before the lights, the ' +
            'footprint quadrupling because a shaded ' +
            'mark differs from shaded ground over its whole area). **THIS TONE CHECK NO LONGER ' +
            'DISCRIMINATES THE DEFECT AND THE FLOOR IS DELIBERATELY NOT LOWERED TO MAKE IT.** ' +
            'Re-injected on the lit side-light renderer (2026-09-15, the 671acdb composite) it ' +
            'reads 91272 / 83839 = 0.9186 and PASSES 0.8, where pre-lit it read 23731 / 15090 = ' +
            '0.6359 and failed. The cause is the same relief that makes this the only scatter ' +
            'witness with slopes: a mark on a lit hillside differs from the ground under it by ' +
            'its own micro-relief SHADING whatever colour it is, so hiding it moves nearly as ' +
            'many pixels over the flat palette tone as over the texture, defect or no defect. A ' +
            'floor inside 0.9186-0.9935 would be a golden number in disguise -- 0.075 of gap, ' +
            'against 0.26 on quiet and 0.22 on open-ground -- so 0.8 stays and this entry is the ' +
            'record that the check is a TEXTURE witness here, not a defect witness. The defect ' +
            'is still caught on this map, twice: the baseline comparison reads 28 px / 0.1536 ' +
            'against a 0.004 budget, and the two other scenarios\' tone checks both fail. What ' +
            'is lost is reference-free coverage of THIS defect on THIS map -- which matters only ' +
            'on a runner with no blessed baseline. Closing it properly needs a witness that is ' +
            'not a footprint ratio; see docs/superpowers/specs/2026-09-14-lit-renderer-design.md. ' +
            'GROUND TASK 5 (2026-09-25: the control-map splat under the macro field; bit-identical over 3 full-gate runs for ground-albedo, 2 for the tone pairs): with `ground-albedo` + `macro` hidden together it reads ' +
            '91988 / 91165 = 0.9911 clean and 91063 / 80907 = 0.8885 with the no-op -- still a ' +
            'PASS, still a texture witness rather than a defect witness, the gap now 0.10; and ' +
            'the two other scenarios\' tone checks fail on the no-op again (0.5773, 0.6525).',
        },
        rationale:
          PRE_LIT +
          'hiding the grain mesh moves 4344 px / 0.4536 here (4300 / 0.4535 under the front-lit ' +
          'sun -- 1% apart, since a scatter mark has no vertical face for an azimuth to reach), ' +
          'against a pre-lit 7146 px / 0.4093 ' +
          '-- the magnitude held and the pixel count fell 39%, because tel_marum\'s relief now ' +
          'carries its own slope shading and a mark on a lit slope separates from it by less than ' +
          'it did from a flat palette tone. The only scatter witness on a map with relief. ' +
          'D9 (ground plan 2, Task 2, 2026-09-27): after the grain trims, hiding the grain mesh ' +
          'moves 4126 px / 0.3294 here, bit-identical across 3 consecutive full-gate runs ' +
          '(r1-r3). Floor re-derived per N-7 as a third of the smallest of the three readings, ' +
          'rounded down: 1375 px / 0.10, down from the pre-D9 1400 px / 0.15 -- a fall, kept as ' +
          'such. Re-derived under N-7, approved by the lead on 2026-09-27.',
      },
      // NO `macro` check, by F-18 and not by measurement. The pure
      // `buildMacroField(48, 48)` predicts mean |m| 0.181 over this frame's
      // 324-tile footprint (0.175 per pixel), under the 0.2 the ruling asks
      // a witness to clear: the corridor sits near one of the field's zero
      // crossings. The toggle does move this frame -- 1 px / 0.4284 on all
      // three ground Task 9 runs -- but on ground where the field is this
      // weak a small change to the field (its period, its seed, the border
      // fade) could move the crop onto the crossing, and a floor set there
      // would flicker on content rather than on a fault. quiet and
      // open-ground carry the check instead.
      {
        layer: 'decor',
        minDiffPixels: 17500,
        minMeanAbsChannelDelta: 1.59,
        rationale:
          GROUND_T11 +
          'hiding both decor batches moves 54565 px / 5.0009 here, bit-identical across r1-r3 -- ' +
          '3.8% above the 52587/4.7771 reading the floor was set from, and magnitude 4.7%: both ' +
          'within 5%, so NOT raised (unlike `quiet` and `open-ground`, which moved 13-107%). ' +
          'Unchanged. ' +
          PRE_LIT +
          'hiding both decor batches moves 52587 px / 4.7771 here, against 45442 / 3.8029 under ' +
          'the front-lit sun and a pre-lit 38513 / ' +
          '2.7695 -- the second largest pixel signal in the gate after quiet/buildings, because ' +
          'this framing is the T1-C ' +
          'boulder field, and larger under each change because each boulder takes its cast shadow ' +
          'with it and that shadow now lands on ground the camera can see. This ' +
          'is the check that closes the exit-3 hole by name: the decor erase that read 37183 px ' +
          'against a baseline and passed the old self-check.',
      },
      {
        layer: 'rock-detail',
        // Provisional, a third of RL Old Mac's reading rounded down (319 / 3 = 106.3; 0.2737 / 3 = 0.0912). It votes on nothing.
        minDiffPixels: 106,
        minMeanAbsChannelDelta: 0.0912,
        reportOnly:
          'GH-2647: the floor must come from three CI readings of this check (the `visual` job prints one every run), and none exists ' +
          'yet: the layer is new. Once three are in, the floor is a third of the smallest, rounded down, this field goes, and the check ' +
          'is watched red on that run\'s frame with the rock batch on the plain ramp material.',
        rationale:
          'GH-2647: the decor rock batch\'s M2 detail layer (grain, speckle, cracks, the foot, tint jitter), strength 1 -> 0. This ' +
          'frame is the T1-C boulder field, the gate\'s one framing with rocks large on screen. RL Old Mac, ANGLE Metal (M3 Pro), the ' +
          'gate\'s own capture of this scenario (1400x900, tick 500, zoom 2, frozen loop, music off): hiding it moved 319 px / 0.2737, ' +
          'and the zero-time repaint control 0 px / 0.0000. The pixel count is small against the mean because the layer is a texture of ' +
          'small brightness steps, most below pixelmatch\'s 0.1. Hidden is the plain ramp tone to the pixel: the detail material against ' +
          'a plain clone (dev\'s program) moved the same 319 px / 0.2737. WATCHED GOING RED: with the rock batch on that plain clone, ' +
          'the same toggle read 0 px / 0.0000, under both floors. Read before the review\'s octave fade, which is not a small trim: the ' +
          'octaves fade with the pixel footprint, which is 0.03 to 0.044 object units a pixel at zoom 1 and DPR 1 and half that at this ' +
          'zoom 2, and the speckle\'s coverage is 0% from 0.0175 up (3.7% at 0.015), so on this frame the speckle is mostly gone and ' +
          'the grain, cracks, foot and jitter carry the reading. That is the main reason the floor waits for CI readings of the new head.',
      },
      {
        layer: 'ground-albedo',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.63,
        rationale:
          GROUND_T11 +
          'driving the six strengths to 0 moves 9 px / 1.7936 here, bit-identical across r1-r3 -- ' +
          '5.8% below the 8/1.9043 reading the floor was set from, still 2.8x the floor. Unchanged. ' +
          PRE_LIT +
          'driving the six ground texture strengths to 0 moves 8 px / 1.9043 here (4 px / 1.9069 ' +
          'under the front-lit sun), against a ' +
          'pre-lit 1015 px / 3.0769. EIGHT pixels: a third of that is not a floor, so ' +
          '`minDiffPixels` is 0 for the reason `LayerCheckSpec` gives for allowing it, exactly as ' +
          'on quiet -- the albedo is a ratio field and one sun spreads its removal below ' +
          'pixelmatch\'s threshold almost everywhere. The magnitude is the whole check here and ' +
          'it is a strong one: a texture that never arrives reads 0.0000 against a 0.63 floor. ' +
          'Still covers the rock slot as well as sand -- tel_marum is the only gated map with `^` ' +
          'ridge walls -- and the base map authors no `n`, which keeps this the control that says ' +
          'the knoll scree reached knoll tiles and nowhere else. ' +
          'GROUND TASK 5 (2026-09-25: the control-map splat under the macro field; bit-identical over 3 full-gate runs for ground-albedo, 2 for the tone pairs): 7 px / 1.8280, the six strengths only (the macro stays on, ' +
          'as on a real 404). Falsified by making every tile top ignore the control map: ' +
          '2 px / 0.1652, FAIL on magnitude; the residue is the road\'s per-vertex slot.',
      },
      {
        layer: 'vignette',
        minDiffPixels: 5580,
        minMeanAbsChannelDelta: 1.13,
        rationale:
          'GH-322 (2026-10-01, the Sur highland): tel_marum now draws terra rossa earth and grey ' +
          'karst rock instead of sand and limestone, and the corners the vignette darkens are ' +
          'darker to begin with, so the same multiplicative falloff carries fewer pixels over ' +
          'pixelmatch\'s 0.1 perceptual threshold: switching vignette off moves 16746 px / 1.5933 ' +
          'here, bit-identical across 4 consecutive full-gate runs (macOS 15 / M3 Pro, headless ' +
          'Chromium, software SwiftShader, frame loop frozen; main at 7dc3d134 reads 59731 / ' +
          '3.4321 under the same conditions, so the fall is the content, not the pass). PIXEL ' +
          'floor re-derived as a third of that reading, rounded down: 5580, from 19800 -- a ' +
          'fall, recorded as one and pending the lead\'s N-7 approval in the GH-322 PR. The ' +
          'MAGNITUDE floor is unchanged: 1.5933 still clears 1.13 by 1.4x. A pass that stops ' +
          'running still reads 0 px / 0.0000 and fails both. ' +
          GROUND_T11 +
          'switching vignette off moves 59731 px / 3.4314 here, bit-identical across r1-r3 -- ' +
          'within 1% of the 59402/3.4137 reading the floor was set from. Unchanged. ' +
          SHELL_P0 +
          'switching the corner vignette off moves 59402 px / 3.4137 here -- the strongest of the ' +
          'four gated framings, because tel_marum at zoom 2 fills the corners with lit rock ' +
          'rather than with background. A pass that stops running reads 0 px / 0.0000.',
      },
      {
        layer: 'skirt',
        // CONTROLLER RULING (G5 follow-up, 2026-09-25): region-scoped rather
        // than a whole-frame floor lowered. Before `skirtRing` the skirt was
        // one quad spanning the map's own footprint, hidden under real
        // terrain by `SKIRT_Y` alone -- so hiding it moved pixels wherever
        // the smoothed ground's Catmull-Rom undershoot let it show through
        // (the G5 defect this task fixes), scattered well outside any one
        // corner, which is what the OLD floor (1100 px / 0.095, `SHELL_P0`)
        // was calibrated against. After the fix the ring draws ONLY past the
        // map edge, and on this corridor-zoomed framing that is a single
        // frame corner: the exact-diff bounding box between the shown and
        // skirt-hidden captures is x[0,212] y[0,99] (`layer-shown.png` vs
        // `layer-skirt-hidden.png`, pixel-exact RGB compare, not pixelmatch's
        // thresholded count). `{x:0,y:0,w:260,h:140}` adds a ~50/40px margin
        // around that box. Scoping is not a threshold widening -- the check
        // keeps its sensitivity exactly where the layer draws; a whole-frame
        // floor recalibrated on the fixed geometry would have to shrink
        // instead, diluted by the ~1.26M pixels the ring no longer touches.
        region: { x: 0, y: 0, w: 260, h: 140 },
        minDiffPixels: 900,
        minMeanAbsChannelDelta: 1.01,
        rationale:
          GROUND_T11 +
          'hiding the skirt moves 2780 px / 3.1120 inside this crop, bit-identical across r1-r3 -- ' +
          'within 3% of the 2705/3.0455 reading the floor was set from. Unchanged. ' +
          'measured 2026-09-25 on this fix, 3 consecutive full-gate runs on macOS 15 / M3 Pro, ' +
          'headless Chromium, software SwiftShader, frame loop frozen: bit-identical across all ' +
          'three at 2705 px / 3.0455. Floor is a third, rounded down: 900 px / 1.01 -- 9.5x and ' +
          '10.6x the OLD whole-frame floor (1100 px / 0.095) on the same two metrics, because the ' +
          'region excludes the ~1.26M pixels the ring never touches rather than averaging over ' +
          'them. The whole-frame reading of the identical fix is 2705 px / 0.0880 (see the task-2 ' +
          'report for the R-20 stop this replaces) -- BELOW the old floor on magnitude alone, which ' +
          'is why this check is scoped rather than recalibrated in place. Falsified: with the skirt ' +
          'mesh never added to the scene (the erasure case, not merely toggled) this reads a literal ' +
          '0 px / 0.0000 in-region too and fails both floors, exactly like every other layer check in ' +
          'this file.',
      },
      {
        layer: 'slope-light',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.0185,
        rationale:
          'Relief read (render/relief-read, 2026-10-15; terrain/relief-read.ts): ' +
          'driving the slope light\'s gain to 1 (the identity) moves 0 px / 0.0555 here, ' +
          'bit-identical on 3 fresh-page runs of tools/src/perf/relief-read-signal.ts (the gate\'s own ' +
          'capture, repaint control 0 px / 0.0000). Floor a third of it. Falsified: with the shader term ' +
          'removed the toggle reads 0 px / 0.0000.',
      },
      {
        layer: 'height-contours',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.1605,
        rationale:
          'Relief read (render/relief-read, 2026-10-15; terrain/relief-read.ts): ' +
          'driving the contour and height-tint amplitudes to 0 moves 0 px / 0.4817 here, ' +
          'bit-identical on 3 fresh-page runs of tools/src/perf/relief-read-signal.ts. Floor a third ' +
          'of it. Falsified: with the shader term removed the toggle reads 0 px / 0.0000.',
      },
      {
        // LAST on purpose: restoring it re-photographs the minimap's ground,
        // which also refreshes the transient glows that photograph carries,
        // and a check after it would read those too.
        layer: 'crown',
        region: { x: 1268, y: 758, w: 38, h: 28 },
        // 80 px is under SUB_THRESHOLD_PX: the magnitude floor carries it.
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 1.4779,
        rationale:
          'Crown summits (render/crown-summit; terrain/crown.ts): the crown at (24,20.5) is outside this ' +
          '3D frame and shows only in the minimap, so the check is scoped to its minimap box. Hiding the ' +
          'layer (today\'s terraced pad) moves 80 px / 4.4339 there, bit-identical on 3 fresh-page runs of ' +
          'tools/src/perf/relief-read-signal.ts --layers=crown (the gate\'s own capture, repaint control ' +
          '0 px / 0.0000). Floor a third of it. A plain re-photograph of the ground with no toggle moves ' +
          '7 px / 0.041 in this box, far under the floor. Falsified: with no crown built the toggle reads ' +
          '0 px / 0.0410 (that re-photograph alone), under the floor.',
      },
    ],
    rationale:
      'whole frame, tel_marum boulder corridor @ tile (10,15) zoom 2, tick 500 -- the T1-C boulder ' +
      'field plus the extruded rock-ridge relief either side of it. Noise 0 px / 0.0000 over 73 gate ' +
      'runs in two samples (24 + 49; macOS SwiftShader) before the lit renderer, a literal ' +
      '0 px / 0.0000 again over 5 runs against the 2026-09-14 baseline, and 0 px / 0.0000 over 5 ' +
      'more against the 2026-09-15 side-light baseline; thresholds unchanged. ' +
      'Deleting every boulder decor object read 36001 px / 2.6292 here pre-lit -- 900x and 657x ' +
      'the thresholds -- while quiet, open-ground and vehicle did not move outside their own noise ' +
      'at all. The scatter defect also fired here, at 86 px / 0.1452, so this is map coverage ' +
      'rather than a single-feature tripwire.',
  },
  aftermath: {
    // No darwin baseline exists for this scenario -- it ships in the same
    // commit that adds it, so there is nothing to compare a capture against
    // yet (`golden-baseline` exits 3 here, never a silent pass). What votes
    // in that state is the reference-free layer checks below, exactly the
    // regime `three-baseline-gate.ts`'s own top comment describes.
    region: null,
    // Copied from `quiet`, and now MEASURED (fix wave I-2): 22 fresh-process
    // captures against a provisional local baseline (a scratch directory,
    // never committed) read 0 px / 0.0000 on all 22. At the old framing, on
    // the sandbox force, two captures of one commit differed by 519-656 px /
    // 0.040-0.047 -- 13-16x this budget -- from idle mesh units and a live
    // fight on the frame clock. The thresholds were not raised; the camera
    // and the showcase moved (see `AFTERMATH_SCENARIO`).
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'environment',
        minDiffPixels: 5772,
        minMeanAbsChannelDelta: 0.78,
        rationale:
          L1_ENV +
          'The showcase frame has no unit in it; decor, props and the wrecked car take the sky. Measured 17317 px / 2.3523; floor a third of that. ' +
          'WATCHED GOING RED: `EnvironmentRegistry.setEnabled` made a no-op reads 0 px / 0.0000 on this frame, under both floors.',
      },
      {
        layer: 'props',
        minDiffPixels: 1783,
        minMeanAbsChannelDelta: 0.1505,
        rationale:
          GROUND_T11 +
          'hiding the prop batch moves 5355 px / 0.4189 here, bit-identical across r1-r3 -- within ' +
          '0.1% of the 5351 px reading the floor was set from, 7.3% below on magnitude, still 2.8x ' +
          'the floor. Unchanged. ' +
          'measured 2026-09-27 on ground plan 2, Task 5 (the one prop batch, `terrain/prop-mesh.ts`), ' +
          '3 consecutive runs (`--scenario=quiet,aftermath`) on macOS 15 / M3 Pro, headless Chromium, ' +
          'software SwiftShader, frame loop frozen; bit-identical across the three, repaint control ' +
          '0 px / 0.0000. Floors are a third of the smallest reading, rounded down. ' +
          'hiding the prop batch moves 5351 px / 0.4518 here, from ONE prop -- the wrecked car ' +
          'at the road\'s edge above the north showcase site, which is the only one of the map\'s 15 ' +
          'whose origin projects inside this zoom-2.2 frame; the car and the shadow it throws ' +
          'across the crater are the whole signal. One object is a thin witness, and it is named ' +
          'as one: moving the camera or the placement rule can take it out of frame, and that ' +
          'reads as 0 px here. The second map for the props check, and the stronger one. ' +
          'Floor 0.1505, not 0.1506: a third of 0.4518 is 0.15059999... in binary floating point. ' +
          'Falsified by making `composeTerrain` place no props (`propPlacements: []`, the pure ' +
          'tests untouched): 0 px / 0.0000, FAIL.',
      },
      {
        layer: 'decals',
        minDiffPixels: 41000,
        minMeanAbsChannelDelta: 2.07,
        rationale:
          GROUND_T11 +
          'hiding both decal pools moves 120278 px / 5.8225 here, bit-identical across r1-r3 -- 3.0% ' +
          'below the 124019 px reading the floor was set from, 6.4% below on magnitude; both still ' +
          '2.8x-2.9x the floor. Unchanged. ' +
          GROUND_T17 +
          'hiding both decal pools erases the whole showcase -- every crater, scorch, oil and ' +
          'rubble mark plus both tread and tyre runs, at all three sites -- moving 124019 px / ' +
          '6.2238 (29979 / 1.5346 at the old zoom-1 framing, floor 9900 / 0.5). This is the scenario the showcase exists to be judged on: the two decal pools ' +
          '(`decal-pool.ts`) draw nothing anywhere else in the gate (no other scenario stamps a ' +
          'mark), so this is the only witness for whether the showcase drew at all. Falsified by ' +
          'commenting out `stampDecalShowcase`\'s call in `ThreeRenderer` (R-16\'s D4 entry point): ' +
          '0 px / 0.0000, FAIL.',
      },
      {
        layer: 'ground-wear',
        minDiffPixels: 1156,
        minMeanAbsChannelDelta: 0.123,
        rationale:
          'Ground wear (GH-2056, units/ground-wear.ts; decal kind `wear`): hiding the layer rewrites the live `wear` stamps to a kind ' +
          'outside the table (`DecalPool.setKindHidden`), which both decal programs read as opacity 0. The showcase lays six a site ' +
          '(one, two and three stacked layers, a column east of the lattice). It moves 3469 px / 0.3690 here, bit-identical on 3 fresh-page ' +
          'runs of tools/src/perf/relief-read-signal.ts --scenario=aftermath --layers=ground-wear (the gate\'s own capture, SwiftShader ' +
          'ANGLE/Vulkan, 1400x900, tick 300, repaint control 0 px / 0.0000; 6 Dec 2026, locally: CI re-measures at the bless). Floor a ' +
          'third of the smallest, rounded down. WATCHED GOING RED: `SHOWCASE_WEAR_ROWS` set to 0 (the showcase stamps no wear) reads 0 px ' +
          '/ 0.0000, under both floors.',
      },
      {
        layer: 'roads',
        minDiffPixels: 480,
        minMeanAbsChannelDelta: 0.16,
        // GROUND TASK 11 FINDING (2026-09-28, not a stop): driving `uRoadOn` to 0 now moves 639 px /
        // 0.4415 here, bit-identical across r1-r3. The pixel count fell 56% from the 1453 the floor
        // was set from (magnitude -8.9%, just over 5%) -- still above the 480-px floor, but the
        // margin has eroded from 3.0x to 1.3x, the same pattern seen on `quiet`'s roads check.
        // Reported alongside it rather than acted on for the same reason: it still passes, roads is
        // not in the decor/scatter exception, and floors are never lowered on a fall. Not changed;
        // left at 480/0.16.
        rationale:
          GROUND_T11 +
          'hiding `roads` moves 639 px / 0.4415 here, bit-identical across r1-r3 -- see the FINDING ' +
          'comment above the field. ' +
          GROUND_T17 +
          'driving `uRoadOn` to 0 removes the diagonal road this map\'s own `road` showcase site sits ' +
          'on, packed surface tone, shoulder, ruts and knoll grain together, moving 1453 px / 0.4848 ' +
          '(982 / 0.2565 at the old framing, floor 300 / 0.08). ' +
          'A second witness for `roads` on a second map (`quiet`\'s outskirts crossroads is the ' +
          'first) -- this one on a diagonal road rather than a cardinal one, which the shipped ' +
          'road-graph code does not special-case, so agreement here is real coverage rather than a ' +
          'restatement. Smaller than quiet\'s 187/0.468 in absolute pixel count but larger in ' +
          'magnitude, because this crop is closer to the road than the outskirts crossroads shot is. ' +
          'Falsified by baking control B\'s road distance (B.g) to 255 in `buildControlMap`: ' +
          '0 px / 0.0000, FAIL on both floors.',
      },
      {
        layer: 'macro',
        minDiffPixels: 0,
        // The one floor the reframe LOWERED (0.26 -> 0.23): the reading fell
        // from 0.7833 to 0.7082, and a third of it is 0.236.
        minMeanAbsChannelDelta: 0.23,
        rationale:
          GROUND_T11 +
          'driving the macro amplitude to 0 moves 5 px / 0.6905 here, bit-identical across r1-r3 -- ' +
          '2.5% below the 0.7082 reading the floor was set from, still 3.0x the floor. Unchanged. ' +
          GROUND_T17 +
          'driving the macro field\'s amplitude to 0 moves 3 px / 0.7082 (21 px / 0.7833 at the old ' +
          'framing, floor 0.26 -- the one floor the reframe lowered). THREE pixels is under ' +
          'SUB_THRESHOLD_PX (100), so `minDiffPixels` is 0 for the reason `LayerCheckSpec` allows it, ' +
          'exactly as on `quiet` and `open-ground`: the field is a ratio shift over a wide area, mostly ' +
          'under pixelmatch\'s 0.1 threshold, and the magnitude is the whole check. The STRONGEST macro ' +
          'magnitude witness in the gate (0.7082 against quiet\'s 0.4798 and open-ground\'s 0.8773\'s ' +
          'own crop -- this one is a whole 1400x900 frame, not a crop, yet still reads high because ' +
          'the centroid camera sits over sloped ground the field shades unevenly). F-18: the pure ' +
          '`buildMacroField(48, 48)` predicts mean |m| 0.2130 over this frame\'s 253-tile footprint ' +
          '(0.2645 over 961 tiles at the old zoom-1 framing) ' +
          '(elevation-aware projection, the same `tileToCapture` `baseline.test.ts` already trusts ' +
          'for `RELIEF_SCENARIO framing`, at this scenario\'s own camera/zoom) -- above the 0.2 the ' +
          'ruling asks a witness to clear, and the third map (after `quiet` and `open-ground`) to do ' +
          'so; `relief` does not and does not declare the check (see that entry). Falsified by ' +
          'initialising `uMacroAmp` to 0 in `groundUniforms()`: 0 px / 0.0000, FAIL.',
      },
      {
        layer: 'scatter',
        minDiffPixels: 1990,
        minMeanAbsChannelDelta: 0.19,
        rationale:
          GROUND_T11 +
          'hiding the grain mesh moves 5690 px / 0.5807 here, bit-identical across r1-r3 -- 4.7% ' +
          'below D9\'s 5970/0.5948 reading (magnitude 2.4%), both within 5%. Unchanged. ' +
          GROUND_T17 +
          'hiding the grain mesh moves 6193 px / 0.7816 here (5195 / 0.6546 at the old framing, ' +
          'floor 1700 / 0.21). A fourth scatter witness (after ' +
          '`quiet`, `open-ground` and `relief`), on ground that carries BOTH a diagonal road and ' +
          'freshly-stamped decals under the same scatter mesh -- the composite order between scatter ' +
          'and a ground mark was never exercised by an existing scenario. No `toneCheck` declared: ' +
          'the tone-collapse ratio depends on the SAME `ground-albedo` + `macro` backdrop every other ' +
          'scatter witness uses, and this scenario adds nothing that ratio needs a fresh floor for -- ' +
          'declaring one here without a distinct measured population would only restate `open-ground`\'s ' +
          '0.9260/0.7109 gap on different ground. Falsified by making `buildScatter` return an empty ' +
          'array: 0 px / 0.0000, FAIL. ' +
          'D9 (ground plan 2, Task 2, 2026-09-27): after the grain trims, hiding the grain mesh ' +
          'moves 5970 px / 0.5948 here, bit-identical across 3 consecutive full-gate runs ' +
          '(r1-r3). Floor re-derived per N-7 as a third of the smallest of the three readings, ' +
          'rounded down: 1990 px / 0.19, down from the pre-D9 2000 px / 0.26 -- a fall, kept as ' +
          'such. No `toneCheck` on this scenario, so N-7\'s ratio-floor rule does not apply here. ' +
          'Re-derived under N-7, approved by the lead on 2026-09-27.',
      },
      {
        layer: 'slope-light',
        // 9 px is under SUB_THRESHOLD_PX: the magnitude floor carries it.
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.4981,
        rationale:
          'Relief read (render/relief-read, 2026-10-15; terrain/relief-read.ts): ' +
          'driving the slope light\'s gain to 1 (the identity) moves 9 px / 1.4944 here, ' +
          'bit-identical on 3 fresh-page runs of tools/src/perf/relief-read-signal.ts (the gate\'s own ' +
          'capture, repaint control 0 px / 0.0000). Floor a third of it. Falsified: with the shader term ' +
          'removed the toggle reads 0 px / 0.0000.',
      },
      {
        layer: 'height-contours',
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.132,
        rationale:
          'Relief read (render/relief-read, 2026-10-15; terrain/relief-read.ts): ' +
          'driving the contour and height-tint amplitudes to 0 moves 3 px / 0.3962 here, ' +
          'bit-identical on 3 fresh-page runs of tools/src/perf/relief-read-signal.ts. Floor a third ' +
          'of it. Falsified: with the shader term removed the toggle reads 0 px / 0.0000.',
      },
      {
        layer: 'crater-rims',
        minDiffPixels: 3377,
        minMeanAbsChannelDelta: 0.205,
        rationale:
          'Crater rims (Defilade Task 5, GH-705; decal-pool.ts craterHeight): hiding the layer sets the ' +
          'rim gain to 0, today\'s flat crater decal. It moves 10133 px / 0.6150 here, bit-identical on 3 ' +
          'fresh-page runs of tools/src/perf/relief-read-signal.ts --scenario=aftermath --layers=crater-rims ' +
          '(the gate\'s own capture, SwiftShader, repaint control 0 px / 0.0000; 2026-10-23, with the ' +
          'view-fitted shadow box on). Floor a third of it, rounded down. Falsified: with ' +
          'CRATER_RIM_GAIN at 0 the toggle reads 0 px / 0.0000, under the floor.',
      },
      {
        // LAST on purpose: restoring it re-photographs the minimap's ground,
        // which also refreshes the transient glows that photograph carries,
        // and a check after it would read those too.
        layer: 'crown',
        region: { x: 1212, y: 692, w: 40, h: 52 },
        // 61 px is under SUB_THRESHOLD_PX: the magnitude floor carries it.
        minDiffPixels: 0,
        minMeanAbsChannelDelta: 0.7204,
        rationale:
          'Crown summits (render/crown-summit; terrain/crown.ts): the crown at (11,8) is outside this ' +
          '3D frame and shows only in the minimap, so the check is scoped to its minimap box. Hiding the ' +
          'layer (today\'s terraced pad) moves 61 px / 2.1612 there, bit-identical on 3 fresh-page runs of ' +
          'tools/src/perf/relief-read-signal.ts --layers=crown (the gate\'s own capture, repaint control ' +
          '0 px / 0.0000). Floor a third of it. A plain re-photograph of the ground with no toggle moves ' +
          '1 px / 0.001 in this box, far under the floor. Falsified: with no crown built the toggle reads ' +
          '0 px / 0.0011 (that re-photograph alone), under the floor.',
      },
    ],
    rationale:
      'whole frame, qarn_hadid decal showcase centroid @ (34.5,32), zoom 2.2, tick 300 -- the ' +
      'fixed D4 crater/scorch/oil/rubble/tread/tyre showcase on its road, relief and flat sites, ' +
      'anchored clear of the sandbox force so no unit and no live effect is in frame. The only ' +
      'shipped map with a relief showcase site, and the only gated scenario that stamps any ground ' +
      'decal at all. Noise measured 2026-09-25 (fix wave I-2): 0 px / 0.0000 on 22 of 22 ' +
      'fresh-process captures against a provisional local baseline; at the old framing on the ' +
      'force, 519-656 px / 0.040-0.047 between two captures of the same commit. No committed ' +
      'baseline yet in any environment -- see `GROUND_T17`.',
  },
  rubble: {
    // GH-1197 P5, `RUBBLE_SCENARIO`: the settled-rubble showcase. No baseline exists for it in ANY environment: it
    // ships in the change that adds it, and the first comes from CI and the post-merge bless after the lead has seen
    // it. CI's `visual` job is red until then -- the `fogged` and `aftermath` precedent, and intended. Do not bless
    // from the branch.
    //
    // 40 px / 0.004 is `aftermath`'s own ceiling, carried over: the same map, the same anchor and zoom, no unit or
    // live effect in frame, every mark and chunk dated sim time 0 (the chunks are placed AT REST: no flight, nothing on
    // the frame clock). Re-derive it from the first CI readings, as GH-803 did for the others.
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'debris',
        // Derived 11 Nov 2026 from `visual` (linux-x64-swiftshader) readings of the SAME picture, bit-identical on
        // ci.yml runs 42964829598, 42984171949 and 43010354828 (and 42877078966): 9993 px / 0.4669 each. The
        // `visual-backends (webgl2)` job, a different environment, read 10314 px / 0.4759 (runs 42984171949,
        // 43010354828), above these, so one floor holds for both. A third of the smallest, rounded down: 3331 px,
        // 0.1556.
        minDiffPixels: 3331,
        minMeanAbsChannelDelta: 0.1556,
        rationale:
          'GH-1197 P5: hiding the debris pool (the `debris` layer, a flag the pool consults) must move this frame -- ' +
          'the 58 resting chunks of the two showcase collapses are the picture. Floors are a third of the smallest of ' +
          'three CI readings (9993 px / 0.4669; runs 42964829598, 42984171949, 43010354828). At the renderer level, a ' +
          'no-op placement (the showcase spawning no chunks) turns `ThreeRenderer.collapse-debris.test.ts` red.',
      },
    ],
    rationale:
      'whole frame, qarn_hadid rubble showcase centroid @ (35,33), zoom 2.2, tick 300 -- two settled collapses (a 3x3 ' +
      'limestone house on the decal showcase\'s flat site, a 2x2 dust shed on its road site), each its rubble decal and ' +
      'its chunks at rest, dated sim time 0, clear of the sandbox force (GH-1197 P5). Ceilings carried from aftermath; ' +
      'NO baseline yet: the first comes from CI at the post-merge bless, after the lead has seen it.',
  },
  ragdoll: {
    // GH-1223 slice 1, `RAGDOLL_SCENARIO`: the ragdoll showcase. No baseline exists for it in ANY environment: it ships in
    // the change that adds it, and the first comes from CI and the post-merge bless after the lead has seen it. CI's
    // `visual` job is red until then -- the `fogged` and `aftermath` precedent, and intended. Do not bless from the
    // branch.
    //
    // 40 px / 0.004 is `aftermath`'s own ceiling, carried over: the same map and zoom, no sim unit or live effect in
    // frame, and every body placed by physics stepped on the SIM clock from hashed inputs (the deterministic Rapier
    // build), so two captures of one commit must agree. Re-derive it from the first CI readings, as GH-803 did.
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'ragdolls',
        // Derived 11 Nov 2026 from six CI readings of the SAME picture. `visual-backends (webgl2)`: 3254 px / 0.1654 on
        // ci.yml runs 42924511919, 42965034375, 43017132029 and 43035076032, bit-identical. `visual` (SwiftShader): 3309 px /
        // 0.1699 on runs 42908323186 and 42984769518, higher, so one floor holds for both. A third of the smallest, rounded
        // down: 1084 px, 0.0551.
        minDiffPixels: 1084,
        minMeanAbsChannelDelta: 0.0551,
        rationale:
          'GH-1223 slice 1: hiding the ragdolls (the `ragdolls` layer, a flag re-applied every frame) must move this ' +
          'frame -- the six figures of the two showcase teams are the picture. Floors are a third of the smallest of ' +
          'three CI readings (3254 px / 0.1654; runs 42924511919, 42965034375, 43017132029). At the renderer level, a ' +
          'showcase that claims nothing turns `ThreeRenderer.ragdoll-showcase.test.ts` red.',
      },
    ],
    rationale:
      'whole frame, qarn_hadid ragdoll showcase @ (38.5,36.5), zoom 2.2, tick 300 -- two renderer-only inf_squad teams ' +
      'on the decal showcase flat site, clear of the sandbox force: one ragdoll frozen at rest (died at sim time 0), ' +
      'one 0.2 s into its fall (died at tick 292). The mid-fall team is the determinism witness: frame-clock physics ' +
      'moves it per process. Ceilings carried from aftermath; NO baseline yet: the first comes from CI at the ' +
      'post-merge bless, after the lead has seen it (GH-1223).',
  },
  'soft-smoke': {
    // GH-1400, `SOFT_SMOKE_SCENARIO`: the soft-particle G-visual witness. No baseline exists in ANY environment: it ships
    // in the change that adds it, and the first comes from CI and the post-merge bless after the lead has seen it. CI's
    // `visual` job is red until then (the `fogged`, `aftermath`, `rubble` and `ragdoll` precedent). Do not bless from the
    // branch.
    //
    // 40 px / 0.004 is `aftermath`'s own ceiling, carried over: the same map, camera, zoom and tick, plus a smoke field
    // aged on a FIXED frame. Re-derive it from the first CI readings, as GH-803 did; if two captures of one commit
    // disagree past it, that is a finding about the smoke field's clock, not a number to widen.
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'soft-depth',
        // The WORLD view only: the HUD strip (top 48 px) and the minimap (from x 1170) are out. The one-run probe's
        // `aftermath` and `relief` readings were all minimap pixels, so a whole-frame check could pass on the minimap.
        region: { x: 0, y: 48, w: 1170, h: 852 },
        minDiffPixels: 880,
        minMeanAbsChannelDelta: 0.0763,
        rationale:
          'GH-1873 (GH-1400 G-visual): hiding the soft-particle depth fade (`soft-depth`: both legacy consumers back on their shipped ' +
          'programs) moves the world view by 2641 px / 0.2290 where six smoke fields stand on the ground, on all three CI readings, ' +
          'bit-identical (ci.yml run 46055616289 attempts 1 and 2, run 46059436724 attempt 2; linux-x64-swiftshader, 1400x900, ' +
          'targetTick 300). Floors a third of that, rounded down (880, 0.0763). WATCHED GOING RED: `rlSoftFade` forced to return 1.0 ' +
          '(soft particles still on, the fade dead), a pushed run on the GH-1873 PR, since reverted.',
      },
    ],
    rationale:
      "whole frame, aftermath's qarn_hadid framing @ (34.5,32), zoom 2.2, tick 300, plus six rocket landings aged 720 ms " +
      'on a fixed 16 ms frame: smoke billows on the ground, the soft-particle fade\'s witness (GH-1400). Ceilings carried ' +
      'from aftermath; NO baseline yet: the first comes from CI at the post-merge bless, after the lead has seen it.',
  },
  dusk: {
    // NOT GATED, deliberately and from birth (spec §3.6: "`dusk` is a
    // report-only capture"), the same way `combat` is NOT GATED as a finding
    // -- but for the opposite reason. `combat` is unbudgeted because nobody
    // has found a threshold that survives its own noise; `dusk` has no
    // threshold to find in the first place. It is one lit frame under a
    // preset, and the preset itself is pinned by unit tests
    // (`time-of-day.test.ts` and its neighbours) -- what a pixel count here
    // would be voting on is "did the light change", which is the point of
    // the capture, not a defect. There is nothing to floor: no layer here is
    // being toggled to prove it contributes, the way `haze`/`scatter`/`decor`
    // are on `quiet`. It exists so the lead can look at dusk and say whether
    // it reads right, the same way `day` is pinned bit-identical (Task 8) and
    // `dusk`/`dawn` are judged by eye instead.
    region: null,
    maxDiffPixels: 0,
    maxMeanAbsChannelDelta: 0,
    gated: false,
    layerChecks: [],
    rationale:
      "REPORT-ONLY BY DESIGN (spec §3.6), not a gap awaiting calibration. quiet's own map/camera/" +
      'tick under the dusk preset -- judged by the lead\'s eye against `day`, never by a threshold.',
  },
  'fog-floor': {
    // GH-2053 (Visual A5, the lead's ruling of 6 Dec 2026), `FOG_FLOOR_SCENARIO`: Tel Marum free play at tick 30, the play zoom, the frame
    // the lead looked at. No baseline exists for it in ANY environment: it ships in the change that adds it, and the first one comes from the
    // post-merge bless from CI. In an environment whose manifest already exists a missing entry is exit 1, not 3, so CI's `visual` job is
    // red until that bless -- the `fogged` and `kitted` precedent, and intended. What votes meanwhile is the repaint control and `fogFloor`.
    //
    // 40 px / 0.004 is `fogged`'s ceiling carried over (the same fog pass, a frozen frame): it has NOT been read against a stored
    // `fog-floor` baseline, since none exists. Re-derive it from the first CI runs after the bless.
    //
    // MEASURED here (SwiftShader, own dev server, 2 fresh loads, bit-identical): never-seen ground luma 16.6 BEFORE the floor (23.9/15.5/5.9),
    // 32.0 after (44.3/30.3/13.3, 288 floorable points), fog off 87.1, in sight 80.0. WATCHED GOING RED: `FOG_FLOOR_OF_EXPLORED` = 0 (no
    // floor) reads 16.6 against the 28.6 minimum; `FOG_FLOOR_OF_EXPLORED` = 1 (the cap off) reads 53% of fog-off and 58% of in-sight ground,
    // over the 50% ceilings.
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [],
    fogFloor: FOG_FLOOR_TEL_MARUM_SPEC,
    rationale:
      'whole frame: Tel Marum at tick 30, the never-seen tier at the play zoom. 40 px / 0.004, `fogged`\'s ceiling carried over; ' +
      'the floor check reads never-seen tiles (the page\'s own fog grid) at 32.0 luma, 16.6 without the floor.',
  },
  'halam-backdrop': {
    // GH-2656 (part of GH-161): `HALAM_BACKDROP_SCENARIO`, the valley backdrop beyond wadi_halam_4's west rim. REPORT-ONLY, so it is
    // captured, self-checked and printed on every run, and never baselined (the gate stores no PNG for a scenario that cannot vote).
    // What ends it: the lead looks at the CI captures and the backdrop stops being a prototype (`debug-layers.ts` still calls it one).
    // Then this entry is gated, its ceilings come from three CI captures' own run-to-run noise, its baseline is blessed from CI (the
    // `visual-baseline-bless` workflow, never a branch), and the layer check below loses its `reportOnly`.
    region: null,
    maxDiffPixels: 0,
    maxMeanAbsChannelDelta: 0,
    gated: false,
    layerChecks: [
      {
        layer: 'backdrop',
        // GH-2667: from CI, never a branch. Seven `visual-scenes (2)` readings on linux-x64-swiftshader since PR 2666 merged, bit-identical:
        // 230860 px / 8.1488 (among them dev pushes 5433a1c12, ci.yml run 50131380431, job 154579389631, and a69318f8f, run 50158524347,
        // job 154675015032, and PR run 50126730619, job 154563036730). A third, rounded down: 76953 px, 2.7162. The layer moves about
        // 23% of the frame's pixels, so the floor sits far above noise and far below the signal.
        minDiffPixels: 76953,
        minMeanAbsChannelDelta: 2.7162,
        reportOnly:
          'GH-2656/GH-2667: the floor is set from three CI readings (230860 px / 8.1488, bit-identical), and the check still votes on ' +
          'nothing: whether `halam-backdrop` is gated is the lead\'s call (see the entry). This field goes when the scenario is gated.',
        rationale:
          'GH-2656: hiding `backdrop` puts back the flat skirt and the never-seen off-map fog (`ThreeRenderer`\'s A/B switch), so the ' +
          'toggle moves every pixel of the wall, its terraces and the floor ring in frame.',
      },
    ],
    rationale:
      'REPORT-ONLY (GH-2656): wadi_halam_4 @ civ_refuge, zoom 1, tick 100, the valley backdrop beyond the west rim. Gated once the lead ' +
      'has looked at CI captures and the backdrop is no longer a prototype; the layer check shows the frame sees the backdrop.',
  },
  wetland: {
    // GH-1361 slice 2 (the lead's rulings D9 and D10, 16 Nov 2026), `WETLAND_SCENARIO`: the first gated rain map. No baseline exists for it in
    // ANY environment: it ships in the change that adds it, and the first one comes from the bless from CI, in a PR of its own, after the
    // lead has looked. Until then a missing entry is exit 1 in an environment that has a manifest, so CI's `visual` job is red -- the `fogged`,
    // `kitted` and `fog-floor` precedent, and intended. What votes meanwhile is the repaint control and the five layer checks below.
    //
    // 40 px / 0.004 is `fogged`'s ceiling carried over (a frozen frame): NOT yet read against a stored baseline. Re-derive it from the first
    // CI runs after the bless.
    //
    // The floors are a third of three fresh-page runs of `relief-read-signal.ts --scenario=wetland` (linux SwiftShader, own dev server, 23 Dec
    // 2026), bit-identical, repaint control 0 px / 0.0000: glint 391 / 0.0317, wet 1309 / 0.6091, marsh 887 / 0.4191, ripples 373 / 0.0324,
    // rain 12103 / 0.6885. WATCHED GOING RED: the glint's light term times 0 leaves `glint` at 16 px / 0.0012 (the unit metal in the frame's corner).
    region: null,
    maxDiffPixels: 40,
    maxMeanAbsChannelDelta: 0.004,
    layerChecks: [
      {
        layer: 'glint',
        minDiffPixels: 130,
        minMeanAbsChannelDelta: 0.0105,
        rationale:
          'GH-1361 slice 2: the glint on the ripple rings, on the marsh and the puddles in sight. The force stands at the frame\'s edge, so its own metal is ' +
          'worth only 16 px / 0.0012 here: both floors fail if the rings lose their light and the guns do not.',
      },
      {
        layer: 'wet',
        minDiffPixels: 436,
        minMeanAbsChannelDelta: 0.203,
        rationale:
          'The puddle and marsh water (`uWetAmp`), and the ripples and their glint on it: hiding it bares the wet ground under the water.',
      },
      {
        layer: 'marsh',
        minDiffPixels: 295,
        minMeanAbsChannelDelta: 0.1396,
        rationale:
          'The marsh water alone (`uMarshAmp`); the road puddles stay, which is why it reads less than `wet`.',
      },
      {
        layer: 'ripples',
        minDiffPixels: 124,
        minMeanAbsChannelDelta: 0.0107,
        rationale:
          'The rings on the water with the glint that rides them: the glint is compiled into the ripple loop, so hiding the ripples takes both. ' +
          'Without the glint the bend and swing alone read 0 px / 0.0030 here, under both floors.',
      },
      {
        layer: 'rain',
        minDiffPixels: 4034,
        minMeanAbsChannelDelta: 0.2295,
        rationale:
          'The falling rain\'s one mesh, streaks and splashes, across the whole frame.',
      },
    ],
    rationale:
      'whole frame: ein_qasab at tick 100, zoom 1, the marsh edge beside the force. 40 px / 0.004, `fogged`\'s ceiling carried over until ' +
      'CI has read the scene against its own baseline.',
  },
  combat: {
    // NOT GATED, and this is a finding rather than a gap. Real deaths, wrecks,
    // collapse and VFX put 969-3847 differing pixels / 0.19-0.36
    // meanAbsChannelDelta between two captures of the same commit. The
    // re-injected scatter defect reads 3231 px / 0.6006 on this same scenario
    // -- INSIDE the noise band on pixel count and only 1.7x it on
    // meanAbsChannelDelta. No threshold placed between those is a signal. It
    // is still captured, still diffed and still reported (and its PNGs still
    // upload as CI artifacts) so a human can look; it just does not vote.
    region: null,
    maxDiffPixels: 0,
    maxMeanAbsChannelDelta: 0,
    gated: false,
    // No reference-free check: this scene cannot even hold still between two
    // photographs. Two screenshots taken with NO repaint at all between them
    // differ by 10989 px / 0.4962 and then 22215 px / 2.0043 -- something in
    // the mission path is still painting after the frame loop is frozen (the
    // sandbox scenarios are bit-identical under the same test). Until that is
    // found, a toggle A/B here would be measuring it. Report-only twice over.
    layerChecks: [],
    rationale:
      'REPORT-ONLY. Same-commit noise 969-3847 px / 0.19-0.36; the re-injected scatter defect reads ' +
      '3231 px / 0.6006 -- inside the noise on pixel count, 1.7x it on meanAbsChannelDelta. No ' +
      'honest threshold exists between them, so this scene is reported and not voted on.',
  },
} as const;

/**
 * GH-943 P1 (T5): the `bloom` ZERO check. Bloom thresholds a scene-referred LINEAR luminance of 1.0 (`bloom-spec.ts`), and the
 * census holds every quiet frame under 0.9 (with the sun glint hidden: the glint is a deliberate HDR point, GH-1361), so hiding the bloom
 * must move NOTHING: exactly 0 px and 0.0000. A frame that moves is
 * a bloom adding where nothing exceeds 1.0 (a threshold or smoothWidth drift, or a node graph that blends instead of adding 0).
 * Declared on every gated scenario whose frame is quiet by construction (tick 0, nothing fired, or a framing with no effect in
 * it); `aftermath` is NOT among them -- it steps to tick 300 with the sandbox force firing, and its muzzle-flash lights are the
 * documented over-1.0 pixels in `perf/bloom-census.ts`, so a zero check there would measure the flash, not a defect.
 * Witnessed on BOTH node keys and legacy by the parity job (`parity-bands.ts`, band `zero`). Below `ZOOM_FADE_OFF` (0.7) the
 * bloom is already faded to 0 on every arm, so on such a framing this check is true but vacuous; the framings at zoom >= 0.7 are
 * the ones that can fail it.
 */
const BLOOM_ZERO_CHECK: LayerCheckSpec = {
  kind: 'zero',
  layer: 'bloom',
  // GH-1361: the sun glint is an HDR point by design, so the question "does bloom add anything where nothing exceeds 1.0" is asked
  // with it hidden. Dropping this hold turns `vehicle` red (hiding bloom moves ~485 px with the glint on).
  holdHidden: ['glint'],
  minMeanAbsChannelDelta: 0,
  minDiffPixels: 0,
  rationale:
    'ZERO check (no floor), asked with the `glint` layer HELD HIDDEN (`holdHidden`; GH-1361 made the sun glint a deliberate HDR point): the bloom ' +
    'thresholds linear luminance 1.0 and the quiet-frame census holds every frame under 0.9 without the glint, so hiding it must move exactly nothing. Falsified by BLOOM_THRESHOLD = 0.5 in `bloom-spec.ts`: the high-pass then passes the ' +
    'lit ground and the check goes red on any scenario at zoom >= 0.7. Dropping the hold turns `vehicle` red (485 px / 0.0800 with the glint ' +
    'on, measured locally: SwiftShader, 3 bit-identical loads); `vehicle` also carries a positive `bloom` floor, because a dead bloom pass passes every zero check.',
};

/** The scenarios the zero check is declared on: every gated one except `aftermath` (see `BLOOM_ZERO_CHECK`) and `relief`
 * (tick 500: the legacy reading is 167 px / 0.0139, pixels exceed linear 1.0; lead-approved 6 Nov, PR 1061). No threshold moved.
 */
const BLOOM_ZERO_SCENARIOS: readonly string[] = ['quiet', 'open-ground', 'vehicle', 'kitted', 'fogged', 'graded'];

/** The scenarios the node ground's height blend can be seen in: highland ground, rock in the frame (census 23-31% at the play zoom, design 2.4 / section 1.4). */
export const HEIGHT_BLEND_ROCK_SCENARIOS: readonly string[] = ['relief', 'aftermath'];
/** The scenario with no height and no slope at all: the stage contributes 0 there. */
export const HEIGHT_BLEND_FLAT_SCENARIOS: readonly string[] = ['quiet'];

/**
 * GH-1226 S7 (design 2026-11-12 section 6, gate G7), LEGACY arm: hiding `height-blend` moves NOTHING. The layer is a no-op on the legacy renderer (no record,
 * `setHeightBlendVisible` returns 0), and the legacy program is pinned unchanged by L2; this is the same fact on the pixels, from the existing baselines with no
 * bless. Sound only where the zero-time repaint control reads exactly 0: neither scenario declares a `repaintControl` override, so each is held to the global 0.
 * Falsified by reading `amp` (or anything of the height blend) in the legacy ground GLSL: the legacy frame then moves with the layer.
 */
const HEIGHT_BLEND_LEGACY_ZERO: LayerCheckSpec = {
  kind: 'zero',
  arms: ['legacy'],
  layer: HEIGHT_BLEND_LAYER,
  minMeanAbsChannelDelta: 0,
  minDiffPixels: 0,
  rationale:
    'ZERO check (no floor), LEGACY arm only: the height blend is a node-ground effect, so on the shipping renderer hiding its layer must move exactly nothing. ' +
    'Pinned beside L2 (the legacy ground program equals main\'s): this is the same claim on the pixels. Falsified by reading `amp` in the legacy ground GLSL.',
};

/**
 * GH-1226 S7, NODE arms (`webgl2`, `webgpu`): hiding `height-blend` must MOVE the frame on the two scenarios that frame rock (about 23-31% of the frame, the
 * census). Each scenario has its own floor, a third of the smallest CI reading of it, rounded down (`baseline.test.ts`'s `MEASURED` holds the readings).
 * ci.yml run on PR 1943, linux-x64-swiftshader, `visual-backends` webgl2 and webgpu arms, hiding the layer with the parity hide held for every other reading:
 *   relief    webgl2 23572 px / 1.1214, webgpu 23581 px / 1.1200;
 *   aftermath webgl2 153879 px / 8.4454, webgpu 153643 px / 8.4311.
 * Bless from CI numbers only. Falsified by tones equal to the base (amplitudes 0): hiding the layer then moves 0.
 */
const HEIGHT_BLEND_NODE_FLOORS: Readonly<Record<string, { px: number; mean: number }>> = {
  relief: { px: 7857, mean: 0.37 },
  aftermath: { px: 51214, mean: 2.81 },
};
const heightBlendNodeFloor = (id: string): LayerCheckSpec => {
  const f = HEIGHT_BLEND_NODE_FLOORS[id];
  if (f === undefined) throw new Error(`no height-blend node floor for scenario ${id}`);
  return {
    arms: ['webgl2', 'webgpu'],
    layer: HEIGHT_BLEND_LAYER,
    minMeanAbsChannelDelta: f.mean,
    minDiffPixels: f.px,
    rationale:
      'NODE arms only: the node ground tints slopes, crests and hollows toward pale limestone and loess, so on a frame that is a quarter rock, hiding the layer ' +
      'must move many pixels. Floors are a third of the smallest CI reading. Falsified by tones equal to the base (amplitudes 0): it then moves 0.',
  };
};

/**
 * GH-1226 S7, NODE arms: hiding `height-blend` moves NOTHING on the flat scenario. The stage adds exactly 0 where there is no height and no slope (the field's
 * flat bytes are R 0, G 128; the identity is a bit-equality in G1), so this reads only what the compiler did to the rest of the program. Falsified by the texture
 * edge without its `eRaw` factor (the flat identity breaks).
 */
const HEIGHT_BLEND_NODE_ZERO: LayerCheckSpec = {
  kind: 'zero',
  arms: ['webgl2', 'webgpu'],
  layer: HEIGHT_BLEND_LAYER,
  minMeanAbsChannelDelta: 0,
  minDiffPixels: 0,
  rationale:
    'ZERO check (no floor), NODE arms only: on flat ground (no height, no slope) the blend stage contributes exactly 0, so hiding its layer moves exactly nothing. ' +
    'Falsified by the texture edge without the `eRaw` factor.',
};

/** The checks a scenario carries beyond its declared ones: the bloom zero check (GH-943 P1) and the three height-blend checks (GH-1226 S7), each on its own scenarios. */
function appendedChecks(id: string, spec: BaselineSpec): readonly LayerCheckSpec[] {
  if (!isGated(spec)) return [];
  const out: LayerCheckSpec[] = [];
  if (BLOOM_ZERO_SCENARIOS.includes(id)) out.push(BLOOM_ZERO_CHECK);
  if (HEIGHT_BLEND_ROCK_SCENARIOS.includes(id)) out.push(HEIGHT_BLEND_LEGACY_ZERO, heightBlendNodeFloor(id));
  if (HEIGHT_BLEND_FLAT_SCENARIOS.includes(id)) out.push(HEIGHT_BLEND_NODE_ZERO);
  return out;
}

export const BASELINES: Readonly<Record<string, BaselineSpec>> = Object.fromEntries(
  Object.entries(BASELINES_DECLARED).map(([id, spec]) => {
    const extra = appendedChecks(id, spec);
    return [id, extra.length === 0 ? spec : { ...spec, layerChecks: [...(spec.layerChecks ?? []), ...extra] }];
  })
);

/** The checks of `spec` that run on `arm`: those with no `arms` field (every arm) and those that name it. */
export function checksForArm(spec: BaselineSpec, arm: GpuArm): readonly LayerCheckSpec[] {
  return (spec.layerChecks ?? []).filter((c) => c.arms === undefined || c.arms.includes(arm));
}

/** `gated` defaults to true so a new entry has to opt OUT of the gate rather
 *  than opt in -- the direction that fails loudly when someone forgets. */
export function isGated(spec: BaselineSpec): boolean {
  return spec.gated !== false;
}

export function specFor(scenarioId: string): BaselineSpec {
  const s = BASELINES[scenarioId];
  if (!s) {
    throw new Error(
      `three-baseline-gate: no BASELINES entry for scenario "${scenarioId}" -- add one, calibrated ` +
        'against a real repeated-capture noise measurement of THAT scenario, before gating it.'
    );
  }
  return s;
}

// ============================================================================
// Capture environment
// ============================================================================

/** Reduces a WebGL `UNMASKED_RENDERER_WEBGL` string to a short, stable family
 *  name. The full string carries a driver version that churns without changing
 *  a pixel ("ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified
 *  Version)"), so keying a baseline directory on it verbatim would orphan the
 *  baseline on every Chromium bump. */
export function glFamily(unmaskedRenderer: string): string {
  const s = unmaskedRenderer.toLowerCase();
  if (s.includes('swiftshader')) return 'swiftshader';
  if (s.includes('llvmpipe') || s.includes('softpipe')) return 'llvmpipe';
  if (s.includes('metal')) return 'metal';
  if (s.includes('direct3d') || s.includes('d3d')) return 'd3d';
  if (s.includes('opengl') || s.includes('vulkan')) return 'gl';
  return 'unknown';
}

/** The directory name a baseline is stored under.
 *
 *  Baselines are keyed by capture environment because a shared one is
 *  measurably worse, not because it is tidier. On this machine, the SAME
 *  commit captured through SwiftShader and through ANGLE/Metal differs by 230
 *  px / 0.0320 on `quiet` and 1988 px / 0.1862 on `vehicle` -- 100x and 12x the
 *  run-to-run noise those scenarios carry within one backend, and enough to
 *  swallow the scatter defect's own 0.0493 signal on `quiet` whole. A single
 *  portable baseline would therefore have to run at thresholds wide enough to
 *  miss the one defect this gate exists to catch. `combat` is worse still at
 *  46357 px / 2.9350, though it is report-only for its own reasons.
 *
 *  Cross-OS portability (Linux SwiftShader vs macOS SwiftShader) is NOT
 *  measured -- there is no Linux runner in reach of the session that built
 *  this -- so it is not assumed either: an unrecognised key is a loud,
 *  actionable stop (`EXIT_NO_BASELINE`), never a silent pass. */
export function envKey(platform: string, arch: string, unmaskedRenderer: string, backend: BackendKind = 'legacy-gl'): string {
  // GH-943 P0: a backend term for the node renderers. LEGACY adds nothing, so the committed baseline directories keep their
  // names byte for byte (`baseline.test.ts` pins `linux-x64-swiftshader` and the rest).
  const term = backendTerm(backend);
  return `${platform}-${arch}-${glFamily(unmaskedRenderer)}${term === '' ? '' : `-${term}`}`;
}

// ============================================================================
// Verdict
// ============================================================================

export interface BaselineVerdict {
  ok: boolean;
  gated: boolean;
  /** Every threshold that was crossed, in the words the gate prints. Empty
   *  when `ok`. */
  failures: string[];
}

/** A layer check FAILS when the delta is too SMALL -- the inverse comparison
 *  to `evaluateBaseline`, and the reason both live here rather than being
 *  inlined at the one call site each: the direction of the comparison is the
 *  whole semantic difference between the two halves of this gate, and getting
 *  it backwards would produce a check that passes precisely when the layer is
 *  gone. `baseline.test.ts` pins both directions. */
export function evaluateLayerCheck(summary: DiffSummary, check: LayerCheckSpec): BaselineVerdict {
  const failures: string[] = [];
  if (check.kind === 'zero') {
    // Exact, on BOTH counts: the mean can round to 0.0000 while pixels moved, and pixelmatch's threshold hides sub-step changes.
    if (summary.meanAbsChannelDelta !== 0 || summary.changedPixels !== 0 || summary.diffPixels !== 0) {
      failures.push(
        `hiding "${check.layer}" must move NOTHING (zero check) but moved ${summary.changedPixels} px exactly / ` +
          `${summary.diffPixels} px perceptually / meanAbsChannelDelta ${summary.meanAbsChannelDelta.toFixed(4)}`
      );
    }
    return { ok: failures.length === 0, gated: check.reportOnly === undefined, failures };
  }
  if (summary.meanAbsChannelDelta < check.minMeanAbsChannelDelta) {
    failures.push(
      `hiding "${check.layer}" moved meanAbsChannelDelta ${summary.meanAbsChannelDelta.toFixed(4)} < ` +
        `${check.minMeanAbsChannelDelta} (the primary floor: this layer is contributing nothing, or ` +
        'almost nothing, to the frame)'
    );
  }
  if (summary.diffPixels < check.minDiffPixels) {
    failures.push(`hiding "${check.layer}" changed diffPixels ${summary.diffPixels} < ${check.minDiffPixels}`);
  }
  // GH-2170: a report-only check keeps its failures (the log says what it WOULD read) and votes none of them.
  return { ok: failures.length === 0, gated: check.reportOnly === undefined, failures };
}

/** GH-2170: the failures a layer verdict VOTES: all of a gated one's, none of a report-only one's. The gate's one reader. */
export function votingFailures(v: BaselineVerdict): string[] {
  return v.gated ? v.failures : [];
}

/** GH-2170: the word the gate prints after a layer reading. */
export function layerVerdictWord(v: BaselineVerdict): string {
  if (!v.gated) return `REPORT-ONLY (would ${v.ok ? 'PASS' : 'FAIL'}; votes on nothing)`;
  return v.ok ? 'PASS' : 'FAIL';
}

/** The tone-collapse verdict. Takes the two footprints as counts of pixels
 *  that are not BIT-IDENTICAL (`DiffSummary.changedPixels`), never pixelmatch's
 *  perceptual `diffPixels`: the marks this separates differ from their ground
 *  by around one palette step, which the perceptual count discards -- measured,
 *  8558 exact against 3498 perceptual on the same footprint. */
export function evaluateToneCheck(
  footprintOverTexture: number,
  footprintOverFlat: number,
  check: ToneCollapseSpec,
  layer: string
): BaselineVerdict & { ratio: number } {
  // A layer with no footprint at all is the plain floor's finding, not this
  // one; reporting 0/0 as a ratio of 0 would double-fail it and bury the real
  // message. Say so instead.
  if (footprintOverTexture === 0) {
    return {
      ok: false,
      gated: true,
      ratio: 0,
      failures: [
        `"${layer}" has no footprint over textured ground at all, so its tone-collapse ratio is ` +
          'undefined -- read the floor check above, which is the finding.',
      ],
    };
  }
  const ratio = footprintOverFlat / footprintOverTexture;
  const failures =
    ratio < check.minFootprintRatio
      ? [
          `"${layer}" covers ${footprintOverTexture} px over textured ground but only ` +
            `${footprintOverFlat} px over the flat palette tone (ratio ${ratio.toFixed(4)} < ` +
            `${check.minFootprintRatio}). That means ${(100 - ratio * 100).toFixed(0)}% of this layer ` +
            'is drawing in its own ground\'s colour: the marks exist, and they are not a tone. This ' +
            'is the shape of the stone-grain scatter no-op (671acdb) -- check the tone composites in ' +
            '`scatter.ts` against the shipped theme before assuming it is unrelated.',
        ]
      : [];
  return { ok: failures.length === 0, gated: true, ratio, failures };
}

export function evaluateBaseline(summary: DiffSummary, spec: BaselineSpec): BaselineVerdict {
  const gated = isGated(spec);
  if (!gated) return { ok: true, gated: false, failures: [] };
  const failures: string[] = [];
  if (summary.meanAbsChannelDelta > spec.maxMeanAbsChannelDelta) {
    failures.push(
      `meanAbsChannelDelta ${summary.meanAbsChannelDelta.toFixed(4)} > ${spec.maxMeanAbsChannelDelta} ` +
        '(the primary metric: a palette-step regression moves this and can leave diffPixels at 0)'
    );
  }
  if (summary.diffPixels > spec.maxDiffPixels) {
    failures.push(`diffPixels ${summary.diffPixels} > ${spec.maxDiffPixels}`);
  }
  return { ok: failures.length === 0, gated: true, failures };
}

// ============================================================================
// Manifest -- what a baseline was captured FROM
// ============================================================================

/** Recorded next to the baseline PNGs. Two jobs: it makes a bless reviewable
 *  as TEXT in a pull request (a PNG diff alone tells a reviewer that something
 *  changed, never what the capture was), and it lets the compare run refuse to
 *  trust a baseline whose scenario has since been re-authored. */
export interface BaselineManifest {
  /** Schema marker, so an old manifest fails loudly instead of half-matching. */
  version: 1;
  envKey: string;
  /** Full unmasked renderer string, kept for triage even though the directory
   *  key deliberately drops the driver version. */
  unmaskedRenderer: string;
  platform: string;
  arch: string;
  /** `git rev-parse HEAD` at bless time. */
  commit: string;
  blessedAt: string;
  /** Why this bless happened -- required, and printed on every mismatch. */
  reason: string;
  scenarios: Record<string, BaselineScenarioRecord>;
}

export interface BaselineScenarioRecord {
  /** Absolute sim tick the capture was taken at. */
  tick: number;
  camera: { x: number; y: number; zoom: number };
  rect: { w: number; h: number };
  region: Region | null;
  /** sha256 of the stored PNG, so a corrupted or hand-edited baseline is
   *  caught before it is compared against. */
  sha256: string;
}

/** The capture parameters a stored baseline is only valid for. A scenario
 *  re-authored to a different tick, camera, zoom or region produces a
 *  different picture for entirely legitimate reasons, and comparing the new
 *  capture against the old baseline would report a regression that is not one.
 *  Returns the human-readable mismatches, empty when the baseline still
 *  applies. */
export function capturePreconditionMismatches(
  stored: BaselineScenarioRecord,
  live: { tick: number; camera: { x: number; y: number; zoom: number }; rect: { w: number; h: number } },
  region: Region | null
): string[] {
  const out: string[] = [];
  if (stored.tick !== live.tick) out.push(`tick ${stored.tick} -> ${live.tick}`);
  if (stored.camera.x !== live.camera.x || stored.camera.y !== live.camera.y)
    out.push(
      `camera (${stored.camera.x},${stored.camera.y}) -> (${live.camera.x},${live.camera.y})`
    );
  if (stored.camera.zoom !== live.camera.zoom) out.push(`zoom ${stored.camera.zoom} -> ${live.camera.zoom}`);
  if (stored.rect.w !== live.rect.w || stored.rect.h !== live.rect.h)
    out.push(`canvas ${stored.rect.w}x${stored.rect.h} -> ${live.rect.w}x${live.rect.h}`);
  if (JSON.stringify(stored.region ?? null) !== JSON.stringify(region ?? null))
    out.push(`region ${JSON.stringify(stored.region)} -> ${JSON.stringify(region)}`);
  return out;
}

// ============================================================================
// The repaint control
// ============================================================================

/** The toggle checks photograph the same scene twice and attribute the whole
 *  difference to the layer they switched off. That attribution is only sound
 *  while a repaint with nothing changed produces the same picture, so the gate
 *  measures exactly that first and votes on it.
 *
 *  MEASURED, on the three scenarios that declare layer checks: with the frame
 *  loop frozen and `frame(1, 0)` handing every clock zero elapsed
 *  milliseconds, the control reads a literal 0 px / 0.0000 on `quiet`,
 *  `open-ground` and `relief`, on 5 consecutive full-gate runs each. That is
 *  not luck -- every clock `ThreeRenderer.frame` advances is fed the `dtMs` it
 *  is handed, so zero makes the second paint a re-execution of the first.
 *
 *  So these are ZERO, not a band, and a control that starts drifting is a bug
 *  to find rather than a number to widen -- widening it would silently loosen
 *  every layer floor below at the same time. That is not a slogan: `vehicle`
 *  read 0 px / 0.0001-0.0004 here for eight days behind a per-scenario
 *  stopgap, and finding the cause (see its own entry -- vehicle ambient FX
 *  banked emission credit from the raw frame delta) took it to a literal
 *  0 px / 0.0000 like the rest. Every scenario that runs this control now
 *  meets these constants; `combat`, at four figures, declares no layer checks
 *  and never runs it. */
export const REPAINT_CONTROL_MAX_DIFF_PIXELS = 0;
export const REPAINT_CONTROL_MAX_MEAN_DELTA = 0;

/** Distinct exit codes, so a workflow step can tell "this environment has no
 *  baseline yet" (actionable, and impossible once one exists) apart from "the
 *  picture changed" (a real finding). */
export const EXIT_OK = 0;
export const EXIT_DIFF = 1;
export const EXIT_USAGE = 2;
export const EXIT_NO_BASELINE = 3;
