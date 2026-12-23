import type { UnitTypeJson } from '@lions/sim';
import { units, type TargetResult } from './harness';
import { townRun, veteran } from './officer-probes';

/**
 * GH-2849 (officers S12): an officer buys AT MOST ONE ratio step, so 1:1 with an officer still fails, with or without a screen.
 *
 * NOT a §5.7 target: §5.7 measures the model without officers, as without smoke. This is `urbanSmokeStep`'s clause on the same town,
 * plan and seeds (60000 + ratio x 1000 + s), with Maya spawned last and giving her orders. Every other unit keeps its id and its
 * random stream, so an arm is paired seed for seed with the same fight without her.
 *
 * Enforced: 1:1 and 1:1 + smoke <= 25%, for Maya as she is bought and with every step of her service. Recorded, not enforced: her
 * 2:1 rows (no honest upper bound against a 100% ceiling, as in `urbanSmokeStep`).
 *
 * What it can notice (60 seeds, 22 Dec 2026): six more squads are a whole step. It goes red at an officer worth four of them with a
 * screen and about six without, so it catches a whole step and not a half. Two extra squads, the plan's own falsification, stay
 * green: 0 of 60. It reads an assault: Dalia's dig-in on a defence is not seen here, nor are Sagi and Ronen (`officer-probes.ts`).
 */
export const OFFICER_1V1_CEILING = 0.25;

export interface OfficerCell {
  readonly wins: number;
  /** Assaults the sim took, about one a run. At 0 the row measured a body, not an officer. Not her rallies: with smoke she needs none. */
  readonly assaults: number;
}
export interface OfficerStepReading {
  readonly seeds: number;
  /** 1:1, un-smoked then smoked, each for the bought Maya then the one with full service. */
  readonly even: readonly OfficerCell[];
  /** 2:1, un-smoked then smoked, the bought Maya. */
  readonly double: readonly OfficerCell[];
}

/** `extra`: rifle squads added to the attack. The gate adds none; its test adds five to see the row go red. */
export function officerCell(who: UnitTypeJson, ratio: 1 | 2, smoke: boolean, seeds: number, extra = 0): OfficerCell {
  let wins = 0;
  let assaults = 0;
  for (let s = 0; s < seeds; s++) {
    const r = townRun({ name: who.id, who, plan: 'follow' }, 6 * ratio + extra, 60000 + ratio * 1000 + s, smoke);
    if (r.squads.some((g) => g > r.officerId)) throw new Error('officerStep: the officer was not spawned last, so the arms are not paired');
    if (r.won) wins++;
    assaults += r.assaults;
  }
  return { wins, assaults };
}

/** `cell` is a parameter so the test can record which rows are read. */
export function officerStepReading(seeds: number, cell: typeof officerCell = officerCell): OfficerStepReading {
  const maya = units.officer_infantry as unknown as UnitTypeJson;
  const served = veteran(maya);
  return {
    seeds,
    even: [cell(maya, 1, false, seeds), cell(served, 1, false, seeds), cell(maya, 1, true, seeds), cell(served, 1, true, seeds)],
    double: [cell(maya, 2, false, seeds), cell(maya, 2, true, seeds)],
  };
}

export const officerStepPasses = (r: OfficerStepReading): boolean => r.even.length > 0 && r.even.every((c) => c.wins / r.seeds <= OFFICER_1V1_CEILING && c.assaults > 0);

export function officerStep(seeds = 60): TargetResult {
  const r = officerStepReading(seeds);
  const pct = (c: OfficerCell): string => `${((100 * c.wins) / r.seeds).toFixed(0)}%`;
  const [bought, served, boughtSmoke, servedSmoke] = r.even;
  return {
    name: 'An officer buys at most one ratio step',
    detail:
      `Maya, as bought / full service — 1:1=${pct(bought)}/${pct(served)} 1:1+smoke=${pct(boughtSmoke)}/${pct(servedSmoke)}` +
      ` · recorded: 2:1=${pct(r.double[0])} 2:1+smoke=${pct(r.double[1])}` +
      ` · fewest assaults a run ${(Math.min(...r.even.map((c) => c.assaults)) / r.seeds).toFixed(1)}`,
    measured: `1:1 at most → ${pct([...r.even].sort((a, b) => b.wins - a.wins)[0])}`,
    target: '1:1 with her, smoked or not, still fails (≤25%), her assault order given',
    pass: officerStepPasses(r),
  };
}
