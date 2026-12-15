import type { Plan } from '../playtest-run';
import { M, typeOf, pos, foesIn } from './mina_sahil_util';

/**
 * IV: The Line. The forward four come home at once by the crossings (the Namer by the Cut, so it never passes the last cell), the heavy units go far east
 * where nothing they could fire at is west of the Line, and the rifles hold the crossings from the east side. The sniper stands over the north crossing for
 * both releases of the taken.
 */
export const ms4Plan: Plan = (sim, rt, ids, at) => {
  const squads = ids('inf_squad');
  const dbg = process.env.MS_DBG4 !== undefined;
  const lavi = ids('mbt_lavi');
  const namer = ids('ifv_namer');
  const snip = ids('sniper_team');
  const at_ = ids('at_team');
  const mortar = ids('mortar_team');
  const medic = ids('inf_medic_squad');
  void rt;
  const tagged = ids('inf_squad').filter((_, k) => k < 0);
  void tagged;
  const fmt = (i: number) => `${typeOf(sim, i).slice(0, 5)}@${pos(sim, i).x.toFixed(0)},${pos(sim, i).y.toFixed(0)}`;
  // squads: the first two are the issued forward pair (tagged), the next two come from the ledger
  const fwd = squads.slice(0, 2);
  const home = squads.slice(2);
  at(0, () => {
    // by the north lane (row 17): the lane between the house blocks at row 23 passes within four tiles of the last cell
    // MS4_STRAIGHT=1 (a report-only reading, never the shipped plan): the forward pair walks straight at the middle crossing, which is how the carry's sign is measured
    sim.queueCommand({ kind: 'move', ids: fwd, ...(process.env.MS4_STRAIGHT ? M(42, 16.5) : M(8.5, 18.5)) });
    // the Lavi's way home passes at the edge of the last cell's reach: if the cell is known (marked in III) it is the first thing the Lavi's gun takes
    sim.queueCommand({ kind: 'attackMove', ids: lavi, ...M(18.5, 16.3) });
    sim.queueCommand({ kind: 'move', ids: namer, ...M(18.5, 38.5) });
    sim.queueCommand({ kind: 'move', ids: snip, ...M(24.5, 4.5) });
    sim.queueCommand({ kind: 'move', ids: [...at_, ...mortar], ...M(44, 20) });
    sim.queueCommand({ kind: 'move', ids: medic, ...M(28, 6) });
    sim.queueCommand({ kind: 'move', ids: home, ...M(28, 17.5) });
  });
  at(7, () => sim.queueCommand({ kind: 'move', ids: lavi, ...M(40.5, 16.5) }));
  if (!process.env.MS4_STRAIGHT) {
    at(9, () => sim.queueCommand({ kind: 'move', ids: fwd, ...M(15, 17.2) }));
    // and on past the crossing to the far east: a squad that stands at the gap is what the probes come for
    at(22, () => sim.queueCommand({ kind: 'move', ids: fwd, ...M(42, 16.5) }));
  }
  at(14, () => sim.queueCommand({ kind: 'move', ids: namer, ...M(18.5, 42) }));
  at(24, () => sim.queueCommand({ kind: 'move', ids: namer, ...M(36, 42.5) }));
  for (let s = 1; s < 500; s++) at(s, () => {
    if (dbg && s <= 12) console.log(`t=${s} ${[...squads, ...lavi, ...namer].map((i) => `${fmt(i)}:${sim.state.alive[i]}:${Math.round(sim.state.hp[i] / 65536)}`).join(' ')}`);
    if (dbg && s % 30 === 0) console.log(`t=${s} foes ${foesIn(sim, [0, 0, 48, 48]).map(fmt).join(' ')} | mine ${[...squads, ...lavi, ...namer, ...snip].filter((i) => sim.state.alive[i] === 1).map(fmt).join(' ')}`);
  });
};
