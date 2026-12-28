/**
 * GH-3187: a map's `land.ground: "calm"`, the third part of its land block.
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
 * A rain map keeps today's wet ground whole (terrain2 has no wetland tiles); `&terrain2=0` draws the Low ground on any preset,
 * which is the A/B switch for the program's cost.
 *
 * Dusk. The dusk light is not touched. Under `limestone.6` the dusk ground measured 1.6 times today's luminance, which took
 * the step between a unit and the ground under it from today's +4.1 to -1.9 L* for the Lavi. So at dusk, and only then,
 * each of the land's own tones is `CALM_GROUND_DUSK_STEPS` further down its own ramp: the open ground is `limestone.7`, the
 * lightness of the theme's own `dust.5`. A tone between two palette steps cannot be drawn (the ground build snaps every tone
 * to the nearest palette colour), so "a step darker" is the ramp's next key.
 *
 * Keyed on the map's block and on nothing else: no map id, no theme id (the data gate allows the block on highland maps only,
 * `tools/validate_land.mjs`). A map without `land.ground` is handed back the SAME options object, so its boot is today's to
 * the bit. Presentation only: nothing here reaches the sim.
 */
import type { RendererOptions } from '@lions/render';
import { paletteColor, type ParsedMap } from '@lions/data';
import { FLAG_OFF_VALUES } from './sandbox-help';
import { applyTerrain2, TERRAIN2_CANDIDATE_PRESETS } from './terrain2-flag';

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
/** A rib of rock's faces (`TerrainTones.ribFace`): two steps up the open tone's own ramp, the ground as the sun lights it. */
export const CALM_GROUND_RIB_FACE = 'limestone.4';
/** At dusk every key above is this many steps further down its ramp (darker). The one number of the dusk land. */
export const CALM_GROUND_DUSK_STEPS = 1;
export const CALM_GROUND_DUSK = 'dusk';

