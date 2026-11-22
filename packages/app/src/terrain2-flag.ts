/**
 * `&terrain2` -- SPIKE (terrain realism, 22 Nov 2026): the CC0 ground with real height, the height-aware blend, the dry-soil open
 * material and the hex tiling (`packages/render/src/three/terrain/terrain2.ts`), for the lead's A/B.
 *
 * A KNOWN_PARAMS key, sandbox only like `&antitile`: a mission never reads it, and the Free play picker does not offer it.
 * Presentation only. ABSENT (or `=0`/`off`/`false`) hands back the options object itself, so nothing changes. ON swaps the slot
 * images that have a CC0 replacement (`T2_SWAPS`: the open ground on an ARID map, and every map's scrub, rock and knoll images) to
 * `textures/t2/<id>.png`, adds the soil image, and sets `RendererOptions.terrain2`. A rain map is refused (its wetland tiles have no
 * replacement and its ground is the wet program): the flag then changes nothing and says so.
 */
import type { RendererOptions } from '@lions/render';
import { FLAG_OFF_VALUES } from './sandbox-help';

/** Today's basename -> the CC0 tile that replaces it under `&terrain2`. */
export const T2_SWAPS: Readonly<Record<string, string>> = {
  desert_sand_tile: 'aerial_sand',
  rough_scrub_tile: 'dry_ground_rocks',
  rock_ground_tile: 'rock_face_03',
  knoll_scree_tile: 'gravelly_sand',
};
/** The soil slot's tile. */
export const T2_SOIL = 'dry_ground_01';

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

export function withTerrain2(options: RendererOptions, params: URLSearchParams, inSandbox: boolean): Terrain2Choice {
  const raw = params.get('terrain2');
  if (raw === null || FLAG_OFF_VALUES.includes(raw)) return { options };
  if (!inSandbox) return { options, warning: '&terrain2 is sandbox-only; a mission draws today’s ground' };
  if (options.weather === 'rain') return { options, warning: '&terrain2 has no wetland tiles; a rain map draws today’s ground' };
  const dir = /^(.*\/)[a-z0-9_]+\.jpg$/.exec(options.groundTextureUrl ?? '')?.[1];
  if (dir === undefined) return { options, warning: '&terrain2 could not read the ground texture directory; ignored' };
  return {
    options: {
      ...options,
      terrain2: true,
      groundTextureUrl: swapped(options.groundTextureUrl),
      scrubTextureUrl: swapped(options.scrubTextureUrl),
      rockTextureUrl: swapped(options.rockTextureUrl),
      knollTextureUrl: swapped(options.knollTextureUrl),
      soilTextureUrl: `${dir}t2/${T2_SOIL}.png`,
    },
  };
}
