// The draw-call census gate (GH-1411): what the 300-unit frame SUBMITS, read where CI can read it.
//
// Why a count and not a time. CI renders WebGL through SwiftShader, a CPU rasteriser whose frame time is no frame time
// a player sees (docs/PERFORMANCE.md, F5: 53 ms "measured" on it was retracted). A count is the same on SwiftShader as
// on Metal, because what a frame submits is decided on the CPU, before the rasteriser sees anything. And it is the
// count that matters: the measured bottleneck of the mesh-unit frame is draw-call SUBMISSION, 74-84% of `render()`
// (docs/PERFORMANCE.md, "Unit ceiling"), not vertices and not skinning.
//
// What it reads. `measureThreeMesh` in census mode (`three-units.ts`, `BenchOptions.censusOnly`): the bench world of
// every 300-unit curve in docs/PERFORMANCE.md, `beit_sahwan_outskirts`, seed 20260827, every roster type's real GLB,
// the shipped `high` preset. The empty scene (meshes loaded, nothing spawned, no tick) is the control; the 300
// checkpoint is the reading. The gate figure is the units' own submissions per living unit,
//
//     perUnit = (calls at the 300 checkpoint - calls in the empty scene) / living at the 300 checkpoint,
//
// so a map or decor change moves `emptyCalls`, not `perUnit`, and a roster that lost a different set of units to
// combat (a sim change) moves `living`, not the ratio's meaning.
//
// What it cannot see, said plainly: fill and shader cost (a heavier fragment shader at the same call count is
// invisible here), CPU work inside `frame()` that submits nothing (matrix walks, mixers), and any GPU other than the
// rasteriser's own count. It is a guard on the bottleneck the frame was measured to have, not on frame time.
//
// Two-sided: a per-unit figure that FALLS past the band fails too, because the likeliest cause of a drop is units
// that stopped drawing (a GLB that failed to load draws a proxy box, one mesh where a team drew several), and an
// upper-bound-only gate would call that an improvement. A real saving is re-pinned here with its reason, like the
// golden hash.

import { FAR_CENSUS_ZOOM, type BackendReport, type DrawCensus } from './three-units';

export interface CensusBudget {
  /** The checkpoint the gate reads (the curve's lifetime spawn target). */
  target: number;
  /** Calls per living unit, measured; the band is `perUnit * (1 +- tolerance)`. */
  perUnit: number;
  tolerance: number;
  /** The empty scene's calls may not exceed this: a ceiling only (content may make the map cheaper). */
  maxEmptyCalls: number;
  /** Fewer living units than this at the checkpoint and the world did not fight the way the figure assumes. */
  minLiving: number;
  /** The sun's shadow pass alone, per living unit, and its own band (GH-1411 follow-up). */
  shadowPerUnit: number;
  shadowTolerance: number;
  /** The empty scene's shadow calls may not exceed this (a ceiling only, as `maxEmptyCalls`). */
  maxEmptyShadowCalls: number;
  /** GH-2067: the sun's shadow pass per living unit with the camera pulled back to `FAR_CENSUS_ZOOM`, where foot figures
   *  leave it, over the same empty scene as `shadowPerUnit`. Its own band: the play-zoom figure above cannot see that switch. */
  farShadowPerUnit: number;
  farShadowTolerance: number;
}

/**
 * Measured 2026-11-19, `high`, census mode (docs/PERFORMANCE.md, "The 300-unit figure, reconciled"): the same counts on
 * SwiftShader (the CI rasteriser, two runs) and on ANGLE/Metal (M3 Pro, four pages), so one budget serves both.
 *
 * The band is +-5%, not wider, because the count has no run-to-run noise to absorb (`censusRepeatsAgree`): what moves
 * it is a change. A sim or roster change that shifts which units survive to the checkpoint moves it a little; a
 * change that adds or drops a pass or a mesh per unit moves it by 8% or more (one call a unit is 8.1%). Re-pin with
 * the reason, like the golden hash; never widen to clear a red run.
 */
