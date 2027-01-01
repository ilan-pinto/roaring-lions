// GH-1387: the oracle for every mission in SPEND_BOUND (design section 8, C1): with every build, support and works spend refused, the winning plan does
// NOT win on four of the five seeds below at least (a rare seed wins with nothing bought, counted further down); and the same plan with nothing refused DOES win on all of them. The two halves are the proof that the purse
// binds: a plan that wins either way proves nothing, and one that loses either way proves a broken plan. The refusal is the probe's own (`installRefusal`),
// installed on the real `MissionRuntime` for the length of one run and put back after it, so no other test in the process sees it.
import { MissionRuntime } from '@lions/sim';
import { afterEach, describe, expect, it } from 'vitest';
import { run, runLog, setSweep } from './playtest-run';
import { BIR_TARSHA_PLANS } from './plans/bir_tarsha';
import { SPEND_BOUND, SPEND_METHODS, installRefusal } from './spend-table';

/** Seeds 424242 and 1 to 4 of the plan sweep: a handful, since each run is about a second. */
const SEEDS = [424242, 1, 2, 3, 4];
const proto = MissionRuntime.prototype as unknown as Record<string, unknown>;
const real = Object.fromEntries(SPEND_METHODS.map((m) => [m, proto[m]]));
const restore = (): void => { for (const m of SPEND_METHODS) proto[m] = real[m]; };
afterEach(() => { restore(); setSweep(undefined, false); });

/** The chain's ledger up to a bound mission, run with nothing refused (as `playtest.ts` does), then the mission itself once per seed. */
function results(id: 'bir_tarsha_2_foothold', refuse: boolean): { result: string; refused: number; cause: string | undefined }[] {
  const code = process.exitCode;
  try {
    setSweep(424242, true);
    const bt1 = run('bir_tarsha_1_recon', BIR_TARSHA_PLANS.bir_tarsha_1_recon, {}, 'victory', 'bir_tarsha_1_recon', 3);
    const out: { result: string; refused: number; cause: string | undefined }[] = [];
    for (const seed of SEEDS) {
      setSweep(seed, true);
      let refused = 0;
      if (refuse) installRefusal(proto, () => { refused++; });
      const before = runLog.length;
      run(id, BIR_TARSHA_PLANS[id], { ...bt1 }, refuse ? 'defeat' : 'victory', id);
      restore();
      const r = runLog[before];
      out.push({ result: r?.result ?? 'none', refused, cause: r?.cause });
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

  it('with nothing refused the plan wins on every seed', { timeout: 180_000 }, () => {
    expect(results('bir_tarsha_2_foothold', false).map((r) => r.result)).toEqual(SEEDS.map(() => 'victory'));
  });

  // GH-3507: "on NO seed" was true of these five and not of the mission. With nothing bought it was won on 3 of 100 seeds (28, 45 and 72) at the old
  // missile speeds and is won on 2 of 100 (1, one of the five, and 38) at the new. So one of the five may be won.
  it('with every spend refused the plan loses on four seeds of five at least: it runs out the clock (withdrawn), and the refusal did bite (spends refused on every seed)', { timeout: 180_000 }, () => {
    const rs = results('bir_tarsha_2_foothold', true);
    const lost = rs.filter((r) => r.result === 'defeat');
    expect(lost.length).toBeGreaterThanOrEqual(SEEDS.length - 1);
    expect(lost.map((r) => r.cause)).toEqual(lost.map(() => 'withdrawn'));
    for (const r of rs) expect(r.refused).toBeGreaterThan(0);
  });
});
