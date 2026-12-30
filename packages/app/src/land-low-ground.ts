/**
 * GH-3394: `land.ground: "gravel"` (a desert wadi) and `"salt"` (a salt flat), two more grounds of the arid theme. Same ground
 * program as the coast's (`land-ground.ts`), other tones, and the two layers lie on the map's low ground
 * (`packages/render/src/three/terrain/low-ground.ts`).
 *
 * The open ground of both is today's `limestone.3`: a unit out of the bed stands on what it stood on. Palette keys only. `layer1`
 * and `layer2` are mixed in by the ground program at the strengths beside them and are not snapped to the palette, so the greys of
 * `karst` need no `paletteRamps`; the chip tones are drawn as they are, too.
 */
import type { RendererOptions } from '@lions/render';
import type { MapLand } from '@lions/data';

type Tones = RendererOptions['terrainTones'];
export type LowGroundName = 'gravel' | 'salt';

export const LOW_GROUNDS = {
  // Pale silt channels, gravel bars between them that are the open ground's tone under many grey stones, and a broken line of darker
  // soil along both banks (Nahal Paran). No grey paint on a bar: it read as cloud shade, and the units stood out less on it.
  gravel: { open: 'limestone.3', macro: ['limestone.2', 'dust.2'], layer1: 'limestone.7', soil: 0.7, layer2: 'limestone.1', dust: 0.8, flecks: ['karst.2', 'karst.1'], haze: 'limestone.1' },
  // Pale crust in plates (the second fleck tone is the cracks'), a dark damp rim round it, loess between (Sebkha Rharra).
  salt: { open: 'limestone.3', macro: ['limestone.2', 'limestone.4'], layer1: 'limestone.0', soil: 0.65, layer2: 'karst.2', dust: 0.3, flecks: ['limestone.4', 'limestone.2'], haze: 'limestone.1' },
} as const;
/** Lit and shaded rock, the rock top's blocked tone and the dry tufts: the coast's own keys. */
/** The rock MODELS, in the grey the highland's rocks have at Tel Marum and not the arid theme's brown, which reads as basalt. */
export const LOW_ROCK_MODELS = { 'boulder:rock': 'karst.2', 'rock:rock': 'karst.2', 'slab:rock': 'karst.3' } as const;
export const LOW_ROCK = { lit: 'limestone.3', shade: 'limestone.5', top: 'limestone.4', tuft: 'limestone.5' } as const;
/**
 * The wadi's shrubs: `bush` is the chance a tile of the bank holds a group of low cushions, all under 0.7 m, thinned along the
 * channels and out on the plain (`decor-place.ts`). Today's desert bush: we have no tamarisk. No tree or boulder is added.
 */
export const GRAVEL_SCATTER = {
  tree: 'desert_tree', treePlain: 0, treeFoothill: 0, boulderPlain: 0, boulderFoothill: 0, bush: 0.45, chipPlain: 0, chipFoothill: 0, chipCluster: 0, sandKeep: 0,
} as const;
/** The salt flat adds nothing. Both leave out the arid theme's flat sand discs (`sandKeep`), which read as stains on pale ground. */
export const SALT_SCATTER = { ...GRAVEL_SCATTER, bush: 0 } as const;

export function isLowGround(ground: string | undefined): ground is LowGroundName {
  return ground === 'gravel' || ground === 'salt';
}

/** `base` in the wadi's or the salt flat's tones. `tone` resolves a key for the time of day, `step` moves one down its ramp. */
export function lowGroundTones(ground: LowGroundName, base: Tones, land: MapLand, tone: (key: string) => string, step: (key: string, steps: number) => string): Tones {
  const g = LOW_GROUNDS[ground];
  const rockStep = land.rockStep ?? 0;
  return {
    ...base,
    open: tone(g.open),
    macroHue: [tone(g.macro[0]), tone(g.macro[1])],
    earth: tone(g.layer1),
    earthStrength: land.soil ?? g.soil,
    landDust: tone(g.layer2),
    landDustStrength: land.dust ?? g.dust,
    calmScatter: [tone(g.flecks[0]), tone(g.flecks[1])],
    rock: tone(step(LOW_ROCK.shade, rockStep)),
    rockLit: tone(step(LOW_ROCK.lit, rockStep)),
    ...(rockStep > 0 ? { blocked: tone(step(LOW_ROCK.top, rockStep)) } : {}),
    haze: tone(g.haze),
    decorColors: { ...base.decorColors, 'grass:foliage': tone(LOW_ROCK.tuft), ...Object.fromEntries(Object.entries(LOW_ROCK_MODELS).map(([k, v]) => [k, tone(v)])) },
    openScatter: ground === 'gravel' ? GRAVEL_SCATTER : SALT_SCATTER,
    landform: true,
    landFields: true,
    lowGround: ground,
  };
}