export const CENSUS_BUDGET: CensusBudget = {
  target: 300,
  // GH-3293: (1044 - 131) / 273 = 3.344: 1044 calls, 273 living at tick 135, over an empty scene of 131 (ci run 52923496897, two pages
  // agreeing to the call). The world moved, not the drawing: no render file, mesh or texture differs from dev's, and the bench battle played
  // headless reads 273 living here against 268 on dev, 5 more casualties (`wounded_*`) still alive at tick 135, a charge squad and a mortar
  // crew more and two motorcycles fewer. A dead figure draws and casts at play zoom as a living one does, so more of the same bodies alive
  // raise the divisor and leave the calls (1048 before, 238 of them shadow; 1044 and 237 now). Before it:
  // GH-2066 with GH-2099: (1048 - 131) / 267 = 3.434: 1048 calls at the 300 checkpoint, 267 living at tick 135, over an empty
  // scene of 131 (ci run 49153139901, two pages agreeing to the call). A team's skinned role meshes now draw merged, one mesh a
  // draw state (`role-merge.ts`; a textured team's DoubleSide bake parts and FrontSide ramp parts are two), on top of the
  // vehicles' instanced parts: the merge alone took 3,428 to 2,275 on a dev without instancing, instancing alone 3,428 to 2,164,
  // together 1,048. Before that, as dev had it:
  // (2164 - 131) / 267 = 7.614: 2164 calls at the 300 checkpoint, 267 living at tick 135, over an empty scene of 131. Was 12.348
  // (3428 calls, GH-1411); the rigid parts of the living vehicles draw instanced since GH-2099 (`units/vehicle-instances.ts`), which
  // took 1,187 calls out (3391 -> 2204, 7.764 a unit), and the moving hulls' running gear since the GH-2099 follow-up, 40 more
  // (2204 -> 2164): a type's vehicles share one draw a part, a moving one included. Read on SwiftShader, two pages, to the call:
  // a count, not a time.
  // STILL A PARKED-FORCE figure: the census frame is tick 135, when only 7 of 147 vehicles have moved, so the moving-gear slice moves
  // it by 1.8% here. With every hull moving the saving is far larger (about 1,000 of the calls that remained as clones, Old Mac's
  // Metal read: -24 to -26% of the moving frame before this slice); a census that moved the force would read that, this one does not.
  perUnit: 913 / 273,
  tolerance: 0.05,
  // 131 measured; the ceiling leaves room for a prop or two on the bench map, not for a new full-screen pass.
  maxEmptyCalls: 145,
  minLiving: 200,
  // GH-3293: (237 - 31) / 273 = 0.755, the same reading and the same reason as `perUnit` above. Before it:
  // GH-2066 with GH-2099: (238 - 31) / 267 = 0.775: 238 of the 1048 calls are the sun's depth pass, 31 of them in the empty scene
  // (ci run 49153139901). The two survivors named below are now 10.6% (-22) and 14.5% (-30) of it, so the 2% band holds them
  // with far more room. Before the merge, as dev had it:
  // (610 - 31) / 267 = 2.169: 610 of the 2164 calls are the sun's depth pass, 31 of them in the empty scene (was 1031 and 3.745 before the
  // vehicle parts instanced, GH-2099; 624 and 2.221 before the moving hulls' gear did). Read on SwiftShader, two pages, to the call. +-2%, tighter than the total's 5%, because this
  // figure is the one a shadow-only change moves without moving the total much: the two survivors of the first falsification
  // (infantry ramp meshes not casting, -22 calls; vehicle ramp meshes, -30) are 3.7% and 5.1% of it now. The colour and AO passes are
  // the remainder (5.543 a unit) and are held through the total.
  shadowPerUnit: 206 / 273,
  shadowTolerance: 0.02,
  // 31 measured, as `maxEmptyCalls` leaves room for a prop or two.
  maxEmptyShadowCalls: 35,
  // GH-2067: foot figures, living and dead, leave the sun's depth pass below zoom 0.6, so the play-zoom figure above
  // never moves. This is the same checkpoint read at zoom 0.5 (`FAR_CENSUS_ZOOM`): (112 - 31) / 267 = 0.303, 112 of the
  // 1048 calls at the 300 checkpoint being the sun's depth pass, against 238 at zoom 1. Read on SwiftShader, two pages, to
  // the call (ci run 49244027057, the PR merged with dev after GH-2066). History, newest first: 122 (0.341, run 49232717280)
  // while a body killed at play zoom kept casting zoomed out, the tech-artist's defect, 10 calls; 142 (0.416, run
  // 49146966285) before a team's skinned role meshes drew merged (GH-2066), 20 calls; 551 (1.948) before dev's vehicle
  // parts drew instanced (GH-2099). Tolerance stays 2%, no wider than the
  // play-zoom band (`draw-census.test.ts` pins that): CI read 112 on both pages, to the call; the corpses back in the pass
  // read 122, +12%, and the foot figures back read 238, +155%.
  // GH-3293: (114 - 31) / 273 = 0.304, read with the two figures above.
  farShadowPerUnit: 83 / 273,
  farShadowTolerance: 0.02,
};

