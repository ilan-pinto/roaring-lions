// How many hostiles a victory left standing -- the after-action report's
// "N enemy killed · M withdrew" (`after-action.ts`), the honest account of a
// victory that did not mean "nobody is left". No shipped primary is
// `destroy_all`, so most wins leave hostiles standing; the sim ends the mission
// and this line says so rather than letting the player wonder. READ-ONLY over
// sim state (invariant 4): it counts, it never writes.
import { isHostileSide } from '@lions/render';

/** Units hostile to the viewer (the side the player commands, 0 in
 *  single-player) still alive. Civilians are side 2 and never count, nor does a
 *  prisoner still on the field (GH-18): he did not withdraw, he was taken. */
export function livingHostiles(
  state: { side: ArrayLike<number>; alive: ArrayLike<number>; prisoner: ArrayLike<number> },
  count: number,
  viewer = 0
): number {
  let n = 0;
  for (let i = 0; i < count; i++) if (isHostileSide(state.side[i], viewer) && state.alive[i] === 1 && state.prisoner[i] !== 1) n++;
  return n;
}

/** GH-18 B3a: enemies who gave up this mission -- still on the field, sent to the rear, or killed after. The same count
 *  the runtime writes to the campaign's `prisoners.taken`, off the same two columns, so the report and the campaign agree;
 *  and read off the sim rather than tallied from events, so a resumed mission counts the men taken before the save. */
export function prisonersTaken(
  state: { side: ArrayLike<number>; prisoner: ArrayLike<number>; rearSent: ArrayLike<number> },
  count: number,
  viewer = 0
): number {
  let n = 0;
  for (let i = 0; i < count; i++) if (isHostileSide(state.side[i], viewer) && (state.prisoner[i] === 1 || state.rearSent[i] === 1)) n++;
  return n;
}
