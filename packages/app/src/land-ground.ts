/**
 * GH-3187: a map's `land.ground`, the third part of its land block: `"calm"` (this text), `"coast"` (GH-3325, further down), or
 * `"gravel"` and `"salt"` (GH-3394, `land-low-ground.ts`).
 *
 * What the player is to see (the picture the lead approved on Tel Marum): a quiet, less saturated open ground with fine
 * stones where the cobble image was, so a unit stands out from it; weak brown earth at the foot of the cliffs and in the pass;
 * a calm rock top with small earth joints near its edges; and loose stone in a few gravel patches only, the plain between
 * bare.
 *
 * It adds no ground system. On High and Medium it is the shipped terrain2 ground (`terrain2-flag.ts`: the CC0 tiles with
 * height, the soil image, the mottle) with differences that are all data: the open image is terrain2's own fine gravel, the
 * open tone, the macro field's two targets and the earth are the keys below, the soil's tone is soft-edged, and the earth is
 * laid out by the land field (`terrain/land-field.ts`). On Low the ground program is today's, with the same tones, the same
 * flecks and the same layout of loose stone and shrubs, and no new texture: the earth at the cliffs' feet is not drawn there.
 * The coast's field soil and house dust are, baked into the ground's vertex colours at load (`TerrainTones.landBake`).
 * A rain map keeps today's wet ground whole (terrain2 has no wetland tiles); `&terrain2=0` draws the Low ground on any preset,
 * which is the A/B switch for the program's cost.
 *
 * Dusk. The dusk light is not touched. Under `limestone.6` the dusk ground measured 1.6 times today's luminance, which took
 * the step between a unit and the ground under it from today's +4.1 to -1.9 L* for the Lavi. So at dusk, and only then,
 * each of the land's own tones is `CALM_GROUND_DUSK_STEPS` further down its own ramp: the open ground is `limestone.7`, the
 * lightness of the theme's own `dust.5`. A tone between two palette steps cannot be drawn (the ground build snaps every tone
 * to the nearest palette colour), so "a step darker" is the ramp's next key.
 *
 * Keyed on the map's block and on nothing else: no map id, no theme id (the data gate says which themes may carry which
 * ground, `tools/validate_land.mjs`: `calm` the highland, `coast` the arid plain, GH-3325 below). A map without `land.ground`
 * is handed back the SAME options object, so its boot is today's to the bit. Presentation only: nothing here reaches the sim.
 */
import { resolveTimeOfDay, sunDirectionFor, TIME_OF_DAY_PRESETS, type RendererOptions } from '@lions/render';
import { palette, paletteColor, type ParsedMap } from '@lions/data';
import { FLAG_OFF_VALUES } from './sandbox-help';
import { isLowGround, lowGroundTones } from './land-low-ground';
import { applyTerrain2, TERRAIN2_CANDIDATE_PRESETS } from './terrain2-flag';
import { ORCHARD_GROVE } from './terrain-themes';

/** The open image, a file terrain2 already ships (`T2_ALBEDOS`). */
export const CALM_GROUND_TILE = 'gravelly_sand';
/** The open tone (the highland's own `dust.5` is darker and more saturated), and the macro field's bright and dark targets. */
export const CALM_GROUND_OPEN = 'limestone.6';
export const CALM_GROUND_MACRO: readonly [string, string] = ['karst.1', 'mud.0'];
/** The earth is brown, never the hills' red earth (`terracotta.1` at a third of its weight read as a stain in a real frame).
 *  On `limestone.6` `mud.0` is the ground's own lightness and would not show, so it is the next step down its ramp. */
export const CALM_GROUND_EARTH = 'mud.1';
/** The flecks' two tones, `[darker, lighter]`: one step down and one step up the open tone's own ramp. */
export const CALM_GROUND_FLECKS: readonly [string, string] = ['limestone.7', 'limestone.5'];
/**
 * GH-3389: the worn paths on the calm ground (the lead approved it on 31 Dec 2026). The decal's own `limestone.4` is two steps
 * paler than this open ground at a tenth of its weight, and on real frames it could not be told from no path at all. Two steps
 * paler still reads as a faint track, at the same strength (`WEAR_ALPHA`). Dusk keeps this very key: stepped down like the
 * tones above, the path would be lost again.
 */
