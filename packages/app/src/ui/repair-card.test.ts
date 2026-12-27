// GH-10 S4: the repair card lines, pure. Oracles are literals; the step values are pinned against the sim's own source.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  REPAIR_STEP_GEAR,
  REPAIR_STEP_GUN,
  REPAIR_STEP_HP,
  REPAIR_STEP_STUCK,
  engineerChip,
  patientStepLine,
  repairResetCue,
  repairerCardLine,
  type RepairJob,
  type RepairerCardInput,
} from './repair-card';

const QUIET = 1_000_000; // ticksSinceDamaged of a unit never hit lately
const job = (step: number, ticks: number, need: number, rate: number): RepairJob => ({ step, ticks, need, rate, by: 4 });
// `self` 4 is the job's worker (`job` builds `by: 4`).
const base: RepairerCardInput = { self: 4, selfMoving: false, target: 7, hullName: 'Lavi', job: null, hullMoving: false, sinceHitCrew: QUIET, sinceHitHull: QUIET };

describe('the copied step values', () => {
  it('are the sim\'s own, read from tuning.ts', () => {
    const src = readFileSync(fileURLToPath(new URL('../../../sim/src/tuning.ts', import.meta.url)), 'utf8');
    const val = (name: string): number => Number(new RegExp(`export const ${name} = (\\d+);`).exec(src)?.[1]);
    expect([val('REPAIR_STEP_STUCK'), val('REPAIR_STEP_GEAR'), val('REPAIR_STEP_GUN'), val('REPAIR_STEP_HP')]).toEqual([1, 2, 3, 4]);
    expect([REPAIR_STEP_STUCK, REPAIR_STEP_GEAR, REPAIR_STEP_GUN, REPAIR_STEP_HP]).toEqual([1, 2, 3, 4]);
  });
});

describe('repairerCardLine', () => {
  it('says nothing with no job', () => {
    expect(repairerCardLine({ ...base, target: -1 })).toBeNull();
  });
  it('is on its way while no repairer is in place', () => {
    expect(repairerCardLine(base)).toEqual({ key: 'hud.repair.going', params: { name: 'Lavi' }, tone: 'dim' });
  });
  it('names the hull and the step\'s time left, in ticks, at the job\'s rate', () => {
    expect(repairerCardLine({ ...base, job: job(REPAIR_STEP_GEAR, 120, 600, 1) })).toEqual({ key: 'hud.repair.by', params: { name: 'Lavi', left: 480 }, tone: 'info' });
    // The stuck step counts on the crew's clock at 3 a tick: 1800 - 300 = 1500, a third of it.
    expect(repairerCardLine({ ...base, job: job(REPAIR_STEP_STUCK, 300, 1800, 3) })).toEqual({ key: 'hud.repair.by', params: { name: 'Lavi', left: 500 }, tone: 'info' });
  });
  it('has no clock on the hp step (the sim gives none)', () => {
    expect(repairerCardLine({ ...base, job: job(REPAIR_STEP_HP, 0, 0, 1) })).toEqual({ key: 'hud.repair.byHp', params: { name: 'Lavi' }, tone: 'info' });
    // GH-2939: the sim holds the hp step (rate 0) for the regen delay after a hit, long past the cue's window: still under fire.
    expect(repairerCardLine({ ...base, job: job(REPAIR_STEP_HP, 0, 0, 0) })).toEqual({ key: 'hud.repair.waitFire', params: {}, tone: 'warn' });
  });
  it('waits while the hull moves, or its clock is held at rate 0', () => {
    expect(repairerCardLine({ ...base, hullMoving: true, job: job(REPAIR_STEP_GEAR, 0, 600, 1) })?.key).toBe('hud.repair.waitMoving');
    expect(repairerCardLine({ ...base, job: job(REPAIR_STEP_GUN, 0, 600, 0) })?.key).toBe('hud.repair.waitMoving');
  });
  it('the worker waits under fire on a hit to either, within the cue window', () => {
    expect(repairerCardLine({ ...base, sinceHitCrew: 1, job: job(REPAIR_STEP_GEAR, 0, 600, 1) })?.key).toBe('hud.repair.waitFire');
    expect(repairerCardLine({ ...base, sinceHitHull: 40, job: job(REPAIR_STEP_HP, 0, 0, 1) })?.key).toBe('hud.repair.waitFire');
    expect(repairerCardLine({ ...base, sinceHitHull: 41, job: job(REPAIR_STEP_GEAR, 0, 600, 1) })?.key).toBe('hud.repair.by');
    // A moving hull is the wait everyone shares, and it is named first.
    expect(repairerCardLine({ ...base, sinceHitHull: 1, hullMoving: true, job: job(REPAIR_STEP_GEAR, 0, 600, 1) })?.key).toBe('hud.repair.waitMoving');
  });
  it('a repairer that is not the worker never shows the job\'s clock: on its way while it walks, else standing by', () => {
    const other = job(REPAIR_STEP_GEAR, 120, 600, 1); // worked by 4
    expect(repairerCardLine({ ...base, self: 5, selfMoving: true, job: other })).toEqual({ key: 'hud.repair.going', params: { name: 'Lavi' }, tone: 'dim' });
    expect(repairerCardLine({ ...base, self: 5, job: other })).toEqual({ key: 'hud.repair.standBy', params: { name: 'Lavi' }, tone: 'dim' });
    // Its own hit is not shown: off the hull the sim ignores it.
    expect(repairerCardLine({ ...base, self: 5, selfMoving: true, sinceHitCrew: 1, job: other })?.key).toBe('hud.repair.going');
  });
});

describe('the hull\'s lines', () => {
  it('counts the running gear and the gun down; nothing for the stuck step (the existing countdown) or the hp step', () => {
    expect(patientStepLine({ job: job(REPAIR_STEP_GEAR, 100, 600, 1) })).toEqual({ key: 'hud.repair.gear', left: 500 });
    expect(patientStepLine({ job: job(REPAIR_STEP_GUN, 590, 600, 1) })).toEqual({ key: 'hud.repair.gun', left: 10 });
    expect(patientStepLine({ job: job(REPAIR_STEP_STUCK, 0, 1800, 3) })).toBeNull();
    expect(patientStepLine({ job: job(REPAIR_STEP_HP, 0, 0, 0) })).toBeNull();
    expect(patientStepLine({ job: job(REPAIR_STEP_GUN, 0, 600, 0) })).toBeNull();
    expect(patientStepLine({ job: null })).toBeNull();
  });
  it('shows the engineer chip while a repairer is in place, at any step', () => {
    expect(engineerChip(job(REPAIR_STEP_HP, 0, 0, 0))).toBe(true);
    expect(engineerChip(null)).toBe(false);
  });
  it('cues the reset on a hit to the hull or to the repairer working it', () => {
    expect(repairResetCue(1, null)).toBe(true);
    expect(repairResetCue(QUIET, 1)).toBe(true);
    expect(repairResetCue(QUIET, null)).toBe(false);
    expect(repairResetCue(QUIET, QUIET)).toBe(false);
  });
});
