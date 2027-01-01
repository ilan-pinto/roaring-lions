// GH-3494: how Jurf Nadi IV's scripted plan handles the engineers at the two hamlet routes, on any seed it is played on. It used to lose
// games on Harder with engineers to spare: it walked them back south to wait for the last route, across the north wave, and it told a squad
// to charge a route only once, so one driven off the vent stood there until the clock ran out.
import { beforeAll, describe, expect, it } from 'vitest';
import type { LedgerData } from '@lions/sim';
import { run, runLog, type Plan } from './backtest/playtest-run';
import { JURF_NADI_CHAIN, JURF_NADI_PLANS, jn4Plan } from './backtest/plans/jurf_nadi';

const ID = 'jurf_nadi_4_subterranean';
/** The map's route order: a is the last one the plan charges, b the one before it. */
const ROUTE_A = 0;
const ROUTE_B = 1;
const y = (raw: number): number => raw / 65536;

let led: LedgerData = {};
beforeAll(() => {
  for (const id of JURF_NADI_CHAIN.slice(0, -1)) led = { ...led, ...run(id, JURF_NADI_PLANS[id], led, 'victory', id) };
}, 60_000);

describe('Jurf Nadi IV: the engineers at the hamlet routes', () => {
  it('wait for the last route beside the vent, and not back in the south', () => {
    let atVent: number[] = [];
    let samples = 0;
    let southmost = 0;
    const watched: Plan = (sim, rt, ids, at) => {
      jn4Plan(sim, rt, ids, at);
      for (let s = 1; s < 360; s++)
        at(s, () => {
          if (sim.tnAlive[ROUTE_B] === 1 || sim.tnAlive[ROUTE_A] === 0) return;
          if (samples === 0) atVent = ids('yahalom_squad').filter((i) => sim.state.alive[i] === 1 && y(sim.state.posY[i]) < 20);
          samples++;
          for (const i of atVent) if (sim.state.alive[i] === 1) southmost = Math.max(southmost, y(sim.state.posY[i]));
        });
    };
    run(ID, watched, led, 'victory', `${ID} (waiting)`);
    expect(runLog[runLog.length - 1].result).toBe('victory');
    expect(atVent.length).toBeGreaterThan(0);
    expect(samples).toBeGreaterThan(10);
    expect(southmost).toBeLessThan(20);
  }, 60_000);

  it.each([['the last route', ROUTE_A], ['the one before it', ROUTE_B]])('are told again when they are driven off while they charge %s', (_name, route) => {
    let drivenAt = -1;
    const driven: Plan = (sim, rt, ids, at) => {
      jn4Plan(sim, rt, ids, at);
      for (let s = 1; s < 340; s++)
        at(s, () => {
          const squads = ids('yahalom_squad').filter((i) => sim.state.alive[i] === 1);
          const before = route === ROUTE_A ? sim.tnAlive[ROUTE_B] === 0 : sim.tnAlive[2] === 0 && sim.tnAlive[ROUTE_B] === 1;
          if (drivenAt >= 0 || !before || !squads.some((i) => sim.tunnelChargeProgress(i) > 0.5)) return;
          drivenAt = s;
          // One tile off the vent, which drops the charge as being driven off by fire does. (A halt would not: it keeps the order.)
          for (const i of squads) sim.queueCommand({ kind: 'move', ids: [i], x: sim.state.posX[i], y: sim.state.posY[i] + 65536 });
        });
    };
    run(ID, driven, led, 'victory', `${ID} (driven off)`);
    expect(drivenAt).toBeGreaterThan(0);
    const { result, cause } = runLog[runLog.length - 1];
    expect({ result, cause }).toEqual({ result: 'victory', cause: undefined });
  }, 60_000);
});
