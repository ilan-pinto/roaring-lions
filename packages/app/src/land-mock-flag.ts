/**
 * MOCK (GH-3187, the lead: "Yes, mock it first"): three sandbox switches for a before-and-after of the land, each on its own.
 *
 *   &cliffs      a `^` cliff edge as stepped limestone blocks with stones at its foot (`terrain/cliff.ts`)
 *   &calmground  a paler, less saturated open ground with fine stones in place of the cobble image; since round 2 laid out in
 *                broad areas (red earth, pale rises, grey stone beside a cliff, gravel patches), and a rock top with earth
 *                in its joints (`terrain/land-field.ts`)
 *   &clumps      grass and low cushion shrubs gathered at cliff feet, benches and boulder fields (`terrain/clumps.ts`); and,
 *                since round 2, what else stands on the open ground: an olive where the highland had a cedar, a clump of low
 *                evergreen bush for a tree at the foot of relief, and low rounded stones in a group for a pointed outcrop
 *
 * Sandbox only, like `&antitile`: a mission never reads them, so no mission, score or outcome can depend on one. Presentation
 * only: the sim's mask, elevation and sight are what they were, and the map file is untouched. Absent, each hands back the SAME
 * options object, so a boot without them is today's to the bit.
 *
 * Round 2 (the manager's list, after the lead's "still needs improvement"): the open ground is laid out in broad areas by a
 * land field (`terrain/land-field.ts`): red earth where its soil value is high and at the low side of a step, pale worn
 * ground on the rises, grey stone coming through beside a cliff; and a rock top takes earth in its joints, on terrain2's own
 * rock image, which carries height. The earth is `terracotta.1` again, mixed in more weakly than round 1's `mud.0` was.
 *
 * `&calmground` adds no ground system. It is the shipped terrain2 ground (`terrain2-flag.ts`: the CC0 tiles with height, the
 * soil patches, the mottle) switched on for a highland map, with differences that are all data: the open image is terrain2's
 * own fine gravel, the open tone is `limestone.5` where the theme has `dust.5`, and the macro field's dark target is `mud.0`,
 * a warm brown (round 1 drew the soil in it too; round 2's soil is above). The soil's tone fades on a smooth mask
 * (`soilSoft`), and the stone flecks are halved and kept one palette step from the ground (`calmScatter`); with the land
 * field they lie in gravel patches and along a cliff's foot, and the worn ground between is bare. The GH-1226 height blend keys are not touched. It needs terrain2, so the `low` preset and a rain map draw
 * today's ground.
 *
 * There is no darker variant. One was tried (`&calmground=dark`, the open tone a third of the way to `limestone.6`) and the
 * browser drew the same picture: the ground build snaps every tone to the nearest palette colour (`quantisePalette`), and
 * the palette has no key within a tenth of `limestone.5` at its hue. A darker ground is a new palette key, the lead's call.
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
/** `&calmground`'s palette keys: the open tone, the macro field's bright and dark targets, and the soil patches' tone. */
export const CALM_GROUND_OPEN = 'limestone.5';
export const CALM_GROUND_MACRO: readonly [string, string] = ['karst.1', 'mud.0'];
/** Round 2: the earth is the hills' red earth again (`terracotta.1`), where round 1 had the brown `mud.0`. It is mixed in at
 *  a third of its weight over the broad areas (`LAND_HOLLOW_TONE`), which leaves it about as far from the open tone as
 *  `mud.0` itself is, and at half in a rock top's joints. */
export const CALM_GROUND_EARTH = 'terracotta.1';
/** Round 2, the land field's two tones: stone coming through beside a cliff is the plateau top's own grey, and worn ground
 *  on a rise is one step up the open tone's own ramp. */
export const CALM_GROUND_STONE = 'karst.2';
export const CALM_GROUND_PALE = 'limestone.4';
/** The calm flecks' two tones, `[darker, lighter]`: one step down and one step up the open tone's own ramp. */
export const CALM_GROUND_FLECKS: readonly [string, string] = ['limestone.6', 'limestone.4'];
export interface LandMockChoice {
  readonly options: RendererOptions;
  readonly on: readonly LandMockFlag[];
  readonly warnings: readonly string[];
}

function asked(params: URLSearchParams, name: LandMockFlag): boolean {
  const raw = params.get(name);
  return raw !== null && !FLAG_OFF_VALUES.includes(raw);
}

function calmGround(options: RendererOptions, color: (key: string) => string): { options: RendererOptions; warning?: string } {
  const t2 = applyTerrain2(options);
  if (t2.options.terrain2 !== true) return { options, warning: t2.warning ?? '&calmground needs terrain2; ignored' };
  const m = /^(.*\/)([a-z0-9_]+)\.jpg$/.exec(options.groundTextureUrl ?? '');
  if (m === null) return { options, warning: '&calmground could not read the ground texture directory; ignored' };
  return {
    options: {
      ...t2.options,
      // Round 2: the rock is terrain2's own image, which carries height, so a rock top's earth lies in the rock's joints.
      // (Round 1 kept today's rock image, which has none.)
      groundTextureUrl: `${m[1] as string}t2/${CALM_GROUND_TILE}.png`,
      terrainTones: {
        ...options.terrainTones,
        open: color(CALM_GROUND_OPEN),
        macroHue: [color(CALM_GROUND_MACRO[0]), color(CALM_GROUND_MACRO[1])],
        earth: color(CALM_GROUND_EARTH),
        calmScatter: [color(CALM_GROUND_FLECKS[0]), color(CALM_GROUND_FLECKS[1])],
        soilSoft: true,
        landform: { stone: color(CALM_GROUND_STONE), pale: color(CALM_GROUND_PALE) },
      },
    },
  };
}

export function withLandMock(
  options: RendererOptions,
  params: URLSearchParams,
  inSandbox: boolean,
  candidate: { theme: string; preset: string },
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
      const calm = calmGround(out, color);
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
