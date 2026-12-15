// Mina Sahil authoring probe: runs ONE mission with its scripted plan from plans/mina_sahil.ts through `run()`, the instrument `pnpm playtest` uses, and prints
// the harness's own lines (result, minutes, ROE, stars, objectives, credits).
//   cd tools && pnpm exec tsx src/backtest/ms_probe.ts <mission id> [seed=424242] [victory|defeat] [stars]   one seed, every harness line
//   cd tools && pnpm exec tsx src/backtest/ms_probe.ts <mission id> sweep [victory|defeat] [stars]            the 30 sweep seeds, one line each and a summary
//   MS_SEEDS=1,2,3 narrows the sweep; MS_DBG=1 makes a plan print its own trace lines; MS_ROE=1 prints every Conduct deduction; MS_EVAC=1 every evacuation.
import { run, runLog, setSweep, tapMissionEvents } from './playtest-run';
import { SWEEP_SEEDS } from './passive-sweep';
import { MINA_SAHIL_CHAIN, MINA_SAHIL_PLANS } from './plans/mina_sahil';
import type { LedgerData } from '@lions/sim';

const id = process.argv[2] as keyof typeof MINA_SAHIL_PLANS;
if (MINA_SAHIL_PLANS[id] === undefined) {
  console.error(`usage: ms_probe.ts <${Object.keys(MINA_SAHIL_PLANS).join('|')}> [seed|sweep] [victory|defeat] [stars]`);
  process.exit(2);
}
if (process.env.MS_ROE || process.env.MS_EVAC || process.env.MS_EVENTS)
  tapMissionEvents((evs) => {
    for (const e of evs) {
      if (e.kind === 'roe' && process.env.MS_ROE) console.log(`ROE t=${(e.tick / 20).toFixed(0)}s -${e.penalty} ${e.reason} -> ${e.score}`);
      if (process.env.MS_EVENTS && ((e.tick > 0 && e.tick < 400) || e.kind === 'unitLost')) console.log(`MEV t=${e.tick} ${JSON.stringify(e).slice(0, 200)}`);
      if (e.kind === 'evacuated' && process.env.MS_EVAC) console.log(`EVAC t=${(e.tick / 20).toFixed(0)}s`);
    }
  });
const sweep = process.argv[3] === 'sweep';
// The ledger the mission is played on: what the scripted plans of the missions before it in the chain produce on the same seed, as `pnpm playtest` does.
const ledgerFor = (): LedgerData => {
  let led: LedgerData = {};
  for (const prior of MINA_SAHIL_CHAIN.slice(0, MINA_SAHIL_CHAIN.indexOf(id))) led = { ...led, ...run(prior, MINA_SAHIL_PLANS[prior], led, 'victory', prior) };
  // MS_UNMARK=1: the same ledger without the marks (the carry unearned): the mission's harder face.
  if (process.env.MS_UNMARK) led = { ...led, 'intel.marked_positions': [] };
  return led;
};
const expect = (process.argv[4] ?? 'victory') as 'victory' | 'defeat';
const stars = Number(process.argv[5] ?? (expect === 'victory' ? 2 : 0)) as 0 | 1 | 2 | 3;
if (!sweep) {
  const seedArg = process.argv[3];
  if (seedArg !== undefined && Number(seedArg) !== 424242) setSweep(Number(seedArg), false);
  // MS_FIRE=1 prints every heavy side-0 round (tick, weapon, shooter, target) and every near miss, so an author can see which round billed the Conduct.
  const onEvents = process.env.MS_FIRE
    ? (evs: readonly { kind: string; tick?: number }[]): void => {
        for (const e of evs) {
          const x = e as unknown as Record<string, unknown>;
          if (e.kind === 'fire' && ['mortar_60', 'gun_120', 'cannon_30', 'spike_atgm', 'charges'].includes(String(x.weaponId))) console.log(`FIRE t=${((e.tick ?? 0) / 20).toFixed(1)}s ${x.weaponId} shooter ${x.shooter} -> ${x.target}`);
          else if (e.kind === 'nearMiss') console.log(`NEAR t=${((e.tick ?? 0) / 20).toFixed(1)}s ${JSON.stringify(x)}`);
        }
      }
    : undefined;
  run(id, MINA_SAHIL_PLANS[id], ledgerFor(), expect, id, stars, undefined, undefined, undefined, undefined, undefined, undefined, onEvents);
} else {
  let wins = 0;
  let slowest = 0;
  const lost: number[] = [];
  const only = process.env.MS_SEEDS?.split(',').map(Number);
  for (const seed of SWEEP_SEEDS.filter((x) => only === undefined || only.includes(x))) {
    setSweep(seed === 424242 ? undefined : seed, true);
    const led = ledgerFor();
    run(id, MINA_SAHIL_PLANS[id], led, expect, id, stars);
    const r = runLog[runLog.length - 1];
    if (r === undefined) { lost.push(seed); continue; }
    const ok = r.result === expect && (expect !== 'victory' || r.stars >= stars);
    if (ok) wins++;
    else lost.push(seed);
    slowest = Math.max(slowest, r.minutes);
    console.log(`SWEEP seed ${seed}: ${r.result} ${r.minutes.toFixed(1)} min (${(r.endTick / 20).toFixed(1)} s), ROE ${r.roe}, stars ${r.stars}${r.cause ? `, ${r.cause}` : ''}`);
  }
  console.log(`SWEEP ${id}: ${wins}/${only?.length ?? SWEEP_SEEDS.length} as expected (${expect}), slowest ${slowest.toFixed(1)} min${lost.length ? `, off on seeds ${lost.join(',')}` : ''}`);
}
