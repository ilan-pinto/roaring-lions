/**
 * GH-3392: `land.ground: "pasture"`, the green hills of Wadi Halam in winter: buff limestone shows through the grass on slopes
 * and crests, darker in its cracks, and the hollows are a fresher green (the Yarmouk valley's limestone side: warm pale stone, dun
 * earth and no red in the photograph on the issue). Grey stone (`karst.1`) was drawn first: a Sarim squad stood out less on it than on
 * today's grass. Same ground program as the other land grounds (`land-ground.ts`), and the open ground keeps the theme's own
 * tone and its own grass image. Where stone and hollows lie: `packages/render/src/three/terrain/pasture.ts`.
 *
 * Palette keys only. The four tones are mixed in by the ground program at the strengths beside them and are not snapped to the
 * palette, so they need no `paletteRamps`: no built tone can snap to them.
 */
import type { RendererOptions } from '@lions/render';

type Tones = RendererOptions['terrainTones'];

export const PASTURE_GROUND = {
  rock: 'limestone.2', rockStrength: 0.8,
  joint: 'limestone.5', jointStrength: 0.4,
  hollow: 'grass.3', hollowStrength: 0.5,
} as const;
/** The loose stones and boulders, well darker than the ground's stone: a boulder stops a vehicle, so it must not be lost on it. */
export const PASTURE_ROCK_MODELS = { 'boulder:rock': 'limestone.6', 'rock:rock': 'limestone.6', 'slab:rock': 'limestone.7' } as const;

/** `base` with the pasture's boulders alone: what a preset whose ground program draws no stone gets. The grass keeps off the
 *  stone, so where no stone is drawn it must not thin, and everything else stays today's. */
export function pastureModelTones(base: Tones, color: (key: string) => string): Tones {
  return { ...base, decorColors: { ...base.decorColors, ...Object.fromEntries(Object.entries(PASTURE_ROCK_MODELS).map(([k, v]) => [k, color(v)])) } };
}

/** `base` with the stone, the hollows and the boulders. */
export function pastureTones(base: Tones, color: (key: string) => string): Tones {
  return {
    ...pastureModelTones(base, color),
    landform: true,
    landFields: true,
    pasture: true,
    landRock: color(PASTURE_GROUND.rock),
    landRockStrength: PASTURE_GROUND.rockStrength,
    landJoint: color(PASTURE_GROUND.joint),
    landJointStrength: PASTURE_GROUND.jointStrength,
    landDust: color(PASTURE_GROUND.hollow),
    landDustStrength: PASTURE_GROUND.hollowStrength,
  };
}