export interface CensusReading {
  emptyCalls: number;
  calls: number;
  triangles: number;
  living: number;
  tickCount: number;
  perUnit: number;
  /** Of `calls`, those inside `shadowMap.render`; the empty scene's likewise. */
  shadowCalls: number;
  emptyShadowCalls: number;
  shadowPerUnit: number;
  /** GH-2067: the shadow pass per living unit at `FAR_CENSUS_ZOOM`; NaN where the report carries no far census. */
  farShadowPerUnit: number;
}

export type CensusVerdict =
  | { kind: 'pass'; reading: CensusReading; lines: string[] }
  | { kind: 'over-budget'; reading: CensusReading; lines: string[] }
  /** The instrument failed: an unstable count, a missing checkpoint, a world that did not fight. Exit 2, never 0. */
  | { kind: 'instrument'; lines: string[] };

/** The count may move between the census frames by at most this fraction. It does move, deterministically: measured
 *  2026-11-19, `low` at the 150 checkpoint read 1280 / 1280 / 1281 on SwiftShader and on Metal alike, every repeat (an FX
 *  instance retiring at a frame boundary on the frame clock). Triangles move more (a few hundred in 15.6 M) and are
 *  reported, never held. What the gate holds instead is the count's REPRODUCIBILITY: `censusRepeatsAgree`. */
export const MAX_FRAME_SPREAD = 0.01;

function spread(c: DrawCensus): number {
  if (c.calls.length === 0) return Number.POSITIVE_INFINITY;
  const lo = Math.min(...c.calls);
  const hi = Math.max(...c.calls);
  return lo > 0 ? (hi - lo) / lo : Number.POSITIVE_INFINITY;
}

/**
 * Two pages of the same census (same frames, same dt, same ticks) must read the SAME first-frame count, to the call:
 * a presentation that depends on wall time, load or anything outside the sim clock and the frame dt shows here, and a
 * gate on a count that is not reproducible is a gate on noise. Null when they agree; otherwise the lines to print.
 */
/** GH-2004: the per-object difference between two draw lists, `+n key` / `-n key` (b against a), sorted by key; empty when
 *  they agree. */
export function drawListDiff(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): string[] {
  const out: string[] = [];
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    const d = (b[key] ?? 0) - (a[key] ?? 0);
    if (d !== 0) out.push(`${d > 0 ? '+' : '-'}${Math.abs(d)} ${key}`);
  }
  return out;
}

/** GH-2004: when the count moves between the census frames of ONE page (PR 1992 read 3391, 3391, 3393), the objects that
 *  moved it: each frame whose count differs from frame 1's, diffed against frame 1, for the empty scene and the target.
 *  A report, never a verdict (`MAX_FRAME_SPREAD` is the gate on the movement); empty when no frame moved. */
