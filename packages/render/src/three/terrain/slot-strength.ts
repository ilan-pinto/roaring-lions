/**
 * GH-3187: the strength a ground slot's image is drawn at, from its own `gain` and the tones: the open slot (`sand`) by
 * `openGrain` and the rock slot by `rockGrain`, each by `openImageStrength`'s rule; every other slot at its gain. The rock
 * slot's one strength is the rock top's and the cliff face's alike. The mottle is not asked here: its strength is its own
 * constant.
 *
 * A number the renderer writes into a uniform both ground programs already have; no shader text is here, which is why it
 * is not in `mesh.ts`.
 */
import { openImageStrength } from './mesh';

export function slotImageStrength(slot: string, gain: number, tones: { readonly openGrain?: number; readonly rockGrain?: number }): number {
  if (slot === 'sand') return openImageStrength(gain, tones.openGrain);
  if (slot === 'rock') return openImageStrength(gain, tones.rockGrain);
  return gain;
}
