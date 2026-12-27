/**
 * GH-1384: the max-tier replay of Jurf Nadi III with the branch switch FLIPPED OPEN, on seeds it used to lose. The playtest reads that replay
 * on seed 424242 alone, so a roster that loses the mission elsewhere would pass it. Playing the plain plan, branch 1 and the kept owner lost
 * the Conduct objective on each of these (424242, and 8 and 9 of the usual thirty): one flattened house, then the mortar's fire on the lane.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../packages/data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { run } = await import('./playtest-run');
const { JURF_NADI_PLANS, maxTierPlan } = await import('./plans/jurf_nadi');

/** The town's chain on one seed, then III's max-tier replay as playtest.ts plays it. */
function third(seed: number, vector: 1 | 2 | 'owner'): { result: string; stars: number } {
  process.env.PT_SEED = String(seed);
  const one = run('jurf_nadi_1_recon', JURF_NADI_PLANS.jurf_nadi_1_recon, {}, 'victory', 'jurf_nadi_1_recon', 3);
  const two = run('jurf_nadi_2_foothold', JURF_NADI_PLANS.jurf_nadi_2_foothold, { ...one }, 'victory', 'jurf_nadi_2_foothold');
  const measured = { result: 'ongoing' as 'ongoing' | 'victory' | 'defeat', stars: 0 as 0 | 1 | 2 | 3, roeScore: 0, credits: 0 };
  run(
    'jurf_nadi_3_clearance', maxTierPlan('jurf_nadi_3_clearance', JURF_NADI_PLANS.jurf_nadi_3_clearance), { ...one, ...two }, 'victory',
    `third ${String(vector)}`, undefined, undefined, undefined, undefined, vector === 1 ? 'max' : { max: vector }, measured
  );
  return measured;
}

describe('jurf_nadi_3 at max tier, the switch open', () => {
  it.each([424242, 8, 9])('seed %i: every vector wins', (seed) => {
    const before = process.env.PT_SEED;
    const quiet = [vi.spyOn(console, 'log').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})];
    const code = process.exitCode;
    try {
      for (const vector of [1, 2, 'owner'] as const) expect(third(seed, vector), `seed ${seed}, ${String(vector)}`).toMatchObject({ result: 'victory' });
    } finally {
      if (before === undefined) delete process.env.PT_SEED;
      else process.env.PT_SEED = before;
      process.exitCode = code;
      for (const s of quiet) s.mockRestore();
    }
  }, 120_000);

  it('playtest.ts replays each mission with its max-tier plan', () => {
    expect(readFileSync(new URL('./playtest.ts', import.meta.url), 'utf8')).toMatch(/\n {4}maxTierPlan\(probe\.id, probe\.plan\),\n/);
  });
});
