/**
 * MOCK (GH-3187, the lead: "Yes, mock it first"): three sandbox switches for a before-and-after of the land, each on its own.
 *
 *   &cliffs      a `^` cliff edge as broken limestone blocks on shared beds, with collapsed stretches and stone fans at
 *                their foot (`terrain/cliff.ts`)
 *   &calmground  a less saturated open ground with fine stones in place of the cobble image, brown earth at the foot of a
 *                cliff and in a pass, and a rock top with earth in the joints near its edge (`terrain/land-field.ts`)
 *   &clumps      grass and low cushion shrubs gathered at cliff feet, benches and boulder fields (`terrain/clumps.ts`); and
 *                what else stands on the open ground: olives in loose groups on the plain where the highland had single
 *                cedars, a clump of evergreen bush for a tree at the foot of relief, low rounded stones in a group for a
 *                pointed outcrop, and loose stone in a few gravel patches only
 *
 * Sandbox only, like `&antitile`: a mission never reads them, so no mission, score or outcome can depend on one. Presentation
 * only: the sim's mask, elevation and sight are what they were, and the map file is untouched. Absent, each hands back the SAME
 * options object, so a boot without them is today's to the bit.
 *
 * `&calmground` adds no ground system. It is the shipped terrain2 ground (`terrain2-flag.ts`: the CC0 tiles with height, the
 * soil image, the mottle) switched on for a highland map, with differences that are all data: the open image is terrain2's
 * own fine gravel, the open tone is `limestone.6` where the theme has `dust.5`, the macro field's dark target is `mud.0`,
 * and the earth is `mud.1`, laid out by the land field in place of the macro field's patches. The stone flecks are halved
 * and kept one palette step from the ground (`calmScatter`), and lie in gravel only. The GH-1226 height blend keys are not
 * touched. It needs terrain2, so the `low` preset and a rain map draw today's ground.
 *
 * Its history. Round 1 (`limestone.5`, soil in the macro field's patches) was the lead's "better than the original but
 * still needs improvement". Round 2 laid the ground out in broad areas (red earth, pale rises, grey stone beside a cliff);
 * the real frame read the red as a stain and the pale tone cost the Sarim units their step at dusk. Round 3 is the
 * manager's list: round 1's sand a step darker, no pale tone, weak brown earth at the cliffs' feet and in the pass only.
 * A tone between two palette steps cannot be drawn: the ground build snaps every tone to the nearest palette colour
 * (`quantisePalette`), so "a step darker" is the ramp's next key.
 *
 * Round 4, dusk. The dusk light is not touched. Run 5 measured the dusk ground under `limestone.6` at 1.6 times today's
 * luminance, which took the step between a unit and the ground under it from today's +4.1 to -1.9 L* for the Lavi. So at
 * dusk, and only then, each of the land's own tones is `CALM_GROUND_DUSK_STEPS` further down its own ramp: the open ground
 * is `limestone.7`, the lightness of today's `dust.5`. The time of day is the one the boot already resolved (`timeOfDayOf`).
 */
import type { RendererOptions } from '@lions/render';
import { paletteColor } from '@lions/data';
import { FLAG_OFF_VALUES } from './sandbox-help';
import { applyTerrain2, TERRAIN2_CANDIDATE_PRESETS } from './terrain2-flag';

/** The three switches, as their URL names. */
export const LAND_MOCK_FLAGS = ['cliffs', 'calmground', 'clumps'] as const;
export type LandMockFlag = (typeof LAND_MOCK_FLAGS)[number];

/** `&cliffs`: the decor tint a loose slab draws with, and the key it takes: the highland plateau's own top (`karst.2`), where
 *  the theme's `karst.3` is a step darker than the rock it lies on. */
export const CLIFF_SLAB_ROLE = 'slab:rock';
export const CLIFF_SLAB_KEY = 'karst.2';
export const CLIFF_SLAB_THEME = 'highland';
/** `&clumps`: on the highland a single tree on the open ground is an olive (`tree`), a model the game ships, and no cedar:
 *  cedars grow above about 1,200 m on Mount Lebanon, and Tel Marum stands for hills of 300 to 900 m. */
export const CLUMP_TREE_THEME = 'highland';
export const CLUMP_TREE = 'tree';
/** The theme `&calmground` is drawn for: the Sur highland (Tel Marum). Any other theme keeps its ground. */
export const CALM_GROUND_THEME = 'highland';
/** `&calmground`'s open image, a file terrain2 already ships (`T2_ALBEDOS`). */
export const CALM_GROUND_TILE = 'gravelly_sand';
/** `&calmground`'s palette keys: the open tone, the macro field's bright and dark targets, and the earth's tone. The open
 *  tone is one step down its ramp from round 1's `limestone.5` (round 3, the manager: "a step darker in the open"; the
 *  theme's own `dust.5` is darker again). */
export const CALM_GROUND_OPEN = 'limestone.6';
export const CALM_GROUND_MACRO: readonly [string, string] = ['karst.1', 'mud.0'];
/** The earth is brown, never the hills' red earth (`terracotta.1` at a third of its weight read as a stain in the real
 *  frame). On `limestone.6` round 1's `mud.0` is the same lightness as the ground and would not show, so it is the next step
 *  down its ramp, mixed in weakly (`LAND_EARTH_TONE`) at a cliff's foot and in a pass, and at `LAND_JOINT_TONE` in a rock
 *  top's joints. */
