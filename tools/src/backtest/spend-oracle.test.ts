// GH-1387: the oracle for every mission in SPEND_BOUND (design section 8, C1): with every build, support and works spend refused, the winning plan does
// NOT win, on any of the seeds below; and the same plan with nothing refused DOES win on all of them. The two halves are the proof that the purse
// binds: a plan that wins either way proves nothing, and one that loses either way proves a broken plan.
//
// GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2) turned the first half from "no seed" into a RATE (the lead, "Accept it", on the diagnosis posted on GH-1360; the lead's ruling of 30 Nov 2026:
// with every spend refused the plan wins at most 15% of the seeds and never with 3 stars, with its spends at least 90%). The deeper dress
// re-tosses the no-spend plan's fights: over seeds 424242 and 1 to 20 it wins 3 of 21 (seeds 4, 10 and 13, at 9.2 min, 2 stars) where origin/dev won 0 of 21, and the spending plan
// wins 20 of 21 where it won 21 of 21 (seed 16 now runs out the clock). Not a content change, a re-tossed coin. The bound is the rate the lead accepted: with every spend refused the plan
// wins at most 15% of the seeds (3 of 21) and never with 3 stars; with its spends it wins at least 90% (19 of 21). The refusal is the probe's own (`installRefusal`),
// installed on the real `MissionRuntime` for the length of one run and put back after it, so no other test in the process sees it.
import { MissionRuntime } from '@lions/sim';
import { afterEach, describe, expect, it } from 'vitest';
import { run, runLog, setSweep } from './playtest-run';
import { BIR_TARSHA_PLANS } from './plans/bir_tarsha';
import { SPEND_BOUND, SPEND_METHODS, installRefusal } from './spend-table';

/** Seeds 424242 and 1 to 20 of the plan sweep: 21, since a rate needs more than a handful (each run is about a second; five were enough while the bound was "no seed"). */
const SEEDS = [424242, ...Array.from({ length: 20 }, (_, i) => i + 1)];
/** The accepted rates over those 21 seeds, as literals: 15% of 21 is 3.15, 90% of 21 is 18.9. */
const MAX_NO_SPEND_WINS = 3;
const MIN_SPEND_WINS = 19;
/** The exact counts the S5b head measures over those 21 seeds (3 no-spend wins: seeds 4, 10, 13; 20 with spends: seed 16 is the one loss). A STALE check beside the bounds: the bounds are the lead's, these are
 *  the reading, so a change in EITHER direction (a better plan, a worse one, a re-tossed fight) is noticed and re-read, not absorbed by the margin the bounds leave. */
const MEASURED_NO_SPEND_WINS = 3;
const MEASURED_SPEND_WINS = 20;
const wins = (rs: { result: string }[]): number => rs.filter((r) => r.result === 'victory').length;
const proto = MissionRuntime.prototype as unknown as Record<string, unknown>;
const real = Object.fromEntries(SPEND_METHODS.map((m) => [m, proto[m]]));
const restore = (): void => { for (const m of SPEND_METHODS) proto[m] = real[m]; };
afterEach(() => { restore(); setSweep(undefined, false); });

/** The chain's ledger up to a bound mission, run with nothing refused (as `playtest.ts` does), then the mission itself once per seed. */
function results(id: 'bir_tarsha_2_foothold', refuse: boolean): { result: string; refused: number; cause: string | undefined; stars: number }[] {
  const code = process.exitCode;
  try {
    setSweep(424242, true);
    const bt1 = run('bir_tarsha_1_recon', BIR_TARSHA_PLANS.bir_tarsha_1_recon, {}, 'victory', 'bir_tarsha_1_recon', 3);
    const out: { result: string; refused: number; cause: string | undefined; stars: number }[] = [];
    for (const seed of SEEDS) {
      setSweep(seed, true);
      let refused = 0;
      if (refuse) installRefusal(proto, () => { refused++; });
      const before = runLog.length;
      run(id, BIR_TARSHA_PLANS[id], { ...bt1 }, refuse ? 'defeat' : 'victory', id);
      restore();
      const r = runLog[before];
      out.push({ result: r?.result ?? 'none', refused, cause: r?.cause, stars: r?.stars ?? 0 });
    }
    return out;
  } finally {
    process.exitCode = code;
  }
}

describe('Bir Tarsha II is bound by the purse (SPEND_BOUND)', () => {
  it('is the bound set, as a literal', () => {
    expect([...SPEND_BOUND]).toEqual(['bir_tarsha_2_foothold']);
  });

  it(`with its spends the plan wins at least ${MIN_SPEND_WINS} of ${SEEDS.length} seeds (90%)`, { timeout: 300_000 }, () => {
    expect(SEEDS).toHaveLength(21);
    const n = wins(results('bir_tarsha_2_foothold', false));
    expect(n).toBeGreaterThanOrEqual(MIN_SPEND_WINS);
    expect(n, `the bound holds but the reading moved: it measured ${MEASURED_SPEND_WINS} of ${SEEDS.length} on the S5b head; re-read it and re-pin MEASURED_SPEND_WINS`).toBe(MEASURED_SPEND_WINS);
  });

  it(`with every spend refused the plan wins at most ${MAX_NO_SPEND_WINS} of ${SEEDS.length} seeds (15%), never with 3 stars; every loss runs out the clock (withdrawn), and the refusal bit on every seed`, { timeout: 300_000 }, () => {
    const rs = results('bir_tarsha_2_foothold', true);
    expect(wins(rs), 'no-spend wins').toBeLessThanOrEqual(MAX_NO_SPEND_WINS);
    expect(wins(rs), `the bound holds but the reading moved: it measured ${MEASURED_NO_SPEND_WINS} of ${SEEDS.length} on the S5b head; re-read it and re-pin MEASURED_NO_SPEND_WINS`).toBe(MEASURED_NO_SPEND_WINS);
    for (const r of rs) if (r.result === 'victory') expect(r.stars, 'a no-spend win').toBeLessThan(3);
    for (const r of rs) if (r.result !== 'victory') expect(r.cause).toBe('withdrawn');
    for (const r of rs) expect(r.refused).toBeGreaterThan(0);
  });
});
