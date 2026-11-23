// Shared helpers for the Jurf Nadi plans.
import { fx } from '@lions/sim';
import type { Plan } from '../playtest-run';

export const M = (x: number, y: number) => ({ x: fx.from(x), y: fx.from(y) });

type SimOf = Parameters<Plan>[0];

/** A unit's centre, in tiles. */
export const posOf = (sim: SimOf, i: number): { x: number; y: number } => ({ x: Number(sim.state.posX[i]) / 65536, y: Number(sim.state.posY[i]) / 65536 });

/** The living ones of a list. */
export const aliveOf = (sim: SimOf, l: readonly number[]): number[] => l.filter((i) => sim.state.alive[i] === 1);

/** Enemy ids alive on side 1 (wounded fighters excluded) whose centre lies in the rectangle [x, y, w, h], listed in the order of `order` (unit ids first). */
export const foesIn = (sim: SimOf, z: readonly number[], order: readonly string[] = []): number[] => {
  const out: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.side[i] !== 1 || sim.state.alive[i] !== 1) continue;
    const t = sim.unitTypes[sim.state.typeIdx[i]].id;
    if (t.startsWith('wounded')) continue;
    const { x, y } = posOf(sim, i);
    if (x >= z[0] && x < z[0] + z[2] && y >= z[1] && y < z[1] + z[3]) out.push(i);
  }
  const rank = (i: number): number => {
    const k = order.indexOf(sim.unitTypes[sim.state.typeIdx[i]].id);
    return k < 0 ? order.length : k;
  };
  return out.sort((a, b) => rank(a) - rank(b));
};

/** One line per living unit of side 0, 1 or 2 whose id is not excluded, for `JN_DBG` traces. */
export const dbgRows = (sim: SimOf, sides: readonly number[]): string => {
  const rows: string[] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.alive[i] !== 1 || !sides.includes(sim.state.side[i])) continue;
    const p = posOf(sim, i);
    rows.push(`${sim.state.side[i]}:${sim.unitTypes[sim.state.typeIdx[i]].id}#${i}@${p.x.toFixed(1)},${p.y.toFixed(1)}/${Math.round(Number(sim.state.hp[i]) / 65536)}`);
  }
  return rows.join(' ');
};

/** The enemy (side 1) body of `type` standing nearest the point at the moment of the call, or -1. Call it at tick 0, before anything moves. */
export const foeAt = (sim: SimOf, type: string, x: number, y: number): number => {
  let best = -1;
  let bd = Infinity;
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.side[i] !== 1 || sim.state.alive[i] !== 1 || sim.unitTypes[sim.state.typeIdx[i]].id !== type) continue;
    const p = posOf(sim, i);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
};

/** Poll once a second from `from` to `until` and run `fn` once, the first second `cond` holds. */
export const when = (at: Parameters<Plan>[3], from: number, until: number, cond: () => boolean, fn: () => void): void => {
  let done = false;
  for (let t = from; t <= until; t++)
    at(t, () => {
      if (done || !cond()) return;
      done = true;
      fn();
    });
};

/** Walk `who` (a group, led by its first living member) along `pts` one leg at a time: each leg is ordered once the leader stands within `reach` tiles of the last point, polled once a second from `from` to `until`.
 *  `then` runs when the last point is reached. */
export const chain = (
  sim: SimOf,
  at: Parameters<Plan>[3],
  who: () => readonly number[],
  pts: readonly (readonly [number, number])[],
  from: number,
  until: number,
  reach = 1.5,
  then?: () => void,
): void => {
  let k = -1;
  for (let t = from; t <= until; t++)
    at(t, () => {
      if (k >= pts.length - 1) return;
      const live = aliveOf(sim, who());
      if (live.length === 0) return;
      if (k >= 0) {
        const p = posOf(sim, live[0]);
        if (Math.hypot(p.x - pts[k][0], p.y - pts[k][1]) > reach) return;
      }
      k++;
      sim.queueCommand({ kind: 'move', ids: live, ...M(pts[k][0], pts[k][1]) });
      if (k === pts.length - 1) then?.();
    });
};
