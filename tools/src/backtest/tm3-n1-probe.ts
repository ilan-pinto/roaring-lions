// GH-1387, REPORT-ONLY (gates nothing, not in `pnpm playtest`): the N-1 arm of the Tel Marum III purse trial. A ledger that carries the
// Lavi unlock (`bought`, the brigade account's purchase) lets the purse buy a Lavi first, 906 of the 1200, and then the spend rotation.
// Run: cd tools && pnpm exec tsx src/backtest/tm3-n1-probe.ts [seed,seed,...]    (default: the 30 sweep seeds)
// It prints the wins, the slowest win and the loss causes beside the ordinary spend plan on the same seeds, for the lead to read.
import { run, setSweep, sweepOutcome } from './playtest-run';
import { SWEEP_SEEDS } from './passive-sweep';
import { telMarum3LaviFirstPlan, telMarum3Plan } from './plans/tel_marum';

const seeds = process.argv[2] ? process.argv[2].split(',').map(Number) : SWEEP_SEEDS;
function arm(name: string, plan: typeof telMarum3Plan, bought: ReadonlySet<string>): void {
  let wins = 0;
  let slowest = 0;
  const lost: string[] = [];
  for (const seed of seeds) {
    const m = { result: 'ongoing', stars: 0, roeScore: 0, credits: 0 } as NonNullable<Parameters<typeof run>[10]>;
    setSweep(seed, true);
    run('tel_marum_3_clearance', plan, {}, 'victory', 'tel_marum_3_clearance (n-1 probe)', 0, undefined, bought, undefined, undefined, m);
    setSweep(undefined, false);
    if (m.result === 'victory') {
      wins++;
      slowest = Math.max(slowest, m.minutes ?? 0);
    } else lost.push(`${seed}:${sweepOutcome(m.result, m.cause)}${m.cause === undefined ? '' : `(${m.cause})`}`);
  }
  console.log(`${name}: ${wins}/${seeds.length} won, slowest win ${slowest.toFixed(2)} min${lost.length ? `, lost ${lost.join(' ')}` : ''}`);
}
arm('spend plan', telMarum3Plan, new Set());
arm('N-1: Lavi bought first', telMarum3LaviFirstPlan, new Set(['mbt_lavi']));
