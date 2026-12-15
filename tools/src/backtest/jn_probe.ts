// Jurf Nadi authoring probe: runs ONE mission with its scripted plan from plans/jurf_nadi.ts through `run()`, the instrument `pnpm playtest` uses, and prints
// the harness's own lines (result, minutes, ROE, stars, objectives, credits).
//   cd tools && pnpm exec tsx src/backtest/jn_probe.ts <mission id> [seed=424242] [victory|defeat] [stars]   one seed, every harness line
//   cd tools && pnpm exec tsx src/backtest/jn_probe.ts <mission id> sweep [victory|defeat] [stars]            the 30 sweep seeds, one line each and a summary
//   JN_DBG=1      makes a plan print its own trace lines (the plans read it).
//   JN_ROE=1      prints every Conduct deduction, with the heavy rounds (collateral 0.3 or more) fired in the three seconds before it; JN_ROE=2 adds every living unit's tile.
//   JN_CONTACT=1  prints each identification of an enemy by a side-0 observer, and each civilian taken or cleared.
//   JN_FIRES=1    prints, at the end, how many shots each side-0 weapon fired.
//   JN_SEEDS=1,2  restricts a sweep to these seeds.
import { run, runLog, setSweep, tapMissionEvents } from './playtest-run';
import { SWEEP_SEEDS } from './passive-sweep';
import { JURF_NADI_CHAIN, JURF_NADI_PLANS } from './plans/jurf_nadi';
import type { LedgerData, Sim } from '@lions/sim';

const id = process.argv[2] as keyof typeof JURF_NADI_PLANS;
if (JURF_NADI_PLANS[id] === undefined) {
  console.error(`usage: jn_probe.ts <${Object.keys(JURF_NADI_PLANS).join('|')}> [seed|sweep] [victory|defeat] [stars]`);
  process.exit(2);
}

// The run's own sim, for the trace lines below (`tapMissionEvents` is called once a tick with it).
let liveSim: Sim | undefined;
const heavy: { t: number; what: string }[] = [];
tapMissionEvents((evs, _rt, sim) => {
  liveSim = sim;
  if (!process.env.JN_ROE) return;
  for (const e of evs) {
    if (e.kind !== 'roe') continue;
    const recent = heavy.filter((h) => e.tick - h.t <= 60).map((h) => h.what);
    console.log(`ROE t=${(e.tick / 20).toFixed(0)}s -${e.penalty} ${e.reason} -> ${e.score}${recent.length ? `  heavy: ${[...new Set(recent)].join(', ')}` : ''}`);
    if (process.env.JN_ROE === '2') {
      const rows: string[] = [];
      for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] === 1 && sim.state.side[i] !== 2) rows.push(`${sim.state.side[i]}:${sim.unitTypes[sim.state.typeIdx[i]].id}#${i}@${Math.round(Number(sim.state.posX[i]) / 65536)},${Math.round(Number(sim.state.posY[i]) / 65536)}`);
      console.log(`   units ${rows.join(' ')}`);
    }
  }
});

const fireHist = new Map<string, number>();
const HEAVY = new Set(['gun_120', 'spike_atgm', 'mortar_60', 'charges']);
const onEvents = (evs: readonly { kind: string; tick?: number }[]): void => {
  if (liveSim === undefined) return;
  for (const e of evs) {
    const x = e as unknown as Record<string, unknown>;
    if (process.env.JN_CONTACT) {
      if (e.kind === 'contact' && x.level === 'identified' && x.side === 0 && liveSim.state.side[Number(x.target)] === 1)
        console.log(`CONTACT t=${((e.tick ?? 0) / 20).toFixed(0)}s ${liveSim.unitTypes[liveSim.state.typeIdx[Number(x.target)]].id}#${x.target} by #${x.observer}`);
      if (e.kind === 'removed' || e.kind === 'evacuated' || e.kind === 'destroyed') console.log(`EV t=${((e.tick ?? 0) / 20).toFixed(0)}s ${e.kind} ${JSON.stringify(x)}`);
    }
    if (e.kind === 'fire') {
      const sh = Number(x.shooter);
      if (liveSim.state.side[sh] !== 0) continue;
      const k = `${liveSim.unitTypes[liveSim.state.typeIdx[sh]].id}/${String(x.weaponId)}`;
      fireHist.set(k, (fireHist.get(k) ?? 0) + 1);
      if (HEAVY.has(String(x.weaponId))) heavy.push({ t: e.tick ?? 0, what: `${k}#${sh}` });
    }
  }
};

const sweep = process.argv[3] === 'sweep';
// The ledger the mission is played on: what the scripted plans of the missions before it in the chain produce on the same seed, as `pnpm playtest` does
// (an empty ledger locks the units a campaign has opened, which changes what a camp can buy).
const ledgerFor = (): LedgerData => {
  let led: LedgerData = {};
  for (const prior of JURF_NADI_CHAIN.slice(0, JURF_NADI_CHAIN.indexOf(id))) led = { ...led, ...run(prior, JURF_NADI_PLANS[prior], led, 'victory', prior) };
  return led;
};
const expect = (process.argv[4] ?? 'victory') as 'victory' | 'defeat';
const stars = Number(process.argv[5] ?? (expect === 'victory' ? 2 : 0)) as 0 | 1 | 2 | 3;
if (!sweep) {
  const seedArg = process.argv[3];
  if (seedArg !== undefined && Number(seedArg) !== 424242) setSweep(Number(seedArg), false);
  process.on('exit', () => {
    if (process.env.JN_FIRES) console.log('FIRES', JSON.stringify([...fireHist]));
  });
  const led = ledgerFor();
  fireHist.clear();
  heavy.length = 0;
  run(id, JURF_NADI_PLANS[id], led, expect, id, stars, undefined, undefined, undefined, undefined, undefined, undefined, onEvents);
} else {
  let wins = 0;
  let slowest = 0;
  const lost: number[] = [];
  const only = process.env.JN_SEEDS?.split(',').map(Number);
  for (const seed of SWEEP_SEEDS.filter((x) => only === undefined || only.includes(x))) {
    setSweep(seed === 424242 ? undefined : seed, true);
    const led = ledgerFor();
    run(id, JURF_NADI_PLANS[id], led, expect, id, stars);
    const r = runLog[runLog.length - 1];
    if (r === undefined) {
      lost.push(seed);
      continue;
    }
    const ok = r.result === expect && (expect !== 'victory' || r.stars >= stars);
    if (ok) wins++;
    else lost.push(seed);
    slowest = Math.max(slowest, r.minutes);
    console.log(`SWEEP seed ${seed}: ${r.result} ${r.minutes.toFixed(1)} min (${(r.minutes * 60).toFixed(1)} s), ROE ${r.roe}, stars ${r.stars}${r.cause ? `, ${r.cause}` : ''}`);
  }
  console.log(`SWEEP ${id}: ${wins}/${only?.length ?? SWEEP_SEEDS.length} as expected (${expect}), slowest ${slowest.toFixed(1)} min${lost.length ? `, off on seeds ${lost.join(',')}` : ''}`);
}
