// The chaser of the chase reading (GH-3266) on a world where what a chase should do is known. Six enemy cells broken
// by a sourceless shock, far apart:
//   A  blind (sight 1), so he does not run from our man; our man is 8 tiles off: chased, taken, and the man goes back;
//   B  blind; our nearest man is 13 tiles off: not chased;
//   C  he sees our man 8 tiles off and runs from him: taken only by a chaser who keeps after him;
//   D  blind; our man 9 tiles off walks at a tenth of the pace: sent, and still too far when he rallies;
//   E  blind; our man 9 tiles off is pinned on the way: sent, and pinned;
//   F  blind; our man 9 tiles off is killed on the way: sent, and dead.
// A plan order for A's chaser arrives mid-chase: it must wait until the chase is over.
import { describe, expect, it } from 'vitest';
import { Sim, fx } from '@lions/sim';
import { SW_CAPTOR, SW_CELL } from '../../../packages/sim/src/runtime-surrender-world.test-helper';
import { Chaser } from './chase';
import { SurrenderCounter } from './surrender-count';

const FAST = { ...SW_CAPTOR, id: 'sw_fast', mobility: { speed_tiles_s: 2 }, sensors: { optics: 1, sight_tiles: 14, signature: 0.6 } };
const SLOW = { ...FAST, id: 'sw_slow', mobility: { speed_tiles_s: 0.2 } };
/** Only a little faster than the enemy he follows, so arriving where the enemy was is not enough. */
const MID = { ...FAST, id: 'sw_mid', mobility: { speed_tiles_s: 1.2 } };
const SEEING = { ...SW_CELL, id: 'sw_seeing', mobility: { speed_tiles_s: 1.5 }, sensors: { optics: 1, sight_tiles: 12, signature: 0.6 } };

function play(chase: boolean, planOrder: boolean) {
  const sim = new Sim({ seed: 0x3266, width: 64, height: 80, capacity: 16 });
  sim.enableSurrender();
  // A pocket round D's slow man, open to the west: he must first walk away from D, so what he walks is not what he gains.
  for (const [x, y] of [[11, 17], [11, 19], [12, 17], [12, 18], [12, 19]]) sim.setBlocked(x, y, true);
  const man = sim.addUnitType(FAST);
  const slow = sim.addUnitType(SLOW);
  const mid = sim.addUnitType(MID);
  const blind = sim.addUnitType(SW_CELL);
  const seeing = sim.addUnitType(SEEING);
  const at = (t: number, side: number, x: number, y: number): number => sim.spawn(t, side, fx.from(x), fx.from(y));
  const capA = at(man, 0, 12, 6);
  at(man, 0, 7, 30);
  const capC = at(mid, 0, 12, 54);
  const a = at(blind, 1, 20, 6);
  const b = at(blind, 1, 20, 30);
  const c = at(seeing, 1, 20, 54);
  at(slow, 0, 11, 18);
  const capE = at(man, 0, 11, 42);
  const d = at(blind, 1, 20, 18);
  const e = at(blind, 1, 20, 42);
  const capF = at(man, 0, 11, 66);
  const f = at(blind, 1, 20, 66);
  const chaser = chase ? new Chaser(sim) : undefined;
  const counter = new SurrenderCounter((id, how, by) => chaser?.routEnded(id, how, by));
  const broke = new Set<number>();
  let ordered = false;
  for (let t = 0; t < 900; t++) {
    if (sim.state.routed[e] === 1 && sim.state.suppression[capE] < fx.from(0.75)) sim.debugSuppress(capE, fx.from(0.1));
    if (sim.state.routed[f] === 1 && sim.state.posX[capF] > fx.from(12)) sim.debugKill(capF);
    for (const cell of [a, b, c, d, e, f]) {
      if (sim.state.alive[cell] !== 1 || sim.isPrisoner(cell)) continue;
      sim.identifyTo(0, cell);
      if (sim.state.routed[cell] === 1) broke.add(cell);
      if (!broke.has(cell)) sim.debugSuppress(cell, fx.from(2));
    }
    if (planOrder && !ordered && sim.state.routed[a] === 1 && sim.state.moving[capA] === 1) {
      ordered = true;
      sim.queueCommand({ kind: 'move', ids: [capA], x: fx.from(12), y: fx.from(20) });
    }
    const evs = sim.tick();
    counter.observe(sim, evs, []);
    chaser?.step(evs);
  }
  chaser?.stop();
  const where = (id: number): [number, number] => [sim.state.posX[id] / 65536, sim.state.posY[id] / 65536];
  return { counts: counter.counts(), tally: chaser?.tally, capA: where(capA), capC: where(capC), prisoners: [a, b, c, d, e, f].map((id) => sim.isPrisoner(id) || sim.wasSentToRear(id)) };
}

describe('the chase reading (GH-3266)', () => {
  it('without a chaser nobody surrenders', () => {
    expect(play(false, false).prisoners).toEqual([false, false, false, false, false, false]);
  });

  it('sends a man after each rout within 10 tiles, follows one who runs, says why it failed, and gives the man back', () => {
    const r = play(true, false);
    expect(r.prisoners).toEqual([true, false, true, false, false, false]);
    expect(r.tally).toMatchObject({ chased: 5, notChased: 1, takenByChaser: 2, tooFar: 1, chaserPinned: 1, chaserDead: 1, underFire: 0, stillRouted: 0 });
    expect(r.tally!.close + r.tally!.atRally).toBe(2);
    expect(r.tally!.routs).toHaveLength(5);
    // The slow man: sent from 9 tiles, walks at his 0.2 tiles a second until the enemy rallies, still too far.
    const slow = r.tally!.routs.filter((x) => x.end === 'tooFar');
    expect(slow).toHaveLength(1);
    expect(slow[0].from).toBeCloseTo(9, 0);
    expect(slow[0].top).toBeCloseTo(0.2, 3);
    expect(slow[0].seconds).toBeGreaterThan(5);
    expect(slow[0].seconds).toBeLessThan(11);
    // Summed step by step: the straight line from where he set off to where he got is shorter (0.16 a second).
    expect(slow[0].walked / slow[0].seconds).toBeCloseTo(0.2, 2);
    expect(slow[0].to).toBeGreaterThan(4);
    // At least as far as his own walking leaves him: a broken man, even a blind one, does not wait.
    expect(slow[0].to).toBeGreaterThan(slow[0].from - slow[0].walked);
    // Back where he stood when he was sent.
    expect(Math.hypot(r.capA[0] - 12, r.capA[1] - 6)).toBeLessThan(1);
  });

  it("holds the plan's order for a chaser until the chase is over, then gives it to him", () => {
    const r = play(true, true);
    expect(r.prisoners).toEqual([true, false, true, false, false, false]);
    expect(Math.hypot(r.capA[0] - 12, r.capA[1] - 20)).toBeLessThan(1);
  });

});