export function censusFrameDiffs(report: BackendReport, target: number): string[] {
  const lines: string[] = [];
  const cp = report.checkpoints.find((c) => c.target === target);
  for (const [what, census] of [
    ['empty scene', report.emptyCensus],
    [`target ${target}`, cp?.census],
  ] as const) {
    if (census === undefined) continue;
    for (let k = 1; k < census.calls.length; k++) {
      if (census.calls[k] === census.calls[0]) continue;
      const a = census.drawLists?.[0];
      const b = census.drawLists?.[k];
      if (a === undefined || b === undefined) {
        lines.push(`${what}: frame ${k + 1} read ${census.calls[k]} against frame 1's ${census.calls[0]}, with no draw list to compare`);
        continue;
      }
      const diff = drawListDiff(a, b);
      lines.push(`${what}: frame ${k + 1} read ${census.calls[k]} against frame 1's ${census.calls[0]} (by object):`);
      for (const d of diff.slice(0, 40)) lines.push(`  ${d}`);
      if (diff.length > 40) lines.push(`  ... and ${diff.length - 40} more`);
    }
  }
  return lines;
}

/** GH-2004: the stricter reading of reproducibility. Every page's frame-0 draw list (instance counts included, so a pool that
 *  holds 1298 particles on one page and 1311 on another differs) against page 1's, for the empty scene and the target. The
 *  call count can agree while these differ: that is FX state that varies by page and has not yet crossed a draw. A report,
 *  never a verdict. One line when they all agree; otherwise the first disagreeing page's diff. */
export function censusDrawListsAgree(reports: readonly BackendReport[], target: number): string[] {
  if (reports.length < 2) return [];
  const lists = (r: BackendReport): readonly [string, Record<string, number> | undefined][] => [
    ['empty scene', r.emptyCensus.drawList],
    [`target ${target}`, r.checkpoints.find((c) => c.target === target)?.census.drawList],
  ];
  for (let i = 1; i < reports.length; i++) {
    const base = lists(reports[0]);
    const page = lists(reports[i]);
    for (let k = 0; k < base.length; k++) {
      const [what, a] = base[k];
      const b = page[k][1];
      if (a === undefined || b === undefined) return [`frame-0 draw lists: page ${i + 1} or page 1 has no list for the ${what}`];
      const diff = drawListDiff(a, b);
      if (diff.length === 0) continue;
      return [
        `frame-0 draw lists differ: page ${i + 1} against page 1, ${what} (${diff.length} line(s)):`,
        ...diff.slice(0, 12).map((d) => `  ${d}`),
        ...(diff.length > 12 ? [`  ... and ${diff.length - 12} more`] : []),
      ];
    }
  }
  return [`frame-0 draw lists identical across ${reports.length} pages (empty scene and target ${target}, instance counts included)`];
}

export function censusRepeatsAgree(reports: readonly BackendReport[], target: number): string[] | null {
  if (reports.length < 2) return null;
  const key = (r: BackendReport): string => {
    const cp = r.checkpoints.find((c) => c.target === target);
    return (
      `empty ${r.emptyCensus.calls[0]} (shadow ${r.emptyCensus.shadowCalls[0]}${r.emptyFarCensus === undefined ? '' : `, far ${r.emptyFarCensus.shadowCalls[0]}`}), target ${target} ` +
      `${cp === undefined ? 'missing' : `${cp.census.calls[0]} (shadow ${cp.census.shadowCalls[0]}, far ${cp.farCensus?.shadowCalls[0] ?? 'none'}) at ${cp.livingAtMeasure} living`}`
    );
  };
  const keys = reports.map(key);
  if (keys.every((k) => k === keys[0])) return null;
  const lines = ['the census did not reproduce across pages of the same run (a defect to find, not a band to widen):', ...keys.map((k, i) => `  page ${i + 1}: ${k}`)];
  // GH-2004: name the objects. Frame 0's draw list of each disagreeing page against page 1's, empty scene and target.
  const listAt = (r: BackendReport): Record<string, number> | undefined => r.checkpoints.find((c) => c.target === target)?.census.drawList;
  for (let i = 1; i < reports.length; i++) {
    if (keys[i] === keys[0]) continue;
    for (const [what, a, b] of [
      ['empty scene', reports[0].emptyCensus.drawList, reports[i].emptyCensus.drawList],
      [`target ${target}`, listAt(reports[0]), listAt(reports[i])],
    ] as const) {
      if (a === undefined || b === undefined) {
        lines.push(`  page ${i + 1} against page 1, ${what}: no draw list to compare`);
        continue;
      }
      const diff = drawListDiff(a, b);
      if (diff.length === 0) continue;
      lines.push(`  page ${i + 1} against page 1, ${what} (frame 0, by object):`);
      for (const d of diff.slice(0, 40)) lines.push(`    ${d}`);
      if (diff.length > 40) lines.push(`    ... and ${diff.length - 40} more`);
    }
  }
  return lines;
}