export const CALM_GROUND_WEAR = 'limestone.2';
/** At dusk every key above but the worn paths' is this many steps further down its ramp (darker). The one number of the dusk land. */
export const CALM_GROUND_DUSK_STEPS = 1;
export const CALM_GROUND_DUSK = 'dusk';

/**
 * `key` moved `steps` down its ramp: `limestone.6` and 1 give `limestone.7`. A ramp ends, and the step stops at its last
 * key (and at its first): one step down from `terracotta.2`, the darkest of three, is `terracotta.2`. Past the end there
 * is no colour, and the palette answers its missing-key magenta for one, which is what every coast map's field soil was
 * at dusk (RL Mac's finding, 30 Dec 2026). A key that is on no ramp is stepped as before.
 */
export function rampStep(key: string, steps: number): string {
  const dot = key.lastIndexOf('.');
  const band = key.slice(0, dot);
  const at = Number(key.slice(dot + 1)) + steps;
  const ramps = palette.ramps as Readonly<Record<string, { readonly colors: readonly string[] }>>;
  const last = Object.hasOwn(ramps, band) ? (ramps[band] as { readonly colors: readonly string[] }).colors.length - 1 : null;
  return `${band}.${last === null ? at : Math.min(Math.max(at, 0), last)}`;
}

/**
 * How hard today's open-ground image is driven under the calm colours, where the calm ground is drawn on today's ground
 * program (the Low preset, and `&terrain2=0`): half. At full strength the highland image under these colours read as
 * cobbled paving, worse than today's ground (the manager, from the pictures of 27 Dec 2026: fine contrast 15.0 against the
 * calm ground's 7.9 and today's 9.1 on tel_marum). The deviation is linear in the strength, so half is the calm level.
 */
export const CALM_GROUND_PLAIN_GRAIN = 0.5;
/**
 * The same for the rock image, there and only there. The tops of the cut cliffs are wide and flat, and today's highland
 * rock image at full strength drew them as laid flagstones (the pictures of 27 Dec 2026: most of the frame on
 * tel_marum_3). The cliff's face draws the same image at the same strength; its joints are in its shape, not in its image.
 */
export const CALM_GROUND_PLAIN_ROCK_GRAIN = 0.5;

/**
 * GH-3325: a map's `land.ground: "coast"`, the calm ground of the sandy southern coastal plain (the lead approved it on
 * Beit Sahwan on 28 Dec 2026, GH-3248). It is the same program as the calm ground above, with its own keys:
 *  - pale sand (`sand.0`: `limestone.2` and `limestone.3` half and half, a palette entry of its own because the ground
 *    build snaps every tone to the palette, and `limestone.2` alone drew near white and read as snow or salt);
 *  - a slow drift towards `limestone.2` and the ochre `dust.1`, the arid ground's own pair;
 *  - red-brown field soil (hamra) in large soft patches outside the built-up ground, at `COAST_EARTH_STRENGTH`
 *    (`terracotta.1` read salmon-pink);
 *  - grey concrete dust within two tiles of a building, at `COAST_DUST_STRENGTH` (at 0.5 it did not read);
 *  - buff kurkar, `limestone.3` lit and `limestone.5` in shade (the ochre `dust.1` / `dust.3` read as clay);
 *  - straw-dry grass tufts and a paler haze;
 *  - the map's own edge in the sand's tone and not the rock's.
 * The field soil and the dust are laid out by the land field (`TerrainTones.landFields`), and today's trees stay where
 * they stand. The data gate allows this value on arid maps only (`tools/validate_land.mjs`); nothing here reads a theme.
 */
export const COAST_GROUND = {
  open: 'sand.0',
  macro: ['limestone.2', 'dust.1'],
  earth: 'terracotta.2',
  flecks: ['limestone.4', 'limestone.2'],
  dust: 'karst.1',
  rockLit: 'limestone.3',
  rock: 'limestone.5',
  // The arid theme's own blocked tone, named here for `land.rock_step` alone (GH-3390): a rock top is drawn in the blocked tone
  // lifted toward the lit rock and snapped to the palette, so it moves a step only when both keys do.
  rockTop: 'limestone.4',
  tuft: 'limestone.5',
  haze: 'limestone.1',
} as const;
/**
 * GH-3390: a bank's sides where they are turned from the sun, on a map that darkens its rock (`land.rock_step`). The sky's light
 * alone reaches them, and in the darkened stone they drew near black by day: L* 5 of 100 on Deir Amun III, against 24 before the
 * land block. `dust.0` is the palette's lightest warm key. The sky is blue, and the pale limestones, a little brighter, came
 * out slate grey beside the brown rock. At a low sun the rock's top is dim itself and its sides were no darker than before the
 * block: with `dust.0` a side stood as bright as the top (21 and 23 at dawn on I), so those hours take a small lift.
 */