export const CALM_GROUND_EARTH = 'mud.1';
/** The calm flecks' two tones, `[darker, lighter]`: one step down and one step up the open tone's own ramp. */
export const CALM_GROUND_FLECKS: readonly [string, string] = ['limestone.7', 'limestone.5'];
/** At dusk every key above is this many steps further down its ramp (darker). The one number of the dusk land. */
export const CALM_GROUND_DUSK_STEPS = 1;
export const CALM_GROUND_DUSK = 'dusk';

/** `key` moved `steps` down its ramp: `limestone.6` and 1 give `limestone.7`. */
export function rampStep(key: string, steps: number): string {
  const dot = key.lastIndexOf('.');
  return `${key.slice(0, dot)}.${Number(key.slice(dot + 1)) + steps}`;
}
export interface LandMockChoice {
  readonly options: RendererOptions;
  readonly on: readonly LandMockFlag[];
  readonly warnings: readonly string[];
}

/**
 * The decor models the mock places that the map's own plan would not fetch (`decorFamiliesFor` reads the theme's own tree).
 * Run 6's finding: the highland plans its cedar, so the olive's model was never fetched, and a family with no model loses its
 * objects without a word (`buildDecorMesh`). The mock's trees were on no frame of rounds 3 and 4 until this was read.
 */
export function landMockDecor(on: readonly LandMockFlag[], theme: string): readonly (typeof CLUMP_TREE)[] {
  return on.includes('clumps') && theme === CLUMP_TREE_THEME ? [CLUMP_TREE] : [];
}

function asked(params: URLSearchParams, name: LandMockFlag): boolean {
  const raw = params.get(name);
  return raw !== null && !FLAG_OFF_VALUES.includes(raw);
}

function calmGround(options: RendererOptions, color: (key: string) => string, dusk: boolean): { options: RendererOptions; warning?: string } {
  const tone = (key: string): string => color(dusk ? rampStep(key, CALM_GROUND_DUSK_STEPS) : key);
  const t2 = applyTerrain2(options);
  if (t2.options.terrain2 !== true) return { options, warning: t2.warning ?? '&calmground needs terrain2; ignored' };
  const m = /^(.*\/)([a-z0-9_]+)\.jpg$/.exec(options.groundTextureUrl ?? '');
  if (m === null) return { options, warning: '&calmground could not read the ground texture directory; ignored' };
  return {
    options: {
      ...t2.options,
      // The rock is terrain2's own image, which carries height, so a rock top's earth lies in the rock's joints.
      groundTextureUrl: `${m[1] as string}t2/${CALM_GROUND_TILE}.png`,
      terrainTones: {
        ...options.terrainTones,
        open: tone(CALM_GROUND_OPEN),
        macroHue: [tone(CALM_GROUND_MACRO[0]), tone(CALM_GROUND_MACRO[1])],
        earth: tone(CALM_GROUND_EARTH),
        calmScatter: [tone(CALM_GROUND_FLECKS[0]), tone(CALM_GROUND_FLECKS[1])],
        soilSoft: true,
        landform: true,
      },
    },
  };
}

export function withLandMock(
  options: RendererOptions,
  params: URLSearchParams,
  inSandbox: boolean,
  candidate: { theme: string; preset: string; timeOfDay?: string },
  color: (key: string) => string = paletteColor
): LandMockChoice {
  const wanted = LAND_MOCK_FLAGS.filter((f) => asked(params, f));
  if (wanted.length === 0) return { options, on: [], warnings: [] };
  if (!inSandbox) return { options, on: [], warnings: [`&${wanted.join(', &')}: the land mock is sandbox-only; a mission draws today's land`] };
  const warnings: string[] = [];
  const on: LandMockFlag[] = [];
  let out = options;
  if (wanted.includes('calmground')) {
    if (candidate.theme !== CALM_GROUND_THEME) warnings.push(`&calmground is drawn for the ${CALM_GROUND_THEME} theme only; this map keeps its ground`);
    else if (!TERRAIN2_CANDIDATE_PRESETS.includes(candidate.preset)) warnings.push('&calmground needs the High or Medium preset; Low draws today\'s ground');
    else {
      const calm = calmGround(out, color, candidate.timeOfDay === CALM_GROUND_DUSK);
      if (calm.warning !== undefined) warnings.push(calm.warning);
      else {
        out = calm.options;
        on.push('calmground');
      }
    }
  }
  const cliffs = wanted.includes('cliffs');
  const clumps = wanted.includes('clumps');
  if (cliffs || clumps) {
    out = { ...out, terrainTones: { ...out.terrainTones, ...(cliffs ? { cliffs: true as const } : {}), ...(clumps ? { clumps: true as const } : {}) } };
    // A loose slab is the plateau's own rock: the tone its top takes, not a step darker (dark plates on the pale top read as
    // worms at play zoom). Only a theme that already tints its slabs is retinted, and only the theme whose plateau top is
    // that key.
    const slabs = out.terrainTones.decorColors;
    if (cliffs && candidate.theme === CLIFF_SLAB_THEME && slabs !== undefined && slabs[CLIFF_SLAB_ROLE] !== undefined) {
      out = { ...out, terrainTones: { ...out.terrainTones, decorColors: { ...slabs, [CLIFF_SLAB_ROLE]: color(CLIFF_SLAB_KEY) } } };
    }
    const scatter = out.terrainTones.openScatter;
    if (clumps && candidate.theme === CLUMP_TREE_THEME && scatter !== undefined) {
      out = { ...out, terrainTones: { ...out.terrainTones, openScatter: { ...scatter, tree: CLUMP_TREE } } };
    }
    if (cliffs) on.push('cliffs');
    if (clumps) on.push('clumps');
  }
  return { options: out, on, warnings };
}