/** Pure: the verdict on one census-mode report. `pageErrors` are the page's `pageerror` and `console.error` lines. */
export function censusVerdict(report: BackendReport, budget: CensusBudget, pageErrors: readonly string[]): CensusVerdict {
  const lines: string[] = [];
  if (!Number.isFinite(budget.farShadowPerUnit)) {
    return { kind: 'instrument', lines: ['the far-zoom shadow budget is not pinned (a NaN in CENSUS_BUDGET)'] };
  }
  if (!Number.isFinite(budget.perUnit) || !Number.isFinite(budget.maxEmptyCalls) || !Number.isFinite(budget.shadowPerUnit) || !Number.isFinite(budget.maxEmptyShadowCalls)) {
    return { kind: 'instrument', lines: ['the census budget is not pinned (a NaN in CENSUS_BUDGET)'] };
  }
  if (pageErrors.length > 0) {
    return {
      kind: 'instrument',
      lines: [
        `${pageErrors.length} page error(s); a unit whose GLB failed to load draws a proxy box and its count is not the shipped one:`,
        ...pageErrors.slice(0, 10).map((e) => `  ${e}`),
      ],
    };
  }
  const cp = report.checkpoints.find((c) => c.target === budget.target);
  if (cp === undefined) return { kind: 'instrument', lines: [`no checkpoint at target ${budget.target}`] };
  if (spread(report.emptyCensus) > MAX_FRAME_SPREAD || spread(cp.census) > MAX_FRAME_SPREAD) {
    return {
      kind: 'instrument',
      lines: [
        `the census moved more than ${(MAX_FRAME_SPREAD * 100).toFixed(0)}% between frames with no tick between them:`,
        `  empty calls ${report.emptyCensus.calls.join(', ')}; target ${budget.target} calls ${cp.census.calls.join(', ')}`,
      ],
    };
  }
  if (cp.livingAtMeasure < budget.minLiving) {
    return { kind: 'instrument', lines: [`only ${cp.livingAtMeasure} living at target ${budget.target} (floor ${budget.minLiving})`] };
  }
  const emptyCalls = report.emptyCensus.calls[0];
  const calls = cp.census.calls[0];
  const perUnit = (calls - emptyCalls) / cp.livingAtMeasure;
  const shadowCalls = cp.census.shadowCalls[0];
  const emptyShadowCalls = report.emptyCensus.shadowCalls[0];
  const shadowPerUnit = (shadowCalls - emptyShadowCalls) / cp.livingAtMeasure;
  const far = cp.farCensus;
  if (far === undefined) {
    return { kind: 'instrument', lines: [`no far-zoom census at target ${budget.target} (GH-2067): the reading that sees figures leave the shadow pass`] };
  }
  if (spread(far) > MAX_FRAME_SPREAD) {
    return { kind: 'instrument', lines: [`the far-zoom census moved more than ${(MAX_FRAME_SPREAD * 100).toFixed(0)}% between frames: ${far.calls.join(', ')}`] };
  }
  const farShadowPerUnit = (far.shadowCalls[0] - emptyShadowCalls) / cp.livingAtMeasure;
  const reading: CensusReading = {
    emptyCalls,
    calls,
    triangles: cp.census.triangles[0],
    living: cp.livingAtMeasure,
    tickCount: cp.tickCount,
    perUnit,
    shadowCalls,
    emptyShadowCalls,
    shadowPerUnit,
    farShadowPerUnit,
  };
  const lo = budget.perUnit * (1 - budget.tolerance);
  const hi = budget.perUnit * (1 + budget.tolerance);
  lines.push(
    `target ${budget.target}: ${reading.living} living at tick ${reading.tickCount}; calls ${calls} (empty scene ${emptyCalls}); ` +
      `triangles ${reading.triangles}`,
    `per living unit: ${perUnit.toFixed(3)} calls (band ${lo.toFixed(3)}-${hi.toFixed(3)}, pinned ${budget.perUnit.toFixed(3)} +-${(budget.tolerance * 100).toFixed(0)}%)`,
    `empty scene: ${emptyCalls} calls (ceiling ${budget.maxEmptyCalls})`
  );
  let over = false;
  if (perUnit > hi) {
    over = true;
    lines.push(`OVER: ${perUnit.toFixed(3)} calls per unit is above ${hi.toFixed(3)}: the units submit more than they did`);
  } else if (perUnit < lo) {
    over = true;
    lines.push(
      `UNDER: ${perUnit.toFixed(3)} calls per unit is below ${lo.toFixed(3)}: units that stopped drawing read as a saving; ` +
        'if it is a real one, re-pin CENSUS_BUDGET with the reason'
    );
  }
  const slo = budget.shadowPerUnit * (1 - budget.shadowTolerance);
  const shi = budget.shadowPerUnit * (1 + budget.shadowTolerance);
  lines.push(
    `shadow pass: ${shadowCalls} calls (empty scene ${emptyShadowCalls}); per living unit ${shadowPerUnit.toFixed(3)} ` +
      `(band ${slo.toFixed(3)}-${shi.toFixed(3)}, pinned ${budget.shadowPerUnit.toFixed(3)} +-${(budget.shadowTolerance * 100).toFixed(0)}%); ` +
      `colour and AO passes ${(perUnit - shadowPerUnit).toFixed(3)} per unit`
  );
  if (shadowPerUnit > shi) {
    over = true;
    lines.push(`OVER: the shadow pass submits ${shadowPerUnit.toFixed(3)} calls per unit, above ${shi.toFixed(3)}: a second caster, or a mesh that began to cast`);
  } else if (shadowPerUnit < slo) {
    over = true;
    lines.push(
      `UNDER: the shadow pass submits ${shadowPerUnit.toFixed(3)} calls per unit, below ${slo.toFixed(3)}: a unit mesh stopped casting ` +
        '(calls moved between passes keep the total in its band and show here); if it is a real saving, re-pin with the reason'
    );
  }
  const flo = budget.farShadowPerUnit * (1 - budget.farShadowTolerance);
  const fhi = budget.farShadowPerUnit * (1 + budget.farShadowTolerance);
  lines.push(
    `shadow pass zoomed out (zoom ${FAR_CENSUS_ZOOM}): ${far.shadowCalls[0]} calls; per living unit ${farShadowPerUnit.toFixed(3)} ` +
      `(band ${flo.toFixed(3)}-${fhi.toFixed(3)}, pinned ${budget.farShadowPerUnit.toFixed(3)} +-${(budget.farShadowTolerance * 100).toFixed(0)}%), ` +
      `against ${shadowPerUnit.toFixed(3)} at play zoom`
  );
  if (farShadowPerUnit > fhi) {
    over = true;
    lines.push(`OVER: zoomed out the shadow pass submits ${farShadowPerUnit.toFixed(3)} calls per unit, above ${fhi.toFixed(3)}: foot figures are back in the pass (GH-2067)`);
  } else if (farShadowPerUnit < flo) {
    over = true;
    lines.push(`UNDER: zoomed out the shadow pass submits ${farShadowPerUnit.toFixed(3)} calls per unit, below ${flo.toFixed(3)}: more than the foot figures left it; if it is a real saving, re-pin with the reason`);
  }
  if (emptyShadowCalls > budget.maxEmptyShadowCalls) {
    over = true;
    lines.push(`OVER: the empty scene's shadow pass submits ${emptyShadowCalls} calls, above its ceiling ${budget.maxEmptyShadowCalls}`);
  }
  if (emptyCalls > budget.maxEmptyCalls) {
    over = true;
    lines.push(`OVER: the empty scene submits ${emptyCalls} calls, above its ceiling ${budget.maxEmptyCalls}`);
  }
  return over ? { kind: 'over-budget', reading, lines } : { kind: 'pass', reading, lines };
}

