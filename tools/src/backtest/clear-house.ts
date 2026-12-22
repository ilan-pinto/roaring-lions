// GH-3058: one attack on a held 2x2 house, measured with the rout-exit switch off, on (exitTile) or on (far side). Used by
// `garrison-probes.ts --rout-exit`; its own module so a test can import it without running that script.
import { Sim, fx, TICKS_PER_SECOND } from '@lions/sim';
import { structures } from '@lions/data';
import { units } from './harness';

const WEST = fx.from(0.5);

export type RoutMode = 0 | 1 | 2;
const SUPP_CAP = fx.from(2); // the sim's own cap (tuning.ts SUPP_CAP, 2.0), as a literal: an oracle takes literals
export interface ClearResult { out: number | null; wiped: number | null; killed: number; defenders: number; pinned: number; broke: number; peakSupp: number }
/** One attacker group `att` (unit ids from `units`, spawned 8 tiles `from` the house) attack-moves onto a 2x2 `house` held
 *  by `n` `def` men. `out`: the tick the last living defender is no longer seated (dead or out), `wiped`: the tick the last is
 *  dead, null if never in `capS`. The attackers get no smoke and no orders but one attack-move, as the #280 raid. */
export function clearHouse(
  att: readonly { id: keyof typeof units; n: number }[], def: keyof typeof units, n: number,
  from: 'west' | 'east', mode: RoutMode, seed: number, capS = 120, dist = 8, forced = false,
  prepare?: (sim: Sim) => void,
): ClearResult {
  const sim = new Sim({ seed, width: 64, height: 64, capacity: 64 });
  if (prepare) prepare(sim);
  else if (mode !== 0) sim.probeRoutExit(mode);
  const house = sim.addStructureType(structures.house as Parameters<typeof sim.addStructureType>[0]);
  const defType = sim.addUnitType(units[def]);
  const tiles = [30 * 64 + 20, 30 * 64 + 21, 31 * 64 + 20, 31 * 64 + 21];
  const s = sim.addStructure(house, tiles);
  const defs = Array.from({ length: n }, (_, k) => sim.spawn(defType, 1, fx.from(23.5), fx.from(30.5 + k), WEST));
  sim.queueCommand({ kind: 'garrison', ids: defs, structure: s });
  for (let k = 0; k < 300 && defs.some((d) => sim.state.garrisonedIn[d] !== s); k++) sim.tick();
  const startX = from === 'west' ? 20.5 - dist : 21.5 + dist;
  const goalX = from === 'west' ? 20.5 : 21.5;
  const atts: number[] = [];
  let row = 0;
  for (const g of att) {
    const t = sim.addUnitType(units[g.id]);
    for (let i = 0; i < g.n; i++) atts.push(sim.spawn(t, 0, fx.from(startX), fx.from(28 + 1.5 * row++)));
  }
  sim.queueCommand({ kind: 'attackMove', ids: atts, x: fx.from(goalX), y: fx.from(31) });
  let out: number | null = null;
  let wiped: number | null = null;
  let pinned = 0;
  let broke = 0;
  let peakSupp = 0;
  const isDef = new Set(defs);
  for (let k = 0; k < capS * TICKS_PER_SECOND; k++) {
    // An indirect arm (`dist` > 8) is given a spotter the probe does not model: it needs a named target. A direct arm is not,
    // because naming the men makes a tank shoot at them (1 % to the house) and stops it levelling the house, a different test.
    // `forced`: the UPPER BOUND, every defender held at the suppression cap while it lives, as if fire could pin a man in a house (it cannot: see `peak supp`).
    if (forced) for (const d of defs) if (sim.state.alive[d] === 1) sim.debugSuppress(d, SUPP_CAP);
    if (dist > 8 && k % 20 === 0) for (const d of defs) if (sim.state.alive[d] === 1) sim.identifyTo(0, d);
    for (const e of sim.tick()) {
      if (e.kind === 'pinned' && isDef.has(e.entity)) pinned++;
      if (e.kind === 'routed' && isDef.has(e.entity)) broke++;
    }
    for (const d of defs) if (sim.state.suppression[d] > peakSupp) peakSupp = sim.state.suppression[d];
    if (out === null && defs.every((d) => sim.state.alive[d] !== 1 || sim.state.garrisonedIn[d] !== s)) out = k + 1;
    if (defs.every((d) => sim.state.alive[d] !== 1)) {
      wiped = k + 1;
      break;
    }
  }
  return { out, wiped, killed: defs.filter((d) => sim.state.alive[d] !== 1).length, defenders: n, pinned, broke, peakSupp: peakSupp / 65536 };
}

