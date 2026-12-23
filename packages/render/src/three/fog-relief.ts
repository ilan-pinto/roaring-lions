/**
 * GH-3054: the ground the fog of war looks over, read from the sim. The one place that hands `fog.ts` the sim's two sight
 * heights, so the renderer and the versus computer (`fog-tracker.ts`) cannot follow different rules. `fog.ts` itself imports
 * nothing (`view.test.ts` pins that), which is why this is a file of its own.
 */
import { BLOCK_RISE, EYE_HEIGHT, type Sim } from '@lions/sim';
import type { FogRelief } from './fog';

export function fogReliefOf(sim: Pick<Sim, 'elevation'>): FogRelief {
  return { elevation: sim.elevation, eyeHeight: EYE_HEIGHT, blockRise: BLOCK_RISE };
}
