/**
 * `&terrain2` -- SPIKE (terrain realism, 22 Nov 2026): the CC0 ground with real height, the height-aware blend, the dry-soil open
 * material and the hex tiling (`packages/render/src/three/terrain/terrain2.ts`), for the lead's A/B.
 *
 * ON BY DEFAULT since the lead's ruling of 22 Nov 2026 (`TERRAIN2_DEFAULT_ON`): every boot of an ARID or GREEN map on the `high`
 * or `medium` preset draws it, missions included; `low`, highland and rain maps keep today's ground. `&terrain2=0` (`=off`,
 * `=false`) is the A/B switch and turns it off on any boot. A bare `&terrain2` forces it on, in a sandbox only: a mission never
 * takes an explicit on, so it keeps its default (on where the boot qualifies, GH-2617) and the console says so. Presentation only:
 * nothing here reaches the sim.
 *
 * ON:
 *  - swaps the slot images that have a CC0 replacement (`T2_SWAPS`: scrub, rock and knoll) to `textures/t2/<id>.png`;
 *  - KEEPS the open-ground image (round 3, the lead: keep the ripples) and, on an ARID map, lays the CC0 aerial tile under it as a
 *    mottle and height layer (`mottleTextureUrl`). A GREEN map takes no mottle (round 4, the lead: the aerial tile's tyre tracks
 *    drew stripes across the grass), so its open ground blends at the neutral height;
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
 * Whether terrain2 is the DEFAULT for a boot no flag speaks for: arid and green maps on the `high` and `medium` presets (`low` keeps
 * today's ground). ON since the lead's ruling of 22 Nov 2026 (round 4).
 */
export const TERRAIN2_DEFAULT_ON = true;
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
      ...(green ? { terrain2SoilBias: T2_GREEN_SOIL_BIAS } : { mottleTextureUrl: `${dir}t2/${T2_MOTTLE_TILE}.png` }),
    },
  };
}

/**
 * The flag, then the default. `theme` and `preset` feed only the default-on candidate: an absent flag on a candidate boot applies
 * terrain2; on any other boot (or with no candidate given) it hands back the options object itself.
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
  const byDefault = (): Terrain2Choice =>
    defaultOn && candidate !== null && terrain2Candidate(candidate.theme, candidate.preset) ? applyTerrain2(options) : { options };
  if (raw === null) return byDefault();
  // GH-2617: an explicit on outside a sandbox is ignored, not read as off: the mission keeps its default.
  if (!inSandbox) return { ...byDefault(), warning: '&terrain2 (on) is sandbox-only; a mission keeps its default ground' };
  return applyTerrain2(options);
}
