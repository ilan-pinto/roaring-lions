/**
 * `&antitile` -- SPIKE (terrain realism, lead-approved 22 Nov 2026): hex-tile the ground's albedo slots for an A/B look.
 *
 * A value-free KNOWN_PARAMS key, sandbox only like `&gpu=` and `&tod=`: a mission never reads it, so no mission, score or outcome
 * can depend on it, and the Free play picker does not offer it (it is not a SANDBOX_FLAGS boolean). Presentation only. ABSENT
 * hands back the options object itself, so `RendererOptions.antiTile` is never set and the ground compiles today's program, byte
 * for byte (`mesh.anti-tile.test.ts`). `&antitile=0` (`FLAG_OFF_VALUES`) is the same as absent. Both backends act on it.
 */
import type { RendererOptions } from '@lions/render';
import { FLAG_OFF_VALUES } from './sandbox-help';

export interface AntiTileChoice {
  readonly options: RendererOptions;
  readonly warning?: string;
}

export function withAntiTile(options: RendererOptions, params: URLSearchParams, inSandbox: boolean): AntiTileChoice {
  const raw = params.get('antitile');
  if (raw === null || FLAG_OFF_VALUES.includes(raw)) return { options };
  if (!inSandbox) return { options, warning: '&antitile is sandbox-only; a mission draws today’s ground' };
  return { options: { ...options, antiTile: true } };
}
