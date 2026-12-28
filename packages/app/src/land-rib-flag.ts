/**
 * `&rib=a|b` -- a PICTURE TRIAL (GH-3187, run 13): how a ridge one tile wide is drawn on a map that cuts its cliffs
 * (`land.cliffs: "blocks"`). Run 13's rib read as a palisade at play zoom; the lead is shown two other ways beside it.
 *
 *   `a`  bedded limestone: two or three ledges that run along the rib, a few breaks at uneven distances, the cliffs' own
 *        rock tone, fallen stone at the foot under the breaks (`TerrainTones.ribs: 'beds'`).
 *   `b`  the smooth summit a short ridge already is (a crown), for every rib whatever its length
 *        (`TerrainTones.ribs: 'smooth'`).
 *
 * A value flag of KNOWN_PARAMS, sandbox only like `&antitile` and `&tod=`: a mission never reads it, so no mission, score
 * or outcome can depend on it, and the Free play picker does not offer it. Presentation only: the sim's grid and its
 * blocked tiles are what they were. ABSENT, `=0`, on a map that does not cut its cliffs, or with any other value, it hands
 * back the options object itself, so the rib is drawn as shipped, byte for byte.
 */
import type { RendererOptions } from '@lions/render';
import { FLAG_OFF_VALUES } from './sandbox-help';

export interface LandRibChoice {
  readonly options: RendererOptions;
  readonly warning?: string;
}

const RIB_WAYS: Readonly<Record<string, 'beds' | 'smooth'>> = { a: 'beds', b: 'smooth' };

export function withLandRib(options: RendererOptions, params: URLSearchParams, inSandbox: boolean): LandRibChoice {
  const raw = params.get('rib');
  if (raw === null || FLAG_OFF_VALUES.includes(raw)) return { options };
  if (!inSandbox) return { options, warning: '&rib is sandbox-only; a mission draws the rib as shipped' };
  const way = RIB_WAYS[raw.toLowerCase()];
  if (way === undefined) return { options, warning: `&rib=${raw} is not a way to draw a rib (a: bedded, b: smooth); drawing it as shipped` };
  if (options.terrainTones?.cliffs !== true) return { options, warning: '&rib needs a map that cuts its cliffs (land.cliffs: "blocks"); nothing changes on this one' };
  return { options: { ...options, terrainTones: { ...options.terrainTones, ribs: way } } };
}
