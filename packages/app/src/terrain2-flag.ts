/**
 * `&terrain2` -- SPIKE (terrain realism, 22 Nov 2026): the CC0 ground with real height, the height-aware blend, the dry-soil open
 * material and the hex tiling (`packages/render/src/three/terrain/terrain2.ts`), for the lead's A/B.
 *
 * A KNOWN_PARAMS key, sandbox only like `&antitile`: a mission never reads it, and the Free play picker does not offer it.
 * Presentation only. ABSENT (or `=0`/`off`/`false`) hands back the options object itself, so nothing changes, while
 * `TERRAIN2_DEFAULT_ON` is false (round 3: the default-on CANDIDATE is wired and held for the lead's final look).
 *
 * ON:
 *  - swaps the slot images that have a CC0 replacement (`T2_SWAPS`: scrub, rock and knoll) to `textures/t2/<id>.png`;
 *  - KEEPS the open-ground image (round 3, the lead: keep the ripples) and lays the CC0 aerial tile under it as a mottle and height
 *    layer (`mottleTextureUrl`);
 *  - adds the soil image, and on a GREEN map (open image `green_basin_tile`) a soil bias so the soil reads at play zoom;
 *  - sets `RendererOptions.terrain2`.
 * A rain map is refused (its wetland tiles have no replacement and its ground is the wet program): the flag then changes nothing.
 */
import type { RendererOptions } from '@lions/render';
import { FLAG_OFF_VALUES } from './sandbox-help';

/** Today's basename -> the CC0 tile that replaces it under `&terrain2`. The open-ground image is NOT swapped (round 3). */
export const T2_SWAPS: Readonly<Record<string, string>> = {
  rough_scrub_tile: 'dry_ground_rocks',
  rock_ground_tile: 'rock_face_03',
  knoll_scree_tile: 'gravelly_sand',
};
/** The soil slot's tile, and the open ground's mottle and height tile. */
export const T2_SOIL = 'dry_ground_01';
export const T2_MOTTLE_TILE = 'aerial_sand';
/** The green map's soil bias (`T2_GREEN_SOIL_BIAS` in the renderer; the two are pinned equal by `tools/src/terrain2-tiles.test.ts`). */
export const T2_GREEN_SOIL_BIAS = 0.12;

/**
 * Round 3: whether terrain2 is the DEFAULT for this boot when no flag says otherwise. The candidate is arid and green maps on the
 * `high` and `medium` presets (`low` keeps today's ground); it is HELD OFF (`TERRAIN2_DEFAULT_ON` false) until the lead's final look.
 */
export const TERRAIN2_DEFAULT_ON = false;
export const TERRAIN2_CANDIDATE_THEMES: readonly string[] = ['arid', 'green'];
export const TERRAIN2_CANDIDATE_PRESETS: readonly string[] = ['high', 'medium'];
export function terrain2Candidate(theme: string, preset: string): boolean {
  return TERRAIN2_CANDIDATE_THEMES.includes(theme) && TERRAIN2_CANDIDATE_PRESETS.includes(preset);
}

export interface Terrain2Choice {
  readonly options: RendererOptions;
  readonly warning?: string;
}

/** `<dir>/<basename>.jpg` -> `<dir>/t2/<swap>.png` when the basename has a swap; otherwise the URL itself. */
function swapped(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const m = /^(.*\/)([a-z0-9_]+)\.jpg$/.exec(url);
  const to = m ? T2_SWAPS[m[2] as string] : undefined;
  return m && to !== undefined ? `${m[1]}t2/${to}.png` : url;
}

/** The options with terrain2 applied (no flag reading). Refuses a rain map. */
export function applyTerrain2(options: RendererOptions): Terrain2Choice {
  if (options.weather === 'rain') return { options, warning: '&terrain2 has no wetland tiles; a rain map draws today’s ground' };
  const m = /^(.*\/)([a-z0-9_]+)\.jpg$/.exec(options.groundTextureUrl ?? '');
  if (m === null) return { options, warning: '&terrain2 could not read the ground texture directory; ignored' };
  const dir = m[1] as string;
  const green = m[2] === 'green_basin_tile';
  return {
    options: {
      ...options,
      terrain2: true,
      scrubTextureUrl: swapped(options.scrubTextureUrl),
      rockTextureUrl: swapped(options.rockTextureUrl),
      knollTextureUrl: swapped(options.knollTextureUrl),
      soilTextureUrl: `${dir}t2/${T2_SOIL}.png`,
      mottleTextureUrl: `${dir}t2/${T2_MOTTLE_TILE}.png`,
      ...(green ? { terrain2SoilBias: T2_GREEN_SOIL_BIAS } : {}),
    },
  };
}

/**
 * The flag, then the (held) default. `theme` and `preset` feed only the default-on candidate; with `TERRAIN2_DEFAULT_ON` false an
 * absent flag always hands back the options object itself.
 */
export function withTerrain2(
  options: RendererOptions,
  params: URLSearchParams,
  inSandbox: boolean,
  candidate: { theme: string; preset: string } | null = null,
  defaultOn: boolean = TERRAIN2_DEFAULT_ON
): Terrain2Choice {
  const raw = params.get('terrain2');
  if (raw !== null && FLAG_OFF_VALUES.includes(raw)) return { options };
  if (raw === null) {
    if (defaultOn && candidate !== null && terrain2Candidate(candidate.theme, candidate.preset)) return applyTerrain2(options);
    return { options };
  }
  if (!inSandbox) return { options, warning: '&terrain2 is sandbox-only; a mission draws today’s ground' };
  return applyTerrain2(options);
}
