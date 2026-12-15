// Shared helpers for the Mina Sahil plans.
import { fx } from '@lions/sim';
import type { Plan } from '../playtest-run';

export const M = (x: number, y: number) => ({ x: fx.from(x), y: fx.from(y) });

type S = Parameters<Plan>[0];

/** A unit's centre in tiles. */
export const pos = (sim: S, i: number): { x: number; y: number } => ({ x: Number(sim.state.posX[i]) / 65536, y: Number(sim.state.posY[i]) / 65536 });

/** The type id of an entity. */
export const typeOf = (sim: S, i: number): string => sim.unitTypes[sim.state.typeIdx[i]].id;

/** Living, not a wounded man on the ground. */
export const live = (sim: S, l: readonly number[]): number[] => l.filter((i) => sim.state.alive[i] === 1 && !typeOf(sim, i).startsWith('wounded'));

/** Enemy ids alive on side 1 whose centre lies in the rectangle [x, y, w, h], the types in `order` first. */
export const foesIn = (sim: S, z: readonly number[], order: readonly string[] = []): number[] => {
  const out: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.side[i] !== 1 || sim.state.alive[i] !== 1) continue;
    if (typeOf(sim, i).startsWith('wounded')) continue;
    const { x, y } = pos(sim, i);
    if (x >= z[0] && x < z[0] + z[2] && y >= z[1] && y < z[1] + z[3]) out.push(i);
  }
  const rank = (i: number): number => {
    const k = order.indexOf(typeOf(sim, i));
    return k < 0 ? order.length : k;
  };
  return out.sort((a, b) => rank(a) - rank(b));
};

/** A focus-fire helper: each shooter takes the first target of `targets` the sim lets it focus, re-ordered only when it changes. `last` is the caller's memory. */
export const makeFocus = (sim: S, last: Map<number, number>) =>
  (shooters: readonly number[], targets: readonly number[]): boolean => {
    let any = false;
    for (const sh of live(sim, shooters)) {
      const t = targets.find((x) => sim.canFocus(sh, x));
      if (t === undefined) continue;
      any = true;
      if (last.get(sh) !== t) {
        last.set(sh, t);
        sim.queueCommand({ kind: 'attack', ids: [sh], target: t });
      }
    }
    return any;
  };

/** Distance in tiles between two entities. */
export const dist = (sim: S, a: number, b: number): number => {
  const p = pos(sim, a);
  const q = pos(sim, b);
  return Math.hypot(p.x - q.x, p.y - q.y);
};

/** The enemy bodies (side 1, living, not wounded) of the given types, anywhere. */
export const foesOf = (sim: S, types: readonly string[]): number[] => {
  const out: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1 && sim.state.alive[i] === 1 && types.includes(typeOf(sim, i))) out.push(i);
  return out;
};
