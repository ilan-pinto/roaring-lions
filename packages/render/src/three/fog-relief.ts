/**
 * GH-3054: the ground the fog of war looks over, and (GH-3064) the window a man in a building looks from, read from the sim.
 * The one place that hands `fog.ts` the sim's sight heights and windows, so the renderer and the versus computer (`fog-tracker.ts`) cannot follow different rules. `fog.ts` itself imports
 * nothing (`view.test.ts` pins that), which is why this is a file of its own.
 */
import { BLOCK_RISE, EYE_HEIGHT, fx, type Sim } from '@lions/sim';
import type { FogRelief, FogWindow } from './fog';

export function fogReliefOf(sim: Pick<Sim, 'elevation'>): FogRelief {
  return { elevation: sim.elevation, eyeHeight: EYE_HEIGHT, blockRise: BLOCK_RISE };
}

/** GH-3064: `FogInput.windowOf` for a `Sim`. Which window, how high and how far are all the sim's own answers. */
export function fogWindowOf(sim: Sim): (i: number) => FogWindow | null {
  const st = sim.structures;
  return (i) => {
    const look = sim.lookoutOf(i);
    if (look === null) return null;
    const s = look.structure;
    return {
      sight: fx.toNumber(look.sight),
      lift: look.lift,
      minX: st.minX[s],
      minY: st.minY[s],
      maxX: st.maxX[s],
      maxY: st.maxY[s],
      tileToward: (x, y) => sim.lookoutTile(i, fx.from(x + 0.5), fx.from(y + 0.5)),
    };
  };
}
