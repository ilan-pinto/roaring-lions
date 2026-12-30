// Helpers for the dead-unit reading (GH-3267). `census` counts; `padDead` is the one thing that writes to a sim, in
// this tool's own process, to measure what a dead row costs a tick. Nothing in `packages/sim` changes.
import type { Sim } from '@lions/sim';

export function census(sim: Sim): { spawned: number; alive: number } {
  let alive = 0;
  for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] === 1) alive++;
  return { spawned: sim.entityCount, alive };
}

/** Every unit's state, one entry each: the `from` rows that were there before padding by `k`, then those spawned
 *  since, which sit `k` rows further on. Read before the padding is taken off. */
export function unitsOf(sim: Sim, from: number, k: number): string {
  const st = sim.state;
  const row = (i: number): string => `${st.alive[i]},${st.side[i]},${st.posX[i]},${st.posY[i]},${st.hp[i]},${st.suppression[i]},${st.facing[i]}`;
  const rows: string[] = [];
  for (let i = 0; i < from; i++) rows.push(row(i));
  for (let i = from + k; i < sim.entityCount; i++) rows.push(row(i));
  return rows.join(';');
}

interface Inside {
  count: number;
  capacity: number;
  alive: Uint8Array;
  side: Uint8Array;
  typeIdx: Uint16Array;
}

/**
 * Raise the sim's lifetime count by `k`, so every per-tick loop walks `k` more dead rows. Each row takes the side and
 * type of one of the world's own dead (a loop may read those before it reads `alive`); a row never spawned is zero
 * everywhere else, `alive` included. Returns the undo, which puts those two columns back: `hash()` reads them whole.
 */
export function padDead(sim: Sim, k: number): () => void {
  const s = sim as unknown as Inside;
  const from = s.count;
  if (from + k > s.capacity) throw new Error(`padDead: ${from} + ${k} is past the sim's capacity of ${s.capacity}`);
  const dead: number[] = [];
  for (let i = 0; i < from; i++) if (s.alive[i] === 0) dead.push(i);
  for (let i = 0; i < k; i++) {
    const row = from + i;
    const like = dead.length > 0 ? dead[i % dead.length] : 0;
    s.side[row] = s.side[like];
    s.typeIdx[row] = s.typeIdx[like];
  }
  s.count = from + k;
  return () => {
    s.side.fill(0, from, from + k);
    s.typeIdx.fill(0, from, from + k);
    s.count = from;
  };
}