/** GH-3330: the zoomed-out shadow pass per living unit, worked out over each empty scene. */
export interface FarShadowBothWays {
  living: number;
  /** The sun's depth-pass calls at the checkpoint, at `FAR_CENSUS_ZOOM`. */
  farShadowCalls: number;
  emptyShadowAtPlayZoom: number;
  emptyShadowAtFarZoom: number;
  /** What `censusVerdict` pins: the empty scene is read at play zoom, so scenery only the pulled-back camera sees counts as units. */
  perUnitOverPlayZoomEmpty: number;
  /** Like for like: both readings are taken at `FAR_CENSUS_ZOOM`, so the scenery cancels. What is left is the units, and what the
   *  battle did to the map: debris, and the meshes of buildings it broke (12 of 96 calls in the reading of 31 Dec 2026). */
  perUnitOverFarZoomEmpty: number;
}

/**
 * GH-3330, REPORT-ONLY: the far shadow figure both ways. On the 48x48 bench map the play-zoom empty scene is the pinned
 * control and stays it; on a bigger map more scenery enters the frustum as the camera pulls back, and that control reads the
 * extra as units. Null when the report has no zoomed-out empty scene (every page but a `--map64` census).
 */
export function farShadowBothWays(report: BackendReport, target: number): FarShadowBothWays | null {
  const cp = report.checkpoints.find((c) => c.target === target);
  if (report.emptyFarCensus === undefined || cp?.farCensus === undefined || cp.livingAtMeasure <= 0) return null;
  const living = cp.livingAtMeasure;
  const farShadowCalls = cp.farCensus.shadowCalls[0];
  const emptyShadowAtPlayZoom = report.emptyCensus.shadowCalls[0];
  const emptyShadowAtFarZoom = report.emptyFarCensus.shadowCalls[0];
  return {
    living,
    farShadowCalls,
    emptyShadowAtPlayZoom,
    emptyShadowAtFarZoom,
    perUnitOverPlayZoomEmpty: (farShadowCalls - emptyShadowAtPlayZoom) / living,
    perUnitOverFarZoomEmpty: (farShadowCalls - emptyShadowAtFarZoom) / living,
  };
}