export const ROCK_SHADE = { dawn: 'dust.3', day: 'dust.0', dusk: 'dust.3' } as const;
/** The sand's own palette ramp, which the coast ground names so that the ground build may snap to it (`theme_only`). */
export const COAST_GROUND_RAMP = 'sand';
/**
 * The sand at dusk. `sand` has one entry, so it has no next step down: the dusk sand is `limestone.3`, the darker of the two
 * keys the sand was mixed from. `limestone.4` drew the ground 31% darker than the arid ground it replaces, which cost the
 * olive vehicles; this one is 5 to 8% darker (Beit Sahwan II and IV). Every other coast key steps down its own ramp.
 */
export const COAST_GROUND_OPEN_DUSK = 'limestone.3';
/**
 * How strongly the field soil and the dust are mixed over the sand, where the map's block does not say (GH-3390: `land.soil`,
 * `land.dust`). These two are the Beit Sahwan ground the lead approved. `land.rock_step` moves the kurkar down its ramp:
 * the lit key, the shaded key and the blocked tone the rock top is lifted from, all three, because the top is drawn as the
 * blocked tone 0.4 of the way to the lit rock, snapped to the palette, and stays where it was unless both move. On
 * `deir_amun_3` the bank's top is 279 blocked tiles; at step 0 it is `limestone.4` and measured 3.4 to 10.9 L* under the
 * open ground in a real frame (20 to 24 before the land block), which read as ground a unit could be sent onto. At step 1
 * it is `limestone.5`.
 */
export const COAST_EARTH_STRENGTH = 0.55;
/**
 * GH-3389: an olive basin's earth, one step over the land program's own 0.55 (the renderer's `LAND_EARTH_TONE`). At 0.55 a
 * grove's tilled floor was a faint stain at zoom 0.6 and the grove read as trees on open ground (the pictures of
 * 30 Dec 2026). The tone stays the calm ground's brown. It is the map's one earth strength, so the earth at a cliff's foot
 * and in a pass takes the same step.
 */
export const ORCHARD_EARTH_STRENGTH = 0.7;
export const COAST_DUST_STRENGTH = 0.85;

export { ORCHARD_GROVE } from './terrain-themes';

export interface LandGroundChoice {
  readonly options: RendererOptions;
  /** What was drawn: the land program (High, Medium), today's program with the calm tones, or nothing of it. */
  readonly ground: 'land' | 'tones' | 'none';
  readonly warning?: string;
}

/**
 * `options` with the calm ground a map's `land.ground` asks for. `at.preset` is the player's quality preset and
 * `at.timeOfDay` the one the boot resolved; `params` is read for `&terrain2=0` alone.
 */