/** `key` moved `steps` down its ramp: `limestone.6` and 1 give `limestone.7`. */
export function rampStep(key: string, steps: number): string {
  const dot = key.lastIndexOf('.');
  return `${key.slice(0, dot)}.${Number(key.slice(dot + 1)) + steps}`;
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
 * GH-3248, a MOCK for the lead (nothing here ships): the calm ground of the sandy southern coastal plain, drawn on an ARID
 * map that carries the block (the mock branch lets `beit_sahwan_outskirts` and `beit_sahwan_2` carry one). Keys the manager
 * accepted on 28 Dec 2026, all existing palette keys: pale sand, its slow drift, red-brown field soil (hamra) in soft
 * patches at `earthStrength`, grey concrete dust within two tiles of a building at `dustStrength`, buff kurkar (lit top,
 * face and shade), straw-dry grass tufts, and a paler haze. `&hamra=<0..1>` (sandbox pictures only) sets the field soil's
 * strength, so the fall-back `COAST_EARTH_STRENGTH_FALLBACK` can be shot beside it.
 * A shipping version would not key on the theme: it would be a `land.ground` value of its own.
 */
/**
 * ROUND 2 (the manager on run 12's pictures, 28 Dec 2026):
 *  - the sand darker and warmer, between today's and round 1's: `limestone.2` drew near white and read as snow or salt,
 *    and the next key, `limestone.3`, is today's own and draws a little under today's on this program (the palette has no
 *    key between the two). So the sand is the two keys mixed half and half (`open` is a pair): a NEW VALUE, for the lead
 *    as a number with the picture, never a palette key. `&sand=3` (sandbox pictures only) draws `limestone.3` alone and
 *    `&sand=2` round 1's `limestone.2`, so the choice can be shot side by side. RUN 13 FOUND: the ground snaps every
 *    colour to the palette, so the mix drew as plain `limestone.2`, and `limestone.3` draws as bright as today's sand
 *    (L* 69.5 against 69.1). The mix now rides in `paletteExtra` so that it is drawn. The slow drift pulls the hue towards
 *    `limestone.2` and the ochre `dust.1`, the renderer's own default pair, where round 1 pulled towards two pale buffs;
 *  - the kurkar `limestone.3` lit and `limestone.5` in shade (the ochre `dust.1` / `dust.3` read as clay), and
 *    `beit_sahwan_2` cuts its cliffs;
 *  - the field soil `terracotta.2` at 0.55: darker and browner (`terracotta.1` at 0.7 and at 0.55 read salmon-pink);
 *  - the dust at 0.85 (at 0.5 it did not read at all);
 *  - the map's own edge takes the sand's tone, not the rock's (`edge`).
 */
export const COAST_GROUND = {
  open: ['limestone.2', 'limestone.3'],
  macro: ['limestone.2', 'dust.1'],
  earth: 'terracotta.2',
  flecks: ['limestone.4', 'limestone.2'],
  dust: 'karst.1',
  rockLit: 'limestone.3',
  rock: 'limestone.5',
  tuft: 'limestone.5',
  haze: 'limestone.1',
} as const;
export const COAST_EARTH_STRENGTH = 0.55;
/** Round 1's strength, kept so `&hamra=0.7` names what was shot then. */
export const COAST_EARTH_STRENGTH_ROUND_1 = 0.7;
export const COAST_DUST_STRENGTH = 0.85;
export const COAST_THEME = 'arid';

/** Two resolved colours mixed half and half, channel by channel as written (GH-3248, the mock's sand). */
export function mixHex(a: string, b: string): string {
  const at = (hex: string, i: number): number => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2].map((i) => Math.round((at(a, i) + at(b, i)) / 2).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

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
  map: Pick<ParsedMap, 'land'> & { terrain?: ParsedMap['terrain'] },
  at: { preset: string; timeOfDay?: string },
  params: URLSearchParams = new URLSearchParams(),
  color: (key: string) => string = paletteColor
): LandGroundChoice {
  if (map.land?.ground !== 'calm') return { options, ground: 'none' };
  if (options.weather === 'rain') return { options, ground: 'none', warning: 'land.ground: a rain map keeps its wet ground' };
  const dusk = at.timeOfDay === CALM_GROUND_DUSK;
  const tone = (key: string): string => color(dusk ? rampStep(key, CALM_GROUND_DUSK_STEPS) : key);
  const coast = map.terrain === COAST_THEME;
  const hamra = Number(params.get('hamra') ?? Number.NaN);
  const sand = params.get('sand');
  const coastMixed = sand !== '2' && sand !== '3';
  const coastOpen = sand === '2' ? tone(COAST_GROUND.open[0]) : sand === '3' ? tone(COAST_GROUND.open[1]) : mixHex(tone(COAST_GROUND.open[0]), tone(COAST_GROUND.open[1]));
  const tones = coast
    ? {
        ...options.terrainTones,
        open: coastOpen,
        // The mix is no palette colour: without this the ground snaps it to limestone.2 (run 13 drew exactly round 1's sand).
        ...(coastMixed ? { paletteExtra: [coastOpen] } : {}),
        macroHue: [tone(COAST_GROUND.macro[0]), tone(COAST_GROUND.macro[1])] as [string, string],
        earth: tone(COAST_GROUND.earth),
        calmScatter: [tone(COAST_GROUND.flecks[0]), tone(COAST_GROUND.flecks[1])] as const,
        rock: tone(COAST_GROUND.rock),
        rockLit: tone(COAST_GROUND.rockLit),
        haze: tone(COAST_GROUND.haze),
        decorColors: { ...options.terrainTones.decorColors, 'grass:foliage': tone(COAST_GROUND.tuft) },
        landform: true as const,
        landFields: true as const,
        earthStrength: hamra >= 0 && hamra <= 1 ? hamra : COAST_EARTH_STRENGTH,
        landDust: tone(COAST_GROUND.dust),
        landDustStrength: COAST_DUST_STRENGTH,
      }
    : {
        ...options.terrainTones,
        open: tone(CALM_GROUND_OPEN),
        macroHue: [tone(CALM_GROUND_MACRO[0]), tone(CALM_GROUND_MACRO[1])] as [string, string],
        earth: tone(CALM_GROUND_EARTH),
        calmScatter: [tone(CALM_GROUND_FLECKS[0]), tone(CALM_GROUND_FLECKS[1])] as const,
        ribFace: tone(CALM_GROUND_RIB_FACE),
        landform: true as const,
      };
  const off = params.get('terrain2');
  const program = TERRAIN2_CANDIDATE_PRESETS.includes(at.preset) && !(off !== null && FLAG_OFF_VALUES.includes(off));
  const plain = { ...tones, openGrain: CALM_GROUND_PLAIN_GRAIN, rockGrain: CALM_GROUND_PLAIN_ROCK_GRAIN };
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
      terrainTones: { ...tones, soilSoft: true as const },
    },
    ground: 'land',
  };
}
