/**
 * MOCK (GH-3187, the lead: "Yes, mock it first"): three sandbox switches for a before-and-after of the land, each on its own.
 *
 *   &cliffs      a `^` cliff edge as stepped limestone blocks with stones at its foot (`terrain/cliff.ts`)
 *   &calmground  a paler, less saturated open ground with fine stones in place of the cobble image, red earth kept in patches
 *   &clumps      grass and low cushion shrubs gathered at cliff feet, benches and boulder fields (`terrain/clumps.ts`)
 *
 * Sandbox only, like `&antitile`: a mission never reads them, so no mission, score or outcome can depend on one. Presentation
 * only: the sim's mask, elevation and sight are what they were, and the map file is untouched. Absent, each hands back the SAME
 * options object, so a boot without them is today's to the bit.
 *
 * `&calmground` adds no ground system. It is the shipped terrain2 ground (`terrain2-flag.ts`: the CC0 tiles with height, the
 * soil patches, the mottle) switched on for a highland map, with differences that are all data: the open image is terrain2's
 * own fine gravel, the open tone is `limestone.5` where the theme has `dust.5`, and the macro field's dark target and the soil
 * tone are `mud.0`, a warm brown a third as far from the open tone as the red earth is (CIELAB 11.4 against 34.3). The soil's
 * tone fades on a smooth mask (`soilSoft`), and the stone flecks are halved and kept one palette step from the ground
 * (`calmScatter`). The GH-1226 height blend keys are not touched. It needs terrain2, so the `low` preset and a rain map draw
 * today's ground.
 *
 * `&calmground=dark` is ONE alternative for the lead to compare: the same ground about a tenth darker (luminance 0.248 against
 * 0.276). The palette has no key there, so it is drawn as a third of the way from `limestone.5` to `limestone.6`; shipping it
 * would need a palette key, which is the lead's call.
 */
import type { RendererOptions } from '@lions/render';
import { paletteColor } from '@lions/data';
import { FLAG_OFF_VALUES } from './sandbox-help';
import { applyTerrain2, TERRAIN2_CANDIDATE_PRESETS } from './terrain2-flag';

/** The three switches, as their URL names. */
export const LAND_MOCK_FLAGS = ['cliffs', 'calmground', 'clumps'] as const;
export type LandMockFlag = (typeof LAND_MOCK_FLAGS)[number];

/** The theme `&calmground` is drawn for: the Sur highland (Tel Marum). Any other theme keeps its ground. */
export const CALM_GROUND_THEME = 'highland';
/** `&calmground`'s open image, a file terrain2 already ships (`T2_ALBEDOS`). */
export const CALM_GROUND_TILE = 'gravelly_sand';
/** `&calmground`'s palette keys: the open tone, the macro field's bright and dark targets, and the soil patches' tone. */
export const CALM_GROUND_OPEN = 'limestone.5';
export const CALM_GROUND_MACRO: readonly [string, string] = ['karst.1', 'mud.0'];
export const CALM_GROUND_EARTH = 'mud.0';
/** The calm flecks' two tones, `[darker, lighter]`: one step down and one step up the open tone's own ramp. */
export const CALM_GROUND_FLECKS: readonly [string, string] = ['limestone.6', 'limestone.4'];
/** `&calmground=dark`: the open tone moved this share of the way to `CALM_GROUND_DARK_TOWARD`, in linear light. */
export const CALM_GROUND_DARK_VALUE = 'dark';
export const CALM_GROUND_DARK_TOWARD = 'limestone.6';
export const CALM_GROUND_DARK_SHARE = 1 / 3;

/** A share of the way from one sRGB hex to another, mixed in linear light. */
export function mixLinear(from: string, to: string, share: number): string {
  const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const srgb = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const ch = (hex: string, i: number): number => lin(parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255);
  return (
    '#' +
    [0, 1, 2]
      .map((i) => Math.round(srgb(ch(from, i) + (ch(to, i) - ch(from, i)) * share) * 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

export interface LandMockChoice {
  readonly options: RendererOptions;
  readonly on: readonly LandMockFlag[];
  readonly warnings: readonly string[];
}

function asked(params: URLSearchParams, name: LandMockFlag): boolean {
  const raw = params.get(name);
  return raw !== null && !FLAG_OFF_VALUES.includes(raw);
}

function calmGround(options: RendererOptions, color: (key: string) => string, dark: boolean): { options: RendererOptions; warning?: string } {
  const t2 = applyTerrain2(options);
  if (t2.options.terrain2 !== true) return { options, warning: t2.warning ?? '&calmground needs terrain2; ignored' };
  const m = /^(.*\/)([a-z0-9_]+)\.jpg$/.exec(options.groundTextureUrl ?? '');
  if (m === null) return { options, warning: '&calmground could not read the ground texture directory; ignored' };
  return {
    options: {
      ...t2.options,
      // The ridge keeps today's rock image: this switch changes the open ground and nothing else.
      rockTextureUrl: options.rockTextureUrl,
      groundTextureUrl: `${m[1] as string}t2/${CALM_GROUND_TILE}.png`,
      terrainTones: {
        ...options.terrainTones,
        open: dark ? mixLinear(color(CALM_GROUND_OPEN), color(CALM_GROUND_DARK_TOWARD), CALM_GROUND_DARK_SHARE) : color(CALM_GROUND_OPEN),
        macroHue: [color(CALM_GROUND_MACRO[0]), color(CALM_GROUND_MACRO[1])],
        earth: color(CALM_GROUND_EARTH),
        calmScatter: [color(CALM_GROUND_FLECKS[0]), color(CALM_GROUND_FLECKS[1])],
        soilSoft: true,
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
      const calm = calmGround(out, color, params.get('calmground') === CALM_GROUND_DARK_VALUE);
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
    if (cliffs) on.push('cliffs');
    if (clumps) on.push('clumps');
  }
  return { options: out, on, warnings };
}