export function withLandGround(
  options: RendererOptions,
  map: Pick<ParsedMap, 'land'> & Partial<Pick<ParsedMap, 'grove'>>,
  at: { preset: string; timeOfDay?: string },
  params: URLSearchParams = new URLSearchParams(),
  color: (key: string) => string = paletteColor
): LandGroundChoice {
  const asked = map.land?.ground;
  if (asked !== 'calm' && asked !== 'coast' && !isLowGround(asked)) return { options, ground: 'none' };
  if (options.weather === 'rain') return { options, ground: 'none', warning: 'land.ground: a rain map keeps its wet ground' };
  const dusk = at.timeOfDay === CALM_GROUND_DUSK;
  const tone = (key: string): string => color(dusk ? rampStep(key, CALM_GROUND_DUSK_STEPS) : key);
  const coast = asked === 'coast';
  const orchard = !coast && map.grove === ORCHARD_GROVE;
  // GH-3390: the plain's own mix, a town at a time. A map that names none of the three draws the constants, to the bit.
  const rockStep = map.land?.rockStep ?? 0;
  const hour = resolveTimeOfDay(at.timeOfDay as RendererOptions['timeOfDay']);
  const shade = rockStep > 0 ? { rockShade: { tone: color(ROCK_SHADE[hour]), sun: sunDirectionFor(TIME_OF_DAY_PRESETS[hour]) } } : {};
  const tones = isLowGround(asked)
    ? { ...lowGroundTones(asked, options.terrainTones, map.land ?? {}, tone, rampStep), ...shade }
    : coast
    ? {
        ...options.terrainTones,
        open: color(dusk ? COAST_GROUND_OPEN_DUSK : COAST_GROUND.open),
        // The sand is on a ramp of its own that no theme's shared set holds: unnamed, the ground build snaps it to limestone.2.
        paletteRamps: [...(options.terrainTones.paletteRamps ?? []), COAST_GROUND_RAMP],
        macroHue: [tone(COAST_GROUND.macro[0]), tone(COAST_GROUND.macro[1])] as [string, string],
        earth: tone(COAST_GROUND.earth),
        calmScatter: [tone(COAST_GROUND.flecks[0]), tone(COAST_GROUND.flecks[1])] as const,
        rock: tone(rampStep(COAST_GROUND.rock, rockStep)),
        rockLit: tone(rampStep(COAST_GROUND.rockLit, rockStep)),
        // Not at step 0, and never stepped again at dusk: a map that names no step keeps its theme's own blocked tone.
        ...(rockStep > 0 ? { blocked: color(rampStep(COAST_GROUND.rockTop, rockStep)) } : {}),
        ...shade,
        haze: tone(COAST_GROUND.haze),
        decorColors: { ...options.terrainTones.decorColors, 'grass:foliage': tone(COAST_GROUND.tuft) },
        landform: true as const,
        landFields: true as const,
        // GH-3325: a map may weaken its own field soil (`land.soil`); the dusk soil over dusk sand read as shadow.
        earthStrength: map.land?.soil ?? COAST_EARTH_STRENGTH,
        landDust: tone(COAST_GROUND.dust),
        landDustStrength: map.land?.dust ?? COAST_DUST_STRENGTH,
      }
    : {
        ...options.terrainTones,
        open: tone(CALM_GROUND_OPEN),
        macroHue: [tone(CALM_GROUND_MACRO[0]), tone(CALM_GROUND_MACRO[1])] as [string, string],
        earth: tone(CALM_GROUND_EARTH),
        calmScatter: [tone(CALM_GROUND_FLECKS[0]), tone(CALM_GROUND_FLECKS[1])] as const,
        wear: color(CALM_GROUND_WEAR),
        landform: true as const,
      };
  const off = params.get('terrain2');
  const program = TERRAIN2_CANDIDATE_PRESETS.includes(at.preset) && !(off !== null && FLAG_OFF_VALUES.includes(off));
  const plain = {
    ...tones,
    openGrain: CALM_GROUND_PLAIN_GRAIN,
    rockGrain: CALM_GROUND_PLAIN_ROCK_GRAIN,
    // GH-3325: today's program does not read the land field, so the coast's soil and dust go into the vertex colours.
    ...(coast ? { landBake: true as const } : {}),
  };
  if (!program) return { options: { ...options, terrainTones: plain }, ground: 'tones' };
  const t2 = applyTerrain2(options);
  const m = /^(.*\/)([a-z0-9_]+)\.jpg$/.exec(options.groundTextureUrl ?? '');
  if (t2.options.terrain2 !== true || m === null) {
    return { options: { ...options, terrainTones: plain }, ground: 'tones', warning: `land.ground: ${t2.warning ?? 'the ground texture directory could not be read'}; drawing the calm tones on today's ground` };
  }
  // The land program draws its earth with the grain of the ground it lies on and reads no earth image (the renderer's
  // `terrain2BlendGlsl`, splice 6), so the land ground hands the renderer none to fetch.
  // The same for cover scrub and a grove's floor (splice 7): both take the open ground's grain. The knoll's image stays: it
  // is the road's grain too.
  const land = { ...t2.options };
  delete land.soilTextureUrl;
  delete land.scrubTextureUrl;
  delete land.groveTextureUrl;
  return {
    options: {
      ...land,
      // terrain2's own image, which carries height, so a rock top's earth lies in the rock's joints.
      groundTextureUrl: `${m[1] as string}t2/${CALM_GROUND_TILE}.png`,
      // GH-3389: an olive basin's groves stand on tilled earth. Keyed on the map's own `grove` key, and set here alone,
      // where the land program is drawn: today's program has a grove floor image of its own and reads no land field.
      terrainTones: { ...tones, soilSoft: true as const, ...(orchard ? { landOrchard: true as const, earthStrength: ORCHARD_EARTH_STRENGTH } : {}) },
    },
    ground: 'land',
  };
}
