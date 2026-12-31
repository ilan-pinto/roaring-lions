/**
 * GH-3393: `land.ground: "valley"`, a wet valley floor and dark, rain-washed rock. Today's wet ground program draws it: other rock
 * tones, and two layers laid into the ground's vertex colours at load on every preset (`landBake`), where the renderer's
 * `terrain/valley-ground.ts` says they lie. No shader, no texture and no model of its own.
 *
 * The willows beside the water stay the wetland's own. In the first capture, at twice as many (0.25 a bank tile), one stood in front
 * of each squad, and the Sarim squad's share of separating pixels was 0.16 against 0.50 today (that build's mud was wider too).
 *
 * Palette keys only. The open ground stays the wetland's `fen.0`: it is 15.82 from the KDF uniform on a floor of 15.6, so it cannot go
 * darker. The dark is in the rock tops and in the silt at the water. Called in the rain alone (`land-ground.ts`).
 */
import type { RendererOptions } from '@lions/render';

type Tones = RendererOptions['terrainTones'];

export const VALLEY_GROUND = {
  /** Wet basalt: the face in shade, the face the light catches, and the flat top. */
  rock: 'karst.4',
  rockLit: 'karst.3',
  rockTop: 'karst.4',
  /** The wet silt at the water (and in the cliffs' joints), and the stones at the water's edge and at a cliff's foot. The silt is a
   *  dark blue grey and no brown: a brown one (`mud.1`, `mud.3`) is close to the Sarim tan and the Lavi's paint, and lost the Sarim
   *  squad up to 0.21 of its separating share at play zoom. */
  mud: 'overcast.4',
  stone: 'karst.2',
  /** The ramp the rock's keys are on, which the wetland's own set does not hold. */
  ramp: 'karst',
  /** The loose rock models, one step darker than the wetland's. */
  models: { 'rock:rock': 'karst.3', 'slab:rock': 'karst.4' },
} as const;
/** How much of the mud and of the stone is mixed over the ground where each lies in full. */
export const VALLEY_MUD_STRENGTH = 0.7;
export const VALLEY_STONE_STRENGTH = 0.75;

export function valleyTones(base: Tones, color: (key: string) => string): Tones {
  const g = VALLEY_GROUND;
  return {
    ...base,
    rock: color(g.rock),
    rockLit: color(g.rockLit),
    blocked: color(g.rockTop),
    earth: color(g.mud),
    earthStrength: VALLEY_MUD_STRENGTH,
    landDust: color(g.stone),
    landDustStrength: VALLEY_STONE_STRENGTH,
    paletteRamps: [...(base.paletteRamps ?? []), g.ramp],
    decorColors: { ...base.decorColors, ...Object.fromEntries(Object.entries(g.models).map(([k, v]) => [k, color(v)])) },
    landFields: true,
    landBake: true,
    valley: true,
  };
}