/** GH-3330: `farShadowBothWays` as the lines a `--map64` census prints. A reading that is missing or moved between its frames
 *  is said, never printed as a figure. */
export function farShadowLines(report: BackendReport, target: number): string[] {
  const f = farShadowBothWays(report, target);
  if (f === null || report.emptyFarCensus === undefined) return [`zoomed out (zoom ${FAR_CENSUS_ZOOM}): no zoomed-out empty scene to compare with`];
  if (spread(report.emptyFarCensus) > MAX_FRAME_SPREAD) {
    return [`zoomed out (zoom ${FAR_CENSUS_ZOOM}): the empty scene moved between frames with no tick between them: ${report.emptyFarCensus.calls.join(', ')}`];
  }
  return [
    `shadow pass zoomed out (zoom ${FAR_CENSUS_ZOOM}), per living unit, both ways: ${f.farShadowCalls} calls at ${f.living} living`,
    `  over the PLAY-ZOOM empty scene (${f.emptyShadowAtPlayZoom} calls): ${f.perUnitOverPlayZoomEmpty.toFixed(3)}, the pinned gate's method; it counts scenery only the zoomed-out camera sees as units`,
    `  over the ZOOMED-OUT empty scene (${f.emptyShadowAtFarZoom} calls): ${f.perUnitOverFarZoomEmpty.toFixed(3)}, the scenery taken out (units, debris and broken buildings are left)`,
    `  the difference is the scenery alone: ${f.emptyShadowAtFarZoom - f.emptyShadowAtPlayZoom} calls`,
  ];
}
