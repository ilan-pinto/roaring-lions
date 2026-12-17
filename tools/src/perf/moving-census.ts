// The REPORT-ONLY moving-force draw-call reading (GH-2295). NOT GATED.
//
// The gate (`draw-census.ts`, `CENSUS_BUDGET`) reads a PARKED force: at its census frame, tick 135, only a handful of hulls
// have moved, so the moving hulls' instanced running gear (`syncVehicleParts`, `units/vehicle-instances.ts`, GH-2099 follow-up) is
// barely in the count. This reading orders every living GROUND hull to move (air excluded) and draws the census of the force on the move
// (`three-units.ts`, `measureMovingCensus`), in a page of its own after the parked pages, and prints it beside the parked
// lines. It carries no band, ceiling or floor: any band on it is the steward's and the lead's numbers decision, taken from
// readings, not from this file. The reading never changes the exit code (`exitWithMoving`).
//
// GH-2651, the one thing on this page that does vote: the GEAR WITNESS (`gearWitness`, `exitWithGear`). It is structural, not a
// band: the gear instances the renderer drew must equal the visible running-gear parts of the drawn hulls it has marked moved (a
// hull keeps its gear instance once it has moved, stopped or not), less two named, counted classes that never draw one (a hull
// whose gear stays on its own clone, a hull fog or a tunnel hides). A moving page that is unavailable votes nothing, as before.

import type { BackendReport, MovingCensusReport, MovingGearCounts } from './three-units';
import type { CensusReading } from './draw-census';

export const MOVING_LABEL = 'REPORT-ONLY, NOT GATED';

export interface MovingReading {
  hullsOrdered: number;
  hullsMoving: number;
  hullsDisplaced: number;
  hullsLiving: number;
  living: number;
  tickCount: number;
  emptyCalls: number;
  calls: number;
  triangles: number;
  perUnit: number;
  shadowCalls: number;
  emptyShadowCalls: number;
  shadowPerUnit: number;
  /** GH-2651: absent on a page from before the gear counts. */
  gear?: MovingGearCounts;
}

export type MovingOutcome = { kind: 'reading'; reading: MovingReading } | { kind: 'unavailable'; why: string };

/** Pure: the reading of one moving page's report, or why there is none. Never throws; an absent or empty reading is `unavailable`. */
export function movingReading(report: BackendReport | undefined): MovingOutcome {
  const m: MovingCensusReport | undefined = report?.movingCensus;
  if (report === undefined || m === undefined) return { kind: 'unavailable', why: 'the moving page carried no moving census' };
  if (m.census.calls.length === 0 || report.emptyCensus.calls.length === 0) return { kind: 'unavailable', why: 'the moving census drew no frame' };
  if (!(m.livingAtMeasure > 0)) return { kind: 'unavailable', why: 'no unit was living at the moving census' };
  const calls = m.census.calls[0];
  const shadowCalls = m.census.shadowCalls[0];
  const emptyCalls = report.emptyCensus.calls[0];
  const emptyShadowCalls = report.emptyCensus.shadowCalls[0];
  return {
    kind: 'reading',
    reading: {
      hullsOrdered: m.hullsOrdered,
      hullsMoving: m.hullsMoving,
      hullsDisplaced: m.hullsDisplaced,
      hullsLiving: m.hullsLiving,
      living: m.livingAtMeasure,
      tickCount: m.tickCount,
      emptyCalls,
      calls,
      triangles: m.census.triangles[0],
      perUnit: (calls - emptyCalls) / m.livingAtMeasure,
      shadowCalls,
      emptyShadowCalls,
      shadowPerUnit: (shadowCalls - emptyShadowCalls) / m.livingAtMeasure,
      ...(m.gear === undefined ? {} : { gear: m.gear }),
    },
  };
}

/** Pure: the lines printed beside the parked verdict. `parked` is a parked page's reading (`censusVerdict`'s), for the
 *  side-by-side; absent when that page had none. Every line says what it is, and that it is not gated. */
