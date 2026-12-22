// GH-10 S4 (the repair design, §3): what the unit cards say about an ordered repair, on the card and never in the world (the lead's standing
// rule: no status marks in the world). Pure data in, catalogue keys and arguments out; `hud.ts` prints them. Every number is the sim's:
// `repairJobOf` gives the step, its clock, where it completes and the rate it counts at, and `repairTicksLeft` (combat-state.ts) divides.
// Nothing here decides when the clock counts; a wait is read off the clock not moving (rate 0, or no job) and off the sim's own hit read.
import { repairResetByFire, repairTicksLeft } from './combat-state';

/** COPIED from `packages/sim/src/tuning.ts` (`REPAIR_STEP_*`, `repairJobOf`'s `step`), never imported: `@lions/sim` does not export them and
 *  this slice does not touch the sim. `repair-card.test.ts` reads the sim's source and pins every value, so the two cannot drift. */
export const REPAIR_STEP_STUCK = 1;
export const REPAIR_STEP_GEAR = 2;
export const REPAIR_STEP_GUN = 3;
export const REPAIR_STEP_HP = 4;

/** `Sim.repairJobOf`'s answer: null while no repairer is in place on the hull. */
export interface RepairJob {
  readonly step: number;
  readonly ticks: number;
  readonly need: number;
  readonly rate: number;
  readonly by: number;
}

export interface RepairerCardInput {
  /** This repairer's id: the job's clock is its own only when it is the one working the hull (`job.by`). */
  readonly self: number;
  /** This repairer is moving (`state.moving`): a stand-by walking up, or following a hull that moved. */
  readonly selfMoving: boolean;
  /** The hull this repairer is ordered onto (`Sim.repairTargetOf`), -1 for none. */
  readonly target: number;
  /** The hull's display name (any string when `target` is -1). */
  readonly hullName: string;
  /** `Sim.repairJobOf(target)`, or null. */
  readonly job: RepairJob | null;
  /** The hull is moving (`state.moving` non-zero) and not stuck: a stuck hull with a move order counts as still. This mirrors the read
   *  `repairJobOf`'s rate and the sim's hp gate make; the sim has no public read of it while no repairer is in place. */
  readonly hullMoving: boolean;
  /** `Sim.repairCrewTicksSinceHit` of the hull (the latest hit on any repairer in reach of it: this worker, or a stand-by beside it), and
   *  `Sim.ticksSinceDamaged` of the hull. */
  readonly sinceHitCrew: number;
  readonly sinceHitHull: number;
}

export type RepairerCardLine =
  | { readonly key: 'hud.repair.by'; readonly params: { readonly name: string; readonly left: number }; readonly tone: 'info' }
  | { readonly key: 'hud.repair.byHp'; readonly params: { readonly name: string }; readonly tone: 'info' }
  | { readonly key: 'hud.repair.going' | 'hud.repair.standBy'; readonly params: { readonly name: string }; readonly tone: 'dim' }
  | { readonly key: 'hud.repair.waitMoving' | 'hud.repair.waitFire'; readonly params: Record<string, never>; readonly tone: 'warn' };

/** The repairer's own line: what it is repairing and the step's time left, why it waits, or that it is on its way or standing by. Null
 *  with no job. `left` is in ticks; the card turns it into a clock. Only the repairer working the hull (`job.by`) shows the clock: two
 *  ordered onto one hull share one clock, and the other stands by (the design's §2.3; rates never add). */
export function repairerCardLine(c: RepairerCardInput): RepairerCardLine | null {
  if (c.target < 0) return null;
  if (c.hullMoving) return { key: 'hud.repair.waitMoving', params: {}, tone: 'warn' };
  if (c.job === null || c.job.by !== c.self) {
    // Not the worker: on its way while it walks (`stepRepairers` walks a repairer that is not adjacent, and stops one that is), else
    // standing by beside the hull. Its own hits are not shown: off the hull the sim ignores them.
    if (c.selfMoving || c.job === null) return { key: 'hud.repair.going', params: { name: c.hullName }, tone: 'dim' };
    return { key: 'hud.repair.standBy', params: { name: c.hullName }, tone: 'dim' };
  }
  // The worker: a hit on either holds the clock (it is zeroed while fire lands); say so first, whatever the step.
  if (repairResetByFire(c.sinceHitCrew) || repairResetByFire(c.sinceHitHull)) return { key: 'hud.repair.waitFire', params: {}, tone: 'warn' };
  // The hp step has no clock; its rate is 0 while the sim holds it after a hit (GH-2939: the regen delay, past the cue's window), and the
  // hull's move was named above, so a held hp step is under fire.
  if (c.job.step === REPAIR_STEP_HP) {
    if (c.job.rate === 0) return { key: 'hud.repair.waitFire', params: {}, tone: 'warn' };
    return { key: 'hud.repair.byHp', params: { name: c.hullName }, tone: 'info' };
  }
  const left = repairTicksLeft(c.job.ticks, c.job.rate, c.job.need);
  if (left === null) return { key: 'hud.repair.waitMoving', params: {}, tone: 'warn' };
  return { key: 'hud.repair.by', params: { name: c.hullName, left }, tone: 'info' };
}

export interface PatientCardInput {
  /** `Sim.repairJobOf(hull)`, or null. */
  readonly job: RepairJob | null;
}

export type PatientStepLine = { readonly key: 'hud.repair.gear' | 'hud.repair.gun'; readonly left: number };

/** The hull's step countdown for steps 2 and 3 (running gear, gun), in ticks; null for every other case. The stuck step keeps the card's
 *  existing "Repairing" countdown, which reads the field-fix clock at `fieldFixRate`, the job's rate while it works. */
export function patientStepLine(c: PatientCardInput): PatientStepLine | null {
  const job = c.job;
  if (job === null || (job.step !== REPAIR_STEP_GEAR && job.step !== REPAIR_STEP_GUN)) return null;
  const left = repairTicksLeft(job.ticks, job.rate, job.need);
  if (left === null) return null;
  return { key: job.step === REPAIR_STEP_GEAR ? 'hud.repair.gear' : 'hud.repair.gun', left };
}

/** The "Engineer: repairing" chip: shown while a repairer is in place on the hull, at any step. */
export function engineerChip(job: RepairJob | null): boolean {
  return job !== null;
}

/** The repair-reset cue's read for the hull: a hit on the hull, or on its repair crew, within the cue window. `sinceHitCrew` is
 *  `Sim.repairCrewTicksSinceHit` (the worker or a stand-by in reach: the set whose hit zeroes the clock, GH-2939), or null with no repairer
 *  in place (then it is the hull's own, as before GH-10). */
export function repairResetCue(sinceHitHull: number, sinceHitCrew: number | null): boolean {
  return repairResetByFire(sinceHitHull) || (sinceHitCrew !== null && repairResetByFire(sinceHitCrew));
}