export function movingLines(outcome: MovingOutcome, parked: CensusReading | undefined): string[] {
  if (outcome.kind === 'unavailable') return [`moving force (${MOVING_LABEL}): unavailable, ${outcome.why}; the gate's verdict and exit code are unchanged`];
  const r = outcome.reading;
  const lines = [
    `moving force (${MOVING_LABEL}): ${r.hullsMoving} of ${r.hullsLiving} living hulls moving at the census frame (${r.hullsOrdered} ordered to move; ${r.hullsDisplaced} displaced by the last tick, the sim's own count); ` +
      `${r.living} living at tick ${r.tickCount}`,
    `  calls ${r.calls} (empty scene ${r.emptyCalls}); per living unit ${r.perUnit.toFixed(3)}; triangles ${r.triangles}`,
    `  shadow pass ${r.shadowCalls} calls (empty scene ${r.emptyShadowCalls}); per living unit ${r.shadowPerUnit.toFixed(3)}; ` +
      `colour and AO passes ${(r.perUnit - r.shadowPerUnit).toFixed(3)} per unit`,
  ];
  if (parked !== undefined) {
    lines.push(
      `  parked, for comparison: ${parked.calls} calls at ${parked.living} living (tick ${parked.tickCount}), per unit ${parked.perUnit.toFixed(3)}, ` +
        `shadow ${parked.shadowPerUnit.toFixed(3)}; difference from parked: ${(r.perUnit - parked.perUnit).toFixed(3)} calls a unit, ` +
        `${(r.shadowPerUnit - parked.shadowPerUnit).toFixed(3)} shadow (a later tick and a smaller force, NOT the cost of movement)`
    );
  }
  return lines;
}

/** How long the moving page may take before it is abandoned (ms). It reads in about 45 s under load; a page that stalls must not
 *  hold the CI step to its job timeout after the parked verdict is already known. */
export const MOVING_PAGE_TIMEOUT_MS = 300_000;

/** `work`, or a rejection naming `what` once `ms` have passed, whichever comes first. The timer is always cleared. */
export async function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took over ${Math.round(ms / 1000)} s and was abandoned`)), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The rule, as a function the gate runs and a test holds: the moving reading never moves the exit code, whatever it read, and
 *  whether or not the page that took it failed. */
export function exitWithMoving(exit: number, moving: MovingOutcome): number {
  void moving; // read by nothing, on purpose
  return exit;
}

export type GearVerdict = { kind: 'pass' | 'fail'; line: string } | { kind: 'unavailable'; line: string };

/** Pure, GH-2651: the gear witness on one moving page. PASS when the renderer's gear instances equal the visible running-gear parts
 *  of the drawn hulls it has marked moved (on-clone and undrawn hulls counted apart, never in the sum), and at least one hull on
 *  the move carries a gear part; FAIL otherwise. Unavailable, and so no vote, when the page has no reading, the reading no gear
 *  counts, or the renderer drew with vehicle instancing off (then no part is an instance). No band: every number is a count. */
export function gearWitness(outcome: MovingOutcome): GearVerdict {
  const head = 'gear witness (GH-2651, structural, no band)';
  if (outcome.kind === 'unavailable') return { kind: 'unavailable', line: `${head}: unavailable, ${outcome.why}; it votes nothing` };
  const g = outcome.reading.gear;
  if (g === undefined) return { kind: 'unavailable', line: `${head}: unavailable, the moving page carried no gear counts; it votes nothing` };
  if (!g.instancing) return { kind: 'unavailable', line: `${head}: unavailable, vehicle instancing was off, so no gear part is an instance; it votes nothing` };
  const counts =
    `${g.instances} gear instances drawn; ${g.partsMoved} gear parts on ${g.hullsMoved} drawn moved hulls ` +
    `(${g.partsMoving} on the ${g.hullsMoving} of them moving at the frame); apart: ${g.hullsOnClone} with gear on the clone, ${g.hullsUndrawn} not drawn`;
  if (g.partsMoving === 0) return { kind: 'fail', line: `${head}: FAIL, no hull on the move carries a running-gear part, so nothing is witnessed: ${counts}` };
  if (g.instances !== g.partsMoved) {
    return { kind: 'fail', line: `${head}: FAIL, the gear instances drawn are not the moved hulls' gear parts (${g.instances} != ${g.partsMoved}): ${counts}` };
  }
  return { kind: 'pass', line: `${head}: PASS, ${counts}` };
}

/** The gear witness's vote, as the gate runs it and a test holds: a FAIL raises the exit code to at least 1; a PASS or an
 *  unavailable witness leaves it as it was. */
export function exitWithGear(exit: number, verdict: GearVerdict): number {
  return verdict.kind === 'fail' ? Math.max(exit, 1) : exit;
}
